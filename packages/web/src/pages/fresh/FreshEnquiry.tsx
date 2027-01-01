import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactElement,
  type RefObject,
} from "react";
import {
  GUEST_ENQUIRY_LATEST_EVENT_DATE,
  GUEST_ENQUIRY_LIMITS,
  TRADES_HALL_ENQUIRY_VENUE_SLUG,
  type PublishedRoomSlug,
} from "@omnitwin/types";
import { ActivityIndicator } from "../../components/shared/Activity.js";
import { EnquiryTrapField, useEnquiryTrap } from "../../components/shared/EnquiryTrap.js";
import { reachedButUnread } from "../../api/client.js";
import { submitGuestEnquiry } from "../../api/configurations.js";
import { ENQUIRY_ANSWER_LIMIT_MS, enquiryFailureTeller } from "../../api/enquiry-limit-words.js";
import { isValidEmail } from "../../lib/email-validation.js";
import { guestToday } from "../../lib/guest-today.js";
import { VisitContext } from "../../lib/visit.js";
import {
  FRESH_CONTACT_PHONE_DISPLAY,
  FRESH_CONTACT_PHONE_HREF,
  FRESH_ENQUIRY_CHANGED_SINCE,
  FRESH_ENQUIRY_COPIED,
  FRESH_ENQUIRY_COPY_ACTION,
  FRESH_ENQUIRY_COPY_REFUSED,
  FRESH_ENQUIRY_CRAFT_PREFIX,
  FRESH_ENQUIRY_DATE_AFTER_LAST,
  FRESH_ENQUIRY_DATE_BEFORE_TODAY,
  FRESH_ENQUIRY_DATE_LABEL,
  FRESH_ENQUIRY_DATE_NOT_A_DATE,
  FRESH_ENQUIRY_EMAIL_INVALID,
  FRESH_ENQUIRY_EMAIL_LABEL,
  FRESH_ENQUIRY_EMAIL_REQUIRED,
  FRESH_ENQUIRY_EVENT_LABEL,
  FRESH_ENQUIRY_GUESTS_LABEL,
  FRESH_ENQUIRY_GUESTS_PROMPT,
  FRESH_ENQUIRY_GUESTS_REFUSED,
  FRESH_ENQUIRY_NAME_LABEL,
  FRESH_ENQUIRY_OCCASION_PROMPT,
  FRESH_ENQUIRY_OPTIONAL,
  FRESH_ENQUIRY_OR_CALL,
  FRESH_ENQUIRY_PHONE_LABEL,
  FRESH_ENQUIRY_PRIVACY_HREF,
  FRESH_ENQUIRY_PRIVACY_LINK,
  FRESH_ENQUIRY_PRIVACY_NOTE,
  FRESH_ENQUIRY_REFUSED,
  FRESH_ENQUIRY_ROOM_LABEL,
  FRESH_ENQUIRY_SENDING,
  FRESH_ENQUIRY_SENT_LINE,
  FRESH_ENQUIRY_SENT_TITLE,
  FRESH_ENQUIRY_SUBMIT,
  FRESH_ENQUIRY_UNANSWERED,
} from "./fresh-copy.js";
import {
  ENQUIRY_EVENT_TYPES,
  ENQUIRY_ROOM_NAMES,
  alsoFitsSentence,
  composeEnquiry,
  enquiryYear,
  fitReport,
  fitSentence,
  publishedForSentence,
  weddingRateLine,
  weddingScopeNote,
  type EnquiryEventKey,
  type EnquiryRoom,
} from "./enquiry-fit.js";
import { ENQUIRY_WAITING_PHOTO, enquiryPhoto } from "./enquiry-photos.js";
import { roomFromQuery } from "./enquiry-room.js";
import { enquiryAt, keepAt } from "./kept-enquiry.js";
import { EnquiryRoomStage } from "./EnquiryRoomStage.js";
import { Inked, LetterInk, tied, useRewritten } from "./letter-ink.js";
import { LetterGoing, LetterHead, letterMayGo } from "./LetterGoing.js";

// -----------------------------------------------------------------------------
// FreshEnquiry — the Enquiry Composer, the one real form on the public site.
//
// Lifted out of FreshPage in T-616 so the canonical home at `/` and the
// about-and-enquiry page at /fresh render the SAME composer rather than two
// drifting copies. Nothing about its behaviour changed in the move except the
// removal of the "open in your email app" mailto: gate line 4 asks that every
// Enquire post to /public/enquiries, and a mailto beside the send button was a
// second path out of the page that left no row in `enquiries`. The venue's
// phone number stays on screen throughout, which is the fallback that actually
// reaches a person when the POST fails.
//
// State stays tiny: an occasion, a guest count (kept as text so half-typed
// numbers don't judder the answer) and a date, each empty until the visitor
// gives it. Nothing is chosen for them: what they did not give is not sent and
// is not shown as given, and only the email is required (T-1036). Everything
// said below the fields is computed by enquiry-fit from what they gave and the
// venue's published figures.
//
// The links beside the form open their page inside the app. The form is as it
// was left when the visitor comes back from one, a confirmation included
// (kept-enquiry.ts), and a Send goes on to its answer without the form.
// -----------------------------------------------------------------------------

type EnquirySendState = "idle" | "sending" | "sent" | "error";

/** A Craft's name as the quiz sends it: words of letters joined by spaces,
 *  ampersands, apostrophes or hyphens ("THE BONNETMAKERS & DYERS"). */
