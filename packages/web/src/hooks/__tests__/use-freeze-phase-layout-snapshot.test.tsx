import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client.js";
import { useFreezePhaseLayoutSnapshot } from "../use-freeze-phase-layout-snapshot.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import type { FreezePhaseLayoutSnapshotResponse } from "../../api/room-layout-timeline.js";

const mocks = vi.hoisted(() => ({ freeze: vi.fn() }));

vi.mock("../../api/room-layout-timeline.js", () => ({
  freezePhaseLayoutSnapshot: mocks.freeze,
}));

const PARAMS = {
  eventId: "11111111-1111-4111-8111-111111111111",
  phaseId: "22222222-2222-4222-8222-222222222222",
};
const BODY = { configurationId: "33333333-3333-4333-8333-333333333333" };
const RESULT: FreezePhaseLayoutSnapshotResponse = {
  outcome: "created",
  eventId: PARAMS.eventId,
  phaseId: PARAMS.phaseId,
  configurationId: BODY.configurationId,
  snapshotId: "44444444-4444-4444-8444-444444444444",
  canonicalSnapshotId: "55555555-5555-4555-8555-555555555555",
  snapshotHash: "a".repeat(64),
  proofDigest: "b".repeat(64),
  frozenBy: "66666666-6666-4666-8666-666666666666",
  status: "frozen",
  coordinateSpace: "real_m_v1",
  objectCount: 42,
  guestCount: 180,
  createdAt: "2026-07-18T12:00:00.000Z",
  frozenAt: "2026-07-18T12:00:00.000Z",
  supersedesSnapshotId: null,
};

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
} {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((reason: unknown) => void) | undefined;
  return {
    promise: new Promise<T>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    }),
    resolve: (value) => { resolvePromise?.(value); },
    reject: (reason) => { rejectPromise?.(reason); },
  };
}

beforeEach(() => {
  mocks.freeze.mockReset();
  useLayoutTimelinePreviewStore.getState().clear();
});
afterEach(() => {
  useLayoutTimelinePreviewStore.getState().clear();
  vi.unstubAllGlobals();
});

const NOT_CONFIRMED = "The freeze was not confirmed. Reload the planner to see whether it was saved.";
const FAILED_CHECKS = "This layout did not pass the checks a frozen layout needs, so nothing was frozen.";

