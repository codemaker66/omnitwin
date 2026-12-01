import { describe, expect, it } from "vitest";
import {
  AMBIENT_FROM, AMBIENT_FULL, CONTACT_SPREAD, SHADE_SPREAD, ambientShade, contactShadowAlpha, contactShadowShape, createContactShadowMesh,
  fillContactShadows, type ContactShadowShape,
} from "../FurnitureContactShadows.js";
import { getCatalogueItemBySlug, type CatalogueItem } from "../../../lib/catalogue.js";
import { createPlacedItem } from "../../../lib/placement.js";
import { compileTsl } from "../../../test/tsl-eval.js";

/** Distances from a piece's footprint, metres: on it, across the contact line, through the soft shade, past its reach. */
const OUT = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65] as const;

function piece(slug: string): CatalogueItem {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`no ${slug} in the catalogue`);
  return item;
}

function shapeOf(slug: string, clothed = false): ContactShadowShape {
  const shape = contactShadowShape(piece(slug), { scale: 1, clothed });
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
        // Along the footprint's x axis, d out from its edge: where the plane's texture coordinate puts it.
        const u = 0.5 + (shape.halfWidth + d) / (2 * (shape.halfWidth + SHADE_SPREAD));
        const value = alpha({ attributes: { uv: [u, 0.5] }, instance: 0 });
        if (typeof value !== "number") throw new Error("the shadow's alpha is not a float");
        expect(Math.abs(value - contactShadowAlpha(shape, d)), `${slug} at ${String(d)} m`).toBeLessThan(2e-5);
        compared += 1;
      }
    }
    expect(compared).toBe(7 * (OUT.length + 1));
    buffers.mesh.geometry.dispose();
  });

  it("writes each placed piece's share of it into the buffer the shader reads", () => {
    const buffers = createContactShadowMesh(8);
    const slugs = ["dancefloor-panel", "microphone", "chiavari-chair", "round-table-6ft", "platform"] as const;
    const placed = slugs.map((slug, i) => createPlacedItem(piece(slug).id, i * 3, 0));
    expect(fillContactShadows(buffers, placed, null)).toBe(slugs.length);
    expect(slugs.map((_, i) => buffers.shape.getW(i))).toEqual([0, 0, 1, 1, Math.fround(ambientShade(0.4))]);
    buffers.mesh.geometry.dispose();
  });
});
