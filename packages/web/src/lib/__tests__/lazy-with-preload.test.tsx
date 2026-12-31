import { Component, Suspense, type ReactElement, type ReactNode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isChunkLoadError } from "../../route-error-boundary.js";
import { lazyWithPreload } from "../lazy-with-preload.js";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function Page(): ReactElement {
  return <h1>Loaded page</h1>;
}

class Boundary extends Component<{ readonly children: ReactNode }, { readonly error: Error | null }> {
  override state: { readonly error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error): { readonly error: Error } {
    return { error };
  }
  override render(): ReactNode {
    return this.state.error === null ? this.props.children : <p role="alert">{this.state.error.message}</p>;
  }
}

function show(node: ReactElement): void {
  render(<Boundary><Suspense fallback={<p>Opening…</p>}>{node}</Suspense></Boundary>);
}

/** A stylesheet as Vite asks for it with a page's code. The test says what becomes of it. */
function stylesheet(): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.setAttribute("crossorigin", "");
  document.head.append(link);
  return link;
}
const inTheDocument = (): readonly HTMLLinkElement[] => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')];
const aMoment = (): Promise<void> => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
async function becomes(link: HTMLLinkElement | undefined, what: "load" | "error"): Promise<void> {
  if (link === undefined) throw new Error("No such stylesheet in the document");
  link.dispatchEvent(new Event(what));
  await aMoment();
}

afterEach(() => {
  cleanup();
  for (const link of inTheDocument()) link.remove();
});

