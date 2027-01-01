import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecoveryScreen } from "../error-boundary.js";
import { CHUNK_RELOAD_GUARD_KEY } from "../route-error-boundary.js";

// ---------------------------------------------------------------------------
// A page whose own files will not load, or do not come, before the app runs (T-1066).
//
// route-error-boundary.tsx answers for a page's parts, but it is itself a part of the app. When the app's first script,
// or a piece it cannot start without, did not arrive, every browser stayed on "Opening Venviewer…" for good: the words
// for that moment stood in an attribute of the script's tag, which the build writes anew. And Safari keeps a file that
// was asked for ahead and broke off half way, and hands the broken one to the page after the reload too.
//
// The first script in index.html answers for both, for a file that simply never comes, and for one that the browser has
// kept as missing (T-1083). These cases run that script itself, out of index.html, with the parts of the browser it uses
// given to it by name.
// ---------------------------------------------------------------------------

const HTML = readFileSync(path.resolve("index.html"), "utf8");
const SCRIPT = /<script>([\s\S]*?)<\/script>/u.exec(HTML)?.[1] ?? "";
const APPLE = "Apple Computer, Inc.";

/** Stands for the window: it hears what the script listens for and holds the page's files. It is in no document, so
 *  nothing here is really fetched. */
let page: HTMLElement;
const reload = vi.fn<(pastTheCache?: boolean) => void>();
const stopWaiting = vi.fn<() => void>();
/** The network, as the script's questions meet it: answered by default. */
const network = vi.fn<typeof fetch>();
/** What the browser has kept: the status it would answer with for a file's address. Nothing, unless a case says so. */
const kept = new Map<string, number>();
/** The browser's own way of asking. A look into its store asks nobody, and fails where nothing is kept. */
const ask: typeof fetch = (address, init) => {
  if (init?.cache !== "only-if-cached") return network(address, init);
  const status = typeof address === "string" && init.mode === "same-origin" ? kept.get(address) : undefined;
  return status === undefined ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(new Response(null, { status }));
};
/** The script's timers, ended with each case: it watches for 25 seconds, and no case may hear from the one before. */
const timers: ReturnType<typeof setTimeout>[] = [];

interface Browser {
  readonly vendor?: string;
  readonly userAgent?: string;
  readonly onLine?: boolean;
  readonly storage?: Pick<Storage, "getItem" | "setItem">;
}

/** Runs the page's first script as a browser does. */
function open({ vendor = "Google Inc.", userAgent = "Chrome/159.0.0.0 Safari/537.36", onLine = true, storage = window.sessionStorage }: Browser = {}): void {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the page's own script, as index.html runs it
  const run = new Function("navigator", "location", "sessionStorage", "fetch", "addEventListener", "stop", "setTimeout", SCRIPT) as (...parts: unknown[]) => void;
  run(
    { vendor, userAgent, onLine },
    { pathname: "/privacy", search: "?from=letter", reload },
    storage,
    ask,
    page.addEventListener.bind(page),
    stopWaiting,
    (then: () => void, wait: number) => {
      const timer = setTimeout(then, wait);
      timers.push(timer);
      return timer;
    },
  );
}

/** One of the page's files, by its tag. */
function file(tag: "link" | "script", attributes: Readonly<Record<string, string>>): Element {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  page.append(element);
  return element;
}

const firstScript = (): Element => file("script", { type: "module", src: "https://venviewer.com/assets/index-1a2b3c.js" });
const vendorPiece = (): Element => file("link", { rel: "modulepreload", href: "https://venviewer.com/assets/react-vendor-4d5e6f.js" });

function willNotLoad(element: Element): void {
  element.dispatchEvent(new Event("error"));
}

/** Every question asked, by its method, address and whether it was called off. */
function questions(): readonly string[] {
  return network.mock.calls.map(([address, init]) =>
    `${init?.method ?? "GET"} ${typeof address === "string" ? address : "?"}${init?.signal?.aborted === true ? ", called off" : ""}`);
}

const opening = (): string => document.getElementById("vv-bootstrap")?.textContent?.trim() ?? "";
const THE_PAGE_ITSELF = "HEAD /privacy?from=letter";

