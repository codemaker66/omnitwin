import { and, asc, eq, isNull, type SQL } from "drizzle-orm";
import type { z } from "zod";
import {
  ConfigurationReviewStatusSchema,
  FloorPlanOutlineSchema,
  PLAN_BODY_LIMIT_BYTES,
  PLAN_DOCUMENT_LIMITS,
  PLAN_ENVELOPE_SCHEMA,
  READABLE_PLAN_DOCUMENTS,
  documentFromRows,
  isPlannerEditable,
  planDocumentDigest,
  studioFurnishes,
  withNotesWithheld,
  type ConfigurationReviewStatus,
  type PlanClass,
  type PlanEnvelopeV1,
  type PlanReader,
  type PlanRow,
  type PlanViewReason,
  type UnfitValue,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurationClaimSecrets, configurations, placedObjects, spaces, venues } from "../db/schema.js";
import { isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { lockHolds } from "../middleware/require-editable-config.js";
import { canTransition } from "../state-machines/config-review.js";
import { canManageVenue } from "../utils/query.js";
import { claimSecretMatches } from "./configuration-claim-secrets.js";

// ---------------------------------------------------------------------------
// Opening a plan (T-925)
//
// One read for every kind of plan and every kind of reader. Who may open a
// plan, and which parts of it they are shown, is today's rule, read from the
// plan's own row and from nothing else:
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
// Somebody signed in who may not open a plan is told so. Nobody signed in is
// told only that no plan was found, which a plan that is not there answers
// too, so an id or a code never says whether a private plan exists.
//
// Everything is read in one read-only snapshot of the database, so a save that
// lands during the read is wholly in the answer or wholly out of it.
// ---------------------------------------------------------------------------

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type PlanRef = { readonly id: string } | { readonly code: string };

/** Who asks. `claimSecret` is whatever the request presented as one. */
export interface PlanCaller {
  readonly user: JwtUser | null;
  readonly claimSecret: string | null;
}

export type PlanLoad =
  | { readonly kind: "opened"; readonly envelope: PlanEnvelopeV1; readonly unfit: readonly UnfitValue[] }
  | { readonly kind: "not-yours" }
  | { readonly kind: "not-found" };

async function readPlan(tx: Transaction, ref: PlanRef) {
  const named: SQL = "id" in ref ? eq(configurations.id, ref.id) : eq(configurations.shortCode, ref.code);
  // Named columns: the row also holds the plan's picture, hundreds of
  // kilobytes of it, and the event's instructions, which this never answers.
  const [plan] = await tx.select({
    id: configurations.id,
    code: configurations.shortCode,
    name: configurations.name,
    ownerId: configurations.userId,
    isPublicPreview: configurations.isPublicPreview,
    revision: configurations.revision,
    guestCount: configurations.guestCount,
    reviewStatus: configurations.reviewStatus,
    reviewNote: configurations.reviewNote,
    updatedAt: configurations.updatedAt,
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
  return plan;
}

type PlanRecord = NonNullable<Awaited<ReturnType<typeof readPlan>>>;

async function readPieces(tx: Transaction, planId: string): Promise<PlanRow[]> {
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
async function madeThisPlan(tx: Transaction, planId: string, presented: string | null): Promise<boolean> {
  if (presented === null || presented.length < 16 || presented.length > 256) return false;
  const [secret] = await tx.select({ hash: configurationClaimSecrets.secretHash })
    .from(configurationClaimSecrets)
    .where(eq(configurationClaimSecrets.configurationId, planId))
    .limit(1);
  return secret !== undefined && claimSecretMatches(secret.hash, presented);
}

function planClass(plan: Pick<PlanRecord, "isPublicPreview" | "ownerId">): PlanClass {
  if (plan.isPublicPreview) return "preview";
  return plan.ownerId === null ? "venue" : "owned";
}

/** Who a signed-in caller is to this plan, the first that fits; null for anybody else. */
function accountReader(user: JwtUser | null, plan: PlanRecord): "venue" | "platform" | "owner" | null {
  if (user === null) return null;
  // canManageVenue also admits a platform administrator, who is told apart from
  // the venue's own floor here: they are shown the same plan, and not always
  // the same people's details later.
  if (canManageVenue({ role: user.role, venueId: user.venueId, platformRole: "none" }, plan.venue.id)) return "venue";
  if (isPlatformAdmin(user)) return "platform";
  return plan.ownerId !== null && user.id === plan.ownerId ? "owner" : null;
}

async function readerOf(tx: Transaction, plan: PlanRecord, caller: PlanCaller): Promise<PlanReader | null> {
  const account = accountReader(caller.user, plan);
  if (account !== null) return account;
  if (!plan.isPublicPreview) return null;
  return await madeThisPlan(tx, plan.id, caller.claimSecret) ? "maker" : "link";
}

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

/**
 * Why this caller may only look at the plan. The review lock is today's: it
 * never holds the venue's own admin or a platform administrator. After it
 * comes the room, and last that no save of a document is open to anyone yet,
 * so every plan is answered to look at until one is.
 */
function viewReason(plan: PlanRecord, status: ConfigurationReviewStatus, user: JwtUser | null, reader: PlanReader): PlanViewReason {
  const held = user !== null && (reader === "venue" || reader === "platform" || reader === "owner")
    ? lockHolds(user, plan.venue.id, status)
    : !isPlannerEditable(status);
  const review = held ? REVIEW_REASONS[status] : null;
  if (review !== null) return review;
  return studioFurnishes(plan.venue.slug, plan.space.slug) ? "saving-not-open" : "room-not-furnished";
}

/** Whether this caller may take the plan back from review, by today's route. */
function canWithdraw(status: ConfigurationReviewStatus, user: JwtUser | null, reader: PlanReader): boolean {
  if (user === null || reader === "maker" || reader === "link") return false;
  return canTransition(status, "withdrawn", reader === "owner" ? "client" : user.role);
}

/**
 * A stored value that no writer makes, read from a row: the server's failure, not the request's. It is answered as
 * one, with what could not be read written down, never as the bad request a schema's own error is taken for.
 */
function storedValue<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const read = schema.safeParse(value);
  if (read.success) return read.data;
  throw new Error(`${what} cannot be read`, { cause: read.error });
}

/** A room's measure as stored, or the server's failure, as above: a numeric column also holds NaN, which no writer
 *  makes and which the answer would carry as a null that no reader takes. */
function storedMeasure(value: string, what: string): number {
  const measure = Number(value);
  if (Number.isFinite(measure)) return measure;
  throw new Error(`${what} cannot be read`);
}

function envelopeFor(plan: PlanRecord, rows: readonly PlanRow[], caller: PlanCaller, reader: PlanReader): Extract<PlanLoad, { kind: "opened" }> {
  // Who may open the plan is decided by its venue, so its room must be one of
  // that venue's, as every writer of a plan makes it: the database does not
  // hold the two together. Another venue's room is never shown as this one's.
  if (plan.space.venueId !== plan.venue.id) throw new Error(`Room ${plan.space.id} is not one of venue ${plan.venue.id}'s rooms`);
  const byLink = reader === "link";
  const status = storedValue(ConfigurationReviewStatusSchema, plan.reviewStatus, "A plan's review status");
  const read = documentFromRows(rows, plan.id);
  const document = byLink ? withNotesWithheld(read.document) : read.document;
  // A reader who is not shown notes is not told that a note could not be read either: to them it is withheld.
  const decisions = read.decisions.filter(({ kind }) => !byLink || kind !== "note-unreadable");
  return {
    kind: "opened",
    unfit: read.unfit,
    envelope: {
      envelope: PLAN_ENVELOPE_SCHEMA,
      plan: {
        id: plan.id,
        code: plan.code,
        name: plan.name,
        class: planClass(plan),
        // Every plan's record is its rows until a document can be saved, and
        // nothing counts removed words before then.
        format: 1,
        removals: 0,
        revision: plan.revision,
        guestCount: plan.guestCount,
        savedAt: plan.updatedAt.toISOString(),
      },
      venue: plan.venue,
      space: {
        id: plan.space.id,
        slug: plan.space.slug,
        name: plan.space.name,
        widthM: storedMeasure(plan.space.widthM, `The width of room ${plan.space.id}`),
        lengthM: storedMeasure(plan.space.lengthM, `The length of room ${plan.space.id}`),
        heightM: storedMeasure(plan.space.heightM, `The height of room ${plan.space.id}`),
        // Every writer of an outline holds it to three points or more. One that
        // is not is the room's to put right, so the room is named in the log.
        floorPlanOutline: storedValue(FloorPlanOutlineSchema, plan.space.floorPlanOutline, `The outline of room ${plan.space.id}`),
      },
      access: {
        as: reader,
        mode: "view",
        viewReason: viewReason(plan, status, caller.user, reader),
        withheld: byLink ? ["notes", "brief"] : [],
        // Claiming and sending from the Studio planner come with their own
        // releases; until then it offers neither.
        can: { claim: false, send: null, withdraw: canWithdraw(status, caller.user, reader) },
      },
      review: {
        status,
        note: byLink ? null : plan.reviewNote,
        // The versions a planner can open are kept from the first send that
        // freezes a document; none has been.
        sentVersion: null,
        approvedVersion: null,
      },
      basis: "live",
      limits: {
        pieces: PLAN_DOCUMENT_LIMITS.pieces,
        bodyBytes: byLink || reader === "maker" ? PLAN_BODY_LIMIT_BYTES.byLink : PLAN_BODY_LIMIT_BYTES.general,
        schemas: [...READABLE_PLAN_DOCUMENTS],
      },
      document,
      digest: planDocumentDigest(document),
      decisions,
      guests: null,
      serverNow: new Date().toISOString(),
    },
  };
}

/** Opens a plan for a caller, or says why not. Writes nothing. */
export async function loadPlan(db: Database, ref: PlanRef, caller: PlanCaller): Promise<PlanLoad> {
  const read = await db.transaction(async (tx) => {
    const plan = await readPlan(tx, ref);
    if (plan === undefined) return null;
    const reader = await readerOf(tx, plan, caller);
    return { plan, reader, rows: reader === null ? [] : await readPieces(tx, plan.id) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });

  if (read === null) return { kind: "not-found" };
  if (read.reader === null) return { kind: caller.user === null ? "not-found" : "not-yours" };
  return envelopeFor(read.plan, read.rows, caller, read.reader);
}
