import type { WebGPURenderer } from "three/webgpu";
import { Color, NeutralToneMapping, type Camera, type Object3D, type Scene } from "three";
import type { RootState } from "@react-three/fiber";
import { waitForNativeGpuWork } from "./native-gpu-completion.js";
import { getGpuRenderer, type GpuRendererContext } from "./device-tier.js";
import { withMainDraw } from "./scene-grade.js";

const sceneRenderers = new WeakMap<Scene, WebGPURenderer>();

interface NativeRenderScope {
  readonly scene: Object3D;
  readonly camera: Camera;
  readonly canvas: boolean;
  readonly completions: { start: () => void; fail: (reason: unknown) => void }[];
  /** 0 for a render called at the top level; one more for each render it is nested in. */
  readonly depth: number;
}
const renderScopes = new WeakMap<object, NativeRenderScope>();

/**
 * Per renderer, the draws made by completed nested renders, by their depth
 * (index 1: nested once). Monotonic: a window reads the rise one level below
 * its own (nativeDrawMark, nativeOwnDrawsSince).
 */
const nestedDraws = new WeakMap<object, number[]>();

/** A renderer's draw count (three's info.render.drawCalls), or null for a stand-in that keeps none. */
function drawCallsOf(renderer: object): number | null {
  const info: unknown = Reflect.get(renderer, "info");
  if (typeof info !== "object" || info === null) return null;
  const render: unknown = Reflect.get(info, "render");
  if (typeof render !== "object" || render === null) return null;
  const drawCalls: unknown = Reflect.get(render, "drawCalls");
  return typeof drawCalls === "number" ? drawCalls : null;
}

function completedNestedDraws(renderer: object, depth: number): number {
  return nestedDraws.get(renderer)?.[depth] ?? 0;
}

function noteNestedDraws(renderer: object, depth: number, before: number): void {
  const after = drawCallsOf(renderer);
  if (after === null) return;
  let byDepth = nestedDraws.get(renderer);
  if (byDepth === undefined) {
    byDepth = [];
    nestedDraws.set(renderer, byDepth);
  }
  while (byDepth.length <= depth) byDepth.push(0);
  byDepth[depth] = (byDepth[depth] ?? 0) + (after - before);
}

/** Hears a canvas pass end, inside its render: its scene, and its camera as three drew with it. */
export type NativeCanvasPassListener = (renderer: object, scene: Object3D, camera: Camera) => void;
const canvasPassListeners = new Set<NativeCanvasPassListener>();

/**
 * Hears each canvas pass (a render to the canvas, or a composed frame's scene
 * pass) as it ends, while its scope is still open: the main-view bracket
 * (main-draw-clock.ts) tells its own pass from this. A listener must not throw.
 */
export function onNativeCanvasPass(listener: NativeCanvasPassListener): () => void {
  canvasPassListeners.add(listener);
  return () => { canvasPassListeners.delete(listener); };
}

interface ComposedView {
  readonly scene: Object3D;
  readonly camera: Camera;
  /** The frame leaves through Khronos PBR Neutral (drawsThroughNeutral), read before its composer runs. */
  readonly neutral: boolean;
}
const composedViews = new WeakMap<object, ComposedView>();

/**
 * Whether what the renderer draws leaves through Khronos PBR Neutral. The
 * hall's photographs add what that curve's toe will take (lib/film-toe.ts), so
 * under any other curve, or none, they must add nothing.
 */
function drawsThroughNeutral(renderer: object): boolean {
  return Reflect.get(renderer, "toneMapping") === NeutralToneMapping;
}

/**
 * Runs a registered composer's main frame (its scene pass, its post passes and
 * the pass to the canvas) as the main view of `scene` seen by `camera`. The
 * composer draws the canvas with a quad, so the scene is drawn only nested,
 * into the scene pass; that nested draw of this scene and camera is the
 * frame's main draw (isNativeCanvasRender). Without this a capture drawn
 * under the planner's post-processing never counted as drawn.
 */
export function withNativeComposedFrame(renderer: object, scene: Object3D, camera: Camera, compose: () => void): void {
  const previous = composedViews.get(renderer);
  // The curve is read now: three's pipeline takes the renderer's own off while
  // its passes draw and applies it itself in its last one (RenderPipeline.render).
  composedViews.set(renderer, { scene, camera, neutral: drawsThroughNeutral(renderer) });
  try {
    compose();
  } finally {
    if (previous === undefined) composedViews.delete(renderer);
    else composedViews.set(renderer, previous);
  }
}

