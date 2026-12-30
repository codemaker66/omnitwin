import {
  ACTIVITY_TYPES, BOOKING_KINDS, BOOKING_STATES, CLIENT_FILE_ENTRY_KINDS, DEPOSIT_PAYMENT_STATES, DEPOSIT_REQUEST_STATES, ENQUIRY_STATUSES,
  EVENT_STATUSES, FOLLOW_UP_TASK_STATUSES, OPPORTUNITY_STAGES, PAYMENT_DIRECTIONS, PROPOSAL_STATUSES, REQUEST_KINDS, REQUEST_OUTCOMES, REQUEST_STATES, SIGNED_BY_HAND_WAYS,
  THREAD_AUDIENCES, describeRequestKind, describeRequestOutcome, describeRequestState, occasionLabel,
  type ClientFileEntry, type ClientFileEntryKind, type ClientFileFacts, type LiveClientFile,
} from "@omnitwin/types";
import { BOARD_COPY } from "../../../pages/diary/board-copy.js";
import { msToWallInput } from "../../../pages/diary/lib/board-time.js";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { signedByHandWords } from "../../../lib/agreement-words.js";
import { paymentMethodWords } from "../../../lib/payment-words.js";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";
import { eventDateParts, eventLead, guestsPhrase, requestKind, requestWords, stageLabel, venueDate } from "../enquiries/enquiry-desk-format.js";
import { dealStageWords, dueIsPressing, dueWords } from "../pipeline/pipeline-desk-format.js";
import { proposalStatusWords } from "./clients-desk-format.js";

// ---------------------------------------------------------------------------
// A client's file in the office's words: every record the venue holds of one
// person, each said as the desk that keeps it says it, on the venue's own
// clock, with what is still to come set apart from what has been.
//
// The API sends what each record stores (packages/types client-file.ts). The
// tables below hold the words for every kind, state and type it can send, and
// a test holds them to the same shared lists; a kind or a state from a newer
// API is said in plain words, and a stored code is never shown.
// ---------------------------------------------------------------------------

/** What this reader's role opens. A line they may not open is still read,
 *  never offered as a way to a refusal. */
export interface FileReader {
  /** Deals, proposals, agreements and deposits: the pipeline's own gate. */
  readonly commercial: boolean;
  readonly diary: boolean;
  /** An event's day, and with it requests and conversations; a client's own
   *  saved layout, which the API opens to the venue floor alone, goes with it. */
  readonly events: boolean;
  /** Their calls and notes are listed beside this history, so it leaves them out. */
  readonly notesApart?: boolean;
}

export type FileOpening =
  | { readonly kind: "enquiry" | "deal" | "proposal"; readonly id: string; readonly says: string }
  | { readonly kind: "page"; readonly href: string; readonly says: string };

export interface FileLine {
  readonly key: string;
  /** What it is: "Enquiry", "Proposal version 2", "Agreement signed". */
  readonly what: string;
  /** What it is called, or null where the record gives it no name. */
  readonly title: string | null;
  readonly details: readonly string[];
  /** When, on the venue's clock: with the year for a line read on its own,
   *  and without it under a heading that gives the year. */
  readonly when: string;
  readonly whenInYear: string;
  /** The instant it is placed at, or null where the record gives none. */
  readonly at: string | null;
  /** Owed now: a follow-up due today or overdue. */
  readonly pressing: boolean;
  readonly opening: FileOpening | null;
}

export interface FileYear {
  readonly year: string;
  readonly lines: readonly FileLine[];
}

export interface LifetimeFact {
  readonly value: string;
  readonly label: string;
  /** "words" for a value that is a date or a phrase rather than a count;
   *  "muted" for one that says there is nothing yet. */
  readonly tone?: "words" | "muted";
}

export interface FileView {
  /** Soonest first; a follow-up with no date last. */
  readonly toCome: readonly FileLine[];
  /** Newest first, by the venue's own years. */
  readonly history: readonly FileYear[];
  readonly facts: readonly LifetimeFact[];
}

