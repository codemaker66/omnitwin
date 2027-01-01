import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  canJoinLayoutLive,
  documentFromRows,
  planDocumentDigest,
  planDocumentShown,
  type PlanDocumentV1,
  type PlanRow,
  type PlanWithheldSection,
  type StoredPlanDocumentV1,
} from "@omnitwin/types";
import { planBriefGuests } from "@omnitwin/types/plan-brief";
import { planHeldIds, planStoredContentDigest, storedFromSent, travelFromStored } from "@omnitwin/types/plan-held";
import { isPlanOpaqueGroupId, layoutMoved, projectPlanDocument } from "@omnitwin/types/plan-projection";
import type { DocumentInvalidDetails, PlanSentDocumentV1, PreviousSaveLanded } from "@omnitwin/types/plan-save";
import { planSaveId, planSaveIdKind } from "@omnitwin/types/plan-save-id";
import type { Database } from "../db/client.js";
import { planDocuments, planDocumentSaves } from "../db/plan-schema.js";
import { assetDefinitions, configurationLayoutRevisions, configurations } from "../db/schema.js";
import { UNKNOWN_REVISION_CHANGE, loadRevisionChange } from "../lib/configuration-revision.js";
import { HELD_PIECE_OMITTED_REFUSAL, NOTE_HELD_REFUSAL, noteOf } from "../lib/guest-plan-notes.js";
import { identityTakenRefusal, syncPlacedObjectBatch, type PlacedObjectBatchItem } from "../lib/placed-object-batch.js";
import { placementOutOfBoundsBody, refusedPlacements } from "../lib/placement-validation.js";
import { declarePlanRowsWriter } from "../lib/plan-rows-guard.js";
import { emit } from "../observability/event-bus.js";
import { RETRY_ANSWER, lockConflictOf } from "../utils/sql-state.js";
import { sharedGuestSaveBudget, type GuestSaveBudget } from "./guest-save-budget.js";
import { writeOrRefuse } from "./people-records.js";
import {
  goingByTheSwitches,
  openPlanFor,
  planClass,
  planNotOpenedAnswer,
  planSaveFactsOf,
  planSaveVerdict,
  readPieces,
  withheldFor,
  type PlanRecord,
  type ReadPlanSwitches,
  type Transaction,
} from "./plan-access.js";
import { makeDocumentPlan } from "./plan-document-make.js";
import { keepGangwaysNamed } from "./plan-gangways.js";
import { StoredPlanUnreadable, readHeldDocument, storedDocument } from "./plan-load.js";
import { DOCUMENT_VERSION, DOCUMENT_VERSIONS, SAVING_NOT_OPEN, planCarriesWithheldWords, refused, type AdmittedSave, type PlanSaveOutcome, type PlanSaving } from "./plan-save-admit.js";
import { readPlanSwitches } from "./plan-switches.js";

