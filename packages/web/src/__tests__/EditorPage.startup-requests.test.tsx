import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode, type ReactElement } from "react";
import { createMemoryRouter, Link, MemoryRouter, Route, RouterProvider, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import type { BatchObjectInput, BatchSaveResponse, Configuration } from "../api/configurations.js";
import type { Space, Venue } from "../api/spaces.js";

// The /plan start-up chain: tracked-draft lookups run beside the venue and
// room lookups, the chosen draft is not read twice, and the room and venue
// reads start before the draft opens — without changing which draft opens,
// which endpoint an account loads through, or what a superseded route does.

vi.mock("../components/editor/cockpit/PlannerCockpit.js", () => ({
  PlannerCockpit: () => <div data-testid="planner-cockpit" />,
}));
vi.mock("../pages/BlueprintPage.js", () => ({ BlueprintPage: () => null }));
vi.mock("../components/editor/SaveSendPanel.js", () => ({ SaveSendPanel: () => null }));
vi.mock("../components/editor/MobilePlannerTopBar.js", () => ({ MobilePlannerTopBar: () => null }));
vi.mock("../components/editor/SubmitForReviewPanel.js", () => ({ SubmitForReviewPanel: () => null }));
vi.mock("../components/editor/EditorBridge.js", () => ({ EditorBridge: () => null }));
// A claimed plan joins its live room; these tests are about the requests that open it.
vi.mock("../components/editor/LayoutLiveLayer.js", () => ({ LayoutLiveLayer: () => null }));
vi.mock("../components/editor/ObjectNotePanel.js", () => ({ ObjectNotePanel: () => null }));
vi.mock("../components/editor/EventDetailsPanel.js", () => ({ EventDetailsPanel: () => null }));
vi.mock("../components/truth/TruthModeIndicator.js", () => ({ TruthModeIndicator: () => null }));
vi.mock("../hooks/use-media-query.js", () => ({ useIsCoarsePointer: () => false, useIsNarrowViewport: () => false }));
vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
// A signed-in layout closed with changes sends its action log's tail as it goes.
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
}));
vi.mock("../api/spaces.js", () => ({ listVenues: vi.fn(), listSpaces: vi.fn(), getSpace: vi.fn(), getVenue: vi.fn() }));

const configApi = vi.mocked(await import("../api/configurations.js"));
const spacesApi = vi.mocked(await import("../api/spaces.js"));
const { EditorPage } = await import("../pages/EditorPage.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { editorToBatch, onPlannerDraftStorageChange, useEditorStore } = await import("../stores/editor-store.js");

const venue: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null };
function room(id: string, slug: string, name: string): Space {
  return { id, venueId: venue.id, name, slug, widthM: "12", lengthM: "10", heightM: "4", floorPlanOutline: [] };
}
const reception = room("space-reception", "reception-room", "Reception Room");
const grandHall = room("space-grand", "grand-hall", "Grand Hall");

