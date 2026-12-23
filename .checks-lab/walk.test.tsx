import { appendFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EventInstructionsSchema, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { EventDetailsPanel } from "../EventDetailsPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useActionLogStore } from "../../../stores/action-log-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ApiError } from "../../../api/client.js";
import { instructionsChangedBody, mergeInstructions, settledInstructions } from "../../../../../api/src/lib/event-instructions-merge.js";

// Checks lab, measuring only. Random walks of the real Event details sheet against a stand-in for the API that merges with
// the API's own module, through JSON, and keeps the API's promise that a save writes within ten seconds of arriving or not
// at all. Saves land, are refused, lose their answer, or are held and land later while the sheet waits or after it has
// given up. Colleagues write to the layout at any time. The judge keeps its own record of who wrote each field and what
// the sheet showed, and never uses the sheet's own comparisons. After every step it asks:
//   1. When the sheet says all is saved ("Saved at", "No unsaved changes", or "Now showing what is saved" for those
//      fields), every field it shows differently from the layout shows what the sheet last stood on (as loaded, as a
//      landed save left it, or as taken from a notice), and the layout's value there is a colleague's: never one of the
//      person's own saves.
//   2. A person's save never replaces a colleague's value the person was never shown. A value the notice cuts short was
//      shown only if every line of it is on screen there or stands in the person's own words in the field.
// In two walks of three the fields hold long texts that people share and add to: at the end, where a cut would leave the
// addition out, or at the beginning, where the rest is the same in both.
//   3. In every second walk colleagues also put a field back to exactly what a save with no answer changed it from, and
//      move a table, which writes the layout and none of its details. The person's next save never goes over a field of
//      that save that was put back before the layout was read again, unless they were asked about it. One exception is
//      left open in the task's record, and is counted here: something else had changed on the layout too, and nothing of
//      that save stood there any more.
//   4. That question is asked in no other walk, and only where somebody else has written to the layout since the sheet's
//      last reading of it.

const OUT = process.env["LAB_OUT"] ?? process.env["PROBE_OUT"] ?? "";
const saw = (line: string): void => { if (OUT !== "") appendFileSync(`${OUT}/walk-r4-observed.txt`, `${line}\n`, "utf8"); };

