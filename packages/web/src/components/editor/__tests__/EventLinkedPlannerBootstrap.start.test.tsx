import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { ClientEventSchedule, ClientHome, EventPhaseGraph } from "@omnitwin/types";
import { EventLinkedPlannerBootstrap, startsEventLayouts } from "../EventLinkedPlannerBootstrap.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { ApiError } from "../../../api/client.js";

// Starting a layout for an event that has none in this room: the requests are
// the only network here (the signed-in create and link routes, the event, its
// venue, the person's own plans); the screen and its resolver are real.
const mocks = vi.hoisted(() => ({
  getEventPhaseGraph: vi.fn(),
  linkEventConfiguration: vi.fn(),
  getVenue: vi.fn(),
  getConfigSummaries: vi.fn(),
  getClientHome: vi.fn(),
  getClientEventSchedule: vi.fn(),
  post: vi.fn(),
}));
vi.mock("../../../api/events.js", () => ({ getEventPhaseGraph: mocks.getEventPhaseGraph, linkEventConfiguration: mocks.linkEventConfiguration }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/configurations.js", () => ({ getConfigSummaries: mocks.getConfigSummaries, getConfig: vi.fn() }));
vi.mock("../../../api/client-home.js", () => ({ getClientHome: mocks.getClientHome }));
vi.mock("../../../api/client-event-schedule.js", () => ({ getClientEventSchedule: mocks.getClientEventSchedule }));
vi.mock("../../../api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/client.js")>();
  return { ...actual, api: { ...actual.api, post: mocks.post } };
});

const EVENT = "11111111-1111-4111-8111-111111111111";
const VENUE = "33333333-3333-4333-8333-333333333333";
const OTHER_VENUE = "55555555-5555-4555-8555-555555555555";
const ROOM = { id: "44444444-4444-4444-8444-444444444444", name: "Grand Hall", slug: "grand-hall" };
const SALOON = { id: "66666666-6666-4666-8666-666666666666", name: "Saloon", slug: "saloon" };
const MADE = "77777777-7777-4777-8777-777777777777";
const OLDER = "88888888-8888-4888-8888-888888888888";
const LINKED = "99999999-9999-4999-8999-999999999999";
/** A plan of the person's own, in this room under the event's name, from before any press. */
const PREVIOUS = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const STAMP = "2026-12-20T10:00:00.000Z";
/** Where the screen keeps a press on this device until its layout is linked. */
const KEY = `venviewer.eventLayoutStart.${EVENT}.${ROOM.id}`;
const LINK_SEARCH = `eventId=${EVENT}&space=grand-hall`;

function graph(links: readonly string[] = []): EventPhaseGraph {
  return {
    event: { id: EVENT, venueId: VENUE, createdBy: null, name: "Duncan wedding", eventType: "wedding", status: "draft", startsAt: null, endsAt: null,
      guestCount: 120, clientName: null, notes: null, createdAt: STAMP, updatedAt: STAMP },
    phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
    configurationLinks: links.map((configurationId, index) => ({ id: `0000000${String(index)}-0000-4000-8000-000000000000`, eventId: EVENT, configurationId,
      layoutVariantId: null, linkType: "source_configuration", createdAt: STAMP })),
  } as EventPhaseGraph;
}
const venue = {
  id: VENUE, name: "City rooms", slug: "city-rooms", address: "Fixture address", logoUrl: null, brandColour: null,
  spaces: [SALOON, ROOM].map((room) => ({ ...room, venueId: VENUE, widthM: "20", lengthM: "10", heightM: "6", floorPlanOutline: [] })),
};
function plan(id: string, more: Partial<ClientHome["plans"][number]> = {}): ClientHome["plans"][number] {
  return { id, name: "Duncan wedding", updatedAt: STAMP, space: { id: ROOM.id, name: ROOM.name }, venue: { id: VENUE, name: "City rooms" }, eventId: null, ...more };
}
function home(...plans: ClientHome["plans"]): ClientHome {
  return { events: [], plans, planTotal: plans.length };
}

