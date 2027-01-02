import { describe, expect, it } from "vitest";
import type { HallkeeperFloorPlan } from "@omnitwin/types";
import {
  VISITOR_PLAN_PROVENANCE,
  formatVisitorPlanTime,
  generateVisitorPlanPdf,
  summariseVisitorPlanItems,
  tableNumbersOf,
  visitorPlanFilename,
  type NumberedRow,
  type VisitorPlan,
} from "../services/visitor-plan-pdf.js";
import { pdfPageContents, pdfPages as pdfLines } from "./helpers/pdf-text.js";
import { pdfPageTexts } from "./support/pdf-text.js";

// ---------------------------------------------------------------------------
// The visitor's plan PDF (fix-first item 11). These read PDFKit's real page
// content streams, the same way hallkeeper-pdf-v2.test.ts does, so they see
// exactly the words a recipient sees.
// ---------------------------------------------------------------------------

const pdfPages = pdfPageTexts;

const TABLE_ASSET = "22222222-2222-4222-8222-222222222201";
const CHAIR_ASSET = "22222222-2222-4222-8222-222222222202";
const OBJECT_PREFIX = "33333333-3333-4333-8333-3333333333";

function object(index: number, asset: "table" | "chair"): HallkeeperFloorPlan["objects"][number] {
  return {
    objectId: `${OBJECT_PREFIX}${String(index).padStart(2, "0")}`,
    assetDefinitionId: asset === "table" ? TABLE_ASSET : CHAIR_ASSET,
    name: asset === "table" ? "Round table 1.8 m" : "Banquet chair",
    category: asset,
    x: -6 + index * 0.4, z: asset === "table" ? -1 : 1.5,
    rotationY: 0, scale: 1,
    widthM: asset === "table" ? 1.8 : 0.45,
    depthM: asset === "table" ? 1.8 : 0.45,
    collisionType: asset === "table" ? "cylinder" : "box",
  };
}

const PLAN: VisitorPlan = {
  venueName: "Trades Hall Glasgow",
  venueAddress: "85 Glassford Street, Glasgow G1 1UH",
  timezone: "Europe/London",
  roomName: "Grand Hall",
  planName: null,
  standing: { kind: "visitor", approvedAt: null },
  // 13:02 UTC on 17 October 2026 is 14:02 in Glasgow (BST).
  lastChangedAt: new Date("2026-10-17T13:02:00.000Z"),
  floorPlan: {
    coordinateSpace: "real_m_v1",
    outline: [{ x: -10.5, z: -5 }, { x: 10.5, z: -5 }, { x: 10.5, z: 5 }, { x: -10.5, z: 5 }],
    objects: [object(0, "table"), object(1, "table"), object(2, "chair"), object(3, "chair"), object(4, "chair")],
  },
  tableNumbers: new Map(),
};

