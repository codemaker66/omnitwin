import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react";
import { LeftTheDayList } from "../DayBoardChanges.js";

// ---------------------------------------------------------------------------
// The left-the-day notices' one live region (T-689): it is there before any
// notice, says each notice's sentence as it arrives, and says nothing when a
// notice leaves, so acknowledging one of two never repeats the other.
// ---------------------------------------------------------------------------

const DINNER = "Chamber dinner has moved off this day.";
const LUNCH = "Wedding lunch is no longer on this day.";

function notices(spoken: readonly string[]): ReactElement {
  return (
    <LeftTheDayList count={spoken.length} focusAfter={() => undefined} spoken={spoken}>
      {spoken.map((sentence) => <p key={sentence}>{sentence}</p>)}
    </LeftTheDayList>
  );
}

describe("LeftTheDayList", () => {
  it("says each notice once, as it arrives, from one region that stays put", () => {
    const view = render(notices([]));
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    view.rerender(notices([DINNER]));
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe(DINNER);
    // A second arrives: only it is said.
    view.rerender(notices([DINNER, LUNCH]));
    expect(region.textContent).toBe(LUNCH);
    // The lunch is acknowledged: the dinner, still waiting, is not said again.
    view.rerender(notices([DINNER]));
    expect(region.textContent).toBe(LUNCH);
    expect(screen.getByRole("status")).toBe(region);
  });
});
