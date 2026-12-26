import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lazyWithPreload } from "../lazy-with-preload.js";
import { pictureAhead } from "../picture-ahead.js";

// The photograph a page opens on is asked for as someone reaches for the link.
// On a phone the only reaching is the finger's landing, and nothing that takes
// even a moment of waiting is let through before the finger lifts: what is
// known already has to be asked for there and then.

const asked: HTMLImageElement[] = [];
beforeEach(() => {
  asked.length = 0;
  vi.stubGlobal("Image", function Asked() {
    const image = document.createElement("img");
    asked.push(image);
    return image;
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const HALL = { default: () => null, picture: () => ({ src: "/hall-1280.webp", srcSet: "/hall-640.webp 640w, /hall-1280.webp 1280w", sizes: "100vw" }) };

describe("the photograph a page opens on", () => {
  it("is asked for in the very moment of reaching when the page's code is here", async () => {
    const load = vi.fn(() => Promise.resolve(HALL));
    const Page = lazyWithPreload(load);
    const Picture = pictureAhead(Page);
    await Page.preloadAhead();
    expect(asked).toHaveLength(0);

    void Picture.preloadAhead(false);
    expect(asked, "before anything else has had a turn").toHaveLength(1);
    expect(asked[0]?.getAttribute("src")).toBe("/hall-1280.webp");
    expect(asked[0]?.getAttribute("srcset")).toBe("/hall-640.webp 640w, /hall-1280.webp 1280w");
    expect(asked[0]?.getAttribute("sizes")).toBe("100vw");
    expect(asked[0]?.getAttribute("fetchpriority")).toBe("high");

    await Picture.preloadAhead(true);
    expect(asked, "once is enough").toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("follows the page's code when that is still to come, whoever asked for it", async () => {
    let come: (module: typeof HALL) => void = () => undefined;
    const load = vi.fn(() => new Promise<typeof HALL>((resolve) => { come = resolve; }));
    const Page = lazyWithPreload(load);
    const Picture = pictureAhead(Page);
    void Page.preloadAhead();
    const ahead = Picture.preloadAhead(false);
    expect(asked).toHaveLength(0);
    come(HALL);
    await ahead;
    expect(asked).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("is asked for the next time when the code did not come", async () => {
    const load = vi.fn<() => Promise<typeof HALL>>()
      .mockRejectedValueOnce(new Error("Failed to fetch dynamically imported module: /assets/Hall.js"))
      .mockResolvedValueOnce(HALL);
    const Picture = pictureAhead(lazyWithPreload(load));
    await Picture.preloadAhead(false);
    expect(asked).toHaveLength(0);
    await Picture.preloadAhead(true);
    expect(asked).toHaveLength(1);
  });
});
