import type { PlanAct, PlanAround } from "@omnitwin/types/plan-around";
import { describe, expect, it } from "vitest";
import { actsForgotten, holdsReload, isChosen, NO_ACTS, onActs, type ActAsk, type ActsEffect, type ActsEvent, type ActsState, type Place } from "../../core/protocol/acts.js";
import type { Heard } from "../../core/protocol/answers.js";
import { diaryOf } from "../../core/protocol/diary-words.js";
import type { DiaryAct } from "../../ports/studio-surface.js";

// A press that chooses this plan for a part of an event's day, by itself (contract 6.8).

const EVENT = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d01", PLAN = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02", OTHER = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d03";
const DINNER = { eventId: EVENT, actId: "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d11" }, DANCE = { eventId: EVENT, actId: "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d12" };
const HERE: Place = { online: true, isBehind: false, stands: 7, canBeSaved: true };
const UNSAVED: Place = { ...HERE, stands: null };
const answer = (status: number, json: unknown = {}): Heard => ({ kind: "response", status, isJson: true, json });
const refused = (status: number, code: string): Heard => answer(status, { error: "No.", code });
const LOST: Heard = { kind: "none", why: "timeout" }, WELL = answer(201);

type Step = readonly [event: ActsEvent | ((state: ActsState) => ActsEvent), at?: Place];
const pressed = (act = DINNER): ActsEvent => ({ type: "pressed", act });
const answered = (heard: Heard) => (state: ActsState): ActsEvent => ({ type: "answered", request: state.requests, answer: heard });
const act = (more: Partial<PlanAct> = {}): PlanAct => ({ id: DINNER.actId, name: "Dinner", startsAt: "2027-01-14T19:00:00.000Z", roomName: "Grand Hall", isThisRoom: true, layout: null, ...more });
const goesBy = (more: Partial<NonNullable<PlanAct["layout"]>> = {}): NonNullable<PlanAct["layout"]> => ({ planId: PLAN, name: "Reid dinner", isThisPlan: true, opensHere: true, chosenAt: "2027-01-10T09:02:00.000Z", revision: 7, isShown: true, hasChanged: false, ...more });
const around = (...acts: readonly PlanAct[]): PlanAround => ({ revision: 7, further: 0, events: [{ id: EVENT, name: "Reid wedding", isCalledOff: false, timeZone: "Europe/London", booked: [], layouts: [], acts: [...acts], mayChoose: true }], stock: null });
const read = (...acts: readonly PlanAct[]): ActsEvent => ({ type: "read", known: around(...acts) });

/** What happens, one after another, each with how the page stands to the platform then, and all that was wanted on the way. */
function after(...steps: readonly Step[]): { readonly state: ActsState; readonly effects: readonly ActsEffect[]; readonly asks: readonly ActAsk[]; readonly waits: readonly number[]; readonly others: readonly string[] } {
  let state = NO_ACTS;
  const effects: ActsEffect[] = [];
  for (const [next, at = HERE] of steps) {
    const told = onActs(state, typeof next === "function" ? next(state) : next, at);
    state = told.state;
    effects.push(...told.effects);
  }
  return {
    state, effects, asks: effects.flatMap((effect) => (effect.type === "ask" ? [effect.ask] : [])), waits: effects.flatMap((effect) => (effect.type === "wait" ? [effect.afterMs] : [])),
    others: effects.flatMap(({ type }) => (type === "ask" || type === "wait" ? [] : [type])),
  };
}
const WAITED: ActsEvent = { type: "waited" }, SAVED: ActsEvent = { type: "saved" };

