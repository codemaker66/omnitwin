import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  ClientAgreementRecordSchema,
  ProposalAgreementSchema,
  RecordSignatureSchema,
  SaveContractTermsSchema,
  SignatureWrittenSchema,
  VenueContractTermsSchema,
  WithdrawSignatureSchema,
} from "@omnitwin/types";
import { proposals, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { authenticate } from "../middleware/auth.js";
import { saveVenueTerms, venueTermsView } from "../services/contract-terms.js";
import { staffContractView } from "../services/contracts.js";
import { tellReadyBookings } from "../services/ready-notice.js";
import {
  PROPOSAL_NOT_FOUND,
  agreementRefusal,
  clientAgreementRecord,
  proposalAgreement,
  recordSignature,
  withdrawSignature,
  type SignatureMade,
  type SignatureRefusal,
} from "../services/recorded-signatures.js";
import type { RequestActor } from "../services/requests.js";
import { canManageCommercial, canSetContractTerms } from "../utils/query.js";
import { lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";
import { reportCorrupt } from "./contracts.js";
import { resolveProposalShareToken } from "./proposals.js";

// ---------------------------------------------------------------------------
// Agreements without retyping (T-1115), beside the contract's own routes
// (contracts.ts), whose answers the pages open today read strictly.
//
// Staff (the venue's commercial roles):
//   GET  /proposals/:id/agreement                                     where it stands, the signatures the venue recorded, and the
//                                                                     contract itself, so that the desk asks one question
//   POST /proposals/:id/contract/signature                            write one down: on paper, by email or by phone
//   POST /proposals/:id/contract/signature/:signatureId/withdrawal    take a recorded one back, saying why
//   GET  /venues/:venueId/contract-terms                              the venue's own terms
//   PUT  /venues/:venueId/contract-terms                              its administrator or manager changes them
//
// The two writes on a proposal need an Idempotency-Key, a uuid for each press:
// the same press sent again after a lost answer writes nothing more and is
// answered as the first was. Another venue's people are told that there is
// nothing here, by a code of its own (PROPOSAL_NOT_FOUND, SIGNATURE_NOT_FOUND,
// VENUE_NOT_FOUND): a plain NOT_FOUND is how an API from before these routes
// says that it has none, and the page then says that waiting helps.
//
// The client, through their share link:
//   GET  /proposal-share/:token/contract/record    how, and on which day, the venue has it as signed
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });
const SignatureParam = z.object({ id: z.uuid(), signatureId: z.uuid() });
const VenueParam = z.object({ venueId: z.uuid() });
const ShareTokenParam = z.object({ token: z.string().min(32).max(96).regex(/^[A-Za-z0-9_-]+$/u) });
/** In small letters, as PostgreSQL gives it back, so the same press sent again in capitals is the same press. */
const PressKey = z.uuid().transform((key) => key.toLowerCase());

const KEY_NEEDED = [{ path: ["idempotency-key"], message: "Send an Idempotency-Key: a uuid for this press" }];

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
}

function actorOf(request: FastifyRequest): RequestActor {
  return {
    id: request.user.id,
    name: request.user.name,
    role: request.user.role,
    venueId: request.user.venueId,
    platformRole: request.user.platformRole,
  };
}

/** The press's key, or null when it has none or not a uuid: a signature is never written down without one. */
function pressKeyOf(request: FastifyRequest): string | null {
  const parsed = PressKey.safeParse(request.headers["idempotency-key"]);
  return parsed.success ? parsed.data : null;
}

