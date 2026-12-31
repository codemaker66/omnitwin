import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { HOURS_WITH_THE_VENUE, NO_LONGER_GOING_AHEAD, NO_TIME_TO_SET, PHASE_METADATA, PLANNER_TIME_NO_BOOKING, approvedNumbers, changedLineWords, drawnForAnotherWords, dressingWords, formatTableLabels, guestsInOneLine, lineWords, linesSinceApproved, madeFromPlanWords, noCareNamed, planNoteSays, readNotesToo, paperDay, readyByWords, chairNotesOnPlan, sheetClock, sheetGuests, sheetTimes, type HallkeeperSheetV2, type OpsTask, type OtherPlanChanges } from "@omnitwin/types";
import { ArrowLeft, ArrowRight, Check, ClipboardList, MapPin, Printer, Users, X } from "lucide-react";
import { useFocusTrap } from "../../lib/use-focus-trap.js";
import { doneWhen } from "../../lib/kept-work.js";
import { getHallkeeperRoomPlan, HALLKEEPER_PLAN_VENUE_SLUG } from "../../data/hallkeeper-room-plans.js";
import { RoomPlanReference } from "./RoomPlanReference.js";
import { roomPosterSources } from "../../lib/room-posters.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { InteractiveFloorPlan } from "./InteractiveFloorPlan.js";
import { ApprovalBand, ApprovalStamp } from "./ApprovalBand.js";
import { ChairNotes, isLong } from "./ChairNotes.js";
import { ChangeLine, ReadSheetAgain } from "./ChangeLine.js";
import { KeepInView } from "./KeepInView.js";
import { strandedWords, waitingElsewhereWords, waitingWords, type LineAnswer, type LinePress, type SheetLine } from "./line-work.js";
import { SheetChanges } from "./SheetChanges.js";
import { useSecondTap } from "./second-tap.js";
import { SheetGangways } from "./SheetGangways.js";
import { changeButtonOf, linesOf, useLineWork } from "./useLineWork.js";
import { deviceZone, venueDay, zoneNote } from "./sheet-facts.js";
import type { HallkeeperVerifiedContext, HallkeeperContextResult } from "./useHallkeeperContext.js";
import { useSheetReviewStatus } from "./useSheetReviewStatus.js";
import { SiteImage } from "../shared/SiteImage.js";
import "../../styles/hallkeeper-register.css";
import "./hallkeeper-workspace.css";

/** So many names that a search has found stand open above the list, and no more: one that finds half the hall has found nobody. */
const NAMES_FOUND_MAX = 10;

const STAGES = [
  { id: "prepare", name: "Prepare", caption: "People & access" },
  { id: "setup", name: "Setup", caption: "Put the room together" },
  { id: "checks", name: "Checks", caption: "Before guests arrive" },
  { id: "hosting", name: "Hosting", caption: "The running order" },
  { id: "reset", name: "Reset", caption: "Clear & turn around" },
  { id: "handback", name: "Handback", caption: "Leave it in good hands" },
] as const;
type Stage = typeof STAGES[number]["id"];

export interface HallkeeperWorkspaceProps {
  readonly data: HallkeeperSheetV2;
  /** The event the sheet was opened for, read once by the page around it (useHallkeeperContext). */
  readonly eventContext: HallkeeperContextResult;
  readonly checks: Readonly<Record<string, boolean>>;
  readonly onToggle: (key: string) => void;
  readonly highlightedRowKey: string | null;
  readonly onHighlight: (key: string | null) => void;
  readonly disabled: boolean;
  /** `disabled` while the shared checks are being read: a row says what it is, and nothing yet of how it stands. */
  readonly checksReading?: boolean;
  /** The checklist is the venue crew's record (release audit tenancy-f-2):
   *  the layout's customer sees what is ticked and ticks nothing. */
  readonly checksReadOnly?: boolean;
  /** Said on a row, by its key: a change to it that waits on this device. */
  readonly rowNotes?: ReadonlyMap<string, string>;
  /** A mark among the notices says that this sheet is not the one in force
   *  (SheetStandingMark.tsx). It speaks for the review's band as well. */
  readonly outOfForce?: boolean;
  /** Changing one line of the approved sheet: for whoever may (data.lineChanges.mayChange). */
  readonly lineChange?: LineChangeActions;
  readonly notices: ReactNode;
  readonly details: ReactNode;
  readonly downloadBusy: boolean;
  readonly onDownload: () => void;
  readonly onPrint: () => void;
}

