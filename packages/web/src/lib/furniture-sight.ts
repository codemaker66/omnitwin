import { Frustum, Matrix4, Object3D, type Camera, type Scene } from "three";
import { isMainViewPass, onMainView } from "./main-draw-clock.js";
import { nativeDrawMark, nativeOwnDrawsSince, type NativeDrawMark, type NativeOwnDraws } from "./native-renderer.js";
import { reportAsync } from "./report-async.js";

// ---------------------------------------------------------------------------
// Which watched pieces the planner's main view accounted for (R162, R163, R171)
//
// A set-down's voice is heard with the frame that shows its piece (R163). The
// set-down driver watches a piece at its touchdown (at the ask, in place) and
// hears it here at the END of the first main-view render after the watch that
// ACCOUNTED for EVERY part of it, in that one render (R171 (2), (3)):
// - drawn: the part made draws of its own in the view's own pass, net of the
//   renders nested in its window (R171 (1), lib/native-renderer.ts), and for
//   a pooled instance its slot was inside the drawn count with a real pose;
// - culled: three's projection left it out as outside the view, judged as
//   three judges (the same camera and frustum, the world bounding sphere,
//   never with frustumCulled false: the editable pools are never culled);
// - hidden: the app's own state hid it (visible false on it or above it, a
//   layer the camera does not see, an invisible material, a reveal's
//   hidden-instance matrix).
// A pipeline that was not ready drew nothing and is never accounted, nor is a
// part whose draws cannot be proven. A piece is "drawn" only if every part
// drew; otherwise it is named by its first part that did not.
//
// The parts are reported by their sources: the editable pools
// (InstancedFurnitureLayer.tsx) and a piece drawn on its own
// (PlacedFurniture.tsx), which probe their meshes' render callbacks here. The
// main view is NativeCanvas's automatic draw (lib/main-draw-clock.ts). Kept to
// the main chunk: nothing here may import the set-down engine (R78).
// ---------------------------------------------------------------------------

export type SightAccount = "drawn" | "culled" | "hidden";

export interface FurnitureSight {
  readonly id: string;
  readonly accountedAs: SightAccount;
  /** Dev tap only: drawCalls risen in the parts' windows, the nested renders' share, and the parts' own draws. */
  readonly rawDraws: number;
  readonly nestedDraws: number;
  readonly ownDraws: number;
}

/** Heard at the END of the main-view render that accounted for every part of each listed piece. */
export type SightListener = (sights: readonly FurnitureSight[], drawnPerfMs: number) => void;

/** One part's draws in a main view's own pass, as its render callbacks counted them. */
export interface SightPartDraws {
  /** The pass these counts belong to (SightPass.pass); counts of another pass are stale. */
  readonly pass: number;
  /** three called its onBeforeRender in the pass: it was projected into the view, ready or not. */
  readonly attempted: boolean;
  readonly raw: number;
  readonly nested: number;
  readonly own: number;
}

/** A main view's own pass as it ends, inside its render: its scene, and its camera as three drew with it. */
export interface SightPass {
  readonly scene: Object3D;
  readonly camera: Camera;
  readonly pass: number;
}

/** How a source reports one part of a watched piece: its account (null: not accounted) and its draws. */
export type SightNote = (id: string, account: SightAccount | null, draws: SightPartDraws | null) => void;

/** What draws watched pieces in the main view: an editable pool, or one piece's own model. */
export interface SightSource {
  /** As each main view opens while pieces are watched: probe parts that arrived since (a model that resolved). */
  readonly prepare?: () => void;
  /** As the view's own pass ends: every part of each watched piece it holds, through `note`. */
  readonly account: (pass: SightPass, note: SightNote) => void;
}

/** A probe on one part's render callbacks; `release` gives the part its own callbacks back. */
export interface SightProbe {
  readonly part: SightPartDraws;
  readonly release: () => void;
}

