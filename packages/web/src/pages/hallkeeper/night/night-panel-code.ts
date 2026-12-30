import { useCallback, useEffect, useState } from "react";
import { browserSaysOnline } from "../../../lib/online-status.js";
import { pageStylesInPlace, pageStylesNamed, watchPageStyles } from "../../../lib/page-styles.js";
import { loadAhead, serverAnswers } from "../../../route-error-boundary.js";
import { NIGHTS_INTERVAL_MS } from "./use-nights.js";

// ---------------------------------------------------------------------------
// The night's own code, which the board does without until a night is opened
//
// It is asked for by the board and not by React: a panel that will not load
// says so in its own place and can be asked for again, where a lazy part
// would take the whole board to the recovery screen, or reload it under
// somebody's hands.
//
// The building has no signal in its stair, and that is where a night is
// closed. So the board asks for it as soon as it has a night to open and has
// itself been read, and again on its own rhythm until it is here: from then on
// opening a night needs no connection.
//
// Older browsers hold on to a failure: the same file is then missing for as
// long as the page stands, whatever the connection does since. After a second
// failure the app's own server is asked, and where it answers a new page is
// offered, for only that can bring the panel.
// ---------------------------------------------------------------------------

export type NightCloseComponent = (typeof import("./NightClose.js"))["NightClose"];

let here: NightCloseComponent | null = null;
let pending: Promise<NightCloseComponent> | null = null;
/** How often it has failed on this page. */
let failures = 0;

async function load(): Promise<NightCloseComponent> {
  watchPageStyles();
  const code = loadAhead(() => import("./NightClose.js"));
  // Its own stand in the document as soon as it is asked for.
  const styles = pageStylesNamed();
  const { NightClose } = await code;
  await pageStylesInPlace(styles);
  here = NightClose;
  return NightClose;
}

/** The panel's code, asked for once; after a failure, again. */
export function loadNightClose(): Promise<NightCloseComponent> {
  if (pending === null) {
    const asked = load();
    pending = asked;
    asked.catch(() => { pending = null; failures += 1; });
  }
  return pending;
}

/** Asks for it before anybody has opened a night. Its failure costs nothing: it is asked for again. */
export function loadNightCloseAhead(): void {
  loadNightClose().catch(() => undefined);
}

/** Calls `ask` each minute that the page is in view, as it comes back into view and as the connection does. Returns how to stop. */
function onTheBoardsRhythm(ask: () => void): () => void {
  const inView = (): void => { if (document.visibilityState !== "hidden") ask(); };
  const timer = window.setInterval(inView, NIGHTS_INTERVAL_MS);
  document.addEventListener("visibilitychange", inView);
  window.addEventListener("online", ask);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", inView);
    window.removeEventListener("online", ask);
  };
}

/** Has the code fetched from when it is `wanted`, and goes on asking until it is here. */
export function useNightCloseAhead(wanted: boolean): void {
  useEffect(() => {
    if (!wanted || here !== null) return;
    loadNightCloseAhead();
    return onTheBoardsRhythm(() => { if (here === null) loadNightCloseAhead(); });
  }, [wanted]);
}

export interface NightPanelCode {
  readonly component: NightCloseComponent | null;
  /** Why it is not here: it could not be fetched, or it could not twice and the server answers, so that only a new page would bring it. */
  readonly failed: "unreachable" | "only-a-new-page" | null;
  readonly retry: () => void;
}

export function useNightPanelCode(): NightPanelCode {
  // Held in an object: a component is a function, which state would call.
  const [held, setHeld] = useState<{ readonly component: NightCloseComponent | null; readonly failed: NightPanelCode["failed"] }>(() => ({ component: here, failed: null }));
  const [attempt, setAttempt] = useState(0);
  const missing = held.component === null;
  useEffect(() => {
    if (!missing) return;
    let over = false;
    void loadNightClose().then(
      (component) => { if (!over) setHeld({ component, failed: null }); },
      async () => {
        const onlyANewPage = failures > 1 && browserSaysOnline() && await serverAnswers();
        if (!over) setHeld({ component: null, failed: onlyANewPage ? "only-a-new-page" : "unreachable" });
      },
    );
    return () => { over = true; };
  }, [missing, attempt]);
  // What is said stays while it is asked for again without a press.
  const failed = held.failed !== null;
  useEffect(() => (failed ? onTheBoardsRhythm(() => { setAttempt((count) => count + 1); }) : undefined), [failed]);
  const retry = useCallback((): void => {
    setHeld((current) => ({ ...current, failed: null }));
    setAttempt((count) => count + 1);
  }, []);
  return { ...held, retry };
}
