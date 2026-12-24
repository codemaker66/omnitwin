import { workBesideSettled } from "../../db/connection-wait.js";

/**
 * Everything the API began and no request waited for (its emails and notices) has finished. A database suite waits
 * for this before it empties or drops its tables, or one of them, still on its way from the case before, lands
 * among the next case's rows or holds a lock the emptying waits for; and before it says that nothing was sent.
 */
export async function nothingLeftRunning(withinMs = 30_000): Promise<void> {
  if (!await workBesideSettled(withinMs)) {
    throw new Error(`An email or a notice this suite set off was still running after ${String(withinMs)} ms`);
  }
}
