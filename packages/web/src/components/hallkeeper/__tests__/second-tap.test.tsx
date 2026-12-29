import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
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
  return <><button type="button" onClick={moved}>Close</button><div {...around}><button type="button" onClick={onPress}>Check</button></div></>;
}
const pressed = vi.fn();
/** A finger that came down at `made`, whenever the page gets to it. */
function tapMade(made: number): void {
  const check = screen.getByRole("button", { name: "Check" });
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
  vi.stubGlobal("cancelAnimationFrame", (id: number): void => { frames[id - 1] = () => undefined; });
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
});
