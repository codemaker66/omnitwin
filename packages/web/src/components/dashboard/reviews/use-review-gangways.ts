import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { GANGWAY_DECIDED, gangwaysHold, gangwaysHoldWords, type GangwayDecision, type GangwaysHold, type ReviewGangways } from "@omnitwin/types";
import { decideGangways, getReviewGangways } from "../../../api/review-gangways.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded, settlesNothing } from "../../../lib/may-have-landed.js";
import { newOperationId } from "../../../lib/operation-id.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { keepWords } from "../desk-words.js";
import { useWatchedRead } from "../enquiries/use-watched-read.js";
import {
  FIRST_IN_DOUBT, MOVED_ON, NOBODY_CAN_TELL, NOT_ON_RECORD, UNTOLD, foundOf, gangwayPressRefused, gangwaysIn, layoutMovedOn, standingOf,
  type GangwayPress, type GangwayTarget,
} from "./gangway-press.js";

// ---------------------------------------------------------------------------
// The tight gangways of the open review: read as it opens, again each minute
// while somebody looks at the page, and after every press (T-NNN).
//
// A press is sent with a key made for what it says, so the same press sent
// again after a lost answer is saved once. After an answer that never came
// the gangways are read again before anything is said, and while nothing can
// be read the next reading settles it. What is said of a press stands only for
// as long as the decisions it was said of do.
// ---------------------------------------------------------------------------

/** How long a press is waited for, which the API may hold until a colleague's is through, and a reading. */
const PRESS_LIMIT_MS = 35_000;
const READ_LIMIT_MS = 15_000;
/** How often they are read again: a colleague's press tells this page nothing. */
const FOLLOW_MS = 60_000;

/** No version to read of, or an API from before gangways were decided. */
const NONE = "none";
type Read = ReviewGangways | typeof NONE;
const nothingOnItsWay = (): boolean => false;

/** What was said of a press that did not go through, or that nobody can tell about yet. */
interface Said {
  readonly target: string;
  readonly says: string;
  readonly ids: readonly string[];
  /** The decisions that stood on those places as it was said. */
  readonly of: string;
  readonly doubt: { readonly press: GangwayPress; readonly made: GangwayTarget; readonly decision: GangwayDecision } | null;
}

export interface ReviewGangwaysDesk {
  readonly status: "none" | "reading" | "failed" | "ready";
  readonly value: ReviewGangways | null;
  readonly reading: boolean;
  /** What stands between the layout and its approval; null where nothing does, or nothing is known. */
  readonly hold: GangwaysHold | null;
  /** The press that is on its way. */
  readonly work: { readonly target: string; readonly decision: GangwayDecision } | null;
  readonly problems: ReadonlyMap<string, string>;
  /** Said aloud once a press is on record. */
  readonly heard: string;
  /** The gangway or place that a press has just settled, for the keyboard. */
  readonly settled: { readonly target: string } | null;
  readonly again: () => void;
  readonly take: (now: ReviewGangways) => void;
  readonly decide: (target: GangwayTarget, decision: GangwayDecision, note: string | null) => void;
}

/** The record that a note on this gangway is kept under while it is written. */
export function gangwayNoteRecord(configId: string, target: string): string {
  return `${configId} ${target}`;
}

/** The answer to a press; past its time the press is called off, so that it is not made after the gangways were read again. */
async function inTime<T>(press: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const givenUp = new AbortController();
  const answer = await answeredWithin(press(givenUp.signal), PRESS_LIMIT_MS);
  if (answer.answered) return answer.value;
  givenUp.abort();
  throw new Error("No answer came in time.");
}

function heardOf(decision: GangwayDecision, target: GangwayTarget, now: ReviewGangways): string {
  const hold = gangwaysHold(now.places);
  return `${GANGWAY_DECIDED[decision]}: ${target.name}. ${hold === null ? "Every tight gangway is accepted." : gangwaysHoldWords(hold)}`;
}

