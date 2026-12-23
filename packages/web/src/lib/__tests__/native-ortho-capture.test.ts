import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TRADES_HALL_ROOM_FLOORS } from "@omnitwin/types";
import { Color, Group, OrthographicCamera, RenderTarget, Scene, Vector3, type Camera } from "three";
import { mrt, output as passOutput, vec4 } from "three/tsl";
import { WebGPURenderer } from "three/webgpu";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLAN_THUMBNAIL, THUMBNAIL_MAX_LENGTH, captureOrthographic, copyNativeCapturePixels, isUniformImage } from "../ortho-capture.js";
import { registerNativeSceneRenderer } from "../native-renderer.js";
import { floorCentre, plannerRoomOf, type PlannerRoomDimensions } from "../room-floor.js";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => { resolve = yes; });
  return { promise, resolve };
}

/** A 2x2 WebGPU readback (256-byte rows) whose pixels differ: a capture that drew something. */
function drawnPixels(): Uint8Array {
  const pixels = new Uint8Array(264);
  pixels.set([200, 180, 150, 255, 40, 30, 20, 255], 0);
  pixels.set([90, 90, 90, 255, 10, 200, 10, 255], 256);
  return pixels;
}

function captureFixture() {
  const scene = new Scene();
  const background = new Color("#fff0dd");
  scene.background = background;
  const labels = new Group();
  labels.name = "diagram-labels";
  labels.visible = false;
  scene.add(labels);
  const previousTarget = new RenderTarget(10, 10);
  const renderer = Object.assign(new WebGPURenderer(), {
    backend: { isWebGPUBackend: true },
    getRenderTarget: () => previousTarget,
    getActiveCubeFace: () => 2,
    getActiveMipmapLevel: () => 1,
    setRenderTarget: vi.fn(),
    render: vi.fn((_scene: Scene, _camera: Camera) => undefined),
    readRenderTargetPixelsAsync: vi.fn(() => Promise.resolve(drawnPixels())),
    xr: { enabled: true }, autoClear: false,
  });
  const unregister = registerNativeSceneRenderer(scene, renderer);
  const image: ImageData = { data: new Uint8ClampedArray(16), width: 2, height: 2, colorSpace: "srgb" };
  const putImageData = vi.fn();
  const context: Pick<CanvasRenderingContext2D, "createImageData" | "putImageData"> = {
    createImageData: () => image, putImageData,
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,capture");
  return { scene, background, labels, previousTarget, renderer, unregister, putImageData, encode };
}

afterEach(() => { vi.restoreAllMocks(); });

/** The planner's room for a floor outline in metres, as the room hook makes it from the room's stored row. */
function roomOf(outline: readonly { readonly x: number; readonly y: number }[]): PlannerRoomDimensions {
  return plannerRoomOf(outline.map((point) => [point.x, point.y] as const), 5, []);
}

/** The camera the plan picture of `room` is drawn with, its picture the plan thumbnail's 800 by 533, framed as the planner frames it. */
async function planCameraFor(room: PlannerRoomDimensions): Promise<OrthographicCamera> {
  const fixture = captureFixture();
  const drawn: { with: Camera | null } = { with: null };
  fixture.renderer.render.mockImplementation((_scene, camera) => { drawn.with = camera; });
  const centre = room.floor === undefined ? { x: 0, z: 0 } : floorCentre(room.floor);
  await captureOrthographic(fixture.scene, room.width, room.length, { ...PLAN_THUMBNAIL, centre });
  fixture.unregister();
  const camera = drawn.with;
  if (!(camera instanceof OrthographicCamera)) throw new Error("the picture was not drawn");
  camera.updateMatrixWorld(true);
  return camera;
}

/** How far inside the picture's nearest edge a point of the floor falls, metres; below 0 when it is outside it. */
function insideBy(camera: OrthographicCamera, x: number, z: number): number {
  const seen = new Vector3(x, 0, z).project(camera);
  return Math.min(camera.right * (1 - Math.abs(seen.x)), camera.top * (1 - Math.abs(seen.y)));
}

// The picture sent with a layout was aimed at 0,0 whatever the room. The Robert Adam Room's floor runs from z = -3.7 to
// +9.0, so its picture had 5.65 m to spare on one side and 0.35 m on the other; a room recorded from one corner lost
// its far half. It is aimed at the middle of the room's bounds: every room is whole, with the same margin all round.
describe("the plan picture frames the room it is of", () => {
  const PADDING_M = 3;
  // Looking straight down, three's lookAt tips the camera by a ten-thousandth of a radian, 5 mm at its height.
  const WITHIN_M = 0.01;

  it("keeps every corner of the Robert Adam Room the padding inside the picture, its far end too", async () => {
    const outline = TRADES_HALL_ROOM_FLOORS["robert-adam-room"].outline;
    const camera = await planCameraFor(roomOf(outline));
    const margins = outline.map((point) => insideBy(camera, point.x, point.y));
    expect(Math.min(...margins)).toBeGreaterThanOrEqual(PADDING_M - WITHIN_M);
    // The far end's door recesses, at z = 9.0, and a round's outermost chair in its lower section.
    expect(insideBy(camera, -2, 9)).toBeGreaterThanOrEqual(PADDING_M - WITHIN_M);
    expect(insideBy(camera, -2.9, 8.6)).toBeGreaterThan(PADDING_M);
  });

  it("has a room recorded from one corner in the picture whole, its far tables included", async () => {
    const camera = await planCameraFor(roomOf([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }]));
    for (const [x, z] of [[0, 0], [20, 0], [20, 10], [0, 10], [18.5, 8.5]] as const) {
      expect(insideBy(camera, x, z), `${String(x)}, ${String(z)}`).toBeGreaterThan(0);
    }
  });

  it("still frames a room centred on the origin on the origin", async () => {
    const camera = await planCameraFor(roomOf([{ x: -10.5, y: -5 }, { x: 10.5, y: -5 }, { x: 10.5, y: 5 }, { x: -10.5, y: 5 }]));
    expect([camera.position.x, camera.position.z]).toEqual([0, 0]);
    expect(Math.abs(insideBy(camera, 10.5, 5) - PADDING_M)).toBeLessThan(WITHIN_M);
  });
});

