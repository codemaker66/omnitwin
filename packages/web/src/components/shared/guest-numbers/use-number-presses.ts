import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from "react";
import { departmentKey, sameNumbers, type EventNumbers, type NumbersSeen } from "@omnitwin/types";
import { sayTheyKnow, takeBackSaid } from "../../../api/numbers-seen.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { holdPage } from "../../../lib/page-leave.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { askedFirst, changedMeanwhile, pressOf, type AskedFirst, type RowRead } from "./asked-first.js";
import { readNow, type Shown } from "./numbers-seen-reading.js";
import {
  FIRST_IN_DOUBT, FIRST_UNTOLD, NOBODY_CAN_TELL, foundOf, pressRefused, rowOf, takenBackWords, toldWords, type NumbersPress, type Pressed,
} from "./numbers-seen-words.js";

// ---------------------------------------------------------------------------
// The presses beside the departments (T-NNN).
//
// They are made one after another on the telephone, faster than a slow line
// answers: each waits its turn, and none is dropped without a word. Each is for
// what stood on the page as it was made. After an answer that never came
// everything is read again before anything is said; while nothing can be read,
// the next reading settles it.
//
// The page is read again by itself. A sentence about a press stands only for as
// long as what it was said of does; and where a reading has put something else
// in a row than the person last had before them, a press there asks first
// (asked-first.ts).
// ---------------------------------------------------------------------------

/** How long a press is waited for, which the API may hold until a colleague's is through. */
const PRESS_LIMIT_MS = 35_000;

/** The answer to a press; past its time the press is called off, so that it is not made after the place was read again. */
async function inTime<T>(press: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const givenUp = new AbortController();
  const answer = await answeredWithin(press(givenUp.signal), PRESS_LIMIT_MS);
  if (answer.answered) return answer.value;
  givenUp.abort();
  throw new Error("No answer came in time.");
}

/** What was said of a press beside a department. */
export interface Said {
  readonly name: string;
  /** It is on record. Whatever else came of it is said as an alert. */
  readonly done: boolean;
  readonly says: string;
  /** The reading that stood on the page then: it is said only while the next ones have the same. */
  readonly of: NumbersSeen;
  /** The press that nobody can tell about yet: the next reading says. */
  readonly doubt: Pressed | null;
}

/** Whether what it was said of still stands: the three numbers, the last word of that department, and that it is asked at all. */
function stillSo({ name, of }: Said, now: NumbersSeen): boolean {
  const [was, is] = [rowOf(of, name), rowOf(now, name)];
  return sameNumbers(of.numbers, now.numbers) && of.over === now.over && (was === undefined) === (is === undefined) && was?.last?.id === is?.last?.id;
}

const rowsIn = (place: HTMLElement | null): readonly HTMLElement[] => [...(place?.querySelectorAll<HTMLElement>("[data-department]") ?? [])];
export const rowIn = (place: HTMLElement | null, name: string): HTMLElement | undefined => rowsIn(place).find((row) => row.dataset["department"] === departmentKey(name));

/** How each row stood when the person last had it before them; one that is new to the list is read as it comes. */
type RowsRead = ReadonlyMap<string, RowRead>;
const asItIs = (seen: NumbersSeen, name: string): RowRead => ({ numbers: seen.numbers, last: rowOf(seen, name)?.last ?? null });
const rowsRead = (seen: NumbersSeen, before: RowsRead = new Map()): RowsRead =>
  new Map(seen.departments.map(({ name }) => [departmentKey(name), before.get(departmentKey(name)) ?? asItIs(seen, name)]));
/** The person has these numbers before them, whichever row they are at. */
const withNumbers = (rows: RowsRead, numbers: EventNumbers): RowsRead => new Map([...rows].map(([key, row]) => [key, { ...row, numbers }]));

export interface OnItsWay { readonly name: string; readonly what: NumbersPress }
interface Waiting extends OnItsWay { readonly send: () => Promise<void> }

export interface NumberPresses {
  /** The presses on their way, in the order they were made: one for a department at most. */
  readonly work: readonly OnItsWay[];
  /** What is said of those before. */
  readonly says: readonly Said[];
  /** That the numbers changed under somebody, until they have said what they told whom; null while none did. */
  readonly changed: string | null;
  /** What is asked before a press is made; null while nothing is. */
  readonly asking: AskedFirst | null;
  /** The button beside a department. */
  readonly press: (name: string) => void;
  /** The answer to what is asked: the press that is made, or null to leave it. */
  readonly answer: (made: Pressed | null) => void;
}

