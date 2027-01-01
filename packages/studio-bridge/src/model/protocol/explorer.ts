import { isUnderWay } from "../../core/protocol/phase.js";
import { wrongIn, type Seen } from "./account.js";
import { World, type ModelPage, type Move, type Setting } from "./world.js";

// ---------------------------------------------------------------------------
// Every order of the things that can happen next, breadth first, so that the
// first fault found has the shortest story.
// ---------------------------------------------------------------------------

export interface Found { readonly what: string; readonly story: readonly string[] }
export interface Explored {
  readonly states: number;
  readonly deepest: number;
  /** Whether nothing was left to look at within the depth asked for. */
  readonly whole: boolean;
  readonly wrong: readonly Found[];
  /** Of the pages' states, and of what they know of a send, how many worlds showed each: a search that never met a clash has proven nothing about one. */
  readonly met: Readonly<Record<string, number>>;
}

export interface Limits {
  readonly depth: number;
  readonly states?: number;
  /** Stops at the first fault. */
  readonly first?: boolean;
  /** Left alone, does it end? Asked of one world in this many. */
  readonly endsEvery?: number;
  /** What has happened before the search begins, by its moves' names: what takes many steps to come to is looked at from there on. */
  readonly since?: readonly string[];
}

export function explore(setting: Setting, { depth, states = Number.POSITIVE_INFINITY, first = true, endsEvery = 25, since = [] }: Limits, judge: (seen: Seen) => readonly string[] = wrongIn): Explored {
  const parents: number[] = [-1];
  const labels: string[] = [["the plan is opened", ...since].join(", ")];
  const storyOf = (from: number): readonly string[] => {
    const story: string[] = [];
    for (let at = from; at >= 0; at = parents[at] ?? -1) story.unshift(labels[at] ?? "");
    return story;
  };
  const start = since.reduce(following, new World(setting));
  const seen = new Set([start.key()]);
  const wrong: Found[] = [];
  const met: Record<string, number> = {};
  let frontier: { readonly world: World; readonly at: number }[] = [{ world: start, at: 0 }];
  let deepest = 0;
  for (; deepest < depth && frontier.length > 0 && seen.size < states; deepest += 1) {
    const next: typeof frontier = [];
    for (const { world, at } of frontier) {
      if (seen.size >= states) break;
      for (const move of world.moves()) {
        const then = after(world, move);
        const key = then.key();
        if (seen.has(key)) continue;
        seen.add(key);
        parents.push(at);
        labels.push(move.label);
        const here = parents.length - 1;
        for (const name of then.pages.flatMap(namesOf)) met[name] = (met[name] ?? 0) + 1;
        const ends = here % endsEvery === 0 ? stuck(then) : null;
        for (const what of [...judge(then.seen()), ...(ends === null ? [] : [ends])]) wrong.push({ what, story: storyOf(here) });
        if (wrong.length > 0 && first) return { states: seen.size, deepest: deepest + 1, whole: false, wrong, met };
        next.push({ world: then, at: here });
      }
    }
    frontier = next;
  }
  return { states: seen.size, deepest, whole: frontier.length === 0, wrong, met };
}

function namesOf({ state: { phase, cause, send } }: ModelPage): readonly string[] {
  return [`${phase} ${cause ?? ""}`.trim(), ...(send === null ? [] : [`send: ${send.step}${send.why === null ? "" : ` ${send.why}`}${send.unsaid ? ", not known" : ""}`])];
}

function following(world: World, label: string): World {
  const move = world.moves().find((one) => one.label === label);
  if (move === undefined) throw new Error(`"${label}" cannot happen here, only ${world.moves().map((one) => one.label).join("; ")}`);
  return after(world, move);
}

export function after(world: World, move: Move): World {
  const then = world.copy();
  move.run(then);
  then.quiet();
  return then;
}

/** What a page may come to rest at with work still owed: each waits for the person, and says so. */
const WAITS_FOR_SOMEBODY = ["signed-out", "sign-in-or-not-found", "no-access", "gone", "refused", "words-in-doubt", "too-large", "saving-not-open"];

/** The next thing a world does with nobody at it and a network that answers, or false when it has come to rest. */
function goesOn(world: World): boolean {
  if (world.post()) return true;
  const answered = world.wire.findIndex((message) => message.answer !== null);
  if (answered >= 0) world.deliver(answered);
  else if (world.wire.length > 0) world.arrive(0);
  else {
    const working = world.pages.find((page) => page.tasks.length > 0);
    const due = world.pages.filter(({ asleep }) => !asleep).flatMap(({ id, state }) => (["quiet", "latest", "retry", "asked"] as const).filter((timer) => state.timers[timer] !== undefined && !state.ended).map((timer) => ({ id, timer })))[0];
    if (working !== undefined) world.finish(working.id);
    else if (due !== undefined) world.ring(due.id, due.timer);
    // The two minutes of a send go by last, when nothing else is left to wait for. A page that sleeps hears nothing of them.
    else if (world.waitsLong() && world.pages.some(({ asleep, state }) => !asleep && state.timers.send !== undefined)) world.twoMinutesOn();
    else return false;
  }
  return true;
}

/** With no lock to be had, a page looks once a minute for what a closed one left owed; and one that waits asks whether the tab that sends is still there. */
function aMinuteOn(world: World): void {
  world.minuteOn();
  for (const { id, state } of world.pages) if (state.sender !== "held" && state.timers.state !== undefined) world.ring(id, "state");
}

/** 5. It ends: left alone, every page comes to rest, saved or saying what it waits for, and never at "Saving". Answers what is wrong, or null. */
export function stuck(from: World): string | null {
  const world = from.copy();
  // A page that sleeps holds nobody up; and once it is woken it comes to rest itself.
  const held = comesToRest(world);
  if (held !== null) return held;
  const sleepers = world.pages.filter(({ asleep }) => asleep);
  for (const { id } of sleepers) world.wakes(id);
  return (sleepers.length === 0 ? null : comesToRest(world)) ?? saysWhoseItIs(world);
}

/** Within the minute every page has heard whose the plan is, however late a claim arrived there. */
function saysWhoseItIs(world: World): string | null {
  if (world.setting.secret === undefined) return null;
  for (const { id, state, asleep } of world.pages) if (!asleep && state.visible && state.timers.state !== undefined) world.ring(id, "state");
  return comesToRest(world) ?? world.pages.filter(({ state, over, asleep }) => state.started && state.visible && !state.ended && over === null && !asleep).map((page) => world.restsWrong(page)).find((what) => what !== null) ?? null;
}

function comesToRest(world: World): string | null {
  world.quiet();
  for (let minute = 0; minute < 3; minute += 1) {
    for (let turn = 0; turn < 80 && goesOn(world); turn += 1) world.quiet();
    aMinuteOn(world);
    world.quiet();
  }
  let turns = 0;
  for (; turns < 80 && goesOn(world); turns += 1) world.quiet();
  if (turns === 80) return "ends: left alone, it goes on and on";
  for (const { id, state, asleep } of world.pages) {
    // What is on a page that nobody looks at is not read by anybody.
    if (!state.started || state.ended || asleep || !state.visible) continue;
    const rests = state.phase !== "saving" && state.phase !== "opening" && (state.phase !== "not-saved" || WAITS_FOR_SOMEBODY.includes(state.cause ?? ""));
    if (isUnderWay(state.send)) return `ends: page ${String(id)} is left at a send that is under way`;
    if (!rests) return `ends: page ${String(id)} is left at ${state.phase}${state.cause === null ? "" : ` (${state.cause})`}`;
  }
  return null;
}
