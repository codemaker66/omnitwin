import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { Breadcrumb, ErrorEvent } from "@sentry/node";
import { DrizzleQueryError } from "drizzle-orm";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import {
  CREDENTIAL_REQUEST_HEADERS,
  REDACTED_PARAMS_MARKER,
  REDACTED_QUERY_MARKER,
  errorLogSerializer,
  requestLogSerializer,
  scrubBreadcrumb,
  scrubErrorEvent,
  scrubErrorMessage,
  scrubTransaction,
  withoutIdentifiers,
  withoutQuery,
  type ScrubbableTransaction,
} from "../observability/redact.js";
import { sourceUnder } from "./helpers/pool-work-after-commit.js";

// ---------------------------------------------------------------------------
// Query strings carry search terms (a client's name, email or phone), so
// they never reach the request log or an error report. No database needed.
// ---------------------------------------------------------------------------

const EMAIL = "aileen.murray@example.test";
const PHONE_QUERY = "q=0141%20555%200100";

describe("withoutQuery", () => {
  it("cuts a relative URL at the first question mark and leaves a marker", () => {
    expect(withoutQuery("/people/search?q=Aileen")).toBe("/people/search?[redacted]");
  });

  it("handles an absolute URL, dropping the query and the fragment", () => {
    expect(withoutQuery("https://api.example.test/people/search?q=x#frag")).toBe(
      "https://api.example.test/people/search?[redacted]",
    );
  });

  it("returns a URL with no query unchanged", () => {
    expect(withoutQuery("/people/search")).toBe("/people/search");
    expect(withoutQuery("https://api.example.test/health")).toBe("https://api.example.test/health");
  });

  it("leaves a fragment-only URL unchanged", () => {
    expect(withoutQuery("/docs#section")).toBe("/docs#section");
  });

  it("keeps an email in the query out of the result", () => {
    const out = withoutQuery(`/clients/search?q=${EMAIL}&limit=5`);
    expect(out).toBe("/clients/search?[redacted]");
    expect(out).not.toContain("aileen");
  });

  it("keeps a phone number in the query out of the result", () => {
    const out = withoutQuery(`/clients/search?${PHONE_QUERY}`);
    expect(out).toBe("/clients/search?[redacted]");
    expect(out).not.toContain("0141");
  });

  it("treats an empty query as a query", () => {
    expect(withoutQuery("/people/search?")).toBe("/people/search?[redacted]");
  });

  it("exposes the marker it appends", () => {
    expect(REDACTED_QUERY_MARKER).toBe("?[redacted]");
  });
});

describe("requestLogSerializer", () => {
  it("serialises the fields Fastify logs by default, with only the url redacted", () => {
    const serialised = requestLogSerializer({
      method: "GET",
      url: `/people/search?q=${EMAIL}`,
      headers: { "accept-version": "1.0.0" },
      host: "api.example.test",
      ip: "203.0.113.7",
      socket: { remotePort: 51234 },
    });
    expect(serialised).toEqual({
      method: "GET",
      url: "/people/search?[redacted]",
      version: "1.0.0",
      host: "api.example.test",
      remoteAddress: "203.0.113.7",
      remotePort: 51234,
    });
  });

  it("tolerates a request with no headers and no socket", () => {
    const serialised = requestLogSerializer({
      method: "POST",
      url: "/enquiries",
      host: "api.example.test",
      ip: "203.0.113.8",
    });
    expect(serialised).toEqual({
      method: "POST",
      url: "/enquiries",
      version: undefined,
      host: "api.example.test",
      remoteAddress: "203.0.113.8",
      remotePort: undefined,
    });
  });

  it("matches Fastify's default serializer key for key, and keeps the search term out of the real log", async () => {
    async function logLines(withSerializer: boolean): Promise<Record<string, unknown>[]> {
      const chunks: string[] = [];
      const stream = new Writable({
        write(chunk: Buffer, _encoding, callback): void {
          chunks.push(chunk.toString("utf8"));
          callback();
        },
      });
      const app = Fastify({
        logger: {
          level: "info",
          stream,
          ...(withSerializer ? { serializers: { req: requestLogSerializer } } : {}),
        },
      });
      app.get("/people/search", () => ({ ok: true }));
      await app.inject({ method: "GET", url: `/people/search?q=${EMAIL}` });
      await app.close();
      return chunks
        .join("")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    }

    const defaults = await logLines(false);
    const redacted = await logLines(true);

    const defaultReq = defaults.find((line) => "req" in line)?.["req"] as Record<string, unknown>;
    const redactedReq = redacted.find((line) => "req" in line)?.["req"] as Record<string, unknown>;

    // The baseline really does leak, so the comparison is meaningful.
    expect(JSON.stringify(defaults)).toContain("aileen.murray");
    // After the change nothing in any line carries the term.
    expect(JSON.stringify(redacted)).not.toContain("aileen");
    expect(redactedReq["url"]).toBe("/people/search?[redacted]");

    // Same field set as the default (JSON drops undefined values on both sides).
    expect(Object.keys(redactedReq).sort()).toEqual(Object.keys(defaultReq).sort());
    for (const key of Object.keys(defaultReq)) {
      if (key === "url") continue;
      expect(redactedReq[key]).toEqual(defaultReq[key]);
    }
  });
});

describe("scrubErrorEvent", () => {
  it("keeps the existing behaviour: no body, no query_string, no authorization or cookie", () => {
    const event: ErrorEvent = {
      type: undefined,
      request: {
        url: "https://api.example.test/enquiries",
        method: "POST",
        data: { email: EMAIL },
        query_string: `q=${EMAIL}`,
        headers: {
          authorization: "Bearer synthetic-token",
          cookie: "session=synthetic",
          "user-agent": "vitest",
        },
      },
    };
    const out = scrubErrorEvent(event);
    expect(out.request?.data).toBeUndefined();
    expect(out.request?.query_string).toBeUndefined();
    expect(out.request?.headers).toEqual({ "user-agent": "vitest" });
    expect(out.request?.method).toBe("POST");
    expect(out.request?.url).toBe("https://api.example.test/enquiries");
  });

  it("also strips the query from request.url", () => {
    const out = scrubErrorEvent({
      type: undefined,
      request: { url: `https://api.example.test/people/search?q=${EMAIL}` },
    });
    expect(out.request?.url).toBe("https://api.example.test/people/search?[redacted]");
  });

  it("passes an event with no request through untouched", () => {
    const event: ErrorEvent = { type: undefined, message: "boom" };
    expect(scrubErrorEvent(event)).toEqual({ type: undefined, message: "boom" });
  });

  it("drops a thrown object that is no error, which the tracker keeps whole, and leaves what else rides along", () => {
    const out = scrubErrorEvent({
      type: undefined,
      exception: { values: [{ type: "Object", value: "Object captured as exception with keys: email, words" }] },
      extra: { __serialized__: { email: EMAIL, words: "Ring me" }, attempt: 2 },
    });
    expect(out.extra).toEqual({ attempt: 2 });
    expect(JSON.stringify(out)).not.toContain(EMAIL);
  });
});

// ---------------------------------------------------------------------------
// Error values. drizzle-orm's DrizzleQueryError writes its parameters into
// the message ("Failed query: <sql>\nparams: <values>") and wraps the pg error
// whose `detail` quotes the offending row. Neither may reach the error log or
// a Sentry exception.
// ---------------------------------------------------------------------------

const PHONE = "0141 555 0100";
const SQL = 'insert into "contact_methods" ("contact_id", "kind", "value") values ($1, $2, $3)';
const CONSTRAINT = "contact_methods_value_key";

/** The shape node-postgres gives a unique-violation: personal data in detail and where. */
function pgUniqueViolation(): Error {
  return Object.assign(new Error(`duplicate key value violates unique constraint "${CONSTRAINT}"`), {
    name: "error",
    severity: "ERROR",
    code: "23505",
    detail: `Key (contact_id, kind, value)=(c1, email, ${EMAIL}) already exists.`,
    hint: undefined,
    where: `SQL statement for ${EMAIL}`,
    schema: "public",
    table: "contact_methods",
    column: "value",
    constraint: CONSTRAINT,
    routine: "_bt_check_unique",
  });
}

