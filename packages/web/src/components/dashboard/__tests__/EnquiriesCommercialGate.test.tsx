import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIAssistantStatus } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import type { Enquiry, EnquiryPage, EnquiryStageCounts } from "../../../api/enquiries.js";
import type { VenueDetail } from "../../../api/spaces.js";
import { forgetAllDeskWords } from "../desk-words.js";
import { EnquiriesView } from "../EnquiriesView.js";
import { canOpenDashboardView } from "../../../pages/DashboardPage.js";

// ---------------------------------------------------------------------------
// Who is offered "Create opportunity" on the Enquiries desk.
//
// POST /crm/from-enquiry/:id admits the venue's commercial team only
// (canManageCommercial). A hallkeeper reads and triages the inbox but cannot
// create an opportunity, so offering them the button was an invitation to a
// 403 and a red toast. The desk offers it in two places — the next step of an
// approved enquiry, and the tools of any other that was sent — and both follow
// one flag passed down from the dashboard. The control is hidden, never
// disabled: a role that cannot take the action is not shown it. Nor is anyone
// shown it on a draft, which the server makes no opportunity of.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: {
    addToast: vi.fn(),
    countEnquiryStages: vi.fn(),
    createOpportunityFromEnquiry: vi.fn(),
    getEnquiry: vi.fn(),
    getEnquiryHistory: vi.fn(),
    getEnquiryPlan: vi.fn(),
    getVenue: vi.fn(),
    listEnquiryPage: vi.fn(),
    transitionEnquiry: vi.fn(),
    /** Whoever reads, where it matters to a case that they may make the venue's moves. */
    reader: {} as Partial<{ readonly role: string; readonly venueId: string; readonly platformRole: string }>,
  },
}));

vi.mock("../../../api/enquiries.js", () => ({
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: mocks.countEnquiryStages,
  getEnquiry: mocks.getEnquiry,
  getEnquiryHistory: mocks.getEnquiryHistory,
  getEnquiryPlan: mocks.getEnquiryPlan,
  listEnquiryPage: mocks.listEnquiryPage,
  transitionEnquiry: mocks.transitionEnquiry,
}));

vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));

vi.mock("../../../api/crm.js", () => ({
  createOpportunityFromEnquiry: mocks.createOpportunityFromEnquiry,
}));

// Drafting is not what this suite exercises; no provider is configured.
vi.mock("../../../api/ai-assistant.js", () => ({
  getAIAssistantStatus: (): Promise<AIAssistantStatus> =>
    Promise.resolve({ configured: false, provider: null, model: null, disabledReason: null }),
  draftEnquirySummary: (): Promise<never> => Promise.reject(new Error("no provider is configured")),
}));

vi.mock("../../ai/AIDraftPanel.js", () => ({
  AIDraftPanel: () => <div>AI draft</div>,
}));

vi.mock("../../../stores/toast-store.js", () => ({
  useToastStore: (
    selector: (state: { readonly addToast: typeof mocks.addToast }) => unknown,
  ): unknown => selector({ addToast: mocks.addToast }),
}));

vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: (
    selector: (state: { readonly user: { readonly name: string } }) => unknown,
  ): unknown => selector({ user: { name: "Desk fixture", ...mocks.reader } }),
}));

function enquiry(state: string): Enquiry {
  return {
    id: "enquiry-a", venueId: "venue-1", spaceId: "space-1", configurationId: null, userId: "user-1",
    guestEmail: null, guestPhone: null, guestName: null, state, name: "Alice", email: "alice@example.com",
    preferredDate: null, eventType: null, estimatedGuests: null, message: null,
    createdAt: "2026-09-20T10:00:00.000Z", updatedAt: "2026-09-20T10:00:00.000Z",
  };
}

function page(rows: readonly Enquiry[]): EnquiryPage {
  return { rows: [...rows], total: rows.length, limit: 20, offset: 0, order: "created_desc" };
}

