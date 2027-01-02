import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAN_GUEST_NO_NEEDS } from "@omnitwin/types/plan-guests";
import type { PlanSaveRequest } from "@omnitwin/types/plan-save";
import { PLAN_SEND_KEY_HEADER, type PlanSendRequest } from "@omnitwin/types/plan-send";
import { browserNetwork } from "../../browser/network.js";
import type { NetworkPort } from "../../ports/index.js";
import { later } from "./made-up-browser.js";

const PLAN = "11111111-1111-4111-8111-111111111111";
const SAVE = "22222222-2222-4222-8222-222222222222";
const KEY = "33333333-3333-4333-8333-333333333333";
const SEND: PlanSendRequest = { revision: 4, digest: "a".repeat(64), removals: 1 };
const PERSON = { token: "a token", claimSecret: null };
const MAKER = { token: null, claimSecret: "a secret of this browser's" };
/** The adapter reads nothing of what it sends. */
const bodyOf = (body: object): PlanSaveRequest => body as PlanSaveRequest;
const BODY = bodyOf({ document: { room: "a name in it" } });
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

interface Sent { readonly address: string; readonly init: RequestInit }

/** The adapter over a made-up fetch, and all that it sent. */
function sending(answer: (sent: Sent) => Promise<Response> = () => Promise.resolve(json(200, {})), visible = true): { readonly network: NetworkPort; readonly sent: Sent[] } {
  const sent: Sent[] = [];
  const network = browserNetwork({ api: "https://api.example", visible: () => visible, fetch: (address, init) => {
    sent.push({ address, init });
    return answer({ address, init });
  } });
  return { network, sent };
}
const headersOf = ({ init }: Sent): Record<string, string> => Object.fromEntries(new Headers(init.headers).entries());

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("the requests of the contract", () => {
  it("each goes to its own address with its own method, built from the reference alone", async () => {
    const { network, sent } = sending();
    await network.load("ABC234", PERSON, 10_000);
    await network.load("a/b?view=room", PERSON, 10_000);
    await network.state(PLAN, PERSON, 10_000);
    await network.save(PLAN, SAVE, BODY, PERSON, 10_000);
    await network.newOpen();
    await network.make({ id: PLAN, venueSlug: "trades-hall", spaceSlug: "grand-hall" }, MAKER, 10_000);
    await network.withdraw(PLAN, PERSON, 10_000);
    await network.send(PLAN, KEY, SEND, PERSON, 10_000);
    await network.claim(PLAN, PERSON, 10_000);
    expect(sent.map(({ address, init }) => `${String(init.method)} ${address}`)).toEqual([
      "GET https://api.example/plans/ABC234",
      "GET https://api.example/plans/a%2Fb%3Fview%3Droom",
      `GET https://api.example/plans/${PLAN}/state`,
      `PUT https://api.example/plans/${PLAN}/document`,
      "GET https://api.example/plans/new",
      "POST https://api.example/plans",
      `POST https://api.example/configurations/${PLAN}/review/withdraw`,
      `POST https://api.example/configurations/${PLAN}/review/submit`,
      `POST https://api.example/configurations/${PLAN}/claim`,
    ]);
    expect(headersOf(sent[3]!)).toMatchObject({ "idempotency-key": SAVE, "content-type": "application/json", authorization: "Bearer a token" });
    expect([sent[3]!.init.body, sent[6]!.init.body]).toEqual([JSON.stringify(BODY), "{}"]);
  });

  it("the plan on paper is asked for at the plan's own address, in the name of whoever asks", async () => {
    const { network, sent } = sending();
    await network.paper(PLAN, PERSON, 10_000);
    await network.paper(PLAN, MAKER, 10_000);
    expect(sent.map((one) => [one.init.method, one.address, headersOf(one)["authorization"], headersOf(one)["x-plan-claim-secret"]])).toEqual([
      ["GET", `https://api.example/plans/${PLAN}/paper`, "Bearer a token", undefined],
      ["GET", `https://api.example/plans/${PLAN}/paper`, undefined, "a secret of this browser's"],
    ]);
  });

  it("what the venue's diary has around a plan is asked for at the plan's own address", async () => {
    const { network, sent } = sending();
    await network.around(PLAN, PERSON, 10_000);
    expect(sent.map((one) => [one.init.method, one.address, headersOf(one)["authorization"]])).toEqual([["GET", `https://api.example/plans/${PLAN}/around`, "Bearer a token"]]);
  });

  it("a plan is chosen for a part of the day at the event's own address, at the version on the page, and only in somebody's name", async () => {
    const { network, sent } = sending();
    await network.choose(PLAN, { eventId: SAVE, actId: "an act", revision: 7 }, { ...PERSON, claimSecret: "a secret of this browser's" }, 10_000);
    expect(sent.map((one) => [one.init.method, one.address, headersOf(one)["authorization"], headersOf(one)["x-plan-claim-secret"], one.init.body])).toEqual([
      ["POST", `https://api.example/events/${SAVE}/phases/an%20act/layout-snapshots`, "Bearer a token", undefined, JSON.stringify({ configurationId: PLAN, revision: 7 })],
    ]);
  });

  it("the links that only show a plan are read, made and stopped at the plan's own address, and a link's secret part goes in no address", async () => {
    const { network, sent } = sending();
    const body = { id: SAVE, token: "t".repeat(43) };
    await network.links(PLAN, { what: "read" }, PERSON, 10_000);
    await network.links(PLAN, { what: "make", body }, MAKER, 10_000);
    await network.links(PLAN, { what: "stop", link: SAVE }, PERSON, 10_000);
    expect(sent.map(({ address, init }) => [`${String(init.method)} ${address}`, init.body])).toEqual([
      [`GET https://api.example/plans/${PLAN}/links`, undefined],
      [`POST https://api.example/plans/${PLAN}/links`, JSON.stringify(body)],
      [`POST https://api.example/plans/${PLAN}/links/${SAVE}/stop`, "{}"],
    ]);
    expect([headersOf(sent[1]!)["x-plan-claim-secret"], headersOf(sent[2]!)["authorization"]]).toEqual([MAKER.claimSecret, "Bearer a token"]);
  });

  it("the earlier versions are read at the plan's own address, a list from where it left off, and one is brought back over the version on screen", async () => {
    const { network, sent } = sending();
    await network.history(PLAN, { what: "list", before: null, each: false }, PERSON, 10_000);
    await network.history(PLAN, { what: "list", before: 12, each: false }, MAKER, 10_000);
    await network.history(PLAN, { what: "list", before: 12, each: true }, PERSON, 10_000);
    await network.history(PLAN, { what: "version", revision: 7 }, PERSON, 10_000);
    await network.history(PLAN, { what: "bring-back", revision: 7, expectedRevision: 14 }, PERSON, 10_000);
    expect(sent.map(({ address, init }) => [`${String(init.method)} ${address}`, init.body])).toEqual([
      [`GET https://api.example/plans/${PLAN}/history`, undefined],
      [`GET https://api.example/plans/${PLAN}/history?before=12`, undefined],
      [`GET https://api.example/plans/${PLAN}/history?before=12&each=save`, undefined],
      [`GET https://api.example/plans/${PLAN}/history/7`, undefined],
      [`POST https://api.example/plans/${PLAN}/history/7/bring-back`, JSON.stringify({ expectedRevision: 14 })],
    ]);
    expect([headersOf(sent[1]!)["x-plan-claim-secret"], headersOf(sent[4]!)["authorization"]]).toEqual([MAKER.claimSecret, "Bearer a token"]);
  });

  it("a send names the version that was on screen, under its own key, and a name only when it was given one", async () => {
    const { network, sent } = sending();
    await network.send(PLAN, KEY, SEND, PERSON, 10_000);
    await network.send(PLAN, KEY, { ...SEND, name: "Autumn dinner" }, PERSON, 10_000);
    expect(sent.map(({ init }) => JSON.parse(init.body as string) as unknown)).toEqual([SEND, { ...SEND, name: "Autumn dinner" }]);
    for (const one of sent) expect(headersOf(one)).toMatchObject({ [PLAN_SEND_KEY_HEADER]: KEY, "content-type": "application/json", authorization: "Bearer a token" });
  });

  it("an enquiry goes to the public route by the browser's secret alone: no sign-in goes with it, and no address stands in the page's", async () => {
    const { network, sent } = sending();
    const body = { configurationId: PLAN, email: "ella@example.com", trap: "", plan: { revision: 3, digest: SEND.digest, removals: 0 } };
    await network.enquire(KEY, body, { token: "a token", claimSecret: MAKER.claimSecret }, 10_000);
    expect(sent.map(({ address, init }) => `${String(init.method)} ${address}`)).toEqual(["POST https://api.example/public/enquiries"]);
    expect(headersOf(sent[0]!)).toMatchObject({ "idempotency-key": KEY, "x-plan-claim-secret": MAKER.claimSecret, "content-type": "application/json" });
    expect(headersOf(sent[0]!)["authorization"]).toBeUndefined();
    expect(JSON.parse(sent[0]!.init.body as string)).toEqual(body);
  });

  it("guests go to the plan's own address by the person's sign-in alone: no name stands in an address, and the browser's secret goes along with none", async () => {
    const { network, sent } = sending();
    const guests = { saveId: SAVE, expectedRevision: 3, removals: 0, removal: false, noticeVersion: "2027-01-01", cards: [{ tableId: PLAN, seatId: SAVE, guestName: "Isla Munro", guestNeeds: PLAN_GUEST_NO_NEEDS }], waiting: [] };
    await network.guests(PLAN, guests, { ...PERSON, claimSecret: "a secret of this browser's" }, 10_000);
    expect(sent.map((one) => [one.init.method, one.address, headersOf(one)["authorization"], one.init.body])).toEqual([["PUT", `https://api.example/plans/${PLAN}/guests`, "Bearer a token", JSON.stringify(guests)]]);
    expect(headersOf(sent[0]!)["x-plan-claim-secret"]).toBeUndefined();
    // The day alone goes beside them, to an address of its own and in the same way.
    await network.guestsDay(PLAN, "2027-09-10", { ...PERSON, claimSecret: "a secret of this browser's" }, 10_000);
    expect([sent[1]!].map((one) => [one.init.method, one.address, headersOf(one)["authorization"], headersOf(one)["x-plan-claim-secret"], one.init.body])).toEqual([["PUT", `https://api.example/plans/${PLAN}/guests/day`, "Bearer a token", undefined, JSON.stringify({ eventDay: "2027-09-10" })]]);
    expect(JSON.stringify(headersOf(sent[0]!))).not.toMatch(/Isla|Munro/u);
  });

  it("the secret is in its header and in no address, and the older routes never get it", async () => {
    const { network, sent } = sending();
    await network.load(PLAN, MAKER, 10_000);
    await network.withdraw(PLAN, { token: "a token", claimSecret: MAKER.claimSecret }, 10_000);
    await network.send(PLAN, KEY, SEND, { token: "a token", claimSecret: MAKER.claimSecret }, 10_000);
    expect(headersOf(sent[0]!)["x-plan-claim-secret"]).toBe(MAKER.claimSecret);
    expect(headersOf(sent[0]!)["authorization"]).toBeUndefined();
    expect([sent[1]!, sent[2]!].map((one) => headersOf(one)["x-plan-claim-secret"])).toEqual([undefined, undefined]);
    expect(sent.map(({ address }) => decodeURIComponent(address)).join(" ")).not.toContain("secret");
  });

  it("a plan is put in an account by the person's token and the browser's own secret, which stands in the body and nowhere else", async () => {
    const { network, sent } = sending();
    await network.claim(PLAN, { token: "a token", claimSecret: MAKER.claimSecret }, 10_000);
    expect([sent[0]!.address, sent[0]!.init.body]).toEqual([`https://api.example/configurations/${PLAN}/claim`, JSON.stringify({ claimSecret: MAKER.claimSecret })]);
    expect(headersOf(sent[0]!)).toEqual({ accept: "application/json", authorization: "Bearer a token", "content-type": "application/json" });
  });

  it("asked whether new plans can be made, it says nothing of who asks", async () => {
    const { network, sent } = sending();
    await network.newOpen();
    expect(headersOf(sent[0]!)).toEqual({ accept: "application/json" });
  });

  it("takes no cookie along, keeps nothing, follows no redirect and names no page", async () => {
    const { network, sent } = sending();
    await network.load(PLAN, PERSON, 10_000);
    expect(sent[0]!.init).toMatchObject({ credentials: "omit", cache: "no-store", redirect: "manual", referrerPolicy: "no-referrer" });
  });

  it("a redirect is no answer", async () => {
    // What a browser gives for one that it was told not to follow: no status, no headers, no body.
    const { network } = sending(() => Promise.resolve(Response.error()));
    expect(await network.load(PLAN, PERSON, 10_000)).toEqual({ kind: "response", status: 0, isJson: false, json: null });
  });

  it.each([
    ["a page of HTML", new Response("<p>Signed in to the hotel's network</p>", { status: 200, headers: { "content-type": "text/html" } }), 200],
    ["JSON that was cut short", new Response('{"data":{"revi', { status: 200, headers: { "content-type": "application/json" } }), 200],
    ["a gateway's empty 502", new Response(null, { status: 502 }), 502],
  ])("an answer that is not JSON is marked so: %s", async (_what, response, status) => {
    const { network } = sending(() => Promise.resolve(response));
    expect(await network.load(PLAN, PERSON, 10_000)).toEqual({ kind: "response", status, isJson: false, json: null });
  });

  it("a refusal keeps its status and its body", async () => {
    const { network } = sending(() => Promise.resolve(json(409, { code: "REVISION_CONFLICT" })));
    expect(await network.save(PLAN, SAVE, BODY, PERSON, 10_000)).toEqual({ kind: "response", status: 409, isJson: true, json: { code: "REVISION_CONFLICT" } });
  });

  it("a connection that fails is no answer, and none of them rejects", async () => {
    const { network } = sending(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(await network.make({ id: PLAN, venueSlug: "trades-hall", spaceSlug: "grand-hall" }, MAKER, 10_000)).toEqual({ kind: "none", why: "failed" });
  });

  it("past the time it is given the server has not answered, and the request is let go", async () => {
    const { network, sent } = sending(({ init }) => new Promise((_answer, refuse) => {
      init.signal?.addEventListener("abort", () => { refuse(new DOMException("Aborted", "AbortError")); });
    }));
    const answer = network.load(PLAN, PERSON, 4_000);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(sent[0]!.init.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toEqual({ kind: "none", why: "timeout" });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a body that runs past the limit is no answer either", async () => {
    const rest = later<string>();
    const slow = Object.assign(new Response(null, { status: 200, headers: { "content-type": "application/json" } }), { text: () => rest.promise });
    const { network } = sending(() => Promise.resolve(slow));
    const answer = network.load(PLAN, PERSON, 4_000);
    await vi.advanceTimersByTimeAsync(4_000);
    rest.resolve("{}");
    expect(await answer).toEqual({ kind: "none", why: "timeout" });
  });

  it("with nothing left of its time it is not sent", async () => {
    const { network, sent } = sending();
    expect([await network.save(PLAN, SAVE, BODY, PERSON, 0), sent.length]).toEqual([{ kind: "none", why: "timeout" }, 0]);
  });

  it("a send that leaves as the page goes is one the browser finishes too", async () => {
    const { network, sent } = sending(undefined, false);
    await network.send(PLAN, KEY, SEND, PERSON, 10_000);
    expect(sent[0]!.init.keepalive).toBe(true);
  });

  it("a save sent as the page goes is one the browser finishes without it, unless it is too large for that", async () => {
    const large = bodyOf({ document: "é".repeat(30_000) });
    const [seen, going] = [sending(), sending(undefined, false)];
    await seen.network.save(PLAN, SAVE, BODY, PERSON, 10_000);
    await going.network.save(PLAN, SAVE, BODY, PERSON, 10_000);
    await going.network.save(PLAN, SAVE, large, PERSON, 10_000);
    await going.network.load(PLAN, PERSON, 10_000);
    expect([...seen.sent, ...going.sent].map(({ init }) => init.keepalive)).toEqual([false, true, false, false]);
  });
});