async function expectWords(): Promise<void> {
  expect(await screen.findByRole("heading", { name: "Couldn't reach the server" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Check your internet connection, then try again.");
  expect(screen.queryByText("Opening Venviewer…")).toBeNull();
}

beforeEach(() => {
  page = document.createElement("div");
  document.body.innerHTML = '<div id="root"><div id="vv-bootstrap"><span role="status">Opening Venviewer…</span></div></div>';
  window.sessionStorage.clear();
  reload.mockClear();
  stopWaiting.mockClear();
  kept.clear();
  network.mockReset();
  network.mockImplementation(() => Promise.resolve(new Response(null, { status: 200 })));
});

afterEach(() => {
  for (const timer of timers.splice(0)) clearTimeout(timer);
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
  document.body.innerHTML = "";
});

describe("the page's own watch over its files", () => {
  it("stands before the first tag that asks for a file, so that it hears every one of them", () => {
    expect(SCRIPT).toContain("<h1>Couldn't reach the server</h1>");
    expect(HTML.indexOf(SCRIPT)).toBeLessThan(HTML.search(/<link\b|<script\b[^>]*\ssrc=/u));
  });

  it("leaves nothing to an attribute of the app's own script, which the build drops", () => {
    expect(HTML).toMatch(/<script type="module" src="\/src\/main\.tsx"><\/script>/u);
  });

  it.each([["Safari", APPLE], ["any other browser", "Google Inc."]])("asks for nothing while every file arrives (%s)", (_name, vendor) => {
    open({ vendor });
    for (const part of [vendorPiece(), firstScript()]) part.dispatchEvent(new Event("load"));
    expect(network).not.toHaveBeenCalled();
    expect(opening()).toBe("Opening Venviewer…");
  });
});

describe("a file that Safari asked for ahead and that broke off", () => {
  it.each([
    ["a piece of the app", { rel: "modulepreload", href: "https://venviewer.com/assets/a.js" }],
    ["a style sheet or a typeface", { rel: "preload", as: "style", href: "https://venviewer.com/assets/a.js" }],
  ])("is let go of: %s", (_name, attributes) => {
    open({ vendor: APPLE });
    willNotLoad(file("link", attributes));
    expect(questions()).toEqual(["HEAD https://venviewer.com/assets/a.js, called off"]);
  });

  it("is let go of once, however many times it is asked for", () => {
    open({ vendor: APPLE });
    willNotLoad(vendorPiece());
    willNotLoad(vendorPiece());
    expect(questions()).toHaveLength(1);
  });

  it("leaves a plain style sheet alone, which Safari does not keep", () => {
    open({ vendor: APPLE });
    willNotLoad(file("link", { rel: "stylesheet", href: "https://venviewer.com/assets/a.css" }));
    expect(network).not.toHaveBeenCalled();
  });

  it.each(["Google Inc.", ""])("asks nothing in a browser that does not keep it (vendor '%s')", (vendor) => {
    open({ vendor });
    willNotLoad(vendorPiece());
    expect(network).not.toHaveBeenCalled();
  });
});

describe("the app's first script, when it will not load", () => {
  it("opens the page again once the server has answered, and takes the tab's one reload for it", async () => {
    open();
    willNotLoad(firstScript());

    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); });
    expect(questions()).toEqual([THE_PAGE_ITSELF]);
    expect(network).toHaveBeenCalledWith("/privacy?from=letter", expect.objectContaining({ cache: "no-store", credentials: "same-origin" }));
    // The app's own guard: whichever of the two reloads, the other knows.
    expect(Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY))).toBeGreaterThan(Date.now() - 10_000);
    // The page is on its way: no word of a failure flashes by.
    expect(opening()).toBe("Opening Venviewer…");
  });

  it("frees the broken files first in Safari, or the page would be handed them again", async () => {
    open({ vendor: APPLE });
    willNotLoad(vendorPiece());
    willNotLoad(firstScript());

    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); });
    expect(questions()).toEqual([
      "HEAD https://venviewer.com/assets/react-vendor-4d5e6f.js, called off",
      "HEAD https://venviewer.com/assets/index-1a2b3c.js, called off",
      THE_PAGE_ITSELF,
    ]);
  });

  it("does not go round in circles: a second time within the minute it says so, with a button", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now() - 5_000));
    open();
    willNotLoad(firstScript());

    await expectWords();
    expect(network).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    // The press leaves a dead line behind: the page stops waiting first, and Firefox needs a reload past its cache.
    reload.mockImplementation(() => { expect(stopWaiting).toHaveBeenCalledTimes(1); });
    screen.getByRole("button", { name: "Try again" }).click();
    expect(reload).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("opens the page again for a later failure, once the last reload is over a minute old", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now() - 61_000));
    open();
    willNotLoad(firstScript());
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); });
  });

  it.each([
    ["the device is offline", { onLine: false }, 0],
    ["this browser keeps nothing for the tab, so it could not count its reloads",
      { storage: { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } } }, 0],
    ["what the tab keeps cannot be written", { storage: { getItem: () => null, setItem: () => { throw new Error("full"); } } }, 1],
  ])("says so without a reload when %s", async (_name, browser, asked) => {
    open(browser);
    willNotLoad(firstScript());

    await expectWords();
    expect(reload).not.toHaveBeenCalled();
    expect(network).toHaveBeenCalledTimes(asked);
  });

  it.each([
    ["refuses the page", () => Promise.resolve(new Response(null, { status: 503 }))],
    ["cannot be reached", () => Promise.reject(new TypeError("Load failed"))],
  ])("says so when the server %s, and keeps the tab's reload for a real deploy", async (_name, answer) => {
    network.mockImplementation(answer);
    open();
    willNotLoad(firstScript());

    await expectWords();
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBeNull();
  });

  it("waits five seconds for the server's answer, and no longer", async () => {
    vi.useFakeTimers();
    network.mockImplementation((_address, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => { reject(new DOMException("called off", "AbortError")); });
    }));
    open();
    willNotLoad(firstScript());

    await vi.advanceTimersByTimeAsync(4_900);
    expect(opening()).toBe("Opening Venviewer…");
    await vi.advanceTimersByTimeAsync(200);
    expect(opening()).toContain("Couldn't reach the server");
    expect(reload).not.toHaveBeenCalled();
  });

  it("waits until the opening screen has been read, so that there is a place for its words", async () => {
    const read = document.body.innerHTML;
    document.body.innerHTML = "";
    open({ onLine: false });
    willNotLoad(firstScript());
    expect(screen.queryByRole("alert")).toBeNull();

    document.body.innerHTML = read;
    page.dispatchEvent(new Event("DOMContentLoaded"));
    await expectWords();
  });

  it("does not wait for what comes after the opening screen, which a style sheet on its way can hold up", async () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    open({ onLine: false });
    willNotLoad(firstScript());
    await expectWords();
  });

  it("is answered for once, though its pieces fail one after the other", async () => {
    open();
    willNotLoad(firstScript());
    willNotLoad(firstScript());
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); });
    expect(questions()).toEqual([THE_PAGE_ITSELF]);
  });

  it("is the app's own matter once the app has started", () => {
    document.body.innerHTML = '<div id="root"><main>Privacy</main></div>';
    open();
    willNotLoad(firstScript());
    expect(network).not.toHaveBeenCalled();
    expect(document.body.textContent).toBe("Privacy");
  });

  it("is not taken for somebody else's script, which the page can do without", () => {
    open();
    willNotLoad(file("script", { src: "https://clerk.example.com/clerk.browser.js" }));
    expect(network).not.toHaveBeenCalled();
    expect(opening()).toBe("Opening Venviewer…");
  });

  it("reads as the app's recovery screen does", async () => {
    render(<RecoveryScreen error={null} kind="network" />);
    const words = (): readonly (string | null)[] => ["h1", "p", "button"].map((tag) => screen.getByRole("alert").querySelector(tag)?.textContent ?? null);
    const recovery = words();
    cleanup();

    open({ onLine: false });
    willNotLoad(firstScript());
    await expectWords();
    expect(words()).toEqual(recovery);
  });
});

