import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { PlanLoadResponseSchema, planDocumentDigest, readPlanLoadResponse, type PlanEnvelopeV1 } from "@omnitwin/types";
import { PlanStateAnswerSchema, type PlanStateAnswer } from "@omnitwin/types/plan-save";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { SWITCHES_CLOSED, type PlanSwitches } from "../services/plan-access.js";
import type { PlanSaving } from "../services/plan-save-admit.js";
import { plantDocumentPlan, withDocumentPlans } from "./helpers/document-plan.js";
import {
  PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_KINDS, PLAN_KIND_NAMES, PLAN_MEETINGS_OPEN, PLAN_SENT_AT,
  disposablePlatformDatabase, plantPlansAndReaders, serverOn, watchedPlanRoutes,
  type PlanAskerName, type PlanKindName, type PlansAndReaders,
} from "./helpers/plan-readers.js";
import { composeSend, sendPlan, sentAnswer, withSendingOpen } from "./helpers/plan-sending.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// Where a plan stands, asked without its document: GET /plans/:id/state
// (T-926).
//
// A device asks this before it sends and while it waits, and goes by it. So
// every kind of reader asks it of every kind of plan, through the whole app on
// the migrated database, and each answer is held to what the load tells the
// same reader of the same plan. What the load tells each is written down in
// plan-load-postgres.test.ts.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan state tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const NOON = Date.UTC(2026, 11, 21, 12, 0, 0);
const MINUTE_MS = 60_000;
const NO_STORE = "private, no-store";
const ENDED = { authorization: "Bearer not.a.token" };
/** The states in which a review holds a plan. */
const HELD: readonly string[] = ["submitted", "under_review", "approved", "archived"];

/** Of the stored document no state read asks anything but when it was saved, and that in the plan's own read, for whatever plan is asked for. */
const WHEN_THE_DOCUMENT_WAS_SAVED = '(select "plan_documents"."updated_at" from "plan_documents" where "plan_documents"."configuration_id" = "configurations"."id")';
/** Those of the statements that read the plan's pieces or its document. */
const thatReadTheLayout = (statements: readonly string[]): readonly string[] =>
  statements.filter((statement) => /placed_objects|plan_documents/iu.test(statement.replace(WHEN_THE_DOCUMENT_WAS_SAVED, "")));

