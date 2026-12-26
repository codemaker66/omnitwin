import { lazy, type ErrorInfo } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";

const captureBoundaryErrorMock = vi.hoisted(() =>
  vi.fn<(error: Error, info: ErrorInfo) => Promise<void>>(() => Promise.resolve()),
);

const captureWarningMock = vi.hoisted(() =>
  vi.fn<(message: string, tags: Readonly<Record<string, string>>) => Promise<void>>(() => Promise.resolve()),
);

vi.mock("../observability/sentry.js", () => ({
  captureBoundaryError: captureBoundaryErrorMock,
  captureWarning: captureWarningMock,
}));

const {
  CHUNK_RELOAD_GUARD_KEY,
  RouteErrorFallback,
  installStaleChunkReload,
  isChunkLoadError,
  loadAhead,
  loadOptional,
  stalePage,
  underRouteErrorBoundary,
} = await import("../route-error-boundary.js");
const { resetFailureReportsForTests } = await import("../observability/failure-reports.js");

// ---------------------------------------------------------------------------
// Route render errors and stale chunks (release audit web-auth-routing-1).
// A memory router built with the app's own wrapping helper: /chunk is a lazy
// page whose import rejects as a browser's does after a deploy, /boom throws
// while rendering. Neither may meet React Router's raw "Unexpected Application
// Error!" page; each reaches the recovery screen, Sentry hears of a real
// failure once, and a stale chunk reloads the page exactly once.
// ---------------------------------------------------------------------------

const RAW_PAGE = "Unexpected Application Error!";
const LOAD_WAIT = { timeout: 5_000 } as const;

function staleChunk(): Promise<{ default: () => null }> {
  return Promise.reject(new TypeError("Failed to fetch dynamically imported module: https://venviewer.com/assets/EditorPage-3f9a1c.js"));
}

function Boom(): null {
  throw new Error("The seating plan could not be drawn");
}

function testRoutes(): RouteObject[] {
  // A fresh lazy each time: React keeps a rejected lazy's result.
  const StalePage = lazy(staleChunk);
  return [
    { path: "/chunk", element: <StalePage /> },
    { path: "/boom", element: <Boom /> },
    { path: "/", element: <p>Home</p> },
  ];
}

function open(path: string, routes: RouteObject[] = underRouteErrorBoundary(testRoutes())): void {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
}

/** A page whose code will not load, failing as `failure` says. */
function failingRoutes(failure: () => Error): RouteObject[] {
  const Failing = lazy(() => Promise.reject(failure()));
  return [
    { path: "/failing", element: <Failing /> },
    { path: "/", element: <p>Home</p> },
  ];
}

function guard(): string | null {
  return window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY);
}

/** Long enough for a report sent from an effect to have gone, if one were. */
function settled(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 50); });
}

let reload: ReturnType<typeof vi.spyOn>;
let consoleError: ReturnType<typeof vi.spyOn>;
/** The browser's own word on whether it has a network. */
let onLine: MockInstance<() => boolean>;
/** The network, as the reload's question to the app's own server meets it:
 *  answered by default, as after a deploy. */
const origin = vi.fn<typeof fetch>();
/** Questions a test holds open, answered after it whatever happened: the
 *  question in flight is shared, so one left open would hold the next test. */
const heldQuestions: (() => void)[] = [];

interface HeldQuestion {
  /** Resolves once the question has been asked. The route boundary asks it
   *  from a passive effect, after the screen is drawn, so a test waits here
   *  before answering instead of trusting what it sees on screen. */
  readonly asked: () => Promise<void>;
  readonly answer: (response: Response) => void;
  readonly fail: (error: Error) => void;
}

/** The next question to the server waits until the test answers it. Like the
 *  real request, it gives up when its signal aborts (ORIGIN_ANSWER_MS). An
 *  answer to a question not yet asked throws, rather than being lost. */
