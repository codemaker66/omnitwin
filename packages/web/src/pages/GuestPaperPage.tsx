import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { KitGate } from "../components/guest-list/KitGate.js";
import { TableRingPrint } from "../components/guest-list/TableRingPrint.js";
import {
  calendarDay,
  counted,
  NOT_KEPT,
  NOT_KEPT_CHANGES,
  NOT_OPENED,
  NOT_YET_PRINTED,
  noTableWords,
  NOTHING_TO_PRINT,
  noticeWords,
  OTHER_SHEET,
  STILL_NOT_OPENED,
  weekday,
} from "../components/guest-list/words.js";
import { ActivityIndicator, ActivityStatus } from "../components/shared/Activity.js";
import { KIT_PARAM } from "../lib/guest-list/kit-switch.js";
import { printedFromOlderCopy, type GuestList } from "../lib/guest-list/model.js";
import { byTable, covers, hostGuide, markPrinted, placeCards, tablePlanAZ, type Sheet } from "../lib/guest-list/paper.js";
import { guestListStore, type GuestListStore, type GuestPhotoStore } from "../lib/guest-list/store.js";
import { portraitsDrawn } from "../lib/guest-list/portraits-drawn.js";
import { printRingIsWide } from "../lib/guest-list/table-ring-layout.js";
import { useGuestPhotos } from "../lib/guest-list/use-guest-photos.js";
import { useGuestListStore, type GuestListState } from "../stores/guest-list-store.js";
import "./GuestPaperPage.css";

// ---------------------------------------------------------------------------
// The planner's paper (the planner's kit), at /plan/:code/guests/paper behind
// the kit's switch: the table plan for the door, guests by table, place cards
// and covers for the caterer, one sheet at a time (`?sheet=`). Everything is
// drawn from the list kept in this browser; this page asks nothing of the
// server and does not read the room. Above the paper, on screen only, are the
// tools: which sheet, its count, its version, the four sheets, Print and the
// way back.
// ---------------------------------------------------------------------------

const PAGE_TITLE = "Table plan and paper";
const SHEET_PARAM = "sheet";
const CARDS_A_PAGE = 10;

const SHEETS: readonly { readonly sheet: Sheet; readonly label: string }[] = [
  { sheet: "table-plan", label: "Table plan" },
  { sheet: "by-table", label: "Guests by table" },
  { sheet: "place-cards", label: "Place cards" },
  { sheet: "host-guide", label: "Host & VIP guide" },
  { sheet: "covers", label: "Covers for the caterer" },
];

export function GuestPaperPage({
  store,
  photoStore,
}: {
  readonly store?: GuestListStore;
  readonly photoStore?: GuestPhotoStore;
}): ReactElement {
  return (
    <KitGate title={PAGE_TITLE}>
      {(planId) => <GuestPaper key={planId} planId={planId} store={store ?? guestListStore()} photoStore={photoStore} />}
    </KitGate>
  );
}

export default GuestPaperPage;

// ---------------------------------------------------------------------------
// Addresses and words
// ---------------------------------------------------------------------------

/** An unknown or missing `?sheet=` shows the table plan. */
function sheetFrom(search: string): Sheet {
  const asked = new URLSearchParams(search).get(SHEET_PARAM);
  return SHEETS.find((entry) => entry.sheet === asked)?.sheet ?? "table-plan";
}

/** This page with only the sheet changed; it always carries the switch, so a device that forgot it still answers. */
function sheetAddress(planId: string, search: string, sheet: Sheet): string {
  const params = new URLSearchParams(search);
  params.set(KIT_PARAM, "on");
  params.set(SHEET_PARAM, sheet);
  return `/plan/${planId}/guests/paper?${params.toString()}`;
}

function listAddress(planId: string): string {
  return `/plan/${planId}/guests?${KIT_PARAM}=on`;
}

/** "Saturday 12 June 2027", or null when the list has no date. */
function eventDay(list: GuestList): string | null {
  return list.eventDate === null ? null : `${weekday(list.eventDate)} ${calendarDay(list.eventDate)}`;
}

/** The list on the screen is no longer the one its version names. Said on the screen only: a print records its own version first. */
function changedSinceVersion(list: GuestList): boolean {
  return versionLine(list) !== NOT_YET_PRINTED && list.changedSincePrint;
}

/**
 * "Version 6 · printed 13 November 2026", or "Not yet printed". The day of a
 * print is the day on this device's own clock, as the list page tells it; the
 * formatter is made each time so it follows the device's zone as it is now.
 */
function versionLine(list: GuestList): string {
  if (list.paperVersion === 0 || list.printedAt === null) return NOT_YET_PRINTED;
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
  return `Version ${String(list.paperVersion)} · printed ${day.format(Date.parse(list.printedAt))}`;
}

