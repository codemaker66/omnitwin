import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { lazy, Suspense, type ComponentType, type ReactElement } from "react";
import { createBrowserRouter, Link, Outlet, RouterProvider } from "react-router-dom";
import type { AheadLoadable } from "../lazy-with-preload.js";
import { NewPageTop } from "../new-page.js";
import { installRouteIntent, ROUTE_IDLE_MS, useCodeWhenIdle } from "../route-ahead.js";
import {
  PLANNER_IDLE_CAP_MS, PLANNER_IDLE_QUIET_MS, PLANNER_INTENT_REST_MS, plannerIdlePrefetchAllowed, usePlannerIdlePrefetch, usePlannerIntent,
} from "../planner-intent.js";

vi.mock("../device-tier.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../device-tier.js")>(),
  currentDeviceContext: vi.fn(() => ({ userAgent: "", maxTouchPoints: 0 })),
}));
const { currentDeviceContext } = vi.mocked(await import("../device-tier.js"));

// ---------------------------------------------------------------------------
// Reaching for a Plan link fetches the planner's code for the next page
// (T-685): a pointer at rest for 100 ms, the keyboard's focus or a press; never
// a pointer the link merely scrolled under, and never a touch.
// ---------------------------------------------------------------------------

function PlanLink(): ReactElement {
  const intent = usePlannerIntent();
  return <a href="/plan" {...intent}>Plan</a>;
}

const prefetch = vi.fn<(atOnce: boolean) => void>();

beforeEach(() => {
  vi.useFakeTimers();
  prefetch.mockClear();
  Object.defineProperty(window, "__vvPlannerPrefetch", { configurable: true, value: prefetch });
});

// globals: false in vitest.config, so auto-cleanup is not installed.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(window, "__vvPlannerPrefetch");
});

function link(): HTMLElement {
  render(<PlanLink />);
  return screen.getByRole("link", { name: "Plan" });
}
/** The keyboard arrives at it. */
function tabTo(plan: HTMLElement): void {
  act(() => { plan.focus(); });
}