const CRAFT_NAME = /^\p{L}[\p{L} &'’-]{0,78}\p{L}$/u;

/**
 * The Craft the Trades House quiz drew, from `?craft=`, or null.
 *
 * A query string is untrusted input and this one is written into a message
 * sent in the visitor's name, so anything that is not shaped like a Craft's
 * name — digits, links, punctuation, more than one line — is dropped rather
 * than cleaned up. The quiz sets its names in capitals; a sentence reads them
 * as words, so "THE HAMMERMEN" becomes "The Hammermen".
 */
export function craftFromQuery(search: string): string | null {
  const raw = new URLSearchParams(search).get("craft");
  if (raw === null) return null;
  const collapsed = raw.replace(/\s+/gu, " ").trim();
  if (!CRAFT_NAME.test(collapsed)) return null;
  return collapsed
    .toLowerCase()
    .replace(/(^|[ -])(\p{L})/gu, (_match: string, lead: string, letter: string) => `${lead}${letter.toUpperCase()}`);
}

/** The fewest and the most guests the form takes, which the field is given as
 *  its min and max. */
const FEWEST_GUESTS = 2;
const MOST_GUESTS = 999;

/**
 * The count the guest field holds, or null when it holds none. Digits are read
 * as they stand: "2e2", "60.9" and "-5", which a number field takes, are no
 * count, and none of them is turned into another number.
 */
export function guestCountFrom(typed: string): number | null {
  const digits = typed.trim();
  if (!/^[0-9]+$/u.test(digits)) return null;
  const count = Number(digits);
  return count >= FEWEST_GUESTS && count <= MOST_GUESTS ? count : null;
}

/** Whether Send is held on what stands in the guest field. Nothing is no
 *  problem: no number was given. */
function guestsRefused(typed: string): boolean {
  return typed.trim() !== "" && guestCountFrom(typed) === null;
}

/** Why the front door holds Send on its date field. */
export type EventDateRefusal = "not-on-calendar" | "after-last" | "before-today";

/** Each refusal in the owner's words (fresh-copy.ts, 14 November 2026). */
const DATE_REFUSAL_WORDS: Readonly<Record<EventDateRefusal, string>> = {
  "not-on-calendar": FRESH_ENQUIRY_DATE_NOT_A_DATE,
  "after-last": FRESH_ENQUIRY_DATE_AFTER_LAST,
  "before-today": FRESH_ENQUIRY_DATE_BEFORE_TODAY,
};

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/**
 * Why Send holds a date the guest gave, or null when the enquiry may go: no
 * date at all is no refusal. The form sets noValidate, so it checks the date
 * itself (Blake, 13 and 14 November 2026; review of #405, Q3), in this order.
 * A day the calendar does not have (30 February; a thirteenth month; year
 * 0000, which the API refuses) comes first, since it cannot be compared with
 * today. A browser's own date control never hands the page such a value (it
 * gives none at all, and FreshEnquiry reads the control's validity for that:
 * FieldCheck's unreadable); this is for a browser that draws the field as plain
 * text. Then a year past GUEST_ENQUIRY_LATEST_EVENT_DATE, the year of five
 * digits a doubled key gives (20277), which is a real day and after today, so
 * it is never told "from today onwards". Then a day before `today`, the
 * guest's own (guestToday), read when the form is checked.
 */
export function eventDateRefusal(dateISO: string, today: string): EventDateRefusal | null {
  if (dateISO === "") return null;
  const [, yearText, monthText, dayText] = /^(\d{4,})-(\d{2})-(\d{2})$/u.exec(dateISO) ?? [];
  if (yearText === undefined || monthText === undefined || dayText === undefined) return "not-on-calendar";
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return "not-on-calendar";
  // A year of five digits or more sorts before "9999" as text, so it is
  // named by its length; a date of four is compared as the API's text is.
  if (yearText.length > 4 || dateISO > GUEST_ENQUIRY_LATEST_EVENT_DATE) return "after-last";
  return dateISO < today ? "before-today" : null;
}

/** What the page answers to what they gave: its reply, and the quieter lines under it. */
interface EnquiryAnswer {
  readonly fit: string;
  readonly also: readonly string[];
}

/** An occasion and a count are answered with the rooms' published figures; an
 *  occasion and a room of theirs with what that room is published for. Until
 *  then the reply asks for the one that is missing. */
function answerFor(fields: EnquiryFields): EnquiryAnswer {
  const { eventKey, dateISO } = fields;
  // Null too while what stands in the field is no count: it is then not given.
  const guests = guestCountFrom(fields.guestsText);
  const room = fields.room?.slug ?? null;
  if (eventKey === null) {
    return { fit: guests === null ? FRESH_ENQUIRY_GUESTS_PROMPT : FRESH_ENQUIRY_OCCASION_PROMPT, also: [] };
  }
  // No rates for a day that Send would hold: in January some still type last year.
  const rates = eventKey === "wedding" && eventDateRefusal(dateISO, guestToday()) === null
    ? weddingRateLine(enquiryYear(dateISO))
    : null;
  if (guests === null) {
    return room === null
      ? { fit: FRESH_ENQUIRY_GUESTS_PROMPT, also: [] }
      : { fit: publishedForSentence(eventKey, room), also: rates === null ? [] : [rates] };
  }
  const report = fitReport(eventKey, guests);
  const scope = eventKey === "wedding" ? weddingScopeNote(guests) : null;
  return {
    fit: fitSentence(report, room),
    also: [alsoFitsSentence(report, room), rates, scope].filter((line): line is string => line !== null && line !== ""),
  };
}

/** The form's fields, as the visitor left them. */
interface EnquiryFields {
  readonly eventKey: EnquiryEventKey | null;
  readonly guestsText: string;
  readonly dateISO: string;
  /** The room they came from, or null when none is known or it is taken off. */
  readonly room: EnquiryRoom | null;
  readonly name: string;
  readonly email: string;
  readonly phone: string;
}

/** An enquiry written out: the fields it is made from, its subject and its letter. */
interface WrittenEnquiry {
  readonly fields: EnquiryFields;
  readonly subject: string;
  /** The whole letter, the Craft's note with it: what the visitor reads is
   *  what is posted and what is copied. */
  readonly letter: string;
}

/** What became of a Send: null once the hall has the enquiry, or what the
 *  visitor is told where it did not go or nobody can tell. */
type SendOutcome = string | null;

/** A Send, which goes on while another page is on the screen. */
interface MadeSend {
  /** What was posted, and what the page shows from then on. */
  readonly copy: WrittenEnquiry;
  readonly answer: Promise<SendOutcome>;
  /** That answer, from the moment it is known. */
  outcome?: SendOutcome;
}

/** The form as the visitor left it, for when they come back to it. */
export interface EnquiryAsLeft extends EnquiryFields {
  /** Whether `room`, the room they came from, is part of it or taken off. */
  readonly roomKept: boolean;
  readonly craft: string | null;
  /** The Send that is under way or that the hall has. */
  readonly send: MadeSend | null;
  readonly sendProblem: string;
  readonly failureWords: (error: unknown) => string;
}

/** Where the last Send stands as the form opens. */
interface SendAsLeft {
  readonly state: EnquirySendState;
  readonly copy: WrittenEnquiry | null;
  readonly problem: string;
}

function sendAsLeft(left: EnquiryAsLeft | null): SendAsLeft {
  const send = left?.send ?? null;
  if (send !== null && typeof send.outcome !== "string") {
    return { state: send.outcome === null ? "sent" : "sending", copy: send.copy, problem: "" };
  }
  const problem = send?.outcome ?? left?.sendProblem ?? "";
  return { state: problem === "" ? "idle" : "error", copy: null, problem };
}

function writtenFrom(fields: EnquiryFields, craft: string | null): WrittenEnquiry {
  const { eventKey, guestsText, dateISO, room } = fields;
  const { subject, body } = composeEnquiry({ eventKey, guests: guestCountFrom(guestsText), dateISO, room, craft });
  return { fields, subject, letter: craft === null ? body : `${body}\n\n${FRESH_ENQUIRY_CRAFT_PREFIX} ${craft}.` };
}

/** What the letter is signed with: those of the three lines that were given. */
function signatureOf({ name, email, phone }: EnquiryFields): readonly string[] {
  return [name, email, phone].map((line) => line.trim()).filter((line) => line !== "");
}

/** Whether the fields read the same. A room is the same room however they came
 *  to it: its pill reads no differently. */
function sameFields(a: EnquiryFields, b: EnquiryFields): boolean {
  return a.eventKey === b.eventKey && a.guestsText === b.guestsText && a.dateISO === b.dateISO
    && a.room?.slug === b.room?.slug && a.name === b.name && a.email === b.email && a.phone === b.phone;
}

/** The confirmation's two lines stand as far apart as the box's other rows
 *  (.fr-enq-sent), whose gap this takes. */
const CONFIRMATION_LINES: CSSProperties = { display: "grid", gap: "inherit" };

/** How long the confirmation stands before the page says beside it that a later
 *  change was not sent. A screen reader reads what comes into a status that it
 *  already knows, and not one that arrives with its words in it, as it would
 *  when the change was made while the enquiry was on its way. */
const LATER_CHANGES_SAID_AFTER_MS = 150;

/** How long the guest count is left alone before the page answers it: 120 is
 *  typed by way of 12, and the room, its name, the answer and the letter speak
 *  of the number that was meant, and all at once. */
const GUESTS_SETTLE_MS = 420;

/** How long what is not the letter takes to go from the sheet before it is
 *  folded (fresh.css, data-send="taken"). */
const SHEET_CLEARS_MS = 200;

/** How the sheet lay when it was sent: its height, which it keeps, and how far
 *  down it was signed. */
interface SheetAsSent {
  readonly height: number;
  readonly signedFrom: number;
}

/** What a field holds once it is no longer being typed: when it has stood
 *  unchanged for `ms`, or at once when the field is not the one in hand. The
 *  second result is for the moment it is left. */
function useSettled(value: string, field: RefObject<HTMLInputElement>, ms: number): readonly [string, () => void] {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (field.current === null || document.activeElement !== field.current) {
      setSettled(value);
      return;
    }
    const timer = window.setTimeout(() => {
      setSettled(value);
    }, ms);
    return () => {
      window.clearTimeout(timer);
    };
  }, [value, field, ms]);
  return [settled, () => { setSettled(value); }];
}

