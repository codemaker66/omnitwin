import type { FastifyBaseLogger, LightMyRequestResponse } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  EnquiryRepliesSchema,
  PROPOSAL_EMAILS_AN_HOUR,
  PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
  ProposalEmailHeldBackSchema,
  ProposalEmailRefusedSchema,
  ProposalEmailsSchema,
  SentProposalEmailSchema,
  type ClientLetter,
  type ClientLetters,
  type ProposalEmailHeldBack,
  type ProposalEmails,
  type ProposalStatus,
  type SendProposalEmailInput,
  type SentProposalEmail,
} from "@omnitwin/types";
import { enquiryRepliesRoutes } from "../routes/enquiry-replies.js";
import { peopleRoutes } from "../routes/people.js";
import { proposalEmailsRoutes } from "../routes/proposal-emails.js";
import { proposalRoutes, proposalShareRoutes } from "../routes/proposals.js";
import { __resetResendClientForTests } from "../services/email.js";
import { readProposalEmails } from "../services/proposal-emails.js";
import { PLATFORM_TARGET, openPeopleFixture, type PeopleFixture, type PeopleFixtureUser } from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// A proposal sent to its client by email, on the migrated disposable database,
// through the real routes and the real email service. The email provider's
// client is the stand-in of the replies' suite: it keeps the provider's own
// promise about keys, so `inbox` is what a client would find, and "one press is
// one letter" is a count of it. The client opens the link the letter carries,
// read out of the letter, as nobody else can have it.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

interface ProviderMessage { readonly to: string; readonly subject: string; readonly html: string }
interface Arrived extends ProviderMessage { readonly key: string }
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
/** The keys the provider has taken an email under, with what it took. */
const taken = new Map<string, { readonly id: string; readonly mail: string }>();
/** Every letter handed to the provider, whatever it answered: the same press hands over the same one. */
const handed: Arrived[] = [];