function drizzleQueryError(): DrizzleQueryError {
  return new DrizzleQueryError(SQL, ["c1", "email", EMAIL, PHONE], pgUniqueViolation());
}

describe("scrubErrorMessage", () => {
  it("replaces a DrizzleQueryError's parameters and keeps the SQL", () => {
    const message = `Failed query: ${SQL}\nparams: c1,email,${EMAIL},${PHONE}`;
    const out = scrubErrorMessage(message);
    expect(out).toBe(`Failed query: ${SQL}\n${REDACTED_PARAMS_MARKER}`);
    expect(out).not.toContain("aileen");
    expect(out).not.toContain("0141");
  });

  it("works on the message of a real DrizzleQueryError", () => {
    const out = scrubErrorMessage(drizzleQueryError().message);
    expect(out).toBe(`Failed query: ${SQL}\nparams: [redacted]`);
  });

  it("redacts a parameters block that itself spans several lines, but stops at the stack", () => {
    const stack = [
      `Error: Failed query: ${SQL}`,
      `params: c1,email,${EMAIL},12 High Street`,
      "Glasgow G1 1AA",
      "    at PgPreparedQuery.queryWithCache (file.js:1:1)",
      "    at async handler (file.js:2:2)",
    ].join("\n");
    const out = scrubErrorMessage(stack);
    expect(out).not.toContain("aileen");
    expect(out).not.toContain("High Street");
    expect(out).not.toContain("G1 1AA");
    expect(out).toContain("    at PgPreparedQuery.queryWithCache (file.js:1:1)");
    expect(out).toContain("    at async handler (file.js:2:2)");
    expect(out).toContain(`Error: Failed query: ${SQL}\nparams: [redacted]\n    at`);
  });

  it("stops the block at a following 'caused by:' line", () => {
    const out = scrubErrorMessage(`Failed query: ${SQL}\nparams: ${EMAIL}\ncaused by: Error: connection reset`);
    expect(out).toBe(`Failed query: ${SQL}\nparams: [redacted]\ncaused by: Error: connection reset`);
  });

  it("goes on over a value's own lines that begin like a stack frame or a cause", () => {
    const words = "TEST ONLY\n  at the church until two, then\n\tat 12:30 the hall\ncaused by: a late train";
    const out = scrubErrorMessage(`Failed query: ${SQL}\nparams: c1,${words}\n    at async handler (file.js:2:2)`);
    expect(out).toBe(`Failed query: ${SQL}\nparams: [redacted]\n    at async handler (file.js:2:2)`);
    for (const frame of ["    at new Promise (<anonymous>)", "    at file:///app/dist/index.js:739:5", "    at async Promise.all (index 0)"]) {
      expect(scrubErrorMessage(`params: ${words}\n${frame}`)).toBe(`params: [redacted]\n${frame}`);
    }
  });

  it("leaves a message with no params unchanged", () => {
    expect(scrubErrorMessage("connection terminated unexpectedly")).toBe("connection terminated unexpectedly");
    expect(scrubErrorMessage("")).toBe("");
    // 'params' mid-line is not a parameters block.
    expect(scrubErrorMessage("route params: id is required")).toBe("route params: id is required");
  });

  // PostgreSQL's own messages, exactly as PostgreSQL 16.6 raised them for a
  // value typed into the wrong field (probed 27 Nov 2026). The pg error's
  // message reaches Sentry as a linked error and the log as `cause`.
  const VALUE = "Jane Guest <jane.guest@example.com>";
  const quotesTheValue: readonly (readonly [string, string])[] = [
    [`invalid input syntax for type uuid: "${VALUE}"`, `invalid input syntax for type uuid: "[redacted]"`],
    [`invalid input syntax for type integer: "${VALUE}"`, `invalid input syntax for type integer: "[redacted]"`],
    [`invalid input syntax for type timestamp with time zone: "${VALUE}"`, `invalid input syntax for type timestamp with time zone: "[redacted]"`],
    [`invalid input value for enum request_state: "${VALUE}"`, `invalid input value for enum request_state: "[redacted]"`],
    [`value "99999999999" is out of range for type integer`, `value "[redacted]" is out of range for type integer`],
    [`date/time field value out of range: "2026-13-45"`, `date/time field value out of range: "[redacted]"`],
    [`malformed array literal: "${VALUE}"`, `malformed array literal: "[redacted]"`],
    [`malformed range literal: "${VALUE}"`, `malformed range literal: "[redacted]"`],
    [`malformed record literal: "${VALUE}"`, `malformed record literal: "[redacted]"`],
    [`invalid value "Jane" for "YYYY"`, `invalid value "[redacted]" for "YYYY"`],
    [`time zone "${VALUE}" not recognized`, `time zone "[redacted]" not recognized`],
    [`invalid hexadecimal digit: "J"`, `invalid hexadecimal digit: "[redacted]"`],
    [`invalid byte sequence for encoding "UTF8": 0xc3 0x28`, `invalid byte sequence for encoding "UTF8": [redacted]`],
  ];

  it("drops the value PostgreSQL quotes in its own message, keeping the type, enum and field it was refused for", () => {
    for (const [message, scrubbed] of quotesTheValue) expect(scrubErrorMessage(message), message).toBe(scrubbed);
  });

  it("drops the quoted value inside a stack too, and keeps the frames", () => {
    const stack = `error: invalid input syntax for type uuid: "${VALUE}"\n    at Parser.parseErrorMessage (parser.js:1:1)`;
    expect(scrubErrorMessage(stack)).toBe(`error: invalid input syntax for type uuid: "[redacted]"\n    at Parser.parseErrorMessage (parser.js:1:1)`);
  });

  it("leaves PostgreSQL's messages that name only the schema whole: the constraint, column and relation names stay", () => {
    const namesOnly = [
      `duplicate key value violates unique constraint "users_email_key"`,
      `null value in column "name" of relation "people" violates not-null constraint`,
      `new row for relation "people" violates check constraint "people_age_check"`,
      "value too long for type character varying(4)",
      "invalid input syntax for type json",
    ];
    for (const message of namesOnly) expect(scrubErrorMessage(message)).toBe(message);
  });

  it("takes the email address and the telephone number an error's own words quote out of them", () => {
    // One of the endings reserved for tests, as a mail server writes a name in another script.
    const testEnding = "xn--zckzah";
    const quoting: readonly (readonly [string, string])[] = [
      ["The address jane.guest+wedding@example.test bounced", "The address [email address] bounced"],
      ["550 <jane@mail.example.test>: no such user", "550 <[email address]>: no such user"],
      ["refused: jane@example.test.", "refused: [email address]."],
      ["returned to bounce+jane=example.test@mail.test", "returned to [email address]"],
      [`Sent to jörg@exämple.test, then ada@example.${testEnding}`, "Sent to [email address], then [email address]"],
      ["GET https://mail.example.test/send?to=jane%40example.test failed", "GET https://mail.example.test/send?[email address] failed"],
      // What runs straight on from an address goes with it: a link's token stands there.
      ["refused ada@example.test?token=abc, then stopped", "refused [email address], then stopped"],
      ["GET https://mail.example.test/send?to=ada@example.test&token=abc#top failed", "GET https://mail.example.test/send?[email address] failed"],
      ["GET /send?to=ada%40example.test%26token%3Dabc failed", "GET /send?[email address] failed"],
      ["GET https://mail.example.test/leave?token=abc&email=ada@example.test failed", "GET https://mail.example.test/leave?[email address] failed"],
      ["fetch https://mail.example.test/v1/people?key=abc&to=ada@example.test: 404", "fetch https://mail.example.test/v1/people?[email address]: 404"],
      ["link /sign-in?ticket=abc&for=ada%40example.test expired", "link /sign-in?[email address] expired"],
      ["refused token=abc&to=ada@example.test", "refused token=[email address]"],
      ["/links/ada@example.test/list, /leave?token=abc:bob@example.test", "/links/[email address], /leave?[email address]"],
      ["(https://example.test/ada@example.test/links/abc) and ada@example.test: refused!", "(https://example.test/[email address]) and [email address]: refused!"],
      ["No answer from 0141 552 2418", "No answer from [phone number]"],
      ["(0141) 552-2418 is not a mobile number", "[phone number] is not a mobile number"],
      ["The number +44 (0)7700 900123: refused", "The number [phone number]: refused"],
      ["to +447700900123.", "to [phone number]."],
      ["phone=07700900123&retry=1", "phone=[phone number]&retry=1"],
      // Right behind a colon or a slash.
      ["refused tel:+441415522418", "refused tel:[phone number]"],
      ["phone:07700900123, row 3:0141 552 2418", "phone:[phone number], row 3:[phone number]"],
      ["07700 900123/0141 552 2418: no answer", "[phone number]/[phone number]: no answer"],
      // With the spaces a phone copies from its contacts, and the dashes a word processor makes.
      ["to 0141\u00a0552\u00a02418 and +33\u202f1\u202f42\u202f68\u202f53\u202f00", "to [phone number] and [phone number]"],
      ["to 0141\u2010552\u20112418 and 0141\u2012552\u20132418", "to [phone number] and [phone number]"],
      ["to (0141)\u2014552\u20152418", "to [phone number]"],
      // Right behind a word's full stop, and two with a space alone between them.
      ["Tel.0141 552 2418, Mob.07700900123", "Tel.[phone number], Mob.[phone number]"],
      ["0141 552 2418 0131 225 1234 and 0141 552 2418 +44 7700 900123", "[phone number] [phone number] and [phone number] [phone number]"],
      // As a web address writes them, and with a tab between the digits.
      ["GET /send?to=%2B441415522418&or=0141%20552%202418 failed", "GET /send?to=[phone number]&or=[phone number] failed"],
      ["row 0141\t552\t2418", "row [phone number]"],
    ];
    for (const [message, scrubbed] of quoting) expect(scrubErrorMessage(message), message).toBe(scrubbed);
  });

  it("knows a number by its shape alone: one written otherwise stays, as the record says", () => {
    const written = [
      "0141.552.2418", "030/12345678", "0141 - 552 - 2418", // other marks, or more than two, between its digits
      "0141 552 2418x4", "T0141 552 2418", "0141 552 2418-", // a letter or a dash written on to it
      "0800 1111", "+352 26 12 34", // fewer than ten digits
      "5522418", // neither a + nor a 0 before it
    ];
    for (const number of written) expect(scrubErrorMessage(`No answer from ${number}`), number).toBe(`No answer from ${number}`);
  });

  it("leaves what only looks like one: a package's version, a record's id, a date, a time, a count, an amount", () => {
    const harmless = [
      "    at run (file:///app/node_modules/.pnpm/fastify@5.12.0/node_modules/fastify/lib/hooks.js:12:34)",
      "    at async f (/app/node_modules/.pnpm/drizzle-orm@0.45.2_pg@8.16.0/node_modules/drizzle-orm/pg-core/session.js:101:9)",
      "    at x (node_modules/.pnpm/@fastify+rate-limit@10.3.0/node_modules/@fastify/rate-limit/index.js:01:02)",
      "Booking 00000000-0000-4000-8000-000000000001 was not found",
      "Booking 01234567-0123-4123-8123-012345678901 was not found",
      "GET /bookings/01234567-0123-4123-8123-012345678901/sheet failed for id:00000000-0000-4000-8000-000000000001",
      "digest 0123456789abcdef0123456789abcdef",
      "due 2026-12-24T09:05:04.123456+00:00, read at 09:05:04.0123456789",
      "moved from 01-02-2026 to 03-02-2026, and from 01/02/2026 09:05 to 24/12/2026 10:15",
      "canceling statement due to statement timeout (57014) after 0.0123456789 s",
      "Job 1798102047000 was tried 12 times and waited 5522418 ms",
      "SQLSTATE 42P01, 08006 and 00000",
      "10.0.0.1:55476 and 010.020.030.040",
      "a@b, @venue and x @ y",
    ];
    for (const message of harmless) expect(scrubErrorMessage(message), message).toBe(message);
  });

  it("reads a very long text without a space in it quickly", () => {
    const startedAt = performance.now();
    expect(scrubErrorMessage("a".repeat(400_000))).toHaveLength(400_000);
    expect(scrubErrorMessage("0 ".repeat(200_000))).not.toBe("");
    expect(performance.now() - startedAt).toBeLessThan(5_000);
  });
});

