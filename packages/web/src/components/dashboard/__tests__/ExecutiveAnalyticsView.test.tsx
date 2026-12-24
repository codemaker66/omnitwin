import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { VenueDashboardAnalytics } from "@omnitwin/types";

const { getVenueDashboardAnalyticsMock, getPipelineSummaryMock, listVenuesMock, authState } = vi.hoisted(() => ({
  getVenueDashboardAnalyticsMock: vi.fn(),
  getPipelineSummaryMock: vi.fn(),
  listVenuesMock: vi.fn(),
  authState: {
    user: {
      id: "00000000-0000-4000-8000-000000004010",
      role: "admin",
      platformRole: "none" as "none" | "operator" | "admin",
      venueId: "00000000-0000-4000-8000-000000004003" as string | null,
      email: "venue-admin@example.test",
      name: "Venue admin",
    },
  },
}));

vi.mock("../../../api/revenue-analytics.js", () => ({
  getVenueDashboardAnalytics: getVenueDashboardAnalyticsMock,
  getPipelineSummary: getPipelineSummaryMock,
}));

vi.mock("../../../api/spaces.js", () => ({
  listVenues: listVenuesMock,
}));

type MockUser = typeof authState.user;

vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: (selector: (state: { user: MockUser }) => unknown): unknown =>
    selector({ user: authState.user }),
}));

import { ExecutiveAnalyticsView } from "../ExecutiveAnalyticsView.js";

beforeEach(() => {
  authState.user = { ...authState.user, platformRole: "none" };
  listVenuesMock.mockResolvedValue([
    { id: "00000000-0000-4000-8000-000000004003", name: "Trades Hall Glasgow" },
    { id: "00000000-0000-4000-8000-000000004004", name: "Second venue" },
  ]);
});

afterEach(() => {
  cleanup();
  getVenueDashboardAnalyticsMock.mockReset();
  getPipelineSummaryMock.mockReset();
  listVenuesMock.mockReset();
});

function dashboardData(): VenueDashboardAnalytics {
  return {
    generatedAt: "2026-06-12T11:30:00.000Z",
    currency: "GBP",
    pipelineValueMinor: 1_250_000,
    enquiryConversionPercent: 42,
    proposalStatusCounts: {
      draft: 1,
      sent: 2,
      accepted: 1,
      changes_requested: 1,
    },
    roomUtilisation: [{
      spaceId: "00000000-0000-4000-8000-000000004001",
      roomName: "Grand Hall",
      bookedEvents: 2,
      proposedEvents: 5,
      utilisationPercent: 40,
      reviewBottlenecks: 3,
    }],
    revenueScenarios: [{
      id: "00000000-0000-4000-8000-000000004002",
      venueId: "00000000-0000-4000-8000-000000004003",
      eventId: null,
      configurationId: null,
      quoteId: null,
      name: "Dinner upsell option",
      scenarioKind: "manual",
      status: "draft",
      currency: "GBP",
      plannedGuestCount: 120,
      estimatedRevenueMinor: 1_250_000,
      estimatedCostMinor: 420_000,
      estimatedMarginMinor: 830_000,
      comfortStatus: "warning",
      reviewGateCount: 2,
      createdBy: null,
      createdAt: "2026-06-12T11:00:00.000Z",
      updatedAt: "2026-06-12T11:00:00.000Z",
    }],
    comfortFloorWarnings: ["Aisle spacing needs review."],
    reviewBottlenecks: ["Dinner upsell option: 2 review gates"],
    disclosure: "Commercial planning insight - review constraints preserved",
  };
}

