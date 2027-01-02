import type { FastifyBaseLogger, LightMyRequestResponse } from "fastify";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnsweredSinceRefusalSchema,
  DecisionEmailSchema,
  ENQUIRY_REPLIES_AN_HOUR,
  EnquiryRepliesSchema,
  ReplyKeyReusedSchema,
  SentEnquiryReplySchema,
  VENUE_ACCESS_ENQUIRY_TYPE,
  type AnsweredSinceRefusal,
  type DecisionEmail,
  type EnquiryReplies,
  type RepliesSeen,
  type SentEnquiryReply,
} from "@omnitwin/types";
import { enquiryRoutes } from "../routes/enquiries.js";
import { enquiryRepliesRoutes } from "../routes/enquiry-replies.js";
import { peopleRoutes } from "../routes/people.js";
import { __resetResendClientForTests } from "../services/email.js";
import { eraseLapsedPeople } from "../services/people-retention.js";
import { PLATFORM_TARGET, openPeopleFixture, type PeopleFixture, type PeopleFixtureUser } from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// A reply sent from the Enquiries desk (T-1025), on the migrated disposable
// database with the real email service. The email provider's client is a
// stand-in that keeps the provider's own promise about keys: one it has taken
// is answered with the email it took, and sends nothing more. So `inbox` is
// what a client would find, and "one press is one letter" is a count of it.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

interface ProviderMessage { readonly to: string; readonly subject: string; readonly html: string }
interface Arrived { readonly to: string; readonly subject: string; readonly html: string; readonly key: string | null }
type ProviderAnswer = { readonly data: { readonly id: string } | null; readonly error: { readonly name: string; readonly statusCode: number; readonly message: string } | null };
type ProviderSend = (message: ProviderMessage, options?: { readonly idempotencyKey?: string }) => Promise<ProviderAnswer>;

const provider = vi.hoisted(() => ({ send: vi.fn<ProviderSend>() }));
vi.mock("resend", () => ({
  Resend: class {
    readonly emails = { send: provider.send };
  },
}));

/** What the clients of this suite have been sent. */
const inbox: Arrived[] = [];
/** The keys the provider has taken an email under, with the words it took. */
const taken = new Map<string, { readonly id: string; readonly html: string }>();

const takes: ProviderSend = (message, options) => {
  const key = options?.idempotencyKey ?? null;
  const before = key === null ? undefined : taken.get(key);
  if (before !== undefined) {
    return Promise.resolve(before.html === message.html
      ? { data: { id: before.id }, error: null }
      : { data: null, error: { name: "invalid_idempotent_request", statusCode: 409, message: "TEST ONLY: the key came back with other contents" } });
  }
  const id = `test-only-${randomUUID()}`;
  if (key !== null) taken.set(key, { id, html: message.html });
  inbox.push({ to: message.to, subject: message.subject, html: message.html, key });
  return Promise.resolve({ data: { id }, error: null });
};
const refuses = (statusCode: number, name: string, message = "TEST ONLY: refused"): ProviderSend =>
  () => Promise.resolve({ data: null, error: { name, statusCode, message } });
/** It takes the email, and the line drops before its answer comes. */
const takesUnheard: ProviderSend = async (message, options) => {
  await takes(message, options);
  throw new Error("TEST ONLY: the connection closed");
};

/** Every line the routes log, as it was logged. */
const logged: unknown[][] = [];
function record(...args: unknown[]): void { logged.push(args); }
const capturedLog: FastifyBaseLogger = {
  level: "info",
  fatal: record, error: record, warn: record, info: record, debug: record, trace: record, silent: record,
  child: () => capturedLog,
};

const SET_HERE = ["RESEND_API_KEY", "EMAIL_FROM", "EMAIL_REPLY_TO"] as const;
const SUBJECT = "Your enquiry to the hall for 12 June 2027";
const BODY = "Dear Fiona,\n\nThank you for your enquiry about a wedding.\n\nKind regards,\nPeople Book staff";

/** What a case does just before the service begins its next transaction, with how many it has begun. */
let beforeTransaction: ((begun: number) => Promise<void>) | null = null;
let transactions = 0;
function watched<T extends object>(db: T): T {
  return new Proxy(db, {
    get(target, name) {
      const value = Reflect.get(target, name, target) as unknown;
      if (typeof value !== "function") return value;
      const own = value as (...args: unknown[]) => unknown;
      if (name !== "transaction") return own.bind(target);
      return async (...args: unknown[]) => {
        transactions += 1;
        await beforeTransaction?.(transactions);
        return own.apply(target, args);
      };
    },
  });
}

