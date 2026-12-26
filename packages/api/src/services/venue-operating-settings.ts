import { and, eq, inArray } from "drizzle-orm";
import {
  OPERATING_SETTINGS_DEFAULTS,
  type UpdateVenueOperatingSettings,
  type VenueOperatingSettings,
} from "@omnitwin/types";
import { users, venueSettings } from "../db/schema.js";
import type { Database } from "../db/client.js";

// ---------------------------------------------------------------------------
// The venue's operating settings (goal 19 S7): one row per venue, read by the
// escalation sweep, the office's presence line and the wall. A venue with no
// row runs by the house's settings, and reading them writes nothing; the first
// write creates the row with Blake's defaults and the change on top. Two people
// changing two settings at once both get theirs; on one setting the later wins.
// ---------------------------------------------------------------------------

/** What a venue that has set nothing of its own runs by: the defaults, but for
 *  its day. That turns at midnight, not at the default 04:00, as the printed
 *  day, the building's lists, the night close and the Day Board have always
 *  read a venue without a row: having reminders moves nobody's day. */
export const HOUSE_OPERATING_SETTINGS: VenueOperatingSettings = { ...OPERATING_SETTINGS_DEFAULTS, dayBoundaryHour: 0 };

/** Postgres gives a `time` back as "HH:MM:SS"; the settings speak "HH:MM". */
function clockFace(time: string): string {
  return time.slice(0, 5);
}

function serialize(row: typeof venueSettings.$inferSelect): VenueOperatingSettings {
  return {
    escalationNowSeconds: row.escalationNowSeconds,
    escalationSoonSeconds: row.escalationSoonSeconds,
    escalationRoutineSeconds: row.escalationRoutineSeconds,
    quietHoursStart: clockFace(row.quietHoursStart),
    quietHoursEnd: clockFace(row.quietHoursEnd),
    dutyAdminUserId: row.dutyAdminUserId,
    dayBoundaryHour: row.dayBoundaryHour,
    handoverReliefSeconds: row.handoverReliefSeconds,
    wallShowsGuestDetails: row.wallShowsGuestDetails,
  };
}

/** What the venue runs by: its own row, or the house's settings where it has none. */
export async function readOperatingSettings(db: Pick<Database, "select">, venueId: string): Promise<VenueOperatingSettings> {
  const [row] = await db.select().from(venueSettings).where(eq(venueSettings.venueId, venueId)).limit(1);
  return row === undefined ? { ...HOUSE_OPERATING_SETTINGS } : serialize(row);
}

export type WriteOperatingSettingsResult =
  | { readonly ok: true; readonly settings: VenueOperatingSettings }
  | { readonly ok: false; readonly code: "DUTY_ADMIN_NOT_IN_VENUE" };

/** The roles a duty admin may hold: the venue's administrators, or a manager
 *  where the people matrix lets one stand in. */
const DUTY_ADMIN_ROLES = ["admin", "manager"] as const;

export async function writeOperatingSettings(
  db: Database,
  venueId: string,
  patch: UpdateVenueOperatingSettings,
): Promise<WriteOperatingSettingsResult> {
  if (patch.dutyAdminUserId !== undefined && patch.dutyAdminUserId !== null) {
    const [person] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(
        eq(users.id, patch.dutyAdminUserId),
        eq(users.venueId, venueId),
        inArray(users.role, [...DUTY_ADMIN_ROLES]),
      ))
      .limit(1);
    if (person === undefined) return { ok: false, code: "DUTY_ADMIN_NOT_IN_VENUE" };
  }

  // A change writes the settings it names and no other. Written back whole
  // from a read made a moment before, the row also carried that read's copy of
  // every other setting, and a colleague's change in between was undone
  // without a word. The database joins the two: the row the statement finds
  // keeps what this change does not name.
  const now = new Date();
  const first: VenueOperatingSettings = { ...OPERATING_SETTINGS_DEFAULTS, ...patch };
  const [row] = await db
    .insert(venueSettings)
    // Slice 10's column is still NOT NULL; it mirrors the "now" window until
    // a later migration drops it.
    .values({ venueId, createdAt: now, updatedAt: now, requestEscalationSeconds: first.escalationNowSeconds, ...first })
    .onConflictDoUpdate({
      target: venueSettings.venueId,
      set: {
        ...patch,
        ...(patch.escalationNowSeconds === undefined ? {} : { requestEscalationSeconds: patch.escalationNowSeconds }),
        updatedAt: now,
      },
    })
    .returning();
  if (row === undefined) throw new Error("venue_settings upsert returned no row");
  return { ok: true, settings: serialize(row) };
}