function holdQuestion(): HeldQuestion {
  let settle: ((outcome: Response | Error) => void) | null = null;
  origin.mockImplementation((_input, init) => new Promise<Response>((resolve, reject) => {
    settle = (outcome) => { if (outcome instanceof Response) resolve(outcome); else reject(outcome); };
    init?.signal?.addEventListener("abort", () => { reject(new DOMException("The question was abandoned", "AbortError")); });
  }));
  const answerWith = (outcome: Response | Error): void => {
    if (settle === null) throw new Error("The question to the server has not been asked yet: await asked() first");
    settle(outcome);
  };
  heldQuestions.push(() => { settle?.(new TypeError("Failed to fetch")); });
  return {
    asked: () => vi.waitFor(() => { expect(origin).toHaveBeenCalledTimes(1); }, LOAD_WAIT),
    answer: (response) => { answerWith(response); },
    fail: (error) => { answerWith(error); },
  };
}

beforeEach(() => {
  captureBoundaryErrorMock.mockClear();
  captureWarningMock.mockClear();
  resetFailureReportsForTests();
  window.sessionStorage.clear();
  reload = vi.spyOn(stalePage, "reload").mockImplementation(() => undefined);
  onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  origin.mockReset();
  origin.mockImplementation(() => Promise.resolve(new Response(null, { status: 200 })));
  vi.stubGlobal("fetch", origin);
  // React and React Router report caught errors on the console; keep the run quiet.
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  for (const release of heldQuestions.splice(0)) release();
  await settled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the route error boundary", () => {
  it("is needed: without it React Router shows its raw error page", async () => {
    open("/boom", testRoutes());
    expect(await screen.findByText(RAW_PAGE, undefined, LOAD_WAIT)).toBeTruthy();
  });

  it("shows the recovery screen for a render error and reports it once", async () => {
    open("/boom");

    expect(await screen.findByTestId("error-boundary-render", undefined, LOAD_WAIT)).toBeTruthy();
    expect(screen.queryByText(RAW_PAGE)).toBeNull();
    expect(screen.getByRole("button", { name: "Reload Page" })).toBeTruthy();
    // The error's own words are for the report, not for the person reading.
    expect(document.body.textContent).not.toContain("The seating plan could not be drawn");
    expect(captureBoundaryErrorMock).toHaveBeenCalledTimes(1);
    expect(captureBoundaryErrorMock.mock.calls[0]?.[0].message).toBe("The seating plan could not be drawn");
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once for a stale chunk and sets the guard, without reporting", async () => {
    open("/chunk");

    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
    expect(Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY))).toBeGreaterThan(0);
    expect(screen.queryByText(RAW_PAGE)).toBeNull();
    expect(captureBoundaryErrorMock).not.toHaveBeenCalled();
    // Only once the app's own server has answered, past any cache.
    expect(origin).toHaveBeenCalledTimes(1);
    expect(origin).toHaveBeenCalledWith("/", expect.objectContaining({ method: "HEAD", cache: "no-store" }));
    // A reload is on its way: nothing is drawn, not even the check's status.
    await vi.waitFor(() => { expect(screen.queryByRole("status")).toBeNull(); }, LOAD_WAIT);
  });

  // The browser had kept "no such file" for this page's part (T-1083). index.html's first script asks for it anew; a reload
  // before that is done would be handed the same answer again.
  it("waits with the reload until the browser has let go of a file it had kept as missing", async () => {
    let done: () => void = () => undefined;
    const mended = vi.fn(() => new Promise<void>((resolve) => { done = resolve; }));
    vi.stubGlobal("__vvFilesMended", mended);
    open("/chunk");

    await vi.waitFor(() => { expect(mended).toHaveBeenCalled(); }, LOAD_WAIT);
    await settled();
    expect(origin).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(guard()).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Checking the connection");

    done();
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
  });

  it("does not reload again while the guard is fresh: the recovery screen shows and Sentry hears of it", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now() - 5_000));
    open("/chunk");

    expect(await screen.findByTestId("error-boundary-network", undefined, LOAD_WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(RAW_PAGE)).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    // A reload the guard refuses needs no question to the server.
    expect(origin).not.toHaveBeenCalled();
    // The fallback reports from an effect, and the lazy import's rejection
    // commits outside act(), so the screen can be drawn a moment before the
    // report is sent (#410's CI, 12 Nov 2026). Wait for it; still exactly once.
    await vi.waitFor(() => { expect(captureBoundaryErrorMock).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
  });

  it("reloads again for a later deploy, once the guard is over a minute old", async () => {
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now() - 120_000));
    open("/chunk");

    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
  });

  it("recognises the chunk failures of Chrome, Safari, Firefox and Vite's stylesheet preload, and nothing else", () => {
    expect(isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: https://x/a.js"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new TypeError("error loading dynamically imported module: https://x/a.js"))).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true);
    expect(isChunkLoadError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isChunkLoadError("Failed to fetch dynamically imported module")).toBe(false);
  });
});

