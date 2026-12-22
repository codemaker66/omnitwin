import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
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
const { formatMinorAsCurrency } = await import("../../../../lib/money-input.js");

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
    // Left, the text stays as typed, marked, and the rate is untouched.
    fireEvent.blur(field);
    expect(field.value).toBe("abc");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(1250);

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
    // "42,50" could still become "42,500", so while the field has focus it is not marked.
    expect(field.getAttribute("aria-invalid")).toBeNull();
    // Left, it is judged whole: kept as typed, marked, and the rate is the one from before the edit.
    fireEvent.blur(field);
    expect(field.value).toBe("42,50");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(useCostStore.getState().cateringPerCoverMinor).toBe(4500);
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
      expect(field.value).toBe(keys);
      expect(field.getAttribute("aria-invalid")).toBe("true");
    }
  });

  it("counts a figure followed only by a tail that begins with a slash, a plus or pp, and nothing after a word or any other mark", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    expect(typeOver(field, "2800#", hire)).toEqual([200, 2800, 28000, 280000, 75000]);
    expect(field.value).toBe("2800#");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.blur(field);
    expect(field.value).toBe("2800#");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(hire()).toBe(75000);

    const counted = [
      ["45/hr", 4500], ["45 / hour", 4500], ["2800/yr", 280000], ["45/head", 4500], ["45 + VAT", 4500], ["45+VAT", 4500],
      ["2800 + VAT", 280000], ["45+", 4500], ["45/", 4500], ["45pp", 4500], ["45 pp", 4500], ["45PP", 4500], ["45 Pp", 4500], ["55pp", 5500],
    ] as const;
    for (const [entered, minor] of counted) {
      for (const typed of [false, true]) {
        if (typed) typeOver(field, entered, hire);
        else { fireEvent.focus(field); fireEvent.change(field, { target: { value: entered } }); }
        expect(hire(), entered).toBe(minor);
        expect(field.value, entered).toBe(entered);
        expect(field.getAttribute("aria-invalid"), entered).toBeNull();
        expect(screen.queryByTestId("cost-room-hire-unread"), entered).toBeNull();
        fireEvent.blur(field);
        expect(hire(), entered).toBe(minor);
      }
    }
    // A sign, or text with no digit, stands for no figure: the rate is as the edit began.
    // A lone pound sign or point is on its way to a figure, so it is not marked while focused.
    fireEvent.focus(field);
    for (const [typed, mark] of [["-3", "true"], ["£", null], [".", null], ["VAT", "true"]] as const) {
      fireEvent.change(field, { target: { value: typed } });
      expect(hire(), typed).toBe(5500);
      expect(field.getAttribute("aria-invalid"), typed).toBe(mark);
    }
  });

  it("says under the field, for text it cannot read, which rate the totals use and how to type it, and keeps that rate", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const unreadable = [
      "12:30", "19:00", "12/30", "9/12/26", "12/6/27", "40-50", "40–50", "45 to 50", "2k", "1.5k",
      "-42", "-£42.50", "+45", "(42.50)", "€42.50", "$42.50", "1e3", "c.40", "3x42", "2800#", "£42.50 + £5",
      "42.50\t10.00", "1\u00a0234", "1\u00a0234.56", "42 50",
      // A word after a space, whatever the word.
      "7.30 pm", "50 pence", "12 June", "45 euros", "2 thousand", "10 %", "120 guests", "3 nights",
      "2800 p.a.", "2800 inc VAT", "45 per head",
      // A number in the tail, of any kind (after a slash, a plus or pp too); pp that is not a whole word;
      // a thousands figure that starts with 0.
      "45/30", "45 + 10", "45pp x 2", "45 pp, 90 guests", "45/５０", "45 + ½", "45 ５０", "45 ½", "45ppm", "45ppp", "45ppx", "0,800", "000,800",
    ];
    for (const entered of unreadable) {
      for (const typed of [false, true]) {
        if (typed) typeOver(field, entered, () => useCostStore.getState().roomHireMinor);
        else { fireEvent.focus(field); fireEvent.change(field, { target: { value: entered } }); }
        const line = screen.getByTestId("cost-room-hire-unread");
        expect(field.value, entered).toBe(entered);
        expect(field.getAttribute("aria-invalid"), entered).toBe("true");
        expect(field.getAttribute("aria-describedby"), entered).toBe(line.id);
        expect(line.textContent, entered).toBe("Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.");
        expect(useCostStore.getState().roomHireMinor, entered).toBe(75000);
        expect(screen.getByTestId("cost-total").textContent, entered).toMatch(/£750\.00/);
        // Left, the text stays as typed, marked, with the line; the rate is untouched.
        fireEvent.blur(field);
        expect(field.value, entered).toBe(entered);
        expect(field.getAttribute("aria-invalid"), entered).toBe("true");
        expect(field.getAttribute("aria-describedby"), entered).toBe(screen.getByTestId("cost-room-hire-unread").id);
        expect(useCostStore.getState().roomHireMinor, entered).toBe(75000);
      }
    }

    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "2800/yr" } });
    expect(useCostStore.getState().roomHireMinor).toBe(280000);
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByTestId("cost-room-hire-unread")).toBeNull();
  });

  it("names a rate changed elsewhere in the line under the field", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-catering");
    typeOver(field, "abc");
    expect(screen.getByTestId("cost-catering-unread").textContent).toBe("Not read as pounds: the totals use £45.00. Type the amount, like 42.50 or 42.50/hr.");
    act(() => { useCostStore.getState().setCateringPerCoverMinor(5099); });
    expect(screen.getByTestId("cost-catering-unread").textContent).toBe("Not read as pounds: the totals use £50.99. Type the amount, like 42.50 or 42.50/hr.");
  });

  it("marks unread text with the house amber border, which hovering does not hide", () => {
    // jsdom applies no stylesheet, so the rule is read from the file.
    const css = readFileSync("src/components/editor/cockpit/LensPanel.css", "utf8");
    const invalid = /^\.lens-panel__input\[aria-invalid="true"\] \{([^}]*)\}/mu.exec(css);
    expect(invalid, "the rule for a marked rate field").not.toBeNull();
    expect(invalid?.[1] ?? "", "its border").toMatch(/(?:^|[\s;])border-color:\s*var\(--house-amber-lit\);/u);
    const hover = /^\.lens-panel__input:hover \{/mu.exec(css);
    expect(hover, "the hover rule").not.toBeNull();
    expect(invalid?.index ?? -1, "the marked rule comes after hover, so it wins").toBeGreaterThan(hover?.index ?? Number.MAX_SAFE_INTEGER);
    const tokens = readFileSync("src/styles/house-tokens.css", "utf8");
    expect(tokens, "the amber token is declared").toMatch(/--house-amber-lit:\s*#[0-9a-f]{6};/iu);
  });

  it("does not mark, while the field has focus, text still on its way to a figure, and counts it as it always has", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    const figures = [
      ["2,800", [200, 75000, 75000, 75000, 280000]],
      ["£2,800", [75000, 200, 75000, 75000, 75000, 280000]],
      ["12,345.50", [100, 1200, 75000, 75000, 75000, 1234500, 1234500, 1234550, 1234550]],
      [".5", [75000, 50]],
      ["£.5", [75000, 75000, 50]],
      ["45pp", [400, 4500, 75000, 4500]],
    ] as const;
    for (const [figure, stored] of figures) {
      fireEvent.focus(field);
      const seen: number[] = [];
      let first = true;
      for (const key of figure) {
        fireEvent.change(field, { target: { value: first ? key : `${field.value}${key}` } });
        first = false;
        seen.push(hire());
        expect(field.getAttribute("aria-invalid"), field.value).toBeNull();
        expect(field.getAttribute("aria-describedby"), field.value).toBeNull();
        expect(screen.queryByTestId("cost-room-hire-unread"), field.value).toBeNull();
      }
      expect(seen, figure).toEqual(stored);
      fireEvent.blur(field);
      act(() => { useCostStore.getState().reset(); });
    }
  });

  it("marks at once, while the field has focus, text that cannot become a figure", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    for (const pasted of ["12:", "12:30", "2,8000", "0,5", "2,80/hr", "-", "1,234,567,"]) {
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: pasted } });
      expect(field.getAttribute("aria-invalid"), pasted).toBe("true");
      expect(screen.getByTestId("cost-room-hire-unread").textContent, pasted).toBe("Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.");
      expect(useCostStore.getState().roomHireMinor, pasted).toBe(75000);
      fireEvent.blur(field);
    }
    typeOver(field, "12", () => useCostStore.getState().roomHireMinor);
    expect(field.getAttribute("aria-invalid")).toBeNull();
    fireEvent.change(field, { target: { value: "12:" } });
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("reads 42. as 42 pounds, never marked", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    fireEvent.focus(field);
    const seen: number[] = [];
    let first = true;
    for (const key of "42.") {
      fireEvent.change(field, { target: { value: first ? key : `${field.value}${key}` } });
      first = false;
      seen.push(useCostStore.getState().roomHireMinor);
      expect(field.getAttribute("aria-invalid"), field.value).toBeNull();
    }
    expect(seen).toEqual([400, 4200, 4200]);
    fireEvent.blur(field);
    expect(field.value).toBe("42");
  });

  it("never marks, while the field has focus, a proper beginning of a figure it reads", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const readable = [
      "5", "45", "751", "2800", "12500", "1234567", "0", "42.5", "42.50", "0.5", ".5", ".50", "2800.00", "750.5", "42.",
      "£45", "£42.50", "£2800", "£2,800", "£2,800.00", "£.50", "£ 45", "2,800", "1,250", "1,250.50", "12,500", "2,800.00",
      "1,234,567", "10,000.5", "2,800.5", "9,999,999.99", "45/hr", "45 / hour", "2800/yr", "45/head", "45 + VAT", "45+VAT",
      "2800 + VAT", "45+", "45/", "45pp", "45 pp", "45PP", "45 Pp", "55pp", "£55pp", "£45pp", "£2,800 + VAT", "£ 1,234,567.5 pp",
    ];
    const marked: string[] = [];
    for (const figure of readable) {
      fireEvent.focus(field);
      let first = true;
      for (const key of figure) {
        fireEvent.change(field, { target: { value: first ? key : `${field.value}${key}` } });
        first = false;
        if (field.getAttribute("aria-invalid") !== null) marked.push(`${JSON.stringify(field.value)} of ${JSON.stringify(figure)}`);
      }
      expect(field.value, figure).toBe(figure);
      fireEvent.blur(field);
      expect(useCostStore.getState().roomHireMinor, figure).not.toBe(75000);
      act(() => { useCostStore.getState().reset(); });
    }
    expect(marked).toEqual([]);
  });

  it("judges the whole text on Enter: text still on its way to a figure is then marked, and the next key judges it again", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    act(() => { field.focus(); });
    typeOver(field, "2,80", hire);
    expect(field.getAttribute("aria-invalid")).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement, "Enter on text it cannot read keeps focus").toBe(field);
    expect(field.value).toBe("2,80");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toBe(screen.getByTestId("cost-room-hire-unread").id);
    expect(screen.getByTestId("cost-room-hire-unread").textContent).toBe("Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.");
    expect(hire()).toBe(75000);
    fireEvent.change(field, { target: { value: "2,8" } });
    expect(field.getAttribute("aria-invalid"), "a change judges the new text as it is typed").toBeNull();
    fireEvent.change(field, { target: { value: "2,80" } });
    fireEvent.change(field, { target: { value: "2,800" } });
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(hire()).toBe(280000);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.getAttribute("aria-invalid"), "a figure it reads is never marked").toBeNull();
    // Enter on a figure it reads leaves the field, so text typed next begins a new edit from that figure.
    expect(document.activeElement, "Enter on a figure it reads leaves the field").not.toBe(field);
    expect(field.value).toBe("2800");

    act(() => { field.focus(); });
    for (const entered of ["45p", "12:30", "£"]) {
      fireEvent.change(field, { target: { value: entered } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(field.getAttribute("aria-invalid"), entered).toBe("true");
      expect(field.value, entered).toBe(entered);
      expect(hire(), entered).toBe(280000);
    }
  });

  it("judges the text on Enter only: another key, typed as a keyboard types it, leaves text on its way unmarked", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    fireEvent.focus(field);
    let first = true;
    for (const key of "2,800") {
      fireEvent.keyDown(field, { key });
      expect(field.getAttribute("aria-invalid"), `key ${key} on ${field.value}`).toBeNull();
      fireEvent.change(field, { target: { value: first ? key : `${field.value}${key}` } });
      first = false;
      expect(field.getAttribute("aria-invalid"), field.value).toBeNull();
      fireEvent.keyUp(field, { key });
    }
    fireEvent.change(field, { target: { value: "2,80" } });
    for (const key of ["ArrowLeft", "Shift", "Home", "Tab", "Escape", "0"]) {
      fireEvent.keyDown(field, { key });
      expect(field.getAttribute("aria-invalid"), key).toBeNull();
      expect(screen.queryByTestId("cost-room-hire-unread"), key).toBeNull();
    }
  });

  it("announces, politely and once, when the field judges text it cannot read, and never while it is typed", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const region = screen.getByTestId("cost-rate-announcement");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    const words = "Room hire (£). Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.";
    expect(region.getAttribute("role")).toBe("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.className).toBe("vv-sr-only");
    expect(region.textContent, "empty at rest").toBe("");

    // Nothing while text on its way is typed, nor while text marked at once is typed.
    typeOver(field, "2,80", hire);
    expect(region.textContent).toBe("");
    fireEvent.change(field, { target: { value: "12:" } });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(region.textContent).toBe("");

    // Leaving with it judges it: announced.
    fireEvent.blur(field);
    expect(region.textContent).toBe(words);
    const first = region.firstElementChild;

    // The same judged text met again is not announced again: coming back and leaving it untouched.
    fireEvent.focus(field);
    fireEvent.blur(field);
    expect(region.textContent).toBe(words);
    expect(region.firstElementChild, "leaving judged text untouched says nothing new").toBe(first);

    // Typing clears it; Enter on unread text announces; a second Enter, and leaving after it, do not.
    typeOver(field, "2,80", hire);
    expect(region.textContent).toBe("");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(region.textContent).toBe(words);
    const onEnter = region.firstElementChild;
    expect(onEnter, "a new judgement is a fresh announcement").not.toBe(first);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(region.firstElementChild, "Enter twice says it once").toBe(onEnter);
    fireEvent.blur(field);
    expect(region.firstElementChild, "leaving after Enter says it once").toBe(onEnter);

    // The same characters typed again (the last 0 deleted and typed back) and judged again are announced again.
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "2,8" } });
    fireEvent.change(field, { target: { value: "2,80" } });
    expect(region.textContent).toBe("");
    fireEvent.blur(field);
    expect(region.textContent).toBe(words);
    expect(region.firstElementChild, "retyped and judged again: a fresh announcement").not.toBe(onEnter);

    // Leaving with text it reads announces nothing.
    typeOver(field, "2,800", hire);
    fireEvent.blur(field);
    expect(region.textContent).toBe("");

    // A change that reaches the field without focus is judged, and announced, at once.
    fireEvent.change(field, { target: { value: "12:30" } });
    expect(region.textContent).toBe("Room hire (£). Not read as pounds: the totals use £2,800.00. Type the amount, like 42.50 or 42.50/hr.");
  });

  it("judges at once a change that reaches the field while it does not have focus", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    // A drop, an assistive set-value or an extension can change a field nobody is in.
    fireEvent.change(field, { target: { value: "2,80" } });
    expect(field.value).toBe("2,80");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("cost-room-hire-unread").textContent).toBe("Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.");
    expect(hire()).toBe(75000);

    // With focus, the same text is still on its way and is not marked.
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "2,8" } });
    fireEvent.change(field, { target: { value: "2,80" } });
    expect(field.getAttribute("aria-invalid")).toBeNull();
    fireEvent.blur(field);

    // Kept text returned to and changed behaves as it does for any edit.
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "2,8" } });
    expect(field.getAttribute("aria-invalid")).toBeNull();
    fireEvent.change(field, { target: { value: "2,800" } });
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(hire()).toBe(280000);
  });

  it("ends the edit with a change that reaches the field without focus, so the next edit begins from the rate it set", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    fireEvent.change(field, { target: { value: "500" } });
    expect(hire()).toBe(50000);
    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "2" } });
    expect(hire()).toBe(200);
    fireEvent.change(field, { target: { value: "2," } });
    expect(hire(), "unread text goes back to the rate the change without focus set").toBe(50000);
    act(() => { field.blur(); });
    expect(screen.getByTestId("cost-room-hire-unread").textContent).toBe("Not read as pounds: the totals use £500.00. Type the amount, like 42.50 or 42.50/hr.");
  });

  it("leaves the field on Enter when there is nothing to fix, as the planner's other fields do, and stays to mark text it cannot read", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;

    act(() => { field.focus(); });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement, "an untouched field is left").not.toBe(field);
    expect(field.value).toBe("750");

    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "2,800" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement, "a figure it reads is left").not.toBe(field);
    expect(field.value, "and shows the stored amount").toBe("2800");
    expect(hire()).toBe(280000);

    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "2,80" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement, "text it cannot read keeps focus, to be fixed").toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.value).toBe("2,80");

    // An Enter that ends an input method's composition does neither.
    fireEvent.change(field, { target: { value: "2,800" } });
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("aria-invalid")).toBeNull();
  });

  it("names, for a change without focus, the rate the totals use once the change is made, and says nothing for one it reads", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const region = screen.getByTestId("cost-rate-announcement");
    fireEvent.change(field, { target: { value: "5" } });
    expect(useCostStore.getState().roomHireMinor).toBe(500);
    expect(region.textContent, "a figure it reads says nothing").toBe("");
    // Each change without focus is a whole edit, so unread text after it keeps the rate that change set.
    fireEvent.change(field, { target: { value: "5x" } });
    expect(useCostStore.getState().roomHireMinor).toBe(500);
    expect(region.textContent).toBe("Room hire (£). Not read as pounds: the totals use £5.00. Type the amount, like 42.50 or 42.50/hr.");
    expect(screen.getByTestId("cost-room-hire-unread").textContent).toBe("Not read as pounds: the totals use £5.00. Type the amount, like 42.50 or 42.50/hr.");
  });

  it("says nothing when Enter leaves a field whose text it reads, or an untouched field", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const region = screen.getByTestId("cost-rate-announcement");
    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "2,800" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(region.textContent, "after Enter on a figure it reads").toBe("");
    act(() => { field.focus(); });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(region.textContent, "after Enter on an untouched field").toBe("");
  });

  it("keeps the announcement while the person moves into the next rate field, and names each field it judges", () => {
    render(<CostsLensPanel />);
    const room = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const catering = screen.getByTestId<HTMLInputElement>("cost-catering");
    const furniture = screen.getByTestId<HTMLInputElement>("cost-furniture");
    const region = screen.getByTestId("cost-rate-announcement");
    act(() => { room.focus(); });
    fireEvent.change(room, { target: { value: "2,80" } });
    act(() => { catering.focus(); });
    expect(region.textContent, "after moving into the next field").toBe("Room hire (£). Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.");
    fireEvent.change(catering, { target: { value: "45p" } });
    expect(region.textContent, "typing in the next field").toBe("");
    act(() => { furniture.focus(); });
    expect(region.textContent).toBe("Catering (£/cover). Not read as pounds: the totals use £45.00. Type the amount, like 42.50 or 42.50/hr.");
  });

  it("does not announce again text that is already judged, whichever way it is met again", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const region = screen.getByTestId("cost-rate-announcement");
    // A change that reaches the field without focus judges the text and says so.
    fireEvent.change(field, { target: { value: "2,80" } });
    expect(region.textContent).toBe("Room hire (£). Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.");
    const said = region.firstElementChild;
    // Coming into the field and pressing Enter, or leaving it, meets the same judged text: nothing new is said.
    act(() => { field.focus(); });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement, "Enter on text it cannot read keeps focus").toBe(field);
    expect(region.firstElementChild, "Enter on text a change without focus judged").toBe(said);
    act(() => { field.blur(); });
    expect(region.firstElementChild, "leaving text a change without focus judged").toBe(said);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    // Text judged by leaving, met again by Enter on coming back.
    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "2,8" } });
    fireEvent.change(field, { target: { value: "2,80" } });
    act(() => { field.blur(); });
    const onLeaving = region.firstElementChild;
    expect(onLeaving, "typed again and left: said again").not.toBe(said);
    act(() => { field.focus(); });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(region.firstElementChild, "Enter on text judged by leaving").toBe(onLeaving);
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("says each judgement afresh when one follows another with nothing typed between", () => {
    render(<CostsLensPanel />);
    const room = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const catering = screen.getByTestId<HTMLInputElement>("cost-catering");
    const region = screen.getByTestId("cost-rate-announcement");
    const words = "Room hire (£). Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.";
    // Two changes that reach the field without focus, one after the other: the same words, said twice.
    fireEvent.change(room, { target: { value: "5x" } });
    expect(region.textContent).toBe(words);
    const first = region.firstElementChild;
    fireEvent.change(room, { target: { value: "5y" } });
    expect(region.textContent).toBe(words);
    expect(region.firstElementChild, "the same words a second time are a fresh announcement").not.toBe(first);
    // Another field judged while those words still stand takes their place.
    fireEvent.change(catering, { target: { value: "45p" } });
    expect(region.textContent).toBe("Catering (£/cover). Not read as pounds: the totals use £45.00. Type the amount, like 42.50 or 42.50/hr.");
  });

  it("does not judge the text on an Enter that an input method is composing with", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    typeOver(field, "2,80", () => useCostStore.getState().roomHireMinor);
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(field.getAttribute("aria-invalid"), "an Enter that ends a composition").toBeNull();
    expect(screen.queryByTestId("cost-room-hire-unread")).toBeNull();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.getAttribute("aria-invalid"), "a plain Enter after it").toBe("true");
    expect(useCostStore.getState().roomHireMinor).toBe(75000);
  });

  it("does not judge the Enter that confirmed a composition when it arrives after the composition has ended", async () => {
    // Safari ends the composition first, then sends the Enter that confirmed it, no longer composing.
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const region = screen.getByTestId("cost-rate-announcement");
    const settle = async (): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };

    act(() => { field.focus(); });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,800" } });
    fireEvent.compositionEnd(field);
    fireEvent.keyDown(field, { key: "Enter", isComposing: false });
    expect(document.activeElement, "the confirming Enter keeps the person in the field").toBe(field);
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(region.textContent).toBe("");
    await settle();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement, "a later plain Enter leaves it").not.toBe(field);

    act(() => { field.focus(); });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,80" } });
    fireEvent.compositionEnd(field);
    fireEvent.keyDown(field, { key: "Enter", isComposing: false });
    expect(field.getAttribute("aria-invalid"), "unread text is not judged by the confirming Enter").toBeNull();
    expect(region.textContent).toBe("");
    await settle();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field.getAttribute("aria-invalid"), "a later plain Enter judges it").toBe("true");
  });

  it("keeps the composition guard through a second composition begun as the first ends", async () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const settle = async (): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };
    act(() => { field.focus(); });
    // One composition ends and the next begins at once, as an input method does between syllables.
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2" } });
    fireEvent.compositionEnd(field);
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,800" } });
    await settle();
    // The second composition ends and its confirming Enter arrives after it, no longer composing.
    fireEvent.compositionEnd(field);
    fireEvent.keyDown(field, { key: "Enter", isComposing: false });
    expect(document.activeElement, "the Enter that confirmed the second composition").toBe(field);
    await settle();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement, "a later plain Enter leaves it").not.toBe(field);
  });

  it("does not leave Enter dead in a field whose composition never ended", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    act(() => { field.focus(); });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,800" } });
    act(() => { field.blur(); });
    act(() => { field.focus(); });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement, "Enter after a composition that never ended").not.toBe(field);
  });

  it("keeps a composition in one rate field from holding back Enter in another", () => {
    render(<CostsLensPanel />);
    const room = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const catering = screen.getByTestId<HTMLInputElement>("cost-catering");
    act(() => { room.focus(); });
    fireEvent.compositionStart(room);
    fireEvent.change(room, { target: { value: "2,800" } });
    fireEvent.compositionEnd(room);
    act(() => { catering.focus(); });
    fireEvent.change(catering, { target: { value: "46" } });
    fireEvent.keyDown(catering, { key: "Enter" });
    expect(document.activeElement, "Enter in the next field, in the same moment").not.toBe(catering);
  });

  /** Fires an event carrying the time stamp a browser would give it, so a case needs no real wait. */
  const fireAt = (target: HTMLElement, event: Event, timeStamp: number): void => {
    Object.defineProperty(event, "timeStamp", { value: timeStamp });
    fireEvent(target, event);
  };
  const nextTask = async (): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); }); };

  it("holds the Enter that confirms a composition when it arrives a task later, within the window after the composition ended", async () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const region = screen.getByTestId("cost-rate-announcement");
    act(() => { field.focus(); });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,800" } });
    fireAt(field, createEvent.compositionEnd(field), 10_000);
    await nextTask();
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_040);
    expect(document.activeElement, "an Enter 40 ms after the composition ended, a task later").toBe(field);
    expect(region.textContent).toBe("");
  });

  it("acts on an Enter that comes well after the composition ended", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    act(() => { field.focus(); });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,800" } });
    fireAt(field, createEvent.compositionEnd(field), 10_000);
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_200);
    expect(document.activeElement, "an Enter 200 ms after the composition ended").not.toBe(field);
  });

  it("holds only one Enter in the window after a composition ends", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    act(() => { field.focus(); });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,80" } });
    fireAt(field, createEvent.compositionEnd(field), 10_000);
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_010);
    expect(field.getAttribute("aria-invalid"), "the confirming Enter").toBeNull();
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_020);
    expect(field.getAttribute("aria-invalid"), "a second Enter inside the window").toBe("true");
  });

  it("holds the confirming Enter of a second composition begun as the first ends, when it arrives a task later", async () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    act(() => { field.focus(); });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2" } });
    fireAt(field, createEvent.compositionEnd(field), 10_000);
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,800" } });
    fireAt(field, createEvent.compositionEnd(field), 10_300);
    await nextTask();
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_320);
    expect(document.activeElement, "the Enter that confirmed the second composition").toBe(field);
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_330);
    expect(document.activeElement, "the next Enter leaves").not.toBe(field);
  });

  it("holds the confirming Enter when its time stamp is just before the composition's end", () => {
    // A browser may stamp the key with the moment it was pressed, a little before the composition's end it reports first.
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    act(() => { field.focus(); });
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "2,800" } });
    fireAt(field, createEvent.compositionEnd(field), 10_000);
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 9_992);
    expect(document.activeElement, "an Enter stamped 8 ms before the composition ended").toBe(field);
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_200);
    expect(document.activeElement, "the next Enter leaves").not.toBe(field);
  });

  it("holds an Enter 100 ms after a composition ended, and acts on one a millisecond later", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "2,80" } });
    fireAt(field, createEvent.compositionEnd(field), 10_000);
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_100);
    expect(field.getAttribute("aria-invalid"), "an Enter 100 ms after the composition ended").toBeNull();
    fireAt(field, createEvent.compositionEnd(field), 20_000);
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 20_101);
    expect(field.getAttribute("aria-invalid"), "an Enter 101 ms after the composition ended").toBe("true");
  });

  it("acts on an Enter when no composition has happened", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "2,800" } });
    fireAt(field, createEvent.keyDown(field, { key: "Enter" }), 10_000);
    expect(document.activeElement).not.toBe(field);
  });

  it("starts a new edit, in a field left with kept text, from the rate as it then is", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "12:30" } });
    fireEvent.blur(field);
    act(() => { useCostStore.getState().setRoomHireMinor(99900); });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "5" } });
    expect(hire()).toBe(500);
    fireEvent.change(field, { target: { value: "5x" } });
    expect(hire(), "unread text goes back to the rate this edit began with").toBe(99900);
  });

  it("ends the way to a figure at a space after it: the text is then marked at once", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    fireEvent.focus(field);
    for (const text of ["2,80 ", "45p ", ". "]) {
      fireEvent.change(field, { target: { value: text } });
      expect(field.getAttribute("aria-invalid"), JSON.stringify(text)).toBe("true");
    }
    // A pound sign may be followed by spaces before the figure, so "£ " is still on its way.
    fireEvent.change(field, { target: { value: "£ " } });
    expect(field.getAttribute("aria-invalid"), "a pound sign and a space").toBeNull();
  });

  it("forgets where an edit began once the field is left", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    typeOver(field, "2800", hire);
    fireEvent.blur(field);
    expect(typeOver(field, "2 8", hire)).toEqual([200, 200, 280000]);
    fireEvent.blur(field);
    expect(field.value).toBe("2 8");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("cost-room-hire-unread").textContent).toBe("Not read as pounds: the totals use £2,800.00. Type the amount, like 42.50 or 42.50/hr.");
    expect(hire()).toBe(280000);
  });

  it("keeps unread text in the field when it is left or Enter is pressed, marked, until it is changed", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    const hire = (): number => useCostStore.getState().roomHireMinor;
    const sentence = "Not read as pounds: the totals use £750.00. Type the amount, like 42.50 or 42.50/hr.";
    for (const entered of ["2,80", "12:30", "45p"]) {
      for (const judge of ["leave", "Enter"] as const) {
        typeOver(field, entered, hire);
        if (judge === "leave") fireEvent.blur(field);
        else fireEvent.keyDown(field, { key: "Enter" });
        expect(field.value, `${entered} ${judge}`).toBe(entered);
        expect(field.getAttribute("aria-invalid"), `${entered} ${judge}`).toBe("true");
        expect(screen.getByTestId("cost-room-hire-unread").textContent, `${entered} ${judge}`).toBe(sentence);
        expect(hire(), `${entered} ${judge}`).toBe(75000);
        fireEvent.blur(field);
      }
    }

    // Changing the text judges it again: 2,80 left, then a 0 added, reads.
    typeOver(field, "2,80", hire);
    fireEvent.blur(field);
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: `${field.value}0` } });
    expect(field.value).toBe("2,800");
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(hire()).toBe(280000);
    fireEvent.blur(field);
    // Left with text it reads, the field shows the stored amount, as always.
    expect(field.value).toBe("2800");
    expect(field.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByTestId("cost-room-hire-unread")).toBeNull();
  });

  it("leaves text kept in a left field alone when the rate is changed elsewhere, and names the new rate", () => {
    render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "12:30" } });
    fireEvent.blur(field);
    act(() => { useCostStore.getState().setRoomHireMinor(99900); });
    expect(field.value).toBe("12:30");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("cost-room-hire-unread").textContent).toBe("Not read as pounds: the totals use £999.00. Type the amount, like 42.50 or 42.50/hr.");
    expect(useCostStore.getState().roomHireMinor).toBe(99900);
  });

  it("shows the stored rate when the lens is opened again, since unread text is not saved", () => {
    const first = render(<CostsLensPanel />);
    const field = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "12:30" } });
    fireEvent.blur(field);
    expect(field.value).toBe("12:30");
    first.unmount();
    render(<CostsLensPanel />);
    const again = screen.getByTestId<HTMLInputElement>("cost-room-hire");
    expect(again.value).toBe("750");
    expect(again.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByTestId("cost-room-hire-unread")).toBeNull();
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
    for (const pasted of ["abc", "45,00x", "42.50px"]) {
      fireEvent.change(field, { target: { value: pasted } });
      expect(field.value).toBe(pasted);
      expect(field.getAttribute("aria-invalid")).toBe("true");
      expect(useCostStore.getState().cateringPerCoverMinor).toBe(4500);
    }
    // Text still on its way to a figure ("45,000", "42.50pp") counts nothing and is not marked while focused.
    for (const pasted of ["45,00", "42.50p", "42p", "50p", "42,50", "£", "."]) {
      fireEvent.change(field, { target: { value: pasted } });
      expect(field.value, pasted).toBe(pasted);
      expect(field.getAttribute("aria-invalid"), pasted).toBeNull();
      expect(screen.queryByTestId("cost-catering-unread"), pasted).toBeNull();
      expect(useCostStore.getState().cateringPerCoverMinor, pasted).toBe(4500);
    }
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
// A record of what a Room hire rate does with texts staff might type or
// paste, set beside the field before this change ("master"). It records
// figures; it does not judge which figure is right. The corpus is a
// reviewer's list of what people might enter, with times, dates, ranges,
// signs, other currencies and joined cells added. Each text starts from the
// example 750 pounds and is entered
// S: typed key by key over the selected figure; P: pasted over it;
// D: typed key by key after emptying the field; E: typed after the figure.
// For each, the record holds master's figure and this field's after leaving
// it, and whether this field was marked while it held the text. Every figure
// that differs from master's is listed with what each field did: here the
// figure as written is counted; or here nothing is counted, the field is
// marked and the line under it names the rate the totals use; or the text
// waits for the owner's decision.
// ---------------------------------------------------------------------------