function counts(): EnquiryStageCounts {
  return { all: 1, byState: { submitted: 1, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null };
}

const VENUE: VenueDetail = {
  id: "venue-1", name: "Trades Hall Glasgow", slug: "trades-hall", address: "85 Glassford Street",
  logoUrl: null, brandColour: null, spaces: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reader = {};
  mocks.countEnquiryStages.mockResolvedValue(counts());
  mocks.getEnquiryHistory.mockResolvedValue([]);
  mocks.getEnquiryPlan.mockReturnValue(new Promise(() => undefined));
  mocks.getVenue.mockResolvedValue(VENUE);
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
});

async function openAlice(
  state: string,
  props: { readonly canCreateOpportunity?: boolean; readonly onOpenOpportunity?: (opportunityId: string) => void },
  facts: Partial<Enquiry> = {},
): Promise<void> {
  mocks.listEnquiryPage.mockResolvedValue(page([{ ...enquiry(state), ...facts }]));
  render(<EnquiriesView {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Alice,/u }));
  // The record itself is always readable: the gate removes an invitation to a
  // 403, never the enquiry.
  expect(await screen.findByRole("heading", { level: 2, name: "Alice" })).toBeTruthy();
}

describe("Create opportunity is offered only to the commercial team", () => {
  it.each(["submitted", "under_review", "approved"])("offers it on a %s enquiry when the actor may create one", async (state) => {
    await openAlice(state, { canCreateOpportunity: true });
    const buttons = screen.getAllByTestId("create-opportunity-from-enquiry");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toContain("Create opportunity");
    fireEvent.click(buttons[0] as HTMLElement);
    expect(mocks.createOpportunityFromEnquiry).toHaveBeenCalledWith("enquiry-a");
  });

  it.each(["submitted", "under_review", "approved"])("hides it on a %s enquiry when the API would refuse the actor", async (state) => {
    await openAlice(state, { canCreateOpportunity: false });
    expect(screen.queryByTestId("create-opportunity-from-enquiry")).toBeNull();
    expect(screen.queryByRole("button", { name: /Create opportunity/u })).toBeNull();
  });

  it("does not offer it on a draft, which nobody has sent", async () => {
    await openAlice("draft", { canCreateOpportunity: true });
    expect(screen.getByText("Draft. There is no next step from here.")).toBeTruthy();
    expect(screen.queryByTestId("create-opportunity-from-enquiry")).toBeNull();
    // With nothing else to offer, the section is not there at all.
    expect(screen.queryByRole("heading", { name: "Tools" })).toBeNull();
  });

  it("keeps the layout of a draft that has one", async () => {
    await openAlice("draft", { canCreateOpportunity: true }, { configurationId: "layout-1" });
    expect(screen.getByRole("link", { name: /^Open their layout/u }).getAttribute("href")).toBe("/plan/layout-1");
    expect(screen.queryByTestId("create-opportunity-from-enquiry")).toBeNull();
  });

  it.each([
    [false, "Their layout is as it was when they sent this enquiry."],
    [true, "Their layout has been changed since they sent this enquiry."],
  ])("says beside the layout whether it is still what came with the enquiry, also once it is in review: %s", async (savedSince, words) => {
    mocks.reader = { role: "admin", venueId: "venue-1", platformRole: "none" };
    const planSent = { version: 1, sentAt: "2026-09-20T10:00:00.000Z", savedSince };
    mocks.getEnquiry.mockResolvedValue({ ...enquiry("submitted"), configurationId: "layout-1", planSent });
    await openAlice("submitted", { canCreateOpportunity: false }, { configurationId: "layout-1", planSent });
    await screen.findByText(words);
    const link = screen.getByRole("link", { name: /^Open their layout/u });
    expect(document.getElementById(link.getAttribute("aria-describedby") ?? "")?.textContent).toBe(words);
    // The answer to a move leaves it out.
    mocks.transitionEnquiry.mockResolvedValue({ ...enquiry("under_review"), configurationId: "layout-1" });
    fireEvent.click(screen.getByRole("button", { name: "Start review" }));
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Start review" })).toBeNull(); });
    expect(screen.getByText(words)).toBeTruthy();
  });

  it("a layout that was changed after the list was read is not called as it was when the enquiry is opened", async () => {
    const planSent = { version: 1, sentAt: "2026-09-20T10:00:00.000Z", savedSince: false };
    const answers: ((read: Enquiry) => void)[] = [];
    mocks.getEnquiry.mockImplementation(() => new Promise<Enquiry>((resolve) => { answers.push(resolve); }));
    await openAlice("submitted", { canCreateOpportunity: false }, { configurationId: "layout-1", planSent });
    // Nobody knows yet, and nothing is said.
    expect(screen.queryByText(/^Their layout/u)).toBeNull();
    answers.at(-1)?.({ ...enquiry("submitted"), configurationId: "layout-1", planSent: { ...planSent, savedSince: true } });
    expect(await screen.findByText("Their layout has been changed since they sent this enquiry.")).toBeTruthy();
  });

  it("where whether it has changed cannot be read, nothing is said of that, and the layout can be opened", async () => {
    const planSent = { version: 1, sentAt: "2026-09-20T10:00:00.000Z", savedSince: false };
    for (const reads of [() => Promise.reject(new Error("no answer")), () => Promise.resolve({ ...enquiry("submitted"), configurationId: "layout-1" })]) {
      mocks.getEnquiry.mockReset().mockImplementation(reads);
      await openAlice("submitted", { canCreateOpportunity: false }, { configurationId: "layout-1", planSent });
      await waitFor(() => { expect(mocks.getEnquiry).toHaveBeenCalledTimes(1); });
      await Promise.resolve();
      expect(screen.queryByText(/^Their layout/u)).toBeNull();
      expect(screen.getByRole("link", { name: /^Open their layout/u })).toBeTruthy();
      expect(mocks.addToast).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("opened again, it is read again", async () => {
    const planSent = { version: 1, sentAt: "2026-09-20T10:00:00.000Z", savedSince: false };
    mocks.getEnquiry.mockResolvedValue({ ...enquiry("submitted"), configurationId: "layout-1", planSent });
    await openAlice("submitted", { canCreateOpportunity: false }, { configurationId: "layout-1", planSent });
    await screen.findByText("Their layout is as it was when they sent this enquiry.");
    fireEvent.click(screen.getByRole("button", { name: /^(Close|Back)/u }));
    mocks.getEnquiry.mockResolvedValue({ ...enquiry("submitted"), configurationId: "layout-1", planSent: { ...planSent, savedSince: true } });
    fireEvent.click(await screen.findByRole("button", { name: /^Alice,/u }));
    expect(await screen.findByText("Their layout has been changed since they sent this enquiry.")).toBeTruthy();
    expect(screen.queryByText("Their layout is as it was when they sent this enquiry.")).toBeNull();
  });

  it("says nothing of a layout that no version came of, and asks for nothing", async () => {
    await openAlice("submitted", { canCreateOpportunity: false }, { configurationId: "layout-1" });
    expect(screen.getByRole("link", { name: /^Open their layout/u }).hasAttribute("aria-describedby")).toBe(false);
    expect(screen.queryByText(/^Their layout/u)).toBeNull();
    expect(mocks.getEnquiry).not.toHaveBeenCalled();
  });

  it.each(["rejected", "withdrawn"])("still offers it on a %s enquiry", async (state) => {
    await openAlice(state, { canCreateOpportunity: true });
    expect(screen.getAllByTestId("create-opportunity-from-enquiry")).toHaveLength(1);
  });

  it("keeps the rest of an approved enquiry's next step for a reader who cannot create", async () => {
    await openAlice("approved", { canCreateOpportunity: false });
    expect(screen.getByText("Approved. An opportunity carries it on to a proposal.")).toBeTruthy();
  });

  it("FAILS CLOSED: a mount that forgets the flag gets no button", async () => {
    // The default is the whole point. A permission flag that defaults to
    // "allowed" means any future surface mounting this view without thinking
    // about roles silently offers the commercial control to everyone. A
    // missing button is a visible bug; a wrongly-offered one is not.
    await openAlice("submitted", {});
    expect(screen.queryByTestId("create-opportunity-from-enquiry")).toBeNull();
  });
});

describe("the capability the dashboard passes down", () => {
  // One definition on the client: the button and the Pipeline tab are gated by
  // the same predicate, so they cannot disagree about who is commercial. It
  // mirrors canManageCommercial on POST /crm/from-enquiry/:id.
  it.each([
    ["admin", true],
    ["manager", true],
    ["staff", true],
    ["sales", true],
    ["hallkeeper", false],
    ["planner", false],
    ["client", false],
    ["caterer", false],
  ] as const)("role %s may create an opportunity: %s", (role, expected) => {
    expect(canOpenDashboardView("pipeline", role, "none")).toBe(expected);
  });

  it("admits a Venviewer platform admin whatever its venue role", () => {
    expect(canOpenDashboardView("pipeline", "planner", "admin")).toBe(true);
  });
});

// Roadmap N6: pressing Create opportunity lands on the deal, selected in the
// pipeline, whether the press made it or found the one an earlier press made.
describe("Create opportunity lands on the deal", () => {
  it("opens the pipeline on the deal it made, and on the same deal when pressed again", async () => {
    const onOpenOpportunity = vi.fn<(opportunityId: string) => void>();
    mocks.createOpportunityFromEnquiry
      .mockResolvedValueOnce({ created: true, opportunity: { id: "opp-1" } })
      .mockResolvedValueOnce({ created: false, opportunity: { id: "opp-1" } });
    await openAlice("approved", { canCreateOpportunity: true, onOpenOpportunity });
    fireEvent.click(screen.getByTestId("create-opportunity-from-enquiry"));
    await waitFor(() => { expect(onOpenOpportunity).toHaveBeenCalledWith("opp-1"); });
    fireEvent.click(screen.getByTestId("create-opportunity-from-enquiry"));
    await waitFor(() => { expect(onOpenOpportunity).toHaveBeenCalledTimes(2); });
    expect(onOpenOpportunity.mock.calls).toEqual([["opp-1"], ["opp-1"]]);
    // The deal is the confirmation; no notice claims it was opened elsewhere.
    expect(mocks.addToast).not.toHaveBeenCalled();
  });

  it("says to close the open deal first when the enquiry's event already has one, never to try again", async () => {
    const words = "An open or won deal already stands for this enquiry's event, or an open one is waiting for it. Close or archive that one first, or make this deal without the enquiry.";
    mocks.createOpportunityFromEnquiry.mockRejectedValueOnce(new ApiError(409, words, "EVENT_HAS_OPEN_DEAL"));
    await openAlice("under_review", { canCreateOpportunity: true });
    fireEvent.click(screen.getByTestId("create-opportunity-from-enquiry"));
    expect((await screen.findByRole("alert")).textContent).toBe(words);
  });

  it("says beside the button when the deal could not be made, and goes nowhere", async () => {
    const onOpenOpportunity = vi.fn<(opportunityId: string) => void>();
    mocks.createOpportunityFromEnquiry.mockRejectedValueOnce(new ApiError(403, "Not allowed", "FORBIDDEN"));
    await openAlice("under_review", { canCreateOpportunity: true, onOpenOpportunity });
    fireEvent.click(screen.getByTestId("create-opportunity-from-enquiry"));
    expect((await screen.findByRole("alert")).textContent).toBe("The opportunity could not be created. Nothing was changed; try again.");
    expect(onOpenOpportunity).not.toHaveBeenCalled();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });
});
