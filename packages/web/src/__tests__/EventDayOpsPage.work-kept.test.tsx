import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import type { CreateEventDayIssueInput, EventDayIssue, EventDayOpsBoard, OpsTask } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { EventDayOpsPage } from "../pages/EventDayOpsPage.js";
import {
  enqueueEventDayIssueCreate,
  enqueueEventDayObservation,
  enqueueEventDayTaskStatus,
  listPendingEventDayOps,
} from "../lib/event-day-offline-queue.js";
import { keepIssueWhileSending } from "../lib/event-day-kept.js";
import { useAuthStore } from "../stores/auth-store.js";
import {
  answerFromDevice, answerOldestFromDevice, deviceStoreRows, emptyDeviceStores, failDeviceWrites, failStoreWrites, failUnansweredDevice,
  setDeviceKeepsWork, silenceDevice,
} from "../test/device-store.js";

// ---------------------------------------------------------------------------
// The event-day board: work done on the floor is no longer lost without a word
// in the cases below.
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
vi.mock("../api/hallkeeper-summary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/hallkeeper-summary.js")>(),
  getLinesSinceApproved: () => Promise.resolve(null),
}));
vi.mock("../components/mission-control/EventMissionControl.js", () => ({ EventMissionControl: () => null }));
vi.mock("../components/supplier-passes/SupplierPassesSection.js", () => ({ SupplierPassesSection: () => null }));
vi.mock("../components/shared/client-page/ClientPage.js", () => ({ ClientPage: () => null }));
vi.mock("../components/shared/guest-numbers/EventGuestNumbers.js", () => ({ EventGuestNumbers: () => null }));

const NOW = "2026-06-12T09:00:00.000Z";
const HASH = "b".repeat(64);
const EVENT_ID = "00000000-0000-4000-8000-000000003001";
const TASK_ID = "00000000-0000-4000-8000-000000003002";
const PACK_ID = "00000000-0000-4000-8000-000000003003";
const VENUE_ID = "00000000-0000-4000-8000-000000003004";

const ISSUE_LOGGED = "Issue logged. Staff and hallkeepers are notified.";
const ISSUE_SAVED_HERE = "Issue saved on this device and will sync when the connection returns.";
const ISSUE_NOT_SAVED_HERE = "Issue could not be saved on this device. Please try again.";
const ISSUE_NOT_LOGGED = "Issue could not be logged. Check the wording and try again.";
const ISSUE_WAITS_FOR_SIGN_IN = "Issue saved on this device. Sign in again to send it.";
/** The same of a report whose words the form no longer holds: by its name. */
const LIFT_LOGGED = "“Lift unavailable” logged. Staff and hallkeepers are notified.";
const LIFT_SAVED_HERE = "“Lift unavailable” saved on this device and will sync when the connection returns.";
const SIGN_IN_AGAIN = "Sign in again to send these.";
const TASK_SAVED_HERE = "Task saved on this device and will sync when the connection returns.";
const TASK_NOT_SAVED_HERE = "Task could not be saved on this device. Please try again.";
const TASK_GOES_NEXT = "Task saved on this device. It is sent once the change before it has been answered.";
/** Where the board's queue keeps its rows, and where it sets refused ones aside. */
const QUEUE_STORE = "omnitwin-event-day/ops-queue";
const REFUSED_STORE = "omnitwin-event-day-refused/refused";
/** Who is signed in here, unless a case says otherwise, as a queued row names them. */
const FIRST = { authorUserId: "00000000-0000-4000-8000-0000000000b1", authorName: "First Hallkeeper" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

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
      id: EVENT_ID, venueId: VENUE_ID, createdBy: "00000000-0000-4000-8000-000000003005", name: "Example event day",
      eventType: "wedding", status: "ready_for_ops", startsAt: NOW, endsAt: null, guestCount: 120, clientName: "Example client",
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

function issueFixture(title: string, detail: string): EventDayIssue {
  return {
    id: "00000000-0000-4000-8000-000000003050", eventId: EVENT_ID, phaseId: null, opsTaskId: null, title, detail,
    status: "open", severity: "attention", source: "hallkeeper", reportedBy: null, assignedTo: null,
    escalationNote: null, createdAt: NOW, updatedAt: NOW, resolvedAt: null,
  };
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: unknown) => void } {
  let resolvePromise: (value: T) => void = () => { throw new Error("Promise not initialized"); };
  let rejectPromise: (reason: unknown) => void = () => { throw new Error("Promise not initialized"); };
  const promise = new Promise<T>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

/** Long enough for anything already set in motion to finish. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
}

/** The real clock, for a case that runs the page's own waits by hand. */
const realTimeout = setTimeout;

/** From here on the page's waits are run through by `pass`, not sat out. */
function runWaitsByHand(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

/** `ms` go by on the page, with everything that sets in motion. */
async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await new Promise((resolve) => { realTimeout(resolve, 40); });
  });
}

function signInAs(id: string, name: string): void {
  useAuthStore.setState({
    user: { id, email: "someone@hall.test", role: "hallkeeper", platformRole: "none", venueId: VENUE_ID, name },
    isAuthenticated: true,
    isLoading: false,
  });
}

/** The browser has no crypto.randomUUID from here on, as Safari and iPadOS before 15.4. */
function takeAwayRandomUuid(): void {
  const browser = globalThis.crypto;
  vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => browser.getRandomValues(bytes) });
}

/** Gives the device a clipboard, or (undefined) takes it away. */
function giveClipboard(clipboard: { readonly writeText: (text: string) => Promise<void> } | undefined): void {
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: clipboard });
}

function typeIssue(title: string, detail: string): void {
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: title } });
  fireEvent.change(screen.getByLabelText("Detail"), { target: { value: detail } });
}

function shownStatus(): string | null | undefined {
  return document.querySelector(".event-day-task span")?.textContent;
}

beforeEach(() => {
  signInAs(FIRST.authorUserId, FIRST.authorName);
  for (const mock of Object.values(api)) mock.mockReset();
  api.getEventDayOpsBoard.mockResolvedValue(boardFixture());
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  // An issue a case left waiting on the device ends with its case, never in the next one's.
  failUnansweredDevice();
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true });
  Reflect.deleteProperty(window.navigator, "clipboard");
  window.localStorage.clear();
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

// The form stays open while a report travels. What is typed into it meanwhile
// (a line added, the next report begun) is not the earlier report's to clear.
describe("words typed while an issue is on its way are not cleared by its answer", () => {
  it("keeps what was typed after the press when the issue is logged", async () => {
    const logged = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValue(logged.promise);
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });
    // The hallkeeper goes on to the next report.
    typeIssue("Spill at the bar", "Mop needed by the east door.");

    await act(async () => { logged.resolve(issueFixture("Lift unavailable", "Use the north stair.")); await Promise.resolve(); });
    // By its name: under the next one's words, "Issue logged" would be read as theirs.
    expect(await screen.findByText(LIFT_LOGGED)).toBeTruthy();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Spill at the bar");
    expect(screen.getByLabelText("Detail")).toHaveProperty("value", "Mop needed by the east door.");
    // The report that was sent is the one that was pressed.
    expect(api.createEventDayIssue).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ title: "Lift unavailable", detail: "Use the north stair." }));
  });

  it("keeps what was typed after the press when the issue is saved on this device instead", async () => {
    const sending = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValue(sending.promise);
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });
    fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Use the north stair. Engineer called." } });

    await act(async () => { sending.reject(noConnection()); await Promise.resolve(); });
    expect(await screen.findByText(LIFT_SAVED_HERE)).toBeTruthy();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Lift unavailable");
    expect(screen.getByLabelText("Detail")).toHaveProperty("value", "Use the north stair. Engineer called.");
  });

  it("clears the form when it still holds the words that were sent", async () => {
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

    expect(await screen.findByText("Issue logged. Staff and hallkeepers are notified.")).toBeTruthy();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "");
    expect(screen.getByLabelText("Detail")).toHaveProperty("value", "");
  });
});

// A tablet locked in a dead spot, a tab closed or discarded by the system
// while a report is still on its way: the request dies with the page. The
// report is on the device before it is sent, so the next sync sends it.
describe("an issue is on the device before it is sent", () => {
  it("keeps an issue whose request never answers when the board is closed, and the next sync sends it under the same id", async () => {
    api.createEventDayIssue.mockReturnValue(new Promise<never>(() => undefined));
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });
    const sentId = (api.createEventDayIssue.mock.calls[0]?.[1] as { readonly id?: string }).id;
    expect(sentId).toMatch(UUID);
    cleanup();

    expect(await listPendingEventDayOps()).toEqual([expect.objectContaining({
      kind: "issue_create", eventId: EVENT_ID, issueId: sentId,
      input: { title: "Lift unavailable", detail: "Use the north stair.", severity: "attention" },
    })]);

    api.createEventDayIssue.mockReset();
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    renderPage();
    await screen.findByText("Issue report");
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ title: "Lift unavailable", id: sentId })); });
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
  });

  it("does not count an issue as pending while it is being sent, and leaves nothing on the device once it is logged", async () => {
    const logged = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValue(logged.promise);
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });
    // It is on the device while it travels.
    expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
    // A sync asked for meanwhile neither counts it nor sends it beside itself.
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    await settle();
    expect(screen.getByText("Synced")).toBeTruthy();
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);

    await act(async () => { logged.resolve(issueFixture("Lift unavailable", "Use the north stair.")); await Promise.resolve(); });
    expect(await screen.findByText("Issue logged. Staff and hallkeepers are notified.")).toBeTruthy();
    await waitFor(async () => { expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]); });
    expect(screen.getByText("Synced")).toBeTruthy();
  });

  it("says an issue kept before its send is saved on this device when the send fails, without writing it again", async () => {
    const sending = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValue(sending.promise);
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });
    // The issue is on the device; the device's next writes to the queue fail.
    failStoreWrites(QUEUE_STORE, true);

    await act(async () => { sending.reject(noConnection()); await Promise.resolve(); });
    expect(await screen.findByText(ISSUE_SAVED_HERE)).toBeTruthy();
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["issue_create"]);
  });

  it("leaves nothing waiting when the server refuses the issue as it is logged", async () => {
    api.createEventDayIssue.mockRejectedValue(new ApiError(400, "Validation failed", "VALIDATION_ERROR"));
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

    expect(await screen.findByText("Issue could not be logged. Check the wording and try again.")).toBeTruthy();
    await waitFor(async () => { expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]); });
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Lift unavailable");
  });

  it("keeps an issue on the device before it is sent, under an id of its own, in a browser without crypto.randomUUID", async () => {
    takeAwayRandomUuid();
    api.createEventDayIssue.mockReturnValue(new Promise<never>(() => undefined));
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });

    const queued = await listPendingEventDayOps();
    expect(queued).toEqual([expect.objectContaining({ kind: "issue_create", issueId: expect.stringMatching(UUID) as string })]);
    // Sent under that id too, so sent again it is answered with the issue it made.
    expect(api.createEventDayIssue).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ id: queued[0]?.kind === "issue_create" ? queued[0].issueId : null }));
  });

  it("writes the row the queue itself would write, so either can clear or replace the other", async () => {
    const author = { ...FIRST, venueId: VENUE_ID };
    const report = { id: "00000000-0000-4000-8000-0000000000c1", title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" as const };
    const kept = await keepIssueWhileSending(EVENT_ID, report, author);
    const before = await deviceStoreRows(QUEUE_STORE);
    await enqueueEventDayIssueCreate(EVENT_ID, report, author);
    const after = await deviceStoreRows(QUEUE_STORE);

    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    const row = (stored: { readonly value: unknown } | undefined): Record<string, unknown> =>
      ({ ...(stored?.value as { readonly value: Record<string, unknown> }).value, queuedAt: "any" });
    expect(row(after[0])).toEqual(row(before[0]));
    expect(after[0]?.key).toBe(kept?.queueKey);
  });
});

