import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { ClerkAuthBridge } from "../ClerkAuthBridge.js";
import { WorkspaceAccessGate } from "../WorkspaceAccessGate.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ApiError } from "../../../api/client.js";
import { READING_LIMIT_MS } from "../../../api/reading-limit.js";
import type { AuthSessionUser } from "../../../api/auth.js";
import { forgetProposalMemory, rememberDraft } from "../../dashboard/proposals/proposal-memory.js";
import { letPageGo } from "../../../lib/page-leave.js";

const mocks = vi.hoisted(() => ({
  getCurrentAuthUser: vi.fn<() => Promise<AuthSessionUser>>(),
  getToken: vi.fn<() => Promise<string | null>>(),
  /** The provider's request that ends every session of this browser. */
  endSessions: vi.fn<() => Promise<void>>(),
  /** Where a full page load takes the page. */
  goesTo: vi.fn<(address: string) => void>(),
  openUserProfile: vi.fn<() => void>(),
  submitGuestEnquiry: vi.fn<(input: unknown) => Promise<unknown>>(),
  /** The sign-in provider's own state: "error" once its script has failed to load. */
  clerk: { status: "ready" as "loading" | "ready" | "degraded" | "error" },
  identity: { isLoaded: true, isSignedIn: true,
    user: { id: "clerk_elaine", primaryEmailAddress: { emailAddress: "elaine@example.test", verification: { status: "verified" as "verified" | "unverified" } },
      publicMetadata: { role: "admin", platformRole: "admin", venueId: "untrusted" } } },
}));

vi.mock("@clerk/react", () => ({
  useUser: () => mocks.identity,
  useAuth: () => ({ getToken: mocks.getToken }),
  useClerk: () => ({ client: { signedInSessions: [], removeSessions: mocks.endSessions }, setActive: () => Promise.resolve(),
    openUserProfile: mocks.openUserProfile, status: mocks.clerk.status }),
}));
vi.mock("../../../api/auth.js", () => ({ getCurrentAuthUser: mocks.getCurrentAuthUser }));
vi.mock("../../../api/configurations.js", () => ({ submitGuestEnquiry: mocks.submitGuestEnquiry }));

const venueAdmin: AuthSessionUser = { id: "db-user", email: "elaine@example.test", name: "Elaine",
  role: "admin", platformRole: "none", venueId: "trades-hall" };

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function Flow(): React.ReactElement {
  return <><ClerkAuthBridge /><WorkspaceAccessGate><div>Venue operations</div></WorkspaceAccessGate></>;
}

/** The same, on a page whose address may name a venue, as the venue's own planner address does. */
function FlowAt({ path }: { readonly path: string }): React.ReactElement {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/v/:venueSlug/plan" element={<Flow />} />
        <Route path="*" element={<Flow />} />
      </Routes>
    </MemoryRouter>
  );
}

/** A way to another address that is not on the card, as the browser's own history is. */
function GoTo({ path }: { readonly path: string }): React.ReactElement {
  const navigate = useNavigate();
  return <button type="button" onClick={() => { void navigate(path); }}>Go to {path}</button>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentAuthUser.mockReset();
  mocks.openUserProfile.mockReset();
  mocks.submitGuestEnquiry.mockReset();
  mocks.clerk.status = "ready";
  mocks.identity.isLoaded = true;
  mocks.identity.isSignedIn = true;
  mocks.identity.user.id = "clerk_elaine";
  mocks.identity.user.primaryEmailAddress.emailAddress = "elaine@example.test";
  mocks.identity.user.primaryEmailAddress.verification.status = "verified";
  useAuthStore.getState().logout();
  useAuthStore.setState({ accessRetry: 0 });
  mocks.getToken.mockResolvedValue("test-token");
  // The page is left through location.assign, which jsdom does not carry out.
  const here = window.location;
  vi.stubGlobal("location", { get href() { return here.href; }, get pathname() { return here.pathname; }, get search() { return here.search; }, get hash() { return here.hash; }, assign: mocks.goesTo });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  forgetProposalMemory();
  letPageGo(false);
});

