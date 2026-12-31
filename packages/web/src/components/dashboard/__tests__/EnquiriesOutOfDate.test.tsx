import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VENUE_ACCESS_ENQUIRY_TYPE } from "@omnitwin/types";
import type { Enquiry } from "../../../api/enquiries.js";
import { forgetAllDeskWords } from "../desk-words.js";
import { EnquiriesView } from "../EnquiriesView.js";

// ---------------------------------------------------------------------------
// The Enquiries desk and a proposal whose booking was moved after it was sent
// (T-948): the panel says so to the venue's commercial team, and asks nothing
// for anybody the API would refuse, nor for a record that has no proposal.
// ---------------------------------------------------------------------------

const { mocks, auth } = vi.hoisted(() => ({
  mocks: { getEnquiryOutOfDate: vi.fn(), listEnquiryPage: vi.fn() },
  auth: { user: { id: "u1", name: "Morag Reid", role: "sales", venueId: "venue-1", platformRole: "none" } },
}));

vi.mock("../../../api/enquiries.js", async () => ({
  ...(await import("../../../test/replies-from-here.js")).noRepliesFromHere,
  COUNTED_ENQUIRY_STATES: ["submitted", "under_review", "approved", "rejected", "withdrawn"],
  countEnquiryStages: () => Promise.resolve({ all: 1, byState: { submitted: 1, under_review: 0, approved: 0, rejected: 0, withdrawn: 0 }, longestWaiting: null }),
  getEnquiry: vi.fn(),
  getEnquiryHistory: () => Promise.resolve([]),
  getEnquiryOutOfDate: mocks.getEnquiryOutOfDate,
  listEnquiryPage: mocks.listEnquiryPage,
  transitionEnquiry: vi.fn(),
}));
vi.mock("../../../api/spaces.js", () => ({
  getVenue: () => Promise.resolve({ id: "venue-1", name: "Trades Hall Glasgow", slug: "trades-hall", address: "", logoUrl: null, brandColour: null, spaces: [] }),
}));
vi.mock("../../../api/crm.js", () => ({ createOpportunityFromEnquiry: vi.fn() }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));
vi.mock("../../ai/AIDraftPanel.js", () => ({ AIDraftPanel: () => null }));
vi.mock("../notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../stores/auth-store.js", () => ({
  useAuthStore: Object.assign(
    (selector: (state: typeof auth) => unknown): unknown => selector(auth), { getState: () => auth, subscribe: () => () => undefined },
  ),
}));

const enquiry = (over: Partial<Enquiry> = {}): Enquiry => ({
  id: "enquiry-a", venueId: "venue-1", spaceId: "space-1", configurationId: null, userId: null, guestEmail: null, guestPhone: null, guestName: null,
  state: "approved", name: "Ailsa Grant", email: "ailsa@example.test", preferredDate: "2027-03-13", eventType: "wedding", estimatedGuests: 120, message: null,
  createdAt: "2027-01-20T10:00:00.000Z", updatedAt: "2027-01-20T10:00:00.000Z", ...over,
});

async function open(of: Enquiry): Promise<void> {
  mocks.listEnquiryPage.mockResolvedValue({ rows: [of], total: 1, limit: 20, offset: 0, order: "created_desc" });
  render(<MemoryRouter><EnquiriesView /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: /^Ailsa Grant,/u }));
  await screen.findByRole("heading", { level: 2, name: "Ailsa Grant" });
}

beforeEach(() => {
  auth.user = { ...auth.user, role: "sales" };
  mocks.getEnquiryOutOfDate.mockReset().mockResolvedValue([{
    id: "p1", title: "A spring wedding", outOfDate: { madeFor: "2027-03-13", heldOn: [{ from: "2027-03-12", to: "2027-03-12" }], bookingId: null, takesFrom: null, readsIt: false },
  }]);
});
afterEach(() => { cleanup(); forgetAllDeskWords(); });

describe("an enquiry whose client has a proposal for a day the hall is not held for any more", () => {
  it.each(["admin", "manager", "staff", "sales"])("says so in its panel to %s", async (role) => {
    auth.user = { ...auth.user, role };
    await open(enquiry());
    expect((await screen.findByTestId("out-of-date-mark")).textContent).toBe("Out of date: made for Saturday 13 March, the hall is held for Friday 12 March.");
    expect(screen.getByRole("link", { name: "Open “A spring wedding”" }).getAttribute("href")).toBe("/dashboard?view=proposals&proposal=p1");
    expect(mocks.getEnquiryOutOfDate).toHaveBeenCalledWith("enquiry-a", expect.any(AbortSignal));
  });

  it.each([
    ["a hallkeeper, who reads no proposal", "hallkeeper", {}],
    ["one that was never sent", "staff", { state: "draft" }],
    ["somebody who asked for access and books nothing", "staff", { eventType: VENUE_ACCESS_ENQUIRY_TYPE, state: "submitted" }],
  ] as const)("asks nothing for %s", async (_what, role, over) => {
    auth.user = { ...auth.user, role };
    await open(enquiry(over));
    await waitFor(() => { expect(screen.getByRole("heading", { level: 2, name: "Ailsa Grant" })).toBeTruthy(); });
    await new Promise((resolve) => { setTimeout(resolve, 350); });
    expect(mocks.getEnquiryOutOfDate).not.toHaveBeenCalled();
    expect(screen.queryByTestId("enquiry-out-of-date")).toBeNull();
  });
});
