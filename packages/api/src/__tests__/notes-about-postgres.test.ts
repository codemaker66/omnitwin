import { randomUUID } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  NOTE_ABOUT_LIMIT, NOTE_LINK_KINDS, NoteAboutSchema, NoteSchema, NotesPageSchema, type Note, type NoteAbout, type NoteLinkKind, type NoteSubject,
} from "@omnitwin/types";
import { clientRoutes } from "../routes/clients.js";
import { noteRoutes } from "../routes/notes.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { peopleRoutes } from "../routes/people.js";
import {
  openPeopleFixture, PLATFORM_TARGET, type AddPersonInput, type PeopleFixture, type PeopleFixtureUser,
} from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// What a note is about, and a note taken back (T-1103), through the routes on
// the migrated disposable platform database.
//
//   - the one person the words name is found, with the enquiry or the deal
//     they have open; of two people with one name neither is taken, and each
//     says what tells them apart;
//   - somebody at another venue, somebody merged away and somebody erased is
//     nobody here, and no answer hints otherwise;
//   - each role is offered exactly what it may write on;
//   - whatever is found can be written on as it was answered, unless it is
//     somebody else's by then;
//   - a new caller is not taken for the client whose number they ring from,
//     nor for whoever has an event that is called what anybody's is;
//   - what is kept on an organisation is read with its people;
//   - whoever wrote a note takes it back within ten minutes, and nobody reads
//     it after; nobody else can.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

/** The venue's clock for the lookups: a Monday in March. */
const CLOCK = new Date("2027-03-01T10:00:00.000Z");
const NOBODY: NoteAbout = { found: [], clear: false, named: false, more: false, newEnquiry: false };
const COMMERCIAL: readonly NoteLinkKind[] = ["contact", "organisation", "enquiry", "deal"];
const FLOOR: readonly NoteLinkKind[] = ["event", "booking"];