/** What the page around the sheet does for a line that is changed on it. */
export interface LineChangeActions {
  /** The sheet's address: its layout, and the event it was opened for. */
  readonly place: string;
  /** Sends one change and says what came of it. */
  readonly send: (press: LinePress) => Promise<LineAnswer>;
  /** Reads the sheet again in its place and resolves it; null where it could not be read, and the one on the page stays. */
  readonly look: () => Promise<HallkeeperSheetV2 | null>;
  /** The same, and opens the sheet anew where it could not be read. */
  readonly readAgain: () => void;
  /** It is being read again now. */
  readonly reading: boolean;
  /** Says that somebody has looked at what another plan has; resolves what to say when that could not be saved. */
  readonly looked: (plan: OtherPlanChanges) => Promise<string | null>;
  /** When the check that stands on a row was given; undefined where this page does not know. */
  readonly checkedAt: (rowKey: string) => string | undefined;
}

const NO_LINE_CHANGE: LineChangeActions = {
  place: "", look: () => Promise.resolve(null),
  send: () => Promise.resolve({ kind: "refused", words: "This line cannot be changed from here.", since: null, readAgain: false }),
  readAgain: () => undefined, reading: false, looked: () => Promise.resolve(null), checkedAt: () => undefined,
};

/** View selection is navigation only; operational states always come from their owning API. */
export function HallkeeperWorkspace({ data, eventContext: result, checks, onToggle, highlightedRowKey, onHighlight, disabled, checksReading = false, checksReadOnly = false, rowNotes, outOfForce = false, lineChange = NO_LINE_CHANGE, notices, details, downloadBusy, onDownload, onPrint }: HallkeeperWorkspaceProps): React.ReactElement {
  const context = result.context;
  const reviewStatus = useSheetReviewStatus(data.config.id);
  const [stage, setStage] = useState<Stage>("setup");
  const [category, setCategory] = useState(data.phases[0]?.phase ?? "furniture");
  const [showDetails, setShowDetails] = useState(false);
  const briefRef = useFocusTrap<HTMLElement>(showDetails);
  const [reference, setReference] = useState(false);
  const [remaining, setRemaining] = useState(false);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  // On a phone the work and the plan take turns (roadmap N4): the work first.
  const [phoneView, setPhoneView] = useState<"work" | "plan">("work");
  // What somebody typed on single chairs, which no line below tells apart, and the one of them that is looked for on the plan.
  const chairNotes = useMemo(() => chairNotesOnPlan(data), [data]);
  /** A line's own words as they are read. A change of the line is made on what it holds. */
  const words = useMemo(() => lineWords(data), [data]);
  const [noteSought, setNoteSought] = useState<string | null>(null);
  const shownNote = chairNotes.find(({ note }) => note === noteSought) ?? null;
  const [notesOpen, setNotesOpen] = useState(true);
  // A hall can have a name on every seat: they wait until somebody asks for them, on the plan as well, where the notes are found then.
  const [namesOpen, setNamesOpen] = useState(false);
  const [notesOnly, namesOnly] = useMemo(() => [chairNotes.filter(({ name }) => name !== true), chairNotes.filter(({ name }) => name === true)], [chairNotes]);
  const soughtName = shownNote?.name === true ? shownNote.note : null;
  // A guest who is looked for by name is found here: the line that the chair stands in does not say who sits there. The notes stay whole under every search.
  const namesFound = useMemo(() => {
    const looked = search.trim().toLowerCase(), found = looked === "" ? [] : namesOnly.filter(({ note }) => note.toLowerCase().includes(looked));
    return found.length > 0 && found.length <= NAMES_FOUND_MAX && isLong(namesOnly) && !namesOpen ? found : null;
  }, [namesOnly, namesOpen, search]);
  const onPlan = useMemo(() => (namesOpen || !isLong(namesOnly) ? chairNotes : chairNotes.filter(({ name, note }) => name !== true || note === soughtName)), [chairNotes, namesOnly, namesOpen, soughtName]);
  // On a phone a Locate puts its own button away with the checklist. The keyboard goes to the words
  // under the plan, which a screen reader then reads out, and back to that button with the checklist.
  // "Clear selection" goes away as well, and hands the keyboard to the same words.
  const planPart = useRef<HTMLElement>(null);
  const workPart = useRef<HTMLElement>(null);
  const planWords = useRef<HTMLSpanElement>(null);
  const locatedFrom = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const pressed = locatedFrom.current;
    if (pressed === null) return;
    if (phoneView === "plan" && workPart.current !== null && getComputedStyle(workPart.current).display === "none") {
      planWords.current?.focus({ preventScroll: true });
      planPart.current?.scrollIntoView({ block: "nearest" });
      return;
    }
    locatedFrom.current = null;
    if (phoneView === "work" && pressed.isConnected) pressed.focus();
  }, [phoneView]);
  // The next deadline moves on as the day does; a sheet stays open for hours.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { setNowMs(Date.now()); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, []);
  // A newer version read in this one's place can be without the category that was open.
  const phase = data.phases.find((entry) => entry.phase === category) ?? data.phases[0];
  const allRows = data.phases.flatMap((entry) => entry.zones.flatMap((zone) => zone.rows));
  const done = allRows.filter((row) => checks[row.key] === true).length;
  const changes = data.lineChanges;
  const approved = approvedNumbers(changes);
  /** What a line's tables are dressed with, as the plan has it. */
  const dressingOf = (row: SheetLine): string => dressingWords([{ qty: row.qty, labels: row.labels, dressing: row.dressing, onPlan: approved(row) }]).join(" · ");
  const rows = (phase?.zones.flatMap((zone) => zone.rows.map((row) => ({ ...row, zone: zone.zone }))) ?? [])
    .filter((row) => (!remaining || checks[row.key] !== true) && `${row.name} ${row.zone} ${dressingOf(row)} ${row.notes} ${(row.labels ?? []).join(" ")}`.toLowerCase().includes(search.toLowerCase()));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(rows.length / 5) - 1));
  const visibleRows = rows.slice(currentPage * 5, (currentPage + 1) * 5);
  // A change belongs to the approved version and to the event the sheet is open for.
  const mayChangeHere = changes?.mayChange === true && changes.version !== null;
  const mayChange = mayChangeHere && changes.eventId !== null;
  const nowIso = new Date(nowMs).toISOString();
  const whenDone = useCallback((iso: string): string => doneWhen(iso, Date.now(), data.venue.timezone), [data.venue.timezone]);
  const secondTap = useSecondTap();
  const lines = useLineWork({ data, place: lineChange.place, when: whenDone, send: lineChange.send, look: lineChange.look, onStale: lineChange.readAgain, onMoved: secondTap.moved });
  const sinceApproved = linesSinceApproved(data);
  /** What stands under a changed line: what it was, who changed it and when, and what the plan shows. */
  const changedWords = (row: SheetLine): string => changedLineWords({ rowKeys: [row.key], quantity: row.qty, onPlan: approved(row) }, changes, data.venue.timezone, nowIso).join(" ");
  // The pieces are counted from the plan, which no change of a line touches.
  const piecesToSet = `${String(data.totals.totalItems)} pieces to set${allRows.some((row) => approved(row) !== row.qty) ? ", as approved" : ""}`;
  /** The lines that somebody has typed for, and which are not in view to say so themselves; and those that cannot be changed here any more. */
  const waitingElsewhere = lines.waiting.filter(({ rowKey, here }) => !mayChange || !here || !visibleRows.some((shown) => shown.key === rowKey));
  /** What became of a press where it is not what was asked for that the line says: at the line, where that is in view. */
  const { news } = lines;
  const newsInSight = news === null || news.kind === "done" ? null : <div className="hkf-line-news" role="alert"><p>{news.words}</p>{news.kind === "unread"
    ? <ReadSheetAgain reading={lineChange.reading} onRead={() => { lines.dismissNews(); lineChange.readAgain(); }} />
    : <button type="button" className="hkf-change__quiet" onClick={() => { lines.dismissNews(); (changeButtonOf(document, news.rowKey) ?? heading.current)?.focus({ preventScroll: true }); }}>Close</button>}</div>;
  const waitsId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  /** When the check that stands on a row was given; "" where this page does not know. */
  const checkedWords = (rowKey: string): string => {
    const at = lineChange.checkedAt(rowKey);
    return at === undefined ? "" : whenDone(at);
  };
  const board = context?.board;
  const roomPhases = context?.graph?.phases.filter((entry) => entry.spaceId === context.room.id) ?? [];
  const slug = context?.room.slug;
  const otherRooms = (context?.layouts ?? []).filter((layout) => layout.configurationId !== data.config.id);
  const roomLink = (configurationId: string): string => `/hallkeeper/${configurationId}?eventId=${encodeURIComponent(context?.graph?.event.id ?? "")}`;
  // The plans and the pictures kept here are of this one venue's rooms: another
  // venue's "grand-hall" is another room.
  const roomsPictured = context?.venue.slug === HALLKEEPER_PLAN_VENUE_SLUG;
  const roomReference = roomsPictured ? getHallkeeperRoomPlan(slug) : null;
  // The Diary booking is the only authority on when an event starts; the sheet
  // carries that reading in `data.timing` (hallkeeper-sheet-v2-data.ts). The
  // event ROW's own startsAt is planning metadata that drifts from the booking
  // — on the seeded Mackenzie-Ross wedding the row says 13:00 while the
  // booking says 09:00 — so preferring it here made this card disagree with
  // the PDF printed from the same sheet. Gate line 20 requires them to agree.
  const plannedAt = data.timing?.eventStart ?? context?.graph?.event.startsAt ?? null;
  // The printed sheet's rule (sheetTimes): setup from timing.setupBy (when the
  // window opens), ready by the planner's final time or else guests in.
  const times = sheetTimes(data);
  const readyAfterGuests = (times.readyBeforeGuestsMinutes ?? 0) < 0;
  /** Whoever owns the layout and is not told the event's hours: the card says whom to ask, and names no gap in what the venue knows. */
  const asksTheVenue = data.timing === null && plannedAt === null && context?.notGoingAhead !== true && data.hoursWithVenue === true;
  // As every paper of this day writes it: with its year when that is not this year.
  const plannedDate = plannedAt !== null ? paperDay(plannedAt, data.venue.timezone, nowMs) : asksTheVenue ? null : "Date not supplied";
  // How many the room is set for is the event's, read with this sheet; the drawing was approved with its own.
  const guests = sheetGuests(data);
  const drawnForAnother = drawnForAnotherWords(guests);
  const time = (value: string | null): string => value === null ? "Not provided" : new Date(value).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: data.venue.timezone });
  // A setup or ready-by time on another day than guests come in leads with its weekday ("Fri 16:00"), as the PDF prints it.
  const clock = (value: string): string => sheetClock(value, times.guestsIn, data.venue.timezone);
  // The venue's clock is named only for a reader whose device keeps another.
  const zone = useMemo(() => zoneNote(data.venue.timezone, deviceZone()), [data.venue.timezone]);
  const eventDay = plannedAt === null ? null : venueDay(Date.parse(plannedAt), data.venue.timezone);
  /** A line's furniture on the plan, or nothing: a chair's note is looked for instead of a line, never beside one. */
  const highlight = (key: string | null): void => { setNoteSought(null); onHighlight(key); };
  const locate = (key: string): void => {
    const selected = data.phases.find((entry) => entry.zones.some((zone) => zone.rows.some((row) => row.key === key)));
    if (selected === undefined) return;
    const index = selected.zones.flatMap((zone) => zone.rows).findIndex((row) => row.key === key);
    locatedFrom.current = null;
    setStage("setup"); setCategory(selected.phase); setRemaining(false); setSearch(""); setPage(Math.floor(index / 5)); setReference(false); highlight(key); setPhoneView("work");
  };
  /** A row's Locate: the row is already in view, so its filters stay; the
   *  plan comes forward on a phone. */
  const showOnPlan = (key: string, pressed: HTMLElement): void => { locatedFrom.current = pressed; setReference(false); highlight(key); setPhoneView("plan"); };
  /** A chair's note on the plan: its chairs stand out there, and its words stand under it. */
  const showNote = (note: string): void => { onHighlight(null); setNoteSought(note); setReference(false); setPhoneView("plan"); };
  const workLabel = stage === "setup" || (stage === "checks" && phase?.phase === "final") ? "Checklist" : STAGES.find((item) => item.id === stage)?.name ?? "Checklist";

  return <div className="hkf-app">
    <header className="hkf-topbar">
      <Link className="hkf-brand" to="/hallkeeper/today"><span aria-hidden="true">▥</span><span>{data.venue.name}<small>HALLKEEPER</small></span></Link>
      <nav aria-label="Hallkeeper navigation"><Link to="/hallkeeper/today">Today’s rooms</Link><Link to="/hallkeeper/rooms">Room plans</Link></nav>
      <div className="hkf-tools"><button type="button" onClick={onPrint}><Printer size={16} /> Print</button><button type="button" onClick={onDownload} disabled={downloadBusy} aria-busy={downloadBusy}>{downloadBusy ? <><ActivityIndicator size={20} />Preparing PDF…</> : "Download PDF"}</button></div>
    </header>
    <div className="hkf-shell">
      <aside className="hkf-room-rail" aria-label="Rooms linked to this event">
        <span className="hkf-overline">Your room</span>
        <div className="hkf-room-current">{roomsPictured && slug !== undefined && <SiteImage {...roomPosterSources(slug)} sizes="160px" alt="" />}<strong>{data.space.name}</strong><span>Selected layout</span></div>
        {otherRooms.map((layout) => <Link className="hkf-room-link" key={layout.configurationId} to={roomLink(layout.configurationId)}>{roomsPictured && <SiteImage {...roomPosterSources(layout.spaceSlug)} sizes="48px" alt="" />}<span>{layout.spaceName}<small>{layout.name}</small></span></Link>)}
        <Link className="hkf-library-link" to="/hallkeeper/rooms"><MapPin size={16} /> Room references <ArrowRight size={14} /></Link>
        <div className="hkf-rail-bottom"><span className="hkf-overline">Layout record</span><p>{data.space.widthM} × {data.space.lengthM} m</p><p>{piecesToSet}</p><span className="hkf-muted">{data.config.layoutStyle.replace(/[-_]/g, " ")}</span></div>
      </aside>
      <div className="hkf-main">
        <header className="hkf-heading"><div><span className="hkf-overline">Hallkeeper sheet</span><h1 ref={heading} tabIndex={-1}>{data.space.name}</h1><p className="hkf-event-name" title={data.config.name}>{data.config.name}</p>{otherRooms.length > 0 && <details className="hkf-room-switch"><summary>{otherRooms.length === 1 ? "1 other room" : `${String(otherRooms.length)} other rooms`} in this event</summary><ul>{otherRooms.map((layout) => <li key={layout.configurationId}><Link to={roomLink(layout.configurationId)}>{layout.spaceName}<small>{layout.name}</small></Link></li>)}</ul></details>}<div className="hkf-facts">{data.approval !== null && !outOfForce && <ApprovalStamp approval={data.approval} timeZone={data.venue.timezone} />}<span><Users size={15} /> {guestsInOneLine(guests)}</span><span>{piecesToSet}</span><button type="button" onClick={() => { setShowDetails(true); }}>Brief & contacts</button></div>{drawnForAnother !== null && <p className="hkf-drawn-for">{drawnForAnother}</p>}</div>
          {/* When setup starts, when the room must be ready and when guests
              come in (roadmap N4; Blake, 18 Nov 2026): the window the whole
              setup works to, as the printed sheet gives it. */}
          <div className="hkf-time-card">
            {data.timing === null
              ? asksTheVenue
                ? <><span>Event hours</span><strong><span className="hkf-time-unset">{HOURS_WITH_THE_VENUE}</span></strong></>
                : <><span>{plannedAt !== null ? "Planned start" : context?.notGoingAhead === true ? NO_LONGER_GOING_AHEAD : "Not in the Diary yet"}</span><strong>{time(plannedAt)}</strong></>
              : <dl className="hkf-times">
                <div><dt>Setup from</dt><dd className={times.noTimeToSet ? "hkf-time-late" : undefined}>{times.setupFrom === null ? <span className="hkf-time-unset">Not set</span> : clock(times.setupFrom)}</dd></div>
                <div><dt>Ready by</dt><dd className={readyAfterGuests ? "hkf-time-late" : undefined}>{times.readyBy === null ? "Not provided" : clock(times.readyBy)}</dd></div>
                <div><dt>Guests in</dt><dd>{time(plannedAt)}</dd></div>
              </dl>}
            {(plannedDate !== null || (zone !== null && times.readyBy !== null)) && <small>{[plannedDate, zone].filter((part) => part !== null).join(" · ")}</small>}
            {data.timing !== null && times.setupFrom === null && <small className="hkf-time-note">No changeover time is recorded for this room.</small>}
            {data.timing !== null && times.noTimeToSet && <small className="hkf-time-note hkf-time-late">{`${NO_TIME_TO_SET}.`}</small>}
            {data.timing !== null && readyAfterGuests && <small className="hkf-time-note hkf-time-late">{`The planner’s ready time is ${readyByWords(times) ?? ""}.`}</small>}
            {data.timing === null && times.readyBy !== null && (data.hoursWithVenue === true
              ? <small className="hkf-time-note">{`Ready by ${clock(times.readyBy)}`}</small>
              : <small className="hkf-time-note hkf-time-late">{`Ready by ${clock(times.readyBy)} · ${PLANNER_TIME_NO_BOOKING}`}</small>)}
          </div>
        </header>
        {data.approval === null && !outOfForce && <ApprovalBand status={reviewStatus} />}
        <div className="hkf-provenance">{notices}<SheetChanges changes={changes} timeZone={data.venue.timezone} now={nowIso} onLooked={lineChange.looked} above={heading} />
          <SheetGangways data={data} />
          {mayChangeHere && !mayChange && <p className="hkf-no-change">To change a line, open this sheet from its event.</p>}</div>
        <KeepInView instructions={data.instructions} noCare={noCareNamed(data)} notesToo={readNotesToo(data)} timeZone={data.venue.timezone} eventDay={eventDay} nowMs={nowMs} context={result} />
        <nav className="hkf-stages" aria-label="Event workflow views">{STAGES.map((item, index) => <button key={item.id} type="button" className={`hkf-stage hkf-${item.id}`} aria-pressed={stage === item.id} onClick={() => { locatedFrom.current = null; setStage(item.id); setPhoneView("work"); if (item.id === "checks" && data.phases.some((entry) => entry.phase === "final")) { setCategory("final"); setPage(0); setSearch(""); } }}><span className="hkf-stage-index">{String(index + 1).padStart(2, "0")}</span><strong>{item.name}</strong><small>{item.caption}</small></button>)}</nav>
        <div className="hkf-phone-switch" role="group" aria-label="Show on this phone">
          <button type="button" aria-pressed={phoneView === "work"} onClick={() => { setPhoneView("work"); }}>{workLabel}</button>
          <button type="button" aria-pressed={phoneView === "plan"} onClick={() => { setPhoneView("plan"); }}>Plan</button>
        </div>
        <div className="hkf-work-area" data-phone-view={phoneView}>
          <section ref={planPart} className="hkf-plan" aria-label="Room plan">
            <div className="hkf-panel-heading"><div><span className="hkf-overline">{reference ? "Room reference" : "Saved event layout"}</span><h2>{data.space.name}</h2></div><div className="hkf-segment" aria-label="Plan view"><button type="button" aria-pressed={!reference} onClick={() => { setReference(false); }}>Event layout</button><button type="button" aria-pressed={reference} onClick={() => { setReference(true); }}>Room plan</button></div></div>
            {reference ? (roomReference !== null ? <RoomPlanReference room={roomReference} compact /> : <div className="hkf-reference-preview"><MapPin size={30} /><h3>{result.status === "loading" ? "Room reference" : result.status === "error" ? "Room reference unavailable" : "No room reference linked"}</h3><p>{result.status === "loading" ? "Verifying the selected room." : result.status === "error" ? "The room could not be checked. Retry context in Keep in view above to see its drawing." : "No supplied architectural drawing is linked to this verified room."}</p><Link className="hkf-primary" to="/hallkeeper/rooms">Open room library <ArrowRight size={16} /></Link></div>) : <div className="hkf-drawing"><InteractiveFloorPlan floorPlan={data.floorPlan} gangways={data.gangwayReview} room={data.space} phases={data.phases} highlightedRowKey={highlightedRowKey} onMarkerClick={locate} chairNotes={onPlan} shownNote={shownNote?.note ?? null} onNoteClick={showNote} /></div>}
            <div className="hkf-plan-footer"><span ref={planWords} tabIndex={-1} className={!reference && shownNote !== null ? "hkf-chair-note" : undefined}>{reference ? ""
              : shownNote !== null ? <><span className="hkf-note-number">{shownNote.number}</span> {planNoteSays(shownNote.note, shownNote.since)}</>
              : highlightedRowKey === null ? "Select furniture to find its setup check" : "Selected furniture is highlighted"}</span>{(highlightedRowKey !== null || shownNote !== null) && <button type="button" onClick={() => { highlight(null); planWords.current?.focus({ preventScroll: true }); }}>Clear selection</button>}<button type="button" onClick={() => { setShowDetails(true); }}><ClipboardList size={15} /> Brief</button></div>
          </section>
          <section ref={workPart} {...secondTap.around} className={`hkf-work-panel hkf-work-${stage}`} aria-label={`${STAGES.find((item) => item.id === stage)?.name ?? "Setup"} workspace`}>
            {stage === "setup" || (stage === "checks" && phase?.phase === "final") ? <>
              <div className="hkf-panel-heading"><div><span className="hkf-overline">{stage === "checks" ? "Final room checks" : "Room setup"}</span><h2>{stage === "checks" ? "Ready for the room review" : "One thing at a time"}</h2></div><span className="hkf-progress-number">{disabled ? "—" : done}<small> / {allRows.length}</small></span></div>
              <div className="hkf-progress" aria-label="Setup checklist progress"><div style={{ width: `${String(disabled || allRows.length === 0 ? 0 : done / allRows.length * 100)}%` }} /></div>
              <ChairNotes notes={{ entries: notesOnly, open: notesOpen, onOpen: setNotesOpen }} names={{ entries: namesFound ?? namesOnly, open: namesOpen, onOpen: setNamesOpen, ...(namesFound === null ? {} : { foundOf: namesOnly.length }) }}
                shownNote={shownNote?.note ?? null} onShow={(note, pressed) => { locatedFrom.current = pressed; showNote(note); }} />
              <div className="hkf-category"><label>Setup category<select value={phase?.phase ?? category} onChange={(event) => { const selected = data.phases.find((entry) => entry.phase === event.target.value); if (selected !== undefined) setCategory(selected.phase); setStage("setup"); setPage(0); }}>{data.phases.map((entry) => <option key={entry.phase} value={entry.phase}>{PHASE_METADATA[entry.phase].label}</option>)}</select></label><label className="hkf-remaining"><input type="checkbox" checked={remaining} onChange={(event) => { setRemaining(event.target.checked); setPage(0); }} /> Remaining</label></div>
              <input className="hkf-search" type="search" aria-label="Find a setup item" placeholder="Find an item or zone…" value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
              {mayChange && <p className="hkf-spoken" role="status">{news?.kind === "done" ? news.words : ""}</p>}
              {!visibleRows.some((row) => row.key === news?.rowKey) && newsInSight}
              {waitingElsewhere.map(({ id, rowKey, work, here }) => { const line = linesOf(data).find((entry) => entry.key === rowKey); return <div key={id} className="hkf-line-news" role="status">
                <p>{mayChange && here && line !== undefined ? waitingElsewhereWords(work) : strandedWords(work, line === undefined ? "no such line" : "not from here")}</p>
                {mayChange && here && line !== undefined
                  ? <button type="button" className="hkf-change__quiet" onClick={() => { locate(rowKey); lines.open(line); }}>Go to the line</button>
                  : work.state.kind !== "going" && <button type="button" className="hkf-change__quiet" onClick={() => { lines.letGo(id); }}>Let it go</button>}
              </div>; })}
              <div className="hkf-task-list">{visibleRows.map((row, index) => { const changed = changedWords(row); const { notes, labels } = words.get(row.key) ?? { notes: row.notes, labels: [] }; const work = lines.openKey === row.key ? lines.workOf(row.key) : undefined; const waits = work === undefined && mayChange ? lines.waiting.find((entry) => entry.here && entry.rowKey === row.key)?.work : undefined; return <div key={row.key} className={`hkf-task ${highlightedRowKey === row.key ? "hkf-highlighted" : ""}`}>
                <button type="button" role={checksReading ? undefined : "checkbox"} aria-checked={checksReading ? undefined : checks[row.key] === true} aria-disabled={disabled} aria-readonly={checksReading ? undefined : checksReadOnly || undefined} disabled={disabled} data-row-key={row.key} className={`hkf-check-task${checksReading ? " hkf-check-unread" : ""}`} onClick={() => { if (!checksReadOnly) onToggle(row.key); }}><span className="hkf-checkbox">{checks[row.key] === true && <Check size={15} />}</span><span><strong>{row.name}</strong><small>{row.zone}{labels.length > 0 ? ` · ${formatTableLabels(labels)}` : ""}{row.afterDepth > 0 ? " · after preceding items" : ""}</small>{dressingOf(row) !== "" && <small className="hkf-dressing">{dressingOf(row)}</small>}{notes.length > 0 && <small>{notes}</small>}{changed !== "" && <small className="hkf-line-changed">{changed}</small>}{rowNotes?.has(row.key) === true && <small className="hkf-kept-note">{rowNotes.get(row.key)}</small>}</span><b className={approved(row) === row.qty ? undefined : "hkf-qty-changed"}>×{row.qty}</b></button>
                {(row.positions.length) > 0 && <button className="hkf-locate" type="button" aria-label={`Locate ${row.name} on floor plan`} onClick={(event) => { showOnPlan(row.key, event.currentTarget); }}><MapPin size={16} /></button>}
                {mayChange && <button type="button" className="hkf-change-line" data-change-row={row.key} aria-label={`Change ${row.name}, ${row.zone}`} aria-expanded={work !== undefined} aria-describedby={waits === undefined ? undefined : `${waitsId}-${String(index)}`} onClick={() => { if (work === undefined) lines.open(row); else if (work.state.kind !== "going") lines.leave(row.key); }}>Change</button>}
                {news?.rowKey === row.key && newsInSight}
                {waits !== undefined && <p id={`${waitsId}-${String(index)}`} className="hkf-line-waits" role={waits.state.kind === "writing" ? undefined : "status"}>{waitingWords(waits)}</p>}
                {work !== undefined && changes !== undefined && <ChangeLine line={row} changes={changes} work={work}
                  checked={checks[row.key] !== true ? null : checkedWords(row.key)}
                  onDraft={(draft) => { lines.draft(row.key, draft); }} onPress={() => { lines.press(row); }} onCancel={() => { lines.cancel(row.key); }} onLeave={() => { lines.leave(row.key); }} onReadAgain={lineChange.readAgain} reading={lineChange.reading} />}
              </div>; })}{visibleRows.length === 0 && <div className="hkf-empty"><Check size={24} /><h3>{rows.length === 0 && remaining ? "Nothing remaining in this view" : "No setup items in this view"}</h3><p>{allRows.length === 0 ? "The planner has not placed any items in this layout." : "Choose another category or adjust the filter."}</p></div>}</div>
              <div className="hkf-pagination"><span>{rows.length === 0 ? "0 items" : `${String(currentPage * 5 + 1)}–${String(Math.min((currentPage + 1) * 5, rows.length))} of ${String(rows.length)} checks`}</span><button type="button" aria-label="Previous setup items" disabled={currentPage === 0} onClick={() => { setPage(currentPage - 1); }}><ArrowLeft size={16} /></button><button type="button" aria-label="Next setup items" disabled={(currentPage + 1) * 5 >= rows.length} onClick={() => { setPage(currentPage + 1); }}><ArrowRight size={16} /></button></div>
              <p className="hkf-footnote">{checksReading ? <ActivityStatus>Reading the shared checks…</ActivityStatus> : disabled ? "Shared checks unavailable. Reload checks before making changes." : checksReadOnly ? "The venue's team ticks these as they set the room." : done === allRows.length && allRows.length > 0 ? "Every setup row is checked. Room release remains a separate decision." : "Checks record setup work. Approval and room release remain separate."}</p>
            </> : <><div className="hkf-panel-heading"><div><span className="hkf-overline">{STAGES.find((item) => item.id === stage)?.caption}</span><h2>{STAGES.find((item) => item.id === stage)?.name}</h2></div></div><div className="hkf-stage-content">
              {stage === "prepare" && <>{details}<TaskList context={context} availability={result.status} kinds={["supplier"]} /></>}
              {stage === "checks" && <><p className="hkf-summary"><strong>{disabled ? "—" : done} / {allRows.length}</strong> setup rows checked</p><p>Review the room’s checks before inviting guests in.</p><TaskList context={context} availability={result.status} kinds={["review_gate"]} /></>}
              {stage === "hosting" && <>{result.status === "loading" || result.status === "error" ? <p>Running order {result.status === "loading" ? "is being loaded." : "is unavailable. Retry context in Keep in view above."}</p> : <>{roomPhases.length === 0 ? <p>No room running order is linked to this sheet.</p> : <><p className="hkf-overline">Planned running order{zone === null ? "" : ` · ${zone}`}</p>{roomPhases.map((entry) => <div className="hkf-schedule-row" key={entry.id}><time>{entry.startsAt === null ? "Time unset" : time(entry.startsAt)}</time><strong>{entry.name}</strong><small>{entry.durationMinutes} min</small></div>)}</>}<p className="hkf-footnote">Planned times do not confirm that an activity has started.</p></>}</>}
              {stage === "reset" && <TaskList context={context} availability={result.status} kinds={["breakdown", "room_flip"]} above={sinceApproved.lines === 0 ? undefined : madeFromPlanWords(sinceApproved, "the checklist in Setup")} />}
              {stage === "handback" && <><p className="hkf-summary"><strong>{disabled ? "—" : allRows.length - done}</strong> setup rows unchecked</p>{result.status === "loading" || result.status === "error" ? <p>Handoff context {result.status === "loading" ? "is being loaded." : "is unavailable. Retry context in Keep in view above."}</p> : board?.handoffPack === null || board?.handoffPack === undefined ? <p>No verified handoff pack is linked to this sheet.</p> : <><p>Handoff v{board.handoffPack.pack.version} · {board.handoffPack.opsTasks.filter((task) => task.status !== "done" && task.status !== "waived").length} operations tasks still open</p><p>{board.changesSinceLastHandoff.summary}</p><Link className="hkf-primary" to={`/ops/handoff/${board.handoffPack.pack.id}`}>Review handoff <ArrowRight size={16} /></Link></>}</>}
              {context?.graph !== null && context?.graph !== undefined && <Link className="hkf-primary" to={`/ops/events/${context.graph.event.id}`}>Open event operations <ArrowRight size={16} /></Link>}
            </div></>}
          </section>
        </div>
        <footer className="hkf-footer"><span>{checksReading ? "Checks not read yet" : disabled ? "Checks unavailable" : `${String(done)} of ${String(allRows.length)} setup rows checked`}</span><span>Full checklist included in Print & PDF</span><Link to="/hallkeeper/today">Today’s rooms ↗</Link></footer>
      </div>
    </div>
    {showDetails && <div className="hkf-detail-backdrop" onClick={() => { setShowDetails(false); }}><section ref={briefRef} className="hkf-detail-panel" role="dialog" aria-modal="true" aria-labelledby="hkf-brief-title" onClick={(event) => { event.stopPropagation(); }} onKeyDown={(event) => { if (event.key === "Escape") setShowDetails(false); }}><div className="hkf-panel-heading"><div><span className="hkf-overline">{data.space.name}</span><h2 id="hkf-brief-title">Brief & contacts</h2></div><button type="button" aria-label="Close brief" onClick={() => { setShowDetails(false); }}><X size={20} /></button></div><div className="hkf-detail-body">{details}{data.approval !== null && <p>Sheet v{data.approval.version} approved by {data.approval.approverName} on {new Date(data.approval.approvedAt).toLocaleString("en-GB", { timeZone: data.venue.timezone })}.</p>}<p className="hkf-footnote">Generated {new Date(data.generatedAt).toLocaleString("en-GB", { timeZone: data.venue.timezone })}{zone === null ? "" : ` · ${zone}`}</p></div></section></div>}
  </div>;
}

