import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { EventPhaseGraph } from "@omnitwin/types";
import { PLAN_FOR_EVENT_REFUSAL_CODES, PlanNewRequestSchema } from "@omnitwin/types/plan-save";
import { EventLinkedPlannerBootstrap } from "../EventLinkedPlannerBootstrap.js";
import { STILL_HERE_MS } from "../../../stores/editor-store.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { ApiError } from "../../../api/client.js";

// ---------------------------------------------------------------------------
// Starting a layout for an event in Trades Hall Studio, in a room that it
// furnishes and while the site has it open. The requests are the only network
// here; the screen, its resolver and the site's own answer about Studio are
// real. The older way is in EventLinkedPlannerBootstrap.start.test.tsx.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  getEventPhaseGraph: vi.fn(), linkEventConfiguration: vi.fn(), getVenue: vi.fn(), getConfigSummaries: vi.fn(), getClientHome: vi.fn(), post: vi.fn(),
}));
vi.mock("../../../api/events.js", () => ({ getEventPhaseGraph: mocks.getEventPhaseGraph, linkEventConfiguration: mocks.linkEventConfiguration }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.getVenue }));
vi.mock("../../../api/configurations.js", async (importOriginal) => ({ ...await importOriginal<object>(), getConfigSummaries: mocks.getConfigSummaries }));
vi.mock("../../../api/client-home.js", () => ({ getClientHome: mocks.getClientHome }));
vi.mock("../../../api/client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../api/client.js")>();
  return { ...actual, api: { ...actual.api, post: mocks.post } };
});

const EVENT = "11111111-1111-4111-8111-111111111111";
const VENUE = "33333333-3333-4333-8333-333333333333";
const ROOM = { id: "44444444-4444-4444-8444-444444444444", name: "Grand Hall", slug: "grand-hall" };
const SALOON = { id: "66666666-6666-4666-8666-666666666666", name: "Saloon", slug: "saloon" };
const OLDER_KIND = "77777777-7777-4777-8777-777777777777";
const LINKED = "99999999-9999-4999-8999-999999999999";
const STAMP = "2026-12-20T10:00:00.000Z";
const KEY = `venviewer.eventLayoutStart.${EVENT}.${ROOM.id}`;
const NOT_KNOWN = "It is not known whether the layout was made. Try again in a minute: it opens the layout if it was made, rather than making a second.";

let person: AuthUser;
let cases = 0;
/** What the site says of Studio, and where the page was led out of the app. */
let studio: () => Promise<Response>;
const left: string[] = [];

function graph(links: readonly string[] = []): EventPhaseGraph {
  return {
    event: { id: EVENT, venueId: VENUE, createdBy: null, name: "Duncan wedding", eventType: "wedding", status: "draft", startsAt: null, endsAt: null,
      guestCount: 120, clientName: null, notes: null, createdAt: STAMP, updatedAt: STAMP },
    phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
    configurationLinks: links.map((configurationId, index) => ({ id: `0000000${String(index)}-0000-4000-8000-000000000000`, eventId: EVENT, configurationId,
      layoutVariantId: null, linkType: "source_configuration", createdAt: STAMP })),
  } as EventPhaseGraph;
}
const summaryOf = (id: string) => ({ id, name: "Duncan wedding", spaceId: ROOM.id, venueId: VENUE });
/** From now on the event has this layout, as whoever reads it next is told. */
function hasLayout(id: string, readable = true): void {
  mocks.getEventPhaseGraph.mockResolvedValue(graph([id]));
  mocks.getConfigSummaries.mockResolvedValue(readable ? [summaryOf(id)] : []);
}
const says = (body: unknown, status = 200) => (): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
const refusal = (status: number, code: string) => new ApiError(status, "as the platform says it", code);
/** The plans and the older layouts that were asked for, in order. */
const asked = (): readonly string[] => mocks.post.mock.calls.map(([path]) => String(path));

