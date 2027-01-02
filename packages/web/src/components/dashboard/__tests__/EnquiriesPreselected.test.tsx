import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as enquiriesApi from "../../../api/enquiries.js";
import type { Enquiry } from "../../../api/enquiries.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { EnquiriesView } from "../EnquiriesView.js";

// ---------------------------------------------------------------------------
// An enquiry opened by its address, or from a client, is read by itself beside
// the list, so the stage filter never hides it. The list can answer first and
// the person act on what it shows: the enquiry's own read, asked before that
// and landing after it, is then the older copy, and must not undo the change.
// ---------------------------------------------------------------------------

vi.mock("../../../api/enquiries.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/enquiries.js")>(),
  countEnquiryStages: vi.fn(), getEnquiry: vi.fn(), getEnquiryHistory: vi.fn(), listEnquiryPage: vi.fn(), transitionEnquiry: vi.fn(),
}));
vi.mock("../../../api/spaces.js", () => ({ getVenue: () => Promise.reject(new Error("Not needed here")) }));
vi.mock("../../../hooks/use-ai-drafts-available.js", () => ({ useAIDraftsAvailable: () => false }));

const AS_LISTED: Enquiry = {
  id: "enquiry-1", venueId: "venue-1", spaceId: "space-1", configurationId: null, userId: "user-1", guestEmail: null, guestPhone: null,
  guestName: null, state: "submitted", name: "Alice", email: "alice@example.test", preferredDate: null, eventType: null, estimatedGuests: null,
  message: null, createdAt: "2026-09-20T10:00:00.000Z", updatedAt: "2026-09-20T10:00:00.000Z",
};

afterEach(() => {
  cleanup();
  act(() => { useAuthStore.getState().setUser(null); });
});

describe("the enquiry a page opened with", () => {
  it("keeps the change made while its own read was still on the way", async () => {
    useAuthStore.getState().setUser({
      id: "staff-1", email: "staff@example.test", name: "Elaine MacGregor", role: "staff", platformRole: "none", venueId: "venue-1",
    });
    let answer: (enquiry: Enquiry) => void = () => undefined;
    const read = new Promise<Enquiry>((resolve) => { answer = resolve; });
    vi.mocked(enquiriesApi.getEnquiry).mockReturnValue(read);
    vi.mocked(enquiriesApi.getEnquiryHistory).mockResolvedValue([]);
    vi.mocked(enquiriesApi.countEnquiryStages).mockRejectedValue(new Error("Not needed here"));
    vi.mocked(enquiriesApi.listEnquiryPage).mockResolvedValue({ rows: [AS_LISTED], total: 1, limit: 20, offset: 0, order: "created_desc" });
    vi.mocked(enquiriesApi.transitionEnquiry).mockResolvedValue({ ...AS_LISTED, state: "under_review", updatedAt: "2026-09-20T11:00:00.000Z" });
    render(<EnquiriesView initialSelectedId={AS_LISTED.id} />);

    fireEvent.click(await screen.findByRole("button", { name: "Start review" }));
    expect(await screen.findByRole("button", { name: "Approve…" })).toBeDefined();
    await act(async () => { answer(AS_LISTED); await read; });

    expect(screen.getByRole("button", { name: "Approve…" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
  });
});
