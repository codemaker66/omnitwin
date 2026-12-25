import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { AIAssistantStatus, AIDraft, EvidenceTargetType, RuntimePackage, TruthModeSummary } from "@omnitwin/types";
import { makeRuntimePackage } from "./fixtures/runtime-package.js";

// ---------------------------------------------------------------------------
// T-1041: a draft in the room lab belongs to the target, mode and phase it was
// written about. The page's other test file replaces AIDraftPanel with a
// stand-in, so this one keeps the real panel and stands in for its API alone.
// ---------------------------------------------------------------------------

const {
  createAIDraftMock,
  getAIAssistantStatusMock,
  getLatestGuestFlowReplayMock,
  getLatestRuntimePackageMock,
  getTruthModeSummaryMock,
} = vi.hoisted(() => ({
  createAIDraftMock: vi.fn(),
  getAIAssistantStatusMock: vi.fn(),
  getLatestGuestFlowReplayMock: vi.fn(),
  getLatestRuntimePackageMock: vi.fn(),
  getTruthModeSummaryMock: vi.fn(),
}));

vi.mock("../components/scene/NativeCanvas.js", () => ({
  NativeCanvas: ({ children }: { readonly children?: React.ReactNode }) => (
    <div data-testid="visual-canvas">
      {React.Children.toArray(children).filter(
        (child) => !React.isValidElement(child) || typeof child.type !== "string",
      )}
    </div>
  ),
}));

vi.mock("@react-three/fiber", () => ({
  useFrame: vi.fn(),
  useThree: () => ({
    camera: { position: { copy: vi.fn() }, lookAt: vi.fn(), updateProjectionMatrix: vi.fn() },
    invalidate: vi.fn(),
  }),
}));

vi.mock("@react-three/drei", async () => {
  const ReactModule = await import("react");
  return {
    OrbitControls: ReactModule.forwardRef<unknown>(function MockOrbitControls(_props, _ref) {
      return null;
    }),
  };
});

vi.mock("../components/editor/RoomMesh.js", () => ({
  RoomMesh: () => <div data-testid="visual-room-mesh" />,
}));

vi.mock("../components/scene/NativeSplatLayer.js", () => ({
  NativeSplatLayer: ({ url }: { readonly url: string }) => <div data-testid="native-splat-layer">{url}</div>,
}));

vi.mock("../api/runtime-packages.js", () => ({
  getLatestRuntimePackage: getLatestRuntimePackageMock,
}));

vi.mock("../api/truth-mode.js", () => ({
  getTruthModeSummary: getTruthModeSummaryMock,
}));

vi.mock("../api/guest-flow-replay.js", () => ({
  getLatestGuestFlowReplay: getLatestGuestFlowReplayMock,
}));

vi.mock("../api/ai-assistant.js", () => ({
  getAIAssistantStatus: getAIAssistantStatusMock,
  createAIDraft: createAIDraftMock,
}));

import { TradesHallVisualPage } from "../pages/TradesHallVisualPage.js";
import { useAuthStore, type AuthUser } from "../stores/auth-store.js";

beforeEach(() => {
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false });
  getAIAssistantStatusMock.mockResolvedValue(configuredStatus());
  createAIDraftMock.mockResolvedValue(draft());
  getLatestRuntimePackageMock.mockResolvedValue(null);
  getLatestGuestFlowReplayMock.mockRejectedValue(new Error("No stored replay in component test."));
  getTruthModeSummaryMock.mockImplementation(
    (input: { readonly targetType: EvidenceTargetType; readonly targetId: string }) =>
      Promise.resolve(makeTruthSummary(input.targetType, input.targetId)),
  );
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  getAIAssistantStatusMock.mockReset();
  createAIDraftMock.mockReset();
  getLatestRuntimePackageMock.mockReset();
  getLatestGuestFlowReplayMock.mockReset();
  getTruthModeSummaryMock.mockReset();
});

function configuredStatus(): AIAssistantStatus {
  return {
    configured: true,
    provider: "mock",
    model: "draft-model",
    disabledReason: null,
  };
}

function draft(): AIDraft {
  return {
    schemaVersion: "ai_assistant.v0",
    useCase: "truth_mode_explanation",
    title: "Truth Mode explanation draft",
    body: "Planning explanation of table 12 for staff review.",
    blockedUnsafeClaims: [],
    safeLanguageApplied: false,
    humanReviewRequired: true,
    provenance: "ai_generated",
    evidenceStatus: "unverified",
    sendState: "draft_only",
    generatedAt: "2026-06-12T13:00:00.000Z",
    digest: "a".repeat(64),
  };
}

function makeTruthSummary(targetType: EvidenceTargetType, targetId: string): TruthModeSummary {
  return {
    targetType,
    targetId,
    source: `${targetType} evidence summary loaded from Truth Mode data.`,
    confidence: "low",
    assumption: "One active planning assumption is linked.",
    evidenceStatus: "not_checked",
    reviewGate: "Human review required.",
    staleState: "review_due",
    safeWording: ["Planning evidence", "Human review required"],
    humanReviewRequired: true,
    counts: { evidenceItems: 1, checkResults: 1, assumptions: 1, reviewGates: 1, staleEvents: 1 },
  };
}

