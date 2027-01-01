import { z } from "zod";
import { FloorPlanPointSchema, type FloorPlanPoint } from "@omnitwin/types";
import { createSharedRead } from "../lib/shared-read.js";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Response schemas — Zod validation at the API boundary.
//
// Venue/Space responses parsed from server JSON are validated before reaching
// the dashboard and editor. widthM/lengthM/heightM stay strings (DB numeric
// columns serialised as strings). FloorPlanPointSchema is reused from
// @omnitwin/types. Request inputs stay plain interfaces — they are outbound
// payloads composed by application code, and on create/update the API accepts
// the polygon only.
// ---------------------------------------------------------------------------

const VenueSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  address: z.string(),
  logoUrl: z.string().nullable(),
  brandColour: z.string().nullable(),
  // The venue's IANA wall clock (venues.timezone, migration 0015). GET
  // /venues/:id has always returned it; the schema used to strip it, which is
  // why hallkeeper surfaces fell back to a hard-coded "Europe/London".
  // Optional so recorded fixtures and older servers stay valid — consumers
  // fall back rather than render an empty zone.
  timezone: z.string().min(1).optional(),
});

export type Venue = z.infer<typeof VenueSchema>;

const SpaceSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  name: z.string(),
  slug: z.string(),
  widthM: z.string(),
  lengthM: z.string(),
  heightM: z.string(),
  floorPlanOutline: z.array(FloorPlanPointSchema),
  loadoutCount: z.number().optional(),
});

export type Space = z.infer<typeof SpaceSchema>;

const DeletedRoomDetailsSchema = z.object({ deletedSpaceId: z.string().min(1), deletedSpaceName: z.string().min(1) });

const VenueDetailSchema = VenueSchema.extend({
  spaces: z.array(SpaceSchema),
});

export type VenueDetail = z.infer<typeof VenueDetailSchema>;

/** What the venue's own form shows and changes. */
export type VenueFormValues = Pick<Venue, "name" | "address" | "logoUrl" | "brandColour">;

export interface UpdateVenueInput extends Partial<VenueFormValues> {
  /** What the form was showing for the fields it changes. One changed since by
   *  someone else is refused with what it says now (venueFromRefusal). */
  readonly expected?: Partial<VenueFormValues>;
}

export interface CreateVenueInput {
  readonly name: string;
  readonly slug: string;
  readonly address: string;
}

export interface CreateSpaceInput {
  readonly name: string;
  readonly slug: string;
  readonly heightM: number;
  readonly floorPlanOutline: readonly FloorPlanPoint[];
}

export interface UpdateSpaceInput {
  readonly name?: string;
  readonly heightM?: number;
  readonly floorPlanOutline?: readonly FloorPlanPoint[];
  /** What the form was showing for the fields it changes, as for a venue
   *  (spaceFromRefusal). */
  readonly expected?: {
    readonly name?: string;
    readonly heightM?: number;
    readonly floorPlanOutline?: readonly FloorPlanPoint[];
  };
}

const VenueChangedDetailsSchema = z.object({
  changed: z.array(z.enum(["name", "address", "logoUrl", "brandColour"])).min(1),
  name: z.string(),
  address: z.string(),
  logoUrl: z.string().nullable(),
  brandColour: z.string().nullable(),
});

const SpaceChangedDetailsSchema = z.object({
  changed: z.array(z.enum(["name", "heightM", "floorPlanOutline"])).min(1),
  name: z.string(),
  heightM: z.string(),
  floorPlanOutline: z.array(FloorPlanPointSchema),
});

/** A refusal's fields that someone changed since the form opened, and all of
 *  the form's fields as they are stored now. Nothing of the save was kept. */
export type VenueChanged = z.infer<typeof VenueChangedDetailsSchema>;
export type SpaceChanged = z.infer<typeof SpaceChangedDetailsSchema>;

/** What the venue says now, from the refusal of a save over someone's newer
 *  change (409 VENUE_CHANGED); null for any other failure. */
export function venueFromRefusal(error: unknown): VenueChanged | null {
  if (!(error instanceof ApiError) || error.code !== "VENUE_CHANGED") return null;
  const parsed = VenueChangedDetailsSchema.safeParse(error.details);
  return parsed.success ? parsed.data : null;
}

