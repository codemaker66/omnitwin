import type { ReactElement } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { EventDayOpsBoardSchema, EventInstructionsSchema, EventPhaseGraphSchema, HallkeeperSheetV2Schema, OpsHandoffPackBundleSchema, type EventPhaseGraph, type SheetLineChange } from "@omnitwin/types";
import { HallkeeperWorkspace, type HallkeeperWorkspaceProps } from "../HallkeeperWorkspace.js";
import { useHallkeeperContext, type HallkeeperVerifiedContext } from "../useHallkeeperContext.js";
import { useSheetReviewStatus } from "../useSheetReviewStatus.js";

vi.mock("../useHallkeeperContext.js", () => ({ useHallkeeperContext: vi.fn() }));
vi.mock("../useSheetReviewStatus.js", () => ({ useSheetReviewStatus: vi.fn() }));
// Geometry and object linkage retain their own real-render tests. Here the
// marker callback exercises the workspace's category/filter/page navigation.
vi.mock("../InteractiveFloorPlan.js", () => ({
  InteractiveFloorPlan: ({ onMarkerClick }: { readonly onMarkerClick: (key: string) => void }) => (
    <div role="group" aria-label="Interactive saved floor plan">
      <button type="button" onClick={() => { onMarkerClick("dress|Centre|Linen 07|1"); }}>Find Linen 07 in the manifest</button>
    </div>
  ),
}));

const CONFIG_ID = "00000000-0000-4000-8000-000000000001";
const VENUE_ID = "00000000-0000-4000-8000-000000000002";
const ROOM_ID = "00000000-0000-4000-8000-000000000003";
const EVENT_ID = "00000000-0000-4000-8000-000000000004";
const rowKey = (index: number): string => `furniture|Centre|Table ${String(index).padStart(2, "0")}|0`;

const sheet = HallkeeperSheetV2Schema.parse({
  config: { id: CONFIG_ID, name: "Trust dinner — room setup", guestCount: 120, layoutStyle: "dinner-rounds" },
  venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
  space: { name: "North Gallery", widthM: 20, lengthM: 10, heightM: 5 },
  timing: null, instructions: null,
  phases: [
    { phase: "furniture", zones: [{ zone: "Centre", rows: Array.from({ length: 12 }, (_, offset) => {
      const index = offset + 1;
      return { key: rowKey(index), name: `Table ${String(index).padStart(2, "0")}`, category: "table", qty: 1,
        afterDepth: 0, isAccessory: false, notes: index === 9 ? "Board members at this table" : "", positions: [] };
    }) }] },
    { phase: "dress", zones: [{ zone: "Centre", rows: Array.from({ length: 8 }, (_, offset) => {
      const name = `Linen ${String(offset + 1).padStart(2, "0")}`;
      return { key: `dress|Centre|${name}|1`, name, category: "decor", qty: 1,
        afterDepth: 1, isAccessory: true, notes: "", positions: [] };
    }) }] },
  ],
  totals: { entries: [], totalRows: 20, totalItems: 20 }, diagramUrl: null, floorPlan: null,
  webViewUrl: `https://example.test/hallkeeper/${CONFIG_ID}`, generatedAt: "2026-09-07T09:00:00.000Z", approval: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useHallkeeperContext).mockReturnValue({ status: "idle", context: null, error: null, retry: vi.fn() });
  vi.mocked(useSheetReviewStatus).mockReturnValue(null);
});
afterEach(cleanup);

type SheetProps = Omit<HallkeeperWorkspaceProps, "eventContext">;

/** Stands in for the page, which reads the event and hands on what the read gives (here useHallkeeperContext is a stand-in). */
function SheetWithEvent(props: SheetProps): ReactElement {
  return <HallkeeperWorkspace {...props} eventContext={useHallkeeperContext(props.data.config.id, null)} />;
}

function mount(overrides: Partial<SheetProps> = {}) {
  const props: SheetProps = {
    data: sheet, checks: {}, onToggle: vi.fn(), highlightedRowKey: null, onHighlight: vi.fn(), disabled: false,
    notices: null, details: <p>Office briefing and day-of contact</p>, downloadBusy: false, onDownload: vi.fn(), onPrint: vi.fn(),
    ...overrides,
  };
  const rendered = render(<MemoryRouter><SheetWithEvent {...props} /></MemoryRouter>);
  return { ...rendered, props };
}

function setupPanel() {
  return within(screen.getByRole("region", { name: "Setup workspace" }));
}