function mount(): void {
  render(
    <MemoryRouter initialEntries={["/dev/trades-hall-visual"]}>
      <TradesHallVisualPage />
    </MemoryRouter>,
  );
}

function press(name: string | RegExp): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

function isPressed(name: string | RegExp): boolean {
  return screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true";
}

/** Asks for a draft about whatever is selected, once the panel offers one. */
async function askForDraft(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: "Draft explanation" }));
}

describe("TradesHallVisualPage: a draft belongs to what it was written about", () => {
  it("takes a draft down when another target is selected", async () => {
    mount();
    expect(isPressed("Selected table")).toBe(true);
    await askForDraft();
    expect(await screen.findByDisplayValue(draft().body)).toBeTruthy();

    press("Selected route");

    expect(isPressed("Selected route")).toBe(true);
    expect(screen.queryByDisplayValue(draft().body)).toBeNull();
    expect(await screen.findByRole("button", { name: "Draft explanation" })).toBeTruthy();
    expect(screen.queryByDisplayValue(draft().body)).toBeNull();
  });

  it("does not put a late draft under another target", async () => {
    let answer: ((value: AIDraft) => void) | undefined;
    createAIDraftMock.mockReturnValue(new Promise<AIDraft>((resolve) => { answer = resolve; }));
    mount();
    await askForDraft();
    expect(screen.getByRole("button", { name: "Generating draft" })).toBeTruthy();

    press("Selected route");
    await act(async () => {
      answer?.(draft());
      await Promise.resolve();
    });

    expect(answer).toBeDefined();
    expect(screen.queryByDisplayValue(draft().body)).toBeNull();
    expect(await screen.findByRole("button", { name: "Draft explanation" })).toBeTruthy();
    expect(screen.queryByDisplayValue(draft().body)).toBeNull();
  });

  it("keeps a draft while the evidence for the same target arrives", async () => {
    let arrive: ((value: TruthModeSummary) => void) | undefined;
    getTruthModeSummaryMock.mockReturnValue(new Promise<TruthModeSummary>((resolve) => { arrive = resolve; }));
    const summary = makeTruthSummary("table", "table-12");
    mount();
    await askForDraft();
    expect(await screen.findByDisplayValue(draft().body)).toBeTruthy();
    expect(screen.queryByText(summary.source)).toBeNull();

    await act(async () => {
      arrive?.(summary);
      await Promise.resolve();
    });

    expect(screen.getByText(summary.source)).toBeTruthy();
    expect(screen.getByDisplayValue(draft().body)).toBeTruthy();
  });

  // "Runtime asset" stays selected and its kind stays the same: only what it
  // stands for has changed.
  it("takes a draft down when a package arrives and the asset is another one", async () => {
    let answer: ((value: RuntimePackage) => void) | undefined;
    getLatestRuntimePackageMock.mockReturnValue(new Promise<RuntimePackage>((resolve) => { answer = resolve; }));
    mount();
    press("Runtime asset");
    await askForDraft();
    expect(await screen.findByDisplayValue(draft().body)).toBeTruthy();

    await act(async () => {
      answer?.(makeRuntimePackage("grand-hall"));
      await Promise.resolve();
    });

    expect(isPressed("Runtime asset")).toBe(true);
    expect(screen.queryByDisplayValue(draft().body)).toBeNull();
    expect(await screen.findByRole("button", { name: "Draft explanation" })).toBeTruthy();
  });

  it("takes one person's draft down when somebody else is signed in", async () => {
    const person = (id: string): AuthUser => ({ id, email: `${id}@venue.test`, role: "admin", platformRole: "admin", venueId: null, name: id });
    useAuthStore.setState({ user: person("ada"), isAuthenticated: true });
    mount();
    await askForDraft();
    expect(await screen.findByDisplayValue(draft().body)).toBeTruthy();
    act(() => { useAuthStore.setState({ user: person("bea") }); });
    expect(screen.queryByDisplayValue(draft().body)).toBeNull();
    expect(await screen.findByRole("button", { name: "Draft explanation" })).toBeTruthy();
    expect(getAIAssistantStatusMock).toHaveBeenCalledTimes(2);
  });

  // The table is the same table in every phase and mode, so only the phase and
  // the mode themselves can tell these drafts apart.
  it.each([
    ["phase", /Bar queue/i],
    ["mode", "Ops"],
  ])("takes a draft down when another %s is selected", async (_what, name) => {
    mount();
    await askForDraft();
    expect(await screen.findByDisplayValue(draft().body)).toBeTruthy();
    expect(isPressed(name)).toBe(false);

    press(name);

    expect(isPressed(name)).toBe(true);
    expect(isPressed("Selected table")).toBe(true);
    expect(screen.queryByDisplayValue(draft().body)).toBeNull();
    expect(await screen.findByRole("button", { name: "Draft explanation" })).toBeTruthy();
  });
});
