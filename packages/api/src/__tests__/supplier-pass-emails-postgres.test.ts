import type { FastifyBaseLogger, LightMyRequestResponse } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SUPPLIER_LINK_CLOSED,
  SUPPLIER_PASS_EMAILS_AN_HOUR,
  SUPPLIER_PASS_EMAILS_OF_ONE_AN_HOUR,
  SentSupplierPassSchema,
  SupplierPassBoardSchema,
  SupplierPassEmailRefusedSchema,
  SupplierPassHeldBackSchema,
  type SendNewSupplierPassInput,
  type SendSupplierPassInput,
  type SentSupplierPass,
  type SupplierPassBoard,
  type SupplierPassHeldBack,
  type SupplierPassSummary,
} from "@omnitwin/types";
import { supplierCoordinationRoutes, supplierShareRoutes } from "../routes/supplier-coordination.js";
import { supplierPassEmailsRoutes } from "../routes/supplier-pass-emails.js";
import { __resetResendClientForTests } from "../services/email.js";
import { PLATFORM_TARGET, openPeopleFixture, type PeopleFixture, type PeopleFixtureUser } from "./support/people-platform-fixture.js";
import { DAY_MS, clearPasses, compilePlan, nameOf, passEvent, type PassEvent } from "./support/supplier-pass-fixture.js";

// ---------------------------------------------------------------------------
// A supplier's pass sent to them by email, on the migrated disposable
// database, through the real routes and the real email service. The email
// provider's client is a stand-in that keeps the provider's own promise about
// keys, so `inbox` is what a supplier would find, and "one press is one email"
// is a count of it. The supplier opens the link the letter carries, read out
// of the letter, as nobody else can have it.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

interface ProviderMessage { readonly to: string; readonly subject: string; readonly html: string }
interface Arrived extends ProviderMessage { readonly key: string }
type ProviderAnswer = { readonly data: { readonly id: string } | null; readonly error: { readonly name: string; readonly statusCode: number; readonly message: string } | null };
type ProviderSend = (message: ProviderMessage, options?: { readonly idempotencyKey?: string }) => Promise<ProviderAnswer>;

const provider = vi.hoisted(() => ({ send: vi.fn<ProviderSend>() }));
vi.mock("resend", () => ({ Resend: class { readonly emails = { send: provider.send }; } }));

