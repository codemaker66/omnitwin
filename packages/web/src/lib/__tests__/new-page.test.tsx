import { act, cleanup, render, screen } from "@testing-library/react";
import { useEffect, useLayoutEffect, useRef, type ReactElement } from "react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NewPageTitle, NewPageTop } from "../new-page.js";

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

let scroll: MockInstance<typeof window.scrollTo>;
function open(address = "/"): ReturnType<typeof createMemoryRouter> {
  const router = createMemoryRouter([{
    element: <><NewPageTop /><Outlet /><NewPageTitle /></>,
    children: [
      { path: "/", element: <Titled title="Rooms" /> },
      { path: "/fresh", element: <Titled title="About the hall" /> },
      { path: "/dashboard", element: <Titled title="Desk" takesFocus /> },
      { path: "/untitled", element: <p>Opening…</p> },
      { path: "/board", element: <ScrollsToToday /> },
    ],
  }], { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  return router;
}
const said = (): string => document.querySelector("[aria-live]")?.textContent ?? "";

beforeEach(() => { scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined); });
afterEach(() => { cleanup(); scroll.mockRestore(); document.title = ""; });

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

  it("leaves going back to the browser, which returns to where the person was", async () => {
    const router = open();
    await act(async () => { await router.navigate("/fresh"); });
    scroll.mockClear();
    await act(async () => { await router.navigate(-1); });
    expect(await screen.findByRole("heading", { name: "Rooms" })).toBeTruthy();
    expect(scroll).not.toHaveBeenCalled();
    expect(said()).toBe("Rooms");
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