describe("planner intent", () => {
  it("fetches once a pointer has rested on the link for 100 ms", () => {
    const plan = link();
    fireEvent.pointerMove(plan, { pointerType: "mouse" });
    vi.advanceTimersByTime(PLANNER_INTENT_REST_MS - 1);
    expect(prefetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prefetch.mock.calls).toEqual([[true]]);
  });

  it("on a slow line fetches for the press alone, not for a link that is only reached for", () => {
    Object.defineProperty(navigator, "connection", { configurable: true, value: { effectiveType: "3g" } });
    try {
      const plan = link();
      fireEvent.pointerMove(plan, { pointerType: "mouse" });
      vi.advanceTimersByTime(PLANNER_INTENT_REST_MS);
      tabTo(plan);
      expect(prefetch).not.toHaveBeenCalled();
      fireEvent.pointerDown(plan, { pointerType: "mouse" });
      expect(prefetch).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(navigator, "connection");
    }
  });

  it("waits again while the pointer keeps moving, and not at all once it leaves", () => {
    const plan = link();
    fireEvent.pointerMove(plan, { pointerType: "mouse" });
    vi.advanceTimersByTime(60);
    fireEvent.pointerMove(plan, { pointerType: "mouse" });
    vi.advanceTimersByTime(60);
    expect(prefetch).not.toHaveBeenCalled();
    fireEvent.pointerLeave(plan);
    vi.advanceTimersByTime(500);
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("fetches all of it at once on a mouse or pen press, or keyboard focus", () => {
    const plan = link();
    fireEvent.pointerDown(plan, { pointerType: "mouse" });
    expect(prefetch.mock.calls).toEqual([[true]]);
    fireEvent.pointerDown(plan, { pointerType: "pen" });
    expect(prefetch.mock.calls).toEqual([[true], [true]]);
    tabTo(plan);
    expect(prefetch.mock.calls).toEqual([[true], [true], [true]]);
  });

  // T-685 review F2: a finger landing may be the start of a scroll, and on
  // Android it would spend about a megabyte on a page the visitor never opens.
  it("ignores a finger landing on the link, which may be a scroll", () => {
    const plan = link();
    fireEvent.pointerDown(plan, { pointerType: "touch" });
    fireEvent.pointerCancel(plan, { pointerType: "touch" });
    vi.advanceTimersByTime(500);
    expect(prefetch).not.toHaveBeenCalled();
  });

  // The page it opens starts the same files. To ask for a hundred of them here first held that page back by a tenth of a second (T-1080).
  it("ignores the focus that a finger's tap brings with it", () => {
    const plan = link();
    fireEvent.pointerDown(plan, { pointerType: "touch" });
    // The browser's own :focus-visible says no to a tap.
    vi.spyOn(plan, "matches").mockReturnValue(false);
    tabTo(plan);
    vi.advanceTimersByTime(500);
    expect(document.activeElement).toBe(plan);
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("ignores a touch sliding over the link", () => {
    fireEvent.pointerMove(link(), { pointerType: "touch" });
    vi.advanceTimersByTime(500);
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("drops a pending wait when the link goes away", () => {
    const plan = link();
    fireEvent.pointerMove(plan, { pointerType: "mouse" });
    cleanup();
    vi.advanceTimersByTime(500);
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("does nothing where index.html defined no fetch, as in development", () => {
    Reflect.deleteProperty(window, "__vvPlannerPrefetch");
    const plan = link();
    expect(() => { fireEvent.pointerDown(plan, { pointerType: "mouse" }); }).not.toThrow();
  });
});

// The owner's choice (6 Nov 2026): on a phone the front door fetches the
// planner's code by itself once its own page has finished, unless Data Saver
// is on.
describe("planner idle fetch on phones", () => {
  const PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
  const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
  let fileFinished: ((askedForAt?: number) => void) | null = null;

  function FrontDoor({ ready }: { readonly ready: boolean }): ReactElement {
    usePlannerIdlePrefetch(ready);
    return <p>Front door</p>;
  }

  function setDevice(userAgent: string, saveData: boolean, loaded: boolean): void {
    currentDeviceContext.mockReturnValue({ userAgent, maxTouchPoints: 5 });
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData } });
    Object.defineProperty(document, "readyState", { configurable: true, get: () => (loaded ? "complete" : "loading") });
  }

  /** The front door on this device; `ready` is the hero having settled. Returns render's rerender. */
  function visit(userAgent: string, { saveData = false, loaded = true, ready = true } = {}): (ready: boolean) => void {
    setDevice(userAgent, saveData, loaded);
    const { rerender } = render(<FrontDoor ready={ready} />);
    return (next) => { rerender(<FrontDoor ready={next} />); };
  }

  /**
   * A room card's poster on a phone (240 x 135), `top` px down and `left` px
   * across the screen; `shown: false` is a picture with no box
   * (display: none), whose box is all zeros.
   */
  function box(top: number, left: number, shown: boolean): DOMRect {
    if (!shown) return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
    return { x: left, y: top, top, left, right: left + 240, bottom: top + 135, width: 240, height: 135, toJSON: () => ({}) };
  }

  /**
   * A picture on the page that is not complete; `finish()` completes it.
   * `lazy`: loading="lazy". `top`, `left`, `shown`: its box (the test
   * screen is 1024 x 768). `bytes`: part of it has come, so the engine knows
   * its width.
   */
  function picture({ lazy = false, top = 100, left = 0, shown = true, bytes = false } = {}): { readonly finish: () => void } {
    let complete = false;
    const image = document.createElement("img");
    image.setAttribute("src", "/images/rooms/grand-hall-768.webp");
    if (lazy) image.setAttribute("loading", "lazy");
    Object.defineProperty(image, "complete", { configurable: true, get: () => complete });
    Object.defineProperty(image, "naturalWidth", { configurable: true, get: () => (bytes ? 768 : 0) });
    image.getBoundingClientRect = () => box(top, left, shown);
    document.body.append(image);
    return { finish: () => { complete = true; } };
  }

  /** Ends a visit and clears its pictures, for a test that tries several. */
  function leave(): void {
    cleanup();
    prefetch.mockClear();
    for (const image of Array.from(document.querySelectorAll("img"))) image.remove();
  }

  beforeEach(() => {
    fileFinished = null;
    vi.stubGlobal("PerformanceObserver", class {
      constructor(callback: (files: { readonly getEntries: () => readonly { readonly startTime: number }[] }) => void) {
        fileFinished = (askedForAt = 0) => { callback({ getEntries: () => [{ startTime: askedForAt }] }); };
      }
      observe(): void { /* each finished file is reported through fileFinished */ }
      disconnect(): void { fileFinished = null; }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "connection");
    Reflect.deleteProperty(document, "readyState");
    Reflect.deleteProperty(document, "visibilityState");
    Reflect.deleteProperty(document, "fonts");
    for (const image of Array.from(document.querySelectorAll("img"))) image.remove();
  });

  it("fetches on a phone, in portions, once no file has finished for 1.5 s after the page loaded", () => {
    visit(PHONE);
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS - 1);
    expect(prefetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prefetch.mock.calls).toEqual([[false]]);
  });

  it("waits while the page's own files keep finishing", () => {
    visit(PHONE);
    vi.advanceTimersByTime(1_000);
    fileFinished?.();
    vi.advanceTimersByTime(1_000);
    expect(prefetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("fetches at the latest 15 s after load, however busy the page stays", () => {
    visit(PHONE);
    for (let elapsed = 0; elapsed < PLANNER_IDLE_CAP_MS; elapsed += 500) {
      fileFinished?.();
      vi.advanceTimersByTime(500);
    }
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("starts counting only once the page's load event has fired", () => {
    visit(PHONE, { loaded: false });
    vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS);
    expect(prefetch).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("waits for the hero: nothing starts before the front door says its main picture has settled", () => {
    const settle = visit(PHONE, { ready: false });
    vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS);
    expect(prefetch).not.toHaveBeenCalled();
    settle(true);
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  // A file still downloading reports nothing until it ends, so quiet alone
  // would start 1.3 MB beside a poster that is still arriving.
  it("waits while a picture the page asked for is still arriving, eager or lazy and on screen", () => {
    // An eager picture counts wherever it sits: it was asked for when it joined the page.
    for (const kind of [{ lazy: false, top: 768 + 1_000 }, { lazy: true, top: 300 }, { lazy: true, top: 768 + 250 }]) {
      const poster = picture(kind);
      visit(PHONE);
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS * 3);
      expect(prefetch, JSON.stringify(kind)).not.toHaveBeenCalled();
      poster.finish();
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
      expect(prefetch, JSON.stringify(kind)).toHaveBeenCalledTimes(1);
      leave();
    }
  });

  // WebKit sets currentSrc on a lazy picture it has never asked for, so a
  // poster far down the page must not hold the fetch until the cap; once its
  // bytes are coming (Chromium asks for lazy pictures far ahead), it counts.
  it("does not wait on a lazy picture far below the screen until part of it has come", () => {
    picture({ lazy: true, top: 768 + 1_000 });
    visit(PHONE);
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
    expect(prefetch).toHaveBeenCalledTimes(1);
    leave();

    const arriving = picture({ lazy: true, top: 768 + 1_000, bytes: true });
    visit(PHONE);
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS * 3);
    expect(prefetch).not.toHaveBeenCalled();
    arriving.finish();
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  // None of these has been asked for in every engine, so none may hold the
  // fetch until the cap: past 300 px below the screen; off to the side (WebKit
  // asks about 300 px sideways, and the rail's fourth card starts further
  // out); far above (a visit that arrives scrolled down); no box at all.
  it("does not wait on a lazy picture just past 300 px below, off to the side, far above, or with no box", () => {
    for (const kind of [{ top: 768 + 350 }, { top: 300, left: 1024 + 400 }, { top: -2_000 }, { shown: false }]) {
      picture({ lazy: true, ...kind });
      visit(PHONE);
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
      expect(prefetch, JSON.stringify(kind)).toHaveBeenCalledTimes(1);
      leave();
    }
  });

  // WebKit asks only as far below as the screen is tall, so on a short
  // screen (a phone on its side) the count stops at half the screen's height.
  it("on a short screen, counts a lazy picture below it only within half the screen's height", () => {
    const original = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 343 });
    try {
      const near = picture({ lazy: true, top: 343 + 150 });
      visit(PHONE);
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS * 3);
      expect(prefetch).not.toHaveBeenCalled();
      near.finish();
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
      expect(prefetch).toHaveBeenCalledTimes(1);
      leave();

      picture({ lazy: true, top: 343 + 200 });
      visit(PHONE);
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
      expect(prefetch).toHaveBeenCalledTimes(1);
    } finally {
      if (original === undefined) Reflect.deleteProperty(window, "innerHeight");
      else Object.defineProperty(window, "innerHeight", original);
    }
  });

  it("still fetches at the cap when a picture never finishes", () => {
    picture();
    visit(PHONE);
    vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS - 1);
    expect(prefetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  // The about page's and the sign-in page's, a second after the front door has loaded.
  it("does not wait for the files that are brought for other pages", () => {
    const about: AheadLoadable = { preload: () => undefined, preloadAhead: () => new Promise(() => undefined) };
    const code = [about];
    function Ahead(): null { useCodeWhenIdle(code); return null; }
    render(<Ahead />);
    visit(PHONE);
    vi.advanceTimersByTime(ROUTE_IDLE_MS + 100);
    fileFinished?.(performance.now());
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS - ROUTE_IDLE_MS - 100);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("waits while a font is still loading", () => {
    let status: FontFaceSetLoadStatus = "loading";
    Object.defineProperty(document, "fonts", { configurable: true, value: { get status() { return status; } } });
    visit(PHONE);
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS * 2);
    expect(prefetch).not.toHaveBeenCalled();
    status = "loaded";
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("still fetches after the quiet wait where the browser cannot watch files finish", () => {
    vi.stubGlobal("PerformanceObserver", class {
      observe(): void { throw new TypeError("resource timing unsupported"); }
      disconnect(): void { /* nothing observed */ }
    });
    visit(PHONE);
    vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("never fetches from a hidden tab, and does once it is shown", () => {
    let visibility: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    visit(PHONE);
    vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS);
    expect(prefetch).not.toHaveBeenCalled();
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it("never fetches on a computer, or on a phone with Data Saver on", () => {
    visit(DESKTOP);
    vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS);
    cleanup();
    visit(PHONE, { saveData: true });
    vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS);
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("never fetches once the front door has gone", () => {
    visit(PHONE);
    cleanup();
    vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS);
    expect(prefetch).not.toHaveBeenCalled();
  });

  // The about page came after 1.1 s, for the planner's 1.3 MB had the line (T-1080).
  describe("once somebody leaves for another page", () => {
    /** Calls the planner's files off, and says whether any were still to come. */
    const callOff = vi.fn<() => boolean>();
    let stopListening: () => void = () => undefined;

    beforeEach(() => {
      callOff.mockReset().mockReturnValue(true);
      Object.defineProperty(window, "__vvPlannerPrefetchStop", { configurable: true, value: callOff });
      stopListening = installRouteIntent([]);
    });
    afterEach(() => {
      stopListening();
      Reflect.deleteProperty(window, "__vvPlannerPrefetchStop");
      window.history.replaceState(null, "", "/");
    });

    /** The front door on a phone with the planner's files on their way, and its link to this address. */
    function linkTo(address: string): HTMLElement {
      if (screen.queryByText("Front door") === null) {
        visit(PHONE);
        vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
        expect(prefetch).toHaveBeenCalledTimes(1);
      }
      // As the router does: the document itself is not left.
      render(<a href={address} onClick={(event) => { event.preventDefault(); }}>{address}</a>);
      return screen.getByText(address);
    }
    function leaveFor(address: string): void {
      fireEvent.click(linkTo(address));
    }

    it("they are called off, and asked for again when that page has finished", () => {
      leaveFor("/about");
      expect(callOff).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1_000);
      fileFinished?.();
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS - 1);
      expect(prefetch).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(prefetch.mock.calls).toEqual([[false], [false]]);
    });

    it("a finger that lands on a link and scrolls leaves them coming", () => {
      const about = linkTo("/about");
      fireEvent.pointerDown(about, { pointerType: "touch" });
      fireEvent.pointerCancel(about, { pointerType: "touch" });
      expect(callOff).not.toHaveBeenCalled();
    });

    // It is still coming for a second after its press, and the front door had begun on other pages' code by then.
    it("a file of the page they left for counts as its own, whatever the front door was bringing for others", () => {
      const about: AheadLoadable = { preload: () => undefined, preloadAhead: () => new Promise(() => undefined) };
      const code = [about];
      function Ahead(): null { useCodeWhenIdle(code); return null; }
      render(<Ahead />);
      vi.advanceTimersByTime(ROUTE_IDLE_MS);
      leaveFor("/about");
      vi.advanceTimersByTime(1_000);
      fileFinished?.(performance.now() - 500);
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS - 1);
      expect(prefetch).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(prefetch).toHaveBeenCalledTimes(2);
    });

    it("they wait anew for the page after it", () => {
      leaveFor("/about");
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS - 1);
      leaveFor("/privacy");
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS - 1);
      expect(prefetch).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(prefetch).toHaveBeenCalledTimes(2);
    });

    it("reaching for the planner in the meantime asks for all of them there and then", () => {
      leaveFor("/about");
      tabTo(link());
      expect(prefetch.mock.calls).toEqual([[false], [true]]);
      // The wait that this has made needless is over.
      vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS);
      expect(prefetch).toHaveBeenCalledTimes(2);
    });

    it("nothing is asked for again when all of them had come", () => {
      callOff.mockReturnValue(false);
      leaveFor("/about");
      vi.advanceTimersByTime(PLANNER_IDLE_CAP_MS);
      expect(prefetch).toHaveBeenCalledTimes(1);
    });

    // On an iPhone nothing would have started them again before the planner's own page did.
    it("a finger on a Plan link leaves them on their way", () => {
      visit(PHONE);
      vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS);
      const plan = link();
      fireEvent.pointerDown(plan, { pointerType: "touch" });
      fireEvent.click(plan);
      expect(callOff).not.toHaveBeenCalled();
    });

    describe("on a line so weak that the page takes longer than every wait", () => {
      /** Gives the about page's code, which comes only then. */
      let arrive: () => Promise<void> = () => Promise.resolve();
      const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

      beforeEach(() => {
        type PageModule = { readonly default: ComponentType };
        let give: (page: PageModule) => void = () => undefined;
        const About = lazy(() => new Promise<PageModule>((resolve) => { give = resolve; }));
        arrive = async () => {
          // Its last file has just come.
          fileFinished?.();
          give({ default: () => <h1>About</h1> });
          await pass(0);
          expect(screen.getByRole("heading", { name: "About" })).toBeTruthy();
        };
        setDevice(PHONE, false, true);
        const router = createBrowserRouter([{
          element: <Frame />,
          children: [
            { path: "/", element: <Suspense fallback={null}><FrontDoor ready /><Link to="/fresh">About us</Link></Suspense> },
            { path: "/fresh", element: <Suspense fallback={null}><About /></Suspense> },
          ],
        }]);
        function Frame(): ReactElement { return <><NewPageTop router={router} /><Outlet /></>; }
        render(<RouterProvider router={router} />);
      });

      async function pressAbout(): Promise<void> {
        const about = screen.getByRole("link", { name: "About us" });
        fireEvent.pointerDown(about, { pointerType: "touch" });
        fireEvent.click(about);
        await pass(0);
        // React holds the page in use until the next one's code has come.
        expect(screen.getByText("Front door")).toBeTruthy();
      }

      it("they wait for it to come, and then for it to finish", async () => {
        await pass(PLANNER_IDLE_QUIET_MS);
        expect(prefetch).toHaveBeenCalledTimes(1);
        // The front door is still waiting for a picture of its own, for as long as it stands.
        const poster = picture();
        await pressAbout();
        expect(callOff).toHaveBeenCalledTimes(1);
        // The page comes just before the latest moment, had that been counted from the press on.
        await pass(PLANNER_IDLE_CAP_MS * 2 - 500);
        expect(prefetch).toHaveBeenCalledTimes(1);
        poster.finish();
        await arrive();
        await pass(PLANNER_IDLE_QUIET_MS - 1);
        expect(prefetch).toHaveBeenCalledTimes(1);
        await pass(1);
        expect(prefetch).toHaveBeenCalledTimes(2);
      });

      it("none begins once somebody has left the front door before they had begun", async () => {
        callOff.mockReturnValue(false);
        await pass(PLANNER_IDLE_QUIET_MS - 100);
        await pressAbout();
        await pass(PLANNER_IDLE_CAP_MS * 2);
        await arrive();
        await pass(PLANNER_IDLE_CAP_MS);
        expect(prefetch).not.toHaveBeenCalled();
      });
    });
  });

  it("counts phones, iPhones included, but not tablets", () => {
    expect(plannerIdlePrefetchAllowed({ userAgent: PHONE, maxTouchPoints: 5 }, false)).toBe(true);
    expect(plannerIdlePrefetchAllowed({ userAgent: IPHONE, maxTouchPoints: 5 }, false)).toBe(true);
    expect(plannerIdlePrefetchAllowed({ userAgent: ANDROID_TABLET, maxTouchPoints: 5 }, false)).toBe(false);
    expect(plannerIdlePrefetchAllowed({ userAgent: PHONE, maxTouchPoints: 5 }, true)).toBe(false);
  });
});
