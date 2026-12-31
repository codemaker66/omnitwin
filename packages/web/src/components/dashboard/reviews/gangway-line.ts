import type { GangwayDecision, ReviewGangways } from "@omnitwin/types";
import { pressLines, type PressInLine, type PressLine } from "../../../lib/press-line.js";
import type { GangwayPress, GangwayTarget } from "./gangway-press.js";

// ---------------------------------------------------------------------------
// The presses on the tight gangways of a review that are on their way (T-1164).
//
// They wait for one another in a line of their own for each review
// (lib/press-line.ts), and not in the panel that they were made in: a review
// that is opened again knows of them, its approval still waits, and an answer
// goes to the panel that is open when it comes.
// ---------------------------------------------------------------------------

/** A press on its way. */
export interface GangwayOnItsWay {
  readonly target: string;
  readonly decision: GangwayDecision;
  readonly ids: readonly string[];
}

export interface WaitingPress extends GangwayOnItsWay, PressInLine {
  /** What it is about, for words said after the review was closed. */
  readonly name: string;
}

/** A press as it was made, for as long as it may still turn out to be on record. */
export interface GangwayPressMade {
  readonly press: GangwayPress;
  readonly made: GangwayTarget;
  readonly decision: GangwayDecision;
  readonly note: string | null;
}

/** What was said of a press that did not go through, or that nobody can tell about yet. */
export interface GangwaySaid {
  readonly target: string;
  readonly says: string;
  readonly ids: readonly string[];
  /** The version that it was said of. */
  readonly snapshotId: string;
  readonly doubt: GangwayPressMade | null;
}

/** What the panel that is open does with an answer. */
export interface GangwayPanel {
  /** The gangways as it shows them. */
  readonly standing: () => ReviewGangways | null;
  readonly take: (now: ReviewGangways) => void;
  readonly saved: (one: GangwayPressMade, now: ReviewGangways) => void;
  readonly stopped: (said: GangwaySaid) => void;
  /** The layout is not what it showed. */
  readonly movedOn: () => void;
}

export const gangwayLines = pressLines<WaitingPress, GangwayPanel>((count) =>
  count === 1 ? "a decision on a tight gangway" : `${String(count)} decisions on tight gangways`);

const keys = new WeakMap<PressLine<WaitingPress, GangwayPanel>, Map<string, string>>();

/** The key of each press of a line that has no answer yet, by what it says: sent again, it is that press. */
export function keysOf(line: PressLine<WaitingPress, GangwayPanel>): Map<string, string> {
  const known = keys.get(line) ?? new Map<string, string>();
  keys.set(line, known);
  return known;
}
