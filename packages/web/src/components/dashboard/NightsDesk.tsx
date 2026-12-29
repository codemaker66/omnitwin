import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { nightWindow, type Night, type NightSummary } from "@omnitwin/types";
import { useMediaQuery } from "../../hooks/use-media-query.js";
import { correctedNowMs } from "../../lib/clock-offset.js";
import { formatWallTime } from "../../pages/diary/lib/board-time.js";
import { boardDate } from "../../pages/hallkeeper/lib/board-day-date.js";
import { useNights } from "../../pages/hallkeeper/night/use-nights.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useKeptFocus } from "../requests/use-kept-focus.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { useDeskWords, useUnsavedRecords } from "./desk-words.js";
import { deskGreeting } from "./enquiries/enquiry-desk-format.js";
import { NotSavedYet } from "./NotSavedYet.js";
import { BuildingNotes, useNotedNights } from "./nights/BuildingNotes.js";
import { NightPanel, type NightWhen } from "./nights/NightPanel.js";
import { nightReviewRecord } from "./nights/night-review-draft.js";
import { notReadWords } from "./nights/night-trouble.js";
import { nightDate, nightsCounted, noneWaitsWords, summaryOf } from "./nights/nights-format.js";
import { NightsLedger } from "./nights/NightsLedger.js";
import { noteNightsWaiting } from "./nights/nights-waiting.js";
import { useNightPresses } from "./nights/use-night-presses.js";
import { useNightVenue, type NightVenueFacts } from "./nights/use-night-venue.js";
import { useNightsList } from "./nights/use-nights-list.js";
import "./enquiries/EnquiriesDesk.css";
import "./nights/NightsDesk.css";

// ---------------------------------------------------------------------------
// Nights: the office's morning.
//
// The floor closes the night on the Day Board and it is written in sentences;
// here the office reads the same ones. On the ivory sheet first what was
// noted about the building, then the nights, the newest first; on the forest
// panel one night, with a price under each thing used or damaged. The desk
// opens on the newest night that nobody has looked through.
//
// The list and the open night are read again each minute. Where the night
// itself was read or written later than the list, the list tells it so.
// ---------------------------------------------------------------------------

/** From this width the panel stands beside the sheet; below it they take turns. */
const WIDE_DESK = "(min-width: 1180px)";

export interface NightsDeskProps {
  /** The night the address names, as "2027-06-05". */
  readonly nightDay?: string | null;
  /** Told which night the person has open, or null, so that the address follows. */
  readonly onNightShown?: (day: string | null) => void;
}

export function NightsDesk(props: NightsDeskProps): ReactElement {
  const user = useAuthStore((state) => state.user);
  const venueId = user?.venueId ?? null;
  if (venueId === null) {
    return (
      <div className="enq-desk enq-desk--single" data-register="ivory">
        <section className="enq-sheet" aria-labelledby="nights-title">
          <header className="enq-head"><h1 id="nights-title">Nights</h1></header>
          <div className="enq-summary">
            <p>{user?.platformRole === "admin" ? "This account is not connected to a venue, so there are no nights to show here."
              : "Your account has no venue yet, so there are no nights to show. Ask an administrator to link one."}</p>
          </div>
        </section>
      </div>
    );
  }
  // Another person or another venue starts afresh: nothing of the one before stays open.
  return <Desk key={`${user?.id ?? ""}:${venueId}`} {...props} venueId={venueId} person={user?.id ?? ""} name={user?.name ?? null} />;
}

/** The night on the panel, and whether the person opened it or the desk did. */
interface Open {
  readonly day: string;
  readonly by: "person" | "desk";
}

function whenOf(day: string, nowMs: number, facts: NightVenueFacts): NightWhen {
  const tonight = boardDate(nowMs, facts.dayBoundaryHour, facts.timeZone);
  if (day === tonight) return "tonight";
  if (day > tonight) return "ahead";
  return nightWindow(day, nowMs, nowMs, facts, true) === "open" ? "over" : "too-old";
}