// A device's store can fail to answer at all: a write that neither commits nor
// fails, or a database that never opens (a browser can start with its store
// hung). The board waits for the device to keep an issue before it sends it, so
// that wait has an end: the issue is sent without it. Times below are what the
// hallkeeper meets, counted from the press.
describe("an issue is sent though the device never answers for it", () => {
  const SILENT = [
    ["a write that neither commits nor fails", "writes"],
    ["a database that never opens", "everything"],
  ] as const;

  /** A board open and loaded, with the page's waits run by hand from here on. */
  async function openBoard(): Promise<void> {
    renderPage();
    await screen.findByText("Issue report");
    await settle();
    runWaitsByHand();
  }

  function logIssue(): void {
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
  }

  /** Whether the form still says a report is on its way. */
  function stillSending(): boolean {
    return screen.getByRole("button", { name: /Log issue/u }).getAttribute("aria-busy") === "true";
  }

  function formWords(): readonly string[] {
    return [screen.getByLabelText<HTMLInputElement>("Title").value, screen.getByLabelText<HTMLTextAreaElement>("Detail").value];
  }

  /** The same words pressed once more, as they stand in the form. */
  function pressAgain(): void {
    fireEvent.click(screen.getByRole("button", { name: /Log issue/u }));
  }

  /** The browser says the connection is back. */
  async function comeOnline(): Promise<void> {
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
  }

  it.each(SILENT)("sends it after a moment, says it is logged and clears the form: %s", async (_store, silence) => {
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    await openBoard();
    silenceDevice(silence);
    logIssue();
    await pass(1_500);

    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(api.createEventDayIssue).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ title: "Lift unavailable", detail: "Use the north stair." }));
    expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();
    expect(formWords()).toEqual(["", ""]);
    expect(stillSending()).toBe(false);

    // However long the device stays silent, the issue stays logged, and once.
    await pass(30_000);
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
    expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
  });

  it.each(SILENT)("keeps its words in the form, and says it could not be saved, when it could not be sent either: %s", async (_store, silence) => {
    api.createEventDayIssue.mockRejectedValue(noConnection());
    await openBoard();
    silenceDevice(silence);
    logIssue();
    await pass(1_500);

    // Tried, and not yet given up: the device may still keep it.
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(stillSending()).toBe(true);
    expect(screen.queryByText(ISSUE_SAVED_HERE)).toBeNull();
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();

    await pass(10_000);
    expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
    expect(screen.queryByText(ISSUE_SAVED_HERE)).toBeNull();
    expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
    expect(stillSending()).toBe(false);
  });

  it.each(SILENT)("clears an issue the device keeps only after it was logged, so no sync sends it again: %s", async (_store, silence) => {
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    await openBoard();
    silenceDevice(silence);
    logIssue();
    await pass(1_500);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);

    await answerFromDevice();
    await pass(0);
    expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Synced")).toBeTruthy();
  });

  it.each(SILENT)("clears an issue the device keeps only after the hallkeeper was told it was not saved, so no sync sends it: %s", async (_store, silence) => {
    api.createEventDayIssue.mockRejectedValueOnce(noConnection());
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    await openBoard();
    silenceDevice(silence);
    logIssue();
    await pass(11_500);
    expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();

    await answerFromDevice();
    await pass(0);
    expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Synced")).toBeTruthy();
    expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
  });

  it("does not send an issue called not saved from a sync that was already waiting for the device when it kept the issue", async () => {
    // An earlier visit left a task status on the device, and the board could not send it as it opened.
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-on-an-earlier-visit" }, FIRST);
    api.updateOpsTaskStatus.mockRejectedValue(noConnection());
    api.createEventDayIssue.mockRejectedValueOnce(noConnection());
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    await openBoard();
    silenceDevice("everything");
    logIssue();
    await pass(11_500);
    expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();

    // The connection is back while the device is still silent: a sync asks it
    // what waits. The task status takes a moment to be answered.
    const triedBefore = api.updateOpsTaskStatus.mock.calls.length;
    api.updateOpsTaskStatus.mockImplementation(() => new Promise<OpsTask>((resolve) => { setTimeout(() => { resolve(task("done")); }, 200); }));
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(triedBefore);

    // The device answers: it keeps the issue late, the sync reads it there, and
    // it is cleared while the older task status is on its way.
    await answerFromDevice();
    await pass(0);
    expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(triedBefore + 1);
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["task_status"]);

    await pass(200);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    expect(screen.getByText("Synced")).toBeTruthy();
    expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
  });

  // By an issue's turn in a sync the device may have gone silent, or its store
  // may fail. The issue is then left where it is, and the sync goes on.
  describe("a sync goes on past an issue the device does not answer for", () => {
    const sync = (): HTMLElement => screen.getByRole("button", { name: "Sync pending event-day changes" });
    const sentTitles = (): readonly string[] =>
      api.createEventDayIssue.mock.calls.map((call) => (call[1] as CreateEventDayIssueInput).title);

    /** Three issues wait on the device and a sync is sending them. The first
     *  could not be sent, and the device was asked for the second while it
     *  was silent; it answers what it is asked from here on. */
    async function secondIssueUnanswered(): Promise<void> {
      for (const title of ["First", "Second", "Third"]) {
        await enqueueEventDayIssueCreate(EVENT_ID, { title, detail: "Left by an earlier visit.", severity: "attention" }, FIRST);
      }
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      expect(sync().getAttribute("aria-busy")).toBe("false");
      expect(screen.getByText("3 pending sync")).toBeTruthy();

      api.createEventDayIssue.mockReset();
      api.createEventDayIssue.mockImplementation((_eventId: string, sent: CreateEventDayIssueInput) => (sent.title === "First"
        ? new Promise<EventDayIssue>((_resolve, reject) => { setTimeout(() => { reject(noConnection()); }, 200); })
        : Promise.resolve(issueFixture(sent.title, sent.detail))));
      await comeOnline();
      silenceDevice("everything");
      await pass(200);
      silenceDevice("nothing");
      expect(sentTitles()).toEqual(["First"]);
    }

    /** What the sync left is counted, still on the device, and sent by the next one. */
    async function leftForTheNextSync(): Promise<void> {
      expect(sentTitles()).toEqual(["First", "Third"]);
      expect(sync().getAttribute("aria-busy")).toBe("false");
      expect(screen.getByText("2 pending sync")).toBeTruthy();
      api.createEventDayIssue.mockReset();
      api.createEventDayIssue.mockImplementation((_eventId: string, sent: CreateEventDayIssueInput) => Promise.resolve(issueFixture(sent.title, sent.detail)));
      fireEvent.click(sync());
      await pass(0);
      expect(sentTitles()).toEqual(["First", "Second"]);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    }

    it("leaves an issue whose look-up is never answered for the next sync, and sends the ones behind it", async () => {
      await secondIssueUnanswered();
      await pass(10_500);
      await leftForTheNextSync();
    });

    it("leaves an issue whose look-up fails for the next sync, and sends the ones behind it", async () => {
      await secondIssueUnanswered();
      failUnansweredDevice();
      await pass(0);
      await leftForTheNextSync();
    });

    it("sends an issue whose look-up is slow to be answered, in its turn", async () => {
      await secondIssueUnanswered();
      await pass(4_000);
      expect(sentTitles()).toEqual(["First"]);
      await answerFromDevice();
      await pass(0);
      expect(sentTitles()).toEqual(["First", "Second", "Third"]);
      expect(screen.getByText("1 pending sync")).toBeTruthy();
    });
  });

  it("says an issue is saved on this device when the device keeps it after the send failed but before the words are given back", async () => {
    api.createEventDayIssue.mockRejectedValue(noConnection());
    await openBoard();
    silenceDevice("writes");
    logIssue();
    await pass(4_000);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);

    await answerFromDevice();
    await pass(30_000);
    expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
    expect(formWords()).toEqual(["", ""]);
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["issue_create"]);
    expect(screen.getByText("1 pending sync")).toBeTruthy();
  });

  it("says an issue is saved on this device when the device keeps it later than that, while the send is still out, and the send then fails", async () => {
    const sending = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(sending.promise);
    await openBoard();
    silenceDevice("writes");
    logIssue();
    await pass(11_500);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(stillSending()).toBe(true);

    await answerFromDevice();
    await pass(0);
    await act(async () => { sending.reject(noConnection()); await Promise.resolve(); });
    await pass(0);
    expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
    expect(formWords()).toEqual(["", ""]);
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["issue_create"]);
    expect(screen.getByText("1 pending sync")).toBeTruthy();
  });

  it("does not say an issue could not be saved once a second press of the same words has logged it", async () => {
    api.createEventDayIssue.mockRejectedValueOnce(noConnection());
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    await openBoard();
    silenceDevice("writes");
    logIssue();
    await pass(1_500);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    // The connection is back, and the words are still in the form.
    fireEvent.click(screen.getByRole("button", { name: /Log issue/u }));
    await pass(1_500);
    expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();

    // The first press's wait for the device ends: its report is logged.
    await pass(10_000);
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
    expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();
    expect(stillSending()).toBe(false);
    await answerFromDevice();
    await pass(0);
    expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
  });

  // The form can be pressed again while a report is on its way: the same words
  // are the same report, one row on the device under one id. Each press waits
  // for the device on its own; what the board says, and what it leaves on the
  // device, is the report's.
  describe("two presses of one issue end as one", () => {
    it("keeps it for the next sync, and never calls it not saved, when the device answers only the second press", async () => {
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(1_500);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);

      silenceDevice("nothing");
      pressAgain();
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(formWords()).toEqual(["", ""]);

      // The first press's wait for the device ends: the device has the issue.
      await pass(10_000);
      expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(stillSending()).toBe(false);
      expect(screen.getByText("1 pending sync")).toBeTruthy();

      api.createEventDayIssue.mockReset();
      api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
      await comeOnline();
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
      await comeOnline();
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    });

    it("counts it and sends it when the second press's send fails only after the first press was called not saved", async () => {
      const second = deferred<EventDayIssue>();
      api.createEventDayIssue.mockRejectedValueOnce(noConnection());
      api.createEventDayIssue.mockReturnValueOnce(second.promise);
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(1_500);
      silenceDevice("nothing");
      pressAgain();
      await pass(10_000);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);

      await act(async () => { second.reject(noConnection()); await Promise.resolve(); });
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
      expect(formWords()).toEqual(["", ""]);
      expect(screen.getByText("1 pending sync")).toBeTruthy();

      // The device answers for the first press at last: its row is this issue's
      // too, and what was to be cleared for it is not.
      await answerFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      expect(screen.getByText("1 pending sync")).toBeTruthy();

      api.createEventDayIssue.mockReset();
      api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
      await comeOnline();
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    });

    it("leaves one row, counted, when the device kept the first press and answers for the second only once both sends have failed", async () => {
      const first = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(first.promise);
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      logIssue();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      silenceDevice("writes");
      pressAgain();
      await pass(1_500);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      await act(async () => { first.reject(noConnection()); await Promise.resolve(); });
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(formWords()).toEqual(["", ""]);

      await pass(10_000);
      expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(stillSending()).toBe(false);

      await answerFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      expect(screen.getByText("1 pending sync")).toBeTruthy();
    });

    /** The first press called not saved by a silent device, the second kept by
     *  it and still on its way when the device answers for the first. */
    async function answerForTheFirstPressMidSecond(): Promise<ReturnType<typeof deferred<EventDayIssue>>> {
      const second = deferred<EventDayIssue>();
      api.createEventDayIssue.mockRejectedValueOnce(noConnection());
      api.createEventDayIssue.mockReturnValueOnce(second.promise);
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(1_500);
      silenceDevice("nothing");
      pressAgain();
      await pass(10_000);
      expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
      await answerFromDevice();
      await pass(0);
      return second;
    }

    it("leaves it on the device while the second press is on its way, whatever the first press was told, so it is there when that send fails", async () => {
      const second = await answerForTheFirstPressMidSecond();
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);

      await act(async () => { second.reject(noConnection()); await Promise.resolve(); });
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      expect(screen.getByText("1 pending sync")).toBeTruthy();
    });

    it("leaves nothing on the device when that second press is logged, whichever press's row stands there", async () => {
      const second = await answerForTheFirstPressMidSecond();
      await act(async () => { second.resolve(issueFixture("Lift unavailable", "Use the north stair.")); await Promise.resolve(); });
      await pass(0);
      expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    });

    it("leaves nothing on the device when both presses were called not saved, though the device never answers for the second", async () => {
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(1_500);
      pressAgain();
      await pass(9_000);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
      // The device answers for the first press alone, while the second still waits for it.
      silenceDevice("nothing");
      await answerOldestFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);

      // The second press's wait ends too: nobody was told that the issue is saved.
      await pass(1_500);
      expect(stillSending()).toBe(false);
      expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
      expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
      // Nor is what the device keeps for the second press after that.
      await answerFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    });

    it("leaves nothing on the device, and counts nothing, when the first press was saved there and the second is logged though the device never answers for it", async () => {
      const first = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(first.promise);
      api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
      await openBoard();
      logIssue();
      await pass(0);
      silenceDevice("writes");
      pressAgain();
      silenceDevice("nothing");
      await act(async () => { first.reject(noConnection()); await Promise.resolve(); });
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(screen.getByText("1 pending sync")).toBeTruthy();

      await pass(1_500);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    });

    it("never calls it not saved when the device failed to keep the first press, kept the second, and is silent when the first is tried once more", async () => {
      const first = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(first.promise);
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      failDeviceWrites(true);
      logIssue();
      await pass(0);
      failDeviceWrites(false);
      pressAgain();
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();

      silenceDevice("writes");
      await act(async () => { first.reject(noConnection()); await Promise.resolve(); });
      await pass(0);
      const waitedForTheDevice = stillSending();
      await pass(11_500);
      expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(stillSending()).toBe(false);
      // The device has the issue: it was not asked for it again.
      expect(waitedForTheDevice).toBe(false);
      await answerFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      expect(screen.getByText("1 pending sync")).toBeTruthy();
    });

    it("stays logged, with nothing left on the device, when one press is answered and the other's send fails after it", async () => {
      const second = deferred<EventDayIssue>();
      const first = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(first.promise);
      api.createEventDayIssue.mockReturnValueOnce(second.promise);
      await openBoard();
      logIssue();
      pressAgain();
      await pass(0);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      await act(async () => { first.resolve(issueFixture("Lift unavailable", "Use the north stair.")); await Promise.resolve(); });
      await pass(0);
      expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();

      await act(async () => { second.reject(noConnection()); await Promise.resolve(); });
      await pass(0);
      expect(screen.queryByText(ISSUE_SAVED_HERE)).toBeNull();
      expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    });
  });

  // An issue called not saved may still have reached the server, its answer
  // lost on the way back. While its words stand in the form as they were
  // sent, pressing again is that report again, under the id it had.
  it("is one report when it is pressed again after its answer came and before the form was drawn empty", async () => {
    const first = deferred<EventDayIssue>();
    const issue = issueFixture("Lift unavailable", "Use the north stair.");
    api.createEventDayIssue.mockReturnValueOnce(first.promise);
    api.createEventDayIssue.mockResolvedValue(issue);
    await openBoard();
    logIssue();
    await pass(0);
    await act(async () => {
      first.resolve(issue);
      // The page has taken the answer in, and has not drawn it yet.
      for (let turn = 0; turn < 12; turn += 1) await Promise.resolve();
      expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
      pressAgain();
    });
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(formWords()).toEqual(["", ""]);
    expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    expect(stillSending()).toBe(false);

    // The same words typed again are another report.
    logIssue();
    await pass(0);
    const ids = api.createEventDayIssue.mock.calls.map((call) => (call[1] as CreateEventDayIssueInput).id);
    expect(ids).toHaveLength(2);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it("sends a report pressed again after its severity was changed, and changed back, while the first was on its way", async () => {
    const first = deferred<EventDayIssue>();
    const issue = issueFixture("Lift unavailable", "Use the north stair.");
    api.createEventDayIssue.mockReturnValueOnce(first.promise);
    api.createEventDayIssue.mockResolvedValue(issue);
    await openBoard();
    logIssue();
    await pass(0);
    const severity = screen.getByLabelText<HTMLSelectElement>("Severity");
    const was = severity.value;
    const other = [...severity.options].map((option) => option.value).find((value) => value !== was) ?? "";
    fireEvent.change(severity, { target: { value: other } });
    await act(async () => { first.resolve(issue); await Promise.resolve(); });
    await pass(0);
    // Logged; the form holds something else, and is left alone.
    expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
    fireEvent.change(screen.getByLabelText<HTMLSelectElement>("Severity"), { target: { value: was } });
    pressAgain();
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
    expect(formWords()).toEqual(["", ""]);
  });

  it.each([
    ["saved on this device", false],
    ["logged", true],
  ] as const)("says nothing of a press refused after another press of the same issue was %s", async (_said, logged) => {
    const first = deferred<EventDayIssue>();
    const second = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(first.promise);
    api.createEventDayIssue.mockReturnValueOnce(second.promise);
    await openBoard();
    logIssue();
    await pass(0);
    pressAgain();
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
    await act(async () => {
      if (logged) first.resolve(issueFixture("Lift unavailable", "Use the north stair."));
      else first.reject(noConnection());
      await Promise.resolve();
    });
    await pass(0);
    const said = logged ? ISSUE_LOGGED : ISSUE_SAVED_HERE;
    expect(screen.getByText(said)).toBeTruthy();
    await act(async () => { second.reject(new ApiError(401, "Sign in again.", "UNAUTHORIZED")); await Promise.resolve(); });
    await pass(0);
    expect(screen.queryByText("Issue could not be logged. Check the wording and try again.")).toBeNull();
    // Saved here, it now waits for a sign-in, and says so; logged, it stays logged.
    expect(screen.getByText(logged ? ISSUE_LOGGED : ISSUE_WAITS_FOR_SIGN_IN)).toBeTruthy();
    expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(logged ? 0 : 1);
  });

  it("keeps an issue pressed twice on a board since left, when the device could not keep it for the first press and can for the second", async () => {
    const first = deferred<EventDayIssue>();
    const second = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(first.promise);
    api.createEventDayIssue.mockReturnValueOnce(second.promise);
    await openBoard();
    failDeviceWrites(true);
    logIssue();
    await pass(0);
    pressAgain();
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
    cleanup();
    await act(async () => { first.reject(noConnection()); await Promise.resolve(); });
    await pass(0);
    expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    failDeviceWrites(false);
    await act(async () => { second.reject(noConnection()); await Promise.resolve(); });
    await pass(0);
    expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
  });

  it("counts, within its ten seconds, an issue that a board left before it kept on the device after this one was opened", async () => {
    const first = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(first.promise);
    // The device cannot keep the issue before it is sent; by the time the send fails, it can.
    failDeviceWrites(true);
    renderPage();
    await screen.findByText("Issue report");
    logIssue();
    await settle();
    cleanup();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    renderPage();
    for (let tries = 0; tries < 50 && screen.queryByText("Issue report") === null; tries += 1) await pass(0);
    failDeviceWrites(false);
    await act(async () => { first.reject(noConnection()); await Promise.resolve(); });
    await pass(0);
    expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
    await pass(10_000);
    expect(screen.getByText("1 pending sync")).toBeTruthy();
  });

  describe("an issue called not saved keeps its id while its words stand in the form", () => {
    /** The server as it is: it holds each issue once, by its id, and answers a
     *  report sent again with the one it holds. Its first answer is lost. */
    function serverWhoseFirstAnswerIsLost(): ReadonlyMap<string, EventDayIssue> {
      const held = new Map<string, EventDayIssue>();
      let answers = 0;
      api.createEventDayIssue.mockImplementation((_eventId: string, sent: CreateEventDayIssueInput) => {
        const id = sent.id ?? `named-by-the-server-${String(held.size)}`;
        const issue = held.get(id) ?? { ...issueFixture(sent.title, sent.detail), id };
        held.set(id, issue);
        answers += 1;
        return answers === 1 ? Promise.reject(noConnection()) : Promise.resolve(issue);
      });
      return held;
    }

    it("logs it once when the server had taken it, its answer was lost, and it is pressed again as asked", async () => {
      const held = serverWhoseFirstAnswerIsLost();
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(11_500);
      expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
      expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
      expect(held.size).toBe(1);

      pressAgain();
      await pass(1_500);
      expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();
      expect(formWords()).toEqual(["", ""]);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      expect(held.size).toBe(1);

      await answerFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    });

    it("keeps it on the device when it is pressed again as asked and the device answers for the first press meanwhile", async () => {
      const second = deferred<EventDayIssue>();
      api.createEventDayIssue.mockRejectedValueOnce(noConnection());
      api.createEventDayIssue.mockReturnValueOnce(second.promise);
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(11_500);
      expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();

      // The device answers what it is asked now, and then what it was asked before.
      silenceDevice("nothing");
      pressAgain();
      await pass(0);
      await answerFromDevice();
      await pass(0);
      await act(async () => { second.reject(noConnection()); await Promise.resolve(); });
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      expect(screen.getByText("1 pending sync")).toBeTruthy();

      api.createEventDayIssue.mockReset();
      api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
      await comeOnline();
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    });

    it("leaves it for the next sync when it is pressed again as asked and the board is closed before that press is answered for", async () => {
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(11_500);
      expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
      pressAgain();
      await pass(1_500);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      cleanup();
      await pass(10_000);
      await answerFromDevice();
      await pass(0);
      expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["issue_create"]);
    });

    // A device can answer what it was asked later before what it was asked
    // first (test/device-store): a clearing asked for one press may be carried
    // out once the next press has said that the issue is saved here.
    async function savedByTheNextPressBeforeTheClearing(): Promise<void> {
      silenceDevice("nothing");
      pressAgain();
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(formWords()).toEqual(["", ""]);

      await answerFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      expect(screen.getByText("1 pending sync")).toBeTruthy();

      const { id } = api.createEventDayIssue.mock.calls[0]?.[1] as CreateEventDayIssueInput;
      api.createEventDayIssue.mockReset();
      api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
      await comeOnline();
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
      expect(api.createEventDayIssue).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ id }));
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    }

    it("leaves it on the device once the next press has saved it there, when what was to be cleared for the press called not saved is carried out only then", async () => {
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(11_500);
      expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
      // The device answers for that press, and is silent again when asked to clear it.
      await answerOldestFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      await savedByTheNextPressBeforeTheClearing();
    });

    it("leaves it on the device once the next press has saved it there, when what was to be cleared for a press the server refused is carried out only then", async () => {
      const first = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(first.promise);
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      logIssue();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      // The issue is refused, and the device is silent when asked to clear it.
      silenceDevice("writes");
      await act(async () => { first.reject(new ApiError(403, "Insufficient permissions", "FORBIDDEN")); await Promise.resolve(); });
      await pass(0);
      expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
      expect(stillSending()).toBe(false);
      await savedByTheNextPressBeforeTheClearing();
    });

    it("gives the same words an id of their own once the form has held others", async () => {
      const held = serverWhoseFirstAnswerIsLost();
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(11_500);
      expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();

      typeIssue("Lift unavailable", "Use the south stair.");
      pressAgain();
      await pass(1_500);
      expect(formWords()).toEqual(["", ""]);
      // Later the lift stops again: a report of its own, never answered with the first.
      logIssue();
      await pass(1_500);
      expect(formWords()).toEqual(["", ""]);
      expect([...held.values()].map((issue) => issue.detail)).toEqual(["Use the north stair.", "Use the south stair.", "Use the north stair."]);
    });

    it("gives the same words an id of their own when they are typed again after the issue was saved on this device", async () => {
      api.createEventDayIssue.mockRejectedValue(noConnection());
      await openBoard();
      silenceDevice("writes");
      logIssue();
      await pass(1_500);
      silenceDevice("nothing");
      pressAgain();
      await pass(0);
      expect(screen.getByText(ISSUE_SAVED_HERE)).toBeTruthy();
      expect(formWords()).toEqual(["", ""]);
      // Typed again while the first press still waits for the device, and pressed once it does not.
      typeIssue("Lift unavailable", "Use the north stair.");
      await pass(10_000);
      expect(stillSending()).toBe(false);
      pressAgain();
      await pass(0);
      const ids = api.createEventDayIssue.mock.calls.map((call) => (call[1] as CreateEventDayIssueInput).id);
      expect(ids).toHaveLength(3);
      expect(ids[1]).toBe(ids[0]);
      expect(ids[2]).toMatch(UUID);
      expect(ids[2]).not.toBe(ids[0]);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(2);
      expect(screen.getByText("2 pending sync")).toBeTruthy();
    });

    it.each([
      ["logged", ISSUE_LOGGED, 0],
      ["saved on this device", ISSUE_SAVED_HERE, 1],
    ] as const)("gives the same words an id of their own when they are typed again after the issue was %s, though its first press is still on its way", async (_end, said, rowsOfTheFirst) => {
      const first = deferred<EventDayIssue>();
      const again = deferred<EventDayIssue>();
      const issue = issueFixture("Lift unavailable", "Use the north stair.");
      const ends = (press: typeof first): Promise<void> => act(async () => {
        if (said === ISSUE_LOGGED) press.resolve(issue);
        else press.reject(noConnection());
        await Promise.resolve();
      });
      const ids = (): readonly (string | undefined)[] => api.createEventDayIssue.mock.calls.map((call) => (call[1] as CreateEventDayIssueInput).id);
      const second = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(first.promise);
      api.createEventDayIssue.mockReturnValueOnce(second.promise);
      api.createEventDayIssue.mockReturnValueOnce(again.promise);
      api.createEventDayIssue.mockResolvedValue(issue);
      await openBoard();
      logIssue();
      pressAgain();
      await pass(0);
      await ends(second);
      await pass(0);
      expect(screen.getByText(said)).toBeTruthy();
      expect(formWords()).toEqual(["", ""]);
      expect(ids()[1]).toBe(ids()[0]);

      // The lift stops again, and the same words are typed and pressed.
      logIssue();
      await pass(0);
      expect(ids()).toHaveLength(3);
      expect(ids()[2]).toMatch(UUID);
      expect(ids()[2]).not.toBe(ids()[0]);

      // The first press ends: the words in the form are the second report's, which
      // keeps its id too.
      await ends(first);
      await pass(0);
      expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
      pressAgain();
      await pass(0);
      expect(ids()).toHaveLength(4);
      expect(ids()[3]).toBe(ids()[2]);
      expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();
      expect(formWords()).toEqual(["", ""]);
      await act(async () => { again.resolve(issue); await Promise.resolve(); });
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(rowsOfTheFirst);
      expect(screen.getByText(rowsOfTheFirst === 0 ? "Synced" : "1 pending sync")).toBeTruthy();
    });
  });

  it("gives an issue's words back when the device never answers, in a browser without crypto.randomUUID", async () => {
    takeAwayRandomUuid();
    api.createEventDayIssue.mockRejectedValue(noConnection());
    await openBoard();
    silenceDevice("writes");
    logIssue();
    await pass(1_500);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(stillSending()).toBe(true);

    await pass(10_000);
    expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
    expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
    expect(stillSending()).toBe(false);
  });

  it("gives an issue's words back when the device failed to keep it once and never answers the second try", async () => {
    const sending = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(sending.promise);
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    await openBoard();
    failDeviceWrites(true);
    logIssue();
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);

    // The device has said it could not keep it. The send fails too, and by then
    // the device no longer answers.
    failDeviceWrites(false);
    silenceDevice("writes");
    await act(async () => { sending.reject(noConnection()); await Promise.resolve(); });
    await pass(9_000);
    expect(stillSending()).toBe(true);
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
    // What it is asked from here on it answers at once; the second try stays out.
    silenceDevice("nothing");

    await pass(1_500);
    expect(screen.getByText(ISSUE_NOT_SAVED_HERE)).toBeTruthy();
    expect(screen.queryByText(ISSUE_SAVED_HERE)).toBeNull();
    expect(formWords()).toEqual(["Lift unavailable", "Use the north stair."]);
    expect(stillSending()).toBe(false);

    // What the device keeps after that is cleared, and no sync sends it.
    await answerFromDevice();
    await pass(0);
    expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
  });

  it("leaves an issue the device was slow to keep for the next sync when the board was closed before it was called not saved", async () => {
    api.createEventDayIssue.mockRejectedValue(noConnection());
    await openBoard();
    silenceDevice("writes");
    logIssue();
    await pass(1_500);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    cleanup();
    await pass(10_000);
    await answerFromDevice();
    await pass(0);
    // Nobody was told it was not saved: it is still there to send.
    expect(await listPendingEventDayOps()).toEqual([expect.objectContaining({
      kind: "issue_create", input: { title: "Lift unavailable", detail: "Use the north stair.", severity: "attention" },
    })]);
  });

  it("sends an issue once, after the device has kept it, when the device is slow but answers in time", async () => {
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    await openBoard();
    silenceDevice("writes");
    logIssue();
    await pass(400);
    // On the device before it is sent, as with any store that answers.
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    await answerFromDevice();
    await pass(0);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(screen.getByText(ISSUE_LOGGED)).toBeTruthy();

    await pass(30_000);
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
  });
});

