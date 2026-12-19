import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { usePlacementNoticeStore } from "../../stores/placement-notice-store.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import "./PlacementNotice.css";

// ---------------------------------------------------------------------------
// PlacementNotice — one plain line near the floor when a tap placed nothing,
// such as "The venue has one of these, and it is already placed; move it to
// use it elsewhere." It sits above the command deck on a desk and above the
// toolbar on a phone, where the placement coach (desktop only) cannot reach.
//
// The status region is always mounted so a screen reader hears each new line
// (polite, never interrupting). The line clears itself after a few seconds,
// or as soon as the piece being placed is put down or another is chosen.
// Under reduced motion it simply appears.
//
// A receipt that one Undo takes back has that Undo beside it for as long as
// the change it tells of is the last one made. Once anything else is the last
// change (another change, or that one taken back some other way) the receipt
// goes: its words would stand beside a press that takes back something else,
// or tell of a removal already put back.
//
// The new chrome says the same lines in its receipt above the dock
// (planner-chrome/Receipt.tsx), not here.
// ---------------------------------------------------------------------------

/**
 * What a line with a key stands clear above on a desk: the command deck, the hall's view bar and, while it shows, the
 * room's caption. Where they stand depends on the room and on the dock at the foot of the window, so it is read from
 * the page as the line comes. The words of a line without a key take no pointer, and stand where they always have.
 */
const FOOT_OF_THE_ROOM = ".planner-command-deck, .reference-layer-controls, .room-resolve-caption[data-visible='true']";
/** The columns at the sides of the desk, drawn over the room: in a narrow window the line stands between them. */
const SIDES_OF_THE_ROOM = ".reference-left-dock, .reference-inspector-dock, .cockpit-panel, .lens-panel, .cockpit-truth, .reference-view-switch, .reference-handoff-action";
/** What moves the foot of the room while a line stands: the dock opening or folding. */
const DOCK_AT_THE_FOOT = ".cockpit-bottom";
/** Between the line and what stands under it, in px. */
const CLEAR_BY = 6;

/**
 * Where the keyboard goes when a receipt leaves with the keyboard on its Undo (pressed, or the line cleared): to the
 * planner's own Undo, which does the same again; with nothing left to undo, to Redo beside it, which takes the press
 * back; on a phone, to More, where both are. Never to the bare page.
 */
function afterTheReceipt(): readonly (HTMLElement | null)[] {
  return [
    document.querySelector<HTMLElement>("[data-testid='planner-command-action-undo']"),
    document.querySelector<HTMLElement>("[data-testid='planner-command-action-redo']"),
    document.querySelector<HTMLElement>("[data-testid='planner-toolbar'] button[aria-expanded]"),
  ];
}

/**
 * Gives the keyboard to the first of those places that can take it, once the page has settled (the deck's Undo may
 * only then be off, with nothing left to undo), and only where the keyboard has been left nowhere. The heads-up
 * chrome has the same in a module of its own, which nothing outside it may import.
 */
function handKeyboardOn(places: () => readonly (HTMLElement | null)[]): void {
  queueMicrotask(() => {
    const now = document.activeElement;
    if (now instanceof HTMLElement && now !== document.body && now.isConnected) return;
    for (const place of places()) {
      if (place === null || !place.isConnected || (place instanceof HTMLButtonElement && place.disabled)) continue;
      place.focus({ preventScroll: true });
      if (document.activeElement === place) return;
    }
  });
}

/**
 * The Undo beside a receipt: the one part of the line that takes a pointer. The line stays while a pointer or the
 * keyboard is on it, and has its few seconds again after. A press takes the change back, and the receipt then goes as
 * it does however that change is taken back; an Undo the store refuses says why in a line of its own.
 */
function UndoBeside({ notice, disabled }: { readonly notice: number; readonly disabled: boolean }): ReactElement {
  const key = useRef<HTMLButtonElement>(null);
  // Runs as the key leaves the page, while the keyboard is still on it.
  useLayoutEffect(() => {
    const leaving = key.current;
    return () => { if (leaving !== null && leaving === document.activeElement) handKeyboardOn(afterTheReceipt); };
  }, []);
  const hold = (): void => { usePlacementNoticeStore.getState().hold(notice); };
  const release = (): void => { usePlacementNoticeStore.getState().release(notice); };
  return (
    <button ref={key} type="button" className="placement-notice__undo" disabled={disabled}
      onPointerEnter={hold} onPointerLeave={release} onFocus={hold} onBlur={release}
      onClick={() => { useEditorStore.getState().undo(); }}>
      Undo
    </button>
  );
}

/**
 * The last change made: the top of the undo timeline, by its number and the epoch it was made in. The number alone
 * comes round again (after an Undo, and when the timeline is replaced whole); the epoch only ever grows. It is the
 * same all through a drag, whose frames join one step.
 */
