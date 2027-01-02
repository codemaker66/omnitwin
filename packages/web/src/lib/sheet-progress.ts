import { z } from "zod";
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

const WriteAnswerSchema = z.object({ data: z.object({
  eventId: z.uuid().nullable().optional(),
  checkedAt: z.string().optional(),
  quantity: z.number().nullable().optional(),
}) });

/** What the server says of a tick it took. */
export interface TakenTick {
  /** Where it keeps it: an event, or none (null); undefined when it does not
   *  say (an API older than ticks per event). */
  readonly place: string | null | undefined;
  /** For a check: the one that stands on the row now, and how many pieces it
   *  was given to. Somebody else's, where theirs was there first or came after
   *  this one was pressed. Absent from an API that does not say. */
  readonly stands?: { readonly at: string; readonly quantity: number | undefined };
}

export async function landedIn(res: Response): Promise<TakenTick> {
  try {
    const { data } = WriteAnswerSchema.parse(await res.json());
    return { place: data.eventId, ...(data.checkedAt === undefined ? {} : { stands: { at: data.checkedAt, quantity: data.quantity ?? undefined } }) };
  } catch {
    return { place: undefined };
  }
}
