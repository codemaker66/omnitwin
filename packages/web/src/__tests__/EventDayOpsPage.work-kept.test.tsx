import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { EventDayOpsBoard, OpsTask } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { EventDayOpsPage } from "../pages/EventDayOpsPage.js";
import { listPendingEventDayOps } from "../lib/event-day-offline-queue.js";
import { emptyDeviceStores, failDeviceWrites, setDeviceKeepsWork } from "../test/device-store.js";

// ---------------------------------------------------------------------------
// The event-day board: work done on the floor is never lost without a word.
//
// The board's real queue runs here over a stand-in device (test/device-store):
// one that keeps what it is given, as a tablet's browser does, unless a case
// takes its storage away or makes its writes fail. Only the API is mocked.
// What is asserted is what a hallkeeper would see and what the device holds.
// ---------------------------------------------------------------------------

vi.mock("../lib/idb-cache.js", async (importOriginal) =>
  (await import("../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../api/spaces.js", () => ({ getVenue: vi.fn().mockResolvedValue({ id: "venue-1", name: "Trades Hall" }) }));
vi.mock("../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const api = vi.hoisted(() => ({
  getEventDayOpsBoard: vi.fn(),
  updateOpsTaskStatus: vi.fn(),
  createEventDayIssue: vi.fn(),
  updateEventDayIssue: vi.fn(),
}));
vi.mock("../api/event-day-ops.js", () => api);
vi.mock("../api/diary.js", () => ({ getCalendar: vi.fn().mockRejectedValue(new Error("no diary in this suite")) }));
vi.mock("../api/notifications.js", () => ({
  getChangesAwaitingAcknowledgement: () => Promise.resolve([]),
  getEventChangeFeed: () => Promise.resolve([]),
  acknowledgeEventPlanChange: vi.fn(),
  listEventChangeAcknowledgements: () => Promise.resolve([]),
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
}));
vi.mock("../components/mission-control/EventMissionControl.js", () => ({ EventMissionControl: () => null }));
vi.mock("../components/supplier-passes/SupplierPassesSection.js", () => ({ SupplierPassesSection: () => null }));

const NOW = "2026-06-12T09:00:00.000Z";
const HASH = "b".repeat(64);
const EVENT_ID = "00000000-0000-4000-8000-000000003001";
const TASK_ID = "00000000-0000-4000-8000-000000003002";
const PACK_ID = "00000000-0000-4000-8000-000000003003";
const VENUE_ID = "00000000-0000-4000-8000-000000003004";

const ISSUE_SAVED_HERE = "Issue saved on this device and will sync when the connection returns.";
const ISSUE_NOT_SAVED_HERE = "Issue could not be saved on this device. Please try again.";
const TASK_SAVED_HERE = "Task saved on this device and will sync when the connection returns.";
const TASK_NOT_SAVED_HERE = "Task could not be saved on this device. Please try again.";

function task(status: OpsTask["status"] = "todo"): OpsTask {
  return {
    id: TASK_ID, handoffPackId: PACK_ID, taskGroupId: null, phaseId: null, kind: "setup",
    title: "Set 12 x Round Table", detail: "Place in Centre during Furniture.", status, sortOrder: 0,
    dueLabel: null, sourceRef: "furniture|Centre|Round Table|0", createdAt: NOW, updatedAt: NOW,
  };
}

