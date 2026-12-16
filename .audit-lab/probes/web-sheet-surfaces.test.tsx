import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { HallkeeperSheetSummarySchema, HallkeeperSheetV2Schema } from "@omnitwin/types";
import { HallkeeperWorkspace } from "../HallkeeperWorkspace.js";
import { useHallkeeperContext } from "../useHallkeeperContext.js";
import { useSheetReviewStatus } from "../useSheetReviewStatus.js";
import { formatSheetTimes } from "../sheet-facts.js";
import { sheetProgressLine } from "../../../pages/hallkeeper/lib/day-board-sheet.js";

// Lab probe, never committed: the seed's wedding as the API served it on the
// lab's database (written by the seed survey probe, before and after the
// change), through the web's own surfaces: the sheet's time card (the
// planner's preview opens the same page), the print line and the Day Board's
// line. Each must give the same three hours as the PDF and the summary.

vi.mock("../useHallkeeperContext.js", () => ({ useHallkeeperContext: vi.fn() }));
vi.mock("../useSheetReviewStatus.js", () => ({ useSheetReviewStatus: vi.fn() }));
vi.mock("../InteractiveFloorPlan.js", () => ({ InteractiveFloorPlan: () => <div role="group" aria-label="Interactive saved floor plan" /> }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useHallkeeperContext).mockReturnValue({ status: "idle", context: null, error: null, retry: vi.fn() });
  vi.mocked(useSheetReviewStatus).mockReturnValue(null);
});
afterEach(cleanup);

function served(run: string) {
  const raw = JSON.parse(readFileSync(join(process.env["LAB_OUT"] ?? "", "notes", `wedding-sheet-${run}.json`), "utf8")) as { payload: unknown; summary: unknown };
  return { sheet: HallkeeperSheetV2Schema.parse(raw.payload), summary: HallkeeperSheetSummarySchema.parse(raw.summary) };
}

function surfaces(run: string) {
  const { sheet, summary } = served(run);
  const { container } = render(<MemoryRouter><HallkeeperWorkspace data={sheet} checks={{}} onToggle={vi.fn()} highlightedRowKey={null}
    onHighlight={vi.fn()} disabled={false} notices={null} details={null} downloadBusy={false} onDownload={vi.fn()} onPrint={vi.fn()} /></MemoryRouter>);
  return {
    card: container.querySelector(".hkf-times")?.textContent ?? "",
    print: formatSheetTimes(sheet, sheet.venue.timezone),
    board: sheetProgressLine(summary, sheet.venue.timezone),
  };
}

describe("the seed's wedding through the web's surfaces", () => {
  it("before the change: setup from 06:00, ready by and guests in at 09:00", () => {
    const seen = surfaces("before");
    console.log(JSON.stringify(seen));
    expect(seen.card).toBe("Setup from06:00Ready by09:00Guests in09:00");
    expect(seen.print).toMatch(/^Setup from 06:00 · Ready by 09:00 · Guests in 09:00 · Sat,? 19 Sept? /u);
    expect(seen.board).toMatch(/^Ready by 09:00 · /u);
  });

  it("after the change: setup from 09:00, ready by and guests in at 13:00", () => {
    const seen = surfaces("after");
    console.log(JSON.stringify(seen));
    expect(seen.card).toBe("Setup from09:00Ready by13:00Guests in13:00");
    expect(seen.print).toMatch(/^Setup from 09:00 · Ready by 13:00 · Guests in 13:00 · Sat,? 19 Sept? /u);
    expect(seen.board).toMatch(/^Ready by 13:00 · /u);
  });
});
