import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CANONICAL_ASSETS } from "@omnitwin/types";
import type { BrowserContext, Page, Route } from "@playwright/test";
import { documentOf, piece, PLAN, planOf } from "../../../studio-bridge/src/model/protocol/made-up.js";
import type { Sending } from "../../../studio-bridge/src/ports/studio-surface.js";
import { acted, currentOf, handle, serverWith, tokenOf, type Asked } from "../../../studio-bridge/src/model/protocol/server.js";

// ---------------------------------------------------------------------------
// A page of Studio's for the browser cases: the one file that a release gives
// it, loaded as Studio's first module is to load it, with Studio's own reader
// of a room, over the bridge package's made-up platform, which answers as the
// written contract says. No page of the web app is in it, and nothing leaves
// the browser: every address below is answered here.
// ---------------------------------------------------------------------------

const PACKAGES = join(import.meta.dirname, "../../..");
const API = "https://api.venue.example";
const SIGN_IN = "clerk.venue.example";
const FOLDER = "/studio-with-its-bridge/";

export { PLAN };

interface BridgeBuild { readonly moduleFor: (settings: { readonly api: string; readonly signInKey: string }) => Promise<string> }

/** The file as a release builds it, for the made-up platform. It takes some seconds: once for each worker. */
export async function buildBridge(): Promise<string> {
  const build = await import(pathToFileURL(join(PACKAGES, "studio-bridge/scripts/build.mjs")).href) as BridgeBuild;
  return build.moduleFor({ api: API, signInKey: `pk_test_${Buffer.from(`${SIGN_IN}$`).toString("base64")}` });
}

// The bridge first, and Studio's own code only once the plan is there.
const FIRST_MODULE = `
  const { open } = await import("./bridge/venviewer-bridge.js");
  const link = await import("./plan-link.js");
  const ref = new URLSearchParams(location.search).get("plan");
  const outcome = await open({ ref, page: "3d", decode: (record) => link.decode(record), version: "a browser case" });
  const stored = () => JSON.parse(outcome.plan.store.read("room"));
  const told = [];
  outcome.plan?.store.subscribe(({ names }) => { told.push(...names); });
  globalThis.studio = {
    told,
    kind: outcome.kind, code: outcome.code ?? null, hasPlan: outcome.plan !== null,
    pieces: () => link.decode(stored()).length,
    firstAt: () => stored().objects[0].positionX,
    says: () => outcome.plan.status.get().words,
    offers: () => outcome.plan.status.get().actions.map(({ id }) => id),
    lookedAt: () => outcome.plan.status.get().readOnly?.reason ?? null,
    choose: (id) => outcome.plan.choose(id),
    sending: () => outcome.plan.sending.get(),
    opensForm: () => outcome.plan.sending.open(),
    sendsIt: (name) => outcome.plan.sending.send({ name }),
    move(to) { const room = stored(); room.objects[0].positionX = to; outcome.plan.store.write("room", JSON.stringify(room)); },
  };
  document.title = "open";
`;

/** What the page's first module leaves for a case to ask. */
export interface StudioPage {
  readonly kind: string;
  readonly code: string | null;
  readonly hasPlan: boolean;
  /** The records that the store said another tab had changed: what Studio draws again. */
  readonly told: readonly string[];
  pieces(): number;
  firstAt(): number;
  says(): string;
  offers(): readonly string[];
  /** Why the plan is only to be looked at, while it is. */
  lookedAt(): string | null;
  /** A press on one of the actions beside the words. */
  choose(id: string): Promise<void>;
  /** The button and the form of a send, as the bridge words them. */
  sending(): Sending;
  opensForm(): void;
  sendsIt(name: string): void;
  move(to: number): void;
}
declare global { interface Window { readonly studio: StudioPage } }

export interface MadeUpPlatform {
  /** The revision the platform holds, and where its first table stands. */
  stored(): readonly [revision: number, firstAt: number | undefined];
  saves(): number;
  /** How often a page has asked for the plan to be sent, and what came of it here: the versions that were kept, and the messages the venue was sent. */
  sent(): { readonly asked: number; readonly kept: number; readonly messages: number; readonly firstAt: number | undefined };
  /** Every answer to a send is lost on its way, though the send was taken, or they arrive again. */
  answersToASend(arrive: boolean): void;
  /** A colleague puts one table more in the plan, from a device of their own. */
  colleague(): void;
  /** The connection of every page here goes, or is back. */
  connection(there: boolean): Promise<void>;
  /**
   * The plan in a page of its own, or in a tab that `from` has opened. A browser runs that one in the same process as
   * the first, and there a tab that is told of a write finds the next one on the device already.
   */
  open(from?: Page): Promise<Page>;
}

/** Studio draws only what the catalogue lists, by its id there. */
function roundTable(): string {
  const listed = CANONICAL_ASSETS.find(({ slug }) => slug === "round-table-6ft");
  if (listed === undefined) throw new Error("The catalogue has no round table of six feet");
  return listed.id;
}

