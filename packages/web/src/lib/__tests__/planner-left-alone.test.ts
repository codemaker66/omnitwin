import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { plannerRoutePreloadScript } from "../home-route-preload-plugin.js";
import { PLANNER_IDLE_CAP_MS, PLANNER_IDLE_QUIET_MS, PLANNER_PAGE_QUIET_MS, usePlannerIdlePrefetch, usePlannerPageAhead } from "../planner-intent.js";
import { installRouteIntent } from "../route-ahead.js";

// ---------------------------------------------------------------------------
// The planner's head start as a public page has it: the script that index.html
// carries, and the hooks that call it. The other tests stand in for one half
// or the other, and each was right by itself. Together, a click from About to
// "Log in" fetched the whole planner, 1.4 MB, on every device (T-1080).
//
// In a file of its own: whoever listens for a click once does so for as long
// as the page lives, so a test before these could hide that nobody does.
// ---------------------------------------------------------------------------

const script = plannerRoutePreloadScript({ modules: ["assets/EditorPage-g.js", "assets/three-k.js"], styles: [], kilobytes: [60, 25], asking: 0 }, "/");
/** Longer than any wait for a page to finish. */
const LONG_MS = PLANNER_IDLE_CAP_MS + PLANNER_IDLE_QUIET_MS;

let pictures: HTMLImageElement[];
let stopListening: () => void;

/** The planner's files that the browser has been told to fetch for later. */
const plannerFiles = (): readonly string[] =>
  [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="prefetch"]')].map((link) => new URL(link.href).pathname);
const pass = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };

/** Opens a public page that has finished, and returns how somebody on it presses "Log in". `bringsThePlanner`: a phone's front door. */
function open(bringsThePlanner = false): () => void {
  if (bringsThePlanner) vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/140.0.0.0 Mobile Safari/537.36");
  renderHook(() => {
    usePlannerPageAhead(true, bringsThePlanner);
    usePlannerIdlePrefetch(bringsThePlanner);
  });
  const link = document.createElement("a");
  link.href = "/login";
  // As the router does: the document itself is not left.
  link.addEventListener("click", (event) => { event.preventDefault(); });
  document.body.append(link);
  return () => { fireEvent.click(link); };
}

beforeEach(() => {
  vi.useFakeTimers();
  pictures = [];
  const Real = window.Image;
  vi.stubGlobal("Image", class extends Real {
    constructor() { super(); pictures.push(this); }
  });
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
    const element = createElement(tag);
    if (tag === "link") Object.defineProperty(element, "relList", { value: { supports: () => true } });
    return element;
  });
  window.history.replaceState(null, "", "/fresh");
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the inline script, as index.html runs it
  new Function(script)();
  stopListening = installRouteIntent([]);
});

afterEach(() => {
  stopListening();
  cleanup();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  Reflect.deleteProperty(window, "__vvPlannerPrefetch");
  Reflect.deleteProperty(window, "__vvPlannerPrefetchStop");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("a public page that has brought no more than the curtain's picture", () => {
  it("brings nothing of the planner after a click on another page, and leaves the picture to come", () => {
    const pressLogIn = open();
    pass(PLANNER_PAGE_QUIET_MS);
    expect(pictures.map((picture) => picture.hasAttribute("srcset"))).toEqual([true]);
    pressLogIn();
    // Called off, it would free nothing: the site's host has handed all of it to the line by then.
    expect(pictures.map((picture) => picture.hasAttribute("srcset"))).toEqual([true]);
    pass(LONG_MS);
    expect(plannerFiles()).toEqual([]);
  });
});

describe("a phone's front door, which brings the planner", () => {
  it("goes on with its files after a click on another page, once that has finished", () => {
    const pressLogIn = open(true);
    pass(PLANNER_IDLE_QUIET_MS);
    expect(plannerFiles()).toEqual(["/assets/three-k.js", "/assets/EditorPage-g.js"]);
    pressLogIn();
    expect(plannerFiles()).toEqual([]);
    pass(LONG_MS);
    expect(plannerFiles()).toEqual(["/assets/three-k.js", "/assets/EditorPage-g.js"]);
  });
});