describe("visitor plan PDF", () => {
  it("is a real one-page PDF naming the room and the venue", async () => {
    const buf = await generateVisitorPlanPdf(PLAN);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
    const pages = pdfPages(buf);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain("Grand Hall");
    expect(pages[0]).toContain("TRADES HALL GLASGOW");
    expect(pages[0]).toContain("85 Glassford Street, Glasgow G1 1UH");
  });

  it.each([
    [{ kind: "organiser", approvedAt: null }, "Drawn by the organiser; not approved by the venue."],
    [{ kind: "venue", approvedAt: null }, "Drawn by the venue."],
    // Half past midnight in Glasgow on the 18th, and still the 17th in UTC.
    [{ kind: "approved", approvedAt: "2026-10-17T23:30:00.000Z" }, "Approved by the venue on 18 October 2026."],
    [{ kind: "approved", approvedAt: null }, "Approved by the venue."],
    [{ kind: "put-away", approvedAt: null }, "The venue has put this plan away."],
  ] as const)("says of a plan that is somebody's or the venue's how it stands: %j", async (standing, line) => {
    const pages = pdfPages(await generateVisitorPlanPdf({ ...PLAN, standing }));
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain(line);
    expect(pages[0]).not.toContain("Drawn by a visitor");
  });

  it("says who drew it and when it last changed, in the venue's clock", async () => {
    const text = pdfPages(await generateVisitorPlanPdf(PLAN)).join("\n");
    expect(text).toContain("Drawn by a visitor; not reviewed by the venue.");
    expect(VISITOR_PLAN_PROVENANCE).toBe("Drawn by a visitor; not reviewed by the venue.");
    expect(text).toContain("Last changed 17 October 2026, 14:02.");
  });

  it("counts what is on the plan by catalogue name, tables first", async () => {
    const text = pdfPages(await generateVisitorPlanPdf(PLAN)).join("\n");
    expect(text).toMatch(/2\nRound table 1\.8 m/u);
    expect(text).toMatch(/3\nBanquet chair/u);
    expect(summariseVisitorPlanItems(PLAN.floorPlan)).toEqual([
      { name: "Round table 1.8 m", category: "table", count: 2 },
      { name: "Banquet chair", category: "chair", count: 3 },
    ]);
  });

  it("shows no prices and offers the events team as the way to a price", async () => {
    const text = pdfPages(await generateVisitorPlanPdf(PLAN)).join("\n");
    expect(text).not.toMatch(/£|\bGBP\b|per cover|estimate/iu);
    expect(text).toContain("Prices, availability and what the room can hold are confirmed by the Trades Hall Glasgow events team");
  });

  it("carries no object or catalogue identifiers anywhere in the file", async () => {
    const buf = await generateVisitorPlanPdf(PLAN);
    const raw = buf.toString("latin1");
    const text = pdfPages(buf).join("\n");
    for (const id of [TABLE_ASSET, CHAIR_ASSET, ...PLAN.floorPlan.objects.map((o) => o.objectId)]) {
      expect(raw).not.toContain(id);
      expect(text).not.toContain(id);
    }
  });

  it("says plainly when nothing is placed yet", async () => {
    const text = pdfPages(await generateVisitorPlanPdf({
      ...PLAN, floorPlan: { ...PLAN.floorPlan, objects: [] },
    })).join("\n");
    expect(text).toContain("No furniture placed yet.");
  });

  it("names the plan when the organiser named it", async () => {
    const text = pdfPages(await generateVisitorPlanPdf({ ...PLAN, planName: "Morrison wedding" })).join("\n");
    expect(text).toContain("Morrison wedding");
  });

  describe("a name that the built-in letters do not hold", () => {
    /** What is set in the House faces, each with its face. The built-in ones are read by pdfPages above. */
    const inHouse = async (more: Partial<VisitorPlan>): Promise<readonly (readonly [string, string])[]> =>
      pdfLines(await generateVisitorPlanPdf({ ...PLAN, ...more })).flat().filter(({ font }) => font.includes("+")).map(({ text, font }) => [text, font.split("+")[1] ?? ""] as const);
    const plain = async (more: Partial<VisitorPlan>): Promise<string> => pdfPages(await generateVisitorPlanPdf({ ...PLAN, ...more })).join("\n");

    it.each([
      ["Polish", "Łukasz & Małgorzata", "Łukasz & Małgorzata"],
      ["Turkish, with its accents apart", "Ays\u0327e & Ug\u0306ur Yıldız", "Ayşe & Uğur Yıldız"],
      ["Greek", "Ελένη & Νίκος", "Ελένη & Νίκος"],
      ["Ukrainian", "Оленка та Андрій", "Оленка та Андрій"],
      ["a picture beside such a name", "Łukasz & Zoë 💍", "Łukasz & Zoë"],
    ])("prints the plan's name as it is written: %s", async (_of, planName, shown) => {
      expect(await inHouse({ planName })).toEqual([[shown, expect.stringMatching(/Newsreader|Inter/u)]]);
    });

    it.each([
      ["an accent of the west", "Zoë & Seán", "Zoë & Seán"],
      ["accents that stand apart", "Zoe\u0308 & Sea\u0301n", "Zoë & Seán"],
      ["a dash, quotes and the euro", "“Fifty” – the €50 dinner", null],
      ["a picture", "Our wedding 💍❤️ 👩🏽‍🤝‍👨🏻", "Our wedding"],
      ["a line that was broken", "Morrison\nwedding", "Morrison wedding"],
    ])("leaves every other name in the letters it has had: %s", async (_of, planName, shown) => {
      expect(await inHouse({ planName })).toEqual([]);
      if (shown !== null) expect(await plain({ planName })).toBe(await plain({ planName: shown }));
    });

    it.each([["Arabic", "حفل زفاف ليلى"], ["Chinese", "王小明的婚禮"]])("says so where it cannot show the plan's name, and prints no boxes for it: %s", async (_of, planName) => {
      expect(await inHouse({ planName })).toEqual([]);
      expect(await plain({ planName })).toContain("This plan has a name in letters that this PDF cannot show.");
    });

    it("says nothing of a name that is only a picture", async () => {
      expect(await plain({ planName: "🎉" })).toBe(await plain({ planName: null }));
    });

    it("does the same for the room, the venue, where it is and what stands there", async () => {
      const chair = { ...object(2, "chair"), name: "Krzesło bankietowe" };
      const shown = await inHouse({ venueName: "Dom Kupców Łódź", venueAddress: "Piotrkowska 1, Łódź", roomName: "Sala Główna", floorPlan: { ...PLAN.floorPlan, objects: [chair] } });
      const texts = shown.map(([text]) => text);
      expect(texts).toEqual(expect.arrayContaining(["DOM KUPCÓW ŁÓDŹ", "Sala Główna", "Krzesło bankietowe", "Dom Kupców Łódź, Piotrkowska 1, Łódź"]));
      expect(texts.join(" ")).toContain("are confirmed by the Dom Kupców Łódź events team");
    });

    it("names what it cannot, by what it is", async () => {
      const text = await plain({ venueName: "結婚式場", venueAddress: "東京都", roomName: "大広間", floorPlan: { ...PLAN.floorPlan, objects: [{ ...object(2, "chair"), name: "椅子" }] } });
      for (const words of ["THE VENUE", "The room", "Furniture named in other letters", "are confirmed by the venue’s events team"]) expect(text).toContain(words.replace("’", "\u0092"));
    });
  });

  it("continues a long list overleaf with page numbers in the footer", async () => {
    const many: HallkeeperFloorPlan["objects"] = Array.from({ length: 60 }, (_, index) => ({
      ...object(index % 50, "chair"),
      objectId: `44444444-4444-4444-8444-${String(index).padStart(12, "0")}`,
      name: `Catalogue item ${String(index).padStart(2, "0")}`,
      x: -9 + (index % 30) * 0.6,
    }));
    const pages = pdfPages(await generateVisitorPlanPdf({ ...PLAN, floorPlan: { ...PLAN.floorPlan, objects: many } }));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]).toContain("Page 1 of");
    expect(pages[1]).toContain("ON THE PLAN, CONTINUED");
    const all = pages.join("\n");
    for (let index = 0; index < 60; index += 1) {
      expect(all).toContain(`Catalogue item ${String(index).padStart(2, "0")}`);
    }
  });
});

