import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRADES_HALL_ASSET_SLUG, TRADES_HALL_ENQUIRY_VENUE_SLUG } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { evidenceItemRoutes, evidencePackRoutes, reviewGateRoutes, truthModeRoutes } from "../routes/evidence-runtime.js";

// ---------------------------------------------------------------------------
// A review gate is decided once (T-1008): a second person is shown the first
// one's decision and never writes over it, the same press again finds its own,
// and somebody taken off the team a moment before decides nothing. The pack a
// gate belongs to is made once however often it is asked for, by an id in any
// case, and knows Trades Hall's room package under the name it is filed by.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Review gate tests require the explicit disposable platform database");
  }
}

interface Person {
  readonly id: string;
  readonly role: string;
  readonly venueId: string;
}

interface Gate {
  readonly id: string;
  readonly status: string;
  readonly decisionBy: string | null;
  readonly decisionAt: string | null;
  readonly decisionNote: string | null;
}

interface PackBundle {
  readonly pack: { readonly id: string; readonly configId: string; readonly payload: { readonly runtimeAssetStatus: { readonly runtimePackageId: string | null } } };
}

describe.skipIf(target === undefined)("deciding a review gate, on the migrated disposable database", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  const application = `review_gates_${randomUUID()}`;
  const venueId = randomUUID(), otherVenueId = randomUUID(), roomId = randomUUID();
  const roomSlug = `gates-${randomUUID()}`;
  const morag: Person = { id: randomUUID(), role: "admin", venueId };
  const ewan: Person = { id: randomUUID(), role: "admin", venueId };
  const outsider: Person = { id: randomUUID(), role: "admin", venueId: otherVenueId };

  const as = (person: Person) => ({ authorization: `Bearer ${JSON.stringify({ id: person.id, email: `${person.id}@gates.invalid`,
    role: person.role, platformRole: "none", venueId: person.venueId })}` });

  async function person(role: string): Promise<Person> {
    const made: Person = { id: randomUUID(), role, venueId };
    await db.insert(schema.users).values({ id: made.id, name: "TEST ONLY person", email: `${made.id}@gates.invalid`, role, venueId });
    return made;
  }

  async function layout(): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.configurations).values({ id, spaceId: roomId, venueId, userId: null, name: "TEST ONLY layout", layoutStyle: "dinner-rounds" });
    return id;
  }

  async function gateOn(configId: string): Promise<string> {
    const [gate] = await db.insert(schema.reviewGates).values({ configId, targetType: "configuration", targetId: configId,
      gateType: "human_review_required", status: "open", title: "TEST ONLY gate", description: "TEST ONLY" }).returning({ id: schema.reviewGates.id });
    if (gate === undefined) throw new Error("The gate was not written");
    return gate.id;
  }

  async function decide(gateId: string, by: Person, status: string, note?: string) {
    const response = await server.inject({ method: "POST", url: `/review-gates/${gateId}/decision`, headers: as(by),
      payload: { status, ...(note === undefined ? {} : { note }) } });
    const json = response.json<{ code?: string; error?: string; data?: Gate; current?: Gate }>();
    return { statusCode: response.statusCode, ...json };
  }

  const stored = async (gateId: string) => (await db.select({ status: schema.reviewGates.status, decisionBy: schema.reviewGates.decisionBy,
    decisionNote: schema.reviewGates.decisionNote }).from(schema.reviewGates).where(eq(schema.reviewGates.id, gateId)))[0];

  const recorded = async (gateId: string) => db.select({ actorUserId: schema.generalAuditLog.actorUserId, metadata: schema.generalAuditLog.metadata })
    .from(schema.generalAuditLog).where(and(eq(schema.generalAuditLog.action, "review_gate.decision"), eq(schema.generalAuditLog.targetId, gateId)));

  /** Starts `work` while `held` is under way, and commits that once `waiting` of its requests wait for it. */
  async function during<T>(held: { readonly text: string; readonly values?: readonly string[] }, waiting: number, work: () => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(held.text, [...(held.values ?? [])]);
      const answers = work();
      await expect.poll(async () => (await pool.query(
        "SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [application])).rowCount, { timeout: 10_000 }).toBe(waiting);
      await client.query("COMMIT");
      return await answers;
    } finally {
      // Nothing to roll back once it is committed; a failed case must not leave the row held.
      await client.query("ROLLBACK");
      client.release();
    }
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: application, max: 8, options: "-c statement_timeout=20000 -c lock_timeout=15000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    // The hall's own slug is what a case below is about; another file may have left it on a fixture of its own.
    await pool.query("UPDATE venues SET slug = id::text WHERE slug = $1", [TRADES_HALL_ENQUIRY_VENUE_SLUG]);
    await db.insert(schema.venues).values([
      { id: venueId, name: "TEST ONLY hall", slug: TRADES_HALL_ENQUIRY_VENUE_SLUG, address: "Disposable fixture" },
      { id: otherVenueId, name: "TEST ONLY other hall", slug: otherVenueId, address: "Disposable fixture" },
    ]);
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Room", slug: roomSlug, widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values([morag, ewan, outsider].map((one) => ({ id: one.id, name: "TEST ONLY person",
      email: `${one.id}@gates.invalid`, role: one.role, venueId: one.venueId })));
    server = Fastify();
    await server.register(reviewGateRoutes, { db, prefix: "/review-gates" });
    await server.register(evidencePackRoutes, { db, prefix: "/evidence-packs" });
    await server.register(evidenceItemRoutes, { db, prefix: "/evidence" });
    await server.register(truthModeRoutes, { db, prefix: "/truth-mode" });
    await server.ready();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await pool?.query("UPDATE venues SET slug = id::text WHERE id = $1", [venueId]);
    await pool?.end();
  });

  it("keeps the first decision and its reason, and shows it to whoever comes second", async () => {
    const gate = await gateOn(await layout());
    const first = await decide(gate, morag, "rejected", "The fire door on the east side is blocked.");
    expect(first).toMatchObject({ statusCode: 200, data: { status: "rejected", decisionBy: morag.id } });

    const second = await decide(gate, ewan, "approved");
    expect(second).toMatchObject({ statusCode: 409, code: "REVIEW_GATE_ALREADY_DECIDED",
      current: { status: "rejected", decisionBy: morag.id, decisionNote: "The fire door on the east side is blocked." } });
    expect(second.error).toContain("already decided: rejected. Your decision was not saved.");
    expect(await stored(gate)).toEqual({ status: "rejected", decisionBy: morag.id, decisionNote: "The fire door on the east side is blocked." });
    expect(await recorded(gate)).toEqual([{ actorUserId: morag.id, metadata: { status: "rejected" } }]);
  });

  it("gives the same press again its own decision, and records it once", async () => {
    const gate = await gateOn(await layout());
    const first = await decide(gate, morag, "approved", "Seen on the floor.");
    const again = await decide(gate, morag, "approved", "Seen on the floor.");
    expect(again).toEqual(first);
    // Another reason is another decision, by the same person too.
    expect(await decide(gate, morag, "approved", "Changed my mind.")).toMatchObject({ statusCode: 409, current: { decisionNote: "Seen on the floor." } });
    // And so is a colleague's, in the same words: the record names who decided.
    expect(await decide(gate, ewan, "approved", "Seen on the floor.")).toMatchObject({ statusCode: 409, current: { decisionBy: morag.id } });
    expect(await recorded(gate)).toHaveLength(1);
  });

  it("takes an empty box for no note, so pressing again with it is the same press", async () => {
    const gate = await gateOn(await layout());
    expect(await decide(gate, morag, "waived", "  ")).toMatchObject({ statusCode: 200, data: { decisionNote: null } });
    expect(await decide(gate, morag, "waived")).toMatchObject({ statusCode: 200, data: { decisionNote: null } });
    expect(await recorded(gate)).toHaveLength(1);
  });

  it("lets one of two decisions made at once stand", async () => {
    const gate = await gateOn(await layout());
    const both = await during({ text: "SELECT 1 FROM review_gates WHERE id = $1 FOR UPDATE", values: [gate] }, 2,
      () => Promise.all([decide(gate, morag, "approved", "Fine by me."), decide(gate, ewan, "rejected", "Not enough stewards.")]));
    expect(both.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    const stands = both.find((answer) => answer.statusCode === 200)?.data;
    const refused = both.find((answer) => answer.statusCode === 409);
    expect(refused?.current).toEqual(stands);
    expect(await stored(gate)).toEqual({ status: stands?.status, decisionBy: stands?.decisionBy, decisionNote: stands?.decisionNote });
    expect(await recorded(gate)).toEqual([{ actorUserId: stands?.decisionBy, metadata: { status: stands?.status } }]);
  });

  it("takes no decision from somebody who is off the team by the time it is made", async () => {
    const gate = await gateOn(await layout());
    const leaver = await person("admin");
    const answer = await during({ text: "UPDATE users SET role = 'client', venue_id = NULL WHERE id = $1", values: [leaver.id] }, 1,
      () => decide(gate, leaver, "approved"));
    expect(answer).toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(await stored(gate)).toEqual({ status: "open", decisionBy: null, decisionNote: null });
    expect(await recorded(gate)).toEqual([]);
  });

  it("refuses another venue's administrator, and shows them nothing of the decision", async () => {
    const gate = await gateOn(await layout());
    await decide(gate, morag, "rejected", "Between us.");
    const answer = await decide(gate, outsider, "approved");
    expect(answer).toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(answer.current).toBeUndefined();
  });

  it("has no gate to decide once its layout is deleted, or when nobody has the id", async () => {
    const configId = await layout();
    const gate = await gateOn(configId);
    await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, configId));
    expect(await decide(gate, morag, "approved")).toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(await stored(gate)).toMatchObject({ status: "open" });
    expect(await decide(randomUUID(), morag, "approved")).toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  async function approvedLayout(): Promise<string> {
    const configId = await layout();
    const now = "2026-06-11T10:00:00.000Z";
    await db.insert(schema.configurationSheetSnapshots).values({ configurationId: configId, version: 1, sourceHash: "c".repeat(64),
      createdBy: morag.id, approvedAt: new Date(now), approvedBy: morag.id, payload: {
        config: { id: configId, name: "TEST ONLY layout", guestCount: 120, layoutStyle: "dinner-rounds" },
        venue: { name: "TEST ONLY hall", address: "Disposable fixture", timezone: "Europe/London" },
        space: { name: "Room", widthM: 20, lengthM: 20, heightM: 4 },
        timing: null, instructions: null, phases: [], totals: { entries: [], totalRows: 12, totalItems: 120 },
        diagramUrl: null, webViewUrl: "https://example.test/hallkeeper/configuration", generatedAt: now,
        approval: { version: 1, approvedAt: now, approverName: "Venue reviewer" },
      } });
    return configId;
  }

  async function pack(configId: string) {
    const response = await server.inject({ method: "POST", url: `/evidence-packs/from-configuration/${configId}`, headers: as(morag) });
    return { statusCode: response.statusCode, body: response.body, bundle: response.json<{ data?: PackBundle }>().data };
  }

  it("makes one pack when it is asked for twice at once, and gives it to both", async () => {
    const configId = await approvedLayout();
    // Read freely, written by nobody: both find no pack, and then both write one.
    const both = await during({ text: "LOCK TABLE evidence_packs IN SHARE MODE" }, 2, () => Promise.all([pack(configId), pack(configId)]));
    expect(both.map((answer) => answer.statusCode), both.map((answer) => answer.body).join("\n")).toEqual([201, 201]);
    expect(both[0]?.bundle).toEqual(both[1]?.bundle);
    expect(await db.select({ id: schema.evidencePacks.id }).from(schema.evidencePacks).where(eq(schema.evidencePacks.configId, configId)))
      .toEqual([{ id: both[0]?.bundle?.pack.id }]);
    // Nor are the second one's items, checks and reviews left behind.
    const gates = await db.select({ gateType: schema.reviewGates.gateType }).from(schema.reviewGates).where(eq(schema.reviewGates.configId, configId));
    expect(new Set(gates.map((gate) => gate.gateType)).size).toBe(gates.length);
  });

  it("files a pack asked for by an id in capitals under the id as it is written everywhere else", async () => {
    const configId = await approvedLayout();
    const made = await pack(configId.toUpperCase());
    expect(made.statusCode, made.body).toBe(201);
    expect(made.bundle?.pack.configId).toBe(configId);
    const summary = async (targetId: string) => {
      const response = await server.inject({ method: "GET", headers: as(morag),
        url: `/truth-mode/summary?${new URLSearchParams({ targetType: "configuration", targetId }).toString()}` });
      return response.json<{ data: { targetId: string; counts: { evidenceItems: number } } }>().data;
    };
    const plain = await summary(configId);
    expect(plain.counts.evidenceItems).toBeGreaterThan(0);
    expect(await summary(configId.toUpperCase())).toEqual(plain);
  });

  it("finds Trades Hall's room package, which is filed under another slug than its venue", async () => {
    const [visual] = await db.insert(schema.assetVersions).values({ venueSlug: TRADES_HALL_ASSET_SLUG, roomSlug, assetKind: "splat",
      sourceType: "manual", fileName: "room.spz", fileExt: ".spz", r2Key: `test-only/${roomSlug}/room.spz`, runtimeStatus: "usable" })
      .returning({ id: schema.assetVersions.id });
    if (visual === undefined) throw new Error("The visual was not written");
    const [published] = await db.insert(schema.runtimePackages).values({ venueSlug: TRADES_HALL_ASSET_SLUG, roomSlug, revision: 1,
      identityKind: "content_sha256", contentDigest: "d".repeat(64), primaryVisualAssetVersionId: visual.id, runtimeStatus: "internal_ready",
      manifestJson: { schemaVersion: "venviewer.runtime-package.v1", venueSlug: TRADES_HALL_ASSET_SLUG, roomSlug, packageType: "room-runtime",
        assets: { primaryVisualAssetVersionId: visual.id, semanticMeshAssetVersionId: null, collisionAssetVersionId: null, pointCloudAssetVersionId: null } },
    }).returning({ id: schema.runtimePackages.id });
    const made = await pack(await approvedLayout());
    expect(made.statusCode, made.body).toBe(201);
    expect(made.bundle?.pack.payload.runtimeAssetStatus.runtimePackageId).toBe(published?.id);
  });
});
