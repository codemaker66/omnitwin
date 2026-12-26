import { useCallback, useEffect, useRef, useState } from "react";
import type { Night } from "@omnitwin/types";
import type { NightRow } from "../../../lib/night-kept.js";

// ---------------------------------------------------------------------------
// What the presses of a night's panel come to: which are on their way, why
// one did not go, and what is said once one did. One that is kept on this
// device first is said to be here; the last of them is followed to the venue,
// and said to be there once it is.
//
// Pressed twice, a button does its work once. Where a press puts another
// button in its own place (Done gives way to Cleaned, the close to opening
// the night again), the second tap of the same finger is not a press on that.
// ---------------------------------------------------------------------------

/** How long a button that has just come where another was pressed takes no press. */
export const PRESS_SETTLES_MS = 500;

/** Said of a press that the venue refused: the panel has it first, with why and what can be done. */
export const NOT_TAKEN = "The venue did not take it. The reason is at the top of this night, with what you can do.";

/** What is said of a press that this device keeps first, and sends when it can. */
export interface KeptFirst {
  /** Said at the press: it is here. */
  readonly here: string;
  /** Said once the venue has it. */
  readonly there: string;
  /** What this device holds of it, waiting or not taken. */
  readonly about: (row: NightRow) => boolean;
  /** The night as the venue gave it has what was pressed. */
  readonly on: (night: Night) => boolean;
}

type Said = string | KeptFirst;

export interface Presses {
  readonly busy: ReadonlySet<string>;
  readonly problems: ReadonlyMap<string, string>;
  /** What was last pressed or sent, for the one line that says it aloud. */
  readonly said: string;
  /**
   * Does the work, which resolves why it was not done, or null; then says
   * `said`, asked for only then where that depends on what the work came to.
   * `after` names presses that this button takes the place of.
   */
  readonly press: (key: string, work: () => Promise<string | null>, said: Said | (() => Said), after?: (key: string) => boolean) => void;
  readonly say: (words: string) => void;
}

const NONE: ReadonlySet<string> = new Set();
const NO_PROBLEMS: ReadonlyMap<string, string> = new Map();
const NO_ROWS: readonly NightRow[] = [];

/** `night` is the open one as the venue last gave it, and `rows` what this device holds of the person's own, of any night. */
export function usePresses(night: Night | null = null, rows: readonly NightRow[] = NO_ROWS): Presses {
  const [busy, setBusy] = useState(NONE);
  const [problems, setProblems] = useState(NO_PROBLEMS);
  const [said, say] = useState("");
  const going = useRef(new Set<string>());
  const settled = useRef<{ readonly key: string; readonly atMs: number } | null>(null);
  const waits = useRef<KeptFirst | null>(null);
  /** The rows seen here waiting to be sent: one of them that is refused is news, whatever was pressed since. */
  const waiting = useRef(new Set<string>());

  // After every draw: a row that goes and the night that answers it come one after the other.
  useEffect(() => {
    for (const { id, refused } of rows) {
      if (refused === null) waiting.current.add(id);
      else if (waiting.current.delete(id)) say(NOT_TAKEN);
    }
    if (waits.current === null) return;
    const { there, about, on } = waits.current;
    const left = rows.filter(about);
    if (left.some((row) => row.refused === null)) return;
    // Nothing of it is left here: the night shows it. A night that was never read cannot, and what went from here then was sent or needed no sending.
    if (left.length === 0 && night !== null && !on(night)) return;
    waits.current = null;
    say(left.length === 0 ? there : NOT_TAKEN);
  });

  const press = useCallback((key: string, work: () => Promise<string | null>, words: Said | (() => Said), after?: (key: string) => boolean): void => {
    const before = settled.current;
    if (going.current.has(key)) return;
    if (before !== null && after?.(before.key) === true && performance.now() - before.atMs < PRESS_SETTLES_MS) return;
    going.current.add(key);
    setBusy(new Set(going.current));
    setProblems((known) => new Map([...known].filter(([one]) => one !== key)));
    // The same words twice are heard twice only when the line was empty between them.
    say("");
    void work().catch(() => "That did not work. Try again.").then((problem) => {
      going.current.delete(key);
      setBusy(new Set(going.current));
      if (problem === null) {
        settled.current = { key, atMs: performance.now() };
        const heard = typeof words === "function" ? words() : words;
        if (typeof heard !== "string") waits.current = heard;
        say(typeof heard === "string" ? heard : heard.here);
      } else setProblems((known) => new Map([...known, [key, problem]]));
    });
  }, []);

  return { busy, problems, said, press, say };
}