export async function proposalAgreementRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  async function answer(request: FastifyRequest, reply: FastifyReply, proposalId: string, write: () => Promise<SignatureRefusal | SignatureMade>): Promise<FastifyReply> {
    let outcome: SignatureRefusal | SignatureMade;
    try {
      outcome = await write();
    } catch (error) {
      // A deadlock or a serialisation failure rolled the whole record back.
      const pgCode = lockConflictOf(error);
      if (pgCode === null) throw error;
      request.log.warn({ event: "agreements.write.retry", pgCode }, "a recorded signature met a lock conflict");
      return reply.status(409).send(RETRY_ANSWER);
    }
    if (outcome.kind === "refused") return reply.status(outcome.status).send(outcome.body);
    // The signature may be the last thing a booking waited for (the venue's rule, T-1116).
    if (!outcome.replay) await besideTheRequest(() => tellReadyBookings(db, proposalId, request.log));
    reply.header("idempotency-replay", String(outcome.replay));
    return reply.status(outcome.replay ? 200 : 201).send({ data: SignatureWrittenSchema.parse(outcome.written) });
  }

  server.get("/:id/agreement", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const [proposal] = await db.select().from(proposals)
      .where(and(eq(proposals.id, params.data.id), isNull(proposals.deletedAt)))
      .limit(1);
    if (proposal === undefined) return reply.status(PROPOSAL_NOT_FOUND.status).send(PROPOSAL_NOT_FOUND.body);
    const refused = agreementRefusal(actorOf(request), proposal);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    // The contract itself is read after what stands on it, so that whatever a signature could be recorded on is among its versions.
    const agreement = await proposalAgreement(db, proposal);
    return { data: ProposalAgreementSchema.parse({ ...agreement, contract: await staffContractView(db, proposal, reportCorrupt(request)) }) };
  });

  server.post("/:id/contract/signature", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const key = pressKeyOf(request);
    if (key === null) return validationError(reply, KEY_NEEDED);
    const body = RecordSignatureSchema.safeParse(request.body ?? {});
    if (!body.success) return validationError(reply, body.error.issues);
    return answer(request, reply, params.data.id, () => recordSignature(db, { actor: actorOf(request), proposalId: params.data.id, key, sent: body.data }));
  });

  server.post("/:id/contract/signature/:signatureId/withdrawal", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = SignatureParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const key = pressKeyOf(request);
    if (key === null) return validationError(reply, KEY_NEEDED);
    const body = WithdrawSignatureSchema.safeParse(request.body ?? {});
    if (!body.success) return validationError(reply, body.error.issues);
    return answer(request, reply, params.data.id, () => withdrawSignature(db, {
      actor: actorOf(request), proposalId: params.data.id, signatureId: params.data.signatureId.toLowerCase(), key, sent: body.data,
    }));
  });
}

export async function proposalShareAgreementRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:token/contract/record", async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    const resolved = await resolveProposalShareToken(db, params.data.token, request.log);
    if (resolved?.presented !== "accepted") return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
    return { data: ClientAgreementRecordSchema.parse(await clientAgreementRecord(db, resolved.proposal.id)) };
  });
}

/** Why this person may not, or null: somebody of another venue is told that there is nothing here. */
export async function venueRefusal(
  db: Database, user: FastifyRequest["user"], venueId: string, may: typeof canManageCommercial,
): Promise<{ readonly status: 403 | 404; readonly body: { readonly error: string; readonly code: string } } | null> {
  const [venue] = await db.select({ id: venues.id }).from(venues).where(and(eq(venues.id, venueId), isNull(venues.deletedAt))).limit(1);
  const theirs = user.venueId === venueId || canManageCommercial(user, venueId);
  if (venue === undefined || !theirs) return { status: 404, body: { error: "Venue not found", code: "VENUE_NOT_FOUND" } };
  return may(user, venueId) ? null : { status: 403, body: { error: "Insufficient permissions", code: "FORBIDDEN" } };
}

export async function venueContractTermsRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:venueId/contract-terms", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const refused = await venueRefusal(db, request.user, params.data.venueId, canManageCommercial);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    return { data: VenueContractTermsSchema.parse(await venueTermsView(db, params.data.venueId)) };
  });

  server.put("/:venueId/contract-terms", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = VenueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const refused = await venueRefusal(db, request.user, params.data.venueId, canSetContractTerms);
    if (refused !== null) return reply.status(refused.status).send(refused.body);
    const body = SaveContractTermsSchema.safeParse(request.body ?? {});
    if (!body.success) return validationError(reply, body.error.issues);
    const outcome = await saveVenueTerms(db, { venueId: params.data.venueId, ...body.data, by: request.user.id });
    if (outcome.kind === "changed") return reply.status(409).send(outcome.body);
    return { data: VenueContractTermsSchema.parse(outcome.terms) };
  });
}
