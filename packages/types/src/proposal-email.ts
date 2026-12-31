import { z } from "zod";
import { REPLY_KEY_REUSED_CODE, SentEmailSchema } from "./enquiry-reply.js";
import { ProposalStatusSchema } from "./proposal.js";
import { UserIdSchema } from "./user.js";

// ---------------------------------------------------------------------------
// A proposal that goes to its client by email: what the routes take and what
// they answer. An email is said to be one of the four things a reply's is
// (enquiry-reply.ts), and never more than is known.
//
// Each sending has a link of its own, which its letter alone carries. It is in
// none of these answers: a sending is named by its id, which opens nothing.
// ---------------------------------------------------------------------------

const InstantSchema = z.iso.datetime({ offset: true });
const VersionSchema = z.number().int().positive();

/** How many of a proposal's sendings are read, the newest. */
export const PROPOSAL_EMAILS_READ = 20;
/** The most proposals one venue emails in an hour: more than a team sends, and a stop for a page that runs away. */
export const PROPOSAL_EMAILS_AN_HOUR = 30;

/** One sending of a proposal, as the venue's team reads it back. */
export const ProposalEmailSchema = z.object({
  id: z.uuid(),
  /** The version its letter speaks of; null while its email is not begun, or when it never was. */
  version: VersionSchema.nullable(),
  /** The address it went to, a test venue's own where that is where it went; null as above. */
  to: z.string().nullable(),
  /** Whoever pressed Send; null once their account has gone. */
  sentBy: z.object({ id: UserIdSchema, name: z.string() }).nullable(),
  /** When Send was pressed. */
  writtenAt: InstantSchema,
  email: SentEmailSchema,
  /** When its link was first opened; null while it has not been. By whom is not known. */
  openedAt: InstantSchema.nullable(),
});
export type ProposalEmail = z.infer<typeof ProposalEmailSchema>;

/** The sendings a page knew of that went, or may have gone, by their ids. It gives them back with the next press. */
const SeenSchema = z.array(z.uuid()).max(PROPOSAL_EMAILS_READ);

/** Why a proposal cannot be emailed from here. */
export const PROPOSAL_EMAIL_REFUSALS = [
  "PROPOSAL_HAS_NO_VERSION",
  /** Accepted, declined, withdrawn, expired or archived: the sentence says which. */
  "NOT_OPEN_TO_SEND",
  "NO_ADDRESS",
  "EMAIL_NOT_SET_UP",
  "NO_SENDER_OF_ITS_OWN",
  /** This deployment has no public address that a link in a letter could open. */
  "NO_PUBLIC_ADDRESS",
] as const;
export const ProposalEmailRefusalSchema = z.object({ code: z.enum(PROPOSAL_EMAIL_REFUSALS), error: z.string().min(1) });
export type ProposalEmailRefusal = z.infer<typeof ProposalEmailRefusalSchema>;

/** The words of the letter's button. They stand among its paragraphs, where whoever reads it on the desk is told that they are one. */
export const PROPOSAL_LETTER_BUTTON = "Read your proposal";

/** The letter as it would be written, as text. */
export const ProposalLetterTextSchema = z.object({
  subject: z.string(),
  /** In their order, the button's words among them. The link stands in the letter alone, and is left out here. */
  paragraphs: z.array(z.string()),
});
export type ProposalLetterText = z.infer<typeof ProposalLetterTextSchema>;

