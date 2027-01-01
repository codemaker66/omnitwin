import { describe, expect, it } from "vitest";
import { beginsHere, begunHereAt, forgetsHere, isSeenHere, madeOf, otherThan, setsRight, takesAlong, withWork, worksHere } from "../../core/protocol/begun.js";
import { NOBODY } from "../../core/records/scope.js";
import type { BegunPlan } from "../../core/records/types.js";

// ---------------------------------------------------------------------------
// The browser's list of the plans that were begun in it (contract 3.11), without
// a page around it: which of them has work in it, and which was worked on last.
// ---------------------------------------------------------------------------

const at = (hour: number, minute = 0): string => `2026-12-24T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
const plan = (planId: string, begun: number, workedAt: string | null = null): BegunPlan => ({ planId, at: at(begun), workedAt });

/** A browser with these lists. `unsent`: this device alone has work of theirs in it, as "anna a". */
function browser(lists: Readonly<Record<string, readonly BegunPlan[]>>, ...unsent: readonly string[]) {
  const kept = new Map(Object.entries(lists)), held = new Set(unsent);
  let writes = 0;
  return {
    known: (ref: string) => ({ planId: ref, code: null, venueId: "the hall" }),
    look: () => ({ mark: "", bridge: { kind: "none" }, copy: null, writtenAt: null, names: [], keptOn: "device" }) as const,
    restOf: ({ person, layout }: { readonly person: string; readonly layout: string }) => (held.has(`${person} ${layout}`) ? "a digest" : null),
    begun: (person: string) => kept.get(person) ?? [],
    begunAre: (person: string, plans: readonly BegunPlan[]) => {
      writes += 1;
      kept.set(person, plans);
      return true;
    },
    of: (person: string) => (kept.get(person) ?? []).map(({ planId, workedAt }) => [planId, workedAt] as const),
    get writes() { return writes; },
  };
}

describe("the plans that were begun in this browser", () => {
  it("those with work in them, the one worked on last first: the list knows of it, or this device does", () => {
    const here = browser({ anna: [plan("empty", 12), plan("unsent", 9), plan("early", 8, at(10)), plan("late", 7, at(11))] }, "anna unsent");
    expect(withWork(here, "anna").map(({ planId }) => planId)).toEqual(["late", "early", "unsent"]);
  });

  it("one that is there already stays as it is, and where it is", () => {
    const here = browser({ anna: [plan("second", 9), plan("first", 8, at(8, 30))] });
    expect([beginsHere(here, "anna", plan("first", 12)), here.of("anna"), here.writes]).toEqual([true, [["second", null], ["first", at(8, 30)]], 0]);
    expect([beginsHere(here, "anna", plan("third", 12)), here.of("anna").map(([id]) => id)]).toEqual([true, ["third", "second", "first"]]);
    forgetsHere(here, "anna", "second");
    forgetsHere(here, "anna", "somebody else's");
    expect([here.of("anna").map(([id]) => id), here.writes]).toEqual([["third", "first"], 2]);
  });

  it("of more than twenty the empty ones go first, the one begun first before the others, and then the one worked on longest ago", () => {
    const empty = (count: number): readonly BegunPlan[] => Array.from({ length: count }, (_, one) => plan(`empty ${String(count - one)}`, 10));
    const here = browser({ anna: [...empty(18), plan("unsent", 9), plan("worked on", 8, at(9))] }, "anna unsent"), ids = (): readonly string[] => here.of("anna").map(([id]) => id);
    beginsHere(here, "anna", plan("new", 12));
    beginsHere(here, "anna", plan("newer", 12));
    expect([ids().length, ids().slice(0, 3), ids().slice(-3)]).toEqual([20, ["newer", "new", "empty 18"], ["empty 3", "unsent", "worked on"]]);
    const full = browser({ anna: Array.from({ length: 20 }, (_, one) => plan(`plan ${String(one)}`, 9, at(10, (one + 7) % 20))) });
    beginsHere(full, "anna", plan("new", 12));
    expect([full.of("anna").length, full.of("anna").some(([id]) => id === "plan 13"), full.of("anna").some(([id]) => id === "plan 19")]).toEqual([20, false, true]);
  });

  it("one of nobody's that goes into an account is theirs, with when it was worked on, and nobody's no longer", () => {
    const here = browser({ [NOBODY]: [plan("other", 9), plan("this", 8, at(10))], anna: [plan("hers", 7)] });
    takesAlong(here, "anna", "this");
    takesAlong(here, "anna", "one that was never begun here");
    expect([here.of("anna"), here.of(NOBODY)]).toEqual([[["this", at(10)], ["hers", null]], [["other", null]]]);
  });

  it("one that is kept as a new plan has everything in it from the start, and stands in the place of one that is out of reach", () => {
    const here = browser({ [NOBODY]: [plan("gone", 8, at(9))], anna: [plan("gone", 8, at(9)), plan("hers", 7, at(8))] });
    madeOf(here, { person: "anna", insteadOf: "gone" }, "kept", at(12));
    expect([here.of("anna"), here.of(NOBODY), withWork(here, "anna")[0]?.planId]).toEqual([[["kept", at(12)], ["hers", at(8)]], [], "kept"]);
    madeOf(here, { person: "anna", insteadOf: null }, "one more", at(13));
    expect(here.of("anna").map(([id]) => id)).toEqual(["one more", "kept", "hers"]);
  });

  it("what nobody has in it here stays to come back to, where somebody signed in has kept theirs of it as a new plan", () => {
    const lists = { [NOBODY]: [plan("gone", 8, at(9))], anna: [plan("gone", 8, at(9))] };
    const both = browser(lists, `${NOBODY} gone`), own = browser(lists, `${NOBODY} gone`);
    madeOf(both, { person: "anna", insteadOf: "gone" }, "kept", at(12));
    madeOf(own, { person: NOBODY, insteadOf: "gone" }, "kept", at(12));
    expect([both.of("anna"), both.of(NOBODY), own.of(NOBODY)]).toEqual([[["kept", at(12)]], [["gone", at(9)]], [["kept", at(12)]]]);
  });

  it("something is changed in one of nobody's by somebody signed in: it is theirs as well from then on, begun when it was begun", () => {
    const here = browser({ [NOBODY]: [plan("this", 8)] });
    worksHere(here, "anna", { planId: "this", begunAt: null }, at(12));
    expect([here.of("anna"), here.of(NOBODY), begunHereAt(here, "anna", "this")]).toEqual([[["this", at(12)]], [["this", at(12)]], at(8)]);
  });

  it("something is changed in one that another tab has let go since: it is on the list again. One that was not begun here is not", () => {
    const here = browser({ anna: [] });
    worksHere(here, "anna", { planId: "let go", begunAt: at(8) }, at(12));
    worksHere(here, "anna", { planId: "somebody's link", begunAt: null }, at(12));
    expect([here.of("anna"), begunHereAt(here, "anna", "let go")]).toEqual([[["let go", at(12)]], at(8)]);
  });

  it("work is timed by the minute, and the device is not written to for less", () => {
    const here = browser({ anna: [plan("this", 8, at(12))] });
    worksHere(here, "anna", { planId: "this", begunAt: null }, "2026-12-24T12:00:59.000Z");
    expect([here.of("anna"), here.writes]).toEqual([[["this", at(12)]], 0]);
    worksHere(here, "anna", { planId: "this", begunAt: null }, at(12, 1));
    expect([here.of("anna"), here.writes]).toEqual([[["this", at(12, 1)]], 1]);
  });

  it("a clock that was ahead is believed no longer than it stood so", () => {
    const here = browser({ anna: [plan("ahead", 20, at(21)), plan("daily", 7, at(9)), plan("empty", 6)] });
    setsRight(here, "anna", at(12));
    expect([here.of("anna"), begunHereAt(here, "anna", "ahead"), here.writes]).toEqual([[["ahead", at(12)], ["daily", at(9)], ["empty", null]], at(12), 1]);
    setsRight(here, "anna", at(12));
    worksHere(here, "anna", { planId: "daily", begunAt: null }, at(13));
    expect([withWork(here, "anna")[0]?.planId, here.writes]).toEqual(["daily", 2]);
    // Somebody works in it at a page that has been open since.
    const open = browser({ anna: [plan("ahead", 7, at(21))] });
    worksHere(open, "anna", { planId: "ahead", begunAt: null }, at(12));
    expect(open.of("anna")).toEqual([["ahead", at(12)]]);
  });

  it("work that was done elsewhere counts from when it was begun here, and one that is emptied again has none", () => {
    const here = browser({ anna: [plan("this", 8), plan("that", 7, at(9))] });
    isSeenHere(here, "anna", "this", true);
    isSeenHere(here, "anna", "that", true);
    expect(here.of("anna")).toEqual([["this", at(8)], ["that", at(9)]]);
    isSeenHere(here, "anna", "that", false);
    expect([here.of("anna"), withWork(here, "anna").map(({ planId }) => planId)]).toEqual([[["this", at(8)], ["that", null]], ["this"]]);
  });

  it("one that is empty for whoever is signed in keeps what nobody has in it here", () => {
    const here = browser({ [NOBODY]: [plan("this", 8, at(9))], anna: [plan("this", 8, at(9))] }, `${NOBODY} this`);
    isSeenHere(here, "anna", "this", false);
    expect([here.of(NOBODY), here.of("anna")]).toEqual([[["this", at(9)]], [["this", null]]]);
  });

  it("the page of each names the next of theirs, and the one they come back to what was done with nobody signed in, for as long as the platform keeps it, or nothing of theirs is newer", () => {
    const own = [plan("one", 7, at(10)), plan("two", 6, at(9)), plan("empty", 11)], later = "2026-12-27T08:00:00.000Z";
    const next = (lists: Readonly<Record<string, readonly BegunPlan[]>>, from: string, now = later) => otherThan(browser(lists), "anna", from, now);
    expect([next({ anna: own }, "one")?.planId, next({ anna: own }, "two")?.planId, next({ anna: own }, "empty")?.planId, next({ anna: [plan("one", 7, at(10))] }, "one")]).toEqual(["two", "one", "one", null]);
    const [older, newer] = [plan("nobody's", 5, at(8)), plan("nobody's", 5, at(11))];
    const nobodys = { planId: "nobody's", at: at(5), isNobodys: true }, two = { planId: "two", at: at(6), isNobodys: false };
    for (const from of ["one", "empty"]) expect(next({ anna: own, [NOBODY]: [newer] }, from), from).toEqual(nobodys);
    // And from there to the others of theirs, so that each of them is come to.
    expect([next({ anna: own, [NOBODY]: [newer] }, "nobody's"), next({ anna: own, [NOBODY]: [newer] }, "two")]).toEqual([two, { planId: "one", at: at(7), isNobodys: false }]);
    // They have worked in one of their own since: it is not behind them for that.
    expect([next({ anna: own, [NOBODY]: [older] }, "one", later), next({ anna: own, [NOBODY]: [older] }, "one", "2026-12-27T08:00:00.001Z")]).toEqual([nobodys, two]);
    // The platform keeps it no longer, and nothing leads on from what only this device has: each of their own comes before it.
    const days = "2026-12-29T08:00:00.000Z";
    expect(["one", "two", "nobody's", "empty"].map((from) => next({ anna: own, [NOBODY]: [newer] }, from, days)?.planId)).toEqual(["two", "nobody's", "one", "one"]);
    expect(next({ anna: own.slice(0, 1), [NOBODY]: [newer] }, "one", days)).toEqual(nobodys);
    expect(next({ anna: own.slice(2), [NOBODY]: [newer] }, "empty", days)).toEqual(nobodys);
    // It is theirs by now.
    expect(next({ anna: [...own, newer], [NOBODY]: [newer] }, "nobody's")).toEqual({ planId: "one", at: at(7), isNobodys: false });
    expect(otherThan(browser({ [NOBODY]: [newer, plan("another", 4, at(7))] }), NOBODY, "another", later)).toEqual({ planId: "nobody's", at: at(5), isNobodys: false });
  });
});
