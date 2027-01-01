import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Configuration } from "../api/configurations.js";
import type { Space, Venue } from "../api/spaces.js";
import type { NewPlanRoom, WhereItOpens } from "../lib/studio-start.js";

// Where the planner's own address begins a new plan: in Trades Hall Studio, where lib/studio-start.ts says so, and here for
// work that was begun here and wherever Studio is not to be had.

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

vi.mock("../lib/studio-start.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/studio-start.js")>()),
  studioStart: vi.fn(),
}));

const configApi = vi.mocked(await import("../api/configurations.js"));
const spacesApi = vi.mocked(await import("../api/spaces.js"));
const { studioStart } = vi.mocked(await import("../lib/studio-start.js"));
const { EditorPage } = await import("../pages/EditorPage.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { STILL_HERE_MS, useEditorStore } = await import("../stores/editor-store.js");
const { anonymousPlannerDraftKey, signedInPlannerDraftKey } = await import("../lib/planner-draft-storage.js");
const { serializePlannerMarkup } = await import("../stores/markup-store.js");

const venue: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const room = (id: string, slug: string, name: string): Space =>
  ({ id, venueId: venue.id, name, slug, widthM: "12", lengthM: "10", heightM: "4", floorPlanOutline: [] });
const grandHall = room("space-grand", "grand-hall", "Grand Hall");
const saloon = room("space-saloon", "saloon", "Saloon");
const TABLE = { id: "table", configurationId: "begun-here", assetDefinitionId: "round-table-6ft", positionX: "1", positionY: "0", positionZ: "2",
  rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };
const begun = (extra: Partial<Configuration> = {}): Configuration => ({
  id: "begun-here", spaceId: grandHall.id, venueId: venue.id, userId: null, name: "Untitled Layout", isPublicPreview: true, revision: 3,
  updatedAt: "2026-12-30T10:00:00.000Z", objects: [], ...extra,
});
/** The plans that this browser has begun here, the newest last. */
const track = (...ids: readonly string[]): void => {
  localStorage.setItem("omnitwin_my_configs", JSON.stringify((ids.length === 0 ? ["begun-here"] : ids)
    .map((configId) => ({ configId, createdAt: "2026-12-30T10:00:00.000Z", claimSecret: `secret-for-${configId}-0123456789` }))));
};
const STROKE = { id: "stroke-1", color: "gold" as const, width: 0.034, points: [{ x: 0, z: 0 }, { x: 1, z: 1 }], createdAtMs: 0 };
const draws = (strokes: Parameters<typeof serializePlannerMarkup>[0]): void => {
  localStorage.setItem("venviewer:planner-markup:v1:begun-here", serializePlannerMarkup(strokes));
};
/** What Studio's start says for a room that it furnishes, and when they last worked on a plan there. */
const studioIs = (state: "open" | Exclude<WhereItOpens, object>, workedAt: number | null = null): void => {
  studioStart.mockImplementation(({ spaceSlug, another }: NewPlanRoom) => spaceSlug !== "grand-hall" ? null : {
    workedAt: another ? null : workedAt,
    ask: () => Promise.resolve(state === "open" ? { there: `/studio/index.html?plan=${another ? "new" : "last"}` } : state),
  });
};

const leaves = vi.fn();
const Address = (): ReactElement => {
  const at = useLocation(), navigate = useNavigate();
  return <><output data-testid="address">{at.pathname}</output><button type="button" onClick={() => { void navigate("/elsewhere"); }}>Leave</button></>;
};
const address = (): string | null => screen.getByTestId("address").textContent;
/** Each opening is a stay of its own. "Plan here" holds for one stay, and would otherwise hold for every case after it. */
let stays = 0;
const opens = (entry: string): void => {
  const { pathname, search } = new URL(entry, "http://planner.test");
  stays += 1;
  render(
    <MemoryRouter initialEntries={[{ pathname, search, key: `stay-${String(stays)}` }]}>
      <Address />
      <Routes>
        <Route path="/plan" element={<EditorPage />} />
        <Route path="/plan/:code" element={<EditorPage />} />
        <Route path="/elsewhere" element={<p>Elsewhere</p>} />
      </Routes>
    </MemoryRouter>,
  );
};

const here = window.location;
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useEditorStore.getState().reset();
  useEditorStore.setState({ leftBehind: null });
  useAuthStore.getState().setUser(null);
  Object.defineProperty(window, "location", { configurable: true, value: { protocol: here.protocol, host: here.host, hostname: here.hostname, assign: vi.fn(), href: here.href, origin: here.origin, pathname: "/plan", search: "", hash: "", replace: leaves, reload: vi.fn() } });
  studioIs("open");
  spacesApi.listVenues.mockResolvedValue([venue]);
  spacesApi.listSpaces.mockResolvedValue([grandHall, saloon]);
  spacesApi.getVenue.mockResolvedValue({ ...venue, spaces: [grandHall, saloon] });
  spacesApi.getSpace.mockResolvedValue(grandHall);
  configApi.createPublicConfig.mockResolvedValue({ ...begun({ id: "made-here" }), claimSecret: "secret-for-made-here-01234567890" });
  configApi.getPublicConfig.mockResolvedValue(begun());
  configApi.getConfig.mockResolvedValue(begun());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Object.defineProperty(window, "location", { configurable: true, value: here });
});

