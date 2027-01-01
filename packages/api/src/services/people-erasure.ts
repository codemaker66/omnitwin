import { and, asc, eq, inArray, isNotNull, isNull, max, ne, notInArray, or, sql, type AnyColumn, type SQL, type SQLWrapper } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { EVENT_ENDED_STATUSES, eventNameFor, NOTE_LINK_KINDS, proposalVersionPayloadDigest, VENUE_TEAM_ROLES, type ActivityType, type NoteLinkKind, type RecordMergeSnapshot } from "@omnitwin/types";
import { PLAN_LISTED_TEXT_FIELDS, PLAN_TEXT_BOUNDS, type PlanListedTextField } from "@omnitwin/types/plan-texts";
import { z } from "zod";
import {
  accountMemberships,
  actionLog,
  activities,
  bookingConfirmations,
  bookings,
  bookingStatusHistory,
  bookingSupplierArrivals,
  clientAccounts,
  configurationLayoutRevisions,
  configurationReviewHistory,
  configurations,
  configurationSheetSnapshots,
  contactPoints,
  contacts,
  decisions,
  emailSends,
  enquiries,
  eventConfigurationLinks,
  eventPlanChangeAcknowledgements,
  eventParticipants,
  eventPlanChanges,
  eventPlanNotifications,
  eventPhases,
  events,
  gangwayDecisions,
  generalAuditLog,
  guestLeads,
  opportunities,
  opportunityStatusHistory,
  payments,
  placedObjects,
  proposalComments,
  proposalContractSignatureNotes,
  proposalContractSignatureWithdrawals,
  proposalContractVersions,
  proposalDepositRequests,
  proposals,
  proposalShareTokens,
  proposalStatusHistory,
  proposalVersions,
  recordMerges,
  requests,
  requestStatusHistory,
  sheetLineChanges,
  threads,
  users,
  venues,
} from "../db/schema.js";
import { planDocuments } from "../db/plan-schema.js";
import { isRecord } from "../lib/guest-plan-notes.js";
import { outerColumn } from "../utils/outer-column.js";
import { CLIENT_SIDE_ROLES } from "../utils/query.js";
import { isPhoneNumberAlone } from "./enquiry-contact.js";
import { enquiryEventSeed, type EnquiryFiledUnder } from "./enquiry-event.js";
import { eventNameOfSeed } from "./event-binding.js";
import { forgetInvitations, invitationKey } from "./event-invitations.js";
import { eventsMadeFor, type MadeBy, type MadeForRecords } from "./events-made-for.js";
import { declarePlanRowsWriter } from "../lib/plan-rows-guard.js";
import { lockGuestLead } from "./guest-lead-lock.js";
import { eraseFromNights } from "./night-erasure.js";
import { NOTE_ON } from "./note-links.js";
import { readableProposalVersion, readableSheet, withReadableEventDetails } from "./people-erasure-documents.js";
import { halfTypedTexts, halvesThatStood, ROW_KEYS, withoutHalfTyped, type HalfTypedText, type TypedChange } from "./people-erasure-half-typed.js";
import { loggedChangeWithoutNames, pieceDetailsWithoutNames, planDocumentWithoutNames, planRevisionWithoutNames, sheetPayloadWithoutNames } from "./people-erasure-plan.js";
import { deepWithoutNames, ERASED_TEXT, isAddress, isNumberForAName, isOnlyName, jsonTextPatterns, mentionPatterns, mentionPatternsInAnyCase, namesThem, namesToErase, withoutNames } from "./people-erasure-text.js";
import { liveContact, type PeopleConn, type PeopleTx } from "./people-records.js";
import { recordsGivenOnBy } from "./records-given-on.js";

// ---------------------------------------------------------------------------
// Erasure of one person at one venue (release audit people-privacy-5).
//
// The privacy page promises that a person can ask for their enquiry and
// contact record to be deleted, and that an enquiry which did not become a
// booking goes 24 months after our last contact, with the contact record.
// This is the one place that does it, for the erase route and the nightly
// 24-month pass alike, in the caller's transaction.
//
// What is theirs, at this venue only:
//   - the person and every record merged into them (the merge chain stays
//     inside the venue);
//   - their addresses: on their records, among their emails, and on the
//     enquiries linked to them. An address another live person at the venue
//     also holds (a couple sharing one inbox) is not theirs alone, so nothing
//     is found or deleted by it;
//   - their enquiries: linked to them, or linked to nobody and sent from an
//     address that is theirs alone, or, when it holds no address at all, from
//     a phone number that is theirs alone. An enquiry linked to someone else
//     is that person's, whatever its address;
//   - their deals (they are the main contact, or the deal came from one of
//     their enquiries and no other live person leads it), the proposals of
//     those deals and enquiries, the events of those deals, of their
//     enquiries' bookings, of their proposals' layouts, of organisations they
//     lead and of households they belong to, the events their enquiries,
//     deals and proposals point at themselves (the spine's links: one the
//     join of old records made, or a writer linked) when no other live
//     person's record points at it too (tiedToAnotherPerson), and the
//     bookings from their enquiries or on those events;
//   - when they asked for it, the layouts they made under an account of their
//     own, whether or not anything else here leads to one
//     (layoutsUnderTheirAccount). The 24-month pass leaves those: their
//     account goes on, and they may be planning in it.
// A deal made from their enquiry that another live person leads (a PA
// enquired, her director became the main contact) is that person's, with its
// proposals, the events of its deal and of its proposals' layouts (a hold
// pencilled from her enquiry onto one included), and their bookings: nothing
// of it is deleted, and only the erased person's names leave its text. So is
// an event one of their records points at that another live person's record
// points at too (their enquiry, deal or proposal linked to it, a booking of
// their enquiry in it, or it is their deal's), except that a booking from
// the erased person's own enquiry there is still theirs: a live one refuses
// the erasure.
// Those rows are found with plain reads and then locked before anything is
// changed, in the house order the other writers take the same rows
// (decisions, bookings, proposals, enquiries, deals, events, layouts, the
// layouts' pieces and revisions that name them, sheets: see around()), so a hold pencilled or a contract prepared at the same moment
// waits for the erasure or is seen by it. Residues the doc names: a decision
// prepared on one of their bookings in the same moment keeps its reason; an
// answer, a payment or a recorded signature on someone else's proposal written after the reads counts as written
// after the erasure; a booking written, a deal or proposal made for them, a
// layout made or taken over under their account, one
// of their records linked to an event, a layout linked to one of their events or one of theirs to
// another event, or one of their enquiries edited (its name, an address, its guest's
// details, whose it is), between the reads and the locks makes the erasure
// answer RETRY itself (ErasureMovedOn, not a deadlock); and these
// can still meet it in a circle, which PostgreSQL ends by rolling one side
// back: two erasures of one household's members at once, the demo layout
// review, and an enquiry the person sends from their own public-preview
// layout (its foreign key holds the layout while it waits for their record).
// When the erasure is rolled back it answers RETRY; when the other side is,
// the erasure completes, and such an enquiry is kept with no person (the
// doc's by-hand list).
//
// Refused, changing nothing:
//   - a confirmed booking, or a provisional one still live (the privacy
//     page's six years after the event's financial year): PERSON_HAS_BOOKING;
//   - a contract prepared or signed, or a deposit requested, on any of their
//     proposals: those records are kept with the booking's and cannot be
//     changed at all (migration 0104): PERSON_HAS_CONTRACT.
// docs/operations/erasure-requests.md says what the venue does by hand then.
//
// Otherwise:
//   - the person and their merged records are kept as rows, because history
//     points at them, with every personal field cleared and erased_at set:
//     they are never live again, and a merge involving them can no longer be
//     undone (ERASED). Their emails and phones are deleted, their membership
//     role labels cleared, and the merge snapshots that copy them lose the
//     copy;
//   - what the team wrote down about them alone (a call or a note on them, on
//     an enquiry of theirs that goes or on their own household, and on
//     nothing else) is deleted, as the notes on their record and on that
//     household are cleared. So is one on an event made for such an enquiry
//     that nothing else is left on (eventsLeftUnused). A note that is also on
//     something the venue keeps (a deal, an event in use, a booking, another
//     person, an organisation) stays there as part of its record, without
//     their name;
//   - their own household (they are its only live member) keeps its row and
//     loses its name, address, notes and VAT number; a household they belong
//     to with another live member stays that member's and loses only their
//     name, and one they led passes to that member;
//   - whatever let them in to an event's own page here is deleted: the rows
//     with an address of theirs, and those an account with one has taken up,
//     so that the page closes to them with the erasure. A row that has their
//     name and an address nobody knew for theirs goes from their own events,
//     and loses the name on anybody else's;
//   - their enquiries are deleted, with each one's status history, the
//     venue's email receipts for it and its in-app notices; the guest lead
//     goes too unless an enquiry, anywhere, still uses the address;
//   - what the client wrote on their proposals (comments, answers, the words
//     copied into the event's change feed and into notices) is deleted, the
//     name they typed to accept is cleared, and the share links stop working.
//     A comment there signed from an address another live person holds is
//     that person's: it stays, without the erased person's name. What they
//     wrote on someone else's proposal (from an address of theirs, or under
//     their name: an acceptance typed with it) is that client's record: it
//     stays, with every copy in the change feed and notices, without their
//     name and address;
//   - the rows the venue keeps as its own record of the work (deals and their
//     stage notes, released holds and viewings in the
//     Diary with their status notes, the requests and conversations about
//     them and the reasons given for decisions on them, events, their phases,
//     acknowledgements and BEOs, layouts, the notes with what was decided on
//     their gangways and the sheets issued from them,
//     proposals and every text of their versions, staff comments and status
//     notes, the calls and notes on any of these or on an organisation they
//     lead, change feed entries and notices, and the contact and the office's
//     note on their bookings' supplier arrivals) keep their row and lose the person's
//     full name and addresses from their text
//     (services/people-erasure-text.ts). A first or family name alone is
//     left ("Will" and "May" are words too), and so is a full name another
//     live person at the venue also goes by. A decision's reason can only be
//     erased whole (migration 0108): on a booking pencilled from their
//     enquiries it always is; on their other bookings, and on another
//     person's deal made from their enquiry, when it names them.
//   - a supplier arrival keeps its supplier's name, category and door, and
//     the door history keeps its copy of the supplier's name: the name and
//     the door are the venue's record of who was in the building (Blake, 12
//     November 2026). A client the office entered as the supplier keeps
//     their name there; the erasure runbook
//     (docs/operations/erasure-requests.md) says what is done by hand.
// Other venues' records of the same person are theirs to erase: nothing here
// crosses the venue, except the guest lead, which has no venue.
// ---------------------------------------------------------------------------

export const ERASED_NAME = ERASED_TEXT;

/** Where the in-app notice of a public enquiry takes the reader. */
const ENQUIRY_NOTICE_PATH = "/dashboard?view=enquiries";

export type ErasureRefusal = "has_booking" | "has_contract";

/** What leaves with a set of enquiries, for a person or on their own. */
export interface RemovedCounts {
  readonly enquiries: number;
  readonly guestLeads: number;
  readonly emailReceipts: number;
  /** What the client wrote on the proposals: comments and answers. */
  readonly comments: number;
  /** Copies of those words in the event's change feed. */
  readonly changeCopies: number;
  /** Calls and notes the team kept about them, or an enquiry that goes, and
   *  about nothing else. */
  readonly notes: number;
  /** In-app notices about the enquiries and the proposals. */
  readonly notices: number;
  /** Proposals whose accepted name was cleared or whose title named them. */
  readonly proposals: number;
  /** What let them in to an event's own page. */
  readonly eventPages: number;
  /** Kept rows whose text named them: deals, calls and notes, Diary bookings,
   *  events, staff comments and notes, what was written down of a night,
   *  change feed entries, notices; and a thing of a night whose photographs
   *  went. */
  readonly reworded: number;
}

export interface ErasureCounts extends RemovedCounts {
  /** The person and the records merged into them. */
  readonly people: number;
  readonly contactPoints: number;
  readonly mergeSnapshots: number;
  readonly households: number;
}

type ContactRow = typeof contacts.$inferSelect;

/** The fields of an enquiry this module reads. */
export interface EnquiryRef {
  readonly id: string;
  readonly venueId: string;
  readonly name: string;
  readonly email: string | null;
  readonly guestName: string | null;
  readonly guestEmail: string | null;
  readonly createdAt: Date;
  /** The layout the guest drew with the enquiry, if any. */
  readonly configurationId: string | null;
  /** Beside an email, or alone for a caller who gave nothing else (0120). */
  readonly guestPhone: string | null;
  /** The person it belongs to, if any. */
  readonly contactId: string | null;
}

export const ENQUIRY_FIELDS = {
  id: enquiries.id,
  venueId: enquiries.venueId,
  name: enquiries.name,
  email: enquiries.email,
  guestName: enquiries.guestName,
  guestEmail: enquiries.guestEmail,
  createdAt: enquiries.createdAt,
  configurationId: enquiries.configurationId,
  guestPhone: enquiries.guestPhone,
  contactId: enquiries.contactId,
} as const;

/** Whether an enquiry read before the erasure's locks was written since, read
 *  again under its lock: its name, an address, its guest's name or phone, or
 *  the person it belongs to (each is what the erasure removes, or decides
 *  whose the enquiry is by), or it is gone. */
function enquiryMovedOn(read: EnquiryRef, now: EnquiryRef | undefined): boolean {
  if (now === undefined) return true;
  return now.name !== read.name
    || now.email !== read.email
    || now.guestName !== read.guestName
    || now.guestEmail !== read.guestEmail
    || now.guestPhone !== read.guestPhone
    || now.contactId !== read.contactId;
}

/** Deals, proposals, events and bookings. */
export interface WorkRecords {
  readonly dealIds: readonly string[];
  readonly proposalIds: readonly string[];
  readonly eventIds: readonly string[];
  readonly bookingIds: readonly string[];
}

/** Their answers on someone else's proposal: comments signed from an
 *  address only they hold, comments signed with their name, the client's
 *  changes labelled with it, and acceptances typed with it. */
export interface Elsewhere {
  readonly proposalIds: readonly string[];
  readonly signedElsewhere: readonly { readonly id: string; readonly proposalId: string }[];
  readonly signedAsThem: readonly string[];
  /** Their names as typed into those answers, in a casing their records do
   *  not have ("ailsa typed"): added to the names for this erasure, so the
   *  free text that copied them (notices, the change feed) loses them too. */
  readonly typedNames: readonly string[];
}

/** Everything that is theirs at the venue, found and locked. */
export interface ErasureRecords extends WorkRecords {
  readonly venueId: string;
  /** The person and every record merged into them; none for a lone enquiry,
   *  or for the enquiries of a person the venue keeps. */
  readonly ids: readonly string[];
  /** Whose own words on these proposals go with them: the person erased, or
   *  the kept person whose enquiries that never became a booking go; none for
   *  a lone enquiry. An address another live person holds is theirs. */
  readonly writers: readonly string[];
  /** Their addresses, lower-cased, that no other live person at the venue holds. */
  readonly addresses: readonly string[];
  readonly enquiries: readonly EnquiryRef[];
  /** Another live person's deal made from their enquiries, with its
   *  proposals, events and bookings, and what was theirs once (givenOn):
   *  only their names leave these. */
  readonly nearby: WorkRecords;
  /** Of the nearby records, those near only because they were theirs once: a
   *  deal or a proposal given to another client since, with that deal's
   *  proposals and their events, and an event a date of theirs was moved out
   *  of. What is done with them now is no contact with the person. */
  readonly givenOn: WorkRecords;
  /** Of the nearby events, those that are another live person's deal's (its
   *  event, or laid out from its proposal): a booking pencilled from their
   *  enquiries onto one is that person's (ownBookings). An event near only
   *  because another live person's record points at it too
   *  (tiedToAnotherPerson) is not among them: a booking from their own
   *  enquiry there stays theirs, and a live one keeps them. */
  readonly dealEventIds: readonly string[];
  /** The events whose live bookings and deposit requests keep them
   *  (keptRecord): their own events, and every event a booking from their
   *  enquiries sits in that is not another live person's deal's. Another live
   *  person's record pointing at such an event too makes it near, for what is
   *  reworded and kept, and leaves it here. */
  readonly guardEventIds: readonly string[];
  /** What they answered on proposals that are not theirs, found before the
   *  locks so those proposals are locked in order with the rest. */
  readonly elsewhere: Elsewhere;
  /** The decisions on their and the nearby bookings that were locked. */
  readonly decisionIds: readonly string[];
  /** Organisations they lead and households they belong to (the booking guard). */
  readonly accountIds: readonly string[];
  /** Their own households: no other live member is left. */
  readonly householdIds: readonly string[];
  /** Households another live member stays in: their name leaves its text. */
  readonly sharedHouseholdIds: readonly string[];
  /** Of those, the ones they are the main contact of, and who takes over. */
  readonly handedOver: readonly { readonly householdId: string; readonly to: string }[];
  /** The layouts of their enquiries and of the proposals around them (their
   *  own and nearby), and of an account of theirs when they asked to be
   *  erased: the day-of contact and notes there name people. */
  readonly layoutIds: readonly string[];
  /** Of those layouts, the pieces and saved revisions whose text names them. */
  readonly pieceIds: readonly string[];
  readonly revisionIds: readonly string[];
  /** Their phone numbers, as written, to find them as a layout's day-of contact. */
  readonly phones: readonly string[];
  /** Their names and addresses, to take out of the text of kept rows; none
   *  when only lapsed enquiries of a person the venue keeps are removed. */
  readonly names: readonly string[];
  /** The texts of these layouts' pieces that held one of those names half
   *  typed, as the change history tells them (halfTypedIn): reworded in that
   *  history and in the layouts' saved revisions, on that piece and while the
   *  text stood there, and nowhere else. */
  readonly halfTyped: readonly HalfTypedText[];
}

// ---------------------------------------------------------------------------
// Small SQL helpers
// ---------------------------------------------------------------------------

/** `column IN (values)`, and false for no values (never every row). */
function among(column: SQLWrapper, values: readonly string[]): SQL {
  return values.length === 0 ? sql`false` : inArray(column, [...values]);
}

/** `column NOT IN (values)`, and true for no values. */
function notAmong(column: SQLWrapper, values: readonly string[]): SQL {
  return values.length === 0 ? sql`true` : notInArray(column, [...values]);
}

function lower(column: SQLWrapper): SQL {
  return sql`lower(${column})`;
}

/** An enquiry that holds no address at all: a caller who gave a number. */
export function holdsNoAddress(email: SQLWrapper, guestEmail: SQLWrapper): SQL {
  return sql`(btrim(coalesce(${email}, '')) = '' and btrim(coalesce(${guestEmail}, '')) = '')`;
}

/** All of the conditions (and() is only undefined with none given). */
function allOf(...conditions: SQL[]): SQL {
  return and(...conditions) ?? sql`true`;
}

/** Whether the text holds any of the ids (uuids, which need no escaping). */
function holdsAnyId(column: SQLWrapper, ids: readonly string[]): SQL {
  return ids.length === 0 ? sql`false` : sql`${column} ~ ${ids.join("|")}`;
}

/** The Diary's notices whose words may hold one of the names; which of them
 *  really do, the rewording decides (withoutNames). */
function diaryNoticesNaming(names: readonly string[]): SQL {
  const { actionPath, title, body } = eventPlanNotifications;
  const named = mentionPatterns(names).map((pattern) => sql`(lower(${title}) like lower(${pattern}) or lower(${body}) like lower(${pattern}))`);
  return allOf(sql`${actionPath} like '/diary?goto=%'`, or(...named) ?? sql`false`);
}

/** The venue's calls and notes whose words may hold one of the names, whoever
 *  and whatever they are on: a note kept on one client, or on an organisation,
 *  can name another. Which really do, the rewording decides (withoutNames). */
function notesNaming(venueId: string, names: readonly string[]): SQL {
  const named = mentionPatterns(names).map((pattern) => sql`lower(${activities.body}) like lower(${pattern})`);
  return allOf(eq(activities.venueId, venueId), or(...named) ?? sql`false`);
}

function distinct(values: readonly string[]): readonly string[] {
  return [...new Set(values)];
}

/** Lower-cased, trimmed, distinct email addresses. */
function addresses(values: readonly (string | null)[]): readonly string[] {
  return distinct(values.flatMap((value) => {
    const address = value?.trim().toLowerCase() ?? "";
    return address.length > 0 ? [address] : [];
  }));
}

/** The email receipts this venue sent about the enquiries: their keys end in
 *  an enquiry's id, or carry it before a recipient's (`enquiry-new:<id>:<user>`).
 *  One pattern for them all, so the table is read once. No enquiries match
 *  nothing, never every receipt. */
export function receiptsFor(enquiryIds: readonly string[]): SQL {
  return enquiryIds.length === 0
    ? sql`false`
    : sql`${emailSends.idempotencyKey} ~ ${`:(${enquiryIds.join("|")})(:|$)`}`;
}

/** A merge snapshot without the person it copied. Undo is refused for an
 *  erased person, so nothing will ever need the copy back. */
export function erasedSnapshot(snapshot: RecordMergeSnapshot): RecordMergeSnapshot {
  return {
    ...snapshot,
    person: {
      ...snapshot.person,
      name: ERASED_NAME,
      givenName: null,
      familyName: null,
      jobTitle: null,
      postalAddress: null,
      notes: null,
      roleLabel: null,
      email: null,
      phone: null,
      sourceSystem: null,
      sourceId: null,
    },
    contactPoints: [],
    memberships: snapshot.memberships.map((membership) => ({ ...membership, roleLabel: null })),
    survivorFilled: [],
  };
}

