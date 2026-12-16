import type { FastifyInstance } from "fastify";
import {
  connectionBudgetMs,
  PERSON_CONNECTION_WAIT_MS,
  withinConnectionBudget,
} from "../db/connection-wait.js";

// ---------------------------------------------------------------------------
// One budget for every wait a request makes in a full pool (T-888).
//
// A signed-in save waits for a connection six times, one after another. A
// limit on each wait alone let such a request outlive its socket: the person
// was dropped, and the request went on to commit for nobody. So the budget is
// begun once the request's body is in, when the socket's idle timer starts
// counting the silence that drops it (a body still arriving is activity), and
// ends a whole wait before that timeout: a deadline, which working time spends
// as waiting does. Only waits that would queue behind a full pool are held to
// it (db/connection-wait.ts): a body slow to arrive spends none of it, and a
// handler that works past it is still served whenever a connection is to be
// had. Once the request has been answered, what it still does is nobody's
// wait and takes the pool's own limit.
// ---------------------------------------------------------------------------

export interface ConnectionBudgetTerms {
  /** The server's socket idle timeout (Fastify's connectionTimeout): a request silent this long loses its socket. */
  readonly socketTimeoutMs: number;
  /** The longest one wait may be: a person's wait. */
  readonly waitMs?: number;
}

export function registerConnectionBudget(server: FastifyInstance, terms: ConnectionBudgetTerms): void {
  const waitMs = terms.waitMs ?? PERSON_CONNECTION_WAIT_MS;
  const budgetMs = connectionBudgetMs(terms.socketTimeoutMs, waitMs);
  // The body has been read by now, on the socket's own events; validation,
  // the preHandlers (sign-in among them) and the handler run in the budget.
  // The reply is held weakly: a timer or a socket that outlives the request
  // keeps no request alive through its budget, and a reply gone is answered.
  server.addHook("preValidation", (_request, reply, done) => {
    const answer = new WeakRef(reply);
    withinConnectionBudget({ deadline: Date.now() + budgetMs, waitMs, answered: () => answer.deref()?.sent ?? true }, done);
  });
}
