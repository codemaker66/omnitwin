import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { PLAN_BODY_LIMIT_BYTES, PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_SCHEMA, planDocumentDigest, type PlanReader } from "@omnitwin/types";
import { PlanNewOpenAnswerSchema, PlanStateAnswerSchema, type PlanSaveRequest, type PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planSaveId } from "@omnitwin/types/plan-save-id";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import { planSends } from "../db/plan-schema.js";
import { configurationReviewHistory } from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import type { RequestLimiter } from "../routes/layouts.js";
import { closedSaving } from "../routes/plan-save-routes.js";
import { planRoutes } from "../routes/plans.js";
import { SWITCHES_CLOSED, type PlanCaller, type PlanOpening, type PlanRecord, type PlanSwitches } from "../services/plan-access.js";
import { BODY_TOO_LARGE, type PlanSaving } from "../services/plan-save-admit.js";

// ---------------------------------------------------------------------------
// The routes of a save, with no database (T-926), registered as the server
// registers them: with the route that opens a plan.
//
// Everything a route does before and after the plan is read: which address is
// which, what each refusal is, what is handed to `saving` and what is made of
// its answer. The read of the plan itself is stood in for here, and is proven
// on a real database by the suites beside this one.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
  createClerkClient: () => ({ users: { getUser: () => Promise.reject(Object.assign(new Error("no such user"), { status: 404 })) } }),
}));

/** What the stand-ins for the plan's read and for the record of the send that stands answer next, and what the first was asked. */
const read = vi.hoisted(() => ({ opening: { kind: "not-found" } as unknown, asked: [] as unknown[], hours: null as number | null, claim: false, claimAsked: [] as unknown[], send: undefined as { readonly revision: number; readonly version: number } | undefined, answer: undefined as { readonly at: Date } | undefined }));
vi.mock("../services/plan-access.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  openPlanFor: (_tx: unknown, ref: unknown, caller: unknown) => {
    read.asked.push({ ref, caller });
    return Promise.resolve(read.opening);
  },
}));
/** Whether anything keeps a plan that is nobody's is asked of the database, and proven there (plan-claim-postgres.test.ts). */
vi.mock("../services/plan-keep.js", () => ({ hoursUntilRemoved: () => Promise.resolve(read.hours) }));
vi.mock("../services/plan-claim.js", () => ({
  mayClaim: (_tx: unknown, plan: { readonly id: string }, reader: string, caller: { readonly claimSecret: string | null }) => {
    read.claimAsked.push([plan.id, reader, caller.claimSecret]);
    return Promise.resolve(read.claim);
  },
}));

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
const NOTE = "CANARYNOTE nut allergy, seat by the door";
const REVIEW_NOTE = "CANARYREVIEW please move the top table";
const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const standing = (n: number) => ({
  id: id(n), assetDefinitionId: CHAIR, positionX: 1.5, positionY: 0, positionZ: -2.25, rotationX: 0, rotationY: 1.5708, rotationZ: 0, scale: 1,
});

const DOCUMENT: PlanSentDocumentV1 = {
  schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME,
  room: { pieces: [{ ...standing(1), notes: NOTE }, standing(2)], tableSets: [] },
  rigidGroups: null, counts: { plannedGuests: null }, brief: null,
};
const SAVE: PlanSaveRequest = {
  expectedRevision: 7, baseDigest: "b".repeat(64), previousSaveIds: [], withheld: [], removals: 1,
  digest: planDocumentDigest(DOCUMENT), document: DOCUMENT, client: { bridge: "bridge 1.0.0", studio: "studio 2026.12" },
};
const SAVE_ID = planSaveId({ planId: PLAN, expectedRevision: SAVE.expectedRevision, digest: SAVE.digest, withheld: SAVE.withheld });

const OWNER: JwtUser = { id: "user-owner", email: "owner@example.test", name: "Owner", role: "client", platformRole: "none", venueId: null };
const ADMIN: JwtUser = { id: "user-admin", email: "admin@example.test", name: "Admin", role: "admin", platformRole: "none", venueId: id(100) };
const bearer = (user: JwtUser): Record<string, string> => ({ authorization: `Bearer ${JSON.stringify(user)}` });
const ENDED = { authorization: "Bearer a-token-that-has-ended" };

function record(change: Partial<PlanRecord> = {}): PlanRecord {
  return {
    id: PLAN, code: "abc234", name: "A dinner", ownerId: OWNER.id, isPublicPreview: false, planFormat: 1,
    revision: 7, removals: 1, notesRemovedAt: 1, guestCount: 10, reviewStatus: "draft", reviewNote: REVIEW_NOTE,
    submittedAt: null, updatedAt: new Date("2026-12-01T10:00:00.000Z"), documentSavedAt: null,
    venue: { id: id(100), slug: "trades-hall-glasgow", name: "Trades Hall" },
    space: { id: id(101), venueId: id(100), slug: "grand-hall", name: "Grand Hall", widthM: "21.140", lengthM: "10.590", heightM: "7.000", floorPlanOutline: [] },
    ...change,
  };
}
const opened = (reader: PlanReader, change: Partial<PlanRecord> = {}): PlanOpening => ({ kind: "open", plan: record(change), reader });

