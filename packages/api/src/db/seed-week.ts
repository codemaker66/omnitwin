import { addRotaDays, rotaInstant, rotaWeekdayIndex } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Which week the demo seed writes (db/seed.ts), and its clock. Pure.
// ---------------------------------------------------------------------------

/** The Monday of the demo week when nobody names another. The live browser tests read this week by its date. */
export const DEFAULT_SEED_WEEK = "2026-09-14";

/** The Monday to seed: the default for nothing or an empty text, null for anything that is not a real Monday. */
export function seedWeekOf(raw: string | undefined): string | null {
  if (raw === undefined || raw === "") return DEFAULT_SEED_WEEK;
  // Moved by no days, a real date written YYYY-MM-DD comes back as it was;
  // one that does not exist (2027-02-30) comes back as another day.
  if (addRotaDays(raw, 0) !== raw) return null;
  return rotaWeekdayIndex(raw) === 0 ? raw : null;
}

/** The venue's own clock in that week: day 0 is the Monday, a day below 0 is before it. */
export function seedClock(monday: string): (day: number, hour: number, minute?: number) => Date {
  return (day, hour, minute = 0) =>
    new Date(rotaInstant(addRotaDays(monday, day), hour * 60 + minute, "Europe/London"));
}