/** A renderer's exposure, or 1 for a stand-in that has none. */
function exposureOf(renderer: object): number {
  const exposure: unknown = Reflect.get(renderer, "toneMappingExposure");
  return typeof exposure === "number" ? exposure : 1;
}

/** Record the caller's target before Three selects its internal output target.
 * Nested renders restore their parent's scope; compilation has no render scope.
 * Inside a composed frame (withNativeComposedFrame) the nested draw of its own
 * scene and camera is the main draw. A material may ask whether the draw it
 * is in is that main draw, and with what exposure (scene-grade.ts
 * sceneOutput): every draw declares it here. For that material the main draw
 * counts only where Khronos PBR Neutral follows it: the renderer's own curve
 * for a plain draw, the composed frame's for its scene pass. */
export function withNativeRenderScope(
  renderer: Pick<WebGPURenderer, "getRenderTarget">,
  scene: Object3D,
  camera: Camera,
  draw: () => void,
): void {
  const previous = renderScopes.get(renderer);
  const composed = composedViews.get(renderer);
  const canvas = previous === undefined
    ? renderer.getRenderTarget() === null
    : composed !== undefined && composed.scene === scene && composed.camera === camera;
  const neutral = previous === undefined ? drawsThroughNeutral(renderer) : composed?.neutral === true;
  const depth = previous === undefined ? 0 : previous.depth + 1;
  // A nested render's draws are counted for the window it runs in (nativeOwnDrawsSince).
  const drawsBefore = depth > 0 ? drawCallsOf(renderer) : null;
  const scope: NativeRenderScope = { scene, camera, canvas, completions: [], depth };
  renderScopes.set(renderer, scope);
  try {
    withMainDraw(canvas && neutral, exposureOf(renderer), draw);
    if (canvas) for (const listener of canvasPassListeners) listener(renderer, scene, camera);
  } catch (reason: unknown) {
    for (const completion of scope.completions) completion.fail(reason);
    throw reason;
  } finally {
    if (drawsBefore !== null) noteNestedDraws(renderer, depth, drawsBefore);
    if (previous === undefined) renderScopes.delete(renderer);
    else renderScopes.set(renderer, previous);
  }
  // WebGPU submits its command buffer at the end of render, after object callbacks.
  // Internal/nested renders cannot acknowledge the enclosing main frame early.
  for (const completion of scope.completions) completion.start();
}

/** Register only during a matching main draw; wait starts after the whole draw succeeds. */
export function afterNativeCanvasGpuWork(
  renderer: WebGPURenderer,
  scene: Object3D,
  camera: Camera,
  signal: AbortSignal,
  complete: () => void,
  failed: (reason: unknown) => void,
): boolean {
  const scope = renderScopes.get(renderer);
  if (scope?.canvas !== true || scope.scene !== scene || scope.camera !== camera || signal.aborted) return false;
  const dispatch = (callback: () => void): void => {
    try { callback(); } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : String(reason);
      // Async readiness failures use the same recoverable renderer boundary as
      // synchronous drawing. Never leave callback exceptions as rejected promises.
      try { renderer.onError(`Native GPU readiness callback failed: ${message}`); }
      catch (reportingError: unknown) { globalThis.reportError(reportingError); }
    }
  };
  scope.completions.push({
    start: () => { void waitForNativeGpuWork(renderer, signal).then(() => { dispatch(complete); }, (reason: unknown) => { dispatch(() => { failed(reason); }); }); },
    fail: (reason: unknown) => { dispatch(() => { failed(reason); }); },
  });
  return true;
}

/** True only inside an explicit main-canvas render of this scene and camera. */
export function isNativeCanvasRender(renderer: object, scene: Object3D, camera: Camera): boolean {
  const scope = renderScopes.get(renderer);
  return scope?.canvas === true && scope.scene === scene && scope.camera === camera;
}

/** Where an object's window opened: the draw count, the nested renders' draws one level down, and its render level. */
export interface NativeDrawMark { calls: number; nested: number; depth: number }

/** What an object drew in its window: the draw count's rise, the share of renders nested in it, and the rest, its own. */
export interface NativeOwnDraws { raw: number; nested: number; own: number }