// ---------------------------------------------------------------------------
// Storing a save of a plan as one document (T-926): steps 4 to 8 of the
// contract's order of work (docs/engineering/studio-bridge.md, 4.3). The
// request has passed steps 1 to 3 (services/plan-save-admit.ts). A new plan is
// made in services/plan-document-make.ts; everything after that is a save.
//
// A plan kept as rows is adopted by its first save that is accepted here: the
// same save, stored the same way, and from then on the plan is kept as its
// document (8.5). What adoption adds stands in three places. Its base is the
// document its rows give, read once under the plan's lock and judged by the
// same rows; the plan's row takes the format of a document plan; and the entry
// in the history holds the rows whole, as they stood, with what the plan's own
// row said beside them, so that the plan can be put back by hand from that one
// entry (docs/RUNBOOK.md). Which row plans are adopted is the verdict's
// (services/plan-access.ts), and it is asked twice like everything else.
//
// A save is judged twice by the same function. First in a read-only
// transaction, so that one that will be refused holds nothing and costs its
// address nothing. Then under the plan's lock, by the plan as it is once
// nobody else can change it: only this second judgement lets anything be
// stored, and everything a save stores is one transaction. Its document, its
// rows, its record and its entry in the history stand together or not at all.
//
// The order of the locks. A save takes the plan's own row (configurations)
// FOR UPDATE before it reads or writes anything else, and so does everything
// that changes a plan: the note-keeping pass and an erasure (FOR NO KEY
// UPDATE, an erasure's plans in the order of their ids), a claim, a submit, a
// decision, a withdrawal, the older routes' saves, and the sweep, which passes
// over a plan that is held. A freeze holds it FOR SHARE. So two of them on one
// plan wait one behind the other, and neither holds what the other still
// needs. What a save takes after it:
//   - the foundry's root lock, shared, by the trigger on that row (migration
//     0058), as every change of the row does. Whoever takes that one alone
//     never locks a plan's row (routes/placed-objects.ts, the batch);
//   - the plan's own rows in the plan's other tables, which nothing touches
//     without the plan's row but the nightly deletion of old save records, which
//     takes nothing else;
//   - new pieces' ids, in one order whatever the document's
//     (lib/placed-object-batch.ts), and shared holds on the catalogue and on
//     the saver's account, by their foreign keys.
// Two cycles are left, and in both PostgreSQL ends one of the two whole: two
// plans whose saves each take over ids the other is giving up, and an account
// deleted, with its plans, while its owner saves. The save is then answered
// RETRY and nothing of it is stored.
//
// "Saved" is said of what is there. A save sent again is answered so only for
// the very save its record stands for (savedAs), and each insert and update of
// a save is held to the rows it had to write (allWritten).
//
// Nothing here logs a word of a document, and a public preview is named in no
// log line, because its id opens it.
// ---------------------------------------------------------------------------

type Admitted = Extract<AdmittedSave, { readonly kind: "admitted" }>;
type Refusal = Extract<PlanSaveOutcome, { readonly kind: "refused" }>;

/** What a save needs beside its plan. A test gives an allowance of its own. */
export interface PlanWriteDeps {
  readonly log: FastifyBaseLogger;
  readonly budget: Pick<GuestSaveBudget, "charge">;
  readonly switches: ReadPlanSwitches;
}

const RETRY = refused(409, RETRY_ANSWER.code, RETRY_ANSWER.error);
const ROOM_NOT_FURNISHED = refused(409, "ROOM_NOT_FURNISHED", "This room is arranged in the other planner. Your changes stay on this device.");
const HELD_PIECE_OMITTED = refused(409, HELD_PIECE_OMITTED_REFUSAL.code, HELD_PIECE_OMITTED_REFUSAL.error);
const NOTE_HELD = refused(409, NOTE_HELD_REFUSAL.code, NOTE_HELD_REFUSAL.error);
const BRIEF_HELD = refused(422, "FIELD_HELD", "This plan document cannot be saved as it is", { issues: [{ path: ["document", "brief"], rule: "field_held" }] } satisfies DocumentInvalidDetails);
/** A document plan whose own stored document cannot be read: not the sender's fault, and nothing they can send would mend it. */
const PLAN_UNREADABLE = refused(409, SAVING_NOT_OPEN.body.code, "This plan cannot be saved at the moment. Your changes stay on this device.");

/** Every piece of a document and every member of its stacks: each has a row and an id of its own. */
function everyPiece<Piece, Member>(
  document: { readonly room: { readonly pieces: readonly (Piece & { readonly stacked?: readonly Member[] | undefined })[] } },
): readonly (Piece | Member)[] {
  return document.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]);
}

/**
 * What this save is judged and answered without: what its caller is not shown now, and what the copy it was made from
 * was read without. What the request says can only take away from what the caller may read (contract 4.6).
 */
function withheldFrom({ reader, request }: Pick<Admitted, "reader" | "request">): readonly PlanWithheldSection[] {
  return [...withheldFor(reader), ...request.withheld];
}

/** A document's digest as this save's copy is given it. */
function digestFor(save: Admitted, document: PlanDocumentV1): string {
  return planDocumentDigest(planDocumentShown(document, withheldFrom(save)));
}

