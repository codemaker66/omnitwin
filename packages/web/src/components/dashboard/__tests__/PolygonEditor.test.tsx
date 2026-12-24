import { describe, it, expect, afterEach } from "vitest";
import { Profiler, useEffect, useState } from "react";
import { render, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { FloorPlanPoint } from "@omnitwin/types";
import { PolygonEditor } from "../PolygonEditor.js";

// ---------------------------------------------------------------------------
// Test harness: controlled wrapper that exposes the latest polygon value as
// JSON on a data-testid so we can assert on onChange behaviour across
// multi-step interactions.
// ---------------------------------------------------------------------------

function TestHarness({ initial }: { initial: readonly FloorPlanPoint[] }): React.ReactElement {
  const [value, setValue] = useState<readonly FloorPlanPoint[]>(initial);
  const [partial, setPartial] = useState(false);
  return (
    <>
      <div data-testid="harness-value">{JSON.stringify(value)}</div>
      <div data-testid="harness-save">{partial ? "waits" : "may go"}</div>
      <PolygonEditor value={value} onChange={setValue} onPartial={setPartial} />
    </>
  );
}

/** What the editor has told the form about its save. */
const save = (): string | null => screen.getByTestId("harness-save").textContent;
const said = (): string | null => screen.getByRole("status").textContent;
const box = (corner: number, axis: "across" | "down"): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(`Corner ${String(corner)}, ${axis}`);
/** Types into a corner's box, one state of it after another, as keys leave them. */
function type(field: HTMLInputElement, ...states: readonly string[]): void {
  for (const value of states) fireEvent.change(field, { target: { value } });
}

function readValue(container: HTMLElement): readonly FloorPlanPoint[] {
  const node = container.querySelector("[data-testid='harness-value']");
  if (node === null) return [];
  const text = node.textContent;
  if (text === null || text === "") return [];
  return JSON.parse(text) as readonly FloorPlanPoint[];
}

/** Returns the i-th point or throws if absent. Keeps test code terse
 *  without reaching for non-null assertions (which the lint config bans). */
function at(points: readonly FloorPlanPoint[], i: number): FloorPlanPoint {
  const p = points[i];
  if (p === undefined) throw new Error(`expected a point at index ${String(i)}`);
  return p;
}

/** A press and its click at one place, as a mouse makes them. */
function pressAt(svg: HTMLElement, clientX: number, clientY: number): void {
  fireEvent.pointerDown(svg, { button: 0, clientX, clientY });
  fireEvent.pointerUp(svg);
  fireEvent.click(svg, { clientX, clientY });
}

// happy-dom's getBoundingClientRect returns zeros, so clientX/Y === canvas
// coords — there's no stubbing needed and the math in PolygonEditor
// (rect.left === 0, rect.top === 0) is the identity. We pick coords in the
// 400×400 canvas space directly.

const RECTANGLE_10X10: readonly FloorPlanPoint[] = [
  { x: -5, y: -5 },
  { x: 5, y: -5 },
  { x: 5, y: 5 },
  { x: -5, y: 5 },
];

describe("PolygonEditor", () => {
  afterEach(() => {
    cleanup();
  });

  // -------------------------------------------------------------------------
  // Initial render
  // -------------------------------------------------------------------------

  it("says which walls cross once the box is left, and nothing while the distance is being typed", () => {
    render(<TestHarness initial={RECTANGLE_10X10} />);
    expect(said()).toBe("");
    // Corner 2 goes out past the far wall: 1 to 2 and 2 to 3 stay clear of it, then the third is taken below the first.
    type(box(3, "down"), "", "-", "-8");
    expect(said()).toBe("");
    fireEvent.blur(box(3, "down"));
    expect(said()).toBe("The wall from corner 1 crosses the wall from corner 3. Put the corners in order round the edge of the room.");
    type(box(3, "down"), "5");
    fireEvent.blur(box(3, "down"));
    expect(said()).toBe("");
  });

  it("says that corners in one line enclose no floor", () => {
    render(<TestHarness initial={[{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }]} />);
    expect(said()).toBe("These corners enclose no floor. A room needs at least three that are not in one line.");
  });

  it("renders the editor scaffold and readout", () => {
    const { getByTestId } = render(<TestHarness initial={[]} />);
    expect(getByTestId("polygon-editor")).toBeDefined();
    expect(getByTestId("polygon-readout").textContent).toMatch(/need\s+3\s+more/i);
  });

  it("renders no <polygon> when the value is empty", () => {
    const { container } = render(<TestHarness initial={[]} />);
    expect(container.querySelector("[data-testid='polygon-shape']")).toBeNull();
  });

  it("renders a <polygon> once the value has ≥ 3 points", () => {
    const { getByTestId } = render(<TestHarness initial={RECTANGLE_10X10} />);
    expect(getByTestId("polygon-shape")).toBeDefined();
  });

  it("renders one vertex handle per point", () => {
    const { container } = render(<TestHarness initial={RECTANGLE_10X10} />);
    expect(container.querySelectorAll("[data-testid^='polygon-vertex-']").length).toBe(4);
  });

  // -------------------------------------------------------------------------
  // Click-to-add
  // -------------------------------------------------------------------------

  it("appends a vertex when the user clicks on empty canvas", () => {
    const { container, getByRole } = render(<TestHarness initial={[]} />);
    const svg = getByRole("application");

    // Empty viewport is 12m square centred on origin, so canvas centre
    // (200, 200) maps to world (0, 0).
    pressAt(svg, 200, 200);

    const after = readValue(container);
    expect(after).toHaveLength(1);
    expect(at(after, 0).x).toBeCloseTo(0, 5);
    expect(at(after, 0).y).toBeCloseTo(0, 5);
  });

  it("builds a 3-point polygon through three successive clicks", () => {
    const { container, getByRole, getByTestId } = render(<TestHarness initial={[]} />);
    const svg = getByRole("application");

    pressAt(svg, 150, 150);
    pressAt(svg, 250, 150);
    pressAt(svg, 200, 250);

    expect(readValue(container)).toHaveLength(3);
    // Once the polygon has ≥ 3 points, the closed <polygon> shape renders.
    expect(getByTestId("polygon-shape")).toBeDefined();
  });

  // -------------------------------------------------------------------------
  // Drag to reposition
  // -------------------------------------------------------------------------

  it("moves a corner that is dragged to where it is let go", () => {
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");

    // 10×10 polygon → viewport 13m → scale 360/13 ≈ 27.692 px/m.
    // World (-5, -5) → canvas (200 - 5*27.692, 200 - 5*27.692) ≈ (61.54, 61.54).
    const scale = (400 - 40) / 13;
    const vx = 200 - 5 * scale;
    const vy = 200 - 5 * scale;

    fireEvent.pointerDown(svg, { button: 0, clientX: vx, clientY: vy });
    // Drag to canvas (100, 100) → the viewport is frozen during drag, so
    // the world mapping continues to use size=13 centred on origin.
    fireEvent.pointerMove(svg, { clientX: 100, clientY: 100 });
    fireEvent.pointerUp(svg);

    const after = readValue(container);
    expect(after).toHaveLength(4);
    // First vertex should have moved (not identical to the original (-5, -5)).
    expect(at(after, 0).x).not.toBe(-5);
    expect(at(after, 0).y).not.toBe(-5);
    // World coords: (100 - 200) / 27.69 = -3.611 — both axes move by the same
    // amount since we dragged symmetrically.
    expect(at(after, 0).x).toBeCloseTo((100 - 200) / scale, 2);
    expect(at(after, 0).y).toBeCloseTo((100 - 200) / scale, 2);
  });

  it("preserves vertex DOM identity across a drag (stable React key)", () => {
    // Regression: the previous key included canvas coordinates, so React
    // unmounted and remounted the circle on every mousemove — wasteful
    // and a smell that future expensive children (drei labels, refs)
    // would silently churn. Index-based key is the only stable identifier.
    const { container, getByRole, getByTestId } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");

    const before = getByTestId("polygon-vertex-0");
    // The first corner stands at 61.54 on both axes.
    fireEvent.pointerDown(svg, { button: 0, clientX: 62, clientY: 62 });
    fireEvent.pointerMove(svg, { clientX: 120, clientY: 120 });
    fireEvent.pointerMove(svg, { clientX: 140, clientY: 140 });
    fireEvent.pointerMove(svg, { clientX: 160, clientY: 160 });
    fireEvent.pointerUp(svg);
    const after = container.querySelector("[data-testid='polygon-vertex-0']");
    expect(at(readValue(container), 0)).not.toEqual({ x: -5, y: -5 });
    // Same DOM node — React reused it instead of remounting on each tick.
    expect(after).toBe(before);
  });

  it("does not move any vertex when the user clicks far from every handle", () => {
    // Click on empty canvas with a non-empty polygon → appends a new vertex,
    // does NOT move an existing one.
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    pressAt(svg, 200, 200); // world (0, 0)

    const after = readValue(container);
    expect(after).toHaveLength(5);
    // Original four points are preserved in order.
    expect(after.slice(0, 4)).toEqual(RECTANGLE_10X10);
    // New point is at world origin.
    expect(at(after, 4).x).toBeCloseTo(0, 5);
    expect(at(after, 4).y).toBeCloseTo(0, 5);
  });

  // -------------------------------------------------------------------------
  // Right-click to delete (min-3-point guard)
  // -------------------------------------------------------------------------

  it("deletes a vertex on right-click when polygon has > 3 points", () => {
    // 5-point pentagon-ish shape so we can drop one and stay ≥ 3.
    const initial: readonly FloorPlanPoint[] = [
      { x: -4, y: -4 },
      { x: 4, y: -4 },
      { x: 5, y: 0 },
      { x: 4, y: 4 },
      { x: -4, y: 4 },
    ];
    const { container, getByRole } = render(<TestHarness initial={initial} />);
    const svg = getByRole("application");

    // Viewport: bbox minX=-4, maxX=5, centreX=0.5; bbox minY=-4, maxY=4, centreY=0.
    // sizeM = max(12, 9*1.3) = 12. scale = 360/12 = 30.
    // World (5, 0) → canvas (200 + (5 - 0.5)*30, 200 + (0 - 0)*30) = (335, 200).
    fireEvent.contextMenu(svg, { clientX: 335, clientY: 200 });

    const after = readValue(container);
    expect(after).toHaveLength(4);
    // The (5, 0) vertex is gone; the other four survive in their original order.
    expect(after).toEqual([initial[0], initial[1], initial[3], initial[4]]);
  });

  it("REFUSES to delete a vertex when doing so would leave < 3 points", () => {
    // Triangle — deleting any vertex would drop below the min-3 threshold.
    const triangle: readonly FloorPlanPoint[] = [
      { x: -3, y: -3 },
      { x: 3, y: -3 },
      { x: 0, y: 3 },
    ];
    const { container, getByRole } = render(<TestHarness initial={triangle} />);
    const svg = getByRole("application");

    // Viewport: bbox 6×6, sizeM = max(12, 6*1.3) = 12. scale = 360/12 = 30.
    // Vertex (-3, -3) is at canvas (200 - 90, 200 - 90) = (110, 110).
    fireEvent.contextMenu(svg, { clientX: 110, clientY: 110 });

    const after = readValue(container);
    expect(after).toHaveLength(3);
    expect(after).toEqual(triangle);
  });

  it("does not delete on right-click when there's no vertex under the cursor", () => {
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");

    // Dead centre of the polygon — no vertex within the hit radius.
    fireEvent.contextMenu(svg, { clientX: 200, clientY: 200 });

    expect(readValue(container)).toEqual(RECTANGLE_10X10);
  });

  // -------------------------------------------------------------------------
  // Reset / Clear convenience
  // -------------------------------------------------------------------------

  it("Reset to rectangle seeds a 4-point square centred on the origin", () => {
    const { container, getByTestId } = render(<TestHarness initial={[]} />);
    fireEvent.click(getByTestId("polygon-reset-rectangle"));

    const after = readValue(container);
    expect(after).toHaveLength(4);
    // Centred on origin → opposite corners are negatives of each other.
    expect(at(after, 0).x).toBeCloseTo(-at(after, 2).x, 5);
    expect(at(after, 0).y).toBeCloseTo(-at(after, 2).y, 5);
  });

  it("Clear empties the polygon", () => {
    const { container, getByTestId } = render(<TestHarness initial={RECTANGLE_10X10} />);
    fireEvent.click(getByTestId("polygon-clear"));
    expect(readValue(container)).toHaveLength(0);
  });

  it("Clear is disabled when the polygon is already empty", () => {
    const { getByTestId } = render(<TestHarness initial={[]} />);
    expect((getByTestId("polygon-clear") as HTMLButtonElement).disabled).toBe(true);
  });

  // -------------------------------------------------------------------------
  // Bounding-box readout
  // -------------------------------------------------------------------------

  it("reports the bounding box of the current polygon", () => {
    const { getByTestId } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const readout = getByTestId("polygon-readout").textContent;
    expect(readout).toMatch(/10\.00 m × 10\.00 m overall/);
    expect(readout).toMatch(/4\s+corners/i);
  });

  it("moves nothing for a press of a mouse that slips by less than three pixels", () => {
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    fireEvent.pointerDown(svg, { button: 0, pointerType: "mouse", clientX: 62, clientY: 62 });
    fireEvent.pointerMove(svg, { pointerType: "mouse", clientX: 64, clientY: 62 });
    expect(readValue(container)).toEqual(RECTANGLE_10X10);
    fireEvent.pointerMove(svg, { pointerType: "mouse", clientX: 65, clientY: 62 });
    expect(at(readValue(container), 0)).toEqual({ x: -4.89, y: -5 });
  });

  // -------------------------------------------------------------------------
  // By finger
  // -------------------------------------------------------------------------

  it("takes hold of a corner within a fingertip's reach, and adds none on the way", () => {
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    // 20 px beside the first corner (61.54): out of a mouse's reach, inside a finger's.
    fireEvent.pointerDown(svg, { button: 0, pointerType: "touch", clientX: 75, clientY: 75 });
    fireEvent.pointerMove(svg, { pointerType: "touch", clientX: 100, clientY: 100 });
    fireEvent.pointerUp(svg);
    fireEvent.click(svg, { clientX: 100, clientY: 100 });
    const after = readValue(container);
    expect(after).toHaveLength(4);
    // As far as the finger went (25 px), not to where the finger is.
    expect(at(after, 0)).toEqual({ x: -4.1, y: -4.1 });
  });

  it("moves nothing for a tap on a corner, though a fingertip never rests quite still", () => {
    const { container, getByRole, getByTestId } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    fireEvent.pointerDown(svg, { button: 0, pointerType: "touch", clientX: 75, clientY: 75 });
    fireEvent.pointerMove(svg, { pointerType: "touch", clientX: 78, clientY: 77 });
    fireEvent.pointerUp(svg);
    expect(readValue(container)).toEqual(RECTANGLE_10X10);
    expect(getByTestId("polygon-vertex-0").getAttribute("data-lit")).toBe("true");
  });

  it("follows the finger that took the corner, not a second one on the drawing", () => {
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    fireEvent.pointerDown(svg, { button: 0, pointerId: 1, pointerType: "touch", clientX: 75, clientY: 75 });
    fireEvent.pointerMove(svg, { pointerId: 2, pointerType: "touch", clientX: 300, clientY: 300 });
    fireEvent.pointerUp(svg, { pointerId: 2, pointerType: "touch" });
    expect(readValue(container)).toEqual(RECTANGLE_10X10);
    fireEvent.pointerMove(svg, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100 });
    expect(at(readValue(container), 0)).toEqual({ x: -4.1, y: -4.1 });
  });

  it("adds nothing for a finger that only passes over the drawing to scroll", () => {
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    fireEvent.pointerDown(svg, { button: 0, pointerType: "touch", clientX: 200, clientY: 200 });
    fireEvent.pointerCancel(svg);
    expect(readValue(container)).toEqual(RECTANGLE_10X10);
  });

  it("holds the page still for a finger on a corner only", () => {
    const { getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    const touch = (clientX: number, clientY: number): boolean => {
      const event = new Event("touchstart", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "touches", { value: { length: 1, item: () => ({ clientX, clientY }) } });
      svg.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(touch(62, 62)).toBe(true);
    expect(touch(200, 200)).toBe(false);
  });

  it("removes nothing when a finger is held on a corner", () => {
    const five = [...RECTANGLE_10X10, { x: -5, y: 0 }];
    const { container, getByRole } = render(<TestHarness initial={five} />);
    const held = new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "touch", clientX: 62, clientY: 62 });
    fireEvent(getByRole("application"), held);
    expect(readValue(container)).toEqual(five);
  });

  // -------------------------------------------------------------------------
  // By numbers and by keyboard
  // -------------------------------------------------------------------------

  it("moves a corner to the distances typed for it, and lights it in both places", () => {
    const { container, getByTestId } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const across = screen.getByLabelText<HTMLInputElement>("Corner 2, across");
    expect(across.value).toBe("5");
    fireEvent.focus(across);
    fireEvent.change(across, { target: { value: "7." } });
    // On the way to 7.25 the box keeps what is typed.
    expect(across.value).toBe("7.");
    fireEvent.change(across, { target: { value: "7.25" } });
    expect(at(readValue(container), 1)).toEqual({ x: 7.25, y: -5 });
    expect(getByTestId("polygon-vertex-1").getAttribute("data-lit")).toBe("true");
    expect(getByTestId("polygon-vertex-0").getAttribute("data-lit")).toBe("false");
    fireEvent.change(screen.getByLabelText("Corner 2, down"), { target: { value: "-6" } });
    expect(at(readValue(container), 1)).toEqual({ x: 7.25, y: -6 });
  });

  it("puts the corner back as soon as what is typed is no distance: half of it is nobody's", () => {
    const { container } = render(<TestHarness initial={RECTANGLE_10X10} />);
    type(box(2, "across"), "3");
    expect(at(readValue(container), 1).x).toBe(3);
    type(box(2, "across"), "3'", "3'6");
    expect(readValue(container)).toEqual(RECTANGLE_10X10);
    expect(box(2, "across").getAttribute("aria-invalid")).toBe("true");
    // Nothing is said about it while it is being typed.
    expect(said()).toBe("");
    fireEvent.blur(box(2, "across"));
    expect(box(2, "across").value).toBe("3'6");
    expect(said()).toBe("\u201c3'6\u201d is not a distance in metres, so corner 2 stays at 5 m across. Type it in metres, or empty the box, and then save.");
    expect(box(2, "across").getAttribute("aria-describedby")).toBe(screen.getByRole("status").id);
  });

  it("puts the corner back when the box is left empty, and says so", () => {
    const { container } = render(<TestHarness initial={RECTANGLE_10X10} />);
    type(box(1, "across"), "-7");
    expect(at(readValue(container), 0).x).toBe(-7);
    type(box(1, "across"), "-", "");
    expect(save()).toBe("waits");
    fireEvent.blur(box(1, "across"));
    expect(readValue(container)).toEqual(RECTANGLE_10X10);
    expect(box(1, "across").value).toBe("-5");
    expect(said()).toBe("Nothing was typed, so corner 1 stays at -5 m across.");
    expect(save()).toBe("may go");
  });

  it("goes back to the distance typed last, not to an older one, when the box is used again", () => {
    const { container } = render(<TestHarness initial={RECTANGLE_10X10} />);
    type(box(2, "across"), "7");
    fireEvent.blur(box(2, "across"));
    type(box(2, "across"), "x");
    expect(at(readValue(container), 1).x).toBe(7);
  });

  it("keeps what cannot be read in its box, with its words, and the save waits until it is put right", () => {
    const { container } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const words = "\u201c3'6\u201d is not a distance in metres, so corner 5 stays at 0 m down. Type it in metres, or empty the box, and then save.";
    fireEvent.click(screen.getByRole("button", { name: "Add a corner" }));
    type(box(5, "across"), "-8");
    fireEvent.blur(box(5, "across"));
    type(box(5, "down"), "3", "3'", "3'6");
    fireEvent.blur(box(5, "down"));
    expect(said()).toBe(words);
    // The next corner, typed in full, changes nothing about it.
    fireEvent.click(screen.getByRole("button", { name: "Add a corner" }));
    type(box(6, "across"), "-6");
    type(box(6, "down"), "-7");
    fireEvent.blur(box(6, "down"));
    expect(box(5, "down").value).toBe("3'6");
    expect(said()).toBe(words);
    expect(save()).toBe("waits");
    type(box(5, "down"), "3,6");
    fireEvent.blur(box(5, "down"));
    expect(at(readValue(container), 4)).toEqual({ x: -8, y: 3.6 });
    expect(said()).toBe("");
    expect(save()).toBe("may go");
  });

  it("moves what cannot be read along with its corner, and takes it out with it", () => {
    render(<TestHarness initial={RECTANGLE_10X10} />);
    type(box(3, "across"), "12ft");
    fireEvent.blur(box(3, "across"));
    fireEvent.click(screen.getByRole("button", { name: "Remove corner 1" }));
    expect([box(2, "across").value, box(3, "across").value]).toEqual(["12ft", "-5"]);
    expect(said()).toContain("so corner 2 stays at 5 m across");
    fireEvent.focus(box(1, "across"));
    fireEvent.click(screen.getByRole("button", { name: "Add a corner" }));
    expect([box(2, "across").value, box(3, "across").value]).toEqual(["5", "12ft"]);
    expect(save()).toBe("waits");
    fireEvent.click(screen.getByRole("button", { name: "Remove corner 3" }));
    expect([box(1, "across").value, box(2, "across").value, box(3, "across").value]).toEqual(["5", "5", "-5"]);
    expect([said(), save()]).toEqual(["", "may go"]);
  });

  it("takes what cannot be read out with its corner, though the next one stands at the same distance", () => {
    render(<TestHarness initial={RECTANGLE_10X10} />);
    type(box(2, "across"), "12ft");
    fireEvent.blur(box(2, "across"));
    expect(save()).toBe("waits");
    fireEvent.click(screen.getByRole("button", { name: "Remove corner 2" }));
    expect([box(2, "across").value, said(), save()]).toEqual(["5", "", "may go"]);
  });

  it.each(["Reset to rectangle", "Clear"])("has nothing left to put right after %s", (name) => {
    render(<TestHarness initial={RECTANGLE_10X10} />);
    type(box(1, "down"), "12ft");
    fireEvent.blur(box(1, "down"));
    expect(save()).toBe("waits");
    fireEvent.click(screen.getByRole("button", { name }));
    expect([said(), save()]).toEqual(["", "may go"]);
    expect(screen.queryByDisplayValue("12ft")).toBeNull();
  });

  it("goes by the hand that moved the corner, not by what stands typed for it", () => {
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    const drag = (from: number, to: number): void => {
      fireEvent.pointerDown(svg, { button: 0, pointerType: "touch", clientX: from, clientY: from });
      fireEvent.pointerMove(svg, { pointerType: "touch", clientX: to, clientY: to });
      fireEvent.pointerUp(svg);
    };
    // A finger on the drawing leaves the box in use.
    type(box(1, "across"), "-5.");
    drag(75, 100);
    expect(at(readValue(container), 0)).toEqual({ x: -4.1, y: -4.1 });
    expect(box(1, "across").value).toBe("-4.1");
    type(box(1, "across"), "");
    fireEvent.blur(box(1, "across"));
    expect(at(readValue(container), 0)).toEqual({ x: -4.1, y: -4.1 });
    expect(said()).toBe("Nothing was typed, so corner 1 stays at -4.1 m across.");
    // Dragged level, the corner keeps its distance down; what could not be read for it goes all the same.
    type(box(2, "down"), "12ft");
    fireEvent.blur(box(2, "down"));
    expect(save()).toBe("waits");
    const corner = screen.getByTestId("polygon-vertex-1");
    const [x, y] = [Number(corner.getAttribute("cx")), Number(corner.getAttribute("cy"))];
    fireEvent.pointerDown(svg, { button: 0, pointerType: "touch", clientX: x, clientY: y });
    fireEvent.pointerMove(svg, { pointerType: "touch", clientX: x - 30, clientY: y });
    fireEvent.pointerUp(svg);
    expect(box(2, "down").value).toBe("-5");
    expect(save()).toBe("may go");
  });

  it("shows the plan it is given from outside, not what stands typed for a corner that is elsewhere now", () => {
    const told: boolean[] = [];
    const editor = (value: readonly FloorPlanPoint[]): React.ReactElement => (
      <PolygonEditor value={value} onChange={() => undefined} onPartial={(partial) => { told.push(partial); }} />
    );
    const { rerender } = render(editor(RECTANGLE_10X10));
    type(box(1, "across"), "12ft");
    fireEvent.blur(box(1, "across"));
    expect(told.at(-1)).toBe(true);
    rerender(editor([{ x: -6, y: -5 }, ...RECTANGLE_10X10.slice(1)]));
    expect(box(1, "across").value).toBe("-6");
    expect(told.at(-1)).toBe(false);
    // Nor does it come back with the plan it was typed over.
    rerender(editor(RECTANGLE_10X10));
    expect(box(1, "across").value).toBe("-5");
    expect(told.at(-1)).toBe(false);
  });

  it.each([["12,5", 12.5], ["12.5 m", 12.5], ["-3,25m", -3.25], ["\u22124", -4], [",5", 0.5]])("reads %s as a distance", (typed, metres) => {
    const { container } = render(<TestHarness initial={RECTANGLE_10X10} />);
    fireEvent.change(screen.getByLabelText("Corner 2, across"), { target: { value: typed } });
    expect(at(readValue(container), 1)).toEqual({ x: metres, y: -5 });
  });

  it("asks for no keypad of digits: an iPhone's has no minus, and half the corners need one", () => {
    render(<TestHarness initial={RECTANGLE_10X10} />);
    expect(screen.getByLabelText("Corner 1, across").getAttribute("inputmode")).toBeNull();
  });

  it("crosses its lines where both distances are nought, and says when that is outside the drawing", () => {
    const { container, getByTestId, unmount } = render(<TestHarness initial={[{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }]} />);
    const [upright, level] = [...container.querySelectorAll(".polygon-editor__axis")];
    const corner = getByTestId("polygon-vertex-0");
    expect(upright?.getAttribute("x1")).toBe(corner.getAttribute("cx"));
    expect(level?.getAttribute("y1")).toBe(corner.getAttribute("cy"));
    expect(screen.getByText(/measured from/u).textContent).toContain("measured from the crossed lines.");
    unmount();
    render(<TestHarness initial={[{ x: 40, y: 40 }, { x: 46, y: 40 }, { x: 46, y: 44 }]} />);
    expect(screen.getByText(/measured from/u).textContent).toContain("measured from the room's zero point, which lies outside this drawing.");
  });

  it("says how long each wall is, back to the first corner", () => {
    render(<TestHarness initial={[{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }]} />);
    const walls = within(screen.getByRole("list", { name: "Corners" })).getAllByRole("listitem").map((row) => row.textContent);
    expect(walls[0]).toContain("3.00 m to corner 2");
    expect(walls[1]).toContain("4.00 m to corner 3");
    expect(walls[2]).toContain("5.00 m to corner 1");
  });

  it("builds a whole room from the keyboard: each new corner is ready to be typed", () => {
    const { container } = render(<TestHarness initial={[]} />);
    const add = screen.getByRole("button", { name: "Add a corner" });
    for (const [index, [x, y]] of ([["0", "0"], ["6", "0"], ["6", "4"]] as const).entries()) {
      fireEvent.click(add);
      const across = screen.getByLabelText(`Corner ${String(index + 1)}, across`);
      expect(document.activeElement).toBe(across);
      fireEvent.change(across, { target: { value: x } });
      fireEvent.change(screen.getByLabelText(`Corner ${String(index + 1)}, down`), { target: { value: y } });
    }
    expect(readValue(container)).toEqual([{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 4 }]);
  });

  it("gives the keyboard to a corner added the instant the plan appears", async () => {
    // The plan arrives as a room's does, from an answer, and the press comes in the very step that puts it on the page,
    // so before anything that waits for a quiet moment has run.
    function Arriving(): React.ReactElement {
      const [value, setValue] = useState<readonly FloorPlanPoint[]>([]);
      useEffect(() => { void Promise.resolve().then(() => { setValue(RECTANGLE_10X10); }); }, []);
      return <PolygonEditor value={value} onChange={setValue} />;
    }
    let pressed = false;
    const pressAtOnce = (): void => {
      if (pressed || screen.queryByLabelText("Corner 4, across") === null) return;
      pressed = true;
      screen.getByRole("button", { name: "Add a corner" }).click();
    };
    render(<Profiler id="plan" onRender={pressAtOnce}><Arriving /></Profiler>);
    const fifth = await screen.findByLabelText("Corner 5, across");
    await waitFor(() => { expect(document.activeElement).toBe(fifth); });
  });

  it("puts a new corner into the wall after the one in hand", () => {
    const { container } = render(<TestHarness initial={RECTANGLE_10X10} />);
    fireEvent.focus(screen.getByLabelText("Corner 1, across"));
    fireEvent.click(screen.getByRole("button", { name: "Add a corner" }));
    expect(readValue(container)).toEqual([{ x: -5, y: -5 }, { x: 0, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 }]);
    expect(document.activeElement).toBe(screen.getByLabelText("Corner 2, across"));
  });

  it("removes a corner by its button and keeps the keyboard in the list", () => {
    const { container } = render(<TestHarness initial={RECTANGLE_10X10} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove corner 4" }));
    expect(readValue(container)).toEqual(RECTANGLE_10X10.slice(0, 3));
    expect(document.activeElement).toBe(screen.getByLabelText("Corner 3, across"));
  });

  it("removes the corner in hand with Delete on the drawing, never below three", () => {
    const { container, getByRole } = render(<TestHarness initial={RECTANGLE_10X10} />);
    const svg = getByRole("application");
    fireEvent.pointerDown(svg, { button: 0, clientX: 62, clientY: 62 });
    fireEvent.pointerUp(svg);
    fireEvent.keyDown(svg, { key: "Delete" });
    expect(readValue(container)).toEqual(RECTANGLE_10X10.slice(1));
    fireEvent.focus(screen.getByLabelText("Corner 1, across"));
    fireEvent.keyDown(svg, { key: "Delete" });
    expect(readValue(container)).toHaveLength(3);
  });

  // -------------------------------------------------------------------------
  // Disabled mode
  // -------------------------------------------------------------------------

  it("ignores mouse events and disables buttons when disabled", () => {
    const { container, getByRole, getByTestId } = render(
      <TestHarnessDisabled initial={RECTANGLE_10X10} />,
    );
    const svg = getByRole("application");
    pressAt(svg, 50, 50);
    fireEvent.contextMenu(svg, { clientX: 50, clientY: 50 });
    expect(readValue(container)).toEqual(RECTANGLE_10X10);
    expect((getByTestId("polygon-reset-rectangle") as HTMLButtonElement).disabled).toBe(true);
    expect((getByTestId("polygon-clear") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Corner 1, across").disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Remove corner 1" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add a corner" }).disabled).toBe(true);
  });
});

function TestHarnessDisabled({ initial }: { initial: readonly FloorPlanPoint[] }): React.ReactElement {
  const [value, setValue] = useState<readonly FloorPlanPoint[]>(initial);
  return (
    <>
      <div data-testid="harness-value">{JSON.stringify(value)}</div>
      <PolygonEditor value={value} onChange={setValue} disabled />
    </>
  );
}
