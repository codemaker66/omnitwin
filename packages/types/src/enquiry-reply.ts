import { z } from "zod";
import { FirstResponseChannelSchema, FirstResponseSchema } from "./enquiry-funnel.js";
import { EnquiryStatusSchema } from "./enquiry.js";
import { UserIdSchema } from "./user.js";

// ---------------------------------------------------------------------------
// A reply sent from the Enquiries desk (T-1025): what the routes take and what
// they answer. The letter it opens with is enquiry-letter.ts.
//
// An email is said to be one of four things, and never more than is known:
//
//   sent      the email service took it. Not that it arrived, or was read.
//   not_sent  it did not go, and nothing of it did.
//   going     it is on its way out now.
//   unknown   nobody can tell: the service never answered, or the API stopped
//             between handing it over and writing that down.
// ---------------------------------------------------------------------------

const InstantSchema = z.iso.datetime({ offset: true });

export const SENT_EMAIL_STATES = ["sent", "not_sent", "going", "unknown"] as const;
export type SentEmailState = (typeof SENT_EMAIL_STATES)[number];

/** Why an email did not go, where somebody can act on it. */
export const EMAIL_NOT_SENT_REASONS = [
  /** The address would not take it: check it with them. */
  "address_refused",
  /** The email service takes no more for now: the same press again, later. */
  "service_busy",
  /** Sending is not set up, or the service refuses this deployment: an administrator's to put right. */
  "not_set_up",
] as const;
export type EmailNotSentReason = (typeof EMAIL_NOT_SENT_REASONS)[number];

/** What is known of one email the desk sent. */
export const SentEmailSchema = z.object({
  state: z.enum(SENT_EMAIL_STATES),
  /** When the email service took it; null in every other state. */
  sentAt: InstantSchema.nullable(),
  /** Null unless it did not go for a reason somebody can act on. */
  why: z.enum(EMAIL_NOT_SENT_REASONS).nullable(),
  /** Whether the same email may be sent again without the risk of two. */
  canSendAgain: z.boolean(),
});
export type SentEmail = z.infer<typeof SentEmailSchema>;

/** A subject is one line; a letter is a letter, not a brochure. */
export const ENQUIRY_REPLY_LIMITS = { subject: 200, body: 8000 } as const;
/** How many of an enquiry's replies are read, the newest. */
export const ENQUIRY_REPLIES_READ = 200;
/** The most replies one venue sends in an hour: far more than a team writes, and a stop for a page that runs away. */
export const ENQUIRY_REPLIES_AN_HOUR = 200;

/** A reply as the venue's team reads it back. */
export const EnquiryReplySchema = z.object({
  id: z.uuid(),
  enquiryId: z.uuid(),
  /** Whoever sent it; null once their account has gone. */
  sentBy: z.object({ id: UserIdSchema, name: z.string() }).nullable(),
  to: z.string(),
  subject: z.string(),
  body: z.string(),
  writtenAt: InstantSchema,
  email: SentEmailSchema,
});
export type EnquiryReply = z.infer<typeof EnquiryReplySchema>;

/**
 * What a page knew of an enquiry's answers when its letter was written. It is
 * given back with the letter, so that a colleague's reply, a decision or a
 * withdrawal since is said before a second letter goes.
 */
export const RepliesSeenSchema = z.object({
  replyIds: z.array(z.uuid()).max(ENQUIRY_REPLIES_READ),
  firstResponseAt: InstantSchema.nullable(),
  /** When a proposal for this enquiry was last sent, or a letter with one written that may have gone; null when neither has been. */
  proposalSentAt: InstantSchema.nullable(),
  status: EnquiryStatusSchema,
}).strict();
export type RepliesSeen = z.infer<typeof RepliesSeenSchema>;

/** Why no reply can be sent from the desk for an enquiry. */
export const REPLY_REFUSALS = [
  "NOT_A_BOOKING",
  "ENQUIRY_NOT_SENT",
  "NO_ADDRESS",
  "EMAIL_NOT_SET_UP",
  "NO_SENDER_OF_ITS_OWN",
] as const;
export const ReplyRefusalSchema = z.object({ code: z.enum(REPLY_REFUSALS), error: z.string().min(1) });
export type ReplyRefusal = z.infer<typeof ReplyRefusalSchema>;

/** GET /enquiries/:id/replies */
export const EnquiryRepliesSchema = z.object({
  enquiryId: z.uuid(),
  /** Oldest first. */
  replies: z.array(EnquiryReplySchema),
  /** Given back as it stands with the next letter. */
  seen: RepliesSeenSchema,
  sending: z.object({
    /** Why nothing can be sent from here, in words for the desk; null when it can. */
    refusal: ReplyRefusalSchema.nullable(),
    /** The address a reply goes to; null when the enquiry holds none. */
    to: z.string().nullable(),
    /** Where the client's answer will land. */
    answersTo: z.string(),
    /** A test venue's email goes to the venue's own address and never to the client. */
    testVenue: z.boolean(),
  }),
});
export type EnquiryReplies = z.infer<typeof EnquiryRepliesSchema>;

