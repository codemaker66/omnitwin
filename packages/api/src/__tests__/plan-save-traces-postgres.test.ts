import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PlanNewRequestSchema, PlanSentDocumentV1Schema, RevisionConflictDetailsSchema, type PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { planSaveSwitches } from "../db/plan-schema.js";
import * as schema from "../db/schema.js";
import { hashClaimSecret } from "../services/configuration-claim-secrets.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { setPlanSwitches } from "../services/plan-switches.js";
import { pruneOldSaveRecords } from "../services/plan-verify.js";
import { plantDocumentPlan } from "./helpers/document-plan.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlanAsker } from "./helpers/plan-readers.js";
import { composeSave, copyOf, savingBench, withPieces, type Answered, type SavingBench } from "./helpers/plan-saving.js";

// ---------------------------------------------------------------------------
// The bridge's own sessions, sent to the real platform (T-1044).
//
// packages/studio-bridge is proved over a platform made up in memory. Each
// file in packages/types/src/__tests__/plan-vectors/save-traces/ is one such
// session: every request it sent, what else happened to the plan between
// them, and what it was answered. Here the same requests go to the real
// routes on the migrated database, and every answer must be the one that is
// written down. The bridge's traces.test.ts holds the made-up platform to the
// same files, so neither of the two can come to answer otherwise unnoticed.
//
// The files of a released bridge stay as they are: a page that somebody left
// open under it goes on asking what it asked.
//
// VENVIEWER_PLAN_TRACES=<folder> sends the files of another folder, such as
// the thousands that `pnpm --filter @omnitwin/studio-bridge traces:export
// <folder> 2000` writes.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan save traces");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const ReviewSchema = z.enum(["draft", "submitted", "under_review", "approved", "changes_requested", "rejected", "withdrawn", "archived"]);
const FixtureSchema = z.object({
  id: z.uuid(), code: z.string().nullable(), format: z.literal(2), owner: z.string().nullable(), secret: z.string().nullable(),
  review: ReviewSchema, removals: z.number().int(), notesRemovedAt: z.number().int(),
  versions: z.array(z.object({ revision: z.literal(1), document: PlanSentDocumentV1Schema })).length(1), saves: z.strictObject({}),
});
const planId = z.uuid();
const ActSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("colleague-saves"), planId, document: PlanSentDocumentV1Schema }),
  z.strictObject({ type: z.literal("colleague-adds"), planId, piece: PlanSentDocumentV1Schema.shape.room.shape.pieces.element }),
  z.strictObject({ type: z.literal("retention-pass"), planId }),
  z.strictObject({ type: z.literal("erasure"), planId, name: z.union([z.string().min(1), z.tuple([z.string().min(1), z.email()])]) }),
  z.strictObject({ type: z.literal("review"), planId, status: ReviewSchema }),
  z.strictObject({ type: z.literal("claim"), planId, by: z.string() }),
  z.strictObject({ type: z.literal("delete"), planId }),
  z.strictObject({ type: z.literal("purge-save-records"), planId }),
  z.strictObject({ type: z.literal("switches"), switches: z.object({ saveRoute: z.enum(["closed", "open"]) }) }),
]);
type Act = z.infer<typeof ActSchema>;
const RequestSchema = z.strictObject({
  what: z.enum(["load", "state", "save", "make", "new-open", "withdraw"]), ref: z.string(), as: z.string().nullable(),
  secret: z.string().optional(), saveId: z.string().optional(), body: z.unknown().optional(),
});
type TraceRequest = z.infer<typeof RequestSchema>;
const number = z.number().int().nullable();
const ExpectSchema = z.strictObject({
  status: z.number().int(), code: z.string().nullable(), revision: number, replayed: z.boolean().nullable(), digest: z.string().nullable(),
  removals: number, notesRemovedAt: number, may: z.string().nullable(), conflict: RevisionConflictDetailsSchema.nullable(),
});
type TraceExpect = z.infer<typeof ExpectSchema>;
const TraceSchema = z.strictObject({
  v: z.literal(1), name: z.string(), bridge: z.string(), plans: z.array(z.strictObject({ fixture: z.string(), id: z.uuid() })).min(1),
  steps: z.array(z.union([z.strictObject({ act: ActSchema }), z.strictObject({ request: RequestSchema, expect: ExpectSchema })])).min(1),
});

