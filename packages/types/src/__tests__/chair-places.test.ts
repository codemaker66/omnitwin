import { describe, expect, it } from "vitest";
import { besideNumber } from "../chair-places.js";

describe("besideNumber", () => {
  const row = Array.from({ length: 6 }, (_, n) => ({ x: n * 0.55, z: 0 }));
  const at = (n: number, number: number) => ({ ...(row[n] ?? { x: 0, z: 0 }), number });

  it("tells a chair by the number beside it, on whichever side that is", () => {
    expect(besideNumber({ x: 0.55, z: 0 }, [at(0, 1), at(3, 4)], row)).toBe("right of 1");
    expect(besideNumber({ x: 1.1, z: 0 }, [at(0, 1), at(3, 4)], row)).toBe("left of 4");
  });

  it("counts the chairs that stand between, and claims no more than it can say", () => {
    expect(besideNumber({ x: 1.1, z: 0 }, [at(0, 1)], row)).toBe("second to the right of 1");
    expect(besideNumber({ x: 1.65, z: 0 }, [at(0, 1)], row)).toBe("third to the right of 1");
    expect(besideNumber({ x: 2.2, z: 0 }, [at(0, 1)], row)).toBe("near 1");
    expect(besideNumber({ x: 2.2, z: 0 }, [], row)).toBeNull();
  });

  it("reads a round table and a curved row by eight directions", () => {
    const middle = { x: 0, z: 0, number: 9 };
    const ring = Array.from({ length: 8 }, (_, n) => ({ x: Math.cos(n * Math.PI / 4), z: Math.sin(n * Math.PI / 4) }));
    expect(ring.map((chair) => besideNumber(chair, [middle], [middle, ...ring])))
      .toEqual(["right of 9", "below 9, to the right", "below 9", "below 9, to the left", "left of 9", "above 9, to the left", "above 9", "above 9, to the right"]);
  });

  it("leads to one chair and no other, wherever two hundred stand", () => {
    // A hall of round tables and of rows, its chairs a little out of line, with every third number drawn.
    let seed = 7;
    const loose = (): number => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.12; };
    const chairs = Array.from({ length: 200 }, (_, n) => (n < 100
      ? { x: 4 * (Math.floor(n / 10) % 5) + 1.2 * Math.cos(n * Math.PI / 5) + loose(), z: 4 * Math.floor(n / 50) + 1.2 * Math.sin(n * Math.PI / 5) + loose() }
      : { x: (n % 20) * 0.55 + loose(), z: 12 + Math.floor((n - 100) / 20) * 0.9 + loose() }));
    const numbered = chairs.flatMap((chair, n) => (n % 3 === 0 ? [{ ...chair, number: n + 1 }] : []));
    const said = chairs.filter((_chair, n) => n % 3 !== 0).map((chair) => besideNumber(chair, numbered, chairs) ?? "");
    const sure = said.filter((words) => !words.startsWith("near"));
    expect(new Set(sure).size).toBe(sure.length);
    expect(sure.length).toBeGreaterThan(said.length * 0.95);
  });
});