type Words = Readonly<Record<string, string>>;

function wordsFor<Code extends string>(codes: readonly Code[], say: (code: Code) => string): Words {
  return Object.fromEntries(codes.map((code) => [code, say(code)]));
}

function find(words: Words, code: string | undefined): string | null {
  return code !== undefined && Object.hasOwn(words, code) ? words[code] ?? null : null;
}

const KIND_WORDS: Readonly<Record<ClientFileEntryKind, string>> = {
  enquiry: "Enquiry",
  deal: "Deal",
  "deal-note": "Note",
  "follow-up": "Follow-up",
  proposal: "Proposal",
  "proposal-version": "Proposal version",
  agreement: "Agreement",
  signature: "Agreement signed",
  "recorded-signature": "Agreement recorded as signed",
  "deposit-request": "Deposit asked for",
  "deposit-payment": "Deposit payment",
  payment: "Payment",
  booking: "Booking",
  event: "Event",
  request: "Request",
  conversation: "Conversation",
};

const FOLLOW_UP_WORDS: Readonly<Record<(typeof FOLLOW_UP_TASK_STATUSES)[number], string>> = {
  open: "To do", done: "Done", cancelled: "Cancelled",
};

const DEPOSIT_REQUEST_WORDS: Readonly<Record<(typeof DEPOSIT_REQUEST_STATES)[number], string>> = {
  requested: "Not paid yet",
  processing: "Paid by bank, not yet confirmed",
  paid: "Paid",
  partially_refunded: "Paid, then partly refunded",
  refunded: "Paid, then refunded in full",
  mismatch: "Paid a different amount: check it in Stripe",
  cancelled: "Withdrawn",
};

const DEPOSIT_PAYMENT_WORDS: Readonly<Record<(typeof DEPOSIT_PAYMENT_STATES)[number], string>> = {
  open: "Payment page opened, nothing paid",
  declined: "Declined",
  processing: "Paid by bank, not yet confirmed",
  paid: "Paid",
  partially_refunded: "Partly refunded",
  refunded: "Refunded in full",
  failed: "The bank payment failed",
  expired: "The payment page lapsed unpaid",
  mismatch: "Not the amount asked for: check it in Stripe",
};

/** Money the venue wrote down itself: in from the client, or back to them. */
const PAYMENT_WORDS: Readonly<Record<(typeof PAYMENT_DIRECTIONS)[number], string>> = {
  received: "Payment received",
  given_back: "Money given back",
};

const BOOKING_WORDS: Readonly<Record<(typeof BOOKING_STATES)[number], string>> = {
  ink: BOARD_COPY.legend.ink,
  hold: BOARD_COPY.legend.hold,
  prospect: BOARD_COPY.legend.prospect,
  internal_block: BOARD_COPY.legend.internal_block,
  viewing: BOARD_COPY.legend.viewing,
  released: "Released",
  expired: "Expired",
  cancelled: "Cancelled",
  lost: "Lost",
};

const EVENT_WORDS: Readonly<Record<(typeof EVENT_STATUSES)[number], string>> = {
  draft: "Draft",
  proposed: "Proposed",
  confirmed: "Confirmed",
  in_planning: "In planning",
  ready_for_ops: "Ready for the day",
  executed: "Took place",
  closed: "Closed",
  cancelled: "Cancelled",
  lost: "Lost",
};

const NOTE_WORDS: Readonly<Record<(typeof ACTIVITY_TYPES)[number], string>> = {
  note: "Note",
  call: "Call",
  email: "Email",
  meeting: "Meeting",
  proposal: "Note on a proposal",
  system: "Note made by Venviewer",
};

const AUDIENCE_WORDS: Readonly<Record<(typeof THREAD_AUDIENCES)[number], string>> = {
  "staff-private": "Within the team",
  "client-facing": "With the client",
};

const NO_WORDS: Words = {};

