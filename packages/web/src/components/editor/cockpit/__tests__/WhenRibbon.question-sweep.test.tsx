import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, EventPhase } from "@omnitwin/types";
import { WhenRibbon } from "../WhenRibbon.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { apiDefaultPhases } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// A sweep over the When ribbon's question about a move: many short sequences of
// what a person and the page can do, each made from a fixed seed, so every run
// plays the same ones. A sequence is a pure function of its seed and of whether
// the booking is confirmed (three seeds in four) or provisional.
//
// The steps: a press, a move and a release (or a press the browser takes away)
// on the bar's middle or on either end; the bar's own keys (the arrows and
// Enter); a time typed and sent with Enter; Escape from the bar or from the
// time field; frames of the spring, or frames until it is at rest; "Move it" or
// "Leave it"; a colleague's change of the booking arriving. Each is given as
// the lane's other cases give it, in an act of its own, so React has drawn it
// before the next.
//
// One step is the moment that cannot be reached that way. The spring's last
// frame asks the question about a drop, and React draws it a moment later, at
// default priority; what a person does (a press, a key, an Enter) is drawn
// first. That step runs the spring to its last frame and gives one such input
// inside the act that runs that frame, so it lands after the question is asked
// and before it is drawn.
//
// After every step three rules are checked:
//   (I1) Never locked. With no question drawn and nothing sent, a press of the
//        bar is taken; under a question, or once a time is sent, it is not. In
//        the moment after the last frame: taken unless that frame asked or
//        sent. And at the end of every sequence, with any question answered
//        "Leave it" and any write answered, a press is taken.
//   (I2) Home when nothing is asked. At rest and out of the hand the bar is
//        drawn with no offset: under a question, at the hours it asks about;
//        with none, at its booking's own hours (the calendar's, or those of the
//        move sent), unless an hour may be held from the keys.
//   (I3) Nothing sent that was not aimed at and asked. A confirmed booking is
//        sent only by "Move it", and to the hours its question asked about. A
//        provisional one only to hours the person aimed at since the booking
//        last changed: where the bar's hours stood under the hand as it was let
//        go, those it showed as Enter was pressed on it, or a time typed. No
//        phase is ever sent.
// A sequence ends at the first time sent (one write at a time: the ribbon then
// waits for its answer). The write is answered at the end, with the calendar
// showing the booking there, and the rules are checked once more.
//
// Not swept: keys or a typed time while the pointer is down, a time typed in
// that last moment for a provisional booking (its Enter is kept until the write
// is answered), the markers, a client's proposal, Undo, and a write that fails
// or is never answered.
//
// Saturday 19 December 2026, winter: the instants (Z) are the venue's own
// hours. The strip is 960 px wide, 40 px an hour. The booking stands from 12:00
// to 16:00, a confirmed breakfast from 07:00 to 10:00.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const CONFIG = "00000000-0000-4000-8000-0000000000d1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const SELF = "00000000-0000-4000-8000-0000000000b1";
const OTHER = "00000000-0000-4000-8000-0000000000c1";
const DAY = "2026-12-19";
const PX_PER_HOUR = 40;

/** The seeds played: fixed, so every run is the same. */
const SEEDS = Array.from({ length: 100 }, (_, index) => index + 1);
/** The steps of one sequence. */
const STEPS = 28;

const { getCalendarMock, bookingWriteMock, moveMock, getPhaseGraphMock, linked, live } = vi.hoisted(() => ({
  getCalendarMock: vi.fn(),
  bookingWriteMock: vi.fn(),
  moveMock: vi.fn(),
  getPhaseGraphMock: vi.fn(),
  linked: { phases: [] as readonly EventPhase[] },
  /** What the Diary's live channel calls when someone changes a booking. */
  live: { refetch: null as (() => void) | null },
}));

