import { describe, expect, it } from "vitest";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE } from "../canonical-layout-snapshot.js";
import { layoutObjectCorners, turnedCorners, type TurnedPiece } from "../turned-footprint.js";

// The one rule for where a turned piece's corners stand (T-1027). It is held
// here to a formula written out from the quaternion of the turn, and to
// three.js itself in the web package (turned-corners.test.ts).

const TRESTLE: TurnedPiece = { x: 6, z: 5, rotationY: 0, widthM: 1.83, depthM: 0.76, scale: 1 };

describe("the corners of a turned piece", () => {
  it("a positive turn takes the piece's own +X towards -Z", () => {
    const [, right] = turnedCorners({ ...TRESTLE, rotationY: Math.PI / 6 });
    // Seen from above with z down the page, the right-hand end of the piece stands higher than its middle.
    expect(right?.x).toBeCloseTo(6 + 0.915 * Math.cos(Math.PI / 6) - 0.38 * Math.sin(Math.PI / 6), 12);
    expect(right?.z).toBeCloseTo(5 - 0.915 * Math.sin(Math.PI / 6) - 0.38 * Math.cos(Math.PI / 6), 12);
  });

  it("for any turn they are the corners a turn about y by that quaternion gives, in order round the piece", () => {
    for (let step = -720; step <= 720; step += 1) {
      const rotationY = (step * Math.PI) / 360 + step / 1000;
      const piece = { x: 3 + step / 100, z: 4 - step / 90, rotationY, widthM: 1.83, depthM: 0.76, scale: 1 + (step % 5) / 10 };
      const [qy, qw] = [Math.sin(rotationY / 2), Math.cos(rotationY / 2)];
      const turned = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([across = 0, down = 0]) => {
        const [u, v] = [(across * piece.widthM * piece.scale) / 2, (down * piece.depthM * piece.scale) / 2];
        return { x: piece.x + u * (1 - 2 * qy * qy) + v * 2 * qw * qy, z: piece.z - u * 2 * qw * qy + v * (1 - 2 * qy * qy) };
      });
      for (const [index, corner] of turnedCorners(piece).entries()) {
        expect(corner.x).toBeCloseTo(turned[index]?.x ?? Number.NaN, 11);
        expect(corner.z).toBeCloseTo(turned[index]?.z ?? Number.NaN, 11);
      }
    }
  });

  it("they are to the last bit what the setup sheet reckoned with before it took them from here", () => {
    for (let step = 0; step < 500; step += 1) {
      const piece = { x: step / 7, z: 10 - step / 11, rotationY: step / 13 - 20, widthM: 0.45 + step / 97, depthM: 0.4 + step / 301, scale: 0.5 + step / 409 };
      const halfW = piece.widthM * piece.scale / 2;
      const halfD = piece.depthM * piece.scale / 2;
      const c = Math.cos(piece.rotationY);
      const s = Math.sin(piece.rotationY);
      expect(turnedCorners(piece)).toEqual([[-halfW, -halfD], [halfW, -halfD], [halfW, halfD], [-halfW, halfD]]
        .map(([u = 0, v = 0]) => ({ x: piece.x + c * u + s * v, z: piece.z - s * u + c * v })));
    }
  });

  it("a layout's object is read at its own place, turn, size and scale, as points of the room's outline", () => {
    for (const object of CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.objects) {
      const { widthM, depthM } = object.assetDefinition;
      const corners = turnedCorners({ x: object.position.x, z: object.position.z, rotationY: object.rotation.y, widthM, depthM, scale: object.scale });
      expect(layoutObjectCorners(object)).toEqual(corners.map(({ x, z }) => ({ x, y: z })));
    }
  });
});
