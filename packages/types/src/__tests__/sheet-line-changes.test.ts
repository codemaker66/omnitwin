import { describe, expect, it } from "vitest";
import {
  ChangeSheetLineSchema,
  HallkeeperSheetV2Schema,
  LINE_CHANGED_BY_VENUE,
  LookedAtLineChangesSchema,
  NOTE_WORDS_NOT_KEPT,
  PAPER_MARK_UNREADABLE,
  SHEET_LINE_NOTE_MAX,
  SHEET_LINE_QUANTITY_MAX,
  SHEET_LINE_WHY_MAX,
  SheetPaperCheckResultSchema,
  approvedNumbers,
  buildSheetPaperCheckUrl,
  changedLineWords,
  changedOnOtherPlanWords,
  changedSheetTitle,
  describeSheetCopy,
  isSheetLineSource,
  lineChangedBy,
  linesSinceApproved,
  listedChangeWords,
  madeFromPlanWords,
  parseSheetPaperLink,
  planNotesSince,
  sheetLineSource,
  sheetSetupSteps,
  sheetStoreList,
  withPrintedAt,
  type HallkeeperSheetV2,
  type ManifestRowV2,
  type SheetLineChange,
  type SheetLineChanges,
} from "../index.js";

// ---------------------------------------------------------------------------
// One line of an approved sheet, changed by the venue: what is sent, what is
// served, and the words the page, the paper and the event's list share. What
// stays as it was approved is counted here: the store list, the chairs.
// ---------------------------------------------------------------------------

const LONDON = "Europe/London";
const EVENT = "33333333-3333-4333-8333-333333333333";
const TABLE = "furniture|Centre|Round table with 10 chairs|0";
const NOW = "2027-06-14T09:30:00.000Z";

const change = (partial: Partial<SheetLineChange> = {}): SheetLineChange => ({
  number: 1, rowKey: TABLE, name: "Round table", zone: "Centre", wasQuantity: 12, nowQuantity: 13,
  why: null, by: "Ailsa", mine: false, at: "2027-06-14T08:40:00.000Z", ...partial,
});
const changes = (partial: Partial<SheetLineChanges> = {}): SheetLineChanges => ({
  version: 3, eventId: EVENT, mayChange: true, otherPlans: [],
  lines: [{ rowKey: TABLE, onPlan: 12, noteChanged: false, last: 1 }], made: [change()], ...partial,
});
const under = (told: SheetLineChanges, quantity: number, now: string | null = NOW): string =>
  changedLineWords({ rowKeys: [TABLE], quantity, onPlan: 12 }, told, LONDON, now).join(" ");

