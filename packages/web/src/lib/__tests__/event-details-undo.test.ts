import { describe, expect, it } from "vitest";
import { emptyAccessibilityRequirements, emptyDietarySummary, emptyDoorSchedule, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { NEW_DEADLINE, NEW_DOOR, NEW_DOOR_EVENT } from "../event-details-draft.js";
import { MOST_DEADLINES, MOST_DOORS, MOST_DOOR_TIMES, lastRemoved, removalMark, takeOff, type Removal, type Removed } from "../event-details-undo.js";

const at = (hour: number): string => `2027-03-06T${String(hour).padStart(2, "0")}:00:00.000Z`;

/** A sheet with something in every section. */
const FILLED: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "Fire exits stay clear.",
  dayOfContact: { name: "Moira Kerr", role: "Planner", phone: "0141 496 0000", email: "" },
  phaseDeadlines: [
    { phase: "structure", deadline: at(8), reason: "Stage first" },
    { phase: "furniture", deadline: at(10), reason: "" },
    { phase: "dress", deadline: at(14), reason: "Florist at three" },
  ],
  accessibility: { ...emptyAccessibilityRequirements(), wheelchairSpaces: 2 },
  dietary: { ...emptyDietarySummary(), vegan: 4, otherAllergies: "One guest: shellfish, severe." },
  doorSchedule: { entries: [
    { label: "Front door", events: [{ at: at(9), kind: "open", note: "Caterers" }, { at: at(18), kind: "lock", note: "" }] },
    { label: "Side door", events: [{ at: at(10), kind: "open", note: "" }] },
    { label: "", events: [{ at: at(11), kind: "open", note: "Band" }] },
  ] },
  protectedPremises: { responsiblePerson: "The Trades House" },
};

/** Takes something off and gives back both halves, which must be there. */
function off(draft: EventInstructions, what: Removed): { readonly draft: EventInstructions; readonly removal: Removal } {
  const after = takeOff(draft, what);
  if (after === null || after.removal === null) throw new Error(`nothing to put back: ${removalMark(what)}`);
  return { draft: after.draft, removal: after.removal };
}

const EVERY: readonly Removed[] = [
  { kind: "section", section: "dayOfContact" }, { kind: "section", section: "accessibility" }, { kind: "section", section: "dietary" },
  { kind: "section", section: "doorSchedule" }, { kind: "section", section: "protectedPremises" },
  { kind: "deadline", index: 0 }, { kind: "deadline", index: 1 }, { kind: "deadline", index: 2 },
  { kind: "door", index: 0 }, { kind: "door", index: 1 }, { kind: "door", index: 2 },
  { kind: "doorTime", door: 0, index: 0 }, { kind: "doorTime", door: 0, index: 1 }, { kind: "doorTime", door: 1, index: 0 },
];

