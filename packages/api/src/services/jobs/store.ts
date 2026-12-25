import { JobStateSchema, STUCK_JOBS_LIMIT, type JobState, type StuckWork } from "@omnitwin/types";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { z, ZodError } from "zod";
import type { Database } from "../../db/client.js";
import { generalAuditLog, jobs } from "../../db/schema.js";
import { withoutEmailAddresses } from "../../observability/redact.js";
import { handlerFailureText, serverCodeOf } from "./failure-text.js";
import {
  jobErrorText, ManualRetryRefused,
  type JobExecutor, type JobKind, type JobRegistry, type JobTransaction, type ManualRetryAsk,
} from "./kinds.js";

// ---------------------------------------------------------------------------
// The job list (T-702): writing a job.
//
// `enqueueJob` runs in the caller's own transaction, so the job exists exactly
// when the caller's change does. Every refusal is decided here, before any
// statement, because a failed statement would abort the caller's transaction
// and with it the caller's own work.
// ---------------------------------------------------------------------------

/** The data given does not fit the kind. The message names kinds and fields, never values. */
export class JobInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JobInputError";
  }
}

export interface EnqueueInput<P> {
  readonly key: string;
  readonly venueId?: string | null;
  /** Default: the database's now(). */
  readonly runAt?: Date;
  readonly payload: P;
}

/** `jobs_key_length`. */
const MAX_KEY_CHARACTERS = 300;
/** `jobs_payload_small`: the size of the payload as the database prints it. */
const MAX_PAYLOAD_BYTES = 2048;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** A conflict can only vanish from view if the row it hit is deleted between the two statements. */
const MAX_READS_AFTER_CONFLICT = 3;

/**
 * Text PostgreSQL can store: no U+0000 (`text` and jsonb cannot hold it) and
 * no half of a surrogate pair (it has no UTF-8 form, so jsonb refuses it).
 */
function isStorableText(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit === 0) return false;
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

/**
 * The text PostgreSQL prints for a jsonb value: JSON with a space after every
 * `:` and `,`. `jobs_payload_small` measures that text, so a payload that fits
 * as `JSON.stringify` can still be over the limit in the table. A string or an
 * object key it cannot store, and a number it prints differently from
 * JavaScript (jsonb never uses an exponent: `1e300` is 301 digits there and 6
 * characters here), is `undefined`: the payload is refused, not measured.
 */
function jsonbText(value: unknown): string | undefined {
  if (typeof value === "string") {
    return isStorableText(value) ? JSON.stringify(value) : undefined;
  }
  if (typeof value === "number") {
    const text = JSON.stringify(value);
    return text.includes("e") ? undefined : text;
  }
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => jsonbText(item));
    return items.every((item) => item !== undefined) ? `[${items.join(", ")}]` : undefined;
  }
  if (value !== null && typeof value === "object") {
    const members: string[] = [];
    for (const [name, member] of Object.entries(value)) {
      const text = jsonbText(member);
      if (!isStorableText(name) || text === undefined) return undefined;
      members.push(`${JSON.stringify(name)}: ${text}`);
    }
    return `{${members.join(", ")}}`;
  }
  return JSON.stringify(value);
}

function describeIssues(error: ZodError): string {
  const issues = error.issues.map((issue) => {
    const path = issue.path.map(String).join(".");
    return `${path === "" ? "(payload)" : path}: ${issue.code}`;
  });
  return issues.join("; ");
}

/** The payload as the kind parsed it, as plain JSON data, no larger than the table allows. */
function checkedPayload<P>(kind: JobKind<P>, payload: P): Record<string, unknown> {
  let parsed: P;
  try {
    parsed = kind.parse(payload);
  } catch (error) {
    if (error instanceof ZodError) {
      throw new JobInputError(`The payload does not fit job kind "${kind.kind}" (${describeIssues(error)})`);
    }
    throw error;
  }
  let data: unknown;
  try {
    data = JSON.parse(JSON.stringify(parsed));
  } catch {
    throw new JobInputError(`The payload of job kind "${kind.kind}" is not plain data`);
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new JobInputError(`The payload of job kind "${kind.kind}" must be an object`);
  }
  const printed = jsonbText(data);
  if (printed === undefined) {
    throw new JobInputError(`The payload of job kind "${kind.kind}" holds text or a number the table cannot store as written`);
  }
  if (Buffer.byteLength(printed, "utf8") > MAX_PAYLOAD_BYTES) {
    throw new JobInputError(`The payload of job kind "${kind.kind}" is over ${String(MAX_PAYLOAD_BYTES)} bytes`);
  }
  return data as Record<string, unknown>;
}