/** A database that hands its caller a transaction only the record of a plan's sends and of its review may be read from: every other read here is the stand-in's. */
const transactions = vi.fn();
const NO_DATABASE: Database = {
  transaction: (work: (tx: unknown) => Promise<unknown>, settings: unknown) => {
    transactions(settings);
    return work({
      select: () => ({
        from: (table: unknown) => {
          if (table === configurationReviewHistory) return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve(read.answer === undefined ? [] : [read.answer]) }) }) };
          if (table !== planSends) throw new Error("Nothing but a plan's sends and its review is read here");
          return { innerJoin: () => ({ where: () => ({ limit: () => Promise.resolve(read.send === undefined ? [] : [read.send]) }) }) };
        },
      }),
    });
  },
} as never;

/** Stands where the limit on codes does, and counts what is read as a plan's code. */
const codesRead = vi.fn(() => Promise.resolve());

const servers: FastifyInstance[] = [];
interface ServerOptions {
  readonly saving?: PlanSaving;
  readonly makeLimit?: RequestLimiter;
  /** With a general limit beside the routes' own, of five requests a minute, so that it is soon seen which a request draws on. */
  readonly limited?: true;
}
async function serverWith(options: ServerOptions = {}): Promise<FastifyInstance> {
  // With the framework's own limit on a body, a megabyte: the larger one a save may use is its route's to set.
  const server = Fastify();
  if (options.limited === true) {
    await server.register(rateLimit, {
      global: true, max: 5, timeWindow: "1 minute",
      errorResponseBuilder: (_request, context) => ({
        statusCode: context.statusCode, error: "Too many requests", code: "RATE_LIMITED", retryAfterSeconds: Math.ceil(context.ttl / 1000),
      }),
    });
  }
  await server.register(planRoutes, { db: NO_DATABASE, codeLimit: codesRead, prefix: "/plans", saving: options.saving, makeLimit: options.makeLimit });
  servers.push(server);
  return server;
}

// The first request to a server loads what every request needs, which on a cold disk takes longer than a case may.
beforeAll(async () => { await (await serverWith()).inject({ method: "GET", url: "/plans/new" }); }, 60_000);

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  read.opening = { kind: "not-found" };
  read.asked.length = 0;
  read.send = undefined;
  read.answer = undefined;
  transactions.mockClear();
  codesRead.mockClear();
});

const SAVE_HEADERS = { "content-type": "application/json", "idempotency-key": SAVE_ID };
const put = (server: FastifyInstance, headers: Record<string, string>, body: unknown = SAVE, planId = PLAN) =>
  server.inject({ method: "PUT", url: `/plans/${planId}/document`, headers: { ...SAVE_HEADERS, ...headers }, payload: JSON.stringify(body) });
const state = (server: FastifyInstance, headers: Record<string, string> = {}, planId = PLAN, query = "") =>
  server.inject({ method: "GET", url: `/plans/${planId}/state${query}`, headers });
const json = (answer: { readonly body: string }): unknown => JSON.parse(answer.body) as unknown;
const NOT_OPEN = { error: "Saving this plan is not open yet. Your changes stay on this device.", code: "SAVING_NOT_OPEN" };
const NO_STORE = "private, no-store";

/** A saving that is open, and remembers what it was handed. */
function openSavingStub(answer: Awaited<ReturnType<PlanSaving["save"]>>, switches: PlanSwitches = SWITCHES_CLOSED) {
  const handed: unknown[] = [];
  const saving: PlanSaving = {
    save: (admitted) => { handed.push(admitted); return Promise.resolve(answer); },
    make: (request, caller, address) => {
      handed.push({ request, caller, address });
      return Promise.resolve({ kind: "made", answer: { id: request.id, code: null, revision: 1, removals: 1, digest: "d".repeat(64), savedAt: "2026-12-22T09:00:00.000Z" } });
    },
    open: () => Promise.resolve(true),
    switches: () => Promise.resolve(switches),
  };
  return { saving, handed };
}

const SAVING_REFUSED = { kind: "refused", status: 409, body: { error: "This plan is with the venue.", code: "CONFIG_LOCKED", details: { reviewStatus: "submitted" } } } as const;

