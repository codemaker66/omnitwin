import type { ComponentProps, ReactElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FreezePhaseLayoutSnapshotResponse } from "../../../../api/room-layout-timeline.js";
import {
  canFreezePhaseLayoutForVenue,
  PhaseLayoutSnapshotAction,
} from "../PhaseLayoutSnapshotAction.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../../stores/layout-timeline-preview-store.js";

const mocks = vi.hoisted(() => ({
  freeze: vi.fn(), useFreeze: vi.fn(), flush: vi.fn(), order: [] as string[], refusalRef: { current: null as string | null },
}));
vi.mock("../../../../hooks/use-freeze-phase-layout-snapshot.js", () => ({
  useFreezePhaseLayoutSnapshot: mocks.useFreeze,
}));
vi.mock("../../EditorBridge.js", () => ({ flushAutoSave: mocks.flush }));

const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const PHASE_ID = "22222222-2222-4222-8222-222222222222";
const CONFIGURATION_ID = "33333333-3333-4333-8333-333333333333";
const VENUE_ID = "77777777-7777-4777-8777-777777777777";
const RESULT: FreezePhaseLayoutSnapshotResponse = {
  outcome: "created",
  eventId: EVENT_ID,
  phaseId: PHASE_ID,
  configurationId: CONFIGURATION_ID,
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

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolvePromise: ((value: T) => void) | undefined;
  return {
    promise: new Promise<T>((resolve) => { resolvePromise = resolve; }),
    resolve: (value) => { resolvePromise?.(value); },
  };
}

beforeEach(() => {
  useLayoutTimelinePreviewStore.getState().clear();
  mocks.freeze.mockReset();
  mocks.useFreeze.mockReset();
  mocks.flush.mockReset();
  mocks.flush.mockResolvedValue(true);
  mocks.order.length = 0;
  mocks.useFreeze.mockReturnValue({
    status: "idle",
    result: null,
    error: null,
    errorCode: null,
    freeze: mocks.freeze,
    refusalRef: mocks.refusalRef,
  });
  mocks.refusalRef.current = null;
  useEditorStore.setState({ configRevision: 7 });
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ configRevision: null });
  useLayoutTimelinePreviewStore.getState().clear();
});

/** The action as the bar draws it, with what a case is about given. */
function action(props: Partial<ComponentProps<typeof PhaseLayoutSnapshotAction>> = {}): ReactElement {
  return (
    <PhaseLayoutSnapshotAction
      eventId={EVENT_ID}
      phaseId={PHASE_ID}
      configurationId={CONFIGURATION_ID}
      readingBack={false}
      onPressed={vi.fn()}
      onFrozen={vi.fn()}
      onAnswerUnseen={vi.fn()}
      {...props}
    />
  );
}

