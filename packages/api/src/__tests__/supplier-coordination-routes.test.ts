import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

const VENUE_ID = "00000000-0000-4000-8000-00000000000a";
const HANDOFF_PACK_ID = "00000000-0000-4000-8000-000000000601";
const SUPPLIER_PACK_ID = "00000000-0000-4000-8000-000000000602";
const INSTRUCTION_ID = "00000000-0000-4000-8000-000000000603";
const EVENT_ID = "00000000-0000-4000-8000-000000000604";
const SHARE_TOKEN = "abcdefghijklmnopqrstuvwxyzABCDEF1234567890_-";

function signToken(payload: { id: string; email: string; role: string; venueId: string | null }): string {
  return JSON.stringify(payload);
}

const staffToken = (): string => signToken({
  id: "00000000-0000-4000-8000-000000000098",
  email: "staff@test.com",
  role: "staff",
  venueId: VENUE_ID,
});

beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

describe("supplier coordination routes", () => {
  it("requires auth for internal supplier pack management", async () => {
    for (const [method, url] of [
      ["POST", "/supplier-coordination/packs"],
      ["POST", `/supplier-coordination/packs/${SUPPLIER_PACK_ID}/share-token`],
      ["POST", `/supplier-coordination/packs/${SUPPLIER_PACK_ID}/revoke`],
      ["GET", `/supplier-coordination/events/${EVENT_ID}/passes`],
    ] as const) {
      const res = await server.inject({ method, url, payload: method !== "GET" ? {} : undefined });
      expect(res.statusCode).toBe(401);
    }
  });

  // No screen asks for one pack by its id: the event's passes (above) answer
  // for all of them, and are the one way to read a pass.
  it("answers no read of a pack by its id", async () => {
    expect(server.hasRoute({ method: "GET", url: "/supplier-coordination/packs/:id" })).toBe(false);
    expect(server.hasRoute({ method: "GET", url: "/supplier-coordination/events/:eventId/passes" })).toBe(true);
    const res = await server.inject({ method: "GET", url: `/supplier-coordination/packs/${SUPPLIER_PACK_ID}` });
    expect(res.statusCode).toBe(404);
  });

  it("validates supplier pack creation before database work", async () => {
    const malformed = await server.inject({
      method: "POST",
      url: "/supplier-coordination/packs",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {
        handoffPackId: HANDOFF_PACK_ID,
        supplierInstructionIds: [INSTRUCTION_ID, INSTRUCTION_ID],
      },
    });
    expect(malformed.statusCode).toBe(400);

    const unsafe = await server.inject({
      method: "POST",
      url: "/supplier-coordination/packs",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {
        handoffPackId: HANDOFF_PACK_ID,
        supplierInstructionIds: [INSTRUCTION_ID],
        title: "Production ready supplier pack",
      },
    });
    expect(unsafe.statusCode).toBe(400);

    // One character more than the record's title column holds.
    const tooLong = await server.inject({
      method: "POST",
      url: "/supplier-coordination/packs",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {
        handoffPackId: HANDOFF_PACK_ID,
        supplierInstructionIds: [INSTRUCTION_ID],
        title: "a".repeat(201),
      },
    });
    expect(tooLong.statusCode, tooLong.body).toBe(400);
    expect(tooLong.json()).toMatchObject({ code: "VALIDATION_ERROR", details: [{ path: ["title"] }] });
  });

  it("validates share-token body before database work", async () => {
    const invalid = await server.inject({
      method: "POST",
      url: `/supplier-coordination/packs/${SUPPLIER_PACK_ID}/share-token`,
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { expiresAt: "not-a-date" },
    });
    expect(invalid.statusCode).toBe(400);

    // The pass a fresh one replaces is named by its id, and nothing else.
    const badReplacement = await server.inject({
      method: "POST",
      url: `/supplier-coordination/packs/${SUPPLIER_PACK_ID}/share-token`,
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: { supersedesPackId: "not-a-pass" },
    });
    expect(badReplacement.statusCode).toBe(400);
  });

  it("validates pass ids and event ids before database work", async () => {
    const badPass = await server.inject({
      method: "POST",
      url: "/supplier-coordination/packs/not-a-pass/revoke",
      headers: { authorization: `Bearer ${staffToken()}` },
      payload: {},
    });
    expect(badPass.statusCode).toBe(400);

    const badEvent = await server.inject({
      method: "GET",
      url: "/supplier-coordination/events/not-an-event/passes",
      headers: { authorization: `Bearer ${staffToken()}` },
    });
    expect(badEvent.statusCode).toBe(400);
  });

  it("validates supplier share routes without auth", async () => {
    const malformed = await server.inject({ method: "GET", url: "/supplier-share/bad" });
    expect(malformed.statusCode).toBe(400);

    const wellFormed = await server.inject({ method: "GET", url: `/supplier-share/${SHARE_TOKEN}` });
    expect(wellFormed.statusCode).not.toBe(400);
    expect(wellFormed.statusCode).not.toBe(401);
  });

  it("validates supplier acknowledgements without claim-guarding the supplier's own words", async () => {
    // A supplier's question is the supplier speaking to the venue, not a claim
    // the venue makes: it passes validation and reaches the database step
    // (which this mock-database server cannot complete).
    const safetyQuestion = await server.inject({
      method: "POST",
      url: `/supplier-share/${SHARE_TOKEN}/acknowledge`,
      payload: {
        status: "needs_clarification",
        acknowledgedByName: "Sam Supplier",
        note: "Is the rigging point certified safe for 300kg?",
      },
    });
    expect(safetyQuestion.statusCode).not.toBe(400);

    for (const note of ["", "a".repeat(4001)]) {
      const badNote = await server.inject({
        method: "POST",
        url: `/supplier-share/${SHARE_TOKEN}/acknowledge`,
        payload: { acknowledgedByName: "Sam Supplier", note },
      });
      expect(badNote.statusCode).toBe(400);
    }

    const missingIdentity = await server.inject({
      method: "POST",
      url: `/supplier-share/${SHARE_TOKEN}/acknowledge`,
      payload: { note: "Received with one timing question." },
    });
    expect(missingIdentity.statusCode).toBe(400);
  });
});

