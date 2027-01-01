import { PLAN_GUEST_LIMITS, PLAN_GUEST_NO_NEEDS, planGuestHasNeeds, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSeat, type PlanGuestSet, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";

// ---------------------------------------------------------------------------
// Two people, or one at two devices, have both written down guests of a plan
// since they last had the same ones (contract 7.4). Nobody is asked: that
// would stop a person in the middle of a list for somebody they cannot see.
// Instead nobody is lost by it. What only one side has changed stands. Where
// both have put somebody at one seat, whoever was saved first keeps it, and
// the other waits for a seat and is named.
//
// A card has no number of its own, only a seat and what it says. So a guest is
// followed from the set that both sides began with by the seat and the name,
// then by the name alone, when nobody else has it: that is somebody who was
// given another seat. What one person wrote of a guest is joined to what
// another wrote only where both have the same name there: an allergy never
// comes to stand beside somebody else's name.
// ---------------------------------------------------------------------------

/** Where a guest is: at a seat, or among those who wait for one. */
type Place = { readonly kind: "seat"; readonly seat: PlanGuestSeat } | { readonly kind: "waits"; readonly id: string; readonly party: string; readonly was: PlanGuestSeat | null };
interface Guest { readonly name: string; readonly needs: PlanGuestNeeds; readonly place: Place }
type Side = "theirs" | "mine";

/** Somebody whom the merge has moved: from the seat they were given here to those who wait, because another guest was saved there first. */
export interface MovedGuest { readonly seat: PlanGuestSeat; readonly waiting: string }
export interface MergedGuests { readonly set: PlanGuestSet; readonly moved: readonly MovedGuest[] }

const seated = ({ tableId, seatId, guestName, guestNeeds }: PlanGuestCard): Guest => ({ name: guestName, needs: guestNeeds, place: { kind: "seat", seat: { tableId, seatId } } });
const waits = ({ id, guestName, guestNeeds, guestParty, was }: PlanWaitingGuest): Guest => ({ name: guestName, needs: guestNeeds, place: { kind: "waits", id, party: guestParty, was } });
const guestsOf = ({ cards, waiting }: PlanGuestSet): readonly Guest[] => [...cards.map(seated), ...waiting.map(waits)];

const keyOf = ({ place }: Guest): string => (place.kind === "seat" ? `seat/${place.seat.seatId}` : `waits/${place.id}`);
const sameSeat = (one: PlanGuestSeat | null, other: PlanGuestSeat | null): boolean => one?.seatId === other?.seatId && one?.tableId === other?.tableId;
const NEEDS = ["wheelchair", "chairAway", "diet", "halal", "child", "allergy", "guestAllergens"] as const satisfies readonly (keyof PlanGuestNeeds)[];
const sameNeeds = (one: PlanGuestNeeds, other: PlanGuestNeeds): boolean => NEEDS.every((need) => one[need] === other[need]);
const samePlace = (one: Place, other: Place): boolean => one.kind === "seat"
  ? other.kind === "seat" && sameSeat(one.seat, other.seat)
  : other.kind === "waits" && one.id === other.id && one.party === other.party && sameSeat(one.was, other.was);
const same = (one: Guest, other: Guest): boolean => one.name === other.name && sameNeeds(one.needs, other.needs) && samePlace(one.place, other.place);

/** Whether two sets say the same of the same guests, in whatever order. */
export function sameGuests(one: PlanGuestSet, other: PlanGuestSet): boolean {
  const all = new Map(guestsOf(other).map((guest) => [keyOf(guest), guest]));
  const guests = guestsOf(one);
  return guests.length === all.size && guests.every((guest) => {
    const there = all.get(keyOf(guest));
    return there !== undefined && same(guest, there);
  });
}

/**
 * Of those whom the platform had, whoever is written down here still, as they stood there. Somebody whose name was
 * corrected, or whose seat another guest has now, is still there. `exactly`: only whoever stands here just as there.
 */
export function stillThere(base: PlanGuestSet, here: PlanGuestSet, exactly: boolean): PlanGuestSet {
  const had = guestsOf(base), now = followed(had, guestsOf(here));
  const stay = new Set(had.filter((guest) => {
    const one = now.get(guest);
    return one !== undefined && (!exactly || same(one, guest));
  }).map(keyOf));
  return { cards: base.cards.filter((card) => stay.has(keyOf(seated(card)))), waiting: base.waiting.filter((guest) => stay.has(keyOf(waits(guest)))) };
}

/** Whether somebody whom the platform had is on no card of theirs any more: then their card goes from it, whoever has the seat next. */
export function takesOut(base: PlanGuestSet, set: PlanGuestSet): boolean {
  const stay = new Set(guestsOf(set).map(keyOf));
  return guestsOf(base).some((guest) => !stay.has(keyOf(guest)));
}

/** Of those who are written down here otherwise than the platform has them: whether some are nobody that it has, and whether some are there as they were before. */
export function onlyHere(base: PlanGuestSet, here: PlanGuestSet): { readonly news: boolean; readonly changed: boolean } {
  const now = guestsOf(here), found = followed(guestsOf(base), now), known = new Set(found.values());
  return { news: now.some((guest) => !known.has(guest)), changed: [...found].some(([guest, one]) => !same(guest, one)) };
}

/** Whether somebody in the first list is nobody in the second. Two of one name are taken for one: this only decides whether they are spoken of. */
export function hasOthers(one: PlanGuestSet, other: PlanGuestSet): boolean {
  const names = new Set(guestsOf(other).map(({ name }) => asOneName(name)));
  return guestsOf(one).some(({ name }) => name !== "" && !names.has(asOneName(name)));
}

/** A guest of a set by what `stayed` tells of them. */
export const guestBy = (set: PlanGuestSet, key: string): string | null => guestsOf(set).find((guest) => keyOf(guest) === key)?.name ?? null;

/** Who each guest of `base` is in `side`: the same card, or somebody of that name who is nowhere else, or whoever has their card now. */
function followed(base: readonly Guest[], side: readonly Guest[]): ReadonlyMap<Guest, Guest> {
  const found = new Map<Guest, Guest>(), left = new Set(side);
  const take = (from: Guest, to: Guest | undefined): void => {
    if (to === undefined || !left.delete(to)) return;
    found.set(from, to);
  };
  const byKey = new Map(side.map((guest) => [keyOf(guest), guest]));
  for (const guest of base) {
    const there = byKey.get(keyOf(guest));
    if (there?.name === guest.name) take(guest, there);
  }
  // Two of one name that both went somewhere else: nobody can say which is which, and neither is followed.
  const only = (guests: Iterable<Guest>): ReadonlyMap<string, Guest | null> => {
    const names = new Map<string, Guest | null>();
    for (const guest of guests) if (guest.name !== "") names.set(guest.name, names.has(guest.name) ? null : guest);
    return names;
  };
  const named = only([...left]), gone = only(base.filter((guest) => !found.has(guest)));
  for (const [name, guest] of gone) if (guest !== null) take(guest, named.get(name) ?? undefined);
  for (const guest of base) if (!found.has(guest)) take(guest, byKey.get(keyOf(guest)));
  return found;
}

/** What one of them has changed stands; `both` where both have, each to something else. */
const either = <T>(base: T, mine: T, theirs: T, both: (mine: T, theirs: T) => T): T => (mine === theirs || mine === base ? theirs : theirs === base ? mine : both(mine, theirs));
const DIETS = ["", "vegetarian", "vegan"] as const;
const stricter = (one: PlanGuestNeeds["diet"], other: PlanGuestNeeds["diet"]): PlanGuestNeeds["diet"] => (DIETS.indexOf(one) > DIETS.indexOf(other) ? one : other);
const foodsIn = (text: string): readonly string[] => text.split(/[,;]/u).map((food) => food.trim()).filter((food) => food !== "");

/** Every food that either of them has written down, whoever took one out: what was saved first, and after it what only stands here. A guest is better told of one too many than of one too few. */
function joined(mine: string, theirs: string): string {
  const there = new Set(foodsIn(theirs).map(asOneName)), here = foodsIn(mine), own = here.filter((food) => !there.has(asOneName(food)));
  if (own.length === 0) return theirs;
  // One of the two says all of it already, in its own order.
  return own.length + there.size === here.length ? mine : `${theirs}; ${own.join(", ")}`;
}

/** Need by need. Null where what both wrote of the foods does not fit on one card. */
function needsOf(base: PlanGuestNeeds, mine: PlanGuestNeeds, theirs: PlanGuestNeeds): PlanGuestNeeds | null {
  const yes = (need: "wheelchair" | "chairAway" | "halal" | "child" | "allergy"): boolean => either(base[need], mine[need], theirs[need], () => true);
  const guestAllergens = either(base.guestAllergens, mine.guestAllergens, theirs.guestAllergens, joined), chairAway = yes("chairAway");
  if (guestAllergens.length > PLAN_GUEST_LIMITS.allergens) return null;
  return {
    // One of them took a need away while the other wrote more of it: what was written stands, and the need with it.
    wheelchair: yes("wheelchair") || chairAway, chairAway, allergy: yes("allergy") || guestAllergens !== "", guestAllergens,
    diet: either(base.diet, mine.diet, theirs.diet, stricter), halal: yes("halal"), child: yes("child"),
  };
}

interface Stands extends Guest { readonly from: Side }
const from = (side: Side, { name, needs, place }: Guest): Stands => ({ name, needs, place, from: side });
const isAt = (one: Place, other: Place): boolean => (one.kind === "seat" ? other.kind === "seat" && one.seat.seatId === other.seat.seatId : other.kind === "waits" && one.id === other.id);

/** Somebody whom both sides have, under one name. Whoever was moved here alone is where they were moved to; moved by both, where they were saved first. */
function joinedGuest(base: Guest | null, mine: Guest, theirs: Guest): readonly Stands[] {
  const movedHere = base !== null && !isAt(base.place, mine.place) && isAt(base.place, theirs.place);
  // Somebody else who was given the same seat by both has needs of their own, and none of whoever had it before.
  const needs = needsOf(base !== null && base.name === mine.name ? base.needs : PLAN_GUEST_NO_NEEDS, mine.needs, theirs.needs);
  if (needs === null) return [from("theirs", theirs), from("mine", mine)];
  if (movedHere) return [{ name: mine.name, needs, place: withParty(base.place, mine.place, theirs.place), from: "mine" }];
  if (base === null) return [{ name: theirs.name, needs, place: theirs.place.kind === "waits" && theirs.place.party === "" ? { ...theirs.place, party: partyOf(mine.place) } : theirs.place, from: "theirs" }];
  return [{ name: theirs.name, needs, place: isAt(mine.place, theirs.place) ? placeOf(base.place, mine.place, theirs.place) : theirs.place, from: "theirs" }];
}

const partyOf = (place: Place): string => (place.kind === "waits" ? place.party : "");
/** Where somebody waits now, with whoever they came with as either of the two has written it. */
const withParty = (base: Place, mine: Place, theirs: Place): Place => (mine.kind === "seat" ? mine : { ...mine, party: either(partyOf(base), mine.party, partyOf(theirs), (one) => one) });

/** The same place, of which a side may have changed the rest: the table that the chair stands at, whom a guest came with, the seat they had. */
function placeOf(base: Place, mine: Place, theirs: Place): Place {
  return samePlace(base, theirs) ? mine : theirs;
}

/** The seat that somebody has, or had before they came to wait. */
const seatOf = ({ place }: Guest): PlanGuestSeat | null => (place.kind === "seat" ? place.seat : place.was);
/** One name that was given one seat: where somebody else was saved there first, the same guest waits by another number on each side that has found it out. */
const isOneGuest = (one: Guest, other: Guest): boolean => one.name !== "" && one.name === other.name && seatOf(one) !== null && sameSeat(seatOf(one), seatOf(other));

/** A first name and another: two people may well have one first name. */
const isFullName = (name: string): boolean => /\S\s+\S/u.test(name);
/** Those whose full name stands in a list once. */
function onceNamed(guests: readonly Guest[]): ReadonlyMap<string, Guest> {
  const names = new Map<string, Guest | null>();
  for (const guest of guests) if (isFullName(guest.name)) names.set(asOneName(guest.name), names.has(asOneName(guest.name)) ? null : guest);
  return new Map([...names].flatMap(([name, guest]) => (guest === null ? [] : [[name, guest] as const])));
}

/**
 * The guests of both sides. `base` is what both began with: the platform's set as this device last had it.
 * @param newId A number for somebody who is to wait and has none yet.
 * @param everybodyGoes Everybody of `base` was taken out here at once, and for good: what somebody else has changed of one of them since keeps nobody.
 * Another name on one of their cards is somebody else all the same: nobody here has ever seen it, and it stays as it would at a seat of its own.
 */
export function mergeGuests(base: PlanGuestSet, mine: PlanGuestSet, theirs: PlanGuestSet, newId: () => string, everybodyGoes = false): MergedGuests & { readonly stayed: readonly string[] } {
  const before = guestsOf(base), here = guestsOf(mine), there = guestsOf(theirs);
  const inMine = followed(before, here), inTheirs = followed(before, there), all: Stands[] = [], stayed: string[] = [];
  for (const guest of before) {
    const m = inMine.get(guest), t = inTheirs.get(guest);
    if (m !== undefined && t !== undefined) {
      if (m.name === t.name) all.push(...joinedGuest(guest, m, t));
      else if (same(m, guest)) all.push(from("theirs", t));
      else if (same(t, guest)) all.push(from("mine", m));
      // Somebody else has come to stand on the card, or the name was corrected while more was written of them: nobody can say which, and both are kept.
      else all.push(from("theirs", t), from("mine", m));
    } else if (t !== undefined) {
      if (same(t, guest) || (everybodyGoes && asOneName(t.name) === asOneName(guest.name))) continue;
      all.push(from("theirs", t));
      if (!everybodyGoes) stayed.push(keyOf(t));
    } else if (m !== undefined && !same(m, guest)) all.push(from("mine", m));
  }
  const known = new Set([...inMine.values(), ...inTheirs.values()]);
  const added = new Map(here.filter((guest) => !known.has(guest)).map((guest) => [keyOf(guest), guest]));
  const news = there.filter((guest) => !known.has(guest)), met = new Map<Guest, Guest>();
  const meets = (guest: Guest, other: Guest | undefined): void => {
    if (!met.has(guest) && other !== undefined && added.delete(keyOf(other))) met.set(guest, other);
  };
  for (const isTheSame of [(one: Guest, other: Guest): boolean => keyOf(one) === keyOf(other) && one.name === other.name, isOneGuest]) for (const guest of news) meets(guest, [...added.values()].find((one) => isTheSame(one, guest)));
  // Nobody is known to both: one list was typed on two devices before either had heard of the other. Who stands on each of them once, by a full name, is one guest.
  const list = before.length > 0 ? null : onceNamed(here);
  if (list !== null) for (const [name, guest] of onceNamed(there)) meets(guest, list.get(name));
  for (const guest of news) {
    const other = met.get(guest);
    all.push(...(other === undefined ? [from("theirs", guest)] : joinedGuest(null, other, guest)));
  }
  all.push(...[...added.values()].map((guest) => from("mine", guest)));
  return { ...seatedOnce(all, newId), stayed };
}

/** One guest a seat: whoever was saved there first has it, and whoever was given it here waits. */
function seatedOnce(all: readonly Stands[], newId: () => string): MergedGuests {
  const cards: PlanGuestCard[] = [], waiting: PlanWaitingGuest[] = [], moved: MovedGuest[] = [], seats = new Set<string>(), ids = new Set<string>();
  const stays = (guest: Stands, id: string, party: string, was: PlanGuestSeat | null): void => {
    ids.add(id);
    waiting.push({ id, guestName: guest.name, guestNeeds: guest.needs, guestParty: party, was });
  };
  for (const side of ["theirs", "mine"] as const) for (const guest of all) {
    if (guest.from !== side) continue;
    const { place } = guest;
    if (place.kind === "waits") stays(guest, ids.has(place.id) ? newId() : place.id, place.party, place.was);
    else if (!seats.has(place.seat.seatId)) {
      seats.add(place.seat.seatId);
      cards.push({ ...place.seat, guestName: guest.name, guestNeeds: guest.needs });
    } else {
      const id = newId();
      moved.push({ seat: place.seat, waiting: id });
      stays(guest, id, "", place.seat);
    }
  }
  return { set: { cards, waiting }, moved };
}

/** What went of the guests here though nobody took anybody out: one of Studio's two records of them, the cards at the seats or the list of those who wait, or both. */
export interface Missing { readonly cards: boolean; readonly people: boolean }

const CHILDS: PlanGuestNeeds = { ...PLAN_GUEST_NO_NEEDS, child: true };
/** A child's seat that has no card: that it is one stands in the list, and nobody's name does. */
const isMark = ({ name, needs, place }: Guest): boolean => place.kind === "seat" && name === "" && sameNeeds(needs, CHILDS);

/** One guest as they were last written down and as they stand here now, where a record that spoke of them is gone. Null where what both say of the foods does not fit on one card. */
function wholeAgain(was: Guest, is: Guest, missing: Missing): Guest | null {
  const { needs, place } = is;
  if (place.kind === "waits" && was.place.kind === "waits" && !missing.people) return is;
  // The card is the one that was there, and only the list is gone, which says of a seat that it is a child's and that its chair is taken away.
  if (place.kind === "seat" && was.place.kind === "seat" && !missing.cards) return { ...is, needs: { ...needs, child: needs.child || was.needs.child, chairAway: needs.chairAway || (was.needs.chairAway && needs.wheelchair) } };
  const all = needsOf(PLAN_GUEST_NO_NEEDS, needs, was.needs);
  if (all === null) return null;
  return { name: is.name, needs: all, place: place.kind === "waits" && was.place.kind === "waits" ? { ...place, id: was.place.id, party: place.party === "" ? was.place.party : place.party, was: place.was ?? was.place.was } : place };
}

/**
 * The guests here as they were before one of Studio's two records of them went by itself. `had` is what this device last
 * wrote down of them elsewhere, and stands in for the one that is gone: whoever is not here any more was in it. Whoever
 * was written down again since is the same guest, wherever they are now, with every need that is known of them.
 *
 * Of two at one seat the one who was there before keeps it, if it is the cards that are gone: nobody could see them as
 * the other was put there. If it is the list, the card that stands was put there by somebody who did.
 */
export function madeWhole(had: PlanGuestSet, missing: Missing, here: PlanGuestSet, newId: () => string): MergedGuests {
  if (!missing.cards && !missing.people) return { set: here, moved: [] };
  const before = guestsOf(had), now = guestsOf(here), found = followed(before, now), stands = new Map(now.map((guest) => [guest, guest])), back: Guest[] = [];
  const marks = new Map(missing.cards ? now.filter(isMark).map((mark) => [keyOf(mark), mark]) : []);
  for (const guest of before) {
    const is = found.get(guest), mark = marks.get(keyOf(guest));
    // The list goes by seats: with it here and the card gone, it says of whoever had the seat whether they are a child.
    const child = missing.cards && guest.place.kind === "seat" ? mark !== undefined || (missing.people && guest.needs.child) : guest.needs.child;
    const was = { ...guest, needs: { ...guest.needs, child } }, whole = is?.name === guest.name ? wholeAgain(was, is, missing) : null;
    if (mark !== undefined && (is !== mark || whole === null)) stands.delete(mark);
    if (is !== undefined && whole !== null) stands.set(is, whole);
    else if (was.name !== "" || planGuestHasNeeds(was.needs)) back.push(was);
  }
  const [first, second] = missing.cards ? [back, [...stands.values()]] : [[...stands.values()], back];
  return seatedOnce([...first.map((guest) => from("theirs", guest)), ...second.map((guest) => from("mine", guest))], newId);
}

/** More than the platform keeps of a plan: nothing of it is sent, and the page says so. */
export const isTooMany = ({ cards, waiting }: PlanGuestSet): boolean => cards.length > PLAN_GUEST_LIMITS.cards || waiting.length > PLAN_GUEST_LIMITS.waiting;

/** A name as two people write it: with another space, or a capital less. */
export const asOneName = (name: string): string => name.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();

/**
 * What the platform took away, after the day or for somebody who asked, taken out of a set that is kept here (7.6).
 * `had` is what it is known to have had, or may have had after a save that nobody answered; `has` is what it has now.
 * Every guest of a name that is gone goes, wherever they sit, also one who was typed again since. A card without a name
 * is known by its seat.
 */
export function withoutRemoved(had: PlanGuestSet, has: PlanGuestSet, kept: PlanGuestSet): PlanGuestSet {
  const now = guestsOf(has), names = new Set(now.map(({ name }) => asOneName(name))), keys = new Set(now.map(keyOf));
  const gone = guestsOf(had).filter((guest) => (guest.name === "" ? !keys.has(keyOf(guest)) : !names.has(asOneName(guest.name))));
  if (gone.length === 0) return kept;
  const goneNames = new Set(gone.flatMap(({ name }) => (name === "" ? [] : [asOneName(name)]))), goneKeys = new Set(gone.flatMap((guest) => (guest.name === "" ? [keyOf(guest)] : [])));
  const stays = (guest: Guest): boolean => (guest.name === "" ? !goneKeys.has(keyOf(guest)) : !goneNames.has(asOneName(guest.name)));
  return { cards: kept.cards.filter((card) => stays(seated(card))), waiting: kept.waiting.filter((guest) => stays(waits(guest))) };
}

/** Somebody is on it: a name, a need or both. */
export const isSomebody = ({ guestName, guestNeeds }: Pick<PlanGuestCard, "guestName" | "guestNeeds">): boolean => guestName !== "" || planGuestHasNeeds(guestNeeds);
