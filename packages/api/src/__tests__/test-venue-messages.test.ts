import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { pushSubscriptions } from "../db/schema.js";
import { EMAIL_RECORDS, testMailAddressFor } from "../services/email-venue.js";
import { recordingDb, type RecordingDb, type Row, type Statement } from "./helpers/recording-db.js";

// ---------------------------------------------------------------------------
// What a test venue sends. Its email goes to its one controlled address and to
// nobody else, whoever the caller addressed it to; its notices are pushed to no
// device; and neither has a second way out. The rows these leave on PostgreSQL
// are in test-venue-postgres.test.ts.
// ---------------------------------------------------------------------------

const provider = vi.fn<(...args: unknown[]) => unknown>();
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: (...args: unknown[]): unknown => provider(...args) };
  },
}));
const { __resetResendClientForTests, sendEmail } = await import("../services/email.js");
const { sendPush } = await import("../services/push.js");

const VENUE = "00000000-0000-4000-8000-000000009801";
const RECORD = "00000000-0000-4000-8000-000000009802";
const GUEST = "guest@example.test";
const CHECKS_MAIL = "checks@example.test";
const letter = { to: GUEST, subject: "Your enquiry", html: "<p>Hello</p>" };

/** A database whose every record belongs to a venue with this mark. */
function atVenue(testMailTo: string | null): RecordingDb {
  return recordingDb((statement) => isVenueRead(statement) ? [[testMailTo]] : []);
}
function isVenueRead(statement: Statement): boolean {
  return statement.text.startsWith('select "venues"."test_mail_to" from');
}

const root = resolve("src");

/** Every source file of the API, its tests left out. */
async function sources(): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /(?<!\.test)\.tsx?$/u.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !/[\\/](?:__tests__|test-support)[\\/]/u.test(file));
}

beforeEach(() => {
  provider.mockReset();
  provider.mockResolvedValue({ data: { id: "message-1" }, error: null });
  process.env["RESEND_API_KEY"] = "re_test_key";
  __resetResendClientForTests();
});

describe("a test venue's email", () => {
  it("goes to the one controlled address and never to the person it was for, and says what it is", async () => {
    for (const kind of EMAIL_RECORDS.keys()) {
      provider.mockClear();
      const { db, matching } = atVenue(CHECKS_MAIL);
      expect(await sendEmail(letter, { db, idempotencyKey: `${kind}:${RECORD}:more` }), kind).toBe(true);
      expect(provider, kind).toHaveBeenCalledTimes(1);
      expect(provider.mock.calls[0]?.[0]).toMatchObject({ to: CHECKS_MAIL, subject: "[Test venue] Your enquiry", html: letter.html });
      expect(JSON.stringify(provider.mock.calls), kind).not.toContain(GUEST);
      const [row] = matching(/^insert into "email_sends"/u);
      expect(row?.params, kind).toEqual(expect.arrayContaining([CHECKS_MAIL, "[Test venue] Your enquiry", "pending"]));
      expect(row?.params, kind).not.toContain(GUEST);
    }
  });

  it("is redirected again when a send that failed is replayed", async () => {
    const { db, matching } = recordingDb((statement) => {
      if (isVenueRead(statement)) return [[CHECKS_MAIL]];
      if (statement.text.startsWith('insert into "email_sends"')) throw Object.assign(new Error("duplicate key value"), { code: "23505" });
      return statement.text.startsWith('update "email_sends"') && statement.text.includes("returning") ? [[RECORD]] : [];
    });
    expect(await sendEmail(letter, { db, idempotencyKey: `enquiry-approved:${RECORD}` })).toBe(true);
    expect(provider.mock.calls[0]?.[0]).toMatchObject({ to: CHECKS_MAIL });
    for (const update of matching(/^update "email_sends"/u)) expect(update.params).not.toContain(GUEST);
  });

  it("is not sent, and its row says so, when the address is not one it could go to", async () => {
    for (const unusable of ["", "checks", `${CHECKS_MAIL}, ${GUEST}`, `Checks <${GUEST}>`]) {
      const { db, matching } = atVenue(unusable);
      expect(await sendEmail(letter, { db, idempotencyKey: `enquiry-approved:${RECORD}` }), unusable).toBe(true);
      const rows = matching(/email_sends/u);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.params).toEqual(expect.arrayContaining([`enquiry-approved:${RECORD}`, "not_sent"]));
    }
    expect(provider).not.toHaveBeenCalled();
  });

  it("is not sent while whose email it is cannot be read", async () => {
    const { db, matching } = recordingDb((statement) => {
      if (isVenueRead(statement)) throw new Error("connection terminated");
      return [];
    });
    const logged: unknown[] = [];
    const note = (record: unknown): void => { logged.push(record); };
    expect(await sendEmail(letter, { db, idempotencyKey: `enquiry-approved:${RECORD}`, logger: { info: note, warn: note, error: note } })).toBe(false);
    expect(provider).not.toHaveBeenCalled();
    expect(matching(/email_sends/u)).toEqual([]);
    expect(logged).toEqual([expect.objectContaining({ event: "email.venue_unread" })]);
    expect(JSON.stringify(logged)).not.toContain(GUEST);
  });
});

