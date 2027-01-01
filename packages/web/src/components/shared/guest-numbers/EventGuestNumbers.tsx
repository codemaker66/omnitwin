import { useEffect, useId, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactElement, type RefObject } from "react";
import { Link, useLocation } from "react-router-dom";
import { EVENT_NUMBER_FIELDS, anyNumber, departmentKey, sameNumbers, stillToTell, type EventNumbers, type NumbersSeen } from "@omnitwin/types";
import { listed } from "../../../lib/listed.js";
import { useJustCame } from "../../../lib/press-settles.js";
import { focusInSight } from "../../../lib/stay-in-sight.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useWatchedRead } from "../../dashboard/enquiries/use-watched-read.js";
import { useSecondTap } from "../../hallkeeper/second-tap.js";
import { ActivityIndicator, ActivityStatus } from "../Activity.js";
import { ConfirmModal } from "../ConfirmModal.js";
import { pressOf, type AskedFirst } from "./asked-first.js";
import { GuestNumbers } from "./GuestNumbers.js";
import { NUMBERS_IN_ORDER, NUMBER_LABELS } from "./guest-number-words.js";
import { GUEST_NUMBERS_HASH, GUEST_NUMBERS_PLACE, NUMBERS_TOLD_HREF } from "./guest-numbers-link.js";
import { NOT_THERE_FOR_THEM, readSeen, type Read, type Shown } from "./numbers-seen-reading.js";
import {
  NOBODY_ASKED, READING_SEEN, SEEN_UNREAD, departmentSaid, floorSaid, noNumberWords, type KnowingSaid, type NumbersPress, type Pressed, type SaidAt,
} from "./numbers-seen-words.js";
import { numberLines, rowIn, useNumberPresses, type OnItsWay, type Said } from "./use-number-presses.js";
import "./event-guest-numbers.css";

// ---------------------------------------------------------------------------
// "Guest numbers" on an event's own day (T-1160): the three as they stand, who
// knows them, and the form that changes them.
//
// The floor is asked by a change and acknowledges it lower on this page: that
// is only read here. A department is told by a colleague, who then presses
// "They know" beside its name (use-number-presses.ts).
//
// The page is read again by itself. That the numbers changed under somebody,
// and what came of a press, stand below the list: nothing in the list moves
// when they come or go.
// ---------------------------------------------------------------------------

/** Nothing here is ever on its way by itself. One function for the life of the page, as the watched read asks. */
const nothingOnItsWay = (): boolean => false;

/** How often it is read again while somebody looks at the page: a colleague's press asks nobody, so nothing else here hears of it. */
const FOLLOW_MS = 60_000;

export interface EventGuestNumbersProps {
  readonly eventId: string;
  readonly venueId: string;
  /** What the event is called, for words said after the person has gone on. */
  readonly eventName: string;
  readonly timeZone: string;
  readonly nowMs: number;
  /** The guests the page shows beside this. */
  readonly guests: number | null;
  /** The event is closed or will not be: its numbers are changed here no more. */
  readonly over: boolean;
  /** What the page knows of the numbers and of the floor's acknowledgements, null while that is not read: when it moves, this place is read again. */
  readonly follows: string | null;
  /** The event's numbers after a Save, or as found when the page shows others. */
  readonly onNumbers: (numbers: EventNumbers) => void;
}

export function EventGuestNumbers(props: EventGuestNumbersProps): ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? "");
  // Another event, or another person at the same screen, is another place.
  return <PlaceOf key={`${props.eventId} ${person}`} person={person} {...props} />;
}

