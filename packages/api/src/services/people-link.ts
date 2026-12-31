import { and, eq, isNull, sql } from "drizzle-orm";
import { isUsablePhone, normaliseEmail, normalisePhone, type ContactPointInput } from "@omnitwin/types";
import { accountMemberships, clientAccounts, contactPoints, contacts, enquiries } from "../db/schema.js";
import { cutToCharacters } from "../lib/cut-text.js";
import { insertOrganisation, type OrganisationRow } from "./people-organisations.js";
import {
  adoptLegacyMirror,
  insertPerson,
  liveAccount,
  liveContact,
  lockPerson,
  refreshContactMirror,
  type PeopleTx,
} from "./people-records.js";

// ---------------------------------------------------------------------------
// An enquiry and its person (T-665).
//
// An enquiry belongs to the venue's one live person who holds its email,
// however it was typed. Nobody holding it makes a new person from the
// enquiry. Two people holding it (a couple, the wedding norm) is a choice
// nobody may make for them: a public enquiry links neither and makes no
// third, while a colleague working the enquiry ("Create opportunity", Task
// 10) gets a new person rather than one of the two chosen at random.
//
// A caller may give only a phone number (T-1024). Their enquiry holds no
// email, so it is found by the number instead, under the same rules: the one
// live person who holds it, a new person when nobody does, and neither of two
// who share it (an office line, a household's landline). An enquiry with an
// email is only ever found by the email, whatever number stands beside it.
//
// Every writer that finds or makes a person by email takes the advisory lock
// for the venue and the normalised email first, then looks, so two enquiries
// from one new email make one person; one that finds or makes them by a phone
// number alone takes the number's lock instead, never both in one
// transaction. It is the first lock on the People Book
// in the transaction: then the one person found, FOR UPDATE, then the
// enquiry that points at them.
//
// The public enquiry route inserts its enquiry before this lock is taken.
// The new row is invisible to every other transaction until commit, so no
// one can wait on it; but its foreign keys take visible KEY SHARE locks on
// the layout, room and venue it names. An erasure of the person holds their
// record and later asks for their layouts, so an enquiry they send from
// their own public-preview layout can meet it in a circle, which PostgreSQL
// ends by rolling one side back: the erasure answers RETRY, or this link
// fails and the enquiry is kept with no person while the erasure completes
// (people-erasure.ts; the doc's by-hand list). It is not a precedent for taking a row
// lock before an advisory lock. The route runs this function
// in a savepoint: should it throw, the savepoint is rolled back and the
// transaction-level advisory lock taken inside it is released with it, which
// is safe, because nothing the lock guarded was written.
//
// A person found to be no longer live (merged, erased, deleted) is never
// kept locked: lockIfLive takes the lock in a savepoint and rolls it back
// when they are not live, which releases the row. The transaction then holds
// only the one person it goes on with, so contacts are never held out of
// ascending id order (a tombstone, then its survivor with a lower id, while
// a merge, its undo or a keep-apart takes the survivor first).
//
// "Create opportunity" (services/deal-from-enquiry.ts) works an enquiry a
// colleague has chosen. Its deal is with the person the enquiry is linked to
// while they are live, else the person found or made by its email as above;
// and joins that person's primary organisation, else a household made for
// them. Its locks, in order: the press's crm-from-enquiry lock; this email
// lock, which ensureEnquiryPerson takes before locking anyone, even when the
// link answers, so falling back to the email never takes an advisory lock
// after a row lock; the person; the enquiry; then the organisation the deal
// joins, FOR SHARE (holdOrganisation says why). An organisation is only ever
// locked after its person here, never before.
// ---------------------------------------------------------------------------

/** The lock every writer that finds or makes a person by their email takes. */
export function personEmailLockKey(venueId: string, normalisedEmail: string): string {
  return `people-email:${venueId}:${normalisedEmail}`;
}

/** The lock every writer that finds or makes a person by a phone number alone takes. */
export function personPhoneLockKey(venueId: string, normalisedPhone: string): string {
  return `people-phone:${venueId}:${normalisedPhone}`;
}