describe.skipIf(target === undefined)("where a plan stands, on the migrated database", () => {
  let pool: Pool;
  let server: FastifyInstance;
  let them: PlansAndReaders;
  let clock = NOON;
  const lines: string[] = [];

  /** A minute on: every limiter's window is over. */
  function nextMinute(): void {
    clock += MINUTE_MS + 1_000;
    vi.setSystemTime(clock);
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    pool = new Pool({ connectionString: target, application_name: `plan_state_${randomUUID()}`, max: 4 });
    them = await plantPlansAndReaders(pool, drizzle(pool, { schema }), new Date(NOON - 3 * MINUTE_MS));
    server = await serverOn(target, (line) => { lines.push(line); });
  }, 180_000);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    nextMinute();
  });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(async () => {
    vi.useRealTimers();
    await server?.close();
    await them?.giveBack();
    await pool?.end();
  });

  const ask = async (at: FastifyInstance, url: string, headers: Record<string, string> = {}) => {
    const answer = await at.inject({ method: "GET", url, headers });
    return { status: answer.statusCode, body: answer.json<unknown>(), cacheControl: answer.headers["cache-control"] };
  };
  const loadOf = (at: FastifyInstance, id: string, headers?: Record<string, string>) => ask(at, `/plans/${id}`, headers);
  const stateOf = (at: FastifyInstance, id: string, headers?: Record<string, string>) => ask(at, `/plans/${id}/state`, headers);

  function envelopeIn(body: unknown): PlanEnvelopeV1 {
    PlanLoadResponseSchema.parse(body);
    const read = readPlanLoadResponse(body);
    if (read.kind !== "whole") throw new Error("A document this version cannot read");
    return read.envelope;
  }
  /** Strict at every level: a field nobody named fails here. */
  const stateIn = (body: unknown): PlanStateAnswer["data"] => PlanStateAnswerSchema.parse(body).data;
  const accessOf = ({ access: { mode, viewReason, withheld } }: PlanEnvelopeV1 | PlanStateAnswer["data"]) => ({ mode, viewReason, withheld });

  it("the state is the load's own revision, removals, review status and access", async () => {
    // Two plans whose counts are not where every plan starts, so that none of them can be a constant.
    const MOVED: Partial<Record<PlanKindName, readonly [number, number, number]>> = { "a public preview": [12, 4, 3], "a claimed plan, sent": [31, 2, 1] };
    const count = (name: PlanKindName, [revision, removals, notesRemovedAt]: readonly [number, number, number]) => pool.query(
      "UPDATE configurations SET revision = $2, removals = $3, notes_removed_at = $4 WHERE id = $1", [them.plan(name).id, revision, removals, notesRemovedAt],
    );
    for (const name of PLAN_KIND_NAMES) if (MOVED[name] !== undefined) await count(name, MOVED[name]);
    let opened = 0;
    for (const name of PLAN_KIND_NAMES) {
      nextMinute();
      const plan = them.plan(name);
      const [revision, removals, notesRemovedAt] = MOVED[name] ?? [7, 1, 1];
      for (const asker of PLAN_ASKER_NAMES) {
        const where = `${asker} at ${name}`;
        const headers = them.headersFor(PLAN_ASKERS[asker], plan);
        const load = await loadOf(server, plan.id, headers);
        const state = await stateOf(server, plan.id, headers);
        // Whoever the load refuses is told the same here, to the letter.
        if (load.status !== 200) {
          expect(state, where).toEqual(load);
          continue;
        }
        opened += 1;
        const envelope = envelopeIn(load.body);
        const sentAt = HELD.includes(PLAN_KINDS[name].review) && envelope.access.as !== "link" ? PLAN_SENT_AT : null;
        expect({ status: state.status, cacheControl: state.cacheControl, data: stateIn(state.body) }, where).toEqual({
          status: 200, cacheControl: NO_STORE, data: {
            revision, removals, notesRemovedAt, reviewStatus: PLAN_KINDS[name].review, answeredAt: null, sentAt, savedSinceSent: null, access: accessOf(envelope),
            savedAt: new Date(NOON - 3 * MINUTE_MS).toISOString(), removedAfterHours: name.includes("public preview") ? 72 : null, canClaim: envelope.access.can.claim, guests: null, guestCards: null, serverNow: new Date(clock).toISOString(),
          },
        });
        const { status, sentAt: loadsSentAt, savedSinceSent } = envelope.review;
        expect(stateIn(state.body).removedAfterHours, where).toBe(envelope.plan.removedAfterHours);
        expect({ revision: envelope.plan.revision, removals: envelope.plan.removals, status, sentAt: loadsSentAt, savedSinceSent, savedAt: envelope.plan.savedAt }, where)
          .toEqual({ revision, removals, status: PLAN_KINDS[name].review, sentAt, savedSinceSent: null, savedAt: new Date(NOON - 3 * MINUTE_MS).toISOString() });
        // And no word of the plan: not its name, a piece's label or note, the venue's note with its review, its code or its picture.
        expect(JSON.stringify(state.body), where).not.toContain("CANARY");
        expect(JSON.stringify(state.body), where).not.toContain(plan.code);
      }
    }
    // Every meeting of a plan and a reader that the load's own suite says opens, and no other.
    expect(opened).toBe(PLAN_MEETINGS_OPEN);
    for (const name of PLAN_KIND_NAMES) if (MOVED[name] !== undefined) await count(name, [7, 1, 1]);
  }, 60_000);

  it("removals is 1 on every plan from this release", async () => {
    // Of every kind, and one made and saved by today's routes.
    const made = await server.inject({ method: "POST", url: "/public/configurations", payload: { spaceId: them.hallId } });
    expect(made.statusCode, made.body.slice(0, 300)).toBe(201);
    const { id, claimSecret, revision } = made.json<{ data: { id: string; claimSecret: string; revision: number } }>().data;
    const maker = { "x-plan-claim-secret": claimSecret };
    const saved = await server.inject({ method: "POST", url: `/public/configurations/${id}/objects/batch`, headers: maker, payload: { expectedRevision: revision, notesIncluded: true, objects: [] } });
    expect(saved.statusCode, saved.body.slice(0, 300)).toBe(200);
    expect(stateIn((await stateOf(server, id, maker)).body)).toMatchObject({ revision: revision + 1, removals: 1, notesRemovedAt: 1 });
    const ids = [id, ...PLAN_KIND_NAMES.map((name) => them.plan(name).id)];
    const { rows } = await pool.query("SELECT removals, notes_removed_at, plan_format, count(*)::int AS plans FROM configurations WHERE id = ANY($1::uuid[]) GROUP BY 1, 2, 3", [ids]);
    expect(rows).toEqual([{ removals: 1, notes_removed_at: 1, plan_format: 1, plans: ids.length }]);
  });

  it("a stranger's statements are those for no plan", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const watched = await watchedPlanRoutes(target, "plan_state_stranger");
    try {
      const work = async (id: string, headers: Record<string, string>) => {
        watched.statements.length = 0;
        return { ...await stateOf(watched.alone, id, headers), statements: [...watched.statements] };
      };
      const nothing = await work(randomUUID(), {});
      expect(nothing).toMatchObject({ status: 404, cacheControl: NO_STORE, body: { error: "This plan was not found. If it is saved to an account, sign in to open it.", code: "PLAN_NOT_FOUND" } });
      expect(nothing.statements.length).toBeGreaterThan(0);
      for (const name of ["a claimed plan", "a claimed plan, approved", "a plan a departed account left", "a deleted public preview", "a deleted claimed plan"] as const) {
        const plan = them.plan(name);
        for (const asker of ["a link", "its maker", "the maker of another plan"] as const) {
          expect(await work(plan.id, them.headersFor(PLAN_ASKERS[asker], plan)), `${asker} at ${name}`).toEqual(nothing);
        }
      }
      // Whoever may open the plan is answered from one read-only snapshot, and the document is not read for it.
      const opened = await work(them.plan("a public preview").id, them.headersFor(PLAN_ASKERS["its maker"], them.plan("a public preview")));
      expect(opened.status).toBe(200);
      expect(opened.statements[0]).toMatch(/^begin\b.*\brepeatable read\b.*\bread only$/iu);
      expect(opened.statements.at(-1)).toBe("commit");
      const between = opened.statements.slice(1, -1);
      expect(between.length).toBeGreaterThan(0);
      expect(between.filter((statement) => !/^\s*select\b/iu.test(statement))).toEqual([]);
      expect(thatReadTheLayout(between)).toEqual([]);
    } finally {
      await watched.close();
    }
  });

  it("the answer is never kept by anything in between", async () => {
    const plan = them.plan("a claimed plan");
    const owner = them.headersFor(PLAN_ASKERS["the owner"]);
    const answers: readonly (readonly [string, number, string, Record<string, string>])[] = [
      ["opened", 200, `/plans/${plan.id}/state`, owner],
      ["not an id", 400, `/plans/${plan.code}/state`, owner],
      ["a query", 400, `/plans/${plan.id}/state?view=approved`, owner],
      ["a sign-in that has ended", 401, `/plans/${plan.id}/state`, ENDED],
      ["not theirs", 403, `/plans/${plan.id}/state`, them.headersFor(PLAN_ASKERS["somebody signed in"])],
      ["not found", 404, `/plans/${plan.id}/state`, {}],
      ["whether a plan can be made", 200, "/plans/new", {}],
    ];
    for (const [what, status, url, headers] of answers) {
      const answer = await ask(server, url, headers);
      expect([what, answer.status, answer.cacheControl]).toEqual([what, status, NO_STORE]);
    }
    // One address answers two readers differently: the maker is told more than a reader by link.
    const preview = them.plan("a public preview");
    const withheld = async (asker: PlanAskerName) => stateIn((await stateOf(server, preview.id, them.headersFor(PLAN_ASKERS[asker], preview))).body).access.withheld;
    expect([await withheld("its maker"), await withheld("a link")]).toEqual([[], ["notes", "brief"]]);
  });

  it("a code is not a plan's id here", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const watched = await watchedPlanRoutes(target, "plan_state_code");
    try {
      // A plan's own code, a code of none and no code at all are answered alike, and nothing is looked up.
      for (const ref of [them.plan("a public preview").code, "zzzzzz", "local-12"]) {
        expect(await stateOf(watched.alone, ref), ref).toEqual({ status: 400, body: { error: "Not a plan's id", code: "VALIDATION_ERROR" }, cacheControl: NO_STORE });
      }
      expect(watched.statements).toEqual([]);
      expect((await stateOf(watched.alone, them.plan("a public preview").id.toUpperCase())).status).toBe(200);
    } finally {
      await watched.close();
    }
  });

  it("the load and the state read give one `access` for every kind of plan and reader, because one function builds the facts", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // Once saving opens, both must also agree on who may change what: a plan the load calls editable and the state
    // read does not is a device that never sends. So the same matrix with the switches open, which this release
    // never answers. A plan Studio would number otherwise than its tables are cannot be adopted; one is planted here.
    const renumbered = await them.insertPlan({ ownerId: them.readers.owner.id, tableLabel: "Table 9" });
    const named = them.plan("a claimed plan").id;
    const settings: readonly (readonly [string, PlanSwitches, (name: PlanKindName) => boolean])[] = [
      ["every plan may be adopted", { ...SWITCHES_CLOSED, saveRoute: "open", adoption: "open" }, () => true],
      ["one named plan may be adopted", { ...SWITCHES_CLOSED, saveRoute: "open", adoption: "named", adoptionPlanIds: new Set([named, renumbered.id]) }, (name) => name === "a claimed plan"],
      ["saving is closed", { ...SWITCHES_CLOSED, adoption: "open" }, () => false],
    ];
    for (const [setting, switches, openTo] of settings) {
      const saving: PlanSaving = {
        save: () => Promise.reject(new Error("nothing is saved here")), make: () => Promise.reject(new Error("nothing is made here")),
        open: () => Promise.resolve(true), switches: () => Promise.resolve(switches),
      };
      const { alone, close } = await watchedPlanRoutes(target, "plan_state_switches", saving);
      try {
        let opened = 0;
        for (const name of PLAN_KIND_NAMES) {
          const plan = them.plan(name);
          for (const asker of PLAN_ASKER_NAMES) {
            const headers = them.headersFor(PLAN_ASKERS[asker], plan);
            const load = await loadOf(alone, plan.id, headers);
            if (load.status !== 200) continue;
            opened += 1;
            const where = `${asker} at ${name}, where ${setting}`;
            const { access } = stateIn((await stateOf(alone, plan.id, headers)).body);
            expect(access, where).toEqual(accessOf(envelopeIn(load.body)));
            // Written down here, not taken from either: who may change it.
            const held = HELD.includes(PLAN_KINDS[name].review) && asker !== "the venue's admin" && asker !== "a platform administrator";
            const furnished = !name.includes("not furnished");
            // A visitor's plan is not adopted while it belongs to nobody, whatever the switch says and whoever opens it.
            const visitors = "preview" in PLAN_KINDS[name];
            expect(access.mode, where).toBe(openTo(name) && !visitors && furnished && !held ? "edit" : "view");
          }
        }
        expect(opened, setting).toBe(PLAN_MEETINGS_OPEN);
        const owner = them.headersFor(PLAN_ASKERS["the owner"]);
        const kept = stateIn((await stateOf(alone, renumbered.id, owner)).body).access;
        expect(kept, setting).toEqual({ mode: "view", viewReason: "saving-not-open", withheld: [] });
        expect(accessOf(envelopeIn((await loadOf(alone, renumbered.id, owner)).body)), setting).toEqual(kept);
      } finally {
        await close();
      }
    }

    // A document plan needs no adoption: it may be changed as soon as the save route is open.
    await withDocumentPlans(pool, async () => {
      const id = randomUUID();
      const { stored, notes } = storedPlan("stack-of-ten");
      await plantDocumentPlan(pool, { id, venueId: them.venueId, spaceId: them.hallId, ownerId: null, isPublicPreview: true, stored, notes });
      const saving: PlanSaving = {
        save: () => Promise.reject(new Error("nothing is saved here")), make: () => Promise.reject(new Error("nothing is made here")),
        open: () => Promise.resolve(true), switches: () => Promise.resolve({ ...SWITCHES_CLOSED, saveRoute: "open" }),
      };
      const watched = await watchedPlanRoutes(target, "plan_state_document", saving);
      try {
        const access = { mode: "edit", viewReason: null, withheld: ["notes", "brief"] };
        const state = stateIn((await stateOf(watched.alone, id)).body);
        expect(state).toMatchObject({ revision: 1, removals: 1, access });
        expect(thatReadTheLayout(watched.statements)).toEqual([]);
        expect(accessOf(envelopeIn((await loadOf(watched.alone, id)).body))).toEqual(access);
      } finally {
        await watched.close();
      }
    });
  }, 60_000);

  // The row keeps one note and one time of sending for the whole of a review. The moves are today's own routes, made as
  // the planner and the venue make them, so what is on the row is what those routes leave there.
  const WORDS = "CANARYOWN could we have the window side";
  async function move(id: string, by: PlanAskerName, to: string, note?: string): Promise<string> {
    nextMinute();
    const answer = await server.inject({ method: "POST", url: `/configurations/${id}/review/${to}`, headers: them.headersFor(PLAN_ASKERS[by]), payload: note === undefined ? {} : { note } });
    expect(answer.statusCode, `${to}: ${answer.body.slice(0, 300)}`).toBe(200);
    return new Date(clock).toISOString();
  }
  const told = async (id: string, by: PlanAskerName = "the owner") => stateIn((await stateOf(server, id, them.headersFor(PLAN_ASKERS[by]))).body);

  it("an organiser is not shown their own words as the venue's", async () => {
    // The state read has no field for a note: nobody's words are in it, the venue's own neither.
    const { id } = await them.insertPlan({ ownerId: them.readers.owner.id });
    const steps: readonly (readonly [PlanAskerName, string, string | null])[] = [
      ["the owner", "submit", WORDS], ["the owner", "withdraw", WORDS], ["the owner", "submit", WORDS],
      ["the venue's manager", "start-review", null], ["the venue's manager", "request-changes", "CANARYREVIEW move the bar"],
    ];
    for (const [by, to, note] of steps) {
      await move(id, by, to, note ?? undefined);
      expect((await pool.query("SELECT review_note FROM configurations WHERE id = $1", [id])).rows, to).toEqual([{ review_note: note }]);
      for (const reader of ["the owner", "the venue's staff"] as const) {
        const answer = await stateOf(server, id, them.headersFor(PLAN_ASKERS[reader]));
        expect(answer.status, `${reader} after ${to}`).toBe(200);
        expect(JSON.stringify(answer.body), `${reader} after ${to}`).not.toContain("CANARY");
      }
    }
  });

  it("a row plan in review says when it was sent", async () => {
    const { id } = await them.insertPlan({ ownerId: them.readers.owner.id });
    expect(await told(id)).toMatchObject({ reviewStatus: "draft", sentAt: null });
    const first = await move(id, "the owner", "submit");
    expect(await told(id)).toMatchObject({ reviewStatus: "submitted", sentAt: first, savedSinceSent: null });
    await move(id, "the owner", "withdraw");
    expect(await told(id)).toMatchObject({ reviewStatus: "withdrawn", sentAt: null, savedSinceSent: null });
    // Sent again it went again, and the venue's own steps with it change nothing of when.
    const second = await move(id, "the owner", "submit");
    expect(second).not.toBe(first);
    expect(await told(id)).toMatchObject({ reviewStatus: "submitted", sentAt: second });
    for (const [to, reviewStatus] of [["start-review", "under_review"], ["approve", "approved"], ["archive", "archived"]] as const) {
      await move(id, "the venue's admin", to);
      for (const reader of ["the owner", "the venue's staff"] as const) expect(await told(id, reader), `${reader} after ${to}`).toMatchObject({ reviewStatus, sentAt: second, savedSinceSent: null });
    }
    // A plan sent before anybody kept the time, as a row written by hand can be: nobody makes one up.
    const untimed = await them.insertPlan({ ownerId: them.readers.owner.id, review: "submitted" });
    await pool.query("UPDATE configurations SET submitted_at = NULL WHERE id = $1", [untimed.id]);
    expect(await told(untimed.id)).toMatchObject({ reviewStatus: "submitted", sentAt: null });
  });

  it("a document plan is saved when its document was, and not when it was sent", async () => {
    await withDocumentPlans(pool, async () => {
      const id = randomUUID();
      const { stored, notes, answered } = storedPlan("stack-of-ten");
      await plantDocumentPlan(pool, { id, venueId: them.venueId, spaceId: them.hallId, ownerId: them.readers.owner.id, isPublicPreview: false, stored, notes });
      const saved = "2026-12-20T08:15:30.250Z";
      await pool.query("UPDATE plan_documents SET updated_at = $2 WHERE configuration_id = $1", [id, saved]);
      // Another plan's document, saved earlier: each is told its own time.
      const other = { id: randomUUID(), saved: "2026-12-11T19:40:00.007Z" };
      const another = storedPlan("carried-keys");
      await plantDocumentPlan(pool, { id: other.id, venueId: them.venueId, spaceId: them.hallId, ownerId: them.readers.owner.id, isPublicPreview: false, stored: another.stored, notes: another.notes });
      await pool.query("UPDATE plan_documents SET updated_at = $2 WHERE configuration_id = $1", [other.id, other.saved]);
      expect(await told(other.id)).toMatchObject({ reviewStatus: "draft", savedAt: other.saved });
      nextMinute();
      const send = composeSend({ revision: 1, removals: 1, digest: planDocumentDigest(answered) });
      const { sentAt: sent } = sentAnswer(await withSendingOpen(pool, () => sendPlan(server, id, send, them.headersFor(PLAN_ASKERS["the owner"]))));
      expect(sent).toBe(new Date(clock).toISOString());
      expect(await told(id)).toMatchObject({ reviewStatus: "submitted", sentAt: sent, savedAt: saved });
      const started = await move(id, "the venue's manager", "start-review");
      expect(await told(id)).toMatchObject({ reviewStatus: "under_review", sentAt: sent, savedAt: saved });
      const row = (await pool.query<{ at: Date }>("SELECT updated_at AS at FROM configurations WHERE id = $1", [id])).rows[0];
      expect(row?.at.toISOString()).toBe(started);
      // One that has none stored is answered here as before, with its row's time; the load cannot open it (plan-load-postgres.test.ts).
      await pool.query("DELETE FROM plan_documents WHERE configuration_id = $1", [id]);
      expect(await told(id)).toMatchObject({ reviewStatus: "under_review", sentAt: sent, savedAt: started });
    });
  });

  it("a plan in another venue's room opens for nobody here either, and only who might have opened it meets the server's failure", async () => {
    const roomId = randomUUID();
    await pool.query("INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, $2, 'TEST ONLY room', $3, 21.14, 10.59, 6.70, '[]'::jsonb)", [roomId, them.otherVenueId, `odd-${roomId}`]);
    const owned = await them.insertPlan({ ownerId: them.readers.owner.id, spaceId: roomId });
    for (const asker of PLAN_ASKER_NAMES) {
      const headers = them.headersFor(PLAN_ASKERS[asker], owned);
      const load = await loadOf(server, owned.id, headers);
      expect(await stateOf(server, owned.id, headers), asker).toEqual(load);
      expect(load.status, asker).toBe(["the owner", "the venue's admin", "the venue's manager", "the venue's staff", "the venue's hallkeeper", "a platform administrator"].includes(asker) ? 500
        : "user" in PLAN_ASKERS[asker] ? 403 : 404);
    }
  });
});
