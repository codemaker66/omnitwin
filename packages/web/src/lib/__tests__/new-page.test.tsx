import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useLayoutEffect, useRef, type ReactElement } from "react";
import { createBrowserRouter, createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NewPageTitle, NewPageTop, nobodyIsLeaving, STILL_LEAVING_MS } from "../new-page.js";
import { useHashTarget } from "../use-hash-target.js";

function Titled({ title, takesFocus = false }: { readonly title: string; readonly takesFocus?: boolean }): ReactElement {
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    document.title = title;
    if (takesFocus) main.current?.focus();
  }, [takesFocus, title]);
  return <main ref={main} tabIndex={-1}><h1>{title}</h1></main>;
}

/** A board that opens at the card it was asked for. */
function ScrollsToToday(): ReactElement {
  useLayoutEffect(() => { window.scrollTo(0, 640); }, []);
  return <h1>Today</h1>;
}

/** The about page: an address may name its form. */
function About(): ReactElement {
  useHashTarget();
  return <Titled title="About the hall" />;
}

/** How far the page now drawn can be scrolled, and where the window is. */
let length = 5_000;
let at = 0;
function goTo(...args: unknown[]): void {
  const [to] = args;
  const top = typeof to === "object" && to !== null && "top" in to ? to.top : args[1];
  at = Math.max(0, Math.min(Number(top), length));
  vi.stubGlobal("scrollY", at);
}
const aFrame = (): Promise<void> => new Promise((resolve) => { requestAnimationFrame(() => { resolve(); }); });

let scroll: MockInstance<typeof window.scrollTo>;
function open(address = "/"): ReturnType<typeof createMemoryRouter> {
  const router: ReturnType<typeof createMemoryRouter> = createMemoryRouter([{
    element: <Frame />,
    children: [
      { path: "/", element: <Titled title="Rooms" /> },
      { path: "/fresh", element: <About /> },
      { path: "/dashboard", element: <Titled title="Desk" takesFocus /> },
      { path: "/untitled", element: <p>Opening…</p> },
      { path: "/board", element: <ScrollsToToday /> },
    ],
  }], { initialEntries: [address] });
  function Frame(): ReactElement { return <><NewPageTop router={router} /><Outlet /><NewPageTitle /></>; }
  render(<RouterProvider router={router} />);
  return router;
}
const said = (): string => document.querySelector("[aria-live]")?.textContent ?? "";

beforeEach(() => {
  length = 5_000;
  goTo(0, 0);
  scroll = vi.spyOn(window, "scrollTo").mockImplementation(goTo);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.title = ""; });

describe("what a page still wants for itself", () => {
  afterEach(() => { vi.useRealTimers(); window.history.replaceState(null, "", "/"); });

  it.each([
    ["it has come", "/fresh"],
    ["they have come back before it was here", "/"],
  ])("waits while somebody's next page is on its way, until %s, and looks no longer", async (_until, stands) => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/");
    const router = createBrowserRouter([{ path: "*", element: <Frame /> }]);
    function Frame(): ReactElement { return <NewPageTop router={router} />; }
    render(<RouterProvider router={router} />);
    const its = vi.fn();
    void nobodyIsLeaving().then(its);
    await vi.advanceTimersByTimeAsync(0);
    expect(its).toHaveBeenCalledTimes(1);

    // The address names the next page from the press on.
    window.history.replaceState(null, "", "/fresh");
    void nobodyIsLeaving().then(its);
    await vi.advanceTimersByTimeAsync(20 * STILL_LEAVING_MS);
    expect(its).toHaveBeenCalledTimes(1);
    await act(async () => { await router.navigate(stands); });
    await vi.advanceTimersByTimeAsync(STILL_LEAVING_MS);
    expect(its).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    router.dispose();
  });
});

describe("a page opened inside the app", () => {
  it("opens at its top, and its title is said", async () => {
    const router = open();
    expect(scroll).not.toHaveBeenCalled();
    expect(said()).toBe("");
    await act(async () => { await router.navigate("/fresh"); });
    expect(screen.getByRole("heading", { name: "About the hall" })).toBeTruthy();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ top: 0, left: 0, behavior: "instant" });
    expect(said()).toBe("About the hall");
  });

  it("lets a page that opens part-way down by its own choice have the last word", async () => {
    const router = open();
    await act(async () => { await router.navigate("/board"); });
    expect(scroll.mock.calls.at(-1)).toEqual([0, 640]);
  });

  it("stays where it is for the same page's own address, and for an address that names a target", async () => {
    const router = open("/dashboard");
    await act(async () => { await router.navigate("/dashboard?view=proposals"); });
    await act(async () => { await router.navigate("/#enquire"); });
    expect(scroll).not.toHaveBeenCalled();
  });

  it("is known by its own address: the one the document named goes with the page it was for", async () => {
    const named = document.createElement("link");
    named.rel = "canonical";
    named.href = "https://venviewer.com/";
    document.head.append(named);
    const router = open();
    await act(async () => { await router.navigate("/?room=saloon"); });
    expect(named.isConnected).toBe(true);
    await act(async () => { await router.navigate("/fresh"); });
    expect(named.isConnected).toBe(false);
  });

  it("says nothing over a page that has taken the focus, and never the old page's title for a new one", async () => {
    const router = open();
    await act(async () => { await router.navigate("/dashboard"); });
    expect(said()).toBe("");
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { await router.navigate("/untitled"); });
    expect(said()).toBe("");
  });
});

