import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  REPLY_KEY_REUSED_CODE,
  SUPPLIER_PASS_EMAILS_AN_HOUR,
  SUPPLIER_PASS_EMAILS_OF_ONE_AN_HOUR,
  earlierPageOf,
  lastPageOf,
  supplierPassFacts,
  supplierPassLinkExpiry,
  type SendNewSupplierPass,
  type SendSupplierPass,
  type SentSupplierPass,
  type SupplierPassEarlierPage,
  type SupplierPassEmailRefused,
  type SupplierPassHeldBack,
  type SupplierPassLetterFacts,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import {
  events, supplierCoordinationPackItems, supplierCoordinationPacks, supplierCoordinationShareTokens, suppliers, users, venues,
} from "../db/schema.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { sendEmail, type EmailTransaction } from "./email.js";
import { recordNotPrepared, waitedFor } from "./email-standing.js";
import { hashShareToken, publicAddress } from "./proposal-link.js";
import { supplierPassEmail } from "./supplier-pass-email.js";
import { eventEnded, readPassEmailing, readPassEmails, wentByEmail, type PassEmail } from "./supplier-pass-emailed.js";
import { lineOf, readEventLines } from "./supplier-pass-lines.js";
import { PASS_MISMATCH, emailedPassLink, holdPass, isWithdrawn, linkForPass, passToSupersede } from "./supplier-pass-links.js";
import { addressOnFile, insertPass, passExpiry, passTitle, preparePass, type PassRefusal, type SupplierPackRow } from "./supplier-pass-make.js";
import { latestEventHandoff, readEventMoments, readUserContact, samePassHolder } from "./supplier-passes.js";

// ---------------------------------------------------------------------------
// A supplier's pass sent to them by email, in one press: "Send pass".
//
// A press makes the pass, or takes one that was made before, gives it a link
// that only its letter carries, and hands the letter to the email service. The
// link is worked out from the press's own key (supplier-pass-links.ts), so a
// press repeated after a lost answer finds its pass again by the link's hash,
// and makes and sends nothing twice. The key is kept nowhere. What became of
// the letter is its email's own row, which supplier-pass-emailed.ts reads.
//
// The pass and its link stand once a press is let through, and any link before
// it is closed then: the letter says so, and may be read from that moment on.
//
// Two people are never both allowed to send unknowing. A press says what its
// page showed, and what changed since is answered, with nothing made and
// nothing sent, until they press again having been told.
//
// Locks, in this order: the event and its passes (for a new one), the pass, the pass
// it takes the place of, the venue's hourly count; then, once let through, the
// links. The letter's own row comes after the pass.
// ---------------------------------------------------------------------------

/** How long an answer waits for its letter to go, before it says that it is on its way. */
const SEND_ANSWER_MS = 12_000;

export const PASS_GONE = { error: "Supplier pack not found", code: "NOT_FOUND" } as const;

type Refused = {
  readonly ok: false;
} & (
  | Pick<PassRefusal, "status" | "body">
  | { readonly status: 409; readonly body: SupplierPassHeldBack }
  | { readonly status: 422; readonly body: SupplierPassEmailRefused }
  | { readonly status: 429; readonly body: { readonly error: string; readonly code: "TOO_MANY_PASS_EMAILS" } }
);
export type EmailPassOutcome = { readonly ok: true; readonly sent: SentSupplierPass } | Refused;

interface OfPress {
  readonly packId: string;
  readonly linkId: string;
  readonly replay: boolean;
  /** False where there is only its answer to give. */
  readonly handOver: boolean;
}

/** A press let through, or found again, with all that its answer and its letter need: nothing is read once it is written. */
interface LetThrough extends OfPress {
  readonly ok: true;
  readonly said: PassEmail["said"];
  readonly facts: SupplierPassLetterFacts;
}

interface Letter { readonly packId: string; readonly linkId: string; readonly to: string; readonly link: string }

const linksOf = supplierCoordinationShareTokens;

// --- What is refused, in words ------------------------------------------------

