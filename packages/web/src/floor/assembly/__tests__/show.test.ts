import { describe, expect, it, vi } from "vitest";
import { Matrix4 } from "three";
import { usePlacementStore } from "../../../stores/placement-store.js";
import type { PlacedItem } from "../../../lib/placement.js";
import { createAssemblyShow, assemblyPieces, assemblySeed, layoutIds, sameLayout } from "../show.js";
import { emptyPose } from "../engine.js";
import { composePieceMatrix, savedPieceMatrix } from "../pose-matrix.js";
import { grandHallDinner180 } from "../fixture.js";

const layout = grandHallDinner180();
const pieces = assemblyPieces(layout);
const seed = assemblySeed("config-grand-hall-dinner");

/** Steps a show to its end, frame by frame at 60 fps; returns its frames' piece counts. */
function playOut(show: ReturnType<typeof createAssemblyShow>): number[] {
  const sizes: number[] = [];
  for (let frame = 0; frame <= 12 * 60; frame++) {
    show.advanceTo(frame / 60);
    const drawn = show.frame();
    if (drawn === null) break;
    sizes.push(drawn.pieces.size);
  }
  return sizes;
}

describe("the Grand Assembly show", () => {
  it("opens on the empty room: every piece hidden, nothing else touched", () => {
    const show = createAssemblyShow(layout, { seed });
    show.advanceTo(0);
    const frame = show.frame();
    expect(frame?.others).toBe("placed");
    expect(frame?.pieces.size).toBe(pieces.length);
    for (const piece of frame?.pieces.values() ?? []) {
      expect(piece.visible).toBe(false);
      expect(piece.shadow).toBe(0);
    }
  });

  it("draws each moving piece as delta · placed, exactly its pose", () => {
    const show = createAssemblyShow(layout, { seed });
    show.advanceTo(2.4);
    const frame = show.frame();
    const pose = emptyPose();
    const placed = new Matrix4();
    const drawn = new Matrix4();
    const expected = new Matrix4();
    let moving = 0;
    for (const piece of pieces) {
      const presented = frame?.pieces.get(piece.id);
      if (presented === undefined || !presented.visible) continue;
      moving += 1;
      show.playback.pose(piece.id, pose);
      composePieceMatrix(pose, piece.scale, expected);
      drawn.multiplyMatrices(presented.delta, savedPieceMatrix(piece.x, piece.y, piece.z, piece.rotationY, piece.scale, placed));
      drawn.elements.forEach((value, index) => { expect(value).toBeCloseTo(expected.elements[index] ?? Number.NaN, 9); });
    }
    expect(moving).toBeGreaterThan(10);
  });

  it("leaves pieces at rest out of the frame, and releases the furniture (null) once all rest", () => {
    const show = createAssemblyShow(layout, { seed });
    const sizes = playOut(show);
    expect(show.done()).toBe(true);
    expect(show.frame()).toBeNull();
    // Fewer and fewer pieces are drawn presented as they come to rest.
    expect(sizes[sizes.length - 1] ?? Number.POSITIVE_INFINITY).toBeLessThan(sizes[0] ?? 0);
  });

  it("keeps a landed table in the frame, as placed, until its candles have lit", () => {
    const show = createAssemblyShow(layout, { seed });
    const table = pieces.find((piece) => piece.role === "table");
    expect(table).toBeDefined();
    if (table === undefined) return;
    const dressing = show.playback.graph.dressing.get(table.id) ?? Number.NaN;
    // Just before its candles start: the table has long landed.
    show.advanceTo(dressing - 0.05);
    expect(show.playback.isDone(table.id)).toBe(true);
    const presented = show.frame()?.pieces.get(table.id);
    expect(presented?.visible).toBe(true);
    expect(presented?.wax).toBe(0);
    const identity = new Matrix4();
    presented?.delta.elements.forEach((value, index) => { expect(value).toBeCloseTo(identity.elements[index] ?? Number.NaN, 9); });
  });

  it("never writes the placement store", () => {
    usePlacementStore.setState({ placedItems: layout });
    const listener = vi.fn();
    const unsubscribe = usePlacementStore.subscribe(listener);
    const show = createAssemblyShow(usePlacementStore.getState().placedItems, { seed });
    playOut(show);
    unsubscribe();
    expect(listener).not.toHaveBeenCalled();
    expect(usePlacementStore.getState().placedItems).toBe(layout);
  });

  it("plays a layout the same way every time: its seed comes from the layout", () => {
    expect(assemblySeed("config-grand-hall-dinner")).toBe(seed);
    expect(assemblySeed("another-layout")).not.toBe(seed);
    const a = createAssemblyShow(layout, { seed });
    const b = createAssemblyShow(layout, { seed });
    for (const seconds of [1, 2.5, 4, 5.5]) {
      a.advanceTo(seconds);
      b.advanceTo(seconds);
      const one = a.frame();
      const two = b.frame();
      expect([...(two?.pieces.keys() ?? [])]).toEqual([...(one?.pieces.keys() ?? [])]);
      for (const [id, piece] of one?.pieces ?? []) expect(two?.pieces.get(id)).toEqual(piece);
      expect(b.camera()).toEqual(a.camera());
    }
  });

  it("completes at once under reduced motion: no frame at all", () => {
    const show = createAssemblyShow(layout, { seed, reducedMotion: true });
    expect(show.done()).toBe(true);
    expect(show.frame()).toBeNull();
    expect(show.camera()).toBeNull();
  });

  it("skips to the true state with the camera at its final framing; cancels leaving the camera", () => {
    const skipped = createAssemblyShow(layout, { seed });
    skipped.advanceTo(3);
    skipped.skip();
    expect(skipped.frame()).toBeNull();
    expect(skipped.camera()).toEqual(skipped.playback.finalCamera());
    const cancelled = createAssemblyShow(layout, { seed });
    cancelled.advanceTo(3);
    cancelled.cancel();
    expect(cancelled.frame()).toBeNull();
    expect(cancelled.camera()).toBeNull();
  });

  it("frames the hall down its length on a portrait screen", () => {
    const wide = createAssemblyShow(layout, { seed });
    const tall = createAssemblyShow(layout, { seed, portrait: true });
    expect(tall.playback.finalCamera()).not.toEqual(wide.playback.finalCamera());
  });

  it("tells a store re-sync of the same layout from a real change", () => {
    const again = layout.map((item) => ({ ...item }));
    expect(sameLayout(again, layout)).toBe(true);
    expect(sameLayout(layout.slice(1), layout)).toBe(false);
    expect(sameLayout(layout.map((item, index) => (index === 5 ? { ...item, x: item.x + 0.01 } : item)), layout)).toBe(false);
    expect(sameLayout(layout.map((item, index) => (index === 5 ? { ...item, id: "another" } : item)), layout)).toBe(false);
  });

  it("tells a save's answer from a change: its new ids, its order and the places as kept are the same layout", () => {
    // New pieces under local ids; the save gives each the id the server chose, puts the rows it updated first, and
    // hands each place back as the layout keeps it: to the millimetre, a turn to a hundred-thousandth, a size of 1.
    const unsaved = layout.map((item, index) => (index % 3 === 0 ? { ...item, id: `local-${item.id}` } : item));
    const renames = new Map(unsaved.filter((item) => item.id.startsWith("local-")).map((item) => [item.id, `row-${item.id.slice(6)}`]));
    const idNow = (id: string): string => renames.get(id) ?? id;
    const kept = (value: number, places: number): number => Number(value.toFixed(places));
    const answered = [
      ...unsaved.filter((item) => !renames.has(item.id)),
      ...unsaved.filter((item) => renames.has(item.id)),
    ].map((item) => ({
      ...item, id: idNow(item.id), x: kept(item.x, 3), y: kept(item.y, 3), z: kept(item.z, 3), rotationY: kept(item.rotationY, 5), scale: 1,
    }));
    expect(sameLayout(answered, unsaved, idNow)).toBe(true);
    expect(layoutIds(answered, unsaved, idNow)?.get(unsaved[0]?.id ?? "")).toBe(`row-${layout[0]?.id ?? ""}`);
    // Without the renames the new pieces are gone and others have come.
    expect(sameLayout(answered, unsaved)).toBe(false);
    // A real change is still one: the finest nudge, a turn of a degree, another piece in a piece's place.
    const changed = (change: (item: PlacedItem) => PlacedItem): PlacedItem[] => answered.map((item, index) => (index === 4 ? change(item) : item));
    expect(sameLayout(changed((item) => ({ ...item, x: item.x + 0.01 })), unsaved, idNow)).toBe(false);
    expect(sameLayout(changed((item) => ({ ...item, rotationY: item.rotationY + Math.PI / 180 })), unsaved, idNow)).toBe(false);
    expect(sameLayout(changed((item) => ({ ...item, catalogueItemId: "another-piece" })), unsaved, idNow)).toBe(false);
    expect(sameLayout(changed((item) => ({ ...item, scale: 1.1 })), unsaved, idNow)).toBe(false);
  });

  it("goes on under the ids a save gave its pieces, drawing each exactly as before", () => {
    const unsaved = layout.map((item) => ({ ...item, id: `local-${item.id}` }));
    const idNow = (id: string): string => (id.startsWith("local-") ? `row-${id.slice(6)}` : id);
    const show = createAssemblyShow(unsaved, { seed });
    show.advanceTo(2.4);
    const before = show.frame();
    const drawn = new Map([...(before?.pieces ?? [])].map(([id, piece]) => [id, { ...piece, delta: piece.delta.clone() }]));
    expect(drawn.size).toBeGreaterThan(10);
    expect(show.follow(unsaved.map((item) => ({ ...item, id: idNow(item.id) })).reverse(), idNow)).toBe(true);
    const after = show.frame();
    expect([...(after?.pieces.keys() ?? [])].sort()).toEqual([...drawn.keys()].map(idNow).sort());
    for (const [id, piece] of drawn) expect(after?.pieces.get(idNow(id))).toEqual(piece);
    // A layout that is not the same changes nothing: the show still draws under the ids it had.
    expect(show.follow(unsaved.slice(1), idNow)).toBe(false);
    expect([...(show.frame()?.pieces.keys() ?? [])].sort()).toEqual([...drawn.keys()].map(idNow).sort());
  });

  it("knows the hall's five windows", () => {
    expect(createAssemblyShow([], { seed }).windows).toHaveLength(5);
  });
});