// While a release switches over, the new page can be answered for one of its files by the old build, which has not got it.
// That answer was to be kept for a year, as the file would have been: the same browser was then told "no such file" out of
// its own store at every reload and every later visit (T-1083).
describe("a file that the browser has kept as missing", () => {
  const PIECE = "https://venviewer.com/assets/react-vendor-4d5e6f.js";

  /** The file, on its way: it comes when the case says so, or is called off. */
  function onItsWay(file = PIECE): () => void {
    let arrive: () => void = () => undefined;
    network.mockImplementation((address, init) => {
      if (address !== file) return Promise.resolve(new Response(null, { status: 200 }));
      const answer = new Response(null, { status: 200 });
      vi.spyOn(answer, "blob").mockImplementation(() => new Promise((resolve, reject) => {
        arrive = () => { resolve(new Blob()); };
        init?.signal?.addEventListener("abort", () => { reject(new DOMException("called off", "AbortError")); });
      }));
      return Promise.resolve(answer);
    });
    return () => { arrive(); };
  }

  it.each([
    ["a piece that the app cannot start without", PIECE],
    ["the app's first script itself", "https://venviewer.com/assets/index-1a2b3c.js"],
  ])("is asked for anew, past that store and to its end, before the page opens again: %s", async (_name, address) => {
    kept.set(address, 404);
    const arrive = onItsWay(address);
    open();
    if (address === PIECE) willNotLoad(vendorPiece());
    willNotLoad(firstScript());

    await vi.waitFor(() => { expect(questions()).toEqual([THE_PAGE_ITSELF, `GET ${address}`]); });
    expect(network).toHaveBeenCalledWith(address, expect.objectContaining({ cache: "reload" }));
    // The page would be handed the old answer again.
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(reload).not.toHaveBeenCalled();
    expect(opening()).toBe("Opening Venviewer…");

    arrive();
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); });
  });

  it("holds the page up for five seconds and no longer", async () => {
    vi.useFakeTimers();
    kept.set(PIECE, 404);
    onItsWay();
    open();
    willNotLoad(vendorPiece());
    willNotLoad(firstScript());

    await vi.advanceTimersByTimeAsync(4_900);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not take back a visitor who sets out for another page meanwhile", async () => {
    kept.set(PIECE, 404);
    const arrive = onItsWay();
    open({ vendor: "", userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0" });
    willNotLoad(vendorPiece());
    willNotLoad(firstScript());
    await vi.waitFor(() => { expect(questions()).toHaveLength(2); });
    page.dispatchEvent(new Event("beforeunload"));
    arrive();

    await expectWords();
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBeNull();
  });

  it.each([
    ["a page's part", { rel: "modulepreload" }],
    ["a page's style sheet", { rel: "stylesheet" }],
  ])("is asked for anew once the app has started, and the app can wait for it: %s", async (_name, attributes) => {
    document.body.innerHTML = '<div id="root"><main>Privacy</main></div>';
    kept.set(PIECE, 404);
    const arrive = onItsWay();
    open();
    willNotLoad(file("link", { ...attributes, href: PIECE }));

    const mended = vi.fn<() => void>();
    void window.__vvFilesMended?.().then(mended);
    await vi.waitFor(() => { expect(questions()).toEqual([`GET ${PIECE}`]); });
    expect(mended).not.toHaveBeenCalled();
    arrive();
    await vi.waitFor(() => { expect(mended).toHaveBeenCalledTimes(1); });
  });

  it("is left alone when the browser has it whole: another file was at fault", async () => {
    kept.set(PIECE, 200);
    open();
    willNotLoad(vendorPiece());
    await window.__vvFilesMended?.();
    expect(network).not.toHaveBeenCalled();
  });
});

