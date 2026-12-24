import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactElement,
  type WheelEvent,
} from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Clock3,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import {
  type RoomLayoutTimelineFrame,
  type RoomLayoutTimelineResponse,
  type RoomLayoutTimelineScope,
} from "../../../api/room-layout-timeline.js";
import { RoomLayoutTimelineLocalDateSchema } from "@omnitwin/types";
import { useSearchParams } from "react-router-dom";
import { useEditorStore } from "../../../stores/editor-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { stepSpring, isSpringSettled, type SpringState } from "../../../lib/springs.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useChromePresenceStore } from "../../../stores/chrome-presence-store.js";
import {
  registerLayoutTimelinePreviewExit,
  useLayoutTimelinePreviewStore,
} from "../../../stores/layout-timeline-preview-store.js";
import type { LayoutTimelinePreviewFrameMetadata } from "../../../stores/layout-timeline-preview-store.js";
import { useRoomLayoutTimeline } from "../../../hooks/use-room-layout-timeline.js";
import { useLinkedEvent } from "../../../hooks/use-linked-event.js";
import { useMediaQuery } from "../../../hooks/use-media-query.js";
import {
  placedItemsFromCanonicalSnapshot,
} from "../../../lib/layout-timeline.js";
import { frozenRoomEnvelopesMatch } from "../../../lib/frozen-layout-room.js";
import { statedGuestCount } from "../../../lib/stated-guest-count.js";
import { usePlannerKeyBindings, type KeyChord } from "../../../lib/planner-keys.js";
import {
  activeTimelineFrameIndexAtTime,
  adjacentAvailableFrameIndex,
  availableFrameCursorAtTime,
  availableFrameSegment,
  availableFrameIndices,
  layoutMetricsFromSnapshot,
  layoutTimelineTicks,
  linkedEventTimelineAnchorMs,
  shiftTimelineAnchorDate,
  timelineScopeAnchorDateAt,
  timelineDisplayRange,
  timelineFramesAllowSpatialMorph,
  timelinePhaseBlocks,
  timePositionPercent,
  type LayoutTimelineMetrics,
} from "../../../lib/room-layout-timeline-ui.js";
import {
  boardRange,
  formatWallTime,
  rangeTitle,
  type BoardRange,
} from "../../../pages/diary/lib/board-time.js";
import { LayoutPlanThumbnail } from "./LayoutPlanThumbnail.js";
import { focusCrestQuietly } from "./CrestLabel.js";
import {
  canFreezePhaseLayoutForVenue,
  PhaseLayoutSnapshotAction,
} from "./PhaseLayoutSnapshotAction.js";

/** Keep deep links on the API's semantic calendar-date contract. */
export function isValidTimelineDeepLinkDate(value: string | null): value is string {
  return value !== null && RoomLayoutTimelineLocalDateSchema.safeParse(value).success;
}

type TimelineScope = RoomLayoutTimelineScope;

const FULL_PLAYBACK_MS = 20_000;
/** The spring's hard settle bound: motion never exceeds this, so a paused
 *  tab or a giant frame gap lands cleanly instead of replaying. */
const KEYFRAME_SPRING_MAX_MS = 900;

/** How long a freeze that was saved stays said in the bar's own line. One that was not stays until it is acted on. */
const SAVED_NEWS_MS = 8_000;
export const MAX_MOUNTED_TIMELINE_THUMBNAILS = 7;
const EMPTY_FRAMES: readonly RoomLayoutTimelineFrame[] = [];
/** Said on the stage while a preview waits on a range being read. */
const OPENING_TIMELINE = "Opening the room's timeline…";
const TIMELINE_NOT_LOADED = "The requested room timeline could not be loaded.";
const SIGN_IN_TO_VIEW = "Sign in to view the room schedule.";

/** A linked phase the range read does not hold: removed, moved, or another room's. */
function linkedPhaseNotHereMessage(scope: TimelineScope): string {
  return `This phase is not in this room's timeline for ${scope === "day" ? "this day" : "this week"}.`;
}

export function shouldMountTimelineThumbnail(
  index: number,
  activeIndex: number,
): boolean {
  const radius = Math.floor(MAX_MOUNTED_TIMELINE_THUMBNAILS / 2);
  return Math.abs(index - activeIndex) <= radius;
}

export function timelinePhaseDensityClass(widthPercent: number, laneCount = 1): string {
  if (widthPercent < 4) return " is-micro";
  if (widthPercent < 10 || laneCount > 1) return " is-compact";
  return "";
}

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function availablePayload(frame: RoomLayoutTimelineFrame | undefined) {
  return frame?.keyframe.state === "available"
    ? frame.keyframe.payload
    : null;
}

function frameItems(frame: RoomLayoutTimelineFrame | undefined) {
  const payload = availablePayload(frame);
  return payload === null ? null : placedItemsFromCanonicalSnapshot(payload);
}

function previewFrameMetadata(
  frame: RoomLayoutTimelineFrame,
): LayoutTimelinePreviewFrameMetadata {
  return {
    id: frame.id,
    eventId: frame.eventId,
    eventName: frame.eventName,
    phaseId: frame.phaseId,
    phaseName: frame.phaseName,
    startsAt: frame.startsAt,
    endsAt: frame.endsAt,
    venueRuntime: frame.keyframe.state === "available"
      ? frame.keyframe.payload.venueRuntime
      : null,
  };
}

function framesAllowFrozenSpatialMorph(
  frames: readonly RoomLayoutTimelineFrame[],
  fromIndex: number,
  toIndex: number,
): boolean {
  const from = frames[fromIndex];
  const to = frames[toIndex];
  if (
    from?.keyframe.state !== "available"
    || to?.keyframe.state !== "available"
  ) return false;
  return timelineFramesAllowSpatialMorph(frames, fromIndex, toIndex)
    && frozenRoomEnvelopesMatch(
      from.keyframe.payload.venueRuntime,
      to.keyframe.payload.venueRuntime,
    );
}

function frameTime(frame: RoomLayoutTimelineFrame, timeZone: string): string {
  return `${formatWallTime(Date.parse(frame.startsAt), timeZone)}–${formatWallTime(Date.parse(frame.endsAt), timeZone)}`;
}

function frameStateLabel(frame: RoomLayoutTimelineFrame): string {
  if (frame.keyframe.state === "available") {
    return "Frozen layout";
  }
  if (frame.keyframe.state === "invalid") return "Saved layout invalid";
  return frame.keyframe.reason === "room_flip_gap" ? "Room flip gap" : "No saved layout";
}

/**
 * Why a phase has no layout to show, in the planner's own words, chosen by the
 * reason the timeline gives. Never the timeline's own wording, which speaks of
 * snapshots, lineage and digests.
 */
function unavailableFrameWords(frame: RoomLayoutTimelineFrame): string {
  const keyframe = frame.keyframe;
  if (keyframe.state === "available") return "This phase's frozen layout could not be drawn.";
  if (keyframe.state === "missing") {
    return keyframe.reason === "room_flip_gap"
      ? "This is the room's turnaround between phases."
      : "No layout has been frozen for this phase.";
  }
  // Only a layout whose state reads frozen goes on to the checks after it.
  return keyframe.reason === "snapshot_not_frozen" || keyframe.reason === "snapshot_status_invalid"
    ? "This phase's layout has not been frozen."
    : "This phase's frozen layout did not pass its checks.";
}

function frameLifecycleClass(frame: RoomLayoutTimelineFrame): string {
  return frame.keyframe.state === "available" ? ` is-${frame.keyframe.snapshotStatus}` : "";
}

function timelineValueText(
  atMs: number,
  frames: readonly RoomLayoutTimelineFrame[],
  timeZone: string,
): string {
  const time = formatWallTime(atMs, timeZone);
  const activeIndex = activeTimelineFrameIndexAtTime(frames, atMs);
  const frame = activeIndex === null ? undefined : frames[activeIndex];
  if (frame !== undefined) {
    return `${time} · ${frame.eventName} · ${frame.phaseName} · ${frameStateLabel(frame)}`;
  }
  const previous = [...frames]
    .filter((candidate) => Date.parse(candidate.endsAt) <= atMs)
    .sort((left, right) => Date.parse(right.endsAt) - Date.parse(left.endsAt))[0];
  const next = [...frames]
    .filter((candidate) => Date.parse(candidate.startsAt) > atMs)
    .sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt))[0];
  if (previous !== undefined && next !== undefined) {
    return `${time} · Schedule gap between ${previous.phaseName} and ${next.phaseName}`;
  }
  if (next !== undefined) return `${time} · Schedule gap before ${next.phaseName}`;
  if (previous !== undefined) return `${time} · Schedule gap after ${previous.phaseName}`;
  return `${time} · No scheduled phase`;
}

function metricsForFrame(frame: RoomLayoutTimelineFrame | undefined): LayoutTimelineMetrics | null {
  const payload = availablePayload(frame);
  return payload === null ? null : layoutMetricsFromSnapshot(payload);
}

function numericText(value: number | null): string {
  return value === null ? "—" : new Intl.NumberFormat("en-GB").format(value);
}

function revenueText(frame: RoomLayoutTimelineFrame | undefined): string {
  if (frame === undefined || frame.figures.revenue.state === "unavailable") return "Unavailable";
  if (frame.figures.revenue.state === "restricted") return "Restricted";
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: frame.figures.revenue.scenario.currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(frame.figures.revenue.scenario.estimatedRevenueMinor / 100);
}

/** The phase's guests are the event's own count and nobody has stated one. */
function guestsUnstated(frame: RoomLayoutTimelineFrame): boolean {
  return frame.figures.guests.source === "event" && statedGuestCount(frame.figures.guests.value) === null;
}

function capacityText(frame: RoomLayoutTimelineFrame | undefined): string {
  if (frame === undefined || frame.figures.seatedCapacity.state === "unavailable") return "Unavailable";
  return numericText(frame.figures.seatedCapacity.value);
}

function figureDetail(frame: RoomLayoutTimelineFrame | undefined, figure: "guests" | "capacity" | "staffing" | "revenue"): string | undefined {
  if (frame === undefined) return undefined;
  if (figure === "guests") return `Source: ${frame.figures.guests.source.replaceAll("_", " ")}.`;
  if (figure === "capacity") {
    return frame.figures.seatedCapacity.state === "available"
      ? `Frozen snapshot capacity from ${frame.figures.seatedCapacity.basis.replaceAll("_", " ")}.`
      : `Capacity unavailable: ${frame.figures.seatedCapacity.reason.replaceAll("_", " ")}.`;
  }
  if (figure === "staffing") return `${frame.figures.staffing.staffConflictsLabel}. No staffing headcount is asserted.`;
  if (frame.figures.revenue.state === "available") return frame.figures.revenue.disclosure;
  if (frame.figures.revenue.state === "restricted") {
    return "Commercial access is required to view this planning estimate.";
  }
  return `Revenue unavailable: ${frame.figures.revenue.reason.replaceAll("_", " ")}.`;
}

