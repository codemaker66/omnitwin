// ---------------------------------------------------------------------------
// The Grand Assembly as a show over a saved layout.
//
// From the placed items it makes the arriving pieces (a layout diff from the
// empty room), plays them on the Accio model, and turns each tick into the
// frame the presentation channel draws (floor/presentation-channel.ts): for
// each piece still moving, the change from its placed transform, where its
// shadow lies and how far its candles have lit. Pieces at rest are left out
// of the frame and are drawn as placed; once everything rests the frame is
// null and the furniture is store truth again. Nothing here touches a store
// or the scene.
// ---------------------------------------------------------------------------

import { Matrix4 } from "three";
import type { PlacedItem } from "../../lib/placement.js";
import { getCatalogueItem } from "../../lib/catalogue.js";
import { isSceneFurniturePlacement } from "../../lib/table-dressing.js";
import { normalizeFurnitureScale } from "../../lib/furniture-scale.js";
import type { PresentationFrame, PresentedPiece } from "../presentation-channel.js";
import { diffLayouts, hashString, type AssemblyPiece, type DescribePiece } from "./choreography.js";
import { accioModel, accioWindows, type AccioWindow } from "./accio.js";
import {
  createAssemblyPlayback,
  emptyPose,
  type AssemblyPlayback,
  type CameraPose,
  type DressingPose,
} from "./engine.js";
import { composePieceMatrix, savedPieceMatrix } from "./pose-matrix.js";

/** What the choreography needs of a placed item; null for rows that are not drawn furniture. */
export const describePiece: DescribePiece = (item) => {
  if (!isSceneFurniturePlacement(item)) return null;
  const catalogue = getCatalogueItem(item.catalogueItemId);
  if (catalogue === undefined) return null;
  const scale = normalizeFurnitureScale(item.scale);
  let role: AssemblyPiece["role"] = "piece";
  if (catalogue.category === "table") role = "table";
  else if (catalogue.category === "chair") role = "chair";
  return {
    role,
    height: catalogue.height * scale,
    radius: (Math.max(catalogue.width, catalogue.depth) * scale) / 2,
    halfWidth: (catalogue.width * scale) / 2,
    halfDepth: (catalogue.depth * scale) / 2,
    roundPlan: catalogue.tableShape === "round",
  };
};

/** Every drawn piece of a layout, arriving into the empty room. */
export function assemblyPieces(items: readonly PlacedItem[]): readonly AssemblyPiece[] {
  return diffLayouts([], items, describePiece).arriving;
}

/**
 * What a save does to a piece without moving it. The layout keeps a place to the millimetre, a turn to a
 * hundred-thousandth of a radian and a size to a thousandth, so a save's answer hands a piece back up to half of
 * that from where it was sent. Nothing a person does moves a piece so little: the finest nudge is a centimetre.
 */
const AS_KEPT = { place: 0.0005, turn: 0.000005, size: 0.0005 } as const;
/** Arithmetic's own crumbs, on top: a number read back from its decimal text. */
const CRUMB = 1e-9;

function within(a: number, b: number, step: number): boolean {
  return Math.abs(a - b) <= step + CRUMB;
}

/** The same piece in the same place, as the layout keeps it. */
function samePlace(a: PlacedItem, b: PlacedItem): boolean {
  return a.catalogueItemId === b.catalogueItemId
    && within(a.x, b.x, AS_KEPT.place) && within(a.y, b.y, AS_KEPT.place) && within(a.z, b.z, AS_KEPT.place)
    && within(a.rotationY, b.rotationY, AS_KEPT.turn)
    && within(normalizeFurnitureScale(a.scale), normalizeFurnitureScale(b.scale), AS_KEPT.size);
}

const sameId = (id: string): string => id;

/**
 * For each piece of `before` (what the show was made for), the id it goes by in `now`; null when `now` is not the
 * same layout. The same layout is the same pieces in the same places, in any order: a store re-sync, or a save's
 * answer, which gives each new piece the id the server chose (`idNow` follows a piece's renames: editor-store's
 * currentPieceId) and keeps each place as the layout stores it.
 */
export function layoutIds(
  now: readonly PlacedItem[], before: readonly PlacedItem[], idNow: (id: string) => string = sameId,
): ReadonlyMap<string, string> | null {
  if (now.length !== before.length) return null;
  const byId = new Map<string, PlacedItem>();
  for (const item of now) byId.set(item.id, item);
  if (byId.size !== now.length) return null;
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  for (const item of before) {
    const id = byId.has(item.id) ? item.id : idNow(item.id);
    const other = byId.get(id);
    if (other === undefined || taken.has(id) || !samePlace(item, other)) return null;
    taken.add(id);
    ids.set(item.id, id);
  }
  return ids;
}

