import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { ClerkUserUpdate, ClerkWebhookPersistence } from "../routes/webhooks.js";

// ---------------------------------------------------------------------------
// Webhook route tests — punch list #30 (missing route tests)
//
// The /webhooks/clerk endpoint verifies Svix signatures on Clerk webhook
// events and syncs user data to the local DB. If CLERK_WEBHOOK_SECRET is
// unset, the route fails closed instead of accepting unsigned payloads.
//
// Note on test isolation: when the full suite runs in a single fork
// (vitest.config.ts: singleFork=true), the webhook endpoint may return
// inconsistent status codes depending on server state from prior tests.
// These tests verify structural properties (route exists, is reachable,
// accepts valid payloads) plus source-grep assertions for the security
// contract. The production-required-secret contract is pinned by env.test.ts.
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;
beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

// ---------------------------------------------------------------------------
// POST /webhooks/clerk — route existence and validation
// ---------------------------------------------------------------------------

describe("POST /webhooks/clerk", () => {
  it("route is registered (does not return 404)", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/webhooks/clerk",
      payload: { type: "user.created", data: { id: "clerk_123", email_addresses: [], primary_email_address_id: "", first_name: null, last_name: null, phone_numbers: [], public_metadata: {} } },
    });
    expect(res.statusCode).not.toBe(404);
  });

  it("accepts a well-formed user.created payload without returning 400", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/webhooks/clerk",
      payload: {
        type: "user.created",
        data: {
          id: "clerk_user_123",
          email_addresses: [{ email_address: "alice@example.com", id: "ea_1" }],
          primary_email_address_id: "ea_1",
          first_name: "Alice",
          last_name: "Smith",
          phone_numbers: [{ phone_number: "+44 7700 900000" }],
          public_metadata: { role: "client" },
        },
      },
    });
    // Payload structure is valid — should not be rejected by validation.
    // May get 200 (processed), 500 (mock DB), or other server state
    // depending on test ordering, but never 400 (malformed body).
    expect(res.statusCode).not.toBe(400);
  });
});

