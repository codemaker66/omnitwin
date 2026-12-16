import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { EventPhaseGraph } from "@omnitwin/types";
import { useEffect, type ReactElement } from "react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Configuration, ConfigurationSummary } from "../api/configurations.js";
import type { Space, Venue } from "../api/spaces.js";

// The event-link and config-error traps show only in production builds and non-strict renders: StrictMode's
// development effect replay hides them. The access-card trap shows in both.
//
// The same stand-ins as EditorPage.venue-routing.test.tsx: the 3D stage and the planner chrome are not
// what these tests are about.
vi.mock("../App.js", () => ({ App: () => <div data-testid="mock-editor-3d" /> }));
// The cockpit's 3D scene registers its mount as PlannerScene does (its registerSceneMount layout effect).
vi.mock("../components/editor/cockpit/PlannerCockpit.js", async () => {
  const { useLayoutEffect } = await import("react");
  const { usePlannerArrivalStore: arrivalStore } = await import("../stores/planner-arrival-store.js");
  function PlannerCockpit(): ReactElement {
    useLayoutEffect(() => arrivalStore.getState().registerSceneMount(), []);
    return <div data-testid="mock-planner-cockpit" />;
  }
  return { PlannerCockpit };
});
// The access card's Clerk hooks, for the planner behind the gate.
vi.mock("@clerk/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/react")>()),
  useUser: () => ({ isLoaded: true, isSignedIn: true,
    user: { id: "clerk_demo", primaryEmailAddress: { emailAddress: "demo@example.com", verification: { status: "verified" } } } }),
  useClerk: () => ({ signOut: vi.fn(), openUserProfile: vi.fn(), status: "ready" }),
}));
vi.mock("../pages/BlueprintPage.js", () => ({ BlueprintPage: () => <div data-testid="mock-blueprint" /> }));
vi.mock("../components/editor/SaveSendPanel.js", () => ({ SaveSendPanel: () => null }));
vi.mock("../components/editor/MobilePlannerTopBar.js", () => ({ MobilePlannerTopBar: () => null }));
vi.mock("../components/editor/SubmitForReviewPanel.js", () => ({ SubmitForReviewPanel: () => null }));
vi.mock("../components/editor/EditorBridge.js", () => ({ EditorBridge: () => null }));
// The planner opened onto a layout (as in EditorPage.sign-in-claim.test.tsx): live co-editing and the action log are
// not what these tests are about.
vi.mock("../components/editor/LayoutLiveLayer.js", () => ({ LayoutLiveLayer: () => null }));
vi.mock("../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));
vi.mock("../components/editor/ObjectNotePanel.js", () => ({ ObjectNotePanel: () => null }));
vi.mock("../components/editor/EventDetailsPanel.js", () => ({ EventDetailsPanel: () => null }));
vi.mock("../components/truth/TruthModeIndicator.js", () => ({ TruthModeIndicator: () => null }));
vi.mock("../hooks/use-media-query.js", () => ({ useIsCoarsePointer: () => false, useIsNarrowViewport: () => false }));
vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../api/configurations.js", () => ({
  getPublicConfig: vi.fn(),
  getConfig: vi.fn(),
  getConfigSummaries: vi.fn(),
  createPublicConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  claimConfig: vi.fn(),
  submitGuestEnquiry: vi.fn(),
}));
vi.mock("../api/spaces.js", () => ({ listVenues: vi.fn(), listSpaces: vi.fn(), getSpace: vi.fn(), getVenue: vi.fn() }));
vi.mock("../api/events.js", () => ({ getEventPhaseGraph: vi.fn() }));