function PlaceOf({ person, eventId, venueId, eventName, timeZone, nowMs, guests, over, follows, onNumbers }: EventGuestNumbersProps & { readonly person: string }): ReactElement {
  const read = useWatchedRead<Read>(eventId, (signal) => readSeen(eventId, signal), nothingOnItsWay);
  const headingId = useId();
  const placeRef = useRef<HTMLElement>(null), headingRef = useRef<HTMLHeadingElement>(null);
  /** The presses beside the departments that are on their way, also from before this page was opened. */
  const work = numberLines.useWaiting(person, eventId);
  /** What is asked before a press comes under the finger and goes again: the second tap of a double one is taken by neither, nor is Enter held down. */
  const { moved: movedUnder, around } = useSecondTap();
  const [mine, setMine] = useState<EventNumbers | null>(null);
  /** What the keyboard is on here, and in whose row. */
  const held = useRef<Held | null>(null);
  const came = useLocation().hash === GUEST_NUMBERS_HASH;
  // Sent here by a link, the person finds this place and not the top of the page.
  useEffect(() => { if (came && headingRef.current !== null) focusInSight(headingRef.current); }, [came]);

  const { again, take } = read;
  const followed = useRef(follows);
  useEffect(() => {
    if (follows === null || followed.current === follows) return;
    const moved = followed.current !== null;
    followed.current = follows;
    if (moved) again();
  }, [follows, again]);

  const headed = read.value !== NOT_THERE_FOR_THEM;
  const shown = read.value === NOT_THERE_FOR_THEM ? null : read.value;
  // A minute after the last reading, or after what a press said: its answer says how everything stands.
  const idle = headed && !read.reading && work.length === 0;
  useEffect(() => {
    if (!idle) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") again(); }, FOLLOW_MS);
    return () => { window.clearInterval(timer); };
  }, [idle, read.value, again]);

  // What had the keyboard is gone from the page: its row has it then, or the heading.
  useLayoutEffect(() => {
    const was = held.current;
    if (was === null || was.element.isConnected) return;
    held.current = null;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    const row = was.department === null ? undefined : rowIn(placeRef.current, was.department);
    // Where nobody asked for the reading, the page stays where it is.
    if (row !== undefined || was.department !== null) (row ?? headingRef.current)?.focus({ preventScroll: true });
    else if (headingRef.current !== null) focusInSight(headingRef.current);
  });
  // One place whatever is known, so that a form that stands open in it stays.
  return (
    <section ref={placeRef} {...(headed ? { id: GUEST_NUMBERS_PLACE, "aria-labelledby": headingId } : {})} className={headed ? "event-numbers" : undefined} {...around}>
      {headed && <h2 ref={headingRef} id={headingId} className="event-numbers__title" tabIndex={-1}>Guest numbers</h2>}
      {!headed ? null : shown === null ? (
        read.status === "failed" ? <Unread reading={read.reading} held={held} onAgain={again} /> : <ActivityStatus>{READING_SEEN}</ActivityStatus>
      ) : (
        <Seen person={person} eventId={eventId} eventName={eventName} shown={shown} mine={mine} at={{ nowMs, timeZone }} placeRef={placeRef} work={work} held={held}
          onMoved={movedUnder} onTake={(seen) => { take(() => ({ seen, moved: false })); }} />
      )}
      <GuestNumbers eventId={over ? null : eventId} venueId={venueId} eventName={eventName} guests={guests} title={headed ? "Change the guest numbers" : "Guest numbers"} onEventPage
        onSaved={setMine}
        onNumbers={(numbers) => {
          // At once, and then as it stands on record.
          take((known) => (known === NOT_THERE_FOR_THEM || sameNumbers(known.seen.numbers, numbers) ? known : { seen: { ...known.seen, numbers }, moved: true }));
          again();
          onNumbers(numbers);
        }} />
    </section>
  );
}

const DOES: Readonly<Record<NumbersPress, string>> = { told: "They know", back: "Take it back" };
const ON_ITS_WAY: Readonly<Record<NumbersPress, string>> = { told: "Writing it down…", back: "Taking it back…" };

