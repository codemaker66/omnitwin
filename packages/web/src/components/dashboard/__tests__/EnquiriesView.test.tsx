import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { Booking, CalendarBookingEntry, CalendarResponse } from "@omnitwin/types";
import type { Enquiry, EnquiryListQuery, EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import type { Space, VenueDetail } from "../../../api/spaces.js";
import { ApiError, api } from "../../../api/client.js";
import { forgetAllDeskWords } from "../desk-words.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { giveExpected, numbersReading, numbersWritten } from "../../../test/event-numbers.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";

// ---------------------------------------------------------------------------
// The staff Enquiries desk: pipeline counts that filter, a newest-first list
// paged with an honest count, a decision panel that says what each decision
// sends, and keyboard triage. Responses for a list or enquiry the reader has
// already left never land.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addToast: vi.fn(),
    aiDraftsAvailable: vi.fn<() => boolean | undefined>(),
    workVenueId: vi.fn<() => string>(() => "venue-1"),
    workRole: vi.fn<() => string>(() => "staff"),
    workPlatformRole: vi.fn<() => string>(() => "none"),
    countEnquiryStages: vi.fn(),
    createOpportunityFromEnquiry: vi.fn(),
    getCalendar: vi.fn(),
    getEnquiry: vi.fn(),
    getEnquiryHistory: vi.fn(),
    getBookingReadiness: vi.fn(),
    getReadyToConfirm: vi.fn(),
    getVenue: vi.fn(),
    listEnquiryBookings: vi.fn(),
    listEnquiryPage: vi.fn(),
    transitionBooking: vi.fn(),
    transitionEnquiry: vi.fn(),
  },
}));

vi.mock("../../../api/diary.js", () => ({
  getCalendar: mocks.getCalendar,
  listEnquiryBookings: mocks.listEnquiryBookings,
  transitionBooking: mocks.transitionBooking,
}));

// What is ready to confirm has a bench of its own (ReadyToConfirm.test.tsx).
vi.mock("../../../api/confirm-rule.js", () => ({
  getReadyToConfirm: mocks.getReadyToConfirm,
  getBookingReadiness: mocks.getBookingReadiness,
}));

vi.mock("../../../api/enquiries.js", async () => ({
  ...(await import("../../../test/replies-from-here.js")).noRepliesFromHere,
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: mocks.countEnquiryStages,
  getEnquiry: mocks.getEnquiry,
  getEnquiryHistory: mocks.getEnquiryHistory,
  listEnquiryPage: mocks.listEnquiryPage,
  transitionEnquiry: mocks.transitionEnquiry,
}));

vi.mock("../../../api/spaces.js", () => ({
  getVenue: mocks.getVenue,
}));

vi.mock("../../../api/crm.js", () => ({
  createOpportunityFromEnquiry: mocks.createOpportunityFromEnquiry,
}));

// What a page does with an event's guest numbers, changed on it (T-1081).
const eventNumbers = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("../../../api/events.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/events.js")>(),
  getEventNumbers: eventNumbers.get,
  setEventNumbers: eventNumbers.set,
}));

// The calls and notes on what is open are proven by themselves (dashboard/notes): here, only what they are asked for.
vi.mock("../notes/NotesOn.js", () => ({
  NotesOn: ({ venueId, thing }: { readonly venueId: string; readonly thing: { readonly kind: string; readonly id: string } }) => (
    <div data-testid="notes-on" data-on={`${venueId} ${thing.kind} ${thing.id}`} />
  ),
}));
vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (
    selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown,
  ): unknown => selector({ addToast: mocks.addToast }),
}));

vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: (
    selector: (state: {
      readonly user: { readonly name: string; readonly venueId: string; readonly role: string; readonly platformRole: string };
    }) => unknown,
  ): unknown => selector({
    user: { name: "Elaine MacGregor", venueId: mocks.workVenueId(), role: mocks.workRole(), platformRole: mocks.workPlatformRole() },
  }),
}));

vi.mock("../../ai/AIDraftPanel.js", async () => {
  const { useState } = await import("react");
  // As the panel does, it holds what it was answered for as long as it is drawn.
  return {
    AIDraftPanel: ({ useCase, request }: { readonly useCase: string; readonly request?: () => Promise<unknown> }) => {
      const [answer, setAnswer] = useState<string | null>(null);
      return (
        <div data-use-case={useCase}>
          AI draft
          <button type="button" onClick={() => {
            void request?.().then((draft) => { setAnswer((draft as { readonly body: string }).body); }, () => undefined);
          }}>Ask for the draft</button>
          {answer !== null && <p>{answer}</p>}
        </div>
      );
    },
  };
});

vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({
  useAIDraftsAvailable: () => mocks.aiDraftsAvailable(),
}));

// Thursday 24 September 2026, 15:00 in Glasgow.
const NOW = Date.parse("2026-09-24T14:00:00.000Z");

function enquiry(n: number, state = "submitted"): Enquiry {
  return {
    id: `enquiry-${String(n)}`, venueId: "venue-1", spaceId: "space-1", configurationId: null, userId: "user-1",
    guestEmail: null, guestPhone: null, guestName: null, state, name: `Client ${String(n)}`,
    email: `client${String(n)}@example.com`, preferredDate: null, eventType: null, estimatedGuests: null,
    message: null, createdAt: new Date(Date.UTC(2026, 6, 1) + n * 86_400_000).toISOString(),
    updatedAt: "2026-07-01T00:00:00.000Z",
  };
}

/** The server's newest-first list: enquiry `newest` down to 1. */
function serverList(newest: number, state = "submitted"): Enquiry[] {
  return Array.from({ length: newest }, (_, index) => enquiry(newest - index, state));
}

function page(
  rows: readonly Enquiry[],
  window: { readonly offset?: number; readonly limit?: number },
  order: EnquiryPage["order"] = "created_desc",
): EnquiryPage {
  const offset = window.offset ?? 0;
  const limit = window.limit ?? 20;
  return { rows: rows.slice(offset, offset + limit), total: rows.length, limit, offset, order };
}

function stageCounts(
  byState: Partial<EnquiryStageCounts["byState"]> = {},
  longestWaiting: Enquiry | null = null,
): EnquiryStageCounts {
  const counts = { submitted: 0, under_review: 0, approved: 0, rejected: 0, withdrawn: 0, ...byState };
  return { all: Object.values(counts).reduce((sum, count) => sum + count, 0), byState: counts, longestWaiting };
}

const GRAND_HALL: Space = {
  id: "space-1", venueId: "venue-1", name: "Grand Hall", slug: "grand-hall",
  widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [],
};

function venue(slug: string): VenueDetail {
  return {
    id: "venue-1", name: "Trades Hall Glasgow", slug, address: "85 Glassford Street", logoUrl: null, brandColour: null,
    spaces: [GRAND_HALL],
  };
}

/** GET /calendar for Friday 14 May 2027 at venue-1: its Grand Hall, and the
 *  entries a test needs. */
function dayRead(entries: CalendarResponse["entries"] = []): CalendarResponse {
  return {
    venueId: "venue-1",
    range: { from: "2027-05-13T23:00:00.000Z", to: "2027-05-14T23:00:00.000Z" },
    rooms: [{ id: "space-1", name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries,
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Checked" } } },
  };
}

/** A booking in the Grand Hall that day, 12:00 to 23:00 in Glasgow. */
function dayEntry(id: string, overrides: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
  return {
    entryType: "booking", id, spaceId: "space-1", kind: "ink", status: "active", state: "ink", title: "Law Society dinner",
    eventType: "dinner", startsAt: "2027-05-14T11:00:00.000Z", endsAt: "2027-05-14T22:00:00.000Z", rank: null, jointFlag: false,
    decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, ...overrides,
  };
}

/** The same booking as GET /bookings?enquiryId= serves it. */
function ownBooking(entry: CalendarBookingEntry, enquiryId: string): Booking {
  return {
    id: entry.id, venueId: "venue-1", spaceId: entry.spaceId, eventId: null, kind: entry.kind, status: entry.status,
    state: entry.state, title: entry.title, eventType: entry.eventType, startsAt: entry.startsAt, endsAt: entry.endsAt,
    rank: entry.rank, jointFlag: entry.jointFlag, decisionAt: entry.decisionAt, ownerUserId: null, nextAction: null,
    nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId,
    createdAt: "2026-09-20T09:00:00.000Z", updatedAt: "2026-09-20T09:00:00.000Z",
  };
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((reason: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
  return {
    promise,
    resolve: (value) => { resolvePromise?.(value); },
    reject: (reason) => { rejectPromise?.(reason); },
  };
}

interface PageCall {
  readonly query: EnquiryListQuery;
  readonly signal: AbortSignal;
  readonly response: Deferred<EnquiryPage>;
}

/** Every list request stays pending until the test settles it. */
function controlPages(): PageCall[] {
  const calls: PageCall[] = [];
  mocks.listEnquiryPage.mockImplementation((query: EnquiryListQuery, signal: AbortSignal) => {
    const response = deferred<EnquiryPage>();
    calls.push({ query, signal, response });
    return response.promise;
  });
  return calls;
}

async function settle(call: PageCall | undefined, value: EnquiryPage): Promise<void> {
  if (call === undefined) throw new Error("Expected a list request");
  await act(async () => { call.response.resolve(value); await call.response.promise; });
}

async function fail(call: PageCall | undefined): Promise<void> {
  if (call === undefined) throw new Error("Expected a list request");
  await act(async () => { call.response.reject(new Error("Unavailable")); await call.response.promise.catch(() => undefined); });
}

const listedRows = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>("button[data-enquiry-id]")];
const cardNames = (): string[] => listedRows().map((row) => row.querySelector(".enq-row__title")?.textContent ?? "");
const names = (rows: readonly Enquiry[]): string[] => rows.map((row) => row.name);
const countNote = (): string => screen.getByTestId("enquiry-list-count").textContent ?? "";
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** A listed enquiry's row; its accessible name starts with the client's name. */
function row(name: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${escapeRegExp(name)},`, "u") });
}

/** A stage filter, before or after its count is known. */
function stage(label: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${escapeRegExp(label)}(, [\\d,]+)?$`, "u") });
}

function summaryText(): string {
  return document.querySelector(".enq-summary p")?.textContent ?? "";
}

function activeElement(): Element | null {
  return document.activeElement;
}

