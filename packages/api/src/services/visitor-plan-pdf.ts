import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  assetDisplayName, planTableNumber, planViewStandingLine, VISITOR_PLAN_PROVENANCE, type HallkeeperFloorPlan, type PlanViewStanding,
} from "@omnitwin/types";
import { DINING_TABLE_ASSET_IDS } from "@omnitwin/types/plan-projection";
import { assetDefinitions, configurations, placedObjects, spaces, users, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { planDocuments } from "../db/plan-schema.js";
import { canManageVenue } from "../utils/query.js";
import { buildHallkeeperFloorPlan, type FloorPlanAsset } from "./hallkeeper-floor-plan.js";
import { renderHallkeeperFloorPlan } from "./hallkeeper-floor-plan-pdf.js";
import { planSavedAt, storedPlanFormat } from "./plan-access.js";
import { faceFor, isSetWhole, registerSheetFonts, type SheetFace } from "./sheet-pdf/fonts.js";

// ---------------------------------------------------------------------------
// A visitor's plan as a PDF (fix-first item 11, 16 Oct 2026 brief).
//
// An organiser who has no account draws a layout in the public planner and
// needs to show it to someone: a partner, a boss, a parent. This renders that
// layout to one A4 page they can send however they like.
//
// What it carries, and what it deliberately does not:
//   * the room, the venue, the vector plan with a measured scale bar, and a
//     count of what is placed, by the name the planner shows (a maker's
//     model reference such as "Burgess Turini 18/3" reads as the planner's
//     plain name; assetDisplayName in @omnitwin/types);
//   * each table's number, as whoever draws the plan reads it (tableNumbersOf),
//     and no other word that stands on a piece: a name that somebody has given
//     a table may be a guest's;
//   * who drew it and whether the venue approved it ("Drawn by a visitor; not
//     reviewed by the venue.", planViewStandingLine) and when the plan last changed, so nobody mistakes it for the venue's own drawing;
//   * NO prices, NO capacity verdicts and NO configuration id, short code or
//     planner URL. The planner's address is the edit capability of an
//     anonymous plan (public-configs.ts), so a page meant for someone else
//     must never carry it.
//
// The reader is shown a way forward instead of a price: the venue's events
// team confirms prices, availability and what the room can hold.
// ---------------------------------------------------------------------------

/** The provenance line every visitor plan carries, in the venue's words. The
 *  view-only page shows the same line, so it lives with that contract. */
export { VISITOR_PLAN_PROVENANCE };

/** The planner's default name for a guest plan; it says nothing to a reader. */
const DEFAULT_PLAN_NAME = "Untitled Layout";

export interface VisitorPlan {
  readonly venueName: string;
  readonly venueAddress: string;
  readonly timezone: string;
  readonly roomName: string;
  /** The plan's own name, or null when it still carries the planner default. */
  readonly planName: string | null;
  readonly standing: PlanViewStanding;
  readonly lastChangedAt: Date;
  readonly floorPlan: HallkeeperFloorPlan;
  /** The number of each table that has one, by its piece's id. */
  readonly tableNumbers: ReadonlyMap<string, number>;
}

/** What reads a plan: the database, or a transaction that already holds it. */
type Reads = Pick<Database, "select">;

/** A piece's row, as far as a table's number goes: what stands on it and nothing else of its details. */
export interface NumberedRow {
  readonly id: string;
  readonly assetDefinitionId: string;
  readonly sortOrder: number;
  readonly label: string | null;
  /** The piece that this one is stacked on. A table in a stack has no number of its own. */
  readonly stackBaseId: string | null;
}

/**
 * The numbers that whoever draws the plan sees on its tables. The Studio planner numbers the dining tables from 1 in the
 * plan's own order, and its rows keep that order (projectPlanDocument in @omnitwin/types). The older planner has a number
 * on a table only where it has written "Table 4" on it.
 */
export function tableNumbersOf(rows: readonly NumberedRow[], format: 1 | 2): ReadonlyMap<string, number> {
  if (format === 2) {
    const tables = rows.filter((row) => row.stackBaseId === null && DINING_TABLE_ASSET_IDS.has(row.assetDefinitionId))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    return new Map(tables.map((row, index) => [row.id, index + 1]));
  }
  return new Map(rows.flatMap((row) => {
    const number = planTableNumber(row.label);
    return number === null ? [] : [[row.id, number] as const];
  }));
}

export interface VisitorPlanItem {
  readonly name: string;
  readonly category: string;
  readonly count: number;
}

/**
 * Load an anonymous public-preview plan for its PDF.
 *
 * The read rule is exactly the anonymous GET's: a live public-preview
 * configuration. A claimed (private) plan, a deleted one, or one whose room
 * or venue has gone answers null, which the route turns into a 404 that
 * reveals nothing about which of those it was. The room must belong to the
 * configuration's own venue.
 */
export async function loadVisitorPlan(db: Reads, configId: string): Promise<VisitorPlan | null> {
  return loadShownPlan(db, configId, "visitors only");
}

/**
 * The same plan for whoever holds one of its working links, or is making one: whether it is nobody's, somebody's or the
 * venue's own. That a caller may see it is settled before this is asked, by the link itself or by canShare
 * (services/plan-access.ts). Null for a plan, a room or a venue that is gone.
 */
export async function loadSharedPlan(db: Reads, configId: string): Promise<VisitorPlan | null> {
  return loadShownPlan(db, configId, "any");
}

/** Who drew the plan and whether the venue stands behind it, and nothing of what passes between the two. */
function standingOf(plan: {
  readonly reviewStatus: string; readonly approvedAt: Date | null; readonly isPublicPreview: boolean; readonly venueId: string;
  readonly ownerId: string | null; readonly ownerRole: string | null; readonly ownerVenueId: string | null;
}): PlanViewStanding {
  if (plan.reviewStatus === "approved") return { kind: "approved", approvedAt: plan.approvedAt?.toISOString() ?? null };
  const drawnBy = (kind: PlanViewStanding["kind"]): PlanViewStanding => ({ kind, approvedAt: null });
  if (plan.reviewStatus === "archived") return drawnBy("put-away");
  if (plan.isPublicPreview) return drawnBy(plan.reviewStatus === "draft" ? "visitor" : "organiser");
  const byTheVenue = plan.ownerId === null || (plan.ownerRole !== null
    && canManageVenue({ role: plan.ownerRole, venueId: plan.ownerVenueId, platformRole: "none" }, plan.venueId));
  return drawnBy(byTheVenue ? "venue" : "organiser");
}

async function loadShownPlan(db: Reads, configId: string, whose: "visitors only" | "any"): Promise<VisitorPlan | null> {
  const [config] = await db.select({
    name: configurations.name,
    spaceId: configurations.spaceId,
    venueId: configurations.venueId,
    updatedAt: configurations.updatedAt,
    planFormat: configurations.planFormat,
    documentSavedAt: planDocuments.updatedAt,
    reviewStatus: configurations.reviewStatus,
    approvedAt: configurations.approvedAt,
    isPublicPreview: configurations.isPublicPreview,
    ownerId: configurations.userId,
    ownerRole: users.role,
    ownerVenueId: users.venueId,
  })
    .from(configurations)
    .leftJoin(users, eq(users.id, configurations.userId))
    .leftJoin(planDocuments, eq(planDocuments.configurationId, configurations.id))
    .where(and(
      eq(configurations.id, configId),
      whose === "any" ? undefined : eq(configurations.isPublicPreview, true),
      isNull(configurations.deletedAt),
    ))
    .limit(1);
  if (config === undefined) return null;

  const [space] = await db.select({ name: spaces.name, floorPlanOutline: spaces.floorPlanOutline })
    .from(spaces)
    .where(and(
      eq(spaces.id, config.spaceId),
      eq(spaces.venueId, config.venueId),
      isNull(spaces.deletedAt),
    ))
    .limit(1);
  const [venue] = await db.select({ name: venues.name, address: venues.address, timezone: venues.timezone })
    .from(venues)
    .where(and(eq(venues.id, config.venueId), isNull(venues.deletedAt)))
    .limit(1);
  if (space === undefined || venue === undefined) return null;

  const objects = await db.select({
    id: placedObjects.id,
    assetDefinitionId: placedObjects.assetDefinitionId,
    positionX: placedObjects.positionX,
    positionZ: placedObjects.positionZ,
    rotationY: placedObjects.rotationY,
    scale: placedObjects.scale,
    sortOrder: placedObjects.sortOrder,
    // These two and no more of a piece's details: the note beside them is the venue's to read.
    label: sql<string | null>`${placedObjects.metadata} ->> 'displayLabel'`,
    stackBaseId: sql<string | null>`${placedObjects.metadata} ->> 'stackBaseId'`,
  })
    .from(placedObjects)
    .where(eq(placedObjects.configurationId, configId));

  const assetIds = [...new Set(objects.map((object) => object.assetDefinitionId))];
  const assets = new Map<string, FloorPlanAsset>();
  if (assetIds.length > 0) {
    const rows = await db.select({
      id: assetDefinitions.id,
      name: assetDefinitions.name,
      category: assetDefinitions.category,
      widthM: assetDefinitions.widthM,
      depthM: assetDefinitions.depthM,
      collisionType: assetDefinitions.collisionType,
    })
      .from(assetDefinitions)
      .where(inArray(assetDefinitions.id, assetIds));
    // A reader sees what the organiser saw in the planner, not the stock
    // identity the venue's inventory and hallkeeper sheet keep.
    for (const row of rows) assets.set(row.id, { ...row, name: assetDisplayName(row.id, row.name) });
  }

  const trimmedName = config.name.trim();
  return {
    venueName: venue.name,
    venueAddress: venue.address,
    timezone: venue.timezone,
    roomName: space.name,
    planName: trimmedName === "" || trimmedName === DEFAULT_PLAN_NAME || trimmedName === space.name ? null : trimmedName,
    standing: standingOf(config),
    // When it was last saved, and not when its review last moved: that is between its planner and the venue.
    lastChangedAt: new Date(planSavedAt({ ...config, planFormat: storedPlanFormat(config.planFormat) })),
    floorPlan: buildHallkeeperFloorPlan(space.floorPlanOutline, objects, assets),
    tableNumbers: tableNumbersOf(objects, storedPlanFormat(config.planFormat)),
  };
}

const CATEGORY_ORDER = ["table", "chair", "stage", "lectern", "barrier", "decor", "av", "lighting", "other"];

/** What is on the plan, counted by catalogue name: tables first, then chairs. */
export function summariseVisitorPlanItems(plan: HallkeeperFloorPlan): readonly VisitorPlanItem[] {
  const byName = new Map<string, { category: string; count: number }>();
  for (const object of plan.objects) {
    const entry = byName.get(object.name);
    if (entry === undefined) byName.set(object.name, { category: object.category, count: 1 });
    else entry.count += 1;
  }
  const rank = (category: string): number => {
    const index = CATEGORY_ORDER.indexOf(category);
    return index === -1 ? CATEGORY_ORDER.length : index;
  };
  return [...byName.entries()]
    .map(([name, entry]) => ({ name, category: entry.category, count: entry.count }))
    .sort((a, b) => rank(a.category) - rank(b.category) || a.name.localeCompare(b.name, "en-GB"));
}

/** "17 October 2026, 14:02" in the venue's own clock. */
export function formatVisitorPlanTime(at: Date, timeZone: string): string {
  const format = (zone: string): string => {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone, day: "numeric", month: "long", year: "numeric",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(at);
    const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? "";
    return `${part("day")} ${part("month")} ${part("year")}, ${part("hour")}:${part("minute")}`;
  };
  try {
    return format(timeZone);
  } catch {
    // An unknown zone name must not hide when the plan changed; say which clock.
    return `${format("UTC")} UTC`;
  }
}

/** "17 October 2026": a moment as a day in the venue's own clock. */
export function formatVisitorPlanDay(at: Date, timeZone: string): string {
  return formatVisitorPlanTime(at, timeZone).split(",")[0] ?? "";
}

/** A plain filename a phone's share sheet shows as it is: "Grand Hall plan.pdf". */
export function visitorPlanFilename(roomName: string): string {
  const safe = roomName.replace(/[^A-Za-z0-9 -]/gu, "").replace(/\s+/gu, " ").trim();
  return `${safe === "" ? "Room" : safe} plan.pdf`;
}

// House register on white paper (packages/web/src/styles/house-tokens.css):
// forest is the ink, forest-soft the secondary text, copper-ink the small
// label colour and rule the hairline. All read on a mono laser printer.
const FOREST = "#1B3A2F";
const FOREST_SOFT = "#4C6055";
const COPPER_INK = "#7E4620";
const RULE = "#BFC4B2";

const A4_W = 595.28;
const A4_H = 841.89;
const MARGIN = 48;
const CONTENT_W = A4_W - MARGIN * 2;
const FOOTER_TOP = A4_H - MARGIN - 44;
const ROW_H = 17;

function planBoxHeight(plan: HallkeeperFloorPlan): number {
  const xs = plan.outline.map((point) => point.x);
  const zs = plan.outline.map((point) => point.z);
  const aspect = (Math.max(...zs) - Math.min(...zs)) / (Math.max(...xs) - Math.min(...xs));
  // The drawing insets 16 pt either side and 52 pt top and bottom combined.
  return Math.min(400, Math.max(230, (CONTENT_W - 32) * aspect + 52));
}

// Names are printed as people write them. The letters built into every PDF
// reader are those of western Europe; a name with others in it ("Łukasz",
// "Ελένη") is set in the House faces, which travel inside the file.
const HOUSE_FACES = {
  "Times-Roman": "Newsreader-Regular", "Times-Italic": "Newsreader-Italic", Helvetica: "Inter-Regular", "Helvetica-Bold": "Inter-SemiBold",
} as const satisfies Readonly<Record<string, SheetFace>>;
type BuiltInFace = keyof typeof HOUSE_FACES;

/** What the built-in faces hold (WinAnsi). */
const BUILT_IN = /^[\u0020-\u007e\u00a0-\u00ff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/u;
/** Pictures among the letters, and what joins and colours them. No face here has any. */
const PICTURES = /(?![©®™])(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u{200D}|\u{20E3}|\u{FE0E}|\u{FE0F}|[\u{E0020}-\u{E007F}])/gu;
/** Every break and odd space but the one that holds two words together. */
const SPACES = /[^\S\u00a0]+/gu;

/** The name in one line of letters, without its pictures. */
const lettersOf = (name: string): string => name.normalize("NFC").replace(PICTURES, "").replace(SPACES, " ").trim();

/** Whether the sheet can show this name whole. */
const isShown = (name: string, face: BuiltInFace): boolean => BUILT_IN.test(name) || isSetWhole(name, HOUSE_FACES[face]);

/** The name as the sheet shows it, or what it is where no face holds it. */
function named(name: string, face: BuiltInFace, otherwise: string): string {
  const letters = lettersOf(name);
  return letters !== "" && isShown(letters, face) ? letters : otherwise;
}

/** The face for a text with somebody's words in it: the built-in one wherever that holds them. */
const setIn = (doc: PDFKit.PDFDocument, text: string, face: BuiltInFace): PDFKit.PDFDocument =>
  doc.font(BUILT_IN.test(text) ? face : faceFor(text, HOUSE_FACES[face]));

function label(doc: PDFKit.PDFDocument, text: string, y: number): void {
  const letters = text.toUpperCase();
  setIn(doc, letters, "Helvetica-Bold").fontSize(8).fillColor(COPPER_INK)
    .text(letters, MARGIN, y, { width: CONTENT_W, height: 11, ellipsis: true, characterSpacing: 1.1 });
}

/** Render the visitor plan to a one-page A4 PDF (more pages only for long lists). */
export async function generateVisitorPlanPdf(plan: VisitorPlan): Promise<Buffer> {
  const PDFDocument = (await import("pdfkit")).default;
  const standing = planViewStandingLine(plan.standing, (at) => formatVisitorPlanDay(new Date(at), plan.timezone));
  const roomName = named(plan.roomName, "Times-Roman", "The room");
  const planName = plan.planName === null ? "" : lettersOf(plan.planName);
  const venueName = named(plan.venueName, "Helvetica", "");
  const whereItIs = [venueName, named(plan.venueAddress, "Helvetica", "")].filter((part) => part !== "").join(", ");

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new PDFDocument({
      size: [A4_W, A4_H],
      margin: MARGIN,
      bufferPages: true,
      info: {
        Title: `${plan.roomName} plan`,
        Subject: `${plan.roomName}, ${plan.venueName}. ${standing}`,
        Creator: "Venviewer",
      },
    });
    doc.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    doc.on("end", () => { resolve(Buffer.concat(chunks)); });
    doc.on("error", reject);

    try {
      registerSheetFonts(doc);
      // A forest band marks the top edge, as on the venue's own papers.
      doc.rect(0, 0, A4_W, 6).fill(FOREST);

      label(doc, venueName === "" ? "The venue" : venueName, MARGIN);
      setIn(doc, roomName, "Times-Roman").fontSize(30).fillColor(FOREST)
        .text(roomName, MARGIN, MARGIN + 14, { width: CONTENT_W, height: 72, ellipsis: true });
      let y = doc.y + 2;
      if (planName !== "" && isShown(planName, "Times-Italic")) {
        setIn(doc, planName, "Times-Italic").fontSize(14).fillColor(FOREST_SOFT)
          .text(planName, MARGIN, y, { width: CONTENT_W, height: 36, ellipsis: true });
        y = doc.y + 2;
      } else if (planName !== "") {
        doc.font("Helvetica").fontSize(9).fillColor(FOREST_SOFT)
          .text("This plan has a name in letters that this PDF cannot show.", MARGIN, y + 2, { width: CONTENT_W, lineBreak: false });
        y += 16;
      }

      // Provenance before anything else: who drew it, and when it last changed.
      y += 10;
      const provenanceH = 44;
      doc.rect(MARGIN, y, CONTENT_W, provenanceH).lineWidth(0.6).strokeColor(RULE).stroke();
      doc.rect(MARGIN, y, 3, provenanceH).fill(FOREST);
      doc.font("Helvetica-Bold").fontSize(11).fillColor(FOREST)
        .text(standing, MARGIN + 14, y + 9, { width: CONTENT_W - 24, lineBreak: false });
      doc.font("Helvetica").fontSize(9).fillColor(FOREST_SOFT)
        .text(`Last changed ${formatVisitorPlanTime(plan.lastChangedAt, plan.timezone)}.`, MARGIN + 14, y + 26, { width: CONTENT_W - 24, lineBreak: false });
      y += provenanceH + 16;

      const boxH = planBoxHeight(plan.floorPlan);
      renderHallkeeperFloorPlan(doc, plan.floorPlan, { x: MARGIN, y, width: CONTENT_W, height: boxH }, {
        heading: "PLAN · DRAWN TO SCALE FROM CATALOGUE SIZES",
        tableNumbers: plan.tableNumbers,
      });
      y += boxH + 22;

      const items = summariseVisitorPlanItems(plan.floorPlan);
      label(doc, "On the plan", y);
      y += 16;
      if (items.length === 0) {
        doc.font("Helvetica").fontSize(10).fillColor(FOREST_SOFT)
          .text("No furniture placed yet.", MARGIN, y, { width: CONTENT_W, lineBreak: false });
      }
      // Two columns, read down then across; a long list continues overleaf.
      const columnW = (CONTENT_W - 24) / 2;
      let column = 0;
      let columnTop = y;
      for (const item of items) {
        if (y + ROW_H > FOOTER_TOP - 8) {
          if (column === 0) {
            column = 1;
            y = columnTop;
          } else {
            doc.addPage();
            doc.rect(0, 0, A4_W, 6).fill(FOREST);
            label(doc, "On the plan, continued", MARGIN);
            column = 0;
            columnTop = MARGIN + 18;
            y = columnTop;
          }
        }
        const x = MARGIN + column * (columnW + 24);
        doc.font("Helvetica-Bold").fontSize(10).fillColor(FOREST)
          .text(String(item.count), x, y, { width: 30, align: "right", lineBreak: false });
        const name = named(item.name, "Helvetica", "Furniture named in other letters");
        setIn(doc, name, "Helvetica").fontSize(10).fillColor(FOREST)
          .text(name, x + 40, y, { width: columnW - 40, height: 12, ellipsis: true });
        doc.moveTo(x, y + ROW_H - 4).lineTo(x + columnW, y + ROW_H - 4).lineWidth(0.4).strokeColor(RULE).stroke();
        y += ROW_H;
      }

      // Footer on every page: the way forward, and where the venue is.
      const range = doc.bufferedPageRange();
      for (let index = range.start; index < range.start + range.count; index += 1) {
        doc.switchToPage(index);
        doc.moveTo(MARGIN, FOOTER_TOP).lineTo(A4_W - MARGIN, FOOTER_TOP).lineWidth(0.5).strokeColor(RULE).stroke();
        const prices = `Prices, availability and what the room can hold are confirmed by the ${venueName === "" ? "venue’s" : venueName} events team when an enquiry is made.`;
        setIn(doc, prices, "Helvetica").fontSize(8.5).fillColor(FOREST_SOFT)
          .text(
            prices, MARGIN, FOOTER_TOP + 8, { width: CONTENT_W, height: 22, ellipsis: true },
          );
        const pageNote = range.count > 1 ? `   ·   Page ${String(index - range.start + 1)} of ${String(range.count)}` : "";
        const where = `${whereItIs}${pageNote}`;
        setIn(doc, where, "Helvetica").text(where, MARGIN, FOOTER_TOP + 32, {
          width: CONTENT_W, height: 11, ellipsis: true,
        });
      }
      doc.end();
    } catch (error) {
      reject(error instanceof Error ? error : new Error("The visitor plan PDF could not be drawn."));
    }
  });
}
