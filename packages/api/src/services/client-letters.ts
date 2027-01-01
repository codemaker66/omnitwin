import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { ProposalVersionPayloadSchema, greetedAs, recordsShutCardPage, type ClientLetter, type LetterClient } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { emailSends, proposalComments, proposalDepositRequests, proposalShareTokens, proposalVersions, proposals, venues } from "../db/schema.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { depositAskedEmail, venueAnsweredEmail, type ClientLetterFacts } from "./client-letter-email.js";
import { proposalDepositViews } from "./deposits.js";
import { ONCE_QUIET_SECONDS, isDefaultEmailFrom, isEmailDeliveryConfigured, sendEmail, type EmailTransaction } from "./email.js";
import { NOT_BEGUN, emailStanding, readEmails, waitedFor } from "./email-standing.js";
import { movementsOf, recordedPayments } from "./payments/recorded-payments.js";
import { proposalClient } from "./proposal-client.js";
import { hashShareToken, linkMadeByHand, publicAddress } from "./proposal-link.js";
import { holdProposal, presentedStatus, sentVersionOf, type ProposalRecord } from "./proposal-send.js";

// ---------------------------------------------------------------------------
// The letters that tell a client of one thing on their proposal: that a deposit
// is asked for, or that the venue has answered them.
//
// Each is written down as one to send in the transaction that makes what it
// tells of, and sent after it, so a process that stops in between leaves a
// letter that is seen not to have gone, never one that nobody knows of. Its
// key is made of that one thing's id, so there is one letter for each.
//
// It carries a link of its own, made at random, of which only the hash is
// kept, and the links the client has keep working. The link's row is written
// in the transaction that begins the send and has the id of what the letter
// tells of, which is how the two are known to belong together; it goes again
// where the letter is known not to have gone, as nobody has it.
//
// That transaction holds the proposal, then what the letter tells of, and looks
// at both: one that no longer stands is told to nobody.
// ---------------------------------------------------------------------------

type Conn = Database | EmailTransaction;

/** How long an answer waits for its letter to go, before it says that it is on its way. */
const SEND_ANSWER_MS = 12_000;

export const depositLetterKey = (proposalId: string, requestId: string): string => `deposit-asked:${proposalId}:${requestId}`;

export const answerLetterKey = (proposalId: string, commentId: string): string => `proposal-answered:${proposalId}:${commentId}`;

/** Whom a letter about this proposal would go to now, or why none would. */
export async function letterClient(conn: Conn, proposal: ProposalRecord): Promise<LetterClient> {
  const client = await proposalClient(conn, proposal);
  const [venue] = await conn.select({ testMailTo: venues.testMailTo }).from(venues).where(eq(venues.id, proposal.venueId)).limit(1);
  const why = client.email === null ? "There is no email address for this client, so nothing is emailed. Add one to their deal or their enquiry."
    : !isEmailDeliveryConfigured() ? "Sending email is not set up here, so nothing is emailed."
    : isDefaultEmailFrom() ? "The venue's own sending address is not set up here, so nothing is emailed."
    : publicAddress() === null ? "No public address is set up here for a client's link, so nothing is emailed."
    : await presentedStatus(conn, proposal) === null ? "This proposal is not with the client, so nothing is emailed."
    : null;
  return { to: why === null ? client.email : null, name: client.name === null ? null : greetedAs(client.name), why, testVenue: (venue?.testMailTo ?? null) !== null };
}

