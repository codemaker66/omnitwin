import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StrictMode, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { flushSync } from "react-dom";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import {
  CreateEventDayIssueInputSchema,
  EventDayIssueSeveritySchema,
  EventDaySafeTextSchema,
  EventPhaseIdSchema,
  OpsTaskIdSchema,
  STAFF_WORDS_AS_WRITTEN,
  STAFF_WORDS_HEADER,
  UpdateOpsTaskStatusInputSchema,
  sheetLineSource,
} from "@omnitwin/types";
import type {
  ChangeFeedItem,
  CreateEventDayIssueInput,
  EventDayIssue,
  EventDayOpsBoard,
  OpsTask,
  NumbersSeen,
  UpdateOpsTaskStatusInput,
} from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { EventDayOpsPage } from "../pages/EventDayOpsPage.js";
import { getVenue } from "../api/spaces.js";
import { openRecord } from "../components/dashboard/notes/note-records.js";
import { useAuthStore, type AuthUser } from "../stores/auth-store.js";
import { memoryBackend, withBackend, type CacheHandle } from "../lib/idb-cache.js";
import { z, ZodError } from "zod";
import type { QueueAuthor, QueuedEventDayOp, createEventDayQueue } from "../lib/event-day-offline-queue.js";
import { setTokenGetter } from "../api/auth-bridge.js";
import { giveExpected, numbersReading, numbersWritten } from "../test/event-numbers.js";
import { forgetUnsentWords } from "../lib/unsent-words.js";

// These pages now wear the app shell (DashboardLayout), which renders a Clerk
// sign-out and fetches the venue name for its topbar. In production every one
// of these routes is withClerk()-wrapped so both are real; here they are
// stubbed so each spec keeps testing its PAGE, not the chrome around it.
vi.mock("@clerk/react", () => ({
  useClerk: () => ({ signOut: vi.fn() }),
}));

vi.mock("../api/spaces.js", () => ({
  getVenue: vi.fn().mockResolvedValue({ id: "venue-1", name: "Trades Hall" }),
}));

vi.mock("../components/dashboard/NotificationCenter.js", () => ({
  NotificationCenter: () => null,
}));


const {
  mockGetEventDayOpsBoard,
  mockUpdateOpsTaskStatus,
  mockCreateEventDayIssue,
  mockUpdateEventDayIssue,
  mockGetChangesAwaitingAcknowledgement,
  mockGetEventChangeFeed,
  mockGetCalendar,
  mockAcknowledgeEventPlanChange,
  mockListEventChangeAcknowledgements,
  mockAckEventDayOp,
  mockAckEventDayOpIf,
  mockEnqueueEventDayIssueCreate,
  mockEnqueueEventDayTaskStatus,
  mockListPendingEventDayOps,
} = vi.hoisted(() => ({
  mockGetEventDayOpsBoard: vi.fn(),
  mockUpdateOpsTaskStatus: vi.fn(),
  mockCreateEventDayIssue: vi.fn(),
  mockUpdateEventDayIssue: vi.fn(),
  mockGetChangesAwaitingAcknowledgement: vi.fn(),
  // The every-change feed: read only while an older API lacks the answer above.
  mockGetEventChangeFeed: vi.fn(),
  mockGetCalendar: vi.fn(),
  mockAcknowledgeEventPlanChange: vi.fn(),
  mockListEventChangeAcknowledgements: vi.fn(),
  mockAckEventDayOp: vi.fn(),
  mockAckEventDayOpIf: vi.fn(),
  mockEnqueueEventDayIssueCreate: vi.fn(),
  mockEnqueueEventDayTaskStatus: vi.fn(),
  mockListPendingEventDayOps: vi.fn(),
}));

vi.mock("../api/event-day-ops.js", () => ({
  getEventDayOpsBoard: mockGetEventDayOpsBoard,
  updateOpsTaskStatus: mockUpdateOpsTaskStatus,
  createEventDayIssue: mockCreateEventDayIssue,
  updateEventDayIssue: mockUpdateEventDayIssue,
}));

// What a page does with an event's guest numbers, changed on it (T-1081).
const eventNumbers = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("../api/events.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/events.js")>(),
  getEventNumbers: eventNumbers.get,
  setEventNumbers: eventNumbers.set,
}));

// Whether a line of the pack's sheet was changed since its plan was approved.
const sinceApproved = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../api/hallkeeper-summary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/hallkeeper-summary.js")>(),
  getLinesSinceApproved: sinceApproved.get,
}));
// Who knows the numbers has its own spec (components/shared/guest-numbers).
// Unless a case says otherwise, the API is one from before it.
const numbersSeen = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../api/numbers-seen.js", () => ({ getNumbersSeen: numbersSeen.get, sayTheyKnow: vi.fn(), takeBackSaid: vi.fn() }));

// The hero reads the Diary for the booked hour; the spec supplies it.
vi.mock("../api/diary.js", () => ({
  getCalendar: mockGetCalendar,
}));

vi.mock("../api/notifications.js", () => ({
  getChangesAwaitingAcknowledgement: mockGetChangesAwaitingAcknowledgement,
  getEventChangeFeed: mockGetEventChangeFeed,
  acknowledgeEventPlanChange: mockAcknowledgeEventPlanChange,
  listEventChangeAcknowledgements: mockListEventChangeAcknowledgements,
  // The dashboard shell reads the unread count for its nav chip.
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
}));

vi.mock("../lib/event-day-offline-queue.js", () => ({
  ackEventDayOp: mockAckEventDayOp,
  ackEventDayOpIf: mockAckEventDayOpIf,
  enqueueEventDayIssueCreate: mockEnqueueEventDayIssueCreate,
  enqueueEventDayTaskStatus: mockEnqueueEventDayTaskStatus,
  listPendingEventDayOps: mockListPendingEventDayOps,
}));

// Decision 7: the board is the hallkeeper's surface. The stub records the
// authority prop so the spec can prove the board claims it.
const missionProps: { current: Record<string, unknown> | null } = { current: null };
vi.mock("../components/mission-control/EventMissionControl.js", () => ({
  EventMissionControl: (props: Record<string, unknown>) => {
    missionProps.current = props;
    return <section data-testid="mission-control">Mission Control</section>;
  },
}));

// Who on the client's side can open the event's page reads its own list; its own
// spec covers it (components/shared/client-page/__tests__). The stub records
// what it is about.
vi.mock("../components/shared/client-page/ClientPage.js", () => ({
  ClientPage: (props: { readonly eventId: string; readonly eventName: string; readonly timeZone: string }) => (
    <section data-testid="client-page" data-event-id={props.eventId}>{props.eventName}, {props.timeZone}</section>
  ),
}));

// Supplier passes read their own board beside this one; their own spec covers
// them (components/supplier-passes/__tests__). The stub records the event.
vi.mock("../components/supplier-passes/SupplierPassesSection.js", () => ({
  SupplierPassesSection: (props: { readonly eventId: string }) => (
    <section data-testid="supplier-passes" data-event-id={props.eventId}>Supplier passes</section>
  ),
}));

const NOW = "2026-06-12T09:00:00.000Z";
const SIGN_IN_AGAIN = "Sign in again to send these.";
const HASH = "b".repeat(64);
const EVENT_ID = "00000000-0000-4000-8000-000000003001";
const TASK_ID = "00000000-0000-4000-8000-000000003002";
const PACK_ID = "00000000-0000-4000-8000-000000003003";
/** The layout that the pack was made from. */
const CONFIG_ID = "00000000-0000-4000-8000-000000003007";

// Two people on shift with one tablet.
const FIRST_PERSON = { id: "00000000-0000-4000-8000-0000000000b1", email: "first@hall.test", name: "First Hallkeeper" };
const SECOND_PERSON = { id: "00000000-0000-4000-8000-0000000000b2", email: "second@hall.test", name: "Second Hallkeeper" };
/** The first person, signed in here unless a case says otherwise, as a queued
 *  row names them: only their rows are sent (lib/kept-work.ts). */
const FIRST = { authorUserId: FIRST_PERSON.id, authorName: FIRST_PERSON.name };
/** The same with the venue, as the page itself writes it. */
const FIRST_HERE = { ...FIRST, venueId: "00000000-0000-4000-8000-000000003004" };

function signInAs(person: Pick<AuthUser, "id" | "email" | "name">): void {
  useAuthStore.setState({
    user: { ...person, role: "hallkeeper", platformRole: "none", venueId: "00000000-0000-4000-8000-000000003004" },
    isAuthenticated: true,
    isLoading: false,
  });
}

function signOut(): void {
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true });
}

