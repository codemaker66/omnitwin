import { TIMING } from "../core/protocol/timing.js";
import type { SignInPort, SignInState, TokenAnswer } from "../ports/index.js";

// ---------------------------------------------------------------------------
// Who is signed in, asked of the sign-in library itself (contract 3.1). Signed
// out means one thing: the library is ready and holds no session. Loading,
// failing, working only in part and giving no token say nothing of the person.
// ---------------------------------------------------------------------------

/** The sign-in library's own object, as far as the bridge uses it (`Clerk` of @clerk/clerk-js 6). */
export interface SignInLibrary {
  /** "loading", "ready", "degraded" or "error". Degraded is up without its server: a session it holds is one, and none is no answer. */
  readonly status: string;
  readonly user: { readonly id: string; readonly fullName?: string | null; readonly primaryEmailAddress?: { readonly emailAddress: string } | null } | null | undefined;
  /** Undefined while one session is taking the place of another. */
  readonly session: { getToken(options: { readonly skipCache: boolean }): Promise<string | null> } | null | undefined;
  load(): Promise<void>;
  addListener(listener: () => void): () => void;
}

/** For a browser in which nobody has signed in: the library is not fetched, and a plan opens without waiting for it. */
export const nobodySignedIn = (here: SignInPort["here"]): SignInPort => ({
  state: () => ({ kind: "signed-out" }),
  token: () => Promise.resolve({ kind: "signed-out" }),
  onChange: () => () => undefined,
  here,
});

/** The cookies the library keeps beside a session on this site, as the web application reads them (lib/clerk-session-hint.ts). Each holds when its session began or ended, and "0" for none. */
const sessionsIn = (cookies: string): readonly string[] => cookies.split("; ").filter((cookie) => {
  const at = cookie.indexOf("=");
  const [name, value] = [cookie.slice(0, at), cookie.slice(at + 1)];
  return at > 0 && (name === "__client_uat" || name.startsWith("__client_uat_")) && value !== "" && value !== "0";
});
export const maybeSignedIn = (cookies: string): boolean => sessionsIn(cookies).length > 0;

/** By those cookies, as they stood when the page opened and as they stand when it is asked. */
export function signedInHere(cookies: () => string): SignInPort["here"] {
  const atOpening = sessionsIn(cookies());
  return () => {
    const now = sessionsIn(cookies());
    if (now.length === 0) return "nobody";
    return now.some((cookie) => !atOpening.includes(cookie)) ? "since" : "unsure";
  };
}

/** Longer than a name is on any page. */
const NAME_LENGTH = 80;
function nameOf(user: NonNullable<SignInLibrary["user"]>): { readonly name?: string } {
  const name = (user.fullName ?? "").trim() || (user.primaryEmailAddress?.emailAddress ?? "").trim();
  return name === "" || name.length > NAME_LENGTH ? {} : { name };
}

function stateOf(library: SignInLibrary | null, failed: boolean): SignInState {
  if (library === null || library.status === "loading") return { kind: failed ? "failing" : "loading" };
  const { status, user, session } = library;
  if (session !== null && session !== undefined && user !== null && user !== undefined) return { kind: "signed-in", personId: user.id, ...nameOf(user) };
  if (session === undefined && status === "ready") return { kind: "loading" };
  return { kind: status === "ready" ? "signed-out" : "failing" };
}

/** `fetchLibrary` brings the library's object into the page, each time it is asked, and rejects when it cannot. */
export function librarySignIn(fetchLibrary: () => Promise<SignInLibrary>, here: SignInPort["here"]): SignInPort {
  let library: SignInLibrary | null = null;
  let failed = false;
  let starting: Promise<void> | null = null;
  let last = "";
  const listeners = new Set<(state: SignInState) => void>();

  const look = (): void => {
    const state = stateOf(library, failed);
    const text = JSON.stringify(state);
    if (text === last) return;
    last = text;
    for (const listener of [...listeners]) listener(state);
  };
  const start = async (): Promise<void> => {
    try {
      if (library === null) {
        library = await fetchLibrary();
        library.addListener(look);
      }
      await library.load();
      failed = false;
    } catch {
      failed = true;
    }
    starting = null;
    look();
  };
  /** Begun once, and again for the next request after a time it failed: a request that is sent again is what tries it again. */
  const started = (): Promise<void> => {
    const state = stateOf(library, failed).kind;
    if (starting === null && (library === null || state === "failing")) starting = start();
    return starting ?? Promise.resolve();
  };
  const ask = async (fresh: boolean): Promise<TokenAnswer> => {
    await started();
    const state = stateOf(library, failed);
    if (state.kind === "signed-out") return { kind: "signed-out" };
    const token = await library?.session?.getToken({ skipCache: fresh });
    if (typeof token === "string" && token !== "") return { kind: "token", token };
    return { kind: stateOf(library, failed).kind === "signed-out" ? "signed-out" : "none" };
  };

  void started();
  return {
    state: () => stateOf(library, failed),
    // The library goes on trying for minutes, and says so to nobody. A request has ten seconds.
    token: (fresh) => new Promise<TokenAnswer>((resolve) => {
      const limit = setTimeout(() => { resolve({ kind: "none" }); }, TIMING.requestLimitMs);
      ask(fresh).catch((): TokenAnswer => ({ kind: "none" })).then((answer) => {
        clearTimeout(limit);
        resolve(answer);
      }, () => undefined);
    }),
    onChange: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    here,
  };
}