/** GET /proposals/:id/emails */
export const ProposalEmailsSchema = z.object({
  proposalId: z.uuid(),
  /** Where the proposal stands: given back as `expectedStatus` with the next press. */
  status: ProposalStatusSchema,
  sending: z.object({
    /** Why it cannot be sent from here, in words for the desk; null when it can. */
    refusal: ProposalEmailRefusalSchema.nullable(),
    /** The name the letter greets them by; null when it says "Hello,". */
    name: z.string().nullable(),
    /** The address it goes to; null when the venue holds none. */
    to: z.string().nullable(),
    /** Where the client's answer will land. */
    answersTo: z.string(),
    /** A test venue's email goes to the venue's own address and never to the client. */
    testVenue: z.boolean(),
    /** The version that would go; null when none is saved. */
    version: VersionSchema.nullable(),
    letter: ProposalLetterTextSchema.nullable(),
  }),
  /** Newest first. */
  emails: z.array(ProposalEmailSchema),
  /** Given back as it stands with the next press. */
  seen: SeenSchema,
});
export type ProposalEmails = z.infer<typeof ProposalEmailsSchema>;

/** POST /proposals/:id/emails */
export const SendProposalEmailSchema = z.object({
  /** The press's own key, random, made for this press alone. The letter's link is worked out from it, so it is a secret
   *  between the browser and the API: it is stored, logged and answered nowhere. */
  clientKey: z.uuidv4().transform((key) => key.toLowerCase()),
  /** The version the page showed. */
  version: VersionSchema,
  /** The address the page showed; empty where it showed none. */
  to: z.string().trim().max(320),
  seen: SeenSchema,
  /** Where the proposal stood on the page. */
  expectedStatus: ProposalStatusSchema.optional(),
}).strict();
export type SendProposalEmailInput = z.input<typeof SendProposalEmailSchema>;
export type SendProposalEmail = z.output<typeof SendProposalEmailSchema>;

export const SentProposalEmailSchema = z.object({
  email: ProposalEmailSchema,
  /** True when this key had made its letter before: no new one was written. */
  replay: z.boolean(),
  /** Where the proposal stands now. */
  status: ProposalStatusSchema,
  seen: SeenSchema,
});
export type SentProposalEmail = z.infer<typeof SentProposalEmailSchema>;

const NotSentSchema = z.object({
  error: z.string().min(1),
  /** An earlier press of this same letter may have sent it, and nobody can tell: it is then never said not to have gone. */
  mayHaveGone: z.boolean(),
});

/** 422: what GET says of it, and whether an earlier press of the letter may have gone. */
export const ProposalEmailRefusedSchema = NotSentSchema.extend({ code: z.enum(PROPOSAL_EMAIL_REFUSALS) });
export type ProposalEmailRefused = z.infer<typeof ProposalEmailRefusedSchema>;

/** A sending the page did not know of. */
export const ProposalEmailedSinceSchema = z.object({
  id: z.uuid(),
  /** It went; or it is on its way, or nobody can tell whether it went. */
  what: z.enum(["sent", "written"]),
  at: InstantSchema,
  byName: z.string().nullable(),
  version: VersionSchema.nullable(),
});
export type ProposalEmailedSince = z.infer<typeof ProposalEmailedSinceSchema>;

/** 409: something the page knew no longer holds, so nothing went. Pressed again knowing it, the letter goes. */
export const ProposalEmailHeldBackSchema = z.discriminatedUnion("code", [
  /** `version`: the latest, which would go now. */
  NotSentSchema.extend({ code: z.literal("PROPOSAL_VERSION_CHANGED"), version: VersionSchema }),
  NotSentSchema.extend({ code: z.literal("PROPOSAL_STATUS_CHANGED"), status: ProposalStatusSchema }),
  /** `to`: the client's address now. */
  NotSentSchema.extend({ code: z.literal("CLIENT_ADDRESS_CHANGED"), to: z.string() }),
  NotSentSchema.extend({ code: z.literal("PROPOSAL_EMAILED_SINCE"), since: ProposalEmailedSinceSchema, seen: SeenSchema }),
  /** This key already made another letter: `email`. */
  NotSentSchema.extend({ code: z.literal(REPLY_KEY_REUSED_CODE), email: ProposalEmailSchema }),
]);
export type ProposalEmailHeldBack = z.infer<typeof ProposalEmailHeldBackSchema>;