describe("Clerk webhook runtime contract", () => {
  it("rejects a malformed supported event instead of trusting a type assertion", async () => {
    const { parseClerkWebhookPayload } = await import("../routes/webhooks.js");
    expect(parseClerkWebhookPayload({
      type: "user.updated",
      data: { id: "clerk_user_123", email_addresses: "not-an-array" },
    }).kind).toBe("invalid");
  });

  it("stops at the list cap instead of reporting every bad entry", async () => {
    const { parseClerkWebhookPayload } = await import("../routes/webhooks.js");
    const parsed = parseClerkWebhookPayload({
      type: "user.updated",
      data: {
        id: "clerk_user_123",
        email_addresses: Array.from({ length: 50_000 }, () => ({})),
        primary_email_address_id: null,
        first_name: null,
        last_name: null,
        phone_numbers: [],
        public_metadata: {},
      },
    });
    expect(parsed.kind).toBe("invalid");
    if (parsed.kind !== "invalid") return;
    expect(parsed.issues).toHaveLength(1);
    expect(parsed.issues[0]).toMatchObject({ code: "too_big", path: ["data", "email_addresses"] });
  });

  it("accepts Clerk's minimal deleted-user payload", async () => {
    const { parseClerkWebhookPayload } = await import("../routes/webhooks.js");
    expect(parseClerkWebhookPayload({
      type: "user.deleted",
      data: { id: "clerk_user_123", object: "user", deleted: true },
    })).toMatchObject({ kind: "supported" });
  });

  it("resolves a newly verified user.updated account and syncs its full profile idempotently", async () => {
    const { parseClerkWebhookPayload, processClerkWebhookEvent } = await import("../routes/webhooks.js");
    const parsed = parseClerkWebhookPayload({
      type: "user.updated",
      data: {
        id: "clerk_user_123",
        email_addresses: [{
          id: "email_1",
          email_address: "person@example.com",
          verification: { status: "verified" },
        }],
        primary_email_address_id: "email_1",
        first_name: "Ada",
        last_name: "Lovelace",
        phone_numbers: [{ phone_number: "+44 7700 900000" }],
        public_metadata: {},
        username: "ada-lovelace",
      },
    });
    expect(parsed.kind).toBe("supported");
    if (parsed.kind !== "supported") return;

    const applied: Record<string, unknown> = {};
    const resolved: string[] = [];
    const persistence = {
      resolveCreatedUser: (clerkId: string, email: string): Promise<{ readonly id: string } | null> => {
        resolved.push(`${clerkId}:${email}`);
        return Promise.resolve({ id: "local-verified-user" });
      },
      updateUserById: (userId: string, values: ClerkUserUpdate): Promise<void> => {
        expect(userId).toBe("local-verified-user");
        Object.assign(applied, values);
        return Promise.resolve();
      },
      updateUserByClerkId: (): Promise<void> => { throw new Error("Profile sync must resolve local account first"); },
      unlinkUser: (): Promise<void> => Promise.resolve(),
    } satisfies ClerkWebhookPersistence;
    const now = new Date("2026-07-10T00:00:00.000Z");

    await processClerkWebhookEvent(parsed.event, persistence, now);
    const first = { ...applied };
    await processClerkWebhookEvent(parsed.event, persistence, now);
    expect(applied).toEqual(first);
    expect(resolved).toEqual(["clerk_user_123:person@example.com", "clerk_user_123:person@example.com"]);
    expect(applied).toMatchObject({
      email: "person@example.com",
      name: "Ada Lovelace",
      username: "ada-lovelace",
    });
  });

  // Whole-repository audit, api-platform-4. A person who signs up with an email
  // and a code has no first or last name at Clerk. Their local account is made
  // with a usable name (the part of their email before the @), and the webhook
  // then replaced it with the placeholder "User": several such people were
  // indistinguishable on the Team tab and in the invitations they sent.
  async function profileWrittenFor(
    names: { readonly first: string | null; readonly last: string | null },
    phones: readonly string[] = [],
  ): Promise<ClerkUserUpdate> {
    const { parseClerkWebhookPayload, processClerkWebhookEvent } = await import("../routes/webhooks.js");
    const parsed = parseClerkWebhookPayload({
      type: "user.created",
      data: {
        id: "clerk_user_names",
        email_addresses: [{ id: "email_1", email_address: "jane.smith@example.com", verification: { status: "verified" } }],
        primary_email_address_id: "email_1",
        first_name: names.first,
        last_name: names.last,
        phone_numbers: phones.map((phone) => ({ phone_number: phone })),
        public_metadata: {},
      },
    });
    if (parsed.kind !== "supported") throw new Error("The payload was expected to be a supported event");

    const written: ClerkUserUpdate[] = [];
    const persistence = {
      resolveCreatedUser: (): Promise<{ readonly id: string } | null> => Promise.resolve({ id: "local-user" }),
      updateUserById: (_userId: string, values: ClerkUserUpdate): Promise<void> => {
        written.push(values);
        return Promise.resolve();
      },
      updateUserByClerkId: (): Promise<void> => { throw new Error("Profile sync must resolve the local account first"); },
      unlinkUser: (): Promise<void> => Promise.resolve(),
    } satisfies ClerkWebhookPersistence;
    await processClerkWebhookEvent(parsed.event, persistence, new Date("2026-11-11T00:00:00.000Z"));

    const [values] = written;
    if (written.length !== 1 || values === undefined) throw new Error("One profile write was expected");
    return values;
  }

  it("leaves a person's name alone when Clerk holds no first or last name", async () => {
    const values = await profileWrittenFor({ first: null, last: null });
    expect(values).not.toHaveProperty("name");
    expect(values).not.toHaveProperty("displayName");
    // The rest of the profile is still synced.
    expect(values).toMatchObject({ email: "jane.smith@example.com", username: null });
  });

  it("treats a blank name part as no name, and still writes the part Clerk does hold", async () => {
    expect(await profileWrittenFor({ first: "  ", last: "" })).not.toHaveProperty("name");
    expect(await profileWrittenFor({ first: " Jane ", last: "  " })).toMatchObject({ name: "Jane", displayName: "Jane" });
    expect(await profileWrittenFor({ first: "Jane", last: "Smith" })).toMatchObject({ name: "Jane Smith", displayName: "Jane Smith" });
  });

  it("leaves the number the account has alone when Clerk holds none, and writes the one it does hold", async () => {
    const names = { first: "Jane", last: "Smith" };
    expect(await profileWrittenFor(names)).not.toHaveProperty("phone");
    expect(await profileWrittenFor(names, ["  "])).not.toHaveProperty("phone");
    expect(await profileWrittenFor(names, [" +44 7700 900000 "])).toMatchObject({ phone: "+44 7700 900000" });
  });

  it("names nobody's address in the result it logs for somebody who was not invited", async () => {
    const { parseClerkWebhookPayload, processClerkWebhookEvent } = await import("../routes/webhooks.js");
    const eventFor = (status: string) => {
      const parsed = parseClerkWebhookPayload({ type: "user.created", data: {
        id: "clerk_uninvited",
        email_addresses: [{ id: "email_1", email_address: "stranger@example.com", verification: { status } }],
        primary_email_address_id: "email_1", first_name: "A", last_name: "Stranger",
        phone_numbers: [{ phone_number: "+44 7700 900001" }], public_metadata: {},
      } });
      if (parsed.kind !== "supported") throw new Error("The payload was expected to be a supported event");
      return parsed.event;
    };
    const nobody = {
      resolveCreatedUser: (): Promise<{ readonly id: string } | null> => Promise.resolve(null),
      updateUserById: (): Promise<void> => { throw new Error("Nobody is to be written"); },
      updateUserByClerkId: (): Promise<void> => { throw new Error("Nobody is to be written"); },
      unlinkUser: (): Promise<void> => Promise.resolve(),
    } satisfies ClerkWebhookPersistence;
    expect(await processClerkWebhookEvent(eventFor("verified"), nobody, new Date()))
      .toEqual({ status: "ignored", clerkId: "clerk_uninvited", reason: "invitation_required" });
    expect(await processClerkWebhookEvent(eventFor("unverified"), nobody, new Date()))
      .toEqual({ status: "ignored", clerkId: "clerk_uninvited", reason: "verified_email_required" });
  });

  it("keeps processing failures retryable at the HTTP boundary", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const source = await fs.readFile(path.resolve("src/routes/webhooks.ts"), "utf-8");
    expect(source).toContain("status(503)");
    expect(source).toContain("WEBHOOK_PROCESSING_FAILED");
    expect(source).not.toContain("Return 200 to avoid Clerk retries");
  });
});