describe("every other venue's email", () => {
  it("goes where it was addressed, as it was written", async () => {
    const { db, matching } = atVenue(null);
    expect(await sendEmail(letter, { db, idempotencyKey: `enquiry-approved:${RECORD}` })).toBe(true);
    expect(provider.mock.calls[0]?.[0]).toMatchObject(letter);
    expect(matching(/^insert into "email_sends"/u)[0]?.params).toEqual(expect.arrayContaining([GUEST, letter.subject]));
  });

  it("goes as it always has when its record is gone, or its key names none", async () => {
    for (const idempotencyKey of [`enquiry-approved:${RECORD}`, "enquiry-approved:not-an-id", `something-else:${RECORD}`]) {
      // As PostgreSQL does: asked for a record by something that is no id, it refuses the question.
      const { db } = recordingDb((statement) => {
        if (isVenueRead(statement) && statement.params[0] !== RECORD) throw new Error("invalid input syntax for type uuid");
        return [];
      });
      expect(await testMailAddressFor(db, idempotencyKey), idempotencyKey).toBeNull();
      expect(await sendEmail(letter, { db, idempotencyKey }), idempotencyKey).toBe(true);
    }
    expect(provider).toHaveBeenCalledTimes(3);
    for (const [message] of provider.mock.calls) expect(message).toMatchObject({ to: GUEST });
  });
});

