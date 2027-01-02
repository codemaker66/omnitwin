import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import {
  GANGWAYS_NOT_MEASURED, GANGWAY_NOTE_MAX, NO_TIGHT_GANGWAY, SCOTTISH_GANGWAY_GUIDANCE, gangwayBetweenWords, gangwayCarriedWords, gangwayCountsWords, gangwayDecidedWords,
  gangwayGuidanceWords, gangwayKeyOf, gangwayNoteNeeded, gangwayPlaceMark, gangwayPlacesWords, gangwayTitle, gangwayWidthWords, gangwaysEarlierWords, gangwaysHoldWords, gangwaysOf,
  type GangwayDecision, type GangwayGroup, type GangwayPlace, type GangwayPlaceDecision, type GangwaysHold,
} from "@omnitwin/types";
import { useAnswerInSight } from "../../../lib/answer-in-sight.js";
import { useJustCame } from "../../../lib/press-settles.js";
import { BY_HAND, focusInSight } from "../../../lib/stay-in-sight.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { useDeskWords, useKeptRecords, useUnsavedRecords } from "../desk-words.js";
import { VENUE_TIME_ZONE } from "../../../pages/diary/lib/board-time.js";
import { GANGWAY_PRESSES, aboutTheOthers, type GangwayTarget } from "./gangway-press.js";
import { gangwayNoteRecord, overlaps, type ReviewGangwaysDesk } from "./use-review-gangways.js";

// ---------------------------------------------------------------------------
// The tight gangways of the layout under review (T-1164), below the plan that
// has them marked. One line for each way along a wall, one press for all its
// places; a single place can be opened and decided apart. No press decides
// the whole room. A decision emails nobody and can be changed until the
// layout is approved, which waits until every place is accepted.
//
// Where a form is open, a note is not saved or a message has not been put
// away, its gangway or place keeps them on the page, whatever a colleague
// decides there meanwhile.
//
// No word here says that a width is safe or allowed: what was measured, what
// the guidance names, and who decided what.
// ---------------------------------------------------------------------------

const DECISIONS: readonly GangwayDecision[] = ["approved", "adjustment-requested", "denied"];

/** What a page says of them that has to do with the page itself: who approves the layout, and what becomes of a note. */
export interface GangwaysSaidHere {
  /** Above the list, to somebody who may decide: how they stand, and what follows. */
  readonly sum: (hold: GangwaysHold | null, places: readonly GangwayPlace[]) => string;
  /** Under a note that says what is wrong with a place. */
  readonly noteGoes: string;
}

const ON_THE_DESK: GangwaysSaidHere = {
  sum: (hold) => hold === null ? "Every one is accepted." : gangwaysHoldWords(hold),
  noteGoes: "It is kept with the layout. The planner reads it once you ask for changes or reject the layout.",
};

/** Whether two places have the same answer, given in the same press or in the same words. */
function sameAnswer(one: GangwayPlaceDecision | null, other: GangwayPlaceDecision | null): boolean {
  if (one === null || other === null) return one === other;
  return one.decision === other.decision && one.note === other.note && one.by === other.by && one.at.slice(0, 16) === other.at.slice(0, 16);
}

/** The first gangway that keeps the layout from being approved. */
function firstWaiting(groups: readonly GangwayGroup<GangwayPlace>[]): GangwayGroup<GangwayPlace> | undefined {
  return groups.find((group) => group.places.some((place) => place.decision?.decision !== "approved"));
}

function rowsIn(section: HTMLElement | null): readonly HTMLElement[] {
  return [...(section?.querySelectorAll<HTMLElement>("[data-gangway]") ?? [])];
}

/** Takes the keyboard to the first gangway that the approval waits for. */
export function goToWaitingGangway(section: HTMLElement | null, desk: Pick<ReviewGangwaysDesk, "value">): void {
  const first = firstWaiting(gangwaysOf(desk.value?.places ?? []));
  const row = first === undefined ? undefined : rowsIn(section).find((one) => one.dataset["gangway"] === first.key);
  if (row !== undefined) focusInSight(row);
}