/**
 * Writes the job in the caller's transaction. A second write of the same kind
 * and key changes nothing and says `created: false` with the first one's id.
 *
 * The write is `INSERT ... ON CONFLICT DO NOTHING`, never a caught unique
 * violation: an error inside the caller's transaction would abort the
 * caller's own work. For the same reason every input the table would reject is
 * refused here, before any statement, with `JobInputError`: a key or payload
 * text holding U+0000 or half a surrogate pair, a payload number jsonb prints
 * differently from JavaScript (an exponent), and a payload over its size.
 *
 * One refusal cannot be made without a query: a venue id that has the shape of
 * an id but names no venue fails the table's foreign key and aborts the
 * caller's transaction. A caller must pass a venue it has read in that same
 * transaction (or one it holds a row for), never an id taken on trust.
 */
export async function enqueueJob<P>(
  tx: JobExecutor,
  kind: JobKind<P>,
  input: EnqueueInput<P>,
): Promise<{ readonly id: string; readonly created: boolean }> {
  if (!isStorableText(input.key)) {
    throw new JobInputError(`The key of job kind "${kind.kind}" holds text the table cannot store`);
  }
  const keyLength = Array.from(input.key).length;
  if (keyLength < 1 || keyLength > MAX_KEY_CHARACTERS) {
    throw new JobInputError(`The key of job kind "${kind.kind}" must be 1 to ${String(MAX_KEY_CHARACTERS)} characters`);
  }
  const venueId = input.venueId ?? null;
  if (kind.scope === "venue" && venueId === null) {
    throw new JobInputError(`Job kind "${kind.kind}" belongs to a venue and needs a venue id`);
  }
  if (kind.scope === "platform" && venueId !== null) {
    throw new JobInputError(`Job kind "${kind.kind}" belongs to the platform and takes no venue id`);
  }
  if (venueId !== null && !UUID_SHAPE.test(venueId)) {
    throw new JobInputError(`The venue id of job kind "${kind.kind}" is not an id`);
  }
  if (input.runAt !== undefined && Number.isNaN(input.runAt.getTime())) {
    throw new JobInputError(`The run time of job kind "${kind.kind}" is not a date`);
  }
  const payload = checkedPayload(kind, input.payload);

  for (let read = 0; read < MAX_READS_AFTER_CONFLICT; read += 1) {
    const [inserted] = await tx
      .insert(jobs)
      .values({
        kind: kind.kind,
        version: kind.version,
        key: input.key,
        scope: kind.scope,
        venueId,
        payload,
        maxAttempts: kind.maxAttempts,
        ...(input.runAt === undefined ? {} : { runAt: input.runAt }),
      })
      .onConflictDoNothing({ target: [jobs.kind, jobs.key] })
      .returning({ id: jobs.id });
    if (inserted !== undefined) return { id: inserted.id, created: true };

    const [existing] = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.kind, kind.kind), eq(jobs.key, input.key)));
    if (existing !== undefined) return { id: existing.id, created: false };
  }
  throw new Error(`The job of kind "${kind.kind}" could not be written or found`);
}

// ---------------------------------------------------------------------------
// Taking, finishing, failing and recovering a job.
//
// Each function below is ONE statement, run through the executor it is given.
// The worker gives each a transaction of its own from `inBoundedTransaction`,
// whose limits let the server end the statement, a wait for a lock, or the
// transaction left idle; a handler gives `finishJob` its own transaction. Production reaches the database through a
// transaction-mode pooler, where no session state survives a transaction, so
// a row lock taken here is released when that transaction ends. The
// database's clock decides what is due and whose claim has run out; nothing
// here reads the server's clock.
//
// A running row holds a claim (token, server, expiry) and no other row holds
// one (`jobs_claim`), so every statement that ends a run clears all three in
// the same statement. Finishing, failing and handing back each name the
// claim's token and `state = 'running'`: once a recovery has put the claim
// back (and cleared its token), a late report from the old claim matches no
// row and says so. Under READ COMMITTED a statement that waits on a row
// re-reads it before it writes, and re-checks its whole WHERE clause against
// what the other one committed, so exactly one of two racing statements
// changes the row. Recovery never waits: it passes over a row another
// transaction holds (a report, another recovery, a handler's `completeIn`)
// and leaves it to a later pass.
// ---------------------------------------------------------------------------

/** The waits after the 1st to 5th failed try; a later try waits as long as the 5th. */
export const RETRY_SECONDS = [60, 300, 1800, 7200, 21600] as const;
/** How long a job waits after its first lost claim before it is due again. */
export const LOST_CLAIM_PAUSE_SECONDS = 300;
/** Added to a kind's time limit to make its claim. */
export const CLAIM_MARGIN_SECONDS = 15;
/**
 * How long the wake plan puts off a claim that has run out and is still
 * standing: one the last recovery passed over because another transaction
 * held its row, or one that ran out since. Waking for it at once would wake
 * every server four times a second for as long as the row is held.
 */
