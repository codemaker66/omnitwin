import { and, asc, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import {
  ConfigurationReviewStatusSchema,
  PLAN_DOCUMENT_LIMITS,
  documentFromRows,
  isPlannerEditable,
  planTableNumber,
  studioFurnishes,
  type ConfigurationReviewStatus,
  type PlanClass,
  type PlanDecision,
  type PlanReader,
  type PlanRow,
  type PlanViewReason,
  type PlanWithheldSection,
} from "@omnitwin/types";
import { planHoldsOpaqueGroup } from "@omnitwin/types/plan-held";
import { DINING_TABLE_ASSET_IDS, projectPlanDocument } from "@omnitwin/types/plan-projection";
import type { Database } from "../db/client.js";
import { planDocuments } from "../db/plan-schema.js";
import { configurationClaimSecrets, configurations, placedObjects, spaces, venues } from "../db/schema.js";
import { isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { canOverrideReviewLock, lockHolds } from "../middleware/require-editable-config.js";
import { captureBackgroundError } from "../observability/sentry.js";
import { canTransition, isVenueReviewRole } from "../state-machines/config-review.js";
import { outerColumn } from "../utils/outer-column.js";
import { canManageVenue } from "../utils/query.js";
import { claimSecretMatches, couldBeClaimSecret } from "./configuration-claim-secrets.js";

// ---------------------------------------------------------------------------
// Who a caller is to a plan, and whether a save from them would be accepted
// (T-925, T-926)
//
// The rules a load, a state read and a save all go by, in one place, so that
// the three cannot disagree. Who may open a plan, and which parts of it they
// are shown, is today's rule, read from the plan's own row and from nothing
// else:
//
//   - A public preview (`is_public_preview`) opens for whoever holds its id or
//     code. Its notes and the venue's note with a review go to the browser that
//     made it, known by its claim secret, and to whoever the signed-in read
//     admits.
//   - Any other plan opens for its owner, the floor of its venue and a platform
//     administrator. A plan with no owner is the venue's own (the layouts of an
//     account that has gone, services/offboarding.ts): having no owner never
//     opens a plan.
//
// Whether a save would be accepted is one verdict (planSaveVerdict) over facts
// that one function builds (planSaveFactsOf). The load and the state read
// answer `edit` exactly when it accepts, and the save refuses by it. The
// contract is docs/engineering/studio-bridge.md, sections 3.2, 3.4 and 4.3.
// ---------------------------------------------------------------------------

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type PlanRef = { readonly id: string } | { readonly code: string };

/** A plan's id as an address names it: in either case, and read in small letters, as every document writes it. */
export const PlanIdRefSchema = z.uuid().toLowerCase();

/** Who asks. `claimSecret` is whatever the request presented as one. */
export interface PlanCaller {
  readonly user: JwtUser | null;
  readonly claimSecret: string | null;
}

/** A plan's own row, with its venue and its room, as every rule here reads it. */
export interface PlanRecord {
  readonly id: string;
  readonly code: string | null;
  readonly name: string;
  readonly ownerId: string | null;
  readonly isPublicPreview: boolean;
  /** 1 for a plan whose record is its rows, 2 for one whose record is its document. */
  readonly planFormat: 1 | 2;
  readonly revision: number;
  /** How often words were taken out of the platform's copies of this plan. The count begins at 1. */
  readonly removals: number;
  readonly notesRemovedAt: number;
  readonly guestCount: number;
  readonly reviewStatus: string;
  /** The last note of its review, whoever wrote it: services/plan-review-facts.ts says whether it is the venue's. */
  readonly reviewNote: string | null;
  /** When the plan last went to the venue. Nothing takes it off again, so by itself it does not say the venue has the plan. */
  readonly submittedAt: Date | null;
  /** The plan's own time of change. A save moves it, and so do most moves of its review and a new name. */
  readonly updatedAt: Date;
  /** When the plan's stored document was last saved; null for a plan that has none. Of the statement's own snapshot,
   *  and not held with the plan's row: under `forUpdate` it can be older than the row, and no save goes by it. */
  readonly documentSavedAt: Date | null;
  readonly venue: { readonly id: string; readonly slug: string; readonly name: string };
  readonly space: {
    readonly id: string; readonly venueId: string; readonly slug: string; readonly name: string;
    readonly widthM: string; readonly lengthM: string; readonly heightM: string; readonly floorPlanOutline: unknown;
  };
}

/**
 * A stored value that no writer makes, read from a row: the server's failure, not the request's. It is answered as
 * one, with what could not be read written down, never as the bad request a schema's own error is taken for.
 */
export function storedValue<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const read = schema.safeParse(value);
  if (read.success) return read.data;
  throw new Error(`${what} cannot be read`, { cause: read.error });
}

/** A plan's format as its row holds it, or the server's failure, as above. Said without the plan's id, which opens a public preview. */
export function storedPlanFormat(value: number): 1 | 2 {
  if (value === 1 || value === 2) return value;
  throw new Error("A plan's format cannot be read");
}

/**
 * When the plan was last saved, as the load and the state read both answer it. A plan kept as a document was saved when
 * its document was: the plan's own time is moved by a review too, and being sent is no save. A plan kept as rows has no
 * other time than that, and a plan kept as a document that has none stored is given it as well.
 */
export function planSavedAt(plan: Pick<PlanRecord, "planFormat" | "updatedAt" | "documentSavedAt">): string {
  const ofDocument = plan.planFormat === 2 ? plan.documentSavedAt : null;
  return (ofDocument ?? plan.updatedAt).toISOString();
}

/** A plan's row as it is read, before its format is judged. */
type PlanRowRead = Omit<PlanRecord, "planFormat"> & { readonly planFormat: number };

/**
 * How long a plan's own row is held, to the end of the transaction, and no other table's. `forUpdate`: as whoever writes
 * the plan holds it. `forGuests`: as whoever writes what is kept beside it does, and not the plan itself
 * (services/plan-guests.ts). Two of those wait for each other, and for whoever writes, claims or deletes the plan; a row
 * that only points at the plan is written meanwhile.
 */
type PlanHold = { readonly forUpdate: boolean } | { readonly forGuests: boolean };

function lockOf(hold: PlanHold | undefined): "update" | "no key update" | null {
  if (hold === undefined) return null;
  if ("forGuests" in hold) return hold.forGuests ? "no key update" : null;
  return hold.forUpdate ? "update" : null;
}

async function readPlan(tx: Transaction, ref: PlanRef, hold?: PlanHold): Promise<PlanRowRead | undefined> {
  const named: SQL = "id" in ref ? eq(configurations.id, ref.id) : eq(configurations.shortCode, ref.code);
  // Named columns: the row also holds the plan's picture, hundreds of
  // kilobytes of it, and the event's instructions, which this never answers.
  const found = tx.select({
    id: configurations.id,
    code: configurations.shortCode,
    name: configurations.name,
    ownerId: configurations.userId,
    isPublicPreview: configurations.isPublicPreview,
    planFormat: configurations.planFormat,
    revision: configurations.revision,
    removals: configurations.removals,
    notesRemovedAt: configurations.notesRemovedAt,
    guestCount: configurations.guestCount,
    reviewStatus: configurations.reviewStatus,
    reviewNote: configurations.reviewNote,
    submittedAt: configurations.submittedAt,
    updatedAt: configurations.updatedAt,
    documentSavedAt: sql<Date | null>`(select ${planDocuments.updatedAt} from ${planDocuments} where ${planDocuments.configurationId} = ${outerColumn(configurations.id)})`
      .mapWith(planDocuments.updatedAt),
    venue: { id: venues.id, slug: venues.slug, name: venues.name },
    space: {
      id: spaces.id,
      venueId: spaces.venueId,
      slug: spaces.slug,
      name: spaces.name,
      widthM: spaces.widthM,
      lengthM: spaces.lengthM,
      heightM: spaces.heightM,
      floorPlanOutline: spaces.floorPlanOutline,
    },
  })
    .from(configurations)
    // A venue or a room taken out of use keeps its plans, and they still open,
    // with both as they are kept now (the contract's 3.4), though today's venue
    // and room reads hide them once out of use. Nothing else of the venue is
    // read here.
    .innerJoin(venues, eq(venues.id, configurations.venueId))
    .innerJoin(spaces, eq(spaces.id, configurations.spaceId))
    .where(and(named, isNull(configurations.deletedAt)))
    .limit(1);
  const lock = lockOf(hold);
  const [plan] = lock === null ? await found : await found.for(lock, { of: configurations });
  return plan;
}

/** A plan's pieces as its rows hold them, in the order a document reads them. */
export async function readPieces(tx: Transaction, planId: string): Promise<PlanRow[]> {
  return tx.select({
    id: placedObjects.id,
    assetDefinitionId: placedObjects.assetDefinitionId,
    positionX: placedObjects.positionX,
    positionY: placedObjects.positionY,
    positionZ: placedObjects.positionZ,
    rotationX: placedObjects.rotationX,
    rotationY: placedObjects.rotationY,
    rotationZ: placedObjects.rotationZ,
    scale: placedObjects.scale,
    sortOrder: placedObjects.sortOrder,
    metadata: placedObjects.metadata,
  })
    .from(placedObjects)
    .where(eq(placedObjects.configurationId, planId))
    .orderBy(asc(placedObjects.sortOrder), asc(placedObjects.id));
}

/** Whether the secret presented is the one given to the browser that made this
 *  plan. A plan made before secrets were kept, or claimed since, has none. */
export async function madeThisPlan(tx: Transaction, planId: string, presented: string | null): Promise<boolean> {
  if (!couldBeClaimSecret(presented)) return false;
  const [secret] = await tx.select({ hash: configurationClaimSecrets.secretHash })
    .from(configurationClaimSecrets)
    .where(eq(configurationClaimSecrets.configurationId, planId))
    .limit(1);
  return secret !== undefined && claimSecretMatches(secret.hash, presented);
}

export function planClass(plan: Pick<PlanRecord, "isPublicPreview" | "ownerId">): PlanClass {
  if (plan.isPublicPreview) return "preview";
  return plan.ownerId === null ? "venue" : "owned";
}

/** Who a signed-in caller is to this plan, the first that fits; null for anybody else. */
function accountReader(user: JwtUser | null, plan: Pick<PlanRecord, "venue" | "ownerId">): "venue" | "platform" | "owner" | null {
  if (user === null) return null;
  // canManageVenue also admits a platform administrator, who is told apart from
  // the venue's own floor here: they are shown the same plan, and not always
  // the same people's details later.
  if (canManageVenue({ role: user.role, venueId: user.venueId, platformRole: "none" }, plan.venue.id)) return "venue";
  if (isPlatformAdmin(user)) return "platform";
  return plan.ownerId !== null && user.id === plan.ownerId ? "owner" : null;
}

/** Who this caller is to the plan, or null for whoever may not open it. */
export async function readerOf(
  tx: Transaction, plan: Pick<PlanRecord, "id" | "venue" | "ownerId" | "isPublicPreview">, caller: PlanCaller,
): Promise<PlanReader | null> {
  const account = accountReader(caller.user, plan);
  if (account !== null) return account;
  if (!plan.isPublicPreview) return null;
  return await madeThisPlan(tx, plan.id, caller.claimSecret) ? "maker" : "link";
}

/** A plan found for a caller, or why it is not: said one way by every route that opens one. */
export type PlanOpening =
  | { readonly kind: "open"; readonly plan: PlanRecord; readonly reader: PlanReader }
  | { readonly kind: "not-found" }
  | { readonly kind: "not-yours" };

/**
 * What whoever may not open a plan is told: that it is not theirs, when they are signed in, and otherwise only that it
 * was not found, which is what is said of a plan that does not exist. So nobody without an account learns that a
 * private plan is there.
 */
export function notOpenTo(caller: PlanCaller): Exclude<PlanOpening, { readonly kind: "open" }> {
  return { kind: caller.user === null ? "not-found" : "not-yours" };
}

/**
 * Finds a plan for a caller, or says why not. The load, the state read, a save's admission and the save itself all
 * come this way; the save holds the plan's row from here to its end.
 *
 * Who may open a plan is decided by its venue, so its room must be one of that venue's, as every writer of a plan
 * makes it: the database does not hold the two together. A plan whose room is another venue's opens for nobody, and
 * neither does one whose format this version does not know, which a later one may write while this one still answers
 * beside it. Each is the server's failure, and the room is named in it. Both are judged after the reader: whoever could
 * not have opened the plan is told only that, and never by a failure that the plan is there.
 */
export async function openPlanFor(
  tx: Transaction, ref: PlanRef, caller: PlanCaller, hold?: PlanHold,
): Promise<PlanOpening> {
  const plan = await readPlan(tx, ref, hold);
  if (plan === undefined) return { kind: "not-found" };
  const reader = await readerOf(tx, plan, caller);
  if (reader === null) return notOpenTo(caller);
  if (plan.space.venueId !== plan.venue.id) throw new Error(`Room ${plan.space.id} is not one of venue ${plan.venue.id}'s rooms`);
  return { kind: "open", plan: { ...plan, planFormat: storedPlanFormat(plan.planFormat) }, reader };
}

const NOT_YOURS = { error: "This plan is not open to your account.", code: "PLAN_NOT_YOURS" } as const;
const NOT_FOUND = { error: "This plan was not found.", code: "PLAN_NOT_FOUND" } as const;
const NOT_FOUND_SIGNED_OUT = {
  error: "This plan was not found. If it is saved to an account, sign in to open it.",
  code: "PLAN_NOT_FOUND",
} as const;

/** The answer to a caller for whom a plan was not opened: one status and one body for the load, the state read and a save. */
export function planNotOpenedAnswer(
  kind: "not-found" | "not-yours", user: JwtUser | null,
): { readonly status: 403 | 404; readonly body: { readonly error: string; readonly code: "PLAN_NOT_YOURS" | "PLAN_NOT_FOUND" } } {
  if (kind === "not-yours") return { status: 403, body: NOT_YOURS };
  return { status: 404, body: user === null ? NOT_FOUND_SIGNED_OUT : NOT_FOUND };
}

/** The parts this class of reader is not shown, whether or not the plan has them. */
export function withheldFor(reader: PlanReader): readonly PlanWithheldSection[] {
  return reader === "link" ? ["notes", "brief"] : [];
}

/** Whether this caller may take the plan back from review, by today's route. */
export function canWithdraw(status: ConfigurationReviewStatus, user: JwtUser | null, reader: PlanReader): boolean {
  if (user === null || reader === "maker" || reader === "link") return false;
  return canTransition(status, "withdrawn", reader === "owner" ? "client" : user.role);
}

/**
 * Whether this caller may give out links that only show this plan, and see and stop the ones there are: whoever made it
 * while it is nobody's, its owner, and the venue's team for a plan that is the venue's own. The venue reads a client's
 * plan and does not hand it on, a hallkeeper reads, and so does a platform administrator. Whoever has a plan only by its
 * link has nothing to give out.
 */
export function canShare(plan: Pick<PlanRecord, "isPublicPreview" | "ownerId">, user: JwtUser | null, reader: PlanReader): boolean {
  if (reader === "maker") return true;
  if (user === null || reader === "link") return false;
  if (plan.ownerId !== null) return plan.ownerId === user.id;
  return planClass(plan) === "venue" && reader === "venue" && isVenueReviewRole(user.role);
}

// --- Whether a save would be accepted --------------------------------------

/** The switches (contract 8.5): whether plans are saved and made, which row plans may become document plans, whether a plan is sent to its venue, and whether guests are kept with one. */
export interface PlanSwitches {
  readonly saveRoute: "closed" | "open";
  readonly adoption: "closed" | "named" | "open";
  /** The plans adoption is open to while it is `named`. */
  readonly adoptionPlanIds: ReadonlySet<string>;
  /** Its own act: closing the save route does not close it. */
  readonly sendRoute: "closed" | "open";
  /** Whether guests' names and needs are saved with a plan, and shown. */
  readonly guestsRoute: "closed" | "open";
}

/** Everything closed: what every transaction is told until an operator opens a switch, and whenever the switches cannot be read. */
export const SWITCHES_CLOSED: PlanSwitches = Object.freeze({ saveRoute: "closed", adoption: "closed", adoptionPlanIds: new Set<string>(), sendRoute: "closed", guestsRoute: "closed" });

/** How a transaction learns the switches, in its own snapshot. */
export type ReadPlanSwitches = (tx: Transaction) => Promise<PlanSwitches>;

/** The switches cannot be read, and asking again will not help: what holds them is not there, may not be read or is damaged. */
export class SwitchesUnreadable extends Error {
  constructor(readonly sqlState: string, cause: unknown) {
    super(`The switches that open saving, sending and keeping guests cannot be read (SQLSTATE ${sqlState})`, { cause });
    this.name = "SwitchesUnreadable";
  }
}

/**
 * Does what goes by the switches, and does it again as with all of them closed when they cannot be read, so that a plan still
 * opens to look at, and a save, a new plan or a send is refused as not open and stays on its device. The whole of it is
 * done again, because the read that failed ended its transaction. An answer of 500 reached error monitoring by itself;
 * this does not, so it is reported here, and said in the log once.
 */
export async function goingByTheSwitches<T>(switches: ReadPlanSwitches, log: FastifyBaseLogger, work: (switches: ReadPlanSwitches) => Promise<T>): Promise<T> {
  try {
    return await work(switches);
  } catch (error) {
    if (!(error instanceof SwitchesUnreadable)) throw error;
    captureBackgroundError(error, { "plan.switches": "unreadable" });
    log.error({ event: "plan.switches_unreadable", sqlState: error.sqlState }, "the switches that open saving, sending and keeping guests cannot be read, so all of them are closed");
    return work(() => Promise.resolve(SWITCHES_CLOSED));
  }
}

export interface PlanSaveFacts {
  readonly planId: string;
  readonly format: 1 | 2;
  readonly switches: PlanSwitches;
  /** Whether Studio furnishes the plan's room, asked of the room and never read from a view reason. */
  readonly furnished: boolean;
  /** Whether a row plan may be adopted as it stands: somebody's plan, by rows that allow it (rowPlanAdoptable). False, with no row read, whenever the verdict cannot depend on them. */
  readonly adoptable: boolean;
  readonly reviewStatus: ConfigurationReviewStatus;
  /** Today's review lock, for this caller. */
  readonly reviewHolds: boolean;
}

export type PlanSaveVerdict =
  | { readonly accept: true }
  | { readonly accept: false; readonly code: "SAVING_NOT_OPEN" | "ROOM_NOT_FURNISHED" | "CONFIG_LOCKED"; readonly viewReason: PlanViewReason };

const REVIEW_REASONS: Readonly<Record<ConfigurationReviewStatus, PlanViewReason | null>> = {
  draft: null,
  changes_requested: null,
  rejected: null,
  withdrawn: null,
  submitted: "sent",
  under_review: "in-review",
  approved: "approved",
  archived: "archived",
};

/** Whether adoption is open to this plan. */
function adoptionOpenTo(switches: PlanSwitches, planId: string): boolean {
  return switches.adoption === "open" || (switches.adoption === "named" && switches.adoptionPlanIds.has(planId));
}

/**
 * Whether a save of this plan from this caller would be accepted now, and if not, why: once as the refusal's code and
 * once as the reason a reader is shown. The two are in different orders on purpose.
 *
 * The code names what stops the save whoever asks before it names the review lock (contract 4.3, step 5), so that
 * nobody is offered a choice that cannot work: the save route closed, a room Studio does not furnish, a row plan
 * adoption is closed to. A row plan that cannot be adopted as it stands is refused as one adoption is closed to; it
 * has no code of its own. The reason shown names the review first (3.4), then the room, and last that saving is not
 * open.
 */
export function planSaveVerdict(facts: PlanSaveFacts): PlanSaveVerdict {
  // The review lock is today's: it never holds the venue's own admin or a platform administrator.
  const review = facts.reviewHolds ? REVIEW_REASONS[facts.reviewStatus] : null;
  const routeClosed = facts.switches.saveRoute === "closed";
  const notAdopted = facts.format === 1 && !(adoptionOpenTo(facts.switches, facts.planId) && facts.adoptable);
  const code = routeClosed ? "SAVING_NOT_OPEN"
    : !facts.furnished ? "ROOM_NOT_FURNISHED"
    : notAdopted ? "SAVING_NOT_OPEN"
    : review !== null ? "CONFIG_LOCKED"
    : null;
  if (code === null) return { accept: true };
  return { accept: false, code, viewReason: review ?? (facts.furnished ? "saving-not-open" : "room-not-furnished") };
}

/** What a read of the rows says of a plan that is not adopted: a number that was replaced, and a note no document can hold. */
const KEEPS_FROM_ADOPTION: ReadonlySet<PlanDecision["kind"]> = new Set(["number-replaced", "note-unreadable"]);

/** The name on a piece's row, as the venue's sheet reads it: text, or null where the row has none. */
function nameOnRow(details: unknown): string | null {
  const name = typeof details === "object" && details !== null && "displayLabel" in details ? details.displayLabel : null;
  return typeof name === "string" ? name : null;
}

/**
 * Whether a row plan may become a document plan as it stands. It may not when it has more pieces than a save may hold
 * (contract 1.10); when the read had to replace a stored number, because the plan is then not as stored; when a piece
 * holds a note no document can hold, because nobody in Studio is shown it, and once the plan is adopted the planner that
 * shows it can no longer change it; and when its document names a group under an opaque id, because no copy the server
 * keeps may store one yet (contract section 10). The last is asked of the document, as whatever stores it asks: a stored
 * group may itself be written so, and the read then reports nothing.
 *
 * Nor may it when a piece's name would change. The rows that a save which changes nothing writes are compared with the rows as they are,
 * letter for letter, because the venue's sheet prints these names and rings the table that an allergy note names. So a
 * plan whose dining tables wear no name stays with the older planner: the number people saw beside such a table was
 * worked out on their screen, and Studio's goes by an order nobody saw (1.8). And a piece that is no dining table and
 * wears a table's number keeps the plan out though the number is free: Studio does not show it, and would give the
 * number to the next dining table that is added.
 */
export function rowPlanAdoptable(rows: readonly PlanRow[], planId: string): boolean {
  if (rows.length > PLAN_DOCUMENT_LIMITS.pieces) return false;
  const read = documentFromRows(rows, planId);
  if (read.decisions.some(({ kind }) => KEEPS_FROM_ADOPTION.has(kind)) || planHoldsOpaqueGroup(read.document)) return false;
  const written = new Map(projectPlanDocument(read.stored).map(({ id, metadata }) => [id, nameOnRow(metadata)]));
  return rows.every(({ id, assetDefinitionId, metadata }) => {
    const name = nameOnRow(metadata);
    return name === written.get(id.toLowerCase()) && (planTableNumber(name) === null || DINING_TABLE_ASSET_IDS.has(assetDefinitionId.toLowerCase()));
  });
}

/**
 * The facts a verdict is given, and the only place they are built: the load, the state read and the writer each call
 * it in their own transaction, so the three cannot disagree. The plan's rows are read only when the verdict can depend
 * on them: for a row plan, in a furnished room, with the save route open and adoption open to this plan. `rows` is
 * for a caller that has already read them in this transaction.
 *
 * A visitor's row plan, a public preview that belongs to nobody yet, is not adopted, whatever the switch says and
 * whoever saves it: the older planner, where its maker has it open, would no longer save what they do in it. Taken into
 * an account, from either planner, it is a plan like any other and is adopted like one.
 */
export async function planSaveFactsOf(
  tx: Transaction, plan: PlanRecord, caller: PlanCaller, reader: PlanReader, switches: PlanSwitches, rows?: readonly PlanRow[],
): Promise<PlanSaveFacts> {
  const status = storedValue(ConfigurationReviewStatusSchema, plan.reviewStatus, "A plan's review status");
  const { user } = caller;
  const reviewHolds = user !== null && (reader === "venue" || reader === "platform" || reader === "owner")
    ? lockHolds(user, plan.venue.id, status)
    : !isPlannerEditable(status);
  const furnished = studioFurnishes(plan.venue.slug, plan.space.slug);
  const asked = plan.planFormat === 1 && !plan.isPublicPreview && furnished && switches.saveRoute === "open" && adoptionOpenTo(switches, plan.id);
  const adoptable = asked && rowPlanAdoptable(rows ?? await readPieces(tx, plan.id), plan.id);
  return { planId: plan.id, format: plan.planFormat, switches, furnished, adoptable, reviewStatus: status, reviewHolds };
}

/** Whether a review leaves this caller free to change the plan, by the lock's own rule. Whoever it does reads the plan as its venue's or the platform's (accountReader), never by a link. */
export function changesUnderReview(plan: Pick<PlanRecord, "venue">, user: JwtUser | null): boolean {
  return user !== null && canOverrideReviewLock(user, plan.venue.id);
}

/** What a reader is told of whether they may change the plan now. */
export interface PlanAccessNow {
  readonly mode: "edit" | "view";
  /** Why only to look at; null exactly when the plan may be changed. */
  readonly viewReason: PlanViewReason | null;
  readonly withheld: readonly PlanWithheldSection[];
}

/**
 * The `access` a load and a state read answer with, and the review status it was judged by: `edit` exactly when a
 * save from this caller would be accepted now, by the one verdict over the one builder of its facts.
 */
export async function planAccessOf(
  tx: Transaction, plan: PlanRecord, caller: PlanCaller, reader: PlanReader, switches: PlanSwitches, rows?: readonly PlanRow[],
): Promise<{ readonly access: PlanAccessNow; readonly reviewStatus: ConfigurationReviewStatus }> {
  const facts = await planSaveFactsOf(tx, plan, caller, reader, switches, rows);
  const verdict = planSaveVerdict(facts);
  const withheld = withheldFor(reader);
  return {
    reviewStatus: facts.reviewStatus,
    access: verdict.accept
      ? { mode: "edit", viewReason: null, withheld }
      : { mode: "view", viewReason: verdict.viewReason, withheld },
  };
}
