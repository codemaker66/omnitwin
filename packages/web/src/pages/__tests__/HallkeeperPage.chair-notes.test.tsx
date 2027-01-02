import { readFileSync } from "node:fs";
import type { Window as HappyWindow } from "happy-dom";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { EventInstructionsSchema, HallkeeperSheetV2Schema, PLAN_NOTE_CHANGED, sheetNoteMarkers, type HallkeeperFloorPlan, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";

// ---------------------------------------------------------------------------
// What a planner typed on one guest's chair. The setup list counts a chair at a
// table in its table's line, and says "40 chairs" of a row of them: the words
// stand in a list of their own, under the number that the chair has on the plan.
// ---------------------------------------------------------------------------

vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useSheetReviewStatus.js", () => ({ useSheetReviewStatus: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({ useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }) }));
vi.mock("../../lib/progress-sync-queue.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/progress-sync-queue.js")>(), listPendingProgress: vi.fn().mockResolvedValue([]),
}));
const testWindow = window.happyDOM as typeof window.happyDOM & Pick<HappyWindow["happyDOM"], "setViewport">;
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.querySelector("#the-page-s-own-css")?.remove();
  testWindow.setViewport({ width: 1024 });
});

/** The page's own rules, on a screen as wide as this: a phone puts the checklist away while it shows the plan. */
function onScreen(width: number): void {
  testWindow.setViewport({ width });
  const css = document.createElement("style");
  css.id = "the-page-s-own-css";
  css.textContent = readFileSync("src/components/hallkeeper/hallkeeper-workspace.css", "utf8");
  document.head.append(css);
}
/** How large the plan is drawn, as the browser would say it; and who is told when that changes. */
function planDrawnAt(width: number): (width: number) => void {
  let drawn = width;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { return this.tagName === "svg" ? new DOMRect(0, 0, drawn, drawn * 0.648) : new DOMRect(); });
  const told: (() => void)[] = [];
  vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { told.push(callback); } observe(): void { /* told by the test */ } unobserve(): void { /* never */ } disconnect(): void { /* never */ } });
  return (next) => { drawn = next; act(() => { for (const tell of told) tell(); }); };
}

const SESAME = "Sesame allergy, this guest";
const WHEELCHAIR = "Uses a wheelchair: leave the chair out";
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Piece = HallkeeperFloorPlan["objects"][number];
const piece = (n: number, category: "table" | "chair", x: number, z: number, more: Partial<Piece> = {}): Piece => ({
  objectId: id(n), assetDefinitionId: id(category === "table" ? 900 : 901), name: category === "table" ? "Round table" : "Banquet chair", category, x, z,
  rotationY: 0, scale: 1, widthM: category === "table" ? 1.8 : 0.45, depthM: category === "table" ? 1.8 : 0.5, collisionType: category === "table" ? "cylinder" : "box", ...more,
});
/** Two tables of ten, a note on the first one, notes on three of the second one's chairs, and a chair by itself that has a line. */
const TABLES = [piece(1, "table", 5, 3, { note: "Keep the aisle clear" }), piece(2, "table", 12, 3)];
const SEATED = [0, 1].flatMap((table) => Array.from({ length: 10 }, (_, n) => piece(10 + table * 10 + n, "chair", 3.4 + table * 7 + n * 0.4, 4.4,
  table === 0 ? {} : n === 3 ? { note: SESAME } : n === 6 || n === 7 ? { note: WHEELCHAIR } : {})));
const PIPER = piece(90, "chair", 19, 9, { name: "Piper's chair", note: "By the door" });
/** The same with nothing on that chair. */
const LOOSE = piece(90, "chair", 19, 9, { name: "Piper's chair" });
const at = (pieces: readonly Piece[]) => pieces.map(({ objectId, x, z, rotationY }) => ({ objectId, x, z, rotationY }));

function sheetOf(objects: readonly Piece[] | null): HallkeeperSheetV2 {
  const line = { afterDepth: 0, isAccessory: false, notes: "", positions: [] };
  return HallkeeperSheetV2Schema.parse({
    config: { id: id(1000), name: "Supper", guestCount: 20, layoutStyle: "dinner-rounds" },
    venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
    space: { name: "Test room", widthM: 21, lengthM: 10.5, heightM: 6 }, timing: null, instructions: null,
    phases: [
      { phase: "furniture", zones: [{ zone: "Centre", rows: [
        { ...line, key: "tables", name: "Round table with 10 chairs", category: "table", qty: 2, notes: "Keep the aisle clear", positions: at(TABLES) },
        { ...line, key: "piper", name: "Piper's chair", category: "chair", qty: 1, notes: "By the door", positions: at([PIPER]) },
        ...Array.from({ length: 6 }, (_, n) => ({ ...line, key: `easel-${String(n)}`, name: `Easel ${String(n + 1)}`, category: "decor", qty: 1 })),
      ] }] },
      { phase: "dress", zones: [{ zone: "Centre", rows: [{ ...line, key: "linen", name: "White linen", category: "decor", qty: 2, isAccessory: true, afterDepth: 1 }] }] },
    ],
    totals: { entries: [], totalRows: 9, totalItems: 11 }, diagramUrl: null, webViewUrl: `https://example.test/hallkeeper/${id(1000)}`,
    generatedAt: "2026-12-29T09:00:00.000Z", approval: null,
    floorPlan: objects === null ? null : { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 21, z: 0 }, { x: 21, z: 10.5 }, { x: 0, z: 10.5 }], objects },
  });
}

async function openSheet(sheet: HallkeeperSheetV2 = sheetOf([...TABLES, ...SEATED, PIPER])) {
  vi.stubGlobal("fetch", vi.fn((input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return Promise.resolve(new Response(JSON.stringify({ data: url.includes("/progress") ? { checked: {} } : sheet }), { status: 200 }));
  }));
  render(<MemoryRouter initialEntries={[`/hallkeeper/${sheet.config.id}`]}><Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes></MemoryRouter>);
  await screen.findByRole("heading", { level: 1, name: "Test room" });
  return sheet;
}

const panel = () => within(screen.getByRole("region", { name: "Setup workspace" }));
const listed = (heading: string) => within(panel().getByRole("region", { name: heading })).getAllByRole("listitem").map((item) => item.textContent);
const notes = () => listed("Notes on chairs");
const ALL = [`2${SESAME}1 chair`, `3${WHEELCHAIR}2 chairs`, "4By the door1 chair"];
const plan = () => screen.getByRole("group", { name: "Interactive saved floor plan" });
/** The line from a number to its chair: it is painted apart from the number, under all of them. */
const lineTo = (drawn: Element | null, mark: Element): Element | null => drawn?.querySelector(`[data-line-to="${mark.getAttribute("data-leads-to") ?? ""}"]`) ?? null;
/** Every number on a plan, in the order it is painted in, with the chair that its line leads to. */
const numbers = (drawn: Element | null) => [...drawn?.querySelectorAll("[data-note-number]") ?? []].map((mark) => ({
  mark, number: mark.querySelector("text")?.textContent, chair: mark.getAttribute("data-leads-to"),
  px: (name: string, attribute: string): number => Number((name === "line" ? lineTo(drawn, mark) : mark.querySelector(name))?.getAttribute(attribute)),
}));
/** What is pressed, in the order that the keyboard goes through it. */
const pressed = () => within(plan()).getAllByRole("button", { name: /^Note \d+: / });
const standsOut = (): (string | null)[] => [...plan().querySelectorAll('[data-highlighted="true"]')].map((footprint) => footprint.getAttribute("data-footprint-id"));
/** Which of the two a phone shows. */
const inView = (): string | null | undefined => document.querySelector(".hkf-work-area")?.getAttribute("data-phone-view");

