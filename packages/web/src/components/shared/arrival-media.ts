// ---------------------------------------------------------------------------
// Arrival media resolver — pairs each room or generic planner route with its
// exact responsive WebP threshold plate(s) and optional hardware-decoded
// awakening video, without falsely naming a room before the route confirms it.
// ---------------------------------------------------------------------------

export type ArrivalPlateId =
  | "grand-hall"
  | "saloon"
  | "reception-room"
  | "robert-adam-room"
  | "atelier";

export interface ArrivalMediaPlate {
  readonly id: ArrivalPlateId;
  /** Instant ~280-byte inline WebP silhouette rendered before network bytes land. */
  readonly lqipDataUri: string;
  /** Instant Frame-0 still (dusk/start frame), preloaded on /plan*. */
  readonly startSrc: string;
  readonly startSrcSet: string;
  /** Pixel-locked illuminated companion frame for smooth compositor awakening. */
  readonly endSrc: string | null;
  readonly endSrcSet: string | null;
  /** Optional hardware-decoded MP4 clip (desktop & narrow) played over the poster. */
  readonly videoDesktopSrc: string | null;
  readonly videoMobileSrc: string | null;
  readonly objectPosition: string;
  /** Confirmed venue eyebrow, or null until venue identity is known. */
  readonly venueEyebrow: string | null;
  /** Confirmed room identity for data attributes and accessibility. */
  readonly identifiedRoom: boolean;
}

const GRAND_HALL_BASE: Omit<ArrivalMediaPlate, "venueEyebrow" | "identifiedRoom"> = {
  id: "grand-hall",
  lqipDataUri: "data:image/webp;base64,UklGRrYAAABXRUJQVlA4IKoAAABQBgCdASogABIAPtFQpEuoJCOhsBgMAQAaCWUAuyuAl4H//AlTSHoTe8REZX4dFU+l4y9vwgVWT9p02AD++cRMbqhzENMqNB1BF4BEiN2b3lrL0/DqRxIuoaTsvejFALOtBjagVQ9/YZg1WtOuRceMFvW1kzkp0KvLqZdSVXWCO9BADq15LMvb9bjaOKYKej0zDErATFNj7vnkgXv3utV8ijWys/SwVuAcAA==",
  startSrc: "/images/arrival/grand-hall-start-1280.webp",
  startSrcSet: "/images/arrival/grand-hall-start-768.webp 768w, /images/arrival/grand-hall-start-1280.webp 1280w, /images/arrival/grand-hall-start-1920.webp 1920w",
  endSrc: "/images/arrival/grand-hall-end-1280.webp",
  endSrcSet: "/images/arrival/grand-hall-end-768.webp 768w, /images/arrival/grand-hall-end-1280.webp 1280w, /images/arrival/grand-hall-end-1920.webp 1920w",
  videoDesktopSrc: "/media/arrival/grand-hall-awaken-1080p.mp4",
  videoMobileSrc: "/media/arrival/grand-hall-awaken-720p.mp4",
  objectPosition: "52% 44%",
};

const SALOON_BASE: Omit<ArrivalMediaPlate, "venueEyebrow" | "identifiedRoom"> = {
  id: "saloon",
  lqipDataUri: "data:image/webp;base64,UklGRtoAAABXRUJQVlA4IM4AAACwBQCdASogABIAPtFUo0uoJKMhsAgBABoJZgCdMoMYORV6ACGbGMoXvopzwRuRGyZQMs8BmwAA/u9M5s17fyYMhJWxjvrX7OvkT9Wg25yMAe8maZR7qGtJiCULwHHP5uO2Ry9VnUkZLBPtJQh3LwNLKqOT4Sm4i/N7zIRgzxea9u4UEF3K28HOQwRC2oOQtdpMAsuShpjYXN+PEV+kRSnG/BZUh9q8e6Mx9WgoMkyyfukjX+hBQUjB1iiANJOpy0pxyTg8LceO8st/PigAAA==",
  startSrc: "/images/arrival/plate-saloon-1280.webp",
  startSrcSet: "/images/arrival/plate-saloon-768.webp 768w, /images/arrival/plate-saloon-1280.webp 1280w",
  endSrc: null,
  endSrcSet: null,
  videoDesktopSrc: null,
  videoMobileSrc: null,
  objectPosition: "55% 44%",
};