interface Held {
  readonly element: HTMLElement;
  /** The department in whose row it stands, by name. */
  readonly department: string | null;
}
/** Keeps `held` while the keyboard is within. React hears nothing of what it takes from the page itself, so that is still held afterwards. */
const holding = (held: MutableRefObject<Held | null>) => ({
  onFocus: ({ target }: { readonly target: HTMLElement }): void => {
    held.current = { element: target, department: target.closest<HTMLElement>("[data-department]")?.dataset["department"] ?? null };
  },
  onBlur: (): void => { held.current = null; },
});

function Unread({ reading, held, onAgain }: { readonly reading: boolean; readonly held: MutableRefObject<Held | null>; readonly onAgain: () => void }): ReactElement {
  return (
    <>
      <p role="alert">{SEEN_UNREAD}</p>
      <button type="button" className="event-numbers__quiet" aria-disabled={reading} aria-busy={reading} {...holding(held)} onClick={() => { if (!reading) onAgain(); }}>
        {reading && <ActivityIndicator size={18} />}
        {reading ? "Reading it again…" : "Read it again"}
      </button>
    </>
  );
}

/** The three as one word, to see whether they are others now. */
const threeOf = (numbers: EventNumbers): string => EVENT_NUMBER_FIELDS.map((field) => String(numbers[field])).join(" ");

/** The same words of several departments are said once, over all their names. */
function together(says: readonly Said[]): readonly { readonly names: readonly string[]; readonly says: string }[] {
  const of = new Map<string, string[]>();
  for (const one of says) of.set(one.says, [...(of.get(one.says) ?? []), one.name]);
  return [...of].map(([words, names]) => ({ names, says: words }));
}

