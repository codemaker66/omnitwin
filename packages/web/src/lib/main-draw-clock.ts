import type { Camera, Object3D } from "three";
import { isNativeCanvasRender, onNativeCanvasPass } from "./native-renderer.js";
import { reportAsync } from "./report-async.js";

// ---------------------------------------------------------------------------
// The main view's draws, as they happen
//
// NativeCanvas paces its automatic main-view draws by the GPU's progress
// (native-frame-pacer.ts): a frame update whose GPU work would queue behind
// unfinished frames updates the scene but draws nothing, and the draw follows
// once the GPU catches up. The frames a viewer sees are the draws, not the
// updates, so the frame-rate governor listens for them here.
//
// The draw itself runs inside renderMainView (R162, R163). While it is open, a
// piece's render callbacks can ask whether they are in the main view's own
// pass (isMainViewPass: the plain draw, or a composed frame's scene pass;
// never a shadow map, a capture or another view), and the view's listeners
// hear it open, its own pass end inside the render (the camera as three drew
// with it), and it close at the moment its render returned. Every listener
// here is shielded: a throw inside the paced draw would stop the 3D view.
// ---------------------------------------------------------------------------

/** Called with the time (performance.now(), ms) a main-view draw began. */
export type MainDrawListener = (startedAtMs: number) => void;

const listeners = new Set<MainDrawListener>();

/** Listens for successful main-view draws; returns the unsubscribe. */
export function onMainDraw(listener: MainDrawListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Called by NativeCanvas after each successful automatic main-view draw. */
export function noteMainDraw(startedAtMs: number): void {
  for (const listener of listeners) {
    try { listener(startedAtMs); } catch (error: unknown) { reportAsync(error); }
  }
}

/** Hears each main view open, its own pass end, and the view close. */
export interface MainViewListener {
  /** The view opened: its render is about to start. */
  readonly opened: () => void;
  /** Its own pass of its scene and camera ended, inside the render: objects and camera as three drew them. */
  readonly passed?: (scene: Object3D, camera: Camera) => void;
  /** It closed: `endedAtMs` is performance.now() the moment its render returned, or null if it did not draw. */
  readonly closed: (endedAtMs: number | null) => void;
}

const viewListeners = new Set<MainViewListener>();

/** The open view, if any: NativeCanvas's automatic main-view draw. */
let open = false;
let viewRenderer: object | null = null;
let viewScene: Object3D | null = null;
let viewCamera: Camera | null = null;

export function onMainView(listener: MainViewListener): () => void {
  viewListeners.add(listener);
  return () => { viewListeners.delete(listener); };
}

onNativeCanvasPass((renderer, scene, camera) => {
  if (!open || renderer !== viewRenderer || scene !== viewScene || camera !== viewCamera) return;
  for (const listener of viewListeners) {
    try { listener.passed?.(scene, camera); } catch (error: unknown) { reportAsync(error); }
  }
});

/**
 * NativeCanvas's automatic main-view draw of `scene` seen by `camera`. `draw` renders and says whether it drew;
 * the end is taken the moment it returns. Returns that end (performance.now(), ms), or null when it did not
 * draw. A view drawn while one is open is part of it and opens nothing of its own.
 */
export function renderMainView(renderer: object, scene: Object3D, camera: Camera, draw: () => boolean): number | null {
  if (open) return draw() ? performance.now() : null;
  open = true;
  viewRenderer = renderer;
  viewScene = scene;
  viewCamera = camera;
  for (const listener of viewListeners) {
    try { listener.opened(); } catch (error: unknown) { reportAsync(error); }
  }
  let endedAt: number | null = null;
  try {
    const drawn = draw();
    const now = performance.now();
    if (drawn) endedAt = now;
  } finally {
    open = false;
    viewRenderer = null;
    viewScene = null;
    viewCamera = null;
    for (const listener of viewListeners) {
      try { listener.closed(endedAt); } catch (error: unknown) { reportAsync(error); }
    }
  }
  return endedAt;
}

/**
 * True only inside the open main view's own pass: its plain draw, or its composed frame's scene pass
 * (native-renderer.ts isNativeCanvasRender), of its own renderer, scene and camera.
 */
export function isMainViewPass(renderer: object, scene: Object3D, camera: Camera): boolean {
  return open && renderer === viewRenderer && scene === viewScene && camera === viewCamera
    && isNativeCanvasRender(renderer, scene, camera);
}
