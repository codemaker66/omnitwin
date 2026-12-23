import { cleanup, render } from "@testing-library/react";
import { CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE, type CanonicalLayoutSnapshotV0 } from "@omnitwin/types";
import { Object3D, Vector3 } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LayoutPlanThumbnail } from "../LayoutPlanThumbnail.js";

interface Drawn {
  readonly width: number;
  readonly height: number;
  readonly angle: number;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** What the small plan drew of its pieces: each piece's own box, and the turn the canvas had while it was filled. */
function piecesDrawn(snapshot: CanonicalLayoutSnapshotV0): readonly Drawn[] {
  const drawn: Drawn[] = [];
  let angle = 0;
  let inPiece = false;
  const context = {
    save: () => { inPiece = true; angle = 0; },
    restore: () => { inPiece = false; },
    rotate: (radians: number) => { angle += radians; },
    fillRect: (_x: number, _y: number, width: number, height: number) => {
      if (inPiece) drawn.push({ width, height, angle });
    },
    translate: () => undefined, clearRect: () => undefined, beginPath: () => undefined, closePath: () => undefined,
    moveTo: () => undefined, lineTo: () => undefined, fill: () => undefined, stroke: () => undefined, ellipse: () => undefined,
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  render(<LayoutPlanThumbnail snapshot={snapshot} label="Dinner" />);
  return drawn;
}

describe("LayoutPlanThumbnail", () => {
  // A slanted table was drawn as its mirror image (T-1027).
  it.each([-75, -45, -30, -15, 0, 15, 30, 45, 60, 90, 180])("draws a table turned %i degrees the way it stands in the room", (degrees) => {
    const source = CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE.objects[0];
    if (source === undefined) throw new Error("The fixture has no piece");
    const rotationY = (degrees * Math.PI) / 180;
    const drawn = piecesDrawn({
      ...CANONICAL_LAYOUT_SNAPSHOT_V0_FIXTURE,
      objects: [{
        ...source,
        position: { x: 10, y: 0, z: 5 },
        rotation: { x: 0, y: rotationY, z: 0 },
        scale: 1,
        assetDefinition: { ...source.assetDefinition, category: "table", collisionType: "box", widthM: 1.8, depthM: 0.75 },
      }],
    });

    expect(drawn).toHaveLength(1);
    const piece = drawn[0];
    if (piece === undefined) throw new Error("The table was not drawn");
    const halfW = piece.width / 2;
    const halfH = piece.height / 2;
    expect(halfW).toBeGreaterThan(halfH);
    const inRoom = new Object3D();
    inRoom.rotation.set(0, rotationY, 0);
    inRoom.updateMatrixWorld();
    const stands = new Vector3(halfW, 0, halfH).applyMatrix4(inRoom.matrixWorld);
    expect(halfW * Math.cos(piece.angle) - halfH * Math.sin(piece.angle)).toBeCloseTo(stands.x, 6);
    expect(halfW * Math.sin(piece.angle) + halfH * Math.cos(piece.angle)).toBeCloseTo(stands.z, 6);
  });
});
