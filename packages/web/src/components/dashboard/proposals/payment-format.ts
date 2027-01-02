import {
  RecordPaymentSchema, ReversePaymentSchema, depositStandsAt, paymentTotals,
  type DepositRequestState, type DepositRequestView, type PaymentCheck, type PaymentDirection, type PaymentMethod, type PaymentMovement, type PaymentNamed,
  type PaymentReversalReason, type PaymentWritten, type ProposalPayments, type RecordPayment, type RecordedPayment, type ReturnOf, type ReturnablePayment, type ReversePayment,
  type SayWhichPayment,
} from "@omnitwin/types";
import { formatMinorAsCurrency, parsePoundsToMinor, poundsRefusal } from "../../../lib/money-input.js";
import { paymentMethodWords } from "../../../lib/payment-words.js";
import { longDay } from "../../proposal/standing-words.js";
import { eventDateParts, venueMoment } from "../enquiries/enquiry-desk-format.js";
import { dueNextMinor, leftForRequest, toComeBeside } from "./standing-format.js";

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
  /** Of money given back, the payment that it was of. Absent until that is said, and where the API takes no answer to it. */
  readonly of?: ReturnOf;
  /** The person said so themselves; until then it is where the form began. */
  readonly chosen: boolean;
  /** The places on offer when the form began, each by its key. */
  readonly offered: readonly (string | null)[];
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

/** Money given back that does not say of which payment, and now does. */
export interface WhichForm {
  readonly kind: "which";
  readonly paymentId: string;
  readonly of: ReturnOf | null;
}

export type PaymentWords = PaymentForm | TakeBackForm | WhichForm;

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

/** Where a request stands by both sources at once: what Stripe reported of it, and what the venue recorded itself. */
export function standsWith(request: DepositRequestView, payments: ProposalPayments): DepositRequestState {
  return depositStandsAt({ cancelled: request.cancelledAt !== null, amountMinor: request.amountMinor }, request.payments, recordsOn(request.id, payments).map(movementOf));
}