/** No line break or other control character: a subject is one line of a letterhead. */
const ONE_LINE = /^[^\p{Cc}]*$/u;

/** POST /enquiries/:id/replies */
export const SendEnquiryReplySchema = z.object({
  /** The press's own key: pressed again after an answer that never came, it finds the reply it made. */
  clientKey: z.uuid(),
  subject: z.string().trim().min(1).max(ENQUIRY_REPLY_LIMITS.subject).regex(ONE_LINE),
  body: z.string().transform((text) => text.replace(/\r\n?/gu, "\n").trim()).pipe(z.string().min(1).max(ENQUIRY_REPLY_LIMITS.body)),
  seen: RepliesSeenSchema,
}).strict();
export type SendEnquiryReplyInput = z.input<typeof SendEnquiryReplySchema>;
export type SendEnquiryReply = z.output<typeof SendEnquiryReplySchema>;

export const SentEnquiryReplySchema = z.object({
  reply: EnquiryReplySchema,
  /** True when this key had made its reply before: nothing new was written. */
  replay: z.boolean(),
  /** The enquiry's first reply as it stands now; null while none has gone. */
  firstResponse: FirstResponseSchema.nullable(),
  seen: RepliesSeenSchema,
});
export type SentEnquiryReply = z.infer<typeof SentEnquiryReplySchema>;

/** What happened to an enquiry after a page read it, that whoever writes next should know. */
export const AnsweredSinceSchema = z.object({
  what: z.enum([
    /** A reply from the desk went. */
    "replied",
    /** A reply was written at the desk, and is on its way, or nobody can tell whether it went. */
    "written",
    /** A reply made elsewhere was recorded, or a proposal was sent. */
    "recorded",
    "approved",
    "declined",
    /** The client withdrew it. */
    "withdrawn",
    "archived",
  ]),
  at: InstantSchema,
  /** Who did it, when that is recorded. */
  byName: z.string().nullable(),
  /** How the reply was made, for "replied", "written" and "recorded". */
  channel: FirstResponseChannelSchema.nullable(),
});
export type AnsweredSince = z.infer<typeof AnsweredSinceSchema>;

/** The refusals of POST /enquiries/:id/replies that say more than their words. */
export const ANSWERED_SINCE_CODE = "ENQUIRY_ANSWERED_SINCE";
/** 409: sent again with `seen` as it stands here, the letter goes. */
export const AnsweredSinceRefusalSchema = z.object({
  error: z.string(),
  code: z.literal(ANSWERED_SINCE_CODE),
  since: AnsweredSinceSchema,
  /** An earlier press of this same letter may have sent it, and nobody can tell: it is then never said not to have gone. */
  mayHaveGone: z.boolean(),
  seen: RepliesSeenSchema,
});
export type AnsweredSinceRefusal = z.infer<typeof AnsweredSinceRefusalSchema>;

export const REPLY_KEY_REUSED_CODE = "IDEMPOTENCY_KEY_REUSED";
/** 409: this key already sent other words. `reply` is the one it made. */
export const ReplyKeyReusedSchema = z.object({
  error: z.string(),
  code: z.literal(REPLY_KEY_REUSED_CODE),
  reply: EnquiryReplySchema,
});
export type ReplyKeyReused = z.infer<typeof ReplyKeyReusedSchema>;

/** GET and POST /enquiries/:id/decision-email: the email of the decision an enquiry stands at. */
export const DecisionEmailSchema = z.object({
  enquiryId: z.uuid(),
  decision: z.enum(["approved", "rejected"]).nullable(),
  /** Null when no decision stands, or its client has no address to send it to. */
  email: SentEmailSchema.nullable(),
  /** The email says that they are booked: a booking of theirs was confirmed. Absent, or false, of an ordinary decision. */
  booked: z.boolean().optional(),
  /** A booking of theirs stands confirmed now. False with `booked`: it was called off since, or is over. Absent where nobody can say whose the booking at their event is. */
  bookedNow: z.boolean().optional(),
  /** A letter of its own, beside this email, has told them since the decision that they are booked. */
  heardBooked: z.boolean().optional(),
  /** How its client was told after the decision where that email did not do it:
   *  a reply recorded by hand, a letter from the desk, or a proposal sent.
   *  Null while none is known, and where the email went or is on its way. */
  toldSince: z.object({
    at: InstantSchema,
    channel: FirstResponseChannelSchema,
    /** Whoever told them; null when that is not recorded. */
    by: z.object({ id: UserIdSchema, name: z.string() }).nullable(),
  }).nullable(),
});
export type DecisionEmail = z.infer<typeof DecisionEmailSchema>;
