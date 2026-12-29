import type { CatalogueItem } from "../lib/catalogue.js";
import { RoundTableMesh } from "./meshes/RoundTableMesh.js";
import { TrestleTableMesh } from "./meshes/TrestleTableMesh.js";
import { PlatformMesh } from "./meshes/PlatformMesh.js";
import { ProjectorScreenMesh } from "./meshes/ProjectorScreenMesh.js";
import { ProjectorMesh } from "./meshes/ProjectorMesh.js";
import { LaptopMesh } from "./meshes/LaptopMesh.js";
import { MicrophoneMesh } from "./meshes/MicrophoneMesh.js";
import { MicStandMesh } from "./meshes/MicStandMesh.js";
import { LecternMesh } from "./meshes/LecternMesh.js";
import { PoseurTableMesh } from "./meshes/PoseurTableMesh.js";
import { CraftedFurniture } from "./meshes/crafted/CraftedFurniture.js";
import { isCraftedFurnitureSlug } from "../lib/crafted-furniture.js";
import { normalizeFurnitureScale } from "../lib/furniture-scale.js";
import { isTableDressingApplicatorSlug } from "../lib/table-dressing.js";

// ---------------------------------------------------------------------------
// FurnitureProxy — routes to the correct mesh component per item type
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

/** Renders the correct mesh component for a catalogue item. */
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
      {renderMesh(item, opacity, colorOverride)}
    </group>
  );
}

/** Which mesh component a catalogue item resolves to. */
export type FurnitureMeshKind =
  | "applicator"
  | "crafted"
  | "poseur-table"
  | "round-table"
  | "trestle-table"
  | "platform"
  | "projector-screen"
  | "laptop"
  | "microphone"
  | "mic-stand"
  | "projector"
  | "lectern";

/**
 * Pure dispatch table: catalogue item → mesh component.
 *
 * Split out of `renderMesh` so the routing can be asserted against the real
 * CANONICAL_ASSETS list without mounting R3F. Dispatch keys off `slug` — the
 * stable developer identifier — because `id` is a deterministic UUID v5 and
 * comparing it to a kebab-case literal silently never matches.
 */
export function resolveFurnitureMeshKind(
  item: Pick<CatalogueItem, "slug" | "category" | "tableShape">,
): FurnitureMeshKind {
  if (isTableDressingApplicatorSlug(item.slug)) return "applicator";
  // Crafted models replace the supplied GLBs.
  if (isCraftedFurnitureSlug(item.slug)) return "crafted";

  switch (item.category) {
    case "table":
      if (item.slug.startsWith("poseur-table")) return "poseur-table";
      return item.tableShape === "round" ? "round-table" : "trestle-table";
    case "stage":
      return "platform";
    case "av":
      switch (item.slug) {
        case "projector-screen":
          return "projector-screen";
        case "laptop":
          return "laptop";
        case "microphone":
        case "handheld-microphone":
        case "lapel-microphone":
          return "microphone";
        case "mic-stand":
          return "mic-stand";
        // A flat panel on a stand reads as a screen, not a projector body.
        case "hisense-television":
          return "projector-screen";
        default:
          return "projector";
      }
    case "lectern":
      return "lectern";
    default:
      return "platform";
  }
}

/**
 * Resolve an imported furniture asset without allowing contextual catalogue
 * tools to escape their non-rendering role. Applicators stay geometry-free
 * even if future or malformed catalogue metadata supplies a mesh URL.
 */
export function standaloneFurnitureMeshUrl(
  item: Pick<CatalogueItem, "slug" | "category" | "tableShape" | "meshUrl">,
): string | null {
  const kind = resolveFurnitureMeshKind(item);
  // Crafted models draw in code; applicators draw nothing.
  return kind === "applicator" || kind === "crafted" ? null : item.meshUrl;
}

function renderMesh(
  item: CatalogueItem,
  opacity: number,
  colorOverride: string | undefined,
): React.ReactElement | null {
  switch (resolveFurnitureMeshKind(item)) {
    case "applicator":
      // Contextual catalogue tools have no standalone physical geometry. An
      // empty FurnitureProxy group deliberately keeps the component contract
      // stable while preventing corrupt/legacy rows from becoming platforms.
      return null;
    case "crafted":
      return <CraftedFurniture item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "poseur-table":
      return <PoseurTableMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "round-table":
      return <RoundTableMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "trestle-table":
      return <TrestleTableMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "platform":
      return <PlatformMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "projector-screen":
      return <ProjectorScreenMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "laptop":
      return <LaptopMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "microphone":
      return <MicrophoneMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "mic-stand":
      return <MicStandMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "projector":
      return <ProjectorMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
    case "lectern":
      return <LecternMesh item={item} opacity={opacity} colorOverride={colorOverride} />;
  }
}