interface MetricChipProps {
  readonly label: string;
  readonly value: string;
  readonly detail?: string;
  readonly secondary?: boolean;
}

function MetricChip({ label, value, detail, secondary = false }: MetricChipProps): ReactElement {
  return (
    <span
      className={`layout-metric${secondary ? " is-secondary" : ""}`}
      aria-label={`${label}: ${value}`}
      aria-description={detail}
      title={detail}
    >
      <span className="layout-metric__label">{label}</span>
      <span className="layout-metric__reel" aria-hidden="true">
        <span key={value} className="layout-metric__value">{value}</span>
      </span>
    </span>
  );
}

interface RangeControlsProps {
  readonly scope: TimelineScope;
  readonly range: BoardRange;
  readonly onScope: (scope: TimelineScope) => void;
  readonly onShift: (direction: -1 | 1) => void;
  readonly showJumpToEvent: boolean;
  readonly eventAnchorError: boolean;
  readonly onJumpToEvent: () => void;
  readonly timeZone: string;
}

function RangeControls({
  scope,
  range,
  onScope,
  onShift,
  showJumpToEvent,
  eventAnchorError,
  onJumpToEvent,
  timeZone,
}: RangeControlsProps): ReactElement {
  return (
    <div className="layout-range-controls">
      <div className="layout-scope" aria-label="Timeline range">
        {(["day", "week"] as const).map((option) => (
          <button
            key={option}
            type="button"
            className={scope === option ? "is-active" : ""}
            aria-pressed={scope === option}
            onClick={() => { onScope(option); }}
          >
            {option === "day" ? "Day" : "Week"}
          </button>
        ))}
      </div>
      <button type="button" className="layout-icon-button" aria-label={`Previous ${scope}`} onClick={() => { onShift(-1); }}>
        <ChevronLeft size={15} aria-hidden="true" />
      </button>
      <span className="layout-range-title"><CalendarDays size={13} aria-hidden="true" />{rangeTitle(range, timeZone)}</span>
      <button type="button" className="layout-icon-button" aria-label={`Next ${scope}`} onClick={() => { onShift(1); }}>
        <ChevronRight size={15} aria-hidden="true" />
      </button>
      {showJumpToEvent ? (
        <button type="button" className="layout-jump-event" onClick={onJumpToEvent}>Jump to event</button>
      ) : null}
      {eventAnchorError ? <span className="layout-event-anchor-error">Event date unavailable</span> : null}
    </div>
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable
    || ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(target.tagName)
    || target.closest("[role='button'], [role='link']") !== null;
}

/** The timeline's keys answer whatever modifiers are held, as they always have. */
function timelineChords(chord: KeyChord): KeyChord[] {
  const loose: KeyChord = { ...chord, shift: "any", alt: "any" };
  return [loose, { ...loose, mod: true }];
}

/** A phone's or tablet's way back, as the chrome's own fallback names it: its top bar's first control that can be used. */
const PHONE_TOP_BAR_CONTROL = '[data-testid="mobile-planner-topbar"] button:not(:disabled)';

/**
 * Where focus goes when the way out that held it has gone with the preview.
 * Decided from the chrome's own state, not from what is drawn: a bar folded
 * away is hidden only after its fold's delay, so it can still look visible
 * now. The timeline's bar, where it stays in sight; on a screen whose tools
 * are hidden, the crest, the one mark left there; with the bottom bar folded,
 * its spine, which brings the bar back; with no timeline left to show, the
 * crest, or the left spine where the crest is folded away with its dock, or,
 * on a phone or tablet, which has neither, its top bar.
 */
function focusAfterPreviewExit(doc: Document, dock: HTMLElement | null): void {
  const { cleared, folded } = useChromePresenceStore.getState();
  const crest = doc.querySelector<HTMLElement>("[data-planner-crest]");
  // The fold's own controls, as ChromeFold names them; the desk alone has them.
  const bottomSpine = doc.getElementById("chrome-spine-bottom");
  const leftSpine = doc.getElementById("chrome-spine-left");
  let target: HTMLElement | null;
  if (cleared) target = crest;
  else if (dock !== null) target = folded.bottom && bottomSpine !== null ? bottomSpine : dock;
  else target = folded.left && leftSpine !== null ? leftSpine : crest ?? doc.querySelector<HTMLElement>(PHONE_TOP_BAR_CONTROL);
  if (target === null) return;
  if (target === crest) focusCrestQuietly(target);
  else target.focus({ preventScroll: true });
}

/** The phase the bar was on when a freeze was saved, while the timeline is read again to show it and after. */
interface FrozenReadBack {
  /** The room, plan and range the bar was on. */
  readonly rangeKey: string;
  readonly eventId: string;
  readonly phaseId: string;
  readonly phaseName: string;
  /** The read in hand when the freeze was saved; the read back is any other. */
  readonly readBefore: RoomLayoutTimelineResponse | null;
  /** The read back is in hand. */
  readonly landed: boolean;
}

/** What came of a freeze that its own action was no longer there to say: a preview had opened, the plan had changed,
 *  or the bar had moved to another day. */
interface FreezeNews {
  /** The room and plan it was pressed in. On another's bar it is not said. */
  readonly contextKey: string;
  readonly phaseName: string;
  /** Null from the press on, so that the words arrive in a region already there. */
  readonly words: string | null;
  readonly failed: boolean;
}

/** What the stage beside the bar holds, so the bar never contradicts it. */
interface CompactPreview {
  readonly active: boolean;
  /** The timeline frame the stage shows (its layout, or word that it has none); null for none. */
  readonly shownFrameId: string | null;
  /** A link's phase the range does not hold. */
  readonly missingPhase: boolean;
  readonly canExpand: boolean;
}

function compactMessage(
  status: "idle" | "loading" | "loaded" | "error" | "sign-in-required",
  frames: readonly RoomLayoutTimelineFrame[],
  hasLinkedEvent: boolean,
  scope: TimelineScope,
  preview: CompactPreview,
): { readonly title: string; readonly detail: string; readonly tone: "neutral" | "error" | "loading" } {
  const period = scope === "day" ? "day" : "week";
  // Beside a link's empty stage: say what is missing, and the way on. Never
  // the day's other phase, which would read as the layout not shown.
  if (preview.missingPhase) {
    return {
      title: `Phase not found ${scope === "day" ? "on this day" : "in this week"}`,
      detail: preview.canExpand
        ? `Open the timeline to choose one of this ${period}'s phases.`
        : "Exit the preview to edit your layout.",
      tone: "neutral",
    };
  }
  if (status === "sign-in-required") {
    // While a preview holds the stage, editing is paused, not open.
    return {
      title: "Sign in to view the room schedule",
      detail: preview.active ? "Your layout is unchanged." : "Your current layout is available to edit.",
      tone: "neutral",
    };
  }
  if (status === "idle") {
    return { title: "Room timeline unavailable", detail: "Open a saved room configuration to load its schedule.", tone: "neutral" };
  }
  if (status === "loading") {
    return { title: OPENING_TIMELINE, detail: "", tone: "loading" };
  }
  if (status === "error") {
    return { title: "Room timeline unavailable", detail: "The schedule could not be loaded. Your current layout is unchanged.", tone: "error" };
  }
  const phaseFrames = frames.filter((frame) => frame.kind === "phase");
  if (phaseFrames.length === 1) {
    const only = phaseFrames[0];
    // The one phase is named only where the stage shows it: not over an empty
    // stage, nor over a room flip a link named, as if its layout were shown.
    if (only === undefined || (preview.active && preview.shownFrameId !== only.id)) {
      return { title: "One phase in this range", detail: "The interactive timeline appears when a second phase is scheduled.", tone: "neutral" };
    }
    return {
      title: `${only.phaseName} · ${frameStateLabel(only)}`,
      detail: "One phase in this range · interactive timeline hidden.",
      tone: only.keyframe.state === "invalid" ? "error" : "neutral",
    };
  }
  return hasLinkedEvent
    ? { title: `No room phases this ${period}`, detail: `The linked event has no room phases in this ${period}. Try another ${period}.`, tone: "neutral" }
    : { title: `No room phases this ${period}`, detail: `Move to another ${period} to browse saved layouts.`, tone: "neutral" };
}

export function RoomLayoutTimelineDock({ initiallyCollapsed = false }: { readonly initiallyCollapsed?: boolean }): ReactElement | null {
  const venueId = useEditorStore((state) => state.venueId);
  const spaceId = useEditorStore((state) => state.spaceId);
  const configurationId = useEditorStore((state) => state.configId);
  const isDirty = useEditorStore((state) => state.isDirty);
  const isPublicPreview = useEditorStore((state) => state.isPublicPreview);
  const user = useAuthStore((state) => state.user);
  const [searchParams, setSearchParams] = useSearchParams();
  const searchParamSignature = searchParams.toString();
  const hasLinkedEvent = (searchParams.get("eventId")?.trim().length ?? 0) > 0;
  const linkedEvent = useLinkedEvent(venueId);
  const linkedEventAnchorMs = useMemo(
    () => linkedEventTimelineAnchorMs(linkedEvent.graph, venueId, spaceId),
    [linkedEvent.graph, spaceId, venueId],
  );
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const narrowViewport = useMediaQuery("(max-width: 640px)");
  const initialTimeZoneRef = useRef(browserTimeZone());
  const initialScopeRef = useRef<TimelineScope>(
    searchParams.get("timelineScope") === "week" ? "week" : "day",
  );
  const initialTimelineDateRef = useRef<string | null>((() => {
    const requested = searchParams.get("timelineDate");
    return isValidTimelineDeepLinkDate(requested) ? requested : null;
  })());
  const hasExplicitTimelineDateRef = useRef(initialTimelineDateRef.current !== null);
  const anchorOriginRef = useRef<"automatic" | "explicit" | "manual" | "linked">(
    initialTimelineDateRef.current === null ? "automatic" : "explicit",
  );
  const [scope, setScope] = useState<TimelineScope>(initialScopeRef.current);
  const [anchorDate, setAnchorDate] = useState(() => {
    if (initialTimelineDateRef.current !== null) return initialTimelineDateRef.current;
    return timelineScopeAnchorDateAt(Date.now(), initialScopeRef.current, initialTimeZoneRef.current);
  });
  const timeline = useRoomLayoutTimeline(venueId, spaceId, { scope, anchorDate });
  const timelineData = timeline.data;
  // The room, range and zone whose automatic day has been read in the venue's
  // zone. State, not a ref: clearing it renders again, so the reconciliation
  // below always runs after it, and the dock never waits on a day that nothing
  // is fetching.
  const [reconciledAutomaticAnchor, setReconciledAutomaticAnchor] = useState<string | null>(null);
  // An automatic anchor is first taken in the browser's zone, and the answer
  // names the venue's. Where the two fall on different days (a browser in UTC
  // from 03:00 to 04:00 in British summer time), that answer is the wrong
  // day's, and the reconciliation below moves to the venue's day. Until then
  // the dock reads as loading and none of that day's phases are shown or can
  // be chosen. Once reconciled, it waits no more (a dock left open past the
  // day's change keeps its day, as before).
  const awaitingVenueDay = timeline.status === "loaded"
    && timelineData !== null
    && anchorOriginRef.current === "automatic"
    && !hasLinkedEvent
    && venueId !== null
    && spaceId !== null
    && reconciledAutomaticAnchor !== `${venueId}:${spaceId}:${scope}:${timelineData.timeZone}`
    && timelineScopeAnchorDateAt(Date.now(), scope, timelineData.timeZone) !== anchorDate;
  const timelineResponseMatchesSelection = timeline.status === "loaded"
    && !awaitingVenueDay
    && timelineData !== null
    && timelineData.venueId === venueId
    && timelineData.spaceId === spaceId
    && timelineData.range.scope === scope
    && timelineData.range.anchorDate === anchorDate;
  // The venue's zone, once any answer for this venue has named it; the
  // browser's stands in only until then. Falling back to the browser's while
  // each range loads moved a linked event's day between the two zones' days
  // and asked for each in turn without end. Adjusted while rendering, so no
  // render shows the zone it replaces.
  const [knownVenueZone, setKnownVenueZone] = useState<{ readonly venueId: string; readonly timeZone: string } | null>(null);
  if (
    timelineData !== null
    && timelineData.venueId === venueId
    && (knownVenueZone?.venueId !== timelineData.venueId || knownVenueZone.timeZone !== timelineData.timeZone)
  ) {
    setKnownVenueZone({ venueId: timelineData.venueId, timeZone: timelineData.timeZone });
  }
  const venueZone = knownVenueZone !== null && knownVenueZone.venueId === venueId ? knownVenueZone.timeZone : null;
  const timeZone = timelineResponseMatchesSelection
    ? timelineData.timeZone
    : venueZone ?? initialTimeZoneRef.current;
  const range = useMemo(
    (): BoardRange => timeline.data === null || !timelineResponseMatchesSelection
      ? boardRange(Date.parse(`${anchorDate}T12:00:00.000Z`), scope, timeZone)
      : {
          view: scope,
          fromMs: Date.parse(timeline.data.range.from),
          toMs: Date.parse(timeline.data.range.to),
        },
    [anchorDate, scope, timeZone, timeline.data, timelineResponseMatchesSelection],
  );
  const frames = timelineResponseMatchesSelection ? timelineData.frames : EMPTY_FRAMES;
  const displayRange = useMemo(
    () => timelineDisplayRange(range, frames, scope),
    [frames, range, scope],
  );
  const phaseCount = useMemo(
    () => frames.filter((frame) => frame.kind === "phase").length,
    [frames],
  );
  const canExpand = timeline.status === "loaded" && phaseCount >= 2;
  const canFreezeCurrentPlan = configurationId !== null
    && !isDirty
    && !isPublicPreview
    && canFreezePhaseLayoutForVenue(user, venueId);
  const availableIndices = useMemo(() => availableFrameIndices(frames), [frames]);
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  const [activeIndex, setActiveIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const previewMode = useLayoutTimelinePreviewStore((state) => state.mode);
  const previewActive = previewMode !== "inactive";
  const previewLoading = useLayoutTimelinePreviewStore((state) => state.isLoading);
  const previewFrameId = useLayoutTimelinePreviewStore((state) => state.activeFrame?.id ?? null);
  const missingPhase = useLayoutTimelinePreviewStore((state) => state.missingPhaseId !== null);
  const selectionAnimationRef = useRef<number | null>(null);
  const playbackAnimationRef = useRef<number | null>(null);
  const previewTimelineAtRef = useRef<(atMs: number) => void>(() => undefined);
  const animationGenerationRef = useRef(0);
  const scrubTransitionRef = useRef<string | null>(null);
  const spaceDownAtRef = useRef<number | null>(null);
  const shortcutContextRef = useRef(false);
  const filmstripRef = useRef<HTMLDivElement>(null);
  const centeredFilmstripFrameRef = useRef<string | null>(null);
  const centeredFilmstripNarrowRef = useRef<boolean | null>(null);
  const dockRef = useRef<HTMLElement>(null);
  const refocusAfterExitRef = useRef(false);
  const sliderRef = useRef<HTMLInputElement>(null);
  const playheadRef = useRef<HTMLSpanElement>(null);
  const cursorRef = useRef(0);
  const playheadMsRef = useRef(displayRange.fromMs);
  const visualFrameIndexRef = useRef(0);
  const requestedInitialPhaseIdRef = useRef(searchParams.get("timelinePhaseId"));
  // Loading room history must not replace the editable saved plan. Only a
  // phase deep link or a deliberate timeline action requests a frozen preview.
  const previewRequestedRef = useRef(requestedInitialPhaseIdRef.current !== null);
  const previewContextKey = `${venueId ?? ""}:${spaceId ?? ""}:${configurationId ?? ""}`;
  const previewContextKeyRef = useRef(previewContextKey);
  // A freeze just saved is read back into the timeline, and that read takes
  // the range's phases away until it lands. The freeze action, its word and
  // the keyboard's place on it stay for the bar's phase meanwhile, through a
  // read that fails as well, until a read lands or the room, plan or range
  // changes. The bar is still on that phase once the read lands, wherever the
  // phase now stands among the others: the next press is for the phase the
  // last one was for, never for the first of the day. Settled while rendering:
  // the read that lands gives the phase its own action back in that same
  // render, so the action stays as it was.
  const freezeRangeKey = `${previewContextKey}~${scope}~${anchorDate}`;
  const [frozenReadBack, setFrozenReadBack] = useState<FrozenReadBack | null>(null);
  const readBackIndex = frozenReadBack === null || frozenReadBack.rangeKey !== freezeRangeKey
    ? -1
    : frames.findIndex((frame) => frame.phaseId === frozenReadBack.phaseId);
  if (frozenReadBack !== null) {
    if (frozenReadBack.rangeKey !== freezeRangeKey) setFrozenReadBack(null);
    else if (!frozenReadBack.landed && timelineResponseMatchesSelection && timelineData !== frozenReadBack.readBefore) {
      setFrozenReadBack({ ...frozenReadBack, landed: true });
      if (!previewActive && readBackIndex >= 0) setActiveIndex(readBackIndex);
    }
  }
  const [freezeNews, setFreezeNews] = useState<FreezeNews | null>(null);
  if (freezeNews !== null && freezeNews.contextKey !== previewContextKey) setFreezeNews(null);
  useEffect(() => {
    if (freezeNews === null || freezeNews.words === null || freezeNews.failed) return;
    const timer = setTimeout(() => { setFreezeNews((said) => said === freezeNews ? null : said); }, SAVED_NEWS_MS);
    return () => { clearTimeout(timer); };
  }, [freezeNews]);
  // The bar's failure news that the stage has already said during a preview,
  // so the bar, taking its voice back when the preview ends, does not say it
  // again as an alert. Kept while the bar's news stays the same.
  const [failureSaidOnStage, setFailureSaidOnStage] = useState<string | null>(null);
  // One auto-engagement per timeline picture. The init layout-effect below
  // re-runs whenever any of its callback deps change identity (every dock
  // render), so without this latch "Exit preview" was immediately undone:
  // the effect re-fired with unchanged data and re-entered the unavailable
  // preview, pinning a phase-bearing room with no frozen snapshots in a
  // permanent editing lock. The key captures everything that should
  // legitimately re-engage the transport: room, range, and each phase's
  // snapshot state (so a freeze refetch re-settles onto the new frame).
  const initialEngageKeyRef = useRef<string | null>(null);
  const lastSearchParamSignatureRef = useRef(searchParamSignature);
  const selfNavigationSignatureRef = useRef<string | null>(null);
  const prePreviewPhaseRef = useRef<{ captured: boolean; phaseId: string | null }>({
    captured: false,
    phaseId: null,
  });
  const autoAnchoredEventZoneRef = useRef<string | null>(null);
  const externalSearchParamChange = searchParamSignature !== lastSearchParamSignatureRef.current
    && selfNavigationSignatureRef.current !== searchParamSignature;
  const externallyRequestedDate = externalSearchParamChange ? searchParams.get("timelineDate") : null;
  const externalDateIsExplicit = isValidTimelineDeepLinkDate(externallyRequestedDate);
  const explicitTimelineDate = hasExplicitTimelineDateRef.current
    || externalDateIsExplicit;
  const effectiveCollapsed = collapsed || !canExpand;
  const activeFrame = frames[activeIndex];
  const metrics = previewMode === "unavailable" ? null : metricsForFrame(activeFrame);
  const ticks = useMemo(
    () => layoutTimelineTicks(displayRange, scope, timeZone),
    [displayRange, scope, timeZone],
  );
  const phaseBlocks = useMemo(
    () => timelinePhaseBlocks(frames, displayRange.fromMs, displayRange.toMs),
    [displayRange.fromMs, displayRange.toMs, frames],
  );
  const linkedEventId = linkedEvent.graph?.event.id;
  const roomAnchorKey = venueId === null || spaceId === null
    ? null
    : `${venueId}:${spaceId}`;
  const linkedEventAnchorKey = linkedEventId === undefined
    ? null
    : `${roomAnchorKey ?? "room-pending"}:${linkedEventId}:${scope}:${timeZone}`;
  const updatePlayhead = useCallback((atMs: number): void => {
    playheadMsRef.current = atMs;
    const slider = sliderRef.current;
    if (slider !== null) {
      slider.value = String(atMs);
      slider.setAttribute("aria-valuetext", timelineValueText(atMs, frames, timeZone));
    }
    const playhead = playheadRef.current;
    if (playhead !== null) {
      playhead.style.left = `${String(timePositionPercent(atMs, displayRange.fromMs, displayRange.toMs))}%`;
    }
  }, [displayRange.fromMs, displayRange.toMs, frames, timeZone]);

  useEffect(() => {
    if (
      linkedEventId === undefined
      || linkedEventAnchorMs === null
      || explicitTimelineDate
      || autoAnchoredEventZoneRef.current === linkedEventAnchorKey
    ) return;
    autoAnchoredEventZoneRef.current = linkedEventAnchorKey;
    anchorOriginRef.current = "linked";
    setAnchorDate(timelineScopeAnchorDateAt(linkedEventAnchorMs, scope, timeZone));
  }, [explicitTimelineDate, linkedEventAnchorKey, linkedEventAnchorMs, linkedEventId, scope, timeZone]);

  useEffect(() => {
    const reconciliationKey = timeline.data === null || roomAnchorKey === null
      ? null
      : `${roomAnchorKey}:${scope}:${timeline.data.timeZone}`;
    if (
      reconciliationKey === null
      || reconciledAutomaticAnchor === reconciliationKey
      || timeline.data === null
      || explicitTimelineDate
      || hasLinkedEvent
    ) return;
    setReconciledAutomaticAnchor(reconciliationKey);
    const venueToday = timelineScopeAnchorDateAt(Date.now(), scope, timeline.data.timeZone);
    if (venueToday !== anchorDate) {
      anchorOriginRef.current = "automatic";
      setAnchorDate(venueToday);
    }
  }, [anchorDate, explicitTimelineDate, hasLinkedEvent, reconciledAutomaticAnchor, roomAnchorKey, scope, timeline.data]);

  const cancelAnimations = useCallback((): number => {
    animationGenerationRef.current += 1;
    if (selectionAnimationRef.current !== null) cancelAnimationFrame(selectionAnimationRef.current);
    if (playbackAnimationRef.current !== null) cancelAnimationFrame(playbackAnimationRef.current);
    selectionAnimationRef.current = null;
    playbackAnimationRef.current = null;
    return animationGenerationRef.current;
  }, []);

  const capturePrePreviewPhase = useCallback((): void => {
    previewRequestedRef.current = true;
    if (prePreviewPhaseRef.current.captured) return;
    prePreviewPhaseRef.current = {
      captured: true,
      phaseId: useCockpitStore.getState().selectedPhaseId,
    };
  }, []);

  const restorePrePreviewPhase = useCallback((): void => {
    if (!prePreviewPhaseRef.current.captured) return;
    const phaseId = prePreviewPhaseRef.current.phaseId;
    prePreviewPhaseRef.current = { captured: false, phaseId: null };
    useCockpitStore.getState().selectPhase(phaseId);
  }, []);

  const settleFrame = useCallback((index: number): boolean => {
    const frame = frames[index];
    const items = frameItems(frame);
    if (frame === undefined || items === null) return false;
    capturePrePreviewPhase();
    useLayoutTimelinePreviewStore.getState().settle(previewFrameMetadata(frame), items);
    useCockpitStore.getState().selectPhase(frame.phaseId);
    setActiveIndex(index);
    visualFrameIndexRef.current = index;
    cursorRef.current = index;
    updatePlayhead(Date.parse(frame.startsAt));
    return true;
  }, [capturePrePreviewPhase, frames, updatePlayhead]);

  const showUnavailableFrame = useCallback((index: number, fallbackMessage?: string): boolean => {
    const frame = frames[index];
    if (frame === undefined) return false;
    capturePrePreviewPhase();
    const message = frame.keyframe.state === "available"
      ? fallbackMessage ?? "The frozen keyframe could not be rendered."
      : unavailableFrameWords(frame);
    useLayoutTimelinePreviewStore.getState().showUnavailable(previewFrameMetadata(frame), message);
    useCockpitStore.getState().selectPhase(frame.phaseId);
    setActiveIndex(index);
    visualFrameIndexRef.current = index;
    cursorRef.current = index;
    updatePlayhead(Date.parse(frame.startsAt));
    return true;
  }, [capturePrePreviewPhase, frames, updatePlayhead]);

  // A link names one phase. When the range read does not hold it, say so and
  // show nothing: never the live room, and never another phase in its place.
  const showLinkedPhaseNotHere = useCallback((phaseId: string): void => {
    capturePrePreviewPhase();
    useLayoutTimelinePreviewStore.getState().showMissingPhase(phaseId, linkedPhaseNotHereMessage(scope));
    useCockpitStore.getState().selectPhase(null);
    setActiveIndex(-1);
    visualFrameIndexRef.current = -1;
    cursorRef.current = -1;
    updatePlayhead(displayRange.fromMs);
  }, [capturePrePreviewPhase, displayRange.fromMs, scope, updatePlayhead]);

  // Leaving a link's missing phase, no phase was chosen in its place. Choose
  // as a plain open of this range does, so the timeline, and the freeze it
  // offers, come back.
  const chooseAsAPlainOpen = useCallback((): void => {
    const index = canExpand ? availableIndices[0] ?? 0 : 0;
    setActiveIndex(index);
    visualFrameIndexRef.current = index;
    cursorRef.current = index;
    const frame = frames[index];
    updatePlayhead(frame === undefined ? displayRange.fromMs : Date.parse(frame.startsAt));
  }, [availableIndices, canExpand, displayRange.fromMs, frames, updatePlayhead]);

  const selectFrame = useCallback((targetIndex: number): void => {
    const targetFrame = frames[targetIndex];
    const targetItems = frameItems(targetFrame);
    if (targetFrame === undefined || targetItems === null) return;
    capturePrePreviewPhase();
    setPlaying(false);
    const generation = cancelAnimations();
    const preview = useLayoutTimelinePreviewStore.getState();
    const previewSourceIndex = preview.activeFrame === null
      ? -1
      : frames.findIndex((frame) => frame.id === preview.activeFrame?.id);
    const fromIndex = previewSourceIndex >= 0 ? previewSourceIndex : activeIndex;
    const fromFrame = frames[fromIndex];
    const fromItems = preview.activeFrame === null ? frameItems(fromFrame) : preview.currentItems;
    if (
      fromFrame === undefined
      || fromItems === null
      || (preview.transition === null && fromFrame.id === targetFrame.id)
    ) {
      settleFrame(targetIndex);
      return;
    }

    useLayoutTimelinePreviewStore.getState().beginTransition({
      fromFrame: previewFrameMetadata(fromFrame),
      toFrame: previewFrameMetadata(targetFrame),
      fromItems,
      toItems: targetItems,
      reducedMotion,
      spatialMorphAllowed: framesAllowFrozenSpatialMorph(frames, fromIndex, targetIndex),
    });
    // House motion law: springs, never tweens (lib/springs.ts header). The
    // ported dock drove progress with a cubic ease-out; the spring keeps the
    // same 0->1 contract but stays interruptible with real velocity, and
    // reduced motion settles in one step (checked here, per the cockpit's
    // CSS-zeroing rule that JS motion must honour itself).
    const spring: SpringState = { value: 0, velocity: 0 };
    const SPRING_CONFIG = { stiffness: 170, damping: 26 };
    let lastNow = performance.now();
    let elapsedMs = 0;
    const fromVisualIndex = activeIndex;
    const fromCursor = cursorRef.current;
    const fromMs = playheadMsRef.current;
    const toMs = Date.parse(targetFrame.startsAt);
    const animate = (now: number): void => {
      if (animationGenerationRef.current !== generation) return;
      const frameMs = now - lastNow;
      const dt = Math.min(frameMs / 1000, 0.25);
      lastNow = now;
      elapsedMs += frameMs;
      if (reducedMotion || elapsedMs >= KEYFRAME_SPRING_MAX_MS) {
        spring.value = 1;
        spring.velocity = 0;
      } else {
        stepSpring(spring, 1, dt, SPRING_CONFIG);
      }
      const eased = Math.min(1, Math.max(0, spring.value));
      const settled = reducedMotion || elapsedMs >= KEYFRAME_SPRING_MAX_MS || isSpringSettled(spring, 1, 0.001);
      useLayoutTimelinePreviewStore.getState().setProgress(settled ? 1 : eased);
      const visualIndex = eased < 0.5 ? fromVisualIndex : targetIndex;
      if (visualFrameIndexRef.current !== visualIndex) {
        visualFrameIndexRef.current = visualIndex;
        setActiveIndex(visualIndex);
        useCockpitStore.getState().selectPhase(
          (eased < 0.5 ? frames[fromVisualIndex] : targetFrame)?.phaseId ?? targetFrame.phaseId,
        );
      }
      cursorRef.current = fromCursor + (targetIndex - fromCursor) * eased;
      updatePlayhead(fromMs + (toMs - fromMs) * eased);
      if (!settled) {
        selectionAnimationRef.current = requestAnimationFrame(animate);
      } else {
        if (animationGenerationRef.current !== generation) return;
        selectionAnimationRef.current = null;
        useLayoutTimelinePreviewStore.getState().settle(
          previewFrameMetadata(targetFrame),
          targetItems,
        );
        setActiveIndex(targetIndex);
        visualFrameIndexRef.current = targetIndex;
        useCockpitStore.getState().selectPhase(targetFrame.phaseId);
        cursorRef.current = targetIndex;
        updatePlayhead(toMs);
      }
    };
    selectionAnimationRef.current = requestAnimationFrame(animate);
  }, [activeIndex, cancelAnimations, capturePrePreviewPhase, frames, reducedMotion, settleFrame, updatePlayhead]);

  const moveKeyframe = useCallback((direction: -1 | 1): void => {
    const target = adjacentAvailableFrameIndex(availableIndices, activeIndex, direction);
    if (target !== null) selectFrame(target);
  }, [activeIndex, availableIndices, selectFrame]);

  const togglePlayback = useCallback((): void => {
    if (availableIndices.length < 2) return;
    if (playing) {
      setPlaying(false);
      cancelAnimations();
      return;
    }
    cancelAnimations();
    previewTimelineAtRef.current(displayRange.fromMs);
    setPlaying(true);
  }, [availableIndices, cancelAnimations, displayRange.fromMs, playing]);

  useEffect(() => {
    if (!playing || availableIndices.length < 2) return;
    const generation = animationGenerationRef.current;
    const startedAt = performance.now();
    let playbackRequest: number | null = null;

    const animate = (now: number): void => {
      if (animationGenerationRef.current !== generation) return;
      const elapsedMs = now - startedAt;
      const overall = Math.min(1, elapsedMs / FULL_PLAYBACK_MS);
      const atMs = displayRange.fromMs
        + (displayRange.toMs - displayRange.fromMs) * overall;
      previewTimelineAtRef.current(atMs);

      if (overall < 1) {
        playbackRequest = requestAnimationFrame(animate);
        playbackAnimationRef.current = playbackRequest;
        return;
      }

      if (animationGenerationRef.current !== generation) return;
      playbackAnimationRef.current = null;
      setPlaying(false);
    };

    playbackRequest = requestAnimationFrame(animate);
    playbackAnimationRef.current = playbackRequest;
    return () => {
      if (playbackRequest !== null) cancelAnimationFrame(playbackRequest);
      if (playbackAnimationRef.current === playbackRequest) playbackAnimationRef.current = null;
    };
  }, [availableIndices, displayRange, playing]);

  // Where the bar is now, for a freeze whose answer comes after it has moved:
  // the phase the stage is moving to or shows, else the one chosen here. The
  // stage is asked itself: it shows a phase a moment before this bar is drawn
  // on it, and an answer that came just then took it back to the one before.
  const barNowRef = useRef<{ readonly rangeKey: string; readonly frame: RoomLayoutTimelineFrame | null; readonly read: RoomLayoutTimelineResponse | null }>({
    rangeKey: freezeRangeKey, frame: null, read: null,
  });
  useLayoutEffect(() => {
    barNowRef.current = { rangeKey: freezeRangeKey, frame: activeFrame ?? null, read: timelineData };
  }, [activeFrame, freezeRangeKey, timelineData]);
  const { refresh: readTimeline } = timeline;
  const readFreezeBack = useCallback((): void => {
    const { rangeKey, frame, read } = barNowRef.current;
    const stage = useLayoutTimelinePreviewStore.getState();
    const on = stage.transition?.toFrame ?? stage.activeFrame ?? frame;
    if (on !== null) {
      setFrozenReadBack({ rangeKey, eventId: on.eventId, phaseId: on.phaseId, phaseName: on.phaseName, readBefore: read, landed: false });
    }
    readTimeline();
  }, [readTimeline]);

  useLayoutEffect(() => {
    if (previewContextKeyRef.current === previewContextKey) return;
    previewContextKeyRef.current = previewContextKey;
    const requestedPhase = new URLSearchParams(searchParamSignature).get("timelinePhaseId");
    requestedInitialPhaseIdRef.current = requestedPhase;
    previewRequestedRef.current = requestedPhase !== null;
    initialEngageKeyRef.current = null;
    // The previous plan's saved selection has no authority in a new context.
    // A new preview captures the new plan's selection when it settles.
    prePreviewPhaseRef.current = { captured: false, phaseId: null };
    cancelAnimations();
    setPlaying(false);
    scrubTransitionRef.current = null;
    if (!previewRequestedRef.current) {
      useLayoutTimelinePreviewStore.getState().clear();
    }
  }, [cancelAnimations, previewContextKey, searchParamSignature]);

  useLayoutEffect(() => {
    const resetMotion = (): void => {
      cancelAnimations();
      setPlaying(false);
      scrubTransitionRef.current = null;
    };
    // A link that names a phase asks for its preview before anything is read.
    const linkedPhaseId = previewRequestedRef.current ? requestedInitialPhaseIdRef.current : null;
    if (!timelineResponseMatchesSelection) {
      resetMotion();
      // What the last engagement chose is no longer on the stage, so a range
      // read again (Previous back to it, Retry) is engaged afresh, never left
      // saying it is opening.
      initialEngageKeyRef.current = null;
      if (prePreviewPhaseRef.current.captured || linkedPhaseId !== null) {
        // A read that has ended (failed, or refused for want of a sign-in)
        // is said, with its next step; only one still under way shows as opening.
        if (timeline.status === "sign-in-required") {
          useLayoutTimelinePreviewStore.getState().showUnavailable(null, SIGN_IN_TO_VIEW);
        } else if (timeline.status === "error") {
          useLayoutTimelinePreviewStore.getState().showUnavailable(null, TIMELINE_NOT_LOADED);
        } else {
          useLayoutTimelinePreviewStore.getState().showPending(OPENING_TIMELINE);
        }
      } else {
        useLayoutTimelinePreviewStore.getState().clear();
      }
      return;
    }
    if (!canExpand && linkedPhaseId === null) {
      resetMotion();
      setActiveIndex(0);
      visualFrameIndexRef.current = 0;
      cursorRef.current = 0;
      updatePlayhead(displayRange.fromMs);
      if (prePreviewPhaseRef.current.captured) {
        useLayoutTimelinePreviewStore.getState().showUnavailable(null,
          phaseCount === 1
            ? "Only one room phase is scheduled in this range."
            : "No room phases are scheduled in this range.",
        );
      } else {
        useLayoutTimelinePreviewStore.getState().clear();
      }
      return;
    }
    const engageKey = [
      scope,
      anchorDate,
      spaceId,
      frames.map((frame) => {
        const kf = frame.keyframe;
        const snapshotId = "snapshotId" in kf ? kf.snapshotId : "";
        return `${frame.phaseId}:${kf.state}:${snapshotId}`;
      }).join("|"),
    ].join("~");
    // Same picture: never touch running user-driven motion; the transport
    // is mid-gesture (chip spring, scrub, playback) and this effect only
    // re-ran because a callback dep changed identity.
    if (initialEngageKeyRef.current === engageKey) return;
    initialEngageKeyRef.current = engageKey;
    resetMotion();
    // A freeze read back has had its say in this picture, below, once.
    setFrozenReadBack((held) => held?.landed === true ? null : held);
    if (!previewRequestedRef.current) {
      const index = readBackIndex >= 0 ? readBackIndex : availableIndices[0] ?? 0;
      setActiveIndex(index);
      visualFrameIndexRef.current = index;
      cursorRef.current = index;
      const frame = frames[index];
      updatePlayhead(frame === undefined ? displayRange.fromMs : Date.parse(frame.startsAt));
      return;
    }
    if (linkedPhaseId !== null) {
      // The named phase, even alone on its day; never the first in its place.
      const requestedIndex = frames.findIndex((frame) => frame.phaseId === linkedPhaseId);
      if (requestedIndex < 0) showLinkedPhaseNotHere(linkedPhaseId);
      else if (!settleFrame(requestedIndex)) showUnavailableFrame(requestedIndex);
      return;
    }
    // A freeze read back leaves the stage on the phase it was showing.
    const initialIndex = readBackIndex >= 0 ? readBackIndex : availableIndices[0];
    if (initialIndex === undefined) {
      const truthfulFrame = frames[0];
      setActiveIndex(0);
      visualFrameIndexRef.current = 0;
      cursorRef.current = 0;
      updatePlayhead(displayRange.fromMs);
      if (truthfulFrame !== undefined) showUnavailableFrame(0);
      return;
    }
    if (!settleFrame(initialIndex)) showUnavailableFrame(initialIndex);
  }, [
    availableIndices,
    canExpand,
    cancelAnimations,
    displayRange.fromMs,
    frames,
    phaseCount,
    previewContextKey,
    readBackIndex,
    settleFrame,
    showLinkedPhaseNotHere,
    showUnavailableFrame,
    timeline.status,
    timelineResponseMatchesSelection,
    updatePlayhead,
  ]);

  useEffect(() => {
    const searchChanged = searchParamSignature !== lastSearchParamSignatureRef.current;
    lastSearchParamSignatureRef.current = searchParamSignature;
    const current = new URLSearchParams(searchParamSignature);

    if (searchChanged) {
      if (selfNavigationSignatureRef.current === searchParamSignature) {
        selfNavigationSignatureRef.current = null;
        return;
      }
      selfNavigationSignatureRef.current = null;
      const requestedScope: TimelineScope = current.get("timelineScope") === "week" ? "week" : "day";
      const requestedDate = current.get("timelineDate");
      const requestedDateIsValid = isValidTimelineDeepLinkDate(requestedDate);
      hasExplicitTimelineDateRef.current = requestedDateIsValid;
      let validDate = anchorDate;
      if (requestedDateIsValid) {
        anchorOriginRef.current = "explicit";
        setReconciledAutomaticAnchor(null);
        validDate = requestedDate;
      } else if (linkedEventAnchorMs !== null) {
        anchorOriginRef.current = "linked";
        setReconciledAutomaticAnchor(null);
        validDate = timelineScopeAnchorDateAt(linkedEventAnchorMs, requestedScope, timeZone);
      } else {
        anchorOriginRef.current = "automatic";
        validDate = timelineScopeAnchorDateAt(Date.now(), requestedScope, timeZone);
        // With an answer for this selection in hand, today was read in the
        // venue's zone and nothing is left to reconcile. Without one, the next
        // answer reconciles it.
        setReconciledAutomaticAnchor(timelineResponseMatchesSelection && roomAnchorKey !== null
          ? `${roomAnchorKey}:${requestedScope}:${timeZone}`
          : null);
      }
      const requestedPhaseId = current.get("timelinePhaseId");
      requestedInitialPhaseIdRef.current = requestedPhaseId;
      previewRequestedRef.current = requestedPhaseId !== null;
      if (requestedPhaseId === null) {
        // Store identity can update before the router commits a new URL.
        // A phase-free destination ends any preview started from that earlier
        // URL; timeline-generated URL updates are handled above as self-nav.
        const leavingMissingPhase = useLayoutTimelinePreviewStore.getState().missingPhaseId !== null;
        cancelAnimations();
        setPlaying(false);
        scrubTransitionRef.current = null;
        useLayoutTimelinePreviewStore.getState().clear();
        restorePrePreviewPhase();
        if (leavingMissingPhase) chooseAsAPlainOpen();
      }
      const rangeChanged = requestedScope !== scope || validDate !== anchorDate;
      if (requestedScope !== scope) setScope(requestedScope);
      if (validDate !== anchorDate) setAnchorDate(validDate);
      if (!rangeChanged && requestedPhaseId !== null) {
        if (timelineResponseMatchesSelection) {
          // The phase now named, or word that this range does not hold it:
          // the phase shown before is never left standing under the new link.
          const requestedIndex = frames.findIndex((frame) =>
            frame.phaseId === requestedPhaseId,
          );
          if (requestedIndex < 0) showLinkedPhaseNotHere(requestedPhaseId);
          else if (!settleFrame(requestedIndex)) showUnavailableFrame(requestedIndex);
        } else {
          // Still being read: the engagement picks the phase up once it is.
          initialEngageKeyRef.current = null;
        }
      }
      return;
    }

    // The earlier auto-anchor effect can finish by updating its ref while
    // keeping the same civil date (for example UTC -> Europe/London). React
    // need not render again for that same-date update, so inspect completion
    // here rather than retaining the render's stale pending flag. A different
    // date still needs its queued state update before URL sync can commit it.
    const linkedEventAutoAnchorPending = hasLinkedEvent
      && !explicitTimelineDate
      && (
        linkedEvent.status === "none"
        || linkedEvent.status === "loading"
        || (
          linkedEvent.status === "loaded"
          && linkedEventAnchorMs !== null
          && (
            autoAnchoredEventZoneRef.current !== linkedEventAnchorKey
            || anchorDate !== timelineScopeAnchorDateAt(linkedEventAnchorMs, scope, timeZone)
          )
        )
      );
    if (linkedEventAutoAnchorPending || !timelineResponseMatchesSelection) return;
    // The layout effect hydrates a deep-linked phase before this passive URL
    // sync runs. Read the preview store at effect time so the first loaded
    // render cannot erase that phase with the render's stale `inactive`
    // snapshot (which would make reload fall back to the first keyframe).
    const currentPreview = useLayoutTimelinePreviewStore.getState();
    // A linked phase this range does not hold keeps its name in the address,
    // so the link, opened again, says the same thing.
    const desiredPhaseId = currentPreview.mode === "inactive"
      ? null
      : currentPreview.activeFrame?.phaseId ?? currentPreview.missingPhaseId;
    const paramsMatch = current.get("timelineScope") === scope
      && current.get("timelineDate") === anchorDate
      && current.get("timelinePhaseId") === desiredPhaseId;
    if (paramsMatch) return;
    current.set("timelineScope", scope);
    current.set("timelineDate", anchorDate);
    if (desiredPhaseId === null) current.delete("timelinePhaseId");
    else current.set("timelinePhaseId", desiredPhaseId);
    selfNavigationSignatureRef.current = current.toString();
    setSearchParams(current, { replace: true });
  }, [
    activeFrame,
    anchorDate,
    cancelAnimations,
    chooseAsAPlainOpen,
    explicitTimelineDate,
    frames,
    hasLinkedEvent,
    linkedEvent.status,
    linkedEventAnchorKey,
    linkedEventAnchorMs,
    roomAnchorKey,
    scope,
    searchParamSignature,
    restorePrePreviewPhase,
    setSearchParams,
    settleFrame,
    showLinkedPhaseNotHere,
    showUnavailableFrame,
    previewMode,
    timeZone,
    timelineResponseMatchesSelection,
  ]);

  useLayoutEffect(() => () => {
    cancelAnimations();
    useLayoutTimelinePreviewStore.getState().clear();
    restorePrePreviewPhase();
  }, [cancelAnimations, restorePrePreviewPhase]);

  useLayoutEffect(() => {
    if (effectiveCollapsed) return;
    const node = filmstripRef.current?.querySelector<HTMLElement>(`[data-frame-index="${String(activeIndex)}"]`);
    if (node === undefined || node === null || typeof node.scrollIntoView !== "function") return;
    const frameId = frames[activeIndex]?.id ?? null;
    const firstCenter = centeredFilmstripFrameRef.current === null;
    const breakpointChanged = centeredFilmstripNarrowRef.current !== null
      && centeredFilmstripNarrowRef.current !== narrowViewport;
    node.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: reducedMotion || firstCenter || breakpointChanged ? "auto" : "smooth",
    });
    centeredFilmstripFrameRef.current = frameId;
    centeredFilmstripNarrowRef.current = narrowViewport;
  }, [activeIndex, effectiveCollapsed, frames, narrowViewport, reducedMotion]);

  useEffect(() => {
    const updateShortcutContext = (event: Event): void => {
      const target = event.target;
      shortcutContextRef.current = target instanceof Element
        && target.closest(".cockpit-stage, .cockpit-bottom") !== null;
    };
    document.addEventListener("pointerdown", updateShortcutContext, true);
    document.addEventListener("focusin", updateShortcutContext, true);
    return () => {
      document.removeEventListener("pointerdown", updateShortcutContext, true);
      document.removeEventListener("focusin", updateShortcutContext, true);
    };
  }, []);

  // [ and ] step between keyframes and a tap of Space plays or pauses, while
  // the planner's stage or this dock was the last thing pressed or focused,
  // through the planner's one keyboard owner. A control keeps its own keys.
  const inShortcutContext = (): boolean => canExpand && shortcutContextRef.current;
  usePlannerKeyBindings([
    {
      keys: timelineChords({ key: "[" }),
      run: (event) => {
        if (isTypingTarget(event.target)) return false;
        moveKeyframe(-1);
      },
      when: inShortcutContext,
    },
    {
      keys: timelineChords({ key: "]" }),
      run: (event) => {
        if (isTypingTarget(event.target)) return false;
        moveKeyframe(1);
      },
      when: inShortcutContext,
    },
    {
      // A tap, not a hold: timed from the first keydown to the keyup. Held,
      // its repeats are still claimed so the page does not scroll.
      keys: timelineChords({ code: "Space" }),
      run: (event) => {
        if (isTypingTarget(event.target)) return false;
        if (!event.repeat && spaceDownAtRef.current === null) {
          spaceDownAtRef.current = performance.now();
        }
      },
      when: inShortcutContext,
      repeat: true,
      release: (event) => {
        const startedAt = spaceDownAtRef.current;
        spaceDownAtRef.current = null;
        // The window losing focus (no keyup: null) lets the key go without a tap.
        if (event === null || startedAt === null || !inShortcutContext()) return;
        if (performance.now() - startedAt <= 240) togglePlayback();
      },
    },
  ]);

  const changeScope = useCallback((nextScope: TimelineScope): void => {
    if (nextScope === scope) return;
    previewRequestedRef.current = true;
    setPlaying(false);
    cancelAnimations();
    requestedInitialPhaseIdRef.current = null;
    if (prePreviewPhaseRef.current.captured) {
      useLayoutTimelinePreviewStore.getState().showPending(OPENING_TIMELINE);
    }
    if (!hasExplicitTimelineDateRef.current) {
      if (linkedEventAnchorMs !== null) {
        anchorOriginRef.current = "linked";
        setAnchorDate(timelineScopeAnchorDateAt(linkedEventAnchorMs, nextScope, timeZone));
      } else if (anchorOriginRef.current === "automatic" || anchorOriginRef.current === "linked") {
        anchorOriginRef.current = "automatic";
        setAnchorDate(timelineScopeAnchorDateAt(Date.now(), nextScope, timeZone));
      }
    }
    setScope(nextScope);
  }, [cancelAnimations, linkedEventAnchorMs, scope, timeZone]);

  const shift = useCallback((direction: -1 | 1): void => {
    previewRequestedRef.current = true;
    setPlaying(false);
    cancelAnimations();
    requestedInitialPhaseIdRef.current = null;
    hasExplicitTimelineDateRef.current = true;
    anchorOriginRef.current = "manual";
    if (prePreviewPhaseRef.current.captured) {
      useLayoutTimelinePreviewStore.getState().showPending(OPENING_TIMELINE);
    }
    setAnchorDate((current) => shiftTimelineAnchorDate(current, scope, direction));
  }, [cancelAnimations, scope]);

  const jumpToEvent = useCallback((): void => {
    if (linkedEventAnchorMs === null) return;
    previewRequestedRef.current = true;
    setPlaying(false);
    cancelAnimations();
    requestedInitialPhaseIdRef.current = null;
    hasExplicitTimelineDateRef.current = false;
    anchorOriginRef.current = "linked";
    if (prePreviewPhaseRef.current.captured) {
      useLayoutTimelinePreviewStore.getState().showPending(OPENING_TIMELINE);
    }
    setAnchorDate(timelineScopeAnchorDateAt(linkedEventAnchorMs, scope, timeZone));
  }, [cancelAnimations, linkedEventAnchorMs, scope, timeZone]);

  const exitPreview = useCallback((): void => {
    const leavingMissingPhase = useLayoutTimelinePreviewStore.getState().missingPhaseId !== null;
    // A way out that goes with the preview (the panel's, or this bar's own
    // Exit preview) would leave focus on nothing; focus elsewhere stays put.
    const focused = typeof document === "undefined" ? null : document.activeElement;
    refocusAfterExitRef.current = focused instanceof Element
      && focused.closest(".cockpit-preview-lock, .layout-exit-preview") !== null;
    previewRequestedRef.current = false;
    requestedInitialPhaseIdRef.current = null;
    setPlaying(false);
    cancelAnimations();
    scrubTransitionRef.current = null;
    useLayoutTimelinePreviewStore.getState().clear();
    restorePrePreviewPhase();
    if (leavingMissingPhase) chooseAsAPlainOpen();
  }, [cancelAnimations, chooseAsAPlainOpen, restorePrePreviewPhase]);

  // The editing-paused panel beside the stage, and its Escape, leave the
  // preview through this same way out.
  useEffect(() => registerLayoutTimelinePreviewExit(exitPreview), [exitPreview]);

  // Focus that went with the way out lands on this timeline, which held the
  // preview, where it can be seen; otherwise where the chrome's own way back is.
  useEffect(() => {
    if (previewActive || !refocusAfterExitRef.current) return;
    refocusAfterExitRef.current = false;
    focusAfterPreviewExit(document, dockRef.current);
  }, [previewActive]);

  const toggleCollapsed = (): void => {
    if (!collapsed) {
      exitPreview();
    } else {
      const frameAtSentinel = frames[activeIndex];
      if (frameAtSentinel === undefined) {
        // A link's missing phase stays said while the phases open beside it.
        if (!missingPhase) previewTimelineAtRef.current(playheadMsRef.current);
      } else if (!settleFrame(activeIndex)) {
        showUnavailableFrame(activeIndex);
      }
    }
    setCollapsed((value) => !value);
  };

  const previewTimelineAt = useCallback((atMs: number): void => {
    capturePrePreviewPhase();
    updatePlayhead(atMs);
    const firstAvailable = availableIndices[0];
    const firstFrame = firstAvailable === undefined ? undefined : frames[firstAvailable];
    const scheduledIndex = activeTimelineFrameIndexAtTime(frames, atMs) ?? -1;
    const scheduledFrame = frames[scheduledIndex];
    if (scheduledFrame !== undefined && scheduledFrame.keyframe.state !== "available") {
      const availableBefore = [...availableIndices].reverse().find((index) => index < scheduledIndex);
      const availableAfter = availableIndices.find((index) => index > scheduledIndex);
      const interpolableRoomFlip = scheduledFrame.kind === "room_flip"
        && scheduledFrame.keyframe.state === "missing"
        && scheduledFrame.keyframe.reason === "room_flip_gap"
        && availableBefore !== undefined
        && availableAfter !== undefined
        && timelineFramesAllowSpatialMorph(frames, availableBefore, availableAfter);
      if (!interpolableRoomFlip) {
        scrubTransitionRef.current = null;
        setActiveIndex(scheduledIndex);
        visualFrameIndexRef.current = scheduledIndex;
        cursorRef.current = scheduledIndex;
        useCockpitStore.getState().selectPhase(scheduledFrame.phaseId);
        useLayoutTimelinePreviewStore.getState().showUnavailable(
          previewFrameMetadata(scheduledFrame),
          unavailableFrameWords(scheduledFrame),
        );
        return;
      }
    }
    const scheduledFromMs = frames.reduce(
      (minimum, frame) => Math.min(minimum, Date.parse(frame.startsAt)),
      Number.POSITIVE_INFINITY,
    );
    const scheduledToMs = frames.reduce(
      (maximum, frame) => Math.max(maximum, Date.parse(frame.endsAt)),
      Number.NEGATIVE_INFINITY,
    );
    if (
      scheduledFrame === undefined
      && (atMs < scheduledFromMs || atMs >= scheduledToMs)
    ) {
      scrubTransitionRef.current = null;
      const beforeSchedule = atMs < scheduledFromMs;
      const gapIndex = beforeSchedule ? -1 : frames.length;
      setActiveIndex(gapIndex);
      visualFrameIndexRef.current = gapIndex;
      cursorRef.current = gapIndex;
      useCockpitStore.getState().selectPhase(null);
      useLayoutTimelinePreviewStore.getState().showScheduleGap(
        beforeSchedule
          ? "No room phase is scheduled yet."
          : "No room phase is scheduled now.",
      );
      return;
    }

    const nextCursor = availableFrameCursorAtTime(frames, availableIndices, atMs);
    if (nextCursor === null) {
      if (scheduledFrame === undefined) {
        scrubTransitionRef.current = null;
        setActiveIndex(-1);
        visualFrameIndexRef.current = -1;
        cursorRef.current = -1;
        useCockpitStore.getState().selectPhase(null);
        useLayoutTimelinePreviewStore.getState().showScheduleGap(
          "No room phase is scheduled now.",
        );
        return;
      }
      const activeUnavailableIndex = activeTimelineFrameIndexAtTime(frames, atMs) ?? -1;
      const nearestBlockingIndex = frames.reduce<number>((nearest, frame, index) => {
        if (frame.keyframe.state === "available" || frame.kind === "room_flip") return nearest;
        const distance = atMs < Date.parse(frame.startsAt)
          ? Date.parse(frame.startsAt) - atMs
          : atMs - Date.parse(frame.endsAt);
        if (nearest < 0) return index;
        const current = frames[nearest];
        if (current === undefined) return index;
        const currentDistance = atMs < Date.parse(current.startsAt)
          ? Date.parse(current.startsAt) - atMs
          : atMs - Date.parse(current.endsAt);
        return distance < currentDistance ? index : nearest;
      }, -1);
      const unavailableIndex = activeUnavailableIndex >= 0
        ? activeUnavailableIndex
        : nearestBlockingIndex;
      const unavailableFrame = frames[unavailableIndex];
      if (unavailableIndex >= 0 && unavailableFrame !== undefined) {
        setActiveIndex(unavailableIndex);
        visualFrameIndexRef.current = unavailableIndex;
        cursorRef.current = unavailableIndex;
        useCockpitStore.getState().selectPhase(unavailableFrame.phaseId);
        const message = unavailableFrame.keyframe.state === "available"
          ? "No frozen layout is scheduled for this interval."
          : unavailableFrameWords(unavailableFrame);
        useLayoutTimelinePreviewStore.getState().showUnavailable(
          previewFrameMetadata(unavailableFrame),
          message,
        );
      }
      scrubTransitionRef.current = null;
      return;
    }
    cursorRef.current = nextCursor;
    const segment = availableFrameSegment(availableIndices, nextCursor);
    if (segment === null) {
      scrubTransitionRef.current = null;
      if (firstFrame === undefined) {
        useCockpitStore.getState().selectPhase(null);
        useLayoutTimelinePreviewStore.getState().showScheduleGap(
          "No room phase is scheduled now.",
        );
        return;
      }
      useLayoutTimelinePreviewStore.getState().showUnavailable(
        previewFrameMetadata(firstFrame),
        "No trustworthy frozen layout is available for this time.",
      );
      return;
    }
    const fromFrame = frames[segment.fromIndex];
    const toFrame = frames[segment.toIndex];
    const fromItems = frameItems(fromFrame);
    const toItems = frameItems(toFrame);
    if (
      fromFrame === undefined
      || toFrame === undefined
      || fromItems === null
      || toItems === null
    ) {
      scrubTransitionRef.current = null;
      const fallback = fromFrame ?? toFrame;
      if (fallback !== undefined) {
        useLayoutTimelinePreviewStore.getState().showUnavailable(
          previewFrameMetadata(fallback),
          "The saved keyframe could not be rendered.",
        );
      }
      return;
    }
    const nearestIndex = segment.progress < 0.5 ? segment.fromIndex : segment.toIndex;
    if (visualFrameIndexRef.current !== nearestIndex) {
      visualFrameIndexRef.current = nearestIndex;
      setActiveIndex(nearestIndex);
      useCockpitStore.getState().selectPhase((segment.progress < 0.5 ? fromFrame : toFrame).phaseId);
    }
    if (segment.fromIndex === segment.toIndex) {
      scrubTransitionRef.current = null;
      useLayoutTimelinePreviewStore.getState().settle(
        previewFrameMetadata(fromFrame),
        fromItems,
      );
      return;
    }
    const key = `${fromFrame.id}:${toFrame.id}`;
    if (scrubTransitionRef.current !== key) {
      useLayoutTimelinePreviewStore.getState().beginTransition({
        fromFrame: previewFrameMetadata(fromFrame),
        toFrame: previewFrameMetadata(toFrame),
        fromItems,
        toItems,
        reducedMotion,
        spatialMorphAllowed: framesAllowFrozenSpatialMorph(
          frames,
          segment.fromIndex,
          segment.toIndex,
        ),
      });
      scrubTransitionRef.current = key;
    }
    useLayoutTimelinePreviewStore.getState().setProgress(segment.progress);
  }, [availableIndices, capturePrePreviewPhase, frames, reducedMotion, updatePlayhead]);

  useEffect(() => {
    previewTimelineAtRef.current = previewTimelineAt;
  }, [previewTimelineAt]);

  const scrub = (event: ChangeEvent<HTMLInputElement>): void => {
    setPlaying(false);
    cancelAnimations();
    previewTimelineAt(Number(event.currentTarget.value));
  };

  const handleFilmstripWheel = (event: WheelEvent<HTMLDivElement>): void => {
    const element = event.currentTarget;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || element.scrollWidth <= element.clientWidth) return;
    event.preventDefault();
    element.scrollLeft += event.deltaY;
  };

  const compact = compactMessage(awaitingVenueDay ? "loading" : timeline.status, frames, hasLinkedEvent, scope, {
    active: previewActive,
    shownFrameId: previewFrameId,
    missingPhase,
    canExpand,
  });
  // While a preview holds the stage, the stage's caption is the one voice:
  // the bar keeps its words in sight but does not say them again, and a wait
  // has its working motion on the stage alone.
  const stageSpeaks = previewActive;
  const stageSaysTheWait = previewActive && previewLoading;
  // A failure arriving with no preview is an alert. One the stage has already
  // said is, once the bar speaks again, only a status: an alert there, with
  // focus moving to the timeline, would say it a second time.
  const barNews = `${compact.tone}|${compact.title}|${compact.detail}`;
  const failureNewsSaidOnStage = stageSpeaks && compact.tone === "error"
    ? barNews
    : failureSaidOnStage === barNews ? failureSaidOnStage : null;
  if (failureNewsSaidOnStage !== failureSaidOnStage) setFailureSaidOnStage(failureNewsSaidOnStage);
  const barRole = stageSpeaks
    ? undefined
    : compact.tone === "error" && failureNewsSaidOnStage !== barNews ? "alert" : "status";
  const barNamesActivePhase = canExpand && collapsed && !missingPhase;
  const playDisabled = availableIndices.length < 2;
  const previousDisabled = adjacentAvailableFrameIndex(availableIndices, activeIndex, -1) === null;
  const nextDisabled = adjacentAvailableFrameIndex(availableIndices, activeIndex, 1) === null;
  const playheadValueText = timelineValueText(playheadMsRef.current, frames, timeZone);

  const freezeActionFrame = !previewActive
    && canFreezeCurrentPlan
    && activeFrame?.kind === "phase"
    && linkedEvent.status === "loaded"
    && linkedEvent.graph?.event.id === activeFrame.eventId
    && linkedEvent.graph.phases.some((phase) =>
      phase.id === activeFrame.phaseId
      && phase.eventId === activeFrame.eventId
      && phase.spaceId === spaceId,
    )
    ? activeFrame
    : undefined;
  const frozenPhaseBeingRead = frozenReadBack !== null
    && !timelineResponseMatchesSelection
    && !previewActive
    ? frozenReadBack
    : undefined;
  const freezeAction: Pick<RoomLayoutTimelineFrame, "eventId" | "phaseId" | "phaseName"> | undefined = freezeActionFrame ?? frozenPhaseBeingRead;
  const freezeWords = freezeNews?.words ?? null;

  // Wave E: a timeline only communicates change. One scheduled phase has no
  // transition to scrub, so the presentation yields the space back. The
  // explicit server-backed freeze action remains reachable when authorized.
  if (
    timelineResponseMatchesSelection
    && phaseCount === 1
    && !previewActive
    && freezeActionFrame === undefined
    && freezeWords === null
  ) return null;

  return (
    <footer
      ref={dockRef}
      className={`cockpit-bottom${effectiveCollapsed ? " is-collapsed" : ""}`}
      data-testid="cockpit-bottom"
      aria-label="Room layout timeline"
      tabIndex={-1}
    >
      <header className="layout-timeline__header">
        <div className="layout-timeline__identity">
          <span className="layout-timeline__title"><Clock3 size={14} aria-hidden="true" />Room layouts</span>
          <span className="layout-timeline__truth">Frozen room outline + furniture are the saved plan · motion is a preview</span>
        </div>
        <RangeControls
          scope={scope}
          range={range}
          onScope={changeScope}
          onShift={shift}
          showJumpToEvent={linkedEventAnchorMs !== null && (linkedEventAnchorMs < range.fromMs || linkedEventAnchorMs >= range.toMs)}
          eventAnchorError={hasLinkedEvent && linkedEvent.status === "error"}
          onJumpToEvent={jumpToEvent}
          timeZone={timeZone}
        />

        {effectiveCollapsed ? (
          <div
            className={`layout-compact-state is-${compact.tone}`}
            role={barRole}
          >
            {compact.tone === "loading" && !stageSaysTheWait ? <ActivityIndicator size={18} /> : null}
            {compact.tone === "error" ? <CircleAlert size={14} aria-hidden="true" /> : null}
            <strong>{barNamesActivePhase ? activeFrame?.phaseName ?? "Room timeline" : compact.title}</strong>
            <span>{barNamesActivePhase ? activeFrame === undefined ? "" : `${frameTime(activeFrame, timeZone)} · ${frameStateLabel(activeFrame)}` : compact.detail}</span>
            {timeline.status === "error" ? (
              <button type="button" className="layout-retry" onClick={timeline.refresh}>
                <RotateCcw size={13} aria-hidden="true" />Retry
              </button>
            ) : null}
          </div>
        ) : null}

        {!effectiveCollapsed ? (
          <div className="layout-timeline__metrics" aria-live="polite">
            {activeFrame !== undefined && guestsUnstated(activeFrame) ? null : (
              <MetricChip
                label="Guests"
                value={activeFrame === undefined ? "—" : numericText(activeFrame.figures.guests.value)}
                detail={figureDetail(activeFrame, "guests")}
              />
            )}
            <MetricChip
              label="Seated capacity"
              value={capacityText(activeFrame)}
              detail={figureDetail(activeFrame, "capacity")}
            />
            <MetricChip
              label="Staffing"
              value={activeFrame === undefined ? "—" : "Not recorded"}
              detail={figureDetail(activeFrame, "staffing")}
            />
            <MetricChip
              label="Revenue"
              value={revenueText(activeFrame)}
              detail={figureDetail(activeFrame, "revenue")}
            />
            <MetricChip label="Objects" value={numericText(metrics?.objects ?? null)} secondary />
            <MetricChip label="Tables" value={numericText(metrics?.tables ?? null)} secondary />
            <MetricChip
              label="Stage / bar"
              value={`${numericText(metrics?.stages ?? null)} / ${numericText(metrics?.bars ?? null)}`}
              secondary
            />
          </div>
        ) : null}

        {canExpand || previewActive || freezeAction !== undefined ? (
          <div className="layout-timeline__dock-actions">
            {freezeAction !== undefined && configurationId !== null ? (
              <PhaseLayoutSnapshotAction
                key={`${freezeAction.phaseId}:${configurationId}`}
                eventId={freezeAction.eventId}
                phaseId={freezeAction.phaseId}
                configurationId={configurationId}
                readingBack={frozenReadBack !== null && !frozenReadBack.landed}
                onPressed={() => { setFreezeNews({ contextKey: previewContextKey, phaseName: freezeAction.phaseName, words: null, failed: false }); }}
                onFrozen={readFreezeBack}
                onAnswerUnseen={(words, failed) => { setFreezeNews({ contextKey: previewContextKey, phaseName: freezeAction.phaseName, words, failed }); }}
              />
            ) : null}
            {previewActive ? (
              <button type="button" className="layout-exit-preview" onClick={exitPreview}>Exit preview</button>
            ) : null}
            {canExpand ? (
              <button
                type="button"
                className="layout-collapse-button"
                aria-label={collapsed ? "Expand room timeline" : "Collapse room timeline"}
                aria-expanded={!collapsed}
                onClick={toggleCollapsed}
              >
                {collapsed ? <ChevronUp size={17} aria-hidden="true" /> : <ChevronDown size={17} aria-hidden="true" />}
              </button>
            ) : null}
          </div>
        ) : null}
      </header>

      {freezeNews !== null ? (
        <p
          className={`layout-freeze-news${freezeWords === null ? " is-quiet" : ""}${freezeNews.failed ? " is-failed" : ""}`}
          role={freezeNews.failed ? "alert" : "status"}
          data-testid="layout-freeze-news"
        >
          {freezeWords === null ? null : (
            <>{freezeNews.failed ? <CircleAlert size={14} aria-hidden="true" /> : null}<span>{`${freezeNews.phaseName}: ${freezeWords}`}</span></>
          )}
        </p>
      ) : null}

      {!effectiveCollapsed ? (
        <div className="layout-timeline__body">
          <div className="layout-phase-track" aria-label="Event phases">
            {phaseBlocks.map((block) => {
              const index = block.frameIndex;
              const frame = frames[index];
              if (frame === undefined) return null;
              const available = frame.keyframe.state === "available";
              const active = index === activeIndex;
              const clipLabel = `${block.clippedStart ? ", continues from previous range" : ""}${block.clippedEnd ? ", continues into next range" : ""}`;
              return (
                <button
                  key={frame.id}
                  type="button"
                  className={`layout-phase${timelinePhaseDensityClass(block.widthPercent, block.laneCount)}${active ? " is-active" : ""}${available ? "" : " is-unavailable"}${frame.keyframe.state === "missing" ? " is-missing" : ""}${frame.keyframe.state === "invalid" ? " is-invalid" : ""}${frame.kind === "room_flip" ? " is-gap" : ""}${frameLifecycleClass(frame)}`}
                  style={{
                    left: `${String(block.leftPercent)}%`,
                    width: `${String(block.widthPercent)}%`,
                    top: `${String((block.lane / block.laneCount) * 100)}%`,
                    height: `calc(${String(100 / block.laneCount)}% - 3px)`,
                  }}
                  aria-pressed={active}
                  aria-label={`${frame.eventName}, ${frame.phaseName}, ${frameTime(frame, timeZone)}, ${frameStateLabel(frame)}${clipLabel}`}
                  title={`${frame.eventName} · ${frame.phaseName} · ${frameTime(frame, timeZone)} · ${frameStateLabel(frame)}`}
                  onClick={() => {
                    if (available) selectFrame(index);
                    else showUnavailableFrame(index);
                  }}
                >
                  <span className="layout-phase__time">{frameTime(frame, timeZone)}</span>
                  <span className="layout-phase__name">{frame.phaseName}</span>
                  <span className="layout-phase__event">{frame.eventName}</span>
                  <span className="layout-phase__state">{frameStateLabel(frame)}</span>
                </button>
              );
            })}
          </div>

          <div className="layout-ruler" aria-hidden="true">
            {ticks.map((tick, index) => {
              const nextTick = ticks[index + 1];
              const crowdsTerminal = index === ticks.length - 2
                && nextTick !== undefined
                && nextTick.positionPercent - tick.positionPercent < 6;
              return (
                <span
                  key={tick.atMs}
                  className={`layout-ruler__tick${crowdsTerminal ? " is-mobile-terminal-crowded" : ""}`}
                  style={{ left: `${String(tick.positionPercent)}%` }}
                >
                  <i />{tick.label}
                </span>
              );
            })}
            <span
              ref={playheadRef}
              className="layout-ruler__playhead"
              style={{ left: `${String(timePositionPercent(playheadMsRef.current, displayRange.fromMs, displayRange.toMs))}%` }}
            >
              <i />
            </span>
          </div>
          <input
            ref={sliderRef}
            className="layout-ruler__input"
            type="range"
            min={displayRange.fromMs}
            max={displayRange.toMs}
            step={60_000}
            value={playheadMsRef.current}
            aria-label="Scrub room layout timeline"
            aria-valuetext={playheadValueText}
            onChange={scrub}
          />

          <div className="layout-filmstrip-row">
            <div className="layout-playback-controls" aria-label="Timeline playback controls">
              <button type="button" className="layout-icon-button" aria-label="Previous saved layout" aria-keyshortcuts="[" disabled={previousDisabled} onClick={() => { moveKeyframe(-1); }}>
                <ChevronLeft size={17} aria-hidden="true" />
              </button>
              <button type="button" className="layout-play-button" aria-label={playing ? "Pause timeline" : "Play full timeline"} aria-keyshortcuts="Space" disabled={playDisabled} onClick={togglePlayback}>
                {playing ? <Pause size={17} fill="currentColor" aria-hidden="true" /> : <Play size={17} fill="currentColor" aria-hidden="true" />}
              </button>
              <button type="button" className="layout-icon-button" aria-label="Next saved layout" aria-keyshortcuts="]" disabled={nextDisabled} onClick={() => { moveKeyframe(1); }}>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
              <span className="layout-playback-controls__duration">20s full range</span>
            </div>

            <div ref={filmstripRef} className="layout-filmstrip" role="list" aria-label="Saved layout previews" onWheel={handleFilmstripWheel}>
              {frames.map((frame, index) => {
                const available = frame.keyframe.state === "available";
                return (
                  <div
                    key={frame.id}
                    className="layout-filmstrip__item"
                    role="listitem"
                    data-frame-index={index}
                  >
                    <button
                      type="button"
                      className={`layout-filmstrip__card${index === activeIndex ? " is-active" : ""}${available ? "" : " is-unavailable"}${frame.keyframe.state === "missing" ? " is-missing" : ""}${frame.keyframe.state === "invalid" ? " is-invalid" : ""}${frameLifecycleClass(frame)}`}
                      aria-label={`${frame.eventName}, ${frame.phaseName}, ${frameStateLabel(frame)}`}
                      aria-pressed={index === activeIndex}
                      onClick={() => {
                        if (available) selectFrame(index);
                        else showUnavailableFrame(index);
                      }}
                    >
                      {frame.keyframe.state === "available" && shouldMountTimelineThumbnail(index, activeIndex) ? (
                        <LayoutPlanThumbnail snapshot={frame.keyframe.payload} label={`${frame.eventName} ${frame.phaseName}`} />
                      ) : frame.keyframe.state === "available" ? (
                        <span className="layout-filmstrip__deferred" aria-hidden="true">
                          <Clock3 size={15} />
                          <span>Preview loads nearby</span>
                        </span>
                      ) : (
                        <span className="layout-filmstrip__unavailable">
                          <CircleAlert size={15} aria-hidden="true" />
                          <strong>{frameStateLabel(frame)}</strong>
                          <span>{unavailableFrameWords(frame)}</span>
                        </span>
                      )}
                      <span className="layout-filmstrip__caption">
                        <span><strong>{formatWallTime(Date.parse(frame.startsAt), timeZone)}</strong>{frame.phaseName}</span>
                        <small>{frame.eventName} · {frameStateLabel(frame)}</small>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </footer>
  );
}
