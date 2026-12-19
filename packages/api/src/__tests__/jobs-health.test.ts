import { PublicWorkerHealthSchema } from "@omnitwin/types";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerJobWorkerHealth, workerHealth } from "../services/jobs/health.js";
import type { JobWorkerStatus } from "../services/jobs/worker.js";

// T-702: GET /health/worker, the check from outside. It answers from the
// worker's memory only, so its rule is a pure function of a status and a
// clock, tested here without a database or the whole server.

const NOW = 1_800_000_000_000;

const healthy: JobWorkerStatus = {
  started: true,
  lastPassAt: NOW - 5_000,
  nextWakeAt: NOW + 600_000,
  currentJob: null,
  abandonedHandlers: 0,
  fault: null,
  passRunning: false,
};

describe("jobs: the worker's health rule", () => {
  it("with no worker installed it answers 200 and says the worker is off", () => {
    expect(workerHealth(null, NOW)).toEqual({ statusCode: 200, body: { worker: "off" } });
  });

  it("a worker sleeping until its next wake is well: 200, on, started and well", () => {
    expect(workerHealth(healthy, NOW)).toEqual({ statusCode: 200, body: { worker: "on", started: true, well: true } });
  });

  it("a worker that has not started says so, and is still well when nothing is wrong", () => {
    expect(workerHealth({ ...healthy, started: false }, NOW)).toEqual({
      statusCode: 200,
      body: { worker: "on", started: false, well: true },
    });
  });

  it("a worker with a fault answers 503, on, started and not well", () => {
    const faulty: JobWorkerStatus = { ...healthy, fault: "database" };
    expect(workerHealth(faulty, NOW)).toEqual({ statusCode: 503, body: { worker: "on", started: true, well: false } });
  });

  it("a wake more than two minutes overdue with no pass running answers 503", () => {
    const overdue: JobWorkerStatus = { ...healthy, nextWakeAt: NOW - 120_001 };
    expect(workerHealth(overdue, NOW)).toEqual({ statusCode: 503, body: { worker: "on", started: true, well: false } });
  });

  it("a wake two minutes late, or later but with a pass running, is still well", () => {
    expect(workerHealth({ ...healthy, nextWakeAt: NOW - 120_000 }, NOW).statusCode).toBe(200);
    expect(workerHealth({ ...healthy, nextWakeAt: NOW - 600_000, passRunning: true }, NOW).statusCode).toBe(200);
  });

  it("a handler running for more than 60 seconds answers 503", () => {
    const stuck: JobWorkerStatus = { ...healthy, passRunning: true, currentJob: { id: "j1", kind: "jobs.daily", since: NOW - 60_001 } };
    expect(workerHealth(stuck, NOW)).toEqual({ statusCode: 503, body: { worker: "on", started: true, well: false } });
    expect(workerHealth({ ...stuck, currentJob: { id: "j1", kind: "jobs.daily", since: NOW - 60_000 } }, NOW).statusCode).toBe(200);
  });

  it("tells the public only whether the worker is on, started and well", () => {
    const statusWithACurrentJobAndAFault: JobWorkerStatus = {
      ...healthy,
      passRunning: true,
      currentJob: { id: "11111111-1111-4111-8111-111111111111", kind: "email.send", since: NOW - 1_000 },
      fault: "loop",
    };
    const { statusCode, body } = workerHealth(statusWithACurrentJobAndAFault, NOW);
    expect(statusCode).toBe(503);
    expect(body).toEqual({ worker: "on", started: true, well: false });
    // Nothing of what the worker is doing, or what went wrong, reaches the public body.
    expect(Object.keys(body).sort()).toEqual(["started", "well", "worker"]);
    expect(JSON.stringify(body)).not.toMatch(/email\.send|1111|loop|since|nextWakeAt|lastPassAt/);
  });

  it("well is the same fact as a 200 answer, whatever the status holds", () => {
    const cases: readonly JobWorkerStatus[] = [
      healthy,
      { ...healthy, started: false },
      { ...healthy, fault: "loop" },
      { ...healthy, nextWakeAt: NOW - 120_001 },
      { ...healthy, passRunning: true, currentJob: { id: "j1", kind: "jobs.daily", since: NOW - 60_001 } },
      { ...healthy, abandonedHandlers: 3 },
    ];
    for (const status of cases) {
      const { statusCode, body } = workerHealth(status, NOW);
      expect(body).toEqual({ worker: "on", started: status.started, well: statusCode === 200 });
    }
  });

  it("the public body is one of the two shapes the shared schema allows, and nothing more", () => {
    expect(PublicWorkerHealthSchema.parse(workerHealth(null, NOW).body)).toEqual({ worker: "off" });
    expect(PublicWorkerHealthSchema.parse(workerHealth(healthy, NOW).body)).toEqual({ worker: "on", started: true, well: true });
    expect(PublicWorkerHealthSchema.safeParse({ worker: "on", started: true, well: true, fault: null }).success).toBe(false);
    expect(PublicWorkerHealthSchema.safeParse({ worker: "off", started: true }).success).toBe(false);
  });
});

describe("jobs: GET /health/worker", () => {
  it("answers from the status it is given: off, well, overdue and faulty", async () => {
    let status: JobWorkerStatus | null = null;
    const server = Fastify();
    registerJobWorkerHealth(server, { read: () => status, now: () => NOW });
    try {
      const off = await server.inject({ method: "GET", url: "/health/worker" });
      expect(off.statusCode).toBe(200);
      expect(off.json()).toEqual({ worker: "off" });

      status = healthy;
      const well = await server.inject({ method: "GET", url: "/health/worker" });
      expect(well.statusCode).toBe(200);
      expect(well.json()).toEqual({ worker: "on", started: true, well: true });

      status = { ...healthy, nextWakeAt: NOW - 180_000 };
      const overdue = await server.inject({ method: "GET", url: "/health/worker" });
      expect(overdue.statusCode).toBe(503);
      expect(overdue.json()).toEqual({ worker: "on", started: true, well: false });

      status = { ...healthy, fault: "loop", currentJob: { id: "j1", kind: "jobs.daily", since: NOW - 1_000 } };
      const faulty = await server.inject({ method: "GET", url: "/health/worker" });
      expect(faulty.statusCode).toBe(503);
      expect(faulty.json()).toEqual({ worker: "on", started: true, well: false });
      expect(faulty.body).not.toContain("loop");
      expect(faulty.body).not.toContain("jobs.daily");
    } finally {
      await server.close();
    }
  });
});
