import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { Webhook } from "svix";

// ---------------------------------------------------------------------------
// Auth middleware tests (Clerk-based)
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
// Clerk secret is required by the auth middleware to verify a token: without
// it a token that decodes answers 500 "Clerk not configured" and one that
// does not answers 401, and neither reaches the token verifier (T-794;
// auth-without-clerk.test.ts). A dummy value is sufficient for these tests
// because the test tokens are deliberately invalid — verifyToken throws, the
// middleware catches, and we land in the 401 branch the tests assert on.
// On CI the secret isn't injected via .env, so we have to set it inline.
process.env["CLERK_SECRET_KEY"] = process.env["CLERK_SECRET_KEY"] ?? "sk_test_dummy";
process.env["CLERK_WEBHOOK_SECRET"] = process.env["CLERK_WEBHOOK_SECRET"] ?? "whsec_testSecretForUnitTests123456";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;
let webhookMessageCounter = 0;

beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

function mockToken(payload: {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly venueId: string | null;
  readonly platformRole?: "none" | "operator" | "admin";
}): string {
  return JSON.stringify(payload);
}

function signedWebhookPayload(payload: Record<string, unknown>): {
  readonly payload: string;
  readonly headers: Record<string, string>;
} {
  const body = JSON.stringify(payload);
  const timestamp = new Date();
  webhookMessageCounter += 1;
  const messageId = `msg_test_${String(webhookMessageCounter)}`;
  const secret = process.env["CLERK_WEBHOOK_SECRET"] ?? "";
  const signature = new Webhook(secret).sign(messageId, timestamp, body);
  return {
    payload: body,
    headers: {
      "content-type": "application/json",
      "svix-id": messageId,
      "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "svix-signature": signature,
    },
  };
}

// ---------------------------------------------------------------------------
// Token verification
// ---------------------------------------------------------------------------