describe("the venue an email is for", () => {
  it("is read from the record its key names, held to that record alone", async () => {
    const tables: Readonly<Record<string, string>> = {
      "enquiry-approved": "enquiries", "enquiry-rejected": "enquiries", "enquiry-acknowledged": "enquiries", "enquiry-new": "enquiries",
      "enquiry-reply": "enquiries", "enquiry-booked": "enquiries", "proposal-emailed": "proposals", "supplier-pass-emailed": "supplier_coordination_packs",
      "deposit-asked": "proposals", "proposal-answered": "proposals",
      "venue-team-invitation": "user_invitations", "hold-reminder": "bookings", "request-escalation": "requests",
      "event-invitation": "event_participants",
      "config-submitted": "configuration_sheet_snapshots", "config-approved": "configuration_sheet_snapshots",
      "hallkeeper-notified": "configuration_sheet_snapshots",
      "config-rejected": "configuration_review_history", "config-changes-requested": "configuration_review_history",
    };
    expect([...EMAIL_RECORDS.keys()].sort()).toEqual(Object.keys(tables).sort());
    for (const [kind, table] of Object.entries(tables)) {
      const { db, statements } = atVenue(CHECKS_MAIL);
      expect(await testMailAddressFor(db, `${kind}:${RECORD}:2026-12-22:t-3`), kind).toBe(CHECKS_MAIL);
      expect(statements).toHaveLength(1);
      expect(statements[0]?.text, kind).toContain(`from "${table}"`);
      expect(statements[0]?.text, kind).toContain(`where "${table}"."id" = $1`);
      expect(statements[0]?.params[0], kind).toBe(RECORD);
    }
  });

  it("can be found for every kind of email the API sends", async () => {
    const kinds = new Set<string>();
    for (const file of await sources()) {
      const text = await readFile(file, "utf8");
      // A key is made where the email is sent, or where its row is written down in somebody's transaction.
      if (!/\bsendEmail(?:Async)?\b|\bEmailTransaction\b/u.test(text)) continue;
      for (const [, kind] of text.matchAll(/["`]([\w-]+):(?:\$\{|["`])/gu)) if (kind !== undefined) kinds.add(kind);
    }
    // No email's key: the lock under which one address is counted against its daily limit, and a link to an address.
    for (const other of ["enquiry-acknowledgement-to", "mailto"]) kinds.delete(other);
    expect([...kinds].sort()).toEqual([...EMAIL_RECORDS.keys()].sort());
  });
});

describe("a test venue's notices", () => {
  const device = (id: string): Row => {
    const values: Readonly<Record<string, unknown>> = {
      id, userId: RECORD, venueId: VENUE, endpoint: `https://push.example.test/${id}`, p256dh: "key", auth: "auth", deviceKind: "phone",
    };
    return Object.keys(getTableColumns(pushSubscriptions)).map((name) => values[name] ?? null);
  };
  const DEVICE = "00000000-0000-4000-8000-000000009803";
  const notice = {
    venueId: VENUE, userIds: [RECORD], event: "request.landed", title: "Water for the top table", body: "Grand Hall", url: "/", tag: "request",
    idempotencyKeyBase: "push:test-venue",
  } as const;
  const devicesAt = (testMailTo: string | null): RecordingDb => recordingDb((statement) => {
    if (statement.text.startsWith("select")) return [[...device(DEVICE), testMailTo]];
    return statement.text.startsWith('insert into "push_sends"') ? [[RECORD]] : [];
  });

  it("are recorded as not sent and handed to no push service", async () => {
    const { db, statements, matching } = devicesAt(CHECKS_MAIL);
    const send = vi.fn<() => Promise<{ statusCode: number }>>().mockResolvedValue({ statusCode: 201 });
    expect(await sendPush(db, notice, { send })).toEqual([{ subscriptionId: DEVICE, userId: RECORD, status: "not_sent", statusCode: null }]);
    expect(send).not.toHaveBeenCalled();
    expect(statements).toHaveLength(2);
    expect(matching(/^insert into "push_sends"/u)[0]?.params).toContain("not_sent");
  });

  it("are pushed as ever at every other venue", async () => {
    const { db, matching } = devicesAt(null);
    const send = vi.fn<() => Promise<{ statusCode: number }>>().mockResolvedValue({ statusCode: 201 });
    expect(await sendPush(db, notice, { send })).toEqual([{ subscriptionId: DEVICE, userId: RECORD, status: "sent", statusCode: 201 }]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(matching(/^insert into "push_sends"/u)[0]?.params).toContain("pending");
  });
});

describe("the ways out of the API", () => {
  it("are one for each kind of message and one for money, so each is held in one place", async () => {
    const doors: Readonly<Record<string, RegExp>> = {
      "services/email.ts": /\bemails\s*\.\s*send\s*\(/u,
      "services/push.ts": /\bsendNotification\s*\(/u,
      "services/payments/deposit-gateway.ts": /\bnew Stripe\s*\(|\bsessions\s*\.\s*create\s*\(/u,
    };
    const libraries: Readonly<Record<string, string>> = {
      resend: "services/email.ts", "web-push": "services/push.ts", stripe: "services/payments/deposit-gateway.ts",
    };
    // A plain request needs no library, so the provider's own address is held to the same file.
    const addresses: Readonly<Record<string, string>> = {
      "api.resend.com": "services/email.ts", "api.stripe.com": "services/payments/deposit-gateway.ts",
    };
    for (const file of await sources()) {
      const name = relative(root, file).replaceAll("\\", "/");
      const text = await readFile(file, "utf8");
      for (const [door, call] of Object.entries(doors)) if (name !== door) expect(call.test(text), `${name} sends what only ${door} may`).toBe(false);
      for (const [library, only] of Object.entries(libraries)) {
        if (name !== only) expect(text, name).not.toMatch(new RegExp(`from "${library}"|import\\("${library}"\\)`, "u"));
      }
      for (const [address, only] of Object.entries(addresses)) {
        if (name !== only) expect(text.includes(address), `${name} calls what only ${only} may`).toBe(false);
      }
    }
  });
});
