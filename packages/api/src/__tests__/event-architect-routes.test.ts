import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// Imported once with the file, not inside a test: a cold transform of the
// service under load takes longer than one test's timeout.
import { assertCandidatesOnFloor, EventArchitectPlacementOutOfBoundsError } from "../services/event-architect.js";

describe("proof-carrying Event Architect integration", () => {
  it("keeps frozen facts server-owned and every route authenticated", async () => {
    const source = await readFile(resolve("src/routes/event-architect.ts"), "utf8");
    expect(source).toContain('server.post("/runs", { preHandler: [authenticate] }');
    expect(source).toContain('server.get("/runs/:runId", { preHandler: [authenticate] }');
    expect(source).toContain('server.post("/candidates/:candidateId/select", { preHandler: [authenticate] }');
    expect(source).toContain('server.get("/candidates/:candidateId/ops-review", { preHandler: [authenticate] }');
    expect(source).toContain('server.post("/candidates/:candidateId/ops-review", { preHandler: [authenticate] }');
    expect(source).toContain("CreateEventArchitectRunInputSchema.safeParse(request.body)");
    expect(source).toContain("CreateEventArchitectOpsReviewInputSchema.safeParse(request.body)");
    expect(source).not.toContain("EventArchitectRequestSchema.safeParse(request.body)");
    expect(source).toContain('code: "NOT_FOUND"');
  });

  it("records review authority separately and keeps Ops admission fail closed", async () => {
    const [architectService, opsService, sql] = await Promise.all([
      readFile(resolve("src/services/event-architect.ts"), "utf8"),
      readFile(resolve("src/services/ops-compiler.ts"), "utf8"),
      readFile(resolve("drizzle/0048_event_architect_ops_reviews.sql"), "utf8"),
    ]);
    expect(architectService).toContain("tx.insert(eventArchitectOpsReviews)");
    expect(architectService).toContain("artifactDigest");
    expect(architectService).toContain("validityMs");
    expect(opsService).toContain('review?.status === "approved"');
    expect(opsService).toContain("review.blockingForOpsCompilation");
    expect(sql).toContain("append-only");
  });

  it("materialises candidates, snapshots, validation, and revisions atomically", async () => {
    const source = await readFile(resolve("src/services/event-architect.ts"), "utf8");
    expect(source).toContain("return db.transaction(async (tx) =>");
    expect(source).toContain("tx.insert(configurations)");
    expect(source).toContain("tx.insert(placedObjects)");
    expect(source).toContain("tx.insert(configurationLayoutRevisions)");
    expect(source).toContain("tx.insert(canonicalLayoutSnapshots)");
    expect(source).toContain("tx.insert(layoutValidationRuns)");
    expect(source).toContain("tx.insert(eventArchitectCandidates)");
    expect(source).toContain("pricingCatalogue: null");
    expect(source).toContain("assertCatalogueReady");
    expect(source).not.toContain("compliance");
    expect(source).not.toContain("certif");
  });

  it("persists digest and selection invariants at the database boundary", async () => {
    const sql = await readFile(resolve("drizzle/0047_event_architect_proof.sql"), "utf8");
    expect(sql).toContain('CREATE TABLE "canonical_layout_snapshots"');
    expect(sql).toContain('CREATE TABLE "layout_validation_runs"');
    expect(sql).toContain('CREATE TABLE "event_architect_runs"');
    expect(sql).toContain('CREATE TABLE "event_architect_candidates"');
    expect(sql).toContain('"event_architect_runs_actor_idempotency_unique"');
    expect(sql).toContain('"event_architect_runs_selection_complete"');
    expect(sql).toContain('"event_architect_candidates_rank_range"');
    expect(sql).toContain("^[a-f0-9]{64}$");
  });
});

describe("Event Architect's floor guard (T-773)", () => {
  const room = [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }];
  const candidate = (candidateId: string, ...positions: readonly [number, number][]) => ({
    candidateId,
    snapshot: { objects: positions.map(([x, z]) => ({ position: { x, z } })) },
  });
  const where = { runId: "run-1", spaceId: "space-1", spaceSlug: "synthetic-hall" };

  it("passes candidates whose every centre is on the floor, a millimetre beyond the wall included", () => {
    expect(() => {
      assertCandidatesOnFloor(room, [candidate("a", [1, 1], [20.5, 10]), candidate("b", [21.001, 5], [0, 0])], where);
    }).not.toThrow();
  });

  it("refuses the run at the first candidate with a centre off the floor, naming the run, the room, the candidate and its pieces", () => {
    let refused: unknown = null;
    try {
      assertCandidatesOnFloor(room, [candidate("a", [1, 1]), candidate("b", [2, 2], [30, 5], [10, -1]), candidate("c", [40, 40])], where);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(EventArchitectPlacementOutOfBoundsError);
    expect(refused).toMatchObject({
      runId: "run-1",
      spaceId: "space-1",
      spaceSlug: "synthetic-hall",
      candidateId: "b",
      invalid: [{ index: 1, positionX: 30, positionZ: 5 }, { index: 2, positionX: 10, positionZ: -1 }],
    });
  });

  it("judges the candidates before the transaction that writes them", async () => {
    const source = await readFile(resolve("src/services/event-architect.ts"), "utf8");
    const create = source.slice(source.indexOf("export async function createEventArchitectRun"));
    const engine = create.indexOf("const run = runEventArchitect(request);");
    const guard = create.indexOf("assertCandidatesOnFloor(request.room.floorPlanOutline, run.candidates, {");
    const transaction = create.indexOf("return db.transaction(async (tx) =>");
    expect(engine).toBeGreaterThan(0);
    expect(guard).toBeGreaterThan(engine);
    expect(transaction).toBeGreaterThan(guard);
  });
});
