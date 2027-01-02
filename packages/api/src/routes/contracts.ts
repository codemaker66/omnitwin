import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  CONTRACT_CONSENT_STATEMENT,
  MAX_SIGNATURE_USER_AGENT_LENGTH,
  PrepareContractSchema,
  SignContractSchema,
  type ClientContractView,
  type ContractDocument,
} from "@omnitwin/types";
import { proposalContractSignatures, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { authenticate } from "../middleware/auth.js";
import { canManageCommercial } from "../utils/query.js";
import { isUniqueViolation } from "../utils/sql-state.js";
import { followedOn, linkSignatureRecord, signaturesOn, standingOn, standingSignature, type KeptSignature } from "../services/contract-signatures.js";
import {
  ACCEPTED_SINCE_CHANGED,
  latestContractVersion,
  prepareContract,
  staffContractView,
  storedDocument,
} from "../services/contracts.js";
import { notifyCommercialTeam } from "../services/commercial-notifications.js";
import { proposalDeskPath } from "../services/client-answer-notice.js";
import { tellReadyBookings } from "../services/ready-notice.js";
import { linkStillOpen, resolveProposalShareToken } from "./proposals.js";

// ---------------------------------------------------------------------------
// The contract and its simple electronic signature (Plan 19 L5; goal 06 S6).
//
// Staff, on an accepted proposal (its venue's commercial roles):
//   GET  /proposals/:id/contract      every version, who signed what and when
//   POST /proposals/:id/contract      prepare a version from the accepted
//                                     proposal and the venue's terms; terms
//                                     begun from an earlier version than the
//                                     latest are refused (`basedOn`)
//
// The client, through their share link:
//   GET  /proposal-share/:token/contract        the version to read and sign
//   POST /proposal-share/:token/contract/sign   sign it: the name typed, the
//                                               statement ticked
//
// A signature binds the exact document the client's page showed: its version
// and its hash are sent back and must still be the latest. It records the
// typed name, the email of the client the proposal was addressed to (named in
// the signed document itself), the moment, the hash, the user agent, the
// words agreed to and the link it came through. No IP address is kept.
// Versions and signatures are immutable in the database; a change to the
// terms, the client or the accepted version makes a new version, signed
// afresh, and the earlier signature stays with the version it signed.
//
// A signature the venue wrote down (given on paper, by email or by phone) is
// recorded-agreements.ts's. The answers here never carry it: the pages open
// today read them strictly, and would fail on what it says. They give such an
// agreement as one that cannot be signed on the link, and the page asks
// recorded-agreements.ts how it was signed.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });
const ShareTokenParam = z.object({ token: z.string().min(32).max(96).regex(/^[A-Za-z0-9_-]+$/u) });

const CONTRACT_CHANGED = {
  error: "The venue team has changed the contract since this page was opened. The current version is shown now; please read it before signing.",
  code: "CONTRACT_VERSION_CHANGED",
} as const;

const NOT_SIGNABLE = {
  error: "This contract can no longer be signed on this link. Please contact the venue team.",
  code: "CONTRACT_NOT_SIGNABLE",
} as const;

const CONSENT_CHANGED = {
  error: "The statement you agree to has changed since this page was opened. Please read it again before signing.",
  code: "CONSENT_STATEMENT_CHANGED",
} as const;

/**
 * Whether the latest version can be signed on a link now: the proposal still
 * accepted, on the version the contract embodies, the stored document still
 * what its hash says, with the client's email that a signature here records,
 * and no signature the venue has on record. The client's page and the sign
 * route both ask this, so the page never offers a signature the route refuses.
 */
function signable(
  proposal: { readonly status: string; readonly sentVersion: number | null },
  latest: { readonly proposalVersion: number },
  document: ContractDocument | null,
  standing: KeptSignature | null,
): boolean {
  return proposal.status === "accepted" && latest.proposalVersion === proposal.sentVersion
    && document !== null && document.client.email !== null && (standing === null || standing.byHand === null);
}

/** A stored version whose document no longer matches its hash is left out of every answer, and told of here. */
export function reportCorrupt(request: Pick<FastifyRequest, "log">): (id: string) => void {
  return (id) => {
    request.log.error({ event: "contract.document_hash_mismatch", contractVersionId: id }, "a stored contract version no longer matches its hash");
  };
}

async function liveProposal(db: Pick<Database, "select">, id: string) {
  const [proposal] = await db.select().from(proposals).where(and(eq(proposals.id, id), isNull(proposals.deletedAt))).limit(1);
  return proposal;
}

export async function proposalContractRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:id/contract", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const proposal = await liveProposal(db, params.data.id);
    if (proposal === undefined) return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, proposal.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return { data: await staffContractView(db, proposal, reportCorrupt(request)) };
  });

  server.post("/:id/contract", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const body = PrepareContractSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: body.error.issues });
    const proposal = await liveProposal(db, params.data.id);
    if (proposal === undefined) return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, proposal.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });

    const outcome = await db.transaction(async (tx) => {
      // Held, and read again: versions are numbered one at a time, and only while the proposal still stands as it
      // reads here.
      const [held] = await tx.select().from(proposals).where(and(eq(proposals.id, proposal.id), isNull(proposals.deletedAt))).limit(1).for("update");
      if (held === undefined) return "gone" as const;
      // Accepted when it was asked for, and moved on (archived, say) before it was held: told to look again.
      if (proposal.status === "accepted" && held.status !== "accepted") return ACCEPTED_SINCE_CHANGED;
      const made = await prepareContract(tx, held, { ...body.data, by: { id: request.user.id, label: request.user.email } });
      // The signature of a version already there comes with it: the client may have signed since the desk was read.
      return made.kind === "refused" ? made : { ...made, signature: made.created ? null : await standingSignature(tx, made.row.id) };
    });
    if (outcome === "gone") return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (outcome.kind === "refused") {
      if (outcome.body.code === "ACCEPTED_VERSION_UNREADABLE") {
        request.log.error({ proposalId: proposal.id }, "accepted proposal version could not be read for its contract");
      }
      return reply.status(outcome.status).send(outcome.body);
    }
    return reply.status(outcome.created ? 201 : 200).send({
      data: {
        id: outcome.row.id,
        version: outcome.row.version,
        proposalVersion: outcome.row.proposalVersion,
        document: outcome.document,
        documentHash: outcome.row.documentHash,
        createdAt: outcome.row.createdAt.toISOString(),
        createdByLabel: outcome.row.createdByLabel,
        signature: outcome.signature === null ? null : linkSignatureRecord(outcome.signature),
      },
    });
  });
}

