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

export interface UpdateVenueInput {
  readonly name?: string;
  readonly address?: string;
  readonly logoUrl?: string | null;
  readonly brandColour?: string | null;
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

export async function listVenues(options: ListOptions = {}): Promise<Venue[]> {
  if (options.shared !== true) return api.get("/venues", z.array(VenueSchema));
  // Each reader gets its own array, so no reader can change another's list.
  const venues = await sharedVenueLists.read("venues", () => api.getPublic("/venues", z.array(VenueSchema)));
  return [...venues];
}

export async function getVenue(venueId: string): Promise<VenueDetail> {
  return api.get(`/venues/${venueId}`, VenueDetailSchema);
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
