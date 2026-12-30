import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactElement } from "react";
import type { RouteObject } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AheadLoadable } from "../lazy-with-preload.js";
import {
  bringCodeNow, CODE_FIRST_MS, codeAheadSince, codeForAddress, hearDepartures, hearPresses, installRouteIntent, ROUTE_IDLE_MS, ROUTE_REST_MS, SCROLLING_MS, STANDS_STILL_MS, useCodeWhenIdle,
  type RouteCodeHandle,
} from "../route-ahead.js";

const { nextPageOnItsWay } = vi.hoisted(() => ({ nextPageOnItsWay: vi.fn(() => false) }));
vi.mock("../new-page.js", () => ({ nextPageOnItsWay }));

function pageCode(): AheadLoadable & { readonly preloadAhead: ReturnType<typeof vi.fn<AheadLoadable["preloadAhead"]>> } {
  return { preload: vi.fn(), preloadAhead: vi.fn<AheadLoadable["preloadAhead"]>(() => Promise.resolve()) };
}
const handle = (...code: readonly AheadLoadable[]): RouteCodeHandle => ({ code });

const shell = pageCode();
const diary = pageCode();
const desk = pageCode();
const sheet = pageCode();
const today = pageCode();
const all = [shell, diary, desk, sheet, today];
const routes: RouteObject[] = [{
  children: [
    { handle: handle(shell), children: [
      { path: "/diary", handle: handle(diary) },
      { path: "/dashboard", handle: handle(desk) },
      { path: "/hallkeeper/today", handle: handle(today) },
    ] },
    { path: "/hallkeeper/:configId", handle: handle(sheet) },
    { path: "/plan" },
  ],
}];

function connection(value: { readonly saveData?: boolean; readonly effectiveType?: string } | undefined): void {
  Object.defineProperty(navigator, "connection", { configurable: true, value });
}

beforeEach(() => {
  vi.useFakeTimers();
  // An answer that a case has laid ready and not used goes too.
  for (const code of all) code.preloadAhead.mockReset();
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  delete document.documentElement.dataset["pressed"];
  Reflect.deleteProperty(navigator, "connection");
  vi.useRealTimers();
});

describe("codeForAddress", () => {
  it("names the code of every route an address opens, the shell's first", () => {
    expect(codeForAddress(routes, "/diary?view=day")).toEqual([shell, diary]);
    expect(codeForAddress(routes, new URL("/hallkeeper/plan-1", window.location.href).href)).toEqual([sheet]);
    // The static address wins over the sheet's pattern, as it does in the router.
    expect(codeForAddress(routes, "/hallkeeper/today")).toEqual([shell, today]);
  });

  it("names none for the page already showing, another site, a route without code or no route", () => {
    expect(codeForAddress(routes, "#enquire")).toEqual([]);
    expect(codeForAddress(routes, "https://example.test/diary")).toEqual([]);
    expect(codeForAddress(routes, "mailto:events@example.test")).toEqual([]);
    expect(codeForAddress(routes, "/plan?space=grand-hall")).toEqual([]);
    expect(codeForAddress(routes, "/nowhere")).toEqual([]);
    expect(codeForAddress(routes, "https://")).toEqual([]);
  });
});

