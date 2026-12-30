import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TradesHallVenueStatus } from "../../../../hooks/use-trades-hall-venue.js";

const venue = vi.hoisted(() => ({ status: "trades-hall" as TradesHallVenueStatus }));
vi.mock("../../../../hooks/use-trades-hall-venue.js", () => ({
  useTradesHallVenueStatus: () => venue.status,
  useTradesHallVenue: () => venue.status === "trades-hall",
}));

const { CostsLensPanel } = await import("../CostsLensPanel.js");
const { useCostStore } = await import("../../../../stores/cost-store.js");
const { useCockpitStore } = await import("../../../../stores/cockpit-store.js");
const { usePlacementStore } = await import("../../../../stores/placement-store.js");
const { useLightingRigStore } = await import("../../../../stores/lighting-rig-store.js");
const fixtures = await import("./planner-truth-fixtures.js");

// ---------------------------------------------------------------------------
// The staff scenario's margin. A margin is the share of the TOTAL that is not
// cost, so the total is the cost ÷ (1 − margin): £1,000 of cost at 20% is
// £1,250, of which £250 is a fifth. Adding the percentage to the cost instead
// (£1,200) is a mark-up, and under the word "Margin" it showed a 30% margin
// as a total carrying 23%. At 100% no total exists, and the lens says so.
// ---------------------------------------------------------------------------

const NO_TOTAL_WORDS = "A margin of 100% leaves none of the price to cover the cost, so there is no total. Enter a margin below 100.";

beforeEach(() => {
  venue.status = "trades-hall";
  useLightingRigStore.getState().startNewLayout();
  fixtures.resetPlannerTruth();
  fixtures.openRoom(fixtures.plannerRoom());
  fixtures.viewAsStaff();
});

afterEach(() => {
  cleanup();
  useCostStore.getState().reset();
  useCockpitStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useLightingRigStore.getState().startNewLayout();
  fixtures.resetPlannerTruth();
});

/** The value beside a label in the panel's figures, or null when no row has that label. */
function figure(label: string): string | null {
  const rows = [...screen.getByTestId("costs-lens-panel").querySelectorAll(".lens-panel__metric")];
  const row = rows.find((one) => one.querySelector(".lens-panel__metric-label")?.textContent === label);
  return row?.querySelector(".lens-panel__metric-value")?.textContent ?? null;
}

function marginField(): HTMLInputElement {
  return screen.getByTestId<HTMLInputElement>("cost-margin");
}

function enterMargin(text: string): void {
  fireEvent.change(marginField(), { target: { value: text } });
}

function totalText(): string {
  return screen.getByTestId("cost-total").textContent ?? "";
}

describe("CostsLensPanel: the margin is a share of the total", () => {
  it("works a 30% margin out as 30% of the total, and the price per cover from that total", () => {
    useCockpitStore.getState().setPlannedGuestCount(100);
    render(<CostsLensPanel />);
    enterMargin("30");
    // £750 room hire + 100 covers × £45 = £5,250 of cost. £5,250 ÷ 0.7 = £7,500, and 30% of £7,500 is £2,250.
    expect(figure("Subtotal")).toBe("£5,250.00");
    expect(figure("Margin (30%)")).toBe("£2,250.00");
    expect(totalText()).toBe("Total at example rates£75.00 per cover£7,500.00");
    // 30% added to the cost instead is £6,825.00: a total that carries a 23% margin.
    expect(screen.getByTestId("costs-lens-panel").textContent).not.toContain("£6,825.00");
  });

  it("shows £250 of margin in £1,250 for £1,000 of cost at 20%", () => {
    render(<CostsLensPanel />);
    act(() => { useCostStore.getState().setRoomHireMinor(100000); });
    enterMargin("20");
    expect(figure("Subtotal")).toBe("£1,000.00");
    expect(figure("Margin (20%)")).toBe("£250.00");
    expect(totalText()).toBe("Total at example ratesSet guest count for price per cover£1,250.00");
  });

  it("shows no margin line at 0%, and the total is the cost", () => {
    render(<CostsLensPanel />);
    enterMargin("0");
    expect(figure("Margin (0%)")).toBeNull();
    expect(totalText()).toContain("£750.00");
  });

  it("says nothing under the margin field, and does not mark it, at any margin that has a total", () => {
    render(<CostsLensPanel />);
    const totals: string[] = [];
    for (const text of ["0", "1", "50", "99"]) {
      enterMargin(text);
      expect(screen.queryByTestId("cost-margin-no-total"), text).toBeNull();
      expect(marginField().getAttribute("aria-invalid"), text).toBeNull();
      expect(marginField().getAttribute("aria-describedby"), text).toBeNull();
      expect(screen.getByTestId("cost-rate-announcement").textContent, text).toBe("");
      totals.push(totalText());
    }
    expect(totals).toEqual([
      "Total at example ratesSet guest count for price per cover£750.00",
      "Total at example ratesSet guest count for price per cover£757.58",
      "Total at example ratesSet guest count for price per cover£1,500.00",
      "Total at example ratesSet guest count for price per cover£75,000.00",
    ]);
  });
});

