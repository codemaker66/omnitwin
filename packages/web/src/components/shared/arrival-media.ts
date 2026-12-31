// ---------------------------------------------------------------------------
// Arrival media resolver — pairs each confirmed venue room with its exact
// Matterport-faithful responsive WebP threshold plate(s) and optional
// hardware-decoded awakening film.
//
// Multi-venue golden rule: NEVER show an invented AI venue or another venue's
// room while a saved layout or unfamiliar venue is still resolving. When room
// identity is genuinely unknown, return `null` so the threshold holds pure
// dark architectural obsidian velvet until the real room resolves and decodes.
// ---------------------------------------------------------------------------

import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { isTradesHallVenueSlug } from "../../lib/trades-hall-slugs.js";

export type ArrivalPlateId =
  | "grand-hall"
  | "saloon"
  | "reception-room"
  | "robert-adam-room";

/** A plate as its <img> names it, and in this order: Safari starts on what it knows as soon as it is told of a file, whatever
 *  the screen. */
export interface PlatePicture {
  readonly sizes: string;
  readonly srcSet: string;
  readonly src: string;
}

interface PlateFiles {
  /** The whole of it, 16:9 as the film is. */
  readonly whole: PlatePicture;
  /** Its middle 4:5, all that an upright screen shows of it: 0.45 times as wide, as tall and as sharp, at half the bytes. */
  readonly upright: PlatePicture;
}

/** The screens that get the middle alone. A little narrower than it is, so that a browser's bars may take some of the height. */
export const UPRIGHT_SCREEN = "(max-aspect-ratio: 3/4)";

function files(base: string, widths: readonly number[], single: number, sizes: string): PlatePicture {
  const file = (width: number): string => `${base}-${String(width)}.webp`;
  return { sizes, srcSet: widths.map((width) => `${file(width)} ${String(width)}w`).join(", "), src: file(single) };
}

function plateFiles(name: string): PlateFiles {
  const base = `/images/arrival/${name}`;
  return {
    whole: files(base, [768, 1280, 1920, 2560], 1280, "100vw"),
    upright: files(`${base}-upright`, [346, 576, 864, 1152], 576, "45vw"),
  };
}

export interface ArrivalMediaPlate {
  readonly id: ArrivalPlateId;
  /** Instant ~250-byte inline WebP silhouette rendered before network bytes land. */
  readonly lqipDataUri: string;
  /** Frame-0 still pixel-locked to the awakening film (or primary room plate). */
  readonly start: PlateFiles;
  /** Illuminated companion frame for reduced-motion display and video fallback. */
  readonly end: PlateFiles | null;
  /** Optional hardware-decoded MP4 awakening film (4K UHD, 1080p, 720p). */
  readonly videoUhdSrc?: string | null;
  readonly videoDesktopSrc: string | null;
  readonly videoMobileSrc: string | null;
  readonly objectPosition: string;
  /** Confirmed venue eyebrow, or null until venue identity is known. */
  readonly venueEyebrow: string | null;
  /** Confirmed room identity for data attributes and accessibility. */
  readonly identifiedRoom: boolean;
}

/**
 * The picture a plate opens on: its film's own first or, under reduced motion, when no film plays, its lit end. One
 * choice for the curtain (ArrivalArtwork) and for whoever asks for its picture ahead (planner-route-start.ts), so it is
 * downloaded once; index.html's boot script makes the same one by hand.
 */
export function openingPicture(plate: ArrivalMediaPlate, { reducedMotion, upright }: { readonly reducedMotion: boolean; readonly upright: boolean }): PlatePicture {
  const plateNow = reducedMotion && plate.end !== null ? plate.end : plate.start;
  return upright ? plateNow.upright : plateNow.whole;
}

/** Whether this screen is held upright at this moment (UPRIGHT_SCREEN). */
export function screenIsUpright(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(UPRIGHT_SCREEN).matches;
}

/** The same for this screen as it is now, for whoever asks for the picture ahead of the curtain. */
export function openingPictureHere(plate: ArrivalMediaPlate): PlatePicture {
  return openingPicture(plate, { reducedMotion: prefersReducedMotion(), upright: screenIsUpright() });
}

