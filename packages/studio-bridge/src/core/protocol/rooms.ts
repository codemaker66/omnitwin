import type { Plan } from "../../ports/studio-surface.js";
import type { PlanAbout } from "../records/types.js";

// ---------------------------------------------------------------------------
// The platform's rooms by the names Studio has for them. Studio builds the keys
// of its records from its own number of a room, so a number here never changes.
// ---------------------------------------------------------------------------

const DRAWN: Readonly<Record<string, { readonly key: string; readonly slot: string }>> = {
  "trades-hall-glasgow/grand-hall": { key: "hall-grand", slot: "46182ec0-35de-4218-a8dd-000000000100" },
};

/** The middle of a piece may stand a millimetre past the floor's edge: the platform takes it, and Studio reads it. */
const PAST_THE_EDGE_M = 0.001;
const limit = (sideM: number): number => Math.round((sideM / 2 + PAST_THE_EDGE_M) * 1e6) / 1e6;

export function roomOf({ venue, space }: PlanAbout): Plan["room"] {
  const { key, slot } = DRAWN[`${venue.slug}/${space.slug}`] ?? { key: null, slot: null };
  const { slug, name, widthM, lengthM, heightM, outline } = space;
  return { venueSlug: venue.slug, spaceSlug: slug, name, key, slot, widthM, lengthM, heightM, outline, readLimit: { x: limit(widthM), z: limit(lengthM) } };
}
