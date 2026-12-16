import { describe, expect, it } from "vitest";
import type { CalendarBookingEntry } from "@omnitwin/types";
import {
  formToUpdatePayload,
  initialDrawerForm,
  noteChosen,
  noteRefused,
  noteSaveWaits,
  noteTyped,
  seenForSave,
  type NoteChoice,
  type NoteState,
} from "../drawer-form.js";

// ---------------------------------------------------------------------------
// The note when a colleague changed it too, through generated sequences of
// everything that can happen to it in one open drawer: the person writes a
// new line or one that is already somewhere (in the note they began from, in
// Theirs, in Mine, or one they deleted), as it was or with other spaces or
// another case; deletes a line; presses Keep theirs, Keep mine or Keep both;
// a change is refused over a later one that brings nothing new for the note,
// or a colleague's newer note (a line added, replaced or removed, spaces
// changed, an older version put back, or the person's own words saved); a
// step is pressed (Confirm, Extend, the step to provisional or an ending);
// Save is pressed.
//
// A record kept apart from the rules under test follows the booking's stored
// note, what the person pressed and over which Theirs, their own version,
// what they wrote and deleted, and what the box should hold. From the code it
// takes only what the drawer shows: whether the two versions are on screen,
// and the box's text. After every step:
//
//  (a) every line the person wrote and did not delete is in the box or in
//      Mine, until a save or a step of theirs lands and the drawer closes (a
//      line that reads as one of the booking's own when written is the
//      booking's);
//  (b) no colleague's line is in Mine unless the person wrote it, or kept it
//      in a note of their own before the two versions were shown;
//  (c) Save, and every step, waits exactly while both versions are shown
//      and nothing is pressed; whatever Save sends of the note is what the
//      box shows, saying it saw the booking's stored note, pressed over that
//      note;
//  (d) each of the three gives what it says: Keep theirs the booking's stored
//      note; Keep mine the person's own as it stood, with what they wrote
//      since; Keep both the stored note with each line the person added to
//      the note they began from;
//  (e) the choice that stands pressed is the person's last press over the
//      Theirs now shown (none after a newer one), and while it is none or
//      Keep mine the box is Mine;
//  (f) the Theirs shown is the booking's stored note;
//  (g) no save leaves out a line the booking's note gained, nor puts back a
//      line it dropped, unless the person has been shown the note since, in
//      the box or as Theirs;
//  (h) the box and Mine hold what the person made of them: the two versions
//      appear exactly when the person changed the note and the booking's
//      newer note differs from both; a refusal changes the box only to take
//      the booking's newer note into a note left as shown, or to put the
//      person's own back when asked again; and the two versions go away only
//      when the person's own reads as the booking's.
//
// Not checked: two versions that stay although the person's own has the
// booking's lines in another order, or with other spaces around a line. That
// asks for one press more and loses nothing.
//
// A failing sequence is printed whole: kept below with a name, it is replayed
// on every run.
// ---------------------------------------------------------------------------

type Source = "began" | "theirs" | "mine" | "deleted";
type Variant = "as-is" | "spaces-around" | "spaces-inside" | "case";
type Edit = "add" | "replace" | "remove" | "respace" | "restore" | "theirs-is-mine";

type Step =
  | { readonly kind: "write" }
  | { readonly kind: "write-again"; readonly from: Source; readonly at: number; readonly variant: Variant }
  | { readonly kind: "delete"; readonly at: number }
  | { readonly kind: "press"; readonly choice: NoteChoice }
  | { readonly kind: "refused" }
  | { readonly kind: "refused-newer"; readonly edit: Edit; readonly at: number }
  | { readonly kind: "step" }
  | { readonly kind: "save" };

const CHOICES: readonly NoteChoice[] = ["theirs", "mine", "both"];
const SOURCES: readonly Source[] = ["began", "theirs", "mine", "deleted"];
const VARIANTS: readonly Variant[] = ["as-is", "as-is", "spaces-around", "spaces-inside", "case"];
const EDITS: readonly Edit[] = ["add", "add", "replace", "replace", "remove", "respace", "restore", "theirs-is-mine"];
const CHOICE_WORDS: Readonly<Record<NoteChoice, string>> = { theirs: "Keep theirs", mine: "Keep mine", both: "Keep both" };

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