const STATE_WORDS: Readonly<Record<ClientFileEntryKind, Words>> = {
  enquiry: wordsFor(ENQUIRY_STATUSES, (state) => stageLabel(state)),
  deal: wordsFor(OPPORTUNITY_STAGES, dealStageWords),
  "deal-note": NO_WORDS,
  "follow-up": FOLLOW_UP_WORDS,
  proposal: wordsFor(PROPOSAL_STATUSES, proposalStatusWords),
  "proposal-version": NO_WORDS,
  agreement: NO_WORDS,
  signature: NO_WORDS,
  "recorded-signature": { taken_back: "Record taken back" },
  "deposit-request": DEPOSIT_REQUEST_WORDS,
  "deposit-payment": DEPOSIT_PAYMENT_WORDS,
  payment: { taken_back: "Record taken back" },
  booking: BOOKING_WORDS,
  event: EVENT_WORDS,
  request: wordsFor(REQUEST_STATES, describeRequestState),
  conversation: NO_WORDS,
};

const TYPE_WORDS: Readonly<Record<ClientFileEntryKind, Words>> = {
  enquiry: NO_WORDS,
  deal: NO_WORDS,
  "deal-note": NOTE_WORDS,
  "follow-up": NO_WORDS,
  proposal: NO_WORDS,
  "proposal-version": NO_WORDS,
  agreement: NO_WORDS,
  signature: NO_WORDS,
  "recorded-signature": wordsFor(SIGNED_BY_HAND_WAYS, (how) => `Agreement signed ${signedByHandWords(how) ?? ""}`.trim()),
  "deposit-request": NO_WORDS,
  "deposit-payment": NO_WORDS,
  payment: PAYMENT_WORDS,
  booking: wordsFor(BOOKING_KINDS, (kind) => BOOKING_WORDS[kind]),
  event: NO_WORDS,
  request: wordsFor(REQUEST_KINDS, describeRequestKind),
  conversation: AUDIENCE_WORDS,
};

const OUTCOME_WORDS: Words = wordsFor(REQUEST_OUTCOMES, describeRequestOutcome);

function knownKind(kind: string): ClientFileEntryKind | null {
  return CLIENT_FILE_ENTRY_KINDS.find((known) => known === kind) ?? null;
}

/** The office's word for a kind of record; one this page does not know yet
 *  is said to be a record, never by its code. */
export function entryKindWords(kind: string): string {
  const known = knownKind(kind);
  return known === null ? "Another record" : KIND_WORDS[known];
}

/** The office's words for a stored state, or null where there are none. */
export function entryStateWords(kind: string, state: string | undefined): string | null {
  const known = knownKind(kind);
  return known === null ? null : find(STATE_WORDS[known], state);
}

/** The office's words for a stored type, or null where there are none. */
export function entryTypeWords(kind: string, type: string | undefined): string | null {
  const known = knownKind(kind);
  return known === null ? null : find(TYPE_WORDS[known], type);
}

// ---------------------------------------------------------------------------
// The venue's clock
// ---------------------------------------------------------------------------

interface WallMoment {
  /** "2027-06-05", the venue's own day. */
  readonly day: string;
  /** "15:00" */
  readonly time: string;
}

function wallMoment(iso: string | undefined): WallMoment | null {
  const ms = iso === undefined ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const at = msToWallInput(ms);
  return { day: at.slice(0, 10), time: at.slice(11, 16) };
}

function dayWords(day: string, withYear: boolean): string {
  const parts = eventDateParts(day);
  if (parts === null) return "Date not recorded";
  return withYear ? parts.full : `${parts.weekday} ${parts.day} ${parts.month}`;
}

/** "Tue 22 Sep 2026, 09:14" on the venue's clock. */
export function fileMoment(iso: string, withYear = true): string {
  const at = wallMoment(iso);
  return at === null ? "Date not recorded" : `${dayWords(at.day, withYear)}, ${at.time}`;
}

/** An evening that runs past midnight still belongs to the day it began. */
const LATE_NIGHT = "06:00";

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** "Sat 5 Jun 2027, 15:00–00:30"; "Fri 4 Jun 2027, 15:00 to Sun 6 Jun 2027,
 *  11:00" once it runs past the night; the start alone where no end is kept. */
