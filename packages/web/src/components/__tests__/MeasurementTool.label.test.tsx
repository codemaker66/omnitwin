import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PerspectiveCamera, Scene } from "three";
import { MeasurementTool } from "../MeasurementTool.js";
import { useMeasurementStore, type Measurement } from "../../stores/measurement-store.js";
import { GUIDELINE_COLOR } from "../../lib/guideline.js";

// ---------------------------------------------------------------------------
// What a finished tape shows and says. It used to turn green at 1.05 m and red
// under it, with a warning glyph and "narrower than the 1.05 m an exit route
// needs": England's figure, for a Glasgow building whose escape widths only
// its fire risk assessment can set, and the product records none. Now a tape
// of 0.90 m and one of 1.20 m differ in their length and in nothing else.
//
// drei's Html needs a real Canvas: its children go straight into the page so
// the label and the end dots can be read. The three intrinsics (group,
// lineSegments, lineBasicMaterial) render as inert elements.
// ---------------------------------------------------------------------------

const graphics = vi.hoisted(() => ({ get: vi.fn<() => {
  scene: Scene;
  camera: PerspectiveCamera;
  gl: { domElement: HTMLCanvasElement };
  invalidate: () => void;
}>() }));
vi.mock("@react-three/fiber", () => ({ useThree: () => graphics.get() }));
vi.mock("@react-three/drei", () => ({
  Html: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));

function tape(id: number, metres: number): Measurement {
  return { id, pointA: [0, 0, id], pointB: [2, 0, id], distance: metres };
}

beforeEach(() => {
  graphics.get.mockReturnValue({
    scene: new Scene(),
    camera: new PerspectiveCamera(),
    gl: { domElement: document.createElement("canvas") },
    invalidate: vi.fn(),
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  useMeasurementStore.setState({ active: false, pendingPoint: null, measurements: [tape(1, 0.9), tape(2, 1.2)] });
});

afterEach(() => {
  cleanup();
  useMeasurementStore.setState({ active: false, pendingPoint: null, measurements: [] });
  vi.restoreAllMocks();
});

describe("a finished tape", () => {
  it("shows and speaks its length, short or long, and nothing else", () => {
    render(<MeasurementTool />);
    const labels = screen.getAllByTestId("measurement-label");
    expect(labels.map((label) => label.textContent)).toEqual(["0.90m", "1.20m"]);
    expect(labels.map((label) => label.getAttribute("aria-label"))).toEqual(["0.90m", "1.20m"]);
    for (const label of labels) expect(label.querySelector("svg")).toBeNull();
  });

  it("looks the same whatever its length: the line, its ends and its label, in the planner's plain dimension colour", () => {
    const { container } = render(<MeasurementTool />);
    const look = (id: number): { readonly line: readonly (string | null)[]; readonly marks: readonly (string | null)[] } => {
      const drawn = container.querySelector(`[name="measurement-${String(id)}"]`);
      if (drawn === null) throw new Error(`tape ${String(id)} is not drawn`);
      return {
        line: Array.from(drawn.querySelectorAll("lineBasicMaterial"), (material) => material.getAttribute("color")),
        marks: Array.from(drawn.querySelectorAll("div"), (mark) => mark.getAttribute("style")),
      };
    };
    const short = look(1);
    expect(short.line).toEqual([GUIDELINE_COLOR]);
    expect(short.marks).toHaveLength(3);
    expect(look(2)).toEqual(short);
  });
});
