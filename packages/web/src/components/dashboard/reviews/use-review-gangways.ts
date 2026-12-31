import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { GANGWAY_DECIDED, gangwayKeyOf, gangwaysHold, gangwaysHoldWords, gangwaysOf, type GangwayDecision, type GangwayPlace, type GangwaysHold, type ReviewGangways } from "@omnitwin/types";
import { decideGangways, getReviewGangways } from "../../../api/review-gangways.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded, settlesNothing } from "../../../lib/may-have-landed.js";
import { newOperationId } from "../../../lib/operation-id.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { keepWords, recallWords } from "../desk-words.js";
import { useWatchedRead } from "../enquiries/use-watched-read.js";
import { gangwayLines, keysOf, type GangwayOnItsWay, type GangwayPanel, type GangwayPressMade, type GangwaySaid } from "./gangway-line.js";
import {
  FIRST_IN_DOUBT, NOBODY_CAN_TELL, NOT_ON_RECORD, UNTOLD, arrivedAfterAll, foundOf, gangwayPressRefused, gangwaysIn, layoutMovedOn, movedOnWords, versionSentSince,
  type GangwayTarget,
} from "./gangway-press.js";
import type { GangwayInDoubt } from "./review-message.js";

// ---------------------------------------------------------------------------
// The tight gangways of the open review: read as it opens, again each minute
// while somebody looks at the page, and after every press (T-1164).
//
// A press is sent with a key made for what it says, so the same press sent
// again after a lost answer is saved once. After an answer that never came
// the gangways are read again before anything is said, and while nothing can
// be read the next reading settles it. What is said of a press stays until the
// person presses there again or puts it away, or the press is on record after
// all: a colleague's decision takes it from nobody. Another version does, and
// says so itself. What the person is writing there by then, for another
// decision, is no part of that press: it stays, and they are told so.
//
// Wall after wall is decided faster than a slow line answers: a press on
// another gangway waits its turn (gangway-line.ts), and none is dropped without
// a word.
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

export interface ReviewGangwaysDesk {
  readonly status: "none" | "reading" | "failed" | "ready";
  readonly value: ReviewGangways | null;
  readonly reading: boolean;
  /** What stands between the layout and its approval; null where nothing does, or nothing is known. */
  readonly hold: GangwaysHold | null;
  /** The presses on their way, in the order they were made. No two are about the same place. */
  readonly work: readonly GangwayOnItsWay[];
  readonly problems: ReadonlyMap<string, string>;
  /** The presses that nobody can tell about yet. */
  readonly doubts: readonly GangwayInDoubt[];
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
  const work = gangwayLines.useWaiting(person, configId);
  const [said, setSaid] = useState<readonly GangwaySaid[]>([]);
  const [heard, setHeard] = useState("");
  const [sentSince, setSentSince] = useState<string | null>(null);
  const [settled, setSettled] = useState<ReviewGangwaysDesk["settled"]>(null);
  const latest = useRef(value);

  const stood = useRef(reviewStatus);
  useEffect(() => {
    if (stood.current === reviewStatus) return;
    stood.current = reviewStatus;
    again();
  }, [reviewStatus, again]);

