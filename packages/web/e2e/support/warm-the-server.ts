import { chromium, type Browser } from "@playwright/test";
import { captureLaunchOptions } from "./capture-launch.js";

export const THIS_MACHINE = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** An empty page on the server's origin, answered here and never by the server. */
const EMPTY_PAGE = "/e2e-warm-up-empty-page";
/** The app's own module that says where its API is; the development server serves it. */
const WHERE_THE_API_IS = "/src/config/env.ts";
/** Where nothing listens. The browser is told to reach every address but the server's own through a proxy here. */
export const NOWHERE = "http://127.0.0.1:1";
const WARM_UP = "The browser shards' warm-up (E2E_WARM_UP)";

export const toTheLog = (line: string): void => { process.stdout.write(`${line}\n`); };

/** On GitHub's runners, a warning that shows on the run's own page as well as in the job's log. */
export const warnOnTheRun = (title: string, message: string): void => {
  if (process.env["GITHUB_ACTIONS"] !== "true") return;
  const escaped = message.replace(/%/gu, "%25").replace(/\r/gu, "%0D").replace(/\n/gu, "%0A");
  process.stdout.write(`::warning title=${title}::${escaped}\n`);
};

/** How long the capture browser's graphics may take to warm: they took 21 to 26 s with the disk read at 4 MB/s. */
const GRAPHICS_LIMIT_MS = 120_000;

/**
 * The capture cases' browser (captureLaunchOptions) draws through the system's OpenGL, whose libraries no other browser
 * here loads. Its GPU process reads about 83 MB of them, in some thousand scattered page faults, and its first 2D draw
 * waits for that: 2 to 6 s on a hosted runner that has never read them, once 21.9 s in CI, and 17 s with the disk read
 * at 4 MB/s (T-905). Once read, they stay in memory for the rest of the job. So one browser with those options draws
 * here first, outside every case's time. It reaches nothing: every address, this machine's included, goes to a proxy
 * where nothing listens, its context is offline and refuses every request, and its page is set from a string.
 */
async function warmTheCaptureGraphics(): Promise<{ readonly ms: number; readonly renderer: string }> {
  const started = Date.now();
  const browser = await chromium.launch({ ...captureLaunchOptions, proxy: { server: NOWHERE, bypass: "<-loopback>" }, timeout: GRAPHICS_LIMIT_MS });
  // Drawing has no limit of its own, so the browser is closed under it when the time is up.
  const time = { up: false };
  let renderer: string;
  const limit = setTimeout(() => { time.up = true; void browser.close(); }, Math.max(0, GRAPHICS_LIMIT_MS - (Date.now() - started)));
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.setOffline(true);
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(GRAPHICS_LIMIT_MS);
    await page.setContent("<!doctype html><title>graphics warm-up</title><body></body>");
    // It says which renderer it got, so that a change of the capture options that loads another driver shows at once.
    renderer = await page.evaluate(async () => {
      for (const size of [1, 64, 512]) {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        document.body.append(canvas);
        const drawing = canvas.getContext("2d");
        if (drawing === null) continue;
        drawing.fillRect(0, 0, size, size);
        drawing.fillText("warm", 1, 12);
        drawing.drawImage(canvas, 0, 0, size / 2, size / 2);
        drawing.getImageData(0, 0, 1, 1);
      }
      const gl = document.createElement("canvas").getContext("webgl2");
      let drawnWith = "no WebGL 2 context";
      if (gl !== null) {
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.finish();
        const named = gl.getExtension("WEBGL_debug_renderer_info");
        drawnWith = String(gl.getParameter(named === null ? gl.RENDERER : named.UNMASKED_RENDERER_WEBGL));
      }
      await new Promise<void>((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); });
      return drawnWith;
    });
  } catch (error) {
    if (time.up) throw new Error(`it had not drawn after ${String(GRAPHICS_LIMIT_MS / 1000)} s`, { cause: error });
    throw error;
  } finally {
    clearTimeout(limit);
    await browser.close();
  }
  return { ms: Date.now() - started, renderer };
}

/** Warms them and says how it went. It never fails: the first capture case would then wait for them itself. */
export async function sayTheGraphicsAreWarm(): Promise<string> {
  try {
    const { ms, renderer } = await warmTheCaptureGraphics();
    return `The capture browser's graphics: warmed in ${(ms / 1000).toFixed(1)} s, drawn by ${renderer}.`;
  } catch (error) {
    const line = `The capture browser's graphics could not be warmed (${(error instanceof Error ? error.message.split("\n")[0] ?? "" : String(error)).replace(/\.$/u, "")}); the first capture case will wait for them itself.`;
    warnOnTheRun("Graphics warm-up", line);
    return line;
  }
}

