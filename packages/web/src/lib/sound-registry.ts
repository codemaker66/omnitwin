import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isUnownedRequest, type VenueRequest } from "@omnitwin/types";
import {
  PLANNER_SOUND_MIN_GAP_MS,
  PLANNER_SOUND_RECIPES,
  varyRecipe,
  type PlannerSoundId,
  type PlannerSoundRecipe,
  type PlannerSoundSet,
  type PlannerSoundVariation,
} from "./planner-sound-recipes.js";
import { dbToGain, renderHallImpulse, renderPlannerSound } from "./planner-sound-render.js";
import { reportAsync } from "./report-async.js";
import { SetDownFatigue } from "./set-down/fatigue.js";
import type { Stereo } from "./set-down/tail.js";
import type { AudioClock } from "./set-down/timing.js";

// ---------------------------------------------------------------------------
// The sound registry: every sound Venviewer can make, in one place.
//
// Callers: WhenRibbon.tsx (createSnapTick and the tick preference),
// ChimeToggle.tsx and RequestsProvider.tsx (the arrival chime),
// pages/LandingPage.tsx with ContemplationAct.tsx (room tone), and the
// planner's chrome (components/planner-chrome/, the planner palette). The toolbar
// tick and click players have no caller in the app today; they are kept as
// they were in lib/toolbar-sounds.ts. No other source file may make sound
// (sound-registry.test.ts scans the source for Web Audio and audio elements,
// with the convener's recorded narration as its one named exception). This
// replaces lib/toolbar-sounds.ts, components/requests/arrival-chime.ts,
// components/editor/cockpit/when-ribbon-tick.ts and pages/landing/useRoomTone.ts.
//
// Sound is opt-in (goal 01 section 5), but for the planner's Quiet set, which
// Blake's decision D1 turns on by default; even that waits for the first
// deliberate gesture. Each entry below names one sound, says how a person
// turns it on, and where that choice is kept. Every
// sound is played through `admit`, which refuses an id that is not listed
// here, so a new sound cannot slip in without being registered and without
// the opt-in being stated. Audio off loses nothing: no sound here is the only
// signal for anything; the words and the rings on the page carry the meaning.
// ---------------------------------------------------------------------------

export type SoundOptIn =
  /** Muted when the page loads; a control unmutes it for this page only. */
  | "session-toggle"
  /**
   * A choice kept on this device: off until the person turns it on, except the
   * planner's palette, which starts at Quiet (PLANNER_SOUND_DEFAULT_MODE, D1).
   */
  | "device-toggle";

export interface SoundDefinition {
  readonly label: string;
  readonly optIn: SoundOptIn;
  /** localStorage key for a device-level choice; null when nothing is kept. */
  readonly storageKey: string | null;
}

export const CHIME_STORAGE_KEY = "venviewer.chime-on-arrivals";
export const TICK_PREFERENCE_KEY = "venviewer.when-ribbon.tick";
/** The planner's Off · Quiet · Full, kept on this device (T-671, spec section 9). */
export const PLANNER_SOUND_STORAGE_KEY = "venviewer.planner-sound";
export const PLANNER_SOUND_LEVEL_KEY = "venviewer.planner-sound-level";