export function useNumberPresses({ person, eventId, eventName, shown: { seen, moved }, mine, placeRef, pressing, onTake }: {
  readonly person: string;
  readonly eventId: string;
  readonly eventName: string;
  readonly shown: Shown;
  /** The numbers that this person saved here last. */
  readonly mine: EventNumbers | null;
  readonly placeRef: RefObject<HTMLElement>;
  /** A press is on its way: its answer says how everything stands. */
  readonly pressing: MutableRefObject<boolean>;
  readonly onTake: (seen: NumbersSeen) => void;
}): NumberPresses {
  const [work, setWork] = useState<readonly OnItsWay[]>([]);
  const [said, setSaid] = useState<readonly Said[]>([]);
  const [had, setHad] = useState<RowsRead>(() => rowsRead(seen));
  const [asking, setAsking] = useState<AskedFirst | null>(null);
  const here = useRef(true), latest = useRef(seen);
  const focusNext = useRef<string | null>(null);
  /** They go one after another, also once the person has gone on to another page. */
  const line = useRef<readonly Waiting[]>([]);
  /** The browser asks before the page is closed over them. */
  const hold = useRef((event: BeforeUnloadEvent): void => { holdPage(event); });

  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  /** `numbers`: the ones they have before them, where a reading brought others along with why a press came to nothing. */
  const hasRead = (name: string, now: NumbersSeen, numbers = now.numbers): void => {
    setHad((rows) => new Map([...rows, [departmentKey(name), { ...asItIs(now, name), numbers }]]));
  };
  // Another reading: a press in doubt is settled by it, and a sentence that is no longer of what stands goes.
  // Numbers just changed on this page say nothing of a press.
  useLayoutEffect(() => {
    latest.current = seen;
    setHad((rows) => rowsRead(seen, rows));
    const settles = (one: Said): boolean => one.doubt !== null && !moved && one.of !== seen;
    for (const one of said) if (one.doubt !== null && settles(one) && foundOf(one.doubt, seen).is === "there") hasRead(one.name, seen);
    setSaid((all) => all.flatMap((one): readonly Said[] => {
      if (one.doubt === null) return stillSo(one, seen) ? [one] : [];
      if (!settles(one)) return [one];
      const { is, says } = foundOf(one.doubt, seen);
      return [{ name: one.name, done: is === "there", says, of: seen, doubt: null }];
    }));
    // Asked by each reading; what was said meanwhile was said of the one before it.
  }, [seen, moved]);
  // Each Save once: this list may have gone and come back since the last one.
  const saved = useRef(mine);
  useLayoutEffect(() => {
    if (mine === null || mine === saved.current) return;
    saved.current = mine;
    setHad((rows) => withNumbers(rows, mine));
  }, [mine]);
  // Other numbers are another list, and its rows are as high as they need to be.
  const { headcountExpected, headcountGuaranteed, headcountSetFor } = seen.numbers;
  useLayoutEffect(() => {
    for (const row of rowsIn(placeRef.current)) row.style.minHeight = "";
  }, [headcountExpected, headcountGuaranteed, headcountSetFor, placeRef]);
  useLayoutEffect(() => {
    if (focusNext.current === null) return;
    const row = rowIn(placeRef.current, focusNext.current);
    focusNext.current = null;
    // Somebody who has gone on, to the next department too, keeps their place. The row was in sight as it was pressed: the page stays where it is.
    const now = document.activeElement;
    if (now === null || now === document.body || row?.contains(now) === true) row?.focus({ preventScroll: true });
  });

  const say = (one: Said): void => { setSaid((all) => [...all.filter(({ name }) => name !== one.name), one]); };
  /** It is on record as `now` says: beside the list, or aloud where the person has gone on. */
  const done = (name: string, now: NumbersSeen, says: string): void => {
    onTake(now);
    if (!here.current) { useToastStore.getState().addToast(`${eventName}. ${says}`, "success", { person }); return; }
    say({ name, done: true, says, of: now, doubt: null });
    hasRead(name, now);
    focusNext.current = name;
  };
  const stop = (name: string, says: string, of: NumbersSeen, doubt: Pressed | null): void => {
    if (here.current) say({ name, done: false, says, of, doubt });
    else useToastStore.getState().addToast(`${eventName}, ${name}. ${says}`, "error", { stay: true, person });
  };

  /** Makes one press, and says what came of it. `before`: one on the same department that nobody can tell about yet. */
  const send = async (made: Pressed, before: Pressed | null): Promise<void> => {
    const { what, name, numbers, over } = made;
    try {
      if (what === "told") {
        const answer = await inTime((signal) => sayTheyKnow(eventId, { department: name, numbers }, signal));
        done(name, answer.seen, toldWords(answer));
      } else {
        done(name, await inTime((signal) => takeBackSaid(eventId, over?.id ?? "", signal)), takenBackWords(name));
      }
    } catch (failure) {
      // Refused, this one did nothing, and says nothing of one before it that had no answer.
      const refused = !saveMayHaveLanded(failure);
      const doubt = refused ? before : made;
      // Refused, the page may show an old list or an old number. With no answer, the record says what became of it.
      const now = await readNow(eventId);
      if (now === null) {
        const why = pressRefused(failure, what, true);
        stop(name, !refused ? NOBODY_CAN_TELL[what] : doubt === null ? why : `${why} ${FIRST_IN_DOUBT}`, latest.current, doubt);
        return;
      }
      // By now the button that was pressed may be another one, or gone.
      const still = pressOf(now, name) === what;
      const found = foundOf(doubt ?? made, now);
      if (doubt !== null && found.is === "there") { done(name, now, found.says); return; }
      onTake(now);
      // The press was for the numbers it was made for: other ones are asked about before the next.
      hasRead(name, now, numbers);
      const why = pressRefused(failure, what, still);
      stop(name, !refused ? found.says : doubt !== null && found.is === "untold" ? `${why} ${FIRST_UNTOLD}` : why, now, null);
      if (!still) focusNext.current = name;
    }
  };

  /** Sends the first press that waits, and when it is through the next. */
  const goOn = (): void => {
    const first = line.current[0];
    pressing.current = first !== undefined;
    if (first === undefined) { window.removeEventListener("beforeunload", hold.current); return; }
    void first.send().finally(() => {
      line.current = line.current.filter((one) => one !== first);
      setWork(line.current);
      goOn();
    });
  };
  const make = (made: Pressed, stood: EventNumbers): void => {
    const { name, what } = made;
    if (line.current.some((one) => one.name === name)) return;
    const before = said.find((one) => one.name === name)?.doubt ?? null;
    // Shorter words in one row move no button of the next.
    for (const row of rowsIn(placeRef.current)) row.style.minHeight = `${String(row.getBoundingClientRect().height)}px`;
    // Whoever says that one department knows the numbers that stand has read them.
    if (what === "told" && sameNumbers(made.numbers, stood)) setHad((rows) => withNumbers(rows, stood));
    // What went wrong with another department is still to be done.
    setSaid((all) => all.filter((one) => !one.done && one.name !== name));
    line.current = [...line.current, { name, what, send: () => send(made, before) }];
    setWork(line.current);
    if (line.current.length > 1) return;
    window.addEventListener("beforeunload", hold.current);
    goOn();
  };

  const asked = (name: string): AskedFirst | null => askedFirst(name, had.get(departmentKey(name)) ?? asItIs(seen, name), seen);
  // Said for as long as somebody has yet to be told the new ones.
  const was = seen.departments.map(({ name }) => (pressOf(seen, name) === "told" ? asked(name)?.was ?? null : null)).find((numbers) => numbers !== null) ?? null;
  return {
    work,
    // A press in doubt is of the numbers it was made for: over others given here meanwhile it waits unsaid for the next reading.
    says: said.filter((one) => stillSo(one, seen)),
    changed: was === null ? null : changedMeanwhile(was, seen.numbers),
    asking,
    press: (name) => {
      const first = asked(name), what = pressOf(seen, name);
      if (first !== null) setAsking(first);
      else if (what !== null) make({ what, name, numbers: seen.numbers, over: rowOf(seen, name)?.last ?? null }, seen.numbers);
    },
    answer: (made) => {
      if (asking === null) return;
      setAsking(null);
      if (made === null) hasRead(asking.name, asking.of);
      else make(made, asking.of.numbers);
    },
  };
}