const inbox: Arrived[] = [];
const taken = new Map<string, { readonly id: string; readonly mail: string }>();
const takes: ProviderSend = (message, options) => {
  const key = options?.idempotencyKey ?? "";
  const mail = JSON.stringify([message.to, message.subject, message.html]);
  const before = taken.get(key);
  if (before !== undefined) {
    return Promise.resolve(before.mail === mail ? { data: { id: before.id }, error: null }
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
const takesUnheard: ProviderSend = async (message, options) => { await takes(message, options); throw new Error("TEST ONLY: the connection closed"); };
const REFUSED_ADDRESS = refuses(422, "validation_error", "Invalid `to` field. The address was not accepted.");

/** Every line the routes log, as it was logged. */
const logged: unknown[][] = [];
function record(...args: unknown[]): void { logged.push(args); }
const capturedLog: FastifyBaseLogger = {
  level: "info", fatal: record, error: record, warn: record, info: record, debug: record, trace: record, silent: record, child: () => capturedLog,
};
function linesLogged(): string {
  return JSON.stringify(logged, (field, value: unknown): unknown => field === "res" || field === "req" ? undefined
    : value instanceof Error ? { message: value.message, stack: value.stack, cause: value.cause } : value);
}

const SET_HERE = ["RESEND_API_KEY", "EMAIL_FROM", "EMAIL_REPLY_TO", "FRONTEND_URL", "NODE_ENV"] as const;
const PAGES = "https://pages.example.test";

function linkIn(mail: Pick<Arrived, "html">): string {
  const links = [...mail.html.matchAll(/https:\/\/pages\.example\.test\/supplier-share\/([A-Za-z0-9_-]+)/gu)].map((match) => match[1] ?? "");
  expect(links.length).toBeGreaterThanOrEqual(3);
  expect(new Set(links).size).toBe(1);
  return links[0] ?? "";
}
/** An email's words, as its reader sees them. */
const wordsOf = (html: string): string => html.replace(/<!--.*?-->/gu, "").replace(/<br\s*\/?>/gu, "\n").replace(/<[^>]+>/gu, " ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");

describe.skipIf(PLATFORM_TARGET === undefined)("a supplier's pass sent by email, on the migrated disposable database", { timeout: 60_000 }, () => {
  let f: PeopleFixture;
  let e: PassEvent;
  const saved = new Map(SET_HERE.map((name) => [name, process.env[name]]));
  function set(name: (typeof SET_HERE)[number], value: string | undefined): void {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
    __resetResendClientForTests();
  }

  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      server.addHook("onRequest", (request, _reply, done) => { request.log = capturedLog; done(); });
      await server.register(supplierCoordinationRoutes, { db, prefix: "/supplier-coordination" });
      await server.register(supplierPassEmailsRoutes, { db, prefix: "/supplier-coordination" });
      await server.register(supplierShareRoutes, { db, prefix: "/supplier-share" });
    });
  }, 120_000);

  beforeEach(async () => {
    set("RESEND_API_KEY", "test-only-key");
    set("EMAIL_FROM", "Test Hall <events@venue.test>");
    set("EMAIL_REPLY_TO", "office@venue.test");
    set("FRONTEND_URL", PAGES);
    provider.send.mockReset();
    provider.send.mockImplementation(takes);
    inbox.length = 0; taken.clear(); logged.length = 0;
    await clearPasses(f);
    await f.pool.query("UPDATE venues SET name = 'Test Hall', address = '85 Glassford Street, Glasgow G1 1UH' WHERE id = $1", [f.venueId]);
    await f.pool.query("UPDATE users SET phone = '0141 496 0100' WHERE id = $1", [f.users.staff]);
    e = await passEvent(f);
  }, 60_000);

  afterAll(async () => {
    for (const [name, value] of saved) set(name, value);
    if (f !== undefined) { await clearPasses(f); await f.close(); }
  }, 60_000);

  const newPass = (more: Partial<SendNewSupplierPassInput> = {}): SendNewSupplierPassInput => ({
    clientKey: randomUUID(),
    pass: { handoffPackId: e.planId, supplierInstructionIds: [e.catererPart], supplierId: e.caterer, title: "Clyde Catering", contactName: "Rowan Kerr", eventLines: { arrivalId: e.arrival } },
    to: "bookings@clyde.example", supersedesPackId: null, seen: [], seenEmails: [], ...more,
  });
  const press = (body: SendNewSupplierPassInput, who: PeopleFixtureUser = "staff", eventId = e.eventId): Promise<LightMyRequestResponse> =>
    f.server.inject({ method: "POST", url: `/supplier-coordination/events/${eventId}/pass-emails`, headers: f.bearer(who), payload: body });
  const pressOn = (packId: string, body: Partial<SendSupplierPassInput> = {}, who: PeopleFixtureUser = "staff"): Promise<LightMyRequestResponse> =>
    f.server.inject({
      method: "POST", url: `/supplier-coordination/packs/${packId}/emails`, headers: f.bearer(who),
      payload: { clientKey: randomUUID(), to: "bookings@clyde.example", seenEmail: null, seenAddress: "bookings@clyde.example", supersedesPackId: null, ...body },
    });
  function answered(res: LightMyRequestResponse, status = 201): SentSupplierPass {
    expect(res.statusCode, res.body).toBe(status);
    return SentSupplierPassSchema.parse(res.json<{ data: unknown }>().data);
  }
  function heldBack(res: LightMyRequestResponse): SupplierPassHeldBack {
    expect(res.statusCode, res.body).toBe(409);
    return SupplierPassHeldBackSchema.parse(res.json());
  }
  async function board(who: PeopleFixtureUser = "hallkeeper"): Promise<SupplierPassBoard> {
    const res = await f.server.inject({ method: "GET", url: `/supplier-coordination/events/${e.eventId}/passes?eventLines=true&emails=true`, headers: f.bearer(who) });
    expect(res.statusCode, res.body).toBe(200);
    return SupplierPassBoardSchema.parse(res.json<{ data: unknown }>().data);
  }
  const passOn = async (packId: string): Promise<SupplierPassSummary> => {
    const found = (await board()).passes.find((pass) => pass.id === packId);
    if (found === undefined) throw new Error("the board has no such pass");
    return found;
  };
  const opens = async (link: string): Promise<{ status: number; body: string; code: string | null }> => {
    const res = await f.server.inject({ method: "GET", url: `/supplier-share/${link}?eventLines=true` });
    return { status: res.statusCode, body: res.body, code: res.json<{ code?: string }>().code ?? null };
  };
  const withdraw = (packId: string): Promise<LightMyRequestResponse> =>
    f.server.inject({ method: "POST", url: `/supplier-coordination/packs/${packId}/revoke`, headers: f.bearer("manager") });
  const count = async (sql: string, values: readonly unknown[] = []): Promise<number> =>
    (await f.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, [...values])).rows[0]?.n ?? -1;
  const passes = (): Promise<number> => count("supplier_coordination_packs WHERE event_id = $1", [e.eventId]);
  const links = (packId: string): Promise<number> => count("supplier_coordination_share_tokens WHERE pack_id = $1", [packId]);
  /** A pass that was made and not sent, as "Copy the message instead" makes it before its link. */
  const madeOnly = async (pass: object = newPass().pass, who: PeopleFixtureUser = "staff"): Promise<string> => {
    const res = await f.server.inject({ method: "POST", url: "/supplier-coordination/packs", headers: f.bearer(who), payload: pass });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ data: { pack: { id: string } } }>().data.pack.id;
  };
  /** A link made on the desk, which closes the one before it. */
  const copyLink = async (packId: string): Promise<string> => {
    const res = await f.server.inject({ method: "POST", url: `/supplier-coordination/packs/${packId}/share-token`, headers: f.bearer("staff"), payload: {} });
    expect(res.statusCode, res.body).toBe(201);
    return res.json<{ data: { token: string } }>().data.token;
  };

  describe("one press", () => {
    it("makes the pass and sends it: one email, to that address, with a link that opens their page and nobody else's", async () => {
      const { packId, emailed, said, replay } = answered(await press(newPass()));
      expect(emailed).toMatchObject({ to: "bookings@clyde.example", sentByName: nameOf("staff"), email: { state: "sent", why: null, canSendAgain: false } });
      expect(replay).toBe(false);
      expect(said.arrivals.map((arrival) => arrival.window)).toEqual([expect.stringMatching(/\d{2}:\d{2}, the side door$/u)]);

      expect(inbox).toHaveLength(1);
      const [mail] = inbox;
      expect(mail?.to).toBe("bookings@clyde.example");
      expect(mail?.subject).toBe(`Your brief for ${said.day ?? ""}: Test Hall`);
      const words = wordsOf(mail?.html ?? "");
      for (const word of ["Dear Rowan,", said.day ?? "?", "Grand Hall", said.arrivals[0]?.window ?? "?", "85 Glassford Street", `${nameOf("staff")}, 0141 496 0100`]) expect(words).toContain(word);
      // Whose event it is, what another supplier does and what the office wrote for itself are on no supplier's page.
      for (const word of ["Baird", "Ceilidh", "Saloon stair", "07700 900444", "Late last time", "guests"]) expect(words, word).not.toContain(word);

      const page = await opens(linkIn({ html: mail?.html ?? "" }));
      expect(page.status).toBe(200);
      expect(page.body).toContain("Two sittings, hot food by the service lift.");
      expect(page.body).toContain("the side door");
      expect(page.body).not.toContain("Ceilidh");
      expect(await passes()).toBe(1);

      // A second person's board says what became of it.
      const read = await passOn(packId);
      expect(read.emailed).toMatchObject({ to: "bookings@clyde.example", sentByName: nameOf("staff"), email: { state: "sent" } });
      expect(read.live).toBe(true);
    });

    it("sent again with the same key is the same pass, the same link and the same one email", async () => {
      const body = newPass();
      const first = answered(await press(body));
      const again = answered(await press(body), 200);
      expect(again).toMatchObject({ packId: first.packId, replay: true, emailed: { id: first.emailed.id, email: { state: "sent" } } });
      expect([await passes(), await links(first.packId), inbox.length]).toEqual([1, 1, 1]);
    });

    it("pressed again is told what it did, whatever has changed since: the plan, the address on file, the event itself", async () => {
      const body = newPass();
      const { packId, emailed } = answered(await press(body));
      await compilePlan(f, e, 2);
      await f.pool.query("UPDATE suppliers SET email = 'kitchen@clyde.example' WHERE id = $1", [e.caterer]);
      await f.pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [e.eventId]);
      expect(answered(await press(body), 200)).toMatchObject({ packId, replay: true, emailed: { id: emailed.id, email: { state: "sent" } } });
      expect([await passes(), inbox.length]).toEqual([1, 1]);
    });

    it("whose answer was lost says that nobody can tell, and pressed again finds its own email", async () => {
      provider.send.mockImplementation(takesUnheard);
      const body = newPass();
      const { packId, emailed } = answered(await press(body));
      expect(emailed.email).toMatchObject({ state: "unknown", canSendAgain: true });
      expect((await passOn(packId)).emailed?.email.state).toBe("unknown");
      provider.send.mockImplementation(takes);
      expect(answered(await press(body), 200).emailed.email.state).toBe("sent");
      expect([await passes(), await links(packId), inbox.length]).toEqual([1, 1, 1]);
    });

    it("pressed twice at the same moment is one pass and one email", async () => {
      const body = newPass();
      const both = await Promise.all([press(body), press(body)]);
      expect(both.map((res) => res.statusCode).sort()).toEqual([200, 201]);
      expect([await passes(), inbox.length]).toEqual([1, 1]);
    });

    it("by two people at the same moment sends one, and tells the other who was first", async () => {
      const both = await Promise.all([press(newPass()), press(newPass(), "manager")]);
      expect(both.map((res) => res.statusCode).sort()).toEqual([201, 409]);
      const [late] = both.filter((res) => res.statusCode === 409);
      const first = answered(both.find((res) => res.statusCode === 201) as LightMyRequestResponse);
      const back = heldBack(late as LightMyRequestResponse);
      expect(back).toMatchObject({ code: "PASS_MADE_SINCE", mayHaveGone: false, since: { packId: first.packId, byName: first.emailed.sentByName } });
      expect([await passes(), inbox.length]).toEqual([1, 1]);
    });

    it("says that a colleague made one since the sheet was opened, whether it was sent or only copied", async () => {
      const made = await f.server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: f.bearer("manager"),
        payload: { handoffPackId: e.planId, supplierInstructionIds: [e.catererPart], supplierId: e.caterer, title: "Clyde Catering" },
      });
      const packId = made.json<{ data: { pack: { id: string } } }>().data.pack.id;
      const back = heldBack(await press(newPass()));
      expect(back).toMatchObject({ code: "PASS_MADE_SINCE", since: { packId, what: "made", byName: nameOf("manager") } });
      expect(back.error).toContain(nameOf("manager"));
      expect(inbox).toHaveLength(0);
      // Known, it is no news.
      answered(await press(newPass({ seen: [packId], supersedesPackId: packId })));
    });
  });

  describe("where it does not go", () => {
    it("says that the address was refused, and sends the pass to a corrected one that is kept on it alone", async () => {
      provider.send.mockImplementation(REFUSED_ADDRESS);
      const { packId, emailed } = answered(await press(newPass()));
      expect(emailed.email).toMatchObject({ state: "not_sent", why: "address_refused" });
      expect((await passOn(packId)).emailed?.email).toMatchObject({ state: "not_sent", why: "address_refused" });
      provider.send.mockImplementation(takes);
      const sent = answered(await pressOn(packId, { to: "kitchen@clyde.example", seenEmail: emailed.id }));
      expect(sent.emailed).toMatchObject({ to: "kitchen@clyde.example", email: { state: "sent" } });
      // Nobody ever had the link of the email that did not go.
      expect(sent.closedEarlier).toBe(false);
      expect(inbox.map((mail) => mail.to)).toEqual(["kitchen@clyde.example"]);
      expect(wordsOf(inbox[0]?.html ?? "")).not.toMatch(/no longer opens/u);
      expect((await opens(linkIn(inbox[0] ?? { html: "" }))).status).toBe(200);
      expect((await passOn(packId)).contactEmail).toBe("kitchen@clyde.example");
      const { rows } = await f.pool.query("SELECT email FROM suppliers WHERE id = $1", [e.caterer]);
      expect(rows).toEqual([{ email: "bookings@clyde.example" }]);
    });

    it("says that the service is busy, and the same press sends it later", async () => {
      provider.send.mockImplementation(refuses(429, "rate_limit_exceeded"));
      const body = newPass();
      expect(answered(await press(body)).emailed.email).toMatchObject({ state: "not_sent", why: "service_busy", canSendAgain: true });
      provider.send.mockImplementation(takes);
      expect(answered(await press(body), 200).emailed.email.state).toBe("sent");
      expect([await passes(), inbox.length]).toEqual([1, 1]);
    });

    it.each([
      ["email is not set up", () => { set("RESEND_API_KEY", undefined); }, "EMAIL_NOT_SET_UP"],
      ["the venue has no sending address of its own", () => { set("EMAIL_FROM", undefined); }, "NO_SENDER_OF_ITS_OWN"],
      ["no public address is set for the link", () => { set("FRONTEND_URL", undefined); }, "NO_PUBLIC_ADDRESS"],
    ])("makes and sends nothing while %s, and the board says so before the press", async (_what, unset, code) => {
      unset();
      const res = await press(newPass());
      expect(res.statusCode, res.body).toBe(422);
      const refused = SupplierPassEmailRefusedSchema.parse(res.json());
      expect(refused.code).toBe(code);
      expect((await board("staff")).emailing?.refusal).toEqual({ code, error: refused.error });
      expect([await passes(), inbox.length]).toEqual([0, 0]);
    });

    it.each([["cancelled"], ["lost"]])("makes and sends nothing for an event that was %s", async (status) => {
      await f.pool.query("UPDATE events SET status = $2 WHERE id = $1", [e.eventId, status]);
      const res = await press(newPass());
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json<{ code: string }>().code).toBe("EVENT_ENDED");
      expect((await board("staff")).emailing?.refusal?.code).toBe("EVENT_ENDED");
      expect([await passes(), inbox.length]).toEqual([0, 0]);
    });

    it("stops at the venue's hour and at the pass's, and says that it has not gone", async () => {
      const { packId, emailed } = answered(await press(newPass()));
      // Links that were emailed, opened, and closed by the next.
      const more = (n: number, pack: string): Promise<unknown> => f.pool.query(`INSERT INTO supplier_coordination_share_tokens (pack_id, token_hash, token_prefix, revoked_at, last_viewed_at)
        SELECT $1::uuid, md5($1::text || n || random()) || md5(n::text || random()), 'mail-tst', now(), now() FROM generate_series(1, $2::int) n`, [pack, n]);
      await more(SUPPLIER_PASS_EMAILS_OF_ONE_AN_HOUR - 1, packId);
      const often = await pressOn(packId, { seenEmail: emailed.id });
      expect([often.statusCode, often.json<{ code: string }>().code]).toEqual([429, "TOO_MANY_PASS_EMAILS"]);
      await more(SUPPLIER_PASS_EMAILS_AN_HOUR - SUPPLIER_PASS_EMAILS_OF_ONE_AN_HOUR, packId);
      const venue = await press(newPass({ seen: [packId], seenEmails: [emailed.id] }));
      expect([venue.statusCode, venue.json<{ code: string }>().code]).toEqual([429, "TOO_MANY_PASS_EMAILS"]);
      expect(venue.json<{ error: string }>().error).toMatch(/has not gone/u);
      expect([await passes(), inbox.length]).toEqual([1, 1]);
      // An hour later there is room again.
      await f.pool.query("UPDATE supplier_coordination_share_tokens SET created_at = now() - interval '61 minutes' WHERE pack_id = $1", [packId]);
      answered(await press(newPass({ seen: [packId], seenEmails: [emailed.id], supersedesPackId: packId })));
    });

    it("counts towards that hour only what may have gone: a pass refused five times goes to the right address", async () => {
      provider.send.mockImplementation(REFUSED_ADDRESS);
      const { packId, emailed } = answered(await press(newPass()));
      let seenEmail = emailed.id;
      for (let tried = 1; tried <= SUPPLIER_PASS_EMAILS_OF_ONE_AN_HOUR; tried += 1) {
        const again = answered(await pressOn(packId, { seenEmail }));
        expect(again.emailed.email).toMatchObject({ state: "not_sent", why: "address_refused" });
        seenEmail = again.emailed.id;
      }
      provider.send.mockImplementation(takes);
      const sent = answered(await pressOn(packId, { to: "kitchen@clyde.example", seenEmail }));
      expect(sent.emailed).toMatchObject({ to: "kitchen@clyde.example", email: { state: "sent" } });
      // One that was opened had gone, whatever the service answered of it.
      await f.pool.query("UPDATE supplier_coordination_share_tokens SET last_viewed_at = now() WHERE pack_id = $1", [packId]);
      const often = await pressOn(packId, { to: "kitchen@clyde.example", seenAddress: "kitchen@clyde.example", seenEmail: sent.emailed.id });
      expect([often.statusCode, inbox.length]).toEqual([429, 1]);
    });
  });

  describe("when something moved since the sheet was opened", () => {
    it("takes the Day Board's time as it is now, in the email and on the page, and gives back what it said", async () => {
      await f.pool.query("UPDATE booking_supplier_arrivals SET arrives_at = $2, entrance = 'the front door' WHERE id = $1", [e.arrival, new Date(e.starts.getTime() - 3_600_000)]);
      const { said } = answered(await press(newPass()));
      expect(said.arrivals[0]?.window).toMatch(/the front door$/u);
      expect(wordsOf(inbox[0]?.html ?? "")).toContain(said.arrivals[0]?.window);
      expect((await opens(linkIn(inbox[0] ?? { html: "" }))).body).toContain("the front door");
    });

    it("sends nothing from a plan that was compiled again", async () => {
      await compilePlan(f, e, 2);
      expect(heldBack(await press(newPass())).code).toBe("PLAN_COMPILED_SINCE");
      expect([await passes(), inbox.length]).toEqual([0, 0]);
    });

    it("sends nothing to an address the supplier's record no longer has", async () => {
      await f.pool.query("UPDATE suppliers SET email = 'kitchen@clyde.example' WHERE id = $1", [e.caterer]);
      expect(heldBack(await press(newPass()))).toMatchObject({ code: "SUPPLIER_ADDRESS_CHANGED", to: "kitchen@clyde.example" });
      expect([await passes(), inbox.length]).toEqual([0, 0]);
    });

    it("sends nothing of a pass that was withdrawn, and a withdrawal emails nobody", async () => {
      const { packId, emailed } = answered(await press(newPass()));
      expect((await withdraw(packId)).statusCode).toBe(200);
      expect(inbox).toHaveLength(1);
      expect(heldBack(await pressOn(packId, { seenEmail: emailed.id })).code).toBe("PASS_WITHDRAWN");
      expect(inbox).toHaveLength(1);
      // Whoever has the link is told what became of it, and nobody else learns that there was one.
      expect(await opens(linkIn(inbox[0] ?? { html: "" }))).toMatchObject({ status: 404, code: SUPPLIER_LINK_CLOSED.withdrawn });
      expect(await opens(`mail-${"a".repeat(43)}`)).toMatchObject({ status: 404, code: "NOT_FOUND" });
      const reply = await f.server.inject({ method: "POST", url: `/supplier-share/${linkIn(inbox[0] ?? { html: "" })}/acknowledge`, payload: { acknowledgedByName: "Rowan Kerr" } });
      expect([reply.statusCode, reply.json<{ code: string }>().code]).toEqual([404, SUPPLIER_LINK_CLOSED.withdrawn]);
    });

    it("tells whoever holds a link past its last day that it has ended", async () => {
      const { packId } = answered(await press(newPass()));
      await f.pool.query("UPDATE supplier_coordination_share_tokens SET expires_at = now() - interval '1 minute' WHERE pack_id = $1", [packId]);
      expect(await opens(linkIn(inbox[0] ?? { html: "" }))).toMatchObject({ status: 404, code: SUPPLIER_LINK_CLOSED.ended });
    });

    it("hands nothing over once a withdrawal has landed beside it, and says that it did not go", async () => {
      const body = newPass();
      provider.send.mockImplementationOnce(async () => {
        const { rows } = await f.pool.query<{ id: string }>("SELECT id FROM supplier_coordination_packs WHERE event_id = $1", [e.eventId]);
        expect((await withdraw(rows[0]?.id ?? "")).statusCode).toBe(200);
        return { data: null, error: { name: "rate_limit_exceeded", statusCode: 429, message: "TEST ONLY: later" } };
      });
      const { packId, emailed } = answered(await press(body));
      expect(emailed.email.state).toBe("not_sent");
      expect(provider.send).toHaveBeenCalledTimes(1);
      expect(inbox).toHaveLength(0);
      // The same press again finds the pass withdrawn.
      expect(heldBack(await press(body)).code).toBe("PASS_WITHDRAWN");
      expect([inbox.length, await links(packId)]).toEqual([0, 1]);
    });

    // The service asks for a little patience, and in that little while this happens.
    it.each<[what: string, lands: (packId: string) => Promise<unknown>]>([
      ["the event was cancelled", () => f.pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [e.eventId])],
      ["the address was erased from the pass", (packId) => f.pool.query("UPDATE supplier_coordination_packs SET contact_email = NULL WHERE id = $1", [packId])],
      ["the pass was given another link", (packId) => f.server.inject({ method: "POST", url: `/supplier-coordination/packs/${packId}/share-token`, headers: f.bearer("manager"), payload: {} })],
    ])("does not try again once %s", async (_what, lands) => {
      provider.send.mockImplementationOnce(async () => {
        const { rows } = await f.pool.query<{ id: string }>("SELECT id FROM supplier_coordination_packs WHERE event_id = $1", [e.eventId]);
        await lands(rows[0]?.id ?? "");
        return { data: null, error: { name: "rate_limit_exceeded", statusCode: 429, message: "TEST ONLY: later" } };
      });
      // It was not the service that stopped it, and nobody is told to wait for that.
      expect(answered(await press(newPass())).emailed.email).toMatchObject({ state: "not_sent", why: null });
      expect([provider.send.mock.calls.length, inbox.length]).toEqual([1, 0]);
    });

    it("stopped after a try that the service may have taken, still says that nobody can tell", async () => {
      provider.send.mockImplementationOnce(async () => {
        await f.pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [e.eventId]);
        return { data: null, error: { name: "application_error", statusCode: 503, message: "TEST ONLY: no answer in time" } };
      });
      expect(answered(await press(newPass())).emailed.email).toMatchObject({ state: "unknown", why: null });
      expect(provider.send).toHaveBeenCalledTimes(1);
    });

    it("asks the email service for nothing where the address was erased before the letter's turn came, and says at once that it did not go", async () => {
      const { packId, emailed } = answered(await press(newPass()));
      provider.send.mockClear();
      const [hour, erasure] = [new Client({ connectionString: PLATFORM_TARGET }), new Client({ connectionString: PLATFORM_TARGET })];
      await Promise.all([hour.connect(), erasure.connect()]);
      try {
        // The press holds its pass and waits for the venue's hourly count; the erasure waits for the pass, and so comes before the letter.
        await hour.query("SELECT pg_advisory_lock(hashtextextended('supplier-pass-emails-of:' || $1::text, 0))", [f.venueId]);
        const pressed = pressOn(packId, { seenEmail: emailed.id });
        await expect.poll(() => count("pg_locks WHERE NOT granted AND locktype = 'advisory'"), { timeout: 10_000 }).toBe(1);
        const erased = erasure.query("UPDATE supplier_coordination_packs SET contact_email = NULL WHERE id = $1", [packId]);
        await expect.poll(() => count("pg_locks WHERE NOT granted"), { timeout: 10_000 }).toBe(2);
        await hour.query("SELECT pg_advisory_unlock(hashtextextended('supplier-pass-emails-of:' || $1::text, 0))", [f.venueId]);
        expect(answered(await pressed).emailed.email).toMatchObject({ state: "not_sent", sentAt: null });
        await erased;
      } finally { await Promise.all([hour.end(), erasure.end()]); }
      expect(provider.send).not.toHaveBeenCalled();
      expect((await passOn(packId)).emailed?.email.state).toBe("not_sent");
    });

    it("waits for a withdrawal that is being written, and then sends nothing", async () => {
      const made = answered(await press(newPass()));
      const other = new Client({ connectionString: PLATFORM_TARGET });
      await other.connect();
      try {
        await other.query("BEGIN");
        await other.query("UPDATE supplier_coordination_packs SET status = 'revoked', revoked_at = now() WHERE id = $1", [made.packId]);
        const pressed = pressOn(made.packId, { seenEmail: made.emailed.id });
        await expect.poll(() => count("pg_locks WHERE NOT granted"), { timeout: 10_000 }).toBeGreaterThan(0);
        await other.query("COMMIT");
        expect(heldBack(await pressed).code).toBe("PASS_WITHDRAWN");
      } finally { await other.end(); }
      expect(inbox).toHaveLength(1);
    });
  });

  describe("a pass that was made before", () => {
    it("goes when “Send” is pressed on one that was only copied, and the copied link stops", async () => {
      const made = await f.server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: f.bearer("staff"),
        payload: { handoffPackId: e.planId, supplierInstructionIds: [e.catererPart], supplierId: e.caterer, title: "Clyde Catering" },
      });
      const packId = made.json<{ data: { pack: { id: string } } }>().data.pack.id;
      const copied = (await f.server.inject({ method: "POST", url: `/supplier-coordination/packs/${packId}/share-token`, headers: f.bearer("staff"), payload: {} })).json<{ data: { token: string } }>().data.token;
      expect(copied).not.toMatch(/^mail-/u);
      expect((await passOn(packId)).emailed).toBeNull();
      const sent = answered(await pressOn(packId));
      expect(sent.closedEarlier).toBe(true);
      // Nobody can tell whether the copied link was ever sent on, so the letter does not say that it was.
      expect(wordsOf(inbox[0]?.html ?? "")).toContain("If you have an earlier link from us for this event, it no longer opens: this one takes its place.");
      expect(await opens(copied)).toMatchObject({ status: 404, code: SUPPLIER_LINK_CLOSED.replaced });
      expect((await opens(linkIn(inbox[0] ?? { html: "" }))).status).toBe(200);
    });

    it("says the arrival as the Day Board has it now, not as it stood when the pass was made", async () => {
      const made = await f.server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: f.bearer("staff"), payload: newPass().pass,
      });
      const packId = made.json<{ data: { pack: { id: string } } }>().data.pack.id;
      await f.pool.query("UPDATE booking_supplier_arrivals SET arrives_at = $2, entrance = 'the front door' WHERE id = $1", [e.arrival, new Date(e.starts.getTime() - 3_600_000)]);
      const { said } = answered(await pressOn(packId));
      expect(said.arrivals.map((arrival) => arrival.window)).toEqual([expect.stringMatching(/the front door$/u)]);
      expect(wordsOf(inbox[0]?.html ?? "")).toContain("the front door");
      expect(wordsOf(inbox[0]?.html ?? "")).not.toContain("the side door");
    });

    it("is not sent a second time unknowing, when a colleague sent it since", async () => {
      const { packId } = answered(await press(newPass()));
      const back = heldBack(await pressOn(packId, { seenEmail: null }, "manager"));
      expect(back).toMatchObject({ code: "PASS_MADE_SINCE", since: { packId, what: "sent", byName: nameOf("staff") } });
      expect(inbox).toHaveLength(1);
    });

    it("replaced by a fresh one says so in the fresh one's email, with the day the first was sent", async () => {
      const first = answered(await press(newPass()));
      await f.pool.query("UPDATE email_sends SET sent_at = '2026-09-21T10:00:00Z' WHERE idempotency_key LIKE $1", [`supplier-pass-emailed:${first.packId}:%`]);
      const fresh = answered(await press(newPass({ seen: [first.packId], seenEmails: [first.emailed.id], supersedesPackId: first.packId })));
      expect(fresh.closedEarlier).toBe(true);
      expect(inbox[1]?.subject).toMatch(/^Your updated brief for /u);
      expect(wordsOf(inbox[1]?.html ?? "")).toContain("This takes the place of the page we sent on 21 September: its link no longer opens.");
      expect(await opens(linkIn(inbox[0] ?? { html: "" }))).toMatchObject({ status: 404, code: SUPPLIER_LINK_CLOSED.replaced });
      expect((await opens(linkIn(inbox[1] ?? { html: "" }))).status).toBe(200);
      expect((await passOn(first.packId)).revokedAt).not.toBeNull();
    });

    it("is said to be replaced too where the one in between never went", async () => {
      const first = answered(await press(newPass()));
      await f.pool.query("UPDATE email_sends SET sent_at = '2026-09-21T10:00:00Z' WHERE idempotency_key LIKE $1", [`supplier-pass-emailed:${first.packId}:%`]);
      provider.send.mockImplementation(REFUSED_ADDRESS);
      const second = answered(await press(newPass({ seen: [first.packId], seenEmails: [first.emailed.id], supersedesPackId: first.packId })));
      expect(second.emailed.email.state).toBe("not_sent");
      provider.send.mockImplementation(takes);
      const third = answered(await press(newPass({ seen: [second.packId], seenEmails: [second.emailed.id], supersedesPackId: second.packId })));
      expect(third.closedEarlier).toBe(true);
      expect(inbox[1]?.subject).toMatch(/^Your updated brief for /u);
      expect(wordsOf(inbox[1]?.html ?? "")).toContain("This takes the place of the page we sent on 21 September: its link no longer opens.");
      // The board says of each pass what its supplier may have of it, so that the sheet reads as the letter will.
      expect((await passOn(first.packId)).reached).toEqual({ sentAt: "2026-09-21T10:00:00.000Z" });
      expect((await passOn(second.packId)).reached).toBeNull();
      // Another supplier's page is none of theirs.
      const band = answered(await press(newPass({
        pass: { handoffPackId: e.planId, supplierInstructionIds: [e.bandPart], supplierId: e.band, title: "The Ceilidh Collective" }, to: "band@collective.example",
      })));
      expect(band.closedEarlier).toBe(false);
    });

    it("is not said to be replaced while it still opens beside the new one", async () => {
      const first = answered(await press(newPass()));
      const second = answered(await press(newPass({ seen: [first.packId], seenEmails: [first.emailed.id], supersedesPackId: null })));
      expect(second.closedEarlier).toBe(false);
      expect(inbox[1]?.subject).not.toMatch(/^Your updated brief for /u);
      expect(wordsOf(inbox[1]?.html ?? "")).not.toContain("takes the place");
      expect((await opens(linkIn(inbox[0] ?? { html: "" }))).status).toBe(200);
    });

    it("can be emailed again once its link was copied", async () => {
      const { packId } = answered(await press(newPass()));
      const copied = await copyLink(packId);
      const shown = await passOn(packId);
      expect(shown.emailed).toBeNull();
      const again = answered(await pressOn(packId, { seenEmail: null }));
      expect(again.emailed.email.state).toBe("sent");
      expect(inbox).toHaveLength(2);
      expect(await opens(copied)).toMatchObject({ status: 404, code: SUPPLIER_LINK_CLOSED.replaced });
      expect(shown.reached?.sentAt).toEqual(expect.any(String));
    });

    it("whose link was copied since its email is replaced without a word of a colleague", async () => {
      const { packId } = answered(await press(newPass()));
      await copyLink(packId);
      answered(await press(newPass({ seen: [packId], supersedesPackId: packId })));
      expect(inbox).toHaveLength(2);
    });

    it("is not replaced unknowing when a colleague emailed it since, though the sheet knew that it was there", async () => {
      const packId = await madeOnly();
      const theirs = answered(await pressOn(packId, { seenAddress: null }, "manager"));
      const back = heldBack(await press(newPass({ seen: [packId], supersedesPackId: packId })));
      expect(back).toMatchObject({ code: "PASS_MADE_SINCE", since: { packId, what: "sent", byName: nameOf("manager") } });
      expect([await passes(), inbox.length]).toEqual([1, 1]);
      // Told of it, they may.
      answered(await press(newPass({ seen: [packId], seenEmails: [theirs.emailed.id], supersedesPackId: packId })));
      expect([await passes(), inbox.length]).toEqual([2, 2]);
    });

    it("does not get back an address that was taken off it since the sheet was opened", async () => {
      const { packId, emailed } = answered(await press(newPass()));
      await f.pool.query("UPDATE supplier_coordination_packs SET contact_email = NULL WHERE id = $1", [packId]);
      const back = heldBack(await pressOn(packId, { seenEmail: emailed.id }));
      expect(back).toMatchObject({ code: "PASS_ADDRESS_CHANGED", to: null, mayHaveGone: false });
      expect((await passOn(packId)).contactEmail).toBeNull();
      expect(inbox).toHaveLength(1);
      // Somebody who sees that it has none, and gives one, is taken at their word.
      const given = answered(await pressOn(packId, { seenEmail: emailed.id, seenAddress: null, to: "kitchen@clyde.example" }));
      expect(given.emailed.to).toBe("kitchen@clyde.example");
      expect(heldBack(await pressOn(packId, { seenEmail: given.emailed.id, seenAddress: null }))).toMatchObject({ code: "PASS_ADDRESS_CHANGED", to: "kitchen@clyde.example" });
      expect(inbox).toHaveLength(2);
    });

    it("cannot be replaced through the pass of another supplier", async () => {
      const first = answered(await press(newPass()));
      const res = await press(newPass({
        pass: { handoffPackId: e.planId, supplierInstructionIds: [e.bandPart], supplierId: e.band, title: "The Ceilidh Collective" },
        to: "band@collective.example", supersedesPackId: first.packId,
      }));
      expect([res.statusCode, res.json<{ code: string }>().code]).toEqual([422, "SUPERSEDED_PASS_MISMATCH"]);
      expect([await passes(), inbox.length]).toEqual([1, 1]);
    });
  });

  describe("the address", () => {
    it("typed for a firm without one is kept on the pass and nowhere else", async () => {
      const suppliers = await count("suppliers WHERE venue_id = $1", [f.venueId]);
      const sent = answered(await press(newPass({
        pass: { handoffPackId: e.planId, supplierInstructionIds: [e.bandPart], supplierId: e.band, title: "The Ceilidh Collective" }, to: "band@collective.example",
      })));
      expect(sent.emailed.to).toBe("band@collective.example");
      expect((await passOn(sent.packId)).contactEmail).toBe("band@collective.example");
      expect(await count("suppliers WHERE venue_id = $1", [f.venueId])).toBe(suppliers);
      expect(await count("suppliers WHERE email = 'band@collective.example'")).toBe(0);
    });

    it.each([["bookings@clyde.example, rowan@clyde.example"], ["bookings@clyde.example\r\nBcc: rowan@clyde.example"], ["bookings"]])("is one whole address: %j makes and sends nothing", async (to) => {
      expect((await press(newPass({ to }))).statusCode).toBe(400);
      expect([await passes(), inbox.length]).toEqual([0, 0]);
    });

    it("is the one that was typed where the supplier's record holds two as one", async () => {
      await f.pool.query("UPDATE suppliers SET email = 'bookings@clyde.example; rowan@clyde.example' WHERE id = $1", [e.caterer]);
      expect(answered(await press(newPass())).emailed.to).toBe("bookings@clyde.example");
      expect(inbox.map((mail) => mail.to)).toEqual(["bookings@clyde.example"]);
    });

    it("of a test venue is the venue's own, whatever the supplier's is", async () => {
      // Whether a venue is a test venue is decided when it is made, so this one is a third.
      const venueId = randomUUID();
      await f.pool.query("INSERT INTO venues (id, name, slug, address, test_mail_to) VALUES ($1::uuid, 'TEST ONLY marked venue', $1::text, 'Test only', 'checks@example.test')", [venueId]);
      const there = { ...f, venueId };
      try {
        const marked = await passEvent(there);
        const res = await f.server.inject({
          method: "POST", url: `/supplier-coordination/events/${marked.eventId}/pass-emails`, headers: f.bearer("platformAdmin"),
          payload: newPass({ pass: { handoffPackId: marked.planId, supplierInstructionIds: [marked.catererPart], supplierId: marked.caterer } }),
        });
        const sent = answered(res);
        expect(inbox.map((mail) => mail.to)).toEqual(["checks@example.test"]);
        expect(sent.emailed.to).toBe("checks@example.test");
        const read = await f.server.inject({ method: "GET", url: `/supplier-coordination/events/${marked.eventId}/passes?emails=true`, headers: f.bearer("platformAdmin") });
        expect(SupplierPassBoardSchema.parse(read.json<{ data: unknown }>().data).emailing?.testVenue).toBe(true);
      } finally {
        await clearPasses(there);
        await f.pool.query("DELETE FROM spaces WHERE venue_id = $1", [venueId]);
        await f.pool.query("DELETE FROM venues WHERE id = $1", [venueId]);
      }
    });
  });

  describe("who may, and who learns what", () => {
    it.each([["hallkeeper", 403], ["planner", 403], ["otherStaff", 403]] as const)("a %s sends none, and nothing is made", async (who, status) => {
      const { packId } = answered(await press(newPass()));
      expect((await press(newPass({ seen: [packId] }), who)).statusCode).toBe(status);
      expect((await pressOn(packId, {}, who)).statusCode).toBe(status);
      // Nor are they told anything of the event: it was cancelled, which the events team would hear.
      await f.pool.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [e.eventId]);
      const told = await press(newPass({ seen: [packId] }), who);
      expect([told.statusCode, told.json<{ code: string }>().code]).toEqual([status, "FORBIDDEN"]);
      expect([await passes(), inbox.length]).toEqual([1, 1]);
    });

    it.each([["staff"], ["manager"], ["admin"]] as const)("a %s sends one", async (who) => {
      expect(answered(await press(newPass(), who)).emailed.sentByName).toBe(nameOf(who));
    });

    it("answers an event that is not there, or is not the plan's, with nothing made", async () => {
      expect((await press(newPass(), "staff", randomUUID())).statusCode).toBe(404);
      const other = await passEvent(f, { suppliers: e });
      expect((await press(newPass(), "staff", other.eventId)).statusCode).toBe(422);
      expect(await passes()).toBe(0);
    });

    it("keeps the link, its key and every address out of the log, the answers and the board", async () => {
      provider.send.mockImplementationOnce(refuses(500, "application_error", "TEST ONLY: https://pages.example.test/supplier-share/mail-quoted-back failed for bookings@clyde.example"));
      const body = newPass();
      const res = await press(body);
      const { packId } = answered(res);
      const link = linkIn(inbox[0] ?? { html: "" });
      const seenByOthers = [res.body, JSON.stringify(await board("staff")), JSON.stringify(await board())].join("\n");
      for (const secret of [link, link.slice(0, 20), body.clientKey, createHash("sha256").update(link, "utf8").digest("hex")]) {
        expect(linesLogged(), "the log").not.toContain(secret);
        expect(seenByOthers, "an answer").not.toContain(secret);
      }
      for (const secret of ["bookings@clyde.example", "Rowan", "mail-quoted-back"]) expect(linesLogged()).not.toContain(secret);
      expect(linesLogged()).toContain(packId);
      const { rows } = await f.pool.query<{ row: string }>("SELECT row_to_json(e)::text AS row FROM email_sends e WHERE idempotency_key LIKE $1", [`supplier-pass-emailed:${packId}:%`]);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.row).not.toContain(link);
    });

    it("tells of emails only a page that asks, for an older one reads the board strictly", async () => {
      answered(await press(newPass()));
      const res = await f.server.inject({ method: "GET", url: `/supplier-coordination/events/${e.eventId}/passes?eventLines=true`, headers: f.bearer("staff") });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toMatch(/"emailed"|"emailing"/u);
    });

    it("keeps a line break in a name out of the subject", async () => {
      await f.pool.query("UPDATE venues SET name = $2 WHERE id = $1", [f.venueId, "Test Hall\r\nBcc: everyone@elsewhere.example"]);
      answered(await press(newPass()));
      expect(inbox[0]?.subject).toMatch(/: Test Hall Bcc: everyone@elsewhere\.example$/u);
      expect(inbox[0]?.subject).not.toMatch(/[\r\n]/u);
      expect(inbox).toHaveLength(1);
    });
  });

  it("works out the stop date anew for a pass that is sent after the Diary moved its event", async () => {
    const { packId, emailed } = answered(await press(newPass()));
    await f.pool.query("UPDATE bookings SET starts_at = starts_at + interval '21 days', ends_at = ends_at + interval '21 days' WHERE id = $1", [e.bookingId]);
    const sent = answered(await pressOn(packId, { seenEmail: emailed.id }));
    expect((await passOn(packId)).expiresAt).toBe(new Date(e.ends.getTime() + 28 * DAY_MS).toISOString());
    expect(wordsOf(inbox[1]?.html ?? "")).toContain(`The link works until ${sent.said.until ?? "?"}.`);
  });
});
