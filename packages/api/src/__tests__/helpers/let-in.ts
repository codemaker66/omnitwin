import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { eventParticipants, events, users } from "../../db/schema.js";

// ---------------------------------------------------------------------------
// A client's side for a fixture: somebody let in to an event who has taken it
// up, as services/event-participation.ts leaves the row. The event and the
// account stand already.
// ---------------------------------------------------------------------------

type Writer = Pick<Database, "select" | "insert" | "update">;

/** Lets this account in to the event; returns the row's id. */
export async function letInTo(db: Writer, eventId: string, userId: string): Promise<string> {
  const [event] = await db.select({ venueId: events.venueId }).from(events).where(eq(events.id, eventId));
  const [person] = await db.select({ email: users.email, role: users.role }).from(users).where(eq(users.id, userId));
  if (event === undefined || person === undefined) throw new Error("the fixture's event and account come first");
  const now = new Date();
  const [row] = await db.insert(eventParticipants).values({
    eventId, venueId: event.venueId, userId, email: person.email.trim().toLowerCase(),
    part: person.role === "planner" ? "planner" : "client", takenUpAt: now, addedAt: now, origin: "staff",
  }).returning({ id: eventParticipants.id });
  if (row === undefined) throw new Error("nobody was let in");
  return row.id;
}

/** Takes the account off the event, as the office does. */
export async function takenOff(db: Writer, eventId: string, userId: string): Promise<void> {
  const gone = await db.update(eventParticipants).set({ removedAt: new Date() })
    .where(and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.userId, userId), isNull(eventParticipants.removedAt)))
    .returning({ id: eventParticipants.id });
  if (gone.length !== 1) throw new Error("the account was not on the event");
}
