import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { USER_ROLES, type ClientEventSchedule, type ClientHome, type EventPhaseGraph } from "@omnitwin/types";
import { EventLinkedPlannerBootstrap, startsEventLayouts } from "../EventLinkedPlannerBootstrap.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { ApiError, api } from "../../../api/client.js";
import { authRouteWithReturnTo } from "../../../lib/auth-return.js";
import { forgetEventLayoutStartsOf } from "../../../lib/event-layout-starts.js";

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
const EVENT_2 = "22222222-2222-4222-8222-222222222222";
const VENUE = "33333333-3333-4333-8333-333333333333";
const OTHER_VENUE = "55555555-5555-4555-8555-555555555555";
const ROOM = { id: "44444444-4444-4444-8444-444444444444", name: "Grand Hall", slug: "grand-hall" };
const SALOON = { id: "66666666-6666-4666-8666-666666666666", name: "Saloon", slug: "saloon" };
const MADE = "77777777-7777-4777-8777-777777777777";
const MADE_2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OLDER = "88888888-8888-4888-8888-888888888888";
const LINKED = "99999999-9999-4999-8999-999999999999";
const LINKED_2 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
/** A plan of the person's own, in this room under the event's name, from before any press. */
const PREVIOUS = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const STAMP = "2026-12-20T10:00:00.000Z";
const DAY_MS = 24 * 60 * 60_000;
/** Where the screen keeps a press on this device. */
const KEY = `venviewer.eventLayoutStart.${EVENT}.${ROOM.id}`;
const LINK_SEARCH = `eventId=${EVENT}&space=grand-hall`;
const STAFF: AuthUser = { id: "staff-1", email: "staff@venue.test", name: "Catherine", role: "staff", platformRole: "none", venueId: VENUE };
/** Each case signs in its own person, so a press one case leaves under way is never joined by the next. */
let person: AuthUser = STAFF;
let cases = 0;

// The API's own rules and answers, read from its source rather than copied.
const API_ACCESS = resolve(import.meta.dirname, "../../../../../api/src/utils/query.ts");
const API_LAYOUTS = resolve(import.meta.dirname, "../../../../../api/src/routes/configurations.ts");
const API_EVENTS = resolve(import.meta.dirname, "../../../../../api/src/routes/events.ts");
const API_LIMITER = resolve(import.meta.dirname, "../../../../../api/src/middleware/rate-limits.ts");
const source = (path: string): string => readFileSync(path, "utf8").replace(/\r\n/gu, "\n");
const querySource = source(API_ACCESS);

// The bodies the routes send when they refuse, each pinned to its route's source in "reads every refusal it answers".
const SPACE_GONE = { error: "Space not found", code: "NOT_FOUND" };
const EVENT_GONE = { error: "Event not found", code: "NOT_FOUND" };
const FORBIDDEN = { error: "Insufficient permissions", code: "FORBIDDEN" };
const LIMITED = { statusCode: 429, error: "Too many requests — please slow down.", code: "RATE_LIMITED", retryAfterSeconds: 42 };
const INVALID = { error: "Validation failed", code: "VALIDATION_ERROR",
  details: [{ origin: "string", code: "too_big", maximum: 200, inclusive: true, path: ["name"], message: "Too big: expected string to have <=200 characters" }] };

function graph(links: readonly string[] = [], eventId: string = EVENT): EventPhaseGraph {
  return {
    event: { id: eventId, venueId: VENUE, createdBy: null, name: "Duncan wedding", eventType: "wedding", status: "draft", startsAt: null, endsAt: null,
      guestCount: 120, clientName: null, notes: null, createdAt: STAMP, updatedAt: STAMP },
    phases: [], scenarios: [], layoutVariants: [], phaseLayoutSnapshots: [],
    configurationLinks: links.map((configurationId, index) => ({ id: `0000000${String(index)}-0000-4000-8000-000000000000`, eventId, configurationId,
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
/** A press as the screen keeps it on this device. */
function kept(more: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ version: 1, userId: person.id, name: "Duncan wedding", since: Date.now(), before: [OLDER], askedAt: null, configurationId: null, ...more });
}
const keptNow = (): unknown => JSON.parse(window.localStorage.getItem(KEY) ?? "null");

function Destination(): React.ReactElement {
  const location = useLocation();
  return <output data-testid="opened">{location.pathname + location.search}</output>;
}
function show(spaceSlug: string | null = "grand-hall"): ReturnType<typeof render> {
  const search = spaceSlug === null ? `eventId=${EVENT}` : LINK_SEARCH;
  return render(<MemoryRouter initialEntries={[`/plan?${search}`]}><Routes>
    <Route path="/plan" element={<EventLinkedPlannerBootstrap eventId={EVENT} spaceSlug={spaceSlug} carriedSearch={search} />} />
    <Route path="/plan/:config" element={<Destination />} />
  </Routes></MemoryRouter>);
}
/** The planner as it renders an event link: one screen for every /plan?eventId=… address, moved between by the address. */
const page: { go: ((to: string | number) => void) | null } = { go: null };
function FromAddress(): React.ReactElement {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  page.go = (to) => { if (typeof to === "number") void navigate(to); else void navigate(to); };
  return <EventLinkedPlannerBootstrap eventId={params.get("eventId") ?? ""} spaceSlug={params.get("space")} carriedSearch={params.toString()} />;
}
function showFromAddress(): void {
  render(<MemoryRouter initialEntries={[`/plan?${LINK_SEARCH}`]}><Routes>
    <Route path="/plan" element={<FromAddress />} />
    <Route path="/plan/:config" element={<Destination />} />
  </Routes></MemoryRouter>);
}
function signIn(user: Partial<AuthUser> = {}): void {
  useAuthStore.getState().setUser({ ...person, ...user });
}
async function startButton(): Promise<HTMLElement> {
  return screen.findByRole("button", { name: "Start a layout for this event" });
}
/** The start while it works: it says it is busy and shows the work, under the name it had when pressed. */
async function workingStart(container: ParentNode = document): Promise<HTMLButtonElement> {
  return vi.waitFor(() => {
    const button = container.querySelector<HTMLButtonElement>("button[aria-busy='true']");
    if (button === null) throw new Error("no start at work");
    return button;
  });
}
/** What the screen says of a stop, once it has said it: its region is there, empty, from the start. */
async function news(container: ParentNode = document): Promise<string> {
  return vi.waitFor(() => {
    const words = container.querySelector("[role='alert']")?.textContent ?? "";
    if (words === "") throw new Error("nothing said yet");
    return words;
  });
}
/** The keyboard goes to this control: waited for, as React runs its effects a moment after the change they follow. */
async function keyboardGoesTo(control: () => HTMLElement): Promise<void> {
  await vi.waitFor(() => { expect(document.activeElement).toBe(control()); });
}
const lost = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
/** What the screen says once an earlier press has made the layout, or may have, whatever stops the next one. */
const MADE_BEFORE = "The layout was made, but it is not known whether it is linked to this event. Try again to link it and open it.";
const ASKED_BEFORE = "It is not known whether the layout was made. Try again in a minute: it opens the layout if it was made, rather than making a second.";
const MADE_BEFORE_GONE = "The layout was made and is saved under the event's name, but this event or its room has changed since this page opened. Check again to see the event as it is now.";
const ASKED_BEFORE_GONE = "It is not known whether the layout was made, and this event or its room has changed since this page opened. Check again to see the event as it is now.";
const NONE_UNREACHED = "No layout was made: no answer came back. Check the connection, then try again.";
const NONE_GONE = "No layout was made: this event or its room has changed since this page opened. Check again to see it as it is now.";
/** Presses this control, and reads what the screen says once the press has ended: its words are blank while it works. */
async function saidAfterPressing(control: HTMLElement): Promise<string> {
  fireEvent.click(control);
  await workingStart();
  await vi.waitFor(() => { expect(document.querySelector("button[aria-busy='true']")).toBeNull(); });
  return screen.getByRole("alert").textContent ?? "";
}
/** What the app's own client makes of a route's answer, its status and body read through api/client.ts. */
async function answered(status: number, body: unknown): Promise<ApiError> {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })));
  try {
    await api.get("/as-the-route-answers");
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  } finally {
    vi.unstubAllGlobals();
  }
  throw new Error(`${String(status)} was not a refusal`);
}
/** What the app's own client makes of a request that got no answer at all (the browser's fetch failed). */
async function unanswered(): Promise<ApiError> {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  try {
    await api.get("/as-the-route-answers");
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  } finally {
    vi.unstubAllGlobals();
  }
  throw new Error("a request with no answer was answered");
}
/** The browser's locks, shared by every tab in a test: one press holds a name at a time, the others wait their turn. Returns how many wait. */
function shareLocksBetweenTabs(): () => number {
  const last = new Map<string, Promise<void>>();
  const held: LockInfo[] = [];
  const pending: LockInfo[] = [];
  const request = async (name: string, _options: LockOptions, granted: LockGrantedCallback): Promise<unknown> => {
    const before = last.get(name) ?? Promise.resolve();
    let release = (): void => undefined;
    last.set(name, before.then(() => new Promise<void>((done) => { release = done; })));
    const asked: LockInfo = { name, mode: "exclusive" };
    pending.push(asked);
    await before;
    pending.splice(pending.indexOf(asked), 1);
    held.push(asked);
    try {
      return await (granted(null) as unknown);
    } finally {
      held.splice(held.indexOf(asked), 1);
      release();
    }
  };
  const query = (): Promise<LockManagerSnapshot> => Promise.resolve({ held: [...held], pending: [...pending] });
  Object.defineProperty(navigator, "locks", { value: { request, query }, configurable: true });
  return () => pending.length;
}
/** Another tab holds every lock and never lets go; a wait gives up as the browser's does, when its signal is aborted. */
function locksHeldElsewhere(): void {
  const request = (_name: string, options: LockOptions): Promise<unknown> => new Promise((_resolve, reject) => {
    options.signal?.addEventListener("abort", () => { reject(new DOMException("The request was aborted.", "AbortError")); });
  });
  const query = (): Promise<LockManagerSnapshot> => Promise.resolve({ held: [{ name: KEY, mode: "exclusive" }], pending: [] });
  Object.defineProperty(navigator, "locks", { value: { request, query }, configurable: true });
}