function draft(id: string, space: Space, extra: Partial<Configuration> = {}): Configuration {
  return {
    id, spaceId: space.id, venueId: space.venueId, userId: null, name: id, isPublicPreview: true, revision: 3,
    updatedAt: "2026-09-20T10:00:00.000Z",
    objects: [{ id: `${id}-table`, configurationId: id, assetDefinitionId: "round-table-6ft", positionX: "1", positionY: "0",
      positionZ: "2", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null }],
    ...extra,
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

/** The claim secret the create route gave this browser for a draft. */
function secretFor(configId: string): string {
  return `secret-for-${configId}-0123456789abcdef`;
}

/** Tracked drafts, oldest first, as the store records them, each with its claim secret. */
function track(...configIds: readonly string[]): void {
  localStorage.setItem("omnitwin_my_configs", JSON.stringify(configIds.map((configId, index) =>
    ({ configId, createdAt: `2026-09-2${String(index)}T10:00:00.000Z`, claimSecret: secretFor(configId) }))));
}

function lookupSignal(configId: string): AbortSignal | undefined {
  return configApi.getPublicConfig.mock.calls.find(([id]) => id === configId)?.[1];
}

function Location(): ReactElement {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

function LeavePlanner(): ReactElement {
  const navigate = useNavigate();
  return <button type="button" onClick={() => { void navigate("/elsewhere"); }}>Leave planner</button>;
}

// These cases exercise the tracked-draft lookups for the Reception Room, the /plan
// default until 26 Oct 2026; naming the room keeps them about the lookups, not the default.
function renderPlanner(entry = "/plan?space=reception-room"): void {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Location />
      <LeavePlanner />
      <Routes>
        <Route path="/plan" element={<EditorPage />} />
        <Route path="/plan/:code" element={<EditorPage />} />
        <Route path="/elsewhere" element={<p>Elsewhere</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

function location(): string | null {
  return screen.getByTestId("location").textContent;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useEditorStore.getState().reset();
  useAuthStore.getState().setUser(null);
  spacesApi.listVenues.mockResolvedValue([venue]);
  spacesApi.listSpaces.mockResolvedValue([grandHall, reception]);
  spacesApi.getVenue.mockResolvedValue({ ...venue, spaces: [grandHall, reception] });
  spacesApi.getSpace.mockImplementation((_venueId, spaceId) => Promise.resolve(spaceId === grandHall.id ? grandHall : reception));
});

afterEach(cleanup);

describe("tracked draft lookups", () => {
  it("start together, beside the venue lookup", async () => {
    const venues = deferred<Venue[]>();
    spacesApi.listVenues.mockReturnValue(venues.promise);
    configApi.getPublicConfig.mockReturnValue(new Promise(() => undefined));
    track("draft-a", "draft-b", "draft-c");
    renderPlanner();
    await waitFor(() => { expect(configApi.getPublicConfig).toHaveBeenCalledTimes(3); });
    expect(configApi.getPublicConfig.mock.calls.map(([id]) => id)).toEqual(["draft-c", "draft-b", "draft-a"]);
    expect(spacesApi.listSpaces).not.toHaveBeenCalled();
  });

  it("still open the newest tracked draft for the room, whatever order the answers arrive in", async () => {
    // Newest first: stale, reception (newer), grand hall, reception (older).
    track("reception-older", "grand", "reception-newer", "stale");
    const answers = new Map([
      ["stale", deferred<Configuration>()], ["reception-newer", deferred<Configuration>()],
      ["grand", deferred<Configuration>()], ["reception-older", deferred<Configuration>()],
    ]);
    configApi.getPublicConfig.mockImplementation((id) => answers.get(id)?.promise ?? Promise.reject(new Error(id)));
    renderPlanner();
    await screen.findByRole("heading", { name: "Opening the Reception Room planner" });

    await act(async () => {
      answers.get("reception-older")?.resolve(draft("reception-older", reception));
      answers.get("grand")?.resolve(draft("grand", grandHall));
      answers.get("reception-newer")?.resolve(draft("reception-newer", reception));
      await Promise.resolve();
    });
    // A newer entry has not answered yet, so nothing may be chosen.
    expect(location()).toBe("/plan");

    await act(async () => {
      answers.get("stale")?.reject(new ApiError(404, "Public preview configuration not found", "NOT_FOUND"));
      await Promise.resolve();
    });
    await waitFor(() => { expect(location()).toBe("/plan/reception-newer"); });
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
  });

  it("ignore stale, claimed, unreachable and other-room drafts exactly as before", async () => {
    track("other-room", "unreachable", "claimed", "stale");
    configApi.getPublicConfig.mockImplementation((id) => {
      if (id === "stale") return Promise.reject(new ApiError(404, "Public preview configuration not found", "NOT_FOUND"));
      if (id === "claimed") return Promise.resolve(draft("claimed", reception, { isPublicPreview: false, userId: "owner" }));
      if (id === "unreachable") return Promise.reject(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      return Promise.resolve(draft(id, grandHall));
    });
    configApi.createPublicConfig.mockResolvedValue(draft("created", reception));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledWith(reception.id);
  });

  it("never navigate for a superseded route, and are cancelled", async () => {
    track("reception-draft");
    const answer = deferred<Configuration>();
    configApi.getPublicConfig.mockReturnValue(answer.promise);
    renderPlanner();
    await screen.findByRole("heading", { name: "Opening the Reception Room planner" });
    fireEvent.click(screen.getByRole("button", { name: "Leave planner" }));
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
    expect(lookupSignal("reception-draft")?.aborted).toBe(true);

    await act(async () => { answer.resolve(draft("reception-draft", reception)); await answer.promise; });
    expect(location()).toBe("/elsewhere");
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
  });

  it("cancel the lookups left unanswered once a newer draft has been chosen", async () => {
    track("older", "newest");
    configApi.getPublicConfig.mockImplementation((id) => id === "newest"
      ? Promise.resolve(draft("newest", reception))
      : new Promise(() => undefined));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/newest"); });
    expect(lookupSignal("older")?.aborted).toBe(true);
  });
});

describe("opening the chosen draft", () => {
  it("gives a guest's planner the draft already read instead of reading it again", async () => {
    track("reception-draft");
    configApi.getPublicConfig.mockResolvedValue(draft("reception-draft", reception));
    renderPlanner();
    await waitFor(() => {
      expect(screen.getByTestId("planner-3d-shell").getAttribute("data-planner-config-id")).toBe("reception-draft");
    });
    expect(configApi.getPublicConfig).toHaveBeenCalledTimes(1);
    expect(configApi.getConfig).not.toHaveBeenCalled();
    expect(useEditorStore.getState()).toMatchObject({
      configId: "reception-draft", spaceId: reception.id, venueId: venue.id, configRevision: 3, isPublicPreview: true, isDirty: false,
    });
    expect(useEditorStore.getState().objects.map((object) => [object.id, object.positionX])).toEqual([["reception-draft-table", 1]]);
  });

  it("still loads a signed-in account's reopened draft through the authenticated endpoint", async () => {
    useAuthStore.getState().setUser({ id: "planner-1", email: "planner@example.test", name: "Planner", role: "planner", platformRole: "none", venueId: venue.id });
    track("reception-draft");
    configApi.getPublicConfig.mockResolvedValue(draft("reception-draft", reception));
    configApi.getConfig.mockResolvedValue(draft("reception-draft", reception));
    renderPlanner();
    await waitFor(() => {
      expect(screen.getByTestId("planner-3d-shell").getAttribute("data-planner-config-id")).toBe("reception-draft");
    });
    expect(configApi.getConfig).toHaveBeenCalledWith("reception-draft");
    // Only the lookup used the public endpoint.
    expect(configApi.getPublicConfig).toHaveBeenCalledTimes(1);
    // The draft was made theirs before the authenticated read, which refuses
    // a plan nobody owns to anyone off the venue floor.
    expect(configApi.claimConfig).toHaveBeenCalledWith("reception-draft", secretFor("reception-draft"));
    expect(configApi.claimConfig.mock.invocationCallOrder[0] ?? Infinity)
      .toBeLessThan(configApi.getConfig.mock.invocationCallOrder[0] ?? -Infinity);
  });

  it("reads the room and venue while the draft is created, then does not read the room again", async () => {
    const created = deferred<Configuration>();
    configApi.createPublicConfig.mockReturnValue(created.promise);
    renderPlanner();
    await waitFor(() => { expect(configApi.createPublicConfig).toHaveBeenCalledWith(reception.id); });
    expect(spacesApi.getSpace).toHaveBeenCalledWith(venue.id, reception.id);
    expect(spacesApi.getVenue).toHaveBeenCalledWith(venue.id);

    await act(async () => { created.resolve(draft("created", reception, { revision: 1, objects: [] })); await created.promise; });
    await waitFor(() => { expect(useEditorStore.getState().space?.id).toBe(reception.id); });
    expect(location()).toBe("/plan/created");
    expect(spacesApi.getSpace).toHaveBeenCalledTimes(1);
  });
});

// Release audit, batch C: a signed-in person's new plan was created ownerless,
// so a client's saves were refused and a member of staff's plan stayed out of
// their lists and open to the preview sweep. It is claimed as it is created.
describe("a signed-in person's new plan", () => {
  const client = { id: "client-1", email: "client@example.test", name: "Client", role: "client", platformRole: "none" as const, venueId: null };

  it("is claimed as soon as it is created, so it saves to their account", async () => {
    useAuthStore.getState().setUser(client);
    configApi.createPublicConfig.mockResolvedValue({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    configApi.claimConfig.mockResolvedValue(draft("created", reception, { revision: 1, objects: [], isPublicPreview: false, userId: client.id }));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(configApi.claimConfig).toHaveBeenCalledWith("created", secretFor("created"));
    await waitFor(() => { expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: false }); });
  });

  it("leaves a guest's new plan a public draft", async () => {
    configApi.createPublicConfig.mockResolvedValue({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(configApi.claimConfig).not.toHaveBeenCalled();
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: true });
  });

  it("still opens the plan, as a public draft, when the claim is refused", async () => {
    useAuthStore.getState().setUser(client);
    configApi.createPublicConfig.mockResolvedValue({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    configApi.claimConfig.mockRejectedValue(new ApiError(409, "Configuration is already claimed", "ALREADY_CLAIMED"));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledWith("created", secretFor("created")); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: true });
  });

  it("keeps the secret only with this browser's own draft, and spends it on the claim", async () => {
    useAuthStore.getState().setUser(client);
    configApi.createPublicConfig.mockResolvedValue({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    configApi.claimConfig.mockResolvedValue(draft("created", reception, { revision: 1, objects: [], isPublicPreview: false, userId: client.id }));
    renderPlanner();
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    const tracked = JSON.parse(localStorage.getItem("omnitwin_my_configs") ?? "[]") as { configId: string; claimSecret?: string }[];
    expect(tracked).toContainEqual(expect.objectContaining({ configId: "created" }));
    expect(tracked.find((entry) => entry.configId === "created")?.claimSecret).toBeUndefined();
  });

  // Release audit public-surface-1: a draft this browser cannot claim (one
  // made before claim secrets) would open as a plan the account may not save.
  it("does not reopen a draft this browser cannot claim, and starts a plan of their own", async () => {
    useAuthStore.getState().setUser(client);
    localStorage.setItem("omnitwin_my_configs", JSON.stringify([{ configId: "reception-draft", createdAt: "2026-09-20T10:00:00.000Z" }]));
    configApi.getPublicConfig.mockResolvedValue(draft("reception-draft", reception));
    configApi.createPublicConfig.mockResolvedValue({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    configApi.claimConfig.mockResolvedValue(draft("created", reception, { revision: 1, objects: [], isPublicPreview: false, userId: client.id }));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(configApi.getPublicConfig).not.toHaveBeenCalled();
    expect(configApi.claimConfig).not.toHaveBeenCalledWith("reception-draft", expect.anything());
  });
});

// planner-qol A-X3: a claimed draft is private, so the public lookup could not
// see it, and every visit to /plan made and claimed another empty plan. A
// signed-in person's own empty, recent plan opens again; "Start a new plan"
// (?new=1) always makes a fresh one.
describe("a signed-in person coming back to /plan", () => {
  const planner = { id: "planner-9", email: "planner9@example.test", name: "Planner", role: "client", platformRole: "none" as const, venueId: null };
  const recently = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
  const ownEmpty = (extra: Partial<Configuration> = {}): Configuration =>
    draft("own-plan", reception, { userId: planner.id, isPublicPreview: false, objects: [], updatedAt: recently, ...extra });
  /** A tracked draft of this browser's that was claimed, so it holds no secret. */
  const trackClaimed = (configId: string): void => {
    localStorage.setItem("omnitwin_my_configs", JSON.stringify([{ configId, createdAt: "2026-10-26T08:00:00.000Z" }]));
  };

  beforeEach(() => {
    useAuthStore.getState().setUser(planner);
    configApi.createPublicConfig.mockResolvedValue({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    configApi.claimConfig.mockResolvedValue(draft("created", reception, { revision: 1, objects: [], isPublicPreview: false, userId: planner.id }));
  });

  it("opens their own empty plan for the room again rather than making another", async () => {
    trackClaimed("own-plan");
    configApi.getConfig.mockResolvedValue(ownEmpty());
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/own-plan"); });
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    expect(configApi.claimConfig).not.toHaveBeenCalled();
  });

  it("makes a fresh plan for Start a new plan, and leaves the request off the address", async () => {
    trackClaimed("own-plan");
    configApi.getConfig.mockResolvedValue(ownEmpty());
    renderPlanner("/plan?new=1");
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    expect(configApi.getConfig).not.toHaveBeenCalledWith("own-plan");
  });

  it.each([
    ["a plan with pieces on it", { objects: draft("x", reception).objects ?? [] }],
    ["a plan last changed over a week ago", { updatedAt: "2026-09-01T10:00:00.000Z" }],
    ["someone else's plan", { userId: "someone-else" }],
  ] as const)("does not reopen %s, and makes a new one", async (_case, extra) => {
    trackClaimed("own-plan");
    configApi.getConfig.mockResolvedValue(ownEmpty(extra));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
  });
});

// The start-up above ran only on an empty page. A layout still open from an
// earlier visit in the same tab therefore stayed on screen under the address
// that asked for another ("Start a new plan", /plan, a room), and what the
// person changed there, believing it new, was saved into the old plan; after a
// load error, "Start a fresh planner draft" showed the same error again. Such
// a layout is now left the way the slate's room switch leaves one: its unsaved
// work is saved, or kept on this device, first.
describe("a layout still open in the page when the planner is asked for another", () => {
  type Person = { readonly id: string; readonly email: string; readonly name: string; readonly role: "client"; readonly platformRole: "none"; readonly venueId: null };
  const owner: Person = { id: "client-7", email: "client7@example.test", name: "Client", role: "client", platformRole: "none", venueId: null };
  const people: [string, Person | null][] = [["a guest", null], ["a signed-in client", owner]];
  type PlannerRouter = ReturnType<typeof createMemoryRouter>;

  /** Plan A, furnished and saved at revision 3: a guest's draft, or the client's own plan. */
  function servePlanA(person: Person | null): void {
    useAuthStore.getState().setUser(person);
    const planA = draft("plan-a", grandHall, person === null ? {} : { isPublicPreview: false, userId: person.id });
    const notFound = (): Promise<Configuration> => Promise.reject(new ApiError(404, "Configuration not found", "NOT_FOUND"));
    configApi.getPublicConfig.mockImplementation((id) => (id === "plan-a" && person === null ? Promise.resolve(planA) : notFound()));
    configApi.getConfig.mockImplementation((id) => (id === "plan-a" && person !== null ? Promise.resolve(planA) : notFound()));
  }

  /** The server takes a save and answers with the pieces it now holds. */
  function accepted(configurationId: string, pieces: readonly BatchObjectInput[], revision: number): Promise<BatchSaveResponse> {
    return Promise.resolve({
      revision: revision + 1,
      objects: pieces.map((piece, index) => ({
        id: piece.id ?? `${configurationId}-piece-${String(index)}`, configurationId, assetDefinitionId: piece.assetDefinitionId,
        positionX: String(piece.positionX), positionY: String(piece.positionY), positionZ: String(piece.positionZ),
        rotationX: String(piece.rotationX), rotationY: String(piece.rotationY), rotationZ: String(piece.rotationZ),
        scale: String(piece.scale), sortOrder: piece.sortOrder, metadata: null,
      })),
    });
  }

  /** Every save sent for a layout: the pieces, and the revision it was made against. */
  function savesTo(configId: string): { readonly pieces: readonly BatchObjectInput[]; readonly revision: number }[] {
    return [...configApi.publicBatchSave.mock.calls, ...configApi.authBatchSave.mock.calls]
      .filter(([id]) => id === configId)
      .map(([, pieces, revision]) => ({ pieces, revision }));
  }

  function plannerRouter(entries: readonly string[] = ["/plan/plan-a"]): PlannerRouter {
    return createMemoryRouter([
      // The client's home page and its two ways into the planner (ClientHomePage).
      { path: "/home", element: <nav><Link to="/plan?new=1">Start a new plan</Link> <Link to="/plan">Plan a room</Link></nav> },
      { path: "/plan", element: <EditorPage /> },
      { path: "/plan/:code", element: <EditorPage /> },
    ], { initialEntries: [...entries] });
  }

  function address(router: PlannerRouter): string {
    return `${router.state.location.pathname}${router.state.location.search}`;
  }

  /** The layout the planner has on screen, or null when it shows none. */
  function shownLayout(): string | null {
    return screen.queryByTestId("planner-3d-shell")?.getAttribute("data-planner-config-id") ?? null;
  }

  async function openPlanA(router: PlannerRouter, strict = false): Promise<void> {
    const app = <RouterProvider router={router} />;
    render(strict ? <StrictMode>{app}</StrictMode> : app);
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
  }

  /** Back to the home page in the same tab, then one of its links into the planner. */
  async function goHomeAndPress(router: PlannerRouter, link = "Start a new plan"): Promise<void> {
    await act(async () => { await router.navigate("/home"); });
    fireEvent.click(await screen.findByRole("link", { name: link }));
  }

  /** Another tab signs this person out of the browser, and this tab hears the notice that tab
   *  writes first (purgePlannerDraftsOf in lib/planner-draft-storage). */
  function signedOutInAnotherTab(userId: string): void {
    onPlannerDraftStorageChange({ key: "venviewer:planner-drafts-signed-out", newValue: JSON.stringify({ userId, atMs: Date.now() }) });
  }

  beforeEach(() => {
    configApi.createPublicConfig.mockResolvedValue({ ...draft("created", grandHall, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    configApi.claimConfig.mockResolvedValue(draft("created", grandHall, { revision: 1, objects: [], isPublicPreview: false, userId: owner.id }));
    configApi.publicBatchSave.mockImplementation(accepted);
    configApi.authBatchSave.mockImplementation(accepted);
  });

  it.each(people)("Start a new plan opens a new plan for %s, and plan A stays as it was saved", async (_who, person) => {
    servePlanA(person);
    const router = plannerRouter();
    await openPlanA(router);
    const venues = deferred<Venue[]>();
    spacesApi.listVenues.mockReturnValue(venues.promise);

    await goHomeAndPress(router);
    await waitFor(() => { expect(address(router)).toBe("/plan?new=1"); });
    // Plan A is neither on screen nor in the editor under the new plan's address.
    await waitFor(() => { expect(useEditorStore.getState().configId).not.toBe("plan-a"); });
    expect(shownLayout()).toBeNull();
    expect(screen.getByRole("heading", { name: "Opening the planner" })).toBeTruthy();

    await act(async () => { venues.resolve([venue]); await venues.promise; });
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    expect(configApi.createPublicConfig).toHaveBeenCalledWith(grandHall.id);
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", objects: [] });
    // Plan A had nothing unsaved, so nothing was written to it.
    expect(savesTo("plan-a")).toEqual([]);

    // The browser's Back still opens plan A, as it was saved.
    await act(async () => { await router.navigate(-2); });
    expect(address(router)).toBe("/plan/plan-a");
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    expect(useEditorStore.getState().objects.map((piece) => piece.id)).toEqual(["plan-a-table"]);
  });

  it.each(people)("saves what %s changed in plan A into plan A before the new plan opens", async (_who, person) => {
    servePlanA(person);
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    const edited = useEditorStore.getState().objects.map(editorToBatch);

    await goHomeAndPress(router);
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(savesTo("plan-a")).toEqual([{ pieces: edited, revision: 3 }]);
    expect(savesTo("created")).toEqual([]);
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", objects: [], leftBehind: null });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
  });

  it("keeps on this device what a guest changed in plan A when it cannot be saved, notes it, and opens the new plan", async () => {
    servePlanA(null);
    configApi.publicBatchSave.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    expect(useEditorStore.getState().keptOnDevice).toBe(true);
    const edited = useEditorStore.getState().objects.map((piece) => [piece.id, piece.positionX]);

    await goHomeAndPress(router);
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(useEditorStore.getState().configId).toBe("created");
    // The note the new plan shows says where plan A's changes are.
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });

    // Opened again, plan A has them back.
    configApi.publicBatchSave.mockImplementation(accepted);
    await act(async () => { await router.navigate(-2); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    expect(useEditorStore.getState().objects.map((piece) => [piece.id, piece.positionX])).toEqual(edited);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it("keeps plan A open at its own address, its changes unsaved but not discarded, when they can be neither saved nor kept here", async () => {
    const person: Person = { ...owner, id: "client-signed-out-elsewhere" };
    servePlanA(person);
    configApi.authBatchSave.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const router = plannerRouter();
    await openPlanA(router);
    // Signed out of this browser in another tab: nothing of theirs is kept on this device.
    signedOutInAnotherTab(person.id);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    expect(useEditorStore.getState().keptOnDevice).toBe(false);
    const edited = useEditorStore.getState().objects;

    await goHomeAndPress(router);
    await waitFor(() => { expect(address(router)).toBe("/plan/plan-a"); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "plan-a", isDirty: true, objects: edited });
    expect(savesTo("plan-a")).toHaveLength(1);
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
  });

  it("opens one new plan, and saves plan A once, when Start a new plan is pressed again while plan A is still being left", async () => {
    servePlanA(null);
    let land: () => void = () => undefined;
    configApi.publicBatchSave.mockImplementation((configId, pieces, revision) => new Promise<BatchSaveResponse>((resolve) => {
      land = () => { resolve(accepted(configId, pieces, revision)); };
    }));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });

    await goHomeAndPress(router);
    await waitFor(() => { expect(savesTo("plan-a")).toHaveLength(1); });
    expect(shownLayout()).toBeNull();
    // Back to the home page before plan A has been left, and the same link again.
    await act(async () => { await router.navigate(-1); });
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(address(router)).toBe("/plan?new=1"); });
    await act(async () => { land(); await Promise.resolve(); });

    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(savesTo("plan-a")).toHaveLength(1);
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", leftBehind: null });
  });

  it("does the same under StrictMode: plan A's changes saved once, one new plan", async () => {
    servePlanA(null);
    const router = plannerRouter();
    await openPlanA(router, true);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    const edited = useEditorStore.getState().objects.map(editorToBatch);

    await goHomeAndPress(router);
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(savesTo("plan-a")).toEqual([{ pieces: edited, revision: 3 }]);
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
  });

  it("Start a fresh planner draft, after another layout failed to load, opens a fresh draft instead of the same error", async () => {
    servePlanA(null);
    const router = plannerRouter();
    await openPlanA(router);
    await act(async () => { await router.navigate("/plan/plan-b"); });
    expect(await screen.findByRole("heading", { name: "Layout could not be loaded" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start a fresh planner draft" }));
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(screen.queryByRole("heading", { name: "Layout could not be loaded" })).toBeNull();
    expect(useEditorStore.getState().error).toBeNull();
    expect(savesTo("plan-a")).toEqual([]);
  });

  it("Plan a room, with plan A still open, opens the planner as a first visit would", async () => {
    servePlanA(owner);
    const router = plannerRouter();
    await openPlanA(router);

    await goHomeAndPress(router, "Plan a room");
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    expect(savesTo("plan-a")).toEqual([]);
  });

  it("leaves plan A when its read lands only after Start a new plan was pressed", async () => {
    useAuthStore.getState().setUser(null);
    const read = deferred<Configuration>();
    configApi.getPublicConfig.mockImplementation((id) => (id === "plan-a"
      ? read.promise
      : Promise.reject(new ApiError(404, "Configuration not found", "NOT_FOUND"))));
    const router = plannerRouter();
    render(<RouterProvider router={router} />);
    await screen.findByRole("heading", { name: "Loading the saved layout" });
    const venues = deferred<Venue[]>();
    spacesApi.listVenues.mockReturnValue(venues.promise);

    await goHomeAndPress(router);
    await waitFor(() => { expect(spacesApi.listVenues).toHaveBeenCalled(); });
    await act(async () => { read.resolve(draft("plan-a", grandHall)); await read.promise; });
    await waitFor(() => { expect(useEditorStore.getState().configId).not.toBe("plan-a"); });
    expect(shownLayout()).toBeNull();

    await act(async () => { venues.resolve([venue]); await venues.promise; });
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
  });

  it("keeps the plan it has just made at the new plan's address while a signed-in client's claim is on its way", async () => {
    useAuthStore.getState().setUser(owner);
    const claim = deferred<Configuration>();
    configApi.claimConfig.mockReturnValue(claim.promise);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);

    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(address(router)).toBe("/plan?new=1");
    await act(async () => {
      claim.resolve(draft("created", grandHall, { revision: 1, objects: [], isPublicPreview: false, userId: owner.id }));
      await claim.promise;
    });
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().configId).toBe("created");
  });
});