describe("the planner's own address, where Studio is open", () => {
  it.each([
    ["with no room named", "/plan", "/studio/index.html?plan=last"],
    ["from a room's page", "/plan?space=grand-hall", "/studio/index.html?plan=last"],
    ["when another plan is asked for", "/plan?new=1", "/studio/index.html?plan=new"],
  ])("begins a plan there %s, and makes none here", async (_what, entry, there) => {
    opens(entry);
    await waitFor(() => { expect(leaves).toHaveBeenCalledTimes(1); });
    expect(leaves).toHaveBeenCalledWith(there);
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    expect(address()).toBe("/plan");
  });

  it("goes on here with a room that Studio does not furnish", async () => {
    opens("/plan?space=saloon");
    await waitFor(() => { expect(address()).toBe("/plan/made-here"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledWith(saloon.id);
    expect(leaves).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Configuration>, () => void]>([
    ["furniture", { objects: [TABLE] }, () => undefined],
    ["event details", { metadata: { instructions: { dayOfContactName: "Isla Munro" } } }, () => undefined],
    ["changes that only this device holds", {}, () => { localStorage.setItem(anonymousPlannerDraftKey("begun-here"), "{}"); }],
    ["a drawing on its floor", {}, () => { draws([STROKE]); }],
  ])("opens a plan that was begun here and has %s, here", async (_what, extra, keeps) => {
    track(); keeps();
    configApi.getPublicConfig.mockResolvedValue(begun(extra));
    opens("/plan");
    await waitFor(() => { expect(address()).toBe("/plan/begun-here"); });
    expect(leaves).not.toHaveBeenCalled();
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
  });

  it("does not hold somebody back for a plan begun here that has nothing in it", async () => {
    track(); draws([]);
    configApi.getPublicConfig.mockResolvedValue(begun({ metadata: { eventKind: null } }));
    opens("/plan");
    await waitFor(() => { expect(leaves).toHaveBeenCalledWith("/studio/index.html?plan=last"); });
    expect(address()).toBe("/plan");
  });

  it("finds the plan with furniture behind an empty one that was begun later", async () => {
    track("begun-here", "begun-later");
    configApi.getPublicConfig.mockImplementation((id) => Promise.resolve(id === "begun-here" ? begun({ objects: [TABLE] }) : begun({ id })));
    opens("/plan");
    await waitFor(() => { expect(address()).toBe("/plan/begun-here"); });
    expect(leaves).not.toHaveBeenCalled();
  });

  it.each([
    ["there, where that was a plan in Studio", "2026-12-30T10:00:01.000Z", false],
    ["here, where that was the plan with furniture that was begun here", "2026-12-30T09:59:59.000Z", true],
  ])("goes on with what they worked on last: %s", async (_what, there, isHere) => {
    track();
    configApi.getPublicConfig.mockResolvedValue(begun({ objects: [TABLE] }));
    studioIs("open", Date.parse(there));
    opens("/plan");
    await waitFor(() => { expect([address(), leaves.mock.calls]).toEqual(isHere ? ["/plan/begun-here", []] : ["/plan", [["/studio/index.html?plan=last"]]]); });
  });

  it("goes on here with changes that were not sent, however long ago, because nothing else leads back to them", async () => {
    track();
    localStorage.setItem(anonymousPlannerDraftKey("begun-here"), "{}");
    studioIs("open", Date.parse("2026-12-31T10:00:00.000Z"));
    opens("/plan");
    await waitFor(() => { expect(address()).toBe("/plan/begun-here"); });
    expect(leaves).not.toHaveBeenCalled();
  });

  it("stays here to say what became of the changes in the layout that somebody has just left", async () => {
    const left = { configId: "in-the-saloon", roomName: saloon.name, kept: false, savesOnReturn: false };
    useEditorStore.setState({ leftBehind: left });
    opens("/plan?space=grand-hall");
    await waitFor(() => { expect(address()).toBe("/plan/made-here"); });
    expect(leaves).not.toHaveBeenCalled();
    expect(useEditorStore.getState().leftBehind).toEqual(left);
  });

  it("begins another there although one with work in it was begun here, when another is asked for", async () => {
    track();
    configApi.getPublicConfig.mockResolvedValue(begun({ objects: [TABLE] }));
    opens("/plan?new=1");
    await waitFor(() => { expect(leaves).toHaveBeenCalledWith("/studio/index.html?plan=new"); });
  });

  it("leads somebody signed in there too, but for their own changes that this device holds", async () => {
    const owner = { id: "owner", email: "owner@example.com", role: "client", platformRole: "none" as const, venueId: null, name: "Isla Munro" };
    localStorage.setItem("omnitwin_my_configs", JSON.stringify([{ configId: "begun-here", createdAt: "2026-12-30T10:00:00.000Z" }]));
    configApi.getConfig.mockResolvedValue(begun({ userId: owner.id, isPublicPreview: false, updatedAt: new Date().toISOString() }));
    useAuthStore.getState().setUser(owner);
    opens("/plan");
    await waitFor(() => { expect(leaves).toHaveBeenCalledTimes(1); });
    cleanup(); leaves.mockClear(); useEditorStore.getState().reset();
    localStorage.setItem(signedInPlannerDraftKey(owner.id, "begun-here"), "{}");
    opens("/plan");
    await waitFor(() => { expect(address()).toBe("/plan/begun-here"); });
    expect(leaves).not.toHaveBeenCalled();
    // A plan in their account that has furniture stands in their own list, and holds nobody back for that. Changes to it
    // that were not sent do: only this device has them.
    cleanup(); useEditorStore.getState().reset(); useEditorStore.setState({ leftBehind: null });
    configApi.getConfig.mockResolvedValue(begun({ userId: owner.id, isPublicPreview: false, objects: [TABLE], updatedAt: new Date().toISOString() }));
    localStorage.setItem(signedInPlannerDraftKey(owner.id, "begun-here"), "{}");
    opens("/plan");
    await waitFor(() => { expect(address()).toBe("/plan/begun-here"); });
    cleanup(); useEditorStore.getState().reset(); useEditorStore.setState({ leftBehind: null });
    localStorage.removeItem(signedInPlannerDraftKey(owner.id, "begun-here"));
    opens("/plan");
    await waitFor(() => { expect(leaves).toHaveBeenCalledTimes(1); });
  });

  it("says that the planner hasn't opened when Studio's page doesn't come, begins nothing here, and Try again leads there again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    opens("/plan");
    await waitFor(() => { expect(leaves).toHaveBeenCalledTimes(1); });
    await act(async () => { await vi.advanceTimersByTimeAsync(STILL_HERE_MS - 500); });
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(screen.getByRole("alert").textContent).toContain("Couldn’t open the planner");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(leaves).toHaveBeenCalledTimes(2); });
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    expect(address()).toBe("/plan");
  });

  it.each<["unknown" | "closed", string]>([
    ["unknown", "Couldn’t open the planner"],
    ["closed", "Your last plan can’t be opened just now"],
  ])("gives somebody whose plan is in Studio no empty room in its place where the answer is %s", async (answer, says) => {
    studioIs(answer, Date.parse("2026-12-30T10:00:00.000Z"));
    opens("/plan");
    expect((await screen.findByRole("alert")).textContent).toContain(says);
    expect(configApi.createPublicConfig).not.toHaveBeenCalled();
    expect([address(), leaves.mock.calls]).toEqual(["/plan", []]);
  });

  it("begins a plan here for somebody whose plan can't be opened there, once they ask for that, and asks nobody again", async () => {
    studioIs("closed", Date.parse("2026-12-30T10:00:00.000Z"));
    opens("/plan");
    fireEvent.click(await screen.findByRole("button", { name: "Plan here" }));
    await waitFor(() => { expect(address()).toBe("/plan/made-here"); });
    expect(configApi.createPublicConfig).toHaveBeenCalledTimes(1);
    expect(leaves).not.toHaveBeenCalled();
  });

  it("takes nobody along who has gone to another page before the answer", async () => {
    let answer: (where: WhereItOpens) => void = () => undefined;
    studioStart.mockReturnValue({ workedAt: null, ask: () => new Promise((resolve) => { answer = resolve; }) });
    opens("/plan");
    await waitFor(() => { expect(studioStart).toHaveBeenCalled(); });
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await act(async () => { answer({ there: "/studio/index.html?plan=last" }); await Promise.resolve(); });
    expect(screen.getByText("Elsewhere")).toBeTruthy();
    expect(leaves).not.toHaveBeenCalled();
  });

  it("puts nothing into the account of somebody who has gone to another page before the answer", async () => {
    let answer: (where: WhereItOpens) => void = () => undefined;
    studioStart.mockReturnValue({ workedAt: null, ask: () => new Promise((resolve) => { answer = resolve; }) });
    configApi.claimConfig.mockResolvedValue(begun({ userId: "owner", isPublicPreview: false }));
    track();
    useAuthStore.getState().setUser({ id: "owner", email: "owner@example.com", role: "client", platformRole: "none", venueId: null, name: "Isla Munro" });
    opens("/plan");
    await waitFor(() => { expect(configApi.getPublicConfig).toHaveBeenCalled(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await act(async () => { answer("here"); await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(screen.getByText("Elsewhere")).toBeTruthy();
    expect(configApi.claimConfig).not.toHaveBeenCalled();
  });
});

describe("the planner's own address, where Studio is not to be had", () => {
  it("opens what it always did, the newest plan that was begun here, with something in it or not", async () => {
    studioIs("here");
    track("begun-here", "begun-later");
    configApi.getPublicConfig.mockImplementation((id) => Promise.resolve(id === "begun-here" ? begun({ objects: [TABLE] }) : begun({ id })));
    opens("/plan");
    await waitFor(() => { expect(address()).toBe("/plan/begun-later"); });
    expect(studioStart).toHaveBeenCalled();
  });

  it.each(["/plan", "/plan?space=grand-hall", "/plan?new=1"])("begins a plan here at %s, as before", async (entry) => {
    studioIs("here");
    opens(entry);
    await waitFor(() => { expect(address()).toBe("/plan/made-here"); });
    expect(leaves).not.toHaveBeenCalled();
  });
});