/** One plan of two round tables that is `owner`'s, opened in this context by `person`, or by nobody who is signed in. Sending is closed, as it is on the platform, but where a case opens it. */
export async function studioOver(context: BrowserContext, bridge: string, origin: string, { owner, person, sendRoute = "closed" }: { readonly owner: string | null; readonly person: string | null; readonly sendRoute?: "closed" | "open" }): Promise<MadeUpPlatform> {
  const kind = roundTable();
  let server = serverWith([planOf(documentOf(piece(1, { assetDefinitionId: kind }), piece(5, { assetDefinitionId: kind })), { owner })], { switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute } });
  const planHere = (): (typeof server.plans)[string] => {
    const plan = server.plans[PLAN];
    if (plan === undefined) throw new Error("The made-up platform has lost its plan");
    return plan;
  };
  let there = true;
  let saves = 0;
  let asked = 0;
  let arrives = true;

  await context.route(`${origin}${FOLDER}**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(FOLDER.length);
    if (path === "") await route.fulfill({ contentType: "text/html", body: `<!doctype html><title>waits</title><script type="module">${FIRST_MODULE}</script>` });
    else if (path === "bridge/venviewer-bridge.js") await route.fulfill({ contentType: "text/javascript", body: bridge });
    else if (path === basename(path) && path.endsWith(".js")) await route.fulfill({ contentType: "text/javascript", path: join(PACKAGES, "studio", path) });
    else await route.fulfill({ status: 404, body: "" });
  });
  await context.route(`${API}/**`, async (route: Route) => {
    const request = route.request();
    const headers = await request.allHeaders();
    const cors = { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-methods": "GET, POST, PUT", "access-control-allow-headers": headers["access-control-request-headers"] ?? "" } });
      return;
    }
    if (!there) {
      await route.abort("internetdisconnected");
      return;
    }
    const auth = { token: headers["authorization"]?.replace(/^Bearer /u, "") ?? null, claimSecret: headers["x-plan-claim-secret"] ?? null };
    const [, , ref = "", ...rest] = new URL(request.url()).pathname.split("/").map(decodeURIComponent);
    const key = headers["idempotency-key"] ?? "";
    const question = (): Asked => {
      switch (`${request.method()} ${rest.join("/")}`) {
        case "PUT document": return { what: "save", ref, auth, saveId: key, body: request.postDataJSON() as unknown };
        case "POST review/submit": return { what: "send", ref, auth, key, body: request.postDataJSON() as unknown };
        case "POST review/withdraw": return { what: "withdraw", ref, auth };
        case "GET state": return { what: "state", ref, auth };
        default: return { what: "load", ref, auth };
      }
    };
    const put = question();
    if (put.what === "save") saves += 1;
    if (put.what === "send") asked += 1;
    const { server: next, answer } = handle(server, put, "a browser", new Date().toISOString());
    server = next;
    if (put.what === "send" && !arrives) {
      await route.abort("connectionreset");
      return;
    }
    if (answer.kind !== "response") throw new Error("The made-up platform gave no answer to send");
    await route.fulfill({ status: answer.status, headers: cors, contentType: "application/json; charset=utf-8", body: JSON.stringify(answer.json) });
  });
  if (person !== null) {
    await context.addCookies([{ name: "__client_uat", value: "1766600000", url: origin }]);
    await context.route(`https://${SIGN_IN}/**`, (route) => route.fulfill({
      contentType: "text/javascript", headers: { "access-control-allow-origin": "*" },
      body: `window.Clerk = { status: "loading", user: undefined, session: undefined, addListener: () => () => {}, load() { Object.assign(this, { status: "ready", user: { id: ${JSON.stringify(person)} }, session: { getToken: async () => ${JSON.stringify(tokenOf(person))} } }); return Promise.resolve(); } };`,
    }));
  }

  return {
    stored() {
      const { revision, document } = currentOf(planHere());
      return [revision, document.room.pieces[0]?.positionX];
    },
    saves: () => saves,
    sent() {
      const { frozen = [], notices = [] } = planHere();
      return { asked, kept: frozen.length, messages: notices.length, firstAt: frozen.at(-1)?.document.room.pieces[0]?.positionX };
    },
    answersToASend(arrive) { arrives = arrive; },
    colleague() { server = acted(server, { type: "colleague-adds", planId: PLAN, piece: piece(9, { assetDefinitionId: kind }) }, new Date().toISOString()); },
    async connection(now) {
      there = now;
      await context.setOffline(!now);
    },
    async open(from) {
      const address = `${origin}${FOLDER}?plan=${PLAN}`;
      const opened = from === undefined ? context.newPage() : context.waitForEvent("page");
      await from?.evaluate((to) => { window.open(to); }, address);
      const page = await opened;
      if (from === undefined) await page.goto(address);
      await isOpen(page);
      return page;
    },
  };
}

/** Studio's first module has its answer. */
export async function isOpen(page: Page): Promise<void> {
  await page.waitForFunction(() => document.title === "open");
}