const GRAND_HALL_BASE: Omit<ArrivalMediaPlate, "venueEyebrow" | "identifiedRoom"> = {
  id: "grand-hall",
  // Derived directly from Frame 0 of the remastered 4K awakening film (MAE 1.06/255).
  lqipDataUri: "data:image/webp;base64,UklGRuwAAABXRUJQVlA4IOAAAAAQBQCdASogABIAPsFQoEqnpKMhsAgA8BgJQBadA8+hv8gyP+Edaz/mcH26NZL11PwAAP7xlEPqYj5ggE1OgcUNPILjkkviQzE4A3h4JiaZKketr9WisfcrV78TADK1yqg8sar2ywOVf2Z7vKcM9QsInYldnd961MuuNS71NgiQJw9VeEILl8CzBXOUtEWhC0ObKf+HjWtau/oCH1wEMGugVJYI9JQD3TxZOtZdWZGEdrxtYjr5EZtyVqQXBS8x8EfTj+56VwJQbi83P6TX+/krfHxNGefJcE2TeXzqLUAAAA==",
  start: plateFiles("grand-hall-start"),
  end: plateFiles("grand-hall-end"),
  videoUhdSrc: "/media/arrival/grand-hall-awaken-4k.mp4",
  videoDesktopSrc: "/media/arrival/grand-hall-awaken-1080p.mp4",
  videoMobileSrc: "/media/arrival/grand-hall-awaken-720p.mp4",
  objectPosition: "50% 46%",
};

const SALOON_BASE: Omit<ArrivalMediaPlate, "venueEyebrow" | "identifiedRoom"> = {
  id: "saloon",
  lqipDataUri: "data:image/webp;base64,UklGRvQAAABXRUJQVlA4IOgAAACwBQCdASogABIAPsFQo0wnpCMiMBgIAPAYCUATplBnQAN/+FwyQun2tiMNiJ9RpwinlCl5AgAA/omnDOHOZN+JbPmtHTLlWgQDasMyAp3ES8VXnE7SdbdgHFGDaJWscreeWkHwlju8cseo/FwvYnQMSY+Y3JImwPGzqspO/Vv/sfDz3eZ0NVEjNXc6oOqL1yveRBP4r5rWBrDVKGpbGJgxRmUWVdrBZAhwdjvMR/p3NPBqNnAdo7ovG/jLnWuiYrYMumfjCiVGBRttkP1QSZQ1gIw426on+OuEvVQOQa8BAHuQZLRyAAAA",
  start: plateFiles("plate-saloon"),
  end: null,
  videoUhdSrc: null,
  videoDesktopSrc: null,
  videoMobileSrc: null,
  objectPosition: "50% 48%",
};

const RECEPTION_BASE: Omit<ArrivalMediaPlate, "venueEyebrow" | "identifiedRoom"> = {
  id: "reception-room",
  lqipDataUri: "data:image/webp;base64,UklGRuIAAABXRUJQVlA4INYAAABQBQCdASogABIAPsFOoEqnpCMhsAgA8BgJYwCxHzRA2CxAhf+MvyG87B4ohvdDfa4OfpAA/sd3+EQtcXeg0lOmMh1xq3rh0qo0vCyh9Mk4Hr8bEJYUsqLLRWtj2lQWPOZQY1PMTXtope7OIPHL849F0Ny1z75KMilHMSh0h8yjrUmzqWn+wlY83o+WgmJQjJmtQbp0ZB7Mb4XN0vPiZ1zjoI96hoLLOtAAR0u94+jw3hTtxzNeEE5dRltjlwnTHAvBQu0Rgxa65+dsLNXXsrmQHpzxD/gA",
  start: plateFiles("plate-reception"),
  end: null,
  videoUhdSrc: null,
  videoDesktopSrc: null,
  videoMobileSrc: null,
  objectPosition: "50% 50%",
};

