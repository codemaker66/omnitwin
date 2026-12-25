import { and, eq, isNull, or } from "drizzle-orm";
import { users, venues } from "../db/schema.js";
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

export const ASSIGNEE_ELSEWHERE = { error: "Choose someone who works at this venue.", code: "ASSIGNEE_VENUE_MISMATCH" } as const;

/**
 * Whether something at a venue may be given to this person: someone of the
 * venue, or whoever takes it on themselves (a platform administrator belongs
 * to no venue). Anyone else is another venue's, or is not there at all, and
 * the write would then break its foreign key.
 */
export async function mayBeGiven(conn: Conn, personId: string, at: { readonly venueId: string; readonly by: string | null }): Promise<boolean> {
  const [person] = await conn.select({ id: users.id }).from(users)
    .where(and(eq(users.id, personId), or(
      eq(users.venueId, at.venueId),
      at.by === null ? undefined : eq(users.id, at.by),
    ))).limit(1);
  return person !== undefined;
}
