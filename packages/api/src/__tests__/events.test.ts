import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

const VENUE_ID = "00000000-0000-4000-8000-000000000001";
const EVENT_ID = "00000000-0000-4000-8000-000000000002";
const PHASE_ID = "00000000-0000-4000-8000-000000000003";
const CONFIG_ID = "00000000-0000-4000-8000-000000000004";
const OTHER_VENUE_ID = "00000000-0000-4000-8000-00000000000b";

function signToken(payload: { id: string; email: string; role: string; venueId: string | null }): string {
  return JSON.stringify(payload);
}

const adminToken = (): string => signToken({
  id: "00000000-0000-4000-8000-000000000099",
  email: "admin@test.com",
  role: "admin",
  venueId: VENUE_ID,
});

const roleToken = (role: "planner" | "staff" | "hallkeeper", venueId = VENUE_ID): string =>
  signToken({
    id: "00000000-0000-4000-8000-000000000099",
    email: `${role}@test.com`,
    role,
    venueId,
  });

function responseCode(body: string): unknown {
  const parsed: unknown = JSON.parse(body);
  return typeof parsed === "object" && parsed !== null && "code" in parsed
    ? (parsed as Readonly<Record<string, unknown>>)["code"]
    : undefined;
}

beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

describe("event routes", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/events",
      payload: { venueId: VENUE_ID, name: "Wedding" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("validates event creation status vocabulary", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { venueId: VENUE_ID, name: "Wedding", status: "production ready" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("accepts valid event creation payload before hitting the database", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: {
        venueId: VENUE_ID,
        name: "Wedding",
        eventType: "wedding",
        status: "draft",
        guestCount: 120,
      },
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
  });

  it("validates phase update placeholders without unsafe claims", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/event-phases/${PHASE_ID}`,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { densityStatus: "certified_safe" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("accepts valid phase update shape before hitting the database", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/event-phases/${PHASE_ID}`,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: {
        durationMinutes: 45,
        guestCount: 120,
        opsTasksCount: 8,
        reviewGatesCount: 2,
        densityStatus: "not_checked",
        densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
      },
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
  });

  it("validates nullable phase room identity at the HTTP boundary", async () => {
    for (const payload of [{ spaceId: VENUE_ID }, { spaceId: null }, {}]) {
      const response = await server.inject({
        method: "PATCH",
        url: `/event-phases/${PHASE_ID}`,
        headers: { authorization: `Bearer ${adminToken()}` },
        payload,
      });
      expect(response.statusCode).not.toBe(400);
    }
    const malformed = await server.inject({
      method: "PATCH",
      url: `/event-phases/${PHASE_ID}`,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: { spaceId: "not-a-uuid" },
    });
    expect(malformed.statusCode, malformed.body).toBe(400);
  });

  it("validates layout variant links", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/events/${EVENT_ID}/layout-variants`,
      headers: { authorization: `Bearer ${adminToken()}` },
      payload: {
        configurationId: CONFIG_ID,
        name: "Dinner option A",
        guestCount: 120,
      },
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
  });

  it("uses the shared default phase generator in event creation", async () => {
    const source = await readFile(resolve("src/routes/events.ts"), "utf-8");
    expect(source).toContain("defaultEventPhaseInputs(eventRow.eventType)");
    expect(source).toContain("Density not checked");
    expect(source).toContain("Staff conflicts not checked");
    expect(source).not.toContain("certified safe");
    expect(source).not.toContain("fire approved");
  });

  it("scopes scenario phase lookup to the event in the request path", async () => {
    const source = await readFile(resolve("src/routes/events.ts"), "utf-8");
    const scenarioRoute = source.slice(
      source.indexOf('server.post("/:id/scenarios"'),
      source.indexOf('server.post("/:id/layout-variants"'),
    );
    expect(scenarioRoute).toContain("eq(eventPhases.id, parsed.data.phaseId)");
    expect(scenarioRoute).toContain("eq(eventPhases.eventId, eventRow.id)");
    expect(scenarioRoute).toContain("EVENT_PHASE_MISMATCH");
  });

  it("rejects cross-venue configuration links before writing an event variant", async () => {
    const source = await readFile(resolve("src/routes/events.ts"), "utf-8");
    const variantRoute = source.slice(source.indexOf('server.post("/:id/layout-variants"'));
    // Both link routes share one check, made under a share lock on the layout
    // (release audit public-surface-1); the event row's venue is the authority.
    const check = source.slice(source.indexOf("async function lockLinkableLayout("), source.indexOf("function toIso("));
    expect(check).toContain("config.venueId !== eventVenueId");
    expect(check).toContain('code: "CONFIGURATION_VENUE_MISMATCH"');
    expect(check).toContain('.for("share")');
    expect(check).toContain('code: "CONFIGURATION_OWNER_IS_CUSTOMER"');
    expect(variantRoute).toContain("lockLinkableLayout(tx, request.user, configurationId, eventRow.venueId");
    expect(variantRoute.indexOf("lockLinkableLayout(tx"))
      .toBeLessThan(variantRoute.indexOf("tx.insert(layoutVariants)"));
  });

  it("pins event/phase ownership at the database boundary", async () => {
    const [schema, migration] = await Promise.all([
      readFile(resolve("src/db/schema.ts"), "utf-8"),
      readFile(resolve("drizzle/0045_event_scenario_phase_scope.sql"), "utf-8"),
    ]);
    expect(schema).toContain("event_phases_event_id_id_unique");
    expect(schema).toContain("event_scenarios_event_phase_fk");
    expect(migration).toContain('UNIQUE ("event_id", "id")');
    expect(migration).toContain('FOREIGN KEY ("event_id", "phase_id")');
    expect(migration).toContain('REFERENCES "event_phases" ("event_id", "id")');
    expect(migration).toContain('ON DELETE SET NULL ("phase_id")');
  });

  it("validates phase rooms against the persisted event venue before mutation", async () => {
    const source = await readFile(resolve("src/routes/events.ts"), "utf-8");
    expect(source).toContain("eventVenueContainsSpace");
    expect(source).toContain("eq(spaces.venueId, venueId)");
    expect(source).toContain("isNull(spaces.deletedAt)");
    expect(source).toContain('code: "EVENT_PHASE_SPACE_MISMATCH"');
    expect(source).toContain('surfaces.add("layout")');
    expect(source).toContain('surface === "layout"');
    const createPhase = source.slice(
      source.indexOf('server.post("/:id/phases"'),
      source.indexOf('server.post("/:id/scenarios"'),
    );
    expect(createPhase.indexOf("eventVenueContainsSpace"))
      .toBeLessThan(createPhase.indexOf("lockLiveRoom(tx, eventRow.venueId, roomId)"));
    expect(createPhase.indexOf("lockLiveRoom(tx, eventRow.venueId, roomId)"))
      .toBeLessThan(createPhase.indexOf("tx.insert(eventPhases)"));
  });
});

describe("event writes — role and tenant isolation", () => {
  const eventPayload = {
    venueId: VENUE_ID,
    name: "Wedding",
    status: "draft",
    guestCount: 120,
  };

  it.each(["planner", "hallkeeper"] as const)(
    "returns an exact 403 when %s attempts event creation",
    async (role) => {
      const response = await server.inject({
        method: "POST",
        url: "/events",
        headers: { authorization: `Bearer ${roleToken(role)}` },
        payload: eventPayload,
      });
      expect(response.statusCode, response.body).toBe(403);
      expect(responseCode(response.body)).toBe("FORBIDDEN");
    },
  );

  it("returns an exact venue-scope 403 before a staff cross-tenant create", async () => {
    const response = await server.inject({
      method: "POST",
      url: "/events",
      headers: { authorization: `Bearer ${roleToken("staff", OTHER_VENUE_ID)}` },
      payload: eventPayload,
    });
    expect(response.statusCode, response.body).toBe(403);
    expect(responseCode(response.body)).toBe("VENUE_SCOPE_MISMATCH");
  });

  it("gates every by-id event write before loading or mutating a row", async () => {
    const surfaces = [
      { method: "PATCH" as const, url: `/events/${EVENT_ID}`, payload: { name: "Renamed" } },
      { method: "POST" as const, url: `/events/${EVENT_ID}/phases`, payload: { name: "Dinner", durationMinutes: 60 } },
      { method: "POST" as const, url: `/events/${EVENT_ID}/scenarios`, payload: { name: "Rain plan" } },
      { method: "POST" as const, url: `/events/${EVENT_ID}/layout-variants`, payload: { name: "Option A" } },
      { method: "POST" as const, url: `/events/${EVENT_ID}/configuration-links`, payload: { configurationId: CONFIG_ID } },
      { method: "PATCH" as const, url: `/event-phases/${PHASE_ID}`, payload: { durationMinutes: 45 } },
    ];
    for (const surface of surfaces) {
      const response = await server.inject({
        ...surface,
        headers: { authorization: `Bearer ${roleToken("hallkeeper")}` },
      });
      expect(response.statusCode, `${surface.method} ${surface.url}: ${response.body}`).toBe(403);
      expect(responseCode(response.body)).toBe("FORBIDDEN");
    }
  });

  it("loads by-id rows before authorizing against their persisted venue", async () => {
    const source = await readFile(resolve("src/routes/events.ts"), "utf-8");
    expect(source).toContain("canWriteEvents(request.user, eventRow.venueId)");
    expect(source).toContain("canWriteEvents(request.user, joined.event.venueId)");
    expect(source).toContain("canWriteEvents(request.user, parsed.data.venueId)");
    expect(source).toContain("requireEventWriteRole(request, reply)");
  });
});

describe("event configuration links — the planner corridor's binding", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/events/${EVENT_ID}/configuration-links`,
      payload: { configurationId: CONFIG_ID },
    });
    expect(res.statusCode).toBe(401);
  });

  it("validates the configuration id and link vocabulary before database work", async () => {
    for (const payload of [
      { configurationId: "not-a-uuid" },
      { configurationId: CONFIG_ID, linkType: "invented_grant" },
      { configurationId: CONFIG_ID, unexpected: true },
    ]) {
      const res = await server.inject({
        method: "POST",
        url: `/events/${EVENT_ID}/configuration-links`,
        headers: { authorization: `Bearer ${adminToken()}` },
        payload,
      });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(responseCode(res.body)).toBe("VALIDATION_ERROR");
    }
  });

  it("checks the write role before it loads the event row", async () => {
    const source = await readFile(resolve("src/routes/events.ts"), "utf-8");
    const route = source.slice(
      source.indexOf('server.post("/:id/configuration-links"'),
      source.indexOf('server.get("/:id/phase-graph"'),
    );
    expect(route.length).toBeGreaterThan(0);
    expect(route.indexOf("requireEventWriteRole(request, reply)"))
      .toBeLessThan(route.indexOf("requireEventWriteAccess(db, request, reply"));
    // The venue of the loaded event row is the authority, and the link row is
    // made idempotent by the unique constraint rather than a read-then-write
    // precheck, which two simultaneous corridor opens would race past.
    expect(route).toContain("lockLinkableLayout(tx, request.user, parsed.data.configurationId, eventRow.venueId");
    expect(route).toContain("onConflictDoNothing");
  });
});
