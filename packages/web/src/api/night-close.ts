import {
  NightSchema,
  NightsSchema,
  type CloseNight,
  type Night,
  type Nights,
  type RemoveNightItem,
  type ReopenNight,
  type ReviewNight,
  type SetLastGuest,
  type WriteNightItem,
} from "@omnitwin/types";
import { api, ApiError } from "./client.js";
import { getPresignedUrl, uploadToR2, type UploadProgress } from "./uploads.js";

// ---------------------------------------------------------------------------
// The night's close (T-1065): one night of a venue, by its board day. Every
// write is answered with the night as it then stands, and may be sent again
// unchanged: docs/engineering/night-close.md says what each does then.
//
// The floor's writes go through the outbox (lib/night-outbox.ts), which keeps
// them on the device first; the office's review goes from its own page.
// ---------------------------------------------------------------------------

function nightsPath(venueId: string): string {
  return `/venues/${encodeURIComponent(venueId)}/nights`;
}

function nightPath(venueId: string, day: string): string {
  return `${nightsPath(venueId)}/${encodeURIComponent(day)}`;
}

function itemPath(venueId: string, day: string, itemId: string): string {
  return `${nightPath(venueId, day)}/items/${encodeURIComponent(itemId)}`;
}

/** The office's list, the newest first; `before` reads on from a night. */
export function listNights(venueId: string, before?: string, signal?: AbortSignal): Promise<Nights> {
  return api.get(`${nightsPath(venueId)}${before === undefined ? "" : `?before=${encodeURIComponent(before)}`}`, NightsSchema, signal);
}

export function getNight(venueId: string, day: string, signal?: AbortSignal): Promise<Night> {
  return api.get(nightPath(venueId, day), NightSchema, signal);
}

export function writeNightItem(venueId: string, day: string, itemId: string, body: WriteNightItem, signal?: AbortSignal): Promise<Night> {
  return api.put(itemPath(venueId, day, itemId), body, NightSchema, { signal });
}

export function removeNightItem(venueId: string, day: string, itemId: string, body: RemoveNightItem, signal?: AbortSignal): Promise<Night> {
  return api.post(`${itemPath(venueId, day, itemId)}/remove`, body, undefined, NightSchema, { signal });
}

export function setNightLastGuest(venueId: string, day: string, body: SetLastGuest, signal?: AbortSignal): Promise<Night> {
  return api.put(`${nightPath(venueId, day)}/last-guest`, body, NightSchema, { signal });
}

export function closeNight(venueId: string, day: string, body: CloseNight, signal?: AbortSignal): Promise<Night> {
  return api.post(`${nightPath(venueId, day)}/close`, body, undefined, NightSchema, { signal });
}

export function reopenNight(venueId: string, day: string, body: ReopenNight, signal?: AbortSignal): Promise<Night> {
  return api.post(`${nightPath(venueId, day)}/reopen`, body, undefined, NightSchema, { signal });
}

/** The office's look through a closed night, in one press. */
export function reviewNight(venueId: string, day: string, body: ReviewNight, signal?: AbortSignal): Promise<Night> {
  return api.post(`${nightPath(venueId, day)}/review`, body, undefined, NightSchema, { signal });
}

const PHOTO_ENDING: Readonly<Record<string, string>> = { "image/png": "png", "image/webp": "webp" };

/** The code of a photograph that the venue gave a place to and that did not get there: the store failed, or could not be reached. */
export const NIGHT_PHOTO_NOT_STORED = "NIGHT_PHOTO_NOT_STORED";

/**
 * Puts one photograph in the venue's private store and resolves its id, to be
 * named with a thing on a night. It goes under a plain name: what a phone
 * called the file is nobody's business. One that no thing names goes after a day.
 * The store is another machine than the venue's own, and its failures say so:
 * they are not about the sign-in, nor about whether the venue can be reached.
 */
export async function uploadNightPhoto(venueId: string, photo: Blob, onProgress?: (progress: UploadProgress) => void): Promise<string> {
  const type = photo.type in PHOTO_ENDING ? photo.type : "image/jpeg";
  const file = new File([photo], `photograph.${PHOTO_ENDING[type] ?? "jpg"}`, { type });
  const place = await getPresignedUrl(file.name, file.type, file.size, "night_close", venueId);
  try {
    await uploadToR2(place.uploadUrl, file, onProgress);
  } catch (failure) {
    throw new ApiError(failure instanceof ApiError ? failure.status : 0, "The photograph could not be stored.", NIGHT_PHOTO_NOT_STORED, failure);
  }
  return place.fileId;
}
