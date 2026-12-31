import { and, asc, eq, isNull } from "drizzle-orm";
import { spaces } from "../db/schema.js";
import type { Database } from "../db/client.js";

/** The venue's first room in use (lowest sortOrder, then the oldest): where
 *  an enquiry that names no room is filed, whoever wrote it down. */
export async function flagshipRoom(db: Pick<Database, "select">, venueId: string): Promise<{ id: string; name: string } | undefined> {
  const [flagship] = await db.select({ id: spaces.id, name: spaces.name })
    .from(spaces)
    .where(and(eq(spaces.venueId, venueId), isNull(spaces.deletedAt)))
    .orderBy(asc(spaces.sortOrder), asc(spaces.createdAt))
    .limit(1);
  return flagship;
}
