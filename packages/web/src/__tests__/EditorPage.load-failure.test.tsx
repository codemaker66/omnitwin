import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import type { Configuration } from "../api/configurations.js";
import type { Space, Venue } from "../api/spaces.js";

// ---------------------------------------------------------------------------
// A plan that will not open (T-837).
//
// The read that opens a plan can fail: the connection drops, the link is
// incomplete, the plan belongs to an account the person is not signed in to.
// The screen that said so had one button, which went to the planner's bare
// address. That address opens a room only when no layout is open, and a failed
// read leaves the layout that was open before it where it was. So after a
// reload that failed (the choice a save clash offers), the button led back to
// the same screen, and the person was held there until they reloaded the page.
//
// These tests run the real page and the real store. The network, the 3D room
// and the planner's heavy panels are replaced. So is the page's own call to
// settle a layout's unsaved work, but only in the cases that hold it open to
// look at the screen meanwhile; the store's own reads still use the real one.
// ---------------------------------------------------------------------------

type Settled = "saved" | "clear-refused" | "kept" | "not-kept";

/** When set, the open layout's unsaved work settles only when the test says. */
const outgoingWork = vi.hoisted(() => ({ held: null as Promise<Settled> | null }));

vi.mock("../stores/editor-store.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../stores/editor-store.js")>();
  return {
    ...actual,
    saveBeforeLayoutChange: (timeoutMs?: number): Promise<Settled> => outgoingWork.held ?? actual.saveBeforeLayoutChange(timeoutMs),
  };
});
vi.mock("../components/planner-chrome/PlannerChromeV2.js", () => ({ PlannerChromeV2: () => <div data-testid="planner-chrome-v2" /> }));
vi.mock("../components/editor/cockpit/PlannerCockpit.js", () => ({
  PlannerCockpit: () => <div data-testid="planner-cockpit" />,
}));
vi.mock("../pages/BlueprintPage.js", () => ({ BlueprintPage: () => null }));
vi.mock("../components/editor/SaveSendPanel.js", () => ({ SaveSendPanel: () => null }));
vi.mock("../components/editor/MobilePlannerTopBar.js", () => ({ MobilePlannerTopBar: () => null }));
vi.mock("../components/editor/SubmitForReviewPanel.js", () => ({ SubmitForReviewPanel: () => null }));
vi.mock("../components/editor/EditorBridge.js", () => ({ EditorBridge: () => null }));
vi.mock("../components/editor/LayoutLiveLayer.js", () => ({ LayoutLiveLayer: () => null }));
vi.mock("../components/editor/ObjectNotePanel.js", () => ({ ObjectNotePanel: () => null }));
vi.mock("../components/editor/EventDetailsPanel.js", () => ({ EventDetailsPanel: () => null }));
vi.mock("../components/truth/TruthModeIndicator.js", () => ({ TruthModeIndicator: () => null }));
vi.mock("../hooks/use-media-query.js", () => ({ useIsCoarsePointer: () => false, useIsNarrowViewport: () => false }));
vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn() }));
vi.mock("../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));
vi.mock("../api/configurations.js", () => ({
  getPublicConfig: vi.fn(),
  getConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  claimConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  patchConfigMetadata: vi.fn(),
}));
vi.mock("../api/spaces.js", () => ({ listVenues: vi.fn(), listSpaces: vi.fn(), getSpace: vi.fn(), getVenue: vi.fn() }));

const configApi = vi.mocked(await import("../api/configurations.js"));
const spacesApi = vi.mocked(await import("../api/spaces.js"));
const conflictApi = vi.mocked(await import("../api/configuration-conflict.js"));
const { EditorPage } = await import("../pages/EditorPage.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { useEditorStore } = await import("../stores/editor-store.js");
const eventKind = await import("../lib/event-kind-record.js");

const venue: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const reception: Space = { id: "space-reception", venueId: venue.id, name: "Reception Room", slug: "reception-room", widthM: "12", lengthM: "10", heightM: "4", floorPlanOutline: [] };
const client = { id: "client-1", email: "client@example.test", name: "Client", role: "client", platformRole: "none" as const, venueId: null };
const staff = { id: "staff-1", email: "staff@example.test", name: "Staff", role: "staff", platformRole: "none" as const, venueId: venue.id };

const TABLE = { id: "plan-table", configurationId: "plan-1", assetDefinitionId: "round-table-6ft", positionX: "1", positionY: "0",
  positionZ: "2", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };

function plan(id: string, extra: Partial<Configuration> = {}): Configuration {
  return { id, spaceId: reception.id, venueId: venue.id, userId: null, name: id, isPublicPreview: true, revision: 3,
    updatedAt: "2026-12-09T10:00:00.000Z", objects: [{ ...TABLE, id: `${id}-table`, configurationId: id }], ...extra };
}

const NO_CONNECTION = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const TOO_MANY = new ApiError(429, "Request failed (HTTP 429).", "UNKNOWN");
const REFUSED = new ApiError(403, "Insufficient permissions", "FORBIDDEN");
const CLASH = new ApiError(409, "This layout changed in another tab. Reload the server copy before saving again.", "REVISION_CONFLICT");

const routes = [
  { path: "/plan", element: <EditorPage /> },
  { path: "/plan/:code", element: <EditorPage /> },
  { path: "/v/:venueSlug/plan", element: <EditorPage /> },
  { path: "/login", element: <p>The sign-in page</p> },
];

type Router = ReturnType<typeof createMemoryRouter>;

function openAt(entry: string): Router {
  const router = createMemoryRouter(routes, { initialEntries: [entry] });
  render(<RouterProvider router={router} />);
  return router;
}

function address(router: Router): string {
  return router.state.location.pathname + router.state.location.search;
}

async function plannerOpenOn(configId: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId("planner-3d-shell").getAttribute("data-planner-config-id")).toBe(configId);
  });
}