// ---------------------------------------------------------------------------
// Finding what is theirs
// ---------------------------------------------------------------------------

/** Which of the addresses another live person at the venue holds, on their
 *  record or among their emails. */
export async function heldByOthers(
  tx: PeopleTx,
  venueId: string,
  exclude: readonly string[],
  addressList: readonly string[],
): Promise<ReadonlySet<string>> {
  if (addressList.length === 0) return new Set();
  // Live only: a record deleted, merged away or erased is nobody's to share
  // an address with (a deleted duplicate must not shield the person).
  const onRecord = await tx.select({ address: sql<string>`lower(${contacts.email})` }).from(contacts).where(allOf(
    eq(contacts.venueId, venueId),
    liveContact(),
    notAmong(contacts.id, exclude),
    inArray(lower(contacts.email), [...addressList]),
  ));
  const asPoint = await tx.select({ address: sql<string>`lower(${contactPoints.value})` }).from(contactPoints)
    .innerJoin(contacts, eq(contacts.id, contactPoints.contactId))
    .where(allOf(
      eq(contactPoints.venueId, venueId),
      eq(contactPoints.kind, "email"),
      liveContact(),
      notAmong(contactPoints.contactId, exclude),
      inArray(lower(contactPoints.value), [...addressList]),
    ));
  return new Set([...onRecord, ...asPoint].map((row) => row.address));
}

/**
 * The layouts at the venue that an account of theirs owns now: a plan they
 * made and never sent stands on no enquiry, proposal or event, so nothing else
 * here leads to it. Only their name and addresses leave it; the plan, its
 * owner and the account stay.
 *
 * An account is theirs by its sign-in address: one on their own record here,
 * that no other live person at the venue holds. One that stands only on an
 * enquiry of theirs is not enough: whoever plans for them may have sent it
 * from an account of their own. A record made from such an enquiry has that
 * address on it, though, and nothing here can tell: the office looks at whose
 * addresses stand on a record first (the same document). An account on this venue's own team, and a platform
 * administrator's, is left out: its layouts are the house's, made for other
 * people's events, where somebody on the team is rightly named. Those are read
 * by hand (docs/operations/erasure-requests.md).
 */
async function layoutsUnderTheirAccount(tx: PeopleTx, venueId: string, addressList: readonly string[]): Promise<readonly string[]> {
  if (addressList.length === 0) return [];
  return idsOf(await tx.select({ id: configurations.id }).from(configurations)
    .innerJoin(users, eq(users.id, configurations.userId))
    .where(allOf(
      eq(configurations.venueId, venueId),
      inArray(lower(users.email), [...addressList]),
      eq(users.platformRole, "none"),
      or(isNull(users.venueId), ne(users.venueId, venueId), notInArray(users.role, [...VENUE_TEAM_ROLES])) ?? sql`false`,
    )));
}

/** Whether a row that lets somebody in to an event's page is theirs: it has an
 *  address of theirs, or the account that took it up has one now. `alias` is
 *  the table as the statement names it, `list` an array of lowered addresses. */
export function letInUnder(alias: string, list: SQL): SQL {
  const column = (name: string): SQL => sql.raw(`"${alias}"."${name}"`);
  return sql`(${column("email")} = any(${list}) or ${column("user_id")} in (
    select lu."id" from "users" as lu where lower(lu."email") = any(${list})))`;
}

/** The events that still hold somebody who was let in: those that go ahead,
 *  or went ahead, by the alias the statement gives them. */
export function goesAhead(alias: string): SQL {
  return sql`${sql.raw(`"${alias}"."deleted_at"`)} is null and ${sql.raw(`"${alias}"."status"`)} not in (${sql.join(EVENT_ENDED_STATUSES.map((status) => sql`${status}`), sql`, `)})`;
}

function textArray(values: readonly string[]): SQL {
  return values.length === 0 ? sql`'{}'::text[]` : sql`array[${sql.join(values.map((value) => sql`${value}`), sql`, `)}]::text[]`;
}

/** Their phone numbers as written: on their records and among their points. */
async function phonesOf(tx: PeopleTx, ids: readonly string[], onRecords: readonly (string | null)[]): Promise<readonly string[]> {
  const points = ids.length === 0 ? [] : await tx.select({ value: contactPoints.value }).from(contactPoints)
    .where(allOf(inArray(contactPoints.contactId, [...ids]), eq(contactPoints.kind, "phone")));
  return distinct([...onRecords, ...points.map((row) => row.value)].flatMap((value) => {
    const phone = value?.trim() ?? "";
    return phone.length > 0 ? [phone] : [];
  }));
}

/** The last nine digits of a stored phone number: what two ways of writing one
 *  number share ("+44 7700 900111", "07700 900111"). A shorter one, a number
 *  given without its area code, is all of its digits. */
export function phoneTailOf(column: SQLWrapper): SQL {
  return sql`right(regexp_replace(${column}, '\\D', '', 'g'), 9)`;
}

/** phoneTailOf for a number in hand; null for too few digits to be one. */
function phoneTail(phone: string): string | null {
  const tail = phone.replace(/\D/gu, "").slice(-9);
  return tail.length >= 6 ? tail : null;
}

function phoneTails(phones: readonly string[]): readonly string[] {
  return distinct(phones.flatMap((phone) => phoneTail(phone) ?? []));
}

/** The phone numbers without those another live person at the venue holds,
 *  on their record or among their points (an office line, a household
 *  landline): a number they share identifies nobody alone, as an address
 *  they share does not (heldByOthers). Compared by the last nine digits. */
async function withoutOthersPhones(
  tx: PeopleTx,
  venueId: string,
  exclude: readonly string[],
  phones: readonly string[],
): Promise<readonly string[]> {
  const tails = phoneTails(phones);
  if (tails.length === 0) return phones;
  const onRecord = await tx.select({ phone: contacts.phone }).from(contacts).where(allOf(
    eq(contacts.venueId, venueId),
    liveContact(),
    notAmong(contacts.id, exclude),
    isNotNull(contacts.phone),
    inArray(phoneTailOf(contacts.phone), tails),
  ));
  const asPoint = await tx.select({ phone: contactPoints.value }).from(contactPoints)
    .innerJoin(contacts, eq(contacts.id, contactPoints.contactId))
    .where(allOf(
      eq(contactPoints.venueId, venueId),
      eq(contactPoints.kind, "phone"),
      liveContact(),
      notAmong(contactPoints.contactId, exclude),
      inArray(phoneTailOf(contactPoints.value), tails),
    ));
  const held = [...onRecord, ...asPoint].flatMap((row) => (row.phone === null ? [] : [row.phone]));
  return phones.filter((phone) => !held.some((other) => samePhone(phone, other)));
}

/** Whether two phone numbers are one, however written: their last nine
 *  digits agree ("+44 7700 900111" and "07700 900111"), or all of them when
 *  both are shorter. */
export function samePhone(a: string, b: string): boolean {
  const tail = phoneTail(a);
  return tail !== null && tail === phoneTail(b);
}

/** The full names without those another live person at the venue goes by
 *  (their record's name, or given and family name): text naming one of them
 *  is theirs too, and so is a number somebody is filed under that another
 *  live person holds. Addresses pass through. */
export async function withoutOthersNames(
  tx: PeopleTx,
  venueId: string,
  exclude: readonly string[],
  names: readonly string[],
): Promise<readonly string[]> {
  const asked = distinct(names.filter((name) => !isAddress(name)).map((name) => name.toLowerCase()));
  if (asked.length === 0) return names;
  const recordName = sql<string>`lower(regexp_replace(btrim(${contacts.name}), '\\s+', ' ', 'g'))`;
  const fullName = sql<string | null>`lower(btrim(${contacts.givenName}) || ' ' || btrim(${contacts.familyName}))`;
  const others = await tx.select({ recordName, fullName }).from(contacts).where(allOf(
    eq(contacts.venueId, venueId),
    liveContact(),
    notAmong(contacts.id, exclude),
    or(inArray(recordName, asked), inArray(fullName, asked)) ?? sql`false`,
  ));
  const taken = new Set(others.flatMap((row) => [row.recordName, row.fullName ?? ""]));
  const numbers = names.filter(isNumberForAName);
  const ownNumbers = new Set(numbers.length === 0 ? [] : await withoutOthersPhones(tx, venueId, exclude, numbers));
  return names.filter((name) => isAddress(name) || (!taken.has(name.toLowerCase()) && (!isNumberForAName(name) || ownNumbers.has(name))));
}

/** Among the accounts, the households that are theirs alone (no other live
 *  member), those another live member stays in, and those of these they are
 *  the main contact of, with who takes it over (the primary member first). */
async function ownHouseholds(
  tx: PeopleTx,
  ids: readonly string[],
  accountIds: readonly string[],
): Promise<Pick<ErasureRecords, "householdIds" | "sharedHouseholdIds" | "handedOver">> {
  const none = { householdIds: [], sharedHouseholdIds: [], handedOver: [] };
  if (accountIds.length === 0) return none;
  const households = await tx.select({ id: clientAccounts.id, primaryContactId: clientAccounts.primaryContactId })
    .from(clientAccounts)
    .where(allOf(inArray(clientAccounts.id, [...accountIds]), eq(clientAccounts.kind, "household")))
    .for("update");
  if (households.length === 0) return none;
  const theirs = new Set(ids);
  const others = await tx.select({ accountId: accountMemberships.clientAccountId, contactId: accountMemberships.contactId })
    .from(accountMemberships)
    .innerJoin(contacts, eq(contacts.id, accountMemberships.contactId))
    .where(allOf(
      inArray(accountMemberships.clientAccountId, households.map((row) => row.id)),
      liveContact(),
      notAmong(accountMemberships.contactId, ids),
    ))
    .orderBy(sql`${accountMemberships.isPrimary} desc`, accountMemberships.createdAt, accountMemberships.contactId);
  const householdIds: string[] = [];
  const sharedHouseholdIds: string[] = [];
  const handedOver: { householdId: string; to: string }[] = [];
  for (const household of households) {
    const successor = others.find((member) => member.accountId === household.id);
    if (successor === undefined) {
      householdIds.push(household.id);
      continue;
    }
    sharedHouseholdIds.push(household.id);
    if (household.primaryContactId !== null && theirs.has(household.primaryContactId)) {
      handedOver.push({ householdId: household.id, to: successor.contactId });
    }
  }
  return { householdIds, sharedHouseholdIds, handedOver };
}

type RecordsBase = Omit<ErasureRecords, keyof WorkRecords | "nearby" | "givenOn" | "dealEventIds" | "guardEventIds" | "layoutIds" | "pieceIds"
  | "revisionIds" | "elsewhere" | "decisionIds" | "halfTyped">;

function idsOf(rows: readonly { readonly id: string | null }[]): readonly string[] {
  return distinct(rows.flatMap((row) => (row.id === null ? [] : [row.id])));
}

/** Bookings that are theirs: on their events, or pencilled from their
 *  enquiries onto no event or onto an event that is not another live
 *  person's deal's (dealEventIds). One rule for finding, locking and the
 *  booking guard. */
function ownBookings(enquiryIds: readonly string[], eventIds: readonly string[], dealEventIds: readonly string[]): SQL {
  return or(
    among(bookings.eventId, eventIds),
    allOf(among(bookings.enquiryId, enquiryIds), or(isNull(bookings.eventId), notAmong(bookings.eventId, dealEventIds)) ?? sql`true`),
  ) ?? sql`false`;
}

/**
 * Whether a record of another live person (not deleted, merged away or
 * erased, and not one of `theirs`, a uuid[]) points at the event: their
 * enquiry, deal or proposal is linked to it (the spine's links), a booking of
 * their enquiry sits in it, or it is their deal's (events.opportunity_id). A
 * deal is its main contact's, an enquiry its person's, a proposal its deal's
 * or its enquiry's, as the near-deal rule reads them: whatever the record's
 * stage, only whether its person is live. One expression for an event found
 * through the links, here (around) and in the 24-month pass's own reading of
 * a person's records (people-retention.ts, lapsedPeople), so the two cannot
 * drift apart.
 */
export function tiedToAnotherPerson(event: SQL, theirs: SQL): SQL {
  return sql`exists (
    select 1 from (
      select tie_q."contact_id" as "person" from "enquiries" as tie_q where tie_q."event_id" = ${event}
      union all
      select tie_o."primary_contact_id" from "opportunities" as tie_o where tie_o."event_id" = ${event}
      union all
      select tie_d."primary_contact_id" from "events" as tie_e
        join "opportunities" as tie_d on tie_d."id" = tie_e."opportunity_id" where tie_e."id" = ${event}
      union all
      select tie_pd."primary_contact_id" from "proposals" as tie_p
        join "opportunities" as tie_pd on tie_pd."id" = tie_p."opportunity_id" where tie_p."event_id" = ${event}
      union all
      select tie_pq."contact_id" from "proposals" as tie_p2
        join "enquiries" as tie_pq on tie_pq."id" = tie_p2."enquiry_id" where tie_p2."event_id" = ${event}
      union all
      select tie_bq."contact_id" from "bookings" as tie_b
        join "enquiries" as tie_bq on tie_bq."id" = tie_b."enquiry_id" where tie_b."event_id" = ${event}
    ) as tie
    join "contacts" as tie_person on tie_person."id" = tie."person"
    where tie_person."deleted_at" is null and tie_person."merged_into_id" is null and tie_person."erased_at" is null
      and not (tie_person."id" = any(${theirs}))
  )`;
}

/** The ids as a uuid[] for SQL ('{}' for none). */
function uuidArray(ids: readonly string[]): SQL {
  return ids.length === 0 ? sql`'{}'::uuid[]` : sql`array[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]`;
}

/** The events the enquiries, deals and proposals point at themselves (the
 *  spine's links: enquiries.event_id, opportunities.event_id,
 *  proposals.event_id), and those made for one of them, of the venue
 *  (eventsMadeFor: by a live writer or by the join of old records), which
 *  were named from the record and keep that name when a writer or a repair
 *  by hand has moved the record's link since. */
async function linkedEvents(
  conn: PeopleConn,
  venueId: string,
  enquiryIds: readonly string[],
  dealIds: readonly string[],
  proposalIds: readonly string[],
): Promise<readonly string[]> {
  const fromEnquiries = enquiryIds.length === 0 ? [] : await conn.select({ id: enquiries.eventId }).from(enquiries)
    .where(inArray(enquiries.id, [...enquiryIds]));
  const fromDeals = dealIds.length === 0 ? [] : await conn.select({ id: opportunities.eventId }).from(opportunities)
    .where(inArray(opportunities.id, [...dealIds]));
  const fromProposals = proposalIds.length === 0 ? [] : await conn.select({ id: proposals.eventId }).from(proposals)
    .where(inArray(proposals.id, [...proposalIds]));
  const made = enquiryIds.length + dealIds.length + proposalIds.length === 0 ? [] : (await conn.execute<{ id: string }>(sql`
    select distinct "made"."event_id" as "id" from (${eventsMadeFor({
      venueId: sql`${venueId}::uuid`,
      records: {
        enquiry: (id) => among(id, enquiryIds),
        opportunity: (id) => among(id, dealIds),
        proposal: (id) => among(id, proposalIds),
      },
    })}) as "made"`)).rows;
  return idsOf([...fromEnquiries, ...fromDeals, ...fromProposals, ...made]);
}

/** Of the events, those a record of another live person points at too. */
async function tiedEvents(conn: PeopleConn, eventIds: readonly string[], theirs: readonly string[]): Promise<readonly string[]> {
  return eventIds.length === 0 ? [] : idsOf(await conn.select({ id: events.id }).from(events)
    .where(allOf(inArray(events.id, [...eventIds]), tiedToAnotherPerson(outerColumn(events.id), uuidArray(theirs)))));
}

/** An event, and whether what leads to it is the person's own. */
interface EventReached {
  readonly id: string;
  readonly own: boolean;
}

/** The events around somebody's records, by how each was reached. */
interface EventsReached {
  /** Of a deal: theirs, or one made from their enquiry that another live person leads. Or of an organisation of theirs. */
  readonly held: readonly EventReached[];
  /** Laid out from a layout of their enquiries or proposals, or of such a deal's proposals. */
  readonly laidOut: readonly EventReached[];
  /** With a booking of one of their enquiries in it. */
  readonly booked: readonly string[];
  /** Pointed at by their records, or made for one (linkedEvents). */
  readonly linked: readonly string[];
  /** Those of the linked that a record of another live person points at too (tiedEvents). */
  readonly tied: readonly string[];
}

/**
 * Whose the events are: the one rule, for an erasure (around) and for what a
 * person's file and notes show (eventsTheyPointAt). An event of their deal or
 * their organisation, or laid out from a layout of theirs, is theirs. So is
 * one a booking of their enquiry sits in, or a record of theirs points at,
 * unless it is another live person's: their deal's, laid out from their
 * proposal and not from one of the person's own, or pointed at by a record
 * of theirs.
 */
function whoseEvents(reached: EventsReached): { readonly own: readonly string[]; readonly ofOthersDeals: ReadonlySet<string> } {
  const ownLaidOut = new Set(reached.laidOut.filter((event) => event.own).map((event) => event.id));
  const ofOthersDeals = new Set([
    ...reached.held.filter((event) => !event.own).map((event) => event.id),
    ...reached.laidOut.filter((event) => !event.own && !ownLaidOut.has(event.id)).map((event) => event.id),
  ]);
  const others = new Set([...ofOthersDeals, ...reached.tied]);
  return {
    own: distinct([
      ...reached.booked.filter((id) => !others.has(id)),
      ...reached.held.filter((event) => event.own).map((event) => event.id),
      ...ownLaidOut,
      ...reached.linked.filter((id) => !others.has(id)),
    ]),
    ofOthersDeals,
  };
}

/** A person's records that may point at an event, as their file gathers them
 *  (client-file.ts): their enquiries, and the deals and proposals those and
 *  they lead to, each theirs or another live person's. */
export interface RecordsThatPoint {
  readonly personIds: readonly string[];
  readonly enquiries: readonly { readonly id: string; readonly layoutId: string | null }[];
  readonly deals: readonly { readonly id: string; readonly own: boolean }[];
  readonly proposals: readonly { readonly id: string; readonly layoutId: string | null; readonly own: boolean }[];
}

/**
 * The events their records point at themselves, or that were made for one,
 * and that are theirs: found and judged by an erasure's own rule
 * (linkedEvents, whoseEvents), so that a person's file and notes hold what
 * their erasure counts as their own. One that a record of another live person
 * points at too is in neither's file by this path: it is read on the event.
 * An erasure counts two more as theirs that are not found here: such a shared
 * event when it is of an organisation they lead or a household of theirs, and
 * one that only a deleted deal or proposal of theirs points at.
 */
export async function eventsTheyPointAt(conn: PeopleConn, venueId: string, records: RecordsThatPoint): Promise<readonly string[]> {
  const linked = await linkedEvents(conn, venueId, records.enquiries.map((row) => row.id), records.deals.map((row) => row.id),
    records.proposals.map((row) => row.id));
  if (linked.length === 0) return [];
  const ownDeals = new Map(records.deals.map((row) => [row.id, row.own]));
  const held = await conn.select({ id: events.id, dealId: events.opportunityId }).from(events)
    .where(allOf(inArray(events.id, [...linked]), among(events.opportunityId, [...ownDeals.keys()])));
  const nearLayouts = new Set(records.proposals.flatMap((row) => (row.own || row.layoutId === null ? [] : [row.layoutId])));
  const layouts = distinct([...records.enquiries, ...records.proposals].flatMap((row) => (row.layoutId === null ? [] : [row.layoutId])));
  const laidOut = await conn.select({ id: eventConfigurationLinks.eventId, layoutId: eventConfigurationLinks.configurationId })
    .from(eventConfigurationLinks)
    .where(allOf(inArray(eventConfigurationLinks.eventId, [...linked]), among(eventConfigurationLinks.configurationId, layouts)));
  return whoseEvents({
    held: held.map((row) => ({ id: row.id, own: row.dealId !== null && ownDeals.get(row.dealId) === true })),
    laidOut: laidOut.map((row) => ({ id: row.id, own: !nearLayouts.has(row.layoutId) })),
    booked: [],
    linked,
    tied: await tiedEvents(conn, linked, records.personIds),
  }).own;
}

/** A booking was written, a layout came under their account, one of their records
 *  was linked to an event, a layout was linked to one of their events or one of theirs to another,
 *  or one of their enquiries was edited, between the erasure's reads and its locks:
 *  it would be locked out of order, or its text missed, so the erasure is
 *  rolled back and answered RETRY (SQLSTATE 40001, as lockConflictOf reads
 *  it), or tried again the next night. */
export class ErasureMovedOn extends Error {
  readonly code = "40001";
  constructor() {
    super("A booking, a layout, an event link or an enquiry of theirs was written while the erasure was finding their records; try again");
    this.name = "ErasureMovedOn";
  }
}

/** Locks the rows FOR UPDATE, in id order. */
async function lockRows(
  tx: PeopleTx,
  table: "decisions" | "bookings" | "proposals" | "enquiries" | "opportunities" | "events" | "configuration_sheet_snapshots" | "configurations"
    | "placed_objects" | "configuration_layout_revisions" | "client_accounts",
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  const list = sql.join(distinct(ids).slice().sort().map((id) => sql`${id}::uuid`), sql`, `);
  await tx.execute(sql`select "id" from ${sql.identifier(table)} where "id" in (${list}) order by "id" for update`);
}

/**
 * What a person erased wrote on someone else's proposal is that client's
 * record (a change they asked for on a booked wedding, an acceptance a PA
 * typed for her director): it stays, without their name and address,
 * wherever it was copied. It is found by an address of theirs on a client
 * comment, by their name on a client change in the feed, and, for a proposal
 * with no event (its answers reach only the team's notice), by the name typed
 * into the acceptance or the comment's signature: a field that is only a
 * name matches in any case.
 */