describe("HallkeeperWorkspace compact working views", () => {
  it("shows five working rows at a time and preserves every remaining row through pagination", () => {
    mount();
    expect(screen.getByRole("heading", { level: 1, name: "North Gallery" })).toBeTruthy();
    expect(screen.getByText(sheet.config.name, { exact: true })).toBeTruthy();
    expect(setupPanel().getAllByRole("checkbox", { name: /^Table /u })).toHaveLength(5);
    expect(setupPanel().queryByRole("checkbox", { name: /^Table 06/u })).toBeNull();
    expect(setupPanel().getByText("1–5 of 12 checks")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next setup items" }));
    expect(setupPanel().getAllByRole("checkbox", { name: /^Table /u })).toHaveLength(5);
    expect(setupPanel().getByRole("checkbox", { name: /^Table 06/u })).toBeTruthy();
    expect(setupPanel().getByText("6–10 of 12 checks")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next setup items" }));
    expect(setupPanel().getAllByRole("checkbox", { name: /^Table /u })).toHaveLength(2);
    expect(setupPanel().getByText("11–12 of 12 checks")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next setup items" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous setup items" }));
    expect(setupPanel().getByText("6–10 of 12 checks")).toBeTruthy();
  });

  it("filters category, unchecked work and planner notes without mutating the checklist", () => {
    const { props } = mount({ checks: { [rowKey(1)]: true, [rowKey(2)]: true } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Remaining" }));
    expect(setupPanel().queryByRole("checkbox", { name: /^Table 01/u })).toBeNull();
    expect(setupPanel().getByRole("checkbox", { name: /^Table 03/u })).toBeTruthy();
    expect(setupPanel().getByText("1–5 of 10 checks")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a setup item" }), { target: { value: "Board members" } });
    expect(setupPanel().getAllByRole("checkbox", { name: /^Table /u })).toHaveLength(1);
    expect(setupPanel().getByRole("checkbox", { name: /^Table 09/u })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a setup item" }), { target: { value: "" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Setup category" }), { target: { value: "dress" } });
    expect(setupPanel().getAllByRole("checkbox", { name: /^Linen /u })).toHaveLength(5);
    expect(setupPanel().queryByRole("checkbox", { name: /^Table /u })).toBeNull();
    expect(props.onToggle).not.toHaveBeenCalled();
  });

  it("passes the exact stable key when a later-page row is checked", () => {
    const { props } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Next setup items" }));
    fireEvent.click(setupPanel().getByRole("checkbox", { name: /^Table 07/u }));
    expect(props.onToggle).toHaveBeenCalledExactlyOnceWith(rowKey(7));
    expect(props.onHighlight).not.toHaveBeenCalled();
  });

  it("navigates from a plan marker to the correct category and page without recording a check", () => {
    const key = "dress|Centre|Linen 07|1";
    const { props } = mount({ checks: { [key]: true } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Remaining" }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a setup item" }), { target: { value: "Table 01" } });
    fireEvent.click(screen.getByRole("button", { name: /Hosting/u }));
    fireEvent.click(screen.getByRole("button", { name: "Find Linen 07 in the manifest" }));
    expect(screen.getByRole("option", { name: "Dress", selected: true })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "Find a setup item" })).toHaveProperty("value", "");
    expect(screen.getByRole("checkbox", { name: "Remaining", checked: false })).toBeTruthy();
    expect(setupPanel().getByRole("checkbox", { name: /^Linen 07/u, checked: true })).toBeTruthy();
    expect(setupPanel().getByText("6–8 of 8 checks")).toBeTruthy();
    expect(props.onHighlight).toHaveBeenCalledExactlyOnceWith(key);
    expect(props.onToggle).not.toHaveBeenCalled();
  });

  it("treats every lifecycle stage selection as navigation, with no completion write", () => {
    const { props } = mount();
    const stageNav = within(screen.getByRole("navigation", { name: "Event workflow views" }));
    for (const name of ["Prepare", "Setup", "Checks", "Hosting", "Reset", "Handback"]) {
      fireEvent.click(stageNav.getByRole("button", { name: new RegExp(name, "u") }));
      expect(screen.getByRole("region", { name: `${name} workspace` })).toBeTruthy();
    }
    expect(props.onToggle).not.toHaveBeenCalled();
    expect(props.onHighlight).not.toHaveBeenCalled();
  });

  it("keeps the facts in view above the stages, whichever stage is open (roadmap N4)", () => {
    mount({ data: { ...sheet, instructions: { specialInstructions: "", dayOfContact: { name: "Elaine Gray", role: "", phone: "0141 552 2418", email: "" },
      phaseDeadlines: [], accessNotes: "", accessibility: null, dietary: null, doorSchedule: null } } });
    const band = screen.getByRole("region", { name: "Keep in view" });
    const stageNav = screen.getByRole("navigation", { name: "Event workflow views" });
    const order = Array.from(document.querySelectorAll("section, nav"));
    expect(order.indexOf(band)).toBeLessThan(order.indexOf(stageNav));
    for (const name of ["Prepare", "Hosting", "Handback"]) {
      fireEvent.click(within(stageNav).getByRole("button", { name: new RegExp(name, "u") }));
      expect(within(screen.getByRole("region", { name: "Keep in view" })).getByRole("link", { name: "Call Elaine Gray on 0141 552 2418" })).toBeTruthy();
    }
  });

  it("says a sheet is rejected in a band under the heading, before its facts and its work (roadmap N4)", () => {
    vi.mocked(useSheetReviewStatus).mockReturnValue("rejected");
    mount();
    const band = screen.getByRole("alert");
    expect(band.textContent).toContain("Do not prepare the room from this sheet.");
    const order = Array.from(document.querySelectorAll("[role='alert'], section, nav"));
    expect(order.indexOf(band)).toBeLessThan(order.indexOf(screen.getByRole("region", { name: "Keep in view" })));
    expect(order.indexOf(band)).toBeLessThan(order.indexOf(screen.getByRole("navigation", { name: "Event workflow views" })));
  });

  it("gives an approved sheet one stamp and no band, where it used to name its version three times", () => {
    vi.mocked(useSheetReviewStatus).mockReturnValue("approved");
    const { container } = mount({ data: { ...sheet, approval: { version: 3, approvedAt: "2026-04-17T14:30:00.000Z", approverName: "Catherine Tait" } } });
    expect(screen.getByText("Approved v3 · Fri 17 Apr, 15:30 · Catherine Tait")).toBeTruthy();
    expect(container.querySelector(".hkf-approval-band")).toBeNull();
    const main = container.querySelector(".hkf-main")?.textContent ?? "";
    expect(main.match(/v3/gu)).toHaveLength(1);
  });

  it("opens the brief in place, with no arrow promising another page", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Brief & contacts" }));
    expect(screen.getByRole("dialog", { name: "Brief & contacts" })).toBeTruthy();
  });

  it("says that the room could not be checked, never that it was and has no drawing", () => {
    vi.mocked(useHallkeeperContext).mockReturnValue({ status: "error", context: null, error: "Context unavailable", retry: vi.fn() });
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Room plan" }));
    expect(screen.getByText("Room reference unavailable")).toBeTruthy();
    expect(screen.getByText("The room could not be checked. Retry context in Keep in view above to see its drawing.")).toBeTruthy();
    expect(screen.queryByText(/this verified room/u)).toBeNull();
    // The button it names stands there.
    expect(within(screen.getByRole("region", { name: "Keep in view" })).getByRole("button", { name: "Retry context" })).toBeTruthy();
  });

  it("speaks of furniture to select only under the drawing that has some", () => {
    const { container } = mount();
    const foot = (): string => container.querySelector(".hkf-plan-footer > span")?.textContent ?? "";
    expect(foot()).toBe("Select furniture to find its setup check");
    fireEvent.click(screen.getByRole("button", { name: "Room plan" }));
    expect(foot()).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Event layout" }));
    expect(foot()).toBe("Select furniture to find its setup check");
    cleanup();

    mount({ highlightedRowKey: rowKey(1) });
    expect(screen.getByText("Selected furniture is highlighted")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Room plan" }));
    expect(screen.queryByText("Selected furniture is highlighted")).toBeNull();
    // What was selected can still be let go from here.
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeTruthy();
  });

  it("on a phone gives the work and the plan turns, the work first (roadmap N4)", () => {
    const { container, props } = mount();
    const area = container.querySelector(".hkf-work-area");
    const phone = within(screen.getByRole("group", { name: "Show on this phone" }));
    expect(area?.getAttribute("data-phone-view")).toBe("work");
    expect(phone.getByRole("button", { name: "Checklist", pressed: true })).toBeTruthy();
    fireEvent.click(phone.getByRole("button", { name: "Plan" }));
    expect(area?.getAttribute("data-phone-view")).toBe("plan");
    // A marker on the plan leads back to its row, in the work.
    fireEvent.click(screen.getByRole("button", { name: "Find Linen 07 in the manifest" }));
    expect(area?.getAttribute("data-phone-view")).toBe("work");
    expect(props.onHighlight).toHaveBeenCalledWith("dress|Centre|Linen 07|1");
    // The first turn is named after the stage's own work, and a stage brings it back.
    fireEvent.click(phone.getByRole("button", { name: "Plan" }));
    fireEvent.click(within(screen.getByRole("navigation", { name: "Event workflow views" })).getByRole("button", { name: /Hosting/u }));
    expect(area?.getAttribute("data-phone-view")).toBe("work");
    expect(phone.getByRole("button", { name: "Hosting", pressed: true })).toBeTruthy();
  });

  it("brings the plan forward for a row's Locate and keeps the reader's filters", () => {
    const located = { ...sheet, phases: sheet.phases.map((entry) => ({ ...entry, zones: entry.zones.map((zone) => ({ ...zone,
      rows: zone.rows.map((row) => row.key === rowKey(3) ? { ...row, positions: [{ objectId: "00000000-0000-4000-8000-0000000000aa", x: 2, z: 3, rotationY: 0 }] } : row) })) })) };
    const { container, props } = mount({ data: located });
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a setup item" }), { target: { value: "Table 03" } });
    fireEvent.click(screen.getByRole("button", { name: "Locate Table 03 on floor plan" }));
    expect(container.querySelector(".hkf-work-area")?.getAttribute("data-phone-view")).toBe("plan");
    expect(props.onHighlight).toHaveBeenCalledExactlyOnceWith(rowKey(3));
    expect(screen.getByRole("searchbox", { name: "Find a setup item" })).toHaveProperty("value", "Table 03");
  });

  it("keeps real setup checks usable when the optional event context fails", () => {
    const retry = vi.fn();
    vi.mocked(useHallkeeperContext).mockReturnValue({ status: "error", context: null, error: "Event context could not be verified", retry });
    const { props } = mount();
    expect(screen.getByText("Event context could not be verified")).toBeTruthy();
    fireEvent.click(setupPanel().getByRole("checkbox", { name: /^Table 01/u }));
    expect(props.onToggle).toHaveBeenCalledExactlyOnceWith(rowKey(1));
    fireEvent.click(screen.getByRole("button", { name: "Retry context" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("prevents check writes when shared progress is unavailable while retaining view navigation", () => {
    const { props } = mount({ disabled: true });
    const check = setupPanel().getByRole("checkbox", { name: /^Table 01/u });
    expect(check.hasAttribute("disabled")).toBe(true);
    fireEvent.click(check);
    fireEvent.click(screen.getByRole("button", { name: "Next setup items" }));
    expect(setupPanel().getByText("6–10 of 12 checks")).toBeTruthy();
    expect(props.onToggle).not.toHaveBeenCalled();
  });

  it("says that the shared checks are being read, and nothing of how a row stands, until they are", () => {
    const { props } = mount({ disabled: true, checksReading: true });
    const row = setupPanel().getByRole("button", { name: /^Table 01/u });
    expect(row.hasAttribute("disabled")).toBe(true);
    expect([row.getAttribute("aria-checked"), row.getAttribute("aria-readonly")]).toEqual([null, null]);
    // The one box there is belongs to the list's own filter.
    expect(setupPanel().getAllByRole("checkbox")).toEqual([setupPanel().getByRole("checkbox", { name: "Remaining" })]);
    fireEvent.click(row);
    expect(props.onToggle).not.toHaveBeenCalled();
    expect(setupPanel().getByRole("status").textContent).toBe("Reading the shared checks…");
    expect(setupPanel().getByText("—")).toBeTruthy();
    expect(screen.getByText("Checks not read yet")).toBeTruthy();
    expect(screen.queryByText(/unavailable\. Reload/u)).toBeNull();
    // Looking round the sheet goes on.
    fireEvent.click(screen.getByRole("button", { name: "Next setup items" }));
    expect(setupPanel().getByText("6–10 of 12 checks")).toBeTruthy();
  });
});


// ---------------------------------------------------------------------------
// The sheet's clock (Ship Friday gate line 20)
//
// The sheet and the PDF printed from it must agree, and both must equal the
// Diary. `data.timing` is the Diary reading (resolved from the booking that
// holds the room); `events.starts_at` is planning metadata that drifts from
// it — on the seeded Mackenzie-Ross wedding the event row says 13:00 while
// the booking says 09:00. Preferring the row put two different hours on one
// hallkeeper's desk.
// ---------------------------------------------------------------------------

// Release audit hallkeeper-ops-3 / planner-qol E-13: the crew reads which
// tables a row covers, finds a table by its number, and counts pieces.
describe("HallkeeperWorkspace table numbers", () => {
  const numbered = HallkeeperSheetV2Schema.parse({
    ...sheet,
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
      key: "furniture|Centre|6ft Round Table with 10 chairs|0", name: "6ft Round Table with 10 chairs", category: "table",
      qty: 3, afterDepth: 0, isAccessory: false, notes: "", positions: [], labels: ["Table 1", "Table 2", "Table 3"],
    }] }] }],
  });

  it("shows the tables a row covers beside where they go", () => {
    mount({ data: numbered });
    expect(setupPanel().getByText(/Tables 1–3/u)).toBeTruthy();
  });

  it("counts pieces to set, not manifest items", () => {
    mount();
    expect(screen.getAllByText("20 pieces to set").length).toBeGreaterThan(0);
    expect(screen.queryByText(/manifest items/u)).toBeNull();
  });
});