interface Shown {
  readonly configId: string;
  readonly desk: ReviewGangwaysDesk;
  /** The moment it is read, which leaves today's date out. */
  readonly now: string;
  readonly version: number;
  readonly mayDecide: boolean;
  readonly noteGoes: string;
  /** The id of the words that say why every press waits; undefined where none has to. */
  readonly waits: string | undefined;
  /** Whether something of the person's stands there: a form, a press on its way, or what was said of one. */
  readonly stands: (key: string) => boolean;
  /** The gangway or place that was pressed last, until its person goes on from it. */
  readonly pressed: string | null;
  /** For the element that says what came of that press. */
  readonly answer: RefObject<HTMLDivElement>;
}

export function ReviewGangways({ configId, desk, nowMs, sectionRef, onBack, says = ON_THE_DESK, waits = null }: {
  readonly configId: string;
  readonly desk: ReviewGangwaysDesk;
  readonly nowMs: number;
  readonly sectionRef: RefObject<HTMLElement>;
  /** Takes the keyboard to the next step of the review. Null where there is no decision to make. */
  readonly onBack: (() => void) | null;
  /** The sentences of the page it stands on: the reviews desk's own, unless another page gives its own. */
  readonly says?: GangwaysSaidHere;
  /** Why nothing can be pressed just now, though these can be decided. Null where it can. */
  readonly waits?: string | null;
}): ReactElement | null {
  const headingId = useId(), sumId = useId();
  const { status, value, settled } = desk;
  const groups = gangwaysOf(value?.places ?? []);
  const kept = useKeptRecords("gangway");
  const stands = (key: string): boolean => kept.has(gangwayNoteRecord(configId, key)) || desk.problems.has(key) || desk.work.some((one) => one.target === key);

  // Its answer is brought into sight and held there. Presses are made wall after wall: whoever has gone on by hand
  // before the answer comes is not taken back to it.
  const [pressed, setPressed] = useState<string | null>(null);
  const answer = useAnswerInSight<HTMLDivElement>(pressed !== null && desk.work.some((one) => one.target === pressed));
  useEffect(() => {
    const goneOn = new AbortController();
    for (const kind of BY_HAND) window.addEventListener(kind, () => { setPressed(null); }, { capture: true, passive: true, signal: goneOn.signal });
    return () => { goneOn.abort(); };
  }, []);
  const pressable: ReviewGangwaysDesk = { ...desk, decide: (target, decision, note) => {
    if (waits !== null) return;
    setPressed(target.key);
    desk.decide(target, decision, note);
  } };

  // The buttons that were pressed have gone: their own line has the keyboard then, unless the person has gone on.
  useLayoutEffect(() => {
    if (settled === null) return;
    // Somebody who is at another gangway already, whose press may still wait, stays there.
    const at = document.activeElement;
    if (at !== null && at !== document.body) return;
    const rows = rowsIn(sectionRef.current), row = (key: string): HTMLElement | undefined => rows.find((one) => one.dataset["gangway"] === key);
    // Decided last and like the others, a place is put away with their list: its gangway says it then.
    (row(settled.target) ?? row(gangwayKeyOf(settled.target)))?.focus({ preventScroll: true });
  }, [settled, sectionRef]);

  if (status === "none") return null;
  const hold = desk.hold;
  return (
    <section ref={sectionRef} className="enq-section rev-gangways" aria-labelledby={headingId}>
      <h3 id={headingId}>Tight gangways</h3>
      <p className="vv-sr-only" role="status">{desk.heard}</p>
      {desk.sentSince !== null && <p className="enq-next__hint rev-gangways__since">{desk.sentSince}</p>}
      {status === "reading" && <ActivityStatus className="enq-panel__activity">Reading the gangways…</ActivityStatus>}
      {status === "failed" && (
        <div className="rev-plan__retry">
          <p className="enq-next__hint">The tight gangways could not be read.</p>
          <button type="button" className="enq-quiet" aria-disabled={desk.reading} aria-busy={desk.reading} onClick={() => { if (!desk.reading) desk.again(); }}>
            {desk.reading && <ActivityIndicator size={16} />}{desk.reading ? "Reading them again…" : "Try again"}
          </button>
        </div>
      )}
      {value !== null && groups.length === 0 && <p className="enq-next__hint">{value.measured ? NO_TIGHT_GANGWAY : GANGWAYS_NOT_MEASURED}</p>}
      {value?.earlier !== undefined && <p className="rev-gangways__sum rev-gangways__earlier">{gangwaysEarlierWords(value.earlier)}</p>}
      {value !== null && groups.length > 0 && (
        <>
          <p id={sumId} className="rev-gangways__sum" data-waits={hold !== null}>
            {!value.mayDecide ? standsWords(value.places) : waits ?? says.sum(hold, value.places)}
          </p>
          <ol className="rev-gangways__list">
            {groups.map((group) => <GangwayRow key={group.key} group={group} shown={{ configId, desk: pressable, now: new Date(nowMs).toISOString(), version: value.version, mayDecide: value.mayDecide, noteGoes: says.noteGoes, waits: waits === null ? undefined : sumId, stands, pressed, answer }} />)}
          </ol>
          <p className="enq-next__hint">
            {`Under the ${gangwayGuidanceWords((groups[0]?.places[0].guidance ?? SCOTTISH_GANGWAY_GUIDANCE).thresholdM)} of the guidance: ${(groups[0]?.places[0].guidance ?? SCOTTISH_GANGWAY_GUIDANCE).source}.`}
            {value.mayDecide && " Deciding emails nobody, and can be changed until the layout is approved."}
          </p>
          {value.mayDecide && hold === null && onBack !== null && (
            <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onBack}>Back to the next step</button></div>
          )}
        </>
      )}
      {value !== null && <NotesWithoutPlace configId={configId} places={value.places} />}
    </section>
  );
}

