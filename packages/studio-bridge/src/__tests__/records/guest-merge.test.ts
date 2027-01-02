import { PLAN_GUEST_NO_NEEDS, PlanGuestsSaveRequestSchema, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSet, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";
import { describe, expect, it } from "vitest";
import { asOneName, isTooMany, madeWhole, mergeGuests, sameGuests, withoutRemoved } from "../../core/records/guest-merge.js";

const id = (kind: number, count: number): string => `f1c7${String(kind).padStart(4, "0")}-0000-4000-8000-${String(count).padStart(12, "0")}`;
const TABLE = id(1, 1), OTHER = id(1, 2);
const needs = (some: Partial<PlanGuestNeeds> = {}): PlanGuestNeeds => ({ ...PLAN_GUEST_NO_NEEDS, ...some });
const at = (seat: number, guestName: string, some: Partial<PlanGuestNeeds> = {}, tableId = TABLE): PlanGuestCard => ({ tableId, seatId: id(2, seat), guestName, guestNeeds: needs(some) });
const waits = (count: number, guestName: string, more: Partial<Omit<PlanWaitingGuest, "guestNeeds">> & { readonly guestNeeds?: Partial<PlanGuestNeeds> } = {}): PlanWaitingGuest =>
  ({ id: id(3, count), guestName, guestParty: "", was: null, ...more, guestNeeds: needs(more.guestNeeds) });
const set = (cards: readonly PlanGuestCard[] = [], waiting: readonly PlanWaitingGuest[] = []): PlanGuestSet => ({ cards, waiting });
const counted = (): (() => string) => { let count = 0; return () => id(9, count += 1); };
const merged = (base: PlanGuestSet, mine: PlanGuestSet, theirs: PlanGuestSet) => mergeGuests(base, mine, theirs, counted());
/** Who is where, as a person would read it. */
const told = ({ cards, waiting }: PlanGuestSet): readonly string[] => [
  ...cards.map((card) => `${card.guestName || "-"} at ${String(Number(card.seatId.slice(-12)))}${card.guestNeeds.guestAllergens === "" ? "" : ` (${card.guestNeeds.guestAllergens})`}`),
  ...waiting.map((guest) => `${guest.guestName || "-"} waits${guest.guestNeeds.guestAllergens === "" ? "" : ` (${guest.guestNeeds.guestAllergens})`}`),
].sort();

describe("two people have written down guests of one plan", () => {
  const isla = at(1, "Isla"), rory = at(2, "Rory");

  it("what only one of them changed stands, whichever it was", () => {
    const more = set([isla, at(2, "Rory", { diet: "vegan" }), at(3, "Ann")], [waits(1, "Bob", { guestParty: "Reid" })]);
    for (const [mine, theirs] of [[more, set([isla, rory])], [set([isla, rory]), more]] as const) {
      const now = merged(set([isla, rory]), mine, theirs);
      expect(sameGuests(now.set, more)).toBe(true);
      expect(now.moved).toEqual([]);
    }
  });

  it("each put somebody at another seat: both are there", () => {
    expect(told(merged(set([isla]), set([isla, at(2, "Rory")]), set([isla, at(3, "Ann")])).set)).toEqual(["Ann at 3", "Isla at 1", "Rory at 2"]);
  });

  it("each put somebody at the same seat: whoever was saved first keeps it, and the other waits for one and is named", () => {
    const { set: now, moved } = merged(set(), set([at(1, "Isla", { allergy: true, guestAllergens: "nuts" })]), set([at(1, "Rory")]));
    expect(told(now)).toEqual(["Isla waits (nuts)", "Rory at 1"]);
    expect(moved).toEqual([{ seat: { tableId: TABLE, seatId: id(2, 1) }, waiting: id(9, 1) }]);
    expect(now.waiting[0]).toMatchObject({ id: id(9, 1), guestName: "Isla", was: { tableId: TABLE, seatId: id(2, 1) } });
  });

  it("whoever lost their seat to somebody else waits once, also where both sides have found that out, or only one", () => {
    const was = { tableId: TABLE, seatId: id(2, 1) }, rorys = at(1, "Rory");
    const sits = set([at(1, "Isla", { child: true })]), here = set([rorys], [waits(1, "Isla", { was })]), there = set([rorys], [waits(2, "Isla", { was, guestNeeds: { halal: true } })]);
    for (const [mine, number] of [[sits, 2], [here, 2]] as const) {
      const now = merged(set(), mine, there);
      expect([told(now.set), now.moved, now.set.waiting[0]?.id]).toEqual([["Isla waits", "Rory at 1"], [], id(3, number)]);
    }
    expect(told(merged(set(), here, sits).set)).toEqual(["Isla at 1", "Rory waits"]);
    // Another of that name, who had another seat or none, is somebody else.
    expect(told(merged(set(), set([at(2, "Isla")]), there).set)).toEqual(["Isla at 2", "Isla waits", "Rory at 1"]);
    expect(told(merged(set(), set([], [waits(3, "Isla")]), there).set)).toEqual(["Isla waits", "Isla waits", "Rory at 1"]);
  });

  it("the same guest, typed on both: one card, with every need of both", () => {
    const { set: now, moved } = merged(set(), set([at(1, "Isla", { diet: "vegetarian", halal: true })]), set([at(1, "Isla", { diet: "vegan", child: true })]));
    expect(now).toEqual(set([at(1, "Isla", { diet: "vegan", halal: true, child: true })]));
    expect(moved).toEqual([]);
  });

  it("the needs of one guest are joined need by need", () => {
    const base = set([at(1, "Isla", { allergy: true, guestAllergens: "nuts", wheelchair: true })]);
    const join = (mine: Partial<PlanGuestNeeds>, theirs: Partial<PlanGuestNeeds>): PlanGuestNeeds | undefined => merged(base, set([at(1, "Isla", mine)]), set([at(1, "Isla", theirs)])).set.cards[0]?.guestNeeds;
    const was = { allergy: true, guestAllergens: "nuts", wheelchair: true } as const;
    expect(join({ ...was, diet: "vegan" }, { ...was, halal: true })).toEqual(needs({ ...was, diet: "vegan", halal: true }));
    expect(join({ ...was, guestAllergens: "nuts, egg" }, { ...was, guestAllergens: "milk" })?.guestAllergens).toBe("milk; nuts, egg");
    expect(join({ ...was, guestAllergens: "nuts, egg" }, { ...was, guestAllergens: "nuts, egg, milk" })?.guestAllergens).toBe("nuts, egg, milk");
    expect(join({ ...was, diet: "vegetarian" }, { ...was, diet: "vegan" })?.diet).toBe("vegan");
    expect(join({ ...was, diet: "vegan" }, { ...was, diet: "vegetarian" })?.diet).toBe("vegan");
    // One took the need away while the other wrote more of it.
    expect(join({ wheelchair: true }, { ...was, guestAllergens: "nuts, egg" })).toEqual(needs({ ...was, guestAllergens: "nuts, egg" }));
    expect(join({ allergy: true, guestAllergens: "nuts" }, { ...was, chairAway: true })).toEqual(needs({ ...was, chairAway: true }));
    // And taken away by one alone, it is gone.
    expect(join({ wheelchair: true }, was)).toEqual(needs({ wheelchair: true }));
  });

  it("what both wrote of an allergy and does not fit on one card stands on two", () => {
    const long = "a".repeat(70), other = "b".repeat(70), { set: now } = merged(set([isla]), set([at(1, "Isla", { allergy: true, guestAllergens: long })]), set([at(1, "Isla", { allergy: true, guestAllergens: other })]));
    expect(told(now)).toEqual([`Isla at 1 (${other})`, `Isla waits (${long})`]);
  });

  it("taken away by one and written on by the other, a guest stays", () => {
    const written = set([at(1, "Isla", { diet: "vegan" })]);
    expect(merged(set([isla]), set(), written).set).toEqual(written);
    expect(merged(set([isla]), written, set()).set).toEqual(written);
    expect(merged(set([isla]), set(), set([isla])).set).toEqual(set());
    expect(merged(set([isla]), set([isla]), set()).set).toEqual(set());
  });

  it("somebody who was given another seat is followed there, with what the other wrote of them", () => {
    const base = set([isla, rory]), moved = set([at(5, "Isla"), rory]), written = set([at(1, "Isla", { allergy: true, guestAllergens: "nuts" }), rory]);
    expect(told(merged(base, moved, written).set)).toEqual(["Isla at 5 (nuts)", "Rory at 2"]);
    expect(told(merged(base, written, moved).set)).toEqual(["Isla at 5 (nuts)", "Rory at 2"]);
    // And where both moved them, to where they were saved first.
    expect(told(merged(base, moved, set([at(6, "Isla"), rory])).set)).toEqual(["Isla at 6", "Rory at 2"]);
  });

  it("two who change places", () => {
    const base = set([isla, rory]), changed = set([at(1, "Rory"), at(2, "Isla")]);
    expect(sameGuests(merged(base, changed, base).set, changed)).toBe(true);
    expect(sameGuests(merged(base, base, changed).set, changed)).toBe(true);
    expect(told(merged(base, changed, set([isla, at(2, "Rory", { allergy: true, guestAllergens: "nuts" })])).set)).toEqual(["Isla at 2", "Rory at 1 (nuts)"]);
  });

  it("somebody else was put on the card while the other wrote of who had it: an allergy never goes to another name", () => {
    const written = set([at(1, "Isla", { allergy: true, guestAllergens: "nuts" })]), other = set([at(1, "Rory")]);
    expect(told(merged(set([isla]), other, written).set)).toEqual(["Isla at 1 (nuts)", "Rory waits"]);
    expect(told(merged(set([isla]), written, other).set)).toEqual(["Isla waits (nuts)", "Rory at 1"]);
  });

  it("a card without a name is known by its seat, and a name put to it goes with it", () => {
    const base = set([at(1, "", { diet: "vegan" })]);
    expect(told(merged(base, set([at(1, "Isla", { diet: "vegan" })]), base).set)).toEqual(["Isla at 1"]);
    expect(merged(base, set([at(1, "", { diet: "vegan", halal: true })]), set([at(1, "", { diet: "vegan", child: true })])).set).toEqual(set([at(1, "", { diet: "vegan", halal: true, child: true })]));
  });

  it("whoever waits keeps their number, and goes to the seat that one of them gave them", () => {
    const base = set([], [waits(1, "Bob", { guestParty: "Reid" }), waits(2, "Ann")]);
    expect(merged(base, set([at(4, "Bob")], [waits(2, "Ann")]), set([], [waits(1, "Bob", { guestParty: "Reid", guestNeeds: { halal: true } }), waits(2, "Ann")])).set)
      .toEqual(set([at(4, "Bob", { halal: true })], [waits(2, "Ann")]));
    expect(merged(base, set([], [waits(1, "Bob", { guestParty: "Orr" }), waits(2, "Ann")]), base).set.waiting[0]?.guestParty).toBe("Orr");
    expect(merged(base, base, set([], [waits(1, "Bob", { guestParty: "Orr" }), waits(2, "Ann")])).set.waiting[0]?.guestParty).toBe("Orr");
  });

  it("whoever was taken off the list and written on it again is with the people whom either of the two has written down", () => {
    const list = (count: number, guestParty: string): PlanGuestSet => set([], [waits(count, "Isla", { guestParty })]);
    const party = (base: string, mine: string, theirs: string): unknown => merged(list(1, base), list(2, mine), list(1, theirs)).set.waiting.map(({ guestParty }) => guestParty);
    expect([party("Munro", "", "Munro"), party("", "", "Munro"), party("", "Reid", ""), party("", "Reid", "Munro")]).toEqual([[""], ["Munro"], ["Reid"], ["Reid"]]);
  });

  it("a chair that was regrouped to another table takes its guest along", () => {
    const now = set([at(1, "Isla", {}, OTHER)]);
    expect(merged(set([isla]), now, set([at(1, "Isla", { halal: true })])).set).toEqual(set([at(1, "Isla", { halal: true }, OTHER)]));
    expect(merged(set([isla]), set([at(1, "Isla", { halal: true })]), now).set).toEqual(set([at(1, "Isla", { halal: true }, OTHER)]));
  });

  it("two of one name are never taken for each other", () => {
    const base = set([at(1, "Rory"), at(2, "Rory")]), one = set([at(1, "Rory", { allergy: true, guestAllergens: "nuts" }), at(2, "Rory")]);
    expect(told(merged(base, one, set([at(3, "Rory"), at(4, "Rory")])).set)).toEqual(["Rory at 1 (nuts)", "Rory at 3", "Rory at 4"]);
  });

  it("nor where both of them were given other seats here while one was written on elsewhere: nobody can say which of the two that was", () => {
    const annas = set([at(1, "Anna"), at(2, "Anna")]), there = set([at(1, "Anna"), at(2, "Anna", { allergy: true, guestAllergens: "nuts" })]);
    expect(told(merged(annas, set([at(3, "Anna"), at(4, "Anna")]), there).set)).toEqual(["Anna at 2 (nuts)", "Anna at 3", "Anna at 4"]);
  });

  it("one who waits and was given two names is two who wait, each with a number of their own", () => {
    const { set: now } = merged(set([], [waits(1, "Flora")]), set([], [waits(1, "Flora Reid")]), set([], [waits(1, "Flora Munro")]));
    expect(now.waiting.map((guest) => [guest.guestName, guest.id])).toEqual([["Flora Munro", id(3, 1)], ["Flora Reid", id(9, 1)]]);
  });

  it("a device that has never had the platform's set keeps its own beside it", () => {
    expect(told(merged(set(), set([isla, rory]), set([isla, at(3, "Rory")])).set)).toEqual(["Isla at 1", "Rory at 2", "Rory at 3"]);
  });

  it("more than the platform keeps is told apart from what it takes", () => {
    const many = (count: number, from: number): readonly PlanWaitingGuest[] => Array.from({ length: count }, (_, index) => waits(from + index, `Guest ${String(from + index)}`));
    expect(isTooMany(merged(set(), set([], many(300, 1)), set([], many(300, 301))).set)).toBe(false);
    expect(isTooMany(merged(set(), set([], many(301, 1)), set([], many(300, 302))).set)).toBe(true);
  });
});

describe("one of Studio's two records of the guests is gone, and nobody took anybody out", () => {
  const CARDS = { cards: true, people: false }, LIST = { cards: false, people: true }, BOTH = { cards: true, people: true };
  const whole = (had: PlanGuestSet, missing: Parameters<typeof madeWhole>[1], here: PlanGuestSet) => madeWhole(had, missing, here, counted());
  const isla = at(1, "Isla", { child: true, allergy: true, guestAllergens: "nuts" }), rory = at(2, "Rory", { wheelchair: true, chairAway: true }), ewan = waits(1, "Ewan", { guestParty: "Reid", guestNeeds: { diet: "vegan" } });
  const ALL = set([isla, rory], [ewan]);
  /** The list goes by seats: without the cards it still says which of them are a child's, and without it they do not. */
  const mark = at(1, "", { child: true }), noList = [at(1, "Isla", { allergy: true, guestAllergens: "nuts" }), at(2, "Rory", { wheelchair: true })];

  it("whoever stood in it is there again as they were, whichever it was, or both", () => {
    for (const [missing, here] of [[CARDS, set([mark], [ewan])], [LIST, set(noList)], [BOTH, set()]] as const) {
      const { set: now, moved } = whole(ALL, missing, here);
      expect([sameGuests(now, ALL), moved]).toEqual([true, []]);
    }
  });

  it("nobody is brought back who is missing while both records are there", () => {
    const here = set([rory]);
    expect(madeWhole(ALL, { cards: false, people: false }, here, counted()).set).toBe(here);
  });

  it("whoever was written down again since is one guest, where they are now, with every need that is known of them", () => {
    expect(whole(ALL, CARDS, set([at(5, "Isla", { halal: true }), mark], [ewan])).set).toEqual(set([rory, at(5, "Isla", { child: true, allergy: true, guestAllergens: "nuts", halal: true })], [ewan]));
    expect(told(whole(ALL, LIST, set(noList, [waits(8, "Ewan")])).set)).toEqual(["Ewan waits", "Isla at 1 (nuts)", "Rory at 2"]);
    expect(whole(ALL, LIST, set(noList, [waits(8, "Ewan")])).set.waiting).toEqual([ewan]);
    // From the list, where he waited, to a seat.
    expect(sameGuests(whole(ALL, LIST, set([...noList, at(3, "Ewan")])).set, set([isla, rory, at(3, "Ewan", { diet: "vegan" })]))).toBe(true);
  });

  it("of two at one seat, the one who was there before keeps it if the cards are gone, and the one on the card if it is the list", () => {
    const gone = whole(ALL, CARDS, set([at(2, "Ann")], [ewan]));
    expect([told(gone.set), gone.moved]).toEqual([["Ann waits", "Ewan waits", "Isla at 1 (nuts)", "Rory at 2"], [{ seat: { tableId: TABLE, seatId: id(2, 2) }, waiting: id(9, 1) }]]);
    const list = whole(ALL, LIST, set([noList[0] as PlanGuestCard, at(2, "Ann")]));
    expect(told(list.set)).toEqual(["Ann at 2", "Ewan waits", "Isla at 1 (nuts)", "Rory waits"]);
  });

  it("a seat that the list says is no child's any more is none", () => {
    expect(whole(ALL, CARDS, set([], [ewan])).set.cards).toEqual([{ ...isla, guestNeeds: { ...isla.guestNeeds, child: false } }, rory]);
  });

  it("two lists of foods that do not fit on one card stay two guests: neither is cut short", () => {
    const long = (food: string): string => Array.from({ length: 9 }, (_, n) => `${food} ${String(n)}`).join(", ");
    const now = whole(set([at(1, "Isla", { allergy: true, guestAllergens: long("nut kind") })]), CARDS, set([at(4, "Isla", { allergy: true, guestAllergens: long("fish kind") })])).set;
    expect(now.cards.map(({ guestNeeds }) => guestNeeds.guestAllergens).sort()).toEqual([long("fish kind"), long("nut kind")]);
  });
});

describe("what the platform has taken away", () => {
  it("goes from what is kept here by its name, wherever it stands and however it was written since", () => {
    const had = set([at(1, "Isla Munro"), at(2, "Rory")]), has = set([at(2, "Rory")]);
    const kept = set([at(1, "Isla Munro", { halal: true }), at(2, "Rory"), at(5, "isla  munro")], [waits(1, "ISLA MUNRO"), waits(2, "Ann")]);
    expect(withoutRemoved(had, has, kept)).toEqual(set([at(2, "Rory")], [waits(2, "Ann")]));
  });

  it("is not whoever only has another seat now", () => {
    const kept = set([at(1, "Isla")]);
    expect(withoutRemoved(set([at(1, "Isla")]), set([at(7, "Isla")]), kept)).toBe(kept);
    expect(withoutRemoved(set([at(1, "Isla")]), set([], [waits(1, "Isla")]), kept)).toBe(kept);
  });

  it("is a card without a name by its seat", () => {
    expect(withoutRemoved(set([at(1, "", { diet: "vegan" }), at(2, "", { halal: true })]), set([at(2, "", { halal: true })]), set([at(1, "", { diet: "vegan" }), at(2, "", { halal: true }), at(3, "Ann")]))).toEqual(set([at(2, "", { halal: true }), at(3, "Ann")]));
  });

  it("reads a name as people write it", () => {
    expect(asOneName("  Łukasz   O’Brien ")).toBe(asOneName("łukasz o’brien"));
    expect(asOneName("Zoë")).toBe(asOneName("Zoë"));
  });
});

/** A small generator with a seed, so that a failing story can be played again. */
function dice(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/** What somebody does to a set of guests: types, moves, swaps, takes away, notes a need. Each food is one only, and carries whom it was written of. */
function changed(from: PlanGuestSet, roll: (below: number) => number, who: string, newId: () => string, foods: Map<string, string>): PlanGuestSet {
  let cards = [...from.cards], waiting = [...from.waiting];
  const free = (): number => { for (;;) { const seat = 1 + roll(9); if (!cards.some((card) => card.seatId === id(2, seat))) return seat; } };
  for (let acts = roll(4); acts > 0; acts -= 1) {
    const act = roll(7), index = cards.length === 0 ? -1 : roll(cards.length), card = cards[index], guest = waiting[0];
    if (act === 0 && cards.length < 8) cards.push(at(free(), ["Isla", "Rory", "Ann", "Bob", `${who} ${String(roll(99))}`][roll(5)] ?? "Ann"));
    else if (act === 1) waiting.push({ ...waits(0, `${who} waits ${String(roll(99))}`), id: newId() });
    else if (act === 2 && card !== undefined && cards.length < 8) cards = cards.map((one) => (one === card ? { ...one, seatId: id(2, free()) } : one));
    else if (act === 3 && card !== undefined) cards = cards.filter((one) => one !== card);
    else if (act === 4 && card !== undefined) {
      const food = `food ${String(foods.size)}`;
      foods.set(food, card.guestName);
      cards = cards.map((one) => (one === card ? { ...one, guestNeeds: needs({ allergy: true, guestAllergens: food }) } : one));
    } else if (act === 5 && card !== undefined) {
      cards = cards.filter((one) => one !== card);
      waiting.push({ id: newId(), guestName: card.guestName, guestNeeds: card.guestNeeds, guestParty: "", was: { tableId: card.tableId, seatId: card.seatId } });
    } else if (act === 6 && guest !== undefined && cards.length < 8) {
      waiting = waiting.slice(1);
      cards.push({ tableId: TABLE, seatId: id(2, free()), guestName: guest.guestName, guestNeeds: guest.guestNeeds });
    }
  }
  return set(cards, waiting);
}

describe("any two changes of any set", () => {
  it("give one that the platform takes, with everybody of both and nobody's allergy on another", () => {
    const wrong: string[] = [];
    for (let seed = 1; seed <= 4000; seed += 1) {
      const roll = dice(seed), newId = counted(), foods = new Map<string, string>();
      const base = changed(changed(set(), roll, "First", newId, foods), roll, "Second", newId, foods);
      const mine = changed(base, roll, "Mine", newId, foods), theirs = changed(base, roll, "Theirs", newId, foods);
      const { set: now, moved } = mergeGuests(base, mine, theirs, newId);
      const all = ({ cards, waiting }: PlanGuestSet): readonly (Pick<PlanGuestCard, "guestName" | "guestNeeds">)[] => [...cards, ...waiting];
      const say = (what: string): void => { wrong.push(`${String(seed)}: ${what}`); };
      if (!PlanGuestsSaveRequestSchema.safeParse({ saveId: "90000000-0000-4000-8000-000000000001", expectedRevision: 1, removals: 0, removal: false, noticeVersion: "1", ...now }).success) say("the platform would not take it");
      const names = (one: PlanGuestSet): ReadonlySet<string> => new Set(all(one).map(({ guestName }) => guestName));
      const [inBase, inMine, inTheirs, inNow] = [names(base), names(mine), names(theirs), names(now)];
      // Nobody goes whom neither took away.
      for (const name of new Set([...inMine, ...inTheirs])) if (!inNow.has(name) && (!inBase.has(name) || (inMine.has(name) && inTheirs.has(name)))) say(`${name} is lost`);
      for (const name of inNow) if (!inMine.has(name) && !inTheirs.has(name)) say(`${name} has come back`);
      for (const { guestName, guestNeeds } of all(now)) for (const food of guestNeeds.guestAllergens.split("; ")) if (food !== "" && foods.get(food) !== guestName) say(`${food} of ${String(foods.get(food))} stands at ${guestName}`);
      // What either has written of an allergy and nobody took away with its guest is somewhere.
      const written = all(now).map(({ guestNeeds }) => guestNeeds.guestAllergens).join("; ");
      for (const side of [mine, theirs]) for (const { guestNeeds } of all(side)) {
        const food = guestNeeds.guestAllergens;
        if (food !== "" && !all(base).some((guest) => guest.guestNeeds.guestAllergens === food) && !`; ${written};`.includes(` ${food};`)) say(`${food} is lost`);
      }
      for (const { waiting } of moved) if (!now.waiting.some((guest) => guest.id === waiting)) say("somebody is named who does not wait");
      if (!sameGuests(mergeGuests(base, mine, base, newId).set, mine)) say("mine alone is not mine");
      if (!sameGuests(mergeGuests(base, base, theirs, newId).set, theirs)) say("theirs alone is not theirs");
      if (!sameGuests(mergeGuests(base, now, now, newId).set, now)) say("the same on both sides changes");
      if (!sameGuests(mergeGuests(theirs, now, theirs, newId).set, now)) say("asked again over the saved one, it changes");
    }
    expect(wrong.slice(0, 12)).toEqual([]);
  });
});