describe("the board sends what waits when it opens", () => {
  it("sends an issue and a task status an earlier visit left queued, with no tap and no reconnect", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, { title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" }, FIRST);
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-on-an-earlier-visit" }, FIRST);
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    api.updateOpsTaskStatus.mockResolvedValue(task("done"));
    renderPage();

    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(1); });
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(await screen.findByText("Synced")).toBeTruthy();
  });

  it("never says synced before the device has answered, nor of a device that could not be read", async () => {
    silenceDevice("everything");
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    expect(screen.getByText("Checking this device…")).toBeTruthy();
    expect(screen.queryByText("Synced")).toBeNull();

    failUnansweredDevice();
    const label = await screen.findByText("This device could not be read");
    expect(label.getAttribute("data-pending")).toBe("true");
    expect(screen.queryByText("Synced")).toBeNull();

    // Read at last, it says what it holds.
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    expect(await screen.findByText("Synced")).toBeTruthy();
  });

  it("starts no sync when nothing of the board's own waits", async () => {
    await enqueueEventDayObservation(VENUE_ID, {
      bookingId: "00000000-0000-4000-8000-00000000b001", kind: "doors-open",
      observedAt: NOW, idempotencyKey: "00000000-0000-4000-8000-00000000c001",
    });
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    await settle();

    // One read of the board, for the page itself: a sync would have read it again.
    expect(api.getEventDayOpsBoard).toHaveBeenCalledTimes(1);
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["observation_record"]);
  });
});