describe("errorLogSerializer", () => {
  it("keeps the diagnostic fields and drops query values, detail and where, down the cause chain", () => {
    const serialised = errorLogSerializer(drizzleQueryError());

    expect(serialised.type).toBe("DrizzleQueryError");
    expect(serialised.message).toBe(`Failed query: ${SQL}\nparams: [redacted]`);
    expect(serialised.stack).toContain(REDACTED_PARAMS_MARKER);
    expect(serialised).not.toHaveProperty("params");
    expect(serialised).not.toHaveProperty("query");

    const cause = serialised["cause"] as Record<string, unknown>;
    expect(cause["type"]).toBe("Error");
    expect(cause["message"]).toBe(`duplicate key value violates unique constraint "${CONSTRAINT}"`);
    expect(cause["code"]).toBe("23505");
    expect(cause["constraint"]).toBe(CONSTRAINT);
    expect(cause["table"]).toBe("contact_methods");
    expect(cause["column"]).toBe("value");
    expect(cause["routine"]).toBe("_bt_check_unique");
    expect(cause["severity"]).toBe("ERROR");
    expect(cause).not.toHaveProperty("detail");
    expect(cause).not.toHaveProperty("where");
    expect(cause["stack"]).toEqual(expect.any(String));
  });

  it("leaves no email or phone anywhere in the serialised output", () => {
    const text = JSON.stringify(errorLogSerializer(drizzleQueryError()));
    expect(text).not.toContain("aileen");
    expect(text).not.toContain("example.test");
    expect(text).not.toContain("0141");
  });

  it("scrubs the stack, which begins with the message", () => {
    const err = drizzleQueryError();
    expect(err.stack).toContain(EMAIL);
    const serialised = errorLogSerializer(err);
    expect(serialised.stack).not.toContain(EMAIL);
    expect(serialised.stack).toContain("    at ");
  });

  it("scrubs a personal-data property even when it is on a nested cause two levels down", () => {
    const outer = new Error("outer", {
      cause: new Error("middle", { cause: Object.assign(new Error("inner"), { detail: EMAIL, code: "23505" }) }),
    });
    const text = JSON.stringify(errorLogSerializer(outer));
    expect(text).not.toContain("aileen");
    expect(text).toContain("23505");
  });

  it("copes with a circular cause chain", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    (a as { cause?: unknown }).cause = b;
    expect(() => JSON.stringify(errorLogSerializer(a))).not.toThrow();
  });

  it("serialises a thrown non-error as a scrubbed message", () => {
    const serialised = errorLogSerializer(`Failed query: ${SQL}\nparams: ${EMAIL}`);
    expect(serialised.type).toBe("NonError");
    expect(serialised.message).toBe(`Failed query: ${SQL}\nparams: [redacted]`);
  });

  it("keeps the email out of the real Fastify error log, which leaks it by default", async () => {
    async function logOutput(withSerializer: boolean): Promise<string> {
      const chunks: string[] = [];
      const stream = new Writable({
        write(chunk: Buffer, _encoding, callback): void {
          chunks.push(chunk.toString("utf8"));
          callback();
        },
      });
      const app = Fastify({
        logger: {
          level: "info",
          stream,
          ...(withSerializer ? { serializers: { err: errorLogSerializer } } : {}),
        },
      });
      registerErrorNormalizer(app);
      app.post("/people", () => {
        throw drizzleQueryError();
      });
      const response = await app.inject({ method: "POST", url: "/people" });
      await app.close();
      expect(response.statusCode).toBe(500);
      return chunks.join("");
    }

    // The baseline really does leak, so the comparison is meaningful.
    expect(await logOutput(false)).toContain(EMAIL);

    const redacted = await logOutput(true);
    expect(redacted).toContain("request errored");
    expect(redacted).not.toContain("aileen");
    expect(redacted).not.toContain("example.test");
    // The raw log lines also carry time, pid and responseTime digits, which can
    // contain "0141" by chance (CI run 40215667439 logged "time":1792949730141),
    // so look for the number as it was entered.
    expect(redacted).not.toContain("0141 555");
    // Still diagnosable: the constraint and code survive.
    expect(redacted).toContain(CONSTRAINT);
    expect(redacted).toContain("23505");
  });
});