async function findAnswersElsewhere(
  tx: PeopleTx,
  base: Pick<RecordsBase, "venueId" | "ids" | "addresses" | "names">,
  ownProposalIds: readonly string[],
): Promise<Elsewhere> {
  const none: Elsewhere = { proposalIds: [], signedElsewhere: [], signedAsThem: [], typedNames: [] };
  if (base.ids.length === 0) return none;
  const { venueId, names } = base;
  const signedElsewhere = base.addresses.length === 0 ? [] : await tx
    .select({ id: proposalComments.id, proposalId: proposalComments.proposalId })
    .from(proposalComments)
    .innerJoin(proposals, eq(proposals.id, proposalComments.proposalId))
    .where(allOf(
      eq(proposals.venueId, venueId),
      notAmong(proposals.id, ownProposalIds),
      eq(proposalComments.authorType, "client"),
      inArray(lower(proposalComments.authorEmail), [...base.addresses]),
    ));
  const patterns = mentionPatterns(names);
  if (patterns.length === 0) return { ...none, proposalIds: distinct(signedElsewhere.map((row) => row.proposalId)), signedElsewhere };
  const theirs = (value: string | null): boolean => isOnlyName(value, names) || withoutNames(value, names) !== value;
  const like = (column: SQLWrapper): SQL => or(...patterns.map((pattern) => sql`lower(${column}) like lower(${pattern})`)) ?? sql`false`;
  const labelled = (await tx
    .select({ proposalId: eventPlanChanges.proposalId, sourceKind: eventPlanChanges.sourceKind, sourceId: eventPlanChanges.sourceId,
      label: eventPlanChanges.actorLabel })
    .from(eventPlanChanges)
    .where(allOf(
      eq(eventPlanChanges.venueId, venueId),
      eq(eventPlanChanges.actorRole, "client"),
      isNotNull(eventPlanChanges.proposalId),
      notAmong(eventPlanChanges.proposalId, ownProposalIds),
      like(eventPlanChanges.actorLabel),
    ))).filter((row) => theirs(row.label));
  const acceptedAs = (await tx.select({ id: proposals.id, name: proposals.acceptedName }).from(proposals)
    .where(allOf(
      eq(proposals.venueId, venueId),
      notAmong(proposals.id, ownProposalIds),
      isNotNull(proposals.acceptedName),
      like(proposals.acceptedName),
    ))).filter((row) => theirs(row.name));
  const signedByName = (await tx
    .select({ id: proposalComments.id, proposalId: proposalComments.proposalId, name: proposalComments.authorName })
    .from(proposalComments)
    .innerJoin(proposals, eq(proposals.id, proposalComments.proposalId))
    .where(allOf(
      eq(proposals.venueId, venueId),
      notAmong(proposals.id, ownProposalIds),
      eq(proposalComments.authorType, "client"),
      isNotNull(proposalComments.authorName),
      like(proposalComments.authorName),
    ))).filter((row) => theirs(row.name));
  return {
    proposalIds: distinct([
      ...signedElsewhere.map((row) => row.proposalId),
      ...labelled.flatMap((row) => (row.proposalId === null ? [] : [row.proposalId])),
      ...acceptedAs.map((row) => row.id),
      ...signedByName.map((row) => row.proposalId),
    ]),
    signedElsewhere,
    signedAsThem: [
      ...labelled.flatMap((row) => (row.sourceKind === "proposal_comment" ? [row.sourceId] : [])),
      ...signedByName.map((row) => row.id),
    ],
    typedNames: [...labelled.map((row) => row.label), ...acceptedAs.map((row) => row.name), ...signedByName.map((row) => row.name)]
      .flatMap((value) => (value !== null && isOnlyName(value, names) ? [value.trim().replace(/\s+/gu, " ")] : [])),
  };
}

/** What was a person's once and was given on: its records, and the layouts of its proposals. */
type GivenOn = Omit<WorkRecords, "bookingIds"> & Pick<ErasureRecords, "layoutIds">;

/** The deals and proposals given on (records-given-on.ts), every proposal
 *  under such a deal (the Pipeline titles one from the deal), their events
 *  (pointed at, made for them, or laid out from such a proposal) and the
 *  events a date of theirs was moved out of. */
async function findGivenOn(tx: PeopleTx, venueId: string, enquiryIds: readonly string[], contactIds: readonly string[]): Promise<GivenOn> {
  const once = await recordsGivenOnBy(tx, venueId, { enquiryIds, contactIds });
  const offers = once.opportunity.length + once.proposal.length === 0 ? [] : await tx
    .select({ id: proposals.id, layoutId: proposals.configurationId }).from(proposals).where(allOf(
      eq(proposals.venueId, venueId),
      or(among(proposals.id, once.proposal), among(proposals.opportunityId, once.opportunity)) ?? sql`false`,
    ));
  const proposalIds = offers.map((row) => row.id);
  const layoutIds = distinct(offers.flatMap((row) => (row.layoutId === null ? [] : [row.layoutId])));
  const placed = once.opportunity.length + layoutIds.length === 0 ? [] : await tx.selectDistinct({ id: events.id }).from(events)
    .leftJoin(eventConfigurationLinks, eq(eventConfigurationLinks.eventId, events.id)).where(allOf(
      eq(events.venueId, venueId),
      or(among(events.opportunityId, once.opportunity), among(eventConfigurationLinks.configurationId, layoutIds)) ?? sql`false`,
    ));
  const linked = offers.length + once.opportunity.length === 0 ? [] : await linkedEvents(tx, venueId, [], once.opportunity, proposalIds);
  return { dealIds: once.opportunity, proposalIds, layoutIds, eventIds: distinct([...once.event, ...idsOf(placed), ...linked]) };
}

/** Whether two readings of what was given on found the same. */
function sameGivenOn(before: GivenOn, now: GivenOn): boolean {
  const shape = (of: GivenOn): string => JSON.stringify([of.dealIds, of.proposalIds, of.layoutIds, of.eventIds].map((ids) => [...ids].sort()));
  return shape(before) === shape(now);
}

/** Whether two reads of the same rows found the same ones, each as it was. */
function sameRows(before: readonly Readonly<Record<string, string | null>>[], now: readonly Readonly<Record<string, string | null>>[]): boolean {
  const shape = (row: Readonly<Record<string, string | null>>): string => JSON.stringify(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : 1)));
  const was = new Set(before.map(shape));
  return now.length === before.length && now.every((row) => was.has(shape(row)));
}

/**
 * The deals, proposals, events and bookings around the enquiries and
 * accounts. Another live person's deal made from their enquiry is that
 * person's ("nearby"), with its proposals, the events of its deal and of its
 * proposals' layouts, and the bookings on them: only the names leave those.
 * So is a deal, a proposal or an event that was theirs once and was given on
 * (records-given-on.ts), since it keeps the words it had.
 *
 * Everything is found first with plain reads, then locked in the order the
 * other writers take the same rows:
 *   - an approval locks its decision, then its booking, then the event
 *     (decisions.ts);
 *   - a Diary transition its booking, then the enquiry, then the event
 *     (event-binding.ts);
 *   - a proposal's send, version save, acceptance, contract or deposit its
 *     proposal, then the enquiry, the deal or the event;
 *   - a layout link or a phase freeze the event, then the layout
 *     (routes/events.ts, phase-layout-snapshots.ts);
 *   - a sheet's approval or a submission the layout, then its sheets
 *     (configuration-reviews.ts); the handoff compile the event and the
 *     layout, then the sheet (ops-compiler.ts); a hallkeeper's sheet tick the
 *     event, then the layout (hallkeeper-sheet.ts);
 *   - a hallkeeper's task tick, logged issue, issue update and
 *     acknowledgement the event first (event-day-ops.ts,
 *     routes/event-plan-lifecycle.ts);
 *   - the piece-note retention the layout first, reading after it; then, as
 *     the planner does, a layout's pieces and saved revisions before its
 *     sheets (placed-objects, piece-note-retention.ts).
 * So: decisions, bookings, proposals (theirs, the nearby ones and those they
 * answered on), enquiries, deals, events, layouts, the layouts' pieces and
 * revisions whose text names them, sheets. Their households are held before
 * all of these (ownHouseholds, which decides who takes one over), though a
 * note takes an organisation after the rest (services/notes.ts): one being
 * written on their household and on an enquiry, a deal, an event or a booking
 * of theirs can so meet the erasure in a circle, which PostgreSQL ends, and
 * the side it rolls back is answered RETRY. A call or a note being written on
 * them, or on an enquiry that goes, is found, or finds it gone and is
 * refused. One on something the venue keeps is found, or is written after the
 * erasure with its words as typed, as any later note is. A booking written
 * meanwhile from one of their enquiries, or onto one of their events, waits
 * on those locks; one written between the reads and the locks would be
 * locked out of order, so the erasure answers RETRY (ErasureMovedOn). So does
 * one that finds a layout linked meanwhile to an event it holds, or a layout
 * of theirs to an event it does not.
 */
async function around(
  tx: PeopleTx,
  base: RecordsBase,
  options: { readonly lock: boolean; readonly accountAddresses?: readonly string[] },
): Promise<ErasureRecords> {
  const enquiryIds = base.enquiries.map((row) => row.id);
  const dealsOfTheirs = allOf(
    eq(opportunities.venueId, base.venueId),
    or(among(opportunities.primaryContactId, base.ids), among(opportunities.sourceEnquiryId, enquiryIds)) ?? sql`false`,
  );
  const readDeals = () => tx.select({ id: opportunities.id, lead: opportunities.primaryContactId }).from(opportunities).where(dealsOfTheirs);
  const deals = await readDeals();
  // Theirs: the person erased, or the kept person whose enquiries go.
  const theirs = new Set([...base.ids, ...base.writers]);
  const leads = distinct(deals.flatMap((deal) => (deal.lead === null || theirs.has(deal.lead) ? [] : [deal.lead])));
  const liveLeads = new Set(leads.length === 0 ? [] : (await tx.select({ id: contacts.id }).from(contacts)
    .where(allOf(inArray(contacts.id, [...leads]), liveContact()))).map((row) => row.id));
  const othersDeal = (lead: string | null): boolean => lead !== null && liveLeads.has(lead);
  const dealIds = deals.filter((deal) => !othersDeal(deal.lead)).map((deal) => deal.id);
  const nearDealIds = deals.filter((deal) => othersDeal(deal.lead)).map((deal) => deal.id);
  const ownDeals = new Set(dealIds);
  const onOwnDeal = (dealId: string | null): boolean => dealId === null || ownDeals.has(dealId);

  // A proposal made for a deal carries the deal's enquiry (proposal-links.ts),
  // so the deal decides whose it is.
  const proposalsOfTheirs = allOf(
    eq(proposals.venueId, base.venueId),
    or(among(proposals.enquiryId, enquiryIds), among(proposals.opportunityId, [...dealIds, ...nearDealIds])) ?? sql`false`,
  );
  const readProposals = () => tx.select({ id: proposals.id, dealId: proposals.opportunityId, layoutId: proposals.configurationId })
    .from(proposals).where(proposalsOfTheirs);
  const proposalRows = await readProposals();
  const proposalIds = proposalRows.filter((row) => onOwnDeal(row.dealId)).map((row) => row.id);
  const nearProposalIds = proposalRows.filter((row) => !onOwnDeal(row.dealId)).map((row) => row.id);

  const evented = await tx.select({ id: events.id, dealId: events.opportunityId, accountId: events.clientAccountId }).from(events).where(allOf(
    eq(events.venueId, base.venueId),
    or(among(events.opportunityId, [...dealIds, ...nearDealIds]), among(events.clientAccountId, base.accountIds)) ?? sql`false`,
  ));
  // A proposal reaches its event through its layout, as the proposal desk
  // reads it (routes/proposals.ts): an event made by staff, or bound from a
  // hold, carries no deal, so the layout link is how it is found.
  const proposalLayoutIds = distinct([
    ...proposalRows.flatMap((row) => (row.layoutId === null ? [] : [row.layoutId])),
    ...base.enquiries.flatMap((row) => (row.configurationId === null ? [] : [row.configurationId])),
  ]);
  const laidOut = proposalLayoutIds.length === 0 ? [] : await tx.select({ id: eventConfigurationLinks.eventId, layoutId: eventConfigurationLinks.configurationId })
    .from(eventConfigurationLinks)
    .innerJoin(events, eq(events.id, eventConfigurationLinks.eventId))
    .where(allOf(inArray(eventConfigurationLinks.configurationId, proposalLayoutIds), eq(events.venueId, base.venueId)));
  const nearLayouts = new Set(proposalRows.flatMap((row) => (!onOwnDeal(row.dealId) && row.layoutId !== null ? [row.layoutId] : [])));
  const accounts = new Set(base.accountIds);
  const ownEvent = (event: { readonly dealId: string | null; readonly accountId: string | null }): boolean =>
    (event.accountId !== null && accounts.has(event.accountId)) || onOwnDeal(event.dealId);
  // The events their enquiries, deals and proposals point at themselves (the
  // spine's links), their own records' and the nearby ones': one made and
  // named from the record, or one a writer linked, whether or not anything
  // records it; and one made for such a record (by a live writer or the join
  // of old records) whose link has moved since (linkedEvents). Such an event is
  // another live person's when a record of theirs points at it too (the
  // nearby deal and its proposals among them); otherwise it is theirs.
  const dealsFound = [...dealIds, ...nearDealIds];
  const proposalsFound = proposalRows.map((row) => row.id);
  const linked = await linkedEvents(tx, base.venueId, enquiryIds, dealsFound, proposalsFound);
  // What they answered on proposals not theirs, locked with the proposals.
  // Those proposals' events (their links, and one the join made from such a
  // proposal's title, which their names are taken out of) are near them,
  // unless theirs by another path.
  const elsewhere = await findAnswersElsewhere(tx, base, proposalIds);
  const answeredOn = await linkedEvents(tx, base.venueId, [], [], elsewhere.proposalIds);
  // What was theirs once is near them too, unless it is theirs or near by another path.
  const once = await findGivenOn(tx, base.venueId, enquiryIds, base.ids);
  const givenDealIds = once.dealIds.filter((id) => !dealsFound.includes(id));
  const givenProposalIds = once.proposalIds.filter((id) => !proposalsFound.includes(id));
  // The event a hold from their enquiry was pencilled onto is theirs, unless
  // it is another live person's (whoseEvents).
  const booked = idsOf(await tx.selectDistinct({ id: bookings.eventId }).from(bookings)
    .where(allOf(among(bookings.enquiryId, enquiryIds), isNotNull(bookings.eventId))));
  const { own: eventIds, ofOthersDeals: othersDealEvents } = whoseEvents({
    held: evented.map((event) => ({ id: event.id, own: ownEvent(event) })),
    laidOut: laidOut.map((link) => ({ id: link.id, own: !nearLayouts.has(link.layoutId) })),
    booked,
    linked,
    tied: await tiedEvents(tx, linked, [...theirs]),
  });
  const ownEvents = new Set(eventIds);
  const nearOtherwise = distinct([...idsOf([...evented, ...laidOut]), ...booked, ...linked, ...answeredOn]).filter((id) => !ownEvents.has(id));
  const givenEventIds = once.eventIds.filter((id) => !ownEvents.has(id) && !nearOtherwise.includes(id));
  const nearEventIds = [...nearOtherwise, ...givenEventIds];
  // A booking from their own enquiry stays theirs in an event that is near
  // only by a record tied to it; in another live person's deal's event it is
  // that person's.
  const dealEventIds = nearEventIds.filter((id) => othersDealEvents.has(id));
  // What keeps them: their own events, and an event a booking from their
  // enquiry sits in unless it is another live person's deal's, whoever else
  // points at it. Each of these is locked below with the rest.
  const guardEventIds = distinct([
    ...eventIds,
    ...booked.filter((id) => !othersDealEvents.has(id)),
  ]);
  const ownBooking = ownBookings(enquiryIds, eventIds, dealEventIds);
  const nearBooking = among(bookings.eventId, nearEventIds);
  const bookingsFound = (await tx.select({ id: bookings.id }).from(bookings).where(or(ownBooking, nearBooking)))
    .map((row) => row.id);
  const decided = bookingsFound.length === 0 ? [] : (await tx.select({ id: decisions.id }).from(decisions)
    .where(allOf(eq(decisions.subjectKind, "booking"), inArray(decisions.subjectId, bookingsFound)))).map((row) => row.id);
  // The layouts their events and the nearby ones were made from (a staff
  // link, a layout variant), beside those of their enquiries and proposals:
  // a day-of contact and notes there can name them. Their sheets with them.
  const eventLayouts = eventIds.length + nearEventIds.length === 0 ? [] : await tx
    .select({ id: eventConfigurationLinks.configurationId }).from(eventConfigurationLinks)
    .where(inArray(eventConfigurationLinks.eventId, [...eventIds, ...nearEventIds]));
  const readAccountLayouts = () => layoutsUnderTheirAccount(tx, base.venueId, options.accountAddresses ?? []);
  const layoutIds = distinct([...proposalLayoutIds, ...once.layoutIds, ...eventLayouts.map((row) => row.id), ...await readAccountLayouts()]);
  const sheetIds = layoutIds.length === 0 ? [] : (await tx.select({ id: configurationSheetSnapshots.id })
    .from(configurationSheetSnapshots).where(inArray(configurationSheetSnapshots.configurationId, layoutIds))).map((row) => row.id);
  // Their names, with every casing they typed on someone else's proposal.
  const erasedNames = elsewhere.typedNames.length === 0 ? base.names : namesToErase([...base.names, ...elsewhere.typedNames]);
  // The pieces placed on those layouts and their saved revisions whose text
  // names them (a piece's note or label; a revision holds every piece), found
  // in SQL so a layout with many autosaved revisions is never read or held
  // whole. A revision holding a day-of contact is taken while they have a
  // phone to find it by. Read after the layouts are locked (below): every
  // writer of pieces and revisions holds the layout first, so none can add one
  // that names them once this has read.
  const naming = (text: SQL, names: readonly string[]): SQL =>
    or(...jsonTextPatterns(names).map((pattern) => sql`lower(${text}) like lower(${pattern})`)) ?? sql`false`;
  const findNamed = async (): Promise<Pick<ErasureRecords, "pieceIds" | "revisionIds" | "halfTyped">> => {
    if (layoutIds.length === 0) return NOTHING_NAMED;
    const halfTyped = await halfTypedIn(tx, base.venueId, base.ids, layoutIds, erasedNames);
    const pieces = erasedNames.length === 0 ? [] : await tx.select({ id: placedObjects.id }).from(placedObjects)
      .where(allOf(inArray(placedObjects.configurationId, layoutIds), naming(sql`${placedObjects.metadata}::text`, erasedNames)));
    const revisions = await tx.select({ id: configurationLayoutRevisions.id }).from(configurationLayoutRevisions).where(allOf(
      inArray(configurationLayoutRevisions.configurationId, layoutIds),
      or(
        naming(sql`${configurationLayoutRevisions.payload}::text`, erasedNames),
        whileHalfTyped(configurationLayoutRevisions.id, configurationLayoutRevisions, sql`held."revision"`, "revisions", halfTyped),
        base.phones.length === 0 ? sql`false` : sql`${configurationLayoutRevisions.payload}::text like '%"dayOfContact"%'`,
      ) ?? sql`false`,
    ));
    return { pieceIds: idsOf(pieces), revisionIds: idsOf(revisions), halfTyped };
  };
  let named = NOTHING_NAMED;

  if (options.lock) {
    // Locked in the other writers' order (see above).
    await lockRows(tx, "decisions", decided);
    await lockRows(tx, "bookings", bookingsFound);
    await lockRows(tx, "proposals", [...proposalsFound, ...givenProposalIds, ...elsewhere.proposalIds]);
    await lockRows(tx, "enquiries", enquiryIds);
    // Read again under that lock: an edit committed between the reads and
    // the lock (a name it carried onto the events the join made, an address,
    // a guest's details, the person the enquiry belongs to) would leave text
    // the names and addresses read before cannot find. The erasure is tried
    // again instead (RETRY), and the retry reads what the edit wrote.
    if (enquiryIds.length > 0) {
      const now = new Map((await tx.select(ENQUIRY_FIELDS).from(enquiries).where(inArray(enquiries.id, [...enquiryIds])))
        .map((row) => [row.id, row]));
      if (base.enquiries.some((read) => enquiryMovedOn(read, now.get(read.id)))) throw new ErasureMovedOn();
    }
    await lockRows(tx, "opportunities", [...dealsFound, ...givenDealIds]);
    // With the person, their enquiries and their deals held, no deal or
    // proposal can be made for them any more, nor one of these given to anyone
    // else. One made between the reads and these locks has an event of its own,
    // named after them, that nothing read before leads to; one given to another
    // client since is that client's, its comments and links with it. Either
    // way the erasure is tried again instead (RETRY). So is it when what was
    // theirs once has changed: given on, or made under such a deal, since.
    if (!sameRows(deals, await readDeals()) || !sameRows(proposalRows, await readProposals())) throw new ErasureMovedOn();
    if (!sameGivenOn(once, await findGivenOn(tx, base.venueId, enquiryIds, base.ids))) throw new ErasureMovedOn();
    // Held now, their records cannot be linked anew. One linked between the
    // reads and these locks (the nightly join holds an enquiry it links until
    // its run commits) would leave its event unlocked and its name in place:
    // the erasure is tried again instead (RETRY), as for a booking below.
    const lockedEvents = new Set([...eventIds, ...nearEventIds]);
    if ((await linkedEvents(tx, base.venueId, enquiryIds, dealsFound, [...proposalsFound, ...elsewhere.proposalIds])).some((id) => !lockedEvents.has(id))) {
      throw new ErasureMovedOn();
    }
    await lockRows(tx, "events", [...eventIds, ...nearEventIds]);
    await lockRows(tx, "configurations", layoutIds);
    // Held now, neither these events nor these layouts can be linked anew. A
    // link made between the reads and these locks can lead to a layout, or to
    // an event, that is not among them and may name them: tried again too.
    const linksNow = await tx.select({ eventId: eventConfigurationLinks.eventId, layoutId: eventConfigurationLinks.configurationId })
      .from(eventConfigurationLinks)
      .innerJoin(events, eq(events.id, eventConfigurationLinks.eventId))
      .where(allOf(eq(events.venueId, base.venueId), or(
        among(eventConfigurationLinks.eventId, [...lockedEvents]),
        among(eventConfigurationLinks.configurationId, [...proposalLayoutIds, ...once.layoutIds]),
      ) ?? sql`false`));
    if (linksNow.some((link) => !lockedEvents.has(link.eventId) || !layoutIds.includes(link.layoutId))) throw new ErasureMovedOn();
    // A plan they made, or took over, between the reads and these locks holds
    // their name and is not among them: the erasure is tried again (RETRY).
    if ((await readAccountLayouts()).some((id) => !layoutIds.includes(id))) throw new ErasureMovedOn();
    named = await findNamed();
    await lockRows(tx, "placed_objects", named.pieceIds);
    await lockRows(tx, "configuration_layout_revisions", named.revisionIds);
    await lockRows(tx, "configuration_sheet_snapshots", sheetIds);
    await lockRows(tx, "client_accounts", base.accountIds);
  } else {
    named = await findNamed();
  }
  // With their enquiries and events held, no booking can start from or on
  // them any more. One written between the reads and the locks would be
  // locked out of order: the erasure is tried again instead (RETRY).
  const ownBookingIds = new Set((await tx.select({ id: bookings.id }).from(bookings).where(ownBooking)).map((row) => row.id));
  const nearBookings = (await tx.select({ id: bookings.id, eventId: bookings.eventId }).from(bookings).where(nearBooking))
    .filter((row) => !ownBookingIds.has(row.id));
  const nearBookingIds = nearBookings.map((row) => row.id);
  const locked = new Set(bookingsFound);
  if (options.lock && [...ownBookingIds, ...nearBookingIds].some((id) => !locked.has(id))) throw new ErasureMovedOn();
  return {
    ...base,
    dealIds,
    proposalIds,
    eventIds,
    bookingIds: [...ownBookingIds],
    layoutIds,
    ...named,
    elsewhere,
    decisionIds: decided,
    names: erasedNames,
    nearby: {
      dealIds: [...nearDealIds, ...givenDealIds],
      proposalIds: [...nearProposalIds, ...givenProposalIds],
      eventIds: nearEventIds,
      bookingIds: nearBookingIds,
    },
    givenOn: {
      dealIds: givenDealIds,
      proposalIds: givenProposalIds,
      eventIds: givenEventIds,
      bookingIds: nearBookings.filter((row) => row.eventId !== null && givenEventIds.includes(row.eventId)).map((row) => row.id),
    },
    dealEventIds,
    guardEventIds,
  };
}

