import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, sheetNoteMarkers, type HallkeeperFloorPlan, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";

// ---------------------------------------------------------------------------
// A note on one guest's chair at a table. The setup list counts the chair in
// its table's line, so the note was nowhere on the page nor on its own print,
// while the PDF of the same sheet had it.
// ---------------------------------------------------------------------------

vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useSheetReviewStatus.js", () => ({ useSheetReviewStatus: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({ useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }) }));
vi.mock("../../lib/progress-sync-queue.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../lib/progress-sync-queue.js")>(), listPendingProgress: vi.fn().mockResolvedValue([]),
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
const notes = () => within(panel().getByRole("region", { name: "On chairs at the tables" })).getAllByRole("listitem").map((item) => item.textContent);
const BOTH = [`2${SESAME}1 chair`, `3${WHEELCHAIR}2 chairs`];
const plan = () => screen.getByRole("group", { name: "Interactive saved floor plan" });
const standsOut = (): (string | null)[] => [...plan().querySelectorAll('[data-highlighted="true"]')].map((footprint) => footprint.getAttribute("data-footprint-id"));
/** Which of the two a phone shows. */
const inView = (): string | null | undefined => document.querySelector(".hkf-work-area")?.getAttribute("data-phone-view");

describe("the planner's note on a guest's chair at a table", () => {
  it("stands above the setup list, once, with how many chairs have it, and not where a line says a note already", async () => {
    await openSheet();
    expect(notes()).toEqual(BOTH);
    const block = panel().getByRole("region", { name: "On chairs at the tables" });
    expect(block.compareDocumentPosition(panel().getByRole("checkbox", { name: /^Round table/u })) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("stays on every page of the list, under a search, among what remains and in another category", async () => {
    await openSheet();
    fireEvent.click(panel().getByRole("button", { name: "Next setup items" }));
    expect(panel().queryByRole("checkbox", { name: /^Round table/u })).toBeNull();
    expect(notes()).toEqual(BOTH);
    fireEvent.change(panel().getByRole("searchbox"), { target: { value: "Easel 6" } });
    expect(notes()).toEqual(BOTH);
    fireEvent.click(panel().getByRole("checkbox", { name: "Remaining" }));
    expect(notes()).toEqual(BOTH);
    fireEvent.change(panel().getByRole("combobox", { name: "Setup category" }), { target: { value: "dress" } });
    expect(notes()).toEqual(BOTH);
  });

  it("wears the printed sheet's number, on the plan at its own chairs and on the copy this page prints", async () => {
    const sheet = await openSheet();
    expect([...sheetNoteMarkers(sheet)]).toEqual([["Keep the aisle clear", 1], [SESAME, 2], [WHEELCHAIR, 3], ["By the door", 4]]);
    const paper = document.querySelector<HTMLElement>(".hk-print-only");
    expect(paper?.querySelector(".hk-chair-notes")?.textContent).toBe(`On chairs at the tables2${SESAME} (1 chair)3${WHEELCHAIR} (2 chairs)`);
    for (const drawn of [plan(), paper]) expect([...drawn?.querySelectorAll("[data-chair-note]") ?? []].map((mark) => mark.querySelector("text")?.textContent)).toEqual(["2", "3", "3"]);
    // Nobody presses paper.
    expect(paper?.querySelectorAll("[data-chair-note][role=button]")).toHaveLength(0);
  });

  it("is found on the plan: a phone turns to it, its chairs alone stand out, and its words stand under it", async () => {
    await openSheet();
    expect(inView()).toBe("work");
    fireEvent.click(panel().getByRole("button", { name: "Locate note 3 on floor plan" }));
    expect(inView()).toBe("plan");
    expect(standsOut()).toEqual([id(26), id(27)]);
    const under = document.querySelector(".hkf-plan-footer");
    expect(under?.textContent).toContain(`3 ${WHEELCHAIR}`);
    // The sought number is drawn over its neighbours'.
    expect([...plan().querySelectorAll("[data-chair-note]")].map((mark) => [mark.getAttribute("data-chair-note"), mark.querySelector("text")?.getAttribute("fill")])).toEqual([["2", "#986246"], ["3", "#fffdf7"], ["3", "#fffdf7"]]);

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(standsOut()).toEqual([]);
    expect(under?.textContent).toContain("Select furniture to find its setup check");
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

  it("has no heading where no such chair has a note, nor on an older sheet without a saved plan", async () => {
    await openSheet(sheetOf([...TABLES, ...SEATED.map(({ note: _note, ...chair }) => chair), PIPER]));
    expect(screen.queryByText("On chairs at the tables")).toBeNull();
    expect(plan().querySelectorAll("[data-chair-note]")).toHaveLength(0);
    cleanup();
    await openSheet(sheetOf(null));
    expect(screen.queryByText("On chairs at the tables")).toBeNull();
  });
});
