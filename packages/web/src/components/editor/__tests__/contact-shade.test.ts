import { describe, expect, it } from "vitest";
import { Matrix4, Quaternion, Vector3 } from "three";
import {
  AMBIENT_FROM, AMBIENT_FULL, CONTACT_SPREAD, SHADE_SPREAD, SOFT_SHADE_UP_TO, ambientShade, contactShadowAlpha, contactShadowShape,
  createContactShadowMesh, fillContactShadows, shadowReach, type ContactShadowShape,
} from "../FurnitureContactShadows.js";
import { CATALOGUE_ITEMS, getCatalogueItemBySlug, type CatalogueItem } from "../../../lib/catalogue.js";
import { computeSurfaceHeight, createPlacedItem, type PlacedItem } from "../../../lib/placement.js";
import { compileTsl } from "../../../test/tsl-eval.js";
import { TargetSafeMRTNode } from "../../../lib/target-safe-mrt.js";

/** Distances from a piece's footprint, metres: on it, across the contact line, through the soft shade, past its reach. */
const OUT = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65] as const;

function piece(slug: string): CatalogueItem {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`no ${slug} in the catalogue`);
  return item;
}

function shapeOf(slug: string, clothed = false, y = 0): ContactShadowShape {
  const shape = contactShadowShape(piece(slug), { scale: 1, clothed, y });
  if (shape === null) throw new Error(`${slug} casts no shadow`);
  return shape;
}

/** The shadow as it was drawn before T-776, for every piece: the contact line and the shade beneath, gone by 0.28 m. */
function contactOnly(shape: ContactShadowShape, distance: number): number {
  const smooth = (e0: number, e1: number, x: number): number => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  const contact = Math.exp(Math.max(distance, 0) * -11) * shape.strength;
  const beneath = (1 - smooth(-0.18, 0, distance)) * shape.under;
  return Math.max(contact, beneath) * (1 - smooth(0.21, 0.28, distance));
}

