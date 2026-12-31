import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SPRING_PRESETS } from "../../../lib/springs.js";
import { LetterGoing, leavingMs, letterMayGo, springEasing } from "../LetterGoing.js";

interface Played {
  readonly frames: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  readonly animation: { onfinish: (() => void) | null; cancel: ReturnType<typeof vi.fn>; finished: Promise<void> };
}

let played: Played[];
let lessMotion: boolean;

const own = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
beforeEach(() => {
  played = [];
  lessMotion = false;
  const animate = (frames: Keyframe[], options: KeyframeAnimationOptions): Played["animation"] => {
    // Stopped half way, a browser's animation turns its own promise down.
    let refuse = (_: Error): void => undefined;
    const finished = new Promise<void>((_, reject) => { refuse = reject; });
    const animation = { onfinish: null, cancel: vi.fn(() => { refuse(new DOMException("stopped", "AbortError")); }), finished };
    played.push({ frames, options, animation });
    return animation;
  };
  Object.defineProperty(Element.prototype, "animate", { configurable: true, writable: true, value: animate });
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    matches: lessMotion && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (own === undefined) Reflect.deleteProperty(Element.prototype, "animate");
  else Object.defineProperty(Element.prototype, "animate", own);
});

const letter = (onGone: () => void) => (
  <LetterGoing subject="Enquiry — Dinner for 55" letter="Hello," signed={["Elaine Muir", "elaine@example.test", ""]} signedFrom={420} onGone={onGone} />
);
const endsAt = ({ options }: Played): number => (options.delay ?? 0) + Number(options.duration ?? 0);

describe("the letter that goes", () => {
  it("leaves at one pace on every screen, and never keeps the page long", () => {
    expect(leavingMs(400)).toBe(736);
    expect(leavingMs(1000)).toBe(910);
    expect(leavingMs(9000)).toBe(1300);
    expect(leavingMs(-50)).toBe(620);
  });

  it("is not made for somebody who asked for less motion", () => {
    expect(letterMayGo()).toBe(true);
    lessMotion = true;
    expect(letterMayGo()).toBe(false);
  });

  it("is a drawing: hidden from a screen reader, with nothing in it to press or reach", () => {
    const { container } = render(letter(() => undefined));
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll("a, button, input, [tabindex]")).toHaveLength(0);
  });

  it("carries the words that were sent, and the hall's address on its outside", () => {
    const { container } = render(letter(() => undefined));
    const sheet = container.querySelector(".fr-going-sheet")?.textContent ?? "";
    for (const words of ["Enquiry — Dinner for 55", "Hello,", "Elaine Muir", "elaine@example.test"]) expect(sheet).toContain(words);
    expect(container.querySelector(".fr-going-address")?.textContent).toBe("Trades Hall of Glasgow85 Glassford Street, Glasgow G1 1UH");
  });

  it("is taken off the page when its last movement ends, once, and within three seconds", () => {
    const gone = vi.fn();
    render(letter(gone));
    const ends = Math.max(...played.map(endsAt));
    expect(ends).toBeLessThanOrEqual(3_000);
    const finishing = played.filter((each) => each.animation.onfinish !== null);
    expect(finishing).toHaveLength(1);
    const [last] = finishing;
    if (last === undefined) throw new Error("nothing ends the letter");
    expect(endsAt(last)).toBe(ends);
    expect(gone).not.toHaveBeenCalled();
    act(() => { last.animation.onfinish?.(); });
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it("moves only what a browser can move without laying the page out again", () => {
    render(letter(() => undefined));
    expect(played.length).toBeGreaterThan(4);
    for (const { frames } of played) {
      for (const frame of frames) expect(["transform", "opacity", "offset", "easing"]).toEqual(expect.arrayContaining(Object.keys(frame)));
    }
  });

  it("stops at once, and quietly, when the page is left half way", async () => {
    const gone = vi.fn();
    const { unmount } = render(letter(gone));
    unmount();
    for (const { animation } of played) expect(animation.cancel).toHaveBeenCalledTimes(1);
    await Promise.allSettled(played.map(({ animation }) => animation.finished));
    expect(gone).not.toHaveBeenCalled();
  });
});

describe("a house spring as an easing", () => {
  it("starts at nothing and ends exactly where it is going", () => {
    const points = /^linear\((.+)\)$/u.exec(springEasing(SPRING_PRESETS.dialGlide, 620))?.[1]?.split(", ").map(Number) ?? [];
    expect(points[0]).toBe(0);
    expect(points.at(-1)).toBe(1);
    expect(Math.max(...points), "a fold that went past flat would go through the sheet").toBeLessThanOrEqual(1.02);
  });
});
