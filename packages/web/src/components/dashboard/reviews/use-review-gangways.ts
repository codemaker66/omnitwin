import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { GANGWAY_DECIDED, gangwaysHold, gangwaysHoldWords, gangwaysOf, type GangwayDecision, type GangwayPlace, type GangwaysHold, type ReviewGangways } from "@omnitwin/types";
import { decideGangways, getReviewGangways } from "../../../api/review-gangways.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded, settlesNothing } from "../../../lib/may-have-landed.js";
import { newOperationId } from "../../../lib/operation-id.js";
import { holdPage } from "../../../lib/page-leave.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { keepWords } from "../desk-words.js";
import { useWatchedRead } from "../enquiries/use-watched-read.js";
import {
  FIRST_IN_DOUBT, MOVED_ON, NOBODY_CAN_TELL, NOT_ON_RECORD, UNTOLD, foundOf, gangwayPressRefused, gangwaysIn, layoutMovedOn, versionSentSince,
  type GangwayPress, type GangwayTarget,
} from "./gangway-press.js";

// ---------------------------------------------------------------------------
// The tight gangways of the open review: read as it opens, again each minute
// while somebody looks at the page, and after every press (T-NNN).
//
// A press is sent with a key made for what it says, so the same press sent
// again after a lost answer is saved once. After an answer that never came
// the gangways are read again before anything is said, and while nothing can
// be read the next reading settles it. What is said of a press stays until the
// person presses there again or puts it away, or the press is on record after
// all: a colleague's decision takes it from nobody. Another version does, and
// says so itself.
//
// Wall after wall is decided faster than a slow line answers: a press on
// another gangway waits its turn, and none is dropped without a word.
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
  /** The version that it was said of. */
  readonly snapshotId: string;
  /** The press, for as long as it may still turn out to be on record. */
  readonly doubt: { readonly press: GangwayPress; readonly made: GangwayTarget; readonly decision: GangwayDecision } | null;
}

/** A press on its way: the first one is with the API, the others wait for it. */
export interface GangwayOnItsWay {
  readonly target: string;
  readonly decision: GangwayDecision;
  readonly ids: readonly string[];
}
interface Waiting extends GangwayOnItsWay {
  readonly name: string;
  readonly send: () => Promise<void>;
}