export function fileSpan(startsAt: string, endsAt: string | undefined, withYear = true): string {
  const start = wallMoment(startsAt);
  if (start === null) return "Date not recorded";
  const end = wallMoment(endsAt);
  const from = `${dayWords(start.day, withYear)}, ${start.time}`;
  if (end === null) return from;
  if (end.day === start.day || (end.day === nextDay(start.day) && end.time <= LATE_NIGHT)) return `${from}–${end.time}`;
  return `${from} to ${dayWords(end.day, withYear)}, ${end.time}`;
}

// ---------------------------------------------------------------------------
// One line
// ---------------------------------------------------------------------------

/** Bookings that still stand (not released, lapsed, cancelled or lost). */
const STANDING_BOOKINGS: ReadonlySet<string> = new Set<string>(BOOKING_KINDS);
const ENDED_EVENTS: ReadonlySet<string> = new Set<(typeof EVENT_STATUSES)[number]>(["executed", "closed", "cancelled", "lost"]);
const OFF_EVENTS: ReadonlySet<string> = new Set<(typeof EVENT_STATUSES)[number]>(["cancelled", "lost"]);

/** Over once its end has passed; one with no end, once its venue day has. */
function isOver(facts: ClientFileFacts, nowMs: number): boolean {
  if (facts.endsAt !== undefined) return Date.parse(facts.endsAt) <= nowMs;
  const start = wallMoment(facts.startsAt);
  return start === null || start.day < msToWallInput(nowMs).slice(0, 10);
}

type Place = { readonly where: "to-come"; readonly at: string | null } | { readonly where: "history"; readonly at: string };

/** Where a line stands: ahead, at its own time; or in the history, a function
 *  that took place at the time it did, a finished task when it was done, and
 *  everything else when the venue recorded it. */
function placeOf(entry: ClientFileEntry, nowMs: number): Place {
  const facts = entry.facts;
  if (facts === undefined) return { where: "history", at: entry.at };
  if (entry.kind === "follow-up") {
    if (facts.state === "open") return { where: "to-come", at: facts.dueAt ?? null };
    return { where: "history", at: facts.state === "done" ? facts.doneAt ?? entry.at : entry.at };
  }
  if ((entry.kind !== "booking" && entry.kind !== "event") || facts.startsAt === undefined || facts.state === undefined) {
    return { where: "history", at: entry.at };
  }
  const stands = entry.kind === "booking" ? STANDING_BOOKINGS.has(facts.state) : !OFF_EVENTS.has(facts.state);
  if (!stands) return { where: "history", at: entry.at };
  if (isOver(facts, nowMs)) return { where: "history", at: facts.startsAt };
  return entry.kind === "event" && ENDED_EVENTS.has(facts.state) ? { where: "history", at: entry.at } : { where: "to-come", at: facts.startsAt };
}

function money(facts: ClientFileFacts): string | null {
  return facts.amountMinor === undefined || facts.currency === undefined ? null : formatMinorAsCurrency(facts.amountMinor, facts.currency);
}

function versionWords(version: number | undefined): string | null {
  return version === undefined ? null : `version ${version.toLocaleString("en-GB")}`;
}

interface Said {
  readonly what: string;
  readonly title: string | null;
  readonly details: readonly (string | null)[];
}

/** What a record is and what it says, without when. `placed`: the line stands
 *  at the function's own time, which it then need not repeat. */