/** How they stand for somebody who cannot decide now, because the layout is not being looked at: "2 places accepted, 1 not decided." */
function standsWords(places: readonly GangwayPlace[]): string {
  return `${gangwayCountsWords(places).replace(/^1 /u, "1 place ").replace(/^(\d+) (?!place)/u, "$1 places ").replace("to decide", "not decided")}.`;
}

function GangwayRow({ group, shown }: { readonly group: GangwayGroup<GangwayPlace>; readonly shown: Shown }): ReactElement {
  const listId = useId(), nameId = useId();
  const first = group.places[0];
  const alone = group.places.length === 1;
  const uniform = group.places.every((place) => sameAnswer(place.decision, first.decision));
  const [opened, setOpened] = useState<boolean | null>(null);
  const inPlaces = group.places.some((place) => shown.stands(place.id));
  const open = opened ?? (!uniform || inPlaces);
  // What is said of a place is seen, though its list was closed while the press was on its way.
  const told = group.places.filter((place) => shown.desk.problems.has(place.id)).map((place) => place.id).join(" ");
  useEffect(() => { if (told !== "") setOpened(null); }, [told]);
  const waiting = group.places.filter((place) => place.decision === null);
  // Where some are decided, a press on the gangway is about the others: nobody's answer is written over by it. Where
  // all are, each its own way, there is no such press. What the person was writing here or was told stays all the same,
  // and is about the places as they stand.
  const apart = !uniform && waiting.length === 0;
  const about = uniform || (apart && shown.stands(group.key)) ? group.places : waiting;
  const target: GangwayTarget = { key: group.key, name: group.name, places: about };
  const here = shown.pressed === group.key || (!open && group.places.some((place) => place.id === shown.pressed));
  const standing = here && !shown.desk.problems.has(group.key) ? shown.answer : undefined;
  return (
    <li className="rev-gangway" data-gangway={group.key} data-settled={group.places.every((place) => place.decision?.decision === "approved")} tabIndex={-1}
      aria-label={`${gangwayTitle(group.name)}, ${gangwayPlacesWords(group)}`}>
      <span className="rev-gangway__mark" aria-hidden="true">{group.number}</span>
      <div className="rev-gangway__body">
        <p className="rev-gangway__name" id={nameId}>{gangwayTitle(group.name)}</p>
        <p className="rev-gangway__width">{gangwayPlacesWords(group)}{alone && betweenWords(first)}</p>
        {uniform ? first.decision !== null && <Standing said={standing} decision={first.decision} version={shown.version} many={!alone} now={shown.now} />
          : <div ref={standing} className="rev-gangway__standing"><p>{gangwayTitle(gangwayCountsWords(group.places))}</p></div>}
        {about.length > 0 && <Presses target={target} shown={shown} rest={uniform || apart ? 0 : waiting.length} apart={apart} />}
        {(!alone || inPlaces) && (
          <>
            <button type="button" className="rev-gangway__more" aria-expanded={open} aria-controls={listId} aria-describedby={nameId} onClick={() => { setOpened(!open); }}>
              {open ? alone ? "Hide the place" : "Hide the places" : alone ? "Show the place" : `Show the ${String(group.places.length)} places`}
            </button>
            <ul id={listId} className="rev-gangway__places" hidden={!open}>
              {open && group.places.map((place) => <PlaceRow key={place.id} place={place} group={group} shown={shown} />)}
            </ul>
          </>
        )}
      </div>
    </li>
  );
}