/** The screen for a plan that was never open in this page: a link's. */
async function wouldNotOpen(): Promise<HTMLElement> {
  await screen.findByRole("heading", { name: "This plan would not open" });
  return screen.getByRole("alert");
}

/** The same screen for a plan that was open in this page, whose reload failed. */
async function wouldNotLoadAgain(): Promise<HTMLElement> {
  await screen.findByRole("heading", { name: "This plan would not load again" });
  return screen.getByRole("alert");
}

/** The sentence under the screen's heading. */
async function whatTheScreenSays(): Promise<string | null | undefined> {
  return (await screen.findByRole("alert")).querySelector("p")?.textContent;
}

function press(name: string): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

/** A browser that created this draft earlier, as the planner records it. */
function track(configId: string): void {
  localStorage.setItem("omnitwin_my_configs", JSON.stringify([{ configId, createdAt: "2026-12-01T10:00:00.000Z" }]));
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Lets everything already under way finish, so a step that must not happen has had its chance to. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); });
}

/** Under a clock that only the test moves (vi.useFakeTimers()): moves it on, and lets what is then due settle. */
async function tick(ms = 0): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

const FAILURE_SCREEN = ".vv-state-panel[role=alert]";

/** From now on: whether something matching the selector was put on the page, even for a moment. */
function watchFor(selector: string): { readonly shown: () => boolean } {
  let shown = false;
  const look = (records: readonly MutationRecord[]): void => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches(selector) || node.querySelector(selector) !== null) shown = true;
      }
    }
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { childList: true, subtree: true });
  return {
    shown: () => {
      look(observer.takeRecords());
      observer.disconnect();
      return shown;
    },
  };
}

/** A plan open in the page whose reload then failed: the choice a save clash offers, with the connection gone. */
async function openThenFailTheReload(): Promise<Router> {
  configApi.getPublicConfig.mockResolvedValue(plan("plan-open"));
  const router = openAt("/plan/plan-open");
  await plannerOpenOn("plan-open");
  configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
  await act(async () => { await useEditorStore.getState().reloadAfterConflict(false); });
  await wouldNotLoadAgain();
  return router;
}