/** The same pieces in the same places: what the show was made for still stands (layoutIds). */
export function sameLayout(a: readonly PlacedItem[], b: readonly PlacedItem[], idNow: (id: string) => string = sameId): boolean {
  if (a === b) return true;
  return layoutIds(a, b, idNow) !== null;
}

/** The seed a layout always assembles with: the same layout plays the same way every time. */
export function assemblySeed(configId: string | null): number {
  return hashString(configId ?? "venviewer-layout");
}

export interface AssemblyShowOptions {
  readonly seed: number;
  /** Complete at once (prefers-reduced-motion). */
  readonly reducedMotion?: boolean;
  /** A portrait view frames the hall down its length. */
  readonly portrait?: boolean;
}

export interface AssemblyShow {
  /** The placed items it was made for; any other items mean it no longer applies. */
  readonly items: readonly PlacedItem[];
  readonly pieces: readonly AssemblyPiece[];
  readonly playback: AssemblyPlayback;
  readonly windows: readonly AccioWindow[];
  /** Step to `seconds` from its start; an earlier time replays from the start (same result). */
  advanceTo(seconds: number): void;
  /** This tick as the presentation channel draws it, or null once everything rests as placed. */
  frame(): PresentationFrame | null;
  /** The camera this tick, or null to leave it where it is. */
  camera(): CameraPose | null;
  /** A window's light, 0 to 1. */
  light(id: string): number;
  /** Everything to its true state at once, the camera to its final framing. */
  skip(): void;
  /** Everything to its true state at once, the camera left where it is. */
  cancel(): void;
  done(): boolean;
  /**
   * The layout handed over again as `now`: true, and from here each piece is drawn under the id it goes by in `now`,
   * when it is the same layout (layoutIds, `idNow` following a save's renames); false, and nothing changed, when not.
   */
  follow(now: readonly PlacedItem[], idNow?: (id: string) => string): boolean;
}

interface PieceRecord {
  readonly piece: AssemblyPiece;
  /** The id it is drawn under: its own, or the one a save has since given it. */
  key: string;
  readonly placedInverse: Matrix4;
  readonly presented: PresentedPiece;
  readonly table: boolean;
}

const pose = emptyPose();
const drawn = new Matrix4();
const dressing: DressingPose = { wax: 1, flame: 1, glow: 1 };

export function createAssemblyShow(items: readonly PlacedItem[], options: AssemblyShowOptions): AssemblyShow {
  const pieces = assemblyPieces(items);
  const playback = createAssemblyPlayback(pieces, accioModel({ portrait: options.portrait }), options.seed, {
    reducedMotion: options.reducedMotion,
  });
  const records: PieceRecord[] = pieces.map((piece) => ({
    piece,
    key: piece.id,
    placedInverse: savedPieceMatrix(piece.x, piece.y, piece.z, piece.rotationY, piece.scale, new Matrix4()).invert(),
    presented: {
      visible: false, delta: new Matrix4(), shadowX: piece.x, shadowZ: piece.z, shadowYaw: piece.rotationY,
      shadow: 0, shadowSpread: 1, wax: 0, flame: 0, glow: 0,
    },
    table: playback.graph.dressing.has(piece.id),
  }));
  const shown = new Map<string, PresentedPiece>();

  return {
    items,
    pieces,
    playback,
    windows: accioWindows(),
    advanceTo: (seconds) => { playback.advanceTo(seconds); },
    frame: () => {
      if (playback.done()) return null;
      shown.clear();
      for (const record of records) {
        const { piece, presented } = record;
        const candles = record.table && playback.dressing(piece.id, dressing);
        const candlesLit = !candles || (dressing.wax >= 1 && dressing.flame >= 1 && dressing.glow >= 1);
        if (playback.isDone(piece.id) && candlesLit) continue;
        playback.pose(piece.id, pose);
        presented.visible = pose.visible;
        if (pose.visible) {
          composePieceMatrix(pose, piece.scale, drawn);
          presented.delta.multiplyMatrices(drawn, record.placedInverse);
        }
        presented.shadowX = pose.x;
        presented.shadowZ = pose.z;
        presented.shadowYaw = pose.yaw;
        presented.shadow = pose.visible ? pose.shadow : 0;
        presented.shadowSpread = pose.shadowSpread;
        presented.wax = candles ? dressing.wax : 1;
        presented.flame = candles ? dressing.flame : 1;
        presented.glow = candles ? dressing.glow : 1;
        shown.set(record.key, presented);
      }
      return { pieces: shown, others: "placed" };
    },
    camera: () => playback.camera(),
    light: (id) => playback.light(id),
    skip: () => { playback.skip(); },
    cancel: () => { playback.cancel(); },
    done: () => playback.done(),
    follow: (now, idNow = sameId) => {
      if (now === items) return true;
      const ids = layoutIds(now, items, idNow);
      if (ids === null) return false;
      for (const record of records) record.key = ids.get(record.piece.id) ?? record.piece.id;
      return true;
    },
  };
}
