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

beforeEach(() => {
  venue.status = "trades-hall";
  useLightingRigStore.getState().reset();
  fixtures.resetPlannerTruth();
  fixtures.openRoom(fixtures.plannerRoom());
});

afterEach(() => {
  cleanup();
  useCostStore.getState().reset();
  useCockpitStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useLightingRigStore.getState().reset();
  fixtures.resetPlannerTruth();
});

/**
 * Types keys into a field whose text is all selected, as a person tabbing in
 * does: the first key replaces it, each next key is added to what the field
 * shows after the one before. Returns the stored rate after each key: the
 * catering rate, unless another is read.
 */
function typeOver(field: HTMLInputElement, keys: string, read: () => number = () => useCostStore.getState().cateringPerCoverMinor): number[] {
  fireEvent.focus(field);
  const stored: number[] = [];
  let first = true;
  for (const key of keys) {
    fireEvent.change(field, { target: { value: first ? key : `${field.value}${key}` } });
    stored.push(read());
    first = false;
  }
  return stored;
}

function panelText(): string {
  return screen.getByTestId("costs-lens-panel").textContent ?? "";
}

describe("CostsLensPanel — clients and visitors never see an example price", () => {
  it("offers a visitor the events team's quote and no price at all", () => {
    useCockpitStore.getState().setPlannedGuestCount(100);
    useLightingRigStore.getState().setCount("par", 18);
    render(<CostsLensPanel />);
    expect(panelText()).not.toContain("£");
    expect(screen.queryByTestId("cost-total")).toBeNull();
    expect(screen.queryByTestId("cost-room-hire")).toBeNull();
    const ask = screen.getByTestId("costs-quote-ask");
    expect(ask.textContent).toBe("Ask us for a quote");
    expect(ask.getAttribute("href")).toMatch(/^mailto:info@tradeshallglasgow\.co\.uk\?/);
  });

  it("carries the plan's own numbers, VAT and compulsory charges into the drafted question", () => {
    useCockpitStore.getState().setPlannedGuestCount(120);
    render(<CostsLensPanel />);
    const href = decodeURIComponent(screen.getByTestId("costs-quote-ask").getAttribute("href") ?? "");
    expect(href).toContain("Could you quote for 120 guests in the Grand Hall, including VAT and any compulsory charges?");
    expect(href).toContain("/plan/config-1");
  });

  it("shows a signed-in client the same quote view", () => {
    fixtures.viewAsClient();
    render(<CostsLensPanel />);
    expect(screen.getByTestId("costs-quote")).toBeTruthy();
    expect(panelText()).not.toContain("£");
    expect(panelText()).not.toMatch(/example/i);
  });

  it("treats another venue's floor team as a client here", () => {
    fixtures.viewAsStaff();
    fixtures.openRoom(fixtures.plannerRoom("grand-hall", "Grand Hall", "venue-elsewhere"));
    venue.status = "other";
    render(<CostsLensPanel />);
    expect(screen.getByTestId("costs-quote")).toBeTruthy();
    expect(panelText()).not.toContain("£");
  });

  it("tells a visitor who to ask when the venue publishes no address", () => {
    venue.status = "other";
    fixtures.openRoom(fixtures.plannerRoom("grand-hall", "Grand Hall", "venue-elsewhere"));
    render(<CostsLensPanel />);
    expect(screen.queryByTestId("costs-quote-ask")).toBeNull();
    expect(screen.getByTestId("costs-quote-next").textContent).toBe("Ask the venue's events team when you send your enquiry.");
  });
});

