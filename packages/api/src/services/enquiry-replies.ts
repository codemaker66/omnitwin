import { and, count, desc, eq, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  ANSWERED_SINCE_CODE,
  CLOSED_ENQUIRY_STATES,
  ENQUIRY_REPLIES_AN_HOUR,
  ENQUIRY_REPLIES_READ,
  EnquiryStatusSchema,
  REPLY_KEY_REUSED_CODE,
  type AnsweredSince,
  type AnsweredSinceRefusal,
  type EnquiryReplies,
  type EnquiryReply,
  type ReplyKeyReused,
  type ReplyRefusal,
  type RepliesSeen,
  type SendEnquiryReply,
  type SentEnquiryReply,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { enquiries, enquiryReplies, enquiryStatusHistory, users, venues } from "../db/schema.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { enquiryKind } from "../state-machines/enquiry.js";
import { userDisplayName } from "../utils/user-display-name.js";
import {
  ONCE_QUIET_SECONDS,
  isDefaultEmailFrom,
  isEmailDeliveryConfigured,
  resolveEmailFrom,
  resolveEmailReplyTo,
  sendEmail,
  type EmailTransaction,
} from "./email.js";
import { emailStanding, readEmails, waitedFor } from "./email-standing.js";
import { enquiryAddress } from "./enquiry-contact.js";
import { ensureEnquiryEvent } from "./enquiry-event.js";
import { lastProposalSent, stampFirstResponse, type ProposalSent } from "./enquiry-funnel.js";
import { enquiryReplyEmail } from "./enquiry-reply-email.js";

// ---------------------------------------------------------------------------
// Replies sent from the Enquiries desk (T-1025).
//
// A reply is a row of enquiry_replies: the letter, and the key of the press
// that sent it. It is written, under its enquiry's lock, before the letter is
// handed to the email service, so nothing is ever sent that is not kept. What
// became of the letter is its email's own row (services/email-standing.ts),
// found by a key made of the enquiry and the reply.
//
// One press is one letter. Pressed again under the same key, because the answer
// was lost or the letter did not go, it finds the row it wrote; the letter goes
// again only while that cannot make two (OnceOnlySend, services/email.ts).
//
// Two people are never both allowed to answer unknowing. A press says what its
// page knew: which replies there were, the first reply, and where the enquiry
// stood. Whatever happened since is answered with who and when, and nothing is
// written until they press again having been told. The enquiry's lock puts two
// presses at the same moment in order, so the second always sees the first.
//
// Once a letter has gone, in the transaction that records it, the enquiry has
// its first reply if it had none, and its event as any reply worked by the team
// gives it. Its status never moves: that stays a person's decision.
// ---------------------------------------------------------------------------

type Conn = Database | EmailTransaction;

/** How long an answer waits for its letter to go, before it says that it is on its way. */
const REPLY_ANSWER_MS = 12_000;

const CLOSED_STATES: ReadonlySet<string> = new Set(CLOSED_ENQUIRY_STATES);

const replyEmailKey = (enquiryId: string, replyId: string): string => `enquiry-reply:${enquiryId}:${replyId}`;

// --- Reading ----------------------------------------------------------------

const enquiryColumns = {
  id: enquiries.id,
  state: enquiries.state,
  eventType: enquiries.eventType,
  email: enquiries.email,
  guestEmail: enquiries.guestEmail,
  updatedAt: enquiries.updatedAt,
  firstResponseAt: enquiries.firstResponseAt,
  firstResponseBy: enquiries.firstResponseBy,
  firstResponseChannel: enquiries.firstResponseChannel,
  firstResponseRecordedAt: enquiries.firstResponseRecordedAt,
};

interface EnquiryHeld {
  readonly id: string;
  readonly state: string;
  readonly eventType: string | null;
  readonly email: string | null;
  readonly guestEmail: string | null;
  readonly updatedAt: Date;
  readonly firstResponseAt: Date | null;
  readonly firstResponseBy: string | null;
  readonly firstResponseChannel: (typeof enquiries.$inferSelect)["firstResponseChannel"];
  readonly firstResponseRecordedAt: Date | null;
  readonly proposalSent: ProposalSent | null;
}

const ofVenue = (enquiryId: string, venueId: string) => and(eq(enquiries.id, enquiryId), eq(enquiries.venueId, venueId));

async function enquiryAt(conn: Conn, enquiryId: string, venueId: string, locked = false): Promise<EnquiryHeld | undefined> {
  const reading = conn.select(enquiryColumns).from(enquiries).where(ofVenue(enquiryId, venueId)).limit(1);
  const [row] = await (locked ? reading.for("no key update") : reading);
  return row === undefined ? undefined : { ...row, proposalSent: await lastProposalSent(conn, enquiryId, venueId) };
}

/** An enquiry's replies, the newest ENQUIRY_REPLIES_READ of them, oldest first; or the one named, wherever it stands among them. */
async function repliesOf(conn: Conn, enquiryId: string, only?: string): Promise<EnquiryReply[]> {
  const rows = await conn.select({
    id: enquiryReplies.id,
    to: enquiryReplies.toAddress,
    subject: enquiryReplies.subject,
    body: enquiryReplies.body,
    createdAt: enquiryReplies.createdAt,
    sentByUserId: enquiryReplies.sentByUserId,
    sentByName: userDisplayName,
    justWritten: sql<boolean>`${enquiryReplies.createdAt} > now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`,
  }).from(enquiryReplies)
    .leftJoin(users, eq(users.id, enquiryReplies.sentByUserId))
    .where(and(eq(enquiryReplies.enquiryId, enquiryId), only === undefined ? undefined : eq(enquiryReplies.id, only)))
    .orderBy(desc(enquiryReplies.createdAt), desc(enquiryReplies.id))
    .limit(ENQUIRY_REPLIES_READ);
  const emails = await readEmails(conn, rows.map((row) => replyEmailKey(enquiryId, row.id)));
  return rows.reverse().map((row) => ({
    id: row.id,
    enquiryId,
    sentBy: row.sentByUserId === null || row.sentByName === null ? null : { id: row.sentByUserId, name: row.sentByName },
    to: row.to,
    subject: row.subject,
    body: row.body,
    writtenAt: row.createdAt.toISOString(),
    email: emailStanding(emails.get(replyEmailKey(enquiryId, row.id)), row.justWritten),
  }));
}

/** What a page that reads this knows of the enquiry's answers. A reply that did
 *  not go is no answer: should it go later, that is news. */
function seenOf(enquiry: EnquiryHeld, replies: readonly EnquiryReply[]): RepliesSeen {
  return {
    replyIds: replies.filter((reply) => reply.email.state !== "not_sent").map((reply) => reply.id),
    firstResponseAt: enquiry.firstResponseAt?.toISOString() ?? null,
    proposalSentAt: enquiry.proposalSent?.at.toISOString() ?? null,
    status: EnquiryStatusSchema.parse(enquiry.state),
  };
}

function firstResponseOf(enquiry: EnquiryHeld): SentEnquiryReply["firstResponse"] {
  const { firstResponseAt: at, firstResponseChannel: channel, firstResponseRecordedAt: recordedAt } = enquiry;
  if (at === null || channel === null || recordedAt === null) return null;
  return { at: at.toISOString(), byUserId: enquiry.firstResponseBy, channel, recordedAt: recordedAt.toISOString() };
}

const OWN_MAILBOX = "Reply from the venue's own mailbox, then record the reply here.";

/** Why no reply can be sent from here, in words for the desk; null when one can. */
function refusalFor(enquiry: EnquiryHeld): ReplyRefusal | null {
  if (enquiryKind(enquiry.eventType) === "request") {
    return { code: "NOT_A_BOOKING", error: "This request asks to book nothing, so it is not answered from here. Reply from the venue's own mailbox, then mark it done." };
  }
  if (enquiry.state === "draft") {
    return { code: "ENQUIRY_NOT_SENT", error: "This enquiry has not been sent yet, so there is nothing to reply to." };
  }
  if (enquiryAddress(enquiry) === null) {
    return { code: "NO_ADDRESS", error: "This enquiry has no email address, so a reply cannot be sent from here." };
  }
  if (!isEmailDeliveryConfigured()) {
    return { code: "EMAIL_NOT_SET_UP", error: `Sending email is not set up here, so a reply would reach nobody. ${OWN_MAILBOX}` };
  }
  if (isDefaultEmailFrom()) {
    return { code: "NO_SENDER_OF_ITS_OWN", error: `The venue's own sending address is not set up here, so a reply would not come from the venue. ${OWN_MAILBOX}` };
  }
  return null;
}

/** Where the client's answer lands: the address replies are sent to, or the one the email comes from. */
export function answersTo(): string {
  const header = resolveEmailReplyTo() ?? resolveEmailFrom();
  return /<([^<>]+)>\s*$/u.exec(header)?.[1] ?? header;
}

/** An enquiry's replies as its venue's team reads them; null when the venue has no such enquiry. */
export async function readEnquiryReplies(db: Database, enquiryId: string, venueId: string): Promise<EnquiryReplies | null> {
  const enquiry = await enquiryAt(db, enquiryId, venueId);
  if (enquiry === undefined) return null;
  const replies = await repliesOf(db, enquiryId);
  const [venue] = await db.select({ testMailTo: venues.testMailTo }).from(venues).where(eq(venues.id, venueId)).limit(1);
  return {
    enquiryId,
    replies,
    seen: seenOf(enquiry, replies),
    sending: {
      refusal: refusalFor(enquiry),
      to: enquiryAddress(enquiry),
      answersTo: answersTo(),
      testVenue: (venue?.testMailTo ?? null) !== null,
    },
  };
}

// --- What happened since ----------------------------------------------------

/** The states a reply is not sent past unknowing, as they are said. */
const MOVED_TO: ReadonlyMap<string, AnsweredSince["what"]> = new Map([
  ["approved", "approved"],
  ["rejected", "declined"],
  ["withdrawn", "withdrawn"],
  ["archived", "archived"],
]);

const SINCE_IN_WORDS: Readonly<Record<AnsweredSince["what"], string>> = {
  replied: "They have been sent a reply since you opened this",
  written: "Another letter to them has been written since you opened this, and nobody can tell yet whether it went",
  recorded: "A reply to them has been recorded since you opened this",
  approved: "This enquiry has been approved since you opened this",
  declined: "This enquiry has been declined since you opened this",
  withdrawn: "They have withdrawn this enquiry since you opened this",
  archived: "This enquiry has been archived since you opened this",
};

const PROPOSAL_WRITTEN = "A letter with a proposal has been written to them since you opened this, and nobody can tell yet whether it went";

/** The latest thing that happened to an enquiry after a page read it, other
 *  than this press's own reply; null when that page still knows it all. */
async function happenedSince(
  conn: Conn, enquiry: EnquiryHeld, replies: readonly EnquiryReply[], seen: RepliesSeen, ownReplyId: string | null,
): Promise<AnsweredSince | null> {
  const news: AnsweredSince[] = [];
  const knew = new Set([...seen.replyIds, ...(ownReplyId === null ? [] : [ownReplyId])]);
  for (const reply of replies) {
    if (knew.has(reply.id) || reply.email.state === "not_sent") continue;
    const what = reply.email.state === "sent" ? "replied" : "written";
    news.push({ what, at: reply.email.sentAt ?? reply.writtenAt, byName: reply.sentBy?.name ?? null, channel: "email" });
  }

  // A proposal is an answer each time one is sent, not only as the first reply.
  const { proposalSent } = enquiry;
  if (proposalSent !== null && (seen.proposalSentAt === null || proposalSent.at.getTime() > new Date(seen.proposalSentAt).getTime())) {
    news.push({ what: proposalSent.untold ? "written" : "recorded", at: proposalSent.at.toISOString(), byName: proposalSent.byName, channel: "proposal" });
  }

  const { firstResponseAt: answeredAt, firstResponseChannel: channel } = enquiry;
  const knewOf = seen.firstResponseAt === null ? null : new Date(seen.firstResponseAt).getTime();
  // A letter from the desk carries the moment it went as its enquiry's first
  // reply, and a decision's email comes with a status the page knew or did not:
  // both are told of as what they are.
  const fromTheDesk = answeredAt !== null && replies.some((reply) => reply.email.sentAt === answeredAt.toISOString());
  if (answeredAt !== null && answeredAt.getTime() !== knewOf && channel !== "decision" && !fromTheDesk) {
    const [person] = enquiry.firstResponseBy === null ? []
      : await conn.select({ name: userDisplayName }).from(users).where(eq(users.id, enquiry.firstResponseBy)).limit(1);
    news.push({ what: "recorded", at: answeredAt.toISOString(), byName: person?.name ?? null, channel });
  }

  const movedTo = MOVED_TO.get(enquiry.state);
  if (movedTo !== undefined && enquiry.state !== seen.status) {
    const [move] = await conn.select({ at: enquiryStatusHistory.createdAt, name: userDisplayName })
      .from(enquiryStatusHistory)
      .leftJoin(users, eq(users.id, enquiryStatusHistory.changedBy))
      .where(and(eq(enquiryStatusHistory.enquiryId, enquiry.id), eq(enquiryStatusHistory.toStatus, enquiry.state)))
      .orderBy(desc(enquiryStatusHistory.createdAt))
      .limit(1);
    news.push({ what: movedTo, at: (move?.at ?? enquiry.updatedAt).toISOString(), byName: move?.name ?? null, channel: null });
  }

  return news.reduce<AnsweredSince | null>((latest, each) => (latest === null || each.at >= latest.at ? each : latest), null);
}

// --- Sending ----------------------------------------------------------------

export interface ReplyToSend {
  readonly venueId: string;
  readonly enquiryId: string;
  /** Who pressed Send, on the venue's own commercial team. */
  readonly senderId: string;
  readonly letter: SendEnquiryReply;
}

export type SendReplyOutcome =
  | { readonly ok: true; readonly sent: SentEnquiryReply }
  | { readonly ok: false; readonly status: 404; readonly body: { readonly error: string; readonly code: "NOT_FOUND" } }
  | { readonly ok: false; readonly status: 422; readonly body: ReplyRefusal }
  | { readonly ok: false; readonly status: 429; readonly body: { readonly error: string; readonly code: "TOO_MANY_REPLIES" } }
  | { readonly ok: false; readonly status: 409; readonly body: AnsweredSinceRefusal | ReplyKeyReused };

type Refused = Extract<SendReplyOutcome, { ok: false }>;

/** The same answer whether it was deleted, never was, or is another venue's. */
export const ENQUIRY_GONE = {
  error: "This enquiry is not in your venue's list any more. It may have been deleted since you opened it.",
  code: "NOT_FOUND",
} as const;

/** What a press leaves written: the letter to hand over, or, where there is nothing to hand over, only its answer. */
interface Kept {
  readonly ok: true;
  readonly sent: SentEnquiryReply;
  readonly handOver: { readonly to: string; readonly subject: string } | null;
}

/**
 * Keeps a letter and hands it over, or finds the one its press already made.
 * The answer waits for the email service a little; a letter still on its way
 * by then is said to be, and goes on without the answer.
 */
export async function sendEnquiryReply(db: Database, log: FastifyBaseLogger, asked: ReplyToSend): Promise<SendReplyOutcome> {
  // Written out first: a letter that cannot be prepared is never kept as one that was sent.
  const [venue] = await db.select({ name: venues.name }).from(venues).where(eq(venues.id, asked.venueId)).limit(1);
  if (venue === undefined) return { ok: false, status: 404, body: ENQUIRY_GONE };
  const html = await enquiryReplyEmail({ venueName: venue.name, body: asked.letter.body });

  const kept = await db.transaction((tx) => keepReply(tx, asked));
  if (!kept.ok) return kept;
  const { sent, handOver } = kept;
  // Ids only: never the client's address, or a word of the letter.
  log.info({ event: "enquiry.reply_kept", enquiryId: asked.enquiryId, venueId: asked.venueId, replyId: sent.reply.id, replay: sent.replay, handedOver: handOver !== null }, "enquiry.reply_kept");
  if (handOver === null) return { ok: true, sent };

  // It has been handed over: on its way until more is known, whatever an earlier press of it came to.
  let answer = onItsWay(sent);
  await waitedFor(REPLY_ANSWER_MS, besideTheRequest(async () => {
    try {
      await sendEmail({ ...handOver, html }, {
        db,
        idempotencyKey: replyEmailKey(asked.enquiryId, sent.reply.id),
        logger: log,
        once: {
          stillThere: (tx) => enquiryHeld(tx, asked.enquiryId, asked.venueId),
          whenSent: (tx) => answeredByReply(tx, log, asked, sent.reply.id),
        },
      });
      answer = await readBack(db, asked, sent) ?? answer;
    } catch (err) {
      // The letter is kept, and its page says what is known of it.
      reportFailureAfterWrite(log, err, {
        event: "enquiry.reply_email_failed",
        message: "a reply to an enquiry was kept but what became of its email could not be recorded or read",
        fields: { enquiryId: asked.enquiryId, venueId: asked.venueId, replyId: sent.reply.id },
        tags: { "enquiry.event": "enquiry.reply_email_failed", "enquiry.id": asked.enquiryId, "enquiry.venue": asked.venueId },
      });
    }
  }));
  return { ok: true, sent: answer };
}

/** A press's answer while its letter is with the email service: its page then knows of the letter as one that may go. */
function onItsWay(sent: SentEnquiryReply): SentEnquiryReply {
  const { reply, seen } = sent;
  return {
    ...sent,
    reply: { ...reply, email: { state: "going", sentAt: null, why: null, canSendAgain: false } },
    seen: seen.replyIds.includes(reply.id) ? seen : { ...seen, replyIds: [...seen.replyIds, reply.id].slice(-ENQUIRY_REPLIES_READ) },
  };
}

/** Writes the letter's row, or finds the one this press made, with the enquiry locked throughout. */
async function keepReply(tx: EmailTransaction, asked: ReplyToSend): Promise<Kept | Refused> {
  const { venueId, enquiryId, letter } = asked;
  const enquiry = await enquiryAt(tx, enquiryId, venueId, true);
  if (enquiry === undefined) return { ok: false, status: 404, body: ENQUIRY_GONE };
  const replies = await repliesOf(tx, enquiryId);

  const own = await replyOfPress(tx, venueId, letter.clientKey);
  if (own !== undefined) {
    const [made] = await repliesOf(tx, own.enquiryId, own.id);
    if (made === undefined) return { ok: false, status: 404, body: ENQUIRY_GONE };
    if (made.enquiryId !== enquiryId || made.subject !== letter.subject || made.body !== letter.body) return keyReused(made);
    return pressedAgain(tx, asked, enquiry, replies, made);
  }

  const refusal = refusalFor(enquiry);
  if (refusal !== null) return { ok: false, status: 422, body: refusal };
  const since = await happenedSince(tx, enquiry, replies, letter.seen, null);
  if (since !== null) return answeredSince(since, enquiry, replies, false);
  if (await tooManyLately(tx, venueId)) {
    return {
      ok: false, status: 429,
      body: { error: `Your venue has sent ${String(ENQUIRY_REPLIES_AN_HOUR)} replies in the last hour, so this one has not gone. Try again in a little while.`, code: "TOO_MANY_REPLIES" },
    };
  }

  const to = enquiryAddress(enquiry) ?? "";
  const [written] = await tx.insert(enquiryReplies)
    // The moment it is written, under the enquiry's lock: replies stand in the order they were let through.
    .values({ enquiryId, venueId, sentByUserId: asked.senderId, toAddress: to, subject: letter.subject, body: letter.body, clientKey: letter.clientKey, createdAt: sql`clock_timestamp()` })
    .onConflictDoNothing({ target: [enquiryReplies.venueId, enquiryReplies.clientKey] })
    .returning({ id: enquiryReplies.id });
  const standing = await repliesOf(tx, enquiryId);
  const reply = standing.find((each) => each.id === written?.id);
  if (reply === undefined) {
    // The same key at the same moment for another enquiry, which this one's lock does not hold back.
    const other = await replyOfPress(tx, venueId, letter.clientKey);
    const [made] = other === undefined ? [] : await repliesOf(tx, other.enquiryId, other.id);
    return made === undefined ? { ok: false, status: 404, body: ENQUIRY_GONE } : keyReused(made);
  }
  return {
    ok: true,
    sent: { reply, replay: false, firstResponse: firstResponseOf(enquiry), seen: seenOf(enquiry, standing) },
    handOver: { to, subject: letter.subject },
  };
}

/** A press made again under its own key: its letter as it stands, handed over
 *  again only while it has not gone and that cannot make two. */
async function pressedAgain(
  tx: EmailTransaction, asked: ReplyToSend, enquiry: EnquiryHeld, replies: readonly EnquiryReply[], made: EnquiryReply,
): Promise<Kept | Refused> {
  const sent = { reply: made, replay: true, firstResponse: firstResponseOf(enquiry), seen: seenOf(enquiry, replies) };
  if (!made.email.canSendAgain) return { ok: true, sent, handOver: null };
  const refusal = refusalFor(enquiry);
  if (refusal !== null) return { ok: false, status: 422, body: refusal };
  const since = await happenedSince(tx, enquiry, replies, asked.letter.seen, made.id);
  if (since !== null) return answeredSince(since, enquiry, replies, made.email.state === "unknown");
  // One that certainly did not go follows an address put right since. One that
  // may have gone keeps the address it may have gone to.
  const to = made.email.state === "not_sent" ? enquiryAddress(enquiry) ?? made.to : made.to;
  if (to !== made.to) await tx.update(enquiryReplies).set({ toAddress: to }).where(eq(enquiryReplies.id, made.id));
  return { ok: true, sent: { ...sent, reply: { ...made, to } }, handOver: { to, subject: made.subject } };
}

async function replyOfPress(tx: EmailTransaction, venueId: string, clientKey: string): Promise<{ readonly id: string; readonly enquiryId: string } | undefined> {
  const [row] = await tx.select({ id: enquiryReplies.id, enquiryId: enquiryReplies.enquiryId }).from(enquiryReplies)
    .where(and(eq(enquiryReplies.venueId, venueId), eq(enquiryReplies.clientKey, clientKey)))
    .limit(1);
  return row;
}

function keyReused(reply: EnquiryReply): Refused {
  return { ok: false, status: 409, body: { error: "This letter was already sent with other words, so these have not gone.", code: REPLY_KEY_REUSED_CODE, reply } };
}

/** `mayHaveGone`: an earlier press of this letter was handed over, and nobody can tell what became of it. */
function answeredSince(since: AnsweredSince, enquiry: EnquiryHeld, replies: readonly EnquiryReply[], mayHaveGone: boolean): Refused {
  const what = since.what === "written" && since.channel === "proposal" ? PROPOSAL_WRITTEN : SINCE_IN_WORDS[since.what];
  const error = `${what}${mayHaveGone ? ". Nobody can tell whether your letter went before." : ", so your letter has not gone."}`;
  return { ok: false, status: 409, body: { error, code: ANSWERED_SINCE_CODE, since, mayHaveGone, seen: seenOf(enquiry, replies) } };
}

/** Whether the venue has sent as many replies as an hour takes, decided one press at a time. */
async function tooManyLately(tx: EmailTransaction, venueId: string): Promise<boolean> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('enquiry-replies-of:' || ${venueId}::text, 0))`);
  const [lately] = await tx.select({ sent: count() }).from(enquiryReplies)
    .where(and(eq(enquiryReplies.venueId, venueId), sql`${enquiryReplies.createdAt} > now() - interval '1 hour'`));
  return (lately?.sent ?? 0) >= ENQUIRY_REPLIES_AN_HOUR;
}

/** Whether the enquiry is still there, held until the transaction ends so that no erasure passes it. */
export async function enquiryHeld(tx: EmailTransaction, enquiryId: string, venueId: string): Promise<boolean> {
  const [row] = await tx.select({ id: enquiries.id }).from(enquiries).where(ofVenue(enquiryId, venueId)).limit(1).for("key share");
  return row !== undefined;
}

/** The letter has gone: the enquiry is answered, and worked. */
async function answeredByReply(tx: EmailTransaction, log: FastifyBaseLogger, asked: ReplyToSend, replyId: string): Promise<void> {
  const { enquiryId, venueId } = asked;
  // Written each time, not only for the first reply: how long an enquiry is
  // kept is counted from when it was last touched.
  const [enquiry] = await tx.update(enquiries).set({ updatedAt: sql`now()` }).where(ofVenue(enquiryId, venueId)).returning({ state: enquiries.state });
  if (enquiry === undefined) return;
  const [letter] = await tx.select({ sentByUserId: enquiryReplies.sentByUserId }).from(enquiryReplies).where(eq(enquiryReplies.id, replyId)).limit(1);
  const byUserId = letter?.sentByUserId ?? null;
  await stampFirstResponse(tx, { enquiryId, venueId, at: "now", byUserId, channel: "email" });
  if (CLOSED_STATES.has(enquiry.state)) return;
  try {
    await tx.transaction((step) => ensureEnquiryEvent(step, enquiryId, byUserId));
  } catch (err) {
    // The letter has gone and is recorded; its event is made by the next thing done to the enquiry, or by the night's join.
    reportFailureAfterWrite(log, err, {
      event: "enquiry.reply_event_failed",
      message: "a reply to an enquiry was sent but the enquiry could not be given its event",
      fields: { enquiryId, venueId, replyId },
      tags: { "enquiry.event": "enquiry.reply_event_failed", "enquiry.id": enquiryId, "enquiry.venue": venueId },
    });
  }
}

/** The press's answer as things stand once its letter was handed over; null when the enquiry has gone since. */
async function readBack(db: Database, asked: ReplyToSend, sent: SentEnquiryReply): Promise<SentEnquiryReply | null> {
  const enquiry = await enquiryAt(db, asked.enquiryId, asked.venueId);
  if (enquiry === undefined) return null;
  const replies = await repliesOf(db, asked.enquiryId);
  const [reply] = await repliesOf(db, asked.enquiryId, sent.reply.id);
  return reply === undefined ? null : { reply, replay: sent.replay, firstResponse: firstResponseOf(enquiry), seen: seenOf(enquiry, replies) };
}
