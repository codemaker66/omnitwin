import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode, useState, type ReactElement } from "react";
import { createMemoryRouter, Link, MemoryRouter, Route, RouterProvider, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import type { BatchObjectInput, BatchSaveResponse, Configuration, CreatedPublicConfiguration } from "../api/configurations.js";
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
vi.mock("../components/grand-hall/hall-survey-early.js", () => ({ startHallSurveyFiles: vi.fn(() => Promise.resolve(true)) }));
vi.mock("../lib/device-tier.js", async (importOriginal) => {
  const own = await importOriginal<typeof import("../lib/device-tier.js")>();
  return { ...own, currentDeviceContext: vi.fn(own.currentDeviceContext) };
});

const configApi = vi.mocked(await import("../api/configurations.js"));
const spacesApi = vi.mocked(await import("../api/spaces.js"));
const { EditorPage } = await import("../pages/EditorPage.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { editorToBatch, onPlannerDraftStorageChange, useEditorStore } = await import("../stores/editor-store.js");
const { roomSwitchState } = await import("../lib/planner-room-switch.js");
const { startHallSurveyFiles } = vi.mocked(await import("../components/grand-hall/hall-survey-early.js"));
const { hallSurveyStartFiles } = await import("../components/grand-hall/hall-survey-files.js");
const { currentDeviceContext } = vi.mocked(await import("../lib/device-tier.js"));
const { usePlannerArrivalStore } = await import("../stores/planner-arrival-store.js");
const { resetTradesHallVenueReads } = await import("../hooks/use-trades-hall-venue.js");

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

/** The create route's answer to each draft request in turn. Past the last it
 *  never answers, so a start-up that keeps asking fails on the number of
 *  requests instead of asking without end. */
function answerDraftRequests(...answers: readonly (CreatedPublicConfiguration | Promise<CreatedPublicConfiguration>)[]): void {
  let asked = 0;
  configApi.createPublicConfig.mockImplementation(() => {
    const answer = answers[asked];
    asked += 1;
    return answer === undefined ? new Promise<CreatedPublicConfiguration>(() => undefined) : Promise.resolve(answer);
  });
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
  answerDraftRequests();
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
    answerDraftRequests(draft("created", reception));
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

// T-1080. The 3D scene is a stand-in here, so nothing but the page itself can ask for the hall's photographs.
describe("the photographs of a saved plan's hall", () => {
  const recordedHall: Space = { ...grandHall, floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline] };
  const PHONE = { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36", maxTouchPoints: 5 };
  /** Every picture asked for ahead of an <img>, each coming when the test lets it. */
  const pictures: { srcset: string; sizes: string; onload: (() => void) | null }[] = [];
  class PictureAhead {
    srcset = "";
    sizes = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() { pictures.push(this); }
    setAttribute(): void { /* its haste */ }
  }
  beforeEach(() => {
    currentDeviceContext.mockReturnValue(PHONE);
    pictures.length = 0;
    vi.stubGlobal("Image", PictureAhead);
    resetTradesHallVenueReads();
  });
  afterEach(() => {
    currentDeviceContext.mockReset();
    vi.unstubAllGlobals();
  });

  it("start as the plan's room is read, without waiting for its 3D scene, behind the picture that its curtain shows", async () => {
    const read = deferred<Space>();
    spacesApi.getSpace.mockReturnValue(read.promise);
    configApi.getPublicConfig.mockResolvedValue(draft("saved", recordedHall));
    renderPlanner("/plan/saved");
    await waitFor(() => { expect(spacesApi.getSpace).toHaveBeenCalledWith(venue.id, recordedHall.id); });
    expect(pictures).toHaveLength(0);

    await act(async () => { read.resolve(recordedHall); await read.promise; });
    await waitFor(() => { expect(pictures).toHaveLength(1); });
    await act(async () => { await Promise.resolve(); });
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    // The scene is a stand-in, so nobody has told the curtain which room it covers. Told, it asks for this very picture.
    act(() => { usePlannerArrivalStore.getState().updateArrival({ roomSlug: "grand-hall", isTradesHall: true }); });
    const shown = document.querySelector<HTMLImageElement>(".vv-arrival__plate--start");
    expect([shown?.getAttribute("srcset"), shown?.getAttribute("sizes")]).toEqual([pictures[0]?.srcset, pictures[0]?.sizes]);

    act(() => { pictures[0]?.onload?.(); });
    await waitFor(() => { expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(0.5)); });
    expect(startHallSurveyFiles).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(usePlannerArrivalStore.getState().photographsHere).toBe(true); });
  });

  it("are not asked for when it is in another room", async () => {
    configApi.getPublicConfig.mockResolvedValue(draft("saved", reception));
    renderPlanner("/plan/saved");
    await waitFor(() => { expect(useEditorStore.getState().space?.id).toBe(reception.id); });
    await act(async () => { await Promise.resolve(); });
    expect(pictures).toHaveLength(0);
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
  });

  it.each([
    ["has left the planner", () => { fireEvent.click(screen.getByRole("button", { name: "Leave planner" })); }],
    ["has turned to another room", () => { act(() => { useEditorStore.setState({ space: reception }); }); }],
  ] as const)("are not asked for once somebody %s, while the picture was still coming", async (_case, goOn) => {
    spacesApi.getSpace.mockResolvedValue(recordedHall);
    configApi.getPublicConfig.mockResolvedValue(draft("saved", recordedHall));
    renderPlanner("/plan/saved");
    await waitFor(() => { expect(pictures).toHaveLength(1); });
    goOn();
    pictures[0]?.onload?.();
    await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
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
    answerDraftRequests(created.promise);
    renderPlanner();
    await waitFor(() => { expect(configApi.createPublicConfig).toHaveBeenCalledWith(reception.id); });
    expect(spacesApi.getSpace).toHaveBeenCalledWith(venue.id, reception.id);
    expect(spacesApi.getVenue).toHaveBeenCalledWith(venue.id);

    await act(async () => { created.resolve(draft("created", reception, { revision: 1, objects: [] })); await created.promise; });
    await waitFor(() => { expect(useEditorStore.getState().space?.id).toBe(reception.id); });
    expect(location()).toBe("/plan/created");
    expect(spacesApi.getSpace).toHaveBeenCalledTimes(1);
  });

  // T-685: the route started both lists as it matched; the bootstrap joins them.
  it("reads the venue and room lists through the planner's shared lists", async () => {
    configApi.createPublicConfig.mockResolvedValue(draft("created", reception, { revision: 1, objects: [] }));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(spacesApi.listVenues).toHaveBeenCalledWith({ shared: true });
    expect(spacesApi.listSpaces).toHaveBeenCalledWith(venue.id, { shared: true });
  });
});

