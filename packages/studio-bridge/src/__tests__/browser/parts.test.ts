import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PlanViewTokenSchema } from "@omnitwin/types";
import { browserParts, deviceParts, randomId, randomToken, type BrowserWindow } from "../../browser/parts.js";
import { MadeUpStorage, MadeUpWindow, named } from "./made-up-browser.js";

const KEY = `pk_test_${Buffer.from("clerk.venue.example$").toString("base64")}`;
const SETTINGS = { api: "https://api.example", signInKey: KEY };
const STUDIO = { decode: () => null, busy: null, version: "made-up" };

const windowOf = (page: object): BrowserWindow => page as BrowserWindow;
/** A window with a cookie jar, and every script that was put into it. */
function windowWith(cookie: string, more: object = {}): { readonly page: BrowserWindow; readonly scripts: unknown[] } {
  const scripts: unknown[] = [];
  const document = Object.assign(new EventTarget(), {
    cookie, visibilityState: "visible", head: { append: (node: unknown) => { scripts.push(node); } },
    createElement: () => Object.assign(new EventTarget(), { setAttribute: () => undefined, remove: () => undefined }),
  });
  const page = Object.defineProperties(new MadeUpWindow(new MadeUpStorage()), {
    ...Object.getOwnPropertyDescriptors({ document, crypto: webcrypto, navigator: { onLine: true }, location: { href: "https://venue.example/studio/?plan=ABC234" } }),
    // As they are given: one that throws when it is asked for throws then, and not here.
    ...Object.getOwnPropertyDescriptors(more),
  });
  return { page: windowOf(page), scripts };
}

describe("a page's own parts", () => {
  it.each([
    ["nobody has ever signed in here", "", false, "signed-out", 0],
    ["the last session has ended", "__client_uat=0", false, "signed-out", 0],
    ["the cookie says that there may be a session", "__client_uat=1766600000", false, "loading", 1],
    ["this browser remembers a person", "", true, "loading", 1],
  ] as const)("the sign-in library is brought in only where it may have something to say: %s", async (_what, cookie, knowsSomebody, kind, count) => {
    const { page, scripts } = windowWith(cookie);
    const parts = browserParts(page, SETTINGS, deviceParts(page), { studio: STUDIO, knowsSomebody });
    await Promise.resolve();
    expect([parts.signIn.state().kind, scripts.length]).toEqual([kind, count]);
  });

  it("a browser that refuses the page its database, its locks and its cookies still opens it", async () => {
    const refuse = (): never => { throw named("SecurityError"); };
    const { page } = windowWith("", {
      get indexedDB() { return refuse(); },
      navigator: { onLine: true, get locks() { return refuse(); } },
      document: Object.defineProperty(Object.assign(new EventTarget(), { visibilityState: "visible" }), "cookie", { get: refuse }),
    });
    const parts = browserParts(page, SETTINGS, deviceParts(page), { studio: STUDIO, knowsSomebody: false });
    expect([parts.lock.available, parts.signIn.state().kind]).toEqual([false, "signed-out"]);
    await expect(parts.large.put("a", "1")).rejects.toThrow("no larger store");
  });

  it("an id is a random one of version 4, in small letters, and another each time", () => {
    const ids = Array.from({ length: 200 }, () => randomId((bytes) => { webcrypto.getRandomValues(bytes); }));
    expect(ids.filter((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id))).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("the page's own parts give each link a secret of its own", () => {
    const parts = browserParts(windowWith("").page, SETTINGS, deviceParts(windowWith("").page), { studio: STUDIO, knowsSomebody: false });
    const tokens = Array.from({ length: 50 }, () => parts.newLinkToken());
    expect([new Set(tokens).size, tokens.every((token) => PlanViewTokenSchema.safeParse(token).success)]).toEqual([50, true]);
  });

  it("a link's secret part is 32 random bytes in the letters the platform takes, and another each time", () => {
    const tokens = Array.from({ length: 200 }, () => randomToken((bytes) => { webcrypto.getRandomValues(bytes); }));
    expect(tokens.filter((token) => !PlanViewTokenSchema.safeParse(token).success)).toEqual([]);
    expect(new Set(tokens).size).toBe(tokens.length);
    expect(randomToken((bytes) => { bytes.fill(255); })).toBe(`${"_".repeat(42)}8`);
  });
});
