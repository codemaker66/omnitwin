import { and, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import {
  FloorPlanOutlineSchema,
  PLAN_BODY_LIMIT_BYTES,
  PLAN_DOCUMENT_LIMITS,
  PLAN_ENVELOPE_SCHEMA,
  READABLE_PLAN_DOCUMENTS,
  StoredPlanDocumentV1Schema,
  documentFromRows,
  planDocumentDigest,
  planDocumentShown,
  type ConfigurationReviewStatus,
  type PlanDecision,
  type PlanDocumentV1,
  type PlanEnvelopeV1,
  type PlanReader,
  type PlanRow,
  type StoredPlanDocumentV1,
  type UnfitValue,
} from "@omnitwin/types";
import { planBriefGuests } from "@omnitwin/types/plan-brief";
import { travelFromStored } from "@omnitwin/types/plan-held";
import type { Database } from "../db/client.js";
import { planDocuments } from "../db/plan-schema.js";
import { configurations, placedObjects } from "../db/schema.js";
import {
  canShare,
  canWithdraw,
  changesUnderReview,
  openPlanFor,
  planAccessOf,
  planClass,
  planSavedAt,
  readPieces,
  storedValue,
  type PlanAccessNow,
  type PlanCaller,
  type PlanOpening,
  type PlanRecord,
  type PlanRef,
  type ReadPlanSwitches,
  type Transaction,
} from "./plan-access.js";
import { mayClaim } from "./plan-claim.js";
import { readPlanGuests, type PlanGuestsRead } from "./plan-guests.js";
import { hoursUntilRemoved } from "./plan-keep.js";
import { venueNoteOf } from "./plan-review-facts.js";
import { takesEnquiries } from "./enquiry-venues.js";
import { planEnquiryVerdict, planSendFactsOf, planSendVerdict, type PlanSendFacts } from "./plan-send-verdict.js";
import { answeredAtOf, approvedVersionOf, enquirySentOf, planSentOf, type PlanSent } from "./plan-sent.js";

// ---------------------------------------------------------------------------
// Opening a plan (T-925)
//
// One read for every kind of plan and every kind of reader. Who may open a
// plan, which parts of it they are shown and whether they may change it are
// the rules every route of a plan goes by, in services/plan-access.ts.
//
// Somebody signed in who may not open a plan is told so. Nobody signed in is
// told only that no plan was found, which a plan that is not there answers
// too, so an id or a code never says whether a private plan exists.
//
// A plan's record is its rows or, once it has been saved as one, its document,
// as the plan's own format says. A document plan is answered from its stored
// document, to the last digit, and never from its rows, which are a copy for
// the older readers: in the older words, to their columns' decimals, and
// without the table sets and the rigid groups. Only a piece's note is read
// from its row, where it is kept so that it can be removed.
//
// Everything is read in one read-only snapshot of the database, so a save that
// lands during the read is wholly in the answer or wholly out of it.
// ---------------------------------------------------------------------------

export type PlanLoad =
  /** `guestsUnreadable`: the plan has guests, one of them cannot be read, and none is shown. */
  | { readonly kind: "opened"; readonly envelope: PlanEnvelopeV1; readonly unfit: readonly UnfitValue[]; readonly guestsUnreadable: boolean }
  | Exclude<PlanOpening, { readonly kind: "open" }>;

/** A document plan's document as it is stored, and what each of the plan's rows holds as its note, whatever it is: every row is named. */
export interface HeldDocument { readonly document: unknown; readonly notes: ReadonlyMap<string, unknown> }

/** What a plan's record holds: a row plan's rows, or a document plan's document. */
type HeldPlan =
  | { readonly format: 1; readonly rows: readonly PlanRow[] }
  | ({ readonly format: 2 } & HeldDocument);

/** What one snapshot of the database holds of a plan, for the caller it was opened for. */
interface PlanRead {
  readonly kind: "open";
  readonly plan: PlanRecord;
  readonly reader: PlanReader;
  readonly held: HeldPlan;
  readonly access: PlanAccessNow;
  readonly reviewStatus: ConfigurationReviewStatus;
  /** Whether a claim with what this caller presents would be taken now. */
  readonly claim: boolean;
  readonly removedAfterHours: number | null;
  /** Which send from this caller would be taken now, if any: the rules the sends themselves refuse by. */
  readonly send: PlanEnvelopeV1["access"]["can"]["send"];
  readonly answeredAt: string | null;
  readonly sent: PlanSent;
  readonly approvedVersion: number | null;
  readonly enquiry: PlanEnvelopeV1["enquiry"];
  /** Their names, or which seats are taken, as far as this reader is shown them. */
  readonly guestCards: PlanGuestsRead;
}

/** A room's measure as stored, or the server's failure, as storedValue's is: a numeric column also holds NaN, which no
 *  writer makes and which the answer would carry as a null that no reader takes. */
function storedMeasure(value: string, what: string): number {
  const measure = Number(value);
  if (Number.isFinite(measure)) return measure;
  throw new Error(`${what} cannot be read`);
}

/** A plan as a failure names it in the log. A public preview's id opens it, so that is not written. */
function planInLog(plan: PlanRecord): string {
  return plan.isPublicPreview ? `A public preview at venue ${plan.venue.id}` : `Plan ${plan.id}`;
}

/**
 * A document plan whose stored document is not there or cannot be read. The load leaves it as the server's failure; a
 * save, which would otherwise be sent for ever, answers it as a plan that cannot be saved. The message names where the
 * document cannot be read and by which rule, never what stands there.
 */
export class StoredPlanUnreadable extends Error {}

/** A document plan's record, read in the caller's transaction: the one way the load and the save read it. */
export async function readHeldDocument(tx: Transaction, plan: PlanRecord): Promise<HeldDocument> {
  const [stored] = await tx.select({ document: planDocuments.document })
    .from(planDocuments)
    .where(eq(planDocuments.configurationId, plan.id))
    .limit(1);
  // The database does not hold the two together. An empty plan, or the rows, would pass for the plan and be saved over it.
  if (stored === undefined) throw new StoredPlanUnreadable(`${planInLog(plan)} is kept as a document and has none stored`);
  const notes = await tx.select({ id: placedObjects.id, note: sql<unknown>`${placedObjects.metadata} -> 'notes'` })
    .from(placedObjects)
    .where(eq(placedObjects.configurationId, plan.id));
  return { document: stored.document, notes: new Map(notes.map(({ id, note }) => [id, note])) };
}

async function readHeld(tx: Transaction, plan: PlanRecord): Promise<HeldPlan> {
  if (plan.planFormat === 1) return { format: 1, rows: await readPieces(tx, plan.id) };
  return { format: 2, ...await readHeldDocument(tx, plan) };
}

/** The failure of something of a plan that its schema cannot read: where, and by which rule, never what stands there. */
export function planUnreadable(plan: PlanRecord, what: string, error: z.ZodError): StoredPlanUnreadable {
  const where = error.issues.slice(0, 5).map(({ path, code }) => `${path.map(String).join(".")} (${code})`);
  return new StoredPlanUnreadable(`${planInLog(plan)} has ${what} that cannot be read, at ${where.join(", ")}`);
}

/** A stored document as its schema reads it, or the server's failure. */
export function storedDocument(plan: PlanRecord, document: unknown): StoredPlanDocumentV1 {
  const read = StoredPlanDocumentV1Schema.safeParse(document);
  if (read.success) return read.data;
  throw planUnreadable(plan, "a stored document", read.error);
}

/** A plan's room as an answer says it and as a version of the plan keeps it, or the server's failure. */
export function planRoom({ space }: PlanRecord): PlanEnvelopeV1["space"] {
  return {
    id: space.id,
    slug: space.slug,
    name: space.name,
    widthM: storedMeasure(space.widthM, `The width of room ${space.id}`),
    lengthM: storedMeasure(space.lengthM, `The length of room ${space.id}`),
    heightM: storedMeasure(space.heightM, `The height of room ${space.id}`),
    // Every writer of an outline holds it to three points or more. One that
    // is not is the room's to put right, so the room is named in the log.
    floorPlanOutline: storedValue(FloorPlanOutlineSchema, space.floorPlanOutline, `The outline of room ${space.id}`),
  };
}

/** The document a reader who is shown notes is given, with what it does not carry as stored. */
interface PlanDocumentRead {
  readonly document: PlanDocumentV1;
  readonly decisions: readonly PlanDecision[];
  readonly unfit: readonly UnfitValue[];
}

function documentOf(plan: PlanRecord, held: HeldPlan): PlanDocumentRead {
  if (held.format === 1) return documentFromRows(held.rows, plan.id);
  const document = travelFromStored(storedDocument(plan, held.document), (id) => held.notes.get(id));
  // A stored document holds nothing its schema does not, so the one thing it can fail to carry is a note.
  const unreadable = document.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])])
    .filter(({ noteHeld }) => noteHeld === true)
    .map(({ id }) => id);
  return {
    document,
    decisions: unreadable.map((id) => ({ id, kind: "note-unreadable", field: "notes" })),
    unfit: unreadable.map((pieceId) => ({ pieceId, field: "notes" })),
  };
}

