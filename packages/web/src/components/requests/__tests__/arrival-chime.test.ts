import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VenueRequest } from "@omnitwin/types";
import {
  CHIME_STORAGE_KEY,
  __resetChimeForTests,
  chimeWorthy,
  isChimeEnabled,
  playArrivalChime,
  rememberForChime,
  setChimeEnabled,
  unlockChime,
} from "../../../lib/sound-registry.js";

// ---------------------------------------------------------------------------
// The arrival chime: off until somebody turns it on, one bell per arrival
// that is not this person's own ask, one per escalation to an administrator,
// nothing on the first snapshot and nothing on a tick that changes nothing.
// ---------------------------------------------------------------------------

/** An audio context that only counts what it is asked to play. */
class CountingAudioContext {
  static created = 0;
  static started = 0;
  readonly currentTime = 0;
  readonly state = "running";
  readonly destination = {};
  constructor() { CountingAudioContext.created += 1; }
  resume(): Promise<void> { return Promise.resolve(); }
  createGain(): { gain: { setValueAtTime(): void; linearRampToValueAtTime(): void; exponentialRampToValueAtTime(): void }; connect(): void } {
    return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
  }
  createOscillator(): { type: string; frequency: { setValueAtTime(): void }; connect(): void; start(): void; stop(): void } {
    return { type: "sine", frequency: { setValueAtTime() {} }, connect() {}, start() { CountingAudioContext.started += 1; }, stop() {} };
  }
}

/** This device's own store, over a map, for as long as it takes what it is given. */
function deviceStore(setting: string | null, takes: { set: boolean; remove: boolean }) {
  const kept = new Map<string, string>(setting === null ? [] : [[CHIME_STORAGE_KEY, setting]]);
  const refuse = (): never => { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); };
  return {
    kept,
    takes,
    getItem: (key: string): string | null => kept.get(key) ?? null,
    setItem: (key: string, value: string): void => { if (takes.set) kept.set(key, value); else refuse(); },
    removeItem: (key: string): void => { if (takes.remove) kept.delete(key); else refuse(); },
  };
}

const ME = { id: "00000000-0000-4000-8000-0000000000ff", role: "hallkeeper" };
const ADMIN = { id: "00000000-0000-4000-8000-0000000000fe", role: "admin" };

function request(id: string, overrides: Partial<VenueRequest> = {}): VenueRequest {
  return {
    id, venueId: "00000000-0000-4000-8000-00000000a001", bookingId: null, eventId: null,
    roomId: "00000000-0000-4000-8000-0000000000a1", roomName: "Grand Hall", kind: "chairs", quantity: 10, urgency: "soon",
    detail: null, requestedByUserId: "00000000-0000-4000-8000-0000000000aa", requestedByName: "Morag", requestedByRole: "client",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent",
    outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null,
    resolvedAt: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null,
    reopenedAt: null, createdAt: "2026-10-10T10:00:00.000Z", updatedAt: "2026-10-10T10:00:00.000Z", ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  CountingAudioContext.created = 0;
  CountingAudioContext.started = 0;
  __resetChimeForTests();
  vi.stubGlobal("AudioContext", CountingAudioContext);
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  __resetChimeForTests();
});

describe("the chime setting", () => {
  it("is off until this device turns it on, and remembers the answer", () => {
    expect(isChimeEnabled()).toBe(false);
    expect(playArrivalChime()).toBe(false);
    expect(CountingAudioContext.started).toBe(0);
    setChimeEnabled(true);
    expect(isChimeEnabled()).toBe(true);
    expect(localStorage.getItem("venviewer.chime-on-arrivals")).toBe("true");
    setChimeEnabled(false);
    expect(isChimeEnabled()).toBe(false);
  });

  it("plays one plain bell, two partials, on one context", () => {
    setChimeEnabled(true);
    expect(playArrivalChime()).toBe(true);
    expect(playArrivalChime()).toBe(true);
    expect(CountingAudioContext.created).toBe(1);
    expect(CountingAudioContext.started).toBe(4);
  });

  it("turns off for this page when the device will not store it", () => {
    vi.stubGlobal("localStorage", deviceStore("true", { set: false, remove: false }));
    expect(isChimeEnabled()).toBe(true);
    setChimeEnabled(false);
    expect(isChimeEnabled()).toBe(false);
    expect(playArrivalChime()).toBe(false);
    expect(CountingAudioContext.started).toBe(0);
  });

  it("stays off after a reload when the old setting could at least be removed", () => {
    vi.stubGlobal("localStorage", deviceStore("true", { set: false, remove: true }));
    setChimeEnabled(false);
    expect(isChimeEnabled()).toBe(false);
    __resetChimeForTests();
    expect(isChimeEnabled()).toBe(false);
  });

  it("follows the store again once the old setting could be removed: another tab may turn it on", () => {
    const store = deviceStore("true", { set: false, remove: true });
    vi.stubGlobal("localStorage", store);
    setChimeEnabled(false);
    store.kept.set(CHIME_STORAGE_KEY, "true");
    expect(isChimeEnabled()).toBe(true);
  });

  it("turns on for this page when a full store still lets an entry go", () => {
    vi.stubGlobal("localStorage", deviceStore("false", { set: false, remove: true }));
    setChimeEnabled(true);
    expect(isChimeEnabled()).toBe(true);
    expect(playArrivalChime()).toBe(true);
    expect(CountingAudioContext.started).toBe(2);
  });

  it("turns on for this page when there is no store at all", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(isChimeEnabled()).toBe(false);
    setChimeEnabled(true);
    expect(isChimeEnabled()).toBe(true);
    expect(playArrivalChime()).toBe(true);
    expect(CountingAudioContext.started).toBe(2);
    setChimeEnabled(false);
    expect(isChimeEnabled()).toBe(false);
  });

  it("goes by the store again once it takes a setting", () => {
    const store = deviceStore(null, { set: false, remove: false });
    vi.stubGlobal("localStorage", store);
    setChimeEnabled(true);
    expect(isChimeEnabled()).toBe(true);
    store.takes.set = true;
    setChimeEnabled(true);
    expect(store.kept.get(CHIME_STORAGE_KEY)).toBe("true");
    store.kept.set(CHIME_STORAGE_KEY, "false");
    expect(isChimeEnabled()).toBe(false);
  });
});