describe("what stands under a changed line", () => {
  it("says what it was, who changed it and when, and what the plan shows", () => {
    expect(under(changes(), 13)).toBe("Was 12. Changed by Ailsa, 09:40. The plan shows 12.");
    expect(under(changes({ made: [change({ mine: true })] }), 13)).toBe("Was 12. Changed by you, 09:40. The plan shows 12.");
  });

  it("carries the date on paper, and on any other day than the change's", () => {
    expect(under(changes(), 13, null)).toBe("Was 12. Changed by Ailsa, 14 Jun 09:40. The plan shows 12.");
    // Whoever printed it is not whoever reads it: nobody is "you" there.
    expect(under(changes({ made: [change({ mine: true })] }), 13, null)).toBe("Was 12. Changed by Ailsa, 14 Jun 09:40. The plan shows 12.");
    expect(under(changes(), 13, "2027-06-15T09:30:00.000Z")).toContain("14 Jun 09:40");
    // Half past midnight at the venue is the next day there, though not in UTC.
    expect(under(changes(), 13, "2027-06-14T23:30:00.000Z")).toContain("14 Jun 09:40");
  });

  it("names nobody where the account is gone", () => {
    expect(under(changes({ made: [change({ by: null })] }), 13)).toBe("Was 12. Changed, 09:40. The plan shows 12.");
  });

  it("reads none as not needed, and says what the line said last, not first", () => {
    const made = [change(), change({ number: 2, wasQuantity: 13, nowQuantity: 0, at: "2027-06-14T08:55:00.000Z" })];
    expect(under(changes({ made }), 0)).toBe("Not needed. Was 13. Changed by Ailsa, 09:55. The plan shows 12.");
  });

  it("says of two lines read as one that each has another number, though together they come to the plan's", () => {
    const beside = "furniture|Stage|Round table with 10 chairs|0";
    const made = [change({ wasQuantity: 8, nowQuantity: 9 }), change({ number: 2, rowKey: beside, zone: "Stage", wasQuantity: 4, nowQuantity: 3, at: "2027-06-14T08:55:00.000Z" })];
    const told = changes({ made, lines: [{ rowKey: TABLE, onPlan: 8, noteChanged: false, last: 1 }, { rowKey: beside, onPlan: 4, noteChanged: false, last: 2 }] });
    expect(changedLineWords({ rowKeys: [TABLE, beside], quantity: 12, onPlan: 12 }, told, LONDON, NOW).join(" "))
      .toBe("Was 13. Changed by Ailsa, 09:55. The plan shows 12.");
  });

  it("says that a line changed back is as approved", () => {
    const made = [change(), change({ number: 2, wasQuantity: 13, nowQuantity: 12, at: "2027-06-14T08:55:00.000Z" })];
    expect(under(changes({ made, lines: [{ rowKey: TABLE, onPlan: 12, noteChanged: false, last: 2 }] }), 12)).toBe("As approved. Changed back by Ailsa, 09:55.");
  });

  it("tells a changed note without its words, and that they are gone once they are", () => {
    const noted = change({ nowQuantity: 12, note: { was: "Near the stage", now: "Away from the stage" } });
    const lines = [{ rowKey: TABLE, onPlan: 12, noteChanged: true, last: 1 }];
    expect(under(changes({ made: [noted], lines }), 12)).toBe("Note changed by Ailsa, 09:40.");
    expect(under(changes({ made: [{ ...noted, note: { was: null, now: null } }], lines }), 12)).toBe(`Note changed by Ailsa, 09:40. ${NOTE_WORDS_NOT_KEPT}`);
  });

  it("says on the cloths' line that its tables' note was changed, whose words it repeats, and not on a line that does not", () => {
    const [CLOTHS, LECTERN] = ["dress|Centre|Tablecloth|0", "furniture|Centre|Lectern|0"];
    const noted = change({ nowQuantity: 12, note: { was: "Near the stage", now: "Nut allergy: plain cloths" } });
    const told = changes({ made: [noted, change({ number: 2, rowKey: LECTERN, wasQuantity: 1, nowQuantity: 2 })], lines: [
      { rowKey: TABLE, onPlan: 12, noteChanged: true, last: 1 }, { rowKey: CLOTHS, onPlan: 12, noteChanged: true, last: 1, noteBy: 1 }, { rowKey: LECTERN, onPlan: 1, noteChanged: false, last: 2 },
    ] });
    expect(changedLineWords({ rowKeys: [CLOTHS], quantity: 12, onPlan: 12 }, told, LONDON, NOW)).toEqual(["Note changed by Ailsa, 09:40."]);
    expect(changedLineWords({ rowKeys: [LECTERN], quantity: 2, onPlan: 1 }, told, LONDON, NOW).join(" ")).toBe("Was 1. Changed by Ailsa, 09:40. The plan shows 1.");
  });

  it("tells a reader from outside the venue that it differs, and neither who, when nor what it was", () => {
    const told = changes({ eventId: null, mayChange: false, made: [], lines: [{ rowKey: TABLE, onPlan: 12, noteChanged: false }] });
    expect(under(told, 13)).toBe(`${LINE_CHANGED_BY_VENUE} The plan shows 12.`);
  });

  it("says nothing of a line that nobody changed, or of a sheet from before", () => {
    expect(changedLineWords({ rowKeys: ["another"], quantity: 4, onPlan: 4 }, changes(), LONDON, NOW)).toEqual([]);
    expect(changedLineWords({ rowKeys: [TABLE], quantity: 12, onPlan: 12 }, undefined, LONDON, NOW)).toEqual([]);
  });
});

