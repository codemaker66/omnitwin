import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordFirstResponseResult, ReplyAlarm } from "@omnitwin/types";
import type { Enquiry, EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import type { VenueDetail } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
import { bareAnswer, clientFailure, cutOffFailure, unreadableAnswer } from "../../../test/client-failure.js";
import { forgetAllDeskWords } from "../desk-words.js";
import { forgetEmailWaits } from "../enquiries/email-later.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { nameOf, rowTitled } from "../../../test/control-names.js";

// ---------------------------------------------------------------------------
// The Enquiries desk's first reply (migration 0100, run-first item 3): the
// reply-time alarm under the summary and on each row it flags, and the
// "Record a reply" control for a reply made outside Venviewer. Both are the
// venue's commercial team's alone, as the API's isVenueCommercialMember is.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addToast: vi.fn(),
    countEnquiryStages: vi.fn(),
    getEnquiry: vi.fn(),
    getEnquiryHistory: vi.fn(),
    getReplyAlarm: vi.fn(),
    getVenue: vi.fn(),
    listEnquiryPage: vi.fn(),
    recordFirstResponse: vi.fn(),
    transitionEnquiry: vi.fn(),
  },
}));

vi.mock("../../../api/enquiries.js", async () => ({
  ...(await import("../../../test/replies-from-here.js")).noRepliesFromHere,
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: mocks.countEnquiryStages,
  getEnquiry: mocks.getEnquiry,
  getEnquiryHistory: mocks.getEnquiryHistory,
  getReplyAlarm: mocks.getReplyAlarm,
  listEnquiryPage: mocks.listEnquiryPage,
  recordFirstResponse: mocks.recordFirstResponse,
  transitionEnquiry: mocks.transitionEnquiry,
}));

vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
vi.mock("../../../api/diary.js", () => ({ getCalendar: vi.fn(), listEnquiryBookings: vi.fn() }));

// The calls and notes on what is open are proven by themselves (dashboard/notes).
vi.mock("../notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown => selector({ addToast: mocks.addToast }),
}));

// The desk is read as one of the venue's commercial team, the people who
// record replies: the panel's own gates (movesEnquiry for the moves) read the
// same person, so a test of the desk never runs as nobody.
vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: (
    selector: (state: {
      readonly user: { readonly id: string; readonly name: string; readonly role: string; readonly venueId: string; readonly platformRole: string };
    }) => unknown,
  ): unknown => selector({ user: { id: "user-elaine", name: "Elaine MacGregor", role: "staff", venueId: "venue-1", platformRole: "none" } }),
}));

vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

// Thursday 24 September 2026, 15:00 in Glasgow (BST).
const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const HOUR = 3_600_000;

function enquiry(n: number, overrides: Partial<Enquiry> = {}): Enquiry {
  return {
    id: `enquiry-${String(n)}`, venueId: "venue-1", spaceId: "space-1", configurationId: null, userId: null,
    guestEmail: null, guestPhone: null, guestName: null, state: "submitted", name: `Client ${String(n)}`,
    email: `client${String(n)}@example.com`, preferredDate: null, eventType: null, estimatedGuests: null,
    message: null, firstResponseAt: null, firstResponseBy: null, firstResponseChannel: null,
    createdAt: new Date(NOW - n * 10 * HOUR).toISOString(), updatedAt: "2026-09-20T00:00:00.000Z",
    ...overrides,
  };
}

function page(rows: readonly Enquiry[]): EnquiryPage {
  return { rows, total: rows.length, limit: 20, offset: 0, order: "created_desc" };
}

