import { readFileSync, readdirSync } from "node:fs";
import { Agent, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import type { Database } from "../db/client.js";
import type { Env } from "../env.js";

// ---------------------------------------------------------------------------
// The server drops a socket that says nothing for 30 seconds. The passes over
// every venue, a person's erasure and the drafts an AI writes may take longer before they say
// anything. On a real port, because the in-memory injector has no socket to
// drop: here the server's own limit is a fifth of a second, and each pass
// takes half a second.
// ---------------------------------------------------------------------------

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
process.env["CLERK_SECRET_KEY"] = "sk_test_not_a_real_clerk_secret_key";

const SOCKET_LIMIT_MS = 200;
const PASS_MS = 500;

async function slowly<T>(value: T): Promise<T> {
  await pause(PASS_MS);
  return value;
}

const NOTES = { dryRun: false, layouts: 0, sheets: 0, actionLog: 0, allergyFailures: [],
  pieceNotes: { layouts: 0, pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0, failed: 0, failedStates: [] } };

vi.mock("../services/cleanup.js", () => ({
  cleanupPreviewConfigurations: () => slowly(0),
  cleanupOrphanedFiles: () => Promise.resolve({ deleted: 0, kept: 0 }),
}));
vi.mock("../services/enquiry-versions.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/enquiry-versions.js")>(),
  removeVersionsOfGoneEnquiries: () => slowly({ versions: 0, failed: 0, failedStates: [] }),
}));
vi.mock("../services/dietary-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/dietary-retention.js")>(),
  removeLapsedDietaryNotes: () => slowly(NOTES),
}));
vi.mock("../services/plan-guest-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/plan-guest-retention.js")>(),
  removeLapsedPlanGuests: () => slowly({ dryRun: false, plans: 0, guests: 0, failed: 0, failedStates: [] }),
}));
vi.mock("../services/dietary-memory.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/dietary-memory.js")>(),
  removeUnusedRememberedNotes: () => Promise.resolve({ dryRun: false, removed: 0 }),
}));
vi.mock("../services/people-retention.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/people-retention.js")>(),
  eraseLapsedPeople: () => slowly({ dryRun: false, off: false, people: 0, keptForBooking: 0, enquiries: 0, failed: 0,
    failedStates: [], deferred: { people: 0, enquiries: 0 }, outOfTime: false }),
}));
vi.mock("../services/supplier-arrival-retention.js", () => ({
  clearLapsedSupplierContacts: () => slowly({ dryRun: false, arrivals: 0 }),
}));
vi.mock("../services/sheet-snapshot.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/sheet-snapshot.js")>(),
  pruneArchivedConfigSnapshots: () => slowly({ deleted: 0, kept: 0 }),
}));
vi.mock("../services/hold-reminders.js", () => ({
  runHoldReminderPass: () => slowly({ scanned: 0, due: 0, sent: 0 }),
}));
vi.mock("../services/competitor-watch-data.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/competitor-watch-data.js")>(),
  runPageChecks: () => slowly({ checkedAt: "2026-12-24T09:00:00.000Z", results: [] }),
  loadCompetitorWatch: () => Promise.resolve(null),
}));

const { adminRoutes } = await import("../routes/admin.js");
const { aiAssistantRoutes } = await import("../routes/ai-assistant.js");
const { competitorWatchRoutes } = await import("../routes/competitor-watch.js");
const { peopleRoutes } = await import("../routes/people.js");
const { allowSilence, longPass } = await import("../middleware/long-request.js");

const platformAdmin = JSON.stringify({ id: "u1", email: "admin@example.test", role: "admin", platformRole: "admin", venueId: "v1" });

let server: FastifyInstance;
let agent: Agent;
beforeEach(() => {
  server = Fastify({ connectionTimeout: SOCKET_LIMIT_MS, keepAliveTimeout: 5_000 });
  // One socket, kept open between two calls.
  agent = new Agent({ keepAlive: true, maxSockets: 1 });
});
afterEach(async () => {
  agent.destroy();
  await server.close();
});

/** The answer's status, or the code of the error the caller met instead. */
async function call(path: string, body: Readonly<Record<string, unknown>> = {}): Promise<number | string> {
  if (!server.server.listening) await server.listen({ port: 0, host: "127.0.0.1" });
  const { port } = server.server.address() as AddressInfo;
  const text = JSON.stringify(body);
  return new Promise((resolve) => {
    const sent = httpRequest({ host: "127.0.0.1", port, path, method: "POST", agent, headers: {
      authorization: `Bearer ${platformAdmin}`, "content-type": "application/json", "content-length": Buffer.byteLength(text),
    } }, (answer) => {
      answer.resume();
      answer.on("end", () => { resolve(answer.statusCode ?? 0); });
    });
    sent.on("error", (error: Error & { code?: string }) => { resolve(error.code ?? error.message); });
    sent.end(text);
  });
}