/** Writes a letter down as one to send, in the transaction that makes what it tells of. */
export async function writeLetterDown(tx: EmailTransaction, key: string, to: string): Promise<void> {
  await tx.insert(emailSends).values({
    idempotencyKey: key, recipient: to, subject: "", status: "failed", lastError: NOT_BEGUN, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()`,
  });
}

/** What is known of these letters, by their keys, each with the id of what it tells of. One that was never written is left out. */
export async function clientLetters(conn: Conn, keys: ReadonlyMap<string, string>): Promise<ClientLetter[]> {
  const emails = await readEmails(conn, [...keys.keys()]);
  if (emails.size === 0) return [];
  const links = await conn.select({ id: proposalShareTokens.id, openedAt: proposalShareTokens.firstViewedAt }).from(proposalShareTokens)
    .where(inArray(proposalShareTokens.id, [...keys.values()]));
  return [...keys].flatMap(([key, about]) => {
    const record = emails.get(key);
    if (record === undefined) return [];
    const openedAt = links.find(({ id }) => id === about)?.openedAt?.toISOString() ?? null;
    const email = { ...emailStanding(record, false), canSendAgain: false };
    // Nobody has the link but the letter's reader, so an open says that the letter came.
    return [{ about, to: record.to === "" ? null : record.to, email: email.state === "unknown" && openedAt !== null ? { ...email, state: "sent" as const } : email, openedAt }];
  });
}

interface LetterToSend {
  readonly key: string;
  readonly proposalId: string;
  /** The id of what it tells of. */
  readonly about: string;
  readonly to: string;
  readonly senderId: string;
  readonly write: (facts: ClientLetterFacts, link: string) => Promise<{ readonly subject: string; readonly html: string }>;
  /** Whether what it tells of stands, looked at with the proposal held. */
  readonly stands: (tx: EmailTransaction, held: ProposalRecord) => Promise<boolean>;
}

/** Sends the letter of a deposit asked for, once its request is committed: not for one withdrawn by then, nor paid in whole or in part. */
export function sendDepositLetter(db: Database, log: FastifyBaseLogger, asked: {
  readonly request: typeof proposalDepositRequests.$inferSelect; readonly to: string; readonly senderId: string; readonly testMode: boolean;
}): Promise<ClientLetter> {
  const { request } = asked;
  return send(db, log, {
    key: depositLetterKey(request.proposalId, request.id), proposalId: request.proposalId, about: request.id, to: asked.to, senderId: asked.senderId,
    write: (facts, link) => depositAskedEmail({ ...facts, ...request, version: request.proposalVersion, testMode: asked.testMode }, link),
    stands: async (tx, held) => {
      await tx.select({ id: proposalDepositRequests.id }).from(proposalDepositRequests).where(eq(proposalDepositRequests.id, request.id)).for("update");
      const asked = (await proposalDepositViews(tx, held.id)).find(({ id }) => id === request.id);
      const recorded = movementsOf(await recordedPayments(tx, [held.id]), request.id);
      return held.status === "accepted" && asked?.state === "requested" && !recordsShutCardPage(request.amountMinor, recorded);
    },
  });
}

/** Sends the letter that has the venue's answer in it, once the answer is kept: not for one that is gone by then, nor where no link opens the proposal. */
export function sendAnswerLetter(db: Database, log: FastifyBaseLogger, answered: {
  readonly comment: Pick<typeof proposalComments.$inferSelect, "id" | "proposalId" | "body">; readonly to: string; readonly senderId: string; readonly clientWrote: boolean;
}): Promise<ClientLetter> {
  const { comment: { id, proposalId, body } } = answered;
  return send(db, log, {
    key: answerLetterKey(proposalId, id), proposalId, about: id, to: answered.to, senderId: answered.senderId,
    write: (facts, link) => venueAnsweredEmail({ ...facts, words: body, clientWrote: answered.clientWrote }, link),
    stands: async (tx, held) => {
      const [row] = await tx.select({ id: proposalComments.id }).from(proposalComments).where(eq(proposalComments.id, id)).limit(1);
      return row !== undefined && await presentedStatus(tx, held) !== null;
    },
  });
}

/** Hands a letter over and answers with what is known of it: that it is on its way, where the email service has not said in time. */
async function send(db: Database, log: FastifyBaseLogger, letter: LetterToSend): Promise<ClientLetter> {
  let known: ClientLetter = { about: letter.about, to: letter.to, email: { state: "going", sentAt: null, why: null, canSendAgain: false }, openedAt: null };
  await waitedFor(SEND_ANSWER_MS, besideTheRequest(async () => {
    try {
      const begun = await handOver(db, log, letter);
      // No record of it: the client was erased meanwhile. It is on its way no more, and went only if its send had begun.
      known = (await clientLetters(db, new Map([[letter.key, letter.about]])))[0]
        ?? { ...known, email: { ...known.email, state: begun ? "unknown" : "not_sent" } };
    } catch (error) {
      // Ids only: never the client's address, a word of the letter or its link.
      reportFailureAfterWrite(log, error, {
        event: "proposal.client_letter_failed",
        message: "a letter to a proposal's client was written down but what became of it could not be recorded or read",
        fields: { proposalId: letter.proposalId, letterKey: letter.key },
        tags: { "proposal.event": "proposal.client_letter_failed", "proposal.id": letter.proposalId },
      });
    }
  }));
  return known;
}

/** Whether its send was begun: nothing of a letter that stood no longer is handed to the email service. */
async function handOver(db: Database, log: FastifyBaseLogger, letter: LetterToSend): Promise<boolean> {
  const { key, proposalId, about, to } = letter;
  const link = linkMadeByHand(() => randomBytes(32).toString("base64url"));
  let begun = false;
  const goes = async (tx: EmailTransaction): Promise<boolean> => {
    const held = await holdProposal(tx, proposalId);
    return held !== undefined && await letter.stands(tx, held) && (await proposalClient(tx, held)).email === to;
  };
  try {
    const mail = await letter.write(await factsOf(db, proposalId), `${publicAddress() ?? ""}/proposal-share/${link}`);
    await sendEmail({ to, ...mail }, {
      db, idempotencyKey: key, logger: log,
      stillWanted: () => db.transaction(goes),
      once: {
        oneAddress: true,
        stillThere: async (tx) => {
          if (!await goes(tx) || !await inTime(tx, key)) return false;
          await tx.insert(proposalShareTokens).values({ id: about, proposalId, tokenHash: hashShareToken(link), tokenPrefix: link.slice(0, 8), createdBy: letter.senderId });
          begun = true;
          return true;
        },
        whenSent: () => Promise.resolve(),
      },
    });
  } finally {
    // One that nobody began by now is not going: it no longer stood, or could not be written.
    await db.update(emailSends).set({ lastError: "Not to be sent when its turn came", updatedAt: sql`now()` })
      .where(and(eq(emailSends.idempotencyKey, key), eq(emailSends.lastError, NOT_BEGUN)));
  }
  const [known] = await clientLetters(db, new Map([[key, about]]));
  if (known?.email.state === "not_sent") await db.delete(proposalShareTokens).where(and(eq(proposalShareTokens.id, about), isNull(proposalShareTokens.lastViewedAt)));
  return begun;
}

/** Whether the desk still says that it is on its way: once it says that it did not go, somebody may have written to the client themselves. */
async function inTime(tx: EmailTransaction, key: string): Promise<boolean> {
  const [waiting] = await tx.select({ id: emailSends.id }).from(emailSends).where(and(
    eq(emailSends.idempotencyKey, key), eq(emailSends.lastError, NOT_BEGUN),
    sql`${emailSends.updatedAt} > clock_timestamp() - make_interval(secs => ${ONCE_QUIET_SECONDS})`,
  )).limit(1);
  return waiting !== undefined;
}

/** Who writes, to whom, and of what, as the client's page has it. */
async function factsOf(db: Database, proposalId: string): Promise<ClientLetterFacts> {
  const [found] = await db.select({ proposal: proposals, venueName: venues.name }).from(proposals)
    .innerJoin(venues, eq(venues.id, proposals.venueId)).where(eq(proposals.id, proposalId)).limit(1);
  if (found === undefined) throw new Error("The proposal of a letter is no longer there");
  const [shown] = await db.select({ payload: proposalVersions.payload }).from(proposalVersions)
    .where(and(eq(proposalVersions.proposalId, proposalId), eq(proposalVersions.version, sentVersionOf(found.proposal) ?? 0))).limit(1);
  return { venueName: found.venueName, clientName: (await proposalClient(db, found.proposal)).name, title: ProposalVersionPayloadSchema.parse(shown?.payload).title };
}