describe("the list of changes", () => {
  it("names the version with its changes, and each with its line, who, when and why", () => {
    expect(changedSheetTitle(changes())).toBe("Version 3, with 1 change");
    expect(changedSheetTitle(changes({ made: [change(), change({ number: 2, wasQuantity: 13, nowQuantity: 14 })] }))).toBe("Version 3, with 2 changes");
    expect(listedChangeWords(change({ why: "One more table for the band" }), LONDON, NOW))
      .toBe("Round table, Centre: 13, was 12. Changed by Ailsa, 09:40. Reason: One more table for the band.");
    expect(listedChangeWords(change({ nowQuantity: 12, note: { was: "", now: "Away from the stage" } }), LONDON, NOW))
      .toBe("Round table, Centre: the note was changed. Changed by Ailsa, 09:40.");
  });

  it("never says 0: none are not needed, before or after", () => {
    expect(listedChangeWords(change({ nowQuantity: 0 }), LONDON, NOW)).toBe("Round table, Centre: not needed, was 12. Changed by Ailsa, 09:40.");
    expect(listedChangeWords(change({ wasQuantity: 0, nowQuantity: 2 }), LONDON, NOW)).toBe("Round table, Centre: 2, was not needed. Changed by Ailsa, 09:40.");
  });

  it("says nothing where there is none, or to a reader who is told of none", () => {
    expect(changedSheetTitle(undefined)).toBeNull();
    expect(changedSheetTitle(changes({ made: [], lines: [] }))).toBeNull();
  });

  it("says by the other plan's name what this one does not have, by lines and not by presses", () => {
    const twice = [change(), change({ number: 2, wasQuantity: 13, nowQuantity: 14 })];
    const lectern = change({ number: 3, rowKey: "furniture|Stage|Lectern|0" });
    expect(changedOnOtherPlanWords({ name: "Gala, first plan", made: [...twice, lectern] }, true))
      .toBe("2 lines were changed on “Gala, first plan” before this one was approved. They are not in this one.");
    expect(changedOnOtherPlanWords({ name: "Gala, first plan", made: twice }, true))
      .toBe("1 line was changed on “Gala, first plan” before this one was approved. The change is not in this one.");
    expect(changedOnOtherPlanWords({ name: "Gala, first plan", made: twice }, false))
      .toBe("1 line was changed on “Gala, first plan”. The change is not in this draft.");
  });

  it("says of what was made from the plan that a line has another number since, and where that one is", () => {
    const since = "Made from the plan as approved.";
    expect(madeFromPlanWords({ lines: 1, numbers: 1 }, "the setup sheet")).toBe(`${since} A line has been changed since: the setup sheet has the number that holds.`);
    expect(madeFromPlanWords({ lines: 2, numbers: 2 }, "the setup sheet")).toBe(`${since} 2 lines have been changed since: the setup sheet has the numbers that hold.`);
    expect(madeFromPlanWords({ lines: 2, numbers: 1 }, "the setup sheet")).toBe(`${since} 2 lines have been changed since: the setup sheet has the number that holds.`);
    expect(madeFromPlanWords({ lines: 1, numbers: 0 }, "the setup sheet")).toBe(`${since} A line has been changed since: the setup sheet has the note that holds.`);
  });

  it("counts of a sheet the lines that read otherwise now, each once, and the linen's repeated note not again", () => {
    const CLOTHS = "dress|Centre|Tablecloth|0";
    const sheet = (qty: number, lines: SheetLineChanges["lines"]): Parameters<typeof linesSinceApproved>[0] =>
      ({ phases: [{ zones: [{ rows: [{ key: TABLE, qty }, { key: CLOTHS, qty: 12 }] }] }], lineChanges: { lines } });
    const cloths = { rowKey: CLOTHS, onPlan: 12, noteChanged: true, last: 1, noteBy: 1 };
    expect(linesSinceApproved(sheet(13, [{ rowKey: TABLE, onPlan: 12, noteChanged: true, last: 1 }, cloths]))).toEqual({ lines: 1, numbers: 1 });
    expect(linesSinceApproved(sheet(12, [{ rowKey: TABLE, onPlan: 12, noteChanged: true, last: 1 }, cloths]))).toEqual({ lines: 1, numbers: 0 });
    expect(linesSinceApproved(sheet(12, [{ rowKey: TABLE, onPlan: 12, noteChanged: false, last: 2 }]))).toEqual({ lines: 0, numbers: 0 });
    expect(linesSinceApproved({ phases: [{ zones: [{ rows: [{ key: TABLE, qty: 12 }] }] }] })).toEqual({ lines: 0, numbers: 0 });
  });

  it("names a line in the event's list by nothing that can be read", () => {
    expect(isSheetLineSource(sheetLineSource("0f".repeat(20)))).toBe(true);
    expect(isSheetLineSource(EVENT)).toBe(false);
  });

  it("writes the venue's clock, whatever the device's is", () => {
    expect(lineChangedBy(change({ at: "2027-01-14T08:40:00.000Z" }), LONDON, null)).toBe("Changed by Ailsa, 14 Jan 08:40.");
  });
});