/**
 * What a save is, whatever id it came under: the plan, the version it was made from, the document received, and every
 * section its caller is not shown, by the request's word or by the server's. It is said as the id those four give, and
 * kept in the save's record, because the id itself does not always say it:
 *   - a random id is only the device's word, and names nothing of what it was sent with;
 *   - a worked-out id takes the request's word for what the copy was read without. Somebody by the link who says that
 *     nothing was withheld has their save stored with the notes kept, under the id by which the maker clears them.
 */
function savedAs({ planId, reader, request }: Admitted): string {
  return planSaveId({ planId, expectedRevision: request.expectedRevision, digest: request.digest, withheld: withheldFrom({ reader, request }) });
}

// --- Judging a save --------------------------------------------------------

/**
 * Whether one of the saves this device had no answer to was stored. They all named the revision this one names, so one
 * that was stored made the next, and that revision's own record says which save it was.
 *
 * A save whose id was worked out from a note is spoken of to nobody who is not shown notes, whichever ids they name:
 * an answer that differed when a guessed id was right would tell them the guess was. Nor can it be said whose a save
 * was that was stored otherwise than its worked-out id says (savedAs): two people may have sent that id. And when that
 * version was stored under the id of the save judged here, which was not answered as that one, it may be this device's:
 * a browser that has lost the plan's claim secret since is another reader, and its save another save.
 */
async function previousSaveLanded(tx: Transaction, plan: PlanRecord, { reader, request, saveId }: Admitted): Promise<PreviousSaveLanded> {
  if (plan.revision <= request.expectedRevision) return { state: "none" };
  const revision = request.expectedRevision + 1;
  const [record] = await tx.select({ saveId: planDocumentSaves.saveId, notesInId: planDocumentSaves.notesInId, standsFor: planDocumentSaves.standsFor })
    .from(planDocumentSaves)
    .where(and(eq(planDocumentSaves.configurationId, plan.id), eq(planDocumentSaves.revision, revision)))
    .limit(1);
  if (record !== undefined) {
    if (record.notesInId && withheldFor(reader).includes("notes")) return { state: "cannot-say" };
    if (record.saveId === saveId) return { state: "cannot-say" };
    if (!request.previousSaveIds.includes(record.saveId)) return { state: "none" };
    if (planSaveIdKind(record.saveId) === "worked-out" && record.standsFor !== record.saveId) return { state: "cannot-say" };
    return { state: "landed", saveId: record.saveId, revision };
  }
  // No record: either nothing that writes one made that revision, or its record was removed after its thirty days.
  const [entry] = await tx.select({ source: configurationLayoutRevisions.source })
    .from(configurationLayoutRevisions)
    .where(and(eq(configurationLayoutRevisions.configurationId, plan.id), eq(configurationLayoutRevisions.revision, revision)))
    .limit(1);
  return { state: entry !== undefined && !DOCUMENT_VERSIONS.includes(entry.source) ? "none" : "cannot-say" };
}

/**
 * The refusal of a save made from another version than the one that stands: which stands, since when, and who changed
 * it when this caller may be told. The older planner changes a single piece under the same revision, and nothing
 * records who did or when: then neither is said, and never who made the revision that both have.
 */
async function revisionConflict(tx: Transaction, plan: PlanRecord, save: Admitted, log: FastifyBaseLogger): Promise<Refusal> {
  const { user } = save.caller;
  const landed = await previousSaveLanded(tx, plan, save);
  const { changedAt, changedBy } = plan.revision === save.request.expectedRevision ? UNKNOWN_REVISION_CHANGE : await loadRevisionChange(tx, plan.id, plan.revision, {
    discloseActor: user !== null && canJoinLayoutLive(
      { userId: user.id, role: user.role, venueId: user.venueId, platformRole: user.platformRole },
      { ownerUserId: plan.ownerId, venueId: plan.venue.id },
    ),
    callerUserId: user?.id ?? null,
    log,
    publicPreview: plan.isPublicPreview,
  });
  return refused(409, "REVISION_CONFLICT", "This plan was changed elsewhere after this copy was opened. Your changes stay on this device.", {
    expectedRevision: save.request.expectedRevision,
    currentRevision: plan.revision,
    changedAt,
    // Somebody at work on two devices is told that it was they, and not their own name as if it were a colleague's.
    changedBy: changedBy === null ? null : { ...changedBy, you: user !== null && changedBy.userId === user.id },
    previousSaveLanded: landed,
  });
}

