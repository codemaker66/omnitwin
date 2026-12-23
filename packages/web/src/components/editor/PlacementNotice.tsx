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
// the change it tells of is the last one made, and whole: the same step, with
// every piece it names still in it. Once anything else is the last change
// (another change, that one taken back some other way, or a colleague's save
// taking a piece out of it) the receipt goes: its words would stand beside a
// press that takes back something else, or less than they say, or tell of a
// removal already put back.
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
/**
 * What can be open over the room, wide enough to cover where the line would stand: the furniture panel, and the planner's
 * tools when More is open on a narrow desk. The line stands beside them when there is room for it there, and over them,
 * above them, when there is not.
 */
const OPEN_PANELS = "[data-testid='furniture-panel'], [data-testid='planner-toolbar'].reference-extra-tools";
/**
 * The booking-time ribbon, open, stands on the foot of the room as the deck and the view bar do, and the line stands
 * above it. Open, it hangs from the top of a narrow desk window instead, and the line is not lifted for that.
 */
const BOOKING_RIBBON = ".reference-when-ribbon[open]";
/** The booking-time ribbon in any state: opening or closing it changes its size. */
const BOOKING_RIBBON_ANY = ".reference-when-ribbon";
/** Where the room begins under the planner's header and tool pill, in px: the line is not lifted above something that would take it up into them. */
const ROOM_BEGINS_AT = 82;
/** What moves the foot of the room while a line stands: the dock opening or folding. */
const DOCK_AT_THE_FOOT = ".cockpit-bottom";
/** Between the line and what stands under it, in px. */
const CLEAR_BY = 6;
/** The narrowest a line is made, in px: its key, its padding and a word or two. */
const NARROWEST_LINE = 160;
/** The room beside the furniture panel that is worth moving the line to, in px: enough for its words on two lines. Less, and it stays over the panel. */
const WORTH_MOVING_FOR = 240;
/** How many frames a line that has gone waits for the planner's bar to settle, before it gives up on handing the keyboard on. */
const SETTLE_FRAMES = 10;
/** The longest the keyboard waits to be handed on for a key still held on the line's key, in ms: a held Enter repeats, and a release that is never heard (the window went elsewhere) must not keep it for ever. */
const HELD_KEY_MS = 10000;

/**
 * Where the keyboard goes when a receipt leaves with the keyboard in use on its Undo (pressed, or the line cleared).
 * On a desk: to the planner's own Undo, which does the same again; with nothing left to undo, to Redo beside it, which
 * takes the press back; failing both, to More. On a phone or a tablet: to the first button of the bar that can take
 * it, which is what the bar then offers (Undo chooses the pieces again, so More is not there). Never to the bare page.
 */
function afterTheReceipt(mobile: boolean): readonly (HTMLElement | null)[] {
  const bar = "[data-testid='planner-toolbar']";
  if (mobile) return [...document.querySelectorAll<HTMLElement>(`${bar} button:not(:disabled)`)];
  return [
    document.querySelector<HTMLElement>("[data-testid='planner-command-action-undo']"),
    document.querySelector<HTMLElement>("[data-testid='planner-command-action-redo']"),
    document.querySelector<HTMLElement>(`${bar} button[aria-expanded]`),
    document.querySelector<HTMLElement>(".reference-more-tools"),
  ];
}

/**
 * Runs `then` once no key is held: at once when none is, else at the next key release (or, if none comes, after a
 * while). A key that activated the line's Undo and is still down would repeat on whatever has the keyboard next, the
 * planner's own Undo or Redo, and take the table away again.
 */
function whenNoKeyIsHeld(held: string | null, then: () => void): void {
  if (held === null) { then(); return; }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const release = (): void => {
    window.removeEventListener("keyup", letGo, true);
    if (timer !== null) clearTimeout(timer);
    then();
  };
  // That key's release: another key let go while it is still down is not.
  const letGo = (event: KeyboardEvent): void => { if (event.key === held) release(); };
  window.addEventListener("keyup", letGo, true);
  timer = setTimeout(release, HELD_KEY_MS);
}

/**
 * Gives the keyboard to the first of those places that can take it, once the page has settled (the deck's Undo may
 * only then be off, with nothing left to undo, and the phone's bar changes with what Undo chose), and only where the
 * keyboard has been left nowhere. The heads-up chrome has the same in a module of its own, which nothing outside it
 * may import.
 */
