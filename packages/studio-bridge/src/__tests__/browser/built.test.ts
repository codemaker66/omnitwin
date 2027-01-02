import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Open } from "../../browser/open.js";
import type { PageSettings } from "../../browser/parts.js";
import { PLAN } from "../../model/protocol/made-up.js";
import { annasPlan, browser, decode, move, pageOf, planIn, roomOf, SETTINGS } from "./a-studio-page.js";

// The one file that people's browsers are given, made as a release makes it and run as a page runs it.

interface Builder {
  readonly LIMIT_KB: number;
  settingsFrom(env: Readonly<Record<string, string | undefined>>): PageSettings;
  moduleFor(settings: PageSettings): Promise<string>;
}
const builder = await import(new URL("../../../scripts/build.mjs", import.meta.url).href) as Builder;
const NAMES = { VITE_API_URL: SETTINGS.api, VITE_CLERK_PUBLISHABLE_KEY: SETTINGS.signInKey };

/** What the library that checks the answers has made ready, for every copy of it on a page: its sentences, and the memory it follows circles with. */
const ready = (globalThis as { __zod_globalConfig?: object }).__zod_globalConfig ?? {};
const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const SAVE = `PUT /plans/${PLAN}/document`;
const SEND = `POST /configurations/${PLAN}/review/submit`;

/** The same answer again and again, with one thing in it that is not as it should be: gone, of another kind, or one too many. */
function* brokenOnce(answer: unknown, at = ""): Generator<readonly [string, unknown]> {
  if (typeof answer !== "object" || answer === null) return;
  if (!Array.isArray(answer)) yield [`${at} with one more`, { ...answer, "one more": 1 }];
  for (const [name, part] of Object.entries(answer)) {
    const withIt = (other: unknown): unknown => (Array.isArray(answer) ? answer.map((one: unknown, index) => (String(index) === name ? other : one)) : { ...answer, [name]: other });
    const path = `${at}/${name}`;
    yield [`${path} gone`, withIt(undefined)];
    yield [`${path} of another kind`, withIt([[]])];
    for (const [where, broken] of brokenOnce(part, path)) yield [where, withIt(broken)];
  }
}

/** What somebody sees there in the end, and what they saw instead where it does not come. */
async function until(sees: () => string, what: string): Promise<void> {
  for (let waited = 0; !sees().startsWith(what); waited += 20) {
    if (waited > 10_000) throw new Error(`They see "${sees()}" and not "${what}"`);
    await new Promise((goOn) => { setTimeout(goOn, 20); });
  }
}