/** A layout open in the page, then another plan's link opened over it whose read fails: the first stays open. */
async function openThenFailAnotherPlansLink(): Promise<Router> {
  configApi.getPublicConfig.mockResolvedValue(plan("plan-open"));
  const router = openAt("/plan/plan-open");
  await plannerOpenOn("plan-open");
  configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
  await act(async () => { await router.navigate("/plan/plan-1"); });
  await wouldNotOpen();
  expect(useEditorStore.getState().configId).toBe("plan-open");
  return router;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  outgoingWork.held = null;
  useEditorStore.getState().reset();
  useEditorStore.setState({ isOnline: true });
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null, accessStatus: "signed_out", accessEmail: null });
  configApi.getPublicConfig.mockReset();
  configApi.getConfig.mockReset();
  conflictApi.parseRevisionConflict.mockReset();
  conflictApi.parseRevisionConflict.mockReturnValue(null);
  spacesApi.listVenues.mockResolvedValue([venue]);
  spacesApi.listSpaces.mockResolvedValue([reception]);
  spacesApi.getVenue.mockResolvedValue({ ...venue, spaces: [reception] });
  spacesApi.getSpace.mockResolvedValue(reception);
  configApi.createPublicConfig.mockResolvedValue(plan("plan-new", { objects: [] }));
  configApi.publicBatchSave.mockResolvedValue({ revision: 4, objects: [] });
  configApi.patchConfigMetadata.mockResolvedValue({ id: "written" });
  eventKind.resetEventKindQuestionForTesting();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useEditorStore.getState().reset();
  useEditorStore.setState({ isOnline: true });
});