describe("the soft shade round a piece goes with its height (#513's review, FV1)", () => {
  it("leaves none under 0.3 m and all of it from 0.7 m", () => {
    expect([0, 0.05, 0.25, AMBIENT_FROM].map(ambientShade)).toEqual([0, 0, 0, 0]);
    expect([AMBIENT_FULL, 0.76, 0.92, 1.8].map(ambientShade)).toEqual([1, 1, 1, 1]);
    expect(ambientShade((AMBIENT_FROM + AMBIENT_FULL) / 2)).toBeCloseTo(0.5, 12);
    expect(CONTACT_SPREAD).toBe(0.28);
    expect(SHADE_SPREAD).toBe(0.62);
  });

  it("gives a dance floor's panels and a microphone or laptop on a table only their contact line, as before T-776", () => {
    for (const slug of ["dancefloor-panel", "microphone", "laptop"]) {
      const shape = shapeOf(slug);
      expect(shape.ambient, slug).toBe(0);
      for (const d of OUT) expect(contactShadowAlpha(shape, d), `${slug} at ${String(d)} m`).toBeCloseTo(contactOnly(shape, d), 12);
      // Nothing past the contact line's reach: no halo a 5 cm panel or a 25 cm microphone could not cast.
      for (const d of OUT.filter((x) => x >= CONTACT_SPREAD)) expect(contactShadowAlpha(shape, d)).toBe(0);
    }
    // The panel's edge: 0.25 at 0.1 m (it was 0.63 with three panels' halos stacked, by the review's model), none at 0.3 m.
    expect(contactShadowAlpha(shapeOf("dancefloor-panel"), 0.1)).toBeCloseTo(0.75 * Math.exp(-1.1), 12);
  });

  it("gives chairs, tables, a lectern and a screen the whole soft shade the founder accepted round rounds of ten", () => {
    for (const [slug, clothed] of [["chiavari-chair", false], ["banquet-chair", false], ["round-table-6ft-white", true], ["round-table-6ft", false], ["lectern", false], ["projector-screen", false]] as const) {
      const shape = shapeOf(slug, clothed);
      expect(shape.ambient, slug).toBe(1);
      // A fifth of a metre out the shade is darker than the contact line alone, and it reaches past 0.28 m to 0.62 m.
      expect(contactShadowAlpha(shape, 0.2), slug).toBeGreaterThan(contactOnly(shape, 0.2) + 0.05);
      expect(contactShadowAlpha(shape, 0.4), slug).toBeGreaterThan(0.04);
      expect(contactShadowAlpha(shape, SHADE_SPREAD), slug).toBe(0);
    }
    // The accepted profile, for a clothed round: exp(-3.4 d) x 0.7 x 0.5 beyond the contact line.
    const round = shapeOf("round-table-6ft-white", true);
    expect(contactShadowAlpha(round, 0.4)).toBeCloseTo(0.7 * 0.5 * Math.exp(-3.4 * 0.4), 12);
  });

  it("gives a 0.4 m platform a little of it", () => {
    const deck = shapeOf("platform");
    expect(deck.ambient).toBeCloseTo(ambientShade(0.4), 12);
    expect(deck.ambient).toBeGreaterThan(0.1);
    expect(deck.ambient).toBeLessThan(0.2);
    // Its reach eases from the contact line's toward the standing piece's with the share.
    expect(contactShadowAlpha(deck, 0.3)).toBeGreaterThan(0);
    expect(contactShadowAlpha(deck, 0.4)).toBe(0);
  });

  it("draws on the GPU what the CPU's copy says: the shader's alpha, run in 32-bit floats, for each kind of piece", () => {
    const buffers = createContactShadowMesh(1);
    const material = buffers.mesh.material;
    const opacity: unknown = Array.isArray(material) ? null : Reflect.get(material, "opacityNode");
    expect(opacity).not.toBeNull();
    const alpha = compileTsl(opacity);
    let compared = 0;
    for (const [slug, clothed] of [["dancefloor-panel", false], ["microphone", false], ["laptop", false], ["platform", false], ["chiavari-chair", false], ["round-table-6ft-white", true], ["lectern", false]] as const) {
      const shape = shapeOf(slug, clothed);
      buffers.shape.setXYZW(0, shape.halfWidth, shape.halfDepth, shape.corner, shape.ambient);
      buffers.look.setXY(0, shape.strength, shape.under);
      for (const d of [-0.1, ...OUT]) {
        // Along the footprint's x axis, d out from its edge: where the plane's texture coordinate puts it (the plane
        // spans the footprint and the shadow's own reach each side).
        const u = 0.5 + (shape.halfWidth + d) / (2 * (shape.halfWidth + shadowReach(shape)));
        const value = alpha({ attributes: { uv: [u, 0.5] }, instance: 0 });
        if (typeof value !== "number") throw new Error("the shadow's alpha is not a float");
        expect(Math.abs(value - contactShadowAlpha(shape, d)), `${slug} at ${String(d)} m`).toBeLessThan(2e-5);
        compared += 1;
      }
    }
    expect(compared).toBe(7 * (OUT.length + 1));
    buffers.mesh.geometry.dispose();
  });

  it("writes each placed piece's share of it into the buffer the shader reads, its plane as wide as its own reach", () => {
    const buffers = createContactShadowMesh(8);
    const slugs = ["dancefloor-panel", "microphone", "chiavari-chair", "round-table-6ft", "platform"] as const;
    // After the five on the floor, a chair on a 0.4 m deck and a chair on the 5 cm dance floor.
    const placed = [
      ...slugs.map((slug, i) => createPlacedItem(piece(slug).id, i * 3, 0)),
      createPlacedItem(piece("chiavari-chair").id, 15, 0, 0, null, 0.4),
      createPlacedItem(piece("chiavari-chair").id, 18, 0, 0, null, 0.05),
    ];
    expect(fillContactShadows(buffers, placed, null)).toBe(placed.length);
    expect(placed.map((_, i) => buffers.shape.getW(i))).toEqual([0, 0, 1, 1, Math.fround(ambientShade(0.4)), 0, 1]);
    // Each plane spans its footprint and its own reach each side: a panel's 0.28 m, a chair's on the floor 0.62 m.
    const matrix = new Matrix4();
    const size = new Vector3();
    const widths = placed.map((_, i) => {
      buffers.mesh.getMatrixAt(i, matrix);
      matrix.decompose(new Vector3(), new Quaternion(), size);
      return size.x;
    });
    const expected = [...slugs.map((slug) => shapeOf(slug)), shapeOf("chiavari-chair", false, 0.4), shapeOf("chiavari-chair", false, 0.05)]
      .map((shape) => (shape.halfWidth + shadowReach(shape)) * 2);
    widths.forEach((width, i) => {
      expect(width, String(i)).toBeCloseTo(expected[i] ?? Number.NaN, 5);
    });
    expect(widths[0]).toBeCloseTo((piece("dancefloor-panel").width / 2 + CONTACT_SPREAD) * 2, 5);
    // The chair on the dance floor spans what it spans on the floor; on the deck, its contact line's reach alone.
    expect(widths[6]).toBeCloseTo(widths[2] ?? Number.NaN, 5);
    expect(widths[5]).toBeCloseTo((widths[2] ?? Number.NaN) - 2 * (SHADE_SPREAD - CONTACT_SPREAD), 5);
    buffers.mesh.geometry.dispose();
  });

  it("gives a piece standing on a deck or a platform its contact line alone, its soft shade not hung in the air past the edge (#513's delta, GD3)", () => {
    // A chair along the back of a top table's staging, on a 0.4 m deck, against the same chair on the floor.
    const onDeck = shapeOf("chiavari-chair", false, 0.4);
    const onFloor = shapeOf("chiavari-chair");
    expect(onFloor.ambient).toBe(1);
    expect(onDeck.ambient).toBe(0);
    expect(shadowReach(onDeck)).toBe(CONTACT_SPREAD);
    for (const d of OUT) expect(contactShadowAlpha(onDeck, d), `${String(d)} m`).toBeCloseTo(contactOnly(onDeck, d), 12);
    // Its contact line on the deck stays: as dark at the chair's foot as on the floor.
    expect(contactShadowAlpha(onDeck, 0)).toBeCloseTo(contactShadowAlpha(onFloor, 0), 12);
    // Half a metre out, past a deck's edge, nothing; on the floor the soft shade reaches there.
    expect(contactShadowAlpha(onDeck, 0.5)).toBe(0);
    expect(contactShadowAlpha(onFloor, 0.5)).toBeGreaterThan(0.02);
    // A table on the floor keeps its shade; the same table on a deck, its contact line.
    expect(shapeOf("round-table-6ft-white", true).ambient).toBe(1);
    expect(shapeOf("round-table-6ft-white", true, 0.4).ambient).toBe(0);
  });

  it("gives a piece standing on the 5 cm dance floor the soft shade it has on the floor (T-790, the founder's choice)", () => {
    const panel = piece("dancefloor-panel").height;
    expect(panel).toBe(0.05);
    // The pieces of the review's sitting on the dance floor: a Chiavari, a clothed round of ten, a poseur.
    for (const [slug, clothed] of [["chiavari-chair", false], ["round-table-6ft-white", true], ["poseur-table", false]] as const) {
      const onDanceFloor = shapeOf(slug, clothed, panel);
      const onFloor = shapeOf(slug, clothed);
      expect(onDanceFloor.ambient, slug).toBe(1);
      expect(onDanceFloor, slug).toEqual(onFloor);
      for (const d of OUT) expect(contactShadowAlpha(onDanceFloor, d), `${slug} at ${String(d)} m`).toBe(contactShadowAlpha(onFloor, d));
      expect(shadowReach(onDanceFloor), slug).toBe(SHADE_SPREAD);
      // The same piece on a staging deck keeps its contact line alone (GD3).
      expect(shapeOf(slug, clothed, 0.4).ambient, slug).toBe(0);
    }
    // The line: 0.1 m, two panels' height. At it, the shade is kept; a centimetre over it, the contact line alone.
    expect(SOFT_SHADE_UP_TO).toBe(0.1);
    expect(shapeOf("chiavari-chair", false, SOFT_SHADE_UP_TO).ambient).toBe(1);
    expect(shapeOf("chiavari-chair", false, SOFT_SHADE_UP_TO + 0.01).ambient).toBe(0);
    // Of everything a piece can stand on (the staging pieces, and tables for what may stand on a table), the dance
    // floor's panel alone is at or under the line; every deck, platform and table stands over it.
    const supports = CATALOGUE_ITEMS.filter((item) => item.category === "stage" || item.category === "table");
    expect(supports.length).toBeGreaterThan(5);
    expect(supports.filter((item) => item.height <= SOFT_SHADE_UP_TO).map((item) => item.slug)).toEqual(["dancefloor-panel"]);
  });

  it("keeps the shade of a chair the planner seats on one or two dance-floor panels, not on three or on a panel on a deck (T-790)", () => {
    // Every piece seated by the planner's own surface rule: a stage piece may stand on another, so panels stack 5 cm at
    // a time and a panel may stand on a 0.4 m deck; a chair takes the highest surface under it. Each stack 10 m from the
    // next, so no chair stands over another stack. Two of them use a panel scale only a legacy layout can still hold.
    const placed: PlacedItem[] = [];
    const seat = (slug: string, x: number, scale?: number): PlacedItem => {
      const item = piece(slug);
      const y = computeSurfaceHeight(x, 0, item, placed, new Set<string>());
      const one: PlacedItem = { ...createPlacedItem(item.id, x, 0, 0, null, y), ...(scale === undefined ? {} : { scale }) };
      placed.push(one);
      return one;
    };
    const stacks: readonly (readonly [string, readonly (readonly [string, number?])[]])[] = [
      ["one panel", [["dancefloor-panel"]]],
      ["two panels", [["dancefloor-panel"], ["dancefloor-panel"]]],
      ["three panels", [["dancefloor-panel"], ["dancefloor-panel"], ["dancefloor-panel"]]],
      ["a panel on a deck", [["platform"], ["dancefloor-panel"]]],
      ["a panel at twice its size", [["dancefloor-panel", 2]]],
      ["a panel past twice its size", [["dancefloor-panel", 2.05]]],
    ];
    const chairs = stacks.map(([, under], i) => {
      for (const [slug, scale] of under) seat(slug, i * 10, scale);
      return seat("chiavari-chair", i * 10);
    });
    // Where the planner seats each chair: 5 and 10 cm, then 15; the deck's 0.4 m and a panel; 10 cm, then 10.25.
    [0.05, 0.1, 0.15, 0.45, 0.1, 0.1025].forEach((y, i) => { expect(chairs[i]?.y, stacks[i]?.[0]).toBeCloseTo(y, 12); });
    // The share of the soft shade each is drawn with, as the fill writes it for the shader: kept to two panels' height.
    const buffers = createContactShadowMesh(placed.length);
    expect(fillContactShadows(buffers, placed, null)).toBe(placed.length);
    expect(chairs.map((chair) => buffers.shape.getW(placed.indexOf(chair)))).toEqual([1, 1, 0, 0, 1, 0]);
    buffers.mesh.geometry.dispose();
  });

  it("is a shade, not a surface: what lies behind keeps its own normal and motion for the occlusion (#513's delta, GD3)", () => {
    // The shade writes no depth. Written into the pipeline's normal target at full weight, a plane reaching past a
    // table's edge handed the occlusion its upward normal at the depth of the cloth behind it, and the cloth darkened
    // evenly to the plane's edge, alpha or none.
    const buffers = createContactShadowMesh(1);
    const material = buffers.mesh.material;
    const outputs: unknown = Array.isArray(material) ? null : Reflect.get(material, "mrtNode");
    expect(outputs).toBeInstanceOf(TargetSafeMRTNode);
    if (!(outputs instanceof TargetSafeMRTNode)) return;
    expect(Object.keys(outputs.outputNodes).sort()).toEqual(["normal", "output", "velocity"]);
    // The normal and velocity targets blend by alpha: written at 0, they keep what lies behind.
    for (const name of ["normal", "velocity"]) expect(compileTsl(outputs.outputNodes[name])({}), name).toEqual([0, 0, 0, 0]);
    buffers.mesh.geometry.dispose();
  });
});
