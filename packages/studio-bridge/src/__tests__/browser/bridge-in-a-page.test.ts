import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planIdOfSecret } from "@omnitwin/types/plan-new-id";
import { browserClaims } from "../../browser/claims.js";
import { browserClock } from "../../browser/clock.js";
import { browserDevice } from "../../browser/device.js";
import { browserLock } from "../../browser/lock.js";
import { browserNetwork } from "../../browser/network.js";
import { browserPage, type PageWindow } from "../../browser/page.js";
import { randomToken } from "../../browser/parts.js";
import { librarySignIn, nobodySignedIn, type SignInLibrary } from "../../browser/sign-in.js";
import { createBridge } from "../../core/protocol/bridge.js";
import { annasPlan, moved, PLAN } from "../../model/protocol/made-up.js";
import { ModelRecords, newDevice } from "../../model/protocol/records.js";
import { currentOf, handle, tokenOf, type ServerState } from "../../model/protocol/server.js";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import type { Outcome, Status } from "../../ports/studio-surface.js";
import { MadeUpStorage, MadeUpWindow, windowOf as storagesOf } from "./made-up-browser.js";
import { askedBy, type Sent } from "./made-up-platform.js";

// ---------------------------------------------------------------------------
// The bridge whole, over the browser's own adapters: what the machine asks for
// is what leaves the page. The platform and the plan's records are the made-up
// ones; the page, its storages, its clock and its requests are the browser's
// shapes, and every request is read back from its address and its headers.
// ---------------------------------------------------------------------------

const windowOf = (page: object): PageWindow => page as PageWindow;

/** One page of a browser over a made-up platform. `token` is how long the library takes to give one. */
function pageOver(server: ServerState, { person, token = () => 0, answers = () => true }: { readonly person: string | null; readonly token?: () => number; readonly answers?: () => boolean }) {
  const location = { href: `https://venue.example/studio/?plan=${PLAN}&view=room`, assign: (to: string) => { went.push(to); }, reload: () => { went.push("reload"); } };
  const page = Object.assign(new MadeUpWindow(new MadeUpStorage()), {
    document: Object.assign(new EventTarget(), { visibilityState: "visible" }),
    navigator: { onLine: true },
    location,
    history: { state: null, replaceState: (_state: unknown, _title: string, to: string) => { location.href = new URL(to, location.href).href; } },
  });
  const [went, sent] = [[] as string[], [] as Sent[]];
  const state = { server };
  const device = browserDevice(storagesOf(page));
  const library: SignInLibrary = {
    status: "ready", user: person === null ? null : { id: person }, load: () => Promise.resolve(), addListener: () => () => undefined,
    session: person === null ? null : { getToken: () => new Promise((give) => { setTimeout(() => { give(tokenOf(person)); }, token()); }) },
  };
  const port = { ...browserPage(windowOf(page)), savesFile: () => undefined, canSendFile: () => false, sendsFile: () => Promise.resolve(false) };
  const memory = { memory: null, wrote: () => undefined };
  const bridge = createBridge({
    device, clock: browserClock(), page: port, lock: browserLock(undefined),
    line: { open: () => ({ say: () => undefined, close: () => undefined }), chance: () => 1 },
    large: { put: () => Promise.resolve(), get: () => Promise.resolve(null), remove: () => Promise.resolve(), keys: () => Promise.resolve([]) },
    network: browserNetwork({ api: "https://api.example", visible: () => port.visible(), fetch: (address, init) => new Promise((answer, fail) => {
      const one: Sent = { method: init.method ?? "", path: address.replace("https://api.example", ""), headers: new Headers(init.headers), init, at: Date.now() };
      sent.push(one);
      init.signal?.addEventListener("abort", () => { fail(new DOMException("Aborted", "AbortError")); });
      if (!answers()) return;
      const { server: next, answer: said } = handle(state.server, askedBy(one), "this browser", new Date().toISOString());
      state.server = next;
      if (said.kind === "response") answer(new Response(JSON.stringify(said.json), { status: said.status, headers: { "content-type": "application/json" } }));
    }) }),
    signIn: person === null ? nobodySignedIn(() => "nobody") : librarySignIn(() => Promise.resolve(library), () => "unsure"),
    studio: { decode: () => null, busy: null, version: "made-up" },
    claims: browserClaims(device, (bytes) => { webcrypto.getRandomValues(bytes); }),
    newId: () => webcrypto.randomUUID(),
    newLinkToken: () => randomToken((bytes) => { webcrypto.getRandomValues(bytes); }),
  }, new ModelRecords(newDevice(), memory), { bridgeVersion: "made-up" });
  return { bridge, page, went, sent, state };
}
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
async function openedIn({ bridge }: ReturnType<typeof pageOver>): Promise<{ readonly plan: NonNullable<Outcome["plan"]>; readonly last: () => string }> {
  const opening = bridge.open({ ref: PLAN, page: "3d" });
  await pass(100);
  const { plan } = await opening;
  if (plan === null) throw new Error("It did not open");
  const said: Status[] = [];
  plan.status.subscribe((status) => { said.push(status); });
  return { plan, last: () => said.at(-1)?.words ?? "" };
}
/** Studio writes the room with the first piece moved. */
function move({ plan }: Awaited<ReturnType<typeof openedIn>>, to: number): void {
  const room = plan.store.read("room");
  if (room === null) throw new Error("No room");
  plan.store.write("room", JSON.stringify(moved(to)(JSON.parse(room) as PlanSentDocumentV1)));
}

