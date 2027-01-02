import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Enquiry, EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import type { VenueDetail } from "../../../api/spaces.js";
import { ApiError } from "../../../api/client.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../desk-words.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { rowTitled } from "../../../test/control-names.js";

// ---------------------------------------------------------------------------
// The Enquiries desk while something is still on its way: a note being
// written, a decision not yet answered, a deal being made, a colleague's
// change landing. None of them may take the person away from what they are
// doing, or say more than is known.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addToast: vi.fn(),
    countEnquiryStages: vi.fn(),
    createOpportunityFromEnquiry: vi.fn(),
    getEnquiry: vi.fn(),
    getEnquiryHistory: vi.fn(),
    getReplyAlarm: vi.fn(),
    getVenue: vi.fn(),
    listEnquiryPage: vi.fn(),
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
  transitionEnquiry: mocks.transitionEnquiry,
}));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: mocks.createOpportunityFromEnquiry }));
// The calls and notes on what is open are proven by themselves (dashboard/notes).
vi.mock("../notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown): unknown => selector({ addToast: mocks.addToast }),
}));
vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: (selector: (state: { readonly user: object }) => unknown): unknown => selector({
    user: { id: "user-elaine", name: "Elaine MacGregor", venueId: "venue-1", role: "admin", platformRole: "none" },
  }),
}));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const MINUTE = 60_000;
const NO_ANSWER = new ApiError(0, "Network error", "NETWORK_ERROR");

function enquiry(n: number, overrides: Partial<Enquiry> = {}): Enquiry {
  return {
    id: `enquiry-${String(n)}`, venueId: "venue-1", spaceId: "space-1", configurationId: null, userId: null,
    guestEmail: null, guestPhone: null, guestName: null, state: "under_review", name: `Client ${String(n)}`,
    email: `client${String(n)}@example.com`, preferredDate: null, eventType: null, estimatedGuests: null, message: null,
    createdAt: new Date(NOW - n * 3_600_000).toISOString(), updatedAt: "2026-09-20T00:00:00.000Z", ...overrides,
  };
}
/** The same enquiry after somebody has moved it on. */
const moved = (n: number, state: string): Enquiry => enquiry(n, { state, updatedAt: "2026-09-24T13:59:00.000Z" });

function page(rows: readonly Enquiry[]): EnquiryPage {
  return { rows, total: rows.length, limit: 20, offset: 0, order: "created_desc" };
}
function counts(submitted: number, underReview = 0): EnquiryStageCounts {
  return { all: submitted + underReview, byState: { submitted, under_review: underReview, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null };
}
const VENUE: VenueDetail = {
  id: "venue-1", name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null, spaces: [],
};

interface Held<T> {
  readonly promise: Promise<T>;
  readonly answer: (value: T) => Promise<void>;
  readonly refuse: (error: Error) => Promise<void>;
}
function held<T>(): Held<T> {
  let settle: (value: T) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => { settle = resolve; fail = reject; });
  return {
    promise,
    answer: async (value) => { await act(async () => { settle(value); await Promise.resolve(); }); },
    refuse: async (error) => { await act(async () => { fail(error); await Promise.resolve(); }); },
  };
}

let wide = true;
beforeEach(() => {
  vi.clearAllMocks();
  wide = true;
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: wide && query === "(min-width: 1180px)", media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.getEnquiryHistory.mockResolvedValue([]);
  mocks.countEnquiryStages.mockResolvedValue(counts(0, 3));
  mocks.getVenue.mockResolvedValue(VENUE);
  mocks.listEnquiryPage.mockResolvedValue(page([enquiry(1), enquiry(2), enquiry(3)]));
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const row = (n: number): HTMLElement => screen.getByRole("button", { name: rowTitled(`Client ${String(n)}`) });
async function open(n: number): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: rowTitled(`Client ${String(n)}`) }));
  return panel(n);
}
const panel = (n: number): HTMLElement => screen.getByRole("region", { name: `Client ${String(n)}` });
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
const note = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /^Note/u });
const type = (words: string): void => { fireEvent.change(note(), { target: { value: words } }); };
const chip = (): string | null | undefined => document.querySelector(".enq-panel .enq-chip")?.textContent;
const waiting = (): readonly string[] => {
  const line = screen.queryByText("You have a note not saved yet for:")?.parentElement ?? null;
  return line === null ? [] : within(line).getAllByRole("button").map((button) => button.textContent ?? "");
};
const FULL = "We are full that night, but the Saloon is free the week after.";

