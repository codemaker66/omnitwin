import type { CatalogueItem } from "../lib/catalogue.js";
import { CraftedFurniture } from "./meshes/crafted/CraftedFurniture.js";
import { isCraftedFurnitureSlug } from "../lib/crafted-furniture.js";
import { normalizeFurnitureScale } from "../lib/furniture-scale.js";
import { isTableDressingApplicatorSlug } from "../lib/table-dressing.js";

// ---------------------------------------------------------------------------
// FurnitureProxy — draws a catalogue piece as its crafted model
// ---------------------------------------------------------------------------

interface FurnitureProxyProps {
  /** Catalogue item defining dimensions and colour. */
  readonly item: CatalogueItem;
  /** Position in render space [x, y, z]. Y=0 is floor level. */
  readonly position: readonly [number, number, number];
  /** Rotation around Y axis in radians. */
  readonly rotationY?: number;
  /** Override opacity (0–1). Defaults to 1. */
  readonly opacity?: number;
  /** Override colour (e.g. green/red for placement ghost). */
  readonly colorOverride?: string;
  /** Mesh name for raycasting identification. */
  readonly name?: string;
  /** Uniform editor-authored presentation scale. */
  readonly scale?: number;
}

export function normalizedFurniturePresentationScale(scale: number | undefined): number {
  return normalizeFurnitureScale(scale);
}

/** Draws a catalogue item: its crafted model, or an empty group for a table dressing. */
export function FurnitureProxy({
  item,
  position,
  rotationY = 0,
  opacity = 1,
  colorOverride,
  name,
  scale,
}: FurnitureProxyProps): React.ReactElement {
  return (
    <group
      name={name}
      position={[position[0], position[1], position[2]]}
      rotation={[0, rotationY, 0]}
      scale={normalizedFurniturePresentationScale(scale)}
    >
      {resolveFurnitureMeshKind(item) === "crafted"
        ? <CraftedFurniture item={item} opacity={opacity} colorOverride={colorOverride} />
        : null}
    </group>
  );
}

/** How a catalogue item is drawn: a table dressing draws nothing of its own. */
export type FurnitureMeshKind = "applicator" | "crafted";

/**
 * Pure dispatch: catalogue item → how it is drawn; null, and so nothing, for a
 * slug that is neither, which FurnitureProxy.test.ts keeps out of the catalogue.
 *
 * Split out of the component so the routing can be asserted against the real
 * CANONICAL_ASSETS list without mounting R3F. Dispatch keys off `slug` — the
 * stable developer identifier — because `id` is a deterministic UUID v5 and
 * comparing it to a kebab-case literal silently never matches.
 */
export function resolveFurnitureMeshKind(item: Pick<CatalogueItem, "slug">): FurnitureMeshKind | null {
  if (isTableDressingApplicatorSlug(item.slug)) return "applicator";
  // Crafted models replace the supplied GLBs.
  return isCraftedFurnitureSlug(item.slug) ? "crafted" : null;
}

/**
 * Resolve an imported furniture asset without allowing contextual catalogue
 * tools to escape their non-rendering role. Applicators stay geometry-free
 * even if future or malformed catalogue metadata supplies a mesh URL.
 */
export function standaloneFurnitureMeshUrl(
  item: Pick<CatalogueItem, "slug" | "meshUrl">,
): string | null {
  const kind = resolveFurnitureMeshKind(item);
  // Crafted models draw in code; applicators draw nothing.
  return kind === "applicator" || kind === "crafted" ? null : item.meshUrl;
}
