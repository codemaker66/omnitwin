import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  BUILDING_CHECK_LABEL_MAX,
  BUILDING_CHECKS_MAX,
  buildingBoardDay,
  type BuildingCheck,
  type BuildingCheckKind,
  type BuildingChecksDay,
  type SupplierArrival,
} from "@omnitwin/types";
import { ActivityIndicator, ActivityStatus } from "../../components/shared/Activity.js";
import { formatInlineDay, formatWallTime, msToWallInput, wallInputToMs } from "../diary/lib/board-time.js";
import type { BuildingDay, BuildingHold, BuildingMoment, LongHold } from "./lib/building-day.js";
import { listKey, type BuildingChecksApi, type Rereading } from "./lib/use-building-checks.js";
import type { SupplierArrivalsApi } from "./lib/use-supplier-arrivals.js";

// ---------------------------------------------------------------------------
// The building (T-693): when it must be open and when it can be locked up,
// from everything that needs it that day, and the venue's own checks for
// each, ticked by the floor with who and when. A booking that holds the
// building across the day's edge is named instead of a time; where a booking
// running on past the night leaves only a time the building is not locked
// up before, the line says "not before". While the
// suppliers are being read, or could not be read, the line says so, since
// its times and its count of who is in may then leave someone out. Whoever
// is marked in and not out is named, with Gone for the floor, whether or not
// the checks could be read; one marked gone here stays named, with Undo,
// while the board shows the day, as the board last read them, even once a
// read no longer carries them (their booking has left the Diary since).
// While last night's lock-up may still be ticked and is not done, its list
// stands on today's board, ticked against last night. The lists are the
// venue's words, kept by its administrators on today's board or a later one:
// a building with none says so rather than offering an invented list.
// ---------------------------------------------------------------------------

const KIND_WORDS: Readonly<Record<BuildingCheckKind, { readonly title: string; readonly short: string }>> = {
  opening: { title: "Opening checks", short: "opening" },
  lockup: { title: "Lock-up checks", short: "lock-up" },
};

interface Clock {
  readonly timeZone: string;
  readonly nowMs: number;
  readonly dayBoundaryHour: number;
}

/** What the building reads of the suppliers. */
export type BuildingSuppliers = Pick<SupplierArrivalsApi, "status" | "reading" | "arrivals" | "earlier" | "busy" | "failures" | "refresh" | "step" | "undo">;

const NO_ARRIVALS: readonly SupplierArrival[] = [];
const NO_GONE: ReadonlyMap<string, SupplierArrival> = new Map();

/** Marked in, and since marked gone. */
function isGone(arrival: SupplierArrival): boolean {
  return arrival.arrivedAt !== null && arrival.leftAt !== null;
}

/** The same row on the board: the words it shows, and the revision behind them. */
function sameRow(a: SupplierArrival, b: SupplierArrival): boolean {
  return a.revision === b.revision && a.supplierName === b.supplierName && a.arrivesAt === b.arrivesAt
    && a.arrivedAt === b.arrivedAt && a.leftAt === b.leftAt;
}

function onList(list: readonly BuildingCheck[]): readonly BuildingCheck[] {
  return list.filter((check) => !check.retired);
}

function done(list: readonly BuildingCheck[]): number {
  return list.filter((check) => check.mark !== null).length;
}

/** A booking's name, and that it is provisional when it is. */
function named(hold: BuildingHold): string {
  return `${hold.title}${hold.provisional ? " (provisional)" : ""}`;
}

/** "07:00", or "01:00, after midnight" when it falls past the board's date. */
function momentTime(moment: BuildingMoment, boardDate: string, timeZone: string): string {
  const date = msToWallInput(moment.atMs, timeZone).slice(0, 10);
  return `${formatWallTime(moment.atMs, timeZone)}${date > boardDate ? ", after midnight" : ""}`;
}

/** What holds the building across the day's edge, in a sentence. */
function holdSentence(hold: BuildingHold, edge: "from" | "until"): string {
  const through = `${named(hold)} ${hold.setsUp ? "sets up" : "runs"} through the night.`;
  return edge === "from" ? `Open since last night: ${through}` : `No lock-up tonight: ${through}`;
}

/** A booking running for days, in a sentence. */
function longSentence(hold: LongHold, clock: Clock): string {
  const day = (ms: number): string => formatInlineDay(ms, clock.nowMs, clock.timeZone);
  // Whatever its phases that day, a phase says the building is open then, not
  // when the booking opens or closes. The Diary holds its first opening (its
  // setup or doors) and its last close (its end and clear-down), and no hour
  // in between: on its first day the closing hour is missing, on its last the
  // opening hour, and on a day in between both.
  const missing = hold.startsToday
    ? hold.endsToday ? null : "its closing hour today is"
    : hold.endsToday ? "its opening hour today is" : "its daily hours are";
  return `${named(hold)} runs from ${day(hold.fromMs)} to ${day(hold.toMs)}${missing === null ? "." : `; ${missing} not on the Diary.`}`;
}