describe("Vite's preload failure", () => {
  it("reloads once when the app's own server answers, and lets a second failure inside the minute through", async () => {
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);

    const first = new Event("vite:preloadError", { cancelable: true });
    target.dispatchEvent(first);
    // Whether a reload would be served is known only once the server has
    // answered, so the import goes on to fail into whoever asked for it; a
    // page's route boundary waits on the same answer and draws nothing.
    expect(first.defaultPrevented).toBe(false);
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
    expect(origin).toHaveBeenCalledWith("/", expect.objectContaining({ method: "HEAD", cache: "no-store" }));

    const second = new Event("vite:preloadError", { cancelable: true });
    target.dispatchEvent(second);
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(second.defaultPrevented).toBe(false);
    expect(origin).toHaveBeenCalledTimes(1);
  });

  it("shares one question to the server and one reload with the page's route boundary", async () => {
    const question = holdQuestion();
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);
    target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    open("/chunk");
    // The route boundary has the failure while the question is still out.
    await vi.waitFor(() => { expect(consoleError).toHaveBeenCalled(); }, LOAD_WAIT);
    await settled();
    expect(screen.queryByRole("alert")).toBeNull();

    await question.asked();
    question.answer(new Response(null, { status: 200 }));
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
    await settled();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(origin).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(captureBoundaryErrorMock).not.toHaveBeenCalled();
  });

  /** Vite's event: its helper puts the failure in `payload`, then throws it
   *  unless a listener prevents the default. */
  function preloadError(payload: Error): Event {
    return Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload });
  }

  it("reloads nothing for optional code that will not load: its import just rejects", async () => {
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);
    const blocked = new TypeError("Failed to fetch dynamically imported module: https://venviewer.com/assets/web-vitals-3f9a1c.js");
    const during = preloadError(blocked);
    // As Vite's preload helper does when a chunk will not load: the event, then the rejection.
    const load = loadOptional(() => {
      target.dispatchEvent(during);
      return Promise.reject(blocked);
    });
    await expect(load).rejects.toBe(blocked);
    // The listener would ask the server at once, while the event is dispatched.
    expect(origin).not.toHaveBeenCalled();
    expect(during.defaultPrevented).toBe(false);
    expect(reload).not.toHaveBeenCalled();

    // Once it has settled, a failed preload is a stale chunk again (reloaded
    // once the app's own server has answered).
    target.dispatchEvent(preloadError(new TypeError("Importing a module script failed.")));
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
  });

  it("still reloads for a stylesheet that will not preload while optional code loads, once the server answers: only a page has one", async () => {
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);
    let settle: () => void = () => undefined;
    const load = loadOptional(() => new Promise<void>((resolve) => { settle = resolve; }));
    const css = preloadError(new Error("Unable to preload CSS for /assets/RoomsHomePage-3f9a1c.css"));
    target.dispatchEvent(css);
    // The import fails on into the page's route boundary, which knows this error.
    expect(css.defaultPrevented).toBe(false);
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
    settle();
    await load;
  });

  // Resting a pointer on a link after a deploy asks for a file that is gone. The
  // page someone is typing on must not reload for that.
  it.each([
    ["script", "Failed to fetch dynamically imported module: https://venviewer.com/assets/DiaryBoardPage-3f9a1c.js"],
    ["stylesheet", "Unable to preload CSS for /assets/DiaryBoardPage-3f9a1c.css"],
  ])("never reloads the page in use for a %s of a page nobody has opened yet", async (_what, message) => {
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);
    const gone = new Error(message);
    await expect(loadAhead(() => {
      target.dispatchEvent(preloadError(gone));
      return Promise.reject(gone);
    })).rejects.toBe(gone);
    await settled();
    expect(origin).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    // The failure of a page that has been opened still does.
    target.dispatchEvent(preloadError(new Error(message)));
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
  });

  // The device goes from one network to another while a page loads ahead: its file neither comes nor fails.
  it("still reloads for a page that was opened and will not load while another's early load hangs", async () => {
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);
    let letGo: () => void = () => undefined;
    const hanging = loadAhead(() => new Promise<void>((resolve) => { letGo = resolve; }));
    target.dispatchEvent(preloadError(new TypeError("Importing a module script failed.")));
    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
    letGo();
    await hanging;
  });
});

