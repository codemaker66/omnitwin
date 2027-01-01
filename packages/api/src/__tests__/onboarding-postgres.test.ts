import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { z } from "zod";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { getUserByClerkId, type JwtUser } from "../middleware/auth.js";
import { onboardingRoutes } from "../routes/onboarding.js";
import { venueRoutes } from "../routes/venues.js";

// This suite never reads DATABASE_URL or loads .env. Run only against its
// explicitly provisioned disposable loopback PostgreSQL database. A fresh schema
// contains all fixture writes; cleanup removes only this invocation's schema.
// Real SQL, CHECK/FK constraints and transactions run through the production
// handlers. The Neon transport is outside this fixture, and so is Clerk's own
// service: getUserByClerkId receives an already-verified identity. Only "who
// signs in, and as what" signs real tokens, with a key pair of its own.
const databaseUrl = process.env["VENVIEWER_ONBOARDING_TEST_DATABASE_URL"];
if (databaseUrl !== undefined) {
  const target = new URL(databaseUrl);
  // Loopback and this exact name are the safety; any port (CI serves 55476).
  if (!["postgres:", "postgresql:"].includes(target.protocol)
    || target.hostname !== "127.0.0.1"
    || target.pathname !== "/venviewer_onboarding_test"
    || target.search !== "" || target.hash !== "") {
    throw new Error("Onboarding tests require their explicit isolated loopback database");
  }
}

const VENUE = randomUUID();
const OTHER_VENUE = randomUUID();
const PLATFORM_ADMIN = randomUUID();
const EMAIL = "elaine-fixture@example.test";
const CLERK_ID = "user_onboarding_fixture";
const platformUser: JwtUser = {
  id: PLATFORM_ADMIN, email: "platform-owner@example.test", name: "Platform fixture owner",
  role: "admin", platformRole: "admin", venueId: null,
};
const CreatedWorkspace = z.object({ data: z.object({
  workspace: z.object({ id: z.string().uuid(), primaryVenueId: z.string().uuid() }),
  ownerMembership: z.object({ id: z.string().uuid(), invitationId: z.string().uuid() }),
}) });
type CreatedWorkspaceData = z.infer<typeof CreatedWorkspace>["data"];

