import { and, eq, isNull } from "drizzle-orm";
import { venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import type { JwtUser } from "../middleware/auth.js";

type Conn = Pick<Database, "select">;

export const VENUE_NOT_FOUND = { error: "Venue not found", code: "NOT_FOUND" } as const;

/**
 * Whether there is a venue to write this person's record to. Everyone but a
 * platform administrator may write only at the venue they belong to, which is
 * there; an administrator may name any id, one that never was or was deleted
 * included, and the insert would then break its foreign key.
 */
export async function venueStands(conn: Conn, user: Pick<JwtUser, "venueId">, venueId: string): Promise<boolean> {
  if (user.venueId === venueId) return true;
  const [venue] = await conn.select({ id: venues.id }).from(venues)
    .where(and(eq(venues.id, venueId), isNull(venues.deletedAt))).limit(1);
  return venue !== undefined;
}
