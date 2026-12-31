import { listSpaces, listVenues } from "../api/spaces.js";
import { earlyHallPhotoQuality } from "../components/grand-hall/hall-device-finish.js";
import { isModelledGrandHall } from "../components/grand-hall/hall-identity.js";
import { startHallSurveyFiles } from "../components/grand-hall/hall-survey-early.js";
import { hallSurveyStartFiles } from "../components/grand-hall/hall-survey-files.js";
import { openingPictureHere, resolveArrivalMedia } from "../components/shared/arrival-media.js";
import type { GrandHallCandidate } from "../data/room-geometries.js";
import { isTradesHallVenueSlug, readTradesHall } from "../hooks/use-trades-hall-venue.js";
import { isThresholdCovering, usePlannerArrivalStore } from "../stores/planner-arrival-store.js";
import { currentDeviceContext, deviceFormFactor } from "./device-tier.js";
import { probeGpu, type GpuReading } from "./gpu-class.js";
import { askForPicture } from "./picture-ahead.js";
import { choosePlannerRoom, PLANNER_DEFAULT_SPACE_SLUG } from "./planner-default-room.js";
import { resolvePlannerVenue } from "./planner-venue-resolution.js";

// ---------------------------------------------------------------------------
// What the planner starts from its address alone (T-685, after X
// Engineering's rebuild of x.com)
//
// The planner's bootstrap reads the venue list, then the venue's rooms, then
// opens or makes a draft: requests in a row that used to start only once the
// planner's own code (1.3 MB) had arrived and run. The address says what a
// fresh bootstrap will read, so the router starts the two public reads as the
// route matches, beside the page's code, and the bootstrap joins them through
// the shared lists (api/spaces.ts). When the bootstrap reopens a plan this
// entry already made, or a layout is already open, it reads neither, and the
// reads started here go unused. When the room the bootstrap will open is
// Trades Hall's drawn Grand Hall, the hall's photographs and the walls' relief
// start then too (hall-survey-early.ts), in the size the hall will choose: the
// largest downloads on the way to a lit room, which used to wait for the 3D
// scene to mount. A saved plan's address does not name its room, so its hall's
// files start once the plan's room is read (startHallOf). Either way they come
// behind the picture that the curtain shows and behind the planner's own code:
// the site's host mixes what is on its way together (planner-picture.ts), and
// without the code there is no hall to light. Only fetches move: whether a
// signed-in person may use the venue, the draft and its claim stay in the
// bootstrap. The router loads this module as a small chunk of its own, free of
// three.js, so the front door's entry does not carry it.
// ---------------------------------------------------------------------------

export interface PlannerRouteAddress {
  /** /plan/:code — a saved layout, which opens without the bootstrap. */
  readonly code: string | undefined;
  /** /v/:venueSlug/plan */
  readonly venueSlug: string | undefined;
  /** The address's query, as location.search gives it. */
  readonly search: string;
}

/**
 * Whether a fresh bootstrap at this address lists the venues and a venue's
 * rooms: no saved layout and no event. It skips them when it reopens a plan
 * this entry already made or a layout is already open.
 */
export function plannerBootstrapAddress(address: PlannerRouteAddress): boolean {
  return address.code === undefined && !new URLSearchParams(address.search).has("eventId");
}

/** Whether the browser says Data Saver is on (Chrome's navigator.connection); false where it cannot say. */
function dataSaverOn(): boolean {
  const connection: unknown = (navigator as { readonly connection?: unknown }).connection;
  return typeof connection === "object" && connection !== null && "saveData" in connection && connection.saveData === true;
}

/**
 * Starts the drawn hall's first files, when the size it will take is already
 * certain. With Data Saver on they are left to the hall, which fetches them
 * only once it is drawn, as the front door's background fetch is skipped.
 * The arrival curtain is told once they are here, as its film follows them.
 */
function startGrandHallFiles(reading: GpuReading): void {
  if (dataSaverOn()) return;
  const quality = earlyHallPhotoQuality(deviceFormFactor(currentDeviceContext()), reading);
  if (quality === null) return;
  void startHallSurveyFiles(hallSurveyStartFiles(quality)).then((here) => {
    if (here) usePlannerArrivalStore.getState().markPhotographsHere();
  });
}

/**
 * What the curtain shows of the hall, first on the line: whether the venue is
 * Trades Hall, before which it shows nobody's picture, and that picture. Two
 * megabytes and more of photographs in front of them left a saved plan's
 * curtain dark, on slow shared Wi-Fi, until it lifted. Settles with the
 * venue's answer (null where it could not be read) when both have come or
 * failed, and at once when no curtain covers.
 */
async function curtainFirst(venueId: string): Promise<boolean | null> {
  if (!isThresholdCovering(usePlannerArrivalStore.getState().phase)) return null;
  const plate = resolveArrivalMedia({ pathname: "/room/grand-hall", search: "" });
  const [tradesHall] = await Promise.all([
    readTradesHall(venueId).catch(() => null),
    plate === null ? undefined : askForPicture(openingPictureHere(plate)),
  ]);
  return tradesHall;
}

/**
 * Starts the drawn hall's first files for the room a plan has turned out to
 * be in, as the planner reads it: a saved plan's address does not name it. The
 * hall would ask for them only once its 3D scene has been built, one to two
 * seconds later, and they are the last thing its arrival waits for (T-1080).
 * The curtain's own picture goes before them. Files already started, or asked
 * for by the hall meanwhile, are not started again, and once `left` says that
 * the planner has gone, or has turned to another room, nothing starts for it.
 */
export function startHallOf(room: (GrandHallCandidate & { readonly venueId: string }) | null, left: AbortSignal): void {
  if (room === null || !isModelledGrandHall(room, null) || dataSaverOn()) return;
  void Promise.all([probeGpu(), curtainFirst(room.venueId)])
    .then(([reading, tradesHall]) => { if (!left.aborted && isModelledGrandHall(room, tradesHall)) startGrandHallFiles(reading); })
    .catch(() => undefined);
}

/**
 * Starts what the bootstrap and the hall will ask for at this address. Never
 * throws: a read that fails here is not shared, so the bootstrap makes it
 * again, and the hall fetches any file not started here. What `codeHere` gives
 * settles once the planner's page has its code, or cannot have it.
 */
export function startPlannerRoute(address: PlannerRouteAddress, codeHere: () => Promise<void>): void {
  // A computer's photographs depend on its graphics adapter, so ask now,
  // beside the reads; startHallOf and PlannerScene later find the same probe
  // answered.
  const reading = probeGpu();
  if (!plannerBootstrapAddress(address)) return;
  void listVenues({ shared: true })
    .then(async (venues) => {
      // The venue the bootstrap opens, whoever is signed in. For a signed-in
      // person who may not use it, the bootstrap shows the forbidden screen,
      // and these rooms and any early hall files go unused.
      const resolution = resolvePlannerVenue(venues, address.venueSlug, null);
      if (resolution.status !== "resolved") return;
      const rooms = await listSpaces(resolution.venue.id, { shared: true });
      const wanted = new URLSearchParams(address.search).get("space") ?? PLANNER_DEFAULT_SPACE_SLUG;
      const room = choosePlannerRoom(rooms, wanted);
      if (!isModelledGrandHall(room, isTradesHallVenueSlug(resolution.venue.slug))) return;
      await codeHere();
      startGrandHallFiles(await reading);
    })
    .catch(() => undefined);
}