/** What Send knows of a field that it checks before the email: the guests, and
 *  the date. The form sets noValidate, so it does the browser's part itself. */
interface FieldCheck {
  readonly ref: RefObject<HTMLInputElement>;
  /** Whether a Send has found the field refused; from then on its reason
   *  follows what the visitor gives. */
  readonly checked: boolean;
  /** Whether Send found the control holding something it cannot read: 30
   *  February, a date typed in part, "12e" for a number. A browser's own
   *  control gives the page no value for one (it reads as empty) and reports no
   *  change while it stays so; only its validity says so (measured for a date
   *  in Chromium 156 on 15 November 2026). Send says it, never the form over a
   *  visitor who is part-way through typing, and it is dropped once the control
   *  holds something it can read, or nothing. */
  readonly unreadable: boolean;
  /** Counts the sends that held this field since the visitor last changed it,
   *  as emailFocusRequests counts the email's; each takes focus to the field
   *  and says the reason again. */
  readonly focusRequests: number;
  /** Send's look at the field: whether it holds the enquiry here, because the
   *  control cannot read what it holds or the form refuses it (`refused`). The
   *  first that does takes the focus and is spoken; the others are only named. */
  readonly holdsSend: (refused: boolean, first: boolean) => boolean;
  /** The visitor changed the field. A change is a value again, or a part
   *  deleted to retype it: either way it is Send that says it is no value. */
  readonly changed: () => void;
  /** The control reports no change while what it holds cannot be read, nor when
   *  it is emptied from that, so a key's release and leaving the field look at
   *  it again. The reason stays exactly as Send said it until the control can
   *  be read: the release of the Enter that sent the form must not quieten what
   *  that Send just said. */
  readonly lookAgain: () => void;
}