/** Everything that is theirs at the venue, locked. The caller has locked the
 *  person (`SELECT … FOR UPDATE`), who is neither merged nor erased.
 *  `accountPlans`: the plans under an account of theirs too, for an erasure
 *  they asked for. The 24-month pass does not take those: nobody asked, and
 *  the account they are kept in goes on. */
export async function findPersonRecords(
  tx: PeopleTx,
  person: ContactRow,
  options: { readonly accountPlans: boolean } = { accountPlans: false },
): Promise<ErasureRecords> {
  const venueId = person.venueId;
  const chain = await tx.execute<{ id: string }>(sql`
    with recursive chain(id) as (
      select ${person.id}::uuid
      union
      select merged."id" from "contacts" as merged join chain on merged."merged_into_id" = chain.id
      where merged."venue_id" = ${venueId}
    )
    select id from chain`);
  const ids = chain.rows.map((row) => row.id);
  const people = await tx.select({ name: contacts.name, givenName: contacts.givenName, familyName: contacts.familyName, email: contacts.email,
    phone: contacts.phone })
    .from(contacts).where(inArray(contacts.id, ids)).for("update");
  const points = await tx.select({ value: contactPoints.value }).from(contactPoints)
    .where(allOf(inArray(contactPoints.contactId, ids), eq(contactPoints.kind, "email")));
  const linked = await tx.select({ id: enquiries.id, email: enquiries.email, guestEmail: enquiries.guestEmail }).from(enquiries)
    .where(allOf(eq(enquiries.venueId, venueId), inArray(enquiries.contactId, ids)));
  const onRecord = addresses([...people.map((row) => row.email), ...points.map((row) => row.value)]);
  const known = addresses([...onRecord, ...linked.flatMap((row) => [row.email, row.guestEmail])]);
  const shared = await heldByOthers(tx, venueId, ids, known);
  const own = known.filter((address) => !shared.has(address));
  // The numbers that are theirs alone: a caller who gave no address and is
  // linked to nobody (two people shared the number then) is found by one.
  const ownLines = phoneTails(await withoutOthersPhones(tx, venueId, ids, await phonesOf(tx, ids, people.map((row) => row.phone))));

  const theirEnquiries = await tx.select(ENQUIRY_FIELDS).from(enquiries).where(allOf(
    eq(enquiries.venueId, venueId),
    or(
      inArray(enquiries.contactId, ids),
      allOf(isNull(enquiries.contactId), or(
        among(lower(enquiries.email), own),
        among(lower(enquiries.guestEmail), own),
        allOf(holdsNoAddress(enquiries.email, enquiries.guestEmail), among(phoneTailOf(enquiries.guestPhone), ownLines)),
      ) ?? sql`false`),
    ) ?? sql`false`,
  ));
  // Their addresses above were read from their enquiries one statement
  // earlier than these, which the re-read under the enquiries' lock compares
  // (around()). An address written between the two reads would be compared
  // from its new value and searched for by its old one, so the two must agree:
  // otherwise the erasure is tried again (RETRY), and the retry reads it once.
  const readNow = new Map(theirEnquiries.map((row) => [row.id, row]));
  if (linked.some((row) => {
    const now = readNow.get(row.id);
    return now === undefined || now.email !== row.email || now.guestEmail !== row.guestEmail;
  })) throw new ErasureMovedOn();

  const led = await tx.select({ id: clientAccounts.id }).from(clientAccounts)
    .where(allOf(eq(clientAccounts.venueId, venueId), inArray(clientAccounts.primaryContactId, ids)));
  const households = await tx.select({ id: clientAccounts.id }).from(accountMemberships)
    .innerJoin(clientAccounts, eq(clientAccounts.id, accountMemberships.clientAccountId))
    .where(allOf(inArray(accountMemberships.contactId, ids), eq(clientAccounts.kind, "household")));
  const accountIds = distinct([...led, ...households].map((row) => row.id));

  // Their full names, in every casing written, and their own addresses
  // (people-erasure-text.ts): never a first or family name alone, nor a full
  // name another live person here also goes by.
  const names = await withoutOthersNames(tx, venueId, ids, namesToErase([
    ...people.flatMap((row) => [
      row.name,
      row.givenName !== null && row.familyName !== null ? `${row.givenName} ${row.familyName}` : null,
    ]),
    ...theirEnquiries.flatMap((row) => [row.name, row.guestName]),
    ...own,
  ].filter((name) => name === null || (name !== ERASED_NAME && !shared.has(name.trim().toLowerCase())))));

  return around(tx, {
    venueId,
    ids,
    writers: ids,
    phones: await withoutOthersPhones(tx, venueId, ids,
      await phonesOf(tx, ids, [...people.map((row) => row.phone), ...theirEnquiries.map((row) => row.guestPhone)])),
    addresses: own,
    enquiries: theirEnquiries,
    accountIds,
    ...await ownHouseholds(tx, ids, accountIds),
    names,
  }, { lock: true, accountAddresses: options.accountPlans ? onRecord.filter((address) => !shared.has(address)) : [] });
}

/**
 * One enquiry and what hangs off it, locked: a lone enquiry, or one of a
 * person the venue keeps that never became a booking. For the kept person,
 * `writers` is them (their chain): their words on its proposals go with it,
 * and nothing is reworded. Its addresses count only where no live person at
 * the venue holds them, so a kept person's guest lead stays theirs. A kept
 * person's enquiry is read with `lock: false`: the person's own erasure
 * attempt has locked all of theirs already, in order, and locking again
 * here would take a row met since out of that order.
 */
export async function findEnquiryRecords(
  tx: PeopleTx,
  enquiry: EnquiryRef,
  options: { readonly reword: boolean; readonly writers?: readonly string[]; readonly lock?: boolean },
): Promise<ErasureRecords> {
  const sentFrom = addresses([enquiry.email, enquiry.guestEmail]);
  const held = await heldByOthers(tx, enquiry.venueId, [], sentFrom);
  return around(tx, {
    venueId: enquiry.venueId,
    ids: [],
    writers: options.writers ?? [],
    phones: options.reword && enquiry.guestPhone !== null
      ? await withoutOthersPhones(tx, enquiry.venueId, [], [enquiry.guestPhone])
      : [],
    addresses: sentFrom.filter((address) => !held.has(address)),
    enquiries: [enquiry],
    accountIds: [],
    householdIds: [],
    sharedHouseholdIds: [],
    handedOver: [],
    names: options.reword
      ? await withoutOthersNames(tx, enquiry.venueId, [], namesToErase([enquiry.name, enquiry.guestName, enquiry.email, enquiry.guestEmail]))
      : [],
  }, { lock: options.lock ?? true });
}

/** Why the records must be kept, or null when they can go. */
export async function keptRecord(tx: PeopleTx, records: ErasureRecords): Promise<ErasureRefusal | null> {
  const enquiryIds = records.enquiries.map((row) => row.id);
  const [booked] = await tx.select({ id: bookings.id }).from(bookings).where(allOf(
    ownBookings(enquiryIds, records.guardEventIds, records.dealEventIds),
    isNull(bookings.deletedAt),
    or(eq(bookings.kind, "ink"), allOf(eq(bookings.kind, "hold"), eq(bookings.status, "active"))) ?? sql`false`,
  )).limit(1);
  if (booked !== undefined) return "has_booking";
  const [contract] = await tx.select({ id: proposalContractVersions.id }).from(proposalContractVersions)
    .where(among(proposalContractVersions.proposalId, records.proposalIds)).limit(1);
  if (contract !== undefined) return "has_contract";
  // Money the venue took, taken back or not: the record is kept for its books.
  const [payment] = await tx.select({ id: payments.id }).from(payments)
    .where(among(payments.proposalId, records.proposalIds)).limit(1);
  if (payment !== undefined) return "has_contract";
  const [deposit] = await tx.select({ id: proposalDepositRequests.id }).from(proposalDepositRequests)
    .where(or(among(proposalDepositRequests.proposalId, records.proposalIds), among(proposalDepositRequests.eventId, records.guardEventIds)))
    .limit(1);
  return deposit === undefined ? null : "has_contract";
}

function later(...times: readonly (Date | null | undefined)[]): Date | null {
  let latest: Date | null = null;
  for (const time of times) {
    if (time instanceof Date && (latest === null || time > latest)) latest = time;
  }
  return latest;
}

/** Of one kind of thing a note can be on: those that are about them. */
interface AboutThem {
  readonly theirs: readonly string[];
  /** Of those, the ones that go with them, or are cleared. The venue keeps the rest. */
  readonly going: readonly string[];
}

/** Every kind of thing a note can be on (services/note-links.ts), and those of
 *  each that are about them. Both readings below are made from this one list,
 *  so a new kind of link is asked for here before either can pass it over: it
 *  is neither missed nor taken for one about them alone. */
function thingsAboutThem(
  records: ErasureRecords,
  nearby: Omit<WorkRecords, "proposalIds">,
  leftEventIds: readonly string[] = [],
): Readonly<Record<NoteLinkKind, AboutThem>> {
  const enquiryIds = records.enquiries.map((row) => row.id);
  return {
    contact: { theirs: records.ids, going: records.ids },
    organisation: { theirs: records.accountIds, going: records.householdIds },
    enquiry: { theirs: enquiryIds, going: enquiryIds },
    deal: { theirs: [...records.dealIds, ...nearby.dealIds], going: [] },
    event: { theirs: [...records.eventIds, ...nearby.eventIds], going: leftEventIds },
    booking: { theirs: [...records.bookingIds, ...nearby.bookingIds], going: [] },
  };
}

/**
 * The calls and notes about anything of theirs, by whichever of the things
 * they are on: the person and the records merged into them, their enquiries,
 * their households and the organisations they lead, and the deals, events and
 * bookings, theirs and the nearby ones.
 */
function theirNotes(records: ErasureRecords, nearby: Omit<WorkRecords, "proposalIds"> = records.nearby): SQL {
  const things = thingsAboutThem(records, nearby);
  return or(...NOTE_LINK_KINDS.map((kind) => among(NOTE_ON[kind].link, things[kind].theirs))) ?? sql`false`;
}

/**
 * Of those, the ones about nothing the venue keeps: on them, on an enquiry
 * that goes or on their own household (whose notes are cleared), and on
 * nothing else. They go with what they were about, as the notes on the
 * person's own record do; and a note has to be on something (migration
 * activity_notes_anywhere), so the enquiry could not go before them. Asked
 * again once the enquiries have gone, with the events that leaves to nobody
 * (eventsLeftUnused): what was on such an event alone goes too.
 */
function notesOnlyAboutThem(records: ErasureRecords, leftEventIds: readonly string[] = []): SQL {
  const things = thingsAboutThem(records, records.nearby, leftEventIds);
  return allOf(
    ...NOTE_LINK_KINDS.map((kind) => or(isNull(NOTE_ON[kind].link), among(NOTE_ON[kind].link, things[kind].going)) ?? sql`false`),
    theirNotes(records),
  );
}

/** The kinds of note that are contact with somebody. The rest are the team's
 *  own words about them, as an edit to their record is, and are none. */
const CONTACT_KINDS = ["call", "email", "meeting"] as const satisfies readonly ActivityType[];

/** Whether a note of this kind (activities.type) is contact: for the last
 *  contact here, and for who the 24-month pass looks at (people-retention.ts).
 *  A deal's notes are not asked: each has always counted, whatever its kind. */
export function inTouchKind(kind: SQLWrapper): SQL {
  return inArray(kind, [...CONTACT_KINDS]);
}

/**
 * The last time we were in touch about anything of theirs: the People Book's
 * last contact (or the record's creation), and every enquiry, deal and note on
 * one, call, email or meeting kept on anything else, proposal (made, changed
 * or sent), client comment or answer, and Diary booking of theirs, or of a
 * deal made from their enquiry that another live person now leads. A staff
 * edit to the person's own record is not contact and does not count, nor does
 * a remark kept on them or on anything of theirs but a deal, nor anything
 * done with what was theirs once and was given on (givenOn). Being let in to
 * an event's page is not contact by itself, but the event is, until its day:
 * nobody loses the page of an event they are still planning, or have just
 * been at, because the venue wrote to them somewhere else.
 */
export async function lastInTouch(tx: PeopleTx, records: ErasureRecords): Promise<Date | null> {
  const enquiryIds = records.enquiries.map((row) => row.id);
  // A deal another live person leads that was made from their enquiry is
  // contact about it too: work on it keeps the enquiry and its person.
  const nearNow = (of: keyof WorkRecords): readonly string[] => records.nearby[of].filter((id) => !records.givenOn[of].includes(id));
  const dealIds = [...records.dealIds, ...nearNow("dealIds")];
  const proposalIds = [...records.proposalIds, ...nearNow("proposalIds")];
  const bookingIds = [...records.bookingIds, ...nearNow("bookingIds")];
  const [person] = records.ids.length === 0 ? [] : await tx.select({ contact: max(contacts.lastContactAt), made: max(contacts.createdAt) })
    .from(contacts).where(inArray(contacts.id, [...records.ids]));
  const [asked] = enquiryIds.length === 0 ? [] : await tx.select({ made: max(enquiries.createdAt), changed: max(enquiries.updatedAt) })
    .from(enquiries).where(inArray(enquiries.id, enquiryIds));
  const [deal] = dealIds.length === 0 ? [] : await tx.select({ made: max(opportunities.createdAt), changed: max(opportunities.updatedAt) })
    .from(opportunities).where(inArray(opportunities.id, dealIds));
  const [note] = await tx.select({ made: max(activities.createdAt) }).from(activities)
    .where(or(
      among(activities.opportunityId, dealIds),
      allOf(inTouchKind(activities.type), theirNotes(records, { dealIds: [], eventIds: nearNow("eventIds"), bookingIds: nearNow("bookingIds") })),
    ));
  const [proposal] = proposalIds.length === 0 ? [] : await tx.select({
    made: max(proposals.createdAt), changed: max(proposals.updatedAt), sent: max(proposals.sentAt),
  }).from(proposals).where(inArray(proposals.id, proposalIds));
  const [answer] = proposalIds.length === 0 ? [] : await tx.select({ made: max(proposalComments.createdAt) })
    .from(proposalComments).where(inArray(proposalComments.proposalId, proposalIds));
  const [booking] = bookingIds.length === 0 ? [] : await tx.select({ made: max(bookings.createdAt), changed: max(bookings.updatedAt) })
    .from(bookings).where(inArray(bookings.id, bookingIds));
  const [letIn] = records.addresses.length === 0 ? [] : (await tx.execute<{ until: string | null }>(sql`
    select max(coalesce(le."ends_at", le."starts_at"))::text as "until"
    from "event_participants" as li join "events" as le on le."id" = li."event_id"
    where li."venue_id" = ${records.venueId} and li."removed_at" is null and ${goesAhead("le")}
      and ${letInUnder("li", textArray(records.addresses))}`)).rows;
  return later(
    letIn === undefined || letIn.until === null ? null : new Date(letIn.until),
    person?.contact, person?.made, asked?.made, asked?.changed, deal?.made, deal?.changed, note?.made,
    proposal?.made, proposal?.changed, proposal?.sent, answer?.made, booking?.made, booking?.changed,
  );
}

// ---------------------------------------------------------------------------
// Taking their names out of kept text
// ---------------------------------------------------------------------------

interface Reword {
  readonly table: string;
  /** Column name → its length limit (null for text). */
  readonly columns: Readonly<Record<string, number | null>>;
  readonly where: SQL;
  /** Columns that hold only a name (an event's client, a message's author,
   *  whoever asked for something): one of their full names there, in any case
   *  and spacing, becomes "Erased". Fields a client typed are found by the elsewhere
   *  search, whose casing joins the names. */
  readonly nameOnly?: readonly string[];
  /** A row a form edits from the revision it read (a supplier arrival): the
   *  revision counted on, and when it changed set, with the words, so a form
   *  opened before the erasure is refused rather than saving them back. */
  readonly revision?: { readonly counter: string; readonly changedAt: string };
}

/** Rewrites the columns of each matching row without the names, row by row;
 *  returns the ids of the rows that changed. FOR NO KEY UPDATE: only text
 *  changes, so a foreign-key insert that references the row (an
 *  acknowledgement of a change, a new message in a thread) is not held up. */
async function reword(tx: PeopleTx, target: Reword, names: readonly string[]): Promise<readonly string[]> {
  if (names.length === 0) return [];
  const columns = Object.keys(target.columns);
  const picked = sql.join(columns.map((column) => sql.identifier(column)), sql`, `);
  const found = await tx.execute(
    sql`select "id", ${picked} from ${sql.identifier(target.table)} where ${target.where} for no key update`,
  );
  const changed: string[] = [];
  for (const row of found.rows) {
    const sets: SQL[] = [];
    for (const column of columns) {
      const before = row[column];
      if (typeof before !== "string") continue;
      const after = target.nameOnly?.includes(column) === true && isOnlyName(before, names) ? ERASED_TEXT : withoutNames(before, names);
      if (after === null || after === before) continue;
      const limit = target.columns[column] ?? null;
      sets.push(sql`${sql.identifier(column)} = ${limit === null ? after : after.slice(0, limit)}`);
    }
    if (sets.length === 0) continue;
    if (target.revision !== undefined) {
      const counter = sql.identifier(target.revision.counter);
      sets.push(sql`${counter} = ${counter} + 1`, sql`${sql.identifier(target.revision.changedAt)} = now()`);
    }
    const id = String(row["id"]);
    await tx.execute(sql`update ${sql.identifier(target.table)} set ${sql.join(sets, sql`, `)} where "id" = ${id}::uuid`);
    changed.push(id);
  }
  return changed;
}

/** Their names out of every text of each version sent (title, message,
 *  summaries, quote lines, the occasion), with the version's digest made
 *  again, and each text within its length, so that the proposal can still be
 *  opened: the digest is the version's identity for a contract or a deposit,
 *  and neither exists on these (keptRecord refused them; withoutAgreements
 *  leaves out another person's). Returns the proposals whose versions changed. */
async function rewordVersions(tx: PeopleTx, proposalIds: readonly string[], names: readonly string[]): Promise<readonly string[]> {
  if (names.length === 0 || proposalIds.length === 0) return [];
  const versions = await tx.select({ id: proposalVersions.id, proposalId: proposalVersions.proposalId, payload: proposalVersions.payload })
    .from(proposalVersions).where(inArray(proposalVersions.proposalId, [...proposalIds])).for("no key update");
  const changed = new Set<string>();
  for (const version of versions) {
    const payload = readableProposalVersion(version.payload, deepWithoutNames(version.payload, names));
    if (payload === version.payload) continue;
    await tx.update(proposalVersions).set({ payload, sourceHash: proposalVersionPayloadDigest(payload) })
      .where(eq(proposalVersions.id, version.id));
    changed.add(version.proposalId);
  }
  return [...changed];
}