describe("useFreezePhaseLayoutSnapshot", () => {
  // Each answer as the API sends it: the freeze route's own bodies
  // (packages/api/src/routes/phase-layout-snapshots.ts and the conflict
  // messages of services/phase-layout-snapshot.ts), the sign-in check's
  // (middleware/auth.ts), the request limit's and the error normaliser's
  // (index.ts, middleware/error-normalizer.ts), read through the real
  // transport, which turns them into what the hook is given.
  it.each([
    [401, { error: "Authentication required", code: "UNAUTHORIZED" }, "Sign in again to freeze this layout. Nothing was frozen."],
    [403, { error: "Insufficient permissions", code: "FORBIDDEN" }, "Your account cannot freeze layouts for this venue. Nothing was frozen."],
    [404, { error: "Phase not found", code: "NOT_FOUND" }, "This phase, its event or this layout is no longer there, so nothing was frozen."],
    [400, { error: "Validation failed", code: "VALIDATION_ERROR", details: [{ code: "invalid_string", path: ["phaseId"], message: "Invalid uuid" }] }, "The freeze was not accepted as sent, so nothing was frozen. Reload the planner and try again."],
    [409, { error: "The saved plan changed while its phase snapshot was being frozen. Try again.", code: "CONFIGURATION_CHANGED_DURING_FREEZE" }, "The layout changed while it was being frozen, so nothing was frozen. Try again."],
    [409, { error: "The selected phase does not belong to this event.", code: "PHASE_EVENT_MISMATCH" }, "This phase is not part of this event, so nothing was frozen."],
    [409, { error: "Room flips are transition gaps and cannot carry a saved layout.", code: "ROOM_FLIP_NOT_LAYOUT_PHASE" }, "A room turnaround holds no layout, so nothing was frozen."],
    [409, { error: "This phase must be assigned to a room before a layout can be linked.", code: "PHASE_ROOM_UNSCOPED" }, "This phase has no room yet, so nothing was frozen."],
    [409, { error: "The saved plan belongs to a different venue.", code: "CONFIGURATION_VENUE_MISMATCH" }, "This layout belongs to another venue, so nothing was frozen."],
    [409, { error: "The saved plan belongs to a different room.", code: "CONFIGURATION_SPACE_MISMATCH" }, "This layout is for another room, so nothing was frozen."],
    [409, { error: "This saved plan has no canonical planning snapshot. Generate or select a proof-carrying plan first.", code: "CONFIGURATION_CANONICAL_SNAPSHOT_MISSING" }, FAILED_CHECKS],
    [409, { error: "The saved plan changed after its canonical snapshot was created. Regenerate planning evidence first.", code: "CONFIGURATION_CANONICAL_SNAPSHOT_STALE" }, FAILED_CHECKS],
    [409, { error: "This saved plan has no planning-evidence run attached to its canonical snapshot.", code: "CONFIGURATION_PROOF_MISSING" }, FAILED_CHECKS],
    [409, { error: "The saved plan geometry or furniture data no longer matches its canonical snapshot.", code: "CONFIGURATION_OBJECT_CONTENT_MISMATCH" }, FAILED_CHECKS],
    [429, { error: "Too many requests — please slow down.", code: "RATE_LIMITED" }, "Venviewer has had too many requests this minute, so nothing was frozen. Try again in a minute."],
    [413, { error: "Request body is too large", code: "INTERNAL_ERROR" }, "Venviewer did not accept the freeze, so nothing was frozen. Try again."],
    [500, { error: "Internal server error.", code: "INTERNAL_ERROR" }, NOT_CONFIRMED],
    [502, null, NOT_CONFIRMED],
  ] as const)("says a %i answer in the planner's own words, keeping its code (%j)", async (status, body, words) => {
    const actual = await vi.importActual<typeof import("../../api/room-layout-timeline.js")>("../../api/room-layout-timeline.js");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(body === null ? "Bad gateway" : JSON.stringify(body), {
      status,
      headers: { "Content-Type": body === null ? "text/plain" : "application/json" },
    }))));
    mocks.freeze.mockImplementation(actual.freezePhaseLayoutSnapshot);
    const { result } = renderHook(() => useFreezePhaseLayoutSnapshot());

    await act(async () => { await result.current.freeze(PARAMS, BODY); });

    expect(result.current).toMatchObject({ status: "error", error: words, result: null, refusalRef: { current: words } });
    if (body !== null) {
      expect(result.current.errorCode).toBe(body.code);
      expect(result.current.error).not.toBe(body.error);
    }
  });

  it.each([
    ["no connection", (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"))],
    ["an answer it cannot read", (): Promise<Response> => Promise.resolve(new Response(JSON.stringify({ data: { outcome: "created" } }), { status: 201, headers: { "Content-Type": "application/json" } }))],
  ] as const)("says a freeze it could not confirm, after %s, as not confirmed, never as refused", async (_label, answer) => {
    const actual = await vi.importActual<typeof import("../../api/room-layout-timeline.js")>("../../api/room-layout-timeline.js");
    vi.stubGlobal("fetch", vi.fn(answer));
    mocks.freeze.mockImplementation(actual.freezePhaseLayoutSnapshot);
    const { result } = renderHook(() => useFreezePhaseLayoutSnapshot());

    await act(async () => { await result.current.freeze(PARAMS, BODY); });

    expect(result.current).toMatchObject({ status: "error", error: NOT_CONFIRMED, result: null });
  });

  it("says anything else that goes wrong as not confirmed", async () => {
    mocks.freeze.mockRejectedValue(new Error("unexpected"));
    const { result } = renderHook(() => useFreezePhaseLayoutSnapshot());

    await act(async () => { await result.current.freeze(PARAMS, BODY); });

    expect(result.current).toMatchObject({ status: "error", error: NOT_CONFIRMED, errorCode: "UNKNOWN" });
  });

  it("does not call the freeze API while timeline preview owns the renderer", async () => {
    useLayoutTimelinePreviewStore.getState().showPending("Loading timeline…");
    const { result } = renderHook(() => useFreezePhaseLayoutSnapshot());

    let freezeResult: Awaited<ReturnType<typeof result.current.freeze>> | undefined;
    await act(async () => { freezeResult = await result.current.freeze(PARAMS, BODY); });

    expect(freezeResult).toBeNull();
    expect(mocks.freeze).not.toHaveBeenCalled();
    expect(result.current.status).toBe("idle");
    expect(result.current.refusalRef.current).toBe("A preview opened before the freeze was sent, so nothing was frozen. Exit the preview and freeze again.");
  });

  it("keeps no refusal from the freeze before", async () => {
    mocks.freeze.mockRejectedValueOnce(new ApiError(409, "Freeze conflict.", "FREEZE_CONFLICT")).mockResolvedValueOnce(RESULT);
    const { result } = renderHook(() => useFreezePhaseLayoutSnapshot());
    await act(async () => { await result.current.freeze(PARAMS, BODY); });
    expect(result.current.refusalRef.current).toBe(FAILED_CHECKS);
    await act(async () => { await result.current.freeze(PARAMS, BODY); });
    expect(result.current.refusalRef.current).toBeNull();
  });

  it("reconciles a dispatched success even if preview starts while the request is in flight", async () => {
    const pending = deferred<FreezePhaseLayoutSnapshotResponse>();
    mocks.freeze.mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useFreezePhaseLayoutSnapshot());
    let request: Promise<FreezePhaseLayoutSnapshotResponse | null> | undefined;
    act(() => { request = result.current.freeze(PARAMS, BODY); });
    expect(mocks.freeze).toHaveBeenCalledTimes(1);

    act(() => { useLayoutTimelinePreviewStore.getState().showPending("Loading timeline…"); });
    await act(async () => {
      pending.resolve(RESULT);
      await request;
    });

    expect(await request).toEqual(RESULT);
    expect(result.current).toMatchObject({ status: "success", result: RESULT, error: null });
  });

  it("reconciles a dispatched error even if preview starts while the request is in flight", async () => {
    const pending = deferred<FreezePhaseLayoutSnapshotResponse>();
    mocks.freeze.mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useFreezePhaseLayoutSnapshot());
    let request: Promise<FreezePhaseLayoutSnapshotResponse | null> | undefined;
    act(() => { request = result.current.freeze(PARAMS, BODY); });

    act(() => { useLayoutTimelinePreviewStore.getState().showPending("Loading timeline…"); });
    await act(async () => {
      pending.reject(new ApiError(409, "Freeze conflict.", "FREEZE_CONFLICT"));
      await request;
    });

    expect(await request).toBeNull();
    expect(result.current).toMatchObject({
      status: "error",
      result: null,
      error: FAILED_CHECKS,
      errorCode: "FREEZE_CONFLICT",
    });
  });
});