function countWords(sheet: Sheet, seated: number): string {
  switch (sheet) {
    case "table-plan":
    case "by-table":
    case "host-guide":
      return counted(seated, "name", "names");
    case "place-cards":
      return counted(seated, "card", "cards");
    case "covers":
      return counted(seated, "cover", "covers");
  }
}

function inPages<T>(items: readonly T[], size: number): readonly (readonly T[])[] {
  const pages: T[][] = [];
  for (let at = 0; at < items.length; at += size) pages.push(items.slice(at, at + size));
  return pages;
}

// ---------------------------------------------------------------------------
// Opening the list from this device
// ---------------------------------------------------------------------------

/**
 * Reads the device every time the page mounts: removes lists past their day,
 * then opens this plan's list, or, when the page state already holds it (the
 * planner came here from the list page, or went elsewhere in the app and came
 * back), takes up what another tab did meanwhile. Answers false until that
 * read has returned: the page stays in its opening state till then, so no
 * print can go before a list the page has not yet seen.
 */
function useOpenedList(planId: string, store: GuestListStore): boolean {
  const [read, setRead] = useState(false);
  /** A sweep of this mount removed this plan's list. Kept through React's second run of the effect in development. */
  const sweptHere = useRef(false);
  useEffect(() => {
    const left = new AbortController();
    // Read afresh after each wait: the planner may leave while one runs.
    const gone = (): boolean => left.signal.aborted;
    void (async () => {
      // The sweep goes first, so a list past its removal day is not printed. That holds when this
      // sweep gets the lock: when another tab holds the lock past the bound, the sweep removes
      // nothing this time, and the list is opened, and can be printed.
      try {
        if ((await store.sweep(Date.now())).includes(planId)) sweptHere.current = true;
      } catch {
        // A tidy-up only: the list still opens.
      }
      if (gone()) return;
      const page = useGuestListStore.getState();
      const mount = { sweptHere: sweptHere.current };
      if (page.planId !== planId) await page.open(planId, store, undefined, mount);
      else await page.refresh(mount);
      // In one step with its effects, as when the page state itself changes: the paper is never on the page half set up.
      if (!gone()) flushSync(() => { setRead(true); });
    })();
    return () => { left.abort(); };
  }, [planId, store]);
  return read;
}

/**
 * When the page is seen again, or its window gains focus, what another tab did
 * to the list is taken up. And as on the list page: a save still waiting (a
 * change made there a moment ago, or a print's record) starts as this page is
 * left, and is not tried again once it has gone; and a page the browser brings
 * back from its back-forward cache is on the screen again. While a save is
 * waiting or being kept the browser is asked to confirm leaving: the page
 * state asks, not this page, so it asks whatever page of the app is showing.
 */
function useTakeUpOtherTabs(): void {
  useEffect(() => {
    const takeUp = (): void => { void useGuestListStore.getState().refresh(); };
    const gone = (): void => { useGuestListStore.getState().pageGone(); };
    const back = (event: PageTransitionEvent): void => {
      if (event.persisted) useGuestListStore.getState().pageHere();
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") takeUp();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", takeUp);
    window.addEventListener("pagehide", gone);
    window.addEventListener("pageshow", back);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", takeUp);
      window.removeEventListener("pagehide", gone);
      window.removeEventListener("pageshow", back);
    };
  }, []);
}

function GuestPaper({
  planId,
  store,
  photoStore,
}: {
  readonly planId: string;
  readonly store: GuestListStore;
  readonly photoStore?: GuestPhotoStore;
}): ReactElement {
  const openPlan = useGuestListStore((s) => s.planId);
  const phase = useGuestListStore((s) => s.phase);
  const list = useGuestListStore((s) => s.list);
  const unread = useGuestListStore((s) => s.unread);
  const read = useOpenedList(planId, store);
  // While this page is here, a save another tab was busy over is tried again; once it has gone, nothing is.
  useEffect(() => {
    useGuestListStore.getState().pageHere();
    return () => { useGuestListStore.getState().pageGone(); };
  }, []);
  useTakeUpOtherTabs();

  let body: ReactElement;
  if (!read || openPlan !== planId || phase === "opening" || (phase === "ready" && list === null)) {
    body = (
      <div className="gp-waiting">
        <ActivityStatus variant="panel">Opening your guest list…</ActivityStatus>
      </div>
    );
  } else if (phase === "unreadable" || list === null) {
    body = <Unreadable planId={planId} />;
  } else if (unread && list.guests.length === 0 && list.tables.length === 0) {
    // The empty list the page works on until the device can be read. Printed, it would say "0 covers" of a list
    // nobody has seen. Once the planner has built a list on it, that list prints like any other.
    body = <NotOpened planId={planId} />;
  } else {
    body = <ReadyPaper planId={planId} list={list} photoStore={photoStore} />;
  }
  return <div className="gp" data-register="ivory" data-testid="guest-paper-page">{body}</div>;
}