/** ", between the window wall and Table 4's chairs"; nothing where the planner recorded no two sides. */
function betweenWords(place: GangwayPlace): string {
  const between = gangwayBetweenWords([place]);
  return between === "" ? "" : `, ${between}`;
}

function PlaceRow({ place, group, shown }: { readonly place: GangwayPlace; readonly group: GangwayGroup<GangwayPlace>; readonly shown: Shown }): ReactElement {
  const width = gangwayWidthWords(place.widthM), mark = gangwayPlaceMark(group, place);
  const standing = shown.pressed === place.id && !shown.desk.problems.has(place.id) ? shown.answer : undefined;
  return (
    <li className="rev-gangway__place" data-gangway={place.id} data-settled={place.decision?.decision === "approved"} tabIndex={-1}>
      <span className="rev-gangway__mark">{mark}</span>
      <div className="rev-gangway__body">
        <p className="rev-gangway__width">{width}{betweenWords(place)}</p>
        {place.decision !== null && <Standing said={standing} decision={place.decision} version={shown.version} many={false} now={shown.now} />}
        <Presses target={{ key: place.id, name: `${mark}, ${width} on ${group.name}`, places: [place] }} shown={shown} rest={0} apart={false} />
      </div>
    </li>
  );
}

function Standing({ said, decision, version, many, now }: {
  /** Given where it is what came of the press. */
  readonly said: RefObject<HTMLDivElement> | undefined;
  readonly decision: GangwayPlaceDecision;
  readonly version: number;
  /** It stands on several places, each with a width of its own. */
  readonly many: boolean;
  readonly now: string;
}): ReactElement {
  const carried = gangwayCarriedWords(decision, version);
  return (
    <div ref={said} className="rev-gangway__standing" data-decision={decision.decision}>
      <p>{gangwayDecidedWords(decision, VENUE_TIME_ZONE, now)}{carried === null ? "" : ` ${many ? `Decided on version ${String(decision.version)}.` : carried}`}</p>
      {decision.note !== null && <q>{decision.note}</q>}
    </div>
  );
}

