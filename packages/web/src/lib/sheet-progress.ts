import { z } from "zod";
import { getAuthToken } from "../api/client.js";
import { API_URL } from "../config/env.js";

/** A layout's ticks for the event the sheet was opened for: ticks belong to an
 *  event, so a layout reused from an earlier event never arrives already set.
 *  With no event named, the server keeps to the layout's only event, if any. */
export function progressUrl(configId: string, eventId: string | null | undefined): string {
  const query = eventId === null || eventId === undefined ? "" : `?eventId=${encodeURIComponent(eventId)}`;
  return `${API_URL}/hallkeeper/${configId}/progress${query}`;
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

const WriteAnswerSchema = z.object({ data: z.object({ eventId: z.uuid().nullable().optional() }) });

/** Where the server kept a tick it took: an event, or none (null); undefined
 *  when its answer does not say (an API older than ticks per event). */
export async function landedIn(res: Response): Promise<string | null | undefined> {
  try {
    const parsed = WriteAnswerSchema.safeParse(await res.json());
    return parsed.success ? parsed.data.data.eventId : undefined;
  } catch {
    return undefined;
  }
}
