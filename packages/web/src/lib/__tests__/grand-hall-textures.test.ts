import { afterEach, expect, it, vi } from "vitest";
import { createParquetFloorTexture } from "../grand-hall-textures.js";

/** One filled rectangle of the picture, with what it was filled with. */
interface Fill { readonly style: unknown; readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** jsdom draws nothing: a stand-in that writes down every rectangle. A gradient is known by the numbers it was made from. */
function recordingContext(fills: Fill[]): CanvasRenderingContext2D {
  const gradient = (...from: number[]): unknown => ({ from, addColorStop: () => undefined });
  const nothing = (): undefined => undefined;
  const context = {
    fillStyle: "" as unknown,
    createLinearGradient: gradient, createRadialGradient: gradient,
    fillRect: (x: number, y: number, width: number, height: number) => { fills.push({ style: context.fillStyle, x, y, width, height }); },
    beginPath: nothing, ellipse: nothing, fill: nothing, stroke: nothing, putImageData: nothing,
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  };
  return context as unknown as CanvasRenderingContext2D;
}

afterEach(() => { vi.restoreAllMocks(); });

it("draws the plain floor in planks, every second line half a plank on, with end joints, wear and glints", () => {
  const fills: Fill[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(recordingContext(fills) as never);
  const floor = createParquetFloorTexture();
  const planks = fills.filter(({ width, height }) => width === 30 && height === 512);
  expect(new Set(planks.map(({ x }) => x)).size).toBe(19);
  expect(planks.every(({ x, y }) => Math.abs(y % 512) === (x % 60 === 0 ? 0 : 256))).toBe(true);
  expect(fills.some(({ style, height }) => style === "rgba(72,43,17,0.08)" && height === 1)).toBe(true);
  // The wear: across the middle 64 of 100, top to bottom.
  expect(fills).toContainEqual({ style: expect.objectContaining({ from: [512 * 0.18, 0, 512 * 0.82, 0] }), x: 0, y: 0, width: 512, height: 512 });
  expect(fills.filter(({ width, height }) => width === 180 && height === 180)).toHaveLength(7);
  expect(floor.repeat.toArray()).toEqual([3.8, 3.4]);
});
