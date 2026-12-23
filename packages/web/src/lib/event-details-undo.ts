import { SETUP_PHASES, normalizeProtectedPremises, type DoorSchedule, type EventInstructions } from "@omnitwin/types";
import { AS_FIRST_ADDED, SECTION_TITLES, readsTheSame, type SectionKey } from "./event-details-saved-values.js";

// ---------------------------------------------------------------------------
// Taking something off the Event details sheet, and putting it back.
//
// A contact, a door, a time or a whole section went in one press, with every
// word in it, and the only way back was to close the sheet and lose the rest of
// what was typed. Each removal is kept, on this sheet only and only until it is
// saved or closed, and can be put back exactly as it was, where it was.
//
// The removals of a section are put back last first: a list only grows at its
// foot, so the place each one was taken from is then still its place. That is
// why every row is kept, an untouched one too: one left out would move the
// places of those taken off before it.
// ---------------------------------------------------------------------------

/** The sections that go as a whole. */
export type RemovableSection = "dayOfContact" | "accessibility" | "dietary" | "doorSchedule" | "protectedPremises";

/** What is taken off. Doors, times and deadlines by where they stand. */
export type Removed =
  | { readonly kind: "section"; readonly section: RemovableSection }
  | { readonly kind: "deadline"; readonly index: number }
  | { readonly kind: "door"; readonly index: number }
  | { readonly kind: "doorTime"; readonly door: number; readonly index: number };

export interface Removal {
  readonly section: SectionKey;
  /** What went, as the sheet says it: "Door removed: Side door." */
  readonly words: string;
  readonly what: Removed;
  /** The draft with it back where it was; null where there is no place for it: something new stands there, or the list is full. */
  readonly putBack: (draft: EventInstructions) => EventInstructions | null;
}

export interface AfterRemoval {
  readonly draft: EventInstructions;
  /** Null for a section with nothing in it: its Add button, which takes its place, brings back the same. */
  readonly removal: Removal | null;
}

/** As the API takes them: a door's times, a schedule's doors. A layout has one deadline for each phase at most. */
export const MOST_DOORS = 12;
export const MOST_DOOR_TIMES = 10;
export const MOST_DEADLINES = SETUP_PHASES.length;

function without<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, at) => at !== index);
}

function withBack<T>(list: readonly T[], index: number, item: T): T[] {
  return [...list.slice(0, index), item, ...list.slice(index)];
}

/** Whether a section holds nothing: it isn't there, or stands as it was first added. */
function isBare(draft: EventInstructions, section: RemovableSection): boolean {
  const held = draft[section];
  if (held === null || held === undefined) return true;
  return section === "protectedPremises" ? normalizeProtectedPremises(draft.protectedPremises) === undefined : readsTheSame(held, AS_FIRST_ADDED[section]);
}

/** The schedule with one door changed. */
function withDoor(schedule: DoorSchedule, index: number, times: (events: DoorSchedule["entries"][number]["events"]) => DoorSchedule["entries"][number]["events"]): DoorSchedule {
  return { ...schedule, entries: schedule.entries.map((door, at) => (at === index ? { ...door, events: times(door.events) } : door)) };
}

/** The draft with something taken off it, and how to put it back; null where there is nothing there. */
export function takeOff(draft: EventInstructions, what: Removed): AfterRemoval | null {
  switch (what.kind) {
    case "section": {
      const { section } = what;
      const held = draft[section];
      if (held === null || held === undefined) return null;
      return {
        draft: { ...draft, [section]: section === "protectedPremises" ? undefined : null },
        removal: isBare(draft, section) ? null : {
          section, what, words: `${SECTION_TITLES[section]} removed.`,
          putBack: (now) => (isBare(now, section) ? { ...now, [section]: held } : null),
        },
      };
    }
    case "deadline": {
      const held = draft.phaseDeadlines[what.index];
      if (held === undefined) return null;
      return {
        draft: { ...draft, phaseDeadlines: without(draft.phaseDeadlines, what.index) },
        removal: {
          section: "phaseDeadlines", what, words: "Deadline removed.",
          putBack: (now) => (now.phaseDeadlines.length >= MOST_DEADLINES ? null : { ...now, phaseDeadlines: withBack(now.phaseDeadlines, what.index, held) }),
        },
      };
    }
    case "door": {
      const schedule = draft.doorSchedule;
      const held = schedule?.entries[what.index];
      if (schedule === null || held === undefined) return null;
      const label = held.label.trim();
      return {
        draft: { ...draft, doorSchedule: { ...schedule, entries: without(schedule.entries, what.index) } },
        removal: {
          section: "doorSchedule", what, words: label === "" ? "Door removed." : `Door removed: ${label}.`,
          putBack: (now) => {
            // Its last door gone, the schedule may have been taken off too: with nothing in it, that kept nothing to put back.
            const stands = now.doorSchedule ?? { entries: [] };
            return stands.entries.length >= MOST_DOORS ? null : { ...now, doorSchedule: { ...stands, entries: withBack(stands.entries, what.index, held) } };
          },
        },
      };
    }
    case "doorTime": {
      const schedule = draft.doorSchedule;
      const door = schedule?.entries[what.door];
      const held = door?.events[what.index];
      if (schedule === null || door === undefined || held === undefined) return null;
      const label = door.label.trim();
      return {
        draft: { ...draft, doorSchedule: withDoor(schedule, what.door, (events) => without(events, what.index)) },
        removal: {
          section: "doorSchedule", what, words: label === "" ? "Door time removed." : `Time removed from ${label}.`,
          putBack: (now) => {
            const stands = now.doorSchedule?.entries[what.door];
            return now.doorSchedule === null || stands === undefined || stands.events.length >= MOST_DOOR_TIMES
              ? null
              : { ...now, doorSchedule: withDoor(now.doorSchedule, what.door, (events) => withBack(events, what.index, held)) };
          },
        },
      };
    }
  }
}

/** The removal a section offers to put back: its last, and only while there is a place for it. */
export function lastRemoved(removals: readonly Removal[], section: SectionKey, draft: EventInstructions): Removal | null {
  const last = removals.filter((one) => one.section === section).at(-1);
  return last === undefined || last.putBack(draft) === null ? null : last;
}

/** The section a removable thing is in, or is. */
export function sectionOf(what: Removed): SectionKey {
  switch (what.kind) {
    case "section": return what.section;
    case "deadline": return "phaseDeadlines";
    case "door":
    case "doorTime": return "doorSchedule";
  }
}

/** Whether `what` is this whole, or a part of it: a time is part of its door, and a door of the door schedule. */
export function isPartOf(what: Removed, whole: Removed): boolean {
  if (whole.kind === "section") return sectionOf(what) === whole.section;
  return removalMark(what) === removalMark(whole) || removalMark(what).startsWith(`${removalMark(whole)}-`);
}

/** Where a removable thing stands on the page, as it is marked there: the keyboard goes to it once it is put back. */
export function removalMark(what: Removed): string {
  switch (what.kind) {
    case "section": return what.section;
    case "deadline": return `deadline-${String(what.index)}`;
    case "door": return `door-${String(what.index)}`;
    case "doorTime": return `door-${String(what.door)}-time-${String(what.index)}`;
  }
}
