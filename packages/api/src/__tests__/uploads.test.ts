import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

// ---------------------------------------------------------------------------
// Upload route tests - mock DB; local R2 env may allow presign generation
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
// Authorized uploads may return 503 when R2 is not configured, or 500 when a
// local .env provides R2 config and the mock DB insert is reached. These route
// tests assert validation/authorization gates; helper tests pin key policy.

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

function signToken(payload: { id: string; email: string; role: string; platformRole?: "none" | "operator" | "admin"; venueId: string | null }): string {
  return JSON.stringify(payload);
}

const adminToken = (): string => signToken({ id: "u1", email: "admin@test.com", role: "admin", platformRole: "admin", venueId: "v1" });
const staffToken = (venueId: string | null = CTX_ID): string =>
  signToken({ id: "u2", email: "staff@test.com", role: "staff", venueId });
const floorToken = (venueId: string): string =>
  signToken({ id: "u4", email: "floor@venue.test", role: "hallkeeper", venueId });
const clientToken = (): string =>
  signToken({ id: "u3", email: "client@test.com", role: "client", venueId: null });

const CTX_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_CTX_ID = "00000000-0000-4000-8000-000000000002";

const basePayload = {
  filename: "photo.jpg",
  contentType: "image/jpeg",
  contentLengthBytes: 1024,
  context: "venue",
  contextId: CTX_ID,
} as const;

// ---------------------------------------------------------------------------
// POST /uploads/presigned
// ---------------------------------------------------------------------------

/** One request for an address to upload to. A field that is undefined is not sent. */
const presign = (token: string, change: Record<string, unknown> = {}) => server.inject({
  method: "POST",
  url: "/uploads/presigned",
  headers: { authorization: `Bearer ${token}` },
  payload: { ...basePayload, ...change },
});

describe("POST /uploads/presigned", () => {
  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/uploads/presigned",
      payload: basePayload,
    });
    expect(res.statusCode).toBe(401);
  });

  it.each([
    ["returns 400 for missing filename", { filename: undefined }],
    ["returns 400 for missing content length", { contentLengthBytes: undefined }],
    ["returns 400 for invalid content type", { filename: "virus.exe", contentType: "application/octet-stream" }],
    ["returns 400 for mismatched extension and content type", { filename: "photo.png", contentType: "image/jpeg" }],
    ["returns 400 for oversized images", { contentLengthBytes: 10 * 1024 * 1024 + 1 }],
    ["returns 400 for invalid context", { context: "unknown" }],
    ["returns 400 for invalid contextId (not UUID)", { contextId: "bad" }],
    ["returns 400 when a private venue context requests public visibility", { visibility: "public" }],
    ["returns 400 when public_marketing is not explicitly public", { context: "public_marketing", visibility: "private" }],
  ])("%s", async (_case, change) => {
    expect((await presign(adminToken(), change)).statusCode).toBe(400);
  });

  it("returns 403 when staff upload to a venue they do not manage", async () => {
    expect((await presign(staffToken(OTHER_CTX_ID))).statusCode).toBe(403);
  });

  it("takes a photograph for a night's close from the venue's own floor, and nothing else", async () => {
    const send = async (token: string, over: Record<string, unknown> = {}): Promise<number> => (await presign(token, { context: "night_close", ...over })).statusCode;
    expect([400, 401, 403]).not.toContain(await send(floorToken(CTX_ID)));
    expect(await send(floorToken(OTHER_CTX_ID))).toBe(403);
    expect(await send(clientToken())).toBe(403);
    expect(await send(floorToken(CTX_ID), { filename: "list.pdf", contentType: "application/pdf" })).toBe(400);
    expect(await send(floorToken(CTX_ID), { visibility: "public" })).toBe(400);
  });

  it("returns 403 when a client tries to upload a global asset", async () => {
    expect((await presign(clientToken(), { filename: "photo.webp", contentType: "image/webp", context: "asset" })).statusCode).toBe(403);
  });

  it.each([
    ["accepts authorized venue image/jpeg past validation and authorization gates", staffToken(), {}],
    ["accepts admin-only asset image/webp past validation and authorization gates", adminToken(), { filename: "photo.webp", contentType: "image/webp", context: "asset" }],
    ["accepts application/pdf under the larger document size limit", staffToken(), { filename: "doc.pdf", contentType: "application/pdf", contentLengthBytes: 24 * 1024 * 1024 }],
  ])("%s", async (_case, token, change) => {
    expect([400, 401, 403]).not.toContain((await presign(token, change)).statusCode);
  });
});

// ---------------------------------------------------------------------------
// GET /uploads/:context/:contextId
// ---------------------------------------------------------------------------

describe("GET /uploads/:context/:contextId", () => {
  it("lists a night's photographs to nobody: they are read with their night", async () => {
    for (const token of [floorToken(CTX_ID), staffToken(), adminToken()]) {
      const res = await server.inject({
        method: "GET",
        url: `/uploads/night_close/${CTX_ID}`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it("returns 401 without auth", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/uploads/venue/${CTX_ID}`,
    });
    expect(res.statusCode).toBe(401);
  });

  it("returns 400 for invalid context", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/uploads/bad-context/${CTX_ID}`,
      headers: { authorization: `Bearer ${adminToken()}` },
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 400 for invalid contextId", async () => {
    const res = await server.inject({
      method: "GET",
      url: "/uploads/venue/not-uuid",
      headers: { authorization: `Bearer ${adminToken()}` },
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 403 for unauthorized venue listing", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/uploads/venue/${CTX_ID}`,
      headers: { authorization: `Bearer ${staffToken(OTHER_CTX_ID)}` },
    });
    expect(res.statusCode).toBe(403);
  });

  it("passes access validation for valid venue params (fails later at DB)", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/uploads/venue/${CTX_ID}`,
      headers: { authorization: `Bearer ${staffToken()}` },
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
    expect(res.statusCode).not.toBe(403);
  });
});
