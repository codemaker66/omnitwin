import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { VenueDetail } from "../../../api/spaces.js";

// ---------------------------------------------------------------------------
// A guest the enquiry route refuses for one of its limits (T-963) is told what
// was not sent, which limit was met, when they can send it again and how to
// ring the venue; and loses nothing they typed: the fields keep it, and so
// does the draft kept for the plan. The same is said when the refusal came
// after the form was put away, with the wait as it stands when it is opened.
// The real client posts to a stand-in network, which answers with the route's
// own refusal: 429, RATE_LIMITED, and details naming the limit and the wait, as
// the route's PostgreSQL cases assert it. What the form says of each Send
// beside the others is GuestEnquiryModal.sending.test.tsx.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ getVenue: vi.fn() }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const { GuestEnquiryModal } = await import("../GuestEnquiryModal.js");
import { useEditorStore } from "../../../stores/editor-store.js";

const PLAN = "0f0f0f0f-0000-4000-8000-000000000021";
const NOW = Date.parse("2026-12-22T19:30:00Z");
const MINUTE = 60_000;
/** The route's four limits, each 37 minutes before it takes the sender again but for the posts of one minute. */
const LIMITS = {
  plan: { max: 10, seconds: 37 * 60 },
  email: { max: 10, seconds: 37 * 60 },
  network: { max: 60, seconds: 37 * 60 },
  posts: { max: 100, seconds: 40 },
} as const;
type Limit = keyof typeof LIMITS;
const rooms: VenueDetail = {
  id: "venue-open-evening", name: "Open Evening Rooms", slug: "open-evening-rooms", address: "1 Example Street",
  logoUrl: null, brandColour: null, spaces: [],
};

function refusal(limit: Limit): Response {
  const { max, seconds } = LIMITS[limit];
  return {
    ok: false, status: 429, headers: new Headers({ "Retry-After": String(seconds) }),
    json: () => Promise.resolve({
      error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { limit, max, retryAfterSeconds: seconds },
    }),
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

const said = (): string => screen.getByRole("alert").textContent ?? "";
/** What a form opened on the plan says before anything else can be sent. */
const saidOnOpening = (): string => screen.getByTestId("enquiry-before").textContent ?? "";

/** One Send whose refusal comes after its form was put away, at NOW. */
async function refusedWhileAway(limit: Limit): Promise<void> {
  let refuse: (answer: Response) => void = () => undefined;
  fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { refuse = resolve; }));
  await open();
  fill();
  fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" }));
  await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); });
  cleanup();
  await act(async () => { refuse(refusal(limit)); await new Promise((wake) => { setTimeout(wake, 0); }); });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  sessionStorage.clear();
  fetchMock.mockReset();
  mocks.getVenue.mockReset();
  mocks.getVenue.mockResolvedValue(rooms);
  useEditorStore.setState({ configId: PLAN, venueId: rooms.id, isPublicPreview: true });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  useEditorStore.getState().reset();
});

describe("GuestEnquiryModal when the enquiry route refuses for its limits", () => {
  it("keeps everything typed, in the fields and in the plan's draft, and never says the layout was sent", async () => {
    fetchMock.mockResolvedValue(refusal("plan"));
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

  it.each([
    // The plan's own ten are enquiries the venue has: the layout did reach it.
    ["plan", "This enquiry was not sent. The team already has this plan: it has been sent 10 times in the last hour. "
      + "Nothing you typed is lost. You can send it again in 37 minutes, or ring the venue."],
    ["email", "Your layout was not sent. This email address has sent 10 enquiries in the last hour. "
      + "Nothing you typed is lost. You can send it again in 37 minutes, or ring the venue."],
    ["network", "Your layout was not sent. Many enquiries have been sent from this network in the last hour. "
      + "Nothing you typed is lost. You can send it again in 37 minutes, or ring the venue."],
    ["posts", "Your layout was not sent. Too many enquiries are coming from this network just now. "
      + "Nothing you typed is lost. You can send it again in a minute, or ring the venue."],
  ] as const)("says what was not sent, that the %s limit was met, and when it can be sent again", async (limit, words) => {
    fetchMock.mockResolvedValue(refusal(limit));
    await open();
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" }));
    await waitFor(() => { expect(said()).toBe(words); });
  });

  it.each([
    ["plan", "The last enquiry you sent did not reach the venue. The team already has this plan: it had been sent 10 times in an hour."],
    ["email", "The layout you sent before did not reach the venue. The email address it gave had sent 10 enquiries in an hour."],
    ["network", "The layout you sent before did not reach the venue. Many enquiries had been sent from the same network in an hour."],
  ] as const)("says the same on the next opening of a refusal for the %s limit that came while the form was put away, with the wait as it stands", async (limit, words) => {
    await refusedWhileAway(limit);
    vi.setSystemTime(NOW + 5 * MINUTE);
    await open();
    expect(saidOnOpening()).toBe(`${words} Nothing you typed is lost. You can send it again in 32 minutes, or ring the venue.`);
    expect(typed()).toEqual({ email: "guest@example.test", guests: "120", message: "Ceilidh after dinner." });
    cleanup();
    // The wait has run out: it says so, and claims no wait that is over.
    vi.setSystemTime(NOW + 38 * MINUTE);
    await open();
    expect(saidOnOpening()).toBe(`${words} Nothing you typed is lost. You can send it again now, or ring the venue.`);
  });

  it("claims no wait for a refusal this tab kept from before the limits had names", async () => {
    sessionStorage.setItem(`venviewer.enquiry-sends.${PLAN}`, JSON.stringify({
      arrived: false, unanswered: 0, refusedWith: { kind: "limit", clearsAt: NOW + 12 * MINUTE },
    }));
    await open();
    expect(saidOnOpening()).toBe("The layout you sent before did not reach the venue. A limit on enquiries was reached. "
      + "Nothing you typed is lost. Send it again later, or ring the venue.");
  });
});