function Unreadable({ planId }: { readonly planId: string }): ReactElement {
  return (
    <main className="gp-alone">
      <h1 className="gp-alone__title">{PAGE_TITLE}</h1>
      <p className="gp-alone__lede">A list was kept here for this plan, but it cannot be read.</p>
      <p className="gp-alone__action">
        <Link className="gp-button gp-button--primary" to={listAddress(planId)}>Back to the list</Link>
      </p>
    </main>
  );
}

/** What is kept here could not be read: there may be a list, and nothing is known of it. */
function NotOpened({ planId }: { readonly planId: string }): ReactElement {
  const [trying, setTrying] = useState(false);
  const [tried, setTried] = useState(false);
  const tryAgain = async (): Promise<void> => {
    if (trying) return;
    setTrying(true);
    setTried(false);
    // A read that succeeds takes this page away, and shows the sheet.
    await useGuestListStore.getState().refresh();
    setTrying(false);
    setTried(true);
  };
  return (
    <main className="gp-alone">
      <h1 className="gp-alone__title">{PAGE_TITLE}</h1>
      <p className="gp-alone__lede" role="alert">{NOTHING_TO_PRINT}</p>
      <p className="gp-alone__action">
        <button type="button" className="gp-button gp-button--primary" aria-busy={trying} aria-disabled={trying} onClick={() => { void tryAgain(); }}>
          {trying && <ActivityIndicator size={16} />}
          Try again
        </button>
        <Link className="gp-button" to={listAddress(planId)}>Back to the list</Link>
      </p>
      <p className="gp-alone__tried" role="status">{tried ? STILL_NOT_OPENED : ""}</p>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

/** Waits for the page's faces, so the paper is never set in a stand-in font. */
async function fontsLoaded(): Promise<void> {
  // Typed as always present, but a browser without the Font Loading API has none.
  if (!("fonts" in document)) return;
  try {
    await document.fonts.ready;
  } catch {
    // Print with the faces that did load.
  }
}

/**
 * Records a print on the list (its version and day) and puts it on the page at
 * once, so the paper the browser lays out next carries it. Not a change undo
 * steps back through. A print alone never writes over another tab's list:
 * when its save finds one, their list is kept, with this print recorded on it
 * as made from an older copy, and the page says so. With an ordinary change
 * waiting too, the save is that change's: this tab's list is kept, as for any
 * change, and the page says that instead.
 */
function recordPrint(): void {
  const at = new Date().toISOString();
  let printed = 0;
  flushSync(() => {
    useGuestListStore.getState().apply(
      (l) => {
        const next = markPrinted(l, at);
        printed = next.paperVersion;
        return next;
      },
      { undo: false, ifOtherCopy: (theirs) => printedFromOlderCopy(theirs, printed, at) },
    );
  });
}

/** How many times one press records its print: the first, and twice more when a record's save met another tab's copy. */
const RECORDS_A_PRESS = 3;

/** Said after a print of the Host & VIP guide that went ahead without some of its portraits. */
const PORTRAITS_MISSED = "Some portraits were not drawn in time, so the guide printed initials in their place.";

interface PrintControl {
  readonly printing: boolean;
  readonly print: () => void;
  /** The last press printed while something its wait was for was not ready (beforePrint answered false). */
  readonly printedShort: boolean;
  readonly dismissShort: () => void;
  /** The last press ended with nothing printed, as the planner had gone to another sheet. */
  readonly otherSheet: boolean;
  readonly dismissOtherSheet: () => void;
}

/** Print: the fonts, then the version recorded and kept on the device, then the browser's print. */
function usePrint(sheet: Sheet, beforePrint?: () => Promise<boolean>): PrintControl {
  const busy = useRef(false);
  /** True only while the button's own call of the browser's print runs: the print it fires is already recorded. */
  const ours = useRef(false);
  /** False once the planner has left the paper: what is on screen then is another page. */
  const here = useRef(false);
  const [printing, setPrinting] = useState(false);
  const [printedShort, setPrintedShort] = useState(false);
  const [otherSheet, setOtherSheet] = useState(false);
  /** The sheet on the screen: what the browser's print would lay out now. */
  const shown = useRef(sheet);
  useLayoutEffect(() => { shown.current = sheet; }, [sheet]);

  // The browser's own Print command (a menu, a keyboard shortcut) records the
  // version too, so a list changed since its last print does not go out under
  // that print's number. It waits for nothing: no read of the device, no save
  // and no lock. The browser lays the sheet out as this handler returns, so
  // anything awaited here would print the old number. Its sheet has gone out
  // before its record is kept, so until that record is kept (while another tab
  // is busy, or on a device that is not keeping the list) the sheet's number
  // is not on the device.
  //
  // The reads at each mount, on focus and when the page is seen again are what
  // keep the list current before it. In the moment before such a read returns,
  // or while a change is waiting here (nothing is read then), the sheet can be
  // of an older copy, and can then share its number with a sheet another tab
  // has printed. That cannot be prevented here, and what the save that follows
  // does depends on what was waiting. With nothing else waiting, it keeps the
  // other tab's list, and the page says not to use the printout. With a change
  // already waiting here, this tab's list is kept, the page says only that
  // this tab's version was kept, the two sheets share the number, and the next
  // print takes the next one.
  //
  // The page state is told first that a sheet is going out. A press of the
  // Print button that is still going is told through it, wherever it was
  // pressed: the planner can leave the paper and come back while a press's save
  // waits, so this mount may not be the one that press began on. A press that
  // then ends with no dialog of its own takes nothing back and puts no word
  // away, and the record of that sheet stays waiting until it is kept, or
  // until what waits is dropped with it: when a delete asked for in this tab
  // ends, or another plan's list is opened while another tab is busy. A word
  // that nothing was printed stops being so: said alone, it is put away; said
  // with the busy words, it leaves the plain busy words.
  useEffect(() => {
    here.current = true;
    const onBeforePrint = (): void => {
      // The button records its own print before it opens the dialog. Every other print is recorded
      // here, one asked of the browser while a press of the button is going included: the page
      // state is told first, then the print is recorded like any other.
      if (ours.current) return;
      useGuestListStore.getState().browserPrinting();
      recordPrint();
      void useGuestListStore.getState().flush();
    };
    window.addEventListener("beforeprint", onBeforePrint);
    return () => {
      here.current = false;
      window.removeEventListener("beforeprint", onBeforePrint);
    };
  }, []);

  /** The page's list says it has changed since its last print. */
  const changedSincePrint = (): boolean => useGuestListStore.getState().list?.changedSincePrint === true;
  /**
   * A save or a read since took up another list in place of one that is no longer stored: an empty one,
   * or one another tab started since, which the planner has not yet seen and did not ask to print.
   */
  const foundGone = (takenUpBefore: number): boolean => {
    const { takeUps, notice } = useGuestListStore.getState();
    return takeUps !== takenUpBefore
      && (notice?.kind === "removed-elsewhere" || notice?.kind === "removed-by-rule" || notice?.kind === "replaced-elsewhere");
  };

  // One press. What it recorded, what it met and what it saw before it recorded are kept on the
  // press itself, and whether a save found another tab busy is the answer of the press's own
  // flush: neither is read back from the page's state after a wait, when another caller (the
  // browser's own Print command, another page of the app) may have changed it. Whether anything
  // still waits is read from the page's state, but in the same step as a flush answers, with no
  // wait between.
  const run = async (pressedOn: Sheet): Promise<void> => {
    // Read afresh after each wait: the planner may leave while one runs, or go to another sheet, which is
    // not the one they asked to print and may hold names where that one holds none.
    const stillHere = (): boolean => here.current && shown.current === pressedOn;
    const page = (): GuestListState => useGuestListStore.getState();
    /**
     * On a device that is keeping the list, something is still waiting to be kept, or a delete
     * asked for in this tab is still going. A flush answers not busy all through a delete of this
     * plan's list (no save runs until it has finished, and what waits then is dropped with it),
     * so the button asks this as well as the flush. A delete of a plan the page has left is
     * counted too: it holds no save back here, and only stops the print until it has ended.
     */
    const stillWaits = (): boolean => {
      const s = page();
      return s.changeWaiting() && s.kept && !s.unread;
    };
    const press = page().beginPrint();
    /** The dialog opened. */
    let made = false;
    /** The button stopped with the paper still on the screen. */
    let held = false;
    /** The press's last flush was answered busy. Noted as each answer is read, so a press the planner left knows it too. */
    let lastFlushBusy = false;
    try {
      // The word that an earlier press was held is put away: this press answers it.
      if (page().notice?.kind === "print-held") page().dismissNotice();
      setOtherSheet(false);
      await fontsLoaded();
      if (!stillHere()) return;
      setPrintedShort(false);
      const ready = beforePrint === undefined ? true : await beforePrint();
      if (!stillHere()) return;
      const takenUp = page().takeUps;
      // A change still waiting here is kept first. The read below reads nothing while one waits;
      // and when that save goes over a copy another tab has printed, their print record comes
      // with it before this print takes its number.
      const first = await page().flush();
      lastFlushBusy = first.busy;
      if (!stillHere()) return;
      // That save found the list gone (deleted in another tab, or removed under the rule), and the
      // page took up an empty list, or the one another tab started since. Nothing is printed, and the
      // page says so: recording a print would store a list the planner did not ask to print.
      if (foundGone(takenUp)) return;
      // Or it found another tab busy with the list, so the change is still not kept; or a delete
      // asked for in this tab is still going. When that delete is of this plan's list, nothing
      // can be kept until it has ended; when it is of a plan the page has left, it only stops the
      // print. The button stops here with nothing recorded.
      if (first.busy || stillWaits()) {
        held = true;
        return;
      }
      // A print is of the newest list kept on this device: another tab's change is taken up first.
      await page().refresh();
      if (!stillHere()) return;
      // That read found the list gone, as the save before it might have.
      if (foundGone(takenUp)) return;
      // The print is recorded, and its record kept, before the dialog opens. The dialog opens only
      // on a list that says it has not changed since its print, and only when nothing is left
      // waiting to be kept on a device that is keeping the list: not after a save of this press
      // was answered busy, and not while a delete asked for in this tab is still going. So
      // where this tab's saves are kept, the sheet's number is on the device before the sheet
      // goes out. There are two exceptions. A device that is not keeping the list (it refuses the
      // save, or this page could not read what is kept there) still prints, under a number the
      // device does not hold, which another tab's sheet may carry. And the browser's own Print
      // command waits for nothing.
      for (let records = 1; ; records += 1) {
        page().recordPress(press, recordPrint);
        const kept = await page().flush();
        lastFlushBusy = kept.busy;
        if (!stillHere()) return;
        // The save of that record found the list gone (another tab's delete can land while this
        // save waits for the lock that tab holds): no dialog opens on an empty sheet.
        if (foundGone(takenUp)) return;
        // Or it found another tab busy: the sheet's number is not on the device, so no dialog
        // opens, and the button is free to be pressed again. The second half of the check is a
        // guard. A press on the paper cannot meet a delete that began after its first step: a
        // delete is asked for on the list page, and a press whose paper has gone has returned by
        // then.
        if (kept.busy || stillWaits()) {
          held = true;
          return;
        }
        // The list on the page is the list just recorded and kept (or the device is not keeping
        // the list and holds none of it): print it.
        if (!changedSincePrint()) break;
        // The record's save met another tab's copy, and the page's list now says it has changed
        // since its print: record again, on the list the page shows, under the next number. Not
        // for ever: after the last try the button stops with nothing printed.
        if (records === RECORDS_A_PRESS) {
          held = true;
          return;
        }
      }
      made = true;
      page().printMade(press);
      ours.current = true;
      try {
        window.print();
      } finally {
        ours.current = false;
      }
      if (!ready) setPrintedShort(true);
    } finally {
      try {
        // No dialog opened, so nothing was printed: what this press alone left waiting, or said, is
        // taken back or put away, and a press stopped on the paper says so: alone when nothing
        // waits, or with the busy words when the planner's own change waits on a busy tab, no
        // print's record waits with it and no save is on its way.
        if (!made) await page().printNotMade(press, held, lastFlushBusy);
      } finally {
        busy.current = false;
        setPrinting(false);
        if (!made && here.current && shown.current !== pressedOn) setOtherSheet(true);
      }
    }
  };

  const print = (): void => {
    if (busy.current) return;
    busy.current = true;
    setPrinting(true);
    void run(sheet);
  };

  return {
    printing,
    print,
    printedShort,
    dismissShort: () => { setPrintedShort(false); },
    otherSheet,
    dismissOtherSheet: () => { setOtherSheet(false); },
  };
}

// ---------------------------------------------------------------------------
// The page: the tools, then the sheet
// ---------------------------------------------------------------------------

function ReadyPaper({
  planId,
  list,
  photoStore,
}: {
  readonly planId: string;
  readonly list: GuestList;
  readonly photoStore?: GuestPhotoStore;
}): ReactElement {
  const { search } = useLocation();
  const kept = useGuestListStore((s) => s.kept);
  const earlierKept = useGuestListStore((s) => s.earlierKept);
  const unread = useGuestListStore((s) => s.unread);
  const notice = useGuestListStore((s) => s.notice);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sheet = sheetFrom(search);
  const label = SHEETS.find((entry) => entry.sheet === sheet)?.label ?? "Table plan";
  const plan = tablePlanAZ(list);
  const seated = list.guests.length - plan.notSeated;
  const photoIds = useMemo(
    () => (sheet === "host-guide"
      ? list.guests.flatMap((guest) => (guest.photoId !== undefined && guest.photoId !== null ? [guest.photoId] : []))
      : []),
    [sheet, list.guests],
  );
  const photos = useGuestPhotos(planId, photoIds, photoStore);
  // The Host & VIP guide goes to the printer with its portraits read, drawn and decoded.
  const { printing, print, printedShort, dismissShort, otherSheet, dismissOtherSheet } = usePrint(
    sheet,
    sheet === "host-guide" ? () => portraitsDrawn(photos.settled) : undefined,
  );

  /** Its Close goes with the notice, so the focus goes to the tools' heading. */
  const closeNotice = (): void => {
    useGuestListStore.getState().dismissNotice();
    headingRef.current?.focus();
  };
  const closeShort = (): void => {
    dismissShort();
    headingRef.current?.focus();
  };
  const closeOtherSheet = (): void => {
    dismissOtherSheet();
    headingRef.current?.focus();
  };

  return (
    <div className="gp-desk">
      <header className="gp-tools" data-testid="guest-paper-tools">
        <div className="gp-tools__head">
          <h1 className="gp-tools__title" ref={headingRef} tabIndex={-1}>{label}</h1>
          <p className="gp-tools__count">{countWords(sheet, seated)}</p>
          <p className="gp-tools__version">{versionLine(list)}</p>
          {changedSinceVersion(list) && (
            <p className="gp-tools__gap">{`The list has changed since. The next print is version ${String(list.paperVersion + 1)}.`}</p>
          )}
          {plan.notSeated > 0 && (
            <p className="gp-tools__gap">
              {`${counted(plan.notSeated, "guest has", "guests have")} no seat, so they are not on it`}
            </p>
          )}
        </div>
        {/* The warning that work may be lost is an alert, read out by itself: in the region below it, some screen readers would read it twice. */}
        <div className="gp-tools__notices">
          {unread
            ? <p className="gp-tools__notice" role="alert">{NOT_OPENED}</p>
            : !kept && <p className="gp-tools__notice" role="alert">{earlierKept ? NOT_KEPT_CHANGES : NOT_KEPT}</p>}
        </div>
        {/* Always on the page, so a notice that appears in it is announced. */}
        <div className="gp-tools__notices" role="status">
          {/* What became of the list outside this page. A repair's count is the list page's to say; here the tools' "no seat" line shows it. */}
          {notice !== null && notice.kind !== "repaired" && (
            <div className="gp-tools__notice" data-notice={notice.kind} data-tone="attention">
              <p>{noticeWords(notice)}</p>
              <button type="button" className="gp-link" onClick={closeNotice}>Close</button>
            </div>
          )}
          {otherSheet && (
            <div className="gp-tools__notice" data-notice="other-sheet" data-tone="attention">
              <p>{OTHER_SHEET}</p>
              <button type="button" className="gp-link" onClick={closeOtherSheet}>Close</button>
            </div>
          )}
          {printedShort && sheet === "host-guide" && (
            <div className="gp-tools__notice" data-notice="portraits-missed" data-tone="attention">
              <p>{PORTRAITS_MISSED}</p>
              <button type="button" className="gp-link" onClick={closeShort}>Close</button>
            </div>
          )}
        </div>
        <div className="gp-tools__row">
          <nav aria-label="Sheets">
            <ul className="gp-sheets">
              {SHEETS.map((entry) => (
                <li key={entry.sheet}>
                  <Link
                    className="gp-sheets__link"
                    to={sheetAddress(planId, search, entry.sheet)}
                    aria-current={entry.sheet === sheet ? "page" : undefined}
                  >
                    {entry.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="gp-actions">
            <button
              type="button"
              className="gp-button gp-button--primary"
              aria-busy={printing}
              aria-disabled={printing}
              onClick={print}
            >
              {printing && <ActivityIndicator size={16} />}
              Print
            </button>
            <Link className="gp-button" to={listAddress(planId)}>Back to the list</Link>
          </div>
        </div>
      </header>

      <main className="gp-paper">
        {sheet === "table-plan" && <TablePlanSheet list={list} />}
        {sheet === "by-table" && <ByTableSheet list={list} />}
        {sheet === "place-cards" && <PlaceCardsSheet list={list} />}
        {sheet === "host-guide" && <HostGuideSheet list={list} photoUrls={photos.urls} />}
        {sheet === "covers" && <CoversSheet list={list} />}
      </main>
    </div>
  );
}

/**
 * A list sheet's frame: the sheet, its one foot on screen, and the version
 * footer paper repeats on every printed page. It is a real table because a
 * browser repeats a footer group on every printed page only for a real
 * <tfoot> (Chromium prints a <div> styled as one once, on the last page). The
 * footer sits in the flow, so the room for it is kept and it never covers a
 * name. On screen the table and its parts are plain blocks and the footer is
 * hidden; to assistive technology the table is no table (role="presentation")
 * and the footer is silent, as the sheet's own foot already says the version.
 * The empty header group is the paper above the sheet, repeated the same way:
 * the page itself has no margin, where a browser would print this page's address.
 * The cards, cut apart, have no frame.
 */
function PrintFrame({ list, children }: { readonly list: GuestList; readonly children: ReactNode }): ReactElement {
  const line = versionLine(list);
  return (
    <table className="gp-frame" role="presentation">
      <thead className="gp-margin" aria-hidden="true">
        <tr className="gp-frame__row"><td className="gp-frame__cell" /></tr>
      </thead>
      <tbody className="gp-frame__body">
        <tr className="gp-frame__row">
          <td className="gp-frame__cell">
            {children}
            <footer className="gp-foot">{changedSinceVersion(list) ? `${line} · changed since` : line}</footer>
          </td>
        </tr>
      </tbody>
      <tfoot className="gp-running" aria-hidden="true">
        <tr className="gp-frame__row">
          <td className="gp-frame__cell">
            <p className="gp-running__line">{line}</p>
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

// ---------------------------------------------------------------------------
// The sheets. Each renders what paper.ts gives it and decides nothing itself.
// ---------------------------------------------------------------------------

/** Who is on the list and not on this sheet, on the paper itself: the tools that say it on the screen are not printed. */
function NoTable({ list, forCaterer = false }: { readonly list: GuestList; readonly forCaterer?: boolean }): ReactElement | null {
  const { notSeated } = tablePlanAZ(list);
  return notSeated === 0 ? null : <p className="gp-no-table">{noTableWords(notSeated, forCaterer)}</p>;
}

/** The table plan for the door: the seated guests A to Z under their letters, each with a table number. */
function TablePlanSheet({ list }: { readonly list: GuestList }): ReactElement {
  const titleId = useId();
  const plan = tablePlanAZ(list);
  const day = eventDay(list);
  return (
    <article className="gp-leaf gp-leaf--poster" aria-labelledby={titleId} data-testid="guest-paper-sheet" data-sheet="table-plan" translate="no">
      <PrintFrame list={list}>
        {day !== null && <p className="gp-eyebrow">{day}</p>}
        <h2 className="gp-leaf__title" id={titleId}>{list.title.trim() !== "" ? list.title : "Table plan"}</h2>
        <p className="gp-leaf__sub">Please find your table</p>
        <div className="gp-az">
          {plan.groups.map((group) => {
            const [first, ...rest] = group.entries;
            return (
              <section key={group.letter} className="gp-az__group">
                {/* A letter's heading and its first name stay together on paper. */}
                <div className="gp-az__lead">
                  <h3 className="gp-az__letter">{group.letter}</h3>
                  {first !== undefined && <PlanEntry label={first.label} table={first.table} />}
                </div>
                {rest.map((entry, at) => <PlanEntry key={at} label={entry.label} table={entry.table} />)}
              </section>
            );
          })}
        </div>
        <NoTable list={list} />
      </PrintFrame>
    </article>
  );
}

function PlanEntry({ label, table }: { readonly label: string; readonly table: number }): ReactElement {
  return (
    <p className="gp-az__entry">
      <span className="gp-az__name">{label}</span>
      <span className="gp-az__leader" aria-hidden="true" />
      <span className="gp-az__table"><span className="gp-sr-only">table </span>{String(table)}</span>
    </p>
  );
}

/** Each table by number, with the planner's own name for it and its guests by seat. */
function ByTableSheet({ list }: { readonly list: GuestList }): ReactElement {
  const titleId = useId();
  const day = eventDay(list);
  const eyebrow = [list.title.trim(), day ?? ""].filter((part) => part !== "").join(" · ");
  return (
    <article className="gp-leaf" aria-labelledby={titleId} data-testid="guest-paper-sheet" data-sheet="by-table" translate="no">
      <PrintFrame list={list}>
        {eyebrow !== "" && <p className="gp-eyebrow">{eyebrow}</p>}
        <h2 className="gp-leaf__title" id={titleId}>Guests by table</h2>
        <div className="gp-tables">
          {byTable(list).map((table) => (
            <section key={table.number} className="gp-table" aria-label={`Table ${String(table.number)}`}>
              <h3 className="gp-table__head">
                <span className="gp-table__number">{`Table ${String(table.number)}`}</span>
                {table.name.trim() !== "" && <span className="gp-table__name">{table.name}</span>}
              </h3>
              <ol className="gp-table__seats">
                {table.guests.map((guest) => (
                  <li key={guest.seat}>
                    <span className="gp-table__seat">{String(guest.seat)}</span>
                    <span className="gp-table__guest">{guest.name}</span>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
        <NoTable list={list} />
      </PrintFrame>
    </article>
  );
}

/**
 * One card a seated guest, ten to an A4 page, each with its cut marks. Cards
 * are cut apart, so no version line is printed on them: the version is in the
 * tools on screen.
 */
function PlaceCardsSheet({ list }: { readonly list: GuestList }): ReactElement {
  const pages = inPages(placeCards(list), CARDS_A_PAGE);
  return (
    <article className="gp-cards-sheet" aria-label="Place cards" data-testid="guest-paper-sheet" data-sheet="place-cards" translate="no">
      <div className="gp-cards">
        {pages.map((page, number) => (
          <div key={number} className="gp-cards-page">
            {page.map((card, at) => (
              <div key={at} className="gp-card">
                <span className="gp-cut" aria-hidden="true" />
                <span className="gp-card__name" data-step={card.step}>{card.name}</span>
                <span className="gp-card__table">{`Table ${String(card.table)}`}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </article>
  );
}

/**
 * Private Host & VIP Table Guide: each table's radial diagram with circular
 * portraits (or monograms) beside its full-name seat index, for hosts,
 * toastmasters and front-of-house greeting. Never shared with caterers or public links.
 */
function HostGuideSheet({
  list,
  photoUrls,
}: {
  readonly list: GuestList;
  readonly photoUrls: ReadonlyMap<string, string>;
}): ReactElement {
  const titleId = useId();
  const day = eventDay(list);
  const eyebrow = ["Private · Host & front-of-house only", list.title.trim(), day ?? ""]
    .filter((part) => part !== "")
    .join(" · ");
  const tables = hostGuide(list);
  return (
    <article className="gp-leaf" aria-labelledby={titleId} data-testid="guest-paper-sheet" data-sheet="host-guide" translate="no">
      <PrintFrame list={list}>
        <p className="gp-eyebrow">{eyebrow}</p>
        <h2 className="gp-leaf__title" id={titleId}>Host &amp; VIP table guide</h2>
        <div className="gp-host-grid">
          {tables.map((table) => (
            <section
              key={table.id}
              className="gp-host-table"
              data-wide={printRingIsWide(table.shape, table.seats) ? "true" : undefined}
              aria-label={`Table ${String(table.number)}`}
            >
              <h3 className="gp-table__head">
                <span className="gp-table__number">{`Table ${String(table.number)}`}</span>
                {table.name.trim() !== "" && <span className="gp-table__name">{table.name}</span>}
              </h3>
              <TableRingPrint table={table} photoUrls={photoUrls} />
              <ol className="gp-table__seats">
                {table.guests.map((guest) => (
                  <li key={guest.seat}>
                    <span className="gp-table__seat">{String(guest.seat)}</span>
                    <span className="gp-table__guest">
                      {guest.name}
                      {guest.party !== "" && <span className="gp-host-party">{` · ${guest.party}`}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
        <NoTable list={list} />
      </PrintFrame>
    </article>
  );
}

/**
 * Covers by table, for the caterer. No guest's name, no table's own name and
 * no event name (any of which can be a person's) is on this sheet.
 */
function CoversSheet({ list }: { readonly list: GuestList }): ReactElement {
  const titleId = useId();
  const counts = covers(list);
  const day = eventDay(list);
  return (
    <article className="gp-leaf gp-leaf--small" aria-labelledby={titleId} data-testid="guest-paper-sheet" data-sheet="covers" translate="no">
      <PrintFrame list={list}>
        <p className="gp-eyebrow">{day === null ? "For the caterer · covers by table" : `For the caterer · covers by table · ${day}`}</p>
        <h2 className="gp-leaf__title" id={titleId}>
          {`${counted(counts.total, "cover", "covers")}, ${counted(counts.tables.length, "table", "tables")}`}
        </h2>
        <NoTable list={list} forCaterer />
        <div className="gp-covers">
          {counts.tables.map((table) => (
            <p key={table.number} className="gp-covers__line">
              <span>{`Table ${String(table.number)}`}</span>
              <b>{String(table.covers)}</b>
            </p>
          ))}
        </div>
        <p className="gp-covers__note">
          No guest's name is on this sheet. Diets and allergies are not held here: ask each guest, or give the kitchen a count.
        </p>
      </PrintFrame>
    </article>
  );
}
