import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  HallkeeperSheetV2Schema, SETUP_PHASES, emptyDietarySummary, emptyEventInstructions, type HallkeeperSheetV2,
} from "@omnitwin/types";
import { StoredPlanDocumentV1Schema, type StoredPlanDocumentV1, type StoredPlanPiece } from "@omnitwin/types/plan-document";
import { planStoredContentDigest, travelFromStored } from "@omnitwin/types/plan-held";
import * as schema from "../db/schema.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { peopleRoutes } from "../routes/people.js";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import { plansAsSent } from "../services/planned-event.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { plantDocumentPlan, withDocumentPlans } from "./helpers/document-plan.js";
import { openPeopleFixture, PLATFORM_TARGET, type PeopleFixture } from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// A plan that went to the venue holds an organiser's words in its event sheet
// too: the document as it was sent, frozen in the sheet's payload beside what
// the sheet itself says (T-1052; docs/engineering/studio-bridge.md, section
// 6.3). What an erasure and the two nightly passes do to such a version, on
// the migrated disposable database. What the rewording does to each text is in
// people-erasure-plan.test.ts, which needs no database.
//
// Nothing writes such a version yet, so each is planted here by SQL.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

describe.skipIf(PLATFORM_TARGET === undefined)("a plan's words in the version that went to the venue, on the migrated disposable database", { timeout: 30_000 }, () => {
  let f: PeopleFixture;
  let spaceId: string;
  const assetId = randomUUID();
  const peopleIds: string[] = [];
  const leadEmails: string[] = [];
  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      await server.register(peopleRoutes, { db, prefix: "/people" });
      await server.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    });
    spaceId = randomUUID();
    await f.db.insert(schema.spaces).values({ id: spaceId, venueId: f.venueId, name: "TEST ONLY Saloon", slug: `saloon-${spaceId}`,
      widthM: "8", lengthM: "12", heightM: "4", floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }, { x: 0, y: 12 }] });
    await f.db.insert(schema.assetDefinitions).values({ id: assetId, name: "TEST ONLY round", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" });
  }, 120_000);
  // The fixture removes its venues' people, enquiries and rooms; the rows this file adds beside them go first.
  afterAll(async () => {
    if (f === undefined) return;
    for (const table of ["proposals", "configurations"]) await f.pool.query(`DELETE FROM ${table} WHERE venue_id = $1`, [f.venueId]);
    await f.pool.query("DELETE FROM guest_leads WHERE email = ANY($1::text[])", [leadEmails]);
    await f.pool.query("DELETE FROM general_audit_log WHERE target_id = ANY($1::text[]) OR actor_user_id = ANY($2::uuid[])", [peopleIds, Object.values(f.users)]);
    await f.close();
  });

  /** A piece, or a member of a stack, where the room has it. */
  const placed = () => ({ id: randomUUID(), assetDefinitionId: assetId, positionX: 1, positionY: 0, positionZ: 1, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 });
  const standing = (more: Partial<StoredPlanPiece> = {}): StoredPlanPiece => ({ ...placed(), ...more });
  const documentOf = (...pieces: readonly StoredPlanPiece[]): StoredPlanDocumentV1 => StoredPlanDocumentV1Schema.parse({
    schema: "plan-document.v1", frame: "real_m_v1", room: { pieces, tableSets: null }, rigidGroups: null, counts: { plannedGuests: 40 }, brief: null,
  });
  /** A stored document as a version freezes it: no note, no mark of one, and nothing the server alone keeps. */
  const frozenOf = (stored: StoredPlanDocumentV1): unknown => travelFromStored(stored, () => undefined);
  /** A text of exactly that many characters which starts with the name. */
  const filled = (name: string, length: number): string => `${name} ${"x".repeat(length - name.length - 1)}`;

  /** The sheet of a version, as the hallkeeper's page reads it: each label on a row, a note on a row and on the drawn plan, and the guests' allergies. */
  const sheetOf = (planId: string, stored: StoredPlanDocumentV1, special = ""): HallkeeperSheetV2 => {
    const pieces = stored.room.pieces;
    return HallkeeperSheetV2Schema.parse({
      config: { id: planId, name: "TEST ONLY plan", guestCount: 40, layoutStyle: "custom" }, venue: { name: "TEST ONLY hall", address: "TEST ONLY street" },
      space: { name: "TEST ONLY Saloon", widthM: 8, lengthM: 12, heightM: 4 }, timing: null,
      instructions: { ...emptyEventInstructions(), specialInstructions: special, dietary: { ...emptyDietarySummary(), otherAllergies: "One guest, shellfish, severe." } },
      phases: [{ phase: SETUP_PHASES[0], zones: [{ zone: "Centre", rows: [{ key: "round", name: "Round", category: "table", qty: pieces.length, afterDepth: 0, isAccessory: false,
        labels: pieces.flatMap((piece) => (typeof piece.label === "string" ? [piece.label] : [])), notes: "By the door" }] }] }],
      floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 8, z: 0 }, { x: 8, z: 12 }], objects: pieces.map((piece) => ({
        objectId: piece.id, assetDefinitionId: assetId, name: "Round", category: "table", x: 1, z: 1, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder", note: "By the door" })) },
      totals: { entries: [], totalRows: 1, totalItems: pieces.length },
      diagramUrl: null, webViewUrl: "https://example.test/hallkeeper", generatedAt: "2026-12-01T10:00:00.000Z", approval: null,
    });
  };

  interface Sent { readonly id: string; readonly personId: string; readonly plan: Record<string, unknown> }

  /** A plan kept as one document, tied to a person by a proposal, whose first version went to the venue: its sheet, with the document frozen in it. Only inside withDocumentPlans. */
  async function sentPlan(name: string, stored: StoredPlanDocumentV1, more: { readonly special?: string; readonly document?: unknown; readonly room?: string } = {}): Promise<Sent> {
    const email = `${name.toLowerCase().replace(/[^a-z]+/gu, ".")}-${randomUUID().slice(0, 8)}@example.test`;
    const personId = await f.addPerson({ name, emails: [email] });
    peopleIds.push(personId);
    leadEmails.push(email);
    const id = randomUUID();
    await plantDocumentPlan(f.pool, { id, venueId: f.venueId, spaceId, ownerId: f.users.planner, isPublicPreview: false, stored });
    const [asked] = await f.db.insert(schema.enquiries).values({ venueId: f.venueId, spaceId, name, guestName: name, email, guestEmail: email, contactId: personId }).returning({ id: schema.enquiries.id });
    if (asked === undefined) throw new Error("The fixture wrote no enquiry");
    await f.db.insert(schema.proposals).values({ venueId: f.venueId, enquiryId: asked.id, title: "TEST ONLY proposal", configurationId: id });
    const plan = {
      schema: "plan-snapshot.v1", configurationId: id, version: 1, revision: 1, contentDigest: planStoredContentDigest(stored), cause: "review-submit",
      frozenAt: "2026-12-24T09:30:00.000Z", frozenBy: { userId: f.users.planner, role: "planner" }, venue: { id: f.venueId, slug: "test-only", name: "TEST ONLY hall" },
      space: { id: spaceId, slug: "saloon", name: more.room ?? "TEST ONLY Saloon", widthM: 8, lengthM: 12, heightM: 4, floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 12 }] },
      catalogue: { [assetId]: { slug: null, name: "TEST ONLY round", category: "table", widthM: 1.8, depthM: 1.8, heightM: 0.75, seatCount: null, tableShape: null } },
      document: more.document ?? frozenOf(stored), facts: null,
    };
    await f.pool.query("INSERT INTO configuration_sheet_snapshots (configuration_id, version, payload, source_hash, coordinate_space) VALUES ($1, 1, $2::jsonb, $3, 'real_m_v1')",
      [id, JSON.stringify({ ...sheetOf(id, stored, more.special), plan }), "7".repeat(64)]);
    return { id, personId, plan };
  }

  async function erase({ personId }: Sent): Promise<void> {
    const erased = await f.server.inject({ method: "POST", url: `/people/${personId}/erase`, headers: f.bearer("admin"), payload: {} });
    expect(erased.statusCode, erased.body).toBe(200);
  }
  async function versionOf({ id }: Sent): Promise<{ readonly plan: Record<string, unknown>; readonly text: string; readonly sourceHash: string }> {
    const { rows } = await f.pool.query<{ plan: Record<string, unknown>; text: string; sourceHash: string }>(
      `SELECT payload -> 'plan' AS plan, payload::text AS text, source_hash AS "sourceHash" FROM configuration_sheet_snapshots WHERE configuration_id = $1`, [id]);
    const [row] = rows;
    if (row === undefined || rows.length !== 1) throw new Error("The plan has not one version");
    return row;
  }
  const removalsOf = async ({ id }: Sent): Promise<unknown> => (await f.pool.query("SELECT removals, revision FROM configurations WHERE id = $1", [id])).rows;

  it("an erasure leaves the live document and the frozen one saying the same, and counts one removal", async () => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Ed Oy";
      const table = standing({ label: filled(name, 80), chairStyle: filled(name, 40), carried: { host: name }, stacked: [{ ...placed(), label: `${name}'s own chair` }] });
      const room = `${name}'s Room`;
      const sent = await sentPlan(name, documentOf(table, standing({ label: "Gifts" })), { special: filled(name, 200), room });
      const digest = sent.plan["contentDigest"];
      expect(await removalsOf(sent)).toEqual([{ removals: 1, revision: 1 }]);

      await erase(sent);

      const live = StoredPlanDocumentV1Schema.parse((await f.pool.query<{ document: unknown }>("SELECT document FROM plan_documents WHERE configuration_id = $1", [sent.id])).rows[0]?.document);
      const { plan, text, sourceHash } = await versionOf(sent);
      // Word for word, cut where the live one is cut, so that whoever opens the version can read it.
      expect(live.room.pieces[0]?.label).toBe(`Erased ${"x".repeat(73)}`);
      expect(StoredPlanDocumentV1Schema.parse(plan["document"])).toEqual(frozenOf(live));
      // The rest of the version is as it was frozen: its digest, which names it, and the venue's own name for its room.
      expect(plan).toEqual({ ...sent.plan, document: frozenOf(live) });
      expect(plan["contentDigest"]).toBe(digest);
      expect(planStoredContentDigest(live)).not.toBe(digest);
      expect(sourceHash).toBe("7".repeat(64));
      expect(text.replaceAll(room, "")).not.toContain(name);
      // The plan's row, its document, its pieces and its version all changed, and it is one removal.
      expect(await removalsOf(sent)).toEqual([{ removals: 2, revision: 1 }]);
      expect(await verifyPlanProjections(f.db)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
    });
  });

  // The venue's reviews desk reads the event from the version that went, so a name left there would go on being shown. The planner may have
  // changed it since: then nothing else of the plan names them.
  it.each([["the plan names them too", true], ["only the version that went names them", false]] as const)("an erasure takes a name out of what the event was, as the venue was sent it: %s", async (_, stillNamed) => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Ishbel Eventname";
      const activity = { room: "grand-hall", fold: 0, setup: "", finish: "", layout: "", guests: "", covers: "", coversReview: false } as const;
      const plain = documentOf(standing({ label: "Top table" }));
      const called = (title: string, use: string): StoredPlanDocumentV1 => ({ ...plain, brief: { title, date: "2027-01-23", guests: "96", exclusive: false, schedule: [{ ...activity, key: "4b0c6f0e-2a53-4a6e-9d11-6b7f1f6c2a01", use, time: "19:00" }] } });
      const went = called(`${name}'s 60th birthday`, `Toast by ${name}`);
      const sent = await sentPlan(name, stillNamed ? went : called("A birthday", "Toast"), { document: frozenOf(went) });
      expect((await plansAsSent(f.db, [sent.id])).get(sent.id)?.planned?.title).toBe(`${name}'s 60th birthday`);

      await erase(sent);

      const { plan, text } = await versionOf(sent);
      expect(plan).toEqual({ ...sent.plan, document: frozenOf(called("Erased's 60th birthday", "Toast by Erased")) });
      expect(text).not.toContain("Eventname");
      expect((await plansAsSent(f.db, [sent.id])).get(sent.id)?.planned).toMatchObject({ title: "Erased's 60th birthday", date: "2027-01-23", guests: 96 });
      expect(await removalsOf(sent)).toEqual([{ removals: 2, revision: 1 }]);
    });
  });

  it("the sheet of that version still opens", async () => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Al Ek";
      const table = standing({ label: filled(name, 80) });
      const sent = await sentPlan(name, documentOf(table), { special: filled(name, 4000) });
      // It is with the venue: the version of a draft is shown to its owner alone.
      await f.pool.query("UPDATE configurations SET review_status = 'submitted', submitted_at = now() WHERE id = $1", [sent.id]);
      const open = async (): Promise<string> => {
        const answer = await f.server.inject({ method: "GET", url: `/configurations/${sent.id}/snapshot/latest`, headers: f.bearer("manager") });
        expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
        return answer.body;
      };
      const before = await open();
      expect(before).toContain(name);
      await erase(sent);
      const after = await open();
      expect(after).not.toContain(name);
      const { payload } = (JSON.parse(after) as { data: { payload: HallkeeperSheetV2 } }).data;
      expect(payload.phases[0]?.zones[0]?.rows[0]?.labels).toEqual([`Erased ${"x".repeat(73)}`]);
      expect(payload.instructions?.specialInstructions).toHaveLength(4000);
      // Neither before nor after is the frozen document in what the sheet's page is sent.
      for (const body of [before, after]) expect(body).not.toMatch(/plan-snapshot|plan-document|contentDigest/u);
    });
  });

  it("the note pass and the allergy pass leave the frozen document as it was", async () => {
    await withDocumentPlans(f.pool, async () => {
      // Its words speak of notes and allergies too: they are a label's, which neither pass removes.
      const table = standing({ label: "Notes: shellfish allergy table", centerpiece: "One guest, shellfish, severe." });
      const sent = await sentPlan("Una Passes", documentOf(table));
      const before = await versionOf(sent);
      // Last saved long ago, so at this date it is due, and nothing saved since is.
      await f.pool.query("UPDATE configurations SET updated_at = '2019-01-01T00:00:00Z' WHERE id = $1", [sent.id]);
      await removeLapsedDietaryNotes(f.db, { now: new Date("2022-01-01T00:00:00Z") });
      const after = await versionOf(sent);
      expect(after.plan).toEqual(before.plan);
      expect(after.plan).toEqual(sent.plan);
      // Both did take their own words out of the sheet it stands in.
      expect(before.text).toContain("By the door");
      expect(after.text).not.toContain("By the door");
      expect((JSON.parse(after.text) as HallkeeperSheetV2).instructions?.dietary?.otherAllergies).toBe("");
    });
  });

  it("a frozen document that cannot be read holds up no erasure, and names them nowhere after it", async () => {
    await withDocumentPlans(f.pool, async () => {
      const name = "Torquil Laterform";
      const later = (who: string): unknown => ({ schema: "plan-document.v2", room: { pieces: [{ label: `Table for ${who}`, said: [{ by: who }, 4, null] }] } });
      // Only the frozen document names them, so the count shows that it was reached.
      const sent = await sentPlan(name, documentOf(standing({ label: "Gifts" })), { document: later(name) });
      await erase(sent);
      expect((await versionOf(sent)).plan).toEqual({ ...sent.plan, document: later("Erased") });
      expect(await removalsOf(sent)).toEqual([{ removals: 2, revision: 1 }]);
    });
  });
});
