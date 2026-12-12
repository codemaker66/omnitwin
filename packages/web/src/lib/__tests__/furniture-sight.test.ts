import {
  BoxGeometry, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, Scene, type Object3D,
} from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeMainRenderer, type FakeDrawScript } from "../../components/__tests__/fake-main-renderer.js";
import {
  __resetFurnitureSightForTests, __sightEveryWatchedPieceForTests, addSightSource, furnitureSightWatching,
  partAccount, probeSightPart, subscribeFurnitureSight, unwatchFurnitureSight, watchFurnitureSight,
  type FurnitureSight, type SightProbe,
} from "../furniture-sight.js";

// The sight ledger (R162, R163, R171): a watched piece is published at the END
// of the first main-view render that accounted for EVERY part of it, drawn
// (its own draws, net of nested renders), culled as outside the view, or
// hidden by the app's own state; a pipeline that was not ready never counts.

interface Heard { readonly sights: readonly FurnitureSight[]; readonly drawnMs: number; readonly during: boolean }

let now = 1_000;
let rendering = false;
let fake: FakeMainRenderer;
let scene: Scene;
let camera: PerspectiveCamera;
let heard: Heard[];
let releases: (() => void)[];

function part(name: string, x = 0): Mesh {
  const mesh = new Mesh(new BoxGeometry(0.5, 0.5, 0.5), new MeshBasicMaterial());
  mesh.name = name;
  mesh.position.set(x, 0, 0);
  scene.add(mesh);
  return mesh;
}

/** A piece drawn as plain meshes, every one a part (as the individual path). */
function piece(id: string, meshes: readonly Mesh[]): Map<Object3D, SightProbe> {
  const probes = new Map<Object3D, SightProbe>(meshes.map((mesh) => [mesh, probeSightPart(mesh)]));
  releases.push(addSightSource({
    account: (pass, note) => {
      for (const [mesh, probe] of probes) note(id, partAccount(probe, mesh, pass), probe.part);
    },
  }));
  releases.push(() => { for (const probe of probes.values()) probe.release(); });
  return probes;
}

function frame(script: FakeDrawScript = {}): void {
  fake.script = script;
  now += 1000 / 60;
  rendering = true;
  try { fake.render(scene, camera); } finally { rendering = false; }
}

beforeEach(() => {
  __resetFurnitureSightForTests();
  now = 1_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  fake = new FakeMainRenderer(document.createElement("canvas"), { elapse: (ms) => { now += ms; } });
  scene = new Scene();
  camera = new PerspectiveCamera(50, 1.6, 0.1, 100);
  camera.position.set(0, 0, 6);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  heard = [];
  releases = [];
  releases.push(subscribeFurnitureSight((sights, drawnMs) => { heard.push({ sights, drawnMs, during: rendering }); }));
});

