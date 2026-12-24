import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  addRotaDays,
  rotaClock,
  rotaLocalDate,
  rotaMondayOf,
  rotaWeekDates,
  type CalendarResponse,
  type RotaShift,
  type RotaWeek,
  type StaffRecord,
} from "@omnitwin/types";
import { getCalendar } from "../../../api/diary.js";
import { getRotaWeek, publishRotaWeek } from "../../../api/rota.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { useMediaQuery } from "../../../hooks/use-media-query.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { hasUnsavedWords, keepWords, unsavedRecords, useUnsavedRecords } from "../desk-words.js";
import { tellDeskOnScreen, useLeftSave } from "../left-save.js";
import { unsavedChanges } from "../record-changes.js";
import { PublishControl } from "./PublishControl.js";
import { RotaDayList, RotaWeekTable } from "./RotaWeekTable.js";
import { ShiftEditor, type PanelMessage } from "./ShiftEditor.js";
import { StaffDrawer } from "./StaffDrawer.js";
import { carriedDrafts, functionsByDay, prefillShift, rotaWeekTitle, shiftDate, weekSummary, type PublishPlan, type ShiftDraft } from "./rota-format.js";
import { publishedWords, publishFailure, publishTry, settlePublish, type PublishTry } from "./rota-publish.js";
import {
  awayWords, draftOfRecord, newShiftRecord, newShiftTitle, settleShift, shiftTitle, type RotaEnd, type ShiftWords, type StaffEnd,
} from "./rota-unsaved.js";
import "./Rota.css";

// ---------------------------------------------------------------------------
// The Rota (T-637 slice B). It reads like the Diary: a week, people down the
// side and days across, the week's Confirmed functions along the top. The
// venue's administrators plan it in draft and publish it, which tells the
// people on it; the venue floor reads the published week; anyone else on it
// sees their own shifts. Detail opens beside the week, never in its place.
// ---------------------------------------------------------------------------

type Load =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly key: string; readonly week: RotaWeek; readonly refreshing: boolean; readonly failedAt: number | null };

type CalendarLoad =
  | { readonly status: "idle" }
  | { readonly status: "ready"; readonly range: string; readonly calendar: CalendarResponse }
  | { readonly status: "error"; readonly range: string };

