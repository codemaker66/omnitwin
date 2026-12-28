import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReplyAlarm } from "@omnitwin/types";
import type { EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { forgetAllDeskWords } from "../desk-words.js";

// ---------------------------------------------------------------------------
// The first screen after signing in says how many accepted proposals have an
// agreement that nobody has signed, and leads to them: one press, then the
// proposal, then the signature written down (T-1115). It stands before the
// deposits, and each is said without waiting for the other.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    countAgreementsUnsigned: vi.fn(), countDepositsToCome: vi.fn(), countEnquiryStages: vi.fn(), getReplyAlarm: vi.fn(), getVenue: vi.fn(), listEnquiryPage: vi.fn(),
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
vi.mock("../../../api/proposals.js", () => ({ countAgreementsUnsigned: mocks.countAgreementsUnsigned, countDepositsToCome: mocks.countDepositsToCome }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
vi.mock("../../../api/diary.js", () => ({ getCalendar: vi.fn(), listEnquiryBookings: vi.fn() }));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => <div>AI draft</div> }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const AGREEMENTS = "/dashboard?view=proposals&agreement=unsigned";
const DEPOSITS = "/dashboard?view=proposals&deposit=to_come";
const PAGE: EnquiryPage = { rows: [], total: 0, limit: 20, offset: 0, order: "created_desc" };
const COUNTS: EnquiryStageCounts = {
  all: 0, byState: { submitted: 0, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null,
};
const QUIET: ReplyAlarm = { thresholdHours: 24, asOf: new Date(NOW).toISOString(), overdue: 0, longest: null, enquiries: [], nextDueAt: null };

function open(props: { readonly agreementsHref?: string | null; readonly replyVenueId?: string | null } = {}): void {
  render(<MemoryRouter><EnquiriesView replyVenueId="venue-1" depositsHref={DEPOSITS} agreementsHref={AGREEMENTS} {...props} /></MemoryRouter>);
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
  mocks.countDepositsToCome.mockResolvedValue(2);
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
});

describe("the agreements not signed, on the first screen", () => {
  it("are said before the deposits, in a line that opens them", async () => {
    mocks.countAgreementsUnsigned.mockResolvedValue(1);
    open();
    const link = await screen.findByRole("link", { name: "1 agreement not signed: show them on the Proposals desk" });
    expect(link.getAttribute("href")).toBe(AGREEMENTS);
    await screen.findByTestId("deposits-not-on-record");
    expect(screen.getAllByRole("link").map((each) => each.textContent).filter((words) => words !== null && words.includes(" not ")))
      .toEqual(["1 agreement not signed", "2 deposits not on record"]);
  });

  it.each([["there is none", 0], ["the API does not say", null]])("are not spoken of where %s, and the deposits still are", async (_, count) => {
    mocks.countAgreementsUnsigned.mockResolvedValue(count);
    open();
    await settled();
    expect(mocks.countAgreementsUnsigned).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("agreements-not-signed")).toBeNull();
    expect(screen.getByTestId("deposits-not-on-record")).toBeDefined();
  });

  it("take nothing else with them where they cannot be read", async () => {
    mocks.countAgreementsUnsigned.mockRejectedValue(new Error("offline"));
    open();
    await settled();
    expect(screen.queryByTestId("agreements-not-signed")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("deposits-not-on-record")).toBeDefined();
  });

  it.each([
    ["who has no address for them", { agreementsHref: null }],
    ["outside the venue's commercial team", { replyVenueId: null }],
  ])("are not asked for by somebody %s", async (_, props) => {
    mocks.countAgreementsUnsigned.mockResolvedValue(2);
    open(props);
    await settled();
    expect(mocks.countAgreementsUnsigned).not.toHaveBeenCalled();
    expect(screen.queryByTestId("agreements-not-signed")).toBeNull();
  });
});