/**
 * A mark taken in an object's onBeforeRender, in the render it is drawn in.
 * Written into `into` (a probe keeps its own, so nothing is allocated per
 * frame). Null outside a render, or for a stand-in that keeps no draw count.
 */
export function nativeDrawMark(
  renderer: object,
  into: NativeDrawMark = { calls: 0, nested: 0, depth: 0 },
): NativeDrawMark | null {
  const scope = renderScopes.get(renderer);
  const calls = scope === undefined ? null : drawCallsOf(renderer);
  if (scope === undefined || calls === null) return null;
  into.calls = calls;
  into.nested = completedNestedDraws(renderer, scope.depth + 1);
  into.depth = scope.depth;
  return into;
}

/**
 * The draws an object made since its mark, as three calls its onAfterRender,
 * written into `into`. Null outside the mark's render level. Any render that
 * starts inside the window ends inside it (it is synchronous), one level
 * down, and its count includes its own nested renders: so the rise one level
 * down is exactly the nested share.
 */
export function nativeOwnDrawsSince(
  renderer: object,
  mark: Readonly<NativeDrawMark>,
  into: NativeOwnDraws = { raw: 0, nested: 0, own: 0 },
): NativeOwnDraws | null {
  const scope = renderScopes.get(renderer);
  const calls = scope === undefined || scope.depth !== mark.depth ? null : drawCallsOf(renderer);
  if (calls === null) return null;
  into.raw = calls - mark.calls;
  into.nested = completedNestedDraws(renderer, mark.depth + 1) - mark.nested;
  // Own draws = the window's rise minus the renders nested in it (R171 (1)). In three 0.186.0 (the pinned,
  // patched copy: check again on any upgrade), src/renderers/common/Renderer.js renderObject calls
  // onBeforeRender (3721) and onAfterRender (3817) round _renderObjectDirect, whose full refresh of a lit
  // object calls this._nodes.updateBefore (3875; 3884 for a shared refresh; build/three.webgpu.js 65537,
  // 65546) BEFORE its isReady check and draw (3895, 3897). The first lit object of a frame reaches
  // ShadowNode.updateBefore, whose updateShadow re-enters renderer.render(scene, shadow.camera)
  // (src/nodes/lighting/ShadowNode.js:654; build 47382) and draws every caster, this object included, inside
  // this window, even when its own pipeline is not ready. info.render.drawCalls is reset once per animation
  // frame by three's own loop (src/renderers/common/Animation.js:81; build 30256), never inside a render, so
  // both reads here are of one count.
  into.own = into.raw - into.nested;
  return into;
}

/** Export captures share the live device so native splat sort/SH buffers stay valid. */
export function registerNativeSceneRenderer(scene: Scene, renderer: WebGPURenderer): () => void {
  sceneRenderers.set(scene, renderer);
  return () => {
    if (sceneRenderers.get(scene) === renderer) sceneRenderers.delete(scene);
  };
}

export function nativeRendererForScene(scene: Scene): WebGPURenderer | null {
  return sceneRenderers.get(scene) ?? null;
}

/**
 * What R3F and NativeCanvas give a renderer before any scene effect layers its
 * own values on top. A replacement renderer starts from these; the effects
 * keyed on the renderer (tone mapping, exposure, clipping, resolution) then set
 * theirs again, and remember the right value to restore.
 */
export interface NativeRendererSettings {
  readonly toneMapping: WebGPURenderer["toneMapping"];
  readonly toneMappingExposure: number;
  readonly outputColorSpace: WebGPURenderer["outputColorSpace"];
  readonly sortObjects: boolean;
  readonly autoClear: boolean;
  readonly autoClearColor: boolean;
  readonly autoClearDepth: boolean;
  readonly autoClearStencil: boolean;
  readonly shadowMap: Readonly<Pick<WebGPURenderer["shadowMap"], "enabled" | "transmitted" | "type">>;
  readonly clearColor: Color;
  readonly clearAlpha: number;
  readonly infoAutoReset: boolean;
}

type SettingsRenderer = Pick<WebGPURenderer,
  "toneMapping" | "toneMappingExposure" | "outputColorSpace" | "sortObjects" | "autoClear" | "autoClearColor"
  | "autoClearDepth" | "autoClearStencil" | "shadowMap" | "info" | "getClearColor" | "getClearAlpha" | "setClearColor">;

