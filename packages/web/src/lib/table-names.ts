import { planLabel, type PlateBox } from "@omnitwin/types";
import { NOTE_DIGITS_PX, type ChairNoteMark } from "./chair-note-marks.js";
import type { PlanPoint, ProjectedFootprint } from "./hallkeeper-frozen-plan.js";

/** Tried one after the other, in pixels: the size of the notes' numbers, and the least that can be read. */
const SIZES_PX = [NOTE_DIGITS_PX, 11] as const;
/** How wide a letter of Inter SemiBold is, a little more rather than less, and how tall a capital, in parts of the size. */
const letterWidth = (letter: string): number => (/[\sfijlrt.,'’()-]/u.test(letter) ? 0.38 : /[mwMW]/u.test(letter) ? 0.95 : /[\p{Lu}\d&]/u.test(letter) ? 0.7 : /[\p{Ll}]/u.test(letter) ? 0.62 : 1);
const CAPITAL = 0.73;

/** A table's own number or name in its middle. */
export interface TableName { readonly id: string; readonly says: string; readonly at: PlanPoint; readonly px: number; readonly box: PlateBox }

/**
 * What the tables are called, each on its table. One that has no room there is left out: beside its table it
 * would stand over a chair. So is one that a guest's number or its line covers.
 */
export function tableNames(plan: { readonly objects: readonly ProjectedFootprint[] }, scale: number, marks: readonly Pick<ChairNoteMark, "plate" | "line">[]): readonly TableName[] {
  const meets = (box: PlateBox, other: PlateBox): boolean => box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom;
  const around = (points: readonly PlanPoint[]): PlateBox => { const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y); return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }; };
  const taken = [...plan.objects.filter(({ object }) => object.category === "chair").map(({ corners }) => around(corners)), ...marks.flatMap(({ plate, line }) => [plate, around([line.from, line.to])])];
  return plan.objects.flatMap(({ object, center: at, width, depth }) => {
    const says = planLabel(object.label ?? "");
    if (object.category !== "table" || says === "") return [];
    const c = Math.cos(object.rotationY), s = Math.sin(object.rotationY), wide = Array.from(says).reduce((sum, letter) => sum + letterWidth(letter), 0);
    const found = SIZES_PX.map((px) => {
      const across = wide * px / 2 / scale, down = CAPITAL * px / 2 / scale;
      return { px, across, down, box: { left: at.x - across, top: at.y - down, right: at.x + across, bottom: at.y + down } };
    }).find(({ across, down, box }) => [down, -down].every((y) => object.collisionType === "cylinder" ? Math.hypot(across, y) <= Math.min(width, depth) / 2
      : Math.abs(c * across - s * y) <= width / 2 && Math.abs(s * across + c * y) <= depth / 2) && !taken.some((other) => meets(box, other)));
    return found === undefined ? [] : [{ id: object.objectId, says, at, px: found.px, box: found.box }];
  });
}
