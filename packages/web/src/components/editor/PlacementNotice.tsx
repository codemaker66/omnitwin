import { useEffect, useRef, useState, type ReactElement } from "react";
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
// A receipt that one Undo takes back has that Undo beside it, for as long as
// what it tells of is the last change made: after another, the same press
// would take back that one instead.
//
// The new chrome says the same lines in its receipt above the dock
// (planner-chrome/Receipt.tsx), not here.
// ---------------------------------------------------------------------------

export function PlacementNotice({ mobile = false }: { readonly mobile?: boolean }): ReactElement {
  const notice = usePlacementNoticeStore((state) => state.notice);
  const dismiss = usePlacementNoticeStore((state) => state.dismiss);
  const selectedItemId = useCatalogueStore((state) => state.selectedItemId);
  const lastChange = useEditorStore((state) => state.history.past.at(-1)?.seq ?? null);
  const previewing = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  // The change each receipt tells of is the last one made as it is posted.
  const [toldOf, setToldOf] = useState({ notice: notice?.id ?? null, change: lastChange });
  if (toldOf.notice !== (notice?.id ?? null)) setToldOf({ notice: notice?.id ?? null, change: lastChange });
  const undoable = notice?.undo === true && lastChange !== null && lastChange === toldOf.change;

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

  return (
    <div
      className={mobile ? "placement-notice is-mobile" : "placement-notice"}
      role="status"
      aria-live="polite"
      data-testid="placement-notice-region"
    >
      {inPage && notice !== null && (
        <p key={notice.id} className={undoable ? "placement-notice__line has-undo" : "placement-notice__line"} data-testid="placement-notice">
          {undoable ? <span>{notice.text}</span> : notice.text}
          {undoable && (
            <button type="button" className="placement-notice__undo" disabled={previewing}
              onClick={() => { useEditorStore.getState().undo(); dismiss(notice.id); }}>
              Undo
            </button>
          )}
        </p>
      )}
    </div>
  );
}
