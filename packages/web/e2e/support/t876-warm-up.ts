import { chromium } from "@playwright/test";

const THIS_MACHINE = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** An empty page on the server's origin, answered here and never by the server. */
const EMPTY_PAGE = "/e2e-warm-up-empty-page";
/** The app's own module that says where its API is; the development server serves it. */
const WHERE_THE_API_IS = "/src/config/env.ts";
const WARM_UP = "The browser shards' warm-up (T876_GLOBAL_WARM)";

/** The part of Playwright's resolved configuration this reads. */
interface WithBaseUrl {
  readonly projects: readonly { readonly use: { readonly baseURL?: string | undefined } }[];
}

/**
 * A global setup, used when E2E_WARM_UP is set: loads the planner's page once before any case runs.
 *
 * A freshly started development server has transformed little of the app when Playwright finds it answering, so
 * whichever case runs first waits for it inside its own time limit: about five seconds on the slower hosted runners,
 * where the fullest planner cases have less than that in hand. Loading the page here takes that wait out of every
 * case's time. Each case still opens the planner for itself, in a context of its own.
 *
 * The page it loads is the real planner, which asks the API for a layout and can save one, so only the development
 * server may answer it, and only by reading. Refused before it leaves: every request to another origin (the API has
 * one of its own), every request that is not a GET or a HEAD, every request under the API's address should that ever
 * be served through the development server, and every socket to another host. The page is taken offline and left
 * before the browser closes, so that what a planner sends as its page goes is refused too. The setup then fails if
 * anything else was answered all the same. It is for a development server on this machine and refuses any other.
 */
export default async function warmTheServer(config: WithBaseUrl): Promise<void> {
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

  const started = Date.now();
  const refused = new Set<string>();
  const answeredFromElsewhere = new Set<string>();
  let quiet = true;
  const browser = await chromium.launch();
  try {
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
      if (new URL(socket.url()).host === target.host) {
        socket.connectToServer();
        return;
      }
      refused.add(`a socket to ${new URL(socket.url()).host}`);
      void socket.close();
    });
    context.on("response", (response) => {
      const request = response.request();
      if (!readFromTheServer(response.url(), request.method())) answeredFromElsewhere.add(`${request.method()} ${new URL(response.url()).origin}`);
    });
    const page = await context.newPage();
    page.on("dialog", (dialog) => { void dialog.accept(); });
    try {
      await page.goto(new URL(EMPTY_PAGE, target.origin).href, { waitUntil: "load", timeout: 30_000 });
      const said = await page.evaluate<unknown>(`import(${JSON.stringify(WHERE_THE_API_IS)}).then((module) => module.API_URL)`);
      if (typeof said !== "string") throw new Error(`${WHERE_THE_API_IS} did not say where the app's API is`);
      api = new URL(said, target.origin);
      if (api.origin === target.origin && api.pathname === "/") {
        throw new Error("the app's API is served from the root of the development server, so its answers cannot be told from the server's own files");
      }
      await page.goto(target.href, { waitUntil: "load", timeout: 60_000 });
      // The planner's route code is asked for after the load event. Wait for those requests to stop, but not for
      // ever: a page that keeps asking has still had the server transform what it asked for.
      quiet = await page.waitForLoadState("networkidle", { timeout: 30_000 }).then(() => true, () => false);
      await context.setOffline(true);
      await page.goto("about:blank", { timeout: 30_000 });
    } catch (error) {
      const reason = (error instanceof Error ? error.message.split("\n")[0] ?? "" : String(error)).replace(/\.$/u, "");
      throw new Error(`${WARM_UP} could not load ${target.href}: ${reason}. No case has run.`);
    }
  } finally {
    await browser.close();
  }
  if (answeredFromElsewhere.size > 0) {
    throw new Error(`${WARM_UP} was answered by something other than a read of the development server at ${target.origin}: ${[...answeredFromElsewhere].join(", ")}. No case has run.`);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const turnedAway = refused.size === 0 ? "nothing was asked of anything else" : `refused before they left: ${[...refused].join(", ")}`;
  const apiIs = api === null ? "" : ` The app's API is at ${api.href}.`;
  console.log(quiet
    ? `Warmed the development server at ${target.origin} before the first case: ${seconds} s; ${turnedAway}.${apiIs}`
    : `Loaded the planner's page from ${target.origin} before the first case, though its requests had not stopped after half a minute: ${seconds} s; ${turnedAway}.${apiIs}`);
}