function task(status: OpsTask["status"] = "todo"): OpsTask {
  return {
    id: TASK_ID,
    handoffPackId: PACK_ID,
    taskGroupId: null,
    phaseId: null,
    kind: "setup",
    title: "Set 12 x Round Table",
    detail: "Place in Centre during Furniture.",
    status,
    sortOrder: 0,
    dueLabel: null,
    sourceRef: "furniture|Centre|Round Table|0",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function boardFixture(): EventDayOpsBoard {
  return {
    event: {
      id: EVENT_ID,
      venueId: "00000000-0000-4000-8000-000000003004",
      createdBy: "00000000-0000-4000-8000-000000003005",
      name: "Morgan event day",
      eventType: "wedding",
      status: "ready_for_ops",
      startsAt: NOW,
      endsAt: null,
      guestCount: 120,
      clientName: "Morgan",
      notes: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    phases: [{
      id: "00000000-0000-4000-8000-000000003006",
      eventId: EVENT_ID,
      spaceId: null,
      templateKey: "arrival",
      name: "Arrival",
      sortOrder: 0,
      startsAt: NOW,
      durationMinutes: 30,
      guestCount: 120,
      opsTasksCount: 1,
      reviewGatesCount: 0,
      densityStatus: "not_checked",
      densityLabel: "Density not checked",
      staffConflictsStatus: "not_checked",
      staffConflictsLabel: "Staff conflicts not checked",
      notes: null,
      createdAt: NOW,
      updatedAt: NOW,
    }],
    handoffPack: {
      pack: {
        id: PACK_ID,
        eventId: EVENT_ID,
        configId: CONFIG_ID,
        snapshotId: "00000000-0000-4000-8000-000000003008",
        snapshotHash: HASH,
        version: 1,
        status: "compiled",
        sourceLabel: "Approved configuration snapshot v1",
        summary: "Internal handoff compiled from approved planning data.",
        createdBy: null,
        compiledAt: NOW,
        updatedAt: NOW,
      },
      taskGroups: [],
      opsTasks: [task()],
      furniturePickList: {
        id: "00000000-0000-4000-8000-000000003009",
        handoffPackId: PACK_ID,
        title: "Pick list",
        totalItems: 12,
        createdAt: NOW,
      },
      pickListItems: [],
      supplierInstructions: [{
        id: "00000000-0000-4000-8000-000000003010",
        handoffPackId: PACK_ID,
        supplierId: null,
        category: "catering",
        title: "Catering arrival",
        detail: "Confirm arrival at staff entrance.",
        arrivalWindow: "16:00-16:30",
        sourceRef: "event-notes",
        sortOrder: 0,
        createdAt: NOW,
      }],
      loadInSequence: [],
      breakdownSequence: [],
      roomFlipPlans: [],
      beoDocument: {
        id: "00000000-0000-4000-8000-000000003011",
        handoffPackId: PACK_ID,
        title: "Internal BEO",
        body: "Internal operations handoff.",
        sourceSnapshotHash: HASH,
        safeStatus: "internal_operations_handoff",
        createdAt: NOW,
      },
      snapshotDiff: {
        id: "00000000-0000-4000-8000-000000003012",
        handoffPackId: PACK_ID,
        previousSnapshotHash: null,
        currentSnapshotHash: HASH,
        addedCount: 0,
        removedCount: 0,
        changedCount: 0,
        summary: "No previous approved snapshot is available for comparison.",
        payload: { added: [], removed: [], changed: [] },
        createdAt: NOW,
      },
    },
    assignments: [],
    issues: [],
    statusUpdates: [],
    setupProgress: {
      totalTasks: 1,
      doneTasks: 0,
      blockedTasks: 0,
      activeTasks: 1,
      percent: 0,
    },
    supplierArrivals: [{
      instructionId: "00000000-0000-4000-8000-000000003010",
      title: "Catering arrival",
      category: "catering",
      arrivalWindow: "16:00-16:30",
      detail: "Confirm arrival at staff entrance.",
      statusLabel: "Expected 16:00-16:30",
    }],
    escalationNotes: [],
    changesSinceLastHandoff: {
      handoffPackId: PACK_ID,
      summary: "No previous approved snapshot is available for comparison.",
      added: [],
      removed: [],
      changed: [],
      currentSnapshotHash: HASH,
      previousSnapshotHash: null,
    },
    sourceStatus: "ready",
  };
}

function calendarBooking(id: string, startsAt: string): Record<string, unknown> {
  return {
    entryType: "booking", id, spaceId: "00000000-0000-4000-8000-000000003061",
    kind: "ink", status: "active", state: "ink", title: "Morgan event day", eventType: "wedding",
    startsAt, endsAt: "2026-06-12T20:00:00.000Z",
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId: EVENT_ID, seriesId: null,
  };
}

function openIssueFixture(): EventDayIssue {
  return {
    id: "00000000-0000-4000-8000-000000003050",
    eventId: EVENT_ID,
    phaseId: null,
    opsTaskId: null,
    title: "Chair delivery short",
    detail: "Eight chairs missing from the delivery.",
    status: "open",
    severity: "attention",
    source: "hallkeeper",
    reportedBy: null,
    assignedTo: null,
    escalationNote: null,
    createdAt: NOW,
    updatedAt: NOW,
    resolvedAt: null,
  };
}

function requiredChangeFixture(): ChangeFeedItem {
  return {
    id: "00000000-0000-4000-8000-000000003030",
    eventId: EVENT_ID,
    venueId: "00000000-0000-4000-8000-000000003004",
    configurationId: null,
    proposalId: null,
    handoffPackId: PACK_ID,
    actorUserId: "00000000-0000-4000-8000-000000003031",
    actorRole: "staff",
    actorLabel: "planner@e2e.test",
    sourceKind: "proposal",
    sourceId: "00000000-0000-4000-8000-000000003032",
    title: "Guest count changed",
    summary: "Guest count moved from 120 to 132 after handoff.",
    beforeSummary: "120 guests",
    afterSummary: "132 guests",
    affectedSurfaces: ["guest_count", "ops_tasks"],
    audienceRoles: ["hallkeeper"],
    riskLevel: "attention",
    requiresHallkeeperAcknowledgement: true,
    createdAt: NOW,
  };
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
      <Routes>
        <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The line under the event's name: date, start hour, time zone, guests.
 *  Hours are read here and nowhere else, because the sync label beside it
 *  ("Updated 08:00") shows the real clock: a bare /08:00/ matched it too
 *  when CI ran at 08:00 in London. */
function heroLine(): string {
  return screen.getByText(/ guests$/u).textContent ?? "";
}

beforeEach(() => {
  signInAs(FIRST_PERSON);
  sinceApproved.get.mockReset();
  sinceApproved.get.mockResolvedValue({ lines: 0, numbers: 0 });
  numbersSeen.get.mockReset().mockRejectedValue(new ApiError(404, "Route not found", "NOT_FOUND"));
  mockGetEventDayOpsBoard.mockReset();
  mockUpdateOpsTaskStatus.mockReset();
  mockCreateEventDayIssue.mockReset();
  mockUpdateEventDayIssue.mockReset();
  mockGetChangesAwaitingAcknowledgement.mockReset();
  mockGetCalendar.mockReset();
  mockGetCalendar.mockResolvedValue({
    venueId: "00000000-0000-4000-8000-000000003004",
    range: { from: NOW, to: NOW },
    rooms: [], entries: [],
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    } },
  });
  mockAcknowledgeEventPlanChange.mockReset();
  mockListEventChangeAcknowledgements.mockReset();
  mockListEventChangeAcknowledgements.mockResolvedValue([]);
  mockAckEventDayOp.mockReset();
  mockAckEventDayOpIf.mockReset();
  mockAckEventDayOpIf.mockResolvedValue(true);
  mockEnqueueEventDayIssueCreate.mockReset();
  mockEnqueueEventDayTaskStatus.mockReset();
  mockListPendingEventDayOps.mockReset();
  mockListPendingEventDayOps.mockResolvedValue([]);
  mockGetChangesAwaitingAcknowledgement.mockResolvedValue([]);
  mockGetEventChangeFeed.mockReset();
  mockGetEventChangeFeed.mockResolvedValue([]);
  mockAcknowledgeEventPlanChange.mockResolvedValue({
    id: "00000000-0000-4000-8000-000000003020",
    changeId: "00000000-0000-4000-8000-000000003021",
    eventId: EVENT_ID,
    acknowledgedBy: "00000000-0000-4000-8000-000000003022",
    acknowledgedByRole: "hallkeeper",
    note: null,
    createdAt: NOW,
  });
  mockEnqueueEventDayIssueCreate.mockResolvedValue(undefined);
  mockEnqueueEventDayTaskStatus.mockResolvedValue(undefined);
  mockAckEventDayOp.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  signOut();
  vi.restoreAllMocks();
});

/** The client's own words for a change that was taken and whose answer could not be read. */
const UNREAD = "It reached us, but the answer could not be read.";

describe("EventDayOpsPage", () => {
  it("is what Write down in the header is about, for as long as it is open", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    expect(openRecord()).toEqual({ kind: "event", id: EVENT_ID });
    cleanup();
    expect(openRecord()).toBeNull();
  });

  it("keeps task activity visible until an offline write is persisted, then settles", async () => {
    let resolveQueue: (() => void) | undefined;
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockUpdateOpsTaskStatus.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    mockEnqueueEventDayTaskStatus.mockReturnValue(new Promise<void>((resolve) => { resolveQueue = resolve; }));
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByText("Done"));
    await waitFor(() => { expect(mockEnqueueEventDayTaskStatus).toHaveBeenCalled(); });
    expect(screen.getByText("Saving event-day changes…").closest('[role="status"]')?.querySelector("[data-activity-indicator]")).not.toBeNull();
    await act(() => { resolveQueue?.(); return Promise.resolve(); });
    expect(screen.queryByText("Saving event-day changes…")).toBeNull();
    expect(screen.getByText("Task saved on this device and will sync when the connection returns.")).toBeTruthy();
  });

  it("settles task activity and exposes a failed offline persistence attempt", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockUpdateOpsTaskStatus.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    mockEnqueueEventDayTaskStatus.mockRejectedValue(new Error("storage unavailable"));
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByText("Done"));
    expect(await screen.findByText("Task could not be saved on this device. Please try again.")).toBeTruthy();
    expect(screen.queryByText("Saving event-day changes…")).toBeNull();
    expect(screen.getByText("To do")).toBeTruthy();
  });

  it("shows issue activity only during a real request and clears it after rejection", async () => {
    let rejectIssue: ((reason: ApiError) => void) | undefined;
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockCreateEventDayIssue.mockReturnValue(new Promise<never>((_resolve, reject) => { rejectIssue = reject; }));
    renderPage();
    await screen.findByText("Issue report");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supplier late" } });
    fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Ten minutes behind the planning window." } });
    const submit = screen.getByRole("button", { name: "Log issue" });
    expect(submit.querySelector("[data-activity-indicator]")).toBeNull();
    fireEvent.click(submit);
    expect(submit.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(submit.getAttribute("aria-busy")).toBe("true");
    await act(() => { rejectIssue?.(new ApiError(400, "Invalid issue", "VALIDATION_ERROR")); return Promise.resolve(); });
    expect(submit.querySelector("[data-activity-indicator]")).toBeNull();
    expect(submit.getAttribute("aria-busy")).toBe("false");
    expect(screen.getByText("Issue could not be logged. Check the wording and try again.")).toBeTruthy();
  });

  it("renders the mobile event-day board sections", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();

    expect(await screen.findByText("Morgan event day")).toBeTruthy();
    expect(screen.getByText("Phase timeline")).toBeTruthy();
    expect(screen.getByText("Setup progress")).toBeTruthy();
    expect(screen.getByText("Task checklist")).toBeTruthy();
    expect(screen.getByText("Issue report")).toBeTruthy();
    expect(screen.getByText("Supplier arrivals")).toBeTruthy();
    // The event's supplier passes sit on the same board, for the same event.
    expect(screen.getByTestId("supplier-passes").getAttribute("data-event-id")).toBe(EVENT_ID);
    // So does who on the client's side can open its own page, before the documents and the tasks.
    const clientPage = screen.getByTestId("client-page");
    expect(clientPage.getAttribute("data-event-id")).toBe(EVENT_ID);
    expect(clientPage.textContent).toBe("Morgan event day, Europe/London");
    expect(clientPage.compareDocumentPosition(screen.getByRole("heading", { name: "Working documents" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open current setup sheet" }).getAttribute("href"))
      .toBe("/hallkeeper/00000000-0000-4000-8000-000000003007?eventId=00000000-0000-4000-8000-000000003001");
    expect(screen.getByRole("link", { name: "Open version 1 handoff" }).getAttribute("href"))
      .toBe(`/ops/handoff/${PACK_ID}`);
  });

  it("reads the board and its change feed together, and draws the board once both have answered", async () => {
    let resolveBoard: (board: EventDayOpsBoard) => void = () => undefined;
    let resolveFeed: (items: ChangeFeedItem[]) => void = () => undefined;
    const boardRead = new Promise<EventDayOpsBoard>((resolve) => { resolveBoard = resolve; });
    const feedRead = new Promise<ChangeFeedItem[]>((resolve) => { resolveFeed = resolve; });
    mockGetEventDayOpsBoard.mockReturnValue(boardRead);
    mockGetChangesAwaitingAcknowledgement.mockReturnValue(feedRead);
    renderPage();

    // Both reads are out before either answers.
    await waitFor(() => { expect(mockGetChangesAwaitingAcknowledgement).toHaveBeenCalledWith(EVENT_ID); });
    expect(mockGetEventDayOpsBoard).toHaveBeenCalledWith(EVENT_ID);
    expect(screen.getByRole("heading", { level: 1, name: "Loading event-day board" })).toBeTruthy();

    // The board alone does not draw the page: its changes are not known yet,
    // and "No changes awaiting acknowledgement" would be a guess.
    await act(async () => { resolveBoard(boardFixture()); await boardRead; });
    expect(screen.getByRole("heading", { level: 1, name: "Loading event-day board" })).toBeTruthy();
    expect(screen.queryByText("No changes awaiting acknowledgement.")).toBeNull();

    await act(async () => { resolveFeed([requiredChangeFixture()]); await feedRead; });
    expect(screen.getByRole("heading", { level: 1, name: "Morgan event day" })).toBeTruthy();
    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    expect(screen.queryByText("Loading event-day board")).toBeNull();
  });

  it("names an event stored without a name by its occasion and the venue's day (the event-name ruling)", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), event: { ...boardFixture().event, name: "" } });
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Wedding, 12 June 2026" })).toBeTruthy();
  });

  it("leaves a guest count nobody has stated off the line under the event's name, and says a stated one", async () => {
    // An event holds 0 until someone gives a count: 0 is not a count of guests.
    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), event: { ...boardFixture().event, guestCount: 0 } });
    renderPage();
    const heading = await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
    const line = heading.nextElementSibling?.textContent ?? "";
    expect(line).toMatch(/\d{2}:\d{2}/u);
    expect(line).not.toMatch(/guests|\u00b7\s*$/u);
    cleanup();
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
    expect(heroLine()).toMatch(/\d{2}:\d{2}.* \u00b7 120 guests$/u);
  });

  it("says the board is unavailable when the board cannot be read, without waiting for the feed, and Retry reads both again", async () => {
    mockGetEventDayOpsBoard.mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockReturnValueOnce(new Promise<ChangeFeedItem[]>(() => undefined));
    renderPage();

    expect(await screen.findByRole("heading", { level: 1, name: "Event-day board unavailable" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Morgan event day" })).toBeTruthy();
    expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(2);
    expect(mockGetChangesAwaitingAcknowledgement).toHaveBeenCalledTimes(2);
  });

  it("says that the board is not theirs where it belongs to another venue, with a way on, no Retry and nobody to ask who could not help", async () => {
    mockGetEventDayOpsBoard.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Not open to your account" })).toBeTruthy();
    expect(screen.getByText("This event-day board belongs to another venue, or your role has changed. An account works at one venue only.")).toBeTruthy();
    expect(screen.queryByText(/venue admin/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open today's Day Board" }).getAttribute("href")).toBe("/hallkeeper/today");
  });

  it("sends whoever's sign-in is not let in to their own venue admin", async () => {
    mockGetEventDayOpsBoard.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Access needed" })).toBeTruthy();
    expect(screen.getByText("Ask your venue admin to grant access.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open today's Day Board" })).toBeNull();
  });

  it.each([
    ["came from something in front of the server, such as a filter", "UNKNOWN"],
    ["is about an email address that is not confirmed", "EMAIL_UNVERIFIED"],
  ])("sends nobody to an admin who could not help, where the refusal %s", async (_what, code) => {
    mockGetEventDayOpsBoard.mockRejectedValueOnce(new ApiError(403, "Forbidden", code));
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Event-day board unavailable" })).toBeTruthy();
    expect(screen.queryByText(/venue admin/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Morgan event day" })).toBeTruthy();
  });

  it.each([
    ["names none", new ApiError(404, "Event not found", "NOT_FOUND")],
    ["was cut short", new ApiError(400, "Validation failed", "VALIDATION_ERROR")],
  ])("says that there is no such event where the link %s, and lets it be tried again", async (_what, refusal) => {
    mockGetEventDayOpsBoard.mockRejectedValueOnce(refusal);
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "No event at this address" })).toBeTruthy();
    expect(screen.getByText("The event may have been removed, or the link is not complete. Check the link you were sent.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Morgan event day" })).toBeTruthy();
  });

  it("keeps the board when only its change feed cannot be read, and never takes the failure for no changes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // 14:05 in Glasgow.
      vi.setSystemTime(new Date("2026-06-11T13:05:00.000Z"));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      renderPage();

      expect(await screen.findByRole("heading", { level: 1, name: "Morgan event day" })).toBeTruthy();
      expect(screen.queryByText("Event-day board unavailable")).toBeNull();
      expect(await screen.findByText("Couldn't read the changes, so what waits for acknowledgement is not known yet. Trying every 10 seconds since 14:05.")).toBeTruthy();
      expect(screen.queryByText("No changes awaiting acknowledgement.")).toBeNull();

      // Tried again and read: the notice goes, and the changes are listed.
      mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText("Guest count changed")).toBeTruthy();
      expect(screen.queryByTestId("change-feed-notice")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says it is trying again, joins a read already out, and says what the retry found", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-06-11T13:05:00.000Z"));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      renderPage();
      await screen.findByTestId("change-feed-notice");
      await waitFor(() => { expect(screen.getByTestId("change-feed-heard").textContent).toBe("Couldn't read the changes at 14:05."); });

      // Two minutes on, a retry that also fails: it works, then says so.
      vi.setSystemTime(new Date("2026-06-11T13:07:00.000Z"));
      let fail: ((reason: Error) => void) | undefined;
      mockGetChangesAwaitingAcknowledgement.mockImplementationOnce(() => new Promise<ChangeFeedItem[]>((_resolve, reject) => { fail = reject; }));
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      const trying = screen.getByRole("button", { name: "Trying again…" });
      expect(trying.getAttribute("aria-busy")).toBe("true");
      expect((trying as HTMLButtonElement).disabled).toBe(true);
      expect(trying.querySelector("[data-activity-indicator]")).not.toBeNull();
      await act(async () => { fail?.(new ApiError(0, "Network error", "NETWORK_ERROR")); await Promise.resolve(); });
      expect(await screen.findByText("Couldn't read the changes, so what waits for acknowledgement is not known yet. Trying every 10 seconds since 14:05. Tried again at 14:07.")).toBeTruthy();
      await waitFor(() => { expect(screen.getByTestId("change-feed-heard").textContent).toBe("Tried again at 14:07. The changes still could not be read."); });
      // The focus had fallen to the page while it worked; it is handed back.
      await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" })); });

      // A retry that reads: the notice goes, the focus moves to the section's
      // heading, and it is said that the changes were read.
      vi.setSystemTime(new Date("2026-06-11T13:08:00.000Z"));
      mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
      const again = screen.getByRole("button", { name: "Try again" });
      again.focus();
      fireEvent.click(again);
      expect(await screen.findByText("Guest count changed")).toBeTruthy();
      expect(screen.queryByTestId("change-feed-notice")).toBeNull();
      await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Required acknowledgements" })); });
      await waitFor(() => { expect(screen.getByTestId("change-feed-heard").textContent).toBe("The changes were read again at 14:08."); });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps saying since when the reads have failed, rather than a new time at every poll", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-06-11T13:05:00.000Z"));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      renderPage();
      await screen.findByTestId("change-feed-notice");
      await waitFor(() => { expect(screen.getByTestId("change-feed-heard").textContent).toBe("Couldn't read the changes at 14:05."); });
      const said = screen.getByTestId("change-feed-heard").firstElementChild;
      expect(said).not.toBeNull();
      for (const minute of ["13:06", "13:07", "13:08"]) {
        vi.setSystemTime(new Date(`2026-06-11T${minute}:00.000Z`));
        fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
        await waitFor(() => { expect(screen.getByRole("button", { name: "Sync pending event-day changes" }).getAttribute("aria-busy")).toBe("false"); });
      }
      expect(mockGetChangesAwaitingAcknowledgement.mock.calls.length).toBeGreaterThanOrEqual(4);
      expect(screen.getByTestId("change-feed-notice").textContent).toContain("since 14:05.");
      // Nothing new was said: the same saying stands.
      expect(screen.getByTestId("change-feed-heard").firstElementChild).toBe(said);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never shows one event's changes on another's board, whatever answers late", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003099";
    const otherBoard: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day" } };
    const navigateTo: { current: ((path: string) => void) | null } = { current: null };
    function Navigator(): null {
      const navigate = useNavigate();
      navigateTo.current = (path) => { void navigate(path); };
      return null;
    }
    mockGetEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === OTHER_EVENT ? otherBoard : boardFixture()));
    mockGetChangesAwaitingAcknowledgement.mockResolvedValueOnce([requiredChangeFixture()]);
    render(
      <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
        <Navigator />
        <Routes>
          <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Guest count changed")).toBeTruthy();

    // A sync for this event sets out; its read is still out when the other
    // event is opened, whose own changes cannot be read.
    let late: ((items: ChangeFeedItem[]) => void) | undefined;
    mockGetChangesAwaitingAcknowledgement.mockImplementation((id: string) => (id === EVENT_ID
      ? new Promise<ChangeFeedItem[]>((resolve) => { late = resolve; })
      : Promise.reject(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))));
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    await waitFor(() => { expect(late).toBeDefined(); });
    act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    await act(async () => { late?.([requiredChangeFixture()]); await Promise.resolve(); });

    expect(await screen.findByTestId("change-feed-notice")).toBeTruthy();
    expect(screen.queryByText("Guest count changed")).toBeNull();
    expect(screen.getByTestId("change-feed-notice").textContent).toMatch(/^Couldn't read the changes, so what waits/u);

    // This event's Try again reads this event, whatever was out for the last.
    const reads = mockGetChangesAwaitingAcknowledgement.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(mockGetChangesAwaitingAcknowledgement.mock.calls.length).toBe(reads + 1); });
    expect(mockGetChangesAwaitingAcknowledgement).toHaveBeenLastCalledWith(OTHER_EVENT);
  });

  it("lets a retry on the event now open read it, even while the last event's retry is still out", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003098";
    const otherBoard: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day" } };
    const navigateTo: { current: ((path: string) => void) | null } = { current: null };
    function Navigator(): null {
      const navigate = useNavigate();
      navigateTo.current = (path) => { void navigate(path); };
      return null;
    }
    mockGetEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === OTHER_EVENT ? otherBoard : boardFixture()));
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    render(
      <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
        <Navigator />
        <Routes>
          <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByTestId("change-feed-notice");
    // This event's retry is still out when the other event is opened.
    mockGetChangesAwaitingAcknowledgement.mockImplementationOnce(() => new Promise<ChangeFeedItem[]>(() => undefined));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    await screen.findByTestId("change-feed-notice");
    const calls = mockGetChangesAwaitingAcknowledgement.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(mockGetChangesAwaitingAcknowledgement.mock.calls.length).toBe(calls + 1); });
    expect(mockGetChangesAwaitingAcknowledgement).toHaveBeenLastCalledWith(OTHER_EVENT);
  });

  /** The router draws a navigation as a transition, as the app's does, unless
   *  `useTransitions` is false: then flushSync draws it, and starts the next
   *  board's reading, before it returns. */
  function renderNavigable(useTransitions?: false): { readonly navigateTo: { current: ((path: string) => void) | null } } {
    const navigateTo: { current: ((path: string) => void) | null } = { current: null };
    function Navigator(): null {
      const navigate = useNavigate();
      navigateTo.current = (path) => { void navigate(path); };
      return null;
    }
    render(
      <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]} useTransitions={useTransitions}>
        <Navigator />
        <Routes>
          <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    return { navigateTo };
  }

  it("keeps a late refresh of the last event, and its late first load, off the event now open", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003096";
    const otherBoard: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day" } };
    let lateBoard: ((board: EventDayOpsBoard) => void) | undefined;
    let boardReads = 0;
    mockGetEventDayOpsBoard.mockImplementation((id: string) => {
      if (id === OTHER_EVENT) return Promise.resolve(otherBoard);
      boardReads += 1;
      return boardReads === 1 ? Promise.resolve(boardFixture()) : new Promise<EventDayOpsBoard>((resolve) => { lateBoard = resolve; });
    });
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([]);
    mockGetChangesAwaitingAcknowledgement.mockResolvedValueOnce([requiredChangeFixture()]);
    const { navigateTo } = renderNavigable();
    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    // An acknowledgement reads the board again; that read is slow.
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge change" }));
    await waitFor(() => { expect(lateBoard).toBeDefined(); });
    act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    await act(async () => { lateBoard?.(boardFixture()); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Other event day");
    cleanup();

    // The last event's first load lands after the other is open.
    let lateFirst: ((board: EventDayOpsBoard) => void) | undefined;
    mockGetEventDayOpsBoard.mockImplementation((id: string) => (id === OTHER_EVENT
      ? Promise.resolve(otherBoard)
      : new Promise<EventDayOpsBoard>((resolve) => { lateFirst = resolve; })));
    mockGetChangesAwaitingAcknowledgement.mockImplementation((id: string) => (id === OTHER_EVENT
      ? Promise.reject(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
      : Promise.resolve([requiredChangeFixture()])));
    const second = renderNavigable();
    await waitFor(() => { expect(lateFirst).toBeDefined(); });
    act(() => { second.navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    await screen.findByTestId("change-feed-notice");
    await act(async () => { lateFirst?.(boardFixture()); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Other event day");
    expect(screen.queryByText("Guest count changed")).toBeNull();
  });

  it.each([
    ["the account may not", new ApiError(403, "Insufficient permissions", "FORBIDDEN"),
      "Task not updated: your account cannot change this event's tasks. Ask a colleague who can."],
    ["something on the way there refuses it", new ApiError(403, "That did not work (error 403).", "UNKNOWN"),
      "Task not updated: the server did not accept it. Choose it once more to try again."],
    ["the task is gone", new ApiError(404, "Task not found", "NOT_FOUND"),
      "Task not updated: it is no longer on this event's list. Ask whoever manages this event's plan."],
    ["something on the way there finds nothing", new ApiError(404, "That did not work (error 404).", "UNKNOWN"),
      "Task not updated: the server did not accept it. Choose it once more to try again."],
    ["the session has ended", new ApiError(401, "Unauthorized", "UNAUTHORIZED"),
      "Task not updated: your session has ended. Sign in again, then choose it once more."],
    ["it was taken and the answer cannot be read",
      new ApiError(200, "It reached us, but the answer could not be read.", "RESPONSE_VALIDATION_ERROR", undefined, undefined, "PATCH /ops-tasks/1/status"),
      "It reached us, but the answer could not be read."],
  ])("says what stands and what to do when %s", async (_what, failure, words) => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockUpdateOpsTaskStatus.mockRejectedValue(failure);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    expect(await screen.findByText(words)).toBeTruthy();
  });

  it("never says on one event's board what became of a press on another's, whenever the answer comes", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003093";
    // Both boards hold a task of the same id: only the event it was pressed on tells the two apart.
    const otherBoard: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day" } };
    mockGetEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === OTHER_EVENT ? otherBoard : boardFixture()));
    const saidAnywhere = (): string[] => screen.getAllByRole("status").filter((one) => one.classList.contains("event-day-said")).map((one) => one.textContent ?? "").filter((text) => text !== "");
    const refused = new ApiError(422, "No", "VALIDATION_ERROR");
    mockUpdateOpsTaskStatus.mockRejectedValueOnce(refused);
    const { navigateTo } = renderNavigable();
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await screen.findByText("Task not updated: the server did not accept it. Choose it once more to try again.");

    // What was already said stays with the event it was said of.
    act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    await screen.findByRole("button", { name: "Start" });
    await waitFor(() => { expect(saidAnywhere()).toEqual([]); });

    // An answer that comes once the other event is open is not said there either.
    act(() => { navigateTo.current?.(`/ops/events/${EVENT_ID}`); });
    expect(await screen.findByRole("heading", { level: 1, name: boardFixture().event.name })).toBeTruthy();
    let refuse: () => void = () => { throw new Error("The press was never sent"); };
    mockUpdateOpsTaskStatus.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = () => { reject(refused); }; }));
    const calls = mockUpdateOpsTaskStatus.mock.calls.length;
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await waitFor(() => { expect(mockUpdateOpsTaskStatus.mock.calls.length).toBe(calls + 1); });
    act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    await act(async () => { refuse(); await new Promise((resolve) => { setTimeout(resolve, 40); }); });
    expect(saidAnywhere()).toEqual([]);
  });

  it("keeps the last event's late answers off the next event's page even before its own board lands", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003094";
    const otherBoard: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day" } };
    let lateBoard: ((board: EventDayOpsBoard) => void) | undefined;
    let otherLands: ((board: EventDayOpsBoard) => void) | undefined;
    let boardReads = 0;
    mockGetEventDayOpsBoard.mockImplementation((id: string) => {
      if (id === OTHER_EVENT) return new Promise<EventDayOpsBoard>((resolve) => { otherLands = resolve; });
      boardReads += 1;
      return boardReads === 1 ? Promise.resolve(boardFixture()) : new Promise<EventDayOpsBoard>((resolve) => { lateBoard = resolve; });
    });
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
    const { navigateTo } = renderNavigable();
    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge change" }));
    await waitFor(() => { expect(lateBoard).toBeDefined(); });
    act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    // The last event's refresh lands while the next event's board is still out.
    await act(async () => { lateBoard?.(boardFixture()); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.queryByRole("heading", { level: 1, name: "Morgan event day" })).toBeNull();
    await act(async () => { otherLands?.(otherBoard); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    cleanup();

    // The last event's first load fails after the next event is open.
    let failFirst: ((reason: Error) => void) | undefined;
    mockGetEventDayOpsBoard.mockImplementation((id: string) => (id === OTHER_EVENT
      ? Promise.resolve(otherBoard)
      : new Promise<EventDayOpsBoard>((_resolve, reject) => { failFirst = reject; })));
    const second = renderNavigable();
    await waitFor(() => { expect(failFirst).toBeDefined(); });
    act(() => { second.navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    await act(async () => { failFirst?.(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE")); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Other event day");
    expect(screen.queryByText("Event-day board unavailable")).toBeNull();
  });

  it("lets Try again join the read already out rather than send another", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    renderPage();
    await screen.findByTestId("change-feed-notice");
    // A task marked done reads the board again; that read is still out.
    let land: ((items: ChangeFeedItem[]) => void) | undefined;
    mockGetChangesAwaitingAcknowledgement.mockImplementationOnce(() => new Promise<ChangeFeedItem[]>((resolve) => { land = resolve; }));
    mockUpdateOpsTaskStatus.mockResolvedValue(task("done"));
    fireEvent.click(screen.getByText("Done"));
    await waitFor(() => { expect(land).toBeDefined(); });
    const reads = mockGetChangesAwaitingAcknowledgement.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: "Trying again…" })).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(mockGetChangesAwaitingAcknowledgement.mock.calls.length).toBe(reads);
    await act(async () => { land?.([requiredChangeFixture()]); await Promise.resolve(); });
    expect(await screen.findByText("Guest count changed")).toBeTruthy();
  });

  it("never takes the focus from where someone went while a retry read", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    renderPage();
    await screen.findByTestId("change-feed-notice");
    let land: ((items: ChangeFeedItem[]) => void) | undefined;
    mockGetChangesAwaitingAcknowledgement.mockImplementationOnce(() => new Promise<ChangeFeedItem[]>((resolve) => { land = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // While it reads, the hallkeeper starts writing an issue.
    const title = screen.getByLabelText("Title");
    title.focus();
    await act(async () => { land?.([requiredChangeFixture()]); await Promise.resolve(); });
    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(document.activeElement).toBe(title);
  });

  it("says each answer to a retry, even in words said a moment before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-06-11T13:07:05.000Z"));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      renderPage();
      await screen.findByTestId("change-feed-notice");
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => { expect(screen.getByTestId("change-feed-heard").textContent).toBe("Tried again at 14:07. The changes still could not be read."); });
      const first = screen.getByTestId("change-feed-heard").firstElementChild;
      vi.setSystemTime(new Date("2026-06-11T13:07:35.000Z"));
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => { expect(screen.getByTestId("change-feed-heard").firstElementChild).not.toBe(first); });
      expect(screen.getByTestId("change-feed-heard").textContent).toBe("Tried again at 14:07. The changes still could not be read.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says nothing failed when a later read found the changes before a retry's older read failed", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    renderPage();
    await screen.findByTestId("change-feed-notice");
    // The retry's read is slow; a sync sets out after it and finds the changes.
    let failRetry: ((reason: Error) => void) | undefined;
    mockGetChangesAwaitingAcknowledgement.mockImplementationOnce(() => new Promise<ChangeFeedItem[]>((_resolve, reject) => { failRetry = reject; }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(failRetry).toBeDefined(); });
    mockGetChangesAwaitingAcknowledgement.mockResolvedValueOnce([requiredChangeFixture()]);
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    await act(async () => { failRetry?.(new ApiError(0, "Network error", "NETWORK_ERROR")); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.queryByTestId("change-feed-notice")).toBeNull();
    expect(screen.getByText("Guest count changed")).toBeTruthy();
    expect(screen.getByTestId("change-feed-heard").textContent).not.toMatch(/still could not be read/u);
  });

  it("says the failure aloud once, on the venue's own clock, waiting for the venue to be read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // Nobody is signed in, so the board alone asks for its venue, once.
      signOut();
      // A venue in New York: 13:05Z is 09:05 on its walls. The venue answers late.
      let venueLands: ((venue: Awaited<ReturnType<typeof getVenue>>) => void) | undefined;
      vi.mocked(getVenue).mockImplementationOnce(() => new Promise((resolve) => { venueLands = resolve; }));
      vi.setSystemTime(new Date("2026-06-11T13:05:00.000Z"));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      const said: string[] = [];
      const observer = new MutationObserver(() => {
        const text = document.querySelector("[data-testid=change-feed-heard]")?.textContent ?? "";
        if (text !== "" && said[said.length - 1] !== text) said.push(text);
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      renderPage();
      await screen.findByTestId("change-feed-notice");
      await waitFor(() => { expect(venueLands).toBeDefined(); });
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
      await act(async () => { venueLands?.({ id: "venue-1", name: "Harbour Hall", timezone: "America/New_York" } as Awaited<ReturnType<typeof getVenue>>); await Promise.resolve(); });
      await waitFor(() => { expect(screen.getByTestId("change-feed-heard").textContent).toBe("Couldn't read the changes at 09:05."); });
      observer.disconnect();
      expect(said).toEqual(["Couldn't read the changes at 09:05."]);
      expect(screen.getByTestId("change-feed-notice").textContent).toContain("since 09:05.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the changes a read found, whatever a read that set out later failed to find", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    renderPage();
    await screen.findByTestId("change-feed-notice");
    // The retry's read is slow, and will find the change.
    let landRetry: ((items: ChangeFeedItem[]) => void) | undefined;
    mockGetChangesAwaitingAcknowledgement.mockImplementationOnce(() => new Promise<ChangeFeedItem[]>((resolve) => { landRetry = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(landRetry).toBeDefined(); });
    // A sync sets out after it; its read cannot read the changes, and lands first.
    const reads = mockGetChangesAwaitingAcknowledgement.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    await waitFor(() => { expect(mockGetChangesAwaitingAcknowledgement.mock.calls.length).toBe(reads + 1); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    await act(async () => { landRetry?.([requiredChangeFixture()]); await Promise.resolve(); });
    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.queryByTestId("change-feed-notice")).toBeNull();
    expect(screen.getByTestId("change-feed-heard").textContent).not.toMatch(/still could not be read/u);
  });

  it("keeps the board a later read drew when an older read of it lands after", async () => {
    const renamed: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, name: "Morgan event day, as amended" } };
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    renderPage();
    await screen.findByTestId("change-feed-notice");
    // The retry's board read is slow and will answer with the board as it was.
    let landOld: ((board: EventDayOpsBoard) => void) | undefined;
    mockGetEventDayOpsBoard.mockImplementationOnce(() => new Promise<EventDayOpsBoard>((resolve) => { landOld = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(landOld).toBeDefined(); });
    // A sync sets out after it and draws the board as amended.
    mockGetEventDayOpsBoard.mockResolvedValueOnce(renamed);
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Morgan event day, as amended" })).toBeTruthy();
    await act(async () => { landOld?.(boardFixture()); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Morgan event day, as amended");
  });

  it("keeps a task done when a reading that set out before the press lands after it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const minutesOn = (minutes: number): string => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
      const first = (status: OpsTask["status"], updatedAt: string, title = "Set 12 x Round Table"): OpsTask => ({ ...task(status), updatedAt, title });
      const second = (status: OpsTask["status"], updatedAt: string): OpsTask => ({
        ...task(status), id: "00000000-0000-4000-8000-000000003088", title: "Dress the top table",
        sourceRef: "furniture|Centre|Top Table|1", sortOrder: 1, updatedAt,
      });
      // A reading as the server gives it: the tasks as they stood when it was taken, and its own count of them.
      const reading = (...opsTasks: OpsTask[]): EventDayOpsBoard => {
        const board = boardFixture();
        if (board.handoffPack === null) throw new Error("The board has a handoff");
        const count = (...statuses: OpsTask["status"][]): number => opsTasks.filter((one) => statuses.includes(one.status)).length;
        return {
          ...board,
          handoffPack: { ...board.handoffPack, opsTasks },
          setupProgress: {
            totalTasks: opsTasks.length,
            doneTasks: count("done"),
            blockedTasks: count("blocked"),
            activeTasks: count("todo", "in_progress"),
            percent: Math.round((count("done") / opsTasks.length) * 100),
          },
        };
      };
      const row = (title: string): HTMLElement => {
        const article = screen.getByText(title).closest("article");
        if (article === null) throw new Error(`No row for ${title}`);
        return article;
      };
      const statusOf = (title: string): string => row(title).querySelector("span")?.textContent ?? "";
      const tenSecondsPass = async (): Promise<void> => {
        await act(async () => { vi.advanceTimersByTime(10_000); await Promise.resolve(); });
      };
      let landHeld: ((board: EventDayOpsBoard) => void) | undefined;
      mockGetEventDayOpsBoard
        .mockResolvedValueOnce(reading(first("todo", NOW), second("todo", NOW)))
        .mockImplementationOnce(() => new Promise<EventDayOpsBoard>((resolve) => { landHeld = resolve; }));
      renderPage();
      await screen.findByText("Dress the top table");
      await tenSecondsPass();
      expect(landHeld).toBeDefined();

      mockUpdateOpsTaskStatus.mockResolvedValue(first("done", minutesOn(1)));
      fireEvent.click(within(row("Set 12 x Round Table")).getByRole("button", { name: "Done" }));
      await screen.findByText("Task status updated.");
      expect(statusOf("Set 12 x Round Table")).toBe("Done");
      // The press joined the reading already out: none newer is coming to put it right.
      expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(2);

      // Taken before Done was written, and after a colleague started the other task and two tables were added to this one.
      await act(async () => { landHeld?.(reading(first("todo", NOW, "Set 14 x Round Table"), second("in_progress", minutesOn(0.5)))); await Promise.resolve(); });
      await waitFor(() => { expect(statusOf("Dress the top table")).toBe("In progress"); });
      expect(statusOf("Set 14 x Round Table")).toBe("Done");
      expect(screen.getByText("1 of 2 tasks done.")).toBeTruthy();
      expect(screen.getByText("50% done")).toBeTruthy();

      // A newer write is drawn as read: a colleague has blocked the task since.
      mockGetEventDayOpsBoard.mockResolvedValue(reading(first("blocked", minutesOn(3)), second("in_progress", minutesOn(0.5))));
      await tenSecondsPass();
      await waitFor(() => { expect(statusOf("Set 12 x Round Table")).toBe("Blocked"); });
      expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(3);
      expect(screen.getByText("0 of 2 tasks done.")).toBeTruthy();
      expect(screen.getByText("1 blocked")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the focus on a Try again that stays, when a read that found the changes and a newer one that did not answer together", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    renderPage();
    await screen.findByTestId("change-feed-notice");
    const button = screen.getByRole("button", { name: "Try again" });
    // An older read (a task's refresh) will find the changes; a newer one (a sync) will not.
    let landOlder: ((items: ChangeFeedItem[]) => void) | undefined;
    let failNewer: ((reason: Error) => void) | undefined;
    mockGetChangesAwaitingAcknowledgement.mockImplementationOnce(() => new Promise<ChangeFeedItem[]>((resolve) => { landOlder = resolve; }));
    mockUpdateOpsTaskStatus.mockResolvedValue(task("done"));
    fireEvent.click(screen.getByText("Done"));
    await waitFor(() => { expect(landOlder).toBeDefined(); });
    mockGetChangesAwaitingAcknowledgement.mockImplementationOnce(() => new Promise<ChangeFeedItem[]>((_resolve, reject) => { failNewer = reject; }));
    fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    await waitFor(() => { expect(failNewer).toBeDefined(); });
    act(() => { button.focus(); });
    await act(async () => {
      landOlder?.([requiredChangeFixture()]);
      for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
      failNewer?.(new ApiError(0, "Network error", "NETWORK_ERROR"));
      for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
    });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    // The newest read failed, so the notice and its button stay, with the focus.
    expect(screen.getByTestId("change-feed-notice")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" }));
  });

  // L9: the queue also holds the Day Board's facts and request steps; this
  // page replays only its own, and never sends a request step as an issue.
  it("leaves the Day Board's request steps and facts in the queue for that screen", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockCreateEventDayIssue.mockResolvedValue(openIssueFixture());
    const issue = {
      kind: "issue_create" as const, queueKey: "issue:issue-a", eventId: "event-1", queuedAt: "2026-10-29T18:39:00.000Z", ...FIRST,
      input: { title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" as const },
    };
    mockListPendingEventDayOps.mockResolvedValue([
      {
        kind: "request_step", queueKey: "request:00000000-0000-4000-8000-00000000e001",
        venueId: "00000000-0000-4000-8000-00000000a001", requestId: "00000000-0000-4000-8000-00000000d001",
        bookingId: null, summary: "Chairs × 10", transition: { to: "accepted" }, expectedState: "sent", expectedOwnerUserId: null,
        commandId: "00000000-0000-4000-8000-00000000e001", authorUserId: "00000000-0000-4000-8000-0000000000ff",
        authorName: "Elaine", queuedAt: "2026-10-29T18:38:00.000Z",
      },
      {
        kind: "observation_record", queueKey: "observation:00000000-0000-4000-8000-00000000c001",
        venueId: "00000000-0000-4000-8000-00000000a001", queuedAt: "2026-10-29T18:38:30.000Z",
        input: {
          bookingId: "00000000-0000-4000-8000-00000000b001", kind: "doors-open",
          observedAt: "2026-10-29T18:38:30.000Z", idempotencyKey: "00000000-0000-4000-8000-00000000c001",
        },
      },
      issue,
    ]);
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
    act(() => { window.dispatchEvent(new Event("online")); });

    // The issue is last in the queue: once it is acked, every op before it was met.
    await waitFor(() => { expect(mockAckEventDayOp).toHaveBeenCalledWith("issue:issue-a"); });
    expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
    expect(mockCreateEventDayIssue).toHaveBeenCalledWith("event-1", issue.input);
    expect(mockAckEventDayOp).toHaveBeenCalledTimes(1);
    expect(mockUpdateOpsTaskStatus).not.toHaveBeenCalled();
  });

  // The server took it (a 2xx), so nothing on the page may say that it was not logged.
  describe("an issue that was taken and whose answer could not be read", () => {
    const unread = (): ApiError => new ApiError(200, UNREAD, "RESPONSE_VALIDATION_ERROR", undefined, undefined, "POST /events/1/issues");

    it("is not called unlogged when it was just sent, and the board is read again", async () => {
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockCreateEventDayIssue.mockRejectedValue(unread());
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      const reads = mockGetEventDayOpsBoard.mock.calls.length;
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supplier late" } });
      fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Ten minutes behind the planning window." } });
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
      expect(await screen.findByText(UNREAD)).toBeTruthy();
      await waitFor(() => { expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(reads + 1); });
      expect(document.body.textContent).not.toContain("could not be logged");
      // It is no draft any more: left there, it would be sent once more.
      expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("");
      expect(mockEnqueueEventDayIssueCreate).not.toHaveBeenCalled();
    });

    it("leaves the device, and is not listed as refused, when it had waited there", async () => {
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockCreateEventDayIssue.mockRejectedValue(unread());
      mockListPendingEventDayOps.mockResolvedValue([{
        kind: "issue_create", queueKey: "issue:issue-u", eventId: EVENT_ID, queuedAt: "2026-10-29T18:39:00.000Z", ...FIRST,
        input: { title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" },
      }]);
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(mockAckEventDayOp).toHaveBeenCalledWith("issue:issue-u"); });
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
      expect(document.body.textContent).not.toContain("Lift unavailable");
    });
  });

  it("keeps the board a later read drew when the first load fails late", async () => {
    let failFirst: ((reason: Error) => void) | undefined;
    let boardReads = 0;
    mockGetEventDayOpsBoard.mockImplementation(() => {
      boardReads += 1;
      return boardReads === 1
        ? new Promise<EventDayOpsBoard>((_resolve, reject) => { failFirst = reject; })
        : Promise.resolve(boardFixture());
    });
    renderPage();
    await waitFor(() => { expect(failFirst).toBeDefined(); });
    // The connection returns: the queue flushes and reads the board, which lands.
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByRole("heading", { level: 1, name: "Morgan event day" })).toBeTruthy();
    await act(async () => { failFirst?.(new ApiError(0, "Network error", "NETWORK_ERROR")); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Morgan event day");
  });

  it("hands a focus resting on Try again to the heading when a poll reads the changes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      renderPage();
      await screen.findByTestId("change-feed-notice");
      const button = screen.getByRole("button", { name: "Try again" });
      act(() => { button.focus(); });
      mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
      await act(async () => { vi.advanceTimersByTime(10_000); await Promise.resolve(); });
      expect(await screen.findByText("Guest count changed")).toBeTruthy();
      await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Required acknowledgements" })); });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the changes last read when a later read fails, and says from when", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-06-11T13:05:00.000Z"));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockGetChangesAwaitingAcknowledgement.mockResolvedValueOnce([requiredChangeFixture()]);
      renderPage();
      expect(await screen.findByText("Guest count changed")).toBeTruthy();

      // Ten minutes on, the feed cannot be read: what was read stays.
      vi.setSystemTime(new Date("2026-06-11T13:15:00.000Z"));
      mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
      fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
      expect(await screen.findByText("Couldn't refresh the changes since 14:15. Showing them as they were at 14:05.")).toBeTruthy();
      expect(screen.getByText("Guest count changed")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Acknowledge change" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not invent a setup-sheet link when the event has no linked handoff", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), handoffPack: null, sourceStatus: "missing_handoff" });
    renderPage();
    await screen.findByText("Working documents");
    expect(screen.queryByRole("link", { name: "Open current setup sheet" })).toBeNull();
    expect(screen.getByRole("link", { name: "Day Board" }).getAttribute("href")).toBe("/hallkeeper/today");
  });

  describe("a card on the Day Board that links to one issue", () => {
    const urgent: EventDayIssue = { ...openIssueFixture(), id: "00000000-0000-4000-8000-000000003051", title: "Lift is stuck", severity: "urgent" };

    afterEach(() => { window.location.hash = ""; });

    async function rowOf(title: string): Promise<Element | null> {
      return (await screen.findByRole("heading", { name: title })).closest("li");
    }

    it("comes to that issue once the board is read, with the keyboard on it", async () => {
      const comesTo = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
      mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [openIssueFixture(), urgent] });
      window.location.hash = `#issue-${urgent.id}`;
      renderPage();
      const row = await rowOf("Lift is stuck");
      await waitFor(() => { expect(comesTo.mock.contexts).toContain(row); });
      expect(document.activeElement).toBe(row);
      comesTo.mockRestore();
    });

    it("opens as it always did where the address names none, or one that has been closed since", async () => {
      mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [openIssueFixture()] });
      window.location.hash = `#issue-${urgent.id}`;
      renderPage();
      const row = await rowOf("Chair delivery short");
      expect(document.activeElement?.closest("li") ?? null).toBeNull();
      expect(row?.id).toBe(`issue-${openIssueFixture().id}`);
    });
  });

  describe("an event whose handoff nobody has made yet", () => {
    const GRAND_HALL = { id: "00000000-0000-4000-8000-000000003061", name: "Grand Hall", slug: "grand-hall", sortOrder: 1 };
    const SALOON = { id: "00000000-0000-4000-8000-000000003062", name: "Saloon", slug: "saloon", sortOrder: 2 };
    const inThePlanner = (): (string | null)[] => screen.queryAllByRole("link", { name: "Open this event in the planner" }).map((link) => link.getAttribute("href"));
    const words = (): string => [screen.getByText("Working documents").closest("section"), screen.getByText("No handoff pack linked").closest("section")]
      .map((section) => section?.textContent ?? "").join(" ");
    beforeEach(() => {
      mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), handoffPack: null, sourceStatus: "missing_handoff" });
    });

    it.each(["admin", "manager", "staff", "hallkeeper"] as const)("tells the venue's %s, who may make it, where it is made, with the way there", async (role) => {
      useAuthStore.setState({ user: { ...FIRST_PERSON, role, platformRole: "none", venueId: boardFixture().event.venueId } });
      renderPage();
      await screen.findByText("No handoff pack linked");
      expect(words()).toContain("The handoff is made in the planner, from the approved layout.");
      expect(words()).toContain("Make it in the planner once the layout is approved: open Ops and press “Compile ops handoff pack”. Its tasks then show on this page.");
      expect(words()).not.toMatch(/snapshot|office/iu);
      expect(inThePlanner()).toEqual([`/plan?eventId=${EVENT_ID}`, `/plan?eventId=${EVENT_ID}`]);
    });

    it("names the event's own room to the planner once the Diary has said it, and no room for an event in two", async () => {
      const inRoom = (id: string, room: typeof GRAND_HALL): Record<string, unknown> => ({ ...calendarBooking(id, "2026-06-12T07:00:00.000Z"), spaceId: room.id });
      const diary = (...entries: readonly Record<string, unknown>[]): Record<string, unknown> => ({
        venueId: boardFixture().event.venueId, range: { from: NOW, to: NOW }, rooms: [GRAND_HALL, SALOON], entries,
        conflicts: { conflicts: [], checks: {
          inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        } },
      });
      mockGetCalendar.mockResolvedValue(diary(inRoom("00000000-0000-4000-8000-000000003063", GRAND_HALL)));
      renderPage();
      const named = `/plan?eventId=${EVENT_ID}&space=grand-hall`;
      await waitFor(() => { expect(inThePlanner()).toEqual([named, named]); });
      cleanup();

      mockGetCalendar.mockResolvedValue(diary(inRoom("00000000-0000-4000-8000-000000003063", GRAND_HALL), inRoom("00000000-0000-4000-8000-000000003064", SALOON)));
      renderPage();
      await waitFor(() => { expect(heroLine()).toContain("08:00"); });
      expect(inThePlanner()).toEqual([`/plan?eventId=${EVENT_ID}`, `/plan?eventId=${EVENT_ID}`]);
    });

    it.each([
      { who: "another venue's staff", role: "staff", venueId: "00000000-0000-4000-8000-000000003099" },
      { who: "the venue's sales, who are off its floor", role: "sales", venueId: "00000000-0000-4000-8000-000000003004" },
    ] as const)("tells $who, who may not make it, whom to ask, and offers no way to a page that would refuse", async ({ role, venueId }) => {
      useAuthStore.setState({ user: { ...FIRST_PERSON, role, platformRole: "none", venueId } });
      renderPage();
      await screen.findByText("No handoff pack linked");
      expect(words().match(/The office makes the handoff from the approved layout\./gu)).toHaveLength(2);
      expect(words()).not.toMatch(/snapshot|planner/iu);
      expect(inThePlanner()).toEqual([]);
    });

    it("says none of it once the event has its handoff", async () => {
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      renderPage();
      await screen.findByText("Working documents");
      expect(screen.queryByText(/The handoff is made|Make it in the planner|The office makes/u)).toBeNull();
      expect(inThePlanner()).toEqual([]);
    });
  });

  it("gives the way to the setup sheet beside a line of it that was changed, and beside no other change", async () => {
    const line: ChangeFeedItem = { ...requiredChangeFixture(), configurationId: CONFIG_ID, handoffPackId: null, sourceKind: "event", sourceId: sheetLineSource(HASH), title: "One line of the setup sheet changed", summary: "Round table: 13, was 12." };
    const plan: ChangeFeedItem = { ...line, id: "00000000-0000-4000-8000-000000003033", sourceKind: "configuration", sourceId: HASH, summary: "A new version was approved." };
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([line, plan, requiredChangeFixture()]);
    renderPage();
    expect(await screen.findByText("Round table: 13, was 12.")).toBeTruthy();
    const links = screen.getAllByRole("link", { name: "Open the setup sheet" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([`/hallkeeper/${CONFIG_ID}?eventId=${EVENT_ID}`]);
    expect(links[0]?.parentElement?.textContent).toContain("Round table: 13, was 12.");
    // As tall as the button beside it, for a thumb.
    expect(links[0]?.classList.contains("event-day-button")).toBe(true);
    expect(readFileSync(resolve("src/pages/EventDayOpsPage.css"), "utf8")).toMatch(/\.event-day-button\s*\{[^}]*min-height: 44px;/u);
  });

  it("says above the pack's tasks that they are from the plan as approved, while a line of its sheet reads otherwise", async () => {
    const words = "Made from the plan as approved. A line has been changed since: the setup sheet has the number that holds.";
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    sinceApproved.get.mockResolvedValue({ lines: 1, numbers: 1 });
    renderPage();
    const said = await screen.findByText(words);
    expect(sinceApproved.get).toHaveBeenCalledWith(CONFIG_ID, EVENT_ID, expect.any(AbortSignal));
    expect(said.compareDocumentPosition(await screen.findByText("Set 12 x Round Table")) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // Looked at again, it is asked again: changed back, there is nothing to say.
    sinceApproved.get.mockResolvedValue({ lines: 0, numbers: 0 });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(screen.queryByText(words)).toBeNull(); });
  });

  it.each([
    ["no line differs", () => Promise.resolve({ lines: 0, numbers: 0 })],
    ["the server does not say", () => Promise.resolve(null)],
    ["the sheet cannot be read", () => Promise.reject(new ApiError(503, "Service unavailable", "UNAVAILABLE"))],
  ])("says nothing of changed lines where %s", async (_when, answer) => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    sinceApproved.get.mockImplementation(answer);
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    await waitFor(() => { expect(sinceApproved.get).toHaveBeenCalled(); });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText(/Made from the plan as approved/u)).toBeNull();
  });

  it("acknowledges required planner or client changes", async () => {
    const change = requiredChangeFixture();
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([change]);
    renderPage();

    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Acknowledge change/i }));

    await waitFor(() => {
      expect(mockAcknowledgeEventPlanChange).toHaveBeenCalledWith(EVENT_ID, { changeId: change.id });
    });
    expect(await screen.findByText("Change acknowledged.")).toBeTruthy();
  });

  for (const [what, error, said, reads] of [
    ["got no answer", new ApiError(0, "Network error", "NETWORK_ERROR"), "No answer came, so that change may or may not be acknowledged. It leaves this list once it is.", 2],
    ["was refused", new ApiError(403, "Forbidden", "FORBIDDEN"), "Change acknowledgement could not be saved.", 1],
  ] as const) {
    it(`says what is known of an acknowledgement that ${what}`, async () => {
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
      mockAcknowledgeEventPlanChange.mockRejectedValue(error);
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: /Acknowledge change/i }));
      expect(await screen.findByText(said)).toBeTruthy();
      await waitFor(() => { expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(reads); });
      expect(screen.getByRole("button", { name: /Acknowledge change/i })).toBeTruthy();
    });
  }

  // Release audit, contract-n-1. The board used to read the newest 25 changes
  // of every kind and pick out the ones needing acknowledgement. On a busy
  // set-up that page is all task moves, the change that mattered is older than
  // every one of them, and the board said nothing was waiting.
  it("shows a change awaiting acknowledgement however many newer changes there are", async () => {
    const taskMoves = Array.from({ length: 25 }, (_unused, index): ChangeFeedItem => ({
      ...requiredChangeFixture(),
      id: `00000000-0000-4000-8000-0000000040${String(index).padStart(2, "0")}`,
      sourceKind: "ops_task",
      title: "Hallkeeper task updated",
      summary: "A set-up task moved on.",
      requiresHallkeeperAcknowledgement: false,
    }));
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    // The newest page of every change holds nothing to acknowledge...
    mockGetEventChangeFeed.mockResolvedValue(taskMoves);
    // ...and the guest-count change, older than all of it, is still waiting.
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
    renderPage();

    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    expect(screen.queryByText("No changes awaiting acknowledgement.")).toBeNull();
    expect(mockGetChangesAwaitingAcknowledgement).toHaveBeenCalledWith(EVENT_ID);
    expect(mockGetEventChangeFeed).not.toHaveBeenCalled();
  });

  it("reads the feed as it used to, at its largest page, while an older API has no such answer", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(404, "Route not found", "NOT_FOUND"));
    mockGetEventChangeFeed.mockResolvedValue([requiredChangeFixture()]);
    renderPage();

    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    expect(mockGetEventChangeFeed).toHaveBeenCalledWith(EVENT_ID, 100);
  });

  it("does not take any other failure for an older API, nor for nothing waiting", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockRejectedValue(new ApiError(500, "Server error", "INTERNAL_ERROR"));
    renderPage();

    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(mockGetEventChangeFeed).not.toHaveBeenCalled();
    expect(screen.queryByText("No changes awaiting acknowledgement.")).toBeNull();
  });

  it("does not ask again for a change the room already acknowledged on another device", async () => {
    // Acknowledgements used to live in this component's state, so a reload or
    // a second tablet showed an acknowledged change as still waiting. They are
    // read from the event's persisted acknowledgements now.
    const change = requiredChangeFixture();
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([change]);
    mockListEventChangeAcknowledgements.mockResolvedValue([{
      id: "00000000-0000-4000-8000-000000003040",
      changeId: change.id,
      eventId: EVENT_ID,
      acknowledgedBy: "00000000-0000-4000-8000-000000003041",
      acknowledgedByRole: "hallkeeper",
      note: null,
      createdAt: NOW,
    }]);
    renderPage();

    expect(await screen.findByText("No changes awaiting acknowledgement.")).toBeTruthy();
    expect(mockListEventChangeAcknowledgements).toHaveBeenCalledWith(EVENT_ID);
    expect(screen.queryByText("Guest count changed")).toBeNull();
    expect(screen.queryByRole("button", { name: /Acknowledge change/i })).toBeNull();
  });

  it("shows the board while acknowledgements are still being read, and waits to list changes", async () => {
    // The acknowledgement read runs beside the board, never in front of it: a
    // slow read must not hold the whole board on its loading state, and until
    // it settles the page says it is checking rather than listing a change the
    // room may already have acknowledged.
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
    let settle: (rows: []) => void = () => undefined;
    mockListEventChangeAcknowledgements.mockReturnValue(new Promise<[]>((resolve) => { settle = resolve; }));
    renderPage();

    expect(await screen.findByRole("heading", { level: 1, name: "Morgan event day" })).toBeTruthy();
    expect(screen.getByText("Checking what the room has acknowledged…")).toBeTruthy();
    expect(screen.queryByText("Guest count changed")).toBeNull();

    await act(async () => { settle([]); await Promise.resolve(); });
    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    expect(screen.queryByText("Checking what the room has acknowledged…")).toBeNull();
  });

  it("keeps a required change in view when its acknowledgements cannot be read", async () => {
    // Failing towards "still needs acknowledging" is safe: acknowledging twice
    // is harmless, and a change that silently vanishes is not.
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
    mockListEventChangeAcknowledgements.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    renderPage();

    expect(await screen.findByText("Guest count changed")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Acknowledge change/i })).toBeTruthy();
  });

  it("keeps an acknowledged change gone when a read that set out earlier returns without it", async () => {
    const change = requiredChangeFixture();
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([change]);
    // The server's list lags the POST: it never includes this change here.
    mockListEventChangeAcknowledgements.mockResolvedValue([]);
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Acknowledge change/i }));
    expect(await screen.findByText("Change acknowledged.")).toBeTruthy();
    // The acknowledgement refetches; the lagging list must not resurrect it.
    await waitFor(() => { expect(mockListEventChangeAcknowledgements.mock.calls.length).toBeGreaterThan(1); });
    expect(await screen.findByText("No changes awaiting acknowledgement.")).toBeTruthy();
    expect(screen.queryByText("Guest count changed")).toBeNull();
  });

  it("renders a blocker-risk change, and keeps its label above AA", async () => {
    // Two halves of one defect. The first contrast sweep reported “0 offenders”
    // on this board because `article[data-risk="blocker"]` only exists when a
    // change carries that risk and none did, so the state is pinned here; the
    // second half is the colour the stylesheet gives that label. --hk-alert
    // #c2503e measures 3.63:1 on this card at 11.5px/900 — under AA's 4.5, and
    // under the 3.88:1 it replaced. The register's discipline is that state
    // lives in the border, not in the text.
    const change = { ...requiredChangeFixture(), riskLevel: "blocker" as const, title: "Fire exit blocked" };
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetChangesAwaitingAcknowledgement.mockResolvedValue([change]);
    renderPage();

    expect(await screen.findByText("Fire exit blocked")).toBeTruthy();
    const article = document.querySelector(
      '.event-day-change-feed article[data-risk="blocker"]',
    );
    expect(article).not.toBeNull();
    expect(article?.querySelector("span")?.textContent).toBe("blocker");

    // happy-dom does not apply the stylesheet, so the rule is read from it.
    const css = readFileSync(resolve("src/pages/EventDayOpsPage.css"), "utf8");
    const rule = /article\[data-risk="blocker"\] span \{[^}]*\}/u.exec(css)?.[0] ?? "";
    expect(rule).toContain("var(--hk-forest)");
    expect(rule).not.toContain("--hk-alert");
  });

  it("updates task status from the checklist", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockUpdateOpsTaskStatus.mockResolvedValue(task("done"));
    renderPage();

    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByText("Done"));

    await waitFor(() => {
      expect(mockUpdateOpsTaskStatus).toHaveBeenCalledWith(
        TASK_ID,
        expect.objectContaining({ status: "done" }),
      );
    });
  });

  // A queued change is sent under whoever is signed in when it replays: its
  // row keeps who pressed it (the queue adds when), so the record can say so.
  it("queues a task status and an issue under the name of the person who pressed them", async () => {
    const person = {
      id: "00000000-0000-4000-8000-0000000000a1", email: "morag@hall.test", role: "hallkeeper",
      platformRole: "none" as const, venueId: "00000000-0000-4000-8000-000000003004", name: "Morag Hallkeeper",
    };
    useAuthStore.setState({ user: person, isAuthenticated: true, isLoading: false });
    try {
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
      mockCreateEventDayIssue.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      fireEvent.click(screen.getByText("Done"));
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supplier late" } });
      fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Ten minutes behind the planning window." } });
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

      const author = { authorUserId: person.id, authorName: "Morag Hallkeeper", venueId: person.venueId };
      await waitFor(() => {
        // A status's row also keeps when it was pressed.
        expect(mockEnqueueEventDayTaskStatus).toHaveBeenCalledWith(
          TASK_ID, expect.objectContaining({ status: "done" }), author, expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u));
      });
      await waitFor(() => {
        expect(mockEnqueueEventDayIssueCreate).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ title: "Supplier late" }), author);
      });
    } finally {
      useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true });
    }
  });

  // A queued row stays on the device, readable by whoever uses it next,
  // until it is sent: for a person whose account has no name it keeps their
  // id alone, never their sign-in email.
  it("keeps only the id of a person whose account has no name on what they queue, never their email", async () => {
    const actual = await vi.importActual<typeof import("../lib/event-day-offline-queue.js")>("../lib/event-day-offline-queue.js");
    const queue = actual.createEventDayQueue(withBackend<QueuedEventDayOp>(memoryBackend()));
    mockEnqueueEventDayTaskStatus.mockImplementation((...pressed: Parameters<typeof queue.enqueueTaskStatus>) => queue.enqueueTaskStatus(...pressed));
    mockEnqueueEventDayIssueCreate.mockImplementation((eventId: string, input: CreateEventDayIssueInput, author: QueueAuthor | null) =>
      queue.enqueueIssueCreate(eventId, input, undefined, author));
    const nameless = { id: "00000000-0000-4000-8000-0000000000b3", email: "nameless@hall.test", name: "   " };
    signInAs(nameless);
    try {
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
      mockCreateEventDayIssue.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supplier late" } });
      fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Ten minutes behind the planning window." } });
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
      await screen.findByText("Issue saved on this device and will sync when the connection returns.");

      const rows = await queue.list();
      expect(rows.map((op) => op.kind).sort()).toEqual(["issue_create", "task_status"]);
      for (const op of rows) {
        expect(op).toHaveProperty("authorUserId", nameless.id);
        expect(op).not.toHaveProperty("authorName");
      }
      expect(JSON.stringify(rows)).not.toContain(nameless.email);
    } finally {
      signOut();
    }
  });

  it("queues task status when the network is unavailable", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockUpdateOpsTaskStatus.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderPage();

    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByText("Done"));

    await waitFor(() => {
      expect(mockEnqueueEventDayTaskStatus).toHaveBeenCalledWith(
        TASK_ID,
        expect.objectContaining({ status: "done" }),
        FIRST_HERE,
        // When it was pressed.
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
      );
    });
  });

  // The page counts for itself from a press until the board is next read, and
  // offline that is as long as the connection is away. It must not count the
  // lines nobody can tick there.
  it("reads 100% as the last line is ticked without a connection, whatever lines the board has no button for", async () => {
    const board = boardFixture();
    if (board.handoffPack === null) throw new Error("The board has a handoff");
    const other = (id: string, kind: OpsTask["kind"], status: OpsTask["status"]): OpsTask => ({
      ...task(status), id: `00000000-0000-4000-8000-0000000031${id}`, kind, title: `Line ${id}`, sourceRef: `line|${id}`,
    });
    const opsTasks = [task(), other("01", "room_flip", "done"), other("02", "setup", "waived"), other("03", "supplier", "todo"), other("04", "breakdown", "blocked")];
    mockGetEventDayOpsBoard.mockResolvedValue({
      ...board,
      handoffPack: { ...board.handoffPack, opsTasks },
      // As the server counts these five.
      setupProgress: { totalTasks: 2, doneTasks: 1, blockedTasks: 0, activeTasks: 1, percent: 50 },
    });
    mockUpdateOpsTaskStatus.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    renderPage();

    const row = (await screen.findByText("Set 12 x Round Table")).closest("article");
    if (row === null) throw new Error("The task has a row");
    expect(screen.getByText("1 of 2 tasks done.")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Done" }));

    expect(await screen.findByText("2 of 2 tasks done.")).toBeTruthy();
    expect(screen.getByText("100% done")).toBeTruthy();
    expect(screen.getByText("0 active")).toBeTruthy();
    expect(screen.getByText("0 blocked")).toBeTruthy();
    // Still so once the press is kept on the device.
    await screen.findByText("Task saved on this device and will sync when the connection returns.");
    expect(screen.getByText("100% done")).toBeTruthy();
  });

  // An ended session (401) on a status pressed now is not queued: the page
  // says at once that it was not saved, and why, and the status is one press
  // away again. A replay meeting a 401 keeps its row. An issue is words
  // somebody typed, and is kept (below).
  it("takes back a task status the server answers 401 when pressed, and queues nothing", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockUpdateOpsTaskStatus.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    renderPage();
    await screen.findByText("Set 12 x Round Table");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByText("Saving event-day changes…")).toBeTruthy();
    await waitFor(() => { expect(screen.queryByText("Saving event-day changes…")).toBeNull(); });

    expect(mockEnqueueEventDayTaskStatus).not.toHaveBeenCalled();
    expect(screen.getByText("Task not updated: your session has ended. Sign in again, then choose it once more.")).toBeTruthy();
    expect(document.querySelector(".event-day-task span")?.textContent).toBe("To do");
    expect(screen.getByText("Synced")).toBeTruthy();
  });

  it("keeps an issue the server answers 401 on the device, and says that a sign-in sends it", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockCreateEventDayIssue.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    renderPage();
    await screen.findByText("Issue report");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supplier late" } });
    fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Ten minutes behind the planning window." } });
    const submit = screen.getByRole("button", { name: "Log issue" });
    fireEvent.click(submit);
    expect(submit.getAttribute("aria-busy")).toBe("true");
    await waitFor(() => { expect(submit.getAttribute("aria-busy")).toBe("false"); });

    expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
    expect(mockEnqueueEventDayIssueCreate).toHaveBeenCalledTimes(1);
    expect(mockEnqueueEventDayIssueCreate).toHaveBeenCalledWith(EVENT_ID, expect.objectContaining({ title: "Supplier late" }), FIRST_HERE);
    expect(screen.getByText("Issue saved on this device. Sign in again to send it.")).toBeTruthy();
    expect(screen.queryByText("Issue saved on this device and will sync when the connection returns.")).toBeNull();
    expect(screen.getByLabelText("Title")).toHaveProperty("value", "");
  });

  // Who queued a change is read when it is pressed, not when its failure
  // comes back: on a shared tablet the next person may have signed in by then.
  it("names the person who pressed Log issue on the queued issue, even when another is signed in by the time it fails", async () => {
    signInAs(FIRST_PERSON);
    try {
      let failIssue: ((reason: ApiError) => void) | undefined;
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockCreateEventDayIssue.mockReturnValue(new Promise<never>((_resolve, reject) => { failIssue = reject; }));
      renderPage();
      await screen.findByText("Issue report");
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supplier late" } });
      fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Ten minutes behind the planning window." } });
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

      signInAs(SECOND_PERSON);
      await act(async () => { failIssue?.(new ApiError(0, "Network error", "NETWORK_ERROR")); await Promise.resolve(); });
      await waitFor(() => { expect(mockEnqueueEventDayIssueCreate).toHaveBeenCalledTimes(1); });
      expect(mockEnqueueEventDayIssueCreate).toHaveBeenCalledWith(
        EVENT_ID,
        expect.objectContaining({ title: "Supplier late" }),
        FIRST_HERE,
      );
    } finally {
      signOut();
    }
  });

  // hallkeeper-web-6: a status queued after a failure is an older word on the
  // task than any status pressed after it. The device's real queue stands
  // behind the module's mocks here, so what the page queues, lists, replays
  // and acks is what it would keep.
  describe("a queued task status and a later one", () => {
    async function realQueue(): Promise<ReturnType<typeof createEventDayQueue>> {
      const actual = await vi.importActual<typeof import("../lib/event-day-offline-queue.js")>("../lib/event-day-offline-queue.js");
      const queue = actual.createEventDayQueue(withBackend<QueuedEventDayOp>(memoryBackend()));
      // Everything the page hands the module goes to the row, who pressed it included.
      mockEnqueueEventDayTaskStatus.mockImplementation((...pressed: Parameters<typeof queue.enqueueTaskStatus>) => queue.enqueueTaskStatus(...pressed));
      mockListPendingEventDayOps.mockImplementation(queue.list);
      mockAckEventDayOp.mockImplementation(queue.ack);
      mockAckEventDayOpIf.mockImplementation(queue.ackIf);
      return queue;
    }

    /** The statuses the queue holds, oldest first. */
    async function queuedStatuses(queue: ReturnType<typeof createEventDayQueue>): Promise<readonly string[]> {
      return (await queue.list()).map((op) => (op.kind === "task_status" ? op.input.status : op.kind));
    }

    /** The statuses sent to the server, in the order sent. */
    function statusesSent(): readonly string[] {
      return mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => (input as { readonly status: string }).status);
    }

    /** Comes back online, and waits for the replay to finish (it reads the board last). */
    async function replayQueue(): Promise<void> {
      const readsBefore = mockGetEventDayOpsBoard.mock.calls.length;
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(mockGetEventDayOpsBoard.mock.calls.length).toBeGreaterThan(readsBefore); });
      await waitFor(() => { expect(screen.getByRole("button", { name: "Sync pending event-day changes" }).getAttribute("aria-busy")).toBe("false"); });
    }

    type Fate = "lands" | "fails" | "refused" | "lost" | "unread";

    /** The API, as services/event-day-ops.ts answers a status (#418): a key
     *  already recorded changes nothing and answers the task as it stands; a
     *  status replayed against one the task no longer holds is refused, 409
     *  with the task as it stands, and changes nothing, unless the task's last
     *  write was made under one of its earlier-press keys (round four, ruling
     *  A); a status the task already holds changes nothing; anything else is
     *  written and moves the task's updatedAt on. A key meets its fate the
     *  first time it is sent: it lands, fails before it reaches the server, is
     *  refused (403), is lost (written, and its answer never comes back), or
     *  unread (written, and its answer cannot be read). A key sent again (a replay) lands, unless the replays are given fates of
     *  their own (replayFates, in the order they are sent). A request is
     *  decided when it is sent, except a replay held back (lateReplay),
     *  decided when it is answered. Another device writes as it presses.
     *  Every body is first parsed with the route's strict schema, as the real
     *  client does before it sends (api/event-day-ops.ts): a body the API
     *  would refuse (an unknown field, more than twenty earlier keys) fails
     *  the order. A request without a key would be recorded under "" (the
     *  page always sends one). */
    function fakeServer(options: {
      /** The fate of a key's first send, by its status and how many keys of
       *  that status were first sent before it (Start, Done, Start again). */
      readonly fateOf?: (status: string, occurrence: number) => Fate;
      readonly lateReplay?: boolean;
      /** A key's first send that lands is decided when it is answered too. */
      readonly lateFirst?: boolean;
      readonly replayFates?: readonly Fate[];
    } = {}) {
      let status: OpsTask["status"] = "todo";
      let writes = 0;
      let lastKey: string | null = null;
      const current = (): OpsTask => ({ ...task(status), updatedAt: new Date(Date.parse(NOW) + writes * 1000).toISOString() });
      const recorded = new Set<string>();
      const sentOnce = new Set<string>();
      let requests = 0;
      const write = (key: string, next: OpsTask["status"]): void => {
        if (next === status) return;
        status = next;
        writes += 1;
        lastKey = key;
        recorded.add(key);
      };
      const decide = (input: UpdateOpsTaskStatusInput): OpsTask | ApiError => {
        const key = input.idempotencyKey ?? "";
        if (recorded.has(key)) return current();
        const followsOwnWrite = lastKey !== null && (input.earlierPressKeys ?? []).includes(lastKey);
        if (input.expectedStatus !== undefined && input.expectedStatus !== status && !followsOwnWrite) {
          return new ApiError(409, "This task moved on before this status arrived.", "TASK_STATUS_CONFLICT", { task: current() });
        }
        write(key, input.status);
        return current();
      };
      interface Sent { readonly status: string; readonly occurrence: number; readonly replay: boolean; readonly answer: () => void }
      const onTheirWay: Sent[] = [];
      const occurrenceOf = new Map<string, number>();
      const firstSentOfStatus = new Map<string, number>();
      let replays = 0;
      const replayFate = (): Fate => {
        const fate = options.replayFates?.[replays] ?? "lands";
        replays += 1;
        return fate;
      };
      mockUpdateOpsTaskStatus.mockImplementation((_taskId: string, input: UpdateOpsTaskStatusInput) =>
        new Promise<OpsTask>((resolve, reject) => {
          UpdateOpsTaskStatusInputSchema.parse(input);
          requests += 1;
          const key = input.idempotencyKey ?? "";
          const replay = sentOnce.has(key);
          sentOnce.add(key);
          if (!occurrenceOf.has(key)) {
            const before = firstSentOfStatus.get(input.status) ?? 0;
            occurrenceOf.set(key, before);
            firstSentOfStatus.set(input.status, before + 1);
          }
          const occurrence = occurrenceOf.get(key) ?? 0;
          const fate = replay ? replayFate() : (options.fateOf?.(input.status, occurrence) ?? "lands");
          const give = (decided: OpsTask | ApiError): void => { if (decided instanceof ApiError) reject(decided); else resolve(decided); };
          let answer: () => void;
          if (fate === "fails") {
            answer = () => { reject(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE")); };
          } else if (fate === "refused") {
            answer = () => { reject(new ApiError(403, "Forbidden", "FORBIDDEN")); };
          } else if (fate === "lost") {
            decide(input);
            answer = () => { reject(new ApiError(0, "Network error", "NETWORK_ERROR")); };
          } else if (fate === "unread") {
            decide(input);
            answer = () => { reject(new ApiError(200, UNREAD, "RESPONSE_VALIDATION_ERROR", undefined, undefined, "PATCH /ops-tasks/1/status")); };
          } else if (replay ? options.lateReplay === true : options.lateFirst === true) {
            answer = () => { give(decide(input)); };
          } else {
            const decided = decide(input);
            answer = () => { give(decided); };
          }
          onTheirWay.push({ status: input.status, occurrence, replay, answer });
        }));
      mockGetEventDayOpsBoard.mockImplementation(() => {
        const board = boardFixture();
        return Promise.resolve(board.handoffPack === null ? board : { ...board, handoffPack: { ...board.handoffPack, opsTasks: [current()] } });
      });
      const answerWhere = (matches: (sent: Sent) => boolean): void => {
        const index = onTheirWay.findIndex(matches);
        if (index >= 0) onTheirWay.splice(index, 1)[0]?.answer();
      };
      return {
        status: () => status,
        waiting: () => onTheirWay.length,
        /** Every request sent, replays included. */
        requests: () => requests,
        /** The keys sent: one per press; a status sent again under a new key would add one. */
        keys: () => sentOnce.size,
        /** The keys of this status sent. */
        keysOf: (pressed: string): number => firstSentOfStatus.get(pressed) ?? 0,
        /** Another device presses this status, and it lands. */
        writeAs: (next: OpsTask["status"]): void => { write(`elsewhere-${String(writes)}`, next); },
        /** The first send of the press with this status (the occurrence-th
         *  key of it, the first by default), if it is on its way. */
        answerPress: (pressed: string, occurrence = 0): void => {
          answerWhere((sent) => !sent.replay && sent.status === pressed && sent.occurrence === occurrence);
        },
        answerReplay: (): void => { answerWhere((sent) => sent.replay); },
        answerAll: (): void => { while (onTheirWay.length > 0) answerWhere(() => true); },
      };
    }

    async function settle(): Promise<void> {
      for (let round = 0; round < 3; round += 1) {
        await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
      }
    }

    /** From here on no reading of the board comes back: what is drawn is the page's own. */
    function noMoreReadings(): void {
      mockGetEventDayOpsBoard.mockImplementation(() => new Promise<never>(() => undefined));
    }

    /** Lets answers through, then lets the page act on them. */
    async function answer(respond: () => void): Promise<void> {
      act(respond);
      await settle();
    }

    function renderPages(): readonly [HTMLElement, HTMLElement] {
      const page = (): HTMLElement => render(
        <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
          <Routes>
            <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
          </Routes>
        </MemoryRouter>,
      ).container;
      return [page(), page()];
    }

    /** The status the board shows for the task. */
    function shownStatus(root: ParentNode = document): string {
      return root.querySelector(".event-day-task span")?.textContent ?? "";
    }

    /** Presses a status on a page (the whole screen when none is given). */
    async function pressOn(label: "Start" | "Done" | "Block", page?: HTMLElement): Promise<void> {
      fireEvent.click((page === undefined ? screen : within(page)).getByRole("button", { name: label }));
      await settle();
    }

    /** Presses Sync on a page and lets its replay and closing read through. */
    async function syncOn(page?: HTMLElement): Promise<void> {
      fireEvent.click((page === undefined ? screen : within(page)).getByRole("button", { name: "Sync pending event-day changes" }));
      await settle();
    }

    /** Unmounts the board and opens it again: a reload, or leaving it and coming back. */
    async function remount(): Promise<void> {
      cleanup();
      renderPage();
      await screen.findByText("Set 12 x Round Table");
    }

    it("never replays it over a later status that reached the server", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockResolvedValueOnce(task("done"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");

      fireEvent.click(screen.getByText("Start"));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");
      fireEvent.click(screen.getByText("Done"));
      await screen.findByText("Task status updated.");

      await replayQueue();
      expect(statusesSent()).toEqual(["in_progress", "done"]);
      expect(await queue.list()).toEqual([]);
      expect(screen.getByText("Synced")).toBeTruthy();
    });

    it("does not queue a failed status the person has changed since", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      let failStart: ((reason: ApiError) => void) | undefined;
      mockUpdateOpsTaskStatus
        .mockImplementationOnce(() => new Promise<never>((_resolve, reject) => { failStart = reject; }))
        .mockResolvedValueOnce(task("done"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");

      fireEvent.click(screen.getByText("Start"));
      fireEvent.click(screen.getByText("Done"));
      await screen.findByText("Task status updated.");
      // Start's answer arrives last: the connection dropped on it.
      await act(async () => { failStart?.(new ApiError(0, "Network error", "NETWORK_ERROR")); await Promise.resolve(); });
      await waitFor(() => { expect(screen.queryByText("Saving event-day changes…")).toBeNull(); });
      expect(await queue.list()).toEqual([]);

      await replayQueue();
      expect(statusesSent()).toEqual(["in_progress", "done"]);
    });

    it("does not replay it while a later status is still on its way", async () => {
      await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      let landDone: ((updated: OpsTask) => void) | undefined;
      mockUpdateOpsTaskStatus
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockImplementationOnce(() => new Promise<OpsTask>((resolve) => { landDone = resolve; }));
      renderPage();
      await screen.findByText("Set 12 x Round Table");

      fireEvent.click(screen.getByText("Start"));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");
      fireEvent.click(screen.getByText("Done"));
      await replayQueue();
      await act(async () => { landDone?.(task("done")); await Promise.resolve(); });
      await screen.findByText("Task status updated.");

      expect(statusesSent()).toEqual(["in_progress", "done"]);
    });

    it("keeps a later status that was queued when an earlier one lands", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      let landStart: ((updated: OpsTask) => void) | undefined;
      mockUpdateOpsTaskStatus
        .mockImplementationOnce(() => new Promise<OpsTask>((resolve) => { landStart = resolve; }))
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockResolvedValueOnce(task("done"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");

      fireEvent.click(screen.getByText("Start"));
      fireEvent.click(screen.getByText("Done"));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");
      await act(async () => { landStart?.(task("in_progress")); await Promise.resolve(); });
      await waitFor(() => { expect(screen.queryByText("Saving event-day changes…")).toBeNull(); });
      expect((await queue.list()).map((op) => op.kind === "task_status" ? op.input.status : op.kind)).toEqual(["done"]);

      await replayQueue();
      expect(statusesSent()).toEqual(["in_progress", "done", "done"]);
      // #418: both presses went against To do, which the task held when they
      // were made (T-1041); the replay goes against what it held once Start
      // had landed.
      expect(mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => (input as UpdateOpsTaskStatusInput).expectedStatus))
        .toEqual(["todo", "todo", "in_progress"]);
      expect(await queue.list()).toEqual([]);
    });

    // T-1041: two quick presses travel as two requests, and a hall's Wi-Fi can
    // deliver the second one first. A press sent at once says what came before
    // it, as a replay does, so the server refuses the one that arrives late.
    it("ends on Done when Done reaches the server before Start does", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      expect(server.waiting()).toBe(2);
      expect(await queue.list()).toEqual([]);

      await answer(() => { server.answerPress("done"); });
      await answer(() => { server.answerPress("in_progress"); });
      await answer(server.answerAll);

      expect(server.status()).toBe("done");
      expect(shownStatus()).toBe("Done");
      expect(statusesSent()).toEqual(["in_progress", "done"]);
      expect(await queue.list()).toEqual([]);
      // Start is over, and nothing is said of it: Done speaks for the task.
      expect(screen.queryByText("Saving event-day changes…")).toBeNull();
      expect(screen.getByText("Task status updated.")).toBeTruthy();
      expect(screen.queryByText(/^Task not updated/u)).toBeNull();
      expect(document.body.textContent).not.toContain("was not applied");
    });

    it("sends each of two quick presses once when they arrive in order", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      await answer(() => { server.answerPress("in_progress"); });
      await answer(() => { server.answerPress("done"); });
      await answer(server.answerAll);

      expect(server.status()).toBe("done");
      expect(shownStatus()).toBe("Done");
      const [start, done] = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
      expect(start).toEqual({ status: "in_progress", idempotencyKey: start?.idempotencyKey, expectedStatus: "todo" });
      // Written over Start because it names Start's key, not because the task still held To do.
      expect(done).toEqual({ status: "done", idempotencyKey: done?.idempotencyKey, expectedStatus: "todo", earlierPressKeys: [start?.idempotencyKey] });
      expect(server.requests()).toBe(2);
      expect(await queue.list()).toEqual([]);
    });

    it("keeps Done on the board while it is on its way, whatever Start's answer and the readings after it hold", async () => {
      const server = fakeServer({ lateFirst: true });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      // Start's answer alone, and then the readings after it.
      const readsBoard = mockGetEventDayOpsBoard.getMockImplementation();
      if (readsBoard === undefined) throw new Error("The board has no reading.");
      let letReadingThrough: (() => void) | undefined;
      mockGetEventDayOpsBoard.mockImplementationOnce((id: string) => new Promise((resolve) => { letReadingThrough = () => { resolve(readsBoard(id)); }; }));
      await answer(() => { server.answerPress("in_progress"); });
      expect(server.status()).toBe("in_progress");
      expect(shownStatus()).toBe("Done");
      if (letReadingThrough === undefined) throw new Error("Start's answer asked for no reading.");
      await answer(letReadingThrough);
      expect(shownStatus()).toBe("Done");
      // Nothing under the task reads as Done's answer: that one has yet to come.
      expect(screen.queryByText("Task status updated.")).toBeNull();
      expect(screen.getByText("Saving event-day changes…")).toBeTruthy();
      await syncOn();
      expect(shownStatus()).toBe("Done");

      await answer(() => { server.answerPress("done"); });
      expect(server.status()).toBe("done");
      expect(shownStatus()).toBe("Done");
      expect(screen.getByText("Task status updated.")).toBeTruthy();
      // Answered, it holds the board no longer: a colleague's change is drawn as it is read.
      server.writeAs("blocked");
      await syncOn();
      expect(shownStatus()).toBe("Blocked");
    });

    it("draws a colleague's later change over a press on its way, and keeps it when that press is refused", async () => {
      const server = fakeServer({ lateFirst: true, fateOf: () => "refused" });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      // A reading of the task as it was when it was pressed leaves the press standing.
      await syncOn();
      expect(shownStatus()).toBe("In progress");
      server.writeAs("blocked");
      await syncOn();
      expect(shownStatus()).toBe("Blocked");

      // No reading after the refusal: what is drawn is the page's own.
      noMoreReadings();
      await answer(() => { server.answerPress("in_progress"); });
      expect(shownStatus()).toBe("Blocked");
      expect(screen.getByText("Task not updated: your account cannot change this event's tasks. Ask a colleague who can.")).toBeTruthy();
    });

    it("goes back to what the server holds, not to Start, when Start and Done are both refused", async () => {
      const server = fakeServer({ lateFirst: true, fateOf: () => "refused" });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      noMoreReadings();
      // Done is still on its way: it stands, and nothing reads as its answer.
      await answer(() => { server.answerPress("in_progress"); });
      expect(shownStatus()).toBe("Done");
      expect(screen.queryByText(/^Task not updated/u)).toBeNull();

      await answer(() => { server.answerPress("done"); });
      expect(shownStatus()).toBe("To do");
      expect(screen.getByText("Task not updated: your account cannot change this event's tasks. Ask a colleague who can.")).toBeTruthy();
    });

    it("draws Start again, which waits to be sent, when Done, pressed after it, is refused", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true, fateOf: (status) => (status === "done" ? "refused" : "fails") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      noMoreReadings();
      await answer(() => { server.answerPress("in_progress"); });
      expect(shownStatus()).toBe("Done");
      await answer(() => { server.answerPress("done"); });
      expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
      expect(shownStatus()).toBe("In progress");
    });

    it("leaves Done standing when a colleague's own Done was read before this one was refused", async () => {
      const server = fakeServer({ lateFirst: true, fateOf: () => "refused" });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Done");
      server.writeAs("done");
      await syncOn();
      noMoreReadings();
      await answer(() => { server.answerPress("done"); });
      expect(shownStatus()).toBe("Done");
      expect(screen.getByText("It is Done already: it was changed elsewhere first.")).toBeTruthy();
    });

    it("draws, and names, the latest change it has read when a press is refused for an earlier one", async () => {
      const at = (status: OpsTask["status"], second: number): OpsTask => ({ ...task(status), updatedAt: new Date(Date.parse(NOW) + second * 1000).toISOString() });
      const refusals: ((moved: OpsTask) => void)[] = [];
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus.mockImplementation(() => new Promise<never>((_resolve, reject) => {
        refusals.push((moved) => { reject(new ApiError(409, "This task moved on before this status arrived.", "TASK_STATUS_CONFLICT", { task: moved })); });
      }));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(() => { refusals[0]?.(at("blocked", 1)); });
      await answer(() => { refusals[1]?.(at("blocked", 2)); });
      expect(refusals).toHaveLength(3);
      // A colleague's Done is read while the third refusal, for a Block before it, is on its way.
      const board = boardFixture();
      mockGetEventDayOpsBoard.mockResolvedValue(board.handoffPack === null ? board
        : { ...board, handoffPack: { ...board.handoffPack, opsTasks: [at("done", 9)] } });
      await syncOn();
      expect(shownStatus()).toBe("Done");
      noMoreReadings();
      await answer(() => { refusals[2]?.(at("blocked", 3)); });
      expect(shownStatus()).toBe("Done");
      expect(screen.getByText("Task not updated: it was changed elsewhere first, and is now Done. If In progress is still right, choose it once more.")).toBeTruthy();
    });

    it("keeps Done on the board while it waits here, when the answer to a Start pressed by mistake comes", async () => {
      await realQueue();
      const server = fakeServer({ lateFirst: true, lateReplay: true });
      server.writeAs("done");
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      expect(shownStatus()).toBe("Done");
      await pressOn("Start");
      await pressOn("Done");
      noMoreReadings();
      await answer(() => { server.answerPress("in_progress"); });
      expect(server.status()).toBe("in_progress");
      expect(shownStatus()).toBe("Done");
      await answer(server.answerAll);
      expect(server.status()).toBe("done");
      expect(shownStatus()).toBe("Done");
    });

    it("draws a colleague's Start over this page's Done on its way, though this page once pressed Start too", async () => {
      const server = fakeServer({ lateFirst: true, fateOf: (status) => (status === "done" ? "refused" : "lands") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(() => { server.answerPress("in_progress"); });
      server.writeAs("blocked");
      await syncOn();
      expect(shownStatus()).toBe("Blocked");
      await pressOn("Done");
      server.writeAs("in_progress");
      await syncOn();
      expect(shownStatus()).toBe("In progress");
      noMoreReadings();
      await answer(() => { server.answerPress("done"); });
      expect(shownStatus()).toBe("In progress");
    });

    it("draws the change a press was refused for once it is read, while that press is sent again", async () => {
      const server = fakeServer({ lateFirst: true, lateReplay: true });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      server.writeAs("blocked");
      await answer(() => { server.answerPress("in_progress"); });
      expect(statusesSent()).toEqual(["in_progress", "in_progress"]);
      await syncOn();
      expect(shownStatus()).toBe("Blocked");
      // Sent against what it was refused for, it is written over it, as before.
      await answer(server.answerAll);
      expect(server.status()).toBe("in_progress");
      expect(shownStatus()).toBe("In progress");
    });

    it("leaves a press standing that was taken and whose answer could not be read, and reads the board", async () => {
      const server = fakeServer({ fateOf: () => "unread" });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      const reads = mockGetEventDayOpsBoard.mock.calls.length;
      let read: (() => void) | undefined;
      const readsBoard = mockGetEventDayOpsBoard.getMockImplementation();
      if (readsBoard === undefined) throw new Error("The board has no reading.");
      mockGetEventDayOpsBoard.mockImplementationOnce((id: string) => new Promise((resolve) => { read = () => { resolve(readsBoard(id)); }; }));
      await answer(() => { server.answerPress("in_progress"); });
      expect(shownStatus()).toBe("In progress");
      expect(screen.getByText(UNREAD)).toBeTruthy();
      expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(reads + 1);
      // The board stands as it was read from here on: a colleague's change is drawn.
      server.writeAs("blocked");
      if (read === undefined) throw new Error("No reading was asked for.");
      await answer(read);
      expect(shownStatus()).toBe("Blocked");
    });

    it("counts a press that was taken and not read among those a later one is written over", async () => {
      const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "unread" : "lands") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      noMoreReadings();
      await pressOn("Start");
      await answer(server.answerAll);
      await pressOn("Done");
      await answer(server.answerAll);
      expect(server.status()).toBe("done");
      expect(statusesSent()).toEqual(["in_progress", "done"]);
      expect(shownStatus()).toBe("Done");
    });

    it("draws a colleague's Start, read over this page's Start and Done, once the answers tell whose it was", async () => {
      const server = fakeServer();
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      // Both are written, neither is answered, and a colleague presses Start after them.
      server.writeAs("in_progress");
      await syncOn();
      noMoreReadings();
      await answer(() => { server.answerPress("in_progress"); });
      expect(shownStatus()).toBe("In progress");
      await answer(() => { server.answerPress("done"); });
      expect(shownStatus()).toBe("In progress");
    });

    it("keeps Done on the board while it is on its way when the answer to a Start sent again comes", async () => {
      const queue = await realQueue();
      const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands"), lateFirst: true, lateReplay: true });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(server.answerAll);
      expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
      noMoreReadings();
      await syncOn();
      await pressOn("Done");
      expect(statusesSent()).toEqual(["in_progress", "in_progress", "done"]);
      await answer(server.answerReplay);
      expect(server.status()).toBe("in_progress");
      expect(shownStatus()).toBe("Done");
      await answer(server.answerAll);
      expect(server.status()).toBe("done");
      expect(shownStatus()).toBe("Done");
    });

    it("draws a colleague's Start over this page's Done on its way, though this page's own Start was refused", async () => {
      const server = fakeServer({ lateFirst: true, fateOf: (status) => (status === "in_progress" ? "refused" : "lands") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(() => { server.answerPress("in_progress"); });
      expect(shownStatus()).toBe("To do");
      await pressOn("Done");
      server.writeAs("in_progress");
      await syncOn();
      expect(shownStatus()).toBe("In progress");
    });

    it("draws what the server holds once another tab has sent the press that waited here", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true });
      server.writeAs("done");
      const [page, other] = renderPages();
      await waitFor(() => { expect(shownStatus(page)).toBe("Done"); });
      await pressOn("Start", page);
      await pressOn("Done", page);
      expect(await queuedStatuses(queue)).toEqual(["done"]);
      // The other tab sends it while the task is still Done, so the server writes nothing; then Start lands.
      await syncOn(other);
      await answer(() => { server.answerPress("done"); });
      expect(await queue.list()).toEqual([]);
      expect(shownStatus(page)).toBe("Done");
      await answer(() => { server.answerPress("in_progress"); });
      expect(server.status()).toBe("in_progress");
      expect(shownStatus(page)).toBe("In progress");
    });

    it("sends a press that waited here though the one before it was answered before the device had kept it", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true });
      const keep = mockEnqueueEventDayTaskStatus.getMockImplementation();
      if (keep === undefined) throw new Error("There is no queue.");
      let deviceAnswers: (() => void) | undefined;
      mockEnqueueEventDayTaskStatus.mockImplementationOnce(async (...pressed: unknown[]) => {
        await new Promise<void>((resolve) => { deviceAnswers = resolve; });
        await keep(...pressed);
      });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Done");
      await pressOn("Start");
      await pressOn("Done");
      await answer(() => { server.answerPress("done"); });
      await answer(() => { server.answerPress("in_progress"); });
      expect(server.status()).toBe("in_progress");
      if (deviceAnswers === undefined) throw new Error("The press was not queued.");
      await answer(deviceAnswers);
      await answer(server.answerAll);
      expect(server.status()).toBe("done");
      expect(await queue.list()).toEqual([]);
      expect(shownStatus()).toBe("Done");
      expect(screen.queryByText(/^Task saved on this device/u)).toBeNull();
    });

    it("counts a press sent again as saved when its answer could not be read", async () => {
      const queue = await realQueue();
      const server = fakeServer({ fateOf: () => "fails", replayFates: ["unread"] });
      signInAs(FIRST_PERSON);
      try {
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        noMoreReadings();
        await syncOn();
        await answer(server.answerAll);
        expect(server.status()).toBe("in_progress");
        expect(await queue.list()).toEqual([]);
        expect(shownStatus()).toBe("In progress");
        expect(document.body.textContent).not.toContain("set to In progress");
      } finally {
        signOut();
      }
    });

    it("says why a press was refused, not that somebody changed the task, when nobody did", async () => {
      const server = fakeServer({ fateOf: (status) => (status === "done" ? "fails" : "refused") });
      server.writeAs("in_progress");
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Done");
      await answer(server.answerAll);
      expect(shownStatus()).toBe("Done");
      await pressOn("Start");
      await answer(server.answerAll);
      expect(screen.getByText("Task not updated: your account cannot change this event's tasks. Ask a colleague who can.")).toBeTruthy();
      expect(document.body.textContent).not.toContain("changed elsewhere");
      expect(shownStatus()).toBe("Done");
    });

    it("draws a colleague's Start over this page's Done on its way, though a Start here had failed before theirs", async () => {
      const server = fakeServer({ lateFirst: true, fateOf: (status) => (status === "in_progress" ? "fails" : "lands") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(server.answerAll);
      server.writeAs("blocked");
      await syncOn();
      expect(shownStatus()).toBe("Blocked");
      await pressOn("Done");
      server.writeAs("in_progress");
      await syncOn();
      expect(shownStatus()).toBe("In progress");
    });

    it("draws a colleague's change that an earlier press was refused for, once the later one has landed", async () => {
      const server = fakeServer({ lateFirst: true });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      await answer(() => { server.answerPress("done"); });
      server.writeAs("blocked");
      noMoreReadings();
      await answer(() => { server.answerPress("in_progress"); });
      expect(shownStatus()).toBe("Blocked");
      expect(screen.queryByText(/^Task not updated/u)).toBeNull();
    });

    it("keeps a press that was taken and not read when a reading from before it comes in", async () => {
      const server = fakeServer({ fateOf: () => "unread" });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      const before = await (mockGetEventDayOpsBoard.getMockImplementation()?.(EVENT_ID) as Promise<EventDayOpsBoard>);
      let read: (() => void) | undefined;
      noMoreReadings();
      mockGetEventDayOpsBoard.mockImplementationOnce(() => new Promise((resolve) => { read = () => { resolve(before); }; }));
      await syncOn();
      await pressOn("Start");
      await answer(server.answerAll);
      if (read === undefined) throw new Error("No reading was asked for.");
      await answer(read);
      expect(shownStatus()).toBe("In progress");
      expect(screen.getByText(UNREAD)).toBeTruthy();
    });

    it("goes by the reading after a press that was taken and not read, though a colleague chose what was pressed here before it", async () => {
      const server = fakeServer({ fateOf: () => "unread" });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Block");
      await answer(server.answerAll);
      expect(shownStatus()).toBe("Blocked");
      const readsBoard = mockGetEventDayOpsBoard.getMockImplementation();
      if (readsBoard === undefined) throw new Error("The board has no reading.");
      let read: (() => void) | undefined;
      mockGetEventDayOpsBoard.mockImplementationOnce((id: string) => new Promise((resolve) => { read = () => { resolve(readsBoard(id)); }; }));
      await pressOn("Start");
      await answer(server.answerAll);
      expect(shownStatus()).toBe("In progress");
      // Read, it looks like this page's own Block: only the reading's age tells that Start is past.
      server.writeAs("blocked");
      if (read === undefined) throw new Error("No reading was asked for.");
      await answer(read);
      expect(shownStatus()).toBe("Blocked");
    });

    it("goes back to a press that was taken and not read when the one after it is refused", async () => {
      const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "unread" : "refused") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      noMoreReadings();
      await pressOn("Start");
      await answer(server.answerAll);
      await pressOn("Done");
      await answer(server.answerAll);
      expect(shownStatus()).toBe("In progress");
      expect(server.status()).toBe("in_progress");
      // The server has it: it is not sent again.
      expect(mockEnqueueEventDayTaskStatus).not.toHaveBeenCalled();
    });

    it("asks for a reading of its own after a press that was taken and not read, though one is out already", async () => {
      const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "unread" : "lands") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      const readsBoard = mockGetEventDayOpsBoard.getMockImplementation();
      if (readsBoard === undefined) throw new Error("The board has no reading.");
      let read: (() => void) | undefined;
      mockGetEventDayOpsBoard.mockImplementationOnce((id: string) => {
        const before = readsBoard(id) as Promise<EventDayOpsBoard>;
        return new Promise<EventDayOpsBoard>((resolve) => { read = () => { void before.then(resolve); }; });
      });
      await pressOn("Block");
      await answer(server.answerAll);
      const reads = mockGetEventDayOpsBoard.mock.calls.length;
      await pressOn("Start");
      await answer(server.answerAll);
      expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(reads);
      server.writeAs("done");
      if (read === undefined) throw new Error("No reading was asked for.");
      await answer(read);
      expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(reads + 1);
      expect(shownStatus()).toBe("Done");
    });

    it("says nothing of an earlier press that was taken and not read while a later one is on its way", async () => {
      const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "unread" : "lands") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      await answer(() => { server.answerPress("in_progress"); });
      expect(screen.queryByText(UNREAD)).toBeNull();
      expect(shownStatus()).toBe("Done");
    });

    it("does not draw a press that waits to be sent over a colleague's later change when the one after it is refused", async () => {
      const queue = await realQueue();
      const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "refused") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(server.answerAll);
      server.writeAs("blocked");
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
      mockListPendingEventDayOps.mockResolvedValueOnce([]);
      await syncOn();
      expect(shownStatus()).toBe("Blocked");
      noMoreReadings();
      await pressOn("Done");
      await answer(server.answerAll);
      expect(shownStatus()).toBe("Blocked");
      expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
    });

    it("does not draw an earlier press again when the device cannot keep it", async () => {
      const server = fakeServer({ lateFirst: true, fateOf: (status) => (status === "in_progress" ? "fails" : "refused") });
      mockEnqueueEventDayTaskStatus.mockRejectedValue(new Error("storage unavailable"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      noMoreReadings();
      await answer(() => { server.answerPress("in_progress"); });
      expect(shownStatus()).toBe("Done");
      await answer(() => { server.answerPress("done"); });
      expect(mockEnqueueEventDayTaskStatus).toHaveBeenCalledTimes(1);
      expect(shownStatus()).toBe("To do");
    });

    it("keeps Done on the board over a press sent again before it, though a colleague had once written over that one", async () => {
      await realQueue();
      const server = fakeServer({
        fateOf: (status, occurrence) => (status === "in_progress" ? "fails" : occurrence === 0 ? "refused" : "lands"),
        lateFirst: true,
      });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(server.answerAll);
      server.writeAs("blocked");
      mockListPendingEventDayOps.mockResolvedValueOnce([]);
      await syncOn();
      expect(shownStatus()).toBe("Blocked");
      await pressOn("Done");
      await answer(server.answerAll);
      server.writeAs("todo");
      // Start goes again, and is written before its answer is in.
      await syncOn();
      expect(server.status()).toBe("in_progress");
      await pressOn("Done");
      // A reading holds Start's own write before its answer is in.
      const reads = mockGetEventDayOpsBoard.mock.calls.length;
      mockCreateEventDayIssue.mockResolvedValue(openIssueFixture());
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supplier late" } });
      fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Ten minutes behind the planning window." } });
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
      await settle();
      expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(reads + 1);
      expect(shownStatus()).toBe("Done");
      await answer(server.answerReplay);
      expect(shownStatus()).toBe("Done");
      await answer(server.answerAll);
      expect(shownStatus()).toBe("Done");
    });

    it("leaves a status open to press when it is refused over the same status that waits to be sent", async () => {
      const queue = await realQueue();
      const server = fakeServer({ fateOf: (_status, occurrence) => (occurrence === 0 ? "fails" : "refused"), replayFates: ["fails"] });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Done");
      await answer(server.answerAll);
      await syncOn();
      await answer(server.answerAll);
      expect(shownStatus()).toBe("To do");
      await pressOn("Done");
      await answer(server.answerAll);
      expect(await queuedStatuses(queue)).toEqual(["done"]);
      expect(shownStatus()).toBe("To do");
    });

    it("draws a press as pressed again while it is sent again", async () => {
      await realQueue();
      const server = fakeServer({ fateOf: () => "fails", replayFates: ["fails", "lands"], lateReplay: true });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(server.answerAll);
      await syncOn();
      await answer(server.answerAll);
      expect(shownStatus()).toBe("To do");
      noMoreReadings();
      await syncOn();
      expect(server.waiting()).toBe(1);
      expect(server.status()).toBe("todo");
      expect(shownStatus()).toBe("In progress");
    });

    it("leaves Done on the board while it waits to be sent when the Start before it is refused", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true, fateOf: (status) => (status === "done" ? "fails" : "refused") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      noMoreReadings();
      await answer(() => { server.answerPress("done"); });
      const said = "Task saved on this device and will sync when the connection returns.";
      expect(screen.getByText(said)).toBeTruthy();
      await answer(() => { server.answerPress("in_progress"); });
      expect(await queuedStatuses(queue)).toEqual(["done"]);
      expect(shownStatus()).toBe("Done");
      expect(screen.getByText(said)).toBeTruthy();
    });

    it("does not bring back a press it said was not saved when a later one is refused", async () => {
      const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "refused") });
      mockEnqueueEventDayTaskStatus.mockRejectedValue(new Error("storage unavailable"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(server.answerAll);
      expect(screen.getByText("Task could not be saved on this device. Please try again.")).toBeTruthy();
      expect(shownStatus()).toBe("To do");
      await pressOn("Done");
      await answer(server.answerAll);
      expect(shownStatus()).toBe("To do");
      expect(mockEnqueueEventDayTaskStatus).toHaveBeenCalledTimes(1);
      // Its answer may only have been lost, so a press after it still names it.
      const [start, done] = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
      expect(done?.earlierPressKeys).toEqual([start?.idempotencyKey]);
    });

    it("draws the press still on its way when a later one could not be saved on this device", async () => {
      const server = fakeServer({ lateFirst: true });
      mockEnqueueEventDayTaskStatus.mockRejectedValue(new Error("storage unavailable"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Done");
      await pressOn("Start");
      await pressOn("Done");
      expect(screen.getByText("Task could not be saved on this device. Please try again.")).toBeTruthy();
      expect(shownStatus()).toBe("In progress");
      await syncOn();
      expect(shownStatus()).toBe("In progress");
      // Nothing stands over Start any more, so its answer is said.
      await answer(server.answerAll);
      await answer(server.answerAll);
      expect(server.status()).toBe("in_progress");
      expect(shownStatus()).toBe("In progress");
      expect(screen.getByText("Task status updated.")).toBeTruthy();
    });

    it("puts a queued press back as it is refused for good, though no reading comes", async () => {
      const queue = await realQueue();
      const server = fakeServer({ fateOf: () => "fails", replayFates: ["refused"] });
      signInAs(FIRST_PERSON);
      try {
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
        expect(shownStatus()).toBe("In progress");
        noMoreReadings();
        await syncOn();
        await answer(server.answerAll);
        expect(await queue.list()).toEqual([]);
        expect(shownStatus()).toBe("To do");
      } finally {
        signOut();
      }
    });

    it("keeps a press on the board that waits for one before it to be answered", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Done");
      await pressOn("Start");
      // The server may come to hold Done already, so this one waits here.
      await pressOn("Done");
      expect(await queuedStatuses(queue)).toEqual(["done"]);
      await syncOn();
      expect(server.status()).toBe("todo");
      expect(shownStatus()).toBe("Done");
    });

    it("writes a press over a colleague's change this page had not read, as before", async () => {
      const queue = await realQueue();
      const server = fakeServer();
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      server.writeAs("blocked");
      await pressOn("Start");
      // The second send goes out only once the first has been answered.
      await answer(server.answerAll);
      await answer(server.answerAll);

      expect(server.status()).toBe("in_progress");
      expect(server.keys()).toBe(1);
      expect(mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => (input as UpdateOpsTaskStatusInput).expectedStatus)).toEqual(["todo", "blocked"]);
      expect(screen.getByText("Task status updated.")).toBeTruthy();
      expect(shownStatus()).toBe("In progress");
      expect(await queue.list()).toEqual([]);
    });

    it("puts Start back when Done, pressed after it, is refused", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true, fateOf: (status) => (status === "done" ? "refused" : "lands") });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      server.writeAs("blocked");
      // Start meets the colleague's Block while Done has the last word: it is over, and says nothing.
      await answer(() => { server.answerPress("in_progress"); });
      expect(statusesSent()).toEqual(["in_progress", "done"]);
      expect(screen.queryByText(/^Task not updated/u)).toBeNull();
      expect(await queue.list()).toEqual([]);
      // Done is refused: Start has the last word again, and waits to be sent.
      await answer(() => { server.answerPress("done"); });
      expect(await queuedStatuses(queue)).toEqual(["in_progress"]);

      await syncOn();
      await answer(server.answerAll);

      expect(server.status()).toBe("in_progress");
      expect(server.keys()).toBe(2);
      expect(await queue.list()).toEqual([]);
      await waitFor(() => { expect(shownStatus()).toBe("In progress"); });
    });

    it("saves a take-back when the press it takes back met a colleague's change this page had not read", async () => {
      const queue = await realQueue();
      const server = fakeServer();
      server.writeAs("in_progress");
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      expect(shownStatus()).toBe("In progress");
      server.writeAs("blocked");
      await pressOn("Done");
      // Start is what the task may still hold, so it waits for Done's answer, which is a refusal.
      await pressOn("Start");
      expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
      await answer(server.answerAll);
      await answer(server.answerAll);

      // The last press stands, as it does when it is sent at once, and nothing is said to be lost.
      expect(server.status()).toBe("in_progress");
      expect(server.keys()).toBe(2);
      expect(shownStatus()).toBe("In progress");
      expect(document.body.textContent).not.toContain("was not applied");
      expect(await queue.list()).toEqual([]);
    });

    it("ends on the last press when it goes back to what the task held as a slow one was made", async () => {
      const queue = await realQueue();
      const server = fakeServer({ lateFirst: true });
      server.writeAs("in_progress");
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Done");
      await pressOn("Block");
      await answer(() => { server.answerPress("blocked"); });
      expect(server.status()).toBe("blocked");
      // Written now, Start would put the task back to the very status Done goes
      // against, and Done, still on its way, would then be written over it.
      await pressOn("Start");
      await answer(() => { server.answerPress("in_progress"); });
      await answer(() => { server.answerPress("done"); });
      await answer(server.answerAll);

      expect(server.status()).toBe("in_progress");
      expect(server.keys()).toBe(3);
      expect(shownStatus()).toBe("In progress");
      expect(document.body.textContent).not.toContain("was not applied");
      expect(await queue.list()).toEqual([]);
    });

    it("stops sending a press after three conflicts", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      // Every time it arrives, another device has just blocked the task again.
      let writes = 0;
      mockUpdateOpsTaskStatus.mockImplementation(() => {
        writes += 1;
        return Promise.reject(new ApiError(409, "This task moved on before this status arrived.", "TASK_STATUS_CONFLICT", {
          task: { ...task("blocked"), updatedAt: new Date(Date.parse(NOW) + writes * 1000).toISOString() },
        }));
      });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");

      expect(await screen.findByText("Task not updated: it was changed elsewhere first, and is now Blocked. If In progress is still right, choose it once more.")).toBeTruthy();
      const sent = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
      expect(sent.map((input) => input.expectedStatus)).toEqual(["todo", "blocked", "blocked"]);
      expect(new Set(sent.map((input) => input.idempotencyKey)).size).toBe(1);
      // The board shows the task as the refusal gave it, not as it was before the press.
      expect(shownStatus()).toBe("Blocked");
      expect(await queue.list()).toEqual([]);
      expect(screen.queryByText("Saving event-day changes…")).toBeNull();
      // The next press goes against what the refusals said, not what the page first read.
      await pressOn("Done");
      expect((mockUpdateOpsTaskStatus.mock.calls[3]?.[1] as UpdateOpsTaskStatusInput).expectedStatus).toBe("blocked");
    });

    it("sends a press as it used to while the API does not know the fields", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus
        // The API before #418: its body schema is strict, and names the keys it does not know.
        .mockRejectedValueOnce(new ApiError(400, "Validation failed", "VALIDATION_ERROR", [
          { code: "unrecognized_keys", keys: ["expectedStatus"], path: [], message: "Unrecognized key: \"expectedStatus\"" },
        ]))
        .mockResolvedValueOnce(task("in_progress"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");

      expect(await screen.findByText("Task status updated.")).toBeTruthy();
      const [first, asBefore] = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
      expect(first?.expectedStatus).toBe("todo");
      expect(asBefore).toEqual({ status: "in_progress", idempotencyKey: first?.idempotencyKey });
      expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(2);
      expect(await queue.list()).toEqual([]);
    });

    it("goes on sending after more than twenty presses of one task", async () => {
      const queue = await realQueue();
      const server = fakeServer();
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      for (let press = 0; press < 22; press += 1) {
        await pressOn(press % 2 === 0 ? "Start" : "Done");
        await answer(server.answerAll);
      }

      expect(server.requests()).toBe(22);
      expect(server.status()).toBe("done");
      expect(shownStatus()).toBe("Done");
      expect(screen.getByText("Task status updated.")).toBeTruthy();
      // The newest twenty: the latest press is the likeliest to be the task's last write.
      const sent = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
      expect(sent.at(-1)?.earlierPressKeys).toEqual(sent.slice(1, 21).map((input) => input.idempotencyKey));
      expect(await queue.list()).toEqual([]);
    });

    // DT2 (review of d9d5eeb4): the wait in replayQueuedTaskStatus. Start is
    // still on its way when Done fails and is queued, and the connection
    // returns before Start is answered. What Done's replay goes against depends
    // on where Start ends, so it waits, and goes against what Start wrote.
    it("holds a queued press back while an earlier press of the page is still on its way, then replays it against that press's write", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      let landStart: ((updated: OpsTask) => void) | undefined;
      mockUpdateOpsTaskStatus
        .mockImplementationOnce(() => new Promise<OpsTask>((resolve) => { landStart = resolve; }))
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockResolvedValue(task("done"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");

      await replayQueue();
      expect(statusesSent()).toEqual(["in_progress", "done"]);
      await act(async () => { landStart?.(task("in_progress")); await Promise.resolve(); });
      await replayQueue();

      expect(statusesSent()).toEqual(["in_progress", "done", "done"]);
      expect((mockUpdateOpsTaskStatus.mock.calls[2]?.[1] as UpdateOpsTaskStatusInput | undefined)?.expectedStatus).toBe("in_progress");
      expect(await queue.list()).toEqual([]);
    });

    // DQ3 (review of d9d5eeb4): a press held back for an earlier one still
    // on its way is sent as soon as that one settles, landed or failed,
    // without waiting for the next 'online' event or a Sync tap.
    it.each([
      ["lands", "in_progress"],
      ["fails", "todo"],
    ] as const)("sends a press held back for an earlier one as soon as that one %s", async (startFate, against) => {
      const queue = await realQueue();
      const server = fakeServer({ fateOf: (status) => (status === "done" ? "fails" : startFate) });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await pressOn("Done");
      await answer(() => { server.answerPress("done"); });
      act(() => { window.dispatchEvent(new Event("online")); });
      await settle();
      expect(statusesSent()).toEqual(["in_progress", "done"]);

      await answer(() => { server.answerPress("in_progress"); });
      await answer(server.answerAll);

      expect(statusesSent()).toEqual(["in_progress", "done", "done"]);
      expect((mockUpdateOpsTaskStatus.mock.calls[2]?.[1] as UpdateOpsTaskStatusInput | undefined)?.expectedStatus).toBe(against);
      expect(server.status()).toBe("done");
      expect(await queue.list()).toEqual([]);
      await waitFor(() => { expect(screen.getByText("Synced")).toBeTruthy(); });
    });

    // DT8 (review of d9d5eeb4): a replay that itself fails, or is written
    // and loses its answer, keeps its row, and the next drain sends it again
    // under the same key.
    it.each(["fails", "lost"] as const)("sends a replay that %s again at the next drain, under its key, and ends on it", async (fate) => {
      const queue = await realQueue();
      const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands"), replayFates: [fate] });
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      await pressOn("Start");
      await answer(server.answerAll);
      await syncOn();
      await answer(server.answerAll);
      expect(await queuedStatuses(queue)).toEqual(["in_progress"]);

      await syncOn();
      await answer(server.answerAll);

      expect(statusesSent()).toEqual(["in_progress", "in_progress", "in_progress"]);
      expect(server.keys()).toBe(1);
      expect(server.status()).toBe("in_progress");
      expect(await queue.list()).toEqual([]);
      await waitFor(() => { expect(shownStatus()).toBe("In progress"); });
    });

    // #418 B2: the replay of an older status is on its way when a later press
    // fails and is queued in the same row. The replay's ack must leave it.
    it("keeps a later status that failed while an older one was being replayed", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      let landReplay: ((updated: OpsTask) => void) | undefined;
      mockUpdateOpsTaskStatus
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockImplementationOnce(() => new Promise<OpsTask>((resolve) => { landReplay = resolve; }))
        .mockRejectedValueOnce(new ApiError(0, "Network error", "NETWORK_ERROR"))
        .mockResolvedValueOnce(task("done"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");

      fireEvent.click(screen.getByText("Start"));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(statusesSent()).toEqual(["in_progress", "in_progress"]); });
      fireEvent.click(screen.getByText("Done"));
      await waitFor(() => { expect(statusesSent()).toEqual(["in_progress", "in_progress", "done"]); });
      await waitFor(async () => { expect(await queuedStatuses(queue)).toEqual(["done"]); });
      await act(async () => { landReplay?.(task("in_progress")); await Promise.resolve(); });
      await waitFor(() => { expect(screen.getByRole("button", { name: "Sync pending event-day changes" }).getAttribute("aria-busy")).toBe("false"); });
      expect(await queuedStatuses(queue)).toEqual(["done"]);

      await replayQueue();
      expect(statusesSent()).toEqual(["in_progress", "in_progress", "done", "done"]);
      expect(await queue.list()).toEqual([]);
    });

    // A press put back in the queue because a later one was refused is still
    // the earlier person's, pressed when they pressed it: on a shared tablet
    // the next person may have pressed the later one, half an hour on. The
    // row's queuedAt is when it was put back (later presses are judged by it).
    it("puts a press back in the queue under its own author and press time when a later press by someone else is refused", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-06-12T09:00:00.000Z"));
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockRejectedValueOnce(new ApiError(403, "Forbidden", "FORBIDDEN"));
      signInAs(FIRST_PERSON);
      try {
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        fireEvent.click(screen.getByRole("button", { name: "Start" }));
        await screen.findByText("Task saved on this device and will sync when the connection returns.");

        vi.setSystemTime(new Date("2026-06-12T09:30:00.000Z"));
        signInAs(SECOND_PERSON);
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
        await screen.findByText("Task not updated: your account cannot change this event's tasks. Ask a colleague who can.");
        // Start goes back in the queue, as the one with the last word.
        await waitFor(() => { expect(mockEnqueueEventDayTaskStatus).toHaveBeenCalledTimes(2); });

        expect((await queue.list()).map((op) => (op.kind === "task_status"
          ? { status: op.input.status, authorUserId: op.authorUserId, authorName: op.authorName, pressedAt: op.pressedAt, queuedAt: op.queuedAt }
          : op.kind))).toEqual([{
          status: "in_progress",
          authorUserId: FIRST_PERSON.id,
          authorName: FIRST_PERSON.name,
          pressedAt: "2026-06-12T09:00:00.000Z",
          queuedAt: "2026-06-12T09:30:00.000Z",
        }]);
      } finally {
        signOut();
        vi.useRealTimers();
      }
    });

    // A press held back behind one still on its way is queued in the tap,
    // with the time it was pressed.
    it("queues a press held back behind one still on its way with the time it was pressed", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-06-12T09:00:00.000Z"));
      try {
        const queue = await realQueue();
        const server = fakeServer({ lateFirst: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await pressOn("Done");
        // Start, pressed five minutes on to take Done back, waits for it, queued.
        vi.setSystemTime(new Date("2026-06-12T09:05:00.000Z"));
        await pressOn("Start");

        expect((await queue.list()).map((op) => (op.kind === "task_status" ? { status: op.input.status, pressedAt: op.pressedAt } : op.kind)))
          .toEqual([{ status: "in_progress", pressedAt: "2026-06-12T09:05:00.000Z" }]);
      } finally {
        vi.useRealTimers();
      }
    });

    // #418 B1: two pages (two tabs on one device) over one queue. A page
    // supersedes only what it pressed itself; the other page's row is sent
    // as it was written.
    describe("on two pages over one queue", () => {
      it("keeps the other page's later status queued when this page's earlier one lands", async () => {
        const queue = await realQueue();
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        let landStart: ((updated: OpsTask) => void) | undefined;
        mockUpdateOpsTaskStatus
          .mockImplementationOnce(() => new Promise<OpsTask>((resolve) => { landStart = resolve; }))
          .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
        const [first, second] = renderPages();
        await within(first).findByText("Set 12 x Round Table");
        await within(second).findByText("Set 12 x Round Table");

        fireEvent.click(within(first).getByText("Start"));
        fireEvent.click(within(second).getByText("Done"));
        await within(second).findByText("Task saved on this device and will sync when the connection returns.");
        expect(await queuedStatuses(queue)).toEqual(["done"]);
        await act(async () => { landStart?.(task("in_progress")); await Promise.resolve(); });
        await within(first).findByText("Task status updated.");
        await waitFor(() => { expect(within(first).queryByText("Saving event-day changes…")).toBeNull(); });

        expect(await queuedStatuses(queue)).toEqual(["done"]);
      });

      it("replays the other page's later status from this page's Sync", async () => {
        const queue = await realQueue();
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        mockUpdateOpsTaskStatus
          .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
          .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
          .mockResolvedValue(task("done"));
        const [first, second] = renderPages();
        await within(first).findByText("Set 12 x Round Table");
        await within(second).findByText("Set 12 x Round Table");

        fireEvent.click(within(first).getByText("Start"));
        await within(first).findByText("Task saved on this device and will sync when the connection returns.");
        fireEvent.click(within(second).getByText("Done"));
        await within(second).findByText("Task saved on this device and will sync when the connection returns.");
        expect(await queuedStatuses(queue)).toEqual(["done"]);

        const reads = mockGetEventDayOpsBoard.mock.calls.length;
        fireEvent.click(within(first).getByRole("button", { name: "Sync pending event-day changes" }));
        await waitFor(() => { expect(mockGetEventDayOpsBoard.mock.calls.length).toBeGreaterThan(reads); });
        expect(statusesSent()).toEqual(["in_progress", "done", "done"]);
        expect(await queue.list()).toEqual([]);
      });
    });

    // Every order of two presses on one page, and of three on the two
    // schedules that strain the rule most, against the server's own rule
    // (fakeServer). Each press lands, fails and is queued, is refused, or is
    // lost (the server wrote it, and the answer never came back). A schedule
    // is the order of events: a press ("p0"), the answer to its first send
    // ("a0", which may come before or after a later press, or its answer),
    // the device coming back online ("d", which replays what is queued), and
    // the answer to that replay ("r"). Every order runs twice: with each
    // request decided as it is sent, and with a replay decided only when it
    // is answered, after any later press that landed meanwhile. A further
    // set adds another device's Block ("w") while a lost Start's replay is on
    // its way, and another presses Start again (an undo) while Done's replay
    // is on its way. The last set (T-1041) decides the first sends too only
    // when they are answered, so that a later press can reach the server
    // before an earlier one. At the end the connection is back for good. In every order the
    // server must end on the latest status pressed, here or on that other
    // device, that it did not refuse, with nothing sent again under a new
    // key and nothing left in the queue. (Round four: the
    // 39 orders with a lost answer before a later press that failed, run as
    // expected failures in round three, now pass: the later press names the
    // lost one's key.)
    describe("every order of presses, answers and a replay", () => {
      // Pressed by someone signed in, as every press on this page is: each
      // queued row then says who made it, and a refusal is of that person.
      beforeEach(() => { signInAs(FIRST_PERSON); });
      afterEach(() => { signOut(); });

      type Press = (typeof PRESSES)[number];
      interface Order {
        readonly fates: readonly Fate[];
        readonly schedule: readonly string[];
        /** The server decides the replay when it is answered, not when it is
         *  sent: after a later press that may have landed meanwhile. */
        readonly lateReplay: boolean;
        /** The server decides a first send that lands when it is answered too:
         *  presses reach it in the order they are answered, not pressed. */
        readonly lateFirst?: boolean;
        /** The buttons pressed, in turn (Start, Done, Block when not given). */
        readonly presses?: readonly Press[];
      }
      const PRESSES = [
        { label: "Start", status: "in_progress" },
        { label: "Done", status: "done" },
        { label: "Block", status: "blocked" },
      ] as const;
      const FATES: readonly Fate[] = ["lands", "fails", "refused", "lost"];

      function product<T>(lists: readonly (readonly T[])[]): T[][] {
        return lists.reduce<T[][]>((acc, list) => acc.flatMap((prefix) => list.map((item) => [...prefix, item])), [[]]);
      }

      /** Every order of the events for this many presses: presses in turn,
       *  each answer after its press, the replay's answer after the device
       *  comes online, which it does once something has been answered (with
       *  nothing answered the queue is empty and there is nothing to replay). */
      function schedules(presses: number): string[][] {
        const all: string[][] = [];
        const visit = (done: readonly string[], left: readonly string[]): void => {
          if (left.length === 0) all.push([...done]);
          for (const event of left) {
            const index = Number(event.slice(1));
            const ready = event === "d" ? done.some((seen) => seen.startsWith("a"))
              : event === "r" ? done.includes("d")
                : event.startsWith("a") ? done.includes(`p${String(index)}`)
                  : index === 0 || done.includes(`p${String(index - 1)}`);
            if (ready) visit([...done, event], left.filter((other) => other !== event));
          }
        };
        visit([], [...Array.from({ length: presses }, (_, index) => [`p${String(index)}`, `a${String(index)}`]).flat(), "d", "r"]);
        return all;
      }

      const IN_SEND_ORDER: readonly Omit<Order, "lateReplay">[] = [
        ...product([FATES, FATES]).flatMap((fates) => schedules(2).map((schedule) => ({ fates, schedule }))),
        ...product([FATES, FATES, FATES]).flatMap((fates) => [
          // A replay on its way while both later presses are made and answered.
          ["p0", "a0", "d", "p1", "a1", "p2", "a2", "r"],
          // Three presses on their way, answered newest first.
          ["p0", "p1", "p2", "a2", "a1", "a0", "d", "r"],
        ].map((schedule) => ({ fates, schedule }))),
      ];
      // DQ1 (review of d9d5eeb4): Start's answer is lost, its replay is
      // decided when it is answered, and another device blocks the task
      // ("w") while that replay is on its way, just before it is answered.
      // The replay is answered from Start's key with the other device's
      // Block, which is not Start's own write. Every two-press schedule and
      // every fate of Done.
      const OTHER_WRITER: readonly Order[] = FATES.flatMap((done) => schedules(2).map((schedule): Order => ({
        fates: ["lost", done],
        schedule: [...schedule.slice(0, schedule.indexOf("r")), "w", ...schedule.slice(schedule.indexOf("r"))],
        lateReplay: true,
      })));
      // R5Q1 (review of 8e410e65): Start, Done, then Start again (an undo),
      // pressed while Done's replay is on its way and decided when it is
      // answered. The server answers a status the task already holds with
      // nothing written, so an undo sent at once was answered before the
      // replay landed, which then wrote over it. Every fate of each press.
      const UNDO_PRESSES: readonly Press[] = [PRESSES[0], PRESSES[1], PRESSES[0]];
      const UNDO_WHILE_REPLAYING: readonly Order[] = product([FATES, FATES, FATES]).map((fates): Order => ({
        fates, presses: UNDO_PRESSES, schedule: ["p0", "a0", "p1", "a1", "d", "p2", "a2", "r"], lateReplay: true,
      }));
      // T-1041: the requests of quick presses arrive in the order they are
      // answered. Every pair of fates on every two-press schedule, and every
      // triple on the schedule answered newest first.
      const FIRST_SENDS_LATE: readonly Order[] = [
        ...product([FATES, FATES]).flatMap((fates) => schedules(2).map((schedule): Order => ({
          fates, schedule, lateReplay: true, lateFirst: true,
        }))),
        ...product([FATES, FATES, FATES]).map((fates): Order => ({
          fates, schedule: ["p0", "p1", "p2", "a2", "a1", "a0", "d", "r"], lateReplay: true, lateFirst: true,
        })),
      ];
      const ORDERS: readonly Order[] = [
        ...IN_SEND_ORDER.map((order): Order => ({ ...order, lateReplay: false })),
        ...IN_SEND_ORDER.map((order): Order => ({ ...order, lateReplay: true })),
        ...OTHER_WRITER,
        ...UNDO_WHILE_REPLAYING,
        ...FIRST_SENDS_LATE,
      ];

      // Ruling D (#411's treatment): every pull request runs a smaller table,
      // chosen pairwise (review DT5): every fate combination at least once,
      // and every fate of each press on every schedule and in both replay
      // modes; the named orders (a reload, another device, two pages, orders
      // 1 and 4) are cases of their own below. VENVIEWER_FULL_SWEEPS=1 runs
      // all 1008. No CI job sets it: whoever changes the rule (this
      // page's press, queue and replay functions, the queue's task row, or
      // the service's updateOpsTaskStatusIfStillHeld) runs the full table
      // once, by hand, before asking for review, and quotes its count.
      const FULL_SWEEPS = process.env["VENVIEWER_FULL_SWEEPS"] === "1";
      const TWO_PRESS_SCHEDULES = schedules(2);
      const THREE_PRESS_SCHEDULES = [...new Set(IN_SEND_ORDER.filter((order) => order.fates.length === 3).map((order) => order.schedule.join()))]
        .map((schedule) => schedule.split(","));
      const PER_PULL_REQUEST: readonly Order[] = [
        // Two presses: on each schedule, Start's four fates, each with a fate
        // of Done that turns with the schedule, and the replay mode turning
        // with the schedule and within it.
        ...TWO_PRESS_SCHEDULES.flatMap((schedule, at) => FATES.map((start, turn): Order => ({
          fates: [start, FATES[(turn + at) % FATES.length] ?? "lands"],
          schedule,
          lateReplay: (at + Math.floor(turn / 2)) % 2 === 1,
        }))),
        // Three presses: every fate combination once; its schedule and mode
        // follow the sum of its fates, so each fate of each press meets both
        // schedules and both modes.
        ...product([FATES, FATES, FATES]).map((fates): Order => {
          const sum = fates.reduce((total, fate) => total + FATES.indexOf(fate), 0);
          return { fates, schedule: THREE_PRESS_SCHEDULES[sum % 2] ?? [], lateReplay: Math.floor(sum / 2) % 2 === 1 };
        }),
        // Another device's write: every schedule with Done failing and queued
        // behind Start's replay (DQ1's shape), and Done's other fates on the
        // schedule of DQ1's own case.
        ...OTHER_WRITER.filter((order) => order.fates[1] === "fails"
          || order.schedule.join() === "p0,a0,d,p1,a1,w,r"),
        // The undo while a replay is on its way: Done failing and queued, so
        // its replay is the one on its way, with every fate of either Start.
        ...UNDO_WHILE_REPLAYING.filter((order) => order.fates[1] === "fails"),
        // First sends decided when answered: those whose first press lands,
        // which are the ones it can be written late in, over a later press.
        ...FIRST_SENDS_LATE.filter((order) => order.fates[0] === "lands"),
      ];
      const TABLE = FULL_SWEEPS ? ORDERS : PER_PULL_REQUEST;
      let judged = 0;

      const pressesOf = (order: Order): readonly Press[] => order.presses ?? PRESSES;

      function nameOf(order: Order): string {
        const presses = pressesOf(order);
        const words = (event: string): string => {
          const label = presses[Number(event.slice(1))]?.label ?? "?";
          if (event === "d") return "online";
          if (event === "r") return "replay answered";
          if (event === "w") return "another device blocks";
          return event.startsWith("p") ? label : `${label} answered`;
        };
        const fates = order.fates.map((fate, index) => `${presses[index]?.label ?? "?"} ${fate}`).join(", ");
        return `${fates}: ${order.schedule.map(words).join(", ")}${order.lateReplay ? " (replay decided when answered)" : ""}${order.lateFirst === true ? " (first sends decided when answered)" : ""}`;
      }

      /** The status the server must end on: the latest press it did not
       *  refuse, here or on another device ("w", a Block). */
      function lastPressed(order: Order): string {
        const presses = pressesOf(order);
        return order.schedule.flatMap((event): string[] => {
          if (event === "w") return ["blocked"];
          if (!event.startsWith("p")) return [];
          const at = Number(event.slice(1));
          return order.fates[at] === "refused" ? [] : [presses[at]?.status ?? "todo"];
        }).at(-1) ?? "todo";
      }

      /** Which press of an order a key's first send is: the occurrence-th
       *  press of its status, and how many presses of its status come
       *  before a press. */
      function pressOfFirstSend(order: Order, status: string, occurrence: number): number {
        return pressesOf(order).flatMap((press, at) => (press.status === status ? [at] : []))[occurrence] ?? -1;
      }
      function occurrenceOfPress(order: Order, at: number): number {
        const status = pressesOf(order)[at]?.status;
        return pressesOf(order).slice(0, at).filter((press) => press.status === status).length;
      }

      /** Plays an order through the page and the stand-in server, then lets
       *  the connection back for good. */
      async function runOrder(order: Order): Promise<{
        readonly server: ReturnType<typeof fakeServer>;
        readonly queue: ReturnType<typeof createEventDayQueue>;
      }> {
        const queue = await realQueue();
        const server = fakeServer({
          fateOf: (status, occurrence) => order.fates[pressOfFirstSend(order, status, occurrence)] ?? "lands",
          lateReplay: order.lateReplay,
          lateFirst: order.lateFirst,
        });
        renderPage();
        await screen.findByText("Set 12 x Round Table");

        const online = async (): Promise<void> => {
          act(() => { window.dispatchEvent(new Event("online")); });
          await settle();
        };
        for (const event of order.schedule) {
          const at = Number(event.slice(1));
          const press = pressesOf(order)[at];
          if (event === "w") server.writeAs("blocked");
          else if (event === "d") await online();
          else if (event === "r") await answer(server.answerReplay);
          else if (event.startsWith("a")) await answer(() => { server.answerPress(press?.status ?? "", occurrenceOfPress(order, at)); });
          else await pressOn(press?.label ?? "Start");
        }
        // The connection is back for good.
        await answer(server.answerAll);
        await online();
        await answer(server.answerAll);
        // A press that waited on an earlier one goes once that one settles:
        // keep answering, and coming online, until nothing is left to send.
        for (let round = 0; round < 4 && (server.waiting() > 0 || (await queue.list()).length > 0); round += 1) {
          await online();
          await answer(server.answerAll);
        }
        return { server, queue };
      }

      it("runs every fate combination, every schedule and both replay modes, another device's write behind a lost Start's replay, an undo while a replay is on its way, and first sends that arrive as they are answered (all 1008 orders with VENVIEWER_FULL_SWEEPS=1)", () => {
        expect(schedules(2)).toHaveLength(12);
        expect(ORDERS).toHaveLength(2 * (16 * 12 + 64 * 2) + 4 * 12 + 64 + (16 * 12 + 64));
        expect(TABLE).toHaveLength(FULL_SWEEPS ? 1008 : 12 * 4 + 64 + 15 + 16 + (4 * 12 + 16));
        const decidedAsSent = (order: Order): boolean => order.lateFirst !== true;
        const ownOnly = TABLE.filter((order) => decidedAsSent(order) && !order.schedule.includes("w") && order.presses === undefined);
        const otherWriter = TABLE.filter((order) => order.schedule.includes("w"));
        const undo = TABLE.filter((order) => order.presses === UNDO_PRESSES);
        const firstSendsLate = TABLE.filter((order) => !decidedAsSent(order));
        const seen = (orders: readonly Order[], pick: (order: Order) => string): ReadonlySet<string> => new Set(orders.map(pick));
        expect(seen(ownOnly, (order) => order.fates.join())).toEqual(new Set(IN_SEND_ORDER.map((order) => order.fates.join())));
        // Pairwise: each press's every fate on every schedule, and in both replay modes.
        const pairs = (orders: readonly Order[], pick: (order: Order) => string): ReadonlySet<string> => new Set(orders.flatMap(
          (order) => order.fates.map((fate, at) => `${String(order.fates.length)} presses, press ${String(at)} ${fate}: ${pick(order)}`),
        ));
        const everyOwnOrder = ORDERS.filter((order) => decidedAsSent(order) && !order.schedule.includes("w") && order.presses === undefined);
        expect(pairs(ownOnly, (order) => order.schedule.join())).toEqual(pairs(everyOwnOrder, (order) => order.schedule.join()));
        expect(pairs(ownOnly, (order) => String(order.lateReplay))).toEqual(pairs(everyOwnOrder, (order) => String(order.lateReplay)));
        // Another device's write: Start's answer lost and its replay decided
        // when answered, on every schedule and with every fate of Done.
        expect(otherWriter.every((order) => order.fates[0] === "lost" && order.lateReplay)).toBe(true);
        expect(seen(otherWriter, (order) => order.schedule.filter((event) => event !== "w").join()))
          .toEqual(new Set(TWO_PRESS_SCHEDULES.map((schedule) => schedule.join())));
        expect(seen(otherWriter, (order) => order.fates[1] ?? "")).toEqual(new Set(FATES));
        // The undo: replay decided when answered, every fate of either Start,
        // and Done failing (every fate of Done in the full table).
        expect(undo.every((order) => order.lateReplay)).toBe(true);
        expect(seen(undo, (order) => order.fates[0] ?? "")).toEqual(new Set(FATES));
        expect(seen(undo, (order) => order.fates[2] ?? "")).toEqual(new Set(FATES));
        expect(seen(undo, (order) => order.fates[1] ?? "")).toEqual(new Set(FULL_SWEEPS ? FATES : ["fails"]));
        // First sends decided when answered: every order of the later presses'
        // fates and the schedule, with the first press landing (every fate of
        // it in the full table).
        const later = (order: Order): string => `${order.fates.slice(1).join()}: ${order.schedule.join()}`;
        expect(firstSendsLate.every((order) => order.lateReplay)).toBe(true);
        expect(seen(firstSendsLate, later)).toEqual(new Set(FIRST_SENDS_LATE.map(later)));
        expect(seen(firstSendsLate, (order) => order.fates[0] ?? "")).toEqual(new Set(FULL_SWEEPS ? FATES : ["lands"]));
      });

      const ends = async (order: Order): Promise<void> => {
        const { server, queue } = await runOrder(order);
        expect(server.waiting()).toBe(0);
        expect(server.status()).toBe(lastPressed(order));
        // Nothing is sent again under a new key: no more keys of a status
        // than presses of it (a press superseded while it waited is never sent).
        for (const status of new Set(pressesOf(order).map((press) => press.status))) {
          expect(server.keysOf(status)).toBeLessThanOrEqual(pressesOf(order).filter((press) => press.status === status).length);
        }
        expect(await queue.list()).toEqual([]);
        judged += 1;
      };
      it.each(TABLE.map((order) => [nameOf(order), order] as const))("%s", async (_name, order) => {
        await ends(order);
      });
      // Runs after every order above: a table that judged nothing, or fewer
      // than it holds, fails here.
      it("judged every order of this run's table", () => {
        expect(judged).toBe(TABLE.length);
      });
    });

    // #418, beyond one page that never reloads: the server decides, so a
    // stale replay is refused whoever queued it and whenever it arrives.
    describe("orders over a reload, another device and two pages", () => {
      it("ends on Done when Start was queued, the board reloaded, and Done landed (P1)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await screen.findByText("Task saved on this device and will sync when the connection returns.");

        await remount();
        await pressOn("Done");
        await answer(server.answerAll);
        // Done landed after Start was queued (before the reload): Start's row
        // is acked, so nothing is pending before Sync (review DT7).
        await waitFor(async () => { expect(await queue.list()).toEqual([]); });
        await syncOn();
        await answer(server.answerAll);

        expect(statusesSent()).toEqual(["in_progress", "done"]);
        expect(server.status()).toBe("done");
        expect(await queue.list()).toEqual([]);
        expect(shownStatus()).toBe("Done");
      });

      // DQ2 (review of d9d5eeb4): a row from another tab or an earlier mount
      // is acked by a press that lands after it was queued, judged by the
      // device's clock. A press made on this page after the landed one is
      // never acked by it, whatever the clock says: here the tablet's clock
      // steps back two minutes between Start and Done.
      it("keeps a later press's row queued when an earlier press lands after the device's clock stepped back (DQ2)", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-06-12T10:00:00.000Z"));
        try {
          const queue = await realQueue();
          const server = fakeServer({ fateOf: (status) => (status === "done" ? "fails" : "lands") });
          renderPage();
          await screen.findByText("Set 12 x Round Table");
          await pressOn("Start");
          vi.setSystemTime(new Date("2026-06-12T09:58:00.000Z"));
          await pressOn("Done");
          await answer(() => { server.answerPress("done"); });
          await answer(() => { server.answerPress("in_progress"); });

          expect(await queuedStatuses(queue)).toEqual(["done"]);
          await syncOn();
          await answer(server.answerAll);
          expect(server.status()).toBe("done");
          expect(await queue.list()).toEqual([]);
        } finally {
          vi.useRealTimers();
        }
      });

      it("refuses Start's replay that was on its way when the reloaded board's Done landed", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands"), lateReplay: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);

        await remount();
        await syncOn();
        await pressOn("Done");
        await answer(() => { server.answerPress("done"); });
        await answer(server.answerReplay);
        await answer(server.answerAll);

        expect(server.status()).toBe("done");
        expect(statusesSent()).toEqual(["in_progress", "in_progress", "done"]);
        expect(await queue.list()).toEqual([]);
      });

      it("ends on Done when Start and, after a reload, Done were both queued", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: () => "fails" });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await remount();
        await pressOn("Done");
        await answer(server.answerAll);

        await syncOn();
        await answer(server.answerAll);

        expect(server.status()).toBe("done");
        expect(await queue.list()).toEqual([]);
      });

      it("ends on Done when Start's answer was lost and, after a reload that read it, Done was queued", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "lost" : "fails") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await remount();
        await pressOn("Done");
        await answer(server.answerAll);

        await syncOn();
        await answer(server.answerAll);

        expect(server.status()).toBe("done");
        expect(await queue.list()).toEqual([]);
      });

      // BA2's X1: another device sets the status Start's replay carries,
      // after this page's Done landed and before the replay arrives.
      it("lets another device's later status stand over a stale replay of the same status, and sends nothing again (X1)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands"), lateReplay: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        act(() => { window.dispatchEvent(new Event("online")); });
        await settle();
        await pressOn("Done");
        await answer(() => { server.answerPress("done"); });

        server.writeAs("in_progress");
        await answer(server.answerReplay);
        await answer(server.answerAll);

        expect(server.status()).toBe("in_progress");
        expect(statusesSent()).toEqual(["in_progress", "in_progress", "done"]);
        expect(server.keys()).toBe(2);
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(shownStatus()).toBe("In progress"); });
      });

      // BA2's X2: as X1, but Start reached the server and its answer was
      // lost, so its replay is answered from the key the server recorded.
      it("lets another device's later status stand when a lost Start's replay is answered from its key, and sends nothing again (X2)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "lost" : "lands"), lateReplay: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        act(() => { window.dispatchEvent(new Event("online")); });
        await settle();
        await pressOn("Done");
        await answer(() => { server.answerPress("done"); });

        server.writeAs("in_progress");
        await answer(server.answerReplay);
        await answer(server.answerAll);

        expect(server.status()).toBe("in_progress");
        expect(statusesSent()).toEqual(["in_progress", "in_progress", "done"]);
        expect(server.keys()).toBe(2);
        expect(await queue.list()).toEqual([]);
      });

      // DQ1 (review of d9d5eeb4): a replay answered from its recorded key
      // carries the task as it stands, which can be another device's later
      // write. It is not this press's own landed write, so a press queued
      // behind it is still replayed against what this page knew, and the
      // other device's later Block stands.
      it("refuses Done's replay over another device's later block when a lost Start's replay is answered from its key while Done sits queued (DQ1)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "lost" : "fails"), lateReplay: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        // Online: Start's replay is on its way, and held.
        act(() => { window.dispatchEvent(new Event("online")); });
        await settle();
        await pressOn("Done");
        await answer(() => { server.answerPress("done"); });
        // A colleague blocks the task after Done was pressed here.
        server.writeAs("blocked");
        await answer(server.answerReplay);
        await answer(server.answerAll);

        await syncOn();
        await answer(server.answerAll);

        const [start, , , replay] = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
        expect(replay).toEqual(expect.objectContaining({ status: "done", expectedStatus: "todo", earlierPressKeys: [start?.idempotencyKey] }));
        const refusal: unknown = mockUpdateOpsTaskStatus.mock.settledResults.at(-1)?.value;
        expect(refusal instanceof ApiError ? refusal.status : null).toBe(409);
        expect(server.status()).toBe("blocked");
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(shownStatus()).toBe("Blocked"); });
      });

      // R5Q1 (review of 8e410e65): an undo tapped while an earlier press of
      // the same task is on its way. The server answers a status the task
      // already holds with nothing written, so the undo, sent at once, was
      // answered before the earlier press landed, which then wrote over it.
      // The undo now waits, queued, and goes once the earlier one settles.
      it("ends on In progress when In progress is tapped while Done's replay is on its way (R5Q1)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "done" ? "fails" : "lands"), lateReplay: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await pressOn("Done");
        await answer(server.answerAll);
        // Online: Done's replay is on its way, decided when it is answered.
        act(() => { window.dispatchEvent(new Event("online")); });
        await settle();
        await pressOn("Start");
        await answer(server.answerReplay);
        await answer(server.answerAll);

        expect(server.status()).toBe("in_progress");
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(shownStatus()).toBe("In progress"); });
      });

      it("ends on In progress when In progress is tapped while Done's own request is on its way (R5Q1, two live presses)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ lateFirst: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await pressOn("Done");
        await pressOn("Start");
        // The undo's request, had it gone, is answered first; then Done's.
        await answer(() => { server.answerPress("in_progress", 1); });
        await answer(() => { server.answerPress("done"); });
        await answer(server.answerAll);

        expect(server.status()).toBe("in_progress");
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(shownStatus()).toBe("In progress"); });
      });

      // R5Q2 (review of 8e410e65): a live press's answer is drawn only when
      // it is the latest write the page knows of, as a replay's is. The
      // board's reads stop answering here, so only answers draw it.
      it("draws Done when two live presses are answered newest first (R5Q2)", async () => {
        await realQueue();
        const server = fakeServer();
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        mockGetEventDayOpsBoard.mockImplementation(() => new Promise<never>(() => undefined));
        await pressOn("Start");
        await pressOn("Done");
        await answer(() => { server.answerPress("done"); });
        await answer(() => { server.answerPress("in_progress"); });
        await answer(server.answerAll);

        expect(server.status()).toBe("done");
        expect(shownStatus()).toBe("Done");
      });

      it("keeps a later write the board has read when a live press's older answer comes back (R5Q2)", async () => {
        await realQueue();
        const server = fakeServer();
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        // Another device blocks the task after Start was written, and this page reads it.
        server.writeAs("blocked");
        await syncOn();
        await waitFor(() => { expect(shownStatus()).toBe("Blocked"); });
        mockGetEventDayOpsBoard.mockImplementation(() => new Promise<never>(() => undefined));
        await answer(server.answerAll);

        expect(server.status()).toBe("blocked");
        expect(shownStatus()).toBe("Blocked");
      });

      it("acks a replay the server refuses because the task moved on, and shows the task as the answer gives it", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await screen.findByText("Task saved on this device and will sync when the connection returns.");
        // Another device blocks the task after Start was pressed here.
        server.writeAs("blocked");
        // The closing read never answers: what the board shows is the refusal's.
        mockGetEventDayOpsBoard.mockImplementation(() => new Promise<never>(() => undefined));

        await syncOn();
        await answer(server.answerAll);

        expect(mockUpdateOpsTaskStatus.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ status: "in_progress", expectedStatus: "todo" }));
        expect(server.status()).toBe("blocked");
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(shownStatus()).toBe("Blocked"); });
        // The server has answered for it: it no longer waits for the connection.
        expect(screen.queryByText("Task saved on this device and will sync when the connection returns.")).toBeNull();
      });

      // A page that has not read a write made elsewhere: the press made on
      // it is the latest, but its replay is pressed against what the page
      // last read, so the server refuses it and the earlier write stands.
      it("KNOWN LIMIT: refuses a replay pressed on a page that had not yet read another device's earlier write", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        server.writeAs("blocked");
        await pressOn("Start");
        await answer(server.answerAll);

        await syncOn();
        await answer(server.answerAll);

        // The last press anywhere was Start; the server keeps Blocked, and the board shows it.
        expect(server.status()).toBe("blocked");
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(shownStatus()).toBe("Blocked"); });
      });

      it("lets another device's block stand over this page's Start queued before it", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        server.writeAs("blocked");

        await syncOn();
        await answer(server.answerAll);

        expect(server.status()).toBe("blocked");
        expect(await queue.list()).toEqual([]);
      });

      it("ends on Done when one page queued Start and the other page's Done landed after it", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands") });
        const [first, second] = renderPages();
        await within(first).findByText("Set 12 x Round Table");
        await within(second).findByText("Set 12 x Round Table");
        await pressOn("Start", first);
        await answer(server.answerAll);
        await pressOn("Done", second);
        await answer(server.answerAll);

        await syncOn(first);
        await answer(server.answerAll);

        expect(server.status()).toBe("done");
        expect(await queue.list()).toEqual([]);
      });

      it("refuses one page's replay that was on its way when the other page's Done landed", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands"), lateReplay: true });
        const [first, second] = renderPages();
        await within(first).findByText("Set 12 x Round Table");
        await within(second).findByText("Set 12 x Round Table");
        await pressOn("Start", first);
        await answer(server.answerAll);
        await syncOn(first);
        await pressOn("Done", second);
        await answer(() => { server.answerPress("done"); });
        await answer(server.answerReplay);
        await answer(server.answerAll);

        expect(server.status()).toBe("done");
        expect(server.keys()).toBe(2);
        expect(await queue.list()).toEqual([]);
      });

      // DT1 (review of d9d5eeb4): the keys a queued row gathered go with
      // this page's own replay (withRowKeys). One tab's Start reaches the
      // server and its answer is lost, so it is queued; the other tab, which
      // has not read Start, presses Done, which fails and takes the row,
      // keeping Start's key; that tab syncs.
      it("ends on Done when one tab's Start was lost and the other tab, before reading it, queued Done and synced", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "lost" : "fails") });
        const [first, second] = renderPages();
        await within(first).findByText("Set 12 x Round Table");
        await within(second).findByText("Set 12 x Round Table");
        await pressOn("Start", first);
        await answer(server.answerAll);
        await pressOn("Done", second);
        await answer(server.answerAll);

        await syncOn(second);
        await answer(server.answerAll);

        const [start, , replay] = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
        expect(replay).toEqual(expect.objectContaining({ status: "done", expectedStatus: "todo", earlierPressKeys: [start?.idempotencyKey] }));
        expect(server.status()).toBe("done");
        expect(await queue.list()).toEqual([]);
      });

      // One page's earlier press is still on its way when the other page's
      // later press fails and is queued against To do; the earlier one then
      // lands, and the later one's replay is refused.
      it("KNOWN LIMIT: refuses a later press queued on one page while an earlier one from the other page was still on its way", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "lands" : "fails") });
        const [first, second] = renderPages();
        await within(first).findByText("Set 12 x Round Table");
        await within(second).findByText("Set 12 x Round Table");
        await pressOn("Start", first);
        await pressOn("Done", second);
        await answer(() => { server.answerPress("done"); });
        await answer(() => { server.answerPress("in_progress"); });

        await syncOn(first);
        await answer(server.answerAll);

        // The last press anywhere was Done; the server keeps In progress, and
        // the page that synced shows it.
        expect(server.status()).toBe("in_progress");
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(shownStatus(first)).toBe("In progress"); });
      });

      // Order 4 (round four, ruling A): Start was still on its way when Done
      // failed and was queued against To do; Start then landed and the board
      // reloaded before Sync. The row carries Start's key, and Start wrote
      // the task last, so Done is written.
      it("ends on Done when Done was queued while Start was on its way, Start landed and the board reloaded before Sync (order 4)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "lands" : "fails") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await pressOn("Done");
        await answer(() => { server.answerPress("done"); });
        await answer(() => { server.answerPress("in_progress"); });

        await remount();
        await syncOn();
        await answer(server.answerAll);

        expect(server.status()).toBe("done");
        expect(server.keys()).toBe(2);
        expect(await queue.list()).toEqual([]);
        expect(shownStatus()).toBe("Done");
      });

      // Order 1 (round four, ruling A): the hallkeeper's ordinary day on venue
      // Wi-Fi. Start reaches the server and its answer is lost; Done is
      // pressed before the board has read Start, fails, and is queued against
      // To do. It names Start's key, Start wrote the task last, so Done is written.
      it("ends on Done when Start's answer was lost and Done, pressed before the board read Start, was queued (order 1)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "lost" : "fails") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await pressOn("Done");
        await answer(server.answerAll);

        await syncOn();
        await answer(server.answerAll);

        const [start, , replay] = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
        expect(replay).toEqual(expect.objectContaining({ status: "done", expectedStatus: "todo", earlierPressKeys: [start?.idempotencyKey] }));
        expect(server.status()).toBe("done");
        expect(server.keys()).toBe(2);
        expect(await queue.list()).toEqual([]);
        expect(shownStatus()).toBe("Done");
      });

      it("ends on Done for order 1 across a reload: the queued row keeps Start's key", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "lost" : "fails") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await pressOn("Done");
        await answer(server.answerAll);

        await remount();
        await syncOn();
        await answer(server.answerAll);

        expect(server.status()).toBe("done");
        expect(await queue.list()).toEqual([]);
      });

      // Order 5, an accepted limit: another device moves the task on and back
      // to the status the queued press was made against, and the older press
      // is written although the other device pressed last.
      it("KNOWN LIMIT: writes a queued press over another device that moved the task on and back to the status it expected (order 5)", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "in_progress" ? "fails" : "lands") });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        server.writeAs("blocked");
        server.writeAs("todo");

        await syncOn();
        await answer(server.answerAll);

        // The last press anywhere was the other device's To do; the server
        // holds In progress, and the board shows it.
        expect(server.status()).toBe("in_progress");
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(shownStatus()).toBe("In progress"); });
      });
    });

    it("sends a replay as it used to while the API has not caught up with the fields it was pressed with", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        // The API before #418: its body schema is strict, and names the keys it does not know.
        .mockRejectedValueOnce(new ApiError(400, "Validation failed", "VALIDATION_ERROR", [
          { code: "unrecognized_keys", keys: ["expectedStatus", "earlierPressKeys"], path: [], message: "Unrecognized keys: \"expectedStatus\", \"earlierPressKeys\"" },
        ]))
        .mockResolvedValueOnce(task("done"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(() => { expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(2); });
      await waitFor(() => { expect(screen.queryByText("Saving event-day changes…")).toBeNull(); });

      await replayQueue();

      const [start, , replay, asBefore] = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput);
      expect(replay).toEqual({ status: "done", idempotencyKey: replay?.idempotencyKey, expectedStatus: "todo", earlierPressKeys: [start?.idempotencyKey] });
      expect(asBefore).toEqual({ status: "done", idempotencyKey: replay?.idempotencyKey });
      expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(4);
      expect(await queue.list()).toEqual([]);
    });

    // Ruling C: the bridge fires on nothing but the older API's own refusal.
    it.each([
      ["another kind of issue about the field", new ApiError(400, "Validation failed", "VALIDATION_ERROR", [
        { code: "invalid_value", path: ["expectedStatus"], message: "Invalid option" },
      ])],
      ["the unknown-key issue under another code", new ApiError(400, "Bad request", "BAD_REQUEST", [
        { code: "unrecognized_keys", keys: ["expectedStatus"], path: [], message: "Unrecognized key: \"expectedStatus\"" },
      ])],
      ["unknown keys that are not the field", new ApiError(400, "Validation failed", "VALIDATION_ERROR", [
        { code: "unrecognized_keys", keys: ["earlierPressKeys"], path: [], message: "Unrecognized key: \"earlierPressKeys\"" },
      ])],
      ["no issues at all", new ApiError(400, "Validation failed", "VALIDATION_ERROR")],
    ])("does not send a replay again on any other 400: %s", async (_case, refusal) => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockRejectedValueOnce(refusal)
        .mockResolvedValue(task("in_progress"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");

      await replayQueue();

      expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(2);
      // Refused like any other refusal: acked, and the press has no word.
      expect(await queue.list()).toEqual([]);
    });

    // A write PostgreSQL rolled back for a lock conflict (an erasure of the
    // event's person holding the event, #247) answers 409 RETRY: nothing was
    // written, and the same request may succeed. The press keeps its row and
    // its key, on a replay and on a live press, and the next drain writes it.
    it("keeps a replay the API rolled back for a lock conflict (409 RETRY) queued, and writes it at the next drain", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"))
        .mockRejectedValueOnce(new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY"))
        .mockResolvedValue(task("in_progress"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      await screen.findByText("Task saved on this device and will sync when the connection returns.");

      await replayQueue();
      expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
      await replayQueue();

      const sent = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => (input as UpdateOpsTaskStatusInput).idempotencyKey);
      expect(sent).toHaveLength(3);
      expect(new Set(sent).size).toBe(1);
      expect(await queue.list()).toEqual([]);
    });

    it("queues a live press the API rolled back for a lock conflict (409 RETRY), and writes it at the next drain", async () => {
      const queue = await realQueue();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus
        .mockRejectedValueOnce(new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY"))
        .mockResolvedValue(task("in_progress"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");
      fireEvent.click(screen.getByRole("button", { name: "Start" }));

      await waitFor(async () => { expect(await queuedStatuses(queue)).toEqual(["in_progress"]); });
      expect(screen.queryByText(/^Task not updated/u)).toBeNull();
      await replayQueue();

      const sent = mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => (input as UpdateOpsTaskStatusInput).idempotencyKey);
      expect(sent).toHaveLength(2);
      expect(new Set(sent).size).toBe(1);
      expect(await queue.list()).toEqual([]);
    });

    it("replays a row queued before replays carried a status, without one", async () => {
      const queue = await realQueue();
      await queue.enqueueTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-by-an-older-page" }, FIRST);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus.mockResolvedValue(task("done"));
      renderPage();
      await screen.findByText("Set 12 x Round Table");

      await replayQueue();

      expect(mockUpdateOpsTaskStatus.mock.calls.map(([, input]) => input as UpdateOpsTaskStatusInput))
        .toEqual([{ status: "done", idempotencyKey: "queued-by-an-older-page" }]);
      expect(await queue.list()).toEqual([]);
    });

    // A sync that lands nothing starts no other by itself. Two tabs on one
    // device share the queue's one row per task: here the other tab writes
    // its own press over the row while this page holds a press back for one
    // still on its way. Once that one settles, this page's sync sends the
    // other tab's row as it stands. An ended session (401) or a server that
    // is down (503) keeps the row for the next sync; it is not sent again
    // and again with no tap, nor after the page has gone.
    describe("a sync that gets nowhere", () => {
      /** Two queues over the device's one store: this page's, behind the
       *  module's mocks, and another tab's. */
      async function twoTabsOverOneStore(): Promise<{
        readonly queue: ReturnType<typeof createEventDayQueue>;
        readonly otherTab: ReturnType<typeof createEventDayQueue>;
      }> {
        const actual = await vi.importActual<typeof import("../lib/event-day-offline-queue.js")>("../lib/event-day-offline-queue.js");
        const handle = withBackend<QueuedEventDayOp>(memoryBackend());
        const queue = actual.createEventDayQueue(handle);
        mockEnqueueEventDayTaskStatus.mockImplementation((...pressed: Parameters<typeof queue.enqueueTaskStatus>) => queue.enqueueTaskStatus(...pressed));
        mockListPendingEventDayOps.mockImplementation(queue.list);
        mockAckEventDayOp.mockImplementation(queue.ack);
        mockAckEventDayOpIf.mockImplementation(queue.ackIf);
        return { queue, otherTab: actual.createEventDayQueue(handle) };
      }

      /** Every status sent waits for its answer, which the test gives to
       *  all that are waiting at once; a sync never runs ahead of it. */
      function answeredByHand(): (refusal: ApiError) => Promise<void> {
        const waiting: ((refusal: ApiError) => void)[] = [];
        mockUpdateOpsTaskStatus.mockImplementation(() => new Promise<OpsTask>((_resolve, reject) => { waiting.push(reject); }));
        return (refusal) => answer(() => { for (const reject of waiting.splice(0)) reject(refusal); });
      }

      function boardWithTask(status: OpsTask["status"]): EventDayOpsBoard {
        const board = boardFixture();
        return board.handoffPack === null ? board : { ...board, handoffPack: { ...board.handoffPack, opsTasks: [task(status)] } };
      }

      it.each([
        ["an ended session (401)", new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED")],
        ["a server that is down (503)", new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE")],
      ])("sends another tab's row once a sync while it meets %s, and nothing once the page has gone", async (_answer, refusal) => {
        const { queue, otherTab } = await twoTabsOverOneStore();
        const refuseWaiting = answeredByHand();
        mockGetEventDayOpsBoard.mockResolvedValue(boardWithTask("in_progress"));
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        // Done is on its way; In progress, pressed meanwhile, waits for it, queued.
        await pressOn("Done");
        await pressOn("Start");
        expect(statusesSent()).toEqual(["done"]);
        expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
        // The other tab's press takes the task's one row.
        await otherTab.enqueueTaskStatus(TASK_ID, { status: "blocked", idempotencyKey: "pressed-in-the-other-tab" }, FIRST);

        // Done is answered, which sends what waited: the other tab's row.
        await refuseWaiting(refusal);
        expect(statusesSent()).toEqual(["done", "blocked"]);
        // Its answer, and any that might follow, start no other sync.
        for (let turn = 0; turn < 5; turn += 1) await refuseWaiting(refusal);
        expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(2);
        // The row waits for the next sync.
        expect((await queue.list()).map((op) => (op.kind === "task_status" ? op.input.idempotencyKey : op.kind)))
          .toEqual(["pressed-in-the-other-tab"]);

        // The page has gone: nothing more is sent.
        cleanup();
        for (let turn = 0; turn < 3; turn += 1) await refuseWaiting(refusal);
        expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(2);
      });

      // The drain sends a press that waited for its replay once that replay
      // settles, even when the page has gone by then: a board does not sync
      // by itself when it is opened, so a press left queued would wait for a
      // tap. It goes once, and nothing more follows.
      it("sends a press that waited for a replay on its way once, even when the page has gone, and nothing more", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "done" ? "fails" : "lands"), lateReplay: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await pressOn("Done");
        await answer(server.answerAll);
        // Online: Done's replay is on its way when Start is pressed again, so it waits, queued.
        act(() => { window.dispatchEvent(new Event("online")); });
        await settle();
        await pressOn("Start");
        expect(await queuedStatuses(queue)).toEqual(["in_progress"]);

        cleanup();
        await answer(server.answerReplay);
        await answer(server.answerAll);

        expect(statusesSent()).toEqual(["in_progress", "done", "done", "in_progress"]);
        expect(server.status()).toBe("in_progress");
        expect(await queue.list()).toEqual([]);
        // Nothing more is sent over five further answers.
        for (let turn = 0; turn < 5; turn += 1) await answer(server.answerAll);
        expect(statusesSent()).toEqual(["in_progress", "done", "done", "in_progress"]);
      });

      // This page's own press, held back behind one still on its way, goes
      // once that one settles. The drain that sends it lifts its hold before
      // sending, so whatever the answer, that drain starts no other: a held
      // press goes once for each sync asked for.
      it("sends this page's own held press once for each sync while it meets an ended session (401), and never again by itself", async () => {
        const queue = await realQueue();
        const refuseWaiting = answeredByHand();
        const expired = new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED");
        mockGetEventDayOpsBoard.mockResolvedValue(boardWithTask("in_progress"));
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        // Done is on its way; In progress, pressed meanwhile, waits for it, queued.
        await pressOn("Done");
        await pressOn("Start");
        expect(statusesSent()).toEqual(["done"]);
        const [held] = await queue.list();
        const heldKey = held?.kind === "task_status" ? held.input.idempotencyKey : undefined;
        expect(heldKey).toEqual(expect.any(String));

        // Done is answered: the held press goes, under the key it was queued with.
        await refuseWaiting(expired);
        expect(statusesSent()).toEqual(["done", "in_progress"]);
        expect((mockUpdateOpsTaskStatus.mock.calls[1]?.[1] as UpdateOpsTaskStatusInput).idempotencyKey).toBe(heldKey);
        // Its 401, and any answers that might follow, start no other sync.
        for (let turn = 0; turn < 5; turn += 1) await refuseWaiting(expired);
        expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(2);
        expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
        expect(screen.getByText("1 pending sync")).toBeTruthy();
        expect(screen.getByText(SIGN_IN_AGAIN)).toBeTruthy();

        // A tap on Sync sends it once more, and only once.
        await syncOn();
        expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(3);
        for (let turn = 0; turn < 3; turn += 1) await refuseWaiting(expired);
        expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(3);
        expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
      });

      // A held press whose row this page's own schema refuses (here the row
      // gathered a key another tab wrote, longer than the API takes) is tried
      // once: the refusal keeps the row for a page that can send it, and the
      // drain that tried it starts no other.
      it("tries a held press its own schema refuses once, and starts no other sync", async () => {
        const { queue, otherTab } = await twoTabsOverOneStore();
        const tooLong = "k".repeat(161);
        await otherTab.enqueueTaskStatus(TASK_ID, { status: "blocked", idempotencyKey: tooLong }, FIRST);
        // Each request is parsed as the client parses it before sending. A
        // request past the fortieth means the board is spinning; it is never
        // answered, so the test ends rather than spin with it.
        const waiting: ((refusal: ApiError) => void)[] = [];
        let requests = 0;
        let spinning = false;
        mockUpdateOpsTaskStatus.mockImplementation((_taskId: string, input: UpdateOpsTaskStatusInput) => {
          requests += 1;
          if (requests > 40) {
            spinning = true;
            return new Promise<OpsTask>(() => undefined);
          }
          return new Promise<OpsTask>((_resolve, reject) => {
            UpdateOpsTaskStatusInputSchema.parse(input);
            waiting.push(reject);
          });
        });
        mockGetEventDayOpsBoard.mockResolvedValue(boardWithTask("in_progress"));
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Done");
        await pressOn("Start");
        // The held press took the task's row, carrying the other tab's key.
        const [held] = await queue.list();
        expect(held?.kind === "task_status" ? held.input.earlierPressKeys : []).toContain(tooLong);
        expect(requests).toBe(1);

        // Done fails: the held press goes, and this page's schema refuses it.
        await answer(() => { for (const reject of waiting.splice(0)) reject(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE")); });
        for (let turn = 0; turn < 5; turn += 1) await settle();
        expect(spinning).toBe(false);
        expect(requests).toBe(2);
        await expect(mockUpdateOpsTaskStatus.mock.results[1]?.value).rejects.toBeInstanceOf(ZodError);
        expect(await queuedStatuses(queue)).toEqual(["in_progress"]);
        expect(screen.getByText("1 pending sync")).toBeTruthy();
      });
    });

    // The board does not sync when it is opened, so whatever a sync leaves
    // behind waits for someone to tap Sync. A sync under way when the board is
    // left therefore finishes, and a press that settles after it has gone, or
    // a sync that ends after it has gone, still sends the press held back
    // behind it.
    describe("a sync under way when the board is left", () => {
      it("finishes a sync under way after the board is left: every queued issue is sent once and nothing stays queued", async () => {
        const queue = await realQueue();
        for (const title of ["First", "Second", "Third"]) {
          await queue.enqueueIssueCreate(EVENT_ID, { title, detail: "Logged with no signal.", severity: "attention" }, undefined, FIRST);
        }
        const landing: ((issue: EventDayIssue) => void)[] = [];
        mockCreateEventDayIssue.mockImplementation(() => new Promise<EventDayIssue>((resolve) => { landing.push(resolve); }));
        const landWaiting = (): Promise<void> => answer(() => { for (const land of landing.splice(0)) land(openIssueFixture()); });
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await waitFor(() => { expect(screen.getByText("3 pending sync")).toBeTruthy(); });

        // The connection returns and the sync sets out; the board is left
        // while the first issue is on its way.
        act(() => { window.dispatchEvent(new Event("online")); });
        await settle();
        expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
        cleanup();
        for (let turn = 0; turn < 3; turn += 1) await landWaiting();

        expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(3);
        expect(mockCreateEventDayIssue.mock.calls.map(([, input]) => (input as CreateEventDayIssueInput).title).sort())
          .toEqual(["First", "Second", "Third"]);
        expect(await queue.list()).toEqual([]);
      });

      it("sends a take-back held behind a press still being saved once that press settles, even when the board has been left meanwhile", async () => {
        const queue = await realQueue();
        const server = fakeServer({ lateFirst: true });
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        // Done is on its way; Start, pressed to take it back, waits for it, queued.
        await pressOn("Done");
        await pressOn("Start");
        expect(statusesSent()).toEqual(["in_progress", "done"]);
        expect(await queuedStatuses(queue)).toEqual(["in_progress"]);

        // The board is left, then Done is answered: the take-back goes, once.
        cleanup();
        await answer(() => { server.answerPress("done"); });
        await answer(server.answerAll);

        expect(statusesSent()).toEqual(["in_progress", "done", "in_progress"]);
        expect(server.status()).toBe("in_progress");
        expect(await queue.list()).toEqual([]);
      });

      // A take-back tapped while an earlier press of the task is being saved
      // waits for it, queued. Here a sync is under way when that press settles
      // and has already gone past the take-back's row, so that sync asks for
      // another; the board has gone by the time it ends, in either order.
      it.each([
        ["the board is left, then the earlier press settles", true],
        ["the earlier press settles, then the board is left", false],
      ])("sends a take-back once, and nothing more, when a sync under way had passed it as the press ahead of it settled (%s)", async (_order, leaveFirst) => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-06-12T09:00:00.000Z"));
        try {
          const queue = await realQueue();
          const server = fakeServer({ lateFirst: true });
          const landing: ((issue: EventDayIssue) => void)[] = [];
          mockCreateEventDayIssue.mockImplementation(() => new Promise<EventDayIssue>((resolve) => { landing.push(resolve); }));
          renderPage();
          await screen.findByText("Set 12 x Round Table");
          await pressOn("Start");
          await answer(server.answerAll);
          // Done is on its way; Start, pressed to take it back, waits for it, queued.
          await pressOn("Done");
          await pressOn("Start");
          // An issue queued a minute later, and the connection returns: the
          // sync passes the take-back, still held behind Done, and waits on
          // the issue.
          vi.setSystemTime(new Date("2026-06-12T09:01:00.000Z"));
          await queue.enqueueIssueCreate(EVENT_ID, { title: "Logged after", detail: "Queued behind the take-back.", severity: "attention" }, undefined, FIRST);
          act(() => { window.dispatchEvent(new Event("online")); });
          await settle();
          expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
          expect(statusesSent()).toEqual(["in_progress", "done"]);

          if (leaveFirst) cleanup();
          await answer(() => { server.answerPress("done"); });
          if (!leaveFirst) cleanup();
          // The issue lands, and the sync ends with the board gone.
          await answer(() => { for (const land of landing.splice(0)) land(openIssueFixture()); });
          await answer(server.answerAll);

          expect(statusesSent()).toEqual(["in_progress", "done", "in_progress"]);
          expect(server.status()).toBe("in_progress");
          expect(await queue.list()).toEqual([]);
          // Nothing more is sent over five further answers.
          for (let turn = 0; turn < 5; turn += 1) await answer(server.answerAll);
          expect(statusesSent()).toEqual(["in_progress", "done", "in_progress"]);
          expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
        } finally {
          vi.useRealTimers();
        }
      });

      // The app renders under StrictMode (main.tsx), which mounts the board,
      // takes it down and mounts it again at once. A drain that ends still
      // starts the one that sends a press held back behind its replay.
      it("under StrictMode, still sends a press that waited for a replay once that replay settles", async () => {
        const queue = await realQueue();
        const server = fakeServer({ fateOf: (status) => (status === "done" ? "fails" : "lands"), lateReplay: true });
        render(
          <StrictMode>
            <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
              <Routes>
                <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
              </Routes>
            </MemoryRouter>
          </StrictMode>,
        );
        await screen.findByText("Set 12 x Round Table");
        await pressOn("Start");
        await answer(server.answerAll);
        await pressOn("Done");
        await answer(server.answerAll);
        // Online: Done's replay is on its way when Start is pressed again, so it waits, queued.
        act(() => { window.dispatchEvent(new Event("online")); });
        await settle();
        await pressOn("Start");
        expect(await queuedStatuses(queue)).toEqual(["in_progress"]);

        await answer(server.answerReplay);
        await answer(server.answerAll);

        expect(statusesSent()).toEqual(["in_progress", "done", "done", "in_progress"]);
        expect(server.status()).toBe("in_progress");
        expect(await queue.list()).toEqual([]);
      });
    });
  });

  it("creates issue reports", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockCreateEventDayIssue.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000003013",
      eventId: EVENT_ID,
      phaseId: null,
      opsTaskId: null,
      title: "Supplier late",
      detail: "Supplier is ten minutes behind the planning window.",
      status: "open",
      severity: "attention",
      source: "hallkeeper",
      reportedBy: null,
      assignedTo: null,
      escalationNote: null,
      createdAt: NOW,
      updatedAt: NOW,
      resolvedAt: null,
    });
    renderPage();

    await screen.findByText("Issue report");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Supplier late" } });
    fireEvent.change(screen.getByLabelText("Detail"), {
      target: { value: "Supplier is ten minutes behind the planning window." },
    });
    fireEvent.click(screen.getByText("Log issue"));

    await waitFor(() => {
      expect(mockCreateEventDayIssue).toHaveBeenCalledWith(
        EVENT_ID,
        expect.objectContaining({ title: "Supplier late" }),
      );
    });
    // It says who hears: the API raises notifications for staff and hallkeepers.
    expect(await screen.findByText("Issue logged. Staff and hallkeepers are notified.")).toBeTruthy();
  });

  // What the hallkeeper queued stays on the device until it is sent, or the
  // server refuses it for a reason that can never change. An expired session
  // is no such reason, nor a refusal of the person signed in now (on a shared
  // tablet the row may be another's), nor this page's own schema refusing a
  // row that another version of the page may send, nor an API from before
  // staff's own words refusing them. Pressed live, what this page's schema
  // refuses is said at once and never queued.
  describe("a queued change is dropped only by a refusal that can never change", () => {
    /** The device's real queue behind the module's mocks, and the store it
     *  keeps its rows in (for a row only another version of the page writes). */
    async function deviceQueueWithStore(): Promise<{
      readonly queue: ReturnType<typeof createEventDayQueue>;
      readonly handle: CacheHandle<QueuedEventDayOp>;
    }> {
      const actual = await vi.importActual<typeof import("../lib/event-day-offline-queue.js")>("../lib/event-day-offline-queue.js");
      const handle = withBackend<QueuedEventDayOp>(memoryBackend());
      const queue = actual.createEventDayQueue(handle);
      // Who queued a change goes to its row, as the module's own functions pass it.
      mockEnqueueEventDayIssueCreate.mockImplementation((eventId: string, input: CreateEventDayIssueInput, author: QueueAuthor | null) =>
        queue.enqueueIssueCreate(eventId, input, undefined, author));
      mockEnqueueEventDayTaskStatus.mockImplementation((...pressed: Parameters<typeof queue.enqueueTaskStatus>) => queue.enqueueTaskStatus(...pressed));
      mockListPendingEventDayOps.mockImplementation(queue.list);
      mockAckEventDayOp.mockImplementation(queue.ack);
      mockAckEventDayOpIf.mockImplementation(queue.ackIf);
      return { queue, handle };
    }

    /** The device's real queue behind the module's mocks. */
    async function deviceQueue(): Promise<ReturnType<typeof createEventDayQueue>> {
      return (await deviceQueueWithStore()).queue;
    }

    /** Comes back online, and waits for the drain to finish (it reads the board last). */
    async function comeBackOnline(): Promise<void> {
      const readsBefore = mockGetEventDayOpsBoard.mock.calls.length;
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(mockGetEventDayOpsBoard.mock.calls.length).toBeGreaterThan(readsBefore); });
      await waitFor(() => { expect(screen.getByRole("button", { name: "Sync pending event-day changes" }).getAttribute("aria-busy")).toBe("false"); });
    }

    const queuedIssue = { title: "Lift unavailable", detail: "Use the north stair.", severity: "urgent" as const };
    // Staff's own words, which the public-wording rule refuses
    // (packages/types ops-compiler.ts): an issue's detail is not held to it.
    const staffWordsIssue = {
      title: "Stage drapes",
      detail: "Supplier says the drapes are fire approved but has no certificate on site.",
      severity: "attention" as const,
    };
    /** An id as this page makes one for an issue. */
    const ISSUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
    /** Any such id, where an expected value holds one. */
    const AN_ISSUE_ID: unknown = expect.stringMatching(ISSUE_ID);

    /** One request the page sent, as the API's stand-in saw it. */
    interface Sent {
      readonly method: string;
      readonly path: string;
      readonly staffWords: string | null;
      readonly body: unknown;
    }

    function answer(status: number, body: unknown): Promise<Response> {
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }

    /** Stands in for the API behind the page's real requests (the module's
     *  own functions, not its mocks), each answer the case's own. */
    async function standInApi(respond: (request: Sent) => Promise<Response>): Promise<Sent[]> {
      const actual = await vi.importActual<typeof import("../api/event-day-ops.js")>("../api/event-day-ops.js");
      mockCreateEventDayIssue.mockImplementation(actual.createEventDayIssue);
      mockUpdateOpsTaskStatus.mockImplementation(actual.updateOpsTaskStatus);
      const sent: Sent[] = [];
      vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        const request: Sent = {
          method: init?.method ?? "GET",
          // The route, whatever address the API is served from.
          path: url.pathname.slice(Math.max(url.pathname.search(/\/(?:ops-tasks|events)\//u), 0)),
          staffWords: new Headers(init?.headers).get(STAFF_WORDS_HEADER),
          body,
        };
        sent.push(request);
        return respond(request);
      }));
      return sent;
    }

    /** The issue a new API logs for a report: under the id the page sent. */
    function loggedIssue(body: unknown): EventDayIssue {
      const report = CreateEventDayIssueInputSchema.parse(body);
      return { ...openIssueFixture(), id: report.id ?? openIssueFixture().id, title: report.title, detail: report.detail, severity: report.severity };
    }

    /** What an API from before staff's own words and an issue's own id takes:
     *  the detail under the public-wording rule, and no id (its schema is
     *  strict). Its refusal is the 400 it sends, issue for issue. */
    const OlderApiIssueInput = CreateEventDayIssueInputSchema.omit({ id: true }).extend({ detail: EventDaySafeTextSchema }).strict();
    function olderApi(body: unknown): Promise<Response> {
      const parsed = OlderApiIssueInput.safeParse(body);
      return parsed.success
        ? answer(201, { data: loggedIssue(parsed.data) })
        : answer(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    it("keeps a queued issue and task status the server answers 401, and sends both at the next sync the server takes", async () => {
      const queue = await deviceQueue();
      await queue.enqueueIssueCreate(EVENT_ID, queuedIssue, undefined, FIRST);
      await queue.enqueueTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-before-the-session-ended" }, FIRST);
      const expired = new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED");
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockCreateEventDayIssue.mockRejectedValue(expired);
      mockUpdateOpsTaskStatus.mockRejectedValue(expired);
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
      expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull();

      await comeBackOnline();
      expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
      expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(1);
      expect((await queue.list()).map((op) => op.kind).sort()).toEqual(["issue_create", "task_status"]);
      expect(screen.getByText("2 pending sync")).toBeTruthy();
      // Beside the count, the one thing that will send them.
      expect(await screen.findByText(SIGN_IN_AGAIN)).toBeTruthy();

      // The session works again: the next sync sends both, and only then are
      // they acked. (Who they are then sent as is the case below that signs
      // in as someone else.)
      mockCreateEventDayIssue.mockResolvedValue(openIssueFixture());
      mockUpdateOpsTaskStatus.mockResolvedValue(task("done"));
      await comeBackOnline();
      expect(mockCreateEventDayIssue).toHaveBeenLastCalledWith(EVENT_ID, queuedIssue);
      expect(mockUpdateOpsTaskStatus).toHaveBeenLastCalledWith(
        TASK_ID,
        expect.objectContaining({ status: "done", idempotencyKey: "queued-before-the-session-ended" }),
      );
      expect(await queue.list()).toEqual([]);
      await waitFor(() => { expect(screen.getByText("Synced")).toBeTruthy(); });
      expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull();
    });

    it("asks nobody to sign in when a sync fails for want of a connection", async () => {
      const queue = await deviceQueue();
      await queue.enqueueIssueCreate(EVENT_ID, queuedIssue, undefined, FIRST);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockCreateEventDayIssue.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Morgan event day" });

      await comeBackOnline();
      expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
      expect(screen.getByText("1 pending sync")).toBeTruthy();
      expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull();
    });

    // A status region inserted already holding its words may not be read
    // out: the board keeps one in place, empty, and gives it the sentence.
    it("keeps the sign-in line's status region in place, empty, and gives it the sentence when a sync is refused", async () => {
      const queue = await deviceQueue();
      await queue.enqueueIssueCreate(EVENT_ID, queuedIssue, undefined, FIRST);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockCreateEventDayIssue.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
      const region = document.querySelector(".event-day-sync [role='status']");
      expect(region).not.toBeNull();
      expect(region?.textContent).toBe("");
      // Empty, it is hidden, and keeps none of the pill's padding or border
      // (happy-dom applies no stylesheet, so the rule is read from it).
      expect(region?.classList.contains("vv-sr-only")).toBe(true);
      const css = readFileSync(resolve("src/pages/EventDayOpsPage.css"), "utf8");
      const hidden = /\.event-day-sync span\.vv-sr-only \{[^}]*\}/u.exec(css)?.[0] ?? "";
      expect(hidden).toContain("padding: 0;");
      expect(hidden).toContain("border: 0;");

      await comeBackOnline();
      expect(await screen.findByText(SIGN_IN_AGAIN)).toBe(region);
      expect(region?.isConnected).toBe(true);
      // Holding the sentence, it is seen, as a pill.
      expect(region?.classList.contains("vv-sr-only")).toBe(false);
    });

    it("stops asking for a sign-in once a later sync gets any other answer, while the change still waits", async () => {
      const queue = await deviceQueue();
      await queue.enqueueIssueCreate(EVENT_ID, queuedIssue, undefined, FIRST);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockCreateEventDayIssue.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Morgan event day" });

      await comeBackOnline();
      expect(await screen.findByText(SIGN_IN_AGAIN)).toBeTruthy();

      // The session is back without a reload, and the server is down: the
      // issue still waits, now for the connection.
      mockCreateEventDayIssue.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      await comeBackOnline();
      expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull();
      expect((await queue.list()).map((op) => op.kind)).toEqual(["issue_create"]);
      expect(screen.getByText("1 pending sync")).toBeTruthy();
    });

    // Who a kept change is sent as, through the page's real requests: the
    // person who made it, and only while they are signed in, carrying only
    // what was queued to be sent. Who queued it stays on the device.
    it("sends a kept change only as the person who made it, once they are back, with nothing but what was queued to be sent", async () => {
      const queue = await deviceQueue();
      const actual = await vi.importActual<typeof import("../api/event-day-ops.js")>("../api/event-day-ops.js");
      mockCreateEventDayIssue.mockImplementation(actual.createEventDayIssue);
      mockUpdateOpsTaskStatus.mockImplementation(actual.updateOpsTaskStatus);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      // The API: out of reach at first; then a request with no token is
      // answered 401, and any other is taken.
      interface Sent { readonly method: string; readonly path: string; readonly authorization: string | null; readonly body: unknown }
      const sent: Sent[] = [];
      let reachable = false;
      vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        if (!reachable) return Promise.reject(new TypeError("Failed to fetch"));
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        const authorization = new Headers(init?.headers).get("Authorization");
        const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        // The route, whatever address the API is served from.
        const path = url.pathname.slice(Math.max(url.pathname.search(/\/(?:ops-tasks|events)\//u), 0));
        sent.push({ method: init?.method ?? "GET", path, authorization, body });
        if (authorization === null) return Promise.resolve(new Response(JSON.stringify({ error: "Invalid or expired token", code: "UNAUTHORIZED" }), { status: 401 }));
        const data = init?.method === "POST" ? openIssueFixture() : task("done");
        return Promise.resolve(new Response(JSON.stringify({ data }), { status: 200 }));
      }));
      let token: string | null = "first-person-token";
      setTokenGetter(() => Promise.resolve(token));
      signInAs(FIRST_PERSON);
      try {
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
        await screen.findByText("Task saved on this device and will sync when the connection returns.");
        fireEvent.change(screen.getByLabelText("Title"), { target: { value: queuedIssue.title } });
        fireEvent.change(screen.getByLabelText("Detail"), { target: { value: queuedIssue.detail } });
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
        await screen.findByText("Issue saved on this device and will sync when the connection returns.");
        const stored = await queue.list();
        const author = FIRST_HERE;
        const storedTask = stored.find((op): op is Extract<QueuedEventDayOp, { readonly kind: "task_status" }> => op.kind === "task_status");
        const storedIssue = stored.find((op): op is Extract<QueuedEventDayOp, { readonly kind: "issue_create" }> => op.kind === "issue_create");
        expect(storedTask).toEqual(expect.objectContaining(author));
        expect(storedTask?.input.status).toBe("done");
        // With the id the page made when it was logged, kept beside what is
        // sent for its replay.
        expect(storedIssue).toEqual(expect.objectContaining({ ...author, input: { ...queuedIssue, severity: "attention" }, issueId: AN_ISSUE_ID }));

        // The first person's session ends: the next sync carries no token,
        // is refused, and keeps both rows.
        token = null;
        reachable = true;
        await comeBackOnline();
        expect(sent.filter((request) => request.method !== "GET").map((request) => request.authorization)).toEqual([null, null]);
        expect(await queue.list()).toEqual(stored);

        // Someone else signs in and opens the board; their sync sends neither.
        token = "second-person-token";
        signInAs(SECOND_PERSON);
        cleanup();
        sent.length = 0;
        renderPage();
        await screen.findByText("Set 12 x Round Table");
        await comeBackOnline();
        expect(sent.filter((request) => request.method !== "GET")).toEqual([]);
        expect(await queue.list()).toEqual(stored);

        // The first person signs in again, and both go as theirs.
        token = "first-person-token";
        signInAs(FIRST_PERSON);
        await comeBackOnline();
        expect(sent.filter((request) => request.method !== "GET")).toEqual([
          { method: "PATCH", path: `/ops-tasks/${TASK_ID}/status`, authorization: "Bearer first-person-token", body: storedTask?.input },
          { method: "POST", path: `/events/${EVENT_ID}/issues`, authorization: "Bearer first-person-token", body: { ...storedIssue?.input, id: storedIssue?.issueId } },
        ]);
        expect(await queue.list()).toEqual([]);
      } finally {
        signOut();
        setTokenGetter(null);
        vi.unstubAllGlobals();
      }
    });

    // Staff's own words to each other are not held to the public-wording rule
    // (the owner's decision of 5 December 2026), and are never reworded. In
    // two steps: from this one the page reads them as written, an issue's
    // escalation note included, asking the API for them so.
    it("reads an issue in staff's own words as written, its escalation note too, and asks for them so wherever it is answered with issues", async () => {
      const held = { ...openIssueFixture(), title: staffWordsIssue.title, detail: staffWordsIssue.detail, severity: "urgent" as const };
      const logged: EventDayIssue[] = [];
      const sent = await standInApi((request) => {
        if (request.method !== "POST") {
          return answer(200, { data: { ...boardFixture(), issues: [...logged, held], escalationNotes: [`${held.title}: ${held.detail}`] } });
        }
        const issue = loggedIssue(request.body);
        logged.push(issue);
        return answer(201, { data: issue });
      });
      const actual = await vi.importActual<typeof import("../api/event-day-ops.js")>("../api/event-day-ops.js");
      mockGetEventDayOpsBoard.mockImplementation(actual.getEventDayOpsBoard);
      try {
        renderPage();
        expect(await screen.findByText(staffWordsIssue.detail)).toBeTruthy();
        expect(screen.getByText(`${held.title}: ${held.detail}`)).toBeTruthy();

        fireEvent.change(screen.getByLabelText("Title"), { target: { value: queuedIssue.title } });
        fireEvent.change(screen.getByLabelText("Detail"), { target: { value: queuedIssue.detail } });
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
        expect(await screen.findByText("Issue logged. Staff and hallkeepers are notified.")).toBeTruthy();

        expect(sent.filter((request) => request.method === "POST")).toEqual([{
          method: "POST",
          path: `/events/${EVENT_ID}/issues`,
          staffWords: STAFF_WORDS_AS_WRITTEN,
          body: { ...queuedIssue, severity: "attention", id: AN_ISSUE_ID },
        }]);
        // Every read of the board asks for the words as written too.
        const reads = sent.filter((request) => request.path === `/events/${EVENT_ID}/ops-board`);
        expect(reads.length).toBeGreaterThan(0);
        expect(reads.every((request) => request.staffWords === STAFF_WORDS_AS_WRITTEN)).toBe(true);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    // In this second step the page takes them on the way in too. This case
    // asserted the refusal.
    it("logs an issue in staff's own words as written, asking for them so", async () => {
      const sent = await standInApi((request) => answer(201, { data: loggedIssue(request.body) }));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      try {
        renderPage();
        await screen.findByText("Issue report");
        fireEvent.change(screen.getByLabelText("Title"), { target: { value: staffWordsIssue.title } });
        fireEvent.change(screen.getByLabelText("Detail"), { target: { value: staffWordsIssue.detail } });
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

        expect(await screen.findByText("Issue logged. Staff and hallkeepers are notified.")).toBeTruthy();
        expect(sent).toEqual([{
          method: "POST",
          path: `/events/${EVENT_ID}/issues`,
          staffWords: STAFF_WORDS_AS_WRITTEN,
          body: { ...staffWordsIssue, id: AN_ISSUE_ID },
        }]);
        expect(mockEnqueueEventDayIssueCreate).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("says at once that an issue was refused by this page's own rules, keeps what was typed, and queues nothing", async () => {
      const actual = await vi.importActual<typeof import("../api/event-day-ops.js")>("../api/event-day-ops.js");
      mockCreateEventDayIssue.mockImplementation(actual.createEventDayIssue);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      const overLong = "x".repeat(4001);
      renderPage();
      await screen.findByText("Issue report");
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: staffWordsIssue.title } });
      fireEvent.change(screen.getByLabelText("Detail"), { target: { value: overLong } });
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

      expect(await screen.findByText("Issue could not be logged. Check the wording and try again.")).toBeTruthy();
      await expect(mockCreateEventDayIssue.mock.results[0]?.value).rejects.toBeInstanceOf(ZodError);
      expect(screen.queryByText("Issue saved on this device and will sync when the connection returns.")).toBeNull();
      expect(mockEnqueueEventDayIssueCreate).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Title")).toHaveProperty("value", staffWordsIssue.title);
      expect(screen.getByLabelText("Detail")).toHaveProperty("value", overLong);
      expect(screen.getByText("Synced")).toBeTruthy();
    });

    // The web can go live minutes before the API that takes staff's own words.
    it("says at once that the API refused an issue's words, keeps what was typed, and queues nothing", async () => {
      mockCreateEventDayIssue.mockRejectedValue(new ApiError(400, "Validation failed", "VALIDATION_ERROR", [
        { code: "custom", path: ["detail"], message: "Unsafe public/client claim phrase \"fire approved\" is not allowed." },
      ]));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      renderPage();
      await screen.findByText("Issue report");
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: staffWordsIssue.title } });
      fireEvent.change(screen.getByLabelText("Detail"), { target: { value: staffWordsIssue.detail } });
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

      expect(await screen.findByText("Issue could not be logged. Check the wording and try again.")).toBeTruthy();
      expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("Issue saved on this device and will sync when the connection returns.")).toBeNull();
      expect(mockEnqueueEventDayIssueCreate).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Title")).toHaveProperty("value", staffWordsIssue.title);
      expect(screen.getByLabelText("Detail")).toHaveProperty("value", staffWordsIssue.detail);
    });

    // This case asserted that such a row waits: in this second step it goes.
    it("sends an issue in staff's own words that an earlier page kept on the device, and acks it", async () => {
      // Queued by a page that took the browser's own refusal of these words
      // for no signal, and kept since for a page that can send them.
      const queue = await deviceQueue();
      await queue.enqueueIssueCreate(EVENT_ID, staffWordsIssue, undefined, FIRST);
      const sent = await standInApi((request) => answer(201, { data: loggedIssue(request.body) }));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      try {
        renderPage();
        await screen.findByText("Issue report");

        await comeBackOnline();
        expect(sent).toEqual([{ method: "POST", path: `/events/${EVENT_ID}/issues`, staffWords: STAFF_WORDS_AS_WRITTEN, body: staffWordsIssue }]);
        expect(await queue.list()).toEqual([]);
        await waitFor(() => { expect(screen.getByText("Synced")).toBeTruthy(); });
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("keeps a queued issue this page's schema refuses on replay (a newer page's field), and sends nothing", async () => {
      // Written by a newer version of the page with one more field: this
      // version's strict schema refuses it, a newer tab or a later sync of
      // this one may send it.
      const { queue, handle } = await deviceQueueWithStore();
      const fromNewerPage = { ...queuedIssue, handedOverAt: NOW };
      await handle.put("issue:from-a-newer-page", {
        kind: "issue_create", queueKey: "issue:from-a-newer-page", eventId: EVENT_ID, queuedAt: NOW, input: fromNewerPage, ...FIRST,
      });
      const actual = await vi.importActual<typeof import("../api/event-day-ops.js")>("../api/event-day-ops.js");
      mockCreateEventDayIssue.mockImplementation(actual.createEventDayIssue);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Morgan event day" });

      await comeBackOnline();
      expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
      // Refused by the schema in the browser, before any request.
      await expect(mockCreateEventDayIssue.mock.results[0]?.value).rejects.toBeInstanceOf(ZodError);
      expect((await queue.list()).map((op) => op.kind)).toEqual(["issue_create"]);
      expect(screen.getByText("1 pending sync")).toBeTruthy();
    });

    // A tablet goes round the team. What one person queued waits for them: the
    // next person's sync sends none of it, and counts none of it as theirs.
    it("sends nothing of the last person's under the next one, says whose it is, and sends both once they are back", async () => {
      const queue = await deviceQueue();
      await queue.enqueueIssueCreate(EVENT_ID, queuedIssue, undefined, FIRST);
      await queue.enqueueTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-by-the-last-person" }, FIRST);
      signInAs(SECOND_PERSON);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockCreateEventDayIssue.mockResolvedValue(openIssueFixture());
      mockUpdateOpsTaskStatus.mockResolvedValue(task("done"));
      renderPage();
      await screen.findByText("Issue report");

      await comeBackOnline();
      expect(mockCreateEventDayIssue).not.toHaveBeenCalled();
      expect(mockUpdateOpsTaskStatus).not.toHaveBeenCalled();
      expect((await queue.list()).map((op) => op.kind).sort()).toEqual(["issue_create", "task_status"]);
      expect(screen.getByText("Synced")).toBeTruthy();
      expect(screen.getAllByText(/It is sent when First Hallkeeper signs in here\./u)).toHaveLength(2);

      signInAs(FIRST_PERSON);
      expect(await screen.findByText("2 pending sync")).toBeTruthy();
      await comeBackOnline();
      expect(mockCreateEventDayIssue.mock.calls).toEqual([[EVENT_ID, queuedIssue]]);
      expect(mockUpdateOpsTaskStatus.mock.calls).toEqual([[TASK_ID, { status: "done", idempotencyKey: "queued-by-the-last-person" }]]);
      expect(await queue.list()).toEqual([]);
    });

    // A row with no author was queued before rows carried one: nobody can say
    // whose it is, so it is sent only on a press. While a sign-in is still
    // being checked the page knows nobody yet, and sends nothing at all.
    it.each(["the person signed in", "someone whose sign-in is still being checked"])("never sends a queued task status with no author by itself for %s", async (who) => {
      const queue = await deviceQueue();
      await queue.enqueueTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-before-authors" });
      if (who !== "the person signed in") signOut();
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      mockUpdateOpsTaskStatus.mockResolvedValue(task("done"));
      renderPage();
      await screen.findByText("Issue report");

      await comeBackOnline();
      expect(mockUpdateOpsTaskStatus).not.toHaveBeenCalled();
      expect((await queue.list()).map((op) => op.kind)).toEqual(["task_status"]);
    });

    it.each([
      ["something between the tablet and the server refuses them", "UNKNOWN", false],
      ["someone else signs in while they are on their way", "FORBIDDEN", true],
    ])("keeps the rows of the very person who made them when %s", async (_why, code, changes) => {
      const queue = await deviceQueue();
      const author = { authorUserId: FIRST_PERSON.id, authorName: FIRST_PERSON.name };
      await queue.enqueueIssueCreate(EVENT_ID, queuedIssue, undefined, author);
      await queue.enqueueTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-by-this-person" }, author);
      signInAs(FIRST_PERSON);
      try {
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        const refuse = (): Promise<never> => {
          if (changes) signInAs(SECOND_PERSON);
          return Promise.reject(new ApiError(403, "Request failed (HTTP 403)", code));
        };
        mockCreateEventDayIssue.mockImplementation(refuse);
        mockUpdateOpsTaskStatus.mockImplementation(refuse);
        renderPage();
        await screen.findByText("Issue report");

        await comeBackOnline();
        expect((await queue.list()).map((op) => op.kind).sort()).toEqual(["issue_create", "task_status"]);
      } finally {
        signOut();
      }
    });

    // The refusal of the very person who made a change is the server's answer
    // to the change: kept, it would be sent and refused at every sync.
    it("lets go of a queued issue and task status the server refuses for the very person who made them", async () => {
      const queue = await deviceQueue();
      const author = { authorUserId: FIRST_PERSON.id, authorName: FIRST_PERSON.name };
      await queue.enqueueIssueCreate(EVENT_ID, queuedIssue, undefined, author);
      await queue.enqueueTaskStatus(TASK_ID, { status: "done", idempotencyKey: "queued-by-this-person" }, author);
      signInAs(FIRST_PERSON);
      try {
        const forbidden = new ApiError(403, "Insufficient permissions", "FORBIDDEN");
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        mockCreateEventDayIssue.mockRejectedValue(forbidden);
        mockUpdateOpsTaskStatus.mockRejectedValue(forbidden);
        renderPage();
        await screen.findByText("Issue report");

        await comeBackOnline();
        expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
        expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(1);
        expect(await queue.list()).toEqual([]);
        expect(screen.queryByText(/pending sync/u)).toBeNull();

        // Nothing of it goes again, under this person or the next.
        signInAs(SECOND_PERSON);
        await comeBackOnline();
        expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
        expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(1);
      } finally {
        signOut();
      }
    });

    // The whole story of a report whose answer never came: logged in the
    // basement, it reached the server but the answer was lost; the page kept
    // it; the signal came back and the queued report went again. The server
    // knows it by the id the page made when it was logged: one issue.
    it("sends a report whose answer never came again under the id it was logged with, and the floor gets one issue", async () => {
      const queue = await deviceQueue();
      const held = new Map<string, EventDayIssue>();
      let answers = false;
      const sent = await standInApi((request) => {
        const issue = loggedIssue(request.body);
        const known = held.get(issue.id);
        if (known === undefined) held.set(issue.id, issue);
        // The first send reaches the server and its answer is lost.
        if (!answers) return Promise.reject(new TypeError("Failed to fetch"));
        return known === undefined ? answer(201, { data: issue }) : answer(200, { data: known });
      });
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      try {
        renderPage();
        await screen.findByText("Issue report");
        fireEvent.change(screen.getByLabelText("Title"), { target: { value: queuedIssue.title } });
        fireEvent.change(screen.getByLabelText("Detail"), { target: { value: queuedIssue.detail } });
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
        await screen.findByText("Issue saved on this device and will sync when the connection returns.");

        answers = true;
        await comeBackOnline();
        const reports = sent.filter((request) => request.method === "POST").map((request) => CreateEventDayIssueInputSchema.parse(request.body));
        expect(reports).toHaveLength(2);
        expect(reports[0]?.id).toMatch(ISSUE_ID);
        expect(reports[1]?.id).toBe(reports[0]?.id);
        expect(held.size).toBe(1);
        expect(await queue.list()).toEqual([]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    /** How a page from before issues carried their own id reads a queued
     *  report before its drain sends it (its api/event-day-ops.ts parses
     *  first): the default branch's CreateEventDayIssueInputSchema as it stood
     *  then, copied word for word, never made from today's. A report it
     *  refuses stays on the tablet unsent, for good. */
    const PageBeforeIssueIdsInput = z.object({
      phaseId: EventPhaseIdSchema.nullable().optional(),
      opsTaskId: OpsTaskIdSchema.nullable().optional(),
      title: z.string().trim().min(1).max(180),
      detail: EventDaySafeTextSchema,
      severity: EventDayIssueSeveritySchema.default("attention"),
      escalationNote: EventDaySafeTextSchema.nullable().optional(),
    }).strict();

    // The web can be rolled back alone, and a tablet then opens the page as it
    // was, with this page's reports still queued on it. A stuck lift reported
    // here must reach someone from that page too.
    it("queues a report in the shape a page from before an issue's own id sends, its id kept beside it for this page", async () => {
      const queue = await deviceQueue();
      let answers = false;
      const sent = await standInApi((request) => (answers ? answer(201, { data: loggedIssue(request.body) }) : Promise.reject(new TypeError("Failed to fetch"))));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      try {
        renderPage();
        await screen.findByText("Issue report");
        fireEvent.change(screen.getByLabelText("Title"), { target: { value: queuedIssue.title } });
        fireEvent.change(screen.getByLabelText("Detail"), { target: { value: queuedIssue.detail } });
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
        await screen.findByText("Issue saved on this device and will sync when the connection returns.");
        const [row] = await queue.list();
        const queued = row?.kind === "issue_create" ? row : undefined;

        // The older page's drain takes the row and sends it as it always did.
        expect(PageBeforeIssueIdsInput.parse(queued?.input)).toEqual({ ...queuedIssue, severity: "attention" });
        expect(queued?.issueId).toMatch(ISSUE_ID);

        // This page sends it under the id it was logged with.
        answers = true;
        await comeBackOnline();
        expect(sent.filter((request) => request.method === "POST").map((request) => request.body)).toEqual([
          { ...queuedIssue, severity: "attention", id: queued?.issueId },
          { ...queuedIssue, severity: "attention", id: queued?.issueId },
        ]);
        expect(await queue.list()).toEqual([]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    // Point 4: a press is a report of its own, under an id of its own, save a
    // second press of the very words still on their way (a double tap).
    it("gives each press of Log issue an id of its own, the same words pressed again after the first was answered included", async () => {
      const sent = await standInApi((request) => answer(201, { data: loggedIssue(request.body) }));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      try {
        renderPage();
        await screen.findByText("Issue report");
        for (const press of [1, 2]) {
          fireEvent.change(screen.getByLabelText("Title"), { target: { value: queuedIssue.title } });
          fireEvent.change(screen.getByLabelText("Detail"), { target: { value: queuedIssue.detail } });
          fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
          await waitFor(() => { expect(sent.filter((request) => request.method === "POST")).toHaveLength(press); });
          await waitFor(() => { expect(screen.getByLabelText("Title")).toHaveProperty("value", ""); });
          // The press has settled, its words no longer on their way.
          await waitFor(() => { expect(screen.getByRole("button", { name: "Log issue" }).getAttribute("aria-busy")).toBe("false"); });
        }
        const ids = sent.filter((request) => request.method === "POST").map((request) => CreateEventDayIssueInputSchema.parse(request.body).id);
        expect(ids[0]).toMatch(ISSUE_ID);
        expect(ids[1]).toMatch(ISSUE_ID);
        expect(ids[1]).not.toBe(ids[0]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("sends a second press of the same words, while the first is still on its way, under the first one's id, and lists the issue once", async () => {
      const answers: ((response: Response) => void)[] = [];
      const sent = await standInApi(() => new Promise<Response>((resolve) => { answers.push(resolve); }));
      // The board's read after the report has not come back: the list is the page's own.
      mockGetEventDayOpsBoard.mockResolvedValueOnce(boardFixture()).mockReturnValue(new Promise<never>(() => undefined));
      try {
        renderPage();
        await screen.findByText("Issue report");
        fireEvent.change(screen.getByLabelText("Title"), { target: { value: queuedIssue.title } });
        fireEvent.change(screen.getByLabelText("Detail"), { target: { value: queuedIssue.detail } });
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
        await waitFor(() => { expect(sent).toHaveLength(2); });

        const reports = sent.map((request) => CreateEventDayIssueInputSchema.parse(request.body));
        expect(reports[0]?.id).toMatch(ISSUE_ID);
        expect(reports[1]?.id).toBe(reports[0]?.id);
        // The server logs it once and answers both with that issue.
        const issue = loggedIssue(sent[0]?.body);
        await act(async () => {
          answers[0]?.(new Response(JSON.stringify({ data: issue }), { status: 201 }));
          answers[1]?.(new Response(JSON.stringify({ data: issue }), { status: 200 }));
          await Promise.resolve();
        });
        expect(await screen.findByText("Issue logged. Staff and hallkeepers are notified.")).toBeTruthy();
        await waitFor(() => { expect(screen.getAllByRole("heading", { level: 3, name: queuedIssue.title })).toHaveLength(1); });
      } finally {
        vi.unstubAllGlobals();
      }
    });

    // The page stays, and the draft with it, when the person goes to another
    // event's board: the same words there are that event's own report.
    it("sends the same words pressed on another event, while the first event's report is still on its way, under an id of their own", async () => {
      const OTHER_EVENT = "00000000-0000-4000-8000-000000003097";
      const otherBoard: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day" } };
      const navigateTo: { current: ((path: string) => void) | null } = { current: null };
      function Navigator(): null {
        const navigate = useNavigate();
        navigateTo.current = (path) => { void navigate(path); };
        return null;
      }
      const sent = await standInApi(() => new Promise<Response>(() => undefined));
      mockGetEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === OTHER_EVENT ? otherBoard : boardFixture()));
      const report = (): void => {
        fireEvent.change(screen.getByLabelText("Title"), { target: { value: queuedIssue.title } });
        fireEvent.change(screen.getByLabelText("Detail"), { target: { value: queuedIssue.detail } });
        fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
      };
      try {
        render(
          <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
            <Navigator />
            <Routes>
              <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
            </Routes>
          </MemoryRouter>,
        );
        await screen.findByText("Issue report");
        report();
        await waitFor(() => { expect(sent).toHaveLength(1); });
        act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
        await screen.findByRole("heading", { level: 1, name: "Other event day" });
        report();
        await waitFor(() => { expect(sent).toHaveLength(2); });

        const reports = sent.map((request) => CreateEventDayIssueInputSchema.parse(request.body));
        expect(sent.map((request) => request.path.includes(OTHER_EVENT))).toEqual([false, true]);
        expect(reports[0]?.id).toMatch(ISSUE_ID);
        expect(reports[1]?.id).toMatch(ISSUE_ID);
        expect(reports[1]?.id).not.toBe(reports[0]?.id);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    // The web and the API go live some minutes apart, in either order, and a
    // step can be rolled back alone. Before the API that takes staff's own
    // words and an issue's own id is live, the page meets one that refuses
    // them.
    describe("an API from before staff's own words and an issue's own id", () => {
      it("keeps a queued issue in staff's own words that it refuses, and sends it once the API takes them", async () => {
        const queue = await deviceQueue();
        await queue.enqueueIssueCreate(EVENT_ID, { ...staffWordsIssue, id: "00000000-0000-4000-8000-000000003060" }, undefined, FIRST);
        let apiIsNew = false;
        const sent = await standInApi((request) => (apiIsNew ? answer(201, { data: loggedIssue(request.body) }) : olderApi(request.body)));
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        try {
          renderPage();
          await screen.findByText("Issue report");

          await comeBackOnline();
          // Refused for its id, sent once more without it, refused for its words: kept.
          expect(sent.map((request) => request.body)).toEqual([
            { ...staffWordsIssue, id: "00000000-0000-4000-8000-000000003060" },
            staffWordsIssue,
          ]);
          expect((await queue.list()).map((op) => op.kind)).toEqual(["issue_create"]);
          expect(screen.getByText("1 pending sync")).toBeTruthy();

          apiIsNew = true;
          await comeBackOnline();
          expect(sent.at(-1)?.body).toEqual({ ...staffWordsIssue, id: "00000000-0000-4000-8000-000000003060" });
          expect(await queue.list()).toEqual([]);
        } finally {
          vi.unstubAllGlobals();
        }
      });

      it("keeps a queued issue in staff's own words that the API of the first step refuses, its id taken", async () => {
        // The first step's API knows the id but still refuses the words: the
        // second step rolled back alone, or its web live before its API.
        const queue = await deviceQueue();
        await queue.enqueueIssueCreate(EVENT_ID, { ...staffWordsIssue, id: "00000000-0000-4000-8000-000000003061" }, undefined, FIRST);
        const FirstStepInput = CreateEventDayIssueInputSchema.extend({ detail: EventDaySafeTextSchema }).strict();
        const sent = await standInApi((request) => {
          const parsed = FirstStepInput.safeParse(request.body);
          return parsed.success
            ? answer(201, { data: loggedIssue(parsed.data) })
            : answer(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
        });
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        try {
          renderPage();
          await screen.findByText("Issue report");

          await comeBackOnline();
          expect(sent.map((request) => request.body)).toEqual([{ ...staffWordsIssue, id: "00000000-0000-4000-8000-000000003061" }]);
          expect((await queue.list()).map((op) => op.kind)).toEqual(["issue_create"]);
          expect(screen.getByText("1 pending sync")).toBeTruthy();
        } finally {
          vi.unstubAllGlobals();
        }
      });

      // Only the refusal of staff's own words waits: any other refusal can
      // never change, and kept it would wait on the tablet for good.
      it.each([
        ["a detail too long", { code: "too_big", path: ["detail"], message: "Too big: expected string to have <=4000 characters" }],
        ["an escalation note the public-wording rule refuses", { code: "custom", path: ["escalationNote"], message: "Unsafe public/client claim phrase \"certified safe\" is not allowed." }],
      ])("lets go of a queued issue the API refuses for good: %s", async (_why, refusal) => {
        const queue = await deviceQueue();
        await queue.enqueueIssueCreate(EVENT_ID, queuedIssue, undefined, FIRST);
        mockCreateEventDayIssue.mockRejectedValue(new ApiError(400, "Validation failed", "VALIDATION_ERROR", [refusal]));
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        renderPage();
        await screen.findByText("Issue report");

        await comeBackOnline();
        expect(mockCreateEventDayIssue).toHaveBeenCalledTimes(1);
        expect(await queue.list()).toEqual([]);
        expect(screen.queryByText(/pending sync/u)).toBeNull();
      });

      // A task's note is staff's own words too. No screen sends one yet; a row
      // that holds one waits as a report does.
      it("keeps a queued task status whose note in staff's own words the API refuses, and sends it once the API takes it", async () => {
        const queue = await deviceQueue();
        const note = "Drapes not fire approved yet; waiting on the supplier.";
        await queue.enqueueTaskStatus(TASK_ID, { status: "blocked", idempotencyKey: "blocked-with-a-note", note }, FIRST);
        mockUpdateOpsTaskStatus.mockRejectedValue(new ApiError(400, "Validation failed", "VALIDATION_ERROR", [
          { code: "custom", path: ["note"], message: "Unsafe public/client claim phrase \"fire approved\" is not allowed." },
        ]));
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        renderPage();
        await screen.findByText("Issue report");

        await comeBackOnline();
        expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(1);
        expect((await queue.list()).map((op) => op.kind)).toEqual(["task_status"]);
        expect(screen.getByText("1 pending sync")).toBeTruthy();

        mockUpdateOpsTaskStatus.mockResolvedValue(task("blocked"));
        await comeBackOnline();
        expect(mockUpdateOpsTaskStatus).toHaveBeenLastCalledWith(TASK_ID, expect.objectContaining({ note, idempotencyKey: "blocked-with-a-note" }));
        expect(await queue.list()).toEqual([]);
      });

      it("logs an issue pressed live without its id, sent once more as it used to be", async () => {
        const sent = await standInApi((request) => olderApi(request.body));
        mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
        try {
          renderPage();
          await screen.findByText("Issue report");
          fireEvent.change(screen.getByLabelText("Title"), { target: { value: queuedIssue.title } });
          fireEvent.change(screen.getByLabelText("Detail"), { target: { value: queuedIssue.detail } });
          fireEvent.click(screen.getByRole("button", { name: "Log issue" }));

          expect(await screen.findByText("Issue logged. Staff and hallkeepers are notified.")).toBeTruthy();
          expect(sent.map((request) => request.body)).toEqual([
            { ...queuedIssue, severity: "attention", id: AN_ISSUE_ID },
            { ...queuedIssue, severity: "attention" },
          ]);
          expect(mockEnqueueEventDayIssueCreate).not.toHaveBeenCalled();
        } finally {
          vi.unstubAllGlobals();
        }
      });
    });

    it("keeps a queued task status this page's schema refuses on replay (a newer page's field), and sends nothing", async () => {
      // Written by a newer version of the page with one more field: this
      // version's strict schema refuses it, a newer tab or a later sync of
      // this one may send it.
      const { queue, handle } = await deviceQueueWithStore();
      const fromNewerPage = { status: "done" as const, idempotencyKey: "pressed-on-a-newer-page", handedOverAt: NOW };
      await handle.put(`task:${TASK_ID}`, {
        kind: "task_status", queueKey: `task:${TASK_ID}`, opsTaskId: TASK_ID, input: fromNewerPage, queuedAt: NOW, ...FIRST,
      });
      const actual = await vi.importActual<typeof import("../api/event-day-ops.js")>("../api/event-day-ops.js");
      mockUpdateOpsTaskStatus.mockImplementation(actual.updateOpsTaskStatus);
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Morgan event day" });

      await comeBackOnline();
      expect(mockUpdateOpsTaskStatus).toHaveBeenCalledTimes(1);
      await expect(mockUpdateOpsTaskStatus.mock.results[0]?.value).rejects.toBeInstanceOf(ZodError);
      expect((await queue.list()).map((op) => op.kind)).toEqual(["task_status"]);
      expect(screen.getByText("1 pending sync")).toBeTruthy();
    });
  });

  // --- Ship Friday, gate line 21 and decision 7 ---------------------------

  it("claims task and issue authority so Mission Control hides its own controls", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();
    await screen.findByText("Morgan event day");
    expect(missionProps.current?.["ownsExecutionControls"]).toBe(false);
    // The board's own task actions stay available regardless of mission state.
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  });

  it("resolves an open issue and refetches the board", async () => {
    const issue = openIssueFixture();
    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [issue] });
    mockUpdateEventDayIssue.mockResolvedValue({ ...issue, status: "resolved", resolvedAt: NOW });
    renderPage();

    await screen.findByText("Chair delivery short");
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));

    await waitFor(() => {
      expect(mockUpdateEventDayIssue).toHaveBeenCalledWith(EVENT_ID, issue.id, { status: "resolved" });
    });
    expect(await screen.findByText("Issue resolved.")).toBeTruthy();
    // Every mutation pulls fresh server truth rather than trusting the patch.
    await waitFor(() => { expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(2); });
  });

  for (const [what, error, said, reads] of [
    ["got no answer", new ApiError(0, "Network error", "NETWORK_ERROR"), "No answer came, so that change may or may not have saved. The issue shows how it stands at the board's next reading.", 2],
    ["was refused", new ApiError(403, "Forbidden", "FORBIDDEN"), "That issue change could not be saved. Try again.", 1],
  ] as const) {
    it(`says what is known of an issue change that ${what}`, async () => {
      mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [openIssueFixture()] });
      mockUpdateEventDayIssue.mockRejectedValue(error);
      renderPage();
      await screen.findByText("Chair delivery short");
      fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
      expect(await screen.findByText(said)).toBeTruthy();
      await waitFor(() => { expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(reads); });
    });
  }

  // An issue change does not ask for staff's own words as written, so its
  // answer holds each refused phrase together for any page (no-break spaces),
  // and a change never touches the detail: the page keeps the words it read,
  // character for character, so what someone copies from it is what was written.
  it("keeps showing an issue in staff's own words as read once someone takes it, though the answer holds them together for any page", async () => {
    const words = "Supplier says the drapes are fire approved but has no certificate on site.";
    const issue = { ...openIssueFixture(), detail: words };
    const detailShown = (text: string) => (_content: string, element: Element | null): boolean => element?.tagName === "P" && element.textContent === text;
    signInAs(FIRST_PERSON);
    try {
      // The board's read after the change has not come back.
      mockGetEventDayOpsBoard.mockResolvedValueOnce({ ...boardFixture(), issues: [issue] }).mockReturnValue(new Promise<never>(() => undefined));
      mockUpdateEventDayIssue.mockResolvedValue({
        ...issue, detail: words.replace("fire approved", "fire\u00a0approved"), status: "in_progress", assignedTo: FIRST_PERSON.id,
      });
      renderPage();
      await screen.findByText(detailShown(words));
      fireEvent.click(screen.getByRole("button", { name: "Take it" }));

      expect(await screen.findByText("Issue assigned to you.")).toBeTruthy();
      expect(screen.getByText(/with you/u)).toBeTruthy();
      expect(screen.getByText(detailShown(words))).toBeTruthy();
      expect(screen.queryByText((_content, element) => element?.tagName === "P" && (element.textContent ?? "").includes("\u00a0"))).toBeNull();
    } finally {
      signOut();
    }
  });

  it("counts only issues someone still has to act on, and keeps resolved ones apart until closed", async () => {
    const open = openIssueFixture();
    const handled = { ...open, id: "00000000-0000-4000-8000-000000003051", title: "Stage lights flicker", status: "in_progress" as const };
    const resolved = { ...open, id: "00000000-0000-4000-8000-000000003052", title: "Cloakroom rail missing", status: "resolved" as const, resolvedAt: NOW };
    const closed = { ...open, id: "00000000-0000-4000-8000-000000003053", title: "Door wedge lost", status: "closed" as const, resolvedAt: NOW };
    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [open, handled, resolved, closed] });
    renderPage();

    await screen.findByText("Chair delivery short");
    expect(screen.getByText("2 open issues.")).toBeTruthy();
    const lists = document.querySelectorAll(".event-day-issue-list");
    expect(Array.from(lists[0]?.querySelectorAll("h3") ?? [], (title) => title.textContent)).toEqual(["Chair delivery short", "Stage lights flicker"]);
    // Resolved waits apart with only Close; a closed issue is gone.
    expect(screen.getByRole("heading", { name: "Resolved" })).toBeTruthy();
    const waiting = document.querySelector(".event-day-issue-list.is-resolved");
    expect(Array.from(waiting?.querySelectorAll("h3") ?? [], (title) => title.textContent)).toEqual(["Cloakroom rail missing"]);
    expect(Array.from(waiting?.querySelectorAll("button") ?? [], (button) => button.textContent)).toEqual(["Close"]);
    expect(screen.queryByText("Door wedge lost")).toBeNull();
  });

  // A report kept on the device is an open issue that only this device knows:
  // beside "Issue saved on this device" the page used to say "No open issues".
  it("never says no issue is open while this event's report waits on the device, and counts no other event's", async () => {
    const held = (eventId: string, queueKey: string) => ({
      kind: "issue_create" as const, queueKey, eventId, queuedAt: NOW, ...FIRST,
      input: { title: "Fire door propped open", detail: "North stair.", severity: "urgent" as const },
    });
    mockCreateEventDayIssue.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    mockListPendingEventDayOps.mockResolvedValue([held(EVENT_ID, "issue:here"), held("another-event", "issue:elsewhere")]);
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();
    expect(await screen.findByText("1 on this device, waiting to sync.")).toBeTruthy();
    expect(screen.queryByText("No open issues.")).toBeNull();
    expect(screen.queryByText("No open issues on this event.")).toBeNull();
    cleanup();

    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [openIssueFixture()] });
    renderPage();
    expect(await screen.findByText("1 open issue. 1 more on this device, waiting to sync.")).toBeTruthy();
  });

  it("says no issue is open once every one is resolved", async () => {
    const resolved = { ...openIssueFixture(), status: "resolved" as const, resolvedAt: NOW };
    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [resolved] });
    renderPage();

    await screen.findByText("Chair delivery short");
    expect(screen.getByText("No open issues.")).toBeTruthy();
    expect(screen.getByText("No open issues on this event.")).toBeTruthy();
  });

  // T-1041: a press joins the reading already out, and that one can hold the
  // issue as it stood before the press, or not at all.
  describe("an issue the server has answered for, and a reading that set out before that", () => {
    const COLLEAGUES: EventDayIssue = { ...openIssueFixture(), id: "00000000-0000-4000-8000-000000003061", title: "Stage lights flicker" };
    const minutesOn = (minutes: number): string => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
    const reading = (...issues: EventDayIssue[]): EventDayOpsBoard => ({ ...boardFixture(), issues });
    const titles = (list: Element | null | undefined): (string | null)[] => Array.from(list?.querySelectorAll("h3") ?? [], (title) => title.textContent);
    const openTitles = (): (string | null)[] => titles(document.querySelector(".event-day-issue-list:not(.is-resolved)"));
    const resolvedTitles = (): (string | null)[] => titles(document.querySelector(".event-day-issue-list.is-resolved"));
    const tenSecondsPass = async (): Promise<void> => {
      await act(async () => { vi.advanceTimersByTime(10_000); await Promise.resolve(); });
    };
    /** The board opens on this reading, and the next one, ten seconds on, is held until it is let land. */
    async function openWithAReadingOut(first: EventDayOpsBoard): Promise<{ readonly land: (board: EventDayOpsBoard) => Promise<void> }> {
      let landHeld: ((board: EventDayOpsBoard) => void) | undefined;
      mockGetEventDayOpsBoard
        .mockResolvedValueOnce(first)
        .mockImplementationOnce(() => new Promise<EventDayOpsBoard>((resolve) => { landHeld = resolve; }));
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
      await tenSecondsPass();
      expect(landHeld).toBeDefined();
      return { land: async (board) => { await act(async () => { landHeld?.(board); await Promise.resolve(); }); } };
    }
    function logIssue(title: string): void {
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: title } });
      fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "North stair, beside the cloakroom." } });
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    }
    beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }); });
    afterEach(() => { vi.useRealTimers(); });

    it("keeps an issue just logged on the board, and goes by the first reading that set out after it", async () => {
      const logged: EventDayIssue = { ...openIssueFixture(), title: "Fire door propped open", createdAt: minutesOn(1), updatedAt: minutesOn(1) };
      const { land } = await openWithAReadingOut(reading());
      mockCreateEventDayIssue.mockResolvedValue(logged);
      logIssue(logged.title);
      await screen.findByText("Issue logged. Staff and hallkeepers are notified.");
      expect(openTitles()).toEqual(["Fire door propped open"]);

      await land(reading(COLLEAGUES));
      await waitFor(() => { expect(openTitles()).toEqual(["Fire door propped open", "Stage lights flicker"]); });
      expect(screen.getByText("2 open issues.")).toBeTruthy();

      // One that set out since holds it no more: it is gone from the board too.
      mockGetEventDayOpsBoard.mockResolvedValue(reading(COLLEAGUES));
      await tenSecondsPass();
      await waitFor(() => { expect(openTitles()).toEqual(["Stage lights flicker"]); });
    });

    it.each([
      ["Resolve", "resolved", ["Chair delivery short"]],
      ["Close", "closed", []],
    ] as const)("keeps an issue off the open ones after %s", async (press, status, resolved) => {
      const issue = openIssueFixture();
      const { land } = await openWithAReadingOut(reading(issue, COLLEAGUES));
      mockUpdateEventDayIssue.mockResolvedValue({ ...issue, status, updatedAt: minutesOn(1), resolvedAt: minutesOn(1) });
      const row = screen.getByText("Chair delivery short").closest("li");
      if (row === null) throw new Error("No row for the issue");
      fireEvent.click(within(row).getByRole("button", { name: press }));
      await waitFor(() => { expect(openTitles()).toEqual(["Stage lights flicker"]); });

      // Read before the press, but after a colleague took the other issue and its words were added to.
      await land(reading({ ...issue, detail: "Nine chairs missing." }, { ...COLLEAGUES, title: "Stage lights flicker again", updatedAt: minutesOn(0.5) }));
      await waitFor(() => { expect(openTitles()).toEqual(["Stage lights flicker again"]); });
      expect(resolvedTitles()).toEqual(resolved);
    });

    it("draws a colleague's later change of the same issue as read", async () => {
      const issue = openIssueFixture();
      const { land } = await openWithAReadingOut(reading(issue));
      mockUpdateEventDayIssue.mockResolvedValue({ ...issue, status: "resolved", updatedAt: minutesOn(1), resolvedAt: minutesOn(1) });
      fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
      await waitFor(() => { expect(resolvedTitles()).toEqual(["Chair delivery short"]); });

      await land(reading({ ...issue, status: "in_progress", updatedAt: minutesOn(2) }));
      await waitFor(() => { expect(openTitles()).toEqual(["Chair delivery short"]); });
      expect(resolvedTitles()).toEqual([]);
    });

    it("keeps an issue closed when the older answer to a double tap that logged it comes last", async () => {
      const logged: EventDayIssue = { ...openIssueFixture(), title: "Fire door propped open", updatedAt: minutesOn(1) };
      const { land } = await openWithAReadingOut(reading());
      let answerSecond: ((issue: EventDayIssue) => void) | undefined;
      mockCreateEventDayIssue
        .mockResolvedValueOnce(logged)
        .mockImplementationOnce(() => new Promise<EventDayIssue>((resolve) => { answerSecond = resolve; }));
      logIssue(logged.title);
      fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
      await waitFor(() => { expect(openTitles()).toEqual(["Fire door propped open"]); });
      await waitFor(() => { expect(answerSecond).toBeDefined(); });
      mockUpdateEventDayIssue.mockResolvedValue({ ...logged, status: "closed", updatedAt: minutesOn(2), resolvedAt: minutesOn(2) });
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await screen.findByText("Issue closed.");
      expect(openTitles()).toEqual([]);

      await act(async () => { answerSecond?.(logged); await Promise.resolve(); });
      await land(reading(COLLEAGUES));
      await waitFor(() => { expect(openTitles()).toEqual(["Stage lights flicker"]); });
    });

    it("shows a report that waited on the device as soon as the server has it, though the sync joins an earlier reading", async () => {
      const sent: EventDayIssue = { ...openIssueFixture(), title: "Lift unavailable", updatedAt: minutesOn(1) };
      const { land } = await openWithAReadingOut(reading());
      let waiting: unknown[] = [{
        kind: "issue_create", queueKey: "issue:waited", eventId: EVENT_ID, queuedAt: NOW, ...FIRST,
        input: { title: sent.title, detail: sent.detail, severity: "attention" },
      }];
      mockListPendingEventDayOps.mockImplementation(() => Promise.resolve(waiting));
      mockAckEventDayOp.mockImplementation(() => { waiting = []; return Promise.resolve(); });
      mockCreateEventDayIssue.mockResolvedValue(sent);
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(openTitles()).toEqual(["Lift unavailable"]); });
      await land(reading(COLLEAGUES));
      await waitFor(() => { expect(openTitles()).toEqual(["Lift unavailable", "Stage lights flicker"]); });
    });
  });

  it("puts an issue whose answer comes after another event was opened on neither the wrong board nor its count", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003090";
    const other: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day" } };
    mockGetEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === OTHER_EVENT ? other : boardFixture()));
    let answer: ((issue: EventDayIssue) => void) | undefined;
    mockCreateEventDayIssue.mockReturnValue(new Promise<EventDayIssue>((resolve) => { answer = resolve; }));
    const { navigateTo } = renderNavigable();
    await screen.findByText("Morgan event day");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Chair delivery short" } });
    fireEvent.change(screen.getByLabelText("Detail"), { target: { value: "Eight chairs missing from the delivery." } });
    fireEvent.click(screen.getByRole("button", { name: "Log issue" }));
    await waitFor(() => { expect(answer).toBeDefined(); });
    act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    // Every later reading of either board is still out.
    mockGetEventDayOpsBoard.mockReturnValue(new Promise<never>(() => undefined));
    await act(async () => { answer?.(openIssueFixture()); await Promise.resolve(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(document.querySelectorAll(".event-day-issue-list h3")).toHaveLength(0);
    expect(screen.getByText("No open issues on this event.")).toBeTruthy();
  });

  it("closes an open issue", async () => {
    const issue = openIssueFixture();
    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), issues: [issue] });
    mockUpdateEventDayIssue.mockResolvedValue({ ...issue, status: "closed" });
    renderPage();

    await screen.findByText("Chair delivery short");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(mockUpdateEventDayIssue).toHaveBeenCalledWith(EVENT_ID, issue.id, { status: "closed" });
    });
  });

  it("says plainly when no supplier arrival has been captured", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), supplierArrivals: [] });
    renderPage();
    await screen.findByText("Supplier arrivals");
    expect(screen.getByText("No supplier is on the Day Board for this event now.")).toBeTruthy();
  });

  it("labels the handoff's own supplier prompts as notes, not as arrivals", async () => {
    const base = boardFixture();
    const pack = base.handoffPack;
    if (pack === null) throw new Error("fixture has a handoff pack");
    const note = { ...pack.supplierInstructions[0], id: "00000000-0000-4000-8000-000000003040", title: "Supplier coordination check", arrivalWindow: null, supplierId: null };
    mockGetEventDayOpsBoard.mockResolvedValue({
      ...base,
      supplierArrivals: [],
      handoffPack: { ...pack, supplierInstructions: [note] },
    });
    renderPage();

    expect(await screen.findByText("Handoff notes")).toBeTruthy();
    expect(screen.getByText("Made from the approved layout. Notes to check, not booked arrivals.")).toBeTruthy();
    expect(screen.getByText("Supplier coordination check")).toBeTruthy();
  });

  it("shows the Diary's booked hour, not the event record's planned one", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    // The event record says 09:00Z; the booking that holds the room says 07:00Z.
    mockGetCalendar.mockResolvedValue({
      venueId: "00000000-0000-4000-8000-000000003004",
      range: { from: NOW, to: NOW },
      rooms: [],
      entries: [{
        entryType: "booking", id: "00000000-0000-4000-8000-000000003060",
        spaceId: "00000000-0000-4000-8000-000000003061", kind: "ink", status: "active", state: "ink",
        title: "Morgan event day", eventType: "wedding",
        startsAt: "2026-06-12T07:00:00.000Z", endsAt: "2026-06-12T20:00:00.000Z",
        rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
        nextAction: null, nextActionDueAt: null, eventId: EVENT_ID, seriesId: null,
      }],
      conflicts: { conflicts: [], checks: {
        inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      } },
    });
    renderPage();
    await screen.findByText("Morgan event day");
    await waitFor(() => { expect(heroLine()).toContain("08:00"); });
    expect(heroLine()).not.toContain("10:00");
  });

  /** The Diary as it answers this board's reading, with these bookings in it. */
  function diaryWith(...entries: readonly Record<string, unknown>[]): Record<string, unknown> {
    return {
      venueId: "00000000-0000-4000-8000-000000003004",
      range: { from: NOW, to: NOW },
      rooms: [],
      entries,
      conflicts: { conflicts: [], checks: {
        inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      } },
    };
  }

  it("shows an event with no date on record as not dated, whatever event was open before it", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003090";
    const undated: EventDayOpsBoard = { ...boardFixture(), event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day", startsAt: null } };
    mockGetEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === OTHER_EVENT ? undated : boardFixture()));
    mockGetCalendar.mockResolvedValue(diaryWith(calendarBooking("00000000-0000-4000-8000-000000003072", "2026-06-12T07:00:00.000Z")));
    const { navigateTo } = renderNavigable();
    await screen.findByText("Morgan event day");
    await waitFor(() => { expect(heroLine()).toContain("08:00"); });

    act(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
    expect(await screen.findByRole("heading", { level: 1, name: "Other event day" })).toBeTruthy();
    // No hour stands in for one: neither a clock with no figures nor what was planned.
    expect(heroLine()).toMatch(/^Date not set(?: · [^·\d]+)? · 120 guests$/u);
    expect(document.querySelector(".event-day-kicker")?.textContent).toBe("Date not set");
  });

  it("shows an event's own planned hour, and says so, until the Diary has answered for it", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003089";
    const later: EventDayOpsBoard = {
      ...boardFixture(),
      event: { ...boardFixture().event, id: OTHER_EVENT, name: "Other event day", startsAt: "2026-06-14T09:00:00.000Z" },
    };
    mockGetEventDayOpsBoard.mockImplementation((id: string) => Promise.resolve(id === OTHER_EVENT ? later : boardFixture()));
    // Each event's reading asks from 36 hours before its own start.
    let answerForLater: ((diary: Record<string, unknown>) => void) | undefined;
    mockGetCalendar.mockImplementation((_venueId: string, from: string) => (from === "2026-06-12T21:00:00.000Z"
      ? new Promise<Record<string, unknown>>((resolve) => { answerForLater = resolve; })
      : Promise.resolve(diaryWith(calendarBooking("00000000-0000-4000-8000-000000003073", "2026-06-12T07:00:00.000Z")))));
    const { navigateTo } = renderNavigable(false);
    await screen.findByText("Morgan event day");
    await waitFor(() => { expect(heroLine()).toContain("08:00"); });

    // Its board comes before the page has drawn that it is loading, so the one
    // board is drawn straight after the other: only the event the hour was
    // found for tells the page that it is not this board's.
    await act(async () => {
      flushSync(() => { navigateTo.current?.(`/ops/events/${OTHER_EVENT}`); });
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Other event day");
    await waitFor(() => { expect(answerForLater).toBeDefined(); });
    expect(heroLine()).toContain("10:00");
    expect(heroLine()).toContain("(planned)");
    expect(heroLine()).not.toContain("08:00");

    await act(async () => {
      answerForLater?.(diaryWith({ ...calendarBooking("00000000-0000-4000-8000-000000003074", "2026-06-14T11:00:00.000Z"), eventId: OTHER_EVENT }));
      await Promise.resolve();
    });
    await waitFor(() => { expect(heroLine()).toContain("12:00"); });
    expect(heroLine()).not.toContain("(planned)");
  });

  it("takes the booked hour away when the event's date is taken off", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetCalendar.mockResolvedValue(diaryWith(calendarBooking("00000000-0000-4000-8000-000000003075", "2026-06-12T07:00:00.000Z")));
    renderPage();
    await screen.findByText("Morgan event day");
    await waitFor(() => { expect(heroLine()).toContain("08:00"); });

    const readAgain = (startsAt: string | null): void => {
      mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), event: { ...boardFixture().event, startsAt } });
      fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    };
    readAgain(null);
    await waitFor(() => { expect(heroLine()).toContain("Date not set"); });
    expect(heroLine()).not.toContain("08:00");

    // Dated again, it is looked up again; a date that cannot be read is none.
    readAgain(NOW);
    await waitFor(() => { expect(heroLine()).toContain("08:00"); });
    readAgain("no date");
    await waitFor(() => { expect(heroLine()).toContain("Date not set"); });
    expect(heroLine()).not.toContain("08:00");
  });

  it("goes back to the planned hour when a later look in the Diary finds no booking, or fails", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    const booked = diaryWith(calendarBooking("00000000-0000-4000-8000-000000003076", "2026-06-12T07:00:00.000Z"));
    mockGetCalendar.mockResolvedValue(booked);
    renderPage();
    await screen.findByText("Morgan event day");
    await waitFor(() => { expect(heroLine()).toContain("08:00"); });
    expect(heroLine()).not.toContain("(planned)");

    // Each new planned start is looked up again.
    const planFor = (startsAt: string): void => {
      mockGetEventDayOpsBoard.mockResolvedValue({ ...boardFixture(), event: { ...boardFixture().event, startsAt } });
      fireEvent.click(screen.getByRole("button", { name: "Sync pending event-day changes" }));
    };
    mockGetCalendar.mockResolvedValue(diaryWith());
    planFor("2026-06-12T10:00:00.000Z");
    await waitFor(() => { expect(heroLine()).toContain("11:00"); });
    expect(heroLine()).toContain("(planned)");

    mockGetCalendar.mockResolvedValue(booked);
    planFor(NOW);
    await waitFor(() => { expect(heroLine()).toContain("08:00"); });
    mockGetCalendar.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    planFor("2026-06-12T10:00:00.000Z");
    await waitFor(() => { expect(heroLine()).toContain("11:00"); });
    expect(heroLine()).toContain("(planned)");
  });

  it("names the event's day against the venue's calendar, and its zone in words", async () => {
    // Midday on the 11th in Glasgow; the event is on the 12th. The device
    // reads UTC, so the venue's clock is named, in words.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-06-11T11:00:00.000Z"));
      mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
      renderPage();
      await screen.findByText("Morgan event day");
      expect(screen.getByText("Tomorrow's event")).toBeTruthy();
      expect(screen.queryByText("Today's event")).toBeNull();
      expect(heroLine()).toContain(" · UK time · ");
      expect(heroLine()).not.toContain("Europe/London");
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks the time as planned when the Diary cannot be read", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetCalendar.mockRejectedValue(new Error("offline"));
    renderPage();
    await screen.findByText("Morgan event day");
    await waitFor(() => { expect(screen.getByText(/\(planned\)/u)).toBeTruthy(); });
  });

  it("ignores a prospect carrying the event's id when choosing the booked hour", async () => {
    // Three surfaces used to disagree: the Day Board and the sheet exclude
    // prospects, this board filtered on `status` alone, so a pipeline row
    // could set the hero hour nobody else recognised.
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    mockGetCalendar.mockResolvedValue({
      venueId: "00000000-0000-4000-8000-000000003004",
      range: { from: NOW, to: NOW },
      rooms: [],
      entries: [
        // Earlier, and active — but a prospect, so not board-worthy.
        { ...calendarBooking("00000000-0000-4000-8000-000000003070", "2026-06-12T05:00:00.000Z"), kind: "prospect", state: "prospect" },
        calendarBooking("00000000-0000-4000-8000-000000003071", "2026-06-12T07:00:00.000Z"),
      ],
      conflicts: { conflicts: [], checks: {
        inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      } },
    });
    renderPage();
    await screen.findByText("Morgan event day");
    // 07:00Z = 08:00 Europe/London — the ink booking, not the 06:00 prospect.
    await waitFor(() => { expect(heroLine()).toContain("08:00"); });
    expect(heroLine()).not.toContain("06:00");
  });

  it("keeps UI language claim-safe", async () => {
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    const { container } = render(
      <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
        <Routes>
          <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText("Morgan event day");
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/fire approved|certified safe|legally compliant|approved for occupancy/iu);
  });
});

