import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
  EventArchitectCandidateSchema, EventArchitectOpsReviewGateSchema, EventArchitectRequestSchema, EventArchitectRunSchema,
  EventMissionBoardSchema, EventMissionEventPayloadSchema, EventMissionReplaySchema, EventMissionTimelineSchema, PersistedEventArchitectRunSchema,
  emptyEventInstructions, type CreateEventArchitectRunInput, type EventArchitectBrief, type EventArchitectCandidate,
} from "@omnitwin/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { crmRoutes } from "../routes/crm.js";
import { eventArchitectRoutes } from "../routes/event-architect.js";
import { eventMissionEventRoutes, eventMissionRoutes } from "../routes/event-mission-control.js";
import { opsHandoffRoutes } from "../routes/ops-handoff.js";
import { peopleRoutes } from "../routes/people.js";
import { supplierCoordinationRoutes, supplierShareRoutes } from "../routes/supplier-coordination.js";
import { ENQUIRY_FIELDS, eraseLockedPerson, findEnquiryRecords, findPersonRecords, keptRecord, removeEnquiryRecords, type ErasureOutcome } from "../services/people-erasure.js";
import { eraseFromCopies } from "../services/people-erasure-copies.js";
import { lockPerson, type PeopleTx } from "../services/people-records.js";
import { approveSnapshot, createSnapshot } from "../services/sheet-snapshot.js";
import { platformTarget, venue as venueIn, type SpineVenue } from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// An erasure and four places that hold a person's words (T-1112): a supplier's
// brief, with the access note a compile puts in it, the pass made from the
// brief, the timeline of an event's mission, and a comparison of the Event
// Architect. It takes the person's name out of their words, and out of the
// name and notes of an organisation they led, and leaves the rest of each row
// to the letter: every page that reads one opens as before.
//
// Each row is made by the route that makes it for staff, and read back both by
// SQL, whole, and by the route that shows it. The shared platform database:
// each case has a venue of its own, and its rows stay behind.
// ---------------------------------------------------------------------------

const target = platformTarget();
const NAME = "Jean Copyname";

/** What an erasure leaves of a stored value: the name gone, and nothing else in it different. */
function reworded<T>(stored: T, name = NAME): T {
  return JSON.parse(JSON.stringify(stored).replaceAll(name, "Erased")) as T;
}

/** What stands at "task.spatialAnchors.0.label" in a stored payload. */
function at(payload: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>(
    (value, key) => (typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined), payload);
}

/** A text of exactly this many characters that begins with the name. */
function filled(name: string, length: number): string {
  return `${name} ${"x".repeat(length - name.length - 1)}`;
}

/** The tables of these places, and how a row of each is found by its venue. */
const TABLES = {
  supplier_instructions: "JOIN handoff_packs p ON p.id = r.handoff_pack_id JOIN configurations c ON c.id = p.config_id WHERE c.venue_id = $1",
  supplier_coordination_pack_items: "JOIN supplier_coordination_packs p ON p.id = r.pack_id WHERE p.venue_id = $1",
  event_mission_events: "WHERE r.venue_id = $1",
  event_architect_runs: "WHERE r.venue_id = $1",
  event_architect_candidates: "JOIN event_architect_runs a ON a.id = r.run_id WHERE a.venue_id = $1",
  client_accounts: "WHERE r.venue_id = $1",
} as const;
type Table = keyof typeof TABLES;
const EVERY_TABLE = Object.keys(TABLES) as Table[];
type Row = Readonly<Record<string, unknown>>;
/** Rows as to_jsonb(row), by "table:id". */
type Rows = Readonly<Record<string, Row>>;

/** The words of an event's mission that a person types, or that a colleague types about them. */
interface MissionWords {
  readonly phaseName: string; readonly phaseNote: string; readonly taskTitle: string; readonly taskNote: string; readonly marker: string;
  readonly title: string; readonly detail: string; readonly acknowledgement: string; readonly reason: string;
}
const missionWords = (name: string): MissionWords => ({
  phaseName: `Arrival of ${name}`, phaseNote: `${name} is at the door.`, taskTitle: `Meet ${name} at the gate`, taskNote: `The van is late, ring ${name}.`,
  marker: `Where ${name} stands`,
  title: `${name} has lost a ring`, detail: `Last seen by ${name} near the stair.`, acknowledgement: `${name} has been told.`, reason: `${name} has gone home.`,
});
type BriefWords = Pick<EventArchitectBrief, "eventName" | "eventType" | "planningPrompt">;
const briefWords = (name: string): BriefWords => ({
  eventName: `${name}'s silver wedding`, eventType: `dinner for ${name}`, planningPrompt: `${name} asks for the band by the window.`,
});