/** The part of Playwright's resolved configuration this reads. */
export interface WithBaseUrl {
  readonly projects: readonly { readonly use: { readonly baseURL?: string | undefined } }[];
}

/**
 * A global setup, used when E2E_WARM_UP is 1: loads the planner's page once before any case runs.
 *
 * A freshly started development server has transformed little of the app when Playwright finds it answering, so
 * whichever case runs first waits for it inside its own time limit: about five seconds on the slower hosted runners,
 * where the fullest planner cases have less than that in hand. Loading the page here takes that wait out of a
 * shard's first planner case; a first case on another route is spared only what the two share, the bundled
 * dependencies. Each case still opens the planner for itself, in a context of its own.
 *
 * The page it loads is the real planner, which asks the API for a layout and can save one, so only the development
 * server may answer it, and only by reading. Refused before it leaves: every request to another origin (the API has
 * one of its own), every request that is not a GET or a HEAD, every request under the API's address should that ever
 * be served through the development server, and every socket the page opens to another host or under that address.
 * The page is taken offline and left before the browser closes, so that what a planner sends as its page goes is
 * refused too. It is for a development server on this machine and refuses any other.
 *
 * Playwright does not ask the route about everything: not about a redirect's later hops, a socket opened inside a
 * worker, or a request the browser makes with no frame or no network id of its own. None of those can leave for another
 * address either, because the browser reaches every address but the server's own through a proxy where nothing listens.
 * The server is let through only under the host and port of its base URL. Under another name for this machine it would
 * go to that proxy too, so the setup would fail and not reach further. What such a request can still reach is the server
 * itself, so it would matter if the API were ever served through it.
 *
 * The development server sends no read on to another address. Should it, the setup fails and names where. It reads that
 * from the browser's own account of the page's requests, because Playwright's can be wrong here: when the browser holds
 * a redirect's second hop before it has announced it, Playwright takes the hop for the first request started again and
 * keeps the first request's address for it. A hop followed inside a worker is refused and not named.
 *
 * Any failure stops the run before a case has started, and says so: a cold server is a cost, but a warm-up that
 * stopped working unnoticed would bring the cost back unseen.
 *
 * Beside it, one browser with the capture cases' launch options draws a frame, so that its graphics libraries are read
 * before any case (warmTheCaptureGraphics, above). That one does not stop the run when it fails: the first capture
 * case would then wait for them itself, as it did before, and the line this prints says so.
 *
 * e2e/warm-the-server.spec.ts holds it to this with stand-in servers. What those cases show is the route refusing
 * each request, the writes a page sends as it leaves among them, the service-worker block, the proxy stopping what the
 * route is not asked about, and the last check failing on a redirected read. Going offline is a second line behind the
 * route, and failing on an answer from elsewhere is a second line behind the proxy; no case can tell either apart.
 *
 * `report` takes the one line it says when it has finished: the job's log, unless a caller wants the line itself.
 */
