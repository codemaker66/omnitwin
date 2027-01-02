import { paymentTotals, rotaLocalDate, type PaymentNamed, type ReturnablePayment } from "@omnitwin/types";
import { cardPaymentState, type CardPayment } from "./card-payments.js";
import { movementsOf, type Recorded } from "./recorded-payments.js";

// ---------------------------------------------------------------------------
// The payments of a proposal that money can go back of (T-NNN): those the
// venue wrote down, and those the client made by card. Of each, what is left.
//
// Money given back names its payment. A record from before that, or one from
// a page that did not ask, names none. It is never guessed which it was: what
// is left of any payment in its place is then no more than all that is held
// there, and where there are several the page asks (couldBe).
// ---------------------------------------------------------------------------

/** A payment that came, in the venue's own currency; nothing may be left of it. */
export function paymentsThatCame(records: readonly Recorded[], cards: readonly CardPayment[], timeZone: string): readonly ReturnablePayment[] {
  const byHand = records.flatMap((one): ReturnablePayment[] => {
    const { row, direction, takenBackBy } = one;
    if (direction !== "received" || takenBackBy !== null) return [];
    const { heldMinor } = paymentTotals(movementsOf(records, row.depositRequestId));
    return [{ ...recordNamed(one), leftMinor: Math.min(notNamedOf(records, row.id, row.amountMinor), heldMinor), depositRequestId: row.depositRequestId }];
  }).reverse();
  const byCard = cards.flatMap((card): ReturnablePayment[] => {
    if (card.currency !== "GBP" || !CAME.has(cardPaymentState(card))) return [];
    return [{ ...cardNamed(card, timeZone), leftMinor: card.amountMinor - card.amountRefundedMinor, depositRequestId: card.depositRequestId }];
  });
  return [...byHand, ...byCard].sort((a, b) => b.paidOn.localeCompare(a.paidOn));
}

/** The states of a payment by card whose money came, also where some of it has gone back. */
export const CAME: ReadonlySet<string> = new Set(["paid", "partially_refunded", "refunded"]);

/** A payment of the venue's own, less what names it as the one it went back of. */
function notNamedOf(records: readonly Recorded[], id: string, amountMinor: number): number {
  return records.reduce((left, { row, takenBackBy }) => (row.returnsId === id && takenBackBy === null ? left - row.amountMinor : left), amountMinor);
}

/**
 * Which payments this money can have been of: only where it went back, does
 * not say of which, and there were several in its place. Those it can have
 * been whole; none of them where it was more than is left of any. All that is
 * left of them together is each of them: there is nothing to say of it.
 * One that came after that day is offered only where none from before has room
 * for it: one of the two days is wrong then.
 */
export function couldBe({ row, direction, takenBackBy }: Recorded, records: readonly Recorded[], came: readonly ReturnablePayment[]): ReturnablePayment[] | undefined {
  if (direction !== "given_back" || takenBackBy !== null || (row.returnsId ?? row.returnsCardId) !== null) return undefined;
  const here = came.filter(({ depositRequestId }) => depositRequestId === row.depositRequestId);
  if (here.length < 2) return undefined;
  // This money itself is not in the way of its own payment.
  const its = here.map((one) => (one.kind === "card" ? one : { ...one, leftMinor: notNamedOf(records, one.id, one.amountMinor) }));
  const whole = its.filter(({ leftMinor }) => leftMinor >= row.amountMinor);
  if (whole.length === 0 && its.reduce((sum, { leftMinor }) => sum + leftMinor, 0) === row.amountMinor) return undefined;
  const byThen = whole.filter(({ paidOn }) => paidOn <= present(row.paidOn));
  return byThen.length > 0 ? byThen : whole;
}

/** The payment that this money was of, as a page says it; undefined where nobody has said. */
export function paymentNamed({ row }: Recorded, records: readonly Recorded[], cards: readonly CardPayment[], timeZone: string): PaymentNamed | undefined {
  if (row.returnsId !== null) return recordNamed(present(records.find((one) => one.row.id === row.returnsId)));
  if (row.returnsCardId !== null) return cardNamed(present(cards.find(({ id }) => id === row.returnsCardId)), timeZone);
  return undefined;
}

function recordNamed({ row }: Recorded): PaymentNamed {
  return { kind: "recorded", id: row.id, amountMinor: row.amountMinor, method: present(row.method), paidOn: present(row.paidOn) };
}

function cardNamed(card: CardPayment, timeZone: string): PaymentNamed {
  return { kind: "card", id: card.id, amountMinor: card.amountMinor, method: "card", paidOn: rotaLocalDate((card.paidAt ?? card.createdAt).getTime(), timeZone) };
}

/** What a key or a check of the table holds to be there. */
function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("a payment that the table holds to be there is not");
  return value;
}
