import { PLANNER_ROOM_CROSSFADE_SECONDS, plannerLiveGraph, putHallImpulse, type PlannerGraph, type PlannerRoomWet } from "./sound-registry.js";
import type { Stereo } from "./set-down/tail.js";

// ---------------------------------------------------------------------------
// The planner graph's reverbs, as the set-down driver sets them (R147): the
// room's tail on the room bus, kept built to play again and cross-faded
// (R62), and the hall's impulse once the set-down Worker has rendered it.
// Only the lazy driver uses them, so they load with it, not with every
// planner (R172). The graph and its lifecycle are the registry's.
// ---------------------------------------------------------------------------

/** How many room tails a context keeps built: a placement and its undo, and a room returned to (R147). */
const PLANNER_ROOM_TAILS_KEPT = 3;
/** The tail before is let go this long after a new one comes in, once its fade is done (R62). */
export const PLANNER_ROOM_RELEASE_SECONDS = 0.15;

/**
 * The rate the planner's hall impulse is wanted at, or null: before the first
 * gesture, or once the hall has one. The set-down driver asks its Worker for
 * it (R147).
 */
export function plannerHallWanted(): number | null {
  const live = plannerLiveGraph();
  if (live === null || live.graph.hallConvolver !== null) return null;
  return live.context.sampleRate;
}

/**
 * Puts the hall's impulse, rendered in the set-down Worker, behind the hall
 * bus (R147). False before the first gesture, at another rate than the
 * context's, or once the hall has one.
 */
export function setPlannerHallImpulse(samples: Float32Array, sampleRate: number): boolean {
  const live = plannerLiveGraph();
  if (live === null) return false;
  const { context, graph } = live;
  if (sampleRate !== context.sampleRate || graph.hallConvolver !== null || samples.length === 0) return false;
  putHallImpulse(graph, samples, context.state === "running");
  return true;
}

/**
 * Puts a room's tail on the room bus. One built before on this context under
 * the same key is played again, with no new convolver (R147); a new one is
 * built, and the context keeps the last three. The tail playing fades out over
 * 0.1 s while this one fades in, each from where its fade stands, so no swap
 * steps (R62, R147); the old one stops being fed once its fade is over. While
 * the context is not running nothing rings and its clock has stopped, so the
 * swap is at once. False before the first gesture, or for a tail at another
 * rate than the context's (a ConvolverNode takes no other): the room keeps the
 * tail it has.
 */
export function setPlannerRoomTail(tail: Stereo, key: string): boolean {
  const live = plannerLiveGraph();
  if (live === null) return false;
  const { context, graph } = live;
  if (tail.sampleRate !== context.sampleRate) return false;
  let wet = graph.tails.get(key);
  if (wet === undefined) {
    const buffer = context.createBuffer(2, tail.left.length, tail.sampleRate);
    buffer.getChannelData(0).set(tail.left);
    buffer.getChannelData(1).set(tail.right);
    const convolver = context.createConvolver();
    convolver.normalize = false;
    convolver.buffer = buffer;
    const fade = context.createGain();
    fade.gain.value = 0;
    convolver.connect(fade);
    fade.connect(graph.master);
    const now = context.currentTime;
    wet = { convolver, fade, key, ramp: { from: 0, to: 0, start: now, end: now }, fed: false };
  }
  playRoomWet(graph, wet);
  return true;
}

/**
 * Plays again the room tail this context built under `key`, as
 * setPlannerRoomTail would put it, with no render and no new convolver
 * (R147). False when it has none: before the first gesture, or a tail it
 * never built or has let go.
 */
export function reusePlannerRoomTail(key: string): boolean {
  const live = plannerLiveGraph();
  if (live === null) return false;
  const wet = live.graph.tails.get(key);
  if (wet === undefined) return false;
  playRoomWet(live.graph, wet);
  return true;
}

