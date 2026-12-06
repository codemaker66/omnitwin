import { DirectionalLight, Light, Mesh, PerspectiveCamera, PlaneGeometry, PointLight, Scene } from "three";
import { lights, vec3 } from "three/tsl";
import { GLSLNodeBuilder, WebGPURenderer, WGSLNodeBuilder, type NodeBuilder } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { createOakFloorMaterial } from "../hall-floor.js";
import { HALL_DAYLIGHT_LAMP, HallFloorLights, floorLightsOf } from "../hall-floor-lights.js";

// ---------------------------------------------------------------------------
// The floor's lights (T-744). The first cases hold the floor's own node: which
// lights it builds a program from, given what a builder holds at that moment
// (a stand-in builder: the node reads four things of it and no more). The last
// put the same question to three itself: its WGSL and GLSL builders run on the
// floor's real material, with no device. What only a GPU shows is the picture.
// ---------------------------------------------------------------------------

interface HallLights {
  readonly chandeliers: readonly [PointLight, PointLight];
  readonly lamp: DirectionalLight;
  readonly sun: DirectionalLight;
}

/** The lights a drawn hall's scene holds: chandeliers, the rig's daylight lamp and, under the real sky, the sun. */
function hallLights(): HallLights {
  const chandeliers: [PointLight, PointLight] = [new PointLight(), new PointLight()];
  chandeliers[0].name = "chandelier-a";
  chandeliers[1].name = "chandelier-b";
  const lamp = new DirectionalLight();
  lamp.name = HALL_DAYLIGHT_LAMP;
  const sun = new DirectionalLight();
  sun.name = "grand-hall-sun";
  sun.castShadow = true;
  return { chandeliers, lamp, sun };
}

/** What three makes of one light as a program is built, stood in for by the light itself. */
class LightNodeStandIn {
  readonly isAnalyticLightNode = true;
  readonly light: Light;

  constructor(light: Light) {
    this.light = light;
  }

  getHash(): string {
    return `light-${String(this.light.id)}`;
  }
}

/**
 * As much of three's builder as a lights node reads while a program is built: the scene's lights node (three's
 * NodeManager sets it from the drawn object), the material's own lightings, the renderer's class for a light, and
 * the builder's own notes on each node. One builder is one build.
 */
function buildHolding(sceneLights: unknown): NodeBuilder {
  const notes = new Map<object, Record<string, unknown>>();
  // An object of the builder's shape as far as a lights node reads it, and no further.
  const builder: object = {
    lightsNode: sceneLights,
    context: { materialLightings: [] },
    renderer: { library: { getLightNodeClass: (): typeof LightNodeStandIn => LightNodeStandIn } },
    getDataFromNode: (node: object): Record<string, unknown> => {
      const known = notes.get(node) ?? {};
      notes.set(node, known);
      return known;
    },
    getNodeProperties: (): Record<string, unknown> => ({}),
  };
  // A deliberate, unchecked cast: this is not a NodeBuilder, only the part of one these cases read. three's own
  // builders are run in the last block of this file.
  return builder as NodeBuilder;
}

/** The light a stand-in light node was made for. */
function lightOf(lightNode: object): Light {
  if (lightNode instanceof LightNodeStandIn) return lightNode.light;
  throw new Error("a light node that the stand-in library did not make");
}

/** The lights `floor` builds a program from in this build, by name, in three's own order (by id: as made above). */
function builtFrom(floor: HallFloorLights, build: NodeBuilder): string[] {
  return floor.setupLightsNode(build).map((lightNode) => lightOf(lightNode).name);
}

describe("the floor's lights", () => {
  it("are the scene's without the rig's daylight lamp, in the scene's order", () => {
    const { chandeliers, lamp, sun } = hallLights();
    expect(floorLightsOf([chandeliers[0], lamp, chandeliers[1], sun])).toEqual([chandeliers[0], chandeliers[1], sun]);
    expect(floorLightsOf([lamp])).toEqual([]);
    expect(floorLightsOf([])).toEqual([]);
  });

  it("are taken from the scene as a program is built: the chandeliers stay and the lamp is left out", () => {
    const { chandeliers, lamp } = hallLights();
    const floor = new HallFloorLights();
    expect(builtFrom(floor, buildHolding(lights([chandeliers[0], lamp, chandeliers[1]])))).toEqual(["chandelier-a", "chandelier-b"]);
  });

  // Under the real sky the sun joins the scene after the floor has been drawn. It casts the furniture's shadows
  // across the floor, so a floor that kept its first list would have neither the sun's light nor its shadows.
  it("take the sun when it joins the scene later, at the next build", () => {
    const { chandeliers, lamp, sun } = hallLights();
    const scene = lights([...chandeliers, lamp]);
    const floor = new HallFloorLights();
    const first = buildHolding(scene);
    const before = floor.getHash(first);
    expect(builtFrom(floor, first)).toEqual(["chandelier-a", "chandelier-b"]);
    scene.setLights([...chandeliers, lamp, sun]);
    const next = buildHolding(scene);
    // The hash is the first thing a build asks a node for, and three works it out from the list: the new one.
    expect(floor.getHash(next)).not.toBe(before);
    expect(builtFrom(floor, next)).toEqual(["chandelier-a", "chandelier-b", "grand-hall-sun"]);
  });

  // three puts the node being set up in the scene's place for the length of its setup.
  it("keep their list while their own setup runs, when the builder's node is this one", () => {
    const { chandeliers, lamp, sun } = hallLights();
    const floor = new HallFloorLights();
    builtFrom(floor, buildHolding(lights([...chandeliers, lamp, sun])));
    expect(builtFrom(floor, buildHolding(floor))).toEqual(["chandelier-a", "chandelier-b", "grand-hall-sun"]);
  });

  it("are taken as the node is set up too, and the builder holds the scene's node again after", () => {
    const { chandeliers, lamp } = hallLights();
    const scene = lights([...chandeliers, lamp]);
    const floor = new HallFloorLights();
    const build = buildHolding(scene);
    floor.setup(build);
    expect(floor.getLights().map((light) => light.name)).toEqual(["chandelier-a", "chandelier-b"]);
    const held: unknown = Reflect.get(build, "lightsNode");
    expect(held).toBe(scene);
  });

  it("are none in a build that has no scene's lights, whatever the last build had", () => {
    const { chandeliers } = hallLights();
    const floor = new HallFloorLights();
    expect(builtFrom(floor, buildHolding(lights([...chandeliers])))).toHaveLength(2);
    expect(builtFrom(floor, buildHolding(null))).toEqual([]);
  });

  // Both are asked before the first build, when no list has been taken.
  it("say they have lights before any list is taken, and keep one key whatever the list", () => {
    const { chandeliers, lamp, sun } = hallLights();
    const floor = new HallFloorLights();
    expect(floor.hasLights).toBe(true);
    const key = floor.customCacheKey();
    builtFrom(floor, buildHolding(lights([...chandeliers, lamp, sun])));
    expect(floor.customCacheKey()).toBe(key);
    expect(new HallFloorLights().customCacheKey()).toBe(key);
  });
});

