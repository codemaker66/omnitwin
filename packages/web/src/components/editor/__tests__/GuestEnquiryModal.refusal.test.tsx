import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { VenueDetail } from "../../../api/spaces.js";

// ---------------------------------------------------------------------------
// A guest the enquiry route refuses for its hourly limit (T-963) reads the
// route's own words, which say when they can send again, and loses nothing
// they typed: the fields keep it, and so does the draft kept for the plan, so
// closing and opening the form brings it back. The real client posts to a
// stand-in network, as the browser would.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ getVenue: vi.fn() }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const { GuestEnquiryModal } = await import("../GuestEnquiryModal.js");
import { useEditorStore } from "../../../stores/editor-store.js";

const PLAN = "0f0f0f0f-0000-4000-8000-000000000021";
const WORDS = "This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.";
const rooms: VenueDetail = {
  id: "venue-open-evening", name: "Open Evening Rooms", slug: "open-evening-rooms", address: "1 Example Street",
  logoUrl: null, brandColour: null, spaces: [],
};

function refusal(): Response {
  return {
    ok: false, status: 429, headers: new Headers({ "Retry-After": "2220" }),
    json: () => Promise.resolve({ error: WORDS, code: "RATE_LIMITED" }),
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

describe("GuestEnquiryModal when the enquiry route refuses for its hourly limit", () => {
  it("says when the guest can send again, in the route's own words, and keeps everything typed", async () => {
    fetchMock.mockResolvedValue(refusal());
    await open();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" }));

    expect(await screen.findByText(WORDS)).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(typed()).toEqual({ email: "guest@example.test", guests: "120", message: "Ceilidh after dinner." });
    expect(screen.queryByText("Layout sent")).toBeNull();

    // Closed and opened again, the draft is still there to send later.
    cleanup();
    await open();
    expect(typed()).toEqual({ email: "guest@example.test", guests: "120", message: "Ceilidh after dinner." });
  });
});
