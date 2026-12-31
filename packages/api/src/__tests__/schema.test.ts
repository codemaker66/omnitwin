import { describe, it, expect } from "vitest";
import {
  guestFlowScenarios,
  navmeshVersions,
  guestFlowReplays,
  agentTrajectories,
  densityHeatmaps,
  routeConflicts,
  queueZones,
  staffLanes,
} from "../db/schema.js";
import { getTableColumns } from "drizzle-orm";

describe("table count", () => {
  it("exports guest flow replay tables", () => {
    const scenarioCols = getTableColumns(guestFlowScenarios);
    expect(scenarioCols.eventId).toBeDefined();
    expect(scenarioCols.phaseId).toBeDefined();
    expect(scenarioCols.scenarioType).toBeDefined();
    expect(scenarioCols.seed).toBeDefined();
    expect(scenarioCols.inputPayload).toBeDefined();

    const navmeshCols = getTableColumns(navmeshVersions);
    expect(navmeshCols.navmeshHash).toBeDefined();
    expect(navmeshCols.algorithm).toBeDefined();
    expect(navmeshCols.payload).toBeDefined();
    expect(navmeshCols.limitations).toBeDefined();

    const replayCols = getTableColumns(guestFlowReplays);
    expect(replayCols.scenarioId).toBeDefined();
    expect(replayCols.navmeshVersionId).toBeDefined();
    expect(replayCols.eventId).toBeDefined();
    expect(replayCols.phaseId).toBeDefined();
    expect(replayCols.scenarioType).toBeDefined();
    expect(replayCols.seed).toBeDefined();
    expect(replayCols.inputHash).toBeDefined();
    expect(replayCols.artifactHash).toBeDefined();
    expect(replayCols.assumptions).toBeDefined();
    expect(replayCols.metrics).toBeDefined();
    expect(replayCols.disclosureLabel).toBeDefined();

    expect(getTableColumns(agentTrajectories).points).toBeDefined();
    expect(getTableColumns(densityHeatmaps).cells).toBeDefined();
    expect(getTableColumns(routeConflicts).conflictType).toBeDefined();
    expect(getTableColumns(queueZones).estimatedAgents).toBeDefined();
    expect(getTableColumns(staffLanes).line).toBeDefined();
  });

  it("pins the guest flow replay migration guardrails", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const migration = await fs.readFile(path.resolve("drizzle/0031_guest_flow_replay.sql"), "utf-8");
    const upgradeMigration = await fs.readFile(path.resolve("drizzle/0035_guest_flow_navmesh_upgrade.sql"), "utf-8");

    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "guest_flow_replays"');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "agent_trajectories"');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "density_heatmaps"');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "route_conflicts"');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "queue_zones"');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "staff_lanes"');
    expect(migration).toContain("simulated_planning_support");
    expect(migration).toContain("guest_flow_replays_hash_shape");
    expect(upgradeMigration).toContain('CREATE TABLE IF NOT EXISTS "guest_flow_scenarios"');
    expect(upgradeMigration).toContain('CREATE TABLE IF NOT EXISTS "navmesh_versions"');
    expect(upgradeMigration).toContain('ADD COLUMN IF NOT EXISTS "navmesh_version_id"');
    expect(upgradeMigration).toContain("grid_navmesh_fallback_v0");
  });
});