type Held = SupplierPassHeldBack extends infer Each ? Each extends unknown ? Omit<Each, "error" | "mayHaveGone"> : never : never;

function heldBack(what: Held, error: string, mayHaveGone = false): Refused {
  return { ok: false, status: 409, body: { ...what, error, mayHaveGone } as SupplierPassHeldBack };
}

/** `mayHaveGone`: an earlier press of this same letter was handed over, and nobody can tell what became of it. */
const soYours = (mayHaveGone: boolean): string => mayHaveGone ? ". Nobody can tell whether your email went before." : ", so yours has not gone.";

const withdrawn = (mayHaveGone: boolean): Refused =>
  heldBack({ code: "PASS_WITHDRAWN" }, `This pass was withdrawn${soYours(mayHaveGone)}`, mayHaveGone);

function tooMany(error: string): Refused {
  return { ok: false, status: 429, body: { error, code: "TOO_MANY_PASS_EMAILS" } };
}

/** The address on the pass is another than its page showed, or was taken off: whoever pressed has not seen that. */
function addressChanged(to: string | null): Refused {
  return heldBack({ code: "PASS_ADDRESS_CHANGED", to },
    `${to === null ? "The address was taken off this pass" : `The address on this pass was changed to ${to}`} since you opened this${soYours(false)}`);
}

/** The email of a pass's newest link, among its emails: a link that was copied since has closed them all. */
const openEmail = (emails: readonly PassEmail[]): PassEmail["said"] | null => emails.find((email) => !email.closed)?.said ?? null;

/** Whether an email of a pass went, or may have gone, that a page did not know of. */
const wentUnseen = (email: PassEmail["said"] | null, seen: readonly (string | null)[]): boolean =>
  email !== null && !seen.includes(email.id) && email.email.state !== "not_sent";

/** What stands for the same supplier that this press's page did not know of. */
async function madeSince(tx: EmailTransaction, pack: SupplierPackRow, mayHaveGone: boolean): Promise<Refused> {
  const email = openEmail(await readPassEmails(tx, { packIds: [pack.id] }));
  const [maker] = pack.createdBy === null ? [] : await tx.select({ name: userDisplayName }).from(users).where(eq(users.id, pack.createdBy)).limit(1);
  const went = email === null || email.email.state === "not_sent" ? null : email;
  const byName = went === null ? maker?.name ?? null : went.sentByName;
  const what = went === null ? "made" as const : went.email.state === "sent" ? "sent" as const : "written" as const;
  const did = {
    sent: `emailed ${pack.title} their pass`,
    written: `pressed Send on a pass for ${pack.title}`,
    made: `made a pass for ${pack.title}`,
  }[what];
  return heldBack({
    code: "PASS_MADE_SINCE",
    since: { packId: pack.id, what, at: went === null ? pack.createdAt.toISOString() : went.email.sentAt ?? went.writtenAt, byName },
  }, `${byName ?? "A colleague"} ${did} since you opened this${soYours(mayHaveGone)}`, mayHaveGone);
}

// --- A press that was made before ----------------------------------------------

interface OwnLink { readonly packId: string; readonly linkId: string }

/** What this press made before, by the hash of the link it would make. */
async function ownLink(tx: EmailTransaction, link: string): Promise<OwnLink | null> {
  const [own] = await tx.select({ packId: linksOf.packId, linkId: linksOf.id }).from(linksOf).where(eq(linksOf.tokenHash, hashShareToken(link))).limit(1);
  return own ?? null;
}