  const idle = value !== null && !read.reading;
  useEffect(() => {
    if (!idle) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && gangwayLines.of(person, configId).waiting.length === 0) again(); }, FOLLOW_MS);
    return () => { window.clearInterval(timer); };
  }, [idle, value, again, person, configId]);

  /**
   * A press is on record. Where the person is writing for another decision there by now, on the gangway or on a place of
   * it, that stays open with its words: what comes back is what to say beside it, where nobody was waiting for this one.
   */
  const done = ({ press, made, decision, note }: GangwayPressMade, now: ReviewGangways): readonly GangwaySaid[] => {
    const gangways = new Set(made.places.map(({ id }) => gangwayKeyOf(id)));
    const near = now.places.filter(({ id }) => gangways.has(gangwayKeyOf(id)));
    const others = [...gangways, ...near.map(({ id }) => id)].filter((target) => {
      const written = recallWords(person, "gangway", gangwayNoteRecord(configId, target));
      return written !== null && !(target === made.key && written.decision === decision && written.note.trim() === (note ?? ""));
    });
    if (!others.includes(made.key)) {
      setHeard(heardOf(decision, made, now));
      setSettled({ target: made.key });
      keepWords(person, "gangway", gangwayNoteRecord(configId, made.key), null);
    }
    const about = new Set(press.places.map(({ id }) => id));
    return others.flatMap((target): readonly GangwaySaid[] => {
      const ids = near.filter(({ id }) => id === target || gangwayKeyOf(id) === target).map(({ id }) => id);
      return ids.some((id) => about.has(id)) ? [{ target, says: arrivedAfterAll(decision), ids, snapshotId: now.snapshotId, doubt: null }] : [];
    });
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
    const arrived = said.flatMap(({ doubt }) => (doubt !== null && foundOf(doubt.press, value) === "there" ? doneRef.current(doubt, value) : []));
    setSaid((all) => {
      const next = [...all.filter((one) => !arrived.some(({ target }) => target === one.target)).flatMap((one): readonly GangwaySaid[] => {
        const sentSince = one.snapshotId !== value.snapshotId;
        if (one.doubt === null || (sentSince && one.says === NOT_ON_RECORD)) return sentSince ? [] : [one];
        const found = foundOf(one.doubt.press, value);
        if (found === "there") return [];
        if (found === "not there" && one.says === NOT_ON_RECORD) return [one];
        return [{ ...one, says: found === "not there" ? NOT_ON_RECORD : UNTOLD, snapshotId: value.snapshotId, doubt: found === "not there" ? one.doubt : null }];
      }), ...arrived];
      return next.length === all.length && next.every((one, index) => one === all[index]) ? all : next;
    });
    // Asked by each reading; what was said meanwhile was said of the one before it.
  }, [value]);

  const take = useCallback((now: ReviewGangways): void => { takeRead(() => now); }, [takeRead]);

  // An answer goes to the panel that is open when it comes, whichever panel the press was made in.
  const panel: GangwayPanel = {
    standing: () => latest.current,
    take,
    saved: (one, now) => {
      take(now);
      done(one, now);
      // Decided here since, what was said of an earlier press on one of these places has been answered.
      const about = one.press.places.map(({ id }) => id);
      setSaid((all) => all.filter((earlier) => earlier.doubt !== null || !overlaps([earlier], about)));
    },
    stopped: (one) => { setSaid((all) => [...all.filter(({ target }) => target !== one.target), one]); },
    movedOn: () => { onMovedOn(); again(); },
  };
  const panelRef = useRef(panel);
  useLayoutEffect(() => { panelRef.current = panel; });
  useLayoutEffect(() => {
    const line = gangwayLines.of(person, configId);
    line.open = panelRef;
    return () => { if (line.open === panelRef) line.open = null; };
  }, [person, configId]);

  const decide = (target: GangwayTarget, decision: GangwayDecision, note: string | null): void => {
    const ids = target.places.map((place) => place.id), line = gangwayLines.of(person, configId), keys = keysOf(line);
    if (value === null || overlaps(line.waiting, ids)) return;
    const press = {
      snapshotId: value.snapshotId, decision, ...(note === null ? {} : { note }),
      places: target.places.map((place) => ({ id: place.id, seen: place.decision?.id ?? null })),
    };
    const asked = JSON.stringify(press);
    const key = keys.get(asked) ?? newOperationId();
    keys.set(asked, key);
    const one: GangwayPressMade = { press: { key, places: press.places }, made: target, decision, note };
    const before = said.find((one) => one.target === target.key)?.doubt ?? null;
    setSaid((all) => all.filter((one) => one.target !== target.key));

    /** The panel that is open by the time an answer is there, and what it shows. */
    const open = (): GangwayPanel | null => line.open?.current ?? null;
    const standing = (): ReviewGangways => open()?.standing() ?? value;
    const tell = (says: string, about = target.name): void => { useToastStore.getState().addToast(`${name}, ${about}. ${says}`, "error", { stay: true, person }); };
    const stop = (says: string, of: ReviewGangways, doubt: GangwaySaid["doubt"] = null): void => {
      const panelOpen = open();
      if (panelOpen === null) tell(says);
      else panelOpen.stopped({ target: target.key, says, ids, snapshotId: of.snapshotId, doubt });
    };
    const saved = (now: ReviewGangways): void => {
      keys.delete(asked);
      const panelOpen = open();
      if (panelOpen !== null) { panelOpen.saved(one, now); return; }
      const record = gangwayNoteRecord(configId, target.key), written = recallWords(person, "gangway", record);
      if (written?.decision === decision && written.note.trim() === (note ?? "")) keepWords(person, "gangway", record, null);
    };
    const send = async (): Promise<void> => {
      try {
        saved(await inTime((signal) => decideGangways(configId, press, key, signal)));
      } catch (failure) {
        if (!saveMayHaveLanded(failure)) {
          // Turned away before it was looked at, it says nothing of the same press sent before it.
          const doubt = before !== null && settlesNothing(failure) ? before : null;
          if (doubt === null) keys.delete(asked);
          const now = gangwaysIn(failure);
          if (now !== null) open()?.take(now);
          if (layoutMovedOn(failure)) {
            // Beside the gangway it would go with the reading that comes next, before anybody has read it.
            // Those that waited were about the same version, and are not sent.
            tell(movedOnWords(failure, open() !== null), line.waiting.map((waits) => waits.name).join(", "));
            gangwayLines.keepTheFirst(person, configId);
            open()?.movedOn();
            return;
          }
          stop(doubt === null ? gangwayPressRefused(failure) : `${gangwayPressRefused(failure)} ${FIRST_IN_DOUBT}`, now ?? standing(), doubt);
          return;
        }
        const reading = await answeredWithin(getReviewGangways(configId).catch(() => null), READ_LIMIT_MS);
        const now = reading.answered ? reading.value : null;
        if (now === null) { stop(NOBODY_CAN_TELL, standing(), one); return; }
        const found = foundOf(one.press, now);
        if (found === "there") { saved(now); return; }
        open()?.take(now);
        if (found === "not there") stop(NOT_ON_RECORD, now, one);
        else stop(UNTOLD, now);
      }
    };
    gangwayLines.join(person, configId, { target: target.key, name: target.name, decision, ids, send });
  };

  return {
    status: read.value === NONE ? "none" : value !== null ? "ready" : read.status === "failed" ? "failed" : "reading",
    value,
    reading: read.reading,
    hold: value === null || !value.mayDecide ? null : gangwaysHold(value.places),
    work,
    problems: new Map(said.map((one) => [one.target, one.says])),
    doubts: said.flatMap(({ ids, doubt, says }) => (doubt === null ? [] : [{ ids, decision: doubt.decision, notSoFar: says === NOT_ON_RECORD }])),
    heard,
    sentSince,
    settled,
    again,
    take,
    decide,
    putAway: (target) => { setSaid((all) => all.filter((one) => one.target !== target)); },
  };
}
