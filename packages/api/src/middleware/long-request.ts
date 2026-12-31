import type { FastifyRequest } from "fastify";
import { unattended } from "../db/connection-wait.js";

// ---------------------------------------------------------------------------
// A request that works for minutes before it answers.
//
// The server drops a socket that has said nothing for 30 seconds (index.ts,
// connectionTimeout), so a pass over every venue was cut off while it was
// still working: whoever had asked for it met the proxy's error and could not
// tell what it had done, and the scheduled workflows wait two and five
// minutes for theirs. A slow draft from the AI provider was cut off too, and
// logged as stopped by the person who asked for it. The limit is lifted for
// the request alone; Node gives the socket the server's own again once the
// answer has been sent.
// ---------------------------------------------------------------------------

/** Longer than any caller waits: the workflows give up after two and five minutes themselves. */
export const LONG_PASS_TIMEOUT_MS = 15 * 60_000;

/** A draft the AI provider writes: its client gives one try 90 seconds (services/anthropic-draft-adapter.ts), and
 *  a draft cut off at 30 is paid for and never seen. */
export const AI_ANSWER_TIMEOUT_MS = 120_000;

/** Lifts the server's socket idle timeout for this request alone. */
export function allowSilence(request: FastifyRequest, forMs: number = LONG_PASS_TIMEOUT_MS): void {
  try {
    request.raw.setTimeout(forMs);
  } catch (error: unknown) {
    // Fastify's in-memory injector has no real socket to set.
    request.log.debug({ err: error }, "the request's idle timeout could not be lifted");
  }
}

/**
 * Runs a pass that may take minutes. Its socket is not dropped for silence,
 * and its waits for a database connection take the pool's own limit: a
 * person's budget for waiting ends before the 30 seconds it is drawn from
 * (middleware/connection-budget.ts), so a pass past it would be refused its
 * next connection at once, half done, whenever the pool was full.
 */
export function longPass<T>(request: FastifyRequest, run: () => Promise<T>): Promise<T> {
  allowSilence(request);
  return unattended(run);
}
