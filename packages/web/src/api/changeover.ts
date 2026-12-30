import { z } from "zod";
import { ChangeoverSchema, type Changeover } from "@omnitwin/types";
import { ApiError, api } from "./client.js";

/**
 * What moves when a room goes from one booking's layout to the next one's:
 * the two layouts' configuration ids, the same one twice when the next
 * booking keeps the layout. With the two bookings' events, the lines that the
 * venue has changed for them since are counted as they stand. An API from
 * before that refuses the events (400), and is asked again without them.
 */
export async function getChangeover(
  input: { readonly from: string; readonly to: string; readonly fromEvent?: string | null; readonly toEvent?: string | null },
  signal?: AbortSignal,
): Promise<Changeover> {
  const ask = (events: Readonly<Record<string, string>>): Promise<Changeover> => {
    const params = new URLSearchParams({ from: input.from, to: input.to, ...events });
    return api.get(`/hallkeeper/changeover?${params.toString()}`, ChangeoverSchema, signal);
  };
  const events = {
    ...(typeof input.fromEvent === "string" ? { fromEvent: input.fromEvent } : {}),
    ...(typeof input.toEvent === "string" ? { toEvent: input.toEvent } : {}),
  };
  try {
    return await ask(events);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 400 || Object.keys(events).length === 0) throw error;
    return ask({});
  }
}

/**
 * Why the changeover could not be read: for now (the connection dropped, the
 * server was busy), which a second read may mend, or lastingly, which no
 * retry changes: an approved sheet that cannot be read, a layout removed,
 * two rooms, a layout this account may not open. A lasting refusal names
 * the layouts it is about, when the server says.
 */
export type ChangeoverFailure =
  | { readonly lasting: false }
  | {
    readonly lasting: true;
    readonly reason: "unreadable" | "removed" | "rooms" | "no-access" | "refused";
    readonly configIds: readonly string[];
  };

const RefusalDetailsSchema = z.object({ configIds: z.array(z.string()) });

/** For now: no answer, a busy or failing server, a session being renewed. */
const FOR_NOW = new Set([0, 401, 408, 429]);

export function changeoverFailure(error: unknown): ChangeoverFailure {
  if (!(error instanceof ApiError) || FOR_NOW.has(error.status)) return { lasting: false };
  const details = RefusalDetailsSchema.safeParse(error.details);
  const configIds = details.success ? details.data.configIds : [];
  if (error.status === 503 && error.code === "APPROVED_SNAPSHOT_UNAVAILABLE") return { lasting: true, reason: "unreadable", configIds };
  if (error.status >= 500) return { lasting: false };
  // The route names its layouts on each 404 and 403 of its own. One naming
  // none is not about these layouts: an API that does not serve the route yet
  // (the web served first, or the API rolled back alone), or the sign-in gate.
  if ((error.status === 404 || error.status === 403) && configIds.length === 0) return { lasting: false };
  if (error.status === 404) return { lasting: true, reason: "removed", configIds };
  if (error.status === 409 && error.code === "NOT_ONE_ROOM") return { lasting: true, reason: "rooms", configIds };
  if (error.status === 403) return { lasting: true, reason: "no-access", configIds };
  return { lasting: true, reason: "refused", configIds };
}