// ---------------------------------------------------------------------------
// Removing a set of enquiries and what hangs off them
// ---------------------------------------------------------------------------

/**
 * Deletes the enquiries and everything that copies what the client wrote,
 * and takes the names out of the rows the venue keeps. For a kept person's
 * enquiries nothing is reworded, an event the join made for an enquiry
 * gone loses the name it copied from one removed here (unnameLeftEvents), and
 * a note left on what stays of an enquiry is put on the person (notesToKeep).
 * The caller has found the records with this transaction and checked
 * keptRecord.
 */
export async function removeEnquiryRecords(tx: PeopleTx, records: ErasureRecords): Promise<RemovedCounts> {
  const { venueId, names, nearby } = records;
  const enquiryIds = records.enquiries.map((row) => row.id);

  // What the client wrote on their proposals goes, unless it was signed with
  // an address another live person holds: that is the other person's, kept
  // without the erased person's name.
  const onTheirs = await tx.select({ id: proposalComments.id, authorEmail: proposalComments.authorEmail })
    .from(proposalComments)
    .where(allOf(among(proposalComments.proposalId, records.proposalIds), eq(proposalComments.authorType, "client")));
  const others = await heldByOthers(tx, venueId, records.writers, addresses(onTheirs.map((row) => row.authorEmail)));
  const signedByOther = (row: { readonly authorEmail: string | null }): boolean =>
    row.authorEmail !== null && others.has(row.authorEmail.trim().toLowerCase());
  const commentIds = onTheirs.filter((row) => !signedByOther(row)).map((row) => row.id);
  const othersComments = onTheirs.filter(signedByOther).map((row) => row.id);

  // Their answers on proposals that are not theirs (findAnswersElsewhere),
  // found and locked with the rest.
  const { signedElsewhere, signedAsThem } = records.elsewhere;
  const elsewhereProposalIds = records.elsewhere.proposalIds;

  // Their copies in the change feed go first (each change's notices go with
  // it), then the notices of a proposal without an event.
  const changeCopies = await tx.delete(eventPlanChanges).where(allOf(
    eq(eventPlanChanges.venueId, venueId),
    or(
      allOf(eq(eventPlanChanges.sourceKind, "proposal_comment"), among(eventPlanChanges.sourceId, commentIds)),
      allOf(eq(eventPlanChanges.sourceKind, "proposal_response"), among(eventPlanChanges.sourceId, records.proposalIds)),
    ) ?? sql`false`,
  )).returning({ id: eventPlanChanges.id });
  const proposalNotices = await tx.delete(eventPlanNotifications).where(allOf(
    eq(eventPlanNotifications.venueId, venueId),
    isNull(eventPlanNotifications.changeId),
    isNull(eventPlanNotifications.eventId),
    among(eventPlanNotifications.actionPath, records.proposalIds.map((id) => `/dashboard?view=proposals&proposal=${id}`)),
  )).returning({ id: eventPlanNotifications.id });
  const comments = commentIds.length === 0 ? [] : await tx.delete(proposalComments)
    .where(inArray(proposalComments.id, [...commentIds]))
    .returning({ id: proposalComments.id });
  const anonymised = signedElsewhere.length === 0 ? [] : await tx.update(proposalComments)
    .set({ authorName: null, authorEmail: null })
    .where(inArray(proposalComments.id, signedElsewhere.map((row) => row.id)))
    .returning({ id: proposalComments.id });

  // A status note written from the share link quotes the client; staff notes
  // stay, without the names.
  await tx.update(proposalStatusHistory).set({ note: null }).where(allOf(
    among(proposalStatusHistory.proposalId, records.proposalIds),
    isNull(proposalStatusHistory.changedBy),
    isNotNull(proposalStatusHistory.note),
  ));
  const accepted = await tx.update(proposals).set({ acceptedName: null }).where(allOf(
    among(proposals.id, records.proposalIds),
    isNotNull(proposals.acceptedName),
  )).returning({ id: proposals.id });
  // The client's share links stop working: the page they open is theirs.
  await tx.update(proposalShareTokens).set({ revokedAt: sql`now()` }).where(allOf(
    among(proposalShareTokens.proposalId, records.proposalIds),
    isNull(proposalShareTokens.revokedAt),
  ));

  // What the team kept about them alone, before the names are taken out of
  // the rest and before the enquiries it is on go.
  const notes = await tx.delete(activities).where(notesOnlyAboutThem(records)).returning({ id: activities.id });

  const receipts = await tx.delete(emailSends).where(receiptsFor(enquiryIds)).returning({ id: emailSends.id });
  const enquiryNotices = await removeEnquiryNotices(tx, records);

  // The rows the venue keeps, theirs and the nearby ones another live person
  // holds, without the names.
  const dealIds = [...records.dealIds, ...nearby.dealIds];
  const workProposalIds = [...records.proposalIds, ...nearby.proposalIds];
  const proposalIds = distinct([...workProposalIds, ...elsewhereProposalIds]);
  const eventIds = [...records.eventIds, ...nearby.eventIds];
  const bookingIds = [...records.bookingIds, ...nearby.bookingIds];
  const touchesWork = or(among(eventPlanChanges.eventId, eventIds), among(eventPlanChanges.proposalId, proposalIds)) ?? sql`false`;
  /** The rows of the table whose column is a handoff pack compiled for
   *  their events or their layouts. */
  const packs = (table: string, column: string): SQL => eventIds.length + records.layoutIds.length === 0 ? sql`false`
    : sql`${sql.identifier(table)}.${sql.identifier(column)} in (
      select hp."id" from "handoff_packs" as hp
      where ${or(among(sql`hp."event_id"`, eventIds), among(sql`hp."config_id"`, records.layoutIds)) ?? sql`false`})`;
  // The requests about those bookings and events, and their steps. The name of whoever asked, or took a step, is theirs
  // only where that was a client: a colleague of the same name keeps their own.
  const requestsAbout = or(among(requests.bookingId, bookingIds), among(requests.eventId, eventIds)) ?? sql`false`;
  const stepsAbout = bookingIds.length + eventIds.length === 0 ? sql`false` : sql`"request_status_history"."request_id" in (
    select rq."id" from "requests" as rq where ${or(among(sql`rq."booking_id"`, bookingIds), among(sql`rq."event_id"`, eventIds)) ?? sql`false`})`;
  const kept: Reword[] = [
    { table: "opportunities", columns: { title: 200, next_action: 500 }, where: among(opportunities.id, dealIds) },
    { table: "opportunity_status_history", columns: { note: null }, where: among(opportunityStatusHistory.opportunityId, dealIds) },
    // Every note of the venue that holds their name, as well as those on anything of theirs.
    { table: "activities", columns: { body: null }, where: or(theirNotes(records), notesNaming(venueId, names)) ?? sql`false` },
    { table: "proposals", columns: { title: 200, accepted_name: 200 }, where: among(proposals.id, proposalIds) },
    { table: "proposal_comments", columns: { body: null },
      where: allOf(among(proposalComments.proposalId, workProposalIds), eq(proposalComments.authorType, "staff")) },
    // A client's words on a proposal that is not theirs (another person's
    // deal from their enquiry, or one they answered on): an acceptance's
    // approval note carries the name they typed, with or without an address.
    { table: "proposal_comments", columns: { author_name: 200, body: null },
      where: allOf(among(proposalComments.proposalId, [...nearby.proposalIds, ...elsewhereProposalIds]), eq(proposalComments.authorType, "client")) },
    { table: "proposal_comments", columns: { author_name: 200, body: null }, where: among(proposalComments.id, [...othersComments, ...signedAsThem]) },
    { table: "proposal_status_history", columns: { note: null }, where: among(proposalStatusHistory.proposalId, proposalIds) },
    { table: "bookings", columns: { title: 200, notes: null, next_action: 500 }, where: among(bookings.id, bookingIds) },
    // The note staff type on a Diary transition (a release, a hold put back).
    { table: "booking_status_history", columns: { note: null }, where: among(bookingStatusHistory.bookingId, bookingIds) },
    // Who to ring for a supplier on the day, and the office's note about
    // them, on those bookings (free text that can name the client). The
    // supplier's name, times and door, and the names of the staff who marked
    // the door, stay as the venue's record (Blake, 12 November 2026). Held
    // after the bookings, as every arrival writer takes them.
    { table: "booking_supplier_arrivals", columns: { contact: 160, note: 500 }, where: among(bookingSupplierArrivals.bookingId, bookingIds),
      revision: { counter: "revision", changedAt: "updated_at" } },
    // Requests, conversations and acknowledgements about those bookings and events.
    { table: "requests", columns: { detail: null, outcome_note: null }, where: requestsAbout },
    { table: "requests", columns: { requested_by_name: 160 }, nameOnly: ["requested_by_name"],
      where: allOf(requestsAbout, inArray(requests.requestedByRole, [...CLIENT_SIDE_ROLES])) },
    { table: "request_status_history", columns: { note: null }, where: stepsAbout },
    { table: "request_status_history", columns: { actor_name: 160 }, nameOnly: ["actor_name"],
      where: allOf(stepsAbout, inArray(requestStatusHistory.actorRole, [...CLIENT_SIDE_ROLES])) },
    // On the day: issues logged and tasks done, on those events.
    { table: "event_day_issues", columns: { title: 180, detail: null, escalation_note: null }, where: among(sql`"event_day_issues"."event_id"`, eventIds) },
    { table: "task_completion_events", columns: { note: null }, where: among(sql`"task_completion_events"."event_id"`, eventIds) },
    { table: "threads", columns: { title: 160 }, where: or(among(threads.bookingId, bookingIds), among(threads.eventId, eventIds)) ?? sql`false` },
    { table: "messages", columns: { author_name: 160, body: 2000 }, nameOnly: ["author_name"],
      where: bookingIds.length + eventIds.length === 0 ? sql`false` : sql`"messages"."thread_id" in (
        select th."id" from "threads" as th where ${or(among(sql`th."booking_id"`, bookingIds), among(sql`th."event_id"`, eventIds)) ?? sql`false`})` },
    { table: "event_plan_change_acknowledgements", columns: { note: null }, where: among(eventPlanChangeAcknowledgements.eventId, eventIds) },
    // A handoff pack compiled for those events or layouts, and what it holds:
    // the BEO (the event's name and notes), its tasks (access and phase
    // notes) and the diffs between its versions.
    { table: "handoff_packs", columns: { summary: null, source_label: 200 }, where: packs("handoff_packs", "id") },
    { table: "beo_documents", columns: { title: 200, body: null }, where: packs("beo_documents", "handoff_pack_id") },
    { table: "ops_tasks", columns: { title: 240, detail: null }, where: packs("ops_tasks", "handoff_pack_id") },
    { table: "snapshot_diffs", columns: { summary: null }, where: packs("snapshot_diffs", "handoff_pack_id") },
    { table: "events", columns: { name: 200, client_name: 200, notes: null }, where: among(events.id, eventIds), nameOnly: ["client_name"] },
    // A layout variant staff made for those events, and the day's status
    // lines (a task's move quotes its title). Neither is ever updated, only
    // added to, so no writer holds one while it waits for the event.
    { table: "layout_variants", columns: { name: 160, notes: null }, where: among(sql`"layout_variants"."event_id"`, eventIds) },
    { table: "ops_status_updates", columns: { message: null }, where: among(sql`"ops_status_updates"."event_id"`, eventIds) },
    { table: "event_phases", columns: { notes: null }, where: among(eventPhases.eventId, eventIds) },
    // A client's change is labelled with the name they gave; a member of
    // staff's label stays, as theirs.
    { table: "event_plan_changes", columns: { actor_label: 160, title: 180, summary: null, before_summary: null, after_summary: null },
      where: allOf(eq(eventPlanChanges.venueId, venueId), eq(eventPlanChanges.actorRole, "client"), touchesWork) },
    { table: "event_plan_changes", columns: { title: 180, summary: null, before_summary: null, after_summary: null },
      where: allOf(eq(eventPlanChanges.venueId, venueId), ne(eventPlanChanges.actorRole, "client"), touchesWork) },
    // Notices of those events and changes, those that link to the proposal's
    // desk or a Diary booking, and the Diary's own that name them: a notice of
    // one hold also says the title of the booking that went, moved back or
    // stands over it, and no id in it points there.
    { table: "event_plan_notifications", columns: { title: 180, body: 1000 },
      where: allOf(
        eq(eventPlanNotifications.venueId, venueId),
        or(
          among(eventPlanNotifications.eventId, eventIds),
          proposalIds.length === 0 ? sql`false` : sql`${outerColumn(eventPlanNotifications.changeId)} in (
            select copy."id" from "event_plan_changes" as copy where ${among(sql`copy."proposal_id"`, proposalIds)})`,
          holdsAnyId(eventPlanNotifications.actionPath, [...bookingIds, ...proposalIds]),
          diaryNoticesNaming(names),
        ) ?? sql`false`,
      ) },
  ];
  const changed = new Set<string>(anonymised.map((row) => `proposal_comments:${row.id}`));
  for (const target of kept) for (const id of await reword(tx, target, names)) changed.add(`${target.table}:${id}`);
  // The version sent to a client is its identity for a contract or deposit;
  // another person's proposal with one keeps its versions as they are.
  const reversioned = await rewordVersions(tx, [...records.proposalIds, ...await withoutAgreements(tx, nearby.proposalIds)], names);
  for (const id of await eraseDecisionReasons(tx, records, names)) changed.add(`decisions:${id}`);
  for (const id of await erasePaymentWords(tx, venueId, names)) changed.add(`payments:${id}`);
  for (const id of await eraseSignatureWords(tx, venueId, names)) changed.add(`signature_notes:${id}`);
  for (const id of await eraseConfirmationReasons(tx, records, names)) changed.add(`booking_confirmations:${id}`);
  for (const key of await rewordLayouts(tx, records, names)) changed.add(key);
  for (const key of await rewordReviewMessages(tx, venueId, names)) changed.add(key);
  for (const id of await rewordChangedLines(tx, venueId, names)) changed.add(`sheet_line_changes:${id}`);
  for (const id of await rewordGangwayNotes(tx, venueId, names)) changed.add(`gangway_decisions:${id}`);
  // Every night the venue closed, whoever's booking it was: a colleague's words about a broken chair can name them.
  // Photographs go from their own bookings alone, and stay when only a kept person's old enquiry goes: that erases nobody.
  const pictured = ofAKeptPerson(records) ? [] : records.bookingIds;
  for (const key of await eraseFromNights(tx, { venueId, names, bookingIds: pictured })) changed.add(key);
  const eventPages = await removeFromEventPages(tx, records);
  const retitled = [...changed].flatMap((key) => (key.startsWith("proposals:") ? [key.slice("proposals:".length)] : []));
  const staying = await notesToKeep(tx, records);

  // The names (and the addresses a live writer names by when a name is
  // blank) as the rows held them when removed (the person's own erasure
  // attempt holds each of their enquiries FOR UPDATE).
  const deleted = enquiryIds.length === 0 ? [] : await tx.delete(enquiries)
    .where(inArray(enquiries.id, enquiryIds))
    .returning({ id: enquiries.id, name: enquiries.name, email: enquiries.email });
  // An event made for an enquiry that has gone, with nothing left on it but notes: nobody has a reason to open it
  // again, and no later erasure finds it. What the team kept on it alone goes with the enquiry it was about, and what
  // is on somebody or something else as well stays there and comes off the event.
  const left = await eventsLeftUnused(tx, records);
  const leftNotes = left.length === 0 ? [] : await tx.delete(activities).where(notesOnlyAboutThem(records, left)).returning({ id: activities.id });
  for (const note of leftNotes) changed.delete(`activities:${note.id}`);
  if (staying.noteIds.length > 0) {
    await tx.update(activities).set({ contactId: staying.personId }).where(inArray(activities.id, [...staying.noteIds]));
  }
  if (left.length > 0) await tx.update(activities).set({ eventId: null }).where(inArray(activities.eventId, [...left]));
  // A kept person's spare enquiries go with nothing reworded. After the reword above (which a kept person's
  // removal skips): what was copied, exactly, from a removed enquiry's name leaves the events made from it, in
  // each event's maker's form, a name the reword does not read as a full name among it.
  const unnamed = await unnameLeftEvents(tx, records, deleted, ofAKeptPerson(records) ? left : []);

  // A lead has no venue. Its address is one of theirs, or one their deleted
  // enquiries were sent from, that no other live person here holds; another
  // enquiry anywhere still using it keeps it. A public enquiry writes its
  // lead under the same lock, so one sent from the address meanwhile either
  // finishes first and is seen, or writes its lead after this.
  const sentFrom = addresses(records.enquiries.flatMap((row) => [row.email, row.guestEmail]));
  const leadsHeld = await heldByOthers(tx, venueId, records.ids, sentFrom);
  const leadAddresses = distinct([...records.addresses, ...sentFrom.filter((address) => !leadsHeld.has(address))]);
  for (const address of [...leadAddresses].sort()) await lockGuestLead(tx, address);
  // The inner table is aliased, the outer column named in full.
  const leads = leadAddresses.length === 0 ? [] : await tx.delete(guestLeads)
    .where(allOf(
      inArray(lower(guestLeads.email), [...leadAddresses]),
      sql`not exists (
        select 1 from "enquiries" as other
        where lower(other."email") = lower(${outerColumn(guestLeads.email)})
          or lower(other."guest_email") = lower(${outerColumn(guestLeads.email)})
      )`,
    ))
    .returning({ id: guestLeads.id });

  return {
    enquiries: deleted.length,
    guestLeads: leads.length,
    emailReceipts: receipts.length + eventPages.letters,
    comments: comments.length,
    changeCopies: changeCopies.length,
    notes: notes.length + leftNotes.length,
    notices: proposalNotices.length + enquiryNotices,
    proposals: distinct([...accepted.map((row) => row.id), ...retitled, ...reversioned]).length,
    eventPages: eventPages.removed,
    reworded: changed.size + unnamed.length + eventPages.unnamed,
  };
}

/** Whether the records are only the enquiries, never a booking, of a person
 *  the venue keeps (findEnquiryRecords with the person as writers): their
 *  names stay on what is kept, so nothing is reworded. */
function ofAKeptPerson(records: ErasureRecords): boolean {
  return records.ids.length === 0 && records.writers.length > 0;
}

/**
 * The notes of a kept person's enquiry that stay when it goes, read before it
 * does: on the enquiry, an event of theirs or a booking of theirs, and on
 * nobody. The enquiry was what led from the person to them. With it gone a
 * later erasure would not find them, and nothing here takes a name out, so
 * each is put on the person, where their erasure looks. From then on Sales,
 * who may read a person's notes and not those on an event or a booking
 * (NOTE_ON), reads it too. One on an event that another live person's record
 * points at too is left as it is: it may be about them. None unless the
 * records are a kept person's.
 */
async function notesToKeep(tx: PeopleTx, records: ErasureRecords): Promise<{ readonly personId: string | null; readonly noteIds: readonly string[] }> {
  if (!ofAKeptPerson(records)) return { personId: null, noteIds: [] };
  const [person] = await tx.select({ id: contacts.id }).from(contacts)
    .where(allOf(inArray(contacts.id, [...records.writers]), liveContact())).limit(1);
  if (person === undefined) return { personId: null, noteIds: [] };
  const naming = await tx.select({ id: activities.id }).from(activities).where(allOf(
    isNull(activities.contactId),
    or(
      among(activities.enquiryId, records.enquiries.map((row) => row.id)),
      among(activities.eventId, records.eventIds),
      among(activities.bookingId, records.bookingIds),
    ) ?? sql`false`,
  ));
  return { personId: person.id, noteIds: naming.map((row) => row.id) };
}

/** The name the join gives an event when its record gives none. */
const UNNAMED_EVENT = "Event";

/** Saved versions of layouts read and reworded together. One holds a whole room, about 70 KB with 150 pieces. */
const REVISIONS_AT_ONCE = 40;

/** What a look at layouts finds that has none, or none that names them. */
const NOTHING_NAMED: Pick<ErasureRecords, "pieceIds" | "revisionIds" | "halfTyped"> = { pieceIds: [], revisionIds: [], halfTyped: [] };

/** Entries of the change history read and reworded together. One can hold every piece of a room, both ways. */
const LOGGED_AT_ONCE = 20;

/** What the join of old records named an event made for an enquiry, and its
 *  client, from the enquiry's name: the name trimmed as JavaScript's trim()
 *  trims (the join's js_whitespace is that set) and cut to 200 characters (the
 *  join's left() counts characters, as Array.from does). None when the name is
 *  blank or holds an "@", or is only the number its person rang from: the
 *  join then names the event "Event" and gives it no client. */
export function joinedNameOf(enquiry: Pick<EnquiryFiledUnder, "name" | "guestPhone">): string | null {
  const trimmed = enquiry.name.trim();
  if (trimmed === "" || trimmed.includes("@") || isPhoneNumberAlone(trimmed, enquiry.guestPhone)) return null;
  return Array.from(trimmed).slice(0, 200).join("");
}

/** An enquiry's name as the live writers copy it onto an event made for it (writtenCopyOf). */
export interface WrittenCopy {
  /** The event's name when made with no occasion; null when the writers' title names nobody. */
  readonly alone: string | null;
  /** Made with an occasion, the name starts with `startsWith` and goes on; when the occasion is cut away, it is
   *  `cut`; null when the writers' title names nobody. */
  readonly withOccasion: { readonly startsWith: string } | { readonly cut: string } | null;
  /** The event's client name, or null. */
  readonly client: string | null;
}