export default async function warmTheServer(config: WithBaseUrl, report: (line: string) => void = toTheLog): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  if (baseURL === undefined) throw new Error(`${WARM_UP} has no base URL to load. No case has run.`);
  const target = new URL("/plan/warm-up", baseURL);
  if (!THIS_MACHINE.has(target.hostname)) {
    throw new Error(`${WARM_UP} is for a development server on this machine, and ${target.origin} is not one. No case has run.`);
  }

  // Where the app sends its API requests: asked of the app, below, before the planner's page is loaded.
  let api: URL | null = null;
  const underTheApi = (asked: URL): boolean => {
    if (api === null || asked.origin !== api.origin) return false;
    const base = api.pathname.endsWith("/") ? api.pathname : `${api.pathname}/`;
    return asked.pathname === api.pathname || asked.pathname.startsWith(base);
  };
  /** True of the one kind of request that may be answered. A blob: address never leaves the browser, so it passes. */
  const readFromTheServer = (url: string, method: string): boolean => {
    const asked = new URL(url);
    if (asked.protocol !== "http:" && asked.protocol !== "https:") return true;
    return asked.origin === target.origin && (method === "GET" || method === "HEAD") && !underTheApi(asked);
  };
  /** A socket is judged as the request it would be: the server's own host, and not under the API's address. */
  const socketToTheServer = (url: string): boolean => {
    const asked = new URL(url.replace(/^ws/u, "http"));
    return asked.host === target.host && !underTheApi(asked);
  };

  const started = Date.now();
  const refused = new Set<string>();
  const pastTheRoute = new Set<string>();
  const noteUnlessARead = (url: string, method: string): void => {
    if (!readFromTheServer(url, method)) pastTheRoute.add(`${method} ${new URL(url).origin}`);
  };
  const open: { browser: Browser | null } = { browser: null };
  let doing = "start its browser";
  const warm = async (): Promise<{ readonly api: URL; readonly quiet: boolean }> => {
    // "<-loopback>" first: it puts this machine's own addresses behind the proxy too, and a later rule overrides an
    // earlier one, so the server's own address and port are then the only ones reached directly.
    const port = target.port === "" ? (target.protocol === "https:" ? "443" : "80") : target.port;
    const browser = await chromium.launch({ proxy: { server: NOWHERE, bypass: `<-loopback>,${target.hostname}:${port}` } });
    open.browser = browser;
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", async (route) => {
      const request = route.request();
      const asked = new URL(request.url());
      if (asked.origin === target.origin && asked.pathname === EMPTY_PAGE) {
        await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>warm-up</title>" });
        return;
      }
      if (readFromTheServer(request.url(), request.method())) {
        await route.continue();
        return;
      }
      refused.add(`${request.method()} ${asked.origin}`);
      await route.abort();
    });
    await context.routeWebSocket(/.*/u, (socket) => {
      if (socketToTheServer(socket.url())) {
        socket.connectToServer();
        return;
      }
      refused.add(`a socket to ${new URL(socket.url()).host}`);
      void socket.close();
    });
    context.on("response", (response) => { noteUnlessARead(response.url(), response.request().method()); });
    const page = await context.newPage();
    // The browser's own account: it announces a redirect's later hop together with the answer that sent the read on.
    const account = await context.newCDPSession(page);
    account.on("Network.requestWillBeSent", ({ request, redirectResponse }) => {
      if (redirectResponse !== undefined) noteUnlessARead(request.url, request.method);
    });
    await account.send("Network.enable");
    page.on("dialog", (dialog) => { void dialog.accept(); });

    doing = `ask the app where its API is (${WHERE_THE_API_IS})`;
    await page.goto(new URL(EMPTY_PAGE, target.origin).href, { waitUntil: "load", timeout: 30_000 });
    const said = await page.evaluate<unknown>(`import(${JSON.stringify(WHERE_THE_API_IS)}).then((module) => module.API_URL)`);
    if (typeof said !== "string") throw new Error("the module did not say");
    const found = new URL(said, target.origin);
    if (found.origin === target.origin && found.pathname === "/") {
      throw new Error("the app's API is served from the root of the development server, so its answers cannot be told from the server's own files");
    }
    api = found;

    doing = "load the planner's page";
    // On a server that has not yet bundled its dependencies the page waits for that and is then reloaded. That took
    // 4 to 7 seconds on hosted runners and over a minute on a slow disk, so the limit is generous: the wait this
    // takes out of the first case is one the case would fail on.
    await page.goto(target.href, { waitUntil: "load", timeout: 120_000 });
    // The planner's route code is asked for after the load event. Wait for those requests to stop, but not for
    // ever: a page that keeps asking has still had the server transform what it asked for.
    const quiet = await page.waitForLoadState("networkidle", { timeout: 30_000 }).then(() => true, () => false);

    doing = "leave the planner's page";
    await context.setOffline(true);
    await page.goto("about:blank", { timeout: 30_000 });
    return { api: found, quiet };
  };

  // One limit over the whole of it, since not every step above has one of its own.
  let overdue: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_resolve, reject) => {
    overdue = setTimeout(() => { reject(new Error("it had not finished after four minutes")); }, 240_000);
  });
  let warmed: { readonly api: URL; readonly quiet: boolean };
  // Its browser is closed on every path before this settles, so none is left running while the cases do.
  const graphics = sayTheGraphicsAreWarm();
  const warming = warm();
  // Should the limit come first, the browser is closed under the rest of it: that later failure is not news.
  void warming.catch(() => undefined);
  try {
    warmed = await Promise.race([warming, tooLong]);
  } catch (error) {
    const reason = (error instanceof Error ? error.message.split("\n")[0] ?? "" : String(error)).replace(/\.$/u, "");
    throw new Error(`${WARM_UP}, for ${target.href}, could not ${doing}: ${reason}. No case has run.`, { cause: error });
  } finally {
    clearTimeout(overdue);
    await open.browser?.close();
    // Its own browser is closed by itself, within its own limit; a failed warm-up still waits for that.
    await graphics;
  }
  if (pastTheRoute.size > 0) {
    throw new Error(`${WARM_UP}, for ${target.href}, asked past its route for something other than a read of the development server: ${[...pastTheRoute].join(", ")}. No case has run.`);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const turnedAway = refused.size === 0 ? "nothing was asked of anything else" : `refused before they left: ${[...refused].join(", ")}`;
  const did = warmed.quiet
    ? `Warmed the development server at ${target.origin} before the first case`
    : `Loaded the planner's page from ${target.origin} before the first case, though its requests had not stopped after half a minute`;
  report(`${did}: ${seconds} s; ${turnedAway}. The app's API is at ${warmed.api.href}. ${await graphics}`);
}
