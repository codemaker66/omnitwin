import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { librarySignIn, maybeSignedIn, nobodySignedIn, signedInHere, type SignInLibrary } from "../../browser/sign-in.js";
import { signInHost, signInScript } from "../../browser/sign-in-script.js";
import type { SignInState, TokenAnswer } from "../../ports/index.js";
import { later } from "./made-up-browser.js";

const web = (path: string): URL => new URL(`../../../../web/src/${path}`, import.meta.url);

/** The library as the page meets it: up, half up, down, with a session, without one, or between two. */
class MadeUpLibrary implements SignInLibrary {
  status = "loading";
  user: { readonly id: string } | null | undefined = undefined;
  session: SignInLibrary["session"] = undefined;
  loads = 0;
  readonly asked: boolean[] = [];
  onLoad: () => Promise<void> = () => Promise.resolve();
  private readonly listeners = new Set<() => void>();

  load(): Promise<void> {
    this.loads += 1;
    return this.onLoad();
  }
  addListener(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  become(status: string, person: string | null | undefined, token: () => Promise<string | null> = () => Promise.resolve("a token")): void {
    this.status = status;
    this.user = person === null || person === undefined ? person : { id: person };
    this.session = person === null || person === undefined ? person : { getToken: ({ skipCache }) => { this.asked.push(skipCache); return token(); } };
    for (const listener of [...this.listeners]) listener();
  }
}
const settled = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0); };
/** What an answer is after some time, or "still waiting". */
async function after(ms: number, answer: Promise<TokenAnswer>): Promise<TokenAnswer | "still waiting"> {
  let heard: TokenAnswer | "still waiting" = "still waiting";
  void answer.then((what) => { heard = what; });
  await vi.advanceTimersByTimeAsync(ms);
  return heard;
}

const HERE = (): "nobody" => "nobody";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("who is signed in", () => {
  it("is not known until the library is up, and then it is what the library says", async () => {
    const [library, brought] = [new MadeUpLibrary(), later<SignInLibrary>()];
    const signIn = librarySignIn(() => brought.promise, HERE);
    const heard: SignInState[] = [];
    signIn.onChange((state) => { heard.push(state); });
    expect(signIn.state()).toEqual({ kind: "loading" });
    library.onLoad = () => { library.become("ready", "user_1"); return Promise.resolve(); };
    brought.resolve(library);
    await settled();
    expect(signIn.state()).toEqual({ kind: "signed-in", personId: "user_1" });
    library.become("ready", "user_1");
    library.become("ready", undefined);
    library.become("ready", "user_2");
    library.become("ready", null);
    expect(heard).toEqual([{ kind: "signed-in", personId: "user_1" }, { kind: "loading" }, { kind: "signed-in", personId: "user_2" }, { kind: "signed-out" }]);
  });

  it.each([
    ["it could not start", "error", undefined, { kind: "failing" }],
    ["it is up without its server, and holds no session", "degraded", null, { kind: "failing" }],
    ["it is up without its server, and holds one", "degraded", "user_1", { kind: "signed-in", personId: "user_1" }],
    ["it is up and holds none", "ready", null, { kind: "signed-out" }],
  ])("only a library that is ready and holds no session says that nobody is: %s", async (_what, status, person, state) => {
    const library = new MadeUpLibrary();
    library.onLoad = () => { library.become(status, person); return status === "error" ? Promise.reject(new Error("no")) : Promise.resolve(); };
    const signIn = librarySignIn(() => Promise.resolve(library), HERE);
    await settled();
    expect(signIn.state()).toEqual(state);
  });

  it.each([
    ["their own name", { fullName: " Anna Drummond ", primaryEmailAddress: { emailAddress: "anna@example.test" } }, "Anna Drummond"],
    ["with no name, their address", { fullName: null, primaryEmailAddress: { emailAddress: "anna@example.test" } }, "anna@example.test"],
    ["with a name of nothing but spaces, their address", { fullName: "  ", primaryEmailAddress: { emailAddress: "anna@example.test" } }, "anna@example.test"],
    ["with neither, none", { fullName: "", primaryEmailAddress: null }, undefined],
    ["longer than a line has room for, none", { fullName: "A".repeat(81) }, undefined],
  ])("is called by what their account has: %s", async (_what, has, name) => {
    const library = new MadeUpLibrary();
    library.onLoad = () => { library.become("ready", "user_1"); library.user = { id: "user_1", ...has }; return Promise.resolve(); };
    const signIn = librarySignIn(() => Promise.resolve(library), HERE);
    await settled();
    expect(signIn.state()).toEqual({ kind: "signed-in", personId: "user_1", ...(name === undefined ? {} : { name }) });
  });

  it.each([
    ["nobody was, and nobody is", "", "", "nobody"],
    ["nobody was, and the cookie says so", "__client_uat=0; a=1", "__client_uat=0", "nobody"],
    ["nobody was, and somebody has since", "__client_uat=0", "a=1; __client_uat=1766600000", "since"],
    ["there was a session that this page does not go by, and it is still the one", "__client_uat=1766600000", "__client_uat=1766600000; a=2", "unsure"],
    ["another session has begun since", "__client_uat=1766600000", "__client_uat=1766600999", "since"],
    ["one has ended since", "__client_uat=1766600000", "__client_uat=0", "nobody"],
  ])("in another tab, as the browser's cookies have it: %s", (_what, before, now, answer) => {
    let cookies = before;
    const here = signedInHere(() => cookies);
    cookies = now;
    expect(here()).toBe(answer);
  });

  it("a library that did not come is asked for again by the next request, and by nothing else", async () => {
    const library = new MadeUpLibrary();
    library.onLoad = () => { library.become("ready", "user_1"); return Promise.resolve(); };
    let tries = 0;
    const signIn = librarySignIn(() => {
      tries += 1;
      return tries < 3 ? Promise.reject(new Error("no connection")) : Promise.resolve(library);
    }, HERE);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([signIn.state(), tries]).toEqual([{ kind: "failing" }, 1]);
    expect(await after(0, signIn.token(false))).toEqual({ kind: "none" });
    expect(await after(0, signIn.token(false))).toEqual({ kind: "token", token: "a token" });
    expect([signIn.state(), tries]).toEqual([{ kind: "signed-in", personId: "user_1" }, 3]);
  });
});