/** A page's sound as a browser starts it: shut, until a resume that the case lets through. */
class ShutAudioContext {
  static made: ShutAudioContext[] = [];
  static started = 0;
  readonly currentTime = 0;
  readonly destination = {};
  state = "suspended";
  /** How often this page asked to sound, and the asks that have no answer yet. */
  asked = 0;
  private readonly open: { allow(): void; refuse(cause: Error): void }[] = [];
  constructor() { ShutAudioContext.made.push(this); }
  resume(): Promise<void> {
    this.asked += 1;
    return new Promise((allow, refuse) => { this.open.push({ allow, refuse }); });
  }
  createGain() {
    return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
  }
  createOscillator() {
    return { type: "sine", frequency: { setValueAtTime() {} }, connect() {}, start() { ShutAudioContext.started += 1; }, stop() {} };
  }
  /** The browser lets the page sound, and answers everyone who asked. */
  async letItSound(): Promise<void> {
    this.state = "running";
    for (const ask of this.open.splice(0)) ask.allow();
    await everythingLanded();
  }
  /** The browser answers, but the page may no longer sound. */
  async answerThoughStoppedAgain(): Promise<void> {
    this.state = "suspended";
    for (const ask of this.open.splice(0)) ask.allow();
    await everythingLanded();
  }
  async refuseIt(): Promise<void> {
    for (const ask of this.open.splice(0)) ask.refuse(new DOMException("Nobody has pressed anything here.", "NotAllowedError"));
    await everythingLanded();
  }
}

function everythingLanded(): Promise<void> {
  return new Promise((settle) => { setTimeout(settle, 0); });
}

/** The one context that the page made. */
function pageSound(): ShutAudioContext {
  const [sound, ...more] = ShutAudioContext.made;
  if (sound === undefined || more.length > 0) throw new Error(`The page made ${String(ShutAudioContext.made.length)} audio contexts, not one`);
  return sound;
}

