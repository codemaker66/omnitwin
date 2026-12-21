import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { VenueDetail } from "../../../api/spaces.js";

// ---------------------------------------------------------------------------
// A guest the enquiry route refuses for its limits (T-963) loses nothing they
// typed: the fields keep it, and so does the draft kept for the plan, so
// closing the form and opening it again brings it back to send later; and the
// form never says the layout was sent. The real client posts to a stand-in
// network, which answers with the route's own refusal: 429, RATE_LIMITED, and
// details naming the limit and the wait, as the route's PostgreSQL cases
// assert it. How the form words a refusal is the form's own, and is not
// pinned here.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ getVenue: vi.fn() }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const { GuestEnquiryModal } = await import("../GuestEnquiryModal.js");
import { useEditorStore } from "../../../stores/editor-store.js";

const PLAN = "0f0f0f0f-0000-4000-8000-000000000021";
/** The route's refusal for a plan sent ten times in the hour, 37 minutes before it is taken again. */
const ROUTE_REFUSAL = {
  error: "This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.",
  code: "RATE_LIMITED",
  details: { limit: "plan", max: 10, retryAfterSeconds: 37 * 60 },
};
const rooms: VenueDetail = {
  id: "venue-open-evening", name: "Open Evening Rooms", slug: "open-evening-rooms", address: "1 Example Street",
  logoUrl: null, brandColour: null, spaces: [],
};

function refusal(): Response {
  return {
    ok: false, status: 429, headers: new Headers({ "Retry-After": "2220" }),
    json: () => Promise.resolve(ROUTE_REFUSAL),
  } as Response;
}

async function open(): Promise<void> {
  render(<GuestEnquiryModal configId={PLAN} onClose={() => { /* noop */ }} />);
  await screen.findByText("Your details are shared only with the Open Evening Rooms events team.");
}

function fill(): void {
  fireEvent.change(screen.getByLabelText(/email/iu), { target: { value: "guest@example.test" } });
  fireEvent.change(screen.getByLabelText("Guest count"), { target: { value: "120" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Anything else?" }), { target: { value: "Ceilidh after dinner." } });
}

function typed(): { email: string; guests: string; message: string } {
  return {
    email: screen.getByLabelText<HTMLInputElement>(/email/iu).value,
    guests: screen.getByLabelText<HTMLInputElement>("Guest count").value,
    message: screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Anything else?" }).value,
  };
}

beforeEach(() => {
  sessionStorage.clear();
  fetchMock.mockReset();
  mocks.getVenue.mockReset();
  mocks.getVenue.mockResolvedValue(rooms);
  useEditorStore.setState({ configId: PLAN, venueId: rooms.id, isPublicPreview: true });
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
});

describe("GuestEnquiryModal when the enquiry route refuses for its limits", () => {
  it("keeps everything typed, in the fields and in the plan's draft, and never says the layout was sent", async () => {
    fetchMock.mockResolvedValue(refusal());
    await open();
    fill();
    const send = screen.getByRole("button", { name: "Send to Events Team" });
    fireEvent.click(send);

    // One request, answered with the route's refusal; then Send is no longer busy.
    await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(screen.getByRole("button", { name: "Send to Events Team" }).getAttribute("aria-busy")).toBe("false"); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(typed()).toEqual({ email: "guest@example.test", guests: "120", message: "Ceilidh after dinner." });
    expect(screen.queryByText("Layout sent")).toBeNull();

    // Closed and opened again, the draft is still there to send later.
    cleanup();
    await open();
    expect(typed()).toEqual({ email: "guest@example.test", guests: "120", message: "Ceilidh after dinner." });
  });
});
