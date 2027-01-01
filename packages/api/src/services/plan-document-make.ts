import { and, eq, isNull } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { documentFromRows, planDocumentDigest, studioFurnishes, type PlanFromRows } from "@omnitwin/types";
import { planStoredContentDigest } from "@omnitwin/types/plan-held";
import { isIdOfASecret, planIdOfSecret } from "@omnitwin/types/plan-new-id";
import type { PlanNewRequest } from "@omnitwin/types/plan-save";
import type { Database } from "../db/client.js";
import { planDocuments } from "../db/plan-schema.js";
import { configurationClaimSecrets, configurationLayoutRevisions, configurations, spaces, venues } from "../db/schema.js";
import { RETRY_ANSWER, lockConflictOf } from "../utils/sql-state.js";
import { claimSecretMatches, couldBeClaimSecret, hashClaimSecret } from "./configuration-claim-secrets.js";
import { writeOrRefuse } from "./people-records.js";
import { goingByTheSwitches, type PlanCaller, type ReadPlanSwitches, type Transaction } from "./plan-access.js";
import { DOCUMENT_VERSION, SAVING_NOT_OPEN, refused, type PlanNewOutcome } from "./plan-save-admit.js";
import { EVENT_HAS_LAYOUT, hasLayoutIn, holdEventForPlan, isLinkedTo, linkPlanToEvent, type EventForPlan } from "./plan-for-event.js";
import { generateShortCode } from "./shortcode.js";

// ---------------------------------------------------------------------------
// Making a plan that is kept as one document (T-926; docs/engineering/
// studio-bridge.md, 8.1): an empty room at revision 1, which a save then
// changes (services/plan-document-write.ts). The request has been admitted
// (services/plan-save-admit.ts), and its allowance is the routes'.
//
// The device makes the plan's id, and without an account the plan's claim
// secret too, so whoever sends the request again, because no answer came or
// because they pressed twice, is answered with the plan they have. A plan is
// theirs that is their account's, or that their secret made; and it is this
// request's when it is in the room this one names. Every other plan under that
// id is answered in one way, whoever has it and whatever it is, so that nobody
// learns from the answer whose a plan is, or that it was deleted.
//
// A preview that the sweep removed leaves nothing behind, and its id was in
// every link to it. So with nobody signed in a plan is made only under the id
// that the browser's secret gives (@omnitwin/types/plan-new-id), and nobody
// else, signed in or not, is given a plan under an id of that kind. It is the
// same answer as for an id in use.
//
// What stands is asked before the switch: a plan that was made is there
// whatever the switch says since, and the device must hear so. Everything else
// is asked after it. While making plans is closed one answer is given for a
// room, an id and a secret alike, and it says nothing of any of them.
//
// The plan's row, its stored document, the hash of the secret and the first
// entry of its history are one transaction. Two identical requests meet at the
// plan's id: the second waits for the first, then finds what it made. The
// switch is read again behind that wait, so a request that waited while it was
// closed is refused.
//
// A plan that the venue's team begins for an event of its diary goes by the
// event's name and is linked to it, all in that one transaction
// (services/plan-for-event.ts). What stands is looked for once more behind the
// wait for the event, because the same request may have made it meanwhile.
//
// It is announced to nobody. `layout.changed` is heard by the open planners of
// the plan it names, and none can have joined one that was not there
// (ws/layout-socket.ts finds the plan first).
//
// Nothing here logs a secret, and a public preview is named in no log line,
// because its id opens it.
// ---------------------------------------------------------------------------

/** One request to make a plan: what it names, and who sent it. */
export interface PlanMaking {
  readonly request: PlanNewRequest;
  readonly caller: PlanCaller;
}

export interface PlanMakeDeps {
  readonly log: FastifyBaseLogger;
  readonly switches: ReadPlanSwitches;
}

const RETRY = refused(409, RETRY_ANSWER.code, RETRY_ANSWER.error);
const PLAN_ID_TAKEN = refused(409, "PLAN_ID_TAKEN", "This plan cannot be made under this id. Your changes stay on this device.");
/** One answer for every room no plan can be made in here: another venue's, one Studio does not furnish, one out of use and one that does not exist. */
const ROOM_NOT_FURNISHED = refused(409, "ROOM_NOT_FURNISHED", "A new plan cannot be made in this room here. Your changes stay on this device.");
const SECRET_NEEDED = refused(400, "VALIDATION_ERROR", "A plan made without signing in needs the secret of the browser that makes it, of 16 to 256 characters");

/** As today's planner calls a plan nobody has named. */
export const UNNAMED = "Untitled Layout";
/** How many codes are tried for a public preview. Two alike are one in hundreds of millions. */
const TRIES = 5;

/** What stands under a plan's id, deleted or not, and what says whose it is. */
interface Standing {
  readonly ownerId: string | null;
  readonly isPublicPreview: boolean;
  readonly planFormat: number;
  readonly code: string | null;
  readonly removals: number;
  readonly madeAt: Date;
  readonly deletedAt: Date | null;
  readonly venueSlug: string;
  readonly spaceSlug: string;
  readonly secretHash: string | null;
}

