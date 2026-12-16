import { describe, expect, it } from "vitest";
import type { CalendarBookingEntry } from "@omnitwin/types";
import {
  formToUpdatePayload,
  initialDrawerForm,
  noteChosen,
  noteRefused,
  noteSaveWaits,
  noteTyped,
  sameFormValue,
  seenForSave,
  type NoteChoice,
  type NoteState,
} from "../drawer-form.js";

// ---------------------------------------------------------------------------
// The note when a colleague changed it too, through generated sequences of
// everything that can happen to it in one open drawer: the person writes a
// line or deletes one, presses Keep theirs, Keep mine or Keep both; a change
// is refused over a later one that brings nothing new for the note, or a
// newer note of a colleague's; Save is pressed. After every step, what the
// person can see is checked against a record kept apart from the rules under
// test (what they wrote and deleted, what colleagues wrote, what they last
// pressed and over which Theirs):
//
//  (a) every line the person wrote and did not delete is in the box or in
//      Mine, until a save of theirs lands;
//  (b) no colleague's line is in Mine unless the person kept it in a note of
//      their own (by writing in a box that held it);
//  (c) with both versions shown and nothing pressed, Save sends nothing;
//      whatever Save sends of the note is what the box shows, saying the
//      Theirs last shown was seen, and pressed over that Theirs;
//  (d) each of the three gives what it says: Keep theirs the Theirs shown;
//      Keep mine the person's own as it stood, with what they wrote since;
//      Keep both the Theirs shown with each line the person added to the
//      note they began from;
//  (e) while nothing, or Keep mine, is pressed, the box is Mine: it never
//      holds someone else's words while the person has chosen none.
//
// A failing sequence is printed whole: kept below with a name, it is replayed
// on every run.
// ---------------------------------------------------------------------------

type Edit = "add" | "replace" | "remove" | "theirs-is-mine";

type Step =
  | { readonly kind: "write" }
  | { readonly kind: "delete"; readonly at: number }
  | { readonly kind: "press"; readonly choice: NoteChoice }
  | { readonly kind: "refused" }
  | { readonly kind: "refused-newer"; readonly edit: Edit; readonly at: number }
  | { readonly kind: "save" };

const CHOICES: readonly NoteChoice[] = ["theirs", "mine", "both"];
const EDITS: readonly Edit[] = ["add", "replace", "remove", "theirs-is-mine"];
const CHOICE_WORDS: Readonly<Record<NoteChoice, string>> = { theirs: "Keep theirs", mine: "Keep mine", both: "Keep both" };
const COLLEAGUE = "theirs ";

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("Nothing to pick");
  return item;
}

/** A note's lines as a person reads them. */
function lines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

function note(items: readonly string[]): string {
  return items.join("\n");
}

function sameLines(left: readonly string[], right: readonly string[]): boolean {
  return [...left].sort().join("\n") === [...right].sort().join("\n");
}

/** The booking as the drawer shows it, its note as it now stands. */
function booking(notes: string): CalendarBookingEntry {
  return {
    entryType: "booking", id: "00000000-0000-4000-8000-0000000000c1", spaceId: "00000000-0000-4000-8000-0000000000a1",
    kind: "hold", status: "active", state: "hold", title: "Guild dinner", eventType: "dinner",
    startsAt: "2026-11-14T18:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z", rank: 1, jointFlag: false,
    decisionAt: "2026-10-01T11:00:00.000Z", ownerUserId: "00000000-0000-4000-8000-0000000000b1", nextAction: "Send the menus.",
    nextActionDueAt: "2026-09-30T09:00:00.000Z", eventId: "00000000-0000-4000-8000-0000000000e1", seriesId: null,
    notes: notes === "" ? null : notes,
  };
}

function said(step: Step): string {
  switch (step.kind) {
    case "write": return "writes a line";
    case "delete": return `deletes line ${String(step.at)}`;
    case "press": return CHOICE_WORDS[step.choice];
    case "refused": return "refused, nothing new for the note";
    case "refused-newer": return `refused, a newer note (${step.edit} ${String(step.at)})`;
    case "save": return "Save";
  }
}

