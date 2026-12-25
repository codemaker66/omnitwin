import { randomUUID } from "node:crypto";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
  CloseStuckJobSchema, RetryStuckJobSchema, type JobState, type SelfTestResult, type StuckJobAction, type StuckWork,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate, authorizePlatformAdmin } from "../middleware/auth.js";
import { serverCodeOf } from "../services/jobs/failure-text.js";
import { withoutEmailAddresses } from "../observability/redact.js";
import { ManualRetryRefused, type JobRegistry } from "../services/jobs/kinds.js";
import { selfTestJob } from "../services/jobs/kinds/selftest.js";
import { abandonDeadJob, enqueueJob, JobRetryPreparationError, listStuckWork, readJobState, retryDeadJob } from "../services/jobs/store.js";
import { installedJobWorker, pokeJobWorker } from "../services/jobs/wake.js";

// ---------------------------------------------------------------------------
// Stuck work (T-702): the platform administrator's view of the job list.
//
// GET  /admin/jobs/stuck        the newest dead jobs (at most STUCK_JOBS_LIMIT), the counts, the worker
// POST /admin/jobs/:id/retry    Try again: a dead job back on the list, due now;
//                               the body says what the person confirmed
// POST /admin/jobs/:id/close    Close: a dead job put down, with a note
// POST /admin/jobs/selftest     one harmless job, to see the list carry work;
//                               the answer says what became of it
//
// Try again and Close are each bounded and recorded (`retryDeadJob`,
// `abandonDeadJob`): a job something else holds is a 409 JOB_BUSY in moments,
// with a warn line of ids and codes, and the change carries an audit row
// naming who made it.
//
// Every route is for platform administrators only. A response carries the
// fields of `StuckJobSchema` and nothing else: never a job's payload, and no
// person's name or address.
// ---------------------------------------------------------------------------

/**
 * How long the self-test waits for its job when a worker runs in this process:
 * one read after each gap, 5 seconds in all. A bounded wait inside one
 * administrator's request, not the worker polling.
 */
const SELF_TEST_WAIT_MS: readonly number[] = [100, 200, 400, 800, 1500, 2000];

/**
 * A state that waiting longer will not change: done and abandoned are never left, and dead is left only by a
 * person's hand.
 */
function isFinished(state: JobState): boolean {
  return state === "done" || state === "dead" || state === "abandoned";
}

const JobIdParams = z.object({ id: z.uuid() });

/**
 * Try again or Close found the job not dead: the 409 says what it is instead. Queued or running, it was put back
 * first; dead only when it went dead again after the press found it back on the list. Whoever put it back or closed
 * it may be this same person, by a press whose answer never reached them, so the words name nobody.
 */
function notStuck(state: JobState): { readonly error: string; readonly code: "JOB_NOT_STUCK" } {
  if (state === "abandoned") return { error: "This job has already been closed.", code: "JOB_NOT_STUCK" };
  if (state === "done") return { error: "This job has already run.", code: "JOB_NOT_STUCK" };
  if (state === "dead") return { error: "This job was tried again and gave up again.", code: "JOB_NOT_STUCK" };
  return { error: "This job is already back on the list.", code: "JOB_NOT_STUCK" };
}

const NOT_FOUND = {
  error: "There is no such job.",
  code: "JOB_NOT_FOUND",
} as const;

const PREPARATION_FAILED = {
  error: "This job could not be made ready for another try. It is still stuck.",
  code: "JOB_RETRY_PREPARATION_FAILED",
} as const;

const KIND_UNREADABLE = {
  error: "This server can no longer run this kind of job. Close it with a note.",
  code: "JOB_KIND_UNREADABLE",
} as const;

/**
 * Said under the job for Try again and for Close alike, so it must be true whichever was pressed, whether
 * something held the job, or a row its kind's preparation needs, or a statement ran too long with nothing holding
 * anything. It never says "try again": that is the name of the button beside a refused Close, and runs the job.
 */
const JOB_BUSY = {
  error: "The server could not finish this in time, so nothing was changed. If the job is still listed in a moment, do it again.",
  code: "JOB_BUSY",
} as const;

/** The server's codes for a lock wait it refused (55P03) and a statement it ended (57014): the job was busy. */
const BUSY_CODES: ReadonlySet<string> = new Set(["55P03", "57014"]);

/**
 * The busy code Try again or Close failed with, or `null` when it failed otherwise: something held the job (or a
 * row its kind's preparation changes) for longer than the action's bound, or a statement ran past it. The
 * server's own code, on the action's own statement or carried by the kind's failed preparation.
 */
function busyCode(error: unknown): string | null {
  const code = error instanceof JobRetryPreparationError ? error.serverCode : serverCodeOf(error);
  return code !== null && BUSY_CODES.has(code) ? code : null;
}

/**
 * The warn line written before each 409 JOB_BUSY, so the refusal leaves a trace that says which code it was and
 * whether it came from the kind's preparation. Ids and codes only: never the error's text, the note or a payload.
 */
function logBusy(
  log: FastifyBaseLogger,
  jobId: string,
  action: "retry" | "close",
  code: string,
  error: unknown,
): void {
  const fields = error instanceof JobRetryPreparationError
    ? { jobId, action, code, preparation: true, kind: error.kind, venueId: error.venueId }
    : { jobId, action, code, preparation: false };
  log.warn(fields, "Try again or Close was refused: the job was busy");
}