/** Read before the cases run: on a slow disk it takes longer than a case may. */
const apiSource = [...sourceUnder(fileURLToPath(new URL("..", import.meta.url)))];

describe("a log line about an error", () => {
  // Given an error and no words of its own, the logger takes the error's message for the line's own, as it came:
  // only what stands under `err` goes through the serializer.
  it("has words of its own everywhere in the API", () => {
    const bare = /\blog(?:ger)?\??\.(?:trace|debug|info|warn|error|fatal)\(\s*(?:\w*[Ee]rr(?:or)?|e|cause|reason|\{[^{}]*\berr\b[^{}]*\})\s*\)/gu;
    const found = apiSource.flatMap(([file, text]) => [...text.matchAll(bare)].map(([call]) => `${file}: ${call}`));
    expect(found).toEqual([]);
  });
});

describe("an error whose own words quote a guest", () => {
  const refused = (): Error => new Error(`The provider refused ${EMAIL} (${PHONE})`, { cause: new Error(`no mailbox for ${EMAIL}`) });

  it("names nobody in the log: neither in its message, nor its stack, nor its cause", () => {
    const text = JSON.stringify(errorLogSerializer(refused()));
    expect(text).toContain("The provider refused [email address] ([phone number])");
    expect(text).toContain("no mailbox for [email address]");
    expect(text).not.toContain(EMAIL);
    expect(text).not.toContain(PHONE);
  });

  it("names nobody in an error report", () => {
    const event = scrubErrorEvent({ type: undefined, exception: { values: [{ type: "Error", value: refused().message }] } });
    expect(event.exception?.values?.[0]?.value).toBe("The provider refused [email address] ([phone number])");
  });
});

describe("scrubErrorEvent exception values", () => {
  it("redacts parameters in every exception value, including linked causes", () => {
    const event: ErrorEvent = {
      type: undefined,
      exception: {
        values: [
          { type: "error", value: `duplicate key value violates unique constraint "${CONSTRAINT}"` },
          { type: "DrizzleQueryError", value: `Failed query: ${SQL}\nparams: c1,email,${EMAIL},${PHONE}` },
          { type: "Error" },
        ],
      },
    };
    const out = scrubErrorEvent(event);
    expect(out.exception?.values?.[0]?.value).toBe(`duplicate key value violates unique constraint "${CONSTRAINT}"`);
    expect(out.exception?.values?.[1]?.value).toBe(`Failed query: ${SQL}\nparams: [redacted]`);
    expect(out.exception?.values?.[2]).toEqual({ type: "Error" });
    const text = JSON.stringify(out);
    expect(text).not.toContain("aileen");
    expect(text).not.toContain("0141");
  });

  it("still scrubs the request when exception values are present", () => {
    const out = scrubErrorEvent({
      type: undefined,
      request: { url: `https://api.example.test/people/search?q=${EMAIL}` },
      exception: { values: [{ value: `Failed query: ${SQL}\nparams: ${EMAIL}` }] },
    });
    expect(out.request?.url).toBe("https://api.example.test/people/search?[redacted]");
    expect(out.exception?.values?.[0]?.value).toBe(`Failed query: ${SQL}\nparams: [redacted]`);
  });
});

describe("scrubBreadcrumb", () => {
  it("strips the query from an http breadcrumb's data.url and message", () => {
    const crumb: Breadcrumb = {
      type: "http",
      category: "http",
      message: `GET https://api.example.test/clients/search?${PHONE_QUERY}`,
      data: {
        url: `https://api.example.test/clients/search?${PHONE_QUERY}`,
        method: "GET",
        status_code: 200,
      },
    };
    const out = scrubBreadcrumb(crumb);
    expect(out).not.toBeNull();
    expect(out?.data).toEqual({
      url: "https://api.example.test/clients/search?[redacted]",
      method: "GET",
      status_code: 200,
    });
    expect(out?.message).toBe("GET https://api.example.test/clients/search?[redacted]");
  });

  it("removes the query and fragment @sentry/node-core moves out of an outgoing request's url", () => {
    // @sentry/node-core 10.60 (utils/outgoingFetchRequest.js getBreadcrumbData)
    // writes the url without its query, then the query and fragment as their own keys.
    const crumb: Breadcrumb = {
      type: "http",
      category: "http",
      data: {
        url: "https://api.example.test/clients/search",
        "http.method": "GET",
        "http.query": "?q=Aileen",
        "http.fragment": "#top",
        status_code: 200,
      },
    };
    const out = scrubBreadcrumb(crumb);
    expect(JSON.stringify(out)).not.toContain("Aileen");
    expect(out.data).toEqual({ url: "https://api.example.test/clients/search", "http.method": "GET", status_code: 200 });
  });

  it("leaves a non-http breadcrumb's message alone", () => {
    const crumb: Breadcrumb = { category: "console", message: "what is this? a question" };
    expect(scrubBreadcrumb(crumb)).toEqual({ category: "console", message: "what is this? a question" });
  });

  it("ignores a non-string data.url", () => {
    const crumb: Breadcrumb = { type: "http", data: { url: 42 } };
    expect(scrubBreadcrumb(crumb)).toEqual({ type: "http", data: { url: 42 } });
  });

  it("passes a breadcrumb with no data through", () => {
    expect(scrubBreadcrumb({ message: "hello" })).toEqual({ message: "hello" });
  });
});