interface Played {
  readonly problem: string | null;
  readonly trace: readonly string[];
  readonly shown: boolean;
  readonly pressedWhileShown: number;
  readonly newerWhileShown: number;
  readonly sentWhileShown: number;
}

/** One open drawer through `steps`, its note opened as `opened`. */
function play(opened: string, steps: readonly Step[]): Played {
  let state: NoteState = { box: opened, versions: null, choice: null };
  // The record kept apart from the rules under test.
  let stored = opened;
  let lastShown = opened;
  let began = opened;
  let own: string[] = [];
  let since: string[] = [];
  let chosenOver: string | null = null;
  const written = new Set<string>();
  const adopted = new Set<string>();
  let wrote = 0;
  let theirs = 0;
  const trace: string[] = [];
  let shown = false;
  let pressedWhileShown = 0;
  let newerWhileShown = 0;
  let sentWhileShown = 0;

  const boxIsOwn = (current: NoteState): boolean => current.versions === null || current.choice === null || current.choice === "mine";
  /** Writing in a box of their own, the person keeps every line in it. */
  const adopt = (box: string): void => {
    for (const line of lines(box)) if (line.startsWith(COLLEAGUE)) adopted.add(line);
  };
  /** A line a colleague writes. */
  const colleagueLine = (): string => {
    theirs += 1;
    return `${COLLEAGUE}${String(theirs)}`;
  };
  const result = (problem: string | null): Played => ({ problem, trace, shown, pressedWhileShown, newerWhileShown, sentWhileShown });

  /** (a), (b) and (e), after every step. */
  function standing(): string | null {
    const versions = state.versions;
    if (versions === null) {
      if (state.choice !== null) return `${CHOICE_WORDS[state.choice]} stands pressed with no two versions shown`;
      for (const line of written) if (!lines(state.box).includes(line)) return `(a) "${line}" is in neither the box nor Mine`;
      return null;
    }
    for (const line of written) {
      if (!lines(state.box).includes(line) && !lines(versions.mine).includes(line)) return `(a) "${line}" is in neither the box nor Mine`;
    }
    for (const line of lines(versions.mine)) {
      if (line.startsWith(COLLEAGUE) && !adopted.has(line)) return `(b) a colleague's "${line}" is in Mine`;
    }
    if ((state.choice === null || state.choice === "mine") && !sameFormValue(state.box, versions.mine)) {
      return `(e) with ${state.choice === null ? "nothing" : "Keep mine"} pressed the box holds ${JSON.stringify(state.box)}, Mine is ${JSON.stringify(versions.mine)}`;
    }
    return null;
  }

  for (const [index, step] of steps.entries()) {
    let problem: string | null = null;
    let landed = false;
    switch (step.kind) {
      case "write": {
        wrote += 1;
        const line = `mine ${String(wrote)}`;
        const box = note([...lines(state.box), line]);
        written.add(line);
        if (state.versions === null) adopt(box);
        else if (boxIsOwn(state)) own.push(line);
        else since.push(line);
        state = noteTyped(state, box);
        break;
      }
      case "delete": {
        const present = lines(state.box);
        const line = present[step.at % Math.max(present.length, 1)];
        if (line === undefined) break;
        const box = note(present.filter((kept) => kept !== line));
        written.delete(line);
        if (state.versions === null) adopt(box);
        else if (boxIsOwn(state)) own = own.filter((kept) => kept !== line);
        else since = since.filter((kept) => kept !== line);
        state = noteTyped(state, box);
        break;
      }
      case "press": {
        const versions = state.versions;
        // No two versions shown: there is nothing to press.
        if (versions === null) break;
        pressedWhileShown += 1;
        own = [...own, ...since];
        since = [];
        const theirsLines = lines(versions.theirs);
        const expected = step.choice === "theirs" ? theirsLines : step.choice === "mine" ? own
          : [...theirsLines, ...own.filter((line) => !theirsLines.includes(line) && !lines(began).includes(line))];
        state = noteChosen(state, step.choice);
        chosenOver = versions.theirs;
        if (!sameLines(lines(state.box), expected)) {
          problem = `(d) ${CHOICE_WORDS[step.choice]} put ${JSON.stringify(state.box)} in the box, not ${JSON.stringify(note(expected))}`;
        }
        break;
      }
      case "refused":
      case "refused-newer": {
        const was = stored;
        const present = lines(was);
        let now = was;
        if (step.kind === "refused-newer") {
          const at = step.at % Math.max(present.length, 1);
          if (step.edit === "theirs-is-mine") now = note(state.versions === null ? lines(state.box) : [...own, ...since]);
          else if (step.edit === "add" || present.length === 0) now = note([...present, colleagueLine()]);
          else if (step.edit === "replace") now = note(present.map((line, n) => (n === at ? colleagueLine() : line)));
          else now = note(present.filter((_, n) => n !== at));
          if (state.versions !== null && !sameFormValue(now, was)) newerWhileShown += 1;
        }
        const before = state;
        state = noteRefused(before, was, now);
        if (before.versions === null) {
          if (state.versions !== null) {
            own = lines(before.box);
            since = [];
            began = was;
            chosenOver = null;
          }
        } else {
          own = [...own, ...since];
          since = [];
        }
        if (state.versions === null) {
          own = [];
          since = [];
          chosenOver = null;
        }
        // A line the booking itself now holds is no longer only in this drawer.
        for (const line of lines(now)) written.delete(line);
        stored = now;
        lastShown = now;
        break;
      }
      case "save": {
        const waits = noteSaveWaits(state);
        const versions = state.versions;
        if (waits !== (versions !== null && state.choice === null)) {
          problem = `(c) Save ${waits ? "waited" : "went ahead"} with ${versions === null ? "no two versions shown" : `${state.choice ?? "nothing"} pressed`}`;
          break;
        }
        if (waits) break;
        landed = true;
        const entry = booking(stored);
        const form = { ...initialDrawerForm({ kind: "edit", booking: entry }), notes: state.box };
        const sent = formToUpdatePayload(form, entry);
        if (!sent.ok) {
          problem = `(c) the form refused the note: ${JSON.stringify(sent.fieldErrors)}`;
          break;
        }
        const change = sent.payload;
        if (change.notes === undefined) break;
        if (versions !== null) sentWhileShown += 1;
        const seen = seenForSave(change, entry);
        if ((change.notes ?? "") !== state.box.trim()) {
          problem = `(c) Save sent ${JSON.stringify(change.notes)} while the box shows ${JSON.stringify(state.box)}`;
        } else if ((seen.notes ?? "") !== lastShown) {
          problem = `(c) the save says it saw ${JSON.stringify(seen.notes)}; ${JSON.stringify(lastShown)} was shown`;
        } else if (versions !== null && (chosenOver === null || !sameFormValue(chosenOver, versions.theirs))) {
          problem = `(c) the save goes over Theirs ${JSON.stringify(versions.theirs)} with ${state.choice ?? "nothing"} pressed over ${JSON.stringify(chosenOver)}`;
        }
        break;
      }
    }
    if (state.versions !== null) shown = true;
    trace.push(`${String(index + 1)}. ${said(step)}: box ${JSON.stringify(state.box)}, ${state.versions === null ? "one note"
      : `Theirs ${JSON.stringify(state.versions.theirs)}, Mine ${JSON.stringify(state.versions.mine)}, ${state.choice ?? "nothing"} pressed`}`);
    problem ??= standing();
    if (problem !== null) return result(`step ${String(index + 1)} (${said(step)}): ${problem}`);
    // A save of theirs has landed: the drawer closes.
    if (landed) break;
  }
  return result(null);
}