describe("a token", () => {
  const signedIn = async (token?: () => Promise<string | null>): Promise<{ readonly library: MadeUpLibrary; readonly signIn: ReturnType<typeof librarySignIn> }> => {
    const library = new MadeUpLibrary();
    library.onLoad = () => { library.become("ready", "user_1", token); return Promise.resolve(); };
    const signIn = librarySignIn(() => Promise.resolve(library), HERE);
    await settled();
    return { library, signIn };
  };

  it("is a new one when a new one is asked for, and else the one the library has", async () => {
    const { library, signIn } = await signedIn();
    await after(0, signIn.token(false));
    await after(0, signIn.token(true));
    expect([library.asked, library.loads]).toEqual([[false, true], 1]);
  });

  it("past ten seconds, the wait for the library included, there is none, and that is not signed out", async () => {
    const { signIn } = await signedIn(() => new Promise(() => undefined));
    const answer = signIn.token(false);
    expect(await after(9_999, answer)).toBe("still waiting");
    expect(await after(1, answer)).toEqual({ kind: "none" });
    const never = librarySignIn(() => new Promise(() => undefined), HERE);
    expect(await after(10_000, never.token(false))).toEqual({ kind: "none" });
  });

  it.each([
    ["the library throws, as it does off the line", () => Promise.reject(new Error("offline"))],
    ["the library holds a session and gives no token", () => Promise.resolve(null)],
    ["the library gives an empty one", () => Promise.resolve("")],
  ])("that does not come says nothing of the person: %s", async (_what, token) => {
    const { signIn } = await signedIn(token);
    expect(await after(0, signIn.token(false))).toEqual({ kind: "none" });
  });

  it("asked for as the session ends is the end of the sign-in", async () => {
    const { library, signIn } = await signedIn(() => { library.become("ready", null); return Promise.resolve(null); });
    expect(await after(0, signIn.token(false))).toEqual({ kind: "signed-out" });
    expect(await after(0, signIn.token(false))).toEqual({ kind: "signed-out" });
  });

  it("is never asked for where nobody has signed in", async () => {
    const signIn = nobodySignedIn(HERE);
    expect([signIn.state(), await signIn.token(true)]).toEqual([{ kind: "signed-out" }, { kind: "signed-out" }]);
  });
});