describe("something taken off the event details", () => {
  it.each(EVERY.map((what) => [removalMark(what), what] as const))("%s goes, and comes back exactly as it was", (_mark, what) => {
    const { draft, removal } = off(FILLED, what);
    expect(draft).not.toEqual(FILLED);
    expect(removal.putBack(draft)).toEqual(FILLED);
    // Nothing else on the sheet moved with it.
    const others = Object.keys(FILLED).filter((key) => key !== removal.section) as (keyof EventInstructions)[];
    for (const key of others) expect(draft[key]).toBe(FILLED[key]);
  });

  it("keeps what is typed elsewhere meanwhile", () => {
    const { draft, removal } = off(FILLED, { kind: "door", index: 1 });
    const typed: EventInstructions = { ...draft, accessNotes: "Goods lift from two.", dayOfContact: null };
    expect(removal.putBack(typed)).toEqual({ ...FILLED, accessNotes: "Goods lift from two.", dayOfContact: null });
  });

  it("says what went, by the door's own name where it has one", () => {
    const words = (what: Removed): string => off(FILLED, what).removal.words;
    expect(words({ kind: "section", section: "dayOfContact" })).toBe("Day-of contact removed.");
    expect(words({ kind: "deadline", index: 1 })).toBe("Deadline removed.");
    expect(words({ kind: "door", index: 1 })).toBe("Door removed: Side door.");
    expect(words({ kind: "door", index: 2 })).toBe("Door removed.");
    expect(words({ kind: "doorTime", door: 0, index: 1 })).toBe("Time removed from Front door.");
    expect(words({ kind: "doorTime", door: 2, index: 0 })).toBe("Door time removed.");
  });

  it("puts several of one section back, last first, each where it stood", () => {
    const removals: Removal[] = [];
    let draft = FILLED;
    const seen = [draft];
    for (const what of [{ kind: "doorTime", door: 1, index: 0 }, { kind: "door", index: 0 }, { kind: "door", index: 1 }, { kind: "section", section: "doorSchedule" }] as const) {
      const step = off(draft, what);
      removals.push(step.removal);
      draft = step.draft;
      seen.push(draft);
    }
    for (let left = removals.length; left > 0; left -= 1) {
      const last = lastRemoved(removals.slice(0, left), "doorSchedule", draft);
      expect(last).toBe(removals[left - 1]);
      draft = last?.putBack(draft) ?? draft;
      expect(draft).toEqual(seen[left - 1]);
    }
    expect(draft).toEqual(FILLED);
  });

  it("offers each section its own", () => {
    const contact = off(FILLED, { kind: "section", section: "dayOfContact" });
    const door = off(contact.draft, { kind: "door", index: 0 });
    const removals = [contact.removal, door.removal];
    expect(lastRemoved(removals, "dayOfContact", door.draft)).toBe(contact.removal);
    expect(lastRemoved(removals, "doorSchedule", door.draft)).toBe(door.removal);
    expect(lastRemoved(removals, "dietary", door.draft)).toBeNull();
  });

  it("never puts a section back over a new one somebody has begun", () => {
    const { draft, removal } = off(FILLED, { kind: "section", section: "dayOfContact" });
    const justAdded: EventInstructions = { ...draft, dayOfContact: { name: "", role: "", phone: "", email: "" } };
    expect(removal.putBack(justAdded)).toEqual(FILLED);
    const begun: EventInstructions = { ...draft, dayOfContact: { name: "", role: "", phone: "07", email: "" } };
    expect(removal.putBack(begun)).toBeNull();
    expect(lastRemoved([removal], "dayOfContact", begun)).toBeNull();
  });

  it("has no place for one more than a layout can hold", () => {
    const door = off(FILLED, { kind: "door", index: 0 });
    const doors = (count: number): EventInstructions => ({ ...door.draft, doorSchedule: { entries: Array.from({ length: count }, (_, i) => ({ label: `Door ${String(i)}`, events: [] })) } });
    expect(door.removal.putBack(doors(MOST_DOORS - 1))?.doorSchedule?.entries).toHaveLength(MOST_DOORS);
    expect(door.removal.putBack(doors(MOST_DOORS))).toBeNull();

    const time = off(FILLED, { kind: "doorTime", door: 0, index: 0 });
    const times = (count: number): EventInstructions => ({ ...time.draft, doorSchedule: { entries: [{ label: "Front door", events: Array.from({ length: count }, () => ({ at: at(9), kind: "open" as const, note: "" })) }] } });
    expect(time.removal.putBack(times(MOST_DOOR_TIMES - 1))?.doorSchedule?.entries[0]?.events).toHaveLength(MOST_DOOR_TIMES);
    expect(time.removal.putBack(times(MOST_DOOR_TIMES))).toBeNull();

    const deadline = off(FILLED, { kind: "deadline", index: 0 });
    const deadlines = (count: number): EventInstructions => ({ ...deadline.draft, phaseDeadlines: Array.from({ length: count }, () => ({ phase: "furniture" as const, deadline: at(9), reason: "" })) });
    expect(deadline.removal.putBack(deadlines(MOST_DEADLINES - 1))?.phaseDeadlines).toHaveLength(MOST_DEADLINES);
    expect(deadline.removal.putBack(deadlines(MOST_DEADLINES))).toBeNull();
  });

  it("keeps nothing of a section with nothing in it: its Add button brings back the same", () => {
    const bare: EventInstructions = {
      ...emptyEventInstructions(),
      dayOfContact: { name: "", role: "", phone: "", email: "" }, accessibility: emptyAccessibilityRequirements(), dietary: emptyDietarySummary(),
      doorSchedule: emptyDoorSchedule(), protectedPremises: { dutyLead: { name: " " } },
    };
    for (const section of ["dayOfContact", "accessibility", "dietary", "doorSchedule", "protectedPremises"] as const) {
      const after = takeOff(bare, { kind: "section", section });
      expect(after?.draft[section] ?? null, section).toBeNull();
      expect(after, section).toHaveProperty("removal", null);
    }
    // A schedule with a door in it is somebody's, whatever the door has on it.
    expect(takeOff({ ...bare, doorSchedule: { entries: [NEW_DOOR] } }, { kind: "section", section: "doorSchedule" })?.removal).not.toBeNull();
  });

  it("keeps an untouched row too, so that the rows taken off before it go back in their order", () => {
    const named = { label: "Side door", events: [] };
    const other = { label: "Stage door", events: [] };
    const start: EventInstructions = { ...emptyEventInstructions(), doorSchedule: { entries: [NEW_DOOR, named, other] }, phaseDeadlines: [NEW_DEADLINE, NEW_DEADLINE] };
    const first = off(start, { kind: "door", index: 1 });
    const second = off(first.draft, { kind: "door", index: 0 });
    const back = first.removal.putBack(second.removal.putBack(second.draft) ?? second.draft);
    expect(back).toEqual(start);
    // The same object, by which a door nobody has touched is known.
    expect(back?.doorSchedule?.entries[0]).toBe(NEW_DOOR);
    expect(off(start, { kind: "deadline", index: 1 }).removal.words).toBe("Deadline removed.");
    expect(off({ ...start, doorSchedule: { entries: [{ label: "Side door", events: [NEW_DOOR_EVENT] }] } }, { kind: "doorTime", door: 0, index: 0 }).removal.words).toBe("Time removed from Side door.");
  });

  it("puts a door back after the emptied schedule was taken off as well", () => {
    const start: EventInstructions = { ...emptyEventInstructions(), doorSchedule: { entries: [{ label: "Side door", events: [{ at: at(9), kind: "open", note: "" }] }] } };
    const door = off(start, { kind: "door", index: 0 });
    const gone = takeOff(door.draft, { kind: "section", section: "doorSchedule" });
    expect(gone).toEqual({ draft: { ...start, doorSchedule: null }, removal: null });
    expect(lastRemoved([door.removal], "doorSchedule", gone?.draft ?? start)).toBe(door.removal);
    expect(door.removal.putBack(gone?.draft ?? start)).toEqual(start);
  });

  it("takes off nothing where there is nothing", () => {
    const empty = emptyEventInstructions();
    for (const what of EVERY) expect(takeOff(empty, what), removalMark(what)).toBeNull();
  });

  it("marks each place once", () => {
    expect(new Set(EVERY.map(removalMark)).size).toBe(EVERY.length);
  });
});
