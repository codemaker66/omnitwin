import type { FastifyBaseLogger } from "fastify";
import { and, eq, gt, inArray, isNull, lt, ne } from "drizzle-orm";
import {
  diaryBookingPath,
  holdPromotionActionPath,
  PromotionDraftSchema,
  resolveRotaTimeZone,
  rotaLocalDate,
  toEventPlanAudienceRole,
  type EventPlanAudienceRole,
  type PromotionDraft,
  type PromotionDraftRecipientSource,
} from "@omnitwin/types";
import {
  bookings,
  clientAccounts,
  contacts,
  enquiries,
  eventPlanNotifications,
  events,
  spaces,
  users,
  venues,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import type { JwtUser } from "../middleware/auth.js";
import { emit } from "../observability/event-bus.js";
import { canManageCommercial } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { formatVenueDay } from "../utils/venue-day.js";
import { readsAsAName } from "./greetable-name.js";
import { ordinal } from "./hold-option.js";

// ---------------------------------------------------------------------------
// The 2nd option moves up (Blake, 26 September 2026; fix-first item 8).
//
// "When a 1st option lapses or is released and the 2nd moves up, the 2nd
// option's owner is told in the app and given a drafted email to their client
// to review and send. Nothing is sent automatically."
//
// writePromotionNotices runs INSIDE the transaction that resequences the
// ladder (hold-ladder.ts), so the new 1st option and the notice that says so
// commit or vanish together. It covers every way the hold ahead can go: an
// ending, a move to another time or room, and a later option given to it.
//
// The notice goes to the hold's owner by name. Owners who do not write the
// Diary (sales, manager: DIARY_WRITE_ROLES is staff and admin) are told who in
// the office will confirm or release it: the person who just moved the
// ladder, who is by construction someone who writes the Diary. A hold with
// no owner, or an owner who has left the venue, goes to the office as a whole
// so it is not left with nobody.
//
// A hold can move up under a booking already confirmed for part of its time.
// The notice then says so in place of the email, and no email is drafted
// until that booking goes: its owner is told then (writeFreedNotices).
//
// A hold moved straight back takes its option again (services/hold-undo.ts).
// Whoever was told that theirs was 1st is told that it is no longer.
//
// A venue with a rule for confirming (T-1116) also tells whoever holds a time
// that a booking has just been confirmed on. That notice names their own hold,
// and never the booking confirmed over it, whose name can be another client's.
//
// The drafted email is composed when it is read, from the hold as it stands
// then, and is addressed to the client contact of record: the event's client
// account's main contact, otherwise the person who made the enquiry. No
// address is copied into the notification itself.
// ---------------------------------------------------------------------------

type Conn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

/** How the booking ahead of a hold, or over it, went. */
export type HoldExit =
  | "released"
  | "expired"
  | "lost"
  | "cancelled"
  | "prospect"
  | "internal_block"
  | "hold"
  | "moved_time"
  | "moved_room"
  | "later_option";

/** A survivor of the ladder that has just become 1st option. */
export interface PromotedHoldForNotice {
  readonly id: string;
  readonly title: string;
  readonly ownerUserId: string | null;
  readonly jointFlag: boolean;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/** What the transport announces after commit (notification.created). */
export interface PromotionNotice {
  readonly bookingId: string;
  readonly venueId: string;
  readonly notificationIds: readonly string[];
  readonly recipientUserIds: readonly string[];
  readonly audienceRoles: readonly EventPlanAudienceRole[];
  readonly title: string;
}

/** The roles that write the Diary, passed in by booking-mutations.ts (which
 *  owns DIARY_WRITE_ROLES) so this module does not import it back. */
export interface PromotionNoticeRoles {
  readonly diaryWriteRoles: ReadonlySet<string>;
  readonly holdOwnerRoles: ReadonlySet<string>;
}

/**
 * Whether a hold's owner is told about it themselves: they are still at its
 * venue, in a role that may own a hold. Somebody taken off the team keeps
 * their name and stays on the holds they had, and the office is told in their
 * place. A page that says who is told asks this too (booking-readiness.ts).
 */
export function ownerIsTold(
  owner: { readonly role: string; readonly venueId: string | null },
  venueId: string,
  holdOwnerRoles: ReadonlySet<string>,
): boolean {
  return owner.venueId === venueId && holdOwnerRoles.has(owner.role);
}

/** A hold as the ladder holds it. */
export interface PromotedLadderHold {
  readonly id: string;
  readonly rank: number | null;
  readonly jointFlag: boolean;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/**
 * The holds of these that share their place with another of them: one option,
 * contesting the same time, and one of the two joint-flagged. The Diary flags
 * only the hold that is made beside another, so a flag on each is not asked
 * for. One exit can promote two separate slots (the departed hold bridged
 * them), so they must overlap. Asked of the holds promoted, it says who shares
 * 1st option; asked of a whole ladder, whose joint mark still means something.
 */
export function jointlyPromoted(promoted: readonly PromotedLadderHold[]): ReadonlySet<string> {
  const joint = new Set<string>();
  for (const hold of promoted) {
    if (hold.rank === null) continue;
    const partner = promoted.some((other) => other.id !== hold.id
      && (hold.jointFlag || other.jointFlag)
      && other.rank === hold.rank
      && other.startsAt.getTime() < hold.endsAt.getTime()
      && hold.startsAt.getTime() < other.endsAt.getTime());
    if (partner) joint.add(hold.id);
  }
  return joint;
}

const EXIT_WORDS: Readonly<Record<HoldExit, string>> = {
  released: "released",
  expired: "marked as lapsed",
  lost: "marked as lost",
  cancelled: "cancelled",
  prospect: "put back to interest only",
  internal_block: "made a house block",
  hold: "put back to provisional",
  moved_time: "moved to another time",
  moved_room: "moved to another room",
  later_option: "given a later option",
};

/** That a hold cannot be confirmed, and what stands in its way, by name. */
function dateTaken(titles: readonly string[]): string {
  return titles.length === 1
    ? `${titles.join("")} is confirmed for some or all of that time, so this hold cannot be confirmed while it stands.`
    : `${titles.slice(0, -1).join(", ")} and ${titles.slice(-1).join("")} are confirmed for some or all of that time, so this hold cannot be confirmed while they stand.`;
}

/** The confirmed bookings standing over a hold's room and time, first to
 *  start first. The same half-open crossing as bookings_ink_no_overlap, which
 *  is what refuses to confirm the hold. */
async function confirmedOverHold(
  conn: Conn,
  hold: { readonly spaceId: string; readonly startsAt: Date; readonly endsAt: Date },
): Promise<readonly string[]> {
  const rows = await conn
    .select({ title: bookings.title })
    .from(bookings)
    .where(and(
      eq(bookings.spaceId, hold.spaceId),
      eq(bookings.kind, "ink"),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
      lt(bookings.startsAt, hold.endsAt),
      gt(bookings.endsAt, hold.startsAt),
    ))
    .orderBy(bookings.startsAt, bookings.id);
  return rows.map((row) => row.title);
}

const OFFICE_FALLBACK = "the office (a member of staff or an administrator)";

/** The date can be offered: the email that is ready, and who answers it. */
function offerSentences(input: { readonly owned: boolean; readonly officeContact: string | null }): readonly string[] {
  if (!input.owned) {
    return ["Nobody owns this hold now. Give it an owner in the Diary so the client hears from someone; a drafted email is ready. Nothing has been sent."];
  }
  const sentences = ["A drafted email to your client is ready for you to read, change and send from your own email. Nothing has been sent."];
  if (input.officeContact !== null) {
    const office = input.officeContact === OFFICE_FALLBACK ? OFFICE_FALLBACK : `${input.officeContact} in the office`;
    sentences.push(`When the client answers, ${office} will confirm or release the hold.`);
  }
  return sentences;
}

export interface PromotionNoticeText {
  readonly title: string;
  readonly body: string;
  /** False for a notice with no email to draft: its link opens the day alone. */
  readonly drafts?: boolean;
  /** Its link opens the hold itself, on its day. */
  readonly opensHold?: boolean;
}

/** The notice's words. Pure: the tests pin the copy. */
export function composePromotionNotice(input: {
  readonly holdTitle: string;
  readonly spaceName: string;
  readonly venueDay: string;
  readonly joint: boolean;
  readonly exit: HoldExit;
  readonly movedBy: string | null;
  /** Who in the office confirms or releases it: null when the reader writes
   *  the Diary themselves. */
  readonly officeContact: string | null;
  readonly owned: boolean;
  /** The confirmed bookings standing over the hold's time: while one does the
   *  hold cannot be confirmed, so no email offering the date is spoken of. */
  readonly confirmedOver: readonly string[];
}): PromotionNoticeText {
  const position = input.joint ? "Joint 1st option" : "1st option";
  const title = input.owned
    ? `Now ${input.joint ? "joint 1st option" : "1st option"}: ${input.venueDay}, ${input.spaceName}`
    : `${position}, no owner: ${input.venueDay}, ${input.spaceName}`;
  const by = input.movedBy === null ? "" : ` by ${input.movedBy}`;
  const sentences = [
    `${input.holdTitle} has moved up. The hold ahead of it was ${EXIT_WORDS[input.exit]}${by}.`,
  ];
  if (input.confirmedOver.length > 0) {
    sentences.push(`${dateTaken(input.confirmedOver)} There is nothing to offer the client yet.`);
    if (!input.owned) sentences.push("Nobody owns this hold now. Give it an owner in the Diary.");
  } else {
    sentences.push(...offerSentences(input));
  }
  return { title, body: sentences.join(" ") };
}

/** The words for a 1st option whose date is free again. Pure. */
export function composeFreedNotice(input: {
  readonly holdTitle: string;
  readonly spaceName: string;
  readonly venueDay: string;
  readonly joint: boolean;
  readonly gone: { readonly title: string; readonly exit: HoldExit };
  readonly movedBy: string | null;
  readonly officeContact: string | null;
  readonly owned: boolean;
}): PromotionNoticeText {
  const by = input.movedBy === null ? "" : ` by ${input.movedBy}`;
  return {
    title: `${input.owned ? "Free to offer" : "Free to offer, no owner"}: ${input.venueDay}, ${input.spaceName}`,
    body: [
      `${input.gone.title} was ${EXIT_WORDS[input.gone.exit]}${by}, so nothing is confirmed over ${input.holdTitle} any more.`,
      `It is ${input.joint ? "joint 1st option" : "1st option"}.`,
      ...offerSentences(input),
    ].join(" "),
  };
}

/** The words for a hold that had become 1st option when another was moved, and
 *  is behind it again now that one is moved back. Pure. */
export function composeTakenBackNotice(input: {
  readonly holdTitle: string;
  readonly spaceName: string;
  readonly venueDay: string;
  /** Null for one that had no option number before it moved up. */
  readonly rank: number | null;
  readonly joint: boolean;
  readonly back: string;
  readonly movedBy: string | null;
  readonly owned: boolean;
}): PromotionNoticeText {
  const by = input.movedBy === null ? "" : ` by ${input.movedBy}`;
  const place = input.rank === null ? "has no option number" : `is ${input.joint ? "joint " : ""}${ordinal(input.rank)} option`;
  return {
    title: `No longer 1st option${input.owned ? "" : ", no owner"}: ${input.venueDay}, ${input.spaceName}`,
    body: [
      `${input.back} was moved back${by}, so ${input.holdTitle} ${place} again.`,
      input.owned
        ? "If you have told your client that they are 1st option, let them know that this has changed."
        : "Nobody owns this hold now. If its client has been told that they are 1st option, let them know that this has changed.",
    ].join(" "),
    drafts: false,
  };
}

/** The words for a hold on a time that another booking has just been confirmed
 *  on. That booking is not named: its name can be another client's. Pure. */
export function composeConfirmedOverNotice(input: {
  readonly holdTitle: string;
  readonly spaceName: string;
  readonly venueDay: string;
  readonly movedBy: string | null;
  readonly officeContact: string | null;
  readonly owned: boolean;
}): PromotionNoticeText {
  const by = input.movedBy === null ? "" : ` by ${input.movedBy}`;
  const office = input.officeContact === OFFICE_FALLBACK ? "The office" : `${input.officeContact ?? ""} in the office`;
  return {
    title: `Another booking is confirmed${input.owned ? "" : ", no owner"}: ${input.venueDay}, ${input.spaceName}`,
    body: [
      `Another booking was confirmed${by} for some or all of the time that ${input.holdTitle} holds.`,
      `${input.owned ? "Your hold" : "The hold"} still stands, and it cannot be confirmed while that booking does. Nothing has been released, and nobody has written to the client.`,
      ...(input.owned
        ? input.officeContact === null ? [] : [`${office} can move it or release it.`]
        : ["Nobody owns this hold now. Give it an owner in the Diary, so that the client hears from someone."]),
    ].join(" "),
    opensHold: true,
  };
}

function bounded(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

interface NoticeScope {
  readonly venueId: string;
  readonly spaceId: string;
  readonly actorUserId: string;
  readonly roles: PromotionNoticeRoles;
}

/** What a notice says of one hold: its words depend on who reads it. Null when
 *  there is nothing to say of it. */
type ComposeNotice<Hold extends PromotedHoldForNotice> = (hold: Hold, context: {
  readonly spaceName: string;
  readonly venueDay: string;
  readonly movedBy: string | null;
  readonly officeContact: string | null;
  readonly owned: boolean;
  readonly confirmedOver: readonly string[];
}) => PromotionNoticeText | null;

/**
 * Write one notice per hold that became 1st option, in the caller's
 * transaction. Returns what to announce once it commits.
 */
export async function writePromotionNotices(
  conn: Conn,
  input: NoticeScope & { readonly exit: HoldExit; readonly promoted: readonly PromotedHoldForNotice[] },
): Promise<readonly PromotionNotice[]> {
  return writeNotices(conn, input, input.promoted, (hold, context) => composePromotionNotice({
    ...context, holdTitle: hold.title, joint: hold.jointFlag, exit: input.exit,
  }));
}

/**
 * Write one notice per 1st option that nothing confirmed stands over any more,
 * in the transaction of the booking that went. One still under another
 * confirmed booking is left as it is: there is nothing to offer its client.
 */
export async function writeFreedNotices(
  conn: Conn,
  input: NoticeScope & {
    readonly exit: HoldExit;
    readonly gone: { readonly title: string };
    readonly holds: readonly PromotedHoldForNotice[];
  },
): Promise<readonly PromotionNotice[]> {
  return writeNotices(conn, input, input.holds, (hold, context) => context.confirmedOver.length > 0 ? null : composeFreedNotice({
    ...context, holdTitle: hold.title, joint: hold.jointFlag, gone: { title: input.gone.title, exit: input.exit },
  }));
}

/**
 * Write one notice per hold that is not 1st option any more, because the one
 * that had left it that place was moved back. In that move's transaction.
 */
export async function writeTakenBackNotices(
  conn: Conn,
  input: NoticeScope & {
    readonly back: { readonly title: string };
    readonly holds: readonly (PromotedHoldForNotice & { readonly rank: number | null })[];
  },
): Promise<readonly PromotionNotice[]> {
  return writeNotices(conn, input, input.holds, (hold, context) => composeTakenBackNotice({
    ...context, holdTitle: hold.title, rank: hold.rank, joint: hold.jointFlag, back: input.back.title,
  }));
}

/**
 * Write one notice per hold on a time that a booking has just been confirmed
 * on, in the transaction that confirms it.
 */
export async function writeConfirmedOverNotices(
  conn: Conn,
  input: NoticeScope & { readonly holds: readonly PromotedHoldForNotice[] },
): Promise<readonly PromotionNotice[]> {
  return writeNotices(conn, input, input.holds, (hold, context) => composeConfirmedOverNotice({ ...context, holdTitle: hold.title }));
}

async function writeNotices<Hold extends PromotedHoldForNotice>(
  conn: Conn,
  input: NoticeScope,
  holds: readonly Hold[],
  compose: ComposeNotice<Hold>,
): Promise<readonly PromotionNotice[]> {
  if (holds.length === 0) return [];

  const [space] = await conn.select({ name: spaces.name, timeZone: venues.timezone }).from(spaces)
    .innerJoin(venues, eq(venues.id, spaces.venueId))
    .where(eq(spaces.id, input.spaceId)).limit(1);
  const spaceName = space?.name ?? "the room";
  const timeZone = resolveRotaTimeZone(space?.timeZone);

  const people = [...new Set([input.actorUserId, ...holds.flatMap((hold) => hold.ownerUserId ?? [])])];
  const rows = await conn
    .select({ id: users.id, role: users.role, venueId: users.venueId, name: userDisplayName })
    .from(users)
    .where(inArray(users.id, people));
  const byId = new Map(rows.map((row) => [row.id, row]));

  const actor = byId.get(input.actorUserId);
  const movedBy = actor?.name ?? null;
  const actorIsOffice = actor !== undefined && actor.venueId === input.venueId
    && input.roles.diaryWriteRoles.has(actor.role);
  const officeContact = actorIsOffice && actor.name !== null ? actor.name : OFFICE_FALLBACK;

  const notices: PromotionNotice[] = [];
  for (const hold of holds) {
    const owner = hold.ownerUserId === null ? undefined : byId.get(hold.ownerUserId);
    const ownerWorksHere = owner !== undefined && ownerIsTold(owner, input.venueId, input.roles.holdOwnerRoles);
    const text = compose(hold, {
      spaceName,
      venueDay: formatVenueDay(hold.startsAt, timeZone),
      movedBy,
      officeContact: ownerWorksHere && !input.roles.diaryWriteRoles.has(owner.role) ? officeContact : null,
      owned: ownerWorksHere,
      confirmedOver: await confirmedOverHold(conn, { spaceId: input.spaceId, startsAt: hold.startsAt, endsAt: hold.endsAt }),
    });
    if (text === null) continue;
    const day = rotaLocalDate(hold.startsAt.getTime(), timeZone);
    const actionPath = text.opensHold === true ? diaryBookingPath(day, hold.id)
      : text.drafts === false ? `/diary?goto=${day}` : holdPromotionActionPath(day, hold.id);

    const audience: { role: EventPlanAudienceRole; recipient: string | null }[] = ownerWorksHere
      ? [{ role: toEventPlanAudienceRole(owner.role), recipient: owner.id }]
      : [...input.roles.diaryWriteRoles].map((role) => ({ role: toEventPlanAudienceRole(role), recipient: null }));

    const written = await conn.insert(eventPlanNotifications).values(audience.map((entry) => ({
      changeId: null,
      eventId: null,
      venueId: input.venueId,
      audienceRole: entry.role,
      recipientUserId: entry.recipient,
      title: bounded(text.title, 180),
      body: bounded(text.body, 1000),
      severity: "attention" as const,
      actionPath,
    }))).returning({ id: eventPlanNotifications.id });

    notices.push({
      bookingId: hold.id,
      venueId: input.venueId,
      notificationIds: written.map((row) => row.id),
      recipientUserIds: audience.flatMap((entry) => entry.recipient ?? []),
      audienceRoles: audience.flatMap((entry) => entry.recipient === null ? [entry.role] : []),
      title: bounded(text.title, 180),
    });
  }
  return notices;
}

/** After commit: the bell on the owner's (or the office's) nav moves now,
 *  not on their next navigation. Both transports call this. */
export function announcePromotionNotices(
  log: FastifyBaseLogger,
  notices: readonly PromotionNotice[] | undefined,
): void {
  if (notices === undefined) return;
  const at = new Date().toISOString();
  for (const notice of notices) {
    if (notice.notificationIds.length === 0) continue;
    emit(log, "notification.created", {
      venueId: notice.venueId,
      audienceRoles: notice.audienceRoles,
      recipientUserIds: notice.recipientUserIds,
      notificationIds: notice.notificationIds,
      title: notice.title,
      severity: "attention",
      at,
    });
  }
}

// --- the drafted email -----------------------------------------------------

/** A title before a surname: "Mr Smith" is greeted whole, never "Dear Mr,". */
const TITLE = /^(?:mr|mrs|ms|miss|mx|dr|doctor|prof|professor|sir|dame|lord|lady|rev|reverend|fr|father|sister|cllr|councillor|capt|captain|major|colonel|deacon|convener|collector|bailie|provost|sheriff|judge|canon|baron|baroness)\.?$/iu;
/** A first word that is nobody's name: "The Smiths", "No name given", "Unknown". */
const NOT_A_FIRST_NAME = /^(?:the|a|no|not|none|nobody|unknown|anon|anonymous|somebody|someone|caller|tbc|tba)$/iu;

/** What the letter greets somebody by: the first word of their name, or the
 *  whole of a name that opens with a title. Null for what is no name, such as
 *  a title alone, "No name given", or the number or the address somebody who gave none is filed
 *  under. */
function greetedAs(fullName: string): string | null {
  const name = fullName.trim();
  if (!readsAsAName(name)) return null;
  const words = name.split(/\s+/u);
  const first = words[0] ?? "";
  if (NOT_A_FIRST_NAME.test(first)) return null;
  if (!TITLE.test(first)) return first;
  return words.length > 1 ? words.join(" ") : null;
}

function roomPhrase(spaceName: string): string {
  return /^the\s/iu.test(spaceName) ? spaceName : `the ${spaceName}`;
}

/** The email's words. Pure: the tests pin the copy. Plain and factual, in the
 *  venue's vocabulary; the person sending it can change anything. */
export function composePromotionDraft(input: {
  readonly contactName: string | null;
  readonly spaceName: string;
  readonly venueName: string;
  readonly venueDay: string;
  readonly joint: boolean;
  /** Only a decision date still ahead is offered to the client. */
  readonly decisionDay: string | null;
  readonly senderName: string | null;
}): { readonly subject: string; readonly body: string } {
  const greetingName = input.contactName === null ? null : greetedAs(input.contactName);
  const position = input.joint ? "joint 1st option" : "1st option";
  const lines = [
    greetingName === null ? "Hello," : `Dear ${greetingName},`,
    "",
    `Your provisional booking of ${roomPhrase(input.spaceName)} on ${input.venueDay} is now ${position}.`,
    "",
    input.decisionDay === null
      ? "Please let me know whether you would like to confirm, and I will take you through the next steps."
      : `I can hold the date for you until ${input.decisionDay}. Please let me know by then whether you would like to confirm.`,
    "",
    "If your plans have changed, a short reply is enough and I will release the date.",
    "",
    "Kind regards,",
    "",
    ...(input.senderName === null ? [] : [input.senderName]),
    input.venueName,
  ];
  return {
    subject: `Your date at ${input.venueName}: ${input.venueDay}, ${input.spaceName}`,
    body: lines.join("\n"),
  };
}

export type PromotionDraftResult =
  | { readonly ok: true; readonly draft: PromotionDraft }
  | { readonly ok: false; readonly status: 403 | 404 | 409; readonly code: string; readonly error: string };

/** The client contact of record for a hold: the event's client account's
 *  main contact, else the enquirer. A main contact with no email (the People
 *  Book, 0098, lets a person have none) cannot be written to, so the enquirer
 *  is asked instead. Nobody, when the enquirer gave only a phone number. */
async function recipientFor(
  db: Database,
  hold: { readonly eventId: string | null; readonly enquiryId: string | null; readonly venueId: string },
): Promise<{ name: string; email: string; source: PromotionDraftRecipientSource } | null> {
  if (hold.eventId !== null) {
    const [contact] = await db
      .select({ name: contacts.name, email: contacts.email })
      .from(events)
      .innerJoin(clientAccounts, and(eq(clientAccounts.id, events.clientAccountId), isNull(clientAccounts.deletedAt)))
      .innerJoin(contacts, and(eq(contacts.id, clientAccounts.primaryContactId), isNull(contacts.deletedAt)))
      .where(and(eq(events.id, hold.eventId), eq(events.venueId, hold.venueId)))
      .limit(1);
    if (contact !== undefined && contact.email !== null) {
      return { name: contact.name, email: contact.email, source: "client_contact" };
    }
  }
  if (hold.enquiryId !== null) {
    const [enquiry] = await db
      .select({ name: enquiries.name, email: enquiries.email })
      .from(enquiries)
      .where(and(eq(enquiries.id, hold.enquiryId), eq(enquiries.venueId, hold.venueId)))
      .limit(1);
    if (enquiry !== undefined && enquiry.email !== null) return { name: enquiry.name, email: enquiry.email, source: "enquiry" };
  }
  return null;
}

/**
 * Whether a 1st option shares it with another hold now. The stored joint
 * flag alone does not say: a hold may be marked joint before its partner is
 * written, one stored from before marks ended with their partners keeps its
 * own, and of a pair only one may be marked. As in jointlyPromoted, it takes
 * another active 1st option in the same space whose time overlaps, and a flag
 * on either.
 */
async function sharesFirstOption(
  db: Database,
  hold: { readonly id: string; readonly spaceId: string; readonly jointFlag: boolean; readonly startsAt: Date; readonly endsAt: Date },
): Promise<boolean> {
  const [partner] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(
      eq(bookings.spaceId, hold.spaceId),
      ne(bookings.id, hold.id),
      eq(bookings.kind, "hold"),
      eq(bookings.status, "active"),
      eq(bookings.rank, 1),
      ...(hold.jointFlag ? [] : [eq(bookings.jointFlag, true)]),
      isNull(bookings.deletedAt),
      lt(bookings.startsAt, hold.endsAt),
      gt(bookings.endsAt, hold.startsAt),
    ))
    .limit(1);
  return partner !== undefined;
}

/**
 * The drafted email for a hold that is 1st option now. Read by the people
 * who work the pipeline at the hold's venue; composed from the hold as it
 * stands, so a hold that has since moved on says so instead.
 */
export async function loadPromotionDraft(
  db: Database,
  reader: Pick<JwtUser, "id" | "role" | "venueId" | "platformRole">,
  bookingId: string,
  now: Date = new Date(),
): Promise<PromotionDraftResult> {
  const [hold] = await db
    .select({
      id: bookings.id, venueId: bookings.venueId, kind: bookings.kind, status: bookings.status, rank: bookings.rank,
      jointFlag: bookings.jointFlag, spaceId: bookings.spaceId, startsAt: bookings.startsAt, endsAt: bookings.endsAt,
      decisionAt: bookings.decisionAt,
      eventId: bookings.eventId, enquiryId: bookings.enquiryId, spaceName: spaces.name, venueName: venues.name, timeZone: venues.timezone,
    })
    .from(bookings)
    .innerJoin(spaces, eq(spaces.id, bookings.spaceId))
    .innerJoin(venues, eq(venues.id, bookings.venueId))
    .where(and(eq(bookings.id, bookingId), isNull(bookings.deletedAt)))
    .limit(1);
  if (hold === undefined) {
    return { ok: false, status: 404, code: "BOOKING_NOT_FOUND", error: "Booking not found" };
  }
  if (!canManageCommercial(reader, hold.venueId)) {
    return { ok: false, status: 403, code: "FORBIDDEN", error: "Forbidden" };
  }
  if (hold.kind !== "hold" || hold.status !== "active" || hold.rank !== 1) {
    return {
      ok: false,
      status: 409,
      code: "NOT_FIRST_OPTION",
      error: "This hold is no longer 1st option, so there is nothing to send. Open it in the Diary to see where it stands.",
    };
  }

  // The email offers the client the date. While a confirmed booking stands
  // over it the hold cannot be confirmed, so there is none to offer.
  const taken = await confirmedOverHold(db, hold);
  if (taken.length > 0) {
    return {
      ok: false,
      status: 409,
      code: "DATE_CONFIRMED",
      error: `${dateTaken(taken)} There is nothing to send the client yet.`,
    };
  }

  const [sender] = await db.select({ name: userDisplayName }).from(users).where(eq(users.id, reader.id)).limit(1);
  const to = await recipientFor(db, hold);
  const decisionAhead = hold.decisionAt !== null && hold.decisionAt.getTime() > now.getTime();
  const timeZone = resolveRotaTimeZone(hold.timeZone);
  const text = composePromotionDraft({
    contactName: to?.name ?? null,
    spaceName: hold.spaceName,
    venueName: hold.venueName,
    venueDay: formatVenueDay(hold.startsAt, timeZone),
    joint: await sharesFirstOption(db, hold),
    decisionDay: decisionAhead && hold.decisionAt !== null ? formatVenueDay(hold.decisionAt, timeZone) : null,
    senderName: sender?.name ?? null,
  });
  const recipient = to === null ? null : PromotionDraftSchema.shape.to.safeParse(to);
  const draft = PromotionDraftSchema.parse({
    bookingId: hold.id,
    // An address the schema refuses (a malformed legacy email) is not
    // offered: the reader is told no address is recorded instead.
    to: recipient !== null && recipient.success ? recipient.data : null,
    subject: bounded(text.subject, 300),
    body: bounded(text.body, 4000),
  });
  return { ok: true, draft };
}