function Seen({ person, eventId, eventName, shown, mine, at, placeRef, work, held, onTake, onMoved }: {
  readonly person: string;
  readonly eventId: string;
  readonly eventName: string;
  readonly shown: Shown;
  readonly mine: EventNumbers | null;
  readonly at: SaidAt;
  readonly placeRef: RefObject<HTMLElement>;
  readonly work: readonly OnItsWay[];
  readonly held: MutableRefObject<Held | null>;
  readonly onTake: (seen: NumbersSeen) => void;
  readonly onMoved: () => void;
}): ReactElement {
  const { seen, moved } = shown;
  const { numbers, departments, over } = seen;
  const { says, changed, asking, press, answer } = useNumberPresses({ person, eventId, eventName, shown, mine, placeRef, onTake, onMoved });

  const given = anyNumber(numbers);
  const waits = !over && stillToTell(departments.map(({ name, last }) => ({ name, last: last?.numbers ?? null })), numbers).length > 0;
  // With no number any more, whoever was told one is still named.
  const rows = given ? departments : departments.filter(({ last }) => last !== null);
  const floor = given || seen.floor.state !== "not_asked" || moved ? floorSaid(seen.floor, seen, moved, at) : null;
  // Each row says how it stands: of what went through, the last is said.
  const done = says.filter((one) => one.done).at(-1), stopped = together(says.filter((one) => !one.done));
  return (
    <>
      {given && (
        <dl className="event-numbers__figures" data-waits={waits}>
          {NUMBERS_IN_ORDER.map((field) => (
            <div key={field} data-given={numbers[field] !== null}>
              <dt>{NUMBER_LABELS[field]}</dt>
              <dd>{numbers[field] === null ? "Not given" : numbers[field].toLocaleString("en-GB")}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="event-numbers__who">
        {!given && <p>{noNumberWords(seen)}</p>}
        {(floor !== null || rows.length > 0) && (
          <ul className="event-numbers__knowing" aria-label="Who knows the numbers" {...holding(held)}>
            {floor !== null && <Row name="Floor" said={floor} />}
            {rows.map((department) => (
              <DepartmentRow key={departmentKey(department.name)} department={department} seen={seen} moved={moved} at={at}
                onItsWay={work.find((one) => one.name === department.name)?.what ?? null} onPress={press} />
            ))}
          </ul>
        )}
        {/* On the page before they have anything to say, or their first words go unheard. */}
        <div className="event-numbers__came" data-says={changed !== null || says.length > 0}>
          <div className="event-numbers__changed" role="status">{changed !== null && <p>{changed}</p>}</div>
          <div className="event-numbers__done" role="status">{done !== undefined && <p>{done.says}</p>}</div>
          <div className="event-numbers__stopped" role="alert">
            {stopped.map((one) => <p key={one.names.join()}>{!one.says.includes(one.names[0] ?? "") && `${listed(one.names)}. `}{one.says}</p>)}
          </div>
        </div>
      </div>
      {asking !== null && <AskFirst asked={asking} onAnswer={answer} />}
      {over && <p className="event-numbers__hint">{NOBODY_ASKED}</p>}
      {!over && departments.length === 0 && seen.mayName && (
        <p className="event-numbers__hint">Does anybody else have to know the numbers, such as the kitchen? <Link to={NUMBERS_TOLD_HREF}>Name them in Venue settings</Link></p>
      )}
    </>
  );
}

function DepartmentRow({ department, seen, moved, at, onItsWay, onPress }: {
  readonly department: NumbersSeen["departments"][number];
  readonly seen: NumbersSeen;
  readonly moved: boolean;
  readonly at: SaidAt;
  /** Its own press that is not through yet. */
  readonly onItsWay: NumbersPress | null;
  readonly onPress: (name: string) => void;
}): ReactElement {
  const { name, last } = department;
  const what = pressOf(seen, name), shows = onItsWay ?? what;
  // For another number, or for another word to take back, it is another button.
  const justCame = useJustCame(what === null ? null : what === "back" ? `back ${last?.id ?? ""}` : `told ${threeOf(seen.numbers)}`, moved);
  const busy = onItsWay !== null;
  return (
    <Row name={name} department={departmentKey(name)} said={departmentSaid(department, seen, at)}>
      {shows === null ? null : (
        <button type="button" className={shows === "back" ? "event-numbers__quiet" : "event-numbers__cta"} aria-disabled={busy} aria-busy={busy}
          aria-label={busy ? `${ON_ITS_WAY[shows]} ${name}` : `${DOES[shows]}: ${name}`} onClick={(tap) => { if (!busy && !justCame(tap.timeStamp)) onPress(name); }}>
          {busy && <ActivityIndicator size={18} />}
          {busy ? ON_ITS_WAY[shows] : DOES[shows]}
        </button>
      )}
    </Row>
  );
}

/** What a press means now that the page has changed under it: one other answer stands beside the likelier one, several stand above. */
function AskFirst({ asked: { title, words, answers: [first, ...others] }, onAnswer }: { readonly asked: AskedFirst; readonly onAnswer: (made: Pressed | null) => void }): ReactElement {
  const [second] = others;
  return (
    <ConfirmModal title={title} message={words} confirmLabel={first.says} confirmColor="var(--vv-forest)" cancelLabel="Leave it"
      alternative={second === undefined || others.length > 1 ? undefined : { label: second.says, busy: false, onPress: () => { onAnswer(second.made); } }}
      ways={others.length < 2 ? [] : others.map(({ says, made }) => ({ key: says, label: says, onPress: () => { onAnswer(made); } }))}
      onConfirm={() => { onAnswer(first.made); }} onCancel={() => { onAnswer(null); }} />
  );
}

function Row({ name, department, said, children = null }: {
  readonly name: string;
  /** For a department: what the keyboard finds the row by. */
  readonly department?: string;
  readonly said: KnowingSaid;
  readonly children?: ReactElement | null;
}): ReactElement {
  return (
    <li className="event-numbers__row" data-settled={said.settled} {...(department === undefined ? {} : { "data-department": department, tabIndex: -1 })}>
      <p className="event-numbers__name">{name}</p>
      <div className="event-numbers__says">
        <p>{said.says}{said.when === null ? null : <> <span className="event-numbers__when">{said.when}</span></>}</p>
        {said.before !== null && <p className="event-numbers__before">{said.before}</p>}
      </div>
      {children}
    </li>
  );
}
