import { VENUE_ACCESS_ENQUIRY_TYPE, VENVIEWER_PRICING_ENQUIRY_TYPE, type EnquiryStatus, type RequestsWaiting } from "@omnitwin/types";
import { quoteUnheard } from "../../../lib/unheard-words.js";
import { VENUE_TIME_ZONE } from "../../../pages/diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// Words, dates and groupings for the Enquiries desk.
//
// Pure functions: the desk renders what these return, and the tests pin them.
// Dates are British and venue-local (Trades Hall is in Glasgow); a preferred
// event date is a calendar date, so it is formatted without a time zone shift.
// ---------------------------------------------------------------------------

/** The pipeline stages the desk lists, in the order an enquiry moves through them. */
export const DESK_STAGES = ["submitted", "under_review", "approved", "rejected", "withdrawn"] as const;
export type DeskStage = (typeof DESK_STAGES)[number];
export type DeskFilter = DeskStage | "all";

export type StageTone = "new" | "review" | "approved" | "declined" | "withdrawn" | "other";

interface StageWords {
  readonly label: string;
  readonly tone: StageTone;
  /** "3 new enquiries", "1 enquiry in review". */
  readonly count: readonly [singular: string, plural: string];
}

const STAGE_WORDS: Readonly<Record<string, StageWords>> = {
  submitted: { label: "New", tone: "new", count: ["new enquiry", "new enquiries"] },
  under_review: { label: "In review", tone: "review", count: ["enquiry in review", "enquiries in review"] },
  approved: { label: "Approved", tone: "approved", count: ["approved enquiry", "approved enquiries"] },
  rejected: { label: "Declined", tone: "declined", count: ["declined enquiry", "declined enquiries"] },
  withdrawn: { label: "Withdrawn", tone: "withdrawn", count: ["withdrawn enquiry", "withdrawn enquiries"] },
  draft: { label: "Draft", tone: "other", count: ["draft enquiry", "draft enquiries"] },
  archived: { label: "Archived", tone: "other", count: ["archived enquiry", "archived enquiries"] },
} satisfies Record<EnquiryStatus, StageWords>;

function stageWords(state: string): StageWords {
  const label = state.replace(/_/gu, " ");
  return STAGE_WORDS[state] ?? { label: label.charAt(0).toUpperCase() + label.slice(1), tone: "other", count: [`${label} enquiry`, `${label} enquiries`] };
}

/** A request marked done is stored as "archived", and reads as "Done". */
export function stageLabel(state: string, request = false): string {
  return request && state === "archived" ? "Done" : stageWords(state).label;
}

export function stageTone(state: string): StageTone {
  return stageWords(state).tone;
}

// ---------------------------------------------------------------------------
// Requests: an access request, or an enquiry about Venviewer itself. They
// arrive with the bookings but ask for no date or room, so the desk names
// them, decides nothing on their behalf, and files them as done.
// ---------------------------------------------------------------------------

export type RequestKind = "access" | "venviewer";

export interface RequestWords {
  /** The eyebrow and the list's detail line; the team's notification uses it too. */
  readonly label: string;
  /** What the sender asks for, in the panel's large type. */
  readonly ask: string;
}

const REQUEST_WORDS: Readonly<Record<RequestKind, RequestWords>> = {
  access: {
    label: "Access request",
    ask: "Asks to join this venue’s workspace on Venviewer.",
  },
  venviewer: {
    label: "Venviewer enquiry",
    ask: "Asks about Venviewer for their own venue.",
  },
};

/** Who reads an access request: somebody who can invite the person themselves, a Venviewer administrator, or a colleague. */
export type AccessReader = "inviter" | "venviewer" | "colleague";

const ACCESS_NEXT: Readonly<Record<AccessReader, string>> = {
  inviter: "If they work for this venue, invite them from Team with their email address. Nothing is emailed from here.",
  venviewer: "Venviewer administrators send workspace invitations, from Clients & access. Nothing is emailed from here.",
  colleague: "The venue’s administrators invite people to its team, from Team. Nothing is emailed from here.",
};

/** What a request asks for, or null for a booking enquiry. */
export function requestKind(eventType: string | null): RequestKind | null {
  switch (eventType?.trim()) {
    case VENUE_ACCESS_ENQUIRY_TYPE: return "access";
    case VENVIEWER_PRICING_ENQUIRY_TYPE: return "venviewer";
    default: return null;
  }
}

