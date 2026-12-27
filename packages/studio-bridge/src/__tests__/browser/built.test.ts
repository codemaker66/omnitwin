import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Open } from "../../browser/open.js";
import type { PageSettings } from "../../browser/parts.js";
import { PLAN } from "../../model/protocol/made-up.js";
import { annasPlan, browser, decode, pageOf, planIn, roomOf, SETTINGS } from "./a-studio-page.js";

// The one file that people's browsers are given, made as a release makes it and run as a page runs it.

interface Builder {
  readonly LIMIT_KB: number;
  settingsFrom(env: Readonly<Record<string, string | undefined>>): PageSettings;
  moduleFor(settings: PageSettings): Promise<string>;
}
const builder = await import(new URL("../../../scripts/build.mjs", import.meta.url).href) as Builder;
const NAMES = { VITE_API_URL: SETTINGS.api, VITE_CLERK_PUBLISHABLE_KEY: SETTINGS.signInKey };

describe("the built module", () => {
  let code = "";
  // A slow disk takes longer over the build than the ten seconds that is given otherwise.
  beforeAll(async () => { code = await builder.moduleFor(builder.settingsFrom(NAMES)); }, 120_000);
  afterAll(() => { Reflect.deleteProperty(globalThis, "window"); });

  it("imports nothing, does nothing by being loaded, and opens a plan with the settings it was built with", async () => {
    // A module from an address of this kind can import no other: one that still had to would not load.
    const { open, ...more } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`) as { readonly open: Open };
    expect(Object.keys(more)).toEqual([]);
    const made = pageOf(browser(annasPlan()), { opens: open });
    Object.defineProperty(globalThis, "window", { value: made.page, configurable: true });
    const plan = planIn(await open({ ref: PLAN, page: "3d", decode }));
    expect([plan.status.get().words, roomOf(plan).objects.length, made.sent.map(({ path }) => path)]).toEqual(["Saved", 2, [`/plans/${PLAN}`]]);
  });

  it("is no larger than a visitor is asked to wait for", () => {
    expect(gzipSync(code).length / 1024).toBeLessThan(builder.LIMIT_KB);
  });
});

describe("what it is built with", () => {
  it("the web application's own two settings, the address with or without a slash at its end", () => {
    expect([builder.settingsFrom(NAMES), builder.settingsFrom({ ...NAMES, VITE_API_URL: `${SETTINGS.api}/` })]).toEqual([SETTINGS, SETTINGS]);
    expect(builder.settingsFrom({ ...NAMES, VITE_API_URL: "http://localhost:3001" }).api).toBe("http://localhost:3001");
  });

  it.each([
    [{ VITE_API_URL: undefined }, "VITE_API_URL is not set"],
    [{ VITE_API_URL: " " }, "VITE_API_URL is not set"],
    [{ VITE_API_URL: "api.example" }, "VITE_API_URL is not an address"],
    [{ VITE_API_URL: "http://api.example" }, "VITE_API_URL is not an https address"],
    [{ VITE_API_URL: "https://api.example/v1" }, "VITE_API_URL is more than the address of a server"],
    [{ VITE_CLERK_PUBLISHABLE_KEY: undefined }, "VITE_CLERK_PUBLISHABLE_KEY is not set"],
    [{ VITE_CLERK_PUBLISHABLE_KEY: "sk_live_abc" }, "VITE_CLERK_PUBLISHABLE_KEY is not a publishable key"],
    [{ VITE_CLERK_PUBLISHABLE_KEY: "pk_live_localbuildcheck" }, "VITE_CLERK_PUBLISHABLE_KEY names no sign-in server"],
  ])("without a setting that works there is no module: %o", (wrong, says) => {
    expect(() => builder.settingsFrom({ ...NAMES, ...wrong })).toThrow(says);
  });
});