describe.skipIf(PLATFORM_TARGET === undefined)("a reply sent from the desk, on the migrated disposable database", { timeout: 60_000 }, () => {
  let f: PeopleFixture;
  let room = "";
  const run = randomUUID().slice(0, 8);
  const saved = new Map(SET_HERE.map((name) => [name, process.env[name]]));

  function sendingAs(from: string | null, key: string | null = "re_test_only_not_a_key"): void {
    for (const [name, value] of [["RESEND_API_KEY", key], ["EMAIL_FROM", from]] as const) {
      if (value === null) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
    __resetResendClientForTests();
  }

  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      server.addHook("onRequest", (request, _reply, done) => { request.log = capturedLog; done(); });
      await server.register(enquiryRoutes, { db: watched(db), prefix: "/enquiries" });
      await server.register(enquiryRepliesRoutes, { db: watched(db), prefix: "/enquiries" });
      await server.register(peopleRoutes, { db, prefix: "/people" });
    });
    const { rows } = await f.pool.query<{ id: string }>(
      `INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
       VALUES ($1, 'Grand Hall', 'grand-hall', 10, 10, 3, '[]', 0) RETURNING id`, [f.venueId],
    );
    room = rows[0]?.id ?? "";
  }, 120_000);

  beforeEach(() => {
    inbox.length = 0;
    taken.clear();
    logged.length = 0;
    provider.send.mockReset();
    provider.send.mockImplementation(takes);
    // Test values: the provider's client above is a stand-in, so nothing leaves the process.
    sendingAs("Trades Hall Glasgow <events@example.test>");
    process.env["EMAIL_REPLY_TO"] = "answers@example.test";
  });

  afterAll(async () => {
    for (const [name, value] of saved) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
    __resetResendClientForTests();
    if (f !== undefined) {
      const venues = [[f.venueId, f.otherVenueId]];
      await f.pool.query(
        "DELETE FROM email_sends WHERE split_part(idempotency_key, ':', 2) IN (SELECT id::text FROM enquiries WHERE venue_id = ANY($1::uuid[]))", venues,
      );
      for (const table of ["event_link_joins", "event_link_reviews"]) await f.pool.query(`DELETE FROM ${table} WHERE venue_id = ANY($1::uuid[])`, venues);
    }
    await f?.close();
  }, 120_000);

  let asked = 0;
  async function newEnquiry(of: {
    readonly state?: string; readonly email?: string | null; readonly eventType?: string; readonly contactId?: string; readonly lastTouched?: string;
    readonly at?: { readonly venueId: string; readonly room: string };
  } = {}): Promise<{ readonly id: string; readonly email: string }> {
    const id = randomUUID();
    asked += 1;
    const email = `fiona.${String(asked)}.${run}@example.test`;
    const at = of.lastTouched ?? new Date(Date.now() - 3 * 3_600_000).toISOString();
    await f.pool.query(
      `INSERT INTO enquiries (id, venue_id, space_id, state, name, email, guest_phone, event_type, contact_id, source, room_chosen, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'Fiona Baird', $5, $6, $7, $8, 'website', true, $9, $9)`,
      [id, of.at?.venueId ?? f.venueId, of.at?.room ?? room, of.state ?? "submitted", of.email === undefined ? email : of.email,
        of.email === null ? "0141 496 0000" : null, of.eventType ?? "Wedding", of.contactId ?? null, at],
    );
    return { id, email };
  }

  const url = (enquiryId: string): string => `/enquiries/${enquiryId}/replies`;

  async function read(enquiryId: string, who: PeopleFixtureUser = "staff"): Promise<EnquiryReplies> {
    const res = await f.server.inject({ method: "GET", url: url(enquiryId), headers: f.bearer(who) });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    return EnquiryRepliesSchema.strict().parse(res.json<{ data: unknown }>().data);
  }

  interface Press { readonly clientKey: string; readonly subject: string; readonly body: string; readonly seen: RepliesSeen }

  /** A letter written on a page that has just read the enquiry. */
  async function letter(enquiryId: string, who: PeopleFixtureUser = "staff"): Promise<Press> {
    return { clientKey: randomUUID(), subject: SUBJECT, body: BODY, seen: (await read(enquiryId, who)).seen };
  }

  function press(enquiryId: string, payload: Press, who: PeopleFixtureUser = "staff"): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "POST", url: url(enquiryId), headers: f.bearer(who), payload });
  }

  function sent(res: LightMyRequestResponse, status: 200 | 201 = 201): SentEnquiryReply {
    expect(res.statusCode, res.body).toBe(status);
    expect(res.headers["idempotency-replay"]).toBe(String(status === 200));
    expect(res.headers["cache-control"]).toBe("private, no-store");
    return SentEnquiryReplySchema.strict().parse(res.json<{ data: unknown }>().data);
  }

  interface Stamp { readonly state: string; readonly at: Date | null; readonly by: string | null; readonly channel: string | null; readonly event: string | null }
  async function stampOf(enquiryId: string): Promise<Stamp> {
    const { rows } = await f.pool.query<Stamp>(
      `SELECT state, first_response_at AS at, first_response_by AS by, first_response_channel AS channel, event_id AS event
         FROM enquiries WHERE id = $1`, [enquiryId],
    );
    const row = rows[0];
    if (row === undefined) throw new Error("No such enquiry");
    return row;
  }

  async function count(from: string, values: readonly unknown[] = []): Promise<number> {
    const { rows } = await f.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${from}`, [...values]);
    return rows[0]?.n ?? -1;
  }
  const repliesKept = (enquiryId: string): Promise<number> => count("enquiry_replies WHERE enquiry_id = $1", [enquiryId]);
  const emailsKept = (enquiryId: string): Promise<number> => count("email_sends WHERE idempotency_key LIKE '%' || $1 || '%'", [enquiryId]);

  /** Nothing was written about an enquiry, and nobody was written to. */
  async function expectNothing(enquiryId: string): Promise<void> {
    expect({ replies: await repliesKept(enquiryId), emails: await emailsKept(enquiryId), inbox: inbox.length }).toEqual({ replies: 0, emails: 0, inbox: 0 });
    expect(provider.send).not.toHaveBeenCalled();
  }

  /** The API stopped after its letter was kept, `minutes` ago: before it was handed over, or after and before that was written down. */
  async function stoppedAt(point: "kept" | "handed over", enquiryId: string, replyId: string, minutes: number): Promise<void> {
    const key = `enquiry-reply:${enquiryId}:${replyId}`;
    await f.pool.query("UPDATE enquiry_replies SET created_at = now() - make_interval(mins => $2) WHERE id = $1", [replyId, minutes]);
    await f.pool.query(
      "UPDATE enquiries SET first_response_at = NULL, first_response_by = NULL, first_response_channel = NULL, first_response_recorded_at = NULL WHERE id = $1",
      [enquiryId],
    );
    if (point === "kept") {
      await f.pool.query("DELETE FROM email_sends WHERE idempotency_key = $1", [key]);
      taken.delete(key);
      inbox.length = 0;
    } else {
      await f.pool.query(
        `UPDATE email_sends SET status = 'pending', last_error = NULL, sent_at = NULL, provider_message_id = NULL,
           first_tried_at = now() - make_interval(mins => $2), updated_at = now() - make_interval(mins => $2) WHERE idempotency_key = $1`,
        [key, minutes],
      );
    }
  }

  describe("one press is one letter", () => {
    it("sends the words as written, once, and records it as the first reply by whoever sent it", async () => {
      const { id, email } = await newEnquiry();
      const before = await read(id);
      expect(before).toMatchObject({
        enquiryId: id, replies: [], seen: { replyIds: [], firstResponseAt: null, proposalSentAt: null, status: "submitted" },
        sending: { refusal: null, to: email, answersTo: "answers@example.test", testVenue: false },
      });
      await expectNothing(id);

      const answer = sent(await press(id, await letter(id)));

      expect(answer.reply).toMatchObject({
        enquiryId: id, sentBy: { id: f.users.staff, name: "People Book staff" }, to: email, subject: SUBJECT, body: BODY,
        email: { state: "sent", why: null, canSendAgain: false },
      });
      expect(answer.replay).toBe(false);
      const key = `enquiry-reply:${id}:${answer.reply.id}`;
      expect(inbox.map((each) => ({ to: each.to, subject: each.subject, key: each.key }))).toEqual([{ to: email, subject: SUBJECT, key }]);
      expect(inbox[0]?.html).toContain("Thank you for your enquiry about a wedding.");
      const stamp = await stampOf(id);
      // The reply is the moment it went; the enquiry gets its event, and nobody has decided anything.
      expect(stamp).toMatchObject({ state: "submitted", by: f.users.staff, channel: "email" });
      expect(stamp.at?.toISOString()).toBe(answer.reply.email.sentAt);
      expect(answer.firstResponse).toMatchObject({ at: answer.reply.email.sentAt, byUserId: f.users.staff, channel: "email" });
      expect(stamp.event).not.toBeNull();
      expect(await read(id, "sales")).toMatchObject({ replies: [answer.reply], seen: answer.seen });

      // What was logged names records, never the client, the subject or a word of the letter.
      const lines = JSON.stringify(logged, (field, value: unknown): unknown => (field === "res" || field === "req" ? undefined : value));
      expect(lines).toContain(answer.reply.id);
      for (const secret of [email, SUBJECT, "Thank you for your enquiry", "Fiona"]) expect(lines).not.toContain(secret);
    });

    it("is said to be on its way, and to be its own, while its second try is still with a slow service", { timeout: 40_000 }, async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      const first = sent(await press(id, written)).reply;
      expect(first.email).toMatchObject({ state: "not_sent", canSendAgain: true });
      let answer = (): void => undefined;
      const heard = new Promise<void>((done) => { answer = done; });
      provider.send.mockImplementation(async (message, options) => { await heard; return takes(message, options); });
      try {
        // Its answer comes before the service's: never the old "it did not go".
        const again = sent(await press(id, written), 200);
        expect(again.reply.id).toBe(first.id);
        expect(again.reply.email).toMatchObject({ state: "going", canSendAgain: false });
        expect(again.seen.replyIds).toEqual([first.id]);
      } finally {
        answer();
      }
      await vi.waitFor(async () => { expect((await read(id)).replies[0]?.email.state).toBe("sent"); }, 10_000);
      expect(inbox).toHaveLength(1);
    });

    it("finds the letter it made when it is pressed again after an answer nobody got", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const first = sent(await press(id, written));
      const again = sent(await press(id, written), 200);
      expect(again).toEqual({ ...first, replay: true });
      expect(inbox).toHaveLength(1);
      expect(await repliesKept(id)).toBe(1);
      expect(await emailsKept(id)).toBe(1);
    });

    it("sends one letter when two presses of it land together", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const answers = await Promise.all([press(id, written), press(id, written), press(id, written)]);
      expect(answers.map((res) => res.statusCode).sort()).toEqual([200, 200, 201]);
      expect(new Set(answers.map((res) => res.json<{ data: SentEnquiryReply }>().data.reply.id)).size).toBe(1);
      expect(inbox).toHaveLength(1);
      expect(await repliesKept(id)).toBe(1);
      expect((await read(id)).replies.map((reply) => reply.email.state)).toEqual(["sent"]);
    });

    it("never sends other words under a key that has sent, and says which letter it made", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const first = sent(await press(id, written));
      const other = await press(id, { ...written, body: "Other words altogether." });
      expect(other.statusCode).toBe(409);
      expect(ReplyKeyReusedSchema.parse(other.json())).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED", reply: first.reply });
      const elsewhere = await newEnquiry();
      expect((await press(elsewhere.id, { ...await letter(elsewhere.id), clientKey: written.clientKey })).statusCode).toBe(409);
      expect(inbox).toHaveLength(1);
      expect(await repliesKept(id)).toBe(1);
      expect(await repliesKept(elsewhere.id)).toBe(0);
    });
  });

  describe("what became of it", () => {
    it("is one letter when the provider took it and its answer was lost", async () => {
      const { id } = await newEnquiry();
      provider.send.mockImplementationOnce(takesUnheard);
      const answer = sent(await press(id, await letter(id)));
      expect(answer.reply.email.state).toBe("sent");
      expect(provider.send).toHaveBeenCalledTimes(2);
      expect(inbox).toHaveLength(1);
    });

    it("is one letter when the provider took it and never answered", async () => {
      const { id } = await newEnquiry();
      provider.send.mockImplementationOnce((message, options) => {
        void takes(message, options);
        return new Promise<ProviderAnswer>(() => undefined);
      });
      const answer = sent(await press(id, await letter(id)));
      // The try is left behind after ten seconds and the next is told that it was taken, about when the answer has to go.
      expect(["sent", "going"]).toContain(answer.reply.email.state);
      await expect.poll(async () => (await read(id)).replies.map((reply) => reply.email.state), { timeout: 15_000, interval: 250 }).toEqual(["sent"]);
      expect(provider.send).toHaveBeenCalledTimes(2);
      expect(inbox).toHaveLength(1);
    });

    it("says that nobody can tell when no try was answered, and the same press again makes it certain without a second letter", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      provider.send.mockImplementation(takesUnheard);
      const untold = sent(await press(id, written));
      expect(untold.reply.email).toEqual({ state: "unknown", sentAt: null, why: null, canSendAgain: true });
      expect((await stampOf(id)).at).toBeNull();
      // A colleague is told of a letter that may have gone before they write one.
      expect((await read(id, "sales")).seen.replyIds).toEqual([untold.reply.id]);

      provider.send.mockImplementation(takes);
      const again = sent(await press(id, written), 200);
      expect(again.reply).toMatchObject({ id: untold.reply.id, email: { state: "sent" } });
      expect(inbox).toHaveLength(1);
      expect(await stampOf(id)).toMatchObject({ channel: "email", by: f.users.staff });
    });

    it.each([
      ["the address was refused", 422, "validation_error", "Invalid `to` field. TEST ONLY", "address_refused"],
      ["the provider takes no more today", 429, "daily_quota_exceeded", undefined, "service_busy"],
      ["the provider does not know this deployment", 401, "invalid_api_key", undefined, "not_set_up"],
    ] as const)("says that it did not go, and why, when %s", async (_what, status, name, message, why) => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      provider.send.mockImplementation(refuses(status, name, message));
      const answer = sent(await press(id, written));
      expect(answer.reply.email).toEqual({ state: "not_sent", sentAt: null, why, canSendAgain: true });
      expect(answer.firstResponse).toBeNull();
      expect(await stampOf(id)).toMatchObject({ at: null, channel: null, event: null });
      // It is no answer, so it stands in nobody's way.
      expect((await read(id, "sales")).seen.replyIds).toEqual([]);

      provider.send.mockImplementation(takes);
      expect(sent(await press(id, written), 200).reply).toMatchObject({ id: answer.reply.id, email: { state: "sent" } });
      expect(inbox).toHaveLength(1);
      expect((await stampOf(id)).channel).toBe("email");
    });

    it("follows an address put right since, for a letter that certainly did not go", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      provider.send.mockImplementation(refuses(422, "validation_error", "Invalid `to` field. TEST ONLY"));
      sent(await press(id, written));
      const right = `put.right.${run}@example.test`;
      await f.pool.query("UPDATE enquiries SET guest_email = $2 WHERE id = $1", [id, right]);
      provider.send.mockImplementation(takes);
      expect(sent(await press(id, written), 200).reply.to).toBe(right);
      expect(inbox.map((each) => each.to)).toEqual([right]);
    });

    it("sends a letter that was kept and never handed over, once its page says so", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const { reply } = sent(await press(id, written));
      await stoppedAt("kept", id, reply.id, 10);
      expect((await read(id)).replies.map((each) => each.email)).toEqual([{ state: "not_sent", sentAt: null, why: null, canSendAgain: true }]);
      expect(sent(await press(id, written), 200).reply.email.state).toBe("sent");
      expect(inbox).toHaveLength(1);
    });

    it("makes certain of a letter that was handed over before the API stopped, and sends no second one", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const { reply } = sent(await press(id, written));
      await stoppedAt("handed over", id, reply.id, 10);
      expect((await read(id)).replies.map((each) => each.email)).toEqual([{ state: "unknown", sentAt: null, why: null, canSendAgain: true }]);
      expect(sent(await press(id, written), 200).reply.email.state).toBe("sent");
      expect(inbox).toHaveLength(1);
      expect((await stampOf(id)).channel).toBe("email");
    });

    it("says that nobody can tell where the provider met a fault of its own, for it may have taken the letter first", async () => {
      const { id } = await newEnquiry();
      provider.send.mockImplementation(refuses(500, "application_error", "TEST ONLY: a fault"));
      expect(sent(await press(id, await letter(id))).reply.email).toMatchObject({ state: "unknown", canSendAgain: true });
    });

    it("says that it did not go, and why, where its contents are refused after an answer that was lost", async () => {
      const { id } = await newEnquiry();
      provider.send.mockRejectedValueOnce(new Error("TEST ONLY: the connection closed"));
      provider.send.mockImplementation(refuses(422, "validation_error", "Invalid `to` field. TEST ONLY"));
      expect(sent(await press(id, await letter(id))).reply.email).toMatchObject({ state: "not_sent", why: "address_refused" });
    });

    it("keeps a letter that has gone as gone when an earlier try of it ends late, with a refusal", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      let endLate: (answer: ProviderAnswer) => void = () => undefined;
      provider.send.mockImplementationOnce(() => new Promise<ProviderAnswer>((resolve) => { endLate = resolve; }));
      const first = press(id, written);
      first.catch(() => undefined);
      await expect.poll(() => provider.send.mock.calls.length, { timeout: 8_000 }).toBe(1);
      // Two minutes on, nobody takes that try for one still at work.
      await f.pool.query("UPDATE enquiry_replies SET created_at = created_at - interval '2 minutes' WHERE enquiry_id = $1", [id]);
      await f.pool.query(
        "UPDATE email_sends SET first_tried_at = now() - interval '2 minutes', updated_at = now() - interval '2 minutes' WHERE idempotency_key LIKE '%' || $1 || '%'", [id],
      );
      expect(sent(await press(id, written), 200).reply.email.state).toBe("sent");
      endLate({ data: null, error: { name: "validation_error", statusCode: 422, message: "TEST ONLY: refused" } });
      await first;
      expect((await read(id)).replies.map((reply) => reply.email.state)).toEqual(["sent"]);
    });

    it("keeps the doubt of an earlier press where the next one is refused", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      provider.send.mockRejectedValue(new Error("TEST ONLY: the connection closed"));
      expect(sent(await press(id, written)).reply.email.state).toBe("unknown");
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect(sent(await press(id, written), 200).reply.email).toMatchObject({ state: "unknown", canSendAgain: true });
    });

    it("counts what the provider remembers from the first try, however often it is pressed", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      provider.send.mockRejectedValue(new Error("TEST ONLY: the connection closed"));
      const { reply } = sent(await press(id, written));
      const later = async (hours: number): Promise<void> => {
        await f.pool.query("UPDATE enquiry_replies SET created_at = created_at - make_interval(hours => $2) WHERE id = $1", [reply.id, hours]);
        await f.pool.query(
          `UPDATE email_sends SET first_tried_at = first_tried_at - make_interval(hours => $2), updated_at = updated_at - make_interval(hours => $2)
            WHERE idempotency_key = $1`, [`enquiry-reply:${id}:${reply.id}`, hours],
        );
      };
      await later(20);
      expect(sent(await press(id, written), 200).reply.email).toMatchObject({ state: "unknown", canSendAgain: true });
      await later(4);
      provider.send.mockClear();
      provider.send.mockImplementation(takes);
      expect(sent(await press(id, written), 200).reply.email).toMatchObject({ state: "unknown", canSendAgain: false });
      expect(provider.send).not.toHaveBeenCalled();
      expect(inbox).toHaveLength(0);
    });

    it("keeps a letter that may have gone to its own address, though the enquiry has another since", async () => {
      const { id, email } = await newEnquiry();
      const written = await letter(id);
      provider.send.mockImplementation(takesUnheard);
      expect(sent(await press(id, written)).reply.email.state).toBe("unknown");
      await f.pool.query("UPDATE enquiries SET guest_email = $2 WHERE id = $1", [id, `another.${run}@example.test`]);
      provider.send.mockImplementation(takes);
      expect(sent(await press(id, written), 200).reply).toMatchObject({ to: email, email: { state: "sent" } });
      expect(provider.send.mock.calls.at(-1)?.[0].to).toBe(email);
    });

    it("never hands over again a letter the provider has had time to forget", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const { reply } = sent(await press(id, written));
      await stoppedAt("handed over", id, reply.id, 24 * 60);
      taken.clear();
      provider.send.mockClear();
      const again = sent(await press(id, written), 200);
      expect(again.reply.email).toEqual({ state: "unknown", sentAt: null, why: null, canSendAgain: false });
      expect(provider.send).not.toHaveBeenCalled();
    });
  });

  describe("who may, and what is refused before anything is written", () => {
    it.each(["hallkeeper", "planner", "caterer", "platformAdmin"] as const)("refuses a %s, who answers no enquiry of this venue", async (who) => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const refused = { error: "Insufficient permissions", code: "FORBIDDEN" };
      const get = await f.server.inject({ method: "GET", url: url(id), headers: f.bearer(who) });
      expect([get.statusCode, get.json<unknown>()]).toEqual([403, refused]);
      const post = await press(id, written, who);
      expect([post.statusCode, post.json<unknown>()]).toEqual([403, refused]);
      await expectNothing(id);
    });

    it("answers another venue's team as it answers for an enquiry that never was", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const never = randomUUID();
      for (const target of [id, never]) {
        const get = await f.server.inject({ method: "GET", url: url(target), headers: f.bearer("otherStaff") });
        const post = await press(target, written, "otherStaff");
        const decision = await f.server.inject({ method: "GET", url: `/enquiries/${target}/decision-email`, headers: f.bearer("otherStaff") });
        for (const res of [get, post, decision]) {
          expect(res.statusCode).toBe(404);
          expect(res.json<unknown>()).toEqual({
            error: "This enquiry is not in your venue's list any more. It may have been deleted since you opened it.", code: "NOT_FOUND",
          });
        }
      }
      await expectNothing(id);
    });

    it("refuses nobody signed in", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      expect((await f.server.inject({ method: "GET", url: url(id) })).statusCode).toBe(401);
      expect((await f.server.inject({ method: "POST", url: url(id), payload: written })).statusCode).toBe(401);
      await expectNothing(id);
    });

    it.each([
      ["a caller who left no address", { email: null }, "NO_ADDRESS"],
      ["an enquiry nobody has sent yet", { state: "draft" }, "ENQUIRY_NOT_SENT"],
      ["a request that asks to book nothing", { eventType: VENUE_ACCESS_ENQUIRY_TYPE }, "NOT_A_BOOKING"],
    ] as const)("refuses %s in words, on the page and on the press", async (_what, of, code) => {
      const { id } = await newEnquiry(of);
      const page = await read(id);
      expect(page.sending.refusal).toMatchObject({ code });
      const res = await press(id, await letter(id));
      expect(res.statusCode).toBe(422);
      expect(res.json<unknown>()).toEqual(page.sending.refusal);
      await expectNothing(id);
    });

    it.each([
      ["no email service is set up", "Trades Hall Glasgow <events@example.test>", null, "EMAIL_NOT_SET_UP"],
      ["the venue has no sending address of its own", null, "re_test_only_not_a_key", "NO_SENDER_OF_ITS_OWN"],
    ] as const)("refuses when %s, rather than keep a letter that would not come from the venue", async (_what, from, key, code) => {
      const { id } = await newEnquiry();
      sendingAs(from, key);
      const res = await press(id, await letter(id));
      expect(res.statusCode).toBe(422);
      expect(res.json<unknown>()).toMatchObject({ code });
      expect((await read(id)).sending.refusal).toMatchObject({ code });
      await expectNothing(id);
    });

    it("refuses a letter with no words, no subject, or a subject of two lines, in words", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      for (const [change, words] of [
        [{ body: " \n " }, "Write the letter, in up to 8000 characters."],
        [{ body: "x".repeat(8001) }, "Write the letter, in up to 8000 characters."],
        [{ subject: "  " }, "Give the letter a subject of one line, up to 200 characters."],
        [{ subject: "One\nBcc: two" }, "Give the letter a subject of one line, up to 200 characters."],
      ] as const) {
        const res = await press(id, { ...written, ...change });
        expect(res.statusCode).toBe(400);
        expect(res.json<unknown>()).toMatchObject({ error: words, code: "VALIDATION_ERROR" });
      }
      await expectNothing(id);
    });

    it("stops a page that runs away, and says to try again in a little while", async () => {
      const busy = await newEnquiry();
      const { id } = await newEnquiry();
      const first = await letter(busy.id);
      const kept = sent(await press(busy.id, first));
      await f.pool.query(
        `INSERT INTO enquiry_replies (enquiry_id, venue_id, sent_by_user_id, to_address, subject, body, client_key)
         SELECT $1, $2, $3, 'busy@example.test', 'TEST ONLY', 'TEST ONLY', gen_random_uuid() FROM generate_series(1, $4::int)`,
        [busy.id, f.venueId, f.users.staff, ENQUIRY_REPLIES_AN_HOUR],
      );
      try {
        inbox.length = 0;
        provider.send.mockClear();
        const res = await press(id, await letter(id));
        expect(res.statusCode).toBe(429);
        expect(res.json<unknown>()).toEqual({
          error: "Your venue has sent 200 replies in the last hour, so this one has not gone. Try again in a little while.", code: "TOO_MANY_REPLIES",
        });
        await expectNothing(id);
        // A letter already made is still found by its press.
        expect(sent(await press(busy.id, first), 200).reply.id).toBe(kept.reply.id);
      } finally {
        await f.pool.query("DELETE FROM enquiry_replies WHERE enquiry_id = $1", [busy.id]);
      }
    });

    it("sends a test venue's letter to the venue's own address, and says so on the page", async () => {
      const marked = { venueId: randomUUID(), room: randomUUID() };
      const controlled = "checks@example.test";
      await f.pool.query(
        "INSERT INTO venues (id, name, slug, address, test_mail_to) VALUES ($1::uuid, 'TEST ONLY marked venue', $1::text, 'Test only', $2)", [marked.venueId, controlled],
      );
      try {
        await f.pool.query(
          `INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
           VALUES ($1, $2, 'Marked room', 'marked-room', 10, 10, 3, '[]', 0)`, [marked.room, marked.venueId],
        );
        // One that was declined, so that the letter makes no event to clear away.
        const { id, email } = await newEnquiry({ at: marked, state: "rejected" });
        const staff = { authorization: `Bearer ${JSON.stringify({
          id: f.users.staff, email: `staff-${run}@example.test`, name: "People Book staff", role: "staff", platformRole: "none", venueId: marked.venueId,
        })}` };
        const page = EnquiryRepliesSchema.parse((await f.server.inject({ method: "GET", url: url(id), headers: staff })).json<{ data: unknown }>().data);
        expect(page.sending).toMatchObject({ refusal: null, to: email, testVenue: true });
        const res = await f.server.inject({
          method: "POST", url: url(id), headers: staff, payload: { clientKey: randomUUID(), subject: SUBJECT, body: BODY, seen: page.seen },
        });
        expect(sent(res).reply.email.state).toBe("sent");
        expect(inbox.map((each) => ({ to: each.to, subject: each.subject }))).toEqual([{ to: controlled, subject: `[Test venue] ${SUBJECT}` }]);
        await f.pool.query("DELETE FROM email_sends WHERE idempotency_key LIKE '%' || $1 || '%'", [id]);
      } finally {
        for (const table of ["enquiries", "spaces"]) await f.pool.query(`DELETE FROM ${table} WHERE venue_id = $1`, [marked.venueId]);
        await f.pool.query("DELETE FROM venues WHERE id = $1", [marked.venueId]);
      }
    });
  });

  describe("two people, one enquiry", () => {
    function told(res: LightMyRequestResponse): AnsweredSinceRefusal {
      expect(res.statusCode, res.body).toBe(409);
      return AnsweredSinceRefusalSchema.strict().parse(res.json());
    }

    it("says who replied and when before a second letter goes, and lets it go once that is known", async () => {
      const { id } = await newEnquiry();
      const [hers, his] = [await letter(id, "staff"), await letter(id, "sales")];
      const first = sent(await press(id, hers, "staff"));
      const refusal = told(await press(id, his, "sales"));
      expect(refusal).toMatchObject({
        error: "They have been sent a reply since you opened this, so your letter has not gone.",
        mayHaveGone: false,
        since: { what: "replied", at: first.reply.email.sentAt, byName: "People Book staff", channel: "email" },
      });
      expect(inbox).toHaveLength(1);
      expect(await repliesKept(id)).toBe(1);

      const second = sent(await press(id, { ...his, seen: refusal.seen }, "sales"));
      expect(second.reply.sentBy?.id).toBe(f.users.sales);
      expect(inbox).toHaveLength(2);
      // The first reply stays the first.
      expect(await stampOf(id)).toMatchObject({ by: f.users.staff, channel: "email" });
      expect((await read(id)).replies.map((reply) => reply.id)).toEqual([first.reply.id, second.reply.id]);
    });

    it("does not say that a letter has not gone when an earlier press of it may have sent it", async () => {
      const { id } = await newEnquiry();
      const hers = await letter(id, "staff");
      provider.send.mockImplementation(takesUnheard);
      expect(sent(await press(id, hers, "staff")).reply.email).toMatchObject({ state: "unknown", canSendAgain: true });
      provider.send.mockImplementation(takes);
      const his = sent(await press(id, await letter(id, "sales"), "sales"));

      const refusal = told(await press(id, hers, "staff"));
      expect(refusal).toMatchObject({
        error: "They have been sent a reply since you opened this. Nobody can tell whether your letter went before.",
        mayHaveGone: true, since: { what: "replied", at: his.reply.email.sentAt, byName: "People Book sales" },
      });
      // Pressed knowing it, it is still the one letter they may have had.
      expect(sent(await press(id, { ...hers, seen: refusal.seen }, "staff"), 200).reply.email.state).toBe("sent");
      expect(inbox).toHaveLength(2);
    });

    it("does not say that a colleague's letter was sent when nobody can tell whether it went", async () => {
      const { id } = await newEnquiry();
      const [hers, his] = [await letter(id, "staff"), await letter(id, "sales")];
      provider.send.mockImplementation(takesUnheard);
      const untold = sent(await press(id, hers, "staff")).reply;
      expect(untold.email.state).toBe("unknown");
      provider.send.mockImplementation(takes);
      expect(told(await press(id, his, "sales"))).toMatchObject({
        error: "Another letter to them has been written since you opened this, and nobody can tell yet whether it went, so your letter has not gone.",
        mayHaveGone: false, since: { what: "written", at: untold.writtenAt, byName: "People Book staff" },
      });
      expect(await repliesKept(id)).toBe(1);
    });

    it("says that a letter has not gone when its earlier press was refused", async () => {
      const { id } = await newEnquiry();
      const hers = await letter(id, "staff");
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect(sent(await press(id, hers, "staff")).reply.email.state).toBe("not_sent");
      provider.send.mockImplementation(takes);
      sent(await press(id, await letter(id, "sales"), "sales"));
      expect(told(await press(id, hers, "staff"))).toMatchObject({ mayHaveGone: false, since: { what: "replied" } });
      expect(inbox).toHaveLength(1);
    });

    it("lets one of two letters pressed at the same moment go, and tells the other", async () => {
      const { id } = await newEnquiry();
      const [hers, his] = [await letter(id, "staff"), await letter(id, "sales")];
      const answers = await Promise.all([press(id, hers, "staff"), press(id, his, "sales")]);
      expect(answers.map((res) => res.statusCode).sort()).toEqual([201, 409]);
      const refused = answers.find((res) => res.statusCode === 409);
      if (refused === undefined) throw new Error("Both went");
      // The other's may still be on its way as this one is answered.
      expect(["replied", "written"]).toContain(told(refused).since.what);
      expect(inbox).toHaveLength(1);
      expect(await repliesKept(id)).toBe(1);
    });

    it("takes its turn behind whoever is writing on the enquiry, and hands nothing over before that", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const other = await f.pool.connect();
      try {
        const { rows } = await other.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
        await other.query("BEGIN");
        await other.query("SELECT 1 FROM enquiries WHERE id = $1 FOR NO KEY UPDATE", [id]);
        const pressed = press(id, written);
        await vi.waitFor(async () => { expect(await count("pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))", [rows[0]?.pid])).toBe(1); }, 10_000);
        await expectNothing(id);
        await other.query("COMMIT");
        expect(sent(await pressed).reply.email.state).toBe("sent");
      } finally {
        await other.query("ROLLBACK");
        other.release();
      }
      expect(inbox).toHaveLength(1);
    });

    it.each([
      ["a reply recorded elsewhere", "recorded", (id: string) => f.server.inject({
        method: "POST", url: `/enquiries/${id}/first-response`, headers: f.bearer("sales"), payload: { channel: "phone" },
      }), { byName: "People Book sales", channel: "phone" }],
      ["a decision", "approved", (id: string) => f.server.inject({
        method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("manager"), payload: { status: "approved" },
      }), { byName: "People Book manager", channel: null }],
      ["a refusal", "declined", (id: string) => f.server.inject({
        method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("manager"), payload: { status: "rejected" },
      }), { byName: "People Book manager", channel: null }],
    ] as const)("tells of %s made since, and sends nothing until that is known", async (_what, what, happens, since) => {
      const { id } = await newEnquiry({ state: "under_review" });
      const written = await letter(id);
      const done = await happens(id);
      expect(done.statusCode, done.body).toBe(200);
      inbox.length = 0;
      const refusal = told(await press(id, written));
      expect(refusal.since).toMatchObject({ what, ...since });
      expect(await repliesKept(id)).toBe(0);
      expect(inbox).toHaveLength(0);
      expect(sent(await press(id, { ...written, seen: refusal.seen })).reply.email.state).toBe("sent");
    });

    it("tells of the last of two things that happened since", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      const written = await letter(id);
      sent(await press(id, await letter(id, "sales"), "sales"));
      const declined = await f.server.inject({ method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("manager"), payload: { status: "rejected" } });
      expect(declined.statusCode, declined.body).toBe(200);
      const refused = await press(id, written);
      expect(refused.statusCode).toBe(409);
      expect(refused.json<{ since: { what: string } }>().since.what).toBe("declined");
    });

    it("tells of a proposal sent since, by whom, though they had been answered before", async () => {
      const { id } = await newEnquiry();
      sent(await press(id, await letter(id)));
      const written = await letter(id, "sales");
      expect(written.seen.proposalSentAt).toBeNull();
      const proposal = randomUUID();
      await f.pool.query(
        `INSERT INTO proposals (id, venue_id, enquiry_id, title, status, current_version, sent_version, sent_at, created_by)
         VALUES ($1, $2, $3, 'TEST ONLY: the Baird wedding', 'sent', 1, 1, now(), $4)`, [proposal, f.venueId, id, f.users.manager],
      );
      await f.pool.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status, changed_by) VALUES ($1, 'draft', 'sent', $2)", [proposal, f.users.manager]);
      try {
        const refusal = told(await press(id, written, "sales"));
        expect(refusal).toMatchObject({ mayHaveGone: false, since: { what: "recorded", channel: "proposal", byName: "People Book manager" } });
        expect(refusal.seen.proposalSentAt).toBe(refusal.since.at);
        expect(await repliesKept(id)).toBe(1);
        expect(sent(await press(id, { ...written, seen: refusal.seen }, "sales")).reply.email.state).toBe("sent");
      } finally {
        await f.pool.query("DELETE FROM proposal_status_history WHERE proposal_id = $1", [proposal]);
        await f.pool.query("DELETE FROM proposals WHERE id = $1", [proposal]);
      }
    });

    it("takes no news of an enquiry moved into review: a letter still answers it", async () => {
      const { id } = await newEnquiry();
      const written = await letter(id);
      const moved = await f.server.inject({
        method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("sales"), payload: { status: "under_review" },
      });
      expect(moved.statusCode, moved.body).toBe(200);
      expect(sent(await press(id, written)).reply.email.state).toBe("sent");
    });
  });

  describe("the email of a decision", () => {
    const decide = (id: string, status: "approved" | "rejected"): Promise<LightMyRequestResponse> => f.server.inject({
      method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("manager"), payload: { status, note: "TEST ONLY: the hall is closed that week." },
    });
    async function decisionEmail(id: string, method: "GET" | "POST" = "GET", who: PeopleFixtureUser = "staff"): Promise<DecisionEmail> {
      const res = await f.server.inject({ method, url: `/enquiries/${id}/decision-email`, headers: f.bearer(who) });
      expect(res.statusCode, res.body).toBe(200);
      return DecisionEmailSchema.strict().parse(res.json<{ data: unknown }>().data);
    }

    it("is the first reply once it has gone, and the decision's answer says that it went", async () => {
      const { id, email } = await newEnquiry({ state: "under_review" });
      const res = await decide(id, "approved");
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<{ email: unknown }>().email).toMatchObject({ state: "sent", canSendAgain: false });
      expect(res.json<{ data: unknown }>().data).toMatchObject({ state: "approved", firstResponseChannel: "decision", firstResponseBy: f.users.manager });
      expect(inbox.map((each) => [each.to, each.key])).toEqual([[email, `enquiry-approved:${id}`]]);
      expect(await decisionEmail(id)).toMatchObject({ decision: "approved", email: { state: "sent" } });
      // Asked for again, it sends nothing: it has gone.
      expect((await decisionEmail(id, "POST")).email?.state).toBe("sent");
      expect(inbox).toHaveLength(1);
    });

    it("is no reply while it has not gone, and goes again as the same decision, by whoever made it", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      provider.send.mockImplementation(refuses(422, "validation_error", "Invalid `to` field. TEST ONLY"));
      const res = await decide(id, "rejected");
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json<{ email: unknown }>().email).toEqual({ state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: true });
      expect(await stampOf(id)).toMatchObject({ state: "rejected", at: null, channel: null });
      expect((await decisionEmail(id)).email).toMatchObject({ state: "not_sent", canSendAgain: true });

      provider.send.mockImplementation(takes);
      const presses = await Promise.all([decisionEmail(id, "POST", "sales"), decisionEmail(id, "POST", "admin")]);
      expect(presses.map((each) => each.decision)).toEqual(["rejected", "rejected"]);
      expect((await decisionEmail(id)).email?.state).toBe("sent");
      expect(inbox).toHaveLength(1);
      expect(inbox[0]?.html).toContain("the hall is closed that week");
      // The manager decided; whoever pressed "Send it again" replied for nobody.
      expect(await stampOf(id)).toMatchObject({ state: "rejected", by: f.users.manager, channel: "decision" });
      expect(await count("enquiry_status_history WHERE enquiry_id = $1", [id])).toBe(1);
    });

    it("shows an old decision's failed email as not gone, and rewrites nothing by being read", async () => {
      const { id, email } = await newEnquiry({ state: "approved" });
      const stamped = "UPDATE enquiries SET first_response_at = created_at, first_response_recorded_at = created_at, first_response_channel = 'decision' WHERE id = $1";
      await f.pool.query(stamped, [id]);
      await f.pool.query(
        "INSERT INTO email_sends (idempotency_key, recipient, subject, status, last_error) VALUES ($1, $2, 'TEST ONLY', 'failed', 'TEST ONLY: refused')",
        [`enquiry-approved:${id}`, email],
      );
      const before = await stampOf(id);
      expect(await decisionEmail(id)).toEqual({ enquiryId: id, decision: "approved", email: { state: "not_sent", sentAt: null, why: null, canSendAgain: true }, toldSince: null });
      expect(await stampOf(id)).toEqual(before);
    });

    it("says how they were told since, where its email did not tell them", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      sent(await press(id, await letter(id)));
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect((await decide(id, "rejected")).statusCode).toBe(200);
      // The letter they had before it was decided told them nothing of it.
      expect(await decisionEmail(id)).toMatchObject({ decision: "rejected", email: { state: "not_sent" }, toldSince: null });
      const rang = await f.server.inject({ method: "POST", url: `/enquiries/${id}/first-response`, headers: f.bearer("sales"), payload: { channel: "phone" } });
      expect(rang.statusCode, rang.body).toBe(200);
      const since = { channel: "phone", by: { id: f.users.sales, name: "People Book sales" } };
      expect((await decisionEmail(id)).toldSince).toMatchObject(since);
      provider.send.mockImplementation(takes);
      sent(await press(id, await letter(id)));
      // The first of them is what is said.
      expect((await decisionEmail(id)).toldSince).toMatchObject(since);
      // Its own email gone after all, it says that alone.
      expect(await decisionEmail(id, "POST")).toMatchObject({ email: { state: "sent" }, toldSince: null });
      expect(await decisionEmail(id)).toMatchObject({ email: { state: "sent" }, toldSince: null });
      expect(inbox).toHaveLength(3);
    });

    it("goes by the report of a call that stands: one put right to a time before the decision told them nothing of it", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect((await decide(id, "rejected")).statusCode).toBe(200);
      const report = async (respondedAt?: string): Promise<void> => {
        const res = await f.server.inject({
          method: "POST", url: `/enquiries/${id}/first-response`, headers: f.bearer("sales"), payload: { channel: "phone", ...(respondedAt === undefined ? {} : { respondedAt }) },
        });
        expect(res.statusCode, res.body).toBe(200);
      };
      await report();
      expect((await decisionEmail(id)).toldSince).toMatchObject({ channel: "phone" });
      // "Record an earlier reply": it was made an hour before the decision.
      const before = new Date(Date.now() - 3_600_000).toISOString();
      await report(before);
      expect((await decisionEmail(id)).toldSince).toBeNull();
      expect((await stampOf(id)).at?.toISOString()).toBe(before);
      // A second call, of the decision, is one of its own; and an earlier one put right again leaves it standing.
      await report();
      const told = (await decisionEmail(id)).toldSince;
      expect(told).toMatchObject({ channel: "phone", by: { id: f.users.sales } });
      await report(new Date(Date.now() - 5_400_000).toISOString());
      expect((await decisionEmail(id)).toldSince).toEqual(told);
    });

    it("goes by a call put right to another time after the decision, at that time", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect((await decide(id, "rejected")).statusCode).toBe(200);
      await f.pool.query("UPDATE enquiry_status_history SET created_at = now() - interval '1 hour' WHERE enquiry_id = $1", [id]);
      const at = new Date(Date.now() - 1_800_000).toISOString();
      for (const payload of [{ channel: "phone" }, { channel: "in_person", respondedAt: at }]) {
        const res = await f.server.inject({ method: "POST", url: `/enquiries/${id}/first-response`, headers: f.bearer("sales"), payload });
        expect(res.statusCode, res.body).toBe(200);
      }
      expect((await decisionEmail(id)).toldSince).toMatchObject({ at, channel: "in_person" });
    });

    it("counts a letter from the desk as having told them only once it has gone", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect((await decide(id, "approved")).statusCode).toBe(200);
      const written = await letter(id);
      expect(sent(await press(id, written)).reply.email.state).toBe("not_sent");
      expect((await decisionEmail(id)).toldSince).toBeNull();
      provider.send.mockImplementation(takes);
      expect(sent(await press(id, written), 200).reply.email.state).toBe("sent");
      expect((await decisionEmail(id)).toldSince).toMatchObject({ channel: "email", by: { id: f.users.staff } });
    });

    it("does not count a letter that went and came back, though the hour it went stays on record", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      // Answered before the decision, so the letter after it is not their first reply.
      sent(await press(id, await letter(id)));
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect((await decide(id, "rejected")).statusCode).toBe(200);
      provider.send.mockImplementation(takes);
      const { reply } = sent(await press(id, await letter(id)));
      expect((await decisionEmail(id)).toldSince).toMatchObject({ channel: "email", by: { id: f.users.staff } });
      const back = await f.pool.query("UPDATE email_sends SET status = 'bounced' WHERE idempotency_key = $1 AND sent_at IS NOT NULL", [`enquiry-reply:${id}:${reply.id}`]);
      expect(back.rowCount).toBe(1);
      expect((await decisionEmail(id)).toldSince).toBeNull();
    });

    it("is not told of a decision that was taken back while it was being got ready", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      const stood: string[] = [];
      transactions = 0;
      // Somebody takes the approval back between its press and the beginning of its email.
      beforeTransaction = async () => {
        const { state } = await stampOf(id);
        stood.push(state);
        if (state === "approved") await f.pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [id]);
      };
      try {
        expect((await decide(id, "approved")).statusCode).toBe(200);
      } finally {
        beforeTransaction = null;
      }
      expect(stood).toContain("approved");
      await expectNothing(id);
      expect(await stampOf(id)).toMatchObject({ state: "under_review", at: null, channel: null });
    });

    it("names nobody of the venue as having replied where it goes again for a decision of an operator's", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      const res = await f.server.inject({ method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("platformAdmin"), payload: { status: "approved" } });
      expect(res.statusCode, res.body).toBe(200);
      provider.send.mockImplementation(takes);
      expect((await decisionEmail(id, "POST")).email?.state).toBe("sent");
      expect(await stampOf(id)).toMatchObject({ state: "approved", channel: "decision", by: null });
    });

    it("goes once for each time it was decided, and never for a decision taken back", async () => {
      const { id, email } = await newEnquiry({ state: "under_review" });
      expect((await decide(id, "approved")).statusCode).toBe(200);
      await f.pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [id]);
      expect(await decisionEmail(id)).toMatchObject({ decision: null, email: null });
      const again = await decide(id, "approved");
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<{ email: unknown }>().email).toMatchObject({ state: "sent" });
      expect(inbox.map((each) => [each.to, each.key])).toEqual([[email, `enquiry-approved:${id}`], [email, `enquiry-approved:${id}:2`]]);
      expect((await decisionEmail(id, "POST")).email?.state).toBe("sent");
      expect(inbox).toHaveLength(2);
      // An erasure and a test venue's own address find it as they find the first.
      expect(await emailsKept(id)).toBe(2);
    });

    const moveTo = async (id: string, ...statuses: readonly string[]): Promise<readonly unknown[]> => {
      const emails: unknown[] = [];
      for (const status of statuses) {
        const res = await f.server.inject({ method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("admin"), payload: { status } });
        expect(res.statusCode, res.body).toBe(200);
        emails.push(res.json<{ email: unknown }>().email);
      }
      return emails;
    };
    const keysOf = async (id: string): Promise<readonly string[]> => (await f.pool.query<{ key: string }>(
      "SELECT idempotency_key AS key FROM email_sends WHERE idempotency_key LIKE '%' || $1 || '%' ORDER BY idempotency_key", [id],
    )).rows.map(({ key }) => key);

    it.each([["approved", "enquiry-approved:"], ["rejected", "enquiry-rejected:"]] as const)("goes under the enquiry's own id alone the first time it is %s", async (status, named) => {
      const { id } = await newEnquiry({ state: "under_review" });
      expect((await decide(id, status)).statusCode).toBe(200);
      expect(await keysOf(id)).toEqual([named + id]);
      expect(inbox.map((each) => each.key)).toEqual([named + id]);
    });

    it.each([
      ["approved twice in a row", ["approved", "approved"]],
      ["put away, and approved again from there", ["approved", "archived", "approved"]],
      ["put away twice, and approved again from there", ["approved", "archived", "archived", "approved", "approved"]],
    ] as const)("goes once for one decision: %s", async (_what, statuses) => {
      const { id } = await newEnquiry({ state: "under_review" });
      const answers = await moveTo(id, ...statuses);
      expect(answers.at(-1)).toMatchObject({ state: "sent", canSendAgain: false });
      expect(await keysOf(id)).toEqual([`enquiry-approved:${id}`]);
      expect(inbox).toHaveLength(1);
      expect(await decisionEmail(id, "POST")).toMatchObject({ decision: "approved", email: { state: "sent" } });
      expect(inbox).toHaveLength(1);
    });

    it.each([
      ["taken back into review", ["approved", "under_review", "approved"]],
      ["put away, taken into review from there", ["approved", "archived", "under_review", "archived", "approved"]],
      ["declined in between", ["approved", "rejected", "approved"]],
    ] as const)("goes anew for a decision made anew: %s", async (_what, statuses) => {
      const { id } = await newEnquiry({ state: "under_review" });
      expect((await moveTo(id, ...statuses)).at(-1)).toMatchObject({ state: "sent" });
      expect(inbox.filter((each) => each.key?.startsWith("enquiry-approved:") === true).map((each) => each.key)).toEqual([`enquiry-approved:${id}`, `enquiry-approved:${id}:2`]);
    });

    it("goes, pressed again, for one made anew before its email had a key of its own", async () => {
      // Approved, taken back and approved again while there was one key for all: only the first approval was emailed.
      const { id, email } = await newEnquiry({ state: "approved" });
      for (const [from, to, days] of [["under_review", "approved", 40], ["approved", "under_review", 39], ["under_review", "approved", 38]] as const) {
        await f.pool.query("INSERT INTO enquiry_status_history (enquiry_id, from_status, to_status, created_at) VALUES ($1, $2, $3, now() - make_interval(days => $4))", [id, from, to, days]);
      }
      await f.pool.query(
        "INSERT INTO email_sends (idempotency_key, recipient, subject, status, sent_at, created_at) VALUES ($1, $2, 'TEST ONLY', 'sent', now() - interval '40 days', now() - interval '40 days')",
        [`enquiry-approved:${id}`, email],
      );
      expect(await decisionEmail(id)).toMatchObject({ decision: "approved", email: { state: "not_sent", why: null, canSendAgain: true }, toldSince: null });
      expect((await decisionEmail(id, "POST")).email?.state).toBe("sent");
      expect((await decisionEmail(id, "POST")).email?.state).toBe("sent");
      expect(inbox.map((each) => each.key)).toEqual([`enquiry-approved:${id}:2`]);
    });

    it("sends no note that was written when there was nobody to send it to, on the first press or on any after it", async () => {
      const { id } = await newEnquiry({ state: "under_review", email: null });
      expect((await decide(id, "rejected")).json<{ email: unknown }>().email).toBeNull();
      // Their address is put on the enquiry afterwards.
      await f.pool.query("UPDATE enquiries SET email = 'late.address@example.test' WHERE id = $1", [id]);
      await f.pool.query("UPDATE enquiry_status_history SET created_at = now() - interval '5 minutes' WHERE enquiry_id = $1", [id]);
      expect((await decisionEmail(id)).email).toMatchObject({ state: "not_sent", canSendAgain: true });
      const handed: string[] = [];
      for (const answers of [refuses(429, "daily_quota_exceeded"), refuses(429, "daily_quota_exceeded"), takes]) {
        provider.send.mockImplementation((message, options) => { handed.push(message.html); return answers(message, options); });
        await decisionEmail(id, "POST");
      }
      expect((await decisionEmail(id)).email?.state).toBe("sent");
      expect(inbox.map((each) => each.to)).toEqual(["late.address@example.test"]);
      expect(handed.length).toBeGreaterThanOrEqual(3);
      for (const html of handed) expect(html).not.toContain("closed that week");
    });

    it("is not made with a note for the team where an address has come since the note was written", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      const decline = (noteFor?: string): Promise<LightMyRequestResponse> => f.server.inject({
        method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("manager"),
        payload: { status: "rejected", from: "under_review", note: "TEST ONLY: for the team.", ...(noteFor === undefined ? {} : { noteFor }) },
      });
      const refused = await decline("team");
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json<{ code: string }>().code).toBe("ENQUIRY_STATUS_CHANGED");
      expect(await stampOf(id)).toMatchObject({ state: "under_review" });
      await expectNothing(id);
      // Read again, the page asks for a note to the client.
      expect((await decline()).statusCode).toBe(200);
      expect(inbox).toHaveLength(1);
      // Where nobody is written to, it is made and the note kept.
      const caller = await newEnquiry({ state: "under_review", email: null });
      const made = await f.server.inject({
        method: "POST", url: `/enquiries/${caller.id}/transition`, headers: f.bearer("manager"), payload: { status: "rejected", note: "TEST ONLY: for the team.", noteFor: "team" },
      });
      expect(made.statusCode, made.body).toBe(200);
      expect(await count("enquiry_status_history WHERE enquiry_id = $1 AND note = 'TEST ONLY: for the team.'", [caller.id])).toBe(1);
    });

    it("carries the words written to them on every press, as on the first", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect((await decide(id, "rejected")).json<{ email: unknown }>().email).toMatchObject({ state: "not_sent" });
      // Decided, and its email begun, a while ago.
      await f.pool.query("UPDATE enquiry_status_history SET created_at = created_at - interval '5 minutes' WHERE enquiry_id = $1", [id]);
      await f.pool.query("UPDATE email_sends SET created_at = created_at - interval '5 minutes' WHERE idempotency_key = $1", [`enquiry-rejected:${id}`]);
      expect((await decisionEmail(id, "POST")).email?.state).toBe("not_sent");
      provider.send.mockImplementation(takes);
      expect((await decisionEmail(id, "POST")).email?.state).toBe("sent");
      expect(inbox).toHaveLength(1);
      expect(inbox[0]?.html).toContain("the hall is closed that week");
    });

    it("goes without the words where the API stopped before their email was begun: nobody can tell then whom they were for", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      expect((await decide(id, "rejected")).statusCode).toBe(200);
      await f.pool.query("DELETE FROM email_sends WHERE idempotency_key = $1", [`enquiry-rejected:${id}`]);
      await f.pool.query("UPDATE enquiry_status_history SET created_at = now() - interval '5 minutes' WHERE enquiry_id = $1", [id]);
      inbox.length = 0;
      taken.clear();
      expect((await decisionEmail(id)).email).toMatchObject({ state: "not_sent", canSendAgain: true });
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect((await decisionEmail(id, "POST")).email?.state).toBe("not_sent");
      provider.send.mockImplementation(takes);
      expect((await decisionEmail(id, "POST")).email?.state).toBe("sent");
      expect(inbox).toHaveLength(1);
      expect(inbox[0]?.html).not.toContain("closed that week");
    });

    it("is read and sent by its own venue's team alone", async () => {
      const { id } = await newEnquiry({ state: "under_review" });
      provider.send.mockImplementation(refuses(429, "daily_quota_exceeded"));
      expect((await decide(id, "approved")).statusCode).toBe(200);
      provider.send.mockReset();
      for (const method of ["GET", "POST"] as const) {
        const res = await f.server.inject({ method, url: `/enquiries/${id}/decision-email`, headers: f.bearer("otherStaff") });
        expect(res.statusCode, method).toBe(404);
        expect(res.body).not.toContain("not_sent");
      }
      expect(provider.send).not.toHaveBeenCalled();
    });

    it("says nothing of an email where no decision stands, or there was nobody to write to", async () => {
      const waiting = await newEnquiry();
      expect(await decisionEmail(waiting.id, "POST")).toEqual({ enquiryId: waiting.id, decision: null, email: null, toldSince: null });
      const caller = await newEnquiry({ state: "under_review", email: null });
      const res = await decide(caller.id, "approved");
      expect(res.json<{ email: unknown }>().email).toBeNull();
      expect(await decisionEmail(caller.id, "POST")).toEqual({ enquiryId: caller.id, decision: "approved", email: null, toldSince: null });
      await expectNothing(caller.id);
    });
  });

  describe("what is kept about people", () => {
    /** An enquiry of a person's, answered once and declined, with both emails kept. */
    async function answered(contactId?: string): Promise<string> {
      const { id } = await newEnquiry({ state: "under_review", ...(contactId === undefined ? {} : { contactId }) });
      sent(await press(id, await letter(id)));
      const declined = await f.server.inject({
        method: "POST", url: `/enquiries/${id}/transition`, headers: f.bearer("manager"), payload: { status: "rejected" },
      });
      expect(declined.statusCode, declined.body).toBe(200);
      expect([await repliesKept(id), await emailsKept(id)]).toEqual([1, 2]);
      return id;
    }

    it("goes with its person's erasure, and a page left open sends nothing after it", async () => {
      const person = await f.addPerson({ name: "Fiona Baird", emails: [`erased.${run}@example.test`] });
      const id = await answered(person);
      const written = await letter(id);
      const res = await f.server.inject({ method: "POST", url: `/people/${person}/erase`, headers: f.bearer("admin") });
      expect(res.statusCode, res.body).toBe(200);
      expect([await count("enquiries WHERE id = $1", [id]), await repliesKept(id), await emailsKept(id)]).toEqual([0, 0, 0]);
      inbox.length = 0;
      expect((await press(id, written)).statusCode).toBe(404);
      expect(inbox).toHaveLength(0);
      expect(await emailsKept(id)).toBe(0);
    });

    it("sends nothing to somebody erased between the keeping of their letter and its handing over", async () => {
      const person = await f.addPerson({ name: "Fiona Baird", emails: [`erased.between.${run}@example.test`] });
      const { id } = await newEnquiry({ contactId: person });
      const written = await letter(id);
      let erased = 0;
      transactions = 0;
      // The letter is kept in the first, and its email is begun in the second.
      beforeTransaction = async (begun) => {
        if (begun === 2) erased = (await f.server.inject({ method: "POST", url: `/people/${person}/erase`, headers: f.bearer("admin") })).statusCode;
      };
      try {
        expect(sent(await press(id, written)).reply.email.state).toBe("going");
      } finally {
        beforeTransaction = null;
      }
      expect(erased).toBe(200);
      expect([await count("enquiries WHERE id = $1", [id]), await repliesKept(id)]).toEqual([0, 0]);
      await expectNothing(id);
    });

    it("leaves nothing behind when they are erased while its email is with the provider", async () => {
      const person = await f.addPerson({ name: "Fiona Baird", emails: [`erased.meanwhile.${run}@example.test`] });
      const { id } = await newEnquiry({ contactId: person });
      let erased = 0;
      provider.send.mockImplementationOnce(async (message, options) => {
        erased = (await f.server.inject({ method: "POST", url: `/people/${person}/erase`, headers: f.bearer("admin") })).statusCode;
        return takes(message, options);
      });
      const written = await letter(id);
      // Nothing is left that could say that it went, so that is not said.
      expect(sent(await press(id, written)).reply.email.state).toBe("going");
      expect(erased).toBe(200);
      expect(inbox).toHaveLength(1);
      expect([await count("enquiries WHERE id = $1", [id]), await repliesKept(id), await emailsKept(id)]).toEqual([0, 0, 0]);
      expect((await press(id, written)).statusCode).toBe(404);
      expect(inbox).toHaveLength(1);
    });

    it("stays with its enquiry when two people are found to be one, and a page left open still answers it", async () => {
      const [closing, survivor] = [await f.addPerson({ name: "Fiona Baird" }), await f.addPerson({ name: "Fiona M Baird" })];
      const { id } = await newEnquiry({ contactId: closing });
      const first = sent(await press(id, await letter(id)));
      const written = await letter(id);
      const merged = await f.server.inject({ method: "POST", url: `/people/${closing}/merge`, headers: f.bearer("admin"), payload: { survivorId: survivor } });
      expect(merged.statusCode, merged.body).toBe(201);
      const second = sent(await press(id, written));
      expect((await read(id)).replies.map((reply) => reply.id)).toEqual([first.reply.id, second.reply.id]);
      expect(inbox).toHaveLength(2);
    });

    it("counts a letter as being in touch, and goes with an enquiry nobody has touched for 24 months", async () => {
      const longAgo = "2021-05-04T10:00:00.000Z";
      // Withdrawn, so that a letter gives neither an event, which would be contact of its own.
      const quiet = (await newEnquiry({ lastTouched: longAgo, state: "withdrawn" })).id;
      const lately = (await newEnquiry({ lastTouched: longAgo, state: "withdrawn" })).id;
      // Answered by telephone at the time: a first reply is a touch of its own, so the letter must count without being one.
      await f.pool.query(
        "UPDATE enquiries SET first_response_at = $2, first_response_recorded_at = $2, first_response_channel = 'phone' WHERE id = $1", [lately, longAgo],
      );
      for (const id of [quiet, lately]) sent(await press(id, await letter(id)));
      // The quiet one's letter went long ago.
      await f.pool.query(
        "UPDATE enquiries SET updated_at = $2, first_response_at = $2, first_response_recorded_at = $2 WHERE id = $1", [quiet, longAgo],
      );

      const night = { now: new Date("2023-06-01T02:00:00Z"), startsOn: new Date("2023-06-01T00:00:00Z") };
      expect(await eraseLapsedPeople(f.db, night)).toMatchObject({ off: false });
      expect([await count("enquiries WHERE id = $1", [quiet]), await repliesKept(quiet), await emailsKept(quiet)]).toEqual([0, 0, 0]);
      expect([await count("enquiries WHERE id = $1", [lately]), await repliesKept(lately), await emailsKept(lately)]).toEqual([1, 1, 1]);
    });

    it("keeps the letter, and names nobody, when whoever sent it has left and their account is gone", async () => {
      const { id } = await newEnquiry();
      const { rows } = await f.pool.query<{ id: string }>(
        "INSERT INTO users (email, name, role, venue_id) VALUES ($1, 'TEST ONLY leaver', 'staff', $2) RETURNING id", [`leaver.${run}@example.test`, f.venueId],
      );
      const { reply } = sent(await press(id, await letter(id)));
      await f.pool.query("UPDATE enquiry_replies SET sent_by_user_id = $2 WHERE id = $1", [reply.id, rows[0]?.id]);
      await f.pool.query("DELETE FROM users WHERE id = $1", [rows[0]?.id]);
      expect((await read(id)).replies).toMatchObject([{ id: reply.id, sentBy: null, body: BODY }]);
    });
  });
});