describe.skipIf(target === undefined)("an erasure rewrites briefs, passes, timelines and comparisons", { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    pool = new Pool({ connectionString: target, max: 6, application_name: "erasure_copies", options: "-c statement_timeout=30000 -c lock_timeout=20000" });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(crmRoutes, { db, prefix: "/crm" });
    await server.register(peopleRoutes, { db, prefix: "/people" });
    await server.register(opsHandoffRoutes, { db, prefix: "/ops" });
    await server.register(supplierCoordinationRoutes, { db, prefix: "/supplier-coordination" });
    await server.register(supplierShareRoutes, { db, prefix: "/supplier-share" });
    await server.register(eventMissionEventRoutes, { db, prefix: "/events" });
    await server.register(eventMissionRoutes, { db, prefix: "/event-missions" });
    await server.register(eventArchitectRoutes, { db, prefix: "/event-architect" });
    await server.ready();
  }, 60_000);
  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  async function ask(v: SpineVenue, method: "GET" | "POST" | "PATCH", url: string, payload?: object): Promise<LightMyRequestResponse> {
    return server.inject({ method, url, ...(payload === undefined ? {} : { payload }), headers: {
      authorization: `Bearer ${JSON.stringify({ ...v.admin, email: `${v.admin.id}@example.test` })}`,
    } });
  }

  async function done(v: SpineVenue, method: "GET" | "POST" | "PATCH", url: string, payload?: object): Promise<unknown> {
    const response = await ask(v, method, url, payload);
    expect([200, 201], `${method} ${url}: ${response.body}`).toContain(response.statusCode);
    return response.json<{ data: unknown }>().data;
  }

  /** What the page shows, after saying that it opens and that the name is nowhere on it. */
  async function opensWithout(v: SpineVenue, url: string, name = NAME): Promise<unknown> {
    const shown = await done(v, "GET", url);
    expect(JSON.stringify(shown), url).not.toContain(name);
    return shown;
  }

  function idAt(value: unknown, path = "id"): string {
    const found = at(value, path);
    if (typeof found !== "string") throw new Error(`No ${path}`);
    return found;
  }

  async function rowsOf(v: SpineVenue, tables: readonly Table[] = EVERY_TABLE): Promise<Rows> {
    const found = await Promise.all(tables.map(async (table) => (await pool.query<{ key: string; row: Row }>(
      `SELECT '${table}:' || r.id AS key, to_jsonb(r) AS row FROM ${table} r ${TABLES[table]} ORDER BY r.id`, [v.venueId])).rows));
    return Object.fromEntries(found.flat().map(({ key, row }) => [key, row]));
  }

  /** How many rows of each table there are: a case that has none of a kind proves nothing about it. */
  function countsOf(rows: Rows): Readonly<Record<string, number>> {
    return Object.fromEntries(EVERY_TABLE.map((table) => [table, Object.keys(rows).filter((key) => key.startsWith(`${table}:`)).length]));
  }

  // -------------------------------------------------------------------------
  // What the product's own routes make
  // -------------------------------------------------------------------------

  interface Client { readonly personId: string; readonly enquiryId: string }

  /** A person of the People Book and their enquiry, open. */
  async function client(v: SpineVenue, name: string): Promise<Client> {
    const enquiryId = randomUUID();
    const personId = idAt((await pool.query("INSERT INTO contacts (venue_id, name) VALUES ($1, $2) RETURNING id", [v.venueId, name])).rows[0]);
    await pool.query(`INSERT INTO enquiries (id, venue_id, space_id, contact_id, state, name, email, event_type)
      VALUES ($1, $2, $3, $4, 'under_review', $5, $6, 'wedding')`, [enquiryId, v.venueId, v.rooms.hall, personId, name, `${enquiryId}@example.test`]);
    return { personId, enquiryId };
  }

  /** The deal the "Create opportunity" press gives an enquiry: its event is the enquiry's, named after the client. */
  async function eventFor(v: SpineVenue, one: Client): Promise<string> {
    return idAt(await done(v, "POST", `/crm/from-enquiry/${one.enquiryId}`), "opportunity.eventId");
  }

  interface Brief {
    readonly configId: string; readonly snapshotId: string; readonly packId: string; readonly noteId: string;
    /** Compiles the layout once more, for the event it was made for, or for no event. */
    readonly compile: (eventId?: string | null) => Promise<LightMyRequestResponse>;
  }

  /** The supplier's note in a pack: the one that copies the layout's access note. */
  function noteIn(pack: unknown): { readonly id: string; readonly detail: string } {
    const notes = at(pack, "supplierInstructions") as { id: string; title: string; detail: string }[];
    const [note] = notes.filter((one) => one.title === "Load-in access notes");
    if (note === undefined) throw new Error("The pack has no access note");
    return note;
  }

  /** A layout of the event with an access note that names them, approved, and compiled into the event's handoff pack. */
  async function briefFor(v: SpineVenue, eventId: string, name: string): Promise<Brief> {
    const configId = randomUUID(), tableAssetId = randomUUID(), tableId = randomUUID();
    await pool.query(`INSERT INTO event_phases (event_id, space_id, name, sort_order, duration_minutes)
      VALUES ($1, $2, 'Ceremony', 0, 60), ($1, $2, 'Supper', 1, 120)`, [eventId, v.rooms.hall]);
    await db.insert(schema.configurations).values({ id: configId, venueId: v.venueId, spaceId: v.rooms.hall, userId: v.admin.id, name: "TEST ONLY supper",
      layoutStyle: "custom", slug: `supper-${configId}`, metadata: { instructions: { ...emptyEventInstructions(), accessNotes: `Ring ${name} at the east gate.` } } });
    await db.insert(schema.assetDefinitions).values({ id: tableAssetId, name: "TEST ONLY round table", category: "table", widthM: "1.8", depthM: "1.8",
      heightM: "0.76", collisionType: "cylinder" });
    await db.insert(schema.placedObjects).values({ id: tableId, configurationId: configId, assetDefinitionId: tableAssetId, positionX: "1", positionY: "0",
      positionZ: "1", metadata: { groupId: tableId }, coordinateSpace: "real_m_v1", coordinateWriteToken: randomUUID() });
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, linkType: "source_configuration" });
    const { snapshot } = await createSnapshot(db, { configId, createdBy: v.admin.id, baseUrl: "http://localhost:3009" });
    await approveSnapshot(db, snapshot.id, v.admin.id);
    const compile = (on: string | null = eventId): Promise<LightMyRequestResponse> =>
      ask(v, "POST", `/ops/handoff-packs/from-configuration/${configId}`, on === null ? {} : { eventId: on });
    const compiled = await compile();
    expect(compiled.statusCode, compiled.body).toBe(201);
    const pack = compiled.json<{ data: unknown }>().data;
    expect(noteIn(pack).detail).toBe(`Access note from approved snapshot: Ring ${name} at the east gate.`);
    return { configId, snapshotId: snapshot.id, packId: idAt(pack, "pack.id"), noteId: noteIn(pack).id, compile };
  }

  interface Pass { readonly id: string; readonly page: string }

  /** A pass made from a supplier's note, and the page its link opens; one that replaces an earlier pass says so. */
  async function passFrom(v: SpineVenue, brief: Pick<Brief, "packId" | "noteId">, replaces?: Pass): Promise<Pass> {
    const id = idAt(await done(v, "POST", "/supplier-coordination/packs", { handoffPackId: brief.packId, supplierInstructionIds: [brief.noteId],
      title: "TEST ONLY haulier", expiresAt: new Date(Date.now() + 7 * 24 * 3_600_000).toISOString() }), "pack.id");
    const link = await done(v, "POST", `/supplier-coordination/packs/${id}/share-token`, replaces === undefined ? {} : { supersedesPackId: replaces.id });
    return { id, page: `/supplier-share/${idAt(link, "token")}` };
  }

  interface Mission {
    readonly id: string; readonly baselineHash: string; readonly timeline: string; readonly replay: string;
    /** The task's move, sent once more with the key and the words it was first sent with. */
    readonly moveAgain: () => Promise<LightMyRequestResponse>;
  }

  /** An event's mission from its start to its end, with one step of every kind that has words. */
  async function missionOf(v: SpineVenue, eventId: string, brief: Brief, words: MissionWords): Promise<Mission> {
    const idempotencyKey = (): string => randomUUID();
    const { mission, phases, tasks } = EventMissionBoardSchema.parse(await done(v, "POST", `/events/${eventId}/mission`,
      { handoffPackId: brief.packId, idempotencyKey: idempotencyKey() }));
    const url = `/event-missions/${mission.id}`;
    const phase = phases[0], task = tasks.find((one) => one.kind === "supplier" && one.detail.includes("east gate"));
    if (phase === undefined || task === undefined) throw new Error("The mission has no phase, or no task for the supplier");

    await done(v, "PATCH", `${url}/phases/${phase.id}`, { status: "active", expectedRevision: 1, idempotencyKey: idempotencyKey(), note: words.phaseNote });
    const move = { status: "blocked", expectedRevision: 1, idempotencyKey: idempotencyKey(), note: words.taskNote };
    const moveAgain = (): Promise<LightMyRequestResponse> => ask(v, "PATCH", `${url}/tasks/${task.id}`, move);
    expect((await moveAgain()).statusCode).toBe(200);
    const marker = { coordinateSpace: "real_m_v1", configurationId: brief.configId, snapshotId: brief.snapshotId, objectId: null, xM: 1.25, zM: -2.5,
      floorLabel: "East gate", label: words.marker, source: "operator_pin" };
    const reported = await done(v, "POST", `${url}/incidents`, { title: words.title, detail: words.detail, severity: "urgent", spatialAnchor: marker,
      idempotencyKey: idempotencyKey() });
    await done(v, "PATCH", `${url}/incidents/${idAt(reported, "payload.incident.id")}`, { status: "in_progress", expectedRevision: 1, idempotencyKey: idempotencyKey() });
    await done(v, "POST", `${url}/acknowledgements`, { eventId: idAt(reported), note: words.acknowledgement, idempotencyKey: idempotencyKey() });
    await done(v, "PATCH", url, { status: "completed", reason: words.reason, idempotencyKey: idempotencyKey() });

    // The phase's name and the task's title and markers are the platform's own here: ones that name them are written into the two entries.
    await pool.query(`UPDATE event_mission_events SET payload = jsonb_set(payload, '{phase,name}', to_jsonb($2::text))
      WHERE mission_id = $1 AND kind = 'phase_status_changed'`, [mission.id, words.phaseName]);
    await pool.query(`UPDATE event_mission_events SET payload = jsonb_set(jsonb_set(payload, '{task,title}', to_jsonb($2::text)),
        '{task,spatialAnchors}', jsonb_build_array($3::jsonb, $3::jsonb))
      WHERE mission_id = $1 AND kind = 'task_status_changed'`, [mission.id, words.taskTitle, JSON.stringify(marker)]);
    return { id: mission.id, baselineHash: mission.baselineHash, timeline: `${url}/timeline`, replay: `${url}/replay`, moveAgain };
  }

  /** The payloads of a mission's entries, in the order of its steps. */
  async function entriesOf(mission: Mission): Promise<readonly { readonly kind: string; readonly payload: unknown }[]> {
    return (await pool.query<{ kind: string; payload: unknown }>(
      "SELECT kind, payload FROM event_mission_events WHERE mission_id = $1 ORDER BY sequence", [mission.id])).rows;
  }

  interface Comparison {
    readonly asked: CreateEventArchitectRunInput;
    readonly runId: string; readonly requestDigest: string; readonly page: string;
    readonly layouts: readonly EventArchitectCandidate[];
  }

  /** Three layouts the Event Architect made from a brief. */
  async function comparisonOf(v: SpineVenue, words: BriefWords): Promise<Comparison> {
    const asked: CreateEventArchitectRunInput = { venueId: v.venueId, spaceId: v.rooms.hall, idempotencyKey: randomUUID(), brief: {
      ...words, guestCount: 30, layoutStyle: "dinner-rounds", budgetLimitMinor: null, preferredDate: "2028-06-05", startTime: "18:00", endTime: "23:00",
      serviceModel: "plated", accessibilityRequirements: ["step_free_route"],
    } };
    const { run } = PersistedEventArchitectRunSchema.parse(await done(v, "POST", "/event-architect/runs", asked));
    expect(run.candidates.map((layout) => layout.strategy).sort()).toEqual(["balanced", "capacity_first", "comfort_first"]);
    return { asked, runId: run.runId, requestDigest: run.requestDigest, page: `/event-architect/runs/${run.runId}`, layouts: run.candidates };
  }

  /** What is stored of a comparison: the request, the run and the three layouts' own rows, by strategy. */
  async function storedOf(made: Comparison): Promise<{ readonly request: unknown; readonly run: unknown; readonly layouts: readonly unknown[] }> {
    const { rows } = await pool.query<{ request: unknown; run: unknown; layouts: unknown[] }>(`SELECT request_payload AS request, run_payload AS run,
      (SELECT jsonb_agg(c.payload ORDER BY c.strategy) FROM event_architect_candidates c WHERE c.run_id = r.id) AS layouts
      FROM event_architect_runs r WHERE r.id = $1`, [made.runId]);
    const [stored] = rows;
    if (stored === undefined) throw new Error("No such comparison");
    return stored;
  }

  /** An organisation they are the main contact of, last changed on a day of its own. */
  async function organisationOf(v: SpineVenue, personId: string, name: string): Promise<string> {
    return idAt((await pool.query(`INSERT INTO client_accounts (venue_id, name, kind, primary_contact_id, address, website, vat_number, notes, created_at, updated_at)
      VALUES ($1, $2, 'organisation', $3, 'TEST ONLY 1 Copy Street', 'https://copyname.example.test', 'TEST ONLY 000', $4, '2026-01-05T09:00:00Z', '2026-01-06T09:00:00Z')
      RETURNING id`, [v.venueId, `${name} Events Ltd`, personId, `${name} signs the invoices.`])).rows[0]);
  }

  interface Copies {
    readonly brief: Brief;
    readonly pass: Pass;
    readonly mission: Mission;
    readonly comparison: Comparison;
  }

  /** A brief, a pass, a mission and a comparison for one event. */
  async function copiesFor(v: SpineVenue, eventId: string, name: string): Promise<Copies> {
    const brief = await briefFor(v, eventId, name);
    return {
      brief,
      pass: await passFrom(v, brief),
      mission: await missionOf(v, eventId, brief, missionWords(name)),
      comparison: await comparisonOf(v, briefWords(name)),
    };
  }

  /** Somebody with one of everything: an enquiry, its event, every copy made for it, and an organisation they lead. */
  async function somebody(v: SpineVenue, name: string): Promise<Client & Copies & { readonly eventId: string }> {
    const one = await client(v, name);
    const eventId = await eventFor(v, one);
    await organisationOf(v, one.personId, name);
    return { ...one, eventId, ...await copiesFor(v, eventId, name) };
  }

  /** Every page that reads one of them. */
  function pagesOf(made: Copies): readonly string[] {
    return [
      `/ops/handoff-packs/${made.brief.packId}`, made.pass.page,
      made.mission.timeline, made.mission.replay,
      made.comparison.page, ...made.comparison.layouts.map((layout) => `/event-architect/candidates/${layout.candidateId}/ops-review`),
    ];
  }

  /** The erase route's own transaction: the person locked, then erased. */
  async function erase(v: SpineVenue, personId: string): Promise<ErasureOutcome> {
    return db.transaction(async (tx) => {
      const lock = await lockPerson(tx, v.venueId, personId);
      if (lock.state !== "live") throw new Error("The person is not live");
      return eraseLockedPerson(tx, lock.row, { actorUserId: v.admin.id, now: new Date() });
    });
  }

  const digestOf = async (pass: Pass): Promise<unknown> =>
    (await pool.query<{ digest: string }>("SELECT source_digest AS digest FROM supplier_coordination_packs WHERE id = $1", [pass.id])).rows[0]?.digest;

  // -------------------------------------------------------------------------
  // The cases
  // -------------------------------------------------------------------------

  it("a handoff pack opens with the supplier's note reworded, and compiling again returns the same pack", async () => {
    const v = await venueIn(pool, "erasure, a handoff pack");
    const jean = await client(v, NAME);
    const brief = await briefFor(v, await eventFor(v, jean), NAME);
    const before = await rowsOf(v, ["supplier_instructions"]);
    expect(at(before[`supplier_instructions:${brief.noteId}`], "detail")).toContain(NAME);

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    const pack = await opensWithout(v, `/ops/handoff-packs/${brief.packId}`);
    expect(noteIn(pack)).toMatchObject({ id: brief.noteId, detail: "Access note from approved snapshot: Ring Erased at the east gate." });
    expect(await rowsOf(v, ["supplier_instructions"])).toEqual(reworded(before));

    // The compile compares the pack that stands with what it would write, text for text.
    const again = await brief.compile();
    expect(again.statusCode, again.body).toBe(200);
    expect(at(again.json(), "created")).toBe(false);
    expect(at(again.json(), "data.pack.id")).toBe(brief.packId);
  });

  it("a brief and its pass made for their event are reworded when the layout has left the event since", async () => {
    const v = await venueIn(pool, "erasure, a layout that left");
    const jean = await client(v, NAME);
    const brief = await briefFor(v, await eventFor(v, jean), NAME);
    const pass = await passFrom(v, brief);
    await pool.query("DELETE FROM event_configuration_links WHERE configuration_id = $1", [brief.configId]);
    const before = await rowsOf(v, ["supplier_instructions", "supplier_coordination_pack_items"]);

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await rowsOf(v, ["supplier_instructions", "supplier_coordination_pack_items"])).toEqual(reworded(before));
    expect(at(await opensWithout(v, pass.page), "items.0.detail")).toBe("Access note from approved snapshot: Ring Erased at the east gate.");
  });

  it("a supplier's pass opens by its link with its note reworded, and a pass made afresh says nothing changed", async () => {
    const v = await venueIn(pool, "erasure, a supplier's pass");
    const jean = await client(v, NAME);
    const brief = await briefFor(v, await eventFor(v, jean), NAME);
    const pass = await passFrom(v, brief);
    // The same layout compiled for no event, and a pass made from that: only the pack leads to it.
    const loose = await brief.compile(null);
    expect(loose.statusCode, loose.body).toBe(201);
    const pack = loose.json<{ data: unknown }>().data;
    const loosePass = await passFrom(v, { packId: idAt(pack, "pack.id"), noteId: noteIn(pack).id });
    const digests = [await digestOf(pass), await digestOf(loosePass)];
    const before = await rowsOf(v, ["supplier_instructions", "supplier_coordination_pack_items"]);
    for (const one of [pass, loosePass]) expect(at(await done(v, "GET", one.page), "items.0.detail")).toContain(NAME);

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    for (const one of [pass, loosePass]) {
      expect(at(await opensWithout(v, one.page), "items.0.detail")).toBe("Access note from approved snapshot: Ring Erased at the east gate.");
    }
    expect(await rowsOf(v, ["supplier_instructions", "supplier_coordination_pack_items"])).toEqual(reworded(before));
    expect([await digestOf(pass), await digestOf(loosePass)]).toEqual(digests);

    const fresh = await passFrom(v, brief, pass);
    const page = await opensWithout(v, fresh.page);
    expect(at(page, "passDetails.changesForYou")).toMatchObject({ added: [], removed: [], changed: [] });
  });

  it("a mission's timeline and replay open with every step's words reworded", async () => {
    const v = await venueIn(pool, "erasure, a mission");
    const jean = await client(v, NAME);
    const eventId = await eventFor(v, jean);
    const mission = await missionOf(v, eventId, await briefFor(v, eventId, NAME), missionWords(NAME));
    const before = await entriesOf(mission), rows = await rowsOf(v, ["event_mission_events"]);
    const words: readonly (readonly [string, readonly string[]])[] = [
      ["mission_started", []],
      ["phase_status_changed", ["note", "phase.name"]],
      ["task_status_changed", ["note", "task.title", "task.detail", "task.spatialAnchors.0.label", "task.spatialAnchors.1.label"]],
      ["incident_created", ["incident.title", "incident.detail", "incident.spatialAnchor.label"]],
      ["incident_updated", ["incident.title", "incident.detail", "incident.spatialAnchor.label"]],
      ["event_acknowledged", ["acknowledgement.note"]],
      ["mission_status_changed", ["reason"]],
    ];
    expect(before.map((step) => step.kind)).toEqual(words.map(([kind]) => kind));
    for (const [index, [kind, paths]] of words.entries()) {
      for (const path of paths) expect(at(before[index]?.payload, path), `${kind}: ${path}`).toContain(NAME);
    }

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    const after = await entriesOf(mission);
    expect(after).toEqual(reworded(before));
    // Every other column of the entries, the times and the keys among them.
    expect(await rowsOf(v, ["event_mission_events"])).toEqual(reworded(rows));
    const timeline = EventMissionTimelineSchema.parse(await opensWithout(v, mission.timeline));
    expect(timeline.events.map(({ kind, payload }) => ({ kind, payload }))).toEqual(after);
    const replay = EventMissionReplaySchema.parse(await opensWithout(v, mission.replay));
    expect(replay.state).toMatchObject({ missionStatus: "completed", lastSequence: words.length, incidents: [{ title: "Erased has lost a ring" }] });
    expect(replay.state.phases[0]?.name).toBe("Arrival of Erased");
    expect(replay.state.tasks.flatMap((task) => task.spatialAnchors.map((anchor) => anchor.label))).toContain("Where Erased stands");

    const { rows: [stored] } = await pool.query<{ hash: string }>("SELECT baseline_hash AS hash FROM event_missions WHERE id = $1", [mission.id]);
    expect([stored?.hash, at(after[0]?.payload, "baselineHash"), replay.baselineHash]).toEqual(Array(3).fill(mission.baselineHash));

    const again = await mission.moveAgain();
    expect(again.statusCode, again.body).toBe(200);
    expect(at(again.json(), "data.payload")).toEqual(after[2]?.payload);
    expect(await entriesOf(mission)).toEqual(after);
  });

  it("a comparison opens with its brief and its layouts reworded, and a layout of it can be chosen", async () => {
    const v = await venueIn(pool, "erasure, a comparison");
    const jean = await client(v, NAME);
    const made = await comparisonOf(v, briefWords(NAME));
    // The Event Architect gives its layouts no instructions, and their field can hold some.
    const instructed = "'{snapshot,eventMetadata,specialInstructions}', to_jsonb($2::text)";
    await pool.query(`UPDATE event_architect_candidates SET payload = jsonb_set(payload, ${instructed}) WHERE run_id = $1`, [made.runId, `Keep ${NAME} by the stair.`]);
    await pool.query(`UPDATE event_architect_runs SET run_payload = jsonb_set(run_payload, '{candidates}',
      (SELECT jsonb_agg(jsonb_set(c.layout, ${instructed}) ORDER BY c.place) FROM jsonb_array_elements(run_payload -> 'candidates') WITH ORDINALITY AS c(layout, place)))
      WHERE id = $1`, [made.runId, `Keep ${NAME} by the stair.`]);
    const before = await storedOf(made), rows = await rowsOf(v, ["event_architect_runs", "event_architect_candidates"]);
    for (const path of ["brief.eventName", "brief.eventType", "brief.planningPrompt"]) expect(at(before.request, path), path).toContain(NAME);
    for (const layouts of [before.layouts, at(before.run, "candidates") as unknown[]]) {
      expect(layouts).toHaveLength(3);
      for (const layout of layouts) {
        for (const path of ["snapshot.layoutName", "snapshot.eventMetadata.eventType", "snapshot.eventMetadata.specialInstructions"]) {
          expect(at(layout, path), path).toContain(NAME);
        }
      }
    }

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    const after = await storedOf(made);
    expect(after.request).toEqual(reworded(before.request));
    expect(after.run).toEqual(reworded(before.run));
    expect(after.layouts).toEqual(reworded(before.layouts));
    // Every other column too: the digests a choice and a review go by, the ids and the times.
    expect(await rowsOf(v, ["event_architect_runs", "event_architect_candidates"])).toEqual(reworded(rows));
    expect(EventArchitectRequestSchema.parse(after.request).brief.eventName).toBe("Erased's silver wedding");
    const shown = PersistedEventArchitectRunSchema.parse(await opensWithout(v, made.page));
    expect(shown.run).toEqual(after.run);

    const [layout] = made.layouts;
    if (layout === undefined) throw new Error("The comparison has no layout");
    const chosen = await done(v, "POST", `/event-architect/candidates/${layout.candidateId}/select`,
      { idempotencyKey: randomUUID(), expectedRequestDigest: made.requestDigest });
    expect(chosen).toMatchObject({ candidateId: layout.candidateId, configurationId: layout.snapshot.configurationId, snapshotDigest: layout.snapshotDigest });
    const gate = EventArchitectOpsReviewGateSchema.parse(await opensWithout(v, `/event-architect/candidates/${layout.candidateId}/ops-review`));
    expect(gate).toMatchObject({ candidateId: layout.candidateId, status: "open", blockingForOpsCompilation: true });
  });

  it("a comparison whose brief holds only their address, in capitals, loses it", async () => {
    const v = await venueIn(pool, "erasure, a comparison with an address");
    const jean = await client(v, NAME);
    const address = `${jean.enquiryId}@example.test`.toUpperCase();
    const made = await comparisonOf(v, { eventName: "A silver wedding", eventType: "dinner", planningPrompt: `Write to ${address} about the band.` });
    const before = await storedOf(made);

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(at((await storedOf(made)).request, "brief.planningPrompt")).toBe("Write to Erased about the band.");
    expect(await storedOf(made)).toEqual(reworded(before, address));
  });

  it("a comparison's request sent again after an erasure makes nothing", async () => {
    const v = await venueIn(pool, "erasure, a comparison asked for twice");
    const jean = await client(v, NAME);
    const made = await comparisonOf(v, briefWords(NAME));
    const sendAgain = (): Promise<LightMyRequestResponse> => ask(v, "POST", "/event-architect/runs", made.asked);
    const layouts = async (): Promise<unknown> =>
      (await pool.query("SELECT count(*)::int AS n FROM configurations WHERE venue_id = $1", [v.venueId])).rows;
    const first = await sendAgain();
    expect(first.statusCode, first.body).toBe(201);
    expect(at(first.json(), "data.run.runId")).toBe(made.runId);
    const before = [countsOf(await rowsOf(v)), await layouts()];
    expect(before[0]).toMatchObject({ event_architect_runs: 1, event_architect_candidates: 3 });

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    const second = await sendAgain();
    expect(second.statusCode, second.body).toBe(409);
    expect(at(second.json(), "code")).toBe("IDEMPOTENCY_KEY_REUSED");
    expect([countsOf(await rowsOf(v)), await layouts()]).toEqual(before);
  });

  it("an organisation they led keeps its address, website and VAT number, and its name and notes lose theirs", async () => {
    const v = await venueIn(pool, "erasure, an organisation");
    const jean = await client(v, NAME), bram = await client(v, "Bram Livesthere");
    const organisationId = await organisationOf(v, jean.personId, NAME);
    // A household of her own, and one she shares with another live member, who leads it.
    const household = async (name: string, leadsIt: Client, members: readonly Client[]): Promise<string> => {
      const id = idAt((await pool.query(`INSERT INTO client_accounts (venue_id, name, kind, primary_contact_id, address, notes, updated_at)
        VALUES ($1, $2, 'household', $3, 'TEST ONLY 2 Copy Street', $4, '2026-01-06T09:00:00Z') RETURNING id`, [v.venueId, name, leadsIt.personId, `${NAME} prefers a letter.`])).rows[0]);
      for (const member of members) {
        await pool.query("INSERT INTO account_memberships (venue_id, contact_id, client_account_id) VALUES ($1, $2, $3)", [v.venueId, member.personId, id]);
      }
      return id;
    };
    const own = `client_accounts:${await household(`${NAME} household`, jean, [jean])}`;
    const shared = `client_accounts:${await household(`${NAME} and Bram Livesthere`, bram, [jean, bram])}`;
    const { [own]: _hers, ...before } = await rowsOf(v, ["client_accounts"]);
    expect(Object.keys(before).sort()).toEqual([`client_accounts:${organisationId}`, shared].sort());

    // Her own household is cleared, and counted as that; the two that stay are the ones reworded.
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true, counts: { households: 1, reworded: 2 } });
    expect(at(await opensWithout(v, `/people/organisations/${organisationId}`), "organisation")).toMatchObject({
      name: "Erased Events Ltd", notes: "Erased signs the invoices.", address: "TEST ONLY 1 Copy Street", website: "https://copyname.example.test", vatNumber: "TEST ONLY 000",
    });
    const { [own]: cleared, ...after } = await rowsOf(v, ["client_accounts"]);
    expect(after).toEqual(reworded(before));
    expect(after[shared]).toMatchObject({ name: "Erased and Bram Livesthere", notes: "Erased prefers a letter." });
    expect(cleared).toMatchObject({ name: "Erased", address: null, notes: null });
  });

  it("another client of the venue whose name is only similar keeps every word", async () => {
    const v = await venueIn(pool, "erasure, a name that begins alike");
    await somebody(v, "Jean Copynameson");
    const theirs = await rowsOf(v);
    for (const [table, count] of Object.entries(countsOf(theirs))) expect(count, table).toBeGreaterThan(0);
    const jean = await somebody(v, NAME);

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    const after = await rowsOf(v);
    expect(Object.fromEntries(Object.keys(theirs).map((key) => [key, after[key]]))).toEqual(theirs);
  });

  it("another venue's rows are as they were", async () => {
    const v = await venueIn(pool, "erasure, here"), elsewhere = await venueIn(pool, "erasure, elsewhere");
    const jean = await somebody(v, NAME);
    await somebody(elsewhere, NAME);
    const before = await rowsOf(elsewhere);
    for (const [table, count] of Object.entries(countsOf(before))) expect(count, table).toBeGreaterThan(0);

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await rowsOf(elsewhere)).toEqual(before);
  });

  it("a text that filled its field still opens", async () => {
    const short = "Li Na";
    const v = await venueIn(pool, "erasure, texts at their length");
    const lina = await client(v, short);
    const eventId = await eventFor(v, lina);
    const brief = await briefFor(v, eventId, short);
    const pass = await passFrom(v, brief);
    await pool.query("UPDATE supplier_instructions SET detail = $2 WHERE id = $1", [brief.noteId, filled(short, 4000)]);
    await pool.query("UPDATE supplier_coordination_pack_items SET detail = $2 WHERE pack_id = $1", [pass.id, filled(short, 4000)]);
    const mission = await missionOf(v, eventId, brief, { phaseName: filled(short, 100), phaseNote: filled(short, 4000), taskNote: filled(short, 4000),
      marker: filled(short, 200), taskTitle: filled(short, 240), title: filled(short, 180), detail: filled(short, 4000), acknowledgement: filled(short, 4000), reason: filled(short, 4000) });
    // 183 is the longest name whose three layouts are named within the 200 a layout's name has.
    const comparison = await comparisonOf(v, { eventName: filled(short, 183), eventType: filled(short, 120), planningPrompt: filled(short, 2000) });
    const organisationId = await organisationOf(v, lina.personId, short);
    await pool.query("UPDATE client_accounts SET name = $2 WHERE id = $1", [organisationId, filled(short, 200)]);

    expect(await erase(v, lina.personId)).toMatchObject({ ok: true });
    expect(at(await opensWithout(v, `/people/organisations/${organisationId}`, short), "organisation.name")).toBe(filled("Erased", 201).slice(0, 200));
    expect(noteIn(await opensWithout(v, `/ops/handoff-packs/${brief.packId}`, short)).detail).toHaveLength(4000);
    expect(at(await opensWithout(v, pass.page, short), "items.0.detail")).toHaveLength(4000);
    // What a phase, a task or an incident says in a step is what the replay shows of it.
    const { events } = EventMissionTimelineSchema.parse(await opensWithout(v, mission.timeline, short));
    const lengths = (path: string): readonly number[] =>
      events.flatMap(({ payload }) => { const text = at(payload, path); return typeof text === "string" && text.startsWith("Erased") ? [text.length] : []; });
    expect(lengths("note")).toEqual([4000, 4000]);
    expect(lengths("phase.name")).toEqual([100]);
    expect([lengths("task.title"), lengths("task.spatialAnchors.0.label"), lengths("task.spatialAnchors.1.label")]).toEqual([[240], [200], [200]]);
    expect([lengths("incident.title"), lengths("incident.detail"), lengths("incident.spatialAnchor.label")]).toEqual([[180, 180], [4000, 4000], [200, 200]]);
    expect([lengths("acknowledgement.note"), lengths("reason")]).toEqual([[4000], [4000]]);
    expect(EventMissionReplaySchema.parse(await opensWithout(v, mission.replay, short)).state.incidents[0]?.title).toHaveLength(180);
    const { run } = PersistedEventArchitectRunSchema.parse(await opensWithout(v, comparison.page, short));
    const stored = await storedOf(comparison);
    // A name one longer than it was: the first of the three has room for it, and the last is cut to its field.
    const named = (layouts: readonly unknown[]): readonly unknown[] => layouts.map((layout) => String(at(layout, "snapshot.layoutName")).length).sort();
    expect([named(run.candidates), named(stored.layouts)]).toEqual(Array(2).fill([195, 200, 200]));
    for (const layout of stored.layouts) expect(at(EventArchitectCandidateSchema.parse(layout), "snapshot.eventMetadata.eventType")).toHaveLength(120);
    const { brief: asked } = EventArchitectRequestSchema.parse(stored.request);
    expect([asked.eventName.length, asked.eventType.length, asked.planningPrompt?.length]).toEqual([184, 120, 2000]);
  });

  it("ids, codes and times stay whatever a name looks like", async () => {
    const v = await venueIn(pool, "erasure, names that are not names");
    const jean = await client(v, NAME);
    const eventId = await eventFor(v, jean);
    const mission = await missionOf(v, eventId, await briefFor(v, eventId, NAME), { ...missionWords("the client"), taskNote: "The gate is blocked by a van." });
    const made = await comparisonOf(v, { eventName: "A balanced evening with dinner", eventType: "dinner", planningPrompt: "Doors on 2028-06-05, before the speeches." });
    const names = ["balanced", "dinner", "blocked", made.runId.slice(0, 8), "2028-06-05"];
    const before = await storedOf(made), steps = await entriesOf(mission), rows = await rowsOf(v);
    // Each of them stands in the payloads as a code, an id or a time as well.
    for (const code of ['"strategy":"balanced"', '"layoutStyle":"dinner-rounds"', `"runId":"${names[3] ?? ""}`, '"preferredDate":"2028-06-05"']) {
      expect(JSON.stringify(before)).toContain(code);
    }
    expect(at(steps[2]?.payload, "task.status")).toBe("blocked");

    const layoutAfter = (layout: EventArchitectCandidate): EventArchitectCandidate => ({ ...layout, snapshot: { ...layout.snapshot,
      layoutName: `A Erased evening with Erased — ${layout.strategy === "balanced" ? "Erased" : layout.strategy}`,
      eventMetadata: { ...layout.snapshot.eventMetadata, eventType: "Erased" } } });
    const request = EventArchitectRequestSchema.parse(before.request), run = EventArchitectRunSchema.parse(before.run);
    const undone = new Error("Rolled back");
    await expect(db.transaction(async (tx) => {
      const changed = await eraseFromCopies(tx, { venueId: v.venueId, names, eventIds: [eventId], layoutIds: [], accountIds: [] }, () => Promise.resolve([]));
      const [stored] = await tx.select().from(schema.eventArchitectRuns).where(eq(schema.eventArchitectRuns.id, made.runId));
      expect(EventArchitectRequestSchema.parse(stored?.requestPayload)).toEqual({ ...request, brief: { ...request.brief,
        eventName: "A Erased evening with Erased", eventType: "Erased", planningPrompt: "Doors on Erased, before the speeches." } });
      expect(EventArchitectRunSchema.parse(stored?.runPayload)).toEqual({ ...run, candidates: run.candidates.map(layoutAfter) });
      const layouts = await tx.select().from(schema.eventArchitectCandidates).where(eq(schema.eventArchitectCandidates.runId, made.runId));
      expect(layouts).toHaveLength(3);
      for (const { id, payload } of layouts) {
        const earlier = before.layouts.map((layout) => EventArchitectCandidateSchema.parse(layout)).find((layout) => layout.candidateId === id);
        if (earlier === undefined) throw new Error("A layout of no comparison");
        expect(EventArchitectCandidateSchema.parse(payload)).toEqual(layoutAfter(earlier));
      }
      const entries = await tx.select().from(schema.eventMissionEvents).where(eq(schema.eventMissionEvents.missionId, mission.id))
        .orderBy(schema.eventMissionEvents.sequence);
      expect(entries.map((entry) => EventMissionEventPayloadSchema.parse(entry.payload)))
        .toEqual(steps.map(({ kind, payload }) => (kind === "task_status_changed" ? { ...payload as object, note: "The gate is Erased by a van." } : payload)));
      expect([...changed].sort()).toEqual([`event_architect_runs:${made.runId}`, ...layouts.map((layout) => `event_architect_candidates:${layout.id}`),
        `event_mission_events:${entries[2]?.id ?? ""}`].sort());
      throw undone;
    })).rejects.toBe(undone);
    expect(await rowsOf(v)).toEqual(rows);
  });

  it("with no names nothing is read or changed", async () => {
    const nothingToRead = new Proxy({}, { get: (_tx, property) => { throw new Error(`Read: ${String(property)}`); } }) as PeopleTx;
    const unasked = (): Promise<readonly string[]> => { throw new Error("Reworded"); };
    const v = await venueIn(pool, "erasure, a kept person's old enquiry");
    const jean = await somebody(v, NAME);
    expect(await eraseFromCopies(nothingToRead, { venueId: v.venueId, names: [], eventIds: [jean.eventId], layoutIds: [jean.brief.configId], accountIds: [] }, unasked)).toEqual([]);

    // The nightly pass's step for somebody the venue keeps: the enquiry goes, and their name stays where it stands.
    const before = await rowsOf(v);
    for (const [table, count] of Object.entries(countsOf(before))) expect(count, table).toBeGreaterThan(0);
    const removed = await db.transaction(async (tx) => {
      const lock = await lockPerson(tx, v.venueId, jean.personId);
      if (lock.state !== "live") throw new Error("The person is not live");
      const { ids, enquiries: [enquiry] } = await findPersonRecords(tx, lock.row);
      if (enquiry === undefined) throw new Error("The person has no enquiry");
      return removeEnquiryRecords(tx, await findEnquiryRecords(tx, enquiry, { reword: false, writers: ids, lock: false }));
    });
    expect(removed.enquiries).toBe(1);
    // Her household says which enquiry it was made from: that link goes with the enquiry, and nothing else does.
    const left = JSON.stringify(before).replaceAll(`"source_enquiry_id":"${jean.enquiryId}"`, '"source_enquiry_id":null');
    expect(await rowsOf(v)).toEqual(JSON.parse(left));
  });

  it("a payload its schema does not know is reworded where its words stand, and the erasure completes", async () => {
    const v = await venueIn(pool, "erasure, payloads of another shape");
    const jean = await somebody(v, NAME);
    const [layout] = jean.comparison.layouts;
    await pool.query(`UPDATE event_mission_events SET payload = payload || '{"weather": {"rain": ["TEST ONLY light"]}}'::jsonb
      WHERE mission_id = $1 AND kind = 'incident_updated'`, [jean.mission.id]);
    await pool.query("UPDATE event_architect_candidates SET payload = payload #- '{snapshot,eventMetadata}' WHERE id = $1", [layout?.candidateId]);
    const payloads: readonly Table[] = ["event_mission_events", "event_architect_runs", "event_architect_candidates"];
    const before = await rowsOf(v, payloads);
    const entry = (await entriesOf(jean.mission)).find((step) => step.kind === "incident_updated")?.payload;
    const stored = before[`event_architect_candidates:${layout?.candidateId ?? ""}`]?.["payload"];
    expect([EventMissionEventPayloadSchema.safeParse(entry).success, EventArchitectCandidateSchema.safeParse(stored).success]).toEqual([false, false]);
    expect([at(entry, "incident.title"), at(stored, "snapshot.layoutName")]).toEqual([expect.stringContaining(NAME), expect.stringContaining(NAME)]);

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await rowsOf(v, payloads)).toEqual(reworded(before));
  });

  it("an enquiry that belongs to nobody takes the name out of the same places when it is removed", async () => {
    const v = await venueIn(pool, "erasure, an enquiry of nobody");
    const enquiryId = randomUUID(), eventId = randomUUID();
    const startsAt = "2028-02-01T18:00:00Z", endsAt = "2028-02-01T23:00:00Z";
    await pool.query(`INSERT INTO enquiries (id, venue_id, space_id, state, name, email, event_type)
      VALUES ($1, $2, $3, 'under_review', $4, $5, 'wedding')`, [enquiryId, v.venueId, v.rooms.hall, NAME, `${enquiryId}@example.test`]);
    await pool.query("INSERT INTO events (id, venue_id, name, client_name, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5, $6)",
      [eventId, v.venueId, `Wedding — ${NAME}`, NAME, startsAt, endsAt]);
    // A date they asked for and gave up: the hold that ties the event to the enquiry.
    await pool.query(`INSERT INTO bookings (venue_id, space_id, event_id, enquiry_id, kind, status, title, starts_at, ends_at, rank, decision_at, next_action, next_action_due_at, owner_user_id)
      VALUES ($1, $2, $3, $4, 'hold', 'released', 'TEST ONLY hold', $5, $6, 1, $6, 'TEST ONLY ring back', $5, $7)`, [v.venueId, v.rooms.hall, eventId, enquiryId, startsAt, endsAt, v.admin.id]);
    const made = await copiesFor(v, eventId, NAME);
    const before = await rowsOf(v);
    for (const [table, count] of Object.entries(countsOf(before))) if (table !== "client_accounts") expect(count, table).toBeGreaterThan(0);

    const removed = await db.transaction(async (tx) => {
      const [enquiry] = await tx.select(ENQUIRY_FIELDS).from(schema.enquiries).where(eq(schema.enquiries.id, enquiryId));
      if (enquiry === undefined) throw new Error("No enquiry");
      const records = await findEnquiryRecords(tx, enquiry, { reword: true });
      expect(await keptRecord(tx, records)).toBeNull();
      return removeEnquiryRecords(tx, records);
    });
    expect(removed.enquiries).toBe(1);
    expect(await rowsOf(v)).toEqual(reworded(before));
    for (const page of pagesOf(made)) await opensWithout(v, page);
    expect(at((await made.brief.compile()).json(), "created")).toBe(false);
  });
});