/** A save that goes on, with the plan it was judged against and, for a row plan that is held, the rows it was judged by. */
interface GoesOn { readonly kind: "goes-on"; readonly plan: PlanRecord; readonly rows: readonly PlanRow[] | undefined }

/**
 * Judges a save against its plan as this transaction sees it: the plan and the caller, whether it was stored already,
 * whether the plan can be saved at all and by this caller, and the revision. With `hold`, the plan's row is held from
 * here to the transaction's end.
 */
async function judgeSave(tx: Transaction, save: Admitted, deps: PlanWriteDeps, options: { readonly hold: boolean }): Promise<GoesOn | PlanSaveOutcome> {
  const { caller, request } = save;
  const opening = await openPlanFor(tx, { id: save.planId }, caller, { forUpdate: options.hold });
  if (opening.kind !== "open") return { kind: "refused", ...planNotOpenedAnswer(opening.kind, caller.user) };
  const { plan, reader } = opening;
  // How large the save may be, whose allowance it draws on and which notes it may touch all went by who the caller was
  // to the plan. That has changed since, as when the plan was claimed: sent again, the save is judged whole.
  if (reader !== save.reader) return RETRY;

  const [record] = await tx.select({
    revision: planDocumentSaves.revision, notesInId: planDocumentSaves.notesInId, savedAt: planDocumentSaves.savedAt, standsFor: planDocumentSaves.standsFor,
  })
    .from(planDocumentSaves)
    .where(and(eq(planDocumentSaves.configurationId, plan.id), eq(planDocumentSaves.saveId, save.saveId)))
    .limit(1);
  const isThatSave = record !== undefined && record.standsFor === savedAs(save);
  // A random id that was given to another save, made from another version or of another document: this work would be
  // called saved and be nowhere. A worked-out one was stored for somebody else, on top of the version this save was made
  // from, so below it is the conflict it is.
  if (record !== undefined && !isThatSave && planSaveIdKind(save.saveId) === "random") {
    return refused(400, "DIGEST_MISMATCH", "The save's id is not that of the save received");
  }
  if (isThatSave && !(record.notesInId && withheldFor(reader).includes("notes"))) {
    return {
      kind: "saved",
      answer: {
        revision: record.revision, currentRevision: plan.revision,
        digest: digestFor(save, request.document), savedAt: record.savedAt.toISOString(), replayed: true,
      },
    };
  }

  // Read once, and only once nobody else can write them: what is judged, what the copy is held against and what the
  // history keeps are then the same rows. Before that they are read for the judgement alone, when it can depend on them.
  const rows = options.hold && plan.planFormat === 1 ? await readPieces(tx, plan.id) : undefined;
  const facts = await planSaveFactsOf(tx, plan, caller, reader, await deps.switches(tx), rows);
  const verdict = planSaveVerdict(facts);
  if (!verdict.accept) {
    if (verdict.code === "ROOM_NOT_FURNISHED") return ROOM_NOT_FURNISHED;
    if (verdict.code === "SAVING_NOT_OPEN") return SAVING_NOT_OPEN;
    return refused(409, "CONFIG_LOCKED", "This plan is closed to changes at the moment. Your changes stay on this device.", { reviewStatus: facts.reviewStatus });
  }
  if (plan.revision !== request.expectedRevision) return revisionConflict(tx, plan, save, deps.log);
  return { kind: "goes-on", plan, rows };
}

// --- What a document asks for ----------------------------------------------

