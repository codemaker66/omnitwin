import { randomUUID } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NOTE_LINK_KINDS, NOTES_PAGE, NoteSchema, NotesPageSchema, type Note, type NoteLinkKind, type NotesPage } from "@omnitwin/types";
import { noteRoutes } from "../routes/notes.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { peopleRoutes } from "../routes/people.js";
import { insertBoundBookings } from "../services/event-binding.js";
import {
  openPeopleFixture,
  PEOPLE_FIXTURE_USERS,
  PLATFORM_TARGET,
  type PeopleFixture,
  type PeopleFixtureUser,
} from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// A call or a note kept from anywhere (T-1023), on the migrated disposable
// platform database:
//   - it goes on a person, an organisation, an enquiry, a deal, an event or a
//     booking, or on several at once, and is read back from each;
//   - another venue's record is no record, to the writer and the reader, and
//     each role may write and read on exactly what it works;
//   - a person's notes are the notes on anything of theirs, each once, and a
//     reader is told only of what they may see;
//   - a second press keeps one note, and two at once do too;
//   - a call brings the person's last contact forward and never back; a note
//     moves nothing; neither changes, sends or announces anything else;
//   - the deal's own route keeps its notes the same way and answers as it did.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** One of everything a note can be on, all of one person's. */
type Things = Readonly<Record<NoteLinkKind, string>>;

/** Who may write and read on each: the commercial team, or the venue's floor. */
const OFFICE: readonly PeopleFixtureUser[] = ["admin", "manager", "staff", "sales", "platformAdmin"];
const FLOOR: readonly PeopleFixtureUser[] = ["admin", "manager", "staff", "hallkeeper", "platformAdmin"];
const MAY: Readonly<Record<NoteLinkKind, readonly PeopleFixtureUser[]>> = {
  contact: OFFICE, organisation: OFFICE, enquiry: OFFICE, deal: OFFICE, event: FLOOR, booking: FLOOR,
};