/** Each watched piece, and the first main view that may account for it. */
const watchedFrom = new Map<string, number>();
const watched = new Set<string>();
const watchListeners = new Set<() => void>();
const listeners = new Set<SightListener>();
const sources = new Set<SightSource>();
/** The probes' whole cost while nothing is watched: this one boolean. */
let watching = false;
/** Main views opened so far. */
let views = 0;
/** The main views' own passes, numbered: a part's counts belong to one pass. */
let pass = 0;

interface Tally {
  parts: number;
  drawn: number;
  /** The first part's account that was not "drawn". */
  firstLeftOut: SightAccount | null;
  unaccounted: boolean;
  raw: number;
  nested: number;
  own: number;
}
const tallies = new Map<string, Tally>();
/** Pieces the open view accounted for, published when it closes with an end. */
const accounted = new Map<string, FurnitureSight>();

function watchesChanged(): void {
  watching = watched.size > 0;
  for (const listener of [...watchListeners]) {
    try { listener(); } catch (error: unknown) { reportAsync(error); }
  }
}

/** Watch a piece from the next main view on (idempotent). Published once, it is let go; it may be watched again. */
export function watchFurnitureSight(id: string): void {
  if (watched.has(id)) return;
  watched.add(id);
  watchedFrom.set(id, views + 1);
  watchesChanged();
}

export function unwatchFurnitureSight(id: string): void {
  if (!watched.delete(id)) return;
  watchedFrom.delete(id);
  watchesChanged();
}

/** Whether any piece is watched: the probes' idle check. */
export function furnitureSightWatching(): boolean {
  return watching;
}

/** The watched pieces, in the order they were watched: for the sources. */
export function watchedFurnitureIds(): ReadonlySet<string> {
  return watched;
}

/** Hears each watch and unwatch: a piece drawn on its own carries its probes only while watched. */
export function subscribeSightWatches(listener: () => void): () => void {
  watchListeners.add(listener);
  return () => { watchListeners.delete(listener); };
}