export function readNativeRendererSettings(renderer: SettingsRenderer): NativeRendererSettings {
  return {
    toneMapping: renderer.toneMapping,
    toneMappingExposure: renderer.toneMappingExposure,
    outputColorSpace: renderer.outputColorSpace,
    sortObjects: renderer.sortObjects,
    autoClear: renderer.autoClear,
    autoClearColor: renderer.autoClearColor,
    autoClearDepth: renderer.autoClearDepth,
    autoClearStencil: renderer.autoClearStencil,
    shadowMap: { enabled: renderer.shadowMap.enabled, transmitted: renderer.shadowMap.transmitted, type: renderer.shadowMap.type },
    clearColor: renderer.getClearColor(new Color()),
    clearAlpha: renderer.getClearAlpha(),
    infoAutoReset: renderer.info.autoReset,
  };
}

export function applyNativeRendererSettings(renderer: SettingsRenderer, settings: NativeRendererSettings): void {
  renderer.toneMapping = settings.toneMapping;
  renderer.toneMappingExposure = settings.toneMappingExposure;
  renderer.outputColorSpace = settings.outputColorSpace;
  renderer.sortObjects = settings.sortObjects;
  renderer.autoClear = settings.autoClear;
  renderer.autoClearColor = settings.autoClearColor;
  renderer.autoClearDepth = settings.autoClearDepth;
  renderer.autoClearStencil = settings.autoClearStencil;
  Object.assign(renderer.shadowMap, settings.shadowMap);
  renderer.setClearColor(settings.clearColor, settings.clearAlpha);
  renderer.info.autoReset = settings.infoAutoReset;
}

/**
 * R3F's store, as NativeCanvas uses it. R3F 8 annotates `gl` as WebGLRenderer,
 * but its runtime holds whatever renderer the Canvas factory returned (see
 * NativeCanvas's createRenderer), and consumers read it back through
 * `getNativeRenderer`. The setter's argument is R3F's own, widened by exactly
 * the native renderer; a RootState is one of these stores without assertion.
 */
interface NativeRendererStore {
  set(partial: Parameters<RootState["set"]>[0] | { readonly gl: WebGPURenderer }): void;
}

/**
 * Hand R3F's store a replacement renderer, so every `useThree((s) => s.gl)`
 * consumer re-runs its renderer-keyed effects against it.
 */
export function replaceStoreRenderer(store: NativeRendererStore, renderer: WebGPURenderer): void {
  store.set({ gl: renderer });
}

function isEventListener(value: unknown): value is EventListener {
  return typeof value === "function";
}

export function isNativeWebGLBackend(backend: object): boolean {
  return "isWebGLBackend" in backend && backend.isWebGLBackend === true;
}

/**
 * Let go of a WebGL backend whose canvas a replacement renderer will draw on.
 * r186's WebGLBackend.dispose() calls WEBGL_lose_context.loseContext(), which
 * would take the context away from that replacement; this only removes the
 * backend's own loss listener so the canvas no longer holds it. Its GPU objects
 * belonged to the context that was lost.
 */
interface CanvasBackendOwner { readonly backend: object; readonly domElement: EventTarget }

export function detachNativeWebGLBackend(renderer: CanvasBackendOwner): void {
  const backend: object = renderer.backend;
  if (!("_onContextLost" in backend) || !isEventListener(backend._onContextLost)) return;
  renderer.domElement.removeEventListener("webglcontextlost", backend._onContextLost);
}

/** r186 WebGLExtensions caches each lookup in `extensions[name]`, a cached null included. */
function webglExtensionCache(backend: object): object | null {
  if (!("extensions" in backend) || typeof backend.extensions !== "object" || backend.extensions === null) return null;
  const helper = backend.extensions;
  return "extensions" in helper && typeof helper.extensions === "object" && helper.extensions !== null ? helper.extensions : null;
}

/**
 * Release a WebGL renderer whose context is lost and whose canvas a
 * replacement will draw on once the browser hands the context back.
 *
 * r186's full dispose() makes the renderer forget every object it uploaded,
 * so the dispose listeners it left on the scene's geometries and textures
 * never reach GL again (after a restore they would delete objects from the
 * lost context, and Chrome reports each as INVALID_OPERATION). While the
 * context is lost every GL call it makes is a silent no-op, so this must run
 * then. Its WebGLBackend.dispose() ends with WEBGL_lose_context.loseContext(),
 * which would take the context from the replacement; a cached null lookup
 * skips it. Where that cache is not the shape it knows, it only lets go of the
 * canvas (detachNativeWebGLBackend) and never disposes.
 */
