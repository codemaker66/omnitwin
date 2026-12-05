import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import websocket from "@fastify/websocket";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import {
  TRADES_HALL_ROOM_FLOORS,
  placementsOutsideFloor,
  storedMillimetres,
  type EventArchitectRun,
  type FloorPlanPoint,
} from "@omnitwin/types";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { eventArchitectRoutes } from "../routes/event-architect.js";
import { placedObjectRoutes } from "../routes/placed-objects.js";
import { publicConfigRoutes } from "../routes/public-configs.js";
import { EventArchitectPlacementOutOfBoundsError } from "../services/event-architect.js";
import { extractEventSheet } from "../services/event-sheet-extractor.js";
import { assembleSheetDataV2 } from "../services/hallkeeper-sheet-v2-data.js";
import { loadExtractionInputs } from "../services/sheet-snapshot.js";
import { classifyZoneV2, roomFrameOf } from "../services/spatial-classifier-v2.js";
import { GuestSaveBudget } from "../services/guest-save-budget.js";
import { persistAutoSaveSnapshot, registerAutoSave, type ObjectData, type WsUser } from "../ws/auto-save.js";

// ---------------------------------------------------------------------------
// T-773 R1: every write path judges a placed piece against its room's stored
// floor when the piece is new or moved, and never re-judges a piece re-sent
// where it already stands. On the migrated disposable platform database,
// through the real routes, the real socket and the real Event Architect.
//
// The compatibility case is the one R2 needs: a piece saved inside a room's
// old outline (today's stored rectangle) still saves, unmoved, after the
// room's row takes a smaller drawn floor; moved, it is judged.
//
// The socket's own commit cannot land on a migrated database
// (configuration_layout_revisions' source check has never admitted
// 'websocket_autosave'; T-775). So its gate is proved by where a save stops:
// a refused snapshot ends at the gate with nothing written, and an admitted
// one gets past the gate to that check. If T-775 admits the source, the
// admitted cases here must then expect "saved".
//
// Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Placement floor tests require the explicit disposable platform database");
  }
}

// The real engine, with a hook that can bend one run's output: the guard is
// for a bug in the planner, which the real engine does not have.
const architect = vi.hoisted(() => ({ bend: null as ((run: EventArchitectRun) => EventArchitectRun) | null }));
// A planner bug refused below 500 never reaches the error normaliser's 5xx
// capture, so it is reported to Sentry on its own; this records the report.
const sentry = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock("../observability/sentry.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../observability/sentry.js")>(),
  captureBackgroundError: sentry.report,
}));
vi.mock("@omnitwin/types", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@omnitwin/types")>();
  return {
    ...actual,
    runEventArchitect: (request: Parameters<typeof actual.runEventArchitect>[0]): EventArchitectRun => {
      const run = actual.runEventArchitect(request);
      return architect.bend === null ? run : architect.bend(run);
    },
  };
});

function rectangle(halfWidth: number, halfLength: number): FloorPlanPoint[] {
  return [
    { x: -halfWidth, y: -halfLength }, { x: halfWidth, y: -halfLength },
    { x: halfWidth, y: halfLength }, { x: -halfWidth, y: halfLength },
  ];
}

/** The Reception Room's seed rectangle, +/-6.7 x +/-5.6: what production stored before T-773's data release. */
const STORED_RECTANGLE = rectangle(6.7, 5.6);
/** The drawn Reception Room, as T-773's migration writes it: |x| <= 4.8 for z in [-6, 1], |x| <= 3.65 for z in [1, 6]. */
const DRAWN_FLOOR: readonly FloorPlanPoint[] = TRADES_HALL_ROOM_FLOORS["reception-room"].outline;
/** The drawn Saloon, +/-5.95 x +/-3.45 with four 0.6 m alcoves. */
const DRAWN_SALOON: readonly FloorPlanPoint[] = TRADES_HALL_ROOM_FLOORS.saloon.outline;
/** The Robert Adam Room: its seed rectangle, +/-4.85 x +/-2.8, and its drawn floor, y from -3.7 to +9.0. */
const ADAM_RECTANGLE: readonly FloorPlanPoint[] = TRADES_HALL_ROOM_FLOORS["robert-adam-room"].supersedes[0].outline;
const ADAM_FLOOR: readonly FloorPlanPoint[] = TRADES_HALL_ROOM_FLOORS["robert-adam-room"].outline;

interface Refusal {
  readonly error: string;
  readonly code: string;
  readonly details: { readonly invalid: readonly { index: number; positionX: number; positionZ: number }[]; readonly candidateId?: string };
}

interface SavedRow {
  readonly id: string;
  readonly positionX: string;
  readonly positionZ: string;
}

interface Frame {
  readonly type: string;
  readonly code?: string;
  readonly [key: string]: unknown;
}

