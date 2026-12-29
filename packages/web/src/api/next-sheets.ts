import { NextSetupSheetsSchema, type NextSetupSheets } from "@omnitwin/types";
import { api } from "./client.js";

/** The approved setup sheets of the venue's next seven days (T-NNN): the first few, soonest first. */
export function getNextSetupSheets(venueId: string, signal?: AbortSignal): Promise<NextSetupSheets> {
  return api.get(`/hallkeeper/venues/${encodeURIComponent(venueId)}/next-sheets`, NextSetupSheetsSchema, signal);
}