describe("PhaseLayoutSnapshotAction", () => {
  it("freezes only the supplied saved configuration on explicit action", async () => {
    mocks.freeze.mockResolvedValue(RESULT);
    const onFrozen = vi.fn();
    render(action({ onFrozen }));

    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    await waitFor(() => {
      expect(mocks.freeze).toHaveBeenCalledWith(
        { eventId: EVENT_ID, phaseId: PHASE_ID },
        { configurationId: CONFIGURATION_ID },
      );
    });
    // Said, and handed on, once the freeze answers.
    await waitFor(() => { expect(onFrozen).toHaveBeenCalledWith(RESULT); });
    expect(await screen.findByText("Frozen layout saved.")).toBeTruthy();
  });

  it("saves the latest changes before it freezes, showing the save as work (D-15)", async () => {
    const save = deferred<boolean>();
    mocks.flush.mockImplementation(() => { mocks.order.push("flush"); return save.promise; });
    mocks.freeze.mockImplementation(() => { mocks.order.push("freeze"); return Promise.resolve(RESULT); });
    const onFrozen = vi.fn();
    render(action({ onFrozen }));
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    const saving = await screen.findByRole("button", { name: "Saving your changes…" });
    expect(saving.getAttribute("aria-disabled")).toBe("true");
    expect(saving.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(mocks.freeze).not.toHaveBeenCalled();
    save.resolve(true);
    await waitFor(() => { expect(onFrozen).toHaveBeenCalledWith(RESULT); });
    expect(mocks.order).toEqual(["flush", "freeze"]);
  });

  // A switched-off button that has the keyboard drops it to the page in a
  // real browser (the lane's frames follow one); here, where nothing drops
  // it, the button must never be switched off while it works or once done.
  // The bar says when the read back has landed; the server then answers.
  it("keeps the keyboard on the button while it saves, while it freezes and while the timeline is read back, taking no second press, then takes one", async () => {
    const save = deferred<boolean>();
    const frozen = deferred<FreezePhaseLayoutSnapshotResponse>();
    mocks.flush.mockReturnValue(save.promise);
    mocks.freeze.mockReturnValue(frozen.promise);
    let status: "idle" | "saving" | "success" = "idle";
    mocks.useFreeze.mockImplementation(() => ({ status, result: null, error: null, errorCode: null, freeze: mocks.freeze, refusalRef: mocks.refusalRef }));
    const onFrozen = vi.fn();
    const { rerender } = render(action({ onFrozen }));
    const button = screen.getByRole("button", { name: "Freeze current saved plan" });
    button.focus();
    fireEvent.click(button);

    await screen.findByRole("button", { name: "Saving your changes…" });
    const said = (): readonly (string | null)[] => [
      String(button.hasAttribute("disabled")), button.getAttribute("aria-disabled"), button.getAttribute("aria-busy"),
    ];
    expect(said()).toEqual(["false", "true", "true"]);
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);

    status = "saving";
    save.resolve(true);
    await waitFor(() => { expect(mocks.freeze).toHaveBeenCalledTimes(1); });
    rerender(action({ onFrozen }));
    expect(button.textContent).toBe("Freezing saved plan…");
    expect(said()).toEqual(["false", "true", "true"]);
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);

    status = "success";
    frozen.resolve(RESULT);
    expect(await screen.findByText("Frozen layout saved.")).toBeTruthy();
    rerender(action({ onFrozen, readingBack: true }));
    expect(said()).toEqual(["false", "true", "false"]);
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    expect(mocks.freeze).toHaveBeenCalledTimes(1);
    expect(onFrozen).toHaveBeenCalledTimes(1);

    rerender(action({ onFrozen }));
    expect(said()).toEqual(["false", null, "false"]);
    expect(document.activeElement).toBe(button);
    expect(screen.getByText("Frozen layout saved.")).toBeTruthy();
    mocks.freeze.mockResolvedValue({ ...RESULT, outcome: "already_current" });
    fireEvent.click(button);
    expect(screen.queryByText("Frozen layout saved.")).toBeNull();
    expect(await screen.findByText("This frozen layout is already current.")).toBeTruthy();
    expect(mocks.freeze).toHaveBeenCalledTimes(2);
  });

  it("claims nothing for the plan once a colleague's save has changed it here", async () => {
    mocks.freeze.mockResolvedValue(RESULT);
    render(action());
    const button = screen.getByRole("button", { name: "Freeze current saved plan" });
    fireEvent.click(button);
    expect(await screen.findByText("Frozen layout saved.")).toBeTruthy();
    expect(button.querySelector(".lucide-check")).not.toBeNull();
    act(() => { useEditorStore.setState({ configRevision: 8 }); });
    expect(screen.queryByText("Frozen layout saved.")).toBeNull();
    expect(button.querySelector(".lucide-check")).toBeNull();
  });

  it.each(["created", "already_current"] as const)("does not claim the frozen layout holds a change that reached the plan here while it was frozen (%s)", async (outcome) => {
    const frozen = deferred<FreezePhaseLayoutSnapshotResponse>();
    mocks.freeze.mockReturnValue(frozen.promise);
    render(action());
    const button = screen.getByRole("button", { name: "Freeze current saved plan" });
    fireEvent.click(button);
    await waitFor(() => { expect(mocks.freeze).toHaveBeenCalledTimes(1); });
    act(() => { useEditorStore.setState({ configRevision: 8 }); });
    frozen.resolve({ ...RESULT, outcome });
    expect(await screen.findByText("The plan changed while it was being frozen. Freeze again to be sure the frozen layout holds the change.")).toBeTruthy();
    expect(button.querySelector(".lucide-check")).toBeNull();
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });

  // Its own save is part of the press: the plan it sends is the one just saved.
  it("does not take its own save for a change made meanwhile", async () => {
    mocks.flush.mockImplementation(() => { useEditorStore.setState({ configRevision: 8 }); return Promise.resolve(true); });
    mocks.freeze.mockResolvedValue(RESULT);
    render(action());
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    expect(await screen.findByText("Frozen layout saved.")).toBeTruthy();
  });

  it.each([
    ["saved", (): void => { mocks.freeze.mockResolvedValue(RESULT); }, "Frozen layout saved.", false],
    ["already held", (): void => { mocks.freeze.mockResolvedValue({ ...RESULT, outcome: "already_current" }); }, "This frozen layout is already current.", false],
    ["refused", (): void => { mocks.freeze.mockImplementation(() => { mocks.refusalRef.current = "The refusal's words."; return Promise.resolve(null); }); }, "The refusal's words.", true],
    ["not saved first", (): void => { mocks.flush.mockResolvedValue(false); }, "Your latest changes are not confirmed as saved yet, so nothing was frozen. Try again.", true],
    ["changed meanwhile", (): void => { mocks.freeze.mockImplementation(() => { useEditorStore.setState({ configRevision: 8 }); return Promise.resolve(RESULT); }); }, "The plan changed while it was being frozen. Freeze again to be sure the frozen layout holds the change.", true],
  ] as const)("hands on what came of a freeze it is no longer there to say (%s), and only then", async (_label, answers, words, failed) => {
    answers();
    const onAnswerUnseen = vi.fn();
    const there = render(action({ onAnswerUnseen }));
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    await waitFor(() => { expect(mocks.flush).toHaveBeenCalledTimes(1); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(onAnswerUnseen).not.toHaveBeenCalled();
    there.unmount();

    mocks.refusalRef.current = null;
    useEditorStore.setState({ configRevision: 7 });
    const gone = render(action({ onAnswerUnseen }));
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    gone.unmount();
    await waitFor(() => { expect(onAnswerUnseen).toHaveBeenCalledTimes(1); });
    expect(onAnswerUnseen).toHaveBeenCalledWith(words, failed);
  });

  it("freezes nothing when the save does not reach the server, and says so plainly", async () => {
    mocks.flush.mockResolvedValue(false);
    const onFrozen = vi.fn();
    render(action({ onFrozen }));
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Your latest changes are not confirmed as saved yet, so nothing was frozen. Try again.");
    expect(mocks.freeze).not.toHaveBeenCalled();
    expect(onFrozen).not.toHaveBeenCalled();
    // Trying again works once the save goes through.
    mocks.flush.mockResolvedValue(true);
    mocks.freeze.mockResolvedValue(RESULT);
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    await waitFor(() => { expect(onFrozen).toHaveBeenCalledWith(RESULT); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("treats a save that throws as not saved", async () => {
    mocks.flush.mockRejectedValue(new Error("network"));
    render(action());
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/nothing was frozen/u);
    expect(mocks.freeze).not.toHaveBeenCalled();
  });

  // The words are the hook's, in the planner's own words (its own cases).
  it("says a refusal without a success claim", () => {
    mocks.useFreeze.mockReturnValue({
      status: "error",
      result: null,
      error: "This layout did not pass the checks a frozen layout needs, so nothing was frozen.",
      errorCode: "CONFIGURATION_CANONICAL_SNAPSHOT_MISSING",
      freeze: mocks.freeze,
      refusalRef: mocks.refusalRef,
    });
    render(action());
    expect(screen.getByRole("alert").textContent).toBe(
      "This layout did not pass the checks a frozen layout needs, so nothing was frozen.",
    );
    expect(screen.queryByText("Frozen layout saved.")).toBeNull();
    expect(screen.queryByText("This frozen layout is already current.")).toBeNull();
  });

  it("disables the action and makes no hook call while timeline preview is locked", () => {
    useLayoutTimelinePreviewStore.getState().showPending("Loading timeline…");
    render(action());

    const button = screen.getByRole("button", { name: "Exit preview to freeze" });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.click(button);
    expect(mocks.flush).not.toHaveBeenCalled();
    expect(mocks.freeze).not.toHaveBeenCalled();
  });

  it("reports an already-dispatched success if preview starts while freeze is in flight", async () => {
    const pending = deferred<FreezePhaseLayoutSnapshotResponse>();
    mocks.freeze.mockReturnValueOnce(pending.promise);
    const onFrozen = vi.fn();
    render(action({ onFrozen }));
    fireEvent.click(screen.getByRole("button", { name: "Freeze current saved plan" }));
    useLayoutTimelinePreviewStore.getState().showPending("Loading timeline…");
    pending.resolve(RESULT);

    await waitFor(() => { expect(onFrozen).toHaveBeenCalledWith(RESULT); });
    expect(await screen.findByText("Frozen layout saved.")).toBeTruthy();
  });

  it("authorizes only the same venue's event writers (staff, manager, admin) or a platform admin", () => {
    const user = (role: string, venueId: string | null, platformRole: "none" | "operator" | "admin" = "none") => ({
      id: `user-${role}`,
      email: `${role}@example.test`,
      role,
      platformRole,
      venueId,
      name: role,
    });
    expect(canFreezePhaseLayoutForVenue(user("staff", VENUE_ID), VENUE_ID)).toBe(true);
    expect(canFreezePhaseLayoutForVenue(user("admin", VENUE_ID), VENUE_ID)).toBe(true);
    // The endpoint gates on canWriteEvents, which admits a manager.
    expect(canFreezePhaseLayoutForVenue(user("manager", VENUE_ID), VENUE_ID)).toBe(true);
    expect(canFreezePhaseLayoutForVenue(user("sales", VENUE_ID), VENUE_ID)).toBe(false);
    expect(canFreezePhaseLayoutForVenue(user("admin", "other-venue"), VENUE_ID)).toBe(false);
    expect(canFreezePhaseLayoutForVenue(user("planner", VENUE_ID), VENUE_ID)).toBe(false);
    expect(canFreezePhaseLayoutForVenue(user("hallkeeper", VENUE_ID), VENUE_ID)).toBe(false);
    expect(canFreezePhaseLayoutForVenue(user("client", VENUE_ID), VENUE_ID)).toBe(false);
    expect(canFreezePhaseLayoutForVenue(user("staff", VENUE_ID, "operator"), VENUE_ID)).toBe(true);
    expect(canFreezePhaseLayoutForVenue(user("client", null, "admin"), VENUE_ID)).toBe(true);
    expect(canFreezePhaseLayoutForVenue(null, VENUE_ID)).toBe(false);
  });
});
