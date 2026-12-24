import {
  useCallback,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import {
  TWIN_ENQUIRE_LABEL,
  TWIN_ENQUIRE_LOAD_FAILED,
  TWIN_ENQUIRE_OPENING,
  TWIN_FULLSCREEN_ENTER,
  TWIN_FULLSCREEN_EXIT,
  TWIN_SHARE_COPIED,
  TWIN_SHARE_LABEL,
  twinEnquireAria,
} from "./twin-copy.js";
import { ActivityIndicator } from "../components/shared/Activity.js";
import { useFullscreen } from "./useFullscreen.js";
import {
  EMPTY_TWIN_ENQUIRY_DRAFT,
  TWIN_ENQUIRY_DRAFT_KEPT_MS,
  sameTwinEnquiryDraft,
  unansweredTwinEnquiries,
  type TwinEnquiryDraft,
  type TwinRefusedBefore,
} from "./enquiry-draft.js";

// -----------------------------------------------------------------------------
// TwinViewerControls — the right-edge utility rail (finding [2]/[4]/[5]).
//
// One governed cluster so nothing can collide with the label / mode / surface /
// disclosure / minimap / coach: a flex column below the mode+surface stack.
// Enquire (the only gold-filled HUD element) is the way OUT of the walkthrough
// into the venue's real planning + enquiry funnel — the twin is no longer a
// dead-end. Share prefers the native sheet, falls back to the clipboard, and
// announces "Link copied" in a polite live region (not colour alone). Fullscreen
// is shown only where the Fullscreen API exists (never a no-op button). The rail
// itself is pointer-events:none so its dead gaps stay click-through to travel;
// only the controls take the pointer.
// -----------------------------------------------------------------------------

type EnquiryModal = typeof import("./TwinEnquiryModal.js").TwinEnquiryModal;

// The enquiry form, with the focus trap, planner keys and configurations client
// it brings, loads only when a visitor reaches for Enquire: none of it belongs
// on the twin's first load (its byte budget, e2e/twin-performance). One load is
// shared; a failed one is forgotten so the next press tries again.
let enquiryModalLoad: Promise<EnquiryModal> | null = null;

function loadEnquiryModal(): Promise<EnquiryModal> {
  if (enquiryModalLoad === null) {
    const load = import("./TwinEnquiryModal.js").then((module) => module.TwinEnquiryModal);
    enquiryModalLoad = load;
    load.catch(() => {
      if (enquiryModalLoad === load) enquiryModalLoad = null;
    });
  }
  return enquiryModalLoad;
}

/** How long the share button shows its "copied" check before reverting. */
const COPIED_REVERT_MS = 1600;

type ShareOutcome = "shared" | "copied" | "failed";

/** Prefer the OS share sheet (mobile); otherwise copy the link. Never throws. */
async function shareOrCopyLink(url: string): Promise<ShareOutcome> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ url });
      return "shared";
    } catch {
      // Cancelled or unsupported payload — fall through to the clipboard.
    }
  }
  const clipboard =
    typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (clipboard !== undefined && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(url);
      return "copied";
    } catch {
      return "failed";
    }
  }
  return "failed";
}

export interface TwinViewerControlsProps {
  readonly venueName: string;
  /** The element to take fullscreen — the viewer root (canvas + HUD). */
  readonly viewerRef: RefObject<HTMLDivElement | null>;
  /** Mints the link to share — the viewer passes the exact-view (?look=)
   *  builder so the recipient lands standing where the sender stood.
   *  Defaults to the plain location for callers without one. */
  readonly shareUrl?: () => string;
}

