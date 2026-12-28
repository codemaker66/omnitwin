import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SCOTTISH_GANGWAY_GUIDANCE, type GangwayReviewItem, type HallkeeperSheetV2 } from "@omnitwin/types";
import { SheetGangways } from "../SheetGangways.js";

afterEach(cleanup);

const item = (id: string, gangway: string, widthM: number, overrides: Partial<GangwayReviewItem> = {}): GangwayReviewItem => ({
  id, gangway, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, pieceIds: [], sides: [], status: "open",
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
    expect(screen.getByRole("listitem").textContent).toMatch(/^The window wall: 2 places, the narrowest 0\.66 m\. Accepted by Graham Hall, .*10:40\. Keep the trolley out of it$/u);
    expect(screen.getByText(/^Under the 1\.1 m of the guidance/u)).toBeTruthy();
    expect(document.querySelector("details")?.open).toBe(false);
  });

  it("are always open on paper", () => {
    render(<SheetGangways data={sheet([item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66, accepted)])} paper />);
    expect(document.querySelector("details")).toBeNull();
    expect(screen.getByRole("heading", { level: 3, name: "Tight gangways" })).toBeTruthy();
  });

  it("say that nobody decided on one, before the approval and after it", () => {
    const open = [item("gangway:zMin:g-1+wall:zMin", "the window wall", 0.66)];
    const { rerender } = render(<SheetGangways data={sheet(open)} />);
    expect(document.body.textContent).toContain("The layout was approved without a decision on it.");
    rerender(<SheetGangways data={sheet(open, false)} />);
    expect(document.body.textContent).toContain("The venue decides on it before the layout is approved.");
  });

  it("are not spoken of where there is none, or nobody measured", () => {
    const { container, rerender } = render(<SheetGangways data={sheet([])} />);
    expect(container.innerHTML).toBe("");
    rerender(<SheetGangways data={sheet(null)} />);
    expect(container.innerHTML).toBe("");
  });
});