function counts(submitted: number): EnquiryStageCounts {
  return { all: submitted, byState: { submitted, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null };
}

const VENUE: VenueDetail = {
  id: "venue-1", name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null,
  spaces: [{ id: "space-1", venueId: "venue-1", name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: [] }],
};

/** Client 3 arrived 30 hours ago, and Client 9 (not on the first page) 90. */
const ALARM: ReplyAlarm = {
  thresholdHours: 24,
  asOf: new Date(NOW).toISOString(),
  overdue: 2,
  longest: { id: "enquiry-9", arrivedAt: new Date(NOW - 90 * HOUR).toISOString() },
  enquiries: [
    { id: "enquiry-3", arrivedAt: new Date(NOW - 30 * HOUR).toISOString() },
    { id: "enquiry-9", arrivedAt: new Date(NOW - 90 * HOUR).toISOString() },
  ],
  nextDueAt: null,
};

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((reason: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
  return { promise, resolve: (value) => { resolvePromise?.(value); }, reject: (reason) => { rejectPromise?.(reason); } };
}

function recorded(id: string, overrides: Partial<RecordFirstResponseResult["firstResponse"]> = {}, changed = true): RecordFirstResponseResult {
  return {
    enquiryId: id,
    changed,
    firstResponse: { at: new Date(NOW).toISOString(), byUserId: "user-elaine", channel: "phone", recordedAt: new Date(NOW).toISOString(), ...overrides },
  };
}

function row(name: string): HTMLElement {
  return screen.getByRole("button", { name: rowTitled(name) });
}

/** The First reply section's one line, its parts read as one sentence. */
function replyLine(reply: HTMLElement): string {
  return reply.querySelector(".enq-reply__line")?.textContent ?? "";
}

async function openClient(n: number): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: rowTitled(`Client ${String(n)}`) }));
  return screen.findByRole("region", { name: "First reply" });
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
  wideDesk();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.getEnquiryHistory.mockResolvedValue([]);
  mocks.countEnquiryStages.mockResolvedValue(counts(3));
  mocks.getVenue.mockResolvedValue(VENUE);
  mocks.listEnquiryPage.mockResolvedValue(page([enquiry(1), enquiry(3), enquiry(5, { state: "under_review" })]));
  mocks.getReplyAlarm.mockResolvedValue(ALARM);
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  forgetEmailWaits();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the reply-time alarm on the Enquiries desk", () => {
  it("says how many have waited past the mark, marks each listed one, and opens the longest", async () => {
    mocks.getEnquiry.mockResolvedValue(enquiry(9, { createdAt: new Date(NOW - 90 * HOUR).toISOString() }));
    render(<EnquiriesView replyVenueId="venue-1" />);

    const alarm = await screen.findByTestId("reply-alarm");
    expect(alarm.querySelector("p")?.textContent).toBe("2 enquiries have waited more than 24 hours with no reply recorded; the longest, 3 days.");
    // The flagged row says so, in its mark and in what is read out; the others do not.
    expect(within(row("Client 3")).getByTestId("reply-alarm-mark").textContent).toBe("No reply · 30 hours");
    expect(screen.getByRole("button", { name: /Client 3.*No reply\s*·\s*30 hours/u })).toBe(row("Client 3"));
    expect(within(row("Client 1")).queryByTestId("reply-alarm-mark")).toBeNull();
    expect(within(row("Client 5")).queryByTestId("reply-alarm-mark")).toBeNull();

    // The longest-waiting is not on this page: it is read and opened.
    fireEvent.click(within(alarm).getByRole("button", { name: "Open the longest unanswered" }));
    const reply = await screen.findByRole("region", { name: "First reply" });
    expect(mocks.getEnquiry).toHaveBeenCalledWith("enquiry-9", expect.any(AbortSignal));
    expect(replyLine(reply)).toBe("No reply recorded after 3 days, past the 24-hour mark.");
  });

  it("lets a late answer to Open the longest unanswered never take the panel from what the person opened since", async () => {
    const read = deferred<Enquiry>();
    mocks.getEnquiry.mockImplementation((_id: string, signal?: AbortSignal) => {
      signal?.addEventListener("abort", () => { read.reject(new DOMException("Aborted", "AbortError")); });
      return read.promise;
    });
    render(<EnquiriesView replyVenueId="venue-1" />);
    const alarm = await screen.findByTestId("reply-alarm");
    fireEvent.click(within(alarm).getByRole("button", { name: "Open the longest unanswered" }));
    expect(within(alarm).getByRole("button", { name: "Open the longest unanswered" }).getAttribute("aria-busy")).toBe("true");
    fireEvent.click(row("Client 1"));
    await screen.findByRole("heading", { name: "Client 1", level: 2 });
    await act(async () => { read.resolve(enquiry(9)); await read.promise.catch(() => undefined); });
    expect(screen.getByRole("heading", { name: "Client 1", level: 2 })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Client 9", level: 2 })).toBeNull();
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(within(alarm).getByRole("button", { name: "Open the longest unanswered" }).getAttribute("aria-busy")).toBe("false");
  });

  it("marks the longest unanswered as past the mark when the alarm's capped list leaves it out", async () => {
    // More than ENQUIRY_REPLY_ALARM_LIST_LIMIT are flagged: the list holds the
    // most recent, and the longest-waiting is not among them.
    mocks.getReplyAlarm.mockResolvedValue({ ...ALARM, overdue: 201, enquiries: ALARM.enquiries.filter((flagged) => flagged.id !== "enquiry-9") });
    mocks.getEnquiry.mockResolvedValue(enquiry(9, { createdAt: new Date(NOW - 90 * HOUR).toISOString() }));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const alarm = await screen.findByTestId("reply-alarm");
    fireEvent.click(within(alarm).getByRole("button", { name: "Open the longest unanswered" }));
    await screen.findByRole("heading", { name: "Client 9", level: 2 });
    const reply = screen.getByRole("region", { name: "First reply" });
    expect(reply.getAttribute("data-tone")).toBe("alarm");
    expect(replyLine(reply)).toBe("No reply recorded after 3 days, past the 24-hour mark.");
  });

  it("says so when the longest unanswered cannot be read, and leaves the desk as it was", async () => {
    mocks.getEnquiry.mockRejectedValue(new ApiError(500, "Internal", "SERVER_ERROR"));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const alarm = await screen.findByTestId("reply-alarm");
    fireEvent.click(within(alarm).getByRole("button", { name: "Open the longest unanswered" }));
    expect(within(alarm).getByRole("button", { name: "Open the longest unanswered" }).getAttribute("aria-busy")).toBe("true");
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("Failed to load enquiry", "error"); });
    expect(mocks.getEnquiry).toHaveBeenCalledWith("enquiry-9", expect.any(AbortSignal));
    const button = within(alarm).getByRole<HTMLButtonElement>("button", { name: "Open the longest unanswered" });
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(button.disabled).toBe(false);
    expect(screen.queryByRole("heading", { name: "Client 9", level: 2 })).toBeNull();
  });

  it("says nothing, and reads no alarm, for someone who does not record replies", async () => {
    render(<EnquiriesView />);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("Client 3") }));
    await screen.findByRole("heading", { name: "Client 3", level: 2 });
    expect(mocks.getReplyAlarm).not.toHaveBeenCalled();
    expect(screen.queryByTestId("reply-alarm")).toBeNull();
    expect(screen.queryByRole("region", { name: "First reply" })).toBeNull();
    expect(screen.queryByTestId("reply-alarm-mark")).toBeNull();
  });

  it("offers no reply control for another venue's enquiry", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3, { venueId: "venue-2" })]));
    render(<EnquiriesView replyVenueId="venue-1" />);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("Client 3") }));
    await screen.findByRole("heading", { name: "Client 3", level: 2 });
    expect(screen.queryByRole("region", { name: "First reply" })).toBeNull();
  });

  it("names apart from them whoever may not have been told what was decided, and opens the oldest", async () => {
    const declined = enquiry(7, { state: "rejected", firstResponseAt: new Date(NOW - 60 * HOUR).toISOString(), firstResponseBy: "user-isla", firstResponseChannel: "phone" });
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3), declined]));
    mocks.getEnquiry.mockImplementation((id: string) => Promise.resolve(id === "enquiry-8" ? { ...declined, id, name: "Client 8" } : enquiry(9)));
    const untold = (n: number, hours: number): ReplyAlarm["enquiries"][number] => ({ id: `enquiry-${String(n)}`, arrivedAt: new Date(NOW - hours * HOUR).toISOString(), untold: true });
    mocks.getReplyAlarm.mockResolvedValue({ ...ALARM, overdue: 4, untold: 2, enquiries: [...ALARM.enquiries, untold(7, 70), untold(8, 95)] });
    render(<EnquiriesView replyVenueId="venue-1" />);
    const line = await screen.findByTestId("untold-alarm");
    expect(line.querySelector("p")?.textContent).toBe("2 clients may not have been told what was decided.");
    // They are no part of those who wait for a first reply.
    expect(screen.getByTestId("reply-alarm").querySelector("p")?.textContent).toBe("2 enquiries have waited more than 24 hours with no reply recorded; the longest, 3 days.");
    expect(within(row("Client 7")).getByTestId("untold-mark").textContent).toBe("May not know");
    expect(nameOf(row("Client 7"))).toMatch(/ May not know , .*, they may not have been told what was decided$/u);
    expect(within(row("Client 7")).queryByTestId("reply-alarm-mark")).toBeNull();
    expect(within(row("Client 3")).queryByTestId("untold-mark")).toBeNull();
    fireEvent.click(within(line).getByRole("button", { name: "Open the first of them" }));
    await screen.findByRole("heading", { name: "Client 8", level: 2 });
  });

  it("says it alone where nobody waits for a first reply", async () => {
    const one = { id: "enquiry-5", arrivedAt: new Date(NOW - 50 * HOUR).toISOString(), untold: true };
    mocks.getReplyAlarm.mockResolvedValue({ ...ALARM, overdue: 1, untold: 1, longest: one, enquiries: [one] });
    render(<EnquiriesView replyVenueId="venue-1" />);
    const line = await screen.findByTestId("untold-alarm");
    expect(line.querySelector("p")?.textContent).toBe("1 client may not have been told what was decided.");
    expect(screen.queryByTestId("reply-alarm")).toBeNull();
    fireEvent.click(within(line).getByRole("button", { name: "Open their enquiry" }));
    await screen.findByRole("heading", { name: "Client 5", level: 2 });
  });

  it("shows no alarm when it cannot be read, and the desk works on", async () => {
    mocks.getReplyAlarm.mockRejectedValue(new Error("Unavailable"));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    expect(screen.queryByTestId("reply-alarm")).toBeNull();
    expect(within(reply).getByText("No reply recorded yet.")).toBeDefined();
    expect(within(reply).getByRole("button", { name: "Record a reply" })).toBeDefined();
  });
});