afterEach(() => {
  for (const release of releases.reverse()) release();
  __resetFurnitureSightForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the sight ledger", () => {
  it("publishes a watched piece at the end of the first main view that drew every part, with that render's end, and lets it go", () => {
    const a = part("a", -0.5), b = part("b", 0.5);
    piece("chair", [a, b]);
    watchFurnitureSight("chair");
    expect(furnitureSightWatching()).toBe(true);
    frame({ takesMs: 2_000 });
    expect(heard).toHaveLength(1);
    const [first] = heard;
    expect(first?.during).toBe(true);
    // The end of the render: the frame's start plus the 2 s it took.
    expect(first?.drawnMs).toBe(1_000 + 1000 / 60 + 2_000);
    expect(first?.sights).toEqual([{ id: "chair", accountedAs: "drawn", rawDraws: 2, nestedDraws: 0, ownDraws: 2 }]);
    expect(furnitureSightWatching()).toBe(false);
    frame();
    expect(heard).toHaveLength(1);
  });

  it("is idempotent: watching twice is one watch, published once", () => {
    piece("chair", [part("a")]);
    watchFurnitureSight("chair");
    watchFurnitureSight("chair");
    frame();
    frame();
    expect(heard.map((entry) => entry.sights.map((sight) => sight.id))).toEqual([["chair"]]);
  });

  it("needs EVERY part in the SAME render: parts ready in different renders never add up (R171 (2))", () => {
    const a = part("a", -0.5), b = part("b", 0.5);
    piece("chair", [a, b]);
    watchFurnitureSight("chair");
    frame({ ready: (object) => object !== b });
    frame({ ready: (object) => object !== a });
    expect(heard).toEqual([]);
    expect(fake.attempted).toEqual([a, b]);
    frame();
    expect(heard.map((entry) => entry.sights.map((sight) => sight.accountedAs))).toEqual([["drawn"]]);
  });

  it("never accounts a pipeline that was not ready, frame after frame, and accounts the first ready frame at its end", () => {
    const a = part("a");
    piece("chair", [a]);
    watchFurnitureSight("chair");
    for (let index = 0; index < 5; index++) frame({ ready: () => false });
    expect(heard).toEqual([]);
    const before = now;
    frame({ takesMs: 40 });
    expect(heard.map((entry) => entry.drawnMs)).toEqual([before + 1000 / 60 + 40]);
  });

  it("subtracts a shadow map drawn inside the window: its draws are not the part's own (R171 (1))", () => {
    const a = part("a", -0.5), b = part("b", 0.5);
    a.castShadow = true;
    b.castShadow = true;
    piece("chair", [a, b]);
    const sun = new OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
    sun.position.set(0, 0, 20);
    // drawCalls risen in b's main-view window, measured round the probe (the shadow pass calls b's pair too).
    let windowRaw = 0;
    let mark = 0;
    const measure: unknown = Reflect.get(b, "onBeforeRender");
    b.onBeforeRender = (...args) => {
      if (args[2] === camera) mark = fake.info.render.drawCalls;
      if (typeof measure === "function") Reflect.apply(measure, b, args);
    };
    const after: unknown = Reflect.get(b, "onAfterRender");
    b.onAfterRender = (...args) => {
      if (typeof after === "function") Reflect.apply(after, b, args);
      if (args[2] === camera) windowRaw = fake.info.render.drawCalls - mark;
    };
    watchFurnitureSight("chair");
    // As three: the first lit object's updateBefore renders the sun's map, every caster in it; this piece's own
    // pipelines are not ready.
    const shadowed = (ready: boolean): FakeDrawScript => {
      let drawn = false;
      return {
        ready: () => ready,
        during: (object, renderer) => {
          if (drawn || object !== b) return;
          drawn = true;
          renderer.renderNested(scene, sun, { casters: true });
        },
      };
    };
    frame(shadowed(false));
    // drawCalls rose inside the window, by the shadow map's draws: a plain proof would have passed.
    expect(windowRaw).toBe(2);
    expect(heard).toEqual([]);
    frame(shadowed(true));
    expect(windowRaw).toBe(3);
    expect(heard.map((entry) => entry.sights)).toEqual([[{ id: "chair", accountedAs: "drawn", rawDraws: 4, nestedDraws: 2, ownDraws: 2 }]]);
  });

  it("hears nothing from a render outside the main view: a capture, a shadow map alone, or a view of another camera", () => {
    const a = part("a");
    a.castShadow = true;
    piece("chair", [a]);
    watchFurnitureSight("chair");
    fake.renderNested(scene, camera);
    fake.renderNested(scene, new OrthographicCamera(-10, 10, 10, -10, 0.1, 100), { casters: true });
    // Inside the view, the part's main pipeline not ready, a reflection of another camera draws it.
    frame({ ready: () => false, during: (_object, renderer) => { renderer.renderNested(scene, new PerspectiveCamera()); } });
    expect(heard).toEqual([]);
    expect(furnitureSightWatching()).toBe(true);
  });

  it("starts from the next main view: a watch made inside an open view waits for the one after", () => {
    const a = part("a");
    piece("chair", [a]);
    frame({ during: () => { watchFurnitureSight("chair"); } });
    expect(heard).toEqual([]);
    frame();
    expect(heard.map((entry) => entry.sights.map((sight) => sight.id))).toEqual([["chair"]]);
  });

  it("accounts nothing for a piece no source holds, or a view that drew nothing", () => {
    piece("chair", [part("a")]);
    watchFurnitureSight("table");
    frame();
    watchFurnitureSight("chair");
    frame({ skip: true });
    expect(heard).toEqual([]);
    expect(fake.views).toBe(1);
  });

  it("accounts parts left out as three leaves them out: culled outside the frustum, hidden by visibility, layer or material", () => {
    const parts = { inside: part("inside"), culled: part("culled", 400), unculled: part("unculled", 400), hidden: part("hidden"),
      parentHidden: part("parent-hidden"), layered: part("layered"), clear: part("clear") };
    parts.unculled.frustumCulled = false;
    parts.hidden.visible = false;
    const parent = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    parent.visible = false;
    scene.add(parent);
    parent.add(parts.parentHidden);
    parts.layered.layers.set(5);
    const material = parts.clear.material;
    if (Array.isArray(material)) throw new Error("One material");
    material.visible = false;
    for (const [name, mesh] of Object.entries(parts)) piece(name, [mesh]);
    for (const name of Object.keys(parts)) watchFurnitureSight(name);
    frame();
    const accounts = Object.fromEntries((heard[0]?.sights ?? []).map((sight) => [sight.id, sight.accountedAs]));
    expect(accounts).toEqual({ inside: "drawn", culled: "culled", unculled: "drawn", hidden: "hidden", parentHidden: "hidden", layered: "hidden", clear: "hidden" });
  });

  it("calls a piece drawn only when every part drew; otherwise by its first part that did not", () => {
    const drawnPart = part("drawn"), culledPart = part("culled", 400), hiddenPart = part("hidden");
    hiddenPart.visible = false;
    piece("mixed-culled", [drawnPart, culledPart]);
    piece("mixed-hidden", [hiddenPart, culledPart]);
    watchFurnitureSight("mixed-culled");
    watchFurnitureSight("mixed-hidden");
    frame();
    expect(heard[0]?.sights.map((sight) => [sight.id, sight.accountedAs, sight.ownDraws])).toEqual([
      ["mixed-culled", "culled", 1],
      ["mixed-hidden", "hidden", 0],
    ]);
  });

  it("stops at an unwatch, and hears a piece watched again from a listener in a later view", () => {
    piece("chair", [part("a")]);
    watchFurnitureSight("chair");
    unwatchFurnitureSight("chair");
    frame();
    expect(heard).toEqual([]);
    let again = true;
    releases.push(subscribeFurnitureSight(() => {
      if (!again) return;
      again = false;
      watchFurnitureSight("chair");
    }));
    watchFurnitureSight("chair");
    frame();
    frame();
    expect(heard.map((entry) => entry.sights.map((sight) => sight.id))).toEqual([["chair"], ["chair"]]);
  });

  it("reports a listener that throws; the others still hear, and the view goes on", () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    piece("chair", [part("a")]);
    releases.push(subscribeFurnitureSight(() => { throw new Error("listener threw"); }));
    let after = 0;
    releases.push(subscribeFurnitureSight(() => { after += 1; }));
    watchFurnitureSight("chair");
    frame();
    expect(reported).toHaveBeenCalledOnce();
    expect(after).toBe(1);
    expect(heard).toHaveLength(1);
    watchFurnitureSight("chair");
    frame();
    expect(after).toBe(2);
  });

  it("chains a part's own render callbacks and gives them back when released", () => {
    const mesh = part("a");
    const before = vi.fn(), after = vi.fn();
    mesh.onBeforeRender = before;
    mesh.onAfterRender = after;
    const probe = probeSightPart(mesh);
    expect(Reflect.get(mesh, "onBeforeRender")).not.toBe(before);
    frame();
    expect(before).toHaveBeenCalledOnce();
    expect(after).toHaveBeenCalledOnce();
    probe.release();
    expect(Reflect.get(mesh, "onBeforeRender")).toBe(before);
    expect(Reflect.get(mesh, "onAfterRender")).toBe(after);
    const plain = part("b");
    const inherited: unknown = Reflect.get(plain, "onBeforeRender");
    probeSightPart(plain).release();
    expect(Object.hasOwn(plain, "onBeforeRender")).toBe(false);
    expect(Reflect.get(plain, "onBeforeRender")).toBe(inherited);
  });
});

