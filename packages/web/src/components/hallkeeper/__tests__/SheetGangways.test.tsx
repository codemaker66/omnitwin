import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SCOTTISH_GANGWAY_GUIDANCE, type GangwayReviewItem, type HallkeeperSheetV2 } from "@omnitwin/types";
import { InteractiveFloorPlan } from "../InteractiveFloorPlan.js";
import { SheetGangways } from "../SheetGangways.js";

afterEach(cleanup);

const TABLES: Readonly<Record<string, string>> = { "gangway:zMin:g-1+wall:zMin": "Table 11", "gangway:zMin:g-2+wall:zMin": "Table 4" };
const item = (id: string, gangway: string, widthM: number, overrides: Partial<GangwayReviewItem> = {}): GangwayReviewItem => ({
  id, gangway, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, pieceIds: [], sides: [gangway, `${TABLES[id] ?? "the round"}'s chairs`], status: "open",
  location: { kind: "segment", from: { x: 0, z: 0 }, to: { x: 0, z: widthM } }, ...overrides,
});
const accepted = { status: "approved", reviewer: "Graham Hall", decidedAt: "2026-06-19T09:40:00.000Z" } as const;
type Sheet = Pick<HallkeeperSheetV2, "gangwayReview" | "approval" | "venue" | "floorPlan">;
const PLAN: Sheet["floorPlan"] = { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }], objects: [] };
const sheet = (items: GangwayReviewItem[] | null, approved = true, floorPlan: Sheet["floorPlan"] = PLAN): Sheet => ({
  floorPlan,
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, timezone: "Europe/London" },
  approval: approved ? { version: 2, approvedAt: "2026-06-19T10:00:00.000Z", approverName: "Graham Hall" } : null,
  gangwayReview: items === null ? null : { items },
});

describe("the tight gangways on a setup sheet", () => {
  it("say where, how wide, who accepted it when, and the note for whoever sets the room", () => {
    render(<SheetGangways data={sheet([
      item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66, { ...accepted, decisionNote: "Keep the trolley out of it" }),
      item("gangway:zMin:g-2+wall:zMin", "the window wall", 0.72, { ...accepted, decisionNote: "Keep the trolley out of it" }),
    ])} />);
    // Each begins with its mark on the sheet's plan. One with a note stands alone.
    expect(screen.getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^1a The window wall: 0\.66 m, between the window wall and Table 11's chairs\. Accepted by Graham Hall, .*10:40\. Keep the trolley out of it$/u),
      expect.stringMatching(/^1b The window wall: 0\.72 m, between the window wall and Table 4's chairs\. Accepted by Graham Hall, .*10:40\. Keep the trolley out of it$/u),
    ]);
    expect(screen.getByText(/^The plan shows each by its mark\. Under the 1\.1 m of the guidance/u)).toBeTruthy();
    expect(document.querySelector("details")?.open).toBe(false);
  });

  it("are always open on paper, and name the tables that share a line", () => {
    render(<SheetGangways data={sheet([
      item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66, accepted), item("gangway:zMin:g-2+wall:zMin", "the window wall", 0.72, accepted),
    ])} paper />);
    expect(screen.getByRole("listitem").textContent).toMatch(/^1a, 1b The window wall: 2 places, the narrowest 0\.66 m, between the window wall and the chairs of Table 11 and Table 4\. Accepted by /u);
    expect(document.querySelector("details")).toBeNull();
    expect(screen.getByRole("heading", { level: 3, name: "Tight gangways" })).toBeTruthy();
  });

  it("give a decision made at another width with that width and its version, and tell two walls of one name apart by their marks", () => {
    render(<SheetGangways data={sheet([
      item("gangway:zMin:g-1+wall:zMin", "the wall", 0.86, { ...accepted, decidedWidthM: 0.9, decidedOnVersion: 1 }), item("gangway:xMin:g-3+wall:xMin", "the wall", 0.9, accepted),
    ])} paper />);
    expect(screen.getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^1 The wall: 0\.86 m, between the wall and Table 11's chairs\. Accepted at 0\.90 m by Graham Hall, .*10:40, on version 1\.$/u),
      expect.stringMatching(/^2 The wall: 0\.90 m, between the wall and the round's chairs\. Accepted by Graham Hall, .*10:40\.$/u),
    ]);
  });

  it("say that nobody decided on one, before the approval and after it", () => {
    const open = [item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66)];
    const { rerender } = render(<SheetGangways data={sheet(open)} />);
    expect(document.body.textContent).toContain("The layout was approved without a decision on it.");
    rerender(<SheetGangways data={sheet(open, false)} />);
    expect(document.body.textContent).toContain("The venue decides on it before the layout is approved.");
  });

  it("are not said to be shown on a sheet that has no plan", () => {
    render(<SheetGangways data={sheet([item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66, accepted)], true, null)} paper />);
    expect(screen.getByText(/^Under the 1\.1 m of the guidance/u)).toBeTruthy();
  });

  it("have their marks on the sheet's plan, the ones that the list begins with, on square plates", () => {
    const items = [
      item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66, { ...accepted, decisionNote: "Keep the trolley out of it" }), item("gangway:zMin:g-2+wall:zMin", "the window wall", 0.72),
      item("gangway:xMax:g-3+wall:xMax", "the door wall", 0.9),
    ];
    const { container } = render(<>
      <InteractiveFloorPlan floorPlan={PLAN} gangways={{ items }} room={{ widthM: 20, lengthM: 10 }} phases={[]} highlightedRowKey={null} onMarkerClick={() => undefined} />
      <SheetGangways data={sheet(items)} paper />
    </>);
    const drawn = [...container.querySelectorAll(".rev-plan__plate")];
    expect(drawn.map((one) => one.textContent)).toEqual(["1a", "1b", "2"]);
    expect(drawn.every((one) => one.getAttribute("data-square") === "true" && Number(one.querySelector("rect")?.getAttribute("rx")) < 10)).toBe(true);
    expect([...container.querySelectorAll(".hk-changes__mark")].map((one) => one.textContent)).toEqual(["1a", "1b", "2"]);
    // The list says each in words: the drawn marks are not read out a second time, and take no press from the pieces under them.
    expect(drawn[0]?.closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("are not spoken of where there is none, or no list came", () => {
    const { container, rerender } = render(<SheetGangways data={sheet([])} />);
    expect(container.innerHTML).toBe("");
    rerender(<SheetGangways data={sheet(null)} />);
    expect(container.innerHTML).toBe("");
  });
});
