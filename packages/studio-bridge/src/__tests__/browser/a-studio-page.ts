import { webcrypto } from "node:crypto";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { vi } from "vitest";
import { opener, type Open, type OpenRequest } from "../../browser/open.js";
import type { BrowserWindow } from "../../browser/parts.js";
import { documentOf, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { currentOf, handle, serverWith, tokenOf, type ServerPlan, type ServerState } from "../../model/protocol/server.js";
import type { Outcome, Plan } from "../../ports/studio-surface.js";
import { kind, link } from "../records/studio.js";
import { MadeUpStorage, MadeUpWindow, named } from "./made-up-browser.js";
import { askedBy, type Sent } from "./made-up-platform.js";

// ---------------------------------------------------------------------------
// A whole page of Studio's with the bridge at its door: the browser's own
// parts, the device's own records and Studio's own reader of a room. Only the
// window, the sign-in library and the platform are made up.
// ---------------------------------------------------------------------------

const KEY = `pk_test_${Buffer.from("clerk.venue.example$").toString("base64")}`;
export const SETTINGS = { api: "https://api.example", signInKey: KEY };
const windowOf = (page: object): BrowserWindow => page as BrowserWindow;
export const decode: OpenRequest["decode"] = (record) => link.decode(record);

/** Two of Studio's own tables, well apart, for Studio's own reader to read. */
const twoTables = (): PlanSentDocumentV1 => documentOf(...[1, 5].map((at) => piece(at, { assetDefinitionId: kind("round-table-6ft") })));
export const annasPlan = (more: Partial<ServerPlan> = {}, document = twoTables()): ServerState => serverWith([planOf(document, more)]);

export interface Browser { readonly storage: MadeUpStorage; readonly person: string | null; readonly state: { server: ServerState } }
export interface Behaviour { readonly tab?: MadeUpStorage; readonly opens?: Open; readonly token?: string; readonly cookie?: string; readonly answers?: () => boolean; readonly window?: object; readonly request?: Partial<OpenRequest> }

/** One page of the browser. The storage and the platform are what a second page of it finds again. */
export function pageOf({ storage, person, state }: Browser, { cookie = person === null ? "" : "__client_uat=1766600000", answers = () => true, window: more = {}, request = {}, opens: how, token, tab }: Behaviour = {}) {
  const [went, sent, scripts] = [[] as string[], [] as Sent[], [] as object[]];
  const library = {
    status: "ready", user: person === null ? null : { id: person }, load: () => Promise.resolve(), addListener: () => () => undefined,
    session: person === null ? null : { getToken: () => Promise.resolve(token ?? tokenOf(person)) },
  };
  const document = Object.assign(new EventTarget(), {
    cookie, visibilityState: "visible",
    createElement: () => Object.assign(new EventTarget(), { setAttribute: () => undefined, remove: () => undefined }),
    head: { append: (script: EventTarget) => {
      scripts.push(script);
      setTimeout(() => {
        Object.assign(page, { Clerk: library });
        script.dispatchEvent(new Event("load"));
      });
    } },
  });
  const page = new MadeUpWindow(storage, tab);
  const location = { href: `https://venue.example/studio/?plan=${PLAN}&view=room`, assign: (to: string) => { went.push(to); }, reload: () => { went.push("reload"); } };
  Object.defineProperties(page, {
    ...Object.getOwnPropertyDescriptors({
      document, crypto: webcrypto, navigator: { onLine: true },
      history: { state: null, replaceState: (_state: unknown, _title: string, to: string) => { location.href = new URL(to, location.href).href; } },
      location,
      fetch: (address: string, init: RequestInit) => new Promise<Response>((answer, fail) => {
        const one: Sent = { method: init.method ?? "", path: address.replace(SETTINGS.api, ""), headers: new Headers(init.headers), init, at: Date.now() };
        sent.push(one);
        init.signal?.addEventListener("abort", () => { fail(named("AbortError")); });
        if (!answers()) return;
        const { server, answer: said } = handle(state.server, askedBy(one), "this browser", new Date().toISOString());
        state.server = server;
        if (said.kind === "response") answer(new Response(JSON.stringify(said.json), { status: said.status, headers: { "content-type": "application/json" } }));
      }),
    }),
    // As they are given: one that throws when it is asked for throws then, and not here.
    ...Object.getOwnPropertyDescriptors(more),
  });
  const open = how ?? opener(windowOf(page), SETTINGS, "0.0.1+made-up");
  return { page, went, sent, scripts, open, opens: () => open({ ref: PLAN, page: "3d", decode, ...request }) };
}
export const browser = (server: ServerState, person: string | null = "anna"): Browser => ({ storage: new MadeUpStorage(), person, state: { server } });
export const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

export async function outcomeOf(opening: Promise<Outcome>, ms = 1_000): Promise<Outcome> {
  let [said, broke]: [Outcome | null, unknown] = [null, null];
  opening.then((outcome) => { said = outcome; }, (error: unknown) => { broke = error; });
  await pass(ms);
  if (broke !== null) throw broke as Error;
  if (said === null) throw new Error(`Nothing was said within ${String(ms)} ms`);
  return said;
}
export function planIn({ plan }: Outcome): Plan {
  if (plan === null) throw new Error("It opened no plan");
  return plan;
}
interface Room { readonly objects: readonly Readonly<Record<string, unknown>>[] }
export const roomOf = (plan: Plan): Room => JSON.parse(plan.store.read("room") ?? "null") as Room;
/** Studio moves the first piece, and writes the whole room as it does. */
export function move(plan: Plan, to: number): void {
  const room = roomOf(plan);
  plan.store.write("room", JSON.stringify({ ...room, objects: room.objects.map((one, at) => (at === 0 ? { ...one, positionX: to } : one)) }));
}
export function stored({ state: { server } }: Browser): readonly [number, unknown] {
  const plan = server.plans[PLAN];
  if (plan === undefined) throw new Error("The platform has no such plan");
  const { revision, document } = currentOf(plan);
  return [revision, document.room.pieces[0]?.positionX];
}
/** A storage that the browser gives to nobody: to ask for it throws. */
export const NO_STORAGE = {
  get localStorage(): Storage { throw named("SecurityError"); },
  get sessionStorage(): Storage { throw named("SecurityError"); },
  get indexedDB(): IDBFactory { throw named("SecurityError"); },
};