function lastChangeOf(state: { readonly history: { readonly past: readonly { readonly seq: number; readonly epoch: number }[] } }): string | null {
  const top = state.history.past.at(-1);
  return top === undefined ? null : `${String(top.seq)}:${String(top.epoch)}`;
}

interface ToldOf {
  /** The line this was read for. */
  readonly notice: number | null;
  /** The last change made when this was read. */
  readonly last: string | null;
  /** The change the line tells of, when one came with it. */
  readonly change: string | null;
}

export function PlacementNotice({ mobile = false }: { readonly mobile?: boolean }): ReactElement {
  const notice = usePlacementNoticeStore((state) => state.notice);
  const dismiss = usePlacementNoticeStore((state) => state.dismiss);
  const selectedItemId = useCatalogueStore((state) => state.selectedItemId);
  const lastChange = useEditorStore(lastChangeOf);
  const previewing = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const id = notice?.id ?? null;
  // The change a receipt tells of is the one that came with it: the last change, when that is a new one as the line
  // comes. A line already standing as this view mounts (the 2D plan for the room) has none here: what it was posted
  // for is not known to this view, so it shows its words alone.
  const [told, setTold] = useState<ToldOf>({ notice: id, last: lastChange, change: null });
  if (told.notice !== id || told.last !== lastChange) {
    setTold({ notice: id, last: lastChange, change: told.notice !== id ? (id !== null && told.last !== lastChange ? lastChange : null) : told.change });
  }
  const change = told.notice === id ? told.change : null;
  const receipt = notice?.undo === true && change !== null;
  const over = receipt && change !== lastChange;
  const undoable = receipt && !over;
  useEffect(() => { if (over && id !== null) dismiss(id); }, [over, id, dismiss]);

  // A line already standing when the region mounts (a reload that puts a held
  // piece back posts it as the loading screen gives way) goes in after the
  // region's first render: a region created already holding its words is not
  // reliably announced (delta review of #388 at 713dc3f1, C5).
  const [inPage, setInPage] = useState(false);
  useEffect(() => { setInPage(true); }, []);

  // Putting the piece down, or choosing another, makes the line about it stale.
  const shownFor = useRef(selectedItemId);
  useEffect(() => {
    if (shownFor.current === selectedItemId) return;
    shownFor.current = selectedItemId;
    dismiss();
  }, [selectedItemId, dismiss]);

  const region = useRef<HTMLDivElement>(null);
  const standsWithAKey = undoable && inPage && !mobile;
  useLayoutEffect(() => {
    const node = region.current;
    if (!standsWithAKey || node === null) return undefined;
    const boxes = (selector: string): readonly DOMRect[] => [...document.querySelectorAll<HTMLElement>(selector)]
      .map((one) => one.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0);
    const place = (): void => {
      node.style.removeProperty("margin-bottom");
      node.style.removeProperty("max-width");
      const own = node.getBoundingClientRect();
      const tops = boxes(FOOT_OF_THE_ROOM).map((box) => box.top);
      const lift = tops.length === 0 ? 0 : Math.max(0, Math.ceil(own.bottom - (Math.min(...tops) - CLEAR_BY)));
      if (lift > 0) node.style.marginBottom = `${String(lift)}px`;
      // Between the columns that reach the band the line now stands in: its words wrap sooner, its key keeps its size.
      const middle = (own.left + own.right) / 2;
      let room = Infinity;
      for (const side of boxes(SIDES_OF_THE_ROOM)) {
        if (side.bottom <= own.top - lift || side.top >= own.bottom - lift) continue;
        if (side.right <= middle) room = Math.min(room, middle - side.right);
        else if (side.left >= middle) room = Math.min(room, side.left - middle);
      }
      const width = Math.floor(2 * (room - CLEAR_BY));
      if (width < own.width) node.style.maxWidth = `${String(Math.max(width, 0))}px`;
    };
    place();
    window.addEventListener("resize", place);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    for (const one of document.querySelectorAll(`${FOOT_OF_THE_ROOM}, ${DOCK_AT_THE_FOOT}`)) observer?.observe(one);
    return () => {
      window.removeEventListener("resize", place);
      observer?.disconnect();
      node.style.removeProperty("margin-bottom");
      node.style.removeProperty("max-width");
    };
  }, [standsWithAKey]);

  return (
    <div
      ref={region}
      className={mobile ? "placement-notice is-mobile" : "placement-notice"}
      role="status"
      aria-live="polite"
      data-testid="placement-notice-region"
    >
      {inPage && notice !== null && !over && (
        <p key={notice.id} className={undoable ? "placement-notice__line has-undo" : "placement-notice__line"} data-testid="placement-notice">
          {undoable ? <span>{notice.text}</span> : notice.text}
          {undoable && <UndoBeside notice={notice.id} disabled={previewing} />}
        </p>
      )}
    </div>
  );
}