export type EnquiryForLink = {
  id: string;
  venueId: string;
  contactId: string | null;
  /** Null for a caller who gave only a phone number. */
  email: string | null;
  name: string | null;
  phone: string | null;
};

export type LinkOutcome =
  | { outcome: "linked" | "created"; contactId: string }
  | { outcome: "ambiguous"; contactId: null };

const AMBIGUOUS: LinkOutcome = { outcome: "ambiguous", contactId: null };

// The columns a new person's details land in: contact_points.value and
// display_value, contacts.name and contacts.phone. Like the backfill (0098), an
// email that does not fit is left out rather than cut short, a phone that does
// not fit is not kept, and a name is cut to fit.
const POINT_MAX = 255;
const NAME_MAX = 200;
const PHONE_MAX = 50;

/** What an enquiry's person is found by: a point's kind and value. */
interface PersonKey {
  readonly kind: "email" | "phone";
  readonly value: string;
}

/** The enquiry's phone number as written, or null when it cannot be kept as
 *  a point (none given, no number, or too long). */
function phoneOf(enquiry: EnquiryForLink): string | null {
  const phone = enquiry.phone?.trim() ?? "";
  return phone !== "" && phone.length <= PHONE_MAX && isUsablePhone(phone) ? phone : null;
}

/** The enquiry's email as a point's value, or, when it holds no email at all,
 *  its phone number; null when neither can be one. An email too long to keep
 *  is still an email: its person is not looked for by the number instead. */
function personKeyOf(enquiry: EnquiryForLink): PersonKey | null {
  const email = normaliseEmail(enquiry.email);
  if (email !== null) {
    const fits = email.length <= POINT_MAX && (enquiry.email?.trim().length ?? 0) <= POINT_MAX;
    return fits ? { kind: "email", value: email } : null;
  }
  const phone = normalisePhone(phoneOf(enquiry));
  return phone === null ? null : { kind: "phone", value: phone };
}

/** Takes the key's lock for the transaction (a second take by the same
 *  transaction returns at once). */
