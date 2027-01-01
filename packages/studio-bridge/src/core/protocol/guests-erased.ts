import { PLAN_GUEST_LIMITS, type PlanGuestNeeds, type PlanGuestSet } from "@omnitwin/types/plan-guests";
import { asOneName } from "../records/guest-merge.js";
import { erasedFrom, without } from "./removals.js";

// ---------------------------------------------------------------------------
// Somebody who asked for their name to be taken away may also be named on the
// cards of others: as whom they came with, or beside what they can't eat. The
// platform takes the words out there and leaves that guest (contract 7.6). What
// was written of the same guest here meanwhile would bring them back, so they
// are taken out of it too, and the rest of it stays.
// ---------------------------------------------------------------------------

/** What each guest's foods were, by their seat or their own number. */
const foodsOf = ({ cards, waiting }: PlanGuestSet): readonly (readonly [string, string])[] => [
  ...cards.map(({ seatId, guestNeeds }) => [seatId, guestNeeds.guestAllergens] as const), ...waiting.map(({ id, guestNeeds }) => [id, guestNeeds.guestAllergens] as const),
];

/** Takes out of a set that is kept here whoever the platform had named (`had`) and names no more (`has`). An erasure takes two words at the least: "Anna" alone stays, as it does there. */
export function withoutErased(had: PlanGuestSet, has: PlanGuestSet): (kept: PlanGuestSet) => PlanGuestSet {
  const now = new Map(foodsOf(has)), there = new Set([...has.cards, ...has.waiting].map(({ guestName }) => asOneName(guestName)));
  const names = new Set([
    ...[...had.cards, ...had.waiting].map(({ guestName }) => guestName.trim()).filter((name) => /\S\s+\S/u.test(name) && !there.has(asOneName(name))),
    ...foodsOf(had).flatMap(([id, foods]) => erasedFrom(foods, now.get(id) ?? "")?.names ?? []),
  ]);
  const takes = without(names), needs = (guestNeeds: PlanGuestNeeds): PlanGuestNeeds => ({ ...guestNeeds, guestAllergens: takes(guestNeeds.guestAllergens).slice(0, PLAN_GUEST_LIMITS.allergens).trim() });
  return ({ cards, waiting }) => (names.size === 0 ? { cards, waiting } : {
    cards: cards.map((card) => ({ ...card, guestNeeds: needs(card.guestNeeds) })),
    waiting: waiting.map((guest) => ({ ...guest, guestNeeds: needs(guest.guestNeeds), guestParty: takes(guest.guestParty) === guest.guestParty ? guest.guestParty : "" })),
  });
}
