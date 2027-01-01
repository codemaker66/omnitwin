import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRESS_SETTLES_MS } from "../../../pages/hallkeeper/night/use-presses.js";
import { useSecondTap } from "../second-tap.js";

// The half second after something has moved under a finger. It is counted from
// when the page as it is now was drawn to when the finger came down, and never
// from when a slow phone got round to either.

let now = 1_000;
let frames: FrameRequestCallback[] = [];
const drawn = (): void => { act(() => { for (const frame of frames.splice(0)) frame(now); }); };

function Sheet({ onPress }: { readonly onPress: () => void }) {
  const { moved, around } = useSecondTap();
  const [below, setBelow] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" onClick={() => { moved(); }}>Close</button>
      <button type="button" onClick={() => { moved(below); }}>Notice</button>
      <div {...around}>
        <button type="button" onClick={onPress}>Above</button>
        <div ref={setBelow}><button type="button" onClick={onPress}>Within</button></div>
        <button type="button" onClick={onPress}>Check</button>
      </div>
    </>
  );
}
const pressed = vi.fn();
/** A finger that came down at `made`, whenever the page gets to it. */
function tapMade(made: number, name = "Check"): void {
  const check = screen.getByRole("button", { name });
  fireEvent.pointerDown(check);
  const click = createEvent.click(check);
  Object.defineProperty(click, "timeStamp", { value: made });
  fireEvent(check, click);
}

beforeEach(() => {
  now = 1_000;
  frames = [];
  pressed.mockReset();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback): number => frames.push(frame));
  vi.stubGlobal("cancelAnimationFrame", (id: number): void => { if (frames[id - 1] !== undefined) frames[id - 1] = () => undefined; });
  render(<Sheet onPress={pressed} />);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the second tap", () => {
  it("is every press until half a second after the page was drawn, and the next one is taken", () => {
    tapMade(now);
    expect(pressed).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    drawn();
    tapMade(now + PRESS_SETTLES_MS - 1);
    expect(pressed).toHaveBeenCalledTimes(1);
    tapMade(now + PRESS_SETTLES_MS);
    expect(pressed).toHaveBeenCalledTimes(2);
  });

  it("is one that a slow phone hands over late, by when the finger made it", () => {
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    drawn();
    const made = now + 200;
    now += 2_000;
    tapMade(made);
    expect(pressed).not.toHaveBeenCalled();
    tapMade(now);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("is one made before the page was drawn, however long that took, and the half second begins with it", () => {
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    now += 900;
    tapMade(now);
    expect(pressed).not.toHaveBeenCalled();
    drawn();
    tapMade(now + 200);
    expect(pressed).not.toHaveBeenCalled();
    tapMade(now + PRESS_SETTLES_MS);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("ends with a key, also before the page was drawn, and stays ended once it is", () => {
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Check" }), { key: "Tab" });
    drawn();
    tapMade(now);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("is no press on what stands above the one thing that moved, and is every press on that and what follows it", () => {
    fireEvent.click(screen.getByRole("button", { name: "Notice" }));
    tapMade(now, "Above");
    expect(pressed).toHaveBeenCalledTimes(1);
    drawn();
    tapMade(now + 100, "Above");
    expect(pressed).toHaveBeenCalledTimes(2);
    tapMade(now + 100, "Within");
    tapMade(now + 100, "Check");
    expect(pressed).toHaveBeenCalledTimes(2);
    tapMade(now + PRESS_SETTLES_MS, "Within");
    expect(pressed).toHaveBeenCalledTimes(3);
  });

  it.each([["before it", ["Close", "Notice"]], ["after it", ["Notice", "Close"]]] as const)("is every press above it as well where all of the part has moved just %s", (_when, moves) => {
    for (const name of moves) {
      fireEvent.click(screen.getByRole("button", { name }));
      drawn();
      now += 100;
    }
    tapMade(now, "Above");
    expect(pressed).not.toHaveBeenCalled();
    now += PRESS_SETTLES_MS;
    fireEvent.click(screen.getByRole("button", { name: "Notice" }));
    drawn();
    tapMade(now, "Above");
    expect(pressed).toHaveBeenCalledTimes(1);
  });
});