function invalid(reply: FastifyReply, error: z.ZodError, what: string): FastifyReply {
  return reply.status(400).send({ error: what, code: "VALIDATION_ERROR", details: error.issues });
}

export async function adminJobsRoutes(
  server: FastifyInstance,
  opts: { db: Database; registry: JobRegistry; selfTestWaitMs?: readonly number[] },
): Promise<void> {
  const { db, registry } = opts;
  const selfTestWaitMs = opts.selfTestWaitMs ?? SELF_TEST_WAIT_MS;
  const preHandler = [authenticate, authorizePlatformAdmin()];

  server.get("/stuck", { preHandler }, async (): Promise<{ data: StuckWork }> => {
    const listed = await listStuckWork(db);
    // The worker's whole status, or "off" when no worker runs here (GET /health/worker tells the public less).
    const worker = installedJobWorker()?.status() ?? { worker: "off" as const };
    // This server's clock, the one the worker's lastPassAt is on: the page counts "last ran" from it.
    return { data: { ...listed, worker, serverNowMs: Date.now() } };
  });

  server.post("/selftest", { preHandler }, async (request): Promise<{ data: SelfTestResult }> => {
    const { id } = await db.transaction((tx) =>
      enqueueJob(tx, selfTestJob, { key: `manual:${randomUUID()}`, payload: { nonce: randomUUID() } }));
    // After the commit: a poke inside the transaction could wake the worker before the job is visible.
    pokeJobWorker();

    // With no worker in this process nothing here will run the job: read once and say so (another server's worker may already have taken it).
    // With one, wait for it, bounded: a read after each gap, stopping at the first state the job does not leave by itself.
    // `request.raw.destroyed` is true as soon as the request body has been read, so the caller leaving is read from the socket.
    let state: JobState | null = null;
    if (installedJobWorker() !== null) {
      for (const gap of selfTestWaitMs) {
        if (request.socket.destroyed) break;
        await new Promise<void>((resolve) => { setTimeout(resolve, gap); });
        state = await readJobState(db, id);
        if (state !== null && isFinished(state)) break;
      }
    }
    state ??= await readJobState(db, id);
    if (state === null) throw new Error("the self-test job disappeared");
    return { data: { id, state } };
  });

  server.post("/:id/retry", { preHandler }, async (request, reply) => {
    const params = JobIdParams.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error, "Invalid job id");
    // The page may post no body: that is the same as `{}`, nothing confirmed.
    const body = RetryStuckJobSchema.safeParse(request.body ?? {});
    if (!body.success) return invalid(reply, body.error, "Invalid body");
    let outcome: Awaited<ReturnType<typeof retryDeadJob>>;
    try {
      outcome = await retryDeadJob(db, registry, params.data.id, request.user.id, {
        confirmedSecondSend: body.data.confirmedSecondSend ?? false,
      });
    } catch (error) {
      // Answered here, the job dead and its row rolled back with it: the
      // kind's own refusal, in its own words with any address replaced; the
      // job held by something else, or a statement run past the bound (a
      // warn line of ids and codes says which); and the kind's own
      // preparation failing. Any other error, the database's included, keeps
      // the server's normal error path. What is logged for a failed
      // preparation is the kind, the job and its venue and text that went
      // through handlerFailureText.
      if (error instanceof ManualRetryRefused) {
        return reply.status(409).send({ error: withoutEmailAddresses(error.message), code: error.code });
      }
      const busy = busyCode(error);
      if (busy !== null) {
        logBusy(request.log, params.data.id, "retry", busy, error);
        return reply.status(409).send(JOB_BUSY);
      }
      if (!(error instanceof JobRetryPreparationError)) throw error;
      request.log.error(
        { kind: error.kind, jobId: error.jobId, venueId: error.venueId, reason: error.message },
        "A job's own preparation for Try again failed",
      );
      return reply.status(500).send(PREPARATION_FAILED);
    }
    if (outcome === "not-found") return reply.status(404).send(NOT_FOUND);
    if (outcome === "unreadable") return reply.status(409).send(KIND_UNREADABLE);
    if (outcome !== "retried") return reply.status(409).send(notStuck(outcome.notDead));
    pokeJobWorker();
    const data: StuckJobAction = { id: params.data.id };
    return { data };
  });

  server.post("/:id/close", { preHandler }, async (request, reply) => {
    const params = JobIdParams.safeParse(request.params);
    if (!params.success) return invalid(reply, params.error, "Invalid job id");
    const body = CloseStuckJobSchema.safeParse(request.body ?? {});
    if (!body.success) return invalid(reply, body.error, "Invalid body");
    let closed: Awaited<ReturnType<typeof abandonDeadJob>>;
    try {
      closed = await abandonDeadJob(db, params.data.id, request.user.id, body.data.note);
    } catch (error) {
      // Only the job held by something else (or a statement run past the bound) is answered here, after its warn
      // line; any other error keeps the normal path.
      const busy = busyCode(error);
      if (busy === null) throw error;
      logBusy(request.log, params.data.id, "close", busy, error);
      return reply.status(409).send(JOB_BUSY);
    }
    if (closed === "not-found") return reply.status(404).send(NOT_FOUND);
    if (closed !== "closed") return reply.status(409).send(notStuck(closed.notDead));
    const data: StuckJobAction = { id: params.data.id };
    return { data };
  });
}