describe("scrubTransaction", () => {
  function transaction(): ScrubbableTransaction {
    return {
      type: "transaction",
      request: {
        url: `https://api.example.test/people/search?q=${EMAIL}`,
        query_string: `q=${EMAIL}`,
        method: "GET",
      },
      contexts: {
        trace: {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000001",
          data: {
            "url.full": `https://api.example.test/people/search?q=${EMAIL}`,
            "http.target": `/people/search?q=${EMAIL}`,
            "url.query": `q=${EMAIL}`,
            "http.method": "GET",
          },
        },
      },
      spans: [
        {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000002",
          start_timestamp: 1,
          data: {
            "http.url": `https://api.example.test/clients/search?${PHONE_QUERY}`,
            "url.full": `https://api.example.test/clients/search?${PHONE_QUERY}`,
            "http.target": `/clients/search?${PHONE_QUERY}`,
            "url.query": PHONE_QUERY,
            "http.status_code": 200,
          },
        },
        {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000003",
          start_timestamp: 2,
          data: { "db.system": "postgresql" },
        },
      ],
    };
  }

  it("scrubs request.url and query_string", () => {
    const out = scrubTransaction(transaction());
    expect(out.request?.url).toBe("https://api.example.test/people/search?[redacted]");
    expect(out.request?.query_string).toBeUndefined();
    expect(out.request?.method).toBe("GET");
  });

  it("scrubs the trace context data", () => {
    const out = scrubTransaction(transaction());
    expect(out.contexts?.trace?.data).toEqual({
      "url.full": "https://api.example.test/people/search?[redacted]",
      "http.target": "/people/search?[redacted]",
      "http.method": "GET",
    });
  });

  it("scrubs every span's data and leaves unrelated attributes alone", () => {
    const out = scrubTransaction(transaction());
    expect(out.spans?.[0]?.data).toEqual({
      "http.url": "https://api.example.test/clients/search?[redacted]",
      "url.full": "https://api.example.test/clients/search?[redacted]",
      "http.target": "/clients/search?[redacted]",
      "http.status_code": 200,
    });
    expect(out.spans?.[1]?.data).toEqual({ "db.system": "postgresql" });
  });

  it("leaves no trace of either search term anywhere in the transaction", () => {
    const serialised = JSON.stringify(scrubTransaction(transaction()));
    expect(serialised).not.toContain("aileen");
    expect(serialised).not.toContain("0141");
  });

  // Blake, 13 November 2026 ("Strip browser details, say so"): the privacy
  // page says the API's timing records carry no address, identifier or
  // browser details.
  it("keeps no browser details: no request header, and no user agent in either convention, on the trace or any span", () => {
    const out = scrubTransaction({
      type: "transaction",
      request: {
        url: "https://api.example.test/venues/0f0f0f0f-0000-4000-8000-000000000001",
        method: "GET",
        headers: { "User-Agent": "ProbeBrowser/9.9", "accept-language": "gd-GB", referer: "https://example.test/plan", accept: "application/json" },
      },
      contexts: {
        trace: {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000001",
          data: {
            "user_agent.original": "ProbeBrowser/9.9",
            "http.user_agent": "ProbeBrowser/9.9",
            "http.request.header.accept_language": "gd-GB",
            "HTTP.REQUEST.HEADER.USER_AGENT": "ProbeBrowser/9.9",
            "http.response.header.content_type": "application/json",
            "http.method": "GET",
            "http.route": "/venues/:id",
          },
        },
      },
      spans: [{
        trace_id: "00000000000000000000000000000001",
        span_id: "0000000000000002",
        start_timestamp: 1,
        data: { "User_Agent.Original": "ProbeBrowser/9.9", "http.request.header.referer": "https://example.test/plan", "db.system": "postgresql" },
      }],
    });
    expect(out.request?.headers).toBeUndefined();
    expect(out.request?.method).toBe("GET");
    // On its route's pattern: no record's id (the next test).
    expect(out.request?.url).toBe("https://api.example.test/venues/:id");
    expect(out.contexts?.trace?.data).toEqual({
      "http.response.header.content_type": "application/json",
      "http.method": "GET",
      "http.route": "/venues/:id",
    });
    expect(out.spans?.[0]?.data).toEqual({ "db.system": "postgresql" });
    const text = JSON.stringify(out);
    expect(text).not.toContain("ProbeBrowser");
    expect(text).not.toContain("gd-GB");
  });

  // #355's verification (13 November 2026): the page says a timing record
  // carries no identifier, so no URL in one names a record.
  it("names no record in any URL under any key: the request's own on its route, every other with each record's segment replaced", () => {
    const VENUE = "0f0f0f0f-0000-4000-8000-000000000001";
    const CLERK_USER = "user_2NNEqL2nrIRdJ194ndJqAHwEfxC";
    // Clerk's ids are 27 letters and digits: about one in a hundred has no digit.
    const CLERK_USER_NO_DIGIT = "user_AbCdEfGhIjKlMnOpQrStUvWxYzA";
    // A code spelled only in letters: no pattern of segments could tell it
    // from a word, so only the route's pattern takes it out.
    const CODE = "qwertyzx";
    const out = scrubTransaction({
      type: "transaction",
      transaction: "GET /bookings/:bookingId",
      request: { url: `https://api.example.test/bookings/${CODE}?view=full`, method: "GET" },
      contexts: {
        trace: {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000001",
          data: {
            "http.route": "/bookings/:bookingId",
            // The SDK's own plain key beside the conventional ones.
            url: `https://api.example.test/bookings/${CODE}`,
            "url.full": `https://api.example.test/bookings/${CODE}`,
            "http.target": `/bookings/${CODE}?view=full`,
            "url.path": `/bookings/${CODE}`,
            "http.method": "GET",
          },
        },
      },
      spans: [
        {
          // Fastify's own span for the request, which writes its path again.
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000002",
          start_timestamp: 1,
          description: "request",
          data: { "url.path": `/bookings/${CODE}?view=full`, "http.route": "/bookings/:bookingId" },
        },
        {
          // An outgoing call.
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000003",
          start_timestamp: 2,
          description: `GET https://api.clerk.example/v1/users/${CLERK_USER}`,
          data: { url: `https://api.clerk.example/v1/users/${CLERK_USER}`, "http.url": `https://api.clerk.example/v1/users/${CLERK_USER}`, "url.path": `/v1/venues/${VENUE}/rooms` },
        },
        {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000004",
          start_timestamp: 3,
          description: `GET https://api.clerk.example/v1/users/${CLERK_USER_NO_DIGIT}`,
          data: { url: `https://api.clerk.example/v1/users/${CLERK_USER_NO_DIGIT}` },
        },
      ],
      breadcrumbs: [{ category: "http", data: { url: "https://api.stripe.example/v1/checkout/sessions/cs_live_a1B2c3D4e5F6" } }],
    });
    // The request this times: its route's pattern, wherever its path appears.
    expect(out.request?.url).toBe("https://api.example.test/bookings/:bookingId?[redacted]");
    expect(out.contexts?.trace?.data).toEqual({
      "http.route": "/bookings/:bookingId",
      url: "https://api.example.test/bookings/:bookingId",
      "url.full": "https://api.example.test/bookings/:bookingId",
      "http.target": "/bookings/:bookingId?[redacted]",
      "url.path": "/bookings/:bookingId",
      "http.method": "GET",
    });
    expect(out.spans?.[0]?.data).toEqual({ "url.path": "/bookings/:bookingId?[redacted]", "http.route": "/bookings/:bookingId" });
    // An outgoing call: each segment that names a record, kept words beside it.
    expect(out.spans?.[1]?.data).toEqual({
      url: "https://api.clerk.example/v1/users/:id",
      "http.url": "https://api.clerk.example/v1/users/:id",
      "url.path": "/v1/venues/:id/rooms",
    });
    expect(out.spans?.[1]?.description).toBe("GET https://api.clerk.example/v1/users/:id");
    expect(out.spans?.[2]?.data).toEqual({ url: "https://api.clerk.example/v1/users/:id" });
    // A timing record needs no breadcrumbs, which carry outgoing calls' URLs.
    expect(out.breadcrumbs).toBeUndefined();
    expect(out.transaction).toBe("GET /bookings/:bookingId");
    const text = JSON.stringify(out);
    for (const id of [CODE, VENUE, CLERK_USER, CLERK_USER_NO_DIGIT, "cs_live_a1B2c3D4e5F6"]) expect(text).not.toContain(id);
  });

  it("names no record in the name of a transaction no route matched, nor in a short code with a digit", () => {
    const out = scrubTransaction({
      type: "transaction",
      transaction: "GET /p/AB12CD/print",
      request: { url: "https://api.example.test/p/AB12CD/print", method: "GET" },
      contexts: { trace: { trace_id: "00000000000000000000000000000001", span_id: "0000000000000001", data: { "url.path": "/p/AB12CD/print" } } },
    });
    expect(out.transaction).toBe("GET /p/:id/print");
    expect(out.request?.url).toBe("https://api.example.test/p/:id/print");
    expect(out.contexts?.trace?.data).toEqual({ "url.path": "/p/:id/print" });
    // A route that is not a path ("*", Fastify's catch-all) is no pattern to put a path on.
    const caught = scrubTransaction({
      type: "transaction",
      transaction: "GET *",
      request: { url: "https://api.example.test/p/AB12CD", method: "GET" },
      contexts: { trace: { trace_id: "00000000000000000000000000000001", span_id: "0000000000000001", data: { "http.route": "*" } } },
    });
    expect(caught.request?.url).toBe("https://api.example.test/p/:id");
    expect(caught.contexts?.trace?.data).toEqual({ "http.route": "*" });
    // The route's own words, long ones included, its versions and short tokens stay.
    expect(withoutIdentifiers("https://api.example.test/v1/health/version")).toBe("https://api.example.test/v1/health/version");
    expect(withoutIdentifiers("/venues/:id/rooms?[redacted]")).toBe("/venues/:id/rooms?[redacted]");
    expect(withoutIdentifiers("/events/:id/changes-awaiting-acknowledgement")).toBe("/events/:id/changes-awaiting-acknowledgement");
    expect(withoutIdentifiers("/v1/h2645/x")).toBe("/v1/h2645/x");
    // A long token in both cases is an id from twenty characters, not nineteen.
    expect(withoutIdentifiers("/v1/users/AbCdEfGhIjKlMnOpQrS")).toBe("/v1/users/AbCdEfGhIjKlMnOpQrS");
    expect(withoutIdentifiers("/v1/users/AbCdEfGhIjKlMnOpQrSt")).toBe("/v1/users/:id");
  });

  // Found while checking #355's verification at 48004a5b (14 November 2026):
  // a push endpoint at FCM (Chrome's) ends in the device's token, which has a
  // colon in it, and a push that ends before its route's reply puts that URL
  // in the request's record.
  it("names no device in a push endpoint's URL, colon and all", () => {
    const TOKEN = "fakeDev1ceTok:APA91bFAKE-push-0123456789-abcdefABCDEF";
    const endpoint = `https://fcm.googleapis.com/fcm/send/${TOKEN}`;
    const out = scrubTransaction({
      type: "transaction",
      transaction: "POST /venues/:venueId/requests",
      contexts: { trace: { trace_id: "00000000000000000000000000000001", span_id: "0000000000000001", data: { "http.route": "/venues/:venueId/requests" } } },
      spans: [{
        trace_id: "00000000000000000000000000000001",
        span_id: "0000000000000002",
        start_timestamp: 1,
        description: `POST ${endpoint}`,
        data: { "url.full": endpoint, "url.path": `/fcm/send/${TOKEN}`, "http.url": endpoint },
      }],
    });
    expect(out.spans?.[0]?.description).toBe("POST https://fcm.googleapis.com/fcm/send/:id");
    expect(out.spans?.[0]?.data).toEqual({
      "url.full": "https://fcm.googleapis.com/fcm/send/:id",
      "url.path": "/fcm/send/:id",
      "http.url": "https://fcm.googleapis.com/fcm/send/:id",
    });
    expect(JSON.stringify(out)).not.toContain("APA91b");
    // Each rule on its own: a short token with a digit, and a long one in both
    // cases with none; and either with what makes it an id only after its colon.
    expect(withoutIdentifiers("/fcm/send/ab1:cd")).toBe("/fcm/send/:id");
    expect(withoutIdentifiers("/fcm/send/abc:d1")).toBe("/fcm/send/:id");
    expect(withoutIdentifiers("/fcm/send/AbCdEfGhIj:KlMnOpQrSt")).toBe("/fcm/send/:id");
    expect(withoutIdentifiers("/fcm/send/abcdefghij:KLMNOPQRSt")).toBe("/fcm/send/:id");
    // An API's own words with a colon in them stay.
    expect(withoutIdentifiers("/v1/projects/venviewer/messages:send")).toBe("/v1/projects/venviewer/messages:send");
  });

  // #355's verification at 4e2acb3e (14 November 2026): with colons counted,
  // a long or digit-bearing placeholder would have been taken for an id.
  it("keeps a route's placeholders, however long, in its name and route", () => {
    expect(withoutIdentifiers("/runtime-package-previews/:runtimePackageVersionId")).toBe("/runtime-package-previews/:runtimePackageVersionId");
    expect(withoutIdentifiers("/slots/:slot1Id/seats")).toBe("/slots/:slot1Id/seats");
    const out = scrubTransaction({
      type: "transaction",
      transaction: "GET /runtime-package-previews/:runtimePackageVersionId",
      request: { url: "https://api.example.test/runtime-package-previews/a1b2c3d4e5", method: "GET" },
      contexts: { trace: { trace_id: "00000000000000000000000000000001", span_id: "0000000000000001", data: { "http.route": "/runtime-package-previews/:runtimePackageVersionId" } } },
    });
    expect(out.transaction).toBe("GET /runtime-package-previews/:runtimePackageVersionId");
    expect(out.contexts?.trace?.data).toEqual({ "http.route": "/runtime-package-previews/:runtimePackageVersionId" });
    expect(out.request?.url).toBe("https://api.example.test/runtime-package-previews/:runtimePackageVersionId");
  });

  // #355's review at 33db2ba1 (WX3, WX4; 18 November 2026): fail closed on
  // what the SDK would add were its data collection widened, and cut any
  // user[:password]@ from a URL's origin.
  it("keeps no user, tags or extra data, and no user or password in any URL's origin", () => {
    const out = scrubTransaction({
      type: "transaction",
      transaction: "GET /venues/:venueId",
      user: { ip_address: "203.0.113.9", id: "user_2NNEqL2nrIRdJ194ndJqAHwEfxC" },
      tags: { "route.url": "/venues/:venueId", visitor: "returning" },
      extra: { note: "Severe peanut allergy" },
      request: { url: "https://api.example.test/venues/qwertyzx", method: "GET" },
      contexts: { trace: { trace_id: "00000000000000000000000000000001", span_id: "0000000000000001", data: { "http.route": "/venues/:venueId" } } },
      spans: [{
        trace_id: "00000000000000000000000000000001",
        span_id: "0000000000000002",
        start_timestamp: 1,
        description: "GET https://ops:secret-9f@files.example.test/v1/report",
        data: { "url.full": "https://ops:secret-9f@files.example.test/v1/report" },
      }],
    });
    expect(out.user).toBeUndefined();
    expect(out.tags).toBeUndefined();
    expect(out.extra).toBeUndefined();
    expect(out.spans?.[0]?.description).toBe("GET https://files.example.test/v1/report");
    expect(out.spans?.[0]?.data).toEqual({ "url.full": "https://files.example.test/v1/report" });
    const text = JSON.stringify(out);
    for (const marker of ["203.0.113.9", "user_2NNEqL2nrIRdJ194ndJqAHwEfxC", "returning", "peanut", "secret-9f", "ops:"]) expect(text).not.toContain(marker);
  });

  it("finds the request's own path in its trace where the record has no request, and cuts fragments", () => {
    const out = scrubTransaction({
      type: "transaction",
      contexts: {
        trace: {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000001",
          data: {
            "http.route": "/bookings/:bookingId",
            "url.full": "https://api.example.test/bookings/qwertyzx#note",
            url: "https://api.example.test/bookings/qwertyzx",
            "url.fragment": "note",
          },
        },
      },
      // An outgoing call's span, with the fragment also as its own attribute
      // (@sentry/opentelemetry and @sentry/core's fetch write it from the URL's hash, 10.60).
      spans: [{ trace_id: "00000000000000000000000000000001", span_id: "0000000000000002", start_timestamp: 1, data: { "http.url": "https://cdn.example.test/p/AB12CD/print#section-2", "http.fragment": "#section-2" } }],
    });
    expect(out.contexts?.trace?.data).toEqual({
      "http.route": "/bookings/:bookingId",
      "url.full": "https://api.example.test/bookings/:bookingId",
      url: "https://api.example.test/bookings/:bookingId",
    });
    expect(out.spans?.[0]?.data).toEqual({ "http.url": "https://cdn.example.test/p/:id/print" });
  });

  it("drops the request body, the caller's address and credentials, and the query in url.path", () => {
    const out = scrubTransaction({
      type: "transaction",
      request: {
        url: "https://api.example.test/public/enquiries",
        method: "POST",
        data: JSON.stringify({ email: EMAIL, otherAllergies: "peanut" }),
        headers: { "X-Forwarded-For": "203.0.113.77, 10.0.0.1", "x-real-ip": "203.0.113.77", authorization: "Bearer fictional", "user-agent": "test" },
      },
      contexts: {
        trace: {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000001",
          data: { "http.client_ip": "203.0.113.77", "client.address": "203.0.113.77", "http.method": "POST" },
        },
      },
      spans: [{
        trace_id: "00000000000000000000000000000001",
        span_id: "0000000000000002",
        start_timestamp: 1,
        data: { "url.path": `/people/search?q=${EMAIL}`, "network.peer.address": "203.0.113.77" },
      }],
    });
    expect(out.request?.data).toBeUndefined();
    expect(out.request?.headers).toBeUndefined();
    expect(out.contexts?.trace?.data).toEqual({ "http.method": "POST" });
    expect(out.spans?.[0]?.data).toEqual({ "url.path": "/people/search?[redacted]" });
    const serialised = JSON.stringify(out);
    expect(serialised).not.toContain("203.0.113.77");
    expect(serialised).not.toContain("peanut");
  });

  it("ignores URL attributes that are not strings and a transaction with no spans or contexts", () => {
    const out = scrubTransaction({
      type: "transaction",
      spans: [
        {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000004",
          start_timestamp: 3,
          data: { "url.full": 7 },
        },
      ],
    });
    expect(out.spans?.[0]?.data).toEqual({ "url.full": 7 });
    expect(scrubTransaction({ type: "transaction" })).toEqual({ type: "transaction" });
  });
});