export const SOUND_REGISTRY = {
  "toolbar-tick": { label: "Toolbar arc tick", optIn: "session-toggle", storageKey: null },
  "toolbar-click": { label: "Toolbar activation click", optIn: "session-toggle", storageKey: null },
  "arrival-chime": { label: "Arrival chime on the requests board", optIn: "device-toggle", storageKey: CHIME_STORAGE_KEY },
  "snap-tick": { label: "When ribbon quarter-hour tick", optIn: "device-toggle", storageKey: TICK_PREFERENCE_KEY },
  "room-tone": { label: "Room tone on the landing page", optIn: "session-toggle", storageKey: null },
  // The planner's palette: every one chosen together, Off · Quiet · Full, on this device.
  "planner-set-down": { label: "Planner: a piece set down in the room", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-refuse": { label: "Planner: a placement refused", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-cue": { label: "Planner: the hour crossing an act", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-horizon": { label: "Planner: the sun crossing the horizon", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-send": { label: "Planner: sent, confirmed", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-present": { label: "Planner: the evening begins", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-act": { label: "Planner: a new act while the evening plays", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-lift": { label: "Planner: a piece picked up", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-snap": { label: "Planner: a piece locking to a guide", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-measure": { label: "Planner: a measurement pinned", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
  "planner-hour": { label: "Planner: the dragged hour crossing a whole hour", optIn: "device-toggle", storageKey: PLANNER_SOUND_STORAGE_KEY },
} as const satisfies Readonly<Record<string, SoundDefinition>>;

export type SoundId = keyof typeof SOUND_REGISTRY;

export function isRegisteredSound(id: string): id is SoundId {
  return Object.prototype.hasOwnProperty.call(SOUND_REGISTRY, id);
}

export interface SoundAttempt {
  readonly id: string;
  readonly admitted: boolean;
}

const attemptListeners = new Set<(attempt: SoundAttempt) => void>();

/** Watch every attempt to play a sound, admitted or refused. Used by tests. */
export function subscribeSoundAttempts(listener: (attempt: SoundAttempt) => void): () => void {
  attemptListeners.add(listener);
  return () => { attemptListeners.delete(listener); };
}

/**
 * The one gate. Returns true only for a registered id; an unknown id makes no
 * sound and is reported to watchers as refused.
 */
function admit(id: string): id is SoundId {
  const admitted = isRegisteredSound(id);
  for (const listener of [...attemptListeners]) listener({ id, admitted });
  return admitted;
}

/**
 * Ask to play a sound by id. Only the ids in SOUND_REGISTRY are accepted; the
 * return value says whether the id was admitted (not whether the device had
 * audio). The named players below are how the app makes each sound.
 */
export function requestSound(id: string): boolean {
  return admit(id);
}

function deviceStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

// --- Toolbar ticks (muted until the page unmutes them) ---------------------

let toolbarMuted = true;
let toolbarCtx: AudioContext | null = null;

function toolbarContext(): AudioContext | null {
  if (toolbarMuted) return null;
  if (toolbarCtx === null) {
    try {
      toolbarCtx = new AudioContext();
    } catch {
      return null;
    }
  }
  return toolbarCtx;
}

/** Toggle global mute for toolbar sounds. Returns new muted state. */
export function toggleToolbarMute(): boolean {
  toolbarMuted = !toolbarMuted;
  return toolbarMuted;
}

/** Returns true if toolbar sounds are muted. */
export function isToolbarMuted(): boolean {
  return toolbarMuted;
}

/** Set toolbar sound mute state directly. */
export function setToolbarMuted(value: boolean): void {
  toolbarMuted = value;
}

/**
 * A short pitched tick, used for the arc open and close stagger.
 *
 * @param frequency  Base frequency in Hz (800-1300 range).
 * @param delay      Delay in seconds before playing.
 * @param volume     Gain (0-1), default very low.
 */
export function playTick(frequency: number, delay: number = 0, volume: number = 0.04): void {
  if (!admit("toolbar-tick")) return;
  const ctx = toolbarContext();
  if (ctx === null) return;

  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(frequency, now);

  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(volume, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.05);
}

/** Ascending tick series for arc opening; each tool a step higher. */
export function playArcOpenSound(count: number, staggerMs: number = 40): void {
  const baseFreq = 800;
  const step = 100;
  for (let i = 0; i < count; i++) {
    playTick(baseFreq + i * step, (i * staggerMs) / 1000);
  }
}

/** Descending tick series for arc closing (reverse order, slightly faster). */
export function playArcCloseSound(count: number, staggerMs: number = 35): void {
  const baseFreq = 800;
  const step = 100;
  for (let i = 0; i < count; i++) {
    const toolIndex = count - 1 - i;
    playTick(baseFreq + toolIndex * step, (i * staggerMs) / 1000);
  }
}

/**
 * A crisp activation click, a short transient at a tool-specific pitch.
 *
 * @param toolIndex  Tool position in arc (0-4), maps to pitch.
 */
export function playActivationClick(toolIndex: number): void {
  if (!admit("toolbar-click")) return;
  const ctx = toolbarContext();
  if (ctx === null) return;

  const now = ctx.currentTime;
  const freq = 2000 + toolIndex * 400;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = "square";
  osc.frequency.setValueAtTime(freq, now);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.5, now + 0.04);

  gain.gain.setValueAtTime(0.06, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.05);
}

// --- The arrival chime (goal 19 S4; opt-in, per device) --------------------
//
// One plain bell when a request lands that nobody owns and that this person
// did not raise, and one when a request is escalated to this administrator;
// never on a tick, never repeated. The AudioContext is made inside the
// toggle's own press, because browsers unlock audio on a gesture. Sound is
// not motion: reduced motion does not silence it.

const chimeListeners = new Set<() => void>();
let chimeCtx: AudioContext | null = null;

/** Whether this device chimes on arrivals. Off until somebody turns it on. */
export function isChimeEnabled(): boolean {
  try {
    return deviceStorage()?.getItem(CHIME_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function setChimeEnabled(value: boolean): void {
  try {
    deviceStorage()?.setItem(CHIME_STORAGE_KEY, value ? "true" : "false");
  } catch {
    // A full or blocked store: the setting lives for this page only.
  }
  for (const listener of [...chimeListeners]) listener();
}

export function subscribeChime(listener: () => void): () => void {
  chimeListeners.add(listener);
  return () => { chimeListeners.delete(listener); };
}

function chimeContext(): AudioContext | null {
  if (chimeCtx !== null) return chimeCtx;
  if (typeof AudioContext === "undefined") return null;
  try {
    chimeCtx = new AudioContext();
  } catch {
    return null;
  }
  return chimeCtx;
}

/** Make the context inside a gesture, so the chimes that come later may play. */
export function unlockChime(): void {
  const ctx = chimeContext();
  if (ctx !== null && ctx.state === "suspended") void ctx.resume();
}

/**
 * One plain bell, about 400 ms: a fundamental and a soft fifth above it,
 * each fading as a struck bell does. Returns false when the chime is off or
 * the device cannot play, so a caller can tell a silence from a chime.
 */
export function playArrivalChime(): boolean {
  if (!isChimeEnabled()) return false;
  if (!admit("arrival-chime")) return false;
  const ctx = chimeContext();
  if (ctx === null) return false;
  const now = ctx.currentTime;
  for (const [frequency, peak, seconds] of [[880, 0.12, 0.42], [1320, 0.05, 0.3]] as const) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, now);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + seconds);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(now);
    oscillator.stop(now + seconds + 0.02);
  }
  return true;
}

// WHICH ARRIVALS CHIME is a pure decision over two snapshots, so "once per
// arrival" is a fact about data rather than a hope about a timer: a request
// chimes when it is first seen, and an escalation when escalatedAt first
// appears, and the first snapshot after mount chimes for nothing at all.

/** The last snapshot as the policy remembers it: request id to escalatedAt. */
export type ChimeMemory = ReadonlyMap<string, string | null>;

export interface ChimeDecision {
  /** Requests that landed since the last snapshot, unowned, not this person's own ask. */
  readonly arrivals: readonly string[];
  /** Requests escalated to this administrator since the last snapshot. */
  readonly escalations: readonly string[];
}

export function rememberForChime(requests: readonly VenueRequest[]): ChimeMemory {
  return new Map(requests.map((request) => [request.id, request.escalatedAt]));
}

/**
 * Pure: which of the requests in a fresh snapshot chime for this person. The
 * first snapshot after mount (no memory yet) chimes for nothing, so opening
 * the board on a busy afternoon is silent; a request already known chimes
 * only when it is newly escalated and this person is an administrator; a
 * request both new and escalated chimes once, as an arrival.
 */
export function chimeWorthy(
  previous: ChimeMemory | null,
  current: readonly VenueRequest[],
  me: { readonly id: string; readonly role: string },
): ChimeDecision {
  if (previous === null) return { arrivals: [], escalations: [] };
  const arrivals: string[] = [];
  const escalations: string[] = [];
  for (const request of current) {
    if (!previous.has(request.id)) {
      if (isUnownedRequest(request) && request.requestedByUserId !== me.id) arrivals.push(request.id);
      continue;
    }
    if (me.role === "admin" && request.escalatedAt !== null && previous.get(request.id) === null) {
      escalations.push(request.id);
    }
  }
  return { arrivals, escalations };
}

/** Test seam: forget the audio context between cases. */
export function __resetChimeForTests(): void {
  chimeCtx = null;
}

// --- The When ribbon snap tick (goal 19 S6; opt-in, per device) ------------
// A soft tick each time the bar's landing snaps to a new quarter hour. Off
// until the person turns it on, remembered on this device only, and never on
// the Diary board: the ribbon is the one place a hand is on the clock.

type PreferenceStore = Pick<Storage, "getItem" | "setItem">;

export function readTickPreference(store: PreferenceStore | null = deviceStorage()): boolean {
  try {
    return store?.getItem(TICK_PREFERENCE_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeTickPreference(on: boolean, store: PreferenceStore | null = deviceStorage()): void {
  try {
    store?.setItem(TICK_PREFERENCE_KEY, on ? "on" : "off");
  } catch {
    // A private window or a full store: the choice lasts for this page only.
  }
}

/** The smallest slice of Web Audio the tick needs, structurally, so a test
 *  can stand in without a cast and a real AudioContext still fits. */
export interface TickParam {
  readonly setValueAtTime: (value: number, startTime: number) => unknown;
  readonly exponentialRampToValueAtTime: (value: number, endTime: number) => unknown;
}
export interface TickOscillator {
  type: OscillatorType;
  readonly frequency: TickParam;
  connect(destination: object): unknown;
  readonly start: (when?: number) => void;
  readonly stop: (when?: number) => void;
}
export interface TickGain {
  readonly gain: TickParam;
  connect(destination: object): unknown;
}
export interface TickAudio {
  readonly currentTime: number;
  readonly destination: object;
  readonly state: AudioContextState;
  readonly createOscillator: () => TickOscillator;
  readonly createGain: () => TickGain;
  readonly resume: () => Promise<void>;
}

function defaultTickAudio(): TickAudio | null {
  if (typeof AudioContext === "undefined") return null;
  return new AudioContext();
}

/**
 * A player whose first call creates the audio context (a drag is a gesture,
 * so the browser allows it). About 40 ms of a quiet triangle wave at 1.2 kHz
 * with a fast exponential fall: a tick, not a beep.
 */
export function createSnapTick(audioFactory: () => TickAudio | null = defaultTickAudio): () => void {
  let audio: TickAudio | null | undefined;
  return () => {
    if (!admit("snap-tick")) return;
    if (audio === undefined) audio = audioFactory();
    if (audio === null) return;
    if (audio.state === "suspended") void audio.resume();
    const at = audio.currentTime;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(1200, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.05, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.045);
  };
}

// --- Room tone: the acoustic of the empty hall, synthesised ----------------
//
// No audio asset ships with the page. On the first toggle we build the sound
// from nodes: looped brown noise (the air of a large room) through a low-pass
// at 220 Hz (stone walls swallow the highs), a high-pass at 40 Hz (no rumble),
// and a 0.07 Hz LFO breathing 20 % across the master gain. Volume is
// deliberately low: room tone is felt, not heard. OFF by default, never
// autoplay, fades in and out over about 1.2 s, and suspends the AudioContext
// when silent so no thread runs for a muted page.

const TONE_VOLUME = 0.055;
const FADE_SECONDS = 1.2;

interface ToneGraph {
  readonly context: AudioContext;
  readonly master: GainNode;
}

function buildToneGraph(): ToneGraph {
  const context = new AudioContext();

  // Two seconds of brown noise, looped. Brown (integrated white) reads as
  // air-in-a-large-volume rather than static.
  const sampleRate = context.sampleRate;
  const buffer = context.createBuffer(1, sampleRate * 2, sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i += 1) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.5;
  }

  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;

  const lowpass = context.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 220;

  const highpass = context.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 40;

  // The hall breathes: a very slow LFO swings the tone gain by 20 %.
  const breath = context.createGain();
  breath.gain.value = 1;
  const lfo = context.createOscillator();
  lfo.frequency.value = 0.07;
  const lfoDepth = context.createGain();
  lfoDepth.gain.value = 0.2;
  lfo.connect(lfoDepth);
  lfoDepth.connect(breath.gain);

  const master = context.createGain();
  master.gain.value = 0;

  source.connect(lowpass);
  lowpass.connect(highpass);
  highpass.connect(breath);
  breath.connect(master);
  master.connect(context.destination);

  source.start();
  lfo.start();

  return { context, master };
}

export interface RoomTone {
  /** False when the environment has no Web Audio (toggle hidden). */
  readonly supported: boolean;
  readonly playing: boolean;
  readonly toggle: () => void;
}

export function useRoomTone(): RoomTone {
  const supported =
    typeof window !== "undefined" && typeof window.AudioContext === "function";
  const [playing, setPlaying] = useState<boolean>(false);
  const graphRef = useRef<ToneGraph | null>(null);
  // Pending fade-out suspend; cleared when a toggle-on supersedes it so a
  // stale timeout can never mute a tone the visitor just re-enabled.
  const suspendTimerRef = useRef<number | null>(null);

  const toggle = useCallback((): void => {
    if (!supported) {
      return;
    }
    if (!admit("room-tone")) return;
    if (graphRef.current === null) {
      try {
        graphRef.current = buildToneGraph();
      } catch {
        return; // Audio blocked by the environment: stay silent, stay calm.
      }
    }
    const { context, master } = graphRef.current;
    const now = context.currentTime;
    master.gain.cancelScheduledValues(now);
    if (suspendTimerRef.current !== null) {
      window.clearTimeout(suspendTimerRef.current);
      suspendTimerRef.current = null;
    }
    if (playing) {
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
      suspendTimerRef.current = window.setTimeout(() => {
        suspendTimerRef.current = null;
        // Suspend only if still silent when the fade lands.
        if (graphRef.current !== null) {
          void graphRef.current.context.suspend();
        }
      }, FADE_SECONDS * 1000 + 50);
      setPlaying(false);
    } else {
      void context.resume();
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(TONE_VOLUME, now + FADE_SECONDS);
      setPlaying(true);
    }
  }, [supported, playing]);

  useEffect(() => {
    return () => {
      if (suspendTimerRef.current !== null) {
        window.clearTimeout(suspendTimerRef.current);
        suspendTimerRef.current = null;
      }
      if (graphRef.current !== null) {
        void graphRef.current.context.close();
        graphRef.current = null;
      }
    };
  }, []);

  return { supported, playing, toggle };
}

// --- The planner's palette (T-671, spec section 9; per device) ---------------
//
// Ten short sounds for the planner, in two sets (lib/planner-sound-recipes.ts), and the set-down:
// Quiet plays the set-downs, the refusal, the cue and the four rare moments
// (the horizon, Send, Present, an act); Full adds the small sounds of the hand.
// The speaker in the chrome's utilities chooses Off, Quiet or Full and a level,
// kept on this device; Shift M mutes and unmutes, the master falling away over
// 30 ms. Quiet by default (Blake's decision D1, 25 Oct 2026, held in
// PLANNER_SOUND_DEFAULT_MODE alone), armed only by the first deliberate gesture,
// and Off once someone chooses it. The planner scene's PlannerSoundReceipt arms
// the engine at the first press, release or key anywhere in the planner, and
// nothing does before that.
//
// Each sound is rendered from its recipe by lib/planner-sound-render.ts and
// played as exactly those samples (the bus's 6 kHz low-pass is in the render):
// one gain per sound, the master, and a limiter at −12 dB (ratio 12, attack
// 3 ms, release 120 ms) with a trim after it that takes back the makeup gain a
// DynamicsCompressorNode adds to everything (+6.6 dB here, measured in
// Chromium), so the palette's levels are what plays and the limiter only
// limits. The rare moments also pass through a synthesised hall,
// 14 dB under the dry sound before their own send level. One context, made
// inside the first deliberate gesture. It runs only while it may sound: 20 s
// after it was made or last resumed (by a gesture, a play or a drop's wake)
// with no sound, it is suspended; turning sound Off suspends it once the
// master's 30 ms fade is done, and the planner leaving suspends it (R119). A
// gesture, a play, a wake or sound turned back on resumes it.
// Nothing plays when Off, before a gesture or in a hidden tab; a sound waits at
// least 45 ms after itself (longer where its recipe says), no more than eight
// play in a second, and a burst keeps only its first three within 250 ms.
//
// A piece set down is not a recipe. The set-down engine (lib/set-down/) renders
// each landing at unit gain (R57) for its piece, the surfaces under its feet,
// the ear and the room, and beginSetDownBatch admits a landing's voices as one
// decision of the policy, counted as up to eight plays. Each voice is a stereo
// source through its level (the cascade's step, eased by up to 3 dB after a
// long session, R26), a dry gain for its distance into the master, and a send
// into the room bus that distance never scales (R58). The room bus feeds the
// room's own tail on a convolver of its own (setPlannerRoomTail), cross-faded
// over 0.1 s when the room or its dressing changes (R62); the palette's hall is
// untouched. No voice starts before the limiter has run 0.25 s (R63): each
// is held to its own aim or 0.25 s on the context's clock, whichever is later
// (R140), or R113's stagger after a voice of its batch that started, so no two
// start together (R142); one that finds the context suspended waits for it to
// resume and starts on the resumed clock. Every voice carries its deadline, its slot + 45 ms on the
// page's clock, and its frame's lead (R118, R132): one whose committed start,
// less that lead, would come after its deadline, for the resume, the
// limiter's warm-up or a late voice before it, is dropped and logged, never
// played out of step. A suspension stops every sound not yet ended (R133). Arming
// asks for the "ambient" audio session where the browser has one, and
// ?soundtap=1 keeps window.__venSoundTap: a log of every voice played or
// missed, with its slot, deadline, contact and start (R129), and a recorder
// on the master.

export type PlannerSoundMode = "off" | "quiet" | "full";

/** Quiet by default, armed only by the first deliberate gesture (Blake's D1, 25 Oct 2026). */
export const PLANNER_SOUND_DEFAULT_MODE: PlannerSoundMode = "quiet";
export const PLANNER_SOUND_DEFAULT_LEVEL = 0.6;

export const PLANNER_SOUND_MAX_PER_SECOND = 8;
export const PLANNER_SOUND_BURST_WINDOW_MS = 250;
export const PLANNER_SOUND_BURST_LIMIT = 3;
export const PLANNER_SOUND_SILENCE_SUSPEND_MS = 20_000;
export const PLANNER_SOUND_MUTE_FADE_SECONDS = 0.03;
const PLANNER_HALL_WET_DB = -14;

/** The limiter (spec 9): a hard knee at −12 dB, ratio 12, attack 3 ms, release 120 ms. */
export const PLANNER_LIMITER = { thresholdDb: -12, ratio: 12, attackSeconds: 0.003, releaseSeconds: 0.12 } as const;

/**
 * The makeup gain a hard-knee DynamicsCompressorNode adds to every signal (Web
 * Audio API, the compressor's processing: the inverse of the curve's gain at
 * 0 dBFS, to the power 0.6). For the planner's limiter it is +6.6 dB, which
 * Chromium 147 measures as 6.5999 dB under the threshold.
 */
export function limiterMakeupDb(thresholdDb: number, ratio: number): number {
  const fullRangeDb = thresholdDb + (0 - thresholdDb) / ratio;
  return -0.6 * fullRangeDb;
}

/**
 * A new compressor's detector starts from nothing, so for its first 125 ms it
 * holds a sound down (−6.8 dB at the start, measured). Offline renders start
 * each sound this long after the context, as a live one would play, and no
 * set-down starts before it (R63).
 */
export const PLANNER_LIMITER_WARMUP_SECONDS = 0.25;
/** A new room tail fades in over this while the one before it fades out (R62). */
export const PLANNER_ROOM_CROSSFADE_SECONDS = 0.1;
/** The tail before is let go this long after a new one comes in, once its fade is done (R62). */
export const PLANNER_ROOM_RELEASE_SECONDS = 0.15;

export interface PlannerSoundSettings {
  readonly mode: PlannerSoundMode;
  /** The master, 0 to 1. */
  readonly level: number;
}

function isPlannerSoundMode(value: string | null): value is PlannerSoundMode {
  return value === "off" || value === "quiet" || value === "full";
}

function readPlannerSoundSettings(): PlannerSoundSettings {
  const store = deviceStorage();
  let mode: PlannerSoundMode = PLANNER_SOUND_DEFAULT_MODE;
  let level = PLANNER_SOUND_DEFAULT_LEVEL;
  try {
    const keptMode = store?.getItem(PLANNER_SOUND_STORAGE_KEY) ?? null;
    if (isPlannerSoundMode(keptMode)) mode = keptMode;
    const keptLevel = Number(store?.getItem(PLANNER_SOUND_LEVEL_KEY) ?? Number.NaN);
    if (Number.isFinite(keptLevel)) level = Math.min(1, Math.max(0, keptLevel));
  } catch {
    // A private window or a blocked store: the defaults, for this page.
  }
  return { mode, level };
}

let plannerSettings: PlannerSoundSettings | null = null;
/** The last audible choice, so Shift M brings back what was muted. */
let plannerLastAudible: Exclude<PlannerSoundMode, "off"> = "quiet";
const plannerListeners = new Set<() => void>();

export function getPlannerSoundSettings(): PlannerSoundSettings {
  plannerSettings ??= readPlannerSoundSettings();
  return plannerSettings;
}

export function subscribePlannerSound(listener: () => void): () => void {
  plannerListeners.add(listener);
  return () => { plannerListeners.delete(listener); };
}

function keepPlannerSoundSettings(next: PlannerSoundSettings): void {
  plannerSettings = next;
  try {
    deviceStorage()?.setItem(PLANNER_SOUND_STORAGE_KEY, next.mode);
    deviceStorage()?.setItem(PLANNER_SOUND_LEVEL_KEY, String(next.level));
  } catch {
    // Kept for this page only.
  }
  for (const listener of [...plannerListeners]) listener();
}

/** The planner's sound settings, for the speaker. */
export function usePlannerSoundSettings(): PlannerSoundSettings {
  return useSyncExternalStore(subscribePlannerSound, getPlannerSoundSettings, getPlannerSoundSettings);
}

// The rules a sound must pass, kept apart from the audio so they can be tested
// against a clock of their own.

export type PlannerSoundRefusal = "off" | "not-in-set" | "not-armed" | "hidden" | "too-soon" | "too-many" | "burst";

export interface PlannerSoundGate {
  readonly mode: PlannerSoundMode;
  readonly armed: boolean;
  readonly hidden: boolean;
  readonly nowMs: number;
}

/** Everything the policy rules on: the palette's recipes, and the set-down the engine renders. */
export type PlannerPolicyId = PlannerSoundId | "planner-set-down";

interface PlannerSoundRule {
  readonly set: PlannerSoundSet;
  /** The least time between two plays of it. */
  readonly gapMs: number;
}

/** A set-down is in the quiet set and waits the palette's least gap after itself. */
const SET_DOWN_RULE: PlannerSoundRule = { set: "quiet", gapMs: PLANNER_SOUND_MIN_GAP_MS };

function ruleFor(id: PlannerPolicyId): PlannerSoundRule {
  return id === "planner-set-down" ? SET_DOWN_RULE : PLANNER_SOUND_RECIPES[id];
}

export class PlannerSoundPolicy {
  private readonly lastPlayed = new Map<PlannerPolicyId, number>();
  private played: number[] = [];

  decide(id: PlannerPolicyId, gate: PlannerSoundGate): PlannerSoundRefusal | "play" {
    const rule = ruleFor(id);
    if (gate.mode === "off") return "off";
    if (gate.mode === "quiet" && rule.set === "full") return "not-in-set";
    if (!gate.armed) return "not-armed";
    if (gate.hidden) return "hidden";
    const last = this.lastPlayed.get(id);
    if (last !== undefined && gate.nowMs - last < Math.max(rule.gapMs, PLANNER_SOUND_MIN_GAP_MS)) return "too-soon";
    this.played = this.played.filter((at) => gate.nowMs - at < 1000);
    if (this.played.length >= PLANNER_SOUND_MAX_PER_SECOND) return "too-many";
    const inBurst = this.played.filter((at) => gate.nowMs - at < PLANNER_SOUND_BURST_WINDOW_MS).length;
    if (inBurst >= PLANNER_SOUND_BURST_LIMIT) return "burst";
    return "play";
  }

  record(id: PlannerPolicyId, nowMs: number, count = 1): void {
    this.lastPlayed.set(id, nowMs);
    for (let i = 0; i < count; i += 1) this.played.push(nowMs);
  }

  /** Charges one play to the eight a second at page time `atMs`, as a set-down voice really starts there (R148). */
  charge(atMs: number): void {
    this.played.push(atMs);
  }

  /** Takes back one charge made at page time `atMs`: a set-down stopped before it began never played (R148, R174). */
  release(atMs: number): void {
    const at = this.played.indexOf(atMs);
    if (at >= 0) this.played.splice(at, 1);
  }

  /** How many more may play in the second up to `nowMs`: eight, less those already in it. */
  playsLeftThisSecond(nowMs: number): number {
    let recent = 0;
    for (const at of this.played) if (nowMs - at < 1000) recent += 1;
    return Math.max(0, PLANNER_SOUND_MAX_PER_SECOND - recent);
  }
}

// The audio itself. The context and its graph exist only once someone has
// chosen sound and made a deliberate gesture.

/** A room's tail built on the context: its convolver and the fade after it. */
interface PlannerRoomWet {
  readonly convolver: ConvolverNode;
  readonly fade: GainNode;
  readonly key: string;
  /** The fade's last ramp, so its level can be read at any moment of the context's clock (R147). */
  ramp: { readonly from: number; readonly to: number; readonly start: number; readonly end: number };
  /** The room bus feeds it: only the tail playing, and one still fading out. */
  fed: boolean;
}

interface PlannerGraph {
  readonly context: BaseAudioContext;
  readonly master: GainNode;
  readonly dry: GainNode;
  readonly hall: GainNode;
  /** The hall's convolver, once its impulse has come from the set-down Worker (R147); null until then. */
  hallConvolver: ConvolverNode | null;
  /** The room bus: every set-down's send, into the current room tail. */
  readonly room: GainNode;
  /** The room tail now playing, null until the first arrives. */
  wet: PlannerRoomWet | null;
  /** The room tails built on this context, by key, the most recently played last: kept to play again (R147). */
  readonly tails: Map<string, PlannerRoomWet>;
}

/** How many room tails a context keeps built: a placement and its undo, and a room returned to (R147). */
const PLANNER_ROOM_TAILS_KEPT = 3;

type PlannerContextFactory = () => AudioContext | null;

const defaultPlannerContextFactory: PlannerContextFactory = () => {
  if (typeof AudioContext === "undefined") return null;
  try {
    return new AudioContext({ latencyHint: "interactive" });
  } catch {
    return null;
  }
};

interface PlannerLive {
  readonly context: AudioContext;
  readonly graph: PlannerGraph;
}

let plannerContextFactory: PlannerContextFactory = defaultPlannerContextFactory;
let plannerLive: PlannerLive | null = null;
let plannerPolicy = new PlannerSoundPolicy();
let plannerSilenceTimer: number | null = null;
const plannerBufferCache = new Map<string, AudioBuffer>();
/** Set-downs heard in the last five minutes, for the ear's fatigue (R26). */
let plannerFatigue = new SetDownFatigue();
/** The resume under way, so every wake and play waits on the same one. */
let plannerResuming: Promise<void> | null = null;
/** Every sound started on the context and not yet ended: stopped before any suspension (R133). */
const plannerSources = new Set<AudioScheduledSourceNode>();
/**
 * Each set-down among them: its start on the context's clock, its charge to the eight a second (R148), and its tap
 * entry, kept only while the tap is on (R174).
 */
const setDownSources = new Map<AudioScheduledSourceNode, { readonly at: number; readonly chargedMs: number; readonly entry: VenSoundTapEntry | null }>();
/** A suspension still settling: Safari and Firefox keep the state "running" until it has (N6). */
let plannerSuspending: Promise<void> | null = null;
/** How many arming surfaces are mounted: the context is suspended when the last one goes (N5). */
let plannerArmingMounts = 0;
/** The last arming surface has unmounted: the planner was left, and the context is to stay suspended (R151). */
let plannerLeft = false;
/** Each voice waiting for the context to run, by the cancel of its expiry (R155). */
const plannerWaitingExpiries = new Set<() => void>();
const plannerArmedListeners = new Set<(sampleRate: number) => void>();

/**
 * The graph: the master through the limiter, a dry bus, the hall bus and the
 * room bus. The hall's convolver is built from `hallImpulse` when one is given
 * (an offline render); a live graph gets its impulse from the set-down Worker
 * later (setPlannerHallImpulse), so arming renders none on the main thread
 * (R147).
 */
function buildPlannerGraph(context: BaseAudioContext, level: number, hallImpulse: Float32Array | null): PlannerGraph {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = PLANNER_LIMITER.thresholdDb;
  limiter.ratio.value = PLANNER_LIMITER.ratio;
  limiter.attack.value = PLANNER_LIMITER.attackSeconds;
  limiter.release.value = PLANNER_LIMITER.releaseSeconds;
  limiter.knee.value = 0;
  // The compressor's own makeup gain, taken back.
  const trim = context.createGain();
  trim.gain.value = dbToGain(-limiterMakeupDb(PLANNER_LIMITER.thresholdDb, PLANNER_LIMITER.ratio));
  limiter.connect(trim);
  trim.connect(context.destination);
  const master = context.createGain();
  master.gain.value = level;
  master.connect(limiter);
  const dry = context.createGain();
  dry.connect(master);
  const hall = context.createGain();
  // The room bus feeds nothing until a room's tail arrives (setPlannerRoomTail).
  const room = context.createGain();
  const graph: PlannerGraph = { context, master, dry, hall, hallConvolver: null, room, wet: null, tails: new Map() };
  if (hallImpulse !== null) putHallImpulse(graph, hallImpulse, false);
  return graph;
}

/** Puts the hall's impulse behind the hall bus, faded in over the cross-fade when the clock runs, so nothing steps (R147). */
function putHallImpulse(graph: PlannerGraph, impulse: Float32Array, fadeIn: boolean): void {
  const { context } = graph;
  const buffer = context.createBuffer(1, impulse.length, context.sampleRate);
  buffer.getChannelData(0).set(impulse);
  const convolver = context.createConvolver();
  convolver.normalize = false;
  convolver.buffer = buffer;
  const wet = context.createGain();
  const level = dbToGain(PLANNER_HALL_WET_DB);
  if (fadeIn) {
    const now = context.currentTime;
    wet.gain.setValueAtTime(0, now);
    wet.gain.linearRampToValueAtTime(level, now + PLANNER_ROOM_CROSSFADE_SECONDS);
  } else {
    wet.gain.value = level;
  }
  convolver.connect(wet);
  wet.connect(graph.master);
  graph.hall.connect(convolver);
  graph.hallConvolver = convolver;
}

/**
 * The rate the planner's hall impulse is wanted at, or null: before the first
 * gesture, or once the hall has one. The set-down driver asks its Worker for
 * it (R147).
 */
export function plannerHallWanted(): number | null {
  if (plannerLive === null || plannerLive.graph.hallConvolver !== null) return null;
  return plannerLive.context.sampleRate;
}

/**
 * Puts the hall's impulse, rendered in the set-down Worker, behind the hall
 * bus (R147). False before the first gesture, at another rate than the
 * context's, or once the hall has one.
 */
export function setPlannerHallImpulse(samples: Float32Array, sampleRate: number): boolean {
  if (plannerLive === null) return false;
  const { context, graph } = plannerLive;
  if (sampleRate !== context.sampleRate || graph.hallConvolver !== null || samples.length === 0) return false;
  putHallImpulse(graph, samples, context.state === "running");
  return true;
}

function plannerBuffer(context: BaseAudioContext, recipe: PlannerSoundRecipe, cacheKey: string | null, seed: number): AudioBuffer {
  const key = cacheKey === null ? null : `${cacheKey}@${String(context.sampleRate)}`;
  const kept = key === null ? undefined : plannerBufferCache.get(key);
  if (kept !== undefined) return kept;
  const samples = renderPlannerSound(recipe, { sampleRate: context.sampleRate, seed });
  const buffer = context.createBuffer(1, samples.length, context.sampleRate);
  buffer.getChannelData(0).set(samples);
  if (key !== null) plannerBufferCache.set(key, buffer);
  return buffer;
}

/** Starts one sound on the graph at `atSeconds`, `levelDb` above or below its recipe. */
function startPlannerSound(graph: PlannerGraph, recipe: PlannerSoundRecipe, atSeconds: number, levelDb: number, cacheKey: string | null, seed: number): void {
  const { context } = graph;
  const source = context.createBufferSource();
  source.buffer = plannerBuffer(context, recipe, cacheKey, seed);
  const gain = context.createGain();
  gain.gain.value = dbToGain(levelDb);
  source.connect(gain);
  gain.connect(graph.dry);
  let send: GainNode | null = null;
  if (recipe.hallSendDb !== null) {
    send = context.createGain();
    send.gain.value = dbToGain(recipe.hallSendDb);
    gain.connect(send);
    send.connect(graph.hall);
  }
  source.onended = () => {
    plannerSources.delete(source);
    source.disconnect();
    gain.disconnect();
    send?.disconnect();
  };
  source.start(atSeconds);
  if (plannerLive?.graph === graph) plannerSources.add(source);
}

/** Suspends the context `afterMs` from now if it is running then: 20 s of silence by default (R119). */
function restartPlannerSilenceTimer(afterMs = PLANNER_SOUND_SILENCE_SUSPEND_MS, then: () => void = suspendPlannerContext): void {
  if (plannerSilenceTimer !== null) window.clearTimeout(plannerSilenceTimer);
  plannerSilenceTimer = window.setTimeout(() => {
    plannerSilenceTimer = null;
    then();
  }, afterMs);
}

/**
 * Stops every sound started on the context and not yet ended (R133). A
 * set-down stopped before it began gives back its charge to the eight a
 * second, so it refuses no later voice (R148, R174), and with the tap on it
 * is marked on it (R174).
 */
function stopPlannerSources(): void {
  const nowSeconds = plannerLive?.context.currentTime ?? Number.POSITIVE_INFINITY;
  for (const source of plannerSources) {
    const setDown = setDownSources.get(source);
    if (setDown !== undefined && setDown.at > nowSeconds) {
      plannerPolicy.release(setDown.chargedMs);
      if (setDown.entry !== null) setDown.entry.stoppedBeforeStartPerfMs = performance.now();
    }
    try {
      source.stop();
    } catch {
      // Ended already: nothing to stop.
    }
  }
  plannerSources.clear();
  setDownSources.clear();
}

/**
 * Suspends the context, and lets go of the silence timer. Every sound not yet
 * ended is stopped first: a clock suspended with a voice still scheduled would
 * play its rest at the next resume, in step with nothing (R133). It suspends
 * whatever the state reads but closed: a resume or a start still settling
 * reads "suspended", and Safari's interruption "interrupted", and a
 * suspension asked then must hold once they settle (control messages run in
 * order; R151). A browser that refuses is let go (N1).
 */
function suspendPlannerContext(): void {
  if (plannerSilenceTimer !== null) window.clearTimeout(plannerSilenceTimer);
  plannerSilenceTimer = null;
  if (plannerLive === null || plannerLive.context.state === "closed") return;
  stopPlannerSources();
  const suspending: Promise<void> = plannerLive.context.suspend().catch(letGo).finally(() => {
    if (plannerSuspending !== suspending) return;
    plannerSuspending = null;
    // A resume that landed after it leaves the context running: held to what is wanted again (R151).
    holdPlannerIntent();
  });
  plannerSuspending = suspending;
}

/** The convolvers that may ring: the hall, and each room tail fed or fading out (R153). */
function plannerRingingConvolvers(graph: PlannerGraph): ConvolverNode[] {
  const ringing = [...graph.tails.values()].filter((wet) => wet.fed).map((wet) => wet.convolver);
  return graph.hallConvolver === null ? ringing : [...ringing, graph.hallConvolver];
}

/**
 * How long the room's tail and the hall ring after their last sound, ms: the
 * longest impulse on the graph's convolvers, 0 with none.
 */
function plannerRingMs(): number {
  if (plannerLive === null) return 0;
  let seconds = 0;
  for (const convolver of plannerRingingConvolvers(plannerLive.graph)) {
    const { buffer } = convolver;
    if (buffer !== null) seconds = Math.max(seconds, buffer.length / buffer.sampleRate);
  }
  return Math.ceil(seconds * 1000);
}

/**
 * Off's and the planner-leaving suspension (R119): every sound is stopped now,
 * and the context suspended once the room's tail and the hall have rung out
 * under it, so no ring frozen by the suspension plays at the next resume
 * (R153). With nothing ringing it is suspended at once.
 */
function suspendPlannerAfterRing(): void {
  if (plannerLive === null) return;
  stopPlannerSources();
  const ringMs = plannerRingMs();
  if (ringMs > 0) restartPlannerSilenceTimer(ringMs);
  else suspendPlannerContext();
}

/**
 * Holds a context that runs to what is wanted (R151): suspended while sound is
 * Off or the planner is left, unless that suspension is already on its way;
 * otherwise under the 20 s silence rule. Heard when a resume or a start
 * settles and whenever the context is seen running (a state change, a read of
 * its clock), as when an interruption ends by itself; never while a
 * suspension is still on its way.
 */
function holdPlannerIntent(): void {
  if (plannerLive?.context.state !== "running" || plannerSuspending !== null) return;
  if (getPlannerSoundSettings().mode === "off" || plannerLeft) {
    if (plannerSilenceTimer === null) suspendPlannerAfterRing();
  } else if (plannerSilenceTimer === null) {
    restartPlannerSilenceTimer();
  }
}

/** A resume or a suspension the browser refuses: the context keeps the state it has, and the next gesture tries again (N1). */
function letGo(): void {
  // Nothing to do.
}

/**
 * Resumes the context if it is not running. One that still reads "running"
 * while a suspension settles (Safari and Firefox flip the state only then) is
 * resumed once it has, unless sound is Off by then (N6). True when it resumes.
 */
function resumePlannerSoon(context: AudioContext): boolean {
  if (context.state === "running" && plannerSuspending === null) return false;
  void resumePlannerContext(context, true).catch(letGo);
  return true;
}

/** Off's suspension waits this long after the mode changes: the master's 30 ms fade, and a margin for it to land. */
const PLANNER_OFF_SUSPEND_MS = PLANNER_SOUND_MUTE_FADE_SECONDS * 1000 + 50;

/** The one piece of the Audio Session API the planner uses (Safari 16.4+). */
interface AudioSessionLike {
  type: string;
}

function isAudioSession(value: unknown): value is AudioSessionLike {
  return typeof value === "object" && value !== null && "type" in value;
}

/**
 * Asks for the "ambient" audio session where the browser has one: the
 * planner's sounds then follow the phone's silent switch and mix with what
 * else is playing, rather than taking over the device's audio.
 */
function askForAmbientAudioSession(): void {
  if (typeof navigator === "undefined" || !("audioSession" in navigator)) return;
  const session: unknown = navigator.audioSession;
  if (!isAudioSession(session)) return;
  try {
    session.type = "ambient";
  } catch {
    // A browser that refuses the type keeps its own; the sounds still play.
  }
}

/**
 * Called inside a deliberate gesture (a press, a release or a key): makes the
 * context, so later sounds may play, or resumes it. Nothing is made or resumed
 * while sound is Off. When the context is made, its listeners hear its rate (a
 * room's tail is rendered at it). A context made or resumed here is suspended
 * again after 20 s with no sound (R119); a gesture on a running context leaves
 * its timer as it is.
 */
export function armPlannerSound(): boolean {
  const { mode, level } = getPlannerSoundSettings();
  if (mode === "off") return false;
  if (plannerLive === null) {
    const context = plannerContextFactory();
    if (context === null) return false;
    const graph = buildPlannerGraph(context, level, null);
    plannerLive = { context, graph };
    // A new context's clock starts again at 0: a new epoch, so no batch keeps an anchor from an earlier context.
    plannerEpoch += 1;
    plannerContextRan = context.state === "running";
    context.onstatechange = observePlannerContext;
    askForAmbientAudioSession();
    if (soundTapWanted()) installSoundTap(context, graph.master);
    restartPlannerSilenceTimer();
    for (const listener of [...plannerArmedListeners]) tellArmedListener(listener, context.sampleRate);
  }
  // Suspended, or Safari's "interrupted" (a call took the audio): the gesture resumes it. A touch's press is not yet
  // the page's activation, so a context made there may wait for the release, which arms again (R118); the context
  // runs, and the limiter's 0.25 s warm-up passes, from the first gesture the browser lets it start on.
  if (resumePlannerSoon(plannerLive.context)) restartPlannerSilenceTimer();
  return true;
}

/**
 * Hears the context's sample rate once: when the first gesture makes the
 * context, or, when it is made already, at once and synchronously, inside this
 * call, so a listener added after arming still learns the rate. A listener
 * that throws is reported and stays subscribed, and the unsubscribe is always
 * returned.
 */
export function subscribePlannerSoundArmed(listener: (sampleRate: number) => void): () => void {
  plannerArmedListeners.add(listener);
  if (plannerLive !== null) tellArmedListener(listener, plannerLive.context.sampleRate);
  return () => { plannerArmedListeners.delete(listener); };
}

/**
 * Tells one armed listener the rate. One that throws is reported, never
 * swallowed, and stops neither arming nor the other listeners nor its own
 * subscribe call, as the landings' listeners are shielded (R86): the error goes
 * to the page's error reporting, or is thrown again on a microtask where there
 * is none.
 */
function tellArmedListener(listener: (sampleRate: number) => void, sampleRate: number): void {
  try {
    listener(sampleRate);
  } catch (error: unknown) {
    reportAsync(error);
  }
}

/**
 * The gestures that arm the planner's sound. A touch's pointerdown is not the
 * page's activation, so a context made there starts suspended; its release
 * (pointerup, or touchend where there are no pointer events) is, and arms it
 * again, so the context runs from the first touch's release (R118).
 */
const PLANNER_ARMING_EVENTS = ["pointerdown", "pointerup", "touchend", "keydown"] as const;

/** Keys that do nothing alone: Shift M's Shift must not arm before M, which may turn sound Off (R136). */
const PLANNER_MODIFIER_KEYS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta"]);

/**
 * While mounted, the first press, release or key anywhere arms the planner's
 * sound; a modifier key alone does not (R136). When the last arming surface
 * unmounts (the planner left), its context is suspended until the next
 * gesture (R119, N5).
 */
export function usePlannerSoundArming(): void {
  useEffect(() => {
    const arm = (event: Event): void => {
      if (event instanceof KeyboardEvent && PLANNER_MODIFIER_KEYS.has(event.key)) return;
      armPlannerSound();
    };
    for (const type of PLANNER_ARMING_EVENTS) window.addEventListener(type, arm, { capture: true });
    plannerArmingMounts += 1;
    if (plannerLeft) {
      plannerLeft = false;
      // Back before the leave's suspension: the context runs on under the silence rule, unless sound is Off.
      if (plannerSilenceTimer !== null && getPlannerSoundSettings().mode !== "off") restartPlannerSilenceTimer();
    }
    return () => {
      for (const type of PLANNER_ARMING_EVENTS) window.removeEventListener(type, arm, { capture: true });
      plannerArmingMounts -= 1;
      if (plannerArmingMounts > 0) return;
      plannerLeft = true;
      suspendPlannerAfterRing();
    };
  }, []);
}

function fadeMasterTo(target: number): void {
  if (plannerLive === null) return;
  const { context, graph } = plannerLive;
  const now = context.currentTime;
  graph.master.gain.cancelScheduledValues(now);
  graph.master.gain.setValueAtTime(graph.master.gain.value, now);
  graph.master.gain.linearRampToValueAtTime(target, now + PLANNER_SOUND_MUTE_FADE_SECONDS);
}

/**
 * Chooses Off, Quiet or Full. Off fades the master out over 30 ms and then
 * suspends the context; a mode back on fades it in and resumes the context, to
 * be suspended again after 20 s with no sound (R119).
 */
export function setPlannerSoundMode(mode: PlannerSoundMode): void {
  const current = getPlannerSoundSettings();
  if (current.mode === mode) return;
  if (mode !== "off") plannerLastAudible = mode;
  keepPlannerSoundSettings({ ...current, mode });
  fadeMasterTo(mode === "off" ? 0 : current.level);
  if (plannerLive === null) return;
  if (mode === "off") {
    restartPlannerSilenceTimer(PLANNER_OFF_SUSPEND_MS, suspendPlannerAfterRing);
    return;
  }
  resumePlannerSoon(plannerLive.context);
  restartPlannerSilenceTimer();
}

export function setPlannerSoundLevel(level: number): void {
  const current = getPlannerSoundSettings();
  const clamped = Math.min(1, Math.max(0, level));
  keepPlannerSoundSettings({ ...current, level: clamped });
  if (current.mode !== "off") fadeMasterTo(clamped);
}

/** Shift M: mute, or bring back what was muted. Returns the mode now. */
export function togglePlannerSoundMute(): PlannerSoundMode {
  const { mode } = getPlannerSoundSettings();
  if (mode === "off") {
    setPlannerSoundMode(plannerLastAudible);
  } else {
    plannerLastAudible = mode;
    setPlannerSoundMode("off");
  }
  return getPlannerSoundSettings().mode;
}

function plannerSoundHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/**
 * Play one of the planner's sounds. Returns whether it played: false when the
 * id is not registered, sound is off or this sound is not in the chosen set,
 * nothing has armed it, the tab is hidden, or a rate rule holds it back.
 */
export function playPlannerSound(id: PlannerSoundId, variation: PlannerSoundVariation = {}): boolean {
  if (!admit(id)) return false;
  const { mode } = getPlannerSoundSettings();
  const graph = plannerLive?.graph ?? null;
  const nowMs = performance.now();
  const verdict = plannerPolicy.decide(id, { mode, armed: graph !== null, hidden: plannerSoundHidden(), nowMs });
  if (verdict !== "play" || graph === null || plannerLive === null) return false;
  const { context } = plannerLive;
  // Suspended, or Safari's "interrupted" (a call took the audio): the play resumes it.
  resumePlannerSoon(context);
  const at = context.currentTime;
  const recipe = PLANNER_SOUND_RECIPES[id];
  let played = recipe;
  let cacheKey: string | null = id;
  if (variation.pitchScale !== undefined || variation.glide !== undefined) {
    played = varyRecipe(recipe, variation);
    cacheKey = null;
  }
  startPlannerSound(graph, played, at, variation.levelDb ?? 0, cacheKey, Math.floor(Math.random() * 0xffffffff));
  plannerPolicy.record(id, nowMs);
  restartPlannerSilenceTimer();
  return true;
}

// --- Set-downs, through the room (T-700) ------------------------------------
//
// The set-down engine renders each landing; the driver in the scene (Task 14b)
// hands the renders over here, so this file stays the one that makes sound.

/** One set-down to play: the engine's render and where it sits in the room. */
export interface SetDownVoice {
  /** A unit-gain SetDownRender (R57): the distance is directGain's alone. */
  readonly render: Stereo & { readonly onsetSeconds: number };
  /**
   * Context seconds (setDownStartTime). A voice aimed inside the limiter's
   * first 0.25 s is held to 0.25 s, on its own (R63, R140), and no voice starts
   * within R113's stagger of another of its batch (R142).
   */
  readonly startAt: number;
  /** The cascade's step, dB; the registry adds the session's fatigue (R26). */
  readonly levelDb: number;
  /** directPath's gain, on the voice's dry gain only (R57, R11). */
  readonly directGain: number;
  /** RoomState.send, never scaled by distance (R58). */
  readonly send: number;
  /**
   * Page time (performance.now()) by which it must start, ms: the end of the
   * main-view render that drew its piece + 45 ms (R80, R118, R164 (4)). One
   * that cannot start by then, because its clock has not run again or the
   * limiter's warm-up would hold it past it, is dropped and logged, never
   * played out of step. The gate takes nothing off for its frame's lead: the
   * drawn render's end comes before its frame is shown (R164).
   */
  readonly deadlinePerfMs: number;
  /**
   * Its frame's lead, ms: the wait that has its onset heard as its drawn
   * frame is shown (set-down/timing.ts frameLeadFor), never more than that
   * frame's present delay. Logged on the tap; since R164 it is no longer taken
   * off the voice's lateness, which is its start against its deadline.
   */
  readonly frameLeadMs: number;
  /** What the tap logs about the voice (?soundtap=1). */
  readonly tap?: SetDownVoiceTap;
}

/**
 * Which render a voice played (Task 14b): its exact render, ready at its
 * contact; that render arriving within 45 ms after it (R80); a variant
 * rendered ahead of its landing (R100); or its drop's render after the
 * surfaces under it changed (Review Focus 5).
 */
export type SetDownPlayed = "exact" | "late" | "variant" | "stale";

/** What the tap logs about a voice. */
export interface SetDownVoiceTap {
  readonly slug: string;
  readonly surface: string;
  readonly rtMid: number;
  /** When its contact frame is shown, on the context's clock, ms. */
  readonly contactMs: number;
  /**
   * Its slot on the context's clock, ms: its slot carried through its batch's
   * anchor, before any shift a late voice before it gave the batch (R116, R129).
   */
  readonly slotMs: number;
  /** Page time (performance.now()) of its contact frame, ms; for a piece set down in place, of its announcement (R129). */
  readonly contactPerfMs: number;
  readonly played?: SetDownPlayed;
  /** The Worker's time for the render it played, ms. */
  readonly workMs?: number;
  /** Page time of the end of the main-view render that accounted for its piece, ms: its moment (R162, R163). */
  readonly drawnPerfMs?: number;
  /** Page time it was committed (handed over to play), ms (R162). */
  readonly committedPerfMs?: number;
  /** How that render accounted for its piece: drawn, culled as outside the view, or hidden by the app (R171 (3)). */
  readonly accountedAs?: "drawn" | "culled" | "hidden";
  /** Dev tap: draw calls risen in its parts' windows, the nested renders' share, and its own (R171 (1)). */
  readonly rawDraws?: number;
  readonly nestedDraws?: number;
  readonly ownDraws?: number;
}

export interface SetDownBatch {
  /**
   * Plays one voice of the batch. False once sound is Off or the tab is
   * hidden, or once the batch has played the count it was admitted for. A
   * voice is judged by its own deadline, however long after the batch's first
   * contact it comes (R148).
   */
  play(voice: SetDownVoice): boolean;
}

/**
 * Admits a landing's set-downs as one decision of the policy (Review Focus 2):
 * the 45 ms gap and the burst of three hold between landings, and a play must
 * be left in the last second. It plays as many voices as asked, eight at the
 * most (the cascade's cap), each judged by its own deadline, its drawn
 * render's end + 45 ms, however long after its first contact (R148). The
 * eight a second across every batch is charged as each voice really starts,
 * at its start: one that would start with eight already started in the second
 * before it is dropped, logged "too-many", so a voice never started (crowded
 * out, refused, dropped) holds no later landing back. Null when refused:
 * sound Off, nothing armed, a hidden tab, a rate rule, or no voices.
 */
export function beginSetDownBatch(count: number): SetDownBatch | null {
  const wanted = Math.floor(count);
  if (!(wanted >= 1) || !admit("planner-set-down")) return null;
  const live = plannerLive;
  const nowMs = performance.now();
  const verdict = plannerPolicy.decide("planner-set-down", {
    mode: getPlannerSoundSettings().mode,
    armed: live !== null,
    hidden: plannerSoundHidden(),
    nowMs,
  });
  if (verdict !== "play" || live === null) return null;
  // The landing's own time, for the gap between landings; its voices are charged to the eight a second as they start.
  plannerPolicy.record("planner-set-down", nowMs, 0);
  restartPlannerSilenceTimer();
  const starts: SetDownStarts = { held: [], free: [] };
  let left = Math.min(wanted, PLANNER_SOUND_MAX_PER_SECOND);
  return {
    play(voice: SetDownVoice): boolean {
      const playMs = performance.now();
      if (left <= 0 || plannerLive !== live) return false;
      if (getPlannerSoundSettings().mode === "off" || plannerSoundHidden()) return false;
      left -= 1;
      playSetDownVoice(live, voice, starts, playMs);
      return true;
    },
  };
}

/**
 * Every wake and waiting play share one resume; a gesture (`fresh`) sends one
 * of its own. One asked while a suspension is still settling, the state still
 * reading "running" as Safari and Firefox keep it until then, is sent once the
 * suspension has settled (R152): a voice must not be scheduled on a clock
 * about to stop. Once it settles the context is held to what is wanted: a
 * suspension asked meanwhile, by Off or by leaving the planner, is not lost
 * (R151).
 */
function resumePlannerContext(context: AudioContext, fresh = false): Promise<void> {
  if (plannerResuming === null || fresh) {
    const pending = plannerSuspending;
    const asked = pending !== null && context.state === "running" ? pending.then(() => context.resume()) : context.resume();
    const resuming = asked.finally(() => {
      observePlannerContext();
      if (plannerResuming === resuming) plannerResuming = null;
      if (plannerLive?.context === context) holdPlannerIntent();
    });
    plannerResuming = resuming;
  }
  return plannerResuming;
}

/** R80's heard window, ms (as set-down/timing.ts's HEARD_WINDOW_S): a voice's deadline is its slot + this (R118). */
const SET_DOWN_HEARD_WINDOW_MS = 45;

/** Why a voice that waited for the context may not play now that it runs: sound Off, or the tab hidden or the planner left. */
function waitingVoiceMiss(): SetDownMiss | null {
  if (getPlannerSoundSettings().mode === "off") return "off";
  if (plannerSoundHidden() || plannerLeft) return "hidden";
  return null;
}

/** R113's stagger in a set, s (as furniture-motion.ts's SET_STAGGER): no two voices of a batch start closer (R142). */
const SET_DOWN_STAGGER_S = 0.012;

/**
 * A batch's voices that started (R142): where each started, and where it would
 * have started without the limiter's warm-up, to tell a "warm-up" miss.
 */
interface SetDownStarts {
  readonly held: number[];
  readonly free: number[];
}

/**
 * The earliest start from `from`, context seconds, at least R113's stagger
 * from every start in `starts` (R113, R142; a microsecond's grace for the
 * clock's rounding). Behind a voice the warm-up held to 0.25 s, a voice starts
 * the stagger after it, so none start together. A voice dropped never sounds,
 * so it holds none back, and one handed over after a later voice (a late
 * render, R116) keeps its own aim if no start is near it.
 */
function spacedSetDownStart(starts: readonly number[], from: number): number {
  let at = from;
  for (const start of [...starts].sort((a, b) => a - b)) {
    if (Math.abs(at - start) < SET_DOWN_STAGGER_S - 1e-6) at = start + SET_DOWN_STAGGER_S;
  }
  return at;
}

/** The context's clock epoch: one more for each context made, and each time it runs again after not running (R114). */
let plannerEpoch = 0;
/** Whether the context was running when last looked at. */
let plannerContextRan = false;

/** Looks at the context: running again after not running starts a new clock epoch (R114). */
function observePlannerContext(): void {
  if (plannerLive === null) return;
  const running = plannerLive.context.state === "running";
  if (running && !plannerContextRan) plannerEpoch += 1;
  plannerContextRan = running;
  if (running) holdPlannerIntent();
}

/**
 * The context's clock epoch (R114): one more each time the context runs again
 * after not running (a resume after the silence's suspension, an interruption
 * ending), when its clock, stopped meanwhile, no longer keeps time with the
 * page's; and one more for each context made, whose clock starts again at 0.
 * A set-down batch anchored in an earlier epoch is anchored again. 0 before
 * the first gesture.
 */
export function plannerClockEpoch(): number {
  observePlannerContext();
  return plannerEpoch;
}

/**
 * Plays one admitted voice of the batch whose starts are `starts` at its
 * startAt, or drops it if it cannot start in step (startOrDropSetDownVoice);
 * `nowMs` is when it was played. Each voice is held alone: one whose aim
 * falls after the warm-up plays at it, though a voice before it in its batch
 * was held or dropped. A cascade's 85-110 ms gaps let at most one of its
 * voices fall in the 45 ms the hold may take, so the stagger never moves one.
 */
function playSetDownVoice(live: PlannerLive, voice: SetDownVoice, starts: SetDownStarts, nowMs: number): void {
  restartPlannerSilenceTimer();
  const { context } = live;
  if (context.state === "running" && plannerSuspending === null) {
    startOrDropSetDownVoice(live, voice, starts, nowMs, voice.startAt, null, nowMs);
    return;
  }
  // A stopped clock (the 20 s silence rule, or a context made suspended), or
  // one about to stop (a suspension still settling, R152): wait for it to run
  // again, then keep what is left of the voice's lead on the resumed clock
  // (Review Focus 1). A voice the answer comes too late for, or finds Off or
  // hidden, is dropped and logged on the tap as a miss. Its drop is certain
  // once it could no longer be heard by its deadline, its deadline and frame's
  // lead passed: it is dropped then, though the resume never settles, and its
  // render let go (R155).
  const leadSeconds = voice.startAt - context.currentTime;
  let waiting: SetDownVoice | null = voice;
  let expiry: number | null = null;
  const stopWaiting = (): SetDownVoice | null => {
    if (expiry !== null) window.clearTimeout(expiry);
    expiry = null;
    plannerWaitingExpiries.delete(stopWaiting);
    const given = waiting;
    waiting = null;
    return given;
  };
  const expire = (): void => {
    expiry = null;
    if (waiting === null) return;
    const leftMs = waiting.deadlinePerfMs - performance.now();
    if (leftMs > 0) {
      expiry = window.setTimeout(expire, leftMs);
      return;
    }
    const given = stopWaiting();
    if (given !== null && plannerLive === live) logSetDownMiss(given, given.startAt, "expired", null);
  };
  plannerWaitingExpiries.add(stopWaiting);
  expire();
  resumePlannerContext(context).then(() => {
    const given = stopWaiting();
    if (given === null || plannerLive !== live) return;
    const settledMs = performance.now();
    const at = context.currentTime + Math.max(0, leadSeconds - (settledMs - nowMs) / 1000);
    startOrDropSetDownVoice(live, given, starts, nowMs, at, waitingVoiceMiss(), settledMs);
  }, () => {
    // The device would not resume, so nothing can play: the miss is logged where the voice was aimed, with no start (N4).
    const given = stopWaiting();
    if (given !== null && plannerLive === live) logSetDownMiss(given, given.startAt, "resume-rejected", null);
  });
}

/**
 * Starts a voice of the batch whose starts are `starts`, aimed at `at` on the
 * context's clock as read at page time `atMs`, at its aim, 0.25 s (the
 * limiter's warm-up, R63, R140) or R113's stagger after a voice of its batch
 * that started (R142), whichever is latest. It is dropped, and logged as aimed
 * at its startAt with the start it would have had, if `refused` says why (sound
 * Off, the tab hidden) or its start on the page's clock would come after its
 * deadline, its drawn render's end + 45 ms (R118, R164 (4)): a "warm-up" miss
 * if only the warm-up's hold, of it or of a voice before it, makes it late; an
 * "expired" one if it is late anyway. This counts a voice handed over early by
 * the start it will have, never by its play, and replaces R115's 45 ms from
 * its aim. Only a voice that starts counts toward the session's fatigue (R26,
 * N2), at its play, `playedMs`.
 */
function startOrDropSetDownVoice(live: PlannerLive, voice: SetDownVoice, starts: SetDownStarts, playedMs: number, at: number, refused: SetDownMiss | null, atMs: number): void {
  const { context } = live;
  const start = spacedSetDownStart(starts.held, Math.max(at, PLANNER_LIMITER_WARMUP_SECONDS));
  const free = spacedSetDownStart(starts.free, at);
  const late = (seconds: number): boolean => atMs + (seconds - context.currentTime) * 1000 > voice.deadlinePerfMs;
  const miss = refused ?? (!late(start) ? null : late(free) ? "expired" : "warm-up");
  if (miss !== null) {
    logSetDownMiss(voice, voice.startAt, miss, { atMs, at: start });
    return;
  }
  // The eight a second across batches, charged as a voice really starts, at its start (R148).
  const startMs = atMs + (start - context.currentTime) * 1000;
  if (plannerPolicy.playsLeftThisSecond(startMs) < 1) {
    logSetDownMiss(voice, voice.startAt, "too-many", { atMs, at: start });
    return;
  }
  plannerPolicy.charge(startMs);
  starts.held.push(start);
  starts.free.push(free);
  plannerFatigue.record(playedMs, 1);
  startSetDownVoice(live.graph, voice, voice.levelDb + plannerFatigue.levelDb(playedMs), start, plannerOutputLatency(context), atMs, startMs);
}

/**
 * The tap's page-clock times for a voice (R129, R135): its slot, deadline and
 * frame lead, and the page time of its start, `at` on the context's clock as
 * read at page time `atMs`, which for a voice dropped is when it would have
 * started; none for a voice whose clock never ran.
 */
function setDownTapTimes(voice: SetDownVoice, start: { readonly atMs: number; readonly at: number } | null, context: BaseAudioContext): Pick<VenSoundTapEntry, "slotPerfMs" | "deadlinePerfMs" | "frameLeadMs" | "startPerfMs"> {
  return {
    slotPerfMs: voice.deadlinePerfMs - SET_DOWN_HEARD_WINDOW_MS,
    deadlinePerfMs: voice.deadlinePerfMs,
    frameLeadMs: voice.frameLeadMs,
    ...(start === null ? {} : { startPerfMs: start.atMs + (start.at - context.currentTime) * 1000 }),
  };
}

/**
 * Logs a voice dropped rather than played on the tap: aimed at `aimedAt`, it
 * would have started at `start.at` as read at `start.atMs`. Its level is its
 * cascade step alone: a dropped voice takes no fatigue.
 */
function logSetDownMiss(voice: SetDownVoice, aimedAt: number, miss: SetDownMiss, start: { readonly atMs: number; readonly at: number } | null): void {
  const context = plannerLive?.context;
  plannerTap?.log.push({
    startAt: aimedAt,
    levelDb: voice.levelDb,
    directGain: voice.directGain,
    send: voice.send,
    onsetSeconds: voice.render.onsetSeconds,
    ...(context === undefined ? {} : { outputLatency: plannerOutputLatency(context), ...setDownTapTimes(voice, start, context) }),
    ...voice.tap,
    miss,
  });
}

/**
 * One voice: its level, then a dry gain into the master and a send into the
 * room bus; `outputLatency` and `atMs`, the page time it is scheduled at, are
 * for the tap, and `chargedMs` is its charge to the eight a second, given back
 * if it is stopped before it begins (R148, R174).
 */
function startSetDownVoice(graph: PlannerGraph, voice: SetDownVoice, levelDb: number, atSeconds: number, outputLatency: number, atMs: number, chargedMs: number): void {
  const { context } = graph;
  const { render } = voice;
  const buffer = context.createBuffer(2, render.left.length, render.sampleRate);
  buffer.getChannelData(0).set(render.left);
  buffer.getChannelData(1).set(render.right);
  const source = context.createBufferSource();
  source.buffer = buffer;
  const level = context.createGain();
  level.gain.value = dbToGain(levelDb);
  const dry = context.createGain();
  dry.gain.value = voice.directGain;
  const send = context.createGain();
  send.gain.value = voice.send;
  source.connect(level);
  level.connect(dry);
  dry.connect(graph.master);
  level.connect(send);
  send.connect(graph.room);
  source.onended = () => {
    plannerSources.delete(source);
    setDownSources.delete(source);
    source.disconnect();
    level.disconnect();
    dry.disconnect();
    send.disconnect();
  };
  source.start(atSeconds);
  plannerSources.add(source);
  const entry: VenSoundTapEntry | null = plannerTap === null ? null : {
    startAt: atSeconds,
    levelDb,
    directGain: voice.directGain,
    send: voice.send,
    onsetSeconds: render.onsetSeconds,
    outputLatency,
    ...setDownTapTimes(voice, { atMs, at: atSeconds }, context),
    ...voice.tap,
  };
  if (entry !== null) plannerTap?.log.push(entry);
  setDownSources.set(source, { at: atSeconds, chargedMs, entry });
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
  if (plannerLive === null) return false;
  const { context, graph } = plannerLive;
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
  if (plannerLive === null) return false;
  const wet = plannerLive.graph.tails.get(key);
  if (wet === undefined) return false;
  playRoomWet(plannerLive.graph, wet);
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
  if (plannerLive === null) return;
  const { graph } = plannerLive;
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

/** The context's clock for timing a set-down to its frame, and whether it runs (R117). */
export interface PlannerAudioClock extends AudioClock {
  /** The context is running; while it is not (suspended, or Safari's interrupted), its clock stands still. */
  readonly running: boolean;
}

/** The context's clock for timing a set-down to its frame; null before the first gesture. */
export function plannerAudioClock(): PlannerAudioClock | null {
  if (plannerLive === null) return null;
  const { context } = plannerLive;
  return {
    currentTime: context.currentTime,
    outputLatency: plannerOutputLatency(context),
    sampleRate: context.sampleRate,
    running: context.state === "running",
  };
}

/** The output's latency; else the base latency (a browser without outputLatency); else 0. */
function plannerOutputLatency(context: AudioContext): number {
  const output = context.outputLatency;
  if (Number.isFinite(output) && output > 0) return output;
  const base = context.baseLatency;
  return Number.isFinite(base) && base > 0 ? base : 0;
}

/**
 * At a drop's start: resumes the context if the silence rule suspended it, and
 * restarts the 20 s timer, so the landing finds it running. Plays nothing, and
 * wakes nothing before the first gesture or while sound is Off.
 */
export function wakePlannerSound(): void {
  if (plannerLive === null || getPlannerSoundSettings().mode === "off") return;
  const { context } = plannerLive;
  if (context.state !== "running" || plannerSuspending !== null) void resumePlannerContext(context).catch(() => undefined);
  restartPlannerSilenceTimer();
}

// --- The sound tap (?soundtap=1), for the browser evidence ----------------------

/**
 * Why an admitted voice was dropped rather than played: while it waited for
 * the context to resume, the device refused, sound went Off or the tab hid; it
 * could not start in step, its start on the page's clock, its frame's lead
 * counted, more than 45 ms after its drawn render's end ("expired", R118,
 * R164 (4)), or only because the limiter's warm-up would have held it
 * ("warm-up", R118, R142); or it would have started with eight set-downs
 * already started in the second before it ("too-many", R148).
 */
export type SetDownMiss = "resume-rejected" | "off" | "hidden" | "expired" | "warm-up" | "too-many";

/**
 * Why a set-down batch was anchored again: its context ran again after not
 * running, or its clock fell 150 ms behind (R114); or its context is not
 * running, so it is anchored at every use (R117).
 */
export type SetDownReanchor = "resumed" | "behind" | "suspended";

/** One batch anchored again, as the tap logs it. */
export interface VenSoundTapReanchor {
  readonly reanchor: SetDownReanchor;
  /** How far the context's clock was behind the old anchor's projection, ms. */
  readonly behindMs: number;
}

/** One voice as the tap logs it. */
export interface VenSoundTapEntry {
  /** Context seconds it started at; for a miss, where it was aimed. */
  readonly startAt: number;
  /** Its level as played: the cascade's step and the session's fatigue, dB; for a miss, the step alone. */
  readonly levelDb: number;
  readonly directGain: number;
  readonly send: number;
  /**
   * Its render's onset, s: from its start to the moment it is heard (Task 16
   * reads it, with the latency, against R80's window).
   */
  readonly onsetSeconds?: number;
  /** The output's latency when it was started, s, as the clock reads it (plannerAudioClock). */
  readonly outputLatency?: number;
  readonly slug?: string;
  readonly surface?: string;
  readonly rtMid?: number;
  readonly contactMs?: number;
  /** Its slot on the context's clock, ms (SetDownVoiceTap.slotMs; R129). */
  readonly slotMs?: number;
  /**
   * Its deadline less 45 ms on the page's clock (performance.now()), ms
   * (R129): since R164 the end of the render that drew its piece, which the
   * voices of one render share; its stagger slot is slotMs (R173).
   */
  readonly slotPerfMs?: number;
  /** Its deadline on the page's clock, its drawn render's end + 45, ms (R118, R129, R164 (4)). */
  readonly deadlinePerfMs?: number;
  /**
   * Its frame's lead, ms (SetDownVoice.frameLeadMs; R132, R135). Since R164 a
   * voice is in step when startPerfMs is at most deadlinePerfMs; the registry
   * drops one that would not be.
   */
  readonly frameLeadMs?: number;
  /** Page time of its contact frame, ms; for a piece already down, of its announcement (R129). */
  readonly contactPerfMs?: number;
  /**
   * Page time of its start, ms (R129): when it was scheduled plus (startAt -
   * currentTime) then; for a voice that waited for a stopped clock, scheduled
   * once the resume settled. For a miss, when it would have started; none for
   * one whose clock never ran again (N4).
   */
  readonly startPerfMs?: number;
  readonly played?: SetDownPlayed;
  readonly workMs?: number;
  /** Set only when the voice was dropped rather than played. */
  readonly miss?: SetDownMiss;
  /**
   * Page time a voice scheduled ahead was stopped before it began (Off,
   * leaving, a suspension; R133): it never played, and its charge to the
   * eight a second was given back (R148, R174). Set after the entry is logged.
   */
  stoppedBeforeStartPerfMs?: number;
}

/**
 * Why the scene dropped a landing before it played (Task 14b): its driver had
 * not loaded by its contact (R78); its render came more than 45 ms after its
 * slot (R80, R105); an undo or redo ended its gesture (R87); its piece was
 * gone (R89); its render failed; or the policy refused it here, its batch
 * refused or its count or time used up (Minor 2), so Task 16 can tell "the
 * policy said no" from a landing that never came.
 */
export type SetDownDrop = "not-loaded" | "too-late" | "undone" | "gone" | "failed" | "refused" | "crowded" | "undrawn" | "hidden";

/** One landing the scene dropped, as the tap logs it. */
export interface VenSoundTapDrop {
  readonly drop: SetDownDrop;
  readonly slug?: string;
  /** When its contact frame is shown, on the context's clock, ms. */
  readonly contactMs?: number;
  /** Its stagger slot on the page's clock, ms, once drawn: its drawn render's end, or the stagger after (R135, R173). */
  readonly slotPerfMs?: number;
  readonly workMs?: number;
  /** Page time of its touchdown, or of its ask for a piece set down in place, ms (R129, R166). */
  readonly contactPerfMs?: number;
  /** Page time its render became ready, or null if it never did (R165). */
  readonly readyPerfMs?: number | null;
  /** Page time of the end of the main-view render that accounted for its piece, or null if none did (R162, R165). */
  readonly drawnPerfMs?: number | null;
  /** The start R113's and R142's stagger gave it, page time, once it was slotted (R165). */
  readonly staggerStartPerfMs?: number;
  /** How the main view accounted for its piece (R171 (3)). */
  readonly accountedAs?: "drawn" | "culled" | "hidden";
  /** For an undo or a piece gone: page time the removal was applied (R166). */
  readonly removedPerfMs?: number;
}

export interface VenSoundTap {
  readonly log: VenSoundTapEntry[];
  /** Every landing the scene dropped before it could play (Task 14b). */
  readonly drops: VenSoundTapDrop[];
  /** Every set-down batch anchored again, with why (R114). */
  readonly reanchors: VenSoundTapReanchor[];
  /** Records `seconds` of the master into a Blob. */
  record(seconds: number): Promise<Blob>;
}

declare global {
  interface Window {
    /** Kept only with ?soundtap=1: every set-down played, and a recorder on the master. */
    __venSoundTap?: VenSoundTap;
  }
}

let plannerTap: VenSoundTap | null = null;

function soundTapWanted(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("soundtap") === "1";
}

function installSoundTap(context: AudioContext, master: GainNode): void {
  let destination: MediaStreamAudioDestinationNode;
  try {
    destination = context.createMediaStreamDestination();
  } catch {
    return; // No stream destination in this browser: it plays without a tap.
  }
  master.connect(destination);
  const tap: VenSoundTap = { log: [], drops: [], reanchors: [], record: (seconds) => recordStream(destination.stream, seconds) };
  plannerTap = tap;
  window.__venSoundTap = tap;
}

/** Logs a set-down batch anchored again, on the tap; nothing without ?soundtap=1 or before the first gesture. */
export function logSetDownReanchor(entry: VenSoundTapReanchor): void {
  plannerTap?.reanchors.push(entry);
}

/** Logs a landing the scene dropped, on the tap; nothing without ?soundtap=1 or before the first gesture. */
export function logSetDownDrop(drop: VenSoundTapDrop): void {
  plannerTap?.drops.push(drop);
}

function recordStream(stream: MediaStream, seconds: number): Promise<Blob> {
  if (typeof MediaRecorder === "undefined") return Promise.reject(new Error("This browser cannot record the sound tap"));
  return new Promise((resolve, reject) => {
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onstop = () => { resolve(new Blob(chunks, { type: recorder.mimeType })); };
    recorder.onerror = () => { reject(new Error("The sound tap's recorder failed")); };
    recorder.start();
    window.setTimeout(() => {
      if (recorder.state !== "inactive") recorder.stop();
    }, Math.max(0, seconds) * 1000);
  });
}

/**
 * Render one planner sound through the real chain (gain, hall, master at 1,
 * limiter and trim) in an offline context, for the recordings and the browser
 * check of its peak, length and spectrum. The sound starts once the limiter
 * has settled, as a live one does, and the samples begin there. Development
 * builds use it from /dev/planner-chrome; it makes no sound.
 */
export async function renderPlannerSoundOffline(id: PlannerSoundId, sampleRate = 48000): Promise<Float32Array> {
  if (typeof OfflineAudioContext === "undefined") throw new Error("This browser cannot render sound offline");
  const recipe = PLANNER_SOUND_RECIPES[id];
  const tailSeconds = recipe.hallSendDb === null ? 0.05 : 1.3;
  const seconds = PLANNER_LIMITER_WARMUP_SECONDS + recipe.lengthMs / 1000 + tailSeconds;
  const context = new OfflineAudioContext(1, Math.ceil(seconds * sampleRate), sampleRate);
  const graph = buildPlannerGraph(context, 1, renderHallImpulse(sampleRate));
  startPlannerSound(graph, recipe, PLANNER_LIMITER_WARMUP_SECONDS, 0, null, 0x5eed);
  const rendered = await context.startRendering();
  return rendered.getChannelData(0).slice(Math.round(PLANNER_LIMITER_WARMUP_SECONDS * sampleRate));
}

/** Test seams: a stand-in for the context, and a clean slate between cases. */
export function __setPlannerContextFactoryForTests(factory: PlannerContextFactory | null): void {
  plannerContextFactory = factory ?? defaultPlannerContextFactory;
}

export function __resetPlannerSoundForTests(): void {
  if (plannerSilenceTimer !== null) window.clearTimeout(plannerSilenceTimer);
  plannerSilenceTimer = null;
  plannerLive = null;
  plannerPolicy = new PlannerSoundPolicy();
  plannerSettings = null;
  plannerLastAudible = "quiet";
  plannerBufferCache.clear();
  plannerSources.clear();
  setDownSources.clear();
  plannerSuspending = null;
  for (const stop of [...plannerWaitingExpiries]) stop();
  plannerWaitingExpiries.clear();
  plannerLeft = false;
  plannerFatigue = new SetDownFatigue();
  plannerResuming = null;
  plannerArmedListeners.clear();
  plannerTap = null;
  plannerEpoch = 0;
  plannerContextRan = false;
  if (typeof window !== "undefined") delete window.__venSoundTap;
}