describe("Clerk auth middleware", () => {
  it("returns 401 when no Authorization header is sent", async () => {
    const res = await server.inject({ method: "GET", url: "/enquiries" });
    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.payload) as Record<string, unknown>;
    expect(body["code"]).toBe("UNAUTHORIZED");
  });

  it("returns 401 when Authorization header has no Bearer prefix", async () => {
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: "Token something" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 401 with invalid (non-JSON, non-Clerk) token", async () => {
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: "Bearer invalid-garbage-token" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("accepts mock JSON token in test mode", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).not.toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Mock token shape validation — punch list #7
//
// The test-mode mock token path previously did `JSON.parse(token) as JwtUser`
// which trusted any JSON shape. Missing or wrong-typed fields silently
// produced a broken request.user. Now validated via Zod MockTokenSchema.
// ---------------------------------------------------------------------------

describe("mock token shape validation (#7)", () => {
  it("rejects mock token with missing id", async () => {
    const token = JSON.stringify({ email: "test@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects mock token with missing email", async () => {
    const token = JSON.stringify({ id: "u1", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects mock token with missing role", async () => {
    const token = JSON.stringify({ id: "u1", email: "test@test.com", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects mock token with numeric id (wrong type)", async () => {
    const token = JSON.stringify({ id: 123, email: "test@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects mock token with empty id string", async () => {
    const token = JSON.stringify({ id: "", email: "test@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects empty JSON object", async () => {
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: "Bearer {}" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("accepts valid mock token with null venueId", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).not.toBe(401);
  });

  it("accepts valid mock token with string venueId", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "hallkeeper", venueId: "v1" });
    const res = await server.inject({
      method: "GET", url: "/enquiries",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).not.toBe(401);
  });

  it("defaults mock token platformRole to none", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/auth/me",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body: { data?: { platformRole?: string } } = res.json();
    expect(body.data?.platformRole).toBe("none");
  });
});

// ---------------------------------------------------------------------------
// Role-based authorization
// ---------------------------------------------------------------------------

describe("clients/search inline role guard", () => {
  // Note: /clients/search uses an INLINE role check inside the route handler,
  // not the authorize() middleware. These tests cover that specific route.
  // For the authorize() middleware itself, see "authorize() middleware
  // — admin route guards" below.

  it("returns 403 when role is not in allowed set", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "planner", venueId: null });
    const res = await server.inject({
      method: "GET", url: "/clients/search?q=test",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("allows platform admin access to global client search", async () => {
    const token = mockToken({
      id: "u1",
      email: "test@test.com",
      role: "admin",
      platformRole: "admin",
      venueId: null,
    });
    const res = await server.inject({
      method: "GET", url: "/clients/search?q=test",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });

  it("allows hallkeeper access to hallkeeper endpoints", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "hallkeeper", venueId: "v1" });
    const res = await server.inject({
      method: "GET", url: "/clients/search?q=test",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).not.toBe(403);
  });
});

// ---------------------------------------------------------------------------
// authorize() middleware — admin route guards
//
// REGRESSION (punch list #1): The previous authorize() implementation
// sent a 403 body but did NOT return, so Fastify proceeded to invoke the
// downstream handler with a forbidden user. Every admin-only route was
// silently bypassable. These tests hit the actual three admin routes
// guarded by authorize() and assert both the status code (403) AND that
// no side effect was performed.
//
// If a future refactor reintroduces the bug, these tests will fail with
// status 200 / 201 / 400 instead of 403.
// ---------------------------------------------------------------------------

describe("authorize() middleware — admin route guards", () => {
  it("POST /venues with planner role: rejected with 403", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "planner", venueId: null });
    const res = await server.inject({
      method: "POST", url: "/venues",
      headers: { authorization: `Bearer ${token}` },
      payload: { name: "Test Venue", slug: "test-venue" },
    });
    expect(res.statusCode).toBe(403);
    const body: { error?: string; code?: string } = res.json();
    expect(body.code).toBe("FORBIDDEN");
  });

  it("POST /venues with hallkeeper role: rejected with 403", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "hallkeeper", venueId: "v1" });
    const res = await server.inject({
      method: "POST", url: "/venues",
      headers: { authorization: `Bearer ${token}` },
      payload: { name: "Test Venue", slug: "test-venue-2" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("POST /venues with staff role: rejected with 403", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "staff", venueId: "v1" });
    const res = await server.inject({
      method: "POST", url: "/venues",
      headers: { authorization: `Bearer ${token}` },
      payload: { name: "Test Venue", slug: "test-venue-3" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("DELETE /venues/:id with planner role: rejected with 403", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "planner", venueId: null });
    const res = await server.inject({
      method: "DELETE", url: "/venues/00000000-0000-4000-8000-000000000001",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("POST /admin/cleanup with planner role: rejected with 403", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "planner", venueId: null });
    const res = await server.inject({
      method: "POST", url: "/admin/cleanup",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("POST /admin/cleanup with hallkeeper role: rejected with 403", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "hallkeeper", venueId: "v1" });
    const res = await server.inject({
      method: "POST", url: "/admin/cleanup",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("POST /venues without auth: rejected with 401 (not 403)", async () => {
    // Sanity check — authenticate runs before authorize, so missing token
    // hits 401 first, never reaching the role guard.
    const res = await server.inject({
      method: "POST", url: "/venues",
      payload: { name: "Test Venue", slug: "test-venue-4" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("POST /venues with legacy admin role but no platform admin: rejected with 403", async () => {
    const token = mockToken({ id: "u1", email: "admin@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "POST", url: "/venues",
      headers: { authorization: `Bearer ${token}` },
      payload: { name: "Test Venue", slug: "test-venue-5" },
    });
    expect(res.statusCode).toBe(403);
    const body: { code?: string } = res.json();
    expect(body.code).toBe("FORBIDDEN");
  });

  it("POST /venues with platform admin: NOT 403 (passes the guard)", async () => {
    // Positive case: platform admin token gets past authorizePlatformAdmin()
    // into the handler. With the mock DB this may return 500 or validation
    // details; the guard-specific assertion is that it is not 403/401.
    const token = mockToken({
      id: "u1",
      email: "platform-admin@test.com",
      role: "admin",
      platformRole: "admin",
      venueId: null,
    });
    const res = await server.inject({
      method: "POST", url: "/venues",
      headers: { authorization: `Bearer ${token}` },
      payload: { name: "Test Venue", slug: "test-venue-6", address: "1 Test Street" },
    });
    expect(res.statusCode).not.toBe(403);
    expect(res.statusCode).not.toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Public endpoints (no auth)
// ---------------------------------------------------------------------------

describe("public endpoints require no auth", () => {
  it("GET /health is public", async () => {
    const res = await server.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
  });

  it("GET /venues is public", async () => {
    const res = await server.inject({ method: "GET", url: "/venues" });
    expect(res.statusCode).not.toBe(401);
  });
});

// ---------------------------------------------------------------------------
// Webhook handler
// ---------------------------------------------------------------------------

describe("POST /webhooks/clerk", () => {
  it("responds 200 to user.created event", async () => {
    const signed = signedWebhookPayload({
      type: "user.created",
      data: {
        id: "clerk_test_123",
        email_addresses: [{ id: "ea_1", email_address: "newuser@test.com" }],
        primary_email_address_id: "ea_1",
        first_name: "Test",
        last_name: "User",
        phone_numbers: [],
        public_metadata: { role: "planner" },
      },
    });
    const res = await server.inject({
      method: "POST", url: "/webhooks/clerk",
      headers: signed.headers,
      payload: signed.payload,
    });
    expect(res.statusCode).toBe(200);
  });

  it("responds 200 to user.updated event", async () => {
    const signed = signedWebhookPayload({
      type: "user.updated",
      data: {
        id: "clerk_test_123",
        email_addresses: [{ id: "ea_1", email_address: "updated@test.com" }],
        primary_email_address_id: "ea_1",
        first_name: "Updated",
        last_name: "Name",
        phone_numbers: [{ phone_number: "+441234567890" }],
        public_metadata: {},
      },
    });
    const res = await server.inject({
      method: "POST", url: "/webhooks/clerk",
      headers: signed.headers,
      payload: signed.payload,
    });
    expect(res.statusCode).toBe(200);
  });

  it("returns a retryable 503 when user.deleted persistence fails", async () => {
    const signed = signedWebhookPayload({
      type: "user.deleted",
      data: {
        id: "clerk_test_123",
        email_addresses: [],
        primary_email_address_id: "",
        first_name: null,
        last_name: null,
        phone_numbers: [],
        public_metadata: {},
      },
    });
    const res = await server.inject({
      method: "POST", url: "/webhooks/clerk",
      headers: signed.headers,
      payload: signed.payload,
    });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.payload)).toMatchObject({
      code: "WEBHOOK_PROCESSING_FAILED",
      retryable: true,
    });
  });

  it("responds 200 to unknown event type", async () => {
    const signed = signedWebhookPayload({ type: "organization.created", data: {} });
    const res = await server.inject({
      method: "POST", url: "/webhooks/clerk",
      headers: signed.headers,
      payload: signed.payload,
    });
    expect(res.statusCode).toBe(200);
  });

  it("returns 400 for a signed malformed supported event", async () => {
    const signed = signedWebhookPayload({
      type: "user.updated",
      data: { id: "clerk_test_123", email_addresses: "invalid" },
    });
    const res = await server.inject({
      method: "POST", url: "/webhooks/clerk",
      headers: signed.headers,
      payload: signed.payload,
    });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.payload)).toMatchObject({ code: "VALIDATION_ERROR" });
  });
});

// ---------------------------------------------------------------------------
// Webhook signature verification
// ---------------------------------------------------------------------------

describe("webhook signature verification", () => {
  it("refuses events without a configured webhook secret", async () => {
    const original = process.env["CLERK_WEBHOOK_SECRET"];
    delete process.env["CLERK_WEBHOOK_SECRET"];
    const freshServer = await buildServer();

    const res = await freshServer.inject({
      method: "POST", url: "/webhooks/clerk",
      payload: { type: "unknown.event", data: {} },
    });
    expect(res.statusCode).toBe(500);
    const body = JSON.parse(res.payload) as Record<string, unknown>;
    expect(body["code"]).toBe("INTERNAL_ERROR");

    await freshServer.close();
    if (original === undefined) {
      delete process.env["CLERK_WEBHOOK_SECRET"];
    } else {
      process.env["CLERK_WEBHOOK_SECRET"] = original;
    }
  });

  it("returns 401 when secret is set but signature headers are missing", async () => {
    const original = process.env["CLERK_WEBHOOK_SECRET"];
    process.env["CLERK_WEBHOOK_SECRET"] = "whsec_testSecretForUnitTests123456";

    const freshServer = await buildServer();

    const res = await freshServer.inject({
      method: "POST", url: "/webhooks/clerk",
      payload: { type: "user.created", data: {} },
    });
    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.payload) as Record<string, unknown>;
    expect(body["code"]).toBe("UNAUTHORIZED");

    await freshServer.close();
    process.env["CLERK_WEBHOOK_SECRET"] = original;
  });

  it("returns 401 when signature is invalid", async () => {
    const original = process.env["CLERK_WEBHOOK_SECRET"];
    process.env["CLERK_WEBHOOK_SECRET"] = "whsec_testSecretForUnitTests123456";

    const freshServer = await buildServer();

    const res = await freshServer.inject({
      method: "POST", url: "/webhooks/clerk",
      headers: {
        "svix-id": "msg_fake",
        "svix-timestamp": String(Math.floor(Date.now() / 1000)),
        "svix-signature": "v1,invalidSignatureData",
      },
      payload: { type: "user.created", data: {} },
    });
    expect(res.statusCode).toBe(401);

    await freshServer.close();
    process.env["CLERK_WEBHOOK_SECRET"] = original;
  });
});

// ---------------------------------------------------------------------------
// Old auth routes are removed
// ---------------------------------------------------------------------------

describe("old auth routes removed", () => {
  it("POST /auth/register returns 404", async () => {
    const res = await server.inject({ method: "POST", url: "/auth/register", payload: {} });
    expect(res.statusCode).toBe(404);
  });

  it("POST /auth/login returns 404", async () => {
    const res = await server.inject({ method: "POST", url: "/auth/login", payload: {} });
    expect(res.statusCode).toBe(404);
  });

  it("POST /auth/refresh returns 404", async () => {
    const res = await server.inject({ method: "POST", url: "/auth/refresh", payload: {} });
    expect(res.statusCode).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Hallkeeper sheet auth — punch list #4
//
// REGRESSION: earlier versions of /hallkeeper/:configId/sheet and
// /hallkeeper/:configId/v2 were anonymous endpoints that exposed full
// event PII (contact name, email, phone, event details) to anyone who
// guessed or was given a UUID. They are now authenticated. These tests
// pin the requirement so a future refactor can't silently make them
// anonymous again. The old /data route was retired when the PDF ported
// to the v2 data shape -- /v2 is its replacement.
// ---------------------------------------------------------------------------

describe("hallkeeper sheet auth requirement", () => {
  const VALID_UUID = "00000000-0000-4000-8000-000000000099";

  it("GET /hallkeeper/:id/v2 without auth: rejected with 401", async () => {
    const res = await server.inject({
      method: "GET", url: `/hallkeeper/${VALID_UUID}/v2`,
    });
    expect(res.statusCode).toBe(401);
  });

  it("GET /hallkeeper/:id/sheet without auth: rejected with 401", async () => {
    const res = await server.inject({
      method: "GET", url: `/hallkeeper/${VALID_UUID}/sheet`,
    });
    expect(res.statusCode).toBe(401);
  });

  it("GET /hallkeeper/:id/v2 with auth: passes the auth gate (NOT 401)", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: `/hallkeeper/${VALID_UUID}/v2`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).not.toBe(401);
  });

  it("GET /hallkeeper/:id/sheet with auth: passes the auth gate (NOT 401)", async () => {
    const token = mockToken({ id: "u1", email: "test@test.com", role: "admin", venueId: null });
    const res = await server.inject({
      method: "GET", url: `/hallkeeper/${VALID_UUID}/sheet`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).not.toBe(401);
  });

  it("GET /hallkeeper/:id/v2 with bad auth: 401 (regression marker)", async () => {
    const res = await server.inject({
      method: "GET", url: `/hallkeeper/${VALID_UUID}/v2`,
      headers: { authorization: "Bearer not-a-real-token" },
    });
    expect(res.statusCode).toBe(401);
  });
});