/** One statement, so that a claim is seen whole or not at all: it gives the plan an owner and takes its secret away. */
async function planUnder(tx: Transaction, id: string): Promise<Standing | undefined> {
  const [plan] = await tx.select({
    ownerId: configurations.userId,
    isPublicPreview: configurations.isPublicPreview,
    planFormat: configurations.planFormat,
    code: configurations.shortCode,
    removals: configurations.removals,
    madeAt: configurations.createdAt,
    deletedAt: configurations.deletedAt,
    venueSlug: venues.slug,
    spaceSlug: spaces.slug,
    secretHash: configurationClaimSecrets.secretHash,
  })
    .from(configurations)
    .innerJoin(venues, eq(venues.id, configurations.venueId))
    .innerJoin(spaces, eq(spaces.id, configurations.spaceId))
    .leftJoin(configurationClaimSecrets, eq(configurationClaimSecrets.configurationId, configurations.id))
    .where(eq(configurations.id, id))
    .limit(1);
  return plan;
}

/** Whether what stands under the id is the plan this request makes: this caller's, and linked to the event it names, where it names one. */
async function isThisPlan(tx: Transaction, plan: Standing, making: PlanMaking): Promise<boolean> {
  const { id, eventId } = making.request;
  return isTheirs(plan, making) && (eventId === undefined || await isLinkedTo(tx, eventId, id));
}

/** Whether it is a plan of this caller's in the room they name: their account's, or one that their browser's secret made. */
function isTheirs(plan: Standing, { request, caller }: PlanMaking): boolean {
  if (plan.deletedAt !== null || plan.planFormat !== 2) return false;
  if (plan.venueSlug !== request.venueSlug || plan.spaceSlug !== request.spaceSlug) return false;
  if (!plan.isPublicPreview) return caller.user !== null && caller.user.id === plan.ownerId;
  // Signed in since or not: the browser that made it holds its secret, and may take the plan over with it.
  return plan.secretHash !== null && couldBeClaimSecret(caller.claimSecret) && claimSecretMatches(plan.secretHash, caller.claimSecret);
}

/**
 * Whether this caller may be given a new plan under the id they name: the one that the secret they send gives, signed in
 * since or not, and for an account any id that is no secret's. Asked of the id and the secret alone, so that the answer is
 * the same whether a plan ever stood there or not.
 */
function mayMakeUnderThisId({ request, caller }: PlanMaking): boolean {
  if (couldBeClaimSecret(caller.claimSecret) && planIdOfSecret(caller.claimSecret) === request.id) return true;
  return caller.user !== null && !isIdOfASecret(request.id);
}

/** The document of a plan that has no pieces, as a plan with no rows is read: every other part of it is null. */
const emptyDocument = (planId: string): PlanFromRows => documentFromRows([], planId);

/**
 * The answer for a plan that is there. It may have been saved on, renamed or sent since: what is told is its making,
 * which the device composes itself, and its first save then learns where the plan stands. The count of removals is the
 * plan's now, because a copy with nothing in it holds none of the words that were taken out.
 */
function made(id: string, plan: Pick<Standing, "code" | "removals" | "madeAt">): PlanNewOutcome {
  const digest = planDocumentDigest(emptyDocument(id).document);
  return { kind: "made", answer: { id, code: plan.code, revision: 1, removals: plan.removals, digest, savedAt: plan.madeAt.toISOString() } };
}

/** A room a plan can be made in. */
interface Room { readonly id: string; readonly venueId: string }

/** The room a request names, when Studio furnishes it and it is in use, at a venue in use. */
async function furnishedRoom(tx: Transaction, { venueSlug, spaceSlug }: PlanNewRequest): Promise<Room | undefined> {
  if (!studioFurnishes(venueSlug, spaceSlug)) return undefined;
  const [room] = await tx.select({ id: spaces.id, venueId: spaces.venueId })
    .from(spaces)
    .innerJoin(venues, eq(venues.id, spaces.venueId))
    .where(and(eq(venues.slug, venueSlug), eq(spaces.slug, spaceSlug), isNull(spaces.deletedAt), isNull(venues.deletedAt)))
    .limit(1);
  return room;
}

/** What a request came to; `madeIn` is the venue of a plan it made, and is not there when it made none. */
interface Judged { readonly outcome: PlanNewOutcome; readonly madeIn?: string }

/** Holds a write to its one row. A trigger can pass over a row with no error, and a plan that lost a part of itself is not made: thrown, so that nothing of it stands. */
function written(what: string, rows: readonly unknown[]): void {
  if (rows.length !== 1) throw new Error(`A new plan's ${what} was not stored`);
}

type Held = Extract<EventForPlan, { readonly kind: "held" }>;