async function pressedAgain(tx: EmailTransaction, own: OwnLink, press: { readonly to: string }): Promise<LetThrough | Refused> {
  const pack = await holdPass(tx, own.packId);
  const [email] = await readPassEmails(tx, { linkId: own.linkId });
  if (pack === undefined || email === undefined) return { ok: false, status: 404, body: PASS_GONE };
  const { said, closed } = email;
  // The pass keeps the address its newest letter went to, in a test venue too, whose email's row names the venue's own.
  if (!closed && pack.contactEmail !== null && pack.contactEmail !== press.to) {
    return heldBack({ code: REPLY_KEY_REUSED_CODE, emailed: said }, "This press already sent another email, so this one has not gone.");
  }
  const answer = { ...own, replay: true, handOver: false } as const;
  if (said.email.state === "sent" || said.email.state === "going") return letThrough(tx, answer);
  const mayHaveGone = said.email.state === "unknown";
  if (isWithdrawn(pack)) return withdrawn(mayHaveGone);
  if (closed) return madeSince(tx, pack, mayHaveGone);
  if (!said.email.canSendAgain) return letThrough(tx, answer);
  const { refusal } = await readPassEmailing(tx, { id: pack.eventId, venueId: pack.venueId });
  if (refusal !== null) return { ok: false, status: 422, body: { ...refusal, mayHaveGone } };
  // It certainly did not go: what happens from here is measured from this press.
  if (!mayHaveGone) await tx.update(linksOf).set({ createdAt: sql`clock_timestamp()` }).where(eq(linksOf.id, own.linkId));
  return letThrough(tx, { ...answer, handOver: true });
}

async function letThrough(tx: EmailTransaction, press: OfPress): Promise<LetThrough | Refused> {
  const facts = await letterFacts(tx, press);
  const [written] = await readPassEmails(tx, { linkId: press.linkId });
  return facts === null || written === undefined ? { ok: false, status: 404, body: PASS_GONE } : { ok: true, ...press, said: written.said, facts };
}

// --- How many go in an hour -----------------------------------------------------

const inTheLastHour = sql`${linksOf.createdAt} > now() - interval '1 hour'`;

/** How many of these were emailed in the last hour, one that certainly did not go left out: a refused address is mended here. */
async function emailedLately(tx: EmailTransaction, which: SQL): Promise<number> {
  const lately = await tx.select({ id: linksOf.id, packId: linksOf.packId }).from(linksOf)
    .innerJoin(supplierCoordinationPacks, eq(supplierCoordinationPacks.id, linksOf.packId))
    .where(and(which, wentByEmail, inTheLastHour));
  const ids = new Set(lately.map(({ id }) => id));
  const emails = await readPassEmails(tx, { packIds: [...new Set(lately.map(({ packId }) => packId))] });
  return emails.filter(({ said }) => ids.has(said.id) && said.email.state !== "not_sent").length;
}