/**
 * How many guests whoever is not shown the event may be told. Where the room has no number of its own, the plan's is the
 * one that its event gives (plan-document-write.ts), so it says something of an event that is kept from them. They are
 * told 0, as of a plan nobody gave a number.
 */
function guestsBesideTheEvent(guestCount: number, { counts, brief }: Pick<StoredPlanDocumentV1, "counts" | "brief">): number {
  return counts.plannedGuests === null && planBriefGuests(brief) !== null ? 0 : guestCount;
}

/**
 * The same number for the older routes, which answer a plan's own row to anyone who has its link. It is read in one
 * statement with the document that says whose it is: a save between two would give away the event's number by a document
 * that no longer has it. Of a document that cannot be read nothing is known, and nothing is told. A plan of the older
 * planner has no such event, and its own row says it.
 */
export async function guestsByLink(db: Database, row: Pick<typeof configurations.$inferSelect, "id" | "planFormat" | "guestCount">): Promise<number> {
  if (row.planFormat === 1) return row.guestCount;
  const [plan] = await db.select({ guestCount: configurations.guestCount, document: planDocuments.document })
    .from(configurations)
    .leftJoin(planDocuments, eq(planDocuments.configurationId, configurations.id))
    .where(and(eq(configurations.id, row.id), isNull(configurations.deletedAt)))
    .limit(1);
  const read = StoredPlanDocumentV1Schema.safeParse(plan?.document);
  return plan !== undefined && read.success ? guestsBesideTheEvent(plan.guestCount, read.data) : 0;
}

