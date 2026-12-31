import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { departmentKey, sameNumbers, type EventNumbers, type NumbersSeen } from "@omnitwin/types";
import { sayTheyKnow, takeBackSaid } from "../../../api/numbers-seen.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { pressLines, type PressInLine } from "../../../lib/press-line.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { askedFirst, changedMeanwhile, pressOf, withStanding, type AskedFirst, type RowRead, type Stood } from "./asked-first.js";
import { readNow, type Shown } from "./numbers-seen-reading.js";
import {
  FIRST_IN_DOUBT, FIRST_UNTOLD, NOBODY_CAN_TELL, foundOf, pressRefused, rowOf, takenBackWords, toldWords, type NumbersPress, type Pressed,
} from "./numbers-seen-words.js";

// ---------------------------------------------------------------------------
// The presses beside the departments (T-1160).
//
// They are made one after another on the telephone, faster than a slow line
// answers: each waits its turn (lib/press-line.ts), and none is dropped without
// a word. Each is for what stood on the page as it was made. The answer goes to
// the page that is open when it comes, or is said aloud where the person has
// gone on. After an answer that never came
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
const standing = (seen: NumbersSeen, name: string): Stood => ({ numbers: seen.numbers, last: rowOf(seen, name)?.last ?? null });
const asItIs = (seen: NumbersSeen, name: string): RowRead => ({ last: rowOf(seen, name)?.last ?? null, stood: [standing(seen, name)] });
const rowsRead = (seen: NumbersSeen, before: RowsRead = new Map()): RowsRead => new Map(seen.departments.map(({ name }) => {
  const read = before.get(departmentKey(name));
  return [departmentKey(name), read === undefined ? asItIs(seen, name) : withStanding(read, standing(seen, name))];
}));
/** The person has these numbers before them, whichever row they are at. */
const withNumbers = (rows: RowsRead, numbers: EventNumbers): RowsRead =>
  new Map([...rows].map(([key, row]) => [key, { ...row, stood: [{ numbers, last: row.stood.at(-1)?.last ?? null }] }]));

export interface OnItsWay extends PressInLine { readonly name: string; readonly what: NumbersPress }

/** What came of a press, by its answer or by the reading after it. */
interface CameOfIt {
  readonly name: string;
  readonly done: boolean;
  readonly says: string;
  /** How everything stands by then; null while nothing can be read. */
  readonly now: NumbersSeen | null;
  /** The numbers that the person has had before them by then. */
  readonly had: EventNumbers;
  readonly doubt: Pressed | null;
  /** The button that was pressed is another one now, or gone. */
  readonly gone: boolean;
}

/** The presses on their way, by event. What the open page does with an answer is its own. */
export const numberLines = pressLines<OnItsWay, (came: CameOfIt) => void>((count) => `who knows the guest numbers (${count === 1 ? "one department" : `${String(count)} departments`})`);

/** Makes one press, and reads what came of it. `before`: one on the same department that nobody can tell about yet. */
async function cameOf(eventId: string, made: Pressed, before: Pressed | null): Promise<CameOfIt> {
  const { what, name, numbers, over } = made;
  const onRecord = (now: NumbersSeen, says: string): CameOfIt => ({ name, done: true, says, now, had: now.numbers, doubt: null, gone: true });
  try {
    if (what === "told") {
      const answer = await inTime((signal) => sayTheyKnow(eventId, { department: name, numbers, over: over?.id ?? null }, signal));
      return onRecord(answer.seen, toldWords(answer));
    }
    const seen = await inTime((signal) => takeBackSaid(eventId, over?.id ?? "", signal));
    return onRecord(seen, takenBackWords(name, over, seen));
  } catch (failure) {
    // Refused, this one did nothing, and says nothing of one before it that had no answer.
    const refused = !saveMayHaveLanded(failure);
    const doubt = refused ? before : made;
    // Refused, the page may show an old list or an old number. With no answer, the record says what became of it.
    const now = await readNow(eventId);
    if (now === null) {
      const why = pressRefused(failure, what, true);
      return { name, done: false, says: !refused ? NOBODY_CAN_TELL[what] : doubt === null ? why : `${why} ${FIRST_IN_DOUBT}`, now, had: numbers, doubt, gone: false };
    }
    // By now the button that was pressed may be another one, or gone.
    const still = pressOf(now, name) === what;
    const found = foundOf(doubt ?? made, now);
    if (doubt !== null && found.is === "there") return onRecord(now, found.says);
    const why = pressRefused(failure, what, still);
    // The press was for the numbers it was made for: other ones are asked about before the next.
    return { name, done: false, says: !refused ? found.says : doubt !== null && found.is === "untold" ? `${why} ${FIRST_UNTOLD}` : why, now, had: numbers, doubt: null, gone: !still };
  }
}

