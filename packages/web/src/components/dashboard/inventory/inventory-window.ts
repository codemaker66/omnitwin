import { createContext } from "react";
import { InventoryAssessmentQuerySchema, type InventoryWindow } from "@omnitwin/types";

/** Each end is the exact instant, never a clock time: a clock time needs a zone, and one
 *  hour in October happens twice. Text that names no instant is kept only until it is put right. */
export interface InventoryWindowDraft { readonly startsAt: string; readonly endsAt: string }
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

/** The venue's time zone, or null until an assessment has brought it. */
export const InventoryClockContext = createContext<string | null>(null);

export function localInventoryInstant(date: Date): string {
  return date.toISOString();
}

/** What the venue's clock shows at an instant, as a date and time field holds it: a year of
 *  four digits too, since a year that is still being typed is 0002 and then 0020. */
export function inventoryClockTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit" }).format(new Date(iso)).replace(" ", "T").replace(/^\d+/u, (year) => year.padStart(4, "0"));
}

/** Every instant at which the venue's clock shows this time, the earliest first: one as a
 *  rule, two in the hour the clocks go back over, none in the hour they skip. */
export function inventoryInstantsAt(clockTime: string, timeZone: string): readonly string[] {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(clockTime)) return [];
  const asUtc = Date.parse(`${clockTime}Z`);
  if (!Number.isFinite(asUtc)) return [];
  const instants = [asUtc - DAY_MS, asUtc + DAY_MS].flatMap((near) => {
    const offset = Date.parse(`${inventoryClockTime(new Date(near).toISOString(), timeZone)}Z`) - near;
    return Number.isFinite(offset) ? [new Date(asUtc - offset).toISOString()] : [];
  });
  return [...new Set(instants)].sort().filter((iso) => inventoryClockTime(iso, timeZone) === clockTime);
}

export function defaultInventoryWindow(now: Date = new Date()): InventoryWindowDraft {
  const startsAt = new Date((Math.floor(now.getTime() / HOUR_MS) + 1) * HOUR_MS);
  return { startsAt: localInventoryInstant(startsAt), endsAt: localInventoryInstant(new Date(startsAt.getTime() + WEEK_MS)) };
}

function instant(value: string): string | null {
  return value.endsWith("Z") && Number.isFinite(Date.parse(value)) ? value : null;
}

export function inventoryWindowInput(draft: InventoryWindowDraft):
  { readonly success: true; readonly data: InventoryWindow } | { readonly success: false; readonly message: string } {
  const startsAt = instant(draft.startsAt);
  const endsAt = instant(draft.endsAt);
  if (startsAt === null || endsAt === null) return { success: false, message: "Enter valid start and end dates and times." };
  if (Date.parse(endsAt) <= Date.parse(startsAt)) return { success: false, message: "The end must be after the start." };
  const result = InventoryAssessmentQuerySchema.safeParse({ from: startsAt, to: endsAt });
  if (!result.success) return { success: false, message: "Choose a window of at most 31 days." };
  return { success: true, data: { startsAt: result.data.from, endsAt: result.data.to } };
}

export function inventoryTime(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "short", day: "numeric", hour: "2-digit",
    minute: "2-digit", timeZoneName: "shortOffset", timeZone }).format(new Date(iso));
}

export function inventoryClockLabel(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