describe("the board sends what waits again by itself", () => {
  /** From here on the board's clocks are run through by `pass`, its regular ones too. */
  function runClocksByHand(): void {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  }

  function serverTrouble(): ApiError {
    return new ApiError(503, "The service is restarting.", "SERVICE_UNAVAILABLE");
  }

  it("sends an issue the server could not take for a moment, with no tap and no reconnect, and once only", async () => {
    api.createEventDayIssue.mockRejectedValue(serverTrouble());
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    runClocksByHand();
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await pass(0);
    await pass(10_000);
    expect(screen.getByText("1 pending sync")).toBeTruthy();
    const before = api.createEventDayIssue.mock.calls.length;

    // Still in trouble at the first try: it goes on waiting, and is tried again.
    await pass(30_000);
    expect(api.createEventDayIssue.mock.calls.length).toBe(before + 1);
    expect(screen.getByText("1 pending sync")).toBeTruthy();

    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    await pass(30_000);
    expect(api.createEventDayIssue.mock.calls.length).toBe(before + 2);
    // The same report each time, so the server makes one issue of it.
    expect(new Set(api.createEventDayIssue.mock.calls.map((call) => (call[1] as CreateEventDayIssueInput).id)).size).toBe(1);
    expect(await listPendingEventDayOps()).toEqual([]);
    expect(screen.getByText("Synced")).toBeTruthy();

    await pass(60_000);
    expect(api.createEventDayIssue.mock.calls.length).toBe(before + 2);
  });

  it("never tries a colleague's change in someone else's name, and sends it, once, when they are back", async () => {
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-on-an-earlier-visit" }, FIRST);
    api.updateOpsTaskStatus.mockResolvedValue(task("done"));
    signInAs("00000000-0000-4000-8000-0000000000b2", "Second Hallkeeper");
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    runClocksByHand();
    await pass(90_000);
    expect(api.updateOpsTaskStatus).not.toHaveBeenCalled();
    // Nothing of theirs waits, so nothing is counted as theirs.
    expect(screen.getByText("Synced")).toBeTruthy();
    expect((await listPendingEventDayOps()).map((op) => op.authorUserId)).toEqual([FIRST.authorUserId]);

    act(() => { signInAs(FIRST.authorUserId, FIRST.authorName); });
    await pass(10_000);
    await pass(30_000);
    expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(1);
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("leaves what waits to the reconnect while the device says it is offline", async () => {
    const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    try {
      await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-on-an-earlier-visit" }, FIRST);
      api.updateOpsTaskStatus.mockRejectedValue(noConnection());
      runClocksByHand();
      renderPage();
      for (let tries = 0; tries < 50 && api.updateOpsTaskStatus.mock.calls.length === 0; tries += 1) await pass(0);
      const asItOpened = api.updateOpsTaskStatus.mock.calls.length;
      await pass(90_000);
      expect(api.updateOpsTaskStatus.mock.calls.length).toBe(asItOpened);

      online.mockReturnValue(true);
      api.updateOpsTaskStatus.mockResolvedValue(task("done"));
      await pass(30_000);
      expect(await listPendingEventDayOps()).toEqual([]);
    } finally {
      online.mockRestore();
    }
  });
});

// A request can hang for minutes on a hall's connection. The changes behind it
// wait for nobody, and used to wait for it all the same.
describe("a send that hangs does not hold up the changes behind it", () => {
  const sync = (): HTMLElement => screen.getByRole("button", { name: "Sync pending event-day changes" });
  const sent = (): readonly string[] => api.createEventDayIssue.mock.calls.map((call) => (call[1] as CreateEventDayIssueInput).title);
  const waiting = async (): Promise<readonly string[]> => (await listPendingEventDayOps()).map((op) => (op.kind === "issue_create" ? op.input.title : op.kind));

  it("sends the ones behind an issue whose answer does not come, and settles that one by its own answer", async () => {
    for (const title of ["First", "Second"]) {
      await enqueueEventDayIssueCreate(EVENT_ID, { title, detail: "Left by an earlier visit.", severity: "attention" }, FIRST);
    }
    const hung = deferred<EventDayIssue>();
    api.createEventDayIssue.mockImplementation((_eventId: string, input: CreateEventDayIssueInput) => (input.title === "First"
      ? hung.promise : Promise.resolve(issueFixture(input.title, input.detail))));
    runWaitsByHand();
    renderPage();
    for (let tries = 0; tries < 50 && sent().length === 0; tries += 1) await pass(0);
    expect(sent()).toEqual(["First"]);
    await pass(9_000);
    expect(sent()).toEqual(["First"]);

    await pass(1_500);
    expect(sent()).toEqual(["First", "Second"]);
    expect(await waiting()).toEqual(["First"]);
    expect(screen.getByText("1 pending sync")).toBeTruthy();
    expect(sync().getAttribute("aria-busy")).toBe("false");

    // Another sync leaves it to the answer it still waits for.
    fireEvent.click(sync());
    await pass(0);
    expect(sent()).toEqual(["First", "Second"]);

    await act(async () => { hung.resolve(issueFixture("First", "Left by an earlier visit.")); await Promise.resolve(); });
    await pass(0);
    expect(await waiting()).toEqual([]);
    expect(screen.getByText("Synced")).toBeTruthy();
  });

  it("sends an issue again at the next sync once its hung request has failed", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, { title: "First", detail: "Left by an earlier visit.", severity: "attention" }, FIRST);
    const hung = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(hung.promise);
    api.createEventDayIssue.mockResolvedValue(issueFixture("First", "Left by an earlier visit."));
    runWaitsByHand();
    renderPage();
    for (let tries = 0; tries < 50 && sent().length === 0; tries += 1) await pass(0);
    await pass(10_500);
    await act(async () => { hung.reject(noConnection()); await Promise.resolve(); });
    await pass(0);
    expect(await waiting()).toEqual(["First"]);
    expect(screen.getByText("1 pending sync")).toBeTruthy();

    fireEvent.click(sync());
    await pass(0);
    expect(sent()).toEqual(["First", "First"]);
    expect(await waiting()).toEqual([]);
  });

  it("ends a sync whose reading of the board hangs, so that what is kept meanwhile can still be sent, and shows that reading when it comes", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, { title: "First", detail: "Left by an earlier visit.", severity: "attention" }, FIRST);
    api.createEventDayIssue.mockImplementation((_eventId: string, input: CreateEventDayIssueInput) => Promise.resolve(issueFixture(input.title, input.detail)));
    const hung = deferred<EventDayOpsBoard>();
    // The board as the page opens; every reading after that hangs.
    api.getEventDayOpsBoard.mockReset();
    api.getEventDayOpsBoard.mockResolvedValueOnce(boardFixture()).mockReturnValue(hung.promise);
    runWaitsByHand();
    renderPage();
    for (let tries = 0; tries < 50 && sent().length === 0; tries += 1) await pass(0);
    expect(sent()).toEqual(["First"]);
    await pass(9_000);
    expect(sync().getAttribute("aria-busy")).toBe("true");
    await pass(1_500);
    expect(sync().getAttribute("aria-busy")).toBe("false");

    await enqueueEventDayIssueCreate(EVENT_ID, { title: "Second", detail: "Kept while the reading hung.", severity: "attention" }, FIRST);
    fireEvent.click(sync());
    await pass(0);
    expect(sent()).toEqual(["First", "Second"]);

    await act(async () => { hung.resolve({ ...boardFixture(), issues: [issueFixture("First", "Left by an earlier visit.")] }); await Promise.resolve(); });
    await pass(0);
    expect(screen.getByRole("heading", { name: "First" })).toBeTruthy();
  });

  it("reads the board again once an answer has come that a sync had gone on without", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, { title: "First", detail: "Left by an earlier visit.", severity: "attention" }, FIRST);
    const hung = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(hung.promise);
    runWaitsByHand();
    renderPage();
    for (let tries = 0; tries < 50 && sent().length === 0; tries += 1) await pass(0);
    await pass(10_500);
    const logged = issueFixture("First", "Left by an earlier visit.");
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [logged] });
    expect(screen.queryByRole("heading", { name: "First" })).toBeNull();
    await act(async () => { hung.resolve(logged); await Promise.resolve(); });
    await pass(0);
    expect(screen.getByRole("heading", { name: "First" })).toBeTruthy();
  });
});

describe("the count of open issues says only what is known", () => {
  /** A report kept here whose answer never came: the server may hold it under the same id. */
  const kept = async (): Promise<string> => {
    const id = "00000000-0000-4000-8000-0000000030aa";
    await enqueueEventDayIssueCreate(EVENT_ID, { id, title: "Lift unavailable", detail: "Use the north stair.", severity: "attention" }, FIRST);
    return id;
  };

  it("does not count a report again that the board already shows, though its row still waits here", async () => {
    const id = await kept();
    api.createEventDayIssue.mockRejectedValue(noConnection());
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [{ ...issueFixture("Lift unavailable", "Use the north stair."), id }] });
    renderPage();
    expect(await screen.findByText("1 pending sync")).toBeTruthy();
    expect(screen.getByText("1 open issue.")).toBeTruthy();
    expect(screen.queryByText(/more on this device/u)).toBeNull();
  });

  it("does not say that no issue is open while a report the board shows as resolved still waits here, nor count it as open", async () => {
    const id = await kept();
    api.createEventDayIssue.mockRejectedValue(noConnection());
    api.getEventDayOpsBoard.mockResolvedValue({
      ...boardFixture(), issues: [{ ...issueFixture("Lift unavailable", "Use the north stair."), id, status: "resolved", resolvedAt: NOW }],
    });
    renderPage();
    expect(await screen.findByText("1 pending sync")).toBeTruthy();
    expect(screen.getByText("No open issues.")).toBeTruthy();
  });

  it("reads the board once more when no answer came about a report, since the server may have it", async () => {
    api.createEventDayIssue.mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    api.getEventDayOpsBoard.mockImplementation(() => {
      const [, input] = api.createEventDayIssue.mock.calls[0] as [string, CreateEventDayIssueInput];
      return Promise.resolve({ ...boardFixture(), issues: [{ ...issueFixture(input.title, input.detail), id: input.id }] });
    });
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    expect(await screen.findByText(ISSUE_SAVED_HERE)).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Lift unavailable" })).toBeTruthy();
    expect(screen.getByText("1 open issue.")).toBeTruthy();
  });

  it("does not say that no issue is open before the device has answered, nor of a device that could not be read", async () => {
    silenceDevice("everything");
    renderPage();
    await screen.findByText("Issue report");
    expect(screen.getByText("Checking this device…")).toBeTruthy();
    expect(screen.queryByText(/^No open issues/u)).toBeNull();

    await act(async () => { failUnansweredDevice(); await Promise.resolve(); });
    expect(await screen.findByText("This device could not be read")).toBeTruthy();
    expect(screen.queryByText(/^No open issues/u)).toBeNull();
    expect(screen.getByText("The venue has no open issue on record. This device could not be read, so a report may still be waiting on it.")).toBeTruthy();
  });
});

// The server refuses the person, not the report: the words are kept for the
// next sign-in, as a queued issue meeting a 401 is.
describe("an issue pressed after the session has ended is kept for the next sign-in", () => {
  it("clears the form, counts it, asks for a sign-in, and sends it under the same id once the server takes it", async () => {
    api.createEventDayIssue.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

    expect(await screen.findByText(ISSUE_WAITS_FOR_SIGN_IN)).toBeTruthy();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "");
    expect(await screen.findByText("1 pending sync")).toBeTruthy();
    expect(screen.getByText(SIGN_IN_AGAIN)).toBeTruthy();
    const { id } = api.createEventDayIssue.mock.calls[0]?.[1] as CreateEventDayIssueInput;

    api.createEventDayIssue.mockReset();
    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift unavailable", "Use the north stair."));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(async () => { expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]); });
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(api.createEventDayIssue).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ id, title: "Lift unavailable" }));
    expect(await screen.findByText("Synced")).toBeTruthy();
    expect(screen.queryByText(ISSUE_WAITS_FOR_SIGN_IN)).toBeNull();
  });

  it("gives the words back, and never says saved, on a device that keeps nothing", async () => {
    setDeviceKeepsWork(false);
    api.createEventDayIssue.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    renderPage();
    await screen.findByText("Issue report");
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

    // To try again would be refused again: the reason is said, and what to do with the words first.
    expect(await screen.findByText("Issue not logged: your session has ended, and this device could not keep it. Copy your words before you sign in again.")).toBeTruthy();
    expect(screen.queryByText(ISSUE_NOT_SAVED_HERE)).toBeNull();
    expect(screen.queryByText(ISSUE_WAITS_FOR_SIGN_IN)).toBeNull();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Lift unavailable");
  });
});

