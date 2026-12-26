import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Window as HappyWindow } from "happy-dom";
import { requestClerkScripts } from "../clerk-scripts.js";

// The test's document fetches no script: it says at once that each has come,
// so that a test decides for itself when one has not.
const settings = window.happyDOM.settings as typeof window.happyDOM.settings
  & Pick<HappyWindow["happyDOM"]["settings"], "handleDisabledFileLoadingAsSuccess">;
const asItWas = settings.handleDisabledFileLoadingAsSuccess;
beforeAll(() => { settings.handleDisabledFileLoadingAsSuccess = true; });
afterAll(() => { settings.handleDisabledFileLoadingAsSuccess = asItWas; });

/** A made-up key for a made-up host, in Clerk's own form: the host and a "$", in base 64. */
const KEY = `pk_live_${btoa("clerk.example.test$")}`;

const scripts = (): HTMLScriptElement[] => [...document.head.querySelectorAll<HTMLScriptElement>("script[data-clerk-publishable-key]")];
const connections = (): HTMLLinkElement[] => [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="preconnect"]')];

afterEach(() => {
  vi.unstubAllGlobals();
  for (const tag of [...scripts(), ...connections()]) tag.remove();
});

describe("requestClerkScripts", () => {
  // Clerk's loader looks for exactly these markers and keys before adding tags
  // of its own (@clerk/shared, loadClerkJsScript). Without them each script
  // would be fetched and run twice.
  it("adds the two scripts the provider would, marked as its loader expects, and the connection its answers use", () => {
    requestClerkScripts(KEY);
    const [clerk, form] = scripts();
    expect(scripts()).toHaveLength(2);
    expect(clerk?.src).toMatch(/^https:\/\/clerk\.example\.test\/npm\/@clerk\/clerk-js@\d+\/dist\/clerk\.browser\.js$/u);
    expect(form?.src).toMatch(/^https:\/\/clerk\.example\.test\/npm\/@clerk\/ui@\d+\/dist\/ui\.browser\.js$/u);
    expect(clerk?.hasAttribute("data-clerk-js-script")).toBe(true);
    expect(form?.hasAttribute("data-clerk-ui-script")).toBe(true);
    for (const script of scripts()) {
      expect(script.async).toBe(true);
      expect(script.crossOrigin).toBe("anonymous");
      expect(script.getAttribute("data-clerk-publishable-key")).toBe(KEY);
    }
    expect(connections().map((link) => [link.getAttribute("href"), link.crossOrigin])).toEqual([["https://clerk.example.test", "use-credentials"]]);
  });

  it("asks once, however often someone reaches for the link", () => {
    requestClerkScripts(KEY);
    requestClerkScripts(KEY);
    expect(scripts()).toHaveLength(2);
    expect(connections()).toHaveLength(1);
  });

  // Clerk's own tags have no marker: a staff page's, say, before signing out
  // brings the person to the sign-in page.
  it("never asks again for a script that Clerk is bringing itself", () => {
    const own = document.createElement("script");
    own.src = "https://clerk.example.test/npm/@clerk/clerk-js@6/dist/clerk.browser.js";
    own.setAttribute("data-clerk-publishable-key", KEY);
    document.head.append(own);
    requestClerkScripts(KEY);
    expect(scripts().map((script) => script.src.split("/").at(-1))).toEqual(["clerk.browser.js", "ui.browser.js"]);
  });

  // Its loader takes a tag away as soon as the script has run (@clerk/shared, loadScript).
  it("nor for one that has run here, of which only what it left on the window is still to be seen", () => {
    vi.stubGlobal("Clerk", {});
    requestClerkScripts(KEY);
    expect(scripts().map((script) => script.src.split("/").at(-1))).toEqual(["ui.browser.js"]);
    scripts()[0]?.remove();
    vi.stubGlobal("__internal_ClerkUICtor", () => undefined);
    requestClerkScripts(KEY);
    expect(scripts()).toEqual([]);
  });

  // Asked for ahead on a train, say: the page opened later must be able to ask again.
  it("leaves nothing behind for a script that did not come", () => {
    requestClerkScripts(KEY);
    scripts()[0]?.dispatchEvent(new Event("error"));
    expect(scripts().map((script) => script.src.split("/").at(-1))).toEqual(["ui.browser.js"]);
    requestClerkScripts(KEY);
    expect(scripts()).toHaveLength(2);
  });

  it.each(["", "pk_live_localbuildcheck", "not a key"])("asks for nothing with the stand-in key %j", (key) => {
    requestClerkScripts(key);
    expect(scripts()).toEqual([]);
    expect(connections()).toEqual([]);
  });
});