// ---------------------------------------------------------------------------
// A guest plan's claim secret travels in the X-Plan-Claim-Secret header on
// every anonymous read and save of that plan (routes/public-configs.ts).
// Whoever holds it can claim the plan and read its notes, so it never reaches
// an error report: not in an event's request headers, not in a transaction's,
// and not in the attribute the SDK's http instrumentation writes for each
// request header (@sentry/core 10.60 utils/request.js,
// httpHeadersToSpanAttributes: `http.request.header.<name, dashes as underscores>`).
// ---------------------------------------------------------------------------

const CLAIM_SECRET = "synthetic-claim-secret-0123456789abcdefghijklmnopq";

describe("a guest plan's claim secret", () => {
  it("is dropped from an error event's request headers, as Node names it and as the browser sends it", () => {
    for (const name of ["x-plan-claim-secret", "X-Plan-Claim-Secret"]) {
      const out = scrubErrorEvent({
        type: undefined,
        request: {
          url: "https://api.example.test/public/configurations/0f0f0f0f-0000-4000-8000-000000000001",
          method: "GET",
          headers: { [name]: CLAIM_SECRET, "user-agent": "vitest" },
        },
      });
      expect(out.request?.headers).toEqual({ "user-agent": "vitest" });
      expect(JSON.stringify(out)).not.toContain(CLAIM_SECRET);
    }
  });

  it("is dropped from a transaction's request headers and from the header attribute on its trace and spans", () => {
    const out = scrubTransaction({
      type: "transaction",
      request: {
        url: "https://api.example.test/public/configurations/0f0f0f0f-0000-4000-8000-000000000001/objects/batch",
        method: "POST",
        headers: { "x-plan-claim-secret": CLAIM_SECRET, "user-agent": "vitest" },
      },
      contexts: {
        trace: {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000001",
          data: { "http.request.header.x_plan_claim_secret": CLAIM_SECRET, "http.method": "POST" },
        },
      },
      spans: [{
        trace_id: "00000000000000000000000000000001",
        span_id: "0000000000000002",
        start_timestamp: 1,
        data: { "http.request.header.x_plan_claim_secret": CLAIM_SECRET, "http.request.header.user_agent": "vitest" },
      }],
    });
    // A transaction keeps no request header at all (browser details included).
    expect(out.request?.headers).toBeUndefined();
    expect(out.contexts?.trace?.data).toEqual({ "http.method": "POST" });
    expect(out.spans?.[0]?.data).toEqual({});
    expect(JSON.stringify(out)).not.toContain(CLAIM_SECRET);
  });
});

