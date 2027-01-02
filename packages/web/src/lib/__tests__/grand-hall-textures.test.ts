import { afterEach, expect, it, vi } from "vitest";
import { createParquetFloorTexture } from "../grand-hall-textures.js";

/** One filled rectangle of the picture, with what it was filled with. */
interface Fill { readonly style: unknown; readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** The test page draws nothing: a stand-in that writes down every rectangle. A gradient is known by the numbers it was made from. */
function recordingContext(fills: Fill[]): unknown {
  const gradient = (...from: number[]): unknown => ({ from, addColorStop: () => undefined });
  const nothing = (): undefined => undefined;
  const context = {
    fillStyle: "" as unknown,
    createLinearGradient: gradient, createRadialGradient: gradient,
    fillRect: (x: number, y: number, width: number, height: number) => { fills.push({ style: context.fillStyle, x, y, width, height }); },
    beginPath: nothing, ellipse: nothing, fill: nothing, stroke: nothing, putImageData: nothing,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  };
  return context;
}

afterEach(() => { vi.restoreAllMocks(); });

it("draws the plain floor in planks, every second line half a plank on, with end joints, wear and glints", () => {
  const fills: Fill[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recordingContext(fills) as never);
  const floor = createParquetFloorTexture();
  const planks = fills.filter(({ width, height }) => width === 30 && height === 512);
  // Every line of boards in the picture is covered from top to bottom.
  for (let line = 0; line * 30 < 512; line += 1) {
    const tops = planks.filter(({ x }) => x === line * 30).map(({ y }) => y);
    expect(tops, `line ${String(line)}`).toEqual(expect.arrayContaining(line % 2 === 0 ? [0] : [-256, 256]));
  }
  expect(fills.some(({ y, width, height }) => width === 26 && height === 1 && y >= 0 && y < 512)).toBe(true);
  // The wear: across the middle 64 of 100, top to bottom.
  expect(fills).toContainEqual({ style: expect.objectContaining({ from: [512 * 0.18, 0, 512 * 0.82, 0] }), x: 0, y: 0, width: 512, height: 512 });
  expect(fills.filter(({ width, height }) => width === 180 && height === 180)).toHaveLength(7);
  expect(floor.repeat.toArray()).toEqual([3.8, 3.4]);
});