function Desk({ venueId, person, name, nightDay = null, onNightShown }: NightsDeskProps & {
  readonly venueId: string; readonly person: string; readonly name: string | null;
}): ReactElement {
  const wide = useMediaQuery(WIDE_DESK);
  const titleId = useId();
  const facts = useNightVenue(venueId);
  const list = useNightsList(venueId);
  const unsaved = useUnsavedRecords("night");
  const [open, setOpen] = useState<Open | null>(() => (nightDay === null ? null : { day: nightDay, by: "person" }));
  const [nowMs, setNowMs] = useState(correctedNowMs);
  const deskRef = useRef<HTMLDivElement>(null);
  const sheetHeadingRef = useRef<HTMLHeadingElement>(null);
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<{ readonly kind: "panel" | "row"; readonly day: string } | null>(nightDay === null ? null : { kind: "panel", day: nightDay });
  /** What the address says, as far as this desk has been told or has told it. */
  const address = useRef(nightDay);
  /** What this desk has told the address and not yet heard back from it, for somebody who goes through the nights quickly. */
  const told = useRef<string[]>([]);
  const tell = useRef(onNightShown);
  /** Whether the desk may still open a night by itself: once, and never over the person's own choice. */
  const mayOpen = useRef(nightDay === null);

  useEffect(() => {
    const timer = window.setInterval(() => { setNowMs(correctedNowMs()); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, []);

  // --- What is read ---------------------------------------------------------

  const openDay = open?.day ?? null;
  const noted = useNotedNights(useMemo(() => list.nights.filter((night) => night.standing !== "reviewed" && night.building > 0).map((night) => night.day), [list.nights]));
  const nights = useNights(venueId, openDay === null ? noted.shown : [openDay, ...noted.shown], true);

  /** The list, with each night that was read or written later than it as that says. */
  const rows = list.nights.map((night): NightSummary => {
    const read = nights.of(night.day);
    return read.night !== null && read.asOfMs !== null && list.asOfMs !== null && read.asOfMs > list.asOfMs ? summaryOf(read.night) : night;
  });
  // A night that stands otherwise than the list has it changes how many are still to look through: the list is asked again.
  const moved = rows.filter((row, at) => row.standing !== list.nights[at]?.standing).map((row) => `${row.day}:${row.standing}`).join(" ");
  const { refresh: readList } = list;
  useEffect(() => { if (moved !== "") readList(false); }, [moved, readList]);
  const titleOf = useCallback((day: string): string => nightDate(day, correctedNowMs(), facts.timeZone), [facts.timeZone]);

  // --- The address and the keyboard ------------------------------------------

  const rowOf = (day: string): HTMLElement | undefined =>
    [...(deskRef.current?.querySelectorAll<HTMLButtonElement>("button[data-night]") ?? [])].find((button) => button.dataset.night === day);

  /** The oldest night in the list when earlier ones were asked for: once they are there, the keyboard goes on to the first of them. */
  const askedAfter = useRef<string | null>(null);
  const earlierRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const after = askedAfter.current;
    if (after === null || list.earlier === "reading") return;
    askedAfter.current = null;
    const at = list.nights.findIndex((night) => night.day === after);
    const first = at < 0 ? undefined : list.nights[at + 1];
    const active = document.activeElement;
    const free = active === null || active === document.body || active === earlierRef.current;
    if (first !== undefined && free) rowOf(first.day)?.focus();
  });
  // A press on the sheet that goes through may take its own button away: on to the sheet's heading then.
  const sheetFocus = useKeptFocus(() => sheetHeadingRef.current);

  const show = useCallback((day: string): void => {
    mayOpen.current = false;
    pendingFocus.current = { kind: "panel", day };
    setOpen({ day, by: "person" });
  }, []);

  useEffect(() => {
    if (nightDay === address.current) {
      told.current = [];
      return;
    }
    if (nightDay === null || told.current.includes(nightDay)) return;
    address.current = nightDay;
    show(nightDay);
  }, [nightDay, show]);

  const shown = open?.by === "person" ? open.day : null;
  useEffect(() => { tell.current = onNightShown; });
  useEffect(() => {
    if (shown === address.current) return;
    address.current = shown;
    if (shown !== null) told.current.push(shown);
    tell.current?.(shown);
  }, [shown]);

  // It opens on the newest night that nobody has looked through, beside the list where there is room for both.
  const newest = rows.find((night) => night.standing === "closed")?.day ?? null;
  useEffect(() => {
    if (!mayOpen.current || !wide || list.status !== "ready" || newest === null) return;
    mayOpen.current = false;
    setOpen({ day: newest, by: "desk" });
  }, [list.status, newest, wide]);

  useEffect(() => {
    const pending = pendingFocus.current;
    if (pending === null) return;
    if (pending.kind === "panel") {
      if (openDay !== pending.day || panelHeadingRef.current === null) return;
      pendingFocus.current = null;
      panelHeadingRef.current.focus();
      return;
    }
    if (openDay !== null) return;
    pendingFocus.current = null;
    (rowOf(pending.day) ?? sheetHeadingRef.current)?.focus();
  });

  // --- The presses -----------------------------------------------------------

  const { put, refresh } = nights;
  const { amend } = list;
  const onNight = useCallback((day: string, night: Night): void => {
    put(day, night);
    amend(summaryOf(night));
  }, [amend, put]);
  const presses = useNightPresses({ venueId, nameOf: titleOf, onNight, onChanged: refresh });

  const openNight = (day: string): void => {
    // What was said of a press that went is over; why one did not go still stands.
    if (presses.outcomeOf(day)?.kind === "done") presses.forget(day);
    show(day);
  };
  const close = (): void => {
    if (open === null) return;
    mayOpen.current = false;
    pendingFocus.current = { kind: "row", day: open.day };
    setOpen(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape" || event.defaultPrevented || open === null) return;
    event.preventDefault();
    close();
  };

  // --- What waits ------------------------------------------------------------

  const { toLookThrough } = list;
  useEffect(() => { if (toLookThrough !== null) noteNightsWaiting(person, venueId, toLookThrough); }, [person, toLookThrough, venueId]);

  const [words, keep] = useDeskWords("night", nightReviewRecord(venueId, openDay ?? ""));
  const mine = unsaved.filter((record) => record.words.venueId === venueId);
  const elsewhere = mine.filter((record) => record.words.day !== openDay);

  const index = rows.findIndex((night) => night.day === openDay);
  const before = index > 0 ? rows[index - 1] : undefined;
  const after = index >= 0 ? rows[index + 1] : undefined;
  const nextDay = rows.find((night) => night.standing === "closed" && night.day !== openDay)?.day ?? null;
  const listed = list.nights.length > 0;
  const ready = facts.settled && list.toLookThrough !== null;
  const greeting = deskGreeting(nowMs, name, facts.timeZone);
  const showSheet = wide || open === null;
  const waits = toLookThrough === null || toLookThrough === 0 ? null : nightsCounted(toLookThrough);
  const tonight = facts.boundaryKnown ? boardDate(nowMs, facts.dayBoundaryHour, facts.timeZone) : null;
  const noneWaits = noneWaitsWords(rows, list.more);

  return (
    <div ref={deskRef} className={`enq-desk nights-desk${wide ? "" : " enq-desk--single"}`} data-register="ivory" onKeyDown={onKeyDown}>
      {showSheet && (
        <section className="enq-sheet" aria-labelledby={titleId} {...sheetFocus}>
          <header className="enq-head">
            <p className="enq-greeting"><span>{greeting.date}</span><span aria-hidden="true">·</span><span>{greeting.greeting}</span></p>
            <h1 id={titleId} ref={sheetHeadingRef} tabIndex={-1}>Nights</h1>
          </header>
          <div className="enq-summary">
            {ready ? (
              <p>
                {waits !== null ? <><strong data-tone="new">{waits}</strong> {toLookThrough === 1 ? "is" : "are"} still to look through.</>
                  : noneWaits}
              </p>
            ) : list.status !== "failed" && <ActivityStatus>Reading the nights…</ActivityStatus>}
          </div>

          <div role="status">
            {list.status === "failed" && list.asOfMs !== null && (
              <div className="enq-notice">
                <p>{notReadWords(list.trouble ?? "no-answer", "The nights")} This is how they stood at {formatWallTime(list.asOfMs, facts.timeZone)}.</p>
                <button type="button" className="enq-link" aria-disabled={list.reading} onClick={() => { if (!list.reading) list.refresh(true); }}>
                  {list.reading ? <><ActivityIndicator size={16} /> Reading them again…</> : "Read them again"}
                </button>
              </div>
            )}
            <NotSavedYet intro="Typed and not saved:" items={elsewhere.map(({ record, words: typed }) => ({
              key: record, title: titleOf(typed.day), onOpen: () => { openNight(typed.day); },
            }))} />
          </div>
          {list.status === "failed" && list.asOfMs === null && (
            <div className="enq-notice enq-notice--alert" role="alert">
              <p>{notReadWords(list.trouble ?? "no-answer", "The nights")}</p>
              <button type="button" className="enq-link" aria-disabled={list.reading} onClick={() => { if (!list.reading) list.refresh(true); }}>
                {list.reading ? <><ActivityIndicator size={16} /> Reading them again…</> : "Try again"}
              </button>
            </div>
          )}

          {ready && (
            <>
              <BuildingNotes nights={noted.shown.map((day) => ({ day, title: titleOf(day), read: nights.of(day) }))} more={noted.more} facts={facts}
                onOpen={openNight} onMore={noted.showMore} onReadAgain={nights.refresh} />
              {listed ? (
                <NightsLedger nights={rows} openDay={openDay} tonight={tonight}
                  unsaved={new Set(mine.map((record) => record.words.day))} nowMs={nowMs} timeZone={facts.timeZone} onOpen={openNight} />
              ) : (
                <div className="enq-empty">
                  <p>When the floor closes a night on the Day Board, it comes here to be looked through.</p>
                </div>
              )}
              {list.more && (
                <div className="enq-more">
                  <button ref={earlierRef} type="button" className="enq-button" aria-disabled={list.earlier === "reading"} onClick={() => {
                    if (list.earlier === "reading") return;
                    askedAfter.current = list.nights[list.nights.length - 1]?.day ?? null;
                    list.readEarlier();
                  }}>
                    {list.earlier === "reading" ? <><ActivityIndicator size={16} /> Reading earlier nights…</> : "Earlier nights"}
                  </button>
                  <div role="alert">{list.earlier === "failed" && <p>Earlier nights could not be read. Try again.</p>}</div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {open !== null ? (
        <NightPanel
          venueId={venueId}
          day={open.day}
          title={titleOf(open.day)}
          when={whenOf(open.day, nowMs, facts)}
          read={nights.of(open.day)}
          trouble={list.trouble ?? "no-answer"}
          facts={facts}
          nowMs={nowMs}
          words={words}
          onWords={keep}
          presses={presses}
          steps={{
            layout: wide ? "wide" : "single", canPrevious: before !== undefined, canNext: after !== undefined, onClose: close,
            onStep: (direction) => {
              const target = direction === 1 ? after : before;
              if (target !== undefined) openNight(target.day);
            },
          }}
          headingRef={panelHeadingRef}
          onReadAgain={() => { nights.refresh(open.day); }}
          next={nextDay === null ? null : { day: nextDay, title: titleOf(nextDay) }}
          remaining={toLookThrough}
          noneWaits={noneWaits}
          earlier={list.earlier}
          onOpen={openNight}
          onEarlier={list.readEarlier}
        />
      ) : wide && ready && (
        <aside className="enq-panel nights-panel" data-register="forest" aria-label="What waits">
          <div className="enq-panel__body enq-overview">
            {newest !== null && waits !== null ? (
              <>
                <h2>{waits} to look through</h2>
                <p>A night opens here, beside the list, with a price to write under each thing used or damaged.</p>
                <div className="enq-actions"><button type="button" className="enq-cta" onClick={() => { openNight(newest); }}>Open {titleOf(newest)}</button></div>
              </>
            ) : waits !== null ? (
              <>
                <h2>{waits} to look through</h2>
                <p>{toLookThrough === 1 ? "It is" : "They are"} further back than the nights listed. Earlier nights are read below the list.</p>
              </>
            ) : (
              <>
                <h2>{listed ? "Choose a night" : "The nights come here"}</h2>
                <p>{listed ? "It opens here, to be read again or to change what is charged." : "Each opens here once the floor has closed it, with a price to write under each thing used or damaged."}</p>
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
