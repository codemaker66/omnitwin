import {
  Frustum, Matrix4, MeshBasicMaterial, OrthographicCamera, RenderTarget, Scene,
  type Camera, type Material, type Object3D,
} from "three";
import { __sightEveryWatchedPieceForTests } from "../../lib/furniture-sight.js";
import { renderMainView } from "../../lib/main-draw-clock.js";
import { withNativeComposedFrame, withNativeRenderScope } from "../../lib/native-renderer.js";

// ---------------------------------------------------------------------------
// A stand-in for the planner's renderer in a stub R3F root (stub-r3f-root.tsx)
//
// R3F's frame calls render(scene, camera) once; this draws it as NativeCanvas
// draws its automatic main view, through the PRODUCTION seams: renderMainView
// around the render (lib/main-draw-clock.ts) and withNativeRenderScope around
// every render, nested ones included (lib/native-renderer.ts), as NativeCanvas's
// render wrapper does. Each render projects the scene as three 0.186's
// Renderer._projectObject does (an invisible object hides its subtree; the
// object's own layers against the camera's; the frustum against the world
// bounding sphere unless frustumCulled is false; the material's visibility),
// then replays three's order for each render item (Renderer.js):
//   onBeforeRender (3721), the node updateBefore that may render nested passes
//   (3875; `during`), the pipeline readiness check (3895; `ready`), the draw
//   that counts drawCalls (3897; Info.js:158; none for a count of 0), and
//   onAfterRender (3817), which runs whether or not it drew.
// drawCalls is reset at each frame's main draw, as three's own loop resets it
// once per animation frame (Animation.js:81).
// ---------------------------------------------------------------------------

/** What the next frames' main draws do. Tests change it between frames. */
export interface FakeDrawScript {
  /** The pacer draws nothing this frame (native-frame-pacer.ts): no view, no draw. */
  readonly skip?: boolean;
  /** Whether a render item's pipeline is ready in the main view's pass; default true. */
  readonly ready?: (object: Object3D) => boolean;
  /** Between a main-pass item's onBeforeRender and its draw (updateBefore): nested renders. */
  readonly during?: (object: Object3D, fake: FakeMainRenderer) => void;
  /** Before a main-pass item's onBeforeRender; what it returns runs after its onAfterRender (e.g. a lowered count). */
  readonly around?: (object: Object3D) => (() => void) | undefined;
  /** The main render's own length: the page clock moves this much inside it, timers do not (a blocked thread). */
  readonly takesMs?: number;
  /** Draw the frame as the planner's pipeline does: a quad to the canvas, the scene in a nested pass. */
  readonly composed?: boolean;
  /** A device that draws each watched piece the frame it is watched (furniture-sight's test seam): for tests with no furniture. */
  readonly everyWatchedPiece?: boolean;
}

export interface FakeMainRendererOptions {
  /** Moves the test's page clock (performance.now) by `ms`, for `takesMs`. */
  readonly elapse?: (ms: number) => void;
}

function isRenderItem(object: Object3D): boolean {
  const flags = object as Object3D & { readonly isMesh?: boolean; readonly isLine?: boolean; readonly isPoints?: boolean };
  return flags.isMesh === true || flags.isLine === true || flags.isPoints === true;
}

function materialOf(object: Object3D): Material | null {
  const material: unknown = Reflect.get(object, "material");
  if (Array.isArray(material)) {
    // An array material draws per geometry group; any visible one draws.
    const entries: readonly unknown[] = material;
    for (const entry of entries) if (isMaterial(entry) && entry.visible) return entry;
    return null;
  }
  return isMaterial(material) ? material : null;
}

function isMaterial(value: unknown): value is Material {
  return typeof value === "object" && value !== null && Reflect.get(value, "isMaterial") === true;
}

/** Instances a render item draws: an InstancedMesh's count, otherwise one. */
function drawCount(object: Object3D): number {
  const count: unknown = Reflect.get(object, "count");
  return Reflect.get(object, "isInstancedMesh") === true && typeof count === "number" ? count : 1;
}

export class FakeMainRenderer {
  readonly domElement: HTMLCanvasElement;
  readonly info = { render: { drawCalls: 0 }, autoReset: true };
  readonly shadowMap = { enabled: true, type: 0, needsUpdate: false };
  readonly xr = { enabled: false, addEventListener: () => undefined, removeEventListener: () => undefined, setAnimationLoop: () => undefined };
  script: FakeDrawScript = {};
  /** Main views opened: frames that were not skipped. */
  views = 0;
  /** Render items the latest main view's own pass attempted (their onBeforeRender ran), in order. */
  readonly attempted: Object3D[] = [];
  /** Render items the latest main view's own pass drew. */
  readonly drew: Object3D[] = [];
  private target: RenderTarget | null = null;
  /** Disposed with its root (stub-r3f-root.tsx): R3F draws an unmounted root for 500 ms more. */
  private disposed = false;
  private readonly elapse: (ms: number) => void;
  private readonly quad = new Scene();
  private readonly quadCamera = new OrthographicCamera();
  private readonly shadowMaterial = new MeshBasicMaterial();

