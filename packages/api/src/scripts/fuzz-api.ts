import { mkdir, writeFile } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import type { z } from "zod";
import { operatorArguments, startedWithThisFile } from "../lib/operator-script.js";
import { extractRoutes } from "../test-support/route-tree.js";
import { dice, EXTREME_DATES, EXTREME_TEXTS, seedFrom, type Dice } from "./fuzz/seeded.js";
import { accepts, changedOnePlace, isRecord, validSamples, watchSchemas, type Json } from "./fuzz/shapes.js";
import { FUZZ_DATABASE, FUZZ_DATABASE_VARIABLE, fuzzDatabaseUrl, fuzzEnvironment, refuseTheOutside } from "./fuzz/target.js";
import { adoptEnvironment, rebuildDatabase } from "./journeys-stack.js";

// ---------------------------------------------------------------------------
// The API's fuzzer: looks for an input that crashes it.
//
//   VENVIEWER_FUZZ_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_fuzz_test \
//     pnpm --filter @omnitwin/api fuzz [--seed 7] [--seconds 60] [--only "POST /venues"]
//
// It empties and migrates that disposable database, fills it from the
// journeys' seed, builds the real app on it and, through app.inject:
//   1. lists every route from the app's own route tree;
//   2. finds, for each, ids that exist, a caller it lets in and the contracts
//      it reads its body and query with (fuzz/shapes.ts);
//   3. makes records through the app, so that later routes have some to act on;
//   4. sends each route hostile addresses, headers, bodies and queries, and
//      its own valid ones with one place at a time made extreme;
//   5. reads everything again, because a value that was saved can break the
//      page that reads it; then the routes that delete; then the sockets.
//
// A find is an answer of 500, a refusal that is not { error, code }, no answer
// in ten seconds, or an exception nobody caught. A 503 in the project's own
// words (storage that does not answer, say) is not one: it is counted apart.
//
// Every find is printed with the request that made it and the first line of
// the app's own code in its stack, and all are written, with the seed, under
// .test-results/fuzz-api/. The same seed and --only send the same inputs.
// ---------------------------------------------------------------------------

const say = (line: string): void => { process.stdout.write(`${line}\n`); };
const began = performance.now();
/** A line with how long the run has been going, so that a slow machine is not taken for a slow app. */
const step = (line: string): void => { say(`[${String(Math.round((performance.now() - began) / 1000))} s] ${line}`); };

const ANSWER_WITHIN_MS = 10_000;
const MARK = "fuzzmark";
const METHODS_WITH_A_BODY = new Set(["POST", "PUT", "PATCH", "DELETE"]);

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

interface Route {
  readonly key: string;
  readonly method: Method;
  /** The path as pieces: text, and a parameter's name. */
  readonly pieces: readonly ({ readonly text: string } | { readonly parameter: string; readonly hint: string })[];
}

/** Fails to prove that failures are reported. */
const FAILS_ON_PURPOSE = "POST /admin/observability/sentry-check";

/** Faults this fuzzer has shown whose repair is on its way in another change: named at the end of a run, but no reason to fail it. Take a line out once its repair is in. */
const OPEN_FAULTS: readonly { readonly where: string; readonly says: string; readonly task: string }[] = [
  { where: "POST /opportunities", says: "A new event's venue is missing", task: "T-1043" },
  { where: "POST /opportunities/:id/tasks", says: "follow_up_tasks_assigned_to_fkey", task: "T-1043" },
  { where: "POST /proposals", says: "proposals_venue_id_fkey", task: "T-1043" },
  { where: "POST /bookings/:id/transition", says: "bookings_rank_hold_only", task: "T-1033" },
];
const openTaskOf = (find: Find): string | undefined => OPEN_FAULTS.find(({ where, says }) => find.where === where && find.why.includes(says))?.task;

interface Caller {
  readonly name: string;
  /** The test-only identity NODE_ENV=test accepts; null for nobody. */
  readonly identity: Readonly<Record<string, string | null>> | null;
}

interface Sent {
  readonly route: Route;
  readonly caller: Caller;
  readonly url: string;
  /** Exactly what goes over the wire. */
  readonly payload: string | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly how: string;
}

interface Answer { readonly status: number; readonly body: unknown; readonly text: string; readonly isJson: boolean }

interface Find { readonly kind: string; readonly where: string; readonly why: string; readonly times: number; readonly first: { readonly how: string; readonly caller: string; readonly method: string; readonly url: string; readonly payload: string | undefined; readonly headers: Readonly<Record<string, string>>; readonly answer: string } }