function headers(user: JwtUser = platformUser): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify(user)}` };
}

describe.skipIf(databaseUrl === undefined)("managed onboarding on isolated PostgreSQL", () => {
  const fixtureSchema = `onboarding_${randomUUID().replaceAll("-", "")}`;
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
    pool = new Pool({ connectionString: databaseUrl, application_name: fixtureSchema,
      max: 10, options: `-c search_path=${fixtureSchema} -c statement_timeout=30000` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    await pool.query(await readFile(new URL("./fixtures/onboarding-postgres.sql", import.meta.url), "utf8"));
    // 0086 adds the venue location columns every venue read now selects; the
    // fixture's venues table predates it.
    for (const migration of ["0022_user_invitations.sql", "0037_onboarding_entitlements.sql",
      "0043_platform_admin_scope.sql", "0070_client_onboarding_access.sql", "0086_venue_location.sql"]) {
      await pool.query(await readFile(new URL(`../../drizzle/${migration}`, import.meta.url), "utf8"));
    }
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(onboardingRoutes, { db, prefix: "/onboarding" });
    await server.register(venueRoutes, { db, prefix: "/venues" });
    await server.ready();
  }, 120000);

  beforeEach(async () => {
    await pool.query("TRUNCATE event_participants, events, general_audit_log, onboarding_audit_events, onboarding_projects, workspace_entitlements, workspace_memberships, workspaces, organisations, user_invitations, users, venues");
    await pool.query("INSERT INTO venues(id, name, slug, address) VALUES ($1, 'Existing venue fixture', 'existing-venue', 'Synthetic fixture address'), ($2, 'Other venue fixture', 'other-venue', 'Other synthetic address')", [VENUE, OTHER_VENUE]);
    await pool.query("INSERT INTO users(id, email, name, role, platform_role) VALUES ($1, $2, $3, 'admin', 'admin')", [PLATFORM_ADMIN, platformUser.email, platformUser.name]);
  }, 30000);

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (pool !== undefined) {
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
    vi.unstubAllEnvs();
  }, 30000);

  function onboardingPayload(email = EMAIL) {
    return {
      organisationName: "Synthetic client organisation",
      workspaceName: "Synthetic client workspace",
      existingVenueId: VENUE,
      ownerInvite: { email, name: "Elaine fixture", workspaceRole: "owner", venueRole: "admin" },
      entitlement: { planKey: "managed_deployment", billingProvider: "none" },
    };
  }

  async function createWorkspace(email = EMAIL): Promise<CreatedWorkspaceData> {
    const response = await server.inject({ method: "POST", url: "/onboarding/managed-workspaces",
      headers: headers(), payload: onboardingPayload(email) });
    expect(response.statusCode, response.body).toBe(201);
    return CreatedWorkspace.parse(response.json()).data;
  }

  async function insertExistingUser(options: {
    clerkId?: string | null; venueId?: string | null; role?: string; platformRole?: string;
  } = {}): Promise<string> {
    const id = randomUUID();
    await pool.query("INSERT INTO users(id, clerk_id, email, name, role, platform_role, venue_id) VALUES ($1, $2, $3, 'Existing fixture user', $4, $5, $6)",
      [id, options.clerkId === undefined ? CLERK_ID : options.clerkId, EMAIL,
        options.role ?? "planner", options.platformRole ?? "none", options.venueId ?? null]);
    return id;
  }

  async function invitationState(id: string) {
    const result = await pool.query<{ status: string; accepted_by: string | null; accepted_at: Date | null }>(
      "SELECT status, accepted_by, accepted_at FROM user_invitations WHERE id = $1", [id]);
    return result.rows[0];
  }

  async function expectActiveMembership(created: CreatedWorkspaceData, userId: string): Promise<void> {
    const result = await pool.query<{ user_id: string; status: string; role: string; venue_role: string; accepted_at: Date | null }>(
      "SELECT user_id, status, role, venue_role, accepted_at FROM workspace_memberships WHERE id = $1", [created.ownerMembership.id]);
    expect(result.rows[0]).toMatchObject({ user_id: userId, status: "active", role: "owner", venue_role: "admin" });
    expect(result.rows[0]?.accepted_at).toBeInstanceOf(Date);
    const invitation = await invitationState(created.ownerMembership.invitationId);
    expect(invitation).toMatchObject({ status: "accepted", accepted_by: userId });
    expect(invitation?.accepted_at).toBeInstanceOf(Date);
  }

  async function withBlocker(run: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await pool.connect();
    await client.query("BEGIN");
    try { await run(client); } finally { await client.query("ROLLBACK"); client.release(); }
  }

  async function waitForBlockedQueries(count: number): Promise<void> {
    await expect.poll(async () => {
      const result = await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [fixtureSchema]);
      return Number(result.rows[0]?.count);
    }, { timeout: 5000 }).toBe(count);
  }

  it("attaches the existing venue and grants its invited administrator no platform authority", async () => {
    const created = await createWorkspace();
    expect(created.workspace.primaryVenueId).toBe(VENUE);
    expect((await pool.query("SELECT id FROM venues")).rowCount).toBe(2);
    const user = await getUserByClerkId(db, CLERK_ID, EMAIL.toUpperCase());
    expect(user).toMatchObject({ email: EMAIL, role: "admin", platformRole: "none", venueId: VENUE });
    if (user === null) throw new Error("Expected invited user");
    await expectActiveMembership(created, user.id);
    const ownEdit = await server.inject({ method: "PATCH", url: `/venues/${VENUE}`, headers: headers(user), payload: { name: "Managed venue fixture" } });
    expect(ownEdit.statusCode, ownEdit.body).toBe(200);
    const foreignEdit = await server.inject({ method: "PATCH", url: `/venues/${OTHER_VENUE}`, headers: headers(user), payload: { name: "Forbidden fixture change" } });
    expect(foreignEdit.statusCode).toBe(403);
    expect((await server.inject({ method: "GET", url: "/onboarding/summary", headers: headers(user) })).statusCode).toBe(403);
    expect((await pool.query<{ name: string }>("SELECT name FROM venues WHERE id = $1", [OTHER_VENUE])).rows[0]?.name).toBe("Other venue fixture");
  });

  it("keeps the moment a project became ready when it is edited, and takes a new one when it is made ready again", async () => {
    const created = await createWorkspace();
    const project = (await pool.query<{ id: string }>("SELECT id FROM onboarding_projects WHERE workspace_id = $1", [created.workspace.id])).rows[0]?.id;
    if (project === undefined) throw new Error("Expected a project");
    const patch = async (payload: Record<string, unknown>): Promise<string | null> => {
      const response = await server.inject({ method: "PATCH", url: `/onboarding/projects/${project}`, headers: headers(), payload });
      expect(response.statusCode, response.body).toBe(200);
      return (await pool.query<{ at: Date | null }>("SELECT completed_at AS at FROM onboarding_projects WHERE id = $1", [project])).rows[0]?.at?.toISOString() ?? null;
    };
    const status = (await pool.query<{ status: string }>("SELECT status FROM onboarding_projects WHERE id = $1", [project])).rows[0]?.status;
    expect(status).not.toBe("ready");
    const ready = await patch({ status: "ready" });
    expect(ready).not.toBeNull();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(await patch({ status: "ready", evidenceNote: "Walked through with the venue." })).toBe(ready);
    expect(await patch({ status })).toBe(ready);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    const again = await patch({ status: "ready" });
    expect(Date.parse(again ?? "")).toBeGreaterThan(Date.parse(ready ?? ""));
  });

  describe("a client's setup, changed by two administrators", () => {
    interface Refused { readonly code: string; readonly details: Record<string, unknown> }
    async function setup(): Promise<{ readonly project: string; readonly entitlement: string }> {
      const { workspace } = await createWorkspace();
      const project = (await pool.query<{ id: string }>("SELECT id FROM onboarding_projects WHERE workspace_id = $1", [workspace.id])).rows[0]?.id;
      const entitlement = (await pool.query<{ id: string }>("SELECT id FROM workspace_entitlements WHERE workspace_id = $1", [workspace.id])).rows[0]?.id;
      if (project === undefined || entitlement === undefined) throw new Error("Expected a setup review and a billing record");
      return { project, entitlement };
    }
    const patchReview = async (project: string, payload: Record<string, unknown>) => server.inject({ method: "PATCH", url: `/onboarding/projects/${project}`, headers: headers(), payload });
    const patchBilling = async (entitlement: string, payload: Record<string, unknown>) => server.inject({ method: "PATCH", url: `/onboarding/entitlements/${entitlement}/provider-verification`, headers: headers(), payload });
    const reviewRow = async (project: string) => (await pool.query<{ step: string; note: string | null }>(
      "SELECT current_step AS step, evidence_note AS note FROM onboarding_projects WHERE id = $1", [project])).rows[0];
    const billingRow = async (entitlement: string) => (await pool.query<{ provider: string; state: string; customer: string | null; evidence: string | null; enforced: boolean; at: Date | null; status: string }>(
      `SELECT billing_provider AS provider, provider_verification_status AS state, provider_customer_ref AS customer, provider_evidence_ref AS evidence,
        access_enforced AS enforced, provider_verified_at AS at, status FROM workspace_entitlements WHERE id = $1`, [entitlement])).rows[0];
    const audits = async (): Promise<number> => (await pool.query("SELECT 1 FROM onboarding_audit_events")).rowCount ?? 0;

    it("keeps one's note when the other changes the step, and refuses a second change of the note with what stands", async () => {
      const { project } = await setup();
      const before = await reviewRow(project);
      if (before === undefined) throw new Error("Expected a review");
      expect((await patchReview(project, { evidenceNote: "Theirs", seen: { evidenceNote: before.note } })).statusCode).toBe(200);
      expect((await patchReview(project, { currentStep: "Mine", seen: { currentStep: before.step } })).statusCode).toBe(200);
      expect(await reviewRow(project)).toEqual({ step: "Mine", note: "Theirs" });

      const written = await audits();
      const refused = await patchReview(project, { evidenceNote: "Late", currentStep: "Late", seen: { evidenceNote: before.note, currentStep: "Mine" } });
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json<Refused>()).toMatchObject({ code: "ONBOARDING_CHANGED_SINCE_SEEN", details: { fields: ["evidenceNote"], project: { id: project, evidenceNote: "Theirs", currentStep: "Mine" } } });
      expect(await reviewRow(project)).toEqual({ step: "Mine", note: "Theirs" });
      expect(await audits()).toBe(written);
      // Sent again after a lost answer, the change that stands is no conflict.
      expect((await patchReview(project, { evidenceNote: "Theirs", seen: { evidenceNote: before.note } })).statusCode).toBe(200);
    });

    it("judges a change against the one that was being saved as it came, never beside it", async () => {
      const { project } = await setup();
      const before = await reviewRow(project);
      await withBlocker(async (first) => {
        await first.query("UPDATE onboarding_projects SET evidence_note = 'Theirs' WHERE id = $1", [project]);
        const late = patchReview(project, { evidenceNote: "Late", seen: { evidenceNote: before?.note ?? null } });
        await waitForBlockedQueries(1);
        await first.query("COMMIT");
        expect((await late).statusCode).toBe(409);
      });
      expect((await reviewRow(project))?.note).toBe("Theirs");
    });

    it("changes one reference of a billing record and leaves every other field, its verification and its standing alone", async () => {
      const { entitlement } = await setup();
      const seen = { billingProvider: "none", providerVerificationStatus: (await billingRow(entitlement))?.state, providerCustomerRef: null };
      const verified = await patchBilling(entitlement, { billingProvider: "stripe", providerVerificationStatus: "provider_verified", providerCustomerRef: "cus_1", seen });
      expect(verified.statusCode, verified.body).toBe(200);
      await pool.query("UPDATE workspace_entitlements SET status = 'past_due' WHERE id = $1", [entitlement]);
      const before = await billingRow(entitlement);
      expect(before?.at).toBeInstanceOf(Date);
      expect((await patchBilling(entitlement, { providerEvidenceRef: "invoice-1", seen: { providerEvidenceRef: null } })).statusCode).toBe(200);
      expect(await billingRow(entitlement)).toEqual({ ...before, evidence: "invoice-1" });
    });

    it("refuses a reference changed by both, and a verification whose last reference the other took away", async () => {
      const { entitlement } = await setup();
      const state = (await billingRow(entitlement))?.state;
      expect((await patchBilling(entitlement, { billingProvider: "stripe", providerCustomerRef: "cus_1", seen: { billingProvider: "none", providerCustomerRef: null } })).statusCode).toBe(200);
      expect((await patchBilling(entitlement, { providerCustomerRef: "cus_theirs", seen: { providerCustomerRef: "cus_1" } })).statusCode).toBe(200);
      const both = await patchBilling(entitlement, { providerCustomerRef: "cus_mine", seen: { providerCustomerRef: "cus_1" } });
      expect(both.statusCode, both.body).toBe(409);
      expect(both.json<Refused>()).toMatchObject({ code: "ONBOARDING_CHANGED_SINCE_SEEN", details: { fields: ["providerCustomerRef"], entitlement: { providerCustomerRef: "cus_theirs" } } });

      expect((await patchBilling(entitlement, { providerCustomerRef: null, seen: { providerCustomerRef: "cus_theirs" } })).statusCode).toBe(200);
      const alone = await patchBilling(entitlement, { providerVerificationStatus: "provider_verified", seen: { providerVerificationStatus: state } });
      expect(alone.statusCode, alone.body).toBe(409);
      expect(alone.json<Refused>()).toMatchObject({ code: "BILLING_RECORD_INCOMPLETE", details: { entitlement: { providerCustomerRef: null } } });
      expect(await billingRow(entitlement)).toMatchObject({ provider: "stripe", state, customer: null });
    });

    it("judges a change to a billing record against the one that was being saved as it came, never beside it", async () => {
      const { entitlement } = await setup();
      const before = await billingRow(entitlement);
      await withBlocker(async (first) => {
        await first.query("UPDATE workspace_entitlements SET provider_customer_ref = 'cus_theirs' WHERE id = $1", [entitlement]);
        const late = patchBilling(entitlement, { providerCustomerRef: "cus_late", seen: { providerCustomerRef: before?.customer ?? null } });
        await waitForBlockedQueries(1);
        await first.query("COMMIT");
        expect((await late).statusCode).toBe(409);
      });
      expect(await billingRow(entitlement)).toEqual({ ...before, customer: "cus_theirs" });
    });

    it("refuses a record with a reference left out, from a page that does not say what it saw, and clears nothing", async () => {
      const { entitlement } = await setup();
      const whole = { billingProvider: "stripe", providerVerificationStatus: "provider_verified", providerCustomerRef: "cus_1", providerEntitlementRef: null, providerEvidenceRef: "invoice-1", accessEnforced: true };
      expect((await patchBilling(entitlement, whole)).statusCode).toBe(200);
      const before = await billingRow(entitlement);
      for (const left of ["providerCustomerRef", "providerEntitlementRef", "providerEvidenceRef", "accessEnforced"]) {
        const partial = await patchBilling(entitlement, Object.fromEntries(Object.entries(whole).filter(([field]) => field !== left)));
        expect([left, partial.statusCode]).toEqual([left, 400]);
      }
      expect(await billingRow(entitlement)).toEqual(before);
    });

    it("still takes the whole record from a page that does not say what it saw", async () => {
      const { entitlement } = await setup();
      const whole = await patchBilling(entitlement, { billingProvider: "manual_invoice", providerVerificationStatus: "provider_verified",
        providerCustomerRef: null, providerEntitlementRef: null, providerEvidenceRef: "invoice-1", accessEnforced: true });
      expect(whole.statusCode, whole.body).toBe(200);
      expect(await billingRow(entitlement)).toMatchObject({ provider: "manual_invoice", state: "provider_verified", customer: null, evidence: "invoice-1", enforced: true, status: "active" });
    });
  });

  it("lists every person of every client, in the order they were added, however many there are", async () => {
    const Summary = z.object({ data: z.object({
      workspaces: z.array(z.object({ id: z.string() })), memberships: z.array(z.object({ workspaceId: z.string(), email: z.string() })), auditEvents: z.array(z.unknown()),
    }) });
    const { workspace } = await createWorkspace();
    // 520 people at the first client and two at a later one, stored so that neither order is the table's own.
    const later = randomUUID();
    await pool.query("INSERT INTO workspaces(id, organisation_id, name, primary_venue_id, created_at) SELECT $1, organisation_id, 'Later client', $2, now() + interval '1 day' FROM workspaces WHERE id = $3",
      [later, OTHER_VENUE, workspace.id]);
    await pool.query(`INSERT INTO workspace_memberships(workspace_id, email, role, venue_role, created_at)
      SELECT $1::uuid, 'person-' || n || '@example.test', 'staff', 'staff', now() + n * interval '1 minute' FROM generate_series(520, 1, -1) AS n`, [workspace.id]);
    await pool.query(`INSERT INTO workspace_memberships(workspace_id, email, role, venue_role, created_at)
      SELECT $1::uuid, 'later-' || n || '@example.test', 'staff', 'staff', now() + interval '1 day' + n * interval '1 minute' FROM generate_series(2, 1, -1) AS n`, [later]);
    // An update moves a row to the end of the table; the first client stays first on the page.
    await pool.query("UPDATE workspaces SET updated_at = now() WHERE id = $1", [workspace.id]);

    const response = await server.inject({ method: "GET", url: "/onboarding/summary", headers: headers() });
    expect(response.statusCode, response.body).toBe(200);
    const { workspaces, memberships, auditEvents } = Summary.parse(response.json()).data;
    expect(workspaces.map(({ id }) => id)).toEqual([workspace.id, later]);
    expect(memberships.map(({ email }) => email)).toEqual([EMAIL, ...Array.from({ length: 520 }, (_, n) => `person-${String(n + 1)}@example.test`),
      "later-1@example.test", "later-2@example.test"]);
    expect(auditEvents).toEqual([]);
  });

  it("creates a fresh client venue through the same managed onboarding workflow", async () => {
    const payload = onboardingPayload();
    const { existingVenueId: _existingVenueId, ...withoutExistingVenue } = payload;
    const response = await server.inject({ method: "POST", url: "/onboarding/managed-workspaces", headers: headers(), payload: {
      ...withoutExistingVenue, venue: { name: "Fresh client venue", slug: "fresh-client-venue", address: "Synthetic new address" },
    } });
    expect(response.statusCode, response.body).toBe(201);
    const created = CreatedWorkspace.parse(response.json()).data;
    expect(created.workspace.primaryVenueId).not.toBe(VENUE);
    expect((await pool.query("SELECT id FROM venues")).rowCount).toBe(3);
    const user = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(user).toMatchObject({ role: "admin", platformRole: "none", venueId: created.workspace.primaryVenueId });
  });

  it.each([
    { label: "already signed in", clerkId: CLERK_ID, venueId: null, role: "planner" },
    { label: "legacy email account", clerkId: null, venueId: null, role: "planner" },
    { label: "same-venue staff", clerkId: CLERK_ID, venueId: VENUE, role: "staff" },
  ])("accepts the administrator invitation for $label without duplicating the account", async (existing) => {
    const userId = await insertExistingUser(existing);
    const created = await createWorkspace();
    const user = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(user).toMatchObject({ id: userId, role: "admin", platformRole: "none", venueId: VENUE });
    await expectActiveMembership(created, userId);
    expect((await pool.query("SELECT id FROM users WHERE email = $1", [EMAIL])).rowCount).toBe(1);
  });

  it("retains platform authority only when it was already independently granted", async () => {
    const id = await insertExistingUser({ platformRole: "operator" });
    const created = await createWorkspace();
    const user = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(user).toMatchObject({ id, role: "admin", platformRole: "operator", venueId: VENUE });
    await expectActiveMembership(created, id);
  });

  it("keeps the real invitation CHECK constraint active while accepting all audit fields atomically", async () => {
    const created = await createWorkspace();
    await expect(pool.query("UPDATE user_invitations SET status = 'accepted', accepted_at = now() WHERE id = $1", [created.ownerMembership.invitationId]))
      .rejects.toMatchObject({ constraint: "user_invitations_acceptance_check" });
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toMatchObject({ venueId: VENUE });
  });

  it.each([false, true])("rolls back account writes and invitation consumption when membership activation fails (existing account: %s)", async (existingAccount) => {
    const existingId = existingAccount ? await insertExistingUser({ clerkId: null }) : null;
    const created = await createWorkspace();
    await pool.query("CREATE FUNCTION reject_membership_activation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'active' THEN RAISE EXCEPTION 'injected membership activation failure'; END IF; RETURN NEW; END $$");
    await pool.query("CREATE TRIGGER reject_activation BEFORE UPDATE ON workspace_memberships FOR EACH ROW EXECUTE FUNCTION reject_membership_activation()");
    try {
      await expect(getUserByClerkId(db, CLERK_ID, EMAIL)).rejects.toThrow();
      const accounts = await pool.query("SELECT id, clerk_id, role, venue_id FROM users WHERE email = $1", [EMAIL]);
      expect(accounts.rows).toEqual(existingAccount
        ? [{ id: existingId, clerk_id: null, role: "planner", venue_id: null }] : []);
      expect(await invitationState(created.ownerMembership.invitationId)).toEqual({ status: "pending", accepted_by: null, accepted_at: null });
      const membership = await pool.query("SELECT status, user_id, accepted_at FROM workspace_memberships WHERE id = $1", [created.ownerMembership.id]);
      expect(membership.rows[0]).toEqual({ status: "invited", user_id: null, accepted_at: null });
    } finally {
      await pool.query("DROP TRIGGER reject_activation ON workspace_memberships");
      await pool.query("DROP FUNCTION reject_membership_activation()");
    }
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toMatchObject({ role: "admin", venueId: VENUE });
  });

  // Account linking, webhooks and administrator writes hold the email advisory
  // lock. Resolve a sign-in while another transaction holds it; the lock is
  // always released before returning, so a blocked resolution cannot leak.
  async function resolveWhileLinkingLockHeld(): Promise<JwtUser | null | "blocked"> {
    let outcome: JwtUser | null | "blocked" = "blocked";
    let resolution: Promise<JwtUser | null> | undefined;
    await withBlocker(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [EMAIL]);
      resolution = getUserByClerkId(db, CLERK_ID, EMAIL.toUpperCase());
      outcome = await Promise.race([
        resolution,
        new Promise<"blocked">((resolve) => { setTimeout(() => { resolve("blocked"); }, 3000); }),
      ]);
    });
    await resolution;
    return outcome;
  }

  it("resolves a linked account without queueing on the account-linking lock, then accepts a later invitation", async () => {
    const userId = await insertExistingUser({ venueId: VENUE, role: "staff" });
    expect(await resolveWhileLinkingLockHeld()).toEqual({ id: userId, email: EMAIL, name: "Existing fixture user",
      role: "staff", platformRole: "none", venueId: VENUE });
    const created = await createWorkspace();
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toMatchObject({ id: userId, role: "admin", venueId: VENUE });
    await expectActiveMembership(created, userId);
  });

  it("sends a linked account with a pending domain invitation through the locking path", async () => {
    const userId = await insertExistingUser({ venueId: VENUE, role: "staff" });
    const invitation = await pool.query<{ id: string }>(
      "INSERT INTO user_invitations(domain, role, venue_id, status, expires_at) VALUES ('example.test', 'admin', $1, 'pending', now() + interval '1 day') RETURNING id",
      [VENUE]);
    const invitationId = invitation.rows[0]?.id;
    if (invitationId === undefined) throw new Error("Expected domain invitation fixture");

    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toMatchObject({ id: userId, role: "admin", venueId: VENUE });
    expect(await invitationState(invitationId)).toMatchObject({ status: "accepted", accepted_by: userId });
    // Once accepted, the same sign-in resolves through the lock-free read.
    expect(await resolveWhileLinkingLockHeld()).toMatchObject({ id: userId, role: "admin" });
  });

  it("serializes concurrent first acceptance and repeated sign-in to one account and membership", async () => {
    const created = await createWorkspace();
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM user_invitations WHERE id = $1 FOR UPDATE", [created.ownerMembership.invitationId]);
      const resolutions = Promise.all([getUserByClerkId(db, CLERK_ID, EMAIL), getUserByClerkId(db, CLERK_ID, EMAIL)]);
      await waitForBlockedQueries(2);
      await client.query("COMMIT");
      const [first, second] = await resolutions;
      expect(first).toMatchObject({ role: "admin", venueId: VENUE });
      expect(second).toEqual(first);
      if (first === null || first === undefined) throw new Error("Expected concurrent invited user");
      await expectActiveMembership(created, first.id);
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual(first);
      expect((await pool.query("SELECT id FROM users WHERE email = $1", [EMAIL])).rowCount).toBe(1);
    });
  });

  it.each(["renew", "cancel"] as const)("completes invitation acceptance while an administrator waits to %s it", async (operation) => {
    const created = await createWorkspace();
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM user_invitations WHERE id = $1 FOR UPDATE", [created.ownerMembership.invitationId]);
      const acceptance = getUserByClerkId(db, CLERK_ID, EMAIL);
      await waitForBlockedQueries(1);
      const mutation = operation === "renew"
        ? server.inject({ method: "POST", url: `/onboarding/workspaces/${created.workspace.id}/invitations`, headers: headers(),
          payload: { staffInvites: [{ email: EMAIL, workspaceRole: "admin", venueRole: "admin" }] } })
        : server.inject({ method: "DELETE", url: `/onboarding/workspaces/${created.workspace.id}/invitations/${created.ownerMembership.id}`, headers: headers() });
      const outcomes = Promise.all([acceptance, mutation] as const);
      // Auth owns the email advisory lock; the operator owns the parent lock.
      // Once released, auth must still acquire FK key-share on that parent.
      await waitForBlockedQueries(2);
      await client.query("COMMIT");
      const [user, response] = await outcomes;
      expect(user).toMatchObject({ role: "admin", venueId: VENUE });
      expect(response.statusCode, response.body).toBe(operation === "renew" ? 201 : 409);
      if (user === null) throw new Error("Expected invited user");
      await expectActiveMembership(created, user.id);
    });
  });

  it("completes legacy invitation acceptance while an administrator attaches that venue", async () => {
    const invitation = await pool.query<{ id: string }>(
      "INSERT INTO user_invitations(email, role, venue_id, expires_at) VALUES ($1, 'admin', $2, now() + interval '1 day') RETURNING id", [EMAIL, VENUE]);
    const invitationId = invitation.rows[0]?.id;
    if (invitationId === undefined) throw new Error("Expected legacy invitation");
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM user_invitations WHERE id = $1 FOR UPDATE", [invitationId]);
      const acceptance = getUserByClerkId(db, CLERK_ID, EMAIL);
      await waitForBlockedQueries(1);
      const attachment = server.inject({ method: "POST", url: "/onboarding/managed-workspaces", headers: headers(), payload: onboardingPayload() });
      const outcomes = Promise.all([acceptance, attachment] as const);
      await waitForBlockedQueries(2);
      await client.query("COMMIT");
      const [user, response] = await outcomes;
      expect(user).toMatchObject({ role: "admin", venueId: VENUE });
      expect(response.statusCode, response.body).toBe(201);
      const created = CreatedWorkspace.parse(response.json()).data;
      if (user === null) throw new Error("Expected invited user");
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual(user);
      await expectActiveMembership(created, user.id);
    });
  });

  it("does not transfer an account into a different venue when an older invitation remains pending", async () => {
    const created = await createWorkspace();
    const userId = await insertExistingUser({ venueId: OTHER_VENUE, role: "admin" });
    const result = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(result === null || result.venueId === OTHER_VENUE).toBe(true);
    expect((await pool.query("SELECT venue_id, role FROM users WHERE id = $1", [userId])).rows[0])
      .toEqual({ venue_id: OTHER_VENUE, role: "admin" });
    expect(await invitationState(created.ownerMembership.invitationId)).toEqual({ status: "pending", accepted_by: null, accepted_at: null });
  });

  it("refuses to provision a foreign-venue account and rolls the proposed workspace back", async () => {
    await insertExistingUser({ venueId: OTHER_VENUE, role: "admin" });
    const response = await server.inject({ method: "POST", url: "/onboarding/managed-workspaces", headers: headers(), payload: onboardingPayload() });
    expect(response.statusCode, response.body).toBe(409);
    for (const table of ["organisations", "workspaces", "user_invitations", "workspace_memberships", "workspace_entitlements", "onboarding_projects", "onboarding_audit_events"]) {
      expect((await pool.query(`SELECT id FROM ${table}`)).rowCount).toBe(0);
    }
    expect((await pool.query("SELECT id FROM venues")).rowCount).toBe(2);
  });

  it("reports a conflicting invitation at another venue without leaking a database uniqueness failure", async () => {
    await pool.query("INSERT INTO user_invitations(email, role, venue_id, expires_at) VALUES ($1, 'admin', $2, now() + interval '1 day')", [EMAIL, OTHER_VENUE]);
    const response = await server.inject({ method: "POST", url: "/onboarding/managed-workspaces", headers: headers(), payload: onboardingPayload() });
    expect(response.statusCode, response.body).toBe(409);
    expect((await pool.query("SELECT id FROM workspaces")).rowCount).toBe(0);
    expect((await pool.query("SELECT venue_id, status FROM user_invitations WHERE email = $1", [EMAIL])).rows)
      .toEqual([{ venue_id: OTHER_VENUE, status: "pending" }]);
  });

  it("expires an elapsed foreign invitation before provisioning the newly authorized venue", async () => {
    await pool.query("INSERT INTO user_invitations(email, role, venue_id, expires_at) VALUES ($1, 'admin', $2, now() - interval '1 day')", [EMAIL, OTHER_VENUE]);
    const created = await createWorkspace();
    expect((await pool.query("SELECT status FROM user_invitations WHERE email = $1 AND venue_id = $2", [EMAIL, OTHER_VENUE])).rows)
      .toEqual([{ status: "expired" }]);
    const user = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(user).toMatchObject({ role: "admin", platformRole: "none", venueId: VENUE });
    if (user === null) throw new Error("Expected invited user");
    await expectActiveMembership(created, user.id);
  });

  it("denies a different Clerk identity for an email already linked to another account", async () => {
    const userId = await insertExistingUser({ clerkId: "user_original_fixture" });
    const created = await createWorkspace();
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
    expect((await pool.query("SELECT clerk_id, venue_id, role FROM users WHERE id = $1", [userId])).rows[0])
      .toEqual({ clerk_id: "user_original_fixture", venue_id: null, role: "planner" });
    expect((await invitationState(created.ownerMembership.invitationId))?.status).toBe("pending");
  });

  it("does not let approved-domain fallback override a suspended managed invitation", async () => {
    const created = await createWorkspace();
    await pool.query("UPDATE workspace_memberships SET status = 'suspended' WHERE id = $1", [created.ownerMembership.id]);
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "example.test");
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE", "staff");
    vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID", VENUE);
    try {
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
      expect((await pool.query("SELECT id FROM users WHERE email = $1", [EMAIL])).rowCount).toBe(0);
      expect(await getUserByClerkId(db, "user_domain_fixture", "domain-policy@example.test"))
        .toMatchObject({ role: "staff", platformRole: "none", venueId: VENUE });
    } finally {
      vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
    }
  });

  /** The other venue has let the address in to an event of its own (client-first-sign-in-postgres.test.ts). */
  async function letInElsewhere(): Promise<void> {
    await pool.query("WITH e AS (INSERT INTO events(venue_id) VALUES ($1) RETURNING id, venue_id) INSERT INTO event_participants(event_id, venue_id, email, name, part) SELECT id, venue_id, $2, 'Elaine Fixture', 'client' FROM e", [OTHER_VENUE, EMAIL]);
  }

  it("lets a managed invitation decide while it holds, and an event the person was let in to make them a client once it does not", async () => {
    await letInElsewhere();
    const created = await createWorkspace();
    const suspended = await pool.query<{ id: string }>("UPDATE workspace_memberships SET status = 'suspended' WHERE id = $1 RETURNING id", [created.ownerMembership.id]);
    expect(suspended.rowCount).toBe(1);
    const client = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(client).toMatchObject({ email: EMAIL, name: "Elaine Fixture", role: "client", platformRole: "none", venueId: null });
    expect((await invitationState(created.ownerMembership.invitationId))?.status).toBe("pending");
    // Given back, the invitation makes the same person what it says.
    await pool.query("UPDATE workspace_memberships SET status = 'invited' WHERE id = $1", [created.ownerMembership.id]);
    const administrator = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(administrator).toMatchObject({ id: client?.id, role: "admin", platformRole: "none", venueId: VENUE });
    if (administrator === null) throw new Error("Expected invited user");
    await expectActiveMembership(created, administrator.id);
  });

  it("does not consume expired invitations or create an uninvited local account", async () => {
    const created = await createWorkspace();
    await pool.query("UPDATE user_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", [created.ownerMembership.invitationId]);
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
    expect(await getUserByClerkId(db, "user_uninvited_fixture", "uninvited@example.test")).toBeNull();
    expect((await pool.query("SELECT id FROM users WHERE email IN ($1, $2)", [EMAIL, "uninvited@example.test"])).rowCount).toBe(0);
  });

  it("renews an expired invitation in the same workspace and preserves its owner membership", async () => {
    const created = await createWorkspace();
    await pool.query("UPDATE user_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", [created.ownerMembership.invitationId]);
    const response = await server.inject({ method: "POST", url: `/onboarding/workspaces/${created.workspace.id}/invitations`, headers: headers(),
      payload: { staffInvites: [{ email: EMAIL, workspaceRole: "admin", venueRole: "admin" }] } });
    expect(response.statusCode, response.body).toBe(201);
    expect((await invitationState(created.ownerMembership.invitationId))?.status).toBe("expired");
    const membership = await pool.query<{ invitation_id: string; role: string; status: string }>(
      "SELECT invitation_id, role, status FROM workspace_memberships WHERE id = $1", [created.ownerMembership.id]);
    expect(membership.rows[0]).toMatchObject({ role: "owner", status: "invited" });
    const renewedInvitationId = membership.rows[0]?.invitation_id;
    expect(renewedInvitationId).not.toBe(created.ownerMembership.invitationId);
    if (renewedInvitationId === undefined) throw new Error("Expected renewed invitation");
    const user = await getUserByClerkId(db, CLERK_ID, EMAIL);
    if (user === null) throw new Error("Expected invited user");
    await expectActiveMembership({ ...created, ownerMembership: { ...created.ownerMembership, invitationId: renewedInvitationId } }, user.id);
    expect((await pool.query("SELECT id FROM workspace_memberships")).rowCount).toBe(1);
  });

  it("refuses to lower a connected venue administrator's access, and changes nothing (admin-venues-2)", async () => {
    const created = await createWorkspace();
    const admin = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(admin).toMatchObject({ role: "admin", venueId: VENUE });
    const before = await pool.query("SELECT role, venue_role, status, invitation_id, user_id FROM workspace_memberships ORDER BY id");
    const invitations = await pool.query("SELECT id, role, status FROM user_invitations ORDER BY id");

    for (const venueRole of ["staff", "hallkeeper"] as const) {
      const lowered = await server.inject({ method: "POST", url: `/onboarding/workspaces/${created.workspace.id}/invitations`, headers: headers(),
        payload: { staffInvites: [{ email: EMAIL, workspaceRole: venueRole, venueRole }] } });
      expect(lowered.statusCode, lowered.body).toBe(409);
      expect(lowered.json()).toEqual({
        error: "This person is a venue administrator, and Manage access cannot lower an administrator's access. Nothing has changed.",
        code: "ADMIN_DOWNGRADE_UNSUPPORTED",
      });
    }
    expect((await pool.query("SELECT role, venue_role, status, invitation_id, user_id FROM workspace_memberships ORDER BY id")).rows).toEqual(before.rows);
    expect((await pool.query("SELECT id, role, status FROM user_invitations ORDER BY id")).rows).toEqual(invitations.rows);
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual(admin);
    // Saving the administrator as an administrator still renews nothing and answers as before.
    const same = await server.inject({ method: "POST", url: `/onboarding/workspaces/${created.workspace.id}/invitations`, headers: headers(),
      payload: { staffInvites: [{ email: EMAIL, workspaceRole: "admin", venueRole: "admin" }] } });
    expect(same.statusCode, same.body).toBe(201);
  });

  it("cancels a pending invitation without creating account access", async () => {
    const created = await createWorkspace();
    const response = await server.inject({ method: "DELETE",
      url: `/onboarding/workspaces/${created.workspace.id}/invitations/${created.ownerMembership.id}`, headers: headers() });
    expect(response.statusCode, response.body).toBe(200);
    expect((await invitationState(created.ownerMembership.invitationId))?.status).toBe("revoked");
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
    expect((await pool.query("SELECT status, user_id FROM workspace_memberships WHERE id = $1", [created.ownerMembership.id])).rows[0])
      .toEqual({ status: "removed", user_id: null });
  });

  it("cancels an unaccepted administrator upgrade while preserving the member's existing access", async () => {
    const payload = onboardingPayload();
    const createdResponse = await server.inject({ method: "POST", url: "/onboarding/managed-workspaces", headers: headers(),
      payload: { ...payload, ownerInvite: { ...payload.ownerInvite, venueRole: "staff" } } });
    expect(createdResponse.statusCode, createdResponse.body).toBe(201);
    const created = CreatedWorkspace.parse(createdResponse.json()).data;
    const staff = await getUserByClerkId(db, CLERK_ID, EMAIL);
    expect(staff).toMatchObject({ role: "staff", venueId: VENUE });
    const upgrade = await server.inject({ method: "POST", url: `/onboarding/workspaces/${created.workspace.id}/invitations`, headers: headers(),
      payload: { staffInvites: [{ email: EMAIL, workspaceRole: "admin", venueRole: "admin" }] } });
    expect(upgrade.statusCode, upgrade.body).toBe(201);
    const cancelled = await server.inject({ method: "DELETE",
      url: `/onboarding/workspaces/${created.workspace.id}/invitations/${created.ownerMembership.id}`, headers: headers() });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual(staff);
    expect((await pool.query("SELECT role, venue_role, status, user_id FROM workspace_memberships WHERE id = $1", [created.ownerMembership.id])).rows[0])
      .toEqual({ role: "owner", venue_role: "staff", status: "active", user_id: staff?.id });
  });

  it.each([
    { label: "suspended workspace", statement: "UPDATE workspaces SET status = 'suspended'" },
    { label: "suspended membership", statement: "UPDATE workspace_memberships SET status = 'suspended'" },
    { label: "deleted venue", statement: "UPDATE venues SET deleted_at = now()" },
    { label: "deleted workspace", statement: "UPDATE workspaces SET deleted_at = now()" },
    { label: "archived workspace", statement: "UPDATE workspaces SET status = 'archived'" },
    { label: "workspace that now belongs to another venue", statement: `UPDATE workspaces SET primary_venue_id = '${OTHER_VENUE}'` },
    { label: "membership whose role is not the invitation's", statement: "UPDATE workspace_memberships SET venue_role = 'staff'" },
  ])("does not grant account access through a $label", async ({ statement }) => {
    const created = await createWorkspace();
    await pool.query(statement);
    expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
    expect((await pool.query("SELECT id FROM users WHERE email = $1", [EMAIL])).rowCount).toBe(0);
    expect((await invitationState(created.ownerMembership.invitationId))?.status).toBe("pending");
  });

  it("rechecks revocation after a first-login request waits for its invitation lock", async () => {
    const created = await createWorkspace();
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM user_invitations WHERE id = $1 FOR UPDATE", [created.ownerMembership.invitationId]);
      const resolution = getUserByClerkId(db, CLERK_ID, EMAIL);
      await waitForBlockedQueries(1);
      await client.query("UPDATE user_invitations SET status = 'revoked' WHERE id = $1", [created.ownerMembership.invitationId]);
      await client.query("COMMIT");
      expect(await resolution).toBeNull();
      expect((await pool.query("SELECT id FROM users WHERE email = $1", [EMAIL])).rowCount).toBe(0);
    });
  });

  it("rolls back an entire onboarding package when its final audit write fails", async () => {
    await pool.query("CREATE FUNCTION reject_onboarding_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected onboarding audit failure'; END $$");
    await pool.query("CREATE TRIGGER reject_audit BEFORE INSERT ON onboarding_audit_events FOR EACH ROW EXECUTE FUNCTION reject_onboarding_audit()");
    try {
      const response = await server.inject({ method: "POST", url: "/onboarding/managed-workspaces", headers: headers(), payload: onboardingPayload() });
      expect(response.statusCode).toBe(500);
      for (const table of ["organisations", "workspaces", "user_invitations", "workspace_memberships", "workspace_entitlements", "onboarding_projects"]) {
        expect((await pool.query(`SELECT id FROM ${table}`)).rowCount).toBe(0);
      }
      expect((await pool.query("SELECT id FROM venues")).rowCount).toBe(2);
    } finally {
      await pool.query("DROP TRIGGER reject_audit ON onboarding_audit_events");
      await pool.query("DROP FUNCTION reject_onboarding_audit()");
    }
  });

  it("allows only one workspace to attach to a venue under concurrent provisioning", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM venues WHERE id = $1 FOR UPDATE", [VENUE]);
      const responses = Promise.all([EMAIL, "second-owner@example.test"].map((email) => server.inject({
        method: "POST", url: "/onboarding/managed-workspaces", headers: headers(), payload: onboardingPayload(email),
      })));
      await waitForBlockedQueries(2);
      await client.query("COMMIT");
      expect((await responses).map((response) => response.statusCode).sort()).toEqual([201, 409]);
      expect((await pool.query("SELECT id FROM workspaces WHERE primary_venue_id = $1", [VENUE])).rowCount).toBe(1);
      expect((await pool.query("SELECT id FROM organisations")).rowCount).toBe(1);
      expect((await pool.query("SELECT id FROM user_invitations")).rowCount).toBe(1);
    });
  });

  // Here the identity is proved too: the tokens are really signed and the real
  // verifier judges them. What only these cases need is imported beside them.
  describe("who signs in, and as what", async () => {
    const { setAuthDb, verifySignIn } = await import("../middleware/auth.js");
    const { databasePersistence } = await import("../routes/webhooks.js");
    const { resolveWsUser } = await import("../ws/layout-socket.js");
    const { currentClaims, sessionKeys, sessionToken } = await import("./helpers/clerk-session-token.js");
    const keys = sessionKeys();

    // The outer afterAll puts every stubbed setting back.
    beforeAll(() => {
      setAuthDb(db);
      vi.stubEnv("CLERK_SECRET_KEY", "sk_test_dummy");
      vi.stubEnv("CLERK_JWT_KEY", keys.publicPem);
    });

    function signedIn(claims: Readonly<Record<string, unknown>>): { authorization: string } {
      return { authorization: `Bearer ${sessionToken(keys.privatePem, currentClaims(claims))}` };
    }

    async function venueName(id: string): Promise<string | undefined> {
      return (await pool.query<{ name: string }>("SELECT name FROM venues WHERE id = $1", [id])).rows[0]?.name;
    }

    /** Who the row belongs to and what it lets them do. */
    async function accountRow(id: string): Promise<unknown> {
      return (await pool.query("SELECT clerk_id, email, name, role, platform_role, venue_id FROM users WHERE id = $1", [id])).rows[0];
    }

    /** An invitation made apart from any workspace, waiting until tomorrow. */
    async function inviteSeparately(email: string, role: string, venueId: string): Promise<string> {
      const invitation = await pool.query<{ id: string }>(
        "INSERT INTO user_invitations(email, role, venue_id, status, expires_at) VALUES ($1, $2, $3, 'pending', now() + interval '1 day') RETURNING id",
        [email, role, venueId]);
      const id = invitation.rows[0]?.id;
      if (id === undefined) throw new Error("Expected invitation fixture");
      return id;
    }

    it("takes role, venue and platform authority from the person's record, whatever the sign-in claims", async () => {
      const id = await insertExistingUser({ venueId: VENUE, role: "staff" });
      const claimingMore = signedIn({ sub: CLERK_ID, email: EMAIL, role: "admin", platformRole: "admin", venueId: OTHER_VENUE });

      expect(await verifySignIn({ headers: claimingMore })).toEqual({ ok: true, user: {
        id, email: EMAIL, name: "Existing fixture user", role: "staff", platformRole: "none", venueId: VENUE } });

      const made = await server.inject({ method: "POST", url: "/venues", headers: claimingMore,
        payload: { name: "Claimed venue", slug: "claimed-venue", address: "Claimed address" } });
      expect(made.statusCode, made.body).toBe(403);
      expect(made.json()).toEqual({ error: "Venviewer platform administrator access required", code: "FORBIDDEN" });
      expect((await pool.query("SELECT id FROM venues")).rowCount).toBe(2);

      const renamed = await server.inject({ method: "PATCH", url: `/venues/${OTHER_VENUE}`, headers: claimingMore,
        payload: { name: "Claimed venue" } });
      expect(renamed.statusCode, renamed.body).toBe(403);
      expect(renamed.json()).toEqual({ error: "Insufficient permissions", code: "FORBIDDEN" });
      expect(await venueName(OTHER_VENUE)).toBe("Other venue fixture");
    });

    it("refuses somebody nobody invited, and keeps no account for them", async () => {
      const response = await server.inject({ method: "PATCH", url: `/venues/${VENUE}`,
        headers: signedIn({ sub: "user_uninvited_fixture", email: "uninvited@example.test" }), payload: { name: "Claimed venue" } });
      expect(response.statusCode, response.body).toBe(403);
      expect(response.json()).toEqual({ error: "Invitation required", code: "INVITATION_REQUIRED" });
      expect((await pool.query("SELECT id FROM users WHERE email = $1", ["uninvited@example.test"])).rowCount).toBe(0);
      expect(await venueName(VENUE)).toBe("Existing venue fixture");
    });

    // No invitation waits, unlike in the outer suite's case of this kind, so the
    // lock-free read could answer: it must not take the other person's row.
    it("gives nobody another person's account because they share its address", async () => {
      const id = await insertExistingUser({ clerkId: "user_original_fixture", venueId: VENUE, role: "admin" });
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
      expect(await accountRow(id)).toEqual({ clerk_id: "user_original_fixture", email: EMAIL, name: "Existing fixture user",
        role: "admin", platform_role: "none", venue_id: VENUE });
    });

    it("keeps one account for a person whose address has changed", async () => {
      const newAddress = "new-address@example.test";
      const id = await insertExistingUser({ role: "client" });
      const invitationId = await inviteSeparately(newAddress, "staff", VENUE);
      expect(await getUserByClerkId(db, CLERK_ID, newAddress)).toMatchObject({ id, role: "staff", venueId: VENUE });
      expect((await pool.query("SELECT id FROM users WHERE clerk_id = $1", [CLERK_ID])).rows).toEqual([{ id }]);
      expect((await pool.query("SELECT id FROM users WHERE email = $1", [newAddress])).rowCount).toBe(0);
      expect(await invitationState(invitationId)).toMatchObject({ status: "accepted", accepted_by: id });
    });

    // The words of the record are written out on purpose: were the constant in
    // auth.ts renamed, every deletion already recorded would be forgotten.
    it("never admits a deleted sign-in account, even where no person's row is left", async () => {
      await pool.query("INSERT INTO general_audit_log(action, target_type, target_id, summary) VALUES ('clerk.user_deleted', 'clerk_user', $1, 'Sign-in account deleted')", [CLERK_ID]);
      const created = await createWorkspace();
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
      expect((await pool.query("SELECT id FROM users WHERE email = $1", [EMAIL])).rowCount).toBe(0);
      expect((await invitationState(created.ownerMembership.invitationId))?.status).toBe("pending");

      expect(await getUserByClerkId(db, "user_new_account_fixture", EMAIL)).toMatchObject({ role: "admin", venueId: VENUE });
    });

    // Deleting a sign-in account takes it off the person's row, which keeps the
    // address. A token made just before the deletion must not put it back.
    it("never links a deleted sign-in account to the row that still holds its address", async () => {
      await pool.query("INSERT INTO general_audit_log(action, target_type, target_id, summary) VALUES ('clerk.user_deleted', 'clerk_user', $1, 'Sign-in account deleted')", [CLERK_ID]);
      const id = await insertExistingUser({ clerkId: null, venueId: VENUE, role: "staff" });
      const before = await accountRow(id);
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
      expect(await accountRow(id)).toEqual(before);

      expect(await getUserByClerkId(db, "user_new_account_fixture", EMAIL)).toMatchObject({ id, role: "staff", venueId: VENUE });
    });

    it("a person whose account was made for them keeps their venue and role at the first sign-in", async () => {
      const id = await insertExistingUser({ clerkId: null, venueId: VENUE, role: "staff" });
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual({ id, email: EMAIL, name: "Existing fixture user",
        role: "staff", platformRole: "none", venueId: VENUE });
      expect(await accountRow(id)).toEqual({ clerk_id: CLERK_ID, email: EMAIL, name: "Existing fixture user",
        role: "staff", platform_role: "none", venue_id: VENUE });
    });

    // The first read leaves this account to the transaction, which judges by
    // itself whether the invitation still counts.
    it("a customer whose account was made for them stays one when an invitation as administrator has run out", async () => {
      const id = await insertExistingUser({ clerkId: null, role: "client" });
      const invitationId = await inviteSeparately(EMAIL, "admin", VENUE);
      await pool.query("UPDATE user_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", [invitationId]);
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual({ id, email: EMAIL, name: "Existing fixture user",
        role: "client", platformRole: "none", venueId: null });
      expect(await accountRow(id)).toEqual({ clerk_id: CLERK_ID, email: EMAIL, name: "Existing fixture user",
        role: "client", platform_role: "none", venue_id: null });
      expect(await invitationState(invitationId)).toEqual({ status: "pending", accepted_by: null, accepted_at: null });
    });

    // A person's address can change to one that was invited separately. The
    // invitation then waits for somebody who already has access.
    it("an administrator stays one when a lesser invitation waits at the same venue", async () => {
      const id = await insertExistingUser({ venueId: VENUE, role: "admin" });
      const before = await accountRow(id);
      await inviteSeparately(EMAIL, "staff", VENUE);
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual({ id, email: EMAIL, name: "Existing fixture user",
        role: "admin", platformRole: "none", venueId: VENUE });
      expect(await accountRow(id)).toEqual(before);
    });

    // Deliberate: granting the other role in the office is refused as well
    // (ROLE_CHANGE_CONFLICT in services/workspace-invitations.ts).
    it("a member of staff keeps their role when an invitation names a different one", async () => {
      const id = await insertExistingUser({ venueId: VENUE, role: "staff" });
      const before = await accountRow(id);
      const invitationId = await inviteSeparately(EMAIL, "hallkeeper", VENUE);
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual({ id, email: EMAIL, name: "Existing fixture user",
        role: "staff", platformRole: "none", venueId: VENUE });
      expect(await accountRow(id)).toEqual(before);
      expect(await invitationState(invitationId)).toEqual({ status: "pending", accepted_by: null, accepted_at: null });
    });

    it("a person at one venue signs in to it as before while another venue's invitation waits", async () => {
      const id = await insertExistingUser({ venueId: OTHER_VENUE, role: "staff" });
      const before = await accountRow(id);
      const invitationId = await inviteSeparately(EMAIL, "admin", VENUE);
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual({ id, email: EMAIL, name: "Existing fixture user",
        role: "staff", platformRole: "none", venueId: OTHER_VENUE });
      expect(await accountRow(id)).toEqual(before);
      expect(await invitationState(invitationId)).toEqual({ status: "pending", accepted_by: null, accepted_at: null });
    });

    // The approved-domain setting is for new people only.
    it("a customer on an approved domain stays a customer", async () => {
      const id = await insertExistingUser({ clerkId: null, role: "client" });
      vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "example.test");
      vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE", "staff");
      vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID", VENUE);
      try {
        expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual({ id, email: EMAIL, name: "Existing fixture user",
          role: "client", platformRole: "none", venueId: null });
        expect(await accountRow(id)).toEqual({ clerk_id: CLERK_ID, email: EMAIL, name: "Existing fixture user",
          role: "client", platform_role: "none", venue_id: null });
      } finally {
        vi.stubEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "");
      }
    });

    it("records once who took up access, and at which client", async () => {
      const created = await createWorkspace();
      const user = await getUserByClerkId(db, CLERK_ID, EMAIL);
      if (user === null) throw new Error("Expected invited user");
      expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toEqual(user);
      const recorded = await pool.query<{ workspace_id: string; actor_user_id: string | null; summary: string }>(
        "SELECT workspace_id, actor_user_id, summary FROM onboarding_audit_events WHERE event_type = 'member_access_accepted'");
      expect(recorded.rows).toHaveLength(1);
      expect(recorded.rows[0]).toMatchObject({ workspace_id: created.workspace.id, actor_user_id: user.id });
      expect(recorded.rows[0]?.summary).toContain(EMAIL);
      expect(recorded.rows[0]?.summary).toContain("admin");
    });

    // Who is on record, and who nothing is on record for: one statement says
    // both, and what it cannot say is left to the transaction.
    describe("answered by one question", () => {
      const asked: string[] = [];
      /** The same database, writing down every statement on its way out, a transaction's own too. */
      function counted(): Database {
        asked.length = 0;
        return drizzle(pool, { schema, logger: { logQuery: (statement) => { asked.push(statement); } } });
      }

      /** Something is committed after the next question is answered and before whoever asked goes on. */
      function onceAnswered(commit: () => Promise<unknown>): void {
        const ask = pool.query.bind(pool) as (...sent: unknown[]) => Promise<unknown>;
        vi.spyOn(pool, "query").mockImplementationOnce((async (...sent: unknown[]) => {
          const answer = await ask(...sent);
          await commit();
          return answer;
        }) as never);
      }

      afterEach(() => { vi.restoreAllMocks(); });

      it.each([
        { label: "nobody invited", invitation: null },
        { label: "whose invitation has run out", invitation: { status: "pending", ends: "-1 minute" } },
        { label: "whose invitation was withdrawn", invitation: { status: "revoked", ends: "1 day" } },
      ])("tells somebody $label so with one statement", async ({ invitation }) => {
        if (invitation !== null) {
          await pool.query("INSERT INTO user_invitations(email, role, venue_id, status, expires_at) VALUES ($1, 'staff', $2, $3, now() + $4::interval)",
            [EMAIL, VENUE, invitation.status, invitation.ends]);
        }
        expect(await getUserByClerkId(counted(), CLERK_ID, EMAIL)).toBeNull();
        expect(asked).toHaveLength(1);
      });

      it("says the same to a request, a live line and the sign-in service's own notice", async () => {
        const clerkId = "user_uninvited_fixture";
        const email = "uninvited@example.test";
        const headers = signedIn({ sub: clerkId, email });
        const database = counted();
        setAuthDb(database);
        try {
          expect(await verifySignIn({ headers })).toEqual({ ok: false, status: 403, body: { error: "Invitation required", code: "INVITATION_REQUIRED" } });
        } finally {
          setAuthDb(db);
        }
        expect(await resolveWsUser(database, headers.authorization.slice("Bearer ".length), false)).toBeNull();
        expect(await databasePersistence(database).resolveCreatedUser(clerkId, email)).toBeNull();
        expect(asked).toHaveLength(3);
      });

      // The other account's row stands first, so that taking whichever comes first would show.
      it("knows a person by their sign-in account when another account holds their new address", async () => {
        const newAddress = "new-address@example.test";
        await pool.query("INSERT INTO users(clerk_id, email, name, role, venue_id) VALUES ('user_original_fixture', $1, 'Somebody else', 'admin', $2)", [newAddress, OTHER_VENUE]);
        const id = await insertExistingUser({ venueId: VENUE, role: "staff" });
        expect(await getUserByClerkId(counted(), CLERK_ID, newAddress)).toEqual({ id, email: EMAIL, name: "Existing fixture user",
          role: "staff", platformRole: "none", venueId: VENUE });
        expect(asked).toHaveLength(1);
      });

      it("lets somebody new in on an invitation for their whole domain", async () => {
        await pool.query("INSERT INTO user_invitations(domain, role, venue_id, status) VALUES ('example.test', 'staff', $1, 'pending')", [VENUE]);
        expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toMatchObject({ email: EMAIL, role: "staff", venueId: VENUE });
      });

      // The first one takes up the invitation and writes the account in one
      // commit. Whoever looked at the accounts before it and at the invitations
      // after it would find neither, and turn an invited person away.
      it("a second request beside a person's first one finds the account that one is writing", async () => {
        await inviteSeparately(EMAIL, "staff", VENUE);
        const first: (JwtUser | null)[] = [];
        onceAnswered(async () => { first.push(await getUserByClerkId(db, CLERK_ID, EMAIL)); });
        const second = await getUserByClerkId(db, CLERK_ID, EMAIL);
        expect(second).toMatchObject({ email: EMAIL, role: "staff", venueId: VENUE });
        expect(first).toEqual([second]);
      });

      it("an invitation sent while somebody was being turned away counts at their next request", async () => {
        onceAnswered(() => inviteSeparately(EMAIL, "staff", VENUE));
        expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toBeNull();
        expect(await getUserByClerkId(db, CLERK_ID, EMAIL)).toMatchObject({ email: EMAIL, role: "staff", venueId: VENUE });
      });
    });
  });
});