export function subscribeFurnitureSight(listener: SightListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function addSightSource(source: SightSource): () => void {
  sources.add(source);
  return () => { sources.delete(source); };
}

function publish(sights: readonly FurnitureSight[], drawnPerfMs: number): void {
  if (sights.length === 0) return;
  for (const sight of sights) {
    watched.delete(sight.id);
    watchedFrom.delete(sight.id);
  }
  watchesChanged();
  for (const listener of [...listeners]) {
    // A throw here would unwind the main view's draw and stop the 3D view.
    try { listener(sights, drawnPerfMs); } catch (error: unknown) { reportAsync(error); }
  }
}

/** Test seam for the driver's jsdom tests, which mount no furniture: every watched piece accounted "drawn" now. */
export function __sightEveryWatchedPieceForTests(drawnPerfMs: number): void {
  publish([...watched].map((id): FurnitureSight => ({ id, accountedAs: "drawn", rawDraws: 1, nestedDraws: 0, ownDraws: 1 })), drawnPerfMs);
}

export function __resetFurnitureSightForTests(): void {
  watched.clear();
  watchedFrom.clear();
  listeners.clear();
  tallies.clear();
  accounted.clear();
  watchesChanged();
}

// ---------------------------------------------------------------------------
// A part's probe
// ---------------------------------------------------------------------------

type RenderCallback = Object3D["onBeforeRender"];

function isRenderCallback(value: unknown): value is RenderCallback {
  return typeof value === "function";
}

class PartProbe implements SightPartDraws {
  pass = -1;
  attempted = false;
  raw = 0;
  nested = 0;
  own = 0;
  /** A window of the view's own pass is open: between the part's onBeforeRender and its onAfterRender. */
  open = false;
  readonly mark: NativeDrawMark = { calls: 0, nested: 0, depth: 0 };
  readonly since: NativeOwnDraws = { raw: 0, nested: 0, own: 0 };

  constructor(readonly atDraw: ((part: SightPartDraws, own: number) => void) | null) {}

  /** Counts for the pass now being drawn. */
  current(): void {
    if (this.pass === pass) return;
    this.pass = pass;
    this.attempted = false;
    this.raw = 0;
    this.nested = 0;
    this.own = 0;
    this.open = false;
  }
}

function noteBefore(probe: PartProbe, renderer: object, scene: Scene, camera: Camera): void {
  try {
    // The view's own pass only. A shadow map nested in this part's window, or another's, calls the same pair with
    // its own camera and target (and an override material): it must leave an open window alone.
    if (!isMainViewPass(renderer, scene, camera) || scene.overrideMaterial !== null) return;
    probe.current();
    probe.attempted = true;
    probe.open = nativeDrawMark(renderer, probe.mark) !== null;
  } catch (error: unknown) {
    probe.open = false;
    reportAsync(error);
  }
}

function noteAfter(probe: PartProbe, renderer: object, scene: Scene, camera: Camera): void {
  try {
    if (!isMainViewPass(renderer, scene, camera)) return;
    probe.open = false;
    if (probe.pass !== pass) return;
    const since = nativeOwnDrawsSince(renderer, probe.mark, probe.since);
    if (since === null) return;
    probe.raw += since.raw;
    probe.nested += since.nested;
    probe.own += since.own;
    probe.atDraw?.(probe, since.own);
  } catch (error: unknown) {
    probe.open = false;
    reportAsync(error);
  }
}

/** Puts `callback` round a part's own render callback; returns what gives the part its own back. */
function chainRenderCallback(object: Object3D, key: "onBeforeRender" | "onAfterRender", chained: RenderCallback): () => void {
  const hadOwn = Object.hasOwn(object, key);
  const own: unknown = Reflect.get(object, key);
  Reflect.set(object, key, chained);
  return () => {
    // Replaced since by someone else: theirs now.
    if (Reflect.get(object, key) !== chained) return;
    if (hadOwn) Reflect.set(object, key, own);
    else Reflect.deleteProperty(object, key);
  };
}

/** A part's own callback worth calling: three's own on Object3D's prototype does nothing. */
function ownCallback(object: Object3D, key: "onBeforeRender" | "onAfterRender"): RenderCallback | null {
  const own: unknown = Reflect.get(object, key);
  return own !== Reflect.get(Object3D.prototype, key) && isRenderCallback(own) ? own : null;
}

/**
 * Probes one part's render callbacks for the ledger, chained round its own (R171 (1)). In the view's own pass
 * it marks the draw count as three calls onBeforeRender (Renderer.js:3721) and takes the part's own draws as it
 * calls onAfterRender (3817), net of the renders nested between them (native-renderer.ts nativeOwnDrawsSince).
 * `atDraw` hears the part's own draws at that very moment, for what must be read at the draw itself (an
 * instance's slot against the drawn count). While nothing is watched a probe costs one boolean. It never throws
 * into three's render: that would stop the view.
 */
export function probeSightPart(object: Object3D, atDraw?: (part: SightPartDraws, own: number) => void): SightProbe {
  const probe = new PartProbe(atDraw ?? null);
  const before = ownCallback(object, "onBeforeRender");
  const after = ownCallback(object, "onAfterRender");
  const releaseBefore = chainRenderCallback(object, "onBeforeRender", (renderer, scene, camera, geometry, material, group) => {
    before?.call(object, renderer, scene, camera, geometry, material, group);
    if (watching) noteBefore(probe, renderer, scene, camera);
  });
  const releaseAfter = chainRenderCallback(object, "onAfterRender", (renderer, scene, camera, geometry, material, group) => {
    if (probe.open) noteAfter(probe, renderer, scene, camera);
    after?.call(object, renderer, scene, camera, geometry, material, group);
  });
  return { part: probe, release: () => { releaseBefore(); releaseAfter(); } };
}

const projection = new Matrix4();
const frustum = new Frustum();

/** Whether three's frustum test for this render keeps the part: its world bounding sphere against the camera's frustum. */
function inFrustum(object: Object3D, camera: Camera): boolean {
  // three tests an array camera's sub-cameras (FrustumArray): never call a part culled by a test it did not make.
  if (Reflect.get(camera, "isArrayCamera") === true) return true;
  projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
  return frustum.intersectsObject(object);
}

function materialShown(object: Object3D): boolean {
  const material: unknown = Reflect.get(object, "material");
  const shown = (entry: unknown): boolean => typeof entry === "object" && entry !== null && Reflect.get(entry, "visible") === true;
  if (!Array.isArray(material)) return shown(material);
  const entries: readonly unknown[] = material;
  return entries.some(shown);
}

/**
 * Why three 0.186's projection (Renderer._projectObject) left a part out of this pass, judged as it judges, in
 * its order: "hidden" by its own or an ancestor's visibility, or by a layer the camera does not see; "culled"
 * when its world bounding sphere misses the camera's frustum, unless frustumCulled is false; "hidden" by an
 * invisible material. Null if three would have drawn it, or it is not in the view's scene.
 */
export function partLeftOut(object: Object3D, at: SightPass): "culled" | "hidden" | null {
  let hidden = false;
  let node: Object3D | null = object;
  for (; node !== null && node !== at.scene; node = node.parent) if (!node.visible) hidden = true;
  if (node === null) return null;
  if (hidden || !at.scene.visible || !object.layers.test(at.camera.layers)) return "hidden";
  if (object.frustumCulled && !inFrustum(object, at.camera)) return "culled";
  return materialShown(object) ? null : "hidden";
}

/**
 * A plain part's account in the pass (a piece drawn on its own): drawn if it made draws of its own; if three
 * left it out, why; if it was drawn at with none of its own (a pipeline not ready) or unprobed, null.
 */
export function partAccount(probe: SightProbe | undefined, object: Object3D, at: SightPass): SightAccount | null {
  const draws = probe?.part;
  if (draws !== undefined && draws.pass === at.pass && draws.attempted) return draws.own > 0 ? "drawn" : null;
  return partLeftOut(object, at);
}

// ---------------------------------------------------------------------------
// The view: tallied as its own pass ends, published as it closes
// ---------------------------------------------------------------------------

const note: SightNote = (id, account, draws) => {
  const from = watchedFrom.get(id);
  if (from === undefined || from > views) return;
  let tally = tallies.get(id);
  if (tally === undefined) {
    tally = { parts: 0, drawn: 0, firstLeftOut: null, unaccounted: false, raw: 0, nested: 0, own: 0 };
    tallies.set(id, tally);
  }
  tally.parts += 1;
  if (account === null) tally.unaccounted = true;
  else if (account === "drawn") tally.drawn += 1;
  else tally.firstLeftOut ??= account;
  if (draws !== null && draws.pass === pass && draws.attempted) {
    tally.raw += draws.raw;
    tally.nested += draws.nested;
    tally.own += draws.own;
  }
};

function account(at: SightPass): void {
  tallies.clear();
  for (const source of sources) {
    try {
      source.account(at, note);
    } catch (error: unknown) {
      // A source that failed part way may have left a piece's parts untold: account nothing in this pass.
      tallies.clear();
      reportAsync(error);
      return;
    }
  }
  for (const [id, tally] of tallies) {
    if (tally.parts === 0 || tally.unaccounted || accounted.has(id)) continue;
    accounted.set(id, {
      id,
      accountedAs: tally.firstLeftOut ?? "drawn",
      rawDraws: tally.raw,
      nestedDraws: tally.nested,
      ownDraws: tally.own,
    });
  }
  tallies.clear();
}

onMainView({
  opened: () => {
    views += 1;
    pass += 1;
    accounted.clear();
    if (!watching) return;
    for (const source of sources) {
      try { source.prepare?.(); } catch (error: unknown) { reportAsync(error); }
    }
  },
  passed: (scene, camera) => {
    if (watching) account({ scene, camera, pass });
    pass += 1;
  },
  closed: (endedAtMs) => {
    if (endedAtMs !== null && accounted.size > 0) {
      const sights: FurnitureSight[] = [];
      for (const id of watched) {
        const sight = accounted.get(id);
        if (sight !== undefined) sights.push(sight);
      }
      accounted.clear();
      publish(sights, endedAtMs);
      return;
    }
    accounted.clear();
  },
});