// Nothing waits for it and nothing says so: the page opened all the same, without its colours, its type and its layout.
describe("the site's own style sheet, when it will not load", () => {
  const SHEET = "https://venviewer.com/assets/index-7a8b9c.css";
  const siteSheet = (): Element => file("link", { rel: "stylesheet", crossorigin: "", href: SHEET });
  const sheets = (): readonly Element[] => [...page.querySelectorAll('link[rel="stylesheet"]')];

  it("is asked for once more, in the same place among the others", async () => {
    open();
    const before = file("link", { rel: "stylesheet", href: "https://venviewer.com/assets/a.css" });
    const broken = siteSheet();
    const after = file("link", { rel: "stylesheet", href: "https://venviewer.com/assets/z.css" });
    willNotLoad(broken);

    await vi.waitFor(() => { expect(sheets()).not.toContain(broken); });
    expect(sheets().map((sheet) => sheet.getAttribute("href"))).toEqual(["https://venviewer.com/assets/a.css", SHEET, "https://venviewer.com/assets/z.css"]);
    expect(sheets()[1]?.getAttribute("crossorigin")).toBe("");
    expect([sheets()[0], sheets()[2]]).toEqual([before, after]);

    // Once: a sheet that is really gone is not asked for without end.
    const again = sheets()[1];
    if (again === undefined) throw new Error("the sheet is not there");
    willNotLoad(again);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(sheets()[1]).toBe(again);
    expect(reload).not.toHaveBeenCalled();
  });

  it("is asked for once the browser has let go of the refusal it had kept", async () => {
    kept.set(SHEET, 404);
    let arrive: () => void = () => undefined;
    network.mockImplementation(() => {
      const answer = new Response(null, { status: 200 });
      vi.spyOn(answer, "blob").mockImplementation(() => new Promise((resolve) => { arrive = () => { resolve(new Blob()); }; }));
      return Promise.resolve(answer);
    });
    open();
    const broken = siteSheet();
    willNotLoad(broken);
    await vi.waitFor(() => { expect(questions()).toEqual([`GET ${SHEET}`]); });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(sheets()).toContain(broken);
    arrive();
    await vi.waitFor(() => { expect(sheets()).not.toContain(broken); });
  });

  it("is a page's own matter once the app has started (lib/page-styles.ts)", async () => {
    document.body.innerHTML = '<div id="root"><main>Privacy</main></div>';
    open();
    const sheet = siteSheet();
    willNotLoad(sheet);
    await window.__vvFilesMended?.();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(sheets()).toEqual([sheet]);
  });
});