describe("ExecutiveAnalyticsView", () => {
  it("renders revenue metrics with comfort and review constraints visible", async () => {
    getVenueDashboardAnalyticsMock.mockResolvedValue(dashboardData());
    render(<ExecutiveAnalyticsView />);

    expect(screen.getByText("Loading commercial planning data")).toBeDefined();
    await waitFor(() => {
      expect(screen.getByText("Executive analytics")).toBeDefined();
    });

    expect(screen.getByText("£12,500")).toBeDefined();
    expect(screen.getByText("42%")).toBeDefined();
    expect(screen.getByText("Grand Hall")).toBeDefined();
    expect(screen.getByText("Dinner upsell option")).toBeDefined();
    expect(screen.getByText("Aisle spacing needs review.")).toBeDefined();
    expect(screen.getByText("Dinner upsell option: 2 review gates")).toBeDefined();
  });

  it("names the conversion figure for what it measures, and reads money and comfort in words", async () => {
    getVenueDashboardAnalyticsMock.mockResolvedValue(dashboardData());
    render(<ExecutiveAnalyticsView />);
    await screen.findByText("Executive analytics");

    expect(screen.getByText("Accepted per enquiry")).toBeDefined();
    expect(screen.getByText("Accepted proposals as a share of enquiries")).toBeDefined();
    expect(screen.queryByText("Enquiry conversion")).toBeNull();
    // Whole pounds read without pence; a raw enum never reaches the page.
    expect(screen.getByText("£12,500 revenue · £8,300 margin")).toBeDefined();
    expect(screen.getByText("Tight in places · 2 review gates")).toBeDefined();
    const bodyText = document.body.textContent ?? "";
    expect(bodyText).not.toMatch(/GBP \d|Comfort status|review gate\(s\)/u);
  });

  it.each([
    { percent: 100, accepted: 2, enquiries: 1, value: "200%", note: "2 accepted proposals, 1 enquiry" },
    { percent: 100, accepted: 3, enquiries: 3, value: "100%", note: "3 accepted proposals, 3 enquiries" },
    { percent: 0, accepted: 0, enquiries: 4, value: "0%", note: "0 accepted proposals, 4 enquiries" },
    { percent: 0, accepted: 2, enquiries: 0, value: "No enquiries", note: "2 accepted proposals, and no enquiry to set beside them" },
  ])("shows $accepted accepted for $enquiries enquiries as $value", async ({ percent, accepted, enquiries, value, note }) => {
    getVenueDashboardAnalyticsMock.mockResolvedValue({ ...dashboardData(), enquiryConversionPercent: percent });
    getPipelineSummaryMock.mockResolvedValue({ enquiryCount: enquiries, acceptedProposalCount: accepted });
    render(<ExecutiveAnalyticsView />);
    const tile = (await screen.findByText("Accepted per enquiry")).parentElement;
    expect(tile?.textContent).toBe(`Accepted per enquiry${value}${note}`);
  });

  it("claims no rate at either end when the counts cannot be read, and keeps the rest of the page", async () => {
    getVenueDashboardAnalyticsMock.mockResolvedValue({ ...dashboardData(), enquiryConversionPercent: 100 });
    getPipelineSummaryMock.mockRejectedValue(new Error("offline"));
    render(<ExecutiveAnalyticsView />);
    const tile = (await screen.findByText("Accepted per enquiry")).parentElement;
    expect(tile?.textContent).toBe("Accepted per enquiryNot knownThe number of enquiries could not be read. Refresh to try again.");
    expect(screen.getByText("£12,500")).toBeDefined();
  });

  it("asks for no counts where the percentage already says it", async () => {
    getVenueDashboardAnalyticsMock.mockResolvedValue(dashboardData());
    render(<ExecutiveAnalyticsView />);
    expect(await screen.findByText("42%")).toBeDefined();
    expect(getPipelineSummaryMock).not.toHaveBeenCalled();
  });

  it("reads the list of venues again after it failed, without leaving the page", async () => {
    authState.user = { ...authState.user, platformRole: "admin", venueId: null };
    listVenuesMock.mockReset();
    listVenuesMock.mockRejectedValueOnce(new Error("offline"));
    listVenuesMock.mockResolvedValue([{ id: "00000000-0000-4000-8000-000000004004", name: "Second venue" }]);
    render(<ExecutiveAnalyticsView />);
    expect((await screen.findByRole("alert")).textContent).toContain("The list of venues could not be read.");
    fireEvent.click(screen.getByRole("button", { name: "Read it again" }));
    expect(await screen.findByRole("option", { name: "Second venue" })).toBeDefined();
    expect(screen.queryByText("The list of venues could not be read.")).toBeNull();
  });

  it("lets another venue be chosen where one venue's figures cannot be read", async () => {
    authState.user = { ...authState.user, platformRole: "admin", venueId: null };
    getVenueDashboardAnalyticsMock.mockRejectedValueOnce(new Error("That venue's figures are unavailable."));
    getVenueDashboardAnalyticsMock.mockResolvedValue({ ...dashboardData(), pipelineValueMinor: 300_000 });
    render(<ExecutiveAnalyticsView />);
    await screen.findByRole("option", { name: "Second venue" });
    fireEvent.change(screen.getByTestId("analytics-venue-picker"), { target: { value: "00000000-0000-4000-8000-000000004003" } });
    await screen.findByText("That venue's figures are unavailable.");
    fireEvent.change(screen.getByTestId("analytics-venue-picker"), { target: { value: "00000000-0000-4000-8000-000000004004" } });
    expect(await screen.findByText("£3,000")).toBeDefined();
    expect(getVenueDashboardAnalyticsMock).toHaveBeenLastCalledWith("00000000-0000-4000-8000-000000004004", expect.any(AbortSignal));
  });

  it("keeps dashboard copy inside safe planning language", async () => {
    getVenueDashboardAnalyticsMock.mockResolvedValue(dashboardData());
    render(<ExecutiveAnalyticsView />);

    await waitFor(() => {
      expect(screen.getByText("Executive analytics")).toBeDefined();
    });

    const bodyText = document.body.textContent ?? "";
    expect(bodyText).not.toMatch(/certified safe/i);
    expect(bodyText).not.toMatch(/legally compliant/i);
    expect(bodyText).not.toMatch(/approved for occupancy/i);
    expect(bodyText).not.toMatch(/guaranteed accessible/i);
  });

  it("counts a room's holds in the house's words, and one bottleneck as one", async () => {
    const data = dashboardData();
    getVenueDashboardAnalyticsMock.mockResolvedValue({
      ...data,
      roomUtilisation: data.roomUtilisation.map((room) => ({ ...room, reviewBottlenecks: 1 })),
    });
    render(<ExecutiveAnalyticsView />);

    expect(await screen.findByText("2 confirmed · 5 provisional · 1 review bottleneck")).toBeDefined();
    expect(document.body.textContent ?? "").not.toMatch(/pencil/iu);
  });

  it("asks a platform admin which venue before reporting anyone's numbers", async () => {
    authState.user = { ...authState.user, platformRole: "admin", venueId: null };
    getVenueDashboardAnalyticsMock.mockResolvedValue(dashboardData());
    render(<ExecutiveAnalyticsView />);

    // Nothing is requested until a venue is named: the API requires one, and
    // the old behaviour was to ask anyway and render the 400 as an error.
    expect(await screen.findByText("Choose a venue")).toBeDefined();
    expect(getVenueDashboardAnalyticsMock).not.toHaveBeenCalled();

    const picker = await screen.findByTestId("analytics-venue-picker");
    await waitFor(() => { expect(screen.getByText("Trades Hall Glasgow")).toBeDefined(); });
    fireEvent.change(picker, { target: { value: "00000000-0000-4000-8000-000000004004" } });

    await waitFor(() => {
      expect(getVenueDashboardAnalyticsMock)
        .toHaveBeenCalledWith("00000000-0000-4000-8000-000000004004", expect.any(AbortSignal));
    });
    expect(await screen.findByText("Executive analytics")).toBeDefined();
  });

  it("drops a read that no longer belongs to what the page shows, however late it arrives (dash-ops-5)", async () => {
    // The page starts reading for the account's own venue; the account then
    // turns out to be a platform admin, so the page asks which venue instead.
    let answerFirst = (_data: VenueDashboardAnalytics): void => undefined;
    const signals: AbortSignal[] = [];
    getVenueDashboardAnalyticsMock.mockImplementation((_venueId: string | undefined, signal: AbortSignal) => {
      signals.push(signal);
      return signals.length === 1
        ? new Promise<VenueDashboardAnalytics>((resolve) => { answerFirst = resolve; })
        : Promise.resolve({ ...dashboardData(), pipelineValueMinor: 300_000 });
    });
    const { rerender } = render(<ExecutiveAnalyticsView />);
    await waitFor(() => { expect(signals).toHaveLength(1); });
    authState.user = { ...authState.user, platformRole: "admin", venueId: null };
    rerender(<ExecutiveAnalyticsView />);
    expect(await screen.findByText("Choose a venue")).toBeDefined();
    expect(signals[0]?.aborted).toBe(true);

    // The first read's figures arrive now, and are not shown.
    answerFirst(dashboardData());
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.queryByText("£12,500")).toBeNull();
    expect(screen.getByText("Choose a venue")).toBeDefined();

    // The venue chosen is the one reported.
    await waitFor(() => { expect(screen.getByText("Second venue")).toBeDefined(); });
    fireEvent.change(screen.getByTestId("analytics-venue-picker"), { target: { value: "00000000-0000-4000-8000-000000004004" } });
    expect(await screen.findByText("£3,000")).toBeDefined();
  });

  it("asks a venue user for nothing — their own venue is their scope", async () => {
    getVenueDashboardAnalyticsMock.mockResolvedValue(dashboardData());
    render(<ExecutiveAnalyticsView />);

    await waitFor(() => { expect(screen.getByText("Executive analytics")).toBeDefined(); });
    expect(getVenueDashboardAnalyticsMock).toHaveBeenCalledWith(undefined, expect.any(AbortSignal));
    expect(screen.queryByTestId("analytics-venue-picker")).toBeNull();
  });

  it("shows no card at all where there is no data, rather than an empty one", async () => {
    getVenueDashboardAnalyticsMock.mockResolvedValue({
      ...dashboardData(),
      revenueScenarios: [],
      comfortFloorWarnings: [],
      reviewBottlenecks: [],
    });
    render(<ExecutiveAnalyticsView />);

    await waitFor(() => { expect(screen.getByText("Executive analytics")).toBeDefined(); });
    // The three cards that no venue can ever fill today are simply absent.
    expect(screen.queryByText("Revenue scenario")).toBeNull();
    expect(screen.queryByText("Comfort floor warnings")).toBeNull();
    expect(screen.queryByText("Review bottlenecks")).toBeNull();
    // And none of the "nothing recorded" reassurance the data cannot support.
    const bodyText = document.body.textContent ?? "";
    expect(bodyText).not.toContain("No comfort floor warnings recorded.");
    expect(bodyText).not.toContain("No review bottlenecks recorded.");
    expect(bodyText).not.toContain("Create a revenue scenario");
    // The figures that ARE real stay.
    expect(screen.getByText("£12,500")).toBeDefined();
    expect(screen.getByText("Grand Hall")).toBeDefined();
  });

  it("labels the pipeline figure with the definition it actually uses", async () => {
    getVenueDashboardAnalyticsMock.mockResolvedValue(dashboardData());
    render(<ExecutiveAnalyticsView />);

    await waitFor(() => { expect(screen.getByText("Executive analytics")).toBeDefined(); });
    expect(screen.getByText("Pipeline value")).toBeDefined();
    expect(screen.getByText("Open opportunities only")).toBeDefined();
  });

  it("surfaces analytics failures with a retry path", async () => {
    getVenueDashboardAnalyticsMock
      .mockRejectedValueOnce(new Error("analytics offline"))
      .mockResolvedValueOnce(dashboardData());

    render(<ExecutiveAnalyticsView />);

    expect(await screen.findByText("Analytics unavailable")).toBeDefined();
    expect(document.body.textContent).toContain("analytics offline");
    fireEvent.click(screen.getByRole("button", { name: "Retry analytics" }));

    await waitFor(() => {
      expect(screen.getByText("Executive analytics")).toBeDefined();
    });
    expect(getVenueDashboardAnalyticsMock).toHaveBeenCalledTimes(2);
  });
});