describe("the planner's note on a guest's chair", () => {
  it("stands above the setup list, once, with how many chairs have it", async () => {
    await openSheet();
    expect(notes()).toEqual(ALL);
    const block = panel().getByRole("region", { name: "Notes on chairs" });
    expect(block.compareDocumentPosition(panel().getByRole("checkbox", { name: /^Round table/u })) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("keeps the band above it from saying that no need is recorded, and leaves that to a sheet without a note", async () => {
    const care = (): string | null | undefined => within(screen.getByRole("region", { name: "Keep in view" })).getByText("Access and allergies").nextElementSibling?.textContent;
    const bare = sheetOf([...TABLES, ...SEATED, PIPER].map((object) => ({ ...object, note: object.objectId === id(23) ? SESAME : undefined })));
    const unwritten = (sheet: HallkeeperSheetV2): HallkeeperSheetV2 => ({ ...sheet, phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: "" })) })) })) });
    // The one guest's chair is all that has a note: no line of the setup says it.
    await openSheet(unwritten(bare));
    expect(care()).toBe("None entered here. Read the setup's notes too.");
    cleanup();
    await openSheet(unwritten(sheetOf([...TABLES, ...SEATED, PIPER].map((object) => ({ ...object, note: undefined })))));
    expect(care()).toBe("None entered here.");
  });

  it("is said of a seat's name too: in the list, under its number on the plan, and in the band above", async () => {
    await openSheet(sheetOf([...TABLES, ...SEATED, PIPER].map((object) => ({ ...object, note: undefined, label: object.objectId === id(23) ? "Mrs Brown, wheelchair" : undefined }))));
    expect(notes()).toEqual(["1Mrs Brown, wheelchair1 chair"]);
    expect(numbers(plan()).map(({ number, chair }) => [number, chair])).toEqual([["1", id(23)]]);
    expect(within(screen.getByRole("region", { name: "Keep in view" })).getByText(/^None entered here\. Read the setup's notes too\.$/u)).toBeTruthy();
  });

  it("is not denied where the band sends the reader: a note at a door is one of the planner's", async () => {
    const NO_BRIEF = "No instructions, load-in notes, deadlines or day-of contact entered.";
    const written = EventInstructionsSchema.parse({ protectedPremises: { doorSupervision: { note: "Ramp at the side door" } } });
    const brief = () => { fireEvent.click(screen.getByRole("button", { name: "Brief & contacts" })); return within(screen.getByRole("dialog", { name: "Brief & contacts" })); };
    await openSheet({ ...sheetOf([...TABLES, ...SEATED, PIPER]), instructions: written });
    const there = brief();
    expect(there.getByText("Ramp at the side door")).toBeTruthy();
    expect(there.queryByText(NO_BRIEF)).toBeNull();
    cleanup();
    await openSheet();
    expect(brief().getByText(NO_BRIEF)).toBeTruthy();
  });

  it("says once, under a need that is named, that the sheet has notes as well", async () => {
    const instructions = EventInstructionsSchema.parse({ specialInstructions: "The bride's grandmother uses a wheelchair.", dietary: { otherAllergies: "Table 5: severe peanut allergy." } });
    await openSheet({ ...sheetOf([...TABLES, ...SEATED, PIPER]), instructions });
    const band = within(screen.getByRole("region", { name: "Keep in view" }));
    expect(band.getByText("Allergies").nextElementSibling?.textContent).toContain("Table 5: severe peanut allergy.");
    expect(band.getAllByText("Read the planner's notes and the setup's notes too.")).toHaveLength(1);
  });

  it("stays on every page of the list, under a search, among what remains and in another category", async () => {
    await openSheet();
    fireEvent.click(panel().getByRole("button", { name: "Next setup items" }));
    expect(panel().queryByRole("checkbox", { name: /^Round table/u })).toBeNull();
    expect(notes()).toEqual(ALL);
    fireEvent.change(panel().getByRole("searchbox"), { target: { value: "Easel 6" } });
    expect(notes()).toEqual(ALL);
    fireEvent.click(panel().getByRole("checkbox", { name: "Remaining" }));
    expect(notes()).toEqual(ALL);
    fireEvent.change(panel().getByRole("combobox", { name: "Setup category" }), { target: { value: "dress" } });
    expect(notes()).toEqual(ALL);
  });

  it("wears the printed sheet's number, on the plan at its own chairs and on the copy this page prints", async () => {
    const sheet = await openSheet();
    expect([...sheetNoteMarkers(sheet)]).toEqual([["Keep the aisle clear", 1], [SESAME, 2], [WHEELCHAIR, 3], ["By the door", 4]]);
    const paper = document.querySelector<HTMLElement>(".hk-print-only");
    expect(paper?.querySelector(".hk-chair-notes")?.textContent).toBe(`Notes on chairs2${SESAME} (1 chair)3${WHEELCHAIR} (2 chairs)4By the door (1 chair)`);
    for (const drawn of [plan(), paper]) expect(numbers(drawn).map(({ number, chair }) => [number, chair])).toEqual([["2", id(23)], ["3", id(26)], ["3", id(27)], ["4", id(90)]]);
    // Nobody presses paper.
    expect(paper?.querySelectorAll("[data-chair-note]")).toHaveLength(0);
  });

  it("has the words and the number of the printed sheet, however the planner typed the spaces", async () => {
    const typed = new Map([[id(1), "Keep the aisle  clear"], [id(2), "Keep the aisle clear"], [id(23), "Sesame  allergy"], [id(26), "Sesame\u00A0allergy"], [id(27), "Uses a wheelchair"]]);
    await openSheet(sheetOf([...TABLES, ...SEATED, PIPER].map((object) => ({ ...object, note: typed.get(object.objectId) }))));
    expect(notes()).toEqual(["2Sesame allergy2 chairs", "3Uses a wheelchair1 chair"]);
    expect(numbers(plan()).map(({ number, chair }) => [number, chair])).toEqual([["2", id(23)], ["2", id(26)], ["3", id(27)]]);
  });

  it("has its number beside its chair, with a line that ends at that chair, on the plan and on the printed copy", async () => {
    await openSheet();
    for (const drawn of [plan(), document.querySelector(".hk-print-only")]) {
      const marks = numbers(drawn);
      expect(marks).toHaveLength(4);
      for (const { mark, chair, px } of marks) {
        const corners = (drawn?.querySelector(`[data-footprint-id="${chair ?? ""}"] polygon`)?.getAttribute("points") ?? "").split(" ").map((point) => point.split(",").map(Number));
        const xs = corners.map(([x]) => x ?? NaN), ys = corners.map(([, y]) => y ?? NaN);
        const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        // These chairs stand square to the room: the line ends on one of their four sides.
        const end = { x: px("line", "x2"), y: px("line", "y2") };
        expect(Math.min(...[end.x - left, right - end.x, end.y - top, bottom - end.y].map(Math.abs)), mark.outerHTML).toBeLessThan(1e-6);
        expect([end.x > left - 1e-6, end.x < right + 1e-6, end.y > top - 1e-6, end.y < bottom + 1e-6]).toEqual([true, true, true, true]);
        // The plate begins where the line does, and lies clear of the chair.
        const plate = { left: px("rect", "x"), right: px("rect", "x") + px("rect", "width"), top: px("rect", "y"), bottom: px("rect", "y") + px("rect", "height") };
        expect([(plate.left + plate.right) / 2, (plate.top + plate.bottom) / 2]).toEqual([expect.closeTo(px("line", "x1"), 6), expect.closeTo(px("line", "y1"), 6)]);
        expect(plate.right < left || plate.left > right || plate.bottom < top || plate.top > bottom, mark.outerHTML).toBe(true);
      }
    }
  });

  it("says beside the plan and on the printed copy what the numbers are, and draws no line over one", async () => {
    await openSheet();
    const words = "Numbers in circles are notes on chairs, not table numbers.";
    const paper = document.querySelector(".hk-print-only");
    expect(paper?.textContent).toContain(words);
    expect(screen.getAllByText(words)).toHaveLength(2);
    for (const drawn of [plan(), paper]) {
      const lines = [...drawn?.querySelectorAll("[data-line-to]") ?? []], marks = numbers(drawn);
      expect(lines.map((line) => line.getAttribute("data-line-to"))).toEqual(marks.map(({ chair }) => chair));
      const last = lines.at(-1);
      if (last === undefined) throw new Error("the numbers have lines");
      expect(marks.filter(({ mark }) => (last.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING) === 0)).toEqual([]);
    }
  });

  it("has its number as large on every screen, in digits of 13 px, and keeps it so when the screen is turned", async () => {
    const turnTo = planDrawnAt(344);
    await openSheet();
    /** The digits' and the plate's height, and the least side of what is pressed, in pixels on a plan drawn as wide as this. */
    const sizes = (width: number) => [...new Set(numbers(plan()).map(({ px }) => [px("text", "font-size"), px("rect", "height")].map((units) => Math.round(units * width / 100) / 10).join(" and ")))];
    const press = (width: number) => Math.min(...pressed().flatMap((ground) => ["width", "height"].map((side) => Number(ground.getAttribute(side)) * width / 1000)));
    expect(sizes(344)).toEqual(["13 and 18"]);
    expect(press(344)).toBeGreaterThan(23.9);
    for (const width of [274, 357, 463, 663]) {
      turnTo(width);
      expect(sizes(width), String(width)).toEqual(["13 and 18"]);
      expect(press(width), String(width)).toBeGreaterThan(23.9);
    }
    // Put away behind the checklist it has no size, and is still there when it comes back.
    turnTo(0);
    expect(sizes(663)).toEqual(["13 and 18"]);
    // The printed copy, some 700 px wide on A4, is not measured.
    expect(numbers(document.querySelector(".hk-print-only")).map(({ px }) => Math.round(px("text", "font-size") * 0.7))).toEqual([13, 13, 13, 13]);
  });

  it("is found on the plan: a phone turns to it, its chairs alone stand out, and its words stand under it", async () => {
    await openSheet();
    expect(inView()).toBe("work");
    fireEvent.click(panel().getByRole("button", { name: "Locate note 3 on floor plan" }));
    expect(inView()).toBe("plan");
    expect(standsOut()).toEqual([id(26), id(27)]);
    const under = document.querySelector(".hkf-plan-footer");
    expect(under?.textContent).toContain(`3 ${WHEELCHAIR}`);
    // Its chairs are filled whole, with a firm outline; the others are still outlined, and have no fill to speak of.
    const chair = (n: number) => plan().querySelector(`[data-footprint-id="${id(n)}"] polygon`);
    for (const n of [26, 27]) expect([chair(n)?.getAttribute("fill"), chair(n)?.getAttribute("fill-opacity"), chair(n)?.getAttribute("stroke"), chair(n)?.getAttribute("stroke-width")]).toEqual(["#986246", "1", "#4f2f1c", "2"]);
    expect(chair(23)?.getAttribute("fill-opacity")).toBe("0.16");
    // Its numbers are gold, and the other one is only outlined in it.
    expect(numbers(plan()).map(({ number, mark }) => [number, mark.querySelector("rect")?.getAttribute("fill"), mark.querySelector("text")?.getAttribute("fill")]))
      .toEqual([["2", "#fffdf7", "#986246"], ["4", "#fffdf7", "#986246"], ["3", "#986246", "#fffdf7"], ["3", "#986246", "#fffdf7"]]);

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(standsOut()).toEqual([]);
    expect(under?.textContent).toContain("Select furniture to find its setup check");
    // The button that was pressed is gone; the keyboard stands on the words.
    await waitFor(() => { expect(document.activeElement?.textContent).toBe("Select furniture to find its setup check"); });
  });

  it("gives way to a line that is looked for, and a line to it", async () => {
    await openSheet();
    fireEvent.click(panel().getByRole("button", { name: "Locate Round table with 10 chairs on floor plan" }));
    expect(standsOut()).toEqual([id(1), id(2)]);
    fireEvent.click(panel().getByRole("button", { name: "Locate note 2 on floor plan" }));
    expect(standsOut()).toEqual([id(23)]);
    expect(panel().getByRole("button", { name: "Locate note 2 on floor plan" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(panel().getByRole("button", { name: "Locate Piper's chair on floor plan" }));
    expect(standsOut()).toEqual([id(90)]);
    expect(panel().getByRole("button", { name: "Locate note 2 on floor plan" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("is read by pressing its number on the plan, by touch and by keyboard, and the plan stays in view", async () => {
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    const mark = (name: string): HTMLElement => {
      const [first] = within(plan()).getAllByRole("button", { name });
      if (first === undefined) throw new Error(`no mark says ${name}`);
      return first;
    };
    fireEvent.click(mark(`Note 2: ${SESAME}`));
    expect(standsOut()).toEqual([id(23)]);
    fireEvent.keyDown(mark(`Note 3: ${WHEELCHAIR}`), { key: "Enter" });
    expect(standsOut()).toEqual([id(26), id(27)]);
    fireEvent.keyDown(mark(`Note 2: ${SESAME}`), { key: " " });
    expect(standsOut()).toEqual([id(23)]);
    fireEvent.keyDown(mark(`Note 3: ${WHEELCHAIR}`), { key: "Tab" });
    expect(standsOut()).toEqual([id(23)]);
    expect(inView()).toBe("plan");
  });

  it("moves nothing on the plan when it is looked for, and the keyboard goes on from its number to the next", async () => {
    await openSheet();
    const places = () => pressed().map((ground) => [ground.getAttribute("aria-label"), ground.getAttribute("x"), ground.getAttribute("y")]);
    const before = places(), grounds = pressed();
    expect(before.map(([name]) => name)).toEqual([`Note 2: ${SESAME}`, `Note 3: ${WHEELCHAIR}`, `Note 3: ${WHEELCHAIR}`, "Note 4: By the door"]);
    for (const ground of grounds) {
      ground.focus();
      fireEvent.keyDown(ground, { key: "Enter" });
      expect(places()).toEqual(before);
      // The very same elements in the same order: the next Tab goes to the next number.
      expect(pressed().every((now, n) => now === grounds[n])).toBe(true);
      expect(document.activeElement).toBe(ground);
    }
  });

  it("on a phone hands the keyboard to the words under the plan, and back to the button that was pressed", async () => {
    onScreen(390);
    await openSheet();
    const words = () => document.querySelector(".hkf-plan-footer > span");
    for (const [name, said] of [["Locate note 3 on floor plan", `3 ${WHEELCHAIR}`], ["Locate Piper's chair on floor plan", "Selected furniture is highlighted"]] as const) {
      const button = panel().getByRole("button", { name });
      button.focus();
      fireEvent.click(button);
      expect(inView()).toBe("plan");
      await waitFor(() => { expect(document.activeElement).toBe(words()); });
      expect(document.activeElement?.textContent).toBe(said);
      fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
      expect(inView()).toBe("work");
      await waitFor(() => { expect(document.activeElement).toBe(button); });
    }
    // Who turns to the plan without a Locate keeps their place.
    const turn = screen.getByRole("button", { name: "Plan" });
    turn.focus();
    fireEvent.click(turn);
    expect(document.activeElement).toBe(turn);
    // A stage of the evening is another way there: its button keeps the keyboard, the stage's that has the checklist too.
    for (const name of [/^02/u, /^04/u]) {
      fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
      fireEvent.click(panel().getByRole("button", { name: "Locate note 2 on floor plan" }));
      const stage = screen.getByRole("button", { name });
      stage.focus();
      fireEvent.click(stage);
      expect(inView()).toBe("work");
      expect(document.activeElement).toBe(stage);
    }
  });

  it("leaves the keyboard on its button where the plan stands beside the checklist", async () => {
    onScreen(1024);
    await openSheet();
    const button = panel().getByRole("button", { name: "Locate note 3 on floor plan" });
    button.focus();
    fireEvent.click(button);
    expect(standsOut()).toEqual([id(26), id(27)]);
    expect(document.activeElement).toBe(button);
  });

  it("keeps the plan in view beside a checklist that its notes make long, and leaves another sheet's plan where it was", async () => {
    const stands = () => { const { position, alignSelf } = getComputedStyle(screen.getByRole("region", { name: "Room plan" })); return [position, alignSelf]; };
    for (const width of [768, 1440]) {
      onScreen(width);
      await openSheet();
      expect(stands(), String(width)).toEqual(["sticky", "start"]);
      // Nothing round it may be a scroll box, or it would stay in that and not in view.
      for (let round = screen.getByRole("region", { name: "Room plan" }).parentElement; round !== null; round = round.parentElement) expect(["", "visible", "clip"], round.className).toContain(getComputedStyle(round).overflow);
      cleanup();
      await openSheet(sheetOf([...TABLES, ...SEATED.map((chair) => ({ ...chair, note: undefined })), LOOSE]));
      expect(stands()[0], String(width)).not.toBe("sticky");
      cleanup(); document.querySelector("#the-page-s-own-css")?.remove();
    }
  });

  it("is said in letters of 16 px under the plan on every screen, with the buttons under it where the plan is narrow", async () => {
    for (const [width, below] of [[320, true], [390, true], [768, true], [1024, true], [1440, false]] as const) {
      onScreen(width);
      await openSheet();
      fireEvent.click(panel().getByRole("button", { name: "Locate note 3 on floor plan" }));
      const words = document.querySelector(".hkf-plan-footer > span");
      if (words === null) throw new Error("the plan has words under it");
      expect(words.textContent).toBe(`3 ${WHEELCHAIR}`);
      expect(getComputedStyle(words).fontSize, String(width)).toBe("16px");
      const clear = getComputedStyle(screen.getByRole("button", { name: "Clear selection" }));
      if (below) expect([getComputedStyle(words).flexBasis, clear.minHeight, clear.minWidth], String(width)).toEqual(["100%", "44px", "44px"]);
      cleanup(); document.querySelector("#the-page-s-own-css")?.remove();
    }
  });

  it("can be put away with the others where there are more than three, and stays as it was left", async () => {
    const words = ["Sesame", "Vegan", "Wheelchair", "Nuts"];
    const guests = (count: number) => sheetOf([...TABLES, ...SEATED.map((chair, n) => ({ ...chair, note: n < count ? words[n] : undefined })), LOOSE]);
    await openSheet(guests(4));
    expect(notes()).toHaveLength(4);
    fireEvent.click(panel().getByRole("button", { name: "Hide these notes" }));
    const kept = () => within(panel().getByRole("region", { name: "Notes on chairs" }));
    expect(kept().queryAllByRole("listitem")).toHaveLength(0);
    // Every page of the checklist, a search, another category and another stage: it stays away, and still says how many.
    fireEvent.click(panel().getByRole("button", { name: "Next setup items" }));
    fireEvent.change(panel().getByRole("searchbox"), { target: { value: "linen" } });
    fireEvent.change(panel().getByRole("combobox", { name: "Setup category" }), { target: { value: "dress" } });
    fireEvent.click(screen.getByRole("button", { name: /^04/u }));
    fireEvent.click(screen.getByRole("button", { name: /^02/u }));
    expect(kept().queryAllByRole("listitem")).toHaveLength(0);
    // The plan has the numbers all the same.
    expect(numbers(plan())).toHaveLength(4);
    fireEvent.click(kept().getByRole("button", { name: "Show the 4 notes on chairs" }));
    expect(notes()).toHaveLength(4);
    cleanup();
    await openSheet(guests(3));
    expect(notes()).toHaveLength(3);
    expect(panel().queryByRole("button", { name: /these notes|notes on chairs/u })).toBeNull();
  });

  it("has no heading where no chair has a note, nor on an older sheet without a saved plan", async () => {
    await openSheet(sheetOf([...TABLES, ...SEATED.map(({ note: _note, ...chair }) => chair), LOOSE]));
    expect(screen.queryByText("Notes on chairs")).toBeNull();
    expect(plan().querySelectorAll("[data-chair-note], [data-note-number], [data-line-to]")).toHaveLength(0);
    expect(screen.queryByText(/Numbers in circles/u)).toBeNull();
    cleanup();
    await openSheet(sheetOf(null));
    expect(screen.queryByText("Notes on chairs")).toBeNull();
  });
});

describe("a name on a chair in a row", () => {
  const ROWS = Array.from({ length: 40 }, (_, n) => piece(100 + n, "chair", 6 + (n % 10), 3 + Math.floor(n / 10)));
  /** Forty chairs in rows, one line for all of them, with what somebody typed on some. */
  const inRows = (typed: Readonly<Record<number, Pick<Piece, "label" | "note">>>): HallkeeperSheetV2 => {
    const chairs = ROWS.map((chair, n) => ({ ...chair, ...typed[n] })), base = sheetOf(chairs);
    const said = (words: readonly (string | undefined)[]) => [...new Set(words.flatMap((word) => (word === undefined ? [] : [word])))];
    const line = { key: "rows", name: "Banquet chair", category: "chair", qty: 40, afterDepth: 0, isAccessory: false, notes: said(chairs.map(({ note }) => note)).join(" · "), labels: said(chairs.map(({ label }) => label)), positions: at(chairs) };
    return HallkeeperSheetV2Schema.parse({ ...base, phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [line] }] }] });
  };
  const names = () => listed("Names on chairs");
  const line = () => panel().getByRole("checkbox", { name: /^Banquet chair/u }).textContent;
  const marked = (drawn: Element | null = plan()) => numbers(drawn).map(({ number, chair }) => [number, chair]);
  const paper = () => document.querySelector(".hk-print-only");
  /** Forty names, none like another. */
  const guest = (n: number): string => `${["Ada", "Ben", "Cora", "Dora", "Evan"][Math.floor(n / 8)] ?? ""} ${["Airlie", "Baird", "Cairns", "Doig", "Ewing", "Fyfe", "Geddes", "Hume"][n % 8] ?? ""}`;
  /** The same chairs as near to each other as in a real row. */
  const close = (sheet: HallkeeperSheetV2): HallkeeperSheetV2 => ({ ...sheet, floorPlan: sheet.floorPlan === undefined || sheet.floorPlan === null ? null : { ...sheet.floorPlan, objects: sheet.floorPlan.objects.map((chair, n) => ({ ...chair, x: 7 + (n % 10) * 0.55, z: 3 + Math.floor(n / 10) * 0.8 })) } });
  /** What stands over the words that are not surely a name. */
  const MAYBE = "Words on chairs that may be more than a name";
  const search = (value: string): void => { fireEvent.change(panel().getByRole("searchbox"), { target: { value } }); };
  /** What the page says under the search of whom it has found on the chairs. */
  const found = () => document.querySelector(".hkf-search-found")?.textContent;
  const GUESTS = ["Gregor Murray", "Isla Fraser", "No\u00EBl Reid", "Mairi Blair", "Callum Dunn"];
  const everybody = Object.fromEntries(GUESTS.map((label, n) => [n * 3, { label }]));

  it("has its number on the plan, where it was one of forty places at its line", async () => {
    await openSheet(inRows({ 13: { label: "Gregor Murray" } }));
    expect(names()).toEqual(["1Gregor Murray"]);
    expect(marked()).toEqual([["1", id(113)]]);
    expect(line()).not.toContain("Gregor Murray");
    expect(screen.queryByText("Notes on chairs")).toBeNull();
    expect(screen.getAllByText("Numbers in circles are names on chairs, not table numbers.")).toHaveLength(2);
    fireEvent.click(panel().getByRole("button", { name: "Locate name 1, Gregor Murray, on floor plan" }));
    expect(standsOut()).toEqual([id(113)]);
    expect(within(plan()).getByRole("button", { name: "Name 1: Gregor Murray" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("stands before the note on the same chair, in the list, at the line and on the printed copy", async () => {
    await openSheet(inRows({ 13: { label: "Mrs Brown", note: WHEELCHAIR }, 20: { note: SESAME } }));
    expect(notes()).toEqual([`1Mrs Brown: ${WHEELCHAIR}1 chair`, `2${SESAME}1 chair`]);
    expect(line()).toContain(`${SESAME} · Mrs Brown: ${WHEELCHAIR}`);
    expect(paper()?.querySelector(".hk-row-note")?.textContent).toBe(`${SESAME} · Mrs Brown: ${WHEELCHAIR}`);
  });

  it("does not hide a need among many names: the need is listed and marked, and the names wait to be asked for", async () => {
    await openSheet(inRows({ ...everybody, 31: { label: "Anna Boyd, nut allergy" } }));
    expect(notes()).toEqual(["1Anna Boyd, nut allergy1 chair"]);
    expect(marked()).toEqual([["1", id(131)]]);
    expect(within(panel().getByRole("region", { name: "Names on chairs" })).queryAllByRole("listitem")).toHaveLength(0);
    // Nobody can tell every need from a name: the list that is put away says so.
    expect(panel().getByRole("region", { name: "Names on chairs" }).textContent).toContain("A need can be typed as a name. Read these too.");
    fireEvent.click(panel().getByRole("button", { name: "Show the 5 names on chairs" }));
    expect(names()).toEqual(GUESTS.map((name, n) => `${String(n + 2)}${name}`));
    expect([...document.querySelectorAll(".hkf-note-number.is-name")].map(({ textContent }) => textContent)).toEqual(GUESTS.map((_name, n) => String(n + 2)));
    // The need is painted last, over the names, filled where they are only outlined.
    expect(numbers(plan()).map(({ number, mark }) => [number, mark.querySelector("rect")?.getAttribute("fill")]))
      .toEqual([...GUESTS.map((_name, n) => [String(n + 2), "#fffdf7"]), ["1", "#986246"]]);
    // The one that is looked for stays on the plan when the names are put away again.
    fireEvent.click(panel().getByRole("button", { name: "Locate name 4, No\u00EBl Reid, on floor plan" }));
    fireEvent.click(panel().getByRole("button", { name: "Hide these names" }));
    expect(marked()).toEqual([["1", id(131)], ["4", id(106)]]);
    expect(standsOut()).toEqual([id(106)]);
  });

  /** The numbers on the printed seating plan, each with the chair that it is drawn at. */
  const seating = () => [...paper()?.querySelectorAll("[data-seat-number]") ?? []].map((mark) => [mark.getAttribute("data-seat-number"), mark.getAttribute("data-at")]);
  const region = (name = "Names on chairs") => within(panel().getByRole("region", { name }));
  const seats = () => region().queryAllByRole("button", { name: /on floor plan$/u });
  it("on every seat: the plan has the need alone and the name that is pressed, and the printed seating plan has every number at its chair", async () => {
    // An aisle after the fifth chair of each row, one chair without a name, and one that somebody drew back.
    const sheet = close(inRows(Object.fromEntries(Array.from({ length: 40 }, (_, n) => [n, n === 12 ? {} : { label: n === 31 ? "Anna Boyd, nut allergy" : guest(n) }]))));
    await openSheet({ ...sheet, floorPlan: sheet.floorPlan === undefined || sheet.floorPlan === null ? null : { ...sheet.floorPlan, objects: sheet.floorPlan.objects.map((chair, n) => ({ ...chair, x: chair.x + (n % 10 < 5 ? 0 : 1.2), z: chair.z + (n === 23 ? 0.2 : 0) })) } });
    expect(region().queryAllByRole("listitem")).toHaveLength(0);
    fireEvent.click(panel().getByRole("button", { name: "Show the 38 names on chairs" }));
    /** The need is the first, then the names as the rows are read: the chair that was drawn back comes after the rest of its row. */
    const turn = (n: number): number => (n === 23 ? 29.5 : n), named = Array.from({ length: 40 }, (_, n) => n).filter((n) => n !== 12 && n !== 31).sort((a, b) => turn(a) - turn(b));
    const number = (n: number): number => (n === 31 ? 1 : named.indexOf(n) + 2);
    expect(names()).toEqual(named.map((n) => `${String(number(n))}${guest(n)}`));
    expect(region().getByText("A need can be typed as a name. Read these too. Press the pin beside one to see its chair.").tagName).toBe("P");
    for (const drawn of [plan(), paper()]) {
      expect(marked(drawn)).toEqual([["1", id(131)]]);
      expect(drawn?.parentElement?.textContent).toContain("Numbers in circles are notes on chairs, not table numbers.");
    }
    // On paper each number stands at its own chair, and its words stand after the plan under the same number.
    expect(new Map(seating().map(([at, chair]) => [chair, at]))).toEqual(new Map([...named, 31].map((n) => [id(100 + n), String(number(n))])));
    // The need alone has a ring, and what a ring is stands under the plan.
    const large = paper()?.querySelector(".hk-seating-plan");
    expect([...large?.querySelectorAll("[data-seat-number]") ?? []].filter((mark) => mark.querySelector("circle:not([r='0.9'])") !== null).map((mark) => mark.getAttribute("data-seat-number"))).toEqual(["1"]);
    expect(large?.querySelector("p")?.textContent).toBe("Each number is at its chair, and its words are in the list after this plan. A number in a ring is a note. The room is turned a quarter: its north wall is on the right.");
    const blocks = [...paper()?.querySelectorAll(".hk-chair-notes, .hk-seating-plan") ?? []];
    expect(blocks.map((block) => block.querySelector("h3")?.textContent)).toEqual(["Notes on chairs", "Seating plan", "Notes on chairs", "Names on chairs \u00B7 38"]);
    expect([...blocks.at(-1)?.querySelectorAll("li") ?? []].map(({ textContent }) => textContent)).toEqual(named.map((n) => `${String(number(n))}${guest(n)}`));
    expect(blocks.at(-1)?.textContent).toContain("A need can be typed as a name. Read these too.");
    // Whoever is pressed has a number on the plan, and keeps it when the names are put away.
    fireEvent.click(panel().getByRole("button", { name: `Locate name ${String(number(23))}, ${guest(23)}, on floor plan` }));
    expect([standsOut(), marked()]).toEqual([[id(123)], [["1", id(131)], [String(number(23)), id(123)]]]);
    expect(document.querySelector(".hkf-plan-footer")?.textContent).toContain(guest(23));
    fireEvent.click(panel().getByRole("button", { name: "Hide these names" }));
    expect([seats(), standsOut(), marked()]).toEqual([[], [id(123)], [["1", id(131)], [String(number(23)), id(123)]]]);
    // The print is of the plan that is approved and not of what somebody looks at: it has the need alone.
    expect(marked(paper())).toEqual([["1", id(131)]]);
    fireEvent.click(panel().getByRole("button", { name: "Locate note 1 on floor plan" }));
    expect([standsOut(), marked()]).toEqual([[id(131)], [["1", id(131)]]]);
  });

  it("has its number on its own chair on the printed seating plan, or a line from that chair to it", async () => {
    // One of them was typed with two spaces: the paper has one, and the chair its number all the same.
    const sheet = close(inRows(Object.fromEntries(Array.from({ length: 40 }, (_, n) => [n, { label: n === 5 ? "Ada  Fyfe" : guest(n) }]))));
    await openSheet(sheet);
    const drawn = paper()?.querySelector("[data-seating-plan]"), marks = [...drawn?.querySelectorAll("[data-seat-number]") ?? []];
    expect(marks).toHaveLength(40);
    const of = (element: Element | null | undefined, name: string): number => Number(element?.getAttribute(name));
    const chairs = [...drawn?.querySelectorAll("polygon") ?? []].map((polygon) => (polygon.getAttribute("points") ?? "").split(" ").map((point) => point.split(",").map(Number)));
    const over = marks.map((mark) => {
      const text = mark.querySelector("text"), [x, y] = [of(text, "x"), of(text, "y")];
      expect(mark.querySelector("circle[r='0.9']")).toBeNull();
      // The first polygon is the room.
      return chairs.slice(1).findIndex((corners) => { const xs = corners.map(([at]) => at ?? NaN), ys = corners.map(([, at]) => at ?? NaN); return x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys); });
    });
    expect(over.map((n) => id(100 + n))).toEqual(marks.map((mark) => mark.getAttribute("data-at")));
    // The room is turned with its walls: the north one is on the right, and the front row beside it, the seat by the west wall at the top.
    expect([...drawn?.querySelectorAll("text") ?? []].slice(0, 4).map(({ textContent }) => textContent)).toEqual(["West wall", "East wall", "South wall", "North wall"]);
    const at = (seat: number): readonly [number, number] => { const text = drawn?.querySelector(`[data-at="${id(100 + seat)}"] text`); return [of(text, "x"), of(text, "y")]; };
    const [[x, y], [alongX, alongY], [behindX, behindY]] = [at(0), at(9), at(30)];
    expect([Math.abs(alongX - x) < 1, alongY > y + 50, behindX < x - 50, Math.abs(behindY - y) < 1]).toEqual([true, true, true, true]);
    expect(drawn?.querySelectorAll("line")).toHaveLength(0);
  });

  it("has its number on the plan up to twelve, and from the thirteenth on a seating plan of their own on paper", async () => {
    for (const many of [12, 13]) {
      await openSheet(inRows(Object.fromEntries(Array.from({ length: many }, (_, n) => [n, { label: guest(n) }]))));
      fireEvent.click(panel().getByRole("button", { name: `Show the ${String(many)} names on chairs` }));
      expect([numbers(plan()).length, numbers(paper()).length, names().length, seating().length]).toEqual(many === 12 ? [12, 12, 12, 0] : [0, 0, 13, 13]);
      expect(region().getByText(/^A need can be typed as a name\./u).textContent?.includes("Press the pin")).toBe(many === 13);
      cleanup();
    }
  });

  it("stays put away under a search that finds a good part of the hall, and leaves of a full one whom it finds", async () => {
    await openSheet(inRows(Object.fromEntries(Array.from({ length: 40 }, (_, n) => [n, { label: guest(n) }]))));
    // Eight are called Ada: they stand open. One letter finds nobody yet.
    search("ada");
    expect(names()).toEqual(Array.from({ length: 8 }, (_, n) => `${String(n + 1)}${guest(n)}`));
    search("a");
    expect([seats().length, region().getByRole("button").textContent]).toEqual([0, "Show the 35 names found on chairs"]);
    expect(found()).toBe("Found on chairs: 35 names.");
    // What finds many finds them for whoever opens the list, and it is of those alone.
    search("ai");
    fireEvent.click(region().getByRole("button", { name: "Show the 15 names found on chairs" }));
    expect([seats().length, region().getByText("15 of 40 found").tagName]).toEqual([15, "SPAN"]);
    // One who is found is a press away from the plan.
    search("evan hume");
    expect(names()).toEqual(["40Evan Hume"]);
    fireEvent.click(panel().getByRole("button", { name: "Locate name 40, Evan Hume, on floor plan" }));
    expect(marked()).toEqual([["40", id(139)]]);
  });

  it("is on the printed copy with all the others, each with its number, whether or not the screen shows them", async () => {
    await openSheet(inRows({ ...everybody, 31: { label: "Anna Boyd, nut allergy" } }));
    expect([...paper()?.querySelectorAll(".hk-chair-notes") ?? []].map((block) => block.textContent?.replaceAll("\u00A0", " "))).toEqual([
      "Notes on chairs1Anna Boyd, nut allergy (1 chair)", `Names on chairs \u00B7 5A need can be typed as a name. Read these too.${GUESTS.map((name, n) => `${String(n + 2)}${name}`).join("")}`,
    ]);
    expect([marked(paper()).length, seating()]).toEqual([6, []]);
  });

  it("is found by a search for it, which finds the guest and the line that the chair is in", async () => {
    await openSheet(inRows({ ...everybody, 31: { label: "Anna Boyd, nut allergy" } }));
    search("no\u00EBl");
    expect(line()).toContain("Banquet chair");
    expect([names(), region().getByText("1 of 5 found").tagName, region().queryByRole("button", { name: /^(?:Show|Hide)/u })]).toEqual([["4No\u00EBl Reid"], "SPAN", null]);
    fireEvent.click(panel().getByRole("button", { name: "Locate name 4, No\u00EBl Reid, on floor plan" }));
    expect(standsOut()).toEqual([id(106)]);
    // No search puts a need away, and one that finds no name leaves the names as they were.
    expect(notes()).toEqual(["1Anna Boyd, nut allergy1 chair"]);
    search("easel");
    expect([region().queryAllByRole("listitem").length, region().getByRole("button").textContent, notes()]).toEqual([0, "Show the 5 names on chairs", ["1Anna Boyd, nut allergy1 chair"]]);
  });

  it("is found however it is typed: without its accent or its apostrophe, with two spaces, the surname first", async () => {
    await openSheet(inRows({ ...everybody, 38: { label: "Aoife O\u2019Neill" } }));
    for (const [typed, who] of [["Noel Reid", "3No\u00EBl Reid"], ["isla  fraser", "2Isla Fraser"], ["Fraser Isla", "2Isla Fraser"], [" Fraser, Isla ", "2Isla Fraser"], ["oneill", "6Aoife O\u2019Neill"], ["O'Neill", "6Aoife O\u2019Neill"]] as const) {
      search(typed);
      expect([names(), found()], typed).toEqual([[who], "Found on chairs: 1 name."]);
    }
  });

  it("says that no chair has the words, in a place that a screen reader knows from before", async () => {
    await openSheet(inRows(everybody));
    const place = panel().getAllByRole("status").find((one) => one.classList.contains("hkf-search-found"));
    expect(place?.textContent).toBe("");
    search("Noel Murray");
    expect(place?.textContent).toBe("No chair has these words on it.");
    search("reid");
    expect(place?.textContent).toBe("Found on chairs: 1 name.");
    search("   ");
    expect(place?.textContent).toBe("");
    expect(within(panel().getByRole("region", { name: "Names on chairs" })).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("is looked for at its table, whose number stands on it on the plan and on both plans of the printed copy", async () => {
    // Ten chairs stand round each of the two, and look at it.
    const round = TABLES.flatMap(({ x, z }, table) => Array.from({ length: 10 }, (_, n) => piece(10 + table * 10 + n, "chair", x + 1.19 * Math.sin((n * Math.PI) / 5), z - 1.19 * Math.cos((n * Math.PI) / 5), { rotationY: Math.PI - (n * Math.PI) / 5, label: guest(table * 10 + n) })));
    await openSheet(sheetOf([...TABLES.map((table, n) => ({ ...table, label: n === 0 ? "Table 7" : "Friends of the bride and of the groom" })), ...round]));
    const called = (drawn: Element | null) => [...drawn?.querySelectorAll("[data-table-name]") ?? []].map((name) => [name.getAttribute("data-table-name"), name.textContent]);
    const sheets = [plan(), ...paper()?.querySelectorAll("svg") ?? []];
    expect(sheets.map(called)).toEqual([[[id(1), "7"]], [[id(1), "7"]], [[id(1), "7"]]]);
    expect(paper()?.querySelector(".hk-seating-plan")?.textContent).toContain("No room to name on this plan: Friends of the bride and of the groom.");
  });

  it("stands as far from the panel's edge as the search field above it, and a list's heading as far from the right as from the left", async () => {
    onScreen(390);
    await openSheet(inRows(everybody));
    search("reid");
    const of = (one: string): CSSStyleDeclaration => { const element = document.querySelector(one); if (element === null) throw new Error(one); return getComputedStyle(element); };
    expect([of(".hkf-search-found").marginLeft, of(".hkf-search-found").marginRight]).toEqual([of(".hkf-search").marginLeft, of(".hkf-search").marginRight]);
    expect(parseFloat(of(".hkf-chair-notes").paddingRight) + parseFloat(of(".hkf-chair-notes-head").paddingRight)).toBe(parseFloat(of(".hkf-chair-notes").paddingLeft));
  });

  it("leaves of an open list what the search finds, and all of it again afterwards", async () => {
    await openSheet(inRows(everybody));
    fireEvent.click(panel().getByRole("button", { name: "Show the 5 names on chairs" }));
    const before = marked();
    search("dunn");
    expect(names()).toEqual(["5Callum Dunn"]);
    // The plan keeps its numbers where they were.
    expect(marked()).toEqual(before);
    search("easel");
    expect([region().queryAllByRole("listitem").length, region().getByText("0 of 5 found").tagName]).toEqual([0, "SPAN"]);
    search("");
    expect(names()).toHaveLength(5);
  });

  it("is picked out among the notes, which all stay", async () => {
    await openSheet(inRows({ ...everybody, 31: { label: "Anna Boyd, nut allergy" }, 33: { label: "Isla Hume", note: "Uses a wheelchair" }, 35: { label: "Speaker 1" } }));
    search("isla");
    expect(notes()).toEqual(["1Anna Boyd, nut allergy1 chair", "2Isla Hume: Uses a wheelchair1 chair \u00B7 found"]);
    expect(found()).toBe("Found on chairs: 1 note, 1 name.");
    search("speaker");
    expect([listed(MAYBE), found()]).toEqual([["3Speaker 1found"], "Found on chairs: 1 that may be more than a name."]);
  });

  it("is found in a list of notes that was put away", async () => {
    await openSheet(inRows(Object.fromEntries(["Sesame", "Vegan", "Wheelchair", "Nuts"].map((note, n) => [n, { label: `Guest${"ABCD"[n] ?? ""} Baird`, note }]))));
    fireEvent.click(panel().getByRole("button", { name: "Hide these notes" }));
    search("vegan");
    expect(notes()).toEqual(["2GuestB Baird: Vegan1 chair"]);
    search("");
    expect(within(panel().getByRole("region", { name: "Notes on chairs" })).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("comes after the words that may be more than a name, and those after every note", async () => {
    await openSheet(inRows({ ...everybody, 1: { label: "Speaker 1" }, 2: { label: "Smith party" }, 31: { label: "Anna Boyd, nut allergy" } }));
    expect(panel().getAllByRole("region").map((region) => region.querySelector("h3")?.textContent)).toEqual(["Notes on chairs", MAYBE, "Names on chairs"]);
    expect(notes()).toEqual(["1Anna Boyd, nut allergy1 chair"]);
    // One or two stand open, with what they are to be read for, and are no notes: outlined, on the plan too.
    expect(listed(MAYBE)).toEqual(["2Speaker 1", "3Smith party"]);
    expect(panel().getByRole("region", { name: MAYBE }).textContent).toContain("Read each one: it can ask for something.");
    expect(numbers(plan()).map(({ number, mark }) => [number, mark.querySelector("rect")?.getAttribute("fill")])).toEqual([["2", "#fffdf7"], ["3", "#fffdf7"], ["1", "#986246"]]);
    fireEvent.click(panel().getByRole("button", { name: "Locate words 2, Speaker 1, on floor plan" }));
    expect(standsOut()).toEqual([id(101)]);
    expect(within(plan()).getByRole("button", { name: "Words 2: Speaker 1" }).getAttribute("aria-pressed")).toBe("true");
    expect(plan().parentElement?.textContent).toContain("Numbers in circles are notes and words on chairs, not table numbers.");
    expect([...paper()?.querySelectorAll(".hk-chair-notes") ?? []].map((block) => block.textContent?.replaceAll("\u00A0", " "))).toEqual([
      "Notes on chairs1Anna Boyd, nut allergy (1 chair)", `${MAYBE} \u00B7 2Read each one: it can ask for something.2Speaker 13Smith party`,
      `Names on chairs \u00B7 5A need can be typed as a name. Read these too.${GUESTS.map((name, n) => `${String(n + 4)}${name}`).join("")}`,
    ]);
    expect(paper()?.textContent).toContain("Numbers in circles are notes, names and other words on chairs, not table numbers.");
  });

  it("keeps the numbers of words that may be more than a name off the plan until somebody asks for them", async () => {
    await openSheet(inRows({ 0: { label: "Anna Boyd, nut allergy" }, ...Object.fromEntries([2, 4, 6, 8].map((n) => [n, { label: `Speaker ${String(n)}` }])) }));
    expect(marked()).toEqual([["1", id(100)]]);
    fireEvent.click(region(MAYBE).getByRole("button", { name: "Show the words on 4 chairs" }));
    // The need is painted last, over all others.
    expect(marked()).toEqual([["2", id(102)], ["3", id(104)], ["4", id(106)], ["5", id(108)], ["1", id(100)]]);
  });

  it("does not bury the one allergy under a list that is typed in a way nobody can read as names", async () => {
    const seats = Object.fromEntries(Array.from({ length: 40 }, (_, n) => [n, n === 27 ? { label: `Guest ${String(n + 1)}`, note: "Nut allergy, has an epi-pen" } : { label: `Guest ${String(n + 1)}` }]));
    await openSheet(close(inRows(seats)));
    expect(notes()).toEqual(["1Guest 28: Nut allergy, has an epi-pen1 chair"]);
    // Thirty-nine others wait to be asked for, and the plan has the one number.
    fireEvent.click(region(MAYBE).getByRole("button", { name: "Show the words on 39 chairs" }));
    expect(listed(MAYBE)).toEqual(Array.from({ length: 40 }, (_, n) => n).filter((n) => n !== 27).map((n, place) => `${String(place + 2)}Guest ${String(n + 1)}`));
    expect(marked()).toEqual([["1", id(127)]]);
    fireEvent.click(region(MAYBE).getByRole("button", { name: "Hide these words" }));
    expect(region(MAYBE).queryAllByRole("listitem")).toHaveLength(0);
  });

  it("keeps its note only while the note holds, and its name for good: once the venue has changed the line, every place says so and not the old words", async () => {
    const sheet = inRows({ 13: { label: "Mrs Brown", note: WHEELCHAIR } }), changed = "Not coming. Leave all chairs in.", now = `Mrs Brown: ${PLAN_NOTE_CHANGED}`;
    await openSheet({ ...sheet, phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, notes: changed })) })) })),
      lineChanges: { version: 1, eventId: null, mayChange: false, otherPlans: [], lines: [{ rowKey: "rows", onPlan: 40, noteChanged: true }], made: [] } });
    expect(notes()).toEqual([`1${now}1 chair`]);
    expect([line()?.includes(changed), document.body.textContent?.includes(WHEELCHAIR)]).toEqual([true, false]);
    expect(paper()?.querySelector(".hk-chair-notes li")?.textContent).toBe(`1${now} (1 chair)`);
    fireEvent.click(panel().getByRole("button", { name: "Locate note 1 on floor plan" }));
    expect(standsOut()).toEqual([id(113)]);
    expect(document.querySelector(".hkf-plan-footer")?.textContent).toContain(now);
    expect(within(plan()).getByRole("button", { name: `Note 1: ${now}` }).querySelector("title")?.textContent).toBe(now);
    expect(document.body.innerHTML).not.toContain(WHEELCHAIR);
    // She is found by her name, and by no words that hold no more.
    search("brown");
    expect(found()).toBe("Found on chairs: 1 note.");
    search("wheelchair");
    expect(found()).toBe("No chair has these words on it.");
  });

  it("is not printed for the name of its model, and a table's name is", async () => {
    await openSheet(inRows({ 13: { label: "banquet chair" } }));
    expect([panel().queryByRole("region", { name: "Names on chairs" }), numbers(plan())]).toEqual([null, []]);
    cleanup();
    const seated = sheetOf([...TABLES, ...SEATED, PIPER]);
    await openSheet({ ...seated, phases: seated.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => (row.key === "tables" ? { ...row, labels: ["Table 1", "Table 2", "Round table"] } : row)) })) })) });
    expect(paper()?.querySelector(".hk-row-dressing")?.textContent).toBe("Tables 1–2");
  });
});
