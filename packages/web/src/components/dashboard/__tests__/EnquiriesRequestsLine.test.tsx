import { act, cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReplyAlarm } from "@omnitwin/types";
import type { EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { forgetAllDeskWords } from "../desk-words.js";

// ---------------------------------------------------------------------------
// The first screen after signing in says how many requests nobody has
// answered, and leads to the one to answer first: one press (T-1117). Nothing
// at all where none waits, where it is not known, and for whoever may not
// answer one.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    countDepositsToCome: vi.fn(), countEnquiryStages: vi.fn(), countRequestsWaiting: vi.fn(), getReplyAlarm: vi.fn(), getVenue: vi.fn(), listEnquiryPage: vi.fn(),
  },
}));

vi.mock("../../../api/enquiries.js", () => ({
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: mocks.countEnquiryStages,
  getEnquiry: vi.fn(),
  getEnquiryHistory: vi.fn(),
  getReplyAlarm: mocks.getReplyAlarm,
  listEnquiryPage: mocks.listEnquiryPage,
  recordFirstResponse: vi.fn(),
  transitionEnquiry: vi.fn(),
}));
vi.mock("../../../api/requests.js", () => ({ countRequestsWaiting: mocks.countRequestsWaiting }));
vi.mock("../../../api/proposals.js", () => ({ countDepositsToCome: mocks.countDepositsToCome }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
vi.mock("../../../api/diary.js", () => ({ getCalendar: vi.fn(), listEnquiryBookings: vi.fn() }));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const HREF = "/hallkeeper/today?request=first";
const PAGE: EnquiryPage = { rows: [], total: 0, limit: 20, offset: 0, order: "created_desc" };
const COUNTS: EnquiryStageCounts = {
  all: 0, byState: { submitted: 0, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null,
};
const QUIET: ReplyAlarm = { thresholdHours: 24, asOf: new Date(NOW).toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null };

function open(props: { readonly requestsHref?: string | null; readonly replyVenueId?: string | null } = {}): void {
  render(
    <MemoryRouter>
      <EnquiriesView replyVenueId="venue-1" depositsHref="/dashboard?view=proposals&deposit=to_come" requestsHref={HREF} {...props} />
    </MemoryRouter>,
  );
}

/** Every answer the desk asked for has been given and drawn. */
async function settled(): Promise<void> {
  await screen.findByRole("heading", { name: "No enquiries yet" });
  await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.listEnquiryPage.mockResolvedValue(PAGE);
  mocks.countEnquiryStages.mockResolvedValue(COUNTS);
  mocks.getReplyAlarm.mockResolvedValue(QUIET);
  mocks.getVenue.mockRejectedValue(new Error("not asked here"));
  mocks.countDepositsToCome.mockResolvedValue(0);
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
});

describe("the requests that wait, on the first screen", () => {
  it.each([
    [1, "1 request waiting", "open it on the Day Board"],
    [2, "2 requests waiting", "open the first on the Day Board"],
  ])("are said in one line that opens the first of them: %i", async (count, words, leads) => {
    mocks.countRequestsWaiting.mockResolvedValue(count);
    open();
    const link = await screen.findByRole("link", { name: `${words}: ${leads}` });
    expect(link.textContent).toBe(words);
    expect(link.getAttribute("href")).toBe(HREF);
    expect(mocks.countRequestsWaiting).toHaveBeenCalledTimes(1);
  });

  it("come before the deposits: somebody is waiting for the one, and nobody for the other", async () => {
    mocks.countRequestsWaiting.mockResolvedValue(2);
    mocks.countDepositsToCome.mockResolvedValue(3);
    open();
    await settled();
    const line = screen.getByRole("list", { name: "Waiting on other desks" });
    expect(within(line).getAllByRole("link").map((link) => link.textContent)).toEqual(["2 requests waiting", "3 deposits not on record"]);
  });

  it("are not spoken of where none waits, nor where they cannot be counted, and the desk works on", async () => {
    mocks.countRequestsWaiting.mockResolvedValue(0);
    open();
    await settled();
    expect(mocks.countRequestsWaiting).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("requests-waiting")).toBeNull();
    cleanup();
    // An API from before the count, or no answer at all.
    mocks.countRequestsWaiting.mockRejectedValue(new Error("offline"));
    open();
    await settled();
    expect(screen.queryByTestId("requests-waiting")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { name: "Enquiries", level: 1 })).toBeDefined();
  });

  it.each([
    ["who may not answer them", { requestsHref: null }],
    ["outside the venue's commercial team", { replyVenueId: null }],
  ])("are not asked for by somebody %s", async (_, props) => {
    mocks.countRequestsWaiting.mockResolvedValue(2);
    open(props);
    await settled();
    expect(mocks.countRequestsWaiting).not.toHaveBeenCalled();
    expect(screen.queryByTestId("requests-waiting")).toBeNull();
  });
});