/** Whether as many have gone as an hour takes, decided one press at a time. */
async function tooManyLately(tx: EmailTransaction, { venueId, packId }: { readonly venueId: string; readonly packId: string | null }): Promise<Refused | null> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('supplier-pass-emails-of:' || ${venueId}::text, 0))`);
  if (packId !== null) {
    if (await emailedLately(tx, eq(linksOf.packId, packId)) >= SUPPLIER_PASS_EMAILS_OF_ONE_AN_HOUR) {
      return tooMany(`This pass was emailed ${String(SUPPLIER_PASS_EMAILS_OF_ONE_AN_HOUR)} times in the last hour, so this one has not gone. Try again in a little while.`);
    }
  }
  return await emailedLately(tx, eq(supplierCoordinationPacks.venueId, venueId)) < SUPPLIER_PASS_EMAILS_AN_HOUR ? null
    : tooMany(`Your venue has emailed ${String(SUPPLIER_PASS_EMAILS_AN_HOUR)} passes in the last hour, so this one has not gone. Try again in a little while.`);
}

// --- One press -------------------------------------------------------------------

export interface NewPassToEmail {
  readonly event: { readonly id: string; readonly venueId: string };
  readonly senderId: string;
  readonly mayIssue: (venueId: string) => boolean;
  readonly press: SendNewSupplierPass;
}

/** Makes a pass and emails it. */
export async function sendNewSupplierPass(db: Database, log: FastifyBaseLogger, { event, senderId, mayIssue, press }: NewPassToEmail): Promise<EmailPassOutcome> {
  const link = emailedPassLink({ of: "event", id: event.id, clientKey: press.clientKey });
  const pressed = await makeAndLetThrough(db, { event, senderId, mayIssue, press }, link);
  return pressed.ok ? handOver(db, log, pressed, { to: press.to, link }) : pressed;
}

async function makeAndLetThrough(db: Database, { event, senderId, mayIssue, press }: NewPassToEmail, link: string): Promise<LetThrough | Refused> {
  const again = async (tx: EmailTransaction): Promise<LetThrough | Refused | null> => {
    const own = await ownLink(tx, link);
    return own === null ? null : pressedAgain(tx, own, press);
  };
  // First of all: what this press did before is told whatever has changed since.
  const before = await db.transaction(again);
  if (before !== null) return before;

  const { refusal } = await readPassEmailing(db, event);
  if (refusal !== null) return { ok: false, status: 422, body: { ...refusal, mayHaveGone: false } };

  const now = new Date();
  const prepared = await preparePass(db, { pass: press.pass, mayIssue, now });
  if (!prepared.ok) return prepared;
  const { pass } = prepared;
  if (pass.source.eventId !== event.id || pass.source.venueId !== event.venueId) {
    return { ok: false, status: 422, body: { error: "That plan is not this event's, so no pass was made from it.", code: "PASS_OF_ANOTHER_EVENT" } };
  }
  const newest = await latestEventHandoff(db, event.id, event.venueId);
  if (newest !== null && newest.id !== pass.source.handoffPackId) {
    return heldBack({ code: "PLAN_COMPILED_SINCE", compiledAt: newest.compiledAt.toISOString() }, `The plan was compiled again since you opened this${soYours(false)}`);
  }
  const onFile = addressOnFile(pass.supplier);
  if (onFile !== null && onFile !== press.to) {
    return heldBack({ code: "SUPPLIER_ADDRESS_CHANGED", to: onFile }, `The address on file for ${pass.supplier?.name ?? "this supplier"} is ${onFile} now${soYours(false)}`);
  }
  const holder = { id: null, venueId: event.venueId, eventId: event.id, supplierId: pass.supplierId, title: passTitle(pass) };
  const superseded = await passToSupersede(db, holder, press.supersedesPackId);
  if (superseded === "mismatch") return PASS_MISMATCH;

  return db.transaction(async (tx): Promise<LetThrough | Refused> => {
    // Two presses at one event at the same moment are taken one after the other.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('supplier-passes-of:' || ${event.id}::text, 0))`);
    // The event before any pass of it, as an erasure takes them: the new pass will name it.
    const [stands] = await tx.select({ id: events.id }).from(events).where(and(eq(events.id, event.id), isNull(events.deletedAt))).for("key share");
    if (stands === undefined) return { ok: false, status: 404, body: { error: "Event not found", code: "NOT_FOUND" } };
    const meanwhile = await again(tx);
    if (meanwhile !== null) return meanwhile;

    const standing = await tx.select().from(supplierCoordinationPacks)
      .where(and(eq(supplierCoordinationPacks.eventId, event.id), eq(supplierCoordinationPacks.venueId, event.venueId), isNull(supplierCoordinationPacks.revokedAt)))
      .orderBy(desc(supplierCoordinationPacks.createdAt));
    const theirs = standing.filter((pack) => samePassHolder(pack, holder));
    const unknown = theirs.find((pack) => !press.seen.includes(pack.id));
    if (unknown !== undefined) return madeSince(tx, unknown, false);
    // One the sheet knew of may have been emailed since, and its supplier has it.
    const emails = await readPassEmails(tx, { packIds: theirs.map(({ id }) => id) });
    const sentSince = theirs.find(({ id }) => wentUnseen(openEmail(emails.filter(({ packId }) => packId === id)), press.seenEmails));
    if (sentSince !== undefined) return madeSince(tx, sentSince, false);

    if (superseded !== null) await holdPass(tx, superseded.id);
    const refused = await tooManyLately(tx, { venueId: event.venueId, packId: null });
    if (refused !== null) return refused;

    const pack = await insertPass(tx, { ...pass, input: { ...pass.input, contactEmail: press.to } }, senderId);
    const made = await linkForPass(tx, { packId: pack.id, token: link, createdBy: senderId, expiresAt: pass.expiresAt, superseded, now });
    if (made === null) throw new Error("a pass made in this transaction was found withdrawn");
    return letThrough(tx, { packId: pack.id, linkId: made.shareToken.id, replay: false, handOver: true });
  });
}

