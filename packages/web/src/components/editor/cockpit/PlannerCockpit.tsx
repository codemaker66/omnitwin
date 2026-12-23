import { useState, type ReactElement } from "react";
import { App as Editor3D } from "../../../App.js";
import { CockpitNavRail } from "./CockpitNavRail.js";
import { CockpitRightDock } from "./CockpitRightDock.js";
import { LensSheet } from "./LensSheet.js";
import { WhenRibbon } from "./WhenRibbon.js";
import { CockpitBottom } from "./CockpitBottom.js";
import { CanvasLayerControls } from "./CanvasLayerControls.js";
import { ToolPill } from "./ToolPill.js";
import { RoomResolveCaption } from "./RoomResolveCaption.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { usePlannerArrivalStore } from "../../../stores/planner-arrival-store.js";
import { useSurveyedRoomStore } from "../../../stores/surveyed-room-store.js";
import { surveyedRoomTrouble } from "../../surveyed-room/room-status.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { canReadInternalEventData } from "../../../lib/event-access.js";
import { CLIENT_SIDE_ROLES, hasRole } from "../../../lib/role-capabilities.js";
import { useOfferViewerLenses, useShownLens } from "../../../lib/use-lens-rail.js";
import { useEscapeLayer } from "../../../lib/planner-keys.js";
import { exitLayoutTimelinePreview, useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { SceneOutliner } from "./SceneOutliner.js";
import { ReferenceRoomHeader } from "./ReferenceRoomHeader.js";
import { ChromeClearHint, ChromeFoldControls, ChromeFoldMark, ChromePresence, ChromeSaveWord, ChromeSpine, PhoneChromeSeal } from "./ChromeFold.js";
import "./PlannerCockpit.css";
import "./ReferenceViewer.css";

/**
 * What the stage says while a phase preview holds it. The phase it names is
 * the one the store is drawing, so a caption and its layout never part.
 *
 * During a preview it is the stage's one voice, so it is in the accessibility
 * tree before its words arrive, as the chrome's voices are: it stays mounted
 * with the cockpit, quiet and out of sight while no preview holds the stage,
 * and the first news of a preview, started from the timeline's bar, is said.
 */
function LayoutTimelinePreviewCaption(): ReactElement {
  const mode = useLayoutTimelinePreviewStore((state) => state.mode);
  const opening = useLayoutTimelinePreviewStore((state) => state.isLoading && state.mode !== "inactive");
  const message = useLayoutTimelinePreviewStore((state) => state.unavailableMessage);
  const shownPhase = useLayoutTimelinePreviewStore((state) => state.activeFrame?.phaseName ?? null);
  const fromPhase = useLayoutTimelinePreviewStore((state) => state.transition?.fromFrame.phaseName ?? null);
  const toPhase = useLayoutTimelinePreviewStore((state) => state.transition?.toFrame.phaseName ?? null);
  const words = mode === "inactive"
    ? ""
    : opening
      ? message ?? "Opening the room's timeline…"
      : mode === "unavailable"
        ? `${message ?? "There is no frozen layout for this time."} Nothing is shown in its place.`
        : mode === "schedule-gap"
          ? "Nothing is scheduled in the room at this time. Nothing is shown in its place."
          : mode === "transition" && fromPhase !== null && toPhase !== null
            ? `Moving from ${fromPhase} to ${toPhase}. Nothing here changes your layout.`
            : `Showing the frozen layout for ${shownPhase ?? "this phase"}. Nothing here changes your layout.`;
  return (
    <p
      className={`layout-timeline-preview-caption${mode === "inactive" ? " is-quiet" : ""}${opening ? " is-opening" : ""}`}
      data-testid="layout-timeline-preview-caption"
      role="status"
    >
      {opening ? <ActivityIndicator size={14} /> : null}
      {words}
    </p>
  );
}

/**
 * Stands in for the right dock while a preview holds the stage. Its button
 * and Esc leave the preview the way the timeline's own Exit preview does; the
 * key is named in the words, as only the planner's key owner names it in code.
 *
 * The preview's Esc stands where the selection's does in the ladder: after
 * any popover or panel open over it, and before the tools hidden away. Hiding
 * the tools closes popovers and panels but keeps this panel and its phase on
 * screen, so it must not close the preview.
 */
function PreviewLockPanel(): ReactElement {
  useEscapeLayer("selection", { open: true, onEscape: () => { exitLayoutTimelinePreview(); } });
  const showsPhase = useLayoutTimelinePreviewStore((state) => state.activeFrame !== null);
  return (
    <aside
      className="cockpit-panel cockpit-preview-lock"
      data-testid="cockpit-preview-lock"
      aria-label="Phase preview editing lock"
    >
      <span className="cockpit-preview-lock__title">{showsPhase ? "Phase preview" : "Room timeline"}</span>
      <strong>Editing is paused</strong>
      <p>Your layout is unchanged. Exit the preview, or press Esc, to edit it.</p>
      <button
        type="button"
        className="cockpit-preview-lock__exit"
        onClick={() => { exitLayoutTimelinePreview(); }}
      >
        Exit preview
      </button>
    </aside>
  );
}

/**
 * The When ribbon's fold. The ribbon reads the Diary and holds its socket, so
 * it starts only when the fold is first opened; from then on it stays, folded
 * or not, so a time typed and not yet sent is still there when it unfolds.
 */
function BookingTimeFold({ label }: { readonly label: string }): ReactElement {
  const [opened, setOpened] = useState(false);
  return (
    <details
      className="reference-when-ribbon"
      onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}
    >
      <summary>{label}</summary>
      {opened ? <WhenRibbon /> : null}
    </details>
  );
}

