import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SCOTTISH_GANGWAY_GUIDANCE, type GangwayReviewItem, type HallkeeperSheetV2 } from "@omnitwin/types";
import { SheetGangways } from "../SheetGangways.js";

afterEach(cleanup);

const TABLES: Readonly<Record<string, string>> = { "gangway:zMin:g-1+wall:zMin": "Table 11", "gangway:zMin:g-2+wall:zMin": "Table 4" };
const item = (id: string, gangway: string, widthM: number, overrides: Partial<GangwayReviewItem> = {}): GangwayReviewItem => ({
  id, gangway, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, pieceIds: [], sides: [gangway, `${TABLES[id] ?? "the round"}'s chairs`], status: "open",
  location: { kind: "segment", from: { x: 0, z: 0 }, to: { x: 0, z: widthM } }, ...overrides,
});
const accepted = { status: "approved", reviewer: "Graham Hall", decidedAt: "2026-06-19T09:40:00.000Z" } as const;
type Sheet = Pick<HallkeeperSheetV2, "gangwayReview" | "approval" | "venue">;
const sheet = (items: GangwayReviewItem[] | null, approved = true): Sheet => ({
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
    // The page has no plan with the gangways on it: beside what each place is, is the only thing that says where. One with a note stands alone.
    expect(screen.getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^The window wall: 0\.66 m, between the window wall and Table 11's chairs\. Accepted by Graham Hall, .*10:40\. Keep the trolley out of it$/u),
      expect.stringMatching(/^The window wall: 0\.72 m, between the window wall and Table 4's chairs\. Accepted by Graham Hall, .*10:40\. Keep the trolley out of it$/u),
    ]);
    expect(screen.getByText(/^Under the 1\.1 m of the guidance/u)).toBeTruthy();
    expect(document.querySelector("details")?.open).toBe(false);
  });

  it("are always open on paper, and name the tables that share a line", () => {
    render(<SheetGangways data={sheet([
      item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66, accepted), item("gangway:zMin:g-2+wall:zMin", "the window wall", 0.72, accepted),
    ])} paper />);
    expect(screen.getByRole("listitem").textContent).toMatch(/^The window wall: 2 places, the narrowest 0\.66 m, between the window wall and the chairs of Table 11 and Table 4\. Accepted by /u);
    expect(document.querySelector("details")).toBeNull();
    expect(screen.getByRole("heading", { level: 3, name: "Tight gangways" })).toBeTruthy();
  });

  it("give a decision made at another width with that width and its version, and no number of a wall that no plan here shows", () => {
    render(<SheetGangways data={sheet([
      item("gangway:zMin:g-1+wall:zMin", "the wall", 0.86, { ...accepted, decidedWidthM: 0.9, decidedOnVersion: 1 }), item("gangway:xMin:g-3+wall:xMin", "the wall", 0.9, accepted),
    ])} paper />);
    expect(screen.getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^The wall: 0\.86 m, between the wall and Table 11's chairs\. Accepted at 0\.90 m by Graham Hall, .*10:40, on version 1\.$/u),
      expect.stringMatching(/^The wall: 0\.90 m, between the wall and the round's chairs\. Accepted by Graham Hall, .*10:40\.$/u),
    ]);
  });

  it("say that nobody decided on one, before the approval and after it", () => {
    const open = [item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66)];
    const { rerender } = render(<SheetGangways data={sheet(open)} />);
    expect(document.body.textContent).toContain("The layout was approved without a decision on it.");
    rerender(<SheetGangways data={sheet(open, false)} />);
    expect(document.body.textContent).toContain("The venue decides on it before the layout is approved.");
  });

  it("are not spoken of where there is none, or no list came", () => {
    const { container, rerender } = render(<SheetGangways data={sheet([])} />);
    expect(container.innerHTML).toBe("");
    rerender(<SheetGangways data={sheet(null)} />);
    expect(container.innerHTML).toBe("");
  });
});
