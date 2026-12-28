import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Suspense, type ReactElement, type ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyEventInstructions } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import type { Configuration } from "../api/configurations.js";
import type { Space, Venue } from "../api/spaces.js";

// ---------------------------------------------------------------------------
// A sign-in that ends while something typed in Event details is not saved.
//
// It ends by itself, or in another tab of the same browser, and no press in
// this one asks about the words. The planner's sign-in boundary then puts the
// page up afresh, and the sheet with it, or leaves the page where it is and
// the sheet reads the layout again: either way what was typed was gone, and
// nothing said so. Signing in again puts the page up afresh once more.
//
// These tests run the real page, sheet and stores inside the real boundary;
// only Clerk's provider (reduced to its access gate), the 3D room and the
// network are replaced.
// ---------------------------------------------------------------------------

const sessionHint = vi.hoisted(() => vi.fn(() => true));
vi.mock("../lib/clerk-session-hint.js", () => ({ hasLikelyClerkSession: sessionHint }));
vi.mock("react-router-dom", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-router-dom")>(),
  createBrowserRouter: vi.fn(() => ({})),
}));
vi.mock("../components/auth/ClerkRouteProvider.js", async () => {
  const { useAuthStore: authStore } = await import("../stores/auth-store.js");
  return {
    // As the real provider's WorkspaceAccessGate does: its own screen stands in
    // for the page while the person's access is checked.
    ClerkRouteProvider: ({ children }: { readonly children: ReactNode }) => {
      const checking = authStore((state) => state.accessStatus === "checking");
      return <div data-testid="clerk-provider">{checking ? <p>Checking access</p> : children}</div>;
    },
  };
});
/** Each time the planner around the sheet is drawn: the room is drawn with it. */
const plannerDrawn = vi.hoisted(() => vi.fn());
vi.mock("../components/editor/cockpit/PlannerCockpit.js", () => ({
  PlannerCockpit: () => { plannerDrawn(); return <div data-testid="planner-cockpit" />; },
}));
vi.mock("../pages/BlueprintPage.js", () => ({ BlueprintPage: () => null }));
vi.mock("../components/editor/SaveSendPanel.js", () => ({ SaveSendPanel: () => null }));
vi.mock("../components/editor/MobilePlannerTopBar.js", () => ({ MobilePlannerTopBar: () => null }));
vi.mock("../components/editor/SubmitForReviewPanel.js", () => ({ SubmitForReviewPanel: () => null }));
vi.mock("../components/editor/EditorBridge.js", () => ({ EditorBridge: () => null }));
vi.mock("../components/editor/LayoutLiveLayer.js", () => ({ LayoutLiveLayer: () => null }));
vi.mock("../components/editor/ObjectNotePanel.js", () => ({ ObjectNotePanel: () => null }));
vi.mock("../components/truth/TruthModeIndicator.js", () => ({ TruthModeIndicator: () => null }));
vi.mock("../hooks/use-media-query.js", () => ({ useIsCoarsePointer: () => false, useIsNarrowViewport: () => false }));
vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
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
const { EditorPage } = await import("../pages/EditorPage.js");
const { PlannerAuthBoundary } = await import("../router.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { useEditorStore } = await import("../stores/editor-store.js");
const { usePlannerArrivalStore } = await import("../stores/planner-arrival-store.js");
const { forgetUnsentWords } = await import("../lib/unsent-words.js");
const eventKind = await import("../lib/event-kind-record.js");

const venue: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const reception: Space = { id: "space-reception", venueId: venue.id, name: "Reception Room", slug: "reception-room", widthM: "12", lengthM: "10", heightM: "4", floorPlanOutline: [] };

const planner = { id: "staff-1", email: "planner@example.test", name: "Fixture Planner", role: "staff", platformRole: "none" as const, venueId: venue.id };
const colleague = { id: "staff-2", email: "colleague@example.test", name: "Fixture Colleague", role: "staff", platformRole: "none" as const, venueId: venue.id };

const TABLE = { id: "layout-1-table", configurationId: "layout-1", assetDefinitionId: "round-table-6ft", positionX: "1", positionY: "0",
  positionZ: "2", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };

function layout(specialInstructions: string): Configuration {
  return { id: "layout-1", spaceId: reception.id, venueId: venue.id, userId: planner.id, name: "Dinner", isPublicPreview: false, revision: 3,
    updatedAt: "2026-12-20T10:00:00.000Z", objects: [TABLE], metadata: { instructions: { ...emptyEventInstructions(), specialInstructions } } };
}

const SIGNED_OUT = new ApiError(401, "Session expired - please sign in again", "UNAUTHORIZED");

function Location(): ReactElement {
  const { pathname, search } = useLocation();
  return <output data-testid="location">{pathname + search}</output>;
}

function renderPlanner(): void {
  const page = <Suspense fallback={<p>Loading</p>}><PlannerAuthBoundary><EditorPage /></PlannerAuthBoundary></Suspense>;
  render(
    <MemoryRouter initialEntries={["/plan/layout-1"]}>
      <Location />
      <Routes>
        <Route path="/plan/:code" element={page} />
        <Route path="/login" element={<p>The sign-in page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The layout is open and its room drawn, which lifts the arrival's curtain: the played room draws nothing. */
async function plannerOpen(): Promise<void> {
  await waitFor(() => { expect(screen.getByTestId("planner-3d-shell").getAttribute("data-planner-config-id")).toBe("layout-1"); });
  act(() => { usePlannerArrivalStore.getState().dismissImmediately(); });
}

async function openAndType(words: string): Promise<void> {
  await plannerOpen();
  fireEvent.click(screen.getByRole("button", { name: "Event details" }));
  fireEvent.change(await screen.findByDisplayValue("Old text"), { target: { value: words } });
}

/** The sign-in ends with nobody pressing anything in this tab. */
async function signInEnds(): Promise<void> {
  configApi.getConfig.mockRejectedValue(SIGNED_OUT);
  await act(async () => { useAuthStore.getState().setUser(null); await Promise.resolve(); });
  await plannerOpen();
}

/** Clerk reports a sign-in, the access card stands while it is checked, and the API names the person. */
async function signsIn(person: typeof planner): Promise<void> {
  configApi.getConfig.mockResolvedValue(layout("Old text"));
  sessionHint.mockReturnValue(true);
  act(() => { useAuthStore.getState().beginAccessCheck(person.email); });
  await waitFor(() => { expect(screen.queryByTestId("planner-3d-shell")).toBeNull(); });
  act(() => { useAuthStore.getState().setUser(person); });
  await plannerOpen();
}

const sheet = (): HTMLElement => screen.getByRole("dialog", { name: "Event details" });
/** The sheet, opened by itself. */
const findSheet = (): Promise<HTMLElement> => screen.findByRole("dialog", { name: "Event details" });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  forgetUnsentWords();
  sessionHint.mockReturnValue(true);
  useEditorStore.getState().reset();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true, error: null, accessStatus: "signed_out", accessEmail: null });
  useAuthStore.getState().setUser(planner);
  spacesApi.listVenues.mockResolvedValue([venue]);
  spacesApi.listSpaces.mockResolvedValue([reception]);
  spacesApi.getVenue.mockResolvedValue({ ...venue, spaces: [reception] });
  spacesApi.getSpace.mockResolvedValue(reception);
  configApi.getConfig.mockResolvedValue(layout("Old text"));
  configApi.patchConfigMetadata.mockResolvedValue({ id: "layout-1" });
  eventKind.resetEventKindQuestionForTesting();
});

