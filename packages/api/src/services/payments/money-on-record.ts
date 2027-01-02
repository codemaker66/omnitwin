import { PAYMENT_METHOD_WORDS, paymentTotals, rotaLocalDate, type Happened, type MoneyOnRecord, type WentBack } from "@omnitwin/types";
import { cardPaymentState, type CardPayment } from "./card-payments.js";
import { CAME } from "./payments-that-came.js";
import { movementsOf, type Recorded } from "./recorded-payments.js";

// ---------------------------------------------------------------------------
// A proposal's money as its invoices are worked out from it (T-NNN): one list
// of what came and what went back, in the order in which it was written down.
//
// A payment stands there with all that came by it, and what went back of it is
// an entry of its own, with its own day: taken off from the start, money of
// July would stand on a deposit of March. What was taken back as written down
// wrongly is not there at all. Nothing is guessed: money that went back names
// its payment only where somebody has said which it was.
// ---------------------------------------------------------------------------

interface Written { readonly at: Date; readonly one: Happened }

export function moneyOnRecord(records: readonly Recorded[], cards: readonly CardPayment[], timeZone: string): MoneyOnRecord {
  const dayOf = (moment: Date): string => rotaLocalDate(moment.getTime(), timeZone);
  const written: Written[] = [], back: WentBack[] = [], firstAt = new Map<string, Date>();
  for (const { row, direction, takenBackBy, anewAs } of records) {
    const { id, paidOn: on, method, amountMinor, depositRequestId: place } = row, at = firstAt.get(id) ?? row.recordedAt;
    // Written again to say which payment it was, it is still the money of when it was first written down.
    if (anewAs !== null) firstAt.set(anewAs.id, at);
    if (takenBackBy !== null || on === null || method === null) continue;
    if (direction === "received") {
      written.push({ at, one: { what: "money came", id, on, how: PAYMENT_METHOD_WORDS[method], amountMinor, place } });
    } else {
      written.push({ at, one: { what: "money went back", on, amountMinor, id: row.returnsId ?? row.returnsCardId ?? undefined, place } });
      back.push({ on, amountMinor, reported: false });
    }
  }
  const came = cards.filter((card) => card.currency === "GBP" && CAME.has(cardPaymentState(card)));
  for (const { id, paidAt, lastEventAt, updatedAt, amountMinor, refundedByStripeMinor, depositRequestId: place } of came) {
    if (paidAt === null) continue;
    written.push({ at: paidAt, one: { what: "money came", id, on: dayOf(paidAt), how: PAYMENT_METHOD_WORDS.card, amountMinor, place } });
    if (refundedByStripeMinor <= 0) continue;
    // One sum of all its refunds, with the moment of the last report: the record of it has no more.
    const at = lastEventAt ?? updatedAt, on = dayOf(at);
    written.push({ at, one: { what: "money went back", on, amountMinor: refundedByStripeMinor, id } });
    back.push({ on, amountMinor: refundedByStripeMinor, reported: true });
  }
  return {
    happened: written.sort((a, b) => a.at.getTime() - b.at.getTime()).map(({ one }) => one),
    back: back.sort((a, b) => a.on.localeCompare(b.on)),
    twice: heldTwice(records, came),
    onItsWay: cards.filter((card) => card.currency === "GBP" && cardPaymentState(card) === "processing").map(({ amountMinor }) => amountMinor),
  };
}

/** Of each deposit, how much of it is there by card and in the venue's own records as well: as far as the two come to more than it asked for. */
function heldTwice(records: readonly Recorded[], came: readonly CardPayment[]): readonly number[] {
  return [...new Set(came.map(({ depositRequestId }) => depositRequestId))].flatMap((requestId) => {
    const attempts = came.filter(({ depositRequestId }) => depositRequestId === requestId), asked = attempts[0]?.amountMinor ?? 0;
    const byCard = attempts.reduce((sum, { amountMinor, amountRefundedMinor }) => sum + amountMinor - amountRefundedMinor, 0);
    const { heldMinor } = paymentTotals(movementsOf(records, requestId));
    const both = Math.min(byCard, heldMinor, byCard + heldMinor - asked);
    return both > 0 ? [both] : [];
  });
}