describe("a press that chooses this plan for a part of the day", () => {
  it("asks for the version on the page, and leaves it to the diary to say what became of it", () => {
    const { state, asks, others } = after([pressed()], [answered(WELL)]);
    expect(asks).toEqual([{ request: 1, act: DINNER, revision: 7, fresh: false }]);
    expect([others, state.pressed, state.chosen, state.troubles]).toEqual([["read-the-diary"], [], [DINNER.actId], {}]);
    // Until the diary was read it is still being chosen, for all that the page can say.
    expect([isChosen(state, DINNER.actId), holdsReload(state, "newer")]).toEqual([true, false]);
    const told = after([pressed()], [answered(answer(200))], [read(act({ layout: goesBy() }))]);
    expect([told.state.chosen, told.state.troubles, isChosen(told.state, DINNER.actId)]).toEqual([[], {}, false]);
  });

  it("a save that lands while it waits to ask again hurries nothing", () => {
    expect(after([pressed()], [answered(LOST)], [SAVED]).asks.length).toBe(1);
  });

  it("a second press of the same is none, and one of another part waits its turn", () => {
    const { state, asks } = after([pressed()], [pressed()], [pressed(DANCE)]);
    expect([asks.length, state.pressed]).toEqual([1, [DINNER, DANCE]]);
    const both = after([pressed()], [pressed(DANCE)], [answered(WELL)], [answered(WELL)]);
    expect(both.asks.map(({ request, act: one, revision }) => [request, one.actId, revision])).toEqual([[1, DINNER.actId, 7], [2, DANCE.actId, 7]]);
    expect([both.state.pressed, both.state.chosen, both.others]).toEqual([[], [DINNER.actId, DANCE.actId], ["read-the-diary", "read-the-diary"]]);
    // Pressed again while the diary is being read: it is chosen already.
    expect(after([pressed()], [answered(WELL)], [pressed()]).asks.length).toBe(1);
  });

  it("the last change is saved first, and it is that version that is chosen", () => {
    const { state, asks, waits } = after([pressed(), UNSAVED]);
    expect([asks, waits, state.waitsFor]).toEqual([[], [10_000], "the-save"]);
    expect(after([pressed(), UNSAVED], [SAVED, { ...HERE, stands: 8 }]).asks.map(({ revision }) => revision)).toEqual([8]);
    // One that never comes is waited for ten seconds, and nothing was chosen.
    const never = after([pressed(), UNSAVED], [pressed(DANCE), UNSAVED], [WAITED, UNSAVED]);
    expect([never.asks, never.state.pressed, never.state.troubles]).toEqual([[], [], { [DINNER.actId]: "unsaved", [DANCE.actId]: "unsaved" }]);
    // A save that has nothing to do with a press asks for nothing.
    expect(after([SAVED]).effects).toEqual([]);
  });

  it("is told at once where nothing can come of it", () => {
    for (const [at, why] of [[{ ...HERE, online: false }, "offline"], [{ ...HERE, isBehind: true }, "changed"], [{ ...UNSAVED, canBeSaved: false }, "unsaved"]] as const) {
      const { state, effects } = after([pressed(), at]);
      expect([effects, state.pressed, state.troubles], why).toEqual([[], [], { [DINNER.actId]: why }]);
      // Pressed again, what was said of the last one is over.
      expect(after([pressed(), at], [pressed()]).state.troubles, why).toEqual({});
    }
  });

  it("no answer is asked for three times, and then nobody claims to know: the diary is read", () => {
    const { state, asks, waits, others } = after([pressed()], [answered(LOST)], [WAITED], [answered(LOST)], [WAITED], [answered(LOST)]);
    expect([asks.length, waits, others, state.troubles, state.pressed]).toEqual([3, [1_000, 3_000], ["read-the-diary"], { [DINNER.actId]: "no-answer" }, []]);
    // It had arrived after all.
    expect(onActs(state, read(act({ layout: goesBy() })), HERE).state.troubles).toEqual({});
    expect(onActs(state, read(act()), HERE).state.troubles).toEqual({ [DINNER.actId]: "no-answer" });
    // The next has three of its own.
    expect(after([pressed()], [pressed(DANCE)], [answered(LOST)], [WAITED], [answered(LOST)], [WAITED], [answered(LOST)], [answered(LOST)], [WAITED]).asks.map(({ act: one }) => one.actId)).toEqual([DINNER.actId, DINNER.actId, DINNER.actId, DANCE.actId, DANCE.actId]);
    for (const nothing of [answer(500), answer(502), refused(503, "SIGN_IN_UNAVAILABLE"), { kind: "response", status: 201, isJson: false, json: null } as const, { kind: "no-token", signedOut: false } as const]) {
      expect(after([pressed()], [answered(nothing)]).waits, JSON.stringify(nothing)).toEqual([1_000]);
    }
  });

  it("another version stands there by now: the page finds out how the plan stands, and asks again only for one that they see", () => {
    const moved = answered(refused(409, "CONFIGURATION_CHANGED_DURING_FREEZE"));
    const { state, others, waits } = after([pressed()], [moved]);
    expect([others, waits, state.troubles, holdsReload(state, "removed")]).toEqual([["check-plan"], [1_000], {}, true]);
    // It was their own, saved a moment ago.
    expect(after([pressed()], [moved], [WAITED, { ...HERE, stands: 8 }]).asks.map(({ revision }) => revision)).toEqual([7, 8]);
    // It was somebody else's, and the page has not opened it.
    const theirs = after([pressed()], [moved], [WAITED, { ...HERE, isBehind: true }]);
    expect([theirs.asks.length, theirs.state.troubles]).toEqual([1, { [DINNER.actId]: "changed" }]);
    // The page stays as it is until they have read that. Words that were taken out of the plan do not wait for it.
    expect((["newer", "removed", "notes", "held"] as const).map((reload) => holdsReload(theirs.state, reload))).toEqual([true, false, false, false]);
    expect(holdsReload(after([pressed(), { ...HERE, online: false }]).state, "newer")).toBe(false);
    expect(after([pressed()], [moved], [WAITED], [moved], [WAITED], [moved]).state.troubles).toEqual({ [DINNER.actId]: "changed" });
  });

  it("a sign-in that is not taken is shown once more with a new token, and is over then", () => {
    for (const no of [refused(401, "UNAUTHORIZED"), { kind: "no-token", signedOut: true } as const]) {
      const { state, asks, others } = after([pressed()], [pressed(DANCE)], [answered(no)], [answered(no)]);
      expect([asks.map(({ fresh }) => fresh), others, state.troubles]).toEqual([[false, true], ["check-plan"], { [DINNER.actId]: "signed-out", [DANCE.actId]: "signed-out" }]);
    }
    // The new token counts for no try, and is kept to while no answer comes.
    expect(after([pressed()], [answered(refused(401, "UNAUTHORIZED"))], [answered(LOST)], [WAITED], [answered(LOST)], [WAITED], [answered(LOST)]).waits).toEqual([1_000, 3_000]);
  });

  it("a refusal is told once, and what stood there may have changed too", () => {
    for (const [status, code, why, others] of [
      [403, "FORBIDDEN", "not-theirs", ["read-the-diary"]], [404, "NOT_FOUND", "not-there", ["check-plan", "read-the-diary"]], [409, "CONFIGURATION_SPACE_MISMATCH", "refused", ["read-the-diary"]],
      [400, "VALIDATION_ERROR", "refused", []], [429, "RATE_LIMITED", "busy", []],
    ] as const) {
      const told = after([pressed()], [answered(refused(status, code))]);
      expect([told.state.troubles, told.state.pressed, told.state.chosen, told.waits, [...told.others].sort()], code).toEqual([{ [DINNER.actId]: why }, [], [], [], [...others].sort()]);
    }
    // The next one is not kept waiting by it, but for a platform that has been asked too often.
    expect(after([pressed()], [pressed(DANCE)], [answered(refused(403, "FORBIDDEN"))]).asks.length).toBe(2);
    expect(after([pressed()], [pressed(DANCE)], [answered(refused(429, "RATE_LIMITED"))]).state.troubles).toEqual({ [DINNER.actId]: "busy", [DANCE.actId]: "busy" });
  });

  it("chosen, and the diary could not be read since: that is said, until it can be", () => {
    const { state } = after([pressed()], [answered(WELL)], [{ type: "unread" }]);
    expect([state.chosen, state.troubles]).toEqual([[], { [DINNER.actId]: "unread" }]);
    expect(onActs(state, { type: "unread" }, HERE).state).toEqual(state);
    // Whatever it says then stands: a colleague may have chosen another since.
    for (const layout of [null, goesBy(), goesBy({ isThisPlan: false, planId: OTHER, revision: null })]) expect(onActs(state, read(act({ layout })), HERE).state.troubles).toEqual({});
    // A diary that cannot be read says nothing of a press that is still on its way.
    expect(after([pressed()], [{ type: "unread" }]).state.pressed).toEqual([DINNER]);
  });

  it("what was said of a press is over once it came to what it was made for, and not by an act that goes by the version before", () => {
    const seen = (at: Place, known: Partial<PlanAround>, ...steps: readonly Step[]): ActsState["troubles"] => onActs(after(...steps).state, { type: "read", known: { ...around(act({ layout: goesBy() })), ...known } }, at).state.troubles;
    const unsaved = [[pressed(), UNSAVED], [WAITED, UNSAVED]] as const, offline = [[pressed(), { ...HERE, online: false }]] as const;
    // It goes by version seven, and what they pressed for is not saved yet, or was saved as version eight since.
    for (const at of [UNSAVED, { ...HERE, stands: 8 }]) expect([seen(at, {}, ...unsaved), seen(at, {}, ...offline)]).toEqual([{ [DINNER.actId]: "unsaved" }, { [DINNER.actId]: "offline" }]);
    expect([seen(HERE, {}, ...offline), seen({ ...HERE, stands: 8 }, { revision: 8 }, ...unsaved)]).toEqual([{}, {}]);
    // What nobody had an answer to was saved, and there it stands, whatever they have changed since.
    const lostAll = [[pressed()], [answered(LOST)], [WAITED], [answered(LOST)], [WAITED], [answered(LOST)]] as const;
    expect(seen(UNSAVED, {}, ...lostAll)).toEqual({});
  });

  it("an answer to an older asking says nothing, nor one that comes once they are gone", () => {
    const { state } = after([pressed()], [answered(LOST)], [WAITED]);
    expect(onActs(state, { type: "answered", request: 1, answer: WELL }, HERE)).toEqual({ state, effects: [] });
    const gone = actsForgotten(state);
    expect([onActs(gone, { type: "answered", request: state.requests, answer: WELL }, HERE).state, onActs(gone, WAITED, HERE).effects]).toEqual([gone, []]);
    expect(onActs(gone, pressed(), HERE).state.ask?.request).toBe(3);
  });

  it("a part of the day that is gone takes along what was said of it", () => {
    const { state } = after([pressed(), { ...HERE, online: false }], [pressed(DANCE), { ...HERE, online: false }]);
    expect(onActs(state, read(act()), HERE).state.troubles).toEqual({ [DINNER.actId]: "offline" });
  });
});

