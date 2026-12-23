import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlacedObject } from "../../api/configurations.js";
import { plannerDraftKeyFor } from "../../lib/anonymous-planner-draft.js";
import { slateSaveState } from "../../lib/editor-save-status.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { placedObjectToEditor, useEditorStore, type EditorObject } from "../editor-store.js";

vi.mock("../../observability/failure-reports.js", () => ({ reportFailure: vi.fn() }));
vi.mock("../../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));

// ---------------------------------------------------------------------------
// A plan last saved in the new planner, met by this one (T-926).
//
// The API refuses to save such a plan from here: 409 PLAN_FORMAT_NEWER, with
// a sentence that says where to change it. This planner was built before the
// code existed and has no words of its own for it, so what it does with a
// refusal it does not know is what a person gets. Held here: they read the
// server's sentence, their work stays in the tab and on the device, and they
// are not offered "Keep mine", which would send the same save again.
//
// Only the network is replaced, so the answer is read as a page reads it.
// ---------------------------------------------------------------------------

/** The API's answer, in its own bytes (docs/engineering/studio-bridge.md 8.1). */
const REFUSED = "{\"error\":\"This plan was last saved in the new planner. Open it there to change it.\",\"code\":\"PLAN_FORMAT_NEWER\"}";
const SENTENCE = "This plan was last saved in the new planner. Open it there to change it.";
/** For comparison, the refusal this planner knows: somebody else saved a newer version. */
const CONFLICT = JSON.stringify({
  error: "Layout changed on the server. Reload before saving again.", code: "REVISION_CONFLICT",
  details: { expectedRevision: 2, currentRevision: 3, changedBy: null, changedAt: null },
});

const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const ASSET = "9a6c1f3e-0000-4000-8000-0000000000aa";
const TABLE = "00000000-0000-4000-8000-000000000001";
const ME: AuthUser = { id: "user-planner", email: "planner@example.test", role: "planner", platformRole: "none", venueId: null, name: "Test planner" };

const wire = (positionX: number): PlacedObject => ({
  id: TABLE, configurationId: CONFIG, assetDefinitionId: ASSET,
  positionX: String(positionX), positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0,
  metadata: { displayLabel: "Table 1" },
});

const store = () => useEditorStore.getState();
/** The table as this device keeps it for a page that is opened again. */
const keptX = (owner: string | null): number | undefined => {
  const draft = JSON.parse(localStorage.getItem(plannerDraftKeyFor(CONFIG, owner)) ?? "null") as { readonly objects: readonly EditorObject[] } | null;
  return draft?.objects.find((object) => object.id === TABLE)?.positionX;
};
/** The ways forward the planner's save line offers, by their names. */
function offered(): readonly string[] {
  const { saveConflict, ...state } = store();
  const line = slateSaveState({
    ...state, hasLayout: true, guest: state.isPublicPreview,
    conflict: saveConflict === null ? null
      : { changedByName: saveConflict.changedBy?.name ?? null, byYou: saveConflict.byYou, changedAt: saveConflict.changedAt, theirChange: saveConflict.theirChange },
  });
  return (line.notice?.actions ?? []).map((action) => action.id);
}

describe("a save of a plan last saved in the new planner", () => {
  const asked: string[] = [];
  let answer = REFUSED;

  function open(as: "an organiser" | "a visitor"): void {
    useAuthStore.getState().setUser(as === "an organiser" ? ME : null);
    const base = [placedObjectToEditor(wire(1))];
    useEditorStore.setState({
      configId: CONFIG, spaceId: "00000000-0000-4000-8000-000000000051", venueId: "00000000-0000-4000-8000-0000000000a1", configRevision: 2,
      isPublicPreview: as === "a visitor", objects: base, baseObjects: base, isDirty: false, isSaving: false,
      saveError: null, saveConflict: null, history: { past: [], future: [] },
    });
    store().updateObject(TABLE, { positionX: 5 });
  }

  beforeEach(() => {
    localStorage.clear();
    asked.length = 0;
    answer = REFUSED;
    store().reset();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => {
      asked.push(`${init.method ?? "GET"} ${new URL(url, "https://api.test").pathname}`);
      return Promise.resolve(new Response(answer, { status: 409, headers: { "content-type": "application/json; charset=utf-8" } }));
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    useAuthStore.getState().setUser(null);
    store().reset();
  });

  it.each([
    ["an organiser", `/configurations/${CONFIG}/objects/batch`, ME.id],
    ["a visitor", `/public/configurations/${CONFIG}/objects/batch`, null],
  ] as const)("%s reads the server's sentence, keeps their work and is offered no keep mine", async (who, address, owner) => {
    open(who);
    const worked = store().objects;
    expect(await store().saveToServer(who === "an organiser")).toBe(false);

    // The sentence stands where every refusal of a save is shown, word for word, and as no conflict of two versions.
    expect(store()).toMatchObject({ saveError: SENTENCE, saveErrorCode: "PLAN_FORMAT_NEWER", saveConflict: null, isSaving: false });
    expect(offered()).not.toContain("keep-mine");
    expect(offered()).not.toContain("show-theirs");

    // The work is as it was: in the tab, still unsaved, and on the device for when the page is opened again.
    expect(store()).toMatchObject({ isDirty: true, configRevision: 2, keptOnDevice: true });
    expect(store().objects).toBe(worked);
    expect(worked[0]?.positionX).toBe(5);
    expect(keptX(owner)).toBe(5);

    // The one save was sent, and nothing after it: no newer version is fetched to be laid over the work.
    expect(asked).toEqual([`POST ${address}`]);
  });

  it("a newer version somebody else saved is another matter: that one is offered as a choice", async () => {
    open("an organiser");
    answer = CONFLICT;
    expect(await store().saveToServer(true)).toBe(false);
    expect(store().saveErrorCode).toBe("REVISION_CONFLICT");
    expect(offered()).toContain("keep-mine");
  });
});