/** Writes the plan whole, for the account that asks or under the secret's hash, unless its id is in use by now. */
async function writePlan(
  tx: Transaction, making: PlanMaking, room: Room, event: Held | null, secretHash: string | null, deps: PlanMakeDeps, refuse: (refusal: Judged) => never,
): Promise<Judged> {
  const { id } = making.request;
  const ownerId = making.caller.user?.id ?? null;
  const madeAt = new Date();

  for (let tries = 1; tries <= TRIES; tries += 1) {
    const [plan] = await tx.insert(configurations).values({
      id, spaceId: room.id, venueId: room.venueId, userId: ownerId,
      name: event === null || event.planName === "" ? UNNAMED : event.planName, layoutStyle: "custom", planFormat: 2, revision: 1, createdAt: madeAt, updatedAt: madeAt,
      ...(secretHash === null ? { visibility: "private" } : { visibility: "public", isPublicPreview: true, shortCode: generateShortCode() }),
    })
      // Under its id or under its code, whichever is in use. A request that is making the same plan is waited for here.
      .onConflictDoNothing()
      .returning({ code: configurations.shortCode, removals: configurations.removals });
    if (plan === undefined) {
      const standing = await planUnder(tx, id);
      if (standing !== undefined) return { outcome: await isThisPlan(tx, standing, making) ? made(id, standing) : PLAN_ID_TAKEN };
      // The id is free. So it was the code that is in use, or whatever had the id is gone since.
      continue;
    }

    if ((await deps.switches(tx)).saveRoute !== "open") return refuse({ outcome: SAVING_NOT_OPEN });

    const { stored } = emptyDocument(id);
    written("document", await tx.insert(planDocuments).values({
      configurationId: id, schema: stored.schema, document: stored, contentDigest: planStoredContentDigest(stored), updatedAt: madeAt, updatedBy: ownerId,
    }).returning({ id: planDocuments.configurationId }));
    if (secretHash !== null) {
      written("secret", await tx.insert(configurationClaimSecrets).values({ configurationId: id, secretHash }).returning({ id: configurationClaimSecrets.configurationId }));
    }
    written("history", await tx.insert(configurationLayoutRevisions).values({
      configurationId: id, revision: 1, source: DOCUMENT_VERSION.saved, actorUserId: ownerId, payload: { document: stored, objects: [] },
    }).returning({ revision: configurationLayoutRevisions.revision }));
    if (event !== null) written("event", await linkPlanToEvent(tx, event.id, id));
    return { outcome: made(id, { ...plan, madeAt }), madeIn: room.venueId };
  }
  throw new Error(`A new plan's row was not stored in ${String(TRIES)} tries`);
}

/** Judges a request in the transaction that makes its plan. */
async function judgeMaking(tx: Transaction, making: PlanMaking, deps: PlanMakeDeps, refuse: (refusal: Judged) => never): Promise<Judged> {
  const { request, caller } = making;
  const standing = await planUnder(tx, request.id);
  if (standing !== undefined && await isThisPlan(tx, standing, making)) return { outcome: made(request.id, standing) };

  if ((await deps.switches(tx)).saveRoute !== "open") return { outcome: SAVING_NOT_OPEN };
  // An account's plan has no secret, whatever the request carried: nobody has to prove that it is theirs.
  const secretHash = caller.user === null && couldBeClaimSecret(caller.claimSecret) ? hashClaimSecret(caller.claimSecret) : null;
  if (caller.user === null && secretHash === null) return { outcome: SECRET_NEEDED };
  const room = await furnishedRoom(tx, request);
  if (room === undefined) return { outcome: ROOM_NOT_FURNISHED };
  if (standing !== undefined || !mayMakeUnderThisId(making)) return { outcome: PLAN_ID_TAKEN };
  if (request.eventId === undefined) return writePlan(tx, making, room, null, secretHash, deps, refuse);

  const event = await holdEventForPlan(tx, request.eventId, room.venueId, caller);
  if (event.kind === "refused") return { outcome: event };
  // Whoever held the event before this request may have been the same request: its plan stands by now.
  const since = await planUnder(tx, request.id);
  if (since !== undefined) return { outcome: await isThisPlan(tx, since, making) ? made(request.id, since) : PLAN_ID_TAKEN };
  if (await hasLayoutIn(tx, event.id, room.id)) return { outcome: EVENT_HAS_LAYOUT };
  return writePlan(tx, making, room, event, secretHash, deps, refuse);
}

/** Makes the plan a request asks for, or answers with the one it made before, or says why there is none. */
export function makeDocumentPlan(db: Database, making: PlanMaking, deps: PlanMakeDeps): Promise<PlanNewOutcome> {
  return goingByTheSwitches(deps.switches, deps.log, (switches) => judgeAndMake(db, making, { ...deps, switches }));
}

async function judgeAndMake(db: Database, making: PlanMaking, deps: PlanMakeDeps): Promise<PlanNewOutcome> {
  let judged: Judged;
  try {
    judged = await writeOrRefuse<Judged>(db, (tx, refuse) => judgeMaking(tx, making, deps, refuse));
  } catch (error) {
    if (lockConflictOf(error) === null) throw error;
    return RETRY;
  }
  if (judged.madeIn !== undefined) {
    const preview = making.caller.user === null;
    deps.log.info({
      event: "plan.made", ...(preview ? {} : { configId: making.request.id }), venueId: judged.madeIn, class: preview ? "preview" : "owned",
    }, "a new plan was made");
  }
  return judged.outcome;
}
