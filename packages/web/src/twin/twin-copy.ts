// -----------------------------------------------------------------------------
// twin-copy — every line of copy on the public twin route, as data.
//
// Single source of truth for the page's words so tests
// can hold the whole script to the claim guard (findUnsupportedProposalClaim)
// and no copy is ever buried inside JSX. Measurement language stays
// planning-grade — the twin never claims survey certainty.
//
// Plan: docs/superpowers/plans/2026-07-02-twin-phase1-walk.md (Task 6).
// -----------------------------------------------------------------------------

import { lookUpRoom } from "./shell/twin-rooms.js";

export const TWIN_TITLE = "Panorama tour — Trades Hall of Glasgow";

/** Static product status, visible during loading, failure and exploration. */
export const TWIN_TOUR_LABEL = "Panorama tour";

/** Loading state — the manifest (the list of viewpoints) is being fetched.
 *  "Tour" is the visitor's word for it; "twin" is ours. */
export const TWIN_LOADING_LINE = "Opening the tour…";

/** The first panorama is streaming and nothing is on screen yet: the seconds
 *  of black the live walk measured (4 s on desktop, 8 s or more on a phone).
 *  Names the room only where twin-rooms.ts has confirmed it. */
export function twinOpeningViewLine(roomName: string | null): string {
  return roomName === null ? "Loading the panorama…" : `Loading the ${roomName} panorama…`;
}

/** The low-resolution preview is on screen; the full faces are arriving. */
export const TWIN_DETAIL_LOADING_LINE = "Loading full detail…";

/** A view that failed is being asked for again. */
export const TWIN_VIEW_RETRY_LOADING_LINE = "Loading this view…";

/** Error state — fetch or schema validation failed. */
export const TWIN_ERROR_LINE =
  "The panorama tour couldn't load.";
export const TWIN_RETRY_LABEL = "Try again";

/** The building's model was asked for (dollhouse or plan) and did not come. */
export const TWIN_MODEL_ERROR_LINE = "The building model could not load.";

/** It is on its way to somebody who stands in the dollhouse or the plan. */
export const TWIN_MODEL_LOADING_LINE = "Loading the building model…";

/** Production posture while the bundle host is not yet published (Task 12). */
export const TWIN_PREPARING_LINE =
  "The twin is being prepared. Walk the photographs meanwhile.";

/** Always visible alongside the twin — claim-safe framing of what it shows. */
export const TWIN_DISCLOSURE =
  "Positions and dimensions are estimates. Confirm details with the venue.";

/** Ready-state placeholder stage line until the viewer lands (Task 9). */
export function twinStageLine(nodeCount: number): string {
  return `${String(nodeCount)} scan ${nodeCount === 1 ? "point" : "points"}.`;
}

/** 1-based viewpoint number parsed off a scan id (scan_035 → 36), or null when
 *  the id carries no numeric suffix. The manifest guarantees id ↔ index. */
function viewpointNumber(nodeId: string): number | null {
  const digits = /(\d+)\s*$/.exec(nodeId)?.[1];
  return digits === undefined ? null : Number.parseInt(digits, 10) + 1;
}

/**
 * Where you are standing, without the venue: the room where it is known,
 * otherwise an honest 1-based viewpoint number, never the raw scan id
 * ("scan_035" reads like a debug tag at a guest — finding [1]/[22]).
 *
 * The room comes only from twin-rooms.ts, the viewpoints a person validated
 * against photographs (five of the 149 today). The manifest carries
 * roomSlug null on every node (checked against the published manifest on
 * 17 October 2026), and proximity or floor would risk calling the Saloon the
 * Grand Hall, so every other viewpoint keeps its number. The count ("of 149")
 * is gone: it told a visitor nothing and a screen reader spoke it every hop.
 * Null for an id with no numeric suffix.
 */
