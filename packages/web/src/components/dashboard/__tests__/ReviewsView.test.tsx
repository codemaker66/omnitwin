import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import type { ActiveReviewer, PendingReviewEntry, PlannedEvent, ReviewHistoryEntry, SnapshotEnvelope } from "../../../api/configuration-reviews.js";
import { ApiError } from "../../../api/client.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ReviewsView } from "../ReviewsView.js";

// ---------------------------------------------------------------------------
// The Layout reviews desk (roadmap X2): the queue in three stages beside a
// forest decision panel, one next step per stage, every decision said in
// place before and after it is made, and the open review in the address.
// ---------------------------------------------------------------------------

const CONFIG_ID = "00000000-0000-4000-8000-000000007001";
const SECOND_ID = "00000000-0000-4000-8000-000000007099";
const THIRD_ID = "00000000-0000-4000-8000-000000007098";
const VENUE_ID = "00000000-0000-4000-8000-000000007002";
const SPACE_ID = "00000000-0000-4000-8000-000000007003";
const PLANNER_ID = "00000000-0000-4000-8000-000000007010";
/** 11:00 in Glasgow on Friday 19 June 2026. */
const NOW = "2026-06-19T10:00:00.000Z";

const mocks = vi.hoisted(() => ({
  approveLayout: vi.fn(),
  getAvailableTransitions: vi.fn(),
  getLatestSnapshot: vi.fn(),
  getReviewHistory: vi.fn(),
  listPendingReviews: vi.fn(),
  rejectLayout: vi.fn(),
  requestChanges: vi.fn(),
  startReview: vi.fn(),
  withdrawReview: vi.fn(),
  addToast: vi.fn(),
  /** The notice store itself, for the cases that look at what a later person would be shown. */
  notices: null as (typeof import("../../../stores/toast-store.js"))["useToastStore"] | null,
  viewers: [] as ActiveReviewer[],
}));

vi.mock("../../../api/configuration-reviews.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configuration-reviews.js")>(),
  approveLayout: mocks.approveLayout,
  getAvailableTransitions: mocks.getAvailableTransitions,
  getLatestSnapshot: mocks.getLatestSnapshot,
  getReviewHistory: mocks.getReviewHistory,
  listPendingReviews: mocks.listPendingReviews,
  rejectLayout: mocks.rejectLayout,
  requestChanges: mocks.requestChanges,
  startReview: mocks.startReview,
  withdrawReview: mocks.withdrawReview,
}));

vi.mock("../../../hooks/use-review-viewers.js", () => ({
  useReviewViewers: () => ({ viewers: mocks.viewers, loading: false }),
}));

vi.mock("../../../stores/toast-store.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../stores/toast-store.js")>();
  mocks.notices = actual.useToastStore;
  return {
    // The auth store tells the notices who is signed in: the store's own function.
    noticesBelongTo: actual.noticesBelongTo,
    useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown =>
      selector({ addToast: mocks.addToast }),
  };
});

function pendingReview(overrides: Partial<PendingReviewEntry> = {}): PendingReviewEntry {
  return {
    id: CONFIG_ID,
    name: "Reception Room review pack",
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    userId: null,
    reviewStatus: "submitted",
    submittedAt: "2026-06-19T07:00:00.000Z",
    updatedAt: "2026-06-19T07:00:00.000Z",
    guestCount: 120,
    spaceName: "Reception Room",
    plannerName: null,
    eventStartsAt: "2026-10-03T17:00:00.000Z",
    stageSince: "2026-06-19T07:00:00.000Z",
    stageByName: null,
    planned: null,
    ...overrides,
  };
}

const UNSAID = { startsAt: null, endsAt: null, setUpFrom: null, layout: null, guests: null, covers: null, coversToConfirm: false } as const;
const PLANNED: PlannedEvent = {
  title: "Harvest supper of the Incorporation", date: "2027-10-02", guests: 180, exclusive: true,
  activities: [
    { ...UNSAID, room: "Entrance foyer", use: "Arrivals", guests: 1 },
    { room: "Grand Hall", use: "Dinner", startsAt: "18:00", endsAt: "22:00", setUpFrom: "16:30", layout: "dinner", guests: 180, covers: 180, coversToConfirm: true },
    { ...UNSAID, room: "Saloon", use: "Dancing", startsAt: "22:00", endsAt: "01:00" },
  ],
};

function historyEntry(overrides: Partial<ReviewHistoryEntry> = {}): ReviewHistoryEntry {
  return {
    id: "00000000-0000-4000-8000-000000007004",
    configurationId: CONFIG_ID,
    fromStatus: "draft",
    toStatus: "submitted",
    changedByName: "Fiona Grant",
    note: "Submitted for review.",
    createdAt: "2026-06-19T07:00:00.000Z",
    ...overrides,
  };
}

function gates(currentStatus: string, availableTransitions: string[], internalDemoReviewEligible = false) {
  return { currentStatus, availableTransitions, internalDemoReviewEligible };
}

const TO_START = gates("submitted", ["under_review", "withdrawn"]);
const IN_REVIEW = gates("under_review", ["approved", "rejected", "changes_requested", "withdrawn"]);

const SNAPSHOT_ID = "00000000-0000-4000-8000-000000007005";