/** The same, for the one-line summary. */
function longWords(hold: LongHold, clock: Clock): string {
  if (hold.startsToday) return `${named(hold)} runs on to ${formatInlineDay(hold.toMs, clock.nowMs, clock.timeZone)}`;
  return hold.endsToday ? `${named(hold)} ends today` : `${named(hold)} runs all day`;
}

/** The tick's time, and its day when that is not the list's own. */
function tickWords(check: BuildingCheck, listDay: string, clock: Clock): string {
  if (check.mark === null) return "";
  const atMs = Date.parse(check.mark.doneAt);
  const elsewhere = buildingBoardDay(atMs, clock.dayBoundaryHour, clock.timeZone) !== listDay;
  return `${check.mark.doneByName} · ${formatWallTime(atMs, clock.timeZone)}${elsewhere ? ` on ${formatInlineDay(atMs, clock.nowMs, clock.timeZone)}` : ""}`;
}

/** A check in the editor, by its words, or by its place while it has none. */
function editorName(label: string, index: number): string {
  return label.trim().length > 0 ? `“${label}”` : `new check ${String(index + 1)}`;
}

function ListEditor({ kind, checks, busy, stale, rereading, onReread, onSave, onCancel }: {
  readonly kind: BuildingCheckKind;
  readonly checks: readonly BuildingCheck[];
  readonly busy: boolean;
  /** A save was refused because a colleague changed the list meanwhile. */
  readonly stale: boolean;
  /** Since that refusal, the list as it now stands is being read, could not be, or is being read again: `checks` is still the list refused. */
  readonly rereading: Rereading | undefined;
  readonly onReread: () => void;
  /** The list as it should be, and the ids it was opened on, in order. */
  readonly onSave: (items: readonly { readonly id?: string; readonly label: string }[], expected: readonly string[]) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const id = useId();
  const problemId = `${id}-problem`;
  // The list as it was when the editor opened: what a save is checked against.
  const [expected] = useState(() => onList(checks).map((check) => check.id));
  const [items, setItems] = useState<readonly { readonly key: string; readonly id?: string; readonly label: string }[]>(
    () => onList(checks).map((check) => ({ key: check.id, id: check.id, label: check.label })),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const added = useRef(0);
  const listRef = useRef<HTMLOListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  // Where the keyboard goes: the first check as the editor opens, then after one is added or taken off.
  const [focusRow, setFocusRow] = useState<number | null>(0);
  useEffect(() => {
    if (focusRow === null) return;
    const inputs = listRef.current?.querySelectorAll("input") ?? [];
    const row = inputs[Math.min(focusRow, inputs.length - 1)];
    if (row instanceof HTMLInputElement) row.focus();
    else addRef.current?.focus();
  }, [focusRow, items.length]);
  // A moved check keeps the keyboard: on the same arrow, or on its words once
  // that arrow stops at the end of the list.
  const moved = useRef<{ readonly key: string; readonly direction: "up" | "down" } | null>(null);
  const [movedCount, setMovedCount] = useState(0);
  useEffect(() => {
    const target = moved.current;
    moved.current = null;
    if (target === null) return;
    const row = [...(listRef.current?.querySelectorAll<HTMLElement>("li") ?? [])].find((item) => item.dataset["key"] === target.key);
    const arrow = row?.querySelector<HTMLButtonElement>(`button[data-move="${target.direction}"]`);
    if (arrow !== null && arrow !== undefined && !arrow.disabled) arrow.focus();
    else row?.querySelector("input")?.focus();
  }, [movedCount]);
  const move = (index: number, by: -1 | 1): void => {
    const item = items[index];
    const next = [...items];
    next.splice(index, 1);
    if (item === undefined) return;
    next.splice(index + by, 0, item);
    setItems(next);
    moved.current = { key: item.key, direction: by < 0 ? "up" : "down" };
    setMovedCount((count) => count + 1);
    setSaid(`${editorName(item.label, index)} moved to ${String(index + by + 1)} of ${String(next.length)}.`);
  };
  const words = KIND_WORDS[kind];
  const full = items.length >= BUILDING_CHECKS_MAX;
  const blank = (label: string): boolean => label.trim().length === 0;
  // Saved over the list as it now stands, so not before that has been read.
  const waiting = stale && rereading !== undefined;
  // Once a read has failed, Try again stays, at work while any read is on its
  // way, until one lands; then the keyboard it held goes to Save.
  const retrying = rereading === "retrying";
  const submitRef = useRef<HTMLButtonElement>(null);
  const wasWaiting = useRef(waiting);
  useEffect(() => {
    const was = wasWaiting.current;
    wasWaiting.current = waiting;
    if (!was || waiting) return;
    if (document.activeElement === null || document.activeElement === document.body) submitRef.current?.focus();
  }, [waiting]);
  return (
    <form
      className="dayboard-checks-editor"
      aria-label={`Change the ${words.short} checks`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || waiting) return;
        if (items.some((item) => blank(item.label))) {
          setProblem("Write each check, or take it off.");
          // The keyboard goes to the first check without words.
          [...(listRef.current?.querySelectorAll("input") ?? [])].find((input) => blank(input.value))?.focus();
          return;
        }
        setProblem(null);
        // After a refusal the draft is saved over the list as it now stands, shown
        // beside it; a check of the draft the colleague took off goes in as new.
        const standing = onList(checks).map((check) => check.id);
        const kept = new Set(standing);
        onSave(items.map((item) => (item.id === undefined || (stale && !kept.has(item.id)) ? { label: item.label.trim() } : { id: item.id, label: item.label.trim() })), stale ? standing : expected);
      }}
    >
      {/* The box's one status, mounted with the editor, so each change of its words is heard. */}
      <div className={stale ? "dayboard-checks-stale" : "dayboard-sr"}>
        <p role="status">
          {stale && rereading === "reading" && <ActivityIndicator size={14} />}
          {!stale ? ""
            : rereading === "reading" ? "Someone else changed this list meanwhile. Reading it as it now stands…"
              : rereading === undefined ? "Someone else changed this list meanwhile. It now reads:"
                : "Someone else changed this list meanwhile, and it could not be read just now."}
        </p>
        {stale && (rereading === "failed" || retrying) && (
          <button type="button" className="dayboard-button" aria-busy={retrying} aria-disabled={retrying}
            onClick={() => { if (!retrying) onReread(); }}>
            {retrying && <ActivityIndicator size={14} />}Try again
          </button>
        )}
        {stale && rereading === undefined && <ol>{onList(checks).map((check) => <li key={check.id}>{check.label}</li>)}</ol>}
        {stale && <p>{waiting ? "Your changes are kept below. Save waits until the list has been read." : "Your changes are kept below. Save again to put them in its place."}</p>}
      </div>
      <ol ref={listRef}>
        {items.map((item, index) => {
          const name = editorName(item.label, index);
          const invalid = problem !== null && blank(item.label);
          return (
            <li key={item.key} data-key={item.key}>
              <input
                aria-label={`${words.title}, ${String(index + 1)}`}
                aria-invalid={invalid}
                aria-describedby={invalid ? problemId : undefined}
                value={item.label}
                maxLength={BUILDING_CHECK_LABEL_MAX}
                onChange={(event) => { const label = event.target.value; setItems((current) => current.map((other) => (other.key === item.key ? { ...other, label } : other))); }}
              />
              <button type="button" className="dayboard-button" data-move="up" aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => { move(index, -1); }}>↑</button>
              <button type="button" className="dayboard-button" data-move="down" aria-label={`Move ${name} down`} disabled={index === items.length - 1} onClick={() => { move(index, 1); }}>↓</button>
              <button type="button" className="dayboard-button" aria-label={`Take ${name} off`}
                onClick={() => {
                  setItems((current) => current.filter((other) => other.key !== item.key));
                  setFocusRow(index);
                  setSaid(`${name} taken off.`);
                }}>Take off</button>
            </li>
          );
        })}
      </ol>
      <button ref={addRef} type="button" className="dayboard-button" aria-disabled={full}
        onClick={() => {
          if (full) return;
          added.current += 1;
          setItems((current) => [...current, { key: `${id}-new-${String(added.current)}`, label: "" }]);
          setFocusRow(items.length);
        }}>Add a check</button>
      {full && <p className="dayboard-checks-note">A list holds {BUILDING_CHECKS_MAX} checks at most.</p>}
      <p id={problemId} className="dayboard-checks-problem" role="status">{problem ?? ""}</p>
      <p className="dayboard-sr" role="status">{said}</p>
      <div className="dayboard-checks-editor-actions">
        <button ref={submitRef} type="submit" className="dayboard-button is-primary" aria-busy={busy} aria-disabled={busy || waiting}>
          {busy && <ActivityIndicator size={14} />}Save the list
        </button>
        <button type="button" className="dayboard-button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function ChecksList({ kind, title, day, api, clock, userId, canTick, tickNote, canPlan, current }: {
  readonly kind: BuildingCheckKind;
  /** The list's heading, when not the kind's own ("Last night's lock-up, Sat 14 Nov"). */
  readonly title?: string;
  readonly day: BuildingChecksDay;
  readonly api: BuildingChecksApi;
  readonly clock: Clock;
  readonly userId: string | null;
  /** The floor may tick this day's checks now. */
  readonly canTick: boolean;
  /** Why not, when it may not: said once above the list, and read with each box that cannot be ticked. */
  readonly tickNote: string;
  /** The office: takes back anyone's tick, and writes the lists. */
  readonly canPlan: boolean;
  /** The day shown is today's or a later one, whose list is the venue's list now. */
  readonly current: boolean;
}): ReactElement {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [stale, setStale] = useState(false);
  const changeRef = useRef<HTMLButtonElement>(null);
  const [backToChange, setBackToChange] = useState(0);
  useEffect(() => { if (backToChange > 0) changeRef.current?.focus(); }, [backToChange]);
  const words = KIND_WORDS[kind];
  const checks = day[kind];
  const onNow = onList(checks);
  // A row a refresh takes away while the keyboard is on it hands the keyboard
  // to the list, and its failure, if any, to the list's own line, until the
  // next change made in the list. Rows count as shown only while the list is,
  // so a check the office's own save takes off carries nothing.
  const groupRef = useRef<HTMLDivElement>(null);
  const focusedRow = useRef<string | null>(null);
  const shown = useRef(new Set<string>());
  if (!editing) for (const check of checks) shown.current.add(check.id);
  const [letGo, setLetGo] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const row = focusedRow.current;
    if (row === null || checks.some((check) => check.id === row)) return;
    focusedRow.current = null;
    if (document.activeElement === null || document.activeElement === document.body) groupRef.current?.focus();
  }, [checks]);
  const vanished = [...shown.current].filter((checkId) => !checks.some((check) => check.id === checkId));
  const gone = vanished.filter((checkId) => !letGo.has(checkId))
    .map((checkId) => api.failures.get(checkId)).filter((words) => words !== undefined);
  const heading = title ?? words.title;
  // The list is written on today's board or a later one, never from a past day's list.
  const canChange = canPlan && current && title === undefined;
  const closeEditor = (): void => { setEditing(false); setStale(false); setBackToChange((count) => count + 1); };
  // A tick is taken back by whoever made it, or by the office.
  const isMine = (check: BuildingCheck): boolean => check.mark !== null && (canPlan || (userId !== null && check.mark.doneByUserId === userId));
  // Why a box here does not answer, in one sentence for the whole list: who ticked each stands in its own row.
  const whyId = `${id}-why`;
  const why = !canTick ? tickNote
    : checks.some((check) => check.mark !== null && !isMine(check)) ? "Only whoever ticked a check, or the office, can take it back." : null;
  const none = !current
    ? `No ${words.short} checks were set up for this day.`
    : canPlan ? `No ${words.short} checks yet. Write the building’s own.` : `No ${words.short} checks are set up. The office can write the building’s own.`;
  return (
    <div ref={groupRef} className="dayboard-checks" role="group" aria-label={heading} data-checks={title === undefined ? kind : undefined} tabIndex={-1}>
      <h3 className="dayboard-checks-title">
        {heading}
        {onNow.length > 0 && <span className="dayboard-checks-count"> {done(onNow)} of {onNow.length}</span>}
      </h3>
      {editing ? (
        <ListEditor
          kind={kind}
          checks={checks}
          busy={api.busy.has(listKey(kind))}
          stale={stale}
          rereading={api.rereading.get(listKey(kind))}
          onReread={api.refresh}
          onSave={(items, expected) => {
            // Saved, it closes; refused as stale, it stays with the typing kept.
            void api.replace(kind, items, expected).then((outcome) => {
              if (outcome === "saved") closeEditor();
              else if (outcome === "stale") setStale(true);
            });
          }}
          onCancel={closeEditor}
        />
      ) : (
        <>
          {checks.length === 0 ? (
            <p className="dayboard-checks-none">{none}</p>
          ) : (
            <>
              {why !== null && <p id={whyId} className="dayboard-checks-note">{why}</p>}
              <ul className="dayboard-checks-list">
                {checks.map((check) => {
                  const busy = api.busy.has(check.id);
                  const enabled = canTick && (check.mark === null ? !check.retired : isMine(check));
                  const whoId = `${id}-${check.id}-who`;
                  // A check since taken off the list says so in its own words.
                  const explained = !canTick || (check.mark !== null && !isMine(check));
                  const described = [check.mark === null ? null : whoId, explained ? whyId : null].filter((part) => part !== null).join(" ");
                  return (
                    <li key={check.id} className={check.mark === null ? undefined : "is-done"}
                      onFocus={() => { focusedRow.current = check.id; }}
                      onBlur={(event) => { if (event.relatedTarget !== null) focusedRow.current = null; }}>
                      <label>
                        <input
                          type="checkbox"
                          checked={check.mark !== null}
                          disabled={!enabled}
                          aria-busy={busy}
                          aria-describedby={described === "" ? undefined : described}
                          onChange={(event) => {
                            if (busy) return;
                            setLetGo(new Set(vanished));
                            void api.tick(check, event.target.checked);
                          }}
                        />
                        <span className="dayboard-checks-label">{check.label}{check.retired ? " (since taken off the list)" : ""}</span>
                      </label>
                      {busy && <ActivityIndicator size={14} />}
                      {check.mark !== null && <span id={whoId} className="dayboard-checks-who">{tickWords(check, day.day, clock)}</span>}
                      <p className="dayboard-checks-problem" role="status">{api.failures.get(check.id) ?? ""}</p>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {canChange && (
            <button ref={changeRef} type="button" className="dayboard-checks-change"
              onClick={() => {
                // Opening the editor is a change made in the list: rows already gone carry nothing after it.
                shown.current.clear();
                setEditing(true);
              }}>
              {checks.length === 0 ? `Write the ${words.short} checks` : `Change the ${words.short} checks`}
            </button>
          )}
        </>
      )}
      <p className="dayboard-checks-problem" role="status">{[api.failures.get(listKey(kind)), ...gone].filter((words) => words !== undefined).join(" ")}</p>
    </div>
  );
}

/** When someone was marked in, earliest first. */
function byIn(a: SupplierArrival, b: SupplierArrival): number {
  return Date.parse(a.arrivedAt ?? a.arrivesAt) - Date.parse(b.arrivedAt ?? b.arrivesAt);
}

/**
 * Who is marked in and not out, with Gone for the floor. One marked gone
 * here stays named, with Undo, so a tap on the wrong row is put right where
 * it was made: for someone in since another day, nowhere else on the board.
 * A row a read takes away while the keyboard is on it hands the keyboard to
 * the list, and its failure, if any, to the list's own line, until the next
 * tap in the list; when the read leaves nobody in, the list goes and hands
 * both on (`onEmptied`).
 */
function StillIn({ rows, boardDate, clock, suppliers, canMark, asLastRead, onGone, onBack, onEmptied }: {
  readonly rows: readonly SupplierArrival[];
  readonly boardDate: string;
  readonly clock: Clock;
  readonly suppliers: BuildingSuppliers | null;
  readonly canMark: boolean;
  /** The suppliers could not be read since: these are as last read. */
  readonly asLastRead: boolean;
  /** Marked gone here: the supplier as tapped. */
  readonly onGone: (arrival: SupplierArrival) => void;
  readonly onBack: (id: string) => void;
  /** A read left nobody in while the keyboard was on a row: the keyboard goes elsewhere, and that row's failure, if any, is said. */
  readonly onEmptied: (failure: string | null) => void;
}): ReactElement | null {
  const [said, setSaid] = useState("");
  // One tap at a time per supplier, from this list's own record as well as the hook's.
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set());
  const groupRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // A tapped button leaves with its step; if that dropped the keyboard's place
  // to the document, it goes to the same supplier's other button.
  const focusTo = useRef<string | null>(null);
  const [focusAsked, setFocusAsked] = useState(0);
  useEffect(() => {
    const target = focusTo.current;
    focusTo.current = null;
    if (target === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const item = [...(listRef.current?.querySelectorAll<HTMLElement>("li") ?? [])].find((row) => row.dataset["arrival"] === target);
    (item?.querySelector<HTMLButtonElement>("button") ?? groupRef.current)?.focus();
  }, [focusAsked]);
  const focusedRow = useRef<string | null>(null);
  const shown = useRef(new Set<string>());
  for (const arrival of rows) shown.current.add(arrival.id);
  const [letGo, setLetGo] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const row = focusedRow.current;
    if (row === null || rows.some((arrival) => arrival.id === row)) return;
    focusedRow.current = null;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    if (groupRef.current !== null) groupRef.current.focus();
    else onEmptied(suppliers?.failures.get(row) ?? null);
  }, [rows, suppliers, onEmptied]);
  const vanished = [...shown.current].filter((id) => !rows.some((arrival) => arrival.id === id));
  const gone = vanished.filter((id) => !letGo.has(id))
    .map((id) => suppliers?.failures.get(id)).filter((words) => words !== undefined);
  const tap = (arrival: SupplierArrival, act: "gone" | "undo"): void => {
    if (suppliers === null || working.has(arrival.id) || suppliers.busy.has(arrival.id)) return;
    setLetGo(new Set(vanished));
    setWorking((current) => new Set([...current, arrival.id]));
    void (act === "gone" ? suppliers.step(arrival, "left") : suppliers.undo(arrival, "left")).then((outcome) => {
      setWorking((current) => new Set([...current].filter((id) => id !== arrival.id)));
      if (outcome === "saved") {
        if (act === "gone") onGone(arrival);
        else onBack(arrival.id);
        setSaid(act === "gone" ? `${arrival.supplierName} marked gone.` : `${arrival.supplierName} no longer marked gone.`);
      }
      focusTo.current = arrival.id;
      setFocusAsked((count) => count + 1);
    });
  };
  const heading = asLastRead ? "Marked in, not out, as last read" : "Marked in, not out";
  if (rows.length === 0) return null;
  return (
    <div ref={groupRef} className="dayboard-still-in" role="group" aria-label={heading} tabIndex={-1}>
      <h3 className="dayboard-checks-title">{heading}</h3>
      <ul ref={listRef} className="dayboard-checks-list">
        {rows.map((arrival) => {
          const inMs = Date.parse(arrival.arrivedAt ?? arrival.arrivesAt);
          const elsewhere = buildingBoardDay(inMs, clock.dayBoundaryHour, clock.timeZone) !== boardDate;
          const busy = working.has(arrival.id) || (suppliers?.busy.has(arrival.id) ?? false);
          const left = arrival.leftAt === null ? null : formatWallTime(Date.parse(arrival.leftAt), clock.timeZone);
          return (
            <li key={arrival.id} data-arrival={arrival.id} className={left === null ? undefined : "is-gone"}
              onFocus={() => { focusedRow.current = arrival.id; }}
              onBlur={(event) => { if (event.relatedTarget !== null) focusedRow.current = null; }}>
              <span className="dayboard-checks-label">
                {arrival.supplierName} · in at {formatWallTime(inMs, clock.timeZone)}{elsewhere ? ` on ${formatInlineDay(inMs, clock.nowMs, clock.timeZone)}` : ""}
                {left === null ? "" : `, gone at ${left}`}
              </span>
              {canMark && suppliers !== null && (left === null ? (
                <button type="button" className="dayboard-button" aria-busy={busy} aria-disabled={busy} aria-label={`Mark ${arrival.supplierName} gone`}
                  onClick={() => { tap(arrival, "gone"); }}>
                  {busy && <ActivityIndicator size={14} />}Gone
                </button>
              ) : (
                <button type="button" className="dayboard-checks-change" aria-busy={busy} aria-disabled={busy} aria-label={`Undo: ${arrival.supplierName} marked gone`}
                  onClick={() => { tap(arrival, "undo"); }}>
                  {busy && <ActivityIndicator size={14} />}Undo
                </button>
              ))}
              <p className="dayboard-checks-problem" role="status">{suppliers?.failures.get(arrival.id) ?? ""}</p>
            </li>
          );
        })}
      </ul>
      <p className="dayboard-checks-problem" role="status">{gone.join(" ")}</p>
      <p className="dayboard-sr" role="status">{said}</p>
    </div>
  );
}

/** A part of the one-line summary; a working part shows the work under way. */
interface LinePart {
  readonly words: string;
  readonly working?: boolean;
}

export function BuildingSection({
  building, api, lastNight = null, boardDate, dayBoundaryHour, timeZone, nowMs, userId, canTick,
  tickNote = "Checks are ticked on the day itself, and last night’s the morning after.", canPlan, current = true,
  canMark = false, suppliers = null,
}: {
  readonly building: BuildingDay;
  /** The board day's checks. */
  readonly api: BuildingChecksApi;
  /** Last night's checks, while they may still be ticked from today's board. */
  readonly lastNight?: { readonly api: BuildingChecksApi; readonly canTick: boolean } | null;
  /** The board's day, YYYY-MM-DD on the venue's clock, and the hour it rolls. */
  readonly boardDate: string;
  readonly dayBoundaryHour: number;
  readonly timeZone: string;
  readonly nowMs: number;
  readonly userId: string | null;
  /** The floor may tick this board day's checks now. */
  readonly canTick: boolean;
  /** Why a box cannot be ticked here, said above its list and read with it. */
  readonly tickNote?: string;
  /** The office: takes back anyone's tick, and writes the lists. */
  readonly canPlan: boolean;
  /** The board shows today or a later day, whose lists are the venue's lists now: only then are they changed here. */
  readonly current?: boolean;
  /** The floor, on today's board: marks a supplier gone. */
  readonly canMark?: boolean;
  readonly suppliers?: BuildingSuppliers | null;
}): ReactElement | null {
  const [retried, setRetried] = useState(false);
  const [suppliersRetried, setSuppliersRetried] = useState(false);
  // What the section says at its foot. It is drawn, so it goes once it is no
  // longer so: with the board's day, with last night's lock-up open again, or
  // with somebody marked in again.
  const [said, setSaid] = useState<{ readonly day: string; readonly words: string; readonly about: "lockup" | "suppliers" } | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // Suppliers marked gone from this board, once each, kept named with Undo
  // while it shows the day: each as the board last read them gone, so a read
  // that leaves them out (their booking has left the Diary since) leaves the
  // row, and its Undo, where it was.
  const [goneHere, setGoneHere] = useState<{ readonly day: string; readonly byId: ReadonlyMap<string, SupplierArrival> }>({ day: boardDate, byId: NO_GONE });
  const goneKept = goneHere.day === boardDate ? goneHere.byId : NO_GONE;
  const earlier = suppliers?.earlier ?? NO_ARRIVALS;
  const dayArrivals = suppliers?.arrivals ?? NO_ARRIVALS;
  const known = useMemo(() => [...earlier, ...dayArrivals], [earlier, dayArrivals]);
  // The latest copy read of each: kept while it reads them gone; let go once
  // a read has them in again, their Gone taken back on the panel or another
  // phone, so a Gone here after that names them once.
  useEffect(() => {
    setGoneHere((current) => {
      if (current.day !== boardDate || current.byId.size === 0) return current;
      const byId = new Map(current.byId);
      let changed = false;
      for (const [id, kept] of current.byId) {
        const now = known.find((arrival) => arrival.id === id);
        if (now === undefined || sameRow(now, kept)) continue;
        if (isGone(now)) {
          byId.set(id, now);
          changed = true;
        } else if (isGone(kept)) {
          byId.delete(id);
          changed = true;
        }
      }
      return changed ? { day: current.day, byId } : current;
    });
  }, [known, boardDate]);
  const clock: Clock = { timeZone, nowMs, dayBoundaryHour };
  const day = api.day;
  const lastNightDay = lastNight?.api.day ?? null;
  // Last night's lock-up stands here only while it is not done.
  const lastNightLockup = lastNightDay === null ? [] : onList(lastNightDay.lockup);
  const lastNightOpen = lastNightLockup.some((check) => check.mark === null);
  // When it is done, the board says so and keeps the keyboard in the section,
  // in the same commit that takes last night's list away, so no frame shows the
  // list gone without the words, or the keyboard on the document.
  const wasOpen = useRef(lastNightOpen);
  useLayoutEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = lastNightOpen;
    if (!was || lastNightOpen || lastNightDay === null) return;
    setSaid({ day: boardDate, words: "Last night’s lock-up is done.", about: "lockup" });
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const section = sectionRef.current;
    (section?.querySelector<HTMLElement>("[data-checks=\"lockup\"]") ?? section?.querySelector<HTMLElement>("summary"))?.focus();
  }, [lastNightOpen, lastNightDay, boardDate]);

  const suppliersState = suppliers === null || suppliers.status === "idle" ? "ready" : suppliers.status;
  // A read left nobody marked in while the keyboard was on a row: it goes on
  // to the lock-up checks, or the section's heading, and the row's failure is said.
  const stillInEmptied = useCallback((failure: string | null): void => {
    const section = sectionRef.current;
    (section?.querySelector<HTMLElement>("[data-checks=\"lockup\"]") ?? section?.querySelector<HTMLElement>("summary"))?.focus();
    if (failure !== null) setSaid({ day: boardDate, words: failure, about: "suppliers" });
  }, [boardDate]);
  // Drawn from the latest read that carries them, else from the copy kept.
  const goneRows = [...goneKept.values()].flatMap((kept) => {
    const now = known.find((arrival) => arrival.id === kept.id) ?? kept;
    return isGone(now) ? [now] : [];
  });
  const stillRows = [...building.stillIn, ...goneRows.filter((gone) => !building.stillIn.some((still) => still.id === gone.id))].sort(byIn);
  const saidStands = said !== null && said.day === boardDate && !(said.about === "lockup" ? lastNightOpen : stillRows.length > 0);

  // Last night's lock-up, while the night it closes is not yet out: after a
  // time, or only not before one, as tonight's.
  const lastNightMoment = building.lastNightLockUpAfter ?? building.lastNightLockUpNotBefore;
  const lastNightLock = lastNightMoment !== null && nowMs < lastNightMoment.untilMs ? lastNightMoment : null;
  const lastNightLockWords = lastNightLock === null
    ? null
    : `Last night: lock up ${building.lastNightLockUpAfter === null ? "not before" : "after"} ${momentTime(lastNightLock, boardDate, timeZone)}`;
  const lockUp = building.lockUpAfter ?? building.lockUpNotBefore;
  const hasTimes = building.openBy !== null || lockUp !== null || building.heldFrom !== null || building.heldUntil !== null
    || building.longHolds.length > 0 || lastNightLock !== null;
  const hasChecks = day !== null && (day.opening.length > 0 || day.lockup.length > 0);
  if (!hasTimes && !hasChecks && stillRows.length === 0 && api.status !== "failed" && suppliersState !== "failed" && !lastNightOpen && !canPlan) {
    return null;
  }

  const openWords = building.openBy !== null
    ? `Open by ${momentTime(building.openBy, boardDate, timeZone)}`
    : building.heldFrom === null ? null : "Open since last night";
  const lockWords = building.lockUpAfter !== null
    ? `Lock up after ${momentTime(building.lockUpAfter, boardDate, timeZone)}`
    : building.lockUpNotBefore !== null
      ? `Lock up not before ${momentTime(building.lockUpNotBefore, boardDate, timeZone)}`
      : building.heldUntil === null ? null : "No lock-up tonight";
  const counts = day === null ? [] : (["opening", "lockup"] as const)
    .map((kind) => ({ kind, onNow: onList(day[kind]) }))
    .filter((entry) => entry.onNow.length > 0)
    .map((entry) => `${KIND_WORDS[entry.kind].short} ${String(done(entry.onNow))} of ${String(entry.onNow.length)}`);
  const lastNightWords = lastNightOpen ? `last night’s lock-up ${String(done(lastNightLockup))} of ${String(lastNightLockup.length)}` : null;
  const stillInWords = building.stillIn.length === 0
    ? null
    : `${String(building.stillIn.length)} marked in, not out${suppliersState === "failed" ? ", as last read" : ""}`;
  // The times and who is in count the suppliers: until they are read, the line says so.
  const suppliersPart: LinePart | null = suppliersState === "loading"
    ? { words: "reading the suppliers…", working: true }
    : suppliersState === "failed" ? { words: "suppliers could not be read" } : null;
  const line: LinePart[] = [
    ...[lastNightLockWords, openWords, lockWords, ...building.longHolds.map((hold) => longWords(hold, clock)), lastNightWords, ...counts, stillInWords]
      .filter((words): words is string => words !== null)
      .map((words) => ({ words })),
    ...(suppliersPart === null ? [] : [suppliersPart]),
  ];
  const holdLines = [
    ...(building.heldFrom === null ? [] : [holdSentence(building.heldFrom, "from")]),
    ...building.longHolds.map((hold) => longSentence(hold, clock)),
    ...(building.heldUntil === null ? [] : [holdSentence(building.heldUntil, "until")]),
  ];
  const lastNightTitle = lastNightDay === null
    ? ""
    : `Last night’s lock-up, ${formatInlineDay(wallInputToMs(`${lastNightDay.day}T12:00`, timeZone) ?? nowMs, nowMs, timeZone)}`;

  return (
    <section ref={sectionRef} className="dayboard-building" aria-label="The building">
      <details className="dayboard-building-details">
        <summary>
          <span className="dayboard-building-title">The building</span>
          {line.length > 0 && (
            <span className="dayboard-building-line">
              {line.map((part, index) => (
                <Fragment key={`${String(index)}:${part.words}`}>
                  {part.working === true ? (
                    <span className="dayboard-building-reading">
                      {index > 0 && <span className="dayboard-building-dot"> · </span>}
                      <ActivityIndicator size={14} />
                      {part.words}
                    </span>
                  ) : <>{index > 0 && " · "}{part.words}</>}
                </Fragment>
              ))}
            </span>
          )}
        </summary>
        <div className="dayboard-building-body">
          {(building.openBy !== null || lockUp !== null || holdLines.length > 0 || lastNightLock !== null) && (
            <div className="dayboard-building-moments">
              {lastNightLock !== null && lastNightLockWords !== null && <p><strong>{lastNightLockWords}</strong> · {lastNightLock.why}</p>}
              {building.openBy !== null && openWords !== null && <p><strong>{openWords}</strong> · {building.openBy.why}</p>}
              {holdLines.map((words) => <p key={words}>{words}</p>)}
              {lockUp !== null && lockWords !== null && <p><strong>{lockWords}</strong> · {lockUp.why}</p>}
            </div>
          )}
          {suppliers !== null && suppliersState === "failed" && (
            <div className="dayboard-checks-failed">
              <p>The suppliers could not be read just now, so these times, and who is marked in, may leave someone out.</p>
              <button type="button" className="dayboard-button" aria-busy={suppliersRetried && suppliers.reading}
                onClick={() => { setSuppliersRetried(true); suppliers.refresh(); }}>
                {suppliersRetried && suppliers.reading && <ActivityIndicator size={14} />}Try again
              </button>
            </div>
          )}
          {/* Mounted while the section is, so a read that leaves nobody in can hand on the keyboard. */}
          <StillIn
            key={boardDate}
            rows={stillRows}
            boardDate={boardDate}
            clock={clock}
            suppliers={suppliers}
            canMark={canMark}
            asLastRead={suppliersState === "failed"}
            onGone={(arrival) => {
              setGoneHere((now) => {
                const byId = now.day === boardDate ? now.byId : NO_GONE;
                // Once each: a second Gone here keeps the one row.
                return byId.has(arrival.id) ? now : { day: boardDate, byId: new Map([...byId, [arrival.id, arrival]]) };
              });
            }}
            onBack={(id) => {
              setGoneHere((now) => {
                if (now.day !== boardDate || !now.byId.has(id)) return now;
                const byId = new Map(now.byId);
                byId.delete(id);
                return { day: boardDate, byId };
              });
            }}
            onEmptied={stillInEmptied}
          />
          {lastNight !== null && lastNightDay !== null && lastNightOpen && (
            <div className="dayboard-checks-pair">
              <ChecksList kind="lockup" title={lastNightTitle} day={lastNightDay} api={lastNight.api} clock={clock} userId={userId}
                canTick={lastNight.canTick} tickNote={tickNote} canPlan={canPlan} current={false} />
            </div>
          )}
          {api.status === "loading" && day === null && <ActivityStatus>Reading the building’s checks…</ActivityStatus>}
          {api.status === "failed" && (
            <div className="dayboard-checks-failed">
              <p>{day === null ? "The building’s checks could not be read just now." : "The building’s checks could not be read just now; these are as last read."}</p>
              <button type="button" className="dayboard-button" aria-busy={retried && api.reading}
                onClick={() => { setRetried(true); api.refresh(); }}>
                {retried && api.reading && <ActivityIndicator size={14} />}Try again
              </button>
            </div>
          )}
          {day !== null && (
            <div className="dayboard-checks-pair">
              <ChecksList kind="opening" day={day} api={api} clock={clock} userId={userId} canTick={canTick} tickNote={tickNote} canPlan={canPlan} current={current} />
              <ChecksList kind="lockup" day={day} api={api} clock={clock} userId={userId} canTick={canTick} tickNote={tickNote} canPlan={canPlan} current={current} />
            </div>
          )}
        </div>
      </details>
      <p className="dayboard-building-said" role="status">{saidStands ? said.words : ""}</p>
    </section>
  );
}