export interface ReviewGangwaysDesk {
  readonly status: "none" | "reading" | "failed" | "ready";
  readonly value: ReviewGangways | null;
  readonly reading: boolean;
  /** What stands between the layout and its approval; null where nothing does, or nothing is known. */
  readonly hold: GangwaysHold | null;
  /** The presses on their way, in the order they were made. No two are about the same place. */
  readonly work: readonly GangwayOnItsWay[];
  readonly problems: ReadonlyMap<string, string>;
  /** Said aloud once a press is on record, and when another version has come. */
  readonly heard: string;
  /** That another version was sent while one was open here; null while there was none. */
  readonly sentSince: string | null;
  /** The gangway or place that a press has just settled, for the keyboard. */
  readonly settled: { readonly target: string } | null;
  readonly again: () => void;
  readonly take: (now: ReviewGangways) => void;
  readonly decide: (target: GangwayTarget, decision: GangwayDecision, note: string | null) => void;
  /** What was said of the last press there has been read, and can go. */
  readonly putAway: (target: string) => void;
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

/** How the places of a gangway stand that a press there was not about: "1 there is still refused." */
function restThere(places: readonly GangwayPlace[]): readonly string[] {
  const said = (decision: GangwayDecision | null, one: string, many: string): readonly string[] => {
    const count = places.filter((place) => (place.decision?.decision ?? null) === decision).length;
    return count === 0 ? [] : [`${String(count)} there ${count === 1 ? one : many}.`];
  };
  return [
    ...said(null, "still needs a decision", "still need a decision"), ...said("denied", "is still refused", "are still refused"),
    ...said("adjustment-requested", "is still to be changed", "are still to be changed"), ...said("approved", "is accepted", "are accepted"),
  ];
}

/** What is said aloud of a press: what it decided, how the rest of that gangway stands, and what holds the approval up elsewhere. */
function heardOf(decision: GangwayDecision, target: GangwayTarget, now: ReviewGangways): string {
  const about = new Set(target.places.map((place) => place.id));
  const group = gangwaysOf(now.places).find(({ places }) => places.some((place) => about.has(place.id)));
  const rest = group?.places.filter((place) => !about.has(place.id)) ?? [];
  const what = rest.length > 0 && group?.key === target.key ? `${about.size === 1 ? "1 place" : `${String(about.size)} places`} at ${target.name}` : target.name;
  const hold = gangwaysHold(now.places), other = (name: string): boolean => name !== group?.name;
  // Of the others, by the names that they have beside this one: "the wall (2)".
  const elsewhere = hold === null ? "Every tight gangway is accepted." : gangwaysHoldWords({
    waiting: hold.waiting - (group?.places.some((place) => place.decision === null) === true ? 1 : 0),
    refused: hold.refused.filter(other), toChange: hold.toChange.filter(other),
  });
  return [`${GANGWAY_DECIDED[decision]}: ${what}.`, ...restThere(rest), elsewhere].filter((words) => words !== "").join(" ");
}

/** Whether a press on its way, or what was said of one, is about one of these places. */
export function overlaps(work: readonly Pick<GangwayOnItsWay, "ids">[], ids: readonly string[]): boolean {
  return work.some((one) => one.ids.some((id) => ids.includes(id)));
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
  const [work, setWork] = useState<ReviewGangwaysDesk["work"]>([]);
  const [said, setSaid] = useState<readonly Said[]>([]);
  const [heard, setHeard] = useState("");
  const [sentSince, setSentSince] = useState<string | null>(null);
  const [settled, setSettled] = useState<ReviewGangwaysDesk["settled"]>(null);
  const here = useRef(true), latest = useRef(value);
  /** The presses that are not through yet: they go one after another, also once the person has gone on to another page. */
  const line = useRef<readonly Waiting[]>([]);
  /** The browser asks before the page is closed over them. */
  const hold = useRef((event: BeforeUnloadEvent): void => { holdPage(event); });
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
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && line.current.length === 0) again(); }, FOLLOW_MS);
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
    const was = latest.current;
    latest.current = value;
    if (was !== null && was.version < value.version) {
      const words = versionSentSince(was.version, value.version);
      setSentSince(words);
      setHeard(words);
    }
    for (const { doubt } of said) if (doubt !== null && foundOf(doubt.press, value) === "there") doneRef.current(doubt.made, doubt.decision, value);
    setSaid((all) => {
      const next = all.flatMap((one): readonly Said[] => {
        const sentSince = one.snapshotId !== value.snapshotId;
        if (one.doubt === null || (sentSince && one.says === NOT_ON_RECORD)) return sentSince ? [] : [one];
        const found = foundOf(one.doubt.press, value);
        if (found === "there") return [];
        if (found === "not there" && one.says === NOT_ON_RECORD) return [one];
        return [{ ...one, says: found === "not there" ? NOT_ON_RECORD : UNTOLD, snapshotId: value.snapshotId, doubt: found === "not there" ? one.doubt : null }];
      });
      return next.length === all.length && next.every((one, index) => one === all[index]) ? all : next;
    });
    // Asked by each reading; what was said meanwhile was said of the one before it.
  }, [value]);

  const take = useCallback((now: ReviewGangways): void => { takeRead(() => now); }, [takeRead]);

  /** Sends the first press that waits, and when it is through the next. */
  const goOn = (): void => {
    const first = line.current[0];
    if (first === undefined) { window.removeEventListener("beforeunload", hold.current); return; }
    void first.send().finally(() => {
      line.current = line.current.filter((one) => one !== first);
      setWork(line.current);
      goOn();
    });
  };

  const decide = (target: GangwayTarget, decision: GangwayDecision, note: string | null): void => {
    const ids = target.places.map((place) => place.id);
    if (value === null || overlaps(line.current, ids)) return;
    const press = {
      snapshotId: value.snapshotId, decision, ...(note === null ? {} : { note }),
      places: target.places.map((place) => ({ id: place.id, seen: place.decision?.id ?? null })),
    };
    const asked = JSON.stringify(press);
    const key = keys.current.get(asked) ?? newOperationId();
    keys.current.set(asked, key);
    const made: GangwayPress = { key, places: press.places };
    const before = said.find((one) => one.target === target.key)?.doubt ?? null;
    setSaid((all) => all.filter((one) => one.target !== target.key));

    /** What the page shows by the time an answer is there. */
    const standing = (): ReviewGangways => latest.current ?? value;
    const tell = (says: string, about = target.name): void => { useToastStore.getState().addToast(`${name}, ${about}. ${says}`, "error", { stay: true, person }); };
    const stop = (says: string, of: ReviewGangways, doubt: Said["doubt"] = null): void => {
      if (here.current) setSaid((all) => [...all.filter((one) => one.target !== target.key), { target: target.key, says, ids, snapshotId: of.snapshotId, doubt }]);
      else tell(says);
    };
    const saved = (now: ReviewGangways): void => {
      keys.current.delete(asked);
      take(now);
      // Decided here since, what was said of an earlier press on one of these places has been answered.
      setSaid((all) => all.filter((one) => one.doubt !== null || !overlaps([one], ids)));
      doneRef.current(target, decision, now);
    };
    const send = async (): Promise<void> => {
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
            // Beside the gangway it would go with the reading that comes next, before anybody has read it.
            // Those that waited were about the same version, and are not sent.
            tell(MOVED_ON, line.current.map((one) => one.name).join(", "));
            line.current = line.current.slice(0, 1);
            if (here.current) onMovedOn();
            again();
            return;
          }
          stop(doubt === null ? gangwayPressRefused(failure) : `${gangwayPressRefused(failure)} ${FIRST_IN_DOUBT}`, now ?? standing(), doubt);
          return;
        }
        const reading = await answeredWithin(getReviewGangways(configId).catch(() => null), READ_LIMIT_MS);
        const now = reading.answered ? reading.value : null;
        if (now === null) { stop(NOBODY_CAN_TELL, standing(), { press: made, made: target, decision }); return; }
        const found = foundOf(made, now);
        if (found === "there") { saved(now); return; }
        take(now);
        if (found === "not there") stop(NOT_ON_RECORD, now, { press: made, made: target, decision });
        else stop(UNTOLD, now);
      }
    };
    line.current = [...line.current, { target: target.key, name: target.name, decision, ids, send }];
    setWork(line.current);
    if (line.current.length > 1) return;
    window.addEventListener("beforeunload", hold.current);
    goOn();
  };

  return {
    status: read.value === NONE ? "none" : value !== null ? "ready" : read.status === "failed" ? "failed" : "reading",
    value,
    reading: read.reading,
    hold: value === null || !value.mayDecide ? null : gangwaysHold(value.places),
    work,
    problems: new Map(said.map((one) => [one.target, one.says])),
    heard,
    sentSince,
    settled,
    again,
    take,
    decide,
    putAway: (target) => { setSaid((all) => all.filter((one) => one.target !== target)); },
  };
}
