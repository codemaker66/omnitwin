import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askForPicture } from "../picture-ahead.js";

/** The pictures asked for, in turn. */
let pictures: HTMLImageElement[];

beforeEach(() => {
  pictures = [];
  const Real = window.Image;
  vi.stubGlobal("Image", class extends Real {
    constructor() { super(); pictures.push(this); }
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const HALL = { src: "/hall-1280.webp", srcSet: "/hall-1280.webp 1280w, /hall-1920.webp 1920w", sizes: "100vw" };
async function settled(asked: Promise<void>): Promise<boolean> {
  let done = false;
  void asked.then(() => { done = true; });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  return done;
}

describe("a picture that is asked for ahead", () => {
  it.each(["load", "error"])("settles on its %s, and not before", async (end) => {
    const asked = askForPicture(HALL);
    const [picture] = pictures;
    expect(picture?.getAttribute("srcset")).toBe(HALL.srcSet);
    expect(picture?.getAttribute("fetchpriority")).toBe("high");
    expect(await settled(asked)).toBe(false);
    picture?.dispatchEvent(new Event(end));
    expect(await settled(asked)).toBe(true);
  });
});