/** A note's lines as a person reads them: without the spaces around each. */
function lines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/** A note's lines as written, spaces and all. */
function writtenLines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim() !== "");
}

function note(items: readonly string[]): string {
  return items.join("\n");
}

/** Two notes that read the same: the same words, without the spaces around them. */
function sameText(left: string, right: string): boolean {
  return left.trim() === right.trim();
}

/** The same lines, each as often, in any order. */
function sameLines(left: readonly string[], right: readonly string[]): boolean {
  return [...left].sort().join("\n") === [...right].sort().join("\n");
}

function withoutOne(items: readonly string[], line: string): string[] {
  const at = items.indexOf(line);
  return at === -1 ? [...items] : items.filter((_, n) => n !== at);
}

function variantOf(line: string, variant: Variant): string {
  switch (variant) {
    case "as-is": return line;
    case "spaces-around": return `  ${line} `;
    case "spaces-inside": return line.replace(" ", "  ");
    case "case": return line === line.toUpperCase() ? line.toLowerCase() : line.toUpperCase();
  }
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
    case "write": return "writes a new line";
    case "write-again": return `writes again a line from ${step.from} (${String(step.at)}, ${step.variant})`;
    case "delete": return `deletes line ${String(step.at)}`;
    case "press": return CHOICE_WORDS[step.choice];
    case "refused": return "refused, nothing new for the note";
    case "refused-newer": return `refused, a newer note (${step.edit} ${String(step.at)})`;
    case "step": return "a step (Confirm, Extend, provisional or an ending)";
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
  readonly writtenBackWhileShown: number;
  readonly stepsHeld: number;
}

