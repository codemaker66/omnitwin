import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plannerDraftKeyFor } from "../../lib/anonymous-planner-draft.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { placedObjectToEditor, useEditorStore } from "../editor-store.js";

vi.mock("../../observability/failure-reports.js", () => ({ reportFailure: vi.fn() }));
vi.mock("../../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));

// ---------------------------------------------------------------------------
// The address of a plan that was saved in Trades Hall Studio (T-1044).
//
// Every link to a plan names this planner. One that Studio saved opens there,
// but for the person whose unsent work this planner still keeps: led on, they
// could never read it again. Only the network is replaced, so an answer is
// read as a page reads it.
// ---------------------------------------------------------------------------

const PLAN = "00000000-0000-4000-8000-00000000c0f1";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
const ROOM = "00000000-0000-4000-8000-000000000051";
const ME: AuthUser = { id: "user-planner", email: "planner@example.test", role: "planner", platformRole: "none", venueId: null, name: "Test planner" };
const STUDIO = `/studio/index.html?plan=${PLAN}`;
const ANOTHER_PLAN = "00000000-0000-4000-8000-00000000c0f2";

const store = () => useEditorStore.getState();
const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { "content-type": "application/json; charset=utf-8" } });
/** What the site answers for an address it has no file at: this app's own page. */
const thisApp = (): Response => new Response("<!doctype html><title>Venviewer</title>", { headers: { "content-type": "text/html; charset=utf-8" } });

describe("a plan at its address, saved in Studio or not", () => {
  const asked: string[] = [];
  const left: string[] = [];
  let openIn: string | undefined;
  let studio: (signal: AbortSignal | undefined) => Promise<Response>;

  beforeEach(() => {
    localStorage.clear();
    [asked, left].forEach((list) => { list.length = 0; });
    openIn = "studio";
    studio = () => Promise.resolve(json({ studio: "open" }));
    store().reset();
    useAuthStore.getState().setUser(ME);
    vi.spyOn(window.location, "replace").mockImplementation((address) => { left.push(String(address)); });
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      const { pathname } = new URL(url, "https://api.test");
      asked.push(pathname);
      if (pathname.startsWith("/studio/")) return studio(init?.signal ?? undefined);
      if (init?.method === "POST") return Promise.resolve(new Response("{\"error\":\"Something went wrong.\"}", { status: 500, headers: { "content-type": "application/json" } }));
      return Promise.resolve(json({ data: {
        id: PLAN, spaceId: ROOM, venueId: VENUE, userId: ME.id, name: "A dinner", isPublicPreview: pathname.startsWith("/public/"), revision: 4, objects: [], ...(openIn === undefined ? {} : { openIn }),
      } }));
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useAuthStore.getState().setUser(null);
    store().reset();
  });

  it.each([["signed in", true], ["by its link", false]] as const)("%s: leads on to Studio, and draws nothing here first", async (_who, signedIn) => {
    if (!signedIn) useAuthStore.getState().setUser(null);
    await store().loadConfiguration(PLAN, signedIn);
    expect(left).toEqual([STUDIO]);
    expect(store()).toMatchObject({ configId: null, isLoading: true, error: null });
  });

  it("a plan of this planner's opens here, and Studio is not even asked after", async () => {
    openIn = undefined;
    await store().loadConfiguration(PLAN, true);
    expect([left, asked.filter((address) => address.startsWith("/studio/"))]).toEqual([[], []]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false });
  });

  it("a word this planner does not know is no reason to go anywhere", async () => {
    openIn = "somewhere-else";
    await store().loadConfiguration(PLAN, true);
    expect(left).toEqual([]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false });
  });

  it.each([
    ["the site has no such file and answers with this app", () => Promise.resolve(thisApp())],
    ["it says something else", () => Promise.resolve(json({ studio: "closed" }))],
    ["the file is gone", () => Promise.resolve(new Response("", { status: 404 }))],
    ["the connection goes", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("Studio is not open: %s, and the plan opens here", async (_how, answer) => {
    studio = answer;
    await store().loadConfiguration(PLAN, true);
    expect(left).toEqual([]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false });
  });

  it("no answer about Studio in three seconds is a no", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    studio = () => new Promise(() => undefined);
    const opening = store().loadConfiguration(PLAN, true);
    await vi.advanceTimersByTimeAsync(2_900);
    expect([asked.at(-1), store().isLoading, left]).toEqual(["/studio/state.json", true, []]);
    await vi.advanceTimersByTimeAsync(200);
    await opening;
    expect([left, store().configId]).toEqual([[], PLAN]);
  });

  it.each([
    ["their own", ME.id, true],
    ["nobody's, from before they signed in", null, true],
    ["another account's, while nobody can say yet who is here", "someone-else", false],
  ] as const)("work kept on this device keeps the plan here: %s", async (_whose, owner, known) => {
    // As the bridge asks it: only that it is there, and not whether this planner can still read it.
    localStorage.setItem(plannerDraftKeyFor(PLAN, owner), "{}");
    if (!known) useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true });
    await store().loadConfiguration(PLAN, known);
    expect([left, asked.some((address) => address.startsWith("/studio/"))]).toEqual([[], false]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false });
  });

  it("another account's work, and this person's on another plan, hold nobody back", async () => {
    localStorage.setItem(plannerDraftKeyFor(PLAN, "someone-else"), "{}");
    localStorage.setItem(plannerDraftKeyFor(ANOTHER_PLAN, ME.id), "{}");
    await store().loadConfiguration(PLAN, true);
    expect(left).toEqual([STUDIO]);
  });

  /** This page has a layout open with a table that was moved, no save of it lands, and the device keeps nothing. */
  function openWithWorkNowhereElse(configId: string): void {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const table = placedObjectToEditor({
      id: "00000000-0000-4000-8000-000000000001", configurationId: configId, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
      positionX: "1", positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: {},
    });
    useEditorStore.setState({
      configId, spaceId: ROOM, venueId: VENUE, configRevision: 4, isPublicPreview: false, objects: [table], baseObjects: [table], isDirty: false, isSaving: false,
      saveError: null, saveConflict: null, leftBehind: null, history: { past: [], future: [] },
    });
    store().updateObject(table.id, { positionX: 5 });
  }

  it("work that only this page has on the plan keeps it here", async () => {
    openWithWorkNowhereElse(PLAN);
    await store().loadConfiguration(PLAN, true);
    expect([left, asked.some((address) => address.startsWith("/studio/"))]).toEqual([[], false]);
    expect(store()).toMatchObject({ configId: PLAN, isDirty: true });
    expect(store().objects[0]?.positionX).toBe(5);
  });

  it("another layout's work was lost on the way: the plan opens here, where they are told of it", async () => {
    openWithWorkNowhereElse(ANOTHER_PLAN);
    await store().loadConfiguration(PLAN, true);
    expect(left).toEqual([]);
    expect(store()).toMatchObject({ configId: PLAN, leftBehind: { configId: ANOTHER_PLAN, kept: false } });
  });

  it("another plan was asked for meanwhile: the late answer leads nobody away from it", async () => {
    let answer: (response: Response) => void = () => undefined;
    studio = () => new Promise((resolve) => { answer = resolve; });
    const first = store().loadConfiguration(PLAN, true);
    await vi.waitFor(() => { expect(asked).toContain("/studio/state.json"); });
    openIn = undefined;
    await store().loadConfiguration(PLAN, true);
    answer(json({ studio: "open" }));
    await first;
    expect(left).toEqual([]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false });
  });
});
