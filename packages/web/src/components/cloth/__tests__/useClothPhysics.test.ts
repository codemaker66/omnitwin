import { describe, it, expect } from "vitest";
import {
  computeSmoothedVelocity,
  vectorLength,
  updateDisplacement,
  updateRotation,
  VELOCITY_SMOOTHING,
} from "../useClothPhysics.js";

describe("vectorLength", () => {
  it("returns 0 for zero vector", () => {
    expect(vectorLength([0, 0, 0])).toBe(0);
  });

  it("returns correct length for unit axis vectors", () => {
    expect(vectorLength([1, 0, 0])).toBeCloseTo(1, 10);
    expect(vectorLength([0, 1, 0])).toBeCloseTo(1, 10);
    expect(vectorLength([0, 0, 1])).toBeCloseTo(1, 10);
  });

  it("returns correct length for 3-4-5 scaled triangle", () => {
    expect(vectorLength([3, 4, 0])).toBeCloseTo(5, 10);
  });

  it("returns correct length for diagonal vector", () => {
    expect(vectorLength([1, 1, 1])).toBeCloseTo(Math.sqrt(3), 10);
  });
});

describe("computeSmoothedVelocity", () => {
  it("returns raw velocity when smoothing is 0", () => {
    const result = computeSmoothedVelocity([5, 5, 5], [10, 20, 30], 0);
    expect(result[0]).toBeCloseTo(10, 10);
    expect(result[1]).toBeCloseTo(20, 10);
    expect(result[2]).toBeCloseTo(30, 10);
  });

  it("returns previous velocity when smoothing is 1", () => {
    const result = computeSmoothedVelocity([5, 10, 15], [100, 200, 300], 1);
    expect(result[0]).toBeCloseTo(5, 10);
    expect(result[1]).toBeCloseTo(10, 10);
    expect(result[2]).toBeCloseTo(15, 10);
  });

  it("blends at 0.5 smoothing", () => {
    const result = computeSmoothedVelocity([0, 0, 0], [10, 20, 30], 0.5);
    expect(result[0]).toBeCloseTo(5, 10);
    expect(result[1]).toBeCloseTo(10, 10);
    expect(result[2]).toBeCloseTo(15, 10);
  });

  it("dampens to near-zero over ~60 frames when cursor stops", () => {
    // Simulates cursor moving at speed 10 then stopping
    let vel: [number, number, number] = [10, 0, 5];
    for (let i = 0; i < 60; i++) {
      vel = computeSmoothedVelocity(vel, [0, 0, 0], VELOCITY_SMOOTHING);
    }
    expect(vectorLength(vel)).toBeLessThan(0.01);
  });
});

describe("updateDisplacement", () => {
  it("returns 0 when speed is 0 and current is 0", () => {
    expect(updateDisplacement(0, 0, 0.016)).toBe(0);
  });

  it("caps at MAX_DISPLACEMENT (1.0)", () => {
    // Very high speed for many frames
    let disp = 0;
    for (let i = 0; i < 200; i++) {
      disp = updateDisplacement(disp, 100, 0.016);
    }
    expect(disp).toBeLessThanOrEqual(1.0);
  });

  it("decays toward 0 over time when speed is 0", () => {
    let disp = 1.0;
    for (let i = 0; i < 100; i++) {
      disp = updateDisplacement(disp, 0, 0.016);
    }
    expect(disp).toBeCloseTo(0, 1);
  });

  it("high velocity produces increased displacement", () => {
    let disp = 0;
    for (let i = 0; i < 30; i++) {
      disp = updateDisplacement(disp, 10, 0.016);
    }
    expect(disp).toBeGreaterThan(0.3);
  });
});

describe("updateRotation", () => {
  it("rotates at base speed when velocity is 0", () => {
    const result = updateRotation(0, 0, 1.0);
    expect(result).toBeCloseTo(0.2, 5); // BASE_ROTATION_SPEED = 0.2
  });

  it("rotates faster with higher speed", () => {
    const slow = updateRotation(0, 0, 1.0);
    const fast = updateRotation(0, 10, 1.0);
    expect(fast).toBeGreaterThan(slow);
  });
});

describe("simulated physics loop", () => {
  it("fast-moving cloth builds displacement, then decays when stopped", () => {
    let vel: [number, number, number] = [0, 0, 0];
    let disp = 0;

    // Phase 1: move fast for 30 frames
    for (let i = 0; i < 30; i++) {
      vel = computeSmoothedVelocity(vel, [20, 0, 0], VELOCITY_SMOOTHING);
      disp = updateDisplacement(disp, vectorLength(vel), 0.016);
    }
    const peakDisp = disp;
    expect(peakDisp).toBeGreaterThan(0.3);

    // Phase 2: stop for 120 frames
    for (let i = 0; i < 120; i++) {
      vel = computeSmoothedVelocity(vel, [0, 0, 0], VELOCITY_SMOOTHING);
      disp = updateDisplacement(disp, vectorLength(vel), 0.016);
    }
    expect(disp).toBeLessThan(0.05);
  });

  it("rotation accumulates continuously", () => {
    let rot = 0;
    for (let i = 0; i < 300; i++) {
      rot = updateRotation(rot, 2.0, 0.016);
    }
    // 300 * 0.016 * (0.2 + 2.0 * 0.15) = 300 * 0.016 * 0.5 = 2.4 rad
    expect(rot).toBeCloseTo(2.4, 1);
  });
});