const configMock = vi.mocked(await import("../api/configurations.js"));
const spacesMock = vi.mocked(await import("../api/spaces.js"));
const eventsMock = vi.mocked(await import("../api/events.js"));
const { EditorPage } = await import("../pages/EditorPage.js");
const { PlannerArrivalShell } = await import("../components/editor/PlannerArrivalShell.js");
const { WorkspaceAccessGate } = await import("../components/auth/WorkspaceAccessGate.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { onPlannerDraftStorageChange, useEditorStore } = await import("../stores/editor-store.js");
const { usePlannerArrivalStore } = await import("../stores/planner-arrival-store.js");
const { clearRememberedArrivalRoomsForTests } = await import("../components/shared/arrival-media.js");

const tradesHall: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const grandHall: Space = {
  id: "space-grand", venueId: tradesHall.id, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10.5", heightM: "7.5",
  floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }],
};
const receptionRoom: Space = {
  id: "space-reception", venueId: tradesHall.id, name: "Reception Room", slug: "reception-room", widthM: "13.4", lengthM: "11.2", heightM: "3.2",
  floorPlanOutline: [{ x: 0, y: 0 }, { x: 13.4, y: 0 }, { x: 13.4, y: 11.2 }, { x: 0, y: 11.2 }],
};
const EVENT_ID = "4e179764-8468-40ff-ae97-ca804ed06df6";
const eventOwner = { id: "demo-owner", email: "demo@example.com", role: "admin", platformRole: "none" as const, venueId: tradesHall.id, name: "Demo Owner" };

function savedConfig(id: string): Configuration {
  return { id, spaceId: grandHall.id, venueId: tradesHall.id, userId: eventOwner.id, name: id, isPublicPreview: false, revision: 1, objects: [] };
}
function summaryFor(id: string): ConfigurationSummary {
  return { id, name: id, spaceId: grandHall.id, venueId: tradesHall.id };
}
function graph(configIds: readonly string[]): EventPhaseGraph {
  return {
    event: { id: EVENT_ID, venueId: tradesHall.id, name: "DEMO ONLY Elaine", status: "draft", createdBy: eventOwner.id,
      eventType: null, startsAt: null, endsAt: null, guestCount: 144, clientName: null, notes: null,
      createdAt: "2026-09-06T10:00:00.000Z", updatedAt: "2026-09-06T10:00:00.000Z" },
    phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
    configurationLinks: configIds.map((configurationId, index) => ({ id: `link-${String(index)}`, eventId: EVENT_ID,
      configurationId, layoutVariantId: null, linkType: "source_configuration", createdAt: "2026-09-06T10:00:00.000Z" })),
  };
}

/** Event operations, reached from the chooser's own link, with a way back like the browser's Back. */
function OperationsStandIn(): ReactElement {
  const navigate = useNavigate();
  const location = useLocation();
  return <main><h1>Event operations</h1><p>{location.pathname}</p>
    <button type="button" onClick={() => { void navigate(-1); }}>Back</button></main>;
}

/** The sign-in page, reached from the failure screen's own link, with a way back like the browser's Back. */
function SignInStandIn(): ReactElement {
  const navigate = useNavigate();
  return <main><h1>Sign-in page</h1>
    <button type="button" onClick={() => { void navigate(-1); }}>Back</button></main>;
}

/** Where the router is, for tests that follow a hand-off to another address. */
function LocationProbe(): ReactElement {
  return <output data-testid="location">{useLocation().pathname}</output>;
}

/** Moves the page to another address, as a link followed inside the app does. */
let go: (to: string) => void = () => undefined;
function Navigator(): null {
  const navigate = useNavigate();
  useEffect(() => {
    go = (to) => { void navigate(to); };
    return () => { go = () => undefined; };
  }, [navigate]);
  return null;
}

/**
 * The router as production mounts it: PlannerArrivalShell on the root, the planner routes inside it. A saved
 * layout's address renders a stand-in unless the test asks for the planner itself there, alone or behind the
 * access gate as a signed-in visitor meets it.
 */