const ROBERT_ADAM_BASE: Omit<ArrivalMediaPlate, "venueEyebrow" | "identifiedRoom"> = {
  id: "robert-adam-room",
  lqipDataUri: "data:image/webp;base64,UklGRuAAAABXRUJQVlA4INQAAACwBQCdASogABIAPsFWoUunpSMhsBgIAPAYCWMAd6EwAB8axPNgn2n+vOqindFE/RsB/uqzmfYA/pqsqvl5F7XXEnfp3OzN4ZmcC96m0KuV6AQjslTei89MsngkMkX8LDJ3utC1rZ1m2P1vfR/WTUOJ+AXxJa394//G9j1T6ozW4r3dXHZfDN998C7GarsvnMmuNA8xRf5enSMDBHMuO3VDHTCqNvH+hea3F5a52ZXVSMeM9PiBLscA+Te3Tu8iu/K/H1SanQfse7viwyiUSL0V2WyAAA==",
  start: plateFiles("plate-robert-adam"),
  end: null,
  videoUhdSrc: null,
  videoDesktopSrc: null,
  videoMobileSrc: null,
  objectPosition: "50% 46%",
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

// ---------------------------------------------------------------------------
// Per-config room memory — tiny localStorage LRU shared with index.html's
// first-paint boot script so reloading or revisiting `/plan/:code` opens
// straight onto that layout's real room at millisecond 0, with zero swap.
// ---------------------------------------------------------------------------

export const ARRIVAL_ROOM_CACHE_KEY = "venviewer.arrival.rooms.v1";
const MAX_REMEMBERED_ROOMS = 40;

export interface RememberedArrivalRoom {
  readonly roomSlug: string;
  readonly roomName: string | null;
  readonly venueName: string | null;
  readonly isTradesHall: boolean;
}

interface StoredArrivalRoomMap {
  readonly order: readonly string[];
  readonly entries: Readonly<Record<string, RememberedArrivalRoom>>;
}

function isRememberedRoom(value: unknown): value is RememberedArrivalRoom {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v["roomSlug"] === "string"
    && (v["roomName"] === null || typeof v["roomName"] === "string")
    && (v["venueName"] === null || typeof v["venueName"] === "string")
    && typeof v["isTradesHall"] === "boolean";
}

function readRoomCache(): StoredArrivalRoomMap {
  if (typeof window === "undefined") return { order: [], entries: {} };
  try {
    const raw = window.localStorage.getItem(ARRIVAL_ROOM_CACHE_KEY);
    if (raw === null) return { order: [], entries: {} };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { order: [], entries: {} };
    const obj = parsed as Record<string, unknown>;
    const rawOrder = Array.isArray(obj["order"]) ? obj["order"].filter((k): k is string => typeof k === "string") : [];
    const rawEntries = typeof obj["entries"] === "object" && obj["entries"] !== null
      ? obj["entries"] as Record<string, unknown>
      : {};
    const entries: Record<string, RememberedArrivalRoom> = {};
    const order: string[] = [];
    for (const key of rawOrder) {
      const candidate = rawEntries[key];
      if (isRememberedRoom(candidate)) {
        entries[key] = candidate;
        order.push(key);
      }
    }
    return { order, entries };
  } catch {
    return { order: [], entries: {} };
  }
}

export function readRememberedArrivalRoom(configId: string | null | undefined): RememberedArrivalRoom | null {
  if (configId === null || configId === undefined || configId.trim().length === 0) return null;
  const cache = readRoomCache();
  // Its own entries only: a layout code such as `constructor` is not one of Object.prototype's members.
  return Object.hasOwn(cache.entries, configId) ? cache.entries[configId] ?? null : null;
}

export function rememberArrivalRoom(configId: string, room: RememberedArrivalRoom): void {
  if (typeof window === "undefined" || configId.trim().length === 0 || room.roomSlug.trim().length === 0) return;
  try {
    const cache = readRoomCache();
    const nextOrder = [...cache.order.filter((id) => id !== configId), configId].slice(-MAX_REMEMBERED_ROOMS);
    const nextEntries: Record<string, RememberedArrivalRoom> = {};
    for (const id of nextOrder) {
      if (id === configId) nextEntries[id] = room;
      else if (cache.entries[id] !== undefined) nextEntries[id] = cache.entries[id];
    }
    window.localStorage.setItem(ARRIVAL_ROOM_CACHE_KEY, JSON.stringify({ order: nextOrder, entries: nextEntries }));
  } catch {
    // Private browsing / quota errors must never disrupt opening the planner.
  }
}

export function clearRememberedArrivalRoomsForTests(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ARRIVAL_ROOM_CACHE_KEY);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export interface ResolveArrivalMediaInput {
  readonly pathname: string;
  readonly search: string;
  readonly resolvedSpaceSlug?: string | null;
  readonly isTradesHall?: boolean | null;
}

const PLAN_ROOT = /^\/plan\/?$/u;
const PLAN_CONFIG = /^\/plan\/([^/]+)\/?$/u;
const PLAN_ANY = /^\/plan(?:\/[^/]+)?\/?$/u;
const VENUE_PLAN = /^\/v\/([^/]+)\/plan\/?$/u;

/** What the curtain knows of an arrival before the app has read anything: the shell's first seed. */
export interface ArrivalSeed {
  readonly stage: "layout" | "route";
  readonly roomSlug: string | null;
  readonly roomName: string | null;
  readonly venueName: string | null;
  readonly isTradesHall: boolean | null;
}

/**
 * The curtain's seed for a planner address (PlannerArrivalShell begins the arrival with it, and index.html's boot
 * script preloads the poster resolveArrivalMedia then gives for it): the room the address names, else this
 * browser's memory of a saved layout's room. The remembered venue is the layout's whatever room the address
 * names; the remembered room's name is used only for that same room.
 */
export function arrivalSeed(pathname: string, search: string): ArrivalSeed {
  const configId = extractPlanConfigId(pathname);
  const querySpace = new URLSearchParams(search).get("space");
  const remembered = configId !== null ? readRememberedArrivalRoom(configId) : null;
  const sameRoom = remembered !== null
    && (querySpace === null || querySpace.trim().toLowerCase() === remembered.roomSlug.trim().toLowerCase());
  return {
    stage: configId !== null ? "layout" : "route",
    roomSlug: querySpace ?? remembered?.roomSlug ?? null,
    roomName: sameRoom ? remembered.roomName : null,
    venueName: remembered?.venueName ?? null,
    isTradesHall: remembered?.isTradesHall ?? null,
  };
}

/** Extracts `:code` from `/plan/:code`, or null for bare `/plan` or other paths. */
export function extractPlanConfigId(pathname: string): string | null {
  const match = PLAN_CONFIG.exec(pathname);
  return match?.[1] ?? null;
}

/**
 * Picks the threshold plate for any route/session state, or `null` when no
 * real venue room is known yet (pure architectural obsidian stillness — never
 * an invented generic hall or another venue's photograph).
 */
export function resolveArrivalMedia({
  pathname,
  search,
  resolvedSpaceSlug = null,
  isTradesHall = null,
}: ResolveArrivalMediaInput): ArrivalMediaPlate | null {
  // 1. The room as the API (or this browser's memory of the layout) names it, once its venue is known: its own
  //    plate if the venue is Trades Hall, none if not. Until the venue is known a room's name alone is nobody's,
  //    and the address decides, below: another venue's ?space=grand-hall is not Trades Hall's Grand Hall.
  if (resolvedSpaceSlug !== null && isTradesHall !== null) {
    return isTradesHall ? tradesHallPlateForSlug(resolvedSpaceSlug, true) : null;
  }

  const params = new URLSearchParams(search);
  const querySpace = params.get("space");

  // 2. Explicit Grand Hall walkthrough, or an explicit ?space= on bare /plan, which is Trades Hall's own planner. On a
  //    saved layout's address the venue is the layout's, unknown until it is read or remembered (step 1 or 4): a
  //    ?space= there names no venue's room.
  if (pathname === "/room/grand-hall") {
    return { ...GRAND_HALL_BASE, venueEyebrow: "TRADES HALL · GLASGOW", identifiedRoom: true };
  }
  if (PLAN_ROOT.test(pathname) && querySpace !== null && querySpace.trim().length > 0) {
    return tradesHallPlateForSlug(querySpace, true);
  }

  // 3. Venue-scoped planner routes: only show Trades Hall plates for Trades Hall's slug.
  const venueMatch = VENUE_PLAN.exec(pathname);
  if (venueMatch !== null) {
    const slug = venueMatch[1]?.toLowerCase() ?? "";
    // By the exact slug set: a slug that merely contains "trades-hall" is another venue's.
    if (isTradesHallVenueSlug(slug)) {
      return tradesHallPlateForSlug(querySpace ?? "grand-hall", querySpace !== null);
    }
    return null;
  }

  // 4. Saved layout `/plan/:code`: use this browser's verified room memory if known,
  //    otherwise stay on pure obsidian velvet until the API identifies the real room.
  const configId = extractPlanConfigId(pathname);
  if (configId !== null) {
    const remembered = readRememberedArrivalRoom(configId);
    if (remembered !== null && remembered.isTradesHall) {
      return tradesHallPlateForSlug(remembered.roomSlug, true);
    }
    return null;
  }

  // 5. Bare `/plan` opens the flagship Grand Hall by default: show its quiet dusk
  //    atmosphere immediately without falsely claiming the room name before bootstrap.
  if (PLAN_ROOT.test(pathname)) {
    return { ...GRAND_HALL_BASE, venueEyebrow: null, identifiedRoom: false };
  }

  return null;
}

/** Whether the path is a planner entry route that wears the dark threshold. */
export function isPlannerArrivalPath(pathname: string): boolean {
  return PLAN_ANY.test(pathname) || VENUE_PLAN.test(pathname);
}

// Continuous compositor animation clock for fallback crossfade / still drift.
let thresholdClockStartMs: number | null = null;
const THRESHOLD_CLOCK_STALE_MS = 25_000;

export function readThresholdElapsedMs(): number {
  const now = typeof performance !== "undefined" ? performance.now() : 0;
  if (thresholdClockStartMs === null || now - thresholdClockStartMs > THRESHOLD_CLOCK_STALE_MS) {
    thresholdClockStartMs = now;
  }
  return Math.max(0, now - thresholdClockStartMs);
}

export function resetThresholdAnimationClock(): void {
  thresholdClockStartMs = null;
}