describe("HallkeeperWorkspace: what would have to be added up", () => {
  const table = (zone: string, qty: number) => ({ key: `furniture|${zone}|round|0`, name: "6ft Round Table with 10 chairs", category: "table", qty, afterDepth: 0, isAccessory: false, notes: "", positions: [] });
  const twoParts = HallkeeperSheetV2Schema.parse({ ...sheet, phases: [
    { phase: "furniture", zones: [{ zone: "Centre", rows: [table("Centre", 6)] }, { zone: "Perimeter", rows: [table("Perimeter", 5)] }] },
    { phase: "dress", zones: sheet.phases[1]?.zones ?? [] },
  ] });

  it("is added up over the lines: the tables in two parts of the room, and their chairs", () => {
    mount({ data: twoParts });
    const sums = within(setupPanel()).getByRole("list", { name: "Furniture in all" });
    expect(within(sums).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["11\u00A0× 6ft Round Table", "110 chairs at the tables"]);
  });

  it("is the whole part's, whatever is looked for or already done", () => {
    mount({ data: twoParts, isChecked: (key) => key === "furniture|Centre|round|0" });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Perimeter" } });
    expect(within(screen.getByRole("list", { name: "Furniture in all" })).getAllByRole("listitem")[0]?.textContent).toBe("11\u00A0× 6ft Round Table");
  });

  it("is said of no part whose lines are each a sum by themselves", () => {
    mount();
    expect(screen.queryByText(/ in all$/u)).toBeNull();
  });
});