describe("native orthographic capture", () => {
  it("restores the live framebuffer and scene before awaiting GPU readback", async () => {
    const fixture = captureFixture();
    const pending = deferred<Uint8Array>();
    fixture.renderer.readRenderTargetPixelsAsync.mockReturnValue(pending.promise);
    fixture.renderer.render.mockImplementation((scene) => {
      expect(scene).toBe(fixture.scene);
      expect(fixture.labels.visible).toBe(true);
      expect(fixture.renderer.xr.enabled).toBe(false);
      expect(fixture.renderer.autoClear).toBe(true);
    });
    const dispose = vi.spyOn(RenderTarget.prototype, "dispose");
    const capture = captureOrthographic(fixture.scene, 20, 30, { width: 2, height: 2 });
    expect(fixture.labels.visible).toBe(false);
    expect(fixture.scene.background).toBe(fixture.background);
    expect(fixture.renderer.xr.enabled).toBe(true);
    expect(fixture.renderer.autoClear).toBe(false);
    expect(fixture.renderer.setRenderTarget).toHaveBeenLastCalledWith(fixture.previousTarget, 2, 1);
    expect(dispose).not.toHaveBeenCalled();
    pending.resolve(drawnPixels());
    expect(await capture).toBe("data:image/png;base64,capture");
    expect(dispose).toHaveBeenCalledOnce();
    expect(fixture.putImageData).toHaveBeenCalledOnce();
    fixture.unregister();
  });

  it("restores labels and renderer state and disposes target after a rendering failure", async () => {
    const fixture = captureFixture();
    fixture.renderer.render.mockImplementation(() => { throw new Error("GPU draw failed"); });
    const dispose = vi.spyOn(RenderTarget.prototype, "dispose");
    expect(await captureOrthographic(fixture.scene, 20, 30, { width: 2, height: 2 })).toBeNull();
    expect(fixture.labels.visible).toBe(false);
    expect(fixture.scene.background).toBe(fixture.background);
    expect(fixture.renderer.autoClear).toBe(false);
    expect(fixture.renderer.xr.enabled).toBe(true);
    expect(fixture.renderer.setRenderTarget).toHaveBeenLastCalledWith(fixture.previousTarget, 2, 1);
    expect(dispose).toHaveBeenCalledOnce();
    fixture.unregister();
  });

  it("gives no image for a capture that drew nothing (every pixel the same)", async () => {
    const fixture = captureFixture();
    // WebGPU rows sit 256 bytes apart: each 8-byte row of one colour, then zero padding the guard must not see.
    const readback = new Uint8Array(264);
    readback.fill(7, 0, 8);
    readback.fill(7, 256, 264);
    fixture.renderer.readRenderTargetPixelsAsync.mockResolvedValue(readback);
    expect(await captureOrthographic(fixture.scene, 20, 30, { width: 2, height: 2 })).toBeNull();
    expect(fixture.putImageData).not.toHaveBeenCalled();
    expect(fixture.encode).not.toHaveBeenCalled();
    expect(isUniformImage(new Uint8ClampedArray(16))).toBe(true);
    fixture.unregister();
  });

  it("encodes the plan thumbnail as JPEG at 0.85, lower only to fit the API's cap", async () => {
    const fixture = captureFixture();
    const asked: unknown[] = [];
    fixture.encode.mockImplementation((type?: string, quality?: unknown) => {
      asked.push([type, quality]);
      return `data:image/jpeg;base64,${"A".repeat(quality === 0.65 ? 1000 : THUMBNAIL_MAX_LENGTH)}`;
    });
    const thumbnail = await captureOrthographic(fixture.scene, 20, 30, { ...PLAN_THUMBNAIL, width: 2, height: 2 });
    expect(asked).toEqual([["image/jpeg", 0.85], ["image/jpeg", 0.75], ["image/jpeg", 0.65]]);
    expect(thumbnail?.length).toBeLessThanOrEqual(THUMBNAIL_MAX_LENGTH);
    fixture.unregister();
  });

  it("sends no thumbnail the API would refuse, whatever the quality", async () => {
    const fixture = captureFixture();
    fixture.encode.mockReturnValue(`data:image/jpeg;base64,${"A".repeat(THUMBNAIL_MAX_LENGTH)}`);
    expect(await captureOrthographic(fixture.scene, 20, 30, { ...PLAN_THUMBNAIL, width: 2, height: 2 })).toBeNull();
    expect(fixture.encode).toHaveBeenCalledTimes(4);
    fixture.unregister();
  });

  it("keeps the thumbnail within the cap the API enforces, as a JPEG it accepts", () => {
    const route = readFileSync(resolve(import.meta.dirname, "../../../../api/src/routes/public-configs.ts"), "utf8");
    const cap = /MAX_THUMBNAIL_STRING_LEN = ([\d_]+);/.exec(route)?.[1];
    expect(Number(cap?.replaceAll("_", ""))).toBe(THUMBNAIL_MAX_LENGTH);
    expect(route).toContain("data:image/jpeg;base64,");
    expect(PLAN_THUMBNAIL).toMatchObject({ width: 800, height: 533, type: "image/jpeg", maxLength: THUMBNAIL_MAX_LENGTH });
  });

  it.each([false, true])("draws without the outputs a precompile job holds, and hands them back (draw fails: %s)", async (fails) => {
    // A job holds the scene pass's outputs while it compiles (lib/native-precompile.ts); the plan's
    // target names none of them, and drawn with them every material wrote nothing (4 Nov 2026).
    const fixture = captureFixture();
    const held = mrt({ output: passOutput, normal: vec4(0, 0, 0, 1) });
    fixture.renderer.setMRT(held);
    fixture.renderer.render.mockImplementation(() => {
      expect(fixture.renderer.getMRT()).toBeNull();
      if (fails) throw new Error("GPU draw failed");
    });
    const capture = await captureOrthographic(fixture.scene, 20, 30, { width: 2, height: 2 });
    expect(capture === null).toBe(fails);
    expect(fixture.renderer.render).toHaveBeenCalledOnce();
    expect(fixture.renderer.getMRT()).toBe(held);
    fixture.unregister();
  });

  it("returns no image for a room whose middle is not a number", async () => {
    const fixture = captureFixture();
    expect(await captureOrthographic(fixture.scene, 20, 30, { width: 2, height: 2, centre: { x: Number.NaN, z: 0 } })).toBeNull();
    expect(fixture.renderer.render).not.toHaveBeenCalled();
    fixture.unregister();
  });

  it("returns no image when the live native renderer is unavailable", async () => {
    expect(await captureOrthographic(new Scene(), 20, 30)).toBeNull();
  });

  it("normalizes WebGPU and WebGL readback row origins", () => {
    const data = new Uint8Array([10, 0, 0, 255, 20, 0, 0, 255]);
    const output = new Uint8ClampedArray(8);
    copyNativeCapturePixels(data, output, 1, 2, false);
    expect([...output]).toEqual([...data]);
    copyNativeCapturePixels(data, output, 1, 2, true);
    expect([...output]).toEqual([20, 0, 0, 255, 10, 0, 0, 255]);
  });

  it("removes WebGPU's 256-byte row padding without copying it into the image", () => {
    const data = new Uint8Array(260).fill(99);
    data.set([10, 20, 30, 255], 0);
    data.set([40, 50, 60, 255], 256);
    const output = new Uint8ClampedArray(8);
    copyNativeCapturePixels(data, output, 1, 2, false, 256);
    expect([...output]).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
  });
});