describe("a page that may not sound yet", () => {
  const HOUR_MS = 3_600_000;
  let nowMs = 0;

  beforeEach(() => {
    ShutAudioContext.made = [];
    ShutAudioContext.started = 0;
    nowMs = 60_000;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    vi.stubGlobal("AudioContext", ShutAudioContext);
    // Turned on before the page was reloaded.
    localStorage.setItem(CHIME_STORAGE_KEY, "true");
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("asks the browser to let it sound, and rings once it may", async () => {
    const struckNow = playArrivalChime();
    expect(ShutAudioContext.started).toBe(0);
    expect(struckNow).toBe(false);
    expect(pageSound().asked).toBe(1);
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(2);
  });

  it("rings one bell for many requests that came in silence", async () => {
    for (let i = 0; i < 5; i += 1) {
      playArrivalChime();
      nowMs += 400;
    }
    unlockChime();
    expect(ShutAudioContext.started).toBe(0);
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(2);
  });

  it("counts the wait from the last of them", async () => {
    playArrivalChime();
    nowMs += 1_500;
    playArrivalChime();
    nowMs += 1_500;
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(2);
  });

  it("waits as well when a phone call has stopped a sound that ran, and strikes nothing on it", async () => {
    unlockChime();
    await pageSound().letItSound();
    pageSound().state = "held by a phone call";
    expect(playArrivalChime()).toBe(false);
    expect(ShutAudioContext.started).toBe(0);
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(2);
  });

  it("strikes nothing when the page was stopped again by the time the browser answers", async () => {
    playArrivalChime();
    await pageSound().answerThoughStoppedAgain();
    expect(ShutAudioContext.started).toBe(0);
  });

  it("does not ring for a request of an hour ago when somebody first touches the page", async () => {
    playArrivalChime();
    nowMs += HOUR_MS;
    unlockChime();
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(0);
    expect(playArrivalChime()).toBe(true);
    expect(ShutAudioContext.started).toBe(2);
  });

  it.each([
    [2_000, "still rings", 2],
    [2_001, "is silent", 0],
  ])("after %i ms of waiting %s", async (ago, _answer, partials) => {
    playArrivalChime();
    nowMs += ago;
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(partials);
  });

  it("stays silent when it is turned off while it waits", async () => {
    playArrivalChime();
    setChimeEnabled(false);
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(0);
  });

  it("is not upset by a browser that refuses", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      expect(playArrivalChime()).toBe(false);
      await pageSound().refuseIt();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
    nowMs += HOUR_MS;
    expect(playArrivalChime()).toBe(false);
    expect(pageSound().asked).toBe(2);
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(2);
  });

  it("asks at a press whenever its sound is not running, whatever stopped it, and leaves it alone while it runs", async () => {
    unlockChime();
    expect(pageSound().asked).toBe(1);
    await pageSound().letItSound();
    unlockChime();
    expect(pageSound().asked).toBe(1);
    pageSound().state = "held by a phone call";
    unlockChime();
    expect(pageSound().asked).toBe(2);
    await pageSound().letItSound();
    expect(ShutAudioContext.started).toBe(0);
  });
});

describe("which arrivals chime", () => {
  it("chimes for nothing on the first snapshot, however busy the board", () => {
    expect(chimeWorthy(null, [request("a"), request("b")], ME)).toEqual({ arrivals: [], escalations: [] });
  });

  it("chimes once for a new request nobody owns, and never for one somebody already has", () => {
    const memory = rememberForChime([request("a")]);
    const decision = chimeWorthy(memory, [request("a"), request("b"), request("c", { state: "accepted", ownerUserId: ADMIN.id, ownerName: "Fiona" })], ME);
    expect(decision.arrivals).toEqual(["b"]);
    expect(decision.escalations).toEqual([]);
    // The same snapshot again is a tick, not an arrival.
    const again = rememberForChime([request("a"), request("b")]);
    expect(chimeWorthy(again, [request("a"), request("b")], ME)).toEqual({ arrivals: [], escalations: [] });
  });

  it("does not chime for this person's own ask", () => {
    const memory = rememberForChime([]);
    expect(chimeWorthy(memory, [request("mine", { requestedByUserId: ME.id })], ME).arrivals).toEqual([]);
  });

  it("chimes for an administrator when a request they already knew is escalated, once", () => {
    const memory = rememberForChime([request("a")]);
    const escalated = request("a", { escalatedAt: "2026-10-10T10:03:00.000Z" });
    expect(chimeWorthy(memory, [escalated], ADMIN).escalations).toEqual(["a"]);
    expect(chimeWorthy(memory, [escalated], ME).escalations).toEqual([]);
    expect(chimeWorthy(rememberForChime([escalated]), [escalated], ADMIN).escalations).toEqual([]);
  });

  it("chimes for those the server says it escalated to, and for nobody else: not an administrator who is off duty", () => {
    const memory = rememberForChime([request("a")]);
    const at = "2026-10-10T10:03:00.000Z";
    const MANAGER = { id: "00000000-0000-4000-8000-0000000000fd", role: "manager" };
    expect(chimeWorthy(memory, [request("a", { escalatedAt: at, escalatedToYou: true })], MANAGER).escalations).toEqual(["a"]);
    expect(chimeWorthy(memory, [request("a", { escalatedAt: at, escalatedToYou: false })], ADMIN).escalations).toEqual([]);
  });

  it("chimes once for what a client wrote with nobody to hear it, and again only after somebody has opened it", () => {
    const wrote = (id: string) => request(id, {
      state: "resolved", outcome: "done", ownerUserId: ADMIN.id, ownerName: "Fiona",
      clientWrote: { messageId: "00000000-0000-4000-8000-0000000000e1", by: "Morag", words: "Two are broken.", count: 1, at: "2026-10-10T10:02:00.000Z" },
    });
    // Finished, it was on no list; or its holder left the team, and it was.
    const taken = request("b", { state: "accepted", ownerUserId: ADMIN.id, ownerName: "Fiona" });
    const memory = rememberForChime([taken]);
    const now = [wrote("a"), { ...wrote("b"), state: "accepted" as const }];
    expect(chimeWorthy(memory, now, ME).arrivals).toEqual(["a", "b"]);
    expect(chimeWorthy(rememberForChime(now), now, ME).arrivals).toEqual([]);
    expect(chimeWorthy(rememberForChime([taken]), now, ME).arrivals).toEqual(["a", "b"]);
  });

  it("counts a request that is new and already escalated once, as an arrival", () => {
    const decision = chimeWorthy(rememberForChime([]), [request("a", { escalatedAt: "2026-10-10T10:03:00.000Z" })], ADMIN);
    expect(decision).toEqual({ arrivals: ["a"], escalations: [] });
  });
});
