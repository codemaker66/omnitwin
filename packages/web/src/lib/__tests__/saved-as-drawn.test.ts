import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client.js";
import * as configApi from "../../api/configurations.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { drawnFrom, servePlanSaves, type PlanOnServer } from "../../test/saved-plan-api.js";
import { savedAsDrawn } from "../saved-as-drawn.js";

// ---------------------------------------------------------------------------
// "Saved" must mean that the plan on screen is the plan the server holds. A
// save carries the pieces as they stood when it left, so a chair moved while
// it was on its way is not in it. The editor store and the bridge's flush are
// real here; only the request is answered by a stand-in that says what it
// stored.
// ---------------------------------------------------------------------------

vi.mock("../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/configurations.js")>(),
  publicBatchSave: vi.fn(),
}));

// The bridge's own flush, unless a case answers in its place.
const bridge = vi.hoisted((): { flush: (() => Promise<boolean>) | null } => ({ flush: null }));
vi.mock("../../components/editor/EditorBridge.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../components/editor/EditorBridge.js")>();
  return { ...real, flushAutoSave: () => (bridge.flush ?? real.flushAutoSave)() };
});

/** The bound a person can count on: five saves, and no longer than 30 seconds. */
const SAVES = 5;
const LIMIT_MS = 30_000;

const CONFIG_ID = "11111111-1111-4111-8111-111111111111";
let plan: PlanOnServer;

const store = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();

/** Move the chair, as a person does on the plan: a new place, unsaved. */
function moveChair(x: number): void {
  const chair = store().objects[0];
  if (chair === undefined) throw new Error("there is no chair to move");
  store().updateObject(chair.id, { positionX: x });
}

/** Let everything already due run, without any time passing. */
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  bridge.flush = null;
  vi.useFakeTimers();
  plan = servePlanSaves();
  store().reset();
  useEditorStore.setState({ configId: CONFIG_ID, configRevision: 1, isPublicPreview: true, isOnline: true });
  store().addObject("test-chair", 1, 0, 0);
});

afterEach(() => {
  store().reset();
  vi.useRealTimers();
});

describe("savedAsDrawn", () => {
  it("asks for no save when nothing is unsaved", async () => {
    await expect(savedAsDrawn()).resolves.toBe(true);
    expect(plan.asked).toBe(1);
    await expect(savedAsDrawn()).resolves.toBe(true);
    expect(plan.asked).toBe(1);
  });

  it("saves again when a chair is moved while the save is on its way, and answers only then", async () => {
    plan.holding = true;
    const answer = vi.fn();
    const asked = savedAsDrawn().then(answer);
    await settle();
    expect(plan.held).toHaveLength(1);

    moveChair(4);
    plan.held.shift()?.();
    await settle();

    // The first save landed, with the chair where it stood before the move.
    expect(drawnFrom(plan)).toBe("1.000,0.000");
    expect(answer).not.toHaveBeenCalled();

    expect(plan.held).toHaveLength(1);
    plan.held.shift()?.();
    await asked;
    expect(answer).toHaveBeenCalledWith(true);
    expect(drawnFrom(plan)).toBe("4.000,0.000");
    expect(store().isDirty).toBe(false);
  });

  it("gives up, and says so, when the plan keeps changing under every save", async () => {
    plan.holding = true;
    const asked = savedAsDrawn();
    for (let save = 1; save <= SAVES; save += 1) {
      await settle();
      moveChair(10 + save);
      plan.held.shift()?.();
    }
    await expect(asked).resolves.toBe(false);
    expect(plan.asked).toBe(SAVES);
    expect(store().isDirty).toBe(true);
  });

  it("answers false at the first save that is refused, without asking again", async () => {
    vi.mocked(configApi.publicBatchSave).mockRejectedValue(new ApiError(429, "Too many saves", "RATE_LIMITED"));
    vi.mocked(configApi.publicBatchSave).mockClear();
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(savedAsDrawn()).resolves.toBe(false);
    expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
    said.mockRestore();
  });

  it("waits for a piece still in the hand to be put down, then saves it where it was put", async () => {
    plan.holding = true;
    const answer = vi.fn();
    const asked = savedAsDrawn().then(answer);
    await settle();
    const gesture = store().beginHistoryGesture();
    if (gesture === null) throw new Error("the piece could not be picked up");
    moveChair(6);
    plan.held.shift()?.();
    await vi.advanceTimersByTimeAsync(2_000);
    // Still held: the store saves nothing in the middle of a move.
    expect(answer).not.toHaveBeenCalled();
    expect(plan.asked).toBe(1);

    plan.holding = false;
    moveChair(7);
    store().endHistoryGesture(gesture);
    await vi.advanceTimersByTimeAsync(1_000);
    await asked;
    expect(answer).toHaveBeenCalledWith(true);
    expect(drawnFrom(plan)).toBe("7.000,0.000");
  });

  it("answers false when a save is never answered, and no sooner than its limit", async () => {
    plan.holding = true;
    const answer = vi.fn();
    void savedAsDrawn().then(answer);
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    expect(answer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toHaveBeenCalledWith(false);

    // The save it gave up on lands late: nothing more is sent on its account.
    moveChair(9);
    plan.held.shift()?.();
    await settle();
    expect(plan.asked).toBe(1);
  });

  it("answers false for a plan opened while its save was on the way, whatever that save answered", async () => {
    bridge.flush = () => {
      useEditorStore.setState({ configId: "22222222-2222-4222-8222-222222222222", isDirty: false, isSaving: false });
      return Promise.resolve(true);
    };
    await expect(savedAsDrawn()).resolves.toBe(false);
  });

  it("answers false when another plan is opened meanwhile", async () => {
    plan.holding = true;
    const asked = savedAsDrawn();
    await settle();
    useEditorStore.setState({ configId: "22222222-2222-4222-8222-222222222222" });
    plan.held.shift()?.();
    await expect(asked).resolves.toBe(false);
    expect(plan.asked).toBe(1);
  });
});