function boardFixture(): EventDayOpsBoard {
  return {
    event: {
      id: EVENT_ID, venueId: VENUE_ID, createdBy: "00000000-0000-4000-8000-000000003005", name: "Blake event day",
      eventType: "wedding", status: "ready_for_ops", startsAt: NOW, endsAt: null, guestCount: 120, clientName: "Blake",
      notes: null, createdAt: NOW, updatedAt: NOW,
    },
    phases: [],
    handoffPack: {
      pack: {
        id: PACK_ID, eventId: EVENT_ID, configId: "00000000-0000-4000-8000-000000003007",
        snapshotId: "00000000-0000-4000-8000-000000003008", snapshotHash: HASH, version: 1, status: "compiled",
        sourceLabel: "Approved configuration snapshot v1", summary: "Internal handoff compiled from approved planning data.",
        createdBy: null, compiledAt: NOW, updatedAt: NOW,
      },
      taskGroups: [],
      opsTasks: [task()],
      furniturePickList: { id: "00000000-0000-4000-8000-000000003009", handoffPackId: PACK_ID, title: "Pick list", totalItems: 12, createdAt: NOW },
      pickListItems: [],
      supplierInstructions: [],
      loadInSequence: [],
      breakdownSequence: [],
      roomFlipPlans: [],
      beoDocument: {
        id: "00000000-0000-4000-8000-000000003011", handoffPackId: PACK_ID, title: "Internal BEO",
        body: "Internal operations handoff.", sourceSnapshotHash: HASH, safeStatus: "internal_operations_handoff", createdAt: NOW,
      },
      snapshotDiff: {
        id: "00000000-0000-4000-8000-000000003012", handoffPackId: PACK_ID, previousSnapshotHash: null,
        currentSnapshotHash: HASH, addedCount: 0, removedCount: 0, changedCount: 0,
        summary: "No previous approved snapshot is available for comparison.", payload: { added: [], removed: [], changed: [] }, createdAt: NOW,
      },
    },
    assignments: [],
    issues: [],
    statusUpdates: [],
    setupProgress: { totalTasks: 1, doneTasks: 0, blockedTasks: 0, activeTasks: 1, percent: 0 },
    supplierArrivals: [],
    escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: PACK_ID, summary: "No previous approved snapshot is available for comparison.",
      added: [], removed: [], changed: [], currentSnapshotHash: HASH, previousSnapshotHash: null,
    },
    sourceStatus: "ready",
  };
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
      <Routes><Route path="/ops/events/:eventId" element={<EventDayOpsPage />} /></Routes>
    </MemoryRouter>,
  );
}

function noConnection(): ApiError {
  return new ApiError(0, "Network error", "NETWORK_ERROR");
}

function typeIssue(title: string, detail: string): void {
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: title } });
  fireEvent.change(screen.getByLabelText("Detail"), { target: { value: detail } });
}

function shownStatus(): string | null | undefined {
  return document.querySelector(".event-day-task span")?.textContent;
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.getEventDayOpsBoard.mockResolvedValue(boardFixture());
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await emptyDeviceStores();
});

describe("a change is called saved on this device only once the device has kept it", () => {
  it("keeps an issue's words, and never says saved, on a device with no storage that outlasts the page", async () => {
    setDeviceKeepsWork(false);
    api.createEventDayIssue.mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

    expect(await screen.findByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
    expect(screen.queryByText(ISSUE_SAVED_HERE)).toBeNull();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Lift unavailable");
    expect(screen.getByLabelText("Detail")).toHaveProperty("value", "Use the north stair.");
    expect(screen.getByText("Synced")).toBeTruthy();
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("puts a task status back, and never says saved, on such a device", async () => {
    setDeviceKeepsWork(false);
    api.updateOpsTaskStatus.mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(await screen.findByText(TASK_NOT_SAVED_HERE)).toBeTruthy();
    expect(screen.queryByText(TASK_SAVED_HERE)).toBeNull();
    expect(shownStatus()).toBe("To do");
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("keeps an issue's words, and never says saved, when the device's write does not commit", async () => {
    failDeviceWrites(true);
    api.createEventDayIssue.mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

    expect(await screen.findByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
    expect(screen.queryByText(ISSUE_SAVED_HERE)).toBeNull();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Lift unavailable");
  });

  it("says an issue and a task status are saved on this device once it has kept them", async () => {
    api.createEventDayIssue.mockRejectedValue(noConnection());
    api.updateOpsTaskStatus.mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText(TASK_SAVED_HERE)).toBeTruthy();
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    expect(await screen.findByText(ISSUE_SAVED_HERE)).toBeTruthy();

    expect((await listPendingEventDayOps()).map((op) => op.kind).sort()).toEqual(["issue_create", "task_status"]);
    expect(await screen.findByText("2 pending sync")).toBeTruthy();
  });
});