const RECEPTION_BASE: Omit<ArrivalMediaPlate, "venueEyebrow" | "identifiedRoom"> = {
  id: "reception-room",
  lqipDataUri: "data:image/webp;base64,UklGRsQAAABXRUJQVlA4ILgAAABQBQCdASogABIAPtFcpEyoJaOiMBgIAQAaCWMArAAQ8KZ2nkWZDN3m28VDTjuMJlTXnAAA/u9CzomT7I2FeTO+kyCvP7zIVr7DOg/dhHC/SjuhrX63X8RbCmZu5Dt4UcrJ83e69FqJN7wm6P0z9mXWpgSPXApnaoyeXgY4uaqOcfR79Hoe7f5ZsRpLWwFEVRS0WVKL1v5i78nb5Ss1zsMbE/Jt95RKq/z1jZ3efVqPhXAgTfRNAAAA",
  startSrc: "/images/arrival/plate-reception-1280.webp",
  startSrcSet: "/images/arrival/plate-reception-768.webp 768w, /images/arrival/plate-reception-1280.webp 1280w",
  endSrc: null,
  endSrcSet: null,
  videoDesktopSrc: null,
  videoMobileSrc: null,
  objectPosition: "50% 46%",
};

const ROBERT_ADAM_BASE: Omit<ArrivalMediaPlate, "venueEyebrow" | "identifiedRoom"> = {
  id: "robert-adam-room",
  lqipDataUri: "data:image/webp;base64,UklGRsgAAABXRUJQVlA4ILwAAABQBQCdASogABIAPtFWpEuoJKOhsAgBABoJZACdMuOCxAAAdTDgcxeNPhGujcERlDuNZOAA/vLgshgp+gEB//BPllTVPIeAj5Nh4vTMZhHngqD6gY1uDgI96Iwe1bvPCgH+vEekwAPSX+0/LARa3wSr6Npzbw0BBQJR8CBIdKdR/OJZ6yXO2fus8UFHH0O9laLJGW5FPfcWcMpqMsWgVrZEO9UtqxOc6UMi96fMLsiPrENhtFZb8sgyJtcgAA==",
  startSrc: "/images/arrival/plate-robert-adam-1280.webp",
  startSrcSet: "/images/arrival/plate-robert-adam-768.webp 768w, /images/arrival/plate-robert-adam-1280.webp 1280w",
  endSrc: null,
  endSrcSet: null,
  videoDesktopSrc: null,
  videoMobileSrc: null,
  objectPosition: "50% 44%",
};

export const ATELIER_PLATE: ArrivalMediaPlate = {
  id: "atelier",
  lqipDataUri: "data:image/webp;base64,UklGRrwAAABXRUJQVlA4ILAAAAAwBQCdASogABIAPtFepU6oJSMiKAqpABoJQBfnDSeAzLv5db3CCNHfrcGJeJ5FTXtqAAD+/kkl8rVj1qTS4CQ4B6h8kXwmYYbuh2H8ttP69xdxbVslnHakTsPFVB7kPTZuEOBVz3o3+zyqg22mtFyc6aAHaO3YGw1K7drJaRQl1ekJfeEBLaSvBg5LDxH+r6lDhfV9yEe7TybaFTedHUEwVR3dll8LEMAdegURPgAAAA==",
  startSrc: "/images/arrival/plate-atelier-1280.webp",
  startSrcSet: "/images/arrival/plate-atelier-768.webp 768w, /images/arrival/plate-atelier-1280.webp 1280w",
  endSrc: null,
  endSrcSet: null,
  videoDesktopSrc: null,
  videoMobileSrc: null,
  objectPosition: "62% 48%",
  venueEyebrow: null,
  identifiedRoom: false,
};

function tradesHallPlateForSlug(
  slug: string | null | undefined,
  confirmed: boolean,
): ArrivalMediaPlate | null {
  if (slug === null || slug === undefined) return null;
  const normalised = slug.trim().toLowerCase();
  const venueEyebrow = confirmed ? "TRADES HALL · GLASGOW" : null;
  switch (normalised) {
    case "grand-hall":
      return { ...GRAND_HALL_BASE, venueEyebrow, identifiedRoom: confirmed };
    case "saloon":
      return { ...SALOON_BASE, venueEyebrow, identifiedRoom: confirmed };
    case "reception-room":
      return { ...RECEPTION_BASE, venueEyebrow, identifiedRoom: confirmed };
    case "robert-adam-room":
      return { ...ROBERT_ADAM_BASE, venueEyebrow, identifiedRoom: confirmed };
    default:
      return null;
  }
}

export interface ResolveArrivalMediaInput {
  readonly pathname: string;
  readonly search: string;
  readonly resolvedSpaceSlug?: string | null;
  readonly isTradesHall?: boolean | null;
}

