import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  runtimeAssetCameraViewForRoom,
  runtimeAssetViewTransformForRoom,
} from "../lib/runtime-package-resolution.js";
import { roomSplatBundle, roomSplatServedTileCount } from "../data/room-splat-bundles.js";
import { ApiError } from "../api/client.js";
import { useAuthStore, type AuthUser } from "../stores/auth-store.js";
import type { EventPhaseGraph, EvidenceTargetType, RuntimePackage, TruthModeSummary } from "@omnitwin/types";
import type { NativeSplatLayerProps } from "../components/scene/NativeSplatLayer.js";
import { onEachDrawing } from "../test/each-drawing.js";
import { makeRuntimePackage } from "./fixtures/runtime-package.js";

const nativeLayers = vi.hoisted(() => new Map<string, NativeSplatLayerProps>());
/** Every state that the useThree stand-in handed out, oldest first. */
const threeStates = vi.hoisted(() => new Array<ReturnType<typeof makeR3fState>>());

vi.mock("../components/scene/NativeCanvas.js", async () => ({
  NativeCanvas: (await import("@react-three/fiber")).Canvas,
}));

type OrbitControlsMockProps = Readonly<Record<string, unknown>>;
type CanvasMockProps = Readonly<{
  children?: React.ReactNode;
  frameloop?: unknown;
  dpr?: unknown;
  gl?: unknown;
  performance?: unknown;
}>;

const { getLatestRuntimePackageMock } = vi.hoisted(() => ({
  getLatestRuntimePackageMock: vi.fn(),
}));

const { getEventPhaseGraphMock } = vi.hoisted(() => ({
  getEventPhaseGraphMock: vi.fn(),
}));

const { getTruthModeSummaryMock } = vi.hoisted(() => ({
  getTruthModeSummaryMock: vi.fn(),
}));

const { getLatestGuestFlowReplayMock } = vi.hoisted(() => ({
  getLatestGuestFlowReplayMock: vi.fn(),
}));

const { runReplayMock } = vi.hoisted(() => ({
  runReplayMock: vi.fn(),
}));

vi.mock("../lib/guest-flow-replay-worker.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/guest-flow-replay-worker.js")>();
  runReplayMock.mockImplementation(original.runGuestFlowReplayInBrowser);
  return { ...original, runGuestFlowReplayInBrowser: runReplayMock };
});

const { orbitControlsMock } = vi.hoisted(() => ({
  orbitControlsMock: vi.fn<(props: OrbitControlsMockProps) => void>(),
}));

const { useFrameMock } = vi.hoisted(() => ({
  useFrameMock: vi.fn<(callback: (state: unknown, delta: number) => void) => void>(),
}));

vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children, frameloop, dpr, gl, performance: perfOptions }: CanvasMockProps) => {
    const renderableChildren = React.Children.toArray(children).filter((child) => {
      if (!React.isValidElement(child)) return true;
      return typeof child.type !== "string" || child.type === "div";
    });
    const glRecord = typeof gl === "object" && gl !== null ? gl as Record<string, unknown> : {};
    const perfRecord = typeof perfOptions === "object" && perfOptions !== null
      ? perfOptions as Record<string, unknown>
      : {};
    const powerPreference = glRecord["powerPreference"];
    const antialias = glRecord["antialias"];
    const performanceMin = perfRecord["min"];
    const performanceDebounce = perfRecord["debounce"];
    return (
      <div
        data-testid="visual-canvas"
        data-frameloop={typeof frameloop === "string" ? frameloop : ""}
        data-dpr={JSON.stringify(dpr)}
        data-antialias={typeof antialias === "boolean" ? String(antialias) : ""}
        data-power-preference={typeof powerPreference === "string" ? powerPreference : ""}
        data-performance-min={typeof performanceMin === "number" ? String(performanceMin) : ""}
        data-performance-debounce={typeof performanceDebounce === "number" ? String(performanceDebounce) : ""}
      >
        {renderableChildren}
      </div>
    );
  },
  useFrame: useFrameMock,
  useThree: (selector?: (state: ReturnType<typeof makeR3fState>) => unknown) => {
    const state = makeR3fState();
    threeStates.push(state);
    return selector === undefined ? state : selector(state);
  },
}));

function makeR3fState() {
  const position = {
    x: 0,
    y: 0,
    z: 0,
    set: vi.fn((x: number, y: number, z: number) => {
      position.x = x;
      position.y = y;
      position.z = z;
      return position;
    }),
    copy: vi.fn((source: { readonly x: number; readonly y: number; readonly z: number }) => {
      position.x = source.x;
      position.y = source.y;
      position.z = source.z;
      return position;
    }),
    lerpVectors: vi.fn((
      start: { readonly x: number; readonly y: number; readonly z: number },
      end: { readonly x: number; readonly y: number; readonly z: number },
      alpha: number,
    ) => {
      position.x = start.x + (end.x - start.x) * alpha;
      position.y = start.y + (end.y - start.y) * alpha;
      position.z = start.z + (end.z - start.z) * alpha;
      return position;
    }),
  };
  return {
    camera: {
      position,
      lookAt: vi.fn(),
      updateProjectionMatrix: vi.fn(),
    },
    invalidate: vi.fn(),
    performance: { current: 1 },
    viewport: { initialDpr: 2 },
    setDpr: vi.fn(),
  };
}

vi.mock("@react-three/drei", async () => {
  const ReactModule = await import("react");
  return {
    OrbitControls: ReactModule.forwardRef<unknown, OrbitControlsMockProps>(function MockOrbitControls(
      props,
      _ref,
    ) {
      orbitControlsMock(props);
      return null;
    }),
  };
});

vi.mock("../components/editor/RoomMesh.js", () => ({
  RoomMesh: ({ detail, variant }: { readonly detail?: string; readonly variant?: string }) => (
    <div data-testid="visual-room-mesh" data-detail={detail ?? ""} data-variant={variant ?? ""} />
  ),
}));

vi.mock("../components/scene/NativeSplatLayer.js", () => ({
  NativeSplatLayer: (props: NativeSplatLayerProps) => {
    nativeLayers.set(props.url, props);
    return <div data-testid="native-splat-layer">{props.url}</div>;
  },
}));

vi.mock("../api/runtime-packages.js", () => ({
  getLatestRuntimePackage: getLatestRuntimePackageMock,
}));

vi.mock("../api/events.js", () => ({
  getEventPhaseGraph: getEventPhaseGraphMock,
}));

