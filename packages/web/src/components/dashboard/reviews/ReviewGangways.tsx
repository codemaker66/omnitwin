import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import {
  GANGWAYS_NOT_MEASURED, GANGWAY_NOTE_MAX, NO_TIGHT_GANGWAY, SCOTTISH_GANGWAY_GUIDANCE, gangwayCarriedWords, gangwayCountsWords, gangwayDecidedWords,
  gangwayGuidanceWords, gangwayNoteNeeded, gangwayPlaceMark, gangwayPlacesWords, gangwayTitle, gangwayWidthWords, gangwaysHoldWords, gangwaysOf,
  type GangwayDecision, type GangwayGroup, type GangwayPlace, type GangwayPlaceDecision,
} from "@omnitwin/types";
import { useJustCame } from "../../../lib/press-settles.js";
import { focusInSight } from "../../../lib/stay-in-sight.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { useDeskWords, useUnsavedRecords } from "../desk-words.js";
import { VENUE_TIME_ZONE } from "../../../pages/diary/lib/board-time.js";
import { GANGWAY_PRESSES, type GangwayTarget } from "./gangway-press.js";
import { gangwayNoteRecord, type ReviewGangwaysDesk } from "./use-review-gangways.js";

// ---------------------------------------------------------------------------
// The tight gangways of the layout under review (T-NNN), below the plan that
// has them marked. One line for each way along a wall, one press for all its
// places; a single place can be opened and decided apart. No press decides
// the whole room. A decision emails nobody and can be changed until the
// layout is approved, which waits until every place is accepted.
//
// No word here says that a width is safe or allowed: what was measured, what
// the guidance names, and who decided what.
// ---------------------------------------------------------------------------

const DECISIONS: readonly GangwayDecision[] = ["approved", "adjustment-requested", "denied"];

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
}