describe("a note for a decision", () => {
  it("is kept when another enquiry is opened, named above the list, and found again under its own question", async () => {
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    expect(waiting()).toEqual([]);
    fireEvent.click(row(2));
    expect(waiting()).toEqual(["Client 1"]);
    expect(unsavedWordsNamed("user-elaine")).toEqual(["a note on an enquiry"]);
    fireEvent.click(screen.getByRole("button", { name: "Client 1" }));
    expect(within(panel(1)).getByText("Your note for declining is kept, and not sent yet. Press “Decline…” to go on with it.")).toBeDefined();
    // The note a declined client is sent never turns up in another question.
    press("Approve…");
    expect(note().value).toBe("");
    press("Cancel");
    press("Decline…");
    expect(note().value).toBe(FULL);
  });

  // T-1024: a caller who gave only a number is sent nothing, so their note was never on its way to them.
  it("is said to be not saved, never not sent, when the enquiry holds no address to send it to", async () => {
    const rang = { ...enquiry(1), email: null, guestEmail: null, guestPhone: "07700 900123" };
    mocks.listEnquiryPage.mockResolvedValue(page([rang, enquiry(2)]));
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    fireEvent.click(row(2));
    fireEvent.click(row(1));
    expect(within(panel(1)).getByText("Your note for declining is kept, and not saved yet. Press “Decline…” to go on with it.")).toBeDefined();
  });

  it("is still there when the question is cancelled and asked again, though nobody is told that it waits", async () => {
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    press("Cancel");
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
    expect(screen.queryByText(/Your note for declining/u)).toBeNull();
    press("Decline…");
    expect(note().value).toBe(FULL);
    expect(unsavedWordsNamed("user-elaine")).toEqual(["a note on an enquiry"]);
  });

  it("goes with the decision it was written for", async () => {
    mocks.transitionEnquiry.mockResolvedValue(moved(1, "rejected"));
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    press("Decline and email");
    expect(await screen.findByText("Declined. There is nothing more to do here.")).toBeDefined();
    expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-1", "rejected", FULL, "under_review");
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("is not thrown away by the plain button beside it, which sends none: the words are shown, and said not to have been saved", async () => {
    const words = "Asked about the lift for the band.";
    const answer = held<Enquiry>();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(1, { state: "submitted" }), enquiry(2)]));
    mocks.transitionEnquiry.mockReturnValue(answer.promise);
    render(<EnquiriesView />);
    await open(1);
    press("Start review with a note");
    type(words);
    fireEvent.click(row(2));
    fireEvent.click(row(1));
    const kept = "Your note for starting the review is kept, and not saved yet. Press “Start review with a note” to go on with it.";
    expect(screen.getByText(kept)).toBeDefined();
    press("Start review");
    // The note is not what is on its way, so it does not go out of sight meanwhile.
    expect(screen.getByText(kept)).toBeDefined();
    await answer.answer(moved(1, "under_review"));
    expect(await screen.findByText("What you wrote for starting the review was not saved: this enquiry is in review now.")).toBeDefined();
    expect(mocks.transitionEnquiry).toHaveBeenCalledWith("enquiry-1", "under_review", undefined, "submitted");
    expect(within(panel(1)).getByText(words)).toBeDefined();
    expect(unsavedWordsNamed("user-elaine")).toEqual(["a note on an enquiry"]);
    press("Let the note go");
    expect(screen.queryByText(words)).toBeNull();
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });
});

