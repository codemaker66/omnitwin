import {
  RecordPaymentSchema, ReversePaymentSchema, paymentTotals,
  type DepositRequestView, type PaymentCheck, type PaymentDirection, type PaymentMethod, type PaymentMovement, type PaymentReversalReason,
  type PaymentWritten, type ProposalPayments, type RecordPayment, type RecordedPayment, type ReversePayment,
} from "@omnitwin/types";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";
import { paymentMethodWords } from "../../../lib/payment-words.js";
import { eventDateParts, venueMoment } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// Payments the venue took itself, in the booker's words: what a form holds
// and how it starts, what is sent of it, and how each record reads. Pure: the
// press itself is in payment-press.ts.
// ---------------------------------------------------------------------------

/** Money being written down, as it is typed. */
export interface PaymentForm {
  readonly kind: "record";
  readonly direction: PaymentDirection;
  readonly amount: string;
  readonly method: PaymentMethod;
  /** "2026-10-27"; empty while the date field holds none. */
  readonly paidOn: string;
  /** The deposit request it is for; null for money not set against one. */
  readonly requestId: string | null;
  readonly reference: string;
  readonly note: string;
}

/** A record being taken back. */
export interface TakeBackForm {
  readonly kind: "take back";
  readonly paymentId: string;
  readonly reason: PaymentReversalReason | null;
  readonly note: string;
}

export type PaymentWords = PaymentForm | TakeBackForm;

/** What stopped a form from being sent: the field it is in, and what to say there. */
export interface FormFault {
  readonly field: "amount" | "day" | "place" | "reference" | "note" | "reason";
  readonly words: string;
}

// ---------------------------------------------------------------------------
// What the records say of a deposit
// ---------------------------------------------------------------------------

export const movementOf = ({ direction, amountMinor, takenBack }: RecordedPayment): PaymentMovement =>
  ({ direction, amountMinor, takenBack: takenBack !== null });

/** The records set against one request, or against none, in the order they were written down. */
export function recordsOn(requestId: string | null, payments: ProposalPayments): readonly RecordedPayment[] {
  return payments.payments.filter((payment) => payment.depositRequestId === requestId)
    .reverse().sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
}

export function heldOn(requestId: string | null, payments: ProposalPayments): number {
  return paymentTotals(recordsOn(requestId, payments).map(movementOf)).heldMinor;
}