describe("the built module", () => {
  let code = "";
  let loads = 0;
  // A slow disk takes longer over the build than the ten seconds that is given otherwise.
  beforeAll(async () => { code = await builder.moduleFor(builder.settingsFrom(NAMES)); }, 120_000);
  /** Loaded as on a page of its own, where nobody else has made anything ready. A module from an address of this kind can import no other: one that still had to would not load. */
  async function loaded(): Promise<Readonly<Record<string, unknown>> & { readonly open: Open }> {
    const had = { ...ready };
    for (const name of Object.keys(had)) Reflect.deleteProperty(ready, name);
    loads += 1;
    const module = await import(`data:text/javascript;base64,${Buffer.from(`${code}\n// ${String(loads)}`).toString("base64")}`) as { readonly open: Open };
    Object.assign(ready, had);
    return { ...module };
  }
  /** A page whose platform answers as it does, but that one kind of answer is changed on its way. */
  function answered(which: string, change: (answer: unknown) => unknown, opens?: Open) {
    const venue = browser({ ...annasPlan({ name: "A made-up plan" }), switches: OPEN });
    const platform = pageOf(venue);
    const fetch = Reflect.get(platform.page, "fetch") as (address: string, init: RequestInit) => Promise<Response>;
    const heard: string[] = [];
    const made = pageOf(venue, {
      ...(opens === undefined ? {} : { opens }),
      window: { fetch: async (address: string, init: RequestInit) => {
        const answer = await fetch(address, init);
        const what = `${init.method ?? ""} ${address.slice(SETTINGS.api.length)}`;
        const body = await answer.json() as unknown;
        // What the venue's diary has beside the plan is asked for at its own time, and is not what is told of here.
        if (!what.endsWith("/around")) heard.push(what);
        return new Response(JSON.stringify(what === which ? change(body) : body), { status: answer.status, headers: { "content-type": "application/json" } });
      } },
    });
    Object.defineProperty(globalThis, "window", { value: made.page, configurable: true });
    return { heard, opening: made.open({ ref: PLAN, page: "3d", decode }) };
  }
  afterAll(() => { Reflect.deleteProperty(globalThis, "window"); });

  it("imports nothing, does nothing by being loaded, and opens a plan with the settings it was built with", async () => {
    const { open, ...more } = await loaded();
    expect(Object.keys(more)).toEqual([]);
    const made = pageOf(browser(annasPlan()), { opens: open });
    Object.defineProperty(globalThis, "window", { value: made.page, configurable: true });
    const plan = planIn(await open({ ref: PLAN, page: "3d", decode }));
    expect([plan.status.get().words, roomOf(plan).objects.length, made.sent.map(({ path }) => path)]).toEqual(["Saved", 2, [`/plans/${PLAN}`]]);
  });

  it("is no larger than a visitor is asked to wait for", () => {
    expect(gzipSync(code).length / 1024).toBeLessThan(builder.LIMIT_KB);
  });

  it("has nothing in it of what the library makes ready by itself, and nothing here reads one of the library's sentences", () => {
    for (const words of ["Too big: expected", "Too small: expected", "Cannot parse a reference cycle"]) expect(code).not.toContain(words);
    // The policy of Studio's page lets no text become code: there the library's quicker check would only be tried, and refused.
    expect(code).not.toMatch(/\b(?:Function|eval)\b/u);
    const source = new URL("../../", import.meta.url);
    const files = ["core/", "browser/", "ports/"].flatMap((folder) => readdirSync(new URL(folder, source), { recursive: true, encoding: "utf8" }).map((name) => `${folder}${name.replaceAll("\\", "/")}`)).filter((name) => name.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(40);
    // What somebody writes to the venue is called a message too.
    const read = [...files, "entry.ts"].filter((name) => /(?<!\bwords)\.message\b|prettifyError|treeifyError|flattenError|formatError|\.(?:format|flatten)\(/u.test(readFileSync(new URL(name, source), "utf8")));
    expect(read).toEqual([]);
  });

  it("a load with anything in it that is not as it should be: the page says what it says with the library whole, and refuses nearly all of them", async () => {
    const load = `GET /plans/${PLAN}`;
    let whole: unknown = null;
    await answered(load, (answer) => { whole = answer; return answer; }).opening;
    const said = async (answer: unknown, opens?: Open): Promise<readonly [string, string]> => {
      const { kind, code: which, words, actions, issues, plan } = await answered(load, () => answer, opens).opening;
      return [kind, JSON.stringify([which, words, actions, issues, plan?.status.get().words, plan?.store.read("room")])];
    };
    const asItIs = await said(whole, (await loaded()).open);
    expect(asItIs).toEqual(await said(whole));
    expect(asItIs[0]).toBe("plan");
    let [played, refused] = [0, 0];
    for (const [what, broken] of brokenOnce(whole)) {
      const here = await said(broken, (await loaded()).open);
      expect(here, what).toEqual(await said(broken));
      played += 1;
      if (here[0] !== "plan") refused += 1;
    }
    expect([played > 60, refused / played > 0.7]).toEqual([true, true]);
  }, 120_000);

  it.each([
    ["as it is", (answer: unknown) => answer, true],
    ["of nothing", () => ({}), false],
    ["with a version in words", (answer: unknown) => ({ data: { ...(answer as { readonly data: object }).data, revision: "2" } }), false],
  ])("the answer to a save %s: only one that is whole is taken for a save, and after any other it is asked again", async (_what, change, saved) => {
    const { heard, opening } = answered(SAVE, change, (await loaded()).open);
    const plan = planIn(await opening);
    move(plan, 4);
    await until(() => heard.join(), [`GET /plans/${PLAN}`, SAVE, ...(saved ? [] : [SAVE])].join());
    if (saved) await until(() => plan.status.get().words, "Saved");
    else expect(plan.status.get().words).not.toBe("Saved");
    expect(heard.length).toBe(saved ? 2 : 3);
  }, 60_000);

  it.each([
    ["as it is", (answer: unknown) => answer, "Sent to"],
    ["of nothing", () => ({}), "No answer yet."],
    ["with a time that is none", (answer: unknown) => ({ data: { ...(answer as { readonly data: object }).data, sentAt: "soon" } }), "No answer yet."],
  ])("the answer to a send %s: only one that is whole is taken for a send", async (_what, change, words) => {
    const { heard, opening } = answered(SEND, change, (await loaded()).open);
    const { sending } = planIn(await opening);
    const says = (): string => { const { form } = sending.get(); return form?.working ?? form?.title ?? ""; };
    sending.open();
    await sending.send({ name: "A made-up plan" });
    await until(() => heard.join(), `GET /plans/${PLAN},${SEND}`);
    await until(says, words);
    expect(heard.filter((one) => one === SEND)).toHaveLength(1);
  }, 60_000);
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