/** Where a document names a group under an opaque id, which no copy the server keeps may hold yet (contract section 10); null when nowhere. */
function opaqueGroups(document: PlanSentDocumentV1): Refusal | null {
  const { pieces, tableSets } = document.room;
  const opaque = (list: "pieces" | "tableSets") => (named: { readonly groupId?: string | null | undefined }, index: number): DocumentInvalidDetails["issues"][number][] =>
    typeof named.groupId === "string" && isPlanOpaqueGroupId(named.groupId) ? [{ path: ["document", "room", list, index, "groupId"], rule: "opaque_group" }] : [];
  const issues = [...pieces.flatMap(opaque("pieces")), ...(tableSets ?? []).flatMap(opaque("tableSets"))].slice(0, 50);
  return issues.length === 0 ? null : refused(422, "PLAN_DOCUMENT_INVALID", "This plan document cannot be saved as it is", { issues });
}

/**
 * Why a document that is well formed cannot be stored for this caller or stand in this plan's room, or null. Judged
 * before the save is charged, and not again under the lock: a piece it is compared with that changed since has changed
 * the plan's digest, whatever the revision says, and the save is then a conflict.
 *
 * Only what stands on the floor is held to it: a stack member has its base's place.
 */
async function unfit(tx: Transaction, plan: PlanRecord, save: Admitted): Promise<Refusal | null> {
  const { document } = save.request;
  // Beside a copy that was read without it, a brief can only have been put there by somebody who does not know that
  // the plan may have one already, and would lose it unseen.
  if (document.brief !== null && withheldFrom(save).includes("brief")) return BRIEF_HELD;
  const opaque = opaqueGroups(document);
  if (opaque !== null) return opaque;

  const kinds = [...new Set(everyPiece(document).map((piece) => piece.assetDefinitionId))];
  const known = kinds.length === 0 ? [] : await tx.select({ id: assetDefinitions.id }).from(assetDefinitions).where(inArray(assetDefinitions.id, kinds));
  if (known.length !== kinds.length) {
    const found = new Set(known.map(({ id }) => id));
    return refused(422, "ASSET_NOT_FOUND", "A piece of this plan is not in the catalogue. Your changes stay on this device.", {
      assetDefinitionIds: kinds.filter((id) => !found.has(id)),
    });
  }

  const outside = await refusedPlacements(tx, plan.space.id, plan.id, document.room.pieces);
  if (outside === null) throw new Error(`Room ${plan.space.id} has no outline`);
  if (outside.length === 0) return null;
  const { code, error, details } = placementOutOfBoundsBody(outside);
  return refused(422, code, error, details);
}

// --- Storing it ------------------------------------------------------------

/** Holds a write to the rows it had to write. A trigger can pass over a row with no error, and a save that lost one is not a save: thrown, so that nothing of it stands. */
function allWritten(what: string, written: readonly unknown[], due: number): void {
  if (written.length !== due) throw new Error(`Of a save's ${what}, ${String(written.length)} of ${String(due)} were stored`);
}

/**
 * The note each piece's row is given, by id, against what the rows hold now (contract 4.6). A held note is one this
 * copy was not shown: every note when they are withheld, and otherwise one its schema cannot hold. A piece that holds
 * one must be in the document, and keeps it unless the document gives the piece a note. That note is taken in place of
 * one nobody can read, and refused in place of one that was withheld, unless it is the same. Every other note is as sent.
 */
function settleNotes(save: Admitted, stored: ReadonlyMap<string, unknown>): ReadonlyMap<string, unknown> | Refusal {
  const shown = !withheldFrom(save).includes("notes");
  const sent = new Map(everyPiece(save.request.document).map((piece) => [piece.id, piece.notes ?? ""]));
  const held = new Set(planHeldIds([...stored].map(([id, notes]) => ({ id, metadata: { notes } })), shown));
  for (const id of held) if (!sent.has(id)) return HELD_PIECE_OMITTED;

  const settled = new Map<string, unknown>();
  for (const [id, note] of sent) {
    if (held.has(id) && (note === "" || (!shown && note === stored.get(id)))) settled.set(id, stored.get(id));
    else if (held.has(id) && !shown) return NOTE_HELD;
    else if (note !== "") settled.set(id, note);
  }
  return settled;
}