describe("what is said of a part of the day", () => {
  const says = (of: PlanAct, state: ActsState = NO_ACTS, more: Partial<PlanAround["events"][number]> = {}, date = "2027-01-14", isAsRead = true): DiaryAct | undefined => {
    const [event] = around(of).events, brief = { title: "", date, guests: "", exclusive: false, schedule: [] };
    if (event === undefined) throw new Error("no event");
    return diaryOf({ ...around(), events: [{ ...event, ...more }] }, brief, {}, null, { acts: state, isAsRead, wallNow: Date.parse("2027-01-10T15:00:00.000Z"), addressOf: (planId, opensHere, actId) => `${opensHere ? "here" : "there"} ${planId} ${actId ?? "-"}` }).events[0]?.day?.acts[0];
  };
  const BASE = { id: DINNER.actId, name: "Dinner", when: "19:00, Grand Hall", layout: null, see: null, use: null, working: null, problem: null };

  it("what it goes by, and what can be done about it", () => {
    expect(says(act())).toEqual({ ...BASE, stands: "No layout yet.", use: "Use this plan" });
    expect(says(act({ layout: goesBy() }))).toEqual({ ...BASE, stands: "Goes by this plan as it is now." });
    expect(says(act({ layout: goesBy({ hasChanged: true, revision: 3 }) }))).toEqual({ ...BASE, stands: "Goes by this plan as it was today at 09:02.", see: "See that version", use: "Use it as it is now" });
    // Nobody wrote down which version it was.
    expect(says(act({ layout: goesBy({ hasChanged: true, revision: null, chosenAt: "2026-12-02T09:02:00.000Z" }) }))).toEqual({ ...BASE, stands: "Goes by this plan as it was on 2 December 2026 at 09:02.", use: "Use it as it is now" });
    const another = goesBy({ planId: OTHER, name: "Dinner, long tables", isThisPlan: false, revision: null });
    expect(says(act({ layout: another }))).toEqual({ ...BASE, stands: "Goes by another layout, as it was today at 09:02:", layout: { name: "Dinner, long tables", address: `here ${OTHER} ${DINNER.actId}`, detail: null }, use: "Use this plan instead" });
    expect(says(act({ layout: { ...another, isShown: false } }))?.layout).toEqual({ name: "Dinner, long tables", address: `here ${OTHER} -`, detail: "Opens as it is now" });
  });

  it("this plan as it is now, only while the room here is the one that the diary was read beside", () => {
    const wasIt = { ...BASE, stands: "Goes by this plan as it was today at 09:02.", see: "See that version", use: "Use it as it is now" };
    expect(says(act({ layout: goesBy() }), NO_ACTS, {}, undefined, false)).toEqual(wasIt);
    expect(says(act({ layout: goesBy({ revision: null }) }), NO_ACTS, { mayChoose: false }, undefined, false)).toEqual({ ...wasIt, see: null, use: null });
    // What another layout is, or that there is none, does not hang on the room here.
    expect([says(act(), NO_ACTS, {}, undefined, false)?.stands, says(act({ layout: goesBy({ planId: OTHER, isThisPlan: false }) }), NO_ACTS, {}, undefined, false)?.stands]).toEqual(["No layout yet.", "Goes by another layout, as it was today at 09:02:"]);
  });

  it("when it was chosen, by the venue's clock, as every other time beside it", () => {
    const there = { timeZone: "Asia/Tokyo" };
    // There it is Monday by now.
    expect(says(act({ layout: goesBy({ hasChanged: true }) }), NO_ACTS, there)?.stands).toBe("Goes by this plan as it was on Sunday at 18:02, by the venue’s clock.");
    expect(says(act({ layout: goesBy({ isThisPlan: false, chosenAt: "2026-12-31T20:00:00.000Z" }) }), NO_ACTS, there)?.stands).toBe("Goes by another layout, as it was on 1 January at 05:00, by the venue’s clock:");
  });

  it("nothing can be pressed for another room, nor by somebody who may not choose", () => {
    const elsewhere = { isThisRoom: false, roomName: "Saloon" };
    expect(says(act(elsewhere))).toEqual({ ...BASE, when: "19:00, Saloon", stands: "No layout yet." });
    expect(says(act({ ...elsewhere, layout: goesBy({ planId: OTHER, name: "Drinks", isThisPlan: false, opensHere: false, revision: null }) }))).toEqual({ ...BASE, when: "19:00, Saloon", stands: "Goes by another layout, as it was today at 09:02:", layout: { name: "Drinks", address: `there ${OTHER} ${DINNER.actId}`, detail: null } });
    expect([says(act(), NO_ACTS, { mayChoose: false })?.use, says(act({ layout: goesBy({ hasChanged: true, revision: 3 }) }), NO_ACTS, { mayChoose: false })]).toEqual([null, { ...BASE, stands: "Goes by this plan as it was today at 09:02.", see: "See that version" }]);
  });

  it("while it is being chosen it says so in the button's place, and what became of it once it is over", () => {
    expect(says(act(), after([pressed()]).state)).toEqual({ ...BASE, stands: "No layout yet.", working: "Choosing this plan…" });
    expect(says(act(), after([pressed()], [answered(WELL)]).state)?.working).toBe("Choosing this plan…");
    expect(says(act(), after([pressed(), { ...HERE, online: false }]).state)).toEqual({ ...BASE, stands: "No layout yet.", use: "Use this plan", problem: "You’re offline, so nothing was chosen. Try again when you’re back online." });
  });

  it("when it begins, by the venue's clock and by the plan's own day", () => {
    const when = (startsAt: string | null, date?: string): string | undefined => says(act({ startsAt }), NO_ACTS, {}, date)?.when;
    expect([when(null), when("2027-01-15T00:30:00.000Z"), when("2027-01-15T19:00:00.000Z"), when("2027-01-14T19:00:00.000Z", ""), when("2027-07-14T18:00:00.000Z", "2027-07-14")])
      .toEqual(["Grand Hall", "00:30 the next day, Grand Hall", "Friday 15 January 2027, 19:00, Grand Hall", "Thursday 14 January 2027, 19:00, Grand Hall", "19:00, Grand Hall"]);
  });

  it("nothing at all of an event that is called off, of one with no such part, or to whoever is told nothing of them", () => {
    const [event] = around(act()).events;
    if (event === undefined) throw new Error("no event");
    const day = (more: Partial<typeof event>): unknown => diaryOf({ ...around(), events: [{ ...event, ...more }] }, null, {}, null, { acts: NO_ACTS, isAsRead: true, wallNow: 0, addressOf: (id) => id }).events[0]?.day;
    expect([day({ isCalledOff: true }), day({ acts: [] }), day({ acts: null })]).toEqual([null, null, null]);
    expect(day({})).toMatchObject({ title: "Through the day", acts: [{ name: "Dinner" }] });
  });
});
