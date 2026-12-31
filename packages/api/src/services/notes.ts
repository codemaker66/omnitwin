import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import {
  ACTIVITY_TYPES,
  FORMER_COLLEAGUE,
  NOTES_PAGE,
  NOTE_KINDS,
  NOTE_LINK_KINDS,
  NOTE_TAKE_BACK_MINUTES,
  noteCursor,
  readNoteCursor,
  type ActivityType,
  type Note,
  type NoteDirection,
  type NoteAbout,
  type NoteLinkKind,
  type NoteLinksInput,
  type NotesPage,
  type NotesQuery,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { activities, bookings, clientAccounts, contacts, enquiries, events, opportunities, users } from "../db/schema.js";
import { exactTime, timeOf } from "../utils/exact-time.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { recordsOfPerson } from "./client-file.js";
import { NOTE_ON, notesOnAny, type NoteThings } from "./note-links.js";
import { holdPerson, liveContact, readPersonState, type PeopleConn, type PeopleTx } from "./people-records.js";
import type { RequestActor } from "./requests.js";

// ---------------------------------------------------------------------------
// Calls and notes (T-1023): the one writer and the one reader of what the
// venue's people write down, on whatever it belongs to.
//
// Writing one sends nothing, tells nobody and changes nothing else, except
// that a call brings the person's last contact forward: the one named, or,
// on an enquiry or a deal that names nobody else, the person it is with. A
// note is something the team knows, not a time somebody was in touch, so it
// moves nothing. The last contact only ever goes forward.
//
// One transaction. Its locks, in the house's order: the people first, lower
// id first (FOR KEY SHARE, as the note's own key takes them; FOR NO KEY
// UPDATE for a call, which is about to change the row, so two calls at once
// queue rather than each waiting for the other to let go), then the booking,
// the enquiry, the deal, the event and the organisation, FOR KEY SHARE. A
// merge or an erasure of the person therefore goes wholly before or wholly
// after: before, the note is refused with where they went or as nobody;
// after, the merge moves it and the erasure finds it.
//
// Another venue's record answers as no record, to the reader and the writer
// both: never a hint that it exists somewhere else.
// ---------------------------------------------------------------------------

export interface NoteRefusal {
  readonly ok: false;
  readonly status: 403 | 404 | 409;
  readonly body: { readonly error: string; readonly code: string; readonly mergedIntoId?: string };
}

export function refuse(status: NoteRefusal["status"], code: string, error: string): NoteRefusal {
  return { ok: false, status, body: { error, code } };
}

/** As routes/people.ts answers a write to somebody merged away. */
export function mergedAway(mergedIntoId: string): NoteRefusal {
  return { ok: false, status: 409, body: { error: "This person has been merged into another record", code: "MERGED", mergedIntoId } };
}

export const notFound = (kind: NoteLinkKind): NoteRefusal => refuse(404, "NOT_FOUND", `${NOTE_ON[kind].called} not found`);

/** The commercial team's things, or the floor's: who a refusal says may. */
export const notAllowed = (kind: NoteLinkKind): NoteRefusal => refuse(403, "FORBIDDEN", kind === "event" || kind === "booking"
  ? "Only the venue's own team can use the notes on an event or a booking"
  : "Only the venue's commercial team can use these notes");

/** A note to keep. The deals' own route may write the older kinds. */
export interface NoteToKeep {
  readonly kind: ActivityType;
  readonly direction: NoteDirection | null;
  readonly words: string;
  readonly links: NoteLinksInput;
}

export type NoteRow = typeof activities.$inferSelect;
export interface KeptNote {
  readonly ok: true;
  /** True when an earlier press with this key had already kept it. */
  readonly replay: boolean;
  readonly row: NoteRow;
}

/** The order the things a note is on are held in, after the people. */
const HOLD_ORDER = ["booking", "enquiry", "deal", "event", "organisation"] as const satisfies readonly NoteLinkKind[];

/** Whether the thing is there, at this venue; held until the write is done. */
async function holdThing(tx: PeopleTx, venueId: string, kind: typeof HOLD_ORDER[number], id: string): Promise<boolean> {
  const { table, id: key, venueId: at, live } = NOTE_ON[kind];
  return (await tx.select({ id: key }).from(table).where(and(eq(key, id), eq(at, venueId), live())).limit(1).for("key share")).length === 1;
}

/** Who a call on an enquiry or a deal is with, when it names nobody: the
 *  person the enquiry is linked to, and the one the deal is with. */
async function whoItIsWith(tx: PeopleTx, venueId: string, links: NoteLinksInput): Promise<string[]> {
  const found = [
    ...(links.enquiry === undefined ? [] : await tx.select({ id: enquiries.contactId }).from(enquiries)
      .where(and(eq(enquiries.id, links.enquiry), eq(enquiries.venueId, venueId))).limit(1)),
    ...(links.deal === undefined ? [] : await tx.select({ id: opportunities.primaryContactId }).from(opportunities)
      .where(and(eq(opportunities.id, links.deal), eq(opportunities.venueId, venueId))).limit(1)),
  ];
  return [...new Set(found.flatMap((row) => row.id ?? []))].sort();
}

/** A deal or an enquiry named with a person is on the note as theirs. One
 *  that was given to somebody else since it was shown would put what was
 *  said about the first on the record of the second. */
async function isSomebodyElses(tx: PeopleTx, venueId: string, links: NoteLinksInput): Promise<boolean> {
  return links.contact !== undefined && (await whoItIsWith(tx, venueId, links)).some((id) => id !== links.contact);
}

/** The note an earlier press with this key kept, or null when none did. */
async function keptBefore(tx: PeopleTx, actor: RequestActor, venueId: string, note: NoteToKeep, key: string): Promise<KeptNote | NoteRefusal | null> {
  const { links } = note;
  // With the person this press names, in one read, so that a merge or its
  // undo between two could not part them.
  const [found] = await tx.select({ row: activities, person: { id: contacts.id, mergedIntoId: contacts.mergedIntoId } }).from(activities)
    .leftJoin(contacts, links.contact === undefined ? sql`false` : and(eq(contacts.id, links.contact), eq(contacts.venueId, activities.venueId)))
    .where(and(eq(activities.venueId, venueId), eq(activities.idempotencyKey, key))).limit(1);
  if (found === undefined) return null;
  const { row, person } = found;
  // A key names one press. Sent with other words, about somebody else or by
  // somebody else, it is a mistake, and answering it with the first note
  // would lose the second. Somebody merged since is no one else: the note
  // went with them, and they are one step from the record that stays, however
  // many merges followed (services/people-merge.ts).
  const samePerson = row.contactId === null ? links.contact === undefined
    : person !== null && (person.id === row.contactId || person.mergedIntoId === row.contactId);
  const same = samePerson && row.createdBy === actor.id && row.type === note.kind && row.direction === note.direction
    && row.body === note.words && row.clientAccountId === (links.organisation ?? null)
    && row.enquiryId === (links.enquiry ?? null) && row.opportunityId === (links.deal ?? null)
    && row.eventId === (links.event ?? null) && row.bookingId === (links.booking ?? null);
  return same ? { ok: true, replay: true, row } : refuse(409, "IDEMPOTENCY_KEY_REUSED", "That key was already used for another note.");
}

/** The refusal when the note names a thing this actor may not write on.
 *  Judged on every link before anything is read: a role that may write on
 *  one of them is told nothing about the other. */
function refusedFor(actor: RequestActor, venueId: string, links: NoteLinksInput): NoteRefusal | null {
  const kind = NOTE_LINK_KINDS.find((named) => links[named] !== undefined && !NOTE_ON[named].allows(actor, venueId));
  return kind === undefined ? null : notAllowed(kind);
}

async function keep(
  tx: PeopleTx, actor: RequestActor, venueId: string, note: NoteToKeep, key: string | null,
): Promise<KeptNote | NoteRefusal> {
  const { links } = note;
  if (key !== null) {
    const before = await keptBefore(tx, actor, venueId, note, key);
    if (before !== null) return before;
  }

  const call = note.kind === "call";
  if (links.contact !== undefined) {
    const held = await holdPerson(tx, venueId, links.contact, call ? "no key update" : "key share");
    if (held.state === "merged") return mergedAway(held.mergedIntoId);
    if (held.state === "missing") return notFound("contact");
  }
  const inTouch = !call ? [] : links.contact !== undefined ? [links.contact] : await whoItIsWith(tx, venueId, links);
  if (links.contact === undefined) {
    for (const personId of inTouch) await holdPerson(tx, venueId, personId, "no key update");
  }
  for (const kind of HOLD_ORDER) {
    const id = links[kind];
    if (id !== undefined && !(await holdThing(tx, venueId, kind, id))) return notFound(kind);
  }
  if (await isSomebodyElses(tx, venueId, links)) {
    return refuse(409, "NOT_THEIRS_NOW", "The deal or the enquiry is somebody else's now. Look the person up again.");
  }

  const insert = tx.insert(activities).values({
    venueId,
    contactId: links.contact ?? null,
    clientAccountId: links.organisation ?? null,
    enquiryId: links.enquiry ?? null,
    opportunityId: links.deal ?? null,
    eventId: links.event ?? null,
    bookingId: links.booking ?? null,
    type: note.kind,
    direction: note.direction,
    body: note.words,
    createdBy: actor.id,
    idempotencyKey: key,
  });
  // The index decides, not the look above: of two presses at once, one writes.
  const [row] = key === null ? await insert.returning()
    : await insert.onConflictDoNothing({ target: [activities.venueId, activities.idempotencyKey] }).returning();
  if (row === undefined) {
    const first = key === null ? null : await keptBefore(tx, actor, venueId, note, key);
    if (first === null) throw new Error("A note was neither written nor found");
    return first;
  }
  // Forward only: GREATEST passes over an empty one, and the row is held,
  // so of two calls at once the later one stands. Somebody merged away
  // since the look is no longer the record to bring forward.
  if (inTouch.length > 0) {
    await tx.update(contacts).set({ lastContactAt: sql`GREATEST(${contacts.lastContactAt}, now())` })
      .where(and(inArray(contacts.id, inTouch), eq(contacts.venueId, venueId), liveContact()));
  }
  return { ok: true, replay: false, row };
}

/**
 * Keeps a note, or a call, on everything it names. With a key, a press sent
 * again answers with the row the first one wrote, and two sent at once write
 * one.
 */
export async function keepNote(
  db: Database, actor: RequestActor, venueId: string, note: NoteToKeep, key: string | null = null,
): Promise<KeptNote | NoteRefusal> {
  return refusedFor(actor, venueId, note.links) ?? db.transaction((tx) => keep(tx, actor, venueId, note, key));
}

export interface ShownNote {
  readonly ok: true;
  readonly replay: boolean;
  readonly note: Note;
}

/** The same, answered as its writer reads it back. Read before the note is
 *  committed, so one that was kept is never answered as one that was not. */
export async function keepNoteToShow(
  db: Database, actor: RequestActor, venueId: string, note: NoteToKeep, key: string | null,
): Promise<ShownNote | NoteRefusal> {
  return refusedFor(actor, venueId, note.links) ?? db.transaction(async (tx): Promise<ShownNote | NoteRefusal> => {
    const kept = await keep(tx, actor, venueId, note, key);
    if (!kept.ok) return kept;
    const [shown] = await notesWhere(tx, actor, venueId, eq(activities.id, kept.row.id), 1);
    if (shown === undefined) throw new Error("A note that was kept could not be read");
    return { ok: true, replay: kept.replay, note: shown.note };
  });
}

// ---------------------------------------------------------------------------
// Taking one back
// ---------------------------------------------------------------------------

export interface TakenBack {
  readonly ok: true;
  readonly id: string;
}

/** A code of its own: an API without this route answers NOT_FOUND too, and the page may say that a note has gone only when it has. */
const NO_NOTE = refuse(404, "NO_SUCH_NOTE", "Note not found");
/** For its writer alone, who may not write there since: the note is theirs, and it stands. */
const NOT_THEIRS_TO_TAKE_NOW = refuse(403, "NOT_YOURS_NOW", "Your account can no longer write on what this note is on, so it stays there");

/**
 * Takes a note off the record for whoever wrote it, for ten minutes from when
 * it was kept: put on the wrong person, it goes, and nobody reads it after.
 * The row is deleted; nothing of its words is kept anywhere. Somebody else's
 * note and one that is not there answer alike. Its own writer, on a thing they
 * may not write on any more, is told that it stands.
 *
 * A call that brought somebody's last contact forward leaves it there: what
 * stood before it is not on record, and a time set too early could have the
 * person's record let go too soon (services/people-retention.ts).
 */
export async function takeBackNote(db: Database, actor: RequestActor, venueId: string, noteId: string): Promise<TakenBack | NoteRefusal> {
  return db.transaction(async (tx): Promise<TakenBack | NoteRefusal> => {
    const [row] = await tx.select({
      note: activities,
      // The database's clock on both sides, as it wrote the time.
      inTime: sql<boolean>`${activities.createdAt} > now() - make_interval(mins => ${NOTE_TAKE_BACK_MINUTES}::int)`,
    }).from(activities).where(and(
      eq(activities.id, noteId), eq(activities.venueId, venueId), eq(activities.createdBy, actor.id), inArray(activities.type, [...NOTE_KINDS]),
    )).limit(1).for("update");
    if (row === undefined) return NO_NOTE;
    const on: Readonly<Record<NoteLinkKind, string | null>> = {
      contact: row.note.contactId, organisation: row.note.clientAccountId, enquiry: row.note.enquiryId,
      deal: row.note.opportunityId, event: row.note.eventId, booking: row.note.bookingId,
    };
    if (!NOTE_LINK_KINDS.some((kind) => on[kind] !== null && NOTE_ON[kind].allows(actor, venueId))) return NOT_THEIRS_TO_TAKE_NOW;
    if (!row.inTime) return refuse(409, "TOO_LATE", `A note can be taken back for ${String(NOTE_TAKE_BACK_MINUTES)} minutes after it was kept`);
    await tx.delete(activities).where(eq(activities.id, noteId));
    return { ok: true, id: noteId };
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The kind as stored (activities_type_check holds it to ACTIVITY_TYPES). */
function kindOf(type: string): ActivityType {
  return ACTIVITY_TYPES.find((known) => known === type) ?? "note";
}

const isWrittenHere = (type: string): boolean => (NOTE_KINDS as readonly string[]).includes(type);

/** When the time to take a note back is over, or null once it is. takeBackNote decides, by the database's clock. */
function stillToTakeBack(at: Date): string | null {
  const until = at.getTime() + NOTE_TAKE_BACK_MINUTES * 60_000;
  return until > Date.now() ? new Date(until).toISOString() : null;
}

/** The notes `where` finds, newest first, each once, as this reader may see
 *  them: with what they are on that is still there and theirs to open. */
async function notesWhere(db: PeopleConn, reader: RequestActor, venueId: string, where: SQL, limit: number): Promise<{ readonly note: Note; readonly place: string }[]> {
  const still = (kind: NoteLinkKind): SQL | undefined => {
    const { link, id, venueId: at, live } = NOTE_ON[kind];
    return and(eq(id, link), eq(at, activities.venueId), live());
  };
  const rows = await db.select({
    id: activities.id, type: activities.type, direction: activities.direction, words: activities.body, at: activities.createdAt,
    place: exactTime(activities.createdAt), author: userDisplayName, writerId: activities.createdBy,
    contact: { id: contacts.id, name: contacts.name },
    organisation: { id: clientAccounts.id, name: clientAccounts.name },
    enquiry: { id: enquiries.id, name: enquiries.name },
    deal: { id: opportunities.id, name: opportunities.title },
    event: { id: events.id, name: events.name },
    booking: { id: bookings.id, name: bookings.title },
  }).from(activities)
    .leftJoin(users, eq(users.id, activities.createdBy))
    .leftJoin(contacts, still("contact"))
    .leftJoin(clientAccounts, still("organisation"))
    .leftJoin(enquiries, still("enquiry"))
    .leftJoin(opportunities, still("deal"))
    .leftJoin(events, still("event"))
    .leftJoin(bookings, still("booking"))
    .where(where)
    .orderBy(desc(activities.createdAt), desc(activities.id))
    .limit(limit);
  return rows.map((row) => ({
    place: noteCursor({ at: row.place ?? "", id: row.id }),
    note: {
      id: row.id,
      kind: kindOf(row.type),
      direction: row.direction,
      words: row.words,
      author: row.author ?? FORMER_COLLEAGUE,
      at: row.at.toISOString(),
      links: NOTE_LINK_KINDS.flatMap((kind) => {
        const on = row[kind];
        return on === null || !NOTE_ON[kind].allows(reader, venueId) ? [] : [{ kind, id: on.id, name: on.name }];
      }),
      takeBackUntil: row.writerId === reader.id && isWrittenHere(row.type) ? stillToTakeBack(row.at) : null,
    },
  }));
}

/** Whether the thing is there, at this venue, for a read. */
async function isThere(db: PeopleConn, venueId: string, kind: NoteLinkKind, id: string): Promise<boolean> {
  const { table, id: key, venueId: at, live } = NOTE_ON[kind];
  return (await db.select({ id: key }).from(table).where(and(eq(key, id), eq(at, venueId), live())).limit(1)).length === 1;
}

/**
 * The notes on one thing, newest first, a page at a time. A person's are all
 * of theirs: on them, on the enquiries, deals, events and bookings that are
 * theirs, and on the organisations they belong to, as their file gathers them
 * (recordsOfPerson, client-file.ts), through the kinds this reader may read. A booking's are its event's too:
 * whoever opens a room's booking reads what was written on the event before
 * and after. One snapshot, so a person merged while they are read is answered
 * as one or the other.
 */
export async function readNotes(
  db: Database,
  reader: RequestActor,
  venueId: string,
  query: NotesQuery,
): Promise<NotesPage | NoteRefusal> {
  const { kind, id } = query.on;
  if (!NOTE_ON[kind].allows(reader, venueId)) return notAllowed(kind);
  return db.transaction(async (tx): Promise<NotesPage | NoteRefusal> => {
    let things: NoteThings = { [kind]: [id] };
    if (kind === "contact") {
      const person = await readPersonState(tx, venueId, id);
      if (person.state === "merged") return mergedAway(person.mergedIntoId);
      if (person.state === "missing") return notFound(kind);
      things = await recordsOfPerson(tx, venueId, id);
    } else if (!(await isThere(tx, venueId, kind, id))) {
      return notFound(kind);
    } else if (kind === "booking") {
      const [event] = await tx.select({ id: events.id }).from(bookings)
        .innerJoin(events, and(eq(events.id, bookings.eventId), eq(events.venueId, venueId), NOTE_ON.event.live()))
        .where(eq(bookings.id, id)).limit(1);
      if (event !== undefined) things = { booking: [id], event: [event.id] };
    }
    const reach = notesOnAny(reader, venueId, things);
    const place = query.before === null ? null : readNoteCursor(query.before);
    const where = reach === null ? undefined : and(reach, place === null ? undefined
      : sql`(${activities.createdAt}, ${activities.id}) < (${timeOf(place.at)}, ${place.id}::uuid)`);
    if (where === undefined) return { notes: [], older: null };
    const found = await notesWhere(tx, reader, venueId, where, NOTES_PAGE + 1);
    const shown = found.slice(0, NOTES_PAGE);
    return { notes: shown.map((row) => row.note), older: found.length > NOTES_PAGE ? shown.at(-1)?.place ?? null : null };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export function isNoteRefusal(value: NotesPage | NoteAbout | KeptNote | ShownNote | TakenBack | NoteRefusal): value is NoteRefusal {
  return "ok" in value && !value.ok;
}