/**
 * Takes the room's tail off the room bus, so a set-down sent there is dry
 * until the next tail is put on: at every change of room, as the set-down
 * driver asks (fix-1 Minor 4). A tail that may be ringing fades out over the
 * cross-fade's 0.1 s from where it stands (R62, R147); while the context is
 * not running it goes at once. It stays built, to play again. Nothing before
 * the first gesture, or with no tail on the bus.
 */
export function clearPlannerRoomTail(): void {
  const live = plannerLiveGraph();
  if (live === null) return;
  const { graph } = live;
  const old = graph.wet;
  if (old === null) return;
  graph.wet = null;
  fadeRoomWet(graph, old, 0);
}

/** Makes `wet` the room's tail, the one playing fading out, and keeps it as the most recently played. */
function playRoomWet(graph: PlannerGraph, wet: PlannerRoomWet): void {
  graph.tails.delete(wet.key);
  graph.tails.set(wet.key, wet);
  const old = graph.wet;
  if (old !== wet) {
    graph.wet = wet;
    if (!wet.fed) {
      graph.room.connect(wet.convolver);
      wet.fed = true;
    }
    fadeRoomWet(graph, wet, 1);
    if (old !== null) fadeRoomWet(graph, old, 0);
  }
  letGoOfRoomTails(graph);
}

/** A tail's fade level at `at` on the context's clock, from its last ramp. */
function roomWetLevel(wet: PlannerRoomWet, at: number): number {
  const { from, to, start, end } = wet.ramp;
  if (at >= end) return to;
  if (at <= start) return from;
  return from + ((to - from) * (at - start)) / (end - start);
}

/**
 * Fades a tail to `to`: over the cross-fade from the level it has now on a
 * clock that runs, with no step (R147), or at once on one that does not. One
 * faded out stops being fed once its fade is over on the context's clock.
 */
function fadeRoomWet(graph: PlannerGraph, wet: PlannerRoomWet, to: number): void {
  const { context } = graph;
  const now = context.currentTime;
  const param = wet.fade.gain;
  param.cancelScheduledValues(now);
  if (context.state !== "running") {
    param.value = to;
    wet.ramp = { from: to, to, start: now, end: now };
    if (to === 0) unfeedRoomWet(graph, wet);
    return;
  }
  const from = roomWetLevel(wet, now);
  const end = now + PLANNER_ROOM_CROSSFADE_SECONDS;
  param.setValueAtTime(from, now);
  param.linearRampToValueAtTime(to, end);
  wet.ramp = { from, to, start: now, end };
  if (to === 0) window.setTimeout(() => { unfeedWhenFaded(graph, wet); }, PLANNER_ROOM_RELEASE_SECONDS * 1000);
}

/** Stops feeding a tail faded out once its fade is over on the context's clock, unless it plays again meanwhile. */
function unfeedWhenFaded(graph: PlannerGraph, wet: PlannerRoomWet): void {
  if (graph.wet === wet || wet.ramp.to !== 0) return;
  const { context } = graph;
  const leftMs = (wet.ramp.end - context.currentTime) * 1000;
  if (context.state === "running" && leftMs > 0) {
    window.setTimeout(() => { unfeedWhenFaded(graph, wet); }, leftMs);
    return;
  }
  unfeedRoomWet(graph, wet);
  letGoOfRoomTails(graph);
}

/** The room bus no longer feeds `wet`; it rings out what it had, into its fade at 0. */
function unfeedRoomWet(graph: PlannerGraph, wet: PlannerRoomWet): void {
  if (!wet.fed) return;
  graph.room.disconnect(wet.convolver);
  wet.fed = false;
}

/** Lets go of the least recently played tails past three, among those no longer fed (R147). */
function letGoOfRoomTails(graph: PlannerGraph): void {
  for (const [key, wet] of graph.tails) {
    if (graph.tails.size <= PLANNER_ROOM_TAILS_KEPT) return;
    if (wet === graph.wet || wet.fed) continue;
    graph.tails.delete(key);
    wet.convolver.disconnect();
    wet.fade.disconnect();
  }
}