/** The list with one record as its own answer gave it: in its place, or where a new one belongs, the newest money first. */
export function withPayment(payments: ProposalPayments, made: RecordedPayment): ProposalPayments {
  const known = payments.payments.some((payment) => payment.id === made.id);
  const at = payments.payments.findIndex((payment) => payment.paidOn <= made.paidOn);
  const list = known ? payments.payments.map((payment) => (payment.id === made.id ? made : payment))
    : at === -1 ? [...payments.payments, made]
      : [...payments.payments.slice(0, at), made, ...payments.payments.slice(at)];
  return { ...payments, ...paymentTotals(list.map(movementOf)), payments: list };
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

/** What money can be for: a deposit asked for, or anything else on the booking. */
export interface PaymentPlace {
  readonly requestId: string | null;
  readonly words: string;
  /** What is most likely being written down there; null where nobody can say. */
  readonly likelyMinor: number | null;
}

/**
 * Where money of this direction can go. Money in goes on the deposit still
 * being asked for, or on none; money given back comes from wherever the
 * venue's records say it is held.
 */
export function placesFor(direction: PaymentDirection, requests: readonly DepositRequestView[], payments: ProposalPayments): readonly PaymentPlace[] {
  if (direction === "received") {
    const asked = requests.find((request) => request.cancelledAt === null && request.state === "requested");
    const other: PaymentPlace = { requestId: null, words: asked === undefined ? "This booking" : "Something else on this booking", likelyMinor: null };
    if (asked === undefined) return [other];
    const due = asked.amountMinor - heldOn(asked.id, payments);
    return [
      { requestId: asked.id, words: `The deposit of ${formatMinorAsCurrency(asked.amountMinor, asked.currency)}`, likelyMinor: due > 0 ? due : null },
      other,
    ];
  }
  const held = requests.flatMap((request): PaymentPlace[] => {
    const minor = heldOn(request.id, payments);
    const asked = formatMinorAsCurrency(request.amountMinor, request.currency);
    return minor <= 0 ? [] : [{ requestId: request.id, words: `The deposit of ${asked}, ${formatMinorAsCurrency(minor, payments.currency)} held`, likelyMinor: minor }];
  });
  const other = heldOn(null, payments);
  return other <= 0 ? held : [...held, { requestId: null, words: `Other money on this booking, ${formatMinorAsCurrency(other, payments.currency)} held`, likelyMinor: other }];
}

/** An amount as the form starts with it: "625.00". */
export function typedPounds(minor: number | null): string {
  return minor === null ? "" : (minor / 100).toFixed(2);
}

/** A form as it opens: the likeliest place, its amount, today at the venue. */
export function startPayment(direction: PaymentDirection, places: readonly PaymentPlace[], today: string): PaymentForm {
  const place = places[0];
  return {
    kind: "record", direction, amount: typedPounds(place?.likelyMinor ?? null), method: "bank_transfer", paidOn: today,
    requestId: place?.requestId ?? null, reference: "", note: "",
  };
}

/** Another place chosen: an amount the form had put there itself moves with it, and a typed one stays. */
export function movedTo(form: PaymentForm, places: readonly PaymentPlace[], place: PaymentPlace): PaymentForm {
  const from = places.find((one) => one.requestId === form.requestId);
  const untouched = form.amount === typedPounds(from?.likelyMinor ?? null);
  return { ...form, requestId: place.requestId, amount: untouched ? typedPounds(place.likelyMinor) : form.amount };
}

const AMOUNT_WANTED = "Enter the amount in pounds, like 625 or 1,250.50.";

export function amountRefusal(typed: string): string {
  return parsePoundsToMinor(typed) === 0 ? "Enter an amount above nought." : poundsRefusal(typed, AMOUNT_WANTED);
}

/** The amount as typed in pence, or null where it is none that can be recorded. */
export function paymentAmount(typed: string): number | null {
  const minor = parsePoundsToMinor(typed);
  return minor === null || minor === 0 ? null : minor;
}

const FIELDS: Readonly<Record<string, FormFault["field"]>> = {
  amountMinor: "amount", paidOn: "day", depositRequestId: "place", reference: "reference", note: "note", reason: "reason",
};

/** What the shared rules refuse, in the field it is in. */
function faultOf(issue: { readonly path: readonly PropertyKey[]; readonly message: string } | undefined): FormFault {
  const field = FIELDS[String(issue?.path[0] ?? "")] ?? "note";
  if (field === "amount") return { field, words: "The most that can be entered is £1,000,000." };
  return { field, words: field === "day" ? "Choose the day the money moved." : issue?.message ?? "That cannot be kept." };
}

/** What a form sends, or the first thing in it that cannot be sent. */
export function paymentBody(form: PaymentForm, places: readonly PaymentPlace[]): { readonly body: RecordPayment } | { readonly fault: FormFault } {
  const amountMinor = paymentAmount(form.amount);
  if (!places.some((place) => place.requestId === form.requestId)) return { fault: { field: "place", words: "Say what this money was for." } };
  if (amountMinor === null) return { fault: { field: "amount", words: amountRefusal(form.amount) } };
  const body: RecordPayment = {
    direction: form.direction, amountMinor, method: form.method, paidOn: form.paidOn, depositRequestId: form.requestId,
    reference: form.reference, note: form.note,
  };
  const checked = RecordPaymentSchema.safeParse(body);
  return checked.success ? { body } : { fault: faultOf(checked.error.issues[0]) };
}

/** What taking a record back sends, or the first thing that cannot be sent. */
export function takeBackBody(form: TakeBackForm): { readonly body: ReversePayment } | { readonly fault: FormFault } {
  if (form.reason === null) return { fault: { field: "reason", words: "Choose why the record is taken back." } };
  const body: ReversePayment = { reason: form.reason, note: form.note };
  const checked = ReversePaymentSchema.safeParse(body);
  if (checked.success) return { body };
  const issue = checked.error.issues[0];
  return { fault: form.reason === "other" && form.note.trim() === "" ? { field: "note", words: "Say why the record is taken back." } : faultOf(issue) };
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

/** "Tue 27 Oct 2026" for a calendar day; as it came where it is none. */
export function dayWords(day: string): string {
  return eventDateParts(day)?.full ?? day;
}

/** "£625.00 received by bank transfer on Tue 27 Oct 2026" */
export function paymentLine(payment: Pick<RecordedPayment, "amountMinor" | "currency" | "direction" | "method" | "paidOn">): string {
  const verb = payment.direction === "received" ? "received" : "given back";
  return `${formatMinorAsCurrency(payment.amountMinor, payment.currency)} ${verb} ${paymentMethodWords(payment.method) ?? ""} on ${dayWords(payment.paidOn)}`;
}

export const REVERSAL_REASON_WORDS: Readonly<Record<PaymentReversalReason, string>> = {
  wrong_amount: "The amount was wrong",
  wrong_booking: "It belongs to another booking",
  entered_twice: "It was written down twice",
  did_not_clear: "The transfer or cheque did not clear",
  other: "Another reason",
};

/** "Written down by Ada Fraser, Tue 27 Oct, 14:05." */
export function writtenByWords(payment: Pick<RecordedPayment, "recordedBy" | "recordedAt">): string {
  return `Written down by ${payment.recordedBy}, ${venueMoment(payment.recordedAt) ?? payment.recordedAt}.`;
}

/** "Taken back by Ada Fraser, Wed 28 Oct, 09:10. The amount was wrong." */
export function takenBackWords(taken: NonNullable<RecordedPayment["takenBack"]>): string {
  const why = taken.reason === "other" ? "" : ` ${REVERSAL_REASON_WORDS[taken.reason]}.`;
  return `Taken back by ${taken.by}, ${venueMoment(taken.at) ?? taken.at}.${why}`;
}

/** What the venue's own records come to. */
export function heldWords(payments: ProposalPayments): string {
  const money = (minor: number): string => formatMinorAsCurrency(minor, payments.currency);
  const holds = `the venue holds ${money(payments.heldMinor)}${payments.acceptedTotalMinor === null ? "" : ` of the ${money(payments.acceptedTotalMinor)} accepted`}`;
  if (payments.givenBackMinor === 0) return `${holds.charAt(0).toUpperCase()}${holds.slice(1)}.`;
  return `${money(payments.receivedMinor)} received and ${money(payments.givenBackMinor)} given back: ${holds}.`;
}

/** What the API asks to be looked at once more, one sentence each. */
export function checkWords(check: PaymentCheck, direction: PaymentDirection): string {
  switch (check.kind) {
    case "over_total":
      return `With this the venue would hold ${formatMinorAsCurrency(check.heldMinor, check.currency)}, more than the ${formatMinorAsCurrency(check.acceptedTotalMinor, check.currency)} the client accepted.`;
    case "same_again": {
      const how = [direction === "received" ? "received" : "given back", paymentMethodWords(check.method), "on", dayWords(check.paidOn)].filter((word) => word !== null).join(" ");
      return `The same amount${check.sameReference ? " with the same reference" : ""} is on record already: ${how}, written down by ${check.recordedBy}, ${venueMoment(check.recordedAt) ?? check.recordedAt}.`;
    }
    case "long_ago":
      return `${dayWords(check.paidOn)} is more than 180 days ago.`;
  }
}

/** What a press that was kept leaves to say. */
export function keptWords({ payment, cardPage }: PaymentWritten): string {
  const money = formatMinorAsCurrency(payment.amountMinor, payment.currency);
  const way = payment.direction === "received" ? "received" : "given back";
  // A record of money given back that is taken back can leave the deposit paid
  // again, so its answer names the card page as well.
  const kept = payment.takenBack === null ? `${money} ${way} is on record.` : `The record of ${money} ${way} is taken back. It counts for nothing now.`;
  switch (cardPage) {
    case "none": return kept;
    case "closed": return `${kept} The card page the client had open is closed.`;
    case "paid": return `${kept} The client had just paid the deposit by card as well: look at both, since one of the two may have to go back.`;
    case "open": return `${kept} The card page the client had open could not be closed. It can still take a payment until it lapses, within an hour of being opened.`;
  }
}