/**
 * Frames the live editor with the desktop room/layers dock, inspector and
 * actual room timeline. Narrow mobile layouts retain their existing controls.
 *
 * The stage hosts the full editor (App) so every editing surface — toolbox,
 * command deck, section slider, chair dialog, markup, measurement — stays
 * intact. `.cockpit-stage` is a containing block (CSS transform) so App's
 * fixed chrome is scoped to the stage rather than the viewport. The active
 * lens is exposed as `data-cockpit-mode` so CSS shows the editing toolbar in
 * the Design lens only.
 */
export function PlannerCockpit({ mobile = false, hasLinkedEvent = false }: { readonly mobile?: boolean; readonly hasLinkedEvent?: boolean }): ReactElement {
  const auth = useAuthStore();
  const canViewBookingTime = canReadInternalEventData(auth);
  // The client's side gets its own ribbon (goal 19 S6): the room's day,
  // anonymised, and the door to propose a time.
  const clientSide = !canViewBookingTime && !auth.isLoading && auth.isAuthenticated && hasRole(CLIENT_SIDE_ROLES, auth.user?.role);
  // Decision 5: the store learns which lenses this viewer may open, and the
  // stage names the lens it shows (Design for one the viewer is not offered).
  useOfferViewerLenses();
  const activeMode = useShownLens();
  const resolvePhase = useCockpitStore((s) => s.roomResolve.phase);
  const thresholdPhase = usePlannerArrivalStore((s) => s.phase);
  // A surveyed room that could not load, or a photograph of it, is said on a phone too, as a failed capture is.
  const surveyedTrouble = useSurveyedRoomStore((s) => surveyedRoomTrouble(s.status));
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  return (
    <div
      className={`cockpit-shell${mobile ? " is-mobile" : " reference-viewer"}`}
      data-testid="cockpit-shell"
      data-threshold={thresholdPhase}
      data-layout-timeline-preview={String(timelinePreviewActive)}
    >
      {mobile ? null : <div className="reference-left-dock" key="left-dock">
        <CockpitNavRail />
        <div className="reference-left-content"><ReferenceRoomHeader /><SceneOutliner /></div>
      </div>}
      {/* On the dock's edge, outside it: the dock clips, and its lens rail
          runs to its foot. */}
      {mobile ? null : <ChromeFoldMark key="left-fold-mark" unit="left" />}
      {mobile ? null : <ChromeSpine key="left-spine" unit="left" />}
      {/* T-615: the stage is the planner's <main>, and the landmark belongs
          here rather than on the shell in EditorPage. A <main> wrapped around
          the whole shell strips the implicit `banner` role off
          ReferenceRoomHeader's <header> and `contentinfo` off
          ClientEventScheduleDock's <footer> — HTML grants those roles only to
          a <header>/<footer> with no sectioning ancestor — so it would remove
          two landmarks to add one. Both are siblings of this element and keep
          their roles. This was a <section> (role=region) with the same
          aria-label; nothing selects it by that role. */}
      <main
        key="stage"
        id="main-content"
        className="cockpit-stage"
        data-cockpit-mode={activeMode}
        data-resolve-phase={resolvePhase}
        data-layout-timeline-preview={String(timelinePreviewActive)}
        aria-label="Planner scene"
      >
        <Editor3D compactDesktop={!mobile} />
        {timelinePreviewActive || (mobile && resolvePhase !== "degraded" && resolvePhase !== "unavailable" && !surveyedTrouble)
          ? null : <RoomResolveCaption />}
        <LayoutTimelinePreviewCaption />
        {mobile || timelinePreviewActive ? null : <ToolPill />}
        {mobile || timelinePreviewActive ? null : <ChromeFoldControls unit="top" />}
        {mobile || timelinePreviewActive ? null : <CanvasLayerControls embedded />}
      </main>
      {/* Above the stage, as the side ones are: the room timeline's bar is
          drawn over the stage and would bury the bottom mark's lower edge. */}
      {mobile || timelinePreviewActive ? null : <ChromeFoldControls key="bottom-fold" unit="bottom" />}
      {mobile ? null : timelinePreviewActive ? <PreviewLockPanel key="preview-lock" /> : <CockpitRightDock key="right-dock" />}
      {mobile || timelinePreviewActive ? null : <ChromeFoldControls key="right-fold" unit="right" />}
      {/* The When ribbon (S2) shares the transport's clock and booking; it
          rests while a phase preview holds the stage. */}
      {mobile || timelinePreviewActive || !hasLinkedEvent || !(canViewBookingTime || clientSide) ? null : <BookingTimeFold label={clientSide ? "Your time" : "Booking time"} />}
      <CockpitBottom key="room-layout-timeline" initiallyCollapsed={!mobile} />
      {/* Phones and tablets have no right dock: a chosen lens rises as a
          bottom sheet instead (it portals itself above the planner chrome). */}
      {mobile ? <LensSheet key="lens-sheet" /> : null}
      {mobile ? <PhoneChromeSeal key="phone-seal" /> : null}
      <ChromeClearHint key="clear-hint" />
      <ChromeSaveWord key="save-word" mobile={mobile} />
      {/* T-680: every panel folds to a spine, and \ or the crest clears them
          all. Last, and a leaf, so clearing never draws the cockpit again. */}
      <ChromePresence key="chrome-presence" />
    </div>
  );
}