// The browser puts the scroll back as Back is pressed. The page that is being
// left is still the one on the screen then, and it may be one window high.
describe("a page returned to inside the app", () => {
  it("stands where the person was on it, on the way back and forward again", async () => {
    const router = open();
    goTo(0, 2_400);
    await act(async () => { await router.navigate("/fresh"); });
    expect(at).toBe(0);
    goTo(0, 900);
    await act(async () => { await router.navigate(-1); });
    expect(screen.getByRole("heading", { name: "Rooms" })).toBeTruthy();
    expect(at).toBe(2_400);
    expect(said()).toBe("Rooms");
    await aFrame();
    await act(async () => { await router.navigate(1); });
    expect(at).toBe(900);
    // A new visit to the same page is a new page.
    await act(async () => { await router.navigate("/"); });
    expect(at).toBe(0);
  });

  it("does not go to the form that its address names, once the person has been elsewhere on it", async () => {
    const glide = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => undefined);
    const router = open("/fresh#enquire");
    goTo(0, 300);
    window.location.hash = "#enquire";
    document.body.id = "enquire";
    try {
      await act(async () => { await router.navigate("/"); });
      await act(async () => { await router.navigate(-1); await aFrame(); });
      expect(screen.getByRole("heading", { name: "About the hall" })).toBeTruthy();
      expect(at).toBe(300);
      expect(glide).not.toHaveBeenCalled();
      // A link to the form still leads to it.
      await act(async () => { await router.navigate("/"); });
      await act(async () => { await router.navigate("/fresh#enquire"); await aFrame(); });
      expect(glide).toHaveBeenCalledTimes(1);
    } finally {
      window.location.hash = "";
      document.body.removeAttribute("id");
    }
  });

  it("goes to the place as soon as a desk that fills by and by is long enough for it", async () => {
    const router = open("/dashboard");
    goTo(0, 2_400);
    await act(async () => { await router.navigate("/"); });
    length = 0;
    await act(async () => { await router.navigate(-1); });
    expect(at).toBe(0);
    length = 1_000;
    await aFrame();
    expect(at).toBe(1_000);
    // Left again before it was all there: the place is still the one to return to.
    await act(async () => { await router.navigate("/"); });
    length = 5_000;
    await act(async () => { await router.navigate(-1); });
    expect(at).toBe(2_400);
    await aFrame();
    await aFrame();
    scroll.mockClear();
    await aFrame();
    expect(scroll).not.toHaveBeenCalled();
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown"])("leaves a desk that is still filling to the person from their first %s", async (move) => {
    const router = open("/dashboard");
    goTo(0, 2_400);
    await act(async () => { await router.navigate("/"); });
    length = 0;
    await act(async () => { await router.navigate(-1); });
    fireEvent(window, new Event(move));
    length = 5_000;
    await aFrame();
    await aFrame();
    expect(at).toBe(0);
  });

  it("keeps the place through a filter chosen on the page, and through a slow page asked for meanwhile", async () => {
    const router = open("/dashboard");
    goTo(0, 700);
    await act(async () => { await router.navigate("/dashboard?view=proposals", { replace: true }); });
    await act(async () => { await router.navigate("/board"); });
    expect(at).toBe(640);
    await act(async () => { await router.navigate(-1); });
    expect(at).toBe(700);
    await aFrame();
    // And over a page's own way of opening: that is for a first look.
    await act(async () => { await router.navigate(1); });
    await aFrame();
    expect(at).toBe(640);
    goTo(0, 1_200);
    await act(async () => { await router.navigate("/"); });
    await act(async () => { await router.navigate(-1); });
    await aFrame();
    expect(at).toBe(1_200);
  });

  it("leaves a page that this document has not seen before to the browser", async () => {
    const router = createMemoryRouter([
      { path: "/", element: <><NewPageTop router={{ get state() { return router.state; }, subscribe: (hear) => router.subscribe(hear) }} /><h1>Rooms</h1></> },
    ], { initialEntries: ["/"] });
    render(<RouterProvider router={router} />);
    await aFrame();
    expect(scroll).not.toHaveBeenCalled();
  });
});