describe("reaching for a link", () => {
  let stop: () => void = () => undefined;
  const pressed = vi.fn<(address: URL) => void>();
  hearPresses(pressed);
  const departed = vi.fn<(address: URL) => void>();
  hearDepartures(departed);
  beforeEach(() => {
    pressed.mockClear();
    departed.mockClear();
    stop = installRouteIntent(routes);
  });
  afterEach(() => { stop(); });

  function control(html: string): Element {
    const holder = document.createElement("div");
    holder.innerHTML = html;
    document.body.append(holder);
    const found = holder.querySelector("[data-inner]") ?? holder.firstElementChild;
    if (found === null) throw new Error("nothing to press");
    return found;
  }
  const over = (target: Element, pointerType = "mouse"): void => {
    target.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType }));
  };
  const down = (target: Element, pointerType = "mouse", button = 0): void => {
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType, button }));
  };
  const click = (target: Element, keys: MouseEventInit = {}): void => {
    // As the router does: the page itself is not left.
    target.addEventListener("click", (event) => { event.preventDefault(); }, { once: true });
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...keys }));
  };

  it("asks for the page's code once a pointer has rested on the link, wherever on it", () => {
    over(control('<a href="/diary"><span data-inner>Diary</span></a>'));
    vi.advanceTimersByTime(ROUTE_REST_MS - 1);
    expect(diary.preloadAhead).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(shell.preloadAhead).toHaveBeenCalledTimes(1);
    expect(diary.preloadAhead).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing when the pointer only crosses the link", () => {
    over(control('<a href="/diary">Diary</a>'));
    vi.advanceTimersByTime(ROUTE_REST_MS - 1);
    over(document.body);
    vi.advanceTimersByTime(1_000);
    expect(diary.preloadAhead).not.toHaveBeenCalled();
  });

  it("moving about on one link does not start the wait again", () => {
    const inner = control('<a href="/diary">The <span data-inner>Diary</span></a>');
    over(inner);
    vi.advanceTimersByTime(ROUTE_REST_MS - 10);
    over(inner.closest("a") ?? inner);
    vi.advanceTimersByTime(10);
    expect(diary.preloadAhead).toHaveBeenCalledTimes(1);
  });

  it("asks when the keyboard arrives at the link and stays", () => {
    control('<a href="/hallkeeper/plan-1">Sheet</a>').dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    vi.advanceTimersByTime(ROUTE_REST_MS);
    expect(sheet.preloadAhead).toHaveBeenCalledTimes(1);
  });

  it.each(["mouse", "touch", "pen"])("asks at once when a %s press lands", (pointerType) => {
    down(control('<a href="/diary">Diary</a>'), pointerType);
    expect(diary.preloadAhead).toHaveBeenCalledTimes(1);
  });

  it("says which page a press opens, whatever its address names, and says nothing of one only reached for", () => {
    const desks = control('<button type="button" data-opens="/dashboard?view=proposals">Proposals</button>');
    over(desks);
    vi.advanceTimersByTime(ROUTE_REST_MS);
    expect(pressed).not.toHaveBeenCalled();
    down(desks);
    expect(pressed.mock.calls.map(([address]) => address.pathname + address.search)).toEqual(["/dashboard?view=proposals"]);
    down(control(`<a href="${window.location.pathname}${window.location.search}#enquire">Enquire</a>`));
    down(control('<a href="https://example.test/diary">Another site</a>'));
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("has ornaments stand still from a press on, and go on when no page has come", () => {
    const still = (): boolean => document.documentElement.matches("[data-pressed]");
    const link = control('<a href="/diary">Diary</a>');
    over(link);
    vi.advanceTimersByTime(ROUTE_REST_MS);
    expect(still()).toBe(false);
    down(link, "touch");
    expect(still()).toBe(true);
    // Pressed again meanwhile, they wait for this one.
    vi.advanceTimersByTime(STANDS_STILL_MS - 1);
    down(link, "touch");
    vi.advanceTimersByTime(STANDS_STILL_MS - 1);
    expect(still()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(still()).toBe(false);
  });

  it("serves a button that names the address it opens", () => {
    down(control('<button type="button" data-opens="/dashboard?view=proposals">Proposals</button>'));
    expect(desk.preloadAhead).toHaveBeenCalledTimes(1);
  });

  it("leaves a link that opens elsewhere, a download and a second button alone", () => {
    down(control('<a href="/diary" target="_blank">Diary in a new tab</a>'));
    down(control('<a href="/diary" download>Diary file</a>'));
    down(control('<a href="/diary">Diary</a>'), "mouse", 2);
    down(control("<button type=\"button\">Save</button>"));
    expect(diary.preloadAhead).not.toHaveBeenCalled();
  });

  it.each([
    ["Data Saver is on", { saveData: true, effectiveType: "4g" }],
    ["the line is slow", { effectiveType: "3g" }],
  ])("asks for nothing before the click when %s, and then for the code and the questions together", (_when, value) => {
    connection(value);
    const link = control('<a href="/diary">Diary</a>');
    over(link);
    link.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    vi.advanceTimersByTime(1_000);
    down(link, "touch");
    down(link, "mouse");
    expect(diary.preloadAhead).not.toHaveBeenCalled();
    expect(pressed).not.toHaveBeenCalled();
    click(link);
    expect(diary.preloadAhead).toHaveBeenCalledTimes(1);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("asks once for a press and its click, and at the click for a press made from the keyboard", () => {
    const link = control('<a href="/diary">Diary</a>');
    down(link);
    click(link);
    expect(pressed).toHaveBeenCalledTimes(1);
    // The next press is a new one.
    down(link);
    click(link);
    expect(pressed).toHaveBeenCalledTimes(2);
    click(link);
    expect(pressed).toHaveBeenCalledTimes(3);
  });

  // The sign-in form's scripts come from another company, which then knows the address of the visitor's device.
  it("tells the page's code of a press only when there is one: at a mouse's, and at a finger's click, not at its landing", () => {
    const link = control('<a href="/diary">Diary</a>');
    over(link);
    vi.advanceTimersByTime(ROUTE_REST_MS);
    down(link, "touch");
    expect(diary.preloadAhead.mock.calls).toEqual([[false], [false]]);
    click(link);
    expect(diary.preloadAhead).toHaveBeenLastCalledWith(true);
    diary.preloadAhead.mockClear();
    down(link, "mouse");
    expect(diary.preloadAhead.mock.calls).toEqual([[true]]);
  });

  it("asks a page's questions once for a finger that turns out to scroll, and from then on at the click for a while", () => {
    const link = control('<a href="/diary">Diary</a>');
    const other = control('<a href="/hallkeeper/today">Hallkeeper</a>');
    const flick = (target: Element): void => {
      down(target, "touch");
      target.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerType: "touch" }));
    };
    flick(link);
    expect(pressed).toHaveBeenCalledTimes(1);
    flick(other);
    flick(link);
    down(other, "touch");
    expect(pressed).toHaveBeenCalledTimes(1);
    // The code still comes at the landing, and the questions with the click.
    expect(today.preloadAhead).toHaveBeenCalledTimes(2);
    click(other);
    expect(pressed).toHaveBeenCalledTimes(2);
    // A mouse scrolls nothing by pressing.
    down(link, "mouse");
    expect(pressed).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(SCROLLING_MS);
    down(link, "touch");
    expect(pressed).toHaveBeenCalledTimes(4);
  });

  it("asks before the link's own handler leaves for the page", () => {
    const link = control('<a href="/diary">Diary</a>');
    link.addEventListener("click", () => { expect(pressed).toHaveBeenCalledTimes(1); });
    click(link);
    expect.assertions(1);
  });

  // What is called off at a departure must not be called off for a finger that only scrolls.
  it("tells of a departure at the click alone, after its press, whichever line it comes on", () => {
    const link = control('<a href="/diary">Diary</a>');
    over(link);
    vi.advanceTimersByTime(ROUTE_REST_MS);
    down(link, "touch");
    link.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerType: "touch" }));
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(departed).not.toHaveBeenCalled();
    click(link);
    expect(departed.mock.calls.map(([address]) => address.pathname)).toEqual(["/diary"]);
    expect(pressed.mock.invocationCallOrder.at(-1)).toBeLessThan(departed.mock.invocationCallOrder[0] ?? 0);
    // One that opens elsewhere, or a place on this page, leaves nothing.
    click(link, { ctrlKey: true });
    click(control(`<a href="${window.location.pathname}${window.location.search}#enquire">Enquire</a>`));
    expect(departed).toHaveBeenCalledTimes(1);
    connection({ effectiveType: "3g" });
    click(link);
    expect(departed).toHaveBeenCalledTimes(2);
  });

  it("leaves a press alone that opens the page in another tab", () => {
    const link = control('<a href="/diary">Diary</a>');
    link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0, ctrlKey: true }));
    click(link, { ctrlKey: true });
    click(link, { metaKey: true });
    expect(diary.preloadAhead).not.toHaveBeenCalled();
    expect(pressed).not.toHaveBeenCalled();
  });

  it("stops listening when it is taken away", () => {
    const link = control('<a href="/diary">Diary</a>');
    over(link);
    stop();
    vi.advanceTimersByTime(1_000);
    down(link);
    expect(diary.preloadAhead).not.toHaveBeenCalled();
  });
});