export function ReviewGangways({ configId, desk, nowMs, sectionRef, onBack }: {
  readonly configId: string;
  readonly desk: ReviewGangwaysDesk;
  readonly nowMs: number;
  readonly sectionRef: RefObject<HTMLElement>;
  /** Takes the keyboard to the next step of the review. Null where there is no decision to make. */
  readonly onBack: (() => void) | null;
}): ReactElement | null {
  const headingId = useId();
  const { status, value, settled } = desk;
  const groups = gangwaysOf(value?.places ?? []);

  // The buttons that were pressed have gone: their own line has the keyboard then, unless the person has gone on.
  useLayoutEffect(() => {
    if (settled === null) return;
    const at = document.activeElement;
    if (at !== null && at !== document.body && sectionRef.current?.contains(at) !== true) return;
    rowsIn(sectionRef.current).find((one) => one.dataset["gangway"] === settled.target)?.focus({ preventScroll: true });
  }, [settled, sectionRef]);

  if (status === "none") return null;
  const hold = desk.hold;
  return (
    <section ref={sectionRef} className="enq-section rev-gangways" aria-labelledby={headingId}>
      <h3 id={headingId}>Tight gangways</h3>
      <p className="vv-sr-only" role="status">{desk.heard}</p>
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
      {value !== null && groups.length > 0 && (
        <>
          <p className="rev-gangways__sum" data-waits={hold !== null}>
            {value.mayDecide ? hold === null ? "Every one is accepted." : gangwaysHoldWords(hold) : standsWords(value.places)}
          </p>
          <ol className="rev-gangways__list">
            {groups.map((group) => <GangwayRow key={group.key} group={group} shown={{ configId, desk, now: new Date(nowMs).toISOString(), version: value.version, mayDecide: value.mayDecide }} />)}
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

/** How they stand for somebody who cannot decide now, because the layout is not being looked at. */
function standsWords(places: readonly GangwayPlace[]): string {
  return `${gangwayTitle(gangwayCountsWords(places))}.`;
}

function GangwayRow({ group, shown }: { readonly group: GangwayGroup<GangwayPlace>; readonly shown: Shown }): ReactElement {
  const listId = useId();
  const first = group.places[0];
  const alone = group.places.length === 1;
  const uniform = group.places.every((place) => sameAnswer(place.decision, first.decision));
  const [opened, setOpened] = useState<boolean | null>(null);
  const open = opened ?? !uniform;
  const waiting = group.places.filter((place) => place.decision === null);
  // Where some are decided, a press on the gangway is about the others: nobody's answer is written over by it.
  const about = uniform ? group.places : waiting;
  const target: GangwayTarget = { key: group.key, name: group.name, places: about };
  return (
    <li className="rev-gangway" data-gangway={group.key} data-settled={group.places.every((place) => place.decision?.decision === "approved")} tabIndex={-1}
      aria-label={`${gangwayTitle(group.name)}, ${gangwayPlacesWords(group)}`}>
      <span className="rev-gangway__mark" aria-hidden="true">{group.number}</span>
      <div className="rev-gangway__body">
        <p className="rev-gangway__name">{gangwayTitle(group.name)}</p>
        <p className="rev-gangway__width">{gangwayPlacesWords(group)}{alone && first.sides.length > 1 ? `, between ${first.sides.join(" and ")}` : ""}</p>
        {uniform ? first.decision !== null && <Standing decision={first.decision} version={shown.version} many={!alone} now={shown.now} />
          : <p className="rev-gangway__standing">{gangwayTitle(gangwayCountsWords(group.places))}</p>}
        {about.length > 0 && <Presses target={target} shown={shown} rest={uniform ? 0 : waiting.length} />}
        {!alone && (
          <>
            <button type="button" className="rev-gangway__more" aria-expanded={open} aria-controls={listId} onClick={() => { setOpened(!open); }}>
              {open ? "Hide the places" : `Show the ${String(group.places.length)} places`}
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

function PlaceRow({ place, group, shown }: { readonly place: GangwayPlace; readonly group: GangwayGroup<GangwayPlace>; readonly shown: Shown }): ReactElement {
  const width = gangwayWidthWords(place.widthM), mark = gangwayPlaceMark(group, place);
  return (
    <li className="rev-gangway__place" data-gangway={place.id} data-settled={place.decision?.decision === "approved"} tabIndex={-1}>
      <span className="rev-gangway__mark">{mark}</span>
      <div className="rev-gangway__body">
        <p className="rev-gangway__width">{width}{place.sides.length > 1 ? `, between ${place.sides.join(" and ")}` : ""}</p>
        {place.decision !== null && <Standing decision={place.decision} version={shown.version} many={false} now={shown.now} />}
        <Presses target={{ key: place.id, name: `${mark}, ${width} on ${group.name}`, places: [place] }} shown={shown} rest={0} />
      </div>
    </li>
  );
}

function Standing({ decision, version, many, now }: {
  readonly decision: GangwayPlaceDecision;
  readonly version: number;
  /** It stands on several places, each with a width of its own. */
  readonly many: boolean;
  readonly now: string;
}): ReactElement {
  const carried = gangwayCarriedWords(decision, version);
  return (
    <div className="rev-gangway__standing" data-decision={decision.decision}>
      <p>{gangwayDecidedWords(decision, VENUE_TIME_ZONE, now)}{carried === null ? "" : ` ${many ? `Decided on version ${String(decision.version)}.` : carried}`}</p>
      {decision.note !== null && <q>{decision.note}</q>}
    </div>
  );
}

/** The three presses on a gangway or a place, the note that two of them need, and what became of the last one. */
function Presses({ target, shown: { configId, desk, mayDecide }, rest }: {
  readonly target: GangwayTarget;
  readonly shown: Shown;
  /** How many places it is about where others of the gangway are decided already; 0 for all. */
  readonly rest: number;
}): ReactElement | null {
  const [kept, keep] = useDeskWords("gangway", gangwayNoteRecord(configId, target.key));
  const [choosing, setChoosing] = useState(false);
  const standing = target.places[0]?.decision ?? null;
  const decided = standing !== null;
  const ids = target.places.map((place) => place.decision?.id ?? "open").join(" ");
  // Decided anew, by anybody, the choice is put away again.
  useEffect(() => { setChoosing(false); }, [ids]);
  const choice = !decided || choosing;
  const justCame = useJustCame(kept !== null ? "write" : choice ? `choose ${ids}` : `change ${ids}`);
  const { work } = desk;
  const mine = work?.target === target.key ? work.decision : null;
  const problem = desk.problems.get(target.key);
  const said = <div role="alert">{problem !== undefined && <p className="enq-confirm__error">{problem}</p>}</div>;
  if (!mayDecide) return kept === null ? said : <><p className="enq-next__hint">{`Not saved: “${kept.note.trim()}”`}</p><LetGo onLetGo={() => { keep(null); }} />{said}</>;

  const press = (decision: GangwayDecision): void => {
    if (justCame()) return;
    if (gangwayNoteNeeded(decision)) keep({ decision, note: "" });
    else if (work === null) desk.decide(target, decision, null);
  };
  if (kept !== null) {
    return (
      <>
        <NoteForm target={target} decision={kept.decision} note={kept.note} saving={mine !== null} held={work !== null}
          onNote={(note) => { keep({ decision: kept.decision, note }); }} onCancel={() => { keep(null); }}
          onSave={() => { if (work === null) desk.decide(target, kept.decision, kept.note.trim() === "" ? null : kept.note.trim()); }} />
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
              const says = rest === 0 ? words.press : words.press.replace("it", rest === 1 ? "the other one" : `the other ${String(rest)}`);
              return (
                <button key={decision} type="button" className="enq-quiet" aria-disabled={work !== null} aria-busy={own}
                  aria-label={own ? undefined : `${says.replace("…", "")}: ${target.name}`} onClick={() => { press(decision); }}>
                  {own && <ActivityIndicator size={16} />}
                  {own ? words.saving : says}
                </button>
              );
            })}
            {decided && <button type="button" className="enq-quiet" onClick={() => { if (!justCame()) setChoosing(false); }}>Keep it as it is</button>}
          </>
        ) : (
          <>
            {standing.decision === "approved" && standing.note === null && (
              <button type="button" className="enq-quiet" aria-label={`Add a note: ${target.name}`} onClick={() => { if (!justCame()) keep({ decision: "approved", note: "" }); }}>Add a note…</button>
            )}
            <button type="button" className="enq-quiet" aria-label={`Change it: ${target.name}`} onClick={() => { if (!justCame()) setChoosing(true); }}>Change it…</button>
          </>
        )}
      </div>
      {said}
    </>
  );
}

function NoteForm({ target, decision, note, saving, held, onNote, onCancel, onSave }: {
  readonly target: GangwayTarget;
  readonly decision: GangwayDecision;
  readonly note: string;
  readonly saving: boolean;
  /** Another press is on its way: this one waits for it, and says so by its look. */
  readonly held: boolean;
  readonly onNote: (note: string) => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}): ReactElement {
  const words = GANGWAY_PRESSES[decision];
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
    <div ref={form} className="enq-confirm rev-gangway__form" role="group" aria-label={`${words.save}: ${target.name}`}
      data-tone={decision === "approved" ? "approved" : decision === "denied" ? "declined" : "review"}>
      <label>
        <span>{words.noteLabel}</span>
        <textarea ref={field} rows={2} maxLength={GANGWAY_NOTE_MAX} value={note} readOnly={saving} aria-describedby={hintId}
          onChange={(event) => { onNote(event.target.value); }} onKeyDown={onKeyDown} />
      </label>
      <p id={hintId} className="enq-next__hint">
        {decision === "approved" ? "It stands on the setup sheet, beside this gangway." : "It is kept with the layout. The planner reads it once you ask for changes or reject the layout."}
      </p>
      <div className="enq-actions">
        <button type="button" className="enq-cta" aria-disabled={empty || held} aria-busy={saving} onClick={() => { if (!empty && !held) onSave(); }}>
          {saving && <ActivityIndicator size={18} />}{saving ? words.saving : words.save}
        </button>
        <button type="button" className="enq-quiet" aria-disabled={saving} onClick={() => { if (!saving) back(); }}>Cancel</button>
      </div>
    </div>
  );
}

function LetGo({ onLetGo }: { readonly onLetGo: () => void }): ReactElement {
  return <div className="enq-actions"><button type="button" className="enq-quiet" onClick={onLetGo}>Let it go</button></div>;
}

/** Notes that were being written on a gangway which the version now under review has not: said, never lost without a word. */
function NotesWithoutPlace({ configId, places }: { readonly configId: string; readonly places: readonly GangwayPlace[] }): ReactElement | null {
  const records = useUnsavedRecords("gangway");
  const there = new Set([...places.map((place) => place.id), ...gangwaysOf(places).map((group) => group.key)].map((key) => gangwayNoteRecord(configId, key)));
  const lost = records.filter(({ record }) => record.startsWith(`${configId} `) && !there.has(record));
  if (lost.length === 0) return null;
  return <>{lost.map(({ record, words }) => <WithoutPlace key={record} record={record} note={words.note.trim()} />)}</>;
}

function WithoutPlace({ record, note }: { readonly record: string; readonly note: string }): ReactElement {
  const [, keep] = useDeskWords("gangway", record);
  return (
    <div className="rev-gangway__lost">
      <p className="enq-next__hint">{`You were writing this on a gangway that is no longer tight in this version, and it was not saved: “${note}”`}</p>
      <LetGo onLetGo={() => { keep(null); }} />
    </div>
  );
}