export function requestWords(kind: RequestKind): RequestWords {
  return REQUEST_WORDS[kind];
}

/** What happens next with a request, under its actions. */
export function requestNext(kind: RequestKind, reader: AccessReader): string {
  return kind === "access" ? ACCESS_NEXT[reader]
    : "It asks about Venviewer itself, not a date here. Nothing is emailed from here.";
}

const SOURCE_WORDS: Readonly<Record<string, string>> = {
  website: "From the website",
  walkthrough: "From the walkthrough",
  planner: "From the planner",
  phone: "By phone",
  email: "By email",
  // Migration 0100: a listing site's own enquiry form passing the lead on
  // (Hitched, Bridebook), and an enquiry an AI assistant made for the person.
  listing: "From a listing site",
  assistant: "By an AI assistant",
};

/** How an enquiry reached the venue, in the desk's words; null where that is
 *  not known, so the desk shows nothing rather than a guess. */
export function sourceWords(source: string | null | undefined): string | null {
  return source !== null && source !== undefined && Object.hasOwn(SOURCE_WORDS, source) ? SOURCE_WORDS[source] ?? null : null;
}

/** The address the enquiry is answered at; null for a caller who gave only a
 *  phone number, who is sent nothing and has to be rung. */
export function enquiryAddress(enquiry: { readonly guestEmail: string | null; readonly email: string | null }): string | null {
  return [enquiry.guestEmail, enquiry.email].find((address) => address !== null && address.trim() !== "") ?? null;
}

/** Whether a colleague wrote the enquiry down from a phone call: its words are
 *  their note of it, not a message the client sent. */
export function isLoggedCall(enquiry: { readonly source?: string | null | undefined }): boolean {
  return enquiry.source === "phone";
}

/** The singular and plural nouns a count of one stage (or of all) takes. */
export function stageNouns(filter: string): readonly [singular: string, plural: string] {
  return filter === "all" ? ["enquiry", "enquiries"] : stageWords(filter).count;
}

/** "1 new enquiry", "3 enquiries in review", "57 enquiries". */
export function countPhrase(count: number, filter: DeskFilter): string {
  const [singular, plural] = stageNouns(filter);
  return `${count.toLocaleString("en-GB")} ${count === 1 ? singular : plural}`;
}