function Destination(): React.ReactElement {
  const location = useLocation();
  return <output data-testid="opened">{location.pathname + location.search}</output>;
}
function show(spaceSlug: string | null = "grand-hall"): void {
  const search = spaceSlug === null ? `eventId=${EVENT}` : LINK_SEARCH;
  render(<MemoryRouter initialEntries={[`/plan?${search}`]}><Routes>
    <Route path="/plan" element={<EventLinkedPlannerBootstrap eventId={EVENT} spaceSlug={spaceSlug} carriedSearch={search} />} />
    <Route path="/plan/:config" element={<Destination />} />
  </Routes></MemoryRouter>);
}
function signIn(user: Partial<AuthUser> = {}): void {
  useAuthStore.getState().setUser({ id: "staff-1", email: "staff@venue.test", name: "Catherine", role: "staff", platformRole: "none", venueId: VENUE, ...user });
}
async function startButton(): Promise<HTMLElement> {
  return screen.findByRole("button", { name: "Start a layout for this event" });
}
const lost = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  window.localStorage.clear();
  mocks.getEventPhaseGraph.mockResolvedValue(graph());
  mocks.getVenue.mockResolvedValue(venue);
  mocks.getConfigSummaries.mockResolvedValue([]);
  mocks.getClientHome.mockResolvedValue(home(plan(PREVIOUS), plan(OLDER, { name: "Burns supper" })));
  mocks.post.mockResolvedValue({ id: MADE, spaceId: ROOM.id, venueId: VENUE, name: "Duncan wedding" });
  mocks.linkEventConfiguration.mockResolvedValue({});
});
afterEach(() => { cleanup(); useAuthStore.getState().logout(); });

