import type { PublicWorkerHealth } from "@omnitwin/types";
import type { FastifyInstance } from "fastify";
import { installedJobWorker } from "./wake.js";
import type { JobWorkerStatus } from "./worker.js";

// ---------------------------------------------------------------------------
// The job list (T-702): GET /health/worker, the check from outside.
//
// A list that has stopped cannot report itself, so this route says, from the
// worker's memory alone, whether it is alive and well: passing on time and not
// stuck in a handler. It never touches the database: a probe
// that woke the database every minute would keep a scale-to-zero database
// awake. The rule is a pure function of a status and a clock.
// ---------------------------------------------------------------------------

/** A wake this late, with no pass running, means the timer never fired: the worker is not running. */
const OVERDUE_WAKE_MS = 120_000;
/** No handler may take longer than 15 seconds, so one running for a minute is stuck. */
const STUCK_HANDLER_MS = 60_000;

export interface WorkerHealth {
  readonly statusCode: 200 | 503;
  readonly body: PublicWorkerHealth;
}

/**
 * The route is public, so its body is three facts and no more: whether a worker runs here, whether it has
 * started, and whether it is well. What it is doing (a job's id and kind, a fault, its times) stays in the
 * worker's own status, which a platform administrator reads in Stuck work.
 *
 * 200 `{ worker: "off" }` with no worker installed; 503 when the worker has a fault, when its next wake passed
 * more than two minutes ago and no pass is running, or when its current job began more than 60 seconds ago;
 * otherwise 200. `well` is true exactly when the answer is 200.
 */
export function workerHealth(status: JobWorkerStatus | null, nowMs: number): WorkerHealth {
  if (status === null) return { statusCode: 200, body: { worker: "off" } };
  const overdue = !status.passRunning && status.nextWakeAt !== null && nowMs - status.nextWakeAt > OVERDUE_WAKE_MS;
  const stuck = status.currentJob !== null && nowMs - status.currentJob.since > STUCK_HANDLER_MS;
  const unwell = status.fault !== null || overdue || stuck;
  const statusCode = unwell ? 503 : 200;
  return { statusCode, body: { worker: "on", started: status.started, well: statusCode === 200 } };
}

/** Registers GET /health/worker. By default it reads the installed worker and this server's clock. */
export function registerJobWorkerHealth(
  server: FastifyInstance,
  source: { readonly read: () => JobWorkerStatus | null; readonly now: () => number } = {
    read: () => installedJobWorker()?.status() ?? null,
    now: Date.now,
  },
): void {
  server.get("/health/worker", async (_request, reply): Promise<PublicWorkerHealth> => {
    const { statusCode, body } = workerHealth(source.read(), source.now());
    reply.code(statusCode);
    return body;
  });
}