describe("bringCodeNow", () => {
  /** Whether what it answers has settled. */
  function settledNow(code: readonly AheadLoadable[]): () => Promise<boolean> {
    let settled = false;
    void bringCodeNow(code).then(() => { settled = true; });
    return async () => { await vi.advanceTimersByTimeAsync(0); return settled; };
  }

  it("asks for all of it together, and says when the last of it is here", async () => {
    let here: () => void = () => undefined;
    desk.preloadAhead.mockImplementationOnce(() => new Promise<void>((resolve) => { here = resolve; }));
    const settled = settledNow([desk, diary]);
    expect(desk.preloadAhead).toHaveBeenCalledTimes(1);
    expect(diary.preloadAhead).toHaveBeenCalledTimes(1);
    expect(await settled()).toBe(false);
    here();
    expect(await settled()).toBe(true);
  });

  it("holds nobody up for longer than a second", async () => {
    desk.preloadAhead.mockImplementationOnce(() => new Promise<void>(() => undefined));
    const settled = settledNow([desk]);
    await vi.advanceTimersByTimeAsync(CODE_FIRST_MS - 1);
    expect(await settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await settled()).toBe(true);
  });

  it.each([
    ["Data Saver is on", { saveData: true, effectiveType: "4g" }],
    ["the line is slow", { effectiveType: "3g" }],
  ])("asks for nothing when %s, and holds nobody up", async (_when, value) => {
    connection(value);
    expect(await settledNow([desk])()).toBe(true);
    expect(desk.preloadAhead).not.toHaveBeenCalled();
  });

  it("asks for nothing in a tab nobody is looking at", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      expect(await settledNow([desk])()).toBe(true);
      expect(desk.preloadAhead).not.toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
    }
  });
});