export const STANDING_CLAIM_RECHECK_SECONDS = 60;
/** How many claims that have run out and still stand the wake plan names; it counts them all. */
export const STANDING_CLAIMS_NAMED = 10;

/**
 * Runs `work` in a transaction of its own that the server bounds. Any
 * statement in it is ended after `limitMs`; any wait for a lock after half of
 * that, so a wait on a row another transaction holds comes back as the
 * server's own refusal (55P03) while the caller is still waiting; and the
 * transaction itself, with its session, when it is left idle between its
 * statements for `limitMs` (its client stalled after a write, before its
 * commit), which rolls it back and frees its rows.
 *
 * The three limits are set by one statement, `set_config(name, value, true)`,
 * the function form of `SET LOCAL`: it takes bound parameters, where `SET`
 * takes none, and it is one round trip instead of three. Both last only until
 * the transaction ends: behind a transaction-mode pooler a session-level `SET`
 * would stay on whichever connection the pooler lent, for its next client.
 *
 * Ending the session is not like ending a statement: the server closes the
 * connection while the pool has this client lent out. `createDbConnection`
 * gives every client a listener for that, without which the process would
 * end; the transaction then rejects, and the pool discards the client when it
 * is given back. The worker runs every one of its own calls through this, so
 * a call it stopped waiting for does not go on waiting on the server or
 * holding rows, and gives its pooled connection back, about `limitMs` after
 * its last statement. A connection that stalls so that nothing reaches the
 * client keeps the client lent out until it is closed, though the server has
 * freed the rows; so does work in here that never returns.
 */
