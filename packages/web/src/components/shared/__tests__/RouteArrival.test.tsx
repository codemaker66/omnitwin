import { readFileSync } from "node:fs";
import { lazy, Suspense, type ComponentType } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArrivalArtwork, RouteArrival } from "../RouteArrival.js";
import { PlannerArrival } from "../../editor/PlannerArrival.js";
import {
  clearRememberedArrivalRoomsForTests, rememberArrivalRoom, resetThresholdAnimationClock, resolveArrivalMedia, UPRIGHT_SCREEN,
} from "../arrival-media.js";

afterEach(() => {
  cleanup();
  clearRememberedArrivalRoomsForTests();
});

describe("route arrival", () => {
  it.each(["/plan?space=grand-hall", "/room/grand-hall"])(
    "pairs the pixel-locked Frame-0 poster with the Grand Hall awakening film without a competing end plate: %s",
    (route) => {
      const { container } = render(<MemoryRouter initialEntries={[route]}><RouteArrival /></MemoryRouter>);
      const imgs = [...container.querySelectorAll("img")];
      expect(imgs).toHaveLength(1);
      expect(imgs[0]?.getAttribute("src")).toContain("/images/arrival/grand-hall-start-1280.webp");
      const video = container.querySelector("video");
      expect(video?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-1080p.mp4");
      expect(screen.getByRole("heading", { name: "Grand Hall" })).toBeTruthy();
      // Restored and generated arrival media is never captioned a venue photograph (the founder's F5 choice).
      expect(screen.queryByText(/Venue photograph/u)).toBeNull();
      expect(screen.getAllByRole("status")).toHaveLength(1);
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(container.querySelector('[data-activity-indicator="particles"]')).not.toBeNull();
      expect(container.querySelector(".vv-filigree")).not.toBeNull();
    },
  );

  it("shows the quiet Grand Hall atmosphere on bare /plan without falsely claiming the room name before bootstrap", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan"]}><RouteArrival /></MemoryRouter>);
    expect(container.querySelector("img")?.getAttribute("src")).toContain("/images/arrival/grand-hall-start-1280.webp");
    expect(screen.getByRole("heading", { name: "Opening the planner" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Grand Hall/ })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Opening…");
  });

  it("holds pure obsidian stillness on an uncached /plan/:code instead of flashing a wrong venue", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan/saved-id"]}><RouteArrival /></MemoryRouter>);
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector(".vv-arrival")?.getAttribute("data-venue-image")).toBe("none");
    expect(screen.getByRole("heading", { name: "Opening the planner" })).toBeTruthy();
    expect(screen.queryByText(/Grand Hall/i)).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Opening…");
  });

  it("restores the real room immediately on /plan/:code when this browser remembers that layout", () => {
    rememberArrivalRoom("saved-grand", {
      roomSlug: "grand-hall",
      roomName: "Grand Hall",
      venueName: "Trades Hall of Glasgow",
      isTradesHall: true,
    });
    const { container } = render(<MemoryRouter initialEntries={["/plan/saved-grand"]}><RouteArrival /></MemoryRouter>);
    expect(container.querySelector("img")?.getAttribute("src")).toContain("/images/arrival/grand-hall-start-1280.webp");
    expect(container.querySelector("video")?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-1080p.mp4");
    expect(container.querySelector(".vv-arrival")?.getAttribute("data-venue-image")).toBe("grand-hall");
  });

  it("uses the Saloon architectural plate for /plan?space=saloon without inferring Grand Hall", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan?space=saloon"]}><RouteArrival /></MemoryRouter>);
    const imgs = [...container.querySelectorAll("img")];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute("src")).toContain("/images/arrival/plate-saloon-1280.webp");
    expect(screen.getByRole("heading", { name: "Saloon" })).toBeTruthy();
    expect(screen.queryByText(/Grand Hall/i)).toBeNull();
  });

  it("names no Trades Hall room for a saved layout before its venue is known, whatever its address says (T-866)", () => {
    // The layout may be another venue’s: ?space= on its address names no venue’s room.
    const { container } = render(<MemoryRouter initialEntries={["/plan/saved-id?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("video")).toBeNull();
  });

  it.each(["/diary?space=grand-hall", "/room/reception-room"])(
    "does not infer a Grand Hall image on non-planner routes: %s",
    (route) => {
      const { container } = render(<MemoryRouter initialEntries={[route]}><RouteArrival /></MemoryRouter>);
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain("Opening…");
    },
  );

  it.each(["/tour", "/venues/trades-hall/twin"])(
    "names the panorama tour, not a workspace, while its code arrives: %s",
    (route) => {
      const { container } = render(<MemoryRouter initialEntries={[route]}><RouteArrival /></MemoryRouter>);
      expect(screen.getByRole("heading", { name: "Panorama tour" })).toBeTruthy();
      expect(screen.queryByText("Workspace")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain("Opening the tour…");
      expect(container.querySelector('[data-activity-indicator="particles"]')).not.toBeNull();
      expect(container.querySelector("img")).toBeNull();
    },
  );

  it("serves the native 4K awakening clip on wide high-DPR displays and 720p on narrow viewports", () => {
    const origWidth = window.innerWidth;
    const origDpr = window.devicePixelRatio;
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1920 });
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
      const uhd = render(<MemoryRouter initialEntries={["/plan?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
      expect(uhd.container.querySelector("video")?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-4k.mp4");
      uhd.unmount();

      Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 3 });
      const narrow = render(<MemoryRouter initialEntries={["/plan?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
      expect(narrow.container.querySelector("video")?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-720p.mp4");
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: origWidth });
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: origDpr });
    }
  });

  describe("on a screen held upright", () => {
    /** Such a screen, and the turning of it. */
    function uprightScreen(): { readonly turn: () => void } {
      const heard = new Set<(event: { readonly matches: boolean }) => void>();
      let upright = true;
      vi.stubGlobal("matchMedia", (query: string) => ({
        media: query,
        get matches() { return query === UPRIGHT_SCREEN && upright; },
        addEventListener: (_event: string, listener: (event: { readonly matches: boolean }) => void) => { if (query === UPRIGHT_SCREEN) heard.add(listener); },
        removeEventListener: (_event: string, listener: (event: { readonly matches: boolean }) => void) => { heard.delete(listener); },
      }));
      return { turn: () => { upright = !upright; act(() => { for (const listener of heard) listener({ matches: upright }); }); } };
    }
    const named = (picture: Element | null): (string | null | undefined)[] => ["sizes", "src"].map((name) => picture?.getAttribute(name));
    afterEach(() => { vi.unstubAllGlobals(); });

    it("shows the middle of its picture alone, and all of it once the screen has been turned", () => {
      const screenNow = uprightScreen();
      const { container } = render(<ArrivalArtwork isGrandHall />);
      const picture = container.querySelector("img");
      expect(named(picture)).toEqual(["45vw", "/images/arrival/grand-hall-start-upright-576.webp"]);
      expect(picture?.getAttribute("srcset")).toContain("/images/arrival/grand-hall-start-upright-1152.webp 1152w");
      screenNow.turn();
      expect(named(picture)).toEqual(["100vw", "/images/arrival/grand-hall-start-1280.webp"]);
      expect(container.querySelector("img")).toBe(picture);
      screenNow.turn();
      expect(named(picture)).toEqual(["45vw", "/images/arrival/grand-hall-start-upright-576.webp"]);
    });

    it("never tells the browser of the whole picture first, which it would fetch as well", () => {
      uprightScreen();
      const told: string[] = [];
      // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its element below
      const { setAttribute } = Element.prototype;
      const listening = vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function note(this: Element, name: string, value: string) {
        if (this.localName === "img" && ["src", "srcset"].includes(name.toLowerCase())) told.push(value);
        setAttribute.call(this, name, value);
      });
      try {
        render(<ArrivalArtwork isGrandHall />);
      } finally {
        listening.mockRestore();
      }
      expect(told.length).toBeGreaterThan(0);
      expect(told.filter((address) => !address.includes("grand-hall-start-upright-"))).toEqual([]);
    });

    it("does so for the lit still that takes the place of a film that will not play", () => {
      uprightScreen();
      const { container } = render(<ArrivalArtwork isGrandHall />);
      const film = container.querySelector("video");
      if (film === null) throw new Error("no film");
      fireEvent.error(film);
      expect(named(container.querySelector(".vv-arrival__plate--end"))).toEqual(["45vw", "/images/arrival/grand-hall-end-upright-576.webp"]);
    });
  });

  // Safari starts on what it knows as soon as it is told of a file: on the single one first, a computer fetched a smaller
  // picture beside its own, and before the room it will have on the screen is known, an upright phone a larger one.
  it("tells its picture's room on the screen first, then the choice of sizes, and the single address last", () => {
    const told: string[] = [];
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its element below
    const { setAttribute } = Element.prototype;
    const listening = vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function note(this: Element, name: string, value: string) {
      if (this.localName === "img") told.push(name.toLowerCase());
      setAttribute.call(this, name, value);
    });
    try {
      render(<ArrivalArtwork isGrandHall />);
    } finally {
      listening.mockRestore();
    }
    expect(told.filter((name) => ["sizes", "srcset", "src"].includes(name)).slice(0, 3)).toEqual(["sizes", "srcset", "src"]);
  });

  describe("with its picture asked for before the press (T-1080)", () => {
    /** A browser that has the hall's picture at hand, or is still waiting for it. */
    function pictureAtHand(here: boolean): void {
      vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(here);
      vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(here ? 1280 : 0);
    }
    const atOnce = (element: Element | null | undefined): string | null | undefined => element?.getAttribute("data-at-once");
    function parts(container: HTMLElement): { readonly picture: Element | null; readonly words: Element | null } {
      return { picture: container.querySelector(".vv-arrival__media"), words: container.querySelector(".vv-arrival__title-line") };
    }
    afterEach(() => { vi.restoreAllMocks(); });

    it("stands from its first frame, picture and words, and what comes in their place later still comes in", () => {
      pictureAtHand(true);
      const saloon = resolveArrivalMedia({ pathname: "/plan", search: "?space=saloon" });
      const { container, rerender } = render(<ArrivalArtwork isGrandHall heading="Opening the planner" />);
      expect(parts(container).picture?.getAttribute("data-ready")).toBe("true");
      expect(atOnce(parts(container).picture)).toBe("true");
      expect(atOnce(parts(container).words)).toBe("true");

      rerender(<ArrivalArtwork isGrandHall heading="Grand Hall" />);
      expect(parts(container).words?.textContent).toBe("Grand Hall");
      expect(atOnce(parts(container).words)).toBeNull();
      expect(atOnce(parts(container).picture)).toBe("true");

      rerender(<ArrivalArtwork isGrandHall={false} media={saloon} heading="Saloon" />);
      expect(container.querySelector("img")?.getAttribute("src")).toContain("/images/arrival/plate-saloon-1280.webp");
      expect(atOnce(parts(container).picture)).toBeNull();
    });

    // Firefox: only once the script that has put the picture in has ended does it look at the files to choose from.
    it("stands from its first frame too where the browser says a moment later that it is here", async () => {
      pictureAtHand(false);
      const { container } = render(<ArrivalArtwork isGrandHall heading="Opening the planner" />);
      expect(atOnce(parts(container).words)).toBeNull();
      pictureAtHand(true);
      await act(async () => {
        await Promise.resolve();
        // In that same moment, ahead of any frame.
        expect(parts(container).picture?.getAttribute("data-ready")).toBe("true");
        expect(atOnce(parts(container).picture)).toBe("true");
        expect(atOnce(parts(container).words)).toBe("true");
      });
    });

    // The dissolve takes half a second more, which is what a quick press on a computer still waited for.
    it.each([
      ["in with the words that are still rising", 339, "true"],
      ["and dissolves in once they stand", 340, null],
    ])("comes after the curtain, %s", (_how, after, withWords) => {
      resetThresholdAnimationClock();
      const clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
      pictureAtHand(false);
      const { container } = render(<ArrivalArtwork isGrandHall />);
      expect(parts(container).picture?.getAttribute("data-ready")).toBe("false");
      expect(atOnce(parts(container).words)).toBeNull();
      const picture = container.querySelector("img");
      if (picture === null) throw new Error("no picture");
      Object.defineProperty(picture, "decode", { configurable: true, value: undefined });
      clock.mockReturnValue(1_000 + after);
      fireEvent.load(picture);
      expect(parts(container).picture?.getAttribute("data-ready")).toBe("true");
      expect(parts(container).picture?.getAttribute("data-with-words")).toBe(withWords);
      expect(atOnce(parts(container).picture)).toBeNull();
    });

    it("takes a third of a second less to come in with the words", () => {
      const css = readFileSync("src/components/shared/RouteArrival.css", "utf8");
      expect(css).toMatch(/\.vv-arrival__media \{[^}]*transition: opacity 560ms /u);
      expect(css).toMatch(/\.vv-arrival__media\[data-with-words="true"\] \{\s*transition-duration: 180ms;\s*\}/u);
      expect(css).toMatch(/\.vv-arrival__title-line \{[^}]*animation: vv-title-rise 340ms /u);
    });
  });

  it("stands as the film's own first picture until the film may come, and never lets go of the film again", () => {
    const { container, rerender } = render(<ArrivalArtwork isGrandHall filmMayCome={false} />);
    const still = container.querySelector("img");
    expect(still?.getAttribute("src")).toContain("/images/arrival/grand-hall-start-1280.webp");
    expect(container.querySelector("video")).toBeNull();
    // Nothing takes the film's place meanwhile: it would be seen to change when the film comes.
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(container.querySelector(".vv-arrival__sheen")).toBeNull();

    rerender(<ArrivalArtwork isGrandHall filmMayCome />);
    const film = container.querySelector("video");
    expect(film?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-1080p.mp4");
    expect(container.querySelector("img")).toBe(still);

    rerender(<ArrivalArtwork isGrandHall filmMayCome={false} />);
    expect(container.querySelector("video")).toBe(film);
  });

  it("lets go of a film that is still on its way as the curtain goes, and only then", () => {
    const { container, rerender, unmount } = render(<ArrivalArtwork isGrandHall />);
    const film = container.querySelector("video");
    if (film === null) throw new Error("no film");
    const heard: string[] = [];
    vi.spyOn(film, "pause").mockImplementation(() => { heard.push("pause"); });
    // Told to load with no address left, a browser ends the download it had under way.
    vi.spyOn(film, "load").mockImplementation(() => { heard.push(`load ${film.getAttribute("src") ?? "nothing"}`); });
    rerender(<ArrivalArtwork isGrandHall revealing />);
    expect(heard).toEqual([]);
    expect(film.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-1080p.mp4");
    unmount();
    expect(heard).toEqual(["pause", "load nothing"]);
  });

  it("lets go of the film that another takes the place of, when a tablet is turned", () => {
    const width = window.innerWidth;
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
      const { container, rerender } = render(<ArrivalArtwork isGrandHall />);
      const wide = container.querySelector("video");
      if (wide === null) throw new Error("no film");
      const heard: string[] = [];
      vi.spyOn(wide, "load").mockImplementation(() => { heard.push(`load ${wide.getAttribute("src") ?? "nothing"}`); });
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 768 });
      rerender(<ArrivalArtwork isGrandHall />);
      expect(container.querySelector("video")?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-720p.mp4");
      expect(heard).toEqual(["load nothing"]);
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });

  it("falls back cleanly to the dusk-to-gold still plates if the optional video fails to load", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    if (video !== null) fireEvent.error(video);
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(2);
    expect(screen.getByRole("status").textContent).toContain("Opening…");
  });

  it("retains work status and an escape route if the optional image fails", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
    const image = container.querySelector("img");
    expect(image).not.toBeNull();
    if (image !== null) fireEvent.error(image);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByText("Venue photograph · styling inspiration")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Opening…");
    expect(screen.getByRole("link", { name: /Back to venue/ }).getAttribute("href")).toBe("/");
  });

  it("leaves as soon as the pending route resolves without waiting for its image or a timer", async () => {
    let finish: ((value: { default: ComponentType }) => void) | undefined;
    const Ready = lazy(() => new Promise<{ default: ComponentType }>((resolve) => { finish = resolve; }));
    const { container } = render(
      <MemoryRouter initialEntries={["/plan?space=grand-hall"]}>
        <Suspense fallback={<RouteArrival />}><Ready /></Suspense>
      </MemoryRouter>,
    );
    expect(screen.getByRole("status")).toBeTruthy();
    await act(async () => {
      finish?.({ default: () => <h1>Saved room ready</h1> });
      await Promise.resolve();
    });
    expect(screen.getByRole("heading", { name: "Saved room ready" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelector('[data-activity-indicator="particles"]')).toBeNull();
  });
});

describe("the capture welcome", () => {
  it("captions nothing a venue photograph: its Grand Hall plate is restored, as the founder accepted it (F5)", () => {
    render(<PlannerArrival onEnter={() => undefined} />);
    expect(screen.getByRole("heading", { name: "Grand Hall" })).toBeTruthy();
    expect(screen.queryByText(/Venue photograph/u)).toBeNull();
  });
});