afterEach(cleanup);

/** What becomes of the page as the sign-in ends: it goes by whether Clerk's own cookie has said so yet. */
const ENDINGS = [
  ["puts the planner up afresh", false],
  ["leaves the planner where it is", true],
] as const;

describe.each(ENDINGS)("a sign-in that ends while Event details holds words not saved, and %s", (_what, hinted) => {
  it("says so while nobody is signed in, without the words, and gives the same person their words back", async () => {
    renderPlanner();
    await openAndType("Piper arrives at 18:40");
    sessionHint.mockReturnValue(hinted);
    await signInEnds();

    const said = await within(await findSheet()).findByRole("alert");
    expect(said.textContent).toContain("You are signed out. What was typed here is not saved.");
    expect(within(said).getByRole("link", { name: "Sign in (opens a new tab)" }).getAttribute("target")).toBe("_blank");
    expect(document.body.innerHTML).not.toContain("Piper");
    expect(document.body.textContent).not.toContain("Fixture Planner");
    expect(within(sheet()).queryByText("No unsaved changes")).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: "Save" })).toBeNull();

    await signsIn(planner);

    expect(await within(await findSheet()).findByDisplayValue("Piper arrives at 18:40")).toBeTruthy();
    expect(within(sheet()).getAllByText("What you typed here before is back. It is not saved yet.").length).toBeGreaterThan(0);
    expect(configApi.patchConfigMetadata).not.toHaveBeenCalled();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(configApi.patchConfigMetadata).toHaveBeenCalledTimes(1); });
    expect(configApi.patchConfigMetadata.mock.calls[0]?.[1]).toMatchObject({ instructions: { specialInstructions: "Piper arrives at 18:40" } });
    await waitFor(() => { expect(within(sheet()).queryByText(/is back/)).toBeNull(); });
  });

  it("never shows them to somebody else who signs in here", async () => {
    renderPlanner();
    await openAndType("Piper arrives at 18:40");
    sessionHint.mockReturnValue(hinted);
    await signInEnds();
    await within(await findSheet()).findByRole("alert");

    await signsIn(colleague);

    // Nothing opens by itself for them, and the sheet they open is the layout's own.
    expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Event details" }));
    expect(await within(sheet()).findByDisplayValue("Old text")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/is back|kept on this page/);
    expect(document.body.innerHTML).not.toContain("Piper");
  });
});

describe("the sheet, for somebody who stays signed in", () => {
  it("does not have the planner drawn again for what is typed in it, nor for its save", async () => {
    renderPlanner();
    await plannerOpen();
    fireEvent.click(screen.getByRole("button", { name: "Event details" }));
    const field = await screen.findByDisplayValue("Old text");
    plannerDrawn.mockClear();
    fireEvent.change(field, { target: { value: "P" } });
    fireEvent.change(field, { target: { value: "Pi" } });
    fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    await within(sheet()).findAllByText(/^Saved at/u);
    expect(plannerDrawn).not.toHaveBeenCalled();
  });
});

describe("the sheet that waits for a person who signs in again", () => {
  it("can be closed meanwhile, is not opened again by itself, and still says so when it is", async () => {
    renderPlanner();
    await openAndType("Piper arrives at 18:40");
    await signInEnds();
    await within(await findSheet()).findByRole("alert");

    fireEvent.click(within(within(sheet()).getByRole("contentinfo")).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Event details" }));
    expect((await within(await findSheet()).findByRole("alert")).textContent).toContain("You are signed out.");

    await signsIn(planner);
    expect(await within(await findSheet()).findByDisplayValue("Piper arrives at 18:40")).toBeTruthy();
  });

  it("brings nothing back once the person has discarded it", async () => {
    renderPlanner();
    await openAndType("Piper arrives at 18:40");
    fireEvent.click(within(within(sheet()).getByRole("contentinfo")).getByRole("button", { name: "Close" }));
    fireEvent.click(within(sheet()).getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();

    await signInEnds();
    expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
    await signsIn(planner);
    expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
  });
});