describe("HallkeeperWorkspace: what the tables are dressed with", () => {
  const row = (name: string, more: object) => ({ key: `furniture|Centre|${name}|0`, name, category: "table", qty: 4, afterDepth: 0, isAccessory: false, notes: "", positions: [], ...more });
  const dressed = HallkeeperSheetV2Schema.parse({
    ...sheet,
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [
      row("6ft Round Table", { labels: ["Table 1", "Table 2", "Table 3", "Table 4"], notes: "Keep the aisle clear", dressing: [
        { part: "linen", words: "White linen", tables: 4 }, { part: "centrepiece", words: "Centrepiece: candelabra", tables: 2, names: ["Table 1", "Table 4"] },
      ] }),
      // A sheet approved before its lines said it has nothing here.
      row("Long table", {}),
    ] }] }],
  });

  it("is said under the line's name, before its notes, and nothing where nothing is recorded", () => {
    mount({ data: dressed });
    const [round, long] = setupPanel().getAllByRole("checkbox", { name: /table/iu });
    if (round === undefined || long === undefined) throw new Error("two lines of tables");
    expect([...round.querySelectorAll("small")].map((line) => line.textContent)).toEqual([
      "Centre \u00b7 Tables 1\u20134", "White linen \u00b7 Centrepiece: candelabra (Tables 1, 4)", "Keep the aisle clear",
    ]);
    expect(round.querySelector(".hkf-dressing")?.textContent).toBe("White linen \u00b7 Centrepiece: candelabra (Tables 1, 4)");
    expect(long.querySelectorAll("small")).toHaveLength(1);
  });

  it("is still the plan's at a line whose number the venue has changed, and nothing at one that is not set any more", () => {
    const key = "furniture|Centre|6ft Round Table|0", at = "2026-09-07T09:00:00.000Z";
    const with_ = (qty: number): typeof dressed => ({ ...dressed,
      phases: dressed.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((line) => (line.key === key ? { ...line, qty } : line)) })) })),
      lineChanges: { version: 3, eventId: null, mayChange: false, otherPlans: [], lines: [{ rowKey: key, onPlan: 4, noteChanged: false, last: 1 }],
        made: [{ number: 1, rowKey: key, name: "6ft Round Table", zone: "Centre", wasQuantity: 4, nowQuantity: qty, why: null, by: "Ailsa", mine: false, at }] } });
    const said = (): string | null | undefined => setupPanel().getAllByRole("checkbox", { name: /table/iu })[0]?.querySelector(".hkf-dressing")?.textContent;
    const page = mount({ data: with_(5) });
    expect(said()).toBe("White linen (4 of 5 tables) \u00b7 Centrepiece: candelabra (Tables 1, 4)");
    page.unmount();
    mount({ data: with_(0) });
    expect(said()).toBeUndefined();
  });

  it("is found by the search, by any of its words", () => {
    mount({ data: dressed });
    const found = (words: string): readonly (string | null)[] => {
      fireEvent.change(screen.getByRole("searchbox", { name: "Find a setup item" }), { target: { value: words } });
      return setupPanel().queryAllByRole("checkbox", { name: /table/iu }).map((line) => line.querySelector("strong")?.textContent ?? null);
    };
    for (const words of ["white linen", "CANDELABRA"]) expect(found(words)).toEqual(["6ft Round Table"]);
    expect(found("black linen")).toEqual([]);
  });
});

