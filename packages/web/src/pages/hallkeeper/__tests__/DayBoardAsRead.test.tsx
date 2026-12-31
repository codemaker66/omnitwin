import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { __resetClockForTests, observeServerNow } from "../../../lib/clock-offset.js";
import { AsReadHeading } from "../DayBoardAsRead.js";
import { marksOf } from "./without-marks.js";

// ---------------------------------------------------------------------------
// From when a part of the board is, on its heading's own line, while it cannot
// be read again. How little room it takes is seen in the browser
// (e2e/day-board.spec.ts).
// ---------------------------------------------------------------------------

const READ_AT = Date.parse("2026-12-30T12:05:00.000Z");

afterEach(() => { cleanup(); __resetClockForTests(); });

describe("the heading of a part that could not be read again", () => {
  it("says from when it is by the venue's clock, on a device whose own is ten minutes slow", () => {
    observeServerNow(READ_AT + 10 * 60_000, READ_AT);
    const { container, rerender } = render(<AsReadHeading readAtMs={READ_AT} timeZone="Europe/London"><h3>Suppliers</h3></AsReadHeading>);
    expect(marksOf(container)).toEqual(["Suppliers: as read at 12:15"]);
    rerender(<AsReadHeading readAtMs={READ_AT} timeZone="Europe/London" what="crew"><h3>Changeover</h3></AsReadHeading>);
    expect(marksOf(container)).toEqual(["Changeover: crew as read at 12:15"]);
    rerender(<AsReadHeading readAtMs={null} timeZone="Europe/London"><h3>Suppliers</h3></AsReadHeading>);
    expect(marksOf(container)).toEqual([]);
    expect(container.textContent).toBe("Suppliers");
  });
});
