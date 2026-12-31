import type { FastifyReply, FastifyRequest } from "fastify";
import { optionalSignIn } from "../middleware/optional-sign-in.js";
import { PLAN_CLAIM_SECRET_HEADER } from "../services/configuration-claim-secrets.js";
import type { PlanCaller } from "../services/plan-access.js";

// Whose request it is, for the routes that open a plan beside its load: signed in, or by the secret of the browser that
// made it. And that nothing between here and the page keeps the answer.

export function noStore(_request: FastifyRequest, reply: FastifyReply, done: () => void): void {
  reply.header("Cache-Control", "private, no-store");
  done();
}

/** Whose request this is, or null once it has been answered: their sign-in could not be taken. */
export async function callerOf(request: FastifyRequest, reply: FastifyReply): Promise<PlanCaller | null> {
  const signIn = await optionalSignIn(request);
  if (signIn.kind === "refused") {
    await reply.status(signIn.refusal.status).send(signIn.refusal.body);
    return null;
  }
  const secret = request.headers[PLAN_CLAIM_SECRET_HEADER];
  return { user: signIn.kind === "somebody" ? signIn.user : null, claimSecret: typeof secret === "string" ? secret : null };
}