function generated(random: () => number): { readonly opened: string; readonly steps: readonly Step[] } {
  const opened = note(Array.from({ length: Math.floor(random() * 4) }, (_, n) => `as opened ${String(n + 1)}`));
  const length = 4 + Math.floor(random() * 32);
  const steps: Step[] = [];
  for (let n = 0; n < length; n += 1) {
    const roll = random();
    const at = Math.floor(random() * 8);
    steps.push(
      roll < 0.24 ? { kind: "write" }
        : roll < 0.34 ? { kind: "delete", at }
          : roll < 0.58 ? { kind: "press", choice: pick(random, CHOICES) }
            : roll < 0.70 ? { kind: "refused" }
              : roll < 0.94 ? { kind: "refused-newer", edit: pick(random, EDITS), at }
                : { kind: "save" },
    );
  }
  return { opened, steps };
}

/** Sequences that found a fault, kept by name. */
const KEPT: readonly { readonly name: string; readonly opened: string; readonly steps: readonly Step[] }[] = [
  {
    name: "Keep theirs, then a refusal that brings nothing new: the person's own stays Mine",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "add", at: 0 }, { kind: "press", choice: "theirs" }, { kind: "refused" },
      { kind: "press", choice: "mine" }],
  },
  {
    name: "a note changed twice by colleagues, then Keep both: merged from the note the person's own began as",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "replace", at: 0 }, { kind: "refused-newer", edit: "add", at: 0 },
      { kind: "press", choice: "both" }],
  },
  {
    name: "Keep both, then a refusal that brings nothing new: Mine is never the two put together",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "add", at: 0 }, { kind: "press", choice: "both" }, { kind: "refused" },
      { kind: "press", choice: "mine" }],
  },
  {
    name: "Keep theirs, then a refusal that brings a newer note: asked again, with the person's own in the box",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "add", at: 0 }, { kind: "press", choice: "theirs" },
      { kind: "refused-newer", edit: "add", at: 0 }, { kind: "write" }, { kind: "press", choice: "mine" }],
  },
  {
    name: "a choice over one Theirs is never taken as a choice over a newer one",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "add", at: 0 }, { kind: "press", choice: "both" }, { kind: "refused" },
      { kind: "refused-newer", edit: "replace", at: 1 }, { kind: "save" }],
  },
];