describe("HallkeeperWorkspace event time", () => {
  const diaryTiming = {
    eventStart: "2026-09-19T08:00:00.000Z",  // 09:00 Europe/London
    setupBy: "2026-09-19T06:30:00.000Z",     // 07:30 Europe/London
    bufferMinutes: 90,
  };

  /** A verified context whose EVENT ROW carries `startsAt` — the value the
   *  card must not prefer over the Diary reading in `data.timing`. */
  function withGraphStart(startsAt: string): void {
    const graph: EventPhaseGraph = EventPhaseGraphSchema.parse({
      event: {
        id: EVENT_ID, venueId: VENUE_ID, createdBy: null, name: "Mackenzie-Ross wedding",
        eventType: "wedding", status: "ready_for_ops", startsAt, endsAt: null, guestCount: 120,
        clientName: "Mackenzie", notes: null, createdAt: startsAt, updatedAt: startsAt,
      },
      phases: [], scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
    });
    const context: HallkeeperVerifiedContext = {
      configId: CONFIG_ID,
      venue: { id: VENUE_ID, slug: "trades-hall-glasgow", name: "Test venue" },
      room: { id: ROOM_ID, slug: "north-gallery", name: "North Gallery" },
      graph,
      board: null,
      layouts: [],
      unavailableLayoutCount: 0,
      opsError: null, opsReadAt: null, opsBehind: false,
    };
    vi.mocked(useHallkeeperContext).mockReturnValue({ status: "ready", error: null, retry: vi.fn(), context });
  }

  it("shows the Diary's hour even when the event row disagrees", () => {
    withGraphStart("2026-09-19T12:00:00.000Z"); // 13:00 London — the drifted row
    mount({ data: { ...sheet, timing: diaryTiming } });
    expect(screen.getByText("Guests in").nextElementSibling?.textContent).toBe("09:00");
    expect(screen.queryByText("13:00")).toBeNull();
  });

  it("sets when setup starts, when the room must be ready and when guests come in (roadmap N4)", () => {
    // timing.setupBy opens the setup window (its name is historical); with no
    // final time from the planner the room is ready when guests come in.
    withGraphStart("2026-09-19T12:00:00.000Z");
    mount({ data: { ...sheet, timing: diaryTiming } });
    const times = screen.getByText("Ready by").closest("dl");
    expect(times?.textContent).toBe("Setup from07:30Ready by09:00Guests in09:00");
    expect(screen.queryByText(/after guests come in/u)).toBeNull();
    // The zone is named in words, and only for a device on another clock.
    expect(screen.queryByText(/Europe\/London/u)).toBeNull();
  });

  it("takes the planner's final time as Ready by", () => {
    withGraphStart("2026-09-19T12:00:00.000Z");
    const instructions = EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline: "2026-09-19T07:45:00.000Z" }] });
    mount({ data: { ...sheet, timing: diaryTiming, instructions } });
    expect(screen.getByText("Ready by").closest("dl")?.textContent).toBe("Setup from07:30Ready by08:45Guests in09:00");
    expect(screen.queryByText(/after guests come in/u)).toBeNull();
  });

  it("says so when the planner's final time is after guests come in", () => {
    withGraphStart("2026-09-19T12:00:00.000Z");
    const instructions = EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline: "2026-09-19T08:15:00.000Z" }] });
    mount({ data: { ...sheet, timing: diaryTiming, instructions } });
    expect(screen.getByText("Ready by").closest("dl")?.textContent).toBe("Setup from07:30Ready by09:15Guests in09:00");
    expect(screen.getByText("The planner’s ready time is 15 min after guests come in.")).toBeTruthy();
    expect(screen.getByText("Ready by").nextElementSibling?.classList.contains("hkf-time-late")).toBe(true);
  });

  it("says the event is not in the Diary rather than inventing an hour", () => {
    mount();
    expect(screen.getByText("Not in the Diary yet")).toBeTruthy();
    expect(screen.getByText("Not provided")).toBeTruthy();
  });

  it("names the reason when the hour is known but the set-up time is not", () => {
    // setupBy is null whenever the venue records no turnaround rule and the
    // planner scheduled no earlier phase. The card must say WHY, not fall
    // silent and not invent a constant.
    withGraphStart("2026-09-19T12:00:00.000Z");
    mount({ data: { ...sheet, timing: { ...diaryTiming, setupBy: null, bufferMinutes: null } } });
    expect(screen.getByText("Guests in").nextElementSibling?.textContent).toBe("09:00");
    expect(screen.getByText("Ready by").closest("dl")?.textContent).toBe("Setup fromNot setReady by09:00Guests in09:00");
    expect(screen.getByText("No changeover time is recorded for this room.")).toBeTruthy();
  });

  // #454 round 1: the PDF's warnings on the phone too (YA5), and a time on
  // another day than guests come in carries its weekday (YB3).
  it("says there is no time to set the room, in brick, when the ready-by time is at or before setup starts", () => {
    withGraphStart("2026-09-19T12:00:00.000Z");
    const instructions = EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline: "2026-09-19T06:15:00.000Z" }] });
    mount({ data: { ...sheet, timing: diaryTiming, instructions } });
    expect(screen.getByText("Ready by").closest("dl")?.textContent).toBe("Setup from07:30Ready by07:15Guests in09:00");
    const note = screen.getByText("No time to set the room.");
    expect(note.classList.contains("hkf-time-late")).toBe(true);
    expect(screen.getByText("Setup from").nextElementSibling?.classList.contains("hkf-time-late")).toBe(true);
  });

  it("leads a setup start the evening before with its weekday", () => {
    withGraphStart("2026-09-19T12:00:00.000Z");
    mount({ data: { ...sheet, timing: { ...diaryTiming, setupBy: "2026-09-18T17:00:00.000Z", bufferMinutes: 900 } } });
    expect(screen.getByText("Ready by").closest("dl")?.textContent).toBe("Setup fromFri 18:00Ready by09:00Guests in09:00");
    expect(screen.queryByText("No time to set the room.")).toBeNull();
  });

  it("shows a planner's ready-by time with no booking, and says no booking holds the room", () => {
    const instructions = EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline: "2026-09-19T07:45:00.000Z" }] });
    mount({ data: { ...sheet, instructions } });
    expect(screen.getByText("Not in the Diary yet")).toBeTruthy();
    const note = screen.getByText("Ready by 08:45 · The planner's time · no booking holds this room yet");
    expect(note.classList.contains("hkf-time-late")).toBe(true);
  });

  it("sends a client who is not given the hours to the venue for them, and never says that there are none", () => {
    mount({ data: { ...sheet, hoursWithVenue: true } });
    const card = screen.getByText("Ask the venue for the hours").closest(".hkf-time-card");
    // The whole card: whose hours, and whom to ask. Nothing in it reads as if the venue had none, or no day.
    expect(card?.textContent).toBe("Event hoursAsk the venue for the hours");
    expect(document.body.textContent).not.toMatch(/Not in the Diary yet|Date not supplied/u);
    cleanup();

    // Their own final time stays theirs, and says nothing of a booking.
    const instructions = EventInstructionsSchema.parse({ phaseDeadlines: [{ phase: "final", deadline: "2026-09-19T07:45:00.000Z" }] });
    mount({ data: { ...sheet, instructions, hoursWithVenue: true } });
    expect(screen.getByText("Ready by 08:45").classList.contains("hkf-time-late")).toBe(false);
    expect(document.body.textContent).not.toMatch(/no booking/iu);
  });
});