/** The same for a room (409 SPACE_CHANGED). */
export function spaceFromRefusal(error: unknown): SpaceChanged | null {
  if (!(error instanceof ApiError) || error.code !== "SPACE_CHANGED") return null;
  const parsed = SpaceChangedDetailsSchema.safeParse(error.details);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------
// The planner's shared lists (T-685, after X Engineering's rebuild of x.com)
//
// The planner asks for the venue list and a venue's rooms as soon as its
// address is recognised, while its own code is still downloading, and asks
// again in its bootstrap. Passing { shared: true } makes those one request:
// a read still in flight, or one that arrived in the last 30 s, is given
// again. Both lists are public and the same for everyone, so a shared read
// goes without the visitor's sign-in, which also spares a signed-in person a
// CORS preflight. Every venue or room write in this tab forgets them, so the
// planner never opens on a list this tab has just changed; a change made
// elsewhere shows within 30 s.
// ---------------------------------------------------------------------------

/** How long a shared list is given again after it arrived. */
export const SHARED_LIST_MAX_AGE_MS = 30_000;

const sharedVenueLists = createSharedRead<Venue[]>(SHARED_LIST_MAX_AGE_MS);
const sharedRoomLists = createSharedRead<Space[]>(SHARED_LIST_MAX_AGE_MS);

export interface ListOptions {
  /** Join the planner's shared read (above). Unset: a fresh read, with the sign-in. */
  readonly shared?: boolean;
}

/** Forget the shared lists. Every venue or room write calls this. */
export function forgetSharedLists(): void {
  sharedVenueLists.clear();
  sharedRoomLists.clear();
}

/** A venue or room write: the shared lists are forgotten once it settles, whatever its outcome. */
async function writing<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } finally {
    forgetSharedLists();
  }
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

const VenuePageSchema = z.object({
  data: z.array(VenueSchema),
  /** Absent from recorded fixtures: then the page is the list. */
  meta: z.object({ total: z.number().int().nonnegative() }).optional(),
});

/** The most venues the API gives in one page. */
const VENUE_PAGE = 100;

/** Every venue. The API gives them a page at a time, twenty unless asked for
 *  more: the first request is the plain one, which holds them all while there
 *  are few, and the rest are read only when it says there are more. */
async function everyVenue(read: (path: string) => Promise<z.infer<typeof VenuePageSchema>>): Promise<Venue[]> {
  const first = await read("/venues");
  const venues = new Map(first.data.map((venue) => [venue.id, venue]));
  const total = first.meta?.total ?? first.data.length;
  let offset = first.data.length;
  while (offset < total) {
    const page = await read(`/venues?limit=${String(VENUE_PAGE)}&offset=${String(offset)}`);
    if (page.data.length === 0) break;
    for (const venue of page.data) venues.set(venue.id, venue);
    offset += page.data.length;
  }
  return [...venues.values()];
}

export async function listVenues(options: ListOptions = {}): Promise<Venue[]> {
  if (options.shared !== true) return everyVenue((path) => api.getEnvelope(path, VenuePageSchema));
  // Each reader gets its own array, so no reader can change another's list.
  const venues = await sharedVenueLists.read("venues", () => everyVenue((path) => api.getPublicEnvelope(path, VenuePageSchema)));
  return [...venues];
}

export async function getVenue(venueId: string, signal?: AbortSignal): Promise<VenueDetail> {
  return api.get(`/venues/${venueId}`, VenueDetailSchema, signal);
}

export async function updateVenue(venueId: string, data: UpdateVenueInput): Promise<Venue> {
  return writing(api.patch(`/venues/${venueId}`, data, VenueSchema));
}

export async function createVenue(data: CreateVenueInput): Promise<Venue> {
  return writing(api.post("/venues", data, undefined, VenueSchema));
}

export async function createSpace(venueId: string, data: CreateSpaceInput): Promise<Space> {
  return writing(api.post(`/venues/${venueId}/spaces`, data, undefined, SpaceSchema));
}

export async function listSpaces(venueId: string, options: ListOptions = {}): Promise<Space[]> {
  const path = `/venues/${venueId}/spaces`;
  if (options.shared !== true) return api.get(path, z.array(SpaceSchema));
  const rooms = await sharedRoomLists.read(venueId, () => api.getPublic(path, z.array(SpaceSchema)));
  return [...rooms];
}

export async function getSpace(venueId: string, spaceId: string): Promise<Space> {
  return api.get(`/venues/${venueId}/spaces/${spaceId}`, SpaceSchema);
}

export async function updateSpace(venueId: string, spaceId: string, data: UpdateSpaceInput): Promise<Space> {
  return writing(api.patch(`/venues/${venueId}/spaces/${spaceId}`, data, SpaceSchema));
}

export async function deleteSpace(venueId: string, spaceId: string): Promise<void> {
  await writing(api.delete(`/venues/${venueId}/spaces/${spaceId}`));
}

/** A deleted room back as it was, with its layouts, loadouts and bookings. */
export async function restoreSpace(venueId: string, spaceId: string): Promise<Space> {
  return writing(api.post(`/venues/${venueId}/spaces/${spaceId}/restore`, {}, undefined, SpaceSchema));
}

/** The deleted room a new room's address belongs to, when the API names one
 *  (409 SLUG_EXISTS); null for any other failure. */
export function deletedRoomHoldingSlug(error: unknown): { readonly id: string; readonly name: string } | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== "SLUG_EXISTS") return null;
  const parsed = DeletedRoomDetailsSchema.safeParse(error.details);
  return parsed.success ? { id: parsed.data.deletedSpaceId, name: parsed.data.deletedSpaceName } : null;
}

export async function deleteVenue(venueId: string): Promise<void> {
  await writing(api.delete(`/venues/${venueId}`));
}