function say(entry: ClientFileEntry, facts: ClientFileFacts, placed: boolean): Said {
  const state = entryStateWords(entry.kind, facts.state);
  const type = entryTypeWords(entry.kind, facts.type);
  const what = entryKindWords(entry.kind);
  const title = facts.title ?? null;
  const guests = statedGuestCount(facts.guests);
  const forDay = placed || facts.startsAt === undefined ? null : `for ${fileSpan(facts.startsAt, facts.endsAt)}`;
  const known = knownKind(entry.kind);
  switch (known) {
    case "enquiry": {
      // An access request, or an enquiry about Venviewer itself, asks for no date or room.
      const asks = requestKind(facts.type ?? null);
      if (asks !== null) return { what: requestWords(asks).label, title: null, details: [facts.state === undefined ? null : stageLabel(facts.state, true)] };
      const day = eventDateParts(facts.day ?? null);
      return {
        what, title: `${occasionLabel(facts.type) ?? "Occasion not given"}, ${day === null ? "no date given" : `for ${day.full}`}`,
        details: [state, guests === null ? null : guestsPhrase(guests), facts.room ?? "room not chosen"],
      };
    }
    case "deal": {
      const worth = money(facts);
      const day = eventDateParts(facts.day ?? null);
      // The day a deal was won or lost, where its timeline says. The day an
      // archived one was filed is not that day, and one still being worked on gives none.
      const since = facts.state === "won" || facts.state === "lost" ? wallMoment(facts.stateSince)?.day : undefined;
      const stands = state === null || since === undefined ? state : `${state} on ${dayWords(since, true)}`;
      return {
        what, title,
        details: [
          facts.won === true && facts.state === "archived" ? "Won, now archived" : stands, worth === null ? null : `worth ${worth}`,
          day === null ? null : `for ${day.full}`, guests === null ? null : guestsPhrase(guests),
        ],
      };
    }
    case "deal-note":
      return { what: type ?? what, title: facts.text ?? null, details: [] };
    case "follow-up":
      // One still to do says when it is due, and that it stands among what is to come.
      return { what, title, details: [facts.state === "open" ? null : state] };
    case "proposal":
      return {
        what, title,
        details: [state, facts.sentAt === undefined ? null
          : `${facts.version === undefined ? "sent" : `${versionWords(facts.version) ?? ""} sent`} ${fileMoment(facts.sentAt)}`],
      };
    case "proposal-version":
      return { what: facts.version === undefined ? what : `Proposal ${versionWords(facts.version) ?? ""}`, title, details: [] };
    case "agreement":
      return { what, title, details: [versionWords(facts.version)] };
    case "signature":
      return { what, title, details: [facts.signer === undefined ? null : `by ${facts.signer}`, versionWords(facts.version)] };
    case "recorded-signature": {
      const day = eventDateParts(facts.day ?? null);
      return {
        what: type ?? what, title,
        details: [state, facts.signer === undefined ? null : `by ${facts.signer}`, day === null ? null : `on ${day.full}`, versionWords(facts.version)],
      };
    }
    case "deposit-request":
    case "deposit-payment":
      return { what, title: money(facts), details: [state, title] };
    case "payment": {
      const day = eventDateParts(facts.day ?? null);
      return { what: type ?? what, title: money(facts), details: [state, paymentMethodWords(facts.method), day === null ? null : `on ${day.full}`, title] };
    }
    case "booking": {
      const option = facts.state === "hold" ? BOARD_COPY.decisions.option(facts.rank ?? null, facts.joint ?? false) : state;
      const exited = facts.state !== undefined && !STANDING_BOOKINGS.has(facts.state);
      // A viewing and a house block are named for what they are, and say it once.
      const named = facts.type === "viewing" || facts.type === "internal_block" ? type ?? what : what;
      return {
        what: named, title,
        // One that no longer stands says what it was.
        details: [option === named ? null : option, exited && type !== null && type !== named ? `was ${type}` : null, facts.room ?? null, forDay],
      };
    }
    case "event":
      return { what, title, details: [state, facts.startsAt === undefined ? "no date yet" : forDay] };
    case "request":
      return {
        what, title: type === null ? null : `${type}${facts.quantity === undefined ? "" : ` × ${facts.quantity.toLocaleString("en-GB")}`}`,
        details: [facts.text ?? null, find(OUTCOME_WORDS, facts.outcome) ?? state],
      };
    case "conversation":
      return {
        what, title,
        details: [type, facts.messages === undefined ? null : `${facts.messages.toLocaleString("en-GB")} ${facts.messages === 1 ? "message" : "messages"}`],
      };
    case null:
      return { what, title: null, details: [] };
  }
}