describe("HallkeeperWorkspace resetting the room from a pack", () => {
  const NOW = "2026-09-07T09:00:00.000Z";
  const PACK_ID = "00000000-0000-4000-8000-000000000008";
  const changed: SheetLineChange = { number: 1, rowKey: rowKey(1), name: "Table 01", zone: "Centre", wasQuantity: 1, nowQuantity: 2, why: null, by: "Ailsa", mine: false, at: NOW };
  /** The sheet, with one line that reads otherwise than it was approved. */
  const withAChange: typeof sheet = { ...sheet,
    phases: sheet.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => row.key === rowKey(1) ? { ...row, qty: 2 } : row) })) })),
    lineChanges: { version: 3, eventId: EVENT_ID, mayChange: false, made: [changed], lines: [{ rowKey: rowKey(1), onPlan: 1, noteChanged: false, last: 1 }], otherPlans: [] } };

  function withPack(...kinds: readonly ("setup" | "breakdown")[]): void {
    const event = {
      id: EVENT_ID, venueId: VENUE_ID, createdBy: null, name: "Trust dinner", eventType: "dinner" as const, status: "ready_for_ops" as const,
      startsAt: NOW, endsAt: null, guestCount: 120, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW,
    };
    const handoffPack = OpsHandoffPackBundleSchema.parse({
      pack: { id: PACK_ID, eventId: EVENT_ID, configId: CONFIG_ID, snapshotId: "00000000-0000-4000-8000-000000000009", snapshotHash: "a".repeat(64), version: 1, status: "compiled",
        sourceLabel: "Approved plan", summary: "For the floor.", createdBy: null, compiledAt: NOW, updatedAt: NOW },
      taskGroups: [], opsTasks: kinds.map((kind, sortOrder) => ({ id: `00000000-0000-4000-8000-00000000002${String(sortOrder)}`, handoffPackId: PACK_ID, taskGroupId: null, phaseId: null, kind,
        title: kind === "breakdown" ? "Break down Table 01" : "Set 1 x Table 01", detail: "1 x Table 01.", status: "todo", sortOrder, dueLabel: null, sourceRef: null, createdAt: NOW, updatedAt: NOW })),
      furniturePickList: { id: "00000000-0000-4000-8000-000000000010", handoffPackId: PACK_ID, title: "Pick list", totalItems: 0, createdAt: NOW },
      pickListItems: [], supplierInstructions: [], loadInSequence: [], breakdownSequence: [], roomFlipPlans: [],
      beoDocument: { id: "00000000-0000-4000-8000-000000000011", handoffPackId: PACK_ID, title: "Internal BEO", body: "For the floor.", sourceSnapshotHash: "a".repeat(64), safeStatus: "internal_operations_handoff", createdAt: NOW },
      snapshotDiff: { id: "00000000-0000-4000-8000-000000000012", handoffPackId: PACK_ID, previousSnapshotHash: null, currentSnapshotHash: "a".repeat(64),
        addedCount: 0, removedCount: 0, changedCount: 0, summary: "First plan.", payload: { added: [], removed: [], changed: [] }, createdAt: NOW },
    });
    vi.mocked(useHallkeeperContext).mockReturnValue({ status: "ready", error: null, retry: vi.fn(), context: {
      configId: CONFIG_ID, venue: { id: VENUE_ID, slug: "test-venue", name: "Test venue" }, room: { id: ROOM_ID, slug: "north-gallery", name: "North Gallery" },
      graph: null, layouts: [], unavailableLayoutCount: 0, opsError: null, opsReadAt: null, opsBehind: false,
      board: EventDayOpsBoardSchema.parse({
        event, phases: [], handoffPack, assignments: [], issues: [], statusUpdates: [], supplierArrivals: [], escalationNotes: [], sourceStatus: "ready",
        setupProgress: { totalTasks: kinds.length, doneTasks: 0, blockedTasks: 0, activeTasks: 0, percent: 0 },
        changesSinceLastHandoff: { handoffPackId: null, summary: "First plan.", added: [], removed: [], changed: [], currentSnapshotHash: null, previousSnapshotHash: null },
      }),
    } });
  }
  const reset = (): string | null | undefined => {
    fireEvent.click(within(screen.getByRole("navigation", { name: "Event workflow views" })).getByRole("button", { name: /Reset/u }));
    return screen.getByRole("region", { name: "Reset workspace" }).textContent;
  };
  const words = "Made from the plan as approved. A line has been changed since: the checklist in Setup has the number that holds.";

  it("says above its tasks that they are from the plan as approved, where a line was changed since", () => {
    withPack("setup", "breakdown");
    mount({ data: withAChange });
    expect(reset()).toMatch(new RegExp(`${words}.*Break down Table 01`, "u"));
  });

  it("says nothing of it where every line reads as approved, or the pack has no such task", () => {
    withPack("breakdown");
    mount();
    expect(reset()).toContain("Break down Table 01");
    expect(document.body.textContent).not.toContain("Made from the plan");
    cleanup();
    withPack("setup");
    mount({ data: withAChange });
    expect(reset()).toContain("No reset tasks supplied");
    expect(document.body.textContent).not.toContain("Made from the plan");
  });
});