type Entry = "S" | "P" | "D" | "E";
const ENTRIES = ["S", "P", "D", "E"] as const;

/** Text, then for each way it is entered: [master's figure, this field's, 1 when this field is marked], figures in pence. */
const CORPUS: readonly (readonly [string, Partial<Record<Entry, readonly [number, number, 0 | 1]>>])[] = [
  ["5", { S: [500, 500, 0], P: [500, 500, 0], D: [500, 500, 0] }],
  ["45", { S: [4500, 4500, 0], P: [4500, 4500, 0], D: [4500, 4500, 0] }],
  ["750", { S: [75000, 75000, 0], P: [75000, 75000, 0], D: [75000, 75000, 0] }],
  ["2800", { S: [280000, 280000, 0], P: [280000, 280000, 0], D: [280000, 280000, 0] }],
  ["12500", { S: [1250000, 1250000, 0], P: [1250000, 1250000, 0], D: [1250000, 1250000, 0] }],
  ["1234567", { S: [123456700, 123456700, 0], P: [123456700, 123456700, 0], D: [123456700, 123456700, 0] }],
  ["12345678", { S: [123456700, 75000, 1], P: [75000, 75000, 1], D: [123456700, 75000, 1] }],
  ["0", { S: [0, 0, 0], P: [0, 0, 0], D: [0, 0, 0], E: [750000, 750000, 0] }],
  ["42.5", { S: [42500, 4250, 0], P: [4250, 4250, 0], D: [42500, 4250, 0] }],
  ["42.50", { S: [425000, 4250, 0], P: [4250, 4250, 0], D: [425000, 4250, 0] }],
  ["0.5", { S: [500, 50, 0], P: [50, 50, 0], D: [500, 50, 0] }],
  ["0.50", { S: [5000, 50, 0], P: [50, 50, 0], D: [5000, 50, 0] }],
  [".5", { S: [750500, 50, 0], P: [75000, 50, 0], D: [500, 50, 0] }],
  [".50", { S: [7505000, 50, 0], P: [75000, 50, 0], D: [5000, 50, 0], E: [7505000, 75050, 0] }],
  ["2800.00", { S: [28000000, 280000, 0], P: [280000, 280000, 0], D: [28000000, 280000, 0] }],
  ["750.5", { S: [750500, 75050, 0], P: [75050, 75050, 0], D: [750500, 75050, 0] }],
  ["42.", { S: [4200, 4200, 0], P: [75000, 4200, 0], D: [4200, 4200, 0] }],
  ["42.505", { S: [4250500, 75000, 1], P: [75000, 75000, 1], D: [4250500, 75000, 1] }],
  ["42.50.", { S: [425000, 75000, 1], P: [75000, 75000, 1], D: [425000, 75000, 1] }],
  ["42..5", { S: [42500, 75000, 1], P: [75000, 75000, 1], D: [42500, 75000, 1] }],
  ["£45", { S: [7504500, 4500, 0], P: [4500, 4500, 0], D: [4500, 4500, 0] }],
  ["£42.50", { S: [750425000, 4250, 0], P: [4250, 4250, 0], D: [425000, 4250, 0] }],
  ["£2800", { S: [750280000, 280000, 0], P: [280000, 280000, 0], D: [280000, 280000, 0] }],
  ["£2,800", { S: [750280000, 280000, 0], P: [75000, 280000, 0], D: [280000, 280000, 0] }],
  ["£2,800.00", { S: [750280000, 280000, 0], P: [75000, 280000, 0], D: [28000000, 280000, 0] }],
  ["£.50", { S: [7505000, 50, 0], P: [75000, 50, 0], D: [5000, 50, 0] }],
  ["£ 45", { S: [7504500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["2,800", { S: [280000, 280000, 0], P: [75000, 280000, 0], D: [280000, 280000, 0] }],
  ["1,250", { S: [125000, 125000, 0], P: [75000, 125000, 0], D: [125000, 125000, 0] }],
  ["1,250.50", { S: [12505000, 125050, 0], P: [75000, 125050, 0], D: [12505000, 125050, 0] }],
  ["12,500", { S: [1250000, 1250000, 0], P: [75000, 1250000, 0], D: [1250000, 1250000, 0] }],
  ["2,800.00", { S: [28000000, 280000, 0], P: [75000, 280000, 0], D: [28000000, 280000, 0] }],
  ["1,234,567", { S: [123456700, 123456700, 0], P: [75000, 123456700, 0], D: [123456700, 123456700, 0] }],
  ["10,000.5", { S: [10000500, 1000050, 0], P: [75000, 1000050, 0], D: [10000500, 1000050, 0] }],
  ["2,80", { S: [28000, 75000, 0], P: [75000, 75000, 0], D: [28000, 75000, 0] }],
  ["28,00", { S: [280000, 75000, 0], P: [75000, 75000, 0], D: [280000, 75000, 0] }],
  ["2,8000", { S: [2800000, 75000, 1], P: [75000, 75000, 1], D: [2800000, 75000, 1] }],
  ["2,800,", { S: [280000, 75000, 0], P: [75000, 75000, 0], D: [280000, 75000, 0] }],
  ["42,50", { S: [425000, 75000, 0], P: [75000, 75000, 0], D: [425000, 75000, 0] }],
  ["0,50", { S: [5000, 75000, 1], P: [75000, 75000, 1], D: [5000, 75000, 1] }],
  ["42,5", { S: [42500, 75000, 0], P: [75000, 75000, 0], D: [42500, 75000, 0] }],
  ["2 800", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["45 ", { S: [4500, 4500, 0], P: [4500, 4500, 0], D: [4500, 4500, 0] }],
  [" 45", { S: [4500, 4500, 0], P: [4500, 4500, 0], D: [4500, 4500, 0] }],
  ["1 250.50", { S: [12505000, 75000, 1], P: [75000, 75000, 1], D: [12505000, 75000, 1] }],
  ["45p", { S: [4500, 75000, 0], P: [75000, 75000, 0], D: [4500, 75000, 0] }],
  ["50p", { S: [5000, 75000, 0], P: [75000, 75000, 0], D: [5000, 75000, 0] }],
  ["55pp", { S: [5500, 5500, 0], P: [75000, 5500, 0], D: [5500, 5500, 0] }],
  ["£55pp", { S: [7505500, 5500, 0], P: [75000, 5500, 0], D: [5500, 5500, 0] }],
  ["2800+VAT", { S: [280000, 280000, 0], P: [75000, 280000, 0], D: [280000, 280000, 0] }],
  ["2800 + VAT", { S: [280000, 280000, 0], P: [75000, 280000, 0], D: [280000, 280000, 0] }],
  ["2800 inc VAT", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["2.8k", { S: [2800, 75000, 1], P: [75000, 75000, 1], D: [2800, 75000, 1] }],
  ["2k", { S: [200, 75000, 1], P: [75000, 75000, 1], D: [200, 75000, 1] }],
  ["45/head", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["10%", { S: [1000, 75000, 1], P: [75000, 75000, 1], D: [1000, 75000, 1] }],
  ["2800p", { S: [280000, 75000, 0], P: [75000, 75000, 0], D: [280000, 75000, 0] }],
  ["2800#", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["2800+", { S: [280000, 280000, 0], P: [75000, 280000, 0], D: [280000, 280000, 0] }],
  ["2800-", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["28p00", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["p2800", { S: [750280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["2800'", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["280o", { S: [28000, 75000, 1], P: [75000, 75000, 1], D: [28000, 75000, 1] }],
  ["28o0", { S: [28000, 75000, 1], P: [75000, 75000, 1], D: [28000, 75000, 1] }],
  ["2800]", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["2800/", { S: [280000, 280000, 0], P: [75000, 280000, 0], D: [280000, 280000, 0] }],
  ["2800=", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["-45", { S: [7504500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["+45", { S: [7504500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["£", { S: [75000, 75000, 0], P: [75000, 75000, 0], D: [0, 75000, 0] }],
  [".", { S: [75000, 75000, 0], P: [75000, 75000, 0], D: [0, 75000, 0] }],
  ["", { S: [0, 0, 0], P: [0, 0, 0], D: [0, 0, 0] }],
  [" ", { S: [0, 0, 0], P: [0, 0, 0], D: [0, 0, 0], E: [75000, 75000, 0] }],
  ["p", { S: [75000, 75000, 1], P: [75000, 75000, 1], D: [0, 75000, 1], E: [75000, 75000, 0] }],
  [",000", { E: [75000000, 75000000, 0] }],
  [".5.", { E: [750500, 75000, 1] }],
  ["#", { E: [75000, 75000, 1] }],
  ["00", { E: [7500000, 7500000, 0] }],
  ["12:30", { S: [123000, 75000, 1], P: [75000, 75000, 1], D: [123000, 75000, 1] }],
  ["19:00", { S: [190000, 75000, 1], P: [75000, 75000, 1], D: [190000, 75000, 1] }],
  ["12/30", { S: [123000, 75000, 1], P: [75000, 75000, 1], D: [123000, 75000, 1] }],
  ["9/12/26", { S: [9122600, 75000, 1], P: [75000, 75000, 1], D: [9122600, 75000, 1] }],
  ["12/6/27", { S: [1262700, 75000, 1], P: [75000, 75000, 1], D: [1262700, 75000, 1] }],
  ["40-50", { S: [405000, 75000, 1], P: [75000, 75000, 1], D: [405000, 75000, 1] }],
  ["40–50", { S: [405000, 75000, 1], P: [75000, 75000, 1], D: [405000, 75000, 1] }],
  ["45-50", { S: [455000, 75000, 1], P: [75000, 75000, 1], D: [455000, 75000, 1] }],
  ["45 to 50", { S: [455000, 75000, 1], P: [75000, 75000, 1], D: [455000, 75000, 1] }],
  ["3x42", { S: [34200, 75000, 1], P: [75000, 75000, 1], D: [34200, 75000, 1] }],
  ["42+20%", { S: [422000, 75000, 1], P: [75000, 75000, 1], D: [422000, 75000, 1] }],
  ["£42/30mins", { S: [750423000, 75000, 1], P: [75000, 75000, 1], D: [423000, 75000, 1] }],
  ["1e3", { S: [1300, 75000, 1], P: [75000, 75000, 1], D: [1300, 75000, 1] }],
  ["42p", { S: [4200, 75000, 0], P: [75000, 75000, 0], D: [4200, 75000, 0] }],
  ["1.5k", { S: [1500, 75000, 1], P: [75000, 75000, 1], D: [1500, 75000, 1] }],
  ["£2.8k", { S: [7502800, 75000, 1], P: [75000, 75000, 1], D: [2800, 75000, 1] }],
  ["c.40", { S: [7504000, 75000, 1], P: [75000, 75000, 1], D: [4000, 75000, 1] }],
  ["c.2800", { S: [750280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["-42", { S: [7504200, 75000, 1], P: [75000, 75000, 1], D: [4200, 75000, 1] }],
  ["-£42.50", { S: [750425000, 75000, 1], P: [75000, 75000, 1], D: [425000, 75000, 1] }],
  ["(42.50)", { S: [750425000, 75000, 1], P: [75000, 75000, 1], D: [425000, 75000, 1] }],
  ["€42.50", { S: [750425000, 75000, 1], P: [75000, 75000, 1], D: [425000, 75000, 1] }],
  ["$42.50", { S: [750425000, 75000, 1], P: [75000, 75000, 1], D: [425000, 75000, 1] }],
  ["€45", { S: [7504500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["1.234,56", { S: [12345600, 75000, 1], P: [75000, 75000, 1], D: [12345600, 75000, 1] }],
  ["12,50", { S: [125000, 75000, 0], P: [75000, 75000, 0], D: [125000, 75000, 0] }],
  ["42 50", { S: [425000, 75000, 1], P: [75000, 75000, 1], D: [425000, 75000, 1] }],
  ["1 234", { S: [123400, 75000, 1], P: [75000, 75000, 1], D: [123400, 75000, 1] }],
  ["1\u00a0234", { S: [123400, 75000, 1], P: [75000, 75000, 1], D: [123400, 75000, 1] }],
  ["1\u00a0234.56", { S: [12345600, 75000, 1], P: [75000, 75000, 1], D: [12345600, 75000, 1] }],
  ["42.50\t10.00", { S: [425010000, 75000, 1], P: [75000, 75000, 1], D: [425010000, 75000, 1] }],
  ["10,000,000", { S: [100000000, 75000, 1], P: [75000, 75000, 1], D: [100000000, 75000, 1] }],
  ["2800 p.a.", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["2800 pa", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["2800 (ex VAT)", { S: [280000, 75000, 1], P: [75000, 75000, 1], D: [280000, 75000, 1] }],
  ["£2,800 + VAT", { S: [750280000, 280000, 0], P: [75000, 280000, 0], D: [280000, 280000, 0] }],
  ["£45pp", { S: [7504500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["£42.50 + £5", { S: [750425000, 75000, 1], P: [75000, 75000, 1], D: [4250500, 75000, 1] }],
  ["45PP", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["2,800.5", { S: [2800500, 280050, 0], P: [75000, 280050, 0], D: [2800500, 280050, 0] }],
  ["45/hr", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["45 / hour", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["2800/yr", { S: [280000, 280000, 0], P: [75000, 280000, 0], D: [280000, 280000, 0] }],
  ["45 + VAT", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["45+VAT", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["45+", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["45/", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["45pp", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["45 pp", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["45 Pp", { S: [4500, 4500, 0], P: [75000, 4500, 0], D: [4500, 4500, 0] }],
  ["45ppm", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["45ppp", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["45ppx", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["45 per head", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["3 nights", { S: [300, 75000, 1], P: [75000, 75000, 1], D: [300, 75000, 1] }],
  ["120 guests", { S: [12000, 75000, 1], P: [75000, 75000, 1], D: [12000, 75000, 1] }],
  ["7.30 pm", { S: [73000, 75000, 1], P: [75000, 75000, 1], D: [73000, 75000, 1] }],
  ["50 pence", { S: [5000, 75000, 1], P: [75000, 75000, 1], D: [5000, 75000, 1] }],
  ["12 June", { S: [1200, 75000, 1], P: [75000, 75000, 1], D: [1200, 75000, 1] }],
  ["45 euros", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["2 thousand", { S: [200, 75000, 1], P: [75000, 75000, 1], D: [200, 75000, 1] }],
  ["10 %", { S: [1000, 75000, 1], P: [75000, 75000, 1], D: [1000, 75000, 1] }],
  ["45/30", { S: [453000, 75000, 1], P: [75000, 75000, 1], D: [453000, 75000, 1] }],
  ["45 + 10", { S: [451000, 75000, 1], P: [75000, 75000, 1], D: [451000, 75000, 1] }],
  ["0,800", { S: [80000, 75000, 1], P: [75000, 75000, 1], D: [80000, 75000, 1] }],
  ["000,800", { S: [80000, 75000, 1], P: [75000, 75000, 1], D: [80000, 75000, 1] }],
  ["45 ５０", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["45 ½", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["45/５０", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
  ["45 + ½", { S: [4500, 75000, 1], P: [75000, 75000, 1], D: [4500, 75000, 1] }],
];

const MULTIPLIED = "master dropped the point and multiplied the pence";
const PILED = "master refused the first key and piled the rest onto the old figure, or refused the paste";
const THOUSANDS_PASTED = "master refused a pasted figure in thousands form and kept the old rate";
const WORDS_PASTED = "master refused the paste and kept the old rate; typed, it counted the same figure";

/** [text, the ways it is entered, what master did]: here the figure as written is counted. */
const COUNTS_THE_FIGURE_WRITTEN: readonly (readonly [string, string, string])[] = [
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
  ["2,800", "P", THOUSANDS_PASTED],
  ["1,250", "P", THOUSANDS_PASTED],
  ["1,250.50", "SPD", `${MULTIPLIED}, or refused the paste`],
  ["12,500", "P", THOUSANDS_PASTED],
  ["2,800.00", "SPD", `${MULTIPLIED}, or refused the paste`],
  ["1,234,567", "P", THOUSANDS_PASTED],
  ["10,000.5", "SPD", `${MULTIPLIED}, or refused the paste`],
  ["55pp", "P", WORDS_PASTED],
  ["£55pp", "SP", PILED],
  ["2800+VAT", "P", WORDS_PASTED],
  ["2800 + VAT", "P", WORDS_PASTED],
  ["45/head", "P", WORDS_PASTED],
  ["2800+", "P", WORDS_PASTED],
  ["2800/", "P", WORDS_PASTED],
  ["£2,800 + VAT", "SP", PILED],
  ["£45pp", "SP", PILED],
  ["45PP", "P", WORDS_PASTED],
  ["2,800.5", "SPD", `${MULTIPLIED}, or refused the paste`],
  ["45/hr", "P", WORDS_PASTED],
  ["45 / hour", "P", WORDS_PASTED],
  ["2800/yr", "P", WORDS_PASTED],
  ["45 + VAT", "P", WORDS_PASTED],
  ["45+VAT", "P", WORDS_PASTED],
  ["45+", "P", WORDS_PASTED],
  ["45/", "P", WORDS_PASTED],
  ["45pp", "P", WORDS_PASTED],
  ["45 pp", "P", WORDS_PASTED],
  ["45 Pp", "P", WORDS_PASTED],
];

const SEVEN_DIGITS = "master counted only the first seven digits";
const EXTRA_POINT = "master dropped a second point or counted a third decimal place";
const MARK_DROPPED = "master refused the letter or sign and counted the digits around it";
const LEADING_MARK = "master refused the leading mark and counted the digits after it, onto the old figure when it was selected";
const JOINED = "master joined the digits of a time, a date, a range or a second figure into one figure";
const NO_DIGIT_EMPTIED = "emptied first, then text with no digit: master kept the 0 of the emptying, and here the rate goes back to where the edit began";
const WORD_AFTER_SPACE = "master refused the space and the word after the figure, and counted the digits typed before them";
const OTHER_NUMBER = "master refused a digit of another script or a fraction, and counted the digits before it";

/** [text, the ways it is entered, what master did]: here nothing is counted, and the field says so. */
const COUNTS_NOTHING_MARKED: readonly (readonly [string, string, string])[] = [
  ["12345678", "SD", SEVEN_DIGITS],
  ["42.505", "SD", EXTRA_POINT],
  ["42.50.", "SD", EXTRA_POINT],
  ["42..5", "SD", EXTRA_POINT],
  ["45p", "SD", MARK_DROPPED],
  ["50p", "SD", MARK_DROPPED],
  ["2800 inc VAT", "SD", WORD_AFTER_SPACE],
  ["2.8k", "SD", MARK_DROPPED],
  ["2k", "SD", MARK_DROPPED],
  ["10%", "SD", MARK_DROPPED],
  ["2800p", "SD", MARK_DROPPED],
  ["2800#", "SD", MARK_DROPPED],
  ["2800-", "SD", MARK_DROPPED],
  ["28p00", "SD", MARK_DROPPED],
  ["p2800", "SD", LEADING_MARK],
  ["2800'", "SD", MARK_DROPPED],
  ["280o", "SD", MARK_DROPPED],
  ["28o0", "SD", MARK_DROPPED],
  ["2800]", "SD", MARK_DROPPED],
  ["2800=", "SD", MARK_DROPPED],
  ["-45", "SD", LEADING_MARK],
  ["+45", "SD", LEADING_MARK],
  ["£", "D", NO_DIGIT_EMPTIED],
  [".", "D", NO_DIGIT_EMPTIED],
  ["p", "D", NO_DIGIT_EMPTIED],
  [".5.", "E", EXTRA_POINT],
  ["12:30", "SD", JOINED],
  ["19:00", "SD", JOINED],
  ["12/30", "SD", JOINED],
  ["9/12/26", "SD", JOINED],
  ["12/6/27", "SD", JOINED],
  ["40-50", "SD", JOINED],
  ["40–50", "SD", JOINED],
  ["45-50", "SD", JOINED],
  ["45 to 50", "SD", JOINED],
  ["3x42", "SD", JOINED],
  ["42+20%", "SD", JOINED],
  ["£42/30mins", "SD", JOINED],
  ["1e3", "SD", JOINED],
  ["42p", "SD", MARK_DROPPED],
  ["1.5k", "SD", MARK_DROPPED],
  ["£2.8k", "SD", LEADING_MARK],
  ["c.40", "SD", LEADING_MARK],
  ["c.2800", "SD", LEADING_MARK],
  ["-42", "SD", LEADING_MARK],
  ["-£42.50", "SD", LEADING_MARK],
  ["(42.50)", "SD", LEADING_MARK],
  ["€42.50", "SD", LEADING_MARK],
  ["$42.50", "SD", LEADING_MARK],
  ["€45", "SD", LEADING_MARK],
  ["42.50\t10.00", "SD", JOINED],
  ["10,000,000", "SD", SEVEN_DIGITS],
  ["2800 p.a.", "SD", WORD_AFTER_SPACE],
  ["2800 pa", "SD", WORD_AFTER_SPACE],
  ["2800 (ex VAT)", "SD", WORD_AFTER_SPACE],
  ["£42.50 + £5", "SD", JOINED],
  ["45ppm", "SD", MARK_DROPPED],
  ["45ppp", "SD", MARK_DROPPED],
  ["45ppx", "SD", MARK_DROPPED],
  ["45 per head", "SD", WORD_AFTER_SPACE],
  ["3 nights", "SD", WORD_AFTER_SPACE],
  ["120 guests", "SD", WORD_AFTER_SPACE],
  ["7.30 pm", "SD", WORD_AFTER_SPACE],
  ["50 pence", "SD", WORD_AFTER_SPACE],
  ["12 June", "SD", WORD_AFTER_SPACE],
  ["45 euros", "SD", WORD_AFTER_SPACE],
  ["2 thousand", "SD", WORD_AFTER_SPACE],
  ["10 %", "SD", WORD_AFTER_SPACE],
  ["45/30", "SD", JOINED],
  ["45 + 10", "SD", JOINED],
  ["0,800", "SD", MARK_DROPPED],
  ["000,800", "SD", MARK_DROPPED],
  ["45 ５０", "SD", OTHER_NUMBER],
  ["45 ½", "SD", OTHER_NUMBER],
  ["45/５０", "SD", OTHER_NUMBER],
  ["45 + ½", "SD", OTHER_NUMBER],
];

const COMMA = "a comma out of thousands form: whether it is a decimal comma is the owner's to decide";
const SPACE = "a space inside the figure: whether it is part of the figure is the owner's to decide";

/** [text, the ways it is entered, why it waits]: here nothing is counted, and the field says so. */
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
  ["1.234,56", "SD", COMMA],
  ["12,50", "SD", COMMA],
  ["42 50", "SD", SPACE],
  ["1 234", "SD", SPACE],
  ["1\u00a0234", "SD", SPACE],
  ["1\u00a0234.56", "SD", SPACE],
];

interface Entered {
  /** What the field shows while it holds the text, and whether it is marked. */
  readonly shown: string;
  readonly marked: boolean;
  /** The line under the field, if any, and the rate stored meanwhile. */
  readonly line: string | null;
  readonly focusedMinor: number;
  /** The rate once the field is left, and what the left field shows. */
  readonly counted: number;
  readonly leftShown: string;
  readonly leftMarked: boolean;
  readonly leftLine: string | null;
}

/** Enters the text one way into the Room hire field, then leaves it. */
function enterRoomHire(entry: Entry, text: string): Entered {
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
  const shown = field.value;
  const marked = field.getAttribute("aria-invalid") === "true";
  const line = screen.queryByTestId("cost-room-hire-unread")?.textContent ?? null;
  const focusedMinor = useCostStore.getState().roomHireMinor;
  fireEvent.blur(field);
  const counted = useCostStore.getState().roomHireMinor;
  const leftShown = field.value;
  const leftMarked = field.getAttribute("aria-invalid") === "true";
  const leftLine = screen.queryByTestId("cost-room-hire-unread")?.textContent ?? null;
  view.unmount();
  return { shown, marked, line, focusedMinor, counted, leftShown, leftMarked, leftLine };
}

describe("CostsLensPanel — a record of rates as staff might enter them, beside the field before this change", () => {
  beforeEach(() => { fixtures.viewAsStaff(); });

  it("records each text's figure and marking, and lists what each field did where the figures differ", () => {
    const tally = { same: 0, written: 0, refused: 0, owners: 0 };
    const listedAs = new Map<string, "written" | "refused" | "owners">();
    const listedTwice: string[] = [];
    for (const [kind, list] of [["written", COUNTS_THE_FIGURE_WRITTEN], ["refused", COUNTS_NOTHING_MARKED], ["owners", OWNERS_TO_DECIDE]] as const) {
      for (const [text, entries] of list) {
        for (const entry of entries) {
          const row = `${entry} ${JSON.stringify(text)}`;
          if (listedAs.has(row)) listedTwice.push(row);
          listedAs.set(row, kind);
        }
      }
    }
    const miscounted: string[] = [];
    const misshown: string[] = [];
    const unexplained: string[] = [];
    const listedButSame: string[] = [];
    const listedAgainstItsMark: string[] = [];
    const entered = new Set<string>();
    for (const [text, entries] of CORPUS) {
      for (const entry of ENTRIES) {
        const figures = entries[entry];
        if (figures === undefined) continue;
        const [master, expected, mark] = figures;
        const row = `${entry} ${JSON.stringify(text)}`;
        entered.add(row);
        const result = enterRoomHire(entry, text);
        const kind = listedAs.get(row);
        if (result.counted !== expected) miscounted.push(`${row}: ${String(result.counted)}, not ${String(expected)}`);
        const words = mark === 1 ? `Not read as pounds: the totals use ${formatMinorAsCurrency(result.focusedMinor)}. Type the amount, like 42.50 or 42.50/hr.` : null;
        if (result.shown !== (entry === "E" ? `750${text}` : text) || result.marked !== (mark === 1) || result.line !== words) {
          misshown.push(`${row}: shows ${JSON.stringify(result.shown)}, ${result.marked ? "marked" : "unmarked"}, line ${JSON.stringify(result.line)}`);
        }
        // A figure counted is never marked. Text that counts nothing is marked while focused unless it is
        // still on its way to a figure ("2,80", "45p"); left, it is judged whole: kept as typed and marked.
        const leftWords = `Not read as pounds: the totals use ${formatMinorAsCurrency(result.counted)}. Type the amount, like 42.50 or 42.50/hr.`;
        const leftAsKept = result.leftMarked && result.leftShown === result.shown && result.leftLine === leftWords;
        const leftAsStored = !result.leftMarked && result.leftLine === null
          && result.leftShown === (result.counted / 100).toFixed(2).replace(/\.00$/u, "");
        if (!(leftAsKept || leftAsStored) || (mark === 1 && !result.leftMarked)) {
          misshown.push(`${row}: left shows ${JSON.stringify(result.leftShown)}, ${result.leftMarked ? "marked" : "unmarked"}, line ${JSON.stringify(result.leftLine)}`);
        }
        if (kind === "written" && (mark === 1 || result.leftMarked)) listedAgainstItsMark.push(row);
        if ((kind === "refused" || kind === "owners") && !result.leftMarked) listedAgainstItsMark.push(row);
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
    expect(misshown).toEqual([]);
    expect(unexplained).toEqual([]);
    expect(listedButSame).toEqual([]);
    expect(listedAgainstItsMark).toEqual([]);
    expect(listedTwice).toEqual([]);
    // A listed row for a text the corpus does not hold would explain nothing.
    expect([...listedAs.keys()].filter((row) => !entered.has(row))).toEqual([]);
    // How the record divides. Moving a row between lists changes this count too.
    expect(tally).toEqual({ same: 192, written: 73, refused: 148, owners: 30 });
  });
});