describe("the note through generated sequences in one open drawer", () => {
  for (const kept of KEPT) {
    it(`holds every promise: ${kept.name}`, () => {
      const played = play(kept.opened, kept.steps);
      expect(played.problem === null ? "held" : `${played.problem}\n${played.trace.join("\n")}`).toBe("held");
      expect(played.shown).toBe(true);
    });
  }

  it("holds every promise over thousands of generated sequences", () => {
    const random = seeded(20261216);
    const sessions = 4000;
    let shown = 0;
    let pressed = 0;
    let newer = 0;
    let sent = 0;
    let found: string | null = null;
    for (let index = 0; index < sessions && found === null; index += 1) {
      const { opened, steps } = generated(random);
      const played = play(opened, steps);
      if (played.problem !== null) {
        found = [`sequence ${String(index)}, the note opened as ${JSON.stringify(opened)}: ${played.problem}`, ...played.trace,
          `to keep it: { opened: ${JSON.stringify(opened)}, steps: ${JSON.stringify(steps)} }`].join("\n");
      }
      if (played.shown) shown += 1;
      pressed += played.pressedWhileShown;
      newer += played.newerWhileShown;
      sent += played.sentWhileShown;
    }
    expect(found ?? "held").toBe("held");
    // The sequences reached the two versions often, and pressed, met newer
    // notes and saved with them shown.
    expect(shown).toBeGreaterThan(sessions / 4);
    expect(pressed).toBeGreaterThan(sessions / 2);
    expect(newer).toBeGreaterThan(sessions / 4);
    expect(sent).toBeGreaterThan(sessions / 50);
  });
});
