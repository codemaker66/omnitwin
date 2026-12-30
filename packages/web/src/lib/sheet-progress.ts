import { getAuthToken } from "../api/client.js";
import { API_URL } from "../config/env.js";

function forEvent(eventId: string | null | undefined): string {
  return eventId === null || eventId === undefined ? "" : `?eventId=${encodeURIComponent(eventId)}`;
}

/** A layout's setup sheet, for the event it was opened from: one that is used
 *  for several prints the wrong event's hour without it. */
export function setupSheetPath(configId: string, eventId: string | null): string {
  return `/hallkeeper/${configId}/v2${forEvent(eventId)}`;
}

/** A layout's ticks for the event the sheet was opened for: ticks belong to an
 *  event, so a layout reused from an earlier event never arrives already set.
 *  With no event named, the server keeps to the layout's only event, if any. */
export function progressPath(configId: string, eventId: string | null | undefined): string {
  return `/hallkeeper/${configId}/progress${forEvent(eventId)}`;
}
export function progressUrl(configId: string, eventId: string | null | undefined): string {
  return `${API_URL}${progressPath(configId, eventId)}`;
}

/** Headers for one progress request, with a token asked for now. A sync sends
 *  its queued ticks one after another, which takes a while on a weak signal:
 *  a token read once at the start can lapse before the last of them goes. */
export async function progressHeaders(): Promise<Record<string, string>> {
  const token = await getAuthToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token !== null) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}