/** An occasion no enquiry has: where the writers' title puts it shows what comes before it. */
const PROBE_OCCASION = "\u0000";

/**
 * A string as the database keeps it: the writers cut a title by UTF-16 units, so a cut can split a character in
 * two, and node-postgres writes the half left (a lone surrogate) as U+FFFD. The same as
 * String.prototype.toWellFormed (ES2024), which the packages' TypeScript library (ES2022) does not declare. With
 * the u flag a whole pair is one code point outside this range, so only a lone half matches.
 */
function asStored(text: string): string {
  return text.replace(/[\uD800-\uDFFF]/gu, "�");
}

/** The name makeEnquiryEvent gives an event it makes for this enquiry with this occasion, as stored: the writers'
 *  own seed (enquiryEventSeed) through createEventFor's own naming (eventNameOfSeed), with no day. */
function writersName(enquiry: EnquiryFiledUnder, eventType: string | null): string {
  const seed = enquiryEventSeed({ name: enquiry.name, email: enquiry.email, guestPhone: enquiry.guestPhone, eventType });
  return asStored(eventNameOfSeed({ title: seed.title, eventType: seed.eventType, startsAt: null }, "UTC").name);
}

/** The house's own name for an event with this occasion and no title, with no day. */
function untitledName(eventType: string | null): string {
  return eventNameOfSeed({ title: "", eventType, startsAt: null }, "UTC").name;
}

/**
 * What the live writers name an event they make for an enquiry of this name
 * and email, and its client. Never written out: read off the writers' own
 * functions (the title enquiryEventNaming gives, "<who> — <occasion>" cut to a
 * booking title's length, through eventNameFor, which reads a title holding
 * an email address as none; the client the name as stored, or none), by
 * naming an event with no occasion and one with a probe occasion. What follows
 * the who is the occasion the event was made with, which is not known here
 * (an event made with a new deal takes the deal's): any text there is taken
 * as part of the copy.
 */
export function writtenCopyOf(enquiry: EnquiryFiledUnder): WrittenCopy {
  const copied = enquiryEventSeed({ name: enquiry.name, email: enquiry.email, guestPhone: enquiry.guestPhone, eventType: null }).clientName;
  const client = copied === null ? null : asStored(copied);
  const alone = writersName(enquiry, null);
  if (alone === untitledName(null)) return { alone: null, withOccasion: null, client };
  const probed = writersName(enquiry, PROBE_OCCASION);
  const at = probed.indexOf(PROBE_OCCASION);
  return { alone, withOccasion: at > 0 ? { startsWith: probed.slice(0, at) } : { cut: probed }, client };
}

/** Whether an event's name holds the live writers' copy of the name: the who alone, or the who and an occasion as
 *  the writers cut it. */
export function holdsWrittenName(name: string, copy: WrittenCopy): boolean {
  if (copy.alone === null) return false;
  if (name === copy.alone) return true;
  const after = copy.withOccasion;
  if (after === null) return false;
  return "cut" in after ? name === after.cut : name.startsWith(after.startsWith) && name.length > after.startsWith.length;
}

/** An enquiry's name in both makers' forms: the join's (joinedNameOf) and the live writers' (writtenCopyOf). */
interface Copies {
  readonly joined: string | null;
  readonly written: WrittenCopy;
}

/**
 * The copies to look for on events already made. No maker copies the number
 * an enquiry is filed under any more (T-1024), but until then a guest who
 * typed their number as their name had it copied like any other, and that copy
 * must still be found: so it is looked for as a name, whatever number the
 * enquiry holds.
 */
function copiesOf(enquiry: Pick<EnquiryFiledUnder, "name" | "email">): Copies {
  const asAName: EnquiryFiledUnder = { name: enquiry.name, email: enquiry.email, guestPhone: null };
  return { joined: joinedNameOf(asAName), written: writtenCopyOf(asAName) };
}

/**
 * Who made an event for a record, as the one definition says (eventsMadeFor's made_by). An event's columns are
 * tested for a copy in its maker's form only: each maker writes only its own form, so the other maker's form on an
 * event was typed by a person, and a name typed since stays. No event is made by both today (the join records
 * nothing on the event, and never makes an event a writer made); one that were would be tested in either form,
 * since each would be a maker's copy.
 */
interface MadeByWhom {
  readonly join: boolean;
  readonly writer: boolean;
}

/** Whether a column holds the join's copy of the name (the name trimmed and cut; there is none of a blank name or one
 *  holding an "@"). */
function inJoinsForm(value: string | null, copy: Copies): boolean {
  return value !== null && copy.joined !== null && value === copy.joined;
}

/** Whether a client name holds the live writers' copy of the name (the name as stored, unless the writers copy none). */
function inWritersClient(value: string | null, copy: Copies): boolean {
  return value !== null && copy.written.client !== null && value === copy.written.client;
}

/** Whether an event's name holds a copy of the name in its maker's form. */
function holdsCopiedName(name: string, copy: Copies, by: MadeByWhom): boolean {
  return (by.join && inJoinsForm(name, copy)) || (by.writer && holdsWrittenName(name, copy.written));
}

/** Whether an event's client name holds a copy of the name in its maker's form. */
function holdsCopiedClient(client: string | null, copy: Copies, by: MadeByWhom): boolean {
  return (by.join && inJoinsForm(client, copy)) || (by.writer && inWritersClient(client, copy));
}

/** An event the pass or an edit may change, as read under the erasure's or the edit's lock on it. */
const ChangeableEvent = z.object({
  id: z.string(),
  name: z.string(),
  client_name: z.string().nullable(),
  event_type: z.string().nullable(),
  starts_at: z.union([z.date(), z.string()]).nullable(),
});
type ChangeableEvent = z.infer<typeof ChangeableEvent>;

/** The house's own name for the event with no title (eventNameFor): its occasion and the venue's day of its start,
 *  or the occasion alone. What a live writer's event is called once the copied name leaves it. */
function untitledEventName(event: ChangeableEvent, timeZone: string): string {
  return eventNameFor({ title: "", eventType: event.event_type, startsAt: event.starts_at, timeZone });
}

/** Whether the event "ev" (an alias of the statement it is used in) is made for these records of the venue
 *  (eventsMadeFor), by this maker. */
function madeIn(venueId: string, records: MadeForRecords, by: MadeBy): SQL {
  return sql`exists (select 1 from (${eventsMadeFor({ venueId: sql`${venueId}::uuid`, records })}) as "made"
    where "made"."event_id" = "ev"."id" and "made"."made_by" = ${by})`;
}

/** The venue's clock, on which an event's day is named. */
async function venueClock(tx: PeopleTx, venueId: string): Promise<string> {
  const [venue] = await tx.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  if (venue === undefined) throw new Error("The venue is missing");
  return venue.timeZone;
}

/** Writes the events' new names and client names, each row as given. Returns the events changed. */
async function renameEvents(
  tx: PeopleTx,
  changes: readonly { readonly id: string; readonly name: string; readonly client: string | null }[],
): Promise<readonly string[]> {
  if (changes.length === 0) return [];
  const rows = sql.join(changes.map((change) => sql`(${change.id}::uuid, ${change.name}::varchar, ${change.client}::varchar)`), sql`, `);
  const renamed = await tx.execute<{ id: string }>(sql`
    update "events" as "ev" set "name" = "v"."name", "client_name" = "v"."client_name"
    from (values ${rows}) as "v"("id", "name", "client_name")
    where "ev"."id" = "v"."id"
    returning "ev"."id"`);
  return renamed.rows.map((row) => row.id);
}

/** Whether any row points at the event "ev" (an alias of the statement it is
 *  used in): a row of any table with a key to the event or to one of its
 *  phases, the event's own phases and the calls and notes on it apart, read
 *  from pg_constraint as it stands (as the undo, spine_undo_joins, reads it),
 *  so a table added later counts. A note is what was said about the event and
 *  no use of it: it goes with an event nothing else is left on
 *  (eventsLeftUnused), and does not keep the name on one. */
async function pointedAtEvent(tx: PeopleTx): Promise<SQL> {
  const keys = await tx.execute<{ schema: string; table: string; column: string; toEvent: boolean }>(sql`
    select n."nspname" as "schema", t."relname" as "table", a."attname" as "column",
      c."confrelid" = '"events"'::regclass as "toEvent"
    from pg_constraint as c
    join pg_class as t on t."oid" = c."conrelid"
    join pg_namespace as n on n."oid" = t."relnamespace"
    cross join lateral unnest(c."conkey", c."confkey") as k("referencing", "referenced")
    join pg_attribute as a on a."attrelid" = c."conrelid" and a."attnum" = k."referencing"
    join pg_attribute as r on r."attrelid" = c."confrelid" and r."attnum" = k."referenced" and r."attname" = 'id'
    where c."contype" = 'f' and c."confrelid" in ('"events"'::regclass, '"event_phases"'::regclass)
      and c."conrelid" <> '"activities"'::regclass
      and not (c."conrelid" = '"event_phases"'::regclass and c."confrelid" = '"events"'::regclass)`);
  const pointing = keys.rows.map((key): SQL => {
    const from = sql`${sql.identifier(key.schema)}.${sql.identifier(key.table)} as "ref"`;
    const column = sql`"ref".${sql.identifier(key.column)}`;
    const onEvent = sql`exists (select 1 from ${from} where ${column} = "ev"."id")`;
    const onPhase = sql`exists (select 1 from ${from} where ${column} in (select ph."id" from "event_phases" as ph where ph."event_id" = "ev"."id"))`;
    return key.toEvent ? onEvent : onPhase;
  });
  return or(...pointing) ?? sql`false`;
}

/** Made for an enquiry that no longer exists: one removed here, or one that went before it. */
const GONE_ENQUIRY: MadeForRecords = { enquiry: (id) => sql`not exists (select 1 from "enquiries" as "gone" where "gone"."id" = ${id})` };

/** The records' own and nearby events. */
function eventsReached(records: ErasureRecords): readonly string[] {
  return distinct([...records.eventIds, ...records.nearby.eventIds]);
}

/** Of the records' events, those made for an enquiry that no longer exists
 *  and in no use any more: nothing points at them (pointedAtEvent), and they
 *  are no deal's or client account's own. Read after the enquiries have gone,
 *  the events being held by the removal. */
async function eventsLeftUnused(tx: PeopleTx, records: ErasureRecords): Promise<readonly string[]> {
  const reached = eventsReached(records);
  if (reached.length === 0) return [];
  const unused = await tx.execute<{ id: string }>(sql`
    select "ev"."id" from "events" as "ev"
    where "ev"."id" in (${sql.join(reached.map((id) => sql`${id}::uuid`), sql`, `)})
      and "ev"."opportunity_id" is null and "ev"."client_account_id" is null
      and (${madeIn(records.venueId, GONE_ENQUIRY, "writer")} or ${madeIn(records.venueId, GONE_ENQUIRY, "join")})
      and not (${await pointedAtEvent(tx)})`);
  return unused.rows.map((row) => row.id);
}

/**
 * An event made for an enquiry, by a live writer or by the join of old
 * records, was named, with its client, from the enquiry's name; an event made
 * for the enquiry's deal or proposal took the enquiry's name as its client
 * (eventsMadeFor finds both makers' events). Every removal of an enquiry runs
 * this after the delete, among the records' events (all of which the removal
 * holds FOR UPDATE), and after any reword by names: an erasure's reword
 * changes what it reads as a full name, and the exact copy of a name it does
 * not (one word, a word of one letter) still holds the removed name, which
 * goes as below. A kept person's enquiry that never became a booking is
 * deleted with nothing reworded, and once it is gone a later erasure of the
 * person may not find those events, so for it (`left`) the first rule applies
 * as well:
 *   - an event made for an enquiry that no longer exists, that nothing points
 *     at any more (eventsLeftUnused: no row of a table with a key to it or to
 *     one of its phases but a call or a note, and no deal or client account of
 *     its own), loses its name and its client name, whatever they hold;
 *   - one something still points at may be in use, so a name typed on it
 *     since stays: it loses its name while that holds a copy of the name of
 *     an enquiry removed here in its maker's form (the join's: the name
 *     trimmed and cut; a live writer's: writtenCopyOf; never the other
 *     maker's, which only a person can have typed there), and its client name
 *     while that is such a copy;
 *   - an event made for a deal or a proposal of the removed enquiry loses only
 *     its client name, on the same test in that event's maker's form; its own
 *     name is the deal's or the proposal's.
 * An event the join made is then named "Event", as the join names one; an
 * event a live writer made takes the house's own name for an event with no
 * title (its occasion and day, untitledEventName), computed here from the row
 * this holds, as the writers' naming is computed. The names compared are those
 * the removed rows held when removed. An edit of an enquiry's name carries the
 * copies with it (followEnquiryName), so they are what each maker wrote from
 * the name as it now stands. Returns the events changed.
 */
async function unnameLeftEvents(
  tx: PeopleTx,
  records: ErasureRecords,
  removed: readonly { readonly id: string; readonly name: string; readonly email: string | null }[],
  left: readonly string[],
): Promise<readonly string[]> {
  const reached = eventsReached(records);
  if (reached.length === 0) return [];
  const copies = removed.map(copiesOf);
  // No copy of any removed name in either maker's form, and no event nobody uses to empty: nothing changes.
  const copiesNone = copies.every((copy) => copy.joined === null && copy.written.alone === null && copy.written.client === null);
  if (copiesNone && left.length === 0) return [];
  const itsDealsAndProposals: MadeForRecords = {
    opportunity: (id) => among(id, [...records.dealIds, ...records.nearby.dealIds]),
    proposal: (id) => among(id, [...records.proposalIds, ...records.nearby.proposalIds]),
  };
  const read = await tx.execute(sql`
    select "ev"."id", "ev"."name", "ev"."client_name", "ev"."event_type", "ev"."starts_at",
      ${madeIn(records.venueId, GONE_ENQUIRY, "writer")} as "gone_by_writer",
      ${madeIn(records.venueId, GONE_ENQUIRY, "join")} as "gone_by_join",
      ${madeIn(records.venueId, itsDealsAndProposals, "writer")} as "deal_by_writer",
      ${madeIn(records.venueId, itsDealsAndProposals, "join")} as "deal_by_join"
    from "events" as "ev"
    where "ev"."id" in (${sql.join(reached.map((id) => sql`${id}::uuid`), sql`, `)})`);
  const rows = z.array(ChangeableEvent.extend({
    gone_by_writer: z.boolean(), gone_by_join: z.boolean(), deal_by_writer: z.boolean(), deal_by_join: z.boolean(),
  })).parse(read.rows);
  const timeZone = await venueClock(tx, records.venueId);
  const changes = rows.flatMap((row) => {
    const gone: MadeByWhom = { join: row.gone_by_join, writer: row.gone_by_writer };
    const forItsDeal: MadeByWhom = { join: row.deal_by_join, writer: row.deal_by_writer };
    const orphan = left.includes(row.id);
    const nameGoes = orphan || copies.some((copy) => holdsCopiedName(row.name, copy, gone));
    const clientGoes = orphan || copies.some((copy) =>
      holdsCopiedClient(row.client_name, copy, gone) || holdsCopiedClient(row.client_name, copy, forItsDeal));
    const name = !nameGoes ? row.name : row.gone_by_join ? UNNAMED_EVENT : untitledEventName(row, timeZone);
    const client = clientGoes ? null : row.client_name;
    return name === row.name && client === row.client_name ? [] : [{ id: row.id, name, client }];
  });
  return renameEvents(tx, changes);
}

/** What an enquiry is named from, as an edit reads it before and after. */
export type EnquiryNaming = EnquiryFiledUnder;

/**
 * Staff changed an enquiry's name: the copies made of the old name follow it,
 * so what the events hold stays what each maker would write from the name as
 * it now stands. Called in the edit's transaction after the enquiry row was
 * locked FOR NO KEY UPDATE and written (the writers' order: the enquiry
 * before its events), with the name and email the row held under that lock
 * and those it holds now. Only events of the enquiry's venue made for the
 * enquiry, or for a deal or a proposal made from it, by a live writer or by
 * the join (eventsMadeFor), change; they are locked FOR NO KEY UPDATE, then
 * each column changes only while it still holds a copy of the old name, so a
 * name typed since stays:
 *   - an event made for the enquiry: its name and its client name;
 *   - an event made for a deal or a proposal of the enquiry: its client name.
 * Each column is tested in its event's maker's form only (MadeByWhom). On an
 * event the join made, a copy in the join's form (the name trimmed and cut)
 * takes the new name in that form, or "Event" and no client when the join
 * would copy none. On an event a live writer made, a name in the writers' form
 * (writtenCopyOf) takes the new who and keeps what followed the old one (the
 * occasion, or what staff typed after it), cut to the column as an event is
 * named; the house's own name for an event with no title when the writers'
 * title would name nobody; and a client name in that form takes the new name
 * as the writers copy it, or none. Nothing changes when the old name gave no
 * copy in either form.
 * Since what follows the who is kept, an edit of the enquiry's occasion alone
 * carries nothing (writeEnquiryEdit calls this only when the name changes).
 * The events are locked before any is written, the lower id first, as a
 * booking moved between two events locks them: in no fixed order, the two
 * could each hold one and wait for the other. Returns the events changed.
 */
export async function followEnquiryName(
  tx: PeopleTx,
  input: { readonly enquiryId: string; readonly venueId: string; readonly from: EnquiryNaming; readonly to: EnquiryNaming },
): Promise<readonly string[]> {
  const before = copiesOf(input.from);
  if (before.joined === null && before.written.alone === null && before.written.client === null) return [];
  const joinedAfter = joinedNameOf(input.to);
  const writtenAfter = writtenCopyOf(input.to);
  const enquiryId = sql`${input.enquiryId}::uuid`;
  const forIt: MadeForRecords = { enquiry: (id) => sql`${id} = ${enquiryId}` };
  const forItsDealOrProposal: MadeForRecords = {
    opportunity: (id) => sql`${id} in (select d."id" from "opportunities" as d where d."source_enquiry_id" = ${enquiryId})`,
    proposal: (id) => sql`${id} in (select p."id" from "proposals" as p where p."enquiry_id" = ${enquiryId})`,
  };
  // Locked in id order, as erasure takes events (lockRows sorts them), so an edit and an erasure never take the
  // same events in opposite orders.
  const read = await tx.execute(sql`
    select "ev"."id", "ev"."name", "ev"."client_name", "ev"."event_type", "ev"."starts_at",
      ${madeIn(input.venueId, forIt, "writer")} as "it_by_writer",
      ${madeIn(input.venueId, forIt, "join")} as "it_by_join",
      ${madeIn(input.venueId, forItsDealOrProposal, "writer")} as "deal_by_writer",
      ${madeIn(input.venueId, forItsDealOrProposal, "join")} as "deal_by_join"
    from "events" as "ev"
    where "ev"."id" in (select "made"."event_id" from (${eventsMadeFor({
      venueId: sql`${input.venueId}::uuid`, records: { ...forIt, ...forItsDealOrProposal },
    })}) as "made")
    order by "ev"."id"
    for no key update of "ev"`);
  const rows = z.array(ChangeableEvent.extend({
    it_by_writer: z.boolean(), it_by_join: z.boolean(), deal_by_writer: z.boolean(), deal_by_join: z.boolean(),
  })).parse(read.rows);
  if (rows.length === 0) return [];
  const timeZone = await venueClock(tx, input.venueId);
  const changes = rows.flatMap((row) => {
    // The event's maker, for the enquiry (its name and client) and for any made for its deal or proposal (the client).
    const it: MadeByWhom = { join: row.it_by_join, writer: row.it_by_writer };
    const forAll: MadeByWhom = { join: row.it_by_join || row.deal_by_join, writer: row.it_by_writer || row.deal_by_writer };
    let name = row.name;
    if (it.join && inJoinsForm(row.name, before)) name = joinedAfter ?? UNNAMED_EVENT;
    else if (it.writer && holdsWrittenName(row.name, before.written)) name = writtenRename(row, before.written, input.to, timeZone);
    let client = row.client_name;
    if (forAll.join && inJoinsForm(row.client_name, before)) client = joinedAfter;
    else if (forAll.writer && inWritersClient(row.client_name, before)) client = writtenAfter.client;
    return name === row.name && client === row.client_name ? [] : [{ id: row.id, name, client }];
  });
  return renameEvents(tx, changes);
}

/**
 * An edit gave a deal or a proposal another enquiry, or took its enquiry away:
 * the client name on an event made for the record follows the record's own
 * enquiry. It was copied from the enquiry the record leaves, and that person's
 * erasure looks for it through that enquiry, so a copy left behind would never
 * be found again, and would name the wrong client on the next one's event. On
 * the event the record is on (`record.eventId`) it becomes the new enquiry's
 * name as the event's maker copies it, or none; on any other made for the
 * record, and on one that an enquiry other than the new one is on, it goes:
 * such an event is not the new client's alone. A client name typed since, which is no copy of the old
 * enquiry's in the maker's form, stays, and so does the event's own name,
 * which is the deal's or the proposal's. Called in the edit's transaction once
 * the record's new links are written, with both enquiries held FOR NO KEY
 * UPDATE (the enquiry before its events, as an edit of its name) and named as
 * they stand under that lock; the events are locked in id order, as there.
 * Returns the events changed.
 */