// ---------------------------------------------------------------------------
// The same question put to three itself: r186's own WGSL and GLSL builders run
// on the floor's real material as the renderer runs them
// (Nodes._createNodeBuilder), with no device. The cases above say what the
// node does with what a builder holds; these say that three's builders hold
// it, and fail if an upgrade of three changes that.
// ---------------------------------------------------------------------------

/** A renderer that never reaches a device: every optional feature absent. */
class DeviceLessRenderer extends WebGPURenderer {
  override hasFeature(): boolean {
    return false;
  }

  override hasCompatibility(): boolean {
    return false;
  }
}

type MakeBuilder = (mesh: Mesh, renderer: WebGPURenderer) => object;
type FloorMaterial = ReturnType<typeof createOakFloorMaterial>;

const THREES_BUILDERS: readonly (readonly [string, MakeBuilder])[] = [
  ["WGSL (WebGPU)", (mesh, renderer) => new WGSLNodeBuilder(mesh, renderer)],
  ["GLSL (WebGL2)", (mesh, renderer) => new GLSLNodeBuilder(mesh, renderer)],
];

/** The names of the lights whose light nodes one of three's builders built into the floor's program, sorted. */
function lightsBuiltInto(make: MakeBuilder, floor: FloorMaterial, sceneLights: readonly Light[]): string[] {
  const scene = new Scene();
  const mesh = new Mesh(new PlaneGeometry(1, 1), floor);
  scene.add(mesh, ...sceneLights);
  const builder = make(mesh, new DeviceLessRenderer());
  Object.assign(builder, { scene, material: floor, camera: new PerspectiveCamera(), lightsNode: lights([...sceneLights]), environmentNode: null, fogNode: null, clippingContext: null });
  const context: unknown = Reflect.get(builder, "context");
  if (typeof context !== "object" || context === null) throw new Error("three's node builder has no context");
  Reflect.set(context, "material", floor);
  const build: unknown = Reflect.get(builder, "build");
  if (typeof build !== "function") throw new Error("three's node builder has no build()");
  Reflect.apply(build, builder, []);
  const built = new Set<string>();
  for (const held of ["updateNodes", "nodes"]) {
    const nodes: unknown = Reflect.get(builder, held);
    if (typeof nodes !== "object" || nodes === null || !(Symbol.iterator in nodes)) continue;
    for (const node of nodes as Iterable<unknown>) {
      if (typeof node !== "object" || node === null || Reflect.get(node, "isAnalyticLightNode") !== true) continue;
      const light: unknown = Reflect.get(node, "light");
      if (light instanceof Light) built.add(light.name);
    }
  }
  return [...built].sort();
}

for (const [name, make] of THREES_BUILDERS) {
  describe(`the floor's program as three's own ${name} builder builds it (no device)`, () => {
    it("is built from the chandelier and the sun, and never from the lamp", () => {
      const { chandeliers, lamp, sun } = hallLights();
      const floor = createOakFloorMaterial(vec3(1));
      expect(lightsBuiltInto(make, floor, [chandeliers[0], lamp, sun])).toEqual(["chandelier-a", "grand-hall-sun"]);
    });

    it("takes the lamp once the floor's own lights node is taken away, as master built it", () => {
      const { chandeliers, lamp, sun } = hallLights();
      const floor = createOakFloorMaterial(vec3(1));
      floor.lightsNode = null;
      expect(lightsBuiltInto(make, floor, [chandeliers[0], lamp, sun])).toEqual(["chandelier-a", HALL_DAYLIGHT_LAMP, "grand-hall-sun"]);
    });

    it("drops the sun at the next build after it has left the scene", () => {
      const { chandeliers, lamp, sun } = hallLights();
      const floor = createOakFloorMaterial(vec3(1));
      expect(lightsBuiltInto(make, floor, [chandeliers[0], lamp, sun])).toEqual(["chandelier-a", "grand-hall-sun"]);
      expect(lightsBuiltInto(make, floor, [chandeliers[0], lamp])).toEqual(["chandelier-a"]);
    });
  });
}