describe("the library in a page of its own", () => {
  it("the cookie beside a session is read as the web application reads it", async () => {
    const { hasLikelyClerkSession } = await import(web("lib/clerk-session-hint.ts").href) as { readonly hasLikelyClerkSession: () => boolean };
    const jars = ["", "__client_uat=0", "__client_uat=1766600000", "a=1; __client_uat_x1=1766600000; b=2", "__client_uat=", "__client_uat", "my__client_uat=5", "__session=abc", "a=__client_uat=5"];
    try {
      expect(jars.map(maybeSignedIn)).toEqual(jars.map((cookie) => {
        vi.stubGlobal("document", { cookie });
        return hasLikelyClerkSession();
      }));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(jars.map(maybeSignedIn)).toEqual([false, false, true, true, false, false, false, false, false]);
  });

  it("the public key names the library's host, and nothing that is not a host's name is taken for one", () => {
    const key = (host: string): string => `pk_live_${Buffer.from(host).toString("base64")}`;
    expect([key("clerk.venue.example$"), key("clerk.venue.example"), key("evil.example/x$"), key("a b$"), "pk_live_", "sk_live_abc", ""].map(signInHost))
      .toEqual(["clerk.venue.example", null, null, null, null, null, null]);
  });

  it("the script comes from there, a failed one is taken away and asked for at a new address, and one that is there is not fetched again", async () => {
    const publicKey = `pk_test_${Buffer.from("clerk.venue.example$").toString("base64")}`;
    type MadeUpScript = EventTarget & { src?: string; removed?: boolean; readonly attributes: Map<string, string> };
    const scripts: MadeUpScript[] = [];
    // One answer for every kind of element the page can ask for.
    const elementOf = (made: object): never => made as never;
    const madeUpOf = (node: object | string): MadeUpScript => node as MadeUpScript;
    const window: { library?: SignInLibrary } = {};
    const script = signInScript(publicKey, {
      library: () => window.library,
      document: {
        createElement: () => elementOf(Object.assign(new EventTarget(), {
          attributes: new Map<string, string>(),
          setAttribute(this: { attributes: Map<string, string> }, name: string, value: string) { this.attributes.set(name, value); },
          remove(this: { removed?: boolean }) { this.removed = true; },
        })),
        head: { append: (node) => { scripts.push(madeUpOf(node)); } },
      },
    });
    const first = script?.();
    scripts[0]?.dispatchEvent(new Event("error"));
    await expect(first).rejects.toThrow("The sign-in library did not load");
    const second = script?.();
    window.library = new MadeUpLibrary();
    scripts[1]?.dispatchEvent(new Event("load"));
    expect(await second).toBe(window.library);
    expect(await script?.()).toBe(window.library);
    expect(scripts.map(({ src, removed, attributes }) => [src, removed, attributes.get("data-clerk-publishable-key")])).toEqual([
      ["https://clerk.venue.example/npm/@clerk/clerk-js@6/dist/clerk.browser.js", true, publicKey],
      ["https://clerk.venue.example/npm/@clerk/clerk-js@6/dist/clerk.browser.js?again=1", undefined, publicKey],
    ]);
  });

  it("without a key there is no library to bring", () => {
    expect(signInScript("", { library: () => undefined, document: {} as Document })).toBeNull();
    // The version the web application's own package asks for: when that moves on, so does this.
    const wanted = (JSON.parse(readFileSync(new URL("../package.json", web("")), "utf8")) as { dependencies: Record<string, string> }).dependencies["@clerk/react"];
    expect(wanted?.split(".")[0]).toBe("6");
  });
});