/** With every timer played: lets that much time pass, and all that it sets off. */
async function pass(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** Lays the desk out as a wide screen does: the list and the panel side by side. */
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

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.getEnquiryHistory.mockResolvedValue([]);
  mocks.getReadyToConfirm.mockRejectedValue(new Error("not asked here"));
  mocks.countEnquiryStages.mockResolvedValue(stageCounts({ submitted: 57 }));
  mocks.getVenue.mockResolvedValue(venue("trades-hall"));
  mocks.aiDraftsAvailable.mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  forgetUnsentWords();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("EnquiriesView newest-first paging", () => {
  it("asks for the newest enquiries one page at a time and says how many exist", async () => {
    const calls = controlPages();
    const server = serverList(57);
    render(<EnquiriesView />);

    await waitFor(() => { expect(calls).toHaveLength(1); });
    expect(calls[0]?.query).toEqual({ order: "created_desc", offset: 0, limit: 20 });
    expect(screen.getByText("Loading enquiries…").closest("[role='status']")).not.toBeNull();

    await settle(calls[0], page(server, { offset: 0, limit: 20 }));
    expect(cardNames()).toEqual(names(server.slice(0, 20)));
    expect(countNote()).toBe("Showing 20 of 57 enquiries, newest first");
    expect(screen.queryByText("Loading enquiries…")).toBeNull();
    expect(screen.getByRole("button", { name: "Show 20 more" })).toBeDefined();
  });

  it("appends further pages without repeating rows until every enquiry is listed", async () => {
    const calls = controlPages();
    const server = serverList(57);
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(server, { offset: 0, limit: 20 }));

    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    // The window re-reads five listed rows to prove where the list continues.
    expect(calls[1]?.query).toEqual({ order: "created_desc", offset: 15, limit: 25 });
    const busy = screen.getByTestId("enquiry-list-more");
    expect(busy.textContent).toBe("Loading more…");
    expect(busy.hasAttribute("disabled")).toBe(true);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.querySelector("svg[data-activity-indicator]")).not.toBeNull();

    await settle(calls[1], page(server, { offset: 15, limit: 25 }));
    expect(cardNames()).toEqual(names(server.slice(0, 40)));
    expect(countNote()).toBe("Showing 40 of 57 enquiries, newest first");

    fireEvent.click(screen.getByRole("button", { name: "Show 17 more" }));
    await waitFor(() => { expect(calls).toHaveLength(3); });
    expect(calls[2]?.query).toEqual({ order: "created_desc", offset: 35, limit: 25 });
    await settle(calls[2], page(server, { offset: 35, limit: 25 }));

    expect(cardNames()).toEqual(names(server));
    expect(countNote()).toBe("Showing all 57 enquiries, newest first");
    expect(screen.queryByTestId("enquiry-list-more")).toBeNull();
    expect(screen.queryByText(/changed while this list was open/u)).toBeNull();
  });

  it("keeps a stage filter newest first and starts its paging afresh", async () => {
    const calls = controlPages();
    const all = serverList(57);
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(all, { offset: 0, limit: 20 }));
    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    await settle(calls[1], page(all, { offset: 15, limit: 25 }));

    fireEvent.click(stage("In review"));
    await waitFor(() => { expect(calls).toHaveLength(3); });
    expect(calls[2]?.query).toEqual({ status: "under_review", order: "created_desc", offset: 0, limit: 20 });
    expect(stage("In review").getAttribute("aria-pressed")).toBe("true");
    // The previous filter's rows and count are not presented as this filter's.
    expect(cardNames()).toEqual([]);
    expect(countNote()).toBe("");

    const reviewing = serverList(23, "under_review");
    await settle(calls[2], page(reviewing, { offset: 0, limit: 20 }));
    expect(cardNames()).toEqual(names(reviewing.slice(0, 20)));
    expect(countNote()).toBe("Showing 20 of 23 enquiries in review, newest first");
    fireEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
    await waitFor(() => { expect(calls).toHaveLength(4); });
    expect(calls[3]?.query).toEqual({ status: "under_review", order: "created_desc", offset: 15, limit: 25 });
  });

  it("discards a slow first page that resolves after the filter changed", async () => {
    const calls = controlPages();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });

    fireEvent.click(stage("New"));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    expect(calls[0]?.signal.aborted).toBe(true);

    await settle(calls[1], page([enquiry(3)], { offset: 0, limit: 20 }));
    await settle(calls[0], page(serverList(57, "approved"), { offset: 0, limit: 20 }));

    expect(cardNames()).toEqual(["Client 3"]);
    expect(countNote()).toBe("Showing 1 new enquiry, newest first");
  });

  it("never appends a show-more that resolves after the filter changed", async () => {
    const calls = controlPages();
    const all = serverList(57);
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(all, { offset: 0, limit: 20 }));
    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });

    fireEvent.click(stage("New"));
    await waitFor(() => { expect(calls).toHaveLength(3); });
    expect(calls[1]?.signal.aborted).toBe(true);
    const submitted = serverList(2);
    await settle(calls[2], page(submitted, { offset: 0, limit: 20 }));
    // The stale page resolves anyway (a transport may ignore the abort).
    await settle(calls[1], page(all, { offset: 15, limit: 25 }));

    expect(cardNames()).toEqual(names(submitted));
    expect(countNote()).toBe("Showing all 2 new enquiries, newest first");
    expect(screen.queryByTestId("enquiry-list-more")).toBeNull();
  });

  it("joins the next page without a repeat when a new enquiry arrived meanwhile", async () => {
    const calls = controlPages();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(serverList(57), { offset: 0, limit: 20 }));

    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    await settle(calls[1], page(serverList(58), { offset: 15, limit: 25 }));

    const shown = cardNames();
    expect(shown).toEqual(names(serverList(57).slice(0, 39)));
    expect(new Set(shown).size).toBe(shown.length);
    expect(countNote()).toBe("Showing 39 of 58 enquiries, newest first");
    expect(screen.queryByText(/changed while this list was open/u)).toBeNull();
  });

  it("says when a later page cannot be joined to the list and reloads it on request", async () => {
    const calls = controlPages();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(serverList(57), { offset: 0, limit: 20 }));

    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    // Six listed enquiries left the list elsewhere: the window holds none of the listed rows.
    const shrunk = serverList(51);
    await settle(calls[1], page(shrunk, { offset: 15, limit: 25 }));
    const notice = screen.getByText("Enquiries changed while this list was open, so it may be incomplete or out of date.");
    expect(notice.getAttribute("role")).toBe("status");

    fireEvent.click(screen.getByRole("button", { name: "Reload list" }));
    await waitFor(() => { expect(calls).toHaveLength(3); });
    expect(calls[2]?.query).toEqual({ order: "created_desc", offset: 0, limit: 20 });
    // The rows stay usable while the same filter reloads, and the counts are read again.
    expect(cardNames()).toHaveLength(45);
    await waitFor(() => { expect(mocks.countEnquiryStages).toHaveBeenCalledTimes(2); });
    await settle(calls[2], page(shrunk, { offset: 0, limit: 20 }));
    expect(cardNames()).toEqual(names(shrunk.slice(0, 20)));
    expect(screen.queryByText(/changed while this list was open/u)).toBeNull();
    expect(countNote()).toBe("Showing 20 of 51 enquiries, newest first");
  });

  it("says so when the finished list holds fewer enquiries than now exist", async () => {
    const calls = controlPages();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(serverList(25), { offset: 0, limit: 20 }));

    fireEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    // Three enquiries arrived at the top meanwhile; the last page ends the list.
    await settle(calls[1], page(serverList(28), { offset: 15, limit: 25 }));

    expect(cardNames()).toEqual(names(serverList(25)));
    expect(countNote()).toBe("Showing 25 of 28 enquiries, newest first");
    expect(screen.queryByTestId("enquiry-list-more")).toBeNull();
    expect(screen.getByRole("button", { name: "Reload list" })).toBeDefined();
  });

  it("keeps the list and offers another try when a further page fails", async () => {
    const calls = controlPages();
    const server = serverList(57);
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(server, { offset: 0, limit: 20 }));

    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    await fail(calls[1]);
    expect(screen.getByRole("alert").textContent).toBe("More enquiries could not be loaded. Try again.");
    expect(cardNames()).toEqual(names(server.slice(0, 20)));

    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => { expect(calls).toHaveLength(3); });
    expect(calls[2]?.query).toEqual(calls[1]?.query);
    await settle(calls[2], page(server, { offset: 15, limit: 25 }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(cardNames()).toEqual(names(server.slice(0, 40)));
  });

  it("reports a failed first page instead of an empty list, then retries", async () => {
    const calls = controlPages();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await fail(calls[0]);

    expect(mocks.addToast).toHaveBeenCalledWith("Failed to load enquiries", "error");
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Enquiries could not be loaded.");
    expect(screen.queryByText("No enquiries yet")).toBeNull();
    expect(screen.queryByText("Loading enquiries…")).toBeNull();

    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    await settle(calls[1], page(serverList(4), { offset: 0, limit: 20 }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(cardNames()).toEqual(names(serverList(4)));
  });

  it("claims no order against an API that predates ordering, and still pages", async () => {
    const calls = controlPages();
    const legacy = serverList(57).reverse();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(legacy, { offset: 0, limit: 20 }, null));

    expect(countNote()).toBe("Showing 20 of 57 enquiries");
    fireEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    expect(calls[1]?.query).toEqual({ order: "created_desc", offset: 15, limit: 25 });
    await settle(calls[1], page(legacy, { offset: 15, limit: 25 }, null));
    expect(cardNames()).toEqual(names(legacy.slice(0, 40)));
    expect(screen.queryByText(/changed while this list was open/u)).toBeNull();
  });

  it("drops an enquiry that leaves the stage filter and keeps later pages aligned", async () => {
    const calls = controlPages();
    const submitted = serverList(31);
    const reviewed = { ...enquiry(29), state: "under_review" };
    mocks.transitionEnquiry.mockResolvedValue(reviewed);
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    fireEvent.click(stage("New"));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    await settle(calls[1], page(submitted, { offset: 0, limit: 20 }));

    fireEvent.click(row("Client 29"));
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    // Starting a review sends nothing, so it needs no confirmation; the panel
    // stays on the enquiry with its new status and next step.
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeDefined();
    expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-29", "under_review", undefined, "submitted");
    expect(screen.getByRole("heading", { name: "Client 29" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Back to enquiries" }));
    expect(cardNames()).not.toContain("Client 29");
    expect(cardNames()).toHaveLength(19);
    expect(countNote()).toBe("Showing 19 of 30 new enquiries, newest first");

    fireEvent.click(screen.getByRole("button", { name: "Show 11 more" }));
    await waitFor(() => { expect(calls).toHaveLength(3); });
    expect(calls[2]?.query).toEqual({ status: "submitted", order: "created_desc", offset: 14, limit: 25 });
    const remaining = submitted.filter((item) => item.id !== reviewed.id);
    await settle(calls[2], page(remaining, { offset: 14, limit: 25 }));
    expect(cardNames()).toEqual(names(remaining));
    expect(countNote()).toBe("Showing all 30 new enquiries, newest first");
    expect(screen.queryByText(/changed while this list was open/u)).toBeNull();
  });

  it("keeps an enquiry with its new status in the unfiltered list", async () => {
    const calls = controlPages();
    const reviewed = { ...enquiry(5), state: "under_review" };
    mocks.transitionEnquiry.mockResolvedValue(reviewed);
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(serverList(6), { offset: 0, limit: 20 }));

    fireEvent.click(row("Client 5"));
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Back to enquiries" }));

    expect(cardNames()).toEqual(names(serverList(6)));
    expect(row("Client 5").getAttribute("aria-label")).toContain("Client 5, In review");
    expect(row("Client 5").textContent).toContain("In review");
    expect(countNote()).toBe("Showing all 6 enquiries, newest first");
  });

  it("reads the calls and notes of the enquiry that is open, and of no other", async () => {
    const calls = controlPages();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    const listed = serverList(7);
    await settle(calls[0], page(listed, { offset: 0, limit: 20 }));
    for (const name of ["Client 5", "Client 2"]) {
      fireEvent.click(row(name));
      const open = listed.find((one) => one.name === name);
      await waitFor(() => {
        expect(screen.getAllByTestId("notes-on").map((notes) => notes.dataset["on"])).toEqual([`${open?.venueId ?? ""} enquiry ${open?.id ?? ""}`]);
      });
      // On a narrow screen the enquiry stands in the list's place.
      fireEvent.click(screen.getByRole("button", { name: "Back to enquiries" }));
    }
  });

  it("follows on with the next page when working through a stage empties it", async () => {
    const calls = controlPages();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    // The listed rows are gone while five more wait on the server.
    await settle(calls[0], { rows: [], total: 5, limit: 20, offset: 0, order: "created_desc" });

    await waitFor(() => { expect(calls).toHaveLength(2); });
    expect(calls[1]?.query).toEqual({ order: "created_desc", offset: 0, limit: 20 });
    expect(screen.queryByText("No enquiries yet")).toBeNull();
    await settle(calls[1], page(serverList(5), { offset: 0, limit: 20 }));
    expect(cardNames()).toEqual(names(serverList(5)));
  });

  it("still opens a pre-selected enquiry that the first page does not hold", async () => {
    const calls = controlPages();
    const target = enquiry(2);
    mocks.getEnquiry.mockResolvedValue(target);
    const onDetailClose = vi.fn();
    render(<EnquiriesView initialSelectedId={target.id} onDetailClose={onDetailClose} />);

    await waitFor(() => { expect(calls).toHaveLength(1); });
    expect(mocks.getEnquiry).toHaveBeenCalledWith(target.id, expect.any(AbortSignal));
    await settle(calls[0], page(serverList(57), { offset: 0, limit: 20 }));
    const heading = await screen.findByRole("heading", { name: "Client 2" });
    expect(activeElement()).toBe(heading);

    fireEvent.click(screen.getByRole("button", { name: "Back to profile" }));
    expect(onDetailClose).toHaveBeenCalledTimes(1);
  });
});

describe("EnquiriesView pipeline", () => {
  it("shows each stage's count as its filter and says what is waiting", async () => {
    const oldest = { ...enquiry(1), createdAt: "2026-09-18T07:55:00.000Z" };
    mocks.countEnquiryStages.mockResolvedValue(stageCounts({ submitted: 4, under_review: 3, approved: 3, rejected: 1, withdrawn: 1 }, oldest));
    mocks.listEnquiryPage.mockResolvedValue(page(serverList(3), {}));
    render(<EnquiriesView />);

    expect(await screen.findByRole("button", { name: "New, 4" })).toBeDefined();
    expect(screen.getByRole("button", { name: "In review, 3" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Declined, 1" })).toBeDefined();
    expect(screen.getByRole("button", { name: "All, 12" }).getAttribute("aria-pressed")).toBe("true");
    expect(summaryText()).toBe(
      "4 new enquiries are waiting for a first look; the longest-waiting arrived 6 days ago. 3 enquiries in review are waiting for a decision.",
    );
    expect(screen.getByText("Thursday 24 September")).toBeDefined();
    expect(screen.getByText("Good afternoon, Elaine")).toBeDefined();
  });

  it("says when the counts cannot be read and counts again on request", async () => {
    mocks.countEnquiryStages.mockRejectedValueOnce(new Error("Unavailable"));
    mocks.listEnquiryPage.mockResolvedValue(page(serverList(3), {}));
    render(<EnquiriesView />);

    expect(await screen.findByText("The stage counts could not be loaded.")).toBeDefined();
    // The list still works without them, and no stage shows a made-up number.
    expect(stage("New").getAttribute("aria-label")).toBe("New");
    expect(cardNames()).toEqual(names(serverList(3)));

    fireEvent.click(screen.getByRole("button", { name: "Count again" }));
    expect(await screen.findByRole("button", { name: "New, 57" })).toBeDefined();
    expect(summaryText()).toBe("57 new enquiries are waiting for a first look.");
  });

  it("moves the counts with each change made here, then reads them again", async () => {
    mocks.countEnquiryStages.mockResolvedValueOnce(stageCounts({ submitted: 4, under_review: 3 }));
    const refreshed = deferred<EnquiryStageCounts>();
    mocks.countEnquiryStages.mockReturnValueOnce(refreshed.promise);
    mocks.listEnquiryPage.mockResolvedValue(page(serverList(4), {}));
    mocks.transitionEnquiry.mockResolvedValue({ ...enquiry(4), state: "under_review" });
    render(<EnquiriesView />);
    expect(await screen.findByRole("button", { name: "New, 4" })).toBeDefined();

    fireEvent.click(row("Client 4"));
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Back to enquiries" }));

    expect(stage("New").getAttribute("aria-label")).toBe("New, 3");
    expect(stage("In review").getAttribute("aria-label")).toBe("In review, 4");
    expect(mocks.countEnquiryStages).toHaveBeenCalledTimes(2);
    await act(async () => { refreshed.resolve(stageCounts({ submitted: 5, under_review: 4 })); await refreshed.promise; });
    // Someone else's new enquiry arrived meanwhile; the server's count wins.
    expect(stage("New").getAttribute("aria-label")).toBe("New, 5");
  });

  it("says a finished stage is finished", async () => {
    const calls = controlPages();
    mocks.countEnquiryStages.mockResolvedValue(stageCounts({ approved: 2 }));
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    fireEvent.click(stage("New"));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    await settle(calls[1], page([], {}));

    expect(screen.getByRole("heading", { name: "Nothing new to answer" })).toBeDefined();
    expect(summaryText()).toBe("All caught up: nothing is waiting for a first look or a decision.");
  });

  it("groups the list by when each enquiry arrived", async () => {
    const today = { ...enquiry(3), createdAt: "2026-09-24T08:10:00.000Z" };
    const yesterday = { ...enquiry(2), createdAt: "2026-09-23T16:20:00.000Z" };
    const august = { ...enquiry(1), createdAt: "2026-08-14T12:00:00.000Z" };
    mocks.listEnquiryPage.mockResolvedValue(page([today, yesterday, august], {}));
    render(<EnquiriesView />);

    const headings = await screen.findAllByRole("heading", { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual(["Today, 1", "Yesterday, 1", "August 2026, 1"]);
    // The room name arrives with the venue's rooms, after the rows.
    await waitFor(() => {
      expect(row("Client 3").getAttribute("aria-label")).toBe("Client 3, New, event date to be confirmed, Grand Hall, received 5 hours ago");
    });
  });
});

describe("a booking confirmed on the first screen", () => {
  // The press approves the enquiry: the counts, its row and the open enquiry
  // may not go on saying that it waits.
  it("reads the counts, the list and the open enquiry again as soon as it is confirmed", async () => {
    wideDesk();
    const BOOKED = "00000000-0000-4000-8000-0000000000c1";
    const waiting = { ...enquiry(3), preferredDate: "2027-09-18" };
    const first = {
      booking: {
        id: BOOKED, venueId: "venue-1", spaceId: "space-1", eventId: "event-1", kind: "hold", status: "active", state: "hold",
        title: "Client 3, wedding", eventType: "wedding", startsAt: "2027-09-18T11:00:00.000Z", endsAt: "2027-09-18T23:00:00.000Z",
      },
      roomName: "Grand Hall", clientName: null,
      readiness: { bookingId: BOOKED, rule: null, ready: true, basis: null, unknown: null, proposalId: null, alsoHeldBy: [], confirmations: [] },
    };
    mocks.getReadyToConfirm.mockResolvedValue({ first, others: 0, timeZone: "Europe/London" });
    mocks.getBookingReadiness.mockResolvedValue(first.readiness);
    mocks.transitionBooking.mockResolvedValue({ booking: { ...first.booking, kind: "ink", state: "ink" }, promotedToFirst: [] });
    mocks.getCalendar.mockResolvedValue({ rooms: [], entries: [] });
    mocks.listEnquiryBookings.mockResolvedValue([]);
    mocks.countEnquiryStages.mockResolvedValueOnce(stageCounts({ submitted: 1 }));
    mocks.listEnquiryPage.mockResolvedValueOnce(page([waiting], {}));
    render(<MemoryRouter><EnquiriesView canHoldDate diaryVenueId="venue-1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    await waitFor(() => { expect(mocks.listEnquiryBookings).toHaveBeenCalledTimes(1); });
    expect(stage("New").textContent).toContain("1");

    mocks.countEnquiryStages.mockResolvedValue(stageCounts({ approved: 1 }));
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...waiting, state: "approved", updatedAt: "2026-09-24T14:00:01.000Z" }], {}));
    fireEvent.click(await screen.findByRole("button", { name: "Confirm it" }));
    await screen.findByRole("region", { name: "Booking confirmed" });
    await waitFor(() => { expect(row("Client 3").textContent).toContain("Approved"); });
    await waitFor(() => { expect(stage("Approved").textContent).toContain("1"); });
    expect(stage("New").textContent).toContain("0");
    expect(screen.getByText("It is approved now.")).toBeDefined();
    expect(mocks.listEnquiryBookings).toHaveBeenCalledTimes(2);
    // Once, not each time the desk is drawn.
    expect(mocks.listEnquiryPage).toHaveBeenCalledTimes(2);
  });
});

describe("EnquiriesView decisions", () => {
  function reviewing(): Enquiry {
    return {
      ...enquiry(5, "under_review"), guestEmail: "priya@lumen.example", configurationId: "config-1",
      eventType: "Product launch", estimatedGuests: 60, preferredDate: "2026-11-05",
    };
  }

  it("names what an approval sends before sending it, and keeps the note for the timeline", async () => {
    const enquiryInReview = reviewing();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiryInReview], {}));
    mocks.transitionEnquiry.mockResolvedValue({ ...enquiryInReview, state: "approved" });
    render(<EnquiriesView canCreateOpportunity />);

    fireEvent.click(await screen.findByRole("button", { name: /^Client 5,/u }));
    expect(screen.getByText("5 Nov 2026")).toBeDefined();
    expect(screen.getByText("Thursday, in 6 weeks")).toBeDefined();
    expect(await screen.findByText("Grand Hall")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));

    // The room and the date as the approval email names them.
    const confirm = screen.getByRole("group", { name: "Approve Client 5’s enquiry?" });
    expect(within(confirm).getByText("Approving emails priya@lumen.example to say you would like to take the enquiry for the Grand Hall "
      + "on Thursday 5 November 2026 further, with a link to their layout, or, if the Diary has a booking of theirs confirmed, that they are booked. "
      + "It does not book or hold a date.")).toBeDefined();
    // No Diary is read for a reader the desk was given none for: the email may then be either.
    expect(mocks.getCalendar).not.toHaveBeenCalled();
    expect(mocks.transitionEnquiry).not.toHaveBeenCalled();
    fireEvent.change(within(confirm).getByRole("textbox", { name: "Note for the timeline (optional, not in the email)" }),
      { target: { value: "  Deposit invoice sent.  " } });
    fireEvent.click(within(confirm).getByRole("button", { name: "Approve and email" }));

    await waitFor(() => {
      expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-5", "approved", "Deposit invoice sent.", "under_review");
    });
    expect(await screen.findByText("Approved.")).toBeDefined();
    expect(screen.queryByRole("group", { name: /^Approve/u })).toBeNull();
    // Once approved, the opportunity is the next step.
    expect(screen.getByTestId("create-opportunity-from-enquiry").textContent).toContain("Create opportunity");
    expect(document.querySelector(".enq-panel .enq-chip--stamped")?.textContent).toBe("Approved");
  });

  // T-1024: a caller who rang and gave only a number. The desk used to have an
  // address for everybody, and says what each decision emails; here it emails
  // nothing, so it says who has to be rung and never that an email goes.
  it("says a caller with no email has to be rung, for either decision, and offers no address to write to", async () => {
    const rang: Enquiry = {
      ...enquiry(5, "under_review"), userId: null, source: "phone", name: "Sarah Jones", guestName: "Sarah Jones", guestPhone: "07700 900123",
      email: null, guestEmail: null, eventType: "wedding", estimatedGuests: 80, preferredDate: "2027-06-14",
      message: "Sarah Jones, 07700 900123, wedding for 80 on 14 June",
    };
    mocks.listEnquiryPage.mockResolvedValue(page([rang], {}));
    mocks.transitionEnquiry.mockResolvedValue({ ...rang, state: "approved" });
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Sarah Jones,/u }));

    expect(document.querySelector('.enq-panel a[href^="mailto:"]')).toBeNull();
    expect(document.querySelector(".enq-panel")?.textContent).not.toContain("null");
    expect(screen.getByRole("link", { name: "07700 900123" }).getAttribute("href")).toBe("tel:07700900123");
    expect(screen.getByText("No email address given")).toBeDefined();
    // They rang; nobody sent anything, and the words are a colleague's.
    expect(screen.queryByText("Sent without a Venviewer account")).toBeNull();
    expect(screen.getByRole("heading", { name: "Note of the call" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Their message" })).toBeNull();
    expect(screen.getByText("They gave no email address, so neither decision sends them anything. Ring them to say which it is.")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Decline…" }));
    const decline = screen.getByRole("group", { name: "Decline Sarah Jones’s enquiry?" });
    expect(within(decline).getByText("No email is sent: they gave no address. Ring 07700 900123 to say the venue cannot take this request.")).toBeDefined();
    expect(within(decline).getByRole("textbox", { name: "Note for the timeline (optional)" })).toBeDefined();
    expect(within(decline).getByRole("button", { name: "Decline" })).toBeDefined();
    expect(within(decline).queryByRole("button", { name: "Decline and email" })).toBeNull();
    fireEvent.click(within(decline).getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    const approve = screen.getByRole("group", { name: "Approve Sarah Jones’s enquiry?" });
    // The room's name comes with the venue's own read.
    expect(await within(approve).findByText("No email is sent: they gave no address. Ring 07700 900123 to say you would like to take the enquiry "
      + "for the Grand Hall on Monday 14 June 2027 further. It does not book or hold a date.")).toBeDefined();
    fireEvent.click(within(approve).getByRole("button", { name: "Approve" }));
    await waitFor(() => {
      expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-5", "approved", undefined, "under_review");
    });
    expect(await screen.findByText("Approved.")).toBeDefined();
  });

  // The enquiry form keeps a phone number as it was typed. What is shown stays as typed; what is dialled is a number.
  it.each([
    ["+44 (0)7700 900123", "tel:+447700900123"],
    ["0141 496 0142 ext 12", "tel:01414960142"],
    ["07700 900123 / 0141 496 0142", "tel:07700900123"],
  ])("dials %s, as a guest typed it, as %s", async (typed, dialled) => {
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...reviewing(), guestPhone: typed }], {}));
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 5,/u }));
    expect(screen.getByRole("link", { name: typed }).getAttribute("href")).toBe(dialled);
  });

  it("writes to a caller who did leave an address, whose words are still a colleague's note", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...reviewing(), userId: null, source: "phone", message: "Rang about a launch." }], {}));
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 5,/u }));
    expect(screen.getByRole("link", { name: "priya@lumen.example" }).getAttribute("href")).toBe("mailto:priya@lumen.example");
    expect(screen.queryByText("No email address given")).toBeNull();
    expect(screen.getByRole("heading", { name: "Note of the call" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Decline…" }));
    expect(screen.getByRole("button", { name: "Decline and email" })).toBeDefined();
  });

  // Release audit dash-commercial-2: a planner reads their own enquiries on
  // this desk and was offered the venue's moves, which PATCH /enquiries/:id/
  // status refuses; the desk then said the enquiry "had already moved on".
  it("offers the venue's moves only to the venue's own team, or a platform admin", async () => {
    wideDesk();
    const request: Enquiry = {
      ...enquiry(9), userId: null, guestEmail: "uninvited@example.test", name: "uninvited@example.test", eventType: "venue-access",
    };
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3), reviewing(), request], {}));
    const moves = ["Start review", "Start review with a note", "Approve…", "Decline…", "Mark done", "Mark done with a note"];
    const offered = (): string[] => moves.filter((name) => screen.queryByRole("button", { name }) !== null);
    const actAs = (role: string, venueId: string, platformRole: string): void => {
      mocks.workRole.mockReturnValue(role);
      mocks.workVenueId.mockReturnValue(venueId);
      mocks.workPlatformRole.mockReturnValue(platformRole);
    };
    try {
      for (const [role, venueId] of [["planner", "venue-1"], ["staff", "venue-2"]] as const) {
        actAs(role, venueId, "none");
        render(<EnquiriesView />);
        fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
        expect(offered(), `${role} at ${venueId}, submitted`).toEqual([]);
        expect(screen.queryByText(/sees this stage|review has started/u)).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: /^Client 5,/u }));
        expect(offered(), `${role} at ${venueId}, under review`).toEqual([]);
        fireEvent.click(screen.getByRole("button", { name: /^uninvited@example\.test,/u }));
        expect(offered(), `${role} at ${venueId}, a request`).toEqual([]);
        cleanup();
      }

      // A platform admin acts for every venue.
      actAs("admin", "venue-2", "admin");
      render(<EnquiriesView />);
      fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
      expect(offered()).toEqual(["Start review", "Start review with a note"]);
    } finally {
      actAs("staff", "venue-1", "none");
    }
  });

  // An enquiry sent from an account shows its stage there (never the team's
  // note), so "only your team sees this stage" was untrue of it.
  it.each([
    ["a guest with no account", null, "Only your team sees this stage. Nothing is sent to the client.",
      "Only your team sees this stage and the note. Nothing is sent to the client."],
    ["an account", "user-1", "The account that sent this enquiry sees that its review has started. Nothing is emailed to the client.",
      "Only your team sees the note. The account that sent this enquiry sees that its review has started. Nothing is emailed to the client."],
  ] as const)("says who learns that a review has started, for an enquiry from %s", async (_from, userId, hint, consequence) => {
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(3), userId }], {}));
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    expect(screen.getByText(hint)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Start review with a note" }));
    expect(within(screen.getByRole("group", { name: "Start reviewing Client 3’s enquiry?" })).getByText(consequence)).toBeDefined();
  });

  // A read landing while the confirmation is open (a colleague declined it)
  // does not change what the person decided from: the move says the status
  // they saw, so the server refuses it rather than deciding again.
  it("sends the status the confirmation was opened from, whatever a read shows meanwhile", async () => {
    const enquiryInReview = reviewing();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiryInReview], {}));
    const read = deferred<Enquiry>();
    mocks.getEnquiry.mockReturnValue(read.promise);
    mocks.transitionEnquiry.mockRejectedValue(new ApiError(409, "The enquiry changed after this screen read it.", "ENQUIRY_STATUS_CHANGED"));
    render(<EnquiriesView initialSelectedId={enquiryInReview.id} />);

    fireEvent.click(await screen.findByRole("button", { name: "Approve…" }));
    const confirm = screen.getByRole("group", { name: "Approve Client 5’s enquiry?" });
    await act(async () => { read.resolve({ ...enquiryInReview, state: "rejected" }); await read.promise; });
    await waitFor(() => { expect(document.querySelector(".enq-panel .enq-chip")?.textContent).toBe("Declined"); });
    fireEvent.click(within(confirm).getByRole("button", { name: "Approve and email" }));

    await waitFor(() => {
      expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-5", "approved", undefined, "under_review");
    });
  });

  it("says a decline note reaches the client, cancels on Escape and closes on a second", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([reviewing()], {}));
    render(<EnquiriesView />);

    fireEvent.click(await screen.findByRole("button", { name: /^Client 5,/u }));
    fireEvent.click(screen.getByRole("button", { name: "Decline…" }));
    const confirm = screen.getByRole("group", { name: "Decline Client 5’s enquiry?" });
    expect(within(confirm).getByText(/^Declining emails priya@lumen\.example/u)).toBeDefined();
    const note = within(confirm).getByRole("textbox", {
      name: "Note to the client (optional, shown in the email as “Note from the events team”)",
    });

    fireEvent.keyDown(note, { key: "Escape" });
    expect(screen.queryByRole("group", { name: /^Decline/u })).toBeNull();
    expect(mocks.transitionEnquiry).not.toHaveBeenCalled();
    expect(activeElement()).toBe(screen.getByRole("button", { name: "Decline…" }));

    fireEvent.keyDown(screen.getByRole("button", { name: "Decline…" }), { key: "Escape" });
    expect(screen.queryByRole("heading", { name: "Client 5", level: 2 })).toBeNull();
    expect(activeElement()).toBe(row("Client 5"));
  });

  it("sends an empty note as none", async () => {
    const enquiryInReview = reviewing();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiryInReview], {}));
    mocks.transitionEnquiry.mockResolvedValue({ ...enquiryInReview, state: "rejected" });
    render(<EnquiriesView />);

    fireEvent.click(await screen.findByRole("button", { name: /^Client 5,/u }));
    fireEvent.click(screen.getByRole("button", { name: "Decline…" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Decline and email" }));

    await waitFor(() => { expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-5", "rejected", undefined, "under_review"); });
    expect(await screen.findByText("Declined. There is nothing more to do here.")).toBeDefined();
  });

  it("starts a review with a note when asked for one", async () => {
    const fresh = enquiry(3);
    mocks.listEnquiryPage.mockResolvedValue(page([fresh], {}));
    mocks.transitionEnquiry.mockResolvedValue({ ...fresh, state: "under_review" });
    render(<EnquiriesView />);

    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    fireEvent.click(screen.getByRole("button", { name: "Start review with a note" }));
    const confirm = screen.getByRole("group", { name: "Start reviewing Client 3’s enquiry?" });
    fireEvent.change(within(confirm).getByRole("textbox"), { target: { value: "Called; AV list to follow." } });
    fireEvent.click(within(confirm).getByRole("button", { name: "Start review" }));

    await waitFor(() => {
      expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-3", "under_review", "Called; AV list to follow.", "submitted");
    });
  });

  // Moved on before this was sent (422), or while it was on its way (409).
  it.each([
    [422, "INVALID_TRANSITION"],
    [409, "ENQUIRY_STATUS_CHANGED"],
  ] as const)("shows where an enquiry is when someone else already moved it on (%i %s)", async (status, code) => {
    const enquiryInReview = reviewing();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiryInReview], {}));
    mocks.transitionEnquiry.mockRejectedValue(new ApiError(status, "Cannot transition", code));
    mocks.getEnquiry.mockResolvedValue({ ...enquiryInReview, state: "approved" });
    render(<EnquiriesView />);

    fireEvent.click(await screen.findByRole("button", { name: /^Client 5,/u }));
    fireEvent.click(screen.getByRole("button", { name: "Decline…" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline and email" }));

    expect((await screen.findByRole("alert")).textContent).toBe("This enquiry had already moved on. It is approved now.");
    expect(document.querySelector(".enq-panel .enq-chip")?.textContent).toBe("Approved");
    expect(screen.queryByRole("button", { name: "Decline…" })).toBeNull();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("keeps the enquiry open with a way to try again when a change fails", async () => {
    const saving = deferred<Enquiry>();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3)], {}));
    mocks.transitionEnquiry.mockReturnValue(saving.promise);
    render(<EnquiriesView />);

    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    const working = screen.getByRole("button", { name: "Starting review…" });
    expect(working.hasAttribute("disabled")).toBe(true);
    expect(working.getAttribute("aria-busy")).toBe("true");
    expect(working.querySelector("svg[data-activity-indicator]")).not.toBeNull();

    await act(async () => { saving.reject(new ApiError(403, "Not allowed", "FORBIDDEN")); await saving.promise.catch(() => undefined); });
    expect(screen.getByRole("alert").textContent).toBe("The status could not be changed. Try again.");
    expect(screen.getByRole("button", { name: "Start review" }).hasAttribute("disabled")).toBe(false);
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("mounts the enquiry summary draft only once it is asked for, and leaves proposal wording to the proposal", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3)], {}));
    render(<EnquiriesView canDraftWithAI />);

    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    expect(screen.queryByText("AI draft")).toBeNull();
    const drafts = screen.getByText("Draft with AI").closest("details");
    if (drafts === null) throw new Error("Expected the drafting disclosure");
    drafts.open = true;
    fireEvent(drafts, new Event("toggle"));
    expect(screen.getAllByText("AI draft").map((panel) => panel.getAttribute("data-use-case"))).toEqual(["enquiry_summary"]);
  });

  it("keeps the summary that was asked for while its section is closed, also one that comes meanwhile, and shows it with no other enquiry", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3), enquiry(4)], {}));
    let answered: (draft: { readonly body: string }) => void = () => undefined;
    const post = vi.spyOn(api, "post").mockReturnValue(new Promise((resolve) => { answered = resolve; }));
    onTestFinished(() => { post.mockRestore(); });
    render(<EnquiriesView canDraftWithAI />);
    const section = (open?: boolean): HTMLDetailsElement => {
      const drafts = screen.getByText("Draft with AI").closest("details");
      if (drafts === null) throw new Error("Expected the drafting disclosure");
      if (open !== undefined) { drafts.open = open; fireEvent(drafts, new Event("toggle")); }
      return drafts;
    };
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    section(true);
    fireEvent.click(screen.getByRole("button", { name: "Ask for the draft" }));
    section(false);
    await act(async () => { answered({ body: "A wedding for eighty in June." }); await Promise.resolve(); });
    expect(section(true).textContent).toContain("A wedding for eighty in June.");
    section(false);
    expect(section(true).textContent).toContain("A wedding for eighty in June.");
    expect(post.mock.calls.map(([path]) => path)).toEqual(["/enquiries/enquiry-3/summary-draft"]);

    fireEvent.click(screen.getByRole("button", { name: "Back to enquiries" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Client 4,/u }));
    expect(section().textContent).not.toContain("A wedding for eighty");
    expect(section(true).textContent).not.toContain("A wedding for eighty");
  });

  it("says of a summary that it is the older one once the enquiry has gone on, and says it no more of a new one", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3)], {}));
    const post = vi.spyOn(api, "post").mockResolvedValue({ body: "New, for eighty." });
    onTestFinished(() => { post.mockRestore(); });
    render(<EnquiriesView canDraftWithAI />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    const drafts = screen.getByText("Draft with AI").closest("details");
    if (drafts === null) throw new Error("Expected the drafting disclosure");
    drafts.open = true;
    fireEvent(drafts, new Event("toggle"));
    fireEvent.click(screen.getByRole("button", { name: "Ask for the draft" }));
    await within(drafts).findByText("New, for eighty.");
    expect(drafts.textContent).not.toContain("has changed since");

    mocks.transitionEnquiry.mockResolvedValue({ ...enquiry(3), state: "under_review" });
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    await waitFor(() => { expect(drafts.textContent).toContain("This enquiry has changed since the summary was drawn."); });
    expect(drafts.textContent).toContain("New, for eighty.");
    fireEvent.click(screen.getByRole("button", { name: "Ask for the draft" }));
    await waitFor(() => { expect(drafts.textContent).not.toContain("has changed since"); });
  });

  it.each([["a logged call", "phone", 1], ["an enquiry from the website", "public_form", 0]])("says whether a note of a call is left out of the AI's reading: %s", async (_what, source, told) => {
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(4), source, message: "Rang about June" }], {}));
    render(<EnquiriesView canDraftWithAI />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 4,/u }));
    const drafts = screen.getByText("Draft with AI").closest("details");
    if (drafts === null) throw new Error("Expected the drafting disclosure");
    drafts.open = true;
    fireEvent(drafts, new Event("toggle"));
    expect(await screen.findByRole("button", { name: "Ask for the draft" })).not.toBeNull();
    expect(screen.queryAllByText(/note of the call is not sent to AI/u)).toHaveLength(told);
  });

  // Release audit ai-1: the summary's context was built here and sent as it
  // was, the guest's name, email address and message word for word. The
  // server now builds it from the enquiry it holds; only the id goes, in the path.
  it("asks for the enquiry summary by the enquiry's id alone, sending no email address, name or message", async () => {
    const asked = { ...enquiry(3), guestEmail: "jane@example.com", guestPhone: "07700 900123", guestName: "Jane Doe",
      message: "Jane Doe, jane@example.com, call me on 07700 900123" };
    mocks.listEnquiryPage.mockResolvedValue(page([asked], {}));
    const post = vi.spyOn(api, "post").mockRejectedValue(new Error("not answered in this test"));
    try {
      render(<EnquiriesView canDraftWithAI />);
      fireEvent.click(await screen.findByRole("button", { name: /^Jane Doe,/u }));
      const drafts = screen.getByText("Draft with AI").closest("details");
      if (drafts === null) throw new Error("Expected the drafting disclosure");
      drafts.open = true;
      fireEvent(drafts, new Event("toggle"));
      fireEvent.click(screen.getByRole("button", { name: "Ask for the draft" }));
      await waitFor(() => { expect(post).toHaveBeenCalledTimes(1); });
      const [path, body] = post.mock.calls[0] ?? [];
      expect(path).toBe("/enquiries/enquiry-3/summary-draft");
      expect(body).toEqual({});
      expect(JSON.stringify(body)).not.toMatch(/email|enquiryId|jane@example\.com|07700|Jane Doe/u);
      expect(post.mock.calls.some(([to]) => to === "/ai/drafts")).toBe(false);
    } finally {
      post.mockRestore();
    }
  });

  it("offers no AI summary of an enquiry at a venue the person does not work at", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3)], {}));
    mocks.workVenueId.mockReturnValue("venue-2");
    try {
      render(<EnquiriesView canDraftWithAI />);
      fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
      expect(await screen.findByRole("heading", { name: "Client 3" })).toBeTruthy();
      expect(screen.queryByText("Draft with AI")).toBeNull();
    } finally {
      mocks.workVenueId.mockReturnValue("venue-1");
    }
  });

  it("offers AI drafting only where a provider is configured", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3)], {}));
    for (const answer of [false, undefined]) {
      mocks.aiDraftsAvailable.mockReturnValue(answer);
      render(<EnquiriesView canDraftWithAI />);
      fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
      expect(await screen.findByRole("heading", { name: "Client 3" })).toBeTruthy();
      expect(screen.queryByText("Draft with AI")).toBeNull();
      cleanup();
    }
  });

  // T-656: the general AI drafts are the venue team's, charged to its AI
  // allowance; POST /ai/drafts refuses anyone else, so a planner reading their
  // own enquiry is not offered one.
  it("offers an AI summary only to the venue's own team, never to a planner reading their own enquiry", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3)], {}));
    // As the dashboard renders it for a planner: the flag is not given.
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    expect(await screen.findByRole("heading", { name: "Client 3" })).toBeTruthy();
    expect(screen.queryByText("Draft with AI")).toBeNull();
    expect(screen.queryByText("AI draft")).toBeNull();
    cleanup();

    render(<EnquiriesView canDraftWithAI />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    expect(await screen.findByText("Draft with AI")).toBeTruthy();
  });

  it("names the room from the venue's rooms, read once, and says when it is not known", async () => {
    const calls = controlPages();
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    await settle(calls[0], page(serverList(25), { offset: 0, limit: 20 }));
    await waitFor(() => { expect(listedRows()[0]?.textContent).toContain("Grand Hall"); });

    fireEvent.click(screen.getByRole("button", { name: "Show 5 more" }));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    await settle(calls[1], page(serverList(25), { offset: 15, limit: 25 }));
    expect(mocks.getVenue).toHaveBeenCalledTimes(1);
    expect(mocks.getVenue).toHaveBeenCalledWith("venue-1", expect.any(AbortSignal));

    cleanup();
    mocks.getVenue.mockResolvedValue({ ...venue("trades-hall"), spaces: [] });
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3)], {}));
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    expect(await screen.findByText("Not known")).toBeDefined();
  });

  // T-1096: the venue was asked once, so an enquiry stood without its room,
  // its photograph and the room's figure until the page was loaded again.
  it("says that the rooms could not be read, and names the room as soon as they can be", async () => {
    mocks.getVenue.mockRejectedValueOnce(new Error("Unavailable"));
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(3, "under_review"), preferredDate: "2027-05-14" }, enquiry(2)], {}));
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    const panel = screen.getByRole("region", { name: /Client 3/u });
    expect(await within(panel).findByText("Could not be read")).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Approve…" }));
    const consequence = (room: string): string =>
      `Approving emails client3@example.com to say you would like to take the enquiry for ${room} on Friday 14 May 2027 further, `
      + "or, if the Diary has a booking of theirs confirmed, that they are booked. It does not book or hold a date.";
    expect(within(panel).getByText(consequence("their chosen room"))).toBeDefined();

    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await within(panel).findByText("Grand Hall")).toBeDefined();
    expect(within(panel).queryByText("Could not be read")).toBeNull();
    // An open question keeps the words it was asked with; asked again, it names the room.
    expect(within(panel).getByText(consequence("their chosen room"))).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Approve…" }));
    expect(within(panel).getByText(consequence("the Grand Hall"))).toBeDefined();
    expect(mocks.getVenue).toHaveBeenCalledTimes(2);
    // Its photograph would push "Approve and email" down as somebody reaches for it: the next enquiry opens with one.
    expect(document.querySelector(".enq-room-photo img")).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(panel, { key: "j" });
    await screen.findByRole("region", { name: /Client 2/u });
    expect(document.querySelector(".enq-room-photo img")).not.toBeNull();
  });

  it("gives an open panel its photograph in the first second, and none after it", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3), enquiry(2)], {}));
    const photographs = (): number => document.querySelectorAll(".enq-room-photo img").length;
    for (const [after, shown] of [[999, 1], [1_000, 0]] as const) {
      const rooms = deferred<VenueDetail>();
      mocks.getVenue.mockReturnValueOnce(rooms.promise);
      render(<EnquiriesView />);
      await pass(0);
      fireEvent.click(row("Client 3"));
      await pass(after);
      expect(photographs()).toBe(0);
      await act(async () => { rooms.resolve(venue("trades-hall")); await rooms.promise; });
      expect(document.querySelector(".enq-facts__room")?.textContent).toBe("Grand Hall");
      expect(photographs(), `read after ${String(after)} ms`).toBe(shown);
      // The next enquiry opens with its own.
      fireEvent.keyDown(screen.getByRole("region", { name: /Client 3/u }), { key: "j" });
      await pass(0);
      expect(screen.getByRole("region", { name: /Client 2/u })).toBeDefined();
      expect(photographs()).toBe(1);
      cleanup();
    }
  });

  it("pictures the requested room only with the venue's own photographs", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3)], {}));
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    await waitFor(() => { expect(document.querySelector(".enq-room-photo img")).not.toBeNull(); });
    const photo = document.querySelector(".enq-room-photo img");
    expect(photo?.getAttribute("src")).toBe("/images/venue/ladder/grand-hall-room-768.webp");
    expect(photo?.getAttribute("srcset")).toContain("grand-hall-room-1535.webp 1535w");
    expect(photo?.getAttribute("alt")).toBe("");

    cleanup();
    // Another venue's Grand Hall is not Trades Hall's.
    mocks.getVenue.mockResolvedValue(venue("another-venue"));
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    expect(await screen.findByText("Grand Hall")).toBeDefined();
    expect(document.querySelector(".enq-room-photo")).toBeNull();
  });

  // Roadmap N6: an enquiry from the venue's own pages names no room, but is
  // filed under the venue's first. The desk never presents that room as the
  // guest's choice, quotes the guest's own words and says where it came from.
  it("names and pictures no room for a guest who chose none, and says where the enquiry came from", async () => {
    const roomless: Enquiry = { ...enquiry(3), roomChosen: false, source: "walkthrough", message: "Is Saturday 14 May free?" };
    const chosen: Enquiry = { ...enquiry(2), roomChosen: true, source: "planner" };
    mocks.listEnquiryPage.mockResolvedValue(page([roomless, chosen], {}));
    render(<EnquiriesView />);
    // The rooms are read: the planner's enquiry names the room it chose.
    await waitFor(() => { expect(screen.getByRole("button", { name: /^Client 2,/u }).textContent).toContain("Grand Hall"); });
    const listed = screen.getByRole("button", { name: /^Client 3,/u });
    expect(listed.textContent).not.toContain("Grand Hall");
    expect(listed.getAttribute("aria-label")).not.toContain("Grand Hall");
    expect(listed.textContent).toContain("“Is Saturday 14 May free?”");

    fireEvent.click(listed);
    expect(await screen.findByText("Not chosen")).toBeDefined();
    expect(screen.getByText("From the walkthrough").className).toBe("enq-source");
    expect(document.querySelector(".enq-room-photo")).toBeNull();
    expect(within(screen.getByRole("region", { name: /Client 3/u })).queryByText("Grand Hall")).toBeNull();
  });

  it("reads the occasion a form sent as words, in the list and the panel", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(3), eventType: "corporate", estimatedGuests: 80 }], {}));
    render(<EnquiriesView />);
    const listed = await screen.findByRole("button", { name: /^Client 3,/u });
    expect(listed.textContent).toContain("Corporate event · 80 guests");
    expect(listed.textContent).not.toContain("corporate ·");
    fireEvent.click(listed);
    expect(await screen.findByText(/^Corporate event · received /u)).toBeDefined();
  });

  it("shows no source where it is not known", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(3), source: null, roomChosen: true }], {}));
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    expect(await screen.findByText("Grand Hall")).toBeDefined();
    expect(document.querySelector(".enq-source")).toBeNull();
  });

  it("offers the longest-waiting roomless enquiry without its filed room's name or photograph", async () => {
    wideDesk();
    const oldest: Enquiry = { ...enquiry(4), roomChosen: false, source: "website", createdAt: "2026-09-18T07:55:00.000Z" };
    mocks.countEnquiryStages.mockResolvedValue(stageCounts({ submitted: 1 }, oldest));
    mocks.listEnquiryPage.mockResolvedValue(page([oldest], {}));
    render(<EnquiriesView />);
    const overview = await screen.findByRole("complementary", { name: "Desk overview" });
    expect(await within(overview).findByText(/Date to be confirmed/u)).toBeDefined();
    await waitFor(() => { expect(mocks.getVenue).toHaveBeenCalledWith("venue-1", expect.any(AbortSignal)); });
    expect(within(overview).queryByText(/Grand Hall/u)).toBeNull();
    expect(overview.querySelector(".enq-room-photo")).toBeNull();
  });

  // Roadmap N6: a date is held in the Diary itself, which opens on the week
  // asked for with the hold's drawer open. The link lives with the Diary's
  // answer, In the Diary, and follows the drawer's own rule.
  it("offers a hold in the Diary on the date asked for while the enquiry is still going", async () => {
    mocks.getCalendar.mockResolvedValue(dayRead());
    mocks.listEnquiryBookings.mockResolvedValue([]);
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(3, "approved"), preferredDate: "2027-05-14", eventType: "wedding" }], {}));
    const first = render(<MemoryRouter><EnquiriesView canHoldDate diaryVenueId="venue-1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    const inTheDiary = await screen.findByRole("region", { name: "In the Diary" });
    const hold = within(inTheDiary).getByRole("link", { name: "Hold a date in the Diary" });
    expect(hold.getAttribute("href")).toBe("/diary?date=2027-05-14&enquiry=enquiry-3");
    expect(within(inTheDiary).getByRole("link", { name: "Open this day in the Diary" }).getAttribute("href"))
      .toBe("/diary?date=2027-05-14&goto=2027-05-14");
    first.unmount();

    for (const state of ["rejected", "withdrawn"]) {
      mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(4, state), preferredDate: "2027-05-14" }], {}));
      const closed = render(<MemoryRouter><EnquiriesView canHoldDate diaryVenueId="venue-1" /></MemoryRouter>);
      fireEvent.click(await screen.findByRole("button", { name: /^Client 4,/u }));
      await screen.findByRole("region", { name: /Client 4/u });
      expect(screen.queryByRole("link", { name: "Hold a date in the Diary" }), state).toBeNull();
      closed.unmount();
    }
  });

  it("offers no hold to someone who does not write the Diary, or for another venue's enquiry", async () => {
    mocks.getCalendar.mockResolvedValue(dayRead());
    mocks.listEnquiryBookings.mockResolvedValue([]);
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(3), preferredDate: "2027-05-14" }], {}));
    const reader = render(<MemoryRouter><EnquiriesView canCreateOpportunity diaryVenueId="venue-1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    await screen.findByRole("region", { name: "In the Diary" });
    expect(screen.getByTestId("create-opportunity-from-enquiry")).toBeDefined();
    expect(screen.queryByRole("link", { name: "Hold a date in the Diary" })).toBeNull();
    reader.unmount();

    render(<MemoryRouter><EnquiriesView canHoldDate diaryVenueId="venue-2" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    await screen.findByRole("region", { name: /Client 3/u });
    expect(screen.queryByRole("link", { name: "Hold a date in the Diary" })).toBeNull();
  });
});

