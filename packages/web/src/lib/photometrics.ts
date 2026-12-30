// ---------------------------------------------------------------------------
// Fixture taxonomy
// ---------------------------------------------------------------------------

/**
 * Beam-quality / product family. Mobility (fixed vs moving-head) and deployment
 * role (e.g. uplighter) are modelled separately, because users mix those
 * concepts in speech ("moving-head wash", "PAR uplighter").
 */
export const LIGHTING_FIXTURE_FAMILIES = [
  "profile", // ellipsoidal: hard edge, shutters, gobos — keys, specials
  "spot", // hard-edged round beam, gobo/effects
  "wash", // broad soft-edged field
  "fresnel", // soft-edged variable zoom
  "par", // punchy beam / colour / architectural
  "beam-hybrid", // tight high-intensity effects / hybrid beam-spot-wash
  "batten-strip", // linear wash / cyc / pixel bar
  "blinder-strobe", // burst / audience wash
] as const;
export type LightingFixtureFamily = (typeof LIGHTING_FIXTURE_FAMILIES)[number];
