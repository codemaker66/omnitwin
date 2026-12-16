// ---------------------------------------------------------------------------
// Which catalogue items are drawn by the crafted models, and the folder of
// their current previews: data only, no 3D code, so the catalogue and the
// dashboard read it (through lib/crafted-furniture) without loading three.
// The furniture rebuild adds slugs here as each crafted model lands.
// ---------------------------------------------------------------------------

export const CRAFTED_FURNITURE_SLUGS = [
  "chiavari-chair",
  "burgess-turini-18-3",
  "checked-banquet-chair",
  "gallery-chair-red-gold",
  "pink-chair",
  "banquet-chair",
  "round-table-6ft-white",
  "round-table-6ft-black",
  "round-table-6ft",
  "cake-cutting-table",
  "trestle-4ft-white",
  "trestle-4ft-black",
  "trestle-6ft-white",
  "trestle-6ft-black",
  "trestle-6ft",
  "trestle-4ft",
  "trestle-6ft-wooden",
  "ceremony-table",
  "round-cafe-table-white",
  "square-cafe-table-white",
  "poseur-table-white",
  "poseur-table-black",
  "poseur-table",
  "bar-counter",
  "servery-unit",
  "platform",
  "platform-narrow",
  "staging-deck-6x4",
  "staging-deck-6x3",
  "dancefloor-panel",
  "lectern",
  "projector-screen",
  "hisense-television",
  "mic-stand",
  "projector",
  "laptop",
  "handheld-microphone",
  "lapel-microphone",
  "microphone",
  "highchair-white",
  "highchair-green",
  "highchair-blue",
  "highchair-wooden",
  "room-divider",
] as const;

export type CraftedFurnitureSlug = (typeof CRAFTED_FURNITURE_SLUGS)[number];

/**
 * How high a round piece's model draws its side all the way round, as a
 * fraction of the piece's height from the floor (crafted-tables.ts). A cloth
 * or cover that falls to the floor draws it from 0; the café round's cloth
 * from its hem, 0.3 of the height; a bare round or poseur only its top's
 * edge, the top 3% (below it stand legs or a column, which a click sees past).
 * The tape meets a round piece's pick box only where the model is drawn
 * (lib/measure-pick.ts).
 */
const ROUND_DRAWN_SIDE_FROM = {
  "round-table-6ft-white": 0,
  "round-table-6ft-black": 0,
  "cake-cutting-table": 0,
  "poseur-table-white": 0,
  "poseur-table-black": 0,
  "round-cafe-table-white": 0.3,
  "round-table-6ft": 0.97,
  "poseur-table": 0.97,
} as const satisfies Partial<Record<CraftedFurnitureSlug, number>>;

const roundDrawnSides: Readonly<Record<string, number>> = ROUND_DRAWN_SIDE_FROM;

/** Whether this slug's round model says how high it draws its side. */
export function hasRoundDrawnSide(slug: string): boolean {
  return Object.hasOwn(roundDrawnSides, slug);
}

/**
 * The fraction of its height from which a round piece draws its side; a
 * round piece not listed is taken as drawn to the floor, as its pick box is.
 */
export function roundDrawnSideFrom(slug: string): number {
  return roundDrawnSides[slug] ?? 0;
}

/**
 * The folder of the current crafted previews. Files under a versioned
 * folder are served immutable (vercel.json), so a redesign that changes how
 * a piece looks re-renders the previews into a new folder.
 */
export const CRAFTED_PREVIEW_VERSION = "crafted-v4";
