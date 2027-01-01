import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LightMyRequestResponse } from "fastify";
import {
  EventInstructionsSchema, HallkeeperSheetV2Schema, ProposalVersionPayloadSchema, PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, SETUP_PHASES,
  emptyDietarySummary, emptyEventInstructions, proposalVersionPayloadDigest,
} from "@omnitwin/types";
import { StoredPlanDocumentV1Schema, type StoredPlanDocumentV1, type StoredPlanPiece } from "@omnitwin/types/plan-document";
import { planStoredContentDigest } from "@omnitwin/types/plan-held";
import { projectPlanDocument } from "@omnitwin/types/plan-projection";
import * as schema from "../db/schema.js";
import { mergeInstructions, settledInstructions } from "../lib/event-instructions-merge.js";
import { PLAN_ROWS_WRITER_SETTING } from "../lib/plan-rows-guard.js";
import { peopleRoutes } from "../routes/people.js";
import { guestLeadLockKey } from "../services/guest-lead-lock.js";
import { eraseFoundPerson, findPersonRecords } from "../services/people-erasure.js";
import { lockPerson } from "../services/people-records.js";
import { makePlanLink } from "../services/plan-share-links.js";
import { generatePlanViewToken, resolvePlanViewToken } from "../services/plan-view-links.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { plantDocumentPlan, withDocumentPlans } from "./helpers/document-plan.js";
import { openPeopleFixture, PLATFORM_TARGET, type PeopleFixture, type PeopleFixtureUser } from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// Erasing a person and the plans that name them (T-993), on the migrated
// disposable database: a plan kept as one document beside a plan kept as
// rows, and the count a plan keeps of the times words were taken out of it.
// The row guard, the plan's count and the row locks a save and an erasure
// meet at are database behaviour a mock cannot prove. Whether a plan's rows
// are still what its stored document says is asked of the nightly check
// itself (verifyPlanProjections); what the rewording does to each text is in
// people-erasure-plan.test.ts, which needs no database. Then the plans that a
// person made under an account of their own, which no enquiry, proposal or
// event leads to (T-1098).
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

function only<T>(rows: readonly T[], what: string): T {
  const [row] = rows;
  if (row === undefined) throw new Error(`The fixture wrote no ${what}`);
  return row;
}