/** The PostgreSQL error a drizzle query error carries, wherever it is in the cause chain. */
function databaseErrorOf(error: unknown): { code?: string; constraint?: string } | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === "object" && current !== null; depth += 1) {
    if ("code" in current && typeof current.code === "string" && /^[0-9A-Z]{5}$/.test(current.code)) {
      return current as { code?: string; constraint?: string };
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return null;
}

describe.skipIf(target === undefined)("a placed piece is judged against its room's floor when new or moved (T-773)", () => {
  const applicationName = `placement_floor_${randomUUID()}`;
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  const saveBudget = new GuestSaveBudget();
  const charge = vi.spyOn(saveBudget, "charge");
  /** The server's error-level log lines, as pino writes them (one JSON object each). */
  const errorLog: string[] = [];
  const ownerId = randomUUID();
  const chairId = randomUUID();
  const owner: WsUser = { userId: ownerId, userRole: "planner", platformRole: "none", userVenueId: null, clerkId: null };

  function authHeaders(): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify({ id: ownerId, email: `${ownerId}@floor.invalid`,
      role: "planner", platformRole: "none", venueId: null })}` };
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 4,
      options: "-c statement_timeout=15000 -c lock_timeout=12000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.users).values({ id: ownerId, name: "Floor owner", email: `${ownerId}@floor.invalid`, role: "planner" });
    await db.insert(schema.assetDefinitions).values({ id: chairId, name: "TEST ONLY chair", category: "chair",
      widthM: "0.5", depthM: "0.5", heightM: "0.9" });
    server = Fastify({ logger: { level: "error", stream: { write: (line: string) => { errorLog.push(line); } } } });
    await server.register(websocket);
    await server.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
    await server.register(publicConfigRoutes, { db, prefix: "/public", saveBudget });
    await server.register(eventArchitectRoutes, { db, prefix: "/event-architect" });
    await registerAutoSave(server, db);
    await server.ready();
  }, 60_000);

  afterEach(() => {
    architect.bend = null;
    charge.mockClear();
    sentry.report.mockClear();
    errorLog.length = 0;
  });

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  // --- fixtures -------------------------------------------------------------

  function bounds(outline: readonly FloorPlanPoint[]) {
    const xs = outline.map((point) => point.x);
    const ys = outline.map((point) => point.y);
    return { widthM: (Math.max(...xs) - Math.min(...xs)).toFixed(2), lengthM: (Math.max(...ys) - Math.min(...ys)).toFixed(2) };
  }

  /** A venue of its own with one room whose stored outline is `outline`. */
  async function room(outline: readonly FloorPlanPoint[], slug = "reception-room"): Promise<{ venueId: string; spaceId: string }> {
    const venueId = randomUUID();
    const spaceId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY floor venue", slug: `floor-${venueId}`, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug, heightM: "4", floorPlanOutline: [...outline], ...bounds(outline) });
    return { venueId, spaceId };
  }

  /** The room's row takes a new outline, as R2's migration will write the drawn floor. */
  async function reshape(spaceId: string, outline: readonly FloorPlanPoint[]): Promise<void> {
    await db.update(schema.spaces).set({ floorPlanOutline: [...outline], ...bounds(outline) }).where(eq(schema.spaces.id, spaceId));
  }

  async function layout(where: { venueId: string; spaceId: string }, guest: boolean): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.configurations).values({ id, spaceId: where.spaceId, venueId: where.venueId, name: "TEST ONLY floor layout",
      layoutStyle: "dinner-banquet", userId: guest ? null : ownerId, isPublicPreview: guest });
    return id;
  }

  function piece(positionX: number, positionZ: number, extra: { id?: string; rotationY?: number; positionY?: number } = {}) {
    return { assetDefinitionId: chairId, positionX, positionY: extra.positionY ?? 0, positionZ,
      rotationX: 0, rotationY: extra.rotationY ?? 0, rotationZ: 0, scale: 1, sortOrder: 0,
      ...(extra.id === undefined ? {} : { id: extra.id }) };
  }

  async function batch(configId: string, revision: number, objects: readonly ReturnType<typeof piece>[], guest: boolean): Promise<LightMyRequestResponse> {
    return server.inject({ method: "POST",
      url: guest ? `/public/configurations/${configId}/objects/batch` : `/configurations/${configId}/objects/batch`,
      headers: guest ? {} : authHeaders(), payload: { expectedRevision: revision, objects } });
  }

  async function saved(configId: string, revision: number, objects: readonly ReturnType<typeof piece>[], guest: boolean): Promise<{ objects: SavedRow[]; revision: number }> {
    const response = await batch(configId, revision, objects, guest);
    expect(response.statusCode, response.body).toBe(200);
    return response.json<{ data: { objects: SavedRow[]; revision: number } }>().data;
  }

  function refusal(response: LightMyRequestResponse): Refusal {
    expect(response.statusCode, response.body).toBe(422);
    const body = response.json<Refusal>();
    expect(body.code).toBe("PLACEMENT_OUT_OF_BOUNDS");
    expect(body.error).toBe("One or more placements fall outside the space's floor plan.");
    return body;
  }

  async function stored(configId: string) {
    return db.select({ id: schema.placedObjects.id, positionX: schema.placedObjects.positionX, positionZ: schema.placedObjects.positionZ })
      .from(schema.placedObjects).where(eq(schema.placedObjects.configurationId, configId));
  }

  async function revisionOf(configId: string): Promise<number | undefined> {
    const [row] = await db.select({ revision: schema.configurations.revision }).from(schema.configurations)
      .where(eq(schema.configurations.id, configId));
    return row?.revision;
  }

  /**
   * A layout holding one piece at (5.5, 0): inside the stored rectangle, where
   * it was saved, and 0.7 m beyond the drawn floor's side wall, which the
   * room's row holds now.
   */
  async function pieceBeyondTheNewWall(guest: boolean) {
    const where = await room(STORED_RECTANGLE);
    const configId = await layout(where, guest);
    const first = await saved(configId, 1, [piece(5.5, 0), piece(0, 0)], guest);
    await reshape(where.spaceId, DRAWN_FLOOR);
    const [beyond, inside] = first.objects;
    if (beyond === undefined || inside === undefined) throw new Error("The first save returned too few pieces");
    return { where, configId, revision: first.revision, beyondId: beyond.id, insideId: inside.id };
  }

  // --- PostgreSQL's own rounding --------------------------------------------

  it("models numeric(8,3) exactly: the millimetre PostgreSQL stores for the text the API sends", async () => {
    // Rounding the binary double (Math.round(|v| * 1000)) loses a millimetre
    // on each of these; PostgreSQL rounds the text. Checked below.
    const binaryRoundingMisses = [8.1665, -16.3815, 0.5005, -2.0035, 4.0005, -4.0245, 8.0095, 16.0005, -16.0175];
    const values = [4.8005, -4.8005, 4.80049999, 1.0005, 10.0015, 2.675, 0.0005, -0.0005, -0.0004, 1e-7, 5e-7,
      4.8000001, 5.5004, 5.5005, -3.6505, 99999.999, 6.55, 12, ...binaryRoundingMisses];
    let state = 773;
    const next = (): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return state;
    };
    for (let index = 0; index < 400; index += 1) {
      const whole = (next() % 40_000) - 20_000;
      const tail = next();
      // Values on the half millimetre, and with long tails either side of it.
      values.push((whole + 0.5) / 1000, (whole * 10 + (tail % 10)) / 10_000, (whole * 1_000_000 + (tail % 1_000_000)) / 1e9);
    }
    const { rows } = await pool.query<{ sent: string; kept: string }>(
      `SELECT sent, sent::numeric(8,3)::text AS kept
       FROM unnest($1::text[]) WITH ORDINALITY AS given(sent, at) ORDER BY at`, [values.map((value) => String(value))]);
    expect(rows).toHaveLength(values.length);
    for (const [index, row] of rows.entries()) {
      const value = values[index] ?? Number.NaN;
      expect(row.sent).toBe(String(value));
      expect(storedMillimetres(value), `${row.sent} is stored as ${row.kept}`).toBe(Math.round(Number(row.kept) * 1000));
    }
    const keptBy = new Map(rows.map((row) => [row.sent, Math.round(Number(row.kept) * 1000)]));
    for (const value of binaryRoundingMisses) {
      expect(Math.sign(value) * Math.round(Math.abs(value) * 1000), `binary rounding of ${String(value)} must miss what PostgreSQL keeps`)
        .not.toBe(keptBy.get(String(value)));
    }
  });

  // --- the two layout saves -------------------------------------------------

  describe.each([["signed-in", false], ["guest", true]] as const)("the %s batch", (_name, guest) => {
    it("refuses a new piece whose centre is off the floor, names it, and writes nothing", async () => {
      const where = await room(DRAWN_FLOOR);
      const configId = await layout(where, guest);
      const body = refusal(await batch(configId, 1, [piece(0, 0), piece(5.5, 0)], guest));
      expect(body.details.invalid).toEqual([{ index: 1, positionX: 5.5, positionZ: 0 }]);
      expect(await stored(configId)).toEqual([]);
      expect(await revisionOf(configId)).toBe(1);
    });

    it("keeps saving a piece re-sent where it stands, though the room's floor no longer holds it", async () => {
      const at = await pieceBeyondTheNewWall(guest);
      // Exactly as stored, as the planner may hold it unrounded, and turned or raised in place.
      let revision = at.revision;
      for (const sent of [piece(5.5, 0, { id: at.beyondId }), piece(5.5000001, 0.0000004, { id: at.beyondId }),
        piece(5.5, 0, { id: at.beyondId, rotationY: 1.2, positionY: 0.4 })]) {
        revision = (await saved(at.configId, revision, [sent, piece(0, 0, { id: at.insideId })], guest)).revision;
      }
      // Its neighbours can still move and be added.
      const next = await saved(at.configId, revision, [piece(5.5, 0, { id: at.beyondId }), piece(1, 1, { id: at.insideId }), piece(-2, -2)], guest);
      expect(next.objects.map((row) => [row.positionX, row.positionZ])).toEqual([["5.500", "0.000"], ["1.000", "1.000"], ["-2.000", "-2.000"]]);
    });

    it("judges that piece once it moves more than half a millimetre, and not when it moves less", async () => {
      const at = await pieceBeyondTheNewWall(guest);
      const tooFar = refusal(await batch(at.configId, at.revision, [piece(0, 0, { id: at.insideId }), piece(5.51, 0, { id: at.beyondId })], guest));
      expect(tooFar.details.invalid).toEqual([{ index: 1, positionX: 5.51, positionZ: 0 }]);
      refusal(await batch(at.configId, at.revision, [piece(5.5, 0.0006, { id: at.beyondId })], guest));
      // 5.5004 is stored as 5.500: where it stands.
      const nudged = await saved(at.configId, at.revision, [piece(5.5004, 0, { id: at.beyondId })], guest);
      expect(nudged.objects.map((row) => row.positionX)).toEqual(["5.500"]);
      // Into the floor, then out again: once moved, it is judged like any other.
      const inside = await saved(at.configId, nudged.revision, [piece(4.0, 0, { id: at.beyondId })], guest);
      refusal(await batch(at.configId, inside.revision, [piece(5.5, 0, { id: at.beyondId })], guest));
    });

    it("never lets half-millimetre re-sends walk a piece through a wall", async () => {
      const where = await room(DRAWN_FLOOR);
      const configId = await layout(where, guest);
      // 1 mm beyond the wall at x = 4.8 is on the floor; each half-millimetre
      // step outwards would be stored a millimetre further out.
      const first = await saved(configId, 1, [piece(4.801, 0)], guest);
      const id = first.objects[0]?.id;
      if (id === undefined) throw new Error("No piece saved");
      refusal(await batch(configId, first.revision, [piece(4.8015, 0, { id })], guest));
      expect(await stored(configId)).toEqual([{ id, positionX: "4.801", positionZ: "0.000" }]);
    });

    it("admits a centre one millimetre beyond the wall and refuses two", async () => {
      const where = await room(DRAWN_FLOOR);
      const configId = await layout(where, guest);
      refusal(await batch(configId, 1, [piece(4.802, 0)], guest));
      refusal(await batch(configId, 1, [piece(0, 6.002)], guest));
      const edge = await saved(configId, 1, [piece(4.801, 0), piece(0, 6.001), piece(-4.8, -6.0), piece(3.65, 3.0)], guest);
      expect(edge.objects).toHaveLength(4);
    });

    it("judges a piece of another layout, sent under its id, as new", async () => {
      const at = await pieceBeyondTheNewWall(guest);
      const otherConfig = await layout(at.where, guest);
      const body = refusal(await batch(otherConfig, 1, [piece(5.5, 0, { id: at.beyondId })], guest));
      expect(body.details.invalid.map((row) => row.index)).toEqual([0]);
    });

    it("judges every entry of a repeated id against where the piece stands", async () => {
      const at = await pieceBeyondTheNewWall(guest);
      const body = refusal(await batch(at.configId, at.revision,
        [piece(5.5, 0, { id: at.beyondId }), piece(5.6, 0, { id: at.beyondId })], guest));
      expect(body.details.invalid.map((row) => row.index)).toEqual([1]);
    });

    it("answers a stale revision before a piece off the floor", async () => {
      const where = await room(DRAWN_FLOOR);
      const configId = await layout(where, guest);
      const response = await batch(configId, 7, [piece(5.5, 0)], guest);
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json<{ code: string }>().code).toBe("REVISION_CONFLICT");
    });
  });

  it("charges a guest's save allowance only for a save it keeps", async () => {
    const where = await room(DRAWN_FLOOR);
    const configId = await layout(where, true);
    refusal(await batch(configId, 1, [piece(5.5, 0)], true));
    expect(charge).not.toHaveBeenCalled();
    await saved(configId, 1, [piece(4.5, 0)], true);
    expect(charge).toHaveBeenCalledTimes(1);
  });

  it("judges each room by its own outline, whatever the room is called", async () => {
    const small = await room([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], "saloon");
    const smallLayout = await layout(small, false);
    refusal(await batch(smallLayout, 1, [piece(5.0, 0.0)], false));
    await saved(smallLayout, 1, [piece(1.0, 1.0)], false);
    const saloon = await room(DRAWN_SALOON, "saloon");
    const saloonLayout = await layout(saloon, false);
    refusal(await batch(saloonLayout, 1, [piece(6.2, 0.0)], false));
    await saved(saloonLayout, 1, [piece(6.3, -1.0), piece(-6.3, 1.0)], false);
  });

  // --- the floors T-773's data release writes ----------------------------------

  describe.each([["signed-in", false], ["guest", true]] as const)("the %s batch, in the Robert Adam Room", (_name, guest) => {
    it("refuses a new lower-section piece against the seed rectangle, and saves it once the row holds the drawn floor", async () => {
      const where = await room(ADAM_RECTANGLE, "robert-adam-room");
      const configId = await layout(where, guest);
      // The lower section, a door recess, and the upper section's far corners: all on the drawn floor, none in the rectangle.
      const pieces = [piece(-2.9, 6.0), piece(-2.0, 8.85), piece(5.5, -3.5), piece(-5.5, 3.5)];
      const before = refusal(await batch(configId, 1, pieces, guest));
      expect(before.details.invalid.map((row) => row.index)).toEqual([0, 1, 2, 3]);
      await reshape(where.spaceId, ADAM_FLOOR);
      const after = await saved(configId, 1, pieces, guest);
      expect(after.objects.map((row) => [row.positionX, row.positionZ])).toEqual([["-2.900", "6.000"], ["-2.000", "8.850"], ["5.500", "-3.500"], ["-5.500", "3.500"]]);
      // Beyond the lower section's east wall, and inside the curved wall's bow: off the drawn floor.
      const beyond = refusal(await batch(configId, after.revision, [piece(1.0, 6.0), piece(-4.7, 6.2)], guest));
      expect(beyond.details.invalid.map((row) => row.index)).toEqual([0, 1]);
    });

    it("keeps saving, unmoved, a piece the seed rectangle admitted, through the change to the drawn floor", async () => {
      const where = await room(ADAM_RECTANGLE, "robert-adam-room");
      const configId = await layout(where, guest);
      // Every piece the rectangle admits stands on the drawn floor too: the drawn floor contains it.
      const first = await saved(configId, 1, [piece(4.8, 2.75), piece(-4.8, -2.75), piece(0, 0)], guest);
      await reshape(where.spaceId, ADAM_FLOOR);
      const ids = first.objects.map((row) => row.id);
      const again = await saved(configId, first.revision, ids.map((id, index) => piece([4.8, -4.8, 0][index] ?? 0, [2.75, -2.75, 0][index] ?? 0, { id })), guest);
      expect(again.objects).toHaveLength(3);
    });
  });

  it("creates and moves a single piece into the Robert Adam Room's lower section once the row holds the drawn floor", async () => {
    const where = await room(ADAM_RECTANGLE, "robert-adam-room");
    const configId = await layout(where, false);
    const create = (positionX: number, positionZ: number) => server.inject({ method: "POST", url: `/configurations/${configId}/objects`,
      headers: authHeaders(), payload: { assetDefinitionId: chairId, positionX, positionY: 0, positionZ } });
    refusal(await create(-2.9, 6.0));
    const upper = await create(0, 0);
    expect(upper.statusCode, upper.body).toBe(201);
    const id = upper.json<{ data: { id: string } }>().data.id;
    const edit = (payload: Record<string, unknown>) => server.inject({ method: "PATCH",
      url: `/configurations/${configId}/objects/${id}`, headers: authHeaders(), payload });
    refusal(await edit({ positionX: -2.9, positionZ: 6.0 }));
    await reshape(where.spaceId, ADAM_FLOOR);
    const created = await create(-2.9, 6.0);
    expect(created.statusCode, created.body).toBe(201);
    const moved = await edit({ positionX: -2.0, positionZ: 8.85 });
    expect(moved.statusCode, moved.body).toBe(200);
    refusal(await edit({ positionX: 1.0, positionZ: 6.0 }));
    expect((await stored(configId)).map((row) => [row.positionX, row.positionZ]).sort()).toEqual([["-2.000", "8.850"], ["-2.900", "6.000"]]);
  });

  // The Robert Adam Room's stored floor runs from z = -3.7 to +9.0: both sheet paths classify a piece by its frame.
  it("zones a lower-section Robert Adam piece by the floor's frame, in the live sheet and in the snapshot's extraction", async () => {
    const where = await room(ADAM_FLOOR, "robert-adam-room");
    const configId = await layout(where, false);
    const [projector] = await db.select({ id: schema.assetDefinitions.id }).from(schema.assetDefinitions)
      .where(eq(schema.assetDefinitions.name, "Laser Projector")).limit(1);
    if (projector === undefined) throw new Error("The catalogue's projector is not registered");
    await db.insert(schema.placedObjects).values({ configurationId: configId, assetDefinitionId: projector.id,
      positionX: "-2.9", positionY: "0", positionZ: "6", coordinateWriteToken: randomUUID() });
    const frame = roomFrameOf({ ...bounds(ADAM_FLOOR), floorPlanOutline: ADAM_FLOOR });
    const expected = classifyZoneV2(-2.9, 6, frame);
    // The centred arithmetic would have put it against the south wall.
    expect(classifyZoneV2(-2.9, 6, { widthM: frame.widthM, lengthM: frame.lengthM })).toBe("South wall");
    expect(expected).not.toBe("South wall");

    const sheet = await assembleSheetDataV2(db, configId, "http://127.0.0.1");
    const zones = (sheet?.payload.phases ?? []).flatMap((phase) => phase.zones)
      .filter((zone) => zone.rows.some((row) => row.name === "Laser Projector")).map((zone) => zone.zone);
    expect(zones).toEqual([expected]);

    const inputs = await loadExtractionInputs(db, configId);
    if (inputs === null) throw new Error("No extraction inputs");
    const sources = extractEventSheet(inputs).implicitRequirements.flatMap((requirement) => requirement.sources);
    expect(sources.length).toBeGreaterThan(0);
    expect(new Set(sources.map((source) => source.zone))).toEqual(new Set([expected]));
  });

  // --- single-piece create and edit ------------------------------------------

  it("judges a single new piece: refused off the floor, admitted to a millimetre beyond the wall", async () => {
    const where = await room(DRAWN_FLOOR);
    const configId = await layout(where, false);
    const create = (positionX: number, positionZ: number) => server.inject({ method: "POST", url: `/configurations/${configId}/objects`,
      headers: authHeaders(), payload: { assetDefinitionId: chairId, positionX, positionY: 0, positionZ } });
    const outside = refusal(await create(5.5, 0));
    expect(outside.details.invalid).toEqual([{ index: 0, positionX: 5.5, positionZ: 0 }]);
    refusal(await create(4.802, 0));
    const edge = await create(4.801, 0);
    expect(edge.statusCode, edge.body).toBe(201);
    expect(await stored(configId)).toHaveLength(1);
  });

  it("judges a single-piece edit only when it moves the piece", async () => {
    const at = await pieceBeyondTheNewWall(false);
    const edit = (payload: Record<string, unknown>) => server.inject({ method: "PATCH",
      url: `/configurations/${at.configId}/objects/${at.beyondId}`, headers: authHeaders(), payload });
    for (const payload of [{ rotationY: 0.5 }, { positionX: 5.5 }, { positionX: 5.5000001, positionZ: 0 }, { positionZ: 0.0004 }, { positionY: 0.3 }]) {
      const response = await edit(payload);
      expect(response.statusCode, `${JSON.stringify(payload)}: ${response.body}`).toBe(200);
    }
    const moved = refusal(await edit({ positionZ: 0.01 }));
    expect(moved.details.invalid).toEqual([{ index: 0, positionX: 5.5, positionZ: 0.01 }]);
    refusal(await edit({ positionX: 5.51 }));
    expect((await edit({ positionX: 4.0 })).statusCode).toBe(200);
    refusal(await edit({ positionX: 5.5 }));
    expect((await stored(at.configId)).find((row) => row.id === at.beyondId)).toMatchObject({ positionX: "4.000", positionZ: "0.000" });
  });

  it("judges a single-piece edit where the piece stands when it is written, so a move landing first is never mixed into a pair nobody judged", async () => {
    // P stands at (5.5, -2.0), saved inside the old outline: in the strip the
    // drawn floor leaves out, so a re-send of its x is not judged.
    const where = await room(STORED_RECTANGLE);
    const configId = await layout(where, false);
    const first = await saved(configId, 1, [piece(5.5, -2.0), piece(0, 0)], false);
    await reshape(where.spaceId, DRAWN_FLOOR);
    const pieceId = first.objects[0]?.id;
    if (pieceId === undefined) throw new Error("No piece saved");

    // A layout save on a second connection, its transaction open: the
    // revision advance holds the layout's row, as the batch's does, and P
    // moves to (3.0, 3.0), inside the drawn floor's lower section.
    const holder = await pool.connect();
    let open = false;
    try {
      await holder.query("BEGIN");
      open = true;
      await holder.query("UPDATE configurations SET revision = revision + 1, updated_at = now() WHERE id = $1", [configId]);
      await holder.query(
        "UPDATE placed_objects SET position_x = 3.0, position_z = 3.0, coordinate_write_token = gen_random_uuid() WHERE id = $1", [pieceId]);
      const holderPid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;

      // The edit re-sends P's x as it last read it. It must wait for the save.
      const pending = server.inject({ method: "PATCH", url: `/configurations/${configId}/objects/${pieceId}`,
        headers: authHeaders(), payload: { positionX: 5.5 } });
      let waiting = false;
      for (let attempt = 0; attempt < 500 && !waiting; attempt += 1) {
        const blocked = await pool.query<{ n: string }>(
          "SELECT count(*)::text AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [holderPid]);
        waiting = Number(blocked.rows[0]?.n) > 0;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(waiting, "the edit never waited behind the save").toBe(true);
      await holder.query("COMMIT");
      open = false;

      // Judged where P stands once the save has landed: x = 5.5 with z = 3.0
      // is a move, and off the floor. Neither pair is mixed into the other.
      const body = refusal(await pending);
      expect(body.details.invalid).toEqual([{ index: 0, positionX: 5.5, positionZ: 3 }]);
      expect((await stored(configId)).find((row) => row.id === pieceId)).toMatchObject({ positionX: "3.000", positionZ: "3.000" });
    } finally {
      if (open) await holder.query("ROLLBACK");
      holder.release();
    }
  }, 60_000);

  // --- the socket -------------------------------------------------------------

  function socketPiece(positionX: number, positionZ: number, id?: string): ObjectData {
    return { ...(id === undefined ? {} : { id }), assetId: chairId, position: { x: positionX, y: 0, z: positionZ },
      rotation: { x: 0, y: 0, z: 0 }, scale: 1 };
  }

  it("refuses a socket snapshot holding a new piece off the floor, at the gate, writing nothing", async () => {
    const where = await room(DRAWN_FLOOR);
    const configId = await layout(where, false);
    const result = await persistAutoSaveSnapshot(db, configId, owner,
      { expectedRevision: 1, updates: [socketPiece(0, 0), socketPiece(5.5, 0)], deletes: [] });
    expect(result).toEqual({ status: "placement-out-of-bounds", invalid: [{ index: 1, positionX: 5.5, positionZ: 0 }] });
    expect(await stored(configId)).toEqual([]);
    expect(await revisionOf(configId)).toBe(1);
  });

  it("refuses a socket snapshot moving a piece off the floor, and lets an unmoved one past the gate", async () => {
    const at = await pieceBeyondTheNewWall(false);
    const moved = await persistAutoSaveSnapshot(db, at.configId, owner,
      { expectedRevision: at.revision, updates: [socketPiece(5.51, 0, at.beyondId)], deletes: [] });
    expect(moved).toEqual({ status: "placement-out-of-bounds", invalid: [{ index: 0, positionX: 5.51, positionZ: 0 }] });
    // Unmoved, it passes the gate and stops at the revision log's source
    // check, which no socket save has ever passed on a migrated database (T-775).
    const unmoved = persistAutoSaveSnapshot(db, at.configId, owner,
      { expectedRevision: at.revision, updates: [socketPiece(5.5, 0, at.beyondId), socketPiece(0.5, 0.5)], deletes: [] });
    const failure = await unmoved.then(() => null, (error: unknown) => databaseErrorOf(error));
    expect(failure).toMatchObject({ code: "23514", constraint: "configuration_layout_revisions_source_check" });
    expect(await revisionOf(at.configId)).toBe(at.revision);
    expect((await stored(at.configId)).find((row) => row.id === at.beyondId)).toMatchObject({ positionX: "5.500" });
  });

  it("tells a socket client which pieces it refused", async () => {
    const where = await room(DRAWN_FLOOR);
    const configId = await layout(where, false);
    const ws = await server.injectWS(`/ws/configurations/${configId}`);
    const frames: Frame[] = [];
    const arrived = (type: string) => new Promise<Frame>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error(`No ${type} frame; received ${JSON.stringify(frames)}`)); }, 8_000);
      const look = () => {
        const found = frames.find((frame) => frame.type === type);
        if (found !== undefined) { clearTimeout(timer); resolve(found); return; }
        setTimeout(look, 20);
      };
      look();
    });
    ws.on("message", (raw: Buffer) => { frames.push(JSON.parse(raw.toString("utf-8")) as Frame); });
    try {
      ws.send(JSON.stringify({ type: "auth", token: JSON.stringify({ id: ownerId, role: "planner" }) }));
      await arrived("authenticated");
      ws.send(JSON.stringify({ type: "update_objects", expectedRevision: 1, objects: [socketPiece(1, 1), socketPiece(-5.5, 3)] }));
      ws.send(JSON.stringify({ type: "flush" }));
      const error = await arrived("error");
      expect(error).toMatchObject({
        code: "PLACEMENT_OUT_OF_BOUNDS",
        details: { invalid: [{ index: 1, positionX: -5.5, positionZ: 3 }] },
        pendingObjectCount: 2,
      });
    } finally {
      ws.terminate();
    }
    expect(await stored(configId)).toEqual([]);
  });

  // --- Event Architect --------------------------------------------------------

  async function architectRun(venueId: string, spaceId: string, staff: JwtUser, idempotencyKey: string) {
    return server.inject({ method: "POST", url: "/event-architect/runs",
      headers: { authorization: `Bearer ${JSON.stringify(staff)}` }, payload: {
        venueId, spaceId, idempotencyKey, brief: {
          eventName: "Floor check dinner", eventType: "dinner", guestCount: 30, layoutStyle: "dinner-rounds", budgetLimitMinor: null,
          preferredDate: null, startTime: null, endTime: null, serviceModel: "none", accessibilityRequirements: [], planningPrompt: null,
        },
      } });
  }

  async function architectRoom(): Promise<{ venueId: string; spaceId: string; staff: JwtUser }> {
    const where = await room([{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }], "synthetic-hall");
    const id = randomUUID();
    const staff: JwtUser = { id, email: `staff-${id}@floor.invalid`, name: "Test staff", role: "staff", platformRole: "none", venueId: where.venueId };
    await db.insert(schema.users).values({ id, email: staff.email, name: staff.name, role: "staff", venueId: where.venueId });
    return { ...where, staff };
  }

  it("lets Event Architect save the engine's own candidates, every piece on the floor", async () => {
    const { venueId, spaceId, staff } = await architectRoom();
    const response = await architectRun(venueId, spaceId, staff, `floor-ok-${randomUUID()}`);
    expect(response.statusCode, response.body).toBe(201);
    const run = response.json<{ data: { run: EventArchitectRun } }>().data.run;
    const outline: FloorPlanPoint[] = [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }];
    expect(run.candidates.length).toBeGreaterThan(0);
    for (const candidate of run.candidates) {
      const pieces = candidate.snapshot.objects.map((object) => ({ positionX: object.position.x, positionZ: object.position.z }));
      expect(pieces.length).toBeGreaterThan(0);
      expect(placementsOutsideFloor(pieces, outline)).toEqual([]);
    }
    expect(sentry.report).not.toHaveBeenCalled();
    expect(errorLog).toEqual([]);
  });

  it("refuses an Event Architect run whose candidate puts a piece off the floor, loudly, and writes none of it", async () => {
    const { venueId, spaceId, staff } = await architectRoom();
    let bentRun = "";
    let bentCandidate = "";
    let bentConfiguration = "";
    architect.bend = (run) => {
      const bent = structuredClone(run);
      const candidate = bent.candidates[bent.candidates.length - 1];
      const object = candidate?.snapshot.objects[2];
      if (candidate === undefined || object === undefined) throw new Error("The engine returned too little to bend");
      object.position.x = 30;
      bentRun = bent.runId;
      bentCandidate = candidate.candidateId;
      bentConfiguration = candidate.snapshot.configurationId;
      return bent;
    };
    const idempotencyKey = `floor-bent-${randomUUID()}`;
    const response = await architectRun(venueId, spaceId, staff, idempotencyKey);
    const body = refusalOfArchitect(response);
    expect(body.details.candidateId).toBe(bentCandidate);
    expect(body.details.invalid.map((row) => [row.index, row.positionX])).toEqual([[2, 30]]);

    // Loud: one error-level log line and one Sentry report, each naming the
    // run, the candidate and the room, and nothing about a person.
    const logged = errorLog.map((line) => JSON.parse(line) as { level: number; msg: string; [key: string]: unknown })
      .filter((line) => line.msg === "Event Architect planned a piece off its room's floor");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 50, runId: bentRun, candidateId: bentCandidate, spaceId, spaceSlug: "synthetic-hall" });
    expect(sentry.report).toHaveBeenCalledTimes(1);
    const [reported, tags] = sentry.report.mock.calls[0] ?? [];
    expect(reported).toBeInstanceOf(EventArchitectPlacementOutOfBoundsError);
    expect(tags).toEqual({
      "route.method": "POST",
      "route.url": "/event-architect/runs",
      "event_architect.run": bentRun,
      "event_architect.candidate": bentCandidate,
      "event_architect.space": spaceId,
      "event_architect.room": "synthetic-hall",
    });
    for (const personal of [staff.id, staff.email, staff.name]) {
      expect(JSON.stringify(tags)).not.toContain(personal);
      expect(JSON.stringify(logged[0])).not.toContain(personal);
    }
    expect(await db.select({ id: schema.eventArchitectRuns.id }).from(schema.eventArchitectRuns)
      .where(and(eq(schema.eventArchitectRuns.createdBy, staff.id), eq(schema.eventArchitectRuns.idempotencyKey, idempotencyKey)))).toEqual([]);
    expect(await db.select({ id: schema.configurations.id }).from(schema.configurations)
      .where(eq(schema.configurations.spaceId, spaceId))).toEqual([]);
    expect(await stored(bentConfiguration)).toEqual([]);
  });

  function refusalOfArchitect(response: LightMyRequestResponse): Refusal {
    expect(response.statusCode, response.body).toBe(422);
    const body = response.json<Refusal>();
    expect(body.code).toBe("PLACEMENT_OUT_OF_BOUNDS");
    return body;
  }
});
