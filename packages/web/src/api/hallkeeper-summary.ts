import { HallkeeperSheetSummarySchema, type HallkeeperSheetSummary, type LinesSinceApproved } from "@omnitwin/types";
import { api } from "./client.js";

/** A setup sheet's ready-by time and rows checked, for the Day Board. The
 *  event scopes the time, as it does on the sheet itself. It asks for when
 *  setup starts too, which the server sends only when asked (#454): older web
 *  code reads this summary with a strict schema and must never meet the key. */
export async function getSheetSummary(configId: string, eventId: string | null, signal?: AbortSignal): Promise<HallkeeperSheetSummary> {
  const query = new URLSearchParams();
  if (eventId !== null) query.set("eventId", eventId);
  query.set("setupFrom", "true");
  return api.get(`/hallkeeper/${configId}/summary?${query.toString()}`, HallkeeperSheetSummarySchema, signal);
}

/** How many lines of an event's sheet read otherwise than they were approved;
 *  null from a server that does not say. For a page that shows something made
 *  from the approved plan. */
export async function getLinesSinceApproved(configId: string, eventId: string, signal?: AbortSignal): Promise<LinesSinceApproved | null> {
  const query = new URLSearchParams({ eventId, changedLines: "true" });
  const summary = await api.get(`/hallkeeper/${configId}/summary?${query.toString()}`, HallkeeperSheetSummarySchema, signal);
  return summary.changedLines ?? null;
}
