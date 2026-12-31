import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { PLAN_BODY_LIMIT_BYTES, PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_SCHEMA, planDocumentDigest, type PlanReader } from "@omnitwin/types";
import type { PlanSaveRequest, PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { planSaveId } from "@omnitwin/types/plan-save-id";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { subscribe } from "../observability/event-bus.js";
import { EscalationScheduler } from "../services/escalation-scheduler.js";
import { GuestSaveBudget } from "../services/guest-save-budget.js";
import {
  PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_CHAIR, PLAN_KIND_NAMES, PLAN_MEETINGS_OPEN, PLAN_TABLE,
  disposablePlatformDatabase, plantPlansAndReaders, serverOn, watchedPlanRoutes,
  type PlanAsker, type PlanKindName, type PlansAndReaders,
} from "./helpers/plan-readers.js";

// ---------------------------------------------------------------------------
// Saving a plan document while saving is closed: PUT /plans/:id/document,
// POST /plans and GET /plans/new (T-926).
//
// These routes are reachable before anything may be saved through them, so
// this holds two things, through the whole app on the migrated database: that
// they store, charge and announce nothing, and that nobody learns more of a
// plan from them than the load tells them.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Closed saving tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const NOON = Date.UTC(2026, 11, 21, 12, 0, 0);
const MINUTE_MS = 60_000;
const NO_STORE = "private, no-store";
const ENDED = { authorization: "Bearer not.a.token" };
const NOT_OPEN = { error: "Saving this plan is not open yet. Your changes stay on this device.", code: "SAVING_NOT_OPEN" };
const SIGN_IN_ENDED = { error: "Your sign-in has ended. Sign in again, or open this without signing in.", code: "SIGN_IN_ENDED" };
const TOO_LARGE = { error: "Request body is too large", code: "FST_ERR_CTP_BODY_TOO_LARGE" };

/** The words of the document that is sent: none of them is in a plan of the database, an answer or a log line. */
const WORDS = {
  label: "CANARYSENTLABEL Top table", note: "CANARYSENTNOTE nut allergy, seat by the door", centrepiece: "CANARYSENTCENTREPIECE winter greens",
} as const;

const at = (n: number, assetDefinitionId = PLAN_CHAIR) => ({
  id: `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`, assetDefinitionId,
  positionX: n / 3, positionY: 0, positionZ: -2.25, rotationX: 0, rotationY: 1.5707963267948966, rotationZ: 0, scale: 1,
});
const DOCUMENT: PlanSentDocumentV1 = {
  schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME,
  room: {
    pieces: [
      { ...at(1, PLAN_TABLE), clothed: true, tableSetting: "service-5", centerpiece: WORDS.centrepiece, label: WORDS.label, notes: WORDS.note, groupId: "grp-1" },
      { ...at(2), groupId: "grp-1" }, { ...at(3), stacked: [{ ...at(4), notes: WORDS.note }] },
    ],
    tableSets: [{ groupId: "grp-1", ids: [at(1).id, at(2).id] }],
  },
  rigidGroups: null, counts: { plannedGuests: 48 }, brief: null,
};

interface Save { readonly headers: Record<string, string>; readonly body: PlanSaveRequest }
/** A save of a document, whole and in order: its digest is the document's and its id is this save's. */
function saveOf(planId: string, document: PlanSentDocumentV1 = DOCUMENT): Save {
  const body: PlanSaveRequest = {
    expectedRevision: 7, baseDigest: "b".repeat(64), previousSaveIds: [], withheld: [], removals: 1,
    digest: planDocumentDigest(document), document, client: { bridge: "bridge 1.0.0", studio: "studio 2026.12" },
  };
  return {
    headers: { "content-type": "application/json", "idempotency-key": planSaveId({ planId, expectedRevision: body.expectedRevision, digest: body.digest, withheld: body.withheld }) },
    body,
  };
}

/** The five readers, each at a plan it may open. */
const READERS: readonly (readonly [PlanReader, PlanAsker, PlanKindName])[] = [
  ["venue", PLAN_ASKERS["the venue's staff"], "a claimed plan"],
  ["platform", PLAN_ASKERS["a platform administrator"], "a claimed plan"],
  ["owner", PLAN_ASKERS["the owner"], "a claimed plan"],
  ["maker", PLAN_ASKERS["its maker"], "a public preview"],
  ["link", PLAN_ASKERS["a link"], "a public preview"],
];

describe.skipIf(target === undefined)("saving a plan document while saving is closed, on the migrated database", () => {
  let pool: Pool;
  let server: FastifyInstance;
  let them: PlansAndReaders;
  let clock = NOON;
  const lines: string[] = [];
  /** The app's own sweep of overdue requests has its own cases. It stands still here: another suite may have left some
   *  in this database, and what the sweep then logs is not what a save logs. */
  const sweep = vi.spyOn(EscalationScheduler.prototype, "start").mockImplementation(() => undefined);
  /** Every charge to a guest's allowance, and every change announced, by the whole app. */
  const charged = vi.spyOn(GuestSaveBudget.prototype, "charge");
  const announced: unknown[] = [];
  let unsubscribe: () => void = () => undefined;

  /** A minute on: every limiter's window is over. */
  function nextMinute(): void {
    clock += MINUTE_MS + 1_000;
    vi.setSystemTime(clock);
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    pool = new Pool({ connectionString: target, application_name: `plan_closed_${randomUUID()}`, max: 4 });
    them = await plantPlansAndReaders(pool, drizzle(pool, { schema }), new Date(NOON - 3 * MINUTE_MS));
    server = await serverOn(target, (line) => { lines.push(line); });
    unsubscribe = subscribe("layout.changed", { name: "closed saving tests", handle: (payload) => { announced.push(payload); } });
  }, 180_000);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    nextMinute();
    charged.mockClear();
    announced.length = 0;
  });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(async () => {
    vi.useRealTimers();
    unsubscribe();
    charged.mockRestore();
    sweep.mockRestore();
    await server?.close();
    await them?.giveBack();
    await pool?.end();
  });

  type Answered = Awaited<ReturnType<FastifyInstance["inject"]>>;
  const seen = (answer: Answered) => ({ status: answer.statusCode, body: answer.json<unknown>(), cacheControl: answer.headers["cache-control"] });
  const put = (on: FastifyInstance, planId: string, save: Save, headers: Record<string, string> = {}, body: unknown = save.body): Promise<Answered> =>
    on.inject({ method: "PUT", url: `/plans/${planId}/document`, headers: { ...save.headers, ...headers }, payload: typeof body === "string" ? body : JSON.stringify(body) });
  const make = (body: unknown, headers: Record<string, string> = {}): Promise<Answered> =>
    server.inject({ method: "POST", url: "/plans", headers: { "content-type": "application/json", ...headers }, payload: JSON.stringify(body) });
  const load = (planId: string, headers: Record<string, string> = {}): Promise<Answered> => server.inject({ method: "GET", url: `/plans/${planId}`, headers });
  const newPlan = (id: string) => ({ id, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" });

  /** Everything the database holds of every plan of this suite's venues, and how many plans there are. */
  async function asItIs(): Promise<unknown> {
    const { rows } = await pool.query(
      `SELECT to_jsonb(c) AS plan,
         (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM placed_objects p WHERE p.configuration_id = c.id) AS pieces,
         (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM configuration_layout_revisions r WHERE r.configuration_id = c.id) AS history,
         (SELECT jsonb_agg(to_jsonb(d)) FROM plan_documents d WHERE d.configuration_id = c.id) AS document,
         (SELECT jsonb_agg(to_jsonb(s)) FROM plan_document_saves s WHERE s.configuration_id = c.id) AS saves,
         (SELECT jsonb_agg(to_jsonb(k)) FROM configuration_claim_secrets k WHERE k.configuration_id = c.id) AS secrets
       FROM configurations c WHERE c.venue_id = ANY($1::uuid[]) ORDER BY c.id`,
      [[them.venueId, them.otherVenueId]],
    );
    return rows;
  }

  it("a valid save from each of the five readers is answered that saving is not open", async () => {
    for (const [reader, asker, name] of READERS) {
      const plan = them.plan(name);
      const headers = them.headersFor(asker, plan);
      expect((await load(plan.id, headers)).json<{ data: { access: { as: string } } }>().data.access.as).toBe(reader);
      const answer = await put(server, plan.id, saveOf(plan.id), headers);
      expect(seen(answer), reader).toEqual({ status: 409, body: NOT_OPEN, cacheControl: NO_STORE });
      expect(answer.headers["idempotency-replay"], reader).toBeUndefined();
    }
  });

  it("nothing is written, charged or announced by it", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const before = await asItIs();
    lines.length = 0;
    for (const [reader, asker, name] of READERS) {
      const plan = them.plan(name);
      const headers = them.headersFor(asker, plan);
      expect((await put(server, plan.id, saveOf(plan.id), headers)).statusCode, reader).toBe(409);
      expect((await make(newPlan(randomUUID()), headers)).statusCode, reader).toBe(409);
      expect((await server.inject({ method: "GET", url: `/plans/${plan.id}/state`, headers })).statusCode, reader).toBe(200);
    }
    expect(await asItIs()).toEqual(before);
    expect(charged).not.toHaveBeenCalled();
    expect(announced).toEqual([]);
    expect(sweep).toHaveBeenCalledOnce();
    expect(lines.filter((line) => /layout\.changed|plan\.saved/u.test(line) || (JSON.parse(line) as { level: number }).level > 30)).toEqual([]);

    // That the comparison, the charge and the announcement would each be seen: today's save of a public preview does all three.
    const preview = them.plan("a public preview, sent");
    await pool.query("UPDATE configurations SET review_status = 'draft' WHERE id = $1", [preview.id]);
    const beforeTodays = await asItIs();
    const todays = await server.inject({
      method: "POST", url: `/public/configurations/${preview.id}/objects/batch`, headers: them.headersFor({ secret: "its own" }, preview), payload: { expectedRevision: 7, notesIncluded: true, objects: [] },
    });
    expect(todays.statusCode, todays.body.slice(0, 300)).toBe(200);
    expect(await asItIs()).not.toEqual(beforeTodays);
    expect(charged).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => { expect(announced).toHaveLength(1); });
    await pool.query("UPDATE configurations SET review_status = 'submitted' WHERE id = $1", [preview.id]);

    // And by what is sent to the database: the plan read once, in a transaction that can write nothing.
    const watched = await watchedPlanRoutes(target, "plan_closed_statements");
    try {
      for (const [reader, asker, name] of READERS) {
        watched.statements.length = 0;
        const plan = them.plan(name);
        expect((await put(watched.alone, plan.id, saveOf(plan.id), them.headersFor(asker, plan))).statusCode, reader).toBe(409);
        expect(watched.statements[0], reader).toMatch(/^begin\b.*\bread only$/iu);
        expect(watched.statements.at(-1), reader).toBe("commit");
        expect(watched.statements.slice(1, -1).filter((statement) => !/^\s*select\b/iu.test(statement)), reader).toEqual([]);
      }
    } finally {
      await watched.close();
    }
  });

  it("a bad shape is answered first, by path and never by value", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const { id } = them.plan("a claimed plan");
    const save = saveOf(id);
    const piece = { ...at(9), label: WORDS.label, favouriteSeat: WORDS.note };
    const wrong: readonly (readonly [string, unknown, number, unknown])[] = [
      ["a list", [save.body], 400, { error: "A save is a JSON object", code: "VALIDATION_ERROR" }],
      ["a label that is not words", { ...save.body, document: { ...DOCUMENT, room: { ...DOCUMENT.room, pieces: [at(1), { ...at(2), label: [WORDS.label] }] } } }, 422, {
        error: "This plan document cannot be saved as it is", code: "PLAN_DOCUMENT_INVALID", details: { issues: [{ path: ["document", "room", "pieces", 1, "label"], rule: "invalid_type" }] },
      }],
      // A key is part of the path, so it is told; what stood under it is not.
      ["a key nobody named", { ...save.body, document: { ...DOCUMENT, room: { ...DOCUMENT.room, pieces: [piece] } } }, 422, {
        error: "This plan document cannot be saved as it is", code: "PLAN_DOCUMENT_INVALID", details: { issues: [{ path: ["document", "room", "pieces", 0, "favouriteSeat"], rule: "unknown_key" }] },
      }],
      ["a guest list", { ...save.body, guests: [WORDS.note] }, 422, {
        error: "This plan document cannot be saved as it is", code: "FIELD_HELD", details: { issues: [{ path: ["guests"], rule: "field_held" }] },
      }],
    ];
    const watched = await watchedPlanRoutes(target, "plan_closed_shape");
    try {
      // Before the sign-in and before the plan: one that has ended, somebody it is not open to, and a plan that is not there.
      const asked: readonly (readonly [string, Record<string, string>])[] = [[id, ENDED], [id, them.headersFor(PLAN_ASKERS["somebody signed in"])], [randomUUID(), {}]];
      for (const [what, body, status, answered] of wrong) {
        for (const [planId, headers] of asked) {
          const answer = await put(watched.alone, planId, save, headers, body);
          expect(seen(answer), what).toEqual({ status, body: answered, cacheControl: NO_STORE });
          expect(answer.body, what).not.toContain("CANARY");
        }
      }
      expect(watched.statements).toEqual([]);
    } finally {
      await watched.close();
    }
  });

  it("a document changed on the way is a digest mismatch", async () => {
    const { id } = them.plan("a claimed plan");
    const save = saveOf(id);
    const mismatch = (error: string) => ({ status: 400, body: { error, code: "DIGEST_MISMATCH" }, cacheControl: NO_STORE });
    const owner = them.headersFor(PLAN_ASKERS["the owner"]);
    const [first, ...rest] = DOCUMENT.room.pieces;
    if (first === undefined) throw new Error("no piece");
    const changed: readonly PlanSentDocumentV1[] = [
      { ...DOCUMENT, room: { ...DOCUMENT.room, pieces: [{ ...first, positionX: first.positionX + Number.EPSILON }, ...rest] } },
      { ...DOCUMENT, room: { ...DOCUMENT.room, pieces: [{ ...first, notes: `${WORDS.note}.` }, ...rest] } },
      { ...DOCUMENT, room: { ...DOCUMENT.room, pieces: rest } },
    ];
    for (const document of changed) {
      for (const headers of [owner, ENDED]) {
        expect(seen(await put(server, id, save, headers, { ...save.body, document }))).toEqual(mismatch("The digest is not that of the document received"));
      }
    }
    // And a save under the id of another: of another plan, or of this one from another revision.
    const others = [saveOf(randomUUID()).headers, { "idempotency-key": planSaveId({ planId: id, expectedRevision: 8, digest: save.body.digest, withheld: [] }) }];
    for (const headers of others) expect(seen(await put(server, id, save, { ...headers, ...owner }))).toEqual(mismatch("The save's id is not that of the save received"));
  });

  it("who may not open the plan gets the load's own refusal first", async () => {
    let opened = 0;
    for (const name of PLAN_KIND_NAMES) {
      nextMinute();
      const plan = them.plan(name);
      for (const asker of PLAN_ASKER_NAMES) {
        const headers = them.headersFor(PLAN_ASKERS[asker], plan);
        const opening = await load(plan.id, headers);
        const answer = seen(await put(server, plan.id, saveOf(plan.id), headers));
        // Exactly those the load opens the plan for are told that saving is not open. Every other is told what the load tells them.
        if (opening.statusCode === 200) opened += 1;
        expect(answer, `${asker} at ${name}`).toEqual(opening.statusCode === 200 ? { status: 409, body: NOT_OPEN, cacheControl: NO_STORE } : seen(opening));
      }
    }
    expect(opened).toBe(PLAN_MEETINGS_OPEN);

    // A plan in another venue's room opens for nobody. Here too it is the server's failure for whoever might have opened it, and nothing more for anybody else.
    nextMinute();
    const roomId = randomUUID();
    await pool.query("INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, $2, 'TEST ONLY room', $3, 21.14, 10.59, 6.70, '[]'::jsonb)", [roomId, them.otherVenueId, `odd-${roomId}`]);
    const odd = await them.insertPlan({ ownerId: them.readers.owner.id, spaceId: roomId });
    const statuses = new Set<number>();
    for (const asker of PLAN_ASKER_NAMES) {
      const headers = them.headersFor(PLAN_ASKERS[asker], odd);
      const opening = seen(await load(odd.id, headers));
      statuses.add(opening.status);
      expect(seen(await put(server, odd.id, saveOf(odd.id), headers)), asker).toEqual(opening);
    }
    expect([...statuses].sort()).toEqual([403, 404, 500]);
  }, 60_000);

  it("with no token the smaller limit applies at once", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const plan = them.plan("a public preview");
    const watched = await watchedPlanRoutes(target, "plan_closed_sizes");
    const padded = (bytes: number): string => `{"client":"${"x".repeat(bytes - 13)}"}`;
    expect(Buffer.byteLength(padded(1000))).toBe(1000);
    try {
      // One byte over, before the body's shape is judged; at the limit it is the shape that is wrong.
      for (const asker of [PLAN_ASKERS["a link"], PLAN_ASKERS["its maker"]]) {
        const headers = them.headersFor(asker, plan);
        expect(seen(await put(watched.alone, plan.id, saveOf(plan.id), headers, padded(PLAN_BODY_LIMIT_BYTES.byLink + 1)))).toEqual({ status: 413, body: TOO_LARGE, cacheControl: NO_STORE });
        expect((await put(watched.alone, plan.id, saveOf(plan.id), headers, padded(PLAN_BODY_LIMIT_BYTES.byLink))).statusCode).toBe(422);
      }
      expect(watched.statements).toEqual([]);
    } finally {
      await watched.close();
    }
    // A save in order of more than the smaller limit: the venue may send it, and the browser that made the plan may not, signed in or not.
    const wide = saveOf(plan.id, { ...DOCUMENT, room: { pieces: Array.from({ length: 1000 }, (_, n) => ({ ...at(n + 1), notes: "漢".repeat(500) })), tableSets: [] } });
    const statusFor = async (asker: PlanAsker): Promise<number> => (await put(server, plan.id, wide, them.headersFor(asker, plan))).statusCode;
    expect(await statusFor(PLAN_ASKERS["the venue's staff"])).toBe(409);
    expect(await statusFor(PLAN_ASKERS["its maker"])).toBe(413);
    expect(await statusFor(PLAN_ASKERS["its maker, signed in"])).toBe(413);
    expect(await statusFor(PLAN_ASKERS["somebody signed in"])).toBe(413);
  }, 30_000);

  it("a body a byte over the general limit is refused in the words of one over the smaller, on both routes of the whole app", async () => {
    const owner = them.headersFor(PLAN_ASKERS["the owner"]);
    const { id } = them.plan("a claimed plan");
    const padded = (bytes: number): string => `{"client":"${"x".repeat(bytes - 13)}"}`;
    for (const [method, url] of [["PUT", `/plans/${id}/document`], ["POST", "/plans"]] as const) {
      const sent = (bytes: number) => server.inject({ method, url, headers: { ...saveOf(id).headers, ...owner }, payload: padded(bytes) });
      expect(seen(await sent(PLAN_BODY_LIMIT_BYTES.general + 1)), method).toEqual({ status: 413, body: TOO_LARGE, cacheControl: NO_STORE });
      expect((await sent(PLAN_BODY_LIMIT_BYTES.general)).statusCode, method).toBe(method === "PUT" ? 422 : 400);
    }
  });

  it("a body of lists nested two million deep is a 400", async () => {
    // Two million characters are as many as a request may hold: 999,000 lists, each opened and closed. A check that called itself for
    // each level would end the process.
    const { id } = them.plan("a claimed plan");
    const deep = (levels: number): string => `{"client":${"[".repeat(levels)}${"]".repeat(levels)}}`;
    const answer = await put(server, id, saveOf(id), them.headersFor(PLAN_ASKERS["the owner"]), deep(999_000));
    expect(seen(answer)).toEqual({ status: 400, body: { error: "A save nests no deeper than a plan document", code: "VALIDATION_ERROR" }, cacheControl: NO_STORE });
    expect((await put(server, id, saveOf(id), {}, deep(2_000_000))).statusCode).toBe(413);
    // The server still answers.
    expect((await load(id, them.headersFor(PLAN_ASKERS["the owner"]))).statusCode).toBe(200);
  }, 30_000);

  it("making a plan is answered that saving is not open, and nothing is made", async () => {
    const before = await asItIs();
    const ids: string[] = [];
    for (const asker of PLAN_ASKER_NAMES) {
      const id = randomUUID();
      ids.push(id);
      const answer = await make(newPlan(id), them.headersFor(PLAN_ASKERS[asker], them.plan("a public preview")));
      expect(seen(answer), asker).toEqual({ status: 409, body: NOT_OPEN, cacheControl: NO_STORE });
    }
    // Nor is one named for a plan that is there told so.
    expect(seen(await make(newPlan(them.plan("a claimed plan").id)))).toEqual({ status: 409, body: NOT_OPEN, cacheControl: NO_STORE });
    for (const body of [[], { ...newPlan(randomUUID()), name: WORDS.note }, { ...newPlan("new") }]) expect((await make(body)).statusCode).toBe(400);
    expect(await asItIs()).toEqual(before);
    expect((await pool.query("SELECT count(*)::int AS made FROM configurations WHERE id = ANY($1::uuid[])", [ids])).rows).toEqual([{ made: 0 }]);
  });

  it("the question whether a plan can be made is answered no, and is never read as a plan called new", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const watched = await watchedPlanRoutes(target, "plan_closed_new");
    try {
      for (const headers of [{}, them.headersFor(PLAN_ASKERS["the owner"]), ENDED]) {
        for (const on of [server, watched.alone]) {
          expect(seen(await on.inject({ method: "GET", url: "/plans/new", headers }))).toEqual({ status: 200, body: { data: { open: false } }, cacheControl: NO_STORE });
        }
      }
      expect(watched.statements).toEqual([]);
    } finally {
      await watched.close();
    }
    // Thirty-one times in a minute from one address: a plan's code would be refused at the thirty-first.
    const statuses = new Set<number>();
    for (let n = 0; n < 31; n += 1) statuses.add((await server.inject({ method: "GET", url: "/plans/new" })).statusCode);
    expect([...statuses]).toEqual([200]);
  });

  it("no log line holds a word of the document", async () => {
    const preview = them.plan("a public preview");
    lines.length = 0;
    for (const [, asker, name] of READERS) {
      const plan = them.plan(name);
      const headers = them.headersFor(asker, plan);
      const save = saveOf(plan.id);
      expect((await put(server, plan.id, save, headers)).statusCode).toBe(409);
      expect((await put(server, plan.id, save, headers, { ...save.body, digest: "0".repeat(64) })).statusCode).toBe(400);
      expect((await put(server, plan.id, save, headers, { ...save.body, guests: [WORDS.note] })).statusCode).toBe(422);
      expect((await put(server, plan.id, save, headers, { ...save.body, document: { ...DOCUMENT, [WORDS.note]: WORDS.label } })).statusCode).toBe(422);
      expect((await put(server, plan.id, save, headers, `{"document": "${WORDS.note}" ${WORDS.label}`)).statusCode).toBe(400);
      expect((await make({ ...newPlan(plan.id), venueSlug: WORDS.label }, headers)).statusCode).toBe(400);
    }
    expect(lines.length).toBeGreaterThan(0);
    const written = lines.join("");
    expect(written).not.toContain("CANARY");
    // Nor is what opens a public preview: its id, its code and the secret of the browser that made it.
    for (const word of [preview.id, preview.code, preview.secret]) expect(written.includes(word)).toBe(false);
  });

  it("a token that is sent and not valid is answered 401 `SIGN_IN_ENDED`, and nothing is stored, charged or announced", async () => {
    const before = await asItIs();
    for (const name of ["a public preview", "a claimed plan", "a deleted claimed plan"] as const) {
      const plan = them.plan(name);
      for (const authorization of ["Bearer not.a.token", "Bearer ", "Basic dXNlcjpwYXNz", ""]) {
        // With the plan's own secret beside it: a token that does not stand is never read as no token.
        const headers = { authorization, "x-plan-claim-secret": plan.secret };
        const answers = [
          await put(server, plan.id, saveOf(plan.id), headers), await make(newPlan(randomUUID()), headers),
          await server.inject({ method: "GET", url: `/plans/${plan.id}/state`, headers }),
        ];
        for (const answer of answers) expect(seen(answer), `${name}, ${authorization}`).toEqual({ status: 401, body: SIGN_IN_ENDED, cacheControl: NO_STORE });
      }
    }
    expect(await asItIs()).toEqual(before);
    expect(charged).not.toHaveBeenCalled();
    expect(announced).toEqual([]);
  });

  it("the request log of a save and of a state read holds `:token` where the plan's id stood", async () => {
    for (const name of ["a public preview", "a claimed plan"] as const) {
      const plan = them.plan(name);
      const headers = them.headersFor(PLAN_ASKERS["the venue's staff"]);
      lines.length = 0;
      expect((await put(server, plan.id, saveOf(plan.id), headers)).statusCode).toBe(409);
      expect((await server.inject({ method: "GET", url: `/plans/${plan.id}/state`, headers })).statusCode).toBe(200);
      const written = lines.join("");
      expect(written).toContain("/plans/:token/document");
      expect(written).toContain("/plans/:token/state");
      expect(written.includes(plan.id), name).toBe(false);
    }
  });

  it("a cross-origin preflight for a save allows `Idempotency-Key` and the claim secret's header, and the answer exposes `Idempotency-Replay`", async () => {
    const plan = them.plan("a public preview");
    const origin = "http://localhost:5173";
    const preflight = await server.inject({
      method: "OPTIONS", url: `/plans/${plan.id}/document`,
      headers: { origin, "access-control-request-method": "PUT", "access-control-request-headers": "authorization,content-type,idempotency-key,x-plan-claim-secret" },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe(origin);
    const listed = (value: unknown): string[] => String(value).split(",").map((one) => one.trim().toLowerCase());
    expect(listed(preflight.headers["access-control-allow-methods"])).toContain("put");
    expect(listed(preflight.headers["access-control-allow-headers"])).toEqual(expect.arrayContaining(["authorization", "content-type", "idempotency-key", "x-plan-claim-secret"]));
    const answer = await put(server, plan.id, saveOf(plan.id), { origin });
    expect(answer.statusCode).toBe(409);
    expect(answer.headers["access-control-allow-origin"]).toBe(origin);
    expect(listed(answer.headers["access-control-expose-headers"])).toContain("idempotency-replay");
  });

  it("saves and new plans each have an allowance of their own, and nobody who only opens plans is refused sooner than before", async () => {
    const plan = them.plan("a public preview");
    const from = "203.0.113.77";
    const save = saveOf(plan.id);
    const send = {
      save: () => server.inject({ method: "PUT", url: `/plans/${plan.id}/document`, headers: save.headers, payload: JSON.stringify(save.body), remoteAddress: from }),
      make: () => server.inject({ method: "POST", url: "/plans", headers: { "content-type": "application/json" }, payload: JSON.stringify(newPlan(randomUUID())), remoteAddress: from }),
      load: () => server.inject({ method: "GET", url: `/plans/${plan.id}`, remoteAddress: from }),
    };
    const limited = (seconds: number) => ({ status: 429, body: { error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { retryAfterSeconds: seconds } }, cacheControl: NO_STORE });
    const allowed = async (one: () => Promise<Answered>, times: number): Promise<number[]> => {
      const statuses = new Set<number>();
      for (let n = 0; n < times; n += 1) statuses.add((await one()).statusCode);
      return [...statuses];
    };
    // Sixty saves a minute and sixty new plans an hour. The next says in its body how long to wait.
    expect(await allowed(send.save, 60)).toEqual([409]);
    expect(seen(await send.save())).toEqual(limited(60));
    expect(await allowed(send.make, 60)).toEqual([409]);
    expect(seen(await send.make())).toEqual(limited(3600));
    // After all of them the same address still opens a hundred plans in the minute, as before, and is refused the next.
    expect(await allowed(send.load, 100)).toEqual([200]);
    expect(seen(await send.load())).toEqual(limited(60));
    nextMinute();
    expect([(await send.save()).statusCode, (await send.make()).statusCode, (await send.load()).statusCode]).toEqual([409, 429, 200]);
  }, 60_000);
});