// Firefox breaks off whatever is on its way as soon as a link is followed, long before the next page is there.
describe("a visitor on their way to another page", () => {
  const FIREFOX = { vendor: "", userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0" };
  beforeEach(() => { vi.useFakeTimers(); });

  it("is listened for in Firefox alone", () => {
    const listens = vi.spyOn(page, "addEventListener");
    open();
    open({ vendor: APPLE, userAgent: "Version/27.2 Safari/605.1.15" });
    expect(listens.mock.calls.map(([kind]) => kind)).toEqual(["error", "error"]);
  });

  it("is not taken back by the page they are leaving", async () => {
    open(FIREFOX);
    page.dispatchEvent(new Event("beforeunload"));
    willNotLoad(firstScript());
    await vi.advanceTimersByTimeAsync(6_000);
    expect(network).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(opening()).toBe("Opening Venviewer…");

    // The next page never came, and this one is still here: there is a way on.
    await vi.advanceTimersByTimeAsync(20_000);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });

  it("is not taken back when they set out while the server is being asked", async () => {
    let answer: (response: Response) => void = () => undefined;
    network.mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve; }));
    open(FIREFOX);
    willNotLoad(firstScript());
    expect(questions()).toEqual([THE_PAGE_ITSELF]);
    page.dispatchEvent(new Event("beforeunload"));
    answer(new Response(null, { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBeNull();
    expect(screen.getByRole("heading").textContent).toBe("Couldn't reach the server");
  });
});

describe("a first file that never comes", () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it("has the browser look at a line that may be dead, with one small question after twelve seconds", async () => {
    open();
    await vi.advanceTimersByTimeAsync(11_900);
    expect(network).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(questions()).toEqual(["HEAD /privacy"]);
    expect(reload).not.toHaveBeenCalled();
  });

  it("offers a way on after 25 seconds, while the page goes on opening", async () => {
    open();
    await vi.advanceTimersByTimeAsync(24_900);
    expect(screen.queryByRole("button")).toBeNull();

    await vi.advanceTimersByTimeAsync(200);
    expect(screen.getByRole("alert").textContent).toContain("This is taking longer than usual.");
    expect(screen.getByRole("status").textContent).toBe("Opening Venviewer…");
    expect(reload).not.toHaveBeenCalled();
    screen.getByRole("button", { name: "Try again" }).click();
    expect(stopWaiting).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("asks and says nothing once the app has started", async () => {
    open();
    document.body.innerHTML = '<div id="root"><main>Privacy</main></div>';
    await vi.advanceTimersByTimeAsync(60_000);
    expect(network).not.toHaveBeenCalled();
    expect(document.body.textContent).toBe("Privacy");
  });

  it("leaves a file that failed to its own words", async () => {
    open({ onLine: false });
    willNotLoad(firstScript());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(network).not.toHaveBeenCalled();
    expect(screen.getByRole("heading").textContent).toBe("Couldn't reach the server");
    expect(screen.queryByText("This is taking longer than usual.")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("says so when the file breaks off after all", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
    open();
    await vi.advanceTimersByTimeAsync(30_000);
    willNotLoad(firstScript());
    expect(screen.getByRole("heading").textContent).toBe("Couldn't reach the server");
    expect(screen.queryByText("This is taking longer than usual.")).toBeNull();
  });
});