vi.mock("../api/truth-mode.js", () => ({
  getTruthModeSummary: getTruthModeSummaryMock,
}));

vi.mock("../api/guest-flow-replay.js", () => ({
  getLatestGuestFlowReplay: getLatestGuestFlowReplayMock,
}));

vi.mock("../components/ai/AIDraftPanel.js", () => ({
  AIDraftPanel: ({ title }: { readonly title: string }) => (
    <section aria-label={title}>AI draft panel mocked for visual page tests.</section>
  ),
}));

import {
  TradesHallVisualPage,
  shouldUseSmoothVisualControls,
  visualCanvasDprForViewportWidth,
  visualCanvasGlForViewportWidth,
  visualMouseButtonsForViewportWidth,
} from "../pages/TradesHallVisualPage.js";

beforeEach(() => {
  // Nobody signed in, and known to be so: the page asks nothing before that.
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false });
  runReplayMock.mockClear();
  nativeLayers.clear();
  threeStates.length = 0;
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: 1440,
  });
  getLatestRuntimePackageMock.mockResolvedValue(null);
  getEventPhaseGraphMock.mockResolvedValue(makePhaseGraph());
  getLatestGuestFlowReplayMock.mockRejectedValue(new Error("No stored replay in component test."));
  getTruthModeSummaryMock.mockImplementation(
    (input: { readonly targetType: EvidenceTargetType; readonly targetId: string }) =>
      Promise.resolve(makeTruthSummary(input.targetType, input.targetId)),
  );
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  getLatestRuntimePackageMock.mockReset();
  getEventPhaseGraphMock.mockReset();
  getLatestGuestFlowReplayMock.mockReset();
  getTruthModeSummaryMock.mockReset();
  orbitControlsMock.mockReset();
  useFrameMock.mockReset();
});

function mount(initialEntry = "/dev/trades-hall-visual"): void {
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <TradesHallVisualPage />
    </MemoryRouter>,
  );
}

/** Lets an answered package request and the lazily loaded splat layer reach the page. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.allSettled(getLatestRuntimePackageMock.mock.results.map((result) => result.value as unknown));
    await import("../components/scene/NativeSplatLayer.js");
  });
}

function splatOpacitySlider(): HTMLInputElement {
  const slider = document.querySelector<HTMLInputElement>("#splat-opacity");
  if (slider === null) throw new Error("The splat opacity slider was not rendered.");
  return slider;
}

/** Where the camera stands that the page seated last. */
function seatedCameraPosition(): readonly [number, number, number] {
  const seated = threeStates.filter(({ camera }) => camera.position.copy.mock.calls.length > 0).at(-1);
  if (seated === undefined) throw new Error("The page never seated its camera.");
  const { x, y, z } = seated.camera.position;
  return [x, y, z];
}

/** Lets this many seconds pass in the page's own frame loop, in one frame. */
function runFrame(seconds: number): void {
  const callback = useFrameMock.mock.lastCall?.[0];
  if (callback === undefined) throw new Error("The page asked for no frames.");
  callback({}, seconds);
}

function makeTruthSummary(targetType: EvidenceTargetType, targetId: string): TruthModeSummary {
  const source = targetType === "route"
    ? "Route-clearance evidence is not checked in this evidence summary."
    : `${targetType} evidence summary loaded from Truth Mode data.`;
  return {
    targetType,
    targetId,
    source,
    confidence: targetType === "room" ? "medium" : "low",
    assumption: targetType === "route"
      ? "Route-clearance evidence is not checked; human review is required."
      : "One active planning assumption is linked.",
    evidenceStatus: targetType === "runtime_asset" ? "partial" : "not_checked",
    reviewGate: targetType === "review_gate" ? "One open review gate." : "Human review required.",
    staleState: targetType === "room" ? "current" : "review_due",
    safeWording: ["Planning evidence", "Human review required"],
    humanReviewRequired: true,
    counts: {
      evidenceItems: 1,
      checkResults: 1,
      assumptions: 1,
      reviewGates: 1,
      staleEvents: targetType === "room" ? 0 : 1,
    },
  };
}

function makePhaseGraph(): EventPhaseGraph {
  const eventId = "00000000-0000-4000-8000-000000000001";
  const venueId = "00000000-0000-4000-8000-000000000002";
  const phaseId = "00000000-0000-4000-8000-000000000003";
  const variantId = "00000000-0000-4000-8000-000000000004";
  const configId = "00000000-0000-4000-8000-000000000005";
  const linkId = "00000000-0000-4000-8000-000000000006";
  const now = "2026-06-11T10:00:00.000Z";
  return {
    event: {
      id: eventId,
      venueId,
      createdBy: "00000000-0000-4000-8000-000000000099",
      name: "Smith wedding",
      eventType: "wedding",
      status: "in_planning",
      startsAt: now,
      endsAt: null,
      guestCount: 120,
      clientName: "Smith family",
      notes: null,
      createdAt: now,
      updatedAt: now,
    },
    phases: [{
      id: phaseId,
      eventId,
      spaceId: null,
      templateKey: "dinner",
      name: "Dinner service",
      sortOrder: 0,
      startsAt: "2026-06-11T18:00:00.000Z",
      durationMinutes: 90,
      guestCount: 120,
      opsTasksCount: 7,
      reviewGatesCount: 2,
      densityStatus: "not_checked",
      densityLabel: "Density not checked",
      staffConflictsStatus: "not_checked",
      staffConflictsLabel: "Staff conflicts not checked",
      notes: null,
      createdAt: now,
      updatedAt: now,
    }],
    scenarios: [],
    layoutVariants: [{
      id: variantId,
      eventId,
      configurationId: configId,
      name: "Dinner option A",
      status: "draft",
      guestCount: 120,
      notes: null,
      createdAt: now,
      updatedAt: now,
    }],
    configurationLinks: [{
      id: linkId,
      eventId,
      configurationId: configId,
      layoutVariantId: variantId,
      linkType: "variant_configuration",
      createdAt: now,
    }],
    phaseLayoutSnapshots: [],
  };
}