// ------------------------------------------------- what stays as approved --

const row = (partial: Partial<ManifestRowV2> & Pick<ManifestRowV2, "key" | "name" | "qty">): ManifestRowV2 =>
  ({ category: "table", afterDepth: 0, isAccessory: false, notes: "", positions: [], ...partial });
const CLOTH = "dress|Centre|Tablecloth|0";

function sheet(tables: number, lineChanges?: SheetLineChanges): HallkeeperSheetV2 {
  const piece = "00000000-0000-4000-8000-000000000001";
  return HallkeeperSheetV2Schema.parse({
    config: { id: "6d1f8a52-3c1b-4f6e-9b1a-0a4c2b7e9d10", name: "Wedding", guestCount: 120, layoutStyle: "dinner-rounds" },
    venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: LONDON },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
    timing: null, instructions: null, diagramUrl: null, approval: null, webViewUrl: "https://venviewer.test/hallkeeper/x", generatedAt: NOW,
    floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }], objects: [{ objectId: piece, assetDefinitionId: "22222222-2222-4222-8222-222222222222", name: "Round table", category: "table", x: 0, z: 0, rotationY: 0, scale: 1, widthM: 1, depthM: 1, collisionType: "box", note: "Near the stage" }] },
    phases: [
      { phase: "furniture", zones: [{ zone: "Centre", rows: [row({ key: TABLE, name: "Round table with 10 chairs", qty: tables, positions: [{ objectId: piece, x: 0, z: 0, rotationY: 0 }] })] }] },
      { phase: "dress", zones: [{ zone: "Centre", rows: [row({ key: CLOTH, name: "Tablecloth", category: "decor", qty: 12, isAccessory: true })] }] },
    ],
    totals: { entries: [], totalRows: 2, totalItems: 24 },
    ...(lineChanges === undefined ? {} : { lineChanges }),
  });
}