/** The client's bank payments that are on their way, each by its sum: Stripe has not confirmed them, and they can still fail. */
export function onTheirWay(requests: readonly DepositRequestView[]): readonly number[] {
  return requests.flatMap(({ payments }) => payments).flatMap(({ state, amountMinor }) => (state === "processing" ? [amountMinor] : []));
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

/** What a press made of all of it, as its answer gives it. An older API's gives the one record, and the agreed payments as
 *  they stand with it; where it says nothing of those none are left on the page: what was read before it does not stand any more. */
export function afterPress(before: ProposalPayments, { payment, payments, schedule }: PaymentWritten): ProposalPayments {
  return payments ?? { ...withPayment(before, payment), schedule };
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

/** What money can be for: a deposit asked for, or anything else on the booking. Of money given back, the payment that it was of. */
export interface PaymentPlace {
  readonly requestId: string | null;
  readonly of?: ReturnOf;
  readonly words: string;
  /** What is most likely being written down there; null where nobody can say. Of a payment, what is left of it. */
  readonly likelyMinor: number | null;
}

/** What tells one place from another: its payment where it is one, else its deposit. */
export const placeKey = ({ requestId, of }: Pick<PaymentPlace, "requestId" | "of">): string | null => of?.id ?? requestId;

/**
 * Where money of this direction can go. Money in goes on the deposit still
 * being asked for, or on none; money given back is of a payment that has some
 * left, or, where an older API does not say which those are, from wherever the
 * venue's records say it is held. Whether one is still asked for is read from
 * the records on the page, as the words above the form are, so the two agree
 * also when only one of the two reads came back. What the client has on its way
 * is not in anybody's hand, and nothing is likely for an event that is off.
 */
export function placesFor(direction: PaymentDirection, requests: readonly DepositRequestView[], payments: ProposalPayments): readonly PaymentPlace[] {
  if (direction === "received") {
    const asked = requests.find((request) => standsWith(request, payments) === "requested");
    const onItsWay = onTheirWay(requests);
    // With no request to pay, what was agreed is what is most likely being paid.
    const other: PaymentPlace = {
      requestId: null, words: asked === undefined ? "This booking" : "Something else on this booking", likelyMinor: asked === undefined ? dueNextMinor(payments.schedule, onItsWay) : null,
    };
    if (asked === undefined) return [other];
    // What came some other way and was written down beside the request is not asked for again.
    const left = Math.min(asked.amountMinor - heldOn(asked.id, payments), leftForRequest(payments.schedule, asked.amountMinor));
    const likelyMinor = payments.schedule?.goingAhead === false ? null : toComeBeside(left, onItsWay);
    return [
      { requestId: asked.id, words: `The deposit of ${formatMinorAsCurrency(asked.amountMinor, asked.currency)}`, likelyMinor },
      other,
    ];
  }
  if (payments.returnable !== undefined) return payments.returnable.map((one) => paymentPlace(one, payments.currency));
  const held = requests.flatMap((request): PaymentPlace[] => {
    const minor = heldOn(request.id, payments);
    const asked = formatMinorAsCurrency(request.amountMinor, request.currency);
    return minor <= 0 ? [] : [{ requestId: request.id, words: `The deposit of ${asked}, ${formatMinorAsCurrency(minor, payments.currency)} held`, likelyMinor: minor }];
  });
  const other = heldOn(null, payments);
  return other <= 0 ? held : [...held, { requestId: null, words: `Other money on this booking, ${formatMinorAsCurrency(other, payments.currency)} held`, likelyMinor: other }];
}

/** A payment that money can go back of: "£625.00 by card on the client's link on Tue 27 Oct 2026, £525.00 of it left". */
export function paymentPlace(one: ReturnablePayment, currency: string): PaymentPlace {
  const left = one.leftMinor === one.amountMinor ? "" : `, ${formatMinorAsCurrency(one.leftMinor, currency)} of it left`;
  return { requestId: one.depositRequestId, of: { kind: one.kind, id: one.id }, words: `${namedWords(one, currency)}${left}`, likelyMinor: one.leftMinor };
}

/** An amount as the form starts with it: "625.00". */
export function typedPounds(minor: number | null): string {
  return minor === null ? "" : (minor / 100).toFixed(2);
}

/** The place a form opens with: the likeliest. Which of several payments went back is never guessed. */
function firstPlace(places: readonly PaymentPlace[]): PaymentPlace | undefined {
  return places.length > 1 && places[0]?.of !== undefined ? undefined : places[0];
}

/** A form as it opens: the likeliest place, its amount, today at the venue. */
export function startPayment(direction: PaymentDirection, places: readonly PaymentPlace[], today: string): PaymentForm {
  const place = firstPlace(places);
  return {
    kind: "record", direction, amount: typedPounds(place?.likelyMinor ?? null), method: "bank_transfer", paidOn: today,
    requestId: place?.requestId ?? null, of: place?.of, chosen: false, offered: places.map(placeKey), reference: "", note: "",
  };
}

/** The question which payment it was, as it opens: of one that can have been it alone, that is the answer. */
export function startWhich({ id, couldBe = [] }: RecordedPayment): WhichForm {
  return { kind: "which", paymentId: id, of: couldBe.length === 1 && couldBe[0] !== undefined ? { kind: couldBe[0].kind, id: couldBe[0].id } : null };
}

/**
 * The place a form names; null where nobody can say. A place that is no longer
 * on offer is none, and neither is the one a form began with once there is
 * another that the person was never shown: a deposit a colleague asked for
 * meanwhile, say. Where none was named of several payments, and the amount is
 * all that is left of them, it is each of them: nobody has to say which, and
 * it begins with the first.
 */
export function placeNamed(form: PaymentForm, places: readonly PaymentPlace[]): PaymentPlace | null {
  if (!form.chosen && places.some((place) => !form.offered.includes(placeKey(place)))) return null;
  const named = places.find((place) => placeKey(place) === placeKey(form));
  if (named !== undefined) return named;
  const ofEach = form.of === undefined && places.length > 1 && places.every(({ of }) => of !== undefined);
  return ofEach && paymentAmount(form.amount) === leftOf(places) ? places[0] ?? null : null;
}

const leftOf = (places: readonly PaymentPlace[]): number => places.reduce((sum, { likelyMinor }) => sum + (likelyMinor ?? 0), 0);

/** Another place chosen: an amount the form had put there itself moves with it, and a typed one stays. */
export function movedTo(form: PaymentForm, places: readonly PaymentPlace[], place: PaymentPlace): PaymentForm {
  const from = places.find((one) => placeKey(one) === placeKey(form));
  const untouched = form.amount === typedPounds(from?.likelyMinor ?? null);
  return { ...form, requestId: place.requestId, of: place.of, chosen: true, amount: untouched ? typedPounds(place.likelyMinor) : form.amount };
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

const WHICH_WANTED: FormFault = { field: "place", words: "Say which payment it was." };

/** Money given back that is more than is left of the payment it names: by how much, and the others it can have been of too. Null where it is not. */
export function overLeft(form: PaymentForm, places: readonly PaymentPlace[]): { readonly leftMinor: number; readonly overMinor: number; readonly others: readonly PaymentPlace[] } | null {
  const [place, amountMinor] = [placeNamed(form, places), paymentAmount(form.amount)];
  if (place?.of === undefined || place.likelyMinor === null || amountMinor === null || amountMinor <= place.likelyMinor) return null;
  return { leftMinor: place.likelyMinor, overMinor: amountMinor - place.likelyMinor, others: places.filter((one) => one !== place) };
}

/** What a form sends, or the first thing in it that cannot be sent. Money that went back of two payments is two records: `rest` is the form for the second. */
export function paymentBody(form: PaymentForm, places: readonly PaymentPlace[]): { readonly body: RecordPayment; readonly rest?: PaymentForm } | { readonly fault: FormFault } {
  const amountMinor = paymentAmount(form.amount);
  const place = placeNamed(form, places);
  if (place === null && places.some(({ of }) => of !== undefined)) return { fault: WHICH_WANTED };
  if (place === null) return { fault: { field: "place", words: form.direction === "received" ? "Say what this money was for." : "Say where this money was taken from." } };
  if (amountMinor === null) return { fault: { field: "amount", words: amountRefusal(form.amount) } };
  const over = overLeft(form, places);
  const elsewhere = leftOf(over?.others ?? []);
  if (over !== null && over.overMinor > elsewhere) {
    const left = formatMinorAsCurrency(over.leftMinor + elsewhere, "GBP");
    return { fault: { field: "amount", words: `Only ${left} is left of ${over.others.length === 0 ? "that payment" : "these payments together"}.` } };
  }
  const body: RecordPayment = {
    direction: form.direction, amountMinor: over?.leftMinor ?? amountMinor, method: form.method, paidOn: form.paidOn, depositRequestId: place.requestId,
    ...(place.of === undefined ? {} : { returnOf: place.of }), reference: form.reference, note: form.note,
  };
  const checked = RecordPaymentSchema.safeParse(body);
  if (!checked.success) return { fault: faultOf(checked.error.issues[0]) };
  if (over === null) return { body };
  const next = firstPlace(over.others);
  return { body, rest: { ...form, amount: typedPounds(over.overMinor), requestId: next?.requestId ?? null, of: next?.of, chosen: false, offered: over.others.map(placeKey) } };
}

/** What stands beneath such an amount before it is sent. */
export function overWords({ leftMinor, overMinor }: { readonly leftMinor: number; readonly overMinor: number }, currency: string): string {
  return `Only ${formatMinorAsCurrency(leftMinor, currency)} is left of that payment. That much is recorded of it first, and the form then opens again for the other ${formatMinorAsCurrency(overMinor, currency)}.`;
}

/** What saying which payment it was sends, or that none of those it can have been is chosen. */
export function sayWhichBody(form: WhichForm, couldBe: readonly ReturnablePayment[]): { readonly body: SayWhichPayment } | { readonly fault: FormFault } {
  const { of } = form;
  return of === null || !couldBe.some(({ kind, id }) => kind === of.kind && id === of.id) ? { fault: WHICH_WANTED } : { body: { returnOf: of } };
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

/** The payment that money went back of: "£625.00 by card on the client's link on Tue 27 Oct 2026" */
export function namedWords({ kind, amountMinor, method, paidOn }: PaymentNamed, currency: string): string {
  return [formatMinorAsCurrency(amountMinor, currency), kind === "card" ? "by card on the client's link" : paymentMethodWords(method), "on", dayWords(paidOn)].filter((word) => word !== null).join(" ");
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

/** What the venue's own records come to. Where payments are agreed, what is held of it all stands above with them: here is
 *  only what these records do not show by themselves, and null where there is nothing of that. */
export function heldWords(payments: ProposalPayments): string | null {
  const money = (minor: number): string => formatMinorAsCurrency(minor, payments.currency);
  const moved = payments.givenBackMinor === 0 ? null : `${money(payments.receivedMinor)} received and ${money(payments.givenBackMinor)} given back`;
  if (payments.schedule !== undefined) {
    const byCard = payments.schedule.heldMinor - payments.heldMinor;
    const said = [moved === null ? null : `${moved}.`, byCard > 0 ? `${money(byCard)} of what is on record came by card on the client's link.` : null].filter((words) => words !== null);
    return said.length === 0 ? null : said.join(" ");
  }
  // None of its own: what came by card stands with the deposit.
  if (payments.payments.length === 0) return null;
  const holds = `venue holds ${money(payments.heldMinor)}${payments.acceptedTotalMinor === null ? "" : ` of the ${money(payments.acceptedTotalMinor)} accepted`}.`;
  return moved === null ? `The ${holds}` : `${moved}: the ${holds}`;
}

/** One record this money may be already. */
export type AlikeCheck = Extract<PaymentCheck, { readonly kind: "same_again" }>;

/** The most of a reference that the question gives: the whole of it stands in the list. */
const REFERENCE_SHOWN = 40;

/** "Mon 26 Oct 2026 by bank transfer, with another reference (FT 0099), written down by Ada Fraser" */
export function alikeWords({ paidOn, method, reference, sameReference, recordedBy }: AlikeCheck): string {
  const shown = reference === null || reference.length <= REFERENCE_SHOWN ? reference : `${reference.slice(0, REFERENCE_SHOWN - 1).trimEnd()}…`;
  const its = shown === null ? null
    : sameReference === null ? `with the reference ${shown}` : `with ${sameReference ? "the same" : "another"} reference (${shown})`;
  return [`${dayWords(paidOn)} ${paymentMethodWords(method) ?? ""}`.trimEnd(), its, `written down by ${recordedBy}`].filter((part) => part !== null).join(", ");
}

/** What stands above those records, and beneath them when there are more than it names. */
export function alikeLead(direction: PaymentDirection): string {
  return direction === "received" ? "The same amount is on record already:" : "The same amount is on record as given back already:";
}
export function moreAlikeWords(more: number): string {
  return `${String(more)} more like these ${more === 1 ? "is" : "are"} asked about next.`;
}

/** Everything else the API asks to be looked at once more, one sentence each. */
export function checkWords(check: Exclude<PaymentCheck, AlikeCheck>): string {
  switch (check.kind) {
    case "over_total":
      return `With this the venue would hold ${formatMinorAsCurrency(check.heldMinor, check.currency)}, more than the ${formatMinorAsCurrency(check.acceptedTotalMinor, check.currency)} the client accepted.`;
    case "deposit_still_due": {
      const due = formatMinorAsCurrency(check.dueMinor, check.currency);
      const wants = check.dueMinor === check.depositMinor ? `The deposit of ${due} is still due`
        : `${due} of the ${formatMinorAsCurrency(check.depositMinor, check.currency)} deposit is still due`;
      return `${wants}, and this is exactly that amount. Written down as something else, it leaves the deposit unpaid.`;
    }
    case "paid_by_card": {
      const paid = formatMinorAsCurrency(check.paidMinor, check.currency);
      if (check.onItsWay === true) return `A bank payment of ${paid} from the client has been on its way since ${longDay(check.paidOn)}, and can still fail. Is this other money?`;
      const lead = check.heldMinor === check.paidMinor ? `The client paid ${paid}` : `The venue holds ${formatMinorAsCurrency(check.heldMinor, check.currency)} of the ${paid} that the client paid`;
      return `${lead} by card on ${longDay(check.paidOn)}. Is this other money?`;
    }
    case "refunded_by_card":
      return `Stripe has given back ${formatMinorAsCurrency(check.refundedMinor, check.currency)} of this payment itself, last on ${longDay(check.refundedOn)}. Is this other money?`;
    case "long_ago":
      return `${dayWords(check.paidOn)} is more than 180 days ago.`;
  }
}

/** What a press that was kept leaves to say. `rest`: the form for what is still to be recorded of the same money. */
export function keptWords({ payment, cardPage }: PaymentWritten, rest: PaymentForm | null = null): string {
  const money = formatMinorAsCurrency(payment.amountMinor, payment.currency);
  const way = payment.direction === "received" ? "received" : "given back";
  // A record of money given back that is taken back can leave the deposit paid
  // again, so its answer names the card page as well.
  const of = payment.returnOf === undefined ? "" : `, of the ${namedWords(payment.returnOf, payment.currency)}`;
  const other = rest === null ? "" : ` The other ${formatMinorAsCurrency(paymentAmount(rest.amount) ?? 0, payment.currency)} is still to be recorded.`;
  const kept = payment.takenBack === null ? `${money} ${way} is on record${of}.${other}` : `The record of ${money} ${way} is taken back. It counts for nothing now.`;
  switch (cardPage) {
    case "none": return kept;
    case "closed": return `${kept} The card page the client had open is closed.`;
    case "paid": return `${kept} The client had just paid the deposit by card as well: look at both, since one of the two may have to go back.`;
    case "open": return `${kept} The card page the client had open could not be closed. It can still take a payment until it lapses, within an hour of being opened.`;
  }
}