function routeId(route: string, desk: "opportunities" | "proposals"): string | null {
  const [, first, id] = route.split("/");
  return first === desk && id !== undefined && id !== "" ? id : null;
}

function diaryDay(startsAt: string | undefined): string | null {
  const day = wallMoment(startsAt)?.day;
  return day === undefined ? null : `/diary?${new URLSearchParams({ date: day, goto: day }).toString()}`;
}

/** Where a line opens: the desk that keeps the record, if this reader opens
 *  that desk, or null. A request and a conversation have no page of their own,
 *  so they open the event, or the day in the Diary, that they are about. */
function openingOf(entry: ClientFileEntry, reader: FileReader, startOf: ReadonlyMap<string, string>): FileOpening | null {
  const facts = entry.facts ?? {};
  const event = (id: string | undefined, says: string): FileOpening | null =>
    id === undefined || !reader.events ? null : { kind: "page", href: `/ops/events/${encodeURIComponent(id)}`, says };
  const diary = (startsAt: string | undefined, says: string): FileOpening | null => {
    const href = reader.diary ? diaryDay(startsAt) : null;
    return href === null ? null : { kind: "page", href, says };
  };
  const known = knownKind(entry.kind);
  switch (known) {
    case "enquiry":
      return { kind: "enquiry", id: entry.id, says: "opens the enquiry" };
    case "deal":
    case "deal-note":
    case "follow-up": {
      const id = reader.commercial ? routeId(entry.route, "opportunities") : null;
      return id === null ? null : { kind: "deal", id, says: "opens the deal" };
    }
    case "proposal":
    case "proposal-version":
    case "agreement":
    case "signature":
    case "recorded-signature":
    case "deposit-request":
    case "deposit-payment":
    case "payment": {
      const id = reader.commercial ? routeId(entry.route, "proposals") : null;
      return id === null ? null : { kind: "proposal", id, says: "opens the proposal" };
    }
    case "booking":
      return diary(facts.startsAt, "opens that day in the Diary");
    case "event":
      return event(entry.id, "opens the event");
    case "request":
    case "conversation":
      return event(facts.eventId, "opens the event it is about")
        ?? diary(facts.bookingId === undefined ? undefined : startOf.get(facts.bookingId), "opens its day in the Diary");
    case null:
      return null;
  }
}

