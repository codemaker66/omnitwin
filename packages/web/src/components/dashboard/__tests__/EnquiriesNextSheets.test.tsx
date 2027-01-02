import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextSetupSheets } from "@omnitwin/types";
import type { Enquiry, EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import { ApiError } from "../../../api/client.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { rowTitled } from "../../../test/control-names.js";
import { forgetAllDeskWords } from "../desk-words.js";

// ---------------------------------------------------------------------------
// The first screen after signing in has the next setup sheets one press away
// (T-1159): below the desk's next move, once that stands. They are a short way
// and not a duty, so with none, none read yet or a read that failed nothing is
// said, and whoever opens no sheet is not asked for.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: { countEnquiryStages: vi.fn(), getNextSetupSheets: vi.fn(), getReplyAlarm: vi.fn(), getVenue: vi.fn(), listEnquiryPage: vi.fn() },
}));

vi.mock("../../../api/enquiries.js", async () => ({
  ...(await import("../../../test/replies-from-here.js")).noRepliesFromHere,
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: mocks.countEnquiryStages,
  getEnquiry: vi.fn(),
  getEnquiryHistory: () => Promise.resolve([]),
  getReplyAlarm: mocks.getReplyAlarm,
  listEnquiryPage: mocks.listEnquiryPage,
  recordFirstResponse: vi.fn(),
  transitionEnquiry: vi.fn(),
}));
vi.mock("../../../api/next-sheets.js", () => ({ getNextSetupSheets: mocks.getNextSetupSheets }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
vi.mock("../../../api/diary.js", () => ({ getCalendar: vi.fn(), listEnquiryBookings: vi.fn() }));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

const NOW = Date.parse("2026-12-28T09:40:00.000Z");
const PAGE: EnquiryPage = { rows: [], total: 0, limit: 20, offset: 0, order: "created_desc" };
const COUNTS: EnquiryStageCounts = {
  all: 0, byState: { submitted: 0, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null,
};
const LAYOUT = "00000000-0000-4000-8000-0000000000c1", EVENT = "00000000-0000-4000-8000-0000000000e1";
const SHEETS: NextSetupSheets = {
  timeZone: "Europe/London", more: 0,
  sheets: [{ configurationId: LAYOUT, eventId: EVENT, title: "Sinclair wedding", room: "Grand Hall", layout: null, startsAt: "2026-12-29T17:00:00.000Z", endsAt: "2026-12-29T23:30:00.000Z" }],
};
const ENQUIRY: Enquiry = {
  id: "00000000-0000-4000-8000-0000000000a1", state: "submitted", venueId: "venue-1", spaceId: "room-1", configurationId: null, userId: null,
  guestName: null, guestEmail: null, guestPhone: null, name: "Morag Kerr", email: "morag@example.test", preferredDate: null, eventType: null,
  estimatedGuests: null, message: null, createdAt: "2026-12-28T08:00:00.000Z", updatedAt: "2026-12-28T08:00:00.000Z",
};
const HEADING = "Setup sheets, next seven days";

/** Lays the desk out for a screen of this width: with the panel beside the list, or without it. */
function screenIs(wide: boolean): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: wide && query === "(min-width: 1180px)", media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
}

function Address() {
  const { pathname, search } = useLocation();
  return <output aria-label="Address">{`${pathname}${search}`}</output>;
}

function open(setupSheetsVenueId: string | null = "venue-1"): void {
  render(
    <MemoryRouter initialEntries={["/dashboard"]}>
      <Routes>
        <Route path="/dashboard" element={<EnquiriesView setupSheetsVenueId={setupSheetsVenueId} />} />
        <Route path="*" element={<Address />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function everyAnswer(): Promise<void> {
  await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
}

async function lookAgain(): Promise<void> {
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await new Promise((done) => { setTimeout(done, 0); }); });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  screenIs(true);
  mocks.listEnquiryPage.mockResolvedValue(PAGE);
  mocks.countEnquiryStages.mockResolvedValue(COUNTS);
  mocks.getVenue.mockRejectedValue(new Error("not asked here"));
  mocks.getNextSetupSheets.mockResolvedValue(SHEETS);
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the next setup sheets, on the first screen", () => {
  it("open a sheet with one press, on a link that the keyboard reaches", async () => {
    open();
    const link = await screen.findByRole("link", { name: /^Setup sheet: Sinclair wedding, /u });
    act(() => { link.focus(); });
    expect(document.activeElement).toBe(link);
    fireEvent.click(link);
    expect(screen.getByRole("status", { name: "Address" }).textContent).toBe(`/hallkeeper/${LAYOUT}?eventId=${EVENT}`);
  });

  it("stand below the next move, asked for once", async () => {
    open();
    const heading = await screen.findByRole("heading", { name: HEADING });
    const next = screen.getByRole("heading", { name: "All caught up" });
    expect(next.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    await everyAnswer();
    expect(mocks.getNextSetupSheets).toHaveBeenCalledTimes(1);
    expect(mocks.getNextSetupSheets).toHaveBeenCalledWith("venue-1", expect.any(AbortSignal));
  });

  it("wait until what is above them stands, so that no row moves under a hand", async () => {
    let answer: (value: EnquiryStageCounts) => void = () => undefined;
    mocks.countEnquiryStages.mockReturnValue(new Promise<EnquiryStageCounts>((done) => { answer = done; }));
    open();
    await waitFor(() => { expect(mocks.getNextSetupSheets).toHaveBeenCalled(); });
    await everyAnswer();
    expect(screen.queryByRole("heading", { name: HEADING })).toBeNull();
    await act(async () => { answer(COUNTS); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: HEADING })).toBeDefined();
  });

  it("wait for the picture of the next enquiry's room as well, and not for ever", async () => {
    let refuse: (reason: Error) => void = () => undefined;
    mocks.getVenue.mockReturnValue(new Promise((_, fail) => { refuse = fail; }));
    mocks.countEnquiryStages.mockResolvedValue({ ...COUNTS, all: 1, byState: { ...COUNTS.byState, submitted: 1 }, longestWaiting: ENQUIRY });
    open();
    await screen.findByRole("button", { name: "Open the longest-waiting enquiry" });
    await everyAnswer();
    expect(screen.queryByRole("heading", { name: HEADING })).toBeNull();
    // The venue could not be read: no picture comes, and nothing more is waited for.
    await act(async () => { refuse(new Error("Unavailable")); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: HEADING })).toBeDefined();
  });

  it("do not wait for counts that could not be read", async () => {
    mocks.countEnquiryStages.mockRejectedValue(new Error("Unavailable"));
    open();
    expect(await screen.findByRole("heading", { name: HEADING })).toBeDefined();
  });

  it("are not asked for whoever opens no sheet of the venue's", async () => {
    open(null);
    await screen.findByRole("heading", { name: "All caught up" });
    await everyAnswer();
    expect(mocks.getNextSetupSheets).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: HEADING })).toBeNull();
  });

  it("are not asked for on a screen that has no room for the panel", async () => {
    screenIs(false);
    open();
    await screen.findByRole("heading", { name: "No enquiries yet" });
    await everyAnswer();
    expect(mocks.getNextSetupSheets).not.toHaveBeenCalled();
  });

  it.each([
    ["none", () => Promise.resolve({ ...SHEETS, sheets: [] })],
    ["an API from before", () => Promise.reject(new ApiError(404, "Route not found", "NOT_FOUND"))],
    ["a lost connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an answer that never comes", () => new Promise<NextSetupSheets>(() => undefined)],
  ])("say nothing with %s", async (_, answer) => {
    mocks.getNextSetupSheets.mockImplementation(answer);
    open();
    await screen.findByRole("heading", { name: "All caught up" });
    await everyAnswer();
    expect(screen.queryByRole("heading", { name: HEADING })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/setup sheet/iu)).toBeNull();
  });

  it("are asked for again when the desk is looked at again: at once after a failure, after a while otherwise", async () => {
    mocks.getNextSetupSheets.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    open();
    await screen.findByRole("heading", { name: "All caught up" });
    await everyAnswer();
    await lookAgain();
    expect(await screen.findByRole("heading", { name: HEADING })).toBeDefined();
    expect(mocks.getNextSetupSheets).toHaveBeenCalledTimes(2);
    await lookAgain();
    expect(mocks.getNextSetupSheets).toHaveBeenCalledTimes(2);
    vi.setSystemTime(NOW + 5 * 60_000);
    // A read that fails takes nothing away.
    mocks.getNextSetupSheets.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await lookAgain();
    expect(mocks.getNextSetupSheets).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("heading", { name: HEADING })).toBeDefined();
  });

  it("give way to an enquiry that is opened, and are back when it is put away", async () => {
    mocks.listEnquiryPage.mockResolvedValue({ ...PAGE, rows: [ENQUIRY], total: 1 });
    open();
    await screen.findByRole("heading", { name: HEADING });
    fireEvent.click(screen.getByRole("button", { name: rowTitled("Morag Kerr") }));
    await everyAnswer();
    expect(screen.queryByRole("heading", { name: HEADING })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close enquiry" }));
    expect(await screen.findByRole("heading", { name: HEADING })).toBeDefined();
    expect(mocks.getNextSetupSheets).toHaveBeenCalledTimes(1);
  });
});