export async function followRecordsEnquiry(
  tx: PeopleTx,
  input: {
    readonly venueId: string;
    readonly record: { readonly kind: "opportunity" | "proposal"; readonly id: string; readonly eventId: string | null };
    readonly from: EnquiryNaming;
    readonly to: (EnquiryNaming & { readonly id: string }) | null;
  },
): Promise<readonly string[]> {
  const before = copiesOf(input.from);
  if (before.joined === null && before.written.client === null) return [];
  const forIt: MadeForRecords = { [input.record.kind]: (id: SQL) => sql`${id} = ${input.record.id}::uuid` };
  const read = await tx.execute(sql`
    select "ev"."id", "ev"."name", "ev"."client_name", "ev"."event_type", "ev"."starts_at",
      ${madeIn(input.venueId, forIt, "writer")} as "by_writer",
      ${madeIn(input.venueId, forIt, "join")} as "by_join",
      exists (select 1 from "enquiries" as "on_it"
        where "on_it"."event_id" = "ev"."id" and "on_it"."id" is distinct from ${input.to?.id ?? null}::uuid) as "another_is_on_it"
    from "events" as "ev"
    where "ev"."id" in (select "made"."event_id" from (${eventsMadeFor({ venueId: sql`${input.venueId}::uuid`, records: forIt })}) as "made")
    order by "ev"."id"
    for no key update of "ev"`);
  const rows = z.array(ChangeableEvent.extend({ by_writer: z.boolean(), by_join: z.boolean(), another_is_on_it: z.boolean() })).parse(read.rows);
  return renameEvents(tx, rows.flatMap((row) => {
    const inJoins = row.by_join && inJoinsForm(row.client_name, before);
    if (!inJoins && !(row.by_writer && inWritersClient(row.client_name, before))) return [];
    const to = row.id === input.record.eventId && !row.another_is_on_it ? input.to : null;
    const client = to === null ? null : inJoins ? joinedNameOf(to) : writtenCopyOf(to).client;
    return client === row.client_name ? [] : [{ id: row.id, name: row.name, client }];
  }));
}

/**
 * The name an edit gives an event whose name holds a live writer's copy of the
 * old name: the new who in its place, with what followed the old who kept,
 * named as an event is named (eventNameFor: trimmed and cut to the column); the
 * writers' own name for the new name with the event's occasion when the old
 * copy's occasion was cut away; the house's own name for an event with no
 * title when the writers' title would name nobody.
 */
function writtenRename(event: ChangeableEvent, before: WrittenCopy, to: EnquiryNaming, timeZone: string): string {
  const after = writtenCopyOf(to);
  if (after.alone === null) return untitledEventName(event, timeZone);
  const was = before.withOccasion;
  // A name so long that the occasion was cut away reads the same as the name alone: the event's occasion says the
  // writers named it with one.
  if (was !== null && "cut" in was && event.name === was.cut) return writersName(to, event.event_type);
  if (event.name === before.alone) return after.alone;
  const now = after.withOccasion;
  if (was !== null && "startsWith" in was && now !== null && "startsWith" in now) {
    return eventNameFor({ title: `${now.startsWith}${event.name.slice(was.startsWith.length)}`, eventType: event.event_type,
      startsAt: event.starts_at, timeZone });
  }
  return writersName(to, event.event_type);
}

/** Whether a layout's day-of contact is them: their name (as a field that is
 *  only a name, in any case), an address of theirs, or one of their phone
 *  numbers. */
function isThem(contact: unknown, names: readonly string[], phones: readonly string[]): boolean {
  if (typeof contact !== "object" || contact === null) return false;
  const field = (key: string): string => {
    const value: unknown = (contact as Record<string, unknown>)[key];
    return typeof value === "string" ? value.trim() : "";
  };
  const name = field("name");
  const email = field("email").toLowerCase();
  const phone = field("phone");
  return (name.length > 0 && (isOnlyName(name, names) || withoutNames(name, names) !== name))
    || (email.length > 0 && names.includes(email))
    || (phone.length > 0 && phones.some((theirs) => samePhone(theirs, phone)));
}

/** A layout's metadata, or a sheet's payload, without them: the day-of
 *  contact cleared when it is them, then their names out of every other text
 *  in it, at any depth (the layout's frozen name, special instructions,
 *  access notes, phase-deadline reasons, accessibility and door-schedule
 *  notes, piece notes and the sheet rows that copy them). Event details that
 *  could be opened before still can (people-erasure-documents.ts). The same
 *  document when nothing changed. */
function documentWithoutThem<T>(document: T, names: readonly string[], phones: readonly string[]): T {
  if (typeof document !== "object" || document === null || Array.isArray(document)) return document;
  const fields = document as Record<string, unknown>;
  const instructions = fields["instructions"];
  const cleared = typeof instructions === "object" && instructions !== null && !Array.isArray(instructions)
    && isThem((instructions as Record<string, unknown>)["dayOfContact"], names, phones)
    ? { ...fields, instructions: { ...(instructions as Record<string, unknown>), dayOfContact: null } }
    : fields;
  const reworded = deepWithoutNames(cleared, names);
  return (reworded === fields ? document : withReadableEventDetails(fields, reworded)) as T;
}

/**
 * What was typed on the pieces of these layouts, as the change history tells it: every change of a text that ever held
 * one of `names`, in the order they were made (halfTypedTexts). A text longer than its field holds was not typed on the
 * planner and comes as none, so no very long note is ever read here. The planner logs typing as an edit of the piece;
 * a change of any other kind, as a layout put back as it was, is nobody's typing.
 */
async function typedOnPiecesWith(tx: PeopleTx, layoutIds: readonly string[], names: readonly string[]): Promise<readonly TypedChange[]> {
  const fields = sql.join(PLAN_LISTED_TEXT_FIELDS.map((field) => sql`(${field}::text, ${PLAN_TEXT_BOUNDS[field]}::int)`), sql`, `);
  const text = (side: "before" | "after"): SQL => sql`case when char_length(changed.piece #>> array[${side}::text, listed.field]) <= listed.bound
    then changed.piece #>> array[${side}::text, listed.field] end`;
  const named = mentionPatternsInAnyCase(names).map((pattern) => sql`lower("after") like lower(${pattern})`);
  const { rows } = await tx.execute<Pick<TypedChange, keyof TypedChange>>(sql`
    with typed as (
      select ${outerColumn(actionLog.configurationId)} as "configurationId", ${outerColumn(actionLog.ordinal)}::float8 as "ordinal", ${outerColumn(actionLog.revision)} as "revision",
        case when ${outerColumn(actionLog.intent)} = 'object.update' then ${outerColumn(actionLog.submittedBy)} end as "typedBy", (extract(epoch from ${outerColumn(actionLog.recordedTs)}) * 1000)::float8 as "at",
        changed.piece ->> 'id' as "piece", listed.field as "field", ${text("before")} as "before", ${text("after")} as "after"
      from ${actionLog} cross join lateral jsonb_path_query(${outerColumn(actionLog.payload)}, '$.updated[*]') as changed(piece) cross join (values ${fields}) as listed(field, bound)
      where ${inArray(actionLog.configurationId, [...layoutIds])} and changed.piece #> array['before', listed.field] is distinct from changed.piece #> array['after', listed.field])
    select * from typed where ("configurationId", "piece", "field") in (select "configurationId", "piece", "field" from typed where ${or(...named) ?? sql`false`})
    order by "ordinal"`);
  return rows;
}

/**
 * The texts in the change history of these layouts that held one of their names half typed (halfTypedTexts). Left alone
 * are a half that is the full name of another live person, and a text that stands on its piece today: that can be
 * another guest's chair ("Ann Lee" where "Ann Leeson" was tried), and is read by hand with the rest of what stands
 * there. The history knows a new piece by an id of the page's own until its first save and never says which piece it
 * became, so for one of those the text is left while any piece of the layout says it. Read once the layouts are held,
 * as the entries are (rewordHistory).
 */
async function halfTypedIn(
  tx: PeopleTx, venueId: string, exclude: readonly string[], layoutIds: readonly string[], names: readonly string[],
): Promise<readonly HalfTypedText[]> {
  const found = names.length === 0 ? [] : halfTypedTexts(await typedOnPiecesWith(tx, layoutIds, names), names);
  if (found.length === 0) return [];
  const own = new Set(await withoutOthersNames(tx, venueId, exclude, distinct(found.map(({ half }) => half))));
  const pieces = await tx.select({ id: placedObjects.id, configurationId: placedObjects.configurationId, metadata: placedObjects.metadata })
    .from(placedObjects).where(inArray(placedObjects.configurationId, distinct(found.map(({ configurationId }) => configurationId))));
  const said = (where: string, field: PlanListedTextField, words: unknown): string => JSON.stringify([where, field, words]);
  const standing = new Set(pieces.flatMap(({ id, configurationId, metadata }) => PLAN_LISTED_TEXT_FIELDS.flatMap((field) => {
    const words = isRecord(metadata) ? metadata[ROW_KEYS[field]] : undefined;
    return [said(id, field, words), said(configurationId, field, words)];
  })));
  return found.filter(({ configurationId, piece, field, words, half }) =>
    own.has(half) && !standing.has(said(piece.startsWith("local-") ? configurationId : piece, field, words)));
}

/** Whether a row of the change history, or of the saved revisions, is one at which one of these texts stood (halvesThatStood). */
function whileHalfTyped(id: SQLWrapper, table: PgTable, at: SQL, during: "changes" | "revisions", texts: readonly HalfTypedText[]): SQL {
  const stood = JSON.stringify(texts.map((text) => ({ layout: text.configurationId, ...text[during] })));
  return sql`${id} in (select held."id" from jsonb_to_recordset(${stood}::jsonb) as stood("layout" uuid, "first" bigint, "last" bigint)
    join ${table} as held on held."configuration_id" = stood."layout" and ${at} between stood."first" and stood."last")`;
}

/**
 * The planner's change history of these layouts (action_log) without them:
 * the words of every piece that a change placed, altered or took away, and
 * the day-of contact and notes of an Event details save, in what the change
 * did and in what undoes it. The entry stays, with who made it, what kind of
 * change it was and when.
 * Found here and not with the pieces and revisions, after the layouts' rows
 * were taken in around(): an entry on its way in then has been waited for (it
 * holds its layout's row, by its key) and is found here, and no other comes in
 * until this commits. One that an open plan sends afterwards can still name them
 * (docs/operations/erasure-requests.md). The entries are taken under the
 * layout's row and in their own order, as the note retention takes them
 * (piece-note-retention.ts), so neither waits for the other in a circle.
 * Returns the entries changed, each with its layout.
 */
async function rewordHistory(
  tx: PeopleTx, layoutIds: readonly string[], names: readonly string[], halfTyped: readonly HalfTypedText[], phones: readonly string[],
): Promise<readonly { readonly id: string; readonly configurationId: string }[]> {
  const without = (side: unknown, halves: readonly HalfTypedText[]): unknown => (typeof side === "object" && side !== null && Object.hasOwn(side, "instructions")
    ? documentWithoutThem(side, names, phones) : loggedChangeWithoutNames(withoutHalfTyped(side, halves), names));
  const patterns = jsonTextPatterns(names);
  // As the saved revisions are found: by a name in the text, and where a contact stands while they have a phone to know it by.
  const theirs = [sql`${actionLog.payload}::text`, sql`${actionLog.inverse}::text`].flatMap((text) => [
    ...patterns.map((pattern) => sql`lower(${text}) like lower(${pattern})`),
    ...(phones.length === 0 ? [] : [sql`${text} like '%"dayOfContact"%'`]),
  ]);
  const found = (await tx.select({ id: actionLog.id }).from(actionLog)
    .where(allOf(inArray(actionLog.configurationId, [...layoutIds]), or(...theirs, whileHalfTyped(actionLog.id, actionLog, sql`held."ordinal"`, "changes", halfTyped)) ?? sql`false`))
    .orderBy(asc(actionLog.ordinal))).map((row) => row.id);
  const changed: { readonly id: string; readonly configurationId: string }[] = [];
  for (let from = 0; from < found.length; from += LOGGED_AT_ONCE) {
    const entries = await tx
      .select({ id: actionLog.id, configurationId: actionLog.configurationId, ordinal: actionLog.ordinal, payload: actionLog.payload, inverse: actionLog.inverse })
      .from(actionLog).where(inArray(actionLog.id, found.slice(from, from + LOGGED_AT_ONCE))).orderBy(asc(actionLog.ordinal)).for("no key update");
    for (const { id, configurationId, ordinal, ...entry } of entries) {
      const halves = halvesThatStood(halfTyped, "changes", configurationId, ordinal);
      const payload = without(entry.payload, halves);
      const inverse = without(entry.inverse, halves);
      if (payload === entry.payload && inverse === entry.inverse) continue;
      await tx.update(actionLog).set({ ...(payload === entry.payload ? {} : { payload }), ...(inverse === entry.inverse ? {} : { inverse }) }).where(eq(actionLog.id, id));
      changed.push({ id, configurationId });
    }
  }
  return changed;
}

/**
 * The layouts of their enquiries, proposals and events (their own, and those
 * around another person's deal made from their enquiry) and of an account of
 * theirs (layoutsUnderTheirAccount), the pieces placed
 * on them, the stored document of a layout kept as one (plan_documents), the
 * layout's saved revisions (a piece's note and label), its change history
 * (rewordHistory), and every event sheet
 * issued from them: a sheet freezes the layout's name and planner
 * instructions (configuration_sheet_snapshots.payload). A sheet whose
 * payload changes loses its legacy public PDF address too, which rendered the
 * old text; as the allergy-note retention does (dietary-retention.ts), it
 * keeps its source hash, which names the layout's version, not its text.
 * The rows were locked in around() as the other writers take them: the
 * layout, then the pieces and revisions that name them, then its sheets. A
 * stored document is taken here, after them: nothing else takes one without
 * its layout's row, which this has held since around().
 * The pieces of a layout kept as one document must still say what its stored
 * document says afterwards, and the document be one that can be read
 * (people-erasure-plan.ts has the rule for both). The document's digest is
 * made again with it; one that could not be read before is reworded all the
 * same and keeps its digest. When it was saved, and by whom, stay: an erasure
 * is not a save. A layout with no stored document is given none. A saved
 * revision that holds a stored document has it reworded by the same rule, and
 * so has a sheet that holds the plan as it was sent, whose digest stays, being
 * the version's name (sheetPayloadWithoutNames).
 * Each layout in which any of these changed has its count of removals
 * advanced by one, once however many of its rows changed, on the row held
 * since around(): the save of a stored document compares the count with the
 * one its copy was read at (plan-document-write.ts), and so tells that words
 * have gone since. A layout of theirs in which nothing changed is not counted,
 * and the layout's revision, its time and the note retention's own count do
 * not move.
 * Returns the rows changed; the count adds none.
 */
async function rewordLayouts(tx: PeopleTx, records: ErasureRecords, names: readonly string[]): Promise<readonly string[]> {
  if (records.layoutIds.length === 0 || (names.length === 0 && records.phones.length === 0)) return [];
  const changed: string[] = [];
  // The layouts in which any copy changed.
  const touched = new Set<string>();
  const layoutIds = [...records.layoutIds];
  const layouts = await tx.select({ id: configurations.id, name: configurations.name, metadata: configurations.metadata })
    .from(configurations).where(inArray(configurations.id, layoutIds)).for("no key update");
  for (const layout of layouts) {
    const metadata = documentWithoutThem(layout.metadata, names, records.phones);
    const name = (withoutNames(layout.name, names) ?? layout.name).slice(0, 200);
    if (metadata === layout.metadata && name === layout.name) continue;
    await tx.update(configurations).set({ name, metadata }).where(eq(configurations.id, layout.id));
    changed.push(`configurations:${layout.id}`);
    touched.add(layout.id);
  }
  const pieces = records.pieceIds.length === 0 ? [] : await tx
    .select({ id: placedObjects.id, configurationId: placedObjects.configurationId, metadata: placedObjects.metadata })
    .from(placedObjects).where(inArray(placedObjects.id, [...records.pieceIds])).for("no key update");
  // The database refuses a write to the rows of a plan kept as one document
  // unless its transaction has said which of their writers it is (the row
  // guard, lib/plan-rows-guard.ts). Said before the first piece is written,
  // for this transaction only; it changes nothing for a plan kept as rows.
  await declarePlanRowsWriter(tx, "erasure");
  for (const piece of pieces) {
    const metadata = pieceDetailsWithoutNames(piece.metadata, names);
    if (metadata === piece.metadata) continue;
    await tx.update(placedObjects).set({ metadata }).where(eq(placedObjects.id, piece.id));
    changed.push(`placed_objects:${piece.id}`);
    touched.add(piece.configurationId);
  }
  // A layout kept as one document says the same again there. Every one of
  // theirs is read: a document can name them where no piece's row does.
  const plans = await tx.select({ configurationId: planDocuments.configurationId, document: planDocuments.document })
    .from(planDocuments).where(inArray(planDocuments.configurationId, layoutIds)).orderBy(planDocuments.configurationId).for("no key update");
  for (const plan of plans) {
    const reworded = planDocumentWithoutNames(plan.document, names);
    if (reworded === null) continue;
    const { document, contentDigest } = reworded;
    await tx.update(planDocuments).set(contentDigest === null ? { document } : { document, contentDigest })
      .where(eq(planDocuments.configurationId, plan.configurationId));
    changed.push(`plan_documents:${plan.configurationId}`);
    touched.add(plan.configurationId);
  }
  // A few at a time: every save is kept, whole, and an account can have thousands.
  for (let from = 0; from < records.revisionIds.length; from += REVISIONS_AT_ONCE) {
    const revisions = await tx
      .select({ id: configurationLayoutRevisions.id, configurationId: configurationLayoutRevisions.configurationId, revision: configurationLayoutRevisions.revision, payload: configurationLayoutRevisions.payload })
      .from(configurationLayoutRevisions).where(inArray(configurationLayoutRevisions.id, records.revisionIds.slice(from, from + REVISIONS_AT_ONCE)))
      .for("no key update");
    for (const revision of revisions) {
      const typed = withoutHalfTyped(revision.payload, halvesThatStood(records.halfTyped, "revisions", revision.configurationId, revision.revision));
      const payload = planRevisionWithoutNames(typed, documentWithoutThem(typed, names, records.phones), names);
      if (payload === revision.payload) continue;
      await tx.update(configurationLayoutRevisions).set({ payload }).where(eq(configurationLayoutRevisions.id, revision.id));
      changed.push(`configuration_layout_revisions:${revision.id}`);
      touched.add(revision.configurationId);
    }
  }
  const sheets = await tx
    .select({ id: configurationSheetSnapshots.id, configurationId: configurationSheetSnapshots.configurationId, payload: configurationSheetSnapshots.payload })
    .from(configurationSheetSnapshots)
    .where(inArray(configurationSheetSnapshots.configurationId, layoutIds))
    .for("no key update");
  for (const sheet of sheets) {
    const payload = sheetPayloadWithoutNames(sheet.payload, (part) => readableSheet(part, documentWithoutThem(part, names, records.phones)), names);
    if (payload === sheet.payload) continue;
    await tx.update(configurationSheetSnapshots).set({
      payload,
      pdfUrl: null,
    }).where(eq(configurationSheetSnapshots.id, sheet.id));
    changed.push(`configuration_sheet_snapshots:${sheet.id}`);
    touched.add(sheet.configurationId);
  }
  for (const { id, configurationId } of await rewordHistory(tx, layoutIds, names, records.halfTyped, records.phones)) {
    changed.push(`action_log:${id}`);
    touched.add(configurationId);
  }
  // Words were taken out of these layouts: each one's count of removals goes
  // up by one, in this transaction, on rows it has held since around().
  if (touched.size > 0) {
    await tx.update(configurations).set({ removals: sql`${configurations.removals} + 1` }).where(inArray(configurations.id, [...touched]));
  }
  return changed;
}

/** Of the proposals, those with no contract prepared, no deposit asked for and no payment on record. */
async function withoutAgreements(tx: PeopleTx, proposalIds: readonly string[]): Promise<readonly string[]> {
  if (proposalIds.length === 0) return [];
  const contracted = await tx.select({ id: proposalContractVersions.proposalId }).from(proposalContractVersions)
    .where(inArray(proposalContractVersions.proposalId, [...proposalIds]));
  const deposited = await tx.select({ id: proposalDepositRequests.proposalId }).from(proposalDepositRequests)
    .where(inArray(proposalDepositRequests.proposalId, [...proposalIds]));
  const paid = await tx.select({ id: payments.proposalId }).from(payments)
    .where(inArray(payments.proposalId, [...proposalIds]));
  const agreed = new Set([...contracted, ...deposited, ...paid].map((row) => row.id));
  return proposalIds.filter((id) => !agreed.has(id));
}

/** The free words on another client's payment (a bank's reference, a note:
 *  "from Jane Smith's mother") are taken out whole when they name the person
 *  who goes, in capitals or not; the money stays on record. Every payment of
 *  the venue is looked through: somebody can pay for a friend's event that
 *  nothing else of theirs leads to. It is the one change the table lets
 *  anybody make (migration 0125), and only once, so the payments are held as
 *  they are read: of two erasures that meet at one, the second finds its
 *  words gone. Their own proposals with a payment keep the person
 *  (keptRecord). Returns the records changed. */
async function erasePaymentWords(tx: PeopleTx, venueId: string, names: readonly string[]): Promise<readonly string[]> {
  const mentions = mentionPatternsInAnyCase(names).flatMap((pattern) =>
    [payments.reference, payments.note].map((words) => sql`lower(${words}) like lower(${pattern})`));
  if (mentions.length === 0) return [];
  const written = await tx.select({ id: payments.id, reference: payments.reference, note: payments.note }).from(payments)
    .where(allOf(eq(payments.venueId, venueId), isNull(payments.wordsRemovedAt), or(...mentions) ?? sql`false`))
    .orderBy(payments.id).for("no key update");
  const naming = written.filter((row) => [row.reference, row.note].some((words) => namesThem(words, names))).map((row) => row.id);
  if (naming.length > 0) {
    await tx.update(payments).set({ reference: null, note: null, wordsRemovedAt: sql`now()` }).where(inArray(payments.id, naming));
  }
  return naming;
}

