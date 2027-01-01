import { z } from "zod";
import { HallkeeperSheetV2Schema, type ChangeSheetLine, type HallkeeperSheetV2, type LookedAtLineChanges } from "@omnitwin/types";
import { api } from "./client.js";

/** A change that is on record: its number, and the sheet as it reads since. */
export interface LineChangeMade {
  readonly change: number;
  /** Null when the server could not read the sheet again, or sent one that this page cannot: the change stands all the same. */
  readonly sheet: HallkeeperSheetV2 | null;
}

const LineChangeMadeSchema = z.object({
  change: z.number().int().min(1),
  sheet: HallkeeperSheetV2Schema.nullable().catch(null),
});

/**
 * Changes one line of an approved sheet, for the event it is open for. `key`
 * is the press's own: sent twice under the same one, the change is made once.
 * `eventId` is the sheet's address, by which the server reads it again.
 */
export function changeSheetLine(configId: string, eventId: string | null, change: ChangeSheetLine, key: string): Promise<LineChangeMade> {
  const query = eventId === null ? "" : `?eventId=${encodeURIComponent(eventId)}`;
  return api.post(`/hallkeeper/${encodeURIComponent(configId)}/line-changes${query}`, change, false, LineChangeMadeSchema, { idempotencyKey: key });
}

/** Says that somebody has looked at the changes that another plan of the room has and the open one has not. */
export function lookedAtLineChanges(configId: string, looked: LookedAtLineChanges): Promise<void> {
  return api.post(`/hallkeeper/${encodeURIComponent(configId)}/line-changes/looked`, looked, false, z.undefined());
}