// Where the enquiry stands in the Diary (T-635, roadmap Tier A #4): read for
// a reader of the enquiry's own venue's Diary, said once, and said again by
// Approve before the client is emailed.
describe("EnquiriesView in the Diary", () => {
  function wedding(overrides: Partial<Enquiry> = {}): Enquiry {
    return {
      ...enquiry(7, "under_review"), name: "Elaine Fraser", guestEmail: "elaine@fraser.example", preferredDate: "2027-05-14",
      eventType: "wedding", estimatedGuests: 140, roomChosen: true, ...overrides,
    };
  }
  const fact = (): string | null | undefined => document.querySelector(".enq-facts__diary dd")?.textContent;

  async function openWedding(props: { readonly diaryVenueId: string } = { diaryVenueId: "venue-1" }): Promise<void> {
    mocks.listEnquiryPage.mockResolvedValue(page([wedding()], {}));
    render(<MemoryRouter><EnquiriesView diaryVenueId={props.diaryVenueId} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Elaine Fraser,/u }));
  }

  it("says where the enquiry stands once the day is read, room by room, and says it once", async () => {
    mocks.getCalendar.mockResolvedValue(dayRead());
    mocks.listEnquiryBookings.mockResolvedValue([]);
    await openWedding();
    await waitFor(() => { expect(fact()).toBe("Free"); });
    expect(mocks.getCalendar).toHaveBeenCalledWith("venue-1", "2027-05-13T23:00:00.000Z", "2027-05-14T23:00:00.000Z", expect.any(AbortSignal));
    expect(mocks.listEnquiryBookings).toHaveBeenCalledWith("enquiry-7", expect.any(AbortSignal));
    expect(await screen.findByText("In the Diary: Free.")).toBeDefined();
    const inTheDiary = screen.getByRole("region", { name: "In the Diary" });
    expect(within(inTheDiary).getByText("asked for")).toBeDefined();
    expect(within(inTheDiary).getByText("seats 180 for dinner")).toBeDefined();
  });

  it("leads with the enquiry's own hold, and Approve says the Diary holds the room for it", async () => {
    const hold = dayEntry("00000000-0000-4000-9000-000000000002", {
      kind: "hold", state: "hold", rank: 1, title: "Fraser wedding", decisionAt: "2026-12-01T12:00:00.000Z",
    });
    mocks.getCalendar.mockResolvedValue(dayRead([hold]));
    mocks.listEnquiryBookings.mockResolvedValue([ownBooking(hold, "enquiry-7")]);
    await openWedding();
    await waitFor(() => { expect(fact()).toBe("1st option for this enquiry, decides Tue 1 Dec"); });
    expect(within(screen.getByRole("region", { name: "In the Diary" })).getByText("For this enquiry")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    const confirm = screen.getByRole("group", { name: "Approve Elaine Fraser’s enquiry?" });
    const said = "The Diary holds the Grand Hall for this enquiry: 1st option, decides Tue 1 Dec.";
    expect(await within(confirm).findByText(said)).toBeDefined();
    // Both sentences are read with the button that sends the email.
    const send = within(confirm).getByRole("button", { name: "Approve and email" });
    const described = (send.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual([
      "Approving emails elaine@fraser.example to say you would like to take the enquiry for the Grand Hall on Friday 14 May 2027 further. It does not book or hold a date.",
      said,
    ]);
  });

  // The office confirmed the booking before anybody decided the enquiry: what goes is that they are booked.
  it("says before an approval that the email tells them they are booked, once their booking is confirmed", async () => {
    const ink = dayEntry("00000000-0000-4000-9000-000000000005", { title: "Fraser wedding" });
    mocks.getCalendar.mockResolvedValue(dayRead([ink]));
    mocks.listEnquiryBookings.mockResolvedValue([ownBooking(ink, "enquiry-7")]);
    await openWedding();
    await waitFor(() => { expect(fact()).toContain("Confirmed"); });
    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    const confirm = screen.getByRole("group", { name: "Approve Elaine Fraser’s enquiry?" });
    expect(within(confirm).getByText("Approving emails elaine@fraser.example that they are booked: the Grand Hall on Fri 14 May 2027.")).toBeDefined();
    expect(confirm.textContent).not.toContain("does not book");
  });

  // The email is written from what the Diary has when it goes, so while that is not read here neither letter is promised.
  it("says before an approval that the email may be that they are booked, while the Diary cannot be read", async () => {
    mocks.getCalendar.mockRejectedValue(new Error("offline"));
    mocks.listEnquiryBookings.mockRejectedValue(new Error("offline"));
    await openWedding();
    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    const confirm = screen.getByRole("group", { name: "Approve Elaine Fraser’s enquiry?" });
    expect(await within(confirm).findByText("Approving emails elaine@fraser.example to say you would like to take the enquiry for the Grand Hall on Friday 14 May 2027 further, "
      + "or, if the Diary has a booking of theirs confirmed, that they are booked. It does not book or hold a date.")).toBeDefined();
  });

  it("offers an approved enquiry whose booking is confirmed no filled step, and says of what they are booked", async () => {
    const ink = dayEntry("00000000-0000-4000-9000-000000000006", { title: "Fraser wedding" });
    mocks.getCalendar.mockResolvedValue(dayRead([ink]));
    mocks.listEnquiryBookings.mockResolvedValue([ownBooking(ink, "enquiry-7")]);
    mocks.listEnquiryPage.mockResolvedValue(page([wedding({ state: "approved" })], {}));
    render(<MemoryRouter><EnquiriesView canCreateOpportunity diaryVenueId="venue-1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Elaine Fraser,/u }));
    expect(await screen.findByText("Approved, and booked: the Grand Hall on Fri 14 May 2027.")).toBeDefined();
    const create = screen.getByTestId("create-opportunity-from-enquiry");
    expect(create.className).toBe("enq-quiet");
    expect(document.querySelector(".enq-panel .enq-cta")).toBeNull();
  });

  it("reads the day again when Approve is pressed, and changes Approve's sentence at most once", async () => {
    mocks.getCalendar
      .mockResolvedValueOnce(dayRead())
      .mockResolvedValueOnce(dayRead([dayEntry("00000000-0000-4000-9000-000000000003")]))
      .mockResolvedValue(dayRead());
    mocks.listEnquiryBookings.mockResolvedValue([]);
    await openWedding();
    await waitFor(() => { expect(fact()).toBe("Free"); });

    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    const confirm = screen.getByRole("group", { name: "Approve Elaine Fraser’s enquiry?" });
    // What was kept, at once; then what the Diary says now.
    expect(within(confirm).getByText("The Grand Hall is free that day. Nothing holds it for this enquiry yet.")).toBeDefined();
    const taken = "That day the Diary has the Grand Hall: Confirmed, Law Society dinner, 12:00–23:00. The email does not mention it.";
    expect(await within(confirm).findByText(taken)).toBeDefined();
    expect(mocks.getCalendar).toHaveBeenCalledTimes(2);

    // A later read changes the fact, never the sentence the confirmation settled on.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(fact()).toBe("Free"); });
    expect(mocks.getCalendar).toHaveBeenCalledTimes(3);
    expect(within(confirm).getByText(taken)).toBeDefined();
  });

  it("says that the Diary could not be read when the read that Approve asks for fails, until a later one mends it", async () => {
    mocks.getCalendar
      .mockResolvedValueOnce(dayRead())
      .mockRejectedValueOnce(new ApiError(500, "Down", "INTERNAL"))
      .mockResolvedValue(dayRead([dayEntry("00000000-0000-4000-9000-000000000006")]));
    mocks.listEnquiryBookings.mockResolvedValue([]);
    await openWedding();
    await waitFor(() => { expect(fact()).toBe("Free"); });

    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    const confirm = screen.getByRole("group", { name: "Approve Elaine Fraser’s enquiry?" });
    // What was kept from before does not stand as if it had been read just now.
    expect(await within(confirm).findByText("The Diary could not be read, so this does not say whether the Grand Hall is free.")).toBeDefined();
    expect(within(confirm).queryByText(/is free that day/u)).toBeNull();

    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    const taken = "That day the Diary has the Grand Hall: Confirmed, Law Society dinner, 12:00–23:00. The email does not mention it.";
    expect(await within(confirm).findByText(taken)).toBeDefined();
  });

  // T-1096: "The Grand Hall is free that day" with nothing about its size,
  // for 200 guests in a room that seats 180, because one reading had failed.
  it("says that it cannot tell yet whether the room is large enough, and takes the figure in when the rooms are read", async () => {
    mocks.getVenue.mockRejectedValueOnce(new Error("Unavailable")).mockRejectedValueOnce(new Error("Unavailable"));
    const theDay = deferred<CalendarResponse>();
    mocks.getCalendar.mockReturnValueOnce(theDay.promise).mockResolvedValueOnce(dayRead())
      .mockRejectedValueOnce(new ApiError(500, "Down", "INTERNAL"));
    mocks.listEnquiryBookings.mockResolvedValue([]);
    mocks.listEnquiryPage.mockResolvedValue(page([wedding({ estimatedGuests: 200 })], {}));
    render(<MemoryRouter><EnquiriesView diaryVenueId="venue-1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Elaine Fraser,/u }));
    await waitFor(() => { expect(mocks.getCalendar).toHaveBeenCalledTimes(1); });
    // The Diary names the room while the venue does not, and is still being read.
    expect(screen.queryByText("Could not be read")).toBeNull();
    await act(async () => { theDay.resolve(dayRead()); await theDay.promise; });
    await waitFor(() => { expect(fact()).toBe("Free · cannot tell yet whether it seats 200 for dinner"); });
    expect(document.querySelector(".enq-facts__room")?.textContent).toBe("Grand Hall");
    const inTheDiary = screen.getByRole("region", { name: "In the Diary" });
    const unread = "How many each room holds could not be read yet. This page asks again by itself.";
    expect(within(inTheDiary).getByText(unread)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    const confirm = screen.getByRole("group", { name: "Approve Elaine Fraser’s enquiry?" });
    const unsure = "The Grand Hall is free that day. This page cannot tell yet whether it seats 200 for dinner. Nothing holds it for this enquiry yet.";
    expect(within(confirm).getByText(unsure)).toBeDefined();
    // The read that Approve asks for lands; the sentence is not settled by it.
    await waitFor(() => { expect(mocks.getCalendar).toHaveBeenCalledTimes(2); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(within(confirm).getByText(unsure)).toBeDefined();
    // Back on the page both are asked for again, and neither can be read: that
    // takes nothing back of what Approve's own read has found.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(await within(inTheDiary).findByRole("button", { name: "Try again" })).toBeDefined();
    expect(within(confirm).getByText(unsure)).toBeDefined();
    expect(mocks.getVenue).toHaveBeenCalledTimes(2);

    act(() => { window.dispatchEvent(new Event("online")); });
    const settled = "The Grand Hall is free that day and seats 180 for dinner. Nothing holds it for this enquiry yet.";
    expect(await within(confirm).findByText(settled)).toBeDefined();
    expect(fact()).toBe("Free · seats 180 for dinner");
    expect(within(inTheDiary).getByText("seats 180 for dinner")).toBeDefined();
    expect(within(inTheDiary).queryByText(unread)).toBeNull();
    // The line keeps its place: nothing below it moves.
    expect(within(inTheDiary).getByText("How many each room holds has been read now.")).toBeDefined();
    // Said again, because the answer has changed.
    expect(screen.getByText("In the Diary: Free · seats 180 for dinner.")).toBeDefined();

    // Settled now: a later read changes the fact, never the sentence.
    mocks.getCalendar.mockResolvedValue(dayRead([dayEntry("00000000-0000-4000-9000-000000000004")]));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(fact()).toBe("Confirmed, Law Society dinner, 12:00–23:00"); });
    expect(within(confirm).getByText(settled)).toBeDefined();
  });

  it("says that the room could not be read when the Diary cannot name it either", async () => {
    mocks.getVenue.mockRejectedValueOnce(new Error("Unavailable"));
    const theDay = deferred<CalendarResponse>();
    mocks.getCalendar.mockReturnValueOnce(theDay.promise).mockReturnValueOnce(new Promise<CalendarResponse>(() => undefined));
    mocks.listEnquiryBookings.mockResolvedValue([]);
    await openWedding();
    const room = (): string | null | undefined => document.querySelector(".enq-facts > div:nth-child(3) dd")?.textContent;
    await waitFor(() => { expect(mocks.getCalendar).toHaveBeenCalledTimes(1); });
    // The Diary may still name it.
    expect(room()).toBe("Reading…");
    await act(async () => { theDay.reject(new ApiError(500, "Down", "INTERNAL")); await theDay.promise.catch(() => undefined); });
    await waitFor(() => { expect(fact()).toBe("The Diary could not be read for that day."); });
    expect(room()).toBe("Could not be read");
    // Asked for again, with an answer that never comes: what was said stands.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(mocks.getCalendar).toHaveBeenCalledTimes(2); });
    expect(room()).toBe("Could not be read");
  });

  it("does not call the room free before the venue's rooms have been read or given up", async () => {
    const rooms = deferred<VenueDetail>();
    mocks.getVenue.mockReturnValueOnce(rooms.promise);
    mocks.getCalendar.mockResolvedValueOnce(dayRead()).mockResolvedValueOnce(dayRead([dayEntry("00000000-0000-4000-9000-000000000005")]))
      .mockResolvedValue(dayRead());
    mocks.listEnquiryBookings.mockResolvedValue([]);
    mocks.listEnquiryPage.mockResolvedValue(page([wedding({ estimatedGuests: 200 })], {}));
    render(<MemoryRouter><EnquiriesView diaryVenueId="venue-1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Elaine Fraser,/u }));
    const waiting = "Reading the venue’s rooms…";
    await waitFor(() => { expect(fact()).toBe(waiting); });
    const inTheDiary = screen.getByRole("region", { name: "In the Diary" });
    expect(within(inTheDiary).queryByText("Grand Hall")).toBeNull();
    // A room that is taken is said at once, whatever it holds. The list still waits for its figures.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(fact()).toBe("Confirmed, Law Society dinner, 12:00–23:00"); });
    expect(within(inTheDiary).queryByText("Grand Hall")).toBeNull();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(fact()).toBe(waiting); });
    await act(async () => { rooms.resolve(venue("trades-hall")); await rooms.promise; });
    expect(fact()).toBe("Free · seats 180 for dinner");
    expect(within(inTheDiary).getByText("Grand Hall")).toBeDefined();
    expect(within(inTheDiary).getByText("seats 180 for dinner")).toBeDefined();
  });

  it("gives up rooms that never come after five seconds, says what it cannot tell, and asks anew", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mocks.getVenue.mockReturnValueOnce(new Promise<VenueDetail>(() => undefined));
    mocks.getCalendar.mockResolvedValue(dayRead());
    mocks.listEnquiryBookings.mockResolvedValue([]);
    mocks.listEnquiryPage.mockResolvedValue(page([wedding({ estimatedGuests: 200 })], {}));
    render(<MemoryRouter><EnquiriesView diaryVenueId="venue-1" /></MemoryRouter>);
    await pass(0);
    fireEvent.click(row("Elaine Fraser"));
    await pass(250);
    expect(fact()).toBe("Reading the venue’s rooms…");
    await pass(4_749);
    expect(fact()).toBe("Reading the venue’s rooms…");
    await pass(1);
    expect(fact()).toBe("Free · cannot tell yet whether it seats 200 for dinner");
    expect(screen.getByText("In the Diary: Free · cannot tell yet whether it seats 200 for dinner.")).toBeDefined();

    // The question is on a line that has died: it is let go, and asked anew.
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(fact()).toBe("Free · seats 180 for dinner");
    expect(screen.getByText("In the Diary: Free · seats 180 for dinner.")).toBeDefined();
    expect(mocks.getVenue).toHaveBeenCalledTimes(2);
    expect(mocks.getVenue.mock.calls.map((call) => (call[1] as AbortSignal).aborted)).toEqual([true, false]);
  });

  it("says the answer when the rooms change one that was kept from before, though the day cannot be read again", async () => {
    mocks.getVenue.mockRejectedValueOnce(new Error("Unavailable"));
    mocks.getCalendar.mockResolvedValueOnce(dayRead()).mockRejectedValueOnce(new ApiError(500, "Down", "INTERNAL"));
    mocks.listEnquiryBookings.mockResolvedValue([]);
    mocks.listEnquiryPage.mockResolvedValue(page([wedding({ estimatedGuests: 200 })], {}));
    render(<MemoryRouter><EnquiriesView diaryVenueId="venue-1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Elaine Fraser,/u }));
    const unsure = "Free · cannot tell yet whether it seats 200 for dinner";
    expect(await screen.findByText(`In the Diary: ${unsure}.`)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Back to enquiries" }));

    vi.setSystemTime(NOW + 60_000);
    fireEvent.click(await screen.findByRole("button", { name: /^Elaine Fraser,/u }));
    expect(fact()).toBe(unsure);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeDefined();
    // Kept from before, it stood there as the enquiry opened: nobody is told of it twice.
    expect(screen.queryByText(`In the Diary: ${unsure}.`)).toBeNull();
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText("In the Diary: Free · seats 180 for dinner.")).toBeDefined();
  });

  it("keeps the rooms in the order they were first shown in when their figures come, until the enquiry is opened again", async () => {
    mocks.getVenue.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce({
      ...venue("trades-hall"), spaces: [GRAND_HALL, { ...GRAND_HALL, id: "space-2", name: "Saloon", slug: "saloon" }],
    });
    mocks.getCalendar.mockResolvedValue({
      ...dayRead(),
      rooms: [{ id: "space-2", name: "Saloon", slug: "saloon", sortOrder: 0 }, { id: "space-1", name: "Grand Hall", slug: "grand-hall", sortOrder: 1 }],
    });
    mocks.listEnquiryBookings.mockResolvedValue([]);
    mocks.listEnquiryPage.mockResolvedValue(page([wedding({ roomChosen: false })], {}));
    render(<MemoryRouter><EnquiriesView diaryVenueId="venue-1" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /^Elaine Fraser,/u }));
    const listed = (): string[] => [...document.querySelectorAll(".enq-diary__room dt")].map((room) => room.textContent ?? "");
    await waitFor(() => { expect(listed()).toEqual(["Saloon", "Grand Hall"]); });
    expect(fact()).toContain("cannot tell yet whether one seats 140 for dinner");

    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(fact()).toBe("Free and seats 140 for dinner: Grand Hall"); });
    expect(listed()).toEqual(["Saloonseats 60 for dinner", "Grand Hallseats 180 for dinner"]);

    // Opened again, the room that holds them leads.
    fireEvent.click(screen.getByRole("button", { name: "Back to enquiries" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Elaine Fraser,/u }));
    expect(listed()).toEqual(["Grand Hallseats 180 for dinner", "Saloonseats 60 for dinner"]);
  });

  it("says when the Diary could not be read, and Try again reads it again", async () => {
    mocks.getCalendar.mockRejectedValueOnce(new ApiError(500, "Down", "INTERNAL")).mockResolvedValue(dayRead());
    mocks.listEnquiryBookings.mockResolvedValue([]);
    await openWedding();
    await waitFor(() => { expect(fact()).toBe("The Diary could not be read for that day."); });
    const inTheDiary = screen.getByRole("region", { name: "In the Diary" });
    expect(within(inTheDiary).getByText("The Diary could not be read for that day.")).toBeDefined();
    // Said calmly: the panel's alerts are for decisions that failed.
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(within(inTheDiary).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(fact()).toBe("Free"); });
    expect(within(inTheDiary).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("reads no Diary for another venue's enquiry, and says nothing of it after a refusal", async () => {
    mocks.getCalendar.mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    mocks.listEnquiryBookings.mockResolvedValue([]);
    await openWedding({ diaryVenueId: "venue-2" });
    await screen.findByRole("region", { name: /Elaine Fraser/u });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 400); }); });
    expect(mocks.getCalendar).not.toHaveBeenCalled();
    expect(document.querySelector(".enq-facts__diary")).toBeNull();
    cleanup();

    await openWedding();
    await waitFor(() => { expect(mocks.getCalendar).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(document.querySelector(".enq-facts__diary")).toBeNull(); });
    expect(screen.queryByRole("region", { name: "In the Diary" })).toBeNull();
  });
});