function handKeyboardOn(places: () => readonly (HTMLElement | null)[]): void {
  /** Whether the keyboard is somewhere now. */
  const attempt = (): boolean => {
    const now = document.activeElement;
    if (now instanceof HTMLElement && now !== document.body && now.isConnected) return true;
    for (const place of places()) {
      if (place === null || !place.isConnected || (place instanceof HTMLButtonElement && place.disabled)) continue;
      place.focus({ preventScroll: true });
      if (document.activeElement === place) return true;
    }
    return false;
  };
  queueMicrotask(() => {
    if (attempt() || typeof requestAnimationFrame !== "function") return;
    // The bar may not have settled: look again for a few frames.
    let frames = 0;
    const again = (): void => {
      frames += 1;
      if (frames > SETTLE_FRAMES || attempt()) return;
      requestAnimationFrame(again);
    };
    requestAnimationFrame(again);
  });
}

/**
 * The Undo beside a receipt: the one part of the line that takes a pointer. The line stays while a pointer or the
 * keyboard is on it, and has its few seconds again once neither is. A press takes the change back, and the receipt
 * then goes as it does however that change is taken back; an Undo the store refuses says why in a line of its own.
 *
 * Where the keyboard is when the key goes decides where it is handed on to, and only a keyboard in use is. A browser
 * gives a button a pointer pressed the keyboard too, and handing that on to the planner's Undo or Redo would put a
 * button under the next Space or Enter. The keyboard is in use when it came to the key without a pointer pressing it
 * (Tab, a script) or a key was pressed on the key, and no pointer has pressed the key since. This is read from the
 * key's own events: the planner has one owner of the keyboard (lib/planner-keys.ts) and no other file listens.
 */
function UndoBeside({ notice, mobile, disabled }: { readonly notice: number; readonly mobile: boolean; readonly disabled: boolean }): ReactElement {
  const key = useRef<HTMLButtonElement>(null);
  /** A pointer is on the key, and the keyboard is on it. */
  const on = useRef({ pointer: false, keyboard: false });
  /** A pointer is down on the key; the keyboard is in use on it; the key that is down on it, if one is. */
  const how = useRef<{ pointerDown: boolean; keyboardInUse: boolean; keyHeld: string | null }>({ pointerDown: false, keyboardInUse: false, keyHeld: null });
  /** The line waits while either is on the key, and has its few seconds again when neither is. */
  const settle = (): void => {
    const store = usePlacementNoticeStore.getState();
    if (on.current.pointer || on.current.keyboard) store.hold(notice);
    else store.release(notice);
  };
  // Runs as the key leaves the page, while the keyboard may still be on it.
  useLayoutEffect(() => {
    const leaving = key.current;
    return () => {
      // With a pointer or the keyboard on it as it goes, no leave or blur will come to start the few seconds again.
      usePlacementNoticeStore.getState().release(notice);
      if (leaving !== null && leaving === document.activeElement && how.current.keyboardInUse) whenNoKeyIsHeld(how.current.keyHeld, () => { handKeyboardOn(() => afterTheReceipt(mobile)); });
    };
  }, [notice, mobile]);
  return (
    <button ref={key} type="button" className="placement-notice__undo" disabled={disabled}
      onPointerEnter={() => { on.current.pointer = true; settle(); }}
      onPointerLeave={() => { on.current.pointer = false; settle(); }}
      onPointerDown={() => { how.current = { pointerDown: true, keyboardInUse: false, keyHeld: null }; }}
      onKeyDown={(event) => { how.current.keyboardInUse = true; how.current.keyHeld = event.key; }}
      onKeyUp={() => { how.current.keyHeld = null; }}
      onFocus={() => { on.current.keyboard = true; how.current.keyboardInUse = !how.current.pointerDown; settle(); }}
      onBlur={() => {
        // The window losing the keyboard blurs the key too, and gives it back when the person returns: nothing changes.
        if (!document.hasFocus()) return;
        on.current.keyboard = false;
        how.current = { pointerDown: false, keyboardInUse: false, keyHeld: null };
        settle();
      }}
      onClick={() => { useEditorStore.getState().undo(); }}>
      Undo
    </button>
  );
}

/**
 * The last change made: the top of the undo timeline, by its number and the epoch it was made in, and by how many
 * pieces it added, removed and changed. The number alone comes round again (after an Undo, and when the timeline is
 * replaced whole); the epoch only ever grows. It is the same all through a drag, whose frames join one step. The
 * counts only fall when a colleague's save takes a piece out of the step, which leaves the step's number and epoch as
 * they were: its Undo would then bring back fewer pieces than the receipt names.
 */
