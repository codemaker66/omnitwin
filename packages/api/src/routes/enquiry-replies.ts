import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  DecisionEmailSchema,
  ENQUIRY_REPLY_LIMITS,
  EnquiryRepliesSchema,
  SendEnquiryReplySchema,
  SentEnquiryReplySchema,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { authenticate, type JwtUser } from "../middleware/auth.js";
import { enquiryDecided, readStandingDecision, tellDecisionAgain, type StandingDecision } from "../services/enquiry-decision-email.js";
import { ENQUIRY_GONE, readEnquiryReplies, sendEnquiryReply } from "../services/enquiry-replies.js";
import { canManageCommercial, canManageVenue, isVenueCommercialMember } from "../utils/query.js";

// ---------------------------------------------------------------------------
// Answering an enquiry from the Enquiries desk (T-1025).
//
// GET  /enquiries/:id/replies — the letters the venue's team has sent about an
// enquiry, what is known of each one's email, whether one can be sent from here
// (and if not, why, in words), and what the next letter's press gives back as
// `seen`.
//
// POST /enquiries/:id/replies — one letter, sent once (services/enquiry-replies.ts).
// 201 with the reply; 200 when this press had made it before. 409 when the
// enquiry was answered, decided or withdrawn since the page read it: who, when,
// and a new `seen` that sends the same letter knowing it. Nothing is written or
// sent by any refusal.
//
// Both are the venue's own commercial team's (admin, manager, staff, sales at
// this venue), the people who answer its enquiries. A Venviewer platform admin
// is not one of them unless they work there: nobody else writes to a client in
// the venue's name, or reads what was written. An enquiry of another venue, one
// that was deleted and one that never was get one answer.
//
// GET  /enquiries/:id/decision-email — what became of the email of the decision
// an enquiry stands at. POST — the same email again, where it did not go; never
// the decision. Both are for whoever may decide it.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });

const REFUSED = { error: "Insufficient permissions", code: "FORBIDDEN" } as const;

/** The venue whose clients this person answers; null when they answer none. */
function answersFor(user: JwtUser): string | null {
  return user.venueId !== null && isVenueCommercialMember(user, user.venueId) ? user.venueId : null;
}

/** What is wrong with a letter that cannot be sent, as the desk says it. */
function letterRefused(error: z.ZodError): string {
  const field = error.issues[0]?.path[0];
  if (field === "subject") return `Give the letter a subject of one line, up to ${String(ENQUIRY_REPLY_LIMITS.subject)} characters.`;
  if (field === "body") return `Write the letter, in up to ${String(ENQUIRY_REPLY_LIMITS.body)} characters.`;
  return "This letter could not be sent as it is. Open the enquiry again and send it from there.";
}

export async function enquiryRepliesRoutes(server: FastifyInstance, opts: { readonly db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:id/replies", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const venueId = answersFor(request.user);
    if (venueId === null) return reply.status(403).send(REFUSED);
    const read = await readEnquiryReplies(db, params.data.id, venueId);
    if (read === null) return reply.status(404).send(ENQUIRY_GONE);
    return { data: EnquiryRepliesSchema.parse(read) };
  });

  server.post("/:id/replies", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const venueId = answersFor(request.user);
    if (venueId === null) return reply.status(403).send(REFUSED);
    const letter = SendEnquiryReplySchema.safeParse(request.body);
    if (!letter.success) {
      return reply.status(400).send({ error: letterRefused(letter.error), code: "VALIDATION_ERROR", details: letter.error.issues });
    }
    const outcome = await sendEnquiryReply(db, request.log, {
      venueId, enquiryId: params.data.id, senderId: request.user.id, letter: letter.data,
    });
    if (!outcome.ok) return reply.status(outcome.status).send(outcome.body);
    reply.header("idempotency-replay", String(outcome.sent.replay));
    return reply.status(outcome.sent.replay ? 200 : 201).send({ data: SentEnquiryReplySchema.parse(outcome.sent) });
  });

  /** The decision an enquiry stands at, for whoever may decide it; null for
   *  everybody else, and where there is no such enquiry. */
  async function decisionOf(user: JwtUser, enquiryId: string): Promise<StandingDecision | null> {
    const enquiry = await enquiryDecided(db, enquiryId);
    if (enquiry === undefined || (!canManageVenue(user, enquiry.venueId) && !canManageCommercial(user, enquiry.venueId))) return null;
    return readStandingDecision(db, enquiry);
  }

  server.get("/:id/decision-email", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const standing = await decisionOf(request.user, params.data.id);
    if (standing === null) return reply.status(404).send(ENQUIRY_GONE);
    return { data: DecisionEmailSchema.parse({ enquiryId: params.data.id, decision: standing.decision, email: standing.email, booked: standing.booked, bookedNow: standing.bookedNow, heardBooked: standing.heardBooked, toldSince: standing.toldSince }) };
  });

  server.post("/:id/decision-email", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const standing = await decisionOf(request.user, params.data.id);
    if (standing === null) return reply.status(404).send(ENQUIRY_GONE);
    return { data: DecisionEmailSchema.parse(await tellDecisionAgain(db, request.log, params.data.id, standing)) };
  });
}
