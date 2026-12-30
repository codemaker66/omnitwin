import { act, cleanup, render, screen } from "@testing-library/react";
import { lazy, Suspense, type ComponentType, type ReactElement } from "react";
import { createMemoryRouter, Navigate, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_LATE_MS, PAGE_SLOW_MS, PageOpening } from "../PageOpening.js";

type PageModule = { readonly default: ComponentType };

/** A page whose code comes when the test says so. */
function heldPage(title: string): { readonly page: ReactElement; readonly arrive: () => Promise<void> } {
  let give: (module: PageModule) => void = () => undefined;
  const Page = lazy(() => new Promise<PageModule>((resolve) => { give = resolve; }));
  return {
    page: <Suspense fallback={<p>fallback</p>}><Page /></Suspense>,
    arrive: () => act(async () => {
      give({ default: () => <h1>{title}</h1> });
      await vi.advanceTimersByTimeAsync(0);
    }),
  };
}

function open(next: ReactElement): ReturnType<typeof createMemoryRouter> {
  const router = createMemoryRouter([{
    element: <Frame />,
    children: [
      { path: "/", element: <Suspense fallback={<p>fallback</p>}><h1>Rooms</h1><input aria-label="Your name" /></Suspense> },
      { path: "/fresh", element: next },
      { path: "/plan", element: next },
    ],
  }]);
  function Frame(): ReactElement { return <><Outlet /><PageOpening router={router} /></>; }
  render(<RouterProvider router={router} />);
  return router;
}
/** Opens an old address, whose page leads on to the front door at once. The frame listens to the same router, or to `other`. */
function openOldAddress(other?: ReturnType<typeof createMemoryRouter>): void {
  const router = createMemoryRouter([{
    element: <Frame />,
    children: [
      { path: "/landing", element: <Navigate to="/" replace /> },
      { path: "/", element: <h1>Rooms</h1> },
    ],
  }], { initialEntries: ["/landing"] });
  function Frame(): ReactElement { return <><Outlet /><PageOpening router={other ?? router} /></>; }
  render(<RouterProvider router={router} />);
}
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const server = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 200 })));
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("fetch", server); });
afterEach(() => { cleanup(); server.mockClear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("PageOpening", () => {
  it("says that a page is on its way once it is late, over the page in use, and goes when it comes", async () => {
    const next = heldPage("About");
    const router = open(next.page);
    await act(async () => { await router.navigate("/fresh"); });
    // React holds the page in use: without a word, the press looks lost.
    expect(screen.getByRole("heading", { name: "Rooms" })).toBeTruthy();
    await pass(PAGE_LATE_MS - 1);
    expect(screen.queryByRole("status")).toBeNull();
    await pass(1);
    expect(screen.getByRole("status").textContent).toBe("Opening the page…");
    expect(screen.getByRole("heading", { name: "Rooms" })).toBeTruthy();
    await next.arrive();
    expect(screen.getByRole("heading", { name: "About" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says nothing for a page that comes in time, nor for the same page's own address", async () => {
    const next = heldPage("About");
    const router = open(next.page);
    await act(async () => { await router.navigate("/fresh"); });
    await pass(PAGE_LATE_MS / 2);
    await next.arrive();
    await pass(PAGE_LATE_MS * 2);
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => { await router.navigate("/fresh?enquire=wedding"); });
    await pass(PAGE_LATE_MS * 2);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stops when the person goes back before the page has come", async () => {
    const router = open(heldPage("About").page);
    await act(async () => { await router.navigate("/fresh"); });
    await pass(PAGE_LATE_MS);
    expect(screen.getByRole("status")).toBeTruthy();
    await act(async () => { await router.navigate(-1); });
    await pass(PAGE_LATE_MS * 2);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("heading", { name: "Rooms" })).toBeTruthy();
  });

  // The device goes from one network to another while a page's file is under way: it neither comes nor fails.
  // The times stand here in figures: read from the code, a try taken out there would not be missed here.
  it("tries the line three times and then offers to load the page whole when its code neither comes nor fails", async () => {
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => undefined);
    const next = heldPage("About");
    const router = open(next.page);
    await act(async () => { await router.navigate("/fresh"); });
    let waited = 0;
    for (const [ms, tries] of [[1_999, 0], [2_000, 1], [11_999, 1], [12_000, 2], [23_999, 2], [24_000, 3], [24_999, 3]] as const) {
      await pass(ms - waited);
      waited = ms;
      expect(server, `after ${String(ms)} ms`).toHaveBeenCalledTimes(tries);
    }
    expect(server).toHaveBeenLastCalledWith(window.location.pathname, { method: "HEAD", cache: "no-store" });
    expect(screen.getByRole("status").textContent).toBe("Opening the page…");
    expect(screen.queryByRole("button")).toBeNull();
    await pass(1);
    expect(screen.getByRole("status").textContent).toBe("This is taking longer than usual.");
    expect(reload).not.toHaveBeenCalled();
    act(() => { screen.getByRole("button", { name: "Try again" }).click(); });
    // Firefox gives up a dead line only for a load past its own store.
    expect(reload).toHaveBeenCalledExactlyOnceWith(true);
    // It may still come, and then the offer goes.
    await next.arrive();
    expect(screen.getByRole("heading", { name: "About" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  // Every test that opens a page through the app's own router can meet this question: its first page takes two seconds
  // on a machine with too much to do. None of them knows of it, and a request nobody has prepared for fails a test.
  it("gets an answer from the set-up of all tests, so that no other has to know of the question", async () => {
    vi.unstubAllGlobals();
    const asked = vi.spyOn(globalThis, "fetch");
    const router = open(heldPage("About").page);
    await act(async () => { await router.navigate("/fresh"); });
    await pass(2_000);
    expect(asked.mock.settledResults).toMatchObject([{ type: "fulfilled", value: { status: 200 } }]);
  });

  it("asks nothing for a page that has come, nor for one the person has turned back from", async () => {
    const next = heldPage("About");
    const router = open(next.page);
    await act(async () => { await router.navigate("/fresh"); });
    await next.arrive();
    await pass(PAGE_SLOW_MS);
    await act(async () => { await router.navigate(-1); });
    await pass(PAGE_SLOW_MS);
    expect(server).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  // A page's own effects run before those of what stands after it, so an old address has led on before the frame
  // begins to listen. "Opening the page…" then stood for good over a page that was there.
  it("waits for nothing when the first page leads on before the frame listens", async () => {
    openOldAddress();
    await pass(PAGE_SLOW_MS);
    expect(screen.getByRole("heading", { name: "Rooms" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(server).not.toHaveBeenCalled();
  });

  // The tests of the app's whole route table draw it in a router of their own, and the frame hears nothing of its moves.
  // It took a move there for a page that never came: on a slow machine it tried the line, which no such test allows.
  it("waits for nothing when it is another router that moved on", async () => {
    openOldAddress(createMemoryRouter([{ path: "/", element: null }]));
    await pass(PAGE_SLOW_MS);
    expect(screen.getByRole("heading", { name: "Rooms" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(server).not.toHaveBeenCalled();
  });

  it("leaves the planner to its own arrival", async () => {
    const router = open(heldPage("Planner").page);
    await act(async () => { await router.navigate("/plan"); });
    await pass(PAGE_LATE_MS * 2);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
