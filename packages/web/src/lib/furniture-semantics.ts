import {
  canApplyTableLinenToItem,
  intrinsicTableLinenStyle,
  isDiningTableItem,
  isPoseurTableItem,
  type FurnitureCategory,
  type IntrinsicTableLinenStyle,
  type TableLinenStyle,
} from "@omnitwin/types";

// Which tables take linen and which are dined at is a rule of the shared types
// (table-dressing.ts): the setup sheet says what a table is dressed with by it.
export { canApplyTableLinenToItem, intrinsicTableLinenStyle, isDiningTableItem, isPoseurTableItem };
export type { IntrinsicTableLinenStyle, TableLinenStyle };

/**
 * The small catalogue surface needed to classify a furniture item's planning
 * role. Keeping this structural lets the canonical asset and web catalogue
 * representations share one semantic rule.
 */
export interface FurnitureSemanticSource {
  readonly category: FurnitureCategory;
  readonly slug: string;
}

const TABLE_MOUNTABLE_AV_SLUGS: ReadonlySet<string> = new Set([
  "projector",
  "laptop",
  "microphone",
]);

/** AV items whose canonical planning role explicitly permits table placement. */
export function isTableMountableAvItem(item: FurnitureSemanticSource): boolean {
  return item.category === "av" && TABLE_MOUNTABLE_AV_SLUGS.has(item.slug);
}

/**
 * Passive freestanding AV equipment with a meaningful floor footprint.
 * A mic stand carries no implied microphone, power, or cable requirement.
 */
export function isPassiveFreestandingAvFloorItem(item: FurnitureSemanticSource): boolean {
  return item.category === "av" && item.slug === "mic-stand";
}

/** Imported floor fixtures that must remain obstacles even in category `other`. */
export function isFreestandingFloorEquipmentItem(item: FurnitureSemanticSource): boolean {
  return item.category === "other" && (item.slug === "room-divider" || item.slug === "servery-unit");
}

/**
 * Whether a candidate may rest on a placed furniture surface. Stages support
 * floor equipment and other stage units; tables support only assets whose
 * canonical role explicitly says they are table-mountable.
 */
export function canRestOnFurnitureSurface(
  candidate: FurnitureSemanticSource,
  surface: FurnitureSemanticSource,
): boolean {
  if (surface.category === "stage") return true;
  return surface.category === "table" && isTableMountableAvItem(candidate);
}

/** The persisted, optional overlay state carried by placed/editor objects. */
export interface TableLinenStateSource {
  readonly clothed: boolean;
  readonly clothStyle: TableLinenStyle | null;
}

/**
 * Resolve only scene-applied linen. Intrinsic variants deliberately return
 * null even if legacy metadata says `clothed`, preventing a duplicate mesh.
 */
export function appliedTableLinenStyle(
  item: FurnitureSemanticSource,
  state: TableLinenStateSource,
): TableLinenStyle | null {
  if (!canApplyTableLinenToItem(item) || !state.clothed) return null;
  return state.clothStyle === "white" ? "white" : "black";
}

/** The linen users and operational outputs should regard as physically real. */
export function effectiveTableLinenStyle(
  item: FurnitureSemanticSource,
  state: TableLinenStateSource,
): IntrinsicTableLinenStyle | null {
  return intrinsicTableLinenStyle(item) ?? appliedTableLinenStyle(item, state);
}
