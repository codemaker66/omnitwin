import { afterEach, describe, expect, it } from "vitest";
import { resetSceneGrade, sceneGrade, setSceneGrade } from "../scene-grade.js";

afterEach(resetSceneGrade);

describe("the grade a mood sets", () => {
  it("tints by the mood's gains and leaves a grey as bright as it was", () => {
    setSceneGrade([0.9, 1, 1.25], 0.97);
    const { r, g, b } = sceneGrade.whiteBalance.value;
    expect(r / g).toBeCloseTo(0.9, 6);
    expect(b / g).toBeCloseTo(1.25, 6);
    expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(1, 6);
    expect(sceneGrade.saturation.value).toBe(0.97);
  });
});