describe("authoritative account access", () => {
  it("waits for API confirmation instead of trusting Clerk role metadata", async () => {
    const request = deferred<AuthSessionUser>();
    mocks.getCurrentAuthUser.mockReturnValue(request.promise);
    render(<Flow />);
    expect(screen.queryByText("Venue operations")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Checking access");
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    await act(async () => { request.resolve(venueAdmin); await request.promise; });
    expect(screen.getByText("Venue operations")).toBeDefined();
    expect(useAuthStore.getState().user?.platformRole).toBe("none");
    expect(useAuthStore.getState().user?.id).toBe("db-user");
  });

  it("shows pending access for an uninvited account and can accept a later grant", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    expect(screen.queryByRole("button", { name: "Open account settings" })).toBeNull();
    expect(screen.getByText("elaine@example.test")).toBeDefined();
    expect(screen.queryByText("Venue operations")).toBeNull();
    mocks.getCurrentAuthUser.mockResolvedValueOnce(venueAdmin);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    await screen.findByText("Venue operations");
    expect(useAuthStore.getState().user?.venueId).toBe("trades-hall");
  });

  it("lets an uninvited account ask for access instead of leaving it a dead end", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-1" });
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    // A way back to the public site, not only a way out of the account.
    expect(screen.getByRole("link", { name: "Back to Venviewer" }).getAttribute("href")).toBe("/");
    // The name at the top leads out too: the planner it led to is behind this same card.
    expect(screen.getByRole("link", { name: "Venviewer" }).getAttribute("href")).toBe("/");

    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    // This page's address names no venue, so the form says where the request
    // is recorded before anything is sent, and where to turn for any other
    // venue. It promises a record, not a reader or a reply.
    expect(screen.getByText("A request sent here is recorded for Trades Hall Glasgow, with this email address. "
      + "For another venue, ask your contact there to invite this email.")).toBeDefined();
    fireEvent.change(screen.getByLabelText("A note with your request (optional)"),
      { target: { value: "I run the Saturday ceilidh." } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });

    expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith({
      venueSlug: "trades-hall-glasgow",
      source: "website",
      email: "elaine@example.test",
      eventType: "venue-access",
      message: "Venue access request from elaine@example.test. I run the Saturday ceilidh.",
    }, { stopAfterMs: 35_000 });
    // The gate's own pending copy is also a status region, so match the text.
    expect((await screen.findByText(/Request recorded/)).textContent)
      .toBe("Request recorded for Trades Hall Glasgow, with elaine@example.test.");
    expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/reply|alone/u);
  });

  it("sends a request made on a venue's own planner address to that venue, and never to another in its place", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-2" });
    render(<FlowAt path="/v/city-rooms/plan" />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    // Said before anything is sent: which venue it is recorded for, what goes
    // with it, and no promise that this venue takes requests here (the enquiry
    // route takes them only for the venues it publishes), nor of who reads it.
    expect(screen.getByText("A request sent here is recorded for the venue at /v/city-rooms/plan, with this email address. "
      + "If that venue takes no requests here, you are told when you send, and nothing is sent for another venue instead.")).toBeDefined();
    fireEvent.change(screen.getByLabelText("A note with your request (optional)"), { target: { value: "I book the Tuesday dance class." } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });

    expect(mocks.submitGuestEnquiry).toHaveBeenCalledExactlyOnceWith({
      venueSlug: "city-rooms",
      source: "website",
      email: "elaine@example.test",
      eventType: "venue-access",
      message: "Venue access request from elaine@example.test. I book the Tuesday dance class.",
    }, { stopAfterMs: 35_000 });
    expect((await screen.findByText(/Request recorded/)).textContent)
      .toBe("Request recorded for the venue at /v/city-rooms/plan, with elaine@example.test.");
    expect(document.body.textContent).not.toMatch(/reply|alone/u);
    // Nothing on the card names a venue the request did not go to.
    expect(document.body.textContent).not.toContain("Trades Hall");
  });

  it("says so when the venue of the address takes no requests, and hands the person's details to nobody else", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(404, "Venue not found", "NOT_FOUND"));
    render(<FlowAt path="/v/city-rooms/plan" />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "I book the Tuesday dance class." } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });

    expect((await screen.findByText(/It takes no requests here\./)).textContent)
      .toBe("To reach the venue at /v/city-rooms/plan, ask your contact there to invite elaine@example.test. It takes no requests here.");
    expect(screen.queryByText(/Request recorded/)).toBeNull();
    // One attempt, to the venue of the address: no second one to a different venue.
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledOnce();
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith(expect.objectContaining({ venueSlug: "city-rooms" }), { stopAfterMs: 35_000 });
    // What was typed is still there to copy.
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("I book the Tuesday dance class.");
    // Sending again cannot help: no button invites it.
    expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
  });

  it("keeps a request retryable when a \"not found\" comes from something other than the enquiry route", async () => {
    // A proxy or a missing deployment answers 404 without the route's own code: the venue is not known to be closed.
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(404, "Not Found", "UNKNOWN"));
    render(<FlowAt path="/v/city-rooms/plan" />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    expect((await screen.findByText(/did not send/)).textContent).toBe("That request did not send. Please try again.");
    expect(screen.queryByText(/It takes no requests here\./)).toBeNull();
    expect(screen.getByRole("button", { name: "Send request" })).toBeDefined();
  });

  it.each([
    ["no answer came", new ApiError(0, "Network error", "NETWORK_ERROR")],
    ["the server failed", new ApiError(503, "Unavailable", "SERVER_ERROR")],
    // An answer that came and could not be read is not a refusal: the request may be recorded.
    ["the answer could not be read", new SyntaxError("Unexpected end of JSON input")],
  ])("says a request may have arrived when %s, and that sent again unchanged it goes once", async (_case, failure) => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockRejectedValueOnce(failure).mockResolvedValueOnce({ id: "enq-5" });
    render(<FlowAt path="/v/city-rooms/plan" />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    expect((await screen.findByText(/could not confirm/)).textContent)
      .toBe("We could not confirm that this request arrived. Send it again: unchanged, it goes once.");
    expect(screen.queryByText(/did not send/)).toBeNull();
    expect(screen.queryByText(/It takes no requests here\./)).toBeNull();
    // The choice stays the person's.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(2);
    await screen.findByText(/Request recorded/);
  });

  it.each(["/v/trades-hall-glasgow/plan", "/v/trades-hall/plan"])("files a request made at %s with Trades Hall, under the slug the enquiry route knows", async (path) => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-3" });
    render(<FlowAt path={path} />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    // The address has already said which venue: no pointer to another one.
    expect(screen.getByText("A request sent here is recorded for Trades Hall Glasgow, with this email address.")).toBeDefined();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ venueSlug: "trades-hall-glasgow" }), { stopAfterMs: 35_000 });
    expect((await screen.findByText(/Request recorded/)).textContent)
      .toBe("Request recorded for Trades Hall Glasgow, with elaine@example.test.");
  });

  describe("on the sign-in page, on the way to a venue's own planner address", () => {
    let before = "";
    beforeEach(() => { before = window.location.href; });
    afterEach(() => { window.history.replaceState(null, "", before); });

    /** The sign-in page as an event link reaches it, with the address to return to. */
    function signInPageReturningTo(returnTo: string): void {
      const path = `/login?${new URLSearchParams({ returnTo }).toString()}`;
      window.history.replaceState(null, "", path);
      render(<FlowAt path={path} />);
    }

    it("files a request with the venue of the planner address the person returns to", async () => {
      mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-6" });
      signInPageReturningTo("/v/city-rooms/plan?event=ev-1");
      await screen.findByRole("heading", { name: "Venue access pending" });
      fireEvent.click(screen.getByRole("button", { name: "Request access" }));
      expect(screen.getByText(/^A request sent here is recorded for the venue at \/v\/city-rooms\/plan,/u)).toBeDefined();
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ venueSlug: "city-rooms" }), { stopAfterMs: 35_000 });
      expect((await screen.findByText(/Request recorded/)).textContent)
        .toBe("Request recorded for the venue at /v/city-rooms/plan, with elaine@example.test.");
      expect(document.body.textContent).not.toContain("Trades Hall");
    });

    it.each(["/plan", "https://elsewhere.example.test/v/city-rooms/plan"])("files it with Trades Hall when the return address %s names no venue's planner of this site", async (returnTo) => {
      mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-7" });
      signInPageReturningTo(returnTo);
      await screen.findByRole("heading", { name: "Venue access pending" });
      fireEvent.click(screen.getByRole("button", { name: "Request access" }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ venueSlug: "trades-hall-glasgow" }), { stopAfterMs: 35_000 });
    });
  });

  describe("where the page is an event's own, or \"Your events\"", () => {
    const EVENT = "/events/0b5f2c1e-7a55-4c1d-9a51-6f0f3a1d2c44";
    const NOT_LINKED = "This event is not linked to the account you are signed in with. If the venue invited you, sign in with the address it wrote to.";
    const NONE_LINKED = "No event is linked to the account you are signed in with. If a venue invited you, sign in with the address it wrote to.";
    let before = "";
    beforeEach(() => { before = window.location.href; });
    afterEach(() => { window.history.replaceState(null, "", before); });

    function cardAt(path: string): void {
      window.history.replaceState(null, "", path);
      render(<FlowAt path={path} />);
    }
    const toSignIn = (returnTo: string): string => `/login?${new URLSearchParams({ returnTo }).toString()}`;

    it.each([
      ["an event's page", EVENT, "Your event", EVENT],
      ["an event's page, further down", `${EVENT}?day=2027-06-12#requests`, "Your event", `${EVENT}?day=2027-06-12#requests`],
      ["\"Your events\"", "/events", "Your events", "/events"],
      ["the sign-in page on the way to an event", toSignIn(EVENT), "Your event", EVENT],
      ["the sign-up page on the way to \"Your events\"", "/register?returnTo=%2Fevents", "Your events", "/events"],
    ])("says at %s which address to sign in with, and keeps the page's own through signing in as somebody else", async (_where, path, heading, address) => {
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      mocks.endSessions.mockResolvedValue();
      cardAt(path);
      await screen.findByRole("heading", { name: heading });
      expect(screen.getByRole("status").textContent).toBe(heading === "Your event" ? NOT_LINKED : NONE_LINKED);
      expect(screen.getByText("elaine@example.test")).toBeDefined();
      expect(screen.getByText("If it has not, ask your contact there to invite this address.")).toBeDefined();
      // Nothing there speaks of a venue's team, or asks to join one.
      expect(document.body.textContent).not.toMatch(/Venue access pending|grant this email venue access|invitation email|Request access/u);
      // The way to the right address comes first, and is the one that stands out.
      const offered = screen.getAllByRole("button");
      expect(offered.map((button) => button.textContent)).toEqual(["Use another account", "Check my access"]);
      expect(offered.map((button) => button.classList.contains("workspace-access__secondary"))).toEqual([false, true]);
      fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
      await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledExactlyOnceWith(toSignIn(address)); });
    });

    it.each(["/plan", "/dashboard?view=events", "/event-architect", `${EVENT}/seating`, toSignIn("/hallkeeper/today"),
      "/login?returnTo=https%3A%2F%2Felsewhere.example.test%2Fevents"])("speaks at %s of the venue's own access, as before, and leads to the plain sign-in page", async (path) => {
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      mocks.endSessions.mockResolvedValue();
      cardAt(path);
      await screen.findByRole("heading", { name: "Venue access pending" });
      expect(screen.getByRole("status").textContent).toBe("Ask your Venviewer contact to grant this email venue access.");
      expect(screen.getByText("Invited? Sign in with your invitation email.")).toBeDefined();
      expect(document.body.textContent).not.toContain("not linked");
      expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Request access", "Check my access", "Use another account"]);
      fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
      await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledExactlyOnceWith("/login"); });
    });

    it("opens the event once the venue has let this very address in and the person asks again", async () => {
      mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      cardAt(EVENT);
      await screen.findByText(NOT_LINKED);
      mocks.getCurrentAuthUser.mockResolvedValueOnce({ ...venueAdmin, role: "client", venueId: null });
      fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
      await screen.findByText("Venue operations");
    });

    it("is headed as the page is while the account is checked, before anything is known of it", async () => {
      const answer = deferred<AuthSessionUser>();
      mocks.getCurrentAuthUser.mockReturnValueOnce(answer.promise);
      cardAt(EVENT);
      await screen.findByRole("heading", { name: "Your event" });
      expect(screen.getByText("Checking access…")).toBeDefined();
      expect(document.body.textContent).not.toMatch(/Venue access|not linked/u);
      answer.resolve({ ...venueAdmin, role: "client", venueId: null });
      await screen.findByText("Venue operations");
    });

    it("says only that access could not be confirmed where it could not, and still keeps the event's address", async () => {
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
      mocks.endSessions.mockResolvedValue();
      cardAt(EVENT);
      await screen.findByRole("heading", { name: "Connection unavailable" });
      expect(document.body.textContent).not.toContain("not linked");
      fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
      await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledExactlyOnceWith(toSignIn(EVENT)); });
    });

    it("leads somebody whose address is not verified yet to their account settings, not to another account", async () => {
      mocks.identity.user.primaryEmailAddress.verification.status = "unverified";
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      cardAt(EVENT);
      await screen.findByRole("heading", { name: "Verify your email" });
      expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Open account settings", "Check my access", "Use another account"]);
    });

    it("asks for the address to be verified first, where it is not", async () => {
      mocks.identity.user.primaryEmailAddress.verification.status = "unverified";
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      cardAt(EVENT);
      await screen.findByRole("heading", { name: "Verify your email" });
      expect(document.body.textContent).not.toContain("not linked");
    });
  });

  describe("after a move between the planner's addresses, which keep the same card", () => {
    /** The planner at `path`, with the browser's own way to the other addresses (Back, Forward, a typed address). */
    function plannerAt(path: string): void {
      render(
        <MemoryRouter initialEntries={[path]}>
          <GoTo path="/plan" />
          <GoTo path="/v/city-rooms/plan" />
          <GoTo path="/v/corn-exchange/plan" />
          <Routes>
            <Route path="/v/:venueSlug/plan" element={<Flow />} />
            <Route path="*" element={<Flow />} />
          </Routes>
        </MemoryRouter>,
      );
    }
    const goTo = (path: string): void => { fireEvent.click(screen.getByRole("button", { name: `Go to ${path}` })); };

    it("keeps each venue's note to that venue, and offers it again on the way back", async () => {
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-8" });
      plannerAt("/v/city-rooms/plan");
      await screen.findByRole("heading", { name: "Venue access pending" });
      fireEvent.click(screen.getByRole("button", { name: "Request access" }));
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "I book the Tuesday dance class." } });

      goTo("/v/corn-exchange/plan");
      // Another venue: its own form, closed and empty, naming that venue.
      fireEvent.click(await screen.findByRole("button", { name: "Request access" }));
      expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("");
      expect(screen.getByText(/^A request sent here is recorded for the venue at \/v\/corn-exchange\/plan,/u)).toBeDefined();

      goTo("/v/city-rooms/plan");
      expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("I book the Tuesday dance class.");
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        venueSlug: "city-rooms",
        message: "Venue access request from elaine@example.test. I book the Tuesday dance class.",
      }), { stopAfterMs: 35_000 });
    });

    it("keeps an answer that comes after the move with the venue the request was sent for", async () => {
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      const sending = deferred<unknown>();
      mocks.submitGuestEnquiry.mockReturnValueOnce(sending.promise);
      plannerAt("/v/city-rooms/plan");
      await screen.findByRole("heading", { name: "Venue access pending" });
      fireEvent.click(screen.getByRole("button", { name: "Request access" }));
      fireEvent.click(screen.getByRole("button", { name: "Send request" }));

      goTo("/v/corn-exchange/plan");
      await act(async () => {
        sending.reject(new ApiError(404, "Venue not found", "NOT_FOUND"));
        await sending.promise.catch(() => undefined);
      });
      // That answer was about the city rooms: this venue's form is untouched and still offers to send.
      expect(screen.queryByText(/It takes no requests here\./)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Request access" }));
      expect(screen.getByRole("button", { name: "Send request" })).toBeDefined();

      goTo("/v/city-rooms/plan");
      expect((await screen.findByText(/It takes no requests here\./)).textContent)
        .toBe("To reach the venue at /v/city-rooms/plan, ask your contact there to invite elaine@example.test. It takes no requests here.");
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledOnce();
    });

    it("shows a receipt only at the venue the request was recorded for, and names it there", async () => {
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-4" });
      plannerAt("/plan");
      await screen.findByRole("heading", { name: "Venue access pending" });
      fireEvent.click(screen.getByRole("button", { name: "Request access" }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ venueSlug: "trades-hall-glasgow" }), { stopAfterMs: 35_000 });
      await screen.findByText(/Request recorded/);

      goTo("/v/city-rooms/plan");
      // Nothing was recorded for this venue: no receipt here, and a form of its own.
      expect(await screen.findByRole("button", { name: "Request access" })).toBeDefined();
      expect(screen.queryByText(/Request recorded/)).toBeNull();

      goTo("/plan");
      expect((await screen.findByText(/Request recorded/)).textContent)
        .toBe("Request recorded for Trades Hall Glasgow, with elaine@example.test.");
      expect(mocks.submitGuestEnquiry).toHaveBeenCalledOnce();
    });
  });

  it("says so when the house's own venue takes no requests, as for any other venue", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(404, "Venue not found", "NOT_FOUND"));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    expect((await screen.findByText(/It takes no requests here\./)).textContent)
      .toBe("To reach Trades Hall Glasgow, ask your contact there to invite elaine@example.test. It takes no requests here.");
    expect(screen.queryByText(/did not send/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
  });

  it("says which limit was met and when an access request can be sent again, in its own words, when the route refuses it for its limits (T-963)", async () => {
    const words = "That request did not send. This email address has sent 10 enquiries in the last hour. You can send it again in 12 minutes.";
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    // The route's refusal: its details name the limit and the wait; its message is never shown.
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED",
      { limit: "email", max: 10, retryAfterSeconds: 12 * 60 }));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    fireEvent.change(screen.getByLabelText("A note with your request (optional)"),
      { target: { value: "I run the Saturday ceilidh." } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    expect(await screen.findByText(words)).toBeDefined();
    expect(screen.getByLabelText<HTMLTextAreaElement>("A note with your request (optional)").value).toBe("I run the Saturday ceilidh.");
  });

  it("says beside a refusal that the request before it, which had no answer, may have arrived, also when the card has asked again (T-963)", async () => {
    mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(500, "Failed to create enquiry", "INTERNAL_ERROR"));
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(400, "Validation failed", "VALIDATION_ERROR", []));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    await screen.findByText("We could not confirm that this request arrived. Send it again: unchanged, it goes once.");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    const words = "That request did not send. Please try again. An earlier one you sent may have arrived.";
    expect((await screen.findByText(/did not send/)).textContent).toBe(words);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    await waitFor(() => { expect(screen.queryByText(/did not send/)).toBeNull(); });
    expect((await screen.findByText(/did not send/)).textContent).toBe(words);
  });

  it("says a kept refusal's wait as it stands when the card asks again later, and that it can be sent now once it has run out (T-963)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const at = Date.parse("2026-12-22T19:30:00Z");
      vi.setSystemTime(at);
      mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED",
        { limit: "network", max: 60, retryAfterSeconds: 12 * 60 }));
      render(<Flow />);
      await screen.findByRole("heading", { name: "Venue access pending" });
      fireEvent.click(screen.getByRole("button", { name: "Request access" }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
      await screen.findByText("That request did not send. Many enquiries have been sent from this network in the last hour. You can send it again in 12 minutes.");
      // The card checks access again, and the form it kept is drawn anew.
      const checkedAgain = async (minutes: number): Promise<string> => {
        vi.setSystemTime(at + minutes * 60_000);
        fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
        await waitFor(() => { expect(screen.queryByText(/did not send/)).toBeNull(); });
        return (await screen.findByText(/did not send/)).textContent ?? "";
      };
      expect(await checkedAgain(5))
        .toBe("That request did not send. Many enquiries had been sent from the same network in an hour. You can send it again in 7 minutes.");
      expect(await checkedAgain(13))
        .toBe("That request did not send. Many enquiries had been sent from the same network in an hour. You can send it again now.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a failed access request retryable", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockRejectedValueOnce(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    expect((await screen.findByText(/did not send/)).textContent).toContain("Please try again");
    expect(screen.getByRole("button", { name: "Send request" })).toBeDefined();
  });

  it("keeps a note typed for an access request through a check, a refusal and a retry", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "I run the Saturday ceilidh." } });

    // Checked again, and refused again.
    const recheck = deferred<AuthSessionUser>();
    mocks.getCurrentAuthUser.mockReturnValueOnce(recheck.promise);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    expect(screen.getByRole("status").textContent).toContain("Checking access");
    // Nothing to type into while the answer is awaited.
    expect(screen.queryByRole("textbox")).toBeNull();
    await act(async () => {
      recheck.reject(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      await recheck.promise.catch(() => undefined);
    });
    await screen.findByRole("heading", { name: "Venue access pending" });
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("I run the Saturday ceilidh.");

    // The service cannot be reached; then a retry is refused once more.
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVER_ERROR"));
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    await screen.findByRole("heading", { name: "Connection unavailable" });
    expect(screen.queryByRole("textbox")).toBeNull();
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    await screen.findByRole("heading", { name: "Venue access pending" });
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("I run the Saturday ceilidh.");

    // And it is that note which is sent.
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-1" });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledWith(expect.objectContaining({
      message: "Venue access request from elaine@example.test. I run the Saturday ceilidh.",
    }), { stopAfterMs: 35_000 });
  });

  it("keeps the receipt of a request already sent through a check, so it is not offered a second time", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-1" });
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send request" })); await Promise.resolve(); });
    await screen.findByText(/Request recorded/);

    const recheck = deferred<AuthSessionUser>();
    mocks.getCurrentAuthUser.mockReturnValueOnce(recheck.promise);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    expect(screen.getByRole("status").textContent).toContain("Checking access");
    await act(async () => {
      recheck.reject(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      await recheck.promise.catch(() => undefined);
    });
    await screen.findByRole("heading", { name: "Venue access pending" });
    expect(screen.getByText(/Request recorded/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Request access" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledOnce();
  });

  it("shows the receipt of a request that was still on its way when access was checked", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    const sending = deferred<unknown>();
    mocks.submitGuestEnquiry.mockReturnValueOnce(sending.promise);
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));

    const recheck = deferred<AuthSessionUser>();
    mocks.getCurrentAuthUser.mockReturnValueOnce(recheck.promise);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    expect(screen.getByRole("status").textContent).toContain("Checking access");
    await act(async () => { sending.resolve({ id: "enq-1" }); await sending.promise; });
    await act(async () => {
      recheck.reject(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
      await recheck.promise.catch(() => undefined);
    });
    await screen.findByRole("heading", { name: "Venue access pending" });
    expect(screen.getByText(/Request recorded/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Request access" })).toBeNull();
    expect(mocks.submitGuestEnquiry).toHaveBeenCalledOnce();
  });

  it("gives the next person to sign in on this page a fresh request form", async () => {
    mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    const view = render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "I run the Saturday ceilidh." } });

    mocks.identity.user.id = "clerk_finlay";
    mocks.identity.user.primaryEmailAddress.emailAddress = "finlay@example.test";
    view.rerender(<Flow />);
    await screen.findByText("finlay@example.test");
    await screen.findByRole("heading", { name: "Venue access pending" });
    // Nothing of the last person's: the form is closed, and empty once opened.
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByDisplayValue("I run the Saturday ceilidh.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("");
  });

  it("leaves the next person's note alone when the last person's request is answered after they have gone", async () => {
    mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    const sending = deferred<unknown>();
    mocks.submitGuestEnquiry.mockReturnValueOnce(sending.promise);
    const view = render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));

    mocks.identity.user.id = "clerk_finlay";
    mocks.identity.user.primaryEmailAddress.emailAddress = "finlay@example.test";
    view.rerender(<Flow />);
    await screen.findByText("finlay@example.test");
    fireEvent.click(await screen.findByRole("button", { name: "Request access" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "I lead the Thursday choir." } });

    await act(async () => { sending.resolve({ id: "enq-9" }); await sending.promise; });
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("I lead the Thursday choir.");
    expect(screen.queryByText(/Request recorded/)).toBeNull();
  });

  it("opens account settings for an unverified email and waits for API access after verification", async () => {
    mocks.identity.user.primaryEmailAddress.verification.status = "unverified";
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Verify your email", "EMAIL_UNVERIFIED"));
    const view = render(<Flow />);
    await screen.findByRole("heading", { name: "Verify your email" });
    expect(useAuthStore.getState().accessStatus).toBe("error");
    expect(screen.getByRole("status").textContent).toContain("choose Complete verification");
    expect(screen.queryByText("Venue operations")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open account settings" }));
    expect(mocks.openUserProfile).toHaveBeenCalledTimes(1);
    expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(1);

    const confirmation = deferred<AuthSessionUser>();
    mocks.getCurrentAuthUser.mockReturnValue(confirmation.promise);
    mocks.identity.user.primaryEmailAddress.verification.status = "verified";
    view.rerender(<Flow />);
    expect(screen.queryByRole("button", { name: "Open account settings" })).toBeNull();
    expect(screen.queryByText("Venue operations")).toBeNull();
    const freshToken = deferred<string | null>();
    mocks.getToken.mockReturnValueOnce(freshToken.promise);
    mocks.getToken.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    expect(mocks.getToken).toHaveBeenCalledWith({ skipCache: true });
    expect(screen.getByRole("status").textContent).toContain("Checking access");
    expect(screen.getByRole("button", { name: "Use another account" })).toBeDefined();
    expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(1);
    await act(async () => { freshToken.resolve("verified-token"); await freshToken.promise; });
    expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(2);
    await act(async () => { confirmation.resolve(venueAdmin); await confirmation.promise; });
    await screen.findByText("Venue operations");
    expect(useAuthStore.getState().user?.venueId).toBe("trades-hall");
  });

  it("keeps a failed account-settings action retryable for an unverified pending account", async () => {
    mocks.identity.user.primaryEmailAddress.verification.status = "unverified";
    mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invite", "INVITATION_REQUIRED"));
    mocks.openUserProfile.mockImplementationOnce(() => { throw new Error("Profile unavailable"); });
    render(<Flow />);
    fireEvent.click(await screen.findByRole("button", { name: "Open account settings" }));
    expect(screen.getByRole("alert").textContent).toContain("Account settings did not open");
    expect(screen.queryByText("Venue operations")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open account settings" }));
    expect(mocks.openUserProfile).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Check my access" }).hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("button", { name: "Use another account" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps token-refresh failures retryable without requesting access with stale claims", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invite", "INVITATION_REQUIRED"));
    const freshToken = deferred<string | null>();
    mocks.getToken.mockReturnValueOnce(freshToken.promise);
    render(<Flow />);
    fireEvent.click(await screen.findByRole("button", { name: "Check my access" }));
    expect(mocks.getToken).toHaveBeenCalledWith({ skipCache: true });
    expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(1);
    await act(async () => { freshToken.reject(new Error("Refresh unavailable")); await freshToken.promise.catch(() => undefined); });
    await screen.findByRole("heading", { name: "Connection unavailable" });
    expect(screen.getByRole("alert").textContent).toContain("could not confirm");
    expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Venue operations")).toBeNull();

    mocks.getCurrentAuthUser.mockResolvedValueOnce(venueAdmin);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    await screen.findByText("Venue operations");
    expect(mocks.getToken).toHaveBeenCalledTimes(2);
    expect(mocks.getToken).toHaveBeenLastCalledWith({ skipCache: true });
    expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(2);
  });

  // T-1096: the provider asks for the new token and waits for good, so "Checking access…" had no end.
  it("gives a token refresh up that nobody answers, and offers to check again", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Venue access pending" });
    vi.useFakeTimers();
    try {
      vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(null, { status: 200 }))));
      mocks.getToken.mockReturnValueOnce(new Promise<string | null>(() => undefined));
      fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(READING_LIMIT_MS - 1); });
      expect(screen.getByText("Checking access…")).toBeDefined();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByRole("alert").textContent).toContain("We could not confirm your venue access. Try again");
      expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    mocks.getCurrentAuthUser.mockResolvedValueOnce(venueAdmin);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    expect(await screen.findByText("Venue operations")).toBeDefined();
  });

  it("discards a token refresh that finishes after the account signs out", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invite", "INVITATION_REQUIRED"))
      .mockResolvedValueOnce(venueAdmin);
    const freshToken = deferred<string | null>();
    mocks.getToken.mockReturnValueOnce(freshToken.promise);
    mocks.endSessions.mockResolvedValueOnce(undefined);
    const view = render(<Flow />);
    fireEvent.click(await screen.findByRole("button", { name: "Check my access" }));
    expect(mocks.getToken).toHaveBeenCalledWith({ skipCache: true });
    expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    mocks.identity.isSignedIn = false;
    view.rerender(<Flow />);

    await act(async () => { freshToken.resolve("previous-account-token"); await freshToken.promise; });
    expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().accessStatus).toBe("signed_out");
  });

  it("allows switching accounts while the access request remains unresolved", async () => {
    const request = deferred<AuthSessionUser>();
    mocks.getCurrentAuthUser.mockReturnValue(request.promise);
    mocks.endSessions.mockResolvedValueOnce(undefined);
    render(<Flow />);
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    expect(screen.queryByText("Venue operations")).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it("reports a service failure separately from an invitation wait and recovers", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVER_ERROR"));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Connection unavailable" });
    expect(screen.getByRole("alert").textContent).toContain("could not confirm");
    mocks.getCurrentAuthUser.mockResolvedValueOnce(venueAdmin);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    await screen.findByText("Venue operations");
  });

  it("says that the sign-in service is slow or not answering, and asks nobody to sign in again for it", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(503, "The sign-in service is slow or not answering, so we could not check who is asking.", "SIGN_IN_UNAVAILABLE"));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Connection unavailable" });
    expect(screen.getByRole("alert").textContent).toContain("The sign-in service is slow or not answering, so we could not check your venue access.");
    expect(screen.getByRole("alert").textContent).not.toContain("sign in again");
    mocks.getCurrentAuthUser.mockResolvedValueOnce(venueAdmin);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    await screen.findByText("Venue operations");
  });

  it("discards an old identity response after sign out", async () => {
    const request = deferred<AuthSessionUser>();
    mocks.getCurrentAuthUser.mockReturnValueOnce(request.promise);
    const view = render(<Flow />);
    mocks.identity.isSignedIn = false;
    view.rerender(<Flow />);
    await act(async () => { request.resolve(venueAdmin); await request.promise; });
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it("discards a previous account failure after a different account resolves", async () => {
    const old = deferred<AuthSessionUser>();
    mocks.getCurrentAuthUser.mockReturnValueOnce(old.promise).mockResolvedValueOnce(venueAdmin);
    const view = render(<Flow />);
    mocks.identity.user.id = "clerk_different";
    view.rerender(<Flow />);
    await screen.findByText("Venue operations");
    await act(async () => { old.reject(new ApiError(403, "No access", "INVITATION_REQUIRED")); await old.promise.catch(() => undefined); });
    expect(useAuthStore.getState().user?.id).toBe("db-user");
  });

  it("holds a reload for proposal words while access cannot be confirmed, and lets the page go for its own sign-out", async () => {
    const reloadHeld = (): boolean => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    rememberDraft("db-user", "p1", { composer: 1, start: 1, draft: { message: "Words not yet saved.", capacityNote: "", lines: [] } });
    mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(503, "Unavailable", "SERVER_ERROR"));
    const signout = deferred<undefined>();
    mocks.endSessions.mockReturnValueOnce(signout.promise);
    render(<Flow />);
    await screen.findByRole("heading", { name: "Connection unavailable" });
    // Still signed in, and the words can be saved once access is confirmed.
    expect(reloadHeld()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    expect(reloadHeld()).toBe(false);
    // The sign-out does not finish: the page is not being left after all.
    await act(async () => { signout.reject(new Error("offline")); await signout.promise.catch(() => undefined); });
    expect(await screen.findByText(/^Sign out did not finish/u)).toBeDefined();
    expect(reloadHeld()).toBe(true);
  });

  it("keeps the page let go once its own sign-out has gone through, while the next page loads", async () => {
    const reloadHeld = (): boolean => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    rememberDraft("db-user", "p1", { composer: 1, start: 1, draft: { message: "Words not yet saved.", capacityNote: "", lines: [] } });
    mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(503, "Unavailable", "SERVER_ERROR"));
    mocks.endSessions.mockResolvedValueOnce(undefined);
    render(<Flow />);
    await screen.findByRole("heading", { name: "Connection unavailable" });
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    await act(async () => { await Promise.resolve(); });
    expect(reloadHeld()).toBe(false);
  });

  it("keeps sign-out errors actionable without leaving a working indicator", async () => {
    mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(403, "Invite", "INVITATION_REQUIRED"));
    const signout = deferred<undefined>();
    mocks.endSessions.mockReturnValueOnce(signout.promise);
    render(<Flow />);
    fireEvent.click(await screen.findByRole("button", { name: "Use another account" }));
    expect(screen.getByRole("button", { name: "Signing out…" }).getAttribute("aria-busy")).toBe("true");
    await act(async () => { signout.reject(new Error("offline")); await signout.promise.catch(() => undefined); });
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toContain("Sign out did not finish"); });
    expect(screen.getByRole("button", { name: "Use another account" }).getAttribute("aria-busy")).toBe("false");
  });

  // Somebody sits down at a shared desk, sees the last person's address and presses "Use another account"
  // while that person's access is still being checked. The answer comes: they are let in.
  describe("when access is granted after somebody asked to leave", () => {
    /** The page behind the card, which says each time it is drawn. */
    const drawn = vi.fn();
    function Operations(): React.ReactElement {
      drawn();
      return <div>Venue operations</div>;
    }
    function pressedWhileChecked(): { grant: () => Promise<void>; signout: ReturnType<typeof deferred<undefined>> } {
      const request = deferred<AuthSessionUser>();
      mocks.getCurrentAuthUser.mockReturnValue(request.promise);
      const signout = deferred<undefined>();
      mocks.endSessions.mockReturnValueOnce(signout.promise);
      render(<><ClerkAuthBridge /><WorkspaceAccessGate><Operations /></WorkspaceAccessGate></>);
      expect(screen.getByText("Checking access…")).toBeDefined();
      // Drawn once with nobody signed in, before the check began. Nothing counts but what comes after.
      drawn.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
      return {
        grant: async () => {
          await waitFor(() => { expect(mocks.endSessions).toHaveBeenCalledOnce(); });
          await act(async () => { request.resolve(venueAdmin); await request.promise; });
          await waitFor(() => { expect(useAuthStore.getState().accessStatus).toBe("ready"); });
        },
        signout,
      };
    }

    it("keeps the card, says there that the sign-out did not finish, and opens the page only for somebody who then stays", async () => {
      const { grant, signout } = pressedWhileChecked();
      await grant();
      expect(screen.getByRole("heading", { name: "Venue access" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Signing out…" }).getAttribute("aria-busy")).toBe("true");
      expect(screen.queryByText("Checking access…")).toBeNull();
      await act(async () => { signout.reject(new Error("offline")); await signout.promise.catch(() => undefined); });
      expect((await screen.findByRole("alert")).textContent).toBe("Sign out did not finish, so you may still be signed in here. Please try again.");
      expect(screen.getByRole("button", { name: "Use another account" }).getAttribute("aria-disabled")).toBe("false");
      expect(drawn).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
      expect(await screen.findByText("Venue operations")).toBeDefined();
      expect(screen.queryByText(/Sign out did not finish/u)).toBeNull();
    });

    it("never shows the page while the sign-out goes through and the next page loads", async () => {
      const { grant, signout } = pressedWhileChecked();
      await grant();
      await act(async () => { signout.resolve(undefined); await signout.promise; });
      await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByRole("button", { name: "Signing out…" })).toBeDefined();
      expect(drawn).not.toHaveBeenCalled();
    });

    it("does not keep the next person to sign in behind the last one's sign-out", async () => {
      const { grant, signout } = pressedWhileChecked();
      await grant();
      await act(async () => { signout.reject(new Error("offline")); await signout.promise.catch(() => undefined); });
      await screen.findByRole("alert");
      const finlay = { ...venueAdmin, id: "db-finlay", email: "finlay@example.test", name: "Finlay" };
      act(() => {
        useAuthStore.getState().beginAccessCheck("finlay@example.test", "clerk_finlay");
        useAuthStore.getState().confirmUser(finlay);
      });
      expect(screen.getByText("Venue operations")).toBeDefined();
      expect(screen.queryByText(/Sign out did not finish/u)).toBeNull();
    });
  });

  it("takes back what it said of a sign-out once the person asks for their access again", async () => {
    mocks.getCurrentAuthUser.mockRejectedValue(new ApiError(503, "Unavailable", "SERVER_ERROR"));
    mocks.endSessions.mockRejectedValueOnce(new Error("offline"));
    render(<Flow />);
    await screen.findByRole("heading", { name: "Connection unavailable" });
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await screen.findByText(/^Sign out did not finish/u);
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    await waitFor(() => { expect(mocks.getCurrentAuthUser).toHaveBeenCalledTimes(2); });
    await screen.findByRole("heading", { name: "Connection unavailable" });
    expect(screen.queryByText(/Sign out did not finish/u)).toBeNull();
  });
});

