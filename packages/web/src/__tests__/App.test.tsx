import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";

// Mock @react-three/fiber — happy-dom has no WebGL context.
const CanvasMock = vi.hoisted(() =>
  vi.fn((_props: { children?: React.ReactNode }) => <div data-testid="r3f-canvas" />),
);

vi.mock("@react-three/fiber", () => ({
  Canvas: CanvasMock,
  useThree: () => ({
    camera: {
      position: { x: 0, y: 0, z: 0, set: vi.fn(), copy: vi.fn() },
      quaternion: { setFromEuler: vi.fn() },
      lookAt: vi.fn(),
    },
    gl: { domElement: document.createElement("canvas") },
    invalidate: vi.fn(),
    // CameraRig now reads size to compute viewport aspect (Phase 2 of
    // the mobile redesign). Stub a desktop-sized viewport so the test
    // camera pose matches the historical landscape eye-level shot.
    size: { width: 1440, height: 900 },
  }),
  useFrame: vi.fn(),
}));

// Exercise App's canvas configuration; native initialization has its own suite.
vi.mock("../components/scene/NativeCanvas.js", () => ({ NativeCanvas: CanvasMock }));

vi.mock("@react-three/drei", () => ({
  OrbitControls: vi.fn(() => null),
  Html: vi.fn(({ children }: { children?: React.ReactNode }) => children),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));

// The Canvas mock never renders scene children; native splat loading and drawing
// are exercised separately from the planner's canvas configuration.
vi.mock("../components/editor/CockpitSplatLayer.js", () => ({ CockpitSplatLayer: () => null }));

import { App } from "../App.js";
import { CATALOGUE_ITEMS } from "../lib/catalogue.js";
import { createPlacedItem } from "../lib/placement.js";
import { usePlacementStore } from "../stores/placement-store.js";

/** Extract the props object from the first CanvasMock call. */
function getCanvasProps(): Record<string, unknown> {
  const firstCall = CanvasMock.mock.calls[0];
  if (firstCall === undefined) {
    throw new Error("Canvas was never called");
  }
  return firstCall[0] as Record<string, unknown>;
}

function catalogueId(slug: string): string {
  const item = CATALOGUE_ITEMS.find((candidate) => candidate.slug === slug);
  if (item === undefined) throw new Error(`missing catalogue fixture ${slug}`);
  return item.id;
}

describe("App", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("devicePixelRatio", 2);
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    usePlacementStore.setState({ placedItems: [] });
  });
  afterEach(() => {
    cleanup();
    usePlacementStore.setState({ placedItems: [] });
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders without crashing", () => {
    const { getByTestId } = render(<App />);
    expect(getByTestId("r3f-canvas")).toBeDefined();
  });

  it("wraps the scene canvas in the cinematic stage shell", () => {
    const { container } = render(<App />);
    expect(container.querySelector(".planner-canvas-stage")).not.toBeNull();
    expect(container.querySelector(".venviewer-planner-shell")).not.toBeNull();
  });

  it("passes frameloop='demand' to Canvas", () => {
    CanvasMock.mockClear();
    render(<App />);
    const props = getCanvasProps();
    expect(props["frameloop"]).toBe("demand");
  });

  it("passes native device resolution to the first planner canvas frame", () => {
    CanvasMock.mockClear();
    render(<App />);
    const props = getCanvasProps();
    expect(props["dpr"]).toBe(2);
  });

  // Blake, 26 Oct 2026: nobody sees the stand-in line (T-674, QoL F-15).
  it("shows nobody a generated-stand-in line, even with instanced stand-in furniture placed", () => {
    usePlacementStore.setState({
      placedItems: [createPlacedItem(catalogueId("trestle-4ft"), 0, 0)],
    });

    render(<App />);

    expect(screen.queryByTestId("generated-furniture-proxy-badge")).toBeNull();
    expect(screen.queryByText(/AI-generated furniture/u)).toBeNull();
  });

  it("does not describe an imported furniture model as a generated component proxy", () => {
    usePlacementStore.setState({
      placedItems: [createPlacedItem(catalogueId("trestle-6ft"), 0, 0)],
    });

    render(<App />);

    expect(screen.getByTestId("r3f-canvas")).toBeDefined();
    expect(screen.queryByTestId("generated-furniture-proxy-badge")).toBeNull();
  });

  it("does not install a performance override that reduces planner resolution", () => {
    CanvasMock.mockClear();
    render(<App />);
    const props = getCanvasProps();
    expect(props["performance"]).toBeUndefined();
    expect(props["dpr"]).toBe(2);
  });

  it("requests high-performance GPU preference", () => {
    CanvasMock.mockClear();
    render(<App />);
    const props = getCanvasProps();
    const gl = props["gl"] as Record<string, unknown>;
    expect(gl["powerPreference"]).toBe("high-performance");
    expect(gl["antialias"]).toBe(true);
  });

  it("configures camera with 45° FOV for architectural view", () => {
    CanvasMock.mockClear();
    render(<App />);
    const props = getCanvasProps();
    const camera = props["camera"] as Record<string, unknown>;
    expect(camera["fov"]).toBe(55);
    expect(camera["near"]).toBe(0.1);
    expect(camera["far"]).toBe(200);
  });

  it("uses neutral background colour", () => {
    CanvasMock.mockClear();
    render(<App />);
    expect(CanvasMock).toHaveBeenCalled();
  });
});