export function whereStanding(nodeId: string): string | null {
  const room = lookUpRoom(nodeId);
  if (room !== null) return room.name;
  const viewpoint = viewpointNumber(nodeId);
  return viewpoint === null ? null : `Viewpoint ${String(viewpoint)}`;
}

/**
 * Viewer HUD label — the venue, then where you are standing ("Trades Hall
 * Glasgow · Grand Hall" at a confirmed viewpoint, "… · Viewpoint 46"
 * elsewhere). An id with no numeric suffix falls back to the venue name.
 */
export function twinNodeLabel(nodeId: string, venueName: string): string {
  const where = whereStanding(nodeId);
  return where === null ? venueName : `${twinNodeLabelVenue(venueName)}${where}`;
}

/** The label's venue part, with its separator, so the HUD can set it apart
 *  (a phone hides it to spend the width on the room). */
export function twinNodeLabelVenue(venueName: string): string {
  return `${venueName} · `;
}

/** Accessible name for the walk region — announced when a screen-reader user
 *  tabs into the 3D viewer (finding [12]). */
export function twinViewerLabel(venueName: string): string {
  return `Interactive walkthrough of ${venueName}`;
}

/** aria-roledescription that humanises the viewer's "application" role. */
export const TWIN_VIEWER_ROLE = "Virtual walkthrough";

/** Polite live-region line, spoken on each arrival so a screen-reader user
 *  hears where the walk moved to (finding [10]): the room where it is known,
 *  else the viewpoint number. Empty when unparseable — an empty live region
 *  stays silent rather than announcing nonsense. */
export function twinViewpointAnnouncement(nodeId: string): string {
  return whereStanding(nodeId) ?? "";
}

/** View-mode segmented control (Phase 2, Task 5) — shown only with a mesh. */
export const TWIN_MODE_GROUP_LABEL = "View mode";
export const TWIN_MODE_WALK_LABEL = "Walk";
export const TWIN_MODE_DOLLHOUSE_LABEL = "Dollhouse";
export const TWIN_MODE_PLAN_LABEL = "Plan";
/** Walk-mode HUD: the reverse dive back up to the dollhouse (Task 6). */
export const TWIN_SURFACE_LABEL = "Surface";

/** First-run coach hint — how to move, shown once until first interaction
 *  (finding [3]). Sentence case, gestures separated by middots. */
export const TWIN_COACH_HINT = "Click to move · drag to look · WASD to walk";
/** The same where there is neither a mouse nor a key to press: on a phone, on a tablet. */
export const TWIN_COACH_HINT_TOUCH = "Tap to move · drag to look";

// — viewer controls cluster (fullscreen / share / enquire) —

/** The primary CTA out of the twin — into the venue's real planning + enquiry
 *  funnel. Short visible label; the aria label names the venue. */
export const TWIN_ENQUIRE_LABEL = "Enquire";
export const TWIN_ENQUIRE_OPENING = "Opening the enquiry form…";
export const TWIN_ENQUIRE_LOAD_FAILED =
  "The enquiry form didn't load. Check your connection, then press Enquire again.";
export function twinEnquireAria(venueName: string): string {
  return `Enquire about hosting at ${venueName}`;
}

/** Share / copy-link control. `copied` is announced in a polite live region. */
export const TWIN_SHARE_LABEL = "Copy link to this walkthrough";
export const TWIN_SHARE_COPIED = "Link copied";

/** Fullscreen toggle — label reflects the action the press will take. */
export const TWIN_FULLSCREEN_ENTER = "Enter full screen";
export const TWIN_FULLSCREEN_EXIT = "Exit full screen";

// — in-twin enquiry modal (one-click, venue-context; no planner needed) —

export const TWIN_ENQUIRE_EYEBROW = "Host your event here";
export function twinEnquireTitle(venueName: string): string {
  return `Enquire about ${venueName}`;
}
export const TWIN_ENQUIRE_SUBHEAD =
  "Ask the events team about availability and pricing.";
