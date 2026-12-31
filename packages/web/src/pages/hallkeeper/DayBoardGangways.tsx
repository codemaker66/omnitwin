import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import type { GangwaysWaiting, GangwaysWaitingLayout } from "@omnitwin/types";
import { gangwaysAddress, gangwaysWaitWords, gangwaysWhoseWords } from "./lib/gangways-waiting.js";

// ---------------------------------------------------------------------------
// The tight gangways that wait for whoever reads the board: one line under the
// next action, for the soonest event, and the others behind "and 2 more". It
// says so whichever day is on screen, since the event is seldom today's.
// ---------------------------------------------------------------------------

export function GangwaysWaitingLine({ waiting, nowMs, timeZone, focusAfter }: {
  /** Null where nothing waits, or nobody can say. */
  readonly waiting: GangwaysWaiting | null;
  readonly nowMs: number;
  readonly timeZone: string;
  /** Where the keyboard goes when the line that it was in has gone. */
  readonly focusAfter: () => void;
}): ReactElement | null {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLElement>(null), hadFocus = useRef(false);
  const [first, ...others] = waiting?.layouts ?? [];
  const shown = first !== undefined;
  useEffect(() => {
    if (shown) return;
    if (hadFocus.current && (document.activeElement === null || document.activeElement === document.body)) focusAfter();
    hadFocus.current = false;
  }, [shown, focusAfter]);

  // Said once for each one that comes first, and when there are more or fewer.
  const news = first === undefined ? "" : `${gangwaysWaitWords(first.gangways)}: ${gangwaysWhoseWords(first, nowMs, timeZone)}${others.length === 0 ? "" : `, and ${String((waiting?.total ?? 1) - 1)} more`}.`;
  const newsRef = useRef(news);
  newsRef.current = news;
  const [spoken, setSpoken] = useState("");
  useEffect(() => { setSpoken(newsRef.current); }, [first?.configurationId, waiting?.total]);

  if (waiting === null || first === undefined) return null;
  const words = (layout: GangwaysWaitingLayout): ReactElement => (
    <Link className="dayboard-gangways-line" to={gangwaysAddress(layout.configurationId)}>
      <span><strong>{gangwaysWaitWords(layout.gangways)}:</strong> {gangwaysWhoseWords(layout, nowMs, timeZone)}</span>
    </Link>
  );
  const more = waiting.total - 1, notListed = waiting.total - waiting.layouts.length;
  return (
    <section ref={box} className="dayboard-gangways" aria-label="Tight gangways to decide"
      onFocus={() => { hadFocus.current = true; }} onBlur={(event) => { hadFocus.current = box.current?.contains(event.relatedTarget) === true; }}>
      {words(first)}
      {more > 0 && (
        <button type="button" className="dayboard-gangways-more" aria-expanded={open} aria-controls={listId} onClick={() => { setOpen(!open); }}>
          {open ? "Show only the first" : `and ${String(more)} more`}
        </button>
      )}
      {more > 0 && (
        <ul id={listId} className="dayboard-gangways-list" hidden={!open}>
          {others.map((layout) => <li key={layout.configurationId}>{words(layout)}</li>)}
          {notListed > 0 && <li className="dayboard-gangways-rest">{`${String(notListed)} more ${notListed === 1 ? "layout waits" : "layouts wait"} after these.`}</li>}
        </ul>
      )}
      <span className="dayboard-announcer" role="status">{spoken}</span>
    </section>
  );
}

/** The same on the slot of the event, which has its name, its day and its room already. */
export function SlotGangways({ layouts }: { readonly layouts: readonly GangwaysWaitingLayout[] }): ReactElement | null {
  if (layouts.length === 0) return null;
  return (
    <ul className="dayboard-slot-gangways">
      {layouts.map((layout) => (
        <li key={layout.configurationId}><Link to={gangwaysAddress(layout.configurationId)}>{gangwaysWaitWords(layout.gangways)}</Link></li>
      ))}
    </ul>
  );
}