// Release audit, batch C: a signed-in person's new plan was created ownerless,
// so a client's saves were refused and a member of staff's plan stayed out of
// their lists and open to the preview sweep. It is claimed as it is created.
describe("a signed-in person's new plan", () => {
  const client = { id: "client-1", email: "client@example.test", name: "Client", role: "client", platformRole: "none" as const, venueId: null };

  it("is claimed as soon as it is created, so it saves to their account", async () => {
    useAuthStore.getState().setUser(client);
    answerDraftRequests({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    configApi.claimConfig.mockResolvedValue(draft("created", reception, { revision: 1, objects: [], isPublicPreview: false, userId: client.id }));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(configApi.claimConfig).toHaveBeenCalledWith("created", secretFor("created"));
    await waitFor(() => { expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: false }); });
  });

  it("leaves a guest's new plan a public draft", async () => {
    answerDraftRequests({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    expect(configApi.claimConfig).not.toHaveBeenCalled();
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: true });
  });

  it("still opens the plan, as a public draft, when the claim is refused", async () => {
    useAuthStore.getState().setUser(client);
    answerDraftRequests({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
    configApi.claimConfig.mockRejectedValue(new ApiError(409, "Configuration is already claimed", "ALREADY_CLAIMED"));
    renderPlanner();
    await waitFor(() => { expect(location()).toBe("/plan/created"); });
    await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledWith("created", secretFor("created")); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: true });
  });

  it("keeps the secret only with this browser's own draft, and spends it on the claim", async () => {
    useAuthStore.getState().setUser(client);
    answerDraftRequests({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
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
    answerDraftRequests({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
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
    answerDraftRequests({ ...draft("created", reception, { revision: 1, objects: [] }), claimSecret: secretFor("created") });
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

  const notFound = (): Promise<Configuration> => Promise.reject(new ApiError(404, "Configuration not found", "NOT_FOUND"));

  /** Plan A, furnished and saved at revision 3: a guest's draft, or the client's own plan. */
  function servePlanA(person: Person | null): void {
    useAuthStore.getState().setUser(person);
    const planA = draft("plan-a", grandHall, person === null ? {} : { isPublicPreview: false, userId: person.id });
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

  /** A new plan as the create route answers it, with the secret that lets this browser claim it. */
  function newPlan(id: string): CreatedPublicConfiguration {
    return { ...draft(id, grandHall, { revision: 1, objects: [] }), claimSecret: secretFor(id) };
  }

  /** The same plan once claimed by the client, as the signed-in read answers it. */
  function claimedPlan(id: string): Configuration {
    return draft(id, grandHall, { revision: 1, objects: [], isPublicPreview: false, userId: owner.id });
  }

  /** Stands in for the planner while the account's access is checked, as the
   *  workspace's access gate does, and lets it back in: the page mounts again
   *  at the same history entry. */
  function AccessCheck({ children }: { readonly children: ReactElement }): ReactElement {
    const [checking, setChecking] = useState(false);
    if (checking) return <button type="button" onClick={() => { setChecking(false); }}>Check my access</button>;
    return <>{children}<button type="button" onClick={() => { setChecking(true); }}>Access check fails</button></>;
  }

  function plannerRouter(entries: readonly string[] = ["/plan/plan-a"]): PlannerRouter {
    return createMemoryRouter([
      // The client's home page and its two ways into the planner (ClientHomePage).
      { path: "/home", element: <nav><Link to="/plan?new=1">Start a new plan</Link> <Link to="/plan">Plan a room</Link></nav> },
      { path: "/plan", element: <AccessCheck><EditorPage /></AccessCheck> },
      { path: "/plan/:code", element: <AccessCheck><EditorPage /></AccessCheck> },
      { path: "/v/:venueSlug/plan", element: <AccessCheck><EditorPage /></AccessCheck> },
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
    answerDraftRequests(newPlan("created"));
    // Nothing a case leaves queued on these reaches the next.
    configApi.getPublicConfig.mockReset().mockImplementation(notFound);
    configApi.getConfig.mockReset().mockImplementation(notFound);
    configApi.claimConfig.mockReset().mockResolvedValue(claimedPlan("created"));
    configApi.publicBatchSave.mockReset().mockImplementation(accepted);
    configApi.authBatchSave.mockReset().mockImplementation(accepted);
    // The network is the browser's, and the store keeps it across a reset.
    useEditorStore.setState({ isOnline: true });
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

  it("Start a new plan, after another layout failed to load, opens a new plan instead of the same error", async () => {
    servePlanA(null);
    const router = plannerRouter();
    await openPlanA(router);
    await act(async () => { await router.navigate("/plan/plan-b"); });
    expect(await screen.findByRole("heading", { name: "This plan would not open" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start a new plan" }));
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(screen.queryByRole("heading", { name: "This plan would not open" })).toBeNull();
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

  // The page can be mounted again at the entry where its start-up made a plan,
  // before it has moved to that plan's address. It then opens that plan by its
  // address, as a reused draft opens, instead of asking for another.
  const readsClaimedCreated = (id: string): Promise<Configuration> => (id === "created" ? Promise.resolve(claimedPlan("created")) : notFound());
  /** The page has settled one way or the other: at the plan's address, or asking for one plan too many. */
  const settledAt = (router: PlannerRouter, at: string): boolean => address(router) === at || configApi.createPublicConfig.mock.calls.length > 1;
  /** The router's address changes before the page renders it. A person moves
   *  on inside that gap only if a Back or Forward lands within that one render;
   *  a test does it at will, so it lets the page render first. */
  const pageRendered = async (): Promise<void> => {
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  };

  it("makes one plan, claimed and saving through the account, when the access check stands in for the page while the plan is being claimed", async () => {
    useAuthStore.getState().setUser(owner);
    const claim = deferred<Configuration>();
    configApi.claimConfig.mockReturnValueOnce(claim.promise);
    configApi.getConfig.mockImplementation(readsClaimedCreated);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });

    fireEvent.click(screen.getByRole("button", { name: "Access check fails" }));
    await act(async () => { claim.resolve(claimedPlan("created")); await claim.promise; });
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));

    await waitFor(() => { expect(settledAt(router, "/plan/created")).toBe(true); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(address(router)).toBe("/plan/created");
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: false });
    act(() => { useEditorStore.getState().addObject("round-table-6ft", 1, 0, 2); });
    await act(async () => { await useEditorStore.getState().saveToServer(true); });
    expect(configApi.authBatchSave.mock.calls.map(([id]) => id)).toEqual(["created"]);
    expect(configApi.publicBatchSave).not.toHaveBeenCalled();
  });

  it("makes one plan, claimed, when the person goes Back and then Forward while the plan is being claimed", async () => {
    useAuthStore.getState().setUser(owner);
    const claim = deferred<Configuration>();
    // The first claim is still on its way when the page comes back, and the server refuses a second.
    configApi.claimConfig.mockReturnValueOnce(claim.promise)
      .mockRejectedValueOnce(new ApiError(409, "Configuration is already claimed", "ALREADY_CLAIMED"));
    configApi.getConfig.mockImplementation(readsClaimedCreated);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });

    await act(async () => { await router.navigate(-1); });
    await act(async () => { await router.navigate(1); });
    await waitFor(() => { expect(settledAt(router, "/plan/created")).toBe(true); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: false });

    await act(async () => { claim.resolve(claimedPlan("created")); await claim.promise; });
    expect(address(router)).toBe("/plan/created");
    expect(useEditorStore.getState().isPublicPreview).toBe(false);
  });

  it("makes one plan when Start a new plan is asked twice before the first opens, and Back returns to that plan", async () => {
    configApi.getPublicConfig.mockImplementation((id) => (id === "created" ? Promise.resolve(newPlan("created")) : notFound()));
    const venues = deferred<Venue[]>();
    spacesApi.listVenues.mockReturnValue(venues.promise);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    await act(async () => { await router.navigate("/plan?new=1"); });
    await act(async () => { await router.navigate("/plan?new=1"); });
    await act(async () => { venues.resolve([venue]); await venues.promise; });
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await pageRendered();

    // Back to the first of the two requests, which the plan was made for.
    await act(async () => { await router.navigate(-1); });
    await waitFor(() => { expect(settledAt(router, "/plan/created")).toBe(true); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
  });

  it("shows that the planner could not open, rather than ask for a third plan, when the account changes twice while plans are being made", async () => {
    answerDraftRequests(deferred<CreatedPublicConfiguration>().promise, deferred<CreatedPublicConfiguration>().promise, newPlan("third"));
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1); });
    act(() => { useAuthStore.getState().setUser(owner); });
    await waitFor(() => { expect(configApi.createPublicConfig).toHaveBeenCalledTimes(2); });
    act(() => { useAuthStore.getState().setUser(null); });

    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Couldn’t open the planner" }) !== null
        || configApi.createPublicConfig.mock.calls.length > 2).toBe(true);
    });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("leaves the plan its start-up made once the page has been at that plan's address, when the same page is asked for the planner again", async () => {
    configApi.getPublicConfig.mockImplementation((id) => (id === "created" ? Promise.resolve(newPlan("created")) : notFound()));
    const router = plannerRouter(["/plan"]);
    render(<RouterProvider router={router} />);
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    await pageRendered();

    await act(async () => { await router.navigate("/plan"); });
    // Left, then opened again as /plan opens this browser's own draft for the room.
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
  });

  it("opens the room the slate switches to while a signed-in client's new plan is still being claimed", async () => {
    useAuthStore.getState().setUser(owner);
    answerDraftRequests(newPlan("created-1"), newPlan("created-2"));
    configApi.claimConfig.mockReturnValueOnce(deferred<Configuration>().promise);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created-1"); });

    await act(async () => { await router.navigate("/plan?space=reception-room", { state: roomSwitchState("created-1") }); });
    await waitFor(() => { expect(useEditorStore.getState().configId).not.toBe("created-1"); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created-2?space=reception-room"); });
    expect(configApi.createPublicConfig).toHaveBeenLastCalledWith(reception.id);
  });

  it("gives unsaved work its chance to save when a room switch's approval names another layout", async () => {
    servePlanA(null);
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });

    await act(async () => { await router.navigate("/plan?space=reception-room", { state: roomSwitchState("another-layout") }); });
    await waitFor(() => { expect(savesTo("plan-a")).toHaveLength(1); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created?space=reception-room"); });
  });

  it("leaves, rather than keeps, a layout another read opens in the page just before the start-up asks for its plan", async () => {
    useAuthStore.getState().setUser(null);
    const read = deferred<Configuration>();
    configApi.getPublicConfig.mockImplementation((id) => (id === "plan-a" ? read.promise : notFound()));
    const router = plannerRouter();
    render(<RouterProvider router={router} />);
    await screen.findByRole("heading", { name: "Loading the saved layout" });
    const spaces = deferred<Space[]>();
    spacesApi.listSpaces.mockReturnValue(spaces.promise);
    const answer = deferred<CreatedPublicConfiguration>();
    answerDraftRequests(answer.promise);
    await goHomeAndPress(router);
    await waitFor(() => { expect(spacesApi.listSpaces).toHaveBeenCalled(); });

    // Plan A's read lands and opens it, and the room list answers, before the page renders again.
    await act(async () => {
      read.resolve(draft("plan-a", grandHall));
      for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
      spaces.resolve([grandHall, reception]);
      for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
    });
    // The new plan arrives only after the page has rendered plan A.
    await act(async () => { answer.resolve(newPlan("created")); await answer.promise; });
    await waitFor(() => { expect(useEditorStore.getState().configId).not.toBe("plan-a"); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
  });

  it("leaves a plan opened by its own address while the new plan was being asked for, when Back returns to the new plan's address", async () => {
    servePlanA(null);
    const firstAnswer = deferred<CreatedPublicConfiguration>();
    answerDraftRequests(firstAnswer.promise, newPlan("created"));
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1); });

    // Plan A opens by its address while the first request is out; that request's plan never opens.
    await act(async () => { await router.navigate("/plan/plan-a"); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    await act(async () => { firstAnswer.resolve(newPlan("not-opened")); await firstAnswer.promise; });

    await act(async () => { await router.navigate(-1); });
    await waitFor(() => { expect(useEditorStore.getState().configId).not.toBe("plan-a"); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(savesTo("plan-a")).toEqual([]);
  });

  it("shows plan A, not another layout's load error, when its changes can be neither saved nor kept and a new plan is asked for", async () => {
    const person: Person = { ...owner, id: "client-signed-out-in-another-tab" };
    servePlanA(person);
    configApi.authBatchSave.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const router = plannerRouter();
    await openPlanA(router);
    signedOutInAnotherTab(person.id);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    await act(async () => { await router.navigate("/plan/plan-b"); });
    expect(await screen.findByRole("heading", { name: "This plan would not open" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start a new plan" }));
    await waitFor(() => { expect(address(router)).toBe("/plan/plan-a"); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    expect(screen.queryByRole("heading", { name: "This plan would not open" })).toBeNull();
    // The failure on record stays plan B's: it is shown only at plan B's address.
    expect(useEditorStore.getState()).toMatchObject({ configId: "plan-a", isDirty: true, error: null, failedRead: { configId: "plan-b" } });
    // One try to save: the leave meets the same unchanged work and answers as before.
    expect(savesTo("plan-a")).toHaveLength(1);
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
  });

  // A start-up that no longer owns the page notes nothing for its entry.
  it("asks for a new plan, rather than open plan A again, when Back reached plan A while the new plan's request was out and Forward returns to Start a new plan", async () => {
    servePlanA(null);
    const slow = deferred<CreatedPublicConfiguration>();
    answerDraftRequests(slow.promise, newPlan("created-2"));
    const router = plannerRouter();
    await openPlanA(router);
    await goHomeAndPress(router);
    await waitFor(() => { expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1); });

    // Back, Back: plan A opens by its own address while that request is still out.
    await act(async () => { await router.navigate(-1); });
    await act(async () => { await router.navigate(-1); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    // Forward, Forward: Start a new plan again.
    await act(async () => { await router.navigate(1); });
    await act(async () => { await router.navigate(1); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created-2"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(2);
  });

  it("asks for a new plan, rather than open another room's plan, when Back returns to a start-up that room's start-up took over", async () => {
    const slow = deferred<CreatedPublicConfiguration>();
    answerDraftRequests(slow.promise, newPlan("created-2"), newPlan("created-3"));
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1); });

    // Another room is asked for in the same page while that request is still out.
    await act(async () => { await router.navigate("/plan?space=reception-room"); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created-2?space=reception-room"); });
    await pageRendered();
    await act(async () => { await router.navigate(-1); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created-3"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(3);
  });

  // The staff timeline rewrites the planner's query in place, which gives the
  // history entry a new key.
  const timelineQuery = "?timelineScope=day&timelineDate=2026-12-09";
  const rewrittenInPlace = async (router: PlannerRouter): Promise<void> => {
    await act(async () => { await router.navigate(`/plan?new=1&${timelineQuery.slice(1)}`, { replace: true }); });
  };

  it("makes one plan, claimed, at its own address, when the address is rewritten in place while the plan is being claimed and the access check then stands in", async () => {
    useAuthStore.getState().setUser(owner);
    const claim = deferred<Configuration>();
    configApi.claimConfig.mockReturnValueOnce(claim.promise);
    configApi.getConfig.mockImplementation(readsClaimedCreated);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });

    await rewrittenInPlace(router);
    fireEvent.click(screen.getByRole("button", { name: "Access check fails" }));
    await act(async () => { claim.resolve(claimedPlan("created")); await claim.promise; });
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));

    await waitFor(() => { expect(settledAt(router, `/plan/created${timelineQuery}`)).toBe(true); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: false });
  });

  it("makes one plan, claimed, at its own address, when the address is rewritten in place before the plan's claim answers and the person comes back to the planner", async () => {
    useAuthStore.getState().setUser(owner);
    const claim = deferred<Configuration>();
    configApi.claimConfig.mockReturnValueOnce(claim.promise);
    configApi.getConfig.mockImplementation(readsClaimedCreated);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });

    await rewrittenInPlace(router);
    await act(async () => { claim.resolve(claimedPlan("created")); await claim.promise; });
    // The start-up gave the page up when its address changed: the plan stays on screen there.
    expect(address(router)).toBe(`/plan?new=1&${timelineQuery.slice(1)}`);
    expect(shownLayout()).toBe("created");

    // Home, then Back to the planner.
    await act(async () => { await router.navigate("/home"); });
    await act(async () => { await router.navigate(-1); });
    await waitFor(() => { expect(settledAt(router, `/plan/created${timelineQuery}`)).toBe(true); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", isPublicPreview: false });
  });

  it("opens each new plan when one page is asked for a new plan three times in turn", async () => {
    answerDraftRequests(newPlan("created-1"), newPlan("created-2"), newPlan("created-3"));
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(address(router)).toBe("/plan/created-1"); });
    await pageRendered();

    await act(async () => { await router.navigate("/plan?new=1"); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created-2"); });
    await pageRendered();
    await act(async () => { await router.navigate("/plan?new=1"); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created-3"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(3);
  });

  it("leaves the person at home when a plan's reopening was still being claimed as they went there", async () => {
    useAuthStore.getState().setUser(owner);
    const firstClaim = deferred<Configuration>();
    const reopenClaim = deferred<Configuration>();
    configApi.claimConfig.mockReturnValueOnce(firstClaim.promise).mockReturnValueOnce(reopenClaim.promise);
    configApi.getConfig.mockImplementation(readsClaimedCreated);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    fireEvent.click(screen.getByRole("button", { name: "Access check fails" }));
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    // The page mounted again leaves the plan and claims it to open it again.
    await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledTimes(2); });

    await act(async () => { await router.navigate("/home"); });
    await act(async () => { reopenClaim.resolve(claimedPlan("created")); await reopenClaim.promise; });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(address(router)).toBe("/home");
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
  });

  /** The signed-in reads: plan A, the client's own, and the new plan once claimed. */
  const readsOwnPlanAndCreated = (id: string): Promise<Configuration> => (id === "plan-a"
    ? Promise.resolve(draft("plan-a", grandHall, { isPublicPreview: false, userId: owner.id }))
    : readsClaimedCreated(id));

  it("opens the room's own new plan again, never the layout just left, when Forward returns to the room the slate switched to", async () => {
    servePlanA(owner);
    configApi.getConfig.mockImplementation(readsOwnPlanAndCreated);
    // The room's new plan is still being claimed when the person goes Back.
    configApi.claimConfig.mockReturnValueOnce(deferred<Configuration>().promise);
    const router = plannerRouter();
    await openPlanA(router);

    await act(async () => { await router.navigate("/plan?space=reception-room", { state: roomSwitchState("plan-a") }); });
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    await act(async () => { await router.navigate(-1); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    await act(async () => { await router.navigate(1); });

    await waitFor(() => { expect(address(router)).not.toBe("/plan?space=reception-room"); });
    expect(address(router)).toBe("/plan/created?space=reception-room");
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
  });

  it("opens the entry's own new plan again, asking for no other, when Back returns past a layout opened by its address after the address was rewritten in place", async () => {
    servePlanA(owner);
    configApi.getConfig.mockImplementation(readsOwnPlanAndCreated);
    configApi.claimConfig.mockReturnValueOnce(deferred<Configuration>().promise);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    await rewrittenInPlace(router);
    await pageRendered();

    // Plan A opened by its own address, then Back.
    await act(async () => { await router.navigate("/plan/plan-a"); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    await act(async () => { await router.navigate(-1); });

    await waitFor(() => { expect(settledAt(router, `/plan/created${timelineQuery}`)).toBe(true); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
  });

  it("makes one plan when the access check stands in twice at Start a new plan while the plan is still being claimed", async () => {
    useAuthStore.getState().setUser(owner);
    configApi.claimConfig.mockReturnValueOnce(deferred<Configuration>().promise).mockReturnValueOnce(deferred<Configuration>().promise);
    configApi.getConfig.mockImplementation(readsClaimedCreated);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });

    fireEvent.click(screen.getByRole("button", { name: "Access check fails" }));
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));
    // The page mounted again leaves the plan and claims it to open it again; it is stood in for again meanwhile.
    await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledTimes(2); });
    fireEvent.click(screen.getByRole("button", { name: "Access check fails" }));
    fireEvent.click(screen.getByRole("button", { name: "Check my access" }));

    await waitFor(() => { expect(settledAt(router, "/plan/created")).toBe(true); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
  });

  it("does not leave plan A a note about itself when Back cuts its leaving short while its save is slow", async () => {
    servePlanA(null);
    configApi.publicBatchSave.mockImplementation(() => new Promise<BatchSaveResponse>(() => undefined));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });

    await goHomeAndPress(router);
    await waitFor(() => { expect(savesTo("plan-a")).toHaveLength(1); });
    // Back to the home page within the 2 s the leaving waits; the save stays slow past them.
    await act(async () => { await router.navigate(-1); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 2300); }); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "plan-a", isDirty: true });
    expect(useEditorStore.getState().leftBehind).toBeNull();

    // Plan A, opened again by its address, says nothing about itself being left.
    await act(async () => { await router.navigate(-1); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    expect(screen.queryByTestId("planner-leaving-notes")).toBeNull();
  });

  it("keeps the note that plan A's changes are on the device when Start a new plan is pressed again while A's slow leaving still waits", async () => {
    servePlanA(null);
    configApi.publicBatchSave.mockImplementation(() => new Promise<BatchSaveResponse>(() => undefined));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });

    await goHomeAndPress(router);
    await waitFor(() => { expect(savesTo("plan-a")).toHaveLength(1); });
    // Back to the home page within the 2 s, and the same link again: the second leaving waits on the same answer.
    await act(async () => { await router.navigate(-1); });
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); }, { timeout: 5000 });
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });
    expect(savesTo("plan-a")).toHaveLength(1);
  });

  it("says on the next plan that plan A's changes are kept on this device when another plan is opened by its address while A's cut-short leaving still waits", async () => {
    servePlanA(null);
    configApi.getPublicConfig.mockImplementation((id) => (id === "plan-a" || id === "plan-b" ? Promise.resolve(draft(id, grandHall)) : notFound()));
    configApi.publicBatchSave.mockImplementation(() => new Promise<BatchSaveResponse>(() => undefined));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });

    await goHomeAndPress(router);
    await waitFor(() => { expect(savesTo("plan-a")).toHaveLength(1); });
    // Back to the home page within the 2 s the leaving waits, then another plan by its address, still within them.
    await act(async () => { await router.navigate(-1); });
    await act(async () => { await router.navigate("/plan/plan-b"); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-b"); }, { timeout: 5000 });
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });
    expect(screen.getByTestId("planner-leaving-notes").textContent).toContain("kept on this device");
  });

  it("says on the next plan that plan A's changes are kept on this device when another plan is opened by its address after A's cut-short leaving has had its answer", async () => {
    servePlanA(null);
    configApi.getPublicConfig.mockImplementation((id) => (id === "plan-a" || id === "plan-b" ? Promise.resolve(draft(id, grandHall)) : notFound()));
    configApi.publicBatchSave.mockImplementation(() => new Promise<BatchSaveResponse>(() => undefined));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });

    await goHomeAndPress(router);
    await waitFor(() => { expect(savesTo("plan-a")).toHaveLength(1); });
    // Back to the home page within the 2 s the leaving waits; its answer comes and takes its note back, plan A still open.
    await act(async () => { await router.navigate(-1); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 2300); }); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "plan-a", isDirty: true, leftBehind: null });

    // Another plan by its address, after that answer: this leaving tries the save again and notes afresh.
    await act(async () => { await router.navigate("/plan/plan-b"); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-b"); }, { timeout: 5000 });
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });
    expect(screen.getByTestId("planner-leaving-notes").textContent).toContain("kept on this device");
  });

  it("keeps the note that plan A's changes are on the device when Start a new plan is pressed again after A's cut-short leaving has had its answer", async () => {
    servePlanA(null);
    configApi.publicBatchSave.mockImplementation(() => new Promise<BatchSaveResponse>(() => undefined));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });

    await goHomeAndPress(router);
    await waitFor(() => { expect(savesTo("plan-a")).toHaveLength(1); });
    // Back to the home page within the 2 s the leaving waits; its answer comes and takes its note back, plan A still open.
    await act(async () => { await router.navigate(-1); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 2300); }); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "plan-a", isDirty: true, leftBehind: null });

    // The same link again, after that answer: this leaving tries the save again and notes afresh.
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); }, { timeout: 5000 });
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });
    await waitFor(() => { expect(screen.getByTestId("planner-leaving-notes").textContent).toContain("kept on this device"); });
    expect(savesTo("plan-a")).toHaveLength(1);
  });

  it("keeps a refused clear's sentence, and takes back only the word that plan A's changes are kept, when Back cuts A's leaving short while its save is slow", async () => {
    servePlanA(null);
    configApi.publicBatchSave.mockImplementation(() => new Promise<BatchSaveResponse>(() => undefined));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    // The API refused to clear the table's note, and that notice still stands.
    act(() => { useEditorStore.setState({ noteClearsRefused: ["plan-a-table"] }); });

    await goHomeAndPress(router);
    await waitFor(() => { expect(savesTo("plan-a")).toHaveLength(1); });
    // Back to the home page within the 2 s the leaving waits; the save stays slow past them.
    await act(async () => { await router.navigate(-1); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 2300); }); });
    expect(useEditorStore.getState()).toMatchObject({ configId: "plan-a", isDirty: true });
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: null });
    expect(useEditorStore.getState().leftBehind?.notRemoved).toContain("note was not removed");
  });

  it("asks for a new plan at an entry the router did not write, rather than open a plan noted under that recurring key for another entry", async () => {
    answerDraftRequests(newPlan("created"), newPlan("created-2"));
    // The document's first entry, which the router did not write, asks for a new plan.
    const first = plannerRouter(["/plan?new=1"]);
    render(<RouterProvider router={first} />);
    await waitFor(() => { expect(address(first)).toBe("/plan/created"); });
    cleanup();
    useEditorStore.getState().reset();

    // Another entry the router did not write, here another router's first, asks for a new plan too.
    const second = plannerRouter(["/plan?new=1"]);
    render(<RouterProvider router={second} />);
    // Settled either way: a new plan of its own, or the plan noted under that key.
    await waitFor(() => { expect(address(second).startsWith("/plan/created")).toBe(true); });
    expect(address(second)).toBe("/plan/created-2");
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(2);
  });

  it("asks for a new plan at an entry the router did not write after leaving plan A there, rather than open a plan noted under that recurring key for another entry", async () => {
    servePlanA(null);
    answerDraftRequests(newPlan("created"), newPlan("created-2"));
    // The document's first entry, which the router did not write, asks for a new plan; plan A is then opened by its address.
    const first = plannerRouter(["/plan?new=1"]);
    render(<RouterProvider router={first} />);
    await waitFor(() => { expect(address(first)).toBe("/plan/created"); });
    await pageRendered();
    await act(async () => { await first.navigate("/plan/plan-a"); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    cleanup();

    // Another entry the router did not write, here another router's first, asks for a new plan while plan A is still open in the page.
    const second = plannerRouter(["/plan?new=1"]);
    render(<RouterProvider router={second} />);
    // Settled either way: a new plan of its own, or the plan noted under that key.
    await waitFor(() => { expect(address(second).startsWith("/plan/created")).toBe(true); });
    expect(address(second)).toBe("/plan/created-2");
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(2);
  });

  it("asks for a new plan, rather than open the account's plan, when the person comes back to its entry signed out", async () => {
    useAuthStore.getState().setUser(owner);
    configApi.claimConfig.mockReturnValueOnce(deferred<Configuration>().promise);
    answerDraftRequests(newPlan("created"), newPlan("created-2"));
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    await pageRendered();

    // Home while the plan is still being claimed; another tab signs the person out; Forward.
    await act(async () => { await router.navigate(-1); });
    act(() => { useAuthStore.getState().setUser(null); });
    await act(async () => { await router.navigate(1); });

    await waitFor(() => { expect(address(router).startsWith("/plan/created")).toBe(true); });
    expect(address(router)).toBe("/plan/created-2");
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(2);
  });

  it("asks for a new plan, rather than open the account's plan, when the person is signed out while that plan is on screen at its entry and then comes back to it", async () => {
    useAuthStore.getState().setUser(owner);
    configApi.claimConfig.mockReturnValueOnce(deferred<Configuration>().promise);
    answerDraftRequests(newPlan("created"), newPlan("created-2"));
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
    await pageRendered();

    // Another tab signs the person out while the plan, still being claimed, is on screen at its entry; then home, and Forward.
    act(() => { useAuthStore.getState().setUser(null); });
    await act(async () => { await router.navigate(-1); });
    await act(async () => { await router.navigate(1); });

    await waitFor(() => { expect(address(router).startsWith("/plan/created")).toBe(true); });
    expect(address(router)).toBe("/plan/created-2");
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(2);
  });

  it("opens a guest's new plan again, claimed first, for the person who has signed in since, when they come back to the entry it was made for", async () => {
    configApi.getConfig.mockImplementation(readsClaimedCreated);
    const venues = deferred<Venue[]>();
    spacesApi.listVenues.mockReturnValue(venues.promise);
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    // Asked for twice before the first opens, so the entry the plan was made for stays in the tab's history.
    await act(async () => { await router.navigate("/plan?new=1"); });
    await act(async () => { await router.navigate("/plan?new=1"); });
    await act(async () => { venues.resolve([venue]); await venues.promise; });
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    await pageRendered();

    // Home, a sign-in there, then Forward to the entry the guest's plan was made for.
    await act(async () => { await router.navigate(-2); });
    act(() => { useAuthStore.getState().setUser(owner); });
    await act(async () => { await router.navigate(1); });

    // Settled either way: the guest's plan at its own address, or a second plan asked for.
    await waitFor(() => { expect(settledAt(router, "/plan/created")).toBe(true); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    expect(configApi.claimConfig).toHaveBeenCalledWith("created", secretFor("created"));
    await waitFor(() => { expect(shownLayout()).toBe("created"); });
  });

  it("carries a refused clear's sentence into the new plan's note when Start a new plan is pressed", async () => {
    servePlanA(null);
    const router = plannerRouter();
    await openPlanA(router);
    // The API refused to clear the table's note, and that notice still stands.
    act(() => { useEditorStore.setState({ noteClearsRefused: ["plan-a-table"] }); });

    await goHomeAndPress(router);
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: null });
    expect(useEditorStore.getState().leftBehind?.notRemoved).toContain("note was not removed");
    await waitFor(() => { expect(screen.getByTestId("planner-leaving-notes").textContent).toContain("note was not removed"); });
    expect(savesTo("plan-a")).toEqual([]);
  });

  it("opens the new plan once 2 s have passed when plan A's save is slow, keeps A's changes on the device, and ignores the late answer", async () => {
    servePlanA(null);
    const late = deferred<BatchSaveResponse>();
    configApi.publicBatchSave.mockReturnValue(late.promise);
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    const edited = useEditorStore.getState().objects.map(editorToBatch);

    await goHomeAndPress(router);
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); }, { timeout: 5000 });
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });

    // The save lands now: the new plan is not touched by it.
    const answer = await accepted("plan-a", edited, 3);
    await act(async () => { late.resolve(answer); await late.promise; });
    expect(useEditorStore.getState()).toMatchObject({ configId: "created", objects: [], isDirty: false });
    expect(savesTo("plan-a")).toHaveLength(1);
  });

  it("keeps plan A's changes on the device when offline, and the screen saying the planner could not open carries that note", async () => {
    servePlanA(null);
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    act(() => { useEditorStore.setState({ isOnline: false }); });
    spacesApi.listVenues.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));

    await goHomeAndPress(router);
    expect(await screen.findByRole("heading", { name: "Couldn’t open the planner" })).toBeTruthy();
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });
    expect(screen.getByTestId("planner-leaving-notes").textContent).toContain("kept on this device");
    expect(savesTo("plan-a")).toEqual([]);
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
  });

  it("leaves today's note off the screen saying the planner could not open when the device asks for another chrome, which says it on its slate", async () => {
    servePlanA(null);
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    act(() => { useEditorStore.setState({ isOnline: false }); });
    spacesApi.listVenues.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));

    await act(async () => { await router.navigate("/plan?new=1&chrome=v2"); });
    expect(await screen.findByRole("heading", { name: "Couldn’t open the planner" })).toBeTruthy();
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });
    expect(screen.queryByTestId("planner-leaving-notes")).toBeNull();
  });

  it("leaves plan A, and opens a plan of the venue's, at the venue's planner address", async () => {
    servePlanA(null);
    const router = plannerRouter();
    await openPlanA(router);

    await act(async () => { await router.navigate("/v/trades-hall/plan"); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().configId).toBe("created");
    expect(savesTo("plan-a")).toEqual([]);
  });

  it("keeps a signed-in client's unsaved changes to plan A on the device, says so on the new plan, and restores them when Back opens A", async () => {
    servePlanA(owner);
    configApi.authBatchSave.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    const router = plannerRouter();
    await openPlanA(router);
    act(() => { useEditorStore.getState().updateObject("plan-a-table", { positionX: 4 }); });
    expect(useEditorStore.getState().keptOnDevice).toBe(true);
    const edited = useEditorStore.getState().objects.map((piece) => [piece.id, piece.positionX]);

    await goHomeAndPress(router);
    await waitFor(() => { expect(address(router)).toBe("/plan/created"); });
    expect(useEditorStore.getState().leftBehind).toMatchObject({ configId: "plan-a", kept: true });
    await waitFor(() => { expect(screen.getByTestId("planner-leaving-notes").textContent).toContain("kept on this device"); });

    configApi.authBatchSave.mockImplementation(accepted);
    await act(async () => { await router.navigate(-2); });
    await waitFor(() => { expect(shownLayout()).toBe("plan-a"); });
    expect(useEditorStore.getState().objects.map((piece) => [piece.id, piece.positionX])).toEqual(edited);
    expect(useEditorStore.getState().isDirty).toBe(true);
  });

  it("says Opening the planner, not the room it opened before, while the same page leaves the plan it opened there", async () => {
    useAuthStore.getState().setUser(owner);
    answerDraftRequests(newPlan("created-1"), newPlan("created-2"));
    // The plan is still being claimed, so the page stays at the address that names no layout.
    configApi.claimConfig.mockReturnValueOnce(deferred<Configuration>().promise);
    let land: () => void = () => undefined;
    configApi.publicBatchSave.mockImplementation((configId, pieces, revision) => new Promise<BatchSaveResponse>((resolve) => {
      land = () => { resolve(accepted(configId, pieces, revision)); };
    }));
    configApi.authBatchSave.mockImplementation((configId, pieces, revision) => new Promise<BatchSaveResponse>((resolve) => {
      land = () => { resolve(accepted(configId, pieces, revision)); };
    }));
    const router = plannerRouter(["/home"]);
    render(<RouterProvider router={router} />);
    fireEvent.click(await screen.findByRole("link", { name: "Start a new plan" }));
    await waitFor(() => { expect(shownLayout()).toBe("created-1"); });
    act(() => { useEditorStore.getState().addObject("round-table-6ft", 1, 0, 2); });

    // The slate's switch to another room, its approval already spent (as on Forward): the plan's work gets its wait.
    await act(async () => { await router.navigate("/plan?space=reception-room", { state: { leavingLayout: "created-1", approval: "" } }); });
    await waitFor(() => { expect(shownLayout()).toBeNull(); });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Opening the planner");
    await act(async () => { land(); await Promise.resolve(); });
    await waitFor(() => { expect(address(router)).toBe("/plan/created-2?space=reception-room"); });
  });
});