function envelopeFor({ plan, reader, held, access, reviewStatus, claim, removedAfterHours, send, answeredAt, sent, approvedVersion, enquiry, guestCards }: PlanRead, caller: PlanCaller): Extract<PlanLoad, { kind: "opened" }> {
  const byLink = reader === "link";
  const read = documentOf(plan, held);
  const document = planDocumentShown(read.document, access.withheld);
  // A reader who is not shown notes is not told that a note could not be read either: to them it is withheld.
  const decisions = read.decisions.filter(({ kind }) => !byLink || kind !== "note-unreadable");
  return {
    kind: "opened",
    unfit: read.unfit,
    guestsUnreadable: guestCards.unreadable,
    envelope: {
      envelope: PLAN_ENVELOPE_SCHEMA,
      plan: {
        id: plan.id,
        code: plan.code,
        name: plan.name,
        class: planClass(plan),
        format: plan.planFormat,
        removals: plan.removals,
        revision: plan.revision,
        guestCount: access.withheld.includes("brief") ? guestsBesideTheEvent(plan.guestCount, read.document) : plan.guestCount,
        savedAt: planSavedAt(plan),
        removedAfterHours,
      },
      venue: plan.venue,
      space: planRoom(plan),
      access: {
        as: reader,
        mode: access.mode,
        viewReason: access.viewReason,
        withheld: [...access.withheld],
        can: {
          claim, send, withdraw: canWithdraw(reviewStatus, caller.user, reader),
          share: canShare(plan, caller.user, reader), changeUnderReview: changesUnderReview(plan, caller.user),
        },
      },
      review: {
        status: reviewStatus,
        note: byLink ? null : venueNoteOf(reviewStatus, plan.reviewNote),
        answeredAt,
        ...sent,
        approvedVersion,
      },
      enquiry,
      basis: "live",
      limits: {
        pieces: PLAN_DOCUMENT_LIMITS.pieces,
        bodyBytes: byLink || reader === "maker" ? PLAN_BODY_LIMIT_BYTES.byLink : PLAN_BODY_LIMIT_BYTES.general,
        schemas: [...READABLE_PLAN_DOCUMENTS],
      },
      document,
      digest: planDocumentDigest(document),
      decisions,
      // For a page from before guests were kept with a plan, which refuses anything else here (plan-envelope.ts).
      guests: null,
      guestCards: guestCards.guests,
      serverNow: new Date().toISOString(),
    },
  };
}

/** What this caller may send the plan as: for the venue to review it, or, from the browser that made it and with nobody it belongs to, with an enquiry. */
async function sendFrom(tx: Transaction, plan: PlanRecord, reader: PlanReader, facts: PlanSendFacts): Promise<PlanRead["send"]> {
  if (planSendVerdict(facts).accept) return "review";
  return planEnquiryVerdict({ ...facts, reader }).accept && await takesEnquiries(tx, plan.venue) ? "enquiry" : null;
}

/** Opens a plan for a caller, or says why not. Changes no plan. `readSwitches` says what saving, sending and keeping guests are open to, in the same snapshot. */
export async function loadPlan(db: Database, ref: PlanRef, caller: PlanCaller, readSwitches: ReadPlanSwitches): Promise<PlanLoad> {
  const read = await db.transaction(async (tx): Promise<PlanRead | Exclude<PlanOpening, { readonly kind: "open" }>> => {
    const opening = await openPlanFor(tx, ref, caller);
    if (opening.kind !== "open") return opening;
    const { plan, reader } = opening;
    const held = await readHeld(tx, plan);
    const switches = await readSwitches(tx);
    const now = await planAccessOf(tx, plan, caller, reader, switches, held.format === 1 ? held.rows : undefined);
    return {
      kind: "open", plan, reader, held, ...now,
      claim: await mayClaim(tx, plan, reader, caller),
      removedAfterHours: planClass(plan) === "preview" ? await hoursUntilRemoved(tx, plan.id) : null,
      send: await sendFrom(tx, plan, reader, planSendFactsOf(plan, caller.user, switches, now.reviewStatus)),
      answeredAt: await answeredAtOf(tx, plan, reader, now.reviewStatus),
      sent: await planSentOf(tx, plan, reader, now.reviewStatus),
      approvedVersion: await approvedVersionOf(tx, plan, reader),
      enquiry: await enquirySentOf(tx, plan, reader),
      guestCards: await readPlanGuests(tx, plan, caller, reader, switches, new Date()),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  return read.kind === "open" ? envelopeFor(read, caller) : read;
}