const FOLDER = process.env["VENVIEWER_PLAN_TRACES"] ?? fileURLToPath(new URL("../../../types/src/__tests__/plan-vectors/save-traces/", import.meta.url));
const FILES = readdirSync(FOLDER, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json")).map((name) => name.replaceAll("\\", "/")).sort();
const traceIn = (name: string): z.infer<typeof TraceSchema> => TraceSchema.parse(JSON.parse(readFileSync(join(FOLDER, name), "utf8")));

/** The two people of the made-up sessions, among the readers of the database. */
const PEOPLE: Readonly<Record<string, "owner" | "stranger">> = { anna: "owner", ben: "stranger" };
const { "the venue's admin": ADMIN } = PLAN_ASKERS;
const BY = "TEST ONLY traces suite";
const DAY_MS = 86_400_000;

const AnswerSchema = z.object({
  code: z.string().optional(), details: z.unknown().optional(),
  data: z.object({
    revision: z.number().optional(), replayed: z.boolean().optional(), digest: z.string().optional(), removals: z.number().optional(), notesRemovedAt: z.number().optional(),
    plan: z.object({ revision: z.number(), removals: z.number() }).optional(),
    access: z.object({ mode: z.string(), viewReason: z.string().nullable() }).optional(),
  }).optional(),
});

/** An answer in the words of a trace, or as it came where it is none of ours. */
function answered(what: TraceRequest["what"], answer: Answered): TraceExpect {
  const { code = null, details, data } = AnswerSchema.parse(answer.json());
  const removed = z.object({ removals: z.number(), notesRemovedAt: z.number() }).safeParse(details).data;
  const nothing = { revision: null, replayed: null, digest: null, removals: null, notesRemovedAt: null, may: null, conflict: null };
  // The older route that takes a plan back answers with the plan's row: only that it did is the bridge's.
  if (what === "withdraw") return { ...nothing, status: answer.statusCode, code };
  return {
    status: answer.statusCode, code, revision: data?.plan?.revision ?? data?.revision ?? null, replayed: data?.replayed ?? null, digest: data?.digest ?? null,
    removals: data?.plan?.removals ?? data?.removals ?? removed?.removals ?? null, notesRemovedAt: data?.notesRemovedAt ?? removed?.notesRemovedAt ?? null,
    may: data?.access === undefined ? null : data.access.viewReason ?? data.access.mode,
    conflict: code === "REVISION_CONFLICT" ? RevisionConflictDetailsSchema.parse(details) : null,
  };
}

/**
 * What two answers are compared by. Left out are the hour of a change, and who a colleague is here, though not whether
 * anybody is named; and a plan whose notes were never removed says 1 here, where the made-up one says 0.
 */
const compared = ({ status, code, revision, replayed, digest, removals, notesRemovedAt, may, conflict }: TraceExpect): string => JSON.stringify({
  status, code, revision, replayed, digest, removals, may, notesRemovedAt: notesRemovedAt === null ? null : Math.max(1, notesRemovedAt),
  conflict: conflict === null ? null : { ...conflict, changedAt: null, changedBy: conflict.changedBy === null ? null : "somebody" },
});

describe.skipIf(target === undefined)("the bridge's sessions, on the migrated database", { timeout: 120_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_save_traces");
    // The made-up hall of the sessions has no walls: they are about saving, and what stands outside a room has its own suite.
    // This is as large as a hall can be written down, and their furthest piece stands 9,000 m from its middle.
    const [near, far] = [-100, 9800];
    await bench.db.update(schema.spaces)
      .set({ widthM: "9900.00", lengthM: "9900.00", floorPlanOutline: [{ x: near, y: near }, { x: far, y: near }, { x: far, y: far }, { x: near, y: far }] })
      .where(eq(schema.spaces.id, bench.them.hallId));
  }, 180_000);
  afterAll(async () => {
    if (bench === undefined) return;
    await forgetPeople();
    await bench.close();
  });

  const configurations = schema.configurations;
  const forgetPeople = async (): Promise<void> => {
    for (const table of ["proposals", "enquiries", "contacts"]) await bench.pool.query(`DELETE FROM ${table} WHERE venue_id = $1`, [bench.them.venueId]);
  };
  const personOf = (name: string): "owner" | "stranger" => {
    const reader = PEOPLE[name];
    if (reader === undefined) throw new Error(`Nobody here is ${name}`);
    return reader;
  };
  const headersOf = ({ as, secret }: Pick<TraceRequest, "as" | "secret">): Record<string, string> => {
    const asker: PlanAsker = { ...(as === null ? {} : { user: personOf(as) }), ...(secret === undefined ? {} : { secret: { text: secret } }) };
    return bench.them.headersFor(asker);
  };

  async function plant(fixture: string): Promise<void> {
    const { id, code, owner, secret, review, removals, notesRemovedAt, versions } = FixtureSchema.parse(JSON.parse(fixture));
    const document = versions[0]?.document;
    if (document === undefined) throw new Error("A plan starts with a version");
    const notes = new Map<string, string>();
    const kinds = new Set<string>();
    const bare = <Piece extends { readonly id: string; readonly assetDefinitionId: string; readonly notes?: string | undefined }>({ notes: note, ...piece }: Piece): Omit<Piece, "notes"> => {
      if (note !== undefined && note !== "") notes.set(piece.id, note);
      kinds.add(piece.assetDefinitionId);
      return piece;
    };
    const pieces = document.room.pieces.map(({ stacked, ...piece }) => ({ ...bare(piece), ...(stacked === undefined ? {} : { stacked: stacked.map(bare) }) }));
    await bench.db.insert(schema.assetDefinitions).values([...kinds].map((kind) => ({ id: kind, name: "TEST ONLY made-up kind", category: "decor", widthM: "0.5", depthM: "0.5", heightM: "0.5" }))).onConflictDoNothing();
    await plantDocumentPlan(bench.pool, {
      id, venueId: bench.them.venueId, spaceId: bench.them.hallId, ownerId: owner === null ? null : bench.them.readers[personOf(owner)].id, isPublicPreview: owner === null,
      stored: { ...document, room: { ...document.room, pieces } }, notes,
    });
    await bench.db.update(configurations).set({ shortCode: code, reviewStatus: review, removals, notesRemovedAt: Math.max(1, notesRemovedAt), updatedAt: new Date(Date.now() - 60_000) }).where(eq(configurations.id, id));
    if (secret !== null) await bench.db.insert(schema.configurationClaimSecrets).values({ configurationId: id, secretHash: hashClaimSecret(secret) });
  }

  /** A colleague's own save, by the venue's administrator, whom a review does not hold. Saving is opened for it where a session closed it. */
  async function colleague(plan: string, change: (document: PlanSentDocumentV1) => PlanSentDocumentV1): Promise<void> {
    const [row] = await bench.db.select({ saveRoute: planSaveSwitches.saveRoute }).from(planSaveSwitches);
    const closed = row?.saveRoute !== "open";
    if (closed) await setPlanSwitches(bench.db as never, { saveRoute: "open" }, BY);
    const headers = bench.them.headersFor(ADMIN);
    const copy = copyOf(await bench.open(plan, headers));
    const answer = await bench.send(plan, composeSave(copy, change(copy.document)), headers);
    if (answer.statusCode !== 200) throw new Error(`The colleague's save was refused: ${String(answer.statusCode)} ${answer.body}`);
    if (closed) await setPlanSwitches(bench.db as never, { saveRoute: "closed" }, BY);
  }

  const removalsOf = async (plan: string): Promise<number> => {
    const [row] = await bench.db.select({ removals: configurations.removals }).from(configurations).where(eq(configurations.id, plan));
    if (row === undefined) throw new Error("The plan is gone");
    return row.removals;
  };

  /** By the name alone, or by the name and the address that the plan's words have them under. */
  async function erase(plan: string, known: string | readonly [string, string]): Promise<void> {
    const { venueId, hallId } = bench.them;
    const [name, email] = typeof known === "string" ? [known, `${plan}@example.test`] : known;
    const [person] = await bench.db.insert(schema.contacts).values({ venueId, name, email }).returning({ id: schema.contacts.id });
    if (person === undefined) throw new Error("Nobody was planted");
    await bench.pool.query(
      "INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary) VALUES ($1, $2, 'email', people_normalise_email($3), $3, true)", [venueId, person.id, email]);
    const [enquiry] = await bench.db.insert(schema.enquiries)
      .values({ venueId, spaceId: hallId, name, guestName: name, email, guestEmail: email, contactId: person.id }).returning({ id: schema.enquiries.id });
    if (enquiry === undefined) throw new Error("No enquiry was planted");
    await bench.db.insert(schema.proposals).values({ venueId, enquiryId: enquiry.id, title: "TEST ONLY proposal", configurationId: plan });
    const answer = await bench.server.inject({ method: "POST", url: `/people/${person.id}/erase`, headers: bench.them.headersFor(ADMIN), payload: {} });
    if (answer.statusCode >= 300) throw new Error(`The erasure was refused: ${String(answer.statusCode)} ${answer.body}`);
    await forgetPeople();
  }

  /** What else happened to the plan. What takes words out of it is done by the services that do so; the rest is put in its row. */
  async function happens(act: Act): Promise<void> {
    if (act.type === "switches") {
      await setPlanSwitches(bench.db as never, { saveRoute: act.switches.saveRoute }, BY);
      return;
    }
    const row = eq(configurations.id, act.planId);
    switch (act.type) {
      case "colleague-saves": return colleague(act.planId, () => act.document);
      case "colleague-adds": return colleague(act.planId, (document) => withPieces(document, (pieces) => [...pieces, act.piece]));
      case "retention-pass": {
        const before = await removalsOf(act.planId);
        expect(await removeLapsedPieceNotes(bench.db as never, [act.planId], false)).toMatchObject({ failed: 0 });
        // The made-up pass counts up where it finds no note too, as the real one does for a note in an older copy alone.
        if (await removalsOf(act.planId) === before) await bench.db.update(configurations).set({ removals: before + 1, notesRemovedAt: before + 1 }).where(row);
        return;
      }
      case "erasure": return erase(act.planId, act.name);
      case "review":
        await bench.db.update(configurations).set({ reviewStatus: act.status, ...(act.status === "submitted" ? { submittedAt: new Date() } : {}) }).where(row);
        return;
      case "claim":
        await bench.db.update(configurations).set({ userId: bench.them.readers[personOf(act.by)].id, isPublicPreview: false, visibility: "private" }).where(row);
        await bench.db.delete(schema.configurationClaimSecrets).where(eq(schema.configurationClaimSecrets.configurationId, act.planId));
        return;
      case "delete":
        await bench.db.update(configurations).set({ deletedAt: new Date() }).where(row);
        return;
      case "purge-save-records":
        await pruneOldSaveRecords(bench.db as never, 30, new Date(Date.now() + 31 * DAY_MS));
    }
  }

  async function ask(request: TraceRequest): Promise<Answered> {
    const { what, ref, saveId = "", body } = request;
    const headers = headersOf(request);
    switch (what) {
      case "load": return bench.server.inject({ method: "GET", url: `/plans/${ref}`, headers });
      case "state": return bench.server.inject({ method: "GET", url: `/plans/${ref}/state`, headers });
      case "new-open": return bench.server.inject({ method: "GET", url: "/plans/new" });
      case "make": return bench.make(PlanNewRequestSchema.parse(body), headers);
      case "withdraw": return bench.server.inject({ method: "POST", url: `/configurations/${ref}/review/withdraw`, headers, payload: {} });
      // As the browser sent it: the platform itself says what is wrong with it.
      case "save": return bench.server.inject({ method: "PUT", url: `/plans/${ref}/document`, headers: { "content-type": "application/json", "idempotency-key": saveId, ...headers }, payload: JSON.stringify(body) });
    }
  }

  /** Every step of the session, and each answer that is not the one written down. It stops at the third: what follows a wrong answer is another story. */
  async function played(name: string): Promise<string[]> {
    const { plans, steps } = traceIn(name);
    const wrong: string[] = [];
    for (const { fixture } of plans) await plant(fixture);
    await setPlanSwitches(bench.db as never, { saveRoute: "open" }, BY);
    let since = "the start";
    for (const [index, step] of steps.entries()) {
      if (wrong.length === 3) break;
      const at = `${name}, step ${String(index)}`;
      if ("act" in step) {
        since = step.act.type;
        await happens(step.act).catch((error: unknown) => { throw new Error(`${at}, ${since}`, { cause: error }); });
        continue;
      }
      bench.nextMinute();
      const answer = await ask(step.request);
      const got = compared(answered(step.request.what, answer));
      const told = compared(step.expect);
      if (got !== told) wrong.push(`${at}, a ${step.request.what} as ${step.request.as ?? "nobody"} after ${since}\n  here:    ${got}\n  written: ${told}`);
    }
    return wrong;
  }

  it("each is answered as it is written down", async () => {
    const wrong: string[] = [];
    let sent = 0;
    for (const name of FILES) {
      sent += traceIn(name).steps.length;
      wrong.push(...await bench.whileOpen(() => played(name)));
      if (wrong.length > 40) break;
    }
    console.info(`TRACES ${String(FILES.length)} sessions, ${String(sent)} steps, ${String(wrong.length)} answers that are not the ones written down`);
    expect(wrong, wrong.join("\n")).toEqual([]);
  }, 1_200_000);

  it("they meet every answer that a save has for the bridge", () => {
    const met = new Set(FILES.flatMap((name) => traceIn(name).steps.flatMap((step) => ("request" in step && step.request.what === "save"
      ? [[step.expect.code ?? (step.expect.replayed === true ? "saved already" : "saved"), step.expect.conflict?.previousSaveLanded.state].filter((word) => word !== undefined).join(" ")] : []))));
    // And no other: of a piece whose note it was not shown, the bridge never leaves out the piece (HELD_PIECE_OMITTED) nor sends another note (NOTE_HELD), and it sends nothing malformed.
    expect([...met].sort()).toEqual([
      "CONFIG_LOCKED", "PLAN_NOT_FOUND", "PLAN_NOT_YOURS", "REVISION_CONFLICT cannot-say", "REVISION_CONFLICT landed", "REVISION_CONFLICT none",
      "SAVING_NOT_OPEN", "WORDS_REMOVED", "saved", "saved already",
    ]);
  });
});
