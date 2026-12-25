import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { persistAnonymousPlannerDraft, plannerDraftKeyFor } from "../../lib/anonymous-planner-draft.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { STILL_HERE_MS, placedObjectToEditor, useEditorStore } from "../editor-store.js";

vi.mock("../../observability/failure-reports.js", () => ({ reportFailure: vi.fn() }));
vi.mock("../../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));

// ---------------------------------------------------------------------------
// The address of a plan that was saved in Trades Hall Studio (T-1089).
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
  /** Whether the plan is a visitor's; by the route it is read through where a case does not say. */
  let visitors: boolean | undefined;
  let saveAnswer: () => Response;
  let studio: (signal: AbortSignal | undefined) => Promise<Response>;

  beforeEach(() => {
    localStorage.clear();
    [asked, left].forEach((list) => { list.length = 0; });
    openIn = "studio";
    visitors = undefined;
    saveAnswer = () => new Response("{\"error\":\"Something went wrong.\"}", { status: 500, headers: { "content-type": "application/json" } });
    window.history.replaceState(null, "", `/plan/${PLAN}`);
    studio = () => Promise.resolve(json({ studio: "open" }));
    store().reset();
    // What the page has to say of another layout outlives a reset, as it does a change of layout.
    useEditorStore.setState({ leftBehind: null });
    useAuthStore.getState().setUser(ME);
    vi.spyOn(window.location, "replace").mockImplementation((address) => { left.push(String(address)); });
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      const { pathname } = new URL(url, "https://api.test");
      asked.push(pathname);
      if (pathname.startsWith("/studio/")) return studio(init?.signal ?? undefined);
      if (init?.method === "POST") return Promise.resolve(saveAnswer());
      return Promise.resolve(json({ data: {
        id: PLAN, spaceId: ROOM, venueId: VENUE, userId: ME.id, name: "A dinner", isPublicPreview: visitors ?? pathname.startsWith("/public/"), revision: 4, objects: [], ...(openIn === undefined ? {} : { openIn }),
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

  /** Opens the plan, which leads on: the page is given up at once, and the load waits to be gone with it. */
  async function leadsOn(signedIn = true): Promise<void> {
    void store().loadConfiguration(PLAN, signedIn);
    await vi.waitFor(() => { expect(left).toEqual([STUDIO]); });
  }

  it.each([["signed in", true], ["by its link", false]] as const)("%s: leads on to Studio, and does not draw the room first", async (_who, signedIn) => {
    if (!signedIn) useAuthStore.getState().setUser(null);
    await leadsOn(signedIn);
    expect(store()).toMatchObject({ configId: null, isLoading: true, error: null });
  });

  it("the browser kept this page, as when the person is asked about words not sent and stays: the plan opens here", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const opening = store().loadConfiguration(PLAN, true);
    await vi.waitFor(() => { expect(left).toEqual([STUDIO]); });
    await vi.advanceTimersByTimeAsync(STILL_HERE_MS - 100);
    expect(store()).toMatchObject({ configId: null, isLoading: true });
    await vi.advanceTimersByTimeAsync(200);
    await opening;
    expect(left).toEqual([STUDIO]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false });
  });

  it("they went to another page while it was asked: the late answer takes nobody away from there", async () => {
    let answer: (response: Response) => void = () => undefined;
    studio = () => new Promise((resolve) => { answer = resolve; });
    const opening = store().loadConfiguration(PLAN, true);
    await vi.waitFor(() => { expect(asked).toContain("/studio/state.json"); });
    window.history.pushState(null, "", "/my-events/one");
    answer(json({ studio: "open" }));
    await opening;
    expect(left).toEqual([]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false });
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

  it("their own work that this planner kept on this device opens here, and Studio is not even asked after", async () => {
    const table = placedObjectToEditor({
      id: "00000000-0000-4000-8000-000000000001", configurationId: PLAN, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
      positionX: "1", positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: {},
    });
    expect(persistAnonymousPlannerDraft({
      configId: PLAN, spaceId: ROOM, venueId: VENUE, configRevision: 4, isPublicPreview: false, objects: [table], baseObjects: [], isDirty: true, ownerUserId: ME.id,
    })).toBe(true);
    await store().loadConfiguration(PLAN, true);
    expect([left, asked.filter((address) => address.startsWith("/studio/"))]).toEqual([[], []]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false, isDirty: true, objects: [{ id: table.id }] });
  });

  describe("work kept here from before the newest version", () => {
    const mine = placedObjectToEditor({
      id: "00000000-0000-4000-8000-000000000001", configurationId: PLAN, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
      positionX: "1", positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: {},
    });
    beforeEach(() => {
      expect(persistAnonymousPlannerDraft({
        configId: PLAN, spaceId: ROOM, venueId: VENUE, configRevision: 3, isPublicPreview: false, objects: [mine], baseObjects: [], isDirty: true, ownerUserId: ME.id,
      })).toBe(true);
    });

    it("Studio saved that version: the choice says so, as theirs can no longer go over it", async () => {
      await store().loadConfiguration(PLAN, true);
      expect(left).toEqual([]);
      expect(store()).toMatchObject({ configId: PLAN, objects: [{ id: mine.id }], saveConflict: { currentRevision: 4, savedInStudio: true } });
    });

    it("this planner saved it: the choice is between two that can both be kept, until Studio saves one", async () => {
      openIn = undefined;
      await store().loadConfiguration(PLAN, true);
      expect(store().saveConflict).toMatchObject({ currentRevision: 4 });
      expect(store().saveConflict?.savedInStudio).toBeUndefined();

      const newest = { id: PLAN, spaceId: ROOM, venueId: VENUE, userId: ME.id, name: "A dinner", isPublicPreview: false, revision: 5, objects: [], openIn: "studio" as const };
      expect(store().adoptServerConfiguration(newest)).toEqual({ status: "held" });
      expect(store().saveConflict).toMatchObject({ currentRevision: 5, savedInStudio: true });
      // What moves it on again keeps what is known: no plan comes back from there.
      expect(store().adoptServerConfiguration({ ...newest, revision: 6, openIn: undefined })).toEqual({ status: "held" });
      expect(store().saveConflict).toMatchObject({ currentRevision: 6, savedInStudio: true });
    });

    it("Studio saved over it since the choice was put, and nothing told this page: a refused Keep mine makes it known", async () => {
      openIn = undefined;
      await store().loadConfiguration(PLAN, true);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      saveAnswer = () => new Response(JSON.stringify({ error: "This plan was last saved in the new planner. Open it there to change it.", code: "PLAN_FORMAT_NEWER" }), { status: 409, headers: { "content-type": "application/json" } });
      expect(await store().keepMine(true)).toBe(false);
      expect(store()).toMatchObject({ saveErrorCode: "PLAN_FORMAT_NEWER", isDirty: true, objects: [{}], saveConflict: { savedInStudio: true } });
    });
  });

  it("what stood in its place and cannot be read is taken away, as before, and holds nobody here", async () => {
    localStorage.setItem(plannerDraftKeyFor(PLAN, ME.id), "{}");
    await leadsOn();
    expect(localStorage.getItem(plannerDraftKeyFor(PLAN, ME.id))).toBeNull();
  });

  it.each([
    ["while nobody can say yet who is here", { accessStatus: "checking", isLoading: true }],
    ["when who is here could not be checked", { accessStatus: "error", isLoading: false }],
    ["while an account waits to be let in", { accessStatus: "pending", isLoading: false }],
  ] as const)("anybody's work on this device keeps the plan here %s", async (_when, access) => {
    // As the bridge asks it: only that it is there.
    localStorage.setItem(plannerDraftKeyFor(PLAN, "someone-else"), "{}");
    useAuthStore.setState({ user: null, isAuthenticated: false, ...access });
    await store().loadConfiguration(PLAN, false);
    expect([left, asked.some((address) => address.startsWith("/studio/"))]).toEqual([[], false]);
    expect(store()).toMatchObject({ configId: PLAN, isLoading: false });
  });

  describe("nobody's work, kept from before they signed in", () => {
    const table = placedObjectToEditor({
      id: "00000000-0000-4000-8000-000000000001", configurationId: PLAN, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
      positionX: "1", positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: {},
    });
    beforeEach(() => {
      expect(persistAnonymousPlannerDraft({
        configId: PLAN, spaceId: ROOM, venueId: VENUE, configRevision: 4, isPublicPreview: true, objects: [table], baseObjects: [], isDirty: true, ownerUserId: null,
      })).toBe(true);
    });

    it("on a visitor's plan opens here", async () => {
      visitors = true;
      await store().loadConfiguration(PLAN, true);
      expect([left, asked.some((address) => address.startsWith("/studio/"))]).toEqual([[], false]);
      expect(store()).toMatchObject({ configId: PLAN, isLoading: false, isDirty: true, objects: [{ id: table.id }] });
    });

    it("on a plan that is somebody's now holds nobody back: this planner would open it without that work", async () => {
      visitors = false;
      await leadsOn();
      expect(localStorage.getItem(plannerDraftKeyFor(PLAN, null))).not.toBeNull();
    });
  });

  it("another account's work, and this person's on another plan, hold nobody back", async () => {
    localStorage.setItem(plannerDraftKeyFor(PLAN, "someone-else"), "{}");
    localStorage.setItem(plannerDraftKeyFor(ANOTHER_PLAN, ME.id), "{}");
    await leadsOn();
  });

  it.each([["waits on this device", true], ["was lost on the way", false]] as const)("another layout's work %s: the plan opens here, where they are told of it", async (_what, kept) => {
    // A table was moved there, and no save of it lands.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const full = kept ? null : vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const table = placedObjectToEditor({
      id: "00000000-0000-4000-8000-000000000001", configurationId: ANOTHER_PLAN, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
      positionX: "1", positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: {},
    });
    useEditorStore.setState({
      configId: ANOTHER_PLAN, spaceId: ROOM, venueId: VENUE, configRevision: 4, isPublicPreview: false, objects: [table], baseObjects: [table], isDirty: false, isSaving: false,
      saveError: null, saveConflict: null, leftBehind: null, history: { past: [], future: [] },
    });
    store().updateObject(table.id, { positionX: 5 });

    await store().loadConfiguration(PLAN, true);
    expect(left).toEqual([]);
    expect(store()).toMatchObject({ configId: PLAN, leftBehind: { configId: ANOTHER_PLAN, kept } });
    full?.mockRestore();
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