describe("the event's guest numbers, changed on its own day", () => {
  const signIn = (role: string): void => {
    useAuthStore.setState({
      user: { id: "person-1", name: "Elaine", email: "elaine@example.test", role, platformRole: "none", venueId: boardFixture().event.venueId }, isAuthenticated: true, isLoading: false,
    });
  };
  beforeEach(() => {
    eventNumbers.get.mockReset().mockResolvedValue(numbersReading(120));
    eventNumbers.set.mockReset().mockResolvedValue(numbersWritten(130));
  });
  afterEach(() => {
    forgetUnsentWords();
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it("shows the number just given under the event's name, though the board cannot be read again", async () => {
    signIn("staff");
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
    expect(heroLine()).toMatch(/ 120 guests$/u);
    mockGetEventDayOpsBoard.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    const reads = mockGetEventDayOpsBoard.mock.calls.length;
    await giveExpected("130");
    await waitFor(() => { expect(heroLine()).toMatch(/ 130 guests$/u); });
    expect(eventNumbers.set).toHaveBeenCalledWith(EVENT_ID, { given: { headcountExpected: 130 }, seen: { headcountExpected: 120 } }, expect.any(AbortSignal));
    await waitFor(() => { expect(mockGetEventDayOpsBoard.mock.calls.length).toBeGreaterThan(reads); });
    expect(heroLine()).toMatch(/ 130 guests$/u);
  });

  const saying = (guests: number, more: Partial<EventDayOpsBoard["event"]> = {}): EventDayOpsBoard =>
    ({ ...boardFixture(), event: { ...boardFixture().event, guestCount: guests, ...more } });

  it.each(["closed", "cancelled", "lost"] as const)("is not offered on an event that is %s, whose number the floor has nothing to do with any more", async (status) => {
    signIn("staff");
    mockGetEventDayOpsBoard.mockResolvedValue(saying(120, { status }));
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
    expect(heroLine()).toMatch(/ 120 guests$/u);
    expect(screen.queryByRole("button", { name: "Change the guest numbers" })).toBeNull();
  });

  const land = async (answer: () => void): Promise<void> => {
    await act(async () => { answer(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  };

  it("keeps the number just given when a reading that set out before it lands after it, and the next reading fails", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      signIn("staff");
      let landHeld: ((board: EventDayOpsBoard) => void) | undefined;
      mockGetEventDayOpsBoard
        .mockResolvedValueOnce(saying(120))
        .mockImplementationOnce(() => new Promise<EventDayOpsBoard>((resolve) => { landHeld = resolve; }))
        .mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      const tenSecondsPass = async (): Promise<void> => {
        await act(async () => { vi.advanceTimersByTime(10_000); await Promise.resolve(); });
      };
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
      await tenSecondsPass();
      expect(landHeld).toBeDefined();
      await giveExpected("130");
      await waitFor(() => { expect(heroLine()).toMatch(/ 130 guests$/u); });

      // It was read before the Save was written. The one asked for after it fails.
      await land(() => { landHeld?.(saying(120)); });
      expect(mockGetEventDayOpsBoard).toHaveBeenCalledTimes(3);
      expect(heroLine()).toMatch(/ 130 guests$/u);

      // One that set out since says how the event stands now.
      mockGetEventDayOpsBoard.mockResolvedValue(saying(140));
      await tenSecondsPass();
      await waitFor(() => { expect(heroLine()).toMatch(/ 140 guests$/u); });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the answer to a Save on the event left behind off the next event's page", async () => {
    const OTHER_EVENT = "00000000-0000-4000-8000-000000003095";
    signIn("staff");
    mockGetEventDayOpsBoard.mockImplementation((id: string) =>
      Promise.resolve(id === OTHER_EVENT ? saying(60, { id: OTHER_EVENT, name: "Other event day" }) : saying(120)));
    let answer: (() => void) | undefined;
    eventNumbers.set.mockImplementation(() => new Promise((resolve) => { answer = () => { resolve(numbersWritten(130)); }; }));
    function NextEvent(): ReactElement {
      const navigate = useNavigate();
      return <button type="button" onClick={() => { void navigate(`/ops/events/${OTHER_EVENT}`); }}>The next event</button>;
    }
    render(
      <MemoryRouter initialEntries={[`/ops/events/${EVENT_ID}`]}>
        <NextEvent />
        <Routes>
          <Route path="/ops/events/:eventId" element={<EventDayOpsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
    await giveExpected("130");
    expect(answer).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "The next event" }));
    await screen.findByRole("heading", { level: 1, name: "Other event day" });
    await land(() => { answer?.(); });
    expect(heroLine()).toMatch(/ 60 guests$/u);
  });

  describe("who knows them", () => {
    const numbers = (expected: number) => ({ headcountExpected: expected, headcountGuaranteed: null, headcountSetFor: null });
    /** The Kitchen was told of 120, and the event has `expected`. */
    const kitchenKnows120 = (expected: number, over: Partial<NumbersSeen> = {}): NumbersSeen => ({
      numbers: numbers(expected), floor: { state: "asked", since: "2026-06-12T08:30:00.000Z" }, over: false, mayName: false,
      departments: [{ name: "Kitchen", last: { id: "00000000-0000-4000-8000-000000003031", numbers: numbers(120), saidBy: "Isla Grant", at: "2026-06-11T09:00:00.000Z" } }], ...over,
    });

    it("is read again when the board shows another number than before", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      try {
        signIn("staff");
        numbersSeen.get.mockResolvedValue(kitchenKnows120(120));
        mockGetEventDayOpsBoard.mockResolvedValue(saying(120));
        renderPage();
        expect(await screen.findByRole("button", { name: "Take it back: Kitchen" })).toBeTruthy();

        // A colleague changes the number at another desk.
        numbersSeen.get.mockResolvedValue(kitchenKnows120(140));
        mockGetEventDayOpsBoard.mockResolvedValue(saying(140));
        await act(async () => { vi.advanceTimersByTime(10_000); await Promise.resolve(); });
        expect(await screen.findByRole("button", { name: "They know: Kitchen" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Take it back: Kitchen" })).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("is read again once the floor has acknowledged the change here", async () => {
      signIn("hallkeeper");
      numbersSeen.get.mockResolvedValue(kitchenKnows120(120));
      mockGetEventDayOpsBoard.mockResolvedValue(saying(120));
      mockGetChangesAwaitingAcknowledgement.mockResolvedValue([requiredChangeFixture()]);
      renderPage();
      const place = await screen.findByRole("region", { name: "Guest numbers" });
      expect(await within(place).findByText(/^Asked to acknowledge this number\. Nobody has yet\./u)).toBeTruthy();

      numbersSeen.get.mockResolvedValue(kitchenKnows120(120, { floor: { state: "acknowledged", by: "Hector Hallkeeper", at: "2026-06-12T09:00:00.000Z" } }));
      mockGetChangesAwaitingAcknowledgement.mockResolvedValue([]);
      fireEvent.click(await screen.findByRole("button", { name: "Acknowledge change" }));
      expect(await within(place).findByText(/^Acknowledged by Hector Hallkeeper\./u)).toBeTruthy();
    });

    it("is said of a day that is over, and nobody is asked", async () => {
      signIn("staff");
      numbersSeen.get.mockResolvedValue(kitchenKnows120(140, { over: true, floor: { state: "not_asked" } }));
      mockGetEventDayOpsBoard.mockResolvedValue(saying(140, { status: "closed" }));
      renderPage();
      const place = await screen.findByRole("region", { name: "Guest numbers" });
      expect(await within(place).findByText("This event is over or is not going ahead, so no department is asked about its numbers any more.")).toBeTruthy();
      expect(within(place).queryByRole("button")).toBeNull();
    });
  });

  it("is read and not changed by a hallkeeper", async () => {
    signIn("hallkeeper");
    mockGetEventDayOpsBoard.mockResolvedValue(boardFixture());
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Morgan event day" });
    expect(screen.queryByRole("button", { name: "Change the guest numbers" })).toBeNull();
  });
});