export async function proposalShareContractRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:token/contract", async (request, reply) => {
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    const resolved = await resolveProposalShareToken(db, params.data.token);
    if (resolved?.presented !== "accepted") return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
    const latest = await latestContractVersion(db, resolved.proposal.id);
    const document = latest === undefined ? null : storedDocument(latest);
    if (latest !== undefined && document === null) {
      request.log.error({ event: "contract.document_hash_mismatch", contractVersionId: latest.id }, "a stored contract version no longer matches its hash");
    }
    let view: ClientContractView = { consentStatement: CONTRACT_CONSENT_STATEMENT, contract: null };
    if (latest !== undefined && document !== null) {
      const standing = await standingSignature(db, latest.id);
      view = {
        consentStatement: CONTRACT_CONSENT_STATEMENT,
        contract: {
          version: latest.version,
          document,
          documentHash: latest.documentHash,
          signature: standing === null || standing.byHand !== null ? null : { signerName: standing.row.signerName, signedAt: standing.row.signedAt.toISOString() },
          signable: signable(resolved.proposal, latest, document, standing),
        },
      };
    }
    return { data: view };
  });

  server.post("/:token/contract/sign", {
    config: { rateLimit: { max: 20, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    const body = SignContractSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: body.error.issues });
    const resolved = await resolveProposalShareToken(db, params.data.token);
    if (resolved?.presented !== "accepted") return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
    const { proposal, shareToken } = resolved;
    if (body.data.consentStatement !== CONTRACT_CONSENT_STATEMENT) return reply.status(409).send(CONSENT_CHANGED);

    const latest = await latestContractVersion(db, proposal.id);
    if (latest === undefined) return reply.status(404).send({ error: "There is no contract to sign yet.", code: "NOT_FOUND" });
    if (latest.version !== body.data.contractVersion || latest.documentHash !== body.data.documentHash) {
      return reply.status(409).send(CONTRACT_CHANGED);
    }
    // Signed only while the page could offer it: the proposal still accepted
    // on the version the contract embodies, the document still its hash.
    const document = storedDocument(latest);
    if (document === null || !signable(proposal, latest, document, null)) {
      if (document === null) request.log.error({ event: "contract.document_hash_mismatch", contractVersionId: latest.id }, "a stored contract version no longer matches its hash");
      return reply.status(409).send(NOT_SIGNABLE);
    }

    const agent = request.headers["user-agent"];
    const userAgent = typeof agent === "string" && agent.trim() !== "" ? agent.slice(0, MAX_SIGNATURE_USER_AGENT_LENGTH) : null;
    const alreadySigned = ({ row }: KeptSignature) => ({ data: { signerName: row.signerName, signedAt: row.signedAt.toISOString(), already: true } });
    let signedAt: Date;
    try {
      // Kept under the proposal's hold, the one every move out of accepted
      // takes, and only if it can still be signed as it now stands: a
      // signature and an archive at the same moment never both stand, and
      // whichever holds the proposal first decides. So it is with a signature
      // the office is writing down in the same moment: the one that comes
      // first stands, and the page of the other is told.
      const kept = await db.transaction(async (tx) => {
        const [held] = await tx.select().from(proposals).where(eq(proposals.id, proposal.id)).limit(1).for("update");
        // The venue closed their link while this waited: nothing is signed from it.
        if (!(await linkStillOpen(tx, shareToken.id))) return "closed" as const;
        const now = await latestContractVersion(tx, proposal.id);
        if (now?.id !== latest.id) return "changed" as const;
        const onIt = await signaturesOn(tx, [latest.id]);
        const standing = standingOn(onIt, latest.id);
        if (held === undefined || held.deletedAt !== null || !signable(held, now, document, standing)) return "not signable" as const;
        // Signed already (a second press, or another person on the same link):
        // the first signature stands and is what the page is told.
        if (standing !== null) return { standing };
        const [row] = await tx.insert(proposalContractSignatures).values({
          venueId: proposal.venueId,
          contractVersionId: latest.id,
          documentHash: latest.documentHash,
          signerName: body.data.signerName,
          signerEmail: document.client.email,
          consentStatement: CONTRACT_CONSENT_STATEMENT,
          userAgent,
          shareTokenId: shareToken.id,
          shareTokenPrefix: shareToken.tokenPrefix,
          followsId: followedOn(onIt, latest.id),
        }).returning({ signedAt: proposalContractSignatures.signedAt, signerName: proposalContractSignatures.signerName });
        if (row === undefined) throw new Error("signature insert returned no row");
        return { signedAt: row.signedAt };
      });
      if (kept === "closed") return await reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
      if (kept === "changed") return await reply.status(409).send(CONTRACT_CHANGED);
      if (kept === "not signable") return await reply.status(409).send(NOT_SIGNABLE);
      if (kept.signedAt === undefined) return alreadySigned(kept.standing);
      signedAt = kept.signedAt;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // The database holds one standing signature a version, whoever wrote the other.
      const existing = await standingSignature(db, latest.id);
      if (existing === null) throw error;
      return existing.byHand === null ? alreadySigned(existing) : await reply.status(409).send(NOT_SIGNABLE);
    }

    // After the signature is kept, and never a condition of it. A busy
    // minute delays the notice rather than dropping it, and it never holds
    // the answer past the request's own time.
    await besideTheRequest(async () => {
      try {
        await notifyCommercialTeam(db, {
          venueId: proposal.venueId,
          title: "Contract signed",
          body: `${body.data.signerName} signed version ${String(latest.version)} of the contract for ${proposal.title}.`,
          severity: "info",
          actionPath: proposalDeskPath(proposal.id),
        });
      } catch (err) {
        request.log.error({ event: "contract.notice_failed", contractVersionId: latest.id, err }, "contract signed but the team's notice could not be written");
      }
    });
    await besideTheRequest(() => tellReadyBookings(db, proposal.id, request.log));
    return reply.status(201).send({ data: { signerName: body.data.signerName, signedAt: signedAt.toISOString(), already: false } });
  });
}