describe("the driver's test seam (__sightEveryWatchedPieceForTests)", () => {
  it("accounts every watched piece drawn now, lets them go, and hears nothing with none watched", () => {
    __sightEveryWatchedPieceForTests(5);
    expect(heard).toEqual([]);
    watchFurnitureSight("a");
    watchFurnitureSight("b");
    __sightEveryWatchedPieceForTests(42);
    expect(heard).toEqual([{
      sights: [
        { id: "a", accountedAs: "drawn", rawDraws: 1, nestedDraws: 0, ownDraws: 1 },
        { id: "b", accountedAs: "drawn", rawDraws: 1, nestedDraws: 0, ownDraws: 1 },
      ],
      drawnMs: 42,
      during: false,
    }]);
    expect(furnitureSightWatching()).toBe(false);
  });

  it("is what a fake device that draws each watched piece does at the end of each main view", () => {
    watchFurnitureSight("a");
    frame({ everyWatchedPiece: true, takesMs: 3 });
    expect(heard.map((entry) => [entry.sights.map((sight) => sight.id), entry.drawnMs])).toEqual([[["a"], 1_000 + 1000 / 60 + 3]]);
  });

  it("resets watches and listeners", () => {
    watchFurnitureSight("a");
    __resetFurnitureSightForTests();
    expect(furnitureSightWatching()).toBe(false);
    watchFurnitureSight("a");
    __sightEveryWatchedPieceForTests(1);
    expect(heard).toEqual([]);
  });
});