describe("a plan that will not open (T-837)", () => {
  describe("a link's plan", () => {
    it("says so in plain words, never in the request's own", async () => {
      configApi.getPublicConfig.mockRejectedValue(TOO_MANY);
      openAt("/plan/plan-1");

      const screenText = (await wouldNotOpen()).textContent;
      expect(screenText).not.toContain("HTTP");
      expect(screenText).not.toContain("Request failed");
      expect(screenText).toContain("Check the link and your connection, then try again.");
    });

    it("tries the same plan again, and opens it when the read works", async () => {
      configApi.getPublicConfig.mockRejectedValueOnce(NO_CONNECTION).mockResolvedValue(plan("plan-1"));
      const router = openAt("/plan/plan-1");
      await wouldNotOpen();

      press("Try again");

      await plannerOpenOn("plan-1");
      expect(address(router)).toBe("/plan/plan-1");
      expect(configApi.getPublicConfig).toHaveBeenCalledTimes(2);
      expect(configApi.getPublicConfig).toHaveBeenLastCalledWith("plan-1");
    });

    it("tries again by the signed-in person's own route, the one that can read a plan of theirs", async () => {
      useAuthStore.getState().setUser(client);
      configApi.getPublicConfig.mockRejectedValue(REFUSED);
      configApi.getConfig.mockRejectedValueOnce(NO_CONNECTION).mockResolvedValue(plan("plan-1", { userId: client.id, isPublicPreview: false }));
      openAt("/plan/plan-1");
      await wouldNotOpen();

      press("Try again");

      await plannerOpenOn("plan-1");
      expect(configApi.getConfig).toHaveBeenCalledTimes(2);
    });

    it("says the plan is loading while it tries again, and that it would not open if that read fails too", async () => {
      const secondRead = deferred<Configuration>();
      configApi.getPublicConfig.mockRejectedValueOnce(NO_CONNECTION).mockReturnValueOnce(secondRead.promise);
      openAt("/plan/plan-1");
      await wouldNotOpen();

      press("Try again");

      expect((await screen.findByRole("status")).textContent).toContain("Loading the saved layout");
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => { secondRead.reject(NO_CONNECTION); await Promise.resolve(); });
      await wouldNotOpen();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    });

    it("puts the keyboard on the heading when trying again fails again, since the button it was on is gone", async () => {
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      openAt("/plan/plan-1");
      await wouldNotOpen();
      // On arrival nothing takes the keyboard: the person has not been anywhere on this screen yet.
      expect(document.activeElement).toBe(document.body);
      const tryAgain = screen.getByRole("button", { name: "Try again" });
      tryAgain.focus();

      fireEvent.click(tryAgain);

      await waitFor(() => { expect(configApi.getPublicConfig).toHaveBeenCalledTimes(2); });
      await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { name: "This plan would not open" })); });
    });

    it("leaves the keyboard alone when a later link fails on arrival, after a try again that worked", async () => {
      configApi.getPublicConfig.mockRejectedValueOnce(NO_CONNECTION).mockResolvedValueOnce(plan("plan-1")).mockRejectedValue(NO_CONNECTION);
      const router = openAt("/plan/plan-1");
      await wouldNotOpen();
      press("Try again");
      await plannerOpenOn("plan-1");

      await act(async () => { await router.navigate("/plan/plan-2"); });

      await wouldNotOpen();
      expect(document.activeElement).toBe(document.body);
    });

    it("offers a signed-out visitor the sign-in, coming back to this plan", async () => {
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      openAt("/plan/plan-1?space=saloon");
      await wouldNotOpen();

      expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login?returnTo=%2Fplan%2Fplan-1%3Fspace%3Dsaloon");
      expect(await whatTheScreenSays()).toBe("Check the link and your connection, then try again. If the plan is on your account, sign in to open it.");
    });

    it("tells a signed-in client that a plan on another account cannot be opened from theirs, and offers no sign-in", async () => {
      useAuthStore.getState().setUser(client);
      configApi.getConfig.mockRejectedValue(REFUSED);
      configApi.getPublicConfig.mockRejectedValue(REFUSED);
      openAt("/plan/plan-1");

      expect(await whatTheScreenSays()).toBe("Check the link and your connection, then try again. If the plan is on another account, it cannot be opened from this one.");
      expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    });

    it("does not tell the venue's own team that, who open other people's plans as their work", async () => {
      useAuthStore.getState().setUser(staff);
      configApi.getConfig.mockRejectedValue(NO_CONNECTION);
      openAt("/plan/plan-1");

      expect(await whatTheScreenSays()).toBe("Check the link and your connection, then try again.");
    });

    it("keeps the link loading, not failed, until it is known whether the person is signed in, then reads it their way", async () => {
      useAuthStore.setState({ isLoading: true });
      configApi.getPublicConfig.mockRejectedValue(REFUSED);
      configApi.getConfig.mockResolvedValue(plan("plan-1", { userId: client.id, isPublicPreview: false }));
      const watch = watchFor(FAILURE_SCREEN);
      openAt("/plan/plan-1");
      await waitFor(() => { expect(configApi.getPublicConfig).toHaveBeenCalledTimes(1); });
      await settle();
      expect(screen.getByRole("status").textContent).toContain("Loading the saved layout");

      act(() => { useAuthStore.getState().setUser(client); });

      await plannerOpenOn("plan-1");
      expect(configApi.getConfig).toHaveBeenCalledWith("plan-1");
      expect(watch.shown()).toBe(false);
    });

    it("says it would not open once the person is known to be signed out, and offers the sign-in", async () => {
      useAuthStore.setState({ isLoading: true });
      configApi.getPublicConfig.mockRejectedValue(REFUSED);
      openAt("/plan/plan-1");
      await waitFor(() => { expect(configApi.getPublicConfig).toHaveBeenCalledTimes(1); });
      await settle();
      expect(screen.queryByRole("alert")).toBeNull();

      act(() => { useAuthStore.setState({ isLoading: false }); });

      await wouldNotOpen();
      expect(screen.getByRole("link", { name: "Sign in" })).toBeTruthy();
      expect(configApi.getPublicConfig).toHaveBeenCalledTimes(1);
    });

    it("says the link would not open after a while when the sign-in never settles, and can still try again", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      useAuthStore.setState({ isLoading: true });
      configApi.getPublicConfig.mockRejectedValueOnce(NO_CONNECTION).mockResolvedValue(plan("plan-1"));
      openAt("/plan/plan-1");
      await waitFor(() => { expect(configApi.getPublicConfig).toHaveBeenCalledTimes(1); });
      await settle();
      expect(screen.queryByRole("alert")).toBeNull();

      act(() => { vi.advanceTimersByTime(8000); });

      await wouldNotOpen();
      expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
      press("Try again");
      await plannerOpenOn("plan-1");
    });

    it("gives the sign-in its eight seconds, and no less, before saying the link would not open", async () => {
      vi.useFakeTimers();
      useAuthStore.setState({ isLoading: true });
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      openAt("/plan/plan-1");
      await tick();
      expect(configApi.getPublicConfig).toHaveBeenCalledTimes(1);

      await tick(7900);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain("Loading the saved layout");

      await tick(100);
      expect(screen.getByRole("heading", { name: "This plan would not open" })).toBeTruthy();
    });

    it("starts the wait afresh when the sign-in goes back to loading after it had settled", async () => {
      vi.useFakeTimers();
      useAuthStore.setState({ isLoading: true });
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      openAt("/plan/plan-1");
      await tick();
      // The first wait runs out, and the screen says the link would not open.
      await tick(8000);
      expect(screen.getByRole("heading", { name: "This plan would not open" })).toBeTruthy();
      // The sign-in settles, signed out; then it is looked at again, as when the visitor starts to sign in.
      act(() => { useAuthStore.setState({ isLoading: false }); });
      await tick();
      expect(screen.getByRole("heading", { name: "This plan would not open" })).toBeTruthy();
      act(() => { useAuthStore.setState({ isLoading: true }); });
      await tick();

      // It has its eight seconds again: nothing is said to have failed before they are up.
      expect(screen.queryByRole("alert")).toBeNull();
      await tick(7900);
      expect(screen.queryByRole("alert")).toBeNull();
      await tick(100);
      expect(screen.getByRole("heading", { name: "This plan would not open" })).toBeTruthy();
      expect(configApi.getPublicConfig).toHaveBeenCalledTimes(1);
    });

    it("tells a device that is offline to try again once it is back online", async () => {
      useEditorStore.setState({ isOnline: false });
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      openAt("/plan/plan-1");

      expect(await whatTheScreenSays()).toBe("This device is offline. Try again once it is back online.");
    });

    it("starts a new plan, not the last draft this browser kept", async () => {
      track("draft-old");
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      const router = openAt("/plan/plan-1");
      await wouldNotOpen();

      press("Start a new plan");

      expect(screen.queryByRole("alert")).toBeNull();
      await plannerOpenOn("plan-new");
      expect(address(router)).toBe("/plan/plan-new");
      expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
      expect(configApi.getPublicConfig).not.toHaveBeenCalledWith("draft-old", expect.anything());
      expect(configApi.getPublicConfig).not.toHaveBeenCalledWith("draft-old");
    });

    it("keeps the failed link behind the new plan, so Back tries it again", async () => {
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      const router = openAt("/plan/plan-1");
      await wouldNotOpen();
      press("Start a new plan");
      await plannerOpenOn("plan-new");

      await act(async () => { await router.navigate(-1); });

      await wouldNotOpen();
      expect(address(router)).toBe("/plan/plan-1");
      expect(configApi.getPublicConfig).toHaveBeenCalledTimes(2);
      expect(configApi.getPublicConfig).toHaveBeenLastCalledWith("plan-1");
    });

    it("shows the new plan, not the link's failure, on going Forward to it again", async () => {
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      const router = openAt("/plan/plan-1");
      await wouldNotOpen();
      press("Start a new plan");
      await plannerOpenOn("plan-new");
      await act(async () => { await router.navigate(-1); });
      await wouldNotOpen();

      await act(async () => { await router.navigate(1); });

      await plannerOpenOn("plan-new");
      expect(address(router)).toBe("/plan/plan-new");
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  describe("a plan open in the page whose reload failed", () => {
    it("lets the person start a new plan: the layout left open is closed and the new one opens", async () => {
      const router = await openThenFailTheReload();
      expect(useEditorStore.getState().configId).toBe("plan-open");

      press("Start a new plan");

      expect(screen.queryByRole("alert")).toBeNull();
      await plannerOpenOn("plan-new");
      expect(address(router)).toBe("/plan/plan-new");
    });

    it("neither sends again nor says it has kept the work someone let go when they asked for the saved version", async () => {
      // A real clash: unsaved work, and a save refused because someone else's change got there first.
      configApi.getPublicConfig.mockResolvedValue(plan("plan-open"));
      openAt("/plan/plan-open");
      await plannerOpenOn("plan-open");
      act(() => { useEditorStore.getState().updateObject("plan-open-table", { positionX: 3 }); });
      const theirs = plan("plan-open", { revision: 4, objects: [{ ...TABLE, id: "plan-open-table", configurationId: "plan-open", positionX: "5" }] });
      configApi.getPublicConfig.mockResolvedValue(theirs);
      conflictApi.parseRevisionConflict.mockReturnValue({ expectedRevision: 3, currentRevision: 4, message: CLASH.message, changedBy: null, changedAt: null });
      configApi.publicBatchSave.mockRejectedValue(CLASH);
      await act(async () => { await useEditorStore.getState().saveToServer(false); });
      expect(useEditorStore.getState()).toMatchObject({ isDirty: true, keptOnDevice: true });
      expect(useEditorStore.getState().saveConflict).not.toBeNull();
      // Reload, the one thing that clash offers, with the connection gone.
      configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
      await act(async () => { await useEditorStore.getState().reloadAfterConflict(false); });
      await wouldNotLoadAgain();
      const savesBefore = configApi.publicBatchSave.mock.calls.length;

      press("Start a new plan");

      await plannerOpenOn("plan-new");
      expect(configApi.publicBatchSave.mock.calls.length).toBe(savesBefore);
      expect(useEditorStore.getState().leftBehind).toBeNull();
      expect(screen.queryByText(/kept on this device/u)).toBeNull();
    });

    it("shows that the planner is opening on the way to the new plan, and never the failure again", async () => {
      const router = await openThenFailTheReload();
      const venues = deferred<Venue[]>();
      spacesApi.listVenues.mockReturnValue(venues.promise);
      const watch = watchFor(FAILURE_SCREEN);

      press("Start a new plan");

      await waitFor(() => { expect(address(router)).toBe("/plan?new=1"); });
      await waitFor(() => { expect(screen.getByRole("status").textContent).toContain("Opening the planner"); });
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => { venues.resolve([venue]); await Promise.resolve(); });
      await plannerOpenOn("plan-new");
      expect(watch.shown()).toBe(false);
    });

    it("tries that layout again from the planner's bare address", async () => {
      const router = await openThenFailTheReload();
      await act(async () => { await router.navigate("/plan"); });
      await wouldNotLoadAgain();
      configApi.getPublicConfig.mockResolvedValue(plan("plan-open", { revision: 4 }));

      press("Try again");

      await plannerOpenOn("plan-open");
      expect(configApi.getPublicConfig).toHaveBeenLastCalledWith("plan-open");
      expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    });

    it("starts the new plan at the venue whose planner address the person is on", async () => {
      const anotherVenue: Venue = { ...venue, id: "venue-another", name: "Another Hall", slug: "another-hall" };
      spacesApi.listVenues.mockResolvedValue([anotherVenue, venue]);
      const router = await openThenFailTheReload();
      await act(async () => { await router.navigate("/v/trades-hall/plan"); });
      await wouldNotLoadAgain();

      press("Start a new plan");

      await plannerOpenOn("plan-new");
      expect(spacesApi.listSpaces).toHaveBeenCalledWith(venue.id);
      expect(spacesApi.listSpaces).not.toHaveBeenCalledWith(anotherVenue.id);
    });

    it("brings a sign-in from the planner's bare address back to that layout", async () => {
      const router = await openThenFailTheReload();
      await act(async () => { await router.navigate("/plan?space=saloon"); });
      await wouldNotLoadAgain();

      expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login?returnTo=%2Fplan%2Fplan-open");
    });

    it("does not send the person to check a link", async () => {
      await openThenFailTheReload();

      expect(await whatTheScreenSays()).toBe("Check your connection, then try again. If the plan is on your account, sign in to open it.");
    });

    it("does not speak of another account to someone signed in", async () => {
      useAuthStore.getState().setUser(client);
      configApi.getConfig.mockResolvedValue(plan("plan-open", { userId: client.id, isPublicPreview: false }));
      openAt("/plan/plan-open");
      await plannerOpenOn("plan-open");
      configApi.getConfig.mockRejectedValue(NO_CONNECTION);
      await act(async () => { await useEditorStore.getState().reloadAfterConflict(true); });
      await wouldNotLoadAgain();

      expect(await whatTheScreenSays()).toBe("Check your connection, then try again.");
    });

    it("does not offer the sign-in while it is not known whether the person is signed in", async () => {
      await openThenFailTheReload();

      act(() => { useAuthStore.setState({ isLoading: true }); });

      expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
      expect(await whatTheScreenSays()).toBe("Check your connection, then try again.");
    });

    it("still says so when the person leaves the planner and comes back, and reads nothing until asked", async () => {
      const router = await openThenFailTheReload();
      const readsBefore = configApi.getPublicConfig.mock.calls.length;
      await act(async () => { await router.navigate("/login"); });
      await screen.findByText("The sign-in page");

      await act(async () => { await router.navigate(-1); });

      await wouldNotLoadAgain();
      expect(configApi.getPublicConfig.mock.calls.length).toBe(readsBefore);
    });

    it("shows the layout, not a new plan starting, at a hand-over's old entry when its work can be neither saved nor kept", async () => {
      const router = await openThenFailTheReload();
      const venues = deferred<Venue[]>();
      spacesApi.listVenues.mockReturnValue(venues.promise);
      press("Start a new plan");
      await waitFor(() => { expect(address(router)).toBe("/plan?new=1"); });
      await waitFor(() => { expect(useEditorStore.getState().configId).toBeNull(); });
      // Back to the plan, which opens this time; then Forward to the entry the hand-over left behind.
      configApi.getPublicConfig.mockResolvedValue(plan("plan-open"));
      await act(async () => { await router.navigate(-1); });
      await plannerOpenOn("plan-open");
      outgoingWork.held = Promise.resolve<Settled>("not-kept");

      await act(async () => { await router.navigate(1); });

      await plannerOpenOn("plan-open");
      expect(address(router)).toBe("/plan?new=1");
      expect(screen.queryByRole("heading", { name: "Starting a new plan" })).toBeNull();
      expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    });
  });

  describe("another layout still open under the link that failed", () => {
    it("tries the plan the address names, not the layout still open", async () => {
      const router = await openThenFailAnotherPlansLink();
      configApi.getPublicConfig.mockImplementation((configId) => Promise.resolve(plan(configId)));
      const readsBefore = configApi.getPublicConfig.mock.calls.length;

      press("Try again");

      await plannerOpenOn("plan-1");
      expect(address(router)).toBe("/plan/plan-1");
      expect(configApi.getPublicConfig.mock.calls.slice(readsBefore).map((call) => call[0])).toEqual(["plan-1"]);
    });

    it("shows that layout, not the link's failure, when the person goes back to its address", async () => {
      const router = await openThenFailAnotherPlansLink();
      const readsBefore = configApi.getPublicConfig.mock.calls.length;

      await act(async () => { await router.navigate(-1); });

      await plannerOpenOn("plan-open");
      expect(address(router)).toBe("/plan/plan-open");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(configApi.getPublicConfig.mock.calls.length).toBe(readsBefore);
    });

    it("reads the failed link afresh on coming back to it, without the old failure first", async () => {
      const router = await openThenFailAnotherPlansLink();
      await act(async () => { await router.navigate(-1); });
      await plannerOpenOn("plan-open");
      const read = deferred<Configuration>();
      configApi.getPublicConfig.mockReturnValue(read.promise);
      const watch = watchFor(FAILURE_SCREEN);

      await act(async () => { await router.navigate(1); });

      expect((await screen.findByRole("status")).textContent).toContain("Loading the saved layout");
      await act(async () => { read.resolve(plan("plan-1")); await Promise.resolve(); });
      await plannerOpenOn("plan-1");
      expect(watch.shown()).toBe(false);
    });

    it("does not show an old failure first when the read failed only after the person had gone back", async () => {
      configApi.getPublicConfig.mockResolvedValue(plan("plan-open"));
      const router = openAt("/plan/plan-open");
      await plannerOpenOn("plan-open");
      const firstRead = deferred<Configuration>();
      configApi.getPublicConfig.mockReturnValue(firstRead.promise);
      await act(async () => { await router.navigate("/plan/plan-1"); });
      await screen.findByRole("heading", { name: "Loading the saved layout" });
      await act(async () => { await router.navigate(-1); });
      // The read fails only now, with the page back on the layout that was open.
      await act(async () => { firstRead.reject(NO_CONNECTION); await Promise.resolve(); });
      await plannerOpenOn("plan-open");
      const secondRead = deferred<Configuration>();
      configApi.getPublicConfig.mockReturnValue(secondRead.promise);
      const watch = watchFor(FAILURE_SCREEN);

      await act(async () => { await router.navigate(1); });

      expect((await screen.findByRole("status")).textContent).toContain("Loading the saved layout");
      await act(async () => { secondRead.resolve(plan("plan-1")); await Promise.resolve(); });
      await plannerOpenOn("plan-1");
      expect(watch.shown()).toBe(false);
    });

    it("says it is starting a new plan while that layout's unsaved work is given its chance", async () => {
      const router = await openThenFailAnotherPlansLink();
      const settled = deferred<Settled>();
      outgoingWork.held = settled.promise;

      press("Start a new plan");

      expect((await screen.findByRole("status")).textContent).toContain("Starting a new plan");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(useEditorStore.getState().configId).toBe("plan-open");
      expect(address(router)).toBe("/plan/plan-1");
      const thatLayout = watchFor("[data-planner-config-id=plan-open]");
      const theFailure = watchFor(FAILURE_SCREEN);

      await act(async () => { settled.resolve("kept"); await Promise.resolve(); });
      await plannerOpenOn("plan-new");
      expect(address(router)).toBe("/plan/plan-new");
      // Neither the layout being left nor the failure is put back on screen on the way.
      expect(thatLayout.shown()).toBe(false);
      expect(theFailure.shown()).toBe(false);
    });

    it.each(["saved", "clear-refused"] as const)("starts the new plan once that work is settled as %s", async (outcome) => {
      const router = await openThenFailAnotherPlansLink();
      outgoingWork.held = Promise.resolve<Settled>(outcome);

      press("Start a new plan");

      await plannerOpenOn("plan-new");
      expect(address(router)).toBe("/plan/plan-new");
    });

    it("goes back to that layout when its unsaved work can be neither saved nor kept on this device", async () => {
      const router = await openThenFailAnotherPlansLink();
      outgoingWork.held = Promise.resolve<Settled>("not-kept");

      press("Start a new plan");

      await plannerOpenOn("plan-open");
      await waitFor(() => { expect(address(router)).toBe("/plan/plan-open"); });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    });

    it("leaves the person on the plan they opened meanwhile, once that work has had its chance", async () => {
      const router = await openThenFailAnotherPlansLink();
      const settled = deferred<Settled>();
      outgoingWork.held = settled.promise;
      press("Start a new plan");
      await screen.findByRole("heading", { name: "Starting a new plan" });
      configApi.getPublicConfig.mockResolvedValue(plan("plan-other"));
      await act(async () => { await router.navigate("/plan/plan-other"); });
      await plannerOpenOn("plan-other");

      settled.resolve("saved");
      await settle();

      expect(address(router)).toBe("/plan/plan-other");
      expect(screen.getByTestId("planner-3d-shell").getAttribute("data-planner-config-id")).toBe("plan-other");
      expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    });

    it("does not pull someone who has left the planner meanwhile into a new plan", async () => {
      const router = await openThenFailAnotherPlansLink();
      const settled = deferred<Settled>();
      outgoingWork.held = settled.promise;
      press("Start a new plan");
      await screen.findByRole("heading", { name: "Starting a new plan" });
      await act(async () => { await router.navigate("/login"); });
      await screen.findByText("The sign-in page");

      settled.resolve("saved");
      await settle();

      expect(address(router)).toBe("/login");
      expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    });

    it("shows the screen again, not a new plan starting, to someone who moved to another address of the same plan meanwhile", async () => {
      const router = await openThenFailAnotherPlansLink();
      const settled = deferred<Settled>();
      outgoingWork.held = settled.promise;
      press("Start a new plan");
      await screen.findByRole("heading", { name: "Starting a new plan" });

      await act(async () => { await router.navigate("/plan/plan-1?space=saloon"); });

      await wouldNotOpen();
      settled.resolve("saved");
      await settle();
      await wouldNotOpen();
      expect(address(router)).toBe("/plan/plan-1?space=saloon");
      expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    });

    it("gives the screen back if a new plan has still not started after ten seconds", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await openThenFailAnotherPlansLink();
      // Never settles: it stands in for a hand-over that never lands.
      outgoingWork.held = new Promise<Settled>(() => undefined);
      press("Start a new plan");
      await screen.findByRole("heading", { name: "Starting a new plan" });

      act(() => { vi.advanceTimersByTime(10000); });

      await wouldNotOpen();
    });
  });
});
