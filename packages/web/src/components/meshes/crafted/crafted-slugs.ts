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
 * A round piece as the tape meets it: the surface its model draws all the way
 * round, as bands up its height. Each band is a line of points, [share of the
 * piece's height from the floor, share of its top's radius], from the bottom
 * up; between bands nothing is drawn all round (legs, a café table's spider
 * base), and a click there goes on past. Each band's upper end is a level
 * face, as a top or a foot is. Read from the models in crafted-tables.ts and
 * crafted-poseur.ts, and held to them by a case that slices their parts.
 * The tape adds the pick box's 2.5 cm round each radius and above the top
 * (lib/measure-pick.ts).
 */
export type RoundDrawnProfile = readonly (readonly (readonly [number, number])[])[];

/** A cloth or cover that falls to the floor, straight, at the top's radius. */
const CLOTH_TO_THE_FLOOR: RoundDrawnProfile = [[[0, 1], [1, 1]]];

/**
 * A poseur's stretch cover between its legs (crafted-poseur.ts), where it is
 * drawn in closest: from its arched hem in to the waist, 0.42 of the radius at
 * 0.59 of the height, then out under the top to its rolled edge. Along each
 * leg it flares further, to the foot; that much more a click there sees past.
 */
const STRETCH_COVER: RoundDrawnProfile = [[
  [0.037, 0.608], [0.314, 0.484], [0.59, 0.42], [0.685, 0.446], [0.768, 0.505], [0.841, 0.587],
  [0.899, 0.689], [0.943, 0.81], [0.964, 0.96], [0.975, 1], [1, 1],
]];

const ROUND_DRAWN_PROFILES = {
  "round-table-6ft-white": CLOTH_TO_THE_FLOOR,
  "round-table-6ft-black": CLOTH_TO_THE_FLOOR,
  "cake-cutting-table": CLOTH_TO_THE_FLOOR,
  // The café cloth falls to its hem, 0.3 of the height. Below it stands the
  // spider base's column, 32 mm round on a 55 mm hub; its arms are not all round.
  "round-cafe-table-white": [[[0.101, 0.122], [0.135, 0.122], [0.155, 0.093], [0.176, 0.071], [0.3, 0.071]], [[0.3, 1], [1, 1]]],
  "poseur-table-white": STRETCH_COVER,
  "poseur-table-black": STRETCH_COVER,
  // A bare round's top, 18 mm of ply and its edge band, over folding legs.
  "round-table-6ft": [[[0.976, 1], [1, 1]]],
  // A bare poseur: its weighted foot, its chrome column and the cap under the
  // top, then its 25 mm top.
  "poseur-table": [
    [[0, 0.72], [0.017, 0.72], [0.029, 0.14], [0.038, 0.1], [0.957, 0.1], [0.965, 0.167], [0.976, 0.167]],
    [[0.976, 1], [1, 1]],
  ],
} as const satisfies Partial<Record<CraftedFurnitureSlug, RoundDrawnProfile>>;

const roundDrawnProfiles: Readonly<Record<string, RoundDrawnProfile>> = ROUND_DRAWN_PROFILES;

/** Whether this slug's round model says what it draws all the way round. */
export function hasRoundDrawnProfile(slug: string): boolean {
  return Object.hasOwn(roundDrawnProfiles, slug);
}

/**
 * What a round piece draws all the way round; a round piece not listed is
 * taken as drawn to the floor at its top's radius, as its pick box is.
 */
export function roundDrawnProfile(slug: string): RoundDrawnProfile {
  return roundDrawnProfiles[slug] ?? CLOTH_TO_THE_FLOOR;
}

/**
 * The folder of the current crafted previews. Files under a versioned
 * folder are served immutable (vercel.json), so a redesign that changes how
 * a piece looks re-renders the previews into a new folder.
 */
export const CRAFTED_PREVIEW_VERSION = "crafted-v4";
