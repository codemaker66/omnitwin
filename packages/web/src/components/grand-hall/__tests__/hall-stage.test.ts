import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { computeDistanceLimits, MAX_POLAR_ANGLE, MIN_POLAR_ANGLE } from "../../../lib/camera-rig.js";
import { setLensShift } from "../../../lib/lens-shift.js";
import { SHEET_SETTLE } from "../../planner-chrome/sheet-motion.js";
import { HALL_HALF_LENGTH, HALL_HALF_WIDTH, HALL_HEIGHT, HALL_LENGTH, HALL_WIDTH } from "../hall-spec.js";
import { hallStageFraming, mixLens, PLAN_MAX_HEIGHT_M, STAGE_MIN_PICTURE_PX, STAGE_PICTURE_RATIO, STAGE_SQUARING_SPRING, STAGE_WIDEST_PICTURE, stageLens, stagePoseAt, type HallStageFraming, type StageLens } from "../hall-stage.js";
import { HUD_CHANDELIER_CEILING_M, OVERVIEW_CHANDELIER_CEILING_M, STAGE_CHANDELIER_CEILING_M, STAGE_NEAR_CUT_M, hallChandelierCeiling, overviewChandelierCeiling } from "../hall-stage-cuts.js";

type Vec3 = readonly [number, number, number];

/**
 * Canvases the hall's picture fills from side to side, with the shelf's height already off: laptops and desktops,
 * and full HD as a maximised browser leaves it (953 px of the screen's 1080, and 920 px under a bookmarks bar).
 */
const CANVASES: readonly (readonly [number, number])[] = [[1440, 748], [1920, 928], [1366, 616], [2560, 1288], [1180, 668], [1920, 801], [1920, 768]];
/**
 * Canvases flatter than the hall's widest picture, as real windows leave them: a 768-line laptop (a 1366 x 641
 * window, less the shelf) and the same under a bookmarks bar, full HD at 125 % under a bookmarks bar, a 720-line
 * laptop, and a 21:9 and a 32:9 monitor.
 */
const FLAT_CANVASES: readonly (readonly [number, number])[] = [[1366, 489], [1366, 456], [1536, 552], [1280, 408], [3440, 1288], [5120, 1288]];
const EVERY_CANVAS: readonly (readonly [number, number])[] = [...CANVASES, ...FLAT_CANVASES];
/**
 * Squarer windows (a 5:4 or 4:3 monitor, a browser kept narrow): the picture is a smaller share of a taller canvas,
 * and Plan's long lens would stand its camera beyond the orbit's reach.
 */
const TALL_CANVASES: readonly (readonly [number, number])[] = [[1280, 872], [1600, 1048], [1366, 872], [1000, 800]];
const SKY = 48;

function cameraAt(width: number, height: number, position: Vec3, target: Vec3, lens: StageLens): PerspectiveCamera {
  const camera = new PerspectiveCamera(lens.fov, width / height, 0.1, 200);
  camera.position.set(position[0], position[1], position[2]);
  camera.lookAt(target[0], target[1], target[2]);
  camera.updateMatrixWorld();
  setLensShift(camera, { x: 0, y: lens.shiftY });
  return camera;
}

/** Where a point of the hall is drawn, CSS px from the canvas's top left. */
function drawn(camera: PerspectiveCamera, width: number, height: number, point: Vec3): { x: number; y: number } {
  const ndc = new Vector3(point[0], point[1], point[2]).project(camera);
  return { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height };
}

function framed(width: number, height: number): HallStageFraming {
  const framing = hallStageFraming(width, height, SKY);
  if (framing === null) throw new Error(`no stage for ${String(width)} x ${String(height)}`);
  return framing;
}

/** A point on the sight line `ray` radians below level from the stage's camera, `run` metres out. */
function along(framing: HallStageFraming, ray: number, run: number): Vec3 {
  const [x, y, z] = framing.position;
  return [x, y - Math.tan(ray) * run, z - run];
}

function held(width: number, height: number): { framing: HallStageFraming; camera: PerspectiveCamera } {
  const framing = framed(width, height);
  return { framing, camera: cameraAt(width, height, framing.position, framing.heldTarget, stageLens(framing, 0)) };
}