/** One open drawer through `steps`, its note opened as `opened`. */
function play(opened: string, steps: readonly Step[]): Played {
  let state: NoteState = { box: opened, versions: null, choice: null };
  // The record, kept apart from the rules under test.
  let stored = opened;
  const history: string[] = [opened];
  let began = opened;
  let own: string[] = [];
  let since: string[] = [];
  let choice: NoteChoice | null = null;
  let chosenOver: string | null = null;
  let expected = lines(opened);
  let unseen = new Set<string>();
  let dropped = new Set<string>();
  const written = new Set<string>();
  const adopted = new Set<string>();
  const colleagues = new Set<string>();
  const deleted: string[] = [];
  let wrote = 0;
  let theirs = 0;
  const trace: string[] = [];
  let shown = false;
  let pressedWhileShown = 0;
  let newerWhileShown = 0;
  let sentWhileShown = 0;
  let writtenBackWhileShown = 0;
  let stepsHeld = 0;

  /** The box holds the person's own while nothing, or Keep mine, is pressed. */
  const boxIsOwn = (): boolean => state.versions === null || choice === null || choice === "mine";
  /** Writing in the booking's note as their own, the person keeps every line in it. */
  const adopt = (box: string): void => {
    for (const line of lines(box)) if (colleagues.has(line)) adopted.add(line);
  };
  const colleagueLine = (): string => {
    theirs += 1;
    const line = `theirs ${String(theirs)}`;
    colleagues.add(line);
    return line;
  };
  /** A colleague's line with its spaces changed: around it, and once inside. */
  const respaced = (line: string): string => {
    const raw = `  ${line.replace(" ", "  ")} `;
    colleagues.add(raw.trim());
    return raw;
  };
  const result = (problem: string | null): Played => ({
    problem, trace, shown, pressedWhileShown, newerWhileShown, sentWhileShown, writtenBackWhileShown, stepsHeld,
  });

  /** The person writes `raw` as a new last line of the box. */
  function write(raw: string, again: boolean): void {
    const line = raw.trim();
    const box = note([...writtenLines(state.box), raw]);
    if (state.versions === null) adopt(box);
    else if (boxIsOwn()) own.push(line);
    // In a box holding Theirs, a line Theirs or Mine already has is theirs or
    // Mine's; any other is what the person wrote there.
    else if (!lines(stored).includes(line) && !own.includes(line)) {
      since.push(line);
      if (again) writtenBackWhileShown += 1;
    }
    // Whatever its words, a line the person wrote is theirs to keep.
    adopted.add(line);
    if (!lines(stored).includes(line)) written.add(line);
    expected.push(line);
    state = noteTyped(state, box);
  }

  /** (a), (b), (e), (f) and (h), after every step. */
  function standing(): string | null {
    const versions = state.versions;
    const box = lines(state.box);
    if (versions === null) {
      if (state.choice !== null) return `${CHOICE_WORDS[state.choice]} stands pressed with no two versions shown`;
      for (const line of written) if (!box.includes(line)) return `(a) "${line}" is in neither the box nor Mine`;
      if (!sameLines(box, expected)) return `(h) the box reads ${JSON.stringify(note(box))}; the person made it ${JSON.stringify(note(expected))}`;
      return null;
    }
    if (!sameText(versions.theirs, stored)) return `(f) Theirs shows ${JSON.stringify(versions.theirs)}; the booking's note is ${JSON.stringify(stored)}`;
    const mine = lines(versions.mine);
    for (const line of written) if (!box.includes(line) && !mine.includes(line)) return `(a) "${line}" is in neither the box nor Mine`;
    for (const line of mine) if (colleagues.has(line) && !adopted.has(line)) return `(b) a colleague's "${line}" is in Mine`;
    if (state.choice !== choice) {
      return `(e) ${state.choice === null ? "nothing" : CHOICE_WORDS[state.choice]} stands pressed; the person's last press over this Theirs was ${choice === null ? "none" : CHOICE_WORDS[choice]}`;
    }
    if ((choice === null || choice === "mine") && !sameText(state.box, versions.mine)) {
      return `(e) with ${choice === null ? "nothing" : "Keep mine"} pressed the box holds ${JSON.stringify(state.box)}, Mine is ${JSON.stringify(versions.mine)}`;
    }
    if (!sameLines(box, expected)) return `(h) the box reads ${JSON.stringify(note(box))}; the person made it ${JSON.stringify(note(expected))}`;
    if (!sameLines(mine, own)) return `(h) Mine reads ${JSON.stringify(versions.mine)}; the person's own is ${JSON.stringify(note(own))}`;
    return null;
  }

  for (const [index, step] of steps.entries()) {
    let problem: string | null = null;
    let landed = false;
    switch (step.kind) {
      case "write": {
        wrote += 1;
        write(`mine ${String(wrote)}`, false);
        break;
      }
      case "write-again": {
        const shownNow = state.versions !== null;
        const from = step.from === "began" ? lines(began) : step.from === "theirs" ? lines(stored)
          : step.from === "mine" ? (shownNow ? own : expected) : deleted;
        const line = from[step.at % Math.max(from.length, 1)];
        if (line === undefined) {
          wrote += 1;
          write(`mine ${String(wrote)}`, false);
        } else {
          write(variantOf(line, step.variant), true);
        }
        break;
      }
      case "delete": {
        const raws = writtenLines(state.box);
        const at = step.at % Math.max(raws.length, 1);
        const raw = raws[at];
        if (raw === undefined) break;
        const line = raw.trim();
        const box = note(raws.filter((_, n) => n !== at));
        if (state.versions === null) adopt(box);
        else if (boxIsOwn()) own = withoutOne(own, line);
        else since = withoutOne(since, line);
        expected = withoutOne(expected, line);
        if (!lines(box).includes(line)) written.delete(line);
        deleted.push(line);
        state = noteTyped(state, box);
        break;
      }
      case "press": {
        // No two versions shown: there is nothing to press.
        if (state.versions === null) break;
        pressedWhileShown += 1;
        own = [...own, ...since];
        since = [];
        const theirsLines = lines(stored);
        const beganLines = lines(began);
        expected = step.choice === "theirs" ? [...theirsLines] : step.choice === "mine" ? [...own]
          : [...theirsLines, ...own.filter((line) => !theirsLines.includes(line) && !beganLines.includes(line))];
        state = noteChosen(state, step.choice);
        choice = step.choice;
        chosenOver = stored;
        if (step.choice === "theirs" ? !sameText(state.box, stored) : !sameLines(lines(state.box), expected)) {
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
          if (step.edit === "theirs-is-mine") now = note(state.versions === null ? expected : [...own, ...since]);
          else if (step.edit === "restore") now = history[step.at % history.length] ?? was;
          else if (step.edit === "add" || present.length === 0) now = note([...present, colleagueLine()]);
          else if (step.edit === "replace") now = note(present.map((line, n) => (n === at ? colleagueLine() : line)));
          else if (step.edit === "respace") now = note(present.map((line, n) => (n === at ? respaced(line) : line)));
          else now = note(present.filter((_, n) => n !== at));
          if (state.versions !== null && !sameText(now, was)) newerWhileShown += 1;
        }
        const before = state;
        state = noteRefused(before, was, now);
        const nowLines = lines(now);
        unseen = new Set([...[...unseen].filter((line) => nowLines.includes(line)), ...nowLines.filter((line) => !present.includes(line))]);
        dropped = new Set([...[...dropped].filter((line) => !nowLines.includes(line)), ...present.filter((line) => !nowLines.includes(line))]);
        if (before.versions === null) {
          // Left as shown, the note takes the booking's newer one; changed
          // here, and by a colleague to something else, both are shown.
          const leftAsShown = sameText(before.box, was);
          const bothShown = !leftAsShown && !sameText(now, was) && !sameText(now, before.box);
          if (leftAsShown) expected = [...nowLines];
          if ((state.versions !== null) !== bothShown) {
            problem = bothShown ? `(h) the note was changed here and by a colleague, and the two versions are not shown`
              : `(h) the two versions are shown though ${leftAsShown ? "the note was left as shown" : "the booking's note is the person's or unchanged"}`;
          }
          if (bothShown) {
            own = [...expected];
            since = [];
            began = was;
            choice = null;
            chosenOver = null;
          }
        } else {
          own = [...own, ...since];
          since = [];
          if (state.versions === null) {
            if (!sameLines(own, nowLines)) {
              problem = `(h) the two versions went away while the person's own ${JSON.stringify(note(own))} differs from the booking's ${JSON.stringify(now)}`;
            }
            expected = [...nowLines];
          } else if (!sameText(now, was)) {
            // A newer Theirs: asked again, with the person's own in the box.
            expected = [...own];
            choice = null;
            chosenOver = null;
          }
        }
        if (state.versions === null) {
          own = [];
          since = [];
          choice = null;
          chosenOver = null;
        }
        // A line the booking itself now holds is no longer only in this drawer.
        for (const line of nowLines) written.delete(line);
        stored = now;
        history.push(now);
        break;
      }
      case "step": {
        // A step waits as Save does; one that lands closes the drawer, and
        // sends nothing of the note.
        const waits = noteSaveWaits(state);
        const shownNow = state.versions !== null;
        if (waits !== (shownNow && choice === null)) {
          problem = `(c) a step ${waits ? "waited" : "went ahead"} with ${shownNow ? `${choice === null ? "nothing" : CHOICE_WORDS[choice]} pressed` : "no two versions shown"}`;
          break;
        }
        if (waits) stepsHeld += 1;
        else landed = true;
        break;
      }
      case "save": {
        const waits = noteSaveWaits(state);
        const shownNow = state.versions !== null;
        if (waits !== (shownNow && choice === null)) {
          problem = `(c) Save ${waits ? "waited" : "went ahead"} with ${shownNow ? `${choice === null ? "nothing" : CHOICE_WORDS[choice]} pressed` : "no two versions shown"}`;
          break;
        }
        if (waits) break;
        landed = true;
        const entry = booking(stored);
        const sent = formToUpdatePayload({ ...initialDrawerForm({ kind: "edit", booking: entry }), notes: state.box }, entry);
        if (!sent.ok) {
          problem = `(c) the form refused the note: ${JSON.stringify(sent.fieldErrors)}`;
          break;
        }
        const change = sent.payload;
        if (change.notes === undefined) break;
        if (shownNow) sentWhileShown += 1;
        const sentNote = change.notes ?? "";
        const seen = seenForSave(change, entry);
        const leftOut = [...unseen].filter((line) => !lines(sentNote).includes(line));
        const putBack = [...dropped].filter((line) => lines(sentNote).includes(line));
        if (sentNote !== state.box.trim()) {
          problem = `(c) Save sent ${JSON.stringify(sentNote)} while the box shows ${JSON.stringify(state.box)}`;
        } else if ((seen.notes ?? "") !== stored) {
          problem = `(c) the save says it saw ${JSON.stringify(seen.notes)}; the booking's note is ${JSON.stringify(stored)}`;
        } else if (shownNow && (chosenOver === null || !sameText(chosenOver, stored))) {
          problem = `(c) the save goes over ${JSON.stringify(stored)}, pressed over ${JSON.stringify(chosenOver)}`;
        } else if (leftOut.length > 0) {
          problem = `(g) the save leaves out ${JSON.stringify(leftOut)}, never shown since the booking took it`;
        } else if (putBack.length > 0) {
          problem = `(g) the save puts back ${JSON.stringify(putBack)}, which the booking's note dropped, never shown since`;
        }
        break;
      }
    }
    if (state.versions !== null) shown = true;
    // What the person has now been shown of the booking's note.
    for (const line of lines(state.box)) unseen.delete(line);
    if (state.versions !== null) for (const line of lines(state.versions.theirs)) unseen.delete(line);
    if (state.versions !== null || sameText(state.box, stored)) dropped = new Set();
    trace.push(`${String(index + 1)}. ${said(step)}: box ${JSON.stringify(state.box)}, ${state.versions === null ? "one note"
      : `Theirs ${JSON.stringify(state.versions.theirs)}, Mine ${JSON.stringify(state.versions.mine)}, ${state.choice ?? "nothing"} pressed`}`);
    problem ??= standing();
    if (problem !== null) return result(`step ${String(index + 1)} (${said(step)}): ${problem}`);
    // A save or a step of theirs has landed: the drawer closes.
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
      roll < 0.16 ? { kind: "write" }
        : roll < 0.26 ? { kind: "write-again", from: pick(random, SOURCES), at, variant: pick(random, VARIANTS) }
          : roll < 0.34 ? { kind: "delete", at }
            : roll < 0.58 ? { kind: "press", choice: pick(random, CHOICES) }
              : roll < 0.70 ? { kind: "refused" }
                : roll < 0.90 ? { kind: "refused-newer", edit: pick(random, EDITS), at }
                  : roll < 0.95 ? { kind: "step" }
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
  {
    name: "a line the note began with, written back after Keep theirs, stays the person's own",
    opened: "as opened 1",
    steps: [{ kind: "delete", at: 0 }, { kind: "write" }, { kind: "refused-newer", edit: "replace", at: 0 },
      { kind: "press", choice: "theirs" }, { kind: "delete", at: 0 }, { kind: "write-again", from: "began", at: 0, variant: "as-is" },
      { kind: "press", choice: "theirs" }, { kind: "press", choice: "mine" }],
  },
  {
    name: "a refusal that brings nothing new leaves the box as Keep both made it",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "add", at: 0 }, { kind: "press", choice: "both" }, { kind: "refused" },
      { kind: "save" }],
  },
  {
    name: "a colleague's newer note after a choice is shown beside the person's own, never saved over unseen",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "add", at: 0 }, { kind: "press", choice: "theirs" },
      { kind: "refused-newer", edit: "add", at: 0 }, { kind: "press", choice: "mine" }, { kind: "save" }],
  },
  {
    name: "a colleague's deletion alone, against a line the person added, is shown as two versions and never put back unseen",
    opened: "as opened 1\nas opened 2",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "remove", at: 1 }, { kind: "save" }, { kind: "press", choice: "both" },
      { kind: "save" }],
  },
  {
    name: "a step pressed while both versions wait for a choice waits as Save does",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "add", at: 0 }, { kind: "step" }, { kind: "press", choice: "mine" },
      { kind: "save" }],
  },
  {
    name: "a note changed here and by a colleague is shown as two versions before any save",
    opened: "as opened 1",
    steps: [{ kind: "write" }, { kind: "refused-newer", edit: "add", at: 0 }, { kind: "press", choice: "mine" }, { kind: "save" }],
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
    let writtenBack = 0;
    let held = 0;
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
      writtenBack += played.writtenBackWhileShown;
      held += played.stepsHeld;
    }
    expect(found ?? "held").toBe("held");
    // The sequences reached the two versions often, and pressed, met newer
    // notes, wrote back into a box holding Theirs lines that were already
    // somewhere, pressed steps that waited, and saved with the two versions
    // shown.
    expect(shown).toBeGreaterThan(sessions / 4);
    expect(pressed).toBeGreaterThan(sessions / 2);
    expect(newer).toBeGreaterThan(sessions / 4);
    expect(writtenBack).toBeGreaterThan(sessions / 100);
    expect(held).toBeGreaterThan(sessions / 100);
    expect(sent).toBeGreaterThan(sessions / 50);
  });
});
