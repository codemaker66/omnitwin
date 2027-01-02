import type { FastifyInstance, FastifyBaseLogger, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { eq, and, isNull, asc, inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { besideTheRequest, keptUntilClosed } from "../db/connection-wait.js";
import {
  configurations,
  configurationReviewHistory,
  configurationSheetSnapshots,
  spaces,
  users,
  venues,
} from "../db/schema.js";
import {
  CONFIGURATION_REVIEW_STATUSES,
  ConfigurationReviewStatusSchema,
  resolveRotaTimeZone,
  DecideGangwaysSchema,
  GANGWAY_REFUSALS,
  gangwaysAsMeasured,
  type ConfigurationReviewStatus,
  type ConfigurationSheetSnapshot,
} from "@omnitwin/types";
import { PLAN_SEND_KEY_HEADER, PlanSendRequestSchema, type PlanMovedDetails, type PlanSendAnswer, type PlanSendRequest, type PlanWithVenueDetails } from "@omnitwin/types/plan-send";
import { PLAN_FORMAT_NEWER_REFUSAL, isRowPlanFormat } from "../lib/plan-format.js";
import { canTransition, isVenueReviewRole, VENUE_REVIEW_ROLES } from "../state-machines/config-review.js";
import { authenticate, isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { canAccessResource, canManageVenue } from "../utils/query.js";
import { revisionConflictBody } from "../lib/configuration-revision.js";
import { sendEmailAsync } from "../services/email.js";
import {
  configApproved,
  configChangesRequested,
  configRejected,
  configSubmitted,
  hallkeeperNotified,
} from "../services/email-templates.js";
import {
  appendReviewHistory,
  approveSnapshot,
  ConfigurationNotFoundError,
  createSnapshot,
  getLatestApprovedSnapshot,
  getLatestSnapshot,
  SnapshotAlreadyApprovedError,
  SnapshotConflictError,
  SnapshotNotFoundError,
} from "../services/sheet-snapshot.js";
import { resolveTiming } from "../services/hallkeeper-sheet-v2-data.js";
import { decideGangways, decisionsOnRecord, earlierTightGangways, gangwaysAsRead, gangwaysBeingDecided, GangwaysUndecidedError, holdUndecidedGangways, venueHasAnswered, type DecideGangwaysOutcome } from "../services/gangway-decisions.js";
import { gangwaysPlanOf, gangwaysWaitingAt } from "../services/gangways-on-the-floor.js";
import { pendingReviewFacts } from "../services/pending-review-facts.js";
import { writeOrRefuse } from "../services/people-records.js";
import { goingByTheSwitches, openPlanFor, storedValue, type ReadPlanSwitches, type Transaction } from "../services/plan-access.js";
import { StoredPlanUnreadable } from "../services/plan-load.js";
import { sentAtOf } from "../services/plan-review-facts.js";
import { frozenPlanOf, keptSend, recordSend, standsAsSeen, type KeptSend } from "../services/plan-send.js";
import { planSendFactsOf, planSendVerdict, reviewRole } from "../services/plan-send-verdict.js";
import { readPlanSwitches } from "../services/plan-switches.js";
import { internalDemoReviewScope, InternalDemoReviewForbiddenError, recordSuppressedReviewNotifications } from "../services/internal-demo-review.js";
import { incrementCounter } from "../observability/metrics.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { isUniqueViolation, lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";
import { formatVenueDay } from "../utils/venue-day.js";
import { emit as emitEvent } from "../observability/event-bus.js";
import {
  endReviewSession,
  heartbeatReviewSession,
  listActiveReviewers,
} from "../services/review-sessions.js";

// ---------------------------------------------------------------------------
// Configuration review routes — the approval workflow on top of
// /configurations/:id. Mounted under prefix `/configurations`.
//
//   POST /:id/review/submit                 planner submits (or submits again) for approval
//   POST /:id/review/start-review           staff claims the review
//   GET  /:id/review/gangways               its tight gangways, and what was decided on them
//   POST /:id/review/gangways               staff, or a hallkeeper, accepts, refuses or asks to change them
//   GET  /:id/review/gangways/plan          the plan to decide them on: the room, its pieces and their labels
//   GET  /reviews/gangways-waiting          the venue's layouts with one that nobody has decided
//   POST /:id/review/approve                staff approves, once every tight gangway is accepted
//   POST /:id/review/reject                 staff rejects (note required)
//   POST /:id/review/request-changes        staff asks for changes (note required)
//   POST /:id/review/withdraw               planner (or staff) withdraws
//   POST /:id/review/archive                staff closes out post-event
//   GET  /:id/review/history                read-only audit timeline
//   GET  /:id/review/available-transitions  UI: which buttons to render
//   GET  /:id/snapshot/latest               the newest version for whoever sent it or reviews it; for the rest the approved one
//
// All routes are authenticated. Approver-only routes (approve / reject /
// request-changes / start-review / archive) additionally gate on the
// state machine's role-aware canTransition — the route layer performs
// the HTTP-specific permission check, the state machine decides
// structural + role legality, for the role the user holds at the
// layout's venue (reviewRole).
// ---------------------------------------------------------------------------

const ConfigIdParam = z.object({ configId: z.uuid() });

const OptionalNoteBody = z.object({
  note: z.string().max(2000).optional(),
});

const ReviewNotificationBody = OptionalNoteBody.extend({ notifyTeam: z.boolean().default(true) });

/**
 * The revision that whoever sends a layout has on screen: with another one saved by then, nothing is sent. A page from
 * before it was asked names none and is taken at its word. Not `revision`, which names one version of a plan that is
 * kept as a document (submitDocumentPlan), and which an API from before this refuses for a layout kept as rows.
 */
const SubmitBody = ReviewNotificationBody.extend({ seenRevision: z.number().int().min(1).optional() });

/** The layout was saved elsewhere since the page that sends it read it. */
class SeenRevisionError extends Error {
  constructor(readonly seen: number, readonly current: number) {
    super("The layout was changed after the sender last saw it");
    this.name = "SeenRevisionError";
  }
}

/** The submitted version the reviewer read. Sent with a decision, it must
 *  still be the latest when the decision lands: a layout sent back and
 *  submitted again meanwhile is never decided on the version before it. */
const judgedSnapshotId = z.uuid().optional();

const ApproveBody = ReviewNotificationBody.extend({ snapshotId: judgedSnapshotId });

const RequiredNoteBody = z.object({
  note: z.string().trim().min(1, "note is required").max(2000),
  snapshotId: judgedSnapshotId,
});

// ---------------------------------------------------------------------------
// Lookup helper — shared by every route.
// ---------------------------------------------------------------------------

/** What a log line calls a layout: its id, but not a public preview's, because that id opens it. */
const inTheLog = (config: Pick<ConfigLookup, "id" | "isPublicPreview">): { readonly configId?: string } =>
  (config.isPublicPreview ? {} : { configId: config.id });

interface ConfigLookup {
  readonly id: string;
  readonly userId: string | null;
  readonly venueId: string;
  readonly spaceId: string;
  readonly reviewStatus: ConfigurationReviewStatus;
  readonly name: string;
  readonly isPublicPreview: boolean;
  readonly visibility: string;
  /** 1 for a layout kept as its rows; one kept as a document is sent another way (sendPlanDocument). */
  readonly planFormat: number;
  readonly submittedAt: Date | null;
  /** Moved on by every save of the pieces. */
  readonly revision: number;
}

async function loadConfig(
  db: Database,
  configId: string,
  lock = false,
): Promise<ConfigLookup | null> {
  const query = db.select({
    id: configurations.id,
    userId: configurations.userId,
    venueId: configurations.venueId,
    spaceId: configurations.spaceId,
    reviewStatus: configurations.reviewStatus,
    name: configurations.name,
    isPublicPreview: configurations.isPublicPreview,
    visibility: configurations.visibility,
    planFormat: configurations.planFormat,
    submittedAt: configurations.submittedAt,
    revision: configurations.revision,
  })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1);
  const [row] = lock ? await query.for("update") : await query;
  if (row === undefined) return null;
  return {
    id: row.id,
    userId: row.userId,
    venueId: row.venueId,
    spaceId: row.spaceId,
    reviewStatus: row.reviewStatus as ConfigurationReviewStatus,
    name: row.name,
    isPublicPreview: row.isPublicPreview,
    visibility: row.visibility,
    planFormat: row.planFormat,
    submittedAt: row.submittedAt,
    revision: row.revision,
  };
}

// ---------------------------------------------------------------------------
// Review-email context loader
//
// Resolves the humans + the names-for-display needed to send any review
// transition email. Always returns a best-effort value (the caller treats
// every field as optional UI material — a missing planner still transitions
// the review state, we just skip that email).
//
// All reads run in parallel; the whole call is O(4) DB round trips even in
// the hot-path approval case (planner + staff + hallkeepers + space/venue).
// ---------------------------------------------------------------------------

interface ReviewEmailRecipient {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
}

interface ReviewEmailContext {
  readonly venueName: string;
  readonly spaceName: string;
  readonly planner: ReviewEmailRecipient | null;
  /** Everyone at the venue who can decide a review (VENUE_REVIEW_ROLES). */
  readonly reviewers: readonly ReviewEmailRecipient[];
  readonly hallkeepers: readonly ReviewEmailRecipient[];
  readonly actor: ReviewEmailRecipient;
  /** The clock a day is worded by: the venue's, or London's where it has named none. */
  readonly timeZone: string;
}

function displayNameForUser(row: { email: string; name: string | null }): string {
  const trimmed = row.name === null ? "" : row.name.trim();
  return trimmed.length > 0 ? trimmed : row.email;
}

async function loadReviewEmailContext(
  db: Database,
  config: ConfigLookup,
  actor: { id: string; email: string; role: string },
): Promise<ReviewEmailContext> {
  const [
    venueRows, spaceRows, plannerRows, reviewerRows, hallkeeperRows, actorRows,
  ] = await Promise.all([
    db.select({ name: venues.name, timezone: venues.timezone }).from(venues).where(eq(venues.id, config.venueId)).limit(1),
    db.select({ name: spaces.name }).from(spaces).where(eq(spaces.id, config.spaceId)).limit(1),
    config.userId === null
      ? Promise.resolve([])
      : db.select({ id: users.id, email: users.email, name: users.name })
          .from(users).where(eq(users.id, config.userId)).limit(1),
    // The same roles that may decide a review and browse its queue: read from
    // the one definition, so a role is never given the job without the email.
    db.select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(and(eq(users.venueId, config.venueId), inArray(users.role, [...VENUE_REVIEW_ROLES]))),
    db.select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(and(eq(users.venueId, config.venueId), eq(users.role, "hallkeeper"))),
    db.select({ id: users.id, email: users.email, name: users.name })
      .from(users).where(eq(users.id, actor.id)).limit(1),
  ]);

  const venueName = venueRows[0]?.name ?? "Venue";
  const spaceName = spaceRows[0]?.name ?? "Space";

  const planner: ReviewEmailRecipient | null = plannerRows[0] === undefined
    ? null
    : {
        id: plannerRows[0].id,
        email: plannerRows[0].email,
        displayName: displayNameForUser(plannerRows[0]),
      };

  const reviewers: ReviewEmailRecipient[] = reviewerRows.map((r) => ({
    id: r.id,
    email: r.email,
    displayName: displayNameForUser(r),
  }));

  const hallkeepers: ReviewEmailRecipient[] = hallkeeperRows.map((r) => ({
    id: r.id,
    email: r.email,
    displayName: displayNameForUser(r),
  }));

  // Actor is always populated: if the users table lookup returned nothing
  // (test environment, token-only user), fall back to the JWT's email.
  const actorRow = actorRows[0];
  const actorRecipient: ReviewEmailRecipient = actorRow !== undefined
    ? { id: actorRow.id, email: actorRow.email, displayName: displayNameForUser(actorRow) }
    : { id: actor.id, email: actor.email, displayName: actor.email };

  return {
    venueName, spaceName, planner, reviewers, hallkeepers,
    actor: actorRecipient, timeZone: resolveRotaTimeZone(venueRows[0]?.timezone),
  };
}

/**
 * The day the Diary holds the room for this layout's event ("Monday 15 June
 * 2026"), or null when no live booking does. It is the day the setup sheet
 * gives when it is opened from the email (resolveTiming): of several
 * bookings, the first not over yet. Never the day an enquiry asked for: a
 * client asks for a day, and the venue may book another.
 */
async function bookedDayOf(db: Database, config: ConfigLookup, timeZone: string): Promise<string | null> {
  const timing = await resolveTiming(db, config);
  return timing === null ? null : formatVenueDay(new Date(timing.eventStart), timeZone);
}

/**
 * Fire-and-forget email send wrapper. Accepts either a resolved
 * { subject, html } object OR a Promise of one — the react-email
 * templates are async since @react-email/render v2 returns a Promise.
 * Taking both here lets call sites stay one-liners without awaiting
 * every template factory.
 *
 * The review move is recorded and answered before the email is ready, so an
 * email that cannot be prepared changes nothing the route says. It is never
 * left as a rejection nobody catches (by Node's default that ends the
 * process, and every venue's requests with it): it is logged once by its
 * key, and reported to error monitoring, as a template that fails renders no
 * email for anyone. A template that fails is logged as email.render_failed;
 * an email rendered but not handed on, as email.queue_failed.
 *
 * Nobody waits for it but a closing pool (keptUntilClosed): a release that
 * comes while the text is being made waits for the email, as it does for one
 * that is being sent.
 */
function fireEmail(
  db: Database,
  logger: FastifyBaseLogger,
  to: string,
  idempotencyKey: string,
  payload:
    | { subject: string; html: string }
    | Promise<{ subject: string; html: string }>,
): void {
  void keptUntilClosed(Promise.resolve(payload)
    .then(
      (resolved) => {
        sendEmailAsync(
          { to, subject: resolved.subject, html: resolved.html },
          { db, idempotencyKey, logger },
        );
      },
      (err: unknown) => { reportEmailFailure(logger, "email.render_failed", idempotencyKey, err); },
    )
    .catch((err: unknown) => { reportEmailFailure(logger, "email.queue_failed", idempotencyKey, err); }));
}

/** A review move whose notices follow it once it has committed. */
type ReviewMove = "submit" | "approve" | "reject" | "request-changes";

/**
 * A review move's notices (its emails, and for an approval the approval.recorded
 * event), once the move has committed. They are not what the person waits
 * for, so they run beside the request (db/connection-wait.ts): a busy minute
 * delays them rather than dropping them, and the person is answered by the
 * request's own deadline. One that cannot be prepared, as when no database
 * connection comes for the reads they need, is reported and logged
 * (review.notice_failed), never answered as a failed move: the move stands,
 * and a retry would be refused as already made.
 */
function noticesAfterMove(logger: FastifyBaseLogger, move: ReviewMove, configId: string, notices: () => Promise<void>): Promise<void> {
  return besideTheRequest(async () => {
    try {
      await notices();
    } catch (err) {
      reportFailureAfterWrite(logger, err, {
        event: "review.notice_failed",
        message: "review move recorded but its notices could not be prepared",
        fields: { configId, move },
        tags: { "review.event": "review.notice_failed", "review.config": configId, "review.move": move },
      });
    }
  });
}

/**
 * A review email that did not go: one report and one error line, named by
 * the event and the email's key. The route adds no address and none of the
 * email's words. Reported first, then logged under a guard
 * (reportFailureAfterWrite): neither may throw, as a throw here would leave
 * the very rejection the caller's handler prevents.
 */
function reportEmailFailure(
  logger: FastifyBaseLogger,
  event: "email.render_failed" | "email.queue_failed",
  idempotencyKey: string,
  err: unknown,
): void {
  reportFailureAfterWrite(logger, err, {
    event,
    message: event,
    fields: { idempotencyKey },
    tags: { "email.event": event, "email.key": idempotencyKey },
  });
}

// ---------------------------------------------------------------------------
// Transition executor — the common write path for every state-change
// route. After the state-machine + access checks, we:
//
//   1. UPDATE configurations.review_status (+ any extraColumns the
//      route supplies, e.g. submittedAt), only while the review still
//      holds the state the move was judged from
//   2. INSERT a row into configuration_review_history
//
// A move that is not recorded writes nothing, and its route answers with
// sendNotMoved before any email of its own.
// ---------------------------------------------------------------------------

/** How a review move ended: recorded, with its history row's id; refused
 *  because another move left the state it was judged from, or a newer
 *  version was submitted after the one judged; or rolled back whole by
 *  PostgreSQL for a lock conflict, to be tried again. */
type TransitionOutcome =
  | { readonly kind: "moved"; readonly historyId: string }
  | { readonly kind: "moved_on" }
  | { readonly kind: "superseded" }
  | { readonly kind: "retry" };

class SupersededDecisionError extends Error {
  constructor() {
    super("A newer version was submitted after the one judged");
    this.name = "SupersededDecisionError";
  }
}

interface ExecuteTransitionInput {
  readonly db: Database;
  readonly config: Pick<ConfigLookup, "id" | "reviewStatus">;
  readonly toStatus: ConfigurationReviewStatus;
  readonly changedBy: string | null;
  readonly note: string | null;
  readonly extraColumns?: Partial<typeof configurations.$inferInsert>;
  readonly deferCounter?: boolean;
  /** The snapshot the decision was judged on, when the client sent one. */
  readonly judgedSnapshotId?: string;
}

async function executeTransition(input: ExecuteTransitionInput): Promise<TransitionOutcome> {
  // CONSISTENCY BOUNDARY: the state change and its audit-history row
  // must commit atomically. Before this transaction, a failure of
  // the history insert would leave the state advanced but with NO
  // audit row — a regulatory-grade defect for an event-planning
  // platform where approval/rejection trails are legally relevant.
  //
  // The block is short and does not span network I/O beyond the
  // two writes — safe for Postgres default isolation (READ COMMITTED).
  //
  // The UPDATE is a compare-and-set on the state the route judged the
  // move from (read without a lock): when another move changed the review
  // first, READ COMMITTED checks the committed row again before writing it,
  // and this UPDATE matches nothing. Without the state in the WHERE clause,
  // a reject would have overwritten an approval whose emails were already
  // on their way. An approve locks the row before its first write takes
  // migration 0058's global lock, which this UPDATE takes before the row,
  // so the two can deadlock: PostgreSQL rolls one back whole, and that one
  // is asked to try again.
  let outcome: TransitionOutcome;
  try {
    outcome = await input.db.transaction(async (tx): Promise<TransitionOutcome> => {
      const updated = await tx.update(configurations)
        .set({
          reviewStatus: input.toStatus,
          reviewNote: input.note,
          updatedAt: new Date(),
          ...input.extraColumns,
        })
        .where(and(
          eq(configurations.id, input.config.id),
          eq(configurations.reviewStatus, input.config.reviewStatus),
          isNull(configurations.deletedAt),
        ))
        .returning({ id: configurations.id });
      if (updated.length === 0) return { kind: "moved_on" };
      // Read under the row this UPDATE now holds: a submit locks the row
      // before it adds a version, so none lands between here and commit.
      if (input.judgedSnapshotId !== undefined
        && (await getLatestSnapshot(tx, input.config.id))?.id !== input.judgedSnapshotId) {
        throw new SupersededDecisionError();
      }

      const historyId = await appendReviewHistory(tx, {
        configurationId: input.config.id,
        fromStatus: input.config.reviewStatus,
        toStatus: input.toStatus,
        changedBy: input.changedBy,
        note: input.note,
      });
      return { kind: "moved", historyId };
    });
  } catch (err) {
    if (err instanceof SupersededDecisionError) return { kind: "superseded" };
    if (lockConflictOf(err) !== null) return { kind: "retry" };
    throw err;
  }
  if (outcome.kind !== "moved") return outcome;

  // Business-level observability. Post-commit so we never emit a
  // counter for a transition that was rolled back by the transaction.
  // Labels are low-cardinality (8×8 possible combinations, bounded by
  // the state machine) so Prometheus won't time-series-explode.
  if (input.deferCounter !== true) incrementCounter("configuration_review_transition_total", {
    from: input.config.reviewStatus,
    to: input.toStatus,
  });
  return outcome;
}

/**
 * The answer to a move that another reached first: where the review now
 * stands, as the same 409 a move judged from that state gets, so the desk
 * says the review changed and that this decision was not recorded. A
 * decision judged on a version since replaced gets SNAPSHOT_CONFLICT, the
 * approve's own answer when the version changes under it.
 */
async function sendReviewMoved(
  db: Database,
  reply: FastifyReply,
  configId: string,
  why: "moved_on" | "superseded" = "moved_on",
): Promise<FastifyReply> {
  const now = await loadConfig(db, configId);
  if (now === null) {
    return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
  }
  return reply.status(409).send(why === "superseded"
    ? {
      error: "A newer version was submitted after the one read here. Read it before deciding.",
      code: "SNAPSHOT_CONFLICT",
      currentStatus: now.reviewStatus,
    }
    : {
      error: `The review moved to '${now.reviewStatus}' before this change was saved`,
      code: "INVALID_TRANSITION",
      currentStatus: now.reviewStatus,
    });
}

/** The answer to a move executeTransition did not record. */
function sendNotMoved(
  db: Database,
  reply: FastifyReply,
  config: ConfigLookup,
  outcome: Exclude<TransitionOutcome, { readonly kind: "moved" }>,
): Promise<FastifyReply> | FastifyReply {
  if (outcome.kind !== "retry") return sendReviewMoved(db, reply, config.id, outcome.kind);
  reply.log.warn({ event: "configuration_reviews.move.retry", ...inTheLog(config) }, "review move met a lock conflict");
  return reply.status(409).send(RETRY_ANSWER);
}

// ---------------------------------------------------------------------------
// Sending a plan kept as one document (T-1052;
// docs/engineering/studio-bridge.md, section 6).
//
// Such a plan is sent by the revision and the digest its sender had on
// screen, under a key made for one press. All of it is one transaction that
// holds the plan's row from its first read, so a save, a withdrawal or an
// erasure is wholly before it or wholly after. The order of the questions is
// the rule:
//
//   1. who sends, judged again now that the plan is held;
//   2. the key, before the switch and the state: a send that went is answered
//      as the send it was, though sending has closed since or the venue has
//      the plan already. That is how a lost answer is asked for again;
//   3. the switch, then the plan's state;
//   4. the revision, then the words taken out for privacy, then the digest;
//   5. the name, if one was typed, once nothing can refuse the send any more
//      but a lock; then the version, the move and the record of the send.
//
// The emails follow the commit, and a replay asks for them again. Each is kept
// to one by its key: one that a stopped server had not begun goes now, and one
// that it was sending does not, because nobody can tell whether it went
// (services/email.ts). Stuck work counts such an email after a day.
// ---------------------------------------------------------------------------

interface PlanSend {
  readonly planId: string;
  readonly key: string;
  readonly request: PlanSendRequest;
  readonly user: JwtUser;
  readonly baseUrl: string;
}

interface SendRefusal {
  readonly kind: "refused";
  readonly status: 403 | 404 | 409;
  readonly body: { readonly error: string; readonly code: string; readonly currentStatus?: ConfigurationReviewStatus; readonly details?: unknown };
}

/** A send that went, now or before, with the plan as it stands. `movedFrom` is the state this request moved it from; null for a replay. */
interface SentPlan {
  readonly kind: "sent";
  readonly send: KeptSend;
  readonly plan: ConfigLookup;
  readonly movedFrom: ConfigurationReviewStatus | null;
}

function sendRefused(status: SendRefusal["status"], code: string, error: string, details?: unknown): SendRefusal {
  return { kind: "refused", status, body: { error, code, ...(details === undefined ? {} : { details }) } };
}

const SEND_NOT_FOUND = sendRefused(404, "NOT_FOUND", "Configuration not found");
const SEND_FORBIDDEN = sendRefused(403, "FORBIDDEN", "Insufficient permissions");
const SENDING_NOT_OPEN = sendRefused(409, "SENDING_NOT_OPEN", "This plan is saved. Sending it to the venue from here is not open yet.");
/** A plan whose stored document cannot be read: not the sender's fault, and nothing they can send again would mend it. */
const SEND_UNREADABLE = sendRefused(409, "SENDING_NOT_OPEN", "This plan cannot be sent at the moment. It stays as it is saved.");
const SEND_KEY_REUSED = sendRefused(409, "IDEMPOTENCY_KEY_REUSED", "This key was already used for another send.");
const SEND_RETRY = sendRefused(409, RETRY_ANSWER.code, RETRY_ANSWER.error);

/** The refusal of a plan kept as a document that cannot go to the venue from the state it is in: that state, and since when the venue has it. */
function notFromThisState(status: ConfigurationReviewStatus, submittedAt: Date | null): SendRefusal {
  const details: PlanWithVenueDetails = { sentAt: sentAtOf(status, submittedAt) };
  return { kind: "refused", status: 409, body: { error: `Cannot submit from state '${status}'`, code: "INVALID_TRANSITION", currentStatus: status, details } };
}

/** What a send that is kept under its key is answered from: the record, and the plan as this transaction sees it. */
async function sentPlan(tx: Transaction, { planId, key }: PlanSend, movedFrom: ConfigurationReviewStatus | null): Promise<SentPlan | null> {
  const send = await keptSend(tx, planId, key);
  if (send === null) return null;
  const plan = await loadConfig(tx, planId);
  if (plan === null) throw new ConfigurationNotFoundError(planId);
  return { kind: "sent", send, plan, movedFrom };
}

async function sendUnderTheLock(
  tx: Transaction, refuse: (refusal: SendRefusal) => never, ask: PlanSend, switches: ReadPlanSwitches,
): Promise<SentPlan | SendRefusal> {
  const { request, user } = ask;
  const opening = await openPlanFor(tx, { id: ask.planId }, { user, claimSecret: null }, { forUpdate: true });
  if (opening.kind === "not-found") return SEND_NOT_FOUND;
  // A public preview opens for whoever has its link, and is sent only by somebody who may act for it.
  if (opening.kind === "not-yours" || !canAccessResource(user, opening.plan.ownerId, opening.plan.venue.id)) return SEND_FORBIDDEN;
  const { plan } = opening;

  const before = await sentPlan(tx, ask, null);
  if (before !== null) return before.send.sentBy === user.id && before.send.revision === request.revision ? before : SEND_KEY_REUSED;

  const reviewStatus = storedValue(ConfigurationReviewStatusSchema, plan.reviewStatus, "A plan's review status");
  const facts = planSendFactsOf(plan, user, await switches(tx), reviewStatus);
  const verdict = planSendVerdict(facts);
  if (!verdict.accept) return verdict.code === "INVALID_TRANSITION" ? notFromThisState(reviewStatus, plan.submittedAt) : SENDING_NOT_OPEN;

  const seen = await standsAsSeen(tx, plan, request);
  if (seen.kind === "moved") {
    const details: PlanMovedDetails = { expectedRevision: request.revision, currentRevision: seen.currentRevision };
    return sendRefused(409, "PLAN_MOVED", "The plan changed after you opened it, so it was not sent.", details);
  }
  if (seen.kind === "words-removed") {
    const { removals, notesRemovedAt } = seen;
    return sendRefused(409, "WORDS_REMOVED", "Words were removed from this plan for privacy, so it was not sent.", { removals, notesRemovedAt });
  }

  // Before the version is made, which carries the name.
  if (request.name !== undefined) await tx.update(configurations).set({ name: request.name }).where(eq(configurations.id, plan.id));
  const at = new Date();
  const { snapshot, created } = await createSnapshot(tx, {
    configId: plan.id, createdBy: user.id, baseUrl: ask.baseUrl,
    plan: await frozenPlanOf(tx, plan, seen.document, { userId: user.id, role: facts.role }, at),
  });
  const moved = await executeTransition({
    db: tx, config: { id: plan.id, reviewStatus }, toStatus: "submitted", changedBy: user.id, note: null, extraColumns: { submittedAt: at }, deferCounter: true,
  });
  // Holding the plan, only a lock conflict can stop the move.
  if (moved.kind !== "moved") return refuse(SEND_RETRY);
  await recordSend(tx, { planId: plan.id, key: ask.key, revision: plan.revision, snapshotId: snapshot.id, created, sentBy: user.id, sentAt: at });
  // Answered from what was stored, as a replay is, so that the two cannot differ.
  const sent = await sentPlan(tx, ask, reviewStatus);
  if (sent === null) throw new Error("A send was stored and cannot be read");
  return sent;
}

/** Sends a plan kept as one document, or answers why not: all of it is stored, or nothing is. `config` is the plan as the request found it. */
async function sendPlanDocument(db: Database, config: ConfigLookup, ask: PlanSend, log: FastifyBaseLogger): Promise<SentPlan | SendRefusal> {
  try {
    return await goingByTheSwitches(readPlanSwitches, log, (switches) =>
      writeOrRefuse<SentPlan | SendRefusal>(db, (tx, refuse) => sendUnderTheLock(tx, refuse, ask, switches)));
  } catch (error) {
    const pgCode = lockConflictOf(error);
    if (pgCode !== null || error instanceof SnapshotConflictError) {
      log.warn({ event: "configuration_reviews.submit.retry", ...inTheLog(config), pgCode }, "submit met a lock conflict");
      return SEND_RETRY;
    }
    if (!(error instanceof StoredPlanUnreadable)) throw error;
    log.error({ event: "plan.document_unreadable" }, error.message);
    return SEND_UNREADABLE;
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

interface ReviewRoutesOpts {
  readonly db: Database;
}

/**
 * A version as this reader is given it. Whoever sent the layout, its event's hours were written into the version as they
 * then stood; a reader who is not one of the venue's own people is told only that the venue has them. Whoever is let in
 * to the event reads its hours on the sheet itself, from the Diary as it is now.
 */
function versionFor(user: JwtUser, venueId: string, version: ConfigurationSheetSnapshot): ConfigurationSheetSnapshot {
  const review = version.payload.gangwayReview;
  // A state that was frozen with a gangway decided nothing: the decisions are a record of their own (GET /:id/review/gangways).
  const payload = review === undefined || review === null ? version.payload : { ...version.payload, gangwayReview: gangwaysAsMeasured(review) };
  if (payload.timing === null || canManageVenue(user, venueId)) return { ...version, payload };
  return { ...version, payload: { ...payload, timing: null, hoursWithVenue: true } };
}

/**
 * Which version of this layout a move in its review was about: the newest that there was at the time. A version and the
 * move that sent it are written in one transaction, at one time. Null before the first, and where the next one that is kept
 * does not follow on it: the one between them is no longer kept, and nobody can say which of the two it was.
 */
async function versionsByTime(db: Database, configId: string): Promise<(at: Date) => number | null> {
  const kept = await db.select({ version: configurationSheetSnapshots.version, createdAt: configurationSheetSnapshots.createdAt })
    .from(configurationSheetSnapshots)
    .where(eq(configurationSheetSnapshots.configurationId, configId))
    .orderBy(asc(configurationSheetSnapshots.version));
  return (at) => {
    const then = kept.filter(({ createdAt }) => createdAt.getTime() <= at.getTime()).length;
    const newest = kept[then - 1], next = kept[then];
    return newest === undefined || (next !== undefined && next.version !== newest.version + 1) ? null : newest.version;
  };
}

/** Whether this person decides reviews at this venue: they approve its layouts, and decide on their gangways. */
function reviewsHere(user: JwtUser, venueId: string): boolean {
  return isVenueReviewRole(reviewRole(user, venueId));
}

/**
 * Whether this person decides on the tight gangways of this venue's layouts: whoever reviews them, and a hallkeeper of
 * that venue, who sets the room and is there when the office is not. Asked by the gangways' own routes alone. No other
 * decision of a review is a hallkeeper's.
 */
function decidesGangwaysHere(user: JwtUser, venueId: string): boolean {
  return reviewsHere(user, venueId) || (user.role === "hallkeeper" && user.venueId === venueId);
}

/**
 * The version whose tight gangways this person is given. The newest, for whoever reviews the layout and whoever owns it,
 * and for a hallkeeper while one can be decided. Everybody else on the floor, and a hallkeeper at any other time, is
 * given the approved one, as GET /:configId/snapshot/latest gives them that version. A layout that its planner has taken
 * back is theirs alone, versions and all.
 */
async function gangwaysVersionFor(db: Database, user: JwtUser, config: ConfigLookup): Promise<ConfigurationSheetSnapshot | null> {
  const isOwner = config.userId === user.id;
  if (config.reviewStatus === "draft" && !isOwner && !isPlatformAdmin(user)) return null;
  const newest = isOwner || reviewsHere(user, config.venueId) || isPlatformAdmin(user)
    || (decidesGangwaysHere(user, config.venueId) && gangwaysBeingDecided(config.reviewStatus));
  return newest ? getLatestSnapshot(db, config.id) : getLatestApprovedSnapshot(db, config.id);
}

export async function configurationReviewRoutes(
  server: FastifyInstance,
  opts: ReviewRoutesOpts,
): Promise<void> {
  const { db } = opts;

  const frontendUrl = process.env["FRONTEND_URL"] ?? null;

  /**
   * Notify the venue: one email to each person who can decide the review
   * (staff, managers and admins), idempotent per (submission, recipient)
   * so a retried submit doesn't double-send. A
   * layout sent again unchanged keeps its snapshot, so the submission's
   * own time tells the second sending from the first.
   */
  async function announceSubmission(
    request: FastifyRequest,
    config: ConfigLookup,
    submitted: Pick<ConfigurationSheetSnapshot, "id" | "version">,
    submittedAt: Date,
  ): Promise<void> {
    const baseFeUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
    await noticesAfterMove(request.log, "submit", config.id, async () => {
      const ctx = await loadReviewEmailContext(db, config, request.user);
      // The dashboard has never had a `/dashboard/reviews/:id` route — that URL
      // fell through to the router's catch-all, so every "Open Review" button in
      // every submission email led nowhere. `?view=` is the dashboard's real
      // view vocabulary (DashboardPage reads it from the query string) and
      // `config=` selects the submission to open.
      const reviewUrl = `${baseFeUrl}/dashboard?view=reviews&config=${config.id}`;
      for (const recipient of ctx.reviewers) {
        // Whoever submitted it is not told of their own submission: a venue
        // admin or manager sending a layout in is now on this list too.
        if (recipient.id === ctx.actor.id) continue;
        fireEmail(
          db,
          request.log,
          recipient.email,
          `config-submitted:${submitted.id}:${String(submittedAt.getTime())}:${recipient.id}`,
          configSubmitted({
            eventName: config.name,
            venueName: ctx.venueName,
            spaceName: ctx.spaceName,
            snapshotVersion: submitted.version,
            submittedByName: ctx.actor.displayName,
            reviewUrl,
          }),
        );
      }
    });
  }

  /**
   * The submit of a plan kept as one document, once its caller has been let in. A body with no revision is an older
   * planner's, which cannot show such a plan as it is. It is told where the plan is before it is told that: a plan that
   * went from the new planner has gone, and a tab left open must not say that it has not.
   */
  async function submitDocumentPlan(request: FastifyRequest, reply: FastifyReply, config: ConfigLookup, namesRevision: boolean): Promise<FastifyReply> {
    if (!namesRevision) {
      if (canTransition(config.reviewStatus, "submitted", reviewRole(request.user, config.venueId))) return reply.status(409).send(PLAN_FORMAT_NEWER_REFUSAL);
      return reply.status(409).send(notFromThisState(config.reviewStatus, config.submittedAt).body);
    }
    const key = z.uuid().safeParse(request.headers[PLAN_SEND_KEY_HEADER]);
    if (!key.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: [{ path: [PLAN_SEND_KEY_HEADER], message: "Idempotency-Key must be a uuid" }] });
    }
    const body = PlanSendRequestSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });

    const baseUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
    const outcome = await sendPlanDocument(db, config, { planId: config.id, key: key.data, request: body.data, user: request.user, baseUrl }, request.log);
    if (outcome.kind === "refused") return reply.status(outcome.status).send(outcome.body);

    const { send, plan, movedFrom } = outcome;
    if (movedFrom !== null) incrementCounter("configuration_review_transition_total", { from: movedFrom, to: "submitted" });
    // A plan that was taken back since, or sent again, is not announced for this send any more.
    if (plan.reviewStatus === "submitted" && plan.submittedAt?.getTime() === send.sentAt.getTime()) {
      await announceSubmission(request, plan, { id: send.snapshotId, version: send.version }, send.sentAt);
    }
    const answer: PlanSendAnswer = { data: {
      snapshot: { version: send.version, revision: send.revision, contentDigest: send.contentDigest, frozenAt: send.frozenAt.toISOString(), created: send.created },
      sentAt: send.sentAt.toISOString(), name: plan.name, reviewStatus: plan.reviewStatus, replayed: movedFrom === null,
    } };
    return reply.header("idempotency-replay", String(movedFrom === null)).send(answer);
  }

  // -------------------------------------------------------------------------
  // POST /:configId/review/submit — planner submits for approval
  //
  // From a draft: idempotent. If the layout is identical to the latest
  // snapshot the call returns 200 with { created: false }, leaving
  // review_status untouched. Otherwise a new snapshot is created and
  // review_status advances to "submitted".
  //
  // From changes_requested, rejected or withdrawn the planner is sending
  // the layout back to the venue, so it always advances to "submitted":
  // with a new snapshot when they changed it, or with the latest (the
  // one the venue sent back, never approved) when they did not.
  //
  // A plan kept as one document goes another way (submitDocumentPlan above):
  // it is sent by the version its sender saw, and a draft that was unchanged
  // since an earlier version goes too, because its sender pressed Send.
  // -------------------------------------------------------------------------

  server.post("/:configId/review/submit", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const body = SubmitBody.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const namesRevision = typeof request.body === "object" && request.body !== null && Object.hasOwn(request.body, "revision");
    if (!isRowPlanFormat(config.planFormat)) return submitDocumentPlan(request, reply, config, namesRevision);
    // Whoever names a revision means one version of a document. A layout kept as rows has none to hold to it.
    if (namesRevision) return reply.status(409).send(SENDING_NOT_OPEN.body);

    if (!canTransition(config.reviewStatus, "submitted", reviewRole(request.user, config.venueId))) {
      return reply.status(409).send({
        error: `Cannot submit from state '${config.reviewStatus}'`,
        code: "INVALID_TRANSITION",
        currentStatus: config.reviewStatus,
      });
    }

    const baseUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;

    let snapshot;
    let created: boolean;
    let submittedAt: Date | null;
    try {
      const result = await db.transaction(async tx => {
        const current = await loadConfig(tx, config.id, true);
        if (current === null) throw new ConfigurationNotFoundError(config.id);
        if (current.reviewStatus !== config.reviewStatus || !isRowPlanFormat(current.planFormat)) throw new SnapshotConflictError(config.id);
        // Asked while the layout is held, so no save comes between this and the version that is made of it.
        const { seenRevision } = body.data;
        if (seenRevision !== undefined && seenRevision !== current.revision) throw new SeenRevisionError(seenRevision, current.revision);
        const scope = body.data.notifyTeam ? null : await internalDemoReviewScope(tx, current, request.user, true);
        if (!body.data.notifyTeam && scope === null) throw new InternalDemoReviewForbiddenError();
        const result = await createSnapshot(tx, { configId: config.id, createdBy: request.user.id, baseUrl });
        // A draft identical to its latest snapshot stays as it is; a layout
        // the venue sent back, or its planner withdrew, goes back to them.
        if (!result.created && current.reviewStatus === "draft") return { ...result, submittedAt: null };
        const note = body.data.note?.trim();
        const at = new Date();
        const moved = await executeTransition({ db: tx, config: current, toStatus: "submitted",
          changedBy: request.user.id,
          note: note !== undefined && note.length > 0 ? note : null,
          extraColumns: { submittedAt: at }, deferCounter: true });
        // Holding the row, only a lock conflict at this write can stop it:
        // say so as a conflict, which rolls the new snapshot back with it.
        if (moved.kind !== "moved") throw new SnapshotConflictError(config.id);
        if (scope !== null) await recordSuppressedReviewNotifications(tx, {
          configurationId: config.id, snapshotId: result.snapshot.id,
          actorUserId: request.user.id, eventIds: scope, transition: "submitted",
        });
        return { ...result, submittedAt: at };
      });
      snapshot = result.snapshot;
      created = result.created;
      submittedAt = result.submittedAt;
    } catch (err) {
      if (err instanceof InternalDemoReviewForbiddenError) return reply.status(403).send({ error: err.message, code: "INTERNAL_DEMO_REVIEW_REQUIRED" });
      if (err instanceof ConfigurationNotFoundError) {
        return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
      }
      if (err instanceof SeenRevisionError) {
        return reply.status(409).send({ ...revisionConflictBody(err.seen, err.current), error: "The layout was changed after you last saw it, so it was not sent. Look at it as it is now, then send it." });
      }
      if (err instanceof SnapshotConflictError) {
        // Two concurrent submits both tried to insert the same next
        // version. The unique constraint rejected the loser. Map to 409
        // so the client can show "another submission is in flight, please
        // refresh" instead of the generic error banner.
        return reply.status(409).send({
          error: "Another submission is in progress for this configuration. Please refresh and try again.",
          code: "SNAPSHOT_CONFLICT",
        });
      }
      // A deadlock with a write that took migration 0058's global lock before
      // this submit's snapshot needed it: nothing was submitted.
      const pgCode = lockConflictOf(err);
      if (pgCode !== null) {
        request.log.warn({ event: "configuration_reviews.submit.retry", ...inTheLog(config), pgCode }, "submit met a lock conflict");
        return reply.status(409).send(RETRY_ANSWER);
      }
      throw err;
    }

    if (submittedAt === null) {
      return { data: { created: false, snapshot: versionFor(request.user, config.venueId, snapshot), reviewStatus: config.reviewStatus, notificationPolicy: "not_sent_no_change" } };
    }

    incrementCounter("configuration_review_transition_total", { from: config.reviewStatus, to: "submitted" });

    if (body.data.notifyTeam) await announceSubmission(request, config, snapshot, submittedAt);
    return { data: { created, snapshot: versionFor(request.user, config.venueId, snapshot), reviewStatus: "submitted" as const,
      notificationPolicy: body.data.notifyTeam ? "team_requested" : "suppressed_demo" } };
  });

  // -------------------------------------------------------------------------
  // POST /:configId/review/start-review — staff claims the review
  // -------------------------------------------------------------------------

  server.post("/:configId/review/start-review", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    if (!canTransition(config.reviewStatus, "under_review", reviewRole(request.user, config.venueId))) {
      return reply.status(409).send({
        error: `Cannot start review from state '${config.reviewStatus}'`,
        code: "INVALID_TRANSITION",
        currentStatus: config.reviewStatus,
      });
    }

    const moved = await executeTransition({
      db,
      config,
      toStatus: "under_review",
      changedBy: request.user.id,
      note: null,
    });
    if (moved.kind !== "moved") return sendNotMoved(db, reply, config, moved);

    return { data: { reviewStatus: "under_review" as const } };
  });

  // -------------------------------------------------------------------------
  // GET /:configId/review/gangways — the tight gangways of the newest version
  //
  // For whoever reviews the layout, for whoever owns it, and for the venue's
  // hallkeeper while they can be decided; at any other time, and for everybody
  // else on the floor, the approved version's (gangwaysVersionFor). An owner is
  // not told what the venue has decided while it is still looking.
  // -------------------------------------------------------------------------

  server.get("/:configId/review/gangways", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }
    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const snapshot = await gangwaysVersionFor(db, request.user, config);
    if (snapshot === null) {
      return reply.status(404).send({ error: "No snapshot available", code: "SNAPSHOT_NOT_FOUND" });
    }
    const decisions = await decisionsOnRecord(db, config.id);
    const ours = canManageVenue(request.user, config.venueId);
    const read = gangwaysAsRead(
      snapshot,
      decisions,
      ours ? { kind: "venue", userId: request.user.id } : { kind: "outside" },
      { status: config.reviewStatus, mayDecide: decidesGangwaysHere(request.user, config.venueId), answered: await venueHasAnswered(db, config.id, config.reviewStatus) },
    );
    const earlier = read.measured || !ours ? null : await earlierTightGangways(db, config.id, snapshot.version, decisions, request.user.id);
    return { data: { ...read, ...(earlier === null ? {} : { earlier }) } };
  });

  // -------------------------------------------------------------------------
  // GET /:configId/review/gangways/plan — the plan to decide them on
  //
  // For whoever decides on them, and nobody else: whose event it is, who sent
  // the layout, and the plan of the version that the route above lists, with
  // the room, its pieces and their labels. A hallkeeper reads no version that
  // is still looked at, so a note, a guest or a message in it is not given here.
  // -------------------------------------------------------------------------

  server.get("/:configId/review/gangways/plan", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }
    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (!decidesGangwaysHere(request.user, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    return { data: await gangwaysPlanOf(db, config, await gangwaysVersionFor(db, request.user, config)) };
  });

  // -------------------------------------------------------------------------
  // POST /:configId/review/gangways — the venue decides on tight gangways
  //
  // For whoever reviews the layout, and for a hallkeeper of its venue.
  // One press decides one place or every place along a wall. It emails nobody,
  // and can be followed by another until the layout is approved. It needs an
  // Idempotency-Key, a uuid for each press: the same press sent again after a
  // lost answer decides nothing twice and is answered as the first was.
  // -------------------------------------------------------------------------

  server.post("/:configId/review/gangways", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }
    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (!decidesGangwaysHere(request.user, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const key = z.uuid().safeParse(request.headers["idempotency-key"]);
    if (!key.success) {
      return reply.status(400).send({ error: "Send an Idempotency-Key: a uuid for this press", code: "VALIDATION_ERROR", details: [{ path: ["idempotency-key"], message: "Send an Idempotency-Key: a uuid for this press" }] });
    }
    const body = DecideGangwaysSchema.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });
    }

    let outcome: DecideGangwaysOutcome;
    try {
      outcome = await decideGangways(db, {
        configId: config.id,
        venueId: config.venueId,
        userId: request.user.id,
        pressKey: key.data.toLowerCase(),
        press: body.data,
      });
    } catch (err) {
      // Rolled back whole: a deadlock, a serialisation failure, or this key used in the same moment for another layout.
      if (lockConflictOf(err) === null && !isUniqueViolation(err)) throw err;
      request.log.warn({ event: "configuration_reviews.gangways.retry", ...inTheLog(config) }, "a gangway decision met a lock conflict");
      return reply.status(409).send(RETRY_ANSWER);
    }
    if (outcome.kind === "refused") return reply.status(outcome.status).send(outcome.body);
    if (outcome.kind !== "made") return sendReviewMoved(db, reply, config.id, outcome.kind);
    reply.header("idempotency-replay", String(outcome.replay));
    return reply.status(outcome.replay ? 200 : 201).send({ data: outcome.gangways });
  });

  // -------------------------------------------------------------------------
  // POST /:configId/review/approve — staff approves
  //
  // Invariant: approval requires a snapshot. If none exists → 409. Every place
  // of it under the gangway guidance is accepted first, else 409 and the list
  // of what waits. A version whose planner did not measure has no such list,
  // and is approved as before.
  // -------------------------------------------------------------------------

  server.post("/:configId/review/approve", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const body = ApproveBody.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    if (!canTransition(config.reviewStatus, "approved", reviewRole(request.user, config.venueId))) {
      return reply.status(409).send({
        error: `Cannot approve from state '${config.reviewStatus}'`,
        code: "INVALID_TRANSITION",
        currentStatus: config.reviewStatus,
      });
    }

    const latest = await getLatestSnapshot(db, config.id);
    if (latest === null) {
      return reply.status(409).send({
        error: "Cannot approve a configuration with no snapshot",
        code: "NO_SNAPSHOT",
      });
    }
    // The transaction below holds this version as the latest to commit.
    if (body.data.snapshotId !== undefined && body.data.snapshotId !== latest.id) {
      return sendReviewMoved(db, reply, config.id, "superseded");
    }

    const note = body.data.note?.trim();
    const trimmedNote = note !== undefined && note.length > 0 ? note : null;
    let approved;
    try {
      approved = await db.transaction(async tx => {
        const current = await loadConfig(tx, config.id, true);
        if (current === null || current.reviewStatus !== config.reviewStatus) throw new SnapshotConflictError(config.id);
        const scope = body.data.notifyTeam ? null : await internalDemoReviewScope(tx, current, request.user, true);
        if (!body.data.notifyTeam && scope === null) throw new InternalDemoReviewForbiddenError();
        const stillLatest = await getLatestSnapshot(tx, config.id);
        if (stillLatest?.id !== latest.id) throw new SnapshotConflictError(config.id);
        // The layout is held, so nobody can refuse a gangway between this look and the approval.
        await holdUndecidedGangways(tx, config.id, stillLatest, current.reviewStatus, request.user.id);
        const result = await approveSnapshot(tx, latest.id, request.user.id);
        await appendReviewHistory(tx, { configurationId: config.id, fromStatus: current.reviewStatus,
          toStatus: "approved", changedBy: request.user.id, note: trimmedNote });
        if (scope !== null) await recordSuppressedReviewNotifications(tx, {
          configurationId: config.id, snapshotId: result.id, actorUserId: request.user.id,
          eventIds: scope, transition: "approved",
        });
        return result;
      });
    } catch (err) {
      if (err instanceof InternalDemoReviewForbiddenError) return reply.status(403).send({ error: err.message, code: "INTERNAL_DEMO_REVIEW_REQUIRED" });
      if (err instanceof SnapshotConflictError) return reply.status(409).send({ error: "The review changed. Refresh before approving.", code: "SNAPSHOT_CONFLICT" });
      if (err instanceof GangwaysUndecidedError) return reply.status(409).send({ error: err.message, code: GANGWAY_REFUSALS.undecided, details: err.gangways });
      if (err instanceof SnapshotNotFoundError) {
        return reply.status(404).send({ error: "Snapshot not found", code: "SNAPSHOT_NOT_FOUND" });
      }
      if (err instanceof SnapshotAlreadyApprovedError) {
        return reply.status(409).send({ error: "Snapshot already approved", code: "SNAPSHOT_ALREADY_APPROVED" });
      }
      // A deadlock with a move that took migration 0058's global lock before
      // this approve's first write needed it: nothing was approved.
      if (lockConflictOf(err) !== null) {
        request.log.warn({ event: "configuration_reviews.approve.retry", ...inTheLog(config) }, "approve met a lock conflict");
        return reply.status(409).send(RETRY_ANSWER);
      }
      throw err;
    }

    // No PDF is rendered or stored here. The sheet can carry allergy and
    // access notes, so it is served only by the signed-in
    // /hallkeeper/:configId/sheet route, rendered per request; nothing is
    // written to a bucket and `snapshot.pdfUrl` is never set.

    // Notify planner + every hallkeeper on duty at the venue. The two
    // emails are intentionally distinct: planner's CTA is planner / sheet
    // preview; hallkeeper's CTA is the day-of sheet.
    const baseFeUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
    // Taken as it stands now: the notices below may run after the answer.
    const decided = approved;
    await noticesAfterMove(request.log, "approve", config.id, async () => {
      const ctx = await loadReviewEmailContext(db, config, request.user);
      const hallkeeperUrl = `${baseFeUrl}/hallkeeper/${config.id}`;
      const editorUrl = `${baseFeUrl}/plan/${config.id}`;
      const approvedAtIso = decided.approvedAt ?? new Date().toISOString();

      // Emit a typed `approval.recorded` event AFTER the audit history
      // row is appended + the email context is resolved. Subscribers
      // (registered during `buildServer`) handle their own concerns:
      // analytics, webhooks, Slack pings, future integrations.
      // Emitting is non-blocking; hot path stays snappy.
      emitEvent(request.log, "approval.recorded", {
        configId: config.id,
        snapshotId: decided.id,
        version: decided.version,
        sourceHash: decided.sourceHash,
        approval: {
          version: decided.version,
          approvedAt: approvedAtIso,
          approverName: ctx.actor.displayName,
        },
        payload: decided.payload,
      });

      if (body.data.notifyTeam && ctx.planner !== null) {
        fireEmail(
          db,
          request.log,
          ctx.planner.email,
          `config-approved:${decided.id}:${ctx.planner.id}`,
          configApproved({
            eventName: config.name,
            venueName: ctx.venueName,
            spaceName: ctx.spaceName,
            snapshotVersion: decided.version,
            approvedByName: ctx.actor.displayName,
            approvedAt: approvedAtIso,
            hallkeeperUrl,
            editorUrl,
            note: trimmedNote,
          }),
        );
      }

      const hallkeepers = body.data.notifyTeam ? ctx.hallkeepers : [];
      const bookedDay = hallkeepers.length === 0 ? null : await bookedDayOf(db, config, ctx.timeZone);
      for (const hk of hallkeepers) {
        fireEmail(
          db,
          request.log,
          hk.email,
          `hallkeeper-notified:${decided.id}:${hk.id}`,
          hallkeeperNotified({
            eventName: config.name,
            venueName: ctx.venueName,
            spaceName: ctx.spaceName,
            snapshotVersion: decided.version,
            bookedDay,
            hallkeeperUrl,
          }),
        );
      }

    });

    return { data: { reviewStatus: "approved" as const, snapshot: approved,
      notificationPolicy: body.data.notifyTeam ? "team_requested" : "suppressed_demo" } };
  });

  // -------------------------------------------------------------------------
  // POST /:configId/review/reject — staff rejects (note required)
  // -------------------------------------------------------------------------

  server.post("/:configId/review/reject", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const body = RequiredNoteBody.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({
        error: "A rejection note is required",
        code: "VALIDATION_ERROR",
        details: body.error.issues,
      });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    if (!canTransition(config.reviewStatus, "rejected", reviewRole(request.user, config.venueId))) {
      return reply.status(409).send({
        error: `Cannot reject from state '${config.reviewStatus}'`,
        code: "INVALID_TRANSITION",
        currentStatus: config.reviewStatus,
      });
    }

    const moved = await executeTransition({
      db,
      config,
      toStatus: "rejected",
      changedBy: request.user.id,
      note: body.data.note,
      judgedSnapshotId: body.data.snapshotId,
    });
    if (moved.kind !== "moved") return sendNotMoved(db, reply, config, moved);

    // Notify planner with the reviewer's note so they know why. Keyed by this
    // decision: a layout sent back unchanged keeps its version, and the
    // venue's next answer on it is a new email, not a repeat of this one.
    const baseFeUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
    await noticesAfterMove(request.log, "reject", config.id, async () => {
      const ctx = await loadReviewEmailContext(db, config, request.user);
      const latest = await getLatestSnapshot(db, config.id);
      const snapshotVersion = latest?.version ?? 1;
      if (ctx.planner !== null) {
        fireEmail(
          db,
          request.log,
          ctx.planner.email,
          `config-rejected:${moved.historyId}:${ctx.planner.id}`,
          configRejected({
            eventName: config.name,
            venueName: ctx.venueName,
            spaceName: ctx.spaceName,
            snapshotVersion,
            rejectedByName: ctx.actor.displayName,
            editorUrl: `${baseFeUrl}/plan/${config.id}`,
            note: body.data.note,
          }),
        );
      }

    });

    return { data: { reviewStatus: "rejected" as const } };
  });

  // -------------------------------------------------------------------------
  // POST /:configId/review/request-changes — staff asks for revisions
  // -------------------------------------------------------------------------

  server.post("/:configId/review/request-changes", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const body = RequiredNoteBody.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({
        error: "A changes-requested note is required",
        code: "VALIDATION_ERROR",
        details: body.error.issues,
      });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    if (!canTransition(config.reviewStatus, "changes_requested", reviewRole(request.user, config.venueId))) {
      return reply.status(409).send({
        error: `Cannot request changes from state '${config.reviewStatus}'`,
        code: "INVALID_TRANSITION",
        currentStatus: config.reviewStatus,
      });
    }

    const moved = await executeTransition({
      db,
      config,
      toStatus: "changes_requested",
      changedBy: request.user.id,
      note: body.data.note,
      judgedSnapshotId: body.data.snapshotId,
    });
    if (moved.kind !== "moved") return sendNotMoved(db, reply, config, moved);

    // Notify planner with the list of requested changes, keyed by this
    // decision as the rejection's email is.
    const baseFeUrl = frontendUrl ?? `${request.protocol}://${request.hostname}`;
    await noticesAfterMove(request.log, "request-changes", config.id, async () => {
      const ctx = await loadReviewEmailContext(db, config, request.user);
      const latest = await getLatestSnapshot(db, config.id);
      const snapshotVersion = latest?.version ?? 1;
      if (ctx.planner !== null) {
        fireEmail(
          db,
          request.log,
          ctx.planner.email,
          `config-changes-requested:${moved.historyId}:${ctx.planner.id}`,
          configChangesRequested({
            eventName: config.name,
            venueName: ctx.venueName,
            spaceName: ctx.spaceName,
            snapshotVersion,
            requestedByName: ctx.actor.displayName,
            editorUrl: `${baseFeUrl}/plan/${config.id}`,
            note: body.data.note,
          }),
        );
      }

    });

    return { data: { reviewStatus: "changes_requested" as const } };
  });

  // -------------------------------------------------------------------------
  // POST /:configId/review/withdraw — planner (or staff) pulls submission
  // -------------------------------------------------------------------------

  server.post("/:configId/review/withdraw", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const body = OptionalNoteBody.safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: "Invalid body", code: "VALIDATION_ERROR", details: body.error.issues });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    if (!canTransition(config.reviewStatus, "withdrawn", reviewRole(request.user, config.venueId))) {
      return reply.status(409).send({
        error: `Cannot withdraw from state '${config.reviewStatus}'`,
        code: "INVALID_TRANSITION",
        currentStatus: config.reviewStatus,
      });
    }

    const note = body.data.note?.trim();
    const moved = await executeTransition({
      db,
      config,
      toStatus: "withdrawn",
      changedBy: request.user.id,
      note: note !== undefined && note.length > 0 ? note : null,
    });
    if (moved.kind !== "moved") return sendNotMoved(db, reply, config, moved);

    return { data: { reviewStatus: "withdrawn" as const } };
  });

  // -------------------------------------------------------------------------
  // POST /:configId/review/archive — staff closes out post-event
  // -------------------------------------------------------------------------

  server.post("/:configId/review/archive", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    if (!canTransition(config.reviewStatus, "archived", reviewRole(request.user, config.venueId))) {
      return reply.status(409).send({
        error: `Cannot archive from state '${config.reviewStatus}'`,
        code: "INVALID_TRANSITION",
        currentStatus: config.reviewStatus,
      });
    }

    const moved = await executeTransition({
      db,
      config,
      toStatus: "archived",
      changedBy: request.user.id,
      note: null,
    });
    if (moved.kind !== "moved") return sendNotMoved(db, reply, config, moved);

    return { data: { reviewStatus: "archived" as const } };
  });

  // -------------------------------------------------------------------------
  // GET /:configId/review/history — audit timeline (oldest-first)
  // -------------------------------------------------------------------------

  server.get("/:configId/review/history", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    // LEFT JOIN users — the history row may have `changed_by = NULL`
    // (system-automatic transition) or point at a user who has since
    // been deleted. Both cases produce `changedByName: null` in the
    // response. The raw UUID is NOT returned; planners could otherwise
    // enumerate staff IDs via a visible timeline.
    const rows = await db.select({
      id: configurationReviewHistory.id,
      configurationId: configurationReviewHistory.configurationId,
      fromStatus: configurationReviewHistory.fromStatus,
      toStatus: configurationReviewHistory.toStatus,
      changedByDisplayName: users.displayName,
      changedByName: users.name,
      note: configurationReviewHistory.note,
      createdAt: configurationReviewHistory.createdAt,
    })
      .from(configurationReviewHistory)
      .leftJoin(users, eq(configurationReviewHistory.changedBy, users.id))
      .where(eq(configurationReviewHistory.configurationId, config.id))
      .orderBy(asc(configurationReviewHistory.createdAt));
    const versionAt = await versionsByTime(db, config.id);

    return {
      data: {
        configurationId: config.id,
        entries: rows.map((r) => ({
          id: r.id,
          configurationId: r.configurationId,
          fromStatus: r.fromStatus,
          toStatus: r.toStatus,
          changedByName: r.changedByDisplayName ?? r.changedByName,
          note: r.note,
          version: versionAt(r.createdAt),
          createdAt: r.createdAt.toISOString(),
        })),
      },
    };
  });

  // -------------------------------------------------------------------------
  // GET /:configId/review/available-transitions — UI helper
  // -------------------------------------------------------------------------

  server.get("/:configId/review/available-transitions", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const available: ConfigurationReviewStatus[] = [];
    for (const target of CONFIGURATION_REVIEW_STATUSES) {
      if (target === config.reviewStatus) continue;
      if (canTransition(config.reviewStatus, target, reviewRole(request.user, config.venueId))) {
        available.push(target);
      }
    }

    return {
      data: {
        configurationId: config.id,
        currentStatus: config.reviewStatus,
        availableTransitions: available,
        internalDemoReviewEligible: await internalDemoReviewScope(db, config, request.user) !== null,
      },
    };
  });

  // -------------------------------------------------------------------------
  // GET /reviews/pending — venue-scoped list of reviews awaiting action
  //
  // Role-scoped results:
  //   - platform admin: all pending reviews across all venues
  //   - the venue review roles (state-machines/config-review.ts
  //     VENUE_REVIEW_ROLES — staff, manager, admin): pending reviews for
  //     their venue (submitted, under_review, changes_requested)
  //   - other:  403 — only approvers can browse the pending queue
  //
  // The gate is the transition table's own role set, not a copy of it. When
  // the widening to manager was made in the state machine alone, a manager
  // could approve or archive a review it was not allowed to list.
  //
  // "pending" intentionally includes `changes_requested` because from the
  // approver's perspective, a config the planner has revised needs re-review.
  // Sorted by most-recently-submitted first so stale claims surface at the
  // top of the staff's attention.
  // -------------------------------------------------------------------------

  server.get("/reviews/pending", { preHandler: [authenticate] }, async (request, reply) => {
    const user = request.user;
    const platformAdmin = isPlatformAdmin(user);
    if (!platformAdmin && !isVenueReviewRole(user.role)) {
      return reply.status(403).send({
        error: "Only approvers can list pending reviews",
        code: "FORBIDDEN",
      });
    }

    // Mutable array satisfies drizzle's inArray signature (which expects a
    // writable string[] rather than a readonly tuple).
    const pendingStatuses: string[] = [
      "submitted",
      "under_review",
      "changes_requested",
    ];

    const scopedRows = platformAdmin
      ? await db.select({
          id: configurations.id,
          name: configurations.name,
          venueId: configurations.venueId,
          spaceId: configurations.spaceId,
          userId: configurations.userId,
          reviewStatus: configurations.reviewStatus,
          submittedAt: configurations.submittedAt,
          updatedAt: configurations.updatedAt,
          guestCount: configurations.guestCount,
        })
          .from(configurations)
          .where(and(
            isNull(configurations.deletedAt),
            inArray(configurations.reviewStatus, pendingStatuses),
          ))
          .orderBy(asc(configurations.submittedAt))
      : user.venueId === null
        ? []
        : await db.select({
            id: configurations.id,
            name: configurations.name,
            venueId: configurations.venueId,
            spaceId: configurations.spaceId,
            userId: configurations.userId,
            reviewStatus: configurations.reviewStatus,
            submittedAt: configurations.submittedAt,
            updatedAt: configurations.updatedAt,
            guestCount: configurations.guestCount,
          })
            .from(configurations)
            .where(and(
              eq(configurations.venueId, user.venueId),
              isNull(configurations.deletedAt),
              inArray(configurations.reviewStatus, pendingStatuses),
            ))
            .orderBy(asc(configurations.submittedAt));

    // The desk's row facts: room, planner, event date, and who moved each
    // review into its stage, and when.
    const facts = await pendingReviewFacts(db, scopedRows);

    return {
      data: {
        entries: scopedRows.map((r) => ({
          id: r.id,
          name: r.name,
          venueId: r.venueId,
          spaceId: r.spaceId,
          userId: r.userId,
          reviewStatus: r.reviewStatus as ConfigurationReviewStatus,
          submittedAt: r.submittedAt === null ? null : r.submittedAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
          guestCount: r.guestCount,
          ...facts.get(r.id),
        })),
      },
    };
  });

  // -------------------------------------------------------------------------
  // GET /reviews/gangways-waiting — the line on the Day Board
  //
  // The layouts of the reader's own venue with a gangway that nobody has
  // decided, for whoever decides on them there. An account without a venue
  // has no board, and is refused.
  // -------------------------------------------------------------------------

  server.get("/reviews/gangways-waiting", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { venueId } = request.user;
    if (venueId === null || !decidesGangwaysHere(request.user, venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    return { data: await gangwaysWaitingAt(db, venueId) };
  });

  // -------------------------------------------------------------------------
  // Presence — review-sessions heartbeat + active-viewers list
  //
  // Two staff members opening the same review should see each other so
  // they don't double-approve. Polling-based: client heartbeats every
  // ~10s while the review detail is open, and polls the viewers
  // endpoint to render the presence badge. No WebSocket — works behind
  // any HTTP proxy and survives server restarts without reconnect.
  //
  // Auth: both endpoints require the caller to pass `canAccessResource`
  // — planners can only heartbeat their own configs, staff can
  // heartbeat any config at their venue.
  // -------------------------------------------------------------------------

  server.post("/:configId/review/viewers/heartbeat", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }
    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    await heartbeatReviewSession(db, params.data.configId, request.user.id);
    return { data: { ok: true } };
  });

  server.get("/:configId/review/viewers", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }
    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }
    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }
    const viewers = await listActiveReviewers(db, params.data.configId, request.user.id);
    return { data: { configurationId: params.data.configId, viewers } };
  });

  server.delete("/:configId/review/viewers/self", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }
    // Explicit leave — always safe for the caller themselves (no
    // canAccessResource needed because we only ever delete the
    // caller's own row by userId).
    await endReviewSession(db, params.data.configId, request.user.id);
    return { data: { ok: true } };
  });

  // -------------------------------------------------------------------------
  // GET /:configId/snapshot/latest — role-aware read
  // -------------------------------------------------------------------------

  server.get("/:configId/snapshot/latest", { preHandler: [authenticate] }, async (request, reply) => {
    const params = ConfigIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid config ID", code: "VALIDATION_ERROR" });
    }

    const config = await loadConfig(db, params.data.configId);
    if (config === null) {
      return reply.status(404).send({ error: "Configuration not found", code: "NOT_FOUND" });
    }

    if (!canAccessResource(request.user, config.userId, config.venueId)) {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    const isOwner = config.userId === request.user.id;

    // Drafts are the planner's private workspace. A prior submit-then-
    // withdraw cycle can leave an orphaned snapshot row, so we must
    // gate by `reviewStatus` — not just snapshot presence — to stop
    // staff at the same venue from reading stale pre-submission
    // content. Admin and the owner themselves still see drafts.
    if (
      config.reviewStatus === "draft"
      && !isOwner
      && !isPlatformAdmin(request.user)
    ) {
      return reply.status(404).send({ error: "No snapshot available", code: "SNAPSHOT_NOT_FOUND" });
    }

    // The newest version, approved or not, is for whoever reviews it at this
    // venue (a manager decides reviews too) and for the planner whose layout it
    // is: they sent it, and the venue's answer names places on it. It is the
    // version of GET /:configId/review/gangways. Everyone else sees what was
    // approved: a hallkeeper too, who decides on the gangways of a version that
    // waits and is given its plan for that, and never the version itself.
    const snapshot = isOwner || reviewsHere(request.user, config.venueId) || isPlatformAdmin(request.user)
      ? await getLatestSnapshot(db, config.id)
      : await getLatestApprovedSnapshot(db, config.id);

    if (snapshot === null) {
      return reply.status(404).send({ error: "No snapshot available", code: "SNAPSHOT_NOT_FOUND" });
    }

    return { data: versionFor(request.user, config.venueId, snapshot) };
  });
}