describe("EnquiriesView requests", () => {
  // "Request access" and the pricing page's enquiry reach the same inbox but
  // ask to book nothing: approving or declining one would email its sender a
  // booking outcome. They say what they ask for and are marked done instead.
  function accessRequest(state = "submitted"): Enquiry {
    return {
      ...enquiry(9, state), userId: null, guestEmail: "uninvited@example.test", name: "uninvited@example.test",
      eventType: "venue-access", message: "Venue access request from uninvited@example.test.",
    };
  }

  function historyEntry(fromStatus: string, toStatus: string, minute: number): unknown {
    return {
      id: `history-${toStatus}-${String(minute)}`, enquiryId: "enquiry-9", fromStatus, toStatus, changedBy: "user-2",
      note: null, createdAt: `2026-09-24T13:${String(minute).padStart(2, "0")}:00.000Z`,
    };
  }

  /** Who reads the desk. A value set here stays for the next case, so a case
   *  that changes it puts the usual reader back in a `finally`. */
  function readAs(role: string, venueId: string, platformRole: string): void {
    mocks.workRole.mockReturnValue(role);
    mocks.workVenueId.mockReturnValue(venueId);
    mocks.workPlatformRole.mockReturnValue(platformRole);
  }

  it("names an access request, offers no booking decision, and marks it done and reopens it without an email", async () => {
    const request = accessRequest();
    mocks.listEnquiryPage.mockResolvedValue(page([request], {}));
    mocks.transitionEnquiry.mockResolvedValueOnce({ ...request, state: "archived" });
    render(<EnquiriesView canCreateOpportunity />);

    const listed = await screen.findByRole("button", { name: /^uninvited@example\.test,/u });
    expect(listed.getAttribute("aria-label")).toMatch(/^uninvited@example\.test, New, Access request, received /u);
    expect(listed.textContent).not.toContain("Grand Hall");
    expect(listed.querySelector(".enq-date--request svg")).not.toBeNull();

    fireEvent.click(listed);
    expect(screen.getByText(/^Access request · received /u)).toBeDefined();
    expect(screen.getByText("Asks to join this venue’s workspace on Venviewer.")).toBeDefined();
    expect(screen.getByText("The venue’s administrators invite people to its team, from Team. Nothing is emailed from here.")).toBeDefined();
    expect(screen.queryByRole("link", { name: "Open Team" })).toBeNull();
    for (const name of ["Start review", "Approve…", "Decline…", "Create opportunity"]) {
      expect(screen.queryByRole("button", { name }), name).toBeNull();
    }
    expect(screen.queryByText("Draft with AI")).toBeNull();
    expect(document.querySelector(".enq-room-photo")).toBeNull();
    expect(document.querySelector(".enq-facts")).toBeNull();
    // The sender is signed in, just not invited; the note would be untrue.
    expect(screen.queryByText("Sent without a Venviewer account")).toBeNull();
    expect(screen.getByText("Request received")).toBeDefined();
    // An address as a name breaks before its "@", not mid-word. (jsdom names
    // a <wbr> as a space; a browser does not, which the browser run checks.)
    const heading = document.querySelector(".enq-panel__name");
    expect(heading?.textContent).toBe("uninvited@example.test");
    expect(heading?.innerHTML).toBe("uninvited<wbr>@example.test");

    mocks.getEnquiryHistory.mockResolvedValue([historyEntry("submitted", "archived", 5)]);
    fireEvent.click(screen.getByRole("button", { name: "Mark done" }));
    await waitFor(() => { expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-9", "archived", undefined, "submitted"); });
    expect(await screen.findByText("Marked done.")).toBeDefined();
    expect(document.querySelector(".enq-panel .enq-chip")?.textContent).toBe("Done");
    expect(await screen.findByText("Marked done")).toBeDefined();

    mocks.transitionEnquiry.mockResolvedValueOnce({ ...request, state: "submitted" });
    mocks.getEnquiryHistory.mockResolvedValue([historyEntry("submitted", "archived", 5), historyEntry("archived", "submitted", 7)]);
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() => { expect(mocks.transitionEnquiry).toHaveBeenLastCalledWith("enquiry-9", "submitted", undefined, "archived"); });
    expect(await screen.findByText("Reopened.")).toBeDefined();
    expect(await screen.findByText("Reopened")).toBeDefined();
    expect(screen.getByRole("button", { name: "Mark done" })).toBeDefined();
  });

  it("takes a venue administrator to Team, where they invite the person themselves", async () => {
    const request = accessRequest();
    mocks.listEnquiryPage.mockResolvedValue(page([request], {}));
    mocks.transitionEnquiry.mockResolvedValue({ ...request, state: "archived" });
    readAs("admin", "venue-1", "none");
    try {
      render(<MemoryRouter><EnquiriesView /></MemoryRouter>);
      fireEvent.click(await screen.findByRole("button", { name: /^uninvited@example\.test,/u }));
      expect(screen.getByText("If they work for this venue, invite them from Team with their email address. Nothing is emailed from here."))
        .toBeDefined();
      const team = screen.getByRole("link", { name: "Open Team" });
      expect(team.getAttribute("href")).toBe("/dashboard?view=team");
      expect(team.outerHTML).not.toContain("@");
      expect(Array.from(team.parentElement?.children ?? [], (entry) => entry.textContent))
        .toEqual(["Mark done", "Mark done with a note", "Open Team"]);

      // Marking the request done files it, and invites nobody.
      fireEvent.click(screen.getByRole("button", { name: "Mark done" }));
      expect(await screen.findByRole("button", { name: "Reopen" })).toBeDefined();
      expect(mocks.transitionEnquiry.mock.calls).toEqual([["enquiry-9", "archived", undefined, "submitted"]]);
      expect(screen.queryByRole("link", { name: "Open Team" })).toBeNull();
    } finally {
      readAs("staff", "venue-1", "none");
    }
  });

  it("tells a Venviewer administrator of another venue about Clients & access, and offers no Team there", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([accessRequest()], {}));
    readAs("staff", "venue-2", "admin");
    try {
      render(<MemoryRouter><EnquiriesView /></MemoryRouter>);
      fireEvent.click(await screen.findByRole("button", { name: /^uninvited@example\.test,/u }));
      expect(screen.getByRole("button", { name: "Mark done" })).toBeDefined();
      expect(screen.getByText("Venviewer administrators send workspace invitations, from Clients & access. Nothing is emailed from here."))
        .toBeDefined();
      expect(screen.queryByRole("link", { name: "Open Team" })).toBeNull();
    } finally {
      readAs("staff", "venue-1", "none");
    }
  });

  it("offers no way to Team on an enquiry about Venviewer itself", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([{ ...accessRequest(), eventType: "venue-enquiry", message: "We let three rooms." }], {}));
    readAs("admin", "venue-1", "none");
    try {
      render(<MemoryRouter><EnquiriesView /></MemoryRouter>);
      fireEvent.click(await screen.findByRole("button", { name: /^uninvited@example\.test,/u }));
      expect(screen.getByRole("button", { name: "Mark done" })).toBeDefined();
      expect(screen.getByText("It asks about Venviewer itself, not a date here. Nothing is emailed from here.")).toBeDefined();
      expect(screen.queryByRole("link", { name: "Open Team" })).toBeNull();
    } finally {
      readAs("staff", "venue-1", "none");
    }
  });

  it("asks once before filing a request with a note, and says nothing is emailed", async () => {
    const request = { ...accessRequest(), eventType: "venue-enquiry", message: "We let three rooms." };
    mocks.listEnquiryPage.mockResolvedValue(page([request], {}));
    mocks.transitionEnquiry.mockResolvedValue({ ...request, state: "archived" });
    render(<EnquiriesView />);

    fireEvent.click(await screen.findByRole("button", { name: /^uninvited@example\.test, New, Venviewer enquiry,/u }));
    expect(screen.getByText("Asks about Venviewer for their own venue.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Mark done with a note" }));
    const confirm = screen.getByRole("group", { name: "Mark uninvited@example.test’s request done?" });
    expect(within(confirm).getByText("Only your team sees the note. Nothing is emailed.")).toBeDefined();

    fireEvent.keyDown(within(confirm).getByRole("textbox"), { key: "Escape" });
    expect(screen.queryByRole("group", { name: /request done\?$/u })).toBeNull();
    expect(activeElement()).toBe(screen.getByRole("button", { name: "Mark done with a note" }));

    fireEvent.click(screen.getByRole("button", { name: "Mark done with a note" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note for the timeline (optional)" }),
      { target: { value: "Passed to Blake." } });
    fireEvent.click(within(screen.getByRole("group", { name: /request done\?$/u })).getByRole("button", { name: "Mark done" }));
    await waitFor(() => { expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-9", "archived", "Passed to Blake.", "submitted"); });
  });

  it("shows a request's own steps when the API says an enquiry is not a booking", async () => {
    const listedAsBooking = { ...accessRequest("under_review"), eventType: "Wedding" };
    mocks.listEnquiryPage.mockResolvedValue(page([listedAsBooking], {}));
    mocks.transitionEnquiry.mockRejectedValue(new ApiError(422, "Not a booking", "NOT_A_BOOKING"));
    mocks.getEnquiry.mockResolvedValue(accessRequest("under_review"));
    render(<EnquiriesView />);

    fireEvent.click(await screen.findByRole("button", { name: /^uninvited@example\.test,/u }));
    fireEvent.click(screen.getByRole("button", { name: "Approve…" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve and email" }));

    expect((await screen.findByRole("alert")).textContent)
      .toBe("This is a request, not a booking, so it is marked done rather than approved or declined.");
    expect(screen.getByRole("button", { name: "Mark done" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Approve…" })).toBeNull();
  });

  it("offers the longest-waiting request by what it asks, not by a room", async () => {
    wideDesk();
    const oldest = { ...accessRequest(), createdAt: "2026-09-18T07:55:00.000Z" };
    mocks.countEnquiryStages.mockResolvedValue(stageCounts({ submitted: 1 }, oldest));
    mocks.listEnquiryPage.mockResolvedValue(page([oldest], {}));
    render(<EnquiriesView />);

    const overview = await screen.findByRole("complementary", { name: "Desk overview" });
    expect(await within(overview).findByText("Access request")).toBeDefined();
    expect(within(overview).queryByText(/Date to be confirmed/u)).toBeNull();
    expect(overview.querySelector(".enq-room-photo")).toBeNull();
  });
});

describe("EnquiriesView keyboard triage", () => {
  it("moves through the list with the arrow keys, j and k, Home and End", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page(serverList(4), {}));
    render(<EnquiriesView />);
    await screen.findByRole("button", { name: /^Client 4,/u });

    const rows = listedRows();
    // Only one row is in the tab order; the keys move between the rest.
    expect(rows.filter((item) => item.tabIndex === 0)).toHaveLength(1);
    const [first, second, third, fourth] = rows;
    if (first === undefined || second === undefined || third === undefined || fourth === undefined) throw new Error("Expected four rows");
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(activeElement()).toBe(second);
    fireEvent.keyDown(second, { key: "j" });
    expect(activeElement()).toBe(third);
    fireEvent.keyDown(third, { key: "k" });
    expect(activeElement()).toBe(second);
    fireEvent.keyDown(second, { key: "End" });
    expect(activeElement()).toBe(fourth);
    fireEvent.keyDown(fourth, { key: "Home" });
    expect(activeElement()).toBe(first);
    expect(second.tabIndex).toBe(-1);
    expect(first.tabIndex).toBe(0);
  });

  it("keeps the list beside the open enquiry on a wide screen, steps with j and closes to its row", async () => {
    wideDesk();
    mocks.listEnquiryPage.mockResolvedValue(page(serverList(3), {}));
    render(<EnquiriesView />);

    fireEvent.click(await screen.findByRole("button", { name: /^Client 3,/u }));
    const opened = screen.getByRole("heading", { name: "Client 3", level: 2 });
    expect(activeElement()).toBe(opened);
    expect(screen.getByRole("heading", { name: "Enquiries", level: 1 })).toBeDefined();
    expect(row("Client 3").getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled")).toBe(true);

    fireEvent.keyDown(opened, { key: "j" });
    const next = screen.getByRole("heading", { name: "Client 2", level: 2 });
    expect(activeElement()).toBe(next);
    expect(row("Client 2").getAttribute("aria-current")).toBe("true");

    fireEvent.keyDown(next, { key: "Escape" });
    expect(screen.queryByRole("heading", { name: "Client 2", level: 2 })).toBeNull();
    expect(activeElement()).toBe(row("Client 2"));
    expect(screen.getByRole("complementary", { name: "Desk overview" })).toBeDefined();
  });

  it("steps on from where a moved enquiry was once it has left the filter", async () => {
    wideDesk();
    const calls = controlPages();
    mocks.transitionEnquiry.mockResolvedValue({ ...enquiry(3), state: "under_review" });
    render(<EnquiriesView />);
    await waitFor(() => { expect(calls).toHaveLength(1); });
    fireEvent.click(stage("New"));
    await waitFor(() => { expect(calls).toHaveLength(2); });
    await settle(calls[1], page(serverList(3), {}));

    fireEvent.click(row("Client 3"));
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeDefined();
    expect(cardNames()).toEqual(["Client 2", "Client 1"]);

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Client 2", level: 2 })).toBeDefined();
  });

  it("offers the longest-waiting enquiry as the next move, and rests when nothing waits", async () => {
    wideDesk();
    const oldest = { ...enquiry(1), createdAt: "2026-09-18T07:55:00.000Z" };
    mocks.countEnquiryStages.mockResolvedValue(stageCounts({ submitted: 3 }, oldest));
    mocks.listEnquiryPage.mockResolvedValue(page(serverList(3), {}));
    render(<EnquiriesView />);

    const overview = await screen.findByRole("complementary", { name: "Desk overview" });
    expect(await within(overview).findByRole("heading", { name: "Client 1" })).toBeDefined();
    expect(within(overview).getByText("Next up · arrived 6 days ago")).toBeDefined();
    expect(within(overview).getByText("2 new enquiries after this one.")).toBeDefined();
    fireEvent.click(within(overview).getByRole("button", { name: "Open the longest-waiting enquiry" }));
    expect(screen.getByRole("heading", { name: "Client 1", level: 2 })).toBeDefined();
    expect(row("Client 1").getAttribute("aria-current")).toBe("true");

    cleanup();
    mocks.countEnquiryStages.mockResolvedValue(stageCounts({ approved: 3 }));
    render(<EnquiriesView />);
    expect(await screen.findByRole("heading", { name: "All caught up" })).toBeDefined();
  });
});

describe("the guest numbers of an enquiry's event", () => {
  const withEvent = (state = "under_review"): Enquiry => ({ ...enquiry(1, state), estimatedGuests: 120, eventId: "event-1" });
  const guests = (): string => screen.getByText("guests", { selector: "dt" }).nextElementSibling?.textContent ?? "";
  const show = async (shown: Enquiry, others: readonly Enquiry[] = []): Promise<void> => {
    mocks.listEnquiryPage.mockResolvedValue(page([shown, ...others], {}));
    mocks.getEnquiry.mockResolvedValue(shown);
    wideDesk();
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: /^Client 1,/u }));
    await screen.findByText("guests", { selector: "dt" });
  };
  beforeEach(() => {
    eventNumbers.get.mockReset().mockResolvedValue(numbersReading(120));
    eventNumbers.set.mockReset().mockResolvedValue(numbersWritten(130));
  });

  it("shows the number just given on the enquiry and its row, though the enquiry cannot be read again", async () => {
    await show(withEvent());
    expect(guests()).toBe("120");
    mocks.getEnquiry.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await giveExpected("130");
    await waitFor(() => { expect(guests()).toBe("130"); });
    expect(eventNumbers.set).toHaveBeenCalledWith("event-1", { given: { headcountExpected: 130 }, seen: { headcountExpected: 120 } }, expect.any(AbortSignal));
    expect(row("Client 1").getAttribute("aria-label") ?? row("Client 1").textContent).toContain("130 guests");
  });

  it("shows it at once on the event's other open enquiries, and on no other", async () => {
    const beside = { ...enquiry(2, "under_review"), estimatedGuests: 120, eventId: "event-1" };
    const declined = { ...enquiry(3, "rejected"), estimatedGuests: 120, eventId: "event-1" };
    const elsewhere = { ...enquiry(4, "under_review"), estimatedGuests: 120, eventId: "event-2" };
    const nowhere = { ...enquiry(5, "under_review"), estimatedGuests: 120, eventId: null };
    await show(withEvent(), [beside, declined, elsewhere, nowhere]);
    mocks.getEnquiry.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    mocks.listEnquiryPage.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await giveExpected("130");
    await waitFor(() => { expect(guests()).toBe("130"); });
    const says = (name: string): string | null => row(name).getAttribute("aria-label") ?? row(name).textContent;
    expect(says("Client 2")).toContain("130 guests");
    for (const name of ["Client 3", "Client 4", "Client 5"]) expect(says(name)).toContain("120 guests");
  });

  it("shows the enquiry as it stands once it has been read again", async () => {
    await show(withEvent());
    mocks.getEnquiry.mockResolvedValue({ ...withEvent(), estimatedGuests: 140, updatedAt: "2026-09-24T14:00:00.000Z" });
    await giveExpected("130");
    await waitFor(() => { expect(guests()).toBe("140"); });
  });

  it("is not offered on an enquiry that was declined", async () => {
    await show(withEvent("rejected"));
    expect(screen.queryByRole("button", { name: "Change the guest numbers" })).toBeNull();
  });

  // The overview beside the list names the longest-waiting new enquiry from its own copy, which came with the counts.
  describe("when it is the one the overview offers next", () => {
    const LATER = "2026-09-24T14:00:00.000Z";
    const waiting = withEvent("submitted");
    const counted = (one: Enquiry): EnquiryStageCounts => stageCounts({ submitted: 1 }, one);
    const overview = (): HTMLElement => screen.getByRole("complementary", { name: "Desk overview" });
    const close = (): void => { fireEvent.click(screen.getByRole("button", { name: "Close enquiry" })); };
    const openNext = (): void => { fireEvent.click(within(overview()).getByRole("button", { name: "Open the longest-waiting enquiry" })); };

    it("shows the number just given there too, and on the enquiry opened from there, though the counts cannot be read again", async () => {
      mocks.countEnquiryStages.mockResolvedValueOnce(counted(waiting)).mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
      await show(waiting);
      mocks.getEnquiry.mockResolvedValue({ ...waiting, estimatedGuests: 130, updatedAt: LATER });
      await giveExpected("130");
      await waitFor(() => { expect(guests()).toBe("130"); });
      close();
      expect(overview().textContent).toContain("130 guests");
      expect(row("Client 1").getAttribute("aria-label") ?? row("Client 1").textContent).toContain("130 guests");
      openNext();
      expect(guests()).toBe("130");
    });

    it("reads the counts again, and then says there what they say", async () => {
      const since = { ...waiting, estimatedGuests: 140, updatedAt: LATER };
      mocks.countEnquiryStages.mockResolvedValueOnce(counted(waiting)).mockResolvedValue(counted(since));
      await show(waiting);
      mocks.getEnquiry.mockResolvedValue(since);
      await giveExpected("130");
      await waitFor(() => { expect(guests()).toBe("140"); });
      close();
      await waitFor(() => { expect(overview().textContent).toContain("140 guests"); });
    });

    it("opens it as it was last read, when the copy there is older", async () => {
      mocks.countEnquiryStages.mockResolvedValueOnce(counted(waiting)).mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
      await show(waiting);
      // Changed on another desk, and found so by opening the form.
      eventNumbers.get.mockResolvedValue(numbersReading(140));
      mocks.getEnquiry.mockResolvedValue({ ...waiting, estimatedGuests: 140, updatedAt: LATER });
      fireEvent.click(screen.getByRole("button", { name: "Change the guest numbers" }));
      await waitFor(() => { expect(guests()).toBe("140"); });
      close();
      openNext();
      expect(guests()).toBe("140");
    });
  });
});