describe("what a changed number leaves as it was approved", () => {
  it("counts the plan's number for whoever asks for it", () => {
    const approved = approvedNumbers(changes());
    expect(approved({ key: TABLE, qty: 13 })).toBe(12);
    expect(approved({ key: CLOTH, qty: 12 })).toBe(12);
  });

  it("prints 13 tables, the plan's 120 chairs, and says of both which they are", () => {
    const [step] = sheetSetupSteps(sheet(13, changes()));
    const [tables, chairs] = step?.items ?? [];
    expect(tables).toMatchObject({ name: "Round table", qty: 13, onPlan: 12, rowKeys: [TABLE], chairsAsApproved: true, chairs: { total: 120, each: 10 } });
    expect(chairs).toMatchObject({ qty: 120, onPlan: null, chairsAsApproved: true });
    // Before the change, nothing is said to be anything but what it is.
    const [before] = sheetSetupSteps(sheet(12));
    expect(before?.items[0]).toMatchObject({ qty: 12, onPlan: null, chairsAsApproved: false });
  });

  it("says what the plan's 12 tables are dressed with, and not that a 13th has it too", () => {
    const linen = (sheetNow: HallkeeperSheetV2, tables: number): readonly string[] | undefined => sheetSetupSteps({
      ...sheetNow, phases: sheetNow.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((line) =>
        (line.key === TABLE ? { ...line, dressing: [{ part: "linen" as const, words: "White linen", tables }] } : line)) })) })),
    })[0]?.items[0]?.dressing;
    expect(linen(sheet(12), 12)).toEqual(["White linen"]);
    expect(linen(sheet(13, changes()), 12)).toEqual(["White linen (12 of 13 tables)"]);
    expect(linen(sheet(11, changes({ made: [change({ nowQuantity: 11 })] })), 5)).toEqual(["White linen (5 of 12 tables)"]);
  });

  it("leaves the store list alone", () => {
    expect(sheetStoreList(sheet(13, changes()))).toEqual(sheetStoreList(sheet(12)));
    // A cloth is on the list by its own line and not by a piece on the plan: it too is what was approved.
    const approved = sheet(12);
    const moreCloths = {
      ...approved,
      phases: approved.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((line) => (line.key === CLOTH ? { ...line, qty: 14 } : line)) })) })),
      lineChanges: changes({ lines: [{ rowKey: CLOTH, onPlan: 12, noteChanged: false, last: 1 }], made: [change({ rowKey: CLOTH, name: "Tablecloth", nowQuantity: 14 })] }),
    };
    expect(sheetStoreList(moreCloths)).toEqual(sheetStoreList(approved));
  });

  it("goes on calling the chairs at the tables by their own name", () => {
    const approved = sheet(1);
    const plan = approved.floorPlan;
    const table = plan?.objects[0];
    if (plan === null || plan === undefined || table === undefined) throw new Error("The sheet has no plan.");
    const chairs = Array.from({ length: 10 }, (_, n) => ({ ...table, objectId: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`, name: "Chiavari chair", category: "chair" as const, note: undefined }));
    const seated = (quantity: number, told?: SheetLineChanges): string | undefined => sheetSetupSteps({
      ...sheet(quantity, told), floorPlan: { ...plan, objects: [table, ...chairs] },
    })[0]?.items[1]?.name;
    expect(seated(1)).toBe("Chiavari chair");
    expect(seated(2, changes({ lines: [{ rowKey: TABLE, onPlan: 1, noteChanged: false, last: 1 }], made: [change({ wasQuantity: 1, nowQuantity: 2 })] }))).toBe("Chiavari chair");
  });

  it("knows which of the plan's own notes a line has changed since", () => {
    const noted = changes({ lines: [{ rowKey: TABLE, onPlan: 12, noteChanged: true, last: 1 }] });
    expect([...planNotesSince(sheet(12, noted))]).toEqual([["Near the stage", "changed"]]);
    expect([...planNotesSince(sheet(13, changes()))]).toEqual([]);
  });
});

// ------------------------------------------------------------ what is sent --

describe("a change as it is sent", () => {
  const sent = { version: 3, forEvent: EVENT, rowKey: TABLE, read: 0, quantity: 13 };

  it("takes a whole number, none included, and a note and a reason at their longest", () => {
    expect(ChangeSheetLineSchema.safeParse({ ...sent, quantity: 0 }).success).toBe(true);
    expect(ChangeSheetLineSchema.safeParse({ ...sent, quantity: SHEET_LINE_QUANTITY_MAX, note: "n".repeat(SHEET_LINE_NOTE_MAX), why: "w".repeat(SHEET_LINE_WHY_MAX) }).success).toBe(true);
  });

  it.each([
    ["half a table", { quantity: 12.5 }], ["fewer than none", { quantity: -1 }], ["more than the sheet takes", { quantity: SHEET_LINE_QUANTITY_MAX + 1 }],
    ["a note over its length", { note: "n".repeat(SHEET_LINE_NOTE_MAX + 1) }], ["a reason over its length", { why: "w".repeat(SHEET_LINE_WHY_MAX + 1) }],
    ["no event", { forEvent: "tonight" }], ["a key it does not know", { by: "somebody else" }],
  ])("refuses %s", (_what, wrong) => {
    expect(ChangeSheetLineSchema.safeParse({ ...sent, ...wrong }).success).toBe(false);
  });

  it("takes only the other sheet, the event and the last change that was shown to say that somebody has looked", () => {
    const seen = { snapshotId: "5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d", forEvent: EVENT, last: 2 };
    expect(LookedAtLineChangesSchema.safeParse(seen).success).toBe(true);
    for (const wrong of [{ last: undefined }, { last: 0 }, { snapshotId: "3" }, { forEvent: undefined }, { by: "somebody else" }]) {
      expect(LookedAtLineChangesSchema.safeParse({ ...seen, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
  });
});

// ------------------------------------------------------------ on a printed copy --

describe("the mark of the changed lines on a printed copy", () => {
  const SNAPSHOT = "5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d";
  const [FINGERPRINT, HOURS, LINES] = ["0123456789abcdef", "fedcba9876543210", "00112233445566aa"];
  const link = (lines?: string): string => withPrintedAt(buildSheetPaperCheckUrl("https://venviewer.test", {
    kind: "issued", issue: { snapshotId: SNAPSHOT, version: 3, fingerprint: FINGERPRINT, hours: HOURS, ...(lines === undefined ? {} : { lines }) },
  }), "2027-06-14T09:45");
  const read = (url: string): unknown => parseSheetPaperLink(new URL(url).searchParams)?.query;

  it("stands in the link after the hours', and is read back", () => {
    expect(link(LINES)).toBe(`https://venviewer.test/sheet-check?s=${SNAPSHOT}&v=3&h=${FINGERPRINT}&t=${HOURS}&l=${LINES}&p=2027-06-14T09:45`);
    expect(read(link(LINES))).toEqual({ s: SNAPSHOT, v: 3, h: FINGERPRINT, t: HOURS, l: LINES });
    expect(read(link())).toEqual({ s: SNAPSHOT, v: 3, h: FINGERPRINT, t: HOURS });
  });

  it("is never dropped where it cannot be read: a copy without one says that it has no change on it", () => {
    expect(read(link(LINES).replace(LINES, "damaged"))).toMatchObject({ l: PAPER_MARK_UNREADABLE });
    expect(read(`${link(LINES)}&l=${LINES}`)).toMatchObject({ l: PAPER_MARK_UNREADABLE });
  });

  it("is answered as superseded by its own version, so a page from before never calls an old line current", () => {
    const answer = SheetPaperCheckResultSchema.parse({ state: "superseded", currentVersion: 3, lines: "changed" });
    expect(answer).toEqual({ state: "superseded", currentVersion: 3, lines: "changed" });
    expect(SheetPaperCheckResultSchema.parse({ state: "current", version: 3, hours: "as_printed", lines: "as_printed" })).toMatchObject({ lines: "as_printed" });
    expect(SheetPaperCheckResultSchema.safeParse({ state: "current", version: 3, lines: "changed" }).success).toBe(false);
  });

  it("is named in the copy's own words", () => {
    const words = (count?: number): string => describeSheetCopy({ version: 3, issuedAt: "2027-06-10T13:02:00.000Z", printedAt: "2027-06-14T08:45:00.000Z", timeZone: LONDON, ...(count === undefined ? {} : { changes: count }) });
    expect(words()).toBe("v3, issued 10 Jun 14:02, printed 14 Jun 09:45");
    expect(words(0)).toBe(words());
    expect(words(1)).toBe("v3 with 1 change, issued 10 Jun 14:02, printed 14 Jun 09:45");
    expect(words(2)).toBe("v3 with 2 changes, issued 10 Jun 14:02, printed 14 Jun 09:45");
  });
});

describe("a sheet that says what was changed on it", () => {
  it("is read by a page of before without the changes, and with the numbers that hold in its rows", () => {
    // A page of before knows every key but this one, and leaves unknown keys out.
    const before = HallkeeperSheetV2Schema.omit({ lineChanges: true });
    const served = sheet(13, changes());
    const read = before.parse(served);
    expect(read).not.toHaveProperty("lineChanges");
    expect(read.phases[0]?.zones[0]?.rows[0]?.qty).toBe(13);
  });
});