function routesOf(server: FastifyInstance): Route[] {
  const routes: Route[] = [];
  for (const key of extractRoutes(server.printRoutes({ commonPrefix: false }))) {
    const space = key.indexOf(" ");
    const method = key.slice(0, space);
    if (method !== "GET" && method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") continue;
    const path = key.slice(space + 1);
    if (path.startsWith("/ws/")) continue; // asked over a socket, below
    const pieces: (Route["pieces"][number])[] = [];
    let before = "";
    for (const part of path.split(/(:[A-Za-z0-9_]+(?:\|:[A-Za-z0-9_]+)*)/u)) {
      if (part === "") continue;
      if (part.startsWith(":")) {
        const parameter = part.split("|")[0]?.slice(1) ?? "id";
        pieces.push({ parameter, hint: parameter === "id" ? (before.split("/").filter((word) => word !== "").at(-1) ?? "id") : parameter });
      } else {
        pieces.push({ text: part });
        before = part;
      }
    }
    routes.push({ key: `${method} ${path}`, method, pieces });
  }
  return routes.sort((a, b) => a.key.localeCompare(b.key));
}

/** The text as an address can carry it: half of a surrogate pair cannot be written there. */
const writable = (text: string): string => text.replace(/\p{Cs}/gu, "\ufffd");

const parametersOf = (route: Route): readonly { readonly parameter: string; readonly hint: string }[] =>
  route.pieces.filter((piece): piece is { parameter: string; hint: string } => "parameter" in piece);

function addressOf(route: Route, values: readonly string[], raw = false): string {
  let index = 0;
  return route.pieces.map((piece) => {
    if ("text" in piece) return piece.text;
    const value = values[index] ?? "";
    index += 1;
    return raw ? value : encodeURIComponent(writable(value));
  }).join("");
}

// --- What the fuzzer knows of the database and of what the app has answered --

class Known {
  private readonly tables = new Map<string, string[]>();
  private readonly told = new Map<string, Set<string>>();

  public constructor(private readonly pool: Pool) {}

  /** Reads the ids of every table again. */
  public async refresh(): Promise<number> {
    const found = await this.pool.query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'id' AND data_type = 'uuid'");
    let rows = 0;
    for (const { name } of found.rows) {
      const ids = await this.pool.query<{ id: string }>(`SELECT id::text AS id FROM "${name}" ORDER BY ctid LIMIT 30`);
      this.tables.set(name, ids.rows.map((row) => row.id));
      rows += ids.rows.length;
    }
    return rows;
  }

  /** Keeps the short texts of an answer by the name they came under: tokens, codes, slugs and secrets the app hands out. */
  public hear(value: unknown, depth = 0): void {
    if (depth > 6) return;
    if (Array.isArray(value)) { for (const item of value.slice(0, 5)) this.hear(item, depth + 1); return; }
    if (!isRecord(value)) return;
    for (const [name, item] of Object.entries(value)) {
      if (typeof item === "string" && item.length > 0 && item.length <= 200) {
        const kept = this.told.get(name) ?? new Set<string>();
        if (kept.size < 12) kept.add(item);
        this.told.set(name, kept);
      } else this.hear(item, depth + 1);
    }
  }

  /** Values for a parameter or a field by its name, the likeliest first. */
  public readonly idsFor = (name: string): readonly string[] => {
    const stem = name.replace(/Ids?$/u, "").replace(/([a-z])([A-Z])/gu, "$1_$2").replace(/-/gu, "_").toLowerCase().replace(/s$/u, "").replace(/ie$/u, "y");
    const also: Readonly<Record<string, string>> = { room: "space", config: "configuration", layout: "configuration", deal: "opportunity", person: "contact", loadout: "reference_loadout", thread: "conversation_thread", task: "ops_task", owner_user: "user", assigned_to: "user", assignee: "user" };
    const words = [stem, also[stem] ?? "", stem.split("_").at(-1) ?? ""].filter((word) => word !== "");
    const plural = (word: string): string => (word.endsWith("y") ? `${word.slice(0, -1)}ies` : `${word}s`);
    const chosen: string[] = [];
    for (const word of words) {
      const exact = this.tables.get(plural(word));
      if (exact !== undefined) chosen.push(...exact);
    }
    for (const [table, ids] of this.tables) if (words.some((word) => table.includes(word))) chosen.push(...ids.slice(0, 4));
    // A code, token or slug goes by its last word too: venueSlug is some answer's slug.
    const lastWord = /[A-Z]?[a-z]+$/u.exec(name)?.[0].toLowerCase() ?? name;
    chosen.push(...(this.told.get(name) ?? []), ...(this.told.get(lastWord) ?? []));
    if (/(date|day)$/iu.test(name)) chosen.unshift("2031-06-14", new Date().toISOString().slice(0, 10));
    if (/(version|revision|number|index)$/iu.test(name)) chosen.unshift("1");
    return [...new Set(chosen)];
  };

  /** From here on the database itself notes each table a transaction changes. A row that was only locked is no change, and a note made in a transaction that is taken back goes with it. */
  public async watchWrites(): Promise<void> {
    await this.pool.query(`
      CREATE SCHEMA IF NOT EXISTS fuzz;
      CREATE UNLOGGED TABLE IF NOT EXISTS fuzz.written (name text NOT NULL);
      CREATE OR REPLACE FUNCTION fuzz.note() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO fuzz.written VALUES (TG_TABLE_NAME); RETURN NULL; END $$;
      DO $$ DECLARE changed regclass; BEGIN
        FOR changed IN SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relispartition LOOP
          EXECUTE format('CREATE OR REPLACE TRIGGER zz_fuzz_note AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION fuzz.note()', changed);
        END LOOP;
      END $$`);
  }

  /** The tables that committed transactions changed since this was last asked. */
  public async written(): Promise<readonly string[]> {
    const { rows } = await this.pool.query<{ name: string }>("DELETE FROM fuzz.written RETURNING name");
    return [...new Set(rows.map((row) => row.name))].sort();
  }

  /** One id of every table, for a parameter whose name says nothing. */
  public oneOfEach(): readonly string[] {
    return [...this.tables.values()].flatMap((ids) => ids.slice(0, 1));
  }
}

// --- One run -----------------------------------------------------------------

interface Reached {
  readonly route: Route;
  readonly caller: Caller;
  readonly values: readonly string[];
  readonly status: number;
  readonly body: z.ZodType | null;
  readonly query: z.ZodType | null;
}

interface Contracts { body: z.ZodType | null; query: z.ZodType | null }

class Run {
  private readonly finds = new Map<string, Find>();
  /** The last error the app logged since the present request was sent. */
  private logged = "";
  private readonly quietErrors = new Map<string, number>();
  private readonly halfDone = new Map<string, { times: number; first: string }>();
  private readonly uncaught: string[] = [];
  private contracts: Contracts = { body: null, query: null };
  private sentSoFar = 0;
  private readonly byStatus = new Map<number, number>();
  private readonly routesAsked = new Set<string>();
  private readonly letIn = new Map<string, Record<string, string>>();
  public server: FastifyInstance | null = null;

  public constructor(private readonly known: Known) {
    for (const event of ["unhandledRejection", "uncaughtException"] as const) {
      process.on(event, (error: unknown) => { this.uncaught.push(`${event}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`); });
    }
  }

  public get count(): number { return this.sentSoFar; }
  public get asked(): number { return this.routesAsked.size; }
  public get statuses(): ReadonlyMap<number, number> { return this.byStatus; }
  public get allFinds(): readonly Find[] { return [...this.finds.values()]; }
  /** Who was answered with success, and how the answer began, by route: for a person to read, not a verdict. */
  public get whoWasLetIn(): ReadonlyMap<string, Readonly<Record<string, string>>> { return this.letIn; }
  /** Refused or failed, but something was stored: for a person to read. A few are meant (a refused try that is counted); a screen that then says "nothing was saved" is wrong for the rest. */
  public get wroteAllTheSame(): Readonly<Record<string, { readonly times: number; readonly first: string }>> { return Object.fromEntries(this.halfDone); }
  public get errorsBehindGoodAnswers(): ReadonlyMap<string, number> { return this.quietErrors; }

  /** Reads the app's own log. Requests go one at a time, so an error line belongs to the one that is being answered. */
  public readonly log = (line: string): void => {
    let entry: unknown;
    try { entry = JSON.parse(line); } catch { return; }
    if (!isRecord(entry) || typeof entry["level"] !== "number" || entry["level"] < 50) return;
    this.logged = `${String(entry["msg"])} ${JSON.stringify(entry["err"] ?? entry["error"] ?? "")}`;
  };

  /** Told by Zod which contract reads the marked body and the marked query. */
  public readonly read = (schema: z.ZodType, data: unknown): void => {
    if (!isRecord(data)) return;
    if (data[MARK] === "body") this.contracts.body ??= schema;
    if (data[MARK] === "query") this.contracts.query ??= schema;
  };

  public forgetContracts(): void { this.contracts = { body: null, query: null }; }
  public get heard(): Contracts { return this.contracts; }

  public async send(sent: Sent): Promise<Answer> {
    if (this.server === null) throw new Error("The app is not built");
    this.sentSoFar += 1;
    this.routesAsked.add(sent.route.key);
    this.logged = "";
    const headers: Record<string, string> = {
      // Its own address and, below, its own token each time: the rate limits are not what is being tried.
      "x-forwarded-for": `10.${String((this.sentSoFar >> 16) & 255)}.${String((this.sentSoFar >> 8) & 255)}.${String(this.sentSoFar & 255)}`,
      ...(sent.payload === undefined ? {} : { "content-type": "application/json" }),
      ...(sent.caller.identity === null ? {} : { authorization: `Bearer ${JSON.stringify({ ...sent.caller.identity, name: `Fuzz ${String(this.sentSoFar)}` })}` }),
      ...sent.headers,
    };
    const uncaughtBefore = this.uncaught.length;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<"late">((done) => { timer = setTimeout(() => { done("late"); }, ANSWER_WITHIN_MS); });
    let answer: Answer;
    try {
      const got = await Promise.race([this.server.inject({ method: sent.route.method, url: sent.url, headers, ...(sent.payload === undefined ? {} : { payload: sent.payload }) }), late]);
      if (got === "late") {
        this.keep("no answer", sent, `nothing within ${String(ANSWER_WITHIN_MS / 1000)} s`, "");
        return { status: 0, body: null, text: "", isJson: false };
      }
      const type = got.headers["content-type"];
      const isJson = typeof type === "string" && type.includes("json");
      let body: unknown = null;
      if (isJson) try { body = got.json(); } catch { body = undefined; }
      answer = { status: got.statusCode, body, text: isJson || got.statusCode >= 400 ? got.payload.slice(0, 400) : "", isJson };
    } catch (error) {
      this.keep("no answer", sent, `the app threw: ${error instanceof Error ? error.message : String(error)}`, "");
      return { status: 0, body: null, text: "", isJson: false };
    } finally {
      clearTimeout(timer);
    }
    this.byStatus.set(answer.status, (this.byStatus.get(answer.status) ?? 0) + 1);
    this.judge(sent, answer);
    const written = await this.known.written();
    if (written.length > 0 && answer.status >= 400) {
      const code = isRecord(answer.body) && typeof answer.body["code"] === "string" ? answer.body["code"] : "";
      const words = `${sent.route.key} ${String(answer.status)} ${code}: ${written.join(", ")}`;
      const before = this.halfDone.get(words);
      this.halfDone.set(words, before === undefined ? { times: 1, first: `${sent.how}, as ${sent.caller.name}: ${sent.url.slice(0, 200)} ${(sent.payload ?? "").slice(0, 500)}` } : { ...before, times: before.times + 1 });
    }
    if (this.uncaught.length > uncaughtBefore) for (const words of this.uncaught.slice(uncaughtBefore)) this.keep("nobody caught", sent, words, answer.text);
    if (answer.status >= 200 && answer.status < 300) {
      this.known.hear(answer.body);
      if (sent.how.startsWith("as ")) this.letIn.set(sent.route.key, { ...this.letIn.get(sent.route.key), [sent.caller.name]: answer.text.slice(0, 160) });
    }
    return answer;
  }

  private judge(sent: Sent, answer: Answer): void {
    const { logged } = this;
    const code = isRecord(answer.body) && typeof answer.body["code"] === "string" ? answer.body["code"] : "";
    const inOurWords = isRecord(answer.body) && typeof answer.body["error"] === "string" && code !== "";
    // A health check says it is degraded in a shape of its own, and so does the assistants' protocol (JSON-RPC).
    const health = sent.route.key.startsWith("GET /health");
    const inItsOwnWords = sent.route.key.endsWith(" /mcp") && isRecord(answer.body) && isRecord(answer.body["error"]) && typeof answer.body["error"]["message"] === "string";
    if (sent.route.key === FAILS_ON_PURPOSE) return;
    if (answer.status >= 500 && !health && (answer.status === 500 || !inOurWords || code === "INTERNAL_ERROR")) this.keep(String(answer.status), sent, logged, answer.text);
    else if (answer.status >= 400 && !health && !inOurWords && !inItsOwnWords) this.keep("refusal in another shape", sent, `${String(answer.status)} ${answer.text.slice(0, 120)}`, answer.text);
    else if (logged !== "") {
      const words = `${sent.route.key} answered ${String(answer.status)} but logged: ${logged.slice(0, 400)}`;
      this.quietErrors.set(words, (this.quietErrors.get(words) ?? 0) + 1);
    }
  }

  public keep(kind: string, sent: Sent, why: string, answer: string): void {
    // One find for each place in the code and each kind of failure, not for each input.
    const place = /(?:src|dist)[\\/](?!scripts)[^\s:()"]+:\d+/u.exec(why)?.[0]?.replaceAll("\\", "/") ?? "";
    const state = /"code":"([0-9A-Z]{5})"/u.exec(why)?.[1] ?? /"type":"(\w+)"/u.exec(why.slice(why.lastIndexOf("cause")))?.[1] ?? "";
    const constraint = /"constraint":"(\w+)"/u.exec(why)?.[1] ?? "";
    const signature = `${kind} | ${sent.route.key} | ${place} | ${state} | ${constraint}`;
    const before = this.finds.get(signature);
    this.finds.set(signature, before !== undefined ? { ...before, times: before.times + 1 } : {
      kind, where: sent.route.key, why: `${state} ${place} ${why}`.trim(), times: 1,
      first: { how: sent.how, caller: sent.caller.name, method: sent.route.method, url: sent.url, payload: sent.payload, headers: sent.headers, answer },
    });
  }
}

/** Ids that exist, someone the route lets in, and the contracts it reads. Stops at the first try that shows a contract or succeeds. */
async function reach(run: Run, known: Known, route: Route, callers: readonly Caller[]): Promise<Reached> {
  const parameters = parametersOf(route);
  const choices = parameters.map(({ parameter, hint }) => {
    const named = known.idsFor(hint).slice(0, 6);
    const own = hint === parameter ? [] : known.idsFor(parameter).slice(0, 2);
    const made = [...new Set([...named, ...own])];
    return made.length > 0 ? made : [...known.oneOfEach(), "abc"].slice(0, 60);
  });
  let best: Reached | null = null;
  const worth = (one: Reached): number => (one.body === null ? 0 : 4) + (one.query === null ? 0 : 2) + (one.status >= 200 && one.status < 300 ? 8 : one.status === 404 ? 0 : one.status === 401 || one.status === 403 ? -1 : 1);
  const withBody = METHODS_WITH_A_BODY.has(route.method);
  const firsts = choices.map((from) => from[0] ?? "");
  const tries: string[][] = [firsts];
  let asked = 0;
  choices.forEach((from, index) => { for (const other of from.slice(1)) tries.push(firsts.map((value, place) => (place === index ? other : value))); });
  for (const caller of callers) {
    for (const values of tries) {
      asked += 1;
      if (asked > 100) break;
      run.forgetContracts();
      const answer = await run.send({
        route, caller, url: `${addressOf(route, values)}?${MARK}=query`, payload: withBody ? JSON.stringify({ [MARK]: "body" }) : undefined, headers: {}, how: "finding its way in",
      });
      const one: Reached = { route, caller, values, status: answer.status, body: run.heard.body, query: run.heard.query };
      if (best === null || worth(one) > worth(best)) best = one;
      if (one.body !== null || (answer.status >= 200 && answer.status < 300) || (!withBody && one.query !== null && answer.status === 400)) return one;
      if (answer.status === 401 || answer.status === 403) break; // another caller, not another id
    }
  }
  return best ?? { route, caller: callers[0] ?? { name: "nobody", identity: null }, values: firsts, status: 0, body: null, query: null };
}

function queryText(value: Json): string {
  if (!isRecord(value)) return "";
  const pairs: string[] = [];
  for (const [name, item] of Object.entries(value)) {
    for (const one of Array.isArray(item) ? item : [item]) if (one !== null) pairs.push(`${encodeURIComponent(name)}=${encodeURIComponent(writable(typeof one === "string" ? one : JSON.stringify(one)))}`);
  }
  return pairs.length === 0 ? "" : `?${pairs.join("&")}`;
}

interface Case { readonly sent: Sent; readonly tier: number }

const HOSTILE_ADDRESSES: readonly string[] = [
  "%00", "a%00b", "%", "%E0%A4%A", "%FF", "not-an-id", "00000000-0000-4000-8000-0000000fffff", "00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff",
  "..%2F..", "%20", "a".repeat(99), "a".repeat(4000), "%F0%9F%98%80", "%27%20OR%201%3D1", "null", "undefined", "-1", "__proto__", "%5C", "%25", ";a=b",
];

const HOSTILE_BODIES: readonly { readonly how: string; readonly payload: string; readonly type?: string }[] = [
  { how: "no JSON at all", payload: "{" }, { how: "an empty body", payload: "" }, { how: "a list", payload: "[]" }, { how: "null", payload: "null" }, { how: "a number", payload: "5" },
  { how: "a text", payload: "\"x\"" }, { how: "a poisoned prototype", payload: "{\"__proto__\":{\"a\":1}}" }, { how: "the same key twice", payload: "{\"a\":1,\"a\":2}" },
  { how: "20,000 lists in each other", payload: `${"[".repeat(20_000)}${"]".repeat(20_000)}` }, { how: "a number past all numbers", payload: "{\"a\":1e999}" },
  { how: "bytes that are no text", payload: "{\"a\":\"\ud800\"}" }, { how: "a form", payload: "a=1&b=2", type: "application/x-www-form-urlencoded" },
  { how: "plain text", payload: "abc", type: "text/plain" }, { how: "a type that is none", payload: "{}", type: "nonsense" }, { how: "several parts", payload: "--x--", type: "multipart/form-data; boundary=x" },
  { how: "JSON in another alphabet", payload: "{}", type: "application/json; charset=utf-16" }, { how: "too much", payload: `{"a":"${"x".repeat(2_100_000)}"}` },
];

const HOSTILE_QUERIES: readonly string[] = ["?", "?&&&", "?=", "?a", "?a[]=1&a[b]=2", "?%", "?%00=%00", "?a=1&a=2&a=3", `?${"a=1&".repeat(400)}`, "?__proto__=1&constructor=2", "?limit=NaN&offset=-1&page=1e9", "?limit=99999999999999999999&from=x&to=%00&q=%00"];

const HOSTILE_HEADERS: readonly Readonly<Record<string, string>>[] = [
  { authorization: "Bearer " }, { authorization: "Bearer {" }, { authorization: "Bearer {}" }, { authorization: "Bearer a.b.c" }, { authorization: "Basic eA==" }, { authorization: `Bearer ${"a".repeat(8000)}` },
  { "idempotency-key": "a".repeat(5000) }, { "idempotency-key": "" }, { "idempotency-key": "é" }, { "if-none-match": "*" }, { range: "bytes=9-1" }, { accept: "text/event-stream" }, { "content-length": "abc" }, { "x-forwarded-for": "not an address" },
];

/** Everything to send one route, the likeliest to break it first. */
function casesFor(found: Reached, roll: Dice, known: Known, callers: readonly Caller[]): Case[] {
  const { route, caller, values, body, query } = found;
  const cases: Case[] = [];
  const maker = { roll, idsFor: known.idsFor };
  const samples = body === null ? [] : validSamples(body, route.key, 4, maker);
  const [fullest] = samples;
  const usual = fullest === undefined ? (METHODS_WITH_A_BODY.has(route.method) ? "{}" : undefined) : JSON.stringify(fullest);
  const url = addressOf(route, values);
  const put = (tier: number, how: string, over: Partial<Pick<Sent, "caller" | "url" | "payload" | "headers">>): void => {
    cases.push({ tier, sent: { route, caller, url, payload: usual, headers: {}, how, ...over } });
  };
  samples.forEach((sample) => { put(0, "a valid body", { payload: JSON.stringify(sample) }); });
  callers.forEach((other) => { put(1, `as ${other.name}`, { caller: other }); });
  parametersOf(route).forEach(({ parameter }, index) => {
    HOSTILE_ADDRESSES.forEach((text, order) => {
      put(order < 2 ? 0 : 1, `:${parameter} = ${text.slice(0, 40)}`, { url: addressOf(route, values.map((value, place) => (place === index ? text : encodeURIComponent(value))), true) });
    });
  });
  if (usual !== undefined) HOSTILE_BODIES.forEach(({ how, payload, type }, order) => { put(order < 5 ? 1 : 2, how, { payload, headers: type === undefined ? {} : { "content-type": type } }); });
  HOSTILE_QUERIES.forEach((text, order) => { put(order > 9 ? 0 : 2, `query ${text.slice(0, 40)}`, { url: `${url}${text}` }); });
  HOSTILE_HEADERS.forEach((headers) => { put(3, `headers ${JSON.stringify(headers).slice(0, 60)}`, { headers }); });
  for (const [index, sample] of samples.slice(0, 2).entries()) {
    if (body === null) break;
    for (const changed of changedOnePlace(body, sample)) {
      // What the contract refuses is refused by Zod: a few of those are enough.
      if (!changed.accepted && !roll.chance(0.03)) continue;
      put(changed.tier + index * 3 + (changed.accepted ? 0 : 3), changed.how, { payload: JSON.stringify(changed.value) });
    }
  }
  if (query !== null) {
    const asked = validSamples(query, route.key, 3, maker);
    asked.forEach((sample) => { put(0, "a valid query", { url: `${url}${queryText(sample)}` }); });
    const [first] = asked;
    if (first !== undefined && isRecord(first)) {
      for (const name of Object.keys(first)) {
        [...EXTREME_TEXTS, ...EXTREME_DATES, "2147483648", "9007199254740993", "0", "1e3"].forEach((text, order) => {
          const next = { ...first, [name]: text };
          const accepted = accepts(query, next);
          if (accepted || roll.chance(0.03)) put(Math.floor(order / 8) + (accepted ? 0 : 3), `query ${name} = ${JSON.stringify(text).slice(0, 40)}`, { url: `${url}${queryText(next)}` });
        });
      }
    }
  }
  return cases;
}

/** Sends cases, the lowest tier first and in an order the seed decides, until they or the time run out. */
async function sendAll(run: Run, cases: readonly Case[], roll: Dice, untilMs: number): Promise<number> {
  let done = 0;
  for (const one of roll.shuffled(cases).sort((a, b) => a.tier - b.tier)) {
    if (Date.now() > untilMs) break;
    await run.send(one.sent);
    done += 1;
  }
  return done;
}

async function fuzzSockets(run: Run, known: Known, server: FastifyInstance, callers: readonly Caller[], roll: Dice): Promise<number> {
  await server.listen({ host: "127.0.0.1", port: 0 });
  const address = server.server.address();
  if (address === null || typeof address === "string") throw new Error("The app is not listening on a port");
  const origin = `ws://127.0.0.1:${String(address.port)}`;
  const layouts = known.idsFor("configurationId");
  const paths = ["/ws/diary", ...layouts.slice(0, 2).map((id) => `/ws/configurations/${id}`), "/ws/configurations/x", "/ws/configurations/%00", "/ws/none"];
  const types = ["auth", "ping", "join", "leave", "presence", "cursor", "op", "subscribe", "unsubscribe", "viewing", "drag", "selection", "live-op", "live-cursor", "", "__proto__"];
  let frames = 0;
  for (const path of paths) {
    for (const caller of [...callers, null]) {
      const route: Route = { key: `WS ${path.replace(/[0-9a-f-]{36}/u, ":configId")}`, method: "GET", pieces: [] };
      const token = caller === null ? "{" : JSON.stringify(caller.identity ?? {});
      const socket = new WebSocket(`${origin}${path}`);
      await new Promise<void>((done) => {
        const leave = (): void => { socket.close(); done(); };
        const end = setTimeout(leave, 1500);
        const finish = (): void => { clearTimeout(end); done(); };
        socket.addEventListener("close", finish);
        socket.addEventListener("error", finish);
        socket.addEventListener("open", () => {
          const send = (frame: string | Uint8Array<ArrayBuffer>): void => { if (socket.readyState === WebSocket.OPEN) { socket.send(frame); frames += 1; } };
          if (roll.chance(0.8)) send(JSON.stringify({ type: "auth", token }));
          for (let count = 0; count < 30; count += 1) {
            const text = roll.pick(["a", ...EXTREME_TEXTS, ...EXTREME_DATES]);
            const thing = { type: roll.pick(["auth", ...types]), token: roll.pick([token, text]), id: roll.pick([text, ...layouts.slice(0, 1)]), venueId: known.idsFor("venueId")[0] ?? text, from: text, to: text, x: roll.pick<Json>([0, 1e308, text, null]), y: null, objects: [{ id: text, x: text }], seq: roll.pick<Json>([-1, 2 ** 53, text]), payload: { text } };
            send(roll.pick<string | Uint8Array<ArrayBuffer>>([JSON.stringify(thing), JSON.stringify(thing), JSON.stringify(thing), text, "{", "null", "[]", "5", "[".repeat(5000), new Uint8Array([0, 255, 254, 1])]));
          }
          setTimeout(leave, 150);
        });
      });
      const alive = await run.send({ route: { key: "GET /health", method: "GET", pieces: [{ text: "/health" }] }, caller: { name: "nobody", identity: null }, url: "/health", payload: undefined, headers: {}, how: `after 30 frames on ${path} as ${caller?.name ?? "nobody"}` });
      if (alive.status !== 200) run.keep("the server is gone", { route, caller: caller ?? { name: "nobody", identity: null }, url: path, payload: undefined, headers: {}, how: "socket frames" }, "", alive.text);
    }
  }
  return frames;
}

/** What keeps this process going, counted by kind. */
function stillOpen(): string {
  const counts = new Map<string, number>();
  for (const kind of process.getActiveResourcesInfo()) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, count]) => `${kind} × ${String(count)}`).join(", ");
}

