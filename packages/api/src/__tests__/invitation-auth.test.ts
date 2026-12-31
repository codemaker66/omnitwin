import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import { userInvitations, users, venues, workspaceMemberships } from "../db/schema.js";
import {
  getApprovedDomainGrant,
  getUserByClerkId,
  normalizeAuthEmail,
  resolveVerifiedClerkEmail,
} from "../middleware/auth.js";

type UserRow = typeof users.$inferSelect;
type InvitationRow = typeof userInvitations.$inferSelect;

interface RecordedInsert {
  readonly table: unknown;
  readonly values: unknown;
}

interface RecordedUpdate {
  readonly table: unknown;
  readonly values: unknown;
}

interface MockDbState {
  readonly inserted: RecordedInsert[];
  readonly updated: RecordedUpdate[];
  readonly calls: { transactions: number; firstReads: number };
}

interface MockQuery extends Promise<readonly unknown[]> {
  limit(limit: number): MockQuery;
  orderBy(...columns: unknown[]): MockQuery;
  for(mode: string, of?: unknown): Promise<readonly unknown[]>;
}

const USER_ID = "11111111-1111-4111-8111-111111111111";
const VENUE_ID = "22222222-2222-4222-8222-222222222222";

function userRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: USER_ID,
    clerkId: null,
    email: "invited@example.com",
    name: "Invited User",
    displayName: null,
    phone: null,
    organizationName: null,
    role: "planner",
    platformRole: "none",
    venueId: null,
    username: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function invitationRow(overrides: Partial<InvitationRow> = {}): InvitationRow {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    email: "invited@example.com",
    domain: null,
    role: "staff",
    venueId: VENUE_ID,
    tokenHash: null,
    status: "pending",
    expiresAt: new Date("2030-01-01T00:00:00Z"),
    acceptedAt: null,
    acceptedBy: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function makeMockDb(options: {
  readonly existingByClerk?: UserRow;
  readonly existingByEmail?: UserRow;
  readonly emailInvitation?: InvitationRow;
  readonly domainInvitation?: InvitationRow;
  readonly createdUser?: UserRow;
  readonly invitationClaimSucceeds?: boolean;
  readonly venueExists?: boolean;
  /** What a venue has let the address in to an event with. */
  readonly letIn?: readonly { readonly name: string | null; readonly addedAt: Date }[];
} = {}): { readonly db: Database; readonly state: MockDbState } {
  const state: MockDbState = { inserted: [], updated: [], calls: { transactions: 0, firstReads: 0 } };
  let userSelectCount = 0;
  let invitationSelectCount = 0;
  const invitationClaimSucceeds = options.invitationClaimSucceeds ?? true;
  const query = (result: readonly unknown[]): MockQuery => Object.assign(Promise.resolve(result), {
    limit: (_limit: number) => query(result),
    orderBy: (..._columns: unknown[]) => query(result),
    for: (_mode: string, _of?: unknown) => Promise.resolve(result),
  });

  const hasActiveInvitation = [options.emailInvitation, options.domainInvitation].some((invitation) =>
    invitation !== undefined && invitation.status === "pending" && invitation.acceptedAt === null &&
    (invitation.expiresAt === null || invitation.expiresAt > new Date()));

  const db = {
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => ({
        // What a venue has let the address in to: a part of the first read,
        // and asked again in the transaction that may make an account of it.
        innerJoin: (_table: unknown, _condition: unknown) => {
          const joined = {
            innerJoin: (_venues: unknown, _on: unknown) => joined,
            where: (_where: unknown) => query(options.letIn ?? []),
          };
          return joined;
        },
        // The lock-free first read: every account by this identity or this
        // address, or a row without one, each saying if an invitation or an
        // event waits.
        leftJoin: (_table: unknown, _condition: unknown) => {
          state.calls.firstReads += 1;
          const accounts = [options.existingByClerk, options.existingByEmail].filter((account) => account !== undefined);
          return query((accounts.length === 0 ? [null] : accounts).map((user) => ({ invited: hasActiveInvitation, letIn: user === null && (options.letIn ?? []).length > 0, user })));
        },
        where: (_condition: unknown) => {
            // The part of the first read that looks for an invitation.
            if (fields !== undefined && table === userInvitations) return query([]);

            if (table === users) {
              userSelectCount += 1;
              if (userSelectCount === 1) {
                return query(options.existingByClerk === undefined ? [] : [options.existingByClerk]);
              }
              return query(options.existingByEmail === undefined ? [] : [options.existingByEmail]);
            }

            if (table === userInvitations) {
              invitationSelectCount += 1;
              if (invitationSelectCount === 1) {
                return query(options.emailInvitation === undefined ? [] : [options.emailInvitation]);
              }
              return query(options.domainInvitation === undefined ? [] : [options.domainInvitation]);
            }

            if (table === venues) return query(options.venueExists === false ? [] : [{ id: VENUE_ID }]);
            return query([]);
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (values: unknown) => ({
        where: (_condition: unknown) => {
          state.updated.push({ table, values });
          const result = Promise.resolve([]);
          return Object.assign(result, {
            returning: (): Promise<readonly unknown[]> => {
              if (table === userInvitations && asRecord(values)["status"] === "accepted") {
                return Promise.resolve(invitationClaimSucceeds ? [{ id: "33333333-3333-4333-8333-333333333333" }] : []);
              }
              if (table === users) return Promise.resolve([{ ...(options.existingByClerk ?? options.existingByEmail ?? userRow()), ...asRecord(values) }]);
              return Promise.resolve([]);
            },
          });
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: unknown) => ({
        returning: (): Promise<readonly unknown[]> => {
          state.inserted.push({ table, values });
          if (table !== users) return Promise.resolve([]);
          return Promise.resolve([options.createdUser ?? userRow({
            id: "44444444-4444-4444-8444-444444444444",
            clerkId: asRecord(values)["clerkId"] as string,
            email: asRecord(values)["email"] as string,
            role: asRecord(values)["role"] as string,
            platformRole: asRecord(values)["platformRole"] as string,
            venueId: asRecord(values)["venueId"] as string | null,
          })]);
        },
      }),
    }),
    transaction: async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> => {
      state.calls.transactions += 1;
      return callback(db);
    },
    execute: () => Promise.resolve([]),
  };

  return { db: db as never as Database, state };
}

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, name);
    return;
  }
  process.env[name] = value;
}

describe("Clerk invitation access policy", () => {
  const originalDomains = process.env["VENVIEWER_APPROVED_AUTH_DOMAINS"];
  const originalDomainRole = process.env["VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE"];
  const originalDomainVenue = process.env["VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID"];

  beforeEach(() => {
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", undefined);
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE", undefined);
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID", undefined);
  });

  afterEach(() => {
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", originalDomains);
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE", originalDomainRole);
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID", originalDomainVenue);
  });

  it("normalizes real email addresses and rejects invalid/missing email", () => {
    expect(normalizeAuthEmail("  Invited@Example.COM ")).toBe("invited@example.com");
    expect(normalizeAuthEmail("not-email")).toBeNull();
    expect(normalizeAuthEmail(undefined)).toBeNull();
  });

  it("requires an explicit verified email signal from Clerk payloads", () => {
    expect(resolveVerifiedClerkEmail({ email: "person@example.com", email_verified: true })).toEqual({
      ok: true,
      email: "person@example.com",
    });
    expect(resolveVerifiedClerkEmail({ email: "person@example.com" })).toEqual({
      ok: false,
      code: "EMAIL_UNVERIFIED",
      message: "Email address must be verified before access is granted",
    });
    expect(resolveVerifiedClerkEmail({ sub: "clerk_missing" })).toEqual({
      ok: false,
      code: "EMAIL_REQUIRED",
      message: "A verified email address is required",
    });
  });

  it("creates a local user only when a pending email invitation exists", async () => {
    const createdUser = userRow({
      id: "44444444-4444-4444-8444-444444444444",
      clerkId: "clerk_invited",
      email: "invited@example.com",
      role: "staff",
      venueId: VENUE_ID,
    });
    const { db, state } = makeMockDb({
      emailInvitation: invitationRow(),
      createdUser,
    });

    const user = await getUserByClerkId(db, "clerk_invited", "Invited@Example.com");

    expect(user).toEqual({
      id: createdUser.id,
      email: "invited@example.com",
      name: "Invited User",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
    });
    expect(state.inserted).toHaveLength(1);
    expect(state.inserted[0]?.table).toBe(users);
    expect(state.inserted[0]?.values).toMatchObject({
      clerkId: "clerk_invited",
      email: "invited@example.com",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
    });
    expect(state.updated).toHaveLength(2);
    expect(state.updated[0]?.table).toBe(userInvitations);
    expect(state.updated[0]?.values).toMatchObject({
      status: "accepted",
      acceptedBy: createdUser.id,
    });
    expect(state.updated[1]?.table).toBe(workspaceMemberships);
    expect(state.updated[1]?.values).toMatchObject({
      userId: createdUser.id,
      status: "active",
    });
  });

  it("fails the transaction if an invitation cannot be accepted after account resolution", async () => {
    const { db, state } = makeMockDb({
      emailInvitation: invitationRow(),
      invitationClaimSucceeds: false,
    });

    await expect(getUserByClerkId(db, "clerk_race", "Invited@Example.com")).rejects.toThrow("Invitation changed");
    expect(state.updated).toHaveLength(1);
    expect(state.updated[0]?.table).toBe(userInvitations);
    expect(state.updated[0]?.values).toMatchObject({
      status: "accepted",
    });
  });

  it("resolves an already-linked account in one read, without the account-linking transaction", async () => {
    const linked = userRow({
      id: "66666666-6666-4666-8666-666666666666",
      clerkId: "clerk_linked",
      email: "linked@example.com",
      name: "Linked Staff",
      role: "staff",
      platformRole: "admin",
      venueId: VENUE_ID,
    });
    const { db, state } = makeMockDb({ existingByClerk: linked });

    const user = await getUserByClerkId(db, "clerk_linked", " Linked@Example.com ");

    expect(user).toEqual({
      id: linked.id,
      email: "linked@example.com",
      name: "Linked Staff",
      role: "staff",
      platformRole: "admin",
      venueId: VENUE_ID,
    });
    expect(state.calls).toEqual({ transactions: 0, firstReads: 1 });
    expect(state.inserted).toHaveLength(0);
    expect(state.updated).toHaveLength(0);
  });

  it("keeps a linked account with a pending invitation on the locking path", async () => {
    const linked = userRow({ clerkId: "clerk_linked", role: "staff", venueId: VENUE_ID });
    const { db, state } = makeMockDb({
      existingByClerk: linked,
      emailInvitation: invitationRow({ role: "admin", venueId: VENUE_ID }),
    });

    const user = await getUserByClerkId(db, "clerk_linked", "invited@example.com");

    expect(user).toMatchObject({ id: linked.id, role: "admin", venueId: VENUE_ID });
    expect(state.calls).toEqual({ transactions: 1, firstReads: 1 });
    expect(state.updated.map((update) => update.table)).toEqual([users, userInvitations, workspaceMemberships]);
  });

  it("does not let an expired invitation push a linked account onto the locking path", async () => {
    const linked = userRow({ clerkId: "clerk_linked", role: "planner" });
    const { db, state } = makeMockDb({
      existingByClerk: linked,
      emailInvitation: invitationRow({ expiresAt: new Date("2020-01-01T00:00:00Z") }),
    });

    expect(await getUserByClerkId(db, "clerk_linked", "invited@example.com")).toMatchObject({ id: linked.id, role: "planner" });
    expect(state.calls).toEqual({ transactions: 0, firstReads: 1 });
  });

  it("does not create a planner user for an uninvited Clerk identity", async () => {
    const { db, state } = makeMockDb();

    const user = await getUserByClerkId(db, "clerk_uninvited", "stranger@example.com");

    expect(user).toBeNull();
    expect(state.calls).toEqual({ transactions: 0, firstReads: 1 });
    expect(state.inserted).toHaveLength(0);
    expect(state.updated).toHaveLength(0);
  });

  it("makes a client of somebody a venue has let in to an event, by the last name written that reads as one", async () => {
    const { db, state } = makeMockDb({ letIn: [
      { name: "Morag Test", addedAt: new Date("2026-02-01T00:00:00Z") },
      { name: "Morag Tset", addedAt: new Date("2026-01-01T00:00:00Z") },
      { name: "0141 496 0000", addedAt: new Date("2026-03-01T00:00:00Z") },
      { name: null, addedAt: new Date("2026-04-01T00:00:00Z") },
    ] });

    await getUserByClerkId(db, "clerk_let_in", "Morag@Example.test");

    expect(state.calls).toEqual({ transactions: 1, firstReads: 1 });
    expect(state.inserted).toEqual([{ table: users, values: {
      clerkId: "clerk_let_in", email: "morag@example.test", name: "Morag Test", role: "client", platformRole: "none", venueId: null,
    } }]);
    // The event is not taken up here, and no invitation is claimed.
    expect(state.updated).toEqual([]);
  });

  it("gives what a pending invitation says where an event waits for the same address", async () => {
    const { db, state } = makeMockDb({ emailInvitation: invitationRow({ email: "invited@example.test" }), letIn: [{ name: "Morag Test", addedAt: new Date("2026-02-01T00:00:00Z") }] });

    await getUserByClerkId(db, "clerk_both", "invited@example.test");

    expect(state.inserted[0]?.values).toMatchObject({ name: "invited", role: "staff", venueId: VENUE_ID });
  });

  it("rejects expired invitations", async () => {
    const { db, state } = makeMockDb({
      emailInvitation: invitationRow({ expiresAt: new Date("2020-01-01T00:00:00Z") }),
    });

    const user = await getUserByClerkId(db, "clerk_expired", "invited@example.com");

    expect(user).toBeNull();
    expect(state.inserted).toHaveLength(0);
  });

  it("links an existing pre-provisioned user row without changing role or venue scope", async () => {
    const existing = userRow({
      id: "55555555-5555-4555-8555-555555555555",
      clerkId: null,
      email: "seeded@example.com",
      role: "hallkeeper",
      platformRole: "none",
      venueId: VENUE_ID,
    });
    const { db, state } = makeMockDb({ existingByEmail: existing });

    const user = await getUserByClerkId(db, "clerk_seeded", "seeded@example.com");

    expect(user).toEqual({
      id: existing.id,
      email: "seeded@example.com",
      name: "Invited User",
      role: "hallkeeper",
      platformRole: "none",
      venueId: VENUE_ID,
    });
    expect(state.inserted).toHaveLength(0);
    expect(state.updated[0]?.table).toBe(users);
    expect(state.updated[0]?.values).toMatchObject({ clerkId: "clerk_seeded" });
  });

  it("does not link an email row already bound to another Clerk identity", async () => {
    const { db, state } = makeMockDb({
      existingByEmail: userRow({ clerkId: "clerk_other", email: "taken@example.com" }),
    });

    const user = await getUserByClerkId(db, "clerk_attacker", "taken@example.com");

    expect(user).toBeNull();
    expect(state.inserted).toHaveLength(0);
    expect(state.updated).toHaveLength(0);
  });

  it("keeps approved domains disabled unless explicitly configured", () => {
    expect(getApprovedDomainGrant("planner@approved.example")).toBeNull();

    setEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "approved.example");
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE", "planner");
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID", VENUE_ID);

    expect(getApprovedDomainGrant("planner@approved.example")).toEqual({
      role: "planner",
      venueId: VENUE_ID,
    });
  });

  it("does not take a look-alike for an approved domain", () => {
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "approved.example");

    expect(getApprovedDomainGrant("person@sub.approved.example")).toBeNull();
    expect(getApprovedDomainGrant("person@notapproved.example")).toBeNull();
    expect(getApprovedDomainGrant("person@approved.example.attacker.example")).toBeNull();
  });

  // The default is the one in docs/operations/auth-access-policy.md.
  it("reads the approved list however it was typed", () => {
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", " @Approved.Example , SECOND.example ");

    expect(getApprovedDomainGrant("person@approved.example")).toEqual({ role: "planner", venueId: null });
    expect(getApprovedDomainGrant("person@second.example")).toEqual({ role: "planner", venueId: null });
  });

  it("does not fall back to an approved domain when an explicit invitation points to a deleted venue", async () => {
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "example.com");
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE", "staff");
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID", VENUE_ID);
    const { db, state } = makeMockDb({ emailInvitation: invitationRow(), venueExists: false });
    expect(await getUserByClerkId(db, "clerk_deleted_venue", "invited@example.com")).toBeNull();
    expect(state.inserted).toHaveLength(0);
  });

  it("creates domain-approved users only under the explicit domain policy", async () => {
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAINS", "approved.example");
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_ROLE", "staff");
    setEnv("VENVIEWER_APPROVED_AUTH_DOMAIN_VENUE_ID", VENUE_ID);
    const createdUser = userRow({
      id: "66666666-6666-4666-8666-666666666666",
      clerkId: "clerk_domain",
      email: "person@approved.example",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
    });
    const { db, state } = makeMockDb({ createdUser });

    const user = await getUserByClerkId(db, "clerk_domain", "person@approved.example");

    expect(user).toEqual({
      id: createdUser.id,
      email: "person@approved.example",
      name: "Invited User",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
    });
    expect(state.inserted[0]?.values).toMatchObject({
      clerkId: "clerk_domain",
      email: "person@approved.example",
      role: "staff",
      platformRole: "none",
      venueId: VENUE_ID,
    });
  });

  it("links a pre-provisioned Venviewer platform admin without assigning a venue", async () => {
    const existing = userRow({
      id: "77777777-7777-4777-8777-777777777777",
      clerkId: null,
      email: "morgan@example.test",
      role: "admin",
      platformRole: "admin",
      venueId: null,
    });
    const { db, state } = makeMockDb({ existingByEmail: existing });

    const user = await getUserByClerkId(db, "clerk_platform_admin", "MORGAN@example.test");

    expect(user).toEqual({
      id: existing.id,
      email: "morgan@example.test",
      name: "Invited User",
      role: "admin",
      platformRole: "admin",
      venueId: null,
    });
    expect(state.inserted).toHaveLength(0);
    expect(state.updated[0]?.table).toBe(users);
    expect(state.updated[0]?.values).toMatchObject({ clerkId: "clerk_platform_admin" });
  });
});