function renderUnderShell(initialEntry: string, layoutRoute: "stand-in" | "planner" | "gated-planner" = "stand-in"): void {
  const layoutElement = layoutRoute === "gated-planner"
    ? <WorkspaceAccessGate><EditorPage /></WorkspaceAccessGate>
    : layoutRoute === "planner" ? <EditorPage /> : <div data-testid="created-route" />;
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <LocationProbe />
      <Navigator />
      <Routes>
        <Route element={<PlannerArrivalShell />}>
          <Route path="/plan" element={<EditorPage />} />
          <Route path="/plan/:code" element={layoutElement} />
          <Route path="/ops/events/:eventId" element={<OperationsStandIn />} />
          <Route path="/login" element={<SignInStandIn />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useEditorStore.getState().reset();
  usePlannerArrivalStore.getState().reset();
  clearRememberedArrivalRoomsForTests();
  useAuthStore.getState().setUser(eventOwner);
  spacesMock.listVenues.mockResolvedValue([tradesHall]);
  spacesMock.listSpaces.mockResolvedValue([grandHall, receptionRoom]);
  spacesMock.getSpace.mockResolvedValue(grandHall);
  spacesMock.getVenue.mockResolvedValue({ ...tradesHall, spaces: [grandHall, receptionRoom] });
  configMock.getConfig.mockImplementation((id) => Promise.resolve(savedConfig(id)));
  configMock.getConfigSummaries.mockImplementation((ids) => Promise.resolve(ids.map((id) => summaryFor(id))));
  eventsMock.getEventPhaseGraph.mockResolvedValue(graph(["Dinner", "Ceremony"]));
});

afterEach(() => {
  cleanup();
  usePlannerArrivalStore.getState().reset();
  clearRememberedArrivalRoomsForTests();
});

function expectUncovered(): void {
  expect(usePlannerArrivalStore.getState().phase).not.toBe("covering");
  expect(screen.queryByTestId("planner-threshold")).toBeNull();
}