describe("TradesHallVisualPage", () => {
  it("uses the lean visual scene and capped DPR for mobile and tablet viewports", () => {
    expect(visualCanvasDprForViewportWidth(390)).toEqual([1, 1]);
    expect(visualCanvasDprForViewportWidth(768)).toEqual([0.75, 0.75]);
    expect(visualCanvasDprForViewportWidth(1024)).toEqual([0.75, 0.75]);
    expect(visualCanvasDprForViewportWidth(1440)).toEqual([1, 1]);
    expect(visualCanvasGlForViewportWidth(390)).toEqual({
      antialias: false,
      powerPreference: "high-performance",
    });
    expect(visualCanvasGlForViewportWidth(768)).toEqual({
      antialias: false,
      powerPreference: "high-performance",
    });
    expect(visualCanvasGlForViewportWidth(1024)).toEqual({
      antialias: false,
      powerPreference: "high-performance",
    });
    expect(visualCanvasGlForViewportWidth(1440)).toEqual({
      antialias: true,
      powerPreference: "high-performance",
    });
    expect(shouldUseSmoothVisualControls(390)).toBe(false);
    expect(shouldUseSmoothVisualControls(768)).toBe(false);
    expect(shouldUseSmoothVisualControls(1024)).toBe(false);
    expect(shouldUseSmoothVisualControls(1440)).toBe(true);
    expect(visualMouseButtonsForViewportWidth(768)).toEqual({ LEFT: -1, MIDDLE: -1, RIGHT: -1 });
    expect(visualMouseButtonsForViewportWidth(1440)).toBeUndefined();
  });

  it("demand-renders the runtime canvas with capped DPR and high-performance GPU preference", () => {
    mount();
    const canvas = screen.getByTestId("visual-canvas");
    expect(canvas.getAttribute("data-frameloop")).toBe("demand");
    expect(canvas.getAttribute("data-dpr")).toBe("[1,1]");
    expect(canvas.getAttribute("data-antialias")).toBe("true");
    expect(canvas.getAttribute("data-power-preference")).toBe("high-performance");
    expect(canvas.getAttribute("data-performance-min")).toBe("0.25");
    expect(canvas.getAttribute("data-performance-debounce")).toBe("180");
    expect(orbitControlsMock).toHaveBeenCalledWith(expect.objectContaining({
      enableDamping: false,
      mouseButtons: { LEFT: -1, MIDDLE: -1, RIGHT: -1 },
    }));
  });

  it("renders the internal command shell empty state without mounting a native splat asset", () => {
    mount();
    expect(screen.getByText("Venviewer")).toBeTruthy();
    expect(screen.getByText("Truth Mode")).toBeTruthy();
    expect(screen.getByText("Event Phase Graph")).toBeTruthy();
    expect(screen.getByText("Guest Flow Replay")).toBeTruthy();
    expect(screen.getAllByText("Overlays").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Expand Overlay controls" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Expand Overlay controls" }));
    expect(screen.getByRole("button", { name: "Expand View status" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Expand View status" }));
    expect(screen.getByLabelText("Visual view status")).toBeTruthy();
    expect(screen.getByLabelText("Current visual view: 3D")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "3D view" })).toBeNull();
    expect(screen.queryByRole("button", { name: "2D view" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Current mode/i })).toBeNull();
    expect(screen.getByText(/Simulated guest flow .* planning evidence/i)).toBeTruthy();
    expect(screen.getByText("Simulated guest flow - planning support")).toBeTruthy();
    expect(screen.getByText(/Bottleneck score/i)).toBeTruthy();
    expect(screen.getByLabelText("Replay controls")).toBeTruthy();
    expect(screen.getByLabelText("Replay progress")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
    expect(screen.getByText(/Human review required before operational reliance/i)).toBeTruthy();
    expect(screen.getByText("Internal command shell demo")).toBeTruthy();
    expect(screen.getByText("Internal demo phase fixture")).toBeTruthy();
    expect(screen.getAllByText(/Density not checked/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Staff conflicts not checked/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText("No real asset loaded yet").length).toBeGreaterThan(0);
    expect(screen.getByTestId("visual-room-mesh").getAttribute("data-detail")).toBe("lean");
    expect(screen.getByTestId("visual-room-mesh").getAttribute("data-variant")).toBe("grand-hall");
    expect(screen.queryByTestId("native-splat-layer")).toBeNull();
  });

  it("requests the Grand Hall runtime package by default", async () => {
    mount();
    await waitFor(() => {
      expect(getLatestRuntimePackageMock).toHaveBeenCalledWith({
        venue: "trades-hall",
        room: "grand-hall",
      });
    });
  });

  it("loads Truth Mode summary for the selected table by default", async () => {
    mount();
    await waitFor(() => {
      expect(getTruthModeSummaryMock).toHaveBeenCalledWith({
        targetType: "table",
        targetId: "table-12",
      });
      expect(screen.getByText("table evidence summary loaded from Truth Mode data.")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Selected table" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Selected route" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Selected room" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Runtime asset" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Review gate" })).toBeTruthy();
  });

  it("switches Truth Mode selection to route evidence", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Selected route" }));
    await waitFor(() => {
      expect(getTruthModeSummaryMock).toHaveBeenCalledWith({
        targetType: "route",
        targetId: "dinner:route-clearance",
      });
      expect(screen.getAllByText(/Route-clearance evidence is not checked/i).length).toBeGreaterThan(0);
    });
    expect(screen.getByRole("button", { name: "Selected route" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("requests the Robert Adam Room package from query params", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=robert-adam-room");
    expect(screen.getAllByText(/Robert Adam Room/i).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(getLatestRuntimePackageMock).toHaveBeenCalledWith({
        venue: "trades-hall",
        room: "robert-adam-room",
      });
    });
  });

  it("requests the Saloon package from query params", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=saloon");
    expect(screen.getAllByText(/Saloon/i).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(getLatestRuntimePackageMock).toHaveBeenCalledWith({
        venue: "trades-hall",
        room: "saloon",
      });
    });
  });

  it("requests the Reception Room package from query params", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=reception-room");
    expect(screen.getAllByText(/Reception Room/i).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(getLatestRuntimePackageMock).toHaveBeenCalledWith({
        venue: "trades-hall",
        room: "reception-room",
      });
    });
  });

  it("requests the Lady Convenor's Room package from query params", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=lady-convenors-room");
    expect(screen.getAllByText(/Lady Convenor's Room/i).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(getLatestRuntimePackageMock).toHaveBeenCalledWith({
        venue: "trades-hall",
        room: "lady-convenors-room",
      });
    });
  });

  it("requests the North Gallery package from query params", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=north-gallery");
    expect(screen.getAllByText(/North Gallery/i).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(getLatestRuntimePackageMock).toHaveBeenCalledWith({
        venue: "trades-hall",
        room: "north-gallery",
      });
    });
  });

  it("requests the South Gallery package from query params", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=south-gallery");
    expect(screen.getAllByText(/South Gallery/i).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(getLatestRuntimePackageMock).toHaveBeenCalledWith({
        venue: "trades-hall",
        room: "south-gallery",
      });
    });
  });

  it("mounts a registry runtime package only after the API returns one", async () => {
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("robert-adam-room"));
    render(
      <MemoryRouter initialEntries={["/dev/trades-hall-visual?venue=trades-hall&room=robert-adam-room"]}>
        <TradesHallVisualPage />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("native-splat-layer").textContent).toBe(
        "https://assets.example/robert-adam-room/scene.ply",
      );
    });
  });

  it("retains decoded alignment bounds while waiting for every real draw", async () => {
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("reception-room"));
    mount("/dev/trades-hall-visual?venue=trades-hall&room=reception-room");
    await screen.findByTestId("native-splat-layer");
    const source = [...nativeLayers.values()][0];
    if (source === undefined) throw new Error("Expected a runtime source");
    const originalScale = source.scale;
    act(() => { source.onLoad?.({ url: source.url, splatCount: 1234, localBounds: { min: [-2, -3, -1], max: [2, 3, 2] } }); });
    expect(nativeLayers.get(source.url)?.scale).not.toBe(originalScale);
    expect(screen.getAllByText("Loading runtime asset chunks (1/1)").length).toBeGreaterThan(0);
    expect(screen.queryByText(/\(1,234 splats\)/u)).toBeNull();
    act(() => { source.onRendered?.(source.url); });
    expect(screen.getByText(/\(1,234 splats\)/u)).toBeDefined();
    expect(screen.queryByText("Loading runtime asset chunks (1/1)")).toBeNull();
  });

  it("retains an early draw until metadata arrives and never overwrites a renderer error with success", async () => {
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("reception-room"));
    mount("/dev/trades-hall-visual?venue=trades-hall&room=reception-room");
    await screen.findByTestId("native-splat-layer");
    const source = [...nativeLayers.values()][0];
    if (source === undefined) throw new Error("Expected a runtime source");
    act(() => { source.onRendered?.(source.url); });
    expect(screen.getAllByText("Loading runtime asset chunks (0/1)").length).toBeGreaterThan(0);
    act(() => { source.onLoad?.({ url: source.url, splatCount: 1234, localBounds: null }); });
    expect(screen.getByText(/\(1,234 splats\)/u)).toBeDefined();
    act(() => {
      source.onError?.({ url: source.url, error: new Error("Native upload failed") });
      source.onLoad?.({ url: source.url, splatCount: 1234, localBounds: null });
      source.onRendered?.(source.url);
    });
    // Beside the capture, and in the top bar, which used to say "No real asset loaded yet".
    expect(screen.getAllByText("Native upload failed")).toHaveLength(2);
    expect(screen.queryByText(/\(1,234 splats\)/u)).toBeNull();
  });

  it("has the slider at full in the very drawing that first names a capture", async () => {
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("robert-adam-room"));
    mount("/dev/trades-hall-visual?venue=trades-hall&room=robert-adam-room");
    const asDrawn: string[] = [];
    onEachDrawing(() => {
      if (screen.queryByText(/^Current URL: https:/u) !== null) asDrawn.push(splatOpacitySlider().value);
    });
    await screen.findByText(/^Current URL: https:/u);
    await waitFor(() => { expect(splatOpacitySlider().value).toBe("1"); });
    expect(asDrawn[0]).toBe("1");
  });

  // T-1041: the renderer reports a first picture only from a layer drawn at
  // full opacity, so a layer that has not been drawn yet must be given it.
  it("draws a layer in full until its first picture, whatever the slider says", async () => {
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("robert-adam-room"));
    mount("/dev/trades-hall-visual?venue=trades-hall&room=robert-adam-room");
    await screen.findByTestId("native-splat-layer");
    const source = [...nativeLayers.values()][0];
    if (source === undefined) throw new Error("Expected a runtime source");
    const slider = splatOpacitySlider();

    fireEvent.change(slider, { target: { value: "0.5" } });
    expect(nativeLayers.get(source.url)?.opacity).toBe(1);
    expect(slider.value).toBe("0.5");
    expect(slider.disabled).toBe(false);

    act(() => { source.onRendered?.(source.url); });
    expect(nativeLayers.get(source.url)?.opacity).toBe(0.5);
    expect(screen.getAllByText("Loading runtime asset chunks (0/1)").length).toBeGreaterThan(0);

    act(() => { source.onLoad?.({ url: source.url, splatCount: 1234, localBounds: null }); });
    expect(screen.queryByText(/Loading runtime asset chunks/u)).toBeNull();
    expect(nativeLayers.get(source.url)?.opacity).toBe(0.5);
    expect(slider.value).toBe("0.5");
  });

  it("gives each layer the slider's opacity from its own first picture on", async () => {
    const urls = ["https://assets.example/robert-adam-room/a.ply", "https://assets.example/robert-adam-room/b.ply"] as const;
    getLatestRuntimePackageMock.mockResolvedValue({ ...makeRuntimePackage("robert-adam-room"), visualAssetUrls: urls });
    mount("/dev/trades-hall-visual?venue=trades-hall&room=robert-adam-room");
    await waitFor(() => { expect(screen.getAllByTestId("native-splat-layer")).toHaveLength(2); });
    const opacities = (): readonly (number | undefined)[] => urls.map((url) => nativeLayers.get(url)?.opacity);

    fireEvent.change(splatOpacitySlider(), { target: { value: "0.5" } });
    act(() => { nativeLayers.get(urls[0])?.onRendered?.(urls[0]); });
    expect(opacities()).toEqual([0.5, 1]);

    act(() => { nativeLayers.get(urls[1])?.onRendered?.(urls[1]); });
    expect(opacities()).toEqual([0.5, 0.5]);
  });

  it("does not mount the procedural Grand Hall room when a registered runtime package is active", async () => {
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("reception-room"));
    render(
      <MemoryRouter initialEntries={["/dev/trades-hall-visual?venue=trades-hall&room=reception-room"]}>
        <TradesHallVisualPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("native-splat-layer").textContent).toBe(
        "https://assets.example/reception-room/scene.ply",
      );
    });
    expect(screen.queryByTestId("visual-room-mesh")).toBeNull();
    // A REGISTERED package carries its own alignment, so it must NOT be framed
    // by the staged capture's derived camera — that camera belongs to a
    // different XGRIDS walk. The generic overview camera is correct here.
    const derived = runtimeAssetCameraViewForRoom("reception-room", "package");
    expect(orbitControlsMock).toHaveBeenCalledWith(expect.objectContaining({
      enableDamping: true,
      dampingFactor: derived.dampingFactor,
      target: derived.target,
      minDistance: derived.minDistance,
      maxDistance: derived.maxDistance,
      panSpeed: derived.panSpeed,
      rotateSpeed: derived.rotateSpeed,
      zoomSpeed: derived.zoomSpeed,
      minPolarAngle: derived.minPolarAngle,
      maxPolarAngle: derived.maxPolarAngle,
    }));
    const runtimeControlsProps = orbitControlsMock.mock.calls
      .map(([props]) => props)
      .find((props) => Array.isArray(props["target"]) && props["target"][1] === derived.target[1]);
    expect(runtimeControlsProps?.["onStart"]).toEqual(expect.any(Function));
  });

  it("mounts one layer per served tile when an operator asks with ?staged=1", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=reception-room&staged=1");
    await waitFor(() => {
      expect(screen.getAllByTestId("native-splat-layer").length).toBeGreaterThan(0);
    });
    const urls = screen.getAllByTestId("native-splat-layer").map((node) => node.textContent ?? "");
    // Real captured tiles, served under this room's own namespace.
    expect(urls.every((url) => url.startsWith("/splats/trades-hall/reception-room/"))).toBe(true);
    // One level only: an LCC2 level is a whole-room copy, so the staged
    // bundle's finest level plus the sky shell is what reaches the renderer.
    expect(urls).toHaveLength(roomSplatServedTileCount("reception-room"));
    const bundle = roomSplatBundle("reception-room");
    const byFile = new Map((bundle?.tiles ?? []).map((tile) => [tile.file, tile]));
    for (const url of urls) {
      const tile = byFile.get(url.split("/").pop() ?? "");
      expect(tile, url).toBeDefined();
      if (tile !== undefined && !tile.isEnvironment) expect(tile.lodLevel, url).toBe(bundle?.finestLevel);
    }
  });

  it("says a staged capture is unregistered rather than letting it read as reviewed", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=reception-room&staged=1");
    await waitFor(() => {
      expect(screen.getAllByTestId("native-splat-layer").length).toBeGreaterThan(0);
    });
    const bodyText = document.body.textContent ?? "";
    expect(bodyText).not.toMatch(/human reviewed/i);
    expect(bodyText).not.toMatch(/survey-grade/i);
    expect(bodyText).not.toMatch(/photoreal/i);
  });

  it("still refuses a manual splatUrl even when staged capture is opted into", async () => {
    mount("/dev/trades-hall-visual?room=reception-room&staged=1&splatUrl=https%3A%2F%2Fassets.venviewer.test%2Fscene.ply");
    await waitFor(() => {
      expect(screen.getAllByTestId("native-splat-layer").length).toBeGreaterThan(0);
    });
    // The opt-in permits the room's OWN capture, never a URL from the address bar.
    const urls = screen.getAllByTestId("native-splat-layer").map((node) => node.textContent ?? "");
    expect(urls.some((url) => url.includes("assets.venviewer.test"))).toBe(false);
  });

  // T-1041: the staged captures are of Trades Hall's own rooms, so no other
  // venue's address, and no room the page does not know, may draw one.
  it("draws no staged capture under another venue's name", async () => {
    mount("/dev/trades-hall-visual?venue=other-hall&room=grand-hall&staged=1");
    await waitFor(() => {
      expect(getLatestRuntimePackageMock).toHaveBeenCalledWith({ venue: "other-hall", room: "grand-hall" });
    });
    await settle();
    expect(screen.queryAllByTestId("native-splat-layer")).toHaveLength(0);
    expect(screen.getByTestId("visual-room-mesh")).toBeTruthy();
  });

  it("draws no staged capture for a room it does not know", async () => {
    mount("/dev/trades-hall-visual?venue=trades-hall&room=nowhere&staged=1");
    await settle();
    expect(screen.queryAllByTestId("native-splat-layer")).toHaveLength(0);
    expect(screen.getByTestId("visual-room-mesh")).toBeTruthy();
    expect(screen.getAllByText("Unsupported room query; showing procedural planning context.").length).toBeGreaterThan(0);
    // The page asks for no package either: there is no room to ask about.
    expect(getLatestRuntimePackageMock).not.toHaveBeenCalled();
  });

  it("still draws the package that the API answers with for another venue", async () => {
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("grand-hall"));
    mount("/dev/trades-hall-visual?venue=other-hall&room=grand-hall&staged=1");
    await waitFor(() => {
      expect(screen.getAllByTestId("native-splat-layer").map((node) => node.textContent)).toEqual([
        "https://assets.example/grand-hall/scene.ply",
      ]);
    });
  });

  // T-1041: the staged capture's placement and camera belong to its own scan.
  it("gives a package that arrives later its own placement and camera", async () => {
    const room = "grand-hall";
    const staged = runtimeAssetViewTransformForRoom(room, "staged");
    const plain = runtimeAssetViewTransformForRoom(room, "package");
    const stagedCamera = runtimeAssetCameraViewForRoom(room, "staged");
    const plainCamera = runtimeAssetCameraViewForRoom(room, "package");
    expect(staged.position).not.toEqual(plain.position);
    expect(staged.rotation).not.toEqual(plain.rotation);
    expect(stagedCamera.target).not.toEqual(plainCamera.target);

    let answer: ((value: RuntimePackage) => void) | undefined;
    getLatestRuntimePackageMock.mockReturnValue(new Promise<RuntimePackage>((resolve) => { answer = resolve; }));
    mount(`/dev/trades-hall-visual?venue=trades-hall&room=${room}&staged=1`);
    await waitFor(() => {
      expect(screen.getAllByTestId("native-splat-layer")).toHaveLength(roomSplatServedTileCount(room));
    });
    expect([...nativeLayers.values()][0]).toMatchObject({ position: staged.position, rotation: staged.rotation });
    expect(orbitControlsMock.mock.lastCall?.[0]["target"]).toEqual(stagedCamera.target);

    const registered = makeRuntimePackage(room);
    await act(async () => {
      answer?.(registered);
      await Promise.resolve();
    });

    const url = registered.primaryVisualAssetUrl ?? "";
    expect(screen.getAllByTestId("native-splat-layer").map((node) => node.textContent)).toEqual([url]);
    expect(nativeLayers.get(url)).toMatchObject({
      position: plain.position,
      rotation: plain.rotation,
      scale: plain.scale,
    });
    expect(orbitControlsMock.mock.lastCall?.[0]["target"]).toEqual(plainCamera.target);
  });

  // T-1041: a staged capture's camera starts further back and glides in.
  describe("the camera's arrival in a staged room", () => {
    const room = "grand-hall";
    const view = runtimeAssetCameraViewForRoom(room, "staged");

    afterEach(() => { vi.unstubAllGlobals(); });

    async function openStagedRoom(reducedMotion: boolean): Promise<void> {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: reducedMotion && query === "(prefers-reduced-motion: reduce)",
      }));
      mount(`/dev/trades-hall-visual?venue=trades-hall&room=${room}&staged=1`);
      await waitFor(() => {
        expect(screen.getAllByTestId("native-splat-layer")).toHaveLength(roomSplatServedTileCount(room));
      });
      // The layers are on the page a moment before the camera of that render is seated.
      await settle();
    }

    it("seats the camera at once for somebody who asked for less motion", async () => {
      expect(view.arrivalPosition).not.toEqual(view.position);
      await openStagedRoom(true);
      expect(seatedCameraPosition()).toEqual(view.position);
      runFrame(0.7);
      expect(seatedCameraPosition()).toEqual(view.position);
      expect(threeStates.some(({ camera }) => camera.position.lerpVectors.mock.calls.length > 0)).toBe(false);
    });

    it("lets the camera glide in for everybody else", async () => {
      await openStagedRoom(false);
      expect(seatedCameraPosition()).toEqual(view.arrivalPosition);
      runFrame(view.arrivalDurationMs / 1000);
      expect(seatedCameraPosition()[2]).toBeCloseTo(view.position[2], 6);
    });
  });

  it("ignores manual splatUrl query params and keeps the procedural fallback", () => {
    mount("/dev/trades-hall-visual?splatUrl=https%3A%2F%2Fassets.venviewer.test%2Fscene.ply");
    expect(screen.queryByTestId("native-splat-layer")).toBeNull();
    expect(screen.getByTestId("visual-room-mesh").getAttribute("data-detail")).toBe("lean");
    expect(screen.getAllByText("No real asset loaded yet").length).toBeGreaterThan(0);
    expect(screen.getByText(/Manual runtime URLs are disabled/i)).toBeTruthy();
  });

  it("does not present production or verification claims", () => {
    mount();
    const bodyText = document.body.textContent;
    expect(bodyText).not.toMatch(/Black Label/i);
    expect(bodyText).not.toMatch(/production ready/i);
    expect(bodyText).not.toMatch(/real Trades Hall loaded/i);
    expect(bodyText).not.toMatch(/photoreal/i);
    expect(bodyText).not.toMatch(/survey-grade/i);
    expect(bodyText).not.toMatch(/legally compliant/i);
    expect(bodyText).not.toMatch(/fire approved/i);
    expect(bodyText).not.toMatch(/certified safe/i);
    expect(bodyText).not.toMatch(/approved for occupancy/i);
    expect(bodyText).not.toMatch(/guaranteed accessible/i);
  });

  it("renders worker/fallback replay status and lets operators scrub playback", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Expand Overlay controls" }));
    await waitFor(() => {
      expect(screen.getAllByText(/Deterministic fallback replay|Worker replay generated/i).length).toBeGreaterThan(0);
    });

    const slider = screen.getByLabelText("Replay progress");
    expect(slider).toBeInstanceOf(HTMLInputElement);
    if (!(slider instanceof HTMLInputElement)) {
      throw new Error("Replay progress control must be an input.");
    }
    fireEvent.change(slider, { target: { value: "15" } });
    expect(slider.value).toBe("15");
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
  });

  it("switches mesh, splat, and hybrid layer state", () => {
    mount();
    expect(screen.getByRole("button", { name: /Hybrid/i }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: /Splat/i }));
    expect(screen.getByRole("button", { name: /Splat/i }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("visual-room-mesh")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Mesh/i }));
    expect(screen.getByRole("button", { name: /Mesh/i }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("visual-room-mesh").getAttribute("data-detail")).toBe("lean");
  });

  // Mesh and Hybrid lit up and changed nothing while a capture was drawn.
  describe("the layer buttons beside a capture", () => {
    const room = "robert-adam-room";
    async function openWithCapture(): Promise<NativeSplatLayerProps> {
      getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage(room));
      mount(`/dev/trades-hall-visual?venue=trades-hall&room=${room}`);
      await screen.findByTestId("native-splat-layer");
      const source = [...nativeLayers.values()][0];
      if (source === undefined) throw new Error("Expected a runtime source");
      return source;
    }
    const layerButton = (name: string): HTMLElement => screen.getByRole("button", { name });

    it("offers no outline while the capture is drawn, and says why", async () => {
      await openWithCapture();
      for (const name of ["Mesh", "Hybrid"]) {
        const button = layerButton(name);
        expect(button.getAttribute("aria-disabled")).toBe("true");
        const why = document.getElementById(button.getAttribute("aria-describedby") ?? "");
        expect(why?.textContent).toBe("The capture is drawn without the outline.");
        fireEvent.click(button);
        expect(button.getAttribute("aria-pressed")).toBe("false");
      }
      expect(layerButton("Splat").getAttribute("aria-pressed")).toBe("true");
      expect(layerButton("Splat").getAttribute("aria-disabled")).toBeNull();
      expect(screen.queryByTestId("visual-room-mesh")).toBeNull();
    });

    it("gives the outline and its buttons back when the capture cannot be drawn", async () => {
      const source = await openWithCapture();
      // Pressed while it can change nothing, it changes nothing later either.
      fireEvent.click(layerButton("Mesh"));
      act(() => { source.onError?.({ url: source.url, error: new Error("Native upload failed") }); });
      expect(screen.queryByTestId("native-splat-layer")).toBeNull();
      expect(screen.getByTestId("visual-room-mesh")).toBeTruthy();
      expect(screen.queryByText("The capture is drawn without the outline.")).toBeNull();
      expect(layerButton("Hybrid").getAttribute("aria-pressed")).toBe("true");
      expect(screen.getAllByText("Native upload failed").length).toBeGreaterThan(0);
      fireEvent.click(layerButton("Splat"));
      expect(screen.queryByTestId("visual-room-mesh")).toBeNull();
      fireEvent.click(layerButton("Mesh"));
      expect(screen.getByTestId("visual-room-mesh")).toBeTruthy();
    });
  });

  // The Grand Hall's outline and overlays stood in for these four rooms.
  it.each([
    ["north-gallery", "North Gallery"],
    ["south-gallery", "South Gallery"],
    ["lady-convenors-room", "Lady Convenor's Room"],
    ["deacon-conveners-room", "Deacon Convener's Room"],
  ])("draws no other room's outline for %s, and says that it has none", async (room, label) => {
    mount(`/dev/trades-hall-visual?venue=trades-hall&room=${room}`);
    await settle();
    expect(screen.queryByTestId("visual-room-mesh")).toBeNull();
    expect(document.querySelector(".visual-flow-line")).toBeNull();
    expect(screen.queryAllByRole("button", { name: "Minimize Route clearance" })).toHaveLength(0);
    expect(screen.getByText(`No outline is recorded for the ${label}. Neither the room nor its planning overlays are drawn.`)).toBeTruthy();
  });

  it("draws the capture of a room without an outline, and takes the notice away", async () => {
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("north-gallery"));
    mount("/dev/trades-hall-visual?venue=trades-hall&room=north-gallery");
    expect(screen.getByText(/No outline is recorded for the North Gallery/u)).toBeTruthy();
    await screen.findByTestId("native-splat-layer");
    expect(screen.queryByText(/No outline is recorded/u)).toBeNull();
  });

  it("claims no draft was saved", () => {
    mount();
    expect(screen.queryByText(/save status|draft saved/iu)).toBeNull();
  });

  // The registered package is an administrator's read, and the page asked for
  // it before anybody's sign-in had reached it.
  describe("whose sign-in the page's reads go out with", () => {
    const person = (id: string): AuthUser => ({ id, email: `${id}@venue.test`, role: "admin", platformRole: "admin", venueId: null, name: id });
    const eventId = "00000000-0000-4000-8000-000000000001";
    const reads = [getLatestRuntimePackageMock, getEventPhaseGraphMock, getTruthModeSummaryMock, getLatestGuestFlowReplayMock];
    const packageRow = (): string | null | undefined => screen.getByText("Package", { selector: "span" }).parentElement?.querySelector("strong")?.textContent;

    it("asks nothing before it knows who is signed in, then asks once", async () => {
      useAuthStore.setState({ user: null, isLoading: true });
      mount(`/dev/trades-hall-visual?eventId=${eventId}`);
      await settle();
      for (const read of reads) expect(read).not.toHaveBeenCalled();
      expect(screen.queryByLabelText("AI Truth Mode draft")).toBeNull();
      expect(packageRow()).toBe("not read yet");

      act(() => { useAuthStore.setState({ user: person("ada"), isAuthenticated: true, isLoading: false }); });
      await waitFor(() => { for (const read of reads) expect(read).toHaveBeenCalled(); });
      await settle();
      expect(getLatestRuntimePackageMock).toHaveBeenCalledTimes(1);
      expect(getEventPhaseGraphMock).toHaveBeenCalledTimes(1);
      expect(getTruthModeSummaryMock).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("AI Truth Mode draft")).toBeTruthy();
      expect(packageRow()).toBe("none");
    });

    it("lets go of one person's package and asks again for the next", async () => {
      useAuthStore.setState({ user: person("ada"), isAuthenticated: true });
      getLatestRuntimePackageMock.mockResolvedValueOnce(makeRuntimePackage("robert-adam-room"));
      mount("/dev/trades-hall-visual?venue=trades-hall&room=robert-adam-room");
      await screen.findByTestId("native-splat-layer");
      getLatestRuntimePackageMock.mockRejectedValueOnce(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
      act(() => { useAuthStore.setState({ user: person("bea") }); });
      expect(screen.queryByTestId("native-splat-layer")).toBeNull();
      await settle();
      expect(getLatestRuntimePackageMock).toHaveBeenCalledTimes(2);
      expect(packageRow()).toBe("not read");
    });

    it.each([
      [401, "The registered package was not read: only a signed-in Venviewer administrator can load it."],
      [403, "The registered package was not read: only a signed-in Venviewer administrator can load it."],
      [500, "The registered package could not be read. Reload to try again."],
    ])("says that a package was not read when the answer is %i, not that there is none", async (status, words) => {
      getLatestRuntimePackageMock.mockRejectedValue(new ApiError(status, "Refused", "REFUSED"));
      mount();
      await waitFor(() => { expect(screen.getAllByText(words).length).toBeGreaterThan(0); });
      expect(screen.queryByText("No real asset loaded yet")).toBeNull();
      expect(packageRow()).toBe("not read");
      expect(screen.getByTestId("visual-room-mesh")).toBeTruthy();
    });

    it("keeps a staged capture's own words when the package was refused", async () => {
      getLatestRuntimePackageMock.mockRejectedValue(new ApiError(401, "Refused", "UNAUTHORIZED"));
      mount("/dev/trades-hall-visual?venue=trades-hall&room=reception-room&staged=1");
      await waitFor(() => { expect(packageRow()).toBe("not read"); });
      expect(screen.queryByText(/The registered package/u)).toBeNull();
      expect(screen.getAllByText(/Loading runtime asset/u).length).toBeGreaterThan(0);
    });
  });

  // Below 1121 px the top bar has no cell for it and the evidence panel is
  // far down the page, so nothing in view said what the canvas shows.
  it.each([1120, 390])("says what is on the canvas in a line of its own at %i px", async (width) => {
    window.innerWidth = width;
    getLatestRuntimePackageMock.mockResolvedValue(makeRuntimePackage("robert-adam-room"));
    mount("/dev/trades-hall-visual?venue=trades-hall&room=robert-adam-room");
    const line = document.querySelector(".visual-evidence-line");
    expect(line?.textContent).toBe("Robert Adam RoomNo real asset loaded yet");
    await screen.findByTestId("native-splat-layer");
    const source = [...nativeLayers.values()][0];
    if (source === undefined) throw new Error("Expected a runtime source");
    expect(line?.textContent).toBe("Robert Adam RoomLoading runtime asset chunks (0/1)");
    act(() => {
      source.onLoad?.({ url: source.url, splatCount: 1234, localBounds: null });
      source.onRendered?.(source.url);
    });
    expect(line?.textContent).toBe("Robert Adam RoomRuntime asset loaded, not yet verified/signed.");
  });

  it("needs no such line where the top bar has the cell", () => {
    mount();
    expect(document.querySelector(".visual-evidence-line")).toBeNull();
    expect(document.querySelector(".visual-runtime-status")?.textContent).toBe("No real asset loaded yet");
  });

  it("runs the guest simulation once, however many phases are looked at", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Expand Overlay controls" }));
    await waitFor(() => {
      expect(screen.getAllByText(/Deterministic fallback replay|Worker replay generated/i).length).toBeGreaterThan(0);
    });
    for (const name of [/Bar queue/i, /Dinner/i, /Bar queue/i]) {
      const [card] = screen.getAllByRole("button", { name });
      if (card === undefined) throw new Error("Expected a phase card");
      fireEvent.click(card);
      await settle();
    }
    expect(runReplayMock).toHaveBeenCalledTimes(1);
  });

  it("runs it once for an event's own phases too, each of which is asked for its stored replay", async () => {
    const graph = makePhaseGraph();
    const [dinner] = graph.phases;
    if (dinner === undefined) throw new Error("Expected a phase");
    const drinks = { ...dinner, id: "00000000-0000-4000-8000-000000000013", name: "Drinks reception", templateKey: null, sortOrder: 1 };
    getEventPhaseGraphMock.mockResolvedValue({ ...graph, phases: [dinner, drinks] });
    mount(`/dev/trades-hall-visual?eventId=${graph.event.id}`);
    for (const phase of [dinner, drinks, dinner]) {
      const [card] = await screen.findAllByRole("button", { name: new RegExp(phase.name, "u") });
      if (card === undefined) throw new Error("Expected a phase card");
      fireEvent.click(card);
      await waitFor(() => { expect(getLatestGuestFlowReplayMock).toHaveBeenLastCalledWith(expect.objectContaining({ phaseId: phase.id })); });
      await settle();
    }
    await waitFor(() => { expect(runReplayMock).toHaveBeenCalled(); });
    await settle();
    expect(runReplayMock).toHaveBeenCalledTimes(1);
  });

  it("lets operators minimize floating controls and callouts", () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/dev/trades-hall-visual"]}>
        <TradesHallVisualPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Expand Overlay controls" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Minimize Visual layer" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Expand View status" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Minimize Route clearance" }).length).toBe(2);

    const overlayWidget = container.querySelector<HTMLElement>("[data-floating-widget-id='visual-overlay-legend']");
    if (overlayWidget === null) throw new Error("Overlay widget shell was not rendered.");
    expect(overlayWidget.getAttribute("data-minimized")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Expand Overlay controls" }));
    expect(overlayWidget.getAttribute("data-minimized")).toBe("false");
    expect(screen.getByLabelText("Replay controls")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Minimize Overlay controls" }));
    expect(overlayWidget.getAttribute("data-minimized")).toBe("true");
    expect(screen.getAllByText("Overlays").length).toBeGreaterThan(0);
  });

  it("auto-compacts visual widgets and clears overlay clutter while the camera moves", () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/dev/trades-hall-visual"]}>
        <TradesHallVisualPage />
      </MemoryRouter>,
    );

    expect(container.querySelector(".visual-flow-line")).not.toBeNull();
    const layerWidget = container.querySelector<HTMLElement>("[data-floating-widget-id='visual-layer-controls']");
    const routeCallout = container.querySelector<HTMLElement>("[data-floating-widget-id='visual-callout-route-clearance-a']");
    expect(layerWidget?.getAttribute("data-auto-compact")).toBe("false");
    expect(routeCallout?.getAttribute("data-auto-compact")).toBe("false");

    const latestCall = orbitControlsMock.mock.calls[orbitControlsMock.mock.calls.length - 1];
    const controlsProps = latestCall?.[0];
    const onStart = controlsProps?.["onStart"];
    if (typeof onStart !== "function") {
      throw new Error("Visual camera controls must expose an onStart handler.");
    }

    act(() => {
      (onStart as () => void)();
    });

    expect(container.querySelector(".visual-flow-line")).toBeNull();
    expect(layerWidget?.getAttribute("data-auto-compact")).toBe("true");
    expect(routeCallout?.getAttribute("data-auto-compact")).toBe("true");
    expect(routeCallout?.getAttribute("data-minimized")).toBe("false");
  });

  it("allows the event phase graph to select a phase", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Bar queue/i }));
    expect(screen.getByText(/Grand Hall \/ Bar queue/i)).toBeTruthy();
  });

  it("renders real event phase data when an event id is provided", async () => {
    mount("/dev/trades-hall-visual?eventId=00000000-0000-4000-8000-000000000001");

    await waitFor(() => {
      expect(getEventPhaseGraphMock).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000001");
      expect(screen.getByText("Live event phase data")).toBeTruthy();
    });
    expect(screen.getByText("Dinner service")).toBeTruthy();
    expect(screen.getByText("Guests 120 guests")).toBeTruthy();
    expect(screen.getByText("Ops tasks 7")).toBeTruthy();
    expect(screen.getByText("Review gates 2")).toBeTruthy();
    expect(screen.getAllByText(/Density not checked/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Staff conflicts not checked/i).length).toBeGreaterThan(0);
  });

  it("lets insight cards change the active command mode", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Ops Compiler/i }));
    expect(screen.getByRole("button", { name: "Ops" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps fixture-only Spark sources out of the command shell source", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const source = await fs.readFile(path.resolve("src/pages/TradesHallVisualPage.tsx"), "utf-8");
    expect(source).not.toContain("textSplats");
  });

  it("does not wire manual runtime asset URLs into the room visual route", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const source = await fs.readFile(path.resolve("src/pages/TradesHallVisualPage.tsx"), "utf-8");
    expect(source).not.toContain("MANUAL_RUNTIME_ASSET_OVERRIDE_ENABLED");
    expect(source).not.toContain("runtimeSplatUrlFromSearchParams");
    expect(source).not.toContain("setSearchParams");
    expect(source).toContain("Manual runtime URLs are disabled here");
  });
});
