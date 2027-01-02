import { and, count, desc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  PROPOSAL_EMAILS_AN_HOUR,
  PROPOSAL_EMAILS_READ,
  ProposalStatusSchema,
  ProposalVersionPayloadSchema,
  REPLY_KEY_REUSED_CODE,
  type ProposalEmail,
  type ProposalEmailHeldBack,
  type ProposalEmailRefusal,
  type ProposalEmailRefused,
  type ProposalEmails,
  type SendProposalEmail,
  type SentProposalEmail,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { ConnectionWaitRefusal, besideTheRequest } from "../db/connection-wait.js";
import {
  contacts, emailSends, enquiries, proposalShareTokens, proposalStatusHistory, proposalVersions, proposals, users, venues,
} from "../db/schema.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { outerColumn } from "../utils/outer-column.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { ONCE_QUIET_SECONDS, isDefaultEmailFrom, isEmailDeliveryConfigured, sendEmail, type EmailTransaction } from "./email.js";
import { emailStanding, readEmails, recordNotPrepared, waitedFor } from "./email-standing.js";
import { enquiryAnsweredByProposal } from "./enquiry-funnel.js";
import { answersTo } from "./enquiry-replies.js";
import { proposalClient, type ProposalClient } from "./proposal-client.js";
import { proposalEmail, proposalLetterText, type ProposalLetterFacts } from "./proposal-email.js";
import { EMAILED_LINK_PREFIX, emailedLink, hashShareToken, publicAddress } from "./proposal-link.js";
import {
  holdProposal,
  isOpenToSend,
  presentedStatus,
  recordProposalSend,
  sentVersionOf,
  stampSendAsFirstReply,
  type ProposalRecord,
  type ProposalWentOut,
  type Sender,
} from "./proposal-send.js";

// ---------------------------------------------------------------------------
// A proposal sent to its client by email.
//
// Each sending has a link of its own, which its letter alone carries. The link
// is worked out from the press's own key (services/proposal-link.ts), so a
// press repeated after a lost answer finds its link again by the link's hash,
// and the key is kept nowhere. What became of the letter is its email's own
// row (services/email-standing.ts), under a key made of the proposal, the link
// and the version the letter speaks of.
//
// A press writes the link's row and nothing else. That the proposal was sent,
// and that its enquiry has its first reply, is recorded once it is known that
// the letter went (settleEmailedProposal), by one of two things: the email
// service says that it took the letter; or, where it never answered, the link
// is opened. Nobody has the link but the letter's reader, so an open proves
// that the letter arrived. Whichever comes first records it, and the other
// finds it recorded.
//
// Two people are never both allowed to send unknowing. A press says what its
// page showed, and what changed since is answered, with nothing sent, until
// they press again having been told. The proposal's lock puts two presses at
// the same moment in order.
//
// Locks, in this order: the person behind the enquiry, the proposal, its
// email's row, then what a send by link takes after the proposal (its enquiry,
// its event). A press takes the proposal, then the venue's hourly count, which
// nothing else is taken after.
// ---------------------------------------------------------------------------

type Conn = Database | EmailTransaction;
/** What is told of a send once it is committed (routes/proposals.ts tellProposalSent). */
export type TellProposalSent = (db: Database, sent: ProposalWentOut, log: FastifyBaseLogger) => Promise<void>;

/** How long an answer waits for its letter to go, before it says that it is on its way. */
const SEND_ANSWER_MS = 12_000;
/** How long, and how often, a refusal waits for the email of a colleague's letter, let through a moment before, to be begun: only then is its version known. */
const BEGUN_WAIT = { times: 20, everyMs: 100 } as const;

const emailKey = (proposalId: string, linkId: string, version: number): string =>
  `proposal-emailed:${proposalId}:${linkId}:${String(version)}`;
const versionInKey = (key: string): number => Number(key.slice(key.lastIndexOf(":") + 1));
const versionsOf = (proposal: Pick<ProposalRecord, "currentVersion">): readonly number[] =>
  Array.from({ length: proposal.currentVersion }, (_each, index) => index + 1);
const wentByEmail = sql`starts_with(${proposalShareTokens.tokenPrefix}, ${EMAILED_LINK_PREFIX})`;

// --- Reading ----------------------------------------------------------------

interface Letter {
  readonly said: ProposalEmail;
  readonly withdrawn: boolean;
  /** Its email has a row of its own: which version it carries is known. */
  readonly begun: boolean;
}

/** A proposal's letters, the newest PROPOSAL_EMAILS_READ of them, newest first; or the one named, wherever it stands among them. */
async function lettersOf(conn: Conn, proposal: Pick<ProposalRecord, "id" | "currentVersion">, only?: string): Promise<Letter[]> {
  const rows = await conn.select({
    id: proposalShareTokens.id,
    createdAt: proposalShareTokens.createdAt,
    createdBy: proposalShareTokens.createdBy,
    byName: userDisplayName,
    withdrawn: sql<boolean>`${proposalShareTokens.revokedAt} IS NOT NULL`,
    firstViewedAt: proposalShareTokens.firstViewedAt,
    lastViewedAt: proposalShareTokens.lastViewedAt,
    justWritten: sql<boolean>`${proposalShareTokens.createdAt} > now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`,
  }).from(proposalShareTokens)
    .leftJoin(users, eq(users.id, proposalShareTokens.createdBy))
    .where(and(eq(proposalShareTokens.proposalId, proposal.id), wentByEmail, only === undefined ? undefined : eq(proposalShareTokens.id, only)))
    .orderBy(desc(proposalShareTokens.createdAt), desc(proposalShareTokens.id))
    .limit(PROPOSAL_EMAILS_READ);
  const emails = await readEmails(conn, rows.flatMap((row) => versionsOf(proposal).map((version) => emailKey(proposal.id, row.id, version))));
  return rows.map((row) => {
    const version = versionsOf(proposal).find((each) => emails.has(emailKey(proposal.id, row.id, each))) ?? null;
    const record = version === null ? undefined : emails.get(emailKey(proposal.id, row.id, version));
    const email = emailStanding(record, row.justWritten && !row.withdrawn);
    return {
      withdrawn: row.withdrawn,
      begun: record !== undefined,
      said: {
        id: row.id,
        version,
        to: record === undefined || record.to === "" ? null : record.to,
        sentBy: row.createdBy === null || row.byName === null ? null : { id: row.createdBy, name: row.byName },
        writtenAt: row.createdAt.toISOString(),
        // A letter whose link was withdrawn is never handed over again.
        email: row.withdrawn ? { ...email, canSendAgain: false } : email,
        openedAt: (row.firstViewedAt ?? row.lastViewedAt)?.toISOString() ?? null,
      },
    };
  });
}

/** What a page that reads this knows of the letters. One that did not go is no
 *  news to anybody: should it go later, that is. */
function seenOf(letters: readonly Letter[]): string[] {
  return letters.filter(({ said }) => said.email.state !== "not_sent").map(({ said }) => said.id);
}

const NOT_OPEN: Readonly<Record<string, string>> = {
  accepted: "This proposal has been accepted",
  declined: "This proposal has been declined",
  withdrawn: "This proposal has been withdrawn",
  expired: "This proposal has expired",
  archived: "This proposal has been archived",
};

/** Whether the client has a link that still opens the proposal: one made on the desk, or one whose letter went. */
async function clientHasALink(conn: Conn, proposal: ProposalRecord, letters: readonly Letter[]): Promise<boolean> {
  if (sentVersionOf(proposal) === null || await presentedStatus(conn, proposal) === null) return false;
  if (letters.some(({ said, withdrawn }) => said.email.state === "sent" && !withdrawn)) return true;
  const [made] = await conn.select({ id: proposalShareTokens.id }).from(proposalShareTokens)
    .where(and(
      eq(proposalShareTokens.proposalId, proposal.id),
      sql`NOT ${wentByEmail}`,
      sql`${proposalShareTokens.revokedAt} IS NULL`,
      sql`coalesce(${proposalShareTokens.expiresAt} > now(), true)`,
    )).limit(1);
  return made !== undefined;
}

interface Desk {
  readonly client: ProposalClient;
  readonly testVenue: boolean;
  /** What the letter of the latest version says; null when there is none to read. */
  readonly facts: ProposalLetterFacts | null;
  readonly refusal: ProposalEmailRefusal | null;
}

const OWN_MAILBOX = "Make a link and send it from the venue's own mailbox.";

/** What sending it from here would be now, and why it cannot be, in words for the desk. */
async function deskOf(conn: Conn, proposal: ProposalRecord, letters: readonly Letter[]): Promise<Desk> {
  const client = await proposalClient(conn, proposal);
  const [venue] = await conn.select({ name: venues.name, testMailTo: venues.testMailTo }).from(venues).where(eq(venues.id, proposal.venueId)).limit(1);
  const [version] = await conn.select({
    payload: proposalVersions.payload,
    // Saved after the client had been sent one.
    followsASend: sql<boolean>`EXISTS (SELECT 1 FROM ${proposalStatusHistory} move WHERE move.proposal_id = ${proposal.id}
      AND move.to_status = 'sent' AND move.created_at < ${outerColumn(proposalVersions.createdAt)})`,
  }).from(proposalVersions)
    .where(and(eq(proposalVersions.proposalId, proposal.id), eq(proposalVersions.version, proposal.currentVersion)))
    .limit(1);
  const read = version === undefined ? undefined : ProposalVersionPayloadSchema.safeParse(version.payload).data;
  const facts: ProposalLetterFacts | null = version === undefined || read === undefined ? null : {
    venueName: venue?.name ?? "",
    clientName: client.name,
    title: read.title,
    message: read.clientMessage,
    eventDate: read.facts?.eventDate ?? null,
    guestCount: read.facts?.guestCount ?? null,
    ...(read.facts?.guestsGuaranteed === undefined ? {} : { guestsGuaranteed: read.facts.guestsGuaranteed }),
    updated: version.followsASend || (sentVersionOf(proposal) ?? proposal.currentVersion) < proposal.currentVersion,
  };
  const refuse = (code: ProposalEmailRefusal["code"], error: string): Desk =>
    ({ client, testVenue: (venue?.testMailTo ?? null) !== null, facts, refusal: { code, error } });

  if (proposal.currentVersion < 1) return refuse("PROPOSAL_HAS_NO_VERSION", "No version of this proposal is saved yet, so there is nothing to send.");
  if (facts === null) return refuse("PROPOSAL_HAS_NO_VERSION", "The latest version of this proposal cannot be read. Save it again, then send it.");
  if (!isOpenToSend(proposal.status)) {
    const opens = await clientHasALink(conn, proposal, letters);
    return refuse("NOT_OPEN_TO_SEND", `${NOT_OPEN[proposal.status] ?? "This proposal is closed"}, so it cannot be emailed.${opens ? " The link the client has still opens it." : ""}`);
  }
  if (client.email === null) return refuse("NO_ADDRESS", "There is no email address for this client, so the proposal cannot be emailed. Add one to their deal or their enquiry.");
  if (!isEmailDeliveryConfigured()) return refuse("EMAIL_NOT_SET_UP", `Sending email is not set up here, so this would reach nobody. ${OWN_MAILBOX}`);
  if (isDefaultEmailFrom()) return refuse("NO_SENDER_OF_ITS_OWN", `The venue's own sending address is not set up here, so this would not come from the venue. ${OWN_MAILBOX}`);
  if (publicAddress() === null) return refuse("NO_PUBLIC_ADDRESS", "No public address is set up here for a client's link, so the letter's link would open nothing. An administrator can set it up.");
  return { client, testVenue: (venue?.testMailTo ?? null) !== null, facts, refusal: null };
}

/** What the desk is told of sending a proposal by email, and of the times it was. */
export async function readProposalEmails(db: Database, proposal: ProposalRecord): Promise<ProposalEmails> {
  const letters = await lettersOf(db, proposal);
  const { client, testVenue, facts, refusal } = await deskOf(db, proposal, letters);
  return {
    proposalId: proposal.id,
    status: ProposalStatusSchema.parse(proposal.status),
    sending: {
      refusal,
      name: client.name,
      to: client.email,
      answersTo: answersTo(),
      testVenue,
      version: proposal.currentVersion < 1 ? null : proposal.currentVersion,
      letter: facts === null ? null : proposalLetterText(facts),
    },
    // One withdrawn before anything was handed over came to nothing.
    emails: letters.filter((each) => each.begun || !each.withdrawn).map((each) => each.said),
    seen: seenOf(letters),
  };
}

// --- One press --------------------------------------------------------------

export interface ProposalToEmail {
  readonly proposalId: string;
  /** Where the proposal stood as the request read it. */
  readonly status: string;
  readonly senderId: string;
  readonly press: SendProposalEmail;
}

export type EmailProposalOutcome =
  | { readonly ok: true; readonly sent: SentProposalEmail }
  | { readonly ok: false; readonly status: 404; readonly body: typeof PROPOSAL_GONE }
  | { readonly ok: false; readonly status: 409; readonly body: ProposalEmailHeldBack }
  | { readonly ok: false; readonly status: 422; readonly body: ProposalEmailRefused }
  | { readonly ok: false; readonly status: 429; readonly body: { readonly error: string; readonly code: "TOO_MANY_PROPOSAL_EMAILS" } };

type Refused = Extract<EmailProposalOutcome, { ok: false }>;

export const PROPOSAL_GONE = { error: "Proposal not found", code: "NOT_FOUND" } as const;

/** A letter let through: the row of its link is written, and it can be handed over. */
interface ToHandOver {
  readonly proposalId: string;
  readonly linkId: string;
  readonly version: number;
  readonly to: string;
  readonly facts: ProposalLetterFacts;
}

interface LetThrough {
  readonly ok: true;
  readonly sent: SentProposalEmail;
  /** Null where there is nothing to hand over, only its answer. */
  readonly handOver: ToHandOver | null;
}

/**
 * Lets a press through, or finds the letter it already made, and hands it
 * over. The answer waits for the email service a little; a letter still on
 * its way by then is said to be, and goes on without the answer.
 */
export async function sendProposalEmail(db: Database, log: FastifyBaseLogger, asked: ProposalToEmail, tell: TellProposalSent): Promise<EmailProposalOutcome> {
  const pressed = await db.transaction((tx) => letThrough(tx, asked));
  if (!pressed.ok) return versionTold(db, asked, pressed);
  const { sent, handOver } = pressed;
  // Ids only: never the client's address, a word of the letter, its link or the press's key.
  log.info({ event: "proposal.email_kept", proposalId: asked.proposalId, linkId: sent.email.id, replay: sent.replay, handedOver: handOver !== null }, "proposal.email_kept");
  if (handOver === null) return { ok: true, sent };

  let answer = sent;
  await waitedFor(SEND_ANSWER_MS, besideTheRequest(async () => {
    try {
      const { moved, turnedAway } = await handOverLetter(db, log, asked, handOver);
      answer = await readBack(db, handOver, sent, turnedAway);
      // Recorded only if the row of its email says so: what was to be written with it may not have been.
      if (moved !== null && answer.email.email.state === "sent") await tell(db, moved, log);
    } catch (error) {
      // The link is kept, and the page says what is known of its letter.
      reportFailureAfterWrite(log, error, {
        event: "proposal.email_failed",
        message: "a proposal's letter was let through but what became of its email could not be recorded or read",
        fields: { proposalId: asked.proposalId, linkId: handOver.linkId },
        tags: { "proposal.event": "proposal.email_failed", "proposal.id": asked.proposalId },
      });
    }
  }));
  return { ok: true, sent: answer };
}

/** Everything a press is held to, with the proposal held throughout; and, once it passes, its link's row and nothing else. */
async function letThrough(tx: EmailTransaction, asked: ProposalToEmail): Promise<LetThrough | Refused> {
  const { press } = asked;
  const held = await holdProposal(tx, asked.proposalId);
  if (held === undefined) return { ok: false, status: 404, body: PROPOSAL_GONE };
  const letters = await lettersOf(tx, held);
  const { client, testVenue, facts, refusal } = await deskOf(tx, held, letters);

  const own = await letterOfPress(tx, held, press.clientKey);
  const seen = seenOf(letters);
  const status = ProposalStatusSchema.parse(held.status);
  if (own !== null) {
    // A test venue's letter goes to the venue's own address, so what the page showed is not on its row.
    if (own.version !== press.version || (own.said.to !== null && own.said.to !== press.to && !testVenue)) {
      return heldBack({ code: REPLY_KEY_REUSED_CODE, email: own.said }, "This press already sent another letter, so this one has not gone.");
    }
    if (!own.said.email.canSendAgain) return { ok: true, sent: { email: own.said, replay: true, status, seen }, handOver: null };
  }

  const mayHaveGone = own?.said.email.state === "unknown";
  const soNothing = soOwnLetter(mayHaveGone);
  if (refusal !== null || facts === null || client.email === null) {
    return { ok: false, status: 422, body: { code: "PROPOSAL_HAS_NO_VERSION", error: "There is nothing to send.", ...refusal, mayHaveGone } };
  }
  // Said first: it says most, and it may be why the rest has changed.
  const since = letters.find(({ said }) => said.id !== own?.said.id && said.email.state !== "not_sent" && !press.seen.includes(said.id));
  if (since !== undefined) return emailedSince(since.said, seen, mayHaveGone);
  if (press.version !== held.currentVersion) {
    return heldBack({ code: "PROPOSAL_VERSION_CHANGED", version: held.currentVersion }, `A newer version has been saved since you opened this${soNothing}`, mayHaveGone);
  }
  if (held.status !== (press.expectedStatus ?? asked.status)) {
    return heldBack({ code: "PROPOSAL_STATUS_CHANGED", status }, `${STANDS_AT[held.status] ?? "The proposal has changed"} since you opened this${soNothing}`, mayHaveGone);
  }
  if (press.to !== client.email) {
    return heldBack({ code: "CLIENT_ADDRESS_CHANGED", to: client.email }, `The client's address is ${client.email} now${soNothing}`, mayHaveGone);
  }

  const handOver = { proposalId: held.id, version: press.version, to: client.email, facts };
  const going = (letter: ProposalEmail, replay: boolean): SentProposalEmail => ({
    email: { ...letter, version: press.version, to: letter.to ?? press.to, email: { state: "going", sentAt: null, why: null, canSendAgain: false } },
    replay, status, seen: seen.includes(letter.id) ? seen : [letter.id, ...seen].slice(0, PROPOSAL_EMAILS_READ),
  });
  if (own !== null) {
    // Pressed again after it certainly did not go, it is written now: what happens from here is measured from this press.
    if (own.said.email.state === "not_sent") {
      await tx.update(proposalShareTokens).set({ createdAt: sql`clock_timestamp()` }).where(eq(proposalShareTokens.id, own.said.id));
    }
    return { ok: true, sent: going(own.said, true), handOver: { ...handOver, linkId: own.said.id } };
  }
  if (await tooManyLately(tx, held.venueId)) {
    return {
      ok: false, status: 429,
      body: { error: `Your venue has emailed ${String(PROPOSAL_EMAILS_AN_HOUR)} proposals in the last hour, so this one has not gone. Try again in a little while.`, code: "TOO_MANY_PROPOSAL_EMAILS" },
    };
  }
  // A letter that certainly did not go leaves no link behind once another goes.
  const cameToNothing = letters.filter(({ said, withdrawn }) => !withdrawn && said.email.state === "not_sent").map(({ said }) => said.id);
  if (cameToNothing.length > 0) {
    await tx.update(proposalShareTokens).set({ revokedAt: sql`now()` }).where(inArray(proposalShareTokens.id, cameToNothing));
  }
  const link = emailedLink({ proposalId: held.id, version: press.version, clientKey: press.clientKey });
  const [made] = await tx.insert(proposalShareTokens)
    // The moment it is written, under the proposal's lock: letters stand in the order they were let through.
    .values({ proposalId: held.id, tokenHash: hashShareToken(link), tokenPrefix: link.slice(0, 8), createdBy: asked.senderId, createdAt: sql`clock_timestamp()` })
    .returning({ id: proposalShareTokens.id });
  const [letter] = made === undefined ? [] : await lettersOf(tx, held, made.id);
  if (letter === undefined) throw new Error("proposal share token insert returned no row");
  return { ok: true, sent: going(letter.said, false), handOver: { ...handOver, linkId: letter.said.id } };
}

/** Where a proposal still open to be sent stands, as it is said of one that moved there. */
const STANDS_AT: Readonly<Record<string, string>> = {
  draft: "The proposal has been taken back to a draft",
  sent: "The proposal has been sent to the client",
  changes_requested: "Changes have been asked for",
};

type HeldBack = ProposalEmailHeldBack extends infer Each ? Each extends unknown ? Omit<Each, "error" | "mayHaveGone"> : never : never;

function heldBack(what: HeldBack, error: string, mayHaveGone = false): Refused {
  return { ok: false, status: 409, body: { ...what, error, mayHaveGone } as ProposalEmailHeldBack };
}

/** What a refusal says of one's own letter. `mayHaveGone`: an earlier press of it was handed over, and nobody can tell what became of it. */
const soOwnLetter = (mayHaveGone: boolean): string => mayHaveGone ? ". Nobody can tell whether your letter went before." : ", so your letter has not gone.";

function emailedSince({ id, version, sentBy, email, writtenAt }: ProposalEmail, seen: string[], mayHaveGone: boolean): Refused {
  const what = email.state === "sent" ? "sent" as const : "written" as const;
  const happened = what === "sent" ? "This proposal has been emailed to the client since you opened this"
    : "Another letter with this proposal has been written since you opened this, and nobody can tell yet whether it went";
  return heldBack(
    { code: "PROPOSAL_EMAILED_SINCE", since: { id, what, at: email.sentAt ?? writtenAt, byName: sentBy?.name ?? null, version }, seen },
    `${happened}${soOwnLetter(mayHaveGone)}`, mayHaveGone,
  );
}

/** A refusal for a colleague's letter let through at the same moment, once its email is begun and so its version is known;
 *  any other as it is. Nothing is held while it waits, or the letter would wait for this. */
async function versionTold(db: Database, { proposalId }: ProposalToEmail, refused: Refused): Promise<Refused> {
  const { body } = refused;
  if (body.code !== "PROPOSAL_EMAILED_SINCE" || body.since.version !== null) return refused;
  const { since, seen, mayHaveGone } = body;
  let told = refused;
  await besideTheRequest(async () => {
    const [proposal] = await db.select({ id: proposals.id, currentVersion: proposals.currentVersion }).from(proposals).where(eq(proposals.id, proposalId)).limit(1);
    for (let time = 0; proposal !== undefined && time < BEGUN_WAIT.times; time += 1) {
      const [letter] = await lettersOf(db, proposal, since.id);
      if (letter?.begun === true) {
        told = emailedSince(letter.said, seen, mayHaveGone);
        return;
      }
      await new Promise<void>((resolve) => { setTimeout(resolve, BEGUN_WAIT.everyMs); });
    }
  });
  return told;
}

/** The letter this press made on this proposal, for whichever version, by the hash of the link it would have made. */
async function letterOfPress(
  tx: EmailTransaction, held: ProposalRecord, clientKey: string,
): Promise<{ readonly version: number; readonly said: ProposalEmail } | null> {
  const versions = new Map(versionsOf(held).map((version) => [hashShareToken(emailedLink({ proposalId: held.id, version, clientKey })), version]));
  if (versions.size === 0) return null;
  const [link] = await tx.select({ id: proposalShareTokens.id, hash: proposalShareTokens.tokenHash }).from(proposalShareTokens)
    .where(inArray(proposalShareTokens.tokenHash, [...versions.keys()])).limit(1);
  const version = link === undefined ? undefined : versions.get(link.hash);
  const [letter] = link === undefined ? [] : await lettersOf(tx, held, link.id);
  return version === undefined || letter === undefined ? null : { version, said: { ...letter.said, version } };
}

/** Whether the venue has emailed as many proposals as an hour takes, decided one press at a time. */
async function tooManyLately(tx: EmailTransaction, venueId: string): Promise<boolean> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('proposal-emails-of:' || ${venueId}::text, 0))`);
  const [lately] = await tx.select({ emailed: count() }).from(proposalShareTokens)
    .innerJoin(proposals, eq(proposals.id, proposalShareTokens.proposalId))
    .where(and(eq(proposals.venueId, venueId), wentByEmail, sql`${proposalShareTokens.createdAt} > now() - interval '1 hour'`));
  return (lately?.emailed ?? 0) >= PROPOSAL_EMAILS_AN_HOUR;
}

// --- Handing it over --------------------------------------------------------

/** Whether a letter let through may still go: the proposal is there and open to be sent, its link stands, and the client's
 *  address is still the one it was let through for. The proposal is held until the transaction ends. */
async function stillToGo(tx: EmailTransaction, letter: ToHandOver): Promise<boolean> {
  const held = await holdProposal(tx, letter.proposalId);
  return held !== undefined && isOpenToSend(held.status) && await linkStands(tx, letter.linkId)
    && (await proposalClient(tx, held)).email === letter.to;
}

async function linkStands(tx: EmailTransaction, linkId: string): Promise<boolean> {
  const [link] = await tx.select({ revokedAt: proposalShareTokens.revokedAt }).from(proposalShareTokens).where(eq(proposalShareTokens.id, linkId)).limit(1);
  return link !== undefined && link.revokedAt === null;
}

interface HandedOver {
  /** What the send moved, where the letter is known to have gone. */
  readonly moved: ProposalWentOut | null;
  /** It was no longer to go when its turn came, so it was handed to nobody. */
  readonly turnedAway: boolean;
}

/** Hands a letter to the email service, unless it is no longer to go. */
async function handOverLetter(db: Database, log: FastifyBaseLogger, asked: ProposalToEmail, letter: ToHandOver): Promise<HandedOver> {
  const key = emailKey(letter.proposalId, letter.linkId, letter.version);
  // Said at once, by its email's own row, wherever the proposal and its link are still there. It names nobody: their address may have gone since.
  const neverWent = (why: string): Promise<void> => recordNotPrepared(db, { key, to: "", why },
    async (tx) => await holdProposal(tx, letter.proposalId) !== undefined && linkStands(tx, letter.linkId));
  const link = `${publicAddress() ?? ""}/proposal-share/${emailedLink({ ...letter, clientKey: asked.press.clientKey })}`;
  let mail: Awaited<ReturnType<typeof proposalEmail>>;
  try {
    mail = await proposalEmail({ ...letter.facts, link });
  } catch (error) {
    await neverWent("The letter could not be written");
    throw error;
  }
  const handed: { moved: ProposalWentOut | null; turnedAway: boolean } = { moved: null, turnedAway: false };
  await sendEmail({ to: letter.to, ...mail }, {
    db,
    idempotencyKey: key,
    logger: log,
    stillWanted: () => db.transaction((tx) => stillToGo(tx, letter)),
    once: {
      stillThere: async (tx) => {
        handed.turnedAway = !await stillToGo(tx, letter);
        return !handed.turnedAway;
      },
      whenSent: async (tx) => { handed.moved = (await settleEmailedProposal(tx, log, letter, "taken")).moved; },
    },
  });
  if (handed.turnedAway) await neverWent("No longer to be sent when its turn came");
  return handed;
}

/** The press's answer as things stand once its letter was handed over, or turned away. */
async function readBack(db: Database, letter: ToHandOver, sent: SentProposalEmail, turnedAway: boolean): Promise<SentProposalEmail> {
  const [proposal] = await db.select({ id: proposals.id, currentVersion: proposals.currentVersion, status: proposals.status })
    .from(proposals).where(eq(proposals.id, letter.proposalId)).limit(1);
  const [own] = proposal === undefined ? [] : await lettersOf(db, proposal, letter.linkId);
  if (proposal === undefined || own === undefined) return sent;
  // With no row left of its email, the proposal or its client went meanwhile, and the record with them.
  const email = own.begun ? own.said.email : { state: turnedAway ? "not_sent" as const : "unknown" as const, sentAt: null, why: null, canSendAgain: false };
  return {
    email: { ...own.said, version: letter.version, email },
    replay: sent.replay,
    status: ProposalStatusSchema.parse(proposal.status),
    seen: seenOf(await lettersOf(db, proposal)),
  };
}

// --- When it is known to have gone ------------------------------------------

/** How a letter is known to have gone. */
type Proof = "taken" | "opened";
/** What an email's row says when it has been settled, and where nobody can tell. */
const SETTLED: ReadonlySet<string> = new Set(["sent", "complained", "bounced"]);
const UNTOLD: ReadonlySet<string> = new Set(["pending", "queued"]);

interface Settled {
  /** As it stands now; undefined once it was deleted. */
  readonly proposal: ProposalRecord | undefined;
  /** Whether the letter is known to have gone. */
  readonly went: boolean;
  /** What the send moved, to be told once this is committed. */
  readonly moved: ProposalWentOut | null;
}

/** The person behind the enquiry that a proposal answers, held before the proposal. Writing the first reply and the event
 *  on their enquiry makes PostgreSQL hold them all the same, after it; an erasure holds them first. */
async function holdTheirPerson(tx: EmailTransaction, proposalId: string): Promise<void> {
  const [proposal] = await tx.select().from(proposals).where(eq(proposals.id, proposalId)).limit(1);
  const enquiryId = proposal === undefined ? null : await enquiryAnsweredByProposal(tx, proposal);
  if (enquiryId === null) return;
  await tx.select({ id: contacts.id }).from(contacts)
    .where(inArray(contacts.id, tx.select({ id: enquiries.contactId }).from(enquiries).where(eq(enquiries.id, enquiryId)))).for("key share");
}

/**
 * The letter has gone. Its email's row says so, and the proposal is sent as a
 * send by link sends it (recordProposalSend), for the version the letter
 * speaks of. Run in the transaction that records the email, or in one of its
 * own when the client opens the link first: whichever holds the proposal first
 * does it, and the other finds it done.
 *
 * A proposal withdrawn or answered in the meantime stays as it is, and so does
 * one a newer version was sent of; the letter is the reply it is all the same.
 * Nothing is recorded of one deleted, or whose link was withdrawn.
 */
export async function settleEmailedProposal(
  tx: EmailTransaction, log: FastifyBaseLogger, letter: Pick<ToHandOver, "proposalId" | "linkId" | "version">, proof: Proof,
): Promise<Settled> {
  await holdTheirPerson(tx, letter.proposalId);
  const held = await holdProposal(tx, letter.proposalId);
  const row = eq(emailSends.idempotencyKey, emailKey(letter.proposalId, letter.linkId, letter.version));
  const [email] = await tx.select({ status: emailSends.status, lastTouched: emailSends.updatedAt }).from(emailSends).where(row).limit(1).for("update");
  if (email === undefined || SETTLED.has(email.status)) return { proposal: held, went: true, moved: null };
  if (proof === "opened" && !UNTOLD.has(email.status)) return { proposal: held, went: false, moved: null };
  // Opened, it had gone by the last time anybody worked on it, however long ago that was.
  const wentAt = proof === "opened" ? email.lastTouched : "now";
  await tx.update(emailSends)
    .set({ status: "sent", lastError: null, sentAt: wentAt === "now" ? sql`now()` : wentAt, updatedAt: sql`now()` })
    .where(row);

  const [link] = await tx.select({
    createdAt: proposalShareTokens.createdAt, revokedAt: proposalShareTokens.revokedAt,
    id: users.id, email: users.email, role: users.role, venueId: users.venueId,
  }).from(proposalShareTokens)
    .leftJoin(users, eq(users.id, proposalShareTokens.createdBy))
    .where(eq(proposalShareTokens.id, letter.linkId)).limit(1);
  if (held === undefined || link === undefined || link.revokedAt !== null) return { proposal: held, went: true, moved: null };
  const by: Sender | null = link.id === null || link.email === null || link.role === null ? null
    : { id: link.id, email: link.email, role: link.role, venueId: link.venueId };

  if (!isOpenToSend(held.status) || (sentVersionOf(held) ?? 0) > letter.version) {
    await stampSendAsFirstReply(tx, held, by, wentAt);
    return { proposal: held, went: true, moved: null };
  }
  const [asked] = held.status !== "changes_requested" ? [] : await tx.select({ id: proposalStatusHistory.id }).from(proposalStatusHistory)
    .where(and(
      eq(proposalStatusHistory.proposalId, held.id),
      eq(proposalStatusHistory.toStatus, "changes_requested"),
      sql`${proposalStatusHistory.createdAt} > ${link.createdAt.toISOString()}::timestamptz`,
    )).limit(1);
  const proposal = await recordProposalSend(tx, held, {
    version: letter.version, by, note: "Emailed to the client", now: sql`now()`,
    letter: {
      wentAt,
      changesAskedSince: asked !== undefined,
      eventFailed: (error) => {
        // The letter has gone and is recorded; its event is made by the next thing done to the proposal, or by the night's join.
        reportFailureAfterWrite(log, error, {
          event: "proposal.email_event_failed",
          message: "a proposal was emailed but could not be given its event",
          fields: { proposalId: held.id, linkId: letter.linkId },
          tags: { "proposal.event": "proposal.email_event_failed", "proposal.id": held.id },
        });
      },
    },
  });
  const moved = proposal.status === held.status ? null : { proposal, fromStatus: held.status, version: letter.version, by };
  return { proposal, went: true, moved };
}

/**
 * The proposal behind an emailed link that is being opened, or null where the
 * link opens nothing. Nobody has the link but its letter's reader, so where
 * nobody could tell whether the letter went, this can: it is recorded as sent
 * here, before the page is read. One whose letter certainly did not go is a
 * link to a draft. For a letter already settled this is one read, of the
 * email's row and the proposal together, so that neither is older than the other.
 */
export async function openEmailedLink(
  db: Database, log: FastifyBaseLogger, linkId: string, proposal: ProposalRecord, tell: TellProposalSent,
): Promise<ProposalRecord | null> {
  const keys = versionsOf(proposal).map((version) => emailKey(proposal.id, linkId, version));
  const [read] = keys.length === 0 ? [] : await db.select({ proposal: getTableColumns(proposals), key: emailSends.idempotencyKey, status: emailSends.status })
    .from(proposals)
    .leftJoin(emailSends, inArray(emailSends.idempotencyKey, keys))
    .where(eq(proposals.id, proposal.id)).limit(1);
  const { key, status } = read ?? { key: null, status: null };
  if (read === undefined || key === null || status === null || SETTLED.has(status)) return read?.proposal ?? proposal;
  if (!UNTOLD.has(status)) return null;

  const opened: { by?: Settled } = {};
  await besideTheRequest(async () => {
    const settled = await db.transaction((tx) => settleEmailedProposal(tx, log, { proposalId: proposal.id, linkId, version: versionInKey(key) }, "opened"));
    opened.by = settled;
    if (settled.moved !== null) await tell(db, settled.moved, log);
  });
  // Not settled within the request's own time for waiting: the page is asked to come back, never told that it is not there.
  if (opened.by === undefined) throw new ConnectionWaitRefusal("DB_POOL_FULL", 0);
  return opened.by.went ? opened.by.proposal ?? null : null;
}