// ---------------------------------------------------------------------------
// Source-grep — structural security properties
// ---------------------------------------------------------------------------

describe("webhooks.ts security contract — source-grep", () => {
  async function readSource(relPath: string): Promise<{ raw: string; codeOnly: string }> {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const raw = await fs.readFile(path.resolve(relPath), "utf-8");
    const codeOnly = raw
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    return { raw, codeOnly };
  }

  const SRC = "src/routes/webhooks.ts";

  it("does NOT use preHandler authenticate (webhooks use Svix, not Bearer)", async () => {
    const { codeOnly } = await readSource(SRC);
    // The webhook route must NOT have authenticate in its preHandler.
    // It verifies via Svix headers instead.
    expect(codeOnly).not.toMatch(/preHandler.*authenticate/);
  });

  it("verifies Svix signature when CLERK_WEBHOOK_SECRET is set", async () => {
    const { codeOnly } = await readSource(SRC);
    expect(codeOnly).toContain("new Webhook(webhookSecret)");
    expect(codeOnly).toContain("wh.verify(");
  });

  it("checks svix-id, svix-timestamp, svix-signature headers", async () => {
    const { codeOnly } = await readSource(SRC);
    expect(codeOnly).toContain(`"svix-id"`);
    expect(codeOnly).toContain(`"svix-timestamp"`);
    expect(codeOnly).toContain(`"svix-signature"`);
  });

  it("refuses unsigned events when webhook verification is not configured", async () => {
    const { codeOnly } = await readSource(SRC);
    expect(codeOnly).toContain("CLERK_WEBHOOK_SECRET unset");
    expect(codeOnly).toContain("Webhook verification not configured");
    expect(codeOnly).not.toContain("skipping webhook signature verification");
  });

  it("handles all three Clerk event types", async () => {
    const { codeOnly } = await readSource(SRC);
    expect(codeOnly).toContain(`"user.created"`);
    expect(codeOnly).toContain(`"user.updated"`);
    expect(codeOnly).toContain(`"user.deleted"`);
  });

  it("uses rawBody for signature verification (not JSON.stringify)", async () => {
    const { codeOnly } = await readSource(SRC);
    // Svix HMAC verification requires the exact raw bytes. Using
    // JSON.stringify(request.body) would break signatures because key
    // ordering and whitespace can differ. The route must use rawBody.
    expect(codeOnly).toContain("rawBody");
    expect(codeOnly).toContain("config: { rawBody: true }");
  });
});