/** "120 guests", "1 guest". */
export function guestsPhrase(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "guest" : "guests"}`;
}

/** A client's message on one line, or null when they left none. */
export function messageExcerpt(message: string | null): string | null {
  const text = message?.replace(/\s+/gu, " ").trim() ?? "";
  return text === "" ? null : text;
}

// ---------------------------------------------------------------------------
// Calendar parts
//
// Intl supplies the venue-local calendar fields; names come from fixed tables
// so the date tile keeps three-letter months whatever CLDR data a browser has
// ("Sep", not "Sept").
// ---------------------------------------------------------------------------

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const RELATIVE = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });

interface CalendarParts {
  readonly year: number;
  /** 1–12 */
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  /** Days since 1970-01-01 of this calendar date. */
  readonly dayNumber: number;
}

const partFormatters = new Map<string, Intl.DateTimeFormat>();

function calendarParts(ms: number, zone: string): CalendarParts {
  let formatter = partFormatters.get(zone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23",
    });
    partFormatters.set(zone, formatter);
  }
  const parts = formatter.formatToParts(new Date(ms));
  const value = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value);
  const year = value("year");
  const month = value("month");
  const day = value("day");
  return { year, month, day, hour: value("hour"), minute: value("minute"), dayNumber: Math.round(Date.UTC(year, month - 1, day) / DAY_MS) };
}

/** Monday = 0. Day 0 (1 Jan 1970) was a Thursday. */
function weekdayIndex(dayNumber: number): number {
  return (((dayNumber + 3) % 7) + 7) % 7;
}

function weekdayName(dayNumber: number): string {
  return WEEKDAYS[weekdayIndex(dayNumber)] ?? "";
}

function monthName(month: number): string {
  return MONTHS[month - 1] ?? "";
}

// ---------------------------------------------------------------------------
// Event dates
// ---------------------------------------------------------------------------

export interface EventDateParts {
  readonly weekday: string;
  readonly day: string;
  readonly month: string;
  readonly year: string;
  /** "Sat 6 Jun 2027" */
  readonly full: string;
}

interface CalendarDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly dayNumber: number;
}

/** A real calendar date from "2027-06-06" (a time part is ignored), else null. */
function parseCalendarDate(value: string | null): CalendarDate | null {
  if (value === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(value.trim());
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { year, month, day, dayNumber: Math.round(date.getTime() / DAY_MS) };
}

/** The parts of a preferred event date ("2027-06-06"), or null when there is none. */
export function eventDateParts(preferredDate: string | null): EventDateParts | null {
  const date = parseCalendarDate(preferredDate);
  if (date === null) return null;
  const weekday = weekdayName(date.dayNumber);
  return {
    weekday,
    day: String(date.day),
    month: monthName(date.month),
    year: String(date.year),
    full: `${weekday} ${String(date.day)} ${monthName(date.month)} ${String(date.year)}`,
  };
}

const WEEKDAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** "Saturday" for a preferred event date, or null. */
export function eventWeekday(preferredDate: string | null): string | null {
  const date = parseCalendarDate(preferredDate);
  return date === null ? null : WEEKDAYS_LONG[weekdayIndex(date.dayNumber)] ?? null;
}

/** "Saturday 5 June 2027" for a preferred event date, or null: the words a
 *  date tile is read out as. */
export function eventDateLong(preferredDate: string | null): string | null {
  const date = parseCalendarDate(preferredDate);
  if (date === null) return null;
  const weekday = WEEKDAYS_LONG[weekdayIndex(date.dayNumber)] ?? "";
  return `${weekday} ${String(date.day)} ${MONTHS_LONG[date.month - 1] ?? ""} ${String(date.year)}`;
}

/** The event's date as a row's name ends with it: the whole date the short
 *  tile stands for, "date to be confirmed" where the tile says "Date TBC",
 *  and whether the date has passed, which the tile shows only by its shade. */
export function spokenEventDate(preferredDate: string | null, nowMs: number): string {
  const date = eventDateLong(preferredDate);
  if (date === null) return "date to be confirmed";
  return eventLead(preferredDate, nowMs) === "date has passed" ? `${date}, the date has passed` : date;
}

/** How far off the event is from the venue's today: "today", "tomorrow",
 *  "in 5 days", "in 3 weeks", "in 8 months", "in 2 years", or
 *  "date has passed". Null when there is no date. */
export function eventLead(preferredDate: string | null, nowMs: number, zone: string = VENUE_TIME_ZONE): string | null {
  const event = parseCalendarDate(preferredDate);
  if (event === null) return null;
  const today = calendarParts(nowMs, zone);
  const days = event.dayNumber - today.dayNumber;
  if (days < 0) return "date has passed";
  if (days < 14) return RELATIVE.format(days, "day");
  const months = (event.year - today.year) * 12 + (event.month - today.month) - (event.day < today.day ? 1 : 0);
  if (months < 2) return RELATIVE.format(Math.floor(days / 7), "week");
  if (months < 24) return RELATIVE.format(months, "month");
  return RELATIVE.format(Math.floor(months / 12), "year");
}

/** The venue's current year, for leaving it off dates that fall within it. */
export function venueYear(nowMs: number, zone: string = VENUE_TIME_ZONE): number {
  return calendarParts(nowMs, zone).year;
}

// ---------------------------------------------------------------------------
// Moments: received, updated
// ---------------------------------------------------------------------------

const pad = (value: number): string => String(value).padStart(2, "0");

/** "Tue 22 Sep, 09:14" in the venue's time zone. */
export function venueMoment(iso: string, zone: string = VENUE_TIME_ZONE): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const at = calendarParts(ms, zone);
  return `${weekdayName(at.dayNumber)} ${String(at.day)} ${monthName(at.month)}, ${pad(at.hour)}:${pad(at.minute)}`;
}

/** The venue's calendar date of a moment, as "2027-06-05", so a booking's
 *  start reads as the date tile an enquiry's preferred date does. */
export function venueCalendarDate(iso: string, zone: string = VENUE_TIME_ZONE): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const at = calendarParts(ms, zone);
  return `${String(at.year)}-${pad(at.month)}-${pad(at.day)}`;
}

/** "10:14", on the venue's clock. */
export function venueClock(iso: string, zone: string = VENUE_TIME_ZONE): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const at = calendarParts(ms, zone);
  return `${pad(at.hour)}:${pad(at.minute)}`;
}

/** "10:14" when the moment falls on the venue's today, else "Tue 22 Sep, 10:14". */
export function venueSince(iso: string, nowMs: number, zone: string = VENUE_TIME_ZONE): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const at = calendarParts(ms, zone);
  const clock = `${pad(at.hour)}:${pad(at.minute)}`;
  return at.dayNumber === calendarParts(nowMs, zone).dayNumber ? clock : venueMoment(iso, zone);
}

/** The days on either side of the venue's today, by their distance from it. */
const NEAR_DAYS: Readonly<Record<string, string>> = { "-1": "Yesterday", "0": "Today", "1": "Tomorrow" };

/** When something a few days away begins, on the venue's clock: for a row,
 *  "Tomorrow 17:00", "Sat 2 Jan 13:00"; and read out, "tomorrow, Tuesday 29
 *  December, 17:00", "Saturday 2 January, 13:00". */
export function nearDayWords(iso: string, nowMs: number, zone: string = VENUE_TIME_ZONE): { readonly short: string; readonly spoken: string } | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const at = calendarParts(ms, zone);
  const clock = `${pad(at.hour)}:${pad(at.minute)}`;
  const near = NEAR_DAYS[String(at.dayNumber - calendarParts(nowMs, zone).dayNumber)];
  const date = `${WEEKDAYS_LONG[weekdayIndex(at.dayNumber)] ?? ""} ${String(at.day)} ${MONTHS_LONG[at.month - 1] ?? ""}`;
  return {
    short: `${near ?? `${weekdayName(at.dayNumber)} ${String(at.day)} ${monthName(at.month)}`} ${clock}`,
    spoken: [...(near === undefined ? [] : [near.toLowerCase()]), date, clock].join(", "),
  };
}

/** "12 Aug 2026" in the venue's time zone. */
export function venueDate(iso: string, zone: string = VENUE_TIME_ZONE): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const at = calendarParts(ms, zone);
  return `${String(at.day)} ${monthName(at.month)} ${String(at.year)}`;
}

/** "just now", "12 minutes ago", "3 hours ago", "yesterday", "5 days ago", "2 weeks ago", then the date. */
export function relativeAge(iso: string, nowMs: number, zone: string = VENUE_TIME_ZONE): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const elapsed = Math.max(0, nowMs - ms);
  if (elapsed < MINUTE_MS) return "just now";
  const minutes = Math.floor(elapsed / MINUTE_MS);
  if (minutes < 60) return RELATIVE.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const days = calendarDaysBetween(ms, nowMs, zone);
  if (days === 0) return RELATIVE.format(-hours, "hour");
  if (days < 14) return RELATIVE.format(-days, "day");
  if (days < 45) return RELATIVE.format(-Math.floor(days / 7), "week");
  return `on ${venueDate(iso, zone) ?? ""}`;
}

// ---------------------------------------------------------------------------
// Received groups
// ---------------------------------------------------------------------------

function calendarDaysBetween(fromMs: number, toMs: number, zone: string): number {
  return Math.max(0, calendarParts(toMs, zone).dayNumber - calendarParts(fromMs, zone).dayNumber);
}

export interface ReceivedGroup {
  readonly key: string;
  readonly label: string;
}

/** Today, Yesterday, Earlier this week, Last week, then the month it arrived. */
export function receivedGroup(iso: string, nowMs: number, zone: string = VENUE_TIME_ZONE): ReceivedGroup {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return { key: "unknown", label: "Date not recorded" };
  const today = calendarParts(nowMs, zone).dayNumber;
  const at = calendarParts(ms, zone);
  const day = at.dayNumber;
  const thisWeekStart = today - weekdayIndex(today);
  if (day >= today) return { key: "today", label: "Today" };
  if (day === today - 1) return { key: "yesterday", label: "Yesterday" };
  if (day >= thisWeekStart) return { key: "this-week", label: "Earlier this week" };
  if (day >= thisWeekStart - 7) return { key: "last-week", label: "Last week" };
  const month = `${MONTHS_LONG[at.month - 1] ?? ""} ${String(at.year)}`;
  return { key: `month-${month}`, label: month };
}

export interface GroupedRows<T> {
  readonly key: string;
  readonly label: string;
  readonly rows: readonly T[];
}

/** Consecutive rows that share a received group; the list is newest first, so groups come out in order. */
export function groupByReceived<T extends { readonly createdAt: string }>(rows: readonly T[], nowMs: number, zone: string = VENUE_TIME_ZONE): GroupedRows<T>[] {
  const groups: { key: string; label: string; rows: T[] }[] = [];
  for (const row of rows) {
    const group = receivedGroup(row.createdAt, nowMs, zone);
    const last = groups.at(-1);
    if (last !== undefined && last.key === group.key) last.rows.push(row);
    else groups.push({ key: group.key, label: group.label, rows: [row] });
  }
  return groups;
}

// ---------------------------------------------------------------------------
// The desk's greeting and opening sentence
// ---------------------------------------------------------------------------

export interface DeskGreeting {
  /** "Thursday 24 September" */
  readonly date: string;
  /** "Good evening, Elaine" */
  readonly greeting: string;
}

/** The venue's date and a greeting for its time of day. */
export function deskGreeting(nowMs: number, fullName: string | null, zone: string = VENUE_TIME_ZONE): DeskGreeting {
  const at = calendarParts(nowMs, zone);
  const date = `${WEEKDAYS_LONG[weekdayIndex(at.dayNumber)] ?? ""} ${String(at.day)} ${MONTHS_LONG[at.month - 1] ?? ""}`;
  const greeting = at.hour < 12 ? "Good morning" : at.hour < 18 ? "Good afternoon" : "Good evening";
  const firstName = fullName?.trim().split(/\s+/u)[0] ?? "";
  return { date, greeting: `${greeting}${firstName === "" ? "" : `, ${firstName}`}` };
}

/** The accepted proposals with no whole deposit on record, in the Proposals
 *  desk's own words for them. No more than that: a venue may want no deposit. */
export function depositsNotOnRecord(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "deposit" : "deposits"} not on record`;
}