function snapshotEnvelope(): SnapshotEnvelope {
  return {
    id: SNAPSHOT_ID,
    configurationId: CONFIG_ID,
    version: 2,
    payload: {
      config: { id: CONFIG_ID, name: "Reception Room review pack", guestCount: 120, layoutStyle: "dinner-rounds" },
      venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
      space: { name: "Reception Room", widthM: 12, lengthM: 8, heightM: 4 },
      timing: null,
      instructions: null,
      phases: [],
      totals: {
        entries: [
          { name: "Round table", category: "table", qty: 12 },
          { name: "Banquet chair", category: "chair", qty: 120 },
          { name: "Lectern", category: "av", qty: 1 },
        ],
        totalRows: 3,
        totalItems: 133,
      },
      diagramUrl: null,
      floorPlan: {
        coordinateSpace: "real_m_v1",
        outline: [{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }],
        objects: [{
          objectId: "00000000-0000-4000-8000-000000007101", assetDefinitionId: "00000000-0000-4000-8000-000000007102",
          name: "Round table", category: "table", x: 4, z: 4, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder",
        }],
      },
      webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG_ID}`,
      generatedAt: "2026-06-19T07:00:00.000Z",
      approval: null,
    },
    diagramUrl: null,
    pdfUrl: null,
    sourceHash: "a".repeat(64),
    createdAt: "2026-06-19T07:00:00.000Z",
    createdBy: null,
    approvedAt: null,
    approvedBy: null,
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((error: Error) => void) | undefined;
  return {
    promise: new Promise<T>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; }),
    resolve: value => { resolvePromise?.(value); },
    reject: error => { rejectPromise?.(error); },
  };
}

/** The person reading the queue, and another who may sign in after them on the same computer. */
const REVIEWER = { id: "00000000-0000-4000-8000-000000007030", name: "Catherine Tait", email: "", role: "staff", platformRole: "none" as const, venueId: VENUE_ID };
const NEXT_PERSON = { ...REVIEWER, id: "00000000-0000-4000-8000-000000007031", name: "Fiona Grant" };

/** Lays the desk out as a wide screen does: the queue and the panel side by side. */
function wideDesk(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(min-width: 1180px)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

function row(name: string): HTMLElement {
  const found = document.querySelectorAll<HTMLButtonElement>("button[data-review-id]");
  const match = [...found].find((button) => button.getAttribute("aria-label")?.startsWith(`${name},`) === true);
  if (match === undefined) throw new Error(`No queue row for ${name}`);
  return match;
}

async function findRow(name: string): Promise<HTMLElement> {
  return waitFor(() => row(name));
}

async function openReview(name = "Reception Room review pack"): Promise<void> {
  fireEvent.click(await findRow(name));
  await screen.findByRole("heading", { level: 2, name });
}

/** Presses a decision once it is open: it is there, and held, while the review or its submitted plan is being read. */
async function pressOnceOpen(name: string): Promise<void> {
  const button = (): HTMLElement => screen.getByRole("button", { name });
  await waitFor(() => { expect(button()).toHaveProperty("disabled", false); });
  fireEvent.click(button());
}

beforeEach(() => {
  // Answers one case left unused must not meet the next.
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.viewers = [];
  mocks.listPendingReviews.mockResolvedValue([pendingReview()]);
  mocks.getReviewHistory.mockResolvedValue([historyEntry()]);
  mocks.getAvailableTransitions.mockResolvedValue(TO_START);
  mocks.getLatestSnapshot.mockResolvedValue(snapshotEnvelope());
  mocks.approveLayout.mockResolvedValue({ reviewStatus: "approved", notificationPolicy: "team_requested", snapshot: snapshotEnvelope() });
  wideDesk();
});

afterEach(() => {
  cleanup();
  act(() => { useAuthStore.getState().logout(); });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the queue", () => {
  it("lists layouts by stage, the longest-waiting first, each led by its event's date", async () => {
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ id: THIRD_ID, name: "Burns supper", reviewStatus: "changes_requested", plannerName: "Ross Kerr",
        stageSince: "2026-06-17T09:00:00.000Z", eventStartsAt: null }),
      pendingReview({ id: SECOND_ID, name: "Late submission", stageSince: "2026-06-19T09:30:00.000Z", plannerName: "Fiona Grant" }),
      pendingReview({ name: "Reception Room review pack", stageSince: "2026-06-18T16:00:00.000Z" }),
      pendingReview({ id: "00000000-0000-4000-8000-000000007097", name: "Hogmanay ball", reviewStatus: "under_review",
        stageByName: "Catherine Tait", stageSince: "2026-06-19T08:14:00.000Z", eventStartsAt: "2027-12-31T19:00:00.000Z" }),
    ]);
    render(<ReviewsView />);

    await findRow("Reception Room review pack");
    const headings = [...document.querySelectorAll(".enq-group")].map((heading) => heading.textContent);
    expect(headings).toEqual(["To start, 2", "In review, 1", "With planner, 1"]);
    const order = [...document.querySelectorAll("button[data-review-id]")].map((button) => button.getAttribute("aria-label")?.split(",")[0]);
    expect(order).toEqual(["Reception Room review pack", "Late submission", "Hogmanay ball", "Burns supper"]);

    expect(row("Late submission").getAttribute("aria-label"))
      .toBe("Late submission, To start, event Sat 3 Oct 2026, Reception Room, 120 guests, Planned by Fiona Grant, submitted 30 minutes ago");
    expect(row("Burns supper").getAttribute("aria-label")).toContain("no event date yet");
    expect(row("Burns supper").getAttribute("aria-label")).toContain("changes asked for 2 days ago");
    // The event's date leads each row; a year is shown only when it is not this one.
    expect(within(row("Hogmanay ball")).getByText("31").closest(".enq-date")?.textContent).toBe("Fri31Dec ’27");
    // The wait is copper where it waits on the venue, and plain where it waits on the planner.
    expect(row("Late submission").querySelector(".rev-row__wait")).not.toBeNull();
    expect(row("Burns supper").querySelector(".rev-row__wait")).toBeNull();

    expect(screen.getByRole("button", { name: "To start, 2" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: "All, 4" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("reviews-summary").textContent)
      .toBe("2 layouts to start are waiting for a reviewer; the longest-waiting was submitted yesterday. 1 layout in review waits for a decision. 1 layout with its planner for changes.");
  });

  it("filters the queue by the stage counts", async () => {
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview(),
      pendingReview({ id: SECOND_ID, name: "Hogmanay ball", reviewStatus: "under_review" }),
    ]);
    render(<ReviewsView />);
    await findRow("Reception Room review pack");
    fireEvent.click(screen.getByRole("button", { name: "In review, 1" }));
    expect(document.querySelectorAll("button[data-review-id]")).toHaveLength(1);
    expect(row("Hogmanay ball")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "With planner, 0" }));
    expect(screen.getByRole("heading", { name: "None at this stage" })).toBeDefined();
  });

  it("moves along the queue with j, k and the arrow keys, and opens a row with Enter", async () => {
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview(),
      pendingReview({ id: SECOND_ID, name: "Late submission", stageSince: "2026-06-19T09:30:00.000Z" }),
    ]);
    render(<ReviewsView />);
    const first = await findRow("Reception Room review pack");
    expect(first.tabIndex).toBe(0);
    expect(row("Late submission").tabIndex).toBe(-1);
    first.focus();
    fireEvent.keyDown(first, { key: "j" });
    expect(document.activeElement).toBe(row("Late submission"));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
    fireEvent.click(first);
    const heading = await screen.findByRole("heading", { level: 2, name: "Reception Room review pack" });
    await waitFor(() => { expect(document.activeElement).toBe(heading); });
  });

  it("says a queue that could not be read, and reads it again", async () => {
    mocks.listPendingReviews
      .mockRejectedValueOnce(new Error("review registry offline"))
      .mockResolvedValueOnce([pendingReview()]);
    render(<ReviewsView />);
    expect((await screen.findByTestId("reviews-load-error")).textContent).toContain("review registry offline");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await findRow("Reception Room review pack")).toBeDefined();
    expect(mocks.listPendingReviews).toHaveBeenCalledTimes(2);
  });

  it("never says all is done of a queue it has not read", async () => {
    mocks.listPendingReviews.mockRejectedValueOnce(new Error("review registry offline")).mockResolvedValueOnce([]);
    render(<ReviewsView />);
    expect(await screen.findByTestId("reviews-load-error")).toBeDefined();
    expect(screen.getByRole("heading", { name: "The queue has not been read" })).toBeDefined();
    expect(screen.queryByText(/all caught up/iu)).toBeNull();
    expect(screen.queryByTestId("reviews-summary")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "All caught up" })).toBeDefined();
  });

  it("says from when the queue is once a quiet read of it fails, and drops that at the next answer", async () => {
    mocks.listPendingReviews.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline")).mockResolvedValue([pendingReview()]);
    render(<ReviewsView />);
    expect(await screen.findByRole("heading", { name: "All caught up" })).toBeDefined();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect((await screen.findByTestId("reviews-behind")).textContent).toMatch(/^The queue could not be read again, so this is how it stood at [0-9]{2}:[0-9]{2}\./u);
    expect(screen.getByTestId("reviews-summary").textContent).toBe("No layout was waiting for review when the queue was last read.");
    expect(screen.getByRole("heading", { name: "All caught up when last read" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "No layouts were waiting" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    expect(await findRow("Reception Room review pack")).toBeDefined();
    expect(screen.queryByTestId("reviews-behind")).toBeNull();
  });

  it("keeps the rows it read, and says so, when a quiet read has had no answer", async () => {
    mocks.listPendingReviews.mockResolvedValueOnce([pendingReview()]).mockReturnValue(new Promise(() => undefined));
    render(<ReviewsView />);
    await findRow("Reception Room review pack");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.queryByTestId("reviews-behind")).toBeNull();
    // A glance back a moment later is not yet a wait worth a word.
    vi.setSystemTime(new Date(NOW).getTime() + 5_000);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.queryByTestId("reviews-behind")).toBeNull();
    vi.setSystemTime(new Date(NOW).getTime() + 65_000);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByTestId("reviews-behind")).toBeDefined();
    expect(row("Reception Room review pack")).toBeDefined();
  });

  it("goes on saying from when the queue is when the read it offers fails too", async () => {
    mocks.listPendingReviews.mockResolvedValueOnce([pendingReview()]).mockRejectedValue(new Error("offline"));
    render(<ReviewsView />);
    await findRow("Reception Room review pack");
    // Every read after the first one fails, an hour later.
    const stood = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(NOW));
    const says = `The queue could not be read again, so this is how it stood at ${stood}.`;
    vi.setSystemTime(new Date(NOW).getTime() + 3_600_000);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect((await screen.findByTestId("reviews-behind")).textContent).toContain(says);
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    expect(screen.getByText("Reading the queue again…")).toBeDefined();
    expect((await screen.findByTestId("reviews-behind")).textContent).toContain(says);
    expect(screen.getByRole("button", { name: "Read it again" })).toBeDefined();
    expect(screen.queryByTestId("reviews-load-error")).toBeNull();
    expect(row("Reception Room review pack")).toBeDefined();
    // And so it stays when the next quiet read fails as well.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(mocks.listPendingReviews).toHaveBeenCalledTimes(4); });
    expect((await screen.findByTestId("reviews-behind")).textContent).toContain(says);
  });

  it("does not say that a queue read and found empty was never read, when the read it offers has no answer", async () => {
    mocks.listPendingReviews.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline")).mockReturnValue(new Promise(() => undefined));
    render(<ReviewsView />);
    expect(await screen.findByRole("heading", { name: "All caught up" })).toBeDefined();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    fireEvent.click(await screen.findByRole("button", { name: "Read it again" }));
    vi.setSystemTime(new Date(NOW).getTime() + 65_000);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByTestId("reviews-behind")).toBeDefined();
    expect(screen.getByRole("heading", { name: "All caught up when last read" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "The queue has not been read" })).toBeNull();
    expect(screen.queryByTestId("reviews-load-error")).toBeNull();
  });

  it("says a queue could not be read when a glance away replaced its first read and that failed too", async () => {
    mocks.listPendingReviews.mockReturnValueOnce(new Promise(() => undefined)).mockRejectedValueOnce(new Error("review registry offline")).mockResolvedValue([pendingReview()]);
    render(<ReviewsView />);
    expect(screen.getByText("Reading the queue…")).toBeDefined();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect((await screen.findByTestId("reviews-load-error")).textContent).toContain("review registry offline");
    expect(screen.queryByText("Reading the queue…")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await findRow("Reception Room review pack")).toBeDefined();
  });

  it("does not say it is reading the queue for ever when nothing answers, and shows the queue once something does", async () => {
    const late = deferred<PendingReviewEntry[]>();
    mocks.listPendingReviews.mockReturnValueOnce(new Promise(() => undefined)).mockReturnValue(late.promise);
    render(<ReviewsView />);
    vi.setSystemTime(new Date(NOW).getTime() + 5_000);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.queryByTestId("reviews-load-error")).toBeNull();
    vi.setSystemTime(new Date(NOW).getTime() + 65_000);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect((await screen.findByTestId("reviews-load-error")).textContent).toContain("The queue could not be read: no answer has come yet.");
    await act(async () => { late.resolve([pendingReview()]); await late.promise; });
    expect(await findRow("Reception Room review pack")).toBeDefined();
    expect(screen.queryByTestId("reviews-load-error")).toBeNull();
  });

  it("reads each venue's name from the API's answer, and a queue from an API that does not name it yet", async () => {
    const { listPendingReviews } = await vi.importActual<typeof import("../../../api/configuration-reviews.js")>("../../../api/configuration-reviews.js");
    const entries = [pendingReview({ venueName: "North Hall" }), pendingReview({ id: SECOND_ID, venueName: null }), pendingReview({ id: THIRD_ID })];
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: { entries } })));
    try {
      expect((await listPendingReviews()).map((entry) => entry.venueName)).toEqual(["North Hall", null, undefined]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says when nothing is waiting", async () => {
    mocks.listPendingReviews.mockResolvedValue([]);
    render(<ReviewsView />);
    expect(await screen.findByRole("heading", { name: "No layouts waiting" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "All caught up" })).toBeDefined();
    expect(screen.getByTestId("reviews-summary").textContent).toBe("All caught up: no layout is waiting for review.");
  });
});

describe("the address", () => {
  it("opens the review the address names, and follows the review that is open", async () => {
    const shown = vi.fn();
    mocks.listPendingReviews.mockResolvedValue([pendingReview(), pendingReview({ id: SECOND_ID, name: "Late submission" })]);
    render(<ReviewsView reviewId={CONFIG_ID} onReviewShown={shown} />);
    expect(await screen.findByRole("heading", { level: 2, name: "Reception Room review pack" })).toBeDefined();
    expect(await screen.findByRole("button", { name: "Start review" })).toBeDefined();
    await waitFor(() => { expect(shown).toHaveBeenLastCalledWith(CONFIG_ID); });
    expect(shown).not.toHaveBeenCalledWith(null);

    fireEvent.click(row("Late submission"));
    await waitFor(() => { expect(shown).toHaveBeenLastCalledWith(SECOND_ID); });
    fireEvent.click(screen.getByRole("button", { name: "Close review" }));
    await waitFor(() => { expect(shown).toHaveBeenLastCalledWith(null); });
    expect(screen.queryByRole("heading", { level: 2, name: "Late submission" })).toBeNull();
  });

  it("says so, and lands on the queue, when the linked review is no longer waiting", async () => {
    const shown = vi.fn();
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ id: SECOND_ID, name: "Someone else's review" })]);
    render(<ReviewsView reviewId={CONFIG_ID} onReviewShown={shown} />);
    expect((await screen.findByTestId("reviews-link-notice")).textContent)
      .toBe("The review you followed is no longer waiting for a decision.");
    expect(row("Someone else's review")).toBeDefined();
    expect(screen.queryByTestId("reviews-load-error")).toBeNull();
    expect(shown).toHaveBeenLastCalledWith(null);
  });

  it("says of a link followed while the queue is behind only what the last reading showed", async () => {
    mocks.listPendingReviews.mockResolvedValueOnce([pendingReview({ id: SECOND_ID, name: "Someone else's review" })]).mockRejectedValue(new Error("offline"));
    const desk = render(<ReviewsView reviewId={null} />);
    await findRow("Someone else's review");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await screen.findByTestId("reviews-behind");
    desk.rerender(<ReviewsView reviewId={CONFIG_ID} />);
    expect((await screen.findByTestId("reviews-link-notice")).textContent)
      .toBe("The review you followed was not waiting for a decision when the queue was last read.");
  });

  it("keeps the address while the queue cannot be read, and opens the review once it is", async () => {
    const shown = vi.fn();
    mocks.listPendingReviews.mockRejectedValueOnce(new Error("review registry offline")).mockResolvedValue([pendingReview()]);
    render(<ReviewsView reviewId={CONFIG_ID} onReviewShown={shown} />);
    await screen.findByTestId("reviews-load-error");
    expect(shown).not.toHaveBeenCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Reception Room review pack" })).toBeDefined();
    await waitFor(() => { expect(shown).toHaveBeenLastCalledWith(CONFIG_ID); });
  });

  it("on a narrow screen, lets the reviewer go back to the queue without being pulled back in", async () => {
    vi.mocked(window.matchMedia).mockRestore();
    render(<ReviewsView reviewId={CONFIG_ID} />);
    await screen.findByRole("button", { name: "Start review" });
    expect(document.querySelector("button[data-review-id]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to reviews" }));
    expect(await findRow("Reception Room review pack")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
  });
});

describe("the decision panel", () => {
  it("says who has the review and since when, in the venue's time, and names a colleague looking at it too", async () => {
    mocks.viewers = [{ userId: "00000000-0000-4000-8000-000000007020", displayName: "Ross Kerr", lastSeenAt: NOW }];
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review", stageByName: "Catherine Tait" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.getReviewHistory.mockResolvedValue([
      historyEntry(),
      historyEntry({ id: "00000000-0000-4000-8000-000000007006", fromStatus: "submitted", toStatus: "under_review",
        changedByName: "Catherine Tait", note: null, createdAt: "2026-06-19T09:14:00.000Z" }),
    ]);
    render(<ReviewsView />);
    await openReview();

    expect(await screen.findByText("In review with Catherine Tait since 10:14")).toBeDefined();
    const presence = screen.getByTestId("review-presence");
    expect(presence.textContent).toBe("Ross Kerr is looking at this too.");
    expect(presence.getAttribute("role")).toBe("status");
    // The facts a reviewer decides on, in large type.
    const facts = document.querySelector(".enq-facts");
    expect(facts?.textContent).toContain("3 Oct 2026");
    expect(facts?.textContent).toContain("120");
    expect(facts?.textContent).toContain("Reception Room");
    // The timeline in sentences, in venue time.
    const timeline = document.querySelector(".enq-timeline");
    expect(timeline?.textContent).toContain("Fiona Grant submitted it for review.Fri 19 Jun, 08:00");
    expect(timeline?.textContent).toContain("Catherine Tait started the review.Fri 19 Jun, 10:14");
  });

  it("says when the planner sent the plan again after the venue asked for changes", async () => {
    mocks.getReviewHistory.mockResolvedValue([
      historyEntry(),
      historyEntry({ id: "00000000-0000-4000-8000-000000007006", fromStatus: "submitted", toStatus: "under_review",
        changedByName: "Catherine Tait", note: null, createdAt: "2026-06-19T09:14:00.000Z" }),
      historyEntry({ id: "00000000-0000-4000-8000-000000007007", fromStatus: "under_review", toStatus: "changes_requested",
        changedByName: "Catherine Tait", note: "Move the top table back", createdAt: "2026-06-19T09:30:00.000Z" }),
      historyEntry({ id: "00000000-0000-4000-8000-000000007008", fromStatus: "changes_requested", toStatus: "submitted",
        changedByName: "Fiona Grant", note: null, createdAt: "2026-06-19T11:00:00.000Z" }),
    ]);
    render(<ReviewsView />);
    await openReview();

    const timeline = await waitFor(() => {
      const found = document.querySelector(".enq-timeline");
      expect(found?.textContent).toContain("Fiona Grant submitted it again for review.");
      return found;
    });
    expect(timeline?.textContent).toContain("Fiona Grant submitted it for review.Fri 19 Jun, 08:00");
    expect(timeline?.textContent).toContain("Fiona Grant submitted it again for review.Fri 19 Jun, 12:00");
  });

  it("shows what the plan says of its event beside what the Diary says, and says nothing twice", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ eventStartsAt: null, planned: PLANNED })]);
    render(<ReviewsView />);
    expect((await findRow("Reception Room review pack")).getAttribute("aria-label"))
      .toBe("Reception Room review pack, To start, no event date yet, They have Sat 2 Oct 2027 in mind, Reception Room, 120 guests, submitted 3 hours ago");
    await openReview();
    // No day of theirs takes the Diary's place.
    expect(document.querySelector(".enq-facts > div")?.textContent).toBe("Event dateNot in the DiaryThey have Saturday 2 October 2027 in mind");
    const event = within(screen.getByTestId("review-planned-event"));
    expect(event.getByText("Harvest supper of the Incorporation · 180 guests in all")).toBeDefined();
    expect(event.getByText("They ask about exclusive hire.")).toBeDefined();
    expect(event.getAllByRole("listitem").map((item) => [...item.children].map((part) => part.textContent))).toEqual([
      ["Not set", "ArrivalsEntrance foyer · 1 guest"],
      ["18:00", "DinnerUntil 22:00 · Grand Hall · 180 guests · set up from 16:30 · dinner layout · 180 covers, to be confirmed"],
      ["22:00", "DancingUntil 01:00 the next day · Saloon"],
    ]);
  });

  it("shows no part of an event that the plan does not say, nor what stands on the review already", async () => {
    const same = { ...PLANNED, title: "Reception Room review pack", date: "2026-10-03", guests: 120, exclusive: false, activities: [] };
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ planned: same }), pendingReview({ id: SECOND_ID, name: "Late submission", planned: { ...same, date: "2026-10-04" } })]);
    render(<ReviewsView />);
    await openReview();
    expect(screen.queryByTestId("review-planned-event")).toBeNull();
    expect(document.querySelector(".enq-facts > div")?.textContent).toBe("Saturday, in 3 months3 Oct 2026");
    // Another day than the Diary's is told beside it.
    await openReview("Late submission");
    expect(document.querySelector(".enq-facts > div")?.textContent).toBe("Saturday, in 3 months3 Oct 2026They have Sunday 4 October 2026 in mind");
    expect(row("Late submission").getAttribute("aria-label")).toContain("event Sat 3 Oct 2026, They have Sun 4 Oct 2026 in mind, ");
    expect(screen.getByTestId("review-planned-event").textContent).toContain("Reception Room review pack");
  });

  it("reads the event from the API's answer, and a queue from an API that does not give it yet", async () => {
    const { listPendingReviews } = await vi.importActual<typeof import("../../../api/configuration-reviews.js")>("../../../api/configuration-reviews.js");
    const { planned: _none, ...before } = pendingReview({ id: SECOND_ID });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: { entries: [pendingReview({ planned: PLANNED }), before] } })));
    try {
      expect((await listPendingReviews()).map((entry) => entry.planned)).toEqual([PLANNED, null]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the plan as it was submitted: its version, its largest items and a drawing", async () => {
    render(<ReviewsView />);
    await openReview();
    expect(await screen.findByText("Version 2, frozen Fri 19 Jun, 08:00")).toBeDefined();
    const items = [...document.querySelectorAll(".rev-plan__items > div")].map((item) => item.textContent);
    expect(items).toEqual(["Banquet chair120", "Round table12", "Lectern1"]);
    expect(screen.getByRole("img", { name: "Plan of Reception Room review pack as submitted: 1 piece in the Reception Room" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Open the layout (opens in a new tab)" }).getAttribute("href")).toBe(`/plan/${CONFIG_ID}`);
    expect(screen.getByRole("link", { name: "Preview the setup sheet (opens in a new tab)" }).getAttribute("href")).toBe(`/hallkeeper/${CONFIG_ID}`);
  });

  it("says when the submitted plan could not be read, and reads it again", async () => {
    mocks.getLatestSnapshot.mockRejectedValueOnce(new Error("snapshot store offline"));
    render(<ReviewsView />);
    await openReview();
    expect(await screen.findByText("The submitted plan could not be read.")).toBeDefined();
    fireEvent.click(within(document.querySelector(".rev-plan__retry") as HTMLElement).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Version 2, frozen Fri 19 Jun, 08:00")).toBeDefined();
  });

  it("starts a review in place, then offers the decision with focus on it", async () => {
    mocks.getAvailableTransitions.mockResolvedValueOnce(TO_START).mockResolvedValueOnce(IN_REVIEW);
    mocks.getReviewHistory
      .mockResolvedValueOnce([historyEntry()])
      .mockResolvedValueOnce([historyEntry(), historyEntry({ id: "00000000-0000-4000-8000-000000007006", fromStatus: "submitted",
        toStatus: "under_review", changedByName: "Catherine Tait", note: null, createdAt: NOW })]);
    mocks.startReview.mockResolvedValue("under_review");
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Start review");
    const approve = await screen.findByRole("button", { name: "Approve…" });
    await waitFor(() => { expect(document.activeElement).toBe(approve); });
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
    expect(screen.getByText("Catherine Tait started the review.")).toBeDefined();
    expect(screen.getByText("In review with Catherine Tait since 11:00")).toBeDefined();
    expect(within(document.querySelector(".enq-panel__status") as HTMLElement).getByText("In review")).toBeDefined();
    expect(mocks.getAvailableTransitions).toHaveBeenCalledTimes(2);
  });

  it("says a review the reader holds is in review with them", async () => {
    useAuthStore.setState({ user: { id: "00000000-0000-4000-8000-000000007030", name: "Catherine Tait", email: "catherine@example.test",
      role: "staff", platformRole: "none", venueId: VENUE_ID }, isAuthenticated: true });
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review", stageByName: "Catherine Tait" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.getReviewHistory.mockResolvedValue([historyEntry(), historyEntry({ id: "00000000-0000-4000-8000-000000007006",
      fromStatus: "submitted", toStatus: "under_review", changedByName: "Catherine Tait", note: null, createdAt: "2026-06-19T09:14:00.000Z" })]);
    render(<ReviewsView />);
    await openReview();
    expect(await screen.findByText("In review with you since 10:14")).toBeDefined();
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it("offers only the steps the server allows for this stage", async () => {
    mocks.getAvailableTransitions.mockResolvedValue(gates("submitted", []));
    render(<ReviewsView />);
    await openReview();
    expect(await screen.findByText("Your role has no decision to make while this review is waiting for a reviewer.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Withdraw…" })).toBeNull();
  });

  it("hides the steps when they cannot be read, and reads them again", async () => {
    mocks.getReviewHistory
      .mockRejectedValueOnce(new Error("history service unavailable"))
      .mockResolvedValueOnce([historyEntry()]);
    render(<ReviewsView />);
    await openReview();
    expect((await screen.findByTestId("review-context-error")).textContent).toContain("history service unavailable");
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
    fireEvent.click(within(screen.getByTestId("review-context-error")).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Start review" })).toBeDefined();
    expect(screen.getByText("Fiona Grant submitted it for review.")).toBeDefined();
  });
});

describe("decisions say who hears, and what happened", () => {
  it("asks once before approving, names who is emailed, and offers the next review afterwards", async () => {
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ userId: PLANNER_ID, reviewStatus: "under_review" }),
      pendingReview({ id: SECOND_ID, name: "Late submission", stageSince: "2026-06-19T09:30:00.000Z" }),
    ]);
    mocks.getAvailableTransitions.mockImplementation((id: string) => Promise.resolve(id === CONFIG_ID ? IN_REVIEW : TO_START));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    expect(screen.getByTestId("approve-consequence").textContent).toBe("Approving emails the planner and your venue's hallkeepers.");
    expect(mocks.approveLayout).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    await waitFor(() => { expect(mocks.approveLayout).toHaveBeenCalledWith(CONFIG_ID, undefined, undefined, SNAPSHOT_ID); });
    const recorded = await screen.findByTestId("review-recorded");
    expect(recorded.textContent).toBe("Reception Room review pack");
    expect(screen.getByText("Approved. The planner and your hallkeepers are being emailed.")).toBeDefined();
    expect(() => row("Reception Room review pack")).toThrow();
    const next = screen.getByRole("button", { name: "Open the next review" });
    expect(screen.getByText("Next: Late submission")).toBeDefined();
    await waitFor(() => { expect(document.activeElement).toBe(next); });
    fireEvent.click(next);
    expect(await screen.findByRole("heading", { level: 2, name: "Late submission" })).toBeDefined();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("does not promise the planner an email when the layout has no planner account", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    expect(screen.getByTestId("approve-consequence").textContent)
      .toBe("Approving emails your venue's hallkeepers. This layout has no planner account to email.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Ask for changes…" }));
    const confirm = screen.getByTestId("review-confirm-changes_requested");
    expect(confirm.textContent).toContain("This layout has no planner account, so nobody is emailed.");
    expect(within(confirm).getByRole("button", { name: "Record the request" })).toBeDefined();
  });

  it("asks for changes with a note it requires, and keeps the layout in the queue with its planner", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ userId: PLANNER_ID, plannerName: "Fiona Grant", reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValueOnce(IN_REVIEW).mockResolvedValue(gates("changes_requested", ["withdrawn"]));
    mocks.requestChanges.mockResolvedValue("changes_requested");
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Ask for changes…");
    const confirm = screen.getByTestId("review-confirm-changes_requested");
    expect(confirm.textContent).toContain("Your note is emailed to the planner and kept in this review's timeline.");
    const send = within(confirm).getByRole("button", { name: "Send to the planner" });
    expect(send).toHaveProperty("disabled", true);
    fireEvent.change(within(confirm).getByLabelText("What needs to change"), { target: { value: "Widen the aisle by the stage." } });
    expect(send).toHaveProperty("disabled", false);
    fireEvent.click(send);

    await waitFor(() => { expect(mocks.requestChanges).toHaveBeenCalledWith(CONFIG_ID, "Widen the aisle by the stage.", SNAPSHOT_ID); });
    expect(await screen.findByText("Back with Fiona Grant for changes. It returns to To start when it is submitted again.")).toBeDefined();
    expect(row("Reception Room review pack").getAttribute("aria-label")).toContain("With planner");
    expect(screen.getByRole("button", { name: "With planner, 1" })).toBeDefined();
  });

  it("offers a rehearsal plan's quiet approval as a plain choice, and says what it does", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ userId: PLANNER_ID, reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(gates("under_review", ["approved"], true));
    mocks.approveLayout.mockResolvedValue({ reviewStatus: "approved", notificationPolicy: "suppressed_demo", snapshot: snapshotEnvelope() });
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    const choice = screen.getByRole("checkbox", { name: "Email the planner and hallkeepers" });
    expect(choice).toHaveProperty("checked", true);
    expect(document.getElementById(choice.getAttribute("aria-describedby") ?? "")?.textContent)
      .toBe("This is a rehearsal plan, so it can be approved without emailing anyone.");
    expect(document.body.textContent).not.toContain("DEMO ONLY");

    fireEvent.click(choice);
    expect(screen.getByTestId("approve-consequence").textContent).toBe("Approving records the decision. Nobody is emailed.");
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => { expect(mocks.approveLayout).toHaveBeenCalledWith(CONFIG_ID, undefined, false, SNAPSHOT_ID); });
    expect(await screen.findByText("Approved. Nobody was emailed.")).toBeDefined();
  });

  it("does not offer a silent approval for an ordinary plan", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("asks before withdrawing, and says the planner can send it again", async () => {
    mocks.withdrawReview.mockResolvedValue("withdrawn");
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Withdraw…");
    expect(screen.getByTestId("review-confirm-withdrawn").textContent)
      .toContain("Withdraw Reception Room review pack from review?The review ends here. The planner can change the layout and send it again. Nobody is emailed.");
    expect(mocks.withdrawReview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep it in review" }));
    expect(screen.queryByTestId("review-confirm-withdrawn")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Withdraw…" }));
    fireEvent.click(within(screen.getByTestId("review-confirm-withdrawn")).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => { expect(mocks.withdrawReview).toHaveBeenCalledWith(CONFIG_ID); });
    expect(await screen.findByText("Withdrawn from review. Nobody was emailed.")).toBeDefined();
    expect(screen.getByText("Nothing else is waiting on you.")).toBeDefined();
  });

  it("closes a confirmation, then the review, with Escape", async () => {
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Withdraw…");
    fireEvent.keyDown(screen.getByTestId("review-confirm-withdrawn"), { key: "Escape" });
    expect(screen.queryByTestId("review-confirm-withdrawn")).toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: "Start review" }), { key: "Escape" });
    // The panel returns to the queue's next move, and focus to the row.
    expect(await screen.findByRole("complementary", { name: "Queue overview" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).toBe(row("Reception Room review pack")); });
  });

  it("says where a review now stands when someone else decided first", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.approveLayout.mockRejectedValueOnce(new ApiError(409, "Cannot approve from state 'approved'", "INVALID_TRANSITION"));
    mocks.getAvailableTransitions.mockResolvedValueOnce(IN_REVIEW).mockResolvedValue(gates("approved", []));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));

    expect(await screen.findByText("Reception Room review pack changed while it was open here. It is now approved, so your decision was not recorded."))
      .toBeDefined();
    expect(screen.getByText("Changed while it was open here")).toBeDefined();
    expect(() => row("Reception Room review pack")).toThrow();
    expect(screen.queryByText(/Approval did not save/u)).toBeNull();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("keeps the review open, with its steps in place while they are read again, when it moved on but is still waiting", async () => {
    mocks.startReview.mockRejectedValueOnce(new ApiError(409, "Cannot start review from state 'under_review'", "INVALID_TRANSITION"));
    const reread = deferred<ReturnType<typeof gates>>();
    mocks.getAvailableTransitions
      .mockResolvedValueOnce(TO_START)
      .mockResolvedValueOnce(IN_REVIEW)
      .mockReturnValueOnce(reread.promise);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Start review");

    expect((await screen.findByTestId("review-moved-on")).textContent)
      .toBe("Reception Room review pack changed while it was open here. It is now under review, so your decision was not recorded.");
    await act(async () => { reread.resolve(IN_REVIEW); await reread.promise; });
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeDefined();
    expect(screen.getByTestId("review-moved-on")).toBeDefined();
    expect(screen.queryByTestId("review-action-error")).toBeNull();
  });

  it("keeps the steps mounted, and waiting, while the same review is read again", async () => {
    mocks.startReview.mockRejectedValueOnce(new ApiError(409, "Conflict", "SNAPSHOT_CONFLICT"));
    const reread = deferred<ReturnType<typeof gates>>();
    mocks.getAvailableTransitions
      .mockResolvedValueOnce(TO_START)
      .mockResolvedValueOnce(TO_START)
      .mockReturnValueOnce(reread.promise);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Start review");
    expect((await screen.findByTestId("review-moved-on")).textContent).toContain("It has been read again; look it over before deciding.");
    const start = screen.getByRole("button", { name: "Start review" });
    expect(start).toHaveProperty("disabled", true);
    await act(async () => { reread.resolve(TO_START); await reread.promise; });
    await waitFor(() => { expect(screen.getByRole("button", { name: "Start review" })).toHaveProperty("disabled", false); });
    expect(screen.getByRole("button", { name: "Start review" })).toBe(start);
  });

  it("names the version it shows with a decision, and reads the plan again when a newer one was sent", async () => {
    // Another reviewer sent it back, and its planner sent version 3, while version 2 was open here.
    const newer: SnapshotEnvelope = { ...snapshotEnvelope(), id: "00000000-0000-4000-8000-000000007006", version: 3 };
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.getLatestSnapshot.mockResolvedValueOnce(snapshotEnvelope()).mockResolvedValue(newer);
    mocks.rejectLayout.mockRejectedValueOnce(new ApiError(409, "A newer version was submitted", "SNAPSHOT_CONFLICT"))
      .mockResolvedValue("rejected");
    render(<ReviewsView />);
    await openReview();
    expect(await screen.findByText(/^Version 2/u)).toBeDefined();
    await pressOnceOpen("Reject…");
    const confirm = screen.getByTestId("review-confirm-rejected");
    fireEvent.change(within(confirm).getByLabelText("Why it cannot be approved"), { target: { value: "Not for this room." } });
    fireEvent.click(within(confirm).getByRole("button", { name: "Reject" }));

    expect((await screen.findByTestId("review-moved-on")).textContent).toContain("your decision was not recorded");
    expect(mocks.rejectLayout).toHaveBeenCalledWith(CONFIG_ID, "Not for this room.", SNAPSHOT_ID);
    // The plan on screen is the version the planner sent since; a decision now names it.
    expect(await screen.findByText(/^Version 3/u)).toBeDefined();
    await pressOnceOpen("Reject…");
    const again = screen.getByTestId("review-confirm-rejected");
    fireEvent.change(within(again).getByLabelText("Why it cannot be approved"), { target: { value: "Still not for this room." } });
    fireEvent.click(within(again).getByRole("button", { name: "Reject" }));
    await waitFor(() => { expect(mocks.rejectLayout).toHaveBeenLastCalledWith(CONFIG_ID, "Still not for this room.", newer.id); });
  });

  it("keeps the plan on screen while it is read again, and a decision made meanwhile names it", async () => {
    const newer: SnapshotEnvelope = { ...snapshotEnvelope(), id: "00000000-0000-4000-8000-000000007006", version: 3 };
    const reread = deferred<SnapshotEnvelope>();
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    // Each refusal reads the plan again; the read after the second one finds version 3.
    mocks.getLatestSnapshot.mockResolvedValueOnce(snapshotEnvelope()).mockReturnValueOnce(reread.promise).mockResolvedValue(newer);
    mocks.rejectLayout.mockRejectedValueOnce(new ApiError(409, "A newer version was submitted", "SNAPSHOT_CONFLICT"))
      .mockRejectedValueOnce(new ApiError(409, "A newer version was submitted", "SNAPSHOT_CONFLICT"));
    render(<ReviewsView />);
    await openReview();
    expect(await screen.findByText(/^Version 2/u)).toBeDefined();
    const reject = async (note: string): Promise<void> => {
      await pressOnceOpen("Reject…");
      const confirm = screen.getByTestId("review-confirm-rejected");
      fireEvent.change(within(confirm).getByLabelText("Why it cannot be approved"), { target: { value: note } });
      fireEvent.click(within(confirm).getByRole("button", { name: "Reject" }));
    };
    await reject("Not for this room.");
    await screen.findByTestId("review-moved-on");
    await waitFor(() => { expect(mocks.getLatestSnapshot).toHaveBeenCalledTimes(2); });

    // The plan is still being read again: version 2 stays, and a decision
    // names it, so the API refuses it rather than deciding on whatever is newest.
    expect(screen.getByText(/^Version 2/u)).toBeDefined();
    await reject("Still not for this room.");
    await waitFor(() => { expect(mocks.rejectLayout).toHaveBeenCalledTimes(2); });
    expect(mocks.rejectLayout).toHaveBeenLastCalledWith(CONFIG_ID, "Still not for this room.", SNAPSHOT_ID);
    await act(async () => { reread.resolve(snapshotEnvelope()); await reread.promise; });
    expect(await screen.findByText(/^Version 3/u)).toBeDefined();
  });

  it("says a decision met another change at the same moment, not that the review moved, when nothing moved", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.approveLayout.mockRejectedValueOnce(new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY"));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect((await screen.findByTestId("review-moved-on")).textContent)
      .toBe("Another change reached this review at the same moment, so your decision was not recorded. The review itself has not moved; you can make it again.");
    expect(screen.queryByText(/Approval did not save/u)).toBeNull();
  });

  it("reads the queue again quietly when the tab is looked at, and says where an open review went", async () => {
    mocks.listPendingReviews
      .mockResolvedValueOnce([pendingReview(), pendingReview({ id: SECOND_ID, name: "Late submission", stageSince: "2026-06-19T09:30:00.000Z" })])
      .mockResolvedValue([pendingReview({ id: SECOND_ID, name: "Late submission", stageSince: "2026-06-19T09:30:00.000Z" })]);
    mocks.getAvailableTransitions.mockImplementation((id: string) => Promise.resolve(id === CONFIG_ID && mocks.listPendingReviews.mock.calls.length > 1
      ? gates("approved", []) : TO_START));
    render(<ReviewsView />);
    await openReview();
    await screen.findByRole("button", { name: "Start review" });

    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(await screen.findByText("Reception Room review pack changed while it was open here. It is now approved.")).toBeDefined();
    expect(screen.getByText("Changed while it was open here")).toBeDefined();
    // A quiet read never shows it is reading.
    expect(screen.queryByText("Reading the queue again…")).toBeNull();
    expect(() => row("Reception Room review pack")).toThrow();
    fireEvent.click(screen.getByRole("button", { name: "Open the next review" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Late submission" })).toBeDefined();
  });

  it("keeps a failed decision visible and lets it be tried again", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.approveLayout.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect((await screen.findByTestId("review-action-error")).textContent)
      .toBe("Approval did not save. The layout has not been approved and nobody was emailed.");
    const again = screen.getByRole("button", { name: "Approve and email" });
    expect(again).toHaveProperty("disabled", false);
    fireEvent.click(again);
    await waitFor(() => { expect(mocks.approveLayout).toHaveBeenCalledTimes(2); });
    expect(await screen.findByTestId("review-recorded")).toBeDefined();
  });

  it.each(["resolve", "reject"] as const)("leaves review B alone when an approval for A %ss after B is opened", async (outcome) => {
    const approval = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.approveLayout.mockReturnValueOnce(approval.promise);
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ reviewStatus: "under_review" }),
      pendingReview({ id: SECOND_ID, name: "Second review", reviewStatus: "under_review" }),
    ]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    act(() => { useAuthStore.getState().setUser(REVIEWER); });
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    fireEvent.click(row("Second review"));
    await screen.findByRole("heading", { level: 2, name: "Second review" });
    const approve = await screen.findByRole("button", { name: "Approve…" });
    await act(async () => {
      if (outcome === "resolve") approval.resolve({ reviewStatus: "approved", notificationPolicy: "team_requested" });
      else approval.reject(new ApiError(429, "Too many requests", "RATE_LIMITED"));
      await approval.promise.catch(() => undefined);
    });
    expect(screen.getByRole("heading", { level: 2, name: "Second review" })).toBeDefined();
    expect(approve).toHaveProperty("disabled", false);
    expect(screen.queryByTestId("review-action-error")).toBeNull();
    if (outcome === "resolve") {
      // The approval landed: the queue says so, and nothing interrupts B.
      expect(() => row("Reception Room review pack")).toThrow();
      expect(mocks.addToast).not.toHaveBeenCalled();
    } else {
      expect(row("Reception Room review pack")).toBeDefined();
      expect(mocks.addToast).toHaveBeenCalledWith(
        "Reception Room review pack: Approval did not save. The layout has not been approved and nobody was emailed.", "error", { stay: true, person: REVIEWER.id });
    }
  });

  it.each(["resolve", "reject"] as const)("ignores an older read of a review that %ss after a newer one", async (outcome) => {
    const olderHistory = deferred<ReviewHistoryEntry[]>();
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ reviewStatus: "under_review" }),
      pendingReview({ id: SECOND_ID, name: "Second review", reviewStatus: "under_review" }),
    ]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.getReviewHistory
      .mockReturnValueOnce(olderHistory.promise)
      .mockResolvedValueOnce([historyEntry({ configurationId: SECOND_ID })])
      .mockResolvedValueOnce([historyEntry({ toStatus: "under_review", note: "Current staff review." })]);
    render(<StrictMode><ReviewsView /></StrictMode>);
    await openReview();
    fireEvent.click(row("Second review"));
    await screen.findByRole("heading", { level: 2, name: "Second review" });
    fireEvent.click(row("Reception Room review pack"));
    expect(await screen.findByText("Current staff review.")).toBeDefined();
    await act(async () => {
      if (outcome === "resolve") olderHistory.resolve([historyEntry({ note: "Obsolete submitted history." })]);
      else olderHistory.reject(new Error("Obsolete context failure"));
      await olderHistory.promise.catch(() => undefined);
    });
    expect(screen.getByRole("button", { name: "Approve…" })).toBeDefined();
    expect(screen.getByText("Current staff review.")).toBeDefined();
    expect(screen.queryByText("Obsolete submitted history.")).toBeNull();
    expect(screen.queryByTestId("review-context-error")).toBeNull();
  });
});

// A press can reach the server and its answer be lost on the way back.
describe("a press that no answer comes to", () => {
  const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const CANNOT_SAY = "No answer came to your own choice, so this page cannot say whether that was you or somebody else.";

  it("never says that nothing was changed: it reads the review again and says where it stands", async () => {
    mocks.startReview.mockRejectedValueOnce(LOST);
    mocks.getAvailableTransitions.mockResolvedValueOnce(TO_START).mockResolvedValue(IN_REVIEW);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Start review");
    expect((await screen.findByTestId("review-moved-on")).textContent).toBe(`Reception Room review pack is now under review. ${CANNOT_SAY}`);
    expect(screen.queryByText(/Nothing was changed/u)).toBeNull();
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeDefined();
  });

  it("says so when an approval took the review out of the queue, and offers the next", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" }), pendingReview({ id: SECOND_ID, name: "Second review" })]);
    mocks.getAvailableTransitions.mockResolvedValueOnce(IN_REVIEW).mockResolvedValue(gates("approved", []));
    // The answer was cut short: not a refusal, and not an answer either.
    mocks.approveLayout.mockRejectedValueOnce(new SyntaxError("Unexpected end of JSON input"));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText(`Reception Room review pack is now approved. ${CANNOT_SAY}`)).toBeDefined();
    expect(screen.queryByText(/nobody was emailed/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Open the next review" })).toBeDefined();
  });

  it("offers the same choice again while the review has not moved, and does not call the first one unrecorded when it lands late", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.approveLayout.mockRejectedValueOnce(new ApiError(504, "Gateway timeout", "UNKNOWN"))
      .mockRejectedValueOnce(new ApiError(409, "Cannot approve from state 'approved'", "INVALID_TRANSITION"));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect((await screen.findByTestId("review-action-error")).textContent)
      .toBe("No answer came. The review was read again and has not moved, so you can make the same choice again.");
    // The first one lands after that read.
    mocks.getAvailableTransitions.mockResolvedValue(gates("approved", []));
    await waitFor(() => { expect(screen.getByRole("button", { name: "Approve and email" })).toHaveProperty("disabled", false); });
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText(`Reception Room review pack is now approved. ${CANNOT_SAY}`)).toBeDefined();
    expect(screen.queryByText(/was not recorded/u)).toBeNull();
  });

  it("says that it may have been recorded while the review cannot be read either, and still so when the next press is refused", async () => {
    mocks.listPendingReviews.mockResolvedValueOnce([pendingReview()]).mockRejectedValue(LOST);
    mocks.getAvailableTransitions.mockResolvedValueOnce(TO_START).mockRejectedValue(LOST);
    mocks.startReview.mockRejectedValueOnce(LOST).mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Start review");
    const MAY_HAVE = "No answer came, so this may or may not have been recorded. Look at where the review stands before you choose again.";
    expect((await screen.findByTestId("review-action-error")).textContent).toBe(MAY_HAVE);
    // The queue is read again as well, and says so when it cannot be.
    expect(await screen.findByTestId("reviews-behind")).toBeDefined();
    await waitFor(() => { expect(screen.getByRole("button", { name: "Start review" })).toHaveProperty("disabled", false); });
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    await waitFor(() => { expect(mocks.startReview).toHaveBeenCalledTimes(2); });
    expect((await screen.findByTestId("review-action-error")).textContent).toBe(MAY_HAVE);
  });

  /** The connection goes with the press: its answer is lost, and nothing can be read after it. */
  function loseEverythingFromNowOn(): void {
    mocks.getAvailableTransitions.mockRejectedValue(LOST);
    mocks.getReviewHistory.mockRejectedValue(LOST);
    mocks.getLatestSnapshot.mockRejectedValue(LOST);
    mocks.listPendingReviews.mockRejectedValue(LOST);
  }

  /** The press has been said to be unanswered, and every read that followed it has failed. */
  async function everyReadHasFailed(): Promise<void> {
    expect((await screen.findByTestId("review-action-error")).textContent).toContain("this may or may not have been recorded");
    expect(await screen.findByTestId("reviews-behind")).toBeDefined();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  }

  it.each([
    { open: "Ask for changes…", label: "What needs to change", send: "Record the request", press: mocks.requestChanges },
    { open: "Reject…", label: "Why it cannot be approved", send: "Reject", press: mocks.rejectLayout },
  ])("keeps the note typed under $open when the press and every read after it are lost", async ({ open, label, send, press }) => {
    const NOTE = "The top table hides the fire door on the east wall.";
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen(open);
    fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value: NOTE } });
    loseEverythingFromNowOn();
    press.mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST);
    fireEvent.click(screen.getByRole("button", { name: send }));
    await everyReadHasFailed();
    expect(screen.getByRole("textbox", { name: label })).toHaveProperty("value", NOTE);
    fireEvent.click(screen.getByRole("button", { name: send }));
    await waitFor(() => { expect(press).toHaveBeenCalledTimes(2); });
    expect(press).toHaveBeenLastCalledWith(CONFIG_ID, NOTE, SNAPSHOT_ID);
  });

  it("does not turn an approval meant to email nobody into one that emails, when every read after it is lost", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ userId: PLANNER_ID, reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(gates("under_review", ["approved"], true));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("checkbox", { name: "Email the planner and hallkeepers" }));
    loseEverythingFromNowOn();
    mocks.approveLayout.mockRejectedValueOnce(LOST);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await everyReadHasFailed();
    expect(screen.getByRole("checkbox", { name: "Email the planner and hallkeepers" })).toHaveProperty("checked", false);
    expect(screen.queryByRole("button", { name: "Approve and email" })).toBeNull();
  });

  it("tells the person who has opened another review where the first one stands", async () => {
    const approval = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.approveLayout.mockReturnValue(approval.promise);
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" }), pendingReview({ id: SECOND_ID, name: "Second review", reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    act(() => { useAuthStore.getState().setUser(REVIEWER); });
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    fireEvent.click(row("Second review"));
    await screen.findByRole("heading", { level: 2, name: "Second review" });
    await screen.findByRole("button", { name: "Approve…" });
    mocks.getAvailableTransitions.mockResolvedValue(gates("approved", []));
    const reads = mocks.getAvailableTransitions.mock.calls.length;
    await act(async () => { approval.reject(LOST); await approval.promise.catch(() => undefined); });
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith(`Reception Room review pack is now approved. ${CANNOT_SAY}`, "info", { stay: true, person: REVIEWER.id });
    });
    expect(mocks.getAvailableTransitions.mock.calls.length).toBe(reads + 1);
    expect(() => row("Reception Room review pack")).toThrow();
    expect(screen.getByRole("heading", { level: 2, name: "Second review" })).toBeDefined();
  });

  it.each([
    { read: "is read", stands: gates("approved", []), says: "Reception Room review pack changed while it was open here. It is now approved, so your decision was not recorded." },
    { read: "cannot be read", stands: null, says: "This review changed while it was open here, so your decision was not recorded. Close it and open it again from the queue." },
  ])("says that a later choice was refused once the lost one is accounted for, when the review $read", async ({ stands, says }) => {
    mocks.startReview.mockRejectedValueOnce(LOST);
    mocks.getAvailableTransitions.mockResolvedValueOnce(TO_START).mockResolvedValue(IN_REVIEW);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Start review");
    expect((await screen.findByTestId("review-moved-on")).textContent).toBe(`Reception Room review pack is now under review. ${CANNOT_SAY}`);
    // A colleague approves it; then this person's own approval is refused, which is an answer.
    await pressOnceOpen("Approve…");
    if (stands === null) mocks.getAvailableTransitions.mockRejectedValue(LOST);
    else mocks.getAvailableTransitions.mockResolvedValue(stands);
    mocks.approveLayout.mockRejectedValueOnce(new ApiError(409, "Cannot approve from state 'approved'", "INVALID_TRANSITION"));
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText(says)).toBeDefined();
    expect(screen.queryByText(/No answer came/u)).toBeNull();
  });

  it("takes a lost choice as accounted for when it is the queue that shows the review moved", async () => {
    mocks.startReview.mockRejectedValueOnce(LOST);
    mocks.getAvailableTransitions.mockResolvedValueOnce(TO_START).mockRejectedValueOnce(LOST).mockResolvedValue(IN_REVIEW);
    mocks.listPendingReviews.mockResolvedValueOnce([pendingReview()]).mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Start review");
    // The review could not be read, but the queue read after it shows where it stands.
    await pressOnceOpen("Approve…");
    mocks.approveLayout.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText("Approval did not save. The layout has not been approved and nobody was emailed.")).toBeDefined();
    expect(screen.queryByText(/No answer came/u)).toBeNull();
  });

  const NOT_MOVED = "No answer came. The review was read again and has not moved, so you can make the same choice again.";
  const NOTE = "The top table hides the fire door on the east wall.";

  /** Asks for changes and gets no answer; the read after it finds the review where it stood. */
  async function loseARequestForChanges(): Promise<void> {
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.requestChanges.mockRejectedValueOnce(new ApiError(504, "Gateway timeout", "UNKNOWN"));
    await openReview();
    await pressOnceOpen("Ask for changes…");
    fireEvent.change(screen.getByRole("textbox", { name: "What needs to change" }), { target: { value: NOTE } });
    fireEvent.click(screen.getByRole("button", { name: "Record the request" }));
    expect((await screen.findByTestId("review-action-error")).textContent).toBe(NOT_MOVED);
  }

  /** The next quiet read of the queue finds the review with its planner. */
  function theReviewIsWithItsPlanner(): void {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "changes_requested" })]);
    mocks.getAvailableTransitions.mockResolvedValue(gates("changes_requested", ["withdrawn"]));
  }

  it("stops saying that the review has not moved once a later read of the queue shows that it has", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    render(<ReviewsView />);
    await loseARequestForChanges();
    // Nothing has moved yet: the words and the note stay through a quiet read.
    const reads = mocks.listPendingReviews.mock.calls.length;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(mocks.listPendingReviews.mock.calls.length).toBe(reads + 1); });
    expect(screen.getByRole("textbox", { name: "What needs to change" })).toHaveProperty("value", NOTE);
    screen.getByRole("textbox", { name: "What needs to change" }).focus();
    // The first one lands late.
    theReviewIsWithItsPlanner();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect((await screen.findByTestId("review-moved-on")).textContent).toBe(`Reception Room review pack is now back with the planner for changes. ${CANNOT_SAY}`);
    expect(screen.queryByText(/has not moved/u)).toBeNull();
    // The same choice is not offered a second time, and the keyboard is not left on nothing.
    await screen.findByRole("button", { name: "Withdraw…" });
    expect(screen.queryByRole("textbox", { name: "What needs to change" })).toBeNull();
    await waitFor(() => { expect(document.activeElement).not.toBe(document.body); });
  });

  it("says so as well when the review was closed in between, and nothing of it when the review comes back another day", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    render(<ReviewsView />);
    await loseARequestForChanges();
    fireEvent.click(screen.getByRole("button", { name: /^(?:Close review|Back to reviews)$/u }));
    theReviewIsWithItsPlanner();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(row("Reception Room review pack").textContent).toContain("With planner"); });
    fireEvent.click(row("Reception Room review pack"));
    expect((await screen.findByTestId("review-moved-on")).textContent).toContain(CANNOT_SAY);
    expect(screen.queryByText(/has not moved/u)).toBeNull();
    // It was said once. Submitted again, the review starts afresh.
    fireEvent.click(screen.getByRole("button", { name: /^(?:Close review|Back to reviews)$/u }));
    mocks.listPendingReviews.mockResolvedValue([pendingReview()]);
    mocks.getAvailableTransitions.mockResolvedValue(TO_START);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(row("Reception Room review pack").textContent).toContain("To start"); });
    mocks.startReview.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    fireEvent.click(row("Reception Room review pack"));
    await pressOnceOpen("Start review");
    expect((await screen.findByTestId("review-action-error")).textContent).not.toContain("No answer came");
    expect(screen.queryByText(/No answer came/u)).toBeNull();
  });

  it("forgets a lost choice when the review leaves the queue, and says nothing of it when it is submitted again", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    render(<ReviewsView />);
    await loseARequestForChanges();
    fireEvent.click(screen.getByRole("button", { name: /^(?:Close review|Back to reviews)$/u }));
    mocks.listPendingReviews.mockResolvedValue([]);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await screen.findByRole("heading", { name: "No layouts waiting" });
    mocks.listPendingReviews.mockResolvedValue([pendingReview()]);
    mocks.getAvailableTransitions.mockResolvedValue(TO_START);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await findRow("Reception Room review pack");
    fireEvent.click(row("Reception Room review pack"));
    await screen.findByRole("button", { name: "Start review" });
    expect(screen.queryByText(/No answer came/u)).toBeNull();
  });

  it("does not call the person's own first choice somebody else's when a second one meets it", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    render(<ReviewsView />);
    await loseARequestForChanges();
    mocks.requestChanges.mockRejectedValueOnce(new ApiError(409, "Another change is being recorded", "RETRY"));
    await waitFor(() => { expect(screen.getByRole("button", { name: "Record the request" })).toHaveProperty("disabled", false); });
    fireEvent.click(screen.getByRole("button", { name: "Record the request" }));
    expect((await screen.findByTestId("review-moved-on")).textContent)
      .toBe("Another change was being recorded at the same moment. It may be your own earlier choice, which no answer came to. Look at where the review stands before you choose again.");
    expect(screen.queryByText(/so your decision was not recorded/u)).toBeNull();
  });

  it.each([
    { stands: "with its planner", queue: [pendingReview({ reviewStatus: "changes_requested" })], now: gates("changes_requested", ["withdrawn"]), says: "back with the planner for changes" },
    { stands: "out of the queue", queue: [], now: gates("rejected", []), says: "rejected" },
  ])("lets the second press say what became of the first when the queue shows the review $stands while it is out", async ({ queue, now, says }) => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    render(<ReviewsView />);
    await loseARequestForChanges();
    const second = deferred<string>();
    mocks.requestChanges.mockReturnValueOnce(second.promise);
    await waitFor(() => { expect(screen.getByRole("button", { name: "Record the request" })).toHaveProperty("disabled", false); });
    fireEvent.click(screen.getByRole("button", { name: "Record the request" }));
    mocks.listPendingReviews.mockResolvedValue(queue);
    mocks.getAvailableTransitions.mockResolvedValue(now);
    const reads = mocks.listPendingReviews.mock.calls.length;
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await new Promise((done) => { setTimeout(done, 0); }); });
    expect(mocks.listPendingReviews.mock.calls.length).toBe(reads + 1);
    await act(async () => {
      second.reject(new ApiError(409, "Cannot request changes from state 'changes_requested'", "INVALID_TRANSITION"));
      await second.promise.catch(() => undefined);
    });
    expect(await screen.findByText(`Reception Room review pack is now ${says}. ${CANNOT_SAY}`)).toBeDefined();
    expect(screen.queryByText(/was not recorded/u)).toBeNull();
  });

  it("reads nothing with the sign-in of whoever comes next", async () => {
    const approval = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.approveLayout.mockReturnValue(approval.promise);
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    act(() => { useAuthStore.getState().setUser(REVIEWER); });
    const desk = render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    desk.unmount();
    act(() => { useAuthStore.getState().logout(); });
    act(() => { useAuthStore.getState().setUser(NEXT_PERSON); });
    const reads = mocks.getAvailableTransitions.mock.calls.length;
    await act(async () => { approval.reject(LOST); await approval.promise.catch(() => undefined); });
    expect(mocks.getAvailableTransitions.mock.calls.length).toBe(reads);
  });
});

// The queue is read each minute, so a read can be out while a decision is made, and answer after it.
describe("a queue asked for before what the desk has learnt since", () => {
  const second = pendingReview({ id: SECOND_ID, name: "Late submission", stageSince: "2026-06-19T09:30:00.000Z" });
  const third = pendingReview({ id: THIRD_ID, name: "Burns supper", stageSince: "2026-06-19T09:45:00.000Z" });
  /** The queue as it stood before the first layout was approved. */
  const before = [pendingReview({ userId: PLANNER_ID, reviewStatus: "under_review" }), second];
  const APPROVED = "Approved. The planner and your hallkeepers are being emailed.";

  /** The next read of the queue, which answers when the case lets it. */
  function holdTheNextRead(): ReturnType<typeof deferred<PendingReviewEntry[]>> {
    const held = deferred<PendingReviewEntry[]>();
    mocks.listPendingReviews.mockReturnValueOnce(held.promise);
    return held;
  }

  function lookAtTheTab(): void {
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  }

  async function answer(read: ReturnType<typeof holdTheNextRead>, entries: PendingReviewEntry[]): Promise<void> {
    await act(async () => { read.resolve(entries); await read.promise; });
  }

  /** The first of two layouts is open with its approval asked for, and nothing has been sent. */
  async function askToApproveTheFirst(): Promise<void> {
    mocks.listPendingReviews.mockResolvedValueOnce(before);
    mocks.getAvailableTransitions.mockImplementation((id: string) => Promise.resolve(id === CONFIG_ID ? IN_REVIEW : TO_START));
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
  }

  async function approve(): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    await screen.findByTestId("review-recorded");
  }

  it("keeps a decision when a queue asked for before it answers after it", async () => {
    await askToApproveTheFirst();
    const older = holdTheNextRead();
    lookAtTheTab();
    await approve();
    const newer = holdTheNextRead();
    await answer(older, before);
    expect(() => row("Reception Room review pack")).toThrow();
    expect(screen.getByText(APPROVED)).toBeDefined();
    // What that answer could not say is asked for again, unseen, and laid down.
    await waitFor(() => { expect(mocks.listPendingReviews).toHaveBeenCalledTimes(3); });
    expect(screen.queryByText("Reading the queue again…")).toBeNull();
    await answer(newer, [second, third]);
    expect(await findRow("Burns supper")).toBeDefined();
    expect(() => row("Reception Room review pack")).toThrow();
    expect(screen.getByText(APPROVED)).toBeDefined();
    expect(mocks.listPendingReviews).toHaveBeenCalledTimes(3);
  });

  it("keeps a layout that a colleague decided out of the queue when an older queue answers after the refusal", async () => {
    await askToApproveTheFirst();
    mocks.approveLayout.mockRejectedValueOnce(new ApiError(409, "Cannot approve from state 'approved'", "INVALID_TRANSITION"));
    mocks.getAvailableTransitions.mockImplementation((id: string) => Promise.resolve(id === CONFIG_ID ? gates("approved", []) : TO_START));
    const older = holdTheNextRead();
    lookAtTheTab();
    await approve();
    expect(screen.getByText("Changed while it was open here")).toBeDefined();
    const newer = holdTheNextRead();
    await answer(older, before);
    expect(() => row("Reception Room review pack")).toThrow();
    await waitFor(() => { expect(mocks.listPendingReviews).toHaveBeenCalledTimes(3); });
    await answer(newer, [second]);
    expect(row("Late submission")).toBeDefined();
    expect(() => row("Reception Room review pack")).toThrow();
  });

  it("keeps a review it has just started in review when an older queue says it is still to start", async () => {
    const steps = deferred<ReturnType<typeof gates>>();
    mocks.listPendingReviews.mockResolvedValueOnce([pendingReview()]);
    mocks.getAvailableTransitions.mockResolvedValueOnce(TO_START).mockReturnValue(steps.promise);
    mocks.startReview.mockResolvedValue("under_review");
    render(<ReviewsView />);
    await openReview();
    await screen.findByRole("button", { name: "Start review" });
    const older = holdTheNextRead();
    lookAtTheTab();
    await pressOnceOpen("Start review");
    const label = (): string | null => row("Reception Room review pack").getAttribute("aria-label");
    await waitFor(() => { expect(label()).toContain("In review"); });
    // The next steps are still being read: nothing but the desk's own memory keeps the row right.
    const newer = holdTheNextRead();
    await answer(older, [pendingReview()]);
    expect(label()).toContain("In review");
    expect(label()).not.toContain("To start");
    await waitFor(() => { expect(mocks.listPendingReviews).toHaveBeenCalledTimes(3); });
    // Who moved it, and when, come with the read that was asked for after it.
    await answer(newer, [pendingReview({ reviewStatus: "under_review", stageByName: "Catherine Tait", stageSince: "2026-06-19T09:58:00.000Z" })]);
    expect(label()).toContain("review started 2 minutes ago");
    await act(async () => { steps.resolve(IN_REVIEW); await steps.promise; });
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeDefined();
  });

  it("lays down a queue that was asked for after the decision, and asks no more", async () => {
    await askToApproveTheFirst();
    await approve();
    expect(mocks.listPendingReviews).toHaveBeenCalledTimes(1);
    mocks.listPendingReviews.mockResolvedValueOnce([second, third]);
    lookAtTheTab();
    expect(await findRow("Burns supper")).toBeDefined();
    await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
    expect(mocks.listPendingReviews).toHaveBeenCalledTimes(2);
  });

  it("says the queue is as last read when the second read fails", async () => {
    await askToApproveTheFirst();
    const older = holdTheNextRead();
    lookAtTheTab();
    await approve();
    mocks.listPendingReviews.mockRejectedValueOnce(new Error("offline"));
    await answer(older, before);
    expect(() => row("Reception Room review pack")).toThrow();
    expect(await screen.findByTestId("reviews-behind")).toBeDefined();
    expect(() => row("Reception Room review pack")).toThrow();
    expect(row("Late submission")).toBeDefined();
    expect(mocks.listPendingReviews).toHaveBeenCalledTimes(3);
  });

  it("goes on saying that it reads the queue the person asked for until the second answer is there", async () => {
    const READING = "Reading the queue again…";
    await askToApproveTheFirst();
    mocks.listPendingReviews.mockRejectedValueOnce(new Error("offline"));
    lookAtTheTab();
    const older = holdTheNextRead();
    fireEvent.click(await screen.findByRole("button", { name: "Read it again" }));
    await approve();
    const newer = holdTheNextRead();
    await answer(older, before);
    expect(screen.getByText(READING)).toBeDefined();
    await waitFor(() => { expect(mocks.listPendingReviews).toHaveBeenCalledTimes(4); });
    expect(screen.getByText(READING)).toBeDefined();
    await answer(newer, [second]);
    expect(screen.queryByText(READING)).toBeNull();
    expect(screen.queryByTestId("reviews-behind")).toBeNull();
    expect(row("Late submission")).toBeDefined();
  });
});

// Only a platform admin has more than one venue's layouts in the queue, so only a platform admin reads whose each one is.
describe("which venue a layout is for", () => {
  const SEES_EVERY_VENUE = { ...REVIEWER, platformRole: "admin" as const };
  const SOUTH_VENUE_ID = "00000000-0000-4000-8000-000000007012";
  const atNorth = { venueName: "North Hall" };
  const atSouth = { venueId: SOUTH_VENUE_ID, venueName: "South Hall" };

  function signIn(person: typeof REVIEWER | typeof SEES_EVERY_VENUE): void {
    act(() => { useAuthStore.getState().setUser(person); });
  }

  /** The row of one review, for layouts of the same name. */
  function rowOf(id: string): HTMLElement {
    const found = document.querySelector<HTMLButtonElement>(`button[data-review-id="${id}"]`);
    if (found === null) throw new Error(`No queue row for ${id}`);
    return found;
  }

  const consequence = (): string | null => screen.getByTestId("approve-consequence").textContent;

  it("tells two layouts that read alike apart for somebody who sees every venue", async () => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview(atNorth), pendingReview({ id: SECOND_ID, ...atSouth })]);
    signIn(SEES_EVERY_VENUE);
    render(<ReviewsView />);
    await findRow("Reception Room review pack");
    expect(rowOf(CONFIG_ID).getAttribute("aria-label"))
      .toBe("Reception Room review pack, To start, event Sat 3 Oct 2026, North Hall, Reception Room, 120 guests, submitted 3 hours ago");
    expect(rowOf(SECOND_ID).getAttribute("aria-label"))
      .toBe("Reception Room review pack, To start, event Sat 3 Oct 2026, South Hall, Reception Room, 120 guests, submitted 3 hours ago");
    expect(rowOf(SECOND_ID).querySelector(".enq-row__meta")?.textContent).toBe("South Hall · Reception Room · 120 guests");
    // The one that has waited longest is offered beside the queue, and names its venue too.
    expect(screen.getByText("Sat 3 Oct 2026 · North Hall · Reception Room · 120 guests")).toBeDefined();

    fireEvent.click(rowOf(SECOND_ID));
    const heading = await screen.findByRole("heading", { level: 2, name: "Reception Room review pack" });
    expect(heading.previousElementSibling?.textContent).toBe("Layout review at South Hall · submitted 3 hours ago");
  });

  it("names whose hallkeepers an approval emails", async () => {
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ ...atNorth, userId: PLANNER_ID, reviewStatus: "under_review" }),
      pendingReview({ ...atSouth, id: SECOND_ID, name: "Late submission", reviewStatus: "under_review", stageSince: "2026-06-19T09:30:00.000Z" }),
    ]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    signIn(SEES_EVERY_VENUE);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    expect(consequence()).toBe("Approving emails the planner and the hallkeepers at North Hall.");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText("Approved. The planner and the hallkeepers at North Hall are being emailed.")).toBeDefined();
    expect(screen.getByText("Next: Late submission, South Hall")).toBeDefined();

    // The next one is another venue's, and has no planner account.
    fireEvent.click(screen.getByRole("button", { name: "Open the next review" }));
    expect(await screen.findByText("Approving emails the hallkeepers at South Hall. You will see who hears before anything is sent.")).toBeDefined();
    await pressOnceOpen("Approve…");
    expect(consequence()).toBe("Approving emails the hallkeepers at South Hall. This layout has no planner account to email.");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText("Approved. The hallkeepers at South Hall are being emailed.")).toBeDefined();
  });

  it.each([
    { to: "somebody who sees every venue", person: SEES_EVERY_VENUE, venue: atSouth, choice: "Email the hallkeepers at South Hall" },
    { to: "the same where the venue is not named", person: SEES_EVERY_VENUE, venue: {}, choice: "Email the venue's hallkeepers" },
    { to: "a venue's own reviewer", person: REVIEWER, venue: atSouth, choice: "Email your venue's hallkeepers" },
    { to: "somebody who sees every venue, for a layout with a planner", person: SEES_EVERY_VENUE, venue: { ...atSouth, userId: PLANNER_ID }, choice: "Email the planner and hallkeepers" },
  ])("names whose hallkeepers a rehearsal plan's choice emails, to $to", async ({ person, venue, choice }) => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ ...venue, reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(gates("under_review", ["approved"], true));
    signIn(person);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("checkbox", { name: choice }));
    expect(consequence()).toBe("Approving records the decision. Nobody is emailed.");
  });

  it.each([
    { sent: "nothing", venue: {} },
    { sent: "null", venue: { venueName: null } },
    { sent: "only spaces", venue: { venueName: "  " } },
  ])("says the venue's hallkeepers, and leaves the row as it was, when the API does not name the venue: it sends $sent", async ({ venue }) => {
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ ...venue, reviewStatus: "under_review" }),
      pendingReview({ ...venue, id: SECOND_ID, name: "Late submission", userId: PLANNER_ID, reviewStatus: "under_review", stageSince: "2026-06-19T09:30:00.000Z" }),
    ]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    signIn(SEES_EVERY_VENUE);
    render(<ReviewsView />);
    expect((await findRow("Reception Room review pack")).getAttribute("aria-label"))
      .toBe("Reception Room review pack, In review, event Sat 3 Oct 2026, Reception Room, 120 guests, review started 3 hours ago");
    await openReview();
    expect(screen.getByRole("heading", { level: 2, name: "Reception Room review pack" }).previousElementSibling?.textContent)
      .toBe("Layout review · submitted 3 hours ago");
    expect(await screen.findByText("Approving emails the venue's hallkeepers. You will see who hears before anything is sent.")).toBeDefined();
    await pressOnceOpen("Approve…");
    expect(consequence()).toBe("Approving emails the venue's hallkeepers. This layout has no planner account to email.");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText("Approved. The venue's hallkeepers are being emailed.")).toBeDefined();
    expect(screen.getByText("Next: Late submission")).toBeDefined();

    // The same for a layout with a planner account.
    fireEvent.click(screen.getByRole("button", { name: "Open the next review" }));
    await screen.findByRole("heading", { level: 2, name: "Late submission" });
    await pressOnceOpen("Approve…");
    expect(consequence()).toBe("Approving emails the planner and the venue's hallkeepers.");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText("Approved. The planner and the venue's hallkeepers are being emailed.")).toBeDefined();
  });

  it("says after an approval whom the press was told it would email, when the queue read meanwhile names the venue otherwise", async () => {
    const approval = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.approveLayout.mockReturnValueOnce(approval.promise);
    mocks.listPendingReviews
      .mockResolvedValueOnce([pendingReview({ ...atNorth, reviewStatus: "under_review" })])
      .mockResolvedValue([pendingReview({ venueName: "North Hall and Garden", reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    signIn(SEES_EVERY_VENUE);
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(consequence()).toContain("North Hall and Garden"); });
    await act(async () => { approval.resolve({ reviewStatus: "approved", notificationPolicy: "team_requested" }); await approval.promise; });
    expect(await screen.findByText("Approved. The hallkeepers at North Hall are being emailed.")).toBeDefined();
  });

  it("says nothing new to a venue's own reviewers", async () => {
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ ...atNorth, reviewStatus: "under_review" }),
      pendingReview({ ...atNorth, id: SECOND_ID, name: "Late submission" }),
    ]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    signIn(REVIEWER);
    render(<ReviewsView />);
    // Nowhere in the document: neither in what is shown nor in what is only read aloud.
    const nowhere = (): void => { expect(document.documentElement.outerHTML).not.toContain("North Hall"); };
    expect((await findRow("Reception Room review pack")).getAttribute("aria-label"))
      .toBe("Reception Room review pack, In review, event Sat 3 Oct 2026, Reception Room, 120 guests, review started 3 hours ago");
    nowhere();
    await openReview();
    expect(await screen.findByText("Approving emails your hallkeepers. You will see who hears before anything is sent.")).toBeDefined();
    nowhere();
    await pressOnceOpen("Approve…");
    expect(consequence()).toBe("Approving emails your venue's hallkeepers. This layout has no planner account to email.");
    nowhere();
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    expect(await screen.findByText("Approved. Your hallkeepers are being emailed.")).toBeDefined();
    expect(screen.getByText("Next: Late submission")).toBeDefined();
    nowhere();
  });
});

describe("a decision waits for the version it is made on", () => {
  beforeEach(() => {
    mocks.listPendingReviews.mockResolvedValue([pendingReview({ reviewStatus: "under_review" })]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    mocks.rejectLayout.mockResolvedValue("rejected");
  });

  function decision(name: string): HTMLButtonElement {
    return screen.getByRole<HTMLButtonElement>("button", { name });
  }

  it("holds Approve, Ask for changes and Reject while the submitted version is read, then names it", async () => {
    const read = deferred<SnapshotEnvelope>();
    mocks.getLatestSnapshot.mockReturnValue(read.promise);
    render(<ReviewsView />);
    await openReview();
    await screen.findByRole("button", { name: "Approve…" });
    for (const name of ["Approve…", "Ask for changes…", "Reject…"]) expect(decision(name).disabled, name).toBe(true);
    // Withdrawing names no version, and stays open.
    expect(decision("Withdraw…").disabled).toBe(false);
    expect(screen.getAllByText("Reading the submitted plan…")).toHaveLength(2);
    fireEvent.click(decision("Approve…"));
    expect(screen.queryByTestId("review-confirm-approved")).toBeNull();

    await act(async () => { read.resolve(snapshotEnvelope()); await read.promise; });
    await waitFor(() => { expect(decision("Approve…").disabled).toBe(false); });
    fireEvent.click(decision("Approve…"));
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    await waitFor(() => { expect(mocks.approveLayout).toHaveBeenCalledWith(CONFIG_ID, undefined, undefined, SNAPSHOT_ID); });
  });

  it("holds them when the version could not be read, offers the retry beside them, and decides once it is read", async () => {
    mocks.getLatestSnapshot.mockRejectedValueOnce(new Error("snapshot store offline")).mockResolvedValue(snapshotEnvelope());
    render(<ReviewsView />);
    await openReview();
    const hold = await screen.findByTestId("review-plan-hold");
    expect(hold.textContent).toContain("The submitted plan could not be read.");
    for (const name of ["Approve…", "Ask for changes…", "Reject…"]) expect(decision(name).disabled, name).toBe(true);
    expect(mocks.rejectLayout).not.toHaveBeenCalled();

    fireEvent.click(within(hold).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^Version 2/u)).toBeDefined();
    await waitFor(() => { expect(decision("Reject…").disabled).toBe(false); });
    fireEvent.click(decision("Reject…"));
    const confirm = screen.getByTestId("review-confirm-rejected");
    fireEvent.change(within(confirm).getByLabelText("Why it cannot be approved"), { target: { value: "Not for this room." } });
    fireEvent.click(within(confirm).getByRole("button", { name: "Reject" }));
    await waitFor(() => { expect(mocks.rejectLayout).toHaveBeenCalledWith(CONFIG_ID, "Not for this room.", SNAPSHOT_ID); });
  });

  it("holds them again when a newer version arrives while a decision is made and cannot be read, and names it once read", async () => {
    const newer: SnapshotEnvelope = { ...snapshotEnvelope(), id: "00000000-0000-4000-8000-000000007006", version: 3 };
    mocks.getLatestSnapshot.mockResolvedValueOnce(snapshotEnvelope())
      .mockRejectedValueOnce(new Error("snapshot store offline"))
      .mockResolvedValue(newer);
    mocks.rejectLayout.mockRejectedValueOnce(new ApiError(409, "A newer version was submitted", "SNAPSHOT_CONFLICT")).mockResolvedValue("rejected");
    render(<ReviewsView />);
    await openReview();
    expect(await screen.findByText(/^Version 2/u)).toBeDefined();
    await pressOnceOpen("Reject…");
    const confirm = screen.getByTestId("review-confirm-rejected");
    fireEvent.change(within(confirm).getByLabelText("Why it cannot be approved"), { target: { value: "Not for this room." } });
    fireEvent.click(within(confirm).getByRole("button", { name: "Reject" }));
    await screen.findByTestId("review-moved-on");

    // The plan read again failed: no decision goes without the version shown.
    const hold = await screen.findByTestId("review-plan-hold");
    expect(decision("Reject…").disabled).toBe(true);
    fireEvent.click(within(hold).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^Version 3/u)).toBeDefined();
    await waitFor(() => { expect(decision("Reject…").disabled).toBe(false); });
    fireEvent.click(decision("Reject…"));
    const again = screen.getByTestId("review-confirm-rejected");
    fireEvent.change(within(again).getByLabelText("Why it cannot be approved"), { target: { value: "Still not for this room." } });
    fireEvent.click(within(again).getByRole("button", { name: "Reject" }));
    await waitFor(() => { expect(mocks.rejectLayout).toHaveBeenLastCalledWith(CONFIG_ID, "Still not for this room.", newer.id); });
    expect(mocks.rejectLayout).toHaveBeenCalledTimes(2);
  });

  it("keeps the decisions open on a version read whose plan cannot be shown here, and names it", async () => {
    // The stored plan no longer fits the sheet this desk draws: reading it again would fail the same way.
    const unshown: SnapshotEnvelope = { ...snapshotEnvelope(), payload: { drawnBy: "an older sheet" } };
    mocks.getLatestSnapshot.mockResolvedValue(unshown);
    render(<ReviewsView />);
    await openReview();
    expect((await screen.findByTestId("review-plan-unshown")).textContent)
      .toBe("Version 2 cannot be shown here: open the layout to look it over as it stands now.");
    expect(screen.getByRole("link", { name: "Open the layout (opens in a new tab)" })).toBeDefined();
    expect(screen.queryByTestId("review-plan-hold")).toBeNull();
    await waitFor(() => { expect(decision("Approve…").disabled).toBe(false); });
    fireEvent.click(decision("Approve…"));
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    await waitFor(() => { expect(mocks.approveLayout).toHaveBeenCalledWith(CONFIG_ID, undefined, undefined, unshown.id); });
  });

  it("decides a layout with no submitted version on record as before, naming none", async () => {
    mocks.getLatestSnapshot.mockRejectedValue(new ApiError(404, "No snapshot", "NOT_FOUND"));
    render(<ReviewsView />);
    await openReview();
    expect(await screen.findByText("No submitted plan is on record for this layout.")).toBeDefined();
    await waitFor(() => { expect(decision("Reject…").disabled).toBe(false); });
    expect(screen.queryByTestId("review-plan-hold")).toBeNull();
    fireEvent.click(decision("Reject…"));
    const confirm = screen.getByTestId("review-confirm-rejected");
    fireEvent.change(within(confirm).getByLabelText("Why it cannot be approved"), { target: { value: "Not for this room." } });
    fireEvent.click(within(confirm).getByRole("button", { name: "Reject" }));
    await waitFor(() => { expect(mocks.rejectLayout).toHaveBeenCalledWith(CONFIG_ID, "Not for this room.", undefined); });
  });
});

// A decision still out answers late, after the person has opened another review: it is said in a notice naming the
// layout. The notice store here is the real one, behind the desk's own call, so what a later person would be shown can
// be looked at.
describe("a decision that did not go through, once the person is somewhere else", () => {
  const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const NAME = "Reception Room review pack";

  /** Approves the first review and holds the answer out; `fail` gives it. */
  async function approveFirst(): Promise<{ readonly desk: ReturnType<typeof render>; readonly fail: (error: Error) => Promise<void> }> {
    const approval = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.approveLayout.mockReturnValueOnce(approval.promise);
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ reviewStatus: "under_review" }),
      pendingReview({ id: SECOND_ID, name: "Second review", reviewStatus: "under_review" }),
    ]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    act(() => { useAuthStore.getState().setUser(REVIEWER); });
    const desk = render(<StrictMode><ReviewsView /></StrictMode>);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    return { desk, fail: async (error) => { await act(async () => { approval.reject(error); await approval.promise.catch(() => undefined); }); } };
  }

  async function openSecond(): Promise<void> {
    fireEvent.click(row("Second review"));
    await screen.findByRole("heading", { level: 2, name: "Second review" });
    await screen.findByRole("button", { name: "Approve…" });
  }

  it.each([
    { what: "no answer came", error: LOST,
      says: "No answer came. The review was read again and has not moved, so you can make the same choice again." },
    { what: "it was refused", error: new ApiError(429, "Too many requests", "RATE_LIMITED"),
      says: "Approval did not save. The layout has not been approved and nobody was emailed." },
    { what: "a newer version was sent", error: new ApiError(409, "A newer version was submitted", "SNAPSHOT_CONFLICT"),
      says: "This review changed before your decision reached it, so your decision was not recorded. Open it again and look it over before deciding." },
  ])("tells the person who has left the desk with the review open, when $what", async ({ error, says }) => {
    const { desk, fail } = await approveFirst();
    desk.unmount();
    expect(mocks.addToast).not.toHaveBeenCalled();
    await fail(error);
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith(`${NAME}: ${says}`, "error", { stay: true, person: REVIEWER.id }); });
    expect(mocks.addToast).toHaveBeenCalledTimes(1);
  });

  it.each([
    { code: "SNAPSHOT_CONFLICT", says: "This review changed before your decision reached it, so your decision was not recorded. Open it again and look it over before deciding." },
    { code: "RETRY", says: "Another change reached this review at the same moment, so your decision was not recorded. The review itself has not moved; you can make it again." },
  ])("tells the person who has opened another review that the first one was not decided ($code)", async ({ code, says }) => {
    const { fail } = await approveFirst();
    await openSecond();
    await fail(new ApiError(409, "Not recorded", code));
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith(`${NAME}: ${says}`, "error", { stay: true, person: REVIEWER.id }); });
    expect(screen.queryByTestId("review-moved-on")).toBeNull();
    expect(row(NAME)).toBeDefined();
  });

  it("does not let a colleague's rejection look like the approval that was asked for", async () => {
    const { fail } = await approveFirst();
    await openSecond();
    mocks.getAvailableTransitions.mockResolvedValue(gates("rejected", []));
    await fail(new ApiError(409, "Cannot approve from state 'rejected'", "INVALID_TRANSITION"));
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith(
        `${NAME} changed while it was open here. It is now rejected, so your decision was not recorded.`, "error", { stay: true, person: REVIEWER.id });
    });
    // The row leaves the queue, as it does after an approval: the notice is what tells the two apart.
    expect(() => row(NAME)).toThrow();
    expect(screen.getByRole("heading", { level: 2, name: "Second review" })).toBeDefined();
  });

  it("says it was not recorded when the review cannot be read again either", async () => {
    const { fail } = await approveFirst();
    await openSecond();
    mocks.getAvailableTransitions.mockRejectedValue(LOST);
    await fail(new ApiError(409, "Cannot approve from state 'rejected'", "INVALID_TRANSITION"));
    await waitFor(() => {
      expect(mocks.addToast).toHaveBeenCalledWith(
        `${NAME}: This review changed before your decision reached it, so your decision was not recorded. Open it from the queue to see where it stands.`,
        "error", { stay: true, person: REVIEWER.id });
    });
    expect(screen.queryByTestId("review-action-error")).toBeNull();
  });

  it("reads nothing, and tells nobody, once the next person has signed in", async () => {
    const { desk, fail } = await approveFirst();
    desk.unmount();
    act(() => { useAuthStore.getState().logout(); });
    act(() => { useAuthStore.getState().setUser(NEXT_PERSON); });
    const reads = mocks.getAvailableTransitions.mock.calls.length;
    await fail(new ApiError(409, "A newer version was submitted", "SNAPSHOT_CONFLICT"));
    expect(mocks.getAvailableTransitions.mock.calls.length).toBe(reads);
    expect(mocks.addToast).not.toHaveBeenCalled();
  });
});

describe("a failed decision that answers after the person has gone", () => {
  const FAILED = "Reception Room review pack: Approval did not save. The layout has not been approved and nobody was emailed.";

  function shown(): readonly string[] {
    return (mocks.notices?.getState().toasts ?? []).map((toast) => toast.message);
  }

  /** Holds the first review's approval out and lists a second review, so a case can approve the first and open the second while the approval is still out. */
  function approveThenOpenAnother(): { readonly failApproval: () => Promise<void> } {
    const approval = deferred<{ reviewStatus: string; notificationPolicy: string }>();
    mocks.approveLayout.mockReturnValueOnce(approval.promise);
    mocks.listPendingReviews.mockResolvedValue([
      pendingReview({ reviewStatus: "under_review" }),
      pendingReview({ id: SECOND_ID, name: "Second review", reviewStatus: "under_review" }),
    ]);
    mocks.getAvailableTransitions.mockResolvedValue(IN_REVIEW);
    return {
      failApproval: async () => {
        await act(async () => { approval.reject(new ApiError(429, "Too many requests", "RATE_LIMITED")); await approval.promise.catch(() => undefined); });
      },
    };
  }

  beforeEach(() => {
    // The desk's own call raises the notice for real.
    mocks.addToast.mockImplementation((message: string, type: "success" | "error" | "info", options?: { readonly stay?: boolean; readonly person?: string | null }) => {
      mocks.notices?.getState().addToast(message, type, options);
    });
    mocks.notices?.setState({ toasts: [] });
    act(() => { useAuthStore.getState().setUser(REVIEWER); });
  });

  afterEach(() => {
    mocks.notices?.setState({ toasts: [] });
    mocks.addToast.mockReset();
  });

  it("shows it to nobody once the person has signed out, the next person who signs in included", async () => {
    const { failApproval } = approveThenOpenAnother();
    const desk = render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    fireEvent.click(row("Second review"));
    await screen.findByRole("heading", { level: 2, name: "Second review" });
    // The person leaves the desk and signs out with the approval still out.
    desk.unmount();
    act(() => { useAuthStore.getState().logout(); });
    await failApproval();
    expect(mocks.addToast).toHaveBeenCalledWith(FAILED, "error", { stay: true, person: REVIEWER.id });
    expect(shown()).toEqual([]);
    // The next person signs in, without the page being loaded again.
    act(() => { useAuthStore.getState().setUser(NEXT_PERSON); });
    expect(shown()).toEqual([]);
  });

  it("shows it to nobody when the next person has already signed in by the time it fails", async () => {
    const { failApproval } = approveThenOpenAnother();
    const desk = render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    fireEvent.click(row("Second review"));
    await screen.findByRole("heading", { level: 2, name: "Second review" });
    // The person signs out with the approval still out, and another signs in on the same computer before it answers.
    desk.unmount();
    act(() => { useAuthStore.getState().logout(); });
    act(() => { useAuthStore.getState().setUser(NEXT_PERSON); });
    await failApproval();
    expect(mocks.addToast).toHaveBeenCalledWith(FAILED, "error", { stay: true, person: REVIEWER.id });
    expect(shown()).toEqual([]);
  });

  it("says it to the person who is still signed in", async () => {
    const { failApproval } = approveThenOpenAnother();
    render(<ReviewsView />);
    await openReview();
    await pressOnceOpen("Approve…");
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));
    fireEvent.click(row("Second review"));
    await screen.findByRole("heading", { level: 2, name: "Second review" });
    await failApproval();
    expect(shown()).toEqual([FAILED]);
    expect(mocks.notices?.getState().toasts.map((toast) => toast.person)).toEqual([REVIEWER.id]);
  });
});