function lineOf(entry: ClientFileEntry, place: Place, reader: FileReader, startOf: ReadonlyMap<string, string>, nowMs: number): FileLine {
  const facts = entry.facts ?? {};
  const placedAtStart = facts.startsAt !== undefined && place.at === facts.startsAt && (entry.kind === "booking" || entry.kind === "event");
  // An API from before it sent what a line is made of gives only its kind and its time.
  const said: Said = entry.facts === undefined ? { what: entryKindWords(entry.kind), title: null, details: [] } : say(entry, facts, placedAtStart);
  const task = entry.kind === "follow-up" && place.where === "to-come";
  const due = { stage: "new", nextActionDueAt: facts.dueAt ?? null, closedAt: null, updatedAt: entry.at } as const;
  const when = (withYear: boolean): string => task ? dueWords(due, nowMs)
    : placedAtStart && facts.startsAt !== undefined ? fileSpan(facts.startsAt, facts.endsAt, withYear)
      : fileMoment(place.at ?? entry.at, withYear);
  const lead = place.where !== "to-come" || !placedAtStart || facts.startsAt === undefined ? null
    // Begun and not yet over: now, or today where no end is recorded.
    : Date.parse(facts.startsAt) <= nowMs ? (facts.endsAt === undefined ? "today" : "now")
      : eventLead(wallMoment(facts.startsAt)?.day ?? null, nowMs);
  return {
    key: `${entry.kind}:${entry.id}`, what: said.what, title: said.title,
    details: [...said.details, lead].filter((part): part is string => part !== null && part !== ""),
    when: when(true), whenInYear: when(false), at: place.at,
    pressing: task && dueIsPressing(due, nowMs), opening: openingOf(entry, reader, startOf),
  };
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

function count(value: number, one: string, many: string): LifetimeFact {
  return { value: value.toLocaleString("en-GB"), label: value === 1 ? one : many };
}

/** Since when, and for the commercial team what won deals were worth, each
 *  currency its own sum. "Since" is the first thing on record of them, never
 *  the day an account was made; a file that is not whole, or not all shown to
 *  this role, says only "at least". Where enquiries of theirs are in other
 *  files, or the API does not say, none on this page is not none: a fact that
 *  would say so is left out. So is what was won, where an older API sends a
 *  deal without saying whether it was. */
function factsOf(file: LiveClientFile, reader: FileReader): LifetimeFact[] {
  const allHere = file.enquiriesElsewhere === 0;
  const first = file.entries.reduce<string | null>((earliest, entry) =>
    (earliest === null || Date.parse(entry.at) < Date.parse(earliest) ? entry.at : earliest), null);
  const since = first === null ? null : venueDate(first);
  const sinceFacts: LifetimeFact[] = since === null && !allHere ? [] : [{
    value: since ?? "Not recorded",
    label: file.complete && allHere && notShownWords(reader) === null ? "with the venue since" : "with the venue since at least",
    tone: since === null ? "muted" : "words",
  }];
  if (!reader.commercial) {
    const asked = file.entries.filter((entry) => entry.kind === "enquiry").length;
    if (allHere) return [...sinceFacts, count(asked, "enquiry", "enquiries")];
    return asked === 0 ? sinceFacts : [...sinceFacts, count(asked, "enquiry on this page", "enquiries on this page")];
  }
  const deals = file.entries.filter((entry) => entry.kind === "deal");
  const wonByCurrency = new Map<string, number>();
  let won = 0;
  let withWorth = 0;
  for (const { facts } of deals) {
    if (facts?.won !== true) continue;
    won += 1;
    if (facts.amountMinor !== undefined && facts.currency !== undefined) {
      withWorth += 1;
      wonByCurrency.set(facts.currency, (wonByCurrency.get(facts.currency) ?? 0) + facts.amountMinor);
    }
  }
  const worth = [...wonByCurrency].map(([currency, minor]) => formatMinorAsCurrency(minor, currency)).join(" + ");
  const dealsFacts = deals.length === 0 && !allHere ? [] : [count(deals.length, "deal", "deals")];
  if (deals.some((deal) => deal.facts === undefined)) return [...sinceFacts, ...dealsFacts];
  if (won === 0) return [...sinceFacts, ...dealsFacts, ...(allHere ? [{ value: "None yet", label: "won", tone: "muted" } as const] : [])];
  return [...sinceFacts, ...dealsFacts,
    worth === "" ? { value: won.toLocaleString("en-GB"), label: "won, worth not recorded" }
      // A sum of only some of them says how many it leaves out.
      : { value: worth, label: withWorth === won ? "won" : `won, and ${(won - withWorth).toLocaleString("en-GB")} more with no worth recorded` }];
}

/** Every record of the file once: what is still to come, soonest first, then
 *  the history, newest first. */
export function fileView(file: LiveClientFile, reader: FileReader, nowMs: number): FileView {
  const startOf = new Map(file.entries.flatMap((entry) =>
    (entry.kind === "booking" && entry.facts?.startsAt !== undefined ? [[entry.id, entry.facts.startsAt] as const] : [])));
  const toCome: FileLine[] = [];
  const past: { readonly line: FileLine; readonly at: string }[] = [];
  for (const entry of file.entries) {
    // Shown whole, with who wrote it, in the notes of their own.
    if (reader.notesApart === true && entry.kind === "deal-note" && entry.facts?.type !== "system") continue;
    const place = placeOf(entry, nowMs);
    const line = lineOf(entry, place, reader, startOf, nowMs);
    if (place.where === "to-come") toCome.push(line);
    else past.push({ line, at: place.at });
  }
  toCome.sort((a, b) => (a.at === null ? Number.POSITIVE_INFINITY : Date.parse(a.at)) - (b.at === null ? Number.POSITIVE_INFINITY : Date.parse(b.at)) || 0);
  // A stable sort over the file's own order, turned round: of two records made
  // at one moment, the later one is still the newer.
  past.reverse().sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const history: { year: string; lines: FileLine[] }[] = [];
  for (const { line, at } of past) {
    const year = wallMoment(at)?.day.slice(0, 4) ?? "Date not recorded";
    const last = history.at(-1);
    if (last?.year === year) last.lines.push(line);
    else history.push({ year, lines: [line] });
  }
  return { toCome, history, facts: factsOf(file, reader) };
}

/** What a line says under its title, as one phrase. */
export function detailWords(line: FileLine): string {
  const words = line.details.join(" · ");
  return words.charAt(0).toLocaleUpperCase("en-GB") + words.slice(1);
}

/** What the line is read out as, its year said and where it opens. */
export function lineLabel(line: FileLine): string {
  return [line.what, line.title, ...line.details, line.when, line.opening?.says ?? null]
    .filter((part): part is string => part !== null).join(", ");
}

// ---------------------------------------------------------------------------
// Who they are
// ---------------------------------------------------------------------------

function sentence(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
}

/** How the venue has them on record, in words anyone can read: "In the People
 *  Book, with a Venviewer account, and as a guest who enquired." */
export function recordsWords(records: LiveClientFile["person"]["records"]): string {
  const of = (kind: string): number => records.filter((record) => record.kind === kind).length;
  const [contacts, users, leads] = [of("contact"), of("user"), of("lead")];
  const parts = [
    contacts === 0 ? null : contacts === 1 ? "in the People Book" : `in the People Book ${contacts === 2 ? "twice" : `${String(contacts)} times`}`,
    users === 0 ? null : users === 1 ? "with a Venviewer account" : `with ${String(users)} Venviewer accounts`,
    leads === 0 ? null : leads === 1 ? "as a guest who enquired" : `as a guest who enquired from ${String(leads)} email addresses`,
  ].filter((part): part is string => part !== null);
  if (parts.length === 0) return "";
  const joined = contacts + users + leads > 1 ? " This page joins them." : "";
  return `On record ${sentence(parts)}.${joined}`;
}

/** What this role is not shown of a file, so a short file is never read as
 *  the whole of it; null where it is shown everything. */
export function notShownWords(reader: FileReader): string | null {
  const kept = [
    ...(reader.commercial ? [] : ["deals", "proposals", "agreements", "deposits"]),
    ...(reader.events ? [] : ["events", "requests", "conversations"]),
    ...(reader.diary ? [] : ["Diary bookings"]),
  ];
  return kept.length === 0 ? null : `Your role is not shown ${sentence(kept)}, so there may be more on record.`;
}

/** The enquiries sent from an account or an address of theirs that this page
 *  does not hold, and where this reader finds them; null where there are none,
 *  or where an API from before it said does not say. */
export function elsewhereWords(file: LiveClientFile, reader: FileReader): string | null {
  const elsewhere = file.enquiriesElsewhere ?? 0;
  if (elsewhere === 0) return null;
  const one = elsewhere === 1;
  const filed = reader.commercial ? `, and in the file of anyone ${one ? "it is" : "they are"} filed under` : "";
  return `${elsewhere.toLocaleString("en-GB")} ${one ? "enquiry" : "enquiries"} from the same account or email address ${one ? "is" : "are"} not on this page. ${
    one ? "It is" : "They are"} on the Enquiries desk${filed}.`;
}

/** What a page with no line on it says: that there is no enquiry, only where
 *  the API says there is none. */
export function nothingWords(file: LiveClientFile, reader: FileReader): string {
  if (file.enquiriesElsewhere === 0) return "Nothing is recorded with them yet: no enquiry, no booking.";
  return elsewhereWords(file, reader) ?? "This page holds no enquiry and no booking.";
}