// ---------------------------------------------------------------------------
// One list of credential headers. The SDK writes an attribute for every
// request header on the request's span (@sentry/core 10.60 utils/request.js,
// httpHeadersToSpanAttributes: `http.request.header.<name, dashes as
// underscores>`), so each header in CREDENTIAL_REQUEST_HEADERS loses its
// attribute as well as its place in the request headers, with nothing to add
// by hand when a header joins the list.
// ---------------------------------------------------------------------------

/** The SDK's attribute key for a request header, written out independently of redact.ts. */
const sdkHeaderAttribute = (header: string): string => `http.request.header.${header.replaceAll("-", "_")}`;

function transactionWithHeaderAttributes(attributes: Record<string, string>): ScrubbableTransaction {
  return {
    type: "transaction",
    contexts: { trace: { trace_id: "00000000000000000000000000000001", span_id: "0000000000000001", data: { ...attributes, "http.method": "GET" } } },
    spans: [{ trace_id: "00000000000000000000000000000001", span_id: "0000000000000002", start_timestamp: 1, data: { ...attributes, "db.system": "postgresql" } }],
  };
}

describe("the credential request headers' span attributes", () => {
  it("names the sign-in, cookie and claim-secret headers, the webhook signatures, the MCP session id and Set-Cookie", () => {
    expect([...CREDENTIAL_REQUEST_HEADERS].sort()).toEqual([
      "authorization", "cookie", "mcp-session-id", "set-cookie",
      "stripe-signature", "svix-signature", "webhook-signature", "x-plan-claim-secret",
    ]);
  });

  it("drops the attribute of every header in the list, on the trace and on every span", () => {
    // As a request header every attribute goes (a transaction keeps no browser
    // details); as a response header only the list's do, which is what this
    // checks: content_type, beside them, stays.
    const attributes = Object.fromEntries(CREDENTIAL_REQUEST_HEADERS.flatMap((header) => [
      [sdkHeaderAttribute(header), `value-of-${header}`],
      [`http.response.header.${header.replaceAll("-", "_")}`, `value-of-${header}`],
    ]));
    const out = scrubTransaction(transactionWithHeaderAttributes({ ...attributes, "http.response.header.content_type": "application/json" }));
    expect(out.contexts?.trace?.data).toEqual({ "http.response.header.content_type": "application/json", "http.method": "GET" });
    expect(out.spans?.[0]?.data).toEqual({ "http.response.header.content_type": "application/json", "db.system": "postgresql" });
    expect(JSON.stringify(out)).not.toContain("value-of-");
  });

  it("drops the sign-in header's attribute, which only the SDK's own word list kept back before", () => {
    // 10.60 writes "[Filtered]" because the name contains "auth"; a later
    // version or a dataCollection setting could write the bearer token.
    const out = scrubTransaction(transactionWithHeaderAttributes({ [sdkHeaderAttribute("authorization")]: "Bearer synthetic-session-token" }));
    expect(out.contexts?.trace?.data).toEqual({ "http.method": "GET" });
    expect(out.spans?.[0]?.data).toEqual({ "db.system": "postgresql" });
  });
});

// ---------------------------------------------------------------------------
// Cookies. The sign-in provider keeps the browser's session token in the
// `__session` cookie. Dropping the Cookie header is not enough: the SDK's
// RequestData integration also parses it into `request.cookies` on error
// events and transactions (@sentry/core 10.60 integrations/requestdata.js),
// and its http instrumentation writes one span attribute per cookie,
// `http.request.header.cookie.<name>`, masking the value only when the
// cookie's name is on its word list (utils/request.js).
// ---------------------------------------------------------------------------

