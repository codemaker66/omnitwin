import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { getUserByClerkId, type JwtUser } from "../middleware/auth.js";
import { eventRoutes } from "../routes/events.js";
import { onboardingRoutes } from "../routes/onboarding.js";

// The roles lane added manager, sales and caterer, and the vocabulary
// migrations are what let PostgreSQL hold them. This suite proves it on real
// constraints: the migrated platform database admits the new roles wherever
// the application stores one.
//
// Platform gate only: the explicitly owned disposable database. Never .env,
// never DATABASE_URL.
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "55477"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("Role vocabulary tests require the explicitly owned disposable platform database");
  }
}

const NEW_ROLES = ["manager", "sales", "caterer"] as const;

function bearer(user: JwtUser): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify(user)}` };
}

describe.skipIf(target === undefined)("the widened role vocabulary on the migrated platform database", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, application_name: `role-vocabulary-${randomUUID()}`, max: 5 });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(onboardingRoutes, { db, prefix: "/onboarding" });
    await server.register(eventRoutes, { db, prefix: "/events" });
    await server.ready();
  });
  afterAll(async () => { await server?.close(); await pool?.end(); });

  async function venue(): Promise<string> {
    const id = randomUUID();
    await db.insert(schema.venues).values({ id, name: "Synthetic role vocabulary venue", slug: `roles-${id}`, address: "Test only" });
    return id;
  }

  async function platformAdmin(): Promise<JwtUser> {
    const id = randomUUID();
    const user: JwtUser = { id, email: `${id}@test.invalid`, name: "Platform fixture admin", role: "admin", platformRole: "admin", venueId: null };
    await db.insert(schema.users).values({ id, email: user.email, name: user.name, role: "admin", platformRole: "admin" });
    return user;
  }

  // Onboarding offers every venue role, and a membership stores both of its
  // roles under their own CHECKs. Before the workspace vocabulary migration
  // this invitation was a 23514 answered as a server error.
  it("invites manager, sales and caterer through managed onboarding and admits each at sign-in", async () => {
    const venueId = await venue();
    const admin = await platformAdmin();
    const suffix = randomUUID();
    const email = (role: string): string => `${role}-${suffix}@test.invalid`;
    const response = await server.inject({ method: "POST", url: "/onboarding/managed-workspaces", headers: bearer(admin), payload: {
      organisationName: `Role vocabulary organisation ${suffix}`,
      existingVenueId: venueId,
      ownerInvite: { email: email("owner"), workspaceRole: "owner", venueRole: "admin" },
      staffInvites: NEW_ROLES.map((role) => ({ email: email(role), workspaceRole: role, venueRole: role })),
      entitlement: { planKey: "managed_deployment", billingProvider: "none" },
    } });
    expect(response.statusCode, response.body).toBe(201);

    for (const role of NEW_ROLES) {
      const membership = () => db.select({ role: schema.workspaceMemberships.role, venueRole: schema.workspaceMemberships.venueRole,
        status: schema.workspaceMemberships.status }).from(schema.workspaceMemberships)
        .where(eq(schema.workspaceMemberships.email, email(role)));
      expect(await membership(), role).toEqual([{ role, venueRole: role, status: "invited" }]);

      const user = await getUserByClerkId(db, `user_${role}_${suffix}`, email(role));
      expect(user, role).toMatchObject({ role, platformRole: "none", venueId });
      expect(await membership(), role).toEqual([{ role, venueRole: role, status: "active" }]);
    }
  });

  // A manager writes events, and every write records its actor on the plan
  // change feed. That column's CHECK is one the vocabulary migration widened;
  // without it this edit is a 23514 and a 500.
  it("records a manager's event edit on the plan-change feed", async () => {
    const venueId = await venue();
    const managerId = randomUUID();
    const eventId = randomUUID();
    const manager: JwtUser = { id: managerId, email: `${managerId}@test.invalid`, name: "Test manager", role: "manager", platformRole: "none", venueId };
    await db.insert(schema.users).values({ id: managerId, venueId, name: manager.name, email: manager.email, role: "manager" });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: managerId, name: "Manager test dinner", guestCount: 120,
      startsAt: new Date("2026-11-02T18:00:00Z"), endsAt: new Date("2026-11-02T23:00:00Z") });

    const response = await server.inject({ method: "PATCH", url: `/events/${eventId}`, headers: bearer(manager), payload: { guestCount: 140 } });
    expect(response.statusCode, response.body).toBe(200);
    const changes = await db.select({ actorRole: schema.eventPlanChanges.actorRole }).from(schema.eventPlanChanges)
      .where(and(eq(schema.eventPlanChanges.eventId, eventId), eq(schema.eventPlanChanges.actorUserId, managerId)));
    expect(changes.length).toBeGreaterThan(0);
    expect(new Set(changes.map((change) => change.actorRole))).toEqual(new Set(["manager"]));
  });

  it("still refuses a role outside the vocabulary wherever one is stored", async () => {
    const venueId = await venue();
    await expect(pool.query("INSERT INTO users (email, name, role) VALUES ($1, 'Unlisted role', 'sous_chef')", [`${randomUUID()}@test.invalid`]))
      .rejects.toMatchObject({ code: "23514", constraint: "users_role_check" });
    await expect(pool.query("INSERT INTO user_invitations (email, role, venue_id) VALUES ($1, 'sous_chef', $2)", [`${randomUUID()}@test.invalid`, venueId]))
      .rejects.toMatchObject({ code: "23514", constraint: "user_invitations_role_check" });
    // A membership holds two roles, each under a check of its own. PostgreSQL asks both before it looks for the workspace.
    const membership = "INSERT INTO workspace_memberships (workspace_id, email, role, venue_role) VALUES ($1, $2, $3, $4)";
    await expect(pool.query(membership, [randomUUID(), `${randomUUID()}@test.invalid`, "sous_chef", "staff"]))
      .rejects.toMatchObject({ code: "23514", constraint: "workspace_memberships_role_check" });
    await expect(pool.query(membership, [randomUUID(), `${randomUUID()}@test.invalid`, "staff", "sous_chef"]))
      .rejects.toMatchObject({ code: "23514", constraint: "workspace_memberships_venue_role_check" });
    for (const role of NEW_ROLES) {
      const id = randomUUID();
      await db.insert(schema.users).values({ id, email: `${id}@test.invalid`, name: `New ${role}`, role, venueId });
    }
  });
});