// Release audit, web-auth-routing-6. On patchy wifi, during an outage at the
// sign-in provider, or behind a content blocker, the provider's script never
// loads. It gives up by itself and says so, but the bridge only knew "loaded"
// from "not loaded yet", so every protected page stood at "Checking access…"
// for ever. Nobody is signed in on a page whose sign-in could not load: the
// bridge now says so, and a protected page sends the person to the sign-in
// page, which already says "Secure sign-in is unavailable." with Try again.
describe("when secure sign-in itself cannot load", () => {
  beforeEach(() => {
    mocks.identity.isLoaded = false;
    mocks.identity.isSignedIn = false;
    useAuthStore.setState({ isLoading: true });
  });

  it("keeps checking while the sign-in script is still loading", () => {
    mocks.clerk.status = "loading";
    render(<Flow />);
    expect(useAuthStore.getState().isLoading).toBe(true);
    expect(mocks.getCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("stops checking once the script has failed, and reads as signed out rather than waiting for ever", () => {
    mocks.clerk.status = "error";
    render(<Flow />);
    expect(useAuthStore.getState()).toMatchObject({ isLoading: false, isAuthenticated: false, user: null, accessStatus: "signed_out" });
    expect(mocks.getCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("carries on as usual if sign-in loads after all", async () => {
    mocks.clerk.status = "error";
    mocks.getCurrentAuthUser.mockResolvedValue(venueAdmin);
    const view = render(<Flow />);
    expect(useAuthStore.getState().isLoading).toBe(false);

    mocks.clerk.status = "ready";
    mocks.identity.isLoaded = true;
    mocks.identity.isSignedIn = true;
    view.rerender(<Flow />);
    await waitFor(() => { expect(useAuthStore.getState().user?.id).toBe("db-user"); });
    expect(screen.getByText("Venue operations")).toBeDefined();
  });
});