// The board is several screens long on a phone. What became of a press used to
// be said at its top, out of sight of the press, and to no screen reader.
describe("what became of a press is said where it was pressed", () => {
  /** The status region that holds a sentence, and that was in the page, empty, before it. */
  function regionIn(where: Element | null | undefined): HTMLElement {
    const region = where?.querySelector<HTMLElement>(":scope > .event-day-said");
    if (region === null || region === undefined) throw new Error("There is no place for it to be said.");
    expect(region.getAttribute("role")).toBe("status");
    expect(region.textContent).toBe("");
    return region;
  }

  it("says in the form that an issue is saved on this device", async () => {
    api.createEventDayIssue.mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Issue report");
    const region = regionIn(screen.getByLabelText("Title").closest("form"));
    typeIssue("Lift unavailable", "Use the north stair.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    expect(await screen.findByText(ISSUE_SAVED_HERE)).toBe(region);
  });

  it("says on the task that its status could not be saved", async () => {
    setDeviceKeepsWork(false);
    api.updateOpsTaskStatus.mockRejectedValue(noConnection());
    renderPage();
    const region = regionIn((await screen.findByText("Set 12 x Round Table")).closest("article"));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText(TASK_NOT_SAVED_HERE)).toBe(region);
  });

  it("says it on the task too of a press held back behind one still on its way", async () => {
    setDeviceKeepsWork(false);
    api.updateOpsTaskStatus.mockReturnValue(new Promise(() => undefined));
    renderPage();
    const region = regionIn((await screen.findByText("Set 12 x Round Table")).closest("article"));
    // Start and Done are on their way. Start again, which the first may have left on the server, waits on the device.
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText(TASK_NOT_SAVED_HERE)).toBe(region);
    expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(2);
  });

  it("says of a press held back, once the device has it, that it goes after the one before it, and stops once the server has answered for it", async () => {
    const first = deferred<OpsTask>();
    const second = deferred<OpsTask>();
    api.updateOpsTaskStatus.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockResolvedValue({ ...task("in_progress"), updatedAt: "2026-06-12T09:05:00.000Z" });
    renderPage();
    const region = regionIn((await screen.findByText("Set 12 x Round Table")).closest("article"));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText(TASK_GOES_NEXT)).toBe(region);

    await act(async () => {
      first.resolve({ ...task("in_progress"), updatedAt: "2026-06-12T09:01:00.000Z" });
      second.resolve({ ...task("done"), updatedAt: "2026-06-12T09:02:00.000Z" });
      await Promise.resolve();
    });
    await waitFor(() => { expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(screen.queryByText(TASK_GOES_NEXT)).toBeNull(); });
  });

  it("keeps what it says of a press while the answer that comes is an earlier one's", async () => {
    await enqueueEventDayTaskStatus(TASK_ID, { status: "in_progress", idempotencyKey: "left-by-an-earlier-visit" }, FIRST, NOW);
    const replayed = deferred<OpsTask>();
    api.updateOpsTaskStatus.mockReturnValueOnce(replayed.promise).mockRejectedValueOnce(noConnection()).mockReturnValue(new Promise(() => undefined));
    renderPage();
    await waitFor(() => { expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(1); });
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    expect(await screen.findByText(TASK_SAVED_HERE)).toBeTruthy();

    await act(async () => { replayed.resolve({ ...task("in_progress"), updatedAt: "2026-06-12T09:01:00.000Z" }); await Promise.resolve(); });
    await settle();
    expect(screen.getByText(TASK_SAVED_HERE)).toBeTruthy();
    expect((await listPendingEventDayOps()).map((op) => (op.kind === "task_status" ? op.input.status : op.kind))).toEqual(["done"]);
  });

  it("takes the words of an earlier press away as the next one is made, so that they are never read as its answer", async () => {
    const issue = issueFixture("Lift unavailable", "Use the north stair.");
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [issue] });
    const refused = new ApiError(403, "Forbidden", "FORBIDDEN");
    const presses: readonly (readonly [string, () => void])[] = [
      ["Task not updated: your account cannot change this event's tasks. Ask a colleague who can.", () => { fireEvent.click(screen.getByRole("button", { name: "Done" })); }],
      ["That issue change could not be saved. Try again.", () => { fireEvent.click(screen.getByRole("button", { name: "Close" })); }],
      [ISSUE_NOT_LOGGED, () => {
        typeIssue("Lift unavailable", "Use the north stair.");
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
      }],
    ];
    renderPage();
    await screen.findByRole("heading", { name: "Lift unavailable" });
    // Each is refused, then pressed again with no answer yet: the refusal of the first must not stand beside the second.
    for (const [said, press] of presses) {
      for (const call of [api.updateOpsTaskStatus, api.updateEventDayIssue, api.createEventDayIssue]) call.mockRejectedValue(refused);
      press();
      const region = await screen.findByText(said);
      for (const call of [api.updateOpsTaskStatus, api.updateEventDayIssue, api.createEventDayIssue]) call.mockReturnValue(new Promise(() => undefined));
      press();
      await waitFor(() => { expect(region.textContent).toBe(""); });
      await settle();
      expect(region.textContent).toBe("");
      cleanup();
      renderPage();
      await screen.findByRole("heading", { name: "Lift unavailable" });
    }
  });

  const TASK_NOT_YOURS = "Task not updated: your account cannot change this event's tasks. Ask a colleague who can.";
  const forbidden = (): ApiError => new ApiError(403, "Insufficient permissions", "FORBIDDEN");
  const started = (): OpsTask => ({ ...task("in_progress"), updatedAt: "2026-06-12T09:01:00.000Z" });
  const LIFT = ["Lift unavailable", "Use the north stair."] as const;
  const SPILL = ["Spill at the bar", "Mop needed by the east door."] as const;
  /** Types a report and presses it, and waits until it is on its way. */
  async function report([title, detail]: readonly [string, string]): Promise<void> {
    const sent = api.createEventDayIssue.mock.calls.length;
    typeIssue(title, detail);
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(sent + 1); });
  }
  const inForm = (): readonly string[] => [screen.getByLabelText<HTMLInputElement>("Title").value, screen.getByLabelText<HTMLTextAreaElement>("Detail").value];
  /** What the form says: a text for each report, and between two of them a gap. */
  const textsInForm = (): readonly Node[] => [...(screen.getByLabelText("Title").closest("form")?.querySelector(".event-day-said")?.childNodes ?? [])].filter((one) => one.nodeType === Node.TEXT_NODE);
  const saidInForm = (): readonly (string | null)[] => textsInForm().map((one) => one.textContent);
  /** Everything is on the screen from here on, as on a tall one. Gives what is brought into view. */
  function watchTheScreen(): ReturnType<typeof vi.fn> {
    const shown = vi.fn();
    const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    HTMLElement.prototype.scrollIntoView = function show(this: HTMLElement): void { shown(this); };
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 100, 300, 200));
    onTestFinished(() => {
      rect.mockRestore();
      if (scrollIntoView === undefined) Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      else Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollIntoView);
    });
    return shown;
  }

  it("leaves what it says of the last press standing, and the page where it is, when an earlier one made elsewhere is answered after it", async () => {
    const shown = watchTheScreen();
    const early = deferred<OpsTask>();
    const slow = deferred<EventDayIssue>();
    api.updateOpsTaskStatus.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
    api.createEventDayIssue.mockRejectedValueOnce(forbidden()).mockReturnValueOnce(slow.promise);
    renderPage();
    const onTask = regionIn((await screen.findByText("Set 12 x Round Table")).closest("article"));
    const inTheForm = regionIn(screen.getByLabelText("Title").closest("form"));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await report(LIFT);
    await waitFor(() => { expect(inTheForm.textContent).toBe(ISSUE_NOT_LOGGED); });
    await waitFor(() => { expect(shown.mock.calls).toEqual([[inTheForm]]); });

    await act(async () => { early.resolve(started()); await Promise.resolve(); });
    await waitFor(() => { expect(onTask.textContent).toBe("Task status updated."); });
    await settle();
    expect(inTheForm.textContent).toBe(ISSUE_NOT_LOGGED);
    expect(shown).toHaveBeenCalledTimes(1);

    // And the other way about. Both go as the next press is made, wherever that is.
    await report(LIFT);
    expect([onTask.textContent, inTheForm.textContent]).toEqual(["", ""]);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => { expect(onTask.textContent).toBe(TASK_NOT_YOURS); });
    await waitFor(() => { expect(shown.mock.calls).toEqual([[inTheForm], [onTask]]); });
    await act(async () => { slow.resolve(issueFixture(...LIFT)); await Promise.resolve(); });
    await waitFor(() => { expect(inTheForm.textContent).toBe(ISSUE_LOGGED); });
    await settle();
    expect(onTask.textContent).toBe(TASK_NOT_YOURS);
    expect(shown).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the server refused it", ISSUE_NOT_LOGGED, forbidden(), true],
    ["it could be neither sent nor kept on this device", ISSUE_NOT_SAVED_HERE, noConnection(), false],
  ] as const)("keeps saying that a report is not logged, when %s, until the form itself is pressed again", async (_why, words, failure, deviceKeeps) => {
    setDeviceKeepsWork(deviceKeeps);
    api.updateOpsTaskStatus.mockResolvedValue(started());
    api.createEventDayIssue.mockRejectedValueOnce(failure).mockReturnValue(new Promise(() => undefined));
    renderPage();
    const onTask = regionIn((await screen.findByText("Set 12 x Round Table")).closest("article"));
    await report(LIFT);
    await waitFor(() => { expect(saidInForm()).toEqual([words]); });
    // Somebody further up the board, who has not read it, goes on there.
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => { expect(onTask.textContent).toBe("Task status updated."); });
    expect(saidInForm()).toEqual([words]);
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    expect(saidInForm()).toEqual([]);
  });

  it("does not move the page for what was said in a row before, when the row is drawn anew in the other list", async () => {
    const shown = watchTheScreen();
    const issue = issueFixture(...LIFT);
    const taken: EventDayIssue = { ...issue, status: "in_progress", assignedTo: FIRST.authorUserId, updatedAt: "2026-06-12T09:01:00.000Z" };
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [issue] });
    api.updateEventDayIssue.mockResolvedValue(taken);
    renderPage();
    const row = (await screen.findByText("Lift unavailable")).closest("li");
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [taken] });
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Take it" }));
    const words = await screen.findByText("Issue assigned to you.");
    await waitFor(() => { expect(shown.mock.calls).toEqual([[words]]); });

    // A colleague resolves it on another device.
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [{ ...taken, status: "resolved", resolvedAt: NOW, updatedAt: "2026-06-12T09:02:00.000Z" }] });
    act(() => { window.dispatchEvent(new Event("online")); });
    await screen.findByRole("heading", { name: "Resolved" });
    expect(screen.getByText("Issue assigned to you.")).not.toBe(words);
    await settle();
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it("leaves what it says of the last press on a task standing when an earlier one on it is answered after it", async () => {
    const early = deferred<OpsTask>();
    api.updateOpsTaskStatus.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
    renderPage();
    const region = regionIn((await screen.findByText("Set 12 x Round Table")).closest("article"));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => { expect(region.textContent).toBe(TASK_NOT_YOURS); });
    await act(async () => { early.resolve(started()); await Promise.resolve(); });
    await waitFor(() => { expect(shownStatus()).toBe("In progress"); });
    await settle();
    expect(region.textContent).toBe(TASK_NOT_YOURS);
  });

  it("never reads the answer to one report as another's: the last one's stands, and one answered after it is named", async () => {
    const early = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
    renderPage();
    await screen.findByText("Issue report");
    await report(LIFT);
    await report(SPILL);
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED]); });
    await act(async () => { early.resolve(issueFixture(...LIFT)); await Promise.resolve(); });
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED, LIFT_LOGGED]); });
    // The one that was refused is the one in the form, to be put right.
    expect(inForm()).toEqual(SPILL);
  });

  it("names the earlier of two reports though the later one has left the form empty", async () => {
    const early = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(early.promise).mockResolvedValue(issueFixture(...SPILL));
    renderPage();
    await screen.findByText("Issue report");
    await report(LIFT);
    await report(SPILL);
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_LOGGED]); });
    expect(inForm()).toEqual(["", ""]);
    await act(async () => { early.resolve(issueFixture(...LIFT)); await Promise.resolve(); });
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_LOGGED, LIFT_LOGGED]); });
    // As the next one is begun, "Issue" would be read of that one.
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "C" } });
    expect(saidInForm()).toEqual([LIFT_LOGGED]);
  });

  it.each([
    ["was logged", ISSUE_LOGGED, null],
    ["waits on this device", ISSUE_SAVED_HERE, noConnection()],
  ] as const)("says no more that an issue %s once the next one is begun in the form, which it would be read of", async (_what, words, failure) => {
    if (failure === null) api.createEventDayIssue.mockResolvedValue(issueFixture(...LIFT));
    else api.createEventDayIssue.mockRejectedValue(failure);
    renderPage();
    await screen.findByText("Issue report");
    await report(LIFT);
    await waitFor(() => { expect(saidInForm()).toEqual([words]); });
    await settle();
    expect(saidInForm()).toEqual([words]);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "S" } });
    expect(saidInForm()).toEqual([]);
  });

  it("says that a report is not logged while its words are put right, and no more once the form is emptied", async () => {
    api.createEventDayIssue.mockRejectedValue(forbidden());
    renderPage();
    await screen.findByText("Issue report");
    await report(LIFT);
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED]); });
    typeIssue("Lift out of order", LIFT[1]);
    expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED]);
    typeIssue("", "");
    expect(saidInForm()).toEqual([]);
  });

  it.each([
    ["which logs it", true, ISSUE_LOGGED, ["", ""]],
    ["which refuses it too", false, ISSUE_NOT_LOGGED, LIFT],
  ] as const)("waits for the last answer to a report pressed twice before it says what became of it: %s", async (_what, logged, words, left) => {
    const first = deferred<EventDayIssue>();
    const second = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderPage();
    await screen.findByText("Issue report");
    await report(LIFT);
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(2); });
    await act(async () => { first.reject(forbidden()); await Promise.resolve(); });
    await settle();
    expect(saidInForm()).toEqual([]);
    expect(screen.getByRole("button", { name: /Log issue/u }).getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      if (logged) second.resolve(issueFixture(...LIFT));
      else second.reject(forbidden());
      await Promise.resolve();
    });
    await waitFor(() => { expect(saidInForm()).toEqual([words]); });
    expect(inForm()).toEqual(left);
  });

  it("does not have what it says of one report read out again as what it says of another goes", async () => {
    const early = deferred<EventDayIssue>();
    const late = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(early.promise).mockReturnValueOnce(late.promise).mockResolvedValue(issueFixture(...LIFT));
    renderPage();
    await screen.findByText("Issue report");
    await report(LIFT);
    await report(SPILL);
    await act(async () => { early.reject(noConnection()); await Promise.resolve(); });
    await waitFor(() => { expect(saidInForm()).toEqual([LIFT_SAVED_HERE]); });
    await act(async () => { late.reject(forbidden()); await Promise.resolve(); });
    await waitFor(() => { expect(saidInForm()).toEqual([LIFT_SAVED_HERE, ISSUE_NOT_LOGGED]); });
    const ofTheLast = textsInForm()[1];
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED]); });
    // The very text that stood there, in a line that is not read whole: a screen reader has nothing new to say.
    expect(textsInForm()[0]).toBe(ofTheLast);
    expect(ofTheLast?.parentElement?.getAttribute("aria-atomic")).toBe("false");
  });

  it("names a report that waits here beside what it says of the last one, and stops once the server has answered for it", async () => {
    const early = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
    renderPage();
    await screen.findByText("Issue report");
    await report(LIFT);
    await report(SPILL);
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED]); });
    await act(async () => { early.reject(noConnection()); await Promise.resolve(); });
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED, LIFT_SAVED_HERE]); });

    api.createEventDayIssue.mockResolvedValue(issueFixture(...LIFT));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED]); });
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("names a report that could be neither sent nor kept once its words have left the form, beside the next one's", async () => {
    setDeviceKeepsWork(false);
    const early = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Issue report");
    await report(LIFT);
    await report(SPILL);
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_SAVED_HERE]); });
    await act(async () => { early.reject(noConnection()); await Promise.resolve(); });
    await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_SAVED_HERE, "“Lift unavailable” could not be saved on this device. Please write it again."]); });
    expect(inForm()).toEqual(SPILL);
  });

  // The owner's rule (5 December 2026) for a report sent as it is pressed: in
  // the form its words are there to be put right; once they have left it,
  // nothing else would hold them.
  describe("a report refused once its words have left the form is kept, and named with Copy and Discard", () => {
    const LINE = "Issue “Lift unavailable” was not accepted";
    const SEE_THE_TOP = "“Lift unavailable” could not be logged: see the top of this page.";
    async function refuse(early: { readonly reject: (reason: unknown) => void }): Promise<void> {
      await act(async () => { early.reject(forbidden()); await Promise.resolve(); });
    }
    async function expectNamed(): Promise<void> {
      const line = await screen.findByRole("group", { name: LINE });
      expect(within(line).getByRole("button", { name: /^Copy/u })).toBeTruthy();
      expect(within(line).getByRole("button", { name: /^Discard/u })).toBeTruthy();
      expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
    }

    it("when another has been pressed since", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise).mockResolvedValueOnce(issueFixture(...SPILL)).mockRejectedValue(forbidden());
      renderPage();
      await screen.findByText("Issue report");
      await report(LIFT);
      await report(SPILL);
      await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_LOGGED]); });
      await refuse(early);
      await expectNamed();
      await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_LOGGED, SEE_THE_TOP]); });
      // Each was sent once: what the server has refused for good is not asked again.
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      // Discarded up there, it is no longer pointed to.
      fireEvent.click(screen.getByRole("button", { name: "Discard: Issue “Lift unavailable”" }));
      await waitFor(() => { expect(screen.queryByRole("group", { name: LINE })).toBeNull(); });
      expect(saidInForm()).toEqual([ISSUE_LOGGED]);
    });

    it("when it was only typed over", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
      renderPage();
      await screen.findByText("Issue report");
      await report(LIFT);
      typeIssue(...SPILL);
      await refuse(early);
      await expectNamed();
      await waitFor(() => { expect(saidInForm()).toEqual([SEE_THE_TOP]); });
      expect(inForm()).toEqual(SPILL);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    });

    it("when its board was closed: the next one names it", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
      renderPage();
      await screen.findByText("Issue report");
      await report(LIFT);
      cleanup();
      await refuse(early);
      await settle();
      renderPage();
      await expectNamed();
      // By the board that was closed: this one has not sent it again.
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    });

    it("when the form has taken its words to another event's board, where they stay", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
      const board = boardFixture();
      const elsewhere = "00000000-0000-4000-8000-0000000030fd";
      const other: EventDayOpsBoard = { ...board, event: { ...board.event, id: elsewhere }, handoffPack: null, sourceStatus: "missing_handoff" };
      api.getEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === elsewhere ? other : board));
      render(
        <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
          <Link to={`/ops/events/${elsewhere}`}>The other event’s board</Link>
          <Routes><Route path="/ops/events/:eventId" element={<EventDayOpsPage />} /></Routes>
        </MemoryRouter>,
      );
      await screen.findByText("Issue report");
      await report(LIFT);
      fireEvent.click(screen.getByRole("link", { name: "The other event’s board" }));
      await screen.findByText("No handoff pack linked");
      await refuse(early);
      await expectNamed();
      await settle();
      expect(inForm()).toEqual(LIFT);
      expect(saidInForm()).toEqual([]);
    });

    it("but waits as any change does when the device could not set it aside, until a sync has", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
      renderPage();
      await screen.findByText("Issue report");
      await report(LIFT);
      typeIssue(...SPILL);
      failStoreWrites(REFUSED_STORE, true);
      await refuse(early);
      await waitFor(() => { expect(saidInForm()).toEqual([LIFT_SAVED_HERE]); });
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      expect(screen.queryByRole("group", { name: LINE })).toBeNull();

      failStoreWrites(REFUSED_STORE, false);
      act(() => { window.dispatchEvent(new Event("online")); });
      await expectNamed();
      await waitFor(() => { expect(saidInForm()).toEqual([]); });
    });

    it("but waits as any change does while the device does not say that it set it aside; then it is at the top before the form says so", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
      renderPage();
      await screen.findByText("Issue report");
      await report(LIFT);
      typeIssue(...SPILL);
      await settle();
      runWaitsByHand();
      silenceDevice("everything");
      await refuse(early);
      await pass(9_000);
      expect(saidInForm()).toEqual([]);
      await pass(1_500);
      expect(saidInForm()).toEqual([LIFT_SAVED_HERE]);
      expect(screen.getByRole("button", { name: /Log issue/u }).getAttribute("aria-busy")).toBe("false");

      // It answers at last, one thing at a time. What comes in at the top would push the form's words off a phone's screen.
      for (let asked = 0; asked < 60 && !saidInForm().includes(SEE_THE_TOP); asked += 1) {
        await answerOldestFromDevice();
        await pass(0);
        if (saidInForm().includes(SEE_THE_TOP)) expect(screen.queryByRole("group", { name: LINE })).not.toBeNull();
      }
      expect(saidInForm()).toEqual([SEE_THE_TOP]);
      await answerFromDevice();
      await pass(0);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    });

    describe("but while a second press of it is on its way, that one decides", () => {
      type Press = ReturnType<typeof deferred<EventDayIssue>>;
      /** Pressed twice, and typed over. */
      async function pressedTwice(): Promise<readonly [Press, Press]> {
        const first = deferred<EventDayIssue>();
        const second = deferred<EventDayIssue>();
        api.createEventDayIssue.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockRejectedValue(forbidden());
        renderPage();
        await screen.findByText("Issue report");
        await report(LIFT);
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
        await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(2); });
        typeIssue(...SPILL);
        return [first, second];
      }
      /** The first press is refused. Nothing is said of it yet, and no sync takes the report. */
      async function firstRefused(): Promise<Press> {
        const [first, second] = await pressedTwice();
        await refuse(first);
        await settle();
        act(() => { window.dispatchEvent(new Event("online")); });
        await settle();
        expect(saidInForm()).toEqual([]);
        expect(screen.queryByRole("group", { name: LINE })).toBeNull();
        expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
        return second;
      }

      it("logged, it is logged", async () => {
        const second = await firstRefused();
        await act(async () => { second.resolve(issueFixture(...LIFT)); await Promise.resolve(); });
        await waitFor(() => { expect(saidInForm()).toEqual([LIFT_LOGGED]); });
        await waitFor(async () => { expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]); });
        expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
        expect(screen.queryByRole("group", { name: LINE })).toBeNull();
        expect(inForm()).toEqual(SPILL);
      });

      it("refused too, it is named, and sent no third time", async () => {
        await refuse(await firstRefused());
        await expectNamed();
        await waitFor(() => { expect(saidInForm()).toEqual([SEE_THE_TOP]); });
        expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      });

      it("refused in the very same moment, neither leaves it to the other", async () => {
        const [first, second] = await pressedTwice();
        await act(async () => { first.reject(forbidden()); second.reject(forbidden()); await Promise.resolve(); });
        await expectNamed();
        await waitFor(() => { expect(saidInForm()).toEqual([SEE_THE_TOP]); });
        expect(api.createEventDayIssue).toHaveBeenCalledTimes(2);
      });

      it("without a connection, it waits for the next sync, which names it", async () => {
        const second = await firstRefused();
        await act(async () => { second.reject(noConnection()); await Promise.resolve(); });
        await waitFor(() => { expect(saidInForm()).toEqual([LIFT_SAVED_HERE]); });
        act(() => { window.dispatchEvent(new Event("online")); });
        await expectNamed();
        await waitFor(() => { expect(saidInForm()).toEqual([]); });
      });
    });

    it("and its very words, typed back before this device has it, are a report of their own", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise).mockReturnValue(new Promise(() => undefined));
      renderPage();
      await screen.findByText("Issue report");
      await settle();
      runWaitsByHand();
      silenceDevice("everything");
      typeIssue(...LIFT);
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
      await pass(1_500);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
      typeIssue(...SPILL);
      await refuse(early);
      typeIssue(...LIFT);
      await answerFromDevice();
      await pass(0);
      expect(screen.getByRole("group", { name: LINE })).toBeTruthy();
      expect(saidInForm()).toEqual([SEE_THE_TOP]);

      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
      await pass(0);
      const ids = api.createEventDayIssue.mock.calls.map((call) => (call[1] as CreateEventDayIssueInput).id);
      expect(ids).toHaveLength(2);
      expect(ids[1]).not.toBe(ids[0]);
    });

    it("but waits for its author when somebody else has signed in by then, and is not shown to them", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise).mockRejectedValue(forbidden());
      renderPage();
      await screen.findByText("Issue report");
      await report(LIFT);
      cleanup();
      signInAs("00000000-0000-4000-8000-0000000000b2", "Second Hallkeeper");
      renderPage();
      await screen.findByText("Issue report");
      await refuse(early);
      await settle();
      expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["issue_create"]);
      expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
      expect(screen.queryByRole("group", { name: LINE })).toBeNull();
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    });

    it("but waits as any change does when something on the way refused it, and not the server", async () => {
      const early = deferred<EventDayIssue>();
      api.createEventDayIssue.mockReturnValueOnce(early.promise);
      renderPage();
      await screen.findByText("Issue report");
      await report(LIFT);
      typeIssue(...SPILL);
      await act(async () => { early.reject(new ApiError(403, "Blocked by the venue's filter.", "HTTP_403")); await Promise.resolve(); });
      await waitFor(() => { expect(saidInForm()).toEqual([LIFT_SAVED_HERE]); });
      expect(await deviceStoreRows(QUEUE_STORE)).toHaveLength(1);
      expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
      expect(inForm()).toEqual(SPILL);
    });

    it("but never while the form holds them", async () => {
      api.createEventDayIssue.mockRejectedValue(forbidden());
      renderPage();
      await screen.findByText("Issue report");
      await report(LIFT);
      await waitFor(() => { expect(saidInForm()).toEqual([ISSUE_NOT_LOGGED]); });
      await settle();
      expect(inForm()).toEqual(LIFT);
      expect(screen.queryByRole("group", { name: LINE })).toBeNull();
      expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
      expect(await deviceStoreRows(QUEUE_STORE)).toEqual([]);
      expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    });
  });

  it("brings the line into view when it stands below the edge of the screen, unless the person has gone on elsewhere", async () => {
    api.updateOpsTaskStatus.mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    const shown = vi.fn();
    const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    HTMLElement.prototype.scrollIntoView = function show(this: HTMLElement, how?: boolean | ScrollIntoViewOptions): void { shown(this, how); };
    let top = window.innerHeight - 150;
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 300, 200));
    try {
      renderPage();
      const region = regionIn((await screen.findByText("Set 12 x Round Table")).closest("article"));
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      expect(await screen.findByText("Task not updated: your account cannot change this event's tasks. Ask a colleague who can.")).toBe(region);
      await waitFor(() => { expect(shown).toHaveBeenCalledTimes(1); });
      expect(shown).toHaveBeenCalledWith(region, { block: "nearest" });

      // The task is off the screen altogether by the time the answer comes.
      top = -900;
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(() => { expect(region.textContent).toBe("Task not updated: your account cannot change this event's tasks. Ask a colleague who can."); });
      await settle();
      expect(shown).toHaveBeenCalledTimes(1);
    } finally {
      rect.mockRestore();
      if (scrollIntoView === undefined) Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      else Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollIntoView);
    }
  });

  it("says that an issue is resolved beside the list it has left, in a place that stood there before", async () => {
    const issue = issueFixture("Lift unavailable", "Use the north stair.");
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [issue] });
    renderPage();
    const row = (await screen.findByText("Lift unavailable")).closest("li");
    const beside = regionIn(row?.closest("ul")?.parentElement);
    const resolved = { ...issue, status: "resolved" as const, resolvedAt: NOW };
    api.updateEventDayIssue.mockResolvedValue(resolved);
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [resolved] });
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Resolve" }));
    expect(await screen.findByText("Issue resolved.")).toBe(beside);
    expect(beside.isConnected).toBe(true);
    expect(screen.getByRole("heading", { name: "Resolved" })).toBeTruthy();
  });

  it("stops saying that a change will sync when the connection returns once the server has answered for it", async () => {
    api.createEventDayIssue.mockRejectedValue(noConnection());
    api.updateOpsTaskStatus.mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText(TASK_SAVED_HERE)).toBeTruthy();
    // A sync that meets no connection either leaves it standing: it is still so.
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    expect(screen.getByText(TASK_SAVED_HERE)).toBeTruthy();

    // The connection is back and the session has ended: a sign-in sends it, not a connection.
    api.updateOpsTaskStatus.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText(SIGN_IN_AGAIN)).toBeTruthy();
    expect(screen.queryByText(TASK_SAVED_HERE)).toBeNull();
    expect(screen.getByText("1 pending sync")).toBeTruthy();
  });

  it("says on the issue that its change could not be saved, and beside the list that it is closed", async () => {
    const issue = issueFixture("Lift unavailable", "Use the north stair.");
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [issue] });
    api.updateEventDayIssue.mockRejectedValueOnce(new ApiError(403, "Forbidden", "FORBIDDEN"));
    renderPage();
    const row = (await screen.findByText("Lift unavailable")).closest("li");
    const region = regionIn(row);
    const beside = regionIn(row?.closest("ul")?.parentElement);
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Close" }));
    expect(await screen.findByText("That issue change could not be saved. Try again.")).toBe(region);

    const closed = { ...issue, status: "closed" as const, resolvedAt: NOW };
    api.updateEventDayIssue.mockResolvedValue(closed);
    api.getEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [closed] });
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(beside.textContent).not.toBe(""); });
    expect(beside.isConnected).toBe(true);
  });
});