const SESSION_TOKEN = "eyJhbGciOiJSUzI1NiJ9.eyJzaWQiOiJzZXNzX3N5bnRoZXRpYyJ9.c3ludGhldGljLXNpZ25hdHVyZQ";
const OTHER_COOKIE_VALUE = "rt_synthetic_returning_visit";
const COOKIE_HEADER = `__session=${SESSION_TOKEN}; vv_returning=${OTHER_COOKIE_VALUE}`;

describe("cookies", () => {
  it("are dropped from an error event: the parsed cookies and the Cookie header, however it is cased", () => {
    for (const name of ["cookie", "Cookie", "COOKIE"]) {
      const out = scrubErrorEvent({
        type: undefined,
        request: {
          url: "https://api.example.test/venues",
          cookies: { __session: SESSION_TOKEN, vv_returning: OTHER_COOKIE_VALUE },
          headers: { [name]: COOKIE_HEADER, "user-agent": "vitest" },
        },
      });
      expect(out.request).not.toHaveProperty("cookies");
      expect(out.request?.headers).toEqual({ "user-agent": "vitest" });
      expect(out.request?.url).toBe("https://api.example.test/venues");
      const text = JSON.stringify(out);
      expect(text).not.toContain(SESSION_TOKEN);
      expect(text).not.toContain(OTHER_COOKIE_VALUE);
    }
  });

  it("are dropped from a transaction: the parsed cookies, the header, and each cookie's attribute on the trace and spans in any casing", () => {
    const out = scrubTransaction({
      type: "transaction",
      request: {
        url: "https://api.example.test/venues",
        cookies: { __session: SESSION_TOKEN, vv_returning: OTHER_COOKIE_VALUE },
        headers: { cookie: COOKIE_HEADER, "user-agent": "vitest" },
      },
      contexts: {
        trace: {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000001",
          data: {
            // As 10.60 writes them: masked for a name on its word list, raw otherwise.
            "http.request.header.cookie.__session": "[Filtered]",
            "http.request.header.cookie.vv_returning": OTHER_COOKIE_VALUE,
            "http.request.header.cookie": "[Filtered]",
            "http.method": "GET",
          },
        },
      },
      spans: [{
        trace_id: "00000000000000000000000000000001",
        span_id: "0000000000000002",
        start_timestamp: 1,
        data: {
          "HTTP.REQUEST.HEADER.COOKIE.VV_RETURNING": OTHER_COOKIE_VALUE,
          "http.request.header.Cookie.__session": SESSION_TOKEN,
          "http.request.header.user_agent": "vitest",
        },
      }],
    });
    expect(out.request).not.toHaveProperty("cookies");
    expect(out.request?.headers).toBeUndefined();
    expect(out.contexts?.trace?.data).toEqual({ "http.method": "GET" });
    expect(out.spans?.[0]?.data).toEqual({});
    const text = JSON.stringify(out);
    expect(text).not.toContain(SESSION_TOKEN);
    expect(text).not.toContain(OTHER_COOKIE_VALUE);
  });

  it("leaves another header whose name only begins like a credential header's", () => {
    // A cookie's attribute sits under `cookie.`; `cookie_consent` is a header of
    // its own. Checked on response headers: a request header's attribute goes
    // whatever its name, as a transaction keeps no browser details.
    const out = scrubTransaction(transactionWithHeaderAttributes({
      "http.response.header.cookie_consent": "granted",
      "http.response.header.authorization_hint": "none",
    }));
    expect(out.contexts?.trace?.data).toEqual({
      "http.response.header.cookie_consent": "granted",
      "http.response.header.authorization_hint": "none",
      "http.method": "GET",
    });
  });
});

// ---------------------------------------------------------------------------
// The other headers a reader of a report could use: the webhook signatures
// (routes/stripe-webhook.ts reads Stripe-Signature, routes/webhooks.ts reads
// Svix-Signature; Webhook-Signature is the Standard Webhooks name, read by no
// route today), the public MCP session id (routes/public-mcp.ts reads it and
// sends a new one back) and Set-Cookie, a response header, listed so its
// attribute goes too. Each is dropped from an event's and a transaction's
// headers in any casing, and its attribute as a request or a response header
// (`http.response.header.<name>`), with any key under it, from the trace and
// every span.
// ---------------------------------------------------------------------------

const FURTHER_CREDENTIALS: Readonly<Record<string, string>> = {
  "stripe-signature": "t=1794355200,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd",
  "svix-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
  "webhook-signature": "v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=",
  "mcp-session-id": "3f1c9a52-7d4e-4b8a-9e61-0c2b5d8f7a14",
  "set-cookie": "__session=synthetic-set-cookie-token; Path=/; HttpOnly",
};

/** A header name as a client might case it: Title-Case. */
const titleCase = (header: string): string =>
  header.split("-").map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join("-");

describe.each(Object.entries(FURTHER_CREDENTIALS))("the %s header", (header, value) => {
  it("is dropped from an error event's request headers, however it is cased", () => {
    for (const name of [header, header.toUpperCase(), titleCase(header)]) {
      const out = scrubErrorEvent({
        type: undefined,
        request: { url: "https://api.example.test/webhooks/clerk", method: "POST", headers: { [name]: value, "user-agent": "vitest" } },
      });
      expect(out.request?.headers).toEqual({ "user-agent": "vitest" });
      expect(JSON.stringify(out)).not.toContain(value);
    }
  });

  it("is dropped from a transaction's request headers, and its attribute as a request or a response header from the trace and every span", () => {
    const name = header.replaceAll("-", "_");
    const out = scrubTransaction({
      type: "transaction",
      request: { url: "https://api.example.test/webhooks/clerk", method: "POST", headers: { [titleCase(header)]: value, "user-agent": "vitest" } },
      contexts: {
        trace: {
          trace_id: "00000000000000000000000000000001",
          span_id: "0000000000000001",
          data: { [`http.request.header.${name}`]: value, [`http.response.header.${name}`]: value, "http.method": "POST" },
        },
      },
      spans: [{
        trace_id: "00000000000000000000000000000001",
        span_id: "0000000000000002",
        start_timestamp: 1,
        // Upper case as a response header: a request header's attribute goes
        // whatever its name, so only here does the list's casing decide.
        data: { [`HTTP.RESPONSE.HEADER.${name.toUpperCase()}`]: value, [`http.response.header.${name}.__session`]: value, "db.system": "postgresql" },
      }],
    });
    expect(out.request?.headers).toBeUndefined();
    expect(out.contexts?.trace?.data).toEqual({ "http.method": "POST" });
    expect(out.spans?.[0]?.data).toEqual({ "db.system": "postgresql" });
    expect(JSON.stringify(out)).not.toContain(value);
  });
});

// ---------------------------------------------------------------------------
// The caller's address. Every header the scrubbers drop for carrying an
// address loses its span attribute too: 10.60 writes "[Filtered]" for these
// only because their names contain "forwarded" or "-ip".
// ---------------------------------------------------------------------------

describe("an address header's span attribute", () => {
  it.each(["x-forwarded-for", "x-real-ip", "forwarded", "cf-connecting-ip", "true-client-ip"])(
    "is dropped for %s, in any casing, as a request or a response header",
    (header) => {
      const name = header.replaceAll("-", "_");
      const out = scrubTransaction(transactionWithHeaderAttributes({
        [`http.request.header.${name}`]: "203.0.113.77",
        [`HTTP.REQUEST.HEADER.${name.toUpperCase()}`]: "203.0.113.77, 10.0.0.1",
        [`HTTP.RESPONSE.HEADER.${name.toUpperCase()}`]: "203.0.113.77",
        [`http.response.header.${name}`]: "203.0.113.77",
      }));
      expect(out.contexts?.trace?.data).toEqual({ "http.method": "GET" });
      expect(out.spans?.[0]?.data).toEqual({ "db.system": "postgresql" });
    },
  );
});