export function TwinViewerControls({
  venueName,
  viewerRef,
  shareUrl,
}: TwinViewerControlsProps): ReactElement {
  const fullscreen = useFullscreen(viewerRef);
  const [copied, setCopied] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [enquireOpen, setEnquireOpen] = useState(false);
  const [EnquiryForm, setEnquiryForm] = useState<EnquiryModal | null>(null);
  const [enquiryLoading, setEnquiryLoading] = useState(false);
  // What the guest has typed, held here so closing the form keeps it until a
  // send succeeds, for ten minutes. Memory only, never storage (enquiry-draft.ts).
  const [enquiryDraft, setEnquiryDraft] = useState<TwinEnquiryDraft>(EMPTY_TWIN_ENQUIRY_DRAFT);
  /** When the form was put away; null while it is open, and before the first time. */
  const enquiryPutAwayAt = useRef<number | null>(null);
  /** An enquiry arrived that no form has said, the last one sent or an earlier
   *  one: the form open now, or the next one, says it, and then it is let go.
   *  Said again later, it would be read as the answer to whatever was sent since. */
  const [arrivedUnsaid, setArrivedUnsaid] = useState<"last" | "earlier" | null>(null);
  /** Why the latest send was refused, when that came after its form was closed:
   *  the form open now, or the next one, says it, and then it is let go. */
  const [refusedUnsaid, setRefusedUnsaid] = useState<TwinRefusedBefore | null>(null);
  const revertTimer = useRef<number | null>(null);

  const onShare = useCallback((): void => {
    const url = shareUrl !== undefined ? shareUrl() : window.location.href;
    void shareOrCopyLink(url).then((outcome) => {
      if (outcome !== "copied") {
        // "shared" carries the OS sheet's own confirmation; "failed" stays quiet.
        return;
      }
      setCopied(true);
      setAnnounce(TWIN_SHARE_COPIED);
      if (revertTimer.current !== null) {
        window.clearTimeout(revertTimer.current);
      }
      revertTimer.current = window.setTimeout(() => {
        setCopied(false);
        setAnnounce("");
      }, COPIED_REVERT_MS);
    });
  }, [shareUrl]);

  const onEnquire = useCallback((): void => {
    if (EnquiryForm !== null) {
      const putAwayAt = enquiryPutAwayAt.current;
      if (putAwayAt !== null && Date.now() - putAwayAt >= TWIN_ENQUIRY_DRAFT_KEPT_MS) {
        setEnquiryDraft(EMPTY_TWIN_ENQUIRY_DRAFT);
        // What became of a send goes with the words that were sent.
        setArrivedUnsaid(null);
        setRefusedUnsaid(null);
        unansweredTwinEnquiries.clear();
      }
      enquiryPutAwayAt.current = null;
      setEnquireOpen(true);
      return;
    }
    if (enquiryLoading) return;
    setEnquiryLoading(true);
    setAnnounce(TWIN_ENQUIRE_OPENING);
    loadEnquiryModal().then(
      (form) => {
        // A component is a function: hand it to state as a value, not an updater.
        setEnquiryForm(() => form);
        setEnquiryLoading(false);
        setAnnounce("");
        setEnquireOpen(true);
      },
      () => {
        setEnquiryLoading(false);
        setAnnounce(TWIN_ENQUIRE_LOAD_FAILED);
      },
    );
  }, [EnquiryForm, enquiryLoading]);

  // Reaching for the button starts the load, so a click usually finds it ready.
  const warmEnquiry = useCallback((): void => {
    void loadEnquiryModal().catch(() => undefined);
  }, []);

  return (
    <>
      {enquireOpen && EnquiryForm !== null && (
        <EnquiryForm
          venueName={venueName}
          draft={enquiryDraft}
          onDraftChange={setEnquiryDraft}
          arrivedBefore={arrivedUnsaid}
          refusedBefore={refusedUnsaid}
          onRefused={setRefusedUnsaid}
          onSent={(sent, unsaid) => {
            // What was changed since that Send has not been sent: it is kept.
            setEnquiryDraft((typed) =>
              sameTwinEnquiryDraft(typed, sent) ? EMPTY_TWIN_ENQUIRY_DRAFT : typed,
            );
            // Once the last one is in, an earlier one's arrival adds nothing.
            if (unsaid !== null) setArrivedUnsaid((before) => (before === "last" ? before : unsaid));
          }}
          onClose={() => {
            enquiryPutAwayAt.current = Date.now();
            setArrivedUnsaid(null);
            setRefusedUnsaid(null);
            setEnquireOpen(false);
          }}
        />
      )}
      <div className="vv-twin-controls">
        <button
          type="button"
          className="vv-twin-enquire"
          aria-label={twinEnquireAria(venueName)}
          aria-haspopup="dialog"
          aria-busy={enquiryLoading}
          onPointerEnter={warmEnquiry}
          onFocus={warmEnquiry}
          onClick={onEnquire}
        >
          {enquiryLoading ? (
            <ActivityIndicator size={14} />
          ) : (
            <svg
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden
            >
              <path d="M22 2 11 13M22 2l-7 20-4-9-9-4Z" />
            </svg>
          )}
          {TWIN_ENQUIRE_LABEL}
        </button>

      <button
        type="button"
        className="vv-twin-utility-btn"
        onClick={onShare}
        aria-label={TWIN_SHARE_LABEL}
      >
        {copied ? (
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        ) : (
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden
          >
            <path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" />
            <path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" />
          </svg>
        )}
      </button>

      {fullscreen.supported && (
        <button
          type="button"
          className="vv-twin-utility-btn vv-twin-fullscreen"
          onClick={fullscreen.toggle}
          aria-label={
            fullscreen.isFullscreen ? TWIN_FULLSCREEN_EXIT : TWIN_FULLSCREEN_ENTER
          }
          aria-pressed={fullscreen.isFullscreen}
        >
          {fullscreen.isFullscreen ? (
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden
            >
              <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
            </svg>
          ) : (
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden
            >
              <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
            </svg>
          )}
        </button>
      )}

        <p
          className="vv-sr-only"
          aria-live="polite"
          data-testid="twin-share-status"
        >
          {announce}
        </p>
      </div>
    </>
  );
}