// The owner's rule (5 December 2026): nothing a person did is discarded
// without their press. A queued change the server refuses for good used to
// be cleared from the device without a word.
describe("a queued change the server refuses for good is named, never dropped", () => {
  const ISSUE_LINE = "Issue “Lift unavailable” was not accepted";
  const gone = (): ApiError => new ApiError(404, "Event not found", "NOT_FOUND");
  const queuedIssue = { title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" as const };

  it("names a refused issue in one line with Copy and Discard, and keeps it until Discard is pressed", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, queuedIssue, FIRST);
    api.createEventDayIssue.mockRejectedValue(gone());
    renderPage();

    const line = await screen.findByRole("group", { name: ISSUE_LINE });
    expect(within(line).getByText("Issue “Lift unavailable” was not accepted by the server. It is not logged, and stays on this device until it is discarded.")).toBeTruthy();
    expect(within(line).getByRole("button", { name: "Copy: Issue “Lift unavailable”" })).toBeTruthy();
    expect(within(line).getByRole("button", { name: "Discard: Issue “Lift unavailable”" })).toBeTruthy();
    // It no longer waits to be sent, and is not counted as if it did.
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(await screen.findByText("Synced")).toBeTruthy();

    // The board is closed and opened again: the line is still there, and nothing is sent again.
    cleanup();
    renderPage();
    const again = await screen.findByRole("group", { name: ISSUE_LINE });
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);

    fireEvent.click(within(again).getByRole("button", { name: /^Discard/u }));
    await waitFor(() => { expect(screen.queryByRole("group", { name: ISSUE_LINE })).toBeNull(); });
    expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
  });

  it("copies a refused issue's words, and shows them where the device cannot copy", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, queuedIssue, FIRST);
    api.createEventDayIssue.mockRejectedValue(gone());
    const writeText = vi.fn().mockResolvedValue(undefined);
    giveClipboard({ writeText });
    renderPage();
    const line = await screen.findByRole("group", { name: ISSUE_LINE });
    fireEvent.click(within(line).getByRole("button", { name: /^Copy/u }));
    expect(await within(line).findByText("Copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("Lift unavailable\nUse the north stair.");

    giveClipboard(undefined);
    fireEvent.click(within(line).getByRole("button", { name: /^Copy/u }));
    expect(await within(line).findByText(/^Could not copy\. It reads: Lift unavailable\s+Use the north stair\.$/u)).toBeTruthy();
    // Copying discards nothing.
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);
  });

  it("names a refused task status by its task, and shows the task as the server has it", async () => {
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-on-an-earlier-visit" }, FIRST);
    api.updateOpsTaskStatus.mockRejectedValue(new ApiError(404, "Task not found", "NOT_FOUND"));
    renderPage();

    const line = await screen.findByRole("group", { name: "“Set 12 x Round Table” set to Done was not accepted" });
    expect(within(line).getByText("“Set 12 x Round Table” set to Done was not accepted by the server. It is not saved, and stays on this device until it is discarded.")).toBeTruthy();
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(shownStatus()).toBe("To do");
  });

  it("sends a change only for its author, and names the refusal to them alone", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, queuedIssue, FIRST);
    api.createEventDayIssue.mockRejectedValue(gone());
    signInAs("00000000-0000-4000-8000-0000000000b2", "Second Hallkeeper");
    renderPage();
    await screen.findByText("Issue report");
    await settle();
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["issue_create"]);

    signInAs(FIRST.authorUserId, FIRST.authorName);
    expect(await screen.findByRole("group", { name: ISSUE_LINE })).toBeTruthy();
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    signInAs("00000000-0000-4000-8000-0000000000b2", "Second Hallkeeper");
    await waitFor(() => { expect(screen.queryByRole("group", { name: ISSUE_LINE })).toBeNull(); });
  });

  it("names a queued task status the server refuses because the task was changed elsewhere first", async () => {
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-on-an-earlier-visit", expectedStatus: "todo" }, FIRST);
    api.updateOpsTaskStatus.mockRejectedValue(new ApiError(409, "This task moved on before this status arrived.", "TASK_STATUS_CONFLICT", {
      task: { ...task("blocked"), updatedAt: "2026-06-12T09:30:00.000Z" },
    }));
    renderPage();

    const line = await screen.findByRole("group", { name: "“Set 12 x Round Table” set to Done was not accepted" });
    expect(within(line).getByText("“Set 12 x Round Table” set to Done was not applied, because the task was changed elsewhere first. It is not saved, and stays on this device until it is discarded.")).toBeTruthy();
    expect(within(line).getByRole("button", { name: /^Copy/u })).toBeTruthy();
    expect(within(line).getByRole("button", { name: /^Discard/u })).toBeTruthy();
    // It is not sent again: the later word on the server stands.
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);
  });

  it("keeps a refused task status unsent, and names it at the next sync, when the device could not set it aside", async () => {
    api.updateOpsTaskStatus.mockRejectedValue(noConnection());
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText(TASK_SAVED_HERE)).toBeTruthy();

    // The server refuses it for good, and the device's store of refused work
    // cannot keep it this time.
    api.updateOpsTaskStatus.mockRejectedValue(new ApiError(404, "Task not found", "NOT_FOUND"));
    failStoreWrites(REFUSED_STORE, true);
    const sync = (): HTMLElement => screen.getByRole("button", { name: "Sync pending event-day changes" });
    await waitFor(() => { expect(sync().getAttribute("aria-busy")).toBe("false"); });
    const sentBefore = api.updateOpsTaskStatus.mock.calls.length;
    fireEvent.click(sync());
    await waitFor(() => { expect(api.updateOpsTaskStatus.mock.calls.length).toBe(sentBefore + 1); });
    await waitFor(() => { expect(sync().getAttribute("aria-busy")).toBe("false"); });
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["task_status"]);
    expect(screen.queryByRole("group", { name: "“Set 12 x Round Table” set to Done was not accepted" })).toBeNull();

    // At the next sync it is sent again, refused again, and named.
    failStoreWrites(REFUSED_STORE, false);
    fireEvent.click(sync());
    expect(await screen.findByRole("group", { name: "“Set 12 x Round Table” set to Done was not accepted" })).toBeTruthy();
    expect(api.updateOpsTaskStatus.mock.calls.length).toBe(sentBefore + 2);
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
  });

  it("keeps a change its author sent when somebody else has signed in before the refusal arrives, and says nothing to them", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, queuedIssue, FIRST);
    const refusal = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValue(refusal.promise);
    renderPage();
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });

    signInAs("00000000-0000-4000-8000-0000000000b2", "Second Hallkeeper");
    await act(async () => { refusal.reject(gone()); await Promise.resolve(); });
    await settle();

    // It may have been about the person now here: the issue still waits.
    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["issue_create"]);
    expect(screen.queryByRole("group", { name: ISSUE_LINE })).toBeNull();
    expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
  });

  it("keeps a queued issue an older API refuses for the wording of its detail: it waits, and is never set aside", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, queuedIssue, FIRST);
    api.createEventDayIssue.mockRejectedValue(new ApiError(400, "Validation failed", "VALIDATION_ERROR", [
      { code: "custom", path: ["detail"], message: "Use plain operational wording." },
    ]));
    renderPage();
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });
    await settle();

    expect((await listPendingEventDayOps()).map((op) => op.kind)).toEqual(["issue_create"]);
    expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
    expect(screen.queryByRole("group", { name: ISSUE_LINE })).toBeNull();
    expect(await screen.findByText("1 pending sync")).toBeTruthy();
  });
});

