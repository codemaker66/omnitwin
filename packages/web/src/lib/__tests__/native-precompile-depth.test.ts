import { describe, expect, it, vi } from "vitest";
import {
  BoxGeometry, DoubleSide, HalfFloatType, Matrix4, Mesh, PerspectiveCamera, Scene, WebGPUCoordinateSystem, type Object3D,
} from "three";
import { Backend, MeshStandardNodeMaterial, NodeFrame, RenderTarget, WebGPURenderer, WGSLNodeBuilder, type Renderer } from "three/webgpu";
import { color } from "three/tsl";
import { buildPlannerPipeline, compileScenePass } from "../../components/scene/PlannerRenderPipeline.js";
import { compileEach, compileWithin } from "../native-precompile.js";
import { RENDER_PROFILES, governedRender, type QualityRung } from "../render-quality.js";

// The planner's arrival builds each of the room's shaders ahead of the frame that first draws it. These cases run
// three's own renderer, over a backend that draws nothing, and count the shaders it builds: what is compiled ahead
// must be what the frame then uses, or the arrival pays for every shader twice, the second time in one block.

/** Every value a finished shader reads as a uniform, of whichever stage. */
function uniformValues(builder: object): unknown[] {
  const stages: unknown = Reflect.get(builder, "uniforms");
  if (typeof stages !== "object" || stages === null) throw new Error("three keeps a shader's uniforms elsewhere now");
  return Object.values(stages).flatMap((stage: unknown) => (Array.isArray(stage) ? stage as { readonly node: { readonly value: unknown } }[] : []))
    .map((uniform) => uniform.node.value);
}

/**
 * three's renderer with no GPU behind it; `built` names each object a shader is built for, and `uniforms` holds, for
 * each shader finished, the object it was built for and every value it reads as a uniform.
 */
async function countingRenderer(): Promise<{
  readonly renderer: WebGPURenderer; readonly built: string[]; readonly uniforms: { readonly name: string; readonly values: unknown[] }[];
}> {
  const built: string[] = [];
  const uniforms: { readonly name: string; readonly values: unknown[] }[] = [];
  class CountingBackend extends Backend {
    readonly utils = { getTextureSampleData: () => ({ primarySamples: 1, isMSAA: false }) };
    override get coordinateSystem(): typeof WebGPUCoordinateSystem { return WebGPUCoordinateSystem; }
    getContext(): null { return null; }
    createNodeBuilder(object: Object3D, renderer: Renderer): WGSLNodeBuilder {
      built.push(object.name);
      const builder = new WGSLNodeBuilder(object, renderer);
      // The last thing three does for a shader, once every value it reads is known.
      const buildUpdateNodes: unknown = Reflect.get(builder, "buildUpdateNodes");
      if (typeof buildUpdateNodes !== "function") throw new Error("three finishes a shader elsewhere now");
      Reflect.set(builder, "buildUpdateNodes", () => {
        uniforms.push({ name: object.name, values: uniformValues(builder) });
        Reflect.apply(buildUpdateNodes, builder, []);
      });
      return builder;
    }
  }
  const canvas = Object.assign(document.createElement("canvas"), { width: 390, height: 844 });
  const renderer = new WebGPURenderer({ canvas });
  renderer.backend = new CountingBackend({ canvas });
  await renderer.init();
  return { renderer, built, uniforms };
}

/** Moves three on to its next frame, as its animation loop does. */
function nextFrame(renderer: WebGPURenderer): void {
  const nodes: unknown = Reflect.get(renderer, "_nodes");
  const frame: unknown = typeof nodes === "object" && nodes !== null ? Reflect.get(nodes, "nodeFrame") : null;
  if (!(frame instanceof NodeFrame)) throw new Error("three counts its frames elsewhere now");
  frame.update();
}

function room(): { readonly scene: Scene; readonly camera: PerspectiveCamera } {
  const scene = new Scene();
  const camera = new PerspectiveCamera(50, 390 / 844, 0.1, 100);
  camera.position.z = 5;
  for (const name of ["floor", "walls"]) {
    const material = new MeshStandardNodeMaterial();
    material.name = name;
    const mesh = new Mesh(new BoxGeometry(), material);
    mesh.name = name;
    scene.add(mesh);
  }
  return { scene, camera };
}

const PROFILES = Object.values(RENDER_PROFILES).filter((profile) => profile.name !== "off");
const RUNGS: readonly (readonly QualityRung[])[] = [[], ["bloom"], ["ambientOcclusion"], ["ambientOcclusion", "bloom"]];