export interface PassToEmail { readonly packId: string; readonly senderId: string; readonly press: SendSupplierPass }

/** Emails a pass that was made before: one that was never sent, one whose email did not go, or one that goes again. */
export async function sendSupplierPass(db: Database, log: FastifyBaseLogger, asked: PassToEmail): Promise<EmailPassOutcome> {
  const { packId, senderId, press } = asked;
  const link = emailedPassLink({ of: "pass", id: packId, clientKey: press.clientKey });
  const pressed = await db.transaction(async (tx): Promise<LetThrough | Refused> => {
    const pack = await holdPass(tx, packId);
    if (pack === undefined) return { ok: false, status: 404, body: PASS_GONE };
    const own = await ownLink(tx, link);
    if (own !== null) return pressedAgain(tx, own, press);
    if (isWithdrawn(pack)) return withdrawn(false);
    if (wentUnseen(openEmail(await readPassEmails(tx, { packIds: [packId] })), [press.seenEmail])) return madeSince(tx, pack, false);
    if (pack.contactEmail !== press.seenAddress && pack.contactEmail !== press.to) return addressChanged(pack.contactEmail);
    const { refusal } = await readPassEmailing(tx, { id: pack.eventId, venueId: pack.venueId });
    if (refusal !== null) return { ok: false, status: 422, body: { ...refusal, mayHaveGone: false } };

    const now = new Date();
    const lastAt = pack.eventId === null ? null : (await readEventMoments(tx, pack.eventId, pack.venueId)).lastAt;
    // A day chosen for a pass that has had no link yet stands, unless the Diary has moved its event past it.
    const chosenStands = pack.issuedAt === null && (lastAt === null || pack.expiresAt === null || pack.expiresAt.getTime() >= lastAt.getTime());
    const expiry = passExpiry(supplierPassLinkExpiry({ requested: null, own: pack.expiresAt, firstLink: chosenStands, eventLastMoment: lastAt, now }), lastAt, now);
    if (!expiry.ok) {
      return { ...expiry, body: { ...expiry.body, error: "The day this pass stops working has passed, and the event has no later one in the Diary. Make a fresh pass to choose a new day." } };
    }

    const superseded = await passToSupersede(tx, pack, press.supersedesPackId);
    if (superseded === "mismatch") return PASS_MISMATCH;
    if (superseded !== null) await holdPass(tx, superseded.id);
    const refused = await tooManyLately(tx, { venueId: pack.venueId, packId });
    if (refused !== null) return refused;

    if (pack.contactEmail !== press.to) {
      await tx.update(supplierCoordinationPacks).set({ contactEmail: press.to }).where(eq(supplierCoordinationPacks.id, packId));
    }
    const made = await linkForPass(tx, { packId, token: link, createdBy: senderId, expiresAt: expiry.expiresAt, superseded, now });
    return made === null ? withdrawn(false) : letThrough(tx, { packId, linkId: made.shareToken.id, replay: false, handOver: true });
  });
  return pressed.ok ? handOver(db, log, pressed, { to: press.to, link }) : pressed;
}

// --- The letter --------------------------------------------------------------------

/** What this supplier may have had of the event before this link: a page of this pass, or of any pass of theirs, that no
 *  longer opens. One in between may never have reached them, so it is not only the last that is looked at. */