const PLAN_ROOT = /^\/plan\/?$/u;
const PLAN_ANY = /^\/plan(?:\/[^/]+)?\/?$/u;
const VENUE_PLAN = /^\/v\/([^/]+)\/plan\/?$/u;

/**
 * Picks the threshold plate for any route/session state.
 * - Never claims "Grand Hall" in headings/eyebrows when the route is a saved ID
 *   or another room whose identity hasn't resolved yet.
 * - Always supplies a rich architectural plate on planner routes so visitors
 *   never stare at a flat gradient or blank screen.
 */
export function resolveArrivalMedia({
  pathname,
  search,
  resolvedSpaceSlug = null,
  isTradesHall = null,
}: ResolveArrivalMediaInput): ArrivalMediaPlate {
  // 1. Resolved space from the API is authoritative.
  if (resolvedSpaceSlug !== null) {
    if (isTradesHall === false) return ATELIER_PLATE;
    return tradesHallPlateForSlug(resolvedSpaceSlug, isTradesHall === true) ?? ATELIER_PLATE;
  }

  const params = new URLSearchParams(search);
  const querySpace = params.get("space");

  // 2. Explicit Grand Hall walkthrough or explicit ?space= on /plan*.
  if (pathname === "/room/grand-hall") {
    return { ...GRAND_HALL_BASE, venueEyebrow: "TRADES HALL · GLASGOW", identifiedRoom: true };
  }
  if (PLAN_ANY.test(pathname) && querySpace !== null && querySpace.trim().length > 0) {
    return tradesHallPlateForSlug(querySpace, true) ?? ATELIER_PLATE;
  }

  // 3. Venue-scoped planner routes: only use Trades Hall plates for Trades Hall's slug.
  const venueMatch = VENUE_PLAN.exec(pathname);
  if (venueMatch !== null) {
    const slug = venueMatch[1]?.toLowerCase() ?? "";
    const isThSlug = slug.includes("trades-hall");
    if (isThSlug) {
      return tradesHallPlateForSlug(querySpace ?? "grand-hall", querySpace !== null) ?? ATELIER_PLATE;
    }
    return ATELIER_PLATE;
  }

  // 4. Bare /plan opens the flagship Grand Hall by default: show its quiet dusk
  //    atmosphere immediately without claiming the room name until API confirms.
  if (PLAN_ROOT.test(pathname)) {
    return { ...GRAND_HALL_BASE, venueEyebrow: null, identifiedRoom: false };
  }

  // 5. /plan/:code (unknown room until API answers) or any other route.
  return ATELIER_PLATE;
}

/** Whether the path is a planner entry route that wears the dark threshold. */
export function isPlannerArrivalPath(pathname: string): boolean {
  return PLAN_ANY.test(pathname) || VENUE_PLAN.test(pathname);
}

// Continuous compositor animation & video timeline clock shared across
// RouteArrival, EditorPage bootstrap, and PlannerThreshold mounts so the
// drift, dusk-to-golden awakening, and video playback never reset at React
// handoffs.
let thresholdClockStartMs: number | null = null;
let thresholdVideoTimeSec = 0;
let thresholdVideoEnded = false;
const THRESHOLD_CLOCK_STALE_MS = 25_000;

export function readThresholdElapsedMs(): number {
  const now = typeof performance !== "undefined" ? performance.now() : 0;
  if (thresholdClockStartMs === null || now - thresholdClockStartMs > THRESHOLD_CLOCK_STALE_MS) {
    thresholdClockStartMs = now;
    thresholdVideoTimeSec = 0;
    thresholdVideoEnded = false;
  }
  return Math.max(0, now - thresholdClockStartMs);
}

export function recordThresholdVideoProgress(currentTimeSec: number, ended: boolean): void {
  if (ended) {
    thresholdVideoEnded = true;
    return;
  }
  if (Number.isFinite(currentTimeSec) && currentTimeSec > thresholdVideoTimeSec) {
    thresholdVideoTimeSec = currentTimeSec;
  }
}

export function hasThresholdVideoEnded(): boolean {
  return thresholdVideoEnded;
}

export function readThresholdVideoResumeSec(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  if (thresholdVideoEnded) return Math.max(0, durationSec - 0.05);
  return Math.min(thresholdVideoTimeSec, Math.max(0, durationSec - 0.1));
}

export function resetThresholdAnimationClock(): void {
  thresholdClockStartMs = null;
  thresholdVideoTimeSec = 0;
  thresholdVideoEnded = false;
}