describe("a colleague's change landing in the list", () => {
  it("moves the open enquiry, what it offers and its timeline on with its row, and shows the note that was not sent", async () => {
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    mocks.listEnquiryPage.mockResolvedValue(page([moved(1, "approved")]));
    const reads = mocks.getEnquiryHistory.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /^\d+ Approved$/u }));
    expect((await screen.findByRole("alert")).textContent).toBe("This enquiry was moved on while you were deciding. It is approved now.");
    expect(chip()).toBe("Approved");
    expect(screen.queryByRole("button", { name: "Decline and email" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline…" })).toBeNull();
    // The timeline is asked for once the page has been drawn with the news.
    await waitFor(() => { expect(mocks.getEnquiryHistory.mock.calls.length).toBe(reads + 1); });
    expect(screen.getByText("What you wrote for declining was not sent: this enquiry is approved now.")).toBeDefined();
    expect(within(panel(1)).getByText(FULL)).toBeDefined();
    press("Let the note go");
    expect(screen.queryByText(FULL)).toBeNull();
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("does not take back a decision made here while the list was still being read", async () => {
    const late = held<EnquiryPage>();
    mocks.transitionEnquiry.mockResolvedValue(moved(1, "approved"));
    render(<EnquiriesView />);
    await open(1);
    mocks.listEnquiryPage.mockReturnValue(late.promise);
    fireEvent.click(screen.getByRole("button", { name: /^\d+ In review$/u }));
    press("Approve…");
    press("Approve and email");
    await waitFor(() => { expect(chip()).toBe("Approved"); });
    // The list was read before the decision, and lands after it.
    await late.answer(page([enquiry(1), enquiry(2), enquiry(3)]));
    expect(chip()).toBe("Approved");
    expect(screen.queryByRole("button", { name: "Approve…" })).toBeNull();
    expect(screen.queryByRole("button", { name: rowTitled("Client 1") })).toBeNull();
    expect(row(2)).toBeDefined();
    expect(screen.getByTestId("enquiry-list-count").textContent).toMatch(/^Showing all 2 /u);
  });
});

describe("a list read before a decision, landing in the moment the decision is drawn", () => {
  it("does not put the open enquiry back to what it was", async () => {
    let land: (page: EnquiryPage) => void = () => undefined;
    let drawn = false;
    mocks.transitionEnquiry.mockResolvedValue(moved(1, "approved"));
    // The page has just shown the decision, and nothing that follows a drawing has run: the late list lands exactly here.
    render(<Profiler id="desk" onRender={() => {
      if (drawn || chip() !== "Approved") return;
      drawn = true;
      land(page([enquiry(1), enquiry(2), enquiry(3)]));
    }}><EnquiriesView /></Profiler>);
    await open(1);
    mocks.listEnquiryPage.mockReturnValue({ then: (landed: (page: EnquiryPage) => void) => { land = landed; return { catch: () => undefined }; } });
    fireEvent.click(screen.getByRole("button", { name: /^\d+ In review$/u }));
    press("Approve…");
    press("Approve and email");
    await waitFor(() => { expect(drawn).toBe(true); });
    await waitFor(() => { expect(screen.getByTestId("enquiry-list-count").textContent).toMatch(/^Showing all 2 /u); });
    expect(chip()).toBe("Approved");
    expect(screen.queryByRole("button", { name: "Approve…" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a decision that is slow to answer", () => {
  it("never holds the next enquiry, and shows its own question again when come back to", async () => {
    const first = held<Enquiry>();
    mocks.transitionEnquiry.mockReturnValueOnce(first.promise);
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    press("Decline and email");
    fireEvent.click(row(2));
    expect(screen.getByRole("button", { name: "Decline…" }).hasAttribute("disabled")).toBe(false);
    expect(screen.queryByText("Declining…")).toBeNull();
    fireEvent.click(row(1));
    expect(screen.getByRole("button", { name: "Declining…" }).hasAttribute("disabled")).toBe(true);
    expect(note().value).toBe(FULL);
    await first.answer(moved(1, "rejected"));
    expect(chip()).toBe("Declined");
    expect(mocks.transitionEnquiry).toHaveBeenCalledTimes(1);
  });

  it("is told by a notice that stays when it is refused after the person has moved on, and leaves what they type alone", async () => {
    const first = held<Enquiry>();
    mocks.transitionEnquiry.mockReturnValueOnce(first.promise);
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    press("Decline and email");
    fireEvent.click(row(2));
    press("Approve…");
    type("Deposit agreed by phone");
    note().focus();
    await first.refuse(new ApiError(403, "Not allowed", "FORBIDDEN"));
    expect(mocks.addToast).toHaveBeenCalledWith("Client 1’s status could not be changed. Your note is kept with it.", "error", { person: "user-elaine", stay: true });
    expect(note().value).toBe("Deposit agreed by phone");
    expect(document.activeElement).toBe(note());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(waiting()).toEqual(["Client 1"]);
  });

  it("is told by a notice when the person has left the desk", async () => {
    const first = held<Enquiry>();
    mocks.transitionEnquiry.mockReturnValueOnce(first.promise);
    const { unmount } = render(<EnquiriesView />);
    await open(1);
    press("Approve…");
    press("Approve and email");
    unmount();
    await first.refuse(new ApiError(403, "Not allowed", "FORBIDDEN"));
    expect(mocks.addToast).toHaveBeenCalledWith("Client 1’s status could not be changed.", "error", { person: "user-elaine", stay: true });
  });

  it("leaves a note alone that was changed since, on a desk come back to", async () => {
    const LATER = "The Saloon has gone too. Would the Sunday do?";
    const first = held<Enquiry>();
    mocks.transitionEnquiry.mockReturnValueOnce(first.promise);
    const { unmount } = render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    press("Decline and email");
    unmount();
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(LATER);
    await first.answer(moved(1, "rejected"));
    expect(note().value).toBe(LATER);
  });
});

describe("a decision that nobody answers", () => {
  async function decline(): Promise<void> {
    mocks.transitionEnquiry.mockRejectedValueOnce(NO_ANSWER);
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    press("Decline and email");
  }

  it("is shown as made when the enquiry, read again, has moved", async () => {
    mocks.getEnquiry.mockResolvedValue(moved(1, "rejected"));
    await decline();
    expect(await screen.findByText("The answer was lost, but it is declined now.")).toBeDefined();
    expect(chip()).toBe("Declined");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(unsavedWordsNamed("user-elaine")).toEqual([]);
  });

  it("says where the enquiry still is when it has not moved, with the note and the question as they were", async () => {
    mocks.getEnquiry.mockResolvedValue(enquiry(1));
    await decline();
    expect((await screen.findByRole("alert")).textContent).toBe("No answer came, and it is still in review. Press again: nothing is sent twice.");
    expect(note().value).toBe(FULL);
    expect(screen.getByRole("button", { name: "Decline and email" }).hasAttribute("disabled")).toBe(false);
  });

  it("says that nobody can tell while the enquiry cannot be read, and a second press is decided from the same status", async () => {
    mocks.getEnquiry.mockRejectedValue(NO_ANSWER);
    await decline();
    expect((await screen.findByRole("alert")).textContent)
      .toBe("No answer came, so nobody can tell yet whether it was declined. Press again when the connection is back: nothing is sent twice.");
    mocks.transitionEnquiry.mockRejectedValueOnce(new ApiError(409, "Changed", "ENQUIRY_STATUS_CHANGED"));
    mocks.getEnquiry.mockResolvedValue(moved(1, "rejected"));
    press("Decline and email");
    expect(await screen.findByText("This enquiry had already moved on. It is declined now.")).toBeDefined();
    expect(mocks.transitionEnquiry.mock.calls).toEqual([
      ["enquiry-1", "rejected", FULL, "under_review"], ["enquiry-1", "rejected", FULL, "under_review"],
    ]);
  });
});

describe("a decision pressed again after another enquiry was looked at", () => {
  it("is still decided from its own status, not from the other enquiry's", async () => {
    const first = held<Enquiry>();
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(1), enquiry(2, { state: "submitted" })]));
    mocks.transitionEnquiry.mockReturnValueOnce(first.promise);
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    press("Decline and email");
    await open(2);
    press("Start review with a note");
    press("Cancel");
    await open(1);
    mocks.getEnquiry.mockRejectedValue(NO_ANSWER);
    await first.refuse(NO_ANSWER);
    await screen.findByRole("alert");
    mocks.transitionEnquiry.mockResolvedValue(moved(1, "rejected"));
    press("Decline and email");
    await waitFor(() => { expect(chip()).toBe("Declined"); });
    expect(mocks.transitionEnquiry.mock.calls.map((call: readonly unknown[]) => call[3])).toEqual(["under_review", "under_review"]);
  });
});

describe("a deal made for an enquiry", () => {
  const made = { created: true, opportunity: { id: "opp-1" } };

  it("does not take the person out of another enquiry or out of their note: it is said, with the way to it", async () => {
    const deal = held<typeof made>();
    const onOpenOpportunity = vi.fn<(id: string) => void>();
    mocks.createOpportunityFromEnquiry.mockReturnValue(deal.promise);
    render(<EnquiriesView canCreateOpportunity onOpenOpportunity={onOpenOpportunity} />);
    await open(1);
    press("Create opportunity");
    fireEvent.click(row(2));
    // The deal being made is the first enquiry's own.
    expect(screen.getByRole("button", { name: "Create opportunity" }).hasAttribute("disabled")).toBe(false);
    press("Decline…");
    type(FULL);
    note().focus();
    await deal.answer(made);
    expect(onOpenOpportunity).not.toHaveBeenCalled();
    expect(note().value).toBe(FULL);
    expect(document.activeElement).toBe(note());
    expect(screen.getByText("The opportunity for Client 1 is in the pipeline.").closest('[role="status"]')).not.toBeNull();
    press("Open the opportunity");
    expect(onOpenOpportunity).toHaveBeenCalledWith("opp-1");
    expect(mocks.createOpportunityFromEnquiry).toHaveBeenCalledTimes(1);
  });

  it("is said over the open enquiry on a phone, where the list is hidden", async () => {
    wide = false;
    const deal = held<typeof made>();
    mocks.createOpportunityFromEnquiry.mockReturnValue(deal.promise);
    render(<EnquiriesView canCreateOpportunity onOpenOpportunity={vi.fn()} />);
    await open(1);
    press("Create opportunity");
    press("Back to enquiries");
    await open(2);
    await deal.answer(made);
    expect(within(panel(2)).getByText("The opportunity for Client 1 is in the pipeline.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: the opportunity for Client 1" }));
    expect(screen.queryByText("The opportunity for Client 1 is in the pipeline.")).toBeNull();
  });

  it("never brings back a person who has left the desk", async () => {
    const deal = held<typeof made>();
    const onOpenOpportunity = vi.fn<(id: string) => void>();
    mocks.createOpportunityFromEnquiry.mockReturnValue(deal.promise);
    const { unmount } = render(<EnquiriesView canCreateOpportunity onOpenOpportunity={onOpenOpportunity} />);
    await open(1);
    press("Create opportunity");
    unmount();
    await deal.answer(made);
    expect(onOpenOpportunity).not.toHaveBeenCalled();
    expect(mocks.addToast).toHaveBeenCalledWith("The opportunity for Client 1 is in the pipeline.", "success", { person: "user-elaine" });
  });

  it("passes on what the server says of an open deal to somebody who has moved on, never to try again", async () => {
    const words = "An open or won deal already stands for this enquiry's event, or an open one is waiting for it. Close or archive that one first, or make this deal without the enquiry.";
    const deal = held<typeof made>();
    mocks.createOpportunityFromEnquiry.mockReturnValueOnce(deal.promise);
    render(<EnquiriesView canCreateOpportunity onOpenOpportunity={vi.fn()} />);
    await open(1);
    press("Create opportunity");
    await open(2);
    await deal.refuse(new ApiError(409, words, "EVENT_HAS_OPEN_DEAL"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.addToast).toHaveBeenCalledWith(`The opportunity for Client 1 could not be created. ${words}`, "error", { person: "user-elaine", stay: true });
  });

  it("does not claim that nothing was made when no answer came", async () => {
    mocks.createOpportunityFromEnquiry.mockRejectedValueOnce(NO_ANSWER);
    render(<EnquiriesView canCreateOpportunity onOpenOpportunity={vi.fn()} />);
    await open(1);
    press("Create opportunity");
    expect((await screen.findByRole("alert")).textContent)
      .toBe("No answer came, so the opportunity may have been made. Press again: it opens the one there is, or makes it.");
  });
});

describe("the keyboard", () => {
  it("stays in Find when an enquiry asked for before it opened lands", async () => {
    const read = held<Enquiry>();
    mocks.getEnquiry.mockReturnValue(read.promise);
    mocks.getReplyAlarm.mockResolvedValue({
      thresholdHours: 24, asOf: new Date(NOW).toISOString(), overdue: 1, nextDueAt: null,
      longest: { id: "enquiry-9", arrivedAt: "2026-09-20T00:00:00.000Z" }, enquiries: [],
    });
    render(<>
      <EnquiriesView replyVenueId="venue-1" />
      <div role="dialog" aria-modal="true" aria-label="Find"><input aria-label="Find anything" /></div>
    </>);
    const button = await screen.findByRole("button", { name: "Open the longest unanswered" });
    button.focus();
    fireEvent.click(button);
    // It keeps the keyboard while it works, so Find can give it back.
    expect(document.activeElement).toBe(button);
    const field = screen.getByRole("textbox", { name: "Find anything" });
    field.focus();
    await read.answer(enquiry(9));
    expect(screen.getByRole("heading", { name: "Client 9", level: 2 })).toBeDefined();
    expect(document.activeElement).toBe(field);
  });

  it("goes to an enquiry that opens while nothing else has it", async () => {
    render(<EnquiriesView />);
    await open(1);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Client 1", level: 2 }));
  });
});

describe("a desk left open", () => {
  const comeBack = async (after: number): Promise<void> => {
    vi.setSystemTime(Date.now() + after);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await Promise.resolve(); });
  };

  it("reads its list and its counts again when it is come back to, and never says All caught up over a new enquiry", async () => {
    mocks.countEnquiryStages.mockResolvedValue(counts(0));
    mocks.listEnquiryPage.mockResolvedValue(page([]));
    render(<EnquiriesView />);
    expect(await screen.findByText("Nothing was waiting on you at 15:00. New enquiries show here when you come back to this page.")).toBeDefined();
    const arrived = enquiry(7, { state: "submitted" });
    mocks.countEnquiryStages.mockResolvedValue({ ...counts(1), longestWaiting: arrived });
    mocks.listEnquiryPage.mockResolvedValue(page([arrived]));
    // A glance away reads nothing: the database is left asleep.
    await comeBack(2 * MINUTE);
    expect(mocks.listEnquiryPage).toHaveBeenCalledTimes(1);
    await comeBack(6 * MINUTE);
    expect(await screen.findByRole("button", { name: rowTitled("Client 7") })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "All caught up" })).toBeNull();
    expect(mocks.listEnquiryPage).toHaveBeenCalledTimes(2);
  });

  it("keeps its rows, the open enquiry and the note being written while it reads, and when the read fails", async () => {
    render(<EnquiriesView />);
    await open(1);
    press("Decline…");
    type(FULL);
    note().focus();
    const again = held<EnquiryPage>();
    mocks.listEnquiryPage.mockReturnValue(again.promise);
    await comeBack(6 * MINUTE);
    expect(row(3)).toBeDefined();
    expect(screen.queryByText("Loading enquiries…")).toBeNull();
    await again.refuse(NO_ANSWER);
    expect(row(3)).toBeDefined();
    expect(note().value).toBe(FULL);
    expect(document.activeElement).toBe(note());
    expect(mocks.addToast).not.toHaveBeenCalled();
    // Come back to again, it tries again.
    mocks.listEnquiryPage.mockResolvedValue(page([enquiry(1), enquiry(2)]));
    await comeBack(MINUTE);
    await waitFor(() => { expect(screen.queryByRole("button", { name: rowTitled("Client 3") })).toBeNull(); });
    expect(note().value).toBe(FULL);
  });
});
