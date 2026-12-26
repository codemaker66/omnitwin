import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { EventDaySupplierArrivalSchema } from "@omnitwin/types";
import { EVENT_DAY_ISSUE_AUDIENCE, resolveTaskStatusTransition, supplierArrivalLine } from "../services/event-day-ops.js";
import type { EventArrival } from "../services/supplier-arrivals.js";

process.env["DATABASE_URL"] = "postgresql://mock:mock@localhost/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { buildServer } = await import("../index.js");

let server: FastifyInstance;

const EVENT_ID = "00000000-0000-4000-8000-000000002001";
const TASK_ID = "00000000-0000-4000-8000-000000002002";
const ISSUE_ID = "00000000-0000-4000-8000-000000002003";
const VENUE_ID = "00000000-0000-4000-8000-000000002004";

function signToken(payload: { id: string; email: string; role: string; venueId: string | null }): string {
  return JSON.stringify(payload);
}

function hallkeeperToken(): string {
  return signToken({
    id: "00000000-0000-4000-8000-000000002005",
    email: "hallkeeper@test.com",
    role: "hallkeeper",
    venueId: VENUE_ID,
  });
}

beforeAll(async () => { server = await buildServer(); });
afterAll(async () => { await server.close(); });

describe("event-day ops API", () => {
  it("requires auth for the mobile board", async () => {
    const res = await server.inject({
      method: "GET",
      url: `/events/${EVENT_ID}/ops-board`,
    });
    expect(res.statusCode).toBe(401);
  });

  it("validates task status vocabulary before database work", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/ops-tasks/${TASK_ID}/status`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: { status: "fire approved" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("accepts idempotent task status shape before hitting the database", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/ops-tasks/${TASK_ID}/status`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: { status: "done", idempotencyKey: "tablet-op-1", note: "Completed in setup." },
    });
    expect(res.statusCode).not.toBe(400);
    expect(res.statusCode).not.toBe(401);
  });

  // Staff's own words to each other are not held to the public-wording rule
  // (the owner's decision of 5 December 2026); in this second step the inputs
  // take them. This case asserted the refusal. An issue's escalation note
  // keeps the rule.
  it("takes an issue's detail and a task's note in staff's own words before database work", async () => {
    const issue = await server.inject({
      method: "POST",
      url: `/events/${EVENT_ID}/issues`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: {
        title: "Stage drapes",
        detail: "Supplier says the drapes are certified safe but has no certificate on site.",
        severity: "urgent",
      },
    });
    expect(issue.statusCode).not.toBe(400);
    const note = await server.inject({
      method: "PATCH",
      url: `/ops-tasks/${TASK_ID}/status`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: { status: "blocked", idempotencyKey: "tablet-op-2", note: "Not certified safe yet; waiting on the supplier." },
    });
    expect(note.statusCode).not.toBe(400);
  });

  it("still refuses public-claim wording in an issue's escalation note before database work", async () => {
    const res = await server.inject({
      method: "POST",
      url: `/events/${EVENT_ID}/issues`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: {
        title: "Stage drapes",
        detail: "Drapes behind the stage.",
        escalationNote: "This is certified safe.",
        severity: "urgent",
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("validates issue update bodies before database work", async () => {
    const res = await server.inject({
      method: "PATCH",
      url: `/events/${EVENT_ID}/issues/${ISSUE_ID}`,
      headers: { authorization: `Bearer ${hallkeeperToken()}` },
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it("keeps task status transitions idempotent", () => {
    expect(resolveTaskStatusTransition("done", "done")).toEqual({
      changed: false,
      fromStatus: "done",
      toStatus: "done",
    });
    expect(resolveTaskStatusTransition("todo", "done")).toEqual({
      changed: true,
      fromStatus: "todo",
      toStatus: "done",
    });
  });

  it("addresses a logged issue to exactly the roles the board says are notified", async () => {
    // EventDayOpsPage tells the person logging it "Staff and hallkeepers are
    // notified." — true only while the plan change goes to these two roles.
    expect(EVENT_DAY_ISSUE_AUDIENCE).toEqual(["staff", "hallkeeper"]);
    // The issue's change-feed copy is written in the issue's own transaction
    // (createEventDayIssue), addressed to that list.
    const service = await readFile(resolve("src/services/event-day-ops.ts"), "utf-8");
    expect(service).toContain("audienceRoles: [...EVENT_DAY_ISSUE_AUDIENCE]");
  });

  it("registers the requested event-day routes with safe language", async () => {
    const sources = await Promise.all([
      readFile(resolve("src/routes/event-day-ops.ts"), "utf-8"),
      readFile(resolve("src/services/event-day-ops.ts"), "utf-8"),
    ]);
    const source = sources.join("\n");

    expect(source).toContain("/:id/ops-board");
    expect(source).toContain("/:id/changes-since-last-handoff");
    expect(source).toContain("/:id/issues");
    expect(source).toContain("/:id/status");
    expect(source).not.toContain("legally compliant");
    expect(source).not.toContain("approved for occupancy");
  });
});

// ---------------------------------------------------------------------------
// Supplier arrivals (T-1086)
//
// The board listed only those lines of the handoff pack that carry a supplier
// or an arrival window, and nothing ever wrote either, so it said nobody was
// expected while the Day Board had the florist at eleven. It lists the
// arrivals the office recorded for the event now, on the venue's own clock.
// Every instant is written out: the words must not depend on this machine.
// ---------------------------------------------------------------------------

describe("supplierArrivalLine", () => {
  const MORNING = new Date("2026-11-13T09:00:00Z");
  const EVENING = new Date("2026-11-13T20:00:00Z");
  const FLORIST: EventArrival = {
    id: "00000000-0000-4000-8000-000000002101",
    supplierName: "Thistle & Fern Flowers",
    category: "florist",
    arrivesAt: new Date("2026-11-13T16:00:00Z"),
    leavesBy: new Date("2026-11-13T18:00:00Z"),
    entrance: "the Saloon's side door",
    arrivedAt: null,
    leftAt: null,
    room: "Grand Hall",
    timeZone: "Europe/London",
  };

  it("says who is due, when and at which door, on the venue's clock", () => {
    expect(supplierArrivalLine(FLORIST, MORNING)).toEqual({
      instructionId: "00000000-0000-4000-8000-000000002101",
      title: "Thistle & Fern Flowers",
      category: "florist",
      arrivalWindow: "Fri 13 Nov, 16:00, leaving by 18:00",
      statusLabel: "Due Fri 13 Nov, 16:00, leaving by 18:00",
      detail: "Grand Hall · Door: the Saloon's side door",
    });
    expect(supplierArrivalLine({ ...FLORIST, timeZone: "Europe/Paris" }, MORNING)).toMatchObject({
      arrivalWindow: "Fri 13 Nov, 17:00, leaving by 19:00",
      statusLabel: "Due Fri 13 Nov, 17:00, leaving by 19:00",
    });
  });

  it("says a door nobody recorded is not recorded, and makes up no leaving time and no trade", () => {
    expect(supplierArrivalLine({ ...FLORIST, category: null, leavesBy: null, entrance: null }, MORNING)).toMatchObject({
      category: "supplier",
      arrivalWindow: "Fri 13 Nov, 16:00",
      statusLabel: "Due Fri 13 Nov, 16:00",
      detail: "Grand Hall · Door not recorded",
    });
  });

  it("names the day of a leaving time after midnight", () => {
    expect(supplierArrivalLine({ ...FLORIST, leavesBy: new Date("2026-11-14T01:00:00Z") }, MORNING).statusLabel)
      .toBe("Due Fri 13 Nov, 16:00, leaving by Sat 14 Nov, 01:00");
  });

  it("says a due supplier nobody marked in is not marked in", () => {
    expect(supplierArrivalLine(FLORIST, new Date("2026-11-13T16:01:00Z")).statusLabel)
      .toBe("Due Fri 13 Nov, 16:00, leaving by 18:00 · not marked in");
  });

  it("says who has arrived and who has gone", () => {
    const arrived = { ...FLORIST, arrivedAt: new Date("2026-11-13T15:52:00Z") };
    expect(supplierArrivalLine(arrived, EVENING).statusLabel).toBe("Arrived Fri 13 Nov, 15:52, leaving by 18:00");
    expect(supplierArrivalLine({ ...arrived, leftAt: new Date("2026-11-13T18:10:00Z") }, EVENING).statusLabel).toBe("Gone Fri 13 Nov, 18:10");
  });

  // Due before midnight and marked in after it: the leaving time is on the
  // day the label names, though not on the day they were due.
  it("reads a leaving time's day beside the day the label names", () => {
    const crossing = { ...FLORIST, arrivesAt: new Date("2026-11-13T23:30:00Z"), leavesBy: new Date("2026-11-14T01:30:00Z"), arrivedAt: new Date("2026-11-14T00:10:00Z") };
    expect(supplierArrivalLine(crossing, new Date("2026-11-14T00:20:00Z"))).toMatchObject({
      arrivalWindow: "Fri 13 Nov, 23:30, leaving by Sat 14 Nov, 01:30",
      statusLabel: "Arrived Sat 14 Nov, 00:10, leaving by 01:30",
    });
  });

  it("says which 01:30 it is on the night the clocks go back", () => {
    const window = (arrivesAt: string): string | null =>
      supplierArrivalLine({ ...FLORIST, arrivesAt: new Date(arrivesAt), leavesBy: null }, new Date("2026-10-24T09:00:00Z")).arrivalWindow;
    expect(window("2026-10-25T00:30:00Z")).toBe("Sun 25 Oct, 01:30 BST");
    expect(window("2026-10-25T01:30:00Z")).toBe("Sun 25 Oct, 01:30 GMT");
  });

  // One door's name, or one venue's unreadable zone, must not take the whole
  // board down: the board's schema refuses the rule's phrases in `detail`.
  it("keeps a door's own words, whatever the wording rule makes of them", () => {
    const line = supplierArrivalLine({ ...FLORIST, entrance: "the fire approved exit" }, MORNING);
    expect(EventDaySupplierArrivalSchema.parse(line)).toEqual(line);
    expect(line.detail.replace(/\u00a0/gu, " ")).toBe("Grand Hall · Door: the fire approved exit");
    const nowhere = supplierArrivalLine({ ...FLORIST, timeZone: "Nowhere/Real" }, MORNING);
    expect(EventDaySupplierArrivalSchema.parse(nowhere)).toEqual(nowhere);
    expect(nowhere.statusLabel).toBe("Due Fri 13 Nov, 16:00, leaving by 18:00");
  });
});