// ---------------------------------------------------------------------------
// Fresh read web-shell-api-3. A chunk fails to load for want of a network as
// well as after a deploy. A reload then only swaps the page, and whatever was
// typed on it, for the browser's own offline error. The reload goes only where
// it would be served: the browser says it is online and the app's own server
// answers (navigator.onLine is true on Wi-Fi that leads nowhere). Otherwise
// the failure lands on the recovery screen in its words for a network failure,
// and the tab's one reload stays unspent for a real deploy once the network
// is back. The device's network is not a fault in the app: Sentry is not told.
// ---------------------------------------------------------------------------

describe("a chunk that cannot load for want of a network", () => {
  const failures: readonly (readonly [string, () => Error])[] = [
    ["Chrome", () => new TypeError("Failed to fetch dynamically imported module: https://venviewer.com/assets/DiaryBoardPage-3f9a1c.js")],
    ["Safari", () => new TypeError("Importing a module script failed.")],
    ["Firefox", () => new TypeError("error loading dynamically imported module: https://venviewer.com/assets/DiaryBoardPage-3f9a1c.js")],
    ["Vite's stylesheet preload", () => new Error("Unable to preload CSS for /assets/DiaryBoardPage-3f9a1c.css")],
  ];

  it.each(failures)("offline (%s): no reload, the network recovery screen, the guard unspent", async (_source, failure) => {
    onLine.mockReturnValue(false);
    open("/failing", underRouteErrorBoundary(failingRoutes(failure)));

    expect(await screen.findByTestId("error-boundary-network", undefined, LOAD_WAIT)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Couldn't reach the server" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    await settled();
    expect(reload).not.toHaveBeenCalled();
    expect(guard()).toBeNull();
    expect(origin).not.toHaveBeenCalled();
    expect(captureBoundaryErrorMock).not.toHaveBeenCalled();
    expect(captureWarningMock).not.toHaveBeenCalled();
  });

  it.each(failures)("with the tab's reload spent (%s): the same words in every browser, never the browser's own", async (_source, failure) => {
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now() - 5_000));
    open("/failing", underRouteErrorBoundary(failingRoutes(failure)));

    expect(await screen.findByRole("heading", { name: "Couldn't reach the server" }, LOAD_WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(failure().message)).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    // A part that will not load a second time is a fault worth hearing of.
    await vi.waitFor(() => { expect(captureBoundaryErrorMock).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
  });

  it("offline, Vite's preload failure lets the import fail on, without a reload, and leaves the guard unspent", async () => {
    onLine.mockReturnValue(false);
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);

    const event = new Event("vite:preloadError", { cancelable: true });
    target.dispatchEvent(event);
    await settled();

    expect(reload).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(guard()).toBeNull();
    expect(origin).not.toHaveBeenCalled();
  });

  it("online but the app's server does not answer (Wi-Fi that leads nowhere): one question, no reload, the network recovery screen, the guard unspent", async () => {
    const question = holdQuestion();
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);
    target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
    open("/chunk");
    await vi.waitFor(() => { expect(consoleError).toHaveBeenCalled(); }, LOAD_WAIT);
    await settled();

    await question.asked();
    question.fail(new TypeError("Failed to fetch"));
    expect(await screen.findByTestId("error-boundary-network", undefined, LOAD_WAIT)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Couldn't reach the server" })).toBeTruthy();
    await settled();
    expect(reload).not.toHaveBeenCalled();
    expect(guard()).toBeNull();
    expect(origin).toHaveBeenCalledTimes(1);
    expect(captureBoundaryErrorMock).not.toHaveBeenCalled();
    expect(captureWarningMock).not.toHaveBeenCalled();
  });

  it("while the server is being asked, says it is checking the connection; then the network screen", async () => {
    const question = holdQuestion();
    open("/chunk");

    const checking = await screen.findByRole("status", undefined, LOAD_WAIT);
    expect(checking.textContent).toContain("Checking the connection");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(reload).not.toHaveBeenCalled();

    // The status is drawn before the effect that asks the server has run.
    await question.asked();
    expect(screen.getByRole("status").textContent).toContain("Checking the connection");
    question.fail(new TypeError("Failed to fetch"));
    expect(await screen.findByTestId("error-boundary-network", undefined, LOAD_WAIT)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("online but the server answers with an error page: no reload, the network recovery screen, the guard unspent, and a warning with the status", async () => {
    origin.mockResolvedValue(new Response(null, { status: 503 }));
    open("/chunk");

    expect(await screen.findByTestId("error-boundary-network", undefined, LOAD_WAIT)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(guard()).toBeNull();
    // A fault at the app's own server, not the device's network: Sentry hears of it once.
    await vi.waitFor(() => { expect(captureWarningMock).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
    expect(captureWarningMock).toHaveBeenCalledWith("Venviewer failure: reload-check-refused",
      { failure: "reload-check-refused", status: "503" });
    expect(captureBoundaryErrorMock).not.toHaveBeenCalled();
  });

  it("asks about the page the reload would load: its own path and query, with the site's cookies", async () => {
    window.history.pushState({}, "", "/plan/0b1c2d3e?space=grand-hall#tables");
    try {
      const target = new EventTarget() as Window;
      installStaleChunkReload(target);
      target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));

      await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
      expect(origin).toHaveBeenCalledWith("/plan/0b1c2d3e?space=grand-hall",
        expect.objectContaining({ method: "HEAD", cache: "no-store", credentials: "same-origin" }));
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  it("online but the server never answers: the question gives up after five seconds, without a reload", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let signal: AbortSignal | null = null;
    let abandon: () => void = () => undefined;
    origin.mockImplementation((_input, init) => new Promise<Response>((_resolve, reject) => {
      signal = init?.signal ?? null;
      abandon = () => { reject(new DOMException("The question was abandoned", "AbortError")); };
      signal?.addEventListener("abort", abandon);
    }));
    heldQuestions.push(() => { abandon(); });
    const target = new EventTarget() as Window;
    installStaleChunkReload(target);
    target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));

    await vi.advanceTimersByTimeAsync(4_999);
    expect((signal as AbortSignal | null)?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).not.toHaveBeenCalled();
    expect(guard()).toBeNull();
  });

  it("a stylesheet that will not preload after a deploy reloads once, as a script does", async () => {
    open("/failing", underRouteErrorBoundary(failingRoutes(() => new Error("Unable to preload CSS for /assets/DiaryBoardPage-3f9a1c.css"))));

    await vi.waitFor(() => { expect(reload).toHaveBeenCalledTimes(1); }, LOAD_WAIT);
    expect(Number(guard())).toBeGreaterThan(0);
    await settled();
    expect(captureBoundaryErrorMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// T-1066. Firefox breaks off whatever is still loading as soon as a link is
// followed, long before the next page is there. The part of a page that was on
// its way "will not load" just then, and the reload for a stale chunk took the
// visitor back from where they were going.
// ---------------------------------------------------------------------------

describe("a visitor on their way to another page (Firefox)", () => {
  const brokenOff = (): Event => new Event("vite:preloadError", { cancelable: true });
  let target: Window;

  beforeEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0");
    target = new EventTarget() as Window;
    installStaleChunkReload(target);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  // The page counts as being left for ten seconds: no other case may begin in them.
  afterEach(async () => { await vi.advanceTimersByTimeAsync(60_000); });

  it("is not taken back, and reads nothing about a server while the next page is coming", async () => {
    target.dispatchEvent(new Event("beforeunload"));
    target.dispatchEvent(brokenOff());
    open("/chunk");
    await vi.waitFor(() => { expect(screen.getByRole("status").textContent).toContain("Checking the connection"); }, LOAD_WAIT);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(origin).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    // The next page never came: the way on is a button, never a reload of its own accord.
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => { expect(screen.getByRole("heading", { name: "Couldn't reach the server" })).toBeTruthy(); }, LOAD_WAIT);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(guard()).toBeNull();
    expect(captureBoundaryErrorMock).not.toHaveBeenCalled();
  });

  it("is not taken back either when they set out while the server is being asked", async () => {
    const question = holdQuestion();
    target.dispatchEvent(brokenOff());
    expect(origin).toHaveBeenCalledTimes(1);
    target.dispatchEvent(new Event("beforeunload"));
    question.answer(new Response(null, { status: 200 }));
    await vi.advanceTimersByTimeAsync(12_000);
    expect(reload).not.toHaveBeenCalled();
    expect(guard()).toBeNull();
  });

  it("who stayed after all is helped as ever by the next stale chunk", async () => {
    target.dispatchEvent(new Event("beforeunload"));
    await vi.advanceTimersByTimeAsync(10_000);
    target.dispatchEvent(brokenOff());
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

it("listens for a visitor who leaves in Firefox alone: every other browser goes on loading until the next page is there", () => {
  const target = new EventTarget() as Window;
  const listens = vi.spyOn(target, "addEventListener");
  installStaleChunkReload(target);
  expect(listens.mock.calls.map(([kind]) => kind)).toEqual(["vite:preloadError"]);
});

describe("the application's route table", () => {
  it("puts every route under one root with the route error boundary", async () => {
    const { router } = await import("../router.js");
    try {
      expect(router.routes).toHaveLength(1);
      const root = router.routes[0];
      expect(root?.path).toBeUndefined();
      expect(root?.hasErrorBoundary).toBe(true);
      const paths = (root?.children ?? []).map((route) => route.path);
      expect(paths).toEqual(expect.arrayContaining(["/", "*", "/plan/:code", "/proposal-share/:token", "/plan-view/:token"]));
      expect(paths.length).toBeGreaterThan(40);
    } finally {
      router.dispose();
    }
  });

  it("names RouteErrorFallback as that boundary", () => {
    const [root] = underRouteErrorBoundary([{ path: "/", element: <p>Home</p> }]);
    expect(root?.ErrorBoundary).toBe(RouteErrorFallback);
    expect(root?.children?.map((route) => route.path)).toEqual(["/"]);
  });
});