const takes: ProviderSend = (message, options) => {
  const key = options?.idempotencyKey ?? "";
  const mail = JSON.stringify([message.to, message.subject, message.html]);
  const before = taken.get(key);
  if (before !== undefined) {
    return Promise.resolve(before.mail === mail
      ? { data: { id: before.id }, error: null }
      : { data: null, error: { name: "invalid_idempotent_request", statusCode: 409, message: "TEST ONLY: the key came back with other contents" } });
  }
  const id = `test-only-${randomUUID()}`;
  taken.set(key, { id, mail });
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

function provides(send: ProviderSend): void {
  provider.send.mockImplementation((message, options) => {
    handed.push({ to: message.to, subject: message.subject, html: message.html, key: options?.idempotencyKey ?? "" });
    return send(message, options);
  });
}

/** Every line the routes log, as it was logged. */
const logged: unknown[][] = [];
function record(...args: unknown[]): void { logged.push(args); }
const capturedLog: FastifyBaseLogger = {
  level: "info",
  fatal: record, error: record, warn: record, info: record, debug: record, trace: record, silent: record,
  child: () => capturedLog,
};
/** What was logged, as text: an error with its message and its stack, and the request and the answer themselves left out. */
function linesLogged(): string {
  return JSON.stringify(logged, (field, value: unknown): unknown => {
    if (field === "res" || field === "req") return undefined;
    return value instanceof Error ? { message: value.message, stack: value.stack, cause: value.cause } : value;
  });
}

const SET_HERE = ["RESEND_API_KEY", "EMAIL_FROM", "EMAIL_REPLY_TO", "FRONTEND_URL", "NODE_ENV"] as const;
const PAGES = "https://pages.example.test";
const TITLE = "The Baird wedding";
const MESSAGE = "Thank you for coming to see us.\n\nHere is what we talked about.";

/** The link a letter carries: its button's, and the address in full under it. */
function linkIn(mail: Pick<Arrived, "html">): string {
  const links = [...mail.html.matchAll(/https:\/\/pages\.example\.test\/proposal-share\/([A-Za-z0-9_-]+)/gu)].map((match) => match[1] ?? "");
  expect(links.length).toBeGreaterThanOrEqual(3);
  expect(new Set(links).size).toBe(1);
  return links[0] ?? "";
}

describe.skipIf(PLATFORM_TARGET === undefined)("a proposal sent by email, on the migrated disposable database", { timeout: 60_000 }, () => {
  let f: PeopleFixture;
  let room = "";
  const run = randomUUID().slice(0, 8);
  const saved = new Map(SET_HERE.map((name) => [name, process.env[name]]));

  function set(name: (typeof SET_HERE)[number], value: string | null | undefined): void {
    if (value === null || value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
    __resetResendClientForTests();
  }

  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      server.addHook("onRequest", (request, _reply, done) => { request.log = capturedLog; done(); });
      await server.register(proposalRoutes, { db, prefix: "/proposals" });
      await server.register(proposalEmailsRoutes, { db, prefix: "/proposals" });
      await server.register(proposalShareRoutes, { db, prefix: "/proposal-share" });
      await server.register(enquiryRepliesRoutes, { db, prefix: "/enquiries" });
      await server.register(peopleRoutes, { db, prefix: "/people" });
    });
    const { rows } = await f.pool.query<{ id: string }>(
      `INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
       VALUES ($1, 'Grand Hall', 'grand-hall', 10, 10, 3, '[]', 0) RETURNING id`, [f.venueId],
    );
    room = rows[0]?.id ?? "";
  }, 120_000);

  beforeEach(async () => {
    inbox.length = 0;
    handed.length = 0;
    logged.length = 0;
    taken.clear();
    provider.send.mockReset();
    provides(takes);
    for (const [name, value] of saved) set(name, value);
    // Test values: the provider's client above is a stand-in, so nothing leaves the process.
    set("RESEND_API_KEY", "re_test_only_not_a_key");
    set("EMAIL_FROM", "Trades Hall Glasgow <events@example.test>");
    set("EMAIL_REPLY_TO", "answers@example.test");
    set("FRONTEND_URL", `${PAGES}/`);
    await anHourPasses();
  });

  afterAll(async () => {
    for (const [name, value] of saved) set(name, value);
    if (f !== undefined) {
      const venues = [[f.venueId, f.otherVenueId]];
      for (const statement of [
        "DELETE FROM email_sends WHERE split_part(idempotency_key, ':', 2) IN (SELECT id::text FROM proposals WHERE venue_id = ANY($1::uuid[]) UNION SELECT id::text FROM enquiries WHERE venue_id = ANY($1::uuid[]))",
        "DELETE FROM event_plan_notifications WHERE venue_id = ANY($1::uuid[])",
        "DELETE FROM event_plan_changes WHERE venue_id = ANY($1::uuid[])",
        "DELETE FROM proposals WHERE venue_id = ANY($1::uuid[])",
        "DELETE FROM event_link_joins WHERE venue_id = ANY($1::uuid[])",
        "DELETE FROM event_link_reviews WHERE venue_id = ANY($1::uuid[])",
      ]) await f.pool.query(statement, venues);
    }
    await f?.close();
  }, 120_000);

  /** The venue's hourly count begins afresh: every letter so far was sent two hours earlier. */
  async function anHourPasses(): Promise<void> {
    await f.pool.query(
      `UPDATE proposal_share_tokens SET created_at = created_at - interval '2 hours'
        WHERE proposal_id IN (SELECT id FROM proposals WHERE venue_id = $1) AND created_at > now() - interval '1 hour'`, [f.venueId],
    );
  }

  interface Made { readonly id: string; readonly enquiryId: string; readonly dealId: string; readonly email: string }
  let asked = 0;
  /** A proposal for an enquiry and its deal, with its first version saved, as the desk makes one. */
  async function newProposal(of: {
    readonly at?: { readonly venueId: string; readonly room: string; readonly headers: { readonly authorization: string } };
    readonly title?: string; readonly message?: string | null; readonly name?: string; readonly email?: string | null; readonly versions?: number; readonly contactId?: string;
  } = {}): Promise<Made> {
    const at = of.at ?? { venueId: f.venueId, room, headers: f.bearer("staff") };
    const enquiryId = randomUUID();
    asked += 1;
    const email = `fiona.${String(asked)}.${run}@example.test`;
    await f.pool.query(
      `INSERT INTO enquiries (id, venue_id, space_id, state, name, email, guest_phone, contact_id, event_type, preferred_date, estimated_guests, source, room_chosen, created_at, updated_at)
       VALUES ($1, $2, $3, 'submitted', $4, $5, $6, $7, 'Wedding', '2027-06-12', 80, 'website', true, now() - interval '3 hours', now() - interval '3 hours')`,
      [enquiryId, at.venueId, at.room, of.name ?? "Fiona Baird", of.email === undefined ? email : of.email, of.email === null ? "0141 496 0000" : null, of.contactId ?? null],
    );
    const { rows } = await f.pool.query<{ id: string }>(
      `INSERT INTO opportunities (venue_id, title, stage, source_enquiry_id, preferred_date, guest_count, event_type)
       VALUES ($1, 'The Baird deal', 'proposal_drafting', $2, '2027-06-12', 80, 'Wedding') RETURNING id`, [at.venueId, enquiryId],
    );
    const dealId = rows[0]?.id ?? "";
    const made = await f.server.inject({
      method: "POST", url: "/proposals", headers: at.headers,
      payload: { venueId: at.venueId, opportunityId: dealId, enquiryId, title: of.title ?? TITLE },
    });
    expect(made.statusCode, made.body).toBe(201);
    const id = made.json<{ data: { id: string } }>().data.id;
    // The deal has its event only now, so the proposal takes it when it is sent.
    await f.pool.query(
      "WITH made AS (INSERT INTO events (venue_id, name) VALUES ($1, 'The Baird wedding') RETURNING id) UPDATE opportunities SET event_id = (SELECT id FROM made) WHERE id = $2",
      [at.venueId, dealId],
    );
    for (let version = 1; version <= (of.versions ?? 1); version += 1) await saveVersion(id, of, at.headers);
    return { id, enquiryId, dealId, email };
  }

  async function saveVersion(id: string, of: { readonly title?: string; readonly message?: string | null } = {}, headers = f.bearer("staff")): Promise<number> {
    const res = await f.server.inject({
      method: "POST", url: `/proposals/${id}/versions`, headers,
      payload: {
        schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: of.title ?? TITLE, clientMessage: of.message === undefined ? MESSAGE : of.message,
        configurationId: null, layoutRevision: null, capacityNote: null, packageSummary: [], quote: null,
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ data: { version: number } }>().data.version;
  }

  const url = (id: string): string => `/proposals/${id}/emails`;

  async function read(id: string, who: PeopleFixtureUser = "staff"): Promise<ProposalEmails> {
    const res = await f.server.inject({ method: "GET", url: url(id), headers: f.bearer(who) });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    return ProposalEmailsSchema.strict().parse(res.json<{ data: unknown }>().data);
  }

  /** The press of a page that has just read the proposal. */
  async function page(id: string, who: PeopleFixtureUser = "staff"): Promise<SendProposalEmailInput> {
    const { sending, seen } = await read(id, who);
    return { clientKey: randomUUID(), version: sending.version ?? 1, to: sending.to ?? "", seen };
  }

  function press(id: string, payload: SendProposalEmailInput, who: PeopleFixtureUser = "staff"): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "POST", url: url(id), headers: f.bearer(who), payload });
  }

  function sent(res: LightMyRequestResponse, status: 200 | 201 = 201): SentProposalEmail {
    expect(res.statusCode, res.body).toBe(status);
    expect(res.headers["idempotency-replay"]).toBe(String(status === 200));
    expect(res.headers["cache-control"]).toBe("private, no-store");
    return SentProposalEmailSchema.strict().parse(res.json<{ data: unknown }>().data);
  }

  function heldBack(res: LightMyRequestResponse): ProposalEmailHeldBack {
    expect(res.statusCode, res.body).toBe(409);
    return ProposalEmailHeldBackSchema.parse(res.json());
  }

  /** The client's page, for whoever holds the link. */
  function open(link: string): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "GET", url: `/proposal-share/${link}` });
  }
  async function shown(link: string): Promise<{ readonly status: string; readonly version: number }> {
    const res = await open(link);
    expect(res.statusCode, res.body).toBe(200);
    const { status, version } = res.json<{ data: { status: string; version: number } }>().data;
    return { status, version };
  }

  async function byLink(id: string, who: PeopleFixtureUser = "staff"): Promise<string> {
    const res = await f.server.inject({ method: "POST", url: `/proposals/${id}/share-token`, headers: f.bearer(who), payload: {} });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ data: { token: string } }>().data.token;
  }

  async function move(id: string, status: ProposalStatus, who: PeopleFixtureUser = "staff"): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "POST", url: `/proposals/${id}/transition`, headers: f.bearer(who), payload: { status } });
  }

  interface Recorded {
    readonly status: string;
    readonly sentVersion: number | null;
    readonly sentAt: Date | null;
    readonly hasEvent: boolean;
    readonly history: readonly { readonly move: string; readonly by: string | null; readonly note: string | null }[];
    readonly firstReply: { readonly by: string | null; readonly channel: string | null; readonly at: Date | null };
    readonly deal: { readonly stage: string; readonly nextAction: string | null; readonly moves: readonly string[] };
    readonly told: readonly string[];
  }

  /** Everything a send records of a proposal, as the rows have it. */
  async function recorded({ id, enquiryId, dealId }: Made): Promise<Recorded> {
    const one = async <Row extends object>(text: string, values: readonly unknown[]): Promise<Row> => {
      const { rows } = await f.pool.query<Row>(text, [...values]);
      const [row] = rows;
      if (row === undefined) throw new Error("no such row");
      return row;
    };
    const proposal = await one<Pick<Recorded, "status" | "sentVersion" | "sentAt" | "hasEvent">>(
      `SELECT status, sent_version AS "sentVersion", sent_at AS "sentAt", event_id IS NOT NULL AS "hasEvent" FROM proposals WHERE id = $1`, [id],
    );
    const { rows: history } = await f.pool.query<Recorded["history"][number]>(
      `SELECT from_status || ' to ' || to_status AS move, changed_by AS by, note FROM proposal_status_history WHERE proposal_id = $1 ORDER BY created_at`, [id],
    );
    const { rows: told } = await f.pool.query<{ line: string }>(
      `SELECT concat_ws(' | ', title, summary, actor_role, actor_label, source_kind, risk_level) AS line FROM event_plan_changes WHERE proposal_id = $1 ORDER BY created_at`, [id],
    );
    const { rows: moves } = await f.pool.query<{ line: string }>(
      `SELECT concat_ws(' | ', from_stage, to_stage, note, (changed_by = $2)::text) AS line FROM opportunity_status_history WHERE opportunity_id = $1 ORDER BY created_at`, [dealId, f.users.staff],
    );
    return {
      ...proposal,
      history,
      firstReply: await one("SELECT first_response_by AS by, first_response_channel AS channel, first_response_at AS at FROM enquiries WHERE id = $1", [enquiryId]),
      deal: {
        ...await one<{ stage: string; nextAction: string | null }>(`SELECT stage, next_action AS "nextAction" FROM opportunities WHERE id = $1`, [dealId]),
        moves: moves.map((each) => each.line),
      },
      told: told.map((each) => each.line),
    };
  }

  async function count(from: string, values: readonly unknown[] = []): Promise<number> {
    const { rows } = await f.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${from}`, [...values]);
    return rows[0]?.n ?? -1;
  }
  const links = (id: string, live = ""): Promise<number> => count(`proposal_share_tokens WHERE proposal_id = $1 AND token_prefix LIKE 'mail-%' ${live}`, [id]);
  const liveLinks = (id: string): Promise<number> => links(id, "AND revoked_at IS NULL");
  const timesSent = (state: Recorded): number => state.history.filter((each) => each.move.endsWith("to sent")).length;

  /** Nothing was written about a proposal, and nobody was written to. */
  async function expectNothing(id: string): Promise<void> {
    expect({ links: await links(id), emails: await count("email_sends WHERE split_part(idempotency_key, ':', 2) = $1", [id]), inbox: inbox.length })
      .toEqual({ links: 0, emails: 0, inbox: 0 });
    expect(provider.send).not.toHaveBeenCalled();
    expect(await count("proposals WHERE id = $1 AND status = 'draft' AND sent_at IS NULL AND sent_version IS NULL", [id])).toBe(1);
  }

  const DRAFT = { status: "draft", sentVersion: null, sentAt: null, hasEvent: false, history: [], firstReply: { by: null, channel: null, at: null }, told: [] } as const;

  describe("sent", () => {
    it("is one letter with one link, which opens the version sent, and is recorded as a send by link is", async () => {
      const [emailed, linked] = [await newProposal(), await newProposal()];
      expect(await recorded(emailed)).toMatchObject(DRAFT);

      const answer = sent(await press(emailed.id, await page(emailed.id)));
      expect(await byLink(linked.id)).toMatch(/^(?!mail-)[A-Za-z0-9_-]{43}$/u);

      expect(answer).toMatchObject({
        replay: false, status: "sent", seen: [answer.email.id],
        email: { version: 1, to: emailed.email, sentBy: { id: f.users.staff, name: "People Book staff" }, email: { state: "sent", why: null, canSendAgain: false }, openedAt: null },
      });
      expect(inbox).toHaveLength(1);
      expect(inbox[0]).toMatchObject({ to: emailed.email, subject: "Your proposal from People Book venue: The Baird wedding", key: `proposal-emailed:${emailed.id}:${answer.email.id}:1` });
      const link = linkIn(inbox[0] ?? { html: "" });
      expect(link).toMatch(/^mail-[A-Za-z0-9_-]{43}$/u);
      expect(await shown(link)).toEqual({ status: "sent", version: 1 });
      expect(await liveLinks(emailed.id)).toBe(1);

      const [byEmail, byHand] = [await recorded(emailed), await recorded(linked)];
      expect(byEmail.history).toEqual([{ move: "draft to sent", by: f.users.staff, note: "Emailed to the client" }]);
      expect(byEmail.firstReply).toMatchObject({ by: f.users.staff, channel: "proposal" });
      expect(byEmail.firstReply.at?.toISOString()).toBe(answer.email.email.sentAt);
      expect(byEmail.sentAt?.toISOString()).toBe(answer.email.email.sentAt);
      expect(byEmail).toMatchObject({ status: "sent", sentVersion: 1, hasEvent: true, deal: { stage: "proposal_sent" } });
      expect(byEmail.told).toHaveLength(1);
      // Side by side: the same but for the moment, and the history's own words.
      const alike = (state: Recorded): unknown => ({
        ...state, sentAt: state.sentAt !== null, firstReply: { ...state.firstReply, at: state.firstReply.at !== null }, history: state.history.map(({ move: to, by }) => ({ to, by })),
      });
      expect(alike(byEmail)).toEqual(alike(byHand));
    });

    it("says that the letter is an updated one after the client has had a version, and gives each letter a link of its own", async () => {
      const made = await newProposal();
      const first = sent(await press(made.id, await page(made.id)));
      expect((await move(made.id, "changes_requested")).statusCode).toBe(200);
      expect(await saveVersion(made.id)).toBe(2);
      const second = sent(await press(made.id, await page(made.id, "sales"), "sales"));
      // The same version once more, by somebody who knows that it went.
      const third = sent(await press(made.id, await page(made.id)));

      expect(inbox.map((each) => each.subject)).toEqual([
        "Your proposal from People Book venue: The Baird wedding",
        "Your updated proposal from People Book venue: The Baird wedding",
        "Your updated proposal from People Book venue: The Baird wedding",
      ]);
      const carried = inbox.map(linkIn);
      expect(new Set(carried).size).toBe(3);
      for (const link of carried) expect(await shown(link)).toEqual({ status: "sent", version: 2 });
      expect((await read(made.id)).emails.map((each) => [each.id, each.version, each.sentBy?.name, each.openedAt !== null])).toEqual([
        [third.email.id, 2, "People Book staff", true], [second.email.id, 2, "People Book sales", true], [first.email.id, 1, "People Book staff", true],
      ]);
      const now = await recorded(made);
      expect(now.history.map((each) => [each.move, each.by])).toEqual([
        ["draft to sent", f.users.staff], ["sent to changes_requested", f.users.staff], ["changes_requested to sent", f.users.sales],
      ]);
      expect(now.sentAt?.toISOString()).toBe(third.email.email.sentAt);
    });
  });

  describe("what the desk is shown before it sends", () => {
    it("is the letter as it goes, word for word, and never its link", async () => {
      const { id, email } = await newProposal();
      const before = await read(id);
      expect(before).toEqual({
        proposalId: id, status: "draft", emails: [], seen: [],
        sending: {
          refusal: null, name: "Fiona Baird", to: email, answersTo: "answers@example.test", testVenue: false, version: 1,
          letter: {
            subject: "Your proposal from People Book venue: The Baird wedding",
            paragraphs: [
              "Dear Fiona,",
              "Thank you for coming to see us.",
              "Here is what we talked about.",
              "Read your proposal",
              "You can ask a question, ask for a change or accept it on that page. You do not need an account.",
              "Anybody with this link can read the proposal, so send it on only to people who should see it.",
              "You can also reply to this email. It reaches People Book venue.",
            ],
          },
        },
      });
      await expectNothing(id);
      sent(await press(id, await page(id)));
      expect(inbox[0]?.subject).toBe(before.sending.letter?.subject);
      let from = 0;
      for (const paragraph of before.sending.letter?.paragraphs ?? []) {
        const at = (inbox[0]?.html ?? "").indexOf(paragraph, from);
        expect(at, paragraph).toBeGreaterThan(-1);
        from = at;
      }
      expect(JSON.stringify(await read(id))).not.toContain("mail-");
    });

    it.each([
      ["no version is saved", { versions: 0 }, undefined, "PROPOSAL_HAS_NO_VERSION", "No version of this proposal is saved yet, so there is nothing to send."],
      ["the client left no address", { email: null }, undefined, "NO_ADDRESS",
        "There is no email address for this client, so the proposal cannot be emailed. Add one to their deal or their enquiry."],
      ["no email service is set up", {}, ["RESEND_API_KEY", null], "EMAIL_NOT_SET_UP",
        "Sending email is not set up here, so this would reach nobody. Make a link and send it from the venue's own mailbox."],
      ["the venue has no sending address of its own", {}, ["EMAIL_FROM", null], "NO_SENDER_OF_ITS_OWN",
        "The venue's own sending address is not set up here, so this would not come from the venue. Make a link and send it from the venue's own mailbox."],
      ["there is no public address for a link", {}, ["FRONTEND_URL", null], "NO_PUBLIC_ADDRESS",
        "No public address is set up here for a client's link, so the letter's link would open nothing. An administrator can set it up."],
      ["the public address is no address", {}, ["FRONTEND_URL", "pages.example.test"], "NO_PUBLIC_ADDRESS", undefined],
    ] as const)("refuses where %s, in words, on the page and on the press, and writes nothing", async (_what, of, here, code, error) => {
      const { id } = await newProposal(of);
      if (here !== undefined) set(here[0], here[1]);
      const { sending } = await read(id);
      expect(sending.refusal).toMatchObject({ code, ...(error === undefined ? {} : { error }) });
      const res = await press(id, { ...await page(id) });
      expect(res.statusCode).toBe(422);
      expect(ProposalEmailRefusedSchema.strict().parse(res.json())).toEqual({ ...sending.refusal, mayHaveGone: false });
      await expectNothing(id);
    });

    it.each([["http://pages.example.test"], ["https://localhost:5173"], ["https://127.0.0.1"]])("sends no link to %s in production", async (address) => {
      const { id } = await newProposal();
      const asks = await page(id);
      set("FRONTEND_URL", address);
      set("NODE_ENV", "production");
      // Read past the sign-in, which in production takes no test's word for who asks.
      const [proposal] = await f.db.query.proposals.findMany({ where: (row, { eq }) => eq(row.id, id) });
      if (proposal === undefined) throw new Error("no such proposal");
      expect((await readProposalEmails(f.db, proposal)).sending.refusal?.code).toBe("NO_PUBLIC_ADDRESS");
      set("FRONTEND_URL", PAGES);
      expect((await readProposalEmails(f.db, proposal)).sending.refusal).toBeNull();
      expect(asks.version).toBe(1);
    });

    it.each([
      ["accepted", "accepted", "This proposal has been accepted, so it cannot be emailed. The link the client has still opens it."],
      ["declined", "declined", "This proposal has been declined, so it cannot be emailed. The link the client has still opens it."],
      ["expired", "expired", "This proposal has expired, so it cannot be emailed. The link the client has still opens it."],
      ["withdrawn", "withdrawn", "This proposal has been withdrawn, so it cannot be emailed."],
    ] as const)("refuses one %s since, and says whether the client's link still opens", async (_what, status, error) => {
      const made = await newProposal();
      const link = await byLink(made.id);
      const asks = await page(made.id);
      expect((await move(made.id, status)).statusCode).toBe(200);
      const res = await press(made.id, asks);
      expect(res.statusCode).toBe(422);
      expect(res.json<unknown>()).toEqual({ code: "NOT_OPEN_TO_SEND", error, mayHaveGone: false });
      expect((await open(link)).statusCode).toBe(status === "withdrawn" ? 404 : 200);
      if (status !== "accepted") return;
      expect((await move(made.id, "archived")).statusCode).toBe(200);
      expect((await read(made.id)).sending.refusal?.error).toBe("This proposal has been archived, so it cannot be emailed. The link the client has still opens it.");
      expect((await open(link)).statusCode).toBe(200);
    });

    it("does not say that a link still opens where the client has none", async () => {
      const made = await newProposal();
      expect((await move(made.id, "sent")).statusCode).toBe(200);
      expect((await move(made.id, "accepted")).statusCode).toBe(200);
      expect((await read(made.id)).sending.refusal?.error).toBe("This proposal has been accepted, so it cannot be emailed.");
    });
  });

  describe("the same press again", () => {
    it("is one letter with one link when it is pressed twice at one moment, fifty times over", { timeout: 180_000 }, async () => {
      for (let round = 0; round < 50; round += 1) {
        if (round % 25 === 0) await anHourPasses();
        inbox.length = 0;
        const made = await newProposal();
        const asks = await page(made.id);
        const answers = await Promise.all([press(made.id, asks), press(made.id, asks)]);
        expect(answers.map((res) => res.statusCode).sort()).toEqual([200, 201]);
        expect(new Set(answers.map((res) => res.json<{ data: SentProposalEmail }>().data.email.id)).size).toBe(1);
        expect({ inbox: inbox.length, links: await links(made.id), sent: timesSent(await recorded(made)) }).toEqual({ inbox: 1, links: 1, sent: 1 });
      }
    });

    it("answers in twelve seconds that a letter still with a slow service is on its way, and says that it went when asked again", async () => {
      const made = await newProposal();
      let answer = (): void => undefined;
      const heard = new Promise<void>((done) => { answer = done; });
      provides(async (message, options) => { await heard; return takes(message, options); });
      const asks = await page(made.id);
      const began = performance.now();
      const { email } = sent(await press(made.id, asks));
      expect(performance.now() - began).toBeLessThan(13_500);
      const going = { state: "going", sentAt: null, why: null, canSendAgain: false };
      expect(email).toMatchObject({ version: 1, to: made.email, email: going });
      // Pressed again, or read, it is the same letter on the same way.
      expect(sent(await press(made.id, asks), 200).email).toEqual(email);
      expect((await read(made.id)).emails).toEqual([email]);
      expect(await recorded(made)).toMatchObject(DRAFT);
      answer();
      await vi.waitFor(async () => { expect(await read(made.id)).toMatchObject({ status: "sent", emails: [{ id: email.id, email: { state: "sent" } }] }); }, 10_000);
      expect(inbox).toHaveLength(1);
      await vi.waitFor(async () => { expect((await recorded(made)).deal.stage).toBe("proposal_sent"); }, 5_000);
    });

    it("finds its letter after an answer nobody got, and hands nothing over", async () => {
      const { id } = await newProposal();
      const asks = await page(id);
      const first = sent(await press(id, asks));
      const again = sent(await press(id, asks), 200);
      expect(again).toEqual({ ...first, replay: true });
      // A key written in capitals is the same key.
      expect(sent(await press(id, { ...asks, clientKey: asks.clientKey.toUpperCase() }), 200).email.id).toBe(first.email.id);
      expect(provider.send).toHaveBeenCalledTimes(1);
      expect(await links(id)).toBe(1);
    });

    it("goes again, letter for letter, once it is known that it did not go, and twice at one moment is still one letter", async () => {
      const made = await newProposal();
      const asks = await page(made.id);
      provides(refuses(429, "daily_quota_exceeded"));
      const refused = sent(await press(made.id, asks));
      expect(refused.email.email).toMatchObject({ state: "not_sent", canSendAgain: true });
      provides(takes);
      const answers = await Promise.all([press(made.id, asks), press(made.id, asks)]);
      expect(answers.map((res) => sent(res, 200).email.id)).toEqual([refused.email.id, refused.email.id]);
      await vi.waitFor(async () => { expect((await read(made.id)).emails.map((each) => each.email.state)).toEqual(["sent"]); }, 10_000);
      expect(inbox).toHaveLength(1);
      expect(new Set(handed.map((each) => JSON.stringify(each))).size).toBe(1);
      expect(await links(made.id)).toBe(1);
      expect(await shown(linkIn(inbox[0] ?? { html: "" }))).toEqual({ status: "sent", version: 1 });
      expect(timesSent(await recorded(made))).toBe(1);
    });

    it("makes certain of a letter nobody could tell of, and sends no second one", async () => {
      const made = await newProposal();
      const asks = await page(made.id);
      provides(takesUnheard);
      expect(sent(await press(made.id, asks)).email.email).toEqual({ state: "unknown", sentAt: null, why: null, canSendAgain: true });
      provides(takes);
      const again = sent(await press(made.id, asks), 200);
      expect(again).toMatchObject({ status: "sent", email: { email: { state: "sent" } } });
      expect(inbox).toHaveLength(1);
      expect(new Set(handed.map((each) => JSON.stringify(each))).size).toBe(1);
      expect(await liveLinks(made.id)).toBe(1);
      expect(timesSent(await recorded(made))).toBe(1);
    });

    it("is refused where it is another letter: another version, or another address", async () => {
      const made = await newProposal();
      const asks = await page(made.id);
      const first = sent(await press(made.id, asks));
      expect((await move(made.id, "changes_requested")).statusCode).toBe(200);
      await saveVersion(made.id);
      for (const other of [{ version: 2 }, { to: "somebody.else@example.test" }]) {
        expect(heldBack(await press(made.id, { ...asks, ...other }))).toEqual({
          code: "IDEMPOTENCY_KEY_REUSED", error: "This press already sent another letter, so this one has not gone.", mayHaveGone: false, email: first.email,
        });
      }
      expect(inbox).toHaveLength(1);
      expect(await links(made.id)).toBe(1);
    });

    /** The API stopped after the press was let through, `minutes` ago: before its letter was handed over, or after and before that was written down. */
    async function stoppedAt(point: "let through" | "handed over", id: string, linkId: string, minutes: number): Promise<void> {
      const key = `proposal-emailed:${id}:${linkId}:1`;
      await f.pool.query("UPDATE proposal_share_tokens SET created_at = now() - make_interval(mins => $2) WHERE id = $1", [linkId, minutes]);
      await f.pool.query("DELETE FROM proposal_status_history WHERE proposal_id = $1", [id]);
      await f.pool.query("UPDATE proposals SET status = 'draft', sent_at = NULL, sent_version = NULL WHERE id = $1", [id]);
      if (point === "let through") {
        await f.pool.query("DELETE FROM email_sends WHERE idempotency_key = $1", [key]);
        taken.delete(key);
        inbox.length = 0;
      } else {
        await f.pool.query(
          `UPDATE email_sends SET status = 'pending', last_error = NULL, sent_at = NULL, provider_message_id = NULL,
             first_tried_at = now() - make_interval(mins => $2), updated_at = now() - make_interval(mins => $2) WHERE idempotency_key = $1`, [key, minutes],
        );
      }
    }

    it("sends a letter that was let through and never handed over, once its page says so", async () => {
      const { id } = await newProposal();
      const asks = await page(id);
      const { email } = sent(await press(id, asks));
      await stoppedAt("let through", id, email.id, 10);
      expect((await read(id)).emails).toEqual([{ ...email, version: null, to: null, writtenAt: expect.any(String) as unknown,
        email: { state: "not_sent", sentAt: null, why: null, canSendAgain: true } }]);
      expect(sent(await press(id, asks), 200).email).toMatchObject({ id: email.id, version: 1, email: { state: "sent" } });
      expect(inbox).toHaveLength(1);
      expect(await links(id)).toBe(1);
    });

    it("makes certain of a letter handed over before the API stopped, and never hands over one the provider has had time to forget", async () => {
      const { id } = await newProposal();
      const asks = await page(id);
      const { email } = sent(await press(id, asks));
      await stoppedAt("handed over", id, email.id, 24 * 60);
      expect(sent(await press(id, asks), 200).email.email).toEqual({ state: "unknown", sentAt: null, why: null, canSendAgain: false });
      expect(provider.send).toHaveBeenCalledTimes(1);
      await stoppedAt("handed over", id, email.id, 10);
      expect((await read(id)).emails[0]?.email).toEqual({ state: "unknown", sentAt: null, why: null, canSendAgain: true });
      expect(sent(await press(id, asks), 200)).toMatchObject({ status: "sent", email: { email: { state: "sent" } } });
      expect(inbox).toHaveLength(1);
    });
  });

  describe("two people, one proposal", () => {
    it("lets one of two presses at one moment go, and tells the other who, when and which version, twenty times over", { timeout: 120_000 }, async () => {
      for (let round = 0; round < 20; round += 1) {
        if (round === 0) await anHourPasses();
        inbox.length = 0;
        const made = await newProposal({ versions: 2 });
        const [hers, his] = [await page(made.id), await page(made.id, "sales")];
        const answers = await Promise.all([press(made.id, hers), press(made.id, his, "sales")]);
        expect(answers.map((res) => res.statusCode).sort()).toEqual([201, 409]);
        const [went, refused] = answers[0]?.statusCode === 201 ? [answers[0], answers[1]] : [answers[1], answers[0]];
        if (went === undefined || refused === undefined) throw new Error("two answers were asked for");
        const { email } = sent(went);
        const told = heldBack(refused);
        if (told.code !== "PROPOSAL_EMAILED_SINCE") throw new Error(told.code);
        expect(told).toMatchObject({ mayHaveGone: false, seen: [email.id], since: { id: email.id, version: 2, byName: email.sentBy?.name } });
        expect([email.email.sentAt, email.writtenAt]).toContain(told.since.at);
        expect(told.error).toBe(told.since.what === "sent"
          ? "This proposal has been emailed to the client since you opened this, so your letter has not gone."
          : "Another letter with this proposal has been written since you opened this, and nobody can tell yet whether it went, so your letter has not gone.");
        expect({ inbox: inbox.length, links: await links(made.id), sent: timesSent(await recorded(made)) }).toEqual({ inbox: 1, links: 1, sent: 1 });
      }
    });

    it("sends the second letter once its writer knows of the first, and leaves both links working", async () => {
      const made = await newProposal();
      const [hers, his] = [await page(made.id), await page(made.id, "sales")];
      sent(await press(made.id, hers));
      const told = heldBack(await press(made.id, his, "sales"));
      if (told.code !== "PROPOSAL_EMAILED_SINCE") throw new Error(told.code);
      expect(sent(await press(made.id, { ...his, seen: told.seen }, "sales")).email.sentBy?.id).toBe(f.users.sales);
      expect(inbox).toHaveLength(2);
      for (const mail of inbox) expect(await shown(linkIn(mail))).toEqual({ status: "sent", version: 1 });
      // The first reply stays whoever's it was.
      expect(await recorded(made)).toMatchObject({ firstReply: { by: f.users.staff }, status: "sent" });
    });

    it("tells of a colleague's letter that nobody can tell of, and never says that one's own has not gone when it may have", async () => {
      const made = await newProposal();
      const [hers, his] = [await page(made.id), await page(made.id, "sales")];
      provides(takesUnheard);
      const untold = sent(await press(made.id, hers));
      expect(untold.email.email.state).toBe("unknown");
      provides(takes);
      const told = heldBack(await press(made.id, his, "sales"));
      expect(told).toMatchObject({ code: "PROPOSAL_EMAILED_SINCE", mayHaveGone: false, since: { id: untold.email.id, what: "written", at: untold.email.writtenAt, version: 1, byName: "People Book staff" } });
      expect(inbox).toHaveLength(1);
      sent(await press(made.id, { ...his, seen: untold.seen }, "sales"));
      // Hers, pressed again: his has gone since, and nobody can tell of hers.
      expect(heldBack(await press(made.id, hers))).toMatchObject({
        code: "PROPOSAL_EMAILED_SINCE", mayHaveGone: true, since: { what: "sent", byName: "People Book sales" },
        error: "This proposal has been emailed to the client since you opened this. Nobody can tell whether your letter went before.",
      });
    });

    it("sends nothing past a version, a state or an address the page did not show, and says what it is now", async () => {
      const made = await newProposal();
      const asks = await page(made.id);
      await saveVersion(made.id);
      expect(heldBack(await press(made.id, asks))).toEqual({
        code: "PROPOSAL_VERSION_CHANGED", version: 2, mayHaveGone: false, error: "A newer version has been saved since you opened this, so your letter has not gone.",
      });
      const knows = { ...asks, version: 2 };
      const right = `put.right.${String(asked)}.${run}@example.test`;
      await f.pool.query("UPDATE enquiries SET email = $2 WHERE id = $1", [made.enquiryId, right]);
      expect(heldBack(await press(made.id, knows))).toEqual({
        code: "CLIENT_ADDRESS_CHANGED", to: right, mayHaveGone: false, error: `The client's address is ${right} now, so your letter has not gone.`,
      });
      await expectNothing(made.id);
      const link = await byLink(made.id);
      expect(heldBack(await press(made.id, { ...knows, to: right, expectedStatus: "draft" }))).toEqual({
        code: "PROPOSAL_STATUS_CHANGED", status: "sent", mayHaveGone: false, error: "The proposal has been sent to the client since you opened this, so your letter has not gone.",
      });
      expect(await links(made.id)).toBe(0);
      expect(sent(await press(made.id, { ...knows, to: right, expectedStatus: "sent" })).email.to).toBe(right);
      expect(await shown(link)).toEqual({ status: "sent", version: 2 });
    });
  });

  describe("when the email service refuses it", () => {
    it.each([
      ["the address was refused", 422, "validation_error", "Invalid `to` field. TEST ONLY", "address_refused"],
      ["it takes no more today", 429, "daily_quota_exceeded", undefined, "service_busy"],
      ["it does not know this deployment", 401, "invalid_api_key", undefined, "not_set_up"],
    ] as const)("leaves the proposal as it was where %s, and the link opens nothing", async (_what, status, name, message, why) => {
      const made = await newProposal();
      const asks = await page(made.id);
      provides(refuses(status, name, message));
      const answer = sent(await press(made.id, asks));
      expect(answer).toMatchObject({ status: "draft", seen: [], email: { version: 1, to: made.email, email: { state: "not_sent", sentAt: null, why, canSendAgain: true } } });
      expect(await recorded(made)).toMatchObject({ ...DRAFT, deal: { stage: "proposal_drafting", moves: [] } });
      const link = linkIn(handed[0] ?? { html: "" });
      expect((await open(link)).statusCode).toBe(404);
      expect(await recorded(made)).toMatchObject(DRAFT);

      provides(takes);
      expect(sent(await press(made.id, asks), 200)).toMatchObject({ status: "sent", email: { id: answer.email.id, email: { state: "sent" } } });
      expect(await shown(link)).toEqual({ status: "sent", version: 1 });
      expect(inbox).toHaveLength(1);
    });

    it("opens nothing with its link though the proposal is sent by link since", async () => {
      const made = await newProposal();
      provides(refuses(422, "validation_error", "Invalid `to` field. TEST ONLY"));
      sent(await press(made.id, await page(made.id)));
      expect(await shown(await byLink(made.id))).toEqual({ status: "sent", version: 1 });
      expect((await open(linkIn(handed[0] ?? { html: "" }))).statusCode).toBe(404);
      expect((await read(made.id)).emails.map((each) => each.email.state)).toEqual(["not_sent"]);
    });

    it("sends it again as the answer to changes asked for since it was refused", async () => {
      const made = await newProposal();
      const link = await byLink(made.id);
      const asks = await page(made.id);
      provides(refuses(429, "daily_quota_exceeded"));
      sent(await press(made.id, asks));
      await askForChanges(link);
      provides(takes);
      expect(sent(await press(made.id, asks), 200)).toMatchObject({ status: "sent", email: { email: { state: "sent" } } });
      expect((await recorded(made)).history.map((each) => each.move)).toEqual(["draft to sent", "sent to changes_requested", "changes_requested to sent"]);
    });

    it("withdraws its link as another letter goes, and its press sends nothing any more", async () => {
      const made = await newProposal();
      const asks = await page(made.id);
      provides(refuses(422, "validation_error", "Invalid `to` field. TEST ONLY"));
      const failed = sent(await press(made.id, asks));
      const right = `put.right.${String(asked)}.${run}@example.test`;
      await f.pool.query("UPDATE enquiries SET email = $2 WHERE id = $1", [made.enquiryId, right]);
      provides(takes);
      expect(sent(await press(made.id, await page(made.id))).email.to).toBe(right);
      expect(await links(made.id)).toBe(2);
      expect(await liveLinks(made.id)).toBe(1);
      const [old, now] = handed.map(linkIn);
      expect((await open(old ?? "")).statusCode).toBe(404);
      expect(await shown(now ?? "")).toEqual({ status: "sent", version: 1 });
      expect(sent(await press(made.id, asks), 200).email).toMatchObject({ id: failed.email.id, email: { state: "not_sent", canSendAgain: false } });
      expect(inbox).toHaveLength(1);
      expect((await read(made.id)).emails.map((each) => [each.to, each.email.state])).toEqual([[right, "sent"], [made.email, "not_sent"]]);
    });
  });

  /** What the desk's list says of a proposal's links, and its own page beside it: the two never differ. */
  async function linksSaid(id: string, who: PeopleFixtureUser = "staff"): Promise<{ readonly hasLink: boolean; readonly linkOpenedAt: string | null }> {
    const said = z.object({ id: z.string(), hasLink: z.boolean(), linkOpenedAt: z.string().nullable() });
    const res = await f.server.inject({ method: "GET", url: "/proposals/desk?limit=100", headers: f.bearer(who) });
    expect(res.statusCode, res.body).toBe(200);
    const row = z.object({ data: z.array(said) }).parse(res.json()).data.find((each) => each.id === id);
    const page = await f.server.inject({ method: "GET", url: `/proposals/${id}`, headers: f.bearer(who) });
    expect(page.statusCode, page.body).toBe(200);
    expect(z.object({ data: said }).parse(page.json()).data).toEqual(row);
    return { hasLink: row?.hasLink ?? false, linkOpenedAt: row?.linkOpenedAt ?? null };
  }

  describe("on the desk's list", () => {
    it("is no link of a proposal's where its letter did not go, so one marked as sent by hand is not said to be unopened", async () => {
      const made = await newProposal();
      const asks = await page(made.id);
      provides(refuses(422, "validation_error", "Invalid `to` field. TEST ONLY"));
      sent(await press(made.id, asks));
      expect((await move(made.id, "sent")).statusCode).toBe(200);
      expect((await open(linkIn(handed[0] ?? { html: "" }))).statusCode).toBe(404);
      expect(await linksSaid(made.id)).toEqual({ hasLink: false, linkOpenedAt: null });

      // A link made on the desk is one, whatever became of the letter; and so is the letter's own, once it goes.
      const other = await newProposal();
      sent(await press(other.id, await page(other.id)));
      expect(await linksSaid(other.id)).toEqual({ hasLink: false, linkOpenedAt: null });
      await byLink(other.id);
      await f.pool.query("UPDATE proposal_share_tokens SET created_at = created_at - interval '1 hour' WHERE proposal_id = $1", [other.id]);
      expect(await linksSaid(other.id)).toEqual({ hasLink: true, linkOpenedAt: null });
      provides(takes);
      expect(sent(await press(made.id, { ...asks, expectedStatus: "sent" }), 200).email.email.state).toBe("sent");
      expect(await linksSaid(made.id)).toEqual({ hasLink: true, linkOpenedAt: null });
    });

    it("is none where the letter was let through and handed to nobody, or came back from its address", async () => {
      const [stopped, bounced] = [await newProposal(), await newProposal()];
      for (const { id } of [stopped, bounced]) sent(await press(id, await page(id)));
      await f.pool.query("DELETE FROM email_sends WHERE split_part(idempotency_key, ':', 2) = $1", [stopped.id]);
      // Let through a moment ago, it may still be on its way.
      expect((await linksSaid(stopped.id)).hasLink).toBe(true);
      await f.pool.query("UPDATE proposal_share_tokens SET created_at = created_at - interval '1 hour' WHERE proposal_id = $1", [stopped.id]);
      await f.pool.query("UPDATE email_sends SET status = 'bounced' WHERE split_part(idempotency_key, ':', 2) = $1", [bounced.id]);
      for (const { id } of [stopped, bounced]) {
        expect((await read(id)).emails[0]?.email.state).toBe("not_sent");
        expect((await linksSaid(id)).hasLink).toBe(false);
      }
    });

    it("stands where the letter went, or nobody can tell, and says when it was opened", async () => {
      const [went, untold] = [await newProposal(), await newProposal()];
      sent(await press(went.id, await page(went.id)));
      provides(takesUnheard);
      sent(await press(untold.id, await page(untold.id)));
      expect((await move(untold.id, "sent")).statusCode).toBe(200);
      for (const { id } of [went, untold]) expect(await linksSaid(id)).toEqual({ hasLink: true, linkOpenedAt: null });
      for (const [index, { id }] of [went, untold].entries()) {
        await shown(linkIn(inbox[index] ?? { html: "" }));
        const { hasLink, linkOpenedAt } = await linksSaid(id);
        expect([hasLink, linkOpenedAt === null]).toEqual([true, false]);
        expect((await read(id)).emails[0]?.openedAt).toBe(linkOpenedAt);
      }
      // One that somebody has opened stays one, whatever comes back of its email afterwards.
      await f.pool.query("UPDATE email_sends SET status = 'bounced' WHERE split_part(idempotency_key, ':', 2) = $1", [went.id]);
      expect((await linksSaid(went.id)).hasLink).toBe(true);
    });

    it("is told to the venue's own commercial team alone", async () => {
      const { id } = await newProposal();
      const theirs = async (who: PeopleFixtureUser): Promise<unknown> => {
        const res = await f.server.inject({ method: "GET", url: "/proposals/desk?limit=100", headers: f.bearer(who) });
        return res.statusCode === 200 ? res.body.includes(id) : res.statusCode;
      };
      expect(await Promise.all((["staff", "sales", "otherStaff", "hallkeeper", "planner"] as const).map(theirs))).toEqual([true, true, false, 403, 403]);
    });
  });

  /** The client asks for changes on the page the link opens. */
  async function askForChanges(link: string): Promise<void> {
    const res = await f.server.inject({ method: "POST", url: `/proposal-share/${link}/comment`, payload: { kind: "request_changes", body: "TEST ONLY: a later start, please." } });
    expect(res.statusCode, res.body).toBe(201);
  }

  describe("when nobody can tell", () => {
    it("says so and calls nothing sent, until the client opens the link, which proves that the letter arrived", async () => {
      const made = await newProposal();
      const asks = await page(made.id);
      provides(takesUnheard);
      const answer = sent(await press(made.id, asks));
      expect(answer).toMatchObject({ status: "draft", seen: [answer.email.id], email: { version: 1, email: { state: "unknown", sentAt: null, canSendAgain: true }, openedAt: null } });
      expect(await recorded(made)).toMatchObject(DRAFT);
      const { rows: [before] } = await f.pool.query<{ at: Date }>("SELECT updated_at AS at FROM email_sends WHERE idempotency_key = $1", [`proposal-emailed:${made.id}:${answer.email.id}:1`]);

      const link = linkIn(inbox[0] ?? { html: "" });
      expect(await shown(link)).toEqual({ status: "sent", version: 1 });
      const opened = await recorded(made);
      expect(opened).toMatchObject({
        status: "sent", sentVersion: 1, hasEvent: true, history: [{ move: "draft to sent", by: f.users.staff, note: "Emailed to the client" }],
        firstReply: { by: f.users.staff, channel: "proposal" }, deal: { stage: "proposal_sent" },
      });
      expect(opened.told).toHaveLength(1);
      // It had gone by the last time anybody worked on it, and is not said to have gone later.
      expect(opened.sentAt).toEqual(before?.at);
      expect(opened.firstReply.at).toEqual(before?.at);
      const [email] = (await read(made.id)).emails;
      expect(email).toMatchObject({ email: { state: "sent", sentAt: before?.at.toISOString(), canSendAgain: false }, openedAt: expect.any(String) as unknown });

      // Opened again, and pressed again, it is as it was.
      expect(await shown(link)).toEqual({ status: "sent", version: 1 });
      expect(sent(await press(made.id, asks), 200).email.email.state).toBe("sent");
      expect(await recorded(made)).toEqual(opened);
      expect(inbox).toHaveLength(1);

      await askForChanges(link);
      expect(await shown(link)).toEqual({ status: "changes_requested", version: 1 });
      expect(await shown(link)).toEqual({ status: "changes_requested", version: 1 });
      const asked = await recorded(made);
      expect(asked).toMatchObject({ status: "changes_requested", deal: { stage: "negotiation" } });
      expect(timesSent(asked)).toBe(1);
    });

    it.each([
      ["asks for changes", "comment", { kind: "request_changes", body: "TEST ONLY: a later start, please." }, 201, "changes_requested"],
      ["accepts it", "approve", { authorName: "Fiona Baird" }, 200, "accepted"],
    ] as const)("is settled too by a client who %s before the page is ever read", async (_what, act, payload, status, stands) => {
      const made = await newProposal();
      provides(takesUnheard);
      sent(await press(made.id, await page(made.id)));
      const res = await f.server.inject({ method: "POST", url: `/proposal-share/${linkIn(inbox[0] ?? { html: "" })}/${act}`, payload });
      expect(res.statusCode, res.body).toBe(status);
      expect((await recorded(made)).history.map((each) => each.move)).toEqual(["draft to sent", `sent to ${stands}`]);
    });

    it("is recorded once when the client opens the link as the service's late answer comes, a hundred times over", { timeout: 240_000 }, async () => {
      for (let round = 0; round < 100; round += 1) {
        if (round % 25 === 0) await anHourPasses();
        const made = await newProposal();
        let opening: Promise<LightMyRequestResponse> | undefined;
        provides(async (message, options) => {
          const answer = await takes(message, options);
          opening = open(linkIn(message));
          await new Promise<void>((resolve) => { setTimeout(resolve, Math.random() * 16); });
          return answer;
        });
        const answer = sent(await press(made.id, await page(made.id)));
        const res = await opening;
        expect(res?.statusCode, res?.body).toBe(200);
        expect(res?.json<{ data: unknown }>().data).toMatchObject({ status: "sent", version: 1 });
        expect(answer).toMatchObject({ status: "sent", email: { email: { state: "sent" } } });
        await vi.waitFor(async () => { expect((await recorded(made)).told).toHaveLength(1); }, 5_000);
        const now = await recorded(made);
        expect({ sent: timesSent(now), status: now.status, moves: now.deal.moves.length }).toEqual({ sent: 1, status: "sent", moves: 1 });
        expect(now.firstReply.at).toEqual(now.sentAt);
        const { rows } = await f.pool.query<{ status: string; at: Date }>(
          "SELECT status, sent_at AS at FROM email_sends WHERE split_part(idempotency_key, ':', 2) = $1", [made.id],
        );
        expect(rows).toEqual([{ status: "sent", at: now.sentAt }]);
      }
    });

    it.each([["takes it", takes], ["refuses it", refuses(401, "invalid_api_key")]] as const)("never turns changes asked for back into sent when the service %s after them", async (_what, late) => {
      const made = await newProposal();
      let tries = 0;
      provides(async (message, options) => {
        tries += 1;
        if (tries === 1) return takesUnheard(message, options);
        // The client reads it, and asks for changes, while the second try is out.
        expect(await shown(linkIn(message))).toEqual({ status: "sent", version: 1 });
        await askForChanges(linkIn(message));
        return late(message, options);
      });
      expect(sent(await press(made.id, await page(made.id)))).toMatchObject({ status: "changes_requested", email: { email: { state: "sent" } } });
      expect(tries).toBe(2);
      expect(inbox).toHaveLength(1);
      expect(await shown(linkIn(inbox[0] ?? { html: "" }))).toEqual({ status: "changes_requested", version: 1 });
      expect((await recorded(made)).history.map((each) => each.move)).toEqual(["draft to sent", "sent to changes_requested"]);
    });

    it("costs a settled link one read more than any other, and any other none", async () => {
      const made = await newProposal();
      sent(await press(made.id, await page(made.id)));
      const [emailed, linked] = [linkIn(inbox[0] ?? { html: "" }), await byLink(made.id)];
      const reads = async (link: string): Promise<number> => {
        const query = vi.spyOn(f.pool, "query");
        try {
          expect((await open(link)).statusCode).toBe(200);
          return query.mock.calls.length;
        } finally {
          query.mockRestore();
        }
      };
      const [byHand, byEmail] = [await reads(linked), await reads(emailed)];
      expect(byHand).toBeGreaterThan(0);
      expect(byEmail).toBe(byHand + 1);
    });
  });

  describe("another version meanwhile", () => {
    it("shows the client the version in the letter, and leaves one saved since on the desk as a draft", async () => {
      const made = await newProposal();
      provides(async (message, options) => {
        await saveVersion(made.id, { message: "TEST ONLY: the newer words." });
        return takes(message, options);
      });
      expect(sent(await press(made.id, await page(made.id)))).toMatchObject({ status: "sent", email: { version: 1 } });
      const link = linkIn(inbox[0] ?? { html: "" });
      const res = await open(link);
      expect(res.json<{ data: unknown }>().data).toMatchObject({ version: 1, clientMessage: MESSAGE });
      expect(await recorded(made)).toMatchObject({ status: "sent", sentVersion: 1 });
      expect((await read(made.id)).sending).toMatchObject({ version: 2, letter: { subject: "Your updated proposal from People Book venue: The Baird wedding" } });
    });

    it("keeps changes asked for on an earlier link while the letter was out, and shows both links the version it speaks of", async () => {
      const made = await newProposal();
      const old = await byLink(made.id);
      await askForChanges(old);
      await saveVersion(made.id);
      expect((await move(made.id, "sent")).statusCode).toBe(200);
      const asks = await page(made.id);
      provides(async (message, options) => {
        await askForChanges(old);
        return takes(message, options);
      });
      expect(sent(await press(made.id, asks)).status).toBe("changes_requested");
      expect(await recorded(made)).toMatchObject({ status: "changes_requested", sentVersion: 2 });
      for (const link of [old, linkIn(inbox[0] ?? { html: "" })]) expect(await shown(link)).toEqual({ status: "changes_requested", version: 2 });
    });

    it("shows it too where only the opened link tells that the letter went", async () => {
      const made = await newProposal();
      provides(takesUnheard);
      sent(await press(made.id, await page(made.id)));
      await saveVersion(made.id);
      expect(await shown(linkIn(inbox[0] ?? { html: "" }))).toEqual({ status: "sent", version: 1 });
      expect(await recorded(made)).toMatchObject({ status: "sent", sentVersion: 1 });
    });

    it.each([["the service answers", false], ["the client opens the link", true]] as const)("never goes back from a newer one sent by link before %s", async (_what, unheard) => {
      const made = await newProposal();
      const newerByLink = async (): Promise<Recorded> => {
        await saveVersion(made.id);
        await byLink(made.id, "sales");
        return recorded(made);
      };
      let after: Recorded | undefined;
      provides(async (message, options) => {
        if (!unheard) after = await newerByLink();
        return unheard ? takesUnheard(message, options) : takes(message, options);
      });
      sent(await press(made.id, await page(made.id)));
      after ??= await newerByLink();
      expect(await shown(linkIn(inbox[0] ?? { html: "" }))).toEqual({ status: "sent", version: 2 });
      // The proposal, its history and its deal are the newer send's.
      const now = await recorded(made);
      expect({ ...now, firstReply: null }).toEqual({ ...after, firstReply: null });
      expect(now).toMatchObject({ sentVersion: 2, status: "sent" });
      expect((await read(made.id)).emails.map((each) => each.email.state)).toEqual(["sent"]);
    });
  });

  const ANSWER = "Yes, the piano is yours for the evening.\n\nWe tune it on the day.";
  interface Answer { readonly id: string; readonly body: string; readonly authorType: string }
  function postAnswer(id: string, payload: { readonly body: string; readonly emailTo?: string; readonly messageId?: string }): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "POST", url: `/proposals/${id}/comments`, headers: f.bearer("staff"), payload });
  }
  function posted(res: LightMyRequestResponse): { readonly data: Answer; readonly letter: ClientLetter | null } {
    expect(res.statusCode, res.body).toBe(201);
    return res.json();
  }
  async function conversation(id: string): Promise<{ readonly data: readonly Answer[]; readonly letters: ClientLetters }> {
    const res = await f.server.inject({ method: "GET", url: `/proposals/${id}/comments`, headers: f.bearer("staff") });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  }

  /** Somebody the venue holds, whose enquiry and deal the proposal answers. */
  async function theirProposal(): Promise<Made & { readonly personId: string }> {
    const email = `theirs.${String(asked)}.${run}@example.test`;
    const personId = await f.addPerson({ name: "Fiona Baird", emails: [email] });
    const made = await newProposal({ email, contactId: personId });
    await f.pool.query("UPDATE opportunities SET primary_contact_id = $2 WHERE id = $1", [made.dealId, personId]);
    return { ...made, email, personId };
  }

  /** What may happen to a proposal between a press and its letter. */
  type Meanwhile = (made: Made & { readonly personId: string }) => Promise<unknown>;
  const answered = async (asking: Promise<LightMyRequestResponse>, status: number): Promise<void> => {
    const res = await asking;
    expect(res.statusCode, res.body).toBe(status);
  };
  /** As one statement string: the proposal is held first, as every writer of it holds it. */
  const holding = (id: string, statement: string): Promise<unknown> =>
    f.pool.query(`BEGIN; SELECT 1 FROM proposals WHERE id = '${id}' FOR UPDATE; ${statement}; COMMIT`);
  const HAPPENS = {
    "it is withdrawn": ({ id }) => answered(move(id, "withdrawn"), 200),
    "it is deleted": ({ id }) => answered(f.server.inject({ method: "DELETE", url: `/proposals/${id}`, headers: f.bearer("staff") }), 204),
    "it is marked accepted": ({ id }) => answered(move(id, "accepted", "admin"), 200),
    "its link is withdrawn": ({ id }) => holding(id, `UPDATE proposal_share_tokens SET revoked_at = now() WHERE proposal_id = '${id}'`),
    "the client's address changes": ({ id, personId }) => holding(id, `UPDATE contacts SET email = 'moved.on@example.test' WHERE id = '${personId}'`),
    "the client is erased": ({ personId }) => answered(f.server.inject({ method: "POST", url: `/people/${personId}/erase`, headers: f.bearer("admin") }), 200),
  } as const satisfies Readonly<Record<string, Meanwhile>>;

  describe("at the worst moment", () => {
    /** Their enquiry has gone, the proposal the venue keeps was never sent, no receipt is left of it, and no link opens it. */
    async function expectErased(made: Made): Promise<void> {
      expect(await count("enquiries WHERE id = $1", [made.enquiryId])).toBe(0);
      expect(await count("proposals WHERE id = $1 AND status = 'draft' AND sent_at IS NULL AND sent_version IS NULL", [made.id])).toBe(1);
      expect(await count("proposal_status_history WHERE proposal_id = $1", [made.id])).toBe(0);
      expect(await count("email_sends WHERE split_part(idempotency_key, ':', 2) = $1", [made.id])).toBe(0);
      expect(await liveLinks(made.id)).toBe(0);
    }
    const waiting = (): Promise<number> => count(
      "pg_stat_activity WHERE application_name = current_setting('application_name') AND cardinality(pg_blocking_pids(pid)) > 0",
    );
    /** Presses, and lets `happens` in after the press is let through and before its letter's turn: both stand behind a lock on the proposal, in that order. */
    async function atTheDoor(made: Made & { readonly personId: string }, presses: () => Promise<LightMyRequestResponse>, happens: Meanwhile): Promise<LightMyRequestResponse> {
      const first = await f.pool.connect();
      try {
        await first.query("BEGIN");
        await first.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [made.id]);
        const pressed = presses();
        await vi.waitFor(async () => { expect(await waiting()).toBe(1); }, 10_000);
        const happening = happens(made);
        await vi.waitFor(async () => { expect(await waiting()).toBe(2); }, 10_000);
        await first.query("COMMIT");
        await happening;
        return await pressed;
      } finally {
        await first.query("ROLLBACK");
        first.release();
      }
    }

    it.each([
      ["it is withdrawn", { status: "withdrawn", sentVersion: null, sentAt: null, history: [{ move: "draft to withdrawn" }] }],
      ["it is deleted", { status: "draft", sentVersion: null, sentAt: null, history: [] }],
      ["it is marked accepted", { status: "accepted", sentVersion: null, history: [{ move: "draft to accepted" }] }],
      ["its link is withdrawn", DRAFT],
      ["the client's address changes", DRAFT],
      ["the client is erased", {}],
    ] as const)("sends nothing when %s after the press and before its letter's turn", async (what, stands) => {
      const made = await theirProposal();
      const asks = await page(made.id);
      const answer = sent(await atTheDoor(made, () => press(made.id, asks), HAPPENS[what]));
      expect(answer.email.email).toMatchObject({ state: "not_sent", sentAt: null });
      expect(provider.send).not.toHaveBeenCalled();
      // Nothing is kept of whom it was for.
      expect(await count("email_sends WHERE recipient = $1", [made.email])).toBe(0);
      if (what === "the client is erased") return expectErased(made);
      const now = await recorded(made);
      expect(now).toMatchObject(stands);
      expect(now.firstReply.at).toBeNull();
      if (what === "it is deleted") return;
      expect((await read(made.id)).emails.map((each) => each.email.state)).toEqual(what === "its link is withdrawn" ? [] : ["not_sent"]);
    });

    it.each([
      // The letter went, so the enquiry has its reply; the proposal stays where it was put.
      ["it is withdrawn", { status: "withdrawn", sentVersion: null, sentAt: null, history: [{ move: "draft to withdrawn" }], told: [], firstReply: { channel: "proposal" } }, 404],
      ["it is deleted", { status: "draft", sentVersion: null, sentAt: null, history: [], told: [], firstReply: { channel: null } }, 404],
      ["it is marked accepted", { status: "accepted", sentVersion: null, history: [{ move: "draft to accepted" }], firstReply: { channel: "proposal" } }, 404],
      ["its link is withdrawn", DRAFT, 404],
      ["the client's address changes", { status: "sent", sentVersion: 1, history: [{ move: "draft to sent" }], firstReply: { channel: "proposal" } }, 200],
      ["the client is erased", {}, 404],
    ] as const)("records nothing that is not so when %s while the letter is with the service", async (what, stands, opens) => {
      const made = await theirProposal();
      provides(async (message, options) => {
        await HAPPENS[what](made);
        return takes(message, options);
      });
      const answer = sent(await press(made.id, await page(made.id)));
      expect(inbox).toHaveLength(1);
      // An erasure took the record of it, so what became of it is not known any more.
      expect(answer.email.email.state).toBe(what === "the client is erased" ? "unknown" : "sent");
      expect((await open(linkIn(inbox[0] ?? { html: "" }))).statusCode).toBe(opens);
      if (what === "the client is erased") return expectErased(made);
      expect(await recorded(made)).toMatchObject(stands);
    });

    it("is recorded behind an erasure that has begun, and never meets it in a circle: the person first, then the proposal", async () => {
      const made = await theirProposal();
      const erasing = await f.pool.connect();
      try {
        provides(async (message, options) => {
          await erasing.query("BEGIN");
          await erasing.query("SELECT 1 FROM contacts WHERE id = $1 FOR UPDATE", [made.personId]);
          return takes(message, options);
        });
        const pressed = press(made.id, await page(made.id));
        await vi.waitFor(async () => { expect(await waiting()).toBe(1); }, 10_000);
        await erasing.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [made.id]);
        await erasing.query("COMMIT");
        expect(sent(await pressed)).toMatchObject({ status: "sent", email: { email: { state: "sent" } } });
      } finally {
        await erasing.query("ROLLBACK");
        erasing.release();
      }
      expect(await recorded(made)).toMatchObject({ status: "sent", hasEvent: true, firstReply: { channel: "proposal" } });
      expect(linesLogged()).not.toContain("proposal.email_event_failed");
    });

    it("is recorded as sent all the same when its event cannot be made, and the failure is told", async () => {
      const made = await newProposal();
      const name = `test_only_no_event_${run}`;
      await f.pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST ONLY: no event'; END $$;
        CREATE TRIGGER ${name} BEFORE UPDATE ON proposals FOR EACH ROW WHEN (NEW.id = '${made.id}' AND NEW.event_id IS NOT NULL) EXECUTE FUNCTION ${name}()`);
      try {
        expect(sent(await press(made.id, await page(made.id)))).toMatchObject({ status: "sent", email: { email: { state: "sent" } } });
      } finally {
        await f.pool.query(`DROP TRIGGER ${name} ON proposals; DROP FUNCTION ${name}()`);
      }
      expect(await recorded(made)).toMatchObject({ status: "sent", sentVersion: 1, hasEvent: false, firstReply: { channel: "proposal" }, deal: { stage: "proposal_sent" } });
      expect(linesLogged()).toContain("proposal.email_event_failed");
    });

    it.each(["it is withdrawn", "the client's address changes", "the client is erased"] as const)(
      "keeps an answer and emails nobody of it when %s before its letter's turn", async (what) => {
        const made = await theirProposal();
        await byLink(made.id);
        const answer = posted(await atTheDoor(made, () => postAnswer(made.id, { body: ANSWER, emailTo: made.email }), HAPPENS[what]));
        expect(provider.send).not.toHaveBeenCalled();
        expect(await count("email_sends WHERE recipient = $1", [made.email])).toBe(what === "the client is erased" ? 0 : 1);
        expect(answer.letter?.email.state).toBe("not_sent");
        // An erasure takes the answer and the record of its letter.
        if (what === "the client is erased") {
          expect(await count("email_sends WHERE split_part(idempotency_key, ':', 2) = $1", [made.id])).toBe(0);
          return;
        }
        expect((await conversation(made.id)).data.map(({ body }) => body)).toEqual([ANSWER]);
      });

    it("hands nothing over again after a refusal for now, once it is withdrawn", async () => {
      const made = await newProposal();
      provides(async (message, options) => {
        await answered(move(made.id, "withdrawn"), 200);
        return refuses(429, "rate_limit_exceeded")(message, options);
      });
      expect(sent(await press(made.id, await page(made.id)))).toMatchObject({ status: "withdrawn", email: { email: { state: "not_sent" } } });
      expect(provider.send).toHaveBeenCalledTimes(1);
      expect(inbox).toHaveLength(0);
    });
  });

  describe("an answer on it, emailed to its client", () => {
    /** The words of a letter as its reader has them. */
    const wordsOf = (mail: Arrived | undefined): string => (mail?.html ?? "").replace(/<!--[\s\S]*?-->/gu, "").replace(/<[^>]+>/gu, " ").replaceAll("&#x27;", "'").replace(/\s+/gu, " ");
    /** With their client, who has a link and has asked something by it. */
    async function asking(): Promise<Made & { readonly link: string }> {
      const made = await newProposal();
      const link = await byLink(made.id);
      const res = await f.server.inject({ method: "POST", url: `/proposal-share/${link}/comment`, payload: { kind: "comment", body: "Can we use the piano?" } });
      expect(res.statusCode, res.body).toBe(201);
      return { ...made, link };
    }

    it("goes with the answer's own words and a link to the conversation, once, and says so on the desk", async () => {
      const made = await asking();
      expect((await conversation(made.id)).letters).toEqual({ client: { to: made.email, name: "Fiona", why: null, testVenue: false }, sent: [] });
      const { data, letter } = posted(await postAnswer(made.id, { body: ANSWER, emailTo: made.email, messageId: randomUUID() }));
      expect(letter).toMatchObject({ about: data.id, to: made.email, email: { state: "sent" }, openedAt: null });
      expect(inbox.map(({ to, subject }) => [to, subject])).toEqual([[made.email, `People Book venue has answered you: ${TITLE}`]]);
      expect(wordsOf(inbox[0])).toContain(
        `Dear Fiona, People Book venue has answered your message about ${TITLE}: Yes, the piano is yours for the evening. We tune it on the day. Read your proposal`);
      const link = linkIn(inbox[0] ?? { html: "" });
      expect(JSON.stringify([letter, await conversation(made.id)])).not.toContain(link);
      expect(linesLogged()).not.toContain(link);
      for (const token of [link, made.link]) expect((await shown(token)).status).toBe("sent");
      // The desk is told that it was opened; an older page reads the answers alone, as they were.
      const now = await conversation(made.id);
      expect(now.letters.sent).toMatchObject([{ about: data.id, email: { state: "sent" }, openedAt: expect.any(String) as string }]);
      expect(now.data.map(({ body, authorType }) => [authorType, body])).toEqual([["client", "Can we use the piano?"], ["staff", ANSWER]]);
      expect(Object.keys(now.data[1] ?? {}).sort()).toEqual(["authorName", "authorType", "body", "createdAt", "id", "isClientVisible", "kind"]);
    });

    it("says that the venue has written where the client has not", async () => {
      const made = await newProposal();
      await byLink(made.id);
      posted(await postAnswer(made.id, { body: "The caterer is booked.", emailTo: made.email }));
      expect(inbox[0]?.subject).toBe(`People Book venue has written to you: ${TITLE}`);
      expect(wordsOf(inbox[0])).toContain(`People Book venue has written to you about ${TITLE}: The caterer is booked.`);
    });

    it("does not go where the box is not ticked", async () => {
      const made = await asking();
      expect(posted(await postAnswer(made.id, { body: ANSWER })).letter).toBeNull();
      expect(inbox).toEqual([]);
    });

    it("is one letter for one answer, however often the same press arrives", async () => {
      const made = await asking();
      const press = { body: ANSWER, emailTo: made.email, messageId: randomUUID() };
      const both = (await Promise.all([postAnswer(made.id, press), postAnswer(made.id, press)])).map(posted);
      expect(both.map(({ data }) => data.id)).toEqual([press.messageId, press.messageId]);
      expect(posted(await postAnswer(made.id, press)).letter).toMatchObject({ about: press.messageId, email: { state: "sent" } });
      expect(inbox).toHaveLength(1);
      expect((await conversation(made.id)).data).toHaveLength(2);
      expect((await postAnswer(made.id, { ...press, body: "Another answer." })).json<{ code: string }>().code).toBe("MESSAGE_ID_TAKEN");
    });

    it("goes to nobody the box did not name: another address by then posts nothing, and none at all posts the answer", async () => {
      const made = await asking();
      await f.pool.query("UPDATE enquiries SET email = 'moved.on@example.test' WHERE id = $1", [made.enquiryId]);
      const res = await postAnswer(made.id, { body: ANSWER, emailTo: made.email });
      expect([res.statusCode, res.json<{ code: string }>().code]).toEqual([409, "CLIENT_ADDRESS_CHANGED"]);
      expect((await conversation(made.id)).data).toHaveLength(1);
      await f.pool.query("UPDATE enquiries SET email = NULL, guest_phone = '0141 496 0000' WHERE id = $1", [made.enquiryId]);
      expect(posted(await postAnswer(made.id, { body: ANSWER, emailTo: made.email })).letter).toBeNull();
      const now = await conversation(made.id);
      expect(now.letters.client).toMatchObject({ to: null, why: "There is no email address for this client, so nothing is emailed. Add one to their deal or their enquiry." });
      expect(now.data).toHaveLength(2);
      expect(inbox).toEqual([]);
    });

    it("that could not go leaves the answer where it is and no link behind", async () => {
      const made = await asking();
      provides(refuses(422, "validation_error", "Invalid `to` field"));
      const { data, letter } = posted(await postAnswer(made.id, { body: ANSWER, emailTo: made.email }));
      expect(letter?.email).toEqual({ state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: false });
      const now = await conversation(made.id);
      expect(now.data.at(-1)?.id).toBe(data.id);
      expect(now.letters.sent).toEqual([letter]);
      expect(await count("proposal_share_tokens WHERE proposal_id = $1", [made.id])).toBe(1);
    });

    it("is offered to nobody while no link opens the proposal", async () => {
      const made = await newProposal();
      expect((await conversation(made.id)).letters.client).toMatchObject({ to: null, why: "This proposal is not with the client, so nothing is emailed." });
    });
  });

  it("leaves no receipt of what was emailed to somebody the venue erases, and keeps everybody else's", async () => {
    const receiptsOf = ({ id }: Made): Promise<number> => count("email_sends WHERE split_part(idempotency_key, ':', 2) = $1", [id]);
    const [theirs, another] = [await theirProposal(), await newProposal()];
    for (const { id, email } of [theirs, another]) {
      sent(await press(id, await page(id)));
      posted(await postAnswer(id, { body: ANSWER, emailTo: email }));
    }
    expect([await receiptsOf(theirs), await receiptsOf(another)]).toEqual([2, 2]);
    await HAPPENS["the client is erased"](theirs);
    expect([await receiptsOf(theirs), await receiptsOf(another)]).toEqual([0, 2]);
    expect(await count("email_sends WHERE recipient = $1", [theirs.email])).toBe(0);
    expect(await Promise.all(inbox.map(async (mail) => (await open(linkIn(mail))).statusCode))).toEqual([404, 404, 200, 200]);
  });

  describe("who may", () => {
    it.each(["hallkeeper", "planner", "caterer", "otherStaff", "client", "nobody"] as const)("tells a %s nothing, and answers as making a link answers them", async (who) => {
      const { id } = await newProposal();
      const asks = await page(id);
      const headers = who === "nobody" ? {} : who !== "client" ? f.bearer(who)
        : { authorization: `Bearer ${JSON.stringify({ id: f.users.planner, email: `client-${f.venueId}@example.test`, name: "Client", role: "client", platformRole: "none", venueId: null })}` };
      const answerTo = async (method: "GET" | "POST", at: string, payload?: object): Promise<unknown> => {
        const res = await f.server.inject({ method, url: at, headers, ...(payload === undefined ? {} : { payload }) });
        return [res.statusCode, res.json<unknown>()];
      };
      const refused = await answerTo("POST", `/proposals/${id}/share-token`, {});
      expect(refused).toMatchObject([who === "nobody" ? 401 : 403, {}]);
      expect(await answerTo("GET", url(id))).toEqual(refused);
      expect(await answerTo("POST", url(id), asks)).toEqual(refused);
      const never = randomUUID();
      const missing = await answerTo("POST", `/proposals/${never}/share-token`, {});
      expect(await answerTo("GET", url(never))).toEqual(missing);
      expect(await answerTo("POST", url(never), asks)).toEqual(missing);
      await expectNothing(id);
    });

    it("refuses a press that is not one, and repeats nothing of it", async () => {
      const { id } = await newProposal();
      const asks = await page(id);
      expect((await f.server.inject({ method: "POST", url: url("not-an-id"), headers: f.bearer("staff"), payload: asks })).json<unknown>()).toEqual({ error: "Invalid ID", code: "VALIDATION_ERROR" });
      // A key anybody could guess (its time, or nothing, in it) is no key.
      for (const clientKey of ["aaaaaaaa-0000-1000-8000-00000000beef", "00000000-0000-0000-0000-000000000000", "secret-of-the-page", undefined]) {
        const res = await f.server.inject({ method: "POST", url: url(id), headers: f.bearer("staff"), payload: { ...asks, clientKey } });
        expect(res.statusCode).toBe(400);
        expect(res.json<unknown>()).toMatchObject({ error: "Validation failed", code: "VALIDATION_ERROR" });
        if (clientKey !== undefined) expect(res.body).not.toContain(clientKey);
      }
      for (const wrong of [{ version: 0 }, { seen: undefined }, { seen: ["x"] }, { note: "x" }]) {
        expect((await f.server.inject({ method: "POST", url: url(id), headers: f.bearer("staff"), payload: { ...asks, ...wrong } })).statusCode).toBe(400);
      }
      await expectNothing(id);
    });

    /** Letters this venue has sent in the last hour, as their links' rows alone. */
    async function emailedLately(id: string, times: number): Promise<void> {
      await f.pool.query(
        `INSERT INTO proposal_share_tokens (proposal_id, token_hash, token_prefix)
         SELECT $1, encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 'mail-tst' FROM generate_series(1, $2::int)`, [id, times],
      );
    }

    it("lets one of two proposals emailed at one moment take the hour's last place, ten times over", async () => {
      const busy = await newProposal();
      for (let round = 0; round < 10; round += 1) {
        await anHourPasses();
        await emailedLately(busy.id, PROPOSAL_EMAILS_AN_HOUR - 1);
        const [one, other] = [await newProposal(), await newProposal()];
        const [hers, his] = [await page(one.id), await page(other.id)];
        const answers = await Promise.all([press(one.id, hers), press(other.id, his)]);
        expect(answers.map((res) => res.statusCode).sort()).toEqual([201, 429]);
      }
    });

    it("stops a page that runs away at thirty letters in an hour, and says to try again in a little while", async () => {
      const [busy, made, over] = [await newProposal(), await newProposal(), await newProposal()];
      const asks = await page(busy.id);
      const kept = sent(await press(busy.id, asks));
      // All but one of the hour's; links made on the desk are not among them.
      await emailedLately(busy.id, PROPOSAL_EMAILS_AN_HOUR - 2);
      for (let made = 0; made < 3; made += 1) await byLink(over.id);
      const last = await page(made.id);
      sent(await press(made.id, last));
      inbox.length = 0;
      const res = await press(over.id, await page(over.id));
      expect(res.statusCode).toBe(429);
      expect(res.json<unknown>()).toEqual({ error: "Your venue has emailed 30 proposals in the last hour, so this one has not gone. Try again in a little while.", code: "TOO_MANY_PROPOSAL_EMAILS" });
      expect(inbox).toHaveLength(0);
      expect(await links(over.id)).toBe(0);
      // A letter already made is still found by its press.
      expect(sent(await press(busy.id, asks), 200).email.id).toBe(kept.email.id);
      await anHourPasses();
      sent(await press(over.id, await page(over.id)));
    });
  });

  describe("what is kept, and where", () => {
    it("keeps the link and the press's key in no line, no row, no error and no answer", { timeout: 120_000 }, async () => {
      const answers: string[] = [];
      const keys: string[] = [];
      const pressed = async (id: string, asks: SendProposalEmailInput): Promise<void> => {
        keys.push(asks.clientKey);
        answers.push((await press(id, asks)).body);
      };
      // Refused, and failed, with the letter's own link quoted back; taken unheard, then opened; the key used again; and the page.
      const quoted = (message: ProviderMessage): string => `TEST ONLY: ${message.to} may not be sent <a href="${PAGES}/proposal-share/${linkIn(message)}">`;
      const made = await newProposal();
      const asks = await page(made.id);
      provides((message) => refuses(422, "validation_error", quoted(message))(message));
      await pressed(made.id, asks);
      provides((message) => Promise.reject(new Error(quoted(message))));
      await pressed(made.id, asks);
      provides(takesUnheard);
      await pressed(made.id, asks);
      const link = linkIn(inbox[0] ?? { html: "" });
      expect((await open(link)).statusCode).toBe(200);
      provides(takes);
      await pressed(made.id, asks);
      await pressed(made.id, { ...asks, to: "somebody.else@example.test" });
      await pressed(made.id, { ...asks, clientKey: randomUUID() });
      answers.push(JSON.stringify(await read(made.id)));
      expect(answers.map((each) => (JSON.parse(each) as { code?: string }).code ?? "sent")).toEqual(["sent", "sent", "sent", "sent", "IDEMPOTENCY_KEY_REUSED", "PROPOSAL_EMAILED_SINCE", "sent"]);
      const secrets = [link, link.slice("mail-".length), ...keys];

      const lines = linesLogged();
      expect(lines).toContain("email.send_failed");
      expect(lines).toContain("proposal.email_kept");
      for (const secret of [...secrets, made.email, "Fiona", MESSAGE.slice(0, 20)]) expect(lines).not.toContain(secret);
      for (const secret of secrets) expect(answers.join("\n")).not.toContain(secret);
      const { rows: tables } = await f.pool.query<{ name: string }>("SELECT quote_ident(table_name) AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'");
      expect(tables.length).toBeGreaterThan(100);
      for (const { name } of tables) {
        expect(await count(`${name} AS each WHERE EXISTS (SELECT 1 FROM unnest($1::text[]) AS secret WHERE each::text LIKE '%' || replace(secret, '_', '\\_') || '%')`, [secrets]), name).toBe(0);
      }
      // Only its hash is kept, and that it went by email.
      expect(await count("proposal_share_tokens WHERE token_hash = $1 AND token_prefix = $2", [createHash("sha256").update(link).digest("hex"), link.slice(0, 8)])).toBe(1);
    });

    it("writes what people typed as text, in the letter and in its subject, whatever they typed", async () => {
      const title = "Fiona & Jock's <b>\"big\"</b> day 🎉";
      const message = `Dear <i>all</i> & "friends" 👩‍👩‍👧\r\nsecond line\r\n\r\n${"é<&\"'🎻 ".repeat(600)}`.slice(0, 3999);
      const made = await newProposal({ title, message, name: "Fiona <script>alert(1)</script>\nBcc: x@example.test" });
      const { sending } = await read(made.id);
      sent(await press(made.id, await page(made.id)));
      const [mail] = inbox;
      if (mail === undefined) throw new Error("nothing came");
      expect(mail.subject).toBe(`Your proposal from People Book venue: ${title}`);
      expect(mail.subject).toBe(sending.letter?.subject);
      // The message greets them itself, so nothing greets them before it.
      expect(sending.letter?.paragraphs[0]).toMatch(/^Dear <i>all<\/i> & "friends"/u);
      for (const markup of ["<script>", "<i>", "<b>"]) expect(mail.html).not.toContain(markup);
      // A name like that greets nobody: it is not in the letter at all.
      expect(mail.html).not.toContain("alert(1)");
      expect(mail.html).toContain("Dear &lt;i&gt;all&lt;/i&gt; &amp; &quot;friends&quot; 👩‍👩‍👧");
      expect(mail.html).toContain("é&lt;&amp;&quot;&#x27;🎻 é&lt;");
      expect(await shown(linkIn(mail))).toEqual({ status: "sent", version: 1 });
      expect(await count("proposal_versions WHERE proposal_id = $1 AND payload ->> 'clientMessage' = $2", [made.id, message])).toBe(1);
    });

    it("sends a test venue's letter to the venue's own address, and says so on the page", async () => {
      const at = {
        venueId: randomUUID(), room: randomUUID(),
        headers: { authorization: "" },
      };
      at.headers.authorization = `Bearer ${JSON.stringify({ id: f.users.staff, email: `staff-${run}@example.test`, name: "People Book staff", role: "staff", platformRole: "none", venueId: at.venueId })}`;
      const venue = [at.venueId];
      await f.pool.query("INSERT INTO venues (id, name, slug, address, test_mail_to) VALUES ($1::uuid, 'TEST ONLY marked venue', $1::text, 'Test only', 'checks@example.test')", venue);
      try {
        await f.pool.query(
          `INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
           VALUES ($1, $2, 'Marked room', 'marked-room', 10, 10, 3, '[]', 0)`, [at.room, at.venueId],
        );
        const made = await newProposal({ at });
        const before = ProposalEmailsSchema.parse((await f.server.inject({ method: "GET", url: url(made.id), headers: at.headers })).json<{ data: unknown }>().data);
        expect(before.sending).toMatchObject({ refusal: null, to: made.email, testVenue: true });
        const payload = { clientKey: randomUUID(), version: 1, to: made.email, seen: before.seen };
        const answer = sent(await f.server.inject({ method: "POST", url: url(made.id), headers: at.headers, payload }));
        expect(answer.email).toMatchObject({ to: "checks@example.test", email: { state: "sent" } });
        expect(inbox.map(({ to, subject }) => ({ to, subject }))).toEqual([{ to: "checks@example.test", subject: `[Test venue] ${before.sending.letter?.subject ?? ""}` }]);
        // Its press again is the same press, though its row names the venue's own address.
        expect(sent(await f.server.inject({ method: "POST", url: url(made.id), headers: at.headers, payload }), 200).email.id).toBe(answer.email.id);
        await f.pool.query("DELETE FROM email_sends WHERE split_part(idempotency_key, ':', 2) = $1", [made.id]);
      } finally {
        for (const statement of [
          "DELETE FROM proposals WHERE venue_id = $1", "DELETE FROM opportunities WHERE venue_id = $1", "DELETE FROM enquiries WHERE venue_id = $1",
          "DELETE FROM events WHERE venue_id = $1", "DELETE FROM spaces WHERE venue_id = $1", "DELETE FROM venues WHERE id = $1",
        ]) await f.pool.query(statement, venue);
      }
    });
  });

  describe("the enquiry behind it", () => {
    const repliesUrl = (enquiryId: string): string => `/enquiries/${enquiryId}/replies`;
    async function repliesSeen(enquiryId: string): Promise<ReturnType<typeof EnquiryRepliesSchema.parse>["seen"]> {
      const res = await f.server.inject({ method: "GET", url: repliesUrl(enquiryId), headers: f.bearer("sales") });
      return EnquiryRepliesSchema.parse(res.json<{ data: unknown }>().data).seen;
    }
    const reply = (enquiryId: string, seen: unknown): Promise<LightMyRequestResponse> => f.server.inject({
      method: "POST", url: repliesUrl(enquiryId), headers: f.bearer("sales"),
      payload: { clientKey: randomUUID(), subject: "Your enquiry", body: "Dear Fiona,\n\nThank you.\n\nKind regards", seen },
    });

    it("tells them of one whose letter may have gone as what it is, once, and of none that did not go", async () => {
      const made = await newProposal();
      const seen = await repliesSeen(made.enquiryId);
      expect(seen.proposalSentAt).toBeNull();
      const asks = await page(made.id);
      provides(refuses(429, "daily_quota_exceeded"));
      sent(await press(made.id, asks));
      expect(await repliesSeen(made.enquiryId)).toEqual(seen);

      provides(takesUnheard);
      const { email } = sent(await press(made.id, asks), 200);
      provides(takes);
      const res = await reply(made.enquiryId, seen);
      expect(res.statusCode, res.body).toBe(409);
      const body = res.json<{ seen: { proposalSentAt: string } }>();
      expect(body).toMatchObject({
        error: "A letter with a proposal has been written to them since you opened this, and nobody can tell yet whether it went, so your letter has not gone.",
        since: { what: "written", at: email.writtenAt, byName: "People Book staff", channel: "proposal" },
      });
      expect((await reply(made.enquiryId, body.seen)).statusCode).toBe(201);
      // Known to have gone since, it is a proposal sent.
      const [letter] = inbox;
      expect(await shown(linkIn(letter ?? { html: "" }))).toEqual({ status: "sent", version: 1 });
      expect((await reply(made.enquiryId, { ...body.seen, replyIds: (await repliesSeen(made.enquiryId)).replyIds, firstResponseAt: (await repliesSeen(made.enquiryId)).firstResponseAt })).json<unknown>())
        .toMatchObject({ since: { what: "recorded", byName: "People Book staff", channel: "proposal" } });
    });

    it("tells whoever writes a reply of a proposal emailed since, as of one sent by link", async () => {
      const [emailed, linked] = [await newProposal(), await newProposal()];
      const told: unknown[] = [];
      for (const [made, send] of [[emailed, async () => press(emailed.id, await page(emailed.id))], [linked, () => byLink(linked.id)]] as const) {
        const seen = await repliesSeen(made.enquiryId);
        await send();
        const res = await reply(made.enquiryId, seen);
        expect(res.statusCode, res.body).toBe(409);
        const body = res.json<{ error: string; since: { what: string; at: string; byName: string; channel: string }; seen: { proposalSentAt: string } }>();
        told.push({ error: body.error, since: { ...body.since, at: "" } });
        expect(body.seen.proposalSentAt).not.toBeNull();
        expect((await reply(made.enquiryId, body.seen)).statusCode).toBe(201);
      }
      expect(told[0]).toEqual(told[1]);
      expect(told[0]).toEqual({
        error: "A reply to them has been recorded since you opened this, so your letter has not gone.",
        since: { what: "recorded", at: "", byName: "People Book staff", channel: "proposal" },
      });
    });
  });
});