function Destination(): React.ReactElement {
  const location = useLocation();
  return <output data-testid="opened">{location.pathname + location.search}</output>;
}
function show(space = "grand-hall"): void {
  const search = `eventId=${EVENT}&space=${space}`;
  render(<MemoryRouter initialEntries={[`/plan?${search}`]}><Routes>
    <Route path="/plan" element={<EventLinkedPlannerBootstrap eventId={EVENT} spaceSlug={space} carriedSearch={search} />} />
    <Route path="/plan/:config" element={<Destination />} />
  </Routes></MemoryRouter>);
}
const button = (name: string): Promise<HTMLElement> => screen.findByRole("button", { name });
async function press(name = "Start a layout for this event"): Promise<void> {
  fireEvent.click(await button(name));
  await Promise.resolve();
}
/** What the screen says once the press has ended. */
const news = (): Promise<string> => vi.waitFor(() => {
  const words = document.querySelector("[role='alert']")?.textContent ?? "";
  if (words === "") throw new Error("nothing said yet");
  return words;
});
const opened = async (): Promise<string> => (await screen.findByTestId("opened")).textContent ?? "";

beforeEach(() => {
  cases += 1;
  person = { id: `staff-${String(cases)}`, email: "staff@venue.test", name: "Catherine", role: "staff", platformRole: "none", venueId: VENUE };
  for (const mock of Object.values(mocks)) mock.mockReset();
  window.localStorage.clear();
  left.length = 0;
  studio = says({ studio: "open" });
  vi.stubGlobal("fetch", vi.fn((address: string) => (address === "/studio/state.json" ? studio() : Promise.reject(new Error(`asked ${address}`)))));
  vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/plan", search: "", hash: "", replace: (to: string) => { left.push(to); } });
  mocks.getEventPhaseGraph.mockResolvedValue(graph());
  mocks.getVenue.mockResolvedValue({
    id: VENUE, name: "Trades Hall", slug: "trades-hall-glasgow", address: "Fixture address", logoUrl: null, brandColour: null,
    spaces: [SALOON, ROOM].map((room) => ({ ...room, venueId: VENUE, widthM: "20", lengthM: "10", heightM: "6", floorPlanOutline: [] })),
  });
  mocks.getConfigSummaries.mockResolvedValue([]);
  mocks.getClientHome.mockResolvedValue({ events: [], plans: [], planTotal: 0 });
  mocks.post.mockImplementation((path: string, body: { id?: string; spaceId?: string }) =>
    Promise.resolve(path === "/plans" ? { id: body.id, code: null, revision: 1, removals: 1, digest: "a".repeat(64), savedAt: STAMP } : { id: OLDER_KIND, spaceId: body.spaceId, venueId: VENUE }));
  mocks.linkEventConfiguration.mockResolvedValue({});
  useAuthStore.getState().setUser(person);
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("an event's first layout, in a room that Studio furnishes", () => {
  it("is asked for once, for the event, and opens in Studio with nothing kept on the device", async () => {
    show();
    await press();
    await vi.waitFor(() => { expect(left).toHaveLength(1); });
    const [path, body] = (mocks.post.mock.calls[0] ?? []) as readonly unknown[];
    expect(path).toBe("/plans");
    const request = PlanNewRequestSchema.parse(body);
    expect(request).toEqual({ id: request.id, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall", eventId: EVENT });
    expect(left).toEqual([`/studio/index.html?plan=${request.id}`]);
    expect(asked()).toEqual(["/plans"]);
    expect(mocks.linkEventConfiguration).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    // The work goes on showing until Studio's page is there, and another press asks for nothing.
    const start = await button("Start a layout for this event");
    expect(start.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(start);
    expect(asked()).toEqual(["/plans"]);
  });

  it("somebody who stays on the page after all is led to the plan's own address in the app", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    show();
    await press();
    await vi.waitFor(() => { expect(left).toHaveLength(1); });
    await act(() => vi.advanceTimersByTimeAsync(STILL_HERE_MS + 100));
    const id = PlanNewRequestSchema.parse(mocks.post.mock.calls[0]?.[1]).id;
    expect(await opened()).toBe(`/plan/${id}?eventId=${EVENT}&space=grand-hall`);
  });

  it.each([
    ["the site has not opened Studio", () => { studio = says({ studio: "closed" }); }, []],
    ["the site says nothing of Studio", () => { studio = () => Promise.reject(new TypeError("Failed to fetch")); }, []],
    ["plans of its kind are not made yet", () => { mocks.post.mockRejectedValueOnce(refusal(409, "SAVING_NOT_OPEN")); }, ["/plans"]],
    ["the platform does not furnish the room", () => { mocks.post.mockRejectedValueOnce(refusal(409, "ROOM_NOT_FURNISHED")); }, ["/plans"]],
    ["the platform does not know of a plan for an event", () => { mocks.post.mockRejectedValueOnce(refusal(400, "VALIDATION_ERROR")); }, ["/plans"]],
  ] as const)("starts in the older planner, by the same press, where %s", async (_what, arrange, before) => {
    arrange();
    show();
    await press();
    expect(await opened()).toBe(`/plan/${OLDER_KIND}?eventId=${EVENT}&space=grand-hall`);
    expect(asked()).toEqual([...before, "/configurations"]);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: OLDER_KIND, linkType: "source_configuration" });
    expect(left).toEqual([]);
  });

  it("starts in the older planner in a room that Studio does not furnish, and the site is not asked", async () => {
    show("saloon");
    await press();
    expect(await opened()).toContain(`/plan/${OLDER_KIND}`);
    expect(asked()).toEqual(["/configurations"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("opens the layout that a colleague made in the same moment", async () => {
    show();
    await button("Start a layout for this event");
    mocks.post.mockImplementationOnce(() => { hasLayout(LINKED); return Promise.reject(refusal(409, "EVENT_HAS_LAYOUT")); });
    await press();
    expect(await opened()).toBe(`/plan/${LINKED}?eventId=${EVENT}&space=grand-hall`);
    expect(asked()).toEqual(["/plans"]);
  });

  it.each([
    ["no answer comes back", new ApiError(0, "Network error", "NETWORK_ERROR")],
    ["the platform is in trouble", new ApiError(503, "Unavailable", "HTTP_503")],
  ])("says that there is a layout, and never that there is none, where it cannot be opened: %s", async (_what, trouble) => {
    show();
    await button("Start a layout for this event");
    mocks.post.mockImplementationOnce(() => { hasLayout(LINKED); mocks.getConfigSummaries.mockRejectedValueOnce(trouble); return Promise.reject(refusal(409, "EVENT_HAS_LAYOUT")); });
    await press();
    expect(await news()).toBe("This event has a layout in this room by now, but it could not be opened here. Try again to open it.");
    mocks.post.mockRejectedValueOnce(refusal(409, "EVENT_HAS_LAYOUT"));
    await press("Try again");
    expect(await opened()).toContain(`/plan/${LINKED}`);
    expect(asked()).toEqual(["/plans", "/plans"]);
  });

  it.each([
    ["says nothing", () => Promise.reject(new TypeError("Failed to fetch")), "/plans"],
    ["is in trouble", says({}, 503), "/plans"],
    ["says that Studio is closed by now", says({ studio: "closed" }), "/configurations"],
  ] as const)("after an answer that was lost the next press asks the same way again, unless the site has said no: the site %s", async (_what, then, next) => {
    show();
    mocks.post.mockRejectedValueOnce(new ApiError(0, "Network error", "NETWORK_ERROR"));
    await press();
    expect(await news()).toBe(NOT_KNOWN);
    studio = then;
    await press("Try again");
    await vi.waitFor(() => { expect(asked()).toHaveLength(2); });
    expect(asked()).toEqual(["/plans", next]);
  });

  it("asks for one in a browser that has no ids of its own to give, as on a page that is not served securely", async () => {
    vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => bytes.fill(7) });
    show();
    await press();
    await vi.waitFor(() => { expect(left).toHaveLength(1); });
    expect(PlanNewRequestSchema.parse(mocks.post.mock.calls[0]?.[1]).eventId).toBe(EVENT);
  });

  it("says that the event has changed where there is a layout by now that this account may not open", async () => {
    show();
    mocks.post.mockImplementationOnce(() => { hasLayout(LINKED, false); return Promise.reject(refusal(409, "EVENT_HAS_LAYOUT")); });
    await press();
    expect(await news()).toBe("No layout was made: this event or its room has changed since this page opened. Check again to see it as it is now.");
    fireEvent.click(await button("Check again"));
    expect(await screen.findByText("Some linked layouts are unavailable to this account.")).toBeTruthy();
  });

  it.each([new ApiError(0, "Network error", "NETWORK_ERROR"), new ApiError(502, "Bad gateway", "HTTP_502"), new ApiError(408, "Too slow", "TIMEOUT")])(
    "an answer that is lost ($status) is not taken for a refusal: the next press opens the layout that was made", async (lost) => {
      show();
      mocks.post.mockRejectedValueOnce(lost);
      await press();
      expect(await news()).toBe(NOT_KNOWN);
      expect(window.localStorage.getItem(KEY)).toBeNull();
      // Nor does the next press forget it, whatever it stops at before it asks.
      mocks.getEventPhaseGraph.mockRejectedValueOnce(new ApiError(0, "Network error", "NETWORK_ERROR"));
      await press("Try again");
      await vi.waitFor(() => { expect(mocks.getEventPhaseGraph.mock.calls.length).toBeGreaterThan(2); });
      expect(await news()).toBe(NOT_KNOWN);
      const [first] = mocks.post.mock.calls;
      const made = PlanNewRequestSchema.parse(first?.[1]).id;
      mocks.post.mockImplementationOnce(() => { hasLayout(made); return Promise.reject(refusal(409, "EVENT_HAS_LAYOUT")); });
      await press("Try again");
      expect(await opened()).toContain(`/plan/${made}`);
      expect(asked()).toEqual(["/plans", "/plans"]);
    });

  it.each([
    [401, "SIGN_IN_ENDED", "You have been signed out. Sign in again, then start the layout."],
    [403, "EVENT_NOT_YOURS", "This account cannot start a layout for this event."],
    [404, "EVENT_NOT_FOUND", "No layout was made: this event or its room has changed since this page opened. Check again to see it as it is now."],
    [409, "RETRY", "No layout was made. Try again."],
    [409, "PLAN_ID_TAKEN", "No layout was made. Try again."],
    [429, "RATE_LIMITED", "No layout was made: more have been started from here in the last hour than Venviewer takes. Try again later."],
  ] as const)("says why nothing was made at %s %s, and starts nothing elsewhere", async (status, code, words) => {
    show();
    mocks.post.mockRejectedValueOnce(refusal(status, code));
    await press();
    expect(await news()).toBe(words);
    expect(asked()).toEqual(["/plans"]);
    expect(left).toEqual([]);
  });

  it("settles a press of the older way that this device still keeps before anything is started in Studio", async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ version: 1, userId: person.id, name: "Duncan wedding", since: Date.now(), before: [], askedAt: null, configurationId: OLDER_KIND }));
    show();
    await press();
    expect(await opened()).toContain(`/plan/${OLDER_KIND}`);
    expect(asked()).toEqual([]);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(1);
  });

  it("leads nobody away who has signed out while the plan was asked for", async () => {
    show();
    let answer = (_made: unknown): void => undefined;
    mocks.post.mockImplementationOnce(() => new Promise((done) => { answer = done; }));
    await press();
    await vi.waitFor(() => { expect(asked()).toEqual(["/plans"]); });
    act(() => { useAuthStore.getState().logout(); });
    await act(async () => { answer({ id: LINKED }); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "Sign in to open this event's layouts" })).toBeTruthy();
    expect(left).toEqual([]);
  });

  it("leads nobody away who has left the page while the plan was asked for", async () => {
    show();
    let answer = (_made: unknown): void => undefined;
    mocks.post.mockImplementationOnce(() => new Promise((done) => { answer = done; }));
    await press();
    await vi.waitFor(() => { expect(asked()).toEqual(["/plans"]); });
    cleanup();
    await act(async () => { answer({ id: LINKED }); await Promise.resolve(); });
    await new Promise((done) => { setTimeout(done, 20); });
    expect(left).toEqual([]);
    // The layout is the event's by now, and whoever follows the link again is taken to it.
    hasLayout(LINKED);
    show();
    expect(await opened()).toMatch(new RegExp(`^/plan/${LINKED}`, "u"));
  });

  it("knows every refusal that the platform adds for an event, by its own words for them", () => {
    const platform = readFileSync(resolve(import.meta.dirname, "../../../../../api/src/services/plan-for-event.ts"), "utf8");
    const answered = [...platform.matchAll(/refused\((\d{3}), "([A-Z_]+)"/gu)].map((match) => [match[2], Number(match[1])]);
    expect(Object.fromEntries(answered)).toEqual({ EVENT_NOT_FOUND: 404, EVENT_NOT_YOURS: 403, EVENT_HAS_LAYOUT: 409 });
    expect(answered.map(([code]) => code).sort()).toEqual([...PLAN_FOR_EVENT_REFUSAL_CODES].sort());
  });
});
