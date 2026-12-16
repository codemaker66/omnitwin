// Lab probe, never committed: in the hall as built, from the planner's opening view outside the door wall, where
// floor clicks deep in the hall first meet the hall under three's own raycast (what the planner did before) and
// under the raycast that keeps to the cuts. Written to $LAB_OUT/notes/hall-three-raycast.jsonl; it asserts only
// that it measured.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Mesh, MeshBasicMaterial, Raycaster, Vector3, type Intersection } from "three";
import { HALL_CUTS, wallCutHeight } from "../GrandHallModel.js";
import { HALL_VIEW_POSES } from "../HallViewDirector.js";
import { raycastUnderTheCuts, sectionMaskClearsBays } from "../hall-cut-raycast.js";
import { hallGeometry, hallThresholdGeometry, hallWallGeometry } from "../hall-geometry.js";
import { parseWallRelief } from "../hall-relief.js";
import { HALL_WALLS } from "../hall-spec.js";
import { drawnRelief } from "../hall-walls.js";

describe("lab probe: the hall under three's raycast and under the cuts", () => {
  it("writes down the first hit of each floor click deep in the hall", () => {
    const bytes = readFileSync(path.resolve("public/rooms/grand-hall/survey-2026-07-11/walls-relief.bin"));
    const relief = parseWallRelief(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const camera = HALL_VIEW_POSES.room.position;
    const cuts = [...HALL_WALLS.map((wall) => wallCutHeight("overview", wall, camera)), HALL_CUTS.hidden];
    const plain: Mesh[] = [];
    const cut: Mesh[] = [];
    for (const built of [hallGeometry(), hallWallGeometry(drawnRelief(relief)), hallThresholdGeometry()]) {
      for (const [key, part] of built.geometries) {
        const own = new Mesh(part, new MeshBasicMaterial());
        own.name = key;
        own.updateMatrixWorld(true);
        plain.push(own);
        const kept = new Mesh(part, new MeshBasicMaterial());
        kept.name = key;
        kept.raycast = (raycaster, intersects) => { raycastUnderTheCuts(kept, raycaster, intersects, cuts, sectionMaskClearsBays(key)); };
        kept.updateMatrixWorld(true);
        cut.push(kept);
      }
    }
    const out = process.env["LAB_OUT"] === undefined ? path.resolve("zz-lab-notes") : path.join(process.env["LAB_OUT"], "notes");
    mkdirSync(out, { recursive: true });
    const file = path.join(out, "hall-three-raycast.jsonl");
    appendFileSync(file, `${JSON.stringify({ what: "cuts", camera, cuts })}\n`);
    const origin = new Vector3(...camera);
    const describeHit = (hit: Intersection | undefined): Record<string, unknown> => (hit === undefined
      ? { hit: null }
      : { hit: hit.object.name, at: hit.point.toArray().map((v) => Number(v.toFixed(3))) });
    let offTheFloor = 0;
    let clicks = 0;
    for (let x = -8; x <= 8; x += 1) {
      for (let z = -3; z <= 3; z += 1) {
        const target = new Vector3(x, 0, z);
        const raycaster = new Raycaster(origin, target.clone().sub(origin).normalize());
        const three = raycaster.intersectObjects(plain, false)[0];
        const kept = raycaster.intersectObjects(cut, false)[0];
        clicks += 1;
        const threeOff = three === undefined ? Number.POSITIVE_INFINITY : three.point.distanceTo(target);
        if (threeOff > 0.02) offTheFloor += 1;
        appendFileSync(file, `${JSON.stringify({ what: "click", target: [x, 0, z], three: describeHit(three), underTheCuts: describeHit(kept), threeOff: Number(threeOff.toFixed(3)) })}\n`);
      }
    }
    appendFileSync(file, `${JSON.stringify({ what: "summary", clicks, threeOffTheFloor: offTheFloor })}\n`);
    console.log(`hall under three's raycast: ${String(offTheFloor)} of ${String(clicks)} floor clicks stop above the floor`);
    expect(clicks).toBeGreaterThan(0);
  }, 300_000);
});
