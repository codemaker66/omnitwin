import type { HallkeeperFloorPlan } from "@omnitwin/types";
import { projectHallkeeperFloorPlan, type PlanViewport } from "./hallkeeper-floor-plan.js";

/** The words drawn above the plan. The hallkeeper sheet keeps its own default. */
export interface FloorPlanDrawingOptions {
  readonly heading?: string;
  /** The number of each table that has one, by its piece's id. */
  readonly tableNumbers?: ReadonlyMap<string, number>;
}

/** A vector drawing of frozen catalogue footprints, not a captured room image. */
export function renderHallkeeperFloorPlan(
  doc: PDFKit.PDFDocument,
  plan: HallkeeperFloorPlan,
  box: PlanViewport,
  options: FloorPlanDrawingOptions = {},
): void {
  const drawing = projectHallkeeperFloorPlan(plan, { x: box.x + 16, y: box.y + 24, width: box.width - 32, height: box.height - 52 });
  const line = (points: readonly { readonly x: number; readonly y: number }[]) => {
    for (const [index, point] of points.entries()) {
      if (index === 0) doc.moveTo(point.x, point.y);
      else doc.lineTo(point.x, point.y);
    }
    doc.closePath();
  };
  doc.save();
  doc.rect(box.x, box.y, box.width, box.height).lineWidth(0.5).strokeColor("#dddddd").stroke();
  doc.font("Helvetica-Bold").fontSize(8).fillColor("#333333");
  doc.text(options.heading ?? "FLOOR PLAN · CATALOGUE FOOTPRINTS", box.x + 10, box.y + 8, { width: box.width - 20, height: 11 });
  line(drawing.outline);
  doc.lineWidth(0.8).fillAndStroke("#faf9f6", "#777777");
  // Source ordering is stable. Individual chairs remain independent of tables.
  // Staging and floor panels first, as on the hallkeeper's sheet: every fill is
  // solid, so one painted after a table or chair standing on it would hide it.
  const pieces = [...drawing.objects].sort((a, b) => Number(b.object.category === "stage") - Number(a.object.category === "stage"));
  for (const item of pieces) {
    doc.save();
    const fill = item.object.category === "chair" ? "#ffffff" : "#ece6d7";
    doc.lineWidth(item.object.category === "chair" ? 0.35 : 0.6);
    if (item.object.collisionType === "cylinder") {
      doc.rotate(-item.object.rotationY * 180 / Math.PI, { origin: [item.center.x, item.center.y] });
      doc.ellipse(item.center.x, item.center.y, item.width / 2, item.depth / 2);
    } else {
      line(item.corners);
    }
    doc.fillAndStroke(fill, "#555555");
    doc.restore();
  }
  // Each number in the middle of its own table, level with the page however the table is turned, and after every piece:
  // a chair or a lamp that is drawn later would hide it.
  doc.font("Helvetica-Bold").fillColor("#1b3a2f");
  for (const { object, center, width, depth } of drawing.objects) {
    const number = options.tableNumbers?.get(object.objectId);
    if (number === undefined) continue;
    const size = Math.min(10, Math.max(5, Math.min(width, depth) * 0.5));
    doc.fontSize(size);
    // A digit is as tall as 0.71 of its size, and pdfkit sets a line by its top.
    doc.text(String(number), center.x - doc.widthOfString(String(number)) / 2, center.y - size * 0.355, { lineBreak: false });
  }
  const tableCount = plan.objects.filter((object) => object.category === "table").length;
  const chairCount = plan.objects.filter((object) => object.category === "chair").length;
  const otherCount = plan.objects.length - tableCount - chairCount;
  doc.font("Helvetica").fontSize(7).fillColor("#555555");
  const counted = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`;
  doc.text(`${counted(tableCount, "table", "tables")} · ${counted(chairCount, "chair", "chairs")}${otherCount > 0 ? ` · ${counted(otherCount, "other object", "other objects")}` : ""}`, box.x + 10, box.y + box.height - 20, { width: box.width / 2, height: 10 });
  // A hallkeeper reads a plan, not an axis convention. "+X right, +Z down"
  // is the renderer's vocabulary and means nothing on a printed sheet.
  doc.text("Plan drawn looking down on the room", box.x + 10, box.y + box.height - 10, { width: box.width / 2, height: 9 });
  // A measured scale bar stays meaningful even if the printed page is resized.
  const maxBarMetres = 90 / drawing.pointsPerMetre;
  const magnitude = 10 ** Math.floor(Math.log10(maxBarMetres));
  const barMetres = ([5, 2, 1].find((step) => step * magnitude <= maxBarMetres) ?? 1) * magnitude;
  const barWidth = barMetres * drawing.pointsPerMetre;
  const barX = box.x + box.width - 12 - barWidth;
  const barY = box.y + box.height - 11;
  doc.moveTo(barX, barY - 3).lineTo(barX, barY + 3)
    .moveTo(barX, barY).lineTo(barX + barWidth, barY)
    .moveTo(barX + barWidth, barY - 3).lineTo(barX + barWidth, barY + 3)
    .lineWidth(0.6).strokeColor("#555555").stroke();
  doc.text(`${String(barMetres)} m`, barX, barY - 12, { width: barWidth, height: 9, align: "center" });
  doc.restore();
}