export async function runApiFuzz(argv: readonly string[]): Promise<number> {
  setPriority(constants.priority.PRIORITY_LOW); // whatever else the machine is doing goes first
  const { values: options } = parseArgs({ args: [...argv], options: { seed: { type: "string" }, seconds: { type: "string" }, only: { type: "string" } } });
  const seed = options.seed === undefined ? Date.now() % 1_000_000 : Number(options.seed);
  const seconds = Number(options.seconds ?? "60");
  if (!Number.isSafeInteger(seed) || !(seconds > 0)) throw new Error("--seed is a whole number and --seconds more than 0");
  const only = options.only ?? "";
  const target = fuzzDatabaseUrl(process.env[FUZZ_DATABASE_VARIABLE]);
  adoptEnvironment(fuzzEnvironment(target, process.env, join(fileURLToPath(import.meta.url), "no-env-file")));
  const refused = refuseTheOutside();
  step(`Seed ${String(seed)}. Repeat this run with --seed ${String(seed)}${only === "" ? "" : ` --only "${only}"`}.`);

  const { migrateMs } = await rebuildDatabase(target, FUZZ_DATABASE);
  const [{ createDbConnection }, { seedJourneys }, { users, venues }] = await Promise.all([import("../db/client.js"), import("./journeys-seed.js"), import("../db/schema.js")]);
  const seeding = createDbConnection(target);
  const platformId = "7b000000-0000-4000-8000-000000000001";
  const otherVenueId = "7b000000-0000-4000-8000-000000000002";
  const strangerId = "7b000000-0000-4000-8000-000000000003";
  const manifest = await seedJourneys(seeding.db, Date.now());
  await seeding.db.insert(venues).values({ id: otherVenueId, name: "Another House", slug: "another-house", address: "A fixture for the fuzzer; not a real venue", timezone: "Europe/London" });
  await seeding.db.insert(users).values([
    { id: platformId, email: "petra.platform@example.test", name: "Petra Platform", role: "admin", platformRole: "admin", venueId: manifest.venue.id },
    { id: strangerId, email: "otto.other@example.test", name: "Otto Other", role: "admin", venueId: otherVenueId },
  ]);
  await seeding.close();
  step(`The database is empty, migrated (${String(migrateMs)} ms) and seeded.`);

  const callers: Caller[] = [
    { name: "a platform administrator", identity: { id: platformId, email: "petra.platform@example.test", role: "admin", platformRole: "admin", venueId: manifest.venue.id } },
    ...Object.values(manifest.people).map((person) => ({ name: `${person.role} of the venue`, identity: { id: person.id, email: person.email, role: person.role, platformRole: "none", venueId: person.venueId } })),
    { name: "an administrator of another venue", identity: { id: strangerId, email: "otto.other@example.test", role: "admin", platformRole: "none", venueId: otherVenueId } },
    { name: "nobody", identity: null },
  ];

  const pool = new Pool({ connectionString: target, max: 1, application_name: "fuzz-api" });
  const known = new Known(pool);
  await known.watchWrites();
  const run = new Run(known);
  const [{ validateEnv }, { buildServer }] = await Promise.all([import("../env.js"), import("../index.js")]);
  const server = (await buildServer(validateEnv(process.env), { logStream: { write: run.log } })) as FastifyInstance;
  await server.ready();
  step("The app is built.");
  run.server = server;
  const alive = await run.send({ route: { key: "GET /health", method: "GET", pieces: [{ text: "/health" }] }, caller: { name: "nobody", identity: null }, url: "/health", payload: undefined, headers: {}, how: "the first request" });
  step(`The app answers: /health ${String(alive.status)}.`);
  watchSchemas(run.read);

  const all = routesOf(server);
  const wanted = all.filter((route) => route.key.includes(only));
  const started = Date.now();
  await known.refresh();

  const way = new Map<string, Reached>();
  const findWays = async (routes: readonly Route[]): Promise<void> => {
    for (const route of routes) way.set(route.key, await reach(run, known, route, callers));
  };
  const unread = (route: Route): boolean => { const found = way.get(route.key); return found === undefined || (found.body === null && !(found.status >= 200 && found.status < 300)); };
  // Everything is asked once for its contract, and the making routes make records, twice: some records need others.
  const making = all.filter((route) => route.method === "POST" && !/erase|purge|delete|offboard|cleanup|archive|remove/iu.test(route.key));
  for (let round = 0; round < 2; round += 1) {
    await findWays([...all.filter((route) => route.method === "GET"), ...making].filter(unread));
    for (const route of making) {
      const found = way.get(route.key);
      if (found === undefined || found.body === null) continue;
      const maker = { roll: dice(seed ^ seedFrom(`${route.key} makes ${String(round)}`)), idsFor: known.idsFor };
      for (const body of validSamples(found.body, route.key, 2, maker)) {
        await run.send({ route, caller: found.caller, url: addressOf(route, found.values), payload: JSON.stringify(body), headers: {}, how: "making a record" });
      }
    }
    await known.refresh();
  }
  await findWays(wanted.filter((route) => route.method !== "DELETE" && unread(route)));
  const rows = await known.refresh();
  step(`${String(all.length)} routes; ${String([...way.values()].filter((found) => found.body !== null).length)} body contracts and ${String([...way.values()].filter((found) => found.query !== null).length)} query contracts read; ${String(rows)} records to act on (${String(Math.round((Date.now() - started) / 1000))} s).`);

  const until = (share: number): number => Date.now() + seconds * 1000 * share;
  const plan = (routes: readonly Route[]): Case[] => routes.flatMap((route) => {
    const found = way.get(route.key);
    return found === undefined ? [] : casesFor(found, dice(seed ^ seedFrom(route.key)), known, callers);
  });
  const order = dice(seed);
  const report = async (name: string, routes: readonly Route[], share: number): Promise<void> => {
    const cases = plan(routes);
    const begun = Date.now();
    const done = await sendAll(run, cases, order, until(share));
    step(`${name}: ${String(done)} of ${String(cases.length)} inputs in ${String(Math.round((Date.now() - begun) / 1000))} s.`);
  };
  const reading = wanted.filter((route) => route.method === "GET");
  const writing = wanted.filter((route) => route.method !== "GET" && route.method !== "DELETE");
  const deleting = wanted.filter((route) => route.method === "DELETE");
  await report("Writes", writing, 0.6);
  await report("Reads, with what was written", reading, 0.3);
  await findWays(deleting);
  await report("Deletions", deleting, 0.1);
  await sendAll(run, reading.flatMap((route) => { const found = way.get(route.key); return found === undefined ? [] : callers.map((caller) => ({ tier: 0, sent: { route, caller, url: addressOf(route, found.values), payload: undefined, headers: {}, how: "read once more" } })); }), order, until(0.2));
  step("Read once more, as everyone.");
  const frames = "WS".includes(only) || only.startsWith("WS") ? await fuzzSockets(run, known, server, callers, order) : 0;

  step(`Sockets: ${String(frames)} frames.`);

  // An app that never finishes closing holds every release up until it is killed.
  const closing = performance.now();
  let given: NodeJS.Timeout | undefined;
  const closed = await Promise.race([server.close().then(() => true), new Promise<false>((done) => { given = setTimeout(() => { done(false); }, ANSWER_WITHIN_MS); })]);
  clearTimeout(given);
  if (!closed) run.keep("the app does not close", { route: { key: "server.close()", method: "GET", pieces: [] }, caller: { name: "nobody", identity: null }, url: "", payload: undefined, headers: {}, how: "after everything above" }, `not closed after ${String(ANSWER_WITHIN_MS / 1000)} s; still open: ${stillOpen()}`, "");
  step(closed ? `The app closed in ${String(Math.round(performance.now() - closing))} ms.` : "The app did not close.");
  await pool.end();

  const unreached = wanted.filter((route) => METHODS_WITH_A_BODY.has(route.method) && (way.get(route.key)?.body ?? null) === null && (way.get(route.key)?.status ?? 0) >= 300).map((route) => `${route.key} (${String(way.get(route.key)?.status ?? 0)})`);
  const folder = resolve(import.meta.dirname, "../..", ".test-results", "fuzz-api");
  await mkdir(folder, { recursive: true });
  const file = join(folder, `seed-${String(seed)}.json`);
  await writeFile(file, JSON.stringify({ seed, seconds, only, inputs: run.count, routes: run.asked, frames, statuses: Object.fromEntries(run.statuses), refusedHosts: [...refused], unreached, whoWasLetIn: Object.fromEntries(run.whoWasLetIn), errorsBehindGoodAnswers: Object.fromEntries(run.errorsBehindGoodAnswers), wroteAllTheSame: run.wroteAllTheSame, finds: run.allFinds }, null, 2));
  say(`\n${String(run.count)} requests to ${String(run.asked)} routes and ${String(frames)} socket frames in ${String(Math.round((Date.now() - started) / 1000))} s. Answers: ${[...run.statuses].sort(([a], [b]) => a - b).map(([status, count]) => `${String(status)} × ${String(count)}`).join(", ")}.`);
  if (unreached.length > 0) say(`${String(unreached.length)} writing routes never read a body for any caller, so only their doors were tried; they are listed in the report.`);
  const halfDone = Object.keys(run.wroteAllTheSame);
  if (halfDone.length > 0) say(`${String(halfDone.length)} refusals after which something was stored; they are listed in the report.`);
  const fresh = run.allFinds.filter((find) => openTaskOf(find) === undefined);
  for (const find of run.allFinds) if (!fresh.includes(find)) say(`Known and being mended (${openTaskOf(find) ?? ""}): [${find.kind}] ${find.where} (${String(find.times)} times)`);
  for (const find of fresh) {
    say(`\n[${find.kind}] ${find.where} (${String(find.times)} times)\n  input: ${find.first.how}, as ${find.first.caller}\n  ${find.first.method} ${find.first.url.slice(0, 200)}\n  body: ${(find.first.payload ?? "none").slice(0, 300)}\n  why: ${find.why.slice(0, 700)}`);
  }
  say(`\n${fresh.length === 0 ? "No new crash found." : `${String(fresh.length)} finds.`} All of it: ${file}`);
  return fresh.length === 0 ? 0 : 1;
}

if (startedWithThisFile(process.argv[1], import.meta.url)) {
  // Until the end is reached the run has not passed, whatever makes it stop: Node ends quietly when nothing is left to wait for.
  process.exitCode = 2;
  runApiFuzz(operatorArguments(process.argv)).then((code) => { process.exit(code); }, (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : "The fuzzer could not start"}\n`);
    process.exit(2);
  });
}