/** A shift's panel belongs to the week it was opened in; the staff drawer to none. */
type Panel =
  | { readonly kind: "new"; readonly draft: ShiftDraft; readonly record: string; readonly week: string }
  | { readonly kind: "shift"; readonly record: string; readonly fallback: RotaShift; readonly week: string }
  | { readonly kind: "staff"; readonly personId: string | null; readonly key: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** Puts a saved row in place of its older copy, or adds it. */
function upsert<T extends { readonly id: string }>(rows: readonly T[], row: T): T[] {
  return rows.some((candidate) => candidate.id === row.id)
    ? rows.map((candidate) => candidate.id === row.id ? row : candidate)
    : [...rows, row];
}

export function RotaView(): ReactElement {
  const venueId = useAuthStore((state) => state.user?.venueId ?? null);
  const userId = useAuthStore((state) => state.user?.id ?? "");
  const addToast = useToastStore((state) => state.addToast);
  const [searchParams, setSearchParams] = useSearchParams();
  const weekParam = searchParams.get("week");
  const requestedWeek = weekParam !== null && DATE.test(weekParam) ? rotaMondayOf(weekParam) : null;
  const [reloads, setReloads] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [calendarLoad, setCalendarLoad] = useState<CalendarLoad>({ status: "idle" });
  const [heldPanel, setPanel] = useState<Panel | null>(null);
  const [panelMessage, setPanelMessage] = useState<PanelMessage | null>(null);
  // Counts what the open panel's own actions have said: each mounts it afresh,
  // so focus starts at the words. A week read again does not.
  const [turn, setTurn] = useState(0);
  const [pageMessage, setPageMessage] = useState<PanelMessage | null>(null);
  const [chosenDay, setChosenDay] = useState<string | null>(null);
  const phone = useMediaQuery("(max-width: 760px)");
  const turnTaking = useMediaQuery("(max-width: 1179px)");
  const returnFocus = useRef<HTMLElement | null>(null);
  const closing = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const unsavedShifts = useUnsavedRecords("shift");
  const unsavedStaff = useUnsavedRecords("staff");
  const unsavedLeave = useUnsavedRecords("leave");
  const loadKey = `${venueId ?? ""}|${requestedWeek ?? "this week"}`;

  // Another week starts from nothing; the same week, read again after a
  // change, stays on screen while it refreshes.
  useEffect(() => {
    if (venueId === null) return;
    const controller = new AbortController();
    setLoad((previous) => previous.status === "ready" && previous.key === loadKey ? { ...previous, refreshing: true } : { status: "loading" });
    getRotaWeek(venueId, requestedWeek, controller.signal)
      .then((week) => {
        if (controller.signal.aborted) return;
        setLoad({ status: "ready", key: loadKey, week, refreshing: false, failedAt: null });
        weekReadRef.current(week);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLoad((previous) => previous.status === "ready" && previous.key === loadKey
          ? { ...previous, refreshing: false, failedAt: Date.now() } : { status: "error" });
      });
    return () => { controller.abort(); };
  }, [venueId, requestedWeek, loadKey, reloads]);

  const week = load.status === "ready" ? load.week : null;
  const range = week === null ? "" : `${week.from}|${week.to}`;
  const readsDiary = week !== null && week.access !== "own";

  useEffect(() => {
    if (venueId === null || week === null || !readsDiary) return;
    const controller = new AbortController();
    getCalendar(venueId, week.from, week.to, controller.signal)
      .then((calendar) => { if (!controller.signal.aborted) setCalendarLoad({ status: "ready", range, calendar }); })
      .catch(() => { if (!controller.signal.aborted) setCalendarLoad({ status: "error", range }); });
    return () => { controller.abort(); };
    // The calendar follows the week's range, and re-reads with the rota.
  }, [venueId, range, readsDiary, reloads]);

  const functions = useMemo(
    () => week !== null && calendarLoad.status === "ready" && calendarLoad.range === range ? functionsByDay(calendarLoad.calendar, week.timeZone) : null,
    [week, calendarLoad, range],
  );

  // A shift's panel is shown only with the week it was opened in; opened from
  // the line of what is not saved, it waits for that week to be read.
  const panel = heldPanel === null || heldPanel.kind === "staff" || heldPanel.week === week?.weekStart ? heldPanel : null;

  // Once the week is back in view: while a panel had the page to itself, the
  // week was hidden, and nothing in it could take focus.
  useLayoutEffect(() => {
    if (panel !== null || !closing.current) return;
    closing.current = false;
    const target = returnFocus.current;
    returnFocus.current = null;
    if (target?.isConnected === true) target.focus();
    else titleRef.current?.focus();
  }, [panel]);

  const refresh = (): void => { setReloads((count) => count + 1); };

  // A save shows at once, in the week it falls in; the week is then read again
  // for everything it touched.
  const savedShift = (shift: RotaShift): void => {
    setLoad((previous) => {
      if (previous.status !== "ready") return previous;
      const { from, to, shifts } = previous.week;
      const falls = Date.parse(shift.startsAt) < Date.parse(to) && Date.parse(shift.endsAt) > Date.parse(from);
      return { ...previous, week: { ...previous.week, shifts: falls ? upsert(shifts, shift) : shifts.filter((one) => one.id !== shift.id) } };
    });
  };

  const savedRecord = (record: StaffRecord): void => {
    setLoad((previous) => previous.status === "ready" ? { ...previous, week: { ...previous.week, records: upsert(previous.week.records, record) } } : previous);
  };

  // Another desk may be opened while a save is on its way, and this rota is then
  // gone. What became of it is said by name in a notice of the person's own, and
  // told to the rota they may have come back to since.
  const here = useRef(true);
  useLayoutEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  const sayAway = (name: string, message: PanelMessage, kept: boolean, end: RotaEnd, stay = message.tone === "alert"): void => {
    addToast(awayWords(name, message, kept), message.tone === "alert" ? "error" : "success", { person: userId, stay });
    tellDeskOnScreen("rota", { person: userId, venueId }, end);
  };

  const shiftPanel = (shift: RotaShift, weekStart: string): Panel => ({ kind: "shift", record: shift.id, fallback: shift, week: weekStart });

  // What became of a shift is said in its own panel, or, when the person has
  // gone on to something else, above the week with the shift's name. It never
  // takes the panel they have open now. The panel of a new shift that was added
  // goes on to it, also while another week is on screen: it is never a blank one
  // to add it again.
  const openRecord = useRef<string | null>(null);
  openRecord.current = panel === null || panel.kind === "staff" ? null : panel.record;
  const sayInPanel = (record: string, message: PanelMessage, saved: RotaShift | null, weekStart?: string): boolean => {
    if (saved !== null) setPanel((held) => held !== null && held.kind !== "staff" && held.record === record ? shiftPanel(saved, weekStart ?? held.week) : held);
    if (openRecord.current !== record) return false;
    setPanelMessage(message);
    setTurn((count) => count + 1);
    return true;
  };
  const say = (record: string, title: string, message: PanelMessage, saved: RotaShift | null = null, weekStart?: string): void => {
    if (!here.current) sayAway(title, message, hasUnsavedWords(userId, "shift", record), { form: "shift", record, message, saved });
    else if (!sayInPanel(record, message, saved, weekStart)) setPageMessage({ tone: message.tone, text: `${title}: ${message.text}` });
  };
  const sayOfStaff = (name: string, { at, form, message, saved }: StaffEnd, said: boolean): void => {
    if (!here.current) sayAway(name, message, hasUnsavedWords(userId, form, at), { form: "staff", saved });
    else if (!said) setPageMessage({ tone: message.tone, text: `${name}: ${message.text}` });
  };
  // Weeks being published, by their Mondays, and the presses whose answers were
  // lost, until their week has been read again.
  const [publishing, setPublishing] = useState<readonly string[]>([]);
  const unheardPublish = useRef(new Map<string, PublishTry>());
  const weekOnScreen = useRef<string | null>(null);
  weekOnScreen.current = requestedWeek ?? week?.weekStart ?? null;

  const publish = async (weekStart: string, plan: PublishPlan): Promise<void> => {
    if (venueId === null || publishing.includes(weekStart)) return;
    const tried = publishTry(weekStart, plan);
    setPageMessage(null);
    setPublishing((weeks) => [...weeks, weekStart]);
    let message: PanelMessage;
    let toTell = false;
    try {
      const result = await publishRotaWeek(venueId, weekStart, plan.publishable);
      unheardPublish.current.delete(weekStart);
      message = { tone: "settled", text: publishedWords(result) };
      toTell = result.notTold > 0;
    } catch (error) {
      const { words, outcome } = publishFailure(error, unheardPublish.current.has(weekStart));
      if (outcome === "refused") unheardPublish.current.delete(weekStart);
      else if (!unheardPublish.current.has(weekStart)) unheardPublish.current.set(weekStart, tried);
      message = { tone: "alert", text: words };
    }
    setPublishing((weeks) => weeks.filter((one) => one !== weekStart));
    const title = rotaWeekTitle(weekStart);
    if (!here.current) {
      // People who have to be told by hand are not left to a notice that goes by itself.
      sayAway(title, message, false, { form: "publish", unheard: unheardPublish.current.get(weekStart) ?? null }, message.tone === "alert" || toTell);
      return;
    }
    setPageMessage(weekOnScreen.current === weekStart ? message : { tone: message.tone, text: `${title}: ${message.text}` });
    refresh();
  };

  // Told of a save that an earlier rota sent, this one shows what came of it and reads its week again.
  useLeftSave("rota", venueId, (end) => {
    if (end.form === "publish") {
      if (end.unheard !== null) unheardPublish.current.set(end.unheard.weekStart, end.unheard);
    } else if (end.form === "staff") {
      if (end.saved !== null) savedRecord(end.saved);
    } else {
      if (end.saved !== null) savedShift(end.saved);
      sayInPanel(end.record, end.message, end.saved);
    }
    refresh();
    return false;
  });

  // A week read again answers for a save nobody answered, and lets go of
  // words that are on record now, whoever put them there.
  const weekRead = (read: RotaWeek): void => {
    for (const { record, words } of unsavedRecords(userId, "shift")) {
      const settled = settleShift(record, words, read);
      if (settled === null) continue;
      const { added, words: left, said: outcome } = settled;
      if (added !== null) keepWords(userId, "shift", record, null);
      keepWords(userId, "shift", added?.id ?? record, left);
      if (outcome !== null) say(record, words.title, outcome, added, read.weekStart);
    }
    for (const { record, words } of unsavedRecords(userId, "staff")) {
      const person = read.records.find((one) => one.id === record);
      if (person !== undefined && !words.sending && unsavedChanges(draftOfRecord(person), words.changes).length === 0) keepWords(userId, "staff", record, null);
    }
    const tried = unheardPublish.current.get(read.weekStart);
    if (tried !== undefined && !publishing.includes(read.weekStart)) {
      unheardPublish.current.delete(read.weekStart);
      const outcome = settlePublish(tried, read);
      // Beside what the same read has just said of a shift, never in its place.
      setPageMessage((now) => now === null || now === pageMessage ? outcome
        : { tone: now.tone === "alert" ? now.tone : outcome.tone, text: `${now.text} ${outcome.text}` });
    }
  };
  const weekReadRef = useRef(weekRead);
  weekReadRef.current = weekRead;

  const goToWeek = (weekStart: string | null): void => {
    setPageMessage(null);
    // A shift's panel closes with its week: what is typed in it is kept, and named above the week.
    setPanel((held) => held?.kind === "staff" ? held : null);
    setPanelMessage(null);
    const next = new URLSearchParams(searchParams);
    if (weekStart === null) next.delete("week");
    else next.set("week", weekStart);
    setSearchParams(next, { replace: true });
  };

  const closePanel = (): void => {
    closing.current = true;
    setPanel(null);
    setPanelMessage(null);
  };

  const openPanel = (next: Panel, trigger: HTMLElement | null): void => {
    returnFocus.current = trigger;
    setPanelMessage(null);
    setPanel(next);
    setTurn((count) => count + 1);
  };

  if (venueId === null) {
    return (
      <div className="rota" data-register="ivory">
        <div className="rota__sheet"><h1 className="rota__title">Rota</h1>
          <p className="rota__lede">Your account has no venue yet, so there is no rota to show. Ask an administrator to link one.</p></div>
      </div>
    );
  }

  if (load.status !== "ready") {
    return (
      <div className="rota" data-register="ivory">
        <div className="rota__sheet">
          <h1 className="rota__title">Rota</h1>
          {load.status === "error" ? (
            <div className="rota-state" role="alert">
              <p>The rota could not be loaded. Nothing has changed.</p>
              <button type="button" className="rota-button" onClick={refresh}>Try again</button>
            </div>
          ) : <ActivityStatus variant="panel" className="rota-state">Loading the rota…</ActivityStatus>}
        </div>
      </div>
    );
  }

  const shown = load.week;
  const manage = shown.access === "manage";
  const tz = shown.timeZone;
  const today = rotaLocalDate(Date.now(), tz);
  const dates = rotaWeekDates(shown.weekStart);
  const day = chosenDay !== null && dates.includes(chosenDay) ? chosenDay : dates.includes(today) ? today : shown.weekStart;
  const summary = weekSummary(shown);
  // Last week's overnight drafts that run into this week: shown on Monday,
  // left out of "In draft", and published from last week (T-695 review D7).
  const carried = carriedDrafts(shown).length;
  const thisWeek = rotaMondayOf(today) === shown.weekStart;
  const records = new Map(shown.records.map((record) => [record.id, record]));

  const found = panel?.kind === "shift" ? shown.shifts.find((shift) => shift.id === panel.record) : undefined;
  const panelShift = panel?.kind === "shift" ? found ?? panel.fallback : null;
  // One saved into another week is not gone: its own words say where it went.
  const gone = panelShift !== null && found === undefined && dates.includes(shiftDate(panelShift, tz));
  const selectedShiftId = panel?.kind === "shift" ? panel.record : null;

  const actions = {
    onOpenShift: (shift: RotaShift, trigger: HTMLElement): void => { openPanel(shiftPanel(shift, shown.weekStart), trigger); },
    onAdd: manage ? (personId: string | null, date: string, trigger: HTMLElement): void => {
      const record = personId === null ? null : records.get(personId) ?? null;
      const draft = prefillShift({ record, date, functions: functions?.get(date)?.confirmed ?? [], timeZone: tz });
      openPanel({ kind: "new", draft, record: newShiftRecord(personId, date), week: shown.weekStart }, trigger);
    } : null,
    onOpenPerson: manage ? (personId: string, trigger: HTMLElement): void => {
      openPanel({ kind: "staff", personId, key: `${personId}|${String(Date.now())}` }, trigger);
    } : null,
  };

  const lede = ((): ReactElement => {
    if (shown.access === "own") {
      if (shown.people.length === 0) return <>You are not on this venue&apos;s rota.</>;
      if (summary.shifts === 0) return <>You have no shifts this week.</>;
      return <>You have <strong>{summary.shifts} {summary.shifts === 1 ? "shift" : "shifts"}</strong> this week.</>;
    }
    if (summary.shifts === 0) return <>No shifts this week yet.{manage ? " Choose a day beside someone's name to add one." : ""}</>;
    return (
      <>
        <strong>{summary.shifts} {summary.shifts === 1 ? "shift" : "shifts"}</strong> for{" "}
        <strong>{summary.people} {summary.people === 1 ? "person" : "people"}</strong>.{" "}
        {summary.unfilled > 0
          ? <><strong data-tone="attention">{summary.unfilled}</strong> still {summary.unfilled === 1 ? "needs" : "need"} someone.</>
          : <span data-tone="settled">All shifts filled.</span>}
      </>
    );
  })();

  const openUnsaved = (record: string, words: ShiftWords, trigger: HTMLElement): void => {
    if (words.week !== shown.weekStart) goToWeek(words.week);
    openPanel(words.shift !== null ? shiftPanel(words.shift, words.week)
      : { kind: "new", draft: words.from ?? prefillShift({ record: null, date: words.week, functions: [], timeZone: tz }), record, week: words.week }, trigger);
  };
  // Not what is on its way: that is held in its own form, and its end is said.
  const notSaved: readonly { readonly key: string; readonly title: string; readonly open: (trigger: HTMLElement) => void }[] = !manage ? [] : [
    ...unsavedShifts.filter(({ record, words }) => record !== openRecord.current && !words.sending)
      .map(({ record, words }) => ({ key: `shift ${record}`, title: words.title, open: (trigger: HTMLElement) => { openUnsaved(record, words, trigger); } })),
    ...(panel?.kind === "staff" ? [] : [...unsavedStaff, ...unsavedLeave]).filter(({ words }) => !words.sending)
      .map(({ record, words }) => ({ key: `${words.title} ${record}`, title: words.title, open: (trigger: HTMLElement) => { openPanel({ kind: "staff", personId: record, key: `${record}|${String(Date.now())}` }, trigger); } })),
  ];

  /** One shift's panel, the same for a new shift and a saved one. */
  const editor = (record: string, shift: RotaShift | null, draft: ShiftDraft | null): ReactElement => {
    const title = shift !== null ? shiftTitle(shown, shift) : draft !== null ? newShiftTitle(shown, draft) : "New shift";
    return (
      <ShiftEditor key={`${record}:${String(turn)}`} venueId={venueId} week={shown} functions={functions} record={record}
        shift={shift} gone={gone} newDraft={draft} canManage={manage} message={panelMessage}
        onSaved={(saved, message) => {
          savedShift(saved);
          say(record, title, message, saved);
          refresh();
        }}
        onRemoved={(words) => {
          if (here.current && openRecord.current === record) { setPageMessage({ tone: "settled", text: words }); closePanel(); }
          else say(record, title, { tone: "settled", text: words });
          // Off the week at once: read again, it would still be there until the answer.
          if (shift !== null) setLoad((previous) => previous.status === "ready" ? { ...previous, week: { ...previous.week, shifts: previous.week.shifts.filter((one) => one.id !== shift.id) } } : previous);
          refresh();
        }}
        onFailed={(message) => {
          say(record, title, message);
          refresh();
        }}
        onClose={closePanel} />
    );
  };

  // Said above the week, or above the panel while it has the page to itself.
  const said = pageMessage !== null && (
    <p className="rota-notice" data-tone={pageMessage.tone} role={pageMessage.tone === "alert" ? "alert" : "status"}>{pageMessage.text}</p>
  );
  const notRead = load.failedAt !== null && (
    <div className="rota-notice" data-tone="alert" role="alert">
      <span>Could not refresh at {rotaClock(load.failedAt, tz)}. Showing the rota as last loaded.</span>
      <button type="button" className="rota-link" onClick={refresh}>Try again</button>
    </div>
  );
  const panelOpen = panel !== null;
  const hideWeek = panelOpen && turnTaking;

  return (
    <div className={`rota${panelOpen && !turnTaking ? " rota--with-panel" : ""}`} data-register="ivory">
      <div className="rota__sheet" hidden={hideWeek}>
        <header className="rota__head">
          <div className="rota__heading">
            <p className="rota__eyebrow">{rotaWeekTitle(shown.weekStart)}</p>
            <h1 className="rota__title" ref={titleRef} tabIndex={-1}>Rota</h1>
            <p className="rota__lede">{lede}</p>
            <div className="rota__bar">
              <nav className="rota__weeks" aria-label="Weeks">
                <button type="button" className="rota-button" aria-label="Earlier week"
                  onClick={() => { goToWeek(addRotaDays(shown.weekStart, -7)); }}>
                  <ChevronLeft aria-hidden="true" size={18} /> <span className="rota__weeks-word">Earlier</span>
                </button>
                <button type="button" className="rota-button" disabled={thisWeek} onClick={() => { goToWeek(null); }}>This week</button>
                <button type="button" className="rota-button" aria-label="Later week"
                  onClick={() => { goToWeek(addRotaDays(shown.weekStart, 7)); }}>
                  <span className="rota__weeks-word">Later</span> <ChevronRight aria-hidden="true" size={18} />
                </button>
              </nav>
              {load.refreshing && <ActivityStatus className="rota__refreshing">Loading the week…</ActivityStatus>}
              {manage && (
                <button type="button" className="rota-button rota__staff" aria-expanded={panel?.kind === "staff"}
                  onClick={(event) => { openPanel({ kind: "staff", personId: null, key: String(Date.now()) }, event.currentTarget); }}>
                  Staff
                </button>
              )}
            </div>
          </div>
          {manage && (
            <PublishControl week={shown} busy={publishing.includes(shown.weekStart)} onPublish={(plan) => publish(shown.weekStart, plan)}
              onEarlierWeek={() => { goToWeek(addRotaDays(shown.weekStart, -7)); }} />
          )}
        </header>

        {!hideWeek && said}
        {/* What was typed and not saved, wherever it was left. */}
        <div role="status">
          {notSaved.length > 0 && (
            <div className="rota-unsaved">
              <span>Not saved yet:</span>
              <ul>
                {notSaved.map((item) => (
                  <li key={item.key}><button type="button" className="rota-link" onClick={(event) => { item.open(event.currentTarget); }}>{item.title}</button></li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {!hideWeek && notRead}

        {shown.access !== "own" && (
          <dl className="rota__plane ws-plane" aria-label="This week in numbers">
            <div><dt>Shifts</dt><dd>{summary.shifts}</dd></div>
            <div data-tone={summary.unfilled > 0 ? "attention" : undefined}><dt>Unfilled</dt><dd>{summary.unfilled}</dd></div>
            {manage && <div data-tone={summary.withWarnings > 0 ? "attention" : undefined}><dt>With warnings</dt><dd>{summary.withWarnings}</dd></div>}
            {manage && <div><dt>In draft</dt><dd>{summary.drafts}</dd></div>}
            <div><dt>Hours</dt><dd>{summary.hours}</dd></div>
          </dl>
        )}

        {manage && summary.drafts + carried > 0 && (
          <p className="rota-legend">Shifts with a dashed edge are drafts: nobody hears of them until the week is published.</p>
        )}

        {readsDiary && calendarLoad.status === "error" && calendarLoad.range === range && (
          <p className="rota-quiet-note">The Diary&apos;s functions could not be loaded, so the week shows the rota alone.</p>
        )}

        {manage && shown.people.length === 0 && (
          <div className="rota-state">
            <p>Nobody is on the rota yet. Add the people you roster; they need no login.</p>
            <button type="button" className="rota-button rota-button--primary"
              onClick={(event) => { openPanel({ kind: "staff", personId: "new", key: String(Date.now()) }, event.currentTarget); }}>Add a person</button>
          </div>
        )}

        {phone
          ? <RotaDayList week={shown} functions={functions} today={today} selectedShiftId={selectedShiftId} {...actions} day={day} onDayChange={setChosenDay} />
          : <RotaWeekTable week={shown} functions={functions} today={today} selectedShiftId={selectedShiftId} {...actions} />}
      </div>

      {panel !== null && (
        <aside className="rota__side" aria-label={panel.kind === "staff" ? "Staff" : "Shift"}>
          {hideWeek && said}
          {hideWeek && notRead}
          {panel.kind === "staff" && (
            <StaffDrawer key={panel.key} venueId={venueId} week={shown} today={today} openPersonId={panel.personId}
              onChanged={(saved) => { if (saved !== null) savedRecord(saved); refresh(); }}
              onAside={sayOfStaff} onClose={closePanel} />
          )}
          {panel.kind === "new" && editor(panel.record, null, panel.draft)}
          {panel.kind === "shift" && panelShift !== null && editor(panel.record, panelShift, null)}
        </aside>
      )}
    </div>
  );
}