describe("CostsLensPanel — venue staff keep the example scenario, marked as examples", () => {
  beforeEach(() => { fixtures.viewAsStaff(); });

  it("marks every rate as an example, not the venue's price", () => {
    render(<CostsLensPanel />);
    expect(screen.getByText("Cost scenario")).toBeTruthy();
    expect(screen.getByTestId("cost-example-note").textContent).toBe("Example rates, not the venue's prices. Replace them with real figures to plan.");
    // Example room hire £750, margin 0, empty layout, empty rig → £750.00.
    expect(screen.getByTestId("cost-total").textContent).toMatch(/Total at example rates/);
    expect(screen.getByTestId("cost-total").textContent).toMatch(/£750\.00/);
    expect(screen.getByText(/not a quote/i)).toBeTruthy();
  });

  it("adds no lighting hire for fixtures nobody added", () => {
    render(<CostsLensPanel />);
    expect(screen.queryByText("Lighting hire")).toBeNull();
  });

  it("re-totals when a rate is edited", () => {
    render(<CostsLensPanel />);
    fireEvent.change(screen.getByTestId("cost-room-hire"), { target: { value: "1000" } });
    expect(useCostStore.getState().roomHireMinor).toBe(100000);
    expect(screen.getByTestId("cost-total").textContent).toMatch(/£1,000\.00/);
  });

  it("adds the catering line from the planner's guest count (shared with Flow)", () => {
    useCockpitStore.getState().setPlannedGuestCount(100);
    render(<CostsLensPanel />);
    expect(screen.getByText("Catering")).toBeTruthy();
    // £750 room hire + 100 covers × £45 = £5,250.00
    expect(screen.getByTestId("cost-total").textContent).toMatch(/£5,250\.00/);
    expect(screen.getAllByText(/from guest count/i).length).toBeGreaterThan(0);
  });

  it("margin control writes the percent into the store", () => {
    render(<CostsLensPanel />);
    fireEvent.change(screen.getByTestId("cost-margin"), { target: { value: "10" } });
    expect(useCostStore.getState().marginPercent).toBe(10);
  });

  it("keeps a decimal point typed key by key and ends at that figure", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    fireEvent.focus(field);
    for (const typed of ["42", "42.", "42.5", "42.50"]) {
      fireEvent.change(field, { target: { value: typed } });
      expect(field.value).toBe(typed);
    }
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4250);
  });

  it("keeps text it cannot read as pounds, marked, with the rate as it was when the edit began", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    act(() => { useCostStore.getState().setCateringPerCoverMinor(1250); });
    typeOver(field, "abc");
    expect(field.value).toBe("abc");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(1250);
    fireEvent.blur(field);
    expect(field.value).toBe("12.50");
    expect(field.getAttribute("aria-invalid")).toBeNull();

    fireEvent.focus(field);
    for (const typed of ["1.234", "12.5.", "12..", "12345678"]) {
      fireEvent.change(field, { target: { value: typed } });
      expect(field.value).toBe(typed);
      expect(field.getAttribute("aria-invalid")).toBe("true");
      expect(useCostStore.getState().cateringPerCoverMinor).toBe(1250);
    }
    fireEvent.change(field, { target: { value: "12.75" } });
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(1275);
  });

  it("counts a lone pound sign as no figure, so £42.50 typed over a rate ends at 42.50", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    const stored = typeOver(field, "£42.50");
    expect(stored).toEqual([4500, 400, 4200, 4200, 4250, 4250]);
    expect(field.value).toBe("£42.50");
    expect(field.getAttribute("aria-invalid")).toBeNull();
    fireEvent.blur(field);
    expect(field.value).toBe("42.50");
  });

  it("reads a leading point as no pounds once a digit follows, so .50 typed over a rate is 50 pence", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    expect(typeOver(field, ".50")).toEqual([4500, 50, 50]);
    expect(field.value).toBe(".50");
    fireEvent.blur(field);
    expect(field.value).toBe("0.50");
  });

  it("puts the rate back to where the edit began when a decimal comma is typed, and never multiplies it", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    const stored = typeOver(field, "42,50");
    expect(stored).toEqual([400, 4200, 4500, 4500, 4500]);
    expect(field.value).toBe("42,50");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.blur(field);
    expect(field.value).toBe("45");
  });

  it("reads a figure in full thousands form, so 2,800 typed over the room hire is 2,800 pounds", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    expect(typeOver(field, "2,800", hire)).toEqual([200, 75000, 75000, 75000, 280000]);
    expect(field.value).toBe("2,800");
    expect(field.getAttribute("aria-invalid")).toBeNull();
    fireEvent.blur(field);
    expect(field.value).toBe("2800");

    typeOver(field, "1,250.50", hire);
    expect(hire()).toBe(125050);
    fireEvent.blur(field);
    expect(field.value).toBe("1250.50");

    typeOver(field, "£2,800", hire);
    expect(hire()).toBe(280000);
  });

  it("counts no figure for a space inside the figure or a second pound sign", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    for (const keys of ["2 800", "££5"]) {
      typeOver(field, keys, hire);
      expect(hire(), keys).toBe(75000);
      expect(field.value).toBe(keys);
      expect(field.getAttribute("aria-invalid")).toBe("true");
      fireEvent.blur(field);
      expect(field.value).toBe("750");
    }
  });

  it("drops a stray key or a word beside the figure, so 2800# is 2,800 pounds", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    expect(typeOver(field, "2800#", hire)).toEqual([200, 2800, 28000, 280000, 280000]);
    expect(field.value).toBe("2800#");
    expect(field.getAttribute("aria-invalid")).toBeNull();
    fireEvent.blur(field);
    expect(field.value).toBe("2800");

    fireEvent.focus(field);
    for (const [typed, minor] of [["2800 + VAT", 280000], ["45/head", 4500], ["-3", 300]] as const) {
      fireEvent.change(field, { target: { value: typed } });
      expect(hire(), typed).toBe(minor);
    }
    // Text with no digit stands for no figure: the rate is as the edit began.
    for (const typed of ["£", ".", "VAT"]) {
      fireEvent.change(field, { target: { value: typed } });
      expect(hire(), typed).toBe(280000);
      expect(field.getAttribute("aria-invalid")).toBe("true");
    }
  });

  it("forgets where an edit began once the field is left", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    typeOver(field, "2800", hire);
    fireEvent.blur(field);
    expect(typeOver(field, "2 8", hire)).toEqual([200, 200, 280000]);
    fireEvent.blur(field);
    expect(field.value).toBe("2800");
  });

  it("leaves a rate changed elsewhere alone while text it cannot read is typed", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    typeOver(field, "ab");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4500);
    act(() => { useCostStore.getState().setCateringPerCoverMinor(5099); });
    fireEvent.change(field, { target: { value: `${field.value}c` } });
    expect(field.value).toBe("abc");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(5099);
  });

  it("counts a figure with a trailing point as its whole pounds, so the field shows what the totals use", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "42.5" } });
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4250);
    fireEvent.change(field, { target: { value: "42." } });
    expect(field.value).toBe("42.");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4200);
  });

  it("counts nothing past a second decimal place or a seventh digit", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "1.23" } });
    fireEvent.change(field, { target: { value: "1.234" } });
    expect(field.value).toBe("1.234");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4500);
    fireEvent.change(field, { target: { value: "1234567" } });
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(123456700);
    fireEvent.change(field, { target: { value: "12345678" } });
    expect(field.value).toBe("12345678");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4500);
    fireEvent.change(field, { target: { value: "1234567." } });
    expect(field.value).toBe("1234567.");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(123456700);
  });

  it("keeps pasted text it cannot read, marked, and leaves the stored rate alone", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    fireEvent.focus(field);
    for (const pasted of ["abc", "45,00"]) {
      fireEvent.change(field, { target: { value: pasted } });
      expect(field.value).toBe(pasted);
      expect(field.getAttribute("aria-invalid")).toBe("true");
      expect(useCostStore.getState().cateringPerCoverMinor).toBe(4500);
    }
    // A stray letter after the figure is dropped, as on master when typed.
    fireEvent.change(field, { target: { value: "42.50p" } });
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4250);
    fireEvent.change(field, { target: { value: "£42.50" } });
    expect(field.value).toBe("£42.50");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4250);
    fireEvent.blur(field);
    expect(field.value).toBe("42.50");
  });

  it("shows the stored rate when it is reset or changed elsewhere while a figure is being typed", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "42." } });
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4200);
    act(() => { useCostStore.getState().reset(); });
    expect(field.value).toBe("45");
    fireEvent.change(field, { target: { value: "42." } });
    act(() => { useCostStore.getState().setCateringPerCoverMinor(5099); });
    expect(field.value).toBe("50.99");
  });

  it("sets an emptied rate to nothing, and shows it as 0 once left", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "" } });
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(0);
    expect(field.value).toBe("");
    fireEvent.blur(field);
    expect(field.value).toBe("0");
  });

  it("shows the stored rate in pounds once left, whole pounds without pence", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    expect(field.value).toBe("45");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "42.5" } });
    fireEvent.blur(field);
    expect(field.value).toBe("42.50");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "60.00" } });
    fireEvent.blur(field);
    expect(field.value).toBe("60");
  });

  it("shows a rate changed elsewhere while the field is not being edited", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    act(() => { useCostStore.getState().setCateringPerCoverMinor(5099); });
    expect(field.value).toBe("50.99");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "42." } });
    fireEvent.blur(field);
    act(() => { useCostStore.getState().setCateringPerCoverMinor(6000); });
    expect(field.value).toBe("60");
  });

  it("adds a lighting hire line only for fixtures someone put in the rig", () => {
    useLightingRigStore.getState().setCount("par", 18); // 18 fixtures × £35 example
    render(<CostsLensPanel />);
    expect(screen.getByText("Lighting hire")).toBeTruthy();
    // £750 room hire + 18 × £35 = £630 → £1,380.00
    expect(screen.getByTestId("cost-total").textContent).toMatch(/£1,380\.00/);
  });
});