export async function inBoundedTransaction<T>(
  db: Database,
  limitMs: number,
  work: (tx: JobTransaction) => Promise<T>,
): Promise<T> {
  if (!Number.isFinite(limitMs) || limitMs < 1) {
    throw new RangeError("limitMs must be a finite number of milliseconds from 1");
  }
  // Whole milliseconds, which the three settings read as milliseconds.
  const statementMs = String(Math.ceil(limitMs));
  const lockMs = String(Math.ceil(limitMs / 2));
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('statement_timeout', ${statementMs}, true),
      set_config('lock_timeout', ${lockMs}, true),
      set_config('idle_in_transaction_session_timeout', ${statementMs}, true)`);
    return work(tx);
  });
}

export interface ClaimedJob {
  readonly id: string;
  readonly kind: string;
  readonly version: number;
  readonly venueId: string | null;
  readonly payload: unknown;
  readonly attempts: number;
  readonly claimToken: string;
}

export interface RecoveredJob {
  readonly id: string;
  readonly kind: string;
  readonly venueId: string | null;
  readonly state: "queued" | "dead";
  readonly lostClaims: number;
}

export type FailOutcome = "queued" | "dead" | "lost";

const claimedRow = z.object({
  id: z.string(),
  kind: z.string(),
  version: z.number().int(),
  venue_id: z.string().nullable(),
  payload: z.unknown(),
  attempts: z.number().int(),
  claim_token: z.string(),
});

const recoveredRow = z.object({
  id: z.string(),
  kind: z.string(),
  venue_id: z.string().nullable(),
  state: z.enum(["queued", "dead"]),
  lost_claims: z.number().int(),
});

const failedRow = z.object({ state: z.enum(["queued", "dead"]) });

const planRow = z.object({
  due_in_seconds: z.number().nullable(),
  boundary_in_seconds: z.number(),
  now_ms: z.number(),
  standing_total: z.number().int(),
  standing: z.array(z.object({ id: z.string(), kind: z.string() })),
});

/** Claims that have run out and still stand: up to `STANDING_CLAIMS_NAMED` of them by id and kind, and how many in all. */
export interface StandingClaims {
  readonly named: readonly { readonly id: string; readonly kind: string }[];
  readonly total: number;
}

/** A wait given in seconds: a finite number from 0. Refused before any statement otherwise. */
function assertSeconds(seconds: number, name: string): void {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new RangeError(`${name} must be a finite number of seconds from 0`);
  }
}

/**
 * The rows of `known(kind, version, lease_seconds)`: one for each kind in the
 * registry and each version it reads, with its claim's length, the kind's
 * time limit in whole seconds plus the margin. Every value is a bound
 * parameter. `null` for an empty registry, which reads nothing: `VALUES` with
 * no rows is not a statement PostgreSQL accepts.
 */
function knownJobs(registry: JobRegistry): SQL | null {
  const rows: SQL[] = [];
  // Keyed by the registry's own key: the worker finds a claimed job's kind with `registry.get(job.kind)`.
  for (const [kind, definition] of registry) {
    const leaseSeconds = Math.ceil(definition.timeoutMs / 1000) + CLAIM_MARGIN_SECONDS;
    for (const version of new Set(definition.reads)) {
      rows.push(sql`(${kind}::text, ${version}::integer, ${leaseSeconds}::integer)`);
    }
  }
  return rows.length === 0 ? null : sql.join(rows, sql`, `);
}

/**
 * Puts back every claim that has run out and no other transaction holds.
 * Second lost claim, or no tries left: dead.
 *
 * `FOR UPDATE SKIP LOCKED` passes over a row another transaction holds,
 * without waiting: a handler's `completeIn` transaction that stays open past
 * its claim must not stop every server's recovery, and with it the whole
 * pass. The row is put back by a later pass if its claim is still out then.
 * Two servers recovering at once count one lost claim: the second passes over
 * a row the first holds, and a row the first has already put back no longer
 * matches. `lost` is MATERIALIZED so the locking select runs exactly once.
 */
export async function recoverLostClaims(
  executor: JobExecutor,
  pauseSeconds: number = LOST_CLAIM_PAUSE_SECONDS,
): Promise<readonly RecoveredJob[]> {
  assertSeconds(pauseSeconds, "pauseSeconds");
  const result = await executor.execute(sql`
    WITH lost AS MATERIALIZED (
      SELECT id FROM jobs
      WHERE state = 'running' AND claim_expires_at < now()
      FOR UPDATE SKIP LOCKED
    )
    UPDATE jobs SET
      lost_claims = jobs.lost_claims + 1,
      state = CASE WHEN jobs.lost_claims + 1 >= 2 OR jobs.attempts >= jobs.max_attempts THEN 'dead' ELSE 'queued' END,
      run_at = CASE WHEN jobs.lost_claims + 1 >= 2 OR jobs.attempts >= jobs.max_attempts THEN jobs.run_at
                    ELSE now() + make_interval(secs => ${pauseSeconds}::double precision) END,
      finished_at = CASE WHEN jobs.lost_claims + 1 >= 2 OR jobs.attempts >= jobs.max_attempts THEN now() ELSE NULL END,
      last_error = 'The server that took this job never answered.',
      claim_token = NULL, claimed_by = NULL, claim_expires_at = NULL, updated_at = now()
    FROM lost WHERE jobs.id = lost.id
    RETURNING jobs.id, jobs.kind, jobs.venue_id, jobs.state, jobs.lost_claims`);
  return result.rows.map((raw) => {
    const row = recoveredRow.parse(raw);
    return { id: row.id, kind: row.kind, venueId: row.venue_id, state: row.state, lostClaims: row.lost_claims };
  });
}

/**
 * Takes the oldest due job among the kinds and versions in the registry, or null.
 *
 * `FOR UPDATE SKIP LOCKED` passes over a row another taker holds, so two
 * takers never take the same job; a row another taker has already taken and
 * committed is re-read and no longer `queued`, so it is passed over too. The
 * claim counts the try. `next` is MATERIALIZED so the locking select runs
 * exactly once, whatever plan the update is given.
 */
export async function claimNextJob(executor: JobExecutor, registry: JobRegistry, serverId: string): Promise<ClaimedJob | null> {
  const known = knownJobs(registry);
  if (known === null) return null;
  const result = await executor.execute(sql`
    WITH known(kind, version, lease_seconds) AS (VALUES ${known}),
    next AS MATERIALIZED (
      SELECT j.id, k.lease_seconds
      FROM jobs j JOIN known k ON k.kind = j.kind AND k.version = j.version
      WHERE j.state = 'queued' AND j.run_at <= now()
      ORDER BY j.run_at, j.id
      FOR UPDATE OF j SKIP LOCKED
      LIMIT 1
    )
    UPDATE jobs SET state = 'running', attempts = jobs.attempts + 1, claim_token = gen_random_uuid(),
      claimed_by = ${serverId}::text, claim_expires_at = now() + make_interval(secs => next.lease_seconds),
      updated_at = now()
    FROM next WHERE jobs.id = next.id
    RETURNING jobs.id, jobs.kind, jobs.version, jobs.venue_id, jobs.payload, jobs.attempts, jobs.claim_token`);
  const [raw] = result.rows;
  if (raw === undefined) return null;
  const row = claimedRow.parse(raw);
  return {
    id: row.id,
    kind: row.kind,
    version: row.version,
    venueId: row.venue_id,
    payload: row.payload,
    attempts: row.attempts,
    claimToken: row.claim_token,
  };
}

/**
 * True if this claim finished it. False if the claim had gone.
 *
 * Takes the handler's own transaction (or the database): where the work only
 * changes our own database, the change and `done` commit together.
 */
export async function finishJob(executor: JobExecutor, id: string, claimToken: string): Promise<boolean> {
  const result = await executor.execute(sql`
    UPDATE jobs SET state = 'done', finished_at = now(),
      claim_token = NULL, claimed_by = NULL, claim_expires_at = NULL, updated_at = now()
    WHERE id = ${id}::uuid AND claim_token = ${claimToken}::uuid AND state = 'running'
    RETURNING id`);
  return result.rows.length === 1;
}

/**
 * Records a failed try under the claim. `queued` again after
 * `RETRY_SECONDS[attempts - 1]` (or `retryInSeconds`, when given); `dead` when
 * `permanent`, or when the try just made was the last; `lost` when the claim
 * had gone, and then nothing changes. The error's text is stored as
 * `jobErrorText` gives it, without U+0000, which `text` cannot hold.
 */
export async function failJob(
  executor: JobExecutor,
  id: string,
  claimToken: string,
  error: string,
  options: { readonly permanent: boolean; readonly retryInSeconds?: number },
): Promise<FailOutcome> {
  const { permanent, retryInSeconds } = options;
  if (retryInSeconds !== undefined) assertSeconds(retryInSeconds, "retryInSeconds");
  const lastError = jobErrorText(error).replaceAll("\u0000", "");
  const dead = permanent ? sql`true` : sql`attempts >= max_attempts`;
  const waits = sql.join(RETRY_SECONDS.map((seconds) => sql`${seconds}::integer`), sql`, `);
  const wait = retryInSeconds === undefined
    ? sql`(ARRAY[${waits}])[LEAST(GREATEST(attempts, 1), ${RETRY_SECONDS.length}::integer)]`
    : sql`${retryInSeconds}::double precision`;
  const result = await executor.execute(sql`
    UPDATE jobs SET
      state = CASE WHEN ${dead} THEN 'dead' ELSE 'queued' END,
      run_at = CASE WHEN ${dead} THEN run_at ELSE now() + make_interval(secs => ${wait}) END,
      finished_at = CASE WHEN ${dead} THEN now() ELSE NULL END,
      last_error = ${lastError}::text,
      claim_token = NULL, claimed_by = NULL, claim_expires_at = NULL, updated_at = now()
    WHERE id = ${id}::uuid AND claim_token = ${claimToken}::uuid AND state = 'running'
    RETURNING state`);
  const [raw] = result.rows;
  if (raw === undefined) return "lost";
  return failedRow.parse(raw).state;
}

/** Gives the job back without counting the try. */
export async function handBackJob(executor: JobExecutor, id: string, claimToken: string): Promise<boolean> {
  const result = await executor.execute(sql`
    UPDATE jobs SET state = 'queued', attempts = GREATEST(attempts - 1, 0),
      claim_token = NULL, claimed_by = NULL, claim_expires_at = NULL, updated_at = now()
    WHERE id = ${id}::uuid AND claim_token = ${claimToken}::uuid AND state = 'running'
    RETURNING id`);
  return result.rows.length === 1;
}

/**
 * Seconds until the next thing this server should wake for, by the database's clock, and that clock's now.
 *
 * `dueInSeconds` is the earliest of the next due job of a kind and version
 * this registry reads, the next claim to run out among all running jobs (any
 * server's, any kind's: recovery puts back every one), and, when a claim has
 * already run out and is still standing, `STANDING_CLAIM_RECHECK_SECONDS`
 * from now; 0 when a due job is already past, `null` when there is none of
 * these. `boundaryInSeconds` is the time to the next whole multiple of
 * `sleepMinutes` since the epoch: with 60, the top of the hour. Every server
 * computes the same boundary, so they wake the database together.
 * `standingClaims` names the claims that have run out and still stand, oldest
 * first, by id and kind only (never a payload), and counts them all.
 */
export async function planNextWake(
  executor: JobExecutor,
  registry: JobRegistry,
  sleepMinutes: number,
): Promise<{
  readonly dueInSeconds: number | null;
  readonly boundaryInSeconds: number;
  readonly now: Date;
  readonly standingClaims: StandingClaims;
}> {
  if (!Number.isFinite(sleepMinutes) || sleepMinutes <= 0) {
    throw new RangeError("sleepMinutes must be a finite number above 0");
  }
  const known = knownJobs(registry);
  const nextDue = known === null
    ? sql`NULL::timestamp with time zone`
    : sql`(SELECT min(j.run_at)
        FROM jobs j JOIN (VALUES ${known}) AS known(kind, version, lease_seconds)
          ON known.kind = j.kind AND known.version = j.version
        WHERE j.state = 'queued')`;
  // LEAST passes over a null, so each term counts only when it has a time.
  const result = await executor.execute(sql`
    SELECT
      CASE WHEN wake.at IS NULL THEN NULL
           ELSE GREATEST(0, extract(epoch from wake.at - now())) END::double precision AS due_in_seconds,
      (ceil(extract(epoch from now()) / (${sleepMinutes}::numeric * 60)) * (${sleepMinutes}::numeric * 60)
        - extract(epoch from now()))::double precision AS boundary_in_seconds,
      (extract(epoch from now()) * 1000)::double precision AS now_ms,
      (SELECT count(*) FROM jobs WHERE state = 'running' AND claim_expires_at < now())::int AS standing_total,
      (SELECT coalesce(json_agg(json_build_object('id', s.id, 'kind', s.kind) ORDER BY s.claim_expires_at, s.id), '[]'::json)
        FROM (SELECT id, kind, claim_expires_at FROM jobs WHERE state = 'running' AND claim_expires_at < now()
              ORDER BY claim_expires_at, id LIMIT ${STANDING_CLAIMS_NAMED}) AS s) AS standing
    FROM (SELECT LEAST(${nextDue},
      (SELECT min(claim_expires_at) FROM jobs WHERE state = 'running' AND claim_expires_at >= now()),
      (SELECT now() + make_interval(secs => ${STANDING_CLAIM_RECHECK_SECONDS}::double precision)
        WHERE EXISTS (SELECT 1 FROM jobs WHERE state = 'running' AND claim_expires_at < now()))) AS at) AS wake`);
  const [raw] = result.rows;
  if (raw === undefined) throw new Error("The wake plan returned no row");
  const row = planRow.parse(raw);
  // The database's own now, as a value: no clock of this server's is read.
  return {
    dueInSeconds: row.due_in_seconds,
    boundaryInSeconds: row.boundary_in_seconds,
    now: new Date(row.now_ms),
    standingClaims: { named: row.standing.map((claim) => ({ id: claim.id, kind: claim.kind })), total: row.standing_total },
  };
}

// ---------------------------------------------------------------------------
// Stuck work: what a platform administrator sees and does about dead jobs.
//
// `retryDeadJob` and `abandonDeadJob` are each one conditional UPDATE naming
// `state = 'dead'`: of two people pressing the button at once, the statement
// that reaches the row second waits for the first, re-reads the row, finds it
// no longer dead and changes nothing. None of these read or return a payload
// except to hand it to the kind's own preparation.
//
// Each runs in a transaction the server bounds (`inBoundedTransaction`, at
// `MANUAL_ACTION_LIMIT_MS`), so a row another transaction holds is a refusal
// (55P03) within half that, not a request left hanging; and each that changed
// the job writes one `general_audit_log` row, in that same transaction, naming
// who did it.
// ---------------------------------------------------------------------------

/**
 * The bound on Try again's and Close's transaction: a statement is ended after this, a wait for a lock after
 * half of it.
 */
export const MANUAL_ACTION_LIMIT_MS = 10_000;

/** What `retryDeadJob` records as the resolution. */
const TRIED_AGAIN = "Tried again";

/** The person's own action on a stuck job, recorded where it was made. Kinds and ids only: no note, no payload. */
async function recordManualAction(
  tx: JobTransaction,
  action: "job.retried" | "job.closed",
  job: { readonly id: string; readonly kind: string; readonly venueId: string | null },
  byUserId: string,
): Promise<void> {
  const summary = action === "job.retried" ? `Tried a stuck job again (${job.kind})` : `Closed a stuck job (${job.kind})`;
  await tx.insert(generalAuditLog).values({
    actorUserId: byUserId,
    action,
    targetType: "job",
    targetId: job.id,
    summary,
    metadata: { kind: job.kind, venueId: job.venueId },
  });
}

const stuckRow = z.object({
  id: z.string(),
  kind: z.string(),
  venue_id: z.string().nullable(),
  venue_name: z.string().nullable(),
  attempts: z.number().int(),
  lost_claims: z.number().int(),
  reason: z.string().nullable(),
  due_ms: z.number(),
  gave_up_ms: z.number(),
});

const stuckCountsRow = z.object({
  queued: z.number().int(),
  running: z.number().int(),
  dead: z.number().int(),
  old_pending_sends: z.number().int(),
});

const retriedRow = z.object({ kind: z.string(), venue_id: z.string().nullable(), payload: z.unknown() });
const closedRow = z.object({ kind: z.string(), venue_id: z.string().nullable() });
const classifiedRow = z.object({ state: JobStateSchema, readable: z.boolean() });

function isoFromMs(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * The newest dead jobs, at most `STUCK_JOBS_LIMIT`, each with its venue's name
 * (a platform job has none), and the whole table's counts. The counts are one
 * statement and the list another, so a job can move between them; the page is
 * a look, not a lock. `queued` counts jobs that are queued and due now; a job
 * waiting for a later time (tomorrow's daily run, a try waiting out its retry)
 * is not counted.
 *
 * Newest first by when the list gave up (`finished_at`), then by `id` so two
 * jobs that gave up at the same instant keep one order from one read to the
 * next (the id is arbitrary, not a time). A dead job's `finished_at` is always
 * set by the code that kills it; `coalesce` only keeps a hand-written row from
 * failing the page. `oldPendingSends` is a send still `pending` after a day.
 * The database's clock decides every age.
 */
export async function listStuckWork(db: Database): Promise<Omit<StuckWork, "worker" | "serverNowMs">> {
  const counts = await db.execute(sql`
    SELECT
      (SELECT count(*) FROM jobs WHERE state = 'queued' AND run_at <= now())::int AS queued,
      (SELECT count(*) FROM jobs WHERE state = 'running')::int AS running,
      (SELECT count(*) FROM jobs WHERE state = 'dead')::int AS dead,
      (SELECT count(*) FROM email_sends WHERE status = 'pending' AND created_at < now() - interval '1 day')::int AS old_pending_sends`);
  const [countsRaw] = counts.rows;
  if (countsRaw === undefined) throw new Error("The stuck work counts returned no row");
  const total = stuckCountsRow.parse(countsRaw);

  const listed = await db.execute(sql`
    SELECT j.id, j.kind, j.venue_id, v.name AS venue_name, j.attempts, j.lost_claims, j.last_error AS reason,
      (extract(epoch from j.run_at) * 1000)::double precision AS due_ms,
      (extract(epoch from coalesce(j.finished_at, j.updated_at)) * 1000)::double precision AS gave_up_ms
    FROM jobs j LEFT JOIN venues v ON v.id = j.venue_id
    WHERE j.state = 'dead'
    ORDER BY j.finished_at DESC NULLS LAST, j.id DESC
    LIMIT ${STUCK_JOBS_LIMIT}`);
  return {
    jobs: listed.rows.map((raw) => {
      const row = stuckRow.parse(raw);
      return {
        id: row.id,
        kind: row.kind,
        venueId: row.venue_id,
        venueName: row.venue_name,
        attempts: row.attempts,
        lostClaims: row.lost_claims,
        reason: row.reason,
        dueAt: isoFromMs(row.due_ms),
        gaveUpAt: isoFromMs(row.gave_up_ms),
      };
    }),
    counts: { queued: total.queued, running: total.running, dead: total.dead, oldPendingSends: total.old_pending_sends },
  };
}

/**
 * Whether job `j` is of a kind and version this registry reads: the rule
 * `claimNextJob` takes a job by (it joins the same `knownJobs` rows). An empty
 * registry reads nothing.
 */
function readableBy(registry: JobRegistry): SQL {
  const known = knownJobs(registry);
  if (known === null) return sql`false`;
  return sql`EXISTS (SELECT 1 FROM (VALUES ${known}) AS known(kind, version, lease_seconds)
    WHERE known.kind = j.kind AND known.version = j.version)`;
}

/**
 * Try again or Close found the job was not dead, and the state it read just after: queued or running (another
 * person put it back first), done (it has run since), abandoned (another person closed it). Dead only when it
 * went dead again between the press and that read.
 */
export interface NotDead {
  readonly notDead: JobState;
}

export type RetryOutcome = "retried" | "not-found" | "unreadable" | NotDead;

/**
 * A kind's own preparation for Try again failed. It names the kind, the job
 * and its venue, and carries the cause's text as `handlerFailureText` gives it
 * (a server code, fixed words, or the error's own text with no query
 * parameters and no address), never the cause itself: whatever the
 * preparation threw (a database error, a ZodError from the kind's own parse of
 * a stored payload) is one error to the caller, who logs these fields only.
 * `serverCode` is the server's SQLSTATE in the cause's chain, read before the
 * cause was turned into text, so the caller can tell a lock it was refused
 * (55P03) or a statement the server ended (57014) from a failure. Thrown inside
 * the retry's transaction, so the row goes back to dead.
 */
export class JobRetryPreparationError extends Error {
  constructor(
    readonly kind: string,
    readonly jobId: string,
    readonly venueId: string | null,
    text: string,
    readonly serverCode: string | null,
  ) {
    super(text);
    this.name = "JobRetryPreparationError";
  }
}

/** What Try again is told when no one confirmed anything. */
const NOTHING_CONFIRMED: ManualRetryAsk = { confirmedSecondSend: false };

/**
 * Dead back to queued, due now, tries and lost claims reset, and who did it,
 * with an audit row of the same, all in one transaction the server bounds
 * (`MANUAL_ACTION_LIMIT_MS`). Runs the kind's `onManualRetry` (when it has
 * one) in that transaction, after the UPDATE, and only when this call's UPDATE
 * changed the row, giving it what the person confirmed (`asked`; nothing, by
 * default). If the preparation throws, the transaction rolls back, the job
 * stays dead, no audit row is written, and the kind's `ManualRetryRefused` is
 * thrown as it is; anything else it threw as a `JobRetryPreparationError`.
 *
 * `"not-found"`: no job has this id. `{ notDead }`: the job is not dead, and
 * the state it is in (`NotDead`). `"unreadable"`: it is dead, but no server
 * of this release reads its kind or version, so putting it back would hide it
 * from Stuck work and no one would ever take it; it stays dead, to be closed
 * with a note.
 */
export async function retryDeadJob(
  db: Database,
  registry: JobRegistry,
  id: string,
  byUserId: string,
  asked: ManualRetryAsk = NOTHING_CONFIRMED,
): Promise<RetryOutcome> {
  return inBoundedTransaction(db, MANUAL_ACTION_LIMIT_MS, async (tx): Promise<RetryOutcome> => {
    const moved = await tx.execute(sql`
      UPDATE jobs AS j SET state = 'queued', run_at = now(), attempts = 0, lost_claims = 0, finished_at = NULL,
        resolved_by = ${byUserId}::uuid, resolved_at = now(), resolution = ${TRIED_AGAIN}::text, updated_at = now()
      WHERE j.id = ${id}::uuid AND j.state = 'dead' AND ${readableBy(registry)}
      RETURNING j.kind, j.venue_id, j.payload`);
    const [movedRaw] = moved.rows;
    if (movedRaw !== undefined) {
      const row = retriedRow.parse(movedRaw);
      try {
        await registry.get(row.kind)?.onManualRetry?.(tx, row.payload, asked);
      } catch (cause) {
        // The kind's own refusal reaches the person in its own words.
        if (cause instanceof ManualRetryRefused) throw cause;
        // Only the preparation is wrapped: the UPDATE's and the SELECT's own failures keep the normal path. The
        // code is read before the cause is turned into text, so a lock the preparation was refused stays a 409.
        const serverCode = serverCodeOf(cause);
        throw new JobRetryPreparationError(row.kind, id, row.venue_id, handlerFailureText(cause), serverCode);
      }
      await recordManualAction(tx, "job.retried", { id, kind: row.kind, venueId: row.venue_id }, byUserId);
      return "retried";
    }
    // Nothing changed: say why, with the state the job is in. Another person's
    // UPDATE that committed while this one waited has made the job queued.
    const found = await tx.execute(sql`
      SELECT j.state, ${readableBy(registry)} AS readable FROM jobs j WHERE j.id = ${id}::uuid`);
    const [foundRaw] = found.rows;
    if (foundRaw === undefined) return "not-found";
    const row = classifiedRow.parse(foundRaw);
    if (row.state === "dead" && !row.readable) return "unreadable";
    return { notDead: row.state };
  });
}

/**
 * Dead to abandoned, with who, when and the note, and an audit row of the
 * same, in one transaction the server bounds (`MANUAL_ACTION_LIMIT_MS`).
 * `{ notDead }` with the state the job is in if it exists and was not dead
 * (`NotDead`), `"not-found"` if no job has this id; neither writes an audit
 * row. Works for any kind, readable or not. The note is the caller's, already
 * trimmed and checked (`CloseStuckJobSchema`); it is stored with any email
 * address typed into it replaced, and is not copied into the audit row.
 */
export async function abandonDeadJob(
  db: Database,
  id: string,
  byUserId: string,
  note: string,
): Promise<"closed" | "not-found" | NotDead> {
  return inBoundedTransaction(db, MANUAL_ACTION_LIMIT_MS, async (tx): Promise<"closed" | "not-found" | NotDead> => {
    const result = await tx.execute(sql`
      UPDATE jobs SET state = 'abandoned', resolved_by = ${byUserId}::uuid, resolved_at = now(),
        resolution = ${withoutEmailAddresses(note)}::text, updated_at = now()
      WHERE id = ${id}::uuid AND state = 'dead'
      RETURNING kind, venue_id`);
    const [closedRaw] = result.rows;
    if (closedRaw !== undefined) {
      const row = closedRow.parse(closedRaw);
      await recordManualAction(tx, "job.closed", { id, kind: row.kind, venueId: row.venue_id }, byUserId);
      return "closed";
    }
    // Nothing changed: one read says whether the job is there at all, and in what state.
    const found = await tx.execute(sql`SELECT state FROM jobs WHERE id = ${id}::uuid`);
    const [foundRaw] = found.rows;
    return foundRaw === undefined ? "not-found" : { notDead: stateRow.parse(foundRaw).state };
  });
}

const stateRow = z.object({ state: JobStateSchema });

/** The state of one job, or `null` when no job has this id. One statement; it reads nothing else of the row. */
export async function readJobState(executor: JobExecutor, id: string): Promise<JobState | null> {
  const result = await executor.execute(sql`SELECT state FROM jobs WHERE id = ${id}::uuid`);
  const [raw] = result.rows;
  return raw === undefined ? null : stateRow.parse(raw).state;
}