describe("the closed routes of a save", () => {
  it("the question whether a plan can be made is answered no, and is never read as a plan called new", async () => {
    const server = await serverWith();
    const answer = await server.inject({ method: "GET", url: "/plans/new" });
    expect(answer.statusCode).toBe(200);
    expect(PlanNewOpenAnswerSchema.parse(json(answer))).toEqual({ data: { open: false } });
    expect(answer.headers["cache-control"]).toBe(NO_STORE);
    // Nothing is read to say so, and nobody need be signed in.
    expect(transactions).not.toHaveBeenCalled();
    expect(read.asked).toEqual([]);
    expect((await server.inject({ method: "GET", url: "/plans/new", headers: ENDED })).statusCode).toBe(200);
    // It is no plan's code either: the limit on codes, which counts every one it is asked, was asked nothing.
    expect(codesRead).not.toHaveBeenCalled();
    expect((await server.inject({ method: "GET", url: "/plans/abc234" })).statusCode).toBe(404);
    expect(codesRead).toHaveBeenCalledTimes(1);
    expect(read.asked).toEqual([{ ref: { code: "abc234" }, caller: { user: null, claimSecret: null } }]);
    // Nor is its address taken by a save or a state of a plan called "new".
    expect((await server.inject({ method: "GET", url: "/plans/new/state" })).statusCode).toBe(400);
    expect((await put(server, bearer(OWNER), SAVE, "new")).statusCode).toBe(400);
    expect(read.asked).toHaveLength(1);

    const open = await serverWith({ saving: openSavingStub(SAVING_REFUSED).saving });
    expect(json(await open.inject({ method: "GET", url: "/plans/new" }))).toEqual({ data: { open: true } });
  });

  it("a valid save from each of the five readers is answered that saving is not open", async () => {
    const server = await serverWith();
    for (const reader of ["venue", "platform", "owner", "maker", "link"] as const) {
      read.opening = opened(reader, reader === "maker" || reader === "link" ? { isPublicPreview: true, ownerId: null } : {});
      for (const headers of reader === "maker" || reader === "link" ? [{}, bearer(OWNER)] : [bearer(OWNER)]) {
        const answer = await put(server, headers);
        expect(answer.statusCode, reader).toBe(409);
        expect(json(answer), reader).toEqual(NOT_OPEN);
        expect(answer.headers["cache-control"], reader).toBe(NO_STORE);
        expect(answer.headers["idempotency-replay"], reader).toBeUndefined();
        expect(answer.body).not.toContain("CANARY");
      }
    }
    // The plan was read once for each, in a transaction that can write nothing.
    expect(transactions.mock.calls).toEqual(Array.from({ length: 7 }, () => [{ isolationLevel: "repeatable read", accessMode: "read only" }]));
  });

  it("who may not open the plan gets the refusal of the read, and a save refused for itself is refused before the plan is read", async () => {
    const server = await serverWith();
    read.opening = { kind: "not-found" };
    expect([(await put(server, {})).statusCode, json(await put(server, {}))]).toEqual([404, { error: "This plan was not found. If it is saved to an account, sign in to open it.", code: "PLAN_NOT_FOUND" }]);
    expect([(await put(server, bearer(OWNER))).statusCode, json(await put(server, bearer(OWNER)))]).toEqual([404, { error: "This plan was not found.", code: "PLAN_NOT_FOUND" }]);
    read.opening = { kind: "not-yours" };
    expect([(await put(server, bearer(OWNER))).statusCode, json(await put(server, bearer(OWNER)))]).toEqual([403, { error: "This plan is not open to your account.", code: "PLAN_NOT_YOURS" }]);
    expect(read.asked).toHaveLength(6);
    expect(read.asked[5]).toEqual({ ref: { id: PLAN }, caller: { user: { ...OWNER }, claimSecret: null } });

    read.asked.length = 0;
    transactions.mockClear();
    read.opening = opened("owner");
    const refusedFirst: readonly (readonly [number, string, Promise<{ readonly statusCode: number; readonly body: string }>])[] = [
      [400, "VALIDATION_ERROR", put(server, bearer(OWNER), SAVE, "abc234")],
      [400, "VALIDATION_ERROR", put(server, bearer(OWNER), [SAVE])],
      [400, "VALIDATION_ERROR", put(server, { ...bearer(OWNER), "idempotency-key": "nothing" })],
      [422, "PLAN_DOCUMENT_INVALID", put(server, bearer(OWNER), { ...SAVE, removals: -1 })],
      [422, "FIELD_HELD", put(server, bearer(OWNER), { ...SAVE, guests: [NOTE] })],
      [400, "DIGEST_MISMATCH", put(server, bearer(OWNER), { ...SAVE, digest: "0".repeat(64) })],
      [400, "DIGEST_MISMATCH", put(server, { ...bearer(OWNER), "idempotency-key": planSaveId({ planId: PLAN, expectedRevision: 8, digest: SAVE.digest, withheld: [] }) })],
      [401, "SIGN_IN_ENDED", put(server, ENDED)],
    ];
    for (const [status, code, sent] of refusedFirst) {
      const answer = await sent;
      expect([answer.statusCode, (json(answer) as { readonly code: string }).code]).toEqual([status, code]);
      expect(answer.body).not.toContain("CANARY");
    }
    expect(read.asked).toEqual([]);
    expect(transactions).not.toHaveBeenCalled();
  });

  /** A save as text, of exactly this many bytes. Its client's name is far too long, which is its shape's fault and is said after its size. */
  const sized = (bytes: number): string => {
    const text = (studio: string): string => JSON.stringify({ ...SAVE, client: { ...SAVE.client, studio } });
    return text("s".repeat(bytes - Buffer.byteLength(text(""))));
  };
  const TOO_LARGE = { error: "Request body is too large", code: "FST_ERR_CTP_BODY_TOO_LARGE" };

  it("a body one byte over the general limit is refused in the words of one over the smaller, on both routes, and one at the limit is read", async () => {
    expect(BODY_TOO_LARGE).toEqual({ kind: "refused", status: 413, body: TOO_LARGE });
    const server = await serverWith();
    read.opening = opened("owner");
    const sent = (method: "PUT" | "POST", bytes: number, headers: Record<string, string>, declared = true) => server.inject({
      method, url: method === "PUT" ? `/plans/${PLAN}/document` : "/plans", headers: { ...SAVE_HEADERS, ...headers },
      payload: declared ? sized(bytes) : Readable.from([Buffer.from(sized(bytes))]),
    });
    for (const [method, shape] of [["PUT", 422], ["POST", 400]] as const) {
      const limits = [["with a token", PLAN_BODY_LIMIT_BYTES.general, bearer(OWNER)], ["with none", PLAN_BODY_LIMIT_BYTES.byLink, {}]] as const;
      for (const [who, limit, headers] of limits) {
        const over = await sent(method, limit + 1, headers);
        expect([over.statusCode, json(over), over.headers["cache-control"]], `${method} ${who}, a byte over`).toEqual([413, TOO_LARGE, NO_STORE]);
        expect((await sent(method, limit, headers)).statusCode, `${method} ${who}, at the limit`).toBe(shape);
      }
      // A body whose size is not declared is counted as it comes in, to the same limit and the same words.
      const undeclared = await sent(method, PLAN_BODY_LIMIT_BYTES.general + 1, bearer(OWNER), false);
      expect([undeclared.statusCode, json(undeclared)], `${method}, undeclared`).toEqual([413, TOO_LARGE]);
    }
    expect(read.asked).toEqual([]);
  });

  it("a reader by link who is signed in is held to the smaller limit once the plan has said who they are", async () => {
    const server = await serverWith();
    const wide: PlanSentDocumentV1 = { ...DOCUMENT, room: { pieces: Array.from({ length: 1000 }, (_, n) => ({ ...standing(n + 1), notes: "漢".repeat(500) })), tableSets: [] } };
    const wideSave: PlanSaveRequest = { ...SAVE, document: wide, digest: planDocumentDigest(wide) };
    const wideId = { "idempotency-key": planSaveId({ planId: PLAN, expectedRevision: 7, digest: wideSave.digest, withheld: [] }) };
    read.opening = opened("link", { isPublicPreview: true, ownerId: null });
    const byLink = await put(server, { ...bearer(OWNER), ...wideId }, wideSave);
    expect([byLink.statusCode, json(byLink)]).toEqual([413, TOO_LARGE]);
    read.opening = opened("owner");
    expect((await put(server, { ...bearer(OWNER), ...wideId }, wideSave)).statusCode).toBe(409);
  });

  it("saves draw on an allowance of their own, and so do new plans, so that nobody who only opens plans is refused sooner", async () => {
    const NEW = { id: PLAN, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" };
    const make = (server: FastifyInstance) => server.inject({ method: "POST", url: "/plans", headers: { "content-type": "application/json" }, payload: JSON.stringify(NEW) });
    const counted = async (send: () => Promise<{ readonly statusCode: number }>, times: number): Promise<number[]> => {
      const statuses: number[] = [];
      for (let n = 0; n < times; n += 1) statuses.push((await send()).statusCode);
      return statuses;
    };
    const server = await serverWith({ limited: true });
    read.opening = opened("maker", { isPublicPreview: true, ownerId: null });
    // Sixty a minute and sixty an hour, today's numbers for a public preview. A save that is refused counts.
    expect(await counted(() => put(server, {}), 61)).toEqual([...Array.from({ length: 60 }, () => 409), 429]);
    expect(await counted(() => make(server), 61)).toEqual([...Array.from({ length: 60 }, () => 409), 429]);
    // How long to wait is in the body, where a page on another origin can read it.
    const limited = (seconds: number): unknown => ({ error: "Too many requests", code: "RATE_LIMITED", details: { retryAfterSeconds: seconds } });
    expect(json(await put(server, {}))).toEqual(limited(60));
    expect(json(await make(server))).toEqual(limited(3600));
    // After 124 of them the allowance of the requests that read is whole: five here, whichever of the two they are.
    read.opening = { kind: "not-found" };
    const load = () => server.inject({ method: "GET", url: `/plans/${PLAN}` });
    expect(await counted(load, 4)).toEqual([404, 404, 404, 404]);
    expect(await counted(() => state(server), 2)).toEqual([404, 429]);
    expect([(await load()).statusCode, json(await load())]).toEqual([429, limited(60)]);

    // Given the allowance it shares, making a plan draws on that one and has none of its own.
    let shared = 0;
    const makeLimit: RequestLimiter = () => { shared += 1; return Promise.resolve(); };
    const sharing = await serverWith({ limited: true, makeLimit });
    expect(await counted(() => make(sharing), 7)).toEqual([409, 409, 409, 409, 409, 429, 429]);
    expect(shared).toBe(7);
  });

  it("a body of lists nested as deep as a request can hold is a 400", async () => {
    const server = await serverWith();
    // Written as text: a million lists inside a save's own keys. Two million would be over the general limit before anything read it.
    const deep = (levels: number): string => `{"client":${"[".repeat(levels)}${"]".repeat(levels)}}`;
    const answer = await server.inject({ method: "PUT", url: `/plans/${PLAN}/document`, headers: { ...SAVE_HEADERS, ...bearer(OWNER) }, payload: deep(999_000) });
    expect([answer.statusCode, json(answer)]).toEqual([400, { error: "A save nests no deeper than a plan document", code: "VALIDATION_ERROR" }]);
    // With no token, the deepest body the smaller limit lets in.
    const signedOut = await server.inject({ method: "PUT", url: `/plans/${PLAN}/document`, headers: SAVE_HEADERS, payload: deep(524_000) });
    expect([signedOut.statusCode, (json(signedOut) as { readonly code: string }).code]).toEqual([400, "VALIDATION_ERROR"]);
    expect((await server.inject({ method: "PUT", url: `/plans/${PLAN}/document`, headers: { ...SAVE_HEADERS, ...bearer(OWNER) }, payload: deep(1_000_100) })).statusCode).toBe(413);
    expect(read.asked).toEqual([]);
  });

  it("making a plan is answered that saving is not open, and the shape and the sign-in are judged first", async () => {
    const server = await serverWith();
    const NEW = { id: PLAN, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" };
    const make = (body: unknown, headers: Record<string, string> = {}) =>
      server.inject({ method: "POST", url: "/plans", headers: { "content-type": "application/json", ...headers }, payload: JSON.stringify(body) });
    for (const headers of [{}, bearer(OWNER), { "x-plan-claim-secret": "a-claim-secret-of-enough-length" }]) {
      const answer = await make(NEW, headers);
      expect([answer.statusCode, json(answer), answer.headers["cache-control"]]).toEqual([409, NOT_OPEN, NO_STORE]);
    }
    for (const body of [[NEW], { ...NEW, id: "new" }, { ...NEW, name: NOTE }, { id: PLAN }]) {
      const answer = await make(body, ENDED);
      expect([answer.statusCode, (json(answer) as { readonly code: string }).code]).toEqual([400, "VALIDATION_ERROR"]);
      expect(answer.body).not.toContain("CANARY");
    }
    expect([(await make(NEW, ENDED)).statusCode, (json(await make(NEW, ENDED)) as { readonly code: string }).code]).toEqual([401, "SIGN_IN_ENDED"]);
    expect(transactions).not.toHaveBeenCalled();
  });
});

describe("what the routes make of a saving that is open", () => {
  it("an admitted save is handed over whole, and its answer says whether it was a replay", async () => {
    read.opening = opened("maker", { isPublicPreview: true, ownerId: null });
    for (const replayed of [false, true]) {
      const saved = { revision: 8, currentRevision: replayed ? 9 : 8, digest: SAVE.digest, savedAt: "2026-12-22T09:00:00.000Z", replayed };
      const { saving, handed } = openSavingStub({ kind: "saved", answer: saved });
      const answer = await put(await serverWith({ saving }), { "x-plan-claim-secret": "a-claim-secret-of-enough-length" });
      expect([answer.statusCode, json(answer)]).toEqual([200, { data: saved }]);
      expect(answer.headers["idempotency-replay"]).toBe(String(replayed));
      expect(answer.headers["cache-control"]).toBe(NO_STORE);
      expect(handed).toEqual([{
        kind: "admitted", planId: PLAN, saveId: SAVE_ID, request: SAVE, reader: "maker",
        caller: { user: null, claimSecret: "a-claim-secret-of-enough-length" }, address: "127.0.0.1", bytes: Buffer.byteLength(JSON.stringify(SAVE)),
      }]);
    }
  });

  it("a refusal of the saving is answered as it is, and one for the allowance says how long to wait", async () => {
    read.opening = opened("owner");
    const locked = await put(await serverWith({ saving: openSavingStub(SAVING_REFUSED).saving }), bearer(OWNER));
    expect([locked.statusCode, json(locked), locked.headers["retry-after"]]).toEqual([409, SAVING_REFUSED.body, undefined]);

    const limited = { kind: "refused", status: 429, body: { error: "Too many requests", code: "RATE_LIMITED", details: { retryAfterSeconds: 42 } } } as const;
    const waited = await put(await serverWith({ saving: openSavingStub(limited).saving }), bearer(OWNER));
    expect([waited.statusCode, json(waited), waited.headers["retry-after"]]).toEqual([429, limited.body, "42"]);
  });

  it("a new plan is made by the saving, for the caller and the address, after the limit on making plans", async () => {
    const counted: string[] = [];
    const makeLimit: RequestLimiter = (request: { readonly method: string }) => { counted.push(request.method); return Promise.resolve(); };
    const { saving, handed } = openSavingStub(SAVING_REFUSED);
    const server = await serverWith({ saving, makeLimit });
    const NEW = { id: PLAN, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" };
    const answer = await server.inject({ method: "POST", url: "/plans", headers: { "content-type": "application/json", ...bearer(OWNER) }, payload: JSON.stringify(NEW) });
    expect([answer.statusCode, json(answer)]).toEqual([200, { data: { id: PLAN, code: null, revision: 1, removals: 1, digest: "d".repeat(64), savedAt: "2026-12-22T09:00:00.000Z" } }]);
    expect(handed).toEqual([{ request: NEW, caller: { user: { ...OWNER }, claimSecret: null }, address: "127.0.0.1" }]);
    // The limit counts a request that is then refused for its shape, and no other route.
    await server.inject({ method: "POST", url: "/plans", headers: { "content-type": "application/json" }, payload: "[]" });
    await server.inject({ method: "GET", url: "/plans/new" });
    await put(server, bearer(OWNER));
    expect(counted).toEqual(["POST", "POST"]);
  });
});

describe("where a plan stands", () => {
  it("the state is the plan's revision, removals, review status and access, and nothing of its words", async () => {
    const server = await serverWith();
    read.opening = opened("owner", { revision: 12, removals: 3, notesRemovedAt: 2, reviewStatus: "submitted" });
    const before = Date.now();
    const answer = await state(server, bearer(OWNER));
    expect(answer.statusCode).toBe(200);
    const { data } = PlanStateAnswerSchema.parse(json(answer));
    expect(data).toEqual({
      revision: 12, removals: 3, notesRemovedAt: 2, reviewStatus: "submitted", answeredAt: null, sentAt: null, savedSinceSent: null,
      access: { mode: "view", viewReason: "sent", withheld: [] },
      savedAt: "2026-12-01T10:00:00.000Z", removedAfterHours: null, canClaim: false, guests: null, guestCards: null, serverNow: data.serverNow,
    });
    expect(Date.parse(data.serverNow)).toBeGreaterThanOrEqual(before);
    expect(answer.body).not.toContain("CANARY");
    expect(answer.headers["cache-control"]).toBe(NO_STORE);
    expect(transactions.mock.calls).toEqual([[{ isolationLevel: "repeatable read", accessMode: "read only" }]]);

    // The review holds a planner and not the venue's own admin; a reader by link is told what is withheld.
    read.opening = opened("venue", { reviewStatus: "submitted" });
    expect(PlanStateAnswerSchema.parse(json(await state(server, bearer(ADMIN)))).data.access).toEqual({ mode: "view", viewReason: "saving-not-open", withheld: [] });
    read.opening = opened("link", { isPublicPreview: true, ownerId: null });
    expect(PlanStateAnswerSchema.parse(json(await state(server))).data.access).toEqual({ mode: "view", viewReason: "saving-not-open", withheld: ["notes", "brief"] });
    // With no account to weigh, a review holds whoever reads by link, as it holds a planner.
    read.opening = opened("link", { isPublicPreview: true, ownerId: null, reviewStatus: "submitted" });
    expect(PlanStateAnswerSchema.parse(json(await state(server))).data.access).toEqual({ mode: "view", viewReason: "sent", withheld: ["notes", "brief"] });
    read.opening = opened("owner", { space: { ...record().space, slug: "a-room-studio-does-not-furnish" } });
    expect(PlanStateAnswerSchema.parse(json(await state(server, bearer(OWNER)))).data.access.viewReason).toBe("room-not-furnished");
  });

  it("the state says how long after its last save a plan that is nobody's is removed, and asks that of no other plan", async () => {
    const server = await serverWith();
    const told = async (reader: PlanReader, change: Partial<PlanRecord>) => {
      read.opening = opened(reader, change);
      return PlanStateAnswerSchema.parse(json(await state(server, reader === "link" ? {} : bearer(OWNER)))).data.removedAfterHours;
    };
    for (const hours of [72, null]) {
      read.hours = hours;
      expect(await told("maker", { isPublicPreview: true, ownerId: null })).toBe(hours);
      expect(await told("link", { isPublicPreview: true, ownerId: null })).toBe(hours);
    }
    read.hours = 72;
    expect(await told("owner", {})).toBeNull();
    expect(await told("venue", { ownerId: null })).toBeNull();
    read.hours = null;
  });

  it("the state says whether this browser may put the plan in an account, by the rule of the load, and asks it for whoever reads", async () => {
    const server = await serverWith();
    read.opening = opened("maker", { isPublicPreview: true, ownerId: null });
    read.claimAsked.length = 0;
    for (const claim of [true, false]) {
      read.claim = claim;
      const answer = await state(server, { "x-plan-claim-secret": "a secret of this browser's" });
      expect(PlanStateAnswerSchema.parse(json(answer)).data.canClaim).toBe(claim);
    }
    expect(read.claimAsked).toEqual([[PLAN, "maker", "a secret of this browser's"], [PLAN, "maker", "a secret of this browser's"]]);
    read.claim = false;
  });

  it("the state says when a plan in review was sent and whether it was saved since, and that a plan kept as a document was saved when its document was", async () => {
    const server = await serverWith();
    const submittedAt = new Date("2026-12-24T09:30:00.123Z");
    const documentSavedAt = new Date("2026-12-23T18:05:07.008Z");
    const told = async (reader: PlanReader, change: Partial<PlanRecord>) => {
      read.opening = opened(reader, { submittedAt, documentSavedAt, ...change });
      const { sentAt, savedSinceSent, savedAt } = PlanStateAnswerSchema.parse(json(await state(server, reader === "link" ? {} : bearer(OWNER)))).data;
      return { sentAt, savedSinceSent, savedAt };
    };
    const saved = { savedSinceSent: null, savedAt: "2026-12-23T18:05:07.008Z" };
    // With no record of the send it says when, and not whether the plan is still what went.
    expect(await told("owner", { planFormat: 2, reviewStatus: "submitted" })).toEqual({ sentAt: "2026-12-24T09:30:00.123Z", ...saved });
    for (const [revision, savedSinceSent] of [[7, false], [6, true]] as const) {
      read.send = { revision, version: 1 };
      expect(await told("owner", { planFormat: 2, reviewStatus: "submitted", revision: 7 })).toEqual({ ...saved, sentAt: "2026-12-24T09:30:00.123Z", savedSinceSent });
    }
    // Taken back it is not with the venue, though its row still holds the time. Whoever reads by link is not told.
    expect(await told("owner", { planFormat: 2, reviewStatus: "withdrawn" })).toEqual({ sentAt: null, ...saved });
    expect(await told("link", { planFormat: 2, reviewStatus: "submitted", isPublicPreview: true, ownerId: null })).toEqual({ sentAt: null, ...saved });
    read.send = undefined;
    expect(await told("owner", { reviewStatus: "under_review", documentSavedAt: null }))
      .toEqual({ sentAt: "2026-12-24T09:30:00.123Z", savedSinceSent: null, savedAt: "2026-12-01T10:00:00.000Z" });
  });

  it("the state says when the venue answered, for a plan it sent back or turned down, and to nobody who holds only its link", async () => {
    const server = await serverWith();
    read.answer = { at: new Date("2026-12-24T11:45:00.123Z") };
    const told = async (reviewStatus: PlanRecord["reviewStatus"], reader: PlanReader = "owner"): Promise<string | null> => {
      read.opening = opened(reader, { planFormat: 2, reviewStatus, ...(reader === "link" ? { isPublicPreview: true, ownerId: null } : {}) });
      return PlanStateAnswerSchema.parse(json(await state(server, reader === "link" ? {} : bearer(OWNER)))).data.answeredAt;
    };
    for (const status of ["changes_requested", "rejected"] as const) {
      expect(await told(status), status).toBe("2026-12-24T11:45:00.123Z");
      expect(await told(status, "link"), status).toBeNull();
    }
    for (const status of ["draft", "submitted", "under_review", "approved", "withdrawn", "archived"] as const) expect(await told(status), status).toBeNull();
    // A plan that stands so with nobody's record of how: no time is made up.
    read.answer = undefined;
    expect(await told("rejected")).toBeNull();
  });

  it("a plan may be changed exactly when a save of it would be accepted", async () => {
    const OPEN: PlanSwitches = { ...SWITCHES_CLOSED, saveRoute: "open" };
    const server = await serverWith({ saving: openSavingStub(SAVING_REFUSED, OPEN).saving });
    const accessOf = async (change: Partial<PlanRecord>, reader: PlanReader = "owner", user = OWNER) => {
      read.opening = opened(reader, change);
      return PlanStateAnswerSchema.parse(json(await state(server, bearer(user)))).data.access;
    };
    // A document plan with the save route open, and nothing holding it.
    expect(await accessOf({ planFormat: 2 })).toEqual({ mode: "edit", viewReason: null, withheld: [] });
    expect(await accessOf({ planFormat: 2, reviewStatus: "approved" })).toEqual({ mode: "view", viewReason: "approved", withheld: [] });
    expect(await accessOf({ planFormat: 2, reviewStatus: "approved" }, "venue", ADMIN)).toEqual({ mode: "edit", viewReason: null, withheld: [] });
    expect(await accessOf({ planFormat: 2, reviewStatus: "approved" }, "link")).toEqual({ mode: "view", viewReason: "approved", withheld: ["notes", "brief"] });
    // A row plan while adoption is closed: no row is read to say so.
    expect(await accessOf({ planFormat: 1 })).toEqual({ mode: "view", viewReason: "saving-not-open", withheld: [] });
  });

  it("a code is not a plan's id here, a query is not answered, and whoever may not open the plan is told what the read tells", async () => {
    const server = await serverWith();
    read.opening = opened("owner");
    for (const [planId, query] of [["abc234", ""], ["new", ""], ["not-an-id", ""], [PLAN, "?view=approved"], [PLAN, "?snapshot=3"], [PLAN, "?x"]] as const) {
      const answer = await state(server, bearer(OWNER), planId, query);
      expect([answer.statusCode, (json(answer) as { readonly code: string }).code], `${planId}${query}`).toEqual([400, "VALIDATION_ERROR"]);
      expect(answer.headers["cache-control"]).toBe(NO_STORE);
    }
    expect(read.asked).toEqual([]);
    // An id in capitals is the same plan.
    expect((await state(server, bearer(OWNER), PLAN.toUpperCase())).statusCode).toBe(200);
    expect(read.asked).toEqual([{ ref: { id: PLAN }, caller: { user: { ...OWNER }, claimSecret: null } }]);

    const ended = await state(server, ENDED);
    expect([ended.statusCode, (json(ended) as { readonly code: string }).code, ended.headers["cache-control"]]).toEqual([401, "SIGN_IN_ENDED", NO_STORE]);
    read.opening = { kind: "not-found" };
    expect([(await state(server)).statusCode, json(await state(server))]).toEqual([404, { error: "This plan was not found. If it is saved to an account, sign in to open it.", code: "PLAN_NOT_FOUND" }]);
    expect(json(await state(server, bearer(OWNER)))).toEqual({ error: "This plan was not found.", code: "PLAN_NOT_FOUND" });
    read.opening = { kind: "not-yours" };
    const notYours = await state(server, { ...bearer(OWNER), "x-plan-claim-secret": "a-claim-secret-of-enough-length" });
    expect([notYours.statusCode, json(notYours), notYours.headers["cache-control"]]).toEqual([403, { error: "This plan is not open to your account.", code: "PLAN_NOT_YOURS" }, NO_STORE]);
    expect((read.asked.at(-1) as { readonly caller: PlanCaller }).caller.claimSecret).toBe("a-claim-secret-of-enough-length");
  });
});

describe("what these files can store", () => {
  it("nothing: none of them writes a row or brings in what does, so a save is stored only by the saving the server hands in", () => {
    const source = (file: string): string => readFileSync(resolve("src", file), "utf8");
    for (const file of ["routes/plans.ts", "routes/plan-save-routes.ts", "services/plan-save-admit.ts", "services/plan-access.ts", "services/plan-load.ts"]) {
      const text = source(file);
      expect(text, file).not.toMatch(/\.(insert|update|delete)\(/u);
      expect(text, file).not.toMatch(/planDocumentSaves|plan_document_saves|(?:from|import\() ?"[^"]*plan-document-(?:write|make)/u);
      expect(text, file).not.toMatch(/\bINSERT\b|\bUPDATE\b|\bDELETE\b/u);
    }
  });

  it("the closed saving refuses every save and every new plan, and reads both switches as closed", async () => {
    const log = Fastify().log;
    expect(await closedSaving.open(log)).toBe(false);
    expect(await closedSaving.switches({} as never)).toBe(SWITCHES_CLOSED);
    expect(await closedSaving.make({ id: PLAN, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" }, { user: null, claimSecret: null }, "127.0.0.1", log))
      .toEqual({ kind: "refused", status: 409, body: NOT_OPEN });
    const admitted = { kind: "admitted", planId: PLAN, saveId: SAVE_ID, request: SAVE, caller: { user: OWNER, claimSecret: null }, reader: "owner", address: "127.0.0.1", bytes: 1 } as const;
    expect(await closedSaving.save(admitted, log)).toEqual({ kind: "refused", status: 409, body: NOT_OPEN });
  });
});