async function lockKey(tx: PeopleTx, venueId: string, key: PersonKey): Promise<void> {
  const name = key.kind === "email" ? personEmailLockKey(venueId, key.value) : personPhoneLockKey(venueId, key.value);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${name}, 0))`);
}

/** At most two of the venue's live people who hold the key, lowest id first. */
async function keyHolders(tx: PeopleTx, venueId: string, key: PersonKey): Promise<string[]> {
  const rows = await tx.selectDistinct({ id: contactPoints.contactId }).from(contactPoints)
    .innerJoin(contacts, and(eq(contacts.id, contactPoints.contactId), eq(contacts.venueId, contactPoints.venueId)))
    .where(and(eq(contactPoints.venueId, venueId), eq(contactPoints.kind, key.kind), eq(contactPoints.value, key.value), liveContact()))
    .orderBy(contactPoints.contactId)
    .limit(2);
  return rows.map((row) => row.id);
}

/** Thrown inside lockIfLive's savepoint to roll it back; never escapes it. */
class NotLive extends Error {}

/**
 * Locks the person, then checks they are live at the venue; true when they
 * are, and the lock is kept. The lock is taken in a savepoint that is rolled
 * back when they are not (merged, erased, deleted, or another venue's), and
 * rolling back the savepoint releases that row lock. The transaction's
 * advisory locks were taken before the savepoint and stay held.
 */
async function lockIfLive(tx: PeopleTx, venueId: string, personId: string): Promise<boolean> {
  try {
    return await tx.transaction(async (savepoint) => {
      const locked = await lockPerson(savepoint, venueId, personId);
      if (locked.state !== "live") throw new NotLive();
      return true;
    });
  } catch (error) {
    if (error instanceof NotLive) return false;
    throw error;
  }
}

/**
 * The organisation a deal joins, held FOR SHARE until the transaction ends,
 * or undefined when it is no longer live at the venue. liveAccount() is
 * checked again on the version locked, so a close that commits first is seen.
 *
 * FOR SHARE, not lockOrganisation's FOR UPDATE. This transaction already
 * holds the person FOR UPDATE, and a deal written elsewhere (POST or PATCH
 * /opportunities) takes FOR KEY SHARE on its organisation and then on its
 * person through its foreign keys (client_account_id is checked before
 * primary_contact_id). FOR UPDATE here would wait on that KEY SHARE while the
 * other deal waits on the person: a deadlock. FOR SHARE does not conflict
 * with KEY SHARE, and anything that would close or merge the organisation
 * (FOR NO KEY UPDATE or stronger, as an UPDATE takes) still waits for this
 * deal, as does an edit (lockOrganisation, FOR UPDATE), which locks only the
 * organisation and so cannot wait on this transaction in turn.
 */
async function holdOrganisation(tx: PeopleTx, venueId: string, organisationId: string): Promise<OrganisationRow | undefined> {
  const [row] = await tx.select().from(clientAccounts)
    .where(and(eq(clientAccounts.id, organisationId), eq(clientAccounts.venueId, venueId), liveAccount()))
    .limit(1)
    .for("share");
  return row;
}

/** Points the enquiry at its person; it must be the enquiry at that venue. */
async function pointEnquiryAt(tx: PeopleTx, enquiry: EnquiryForLink, contactId: string): Promise<void> {
  const linked = await tx.update(enquiries).set({ contactId })
    .where(and(eq(enquiries.id, enquiry.id), eq(enquiries.venueId, enquiry.venueId)))
    .returning({ id: enquiries.id });
  if (linked.length !== 1) throw new Error("The enquiry to link is not at its venue");
}

/** The name a new person is made with: the guest's own, else their email,
 *  else the number they rang from. */
function nameOf(enquiry: EnquiryForLink): string {
  const [name] = [enquiry.name, enquiry.email, enquiry.phone].map((said) => said?.trim() ?? "").filter((said) => said !== "");
  if (name === undefined) throw new Error("An enquiry with no name, email or phone makes nobody");
  return cutToCharacters(name, NAME_MAX);
}

/** A new person from the enquiry, the enquiry pointed at them; their id. The
 *  email is their primary point unless it cannot be one. */
async function makePerson(tx: PeopleTx, enquiry: EnquiryForLink, ownerUserId: string | null, keepEmail: boolean): Promise<string> {
  const points: ContactPointInput[] = [];
  if (keepEmail && enquiry.email !== null) points.push({ kind: "email", value: enquiry.email, label: "other", isPrimary: true });
  const phone = phoneOf(enquiry);
  if (phone !== null) points.push({ kind: "phone", value: phone, label: "other", isPrimary: true });
  const contactId = await insertPerson(tx, {
    venueId: enquiry.venueId,
    name: nameOf(enquiry),
    ownerUserId,
    sourceEnquiryId: enquiry.id,
    lastContactAt: new Date(),
    contactPoints: points,
  });
  await pointEnquiryAt(tx, enquiry, contactId);
  return contactId;
}

/** Moves a person's last contact forward to now, never back. */
async function heardFrom(tx: PeopleTx, venueId: string, personId: string): Promise<void> {
  await tx.update(contacts).set({ lastContactAt: sql`GREATEST(${contacts.lastContactAt}, now())` })
    .where(and(eq(contacts.id, personId), eq(contacts.venueId, venueId)));
}

/**
 * Links the enquiry to the person a colleague chose for it, while they are
 * live at its venue; false, with nothing written, when they are not (merged,
 * erased or deleted since they were offered, or another venue's). Like a link
 * by email it writes no point: a new number a known caller rang from stays on
 * the enquiry until somebody adds it to their record.
 */
export async function linkEnquiryToChosenPerson(tx: PeopleTx, enquiry: EnquiryForLink, personId: string): Promise<boolean> {
  if (!(await lockIfLive(tx, enquiry.venueId, personId))) return false;
  await pointEnquiryAt(tx, enquiry, personId);
  await heardFrom(tx, enquiry.venueId, personId);
  return true;
}

/**
 * Makes a person of the enquiry though others hold its email or its number:
 * a colleague looked at them and said it is none of them. It takes the lock
 * that finding by that key takes, so nobody looking at the same moment finds
 * one holder where there are about to be two.
 */
export async function linkEnquiryToNewPerson(tx: PeopleTx, enquiry: EnquiryForLink): Promise<void> {
  const key = personKeyOf(enquiry);
  if (key !== null) await lockKey(tx, enquiry.venueId, key);
  await makePerson(tx, enquiry, null, true);
}

/**
 * Links the enquiry to the venue's one live person who holds its email (or,
 * when it has none, its phone number), or
 * makes them from it when nobody does. When two people hold it, "leave"
 * links neither and writes nothing; "create" makes a new person. A person
 * merged away between the look and the lock has had their points moved to
 * the survivor, so their lock is let go (lockIfLive) and the look is taken
 * once more. Linking writes no point or
 * membership: it moves the person's last contact forward and nothing else,
 * so their mirrors stand as they are.
 */
export async function linkEnquiryToPerson(
  tx: PeopleTx,
  enquiry: EnquiryForLink,
  options: { ownerUserId: string | null; whenShared: "leave" | "create" },
): Promise<LinkOutcome> {
  const key = personKeyOf(enquiry);
  if (key === null) return AMBIGUOUS;
  await lockKey(tx, enquiry.venueId, key);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const found = await keyHolders(tx, enquiry.venueId, key);
    const holder = found[0];
    if (holder === undefined) {
      return { outcome: "created", contactId: await makePerson(tx, enquiry, options.ownerUserId, true) };
    }
    if (found.length > 1) {
      return options.whenShared === "leave"
        ? AMBIGUOUS
        : { outcome: "created", contactId: await makePerson(tx, enquiry, options.ownerUserId, true) };
    }
    if (!(await lockIfLive(tx, enquiry.venueId, holder))) continue;
    await pointEnquiryAt(tx, enquiry, holder);
    await heardFrom(tx, enquiry.venueId, holder);
    return { outcome: "linked", contactId: holder };
  }
  return AMBIGUOUS;
}

/** What a person made by "Create opportunity" is to the deal, as that button
 *  has always labelled them (the Clients desk shows "Contact · <label>"). */
const PRIMARY_EVENT_CONTACT = "Primary event contact";

/**
 * The person "Create opportunity" makes a deal with, locked and live: the one
 * the enquiry is linked to while they are live at its venue; otherwise the
 * one linkEnquiryToPerson finds or makes by the enquiry's email (or by the
 * phone number of a caller who gave no email), a new person
 * when two people share it; or, when neither can be a point, a new
 * person without it. The key's lock comes first, before anyone is locked;
 * a linked person who is no longer live is not kept locked (lockIfLive). A
 * person made here is labelled the primary event contact; someone already
 * known keeps whatever label they have.
 */
export async function ensureEnquiryPerson(
  tx: PeopleTx,
  enquiry: EnquiryForLink,
  ownerUserId: string | null,
): Promise<{ contactId: string; created: boolean }> {
  const key = personKeyOf(enquiry);
  if (key !== null) await lockKey(tx, enquiry.venueId, key);

  if (enquiry.contactId !== null && await lockIfLive(tx, enquiry.venueId, enquiry.contactId)) {
    return { contactId: enquiry.contactId, created: false };
  }

  let contactId: string;
  if (key === null) {
    contactId = await makePerson(tx, enquiry, ownerUserId, false);
  } else {
    const outcome = await linkEnquiryToPerson(tx, enquiry, { ownerUserId, whenShared: "create" });
    // With "create" and a usable key, only a holder merged away twice
    // between the look and the lock answers ambiguous; the press can be made
    // again.
    if (outcome.outcome === "ambiguous") throw new Error("The enquiry's person was merged away while being found");
    if (outcome.outcome === "linked") return { contactId: outcome.contactId, created: false };
    contactId = outcome.contactId;
  }
  await tx.update(contacts).set({ roleLabel: PRIMARY_EVENT_CONTACT })
    .where(and(eq(contacts.id, contactId), eq(contacts.venueId, enquiry.venueId), isNull(contacts.roleLabel)));
  return { contactId, created: true };
}

/** The person's primary membership's organisation, while it is live. */
async function primaryAccountId(tx: PeopleTx, person: { id: string; venueId: string }): Promise<string | undefined> {
  const [row] = await tx.select({ id: clientAccounts.id }).from(accountMemberships)
    .innerJoin(clientAccounts, and(
      eq(clientAccounts.id, accountMemberships.clientAccountId),
      eq(clientAccounts.venueId, accountMemberships.venueId),
    ))
    .where(and(
      eq(accountMemberships.contactId, person.id),
      eq(accountMemberships.venueId, person.venueId),
      eq(accountMemberships.isPrimary, true),
      liveAccount(),
    ))
    .limit(1);
  return row?.id;
}

/** A new household named after the person, who is its primary contact and
 *  joins it as their primary membership; then their mirrors. */
async function joinNewHousehold(
  tx: PeopleTx,
  person: { id: string; venueId: string; name: string },
  input: { sourceEnquiryId: string; createdBy: string; ownerUserId: string | null },
): Promise<OrganisationRow> {
  const accountId = await insertOrganisation(tx, {
    venueId: person.venueId,
    name: person.name,
    kind: "household",
    ownerUserId: input.ownerUserId,
    createdBy: input.createdBy,
    primaryContactId: person.id,
    sourceEnquiryId: input.sourceEnquiryId,
  });
  // The person holds no primary membership now (the refresh before the look
  // found no live organisation to promote), so this one can be primary.
  // Target-less, as the other People Book writes; an insert that wrote
  // nothing is an error, never a household nobody belongs to.
  const [membership] = await tx.insert(accountMemberships).values({
    venueId: person.venueId,
    contactId: person.id,
    clientAccountId: accountId,
    isPrimary: true,
    createdAt: sql`clock_timestamp()`,
    updatedAt: sql`clock_timestamp()`,
  }).onConflictDoNothing().returning({ id: accountMemberships.id });
  if (membership === undefined) throw new Error("The household's membership was not written");
  await refreshContactMirror(tx, person.id);
  const account = await holdOrganisation(tx, person.venueId, accountId);
  if (account === undefined) throw new Error("The new household could not be read back");
  return account;
}

/**
 * The organisation a deal with this person joins: their primary membership's
 * live organisation, or else a new household named after them (account type
 * event_client, the person its primary contact) that becomes their primary
 * membership. The person must be locked and live (ensureEnquiryPerson); they
 * are taken again here for their row. What an older writer left on them is
 * adopted first, so someone the create-from-enquiry before T-665 wrote, with
 * an account but no membership, joins that account rather than a new one;
 * then their mirrors are rewritten. The organisation is held FOR SHARE after
 * the person (holdOrganisation), so it stays live until the deal is written.
 */
export async function ensurePrimaryAccount(
  tx: PeopleTx,
  person: { id: string; venueId: string; name: string },
  input: { sourceEnquiryId: string; createdBy: string; ownerUserId: string | null },
): Promise<{ account: OrganisationRow; created: boolean }> {
  const locked = await lockPerson(tx, person.venueId, person.id);
  if (locked.state !== "live") throw new Error("The person a deal joins must be live");
  await adoptLegacyMirror(tx, locked.row);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    // Settles the primaries before the look: a primary membership whose
    // organisation has closed stops being primary, and the oldest live one
    // takes its place.
    await refreshContactMirror(tx, person.id);
    const accountId = await primaryAccountId(tx, person);
    if (accountId === undefined) return { account: await joinNewHousehold(tx, person, input), created: true };
    const account = await holdOrganisation(tx, person.venueId, accountId);
    if (account !== undefined) return { account, created: false };
    // Closed between the look and the lock: settle and look once more.
  }
  throw new Error("The person's organisation closed while the deal was being made");
}