async function earlierPage(tx: EmailTransaction, pack: SupplierPackRow, linkId: string): Promise<SupplierPassEarlierPage | null> {
  const passes = pack.eventId === null ? [pack] : (await tx.select().from(supplierCoordinationPacks)
    .where(and(eq(supplierCoordinationPacks.eventId, pack.eventId), eq(supplierCoordinationPacks.venueId, pack.venueId))))
    .filter((other) => samePassHolder(other, pack));
  const packIds = passes.map(({ id }) => id);
  const earlier = await tx.select({ id: linksOf.id }).from(linksOf)
    .where(and(inArray(linksOf.packId, packIds), ne(linksOf.id, linkId), sql`(${linksOf.revokedAt} IS NOT NULL OR ${linksOf.expiresAt} <= now())`))
    .orderBy(desc(linksOf.createdAt));
  const emails = new Map((await readPassEmails(tx, { packIds })).map((email) => [email.said.id, email.said.email]));
  return lastPageOf(earlier.map(({ id }) => earlierPageOf({ emailed: emails.get(id) ?? null, handedOut: true })));
}

/** What the letter of a pass says: the pass as it is stored, and the day, the rooms and the arrival as they stand now, as
 *  the supplier's page reads them. Null once the pass has gone. */
async function letterFacts(tx: EmailTransaction, { packId, linkId }: { readonly packId: string; readonly linkId: string }): Promise<SupplierPassLetterFacts | null> {
  const [found] = await tx.select({
    pack: supplierCoordinationPacks, supplierContact: suppliers.contactName,
    venueName: venues.name, address: venues.address, timeZone: venues.timezone, until: linksOf.expiresAt,
  }).from(supplierCoordinationPacks)
    .innerJoin(venues, eq(venues.id, supplierCoordinationPacks.venueId))
    .innerJoin(linksOf, and(eq(linksOf.packId, supplierCoordinationPacks.id), eq(linksOf.id, linkId)))
    .leftJoin(suppliers, eq(suppliers.id, supplierCoordinationPacks.supplierId))
    .where(eq(supplierCoordinationPacks.id, packId)).limit(1);
  if (found === undefined) return null;
  const { pack } = found;
  const items = await tx.select({ title: supplierCoordinationPackItems.title, window: supplierCoordinationPackItems.arrivalWindow, sourceRef: supplierCoordinationPackItems.sourceRef })
    .from(supplierCoordinationPackItems).where(eq(supplierCoordinationPackItems.packId, packId)).orderBy(asc(supplierCoordinationPackItems.sortOrder));
  const moments = pack.eventId === null ? null : await readEventMoments(tx, pack.eventId, pack.venueId);
  const now = pack.eventId === null || !items.some(({ sourceRef }) => lineOf(sourceRef)?.kind === "arrival") ? null
    : await readEventLines(tx, { eventId: pack.eventId, venueId: pack.venueId, eventStartsAt: moments?.firstAt ?? null });
  const arrivals = items.flatMap(({ title, window, sourceRef }) => {
    const line = lineOf(sourceRef);
    // The Day Board's own time as it is now: a pass that was made earlier may carry an older one.
    const said = line?.kind !== "arrival" || now === null ? window : now.arrivals.find((arrival) => arrival.id === line.arrivalId)?.line.arrivalWindow ?? null;
    return said === null ? [] : [{ title, window: said }];
  });
  const address = found.address.trim();
  return {
    ...supplierPassFacts({
      venueName: found.venueName,
      timeZone: found.timeZone,
      eventStartsAt: moments?.firstAt?.toISOString() ?? null,
      rooms: moments?.rooms ?? [],
      arrivals,
      address: address === "" ? null : address,
      contact: await readUserContact(tx, pack.createdBy),
      expiresAt: found.until?.toISOString() ?? null,
    }),
    addressedTo: pack.contactName ?? found.supplierContact ?? pack.title,
    earlier: await earlierPage(tx, pack, linkId),
    timeZone: found.timeZone,
  };
}

// --- Handing it over -----------------------------------------------------------------

/** Whether a letter let through may still go: its pass stands, the link opens, the address is the one it was let through
 *  for, and the event goes ahead. The pass is held until the transaction ends. */