describe("CostsLensPanel: a margin of 100% has no total", () => {
  it("shows no total, no margin amount and no price per cover, and never an infinite or a made-up figure", () => {
    useCockpitStore.getState().setPlannedGuestCount(100);
    render(<CostsLensPanel />);
    enterMargin("100");
    expect(useCostStore.getState().marginPercent).toBe(100);
    expect(marginField().value).toBe("100");
    expect(totalText()).toBe("Total at example ratesAt a 100% marginNo total");
    expect(totalText()).not.toMatch(/£|\d{3}\.|Infinity|NaN|∞|per cover/u);
    expect(figure("Margin (100%)")).toBeNull();
    // What the plan costs is still shown: only the total, which no price can be, is not.
    expect(figure("Subtotal")).toBe("£5,250.00");
    expect(screen.getByTestId("costs-lens-panel").textContent).not.toMatch(/Infinity|NaN|∞|£-|-£/u);
  });

  it("marks the margin field and says why under it, in words the field names as its description", () => {
    render(<CostsLensPanel />);
    enterMargin("100");
    const line = screen.getByTestId("cost-margin-no-total");
    expect(line.textContent).toBe(NO_TOTAL_WORDS);
    expect(line.className).toBe("lens-panel__field-hint");
    expect(marginField().getAttribute("aria-invalid")).toBe("true");
    expect(marginField().getAttribute("aria-describedby")).toBe(line.id);
    expect(line.id).not.toBe("");
  });

  it("holds a margin typed above 100 at 100, with the same words and no total", () => {
    render(<CostsLensPanel />);
    for (const text of ["150", "1000", "101"]) {
      enterMargin(text);
      expect(useCostStore.getState().marginPercent, text).toBe(100);
      expect(marginField().value, text).toBe("100");
      expect(screen.getByTestId("cost-margin-no-total").textContent, text).toBe(NO_TOTAL_WORDS);
      expect(totalText(), text).toBe("Total at example ratesAt a 100% marginNo total");
    }
  });

  it("takes the mark and the words away, and shows a total again, once the margin is under 100", () => {
    render(<CostsLensPanel />);
    enterMargin("100");
    expect(screen.getByTestId("cost-margin-no-total")).toBeTruthy();
    enterMargin("40");
    expect(screen.queryByTestId("cost-margin-no-total")).toBeNull();
    expect(marginField().getAttribute("aria-invalid")).toBeNull();
    expect(marginField().getAttribute("aria-describedby")).toBeNull();
    // £750 ÷ 0.6 = £1,250, of which £500 is 40%.
    expect(figure("Margin (40%)")).toBe("£500.00");
    expect(totalText()).toBe("Total at example ratesSet guest count for price per cover£1,250.00");
  });

  it("says it once in the polite region when the margin reaches 100%, again on another try, and clears it when a total is back", () => {
    render(<CostsLensPanel />);
    const region = screen.getByTestId("cost-rate-announcement");
    expect(region.getAttribute("role")).toBe("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");
    enterMargin("100");
    expect(region.textContent).toBe(`Margin (%). ${NO_TOTAL_WORDS}`);
    expect(region.children).toHaveLength(1);
    // Each time it is said it is a new node, so the same words are announced again.
    const first = region.firstElementChild;
    enterMargin("1000");
    expect(region.textContent).toBe(`Margin (%). ${NO_TOTAL_WORDS}`);
    expect(region.children).toHaveLength(1);
    expect(region.firstElementChild).not.toBe(first);
    enterMargin("40");
    expect(region.textContent).toBe("");
  });

  it("clears a rate field's announcement when the margin is then typed, as typing in any field does", () => {
    render(<CostsLensPanel />);
    const hire = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    fireEvent.focus(hire);
    fireEvent.change(hire, { target: { value: "abc" } });
    fireEvent.blur(hire);
    const region = screen.getByTestId("cost-rate-announcement");
    expect(region.textContent).toBe("Room hire (£). Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.");
    enterMargin("10");
    expect(region.textContent).toBe("");
  });

  it("shows the same words and no total when the lens opens with 100% already entered", () => {
    useCostStore.getState().setMarginPercent(100);
    render(<CostsLensPanel />);
    expect(screen.getByTestId("cost-margin-no-total").textContent).toBe(NO_TOTAL_WORDS);
    expect(marginField().getAttribute("aria-invalid")).toBe("true");
    expect(totalText()).toBe("Total at example ratesAt a 100% marginNo total");
  });

  it("shows a client and a visitor no margin, no example figure and none of this", () => {
    useCostStore.getState().setMarginPercent(100);
    for (const view of [fixtures.viewAsClient, fixtures.viewAsVisitor]) {
      view();
      render(<CostsLensPanel />);
      const text = screen.getByTestId("costs-lens-panel").textContent ?? "";
      expect(text).not.toMatch(/margin|£|No total/iu);
      expect(screen.queryByTestId("cost-margin")).toBeNull();
      expect(screen.queryByTestId("cost-margin-no-total")).toBeNull();
      cleanup();
    }
  });
});
