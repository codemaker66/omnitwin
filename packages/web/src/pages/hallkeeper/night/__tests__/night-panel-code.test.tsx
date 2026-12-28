import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
// Read here already, so that no case waits for it to be loaded.
import "../NightClose.js";
import { loadNightClose, useNightCloseAhead, useNightPanelCode } from "../night-panel-code.js";
import { NIGHTS_INTERVAL_MS } from "../use-nights.js";

// ---------------------------------------------------------------------------
// The panel's code, fetched while there is a signal: from when the board has a
// night to open, and again on the board's rhythm until it is here.
// ---------------------------------------------------------------------------

const code = vi.hoisted(() => ({ offline: true, asked: 0 }));
vi.mock("../../../../route-error-boundary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../route-error-boundary.js")>(),
  loadAhead: (load: () => Promise<unknown>) => {
    code.asked += 1;
    return code.offline ? Promise.reject(new Error("no connection")) : load();
  },
}));
vi.mock("../NightClose.js", () => ({ NightClose: () => <p>The night itself</p> }));

function Board({ wanted }: { readonly wanted: boolean }): null {
  useNightCloseAhead(wanted);
  return null;
}

function Opened(): ReactElement {
  const { component } = useNightPanelCode();
  return <p>{component === null ? "Not here" : "Here"}</p>;
}

const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the night's own code, before anybody opens a night", () => {
  // One case: once it is here, it is here for the whole page.
  it("is asked for once it is wanted, again each minute and when the connection is back, and is there for a press without a signal", async () => {
    const { rerender } = render(<Board wanted={false} />);
    await pass(NIGHTS_INTERVAL_MS);
    expect(code.asked).toBe(0);
    rerender(<Board wanted />);
    await pass(0);
    expect(code.asked).toBe(1);
    await pass(NIGHTS_INTERVAL_MS);
    expect(code.asked).toBe(2);

    code.offline = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    // The one that is on its way, and no other.
    await loadNightClose();
    expect(code.asked).toBe(3);
    await pass(3 * NIGHTS_INTERVAL_MS);
    expect(code.asked).toBe(3);

    // In the stair: nothing can be fetched any more, and nothing has to be.
    code.offline = true;
    render(<Opened />);
    expect(screen.getByText("Here")).toBeTruthy();
  });
});