/** The plan a save is stored over, as it stands once it is held. */
interface PlanAsItStands {
  /** As the server keeps it. */
  readonly stored: StoredPlanDocumentV1;
  /** The same as it travels to a reader who is shown notes: what this save's copy was made from, if nothing changed since. */
  readonly travels: PlanDocumentV1;
  /** What each of its rows holds as its note. Every row is named. */
  readonly notes: ReadonlyMap<string, unknown>;
}

/** A row plan's document is the one its rows give, by the function the load answers with; a document plan's is the one it has stored. */
async function asItStands(tx: Transaction, plan: PlanRecord, rows: readonly PlanRow[] | undefined): Promise<PlanAsItStands> {
  if (rows !== undefined) {
    const { stored, document } = documentFromRows(rows, plan.id);
    return { stored, travels: document, notes: new Map(rows.map(({ id, metadata }) => [id, noteOf(metadata)])) };
  }
  const held = await readHeldDocument(tx, plan);
  const stored = storedDocument(plan, held.document);
  return { stored, travels: travelFromStored(stored, (id) => held.notes.get(id)), notes: held.notes };
}

/** What the plan's own row says of a layout, and a move makes untrue: how the room is arranged, and the venue's review of its gangways. */
async function earlierLayout(tx: Transaction, planId: string): Promise<Readonly<Record<string, unknown>>> {
  const [row] = await tx.select({ layoutStyle: configurations.layoutStyle, gangwayReview: sql<unknown>`${configurations.metadata} -> 'gangwayReview'` })
    .from(configurations)
    .where(eq(configurations.id, planId));
  if (row === undefined) return {};
  const { layoutStyle, gangwayReview } = row;
  return { ...(layoutStyle === "custom" ? {} : { layoutStyle }), ...(gangwayReview === null ? {} : { gangwayReview }) };
}

/** What stands once the plan is held and the save has been judged against it: the version it stores, and what was saved for the log. */
interface Stored { readonly kind: "stored"; readonly plan: PlanRecord; readonly adopted: boolean; readonly revision: number; readonly savedAt: Date; readonly pieces: number }

/**
 * Stores a save of a plan whose row this transaction holds and which was judged under that hold. `rows` is a row
 * plan's, which this save adopts. What is refused here before the first write leaves nothing to undo; `refuse` undoes
 * the rest.
 */