function lastChangeOf(state: { readonly history: { readonly past: readonly { readonly seq: number; readonly epoch: number; readonly added: readonly unknown[]; readonly removed: readonly unknown[]; readonly updated: readonly unknown[] }[] } }): string | null {
  const top = state.history.past.at(-1);
  return top === undefined ? null : `${String(top.seq)}:${String(top.epoch)}:${String(top.added.length)}.${String(top.removed.length)}.${String(top.updated.length)}`;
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
  // Measured again for each line that comes: a longer line after a shorter one is in a different place.
  useLayoutEffect(() => {
    const node = region.current;
    if (!standsWithAKey || node === null) return undefined;
    const boxes = (selector: string): readonly DOMRect[] => [...document.querySelectorAll<HTMLElement>(selector)]
      .map((one) => one.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0);
    const place = (): void => {
      node.style.removeProperty("margin-bottom");
      node.style.removeProperty("margin-left");
      node.style.removeProperty("max-width");
      const own = node.getBoundingClientRect();
      // The ribbon is stood above where there is room above it for the line, on a tall window or with the dock folded
      // as well as open; where it hangs from the top of a narrow window there is none.
      const roomAbove = (box: DOMRect): boolean => box.top - own.height - CLEAR_BY >= ROOM_BEGINS_AT;
      const tops = [...boxes(FOOT_OF_THE_ROOM).map((box) => box.top), ...boxes(BOOKING_RIBBON).filter(roomAbove).map((box) => box.top)];
      const lift = tops.length === 0 ? 0 : Math.max(0, Math.ceil(own.bottom - (Math.min(...tops) - CLEAR_BY)));
      if (lift > 0) node.style.marginBottom = `${String(lift)}px`;
      const middle = (own.left + own.right) / 2;
      const inItsBand = (box: DOMRect): boolean => box.bottom > own.top - lift && box.top < own.bottom - lift;
      /**
       * The line in the room between `lo` and `hi`, as near its own middle as it can stand: its words wrap sooner
       * where there is less, its key keeping its size. Returns where it stands.
       */
      const stand = (lo: number, hi: number): { readonly left: number; readonly right: number } => {
        const room = hi - lo;
        const width = Math.min(own.width, Math.max(room, NARROWEST_LINE));
        const centre = room < width ? (lo + hi) / 2 : Math.min(Math.max(middle, lo + width / 2), hi - width / 2);
        if (width < own.width) node.style.maxWidth = `${String(Math.floor(width))}px`;
        if (Math.round(centre - middle) !== 0) node.style.marginLeft = `${String(Math.round(centre - middle))}px`;
        return { left: centre - width / 2, right: centre + width / 2 };
      };
      // Between the columns that reach its band, those on the left of its middle and those on the right.
      let from = -Infinity;
      let to = Infinity;
      for (const side of boxes(SIDES_OF_THE_ROOM)) {
        if (!inItsBand(side)) continue;
        if (side.right <= middle) from = Math.max(from, side.right + CLEAR_BY);
        else if (side.left >= middle) to = Math.min(to, side.left - CLEAR_BY);
      }
      const stands = stand(from, to);
      // A panel open over the room can lie over where it stands: the line moves to the room beside it that is nearest its
      // own middle, if there is room worth moving to, and if there is none it stays between the columns, over the
      // panel and above it (PlacementNotice.css).
      const panels = boxes(OPEN_PANELS).filter(inItsBand).sort((one, other) => one.left - other.left);
      if (!panels.some((box) => box.left < stands.right && box.right > stands.left)) return;
      const edge = Math.min(to, window.innerWidth - CLEAR_BY);
      const rooms: (readonly [number, number])[] = [];
      let cursor = Math.max(from, CLEAR_BY);
      for (const box of panels) {
        if (box.left - CLEAR_BY > cursor) rooms.push([cursor, Math.min(box.left - CLEAR_BY, edge)]);
        cursor = Math.max(cursor, box.right + CLEAR_BY);
      }
      if (edge > cursor) rooms.push([cursor, edge]);
      const worth = rooms.filter(([lo, hi]) => hi - lo >= Math.min(own.width, WORTH_MOVING_FOR));
      const away = ([lo, hi]: readonly [number, number]): number => {
        const width = Math.min(own.width, hi - lo);
        return Math.abs(Math.min(Math.max(middle, lo + width / 2), hi - width / 2) - middle);
      };
      const nearest = worth.sort((one, other) => away(one) - away(other))[0];
      if (nearest === undefined) return;
      node.style.removeProperty("max-width");
      node.style.removeProperty("margin-left");
      stand(nearest[0], nearest[1]);
    };
    place();
    window.addEventListener("resize", place);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    for (const one of document.querySelectorAll(`${FOOT_OF_THE_ROOM}, ${DOCK_AT_THE_FOOT}, ${OPEN_PANELS}, ${BOOKING_RIBBON_ANY}`)) observer?.observe(one);
    return () => {
      window.removeEventListener("resize", place);
      observer?.disconnect();
      node.style.removeProperty("margin-bottom");
      node.style.removeProperty("margin-left");
      node.style.removeProperty("max-width");
    };
  }, [standsWithAKey, id]);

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
          {undoable && <UndoBeside notice={notice.id} mobile={mobile} disabled={previewing} />}
        </p>
      )}
    </div>
  );
}