vi.mock("../../../../api/events.js", () => ({ moveEventPhases: moveMock, getEventPhaseGraph: getPhaseGraphMock }));
vi.mock("../../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
  moveBooking: bookingWriteMock,
  updateBookingAsSeen: bookingWriteMock,
  transitionBooking: vi.fn(),
}));
vi.mock("../../../../api/pricing.js", () => ({ estimatePrice: () => Promise.reject(new Error("No price book in these cases")) }));
vi.mock("../../../../api/when-window.js", () => ({ getRoomDay: vi.fn(), proposeWindow: vi.fn() }));
vi.mock("../../../../hooks/use-client-event-schedule.js", () => ({ useClientEventSchedule: () => null }));
vi.mock("../../../../hooks/use-linked-event.js", () => ({
  useLinkedEvent: () => ({
    status: "loaded",
    eventName: "Chamber dinner",
    graph: {
      event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", startsAt: `${DAY}T12:00:00.000Z`, endsAt: `${DAY}T16:00:00.000Z`, guestCount: 80 },
      phases: linked.phases,
    },
  }),
}));
vi.mock("../../../../pages/diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: (_enabled: boolean, onChange: () => void) => {
    live.refetch = onChange;
    return { connected: true, presence: [] };
  },
}));

type Kind = "hold" | "ink";
interface Span { readonly startsAt: string; readonly endsAt: string }

function entry(id: string, title: string, startsAt: string, endsAt: string, kind: Kind, eventId: string | null): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId: ROOM, kind, status: "active", state: kind, title, eventType: "dinner",
    startsAt, endsAt, rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
  } as CalendarResponse["entries"][number];
}

/** The instant of a time of the day, "hh:mm". */
const at = (clock: string): string => `${DAY}T${clock}:00.000Z`;
/** The hours of a span as the ribbon writes them, "hh:mm – hh:mm". */
const hoursOf = (span: Span): string => `${span.startsAt.slice(11, 16)} – ${span.endsAt.slice(11, 16)}`;
/** How far along the strip an instant is drawn. */
const pxOf = (iso: string): number => ((Date.parse(iso) - Date.parse(at("00:00"))) / 3_600_000) * PX_PER_HOUR;

/** The booking as the Diary holds it: what the calendar answers, and how many times it has answered. */
const diary: { kind: Kind; startsAt: string; endsAt: string; reads: number } = { kind: "ink", startsAt: at("12:00"), endsAt: at("16:00"), reads: 0 };
/** Every time sent, in order, and the answers owed for them: no write is answered until the sequence's end. */
const sent: Span[] = [];
const owed: (() => void)[] = [];

/** One turn of the event loop, with what React then has to draw: what the Diary has answered reaches the page. (Not a
 *  timer of no length, which waits for the clock's next tick: some fifteen milliseconds on some machines, several
 *  times a sequence.) */
async function turn(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => { setImmediate(resolve); });
  });
}
/** Turns of the event loop until `there` holds, for two seconds at most. */
async function until(there: () => boolean, otherwise: () => string): Promise<void> {
  const giveUpAt = Date.now() + 2_000;
  while (!there()) {
    if (Date.now() > giveUpAt) throw new Error(otherwise());
    await turn();
  }
}

// --- the sequences -----------------------------------------------------------

type Grip = "middle" | "start" | "end";
type BarKey = "ArrowLeft" | "ArrowRight" | "Enter";
/** What a person does in one go: it can land in the moment after the spring's last frame. */
type Input =
  | { readonly kind: "press"; readonly grip: Grip; readonly x: number }
  | { readonly kind: "key"; readonly key: BarKey }
  | { readonly kind: "type"; readonly text: string }
  | { readonly kind: "escape"; readonly from: "bar" | "field" };
type Step =
  | Input
  | { readonly kind: "move"; readonly dx: number }
  | { readonly kind: "release" }
  | { readonly kind: "cancel" }
  | { readonly kind: "frames"; readonly count: number }
  | { readonly kind: "rest" }
  | { readonly kind: "moment"; readonly input: Input }
  | { readonly kind: "answer"; readonly yes: boolean }
  | { readonly kind: "colleague"; readonly shiftMinutes: number };

/** The times typed, and the hours each names (none for one that cannot be read). */
const TYPED: readonly (readonly [text: string, hours: string | null])[] = [
  ["sometime after lunch", null],
  ["8am-11am", "08:00 – 11:00"],
  ["12pm-4pm", "12:00 – 16:00"],
  ["1pm-5pm", "13:00 – 17:00"],
  ["6pm-10pm", "18:00 – 22:00"],
];
/** Those that are read and stand clear of the breakfast whatever the booking: taking one ends an hour held from the keys. */
const READ_AND_CLEAR: ReadonlySet<string> = new Set(["12pm-4pm", "1pm-5pm", "6pm-10pm"]);
const GRIPS = ["middle", "middle", "middle", "start", "end"] as const;
const KEYS = ["ArrowLeft", "ArrowRight", "ArrowRight", "Enter", "Enter"] as const;
const TRAVEL = [-64, -41, -23, -9, -3, 2, 7, 19, 38, 61] as const;
const SHIFTS = [-60, -30, 30, 60, 90] as const;