/** The three presses on a gangway or a place, the note that two of them need, and what became of the last one. */
function Presses({ target, shown: { configId, desk, mayDecide, noteGoes, waits, version, pressed, answer }, rest, apart }: {
  readonly target: GangwayTarget;
  readonly shown: Shown;
  /** How many places it is about where others of the gangway are decided already; 0 for all. */
  readonly rest: number;
  /** Its places are decided, each its own way: a press here is about them all, over what stands on each. */
  readonly apart: boolean;
}): ReactElement | null {
  const [kept, keep] = useDeskWords("gangway", gangwayNoteRecord(configId, target.key));
  const [choosing, setChoosing] = useState(false);
  const standing = apart ? null : target.places[0]?.decision ?? null;
  const decided = standing !== null;
  const ids = target.places.map((place) => place.decision?.id ?? "open").join(" ");
  // Decided anew, by anybody, the choice is put away again.
  useEffect(() => { setChoosing(false); }, [ids]);
  const choice = !decided || choosing;
  // On another version it is another press, though nobody has decided on either.
  const justCame = useJustCame(kept !== null ? "write" : `${choice ? "choose" : "change"} ${String(version)} ${ids}`);
  const mine = desk.work.find((one) => one.target === target.key)?.decision ?? null;
  // A press on another gangway waits for the one before it. One on the same places waits here until that is through.
  const held = waits !== undefined || overlaps(desk.work, target.places.map((place) => place.id));
  const problem = desk.problems.get(target.key);
  const said = <div ref={problem !== undefined && pressed === target.key ? answer : undefined} role="alert">{problem !== undefined && <p className="enq-confirm__error">{problem}</p>}</div>;
  /** The person goes on without the press: its note, and what was said of it, go together. */
  const letGo = (): void => { keep(null); desk.putAway(target.key); };
  if (!mayDecide) return kept === null ? said : <><p className="enq-next__hint">{`Not saved: “${kept.note.trim()}”`}</p><LetGo onLetGo={letGo} />{said}</>;

  const press = (decision: GangwayDecision): void => {
    if (justCame() || held) return;
    if (gangwayNoteNeeded(decision)) keep({ decision, note: "" });
    else desk.decide(target, decision, null);
  };
  if (kept !== null) {
    return (
      <>
        <NoteForm target={target} rest={rest} noteGoes={noteGoes} decision={kept.decision} note={kept.note} saving={mine !== null} held={held} waits={waits} overtaken={apart || problem !== undefined}
          onNote={(note) => { keep({ decision: kept.decision, note }); }} onCancel={letGo}
          onSave={() => { desk.decide(target, kept.decision, kept.note.trim() === "" ? null : kept.note.trim()); }} />
        {said}
      </>
    );
  }
  return (
    <>
      <div className="enq-actions rev-gangway__presses">
        {choice ? (
          <>
            {DECISIONS.map((decision) => {
              const words = GANGWAY_PRESSES[decision];
              const own = mine === decision;
              // Heard as it is read: where some are decided, the press is about the others.
              const says = aboutTheOthers(words.press, rest);
              return (
                <button key={decision} type="button" className="enq-quiet" aria-disabled={held} aria-busy={own} aria-describedby={waits}
                  aria-label={own ? undefined : `${says.replace("…", "")}: ${target.name}`} onClick={() => { press(decision); }}>
                  {own || !gangwayNoteNeeded(decision) ? <Saying says={says} saving={words.saving} waits={own} /> : says}
                </button>
              );
            })}
            {(decided || apart) && (
              <button type="button" className="enq-quiet" aria-label={`${apart ? "Keep them as they are" : "Keep it as it is"}: ${target.name}`}
                onClick={() => { if (!justCame()) { setChoosing(false); desk.putAway(target.key); } }}>{apart ? "Keep them as they are" : "Keep it as it is"}</button>
            )}
          </>
        ) : (
          <>
            {standing.decision === "approved" && standing.note === null && (
              <button type="button" className="enq-quiet" aria-label={`Add a note: ${target.name}`} onClick={() => { if (!justCame() && !held) keep({ decision: "approved", note: "" }); }}>Add a note…</button>
            )}
            <button type="button" className="enq-quiet" aria-label={`Change it: ${target.name}`} onClick={() => { if (!justCame()) setChoosing(true); }}>Change it…</button>
          </>
        )}
      </div>
      {said}
    </>
  );
}