export async function releaseLostWebGLRenderer(
  renderer: CanvasBackendOwner & { dispose(): Promise<void> | void },
): Promise<void> {
  const cache = webglExtensionCache(renderer.backend);
  if (cache === null) {
    detachNativeWebGLBackend(renderer);
    return;
  }
  Reflect.set(cache, "WEBGL_lose_context", null);
  await renderer.dispose();
}

export function isNativeRenderer(renderer: object): renderer is WebGPURenderer {
  return "isWebGPURenderer" in renderer && renderer.isWebGPURenderer === true;
}

export function getNativeRenderer(renderer: object): WebGPURenderer | null {
  return isNativeRenderer(renderer) ? renderer : null;
}

function isGpuRendererContext(value: unknown): value is GpuRendererContext {
  return typeof value === "object" && value !== null
    && "getExtension" in value && typeof value.getExtension === "function"
    && "getParameter" in value && typeof value.getParameter === "function";
}

/**
 * The GPU's renderer string, read from the native WebGL2 backend's own context
 * (no probe context is created). Null on the WebGPU backend, or where the
 * browser withholds it.
 */
export function nativeRendererGpuString(renderer: { readonly backend: object }): string | null {
  const backend: object = renderer.backend;
  if (!("isWebGLBackend" in backend) || backend.isWebGLBackend !== true || !("gl" in backend)) return null;
  return isGpuRendererContext(backend.gl) ? getGpuRenderer(backend.gl) : null;
}

/** What a view is drawn with, as its own renderer holds it. */
export interface NativeDrawingBackend {
  readonly backend: "webgpu" | "webgl2";
  /**
   * The GPU as the backend's own device names it (WebGPU: its adapter's
   * vendor, architecture and description) or its context does (WebGL2: the
   * renderer string); null where the browser withholds it.
   */
  readonly gpu: string | null;
}

function ownText(holder: object, key: string): string {
  const value: unknown = Reflect.get(holder, key);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * The backend a renderer draws with, read from the renderer itself: evidence
 * of what drew a frame, which a second `navigator.gpu.requestAdapter()` is
 * not (that says only that WebGPU could be had). Null for anything but the
 * native renderer, and until its backend can draw: unless told to use WebGL2,
 * r186 starts a renderer on a WebGPU backend and swaps in the WebGL2 one while
 * it initialises where no device can be had, so a WebGPU backend counts only
 * once it holds its device.
 */
export function nativeDrawingBackend(renderer: object | null): NativeDrawingBackend | null {
  if (renderer === null || !isNativeRenderer(renderer)) return null;
  const backend: object = renderer.backend;
  if (isNativeWebGLBackend(backend)) return { backend: "webgl2", gpu: nativeRendererGpuString(renderer) };
  if (!("isWebGPUBackend" in backend) || backend.isWebGPUBackend !== true) return null;
  if (!("device" in backend) || typeof backend.device !== "object" || backend.device === null) return null;
  const device: object = backend.device;
  if (!("adapterInfo" in device) || typeof device.adapterInfo !== "object" || device.adapterInfo === null) return { backend: "webgpu", gpu: null };
  const info: object = device.adapterInfo;
  const gpu = [ownText(info, "vendor"), ownText(info, "architecture"), ownText(info, "description")].filter((part) => part.length > 0).join(" ");
  return { backend: "webgpu", gpu: gpu.length > 0 ? gpu : null };
}

/** Actual negotiated WebGPU limit; null means the native WebGL2 backend. */
export function nativeRendererStorageLimit(renderer: WebGPURenderer): number | null {
  const backend = renderer.backend;
  if (!("device" in backend) || typeof backend.device !== "object" || backend.device === null) return null;
  const device = backend.device;
  if (!("limits" in device) || typeof device.limits !== "object" || device.limits === null) return null;
  const limits = device.limits;
  if (!("maxStorageBufferBindingSize" in limits) || typeof limits.maxStorageBufferBindingSize !== "number") return null;
  return limits.maxStorageBufferBindingSize;
}