// Staging and floor panels are filled as solidly as tables are: painted after
// a piece that stands on them, they hid it, and the recipient saw a bare stage.
describe("a stage and what stands on it", () => {
  const FIRST = "11111111-1111-4111-8111-111111111111";
  const LAST = "99999999-9999-4999-8999-999999999999";
  const piece = (objectId: string, name: string, category: string, widthM: number, depthM: number, at: { readonly x: number; readonly z: number }): HallkeeperFloorPlan["objects"][number] =>
    ({ objectId, assetDefinitionId: TABLE_ASSET, name, category, ...at, rotationY: 0, scale: 1, widthM, depthM, collisionType: "box" });

  /** The widths of the boxes on page 1's plan, in metres to a decimal, in the order they are painted. */
  async function paintedWidths(objects: HallkeeperFloorPlan["objects"]): Promise<number[]> {
    const content = pdfPageContents(await generateVisitorPlanPdf({ ...PLAN, floorPlan: { ...PLAN.floorPlan, objects } }))[0] ?? "";
    const widths = [...content.matchAll(/((?:-?[\d.]+ -?[\d.]+ [ml]\n){4})h\n(?:[^\n]* (?:w|cs|scn|CS|SCN)\n)*B\n/gu)].map((shape) => {
      const xs = [...(shape[1] ?? "").matchAll(/(-?[\d.]+) -?[\d.]+ [ml]/gu)].map((point) => Number(point[1]));
      return Math.max(...xs) - Math.min(...xs);
    });
    // The room's own outline is painted first: 21 m wide, it gives the scale.
    const [room, ...boxes] = widths;
    if (room === undefined) throw new Error("no outline was drawn");
    return boxes.map((width) => Math.round(width / room * 210) / 10);
  }

  const stageAt = { x: 3, z: 0 };
  const floorAt = { x: -3, z: 0 };
  const [LECTERN, PLATFORM, CHAIR, PANEL] = [0.6, 2.4, 0.5, 0.9];

  it.each([["before", FIRST, LAST], ["after", LAST, FIRST]])("paints the stage first when its piece's id comes %s it", async (_order, lectern, platform) => {
    const objects = [piece(lectern, "Lectern", "lectern", 0.6, 0.5, stageAt), piece(platform, "Platform", "stage", 2.44, 1.22, stageAt)]
      .sort((a, b) => a.objectId.localeCompare(b.objectId));
    expect(await paintedWidths(objects)).toEqual([PLATFORM, LECTERN]);
  });

  it("paints the floor's panels before the chairs on them, and keeps every other piece in its order", async () => {
    const objects = [
      piece("11111111-1111-4111-8111-111111111111", "Banquet chair", "chair", 0.45, 0.45, floorAt),
      piece("22222222-2222-4222-8222-222222222222", "Parquet Dance Floor Panel", "stage", 0.91, 0.91, floorAt),
      piece("33333333-3333-4333-8333-333333333333", "Lectern", "lectern", 0.6, 0.5, stageAt),
      piece("44444444-4444-4444-8444-444444444444", "Platform", "stage", 2.44, 1.22, stageAt),
    ];
    expect(await paintedWidths(objects)).toEqual([PANEL, PLATFORM, CHAIR, LECTERN]);
  });
});