function TaskList({ context, availability, kinds, above }: { readonly context: HallkeeperVerifiedContext | null; readonly availability: HallkeeperContextResult["status"]; readonly kinds: readonly OpsTask["kind"][];
  /** Said of the tasks where there are any. */
  readonly above?: string | undefined }): React.ReactElement {
  if (availability === "loading") return <p>Operations context is being loaded.</p>;
  if (availability === "error" || context?.opsError !== null && context?.opsError !== undefined) return <p>Operations context is unavailable. Retry context in Keep in view above to check the supplied tasks.</p>;
  const tasks = context?.board?.handoffPack?.opsTasks.filter((task) => kinds.includes(task.kind)) ?? [];
  return tasks.length === 0 ? <p className="hkf-empty-copy">No {kinds.includes("review_gate") ? "review checks" : kinds.includes("supplier") ? "supplier tasks" : "reset tasks"} supplied in a verified handoff pack.</p> : <div className="hkf-ops-tasks">{above !== undefined && <p className="hkf-made-from-plan">{above}</p>}{tasks.map((task) => <article key={task.id}><span className={`hkf-task-status hkf-status-${task.status}`}>{task.status.replace(/_/g, " ")}</span><h3>{task.title}</h3>{task.dueLabel !== null && <small>{task.dueLabel}</small>}<p>{task.detail}</p></article>)}</div>;
}