beforeEach(() => {
  cases += 1;
  person = { ...STAFF, id: `staff-${String(cases)}` };
  for (const mock of Object.values(mocks)) mock.mockReset();
  window.localStorage.clear();
  mocks.getEventPhaseGraph.mockResolvedValue(graph());
  mocks.getVenue.mockResolvedValue(venue);
  mocks.getConfigSummaries.mockResolvedValue([]);
  mocks.getClientHome.mockResolvedValue(home(plan(PREVIOUS), plan(OLDER, { name: "Burns supper" })));
  mocks.post.mockResolvedValue({ id: MADE, spaceId: ROOM.id, venueId: VENUE, name: "Duncan wedding" });
  mocks.linkEventConfiguration.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
  Reflect.deleteProperty(navigator, "locks");
  vi.restoreAllMocks();
});

describe("who is offered a start", () => {
  it("follows the link route's rule at the event's venue: its staff, managers and administrators, and a platform administrator", () => {
    const declared = /const EVENT_WRITE_ROLES: ReadonlySet<string> = new Set\(\[([^\]]*)\]\);/u.exec(querySource);
    if (declared?.[1] === undefined) throw new Error("EVENT_WRITE_ROLES is not where the API declares it");
    const writers = new Set([...declared[1].matchAll(/"([a-z_]+)"/gu)].map((match) => match[1] ?? ""));
    const canWrite = querySource.slice(querySource.indexOf("export function canWriteEvents("));
    expect(canWrite.slice(0, canWrite.indexOf("\n}\n")))
      .toContain("if (isPlatformAdmin(user)) return true;\n  return EVENT_WRITE_ROLES.has(user.role) && user.venueId === venueId;");
    expect([...writers].sort()).toEqual(["admin", "manager", "staff"]);
    for (const role of USER_ROLES) {
      expect(startsEventLayouts({ role, platformRole: "none", venueId: VENUE }, VENUE), role).toBe(writers.has(role));
      expect(startsEventLayouts({ role, platformRole: "none", venueId: OTHER_VENUE }, VENUE), role).toBe(false);
      expect(startsEventLayouts({ role, platformRole: "admin", venueId: null }, VENUE), role).toBe(true);
    }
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

  it("shows the work under way on the button, which keeps the keyboard and its name, says it once to a screen reader, and takes no other press meanwhile", async () => {
    signIn();
    let land: ((value: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    show();
    const button = await startButton();
    // The polite status is there, empty, before the work, so the work is announced when it starts; so is the stop's region.
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("");
    button.focus();
    fireEvent.click(button);
    const working = await workingStart();
    expect(working).toBe(button);
    expect(working.textContent).toBe("Starting the layout…");
    expect(screen.getByRole("status").textContent).toBe("Starting the layout…");
    // The status is the news: the button keeps the name it was pressed by, so it is not heard twice.
    expect(working.getAttribute("aria-label")).toBe("Start a layout for this event");
    // It keeps the keyboard: marked as not available rather than disabled, which would drop it.
    expect(working.hasAttribute("disabled")).toBe(false);
    expect(working.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(working);
    // So is Check again: marked unavailable, never switched off, and a press on it reads nothing again.
    const checkAgain = screen.getByRole("button", { name: "Check again" });
    expect(checkAgain.hasAttribute("disabled")).toBe(false);
    expect(checkAgain.getAttribute("aria-disabled")).toBe("true");
    const reads = mocks.getEventPhaseGraph.mock.calls.length;
    checkAgain.focus();
    fireEvent.click(checkAgain);
    expect(document.activeElement).toBe(checkAgain);
    fireEvent.click(working);
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    expect(mocks.getEventPhaseGraph.mock.calls.length).toBe(reads);
    await act(async () => { land?.({ id: MADE, spaceId: ROOM.id, venueId: VENUE }); await Promise.resolve(); });
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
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

  it("offers the choice when two were linked meanwhile, and the keyboard goes to the first of them", async () => {
    signIn();
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockResolvedValue(graph([LINKED, LINKED_2]));
    mocks.getConfigSummaries.mockResolvedValue([
      { id: LINKED, name: "Colleague's layout", spaceId: ROOM.id, venueId: VENUE },
      { id: LINKED_2, name: "Second layout", spaceId: ROOM.id, venueId: VENUE },
    ]);
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByRole("heading", { name: "Choose a saved layout" })).toBeTruthy();
    await keyboardGoesTo(() => screen.getByRole("button", { name: "Open Colleague's layout" }));
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("says when the event has moved to a venue this account does not work at, makes nothing, and the keyboard goes to the way on", async () => {
    signIn();
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockResolvedValue({ ...graph(), event: { ...graph().event, venueId: OTHER_VENUE } });
    button.focus();
    fireEvent.click(button);
    expect(await news()).toBe("This account cannot start a layout for this event.");
    expect(mocks.post).not.toHaveBeenCalled();
    // Nothing offers it again, and the screen no longer says one can be started here.
    expect(screen.queryByRole("button", { name: /^(Try again|Start a layout for this event)$/u })).toBeNull();
    expect(screen.queryByText(/A layout started here/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    // The start the keyboard was on has gone: the keyboard is on the way on, never the bare page.
    await keyboardGoesTo(() => screen.getByRole("link", { name: "Open event operations" }));
  });

  it("tells a session that has run out to sign in again, with the way back, offers no start until then, and the keyboard goes to Sign in", async () => {
    signIn();
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockRejectedValue(await answered(401, { error: "Unauthorized", code: "UNAUTHORIZED" }));
    button.focus();
    fireEvent.click(button);
    expect(await news()).toBe("You have been signed out. Sign in again, then start the layout.");
    const signInLink = screen.getByRole("link", { name: "Sign in" });
    expect(signInLink.getAttribute("href")).toBe(authRouteWithReturnTo("/login", `/plan?${LINK_SEARCH}`));
    expect(screen.queryByRole("button", { name: /^(Try again|Start a layout for this event|Check again)$/u })).toBeNull();
    expect(screen.queryByText(/This account cannot/u)).toBeNull();
    expect(mocks.post).not.toHaveBeenCalled();
    await keyboardGoesTo(() => signInLink);
  });

  it("never takes the keyboard from a control that has it when a start is withdrawn", async () => {
    signIn();
    show();
    const button = await startButton();
    let read: ((value: unknown) => void) | undefined;
    mocks.getEventPhaseGraph.mockImplementation(() => new Promise((resolve) => { read = resolve; }));
    fireEvent.click(button);
    await vi.waitFor(() => { expect(read).toBeDefined(); });
    // The person has moved on to Check again (marked unavailable while the start works, but there to reach).
    const checkAgain = screen.getByRole("button", { name: "Check again" });
    checkAgain.focus();
    // The event has moved to a venue this account does not work at: the start is withdrawn, and Check again stays.
    await act(async () => { read?.({ ...graph(), event: { ...graph().event, venueId: OTHER_VENUE } }); await Promise.resolve(); });
    expect(await news()).toBe("This account cannot start a layout for this event.");
    expect(screen.getByRole("button", { name: "Check again" })).toBe(checkAgain);
    // Looked at once every effect of the stop has run: a keyboard taken a moment later would be seen here.
    await act(async () => { await new Promise((done) => { setTimeout(done, 50); }); });
    expect(document.activeElement).toBe(checkAgain);
  });

  it.each([
    ["an answer that never came", "button", "Try again", (): Promise<ApiError> => unanswered()],
    ["a server that failed", "button", "Try again", (): Promise<ApiError> => answered(503, {})],
    ["the limit of requests a minute", "button", "Try again", (): Promise<ApiError> => answered(429, LIMITED)],
    ["a session that ran out", "link", "Sign in", (): Promise<ApiError> => answered(401, { error: "Unauthorized", code: "UNAUTHORIZED" })],
  ] as const)("hands the keyboard on Check again to the way on when %s takes Check again away", async (_stop, role, wayOn, stop) => {
    signIn();
    const why = await stop();
    let fail: ((reason: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    show();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    // While the start works the person has moved on to Check again, which is there to reach.
    const checkAgain = screen.getByRole("button", { name: "Check again" });
    checkAgain.focus();
    await act(async () => { fail?.(why); await Promise.resolve(); });
    await news();
    // The stop leaves one way on, and Check again has gone: the keyboard is on the way on, never the bare page.
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    await keyboardGoesTo(() => screen.getByRole(role, { name: wayOn }));
  });

  it("says the layout was made and kept when it may not be linked, offers no second start, and the keyboard goes to the way on", async () => {
    signIn();
    mocks.linkEventConfiguration.mockRejectedValueOnce(await answered(403, FORBIDDEN));
    show();
    const button = await startButton();
    button.focus();
    fireEvent.click(button);
    expect(await news())
      .toBe("The layout was made, but it could not be linked to this event. It is saved under the event's name, and Find in your workspace opens it.");
    // Kept, so a later press that may link it links this one and makes no other.
    expect(keptNow()).toMatchObject({ configurationId: MADE, askedAt: null });
    expect(screen.queryByRole("button", { name: /^(Try again|Start a layout for this event)$/u })).toBeNull();
    expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    await keyboardGoesTo(() => screen.getByRole("link", { name: "Open event operations" }));
  });
});

describe("a stop is told in this screen's own words, from the status the route answers", () => {
  it("reads every refusal it answers from the route that sends it", () => {
    const configurations = source(API_LAYOUTS);
    expect(configurations).toContain('return reply.status(404).send({ error: "Space not found", code: "NOT_FOUND" });');
    expect(configurations).toContain('return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });');
    const events = source(API_EVENTS);
    expect(events).toContain('void reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });');
    expect(events).toContain('return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });');
    // The API's limit of requests a minute, for every route: its body, and that the window is a minute.
    const limiter = source(API_LIMITER);
    expect(limiter).toContain('error: "Too many requests — please slow down.",\n      code: "RATE_LIMITED",\n      retryAfterSeconds: Math.ceil(context.ttl / 1000),');
    expect(limiter).toMatch(/await server\.register\(rateLimit, \{\n {4}max: \(_request, key\) => mostInAMinute\(key\),\n {4}timeWindow: "1 minute",/u);
  });

  it("says the room has changed when the create route no longer finds it, makes nothing, offers no start, and the keyboard goes to Check again", async () => {
    signIn();
    mocks.post.mockRejectedValueOnce(await answered(404, SPACE_GONE));
    show();
    const button = await startButton();
    button.focus();
    fireEvent.click(button);
    expect(await news()).toBe("No layout was made: this event or its room has changed since this page opened. Check again to see it as it is now.");
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Try again|Start a layout for this event)$/u })).toBeNull();
    // The words name Check again, so the keyboard goes there.
    await keyboardGoesTo(() => screen.getByRole("button", { name: "Check again" }));
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("says the same when the event itself is no longer there, and asks the create route nothing", async () => {
    signIn();
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockRejectedValue(await answered(404, EVENT_GONE));
    fireEvent.click(button);
    expect(await news()).toBe("No layout was made: this event or its room has changed since this page opened. Check again to see it as it is now.");
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("tells the API's limit of requests a minute as such, in its own words, and a press after it makes nothing twice", async () => {
    signIn();
    mocks.post.mockRejectedValueOnce(await answered(429, LIMITED));
    show();
    fireEvent.click(await startButton());
    const said = await news();
    expect(said).toBe("Venviewer has had more requests from here in the last minute than it takes. Try again in a minute: nothing will be made twice.");
    expect(said).not.toMatch(/too many requests|slow down/iu);
    // A refusal made nothing, so nothing is kept, and the press is offered again.
    expect(window.localStorage.getItem(KEY)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });

  it("keeps the layout made when the limit stops its link, and the next press links that one", async () => {
    signIn();
    mocks.linkEventConfiguration.mockRejectedValueOnce(await answered(429, LIMITED));
    show();
    fireEvent.click(await startButton());
    expect(await news()).toBe("Venviewer has had more requests from here in the last minute than it takes. Try again in a minute: nothing will be made twice.");
    expect(keptNow()).toMatchObject({ configurationId: MADE });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(2);
  });

  it("says nothing was made, and no cause it cannot know, when the reads before the ask fail", async () => {
    signIn();
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockRejectedValue(await answered(503, {}));
    fireEvent.click(button);
    // The server answered, with a failure: the connection is not the thing to check.
    expect(await news()).toBe("No layout was made. Try again.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("says no answer came back, and to check the connection, when a read before the ask gets none", async () => {
    signIn();
    show();
    const button = await startButton();
    mocks.getClientHome.mockRejectedValue(await unanswered());
    fireEvent.click(button);
    expect(await news()).toBe("No layout was made: no answer came back. Check the connection, then try again.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("says nothing was made when the create route refuses the ask for another reason, never in the API's words, and keeps nothing", async () => {
    signIn();
    mocks.post.mockRejectedValueOnce(await answered(400, INVALID));
    show();
    fireEvent.click(await startButton());
    const said = await news();
    expect(said).toBe("No layout was made. Try again.");
    expect(said).not.toMatch(/validation|connection/iu);
    // A refusal made nothing, so nothing is kept, and the same press is offered again.
    expect(window.localStorage.getItem(KEY)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });
});

describe("one press makes one layout, wherever it is pressed again", () => {
  it("joins the press under way when the screen is left and opened again, and makes one layout", async () => {
    signIn();
    let land: ((value: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    const first = show();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    first.unmount();
    show();
    const joined = await workingStart();
    expect(joined.getAttribute("aria-disabled")).toBe("true");
    expect(joined.textContent).toBe("Starting the layout…");
    fireEvent.click(joined);
    await act(async () => { land?.({ id: MADE, spaceId: ROOM.id, venueId: VENUE }); await Promise.resolve(); });
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(1);
  });

  it("says the work of a press it joins in a region that was in the page before its words", async () => {
    signIn();
    mocks.post.mockImplementation(() => new Promise(() => undefined));
    const first = show();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    first.unmount();
    // Every change made inside the page from here: a region put in already holding its words has none of its own.
    const changes: MutationRecord[] = [];
    const watch = new MutationObserver((records) => { changes.push(...records); });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    show();
    await workingStart();
    const status = screen.getByRole("status");
    await vi.waitFor(() => { expect(status.textContent).toBe("Starting the layout…"); });
    changes.push(...watch.takeRecords());
    watch.disconnect();
    expect(changes.some((change) => change.target === status || status.contains(change.target)), "the words went in after the region").toBe(true);
  });

  it("ends a press on the screen that shows it last: Check again on another event's screen, then back, opens what it made", async () => {
    signIn();
    mocks.getEventPhaseGraph.mockImplementation((id: string) => Promise.resolve(graph([], id)));
    let land: ((value: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    showFromAddress();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    // Another event's link in the same page; Check again there, which changes the screen's key; then back while the press runs.
    act(() => { page.go?.(`/plan?eventId=${EVENT_2}&space=grand-hall`); });
    fireEvent.click(await screen.findByRole("button", { name: "Check again" }));
    await screen.findByRole("button", { name: "Check again" });
    act(() => { page.go?.(-1); });
    await workingStart();
    await act(async () => { land?.({ id: MADE, spaceId: ROOM.id, venueId: VENUE }); await Promise.resolve(); });
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(1);
  });

  it("ends a press on the screen that shows it last: the same event and room under a second address", async () => {
    signIn();
    let land: ((value: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    showFromAddress();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    act(() => { page.go?.(`/plan?space=grand-hall&eventId=${EVENT}`); });
    await workingStart();
    await act(async () => { land?.({ id: MADE, spaceId: ROOM.id, venueId: VENUE }); await Promise.resolve(); });
    // Opened with the address the screen shows now.
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?space=grand-hall&eventId=${EVENT}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("shows a stop on the screen that shows the press last, never the work for good", async () => {
    signIn();
    let fail: ((reason: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    showFromAddress();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    act(() => { page.go?.(`/plan?space=grand-hall&eventId=${EVENT}`); });
    await workingStart();
    await act(async () => { fail?.(lost()); await Promise.resolve(); });
    expect(await news()).toBe("It is not known whether the layout was made. Try again in a minute: it opens the layout if it was made, rather than making a second.");
    expect(document.querySelector("button[aria-busy='true']")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" }).getAttribute("aria-disabled")).toBe("false");
  });

  it("in a second tab, waits for the first tab's press and opens its layout rather than making a second", async () => {
    shareLocksBetweenTabs();
    signIn();
    let land: ((value: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    // Once linked, the event's own links name the layout made.
    mocks.linkEventConfiguration.mockImplementation(() => {
      mocks.getEventPhaseGraph.mockResolvedValue(graph([MADE]));
      mocks.getConfigSummaries.mockResolvedValue([{ id: MADE, name: "Duncan wedding", spaceId: ROOM.id, venueId: VENUE }]);
      return Promise.resolve({});
    });
    const tab = show();
    // Another tab: the same browser's storage and locks, its own copy of the page's modules and sign-in.
    vi.resetModules();
    const other = await import("../EventLinkedPlannerBootstrap.js");
    (await import("../../../stores/auth-store.js")).useAuthStore.getState().setUser(person);
    const otherTab = render(<MemoryRouter initialEntries={[`/plan?${LINK_SEARCH}`]}><Routes>
      <Route path="/plan" element={<other.EventLinkedPlannerBootstrap eventId={EVENT} spaceSlug="grand-hall" carriedSearch={LINK_SEARCH} />} />
      <Route path="/plan/:config" element={<Destination />} />
    </Routes></MemoryRouter>);

    fireEvent.click(await within(tab.container).findByRole("button", { name: "Start a layout for this event" }));
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    fireEvent.click(await within(otherTab.container).findByRole("button", { name: "Start a layout for this event" }));
    expect((await workingStart(otherTab.container)).textContent).toBe("Starting the layout…");
    await act(async () => { land?.({ id: MADE, spaceId: ROOM.id, venueId: VENUE }); await Promise.resolve(); });

    expect((await within(tab.container).findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect((await within(otherTab.container).findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("gives up waiting for another tab's press after a minute, says one is under way, and makes nothing", async () => {
    locksHeldElsewhere();
    // The minute passes at once: the wait's own limit is the only one of that length on this page.
    const wait = window.setTimeout.bind(window);
    vi.spyOn(window, "setTimeout").mockImplementation(((handler: TimerHandler, ms?: number) => wait(handler, ms === 60_000 ? 0 : ms)) as typeof window.setTimeout);
    signIn();
    show();
    fireEvent.click(await startButton());
    expect(await news()).toBe("A start from a moment ago is still waiting for its answer. Try again in a minute: it will not make a second layout.");
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.getClientHome).not.toHaveBeenCalled();
  });

  it("waits for a start from a moment ago that has had no answer, then settles it without making another", async () => {
    signIn();
    // The page was reloaded while its create was out: the ask is kept with its time, and no answer.
    window.localStorage.setItem(KEY, kept({ before: [PREVIOUS, OLDER], askedAt: Date.now() - 5_000 }));
    show();
    fireEvent.click(await startButton());
    expect(await news()).toBe("A start from a moment ago is still waiting for its answer. Try again in a minute: it will not make a second layout.");
    expect(mocks.post).not.toHaveBeenCalled();
    // A minute on, that ask is no longer waited for: the layout it made is among the person's plans.
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 61_000);
    mocks.getClientHome.mockResolvedValue(home(plan(MADE), plan(PREVIOUS), plan(OLDER, { name: "Burns supper" })));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
  });

  it("takes a clock set back a little as a moment ago, and an hour back as long ago", async () => {
    signIn();
    // An ask stamped a few seconds ahead of the clock (the clock was corrected back since): still waited for.
    window.localStorage.setItem(KEY, kept({ before: [PREVIOUS, OLDER], askedAt: Date.now() + 5_000 }));
    show();
    fireEvent.click(await startButton());
    expect(await news()).toBe("A start from a moment ago is still waiting for its answer. Try again in a minute: it will not make a second layout.");
    // Stamped an hour ahead: not a moment ago, so it is settled from the person's plans at once.
    window.localStorage.setItem(KEY, kept({ before: [PREVIOUS, OLDER], askedAt: Date.now() + 60 * 60_000 }));
    mocks.getClientHome.mockResolvedValue(home(plan(MADE), plan(PREVIOUS), plan(OLDER, { name: "Burns supper" })));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("shows no work under way when a press stopped while its screen showed another event", async () => {
    signIn();
    mocks.getEventPhaseGraph.mockImplementation((id: string) => Promise.resolve(graph([], id)));
    let fail: ((reason: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    showFromAddress();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    act(() => { page.go?.(`/plan?eventId=${EVENT_2}&space=grand-hall`); });
    await startButton();
    await act(async () => { fail?.(lost()); await Promise.resolve(); });
    act(() => { page.go?.(-1); });
    expect(await news()).toBe("It is not known whether the layout was made. Try again in a minute: it opens the layout if it was made, rather than making a second.");
    expect(screen.getByRole("button", { name: "Try again" }).getAttribute("aria-disabled")).toBe("false");
    expect(document.querySelector("button[aria-busy='true']")).toBeNull();
  });

  it("lets a press on another event's screen begin while the first event's press is under way", async () => {
    signIn();
    mocks.getEventPhaseGraph.mockImplementation((id: string) => Promise.resolve(graph([], id)));
    const answers: ((value: unknown) => void)[] = [];
    mocks.post.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    showFromAddress();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    act(() => { page.go?.(`/plan?eventId=${EVENT_2}&space=grand-hall`); });
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(2); });
    await act(async () => {
      answers[0]?.({ id: MADE, spaceId: ROOM.id, venueId: VENUE });
      answers[1]?.({ id: MADE_2, spaceId: ROOM.id, venueId: VENUE });
      await Promise.resolve();
    });
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE_2}?eventId=${EVENT_2}&space=grand-hall`);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT_2, { configurationId: MADE_2, linkType: "source_configuration" });
  });
});

describe("a lost answer never makes a second layout", () => {
  it("keeps the time of an ask whose answer was lost, waits for it for a minute, then opens the layout it made", async () => {
    signIn();
    mocks.post.mockRejectedValueOnce(lost());
    show();
    fireEvent.click(await startButton());
    const said = await news();
    expect(said).toBe("It is not known whether the layout was made. Try again in a minute: it opens the layout if it was made, rather than making a second.");
    // The news reads first: the screen's own ink, a step heavier than the description above it.
    const region = screen.getByRole("alert");
    expect([region.style.color, region.style.fontWeight]).toEqual(["var(--vv-forest)", "600"]);
    // One next step: Try again looks for a linked layout first, so Check again would only repeat part of it.
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    // The API may still be making it: what was asked is kept with the ask's time, as no answer came.
    const asked = keptNow();
    expect(asked).toMatchObject({ name: "Duncan wedding", before: [PREVIOUS, OLDER], configurationId: null });
    expect(typeof (asked as { askedAt?: unknown }).askedAt).toBe("number");
    // A press at once waits for it, and asks for nothing.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => { expect(screen.getByRole("alert").textContent).toMatch(/^A start from a moment ago is still waiting/u); });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    // A minute on it was made: the person's own plans now hold a new one in this room under that name.
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 61_000);
    mocks.getClientHome.mockResolvedValue(home(plan(MADE), plan(PREVIOUS), plan(OLDER, { name: "Burns supper" })));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
  });

  it.each([
    ["a server that failed", 503],
    // The one 4xx that is no refusal, as for the planner's saves (lib/unheard-save): the request may have been carried out.
    ["a request that ran out of time", 408],
  ] as const)("says the same of %s, and makes it once more only when the lost press made nothing", async (_what, status) => {
    signIn();
    mocks.post.mockRejectedValueOnce(await answered(status, {}));
    show();
    fireEvent.click(await startButton());
    expect(await news()).toBe("It is not known whether the layout was made. Try again in a minute: it opens the layout if it was made, rather than making a second.");
    expect(keptNow()).toMatchObject({ name: "Duncan wedding", before: [PREVIOUS, OLDER], configurationId: null });
    // A plan of that name from before the press, one in another room, or one linked to another event, is not the one it made.
    mocks.getClientHome.mockResolvedValue(home(
      plan("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", { space: { id: SALOON.id, name: SALOON.name } }),
      plan("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", { eventId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }),
      plan(PREVIOUS),
      plan(OLDER, { name: "Burns supper" }),
    ));
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 61_000);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(2);
  });

  it("settles a lost press after the page was opened again", async () => {
    signIn();
    window.localStorage.setItem(KEY, kept({}));
    mocks.getClientHome.mockResolvedValue(home(plan(MADE), plan(OLDER, { name: "Burns supper" })));
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it.each([
    ["was lost", (): Promise<ApiError> => Promise.resolve(lost())],
    ["ran out of time", (): Promise<ApiError> => answered(408, {})],
  ] as const)("links the layout made, without making another, when only the link's answer %s", async (_what, why) => {
    signIn();
    mocks.linkEventConfiguration.mockRejectedValueOnce(await why());
    show();
    fireEvent.click(await startButton());
    expect(await news()).toBe(MADE_BEFORE);
    expect(keptNow()).toMatchObject({ configurationId: MADE });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(2);
  });

  it("never takes another person's kept press as its own", async () => {
    signIn();
    window.localStorage.setItem(KEY, kept({ userId: "someone-else", before: [], configurationId: LINKED }));
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
  });
});

// A press can stop before it asks for anything, when an earlier one made the layout or may have. Whoever then read that no
// layout was made would make another by hand, beside the first.
describe("a stop never says that no layout was made when an earlier press made it, or may have", () => {
  const STOPS = [
    ["no answer comes back", (): Promise<ApiError> => unanswered(), MADE_BEFORE, ASKED_BEFORE],
    ["the server fails", (): Promise<ApiError> => answered(503, {}), MADE_BEFORE, ASKED_BEFORE],
    ["the event is no longer there", (): Promise<ApiError> => answered(404, EVENT_GONE), MADE_BEFORE_GONE, ASKED_BEFORE_GONE],
  ] as const;
  /** Each way a press can stop, after one that made the layout and after one that may have. */
  const EACH = STOPS.flatMap(([stop, why, made, asked]) => [
    { stop, why, words: made, earlier: "made the layout", record: { configurationId: MADE } },
    { stop, why, words: asked, earlier: "may have made it", record: { askedAt: Date.now() - 2 * 60_000 } },
  ]);
  /** What is offered after the words: the same press again, or, where the event has changed, Check again, which they name. */
  async function wayOnIs(words: string): Promise<void> {
    if (words === MADE_BEFORE_GONE || words === ASKED_BEFORE_GONE) {
      expect(screen.queryByRole("button", { name: /^(Try again|Start a layout for this event)$/u })).toBeNull();
      await keyboardGoesTo(() => screen.getByRole("button", { name: "Check again" }));
    } else {
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    }
  }

  it.each(EACH)("after a press on this screen that $earlier, when $stop as the next one begins", async ({ why, words, earlier }) => {
    signIn();
    if (earlier === "made the layout") mocks.linkEventConfiguration.mockRejectedValueOnce(lost());
    else mocks.post.mockRejectedValueOnce(lost());
    show();
    expect(await saidAfterPressing(await startButton())).toBe(earlier === "made the layout" ? MADE_BEFORE : ASKED_BEFORE);
    const before = keptNow();
    mocks.getEventPhaseGraph.mockRejectedValue(await why());
    const again = screen.getByRole("button", { name: "Try again" });
    again.focus();
    expect(await saidAfterPressing(again)).toBe(words);
    await wayOnIs(words);
    // Nothing more was asked for, and what the next press will settle it by is still there.
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(keptNow()).toEqual(before);
  });

  it.each(EACH)("after the page was loaded again since a press that $earlier, when $stop as the next one begins", async ({ why, words, record }) => {
    signIn();
    window.localStorage.setItem(KEY, kept(record));
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockRejectedValue(await why());
    button.focus();
    expect(await saidAfterPressing(button)).toBe(words);
    await wayOnIs(words);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.linkEventConfiguration).not.toHaveBeenCalled();
    expect(keptNow()).toMatchObject(record);
  });

  it.each(EACH)("after a press that $earlier, when $stop as the next one looks for a linked layout", async ({ why, words, record }) => {
    signIn();
    window.localStorage.setItem(KEY, kept(record));
    show();
    const button = await startButton();
    // The press reads the event and its room; then its second look at the event stops it.
    mocks.getEventPhaseGraph.mockResolvedValueOnce(graph()).mockRejectedValue(await why());
    button.focus();
    expect(await saidAfterPressing(button)).toBe(words);
    await wayOnIs(words);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.linkEventConfiguration).not.toHaveBeenCalled();
    expect(keptNow()).toMatchObject(record);
  });

  it("when the person's own plans, which would settle an earlier press, cannot be read", async () => {
    signIn();
    window.localStorage.setItem(KEY, kept({ askedAt: Date.now() - 2 * 60_000 }));
    mocks.getClientHome.mockRejectedValue(await unanswered());
    show();
    expect(await saidAfterPressing(await startButton())).toBe(ASKED_BEFORE);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it.each([
    ["the event has another venue's rooms", { ...venue, id: OTHER_VENUE }],
    ["the room is gone from its venue", { ...venue, spaces: venue.spaces.filter((room) => room.id !== ROOM.id) }],
    // The address names a room by its short name, which another room can be given.
    ["another room has the room's address", { ...venue, spaces: [{ ...venue.spaces[1], id: "abababab-abab-4bab-8bab-abababababab" }] }],
  ])("when %s", async (_what, now) => {
    signIn();
    show();
    const button = await startButton();
    mocks.getVenue.mockResolvedValue(now);
    // Nothing kept: nothing was made, here or before.
    button.focus();
    expect(await saidAfterPressing(button)).toBe(NONE_GONE);
    await keyboardGoesTo(() => screen.getByRole("button", { name: "Check again" }));
    for (const [record, words] of [[{ configurationId: MADE }, MADE_BEFORE_GONE], [{ askedAt: Date.now() - 2 * 60_000 }, ASKED_BEFORE_GONE]] as const) {
      cleanup();
      window.localStorage.setItem(KEY, kept(record));
      mocks.getVenue.mockResolvedValue(venue);
      show();
      const start = await startButton();
      mocks.getVenue.mockResolvedValue(now);
      start.focus();
      expect(await saidAfterPressing(start)).toBe(words);
      await wayOnIs(words);
    }
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.linkEventConfiguration).not.toHaveBeenCalled();
  });

  it.each([
    ["for another room of the same event", (): void => { window.localStorage.setItem(`venviewer.eventLayoutStart.${EVENT}.${SALOON.id}`, kept({ configurationId: MADE })); }],
    ["for another event in the same room", (): void => { window.localStorage.setItem(`venviewer.eventLayoutStart.${EVENT_2}.${ROOM.id}`, kept({ configurationId: MADE })); }],
    ["by another person", (): void => { window.localStorage.setItem(KEY, kept({ userId: "someone-else", configurationId: MADE })); }],
    ["more than a day ago", (): void => { window.localStorage.setItem(KEY, kept({ since: Date.now() - DAY_MS - 60_000, configurationId: MADE })); }],
  ])("but a press made %s changes nothing: no layout was made", async (_whose, keep) => {
    signIn();
    keep();
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockRejectedValue(await unanswered());
    expect(await saidAfterPressing(button)).toBe(NONE_UNREACHED);
  });

  // Another tab can settle a press this screen has spoken of, and forget it: what this screen said of it stands.
  it.each([
    ["made", mocks.linkEventConfiguration, MADE_BEFORE],
    ["may have been made", mocks.post, ASKED_BEFORE],
  ] as const)("nor once another tab has settled the press this screen said %s, and Try again then opens what that tab linked", async (_what, request, words) => {
    signIn();
    request.mockRejectedValueOnce(lost());
    show();
    expect(await saidAfterPressing(await startButton())).toBe(words);
    window.localStorage.removeItem(KEY);
    mocks.getEventPhaseGraph.mockRejectedValue(await unanswered());
    expect(await saidAfterPressing(screen.getByRole("button", { name: "Try again" }))).toBe(words);
    mocks.getEventPhaseGraph.mockResolvedValue(graph([MADE]));
    mocks.getConfigSummaries.mockResolvedValue([{ id: MADE, name: "Duncan wedding", spaceId: ROOM.id, venueId: VENUE }]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["was kept as this one began", 0, { configurationId: MADE }, MADE_BEFORE],
    ["was kept as this one began", 0, { askedAt: Date.now() - 2 * 60_000 }, ASKED_BEFORE],
    ["asked while this one read the event", 1, { askedAt: Date.now() - 2 * 60_000 }, ASKED_BEFORE],
  ] as const)("nor when another tab's press, which %s, is settled and forgotten before this one stops", async (_when, stopsAt, record, words) => {
    signIn();
    show();
    const button = await startButton();
    const reads: { answer: (value: unknown) => void; fail: (reason: unknown) => void }[] = [];
    mocks.getEventPhaseGraph.mockImplementation(() => new Promise((answer, fail) => { reads.push({ answer, fail }); }));
    if (stopsAt === 0) window.localStorage.setItem(KEY, kept(record));
    fireEvent.click(button);
    await vi.waitFor(() => { expect(reads).toHaveLength(1); });
    if (stopsAt === 1) {
      window.localStorage.setItem(KEY, kept(record));
      await act(async () => { reads[0]?.answer(graph()); await Promise.resolve(); });
      await vi.waitFor(() => { expect(reads).toHaveLength(2); });
    }
    window.localStorage.removeItem(KEY);
    await act(async () => { reads[stopsAt]?.fail(lost()); await Promise.resolve(); });
    expect(await news()).toBe(words);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("nor when another tab's press asks for the layout while this one reads the event, and is still out when this one stops", async () => {
    signIn();
    show();
    const button = await startButton();
    let fail: ((reason: unknown) => void) | undefined;
    mocks.getEventPhaseGraph.mockImplementationOnce(() => new Promise((_answer, reject) => { fail = reject; }));
    fireEvent.click(button);
    await vi.waitFor(() => { expect(fail).toBeDefined(); });
    window.localStorage.setItem(KEY, kept({ askedAt: Date.now() }));
    await act(async () => { fail?.(lost()); await Promise.resolve(); });
    expect(await news()).toBe(ASKED_BEFORE);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  // The other tab's press had asked for nothing yet when this one began, and was done with, and forgotten, before this one
  // could read: that there was one to wait for is all this tab has seen of it.
  it("nor when it waited for another tab's press, which made the layout, and then cannot read what that came to", async () => {
    const waiting = shareLocksBetweenTabs();
    signIn();
    const tab = show();
    vi.resetModules();
    const other = await import("../EventLinkedPlannerBootstrap.js");
    (await import("../../../stores/auth-store.js")).useAuthStore.getState().setUser(person);
    const otherTab = render(<MemoryRouter initialEntries={[`/plan?${LINK_SEARCH}`]}><Routes>
      <Route path="/plan" element={<other.EventLinkedPlannerBootstrap eventId={EVENT} spaceSlug="grand-hall" carriedSearch={LINK_SEARCH} />} />
      <Route path="/plan/:config" element={<Destination />} />
    </Routes></MemoryRouter>);
    const button = await within(tab.container).findByRole("button", { name: "Start a layout for this event" });
    const otherButton = await within(otherTab.container).findByRole("button", { name: "Start a layout for this event" });
    // The first tab's press is held where it looks at its person's plans, before it asks for the layout.
    let land: ((value: unknown) => void) | undefined;
    mocks.getClientHome.mockImplementationOnce(() => new Promise((resolve) => { land = resolve; }));
    fireEvent.click(button);
    await vi.waitFor(() => { expect(land).toBeDefined(); });
    expect(keptNow()).toBeNull();
    fireEvent.click(otherButton);
    await vi.waitFor(() => { expect(waiting()).toBe(1); });
    mocks.getEventPhaseGraph.mockRejectedValue(lost());
    await act(async () => { land?.(home()); await Promise.resolve(); });
    expect((await within(tab.container).findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(await news(otherTab.container)).toBe(ASKED_BEFORE);
    // Its next press opens the layout that tab made.
    mocks.getEventPhaseGraph.mockResolvedValue(graph([MADE]));
    mocks.getConfigSummaries.mockResolvedValue([{ id: MADE, name: "Duncan wedding", spaceId: ROOM.id, venueId: VENUE }]);
    fireEvent.click(within(otherTab.container).getByRole("button", { name: "Try again" }));
    expect((await within(otherTab.container).findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it("but says nothing of it to someone who signed out as the press read the event, and is back in the same tab", async () => {
    signIn();
    window.localStorage.setItem(KEY, kept({ configurationId: MADE }));
    show();
    const button = await startButton();
    let fail: ((reason: unknown) => void) | undefined;
    mocks.getEventPhaseGraph.mockImplementationOnce(() => new Promise((_answer, reject) => { fail = reject; }));
    fireEvent.click(button);
    await vi.waitFor(() => { expect(fail).toBeDefined(); });
    // Signing out took what was kept: the next press would make another layout, so nothing is promised of this one.
    act(() => { forgetEventLayoutStartsOf(person.id); });
    act(() => { useAuthStore.getState().logout(); });
    act(() => { signIn(); });
    await workingStart();
    await act(async () => { fail?.(lost()); await Promise.resolve(); });
    await vi.waitFor(() => { expect(document.querySelector("button[aria-busy='true']")).toBeNull(); });
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(await startButton()).toBeTruthy();
  });
});

describe("a layout linked by a colleague while this person's own was not", () => {
  it.each([
    ["had no answer to its link", (): void => { mocks.linkEventConfiguration.mockRejectedValueOnce(lost()); }, MADE_BEFORE],
    ["was stopped at its link by the limit of requests", (): void => { mocks.linkEventConfiguration.mockRejectedValueOnce(new ApiError(429, LIMITED.error, LIMITED.code)); },
      "Venviewer has had more requests from here in the last minute than it takes. Try again in a minute: nothing will be made twice."],
  ])("is opened by the next press, which links no second one beside it, when the first press %s", async (_how, stopTheLink, words) => {
    signIn();
    stopTheLink();
    show();
    expect(await saidAfterPressing(await startButton())).toBe(words);
    expect(keptNow()).toMatchObject({ configurationId: MADE });
    mocks.getEventPhaseGraph.mockResolvedValue(graph([LINKED]));
    mocks.getConfigSummaries.mockResolvedValue([{ id: LINKED, name: "Colleague's layout", spaceId: ROOM.id, venueId: VENUE }]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${LINKED}?${LINK_SEARCH}`);
    // The one link asked for was the first press's own, and what was kept of it is done with.
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("is offered beside it when both are linked", async () => {
    signIn();
    window.localStorage.setItem(KEY, kept({ configurationId: MADE }));
    show();
    const button = await startButton();
    mocks.getEventPhaseGraph.mockResolvedValue(graph([MADE, LINKED]));
    mocks.getConfigSummaries.mockResolvedValue([
      { id: MADE, name: "Duncan wedding", spaceId: ROOM.id, venueId: VENUE },
      { id: LINKED, name: "Colleague's layout", spaceId: ROOM.id, venueId: VENUE },
    ]);
    fireEvent.click(button);
    expect(await screen.findByRole("heading", { name: "Choose a saved layout" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Open / }).map((one) => one.getAttribute("aria-label"))).toEqual(["Open Duncan wedding", "Open Colleague's layout"]);
    expect(mocks.linkEventConfiguration).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });
});

describe("what is kept on this device, and for how long", () => {
  it("uses a press kept within its day, and not one kept longer", async () => {
    signIn();
    show();
    const button = await startButton();
    // Kept 23 hours ago, with the layout it made: linked, and nothing made.
    window.localStorage.setItem(KEY, kept({ since: Date.now() - 23 * 60 * 60_000, configurationId: LINKED }));
    fireEvent.click(button);
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${LINKED}?${LINK_SEARCH}`);
    expect(mocks.post).not.toHaveBeenCalled();
    cleanup();
    // Kept 25 hours ago: not used. A layout is made afresh, and the old one is not linked.
    window.localStorage.setItem(KEY, kept({ since: Date.now() - DAY_MS - 60 * 60_000, configurationId: LINKED_2 }));
    mocks.linkEventConfiguration.mockClear();
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
  });

  it("keeps a press when its person's session only runs out, and links the layout it made once they are back", async () => {
    signIn();
    let land: ((value: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    const screenThen = show();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    // Nobody pressed Sign out: the session ended by itself, and the answer came after.
    act(() => { useAuthStore.getState().logout(); });
    await act(async () => { land?.({ id: MADE, spaceId: ROOM.id, venueId: VENUE }); await Promise.resolve(); });
    await vi.waitFor(() => { expect(keptNow()).toMatchObject({ configurationId: MADE, askedAt: null }); });
    expect(mocks.linkEventConfiguration).not.toHaveBeenCalled();
    screenThen.unmount();
    signIn();
    show();
    fireEvent.click(await startButton());
    expect((await screen.findByTestId("opened")).textContent).toBe(`/plan/${MADE}?${LINK_SEARCH}`);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.linkEventConfiguration).toHaveBeenCalledWith(EVENT, { configurationId: MADE, linkType: "source_configuration" });
  });
});

// Signing out takes the person's kept starts off the device (components/auth/sign-out-layouts.tsx, through
// lib/event-layout-starts): a press they left under way must not put its own back when its answer comes.
describe("a press whose person signs out", () => {
  /** Sign out, as every way out of the app does it: what is kept goes first, then, a moment later, the account. */
  const takeWhatIsKept = (): void => { act(() => { forgetEventLayoutStartsOf(person.id); }); };
  const accountGoes = (): void => { act(() => { useAuthStore.getState().logout(); }); };

  it.each([
    ["comes", (land: (value: unknown) => void): void => { land({ id: MADE, spaceId: ROOM.id, venueId: VENUE }); }],
    ["names another room, and comes", (land: (value: unknown) => void): void => { land({ id: MADE, spaceId: SALOON.id, venueId: VENUE }); }],
  ] as const)("keeps nothing on the device and links nothing when the answer %s after that", async (_how, answer) => {
    signIn();
    let land: ((value: unknown) => void) | undefined;
    mocks.post.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    show();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(mocks.post).toHaveBeenCalledTimes(1); });
    expect(keptNow()).not.toBeNull();
    takeWhatIsKept();
    // Before the account itself has gone, which waits for the device's alerts, and after it.
    await act(async () => { if (land !== undefined) answer(land); await new Promise((done) => { setTimeout(done, 20); }); });
    expect(window.localStorage.getItem(KEY)).toBeNull();
    accountGoes();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(mocks.linkEventConfiguration).not.toHaveBeenCalled();
  });

  it("asks for no layout when the reads before it end after that, and keeps nothing", async () => {
    signIn();
    let read: ((value: unknown) => void) | undefined;
    mocks.getClientHome.mockImplementation(() => new Promise((resolve) => { read = resolve; }));
    show();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(read).toBeDefined(); });
    takeWhatIsKept();
    await act(async () => { read?.(home(plan(PREVIOUS))); await new Promise((done) => { setTimeout(done, 20); }); });
    expect(mocks.post).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  // A stop's words say what the next press will do ("it opens the layout if it was made"), and it can do that only from
  // what was kept.
  it.each([
    ["its answer is lost", mocks.post, (_land: (value: unknown) => void, fail: (reason: unknown) => void): void => { fail(lost()); }],
    ["its answer names another room", mocks.post, (land: (value: unknown) => void): void => { land({ id: MADE, spaceId: SALOON.id, venueId: VENUE }); }],
    ["the link's answer is lost", mocks.linkEventConfiguration, (_land: (value: unknown) => void, fail: (reason: unknown) => void): void => { fail(lost()); }],
  ] as const)("promises nothing about its layout when %s and they are back in the same tab: what would have settled it has gone", async (_how, request, answer) => {
    signIn();
    let land: ((value: unknown) => void) | undefined;
    let fail: ((reason: unknown) => void) | undefined;
    request.mockImplementation(() => new Promise((resolve, reject) => { land = resolve; fail = reject; }));
    show();
    fireEvent.click(await startButton());
    await vi.waitFor(() => { expect(request).toHaveBeenCalledTimes(1); });
    takeWhatIsKept();
    accountGoes();
    // The same person signs in again while the request is still out: the screen shows it at work.
    act(() => { signIn(); });
    await workingStart();
    await act(async () => { if (land !== undefined && fail !== undefined) answer(land, fail); await Promise.resolve(); });
    await vi.waitFor(() => { expect(document.querySelector("button[aria-busy='true']")).toBeNull(); });
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(await startButton()).toBeTruthy();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });
});