async function storeDocument(
  tx: Transaction, { plan, rows: adopted }: GoesOn, save: Admitted, deps: PlanWriteDeps, refuse: (refusal: Refusal) => never,
): Promise<Stored | Refusal> {
  const { request, saveId, caller } = save;
  // Before the digest: a copy that holds words since removed is told that, and never that a colleague changed the plan.
  if (request.removals !== plan.removals) {
    return refused(409, "WORDS_REMOVED", "Some words were removed from this plan for privacy. Your changes stay on this device.", {
      removals: plan.removals, notesRemovedAt: plan.notesRemovedAt,
    });
  }
  const before = await asItStands(tx, plan, adopted);
  // The revision says that a version is the latest. This says that the copy was made from it.
  if (digestFor(save, before.travels) !== request.baseDigest) return revisionConflict(tx, plan, save, deps.log);

  const notes = settleNotes(save, before.notes);
  if ("kind" in notes) return notes;
  // What the server alone keeps for a piece follows it by its id, into a stack and out again. A piece that comes back with
  // an earlier version has what was kept for it then. From the rows it is taken once, when the plan is adopted.
  const { back } = save;
  const carried = new Map([...(back === undefined ? [] : everyPiece(back.document)), ...everyPiece(before.stored)].map((piece) => [piece.id, piece.carried]));
  // A copy that was read without the brief says nothing of it: the plan keeps the one it has.
  const brief = withheldFrom(save).includes("brief") ? before.stored.brief : request.document.brief;
  const after: StoredPlanDocumentV1 = { ...storedFromSent(request.document, (id) => carried.get(id)), brief };
  const rows = projectPlanDocument(after);
  const rowsBefore = projectPlanDocument(before.stored);
  const moved = layoutMoved(rowsBefore, rows);

  const revision = plan.revision + 1;
  const savedAt = new Date();
  // The room's own count, else what the event says, else as it was: nobody has said that it is another. But a number
  // that the event alone gave goes when somebody takes it out of the event: 0 is how a plan says that none is recorded.
  const said = after.counts.plannedGuests ?? planBriefGuests(after.brief);
  const isTakenOut = said === null && before.stored.counts.plannedGuests === null && planBriefGuests(before.stored.brief) !== null;
  const guests = isTakenOut ? 0 : said;
  // What the plan's own row said that this version makes untrue. The version that takes an older plan over keeps all of
  // it, whether this save changes it or not: a later save changes it too, no document of the plan says what the older
  // planner counted, and the plan is put back from this one entry (docs/RUNBOOK.md).
  const earlier = {
    ...(moved || adopted !== undefined ? await earlierLayout(tx, plan.id) : {}),
    ...(adopted === undefined ? {} : { guestCount: plan.guestCount }),
  };
  allWritten("changes to its plan", await tx.update(configurations)
    .set({
      revision,
      updatedAt: savedAt,
      ...(adopted === undefined ? {} : { planFormat: 2 }),
      ...(guests === null ? {} : { guestCount: guests }),
      ...(moved ? { layoutStyle: "custom" as const } : {}),
      ...(moved && "gangwayReview" in earlier ? { metadata: sql`${configurations.metadata} - 'gangwayReview'` } : {}),
    })
    .where(eq(configurations.id, plan.id))
    .returning({ id: configurations.id }), 1);
  if (!moved) await keepGangwaysNamed(tx, plan, rowsBefore, rows);
  allWritten("records", await tx.insert(planDocumentSaves).values({
    configurationId: plan.id,
    saveId,
    revision,
    notesInId: planSaveIdKind(saveId) === "worked-out" && planCarriesWithheldWords(request.document),
    savedAt,
    standsFor: savedAs(save),
  }).returning({ id: planDocumentSaves.saveId }), 1);
  const document = { schema: after.schema, document: after, contentDigest: planStoredContentDigest(after), updatedAt: savedAt, updatedBy: caller.user?.id ?? null };
  // A row plan has none stored. One left beside its rows, by a plan put back by hand, is no record of it and is replaced.
  allWritten("documents", await tx.insert(planDocuments).values({ configurationId: plan.id, ...document })
    .onConflictDoUpdate({ target: planDocuments.configurationId, set: document })
    .returning({ id: planDocuments.configurationId }), 1);

  await declarePlanRowsWriter(tx, "document");
  const written = await syncPlacedObjectBatch(tx, plan.id, rows.map(({ id, metadata, ...row }): PlacedObjectBatchItem => ({
    ...row,
    // By its row's id only where it has one here: another plan's row is then refused by name, not passed over.
    ...(before.notes.has(id) ? { id } : { newId: id }),
    metadata: notes.has(id) ? { ...metadata, notes: notes.get(id) } : metadata,
  })), (identities) => {
    const taken = identityTakenRefusal(identities);
    return refuse(refused(409, taken.code, taken.error, taken.details));
  });
  allWritten("rows", written, rows.length);

  allWritten("history entries", await tx.insert(configurationLayoutRevisions).values({
    configurationId: plan.id,
    revision,
    source: back === undefined ? DOCUMENT_VERSION.saved : DOCUMENT_VERSION.broughtBack,
    actorUserId: caller.user?.id ?? null,
    payload: {
      document: after,
      // Where the note-keeping pass looks for a note in the history. One that is not text is copied nowhere. At adoption
      // these are the plan's rows whole, as they stood and with the notes they held, so that it can be put back by hand.
      objects: adopted ?? [...notes].flatMap(([id, note]) => (typeof note === "string" ? [{ id, metadata: { notes: note } }] : [])),
      ...(Object.keys(earlier).length === 0 ? {} : { earlier }),
      ...(back === undefined ? {} : { broughtBack: back.revision }),
    },
  }).returning({ revision: configurationLayoutRevisions.revision }), 1);
  return { kind: "stored", plan, adopted: adopted !== undefined, revision, savedAt, pieces: rows.length };
}

