// ---------------------------------------------------------------------------
// When a set-down starts, so it is heard on the frame its piece is seen to
// land (T-700).
//
// A contact is stepped on one frame and seen when that frame reaches the
// screen. The output adds its own latency, and a render reaches its audible
// onset `onsetSeconds` after it starts (carpet's bottoming thud, R37). The
// start is set so the onset is heard as the frame is shown, and never before
// now: a set-down is never heard before its piece is seen to land.
// ---------------------------------------------------------------------------

/** The slice of a Web Audio context the set-down scheduler reads. */
export interface AudioClock {
  readonly currentTime: number;
  readonly outputLatency: number;
  readonly sampleRate: number;
}

/**
 * How late a set-down may start and still play: within 45 ms of its slot, its
 * contact frame or, in a cascade, its own place after it (ruling R80). Impact
 * sounds that lag their sight by a few tens of milliseconds are heard as one
 * event, and ITU-R BT.1359 puts the detection threshold for lagging audio at
 * about 125 ms. Every class decides at the slot, as the driver does
 * (set-down-driver.ts; R105, R108): its exact render if ready by the slot;
 * else a variant rendered ahead, scheduled to start exactly at the slot; else
 * its exact render if that arrives within this window after the slot; nothing
 * later. This window is what keeps a voice in step with its piece. A voice's
 * lateness is its committed start, less its frame's lead (frameLeadFor, never
 * more than the frame's wait to be shown), less its slot: one whose lateness
 * would pass this window, waiting for its render, a stopped clock or the
 * limiter's warm-up, is dropped, never played out of step (R118, R132).
 */
export const HEARD_WINDOW_S = 0.045;

/**
 * The gate (R164 (4)): a voice starts in step when its start on the page's
 * clock is at most the end of the main-view render that drew its piece +
 * 45 ms. One small function, so a ruling that moves the gate changes it here.
 */
export function startsInStep(startPerfMs: number, drawnPerfMs: number): boolean {
  return startPerfMs <= drawnPerfMs + HEARD_WINDOW_S * 1000;
}

/**
 * Why a voice R113's and R142's stagger would start out of step is dropped
 * (R165): "crowded" only when its render was ready by its drawn render's end
 * + 45 ms, so the stagger alone kept it out; "too-late" when it was not. Null
 * when the stagger lets it start in step.
 */
export function crowdedOrLate(readyPerfMs: number | null, drawnPerfMs: number, staggerStartPerfMs: number): "crowded" | "too-late" | null {
  if (startsInStep(staggerStartPerfMs, drawnPerfMs)) return null;
  return readyPerfMs !== null && readyPerfMs <= drawnPerfMs + HEARD_WINDOW_S * 1000 ? "crowded" : "too-late";
}

/** A 240 Hz display's frame: the soonest a stepped frame is shown. */
const SOONEST_PRESENT_S = 1 / 240;
/** A 30 fps frame: the latest the scheduler waits for one. */
export const LATEST_PRESENT_S = 1 / 30;

/**
 * How long until the frame just stepped is on screen: the last frame's length,
 * held to 1/240-1/30 s. A length that is not a number reads as the longest,
 * so the sound is late rather than early.
 */
export function presentDelayFor(frameDeltaSeconds: number): number {
  if (Number.isNaN(frameDeltaSeconds)) return LATEST_PRESENT_S;
  return Math.min(LATEST_PRESENT_S, Math.max(SOONEST_PRESENT_S, frameDeltaSeconds));
}

/**
 * The context time to start a set-down's render so that its onset is heard as
 * the contact frame is shown:
 *
 *   currentTime + max(0, presentDelay - outputLatency - onsetSeconds)
 *
 * When the output's latency and the onset already exceed the wait, it starts
 * now and is heard late by the difference. It never starts before now, even
 * when a latency is not a number.
 */
export function setDownStartTime(clock: AudioClock, presentDelaySeconds: number, onsetSeconds: number): number {
  return clock.currentTime + frameLeadFor(clock, presentDelaySeconds, onsetSeconds);
}

/**
 * A voice's frame lead, s: max(0, presentDelay - outputLatency - onsetSeconds),
 * the wait that has its onset heard as its contact frame is shown, never more
 * than that frame's present delay; 0 when a latency is not a number. Since
 * R164 (4) it counts toward the voice's deadline, its drawn render's end + 45 ms
 * (R132 had excluded it).
 */
export function frameLeadFor(clock: AudioClock, presentDelaySeconds: number, onsetSeconds: number): number {
  const lead = presentDelaySeconds - clock.outputLatency - onsetSeconds;
  return lead > 0 ? lead : 0;
}