/** A person of the fixture's venue, with the address their enquiries come from. */
interface Person {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

/** A save's copy of a plan: the count it was read at, the label it holds for one piece, and for a plan kept as one document that document, with the same label. */
interface SaveCopy {
  readonly readAt: number;
  readonly pieceId: string;
  readonly label: string;
  readonly stored?: StoredPlanDocumentV1;
}

// Thirty seconds a case: an erasure reads and locks a dozen tables, and a case
// with two connections in flight waits on several locks in turn.
describe.skipIf(PLATFORM_TARGET === undefined)("erasing a person and the plans that name them, on the migrated disposable database", { timeout: 30_000 }, () => {
  let f: PeopleFixture;
  let spaceId: string;
  const assetId = randomUUID();
  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      await server.register(peopleRoutes, { db, prefix: "/people" });
    });
    const room = { id: randomUUID(), venueId: f.venueId, name: "TEST ONLY Saloon", slug: `saloon-${randomUUID()}`,
      widthM: "8", lengthM: "12", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }, { x: 0, y: 12 }] };
    await f.db.insert(schema.spaces).values(room);
    spaceId = room.id;
    await f.db.insert(schema.assetDefinitions).values({ id: assetId, name: "TEST ONLY round", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" });
  }, 120_000);
  // The fixture removes its venues' people, enquiries and rooms; the rows this
  // file adds beside them go first, and the venue-less ones by key.
  const leadEmails: string[] = [];
  const peopleIds: string[] = [];
  // The plans the nightly check reads: it writes an audit row for one that differs.
  const planIds: string[] = [];
  // The sign-in accounts the cases make: their plans go first, by their venues.
  const accountIds: string[] = [];
  // The connection that looks for statements waiting on a lock; opened by the first case that needs it.
  let watcher: Client | undefined;
  afterAll(async () => {
    if (f !== undefined) {
      for (const table of ["proposals", "configurations"]) {
        await f.pool.query(`DELETE FROM ${table} WHERE venue_id = ANY($1::uuid[])`, [[f.venueId, f.otherVenueId]]);
      }
      await f.pool.query("DELETE FROM guest_leads WHERE email = ANY($1::text[])", [leadEmails]);
      await f.pool.query("DELETE FROM general_audit_log WHERE target_id = ANY($1::text[])", [[...peopleIds, ...planIds]]);
      await f.pool.query("DELETE FROM general_audit_log WHERE actor_user_id = ANY($1::uuid[])", [Object.values(f.users)]);
      await f.pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [accountIds]);
    }
    await watcher?.end();
    await f?.close();
  });

  function post(url: string, who: PeopleFixtureUser, payload: object = {}): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "POST", url, headers: f.bearer(who), payload });
  }

  async function count(sql: string, params: unknown[]): Promise<number> {
    const { rows } = await f.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, params);
    return rows[0]?.n ?? -1;
  }

  async function value(sql: string, params: unknown[]): Promise<unknown> {
    const { rows } = await f.pool.query<{ value: unknown }>(sql, params);
    return rows[0]?.value;
  }

  /** A person in the People Book. Each case erases one of its own, by a name
   *  no other case uses: an erasure takes a name out of the texts it finds. */
  async function person(name: string): Promise<Person> {
    const email = `${name.toLowerCase().replace(/[^a-z]+/gu, ".")}-${randomUUID().slice(0, 8)}@example.test`;
    const id = await f.addPerson({ name, emails: [email] });
    peopleIds.push(id);
    leadEmails.push(email);
    return { id, name, email };
  }

  /** Makes a plan theirs, as the desk does: a proposal for an enquiry of
   *  theirs goes out with it. A plan kept as one document is tied through a
   *  proposal only, which lets go of a plan that is deleted. */
  async function theirs(who: Person, planId: string): Promise<void> {
    const asked = only(await f.db.insert(schema.enquiries).values({ venueId: f.venueId, spaceId, name: who.name, guestName: who.name,
      email: who.email, guestEmail: who.email, contactId: who.id }).returning({ id: schema.enquiries.id }), "enquiry").id;
    await f.db.insert(schema.proposals).values({ venueId: f.venueId, enquiryId: asked, title: "TEST ONLY proposal", configurationId: planId });
  }

  /** A plan kept as rows, theirs. Planner instructions when given (configurations.metadata). */
  async function rowPlan(who: Person, name = "TEST ONLY plan", instructions?: Record<string, unknown>): Promise<string> {
    const id = only(await f.db.insert(schema.configurations).values({ venueId: f.venueId, spaceId, name, layoutStyle: "dinner-rounds",
      ...(instructions === undefined ? {} : { metadata: { instructions } }) }).returning({ id: schema.configurations.id }), "plan").id;
    await theirs(who, id);
    return id;
  }

  /** A piece on a plan kept as rows. */
  async function piece(planId: string, metadata: Record<string, unknown>): Promise<string> {
    return only(await f.db.insert(schema.placedObjects).values({ configurationId: planId, assetDefinitionId: assetId,
      positionX: "1", positionY: "0", positionZ: "1", coordinateWriteToken: randomUUID(), metadata })
      .returning({ id: schema.placedObjects.id }), "piece").id;
  }

  /** Where a piece of a stored document stands, and what it is. */
  const PLACED = { assetDefinitionId: assetId, positionX: 1, positionY: 0, positionZ: 1, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 };
  const standing = (more: Partial<StoredPlanPiece> = {}): StoredPlanPiece => ({ id: randomUUID(), ...PLACED, ...more });

  /** A stored document of these pieces, read by its own schema, so no case stands on one the server could not keep. */
  const documentOf = (...pieces: readonly StoredPlanPiece[]): StoredPlanDocumentV1 => StoredPlanDocumentV1Schema.parse({
    schema: "plan-document.v1", frame: "real_m_v1", room: { pieces, tableSets: null }, rigidGroups: null, counts: { plannedGuests: 40 }, brief: null,
  });

  /** A plan kept as that document, theirs, as the document's writer leaves
   *  it: the document with its digest, and the rows it is laid on. Only
   *  inside withDocumentPlans, whose plans are the only ones the nightly
   *  check then finds. */
  async function storedPlan(who: Person, stored: StoredPlanDocumentV1, notes?: ReadonlyMap<string, string>): Promise<string> {
    const id = randomUUID();
    await plantDocumentPlan(f.pool, { id, venueId: f.venueId, spaceId, ownerId: f.users.manager, isPublicPreview: false, stored, ...(notes === undefined ? {} : { notes }) });
    planIds.push(id);
    await theirs(who, id);
    return id;
  }

  /** The stored document's own row, with its time as text. */
  async function storedRow(planId: string) {
    const { rows } = await f.pool.query<{ schema: string; document: unknown; digest: string; updatedAt: string; updatedBy: string | null }>(
      `SELECT schema, document, content_digest AS digest, updated_at::text AS "updatedAt", updated_by AS "updatedBy" FROM plan_documents WHERE configuration_id = $1`, [planId]);
    return only(rows, "stored document");
  }

  /** The details of a plan's rows, by the piece they are of. */
  async function detailsOf(planId: string): Promise<Record<string, unknown>> {
    const { rows } = await f.pool.query<{ id: string; metadata: unknown }>("SELECT id, metadata FROM placed_objects WHERE configuration_id = $1", [planId]);
    return Object.fromEntries(rows.map((row) => [row.id, row.metadata]));
  }

  /** A text of exactly that many characters which starts with the name, and the same text once the name is out: longer, where the name is shorter than the word left for it. */
  const filled = (name: string, length: number): string => `${name} ${"x".repeat(length - name.length - 1)}`;
  const without = (text: string, name: string): string => text.replace(name, "Erased");

  /** A plan kept as one document, with one piece among its rows. Only inside
   *  withDocumentPlans, which removes it. Its document is JSON that is no
   *  document of this version, and names nobody unless the case gives it; its
   *  rows are written as the document's writer does. */
  async function documentPlan(pieceMetadata: Record<string, unknown>, document?: Record<string, unknown>): Promise<{ id: string; pieceId: string }> {
    const id = randomUUID();
    const pieceId = randomUUID();
    const client = await f.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config($1, 'document', true)", [PLAN_ROWS_WRITER_SETTING]);
      await client.query(
        `INSERT INTO configurations (id, venue_id, space_id, user_id, name, layout_style, is_public_preview, visibility, guest_count, plan_format)
         VALUES ($1, $2, $3, NULL, 'TEST ONLY document plan', 'custom', false, 'private', 0, 2)`, [id, f.venueId, spaceId]);
      await client.query("INSERT INTO plan_documents (configuration_id, schema, document, content_digest) VALUES ($1, $2, $3::jsonb, $4)",
        [id, "test-only", JSON.stringify(document ?? { pieces: [{ id: pieceId }] }), "c".repeat(64)]);
      await client.query(
        `INSERT INTO placed_objects (id, configuration_id, asset_definition_id, position_x, position_y, position_z, coordinate_write_token, metadata)
         VALUES ($1, $2, $3, 1, 0, 1, gen_random_uuid(), $4::jsonb)`, [pieceId, id, assetId, JSON.stringify(pieceMetadata)]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    return { id, pieceId };
  }

  /** What the plan's own row holds of its revision, its times and its counts. */
  async function planRow(planId: string) {
    const { rows } = await f.pool.query<{ revision: number; removals: number; notesRemovedAt: number; updatedAt: string }>(
      `SELECT revision, removals, notes_removed_at AS "notesRemovedAt", updated_at::text AS "updatedAt" FROM configurations WHERE id = $1`, [planId]);
    return only(rows, "plan");
  }

  /** Every copy of the plan an erasure rewords, as one text: its own row, its pieces, its stored document, its history and its sheets. */
  async function everyCopy(planId: string): Promise<string> {
    return String(await value(
      `SELECT coalesce((SELECT name || ' ' || coalesce(metadata::text, '') FROM configurations WHERE id = $1), '')
        || coalesce((SELECT string_agg(metadata::text, ' ') FROM placed_objects WHERE configuration_id = $1), '')
        || coalesce((SELECT document::text FROM plan_documents WHERE configuration_id = $1), '')
        || coalesce((SELECT string_agg(payload::text, ' ') FROM configuration_layout_revisions WHERE configuration_id = $1), '')
        || coalesce((SELECT string_agg(payload::text, ' ') FROM configuration_sheet_snapshots WHERE configuration_id = $1), '') AS value`, [planId]));
  }

  // The lock polls and the cases' other connections are clients of their own,
  // never the fixture's pool of four, which an erasure can fill while it waits.
  async function connected(): Promise<Client> {
    if (PLATFORM_TARGET === undefined) throw new Error("No platform database");
    const client = new Client({ connectionString: PLATFORM_TARGET });
    await client.connect();
    return client;
  }

  /** Waits until at least one statement like the pattern (ILIKE) waits on a lock. */
  async function waitForStatement(pattern: string, what: string): Promise<void> {
    watcher ??= await connected();
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await watcher.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1`,
        [pattern]);
      if ((rows[0]?.n ?? 0) >= 1) return;
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
    const { rows: waiting } = await watcher.query<{ query: string }>(
      "SELECT left(query, 160) AS query FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
    throw new Error(`Nothing waited on a lock: ${what}; waiting instead: ${waiting.map((row) => row.query).join(" | ") || "nothing"}`);
  }

  /** Keeps a request or statement a case starts, so the case's finally can
   *  let it settle once the holder lets go: a case that fails mid-wait leaves
   *  nothing running into the next. */
  function kept<T>(inFlight: Promise<unknown>[], promise: Promise<T>): Promise<T> {
    inFlight.push(promise.catch(() => undefined));
    return promise;
  }

  // A save that reads the plan's count, as a save of a plan kept as one
  // document will: it takes the plan's row, and when the count there is not
  // the one its copy was read at, words have been taken out since, so it
  // writes nothing and says so. These statements stand in for that save until
  // the route that makes it exists.

  /** The save takes the plan's row; the count it finds there. */
  async function saveBegins(save: Client, planId: string): Promise<number> {
    await save.query("BEGIN");
    const { rows } = await save.query<{ removals: number }>("select removals from configurations where id = $1 for update", [planId]);
    return only(rows, "plan").removals;
  }

  /** The save writes its copy: the plan's next revision, the label on the piece, the stored document when the copy has one, and a history entry that holds the label. */
  async function saveWrites(save: Client, planId: string, copy: SaveCopy): Promise<void> {
    const advanced = await save.query<{ revision: number }>(
      "UPDATE configurations SET revision = revision + 1, updated_at = now() WHERE id = $1 RETURNING revision", [planId]);
    await save.query("SELECT set_config($1, 'document', true)", [PLAN_ROWS_WRITER_SETTING]);
    await save.query("UPDATE placed_objects SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('displayLabel', $2::text) WHERE id = $1",
      [copy.pieceId, copy.label]);
    if (copy.stored !== undefined) {
      await save.query("UPDATE plan_documents SET document = $2::jsonb, content_digest = $3, updated_at = now() WHERE configuration_id = $1",
        [planId, JSON.stringify(copy.stored), planStoredContentDigest(copy.stored)]);
    }
    await save.query("INSERT INTO configuration_layout_revisions (configuration_id, revision, source, payload) VALUES ($1, $2, 'authenticated_batch', $3::jsonb)",
      [planId, only(advanced.rows, "advanced plan").revision, JSON.stringify({ objects: [{ id: copy.pieceId, metadata: { displayLabel: copy.label } }] })]);
  }

  /** The save ends: refused when the count moved since its copy was read, else written and committed. */
  async function saveEnds(save: Client, planId: string, copy: SaveCopy, found: number): Promise<"WORDS_REMOVED" | "saved"> {
    if (found !== copy.readAt) {
      await save.query("ROLLBACK");
      return "WORDS_REMOVED";
    }
    await saveWrites(save, planId, copy);
    await save.query("COMMIT");
    return "saved";
  }

  it("rewords a piece of a plan kept as one document when the person it names is erased", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Morag Docpiece");
      const plan = await documentPlan({ displayLabel: "Table for Morag Docpiece" });
      await theirs(who, plan.id);
      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
      expect(await value("SELECT metadata AS value FROM placed_objects WHERE id = $1", [plan.pieceId])).toEqual({ displayLabel: "Table for Erased" });
    });
  });

  it("writes no stored document for a plan kept as rows", async () => {
    const who = await person("Fergus Rowplan");
    const plan = await rowPlan(who);
    const table = await piece(plan, { displayLabel: "Table for Fergus Rowplan" });
    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await value("SELECT metadata AS value FROM placed_objects WHERE id = $1", [table])).toEqual({ displayLabel: "Table for Erased" });
    expect(await count("plan_documents WHERE configuration_id = $1", [plan])).toBe(0);
  });

  it("counts one removal on each plan an erasure changed, however many of its copies changed, and none on a plan it left alone", async () => {
    const who = await person("Ailsa Counted");
    // Named in a piece, a history entry and an issued sheet at once.
    const everywhere = await rowPlan(who);
    const table = await piece(everywhere, { displayLabel: "Table for Ailsa Counted" });
    await f.db.insert(schema.configurationLayoutRevisions).values({ configurationId: everywhere, revision: 1, source: "authenticated_batch",
      payload: { objects: [{ id: table, metadata: { displayLabel: "Table for Ailsa Counted" } }] } });
    await f.db.insert(schema.configurationSheetSnapshots).values({ configurationId: everywhere, version: 1, sourceHash: "3".repeat(64),
      payload: { config: { name: "TEST ONLY plan" }, floorPlan: { objects: [{ objectId: table, label: "Table for Ailsa Counted" }] } } });
    // Named only in an issued sheet.
    const sheetOnly = await rowPlan(who);
    await f.db.insert(schema.configurationSheetSnapshots).values({ configurationId: sheetOnly, version: 1, sourceHash: "4".repeat(64),
      payload: { config: { name: "TEST ONLY plan" }, instructions: { dayOfContact: null, specialInstructions: "Ailsa Counted arrives at six", accessNotes: "" } } });
    // Named only in a history entry: the piece has been relabelled since.
    const historyOnly = await rowPlan(who);
    const relabelled = await piece(historyOnly, { displayLabel: "Table 3" });
    await f.db.insert(schema.configurationLayoutRevisions).values({ configurationId: historyOnly, revision: 1, source: "authenticated_batch",
      payload: { objects: [{ id: relabelled, metadata: { displayLabel: "Table for Ailsa Counted" } }] } });
    // Its own name holds theirs.
    const named = await rowPlan(who, "TEST ONLY dinner for Ailsa Counted");
    // Only its day-of contact is them.
    const contact = await rowPlan(who, "TEST ONLY plan",
      { dayOfContact: { name: "Ailsa Counted", role: "", phone: "", email: "" }, specialInstructions: "", accessNotes: "" });
    // Theirs, and names them nowhere.
    const untouched = await rowPlan(who);
    await piece(untouched, { displayLabel: "Table 9" });
    const changed = [everywhere, sheetOnly, historyOnly, named, contact];
    const before = new Map<string, Awaited<ReturnType<typeof planRow>>>();
    for (const id of [...changed, untouched]) before.set(id, await planRow(id));

    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);

    for (const id of changed) {
      const was = before.get(id);
      if (was === undefined) throw new Error("plan fixture missing");
      // One removal, whatever the number of copies changed; the revision, the plan's time and the note pass's mark stay.
      expect(await planRow(id)).toEqual({ ...was, removals: was.removals + 1 });
      expect(await everyCopy(id)).not.toContain("Counted");
    }
    expect(await planRow(untouched)).toEqual(before.get(untouched));
  });

  it("counts one removal on a plan kept as one document when an erasure rewords one of its pieces", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Rhona Doccount");
      const plan = await documentPlan({ displayLabel: "Table for Rhona Doccount" });
      await theirs(who, plan.id);
      const before = await planRow(plan.id);
      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
      expect(await planRow(plan.id)).toEqual({ ...before, removals: before.removals + 1 });
    });
  });

  it("takes a person's name out of a plan's stored document and its rows, which still say the same, and counts one removal", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Morag Storedplan");
      const table = standing({ label: "Table for Morag Storedplan", chairStyle: "Morag Storedplan's own", centerpiece: "Flowers from Morag Storedplan" });
      const gifts = standing({ label: "Gifts" });
      const plan = await storedPlan(who, documentOf(table, gifts), new Map([[table.id, "Morag Storedplan sits by the door"]]));
      const before = { plan: await planRow(plan), document: await storedRow(plan) };

      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);

      const after = await storedRow(plan);
      const expected = documentOf({ ...table, label: "Table for Erased", chairStyle: "Erased's own", centerpiece: "Flowers from Erased" }, gifts);
      expect(StoredPlanDocumentV1Schema.parse(after.document)).toEqual(expected);
      // Its digest is the reworded document's. When it was saved, and by whom, stay: an erasure is not a save.
      expect(before.document.updatedBy).toBe(f.users.manager);
      expect(after).toEqual({ ...before.document, document: expected, digest: planStoredContentDigest(expected) });
      expect(after.digest).not.toBe(before.document.digest);
      expect(await detailsOf(plan)).toEqual({
        [table.id]: { displayLabel: "Table for Erased", chairStyle: "Erased's own", centerpiece: "Flowers from Erased", notes: "Erased sits by the door" },
        [gifts.id]: { displayLabel: "Gifts" },
      });
      expect(await everyCopy(plan)).not.toContain("Storedplan");
      expect(await planRow(plan)).toEqual({ ...before.plan, removals: before.plan.removals + 1 });
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("takes the name out of what a stored document keeps for other services, at any depth, on a piece and on what is stacked on it", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Iona Keptwords");
      const bottom = standing({ label: "Top table", carried: { seating: { host: { name: "Iona Keptwords" }, guests: ["Iona Keptwords's aunt", "Isla Brown"] }, groupId: "Family of Iona Keptwords" } });
      const above = { id: randomUUID(), ...PLACED, carried: { storedBy: { asked: { by: "Iona Keptwords" } } } };
      const plan = await storedPlan(who, documentOf({ ...bottom, stacked: [above] }));

      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);

      const stored = StoredPlanDocumentV1Schema.parse((await storedRow(plan)).document);
      expect(stored).toEqual(documentOf({ ...bottom,
        carried: { seating: { host: { name: "Erased" }, guests: ["Erased's aunt", "Isla Brown"] }, groupId: "Family of Erased" },
        stacked: [{ ...above, carried: { storedBy: { asked: { by: "Erased" } } } }] }));
      expect(await everyCopy(plan)).not.toContain("Keptwords");
      // What the next save of this document would lay on the rows is what stands on them now.
      expect(await detailsOf(plan)).toEqual(Object.fromEntries(projectPlanDocument(stored).map((row) => [row.id, row.metadata])));
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("keeps each text of a stored document and of its rows within its length when the word left for a name is longer than the name", async () => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Jo Li";
      const who = await person(name);
      const table = standing({ label: filled(name, 80), chairStyle: filled(name, 40), centerpiece: filled(name, 80) });
      const plan = await storedPlan(who, documentOf(table), new Map([[table.id, filled(name, 500)]]));

      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);

      const cut = { label: without(filled(name, 80), name).slice(0, 80), chairStyle: without(filled(name, 40), name).slice(0, 40), centerpiece: without(filled(name, 80), name).slice(0, 80) };
      // The schema takes no label of 81 characters: the document can still be read.
      expect(StoredPlanDocumentV1Schema.parse((await storedRow(plan)).document)).toEqual(documentOf({ ...table, ...cut }));
      expect(await detailsOf(plan)).toEqual({ [table.id]: { displayLabel: cut.label, chairStyle: cut.chairStyle, centerpiece: cut.centerpiece,
        notes: without(filled(name, 500), name).slice(0, 500) } });
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("rewords a text no document can hold on the row and in what the document keeps of it alike, and cuts neither", async () => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Bo Ek";
      const who = await person(name);
      const table = standing({ carried: { chairStyle: filled(name, 60), displayLabel: filled(name, 81) } });
      const plan = await storedPlan(who, documentOf(table));

      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);

      const kept = { chairStyle: without(filled(name, 60), name), displayLabel: without(filled(name, 81), name) };
      expect(StoredPlanDocumentV1Schema.parse((await storedRow(plan)).document)).toEqual(documentOf({ ...table, carried: kept }));
      expect(await detailsOf(plan)).toEqual({ [table.id]: kept });
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("keeps a text of a plan kept as rows within its length, and one that was over it already whole", async () => {
    const name = "Al Wu";
    const who = await person(name);
    const plan = await rowPlan(who);
    const fits = await piece(plan, { displayLabel: filled(name, 80), chairStyle: filled(name, 40), centerpiece: filled(name, 80), notes: filled(name, 500) });
    const over = await piece(plan, { displayLabel: filled(name, 81), chairStyle: filled(name, 41), centerpiece: filled(name, 81), notes: filled(name, 501) });
    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await detailsOf(plan)).toEqual({
      [fits]: { displayLabel: without(filled(name, 80), name).slice(0, 80), chairStyle: without(filled(name, 40), name).slice(0, 40),
        centerpiece: without(filled(name, 80), name).slice(0, 80), notes: without(filled(name, 500), name).slice(0, 500) },
      [over]: { displayLabel: without(filled(name, 81), name), chairStyle: without(filled(name, 41), name),
        centerpiece: without(filled(name, 81), name), notes: without(filled(name, 501), name) },
    });
  });

  it("leaves Event details, a sheet and a proposal that can still be read, so a save from a copy opened before keeps another guest's allergy", async () => {
    const name = "Li Na";
    const who = await person(name);
    const opened = EventInstructionsSchema.parse({
      ...emptyEventInstructions(), specialInstructions: filled(name, 4000),
      dayOfContact: { name: "Anna Reid", role: "Planner", phone: "0141 496 0000", email: "anna@example.test" },
      dietary: { ...emptyDietarySummary(), otherAllergies: "One guest, shellfish, severe." },
    });
    const plan = await rowPlan(who, "TEST ONLY plan", opened);
    const sheet = HallkeeperSheetV2Schema.parse({
      config: { id: plan, name: "TEST ONLY plan", guestCount: 40, layoutStyle: "dinner-rounds" }, venue: { name: "TEST ONLY hall", address: "TEST ONLY street" },
      space: { name: "TEST ONLY Saloon", widthM: 8, lengthM: 12, heightM: 4 }, timing: null, instructions: opened,
      // A row carries the piece's own label: a text the sheet alone has.
      phases: [{ phase: SETUP_PHASES[0], zones: [{ zone: "Centre", rows: [{ key: "round", name: "Round", category: "table", qty: 1, afterDepth: 0, isAccessory: false, labels: [filled(name, 80)] }] }] }],
      totals: { entries: [], totalRows: 1, totalItems: 1 },
      diagramUrl: null, webViewUrl: "https://example.test/hallkeeper", generatedAt: "2026-12-01T10:00:00.000Z", approval: null,
    });
    await f.db.insert(schema.configurationSheetSnapshots).values({ configurationId: plan, version: 1, sourceHash: "5".repeat(64), payload: sheet });
    const proposalId = String(await value("SELECT id AS value FROM proposals WHERE configuration_id = $1", [plan]));
    const version = ProposalVersionPayloadSchema.parse({ schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: filled(name, 200), clientMessage: filled(name, 4000),
      configurationId: null, layoutRevision: null, capacityNote: null, quote: null });
    await f.db.insert(schema.proposalVersions).values({ proposalId, version: 1, payload: version, sourceHash: proposalVersionPayloadDigest(version), createdBy: f.users.manager });

    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);

    const cut = without(filled(name, 4000), name).slice(0, 4000);
    const stored = await value("SELECT metadata -> 'instructions' AS value FROM configurations WHERE id = $1", [plan]);
    expect(EventInstructionsSchema.parse(stored)).toEqual({ ...opened, specialInstructions: cut });
    // A colleague had these open since before, and saves one line of their own: what the save route merges it onto still has the rest.
    const merged = mergeInstructions(opened, { ...opened, accessNotes: "South door." }, settledInstructions(stored));
    if (merged.kind !== "merged") throw new Error("the save met a change it did not make");
    expect(merged.instructions).toMatchObject({ ...opened, specialInstructions: cut, accessNotes: "South door." });
    // The hallkeeper's sheet and the client's proposal open too.
    const frozen = HallkeeperSheetV2Schema.parse(await value("SELECT payload AS value FROM configuration_sheet_snapshots WHERE configuration_id = $1", [plan]));
    expect(frozen.instructions).toEqual({ ...opened, specialInstructions: cut });
    expect(frozen.phases[0]?.zones[0]?.rows[0]?.labels).toEqual([without(filled(name, 80), name).slice(0, 80)]);
    const shown = ProposalVersionPayloadSchema.parse(await value("SELECT payload AS value FROM proposal_versions WHERE proposal_id = $1", [proposalId]));
    expect(shown).toMatchObject({ title: without(filled(name, 200), name).slice(0, 200), clientMessage: cut });
    expect(await value("SELECT source_hash AS value FROM proposal_versions WHERE proposal_id = $1", [proposalId])).toBe(proposalVersionPayloadDigest(shown));
    expect(await everyCopy(plan)).not.toContain(name);
  });

  it("leaves another person's address that ends with theirs, in Event details as elsewhere", async () => {
    const who = await person("Una Endaddress");
    const anna = { name: "Anna Reid", role: "Planner", phone: "0141 496 0000", email: `anna.${who.email}` };
    const plan = await rowPlan(who, "TEST ONLY plan", { ...emptyEventInstructions(), dayOfContact: anna, specialInstructions: `Ring ${anna.email}, not ${who.email}.` });
    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(EventInstructionsSchema.parse(await value("SELECT metadata -> 'instructions' AS value FROM configurations WHERE id = $1", [plan])))
      .toMatchObject({ dayOfContact: anna, specialInstructions: `Ring ${anna.email}, not Erased.` });
  });

  it("rewords and counts a plan that names a person only in its stored document", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Kirsty Onlystored");
      const table = standing({ label: "Table for Kirsty Onlystored" });
      const plan = await storedPlan(who, documentOf(table));
      // Its row has lost the name already, as an erasure that knew nothing of stored documents would have left it.
      const client = await connected();
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config($1, 'erasure', true)", [PLAN_ROWS_WRITER_SETTING]);
        await client.query("UPDATE placed_objects SET metadata = $2::jsonb WHERE id = $1", [table.id, JSON.stringify({ displayLabel: "Table for Erased" })]);
        await client.query("COMMIT");
      } finally {
        await client.query("ROLLBACK").catch(() => undefined);
        await client.end();
      }
      const before = await planRow(plan);
      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
      expect(await everyCopy(plan)).not.toContain("Onlystored");
      expect(await planRow(plan)).toEqual({ ...before, removals: before.removals + 1 });
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("rewords a stored document that cannot be read, leaves its digest, and counts its plan", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Torquil Unreadable");
      const later = (name: string): Record<string, unknown> => ({ schema: "plan-document.v2",
        room: { pieces: [{ label: `Table for ${name}`, said: [{ by: name }, `${name} arrives at six`, 4] }], note: `${"x".repeat(90)} ${name}` } });
      const plan = await documentPlan({ displayLabel: "Table for Torquil Unreadable" }, later("Torquil Unreadable"));
      await theirs(who, plan.id);
      const before = { plan: await planRow(plan.id), document: await storedRow(plan.id) };
      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
      // Every text at every depth, whatever its length, and nothing else of the row: not its digest, its time or who saved it.
      expect(await storedRow(plan.id)).toEqual({ ...before.document, document: later("Erased") });
      expect(await detailsOf(plan.id)).toEqual({ [plan.pieceId]: { displayLabel: "Table for Erased" } });
      expect(await planRow(plan.id)).toEqual({ ...before.plan, removals: before.plan.removals + 1 });
    });
  });

  it("takes a person's name out of what a plan is for, where nothing else of the plan names them, and leaves the day and the hours", async () => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Ishbel Eventname";
      const who = await person(name);
      const activity = { room: "grand-hall", fold: 0, setup: "", finish: "", layout: "", guests: "", covers: "", coversReview: false } as const;
      const brief = (title: string, use: string): StoredPlanDocumentV1["brief"] => ({
        title, date: "2027-01-23", guests: "96", exclusive: false,
        schedule: [{ ...activity, key: "4b0c6f0e-2a53-4a6e-9d11-6b7f1f6c2a01", use, time: "19:00" }, { ...activity, key: "4b0c6f0e-2a53-4a6e-9d11-6b7f1f6c2a02", use: "Dancing", time: "21:00" }],
      });
      const table = standing({ label: "Top table" });
      const plan = await storedPlan(who, { ...documentOf(table), brief: brief(`${name}'s 60th birthday`, `Toast by ${name}`) });
      const before = await planRow(plan);

      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);

      const expected = { ...documentOf(table), brief: brief("Erased's 60th birthday", "Toast by Erased") };
      const after = await storedRow(plan);
      expect(StoredPlanDocumentV1Schema.parse(after.document)).toEqual(expected);
      expect(after.digest).toBe(planStoredContentDigest(expected));
      expect(await everyCopy(plan)).not.toContain("Eventname");
      expect(await planRow(plan)).toEqual({ ...before, removals: before.removals + 1 });
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("rewords the stored document a history entry holds, which can still be read, and the entry's rows with it", async () => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Ty Oh";
      const who = await person(name);
      const table = standing({ label: filled(name, 80), carried: { host: name } });
      // The plan has moved on since: only its history names them.
      const plan = await storedPlan(who, documentOf(standing({ label: "Gifts" })));
      const before = await planRow(plan);
      const payload = { document: documentOf(table), objects: [{ id: table.id, metadata: { notes: `${name} sits by the door` } }] };
      await f.db.insert(schema.configurationLayoutRevisions).values({ configurationId: plan, revision: 1, source: "authenticated_batch", payload });

      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);

      const expected = documentOf({ ...table, label: without(filled(name, 80), name).slice(0, 80), carried: { host: "Erased" } });
      expect(await value("SELECT payload AS value FROM configuration_layout_revisions WHERE configuration_id = $1", [plan]))
        .toEqual({ document: expected, objects: [{ id: table.id, metadata: { notes: "Erased sits by the door" } }] });
      expect(await planRow(plan)).toEqual({ ...before, removals: before.removals + 1 });
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("does not write a stored document that names the person nowhere, and does not count its plan", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Struan Notnamed");
      const quiet = await storedPlan(who, documentOf(standing({ label: "Table for Isla Brown", carried: { host: "Isla Brown" } })));
      const named = await storedPlan(who, documentOf(standing({ label: "Table for Struan Notnamed" })));
      /** Which transaction wrote the row last: a write that changes nothing shows here too. */
      const writtenBy = (planId: string): Promise<unknown> => value("SELECT xmin::text AS value FROM plan_documents WHERE configuration_id = $1", [planId]);
      const before = { plan: await planRow(quiet), document: await storedRow(quiet), writtenBy: await writtenBy(quiet), named: await writtenBy(named) };
      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);
      expect({ plan: await planRow(quiet), document: await storedRow(quiet), writtenBy: await writtenBy(quiet) })
        .toEqual({ plan: before.plan, document: before.document, writtenBy: before.writtenBy });
      expect(await writtenBy(named)).not.toBe(before.named);
      expect(await everyCopy(named)).not.toContain("Notnamed");
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 2, mismatched: 0, unread: 0 });
    });
  });

  /** An erasure reaches the plan first and holds it; a save from `copy`, read
   *  before, waits for the plan's row meanwhile. What the save is told once
   *  the erasure has ended. */
  async function savedLate(who: Person, plan: string, copy: SaveCopy): Promise<"WORDS_REMOVED" | "saved"> {
    const holder = await connected();
    const save = await connected();
    const inFlight: Promise<unknown>[] = [];
    try {
      // Her address's lead lock is held, so the erasure stops after rewording her plan and before it commits.
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [guestLeadLockKey(who.email)]);
      const erasing = kept(inFlight, post(`/people/${who.id}/erase`, "admin"));
      await waitForStatement("%pg_advisory_xact_lock%", "the erasure at her address's lead lock");
      // The save waits for the plan's row, which the erasure holds.
      const begun = kept(inFlight, saveBegins(save, plan));
      await waitForStatement("%select removals from configurations%", "the save at the plan's row");
      await holder.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      return await saveEnds(save, plan, copy, await begun);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await save.query("ROLLBACK").catch(() => undefined);
      await holder.end();
      await save.end();
    }
  }

  /** A save from `copy` holds the plan's row and writes a label that names
   *  the person; the erasure waits for the row, and rewords what the save
   *  wrote. What the next save from the same copy is told. */
  async function savedFirst(who: Person, plan: string, copy: SaveCopy): Promise<"WORDS_REMOVED" | "saved"> {
    const save = await connected();
    const next = await connected();
    const inFlight: Promise<unknown>[] = [];
    try {
      // The save holds the plan's row and has written a label that names her; it has not committed.
      expect(await saveBegins(save, plan)).toBe(copy.readAt);
      await saveWrites(save, plan, copy);
      const erasing = kept(inFlight, post(`/people/${who.id}/erase`, "admin"));
      await waitForStatement('%from "configurations"%for update%', "the erasure at the plan's row");
      await save.query("COMMIT");
      const erased = await erasing;
      expect(erased.statusCode, erased.body).toBe(200);
      // The erasure looked for her name after it had the plan's row, so it found what the save wrote.
      expect(await value("SELECT metadata AS value FROM placed_objects WHERE id = $1", [copy.pieceId])).toEqual({ displayLabel: "Table for Erased" });
      return await saveEnds(next, plan, copy, await saveBegins(next, plan));
    } finally {
      await save.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await next.query("ROLLBACK").catch(() => undefined);
      await save.end();
      await next.end();
    }
  }

  it("tells a save whose copy was read before the erasure that words were removed, when the save reaches the plan while the erasure holds it", async () => {
    const who = await person("Catriona Savedlate");
    const plan = await rowPlan(who);
    const label = "Table for Catriona Savedlate";
    const copy: SaveCopy = { readAt: (await planRow(plan)).removals, pieceId: await piece(plan, { displayLabel: label }), label };
    expect(await savedLate(who, plan, copy)).toBe("WORDS_REMOVED");
    expect((await planRow(plan)).removals).toBe(copy.readAt + 1);
    expect(await everyCopy(plan)).not.toContain("Savedlate");
  });

  it("tells the same to a save of a plan kept as one document", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Seonaid Doclate");
      const label = "Table for Seonaid Doclate";
      const stored = documentOf(standing({ label }));
      const plan = await storedPlan(who, stored);
      const copy: SaveCopy = { readAt: (await planRow(plan)).removals, pieceId: only(stored.room.pieces, "piece").id, label, stored };
      expect(await savedLate(who, plan, copy)).toBe("WORDS_REMOVED");
      expect((await planRow(plan)).removals).toBe(copy.readAt + 1);
      expect(await everyCopy(plan)).not.toContain("Doclate");
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("rewords what a save wrote while the erasure waited for the plan, and tells the next save from the same copy that words were removed", async () => {
    const who = await person("Eilidh Savedfirst");
    const plan = await rowPlan(who);
    const copy: SaveCopy = { readAt: (await planRow(plan)).removals, pieceId: await piece(plan, { displayLabel: "Table 4" }),
      label: "Table for Eilidh Savedfirst" };
    expect(await savedFirst(who, plan, copy)).toBe("WORDS_REMOVED");
    expect((await planRow(plan)).removals).toBe(copy.readAt + 1);
    expect(await everyCopy(plan)).not.toContain("Savedfirst");
  });

  it("does the same for a plan kept as one document, whose rows are still what its document says", async () => {
    await withDocumentPlans(f.pool, async () => {
      const who = await person("Beathag Docfirst");
      const table = standing({ label: "Gifts" });
      const plan = await storedPlan(who, documentOf(table));
      const label = "Table for Beathag Docfirst";
      const copy: SaveCopy = { readAt: (await planRow(plan)).removals, pieceId: table.id, label, stored: documentOf({ ...table, label }) };
      expect(await savedFirst(who, plan, copy)).toBe("WORDS_REMOVED");
      expect((await planRow(plan)).removals).toBe(copy.readAt + 1);
      expect(await everyCopy(plan)).not.toContain("Docfirst");
      expect(StoredPlanDocumentV1Schema.parse((await storedRow(plan)).document)).toEqual(documentOf({ ...table, label: "Table for Erased" }));
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  // A plan somebody made under their own account and never sent stands on no
  // enquiry, proposal or event: only the account leads to it.

  /** A sign-in account with that address: a customer's, on no venue's team. */
  async function account(email: string): Promise<string> {
    const id = only(await f.db.insert(schema.users).values({ email, name: "TEST ONLY account", role: "planner" }).returning({ id: schema.users.id }), "account").id;
    accountIds.push(id);
    return id;
  }

  /** A plan kept as rows that an account owns and nothing else leads to; its name and one piece name the person. */
  async function planOf(ownerId: string, name: string, more: { readonly venueId?: string; readonly spaceId?: string; readonly deletedAt?: Date } = {}): Promise<string> {
    const id = only(await f.db.insert(schema.configurations).values({ venueId: f.venueId, spaceId, userId: ownerId, name: `TEST ONLY dinner for ${name}`,
      layoutStyle: "dinner-rounds", ...more }).returning({ id: schema.configurations.id }), "plan").id;
    await piece(id, { displayLabel: `Table for ${name}` });
    return id;
  }

  const ownerOf = (planId: string): Promise<unknown> => value("SELECT user_id AS value FROM configurations WHERE id = $1", [planId]);

  it("takes a person's name out of every plan under their own account, and leaves the plans and the account theirs", async () => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Morag Ownplan";
      const who = await person(name);
      const owner = await account(who.email);
      const rows = await planOf(owner, name);
      const removed = await planOf(owner, name, { deletedAt: new Date() });
      const stored = randomUUID();
      await plantDocumentPlan(f.pool, { id: stored, venueId: f.venueId, spaceId, ownerId: owner, isPublicPreview: false,
        stored: documentOf(standing({ label: `Table for ${name}` })) });
      planIds.push(stored);
      const plans = [rows, removed, stored];
      const before = new Map<string, Awaited<ReturnType<typeof planRow>>>();
      for (const id of plans) before.set(id, await planRow(id));

      const erased = await post(`/people/${who.id}/erase`, "admin");
      expect(erased.statusCode, erased.body).toBe(200);

      for (const id of plans) {
        const was = before.get(id);
        if (was === undefined) throw new Error("plan fixture missing");
        expect(await everyCopy(id)).not.toContain("Ownplan");
        expect(await planRow(id)).toEqual({ ...was, removals: was.removals + 1 });
        expect(await ownerOf(id)).toBe(owner);
      }
      expect(await value("SELECT email AS value FROM users WHERE id = $1", [owner])).toBe(who.email);
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  it("takes it off a link to their plan that somebody was sent, and the link goes on showing the plan", async () => {
    const name = "Mairi Sharedplan";
    const who = await person(name);
    const owner = await account(who.email);
    // An account that somebody signs in to: a link is made only for one that is still there.
    await f.pool.query("UPDATE users SET clerk_id = $2 WHERE id = $1", [owner, `test_only_${owner}`]);
    const plan = await planOf(owner, name);
    const token = generatePlanViewToken();
    const made = await makePlanLink(f.db, plan, { id: randomUUID(), token }, { user: { id: owner, email: who.email, name: "TEST ONLY account", role: "client", platformRole: "none", venueId: null }, claimSecret: null });
    if (made.kind !== "made") throw new Error(`No link: ${made.kind}`);
    expect((await resolvePlanViewToken(f.db, token))?.plan.planName).toBe(`TEST ONLY dinner for ${name}`);

    expect((await post(`/people/${who.id}/erase`, "admin")).statusCode).toBe(200);

    const shown = await resolvePlanViewToken(f.db, token);
    expect(shown?.plan.planName).toContain("TEST ONLY dinner for ");
    expect(JSON.stringify(shown)).not.toContain("Sharedplan");
  });

  it("takes it out of every saved version of their plan, more of them than are read together, and counts one removal", async () => {
    const name = "Ishbel Manysaves";
    const who = await person(name);
    const plan = await planOf(await account(who.email), name);
    const table = randomUUID();
    await f.db.insert(schema.configurationLayoutRevisions).values(Array.from({ length: 95 }, (_, index) => ({ configurationId: plan, revision: index + 1,
      source: "authenticated_batch", payload: { objects: [{ id: table, metadata: { displayLabel: `Table ${String(index + 1)} for ${name}` } }] } })));
    const before = await planRow(plan);

    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);

    expect(await everyCopy(plan)).not.toContain("Manysaves");
    expect(await count("configuration_layout_revisions WHERE configuration_id = $1 AND payload::text LIKE '%for Erased%'", [plan])).toBe(95);
    expect((await planRow(plan)).removals).toBe(before.removals + 1);
  });

  it("takes it out of a plan they made here with the account they work with at another venue", async () => {
    const name = "Una Otherteam";
    const who: Person = { id: await f.addPerson({ name, emails: [`otherstaff-${f.venueId}@example.test`] }), name, email: `otherstaff-${f.venueId}@example.test` };
    peopleIds.push(who.id);
    const plan = await planOf(f.users.otherStaff, name);
    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await everyCopy(plan)).not.toContain("Otherteam");
  });

  it("leaves a plan alone that is at another venue, is somebody else's now, or belongs to whoever sent an enquiry for them", async () => {
    const name = "Elspeth Notours";
    const who = await person(name);
    const owner = await account(who.email);
    const elsewhere = randomUUID();
    await f.db.insert(schema.spaces).values({ id: elsewhere, venueId: f.otherVenueId, name: "TEST ONLY Hall", slug: `hall-${randomUUID()}`,
      widthM: "8", lengthM: "12", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }, { x: 0, y: 12 }] });
    const atAnotherVenue = await planOf(owner, name, { venueId: f.otherVenueId, spaceId: elsewhere });
    // They made it and somebody else has taken it over: it is that account's now.
    const takenOver = await planOf(await account(`takes-over-${randomUUID()}@example.test`), name);
    // A planner sent the enquiry for them, from the planner's own address and account.
    const planners = `planner-${randomUUID()}@example.test`;
    leadEmails.push(planners);
    await f.db.insert(schema.enquiries).values({ venueId: f.venueId, spaceId, name, guestName: name, email: planners, guestEmail: who.email, contactId: who.id });
    const thePlanners = await planOf(await account(planners), name);

    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);

    for (const id of [atAnotherVenue, takenOver, thePlanners]) {
      expect(await everyCopy(id)).toContain(`dinner for ${name}`);
      expect(await everyCopy(id)).toContain(`Table for ${name}`);
      expect((await planRow(id)).removals).toBe(1);
    }
  });

  it("leaves the plans of an account that another person here shares", async () => {
    const name = "Catriona Sharedbox";
    const who = await person(name);
    peopleIds.push(await f.addPerson({ name: "Duncan Otherhalf", emails: [who.email] }));
    const plan = await planOf(await account(who.email), name);
    const erased = await post(`/people/${who.id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await everyCopy(plan)).toContain(`Table for ${name}`);
  });

  it.each([
    { whose: "somebody on this venue's team", user: "staff", name: "Greta Houseteam" },
    { whose: "a platform administrator", user: "platformAdmin", name: "Hamish Platform" },
  ] as const)("leaves the house's plans, made by $whose who is erased as a client", async ({ user, name }) => {
    const id = await f.addPerson({ name, emails: [`${user.toLowerCase()}-${f.venueId}@example.test`] });
    peopleIds.push(id);
    const plan = await planOf(f.users[user], name);
    const erased = await post(`/people/${id}/erase`, "admin");
    expect(erased.statusCode, erased.body).toBe(200);
    expect(await everyCopy(plan)).toContain(`dinner for ${name}`);
    expect(await everyCopy(plan)).toContain(`Table for ${name}`);
  });

  it("leaves the plans of an account that goes on when the 24-month pass erases the person", async () => {
    const name = "Oighrig Goeson";
    const who = await person(name);
    const plan = await planOf(await account(who.email), name);
    // As the pass does it (people-retention.ts): the records found without the account's plans, then erased.
    const outcome = await f.db.transaction(async (tx) => {
      const lock = await lockPerson(tx, f.venueId, who.id);
      if (lock.state !== "live") throw new Error(`The person is ${lock.state}`);
      return eraseFoundPerson(tx, lock.row, await findPersonRecords(tx, lock.row), { actorUserId: null, now: new Date() });
    });
    expect(outcome.ok).toBe(true);
    expect(await value("SELECT name AS value FROM contacts WHERE id = $1", [who.id])).toBe("Erased");
    expect(await everyCopy(plan)).toContain(`Table for ${name}`);
    expect((await planRow(plan)).removals).toBe(1);
  });

  it("is tried again when they make another plan while the erasure waits, and then takes their name out of both", async () => {
    const name = "Peigi Midway";
    const who = await person(name);
    const owner = await account(who.email);
    const first = await planOf(owner, name);
    const holder = await connected();
    const inFlight: Promise<unknown>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [first]);
      const erasing = kept(inFlight, post(`/people/${who.id}/erase`, "admin"));
      await waitForStatement('%from "configurations"%for update%', "the erasure at the first plan's row");
      const second = await planOf(owner, name);
      await holder.query("COMMIT");
      const answered = await erasing;
      expect(answered.statusCode, answered.body).toBe(409);
      expect(answered.json<{ code: string }>().code).toBe("RETRY");
      // Nothing was changed by the attempt.
      expect(await everyCopy(first)).toContain(`Table for ${name}`);
      expect(await value("SELECT name AS value FROM contacts WHERE id = $1", [who.id])).toBe(name);

      const again = await post(`/people/${who.id}/erase`, "admin");
      expect(again.statusCode, again.body).toBe(200);
      expect(await everyCopy(first)).not.toContain("Midway");
      expect(await everyCopy(second)).not.toContain("Midway");
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      await Promise.allSettled(inFlight);
      await holder.end();
    }
  });
});