describe("a request that works for longer than the server lets a socket stay silent", () => {
  it("is cut off without the lift, and answered with it", async () => {
    server.post("/plain", () => slowly({ ok: true }));
    server.post("/lifted", (request) => longPass(request, () => slowly({ ok: true })));
    expect(await call("/plain")).toBe("ECONNRESET");
    expect(await call("/lifted")).toBe(200);
  });

  it("has the limit lifted for itself alone: the next request on the same connection has the server's own again", async () => {
    server.post("/plain", () => slowly({ ok: true }));
    server.post("/quick", () => ({ ok: true }));
    server.post("/lifted", (request) => longPass(request, () => slowly({ ok: true })));
    let sockets = 0;
    server.server.on("connection", () => { sockets += 1; });
    expect(await call("/lifted")).toBe(200);
    expect(await call("/quick")).toBe(200);
    expect(sockets).toBe(1);
    expect(await call("/plain")).toBe("ECONNRESET");
  });

  it("is still cut off once its own, longer time has passed", async () => {
    server.post("/lifted-a-little", async (request) => {
      allowSilence(request, SOCKET_LIMIT_MS + 50);
      return slowly({ ok: true });
    });
    expect(await call("/lifted-a-little")).toBe("ECONNRESET");
  });
});

describe("the administrator's passes over every venue", () => {
  it.each([
    "/admin/cleanup",
    "/admin/retention/supplier-contacts",
    "/admin/retention/dietary-notes",
    "/admin/retention/plan-guests",
    "/admin/retention/people",
    "/admin/prune-snapshots",
    "/admin/competitor-watch/page-checks",
  ])("%s answers though it says nothing for longer than the socket's limit", async (path) => {
    await server.register(adminRoutes, { db: {} as Database, prefix: "/admin" });
    expect(await call(path)).toBe(200);
  });

  it("/admin/diary/hold-reminders answers too (its rehearsal)", async () => {
    await server.register(adminRoutes, { db: {} as Database, prefix: "/admin" });
    expect(await call("/admin/diary/hold-reminders", { dryRun: true })).toBe(200);
  });
});

describe("Check the pages now, on a venue's own Pricing desk", () => {
  it("answers though the pages take longer than the socket's limit", async () => {
    await server.register(competitorWatchRoutes, { db: {} as Database, prefix: "/venues/:venueId/competitor-watch" });
    expect(await call("/venues/81818181-8181-4181-8181-818181818181/competitor-watch/page-checks")).toBe(200);
  });
});

describe("a person's own erasure", () => {
  it("answers with its counts though it searches for longer than the socket's limit", async () => {
    const personId = "82828282-8282-4282-8282-828282828282";
    const db = Object.assign({} as Database, { transaction: () => slowly({ kind: "erased", personId, counts: {} }) });
    await server.register(peopleRoutes, { db, prefix: "/people" });
    expect(await call(`/people/${personId}/erase`)).toBe(200);
  });
});

describe("a draft the AI provider takes its time over", () => {
  it("reaches the person who asked for it", async () => {
    await server.register(aiAssistantRoutes, {
      env: {} as Env,
      db: {} as Database,
      adapter: {
        status: { configured: true, provider: "mock", model: "mock-draft", disabledReason: null },
        generateText: () => slowly("Guests arrive at the main door from six."),
      },
      prefix: "/ai",
    });
    expect(await call("/ai/drafts", { useCase: "beo_supplier_instruction_draft", context: { guestCount: 90 } })).toBe(200);
  });

  it("is given that time by every route that asks for one", () => {
    const folder = new URL("../routes/", import.meta.url);
    const asking = readdirSync(folder).filter((name) => name.endsWith(".ts"))
      .map((name) => ({ name, source: readFileSync(new URL(name, folder), "utf8") }))
      .filter(({ source }) => /await (?:generateAIDraft|readEventBrief)\(/u.test(source));
    expect(asking.map(({ name }) => name).sort())
      .toEqual(["ai-assistant.ts", "enquiry-summary-draft.ts", "event-architect.ts", "proposal-message-draft.ts"]);
    for (const { name, source } of asking) {
      expect(source.split(/await (?:generateAIDraft|readEventBrief)\(/u).length - 1, name)
        .toBe(source.split("allowSilence(request, AI_ANSWER_TIMEOUT_MS);").length - 1);
    }
  });
});