  constructor(canvas: HTMLCanvasElement, options: FakeMainRendererOptions = {}) {
    this.domElement = canvas;
    this.elapse = options.elapse ?? (() => undefined);
  }

  getRenderTarget(): RenderTarget | null { return this.target; }
  setRenderTarget(target: RenderTarget | null): void { this.target = target; }
  setSize(): void { /* no canvas to size */ }
  setPixelRatio(): void { /* no canvas to size */ }
  getPixelRatio(): number { return 1; }
  dispose(): void {
    this.disposed = true;
    this.shadowMaterial.dispose();
  }

  /** R3F's main draw: the planner's automatic main view, as NativeCanvas paces and brackets it. */
  render(scene: Scene, camera: Camera): void {
    if (this.disposed) return;
    this.info.render.drawCalls = 0;
    this.attempted.length = 0;
    this.drew.length = 0;
    const script = this.script;
    if (script.skip === true) return;
    this.views += 1;
    const endedAt = renderMainView(this, scene, camera, () => {
      if (script.composed === true) {
        withNativeComposedFrame(this, scene, camera, () => {
          withNativeRenderScope(this, this.quad, this.quadCamera, () => {
            // The pipeline's scene pass (PassNode): a render of its own, into its own target, nested in the quad's.
            this.into(new RenderTarget(1, 1), () => {
              withNativeRenderScope(this, scene, camera, () => { this.draw(scene, camera, "main"); });
            });
            this.info.render.drawCalls += 1;
          });
        });
      } else {
        withNativeRenderScope(this, scene, camera, () => { this.draw(scene, camera, "main"); });
      }
      this.elapse(script.takesMs ?? 0);
      return true;
    });
    if (endedAt !== null && script.everyWatchedPiece === true) __sightEveryWatchedPieceForTests(endedAt);
  }

  /**
   * A render into a target of its own, as a shadow map (ShadowNode.js:654, `casters`: the shadow
   * render-object function draws casters only, with the scene's override material set), a
   * reflection or a capture. Nested when called inside a render (from `during`), top level otherwise.
   */
  renderNested(scene: Scene, camera: Camera, options: { readonly casters?: boolean } = {}): void {
    const casters = options.casters === true;
    const override = scene.overrideMaterial;
    if (casters) scene.overrideMaterial = this.shadowMaterial;
    try {
      this.into(new RenderTarget(1, 1), () => {
        withNativeRenderScope(this, scene, camera, () => { this.draw(scene, camera, casters ? "casters" : "nested"); });
      });
    } finally {
      scene.overrideMaterial = override;
    }
  }

  private into(target: RenderTarget, draw: () => void): void {
    const previous = this.target;
    this.target = target;
    try { draw(); } finally { this.target = previous; target.dispose(); }
  }

  private draw(scene: Scene, camera: Camera, kind: "main" | "nested" | "casters"): void {
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    if (camera.parent === null && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth,
    );
    const items: Object3D[] = [];
    this.project(scene, camera, frustum, items, kind === "casters");
    for (const object of items) this.renderObject(object, scene, camera, kind);
  }

  private project(object: Object3D, camera: Camera, frustum: Frustum, items: Object3D[], casters: boolean): void {
    if (!object.visible) return;
    if (object.layers.test(camera.layers) && isRenderItem(object)) {
      const material = materialOf(object);
      if ((!object.frustumCulled || frustum.intersectsObject(object)) && material !== null && material.visible
        && (!casters || object.castShadow)) {
        items.push(object);
      }
    }
    for (const child of object.children) this.project(child, camera, frustum, items, casters);
  }

  private renderObject(object: Object3D, scene: Scene, camera: Camera, kind: "main" | "nested" | "casters"): void {
    const main = kind === "main";
    const script = this.script;
    const undo = main ? script.around?.(object) : undefined;
    const geometry: unknown = Reflect.get(object, "geometry");
    const material = materialOf(object);
    // three hands the callbacks the renderer itself; a stand-in is not a WebGLRenderer by type.
    const before: unknown = Reflect.get(object, "onBeforeRender");
    if (typeof before === "function") Reflect.apply(before, object, [this, scene, camera, geometry, material, null]);
    if (main) {
      this.attempted.push(object);
      script.during?.(object, this);
    }
    const ready = !main || (script.ready?.(object) ?? true);
    if (ready && drawCount(object) > 0) {
      this.info.render.drawCalls += 1;
      if (main) this.drew.push(object);
    }
    const after: unknown = Reflect.get(object, "onAfterRender");
    if (typeof after === "function") Reflect.apply(after, object, [this, scene, camera, geometry, material, null]);
    undo?.();
  }
}
