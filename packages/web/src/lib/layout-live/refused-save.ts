// ---------------------------------------------------------------------------
// A save refused in the live room, and when it goes again.
//
// Two planners in one layout each save against the revision they hold. The
// save that arrives second is refused (409) and can land only once the newer
// copy is taken in. In the live room the rules for merging always give a
// result (rebaseOntoServer: each keeps what they changed, and takes the rest),
// so nobody there is asked to choose a version (stores/editor-store
// saveDocument). What is left is when to try again, without a stream of
// requests, and without the two planners meeting each other in step:
//
//   - Each refused save reads the newest copy, which is taken in, and the
//     work is saved again on it at once: SAVES_IN_A_ROW saves in a row at
//     most, counting the one first refused.
//   - Then a wait: 1, 2, 4, then 8 s each time, each a random length between
//     half of that and all of it, so that two planners refused against each
//     other do not try again together. A read that fails waits too.
//   - While a wait runs, the autosave's own ticks send nothing: its end sends
//     whatever is unsaved then. A save sent another way first (Save, Send,
//     the page hiding, another layout opening) is that try, brought forward.
//   - A save that lands, or fails another way, starts the waits again from
//     the shortest.
//
// The cost at most: each refused save one read; a run of saves in a row three
// saves and three reads; and waits alone start at most eighteen runs in a
// minute (waits of at least 0.5, 1 and 2 s, then 4 s each: seventeen fit), so
// 54 saves and 54 reads, beside allowances of 120 saves and 180 reads a
// minute. Any other run is begun by the person (a change's autosave, a press
// let go, Save or Send), and only while no wait runs.
// ---------------------------------------------------------------------------

/** Saves sent one after another, each on the newest copy, before a wait. */
export const SAVES_IN_A_ROW = 3;

/** The longest each wait in turn can be; the last repeats. Each is between half of this and all of it. */
export const REFUSED_SAVE_WAITS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000];

const LONGEST_WAIT_MS = 8_000;

/** How long the next wait is, after `waitsSoFar` waits since a save last landed. */
export function waitBeforeSavingAgain(waitsSoFar: number, random: () => number): number {
  const step = Math.min(Math.max(Math.floor(waitsSoFar), 0), REFUSED_SAVE_WAITS_MS.length - 1);
  const longest = REFUSED_SAVE_WAITS_MS[step] ?? LONGEST_WAIT_MS;
  const drawn = random();
  const share = Number.isFinite(drawn) ? Math.min(Math.max(drawn, 0), 1) : 1;
  return Math.round(longest / 2 + share * (longest / 2));
}

/**
 * The wait between one open layout's refused saves. One wait runs at most,
 * for the layout, and the opening of it, it was started in: another opening
 * is never held back by it, and its try does nothing there.
 */
export class RefusedSaveWaits {
  #layout: { readonly session: number; readonly configId: string } | null = null;
  #waits = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  readonly #random: () => number;

  constructor(random: () => number = () => Math.random()) {
    this.#random = random;
  }

  /** A save of this layout is going. One sent while a wait runs is that wait's try, brought forward. */
  sending(session: number, configId: string): void {
    this.#enter(session, configId);
    this.#clearTimer();
  }

  /**
   * No more may go at once: wait, then `saveAgain`, unless a save goes first
   * or the layout is left. Answers how long the wait is.
   */
  wait(session: number, configId: string, saveAgain: () => void): number {
    this.#enter(session, configId);
    this.#clearTimer();
    const ms = waitBeforeSavingAgain(this.#waits, this.#random);
    this.#waits += 1;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      saveAgain();
    }, ms);
    return ms;
  }

  /** Whether a wait runs for this layout, as opened this time. */
  waiting(session: number, configId: string): boolean {
    return this.#timer !== null && this.#holds(session, configId);
  }

  /** A save landed, or failed another way: no wait runs, and the next is the shortest. */
  stop(): void {
    this.#clearTimer();
    this.#waits = 0;
  }

  /** Another layout, or another opening of this one, starts from nothing. */
  #enter(session: number, configId: string): void {
    if (!this.#holds(session, configId)) {
      this.stop();
      this.#layout = { session, configId };
    }
  }

  #holds(session: number, configId: string): boolean {
    return this.#layout !== null && this.#layout.session === session && this.#layout.configId === configId;
  }

  #clearTimer(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
