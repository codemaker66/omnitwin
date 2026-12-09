import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type { Camera } from "three";
import { useTradesHallVenue } from "../../hooks/use-trades-hall-venue.js";
import { subscribeFurnitureLandings, type FurnitureLandingListener } from "../../lib/furniture-motion.js";
import { reportAsync } from "../../lib/report-async.js";
import { getPlannerSoundSettings, logSetDownDrop, subscribePlannerSound, subscribePlannerSoundArmed } from "../../lib/sound-registry.js";
import { useEditorStore } from "../../stores/editor-store.js";
import type { SetDownDriver } from "./set-down-driver.js";

// ---------------------------------------------------------------------------
// SetDownSound: the always-mounted shell of the furniture's set-down sound
// (T-700, ruling R78). It hears the motion's landings from its mount, and
// loads the driver, which brings the engine, only when it may be needed: at
// the planner's first idle while sound is on, and at the first gesture at the
// latest (the registry's arming), and starts it in the task after its chunk
// evaluates (R146). The driver starts the Worker at arming.
// Until it has loaded, a landing that reaches its contact frame is dropped and
// counted on the tap. Mounted after FurnitureMotion, its frame runs after the
// motion's, so the contacts a frame heard are played in that same frame. It
// tells the driver whether the room's venue is Trades Hall, whose surveyed
// rooms are heard only there (R121).
// ---------------------------------------------------------------------------

/** The longest the idle import waits for the browser to be idle. */
const IDLE_TIMEOUT_MS = 2_000;
/** Where the browser has no idle callback (Safari), the import waits this long after the planner mounts. */
const IDLE_FALLBACK_MS = 1_000;
/** A failed import is tried once more at the first idle at least this long after it failed (R123). */
const RETRY_AFTER_MS = 2_000;

interface IdleHost {
  requestIdleCallback?: (callback: () => void, options?: { readonly timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
}

interface YieldingScheduler {
  yield?: () => Promise<void>;
}

/**
 * Resolves in a task of its own: scheduler.yield where the browser has it,
 * else a 0 ms timer. The driver's chunk evaluates in one task and the driver
 * starts in the next, two short tasks rather than one long one (R146).
 */
function nextTask(): Promise<void> {
  const { scheduler } = globalThis as { scheduler?: YieldingScheduler };
  if (scheduler?.yield !== undefined) return scheduler.yield.call(scheduler);
  return new Promise((resolve) => { window.setTimeout(resolve, 0); });
}

/** Runs `work` when the browser is next idle; returns the cancel. */
function whenIdle(work: () => void): () => void {
  const host: IdleHost = window;
  const { requestIdleCallback, cancelIdleCallback } = host;
  if (requestIdleCallback !== undefined && cancelIdleCallback !== undefined) {
    const handle = requestIdleCallback.call(window, work, { timeout: IDLE_TIMEOUT_MS });
    return () => { cancelIdleCallback.call(window, handle); };
  }
  const timer = window.setTimeout(work, IDLE_FALLBACK_MS);
  return () => { window.clearTimeout(timer); };
}

export function SetDownSound(): null {
  const camera = useThree((state) => state.camera);
  const cameraRef = useRef<Camera>(camera);
  const driverRef = useRef<SetDownDriver | null>(null);
  // Whether the room's venue is Trades Hall: true, false, or null while it is read (R121).
  const venueId = useEditorStore((state) => state.space?.venueId ?? null);
  const venue = useTradesHallVenue(venueId);
  const venueRef = useRef(venue);

  useEffect(() => {
    cameraRef.current = camera;
  }, [camera]);

  useEffect(() => {
    venueRef.current = venue;
    driverRef.current?.setTradesHallVenue(venue);
  }, [venue]);

  useEffect(() => {
    let disposed = false;
    let loading = false;
    let cancelIdle: (() => void) | null = null;
    let retried = false;
    let retry: number | null = null;
    /** Pieces that started down before the driver had loaded: their contacts are counted as dropped. */
    const unheard = new Set<string>();

    const load = (): void => {
      if (loading || disposed) return;
      loading = true;
      cancelIdle?.();
      cancelIdle = null;
      import("./set-down-driver.js").then(async (driver) => {
        await nextTask();
        if (!disposed) driverRef.current = driver.startSetDownDriver(() => cameraRef.current, venueRef.current);
      }).catch((error: unknown) => {
        // A failed import (a deploy's chunks swapped under an open page) is tried once more, at the first idle at
        // least 2 s later, while sound is on. After that it is tried only when a setting changes, or at the first
        // gesture's arming if the context is not made yet (the armed listeners hear the rate once, when it is made).
        loading = false;
        reportAsync(new Error("The set-down sound did not load", { cause: error }));
        if (retried || disposed) return;
        retried = true;
        retry = window.setTimeout(() => {
          retry = null;
          loadWhenIdle();
        }, RETRY_AFTER_MS);
      });
    };

    const loadWhenIdle = (): void => {
      if (loading || disposed || cancelIdle !== null || getPlannerSoundSettings().mode === "off") return;
      cancelIdle = whenIdle(() => {
        cancelIdle = null;
        if (getPlannerSoundSettings().mode !== "off") load();
      });
    };

    const listener: FurnitureLandingListener = {
      pickedUp: (id, heavy) => { driverRef.current?.pickedUp(id, heavy); },
      dropStarted: (id, landing, handSpeed, delaySeconds) => {
        const driver = driverRef.current;
        if (driver === null) {
          unheard.add(id);
          return;
        }
        unheard.delete(id);
        driver.dropStarted(id, landing, handSpeed, delaySeconds);
      },
      touchedDown: (id, landing, contactSpeed, handSpeed) => {
        if (unheard.delete(id)) {
          logSetDownDrop({ drop: "not-loaded" });
          return;
        }
        driverRef.current?.touchedDown(id, landing, contactSpeed, handSpeed);
      },
      landedInPlace: (id, landing, handSpeed) => {
        const driver = driverRef.current;
        if (driver === null) logSetDownDrop({ drop: "not-loaded" });
        else driver.landedInPlace(id, landing, handSpeed);
      },
    };

    const stopLandings = subscribeFurnitureLandings(listener);
    const stopSettings = subscribePlannerSound(loadWhenIdle);
    const stopArmed = subscribePlannerSoundArmed(load);
    loadWhenIdle();
    return () => {
      disposed = true;
      stopLandings();
      stopSettings();
      stopArmed();
      cancelIdle?.();
      cancelIdle = null;
      if (retry !== null) window.clearTimeout(retry);
      retry = null;
      unheard.clear();
      driverRef.current?.dispose();
      driverRef.current = null;
    };
  }, []);

  useFrame((_state, delta) => {
    const driver = driverRef.current;
    if (driver === null) return;
    // What fails in the sound's frame is reported, and never stops the scene's frame loop (R86).
    try {
      driver.frame(delta);
    } catch (error: unknown) {
      reportAsync(error);
    }
  });

  return null;
}