export function useReviewGangways({ configId, name, reviewStatus, onMovedOn }: {
  readonly configId: string;
  /** What the layout is called, for words said after the person has gone on. */
  readonly name: string;
  /** Where the review stands: when it moves, who may decide moves with it. */
  readonly reviewStatus: string;
  /** The layout is not what the page showed: everything about it is to be read again. */
  readonly onMovedOn: () => void;
}): ReviewGangwaysDesk {
  const person = useAuthStore((state) => state.user?.id ?? "");
  const read = useWatchedRead<Read>(configId, async (signal) => await getReviewGangways(configId, signal) ?? NONE, nothingOnItsWay);
  const { again, take: takeRead } = read;
  const value = read.value === NONE ? null : read.value;
  const [work, setWork] = useState<ReviewGangwaysDesk["work"]>(null);
  const [said, setSaid] = useState<readonly Said[]>([]);
  const [heard, setHeard] = useState("");
  const [settled, setSettled] = useState<ReviewGangwaysDesk["settled"]>(null);
  const here = useRef(true), pressing = useRef(false);
  /** The key of each press that has no answer yet, by what it says. */
  const keys = useRef(new Map<string, string>());

  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  const stood = useRef(reviewStatus);
  useEffect(() => {
    if (stood.current === reviewStatus) return;
    stood.current = reviewStatus;
    again();
  }, [reviewStatus, again]);

  const idle = value !== null && !read.reading;
  useEffect(() => {
    if (!idle) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && !pressing.current) again(); }, FOLLOW_MS);
    return () => { window.clearInterval(timer); };
  }, [idle, value, again]);

  const done = (target: GangwayTarget, decision: GangwayDecision, now: ReviewGangways): void => {
    setHeard(heardOf(decision, target, now));
    setSettled({ target: target.key });
    keepWords(person, "gangway", gangwayNoteRecord(configId, target.key), null);
  };
  const doneRef = useRef(done);
  useLayoutEffect(() => { doneRef.current = done; });

  // Another reading: a press in doubt is settled by it, and words that are no longer of what stands go.
  useLayoutEffect(() => {
    if (value === null) return;
    for (const { doubt } of said) if (doubt !== null && foundOf(doubt.press, value) === "there") doneRef.current(doubt.made, doubt.decision, value);
    setSaid((all) => {
      const next = all.flatMap((one): readonly Said[] => {
        const of = standingOf(value, one.ids);
        if (one.doubt === null) return one.of === of ? [one] : [];
        const found = foundOf(one.doubt.press, value);
        return found === "there" ? [] : [{ ...one, says: found === "not there" ? NOT_ON_RECORD : UNTOLD, of, doubt: null }];
      });
      return next.length === all.length && next.every((one, index) => one === all[index]) ? all : next;
    });
    // Asked by each reading; what was said meanwhile was said of the one before it.
  }, [value]);

  const take = useCallback((now: ReviewGangways): void => { takeRead(() => now); }, [takeRead]);

  const decide = (target: GangwayTarget, decision: GangwayDecision, note: string | null): void => {
    if (pressing.current || value === null) return;
    const ids = target.places.map((place) => place.id);
    const press = {
      snapshotId: value.snapshotId, decision, ...(note === null ? {} : { note }),
      places: target.places.map((place) => ({ id: place.id, seen: place.decision?.id ?? null })),
    };
    const asked = JSON.stringify(press);
    const key = keys.current.get(asked) ?? newOperationId();
    keys.current.set(asked, key);
    const made: GangwayPress = { key, places: press.places };
    const before = said.find((one) => one.target === target.key)?.doubt ?? null;
    pressing.current = true;
    setWork({ target: target.key, decision });
    setSaid((all) => all.filter((one) => one.target !== target.key));

    const stop = (says: string, of: ReviewGangways, doubt: Said["doubt"] = null): void => {
      if (here.current) setSaid((all) => [...all.filter((one) => one.target !== target.key), { target: target.key, says, ids, of: standingOf(of, ids), doubt }]);
      else useToastStore.getState().addToast(`${name}, ${target.name}. ${says}`, "error", { stay: true, person });
    };
    const saved = (now: ReviewGangways): void => {
      keys.current.delete(asked);
      take(now);
      done(target, decision, now);
    };
    void (async (): Promise<void> => {
      try {
        saved(await inTime((signal) => decideGangways(configId, press, key, signal)));
      } catch (failure) {
        if (!saveMayHaveLanded(failure)) {
          // Turned away before it was looked at, it says nothing of the same press sent before it.
          const doubt = before !== null && settlesNothing(failure) ? before : null;
          if (doubt === null) keys.current.delete(asked);
          const now = gangwaysIn(failure);
          if (now !== null) take(now);
          if (layoutMovedOn(failure)) {
            stop(MOVED_ON, value);
            if (here.current) onMovedOn();
            again();
            return;
          }
          stop(doubt === null ? gangwayPressRefused(failure) : `${gangwayPressRefused(failure)} ${FIRST_IN_DOUBT}`, now ?? value, doubt);
          return;
        }
        const reading = await answeredWithin(getReviewGangways(configId).catch(() => null), READ_LIMIT_MS);
        const now = reading.answered ? reading.value : null;
        if (now === null) { stop(NOBODY_CAN_TELL, value, { press: made, made: target, decision }); return; }
        const found = foundOf(made, now);
        if (found === "there") { saved(now); return; }
        take(now);
        stop(found === "not there" ? NOT_ON_RECORD : UNTOLD, now);
      } finally {
        pressing.current = false;
        setWork(null);
      }
    })();
  };

  return {
    status: read.value === NONE ? "none" : value !== null ? "ready" : read.status === "failed" ? "failed" : "reading",
    value,
    reading: read.reading,
    hold: value === null || !value.mayDecide ? null : gangwaysHold(value.places),
    work,
    problems: new Map(said.map((one) => [one.target, one.says])),
    heard,
    settled,
    again,
    take,
    decide,
  };
}