describe("HallkeeperWorkspace other rooms", () => {
  it("offers the event's other rooms from the header, for the screens that hide the room rail", () => {
    const graph: EventPhaseGraph = EventPhaseGraphSchema.parse({
      event: {
        id: EVENT_ID, venueId: VENUE_ID, createdBy: null, name: "Trust dinner", eventType: "dinner", status: "ready_for_ops",
        startsAt: "2026-09-19T17:00:00.000Z", endsAt: null, guestCount: 120, clientName: null, notes: null,
        createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-01T09:00:00.000Z",
      },
      phases: [], scenarios: [], layoutVariants: [], configurationLinks: [], phaseLayoutSnapshots: [],
    });
    const saloon = "00000000-0000-4000-8000-000000000009";
    vi.mocked(useHallkeeperContext).mockReturnValue({ status: "ready", error: null, retry: vi.fn(), context: {
      configId: CONFIG_ID,
      venue: { id: VENUE_ID, slug: "trades-hall-glasgow", name: "Test venue" },
      room: { id: ROOM_ID, slug: "north-gallery", name: "North Gallery" },
      graph, board: null, unavailableLayoutCount: 0, opsError: null, opsReadAt: null, opsBehind: false,
      layouts: [
        { configurationId: CONFIG_ID, name: "Trust dinner — room setup", spaceId: ROOM_ID, spaceName: "North Gallery", spaceSlug: "north-gallery" },
        { configurationId: saloon, name: "Drinks reception", spaceId: "00000000-0000-4000-8000-00000000000a", spaceName: "Saloon", spaceSlug: "saloon" },
      ],
    } });
    const { container } = mount();
    const switcher = container.querySelector("details.hkf-room-switch");
    expect(switcher?.querySelector("summary")?.textContent).toBe("1 other room in this event");
    const links = within(switcher as HTMLElement).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["SaloonDrinks reception", `/hallkeeper/${saloon}?eventId=${EVENT_ID}`],
    ]);
  });

  it.each([
    ["trades-hall-glasgow", 2],
    ["another-hall", 0],
  ])("draws the pictures of Trades Hall's rooms for that venue alone: %s", (venueSlug, pictures) => {
    vi.mocked(useHallkeeperContext).mockReturnValue({ status: "ready", error: null, retry: vi.fn(), context: {
      configId: CONFIG_ID,
      venue: { id: VENUE_ID, slug: venueSlug, name: "Test venue" },
      room: { id: ROOM_ID, slug: "grand-hall", name: "Grand Hall" },
      graph: null, board: null, unavailableLayoutCount: 0, opsError: null, opsReadAt: null, opsBehind: false,
      layouts: [
        { configurationId: CONFIG_ID, name: "Trust dinner", spaceId: ROOM_ID, spaceName: "Grand Hall", spaceSlug: "grand-hall" },
        { configurationId: "00000000-0000-4000-8000-000000000009", name: "Drinks reception", spaceId: "00000000-0000-4000-8000-00000000000a", spaceName: "Saloon", spaceSlug: "saloon" },
      ],
    } });
    const { container } = mount();
    const posters = Array.from(container.querySelectorAll("img")).filter((image) => /grand-hall|saloon/u.test(`${image.getAttribute("src") ?? ""} ${image.getAttribute("srcset") ?? ""}`));
    expect(posters).toHaveLength(pictures);
    expect(screen.getAllByRole("link", { name: /Saloon/u }).length).toBeGreaterThan(0);
  });

  it("offers no switcher when the event has no other room", () => {
    const { container } = mount();
    expect(container.querySelector("details.hkf-room-switch")).toBeNull();
  });
});