/** A small, fast generator of numbers in [0, 1) from a seed (mulberry32): the same seed, the same numbers. */
function numbers(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function pick<T>(next: () => number, list: readonly T[]): T {
  const one = list[Math.floor(next() * list.length)];
  if (one === undefined) throw new Error("picked from an empty list");
  return one;
}

/** One thing a person does with the pointer up: a time typed (that share of the times), a press, a key on the bar, or
 *  Escape. */
function anInput(next: () => number, typed: number): Input {
  const roll = next();
  if (roll < typed) return { kind: "type", text: pick(next, TYPED)[0] };
  const other = (roll - typed) / (1 - typed);
  if (other < 0.5) return { kind: "press", grip: pick(next, GRIPS), x: 300 + Math.floor(next() * 400) };
  if (other < 0.85) return { kind: "key", key: pick(next, KEYS) };
  return { kind: "escape", from: pick(next, ["bar", "field"] as const) };
}

const isArrow = (input: Input): boolean => input.kind === "key" && input.key !== "Enter";

/** The sequence a seed makes: the steps, the pointer let go at the end. */
function sequence(seed: number, kind: Kind): Step[] {
  const next = numbers(seed);
  const steps: Step[] = [];
  let down = false;
  let letGo = false;
  let arrowed = false;
  while (steps.length < STEPS) {
    const roll = next();
    const justLetGo = letGo;
    const justArrowed = arrowed;
    letGo = false;
    arrowed = false;
    if (down) {
      if (roll < 0.45) {
        steps.push({ kind: "move", dx: pick(next, TRAVEL) });
      } else if (roll < 0.83) {
        steps.push({ kind: "release" });
        down = false;
        letGo = true;
      } else if (roll < 0.9) {
        steps.push({ kind: "cancel" });
        down = false;
        letGo = true;
      } else if (roll < 0.97) {
        steps.push({ kind: "frames", count: 1 + Math.floor(next() * 3) });
      } else {
        steps.push({ kind: "colleague", shiftMinutes: pick(next, SHIFTS) });
      }
      continue;
    }
    // Often, what follows a bar let go comes in the moment its spring ends. A provisional booking is sent in that
    // frame, and an Enter in the time field would then be kept for after the write: no time is typed there.
    if (justLetGo && roll < 0.4) {
      const input = anInput(next, kind === "ink" ? 0.5 : 0);
      steps.push({ kind: "moment", input });
      down = input.kind === "press";
      arrowed = isArrow(input);
      continue;
    }
    // And often, an hour just held from the keys is sent with Enter next.
    if (justArrowed && roll < 0.3) {
      steps.push({ kind: "key", key: "Enter" });
      continue;
    }
    const other = justLetGo ? (roll - 0.4) / 0.6 : justArrowed ? (roll - 0.3) / 0.7 : roll;
    if (other < 0.26) {
      steps.push({ kind: "press", grip: pick(next, GRIPS), x: 300 + Math.floor(next() * 400) });
      down = true;
    } else if (other < 0.36) {
      const input: Input = { kind: "key", key: pick(next, KEYS) };
      steps.push(input);
      arrowed = isArrow(input);
    } else if (other < 0.45) {
      steps.push({ kind: "type", text: pick(next, TYPED)[0] });
    } else if (other < 0.5) {
      steps.push({ kind: "escape", from: pick(next, ["bar", "field"] as const) });
    } else if (other < 0.58) {
      steps.push({ kind: "frames", count: 1 + Math.floor(next() * 6) });
    } else if (other < 0.72) {
      steps.push({ kind: "rest" });
    } else if (other < 0.96) {
      steps.push({ kind: "answer", yes: next() < 0.25 });
    } else {
      steps.push({ kind: "colleague", shiftMinutes: pick(next, SHIFTS) });
    }
  }
  if (down) steps.push({ kind: "release" });
  return steps;
}

function describeStep(step: Step): string {
  switch (step.kind) {
    case "press": return `press:${step.grip}@${String(step.x)}`;
    case "key": return `key:${step.key}`;
    case "type": return `type:"${step.text}"`;
    case "escape": return `escape:${step.from}`;
    case "move": return `move:${step.dx > 0 ? "+" : ""}${String(step.dx)}`;
    case "frames": return `frames:${String(step.count)}`;
    case "moment": return `at-the-last-frame(${describeStep(step.input)})`;
    case "answer": return step.yes ? "answer:Move-it" : "answer:Leave-it";
    case "colleague": return `colleague:${step.shiftMinutes > 0 ? "+" : ""}${String(step.shiftMinutes)}min`;
    default: return step.kind;
  }
}

// --- what is on the page -----------------------------------------------------

const bar = (): HTMLElement => screen.getByTestId("when-ribbon-ingot");
const field = (): HTMLElement => screen.getByTestId("when-ribbon-entry");
const question = (): HTMLElement | null => screen.queryByTestId("when-ribbon-confirm");
/** The offset the bar is given from the hours it shows, in pixels. */
const offsetPx = (): number => {
  const { transform } = bar().style;
  if (transform === "") return 0;
  const px = Number(/^translateX\((.+)px\)$/u.exec(transform)?.[1]);
  if (!Number.isFinite(px)) throw new Error(`not an offset along the strip: ${transform}`);
  return px;
};
/** Where the bar's left edge is seen: its hours' place and the offset from there. */
const standsAt = (): number => Number.parseFloat(bar().style.left) + offsetPx();
const width = (): number => Number.parseFloat(bar().style.width);
/** The hours the bar shows on itself: those under the hand while it is held. */
const shownHours = (): string => bar().querySelector(".when-ribbon__ingot-time")?.textContent ?? "";
/** The hours the question drawn asks about, "hh:mm – hh:mm". */
const askedHours = (): string | null => /([0-9]{2}:[0-9]{2} – [0-9]{2}:[0-9]{2})\?/u.exec(question()?.textContent ?? "")?.[1] ?? null;
function answerButton(yes: boolean): HTMLButtonElement | null {
  const name = yes ? "Move it" : "Leave it";
  return Array.from(question()?.querySelectorAll("button") ?? []).find((button) => button.textContent === name) ?? null;
}

// --- one sequence played -----------------------------------------------------

interface Hand { readonly id: number; readonly element: HTMLElement; x: number; taken: boolean }
interface Played {
  readonly seed: number;
  readonly kind: Kind;
  readonly log: string[];
  /** The person's pointer while it is down, and whether the bar took its press. */
  hand: Hand | null;
  nextPointer: number;
  /** An arrow went to the bar, and nothing since has surely ended an hour it may hold. */
  keysMayHold: boolean;
  /** The hours the person aimed at since the booking last changed. */
  readonly aimed: Set<string>;
  /** The hours of the question answered "Move it" in the step now played. */
  yes: string | null;
  /** How many of the times sent have been judged. */
  judged: number;
}

const where = (played: Played): string => `seed ${String(played.seed)} (${played.kind}): ${played.log.join(" ")}`;

/** (I3) Every time sent since the last look was aimed at and asked. */
function checkSent(played: Played): void {
  expect(moveMock.mock.calls.length, `${where(played)} — a phase was sent`).toBe(0);
  for (const span of sent.slice(played.judged)) {
    const hours = hoursOf(span);
    if (played.kind === "ink") {
      expect(played.yes, `${where(played)} — a confirmed booking was sent to ${hours}, and no question answered "Move it" in that step had asked about those hours`).toBe(hours);
    } else {
      expect([...played.aimed], `${where(played)} — a provisional booking was sent to ${hours}, which nobody had aimed at`).toContain(hours);
    }
    // The move ends an hour held from the keys, and takes the bar out of the hand.
    played.keysMayHold = false;
    if (played.hand !== null) played.hand.taken = false;
  }
  played.judged = sent.length;
  expect(sent.length, `${where(played)} — a second time was sent before the first was answered`).toBeLessThanOrEqual(1);
}

/** (I2) At rest and out of the hand, the bar has no offset and stands at the hours asked about, or at its booking's. */
function checkPlace(played: Played): void {
  if (vi.getTimerCount() > 0 || played.hand?.taken === true) return;
  expect(offsetPx(), `${where(played)} — at rest and out of the hand, the bar is drawn off the hours it shows`).toBe(0);
  const asked = askedHours();
  if (asked !== null) {
    const from = pxOf(at(asked.slice(0, 5)));
    const to = pxOf(at(asked.slice(8, 13)));
    expect([standsAt(), width()], `${where(played)} — the bar does not stand at the hours its question asks about (${asked})`).toEqual([from, to - from]);
    return;
  }
  expect(question(), `${where(played)} — a question is drawn whose hours cannot be read`).toBeNull();
  if (played.keysMayHold) return;
  const home: Span = sent[0] ?? diary;
  expect([standsAt(), width()], `${where(played)} — with nothing asked, the bar is not at its booking's hours (${hoursOf(home)})`)
    .toEqual([pxOf(home.startsAt), pxOf(home.endsAt) - pxOf(home.startsAt)]);
}

/** The rules, after a step. Returns whether a time has been sent, which ends the sequence. */
function check(played: Played): boolean {
  checkSent(played);
  checkPlace(played);
  return sent.length > 0;
}

/** A pointer's move kept inside the day: neither edge of the bar is carried to within an hour of the strip's ends,
 *  past which the hours are another day's. The move is turned round, or left out where neither way fits. */
function withinTheDay(dx: number): number {
  const left = standsAt();
  const right = left + width();
  const fits = (by: number): boolean => left + by >= PX_PER_HOUR && right + by <= 23 * PX_PER_HOUR;
  return fits(dx) ? dx : fits(-dx) ? -dx : 0;
}
/** An arrow kept inside the day, the same way. */
function arrowWithinTheDay(key: BarKey): BarKey {
  if (key === "ArrowRight" && standsAt() + width() > 900) return "ArrowLeft";
  if (key === "ArrowLeft" && standsAt() < 60) return "ArrowRight";
  return key;
}

/** What goes before an input: the keys go where it needs them, and a time is typed in the field. */
function ready(input: Input): void {
  switch (input.kind) {
    case "press":
      return;
    case "key":
      act(() => { bar().focus(); });
      return;
    case "type":
      act(() => { field().focus(); });
      fireEvent.change(field(), { target: { value: input.text } });
      return;
    case "escape":
      act(() => { (input.from === "bar" ? bar() : field()).focus(); });
      return;
  }
}

/** The input itself. `drawn` says that everything asked so far is drawn (it is not, in the moment after the spring's
 *  last frame). Returns whether the bar took a press. */
function give(played: Played, input: Input, drawn: boolean): boolean {
  switch (input.kind) {
    case "press": {
      const element = input.grip === "middle" ? bar() : screen.getByTestId(`when-ribbon-handle-${input.grip}`);
      const id = played.nextPointer;
      played.nextPointer += 1;
      const down = createEvent.pointerDown(element, { pointerId: id, clientX: input.x });
      fireEvent(element, down);
      const taken = down.defaultPrevented;
      played.hand = { id, element, x: input.x, taken };
      // Taking the bar by hand ends an hour held from the keys.
      if (taken) played.keysMayHold = false;
      return taken;
    }
    case "key": {
      if (input.key === "Enter") {
        // What the bar shows as Enter is pressed on it is what the person aimed at; with nothing asked and the bar at
        // rest, the Enter surely ends an hour held.
        played.aimed.add(shownHours());
        if (drawn && question() === null && vi.getTimerCount() === 0) played.keysMayHold = false;
        fireEvent.keyDown(bar(), { key: "Enter", code: "Enter" });
        return false;
      }
      const key = arrowWithinTheDay(input.key);
      played.keysMayHold = true;
      fireEvent.keyDown(bar(), { key, code: key });
      return false;
    }
    case "type": {
      const form = field().closest("form");
      if (form === null) throw new Error("the time field stands in no form");
      const named = TYPED.find(([text]) => text === input.text)?.[1] ?? null;
      if (named !== null) played.aimed.add(named);
      if (READ_AND_CLEAR.has(input.text)) played.keysMayHold = false;
      fireEvent.submit(form);
      return false;
    }
    case "escape": {
      const target = input.from === "bar" ? bar() : field();
      fireEvent.keyDown(target, { key: "Escape", code: "Escape" });
      return false;
    }
  }
}

/** One frame of the spring, and what React then has to draw. */
function frame(): void {
  act(() => { vi.advanceTimersToNextFrame(); });
}
/** Frames until the ribbon asks for no more: the spring is at rest. */
function toRest(played: Played): void {
  for (let count = 0; vi.getTimerCount() > 0; count += 1) {
    if (count > 1_200) throw new Error(`${where(played)} — the bar was still moving after twenty seconds`);
    frame();
  }
}

/** A press with everything drawn. (I1): taken with no question drawn, and never from under one. */
function press(played: Played, input: Input): void {
  const asked = question() !== null;
  const taken = give(played, input, true);
  if (asked) expect(taken, `${where(played)} — a press took the bar from under its question`).toBe(false);
  else expect(taken, `${where(played)} — a press of the bar was refused with nothing asked and nothing sent: the ribbon is locked`).toBe(true);
}

/** An input in the moment after the spring's last frame, before React has drawn what that frame asked. (I1) for a
 *  press there: it is taken unless that frame asked a question or sent a time. */
function inTheMoment(played: Played, input: Input): void {
  ready(input);
  const moment = { came: false, taken: false };
  for (let count = 0; !moment.came; count += 1) {
    if (count > 1_200) throw new Error(`${where(played)} — the bar was still moving after twenty seconds`);
    act(() => {
      vi.advanceTimersToNextFrame();
      if (vi.getTimerCount() > 0) return;
      moment.came = true;
      moment.taken = give(played, input, false);
    });
  }
  if (input.kind !== "press") return;
  if (question() !== null || sent.length > 0) {
    expect(moment.taken, `${where(played)} — a press took the bar in the moment its question was asked, or its time sent`).toBe(false);
  } else {
    expect(moment.taken, `${where(played)} — a press of the bar was refused with nothing asked and nothing sent: the ribbon is locked`).toBe(true);
  }
}

/** A colleague moves the booking, staying clear of the breakfast and well inside the day; the ribbon reads it. */
async function colleagueMoves(played: Played, shiftMinutes: number): Promise<void> {
  const start = Date.parse(diary.startsAt);
  const end = Date.parse(diary.endsAt);
  let shift = shiftMinutes * 60_000;
  if (start + shift < Date.parse(at("10:00")) || start + shift > Date.parse(at("15:00"))) shift = -shift;
  diary.startsAt = new Date(start + shift).toISOString();
  diary.endsAt = new Date(end + shift).toISOString();
  const reads = diary.reads;
  act(() => { live.refetch?.(); });
  // It ends any question, any hour held and any pull: the bar shows the booking's new hours, and the ribbon has read.
  await until(
    () => diary.reads > reads && (bar().getAttribute("aria-label") ?? "").includes(hoursOf(diary)) && screen.queryByText("Refreshing event times…") === null,
    () => `${where(played)} — after a colleague's change the bar does not show the booking's new hours (${hoursOf(diary)}), or the ribbon is still reading`,
  );
  await turn();
  played.keysMayHold = false;
  played.aimed.clear();
  if (played.hand !== null) played.hand.taken = false;
}

async function play(played: Played, step: Step): Promise<void> {
  switch (step.kind) {
    case "press":
      press(played, step);
      return;
    case "key":
    case "type":
    case "escape":
      ready(step);
      give(played, step, true);
      return;
    case "move": {
      const hand = played.hand;
      if (hand === null) return;
      hand.x += hand.taken ? withinTheDay(step.dx) : step.dx;
      fireEvent.pointerMove(hand.element, { pointerId: hand.id, clientX: hand.x });
      return;
    }
    case "release": {
      const hand = played.hand;
      if (hand === null) return;
      // What the bar shows under the hand as it is let go is what the person aimed at.
      if (hand.taken) played.aimed.add(shownHours());
      fireEvent.pointerUp(hand.element, { pointerId: hand.id, clientX: hand.x });
      played.hand = null;
      return;
    }
    case "cancel": {
      const hand = played.hand;
      if (hand === null) return;
      fireEvent.pointerCancel(hand.element, { pointerId: hand.id });
      played.hand = null;
      return;
    }
    case "frames":
      for (let count = 0; count < step.count; count += 1) frame();
      return;
    case "rest":
      toRest(played);
      return;
    case "moment":
      inTheMoment(played, step.input);
      return;
    case "answer": {
      const button = answerButton(step.yes);
      if (button === null || button.disabled) return;
      if (step.yes) played.yes = askedHours();
      // A click with no pointer's press in it: the keys' Enter on the button, which answers at once.
      fireEvent.click(button);
      return;
    }
    case "colleague":
      await colleagueMoves(played, step.shiftMinutes);
      return;
  }
}

/** The end of a sequence: the pointer let go, the bar at rest, any question answered "Leave it", any write answered
 *  as moved; and then a press must be taken. */
async function finish(played: Played): Promise<void> {
  played.log.push("| at the end:");
  await play(played, { kind: "release" });
  toRest(played);
  check(played);
  const no = sent.length === 0 ? answerButton(false) : null;
  if (no !== null) {
    played.log.push("Leave-it");
    fireEvent.click(no);
    toRest(played);
    check(played);
  }
  const answer = owed.shift();
  if (answer !== undefined) {
    played.log.push("the-write-is-answered");
    const reads = diary.reads;
    answer();
    await until(
      () => diary.reads > reads && screen.queryByText("Saving event times…") === null && screen.queryByText("Refreshing event times…") === null,
      () => `${where(played)} — the write was answered, and the ribbon is still saving or reading`,
    );
    await turn();
    check(played);
  }
  played.log.push("press");
  press(played, { kind: "press", grip: "middle", x: 500 });
  await play(played, { kind: "cancel" });
  toRest(played);
  check(played);
}

async function sweep(seed: number): Promise<void> {
  const kind: Kind = seed % 4 === 0 ? "hold" : "ink";
  diary.kind = kind;
  render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><WhenRibbon /></MemoryRouter>);
  await until(() => screen.queryByTestId("when-ribbon-ingot") !== null, () => `seed ${String(seed)}: the ribbon did not open`);
  await turn();
  const played: Played = { seed, kind, log: [], hand: null, nextPointer: 1, keysMayHold: false, aimed: new Set(), yes: null, judged: 0 };
  check(played);
  for (const step of sequence(seed, kind)) {
    played.log.push(describeStep(step));
    played.yes = null;
    await play(played, step);
    if (check(played)) break;
  }
  played.yes = null;
  await finish(played);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  linked.phases = apiDefaultPhases(EVENT);
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000ff", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Test User" });
  useEditorStore.setState({ spaceId: ROOM, configId: CONFIG, venueId: VENUE });
  diary.kind = "ink";
  diary.startsAt = at("12:00");
  diary.endsAt = at("16:00");
  diary.reads = 0;
  sent.length = 0;
  owed.length = 0;
  getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => {
    diary.reads += 1;
    return Promise.resolve({
      venueId: VENUE,
      range: { from, to },
      rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
      entries: [
        entry(SELF, "Chamber dinner", diary.startsAt, diary.endsAt, diary.kind, EVENT),
        entry(OTHER, "Breakfast", at("07:00"), at("10:00"), "ink", null),
      ],
      conflicts: { conflicts: [], checks: {
        inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      } },
      turnaroundRules: [],
    });
  });
  // A time sent is kept, and its answer owed: answered, the booking has moved there, and the calendar says so.
  bookingWriteMock.mockImplementation((_id: string, span: Span) => new Promise<object>((resolve) => {
    sent.push({ startsAt: span.startsAt, endsAt: span.endsAt });
    owed.push(() => {
      diary.startsAt = span.startsAt;
      diary.endsAt = span.endsAt;
      resolve({});
    });
  }));
  moveMock.mockImplementation(() => new Promise(() => undefined));
  getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const mock of [getCalendarMock, bookingWriteMock, moveMock, getPhaseGraphMock]) mock.mockReset();
  live.refetch = null;
  useEditorStore.setState({ spaceId: null, configId: null, venueId: null });
  useAuthStore.getState().logout();
});

describe("the When ribbon's question about a move, swept over seeded sequences of what a person and the page can do", () => {
  it.each(SEEDS)("seed %i: never locked, home when nothing is asked, and nothing sent that was not aimed at and asked", async (seed) => {
    await sweep(seed);
  });
});