/** The free words beside a signature the venue wrote down on another client's
 *  agreement ("Jane Smith brought it in"), and beside one taken back: out
 *  whole when they name the person who goes, as a payment's are, and through
 *  the whole venue for the same reason. Who signed stays, as it does on the
 *  agreement itself: both are the other client's record, and their own keeps
 *  the person (keptRecord). Returns the signatures whose words went. */
async function eraseSignatureWords(tx: PeopleTx, venueId: string, names: readonly string[]): Promise<readonly string[]> {
  const patterns = mentionPatternsInAnyCase(names);
  if (patterns.length === 0) return [];
  const recorded = proposalContractSignatureNotes;
  const takenBack = proposalContractSignatureWithdrawals;
  const beside = (note: AnyColumn): SQL => or(...patterns.map((pattern) => sql`lower(${note}) like lower(${pattern})`)) ?? sql`false`;
  const naming = (written: readonly { readonly id: string; readonly note: string | null }[]): string[] =>
    written.filter(({ note }) => namesThem(note, names)).map(({ id }) => id);

  const onSignatures = naming(await tx.select({ id: recorded.signatureId, note: recorded.note }).from(recorded)
    .where(allOf(eq(recorded.venueId, venueId), beside(recorded.note)))
    .orderBy(recorded.signatureId).for("no key update"));
  if (onSignatures.length > 0) {
    await tx.update(recorded).set({ note: null, wordsRemovedAt: sql`now()` }).where(inArray(recorded.signatureId, onSignatures));
  }
  const onWithdrawals = naming(await tx.select({ id: takenBack.signatureId, note: takenBack.note }).from(takenBack)
    .where(allOf(eq(takenBack.venueId, venueId), beside(takenBack.note)))
    .orderBy(takenBack.signatureId).for("no key update"));
  if (onWithdrawals.length > 0) {
    await tx.update(takenBack).set({ note: null, wordsRemovedAt: sql`now()` }).where(inArray(takenBack.signatureId, onWithdrawals));
  }
  return [...new Set([...onSignatures, ...onWithdrawals])];
}

/** Why a booking was confirmed without all of what its venue's rule asks for
 *  (T-1116) is free text, and is taken out whole, the one change its table lets
 *  anybody make (migration 0129). On a booking pencilled from the enquiries
 *  that go it always goes: one confirmed, made provisional again and released
 *  no longer keeps the person. On any other booking of the venue, when it names
 *  them, in capitals or not: "agreed with Jane Smith's mother". When only a
 *  kept person's spare enquiries leave, none goes. What the booking was
 *  confirmed on and by whom stays, and holds no name. Returns the
 *  confirmations whose reason went. */
async function eraseConfirmationReasons(tx: PeopleTx, records: ErasureRecords, names: readonly string[]): Promise<readonly string[]> {
  const leaving = new Set(ofAKeptPerson(records) ? [] : records.enquiries.map((row) => row.id));
  const mentions = mentionPatternsInAnyCase(names).map((pattern) => sql`lower(${bookingConfirmations.exceptionReason}) like lower(${pattern})`);
  const given = await tx.select({ id: bookingConfirmations.id, reason: bookingConfirmations.exceptionReason, enquiryId: bookings.enquiryId })
    .from(bookingConfirmations)
    .innerJoin(bookings, eq(bookings.id, bookingConfirmations.bookingId))
    .where(allOf(
      eq(bookingConfirmations.venueId, records.venueId),
      isNotNull(bookingConfirmations.exceptionReason),
      or(among(bookings.enquiryId, [...leaving]), ...mentions) ?? sql`false`,
    ))
    .orderBy(bookingConfirmations.id).for("no key update", { of: bookingConfirmations });
  const erased = given.filter((row) => (row.enquiryId !== null && leaving.has(row.enquiryId)) || namesThem(row.reason, names)).map((row) => row.id);
  if (erased.length > 0) {
    await tx.update(bookingConfirmations).set({ exceptionReason: null, reasonRemovedAt: sql`now()` }).where(inArray(bookingConfirmations.id, erased));
  }
  return erased;
}

/** Words that somebody still works from, without the names; null where they name them in other letters than are on record. */
function rewordedOrGone(words: string | null, names: readonly string[]): string | null {
  const reworded = withoutNames(words, names);
  return namesThem(reworded, names) ? null : reworded;
}

/** The message that went with a move of a layout's review, on the layout and in
 *  the review's history, without the name of the person who goes: it quotes the
 *  notes of the tight gangways, and the planner works from it. The rule is a
 *  gangway note's. Every layout of the venue is looked through, and held before
 *  its history and before any changed line or decision on it, as the nightly
 *  note removal holds them. No word of the plan is among these, so its count of
 *  removals stays. Returns the records changed. */
async function rewordReviewMessages(tx: PeopleTx, venueId: string, names: readonly string[]): Promise<readonly string[]> {
  const patterns = mentionPatternsInAnyCase(names);
  if (patterns.length === 0) return [];
  const history = configurationReviewHistory;
  const mentioning = (words: AnyColumn): SQL => or(...patterns.map((pattern) => sql`lower(${words}) like lower(${pattern})`)) ?? sql`false`;
  const inHistory = tx.select({ id: history.configurationId }).from(history).where(mentioning(history.note));
  const layouts = await tx.select({ id: configurations.id, note: configurations.reviewNote }).from(configurations)
    .where(allOf(eq(configurations.venueId, venueId), or(mentioning(configurations.reviewNote), inArray(configurations.id, inHistory)) ?? sql`false`))
    .orderBy(configurations.id).for("no key update");
  if (layouts.length === 0) return [];
  const changed: string[] = [];
  for (const { id, note } of layouts) {
    if (!namesThem(note, names)) continue;
    await tx.update(configurations).set({ reviewNote: rewordedOrGone(note, names) }).where(eq(configurations.id, id));
    changed.push(`configurations:${id}`);
  }
  const moves = await tx.select({ id: history.id, note: history.note }).from(history)
    .where(allOf(inArray(history.configurationId, layouts.map(({ id }) => id)), mentioning(history.note)))
    .orderBy(history.id).for("no key update");
  for (const { id, note } of moves) {
    if (!namesThem(note, names)) continue;
    await tx.update(history).set({ note: rewordedOrGone(note, names) }).where(eq(history.id, id));
    changed.push(`configuration_review_history:${id}`);
  }
  return changed;
}

/** The note a line of an approved sheet was changed to, and why (migration
 *  0132), without the name of the person who goes: "Jane Smith at table 4" is
 *  "Erased at table 4", because the floor still sets the room by it, as it does
 *  by the notes of the plan (rewordLayouts). Named in other letters than they
 *  are on record, the words go whole, and so does a reason that names them:
 *  nobody works from that. Every change of the venue is looked through, since a
 *  colleague can name anybody. What the line was changed to, when and by whom
 *  stays, and so does the note's place among the line's notes. The approved
 *  sheet's own notes are reworded with its layout. Returns the changes. */
async function rewordChangedLines(tx: PeopleTx, venueId: string, names: readonly string[]): Promise<readonly string[]> {
  const mentions = mentionPatternsInAnyCase(names).flatMap((pattern) =>
    [sheetLineChanges.note, sheetLineChanges.why].map((words) => sql`lower(${words}) like lower(${pattern})`));
  if (mentions.length === 0) return [];
  const written = await tx.select({ id: sheetLineChanges.id, note: sheetLineChanges.note, why: sheetLineChanges.why }).from(sheetLineChanges)
    .where(allOf(eq(sheetLineChanges.venueId, venueId), or(...mentions) ?? sql`false`))
    .orderBy(sheetLineChanges.id).for("no key update");
  const changed: string[] = [];
  for (const { id, note, why } of written) {
    if (!namesThem(note, names) && !namesThem(why, names)) continue;
    await tx.update(sheetLineChanges).set({
      note: rewordedOrGone(note, names),
      why: namesThem(why, names) ? null : why,
      wordsRemovedAt: sql`now()`,
    }).where(eq(sheetLineChanges.id, id));
    changed.push(id);
  }
  return changed;
}

/** Why a tight gangway was refused, what was asked for, or a word with one that
 *  was accepted (migration 0135), without the name of the person who goes, by
 *  the same rule as a changed line's note: the floor and the planner still work
 *  from it. Every decision of the venue is looked through. What was decided,
 *  when and by whom stays. Returns the decisions. */
async function rewordGangwayNotes(tx: PeopleTx, venueId: string, names: readonly string[]): Promise<readonly string[]> {
  const mentions = mentionPatternsInAnyCase(names).map((pattern) => sql`lower(${gangwayDecisions.note}) like lower(${pattern})`);
  if (mentions.length === 0) return [];
  const written = await tx.select({ id: gangwayDecisions.id, note: gangwayDecisions.note }).from(gangwayDecisions)
    .where(allOf(eq(gangwayDecisions.venueId, venueId), or(...mentions) ?? sql`false`))
    .orderBy(gangwayDecisions.id).for("no key update");
  const changed: string[] = [];
  for (const { id, note } of written) {
    if (!namesThem(note, names)) continue;
    await tx.update(gangwayDecisions).set({ note: rewordedOrGone(note, names), wordsRemovedAt: sql`now()` }).where(eq(gangwayDecisions.id, id));
    changed.push(id);
  }
  return changed;
}

/** What lets them in to an event's own page, and what did, gone with the letter
 *  that told them; and their name off a row that is somebody else's, and off
 *  the subject of somebody else's letter about an event called by it. A person the venue keeps keeps theirs:
 *  only an old enquiry of theirs leaves. The rows are held in the order every
 *  writer of several takes them (event-participation.ts), after everything
 *  else of theirs. The addresses' own lock is not taken: it comes before an
 *  event's, and theirs are held already; a first sign-in reads these rows
 *  under a share lock, so it waits for this all the same and finds them gone
 *  (letInByAVenue, middleware/auth.ts). */
async function removeFromEventPages(tx: PeopleTx, records: ErasureRecords): Promise<{ readonly removed: number; readonly unnamed: number; readonly letters: number }> {
  if (ofAKeptPerson(records)) return { removed: 0, unnamed: 0, letters: 0 };
  const { names, venueId } = records;
  const mentions = mentionPatternsInAnyCase(names).map((pattern) => sql`lower(${eventParticipants.name}) like lower(${pattern})`);
  const theirs = letInUnder("event_participants", textArray(records.addresses));
  const found = await tx.select({ id: eventParticipants.id, eventId: eventParticipants.eventId, name: eventParticipants.name, theirs: sql<boolean>`${theirs}` })
    .from(eventParticipants)
    .where(allOf(eq(eventParticipants.venueId, venueId), or(theirs, ...mentions) ?? sql`false`))
    .orderBy(eventParticipants.id).for("update");
  const named = (row: { readonly name: string | null }): boolean => namesThem(row.name, names);
  const going = found.filter((row) => row.theirs || (named(row) && records.eventIds.includes(row.eventId))).map((row) => row.id);
  const others = found.filter((row) => !going.includes(row.id) && named(row)).map((row) => row.id);
  const letters = await forgetInvitations(tx, going);
  if (going.length > 0) await tx.delete(eventParticipants).where(inArray(eventParticipants.id, going));
  if (others.length > 0) await tx.update(eventParticipants).set({ name: null }).where(inArray(eventParticipants.id, others));
  const onTheirEvents = await tx.select({ id: eventParticipants.id }).from(eventParticipants)
    .where(allOf(eq(eventParticipants.venueId, venueId), among(eventParticipants.eventId, [...records.eventIds, ...records.nearby.eventIds])));
  const subjects = onTheirEvents.length === 0 ? [] : await tx.select({ id: emailSends.id, subject: emailSends.subject }).from(emailSends)
    .where(inArray(emailSends.idempotencyKey, onTheirEvents.map((row) => invitationKey(row.id))));
  const naming = subjects.filter((row) => namesThem(row.subject, names)).map((row) => row.id);
  if (naming.length > 0) await tx.update(emailSends).set({ subject: "" }).where(inArray(emailSends.id, naming));
  return { removed: going.length, unnamed: others.length, letters };
}

/** A decision's reason is free text the asker gave, and can only be erased
 *  whole (migration 0108). On a booking pencilled from the enquiries that go
 *  it always goes; on any other booking of their events, or of another
 *  person's deal made from their enquiry, when it names them. Nothing goes
 *  when only a kept person's spare enquiries leave. Returns the decisions
 *  whose reason went. */
async function eraseDecisionReasons(tx: PeopleTx, records: ErasureRecords, names: readonly string[]): Promise<readonly string[]> {
  const bookingIds = [...records.bookingIds, ...records.nearby.bookingIds];
  if (ofAKeptPerson(records) || bookingIds.length === 0) return [];
  const given = await tx.select({ id: decisions.id, reason: decisions.reason, enquiryId: bookings.enquiryId }).from(decisions)
    .innerJoin(bookings, eq(bookings.id, decisions.subjectId))
    .where(allOf(
      eq(decisions.venueId, records.venueId),
      eq(decisions.subjectKind, "booking"),
      inArray(decisions.subjectId, bookingIds),
      // Only those locked with the bookings; one prepared since is the
      // documented residue, never a lock taken out of order.
      among(decisions.id, records.decisionIds),
      isNotNull(decisions.reason),
    ));
  const leaving = new Set(records.enquiries.map((row) => row.id));
  const erased = given.filter((row) => (row.enquiryId !== null && leaving.has(row.enquiryId))
    || withoutNames(row.reason, names) !== row.reason).map((row) => row.id);
  if (erased.length > 0) await tx.update(decisions).set({ reason: null }).where(inArray(decisions.id, erased));
  return erased;
}

/**
 * The in-app notice of each public enquiry, written as it arrived
 * (routes/public-enquiries.ts). It holds no enquiry id: it opens with the
 * enquirer's name, address or, for a caller who gave neither, number
 * ("<shown> enquired …" or "… asked …"), at the
 * venue, links to the enquiries list, and was written within moments of the
 * enquiry. The whole opening is matched, so "Jo" never matches "Jo Smith
 * enquired", and a notice another enquiry kept here could equally have
 * written (the same name within the same minutes, a partner's from the
 * shared inbox) stays: it may be theirs. A number opens a notice only for
 * a caller who gave neither name nor address, so an enquiry that holds one
 * of those beside the number did not write it.
 */
async function removeEnquiryNotices(tx: PeopleTx, records: ErasureRecords): Promise<number> {
  const enquiryIds = records.enquiries.map((row) => row.id);
  if (enquiryIds.length === 0) return 0;
  const body = outerColumn(eventPlanNotifications.body);
  const createdAt = outerColumn(eventPlanNotifications.createdAt);
  const leaving = sql.join(enquiryIds.map((id) => sql`${id}::uuid`), sql`, `);
  let removed = 0;
  for (const enquiry of records.enquiries) {
    const openings = distinct([enquiry.guestName, enquiry.email, enquiry.guestEmail, enquiry.guestPhone].flatMap((value) => {
      const shown = value?.trim() ?? "";
      return shown.length > 0 ? [`${shown} enquired `, `${shown} asked `] : [];
    }));
    if (openings.length === 0) continue;
    const arrived = enquiry.createdAt.toISOString();
    const deleted = await tx.delete(eventPlanNotifications).where(allOf(
      eq(eventPlanNotifications.venueId, records.venueId),
      isNull(eventPlanNotifications.changeId),
      isNull(eventPlanNotifications.eventId),
      eq(eventPlanNotifications.actionPath, ENQUIRY_NOTICE_PATH),
      or(...openings.map((opening) => sql`starts_with(${eventPlanNotifications.body}, ${opening})`)) ?? sql`false`,
      sql`${eventPlanNotifications.createdAt} between ${arrived}::timestamptz - interval '1 minute'
        and ${arrived}::timestamptz + interval '10 minutes'`,
      sql`not exists (
        select 1 from "enquiries" as rival
        where rival."venue_id" = ${records.venueId} and rival."id" not in (${leaving})
          and ${createdAt} between rival."created_at" - interval '1 minute' and rival."created_at" + interval '10 minutes'
          and exists (
            select 1 from unnest(array[btrim(rival."guest_name"), btrim(rival."email"), btrim(rival."guest_email"),
              case when btrim(coalesce(rival."guest_name", '')) = '' and ${holdsNoAddress(sql`rival."email"`, sql`rival."guest_email"`)}
                then btrim(rival."guest_phone") end]) as shown(opening)
            where starts_with(${body}, shown.opening || ' enquired ') or starts_with(${body}, shown.opening || ' asked ')
          )
      )`,
    )).returning({ id: eventPlanNotifications.id });
    removed += deleted.length;
  }
  return removed;
}

// ---------------------------------------------------------------------------
// Erasing the person
// ---------------------------------------------------------------------------

export type ErasureOutcome =
  | { readonly ok: true; readonly counts: ErasureCounts }
  | { readonly ok: false; readonly refusal: ErasureRefusal };

/**
 * Erase a person who asked for it, whom the caller has locked (`SELECT … FOR
 * UPDATE`) and who is neither merged into someone else nor already erased.
 * Returns the counts, or why it refused; a refusal has changed nothing.
 */
export async function eraseLockedPerson(
  tx: PeopleTx,
  person: ContactRow,
  input: { readonly actorUserId: string | null; readonly now: Date },
): Promise<ErasureOutcome> {
  return eraseFoundPerson(tx, person, await findPersonRecords(tx, person, { accountPlans: true }), input);
}

/** As eraseLockedPerson, with the records already found in this transaction. */
export async function eraseFoundPerson(
  tx: PeopleTx,
  person: ContactRow,
  records: ErasureRecords,
  input: { readonly actorUserId: string | null; readonly now: Date },
): Promise<ErasureOutcome> {
  const refusal = await keptRecord(tx, records);
  if (refusal !== null) return { ok: false, refusal };
  const ids = [...records.ids];

  const removed = await removeEnquiryRecords(tx, records);

  // The snapshots that copy them: where they were the record merged away, and
  // live merges into them. An undone merge where they were the survivor
  // copied someone else, who is live again and keeps their history.
  const theirs = new Set(ids);
  const merges = await tx.select({
    id: recordMerges.id, snapshot: recordMerges.snapshot, survivorId: recordMerges.survivorId,
    mergedId: recordMerges.mergedId, undoneAt: recordMerges.undoneAt,
  }).from(recordMerges).where(allOf(
    eq(recordMerges.venueId, records.venueId),
    eq(recordMerges.kind, "person"),
    or(inArray(recordMerges.survivorId, ids), inArray(recordMerges.mergedId, ids)) ?? sql`false`,
  ));
  const scrubbed = merges.filter((merge) => theirs.has(merge.mergedId) || (merge.undoneAt === null && theirs.has(merge.survivorId)));
  for (const merge of scrubbed) {
    await tx.update(recordMerges).set({ snapshot: erasedSnapshot(merge.snapshot) }).where(eq(recordMerges.id, merge.id));
  }

  const households = records.householdIds.length === 0 ? [] : await tx.update(clientAccounts).set({
    name: ERASED_NAME,
    address: null,
    notes: null,
    website: null,
    vatNumber: null,
    sourceSystem: null,
    sourceId: null,
    updatedAt: input.now,
  }).where(inArray(clientAccounts.id, [...records.householdIds])).returning({ id: clientAccounts.id });
  // A household another live member stays in is theirs: only the erased
  // person's name leaves its text, and one the erased person led passes to
  // that member as its main contact.
  for (const handover of records.handedOver) {
    await tx.update(clientAccounts).set({ primaryContactId: handover.to, updatedAt: input.now })
      .where(eq(clientAccounts.id, handover.householdId));
  }
  const handedOverIds = records.handedOver.map((handover) => handover.householdId);
  const renamed = await reword(tx, { table: "client_accounts", columns: { name: 200, notes: null },
    where: among(clientAccounts.id, records.sharedHouseholdIds) }, records.names);

  const removedPoints = await tx.delete(contactPoints).where(inArray(contactPoints.contactId, ids))
    .returning({ id: contactPoints.id });
  await tx.update(accountMemberships).set({ roleLabel: null }).where(inArray(accountMemberships.contactId, ids));
  const people = await tx.update(contacts).set({
    name: ERASED_NAME,
    email: null,
    phone: null,
    givenName: null,
    familyName: null,
    jobTitle: null,
    roleLabel: null,
    postalAddress: null,
    notes: null,
    sourceSystem: null,
    sourceId: null,
    erasedAt: input.now,
    deletedAt: sql`coalesce(${contacts.deletedAt}, ${input.now.toISOString()}::timestamptz)`,
    updatedAt: input.now,
  }).where(inArray(contacts.id, ids)).returning({ id: contacts.id });

  const counts: ErasureCounts = {
    people: people.length,
    contactPoints: removedPoints.length,
    mergeSnapshots: scrubbed.length,
    households: households.length + handedOverIds.length,
    ...removed,
    reworded: removed.reworded + renamed.length,
  };
  await tx.insert(generalAuditLog).values({
    actorUserId: input.actorUserId,
    action: "people.erased",
    targetType: "contact",
    targetId: person.id,
    summary: input.actorUserId === null
      ? "Person erased 24 months after the last contact"
      : "Person erased on request",
    metadata: { venueId: person.venueId, ...counts },
  });
  return { ok: true, counts };
}