describe.skipIf(PLATFORM_TARGET === undefined)("what a note is about, on migrated PostgreSQL", { timeout: 30_000 }, () => {
  let f: PeopleFixture;
  const rooms = new Map<string, string>();

  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      await server.register(noteRoutes, { db, now: () => CLOCK, prefix: "/venues" });
      await server.register(peopleRoutes, { db, prefix: "/people" });
      await server.register(opportunityRoutes, { db, prefix: "/opportunities" });
      await server.register(clientRoutes, { db, prefix: "/clients" });
    });
    for (const venueId of [f.venueId, f.otherVenueId]) {
      rooms.set(venueId, await insert(
        `INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline)
         VALUES ($1, 'Grand Hall', 'grand-hall', 10, 10, 3, '[]') RETURNING id`, [venueId],
      ));
    }
  }, 120_000);

  afterAll(async () => {
    if (f === undefined) return;
    // The bookings this suite makes; the fixture removes the rest.
    for (const table of ["activities", "bookings"]) {
      await f.pool.query(`DELETE FROM ${table} WHERE venue_id = ANY($1::uuid[])`, [[f.venueId, f.otherVenueId]]);
    }
    await f.close();
  });

  async function insert(text: string, values: readonly unknown[]): Promise<string> {
    const { rows } = await f.pool.query<{ id: string }>(text, [...values]);
    const id = rows[0]?.id;
    if (id === undefined) throw new Error(`Nothing was made by ${text}`);
    return id;
  }

  const person = (name: string, more: Omit<AddPersonInput, "name"> = {}): Promise<string> => f.addPerson({ name, ...more });

  interface Asked { readonly occasion?: string | null; readonly day?: string | null; readonly state?: string; readonly venueId?: string }
  function enquiry(name: string, contactId: string | null, { occasion = "wedding", day = "2027-06-12", state = "submitted", venueId = f.venueId }: Asked = {}): Promise<string> {
    return insert(
      `INSERT INTO enquiries (venue_id, space_id, name, email, state, contact_id, event_type, preferred_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [venueId, rooms.get(venueId), name, `${randomUUID()}@about.invalid`, state, contactId, occasion, day],
    );
  }
  function deal(title: string, contactId: string | null, { day = "2027-06-12", occasion = "dinner", stage = "new", from = null }: { day?: string | null; occasion?: string; stage?: string; from?: string | null } = {}): Promise<string> {
    return insert(
      `INSERT INTO opportunities (venue_id, title, stage, primary_contact_id, source_enquiry_id, event_type, preferred_date) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [f.venueId, title, stage, contactId, from, occasion, day],
    );
  }
  function event(name: string, startsAt: string, client: string | null = null): Promise<string> {
    return insert(`INSERT INTO events (venue_id, name, event_type, starts_at, client_name) VALUES ($1, $2, 'dinner', $3, $4) RETURNING id`, [f.venueId, name, startsAt, client]);
  }
  /** A date asked about, which has no event of its own; or, with one, a booking of that event. */
  function booking(title: string, startsAt: string, eventId: string | null = null): Promise<string> {
    return insert(
      `INSERT INTO bookings (venue_id, space_id, kind, title, starts_at, ends_at, event_id) VALUES ($1, $2, 'prospect', $3, $4::timestamptz, $4::timestamptz + interval '4 hours', $5) RETURNING id`,
      [f.venueId, rooms.get(f.venueId), title, startsAt, eventId],
    );
  }

  function ask(who: PeopleFixtureUser, payload: object, venueId = f.venueId): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "POST", url: `/venues/${venueId}/notes/about`, payload, headers: f.bearer(who) });
  }
  /** A lookup that must be answered. */
  async function about(who: PeopleFixtureUser, payload: object): Promise<NoteAbout> {
    const res = await ask(who, payload);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    return NoteAboutSchema.parse(res.json<{ data: unknown }>().data);
  }
  const idsOf = (answer: NoteAbout): string[] => answer.found.map((one) => one.id);

  function write(who: PeopleFixtureUser, links: NoteSubject["links"], more: { words?: string; call?: "in" | "out"; key?: string } = {}): Promise<LightMyRequestResponse> {
    return f.server.inject({
      method: "POST", url: `/venues/${f.venueId}/notes`,
      payload: { kind: more.call === undefined ? "note" : "call", ...(more.call === undefined ? {} : { direction: more.call }), words: more.words ?? "Wants 120 chairs", links },
      headers: { ...f.bearer(who), ...(more.key === undefined ? {} : { "idempotency-key": more.key }) },
    });
  }
  async function keep(who: PeopleFixtureUser, links: NoteSubject["links"], more: { words?: string; call?: "in" | "out"; key?: string } = {}): Promise<Note> {
    const res = await write(who, links, more);
    expect(res.statusCode, res.body).toBe(201);
    return NoteSchema.parse(res.json<{ data: unknown }>().data);
  }
  async function notesOn(who: PeopleFixtureUser, kind: NoteLinkKind, id: string): Promise<Note[]> {
    const res = await f.server.inject({ method: "GET", url: `/venues/${f.venueId}/notes?${kind}=${id}`, headers: f.bearer(who) });
    expect(res.statusCode, res.body).toBe(200);
    return NotesPageSchema.parse(res.json<{ data: unknown }>().data).notes;
  }
  function takeBack(who: PeopleFixtureUser, noteId: string, venueId = f.venueId): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "DELETE", url: `/venues/${venueId}/notes/${noteId}`, headers: f.bearer(who) });
  }
  async function lastContact(personId: string): Promise<string | null> {
    const { rows } = await f.pool.query<{ at: Date | null }>("SELECT last_contact_at AS at FROM contacts WHERE id = $1", [personId]);
    return rows[0]?.at?.toISOString() ?? null;
  }
  async function notesAt(venueId: string): Promise<number> {
    const { rows } = await f.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM activities WHERE venue_id = $1", [venueId]);
    return rows[0]?.n ?? 0;
  }

  // -------------------------------------------------------------------------
  // Named in the words
  // -------------------------------------------------------------------------

  it("finds the one person the words name, with the enquiry they have open, and a note is kept on both", async () => {
    const society = await f.addOrganisation({ name: "Kelvin Rowing Society", kind: "organisation" });
    const elaine = await person("Elaine Murray", { organisations: [society] });
    const asked = await enquiry("Elaine Murray", elaine);
    await person("Elaine Murchison");
    const answer = await about("sales", { words: "Elaine Murray rang, wants 120 chairs not 100, ring back Friday" });
    expect(answer).toEqual({
      found: [{
        kind: "contact", id: elaine, name: "Elaine Murray", detail: "Kelvin Rowing Society", occasion: "wedding", day: "2027-06-12", others: 0,
        links: { contact: elaine, enquiry: asked }, inTouch: { id: elaine, name: "Elaine Murray" },
      }],
      clear: true, named: true, more: false, newEnquiry: false,
    });
    const kept = await keep("sales", answer.found[0]?.links ?? {}, { call: "in" });
    expect(kept.links.map((link) => link.kind)).toEqual(["contact", "enquiry"]);
    expect(await lastContact(elaine)).toBe(kept.at);
    expect((await notesOn("staff", "enquiry", asked)).map((note) => note.id)).toEqual([kept.id]);
  });

  it("tells the deal's own page whose a note is and which way a call went, and nobody once their account has gone", async () => {
    const led = await deal("Ardgowan lunch", await person("Senga Ardgowan"));
    await keep("sales", { deal: led }, { words: "Rang about the lectern", call: "in" });
    await keep("staff", { deal: led }, { words: "Prefers the Saloon" });
    const read = async (): Promise<unknown> => {
      const res = await f.server.inject({ method: "GET", url: `/opportunities/${led}`, headers: f.bearer("sales") });
      expect(res.statusCode, res.body).toBe(200);
      return res.json<{ data: { activities: unknown } }>().data.activities;
    };
    expect(await read()).toMatchObject([
      { type: "call", direction: "in", body: "Rang about the lectern", createdByName: "People Book sales" },
      { type: "note", direction: null, body: "Prefers the Saloon", createdByName: "People Book staff" },
    ]);
    await f.pool.query("UPDATE activities SET created_by = NULL WHERE opportunity_id = $1", [led]);
    expect(await read()).toMatchObject([{ createdByName: null }, { createdByName: null }]);
  });

  it("takes neither of two people with one name, and says what tells them apart", async () => {
    const bank = await f.addOrganisation({ name: "Clyde Savings Bank", kind: "organisation" });
    const bride = await person("Fiona Baird", { emails: ["fiona.bride@about.invalid"] });
    await enquiry("Fiona Baird", bride, { day: "2027-06-19" });
    const banker = await person("Fiona Baird", { organisations: [bank], phones: ["0141 552 2418"] });
    const third = await person("Fiona Baird", { phones: ["07700 900718"] });

    const tie = await about("staff", { words: "Fiona Baird rang about the parking" });
    expect(tie.clear).toBe(false);
    expect(tie.newEnquiry).toBe(false);
    expect(new Set(idsOf(tie))).toEqual(new Set([bride, banker, third]));
    const told = Object.fromEntries(tie.found.map((one) => [one.id, [one.detail, one.occasion, one.day]]));
    expect(told).toEqual({
      [bride]: [null, "wedding", "2027-06-19"],
      [banker]: ["Clyde Savings Bank", null, null],
      // Nothing else is known of her: how she is reached.
      [third]: ["07700 900718", null, null],
    });

    // What else the words say of one of them does tell them apart, and the others stay in the list.
    for (const [words, id] of [
      ["Fiona Baird from Clyde Savings Bank rang", banker],
      ["Fiona Baird rang about the wedding on 19 June 2027", bride],
      ["Fiona Baird rang, 07700 900718, about parking", third],
    ] as const) {
      const one = await about("staff", { words });
      expect([one.clear, one.found[0]?.id], words).toEqual([true, id]);
      expect(one.found, words).toHaveLength(3);
    }
  });

  it("says how each is reached where two of one name would read alike, or where nothing else is known", async () => {
    // One rang with a number alone, two have a wedding with no day yet, and one is told by her day.
    const bare = await person("Morag Lindsay", { phones: ["07700 900341"] });
    await enquiry("Morag Lindsay", bare, { occasion: null, day: null });
    const first = await person("Morag Lindsay", { emails: ["morag.first@about.invalid"] });
    await enquiry("Morag Lindsay", first, { day: null });
    const second = await person("Morag Lindsay", { emails: ["morag.second@about.invalid"], phones: ["07700 900342"] });
    await enquiry("Morag Lindsay", second, { day: null });
    const dated = await person("Morag Lindsay", { emails: ["morag.dated@about.invalid"] });
    await enquiry("Morag Lindsay", dated, { day: "2027-06-26" });
    for (const asked of [{ words: "Morag Lindsay rang about the parking" }, { search: "Morag Lindsay" }]) {
      const answer = await about("staff", asked);
      expect(answer.clear).toBe(false);
      expect(Object.fromEntries(answer.found.map((one) => [one.id, [one.detail, one.occasion, one.day]])), JSON.stringify(asked)).toEqual({
        [bare]: ["07700 900341", null, null],
        [first]: ["morag.first@about.invalid", "wedding", null],
        [second]: ["morag.second@about.invalid, 07700 900342", "wedding", null],
        [dated]: [null, "wedding", "2027-06-26"],
      });
    }

    // So are two enquiries that nobody's record has yet.
    await enquiry("Senga Orr", null, { day: null });
    await enquiry("Senga Orr", null, { day: null });
    const loose = await about("staff", { words: "Senga Orr rang" });
    expect(loose).toMatchObject({ clear: false, found: [{ kind: "enquiry", occasion: "wedding" }, { kind: "enquiry", occasion: "wedding" }] });
    for (const one of loose.found) expect(one.detail).toMatch(/@about\.invalid$/u);
    expect(new Set(loose.found.map((one) => one.detail)).size).toBe(2);
  });

  it("says how the client of each is reached where two deals would read alike, and that one is over", async () => {
    // Made from an enquiry, a deal is named by its occasion and client: two clients of one name, each with a wedding and no day yet.
    const title = "Wedding — Iona Wotherspoon";
    const wedding = { occasion: "wedding", day: null };
    const [one, other] = [
      await person("Iona Wotherspoon", { emails: ["iona.one@about.invalid"] }),
      await person("Iona Wotherspoon", { emails: ["iona.other@about.invalid"], phones: ["07700 900351"] }),
    ];
    const [open, lost] = [await deal(title, one, wedding), await deal(title, one, { ...wedding, stage: "lost" })];
    const others = await deal(title, other, wedding);
    const [dated, past] = [await deal(title, one, { occasion: "wedding" }), await deal(title, one, { occasion: "wedding", day: "2026-06-13", stage: "archived" })];
    const answer = await about("sales", { search: "Iona Wotherspoon" });
    expect(Object.fromEntries(answer.found.filter((found) => found.kind === "deal").map((found) => [found.id, [found.detail, found.day, found.closed ?? "open"]]))).toEqual({
      [open]: ["Iona Wotherspoon, iona.one@about.invalid", null, "open"],
      [lost]: ["Iona Wotherspoon, iona.one@about.invalid", null, "lost"],
      [others]: ["Iona Wotherspoon, iona.other@about.invalid, 07700 900351", null, "open"],
      // Told by their day already.
      [dated]: ["Iona Wotherspoon", "2027-06-12", "open"],
      [past]: ["Iona Wotherspoon", "2026-06-13", "archived"],
    });
    // Opened on its own page, one that is over says so too.
    expect((await about("sales", { on: { kind: "deal", id: lost } })).found).toMatchObject([{ id: lost, detail: "Iona Wotherspoon", closed: "lost" }]);
  });

  it("takes neither of two people who are both named, whatever else is said of one of them", async () => {
    const ross = await person("Ross Tennant");
    await enquiry("Ross Tennant", ross, { day: "2027-05-08", occasion: "dinner" });
    const aunt = await person("Isla Tennant");
    const both = await about("staff", { words: "Isla Tennant rang about Ross Tennant’s dinner on 8 May 2027" });
    expect(both.clear).toBe(false);
    expect(new Set(idsOf(both))).toEqual(new Set([ross, aunt]));
  });

  it("answers another venue's person as nobody, in the words, in a search and by their id", async () => {
    const theirs = await person("Una Galbraith", { venueId: f.otherVenueId, phones: ["07700 900555"] });
    const words = "Una Galbraith rang, 07700 900555, dinner on 14 May 2027 for 60";
    const unknown = await about("staff", { words });
    expect(unknown).toEqual({ ...NOBODY, newEnquiry: true });
    // Word for word what a name nobody has is answered with.
    expect(await about("staff", { words: words.replace("Una Galbraith", "Ena Gilchrist").replace("555", "556") })).toEqual(unknown);
    expect(await about("staff", { search: "Una Galbraith" })).toEqual(NOBODY);
    const byId = await ask("platformAdmin", { on: { kind: "contact", id: theirs } });
    const absent = await ask("platformAdmin", { on: { kind: "contact", id: randomUUID() } });
    expect(byId.statusCode).toBe(404);
    expect(byId.json()).toEqual(absent.json());
    // At their venue's own address our staff are refused, there or not, and in the same words as for a venue there is none of.
    const there = await ask("staff", { words }, f.otherVenueId);
    expect(there.statusCode).toBe(403);
    expect((await ask("staff", { words }, randomUUID())).json()).toEqual(there.json());
    // One of the same name of our own is clear: nothing says there is another somewhere else.
    const ours = await person("Una Galbraith");
    expect(await about("staff", { words: "Una Galbraith rang" })).toMatchObject({ clear: true, more: false, found: [{ id: ours }] });
  });

  it("finds whoever stayed when two were merged, and nobody who was erased", async () => {
    const closing = await person("Dougal Rennie", { phones: ["07700 900311"] });
    const survivor = await person("Dougal Rennie");
    const merged = await f.server.inject({ method: "POST", url: `/people/${closing}/merge`, headers: f.bearer("staff"), payload: { survivorId: survivor } });
    expect(merged.statusCode, merged.body).toBe(201);
    expect(await about("staff", { words: "Dougal Rennie rang" })).toMatchObject({ clear: true, found: [{ id: survivor }] });
    expect(idsOf(await about("staff", { search: "Dougal Rennie" }))).toEqual([survivor]);
    const old = await ask("staff", { on: { kind: "contact", id: closing } });
    expect(old.statusCode).toBe(409);
    expect(old.json()).toMatchObject({ code: "MERGED", mergedIntoId: survivor });

    const leaving = await person("Hector Balfour", { phones: ["07700 900312"] });
    const key = randomUUID();
    const alone = randomUUID();
    const guild = await f.addOrganisation({ name: "Balfron Weavers", kind: "organisation" });
    await keep("staff", { contact: leaving, organisation: guild }, { words: "Hector Balfour rang about the lift", key });
    await keep("staff", { contact: leaving }, { words: "Hector Balfour rang about the stair", key: alone });
    const erased = await f.server.inject({ method: "POST", url: `/people/${leaving}/erase`, headers: f.bearer("admin") });
    expect(erased.statusCode, erased.body).toBe(200);
    expect((await about("staff", { words: "Hector Balfour rang, 07700 900312" })).found).toEqual([]);
    expect(await about("staff", { search: "Hector Balfour" })).toEqual(NOBODY);
    expect((await ask("staff", { on: { kind: "contact", id: leaving } })).statusCode).toBe(404);
    // The presses that kept the notes, sent again after their answers were lost: they write nothing, and neither is told that it is kept as it was.
    const before = await notesAt(f.venueId);
    const again = await write("staff", { contact: leaving, organisation: guild }, { words: "Hector Balfour rang about the lift", key });
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect((await write("staff", { contact: leaving }, { words: "Hector Balfour rang about the stair", key: alone })).statusCode).toBe(404);
    expect(await notesAt(f.venueId)).toBe(before);
  });

  it("keeps a note on the person alone when they have several things open, unless the words give the day of one", async () => {
    const morag = await person("Morag Sinclair");
    const first = await enquiry("Morag Sinclair", morag, { day: "2027-05-01", occasion: "dinner" });
    const led = await deal("Sinclair ceilidh", morag, { day: "2027-09-04", occasion: "private", from: await enquiry("Morag Sinclair", morag, { day: "2027-09-04" }) });
    // None of these is open: over, closed, not sent, lost, deleted.
    await enquiry("Morag Sinclair", morag, { day: "2027-02-27" });
    await enquiry("Morag Sinclair", morag, { state: "archived" });
    await enquiry("Morag Sinclair", morag, { state: "draft" });
    await deal("Sinclair lunch", morag, { stage: "lost" });
    await f.pool.query("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [await deal("Sinclair tea", morag)]);

    const several = await about("staff", { words: "Morag Sinclair rang" });
    // The nearest is shown, to tell her by, and the note is on neither.
    expect(several).toMatchObject({ clear: true, found: [{ id: morag, occasion: "dinner", day: "2027-05-01", others: 1, links: { contact: morag } }] });
    expect(Object.keys(several.found[0]?.links ?? {})).toEqual(["contact"]);
    expect((await about("staff", { words: "Morag Sinclair rang about 4 September 2027" })).found[0]).toMatchObject({ day: "2027-09-04", others: 0, links: { contact: morag, deal: led } });
    expect((await about("staff", { words: "Morag Sinclair rang about the Sinclair Ceilidh" })).found[0]).toMatchObject({ others: 0, links: { contact: morag, deal: led } });
    expect((await about("staff", { on: { kind: "contact", id: morag } })).found[0]).toMatchObject({ others: 1, links: { contact: morag } });
    // With the one left, it is that one.
    await f.pool.query("UPDATE opportunities SET stage = 'lost' WHERE id = $1", [led]);
    expect((await about("staff", { words: "Morag Sinclair rang" })).found[0]).toMatchObject({ others: 0, links: { contact: morag, enquiry: first } });
  });

  it("shows whoever has a part of the name and takes nobody, and offers a new enquiry when the words hold one", async () => {
    const known = await person("Gregor Lauder");
    expect(await about("sales", { words: "Mr Lauder rang back" })).toMatchObject({ clear: false, newEnquiry: false, found: [{ id: known }] });
    // Somebody else of that name, with a day and a number: whoever the venue has is still shown.
    expect(await about("sales", { words: "Kirsty Lauder, 07700 900619, dinner for 80 on 14 May 2027" })).toMatchObject({ clear: false, newEnquiry: true, found: [{ id: known }] });
    for (const words of ["Somebody rang about 14 May 2027", "A party of 45 guests, will ring back", "Rang from 07700 900620"]) {
      expect(await about("sales", { words }), words).toEqual({ ...NOBODY, newEnquiry: true });
    }
    expect(await about("sales", { words: "The lift is making a noise" })).toEqual(NOBODY);
    // Logging a call is the venue's own commercial team's: nobody else is offered it.
    for (const who of ["hallkeeper", "platformAdmin"] as const) expect(await about(who, { words: "Rang from 07700 900620" }), who).toEqual(NOBODY);
  });

  it("finds an organisation, a deal and an enquiry nobody's record has yet, and counts a person and their organisation as one", async () => {
    const guild = await f.addOrganisation({ name: "The Cartsdyke Guild Ltd", kind: "organisation" });
    expect(await about("sales", { words: "The Cartsdyke Guild rang about their crest" })).toMatchObject({ clear: true, found: [{ kind: "organisation", id: guild, inTouch: null, links: { organisation: guild } }] });
    const member = await person("Ailsa Craigie", { organisations: [guild] });
    const other = await person("Ailsa Craigie");
    expect(await about("sales", { words: "Ailsa Craigie of the Cartsdyke Guild rang" })).toMatchObject({ clear: true, found: [{ id: member }, { id: other }] });
    const lunch = await deal("Cartsdyke Trustees Lunch", member, { day: "2027-04-02" });
    expect(await about("sales", { words: "the Cartsdyke Trustees Lunch is now 30" })).toMatchObject({
      clear: true, found: [{ kind: "deal", id: lunch, detail: "Ailsa Craigie", day: "2027-04-02", links: { deal: lunch }, inTouch: { id: member, name: "Ailsa Craigie" } }],
    });
    const loose = await enquiry("Bethan Rhys", null, { day: "2027-07-03" });
    expect(await about("sales", { words: "Bethan Rhys rang" })).toMatchObject({ clear: true, found: [{ kind: "enquiry", id: loose, day: "2027-07-03", inTouch: null, links: { enquiry: loose } }] });
  });

  it("does not take a new caller for the client whose number they ring from, and still offers the new enquiry", async () => {
    const banker = await person("Gordon Bankes", { phones: ["0141 552 2419"], organisations: [await f.addOrganisation({ name: "Gorbals Building Society", kind: "organisation" })] });
    expect(await about("staff", { words: "Linda Orde rang from 0141 552 2419, wants a dinner for 80 on 14 May 2027" })).toMatchObject({ clear: false, newEnquiry: true, found: [{ id: banker }] });
    // Where they are from is named with them, though it stands in front and they are named after it.
    expect(await about("staff", { words: "Gorbals Building Society rang, it is Gordon Bankes's dinner on the Friday" })).toMatchObject({ clear: true, found: [{ id: banker }] });
    // Nobody else is named: it is whoever holds the number.
    expect(await about("staff", { words: "Rang from 0141 552 2419, no hurry" })).toMatchObject({ clear: true, found: [{ id: banker }] });

    // Who knows the client but is on no record, with a number of their own or none: asked, and nobody is written to.
    const groom = await person("Lorne Abercrombie", { phones: ["0141 552 2420"] });
    for (const words of [
      "Linda Orde rang, recommended by Lorne Abercrombie, wants a wedding for 100 on 3 June 2028",
      "Linda rang, recommended by Lorne Abercrombie, wants a wedding for 100, 07700 900431",
      "Linda rang, recommended by Lorne Abercrombie, wants a wedding for 100, linda.orde@example.test",
    ]) expect(await about("staff", { words }), words).toMatchObject({ clear: false, newEnquiry: true, found: [{ id: groom }] });
    expect(await about("staff", { words: "Lorne Abercrombie rang, his new number is 07700 900431, 100 guests now" })).toMatchObject({ clear: true, newEnquiry: false, found: [{ id: groom }] });

    // The client by her first name, with somebody else's number beside it: both are shown, and neither is taken.
    const bride = await person("Rhona Skene");
    const planner = await person("Kirsty Arbuckle", { phones: ["07700 900777"] });
    const both = await about("staff", { words: "Rhona rang in tears about money, ring her planner on 07700 900777" });
    expect(both).toMatchObject({ clear: false, named: true });
    expect(new Set(idsOf(both))).toEqual(new Set([bride, planner]));
  });

  it("does not take an event by what anybody's is called, and takes it by its own name", async () => {
    const [supper, party, birthday] = [
      await deal("Rotary Burns Supper", await person("Neil Rotherham"), { day: "2028-01-25" }),
      await deal("Ardmore Insurance Christmas Party", await person("Colin Ardmore"), { day: "2027-12-10" }),
      await deal("Birthday Party", await person("Jill Trabboch"), { day: "2027-05-01" }),
    ];
    for (const words of [
      "Jane Dow rang, 07700 900999, wants a Burns Supper for 80 on 29 January 2028",
      "Jane Dow rang, 07700 900999, wants a Christmas Party for 80 on 17 December 2027",
      "jane dow rang, 07700 900999, wants a birthday party for 40 on 8 may",
    ]) expect(await about("staff", { words }), words).toMatchObject({ clear: false, named: false, newEnquiry: true });
    for (const [words, id] of [
      ["The Rotary Burns Supper is 90 now", supper], ["Ardmore Insurance Christmas Party: no band after all", party],
    ] as const) expect(await about("staff", { words }), words).toMatchObject({ clear: true, found: [{ kind: "deal", id }] });
    // One that is called nothing else is found by whose it is, or by a search.
    expect(idsOf(await about("staff", { search: "Birthday Party" }))).toContain(birthday);
  });

  it("asks which where a person and an organisation could both be meant", async () => {
    const [firm, george] = [await f.addOrganisation({ name: "Laidlaw Ltd", kind: "organisation" }), await person("George Laidlaw")];
    const either = await about("staff", { words: "Mr Laidlaw rang, he is not well and may have to cancel" });
    expect(either.clear).toBe(false);
    expect(new Set(idsOf(either))).toEqual(new Set([firm, george]));
    const [caterer, morna] = [await f.addOrganisation({ name: "Sarti Catering", kind: "organisation" }), await person("Morna Skirving")];
    const told = await about("staff", { words: "Morna rang, her mother is allergic to nuts, Sarti Catering must be told" });
    expect(told.clear).toBe(false);
    expect(new Set(idsOf(told))).toEqual(new Set([caterer, morna]));
  });

  it.each([
    ["Elspeth and Tom Hendry", "Elspeth Hendry", "Elspeth Hendry rang about the wedding, wants 120 chairs not 100"],
    ["Moira Lennox Jnr", "Moira Lennox", "Moira Lennox rang about the wedding, her mother is not to know the price"],
    ["Shona Gow (bride)", "Shona Gow", "Shona Gow rang about the wedding"],
  ])("shows both “%s” and “%s”, and takes neither", async (one, other, words) => {
    const ids = [await person(one), await person(other)];
    await enquiry(one, ids[0] ?? null);
    const answer = await about("staff", { words });
    expect(answer.clear).toBe(false);
    expect(new Set(idsOf(answer))).toEqual(new Set(ids));
  });

  it("takes a name typed without its capitals where it says who rang, and not where it goes on, or names nobody", async () => {
    const isla = await person("Isla Ure");
    for (const name of ["Paul Tait", "Will Park", "Will Cook", "Mark Hall"]) await person(name);
    for (const words of ["isla ure rang", "ISLA URE RANG", "rang isla ure back about the band"]) expect(await about("staff", { words }), words).toMatchObject({ clear: true, found: [{ id: isla }] });
    for (const words of [
      "isla ure jones rang, wants to cancel", "ISLA URE JONES RANG, WANTS TO CANCEL", "john paul tait rang about the band",
      "guests will park at the back", "the caterer will cook on site for 80", "Mark hall as booked for Friday",
    ]) expect((await about("staff", { words })).clear, words).toBe(false);
  });

  // -------------------------------------------------------------------------
  // What was kept, and where it is read
  // -------------------------------------------------------------------------

  it("reads a note on an organisation with each of its people, on their file too, and with nobody else's", async () => {
    const society = await f.addOrganisation({ name: "Garnethill Rowing Society", kind: "organisation" });
    const member = await person("Ishbel Rankine", { organisations: [society] });
    const leads = await person("Tavish Rankine");
    await f.pool.query("UPDATE client_accounts SET primary_contact_id = $1 WHERE id = $2", [leads, society]);
    const stranger = await person("Nobody of Theirs");
    const { found } = await about("sales", { words: "Garnethill Rowing Society rang, they need the lift for two wheelchairs" });
    expect(found).toMatchObject([{ kind: "organisation", id: society }]);
    const kept = await keep("sales", found[0]?.links ?? {}, { words: "They need the lift for two wheelchairs", call: "in" });
    for (const [who, reads] of [[member, true], [leads, true], [stranger, false]] as const) {
      const notes = await notesOn("staff", "contact", who);
      expect(notes.map((note) => note.id)).toEqual(reads ? [kept.id] : []);
      if (reads) expect(notes[0]?.links).toMatchObject([{ kind: "organisation", name: "Garnethill Rowing Society" }]);
      const file = await f.server.inject({ method: "GET", url: `/clients/file/contact/${who}`, headers: f.bearer("staff") });
      expect(file.statusCode, file.body).toBe(200);
      expect(file.body.includes("two wheelchairs")).toBe(reads);
      // Opened from the file, it leads to the record that it is read on.
      if (reads) expect(file.body).toContain(`/people/${who}`);
    }
    // It is on the organisation: nobody was rung, so nobody's last contact moves.
    expect(await lastContact(member)).toBeNull();
    // Somebody who has left it reads no more of it.
    await f.pool.query("DELETE FROM account_memberships WHERE contact_id = $1", [member]);
    expect(await notesOn("staff", "contact", member)).toEqual([]);
  });

  it("keeps nothing on somebody else's record where a deal or an enquiry was given away since it was shown", async () => {
    const senga = await person("Senga Dalrymple");
    const craig = await person("Craig Nimmo");
    const led = await deal("Dalrymple dinner", senga, { day: "2027-09-04" });
    const words = "Senga Dalrymple rang, she has lost her job and cannot pay the balance";
    const shown = await about("staff", { words });
    expect(shown).toMatchObject({ clear: true, found: [{ id: senga, links: { contact: senga, deal: led } }] });
    const given = await f.server.inject({ method: "PATCH", url: `/opportunities/${led}`, headers: f.bearer("staff"), payload: { primaryContactId: craig } });
    expect(given.statusCode, given.body).toBe(200);
    const before = await notesAt(f.venueId);
    const refused = await write("staff", shown.found[0]?.links ?? {}, { words, call: "in" });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({ code: "NOT_THEIRS_NOW" });
    expect(await notesAt(f.venueId)).toBe(before);
    expect(await lastContact(senga)).toBeNull();
    // Looked up again, it is on her alone; and what is on the deal is said of whoever has it now.
    const again = await about("staff", { words });
    expect(Object.keys(again.found[0]?.links ?? {})).toEqual(["contact"]);
    await keep("staff", again.found[0]?.links ?? {}, { words, call: "in" });
    expect(await notesOn("staff", "contact", craig)).toEqual([]);
    await keep("staff", { contact: craig, deal: led }, { words: "Wants the small room" });

    // An enquiry the same.
    const asked = await enquiry("Senga Dalrymple", senga, { day: "2027-10-02" });
    await f.pool.query("UPDATE enquiries SET contact_id = $1 WHERE id = $2", [craig, asked]);
    expect((await write("staff", { contact: senga, enquiry: asked })).json()).toMatchObject({ code: "NOT_THEIRS_NOW" });
  });

  it("rewords every note of the venue that holds the full name of somebody erased, whatever it is on", async () => {
    const leaving = await person("Kenna Strachur");
    const [friend, club, supper] = [
      await person("Lachlan Bain"), await f.addOrganisation({ name: "Cowal Curling Club", kind: "organisation" }), await event("Cowal Supper", "2027-06-12T17:00:00Z"),
    ];
    const elsewhere = await person("Lachlan Bain", { venueId: f.otherVenueId });
    const theirs = await insert("INSERT INTO activities (venue_id, contact_id, type, body) VALUES ($1, $2, 'note', 'Kenna Strachur waits outside') RETURNING id", [f.otherVenueId, elsewhere]);
    const kept = [
      await keep("staff", { contact: friend }, { words: "Lachlan says Kenna Strachur is ill" }),
      await keep("staff", { organisation: club }, { words: "Club rang: Kenna Strachur has left" }),
      await keep("hallkeeper", { event: supper }, { words: "Kenna Strachur needs the ramp, Kenna only" }),
      await keep("staff", { contact: friend }, { words: "Strachur is a village" }),
    ];
    const erased = await f.server.inject({ method: "POST", url: `/people/${leaving}/erase`, headers: f.bearer("admin") });
    expect(erased.statusCode, erased.body).toBe(200);
    const { rows } = await f.pool.query<{ id: string; body: string }>("SELECT id, body FROM activities WHERE id = ANY($1::uuid[])", [[...kept.map((note) => note.id), theirs]]);
    const words = new Map(rows.map((row) => [row.id, row.body]));
    expect(kept.map((note) => words.get(note.id))).toEqual([
      "Lachlan says Erased is ill", "Club rang: Erased has left", "Erased needs the ramp, Kenna only", "Strachur is a village",
    ]);
    // Another venue's words are its own.
    expect(words.get(theirs)).toBe("Kenna Strachur waits outside");
  });

  // -------------------------------------------------------------------------
  // Each role, and each kind
  // -------------------------------------------------------------------------

  it("offers each role exactly what it may write on, and what is offered can be written on", async () => {
    const society = await f.addOrganisation({ name: "Ochil Choral Union", kind: "organisation" });
    const singer = await person("Ochil Hamilton");
    const things: Readonly<Record<NoteLinkKind, string>> = {
      contact: singer, organisation: society, enquiry: await enquiry("Ochil Drysdale", null), deal: await deal("Ochil Gala Supper", singer),
      event: await event("Ochil Gala Night", "2027-06-12T17:00:00Z", "Ochil Choral Union"), booking: await booking("Ochil Viewing Day", "2027-05-03T10:00:00Z"),
    };
    const may: Readonly<Record<string, readonly NoteLinkKind[]>> = {
      admin: NOTE_LINK_KINDS, manager: NOTE_LINK_KINDS, staff: NOTE_LINK_KINDS, platformAdmin: NOTE_LINK_KINDS, sales: COMMERCIAL, hallkeeper: FLOOR,
      planner: [], caterer: [], otherStaff: [],
    };
    for (const [role, kinds] of Object.entries(may)) {
      const who = role as PeopleFixtureUser;
      if (kinds.length === 0) {
        for (const payload of [{ words: "Ochil Hamilton rang" }, { search: "Ochil" }, { on: { kind: "event", id: things.event } }]) {
          const res = await ask(who, payload);
          expect(res.statusCode, `${role}: ${res.body}`).toBe(403);
          expect(res.body).not.toContain("Ochil");
        }
        continue;
      }
      const found = await about(who, { search: "Ochil" });
      expect([...new Set(found.found.map((one) => one.kind))].sort(), role).toEqual([...kinds].sort());
      for (const kind of NOTE_LINK_KINDS) {
        const open = await ask(who, { on: { kind, id: things[kind] } });
        expect(open.statusCode, `${role} on the ${kind}: ${open.body}`).toBe(kinds.includes(kind) ? 200 : 403);
        if (!kinds.includes(kind)) expect(open.body).not.toContain("Ochil");
      }
      for (const one of found.found) expect((await write(who, one.links)).statusCode, `${role} writing on the ${one.kind}`).toBe(201);
    }
    // In the words too: Sales is not told that there is an event of that name, and the hall's keeper is told of nothing else.
    expect(await about("sales", { words: "Ochil Gala Night needs a lectern" })).toMatchObject({ clear: false, found: expect.not.arrayContaining([expect.objectContaining({ kind: "event" })]) });
    expect(await about("hallkeeper", { words: "Ochil Gala Night needs a lectern" })).toMatchObject({ clear: true, found: [{ kind: "event", id: things.event, day: "2027-06-12", links: { event: things.event } }] });
    expect(await about("hallkeeper", { words: "Ochil Hamilton rang about the Ochil Gala Supper" })).toMatchObject({ clear: false });
    // Whoever may write on both is given the event that is named, not the deal whose name begins as it does.
    expect(await about("staff", { words: "Ochil Gala Night needs a lectern" })).toMatchObject({ clear: true, found: [{ kind: "event", id: things.event }] });
  });

  it("finds an event by its client or its title, tells two by their day, and passes over one long gone", async () => {
    const spring = await event("Lomond Quaich Dinner", "2027-04-10T18:00:00Z", "Struan Lomond");
    const autumn = await event("Lomond Quaich Dinner", "2027-10-09T17:00:00Z");
    await event("Lomond Quaich Dinner", "2026-10-10T17:00:00Z");
    const tie = await about("hallkeeper", { words: "Lomond Quaich Dinner: two more tables" });
    expect(tie.clear).toBe(false);
    expect(new Set(idsOf(tie))).toEqual(new Set([spring, autumn]));
    expect(await about("hallkeeper", { words: "Lomond Quaich Dinner on 9 October 2027: two more tables" })).toMatchObject({ clear: true, found: [{ id: autumn }, { id: spring }] });
    expect(await about("hallkeeper", { words: "Struan Lomond rang the front desk" })).toMatchObject({ clear: true, found: [{ id: spring, detail: "Struan Lomond", inTouch: null }] });
    // A room's name is no event's: "in the Grand Hall" says where, not what.
    await event("Grand Hall reception", "2027-04-11T18:00:00Z");
    expect(await about("hallkeeper", { words: "A lamp is out in the Grand Hall" })).toEqual(NOBODY);
  });

  it("keeps a booking's note on its event as well, so that whoever opens either reads it", async () => {
    const supper = await event("Breck Supper", "2027-05-20T18:00:00Z");
    const room = await booking("Breck Supper", "2027-05-20T18:00:00Z", supper);
    const { found } = await about("hallkeeper", { on: { kind: "booking", id: room } });
    expect(found).toMatchObject([{ kind: "booking", id: room, detail: "Grand Hall", day: "2027-05-20", links: { booking: room, event: supper }, inTouch: null }]);
    const kept = await keep("hallkeeper", found[0]?.links ?? {});
    for (const [kind, id] of [["booking", room], ["event", supper]] as const) expect((await notesOn("staff", kind, id)).map((note) => note.id), kind).toEqual([kept.id]);
    // What is written on the event alone is read on its rooms' bookings, and what is on one booking alone stays with it.
    const onEvent = await keep("staff", { event: supper }, { words: "The piper comes at seven" });
    const other = await booking("Breck Supper", "2027-05-20T18:00:00Z", supper);
    const onOther = await keep("staff", { booking: other }, { words: "Saloon doors stay shut" });
    expect((await notesOn("hallkeeper", "booking", room)).map((note) => note.id)).toEqual([onEvent.id, kept.id]);
    expect((await notesOn("hallkeeper", "booking", other)).map((note) => note.id)).toEqual([onOther.id, onEvent.id, kept.id]);
    // A search names the event and not its rooms' bookings beside it.
    expect(idsOf(await about("hallkeeper", { search: "Breck" }))).toEqual([supper]);
  });

  it("lists no more than its limit and says that there are more", async () => {
    for (let n = 0; n < NOTE_ABOUT_LIMIT + 2; n += 1) await person(`Pat Quigley ${String.fromCodePoint(65 + n)}`);
    const supper = await deal("Quigley supper", null);
    for (const payload of [{ search: "Quigley" }, { words: "Quigley rang" }]) {
      const answer = await about("sales", payload);
      expect(answer.found).toHaveLength(NOTE_ABOUT_LIMIT);
      expect(answer).toMatchObject({ clear: false, named: false, more: true });
    }
    // Twelve people of one name still leave room for the deal.
    expect(idsOf(await about("sales", { search: "Quigley" }))).toContain(supper);
  });

  it("writes nothing and moves nothing by looking", async () => {
    const ida = await person("Ida Munro");
    const before = [await notesAt(f.venueId), await lastContact(ida)];
    await about("staff", { words: "Ida Munro rang about 12 June 2027" });
    await about("staff", { on: { kind: "contact", id: ida } });
    expect([await notesAt(f.venueId), await lastContact(ida)]).toEqual(before);
  });

  // -------------------------------------------------------------------------
  // Taken back
  // -------------------------------------------------------------------------

  it("lets whoever wrote a note take it back, and nobody reads it after", async () => {
    const wrong = await person("Neil Ogilvie");
    const asked = await enquiry("Neil Ogilvie", wrong);
    const stays = await keep("admin", { contact: wrong }, { words: "Prefers the side door" });
    const kept = await keep("staff", { contact: wrong, enquiry: asked }, { words: "Meant for the other Neil", call: "in" });
    // Nobody else's to take, whoever they are; and they are told what a note there is none of is told.
    const none = await takeBack("staff", randomUUID());
    expect([none.statusCode, none.json()]).toEqual([404, { error: "Note not found", code: "NO_SUCH_NOTE" }]);
    for (const who of ["admin", "sales", "platformAdmin", "hallkeeper", "planner"] as const) {
      const refused = await takeBack(who, kept.id);
      expect([refused.statusCode, refused.json()], who).toEqual([404, none.json()]);
    }
    expect((await takeBack("staff", kept.id, f.otherVenueId)).statusCode).toBe(404);
    // Its writer is told until when, on every page that shows it; a colleague is told nothing of it.
    const until = new Date(Date.parse(kept.at) + 10 * 60_000).toISOString();
    expect(kept.takeBackUntil).toBe(until);
    expect((await notesOn("staff", "contact", wrong)).map((note) => note.takeBackUntil)).toEqual([until, null]);
    expect((await notesOn("sales", "contact", wrong)).map((note) => note.takeBackUntil)).toEqual([null, null]);
    expect(await notesOn("admin", "contact", wrong)).toHaveLength(2);

    const moved = await lastContact(wrong);
    const taken = await takeBack("staff", kept.id);
    expect(taken.statusCode, taken.body).toBe(200);
    expect(taken.json()).toEqual({ data: { id: kept.id } });
    for (const [kind, id] of [["contact", wrong], ["enquiry", asked]] as const) {
      expect((await notesOn("admin", kind, id)).map((note) => note.id), kind).toEqual(kind === "contact" ? [stays.id] : []);
    }
    const { rows } = await f.pool.query("SELECT 1 FROM activities WHERE id = $1 OR body LIKE 'Meant for the other Neil%'", [kept.id]);
    expect(rows).toEqual([]);
    // The time they were last in touch stays: what stood before it is on no record.
    expect(await lastContact(wrong)).toBe(moved);
    // Pressed again, after an answer that was lost: it is not there.
    expect((await takeBack("staff", kept.id)).statusCode).toBe(404);
  });

  it("keeps a note for good once ten minutes have gone", async () => {
    const who = await person("Rhona Pirie");
    const kept = await keep("staff", { contact: who });
    await f.pool.query("UPDATE activities SET created_at = now() - interval '9 minutes 50 seconds' WHERE id = $1", [kept.id]);
    const recent = await keep("staff", { contact: who }, { words: "Kept a moment ago" });
    await f.pool.query("UPDATE activities SET created_at = now() - interval '10 minutes 1 second' WHERE id = $1", [recent.id]);
    const late = await takeBack("staff", recent.id);
    expect(late.statusCode, late.body).toBe(409);
    expect(late.json()).toMatchObject({ code: "TOO_LATE" });
    expect((await notesOn("staff", "contact", who)).find((note) => note.id === recent.id)).toMatchObject({ takeBackUntil: null });
    expect((await takeBack("staff", kept.id)).statusCode).toBe(200);
  });

  it("tells a writer whose role has changed that the note stands, and tells nobody else", async () => {
    const who = await person("Dod Bain");
    const kept = await keep("staff", { contact: who }, { words: "Written before the change" });
    const changed = (role: string): { authorization: string } => ({
      authorization: `Bearer ${JSON.stringify({ ...JSON.parse(f.bearer("staff").authorization.slice("Bearer ".length)) as Record<string, unknown>, role })}`,
    });
    const ask = (headers: { authorization: string }): Promise<LightMyRequestResponse> => f.server.inject({ method: "DELETE", url: `/venues/${f.venueId}/notes/${kept.id}`, headers });
    const refused = await ask(changed("hallkeeper"));
    expect([refused.statusCode, refused.json()]).toEqual([403, { error: "Your account can no longer write on what this note is on, so it stays there", code: "NOT_YOURS_NOW" }]);
    expect((await notesOn("admin", "contact", who)).map((note) => note.id)).toEqual([kept.id]);
    // A hallkeeper who did not write it learns nothing of it.
    expect((await ask(f.bearer("hallkeeper"))).json()).toMatchObject({ code: "NO_SUCH_NOTE" });
    // With the role back, it is theirs to take.
    expect((await ask(changed("staff"))).statusCode).toBe(200);
  });

  it("undoes a merge though a note that went with it has been taken back since", async () => {
    const closing = await person("Shona Imrie");
    const survivor = await person("Shona Imrie");
    const kept = await keep("staff", { contact: closing }, { words: "On the first Shona" });
    const merged = await f.server.inject({ method: "POST", url: `/people/${closing}/merge`, headers: f.bearer("staff"), payload: { survivorId: survivor } });
    expect(merged.statusCode, merged.body).toBe(201);
    expect((await takeBack("staff", kept.id)).statusCode).toBe(200);
    const mergeId = merged.json<{ data: { mergeId: string } }>().data.mergeId;
    const undone = await f.server.inject({ method: "POST", url: `/people/merges/${mergeId}/undo`, headers: f.bearer("staff") });
    expect(undone.statusCode, undone.body).toBe(200);
    expect(await notesOn("staff", "contact", closing)).toEqual([]);
  });
});
