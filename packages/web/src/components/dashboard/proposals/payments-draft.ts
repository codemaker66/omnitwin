import {
  DAYS_AFTER_MAX, DAYS_BEFORE_MAX, MAX_DEPOSIT_BASIS_POINTS, SCHEDULE_CHANGED, SCHEDULE_PARTS_MAX, SCHEDULE_REFUSED, ScheduleRefusedSchema,
  isCalendarDate, scheduleAsItStands, scheduleOf, schedulePartNames, scheduleRefusalWords,
  type ProposalVersionPayload, type Schedule, type ScheduleDue, type SchedulePart, type ScheduleRefusal, type ScheduleShare, type VenuePaymentPlan,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";
import { OF_CLIENT, dueWords } from "../../proposal/schedule-words.js";
import { venueLongDate } from "../../proposal/proposal-document-format.js";
import { notReadWords, type ReadFailure } from "./use-after-limit.js";

// ---------------------------------------------------------------------------
// When a quote is to be paid, as the office writes it (T-NNN): the rows as they
// are typed, and every sentence about them. The amounts, the days and what
// cannot be are scheduleOf's, which the server asks too, for the total that a
// save would send: what is on screen is what is saved, or nothing is.
// ---------------------------------------------------------------------------

/** When a payment is due, as it is chosen. The day of the event is nought days before it. */
export const PAYMENT_WHENS = ["acceptance", "before", "day", "after", "date"] as const;
export type PaymentWhen = (typeof PAYMENT_WHENS)[number];
export const WHEN_WORDS: Readonly<Record<PaymentWhen, string>> = {
  acceptance: "on acceptance", before: "days before the event", day: "on the day of the event", after: "days after the event", date: "on a date",
};

/** One payment as it is typed. What is not asked for by its choice is kept, and says nothing. */
export interface PaymentRow {
  readonly share: ScheduleShare["of"];
  readonly figure: string;
  readonly when: PaymentWhen;
  readonly days: string;
  readonly date: string;
}

type Terms = Pick<SchedulePart, "share" | "due">;

const EMPTY: PaymentRow = { share: "percent", figure: "", when: "before", days: "", date: "" };
const DEPOSIT: PaymentRow = { ...EMPTY, when: "acceptance" };
const BALANCE: PaymentRow = { ...EMPTY, share: "rest" };

/** A deposit and a balance, with nothing in them that nobody said. The last is always the balance: the rest, with no figure to type. */
export const FIRST_ROWS: readonly PaymentRow[] = [DEPOSIT, BALANCE];

/** One more above the balance. The first of all is due on acceptance, as a deposit is, and then the balance is not. */
export function withPayment(rows: readonly PaymentRow[]): readonly PaymentRow[] {
  const balance = rows[rows.length - 1] ?? BALANCE;
  if (rows.length <= 1) return [DEPOSIT, balance.when === "acceptance" ? { ...balance, when: "before" } : balance];
  return [...rows.slice(0, -1), EMPTY, balance];
}
export const roomForPayment = (rows: readonly PaymentRow[]): boolean => rows.length < SCHEDULE_PARTS_MAX;

/** What is typed for how much. Either sign says which of the two it is. */
export function typedFigure(text: string): Partial<PaymentRow> {
  const figure = text.replace(/[£%]/gu, "");
  return text.includes("£") ? { figure, share: "amount" } : text.includes("%") ? { figure, share: "percent" } : { figure };
}

/** The payments of a version, or a venue's, as rows to be changed rather than typed again. */
export function rowsFrom(terms: readonly Terms[]): readonly PaymentRow[] {
  return terms.map(({ share, due }) => ({
    ...EMPTY,
    share: share.of,
    figure: share.of === "percent" ? (share.basisPoints / 100).toFixed(2).replace(/\.?0+$/u, "") : share.of === "amount" ? (share.amountMinor / 100).toFixed(2).replace(/\.00$/u, "") : "",
    ...(due.on === "acceptance" ? { when: "acceptance" } : due.on === "date" ? { when: "date", date: due.date }
      : due.days === 0 ? { when: "day" } : { when: due.on === "before_event" ? "before" : "after", days: String(due.days) }),
  }));
}

const PERCENT = /^(\d{1,3})(?:\.(\d{1,2}))?$/u;

/** The share as it is typed, null where it cannot be read. Up to the whole of it: that more cannot be is the sum's to say. */
function readShare({ share, figure }: PaymentRow): ScheduleShare | null {
  if (share === "rest") return { of: "rest" };
  if (share === "amount") {
    const amountMinor = parsePoundsToMinor(figure);
    return amountMinor === null ? null : { of: "amount", amountMinor };
  }
  const match = PERCENT.exec(figure.trim());
  const basisPoints = match === null ? null : Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return basisPoints === null || basisPoints > MAX_DEPOSIT_BASIS_POINTS ? null : { of: "percent", basisPoints };
}

function readDue({ when, days, date }: PaymentRow): ScheduleDue | null {
  if (when === "acceptance") return { on: "acceptance" };
  if (when === "day") return { on: "before_event", days: 0 };
  if (when === "date") return isCalendarDate(date) ? { on: "date", date } : null;
  const count = /^\d{1,4}$/u.test(days.trim()) ? Number(days) : null;
  if (count === null) return null;
  if (when === "before") return count > DAYS_BEFORE_MAX ? null : { on: "before_event", days: count };
  return count < 1 || count > DAYS_AFTER_MAX ? null : { on: "after_event", days: count };
}

/** The rows as payments of any quote, or null while one of them cannot be read. */
export function termsOf(rows: readonly PaymentRow[]): Terms[] | null {
  const terms = rows.flatMap((row) => { const [share, due] = [readShare(row), readDue(row)]; return share === null || due === null ? [] : [{ share, due }]; });
  return terms.length === rows.length ? terms : null;
}

/** Whether two sets of rows say the same, however they are typed: "25" and "25.0", the day itself and nought days before it. */
export function samePayments(a: readonly PaymentRow[] | null, b: readonly PaymentRow[] | null): boolean {
  const said = (rows: readonly PaymentRow[] | null): string => JSON.stringify(rows?.map((row) => [
    readShare(row) ?? [row.share, row.figure.trim()], readDue(row) ?? [row.when, row.when === "date" ? row.date : row.days.trim()],
  ]) ?? null);
  return said(a) === said(b);
}

/** What a draft says of payments: what somebody wrote or left out, else those of the version it starts from, or, before any
 *  version, the venue's `usual` ones. */
export function paymentsOf(from: Pick<ProposalVersionPayload, "schedule"> | null, written: readonly PaymentRow[] | null | undefined, usual: readonly PaymentRow[] | null = null): readonly PaymentRow[] | null {
  if (written !== undefined) return written;
  if (from === null) return usual;
  return from.schedule === undefined ? null : rowsFrom(from.schedule.parts);
}

/** A venue that has never said when its clients usually pay. */
export const NO_PLAN: VenuePaymentPlan = { parts: null, revision: 0, updatedAt: null, updatedBy: null };

/** The venue's usual payments as rows; null where it has none, or they have not been read. */
export const usualRows = (plan: VenuePaymentPlan | null): readonly PaymentRow[] | null => plan === null || plan.parts === null ? null : rowsFrom(plan.parts);

/** The usual payments as they stand: as they were read last, unless that was from before the ones already here (an API that
 *  does not know of any says that there are none). Before there is an answer nobody can say how they stand. */
export const usualNow = (here: VenuePaymentPlan | null, read: VenuePaymentPlan | null): VenuePaymentPlan | null =>
  here !== null && read !== null && read.revision < here.revision ? here : read;

/** What the venue has done with its usual payments since a version `began` with them. */
export function usualSince(began: VenuePaymentPlan | null, now: VenuePaymentPlan | null): "changed" | "stopped" | null {
  const were = usualRows(began);
  if (were === null || now === null || samePayments(were, usualRows(now))) return null;
  return now.parts === null ? "stopped" : "changed";
}

/** What is said of rows that are the venue's usual payments: `now` as they stand, or, of those that this version `began` with,
 *  what the venue has done since. Of any other rows nothing is. */
export function usualSaid(rows: readonly PaymentRow[] | null, began: VenuePaymentPlan | null, now: VenuePaymentPlan | null): "now" | "changed" | "stopped" | null {
  const are = (plan: VenuePaymentPlan | null): boolean => {
    const usual = usualRows(plan);
    return rows !== null && usual !== null && samePayments(rows, usual);
  };
  if (are(now)) return "now";
  return are(began) ? usualSince(began, now) : null;
}

export type PaymentField = "figure" | "when" | "days" | "date";

/** What is wrong with a payment, counted from nought, at the field that would put it right. */
export interface PaymentProblem {
  readonly at: number;
  readonly field: PaymentField;
  /** Not there yet, or not to be read; or what the sums or the days say of rows that can all be read. */
  readonly kind: "missing" | "unread" | "sum" | "days";
  readonly words: string;
}

export interface PaymentReading {
  readonly name: string;
  readonly amountMinor: number | null;
  /** "by 6 April 2027"; null on acceptance, and while there is no day. */
  readonly due: string | null;
  /** That a day counted from the event's has passed. */
  readonly passed: string | null;
}

export interface PaymentsReading {
  readonly rows: readonly PaymentReading[];
  /** What a save sends; null while anything is wrong or there is no total. */
  readonly schedule: Schedule | null;
  readonly problems: readonly PaymentProblem[];
  readonly waits: string | null;
}

function figureProblem({ share, figure }: PaymentRow): Pick<PaymentProblem, "kind" | "words"> {
  if (figure.trim() === "") return { kind: "missing", words: "Give a percentage or an amount." };
  if (share === "amount") return { kind: "unread", words: poundsRefusal(figure, "Write an amount like 500 or 500.50.") };
  return { kind: "unread", words: "Write a percentage like 25 or 33.33, up to 99.99." };
}

function dueProblem({ when, days, date }: PaymentRow): Pick<PaymentProblem, "field" | "kind" | "words"> {
  if (when === "date") return { field: "date", ...(date === "" ? { kind: "missing", words: "Give the date." } : { kind: "unread", words: "There is no such day." }) };
  if (days.trim() === "") return { field: "days", kind: "missing", words: "Give the number of days." };
  const upTo = when === "before" ? `up to ${String(DAYS_BEFORE_MAX)}` : `from 1 to ${String(DAYS_AFTER_MAX)}`;
  return { field: "days", kind: "unread", words: `Give the number of days, ${upTo}.` };
}

export const dayField = (row: PaymentRow | undefined): PaymentField => row?.when === "date" ? "date" : row?.when === "before" || row?.when === "after" ? "days" : "when";

/** A refusal at the payment that would put it right. With nothing left for the balance, that is the one above it. */
export function refusalProblem({ at, refusal }: { readonly at: number; readonly refusal: ScheduleRefusal }, rows: readonly PaymentRow[], totalMinor: number): PaymentProblem {
  const place = Math.min(refusal === "nothing_left" ? at - 1 : at, rows.length - 1);
  const terms = rows.flatMap((row) => { const share = readShare(row); return share === null ? [] : [{ share, due: { on: "acceptance" } as const }]; });
  const days = refusal === "out_of_order" || refusal === "day_passed";
  return {
    at: Math.max(place, 0), kind: days ? "days" : "sum", words: scheduleRefusalWords(refusal, terms, totalMinor),
    field: days ? dayField(rows[place]) : rows[place]?.share === "rest" ? "when" : "figure",
  };
}

/** What shares come to does not go by when they are due. */
const ANY_DAY: ScheduleDue = { on: "before_event", days: 0 };

/** `totalMinor` is what a save would send as the quote's total, null while nobody can say it; `today` is the venue's. */
export function readPayments(rows: readonly PaymentRow[], totalMinor: number | null, eventDay: string | null, today: string): PaymentsReading {
  const shares = rows.map(readShare);
  const dues = rows.map(readDue);
  const names = schedulePartNames(rows.map(({ when }) => ({ due: when === "acceptance" ? { on: "acceptance" } : ANY_DAY })));
  const problems: PaymentProblem[] = rows.flatMap((row, at) => [
    ...(shares[at] === null ? [{ at, field: "figure" as const, ...figureProblem(row) }] : []),
    ...(dues[at] === null ? [{ at, ...dueProblem(row) }] : []),
  ]);
  const sums = (of: readonly (ScheduleShare | null | undefined)[]): ReturnType<typeof scheduleOf> | null => {
    const known = of.flatMap((share) => share === null || share === undefined ? [] : [{ share, due: ANY_DAY }]);
    return totalMinor === null || known.length !== of.length ? null : scheduleOf(known, totalMinor, null, today);
  };
  const all = sums(shares);
  let schedule: Schedule | null = null;
  if (totalMinor !== null && all?.ok === false) problems.push(refusalProblem(all, rows, totalMinor));
  else if (totalMinor !== null && problems.length === 0) {
    const worked = scheduleOf(termsOf(rows) ?? [], totalMinor, eventDay, today);
    if (worked.ok) schedule = { parts: worked.parts };
    else problems.push(refusalProblem(worked, rows, totalMinor));
  }
  const waiting = dues.filter((due) => eventDay === null && due !== null && due.on !== "acceptance" && due.on !== "date").length;
  return {
    schedule, problems,
    waits: waiting === 0 ? null : `${waiting === 1 ? "The day is" : "These days are"} counted once the event has a date.`,
    rows: rows.map((row, at) => {
      const [share, due] = [shares[at], dues[at]];
      // Each by itself against the whole, so that one row filled says what it comes to before the next is.
      const [of, its] = all?.ok === true ? [all, at] : [row.share === "rest" ? null : sums([share, { of: "rest" }]), 0];
      return { name: names[at] ?? "", amountMinor: of?.ok === true ? of.parts[its]?.amountMinor ?? null : null, ...dayWords(due ?? null, eventDay, today) };
    }),
  };
}

/** Why the venue's usual payments are not there to start with, said where this version says nothing of payments: not to somebody who left them out. */
export function usualUnread({ status, value, failure }: { readonly status: string; readonly value: unknown; readonly failure?: ReadFailure }, written: readonly PaymentRow[] | null | undefined, first: boolean): string | null {
  if (status !== "error" || value !== null || written !== undefined) return null;
  return notReadWords(failure ?? "failed", `The venue’s usual payments could not be read${first ? ", so this version says nothing about when it is to be paid" : ""}.`);
}
/** Beside Save, pressed before they were there, and once they are. */
export const SAVE_WAITS_FOR_PAYMENTS = "Save again once the venue’s usual payments are there: a version is saved with the payments you have read.";
export const PAYMENTS_ARE_HERE = "The venue’s usual payments are there now. Save again if they are right.";

/** In place of the amounts, while there is no total that they could be parts of. */
export const AMOUNTS_WAIT_FOR_PRICES = "The amounts are here once every line has a price.";
export const AMOUNTS_WAIT_FOR_TOTAL = "The amounts are here once the total is.";

/** The day of one payment, and whether it has passed. One that somebody typed is refused for that, and is said as what is wrong. */
function dayWords(due: ScheduleDue | null, eventDay: string | null, today: string): Pick<PaymentReading, "due" | "passed"> {
  const kept = due === null ? null : { share: { of: "rest" } as const, due, amountMinor: 1, dueOn: due.on === "date" ? due.date : null };
  const [part] = kept === null ? [] : scheduleAsItStands({ parts: [kept] }, eventDay).parts;
  if (part === undefined || part.dueOn === null) return { due: null, passed: null };
  const passed = part.dueOn < today && part.due.on !== "date";
  return { due: dueWords(part, OF_CLIENT), passed: passed ? `${venueLongDate(part.dueOn) ?? part.dueOn} has passed, so this is due on acceptance.` : null };
}

/** The rows as somebody left a field, or pressed Save. */
export interface Judged {
  readonly rows: readonly PaymentRow[];
  readonly totalMinor: number | null;
  readonly pressed: boolean;
}

/** The rows once a field is left: what a press asked for is still asked for, in the rows there were. */
export function judgedOnLeaving(judged: Judged | null, rows: readonly PaymentRow[], totalMinor: number | null): Judged {
  return { rows, totalMinor, pressed: judged?.pressed === true && judged.rows.length === rows.length };
}

/** Which of what is wrong is said now. A field half typed is not called wrong, an empty one only once somebody pressed Save, and a sum
 *  only for the total it was judged by: a price being typed goes through many. Where nobody wrote here (`asItCame`), a day that has
 *  passed since or is out of order now is said at once. */
export function problemsToSay(problems: readonly PaymentProblem[], rows: readonly PaymentRow[], totalMinor: number | null, judged: Judged | null, asItCame: boolean): readonly PaymentProblem[] {
  return problems.filter(({ at, field, kind }) => {
    if (kind === "days" && asItCame) return true;
    if (judged === null) return false;
    if (kind === "sum" || kind === "days") return JSON.stringify(judged.rows) === JSON.stringify(rows) && (kind === "days" || judged.totalMinor === totalMinor);
    const [was, is] = [judged.rows[at], rows[at]];
    if (was === undefined || is === undefined || was[field] !== is[field] || (field === "figure" ? was.share !== is.share : was.when !== is.when)) return false;
    return kind === "unread" || (judged.pressed && judged.rows.length === rows.length);
  });
}

/** Why the API refused a save for its payments, and of which (paymentsKey): of others it says nothing. */
export interface PaymentsRefusal {
  readonly of: string;
  /** The payment that cannot be, or null where they came to something else than the page showed. */
  readonly refused: { readonly at: number; readonly refusal: ScheduleRefusal } | null;
}

export const paymentsKey = (schedule: Schedule | null): string => JSON.stringify(schedule);

export const PAYMENTS_REFUSED = "The version did not save, for what is said under its payments.";
export const PAYMENTS_CHANGED = "The payments do not come to what this page showed, so nothing was saved. Read them again and save.";

export function paymentsRefusalOf(error: unknown, sent: Schedule): PaymentsRefusal | null {
  if (!(error instanceof ApiError)) return null;
  const of = paymentsKey(sent);
  if (error.code === SCHEDULE_CHANGED) return { of, refused: null };
  const told = error.code === SCHEDULE_REFUSED ? ScheduleRefusedSchema.safeParse(error.details) : null;
  return told?.success === true ? { of, refused: told.data } : null;
}

/** Where the version came back without what was sent: an API from before payments could be kept with one. */
export const SAVED_WITHOUT_PAYMENTS = "This version was saved without its payments. Save a new version to add them.";

/** "Second payment: 50%, 60 days before the event", for a copy of what was written. */
export function paymentRowWords(rows: readonly PaymentRow[]): readonly string[] {
  const names = readPayments(rows, null, null, "");
  return rows.map((row, at) => {
    const much = row.share === "rest" ? "the rest" : row.figure.trim() === "" ? "how much is not said" : row.share === "amount" ? `£${row.figure.trim()}` : `${row.figure.trim()}%`;
    const when = row.when === "acceptance" || row.when === "day" ? WHEN_WORDS[row.when]
      : row.when === "date" ? (row.date === "" ? "when is not said" : `by ${venueLongDate(row.date) ?? row.date}`)
      : row.days.trim() === "" ? "when is not said" : `${row.days.trim()} ${WHEN_WORDS[row.when]}`;
    return `${names.rows[at]?.name ?? ""}: ${much}, ${when}`;
  });
}