describe("who is offered a start", () => {
  it("follows the link route's rule at the event's venue: its staff, managers and administrators, and a platform administrator", () => {
    for (const role of ["staff", "manager", "admin"]) {
      expect(startsEventLayouts({ role, platformRole: "none", venueId: VENUE }, VENUE), role).toBe(true);
      expect(startsEventLayouts({ role, platformRole: "none", venueId: OTHER_VENUE }, VENUE), role).toBe(false);
    }
    for (const role of ["hallkeeper", "sales", "planner", "client", "caterer"]) {
      expect(startsEventLayouts({ role, platformRole: "none", venueId: VENUE }, VENUE), role).toBe(false);
    }
    expect(startsEventLayouts({ role: "client", platformRole: "admin", venueId: null }, VENUE)).toBe(true);
    expect(startsEventLayouts(null, VENUE)).toBe(false);
  });

  it.each([
    ["venue staff", {}],
    ["a manager", { role: "manager" }],
    ["a platform administrator", { role: "client", platformRole: "admin", venueId: null }],
  ] as const)("offers %s a start for an event with no layout in this room, and says what it does", async (_who, user) => {
    signIn(user);
    show();
    expect(await startButton()).toBeTruthy();
    expect(screen.getByText(/A layout started here belongs to this event and opens in the planner\./u)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open event operations" }).getAttribute("href")).toBe(`/ops/events/${EVENT}`);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("offers a hallkeeper none, as the link route refuses them", async () => {
    signIn({ role: "hallkeeper" });
    show();
    expect(await screen.findByRole("heading", { name: "No linked layout for this room" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start a layout for this event" })).toBeNull();
    expect(screen.getByText(/ask a venue planner to link a saved layout/u)).toBeTruthy();
  });

  it.each(["client", "planner"])("never offers a %s one", async (role) => {
    signIn({ role, venueId: null });
    mocks.getClientEventSchedule.mockResolvedValue({
      event: { id: EVENT, venueId: VENUE, name: "Duncan wedding", eventType: null, status: "draft", startsAt: null, endsAt: null, guestCount: 120 },
      venue: { id: VENUE, name: "City rooms", timezone: "Europe/London" }, scheduleState: "working", phases: [], layouts: [], slots: [],
    } satisfies ClientEventSchedule);
    show();
    expect(await screen.findByRole("link", { name: "View event schedule" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start a layout for this event" })).toBeNull();
  });

  it("offers none where the link names no room", async () => {
    signIn();
    show(null);
    expect(await screen.findByRole("heading", { name: "No linked layout for this room" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start a layout for this event" })).toBeNull();
  });
});

describe("starting a layout", () => {
  it("makes it in the event's room under the event's name, links it to the event, then opens it", async () => {
    signIn();
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith("/configurations",
      { spaceId: ROOM.id, venueId: VENUE, name: "Duncan wedding", layoutStyle: "custom" }, undefined, expect.anything());
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
    expect(mocks.post.mock.invocationCallOrder[0]).toBeLessThan(mocks.linkEventConfiguration.mock.invocationCallOrder[0] ?? 0);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("shows the work under way on the button, and takes no other press meanwhile", async () => {
    signIn();
    let land: ((value: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    show();
    fireEvent.click(await startButton());
    const working = await screen.findByRole("button", { name: "Starting the layout…" });
    expect(working.hasAttribute("disabled")).toBe(true);
    expect(working.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("button", { name: "Check again" }).hasAttribute("disabled")).toBe(true);
    await act(async () => { land?.({ id: MADE, spaceId: ROOM.id, venueId: VENUE }); await Promise.resolve(); });
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
  });

  it("makes one layout for two presses in the same moment", async () => {
    signIn();
    show();
    const button = await startButton();
    act(() => { button.click(); button.click(); });
    await screen.findByTestId("opened");
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(1);
  });

  it("opens a layout linked to the event since the screen was read, and makes none", async () => {
    signIn();
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockResolvedValue(graph([LINKED]));
    mocks.getConfigSummaries.mockResolvedValue([{ id: LINKED, name: "Colleague's layout", spaceId: ROOM.id, venueId: VENUE }]);
    fireEvent.click(button);
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${LINKED}?${LINK_SEARCH}`);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.linkEventConfiguration).not.toHaveBeenCalled();
  });

  it("says when the event has moved to a venue this account does not work at, and makes nothing", async () => {
    signIn();
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockResolvedValue({ ...graph(), event: { ...graph().event, venueId: OTHER_VENUE } });
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBe("This account cannot start a layout for this event.");
    expect(mocks.post).not.toHaveBeenCalled();
    // Nothing offers it again, and the screen no longer says one can be started here.
    expect(screen.queryByRole("button", { name: /^(Try again|Start a layout for this event)$/u })).toBeNull();
    expect(screen.queryByText(/A layout started here/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
  });

  it("says nothing was made when the layout is refused, and starts clean next time", async () => {
    signIn();
    mocks.post.mockRejectedValueOnce(new ApiError(404, "Space not found", "NOT_FOUND"));
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByRole("alert")).textContent).toBe("No layout was made. Check the connection and try again.");
    expect(window.localStorage.getItem(KEY)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByTestId("opened");
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });
});

describe("a lost answer never makes a second layout", () => {
  it("opens the layout a press made when its answer did not come back", async () => {
    signIn();
    mocks.post.mockRejectedValueOnce(lost());
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByRole("alert")).textContent)
      .toBe("No answer came back, so the layout may have been made. Try again opens it rather than making a second.");
    // One next step: Try again looks for a linked layout first, so Check again would only repeat part of it.
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    // What the press asked for is kept on this device until it is settled.
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "null")).toMatchObject({ name: "Duncan wedding", before: [PREVIOUS, OLDER], configurationId: null });
    // It was made: the person's own plans now hold a new one in this room under that name.
    mocks.getClientHome.mockResolvedValue(home(plan(MADE), plan(PREVIOUS), plan(OLDER, { name: "Burns supper" })));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
  });

  it("makes it once more only when the lost press made nothing", async () => {
    signIn();
    mocks.post.mockRejectedValueOnce(lost());
    show();
    fireEvent.click(await startButton());
    await screen.findByRole("alert");
    // A plan of that name from before the press, one in another room, or one linked to another event, is not the one it made.
    mocks.getClientHome.mockResolvedValue(home(
      plan("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", { space: { id: SALOON.id, name: SALOON.name } }),
      plan("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", { eventId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }),
      plan(PREVIOUS),
      plan(OLDER, { name: "Burns supper" }),
    ));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });

  it("settles a lost press after the page was opened again", async () => {
    signIn();
    window.localStorage.setItem(KEY, JSON.stringify({ version: 1, userId: "staff-1", name: "Duncan wedding", before: [OLDER], configurationId: null }));
    mocks.getClientHome.mockResolvedValue(home(plan(MADE), plan(OLDER, { name: "Burns supper" })));
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("links the layout made, without making another, when only the link's answer was lost", async () => {
    signIn();
    mocks.linkEventConfiguration.mockRejectedValueOnce(lost());
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByRole("alert")).textContent).toBe("The layout was made but is not linked to this event yet. Try again links it and opens it.");
    expect(JSON.parse(window.localStorage.getItem(KEY) ?? "null")).toMatchObject({ configurationId: MADE });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(2);
  });

  it("never takes another person's kept press as its own", async () => {
    signIn();
    window.localStorage.setItem(KEY, JSON.stringify({ version: 1, userId: "someone-else", name: "Duncan wedding", before: [], configurationId: LINKED }));
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
  });
});