const { getConfigMock, patchMock } = vi.hoisted(() => ({ getConfigMock: vi.fn(), patchMock: vi.fn() }));
vi.mock("../../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: patchMock }));

type Field = "specialInstructions" | "accessNotes";
const FIELDS: readonly Field[] = ["specialInstructions", "accessNotes"];
const SHARED = "Coats go to the Saloon.\nThe piper plays from the first landing.\nNo candles on the stage side.\nFire exit stays clear.";
type Shape = "short" | "added at the end" | "added at the beginning";
const SHAPES: readonly Shape[] = ["short", "added at the end", "added at the beginning"];
/** How long this walk's texts are, field by field. */
let shape: Record<Field, Shape> = { specialInstructions: "short", accessNotes: "short" };
const text = (field: Field, word: string): string => shape[field] === "short" ? word : shape[field] === "added at the end" ? `${SHARED}\n${word}` : `${word}\n${SHARED}`;
const person = (field: Field): readonly string[] => ["Old", "Mine", "Mine2"].map((word) => text(field, word));
const colleague = (field: Field): readonly string[] => ["Theirs", "Theirs2", "Theirs3"].map((word) => text(field, word));
interface Collision { readonly at: string; readonly stored?: unknown }
interface Options { readonly instructionsBase: EventInstructions; readonly instructionsToReplace?: readonly Collision[] }

/** A small seeded random source, so a failing walk can be run again. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

// ---- The stand-in's layout, and the judge's own record of it ----------------------------------------------------------

let layout: EventInstructions = emptyEventInstructions();
/** Who last wrote each field: the person (one of their saves) or a colleague. */
/** "discarded": written by a save that was still on its way when the person discarded their changes, after being told it may or may not land. */
let by: Record<Field, "opening" | "person" | "colleague" | "discarded"> = { specialInstructions: "opening", accessNotes: "opening" };
/** Colleague values the person has been shown, as "field=value". */
let shown = new Set<string>();
/** Every value a refusal has named, field by field, latest first: what a notice may be showing. */
let told: Record<Field, string[]> = { specialInstructions: [], accessNotes: [] };
/** What the walks met: how often a notice showed a value cut short, and whole though long. */
const met = { cut: 0, wholeThoughLong: 0, refusals: 0, putBack: 0, askedAboutPutBack: 0, gonOverInTheOpen: 0, settledWithNothingToSend: 0, askedAfterTheirOwnLateSave: 0 };
/** Whether colleagues put fields back in this walk, and move tables. */
let putting = false;
/** Moved by every write to the layout, as the API's own time is; and the revision by a table's move alone. */
let writes = 0;
let revision = 1;
/**
 * What others than this sheet have written: a field, and whether that put it back; or a table moved (no field). And, as
 * `own`, a save of this sheet's that had no answer and landed only after a later one: it moves the layout's time as well.
 */
let others: { readonly field: Field | null; readonly back: boolean; readonly own?: true }[] = [];
/** How many of those the sheet had read, when it last stood on a reading; and at its last look at the layout, with what that showed. */
let stoodAt = 0;
let looked: { readonly at: number; readonly layout: EventInstructions } | null = null;
/** The person's last save, where it had no answer: the values it changed, from what and to what. */
let lost: { readonly fields: readonly Field[]; readonly from: EventInstructions; readonly to: EventInstructions } | null = null;
/**
 * That save, once it is behind the person: the judge owes nothing for it any more. `lost` itself stays, for the steps of a
 * walk are chosen from it, and what the judge knows must never change what a walk does.
 */
let behind: typeof lost = null;
/** The fields the person has been asked about, since that save, as put back. */
let askedAbout = new Set<Field>();
let violations: string[] = [];
let step = "";

const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const holding = (): object => ({ id: "cfg-evt", venueId: "venue-1", userId: null, updatedAt: new Date(Date.UTC(2026, 11, 22) + writes * 1000).toISOString(), revision, metadata: { instructions: json(layout) } });

interface Owed { readonly field: Field; readonly words: string; readonly inTheOpen: boolean }
/** A save is being sent after one that had no answer: the fields the reading in between showed as put back, that nobody was asked about. */
function owedAQuestion(mine: EventInstructions): readonly Owed[] {
  if (lost === null || lost === behind || looked === null || looked.at < stoodAt) return [];
  const { fields, from, to } = lost;
  const seen = looked;
  const since = others.slice(stoodAt, seen.at);
  const putBack = fields.filter((field) => since.filter((one) => one.field === field).at(-1)?.back === true && seen.layout[field] === from[field]);
  const besides = since.some((one) => one.own !== true && (one.field === null || !putBack.includes(one.field)));
  const stillThere = fields.some((field) => seen.layout[field] === to[field]);
  return putBack.filter((field) => !askedAbout.has(field) && mine[field] !== seen.layout[field]).map((field) => ({ field, words: from[field], inTheOpen: besides && !stillThere }));
}

function write(body: { readonly instructions: EventInstructions }, options: Options, owed: readonly Owed[], discardedSave = false): object {
  const base = EventInstructionsSchema.parse(json(options.instructionsBase));
  const mine = EventInstructionsSchema.parse(json(body.instructions));
  const merge = mergeInstructions(base, mine, settledInstructions(json(layout)), json(options.instructionsToReplace ?? []));
  if (merge.kind === "conflict") {
    const refusal = json(instructionsChangedBody(merge));
    met.refusals += 1;
    for (const { at, stored } of refusal.details.collisions) if (at === "specialInstructions" || at === "accessNotes") told[at] = [String(stored), ...told[at]];
    throw new ApiError(409, refusal.error, refusal.code, refusal.details, refusal);
  }
  for (const field of FIELDS) {
    const before = layout[field];
    const after = merge.instructions[field];
    if (before === after) continue;
    // Written over all the same: the API took it as nobody's.
    for (const one of owed) {
      if (one.field !== field || before !== one.words) continue;
      if (one.inTheOpen) met.gonOverInTheOpen += 1;
      else violations.push(`${step}: went over ${field}, put back to "${before}" after a save with no answer, and nobody was asked`);
    }
    if (by[field] === "colleague" && !shown.has(`${field}=${before}`)) violations.push(`${step}: the person's save replaced the colleague's "${before}" in ${field}, never shown`);
    by[field] = discardedSave ? "discarded" : "person";
  }
  layout = EventInstructionsSchema.parse(json(merge.instructions));
  writes += 1;
  if (discardedSave) others.push({ field: null, back: false });
  return holding();
}

type Outcome = "lands" | "lost-before" | "lost-after" | "held-lost" | "held-answered" | "dropped-held" | "too-late";
const LOST = (): ApiError => new ApiError(0, "Network error: check your connection", "NETWORK_ERROR");
const TOO_LATE = (): ApiError => new ApiError(503, "The server was too slow to save these event details, so nothing was saved. Save again.", "INSTRUCTIONS_SAVE_TOO_LATE");
let nextOutcome: Outcome = "lands";
/** A save on its way that may still land, until the API's ten seconds are up. */
let held: { readonly land: () => void } | null = null;
/** A save still on its way when the sheet was closed without saving and opened afresh. */
let discarded: { readonly land: () => void } | null = null;

const patch = (_id: string, body: { readonly instructions: EventInstructions }, _signal: AbortSignal | undefined, options: Options): Promise<object> => {
  const outcome = nextOutcome;
  nextOutcome = "lands";
  const owed = owedAQuestion(body.instructions);
  if (looked !== null && looked.at > stoodAt) stoodAt = looked.at;
  looked = null;
  askedAbout = new Set();
  const noAnswer = outcome !== "lands" && outcome !== "held-answered" && outcome !== "too-late";
  // The person's value by value: a field an earlier lost save left unsettled is sent as standing on the other of their two values.
  const from = { ...body.instructions, ...stoodOn };
  lost = noAnswer ? { fields: FIELDS.filter((field) => body.instructions[field] !== from[field]), from, to: body.instructions } : null;
  if (outcome === "lands") return Promise.resolve().then(() => { const answer = write(body, options, owed); stoodAt = others.length; return answer; });
  if (outcome === "lost-before") return Promise.reject(LOST());
  if (outcome === "too-late") return Promise.reject(TOO_LATE());
  if (outcome === "lost-after") return Promise.resolve().then(() => { write(body, options, owed); throw LOST(); });
  const record = lost;
  return new Promise<object>((resolve, reject) => {
    let done = false;
    const one = {
      land: () => {
        if (done) return;
        done = true;
        held = null;
        try {
          const answer = write(body, options, owed, one === discarded);
          if (noAnswer && one !== discarded && (lost !== record || behind === record)) others.push({ field: null, back: false, own: true });
          if (outcome === "held-answered" && one !== discarded) stoodAt = others.length;
          if (outcome === "held-answered") resolve(answer);
        } catch (refused) {
          if (outcome === "held-answered") reject(refused instanceof Error ? refused : new Error("refused"));
        }
      },
    };
    held = one;
    // The connection drops at once, and the sheet gives up then; the request reached the API all the same and may land later.
    if (outcome === "dropped-held") reject(LOST());
    // The API's limit: not landed by then, it never will be; a sheet still waiting is told so.
    setTimeout(() => {
      if (done) return;
      done = true;
      if (held === one) held = null;
      if (outcome === "held-answered") reject(TOO_LATE());
    }, 10_000);
  });
};

/** Every walk begins on a layout of its own, with nothing of the last walk left on its way. */
function fresh(shapes: Record<Field, Shape> = { specialInstructions: "short", accessNotes: "short" }): void {
  shape = shapes;
  told = { specialInstructions: [], accessNotes: [] };
  layout = { ...emptyEventInstructions(), specialInstructions: text("specialInstructions", "Old"), accessNotes: text("accessNotes", "Old") };
  by = { specialInstructions: "opening", accessNotes: "opening" };
  shown = new Set();
  violations = [];
  others = [];
  stoodAt = 0;
  looked = null;
  lost = null;
  askedAbout = new Set();
  held = null;
  discarded = null;
  nextOutcome = "lands";
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  fresh();
  getConfigMock.mockReset().mockImplementation(() => {
    looked = { at: others.length, layout };
    return Promise.resolve(holding());
  });
  patchMock.mockReset().mockImplementation(patch);
  useAuthStore.getState().setUser(null);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState({ configId: "cfg-evt", isPublicPreview: false });
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-evt");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// ---- Reading the sheet -----------------------------------------------------------------------------------------------

const footer = (): HTMLElement | null => screen.queryByRole("contentinfo");
const box = (field: Field): HTMLTextAreaElement | null => screen.queryByPlaceholderText(field === "specialInstructions" ? /^e\.g\. Fire exits/u : /^Service entrance/u);
const notice = (): HTMLElement | null => { const f = footer(); return f === null ? null : within(f).queryByRole("group", { name: /^(These details changed|Your last save had no answer)/u }); };
const asksAboutPutBack = (): boolean => { const f = footer(); return f !== null && within(f).queryByRole("group", { name: /^Your last save had no answer/u }) !== null; };
const question = (): HTMLElement | null => { const f = footer(); return f === null ? null : within(f).queryByRole("alertdialog"); };
const alertShown = (): boolean => { const f = footer(); return f !== null && within(f).queryAllByRole("alert").length > 0; };
const saving = (): boolean => { const f = footer(); return f !== null && within(f).queryAllByRole("button", { name: /^Saving…$/u }).length > 0; };
const button = (name: string): HTMLElement | null => { const f = footer(); return f === null ? null : within(f).queryAllByRole("button", { name }).find((one) => one.getAttribute("aria-disabled") !== "true" && !one.hasAttribute("disabled")) ?? null; };
const status = (): string => {
  const f = footer();
  if (f === null) return "";
  return [...f.querySelectorAll("div")].map((one) => one.textContent ?? "").find((words) => /^(Saved at |No unsaved changes|Unsaved changes|Now showing what is saved|Checking your last save|Closing once)/u.test(words)) ?? "";
};
/** The words on screen as the saved value of each field the notice asks about: its visible text, cut short or not. */
const onScreen = (): Map<Field, string> => {
  const found = new Map<Field, string>();
  const group = notice();
  if (group === null) return found;
  for (const dt of group.querySelectorAll("dt")) {
    const title = dt.textContent ?? "";
    const value = dt.nextElementSibling?.querySelector("[data-says=saved] > span:last-child")?.textContent ?? "";
    const field: Field | null = title.startsWith("Special instructions") ? "specialInstructions" : title.startsWith("Access") ? "accessNotes" : null;
    if (field !== null) found.set(field, value === "Now empty" ? "" : value);
  }
  return found;
};

/** The part of a value cut short that is on screen; all of one that is not. */
const visiblePart = (words: string): string => words.replace(/ ?…$/u, "");
/** The value a notice's words stand for: the latest one a refusal named that reads so, or begins so where the words are cut short. */
const meant = (field: Field, words: string): string | null => told[field].find((value) => value === words || (words.endsWith("…") && value.startsWith(visiblePart(words)))) ?? null;
/** The saved value the notice asks about in each field, whole. */
const noticeValues = (): Map<Field, string> => new Map([...onScreen()].map(([field, words]): [Field, string] => [field, meant(field, words) ?? words]));

/** What the sheet last stood on, field by field: as loaded, as a landed save left it, or as taken from a notice. */
let stoodOn: Record<Field, string> = { specialInstructions: "Old", accessNotes: "Old" };
/** The fields the last "Use what is saved" took, and their values then. */
let taken = new Map<Field, string>();

function look(): void {
  if (asksAboutPutBack() && askedAbout.size === 0) {
    if (!putting) violations.push(`${step}: asks about a field put back, and nobody put any back`);
    else if (looked !== null && looked.at === stoodAt) violations.push(`${step}: asks about a field put back, and nobody else has written to the layout`);
    else if (looked !== null && others.slice(stoodAt, looked.at).every((one) => one.own === true)) met.askedAfterTheirOwnLateSave += 1;
    for (const field of onScreen().keys()) {
      met.askedAboutPutBack += 1;
      askedAbout.add(field);
      told[field] = [layout[field], ...told[field]];
    }
    if (looked !== null) stoodAt = looked.at;
  }
  for (const field of FIELDS) {
    // What the sheet stands on has been shown, whoever wrote it there and whoever writes the same again.
    shown.add(`${field}=${stoodOn[field]}`);
    const value = box(field)?.value;
    if (value !== undefined && by[field] === "colleague" && value === layout[field]) shown.add(`${field}=${value}`);
  }
  for (const [field, words] of onScreen()) {
    // Every value these words could stand for counts, if the person can read each line of it: on screen, or in their own words.
    const lines = new Set([...visiblePart(words).split("\n"), ...(box(field)?.value ?? "").split("\n")]);
    if (words.endsWith("…")) met.cut += 1;
    else if (words.split("\n").length > 4) met.wholeThoughLong += 1;
    for (const value of told[field]) {
      if (value !== words && !(words.endsWith("…") && value.startsWith(visiblePart(words)))) continue;
      if (value === words || value.split("\n").every((line) => lines.has(line))) shown.add(`${field}=${value}`);
    }
  }
}

function judge(): void {
  if (box("specialInstructions") === null || saving() || notice() !== null || question() !== null || alertShown()) return;
  // A save with no answer is behind the person where the layout was read since, nothing was sent after that reading, and
  // it showed in each field of that save the very words that stand in the box: what they type next is an ordinary change.
  if (lost !== null && lost !== behind && looked !== null && looked.at >= stoodAt) {
    const seen = looked;
    if (lost.fields.every((field) => box(field)?.value === seen.layout[field])) {
      stoodAt = seen.at;
      behind = lost;
      met.settledWithNothingToSend += 1;
    }
  }
  const says = status();
  const settledAll = /^(Saved at |No unsaved changes)/u.test(says);
  const settledTaken = says.startsWith("Now showing what is saved");
  if (!settledAll && !settledTaken) return;
  for (const field of FIELDS) {
    if (settledTaken && !taken.has(field)) continue;
    const sheet = box(field)?.value ?? "";
    // Said to be saved and the same as the layout: the sheet stands on it now.
    if (sheet === layout[field]) {
      stoodOn[field] = sheet;
      shown.add(`${field}=${sheet}`);
      continue;
    }
    if (by[field] === "discarded") continue;
    if (by[field] === "person") violations.push(`${step}: says "${says}" with ${field} "${sheet}" while the person's own save left "${layout[field]}" there`);
    else if (sheet !== stoodOn[field]) violations.push(`${step}: says "${says}" with ${field} "${sheet}", which it never stood on ("${stoodOn[field]}"), while the layout holds "${layout[field]}"`);
  }
}

/** The sheet has had its answer and done what it does: waits out "Checking your last save" and any save. */
async function quiesce(): Promise<void> {
  for (let n = 0; n < 60; n += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    if (!saving()) return;
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  }
}

// ---- One walk --------------------------------------------------------------------------------------------------------

/** Walks to write down whole, whatever they find. */
const WATCH = (process.env["WATCH"] ?? "").split(",");

async function walk(seed: number, steps: number): Promise<readonly string[]> {
  // By the walk's number, so that every pair of shapes is walked: one third of the walks as before, with both fields short.
  putting = seed % 2 === 0;
  fresh({ specialInstructions: SHAPES[seed % 3] ?? "short", accessNotes: SHAPES[seed % 3 === 0 ? 0 : Math.floor(seed / 3) % 3] ?? "short" });
  const pick = random(seed);
  const one = <T,>(list: readonly T[]): T => list[Math.floor(pick() * list.length)] as T;
  const onClose = vi.fn();
  const view = render(<EventDetailsPanel open onClose={onClose} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  if (box("specialInstructions")?.value !== layout.specialInstructions) throw new Error("the sheet did not open on the layout");
  stoodOn = { specialInstructions: layout.specialInstructions, accessNotes: layout.accessNotes };
  looked = null;
  taken = new Map();
  const log: string[] = [];
  const reopen = async (): Promise<void> => {
    discarded = held;
    view.rerender(<EventDetailsPanel open={false} onClose={onClose} />);
    view.rerender(<EventDetailsPanel open onClose={onClose} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    stoodOn = { specialInstructions: layout.specialInstructions, accessNotes: layout.accessNotes };
    stoodAt = others.length;
    looked = null;
    lost = null;
    askedAbout = new Set();
    taken = new Map();
  };
  /** Presses a button that sends a save, with what that save will meet. */
  const send = async (name: string): Promise<void> => {
    const target = button(name);
    if (target === null) return;
    nextOutcome = one<Outcome>(["lands", "lands", "lands", "lost-before", "lost-after", "held-lost", "held-answered", "dropped-held", "dropped-held", "too-late"]);
    step = `${log.length} ${name} (${nextOutcome})`;
    log.push(step);
    await act(async () => { fireEvent.click(target); await vi.advanceTimersByTimeAsync(0); });
    nextOutcome = "lands";
    // Waited for, or left on its way while the walk goes on (typing, a colleague, a late landing).
    if (pick() < 0.5) await quiesce();
    else await act(async () => { await vi.advanceTimersByTimeAsync(one([0, 1000, 4000])); });
  };
  for (let n = 0; n < steps; n += 1) {
    if (onClose.mock.calls.length > 0) {
      await reopen();
      onClose.mockClear();
    }
    if (box("specialInstructions") === null) await reopen();
    look();
    const q = question();
    const asked = notice();
    // In the walks where fields are put back: after a save with no answer, often at once what may have undone it, and then
    // the next save. Left to chance alone, the two hardly ever met.
    if (putting && lost !== null && q === null && asked === null && !saving() && pick() < 0.6) {
      const { fields, from } = lost;
      const landed = fields.filter((field) => layout[field] !== from[field]);
      const chance = pick();
      if (looked === null && chance < 0.45 && fields.length > 0) {
        const field = one(landed.length > 0 ? landed : fields);
        const mine = json(from[field]);
        step = `${log.length} colleague puts back ${field}=${mine}`;
        log.push(step);
        if (layout[field] === mine) { writes += 1; others.push({ field, back: false }); }
        layout = { ...layout, [field]: mine };
        writes += 1;
        by[field] = "colleague";
        others.push({ field, back: true });
        met.putBack += 1;
      } else if (chance < 0.55) {
        step = `${log.length} a table is moved`;
        log.push(step);
        writes += 1;
        revision += 1;
        others.push({ field: null, back: false });
      } else {
        await send("Save");
        await quiesce();
      }
      look();
      judge();
      if (violations.length > 0) break;
      continue;
    }
    const choice = pick();
    if (q !== null) {
      const name = one(["Keep editing", "Discard changes", "Save and close"]);
      if (name === "Save and close") await send(name);
      else {
        step = `${log.length} ${name}`;
        log.push(step);
        const target = button(name);
        if (target !== null) await act(async () => { fireEvent.click(target); await vi.advanceTimersByTimeAsync(0); });
      }
    } else if (asked !== null && choice < 0.3) {
      if (pick() < 0.5) await send("Replace with mine");
      else {
        const values = noticeValues();
        step = `${log.length} Use what is saved`;
        log.push(step);
        const target = button("Use what is saved") ?? button("Reload the sheet");
        if (target !== null) {
          await act(async () => { fireEvent.click(target); await vi.advanceTimersByTimeAsync(0); });
          taken = values;
          for (const [field, value] of values) stoodOn[field] = value;
        }
      }
    } else if (choice < 0.5) {
      const field = one(FIELDS);
      // Their own words, or in a third of the turns with a notice up, the saved ones it shows for that field.
      const saved = asked !== null && pick() < 0.3 ? noticeValues().get(field) : undefined;
      const value = saved ?? one(person(field));
      const target = box(field);
      step = `${log.length} type ${field}=${value}`;
      log.push(step);
      if (target !== null) await act(async () => { fireEvent.change(target, { target: { value } }); await vi.advanceTimersByTimeAsync(0); });
      taken = new Map();
    } else if (choice < 0.62) {
      await send("Save");
    } else if (choice < 0.72) {
      const field = one(FIELDS);
      if (putting && pick() < 0.2) {
        step = `${log.length} a table is moved`;
        log.push(step);
        writes += 1;
        revision += 1;
        others.push({ field: null, back: false });
        continue;
      }
      const from = lost !== null && lost.fields.includes(field) ? lost.from[field] : null;
      const value = putting && from !== null && layout[field] !== from && pick() < 0.7
        ? from
        : one(colleague(field).filter((words) => words !== layout[field] && (putting || (words !== stoodOn[field] && words !== from))));
      const back = value === from;
      step = `${log.length} colleague ${back ? "puts back " : ""}${field}=${value}`;
      log.push(step);
      layout = { ...layout, [field]: value };
      writes += 1;
      by[field] = "colleague";
      others.push({ field, back });
      if (back) met.putBack += 1;
    } else if (choice < 0.8 && held !== null) {
      step = `${log.length} a held save lands`;
      log.push(step);
      const landing = held;
      await act(async () => { landing.land(); await vi.advanceTimersByTimeAsync(0); });
      await quiesce();
    } else if (choice < 0.9) {
      const ms = one([500, 2000, 6000, 11_000, 16_000]);
      step = `${log.length} wait ${String(ms)} ms`;
      log.push(step);
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      await quiesce();
    } else {
      step = `${log.length} Close`;
      log.push(step);
      const target = button("Close");
      if (target !== null) await act(async () => { fireEvent.click(target); await vi.advanceTimersByTimeAsync(0); });
      await quiesce();
    }
    look();
    judge();
    if (violations.length > 0) break;
  }
  cleanup();
  if (WATCH.includes(String(seed))) for (const line of [`WATCHED seed ${String(seed)}: ${violations[0] ?? "no violation"}`, ...log.map((line) => `  ${line}`)]) saw(line);
  return violations.length > 0 ? [`seed ${String(seed)}: ${violations[0] ?? ""}`, ...log.slice(-14).map((line) => `  ${line}`)] : [];
}

describe("random walks of the Event details sheet, judged by their own record", () => {
  it("never says all is saved beside the person's own late words, nor replaces a colleague's words unseen", async () => {
    const WALKS = Number(process.env["WALKS"] ?? "160");
    const found: string[] = [];
    let failed = 0;
    for (let seed = 1; seed <= WALKS; seed += 1) {
      const lines = await walk(seed, 28);
      if (lines.length > 0) {
        failed += 1;
        if (found.length < 120) found.push(...lines);
      }
    }
    saw(`walks ${String(WALKS)}, with a violation ${String(failed)}`);
    saw(`met ${JSON.stringify(met)}`);
    for (const line of found) saw(line);
    expect(found).toEqual([]);
    // Not proved by never being met.
    if (WALKS >= 160) expect(Math.min(met.cut, met.wholeThoughLong, met.putBack, met.askedAboutPutBack)).toBeGreaterThan(20);
  }, 1_200_000);
});