describe("useCodeWhenIdle", () => {
  const next: readonly AheadLoadable[] = [desk, diary];
  function Finished(): ReactElement {
    useCodeWhenIdle(next);
    return <p>Desk</p>;
  }
  /** Past the wait, and then the moment to spare that each page asks for. */
  async function settle(): Promise<void> {
    await act(async () => { await vi.advanceTimersByTimeAsync(ROUTE_IDLE_MS + 5_000); });
  }

  it("asks for each page's code in turn, once the page has been up a while", async () => {
    let arrived: () => void = () => undefined;
    desk.preloadAhead.mockImplementationOnce(() => new Promise<void>((resolve) => { arrived = resolve; }));
    render(<Finished />);
    await act(async () => { await vi.advanceTimersByTimeAsync(ROUTE_IDLE_MS - 1); });
    expect(desk.preloadAhead).not.toHaveBeenCalled();
    await settle();
    expect(desk.preloadAhead).toHaveBeenCalledTimes(1);
    expect(diary.preloadAhead).not.toHaveBeenCalled();
    arrived();
    await settle();
    expect(diary.preloadAhead).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Data Saver is on", { saveData: true, effectiveType: "4g" }],
    ["the line is slow", { effectiveType: "3g" }],
  ])("asks for nothing when %s", async (_when, value) => {
    connection(value);
    render(<Finished />);
    await settle();
    expect(desk.preloadAhead).not.toHaveBeenCalled();
  });

  it("asks for nothing once the page has gone", async () => {
    render(<Finished />).unmount();
    await settle();
    expect(desk.preloadAhead).not.toHaveBeenCalled();
  });

  it.each([
    ["before the wait is over", ROUTE_IDLE_MS - 1, 0],
    ["in the moment before the first is asked for", ROUTE_IDLE_MS + 1, 0],
    ["while the first is on its way", ROUTE_IDLE_MS + 5_000, 1],
  ])("asks for no more once a click has left for another page: %s", async (_when, after, asked) => {
    const stop = installRouteIntent(routes);
    let arrived: () => void = () => undefined;
    desk.preloadAhead.mockImplementationOnce(() => new Promise<void>((resolve) => { arrived = resolve; }));
    render(<Finished />);
    const link = document.createElement("a");
    link.href = "/plan?space=grand-hall";
    link.addEventListener("click", (event) => { event.preventDefault(); });
    document.body.append(link);
    await act(async () => { await vi.advanceTimersByTimeAsync(after); });
    link.click();
    expect(codeAheadSince(), "what comes from here on is the next page's own").toBe(Infinity);
    arrived();
    await settle();
    expect(desk.preloadAhead).toHaveBeenCalledTimes(asked);
    expect(diary.preloadAhead).not.toHaveBeenCalled();
    expect(codeAheadSince()).toBe(Infinity);
    stop();
  });

  // Back from the planner, which is a document of its own, the browser gives the page back as it was left. Back before
  // another page of the app has come, this one never left the screen.
  const shown = (persisted: boolean): Event => Object.assign(new Event("pageshow"), { persisted });
  it.each<[string, () => Event, boolean, number]>([
    ["given back by the browser begins its list again", () => shown(true), false, 2],
    ["shown for the first time does not", () => shown(false), false, 1],
    ["to which somebody comes back before the next has come begins its list again", () => new Event("popstate"), false, 2],
    ["that Back itself leaves does not", () => new Event("popstate"), true, 1],
  ])("a page %s", async (_what, event, leaves, asked) => {
    nextPageOnItsWay.mockReturnValue(leaves);
    const stop = installRouteIntent(routes);
    let arrived: () => void = () => undefined;
    desk.preloadAhead.mockImplementationOnce(() => new Promise<void>((resolve) => { arrived = resolve; }));
    render(<Finished />);
    const link = document.createElement("a");
    link.href = "/plan?space=grand-hall";
    link.addEventListener("click", (event) => { event.preventDefault(); });
    document.body.append(link);
    await settle();
    link.click();
    arrived();
    await settle();
    expect(diary.preloadAhead, "the click ended the list").not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(event()); });
    await settle();
    expect(desk.preloadAhead).toHaveBeenCalledTimes(asked);
    expect(diary.preloadAhead).toHaveBeenCalledTimes(asked - 1);
    expect(codeAheadSince() < Infinity).toBe(asked === 2);
    nextPageOnItsWay.mockReturnValue(false);
    stop();
  });

  it("begins again where the visitor goes on to while it stays on the screen", async () => {
    const stop = installRouteIntent(routes);
    function Standing({ place }: { readonly place: string }): ReactElement {
      useCodeWhenIdle(next, place);
      return <a href="/diary" onClick={(event) => { event.preventDefault(); }}>Diary</a>;
    }
    const page = render(<Standing place="desk" />);
    fireEvent.click(page.getByRole("link"));
    await settle();
    expect(desk.preloadAhead, "the click ended the list").not.toHaveBeenCalled();
    diary.preloadAhead.mockClear();
    page.rerender(<Standing place="diary" />);
    await settle();
    expect(desk.preloadAhead).toHaveBeenCalledTimes(1);
    expect(diary.preloadAhead).toHaveBeenCalledTimes(1);
    stop();
  });

  it("goes on after a finger that came down on a link only to scroll", async () => {
    const stop = installRouteIntent(routes);
    render(<Finished />);
    const link = document.createElement("a");
    link.href = "/plan?space=grand-hall";
    document.body.append(link);
    link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "touch" }));
    link.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerType: "touch" }));
    await settle();
    expect(desk.preloadAhead).toHaveBeenCalledTimes(1);
    expect(diary.preloadAhead).toHaveBeenCalledTimes(1);
    stop();
  });

  it("waits until a hidden tab is looked at", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    render(<Finished />);
    await settle();
    expect(desk.preloadAhead).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(desk.preloadAhead).toHaveBeenCalledTimes(1);
    visibility.mockRestore();
  });
});