describe("supplier coordination route source guards", () => {
  it("hashes supplier share tokens before persistence", async () => {
    const source = await readFile(resolve("src/services/supplier-pass-links.ts"), "utf-8");
    expect(source).toContain("tokenHash: hashShareToken(token)");
    expect(source).toContain("randomBytes(32)");
    for (const file of ["src/routes/supplier-coordination.ts", "src/services/supplier-pass-links.ts", "src/services/supplier-pass-emails.ts"]) {
      expect(await readFile(resolve(file), "utf-8"), file).not.toContain("token: supplierCoordinationShareTokens");
    }
  });

  it("registers internal and supplier-facing route prefixes", async () => {
    const source = await readFile(resolve("src/index.ts"), "utf-8");
    expect(source).toContain("supplierCoordinationRoutes");
    expect(source).toContain("supplierShareRoutes");
    expect(source).toContain("prefix: \"/supplier-coordination\"");
    expect(source).toContain("prefix: \"/supplier-share\"");
  });

  it("keeps supplier route wording inside safe boundaries", async () => {
    const routeSource = await readFile(resolve("src/routes/supplier-coordination.ts"), "utf-8");
    expect(routeSource).not.toMatch(/\bfire approved\b/iu);
    expect(routeSource).not.toMatch(/\bcertified safe\b/iu);
    expect(routeSource).not.toMatch(/\blegally compliant\b/iu);
    expect(routeSource).not.toMatch(/\bsurvey-grade\b/iu);
    expect(routeSource).not.toMatch(/\bapproved for occupancy\b/iu);
    expect(routeSource).not.toMatch(/\bguaranteed accessible\b/iu);
    expect(routeSource).not.toMatch(/\bBlack Label\b/u);
    expect(routeSource).not.toMatch(/\bphotoreal digital twin\b/iu);
  });
});