function useFieldCheck(): FieldCheck {
  const ref = useRef<HTMLInputElement>(null);
  const [checked, setChecked] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const [focusRequests, setFocusRequests] = useState(0);

  // Focus moves once the field has rendered as invalid with its reason
  // attached, as the email's does.
  useEffect(() => {
    if (focusRequests > 0) ref.current?.focus();
  }, [focusRequests]);

  const holdsSend = useCallback((refused: boolean, first: boolean): boolean => {
    const cannotRead = ref.current?.validity.badInput === true;
    setUnreadable(cannotRead);
    if (!cannotRead && !refused) return false;
    setChecked(true);
    if (first) setFocusRequests((count) => count + 1);
    return true;
  }, []);
  const changed = (): void => {
    setUnreadable(false);
    setFocusRequests(0);
  };
  const lookAgain = (): void => {
    if (unreadable && ref.current?.validity.badInput !== true) changed();
  };
  return { ref, checked, unreadable, focusRequests, holdsSend, changed, lookAgain };
}

/** A label whose "(optional)" is set apart from its name, as the contact
 *  fields' is; it is read as the one label it is. */
function LabelWords({ words }: { readonly words: string }): ReactElement {
  const aside = words.indexOf("(");
  return aside < 0 ? <>{words}</> : <>{words.slice(0, aside)}<em>{words.slice(aside)}</em></>;
}

/** A room asked about from its own window on this page. `request` counts the
 *  presses, so that asking about the same room twice is heard twice. */
export interface AskedRoom {
  readonly slug: PublishedRoomSlug;
  readonly request: number;
}

interface FreshEnquiryProps {
  readonly askedRoom?: AskedRoom | null;
  /** Whether the picture beside the form may be asked for by now, if it is near the screen. */
  readonly pictureMayCome?: boolean;
}

