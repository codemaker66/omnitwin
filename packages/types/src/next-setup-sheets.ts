import { z } from "zod";

// ---------------------------------------------------------------------------
// The venue's next approved setup sheets, for the first screen of its team
// (T-1159): whoever is rung about Saturday's wedding has Saturday's sheet one
// press away.
//
// Asked at GET /hallkeeper/venues/:venueId/next-sheets. The heading that they
// stand under says sheets, so an event whose sheet is not approved is not
// among them, and nothing is said of it here.
// ---------------------------------------------------------------------------

/** How many days are looked ahead, the venue's working day the first of them. */
export const NEXT_SHEETS_DAYS = 7;
/** How many sheets are named; the Day Board has the rest. */
export const NEXT_SHEETS_SHOWN = 5;

/** One approved sheet and the booking that it is opened for. */
export const NextSetupSheetSchema = z.object({
  configurationId: z.uuid(),
  eventId: z.uuid(),
  /** What the booking is called, as on the Day Board. */
  title: z.string(),
  room: z.string(),
  /** The layout's name, where the booking has another approved one in its room; else null. */
  layout: z.string().nullable(),
  /** The booking's own hours. */
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
});
export type NextSetupSheet = z.infer<typeof NextSetupSheetSchema>;

export const NextSetupSheetsSchema = z.object({
  /** The venue's clock, which every time here is read on. */
  timeZone: z.string(),
  /** Soonest first, NEXT_SHEETS_SHOWN at the most. */
  sheets: z.array(NextSetupSheetSchema),
  /** How many more there are; null when there are too many bookings to count them. */
  more: z.number().int().min(0).nullable(),
});
export type NextSetupSheets = z.infer<typeof NextSetupSheetsSchema>;