describe.skipIf(PLATFORM_TARGET === undefined)("calls and notes, on migrated PostgreSQL", () => {
  let f: PeopleFixture;
  const rooms = new Map<string, string>();
  let made = 0;

  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      await server.register(noteRoutes, { db, prefix: "/venues" });
      await server.register(opportunityRoutes, { db, prefix: "/opportunities" });
      await server.register(peopleRoutes, { db, prefix: "/people" });
    });
    for (const venueId of [f.venueId, f.otherVenueId]) {
      rooms.set(venueId, (await one<{ id: string }>(
        `INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline)
         VALUES ($1, 'The Saloon', 'saloon', 10, 10, 3, '[]') RETURNING id`, [venueId],
      )).id);
    }
  }, 120_000);

  afterAll(async () => {
    if (f === undefined) return;
    // The bookings and proposals this suite makes; the fixture removes the rest,
    // the events last, since an enquiry or a deal that points at one refuses its removal.
    for (const table of ["activities", "bookings", "proposals"]) {
      await f.pool.query(`DELETE FROM ${table} WHERE venue_id = ANY($1::uuid[])`, [[f.venueId, f.otherVenueId]]);
    }
    await f.close();
  });

  async function one<T extends object>(text: string, values: readonly unknown[]): Promise<T> {
    const { rows } = await f.pool.query<T>(text, [...values]);
    const row = rows[0];
    if (row === undefined) throw new Error(`No row for ${text}`);
    return row;
  }

  /** A person with an organisation, and an enquiry, a deal, an event and a
   *  booking of theirs: the deal made from the enquiry and led by them, the
   *  booking pencilled from the enquiry onto its own event. */
  async function things(venueId = f.venueId): Promise<Things> {
    made += 1;
    const organisation = await f.addOrganisation({ name: "Glasgow Medical Society", kind: "organisation", venueId });
    const contact = await f.addPerson({ name: "Aileen Murray", organisations: [organisation], venueId });
    const enquiry = (await one<{ id: string }>(
      `INSERT INTO enquiries (venue_id, space_id, name, email, state, contact_id) VALUES ($1, $2, 'Aileen Murray', $3, 'submitted', $4) RETURNING id`,
      [venueId, rooms.get(venueId), `aileen-${String(made)}-${venueId}@notes.invalid`, contact],
    )).id;
    const deal = (await one<{ id: string }>(
      `INSERT INTO opportunities (venue_id, title, stage, primary_contact_id, source_enquiry_id) VALUES ($1, 'Murray dinner', 'new', $2, $3) RETURNING id`,
      [venueId, contact, enquiry],
    )).id;
    // Each on its own day, so that no two of them ask for the room at once.
    const startsAt = new Date(Date.UTC(2028, 0, 1, 18) + made * DAY);
    const [booked] = await insertBoundBookings(f.db, [{
      venueId, spaceId: rooms.get(venueId) ?? "", kind: "ink", title: "Murray dinner", enquiryId: enquiry, startsAt, endsAt: new Date(startsAt.getTime() + 5 * HOUR),
    }]);
    if (booked?.eventId === undefined || booked.eventId === null) throw new Error("No booking was made");
    return { contact, organisation, enquiry, deal, event: booked.eventId, booking: booked.id };
  }

  function write(who: PeopleFixtureUser, body: object, options: { venueId?: string; key?: string } = {}): Promise<LightMyRequestResponse> {
    return f.server.inject({
      method: "POST", url: `/venues/${options.venueId ?? f.venueId}/notes`, payload: body,
      headers: { ...f.bearer(who), ...(options.key === undefined ? {} : { "idempotency-key": options.key }) },
    });
  }

  function read(who: PeopleFixtureUser, query: string, venueId = f.venueId): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "GET", url: `/venues/${venueId}/notes?${query}`, headers: f.bearer(who) });
  }

  /** A note that must be kept. */
  async function keep(who: PeopleFixtureUser, words: string, links: Partial<Things>, call?: "in" | "out"): Promise<Note> {
    const res = await write(who, { kind: call === undefined ? "note" : "call", ...(call === undefined ? {} : { direction: call }), words, links });
    expect(res.statusCode, res.body).toBe(201);
    return NoteSchema.parse(res.json<{ data: unknown }>().data);
  }

  /** A read that must be answered. */
  async function page(who: PeopleFixtureUser, query: string): Promise<NotesPage> {
    const res = await read(who, query);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    return NotesPageSchema.parse(res.json<{ data: unknown }>().data);
  }

  const wordsOf = (shown: NotesPage): string[] => shown.notes.map((note) => note.words);

  async function notesAt(venueId: string): Promise<number> {
    return (await one<{ n: number }>("SELECT count(*)::int AS n FROM activities WHERE venue_id = $1", [venueId])).n;
  }

  /** The person's last contact, to the microsecond, as text; null when there is none. */
  async function lastContact(personId: string): Promise<string | null> {
    return (await one<{ at: string | null }>(
      `SELECT to_char(last_contact_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at FROM contacts WHERE id = $1`, [personId],
    )).at;
  }

  it("keeps a call on a person, an organisation, an enquiry, a deal, an event or a booking, and reads it back from each", async () => {
    const t = await things();
    for (const kind of NOTE_LINK_KINDS) {
      const kept = await keep("staff", `  Rang about the ${kind}  `, { [kind]: t[kind] }, "in");
      expect(kept).toMatchObject({ kind: "call", direction: "in", words: `Rang about the ${kind}`, author: "People Book staff" });
      expect(kept.links.map((link) => [link.kind, link.id])).toEqual([[kind, t[kind]]]);
      const shown = await page("staff", `${kind}=${t[kind]}`);
      expect(shown.notes.find((note) => note.id === kept.id), kind).toEqual(kept);
      expect(shown.older).toBeNull();
    }
    const both = await keep("admin", "Both at once", t);
    expect(both).toMatchObject({ kind: "note", direction: null });
    expect(both.links).toEqual([
      { kind: "contact", id: t.contact, name: "Aileen Murray" },
      { kind: "organisation", id: t.organisation, name: "Glasgow Medical Society" },
      { kind: "enquiry", id: t.enquiry, name: "Aileen Murray" },
      { kind: "deal", id: t.deal, name: "Murray dinner" },
      { kind: "event", id: t.event, name: "Murray dinner" },
      { kind: "booking", id: t.booking, name: "Murray dinner" },
    ]);
    for (const kind of NOTE_LINK_KINDS) expect((await page("staff", `${kind}=${t[kind]}`)).notes[0]?.id, kind).toBe(both.id);
  });

  it("answers another venue's record as no record at all, for writing and for reading, whichever thing it is", async () => {
    const ours = await things();
    const theirs = await things(f.otherVenueId);
    const before = { here: await notesAt(f.venueId), there: await notesAt(f.otherVenueId) };
    for (const kind of NOTE_LINK_KINDS) {
      // The platform's own administrator may write at both venues, so nothing
      // but the venue check stands between them and the wrong record.
      for (const who of ["staff", "platformAdmin"] as const) {
        const nobody = await write(who, { kind: "note", words: "Whose?", links: { [kind]: randomUUID() } });
        expect(nobody.statusCode, kind).toBe(404);
        const refused = await write(who, { kind: "note", words: "Whose?", links: { [kind]: theirs[kind] } });
        expect(refused.statusCode, `${who} ${kind}: ${refused.body}`).toBe(404);
        // Word for word what a record that does not exist answers: no hint of it.
        expect(refused.json(), kind).toEqual(nobody.json());
        // Named beside one of our own, it still stops the whole note.
        const own = kind === "event" ? "booking" : "event";
        expect((await write(who, { kind: "note", words: "Whose?", links: { [own]: ours[own], [kind]: theirs[kind] } })).statusCode, kind).toBe(404);

        const absent = await read(who, `${kind}=${randomUUID()}`);
        const unread = await read(who, `${kind}=${theirs[kind]}`);
        expect(unread.statusCode, kind).toBe(404);
        expect(unread.json(), kind).toEqual(absent.json());
      }
      // At their venue's own address, our staff are refused before anything is looked up.
      expect((await write("staff", { kind: "note", words: "Whose?", links: { [kind]: theirs[kind] } }, { venueId: f.otherVenueId })).statusCode).toBe(403);
      expect((await read("staff", `${kind}=${theirs[kind]}`, f.otherVenueId)).statusCode).toBe(403);
    }
    expect({ here: await notesAt(f.venueId), there: await notesAt(f.otherVenueId) }).toEqual(before);
  });

  it("lets each role write and read on exactly what it works, and nobody else on anything", async () => {
    const t = await things();
    for (const kind of NOTE_LINK_KINDS) {
      for (const who of PEOPLE_FIXTURE_USERS) {
        const allowed = MAY[kind].includes(who);
        const before = await notesAt(f.venueId);
        const wrote = await write(who, { kind: "note", words: `${who} on the ${kind}`, links: { [kind]: t[kind] } });
        expect(wrote.statusCode, `${who} writing on the ${kind}: ${wrote.body}`).toBe(allowed ? 201 : 403);
        const got = await read(who, `${kind}=${t[kind]}`);
        expect(got.statusCode, `${who} reading the ${kind}: ${got.body}`).toBe(allowed ? 200 : 403);
        expect(await notesAt(f.venueId) - before, `${who} on the ${kind}`).toBe(allowed ? 1 : 0);
        if (!allowed) expect(got.body).not.toContain("on the");
      }
    }
    // On both teams' things at once, only somebody who may use both.
    for (const [who, status] of [["sales", 403], ["hallkeeper", 403], ["staff", 201]] as const) {
      expect((await write(who, { kind: "note", words: "Both", links: { deal: t.deal, event: t.event } })).statusCode, who).toBe(status);
    }
  });

  it("never lets a client in, whichever venue their account names", async () => {
    const t = await things();
    await keep("staff", "Our own words about her", t);
    for (const venueId of [null, f.venueId]) {
      const authorization = `Bearer ${JSON.stringify({
        id: f.users.planner, email: "client@notes.invalid", name: "A client", role: "client", platformRole: "none", venueId,
      })}`;
      for (const kind of NOTE_LINK_KINDS) {
        const got = await f.server.inject({ method: "GET", url: `/venues/${f.venueId}/notes?${kind}=${t[kind]}`, headers: { authorization } });
        expect(got.statusCode, kind).toBe(403);
        expect(got.body).not.toContain("Our own words");
        const wrote = await f.server.inject({
          method: "POST", url: `/venues/${f.venueId}/notes`, headers: { authorization }, payload: { kind: "note", words: "Hello", links: { [kind]: t[kind] } },
        });
        expect(wrote.statusCode, kind).toBe(403);
      }
    }
  });

  it("tells a reader only what else a note is on that they may see", async () => {
    const t = await things();
    const kept = await keep("staff", "The deal's client wants the hall at noon", { deal: t.deal, event: t.event });
    const seenBy = async (who: PeopleFixtureUser, query: string): Promise<string[]> =>
      (await page(who, query)).notes.find((note) => note.id === kept.id)?.links.map((link) => link.kind) ?? [];
    expect(await seenBy("staff", `event=${t.event}`)).toEqual(["deal", "event"]);
    // The hall's keeper reads the event's notes and is not told there is a deal.
    expect(await seenBy("hallkeeper", `event=${t.event}`)).toEqual(["event"]);
    expect((await read("hallkeeper", `event=${t.event}`)).body).not.toContain(t.deal);
    // Sales reads the deal's, and is not told of the event.
    expect(await seenBy("sales", `deal=${t.deal}`)).toEqual(["deal"]);
    expect((await read("sales", `deal=${t.deal}`)).body).not.toContain(t.event);
    // A thing deleted since is not named either, and has no notes of its own to read.
    await f.pool.query("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [t.deal]);
    expect(await seenBy("staff", `event=${t.event}`)).toEqual(["event"]);
    expect((await read("staff", `deal=${t.deal}`)).statusCode).toBe(404);
    expect((await write("staff", { kind: "note", words: "Too late", links: { deal: t.deal } })).statusCode).toBe(404);
  });

  it("gathers a person's notes from everything of theirs, each once, and nobody else's", async () => {
    const t = await things();
    const another = await things();
    for (const kind of NOTE_LINK_KINDS) await keep("staff", `on the ${kind}`, { [kind]: t[kind] });
    await keep("staff", "on all of it", t);
    for (const kind of NOTE_LINK_KINDS) await keep("staff", `another's ${kind}`, { [kind]: another[kind] });

    // A note on their organisation is read with each of its people.
    expect(wordsOf(await page("staff", `contact=${t.contact}`))).toEqual([
      "on all of it", "on the booking", "on the event", "on the deal", "on the enquiry", "on the organisation", "on the contact",
    ]);
    // Sales reads her through what sales works: not what is on the event or the booking alone.
    expect(wordsOf(await page("sales", `contact=${t.contact}`))).toEqual(["on all of it", "on the deal", "on the enquiry", "on the organisation", "on the contact"]);
    // One thing's notes are the notes on it, not on its neighbours.
    expect(wordsOf(await page("staff", `event=${t.event}`))).toEqual(["on all of it", "on the event"]);

    // A deal made from her enquiry that somebody else leads now is theirs, with its notes, as her file has it.
    const director = await f.addPerson({ name: "Dana Strachan" });
    const taken = (await one<{ id: string }>(
      "INSERT INTO opportunities (venue_id, title, stage, primary_contact_id, source_enquiry_id) VALUES ($1, 'Board dinner', 'new', $2, $3) RETURNING id",
      [f.venueId, director, t.enquiry],
    )).id;
    await keep("staff", "Dana took it over", { deal: taken });
    expect(wordsOf(await page("staff", `contact=${t.contact}`))).not.toContain("Dana took it over");
    expect(wordsOf(await page("staff", `contact=${director}`))).toEqual(["Dana took it over"]);
  });

  it("finds a person's notes on an event that only their enquiry, deal or proposal points at, until somebody else's record points at it too", async () => {
    const t = await things();
    const another = await things();
    const offer = (await one<{ id: string }>(
      "INSERT INTO proposals (venue_id, title, status, opportunity_id) VALUES ($1, 'Murray offer', 'draft', $2) RETURNING id", [f.venueId, t.deal],
    )).id;
    for (const [table, record] of [["enquiries", t.enquiry], ["opportunities", t.deal], ["proposals", offer]] as const) {
      // No booking of theirs is in it, it is not their deal's own, and no layout leads to it.
      const event = (await one<{ id: string }>("INSERT INTO events (venue_id, name) VALUES ($1, 'Murray supper') RETURNING id", [f.venueId])).id;
      await f.pool.query(`UPDATE ${table} SET event_id = $1 WHERE id = $2`, [event, record]);
      const words = `on the event of the ${table}`;
      await keep("staff", words, { event });
      expect(wordsOf(await page("staff", `contact=${t.contact}`)), table).toContain(words);
      expect(wordsOf(await page("staff", `contact=${another.contact}`)), table).not.toContain(words);
      // Whose the event is then, the erasure says: neither's alone. The note is read on the event.
      await f.pool.query("UPDATE enquiries SET event_id = $1 WHERE id = $2", [event, another.enquiry]);
      for (const person of [t.contact, another.contact]) expect(wordsOf(await page("staff", `contact=${person}`)), table).not.toContain(words);
      expect(wordsOf(await page("staff", `event=${event}`)), table).toEqual([words]);
    }
  });

  it("reads fifty at a time, newest first, and goes on from where it stopped though many were written at once", async () => {
    const t = await things();
    const total = NOTES_PAGE + 7;
    // All but one in the same microsecond, so only the id tells them apart.
    await f.pool.query(
      `INSERT INTO activities (venue_id, booking_id, type, body, created_at)
       SELECT $1, $2, 'note', 'Note ' || n, CASE WHEN n = 1 THEN '2026-12-02T09:00:00.000001Z'::timestamptz ELSE '2026-12-01T09:00:00.123456Z'::timestamptz END
       FROM generate_series(1, $3::int) AS n`,
      [f.venueId, t.booking, total],
    );
    const first = await page("hallkeeper", `booking=${t.booking}`);
    expect(first.notes).toHaveLength(NOTES_PAGE);
    expect(first.notes[0]?.words).toBe("Note 1");
    if (first.older === null) throw new Error("There were more");
    const rest = await page("hallkeeper", `booking=${t.booking}&before=${encodeURIComponent(first.older)}`);
    expect(rest.notes).toHaveLength(total - NOTES_PAGE);
    expect(rest.older).toBeNull();
    expect(new Set([...first.notes, ...rest.notes].map((note) => note.id)).size).toBe(total);
    // Exactly a page, and there is nothing older to offer.
    await f.pool.query("DELETE FROM activities WHERE booking_id = $1 AND id = ANY($2::uuid[])", [t.booking, rest.notes.map((note) => note.id)]);
    expect((await page("hallkeeper", `booking=${t.booking}`)).older).toBeNull();
    expect((await read("hallkeeper", `booking=${t.booking}&before=yesterday`)).statusCode).toBe(400);
  });

  it("says a note's writer is a former colleague once their account has gone", async () => {
    const t = await things();
    const kept = await keep("staff", "Left before Easter", { booking: t.booking });
    await f.pool.query("UPDATE activities SET created_by = NULL WHERE id = $1", [kept.id]);
    expect((await page("staff", `booking=${t.booking}`)).notes).toMatchObject([{ id: kept.id, author: "a former colleague" }]);
  });

  it("refuses somebody who has been merged away, with where they went", async () => {
    const t = await things();
    const survivor = await f.addPerson({ name: "Aileen M. Murray" });
    const merged = await f.server.inject({
      method: "POST", url: `/people/${t.contact}/merge`, headers: f.bearer("staff"), payload: { survivorId: survivor },
    });
    expect(merged.statusCode, merged.body).toBe(201);
    const before = await notesAt(f.venueId);
    const answer = { error: "This person has been merged into another record", code: "MERGED", mergedIntoId: survivor };
    for (const kind of ["note", "call"] as const) {
      const wrote = await write("staff", { kind, ...(kind === "call" ? { direction: "out" } : {}), words: "Rang back", links: { contact: t.contact } });
      expect(wrote.statusCode, wrote.body).toBe(409);
      expect(wrote.json()).toEqual(answer);
    }
    const got = await read("staff", `contact=${t.contact}`);
    expect(got.statusCode).toBe(409);
    expect(got.json()).toEqual(answer);
    expect(await notesAt(f.venueId)).toBe(before);
  });

  it("keeps one note for a press sent twice, and answers the second with the first", async () => {
    const t = await things();
    const key = randomUUID();
    const body = { kind: "call", direction: "out", words: "Rang, no answer", links: { contact: t.contact, deal: t.deal } };
    const before = await notesAt(f.venueId);
    const first = await write("staff", body, { key });
    expect(first.statusCode, first.body).toBe(201);
    expect(first.headers["idempotency-replay"]).toBe("false");
    const moved = await lastContact(t.contact);
    const second = await write("staff", body, { key });
    expect(second.statusCode, second.body).toBe(200);
    expect(second.headers["idempotency-replay"]).toBe("true");
    expect(second.json()).toEqual(first.json());
    expect(await notesAt(f.venueId) - before).toBe(1);
    // It was one call: answering it again is not being in touch again.
    expect(await lastContact(t.contact)).toBe(moved);
    // The same press, its ids written in capitals, is still that press.
    const shouted = await write("staff", { ...body, links: { contact: t.contact.toUpperCase(), deal: t.deal.toUpperCase() } }, { key });
    expect(shouted.statusCode, shouted.body).toBe(200);
    expect(shouted.json()).toEqual(first.json());

    // The key is that press's: other words, another person or thing, or somebody else sending it is refused, not answered
    // with this. The wrong Aileen put right and pressed again would otherwise be lost, though the page was told it was kept.
    const rightOne = await f.addPerson({ name: "Aileen Murray" });
    for (const [who, changed] of [
      ["staff", { ...body, words: "Rang, she answered" }],
      ["staff", { ...body, links: { contact: t.contact } }],
      ["staff", { ...body, links: { contact: rightOne, deal: t.deal } }],
      ["staff", { ...body, links: { contact: randomUUID(), deal: t.deal } }],
      ["staff", { ...body, direction: "in" }],
      ["admin", body],
    ] as const) {
      const reused = await write(who, changed, { key });
      expect(reused.statusCode, reused.body).toBe(409);
      expect(reused.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    }
    expect(await notesAt(f.venueId) - before).toBe(1);
    // Without a key, or with another, two presses are two notes.
    expect((await write("staff", body)).statusCode).toBe(201);
    expect((await write("staff", body, { key: randomUUID() })).statusCode).toBe(201);
    expect(await notesAt(f.venueId) - before).toBe(3);
    expect((await write("staff", body, { key: "press-1" })).statusCode).toBe(400);
  });

  it("answers a press sent again for somebody merged since with the note that went with them", async () => {
    const t = await things();
    const key = randomUUID();
    const body = { kind: "call", direction: "in", words: "Rang before the two were joined", links: { contact: t.contact } };
    const first = await write("staff", body, { key });
    expect(first.statusCode, first.body).toBe(201);
    const before = await notesAt(f.venueId);
    // Joined, and then the one who stayed joined in turn: the person the press names is still one step from the note's.
    let closing = t.contact;
    for (const name of ["Aileen M. Murray", "Dr Aileen Murray"]) {
      const survivor = await f.addPerson({ name });
      const merged = await f.server.inject({
        method: "POST", url: `/people/${closing}/merge`, headers: f.bearer("staff"), payload: { survivorId: survivor },
      });
      expect(merged.statusCode, merged.body).toBe(201);
      const again = await write("staff", body, { key });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.headers["idempotency-replay"]).toBe("true");
      expect(again.json()).toMatchObject({ data: { id: first.json<{ data: Note }>().data.id, links: [{ kind: "contact", id: survivor, name }] } });
      closing = survivor;
    }
    expect(await notesAt(f.venueId)).toBe(before);
  });

  it("keeps one note for two presses that arrive together", async () => {
    const t = await things();
    // One press names a person, so the two queue on her; the other names a
    // booking alone, where only the key's own index can decide.
    for (const links of [{ contact: t.contact }, { booking: t.booking }]) {
      const key = randomUUID();
      const before = await notesAt(f.venueId);
      const body = { kind: "call", direction: "in", words: "Pressed twice", links };
      const answers = await Promise.all([write("staff", body, { key }), write("staff", body, { key }), write("staff", body, { key })]);
      expect(answers.map((res) => res.statusCode).sort()).toEqual([200, 200, 201]);
      expect(new Set(answers.map((res) => res.json<{ data: Note }>().data.id)).size).toBe(1);
      expect(await notesAt(f.venueId) - before).toBe(1);
    }
  });

  it("brings the person's last contact forward for a call, on them or on their enquiry or deal, and for nothing else", async () => {
    const t = await things();
    await keep("staff", "Prefers the Saloon", t);
    await keep("hallkeeper", "She rang the front desk", { event: t.event }, "in");
    await keep("hallkeeper", "She rang the front desk", { booking: t.booking }, "in");
    await keep("staff", "Their office rang", { organisation: t.organisation }, "in");
    expect(await lastContact(t.contact)).toBeNull();

    let last = "";
    for (const links of [{ contact: t.contact }, { enquiry: t.enquiry }, { deal: t.deal }] as const) {
      const kept = await keep("staff", "Rang about numbers", links, "in");
      const at = await lastContact(t.contact);
      expect(at?.slice(0, 23), JSON.stringify(links)).toBe(kept.at.slice(0, 23));
      expect((at ?? "") > last, JSON.stringify(links)).toBe(true);
      last = at ?? "";
    }
    // A call with somebody else is on their own record: her deal would show it as hers.
    const colleague = await f.addPerson({ name: "Ross Murray" });
    const onBoth = await write("staff", { kind: "call", direction: "in", words: "Ross rang about her deal", links: { contact: colleague, deal: t.deal } });
    expect([onBoth.statusCode, onBoth.json<{ code: string }>().code]).toEqual([409, "NOT_THEIRS_NOW"]);
    expect(await lastContact(colleague)).toBeNull();
    await keep("staff", "Ross rang about her deal", { contact: colleague }, "in");
    expect(await lastContact(t.contact)).toBe(last);
    expect(await lastContact(colleague)).not.toBeNull();
  });

  it("never moves the last contact back, for one call or for two at once", async () => {
    const t = await things();
    const later = "2099-01-01T09:00:00.654321Z";
    await f.pool.query("UPDATE contacts SET last_contact_at = $2::timestamptz WHERE id = $1", [t.contact, later]);
    await keep("staff", "Kept late", { contact: t.contact }, "out");
    expect(await lastContact(t.contact)).toBe(later);

    // A later contact recorded while the call is being kept: the call waits
    // for it, and reads what it left rather than what stood before.
    await f.pool.query("UPDATE contacts SET last_contact_at = NULL WHERE id = $1", [t.contact]);
    const holder = await f.pool.connect();
    let calling: Promise<LightMyRequestResponse> | undefined;
    try {
      await holder.query("BEGIN");
      await holder.query("UPDATE contacts SET last_contact_at = $2::timestamptz WHERE id = $1", [t.contact, later]);
      calling = write("staff", { kind: "call", direction: "in", words: "Rang meanwhile", links: { contact: t.contact } });
      for (let attempt = 0; ; attempt += 1) {
        await holder.query("SELECT pg_stat_clear_snapshot()");
        const { rows } = await holder.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE application_name = current_setting('application_name') AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
        );
        if ((rows[0]?.n ?? 0) > 0) break;
        if (attempt >= 200) throw new Error("The call never waited for the person");
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await holder.query("COMMIT");
    } catch (error) {
      await holder.query("ROLLBACK");
      throw error;
    } finally {
      holder.release();
    }
    expect((await calling).statusCode).toBe(201);
    expect(await lastContact(t.contact)).toBe(later);

    // Two at once, one naming her and one her deal: both kept, and she is
    // left with the later of the two.
    await f.pool.query("UPDATE contacts SET last_contact_at = NULL WHERE id = $1", [t.contact]);
    const pressed = await Promise.all([
      write("staff", { kind: "call", direction: "in", words: "At once, on her", links: { contact: t.contact } }),
      write("admin", { kind: "call", direction: "in", words: "At once, on her deal", links: { deal: t.deal } }),
    ]);
    expect(pressed.map((res) => res.statusCode)).toEqual([201, 201]);
    const { at } = await one<{ at: string }>(
      `SELECT to_char(max(created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at FROM activities WHERE body LIKE 'At once, %' AND venue_id = $1`,
      [f.venueId],
    );
    expect(await lastContact(t.contact)).toBe(at);
  });

  it("changes nothing it is on, and tells nobody", async () => {
    const t = await things();
    const tables = { organisation: "client_accounts", enquiry: "enquiries", deal: "opportunities", event: "events", booking: "bookings" } as const;
    const standing = async (): Promise<Record<string, unknown>> => {
      const rows: Record<string, unknown> = {};
      for (const [kind, table] of Object.entries(tables)) {
        rows[kind] = await one(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE id = $1`, [t[kind as keyof typeof tables]]);
      }
      // Her own record too, but for the one time a call does bring forward.
      rows["contact"] = await one("SELECT to_jsonb(t) - 'last_contact_at' AS row FROM contacts t WHERE id = $1", [t.contact]);
      for (const table of ["event_plan_notifications", "event_plan_changes", "requests", "threads"]) {
        rows[table] = await one(`SELECT count(*)::int AS n FROM ${table} WHERE venue_id = $1`, [f.venueId]);
      }
      rows["moves"] = await one("SELECT count(*)::int AS n FROM opportunity_status_history WHERE opportunity_id = $1", [t.deal]);
      rows["states"] = await one("SELECT count(*)::int AS n FROM enquiry_status_history WHERE enquiry_id = $1", [t.enquiry]);
      return rows;
    };
    const before = await standing();
    await keep("staff", "She confirmed. Please cancel nothing.", t, "in");
    expect(await standing()).toEqual(before);
  });

  it("keeps a deal's note from the deal's own route the same way, and answers it as it always has", async () => {
    const t = await things();
    const post = (payload: object) => f.server.inject({
      method: "POST", url: `/opportunities/${t.deal}/activities`, headers: f.bearer("sales"), payload,
    });
    const wrote = await post({ type: "email", body: "Sent the menus" });
    expect(wrote.statusCode, wrote.body).toBe(201);
    const { data } = wrote.json<{ data: Record<string, unknown> }>();
    expect(Object.keys(data).sort()).toEqual(["body", "createdAt", "createdBy", "id", "opportunityId", "type"]);
    expect(data).toMatchObject({ opportunityId: t.deal, type: "email", body: "Sent the menus", createdBy: f.users.sales });
    expect(await lastContact(t.contact)).toBeNull();
    const call = await post({ type: "call", body: "Rang about the menus" });
    expect(call.statusCode, call.body).toBe(201);
    expect(await lastContact(t.contact)).not.toBeNull();

    // The deal reads them with whose they are, and they are her notes and the venue's.
    const deal = await f.server.inject({ method: "GET", url: `/opportunities/${t.deal}`, headers: f.bearer("sales") });
    expect(deal.statusCode, deal.body).toBe(200);
    const activities = deal.json<{ data: { activities: Record<string, unknown>[] } }>().data.activities;
    const written = { direction: null, createdByName: "People Book sales" };
    expect(activities).toEqual([{ ...data, ...written }, { ...call.json<{ data: Record<string, unknown> }>().data, ...written }]);
    const shown = await page("sales", `contact=${t.contact}`);
    expect(shown.notes.map((note) => [note.kind, note.direction, note.words])).toEqual([
      ["call", null, "Rang about the menus"], ["email", null, "Sent the menus"],
    ]);
    expect((await one<{ venue_id: string }>("SELECT venue_id FROM activities WHERE id = $1", [data["id"]])).venue_id).toBe(f.venueId);

    await f.pool.query("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [t.deal]);
    const gone = await post({ type: "note", body: "Too late" });
    expect(gone.statusCode).toBe(404);
    expect(gone.json()).toEqual({ error: "Opportunity not found", code: "NOT_FOUND" });
  });
});