// ---------------------------------------------------------------------------
// The figure a Room hire rate ends at, for texts staff might type or paste,
// against the planner before this field was changed ("master"). The corpus is
// a reviewer's list of what people might enter; each figure is counted after
// the field is left, starting from the example 750 pounds. A text is entered
// S: typed key by key over the selected figure; P: pasted over it;
// D: typed key by key after emptying the field; E: typed after the figure.
// Every text that ends at a figure other than master's is listed below with
// the reason: as better than master, as neither right (no worse than master,
// and not claimed as better), or as the owner's to decide.
// ---------------------------------------------------------------------------

type Entry = "S" | "P" | "D" | "E";
const ENTRIES = ["S", "P", "D", "E"] as const;

/** Text, then for each way it is entered: [master's figure, this field's], in pence. */
const CORPUS: readonly (readonly [string, Partial<Record<Entry, readonly [number, number]>>])[] = [
  ["5", { S: [500, 500], P: [500, 500], D: [500, 500] }],
  ["45", { S: [4500, 4500], P: [4500, 4500], D: [4500, 4500] }],
  ["750", { S: [75000, 75000], P: [75000, 75000], D: [75000, 75000] }],
  ["2800", { S: [280000, 280000], P: [280000, 280000], D: [280000, 280000] }],
  ["12500", { S: [1250000, 1250000], P: [1250000, 1250000], D: [1250000, 1250000] }],
  ["1234567", { S: [123456700, 123456700], P: [123456700, 123456700], D: [123456700, 123456700] }],
  ["12345678", { S: [123456700, 75000], P: [75000, 75000], D: [123456700, 75000] }],
  ["0", { S: [0, 0], P: [0, 0], D: [0, 0], E: [750000, 750000] }],
  ["42.5", { S: [42500, 4250], P: [4250, 4250], D: [42500, 4250] }],
  ["42.50", { S: [425000, 4250], P: [4250, 4250], D: [425000, 4250] }],
  ["0.5", { S: [500, 50], P: [50, 50], D: [500, 50] }],
  ["0.50", { S: [5000, 50], P: [50, 50], D: [5000, 50] }],
  [".5", { S: [750500, 50], P: [75000, 50], D: [500, 50] }],
  [".50", { S: [7505000, 50], P: [75000, 50], D: [5000, 50], E: [7505000, 75050] }],
  ["2800.00", { S: [28000000, 280000], P: [280000, 280000], D: [28000000, 280000] }],
  ["750.5", { S: [750500, 75050], P: [75050, 75050], D: [750500, 75050] }],
  ["42.", { S: [4200, 4200], P: [75000, 4200], D: [4200, 4200] }],
  ["42.505", { S: [4250500, 75000], P: [75000, 75000], D: [4250500, 75000] }],
  ["42.50.", { S: [425000, 75000], P: [75000, 75000], D: [425000, 75000] }],
  ["42..5", { S: [42500, 75000], P: [75000, 75000], D: [42500, 75000] }],
  ["£45", { S: [7504500, 4500], P: [4500, 4500], D: [4500, 4500] }],
  ["£42.50", { S: [750425000, 4250], P: [4250, 4250], D: [425000, 4250] }],
  ["£2800", { S: [750280000, 280000], P: [280000, 280000], D: [280000, 280000] }],
  ["£2,800", { S: [750280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["£2,800.00", { S: [750280000, 280000], P: [75000, 280000], D: [28000000, 280000] }],
  ["£.50", { S: [7505000, 50], P: [75000, 50], D: [5000, 50] }],
  ["£ 45", { S: [7504500, 4500], P: [75000, 4500], D: [4500, 4500] }],
  ["2,800", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["1,250", { S: [125000, 125000], P: [75000, 125000], D: [125000, 125000] }],
  ["1,250.50", { S: [12505000, 125050], P: [75000, 125050], D: [12505000, 125050] }],
  ["12,500", { S: [1250000, 1250000], P: [75000, 1250000], D: [1250000, 1250000] }],
  ["2,800.00", { S: [28000000, 280000], P: [75000, 280000], D: [28000000, 280000] }],
  ["1,234,567", { S: [123456700, 123456700], P: [75000, 123456700], D: [123456700, 123456700] }],
  ["10,000.5", { S: [10000500, 1000050], P: [75000, 1000050], D: [10000500, 1000050] }],
  ["2,80", { S: [28000, 75000], P: [75000, 75000], D: [28000, 75000] }],
  ["28,00", { S: [280000, 75000], P: [75000, 75000], D: [280000, 75000] }],
  ["2,8000", { S: [2800000, 75000], P: [75000, 75000], D: [2800000, 75000] }],
  ["2,800,", { S: [280000, 75000], P: [75000, 75000], D: [280000, 75000] }],
  ["42,50", { S: [425000, 75000], P: [75000, 75000], D: [425000, 75000] }],
  ["0,50", { S: [5000, 75000], P: [75000, 75000], D: [5000, 75000] }],
  ["42,5", { S: [42500, 75000], P: [75000, 75000], D: [42500, 75000] }],
  ["2 800", { S: [280000, 75000], P: [75000, 75000], D: [280000, 75000] }],
  ["45 ", { S: [4500, 4500], P: [4500, 4500], D: [4500, 4500] }],
  [" 45", { S: [4500, 4500], P: [4500, 4500], D: [4500, 4500] }],
  ["1 250.50", { S: [12505000, 75000], P: [75000, 75000], D: [12505000, 75000] }],
  ["45p", { S: [4500, 4500], P: [75000, 4500], D: [4500, 4500] }],
  ["50p", { S: [5000, 5000], P: [75000, 5000], D: [5000, 5000] }],
  ["55pp", { S: [5500, 5500], P: [75000, 5500], D: [5500, 5500] }],
  ["£55pp", { S: [7505500, 5500], P: [75000, 5500], D: [5500, 5500] }],
  ["2800+VAT", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2800 + VAT", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2800 inc VAT", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2.8k", { S: [2800, 280], P: [75000, 280], D: [2800, 280] }],
  ["2k", { S: [200, 200], P: [75000, 200], D: [200, 200] }],
  ["45/head", { S: [4500, 4500], P: [75000, 4500], D: [4500, 4500] }],
  ["10%", { S: [1000, 1000], P: [75000, 1000], D: [1000, 1000] }],
  ["2800p", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2800#", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2800+", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2800-", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["28p00", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["p2800", { S: [750280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2800'", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["280o", { S: [28000, 28000], P: [75000, 28000], D: [28000, 28000] }],
  ["28o0", { S: [28000, 28000], P: [75000, 28000], D: [28000, 28000] }],
  ["2800]", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2800/", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["2800=", { S: [280000, 280000], P: [75000, 280000], D: [280000, 280000] }],
  ["-45", { S: [7504500, 4500], P: [75000, 4500], D: [4500, 4500] }],
  ["+45", { S: [7504500, 4500], P: [75000, 4500], D: [4500, 4500] }],
  ["£", { S: [75000, 75000], P: [75000, 75000], D: [0, 75000] }],
  [".", { S: [75000, 75000], P: [75000, 75000], D: [0, 75000] }],
  ["", { S: [0, 0], P: [0, 0], D: [0, 0] }],
  [" ", { S: [0, 0], P: [0, 0], D: [0, 0], E: [75000, 75000] }],
  ["p", { S: [75000, 75000], P: [75000, 75000], D: [0, 75000], E: [75000, 75000] }],
  [",000", { E: [75000000, 75000000] }],
  [".5.", { E: [750500, 75000] }],
  ["#", { E: [75000, 75000] }],
  ["00", { E: [7500000, 7500000] }],
];

const PILED = "master refused the first key and piled the rest onto the old figure, or refused the paste";
const MULTIPLIED = "master dropped the point and multiplied the pence";
const STRAY_PASTED = "master refused the paste; typed, master counted this same figure";

/** [text, the ways it is entered, why this field's figure is better than master's]. */
const BETTER_THAN_MASTER: readonly (readonly [string, string, string])[] = [
  ["42.5", "SD", MULTIPLIED],
  ["42.50", "SD", MULTIPLIED],
  ["0.5", "SD", MULTIPLIED],
  ["0.50", "SD", MULTIPLIED],
  [".5", "SPD", `${PILED}; emptied first, ${MULTIPLIED}`],
  [".50", "SPDE", `${PILED}; emptied first or typed after the figure, ${MULTIPLIED}`],
  ["2800.00", "SD", "master dropped the point and counted the pence as pounds"],
  ["750.5", "SD", MULTIPLIED],
  ["42.", "P", "master refused a pasted figure with a trailing point"],
  ["£45", "S", PILED],
  ["£42.50", "SD", `${PILED}; emptied first, ${MULTIPLIED}`],
  ["£2800", "S", PILED],
  ["£2,800", "SP", PILED],
  ["£2,800.00", "SPD", `${PILED}; emptied first, ${MULTIPLIED}`],
  ["£.50", "SPD", `${PILED}; emptied first, ${MULTIPLIED}`],
  ["£ 45", "SP", PILED],
  ["2,800", "P", "master refused a pasted figure in thousands form"],
  ["1,250", "P", "master refused a pasted figure in thousands form"],
  ["12,500", "P", "master refused a pasted figure in thousands form"],
  ["1,234,567", "P", "master refused a pasted figure in thousands form"],
  ["1,250.50", "SPD", `${MULTIPLIED}, or refused the paste`],
  ["2,800.00", "SPD", `${MULTIPLIED}, or refused the paste`],
  ["10,000.5", "SPD", `${MULTIPLIED}, or refused the paste`],
  ["55pp", "P", STRAY_PASTED],
  ["£55pp", "SP", PILED],
  ["2800+VAT", "P", STRAY_PASTED],
  ["2800 + VAT", "P", STRAY_PASTED],
  ["2800 inc VAT", "P", STRAY_PASTED],
  ["45/head", "P", STRAY_PASTED],
  ["2800p", "P", STRAY_PASTED],
  ["2800#", "P", STRAY_PASTED],
  ["2800+", "P", STRAY_PASTED],
  ["2800-", "P", STRAY_PASTED],
  ["28p00", "P", STRAY_PASTED],
  ["2800'", "P", STRAY_PASTED],
  ["2800]", "P", STRAY_PASTED],
  ["2800/", "P", STRAY_PASTED],
  ["2800=", "P", STRAY_PASTED],
  ["p2800", "SP", PILED],
  ["+45", "SP", PILED],
];

const COUNTS_NONE = "neither is right: master counted a figure nobody typed, and this counts none, so the rate is as the edit began";
const DROPPED = "neither is right: a letter or sign is dropped and the digits count; typed, master counts this same figure, and pasted it ignored the text";
const NO_FIGURE = "a judgement call: no digit is no figure, so the rate goes back to where the edit began, which undoes the emptying; master kept the 0";

/** [text, the ways it is entered, why neither figure is right]. No worse than master, and not claimed as better. */
const NEITHER_RIGHT: readonly (readonly [string, string, string])[] = [
  ["12345678", "SD", `${COUNTS_NONE} (master counted the first seven digits)`],
  ["42.505", "SD", `${COUNTS_NONE} (master counted a third decimal place as pounds)`],
  ["42.50.", "SD", `${COUNTS_NONE} (master dropped a second point and multiplied)`],
  ["42..5", "SD", `${COUNTS_NONE} (master dropped a second point and multiplied)`],
  [".5.", "E", `${COUNTS_NONE} (master dropped both points and multiplied)`],
  ["45p", "P", `${DROPPED}; forty-five pence counts as 45 pounds`],
  ["50p", "P", `${DROPPED}; fifty pence counts as 50 pounds`],
  ["2k", "P", `${DROPPED}; two thousand counts as 2 pounds`],
  ["10%", "P", DROPPED],
  ["280o", "P", DROPPED],
  ["28o0", "P", DROPPED],
  ["2.8k", "SPD", "neither is right: master counted 28 pounds typed and ignored the paste, and this counts 2.80"],
  ["-45", "SP", "neither is right: the minus sign is dropped and 45 counts; master piled the keys onto the old figure, or ignored the paste"],
  ["£", "D", NO_FIGURE],
  [".", "D", NO_FIGURE],
  ["p", "D", NO_FIGURE],
];

const COMMA = "a comma out of thousands form: whether it is a decimal comma is the owner's to decide";
const SPACE = "a space inside the figure: whether it is part of the figure is the owner's to decide";

/** [text, the ways it is entered, why the figure waits for the owner]. */
const OWNERS_TO_DECIDE: readonly (readonly [string, string, string])[] = [
  ["2,80", "SD", COMMA],
  ["28,00", "SD", COMMA],
  ["2,8000", "SD", COMMA],
  ["2,800,", "SD", COMMA],
  ["42,50", "SD", COMMA],
  ["0,50", "SD", COMMA],
  ["42,5", "SD", COMMA],
  ["2 800", "SD", SPACE],
  ["1 250.50", "SD", SPACE],
];

/** The Room hire rate after entering the text one way, once the field is left. */
function enterRoomHire(entry: Entry, text: string): number {
  useCostStore.getState().reset();
  const view = render(<CostsLensPanel />);
  const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
  fireEvent.focus(field);
  if (entry === "P") {
    fireEvent.change(field, { target: { value: text } });
  } else {
    if (entry === "D" || (entry === "S" && text === "")) fireEvent.change(field, { target: { value: "" } });
    let first = entry === "S";
    for (const key of text) {
      fireEvent.change(field, { target: { value: first ? key : `${field.value}${key}` } });
      first = false;
    }
  }
  fireEvent.blur(field);
  const counted = useCostStore.getState().roomHireMinor;
  view.unmount();
  return counted;
}

describe("CostsLensPanel — rates as staff might enter them, against master", () => {
  beforeEach(() => { fixtures.viewAsStaff(); });

  it("ends no text worse than master, except the comma and space forms the owner decides", () => {
    const tally = { same: 0, better: 0, neitherRight: 0, owners: 0 };
    const listedAs = new Map<string, "better" | "neitherRight" | "owners">();
    const listedTwice: string[] = [];
    for (const [kind, list] of [["better", BETTER_THAN_MASTER], ["neitherRight", NEITHER_RIGHT], ["owners", OWNERS_TO_DECIDE]] as const) {
      for (const [text, entries] of list) {
        for (const entry of entries) {
          const row = `${entry} ${JSON.stringify(text)}`;
          if (listedAs.has(row)) listedTwice.push(row);
          listedAs.set(row, kind);
        }
      }
    }
    const miscounted: string[] = [];
    const unexplained: string[] = [];
    const listedButSame: string[] = [];
    const entered = new Set<string>();
    for (const [text, entries] of CORPUS) {
      for (const entry of ENTRIES) {
        const figures = entries[entry];
        if (figures === undefined) continue;
        const [master, expected] = figures;
        const row = `${entry} ${JSON.stringify(text)}`;
        entered.add(row);
        const counted = enterRoomHire(entry, text);
        const kind = listedAs.get(row);
        if (counted !== expected) miscounted.push(`${row}: ${String(counted)}, not ${String(expected)}`);
        if (expected === master) {
          tally.same += 1;
          if (kind !== undefined) listedButSame.push(row);
        } else if (kind === undefined) {
          unexplained.push(`${row}: master ${String(master)}, here ${String(expected)}`);
        } else {
          tally[kind] += 1;
        }
      }
    }
    expect(miscounted).toEqual([]);
    expect(unexplained).toEqual([]);
    expect(listedButSame).toEqual([]);
    expect(listedTwice).toEqual([]);
    // A listed row for a text the corpus does not hold would explain nothing.
    expect([...listedAs.keys()].filter((row) => !entered.has(row))).toEqual([]);
    // How the corpus divides. Moving a row between lists changes this count too.
    expect(tally).toEqual({ same: 125, better: 67, neitherRight: 23, owners: 18 });
  });
});
