import type { FastifyReply, FastifyRequest } from "fastify";
import { eq, and, inArray, isNull, type SQL } from "drizzle-orm";
import {
  CONFIGURATION_REVIEW_STATUSES,
  ConfigurationReviewStatusSchema,
  isPlannerEditable,
  type ConfigurationReviewStatus,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { connectionWaitRefusalIn } from "../db/connection-wait.js";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
import { configurations } from "../db/schema.js";
import { isRowPlanFormat } from "../lib/plan-format.js";
import { canAccessResource } from "../utils/query.js";
import { isPlatformAdmin, type JwtUser } from "./auth.js";

// ---------------------------------------------------------------------------
// require-editable-config — preHandler that blocks mutations to
// configurations whose review lifecycle is not "editable by planner".
//
// The review workflow (see packages/api/src/routes/configuration-reviews.ts)
// depends on the invariant that a `submitted` / `under_review` / `approved`
// configuration DOES NOT DIVERGE from its snapshot until the planner
// explicitly re-submits. Editing the live config behind the snapshot's
// back would make the hallkeeper's sheet silently stale — the entire
// approval contract would be meaningless.
//
// The layout's own venue admin and platform admins can always bypass
// (audit-logged at the route layer when that path lands in Phase 5).
// Everyone else gets a 409 CONFIG_LOCKED with the current review status
// embedded so the client can render a "withdraw to edit" UX.
// ---------------------------------------------------------------------------

/** Who may make the emergency fix the lock otherwise refuses: the admin of the
 *  layout's own venue, or a platform admin. Another venue's admin who owns a
 *  layout there is its planner, and waits for its review like one. */
export function canOverrideReviewLock(user: Pick<JwtUser, "role" | "venueId" | "platformRole">, venueId: string): boolean {
  return isPlatformAdmin(user) || (user.role === "admin" && user.venueId === venueId);
}

/** What the lock answers whoever it holds back. */
export function configLockedBody<Status extends string>(status: Status): { error: string; code: "CONFIG_LOCKED"; reviewStatus: Status } {
  return {
    error: `Configuration is locked for editing in state '${status}'. Withdraw the submission to edit, or request an admin override.`,
    code: "CONFIG_LOCKED",
    reviewStatus: status,
  };
}

/** Whether the lock holds this user back from a layout of this venue in this state. */
export function lockHolds(user: Pick<JwtUser, "role" | "venueId" | "platformRole">, venueId: string, reviewStatus: string): boolean {
  if (canOverrideReviewLock(user, venueId)) return false;
  const status = ConfigurationReviewStatusSchema.safeParse(reviewStatus);
  return !status.success || !isPlannerEditable(status.data);
}

const EDITABLE_STATUSES = CONFIGURATION_REVIEW_STATUSES.filter(isPlannerEditable);

/** The lock as a condition on a write to the layout's own row. The preHandler
 *  checks before the route runs, and a submit can commit between that check
 *  and the write, so the write itself also names an editable state: a review
 *  begun meanwhile still holds the layout. None for whoever may override. */
export function editableAtWrite(user: Pick<JwtUser, "role" | "venueId" | "platformRole">, venueId: string): SQL | undefined {
  return canOverrideReviewLock(user, venueId) ? undefined : inArray(configurations.reviewStatus, EDITABLE_STATUSES);
}

/**
 * The lock for a write that leaves the layout's own row alone (one placed
 * object): holds the layout's row to the end of the caller's transaction
 * (FOR SHARE, so a submit waits for this write, and this write for a submit
 * under way) and says whether the user may write now. A transaction, never
 * the pool: on the pool the hold would end before the write.
 *
 * Only a row plan takes such a write, so the same read tells the plan's
 * format as well. A plan kept as one document is refused here, in the read
 * that holds the row: a plan turned into one while this read waited is seen,
 * and none is turned into one before the caller's write commits. The format
 * is named before the lock: a layout these routes cannot write is not said to
 * be waiting for a review.
 */
export async function holdEditableRowPlan(
  tx: Transaction,
  configId: string,
  user: Pick<JwtUser, "role" | "venueId" | "platformRole">,
): Promise<
  | { readonly status: "editable" }
  | { readonly status: "not_found" }
  | { readonly status: "format_newer" }
  | { readonly status: "locked"; readonly reviewStatus: string }
> {
  const [row] = await tx.select({ reviewStatus: configurations.reviewStatus, venueId: configurations.venueId, planFormat: configurations.planFormat })
    .from(configurations)
    .where(and(eq(configurations.id, configId), isNull(configurations.deletedAt)))
    .limit(1)
    .for("share");
  if (row === undefined) return { status: "not_found" };
  if (!isRowPlanFormat(row.planFormat)) return { status: "format_newer" };
  return lockHolds(user, row.venueId, row.reviewStatus) ? { status: "locked", reviewStatus: row.reviewStatus } : { status: "editable" };
}

interface RequireEditableConfigOptions {
  /**
   * Name of the URL parameter that carries the configuration id. Use
   * "id" for `/configurations/:id` and "configId" for
   * `/configurations/:configId/objects/...` style routes.
   */
  readonly paramName: string;
}

// UUID v4 shape — matches what `z.string().uuid()` accepts in the route
// handlers. Used to short-circuit the DB lookup when the URL segment is
// obviously not a UUID (e.g. "abc"), so Postgres doesn't throw its own
// invalid-input-syntax error that bubbles up as a 500. The route's own
// Zod parsing then returns a clean 400.
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Build a Fastify preHandler that gates mutations on a configuration's
 * review status. When the configuration is NOT planner-editable and
 * the acting user may not override the lock, the preHandler sends a 409 and returns
 * — the route handler never runs.
 *
 * If the configuration can't be resolved (param missing / row not
 * found / soft-deleted), the preHandler is a no-op and leaves it to
 * the route handler to return its own 400/404. This keeps the
 * middleware strictly additive: it never invents errors the routes
 * don't already surface.
 *
 * A write to a plan kept as one document (lib/plan-format.ts) goes on to
 * its route as well: the format is named before the lock, so nobody is
 * told to wait for a review over a plan the route could not write after
 * it either, and only the route knows whether its write needs a row plan.
 * Nothing is let through by that: every route behind this check names the
 * lock again in the write itself (editableAtWrite, holdEditableRowPlan). A
 * read is answered here as before.
 */