describe("recording a reply made outside Venviewer", () => {
  it("records a call made just now, says so, clears the mark and reads the alarm again", async () => {
    mocks.recordFirstResponse.mockResolvedValue(recorded("enquiry-3"));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    expect(replyLine(reply)).toBe("No reply recorded after 30 hours, past the 24-hour mark.");

    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    const form = within(reply).getByRole("group", { name: "Record a reply" });
    expect(within(form).getByText("Only your team sees this. Nothing is sent to the client.")).toBeDefined();
    // How is asked, never assumed.
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    expect(within(form).getByRole("alert").textContent).toBe("Choose how you replied.");
    expect(mocks.recordFirstResponse).not.toHaveBeenCalled();

    // The alarm's re-read is held: the row's mark clears from the reply itself.
    const reread = deferred<ReplyAlarm>();
    mocks.getReplyAlarm.mockReturnValueOnce(reread.promise);
    fireEvent.click(within(form).getByRole("radio", { name: "Phone call" }));
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));

    await waitFor(() => { expect(mocks.recordFirstResponse).toHaveBeenCalledWith("enquiry-3", { channel: "phone" }); });
    expect(await within(reply).findByText("By phone · Thu 24 Sep, 15:00 · by you")).toBeDefined();
    expect(within(reply).getByText("Reply recorded.")).toBeDefined();
    expect(document.activeElement).toBe(within(reply).getByRole("heading", { name: "First reply" }));
    expect(within(reply).queryByRole("group", { name: "Record a reply" })).toBeNull();
    expect(within(reply).getByRole("button", { name: "Record an earlier reply" })).toBeDefined();
    await waitFor(() => { expect(mocks.getReplyAlarm).toHaveBeenCalledTimes(2); });
    expect(within(row("Client 3")).queryByTestId("reply-alarm-mark")).toBeNull();
    await act(async () => { reread.resolve({ ...ALARM, overdue: 1, enquiries: ALARM.enquiries.filter((flagged) => flagged.id !== "enquiry-3") }); await reread.promise; });
    expect((await screen.findByTestId("reply-alarm")).querySelector("p")?.textContent)
      .toBe("1 enquiry has waited more than 24 hours with no reply recorded.");
  });

  it("records an earlier reply at the venue's wall time", async () => {
    mocks.recordFirstResponse.mockResolvedValue(recorded("enquiry-3", { at: "2026-09-24T08:30:00.000Z", channel: "email" }));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    const form = within(reply).getByRole("group", { name: "Record a reply" });
    fireEvent.click(within(form).getByRole("radio", { name: "Email" }));
    fireEvent.click(within(form).getByRole("radio", { name: "Earlier" }));
    // 09:30 in Glasgow in September is 08:30 UTC.
    fireEvent.change(within(form).getByLabelText("Day and time (venue time)"), { target: { value: "2026-09-24T09:30" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    await waitFor(() => {
      expect(mocks.recordFirstResponse).toHaveBeenCalledWith("enquiry-3", { channel: "email", respondedAt: "2026-09-24T08:30:00.000Z" });
    });
    expect(await within(reply).findByText("By email · Thu 24 Sep, 09:30 · by you")).toBeDefined();
  });

  it("records an earlier reply at the venue's wall time in winter, when Glasgow keeps UTC", async () => {
    // Friday 20 November 2026, 09:30 in Glasgow (GMT).
    const november = Date.parse("2026-11-20T09:30:00.000Z");
    vi.setSystemTime(november);
    const arrivedAt = new Date(november - 30 * HOUR).toISOString();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(3, { createdAt: arrivedAt })]));
    mocks.getReplyAlarm.mockResolvedValue({
      ...ALARM, asOf: new Date(november).toISOString(), overdue: 1, longest: { id: "enquiry-3", arrivedAt }, enquiries: [{ id: "enquiry-3", arrivedAt }],
    });
    mocks.recordFirstResponse.mockResolvedValue(recorded("enquiry-3", { at: "2026-11-20T08:15:00.000Z", channel: "email", recordedAt: new Date(november).toISOString() }));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    expect(replyLine(reply)).toBe("No reply recorded after 30 hours, past the 24-hour mark.");
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    const form = within(reply).getByRole("group", { name: "Record a reply" });
    fireEvent.click(within(form).getByRole("radio", { name: "Email" }));
    fireEvent.click(within(form).getByRole("radio", { name: "Earlier" }));
    const time = within(form).getByLabelText<HTMLInputElement>("Day and time (venue time)");
    expect(time.value).toBe("2026-11-20T09:30");
    expect(time.max).toBe("2026-11-20T09:30");
    // 08:15 in Glasgow in November is 08:15 UTC; in September it was an hour earlier.
    fireEvent.change(time, { target: { value: "2026-11-20T08:15" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    await waitFor(() => {
      expect(mocks.recordFirstResponse).toHaveBeenCalledWith("enquiry-3", { channel: "email", respondedAt: "2026-11-20T08:15:00.000Z" });
    });
    expect(await within(reply).findByText("By email · Fri 20 Nov, 08:15 · by you")).toBeDefined();
  });

  it("refuses a time later than now before sending anything", async () => {
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    const form = within(reply).getByRole("group", { name: "Record a reply" });
    fireEvent.click(within(form).getByRole("radio", { name: "Phone call" }));
    fireEvent.click(within(form).getByRole("radio", { name: "Earlier" }));
    fireEvent.change(within(form).getByLabelText("Day and time (venue time)"), { target: { value: "2026-09-24T18:00" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    expect(within(form).getByRole("alert").textContent).toBe("A reply cannot be later than now.");
    expect(mocks.recordFirstResponse).not.toHaveBeenCalled();
  });

  it("never takes the minute a recorded reply shows as earlier, though the stamp has seconds after it", async () => {
    // Approved at 10:05:37 in Glasgow: the decision stamps its reply to the
    // second, and the panel shows the minute.
    const answered = enquiry(1, { firstResponseAt: "2026-09-24T09:05:37.412Z", firstResponseBy: "user-colleague", firstResponseChannel: "decision" });
    mocks.listEnquiryPage.mockResolvedValue(page([answered]));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(1);
    expect(within(reply).getByText("With the decision email · Thu 24 Sep, 10:05")).toBeDefined();
    fireEvent.click(within(reply).getByRole("button", { name: "Record an earlier reply" }));
    const form = within(reply).getByRole("group", { name: "Record an earlier reply" });
    // No time is assumed: the latest offered is the minute before the one shown.
    const time = within(form).getByLabelText<HTMLInputElement>("Day and time (venue time)");
    expect(time.value).toBe("");
    expect(time.max).toBe("2026-09-24T10:04");
    expect(time.required).toBe(true);
    expect(time.getAttribute("aria-invalid")).toBeNull();
    expect(time.getAttribute("aria-describedby")).toBeNull();
    // A refusal about the channel is the channel group's: the box names the
    // words but is not marked invalid.
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    const noChannel = within(form).getByRole("alert");
    expect(noChannel.textContent).toBe("Choose how you replied.");
    expect(time.getAttribute("aria-invalid")).toBeNull();
    expect(time.getAttribute("aria-describedby")).toBe(noChannel.id);
    const channels = within(form).getByRole("group", { name: "How did you reply?" });
    expect(channels.getAttribute("aria-describedby")).toBe(noChannel.id);
    fireEvent.click(within(form).getByRole("radio", { name: "Phone call" }));
    expect(channels.getAttribute("aria-describedby")).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    const missing = within(form).getByRole("alert");
    expect(missing.textContent).toBe("Enter the day and time of the reply.");
    // The refusal is the box's: it is marked invalid and names the words.
    expect(time.getAttribute("aria-invalid")).toBe("true");
    expect(time.getAttribute("aria-describedby")).toBe(missing.id);
    expect(channels.getAttribute("aria-describedby")).toBeNull();
    // A time after now is the box's refusal too.
    fireEvent.change(time, { target: { value: "2026-09-25T10:00" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    expect(within(form).getByRole("alert").textContent).toBe("A reply cannot be later than now.");
    expect(time.getAttribute("aria-invalid")).toBe("true");
    // 10:05 sends 09:05:00, before the stamp's 09:05:37: the server would take
    // it, and a phone call by this person would replace the decision.
    fireEvent.change(time, { target: { value: "2026-09-24T10:05" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    const notEarlier = within(form).getByRole("alert");
    expect(notEarlier.textContent).toBe("Choose a time earlier than the reply already recorded.");
    expect(time.getAttribute("aria-invalid")).toBe("true");
    expect(time.getAttribute("aria-describedby")).toBe(notEarlier.id);
    expect(mocks.recordFirstResponse).not.toHaveBeenCalled();

    // The minute before is earlier, and is recorded. Changing the time clears
    // the refusal, and with it the box's invalid mark.
    mocks.recordFirstResponse.mockResolvedValue(recorded("enquiry-1", { at: "2026-09-24T09:04:00.000Z", channel: "phone" }));
    fireEvent.change(time, { target: { value: "2026-09-24T10:04" } });
    expect(time.getAttribute("aria-invalid")).toBeNull();
    expect(time.getAttribute("aria-describedby")).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    await waitFor(() => {
      expect(mocks.recordFirstResponse).toHaveBeenCalledWith("enquiry-1", { channel: "phone", respondedAt: "2026-09-24T09:04:00.000Z" });
    });
    expect(await within(reply).findByText("By phone · Thu 24 Sep, 10:04 · by you")).toBeDefined();
  });

  it("asks only for an earlier time once a reply is recorded, and says when an earlier one already stands", async () => {
    const answered = enquiry(1, { firstResponseAt: "2026-09-24T09:05:00.000Z", firstResponseBy: "user-colleague", firstResponseChannel: "email" });
    mocks.listEnquiryPage.mockResolvedValue(page([answered]));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(1);
    expect(within(reply).getByText("By email · Thu 24 Sep, 10:05")).toBeDefined();
    fireEvent.click(within(reply).getByRole("button", { name: "Record an earlier reply" }));
    const form = within(reply).getByRole("group", { name: "Record an earlier reply" });
    // "Just now" can never be earlier than a reply already recorded.
    expect(within(form).queryByRole("radio", { name: "Just now" })).toBeNull();
    const time = within(form).getByLabelText<HTMLInputElement>("Day and time (venue time)");
    fireEvent.click(within(form).getByRole("radio", { name: "Phone call" }));
    // The minute shown is the reply recorded, not one before it.
    fireEvent.change(time, { target: { value: "2026-09-24T10:05" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    expect(within(form).getByRole("alert").textContent).toBe("Choose a time earlier than the reply already recorded.");
    expect(mocks.recordFirstResponse).not.toHaveBeenCalled();

    // A colleague recorded an earlier one meanwhile: it stands, and is said.
    mocks.recordFirstResponse.mockResolvedValue(recorded("enquiry-1", { at: "2026-09-24T08:40:00.000Z", byUserId: "user-colleague", channel: "in_person" }, false));
    fireEvent.change(time, { target: { value: "2026-09-24T09:50" } });
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    await waitFor(() => {
      expect(mocks.recordFirstResponse).toHaveBeenCalledWith("enquiry-1", { channel: "phone", respondedAt: "2026-09-24T08:50:00.000Z" });
    });
    expect(await within(reply).findByText("An earlier reply is already recorded, so it stands.")).toBeDefined();
    expect(within(reply).getByText("In person · Thu 24 Sep, 09:40")).toBeDefined();
  });

  /** Opens Client 3's form, chooses a phone call and presses Record reply. */
  async function recordACall(): Promise<{ readonly reply: HTMLElement; readonly form: HTMLElement }> {
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    const form = within(reply).getByRole("group", { name: "Record a reply" });
    fireEvent.click(within(form).getByRole("radio", { name: "Phone call" }));
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    return { reply, form };
  }

  /** Whether the form's questions, Record reply and Cancel are all held while the reply is recorded: the questions
   *  switched off (the keyboard cannot be in them then, as only Record reply starts it), and the two buttons said to
   *  take no press but never switched off, as a switched-off button that has the keyboard drops it to the page. */
  function heldWhileRecording(form: HTMLElement): boolean[] {
    const held = (button: HTMLButtonElement): boolean => button.getAttribute("aria-disabled") === "true" && !button.disabled;
    return [
      within(form).getByRole<HTMLFieldSetElement>("group", { name: "How did you reply?" }).disabled,
      within(form).getByRole<HTMLFieldSetElement>("group", { name: "When?" }).disabled,
      held(within(form).getByRole<HTMLButtonElement>("button", { name: /^(Record reply|Recording…)$/u })),
      held(within(form).getByRole<HTMLButtonElement>("button", { name: "Cancel" })),
    ];
  }

  it("keeps the keyboard on Record reply while it works, and takes no second press nor a Cancel", async () => {
    const saving = deferred<RecordFirstResponseResult>();
    mocks.recordFirstResponse.mockReturnValue(saving.promise);
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    const form = within(reply).getByRole("group", { name: "Record a reply" });
    fireEvent.click(within(form).getByRole("radio", { name: "Phone call" }));
    const record = within(form).getByRole("button", { name: "Record reply" });
    act(() => { record.focus(); });
    fireEvent.click(record);
    expect(await within(form).findByRole("button", { name: "Recording…" })).toBe(record);
    expect(document.activeElement).toBe(record);
    fireEvent.click(record);
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(mocks.recordFirstResponse).toHaveBeenCalledTimes(1);
    expect(within(reply).getByRole("group", { name: "Record a reply" })).toBe(form);
  });

  // Answered 2xx, though in a shape this page cannot read: the reply is recorded. It is never told as not recorded.
  it("never says a reply the API took was not recorded, nor that nothing changed, when only its answer could not be read", async () => {
    mocks.recordFirstResponse.mockRejectedValue(await clientFailure(unreadableAnswer(), "POST"));
    const { form } = await recordACall();
    expect((await within(form).findByRole("alert")).textContent)
      .toBe("It reached us, but the answer could not be read. Reload to see where it stands before you try again.");
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("tells nobody a reply the API took was not recorded after the desk has moved on", async () => {
    const saving = deferred<RecordFirstResponseResult>();
    mocks.recordFirstResponse.mockReturnValue(saving.promise);
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    fireEvent.click(within(reply).getByRole("radio", { name: "Email" }));
    fireEvent.click(within(reply).getByRole("button", { name: "Record reply" }));
    fireEvent.click(row("Client 1"));
    await screen.findByRole("heading", { name: "Client 1", level: 2 });
    const unread = await clientFailure(unreadableAnswer(), "POST");
    await act(async () => { saving.reject(unread); await saving.promise.catch(() => undefined); });
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  // No clear answer: the reply may be recorded, and recording it again is safe, as the enquiry keeps the earliest.
  it.each([
    ["a bare 502", () => clientFailure(bareAnswer(502), "POST")],
    ["a dropped connection", () => Promise.resolve(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))],
    ["the server's own failure", () => Promise.resolve(new ApiError(500, "Internal server error.", "INTERNAL_ERROR"))],
    ["a page that is not the API's, or an answer cut off", () => cutOffFailure("POST")],
  ])("says a reply may or may not be recorded after %s, never that nothing was changed", async (_case, failure) => {
    mocks.recordFirstResponse.mockRejectedValue(await failure());
    const { form } = await recordACall();
    expect((await within(form).findByRole("alert")).textContent)
      .toBe("No clear answer came, so this reply may or may not be recorded. You can record it again: only the earliest is kept.");
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("says that nobody can tell, not that it failed, when no clear answer comes after the desk has moved on", async () => {
    const saving = deferred<RecordFirstResponseResult>();
    mocks.recordFirstResponse.mockReturnValue(saving.promise);
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    fireEvent.click(within(reply).getByRole("radio", { name: "Email" }));
    fireEvent.click(within(reply).getByRole("button", { name: "Record reply" }));
    fireEvent.click(row("Client 1"));
    await screen.findByRole("heading", { name: "Client 1", level: 2 });
    const unheard = await clientFailure(bareAnswer(502), "POST");
    await act(async () => { saving.reject(unheard); await saving.promise.catch(() => undefined); });
    expect(mocks.addToast.mock.calls).toEqual([["No clear answer came to say whether the reply to Client 3 was recorded", "error", { person: "user-elaine", stay: true }]]);
  });

  it("shows the reply being recorded, then what was recorded", async () => {
    const saving = deferred<RecordFirstResponseResult>();
    mocks.recordFirstResponse.mockReturnValue(saving.promise);
    const { reply, form } = await recordACall();

    const busy = await within(form).findByRole("button", { name: "Recording…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(heldWhileRecording(form)).toEqual([true, true, true, true]);

    await act(async () => { saving.resolve(recorded("enquiry-3")); await saving.promise; });
    expect(await within(reply).findByText("By phone · Thu 24 Sep, 15:00 · by you")).toBeDefined();
    expect(within(reply).getByText("Reply recorded.")).toBeDefined();
    expect(within(reply).queryByRole("group", { name: "Record a reply" })).toBeNull();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("shows the reply being recorded, then why it was not, with the form ready to try again", async () => {
    const saving = deferred<RecordFirstResponseResult>();
    mocks.recordFirstResponse.mockReturnValue(saving.promise);
    const { reply, form } = await recordACall();

    expect((await within(form).findByRole("button", { name: "Recording…" })).getAttribute("aria-busy")).toBe("true");
    expect(heldWhileRecording(form)).toEqual([true, true, true, true]);

    await act(async () => { saving.reject(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED")); await saving.promise.catch(() => undefined); });
    expect((await within(form).findByRole("alert")).textContent).toBe("The reply could not be recorded. Nothing was changed; try again.");
    expect(within(form).getByRole("button", { name: "Record reply" }).getAttribute("aria-busy")).toBe("false");
    expect(heldWhileRecording(form)).toEqual([false, false, false, false]);
    expect(within(form).getByRole<HTMLInputElement>("radio", { name: "Phone call" }).checked).toBe(true);
    expect(replyLine(reply)).toBe("No reply recorded after 30 hours, past the 24-hour mark.");
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("says so when a reply on its way fails after the desk has moved on", async () => {
    const saving = deferred<RecordFirstResponseResult>();
    mocks.recordFirstResponse.mockReturnValue(saving.promise);
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    fireEvent.click(within(reply).getByRole("radio", { name: "Email" }));
    fireEvent.click(within(reply).getByRole("button", { name: "Record reply" }));
    // Moves on to another enquiry while it is recorded.
    fireEvent.click(row("Client 1"));
    await screen.findByRole("heading", { name: "Client 1", level: 2 });
    await act(async () => { saving.reject(new ApiError(409, "The enquiry changed.", "ENQUIRY_CHANGED")); await saving.promise.catch(() => undefined); });
    await waitFor(() => { expect(mocks.addToast).toHaveBeenCalledWith("The reply to Client 3 could not be recorded", "error", { person: "user-elaine", stay: true }); });
  });

  it("gives the server's reason for a refusal, keeps the form, and Escape closes the form, not the enquiry", async () => {
    mocks.recordFirstResponse.mockRejectedValue(new ApiError(422, "A reply more than 7 days ago is recorded by the venue's admin or manager.", "FIRST_RESPONSE_TOO_OLD"));
    render(<EnquiriesView replyVenueId="venue-1" />);
    const reply = await openClient(3);
    fireEvent.click(within(reply).getByRole("button", { name: "Record a reply" }));
    const form = within(reply).getByRole("group", { name: "Record a reply" });
    fireEvent.click(within(form).getByRole("radio", { name: "In person" }));
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    expect((await within(form).findByRole("alert")).textContent).toBe("A reply more than 7 days ago is recorded by the venue's admin or manager.");

    // Any other refusal is said without the server's words, and nothing changed.
    mocks.recordFirstResponse.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    fireEvent.click(within(form).getByRole("button", { name: "Record reply" }));
    await waitFor(() => { expect(within(form).getByRole("alert").textContent).toBe("The reply could not be recorded. Nothing was changed; try again."); });

    fireEvent.keyDown(within(form).getByRole("radio", { name: "In person" }), { key: "Escape" });
    expect(within(reply).queryByRole("group", { name: "Record a reply" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Client 3", level: 2 })).toBeDefined();
    expect(document.activeElement).toBe(within(reply).getByRole("button", { name: "Record a reply" }));
  });

  it("reads the alarm again after a status change made on the desk", async () => {
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(5)]));
    mocks.transitionEnquiry.mockResolvedValue({ ...enquiry(5), state: "under_review" });
    render(<EnquiriesView replyVenueId="venue-1" />);
    fireEvent.click(await screen.findByRole("button", { name: rowTitled("Client 5") }));
    await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Start review" })); });
    await waitFor(() => { expect(mocks.transitionEnquiry).toHaveBeenCalled(); });
    await waitFor(() => { expect(mocks.getReplyAlarm).toHaveBeenCalledTimes(2); });
  });
});