beforeEach(() => { vi.useFakeTimers({ now: Date.parse("2026-12-24T12:00:00.000Z"), toFake: ["setTimeout", "clearTimeout", "Date", "performance"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("the bridge over a browser's own parts", () => {
  it("a plan opens, a change is saved and the platform has it, by requests that say no more than they need", async () => {
    const it_ = pageOver(annasPlan(), { person: "anna" });
    const open = await openedIn(it_);
    move(open, 7);
    await pass(10_000);
    const plan = it_.state.server.plans[PLAN];
    expect(plan === undefined ? null : [currentOf(plan).revision, currentOf(plan).document.room.pieces[0]?.positionX]).toEqual([2, 7]);
    expect(open.last()).toBe("Saved");
    expect(new Set(it_.sent.map(({ path }) => path))).toEqual(new Set([`/plans/${PLAN}`, `/plans/${PLAN}/document`, `/plans/${PLAN}/around`, ...it_.sent.some(({ path }) => path.endsWith("/state")) ? [`/plans/${PLAN}/state`] : []]));
    for (const { headers } of it_.sent) expect([headers.get("authorization"), headers.get("x-plan-claim-secret")]).toEqual([`Bearer ${tokenOf("anna")}`, null]);
  });

  it("ten seconds are all a request has, and the wait for its token is among them", async () => {
    let [tokenTakes, answers] = [0, true];
    const it_ = pageOver(annasPlan(), { person: "anna", token: () => tokenTakes, answers: () => answers });
    const open = await openedIn(it_);
    [tokenTakes, answers] = [4_000, false];
    const before = it_.sent.length;
    move(open, 7);
    while (it_.sent.length === before) await pass(100);
    const going = it_.sent[before];
    expect(going?.init.method).toBe("PUT");
    await pass(5_800);
    expect(going?.init.signal?.aborted).toBe(false);
    await pass(300);
    expect(going?.init.signal?.aborted).toBe(true);
  });

  it("work kept as a new plan with nobody signed in has the id its secret gives, and this browser alone has the secret", async () => {
    const it_ = pageOver(annasPlan({ owner: null, secret: null }), { person: null });
    const open = await openedIn(it_);
    const plan = it_.state.server.plans[PLAN];
    if (plan === undefined) throw new Error("No plan");
    it_.state.server = { ...it_.state.server, plans: { ...it_.state.server.plans, [PLAN]: { ...plan, review: "submitted", sentAt: new Date().toISOString() } } };
    move(open, 7);
    await pass(10_000);
    void open.plan.choose("keep-as-new-plan");
    await pass(1_000);
    const makes = it_.sent.filter(({ method, path }) => method === "POST" && path === "/plans");
    expect(makes).toHaveLength(1);
    const secret = makes[0]?.headers.get("x-plan-claim-secret") ?? "";
    const body = makes[0]?.init.body;
    const { id } = JSON.parse(typeof body === "string" ? body : "{}") as { id: string };
    expect(id).toBe(planIdOfSecret(secret));
    expect([...it_.page.localStorage.kept.entries()].filter(([, text]) => text.includes(secret)).map(([key]) => key)).toEqual([`vv:bridge:1:secret/${id}`]);
    expect(it_.went).toEqual([`/studio/?view=room&plan=${id}`]);
    expect(it_.sent.map(({ path }) => path).join(" ")).not.toContain(secret);
  });

  it("the planner's own address begins a plan and becomes the plan's; its secret stays in this browser and is in no address", async () => {
    const it_ = pageOver({ ...annasPlan(), plans: {} }, { person: null });
    it_.page.location.href = "https://venue.example/studio/?plan=last&view=room";
    const opening = it_.bridge.open({ ref: "last", page: "3d" });
    await pass(100);
    const { kind, plan } = await opening;
    const [make, load] = it_.sent;
    const secret = make?.headers.get("x-plan-claim-secret") ?? "", id = planIdOfSecret(secret);
    expect([kind, plan?.about.id, make?.method, make?.path, JSON.parse(typeof make?.init.body === "string" ? make.init.body : "null")]).toEqual(["empty", id, "POST", "/plans", { id, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" }]);
    expect([make?.headers.get("authorization"), load?.path, load?.headers.get("x-plan-claim-secret")]).toEqual([null, `/plans/${id}`, secret]);
    expect([it_.page.location.href, it_.went]).toEqual([`https://venue.example/studio/?view=room&plan=${id}`, []]);
    // Of the asking nothing is left on the device, and the secret stands in one place.
    const kept = [...it_.page.localStorage.kept.entries()];
    expect(kept.filter(([, text]) => text.includes(secret)).map(([key]) => key)).toEqual([`vv:bridge:1:secret/${id}`]);
    expect([...kept.map(([key]) => key), ...it_.page.sessionStorage.kept.keys()].filter((key) => key.includes("asked-for"))).toEqual([]);
  });
});
