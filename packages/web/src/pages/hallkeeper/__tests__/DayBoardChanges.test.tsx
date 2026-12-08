import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { LeftTheDayList, SAID_FOR_MS } from "../DayBoardChanges.js";

// ---------------------------------------------------------------------------
// The left-the-day notices' one live region (T-689): there before any notice,
// it says each notice's sentence as it arrives, keyed by its event; it is
// emptied when a notice leaves and a moment after it speaks; and new words go
// in only after an empty region, so a sentence said before is said again.
// ---------------------------------------------------------------------------

const DINNER = { key: "00000000-0000-4000-8000-0000000000e1", sentence: "Chamber dinner has moved off this day." };
const LUNCH = { key: "00000000-0000-4000-8000-0000000000e2", sentence: "Wedding lunch is no longer on this day." };
// Another event's function with the dinner's name.
const NAMESAKE = { key: "00000000-0000-4000-8000-0000000000e3", sentence: "Chamber dinner has moved off this day." };

type Entry = { readonly key: string; readonly sentence: string };

function notices(spoken: readonly Entry[]): ReactElement {
  return (
    <LeftTheDayList count={spoken.length} focusAfter={() => undefined} spoken={spoken}>
      {spoken.map((entry) => <p key={entry.key}>{entry.sentence}</p>)}
    </LeftTheDayList>
  );
}

/** The next tick, when new words follow the committed empty region. */
function tick(): void {
  act(() => { vi.advanceTimersByTime(0); });
}

describe("LeftTheDayList", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("says each arrival once, from one region that stays put, and empties it when a notice leaves", () => {
    const view = render(notices([]));
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    view.rerender(notices([DINNER]));
    tick();
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe(DINNER.sentence);
    // A second arrives: the region is emptied, then says only it.
    view.rerender(notices([DINNER, LUNCH]));
    expect(region.textContent).toBe("");
    tick();
    expect(region.textContent).toBe(LUNCH.sentence);
    // The lunch is acknowledged: its words go, and the dinner is not said again.
    view.rerender(notices([DINNER]));
    expect(region.textContent).toBe("");
    tick();
    expect(region.textContent).toBe("");
    expect(screen.getByRole("status")).toBe(region);
  });

  it("says a notice again when it comes back, and one that shares another's words", () => {
    const view = render(notices([DINNER]));
    const region = screen.getByRole("status");
    tick();
    expect(region.textContent).toBe(DINNER.sentence);
    // The move is undone, then made again: the notice leaves and comes back.
    view.rerender(notices([]));
    expect(region.textContent).toBe("");
    view.rerender(notices([DINNER]));
    tick();
    expect(region.textContent).toBe(DINNER.sentence);
    // Another event's function of the same name leaves the day too: said, though the words are the same.
    view.rerender(notices([DINNER, NAMESAKE]));
    expect(region.textContent).toBe("");
    tick();
    expect(region.textContent).toBe(NAMESAKE.sentence);
  });

  it("empties the region a moment after it has spoken", () => {
    render(notices([DINNER]));
    const region = screen.getByRole("status");
    tick();
    expect(region.textContent).toBe(DINNER.sentence);
    act(() => { vi.advanceTimersByTime(SAID_FOR_MS - 1); });
    expect(region.textContent).toBe(DINNER.sentence);
    act(() => { vi.advanceTimersByTime(1); });
    expect(region.textContent).toBe("");
  });
});