describe("the scene pass compiled ahead", () => {
  // Every chain a visitor can be given: each device's own, and what is left of it once the governor gives effects up.
  for (const own of PROFILES) {
    for (const given of RUNGS) {
      const { profile, sceneNormals } = { profile: governedRender(own, 2, given).profile, sceneNormals: own.ambientOcclusion !== null };
      it(`${own.name}${given.length === 0 ? "" : ` without ${given.join(" and ")}`}: the frames draw the shaders compiled for them, and build none again`, async () => {
        const { renderer, built } = await countingRenderer();
        const { scene, camera } = room();
        const chain = buildPlannerPipeline(renderer, scene, camera, profile, null, sceneNormals);
        const ofTheRoom = (): string[] => built.filter((name) => name === "floor" || name === "walls");

        await compileScenePass(renderer, chain, scene, camera, new AbortController().signal);
        expect(ofTheRoom()).toEqual(["floor", "walls"]);

        // One frame with the bloom and one without. three draws a pass once a frame, so the second is given its own.
        let draws = 0;
        scene.onBeforeRender = () => { draws += 1; };
        chain.pipeline.render();
        chain.bloom?.setWeight(0);
        nextFrame(renderer);
        chain.pipeline.render();
        expect(draws, "the room is drawn in both").toBe(2);
        expect(ofTheRoom(), "a frame built the room's shaders again").toEqual(["floor", "walls"]);
        chain.dispose();
      });
    }
  }

  // Under temporal smoothing every shader also writes how far its surface moved. TRAA shifts the camera by a part of a
  // pixel each frame, so that has to be measured with the projection it kept from before the shift: with the camera's
  // own, a still room reports motion and is drawn soft.
  describe.each(PROFILES.filter((profile) => profile.antiAlias === "temporal"))("$name: motion", (profile) => {
    async function planner(): Promise<Awaited<ReturnType<typeof countingRenderer>> & ReturnType<typeof room> & {
      readonly chain: ReturnType<typeof buildPlannerPipeline>;
      /** Of the shaders built for the room, how many measure motion with TRAA's own projection. */
      readonly steady: () => { readonly built: number; readonly steady: number };
    }> {
      const counting = await countingRenderer();
      const { scene, camera } = room();
      const chain = buildPlannerPipeline(counting.renderer, scene, camera, profile);
      const steady = (): { readonly built: number; readonly steady: number } => {
        const kept: unknown = chain.temporal === null ? null : Reflect.get(chain.temporal, "_originalProjectionMatrix");
        if (!(kept instanceof Matrix4)) throw new Error("TRAA keeps its unshifted projection elsewhere now");
        const shaders = counting.uniforms.filter(({ name }) => ["floor", "walls", "late"].includes(name));
        return { built: shaders.length, steady: shaders.filter(({ values }) => values.includes(kept)).length };
      };
      return { ...counting, scene, camera, chain, steady };
    }

    it("is measured from the unshifted view by the shaders compiled ahead, and by one a frame builds", async () => {
      const { renderer, scene, camera, chain, steady } = await planner();
      expect(chain.temporal === null ? null : Reflect.get(chain.temporal, "_originalProjectionMatrix"),
        "the view itself, before TRAA has drawn a frame").toEqual(camera.projectionMatrix);
      await compileScenePass(renderer, chain, scene, camera, new AbortController().signal);
      expect(steady()).toEqual({ built: 2, steady: 2 });
      // A piece put down later, of a kind the room has none of, has its shader built within a frame.
      const late = new Mesh(new BoxGeometry(), new MeshStandardNodeMaterial({ side: DoubleSide }));
      late.name = "late";
      scene.add(late);
      chain.pipeline.render();
      expect(steady()).toEqual({ built: 3, steady: 3 });
      chain.dispose();
    });

    it("is measured so by a compile that runs while one given up at its limit still finishes", async () => {
      const { renderer, scene, camera, chain, steady } = await planner();
      const limit = new AbortController();
      const givenUp = compileScenePass(renderer, chain, scene, camera, limit.signal);
      limit.abort();
      // The view asks again meanwhile, with 24 new pieces, each with a shader of its own. A slow machine starts one a
      // frame, so the first compile finishes among them.
      for (let i = 0; i < 24; i += 1) {
        const material = new MeshStandardNodeMaterial();
        material.colorNode = color(i / 24, 0, 0);
        const late = new Mesh(new BoxGeometry(), material);
        late.name = "late";
        scene.add(late);
      }
      let clock = 0;
      vi.spyOn(performance, "now").mockImplementation(() => (clock += 10));
      try {
        await Promise.all([givenUp, compileScenePass(renderer, chain, scene, camera, new AbortController().signal)]);
      } finally {
        vi.restoreAllMocks();
      }
      const { built, steady: right } = steady();
      expect(built).toBeGreaterThanOrEqual(26);
      expect(right, "shaders that take the camera's shift for motion are left").toBe(built);
      chain.dispose();
    });
  });

  it("leaves a render of its own, as the reflection capture is, compiled at the outermost depth", async () => {
    const { renderer, built } = await countingRenderer();
    const { scene, camera } = room();
    const target = new RenderTarget(16, 16, { type: HalfFloatType });

    await compileWithin(renderer, target, null, null, () => compileEach(renderer, scene, camera, scene));
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    expect(built, "each once, by the compile").toEqual(["floor", "walls"]);
  });

  it("asks for the pass's depth only where three names none itself", async () => {
    const asked: unknown[] = [];
    const contexts = { get: (...args: unknown[]) => { asked.push(args[2]); } };
    const renderer = {
      _renderContexts: contexts,
      compileAsync: () => { contexts.get("target", null); contexts.get("target", null, -1); return Promise.resolve(); },
    };
    const { scene, camera } = room();
    await compileEach(renderer, new Mesh(), camera, scene, null, null, Number.POSITIVE_INFINITY, 2);
    expect(asked).toEqual([2, -1]);
  });

  it("gives the renderer's contexts back: a pass compiled for its depth does not move the renders after it", async () => {
    const { renderer, built } = await countingRenderer();
    const { scene, camera } = room();
    const target = new RenderTarget(16, 16, { type: HalfFloatType });

    await compileWithin(renderer, target, null, null,
      () => compileEach(renderer, scene, camera, scene, null, null, Number.POSITIVE_INFINITY, 1));
    built.length = 0;
    await compileWithin(renderer, target, null, null, () => compileEach(renderer, scene, camera, scene));
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    expect(built, "the outermost render's own shaders, once").toEqual(["floor", "walls"]);
  });
});