export const TWIN_ENQUIRE_CTA = "Send to the events team";
export const TWIN_ENQUIRE_SENDING = "Sending your enquiry…";
export const TWIN_ENQUIRE_SUCCESS_TITLE = "Enquiry sent";
export function twinEnquireSuccessBody(venueName: string): string {
  return `The ${venueName} events team has your enquiry and will be in touch at`;
}
export const TWIN_ENQUIRE_TRUST =
  "Your details go only to the venue's events team.";
export const TWIN_ENQUIRE_EMAIL_INVALID =
  "Enter a valid email address.";
export const TWIN_ENQUIRE_GENERIC_ERROR = "Something went wrong — please try again.";
/** Said beside Send of one with no answer, which may have arrived. */
export const TWIN_ENQUIRE_UNANSWERED =
  "We have not heard back, so your enquiry may or may not have arrived. What you typed is still in the form. "
  + "Check your connection and send it again: unchanged, it goes to the team once.";
export const TWIN_ENQUIRE_CLOSE = "Close";
export const TWIN_ENQUIRE_DONE = "Back to the walkthrough";

/** Every user-visible twin string — the claim-guard sweep target. */
export function allTwinCopy(): readonly string[] {
  return [
    TWIN_TITLE,
    TWIN_TOUR_LABEL,
    TWIN_LOADING_LINE,
    twinOpeningViewLine(null),
    twinOpeningViewLine("Grand Hall"),
    TWIN_DETAIL_LOADING_LINE,
    TWIN_VIEW_RETRY_LOADING_LINE,
    TWIN_ERROR_LINE,
    TWIN_RETRY_LABEL,
    TWIN_MODEL_ERROR_LINE,
    TWIN_MODEL_LOADING_LINE,
    TWIN_PREPARING_LINE,
    TWIN_DISCLOSURE,
    twinStageLine(1),
    twinStageLine(149),
    twinNodeLabel("scan_000", "Trades Hall Glasgow"),
    twinNodeLabel("scan_046", "Trades Hall Glasgow"),
    twinNodeLabelVenue("Trades Hall Glasgow"),
    twinViewerLabel("Trades Hall Glasgow"),
    twinViewpointAnnouncement("scan_000"),
    twinViewpointAnnouncement("scan_046"),
    TWIN_VIEWER_ROLE,
    TWIN_MODE_GROUP_LABEL,
    TWIN_MODE_WALK_LABEL,
    TWIN_MODE_DOLLHOUSE_LABEL,
    TWIN_MODE_PLAN_LABEL,
    TWIN_SURFACE_LABEL,
    TWIN_COACH_HINT,
    TWIN_COACH_HINT_TOUCH,
    TWIN_ENQUIRE_LABEL,
    TWIN_ENQUIRE_OPENING,
    TWIN_ENQUIRE_LOAD_FAILED,
    twinEnquireAria("Trades Hall Glasgow"),
    TWIN_SHARE_LABEL,
    TWIN_SHARE_COPIED,
    TWIN_FULLSCREEN_ENTER,
    TWIN_FULLSCREEN_EXIT,
    TWIN_ENQUIRE_EYEBROW,
    twinEnquireTitle("Trades Hall Glasgow"),
    TWIN_ENQUIRE_SUBHEAD,
    TWIN_ENQUIRE_CTA,
    TWIN_ENQUIRE_SENDING,
    TWIN_ENQUIRE_SUCCESS_TITLE,
    twinEnquireSuccessBody("Trades Hall Glasgow"),
    TWIN_ENQUIRE_TRUST,
    TWIN_ENQUIRE_EMAIL_INVALID,
    TWIN_ENQUIRE_GENERIC_ERROR,
    TWIN_ENQUIRE_UNANSWERED,
    TWIN_ENQUIRE_CLOSE,
    TWIN_ENQUIRE_DONE,
  ] as const;
}