export function requireEditableConfig(
  db: Database,
  options: RequireEditableConfigOptions,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  const { paramName } = options;

  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const params = request.params as Record<string, string | undefined>;
    const id = params[paramName];
    if (id === undefined) return;
    // Let the route's own UUID validator return 400 for malformed ids.
    // Passing a non-UUID into the DB query would cause a pg-side
    // invalid_input_syntax error that Fastify surfaces as a 500.
    if (!UUID_REGEX.test(id)) return;

    // Fail-open on DB errors — with audit logging. Rationale:
    //
    // A true fail-closed here would return 503 before the route's own
    // Zod body-validation runs, breaking any test or client that sends
    // a malformed request expecting a 400. Moving body validation
    // ahead of this middleware is a larger refactor (convert every
    // consuming route's preHandler into an explicit post-validation
    // helper call).
    //
    // The practical risk is bounded: this middleware protects
    // `/configurations/:id` and `/placed-objects/*` writes. A DB
    // error here almost always means the route's own writes also
    // fail, so the lock is still enforced by infra-level failure.
    // What the silent swallow hid was the *signal* — ops couldn't
    // alarm on "lock layer degraded" or audit a pattern of bypass
    // attempts. Logging at ERROR level restores that visibility.
    //
    // The write itself fails closed: it names the lock again in its own
    // statement (editableAtWrite, holdEditableRowPlan).
    let row: { reviewStatus: string; venueId: string; userId: string | null; planFormat: number } | undefined;
    try {
      const rows = await db.select({
        reviewStatus: configurations.reviewStatus,
        venueId: configurations.venueId,
        userId: configurations.userId,
        planFormat: configurations.planFormat,
      })
        .from(configurations)
        .where(and(eq(configurations.id, id), isNull(configurations.deletedAt)))
        .limit(1);
      row = rows[0];
    } catch (err) {
      // No connection within the limit: answered 503 at once. Failing open
      // would make the request wait for a connection a second time in the route.
      if (connectionWaitRefusalIn(err) !== null) throw err;
      request.log.error(
        { err, configId: id, userId: request.user.id },
        "require-editable-config: DB lookup failed; failing open so the route's own handling runs",
      );
      return;
    }

    if (row === undefined) return;
    // Someone the route refuses hears only that, from the route: the lock
    // does not tell them what state another's layout is in.
    if (!canAccessResource(request.user, row.userId, row.venueId)) return;

    const status = row.reviewStatus as ConfigurationReviewStatus;

    // The layout's venue admin, or a platform admin, bypasses the lock —
    // the emergency-fix path. The route layer is responsible for
    // audit-logging admin overrides (Phase 5).
    if (canOverrideReviewLock(request.user, row.venueId)) return;

    if (isPlannerEditable(status)) return;

    const reads = request.method === "GET" || request.method === "HEAD";
    if (!reads && !isRowPlanFormat(row.planFormat)) return;

    return reply.status(409).send(configLockedBody(status));
  };
}
