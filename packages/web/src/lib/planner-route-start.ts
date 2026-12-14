import { listSpaces, listVenues } from "../api/spaces.js";
import { earlyHallPhotoQuality } from "../components/grand-hall/hall-device-finish.js";
import { isModelledGrandHall } from "../components/grand-hall/hall-identity.js";
import { startHallSurveyFiles } from "../components/grand-hall/hall-survey-early.js";
import { hallSurveyStartFiles } from "../components/grand-hall/hall-survey-files.js";
import { isTradesHallVenueSlug } from "../hooks/use-trades-hall-venue.js";
import { whenArrivalLinkSettled } from "./arrival-link.js";
import { currentDeviceContext, deviceFormFactor } from "./device-tier.js";
import { probeGpu, type GpuReading } from "./gpu-class.js";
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
// scene to mount. Only fetches move: whether a signed-in person may use the
// venue, the draft and its claim stay in the bootstrap. The router loads this
// module as a small chunk of its own, free of three.js, so the front door's
// entry does not carry it.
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
 * Only on a full link (lib/arrival-link.ts, T-875): on a light one these Low
 * downloads would compete with the planner's own code, and the hall starts
 * them itself as its 3D view comes up, relief first and at High
 * (hall-arrival-survey.ts). A pending verdict is waited for: a fresh visit
 * on a fast line settles it within a fraction of a second, usually before the
 * route matches; one whose code came from the cache settles it as the plate
 * arrives; and index.html settles any within 4 s.
 */
async function startGrandHallFiles(reading: GpuReading): Promise<void> {
  if (dataSaverOn()) return;
  if ((await whenArrivalLinkSettled()) !== "full") return;
  const quality = earlyHallPhotoQuality(deviceFormFactor(currentDeviceContext()), reading);
  if (quality !== null) startHallSurveyFiles(hallSurveyStartFiles(quality));
}

/**
 * Starts what the bootstrap and the hall will ask for at this address. Never
 * throws: a read that fails here is not shared, so the bootstrap makes it
 * again, and the hall fetches any file not started here.
 */
export function startPlannerRoute(address: PlannerRouteAddress): void {
  if (!plannerBootstrapAddress(address)) return;
  // A computer's photographs depend on its graphics adapter, so ask now,
  // beside the reads; PlannerScene later finds the same probe answered.
  const reading = probeGpu();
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
      if (isModelledGrandHall(room, isTradesHallVenueSlug(resolution.venue.slug))) await startGrandHallFiles(await reading);
    })
    .catch(() => undefined);
}