export function FreshEnquiry({ askedRoom = null, pictureMayCome = true }: FreshEnquiryProps): ReactElement {
  /** What the visitor left in the form before they looked at another page, read
   *  once as they come back to it; null for a form that begins empty. */
  const visit = useContext(VisitContext);
  const [kept] = useState(() => enquiryAt(visit));
  const [begun] = useState(() => kept.enquiry);
  const [left] = useState(() => sendAsLeft(begun));
  /** Null until the visitor presses an occasion, and again when they press it off. */
  const [eventKey, setEventKey] = useState<EnquiryEventKey | null>(begun?.eventKey ?? null);
  const [guestsText, setGuestsText] = useState(begun?.guestsText ?? "");
  const [dateISO, setDateISO] = useState(begun?.dateISO ?? "");
  const [copied, setCopied] = useState(false);
  /** Counts the presses of Copy, and names the one the browser refused (0: none
   *  is on the page), so that a second refusal is new words and heard again. */
  const copyPresses = useRef(0);
  const [refusedPress, setRefusedPress] = useState(0);
  const [name, setName] = useState(begun?.name ?? "");
  const [email, setEmail] = useState(begun?.email ?? "");
  const [phone, setPhone] = useState(begun?.phone ?? "");
  const [emailTouched, setEmailTouched] = useState(false);
  const [sendState, setSendState] = useState<EnquirySendState>(left.state);
  /** What the last press of Send took with it: the page shows it while the
   *  enquiry is on its way and once it is sent, whatever is changed in the
   *  fields meanwhile. Null before a Send, and again after one that failed. */
  const [sentCopy, setSentCopy] = useState<WrittenEnquiry | null>(left.copy);
  /** What the last Send that did not go is told, while sendState is "error". */
  const [sendProblem, setSendProblem] = useState(left.problem);
  /** Gives those words; it remembers a Send with no answer, which a later refusal must not call unsent. */
  const failureWords = useRef(begun?.failureWords ?? enquiryFailureTeller({ refused: FRESH_ENQUIRY_REFUSED, unanswered: FRESH_ENQUIRY_UNANSWERED }));
  /** The Send under way: set as it starts, before the page draws it, so a
   *  second Enter or press while it works sends nothing more. Send stays a
   *  button the keyboard holds meanwhile, only said to be busy. It stands once
   *  the hall has the enquiry, too, and is let go only where it did not go. */
  const send = useRef<MadeSend | null>(left.copy === null ? null : begun?.send ?? null);
  /** Whether that Send was made here, and not before the visitor looked at another page. */
  const sentHere = useRef(false);
  /** Counts the sends that found no usable address since the guest last
   *  edited it; each takes focus to the field and says the problem again. */
  const [emailFocusRequests, setEmailFocusRequests] = useState(0);
  const emailRef = useRef<HTMLInputElement>(null);
  const sentRef = useRef<HTMLDivElement>(null);
  /** Whether the confirmation has stood long enough for LATER_CHANGES_SAID_AFTER_MS. */
  const [confirmationStands, setConfirmationStands] = useState(false);
  /** Whether the sent letter is being folded and taken away (LetterGoing). It
   *  starts only once the enquiry is known to be sent, and nothing waits for it. */
  const [letterGoing, setLetterGoing] = useState(false);
  /** Whether the sheet is being cleared of what is not the letter, just before. */
  const [clearing, setClearing] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLLabelElement>(null);
  const [sheetAsSent, setSheetAsSent] = useState<SheetAsSent | null>(null);
  const guestsCheck = useFieldCheck();
  const dateCheck = useFieldCheck();
  /** The hidden field no person reaches, and how long the form is open. One
   *  that opens with the visitor's address in it may rightly be sent at once,
   *  so it sends no time (as the tour's form does). */
  const { inputRef: hiddenFieldRef, read: readHiddenTrap } = useEnquiryTrap((begun?.email ?? "") === "");

  // The form sets noValidate, so the browser neither focuses nor announces a
  // missing or invalid email: Send does it here (a11y-2). Focus moves once the
  // field has rendered as invalid with its problem attached, so a screen reader
  // reads the label, the invalid state and the problem together.
  useEffect(() => {
    if (emailFocusRequests > 0) emailRef.current?.focus();
  }, [emailFocusRequests]);

  // A sent enquiry replaces the Send button that held focus. Focus goes to the
  // confirmation, which is named by its own title, rather than falling to the
  // page with nothing said. After a look at another page the button did not
  // hold it, and the page that has opened keeps it where it is.
  useEffect(() => {
    if (sendState !== "sent") return;
    if (sentHere.current) sentRef.current?.focus();
    const timer = window.setTimeout(() => {
      setConfirmationStands(true);
    }, LATER_CHANGES_SAID_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [sendState]);

  /**
   * The Craft the Trades House quiz drew, arriving as `?craft=`.
   *
   * "Request an introduction" used to be a mailto whose BODY named the Craft.
   * Replacing it with a bare enquiry would have thrown that away, so the quiz
   * carries the Craft in the query and the composer writes it into the
   * message — otherwise the request reaches the team indistinguishable from a
   * wedding enquiry and the quiz's whole answer is lost.
   *
   * Read once, on mount, because the visitor goes on editing the rest of the
   * form; craftFromQuery decides what counts as a Craft.
   */
  const [craft] = useState<string | null>(() => (begun === null ? craftFromQuery(window.location.search) : begun.craft));

  /** The room they came from. It begins as the room of the view-only plan they
   *  were sent, arriving as `?room=` (read once, as the Craft is;
   *  roomFromQuery decides what counts as a room), and a room asked about from
   *  its own window takes its place. */
  const [room, setRoom] = useState<EnquiryRoom | null>(() => {
    if (begun !== null) return begun.room;
    const slug = roomFromQuery(window.location.search);
    return slug === null ? null : { slug, from: "plan" };
  });
  /** Whether that room is part of the enquiry: its pill takes it off and puts it back. */
  const [roomKept, setRoomKept] = useState(begun?.roomKept ?? true);
  const roomPillRef = useRef<HTMLButtonElement>(null);
  /** The room the answer speaks of, the letter names and the enquiry is filed under. */
  const keptRoom = roomKept ? room : null;

  // The room is in the form before the page is drawn, and the keyboard goes to
  // it a frame later: the window that asked closes in this same drawing, and a
  // closing dialog gives the focus back to the button that opened it. The page
  // brings the form into view itself, so the focus moves nothing.
  useLayoutEffect(() => {
    if (askedRoom === null) return;
    setRoom({ slug: askedRoom.slug, from: "asked" });
    setRoomKept(true);
    const frame = requestAnimationFrame(() => {
      roomPillRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [askedRoom?.slug, askedRoom?.request]);

  const guestsProblem = guestsCheck.checked && (guestsCheck.unreadable || guestsRefused(guestsText))
    ? FRESH_ENQUIRY_GUESTS_REFUSED
    : null;

  /** The enquiry as the fields are now. */
  const written = useMemo(
    () => writtenFrom({ eventKey, guestsText, dateISO, room: keptRoom, name, email, phone }, craft),
    [eventKey, guestsText, dateISO, keptRoom, name, email, phone, craft],
  );
  /** The guests once the number is typed, and not one digit at a time. */
  const [settledGuests, settleGuests] = useSettled(guestsText, guestsCheck.ref, GUESTS_SETTLE_MS);
  /** The enquiry as the page shows it: in the letter, the answer and the room.
   *  What Send posts and Copy copies is `written`, to the last digit. */
  const settled = useMemo(
    () => settledGuests === guestsText ? written : writtenFrom({ ...written.fields, guestsText: settledGuests }, craft),
    [written, settledGuests, guestsText, craft],
  );
  const shown = sentCopy ?? settled;
  const answer = useMemo(() => answerFor(shown.fields), [shown]);
  const answersAnew = useRewritten([answer.fit, ...answer.also].join("\n"));
  /** The picture of the room that answer speaks of. */
  const photo = useMemo(() => enquiryPhoto({
    eventKey: shown.fields.eventKey,
    guests: guestCountFrom(shown.fields.guestsText),
    room: shown.fields.room?.slug ?? null,
  }), [shown.fields.eventKey, shown.fields.room, shown.fields.guestsText]);
  /** Said only once it is sent: before that, nobody knows whether it was. */
  const changedSinceSent = confirmationStands && sentCopy !== null && !sameFields(sentCopy.fields, written.fields);
  // The guest's own day, read at each drawing (and again at Send), never the
  // UTC date: the picker's earliest day, and the day a checked date is read against.
  const today = guestToday();
  const dateRefusal: EventDateRefusal | null = !dateCheck.checked
    ? null
    : dateCheck.unreadable ? "not-on-calendar" : eventDateRefusal(dateISO, today);
  const dateProblem = dateRefusal === null ? null : DATE_REFUSAL_WORDS[dateRefusal];

  const emailTrimmed = email.trim();
  const emailProblem =
    emailTrimmed === ""
      ? FRESH_ENQUIRY_EMAIL_REQUIRED
      : isValidEmail(emailTrimmed)
        ? null
        : FRESH_ENQUIRY_EMAIL_INVALID;

  // Every drawing leaves the enquiry as it is now where the form finds it when
  // the visitor comes back.
  useEffect(() => {
    kept.enquiry = {
      eventKey, guestsText, dateISO, room, roomKept, name, email, phone, craft,
      send: send.current, sendProblem, failureWords: failureWords.current,
    };
  });
  useEffect(() => {
    if (visit !== null) keepAt(visit, kept);
  }, [visit, kept]);
  useEffect(() => {
    kept.leftAt = null;
    return () => {
      kept.leftAt = Date.now();
    };
  }, [kept]);

  /** The hall has it. The sheet is measured as it lies, so that it keeps its
   *  size and the copy that leaves is signed where it was signed. */
  const taken = useCallback((): void => {
    const sheet = sheetRef.current;
    const signature = nameRef.current;
    setSheetAsSent(sheet === null || signature === null ? null : { height: sheet.offsetHeight, signedFrom: signature.offsetTop });
    if (!letterMayGo()) {
      setSendState("sent");
      return;
    }
    setClearing(true);
    window.setTimeout(() => {
      setClearing(false);
      setLetterGoing(true);
      setSendState("sent");
    }, SHEET_CLEARS_MS);
  }, []);

  /** Shows what became of a Send, until the function it returns is called. */
  const follow = useCallback((made: MadeSend): (() => void) => {
    let onPage = true;
    void made.answer.then((problem) => {
      if (!onPage) return;
      if (problem === null) {
        taken();
        return;
      }
      send.current = null;
      // The page cannot call that copy sent: the letter follows the fields
      // again, and the next Send posts them as they are then.
      setSentCopy(null);
      setSendProblem(problem);
      setSendState("error");
    });
    return () => {
      onPage = false;
    };
  }, [taken]);

  // A Send made before the visitor looked at another page is still under way:
  // its answer is shown here.
  useEffect(() => {
    if (left.state !== "sending" || send.current === null) return;
    return follow(send.current);
  }, [left, follow]);

  /** Post the enquiry the page has already written. The phone number stays on
   *  screen throughout: if this fails, the visitor still has a working way to
   *  reach the hall, which is the whole point of keeping it. */
  const sendEnquiry = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (send.current !== null) return;
      // All that is wrong is named at once, and the focus goes to the first in
      // the order they stand in: the guests, the date, the email.
      const guestsHold = guestsCheck.holdsSend(guestsRefused(guestsText), true);
      const dateHolds = dateCheck.holdsSend(eventDateRefusal(dateISO, guestToday()) !== null, !guestsHold);
      if (emailProblem !== null) {
        setEmailTouched(true);
        if (!guestsHold && !dateHolds) setEmailFocusRequests((count) => count + 1);
      }
      if (guestsHold || dateHolds || emailProblem !== null) return;
      // The copy is what is posted and what the page shows from here on.
      const { fields, letter } = written;
      const answer = submitGuestEnquiry({
        // The DATABASE slug, never the asset slug: the two namespaces differ
        // and posting the asset slug 404s the enquiry. See TRADES_HALL_ASSET_SLUG.
        venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG,
        // The venue path was the walkthrough's; without this the enquiry is
        // recorded as having come from the twin.
        source: "website",
        email: fields.email.trim(),
        name: fields.name.trim() !== "" ? fields.name.trim() : undefined,
        phone: fields.phone.trim() !== "" ? fields.phone.trim() : undefined,
        eventDate: fields.dateISO !== "" ? fields.dateISO : undefined,
        eventType: fields.eventKey ?? undefined,
        guestCount: guestCountFrom(fields.guestsText) ?? undefined,
        roomSlug: fields.room?.slug,
        message: letter,
        ...readHiddenTrap(),
      }, { stopAfterMs: ENQUIRY_ANSWER_LIMIT_MS }).then(
        () => null,
        // Answered 2xx, though in a shape this page cannot read: the API has
        // stored the enquiry, so it is sent, and never asked for again. Not
        // sent only where the API refused it; a refusal for one of its limits
        // says which, and when (T-963).
        (error: unknown) => (reachedButUnread(error) ? null : failureWords.current(error)),
      );
      const made: MadeSend = { copy: written, answer };
      void answer.then((outcome) => {
        made.outcome = outcome;
      });
      send.current = made;
      sentHere.current = true;
      setSentCopy(written);
      setSendState("sending");
      follow(made);
    },
    [written, guestsText, dateISO, guestsCheck.holdsSend, dateCheck.holdsSend, emailProblem, readHiddenTrap, follow],
  );

  /** Copy the enquiry as the page shows it, or say that the browser did not
   *  allow it: it may have no clipboard for this page, or refuse it. */
  const copyEnquiry = useCallback(() => {
    copyPresses.current += 1;
    const press = copyPresses.current;
    const refused = (): void => {
      setCopied(false);
      setRefusedPress(press);
    };
    setRefusedPress(0);
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (clipboard === undefined) {
      refused();
      return;
    }
    // Signed as the page shows it, with whatever of the three was given.
    const { fields, subject, letter } = sentCopy ?? written;
    const copy = [subject, "", letter, ...signatureOf(fields)].join("\n");
    void clipboard
      .writeText(copy)
      .then(() => {
        setCopied(true);
      })
      .catch(refused);
  }, [sentCopy, written]);

  // Once a field changes, the refusal speaks of a letter that is no longer there.
  useEffect(() => {
    setRefusedPress(0);
  }, [written]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => {
      setCopied(false);
    }, 1600);
    return () => {
      window.clearTimeout(timer);
    };
  }, [copied]);

  const hallNumber = <a href={FRESH_CONTACT_PHONE_HREF}>{FRESH_CONTACT_PHONE_DISPLAY}</a>;
  const callTheHall = <span className="fr-enq-call">{FRESH_ENQUIRY_OR_CALL} {hallNumber}</span>;

  return (
    <form className="fr-enq" onSubmit={sendEnquiry} noValidate data-testid="enquiry-composer">
      <div className="fr-enq-controls">
        {room !== null && (
          <fieldset className="fr-enq-types">
            <legend>{FRESH_ENQUIRY_ROOM_LABEL}</legend>
            <div className="fr-enq-pills">
              <button
                ref={roomPillRef}
                type="button"
                aria-pressed={roomKept}
                onClick={() => {
                  setRoomKept(!roomKept);
                }}
              >
                {ENQUIRY_ROOM_NAMES[room.slug]}
              </button>
            </div>
          </fieldset>
        )}
        <fieldset className="fr-enq-types">
          <legend><LabelWords words={FRESH_ENQUIRY_EVENT_LABEL} /></legend>
          <div className="fr-enq-pills">
            {ENQUIRY_EVENT_TYPES.map((type) => (
              <button
                key={type.key}
                type="button"
                aria-pressed={eventKey === type.key}
                onClick={() => {
                  setEventKey(eventKey === type.key ? null : type.key);
                }}
              >
                {type.label}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="fr-enq-fields">
          <label className="fr-enq-field">
            <span><LabelWords words={FRESH_ENQUIRY_GUESTS_LABEL} /></span>
            <input
              ref={guestsCheck.ref}
              type="number"
              inputMode="numeric"
              min={FEWEST_GUESTS}
              max={MOST_GUESTS}
              value={guestsText}
              aria-invalid={guestsProblem !== null}
              aria-describedby={guestsProblem !== null ? "fr-enq-guests-problem" : undefined}
              onChange={(event) => {
                setGuestsText(event.target.value);
                guestsCheck.changed();
              }}
              onKeyUp={guestsCheck.lookAgain}
              onBlur={() => {
                settleGuests();
                guestsCheck.lookAgain();
              }}
            />
            {/* Said as the date's problem is, beside it. */}
            {guestsProblem !== null && (
              <small
                key={guestsCheck.focusRequests}
                className="fr-enq-problem"
                id="fr-enq-guests-problem"
                role={guestsCheck.focusRequests > 0 ? "alert" : undefined}
              >
                {guestsProblem}
              </small>
            )}
          </label>
          <label className="fr-enq-field">
            <span><LabelWords words={FRESH_ENQUIRY_DATE_LABEL} /></span>
            <input
              ref={dateCheck.ref}
              type="date"
              min={today}
              max={GUEST_ENQUIRY_LATEST_EVENT_DATE}
              value={dateISO}
              data-given={dateISO !== ""}
              aria-invalid={dateProblem !== null}
              aria-describedby={dateProblem !== null ? "fr-enq-date-problem" : undefined}
              onChange={(event) => {
                setDateISO(event.target.value);
                dateCheck.changed();
              }}
              onKeyUp={dateCheck.lookAgain}
              onBlur={dateCheck.lookAgain}
            />
            {/* Said when Send finds it, a new alert each Send; a plain line
                once the guest changes the date, and gone once it is one the
                form takes, as the email's problem is (below). */}
            {dateProblem !== null && (
              <small
                key={dateCheck.focusRequests}
                className="fr-enq-problem"
                id="fr-enq-date-problem"
                role={dateCheck.focusRequests > 0 ? "alert" : undefined}
              >
                {dateProblem}
              </small>
            )}
          </label>
        </div>
        <EnquiryTrapField inputRef={hiddenFieldRef} />
      </div>

      <EnquiryRoomStage photo={photo} mayCome={pictureMayCome}>
        <div className="fr-enq-answer" aria-live="polite">
          <p className="fr-enq-fit"><Inked key={answer.fit} rewritten={answersAnew}>{tied(answer.fit)}</Inked></p>
          {answer.also.map((line) => <p key={line} className="fr-enq-also"><Inked rewritten={answersAnew}>{tied(line)}</Inked></p>)}
        </div>
      </EnquiryRoomStage>

      <div
        ref={sheetRef}
        className="fr-enq-compose"
        data-send={clearing ? "taken" : sendState}
        data-waiting={photo === ENQUIRY_WAITING_PHOTO}
        data-going={letterGoing}
        style={sendState === "sent" && sheetAsSent !== null ? { minHeight: sheetAsSent.height } : undefined}
      >
        <LetterHead />
        <p className="fr-enq-subject"><LetterInk text={shown.subject} /></p>
        {/* The message is shown before it is sent, so the Craft the quiz
            drew is visible here too rather than appearing only in the POST
            — a visitor should be able to read everything they are about to
            send. */}
        <pre className="fr-enq-body"><LetterInk letter text={shown.letter} /></pre>
        {/* The letter is signed where a letter is signed: under "Thank you,".
            Once it is sent the fields are gone and what was sent stands there:
            this is the visitor's copy, and nothing typed on it goes anywhere. */}
        {sendState === "sent" && sentCopy !== null ? (
          <div className="fr-enq-signed" data-named={sentCopy.fields.name.trim() !== ""}>
            {signatureOf(sentCopy.fields).map((line, index) => <p key={index}>{line}</p>)}
          </div>
        ) : (
          <div className="fr-enq-fields fr-enq-contact">
            <label ref={nameRef} className="fr-enq-field">
              <span>
                {FRESH_ENQUIRY_NAME_LABEL} <em>{FRESH_ENQUIRY_OPTIONAL}</em>
              </span>
              <input
                type="text"
                autoComplete="name"
                maxLength={GUEST_ENQUIRY_LIMITS.nameLength}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
            </label>
            <label className="fr-enq-field">
              <span>{FRESH_ENQUIRY_EMAIL_LABEL}</span>
              <input
                ref={emailRef}
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                value={email}
                aria-invalid={emailTouched && emailProblem !== null}
                aria-describedby={
                  emailTouched && emailProblem !== null ? "fr-enq-email-problem" : undefined
                }
                onChange={(event) => {
                  setEmail(event.target.value);
                  setEmailFocusRequests(0);
                }}
                onBlur={() => {
                  setEmailTouched(true);
                }}
              />
              {/* Spoken when Send finds it (review of #405, F1): Enter in this
                  field sends with focus already here, so moving focus says
                  nothing. Each Send makes a new alert, so a repeat is heard
                  again; once the guest edits, it is a plain line again and
                  their typing is not interrupted. */}
              {emailTouched && emailProblem !== null && (
                <small
                  key={emailFocusRequests}
                  className="fr-enq-problem"
                  id="fr-enq-email-problem"
                  role={emailFocusRequests > 0 ? "alert" : undefined}
                >
                  {emailProblem}
                </small>
              )}
            </label>
            <label className="fr-enq-field">
              <span>
                {FRESH_ENQUIRY_PHONE_LABEL} <em>{FRESH_ENQUIRY_OPTIONAL}</em>
              </span>
              <input
                type="tel"
                autoComplete="tel"
                maxLength={GUEST_ENQUIRY_LIMITS.phoneLength}
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value);
                }}
              />
            </label>
          </div>
        )}
        {sendState === "sent" ? (
          <div className="fr-enq-sent">
            <div
              role="status"
              ref={sentRef}
              tabIndex={-1}
              aria-labelledby="fr-enq-sent-title"
              style={CONFIRMATION_LINES}
            >
              <p className="fr-enq-sent-title" id="fr-enq-sent-title">{FRESH_ENQUIRY_SENT_TITLE}</p>
              <p className="fr-enq-sent-line">{FRESH_ENQUIRY_SENT_LINE}</p>
            </div>
            {/* A status of its own, beside the confirmation and not in it, so
                that a screen reader hears these words when they come and does
                not hear the confirmation again. It is there from the start for
                that; empty, it is out of the box's rows and takes no room. */}
            <div role="status" className={changedSinceSent ? undefined : "vv-sr-only"}>
              {changedSinceSent && <p className="fr-enq-sent-line">{FRESH_ENQUIRY_CHANGED_SINCE}</p>}
            </div>
            {callTheHall}
          </div>
        ) : (
          <>
            {sendState === "error" && (
              <p className="fr-enq-problem fr-enq-problem-send" role="alert">
                {sendProblem}
              </p>
            )}
            <div className="fr-enq-actions">
              {/* First, and large, when the enquiry did not go: it is what the words above it ask for. */}
              {sendState === "error" && <span className="fr-enq-call">{hallNumber}</span>}
              <button
                type="submit"
                className="fr-cta"
                aria-disabled={sendState === "sending" || undefined}
                aria-busy={sendState === "sending"}
              >
                {sendState === "sending" && <ActivityIndicator size={24} />}
                {sendState === "sending" ? FRESH_ENQUIRY_SENDING : FRESH_ENQUIRY_SUBMIT}
              </button>
              {sendState !== "error" && callTheHall}
              <button type="button" className="fr-enq-copy" onClick={copyEnquiry}>
                {copied ? FRESH_ENQUIRY_COPIED : FRESH_ENQUIRY_COPY_ACTION}
              </button>
            </div>
            {/* There from the start and empty, so that a screen reader hears
                the words when they come. */}
            <div role="status">
              {refusedPress > 0 && (
                <span key={refusedPress} className="fr-enq-problem">{FRESH_ENQUIRY_COPY_REFUSED}</span>
              )}
            </div>
            {/* In a tab of its own, so that the letter stays on the screen
                beside what is read about it. */}
            <p className="fr-enq-privacy">
              {FRESH_ENQUIRY_PRIVACY_NOTE}{" "}
              <a href={FRESH_ENQUIRY_PRIVACY_HREF} target="_blank" rel="noopener">
                {FRESH_ENQUIRY_PRIVACY_LINK}
                <span className="vv-sr-only"> (opens in a new tab)</span>
              </a>
            </p>
          </>
        )}
        {letterGoing && sentCopy !== null && sheetAsSent !== null && (
          <LetterGoing
            subject={sentCopy.subject}
            letter={sentCopy.letter}
            signed={[sentCopy.fields.name, sentCopy.fields.email, sentCopy.fields.phone]}
            signedFrom={sheetAsSent.signedFrom}
            onGone={() => {
              setLetterGoing(false);
            }}
          />
        )}
      </div>
    </form>
  );
}

export default FreshEnquiry;