// Two tabs of one tablet share one queue, with one row per task. A press
// that lands clears a row queued before it was made; "before" is read from a
// time that never runs backwards on the device, not from its clock alone.
describe("a newer task status from another tab survives the device's clock stepping back", () => {
  it("keeps another tab's later status queued when this page's earlier press lands after the clock stepped back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-12T10:00:00.000Z"));
    const landing = deferred<OpsTask>();
    api.updateOpsTaskStatus.mockReturnValue(landing.promise);
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => { expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(1); });

    // The tablet's clock is put back two minutes. In another tab the task is
    // then set to Done, which cannot be sent and is queued.
    vi.setSystemTime(new Date("2026-06-12T09:58:00.000Z"));
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "pressed-in-the-other-tab", expectedStatus: "todo" }, FIRST);

    await act(async () => { landing.resolve({ ...task("in_progress"), updatedAt: "2026-06-12T10:00:01.000Z" }); await Promise.resolve(); });
    await settle();
    expect((await listPendingEventDayOps()).map((op) => (op.kind === "task_status" ? op.input.status : op.kind))).toEqual(["done"]);
  });
});

// A character no database stores (a NUL, half of an emoji) is refused for
// good wherever it is sent. A change already queued holding one is never
// sent again: it is set aside and named, with Copy and Discard.
describe("a queued change holding text that cannot be stored is named, never sent again", () => {
  it("names a queued issue whose detail holds a NUL character, sends nothing, and copies its words without it", async () => {
    await enqueueEventDayIssueCreate(EVENT_ID, { title: "Lift unavailable", detail: "Use the north\u0000 stair.", severity: "urgent" }, FIRST);
    const writeText = vi.fn().mockResolvedValue(undefined);
    giveClipboard({ writeText });
    renderPage();

    const line = await screen.findByRole("group", { name: "Issue “Lift unavailable” was not accepted" });
    expect(within(line).getByText("Issue “Lift unavailable” holds a character that cannot be stored. It is not logged, and stays on this device until it is discarded.")).toBeTruthy();
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    fireEvent.click(within(line).getByRole("button", { name: /^Copy/u }));
    expect(await within(line).findByText("Copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("Lift unavailable\nUse the north stair.");
  });

  it("names a queued task status whose note holds half of an emoji, and sends nothing", async () => {
    await enqueueEventDayTaskStatus(TASK_ID, { status: "blocked", idempotencyKey: "blocked-with-half-an-emoji", note: "Waiting on the supplier \ud83d" }, FIRST);
    renderPage();

    expect(await screen.findByRole("group", { name: "“Set 12 x Round Table” set to Blocked was not accepted" })).toBeTruthy();
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(api.updateOpsTaskStatus).not.toHaveBeenCalled();
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);
  });
});

// One tablet, two people in turn. What Elaine did with no connection is
// recorded as hers or not at all: Graham's page sends none of it, tells him
// that it waits, whose it is and what it says, and lets him do the same thing
// himself. When she signs in again it goes, once, as she pressed it.
describe("work on the board is sent only while the person who did it is signed in", () => {
  const ELAINE = { authorUserId: "00000000-0000-4000-8000-0000000000e1", authorName: "Elaine" };
  const GRAHAM = "00000000-0000-4000-8000-0000000000e2";
  const OTHER_VENUE = "00000000-0000-4000-8000-0000000030ff";
  const OTHER_EVENT = "00000000-0000-4000-8000-0000000030fe";
  const TOLD_STORE = "omnitwin-event-day-told/refused";
  const LIFT = { title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" as const };
  /** Fourteen o'clock and two minutes, by the venue's clock. */
  const AT_TWO = "2026-06-12T13:02:00.000Z";
  const graham = (): void => { act(() => { signInAs(GRAHAM, "Graham"); }); };
  const elaine = (): void => { act(() => { signInAs(ELAINE.authorUserId, "Elaine"); }); };
  const clock = (iso: string): void => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
  };
  const openBoard = async (): Promise<void> => {
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    await settle();
  };
  /** Everything that sends the queue, pressed and unpressed. */
  const everyChance = async (): Promise<void> => {
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    await settle();
  };
  const elaineLeft = async (): Promise<void> => {
    clock(AT_TWO);
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "elaine-done", expectedStatus: "todo" }, { ...ELAINE, venueId: VENUE_ID });
    await enqueueEventDayIssueCreate(EVENT_ID, { ...LIFT, id: "00000000-0000-4000-8000-0000000030e1" }, { ...ELAINE, venueId: VENUE_ID });
    clock("2026-06-12T13:30:00.000Z");
  };
  const TASK_LINE = "Elaine set “Set 12 x Round Table” to Done at 14:02 on this device. It is sent when Elaine signs in here. To have it on the board now, press it yourself.";
  const ISSUE_LINE = "Elaine wrote the issue “Lift unavailable” at 14:02 on this device. It says: “Use the north stair.” It is sent when Elaine signs in here. If it matters now, log it under your name.";
  const queued = async (): Promise<readonly string[]> => (await listPendingEventDayOps()).map((op) => op.kind).sort();
  /** The server took an issue, and its answer could not be read. */
  const unreadIssue = (): ApiError =>
    new ApiError(200, "It reached us, but the answer could not be read.", "RESPONSE_VALIDATION_ERROR", undefined, undefined, `POST /events/${EVENT_ID}/issues`);

  it("sends nothing of Elaine's under Graham, tells him where it belongs, and sends both once when she signs in again", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    // Beside the task, and among the issues.
    expect(screen.getByText(TASK_LINE).closest("article")?.className).toContain("event-day-task");
    expect(screen.getByText(ISSUE_LINE).closest(".event-day-issues")).not.toBeNull();
    // Not drawn as done, and nothing of it counted as his.
    expect(shownStatus()).toBe("To do");
    expect(screen.getByText("Synced")).toBeTruthy();
    expect(screen.queryByText("No open issues on this event.")).toBeNull();
    await everyChance();
    expect(api.updateOpsTaskStatus).not.toHaveBeenCalled();
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    expect(await queued()).toEqual(["issue_create", "task_status"]);

    api.updateOpsTaskStatus.mockResolvedValue(task("done"));
    api.createEventDayIssue.mockResolvedValue(issueFixture(LIFT.title, LIFT.detail));
    elaine();
    await waitFor(async () => { expect(await listPendingEventDayOps()).toEqual([]); });
    expect(api.updateOpsTaskStatus.mock.calls).toEqual([[TASK_ID, { status: "done", idempotencyKey: "elaine-done", expectedStatus: "todo" }]]);
    expect(api.createEventDayIssue.mock.calls).toEqual([[EVENT_ID, { ...LIFT, id: "00000000-0000-4000-8000-0000000030e1" }]]);
    await waitFor(() => { expect(screen.queryByText(/on this device/u)).toBeNull(); });
  });

  it("asks who is signed in again before each change of a sync", async () => {
    await elaineLeft();
    // Graham signs in while Elaine's first change is on its way.
    api.updateOpsTaskStatus.mockImplementation(() => {
      signInAs(GRAHAM, "Graham");
      return Promise.resolve(task("done"));
    });
    elaine();
    await openBoard();
    await everyChance();
    // The answer settled the one that had gone; the other waits for her.
    expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(1);
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    expect(await queued()).toEqual(["issue_create"]);
  });

  it("sends nothing while nobody is signed in", async () => {
    await elaineLeft();
    act(() => { useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true }); });
    await openBoard();
    await everyChance();
    expect(api.updateOpsTaskStatus).not.toHaveBeenCalled();
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    expect(await queued()).toEqual(["issue_create", "task_status"]);
  });

  it("lets a change of hers go without a word once the board says the same", async () => {
    await elaineLeft();
    graham();
    const board = boardFixture();
    api.getEventDayOpsBoard.mockResolvedValue({ ...board, handoffPack: board.handoffPack === null ? null : { ...board.handoffPack, opsTasks: [task("done")] } });
    await openBoard();
    await waitFor(async () => { expect(await queued()).toEqual(["issue_create"]); });
    expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
    expect(screen.queryByText(TASK_LINE)).toBeNull();
  });

  it("sets her press aside for her when Graham's, saying something else, lands after it", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    api.updateOpsTaskStatus.mockResolvedValue({ ...task("blocked"), updatedAt: "2026-06-12T13:31:00.000Z" });
    fireEvent.click(screen.getByRole("button", { name: "Block" }));
    await waitFor(async () => { expect(await queued()).toEqual(["issue_create"]); });
    // His went as his own press, carrying none of her keys.
    expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(1);
    expect(api.updateOpsTaskStatus.mock.calls[0]?.[1]).not.toHaveProperty("earlierPressKeys");
    expect(screen.queryByText(/changed it on this device first/u)).toBeNull();
    api.createEventDayIssue.mockResolvedValue(issueFixture(LIFT.title, LIFT.detail));
    elaine();
    expect(await screen.findByText("“Set 12 x Round Table” set to Done was not sent, because Graham changed it on this device first. It is not saved, and stays on this device until it is discarded.")).toBeTruthy();
    expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(1);
  });

  it("keeps his own press in the task's one place when it cannot be sent, and hers aside for her", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    api.updateOpsTaskStatus.mockRejectedValue(noConnection());
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText(TASK_SAVED_HERE)).toBeTruthy();
    const row = (await listPendingEventDayOps()).find((op) => op.kind === "task_status");
    expect(row).toMatchObject({ authorUserId: GRAHAM, authorName: "Graham", venueId: VENUE_ID, input: { status: "in_progress" } });
    expect(row?.kind === "task_status" && row.input.earlierPressKeys).toBeUndefined();
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);
    expect(await screen.findByText("1 pending sync")).toBeTruthy();
  });

  it("does not draw her press as done under Graham while it waits behind another of hers", async () => {
    api.updateOpsTaskStatus.mockReturnValue(new Promise<OpsTask>(() => undefined));
    elaine();
    await openBoard();
    // The server may come to hold Done already, so her second Done waits here.
    for (const press of ["Done", "Start", "Done"]) {
      fireEvent.click(screen.getByRole("button", { name: press }));
      await settle();
    }
    expect(await screen.findByText(TASK_GOES_NEXT)).toBeTruthy();
    expect(shownStatus()).toBe("Done");
    graham();
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(shownStatus()).toBe("To do"); });
    expect(await screen.findByText(/^Elaine set “Set 12 x Round Table” to Done /u)).toBeTruthy();
    expect(api.updateOpsTaskStatus).toHaveBeenCalledTimes(2);
    expect(await queued()).toEqual(["task_status"]);
  });

  it("does not draw her waiting press again when his, pressed after it, is refused", async () => {
    api.updateOpsTaskStatus.mockRejectedValueOnce(noConnection());
    elaine();
    await openBoard();
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(await screen.findByText(TASK_SAVED_HERE)).toBeTruthy();
    graham();
    api.updateOpsTaskStatus.mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Task not updated: your account cannot change this event's tasks. Ask a colleague who can.")).toBeTruthy();
    expect(shownStatus()).toBe("To do");
    await settle();
    // Hers stands in the task's place on the device, still under her name.
    expect((await listPendingEventDayOps()).map((op) => op.kind === "task_status" && [op.authorUserId, op.input.status])).toEqual([[ELAINE.authorUserId, "in_progress"]]);
  });

  it("lets hers go, and tells her, when the server took Graham's and its answer could not be read", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    fireEvent.click(screen.getByRole("button", { name: /^Log it under my name/u }));
    api.createEventDayIssue.mockRejectedValue(unreadIssue());
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(async () => { expect(await queued()).toEqual(["task_status"]); });
    expect(await deviceStoreRows(TOLD_STORE)).toHaveLength(1);
  });

  it("does the same when his had waited here and its answer could not be read", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    fireEvent.click(screen.getByRole("button", { name: /^Log it under my name/u }));
    api.createEventDayIssue.mockRejectedValueOnce(noConnection());
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    expect(await screen.findByText(ISSUE_SAVED_HERE)).toBeTruthy();
    api.createEventDayIssue.mockRejectedValue(unreadIssue());
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(async () => { expect(await queued()).toEqual(["task_status"]); });
    expect(await deviceStoreRows(TOLD_STORE)).toHaveLength(1);
  });

  it("says nothing to her when his press said the same", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    api.updateOpsTaskStatus.mockResolvedValue(task("done"));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(async () => { expect(await queued()).toEqual(["issue_create"]); });
    expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
  });

  it("puts her issue in the form for Graham to log, then lets hers go and tells her who logged it", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    fireEvent.click(screen.getByRole("button", { name: "Log it under my name: issue “Lift unavailable” by Elaine" }));
    expect(screen.getByLabelText("Title")).toHaveProperty("value", LIFT.title);
    expect(screen.getByLabelText("Detail")).toHaveProperty("value", LIFT.detail);
    expect(document.activeElement).toBe(screen.getByLabelText("Title"));
    expect(screen.getByText("These are Elaine’s words. Change what you need, then log it under your name. Elaine is told, and what waits on this device is removed.")).toBeTruthy();
    // Nothing has gone yet.
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    expect(await queued()).toEqual(["issue_create", "task_status"]);

    api.createEventDayIssue.mockResolvedValue(issueFixture("Lift out", LIFT.detail));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Lift out" } });
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(async () => { expect(await queued()).toEqual(["task_status"]); });
    // A report of his own, under an id of its own.
    const sent = api.createEventDayIssue.mock.calls[0]?.[1] as CreateEventDayIssueInput;
    expect(sent).toMatchObject({ title: "Lift out", detail: LIFT.detail, severity: "urgent" });
    expect(sent.id).not.toBe("00000000-0000-4000-8000-0000000030e1");
    // Her row has gone from the device; the form is drawn empty a moment later.
    await waitFor(() => { expect(screen.queryByText(/These are Elaine/u)).toBeNull(); });
    expect(screen.queryByText(/There is nothing left for you to send/u)).toBeNull();

    api.updateOpsTaskStatus.mockResolvedValue(task("done"));
    elaine();
    expect(await screen.findByText("Graham logged your issue “Lift unavailable” at 14:30, from what you saved on this device. There is nothing left for you to send.")).toBeTruthy();
    expect(api.createEventDayIssue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: Your issue “Lift unavailable”" }));
    await waitFor(() => { expect(screen.queryByText(/Graham logged your issue/u)).toBeNull(); });
    expect(await deviceStoreRows(TOLD_STORE)).toEqual([]);
  });

  it("keeps hers until his own is logged when his waits too, and logs one", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    fireEvent.click(screen.getByRole("button", { name: /^Log it under my name/u }));
    api.createEventDayIssue.mockRejectedValue(noConnection());
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    expect(await screen.findByText(ISSUE_SAVED_HERE)).toBeTruthy();
    expect(await queued()).toEqual(["issue_create", "issue_create", "task_status"]);
    expect(await screen.findByText(/You wrote it under your name too, and yours waits here to be sent; once it is logged, this one is removed\.$/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Log it under my name/u })).toBeNull();

    // The connection is back: his goes, and hers with it.
    api.createEventDayIssue.mockResolvedValue(issueFixture(LIFT.title, LIFT.detail));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(async () => { expect(await queued()).toEqual(["task_status"]); });
    expect(await deviceStoreRows(TOLD_STORE)).toHaveLength(1);
  });

  it("never reads the answer to his own report as hers, put in the form since", async () => {
    await elaineLeft();
    graham();
    const his = deferred<EventDayIssue>();
    api.createEventDayIssue.mockReturnValue(his.promise);
    await openBoard();
    typeIssue("Bar till", "Out of paper.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(api.createEventDayIssue).toHaveBeenCalledTimes(1); });
    typeIssue("", "");
    fireEvent.click(screen.getByRole("button", { name: /^Log it under my name/u }));
    await act(async () => { his.resolve(issueFixture("Bar till", "Out of paper.")); await Promise.resolve(); });
    expect(await screen.findByText("“Bar till” logged. Staff and hallkeepers are notified.")).toBeTruthy();
    expect(screen.queryByText(ISSUE_LOGGED)).toBeNull();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", LIFT.title);
    await waitFor(async () => { expect(await queued()).toEqual(["issue_create", "task_status"]); });
  });

  it("never writes over words that stand in the form, and lets hers be left alone again", async () => {
    await elaineLeft();
    graham();
    await openBoard();
    typeIssue("Bar till", "Out of paper.");
    fireEvent.click(screen.getByRole("button", { name: /^Log it under my name/u }));
    expect(await screen.findByText("The form above already holds words. Log them or clear them, then press this again.")).toBeTruthy();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "Bar till");
    typeIssue("", "");
    // The form is empty: what was said of it is not left standing.
    expect(screen.queryByText(/already holds words/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Log it under my name/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Clear the form" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Title"));
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "");
    // What is typed now is a report of its own.
    api.createEventDayIssue.mockResolvedValue(issueFixture("Bar till", "Out of paper."));
    typeIssue("Bar till", "Out of paper.");
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    expect(await screen.findByText(ISSUE_LOGGED)).toBeTruthy();
    await settle();
    expect(await queued()).toEqual(["issue_create", "task_status"]);
    expect(await deviceStoreRows(TOLD_STORE)).toEqual([]);
  });

  it("logs her words on the event whose board is open, and leaves hers waiting for the event it is of", async () => {
    await elaineLeft();
    graham();
    const board = boardFixture();
    const otherBoard: EventDayOpsBoard = { ...board, event: { ...board.event, id: OTHER_EVENT }, handoffPack: null, sourceStatus: "missing_handoff" };
    api.getEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === OTHER_EVENT ? otherBoard : board));
    render(
      <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
        <Link to={`/ops/events/${OTHER_EVENT}`}>The other event’s board</Link>
        <Routes><Route path="/ops/events/:eventId" element={<EventDayOpsPage />} /></Routes>
      </MemoryRouter>,
    );
    await screen.findByText("Set 12 x Round Table");
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /^Log it under my name/u }));
    expect(screen.getByText(/^These are Elaine’s words\./u)).toBeTruthy();

    // The other event's board opens, as from a notification, with her words still in the form.
    fireEvent.click(screen.getByRole("link", { name: "The other event’s board" }));
    await screen.findByText("No handoff pack linked");
    await settle();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", LIFT.title);
    expect(screen.queryByText(/^These are Elaine’s words\./u)).toBeNull();
    api.createEventDayIssue.mockResolvedValue({ ...issueFixture(LIFT.title, LIFT.detail), eventId: OTHER_EVENT });
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    expect(await screen.findByText(ISSUE_LOGGED)).toBeTruthy();
    await settle();
    expect(api.createEventDayIssue).toHaveBeenCalledExactlyOnceWith(OTHER_EVENT, expect.objectContaining({ title: LIFT.title }));
    // Her event does not have it yet: hers still waits for her, and she is told nothing.
    expect((await listPendingEventDayOps()).find((op) => op.kind === "issue_create")).toMatchObject({ eventId: EVENT_ID, authorUserId: ELAINE.authorUserId });
    expect(await deviceStoreRows(TOLD_STORE)).toEqual([]);
  });

  it("asks before a change with nobody's name goes: under his name, or away", async () => {
    clock(AT_TWO);
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "nobody-done", expectedStatus: "todo" });
    await enqueueEventDayIssueCreate(EVENT_ID, { ...LIFT, id: "00000000-0000-4000-8000-0000000030e1" });
    clock("2026-06-12T13:30:00.000Z");
    graham();
    await openBoard();
    await everyChance();
    expect(api.updateOpsTaskStatus).not.toHaveBeenCalled();
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    expect(screen.getByText("Synced")).toBeTruthy();
    expect(screen.getByText("Saved on this device, and nobody’s name is with it: “Set 12 x Round Table” set to Done at 14:02. Send it under your name if you know that it was so, or remove it.")).toBeTruthy();
    expect(screen.getByText("Saved on this device, and nobody’s name is with it: the issue “Lift unavailable”, written at 14:02. It says: “Use the north stair.” Send it under your name if it is so, or remove it.")).toBeTruthy();

    api.updateOpsTaskStatus.mockResolvedValue(task("done"));
    fireEvent.click(screen.getByRole("button", { name: "Send it under my name: “Set 12 x Round Table” set to Done" }));
    await waitFor(async () => { expect(await queued()).toEqual(["issue_create"]); });
    expect(api.updateOpsTaskStatus.mock.calls).toEqual([[TASK_ID, { status: "done", idempotencyKey: "nobody-done", expectedStatus: "todo" }]]);

    fireEvent.click(screen.getByRole("button", { name: "Remove it: issue “Lift unavailable”" }));
    expect(screen.getByText("Remove the issue “Lift unavailable”, written at 14:02, from this device? It was never sent, and it cannot be brought back.")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Keep it");
    fireEvent.click(screen.getByRole("button", { name: "Remove it" }));
    await waitFor(async () => { expect(await queued()).toEqual([]); });
    expect(await screen.findByText("Removed from this device.")).toBeTruthy();
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
  });

  it("tells somebody of another venue only that work of another venue waits", async () => {
    clock(AT_TWO);
    const theirs = { ...ELAINE, venueId: OTHER_VENUE };
    await enqueueEventDayIssueCreate("another-event", { ...LIFT }, theirs);
    await enqueueEventDayTaskStatus("another-task", { status: "done", idempotencyKey: "elsewhere" }, theirs);
    // From before rows kept their venue: nothing is said of it here at all.
    await enqueueEventDayIssueCreate("an-older-event", { ...LIFT, title: "Older" }, ELAINE);
    graham();
    await openBoard();
    await everyChance();
    expect(screen.getAllByText("Work of another venue waits on this device. It is sent when the person who saved it signs in here; there is nothing for you to do.")).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/Elaine|Lift unavailable|Older/u);
    expect(api.createEventDayIssue).not.toHaveBeenCalled();
    expect(await queued()).toEqual(["issue_create", "issue_create", "task_status"]);
  });

  it("says at the top that work for another event of this venue waits, and not whose", async () => {
    await enqueueEventDayIssueCreate("another-event", { ...LIFT }, { ...ELAINE, venueId: VENUE_ID });
    graham();
    await openBoard();
    expect(screen.getByText("One change for another event’s board waits on this device, and not under your name. Open that event’s board to read it.")).toBeTruthy();
  });

  it("lets a colleague's change more than a day old be removed, naming whose and what", async () => {
    await elaineLeft();
    clock("2026-06-13T14:00:00.000Z");
    graham();
    await openBoard();
    const line = screen.getByRole("group", { name: "“Set 12 x Round Table” set to Done by Elaine waits on this device" });
    expect(line.textContent).toContain("yesterday at 14:02 on this device.");
    fireEvent.click(within(line).getByRole("button", { name: /^Remove it/u }));
    expect(within(line).getByText("Remove Elaine’s change of “Set 12 x Round Table” to Done, made yesterday at 14:02, from this device? It was never sent, and it cannot be brought back.")).toBeTruthy();
    fireEvent.click(within(line).getByRole("button", { name: "Remove it" }));
    await waitFor(async () => { expect(await queued()).toEqual(["issue_create"]); });
  });

  it("says a colleague, never an address, of an account with no name", async () => {
    clock(AT_TWO);
    await enqueueEventDayTaskStatus(TASK_ID, { status: "done", idempotencyKey: "nameless" }, { authorUserId: ELAINE.authorUserId, venueId: VENUE_ID });
    graham();
    await openBoard();
    expect(screen.getByText("A colleague set “Set 12 x Round Table” to Done at 14:02 on this device. It is sent when they sign in here. To have it on the board now, press it yourself.")).toBeTruthy();
  });
});
