import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RouterProvider } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// What stands around every page (router.tsx, AppFrame), in the app's own router
// and over the browser's own history. Each piece has tests of its own, and they
// all pass with the piece left out of the frame, or with a link that loads the
// app again instead of moving inside it.
// ---------------------------------------------------------------------------

/** The legal pages' code comes when a test says so. */
const legal = vi.hoisted(() => {
  let come: () => void = () => undefined;
  const code = new Promise<void>((resolve) => { come = resolve; });
  return { code, come };
});
vi.mock("../pages/LegalPage.js", async (importOriginal) => {
  await legal.code;
  return importOriginal<typeof import("../pages/LegalPage.js")>();
});

// The first render transforms each lazy page's module graph on demand.
const FIRST_RENDER = { timeout: 15_000 } as const;

let app: typeof import("../router.js").router;
beforeAll(async () => { app = (await import("../router.js")).router; });
afterAll(() => { app.dispose(); });

/** Where the window is on the page. */
let at = 0;
function goTo(...args: unknown[]): void {
  const [to] = args;
  at = Number(typeof to === "object" && to !== null && "top" in to ? to.top : args[1]);
  vi.stubGlobal("scrollY", at);
}
/** A page awaited for two seconds has the line tried (PageOpening.tsx), and a busy machine can need them here.
 *  Any other request is still refused (test/vitest-setup.ts). */
const refused = globalThis.fetch;
const line: typeof fetch = (input, init) =>
  init?.method === "HEAD" ? Promise.resolve(new Response(null, { status: 200 })) : refused(input, init);
beforeEach(() => {
  goTo(0, 0);
  vi.spyOn(window, "scrollTo").mockImplementation(goTo);
  vi.stubGlobal("fetch", line);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const HEADINGS = { "/": "Grand Hall", "/fresh": /lit for/u, "/terms": "Terms of Service" } as const;
async function show(address: keyof typeof HEADINGS): Promise<void> {
  await act(async () => { await app.navigate(address); });
  render(<RouterProvider router={app} />);
  await screen.findByRole("heading", { name: HEADINGS[address], level: 1 }, FIRST_RENDER);
}
function link(address: string): HTMLAnchorElement {
  const found = document.querySelector<HTMLAnchorElement>(`a[href="${address}"]`);
  if (found === null) throw new Error(`no link to ${address}`);
  return found;
}

describe("a move from one page to the next", () => {
  it("says that the next page is on its way, opens it at its top and says its title, and goes back to the page as it was left", async () => {
    await show("/");
    const email = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>("Your email");
    fireEvent.change(email(), { target: { value: "ailsa@example.test" } });
    goTo(0, 2_400);

    fireEvent.click(link("/terms"));
    expect((await screen.findByText("Opening the page…")).isConnected).toBe(true);
    expect(email().value).toBe("ailsa@example.test");
    await act(async () => { legal.come(); await legal.code; });
    await screen.findByRole("heading", { name: HEADINGS["/terms"], level: 1 }, FIRST_RENDER);
    expect(screen.queryByText("Opening the page…")).toBeNull();
    expect(at).toBe(0);
    expect(document.title).toContain("Terms");
    await waitFor(() => { expect(document.querySelector(".vv-new-page-title")?.textContent).toBe(document.title); });

    act(() => { window.history.back(); });
    await screen.findByRole("heading", { name: HEADINGS["/"], level: 1 }, FIRST_RENDER);
    expect(email().value).toBe("ailsa@example.test");
    expect(at).toBe(2_400);
  });

  it("comes up at once to a place far down the same page, and glides the last of the way", async () => {
    const jump = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
    await show("/");
    const form = document.getElementById("enquire");
    expect(form).not.toBeNull();
    vi.spyOn(form ?? document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 4_000, 800, 900));
    fireEvent.click(link("#enquire"));
    await waitFor(() => { expect(jump).toHaveBeenCalledTimes(1); });
  });
});

// A link that is a plain <a> loads the whole app again, which is most of a second on a phone. The planner and a
// room's own page are loaded whole on purpose (lib/planner-intent.ts; the scan in 3D).
describe("a public page's links to the app's other pages", () => {
  it.each([
    ["/", ["/fresh", "/login", "/privacy", "/terms", "/accessibility"]],
    ["/fresh", ["/", "/login", "/privacy", "/terms", "/accessibility"]],
    ["/terms", ["/", "/privacy", "/accessibility"]],
  ] as const)("on %s all open inside it", async (address, main) => {
    legal.come();
    await show(address);
    const navigate = vi.spyOn(app, "navigate").mockResolvedValue(undefined);
    const links = [...document.querySelectorAll<HTMLAnchorElement>("a[href^='/']:not([target])")]
      .filter(({ pathname }) => pathname !== "/plan" && !pathname.startsWith("/room/"));
    expect(links.map((one) => one.getAttribute("href"))).toEqual(expect.arrayContaining([...main]));
    for (const one of links) {
      navigate.mockClear();
      const href = one.getAttribute("href");
      // The app takes the press, and the browser is left nothing to load.
      expect(fireEvent.click(one), String(href)).toBe(false);
      expect(navigate, String(href)).toHaveBeenCalledTimes(1);
    }
  });
});