function NoteForm({ target, rest, noteGoes, decision, note, saving, held, waits, overtaken, onNote, onCancel, onSave }: {
  readonly target: GangwayTarget;
  readonly rest: number;
  readonly noteGoes: string;
  readonly decision: GangwayDecision;
  readonly note: string;
  readonly saving: boolean;
  /** A press on the same places is on its way: this one waits for it, and says so by its look. */
  readonly held: boolean;
  /** The id of the words that say why every press waits. */
  readonly waits: string | undefined;
  /** The press was refused, or a colleague has decided meanwhile: what is let go is said by its name. */
  readonly overtaken: boolean;
  readonly onNote: (note: string) => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}): ReactElement {
  const words = GANGWAY_PRESSES[decision], save = aboutTheOthers(words.save, rest);
  const hintId = useId();
  const field = useRef<HTMLTextAreaElement>(null), form = useRef<HTMLDivElement>(null);
  const empty = note.trim() === "";
  // Opened by a press it takes the keyboard; found again with its words, it leaves the keyboard where it is.
  const opened = useRef(note === "");
  useEffect(() => { if (opened.current && field.current !== null) focusInSight(field.current); }, []);
  const back = (): void => {
    const row = form.current?.closest<HTMLElement>("[data-gangway]");
    onCancel();
    row?.focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Words are let go by a press on Cancel, never by a key.
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (empty) back(); }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !empty) { event.preventDefault(); onSave(); }
  };
  return (
    <div ref={form} className="enq-confirm rev-gangway__form" role="group" aria-label={`${save}: ${target.name}`}
      data-tone={decision === "approved" ? "approved" : decision === "denied" ? "declined" : "review"}>
      <label>
        <span>{words.noteLabel}</span>
        <textarea ref={field} rows={2} maxLength={GANGWAY_NOTE_MAX} value={note} readOnly={saving} aria-describedby={hintId}
          onChange={(event) => { onNote(event.target.value); }} onKeyDown={onKeyDown} />
      </label>
      <p id={hintId} className="enq-next__hint">
        {decision === "approved" ? "It stands on the setup sheet, beside this gangway." : noteGoes}
      </p>
      <div className="enq-actions">
        <button type="button" className="enq-cta" aria-disabled={empty || held} aria-busy={saving} aria-describedby={waits} onClick={() => { if (!empty && !held) onSave(); }}>
          <Saying says={save} saving={words.saving} waits={saving} />
        </button>
        <button type="button" className="enq-quiet" aria-disabled={saving} onClick={() => { if (!saving) back(); }}>{overtaken && !empty ? "Let the note go" : "Cancel"}</button>
      </div>
    </div>
  );
}

/** What a button says that saves. It is as wide as what it says in its other state: a press moves nothing beside it. */
function Saying({ says, saving, waits }: { readonly says: string; readonly saving: string; readonly waits: boolean }): ReactElement {
  return <span className="rev-gangway__says" data-waits={waits} data-otherwise={waits ? says : saving}><span>{waits && <ActivityIndicator size={16} />}{waits ? saving : says}</span></span>;
}

function LetGo({ onLetGo }: { readonly onLetGo: () => void }): ReactElement {
  return <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onLetGo}>Let it go</button></div>;
}

const ANOTHER_VERSION = "You were writing this on a place that is not in this version's list, and it was not saved";

/** Notes that were being written on a place which the page has no more, `because` why: said, never lost without a word. */
export function NotesWithoutPlace({ configId, places, because = ANOTHER_VERSION }: {
  readonly configId: string;
  readonly places: readonly GangwayPlace[];
  readonly because?: string;
}): ReactElement | null {
  const records = useUnsavedRecords("gangway");
  const there = new Set([...places.map((place) => place.id), ...gangwaysOf(places).map((group) => group.key)].map((key) => gangwayNoteRecord(configId, key)));
  const lost = records.filter(({ record }) => record.startsWith(`${configId} `) && !there.has(record));
  if (lost.length === 0) return null;
  return <>{lost.map(({ record, words }) => <WithoutPlace key={record} record={record} note={words.note.trim()} because={because} />)}</>;
}

function WithoutPlace({ record, note, because }: { readonly record: string; readonly note: string; readonly because: string }): ReactElement {
  const [, keep] = useDeskWords("gangway", record);
  return (
    <div className="rev-gangway__lost">
      <p className="enq-next__hint">{`${because}: “${note}”`}</p>
      <LetGo onLetGo={() => { keep(null); }} />
    </div>
  );
}