/** Judges a save under the plan's lock and stores it, in one transaction that any refusal undoes whole. */
async function storeUnderTheLock(db: Database, save: Admitted, deps: PlanWriteDeps): Promise<Stored | PlanSaveOutcome> {
  try {
    return await writeOrRefuse<Stored | PlanSaveOutcome>(db, async (tx, refuse) => {
      const judged = await judgeSave(tx, save, deps, { hold: true });
      return judged.kind === "goes-on" ? storeDocument(tx, judged, save, deps, refuse) : judged;
    });
  } catch (error) {
    if (lockConflictOf(error) !== null) return RETRY;
    if (!(error instanceof StoredPlanUnreadable)) throw error;
    deps.log.error({ event: "plan.document_unreadable" }, error.message);
    return PLAN_UNREADABLE;
  }
}

/** The one writer of a document plan, and what makes a row plan one: steps 4 to 8 for a save that was admitted. */
export function writePlanDocument(db: Database, save: Admitted, deps: PlanWriteDeps): Promise<PlanSaveOutcome> {
  return goingByTheSwitches(deps.switches, deps.log, (switches) => judgeAndStore(db, save, { ...deps, switches }));
}

async function judgeAndStore(db: Database, save: Admitted, deps: PlanWriteDeps): Promise<PlanSaveOutcome> {
  const judged = await db.transaction(async (tx): Promise<GoesOn | PlanSaveOutcome> => {
    const early = await judgeSave(tx, save, deps, { hold: false });
    return early.kind === "goes-on" ? await unfit(tx, early.plan, save) ?? early : early;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
  if (judged.kind !== "goes-on") return judged;

  // By who the caller is to the plan, signed in or not, as today's save of a public preview is charged. A save refused
  // above costs nothing, and one refused below has been charged.
  if (save.reader === "maker" || save.reader === "link") {
    const allowance = deps.budget.charge(save.address, save.bytes, Date.now());
    if (!allowance.ok) {
      return refused(429, "RATE_LIMITED", "Saving is paused for a moment. Your changes stay on this device.", { retryAfterSeconds: allowance.retryAfterSeconds });
    }
  }

  const outcome = await storeUnderTheLock(db, save, deps);
  if (outcome.kind !== "stored") return outcome;

  const { plan, adopted, revision, savedAt, pieces } = outcome;
  const actorUserId = save.caller.user?.id ?? null;
  deps.log.info({
    event: "plan.saved",
    ...(plan.isPublicPreview ? {} : { configId: plan.id }),
    venueId: plan.venue.id, class: planClass(plan), revision, pieces, ...(adopted ? { adopted } : {}), client: save.request.client,
  }, "a plan document was saved");
  // Only now, when it stands: an open planner reads the plan again when it is told of this.
  emit(deps.log, "layout.changed", {
    configId: plan.id,
    revision,
    actorUserId,
    source: actorUserId === null ? "public_batch" : "authenticated_batch",
    at: savedAt.toISOString(),
  });
  return {
    kind: "saved",
    answer: { revision, currentRevision: revision, digest: digestFor(save, save.request.document), savedAt: savedAt.toISOString(), replayed: false },
  };
}

/**
 * What the plan routes are given in place of the closed saving: a plan is made and a save is stored when the switches say
 * so, and the load, the state read and the question whether a plan can be made are told the same switches.
 */
export function documentSaving(db: Database, budget: Pick<GuestSaveBudget, "charge"> = sharedGuestSaveBudget): PlanSaving {
  return {
    save: (admitted, log) => writePlanDocument(db, admitted, { log, budget, switches: readPlanSwitches }),
    // How often plans are made is limited by the routes, which count today's way of making one with it (index.ts).
    make: (request, caller, _address, log) => makeDocumentPlan(db, { request, caller }, { log, switches: readPlanSwitches }),
    open: (log) => goingByTheSwitches(readPlanSwitches, log, (switches) => db.transaction(
      async (tx) => (await switches(tx)).saveRoute === "open", { accessMode: "read only" },
    )),
    switches: readPlanSwitches,
  };
}