describe("lazyWithPreload", () => {
  it("starts the import on preload and renders from that same import", async () => {
    const module = deferred<{ default: () => ReactElement }>();
    const load = vi.fn(() => module.promise);
    const LazyPage = lazyWithPreload(load);

    LazyPage.preload();
    LazyPage.preload();
    expect(load).toHaveBeenCalledTimes(1);

    show(<LazyPage />);
    expect(screen.getByText("Opening…")).toBeTruthy();
    await act(async () => { module.resolve({ default: Page }); await module.promise; });
    expect(await screen.findByRole("heading", { name: "Loaded page" })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("draws a page whose code is already here at once, through every layer, with no waiting line in between", async () => {
    // React waits up to half a second before it replaces one waiting line with another, so a page behind three
    // layers of ready code (sign-in, the staff frame, the page) used to open that much late.
    const [Provider, Frame, Inner] = [
      lazyWithPreload(() => Promise.resolve({ default: ({ children }: { readonly children: ReactNode }) => <div>{children}</div> })),
      lazyWithPreload(() => Promise.resolve({ default: ({ children }: { readonly children: ReactNode }) => <main>{children}</main> })),
      lazyWithPreload(() => Promise.resolve({ default: Page })),
    ];
    for (const layer of [Provider, Frame, Inner]) await layer.preloadAhead();
    const waited = vi.fn();
    function Waiting(): ReactElement { waited(); return <p>Opening…</p>; }
    render(
      <Suspense fallback={<Waiting />}>
        <Provider><Suspense fallback={<Waiting />}><Frame><Suspense fallback={<Waiting />}><Inner /></Suspense></Frame></Suspense></Provider>
      </Suspense>,
    );
    expect(screen.getByRole("heading", { name: "Loaded page" })).toBeTruthy();
    expect(waited).not.toHaveBeenCalled();
  });

  it("does not render the component when only preloaded", async () => {
    const rendered = vi.fn();
    const LazyPage = lazyWithPreload(() => Promise.resolve({ default: () => { rendered(); return <h1>Loaded page</h1>; } }));
    LazyPage.preload();
    await act(async () => { await Promise.resolve(); });
    expect(rendered).not.toHaveBeenCalled();
  });

  it("keeps a failed preload silent and lets the render-time import try again", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const load = vi.fn<() => Promise<{ default: () => ReactElement }>>()
        .mockRejectedValueOnce(new Error("offline during the account check"))
        .mockResolvedValueOnce({ default: Page });
      const LazyPage = lazyWithPreload(load);

      LazyPage.preload();
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      expect(load).toHaveBeenCalledTimes(1);

      show(<LazyPage />);
      expect(await screen.findByRole("heading", { name: "Loaded page" })).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(load).toHaveBeenCalledTimes(2);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("reports an import that fails while rendering through the error boundary, as lazy() does", async () => {
    const failure = new Error("Failed to fetch dynamically imported module");
    const LazyPage = lazyWithPreload(() => Promise.reject(failure));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      show(<LazyPage />);
      expect((await screen.findByRole("alert")).textContent).toBe(failure.message);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("shares an in-flight preload's failure with the render that awaited it", async () => {
    const module = deferred<{ default: () => ReactElement }>();
    const load = vi.fn(() => module.promise);
    const LazyPage = lazyWithPreload(load);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      LazyPage.preload();
      show(<LazyPage />);
      await act(async () => { module.reject(new Error("chunk unavailable")); await module.promise.catch(() => undefined); });
      expect((await screen.findByRole("alert")).textContent).toBe("chunk unavailable");
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("never throws from preload, even when the loader throws synchronously", () => {
    const LazyPage = lazyWithPreload<() => ReactElement>(() => { throw new Error("no loader"); });
    expect(() => { LazyPage.preload(); }).not.toThrow();
  });
});

describe("preloadAhead", () => {
  it("shares one import with whatever asks next, and asks only once", async () => {
    const load = vi.fn(() => Promise.resolve({ default: Page }));
    const LazyPage = lazyWithPreload(load);
    await LazyPage.preloadAhead();
    await LazyPage.preloadAhead();
    LazyPage.preload();
    show(<LazyPage />);
    expect(await screen.findByRole("heading", { name: "Loaded page" })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("tells a second asker, too, only once the code is here", async () => {
    const module = deferred<{ default: () => ReactElement }>();
    const LazyPage = lazyWithPreload(() => module.promise);
    void LazyPage.preloadAhead();
    const second = vi.fn();
    void LazyPage.preloadAhead().then(second);
    await aMoment();
    expect(second).not.toHaveBeenCalled();
    module.resolve({ default: Page });
    await aMoment();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("settles without a word when the code will not come, and the page asks again", async () => {
    const load = vi.fn<() => Promise<{ default: () => ReactElement }>>()
      .mockRejectedValueOnce(new Error("Failed to fetch dynamically imported module: /assets/Page.js"))
      .mockResolvedValueOnce({ default: Page });
    const LazyPage = lazyWithPreload(load);
    await expect(LazyPage.preloadAhead()).resolves.toBeUndefined();
    await aMoment();
    show(<LazyPage />);
    expect(await screen.findByRole("heading", { name: "Loaded page" })).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("never rejects, even when the loader throws synchronously", async () => {
    const LazyPage = lazyWithPreload<() => ReactElement>(() => { throw new Error("no loader"); });
    await expect(LazyPage.preloadAhead()).resolves.toBeUndefined();
  });
});

// Vite asks for a stylesheet once in the life of the document. The next page
// that shares it is told neither that it failed nor that it is still on its
// way, and opened bare.
describe("a page's stylesheets", () => {
  /** A page whose code brings a stylesheet with it the first time, as Vite's preload does. */
  function pageWithStylesheet(): ReturnType<typeof lazyWithPreload<() => ReactElement>> {
    let asked = false;
    return lazyWithPreload(async () => {
      if (!asked) {
        asked = true;
        const link = stylesheet();
        await new Promise<void>((resolve, reject) => {
          link.addEventListener("load", () => { resolve(); });
          link.addEventListener("error", () => { reject(new Error("Unable to preload CSS for /assets/shared.css")); });
        });
      }
      return { default: Page };
    });
  }
  const opening = (): boolean => screen.queryByText("Opening…") !== null;

  it.each([
    ["the page it failed for", true],
    ["another page that shares it", false],
  ])("asks again for one that failed while it loaded ahead, and opens %s with it", async (_whose, itself) => {
    const Ahead = pageWithStylesheet();
    const early = Ahead.preloadAhead();
    const [first] = inTheDocument();
    await becomes(first, "error");
    await early;
    const Opened = itself ? Ahead : lazyWithPreload(() => Promise.resolve({ default: Page }));
    show(<Opened />);
    await aMoment();
    expect(opening(), "it waits for the stylesheet").toBe(true);
    const again = inTheDocument();
    expect(again).toHaveLength(1);
    expect(again[0]).not.toBe(first);
    await becomes(again[0], "load");
    expect(screen.getByRole("heading", { name: "Loaded page" })).toBeTruthy();
  });

  it("hands a second failure to the route's boundary, which loads the page whole", async () => {
    const early = pageWithStylesheet();
    void early.preloadAhead();
    await becomes(inTheDocument()[0], "error");
    const Opened = lazyWithPreload(() => Promise.resolve({ default: Page }));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      show(<Opened />);
      await aMoment();
      await becomes(inTheDocument()[0], "error");
      expect(isChunkLoadError(new Error(screen.getByRole("alert").textContent ?? ""))).toBe(true);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("waits for one that another page asked for and that is still on its way, also while it loads ahead", async () => {
    void pageWithStylesheet().preloadAhead();
    const Opened = lazyWithPreload(() => Promise.resolve({ default: Page }));
    const early = vi.fn();
    void Opened.preloadAhead().then(early);
    show(<Opened />);
    await aMoment();
    expect(opening()).toBe(true);
    expect(early).not.toHaveBeenCalled();
    await becomes(inTheDocument()[0], "load");
    expect(screen.getByRole("heading", { name: "Loaded page" })).toBeTruthy();
    expect(early).toHaveBeenCalledTimes(1);
  });

  it("does not wait for one that another page asks for after it", async () => {
    const module = deferred<{ default: () => ReactElement }>();
    const Opened = lazyWithPreload(() => module.promise);
    void Opened.preloadAhead();
    void pageWithStylesheet().preloadAhead();
    show(<Opened />);
    module.resolve({ default: Page });
    await aMoment();
    expect(inTheDocument()).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Loaded page" })).toBeTruthy();
  });

  it("waits for one that was asked for while the page still had something else to do first", async () => {
    const drawn = deferred<undefined>();
    const Opened = lazyWithPreload(() => Promise.resolve({ default: Page }), () => drawn.promise);
    void Opened.preloadAhead();
    void pageWithStylesheet().preloadAhead();
    show(<Opened />);
    drawn.resolve(undefined);
    await aMoment();
    expect(opening()).toBe(true);
    await becomes(inTheDocument()[0], "load");
    expect(screen.getByRole("heading", { name: "Loaded page" })).toBeTruthy();
  });

  it("waits for the second try of one that failed while the page's own code was coming", async () => {
    void pageWithStylesheet().preloadAhead();
    const module = deferred<{ default: () => ReactElement }>();
    const Opened = lazyWithPreload(() => module.promise);
    void Opened.preloadAhead();
    const [first] = inTheDocument();
    await becomes(first, "error");
    // A third page asks for it again, by a link of its own.
    void lazyWithPreload(() => Promise.resolve({ default: Page })).preloadAhead();
    await aMoment();
    expect(inTheDocument()[0]).not.toBe(first);
    show(<Opened />);
    module.resolve({ default: Page });
    await aMoment();
    expect(opening()).toBe(true);
    await becomes(inTheDocument()[0], "load");
    expect(screen.getByRole("heading", { name: "Loaded page" })).toBeTruthy();
  });

  it("draws a page that is ready at once, whatever is on its way for another, and never waits for a typeface", async () => {
    // The typefaces' links carry no crossorigin (router.tsx): a page is read in the reserve face until they come.
    stylesheet().removeAttribute("crossorigin");
    const Ready = lazyWithPreload(() => Promise.resolve({ default: Page }));
    await Ready.preloadAhead();
    void pageWithStylesheet().preloadAhead();
    show(<Ready />);
    expect(screen.getByRole("heading", { name: "Loaded page" })).toBeTruthy();
  });

  it("asks nothing again of those that index.html brought", async () => {
    const own = stylesheet();
    vi.resetModules();
    const { pageStylesInPlace, pageStylesNamed, watchPageStyles } = await import("../page-styles.js");
    watchPageStyles();
    await expect(pageStylesInPlace(pageStylesNamed())).resolves.toBeUndefined();
    expect(inTheDocument()).toEqual([own]);
  });
});