describe("the hall as a stage", () => {
  it.each(CANVASES)("stands the floor's near corners on the picture's foot corners (%i x %i)", (width, height) => {
    const { camera } = held(width, height);
    const left = drawn(camera, width, height, [-HALL_HALF_LENGTH, 0, HALL_HALF_WIDTH]);
    const right = drawn(camera, width, height, [HALL_HALF_LENGTH, 0, HALL_HALF_WIDTH]);
    expect(left.x).toBeCloseTo(0, 0);
    expect(right.x).toBeCloseTo(width, 0);
    // The foot stands a few centimetres above the floor's edge, so the edge itself is just under it: within half a percent of the canvas.
    for (const corner of [left, right]) {
      expect(corner.y).toBeGreaterThan(height - 0.5);
      expect(corner.y).toBeLessThan(height * 1.005);
    }
  });

  it.each(FLAT_CANVASES)("stands the hall's picture in the middle of a flatter canvas, with the night beside it (%i x %i)", (width, height) => {
    const { framing, camera } = held(width, height);
    // The picture's own width: the widest the hall is drawn, for this height.
    const beside = (width - STAGE_WIDEST_PICTURE * framing.picture.height) / 2;
    expect(beside).toBeGreaterThan(0);
    const left = drawn(camera, width, height, [-HALL_HALF_LENGTH, 0, HALL_HALF_WIDTH]);
    const right = drawn(camera, width, height, [HALL_HALF_LENGTH, 0, HALL_HALF_WIDTH]);
    expect(left.x).toBeCloseTo(beside, 0);
    expect(right.x).toBeCloseTo(width - beside, 0);
    for (const corner of [left, right]) {
      expect(corner.y).toBeGreaterThan(height - 0.5);
      expect(corner.y).toBeLessThan(height * 1.005);
    }
    // The camera stays where the widest picture puts it, however wide the canvas: clear of the walls' tops.
    expect(framed(width + 600, height)).toEqual(framing);
    expect(framing.position[1]).toBeGreaterThan(HALL_HEIGHT + 1.5);
  });

  it("brings the camera no closer than the widest picture needs: the same camera for every flatter canvas of one height", () => {
    const widest = framed(Math.ceil(STAGE_WIDEST_PICTURE * (616 - SKY)), 616);
    const flatter = framed(2400, 616);
    flatter.position.forEach((value, axis) => { expect(value).toBeCloseTo(widest.position[axis] ?? NaN, 2); });
    // And a canvas the picture still fills brings it closer than a squarer one does.
    expect(framed(1920, 768).position[1]).toBeLessThan(framed(1920, 928).position[1]);
    expect(framed(1920, 768).position[1]).toBeGreaterThan(flatter.position[1]);
  });

  it.each(EVERY_CANVAS)("meets the far wall's top with the night, and keeps the sky asked for (%i x %i)", (width, height) => {
    const { framing, camera } = held(width, height);
    const top = drawn(camera, width, height, [0, HALL_HEIGHT, -HALL_HALF_WIDTH]);
    expect(top.y).toBeGreaterThanOrEqual(framing.picture.top);
    expect(top.y).toBeLessThan(framing.picture.top + 0.03 * framing.picture.height);
    expect(framing.picture.top).toBeGreaterThanOrEqual(SKY - 1e-9);
    expect(framing.picture.top + framing.picture.height).toBeCloseTo(height, 9);
    // Nothing of the hall stands above the night's edge: the end walls' tops fall away from the far wall's.
    for (const z of [-HALL_HALF_WIDTH, 0, HALL_HALF_WIDTH]) {
      expect(drawn(camera, width, height, [-HALL_HALF_LENGTH, HALL_HEIGHT, z]).y).toBeGreaterThanOrEqual(framing.picture.top - 0.5);
    }
  });

  it.each(EVERY_CANVAS)("keeps every upright upright (%i x %i)", (width, height) => {
    const { camera } = held(width, height);
    for (const [x, z] of [[-HALL_HALF_LENGTH, 0], [HALL_HALF_LENGTH, HALL_HALF_WIDTH], [3, -HALL_HALF_WIDTH], [0, 2]] as const) {
      const foot = drawn(camera, width, height, [x, 0, z]);
      const head = drawn(camera, width, height, [x, HALL_HEIGHT, z]);
      expect(head.x).toBeCloseTo(foot.x, 6);
    }
    // And every line along the far wall level.
    const a = drawn(camera, width, height, [-HALL_HALF_LENGTH, 4, -HALL_HALF_WIDTH]);
    const b = drawn(camera, width, height, [HALL_HALF_LENGTH, 4, -HALL_HALF_WIDTH]);
    expect(a.y).toBeCloseTo(b.y, 6);
  });

  it("keeps the film frame's proportion where there is room, and gives the rest to the night", () => {
    const tall = framed(1440, 748);
    expect(tall.picture.height).toBeCloseTo(1440 / STAGE_PICTURE_RATIO, 9);
    expect(tall.picture.top).toBeCloseTo(748 - 1440 / STAGE_PICTURE_RATIO, 9);
    // A short canvas keeps its sky and takes a wider picture.
    const short = framed(1366, 616);
    expect(short.picture.top).toBe(SKY);
    expect(short.picture.height).toBe(616 - SKY);
  });

  it("looks at the floor's near edge about 33 degrees down, the slope the founder chose, from above the walls and under the chandeliers' ceiling", () => {
    let highest = 0;
    for (const [width, height] of [...EVERY_CANVAS, ...TALL_CANVASES]) {
      const { position } = framed(width, height);
      expect(position[0]).toBe(0);
      expect(position[1] / (position[2] - HALL_HALF_WIDTH)).toBeCloseTo(0.643, 9);
      expect(position[1]).toBeGreaterThan(HALL_HEIGHT);
      expect(position[1]).toBeLessThan(STAGE_CHANDELIER_CEILING_M);
      highest = Math.max(highest, position[1]);
    }
    // The highest camera: any canvas with the height for the film frame's 2.39:1, 12.7 m up.
    expect(highest).toBeCloseTo(12.7, 1);
  });

  it("draws the hall through a lens about 65 degrees across at a full-HD browser window, wider only on a flatter canvas", () => {
    // Across the floor's near edge, whose two ends the picture's foot corners hold, in degrees.
    const across = (width: number, height: number): number => {
      const { position } = framed(width, height);
      return (2 * Math.atan(HALL_HALF_LENGTH / (position[2] - HALL_HALF_WIDTH)) * 180) / Math.PI;
    };
    expect(across(1920, 801)).toBeCloseTo(65, 0);
    expect(across(1440, 748)).toBeCloseTo(56.3, 1);
    for (const [width, height] of FLAT_CANVASES) expect(across(width, height)).toBeCloseTo(72.5, 1);
    for (const [width, height] of [...EVERY_CANVAS, ...TALL_CANVASES]) expect(across(width, height)).toBeLessThan(73);
  });

  it.each([...EVERY_CANVAS, ...TALL_CANVASES])("gives the floor half the picture's height (%i x %i)", (width, height) => {
    const { framing, camera } = held(width, height);
    // The floor runs from the picture's foot up to the far wall's foot.
    const farFoot = drawn(camera, width, height, [0, 0, -HALL_HALF_WIDTH]);
    expect((height - farFoot.y) / framing.picture.height).toBeCloseTo(0.498, 3);
  });

  it.each([...EVERY_CANVAS, ...TALL_CANVASES])("stands the stage's camera inside the orbit's reach and angles, so letting go never pulls it in (%i x %i)", (width, height) => {
    const framing = framed(width, height);
    const [x, y, z] = framing.position;
    const [tx, ty, tz] = framing.freeTarget;
    const reach = computeDistanceLimits({ width: HALL_WIDTH, length: HALL_LENGTH, height: HALL_HEIGHT }).maxDistance;
    expect(Math.hypot(x - tx, y - ty, z - tz)).toBeLessThan(reach - 1);
    // The orbit's polar angle, from straight down onto the floor's middle.
    const polar = Math.atan2(Math.hypot(x - tx, z - tz), y - ty);
    expect(polar).toBeGreaterThan(MIN_POLAR_ANGLE);
    expect(polar).toBeLessThan(MAX_POLAR_ANGLE - 0.1);
  });

  it.each(EVERY_CANVAS)("shows the same picture when let go, top and bottom (%i x %i)", (width, height) => {
    const framing = framed(width, height);
    const free = cameraAt(width, height, framing.position, framing.freeTarget, stageLens(framing, framing.freePitch));
    const { camera } = held(width, height);
    for (const point of [[0, 0, HALL_HALF_WIDTH], [0, HALL_HEIGHT, -HALL_HALF_WIDTH], [0, 0, 0]] as const) {
      expect(drawn(free, width, height, point).x).toBeCloseTo(width / 2, 6);
    }
    // The canvas's foot and top lie on the same two sight lines through either lens.
    for (const lens of [free, camera]) {
      expect(drawn(lens, width, height, along(framing, framing.bottomRay, 12)).y).toBeCloseTo(height, 6);
      expect(drawn(lens, width, height, along(framing, framing.topRay, 20)).y).toBeCloseTo(0, 6);
    }
    // Let go, the camera looks at the middle of the floor, which the orbit turns about.
    expect(framing.freeTarget).toEqual([0, 0, 0]);
  });

  it("squares up without moving the picture's top or bottom", () => {
    const [width, height] = [1920, 928];
    const framing = framed(width, height);
    for (const squared of [0, 0.2, 0.5, 0.8, 1]) {
      const pose = stagePoseAt(framing, squared);
      const camera = cameraAt(width, height, framing.position, pose.target, pose.lens);
      expect(drawn(camera, width, height, along(framing, framing.bottomRay, 12)).y).toBeCloseTo(height, 6);
      expect(drawn(camera, width, height, along(framing, framing.topRay, 20)).y).toBeCloseTo(0, 6);
    }
    stagePoseAt(framing, 0).target.forEach((value) => { expect(value).toBeCloseTo(0, 9); });
    const levelled = stagePoseAt(framing, 1);
    levelled.target.forEach((value, axis) => { expect(value).toBeCloseTo(framing.heldTarget[axis] ?? NaN, 9); });
    expect(levelled.lens).toEqual(stageLens(framing, 0));
    // Past either end it stays at the end.
    expect(stagePoseAt(framing, 2)).toEqual(levelled);
  });

  it.each([...EVERY_CANVAS, ...TALL_CANVASES])("fits the plan's cut walls in the picture, under the night (%i x %i)", (width, height) => {
    const framing = framed(width, height);
    const camera = cameraAt(width, height, framing.plan.position, framing.plan.target, framing.plan.lens);
    // HALL_CUTS.plan, and the walls' thickness beyond the floor on each long side.
    const far = drawn(camera, width, height, [0, 3.12, -HALL_HALF_WIDTH - 0.95]);
    const nearSide = drawn(camera, width, height, [0, 3.12, HALL_HALF_WIDTH + 1.14]);
    expect(far.y).toBeGreaterThan(framing.picture.top);
    expect(nearSide.y).toBeLessThan(height);
    expect(drawn(camera, width, height, [HALL_HALF_LENGTH + 1.21, 3.12, 0]).x).toBeLessThan(width);
    // The hall's middle stands at the picture's middle, not the canvas's.
    const middle = framing.picture.top + framing.picture.height / 2;
    expect(Math.abs(drawn(camera, width, height, [0, 0, 0]).y - middle)).toBeLessThan(1);
  });

  it.each([...EVERY_CANVAS, ...TALL_CANVASES])("stands Plan's camera inside the orbit's reach (%i x %i)", (width, height) => {
    const { plan } = framed(width, height);
    // The reach the rig gives the orbit for a room of the hall's size: the orbit pulls a farther camera in to it.
    const reach = computeDistanceLimits({ width: HALL_WIDTH, length: HALL_LENGTH, height: HALL_HEIGHT }).maxDistance;
    expect(Math.hypot(plan.position[0] - plan.target[0], plan.position[1] - plan.target[1], plan.position[2] - plan.target[2])).toBeLessThan(reach - 1);
    expect(plan.position[1]).toBeLessThanOrEqual(PLAN_MAX_HEIGHT_M);
    // The long lens wherever it reaches, and a wider one only where it would not.
    expect(plan.lens.fov).toBeGreaterThanOrEqual(36);
    expect(plan.lens.fov).toBeLessThan(60);
  });

  it("keeps Plan's long lens on a laptop and widens it on a squarer window", () => {
    expect(framed(1440, 748).plan.lens.fov).toBe(36);
    expect(framed(1920, 928).plan.lens.fov).toBe(36);
    expect(framed(1280, 872).plan.lens.fov).toBeGreaterThan(40);
    expect(framed(1280, 872).plan.position[1]).toBe(PLAN_MAX_HEIGHT_M);
  });

  it("offers no stage on an upright canvas, a sliver, or none at all", () => {
    expect(hallStageFraming(390, 560, SKY)).toBeNull();
    expect(hallStageFraming(844, 154, SKY)).toBeNull();
    expect(hallStageFraming(1440, 40, SKY)).toBeNull();
    expect(hallStageFraming(0, 0, SKY)).toBeNull();
    // A phone on its side, under the bar's two lines: 150 px of picture is not worth holding.
    expect(hallStageFraming(844, 238, 88)).toBeNull();
    expect(hallStageFraming(1280, SKY + STAGE_MIN_PICTURE_PX - 1, SKY)).toBeNull();
    expect(hallStageFraming(1280, SKY + STAGE_MIN_PICTURE_PX, SKY)).not.toBeNull();
  });

  it("holds a stage however wide the canvas: no window is too flat for one while its picture is tall enough", () => {
    for (const width of [1280, 1920, 3440, 5120, 7680]) expect(hallStageFraming(width, 408, SKY)).not.toBeNull();
  });

  it("lowers the fourth wall under the floor", () => {
    expect(STAGE_NEAR_CUT_M).toBeLessThan(0);
  });

  it("shows the chandeliers from every stage camera while the stage is held or arriving, and only then from higher", () => {
    expect(overviewChandelierCeiling(true, true)).toBe(STAGE_CHANDELIER_CEILING_M);
    expect(overviewChandelierCeiling(true, false)).toBe(HUD_CHANDELIER_CEILING_M);
    expect(overviewChandelierCeiling(false, false)).toBe(OVERVIEW_CHANDELIER_CEILING_M);
    expect(overviewChandelierCeiling(false, true)).toBe(OVERVIEW_CHANDELIER_CEILING_M);
    // The rig's Room pose stands 12.6 m up: on the new screen with no stage held the chandeliers stay put away there,
    // between the camera and the tables, as they were before the lens changed.
    expect(12.6).toBeGreaterThan(overviewChandelierCeiling(true, false));
    // Every stage camera stands under the held stage's ceiling (the slope's case above finds the highest, 12.7 m).
    expect(STAGE_CHANDELIER_CEILING_M).toBeGreaterThan(12.71);
    // As the hall's model asks it each frame, by the stage's phase.
    expect(hallChandelierCeiling(true, "held")).toBe(STAGE_CHANDELIER_CEILING_M);
    expect(hallChandelierCeiling(true, "arriving")).toBe(STAGE_CHANDELIER_CEILING_M);
    expect(hallChandelierCeiling(true, "off")).toBe(HUD_CHANDELIER_CEILING_M);
    expect(hallChandelierCeiling(false, "held")).toBe(OVERVIEW_CHANDELIER_CEILING_M);
  });

  it("carries a lens part of the way between two views", () => {
    const from: StageLens = { fov: 55, shiftY: 0 };
    const to: StageLens = { fov: 35, shiftY: 0.5 };
    expect(mixLens(from, to, 0)).toEqual(from);
    expect(mixLens(from, to, 1)).toEqual(to);
    expect(mixLens(from, to, 0.5)).toEqual({ fov: 45, shiftY: 0.25 });
    expect(mixLens(from, to, 7)).toEqual(to);
    expect(mixLens(from, to, -1)).toEqual(from);
  });

  it("squares the camera up on the planner's sheet settle, kept as the stage's own copy while it is behind a flag", () => {
    // hall-stage.ts says why the numbers are written twice; this is what keeps the two the same. The setting was an
    // entry of the shared spring table until #357 moved it beside the sheets that rise on it.
    expect(STAGE_SQUARING_SPRING).toEqual(SHEET_SETTLE);
  });
});