describe("the numbers on the tables", () => {
  const ROUND = "a1ef4d89-7786-5878-bee1-87b3fac28200";
  const TRESTLE = "c0d0b2df-23de-5265-81f3-2c06af79697d";
  const CHAIR = "ea8b110e-b4a6-5185-8ee3-932d77508721";
  const row = (id: string, sortOrder: number, more: Partial<NumberedRow> = {}): NumberedRow =>
    ({ id, assetDefinitionId: ROUND, sortOrder, label: null, stackBaseId: null, ...more });

  it("counts the dining tables of a plan from the new planner in the plan's own order, as its screen does", () => {
    const rows = [
      row("third", 9, { label: "Table 3" }), row("chair", 1, { assetDefinitionId: CHAIR }), row("first", 0),
      // Somebody's own words are not told, and the table keeps its place in the count.
      row("second", 4, { assetDefinitionId: TRESTLE, label: "Aunt Jean and the boys" }),
      row("on the second", 5, { assetDefinitionId: TRESTLE, stackBaseId: "second" }),
    ];
    expect([...tableNumbersOf(rows, 2)]).toEqual([["first", 1], ["second", 2], ["third", 3]]);
  });

  it("takes from an older plan only the numbers that stand on its tables", () => {
    const rows = [row("a", 0, { label: "Table 12" }), row("b", 0, { label: " table 7 " }), row("c", 0), row("d", 0, { label: "Top table" }), row("e", 0, { label: "Table 4, near the door" })];
    expect([...tableNumbersOf(rows, 1)]).toEqual([["a", 12], ["b", 7]]);
  });

  /** Every line of the first page that is only a number: its middle, and whether every piece of the plan is drawn by then. */
  async function numbersOn(plan: VisitorPlan): Promise<{ readonly text: string; readonly x: number; readonly y: number; readonly isOnTop: boolean }[]> {
    const content = pdfPageContents(await generateVisitorPlanPdf(plan))[0] ?? "";
    // The room and each piece are the only shapes of the page that are filled and outlined at once.
    const pieces = content.lastIndexOf("\nB\n");
    return [...content.matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm\n\/F\d+ ([\d.]+) Tf\n(?:[^\n]*\n)?\[((?:<[0-9a-f]+> ?-?[\d.]* ?)+)\] TJ/gu)].flatMap((line) => {
      const text = Buffer.from([...(line[4] ?? "").matchAll(/<([0-9a-f]+)>/gu)].map((part) => part[1] ?? "").join(""), "hex").toString("latin1");
      const size = Number(line[3]);
      // A digit of Helvetica Bold is 0.556 of its size wide, and 0.71 of it tall.
      return /^\d+$/u.test(text) ? [{ text, x: Number(line[1]) + text.length * size * 0.278, y: Number(line[2]) + size * 0.355, isOnTop: pieces > 0 && line.index > pieces }] : [];
    });
  }
  // The room of these plans is 21 m across, in a box 16 pt inside the page's own margins.
  const METRE = (595.28 - 96 - 32) / 21;

  it("stand in the middle of their own tables, over whatever is drawn there, and nowhere else", async () => {
    const tables = [object(0, "table"), { ...object(9, "table"), z: 3, rotationY: 0.7, collisionType: "box" as const, depthM: 0.76 }];
    // A chair pushed half under the first table is drawn after it.
    const chair = { ...object(20, "chair"), x: tables[0]?.x ?? 0, z: tables[0]?.z ?? 0 };
    const plan: VisitorPlan = {
      ...PLAN, floorPlan: { ...PLAN.floorPlan, objects: [...tables, chair] },
      tableNumbers: new Map([[tables[0]?.objectId ?? "", 1], [tables[1]?.objectId ?? "", 14]]),
    };
    // Below the plan each kind of piece is counted: the numbers on the tables come before that.
    const drawn = (await numbersOn(plan)).slice(0, 2);
    expect(drawn.map(({ text, isOnTop }) => [text, isOnTop])).toEqual([["1", true], ["14", true]]);
    for (const [index, { x }] of drawn.entries()) expect(Math.abs(x - (48 + 16 + ((tables[index]?.x ?? 0) + 10.5) * METRE))).toBeLessThan(0.6);
    // The second table stands four metres further down the room.
    expect(Math.abs((drawn[0]?.y ?? 0) - (drawn[1]?.y ?? 0) - 4 * METRE)).toBeLessThan(0.6);
  });
});

describe("visitor plan wording helpers", () => {
  it("formats the time in the named zone and falls back to a labelled UTC", () => {
    const at = new Date("2026-12-01T09:05:00.000Z");
    expect(formatVisitorPlanTime(at, "Europe/London")).toBe("1 December 2026, 09:05");
    expect(formatVisitorPlanTime(at, "Not/A_Zone")).toBe("1 December 2026, 09:05 UTC");
  });

  it("gives the file a plain, header-safe name", () => {
    expect(visitorPlanFilename("Grand Hall")).toBe("Grand Hall plan.pdf");
    expect(visitorPlanFilename("Saloon \"East\"; rm\r\n")).toBe("Saloon East rm plan.pdf");
    expect(visitorPlanFilename("☃")).toBe("Room plan.pdf");
  });
});