describe("EditorPage under the arrival curtain", () => {
  it("never leaves an event link's layout chooser under the curtain once the planner's code is loaded", async () => {
    // In this test the planner's code is always loaded, as it is on any client-side return to the link in
    // production. The page's effects then run before the router shell begins the arrival.
    renderUnderShell(`/plan?eventId=${EVENT_ID}&space=grand-hall`);
    expect(await screen.findByRole("heading", { name: "Choose a saved layout" })).toBeTruthy();
    expectUncovered();
  });

  it("keeps the chooser uncovered when the visitor comes back to it with Back", async () => {
    renderUnderShell(`/plan?eventId=${EVENT_ID}&space=grand-hall`);
    await screen.findByRole("heading", { name: "Choose a saved layout" });
    act(() => { screen.getByRole("link", { name: "Open event operations" }).click(); });
    expect(await screen.findByRole("heading", { name: "Event operations" })).toBeTruthy();
    expect(usePlannerArrivalStore.getState().phase).toBe("inactive");
    act(() => { screen.getByRole("button", { name: "Back" }).click(); });
    expect(await screen.findByRole("heading", { name: "Choose a saved layout" })).toBeTruthy();
    expectUncovered();
  });

  it("lifts the curtain off a plan that would not load again when the visitor comes back to it", async () => {
    // A layout whose reload failed (after "show their version") keeps its id with the failure. Coming back to its
    // address with Forward then shows "This plan would not load again" in the very first render, before the shell
    // begins the arrival, and the page does not load it again because the address names the layout it holds.
    useEditorStore.setState({ configId: "Dinner", isLoading: false, error: "The layout could not be reloaded.",
      failedRead: { configId: "Dinner", signedIn: true } });
    renderUnderShell("/plan/Dinner", "planner");
    expect(await screen.findByRole("heading", { name: "This plan would not load again" })).toBeTruthy();
    expectUncovered();
    // Only the screen's own lift answers a curtain begun after its first render, and only a lift leaves this mark.
    expect(usePlannerArrivalStore.getState().liftedForScreen).toBe(true);
  });

  it("keeps the screen for a plan that would not open uncovered when a signed-out visitor goes to sign in and comes Back", async () => {
    // Back mounts the planner again at the plan's address. It reads the plan afresh under the curtain, and when
    // that read fails too the screen comes out from under it.
    useAuthStore.getState().setUser(null);
    configMock.getPublicConfig.mockRejectedValue(new TypeError("Failed to fetch"));
    renderUnderShell("/plan/Dinner", "planner");
    expect(await screen.findByRole("heading", { name: "This plan would not open" })).toBeTruthy();
    expectUncovered();
    act(() => { screen.getByRole("link", { name: "Sign in" }).click(); });
    expect(await screen.findByRole("heading", { name: "Sign-in page" })).toBeTruthy();
    act(() => { screen.getByRole("button", { name: "Back" }).click(); });
    expect(await screen.findByRole("heading", { name: "This plan would not open" })).toBeTruthy();
    expectUncovered();
    expect(configMock.getPublicConfig).toHaveBeenCalledTimes(2);
  });

  it("covers the room again when a new plan is asked for from that screen and the layout still open cannot be left", async () => {
    // "Dinner" is open with a change that can be neither saved (the connection is gone) nor kept on this device
    // (its owner was signed out of this browser in another tab). Another plan's link, opened over it, waits for the
    // change; opened without it, it will not open, and that screen lifts the curtain. Start a new plan then tries to
    // leave Dinner, which cannot be left without losing the change, so the page goes back to Dinner's own address
    // and its room mounts again. The room must not draw unready in view.
    const table = { id: "dinner-table", configurationId: "Dinner", assetDefinitionId: "round-table-6ft", positionX: "1", positionY: "0",
      positionZ: "2", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };
    const noConnection = (): Promise<never> => Promise.reject(new TypeError("Failed to fetch"));
    configMock.getConfig.mockImplementation((id) => (id === "Dinner" ? Promise.resolve({ ...savedConfig("Dinner"), objects: [table] }) : noConnection()));
    configMock.getPublicConfig.mockImplementation(noConnection);
    configMock.authBatchSave.mockImplementation(noConnection);
    renderUnderShell("/plan/Dinner", "planner");
    expect(await screen.findByTestId("mock-planner-cockpit")).toBeTruthy();
    onPlannerDraftStorageChange({ key: "venviewer:planner-drafts-signed-out", newValue: JSON.stringify({ userId: eventOwner.id, atMs: Date.now() }) });
    act(() => { useEditorStore.getState().updateObject("dinner-table", { positionX: 4 }); });
    expect(useEditorStore.getState()).toMatchObject({ isDirty: true, keptOnDevice: false });

    act(() => { go("/plan/Other"); });
    // Its read fails too: Dinner stays, at its own address, and the person chooses to open the other without it.
    await waitFor(() => { expect(screen.getByTestId("location").textContent).toBe("/plan/Dinner"); });
    const withoutIt = await screen.findByText("Open that layout without them");
    act(() => { withoutIt.click(); });
    expect(await screen.findByRole("heading", { name: "This plan would not open" })).toBeTruthy();
    expectUncovered();

    act(() => { screen.getByRole("button", { name: "Start a new plan" }).click(); });
    await waitFor(() => { expect(screen.getByTestId("location").textContent).toBe("/plan/Dinner"); });
    expect(await screen.findByTestId("mock-planner-cockpit")).toBeTruthy();
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
    expect(useEditorStore.getState()).toMatchObject({ configId: "Dinner", isDirty: true });
    expect(configMock.createPublicConfig).not.toHaveBeenCalled();
  });

  it("hands a one-layout event link on to the planner's own arrival", async () => {
    // The lift belongs to the chooser alone: once the link's only layout opens, the planner covers its loading
    // with the curtain as usual. The layout stays loading here: the loaded planner is not what this test is about.
    eventsMock.getEventPhaseGraph.mockResolvedValue(graph(["Dinner"]));
    configMock.getConfig.mockImplementation(() => new Promise<Configuration>(() => undefined));
    renderUnderShell(`/plan?eventId=${EVENT_ID}&space=grand-hall`, "planner");
    await waitFor(() => { expect(screen.getByTestId("location").textContent).toBe("/plan/Dinner"); });
    await waitFor(() => { expect(usePlannerArrivalStore.getState().phase).toBe("covering"); });
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
  });

  it("covers a one-layout event link again when its layout is already open", async () => {
    // The chooser lifted the curtain; its only layout is still open in the planner, so the planner mounts straight
    // onto it and its room must not draw unready in view.
    useEditorStore.setState({ configId: "Dinner", isLoading: false, error: null });
    eventsMock.getEventPhaseGraph.mockResolvedValue(graph(["Dinner"]));
    renderUnderShell(`/plan?eventId=${EVENT_ID}&space=grand-hall`, "planner");
    await waitFor(() => { expect(screen.getByTestId("location").textContent).toBe("/plan/Dinner"); });
    expect(await screen.findByTestId("mock-planner-cockpit")).toBeTruthy();
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
  });

  it.each(["pending", "error"] as const)(
    "covers the planner again when access is granted after a %s card lifted the curtain, with the layout already open",
    (status) => {
      // A signed-in visitor's full load of a publicly readable layout: it is read while access is still being found
      // out, so it is open when the card lifts the curtain. "Check my access", then a grant, mounts the planner
      // straight onto it: its room must not draw unready in view.
      useEditorStore.setState({ configId: "Dinner", isLoading: false, error: null });
      useAuthStore.setState({ accessStatus: status, accessEmail: eventOwner.email });
      renderUnderShell("/plan/Dinner", "gated-planner");
      expect(screen.getByRole("heading", { name: status === "pending" ? "Venue access pending" : "Connection unavailable" })).toBeTruthy();
      expectUncovered();
      act(() => { useAuthStore.setState({ accessStatus: "checking" }); });
      expectUncovered();
      act(() => { useAuthStore.setState({ accessStatus: "ready" }); });
      expect(screen.getByTestId("mock-planner-cockpit")).toBeTruthy();
      expect(usePlannerArrivalStore.getState().phase).toBe("covering");
      expect(screen.getByTestId("planner-threshold")).toBeTruthy();
    },
  );

  it("covers the planner's loading when access is granted after the card lifted the curtain", () => {
    // The same return with the layout not yet read: the planner begins its own arrival from the lifted state.
    configMock.getConfig.mockImplementation(() => new Promise<Configuration>(() => undefined));
    useAuthStore.setState({ accessStatus: "pending", accessEmail: eventOwner.email });
    renderUnderShell("/plan/Dinner", "gated-planner");
    expectUncovered();
    act(() => { useAuthStore.setState({ accessStatus: "checking" }); });
    act(() => { useAuthStore.setState({ accessStatus: "ready" }); });
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
    expect(screen.queryByTestId("mock-planner-cockpit")).toBeNull();
  });

  it("lifts the curtain off the planner's own 'could not open' screen, and any curtain begun while it shows", async () => {
    // EditorPage's own dismissal uncovers this screen today, because its blocker comes after awaits. The screen's lift
    // marks the arrival as ended by a lift (only a lift does), and only the lift answers a curtain begun while the
    // screen shows: EditorPage does not follow the arrival store.
    useAuthStore.getState().setUser(null);
    spacesMock.listVenues.mockRejectedValue(new TypeError("Failed to fetch"));
    renderUnderShell("/plan");
    expect(await screen.findByRole("heading", { name: /Couldn.t open the planner/u })).toBeTruthy();
    expectUncovered();
    expect(usePlannerArrivalStore.getState().liftedForScreen).toBe(true);
    act(() => { usePlannerArrivalStore.getState().beginArrival({ stage: "bootstrap" }); });
    expectUncovered();
  });

  it("still covers an ordinary planner opening until its room is drawn", () => {
    // The fix must not lift the curtain where it belongs: an anonymous /plan's bootstrap keeps it covering.
    useAuthStore.getState().setUser(null);
    spacesMock.listVenues.mockReturnValue(new Promise(() => undefined));
    renderUnderShell("/plan");
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
  });
});