async function stillToGo(tx: EmailTransaction, letter: Letter): Promise<boolean> {
  const pack = await holdPass(tx, letter.packId);
  if (pack === undefined || isWithdrawn(pack) || pack.contactEmail !== letter.to || await eventEnded(tx, { id: pack.eventId, venueId: pack.venueId }) !== null) return false;
  return linkStands(tx, letter.linkId);
}

async function linkStands(tx: EmailTransaction, linkId: string): Promise<boolean> {
  const [link] = await tx.select({ opens: sql<boolean>`${linksOf.revokedAt} IS NULL AND coalesce(${linksOf.expiresAt} > now(), true)` })
    .from(linksOf).where(eq(linksOf.id, linkId)).limit(1);
  return link?.opens === true;
}

/** Hands a letter to the email service, unless it is no longer to go. */
async function sendLetter(db: Database, log: FastifyBaseLogger, letter: Letter, facts: SupplierPassLetterFacts): Promise<void> {
  const key = `supplier-pass-emailed:${letter.packId}:${letter.linkId}`;
  // Said at once by its email's own row, wherever the pass and its link are still there. It names nobody: the address may have gone since.
  const neverWent = (why: string): Promise<void> => recordNotPrepared(db, { key, to: "", why },
    async (tx) => await holdPass(tx, letter.packId) !== undefined && linkStands(tx, letter.linkId));
  let mail: Awaited<ReturnType<typeof supplierPassEmail>>;
  try {
    mail = await supplierPassEmail({ ...facts, link: `${publicAddress() ?? ""}/supplier-share/${letter.link}` });
  } catch (error) {
    await neverWent("The letter could not be written");
    throw error;
  }
  const turn = { cameTooLate: false };
  await sendEmail({ to: letter.to, ...mail }, {
    db,
    idempotencyKey: key,
    logger: log,
    stillWanted: () => db.transaction((tx) => stillToGo(tx, letter)),
    once: {
      stillThere: async (tx) => {
        turn.cameTooLate = !await stillToGo(tx, letter);
        return !turn.cameTooLate;
      },
      // What was sent, to whom and when stands on the email's own row; the pass is taken before it, as everywhere.
      whenSent: async (tx) => { await holdPass(tx, letter.packId); },
      oneAddress: true,
    },
  });
  if (turn.cameTooLate) await neverWent("No longer to be sent when its turn came");
}

/** Hands the letter over and answers the press: with what became of it if that is known within a little while, and
 *  otherwise that it is on its way. */
async function handOver(db: Database, log: FastifyBaseLogger, press: LetThrough, { to, link }: Pick<Letter, "to" | "link">): Promise<EmailPassOutcome> {
  const { packId, linkId, replay, facts } = press;
  // Ids only: never the address, a word of the letter, its link or the press's key.
  log.info({ event: "supplier_pass.email_kept", packId, linkId, replay, handedOver: press.handOver }, "supplier_pass.email_kept");
  const { addressedTo: _addressedTo, earlier, timeZone: _timeZone, ...said } = facts;
  const answer = (emailed: PassEmail["said"]): EmailPassOutcome => ({ ok: true, sent: { packId, emailed, said, replay, closedEarlier: earlier !== null } });
  if (!press.handOver) return answer(press.said);

  // An address its email's row does not have yet is the one it was let through for.
  let emailed: PassEmail["said"] = { ...press.said, to: press.said.to ?? to, email: { state: "going", sentAt: null, why: null, canSendAgain: false } };
  await waitedFor(SEND_ANSWER_MS, besideTheRequest(async () => {
    try {
      await sendLetter(db, log, { packId, linkId, to, link }, facts);
      const [now] = await readPassEmails(db, { linkId });
      if (now !== undefined) emailed = now.said;
    } catch (error) {
      // The pass and its link stand, and the board says what is known of the letter.
      reportFailureAfterWrite(log, error, {
        event: "supplier_pass.email_failed",
        message: "a supplier's pass was let through but what became of its email could not be recorded or read",
        fields: { packId, linkId },
        tags: { "supplier_pass.event": "supplier_pass.email_failed", "supplier_pass.id": packId },
      });
    }
  }));
  return answer(emailed);
}