/** The accepted proposals with an agreement nobody has signed, in the
 *  Proposals desk's own words for them. */
export function agreementsNotSigned(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "agreement" : "agreements"} not signed`;
}

/** The requests nobody has answered, from the floor and from clients alike. */
export function requestsWaiting(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "request" : "requests"} waiting`;
}

/** The events of the days ahead with guest numbers that a department has yet to be told. */
export function numbersToPassOn(count: number): string {
  return `${count.toLocaleString("en-GB")} ${count === 1 ? "event" : "events"} with guest numbers to pass on`;
}

/** What a client wrote that nobody has opened, who and under which request:
 *  "Morag wrote “Two are broken.” under Chairs × 10 · Grand Hall, which is finished". */
export function clientWrote(wrote: NonNullable<RequestsWaiting["wrote"]>): string {
  return `${wrote.by} wrote ${quoteUnheard(wrote.words)} under ${wrote.about}${wrote.finished ? ", which is finished" : ""}`;
}

/** A run of the opening sentence; the counts and the wait are set in bold. */
export type SummaryPart = string | { readonly strong: string; readonly tone?: "new" | "alarm" };

export function summaryText(parts: readonly SummaryPart[]): string {
  return parts.map((part) => typeof part === "string" ? part : part.strong).join("");
}