export interface NumberPresses {
  /** What is said of the presses before. */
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

export function useNumberPresses({ person, eventId, eventName, shown: { seen, moved }, mine, placeRef, onTake, onMoved }: {
  readonly person: string;
  readonly eventId: string;
  readonly eventName: string;
  readonly shown: Shown;
  /** The numbers that this person saved here last. */
  readonly mine: EventNumbers | null;
  readonly placeRef: RefObject<HTMLElement>;
  readonly onTake: (seen: NumbersSeen) => void;
  /** What stands under the finger is something else now. */
  readonly onMoved: () => void;
}): NumberPresses {
  const [said, setSaid] = useState<readonly Said[]>([]);
  const [had, setHad] = useState<RowsRead>(() => rowsRead(seen));
  const [asking, setAsking] = useState<AskedFirst | null>(null);
  const latest = useRef(seen);
  const focusNext = useRef<string | null>(null);

  /** `numbers`: the ones they have before them, where a reading brought others along with why a press came to nothing. */
  const hasRead = (name: string, now: NumbersSeen, numbers = now.numbers): void => {
    const { last } = asItIs(now, name);
    setHad((rows) => new Map([...rows, [departmentKey(name), { last, stood: [{ numbers, last }] }]]));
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
  /** An answer comes to the page that is open. */
  const came = useRef<(one: CameOfIt) => void>(() => undefined);
  useLayoutEffect(() => {
    came.current = ({ name, done, says, now, had: numbers, doubt, gone }) => {
      if (now !== null) {
        onTake(now);
        hasRead(name, now, numbers);
      }
      say({ name, done, says, of: now ?? latest.current, doubt });
      if (gone) focusNext.current = name;
    };
  });
  useLayoutEffect(() => {
    const line = numberLines.of(person, eventId);
    line.open = came;
    return () => { if (line.open === came) line.open = null; };
  }, [person, eventId]);
  const send = async (made: Pressed, before: Pressed | null): Promise<void> => {
    const one = await cameOf(eventId, made, before);
    const { open } = numberLines.of(person, eventId);
    if (open !== null) open.current(one);
    else if (one.done) useToastStore.getState().addToast(`${eventName}. ${one.says}`, "success", { person });
    else useToastStore.getState().addToast(`${eventName}, ${one.name}. ${one.says}`, "error", { stay: true, person });
  };
  const make = (made: Pressed, stood: EventNumbers): void => {
    const { name, what } = made;
    if (numberLines.of(person, eventId).waiting.some((one) => one.name === name)) return;
    const before = said.find((one) => one.name === name)?.doubt ?? null;
    // Shorter words in one row move no button of the next.
    for (const row of rowsIn(placeRef.current)) row.style.minHeight = `${String(row.getBoundingClientRect().height)}px`;
    // Whoever says that one department knows the numbers that stand has read them.
    if (what === "told" && sameNumbers(made.numbers, stood)) setHad((rows) => withNumbers(rows, stood));
    // What went wrong with another department is still to be done.
    setSaid((all) => all.filter((one) => !one.done && one.name !== name));
    numberLines.join(person, eventId, { name, what, send: () => send(made, before) });
  };

  const read = (name: string): RowRead => had.get(departmentKey(name)) ?? asItIs(seen, name);
  return {
    // A press in doubt is of the numbers it was made for: over others given here meanwhile it waits unsaid for the next reading.
    says: said.filter((one) => stillSo(one, seen)),
    changed: seen.departments.map(({ name }) => changedMeanwhile(name, read(name), seen)).find((words) => words !== null) ?? null,
    asking,
    press: (name) => {
      const first = askedFirst(name, read(name), seen), what = pressOf(seen, name);
      if (first !== null) { setAsking(first); onMoved(); }
      else if (what !== null) make({ what, name, numbers: seen.numbers, over: rowOf(seen, name)?.last ?? null }, seen.numbers);
    },
    answer: (made) => {
      if (asking === null) return;
      setAsking(null);
      onMoved();
      if (made === null) hasRead(asking.name, asking.of);
      else make(made, asking.of.numbers);
    },
  };
}
