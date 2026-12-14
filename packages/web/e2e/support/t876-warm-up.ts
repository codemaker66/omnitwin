import { chromium, type FullConfig } from "@playwright/test";

const THIS_MACHINE = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * A global setup, used when E2E_WARM_UP is set: loads the planner's page once before any case runs.
 *
 * A freshly started development server has transformed little of the app when Playwright finds it answering, so
 * whichever case runs first waits for it inside its own time limit: about five seconds on the slower hosted runners,
 * where the fullest planner cases have less than that in hand. Loading the page here takes that wait out of every
 * case's time. Each case still opens the planner for itself, in a context of its own.
 *
 * The page it loads is the real planner, which asks the API for a layout and can save one. So nothing but the
 * development server may answer it, and that only by reading: every request to another origin (the API has its own),
 * every request that is not a GET or a HEAD, and every socket to another host is refused before it leaves, and the
 * setup fails if anything else was answered all the same. It is for a server on this machine and refuses any other.
 */
export default async function warmTheServer(config: FullConfig): Promise<void> {
  const baseURL = config.projects[0]?.use.baseURL;
  if (baseURL === undefined) throw new Error("The browser shards' warm-up (E2E_WARM_UP) has no base URL to load. No case has run.");
  const target = new URL("/plan/warm-up", baseURL);
  if (!THIS_MACHINE.has(target.hostname)) {
    throw new Error(`The browser shards' warm-up (E2E_WARM_UP) is for a development server on this machine, and ${target.origin} is not one. No case has run.`);
  }
  const readFromTheServer = (url: string, method: string): boolean =>
    new URL(url).origin === target.origin && (method === "GET" || method === "HEAD");

  const started = Date.now();
  const refused = new Set<string>();
  const answeredFromElsewhere = new Set<string>();
  let quiet = true;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", async (route) => {
      const request = route.request();
      if (readFromTheServer(request.url(), request.method())) {
        await route.continue();
        return;
      }
      refused.add(`${request.method()} ${new URL(request.url()).origin}`);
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
    try {
      await page.goto(target.href, { waitUntil: "load", timeout: 120_000 });
    } catch (error) {
      const reason = error instanceof Error ? error.message.split("\n")[0] ?? "" : String(error);
      throw new Error(`The browser shards' warm-up could not load ${target.href}: ${reason} No case has run.`);
    }
    // The planner's route code is asked for after the load event. Wait for those requests to stop, but not for ever:
    // a page that keeps asking has still had the server transform what it asked for.
    quiet = await page.waitForLoadState("networkidle", { timeout: 60_000 }).then(() => true, () => false);
  } finally {
    await browser.close();
  }
  if (answeredFromElsewhere.size > 0) {
    throw new Error(`The browser shards' warm-up was answered by something other than the development server at ${target.origin}: ${[...answeredFromElsewhere].join(", ")}. No case has run.`);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const turnedAway = refused.size === 0 ? "nothing was asked of anything else" : `refused before they left: ${[...refused].join(", ")}`;
  console.log(quiet
    ? `Warmed the development server at ${target.origin} before the first case: ${seconds} s; ${turnedAway}.`
    : `Loaded the planner's page from ${target.origin} before the first case, though its requests had not stopped after a minute: ${seconds} s; ${turnedAway}.`);
}