/** What needs attention now, from the real stage counts. Null until they are known. */
export function deskSummary(input: {
  readonly newCount: number | null;
  readonly reviewCount: number | null;
  readonly longestWaitingCreatedAt: string | null;
  readonly nowMs: number;
}): readonly SummaryPart[] | null {
  const { newCount, reviewCount, longestWaitingCreatedAt, nowMs } = input;
  if (newCount === null || reviewCount === null) return null;
  const review: SummaryPart[] = reviewCount === 0 ? [] : [
    " ", { strong: countPhrase(reviewCount, "under_review") }, ` ${reviewCount === 1 ? "is" : "are"} waiting for a decision.`,
  ];
  if (newCount === 0 && reviewCount === 0) return ["All caught up: nothing is waiting for a first look or a decision."];
  if (newCount === 0) return ["No new enquiries are waiting.", ...review];
  const age = longestWaitingCreatedAt === null ? null : relativeAge(longestWaitingCreatedAt, nowMs);
  return [
    { strong: countPhrase(newCount, "submitted"), tone: "new" },
    ` ${newCount === 1 ? "is" : "are"} waiting for a first look`,
    ...(age === null ? [] : [newCount === 1 ? "; it arrived " : "; the longest-waiting arrived ", { strong: age }]),
    ".",
    ...review,
  ];
}
