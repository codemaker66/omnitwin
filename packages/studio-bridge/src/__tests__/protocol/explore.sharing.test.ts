import { describe, expect, it } from "vitest";
import { PLAN_VIEW_LINK_LIMIT } from "@omnitwin/types";
import { NOT_SHARING, share, type ShareAsk, type ShareEvent, type ShareState } from "../../core/protocol/sharing.js";
import type { Heard } from "../../core/protocol/answers.js";
import type { LinksRequest, NetworkAnswer } from "../../ports/index.js";
import { askedOfLinks, worksAt, type ServerLink } from "../../model/protocol/links.js";
import { annasPlan, PLAN } from "../../model/protocol/made-up.js";
import type { ServerState } from "../../model/protocol/server.js";

// Every way the presses of one sheet, the answers to them, and what others do can follow each other, up to a length. At
// each point what the page says of its links is held against the links that the platform has.

const isOfThisPage = (link: ServerLink): boolean => !link.token.startsWith(OTHERS);
const OTHERS = "o";
const NOW = "2026-12-28T12:00:00.000Z";
const id = (count: number): string => `c0000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
const token = (count: number): string => String(count).padStart(43, "t");
/** One that was there before the page was opened, or that another page makes. */
const elsewhere = (count: number): ServerLink => ({ id: id(900 + count), planId: PLAN, token: token(900 + count).replace(/^t/u, OTHERS), at: NOW, until: "2027-01-27T12:00:00.000Z", stopped: false });

interface World {
  readonly share: ShareState;
  readonly links: readonly ServerLink[];
  /** What the page waits for an answer to. */
  readonly asked: ShareAsk | null;
  /** Requests that the page has given up, and that may still reach the platform. */
  readonly late: readonly ShareAsk[];
  readonly waits: boolean;
  /** The answer to a list that a press has pushed aside. It is on its way still, and says how it was then. */
  readonly aside: { readonly request: number; readonly answer: Heard } | null;
  /** Whether the platform's links have changed, by no answer to this page, since it last read them. */
  readonly moved: boolean;
  /** The last press that was sent, while neither another press nor a closing followed it. */
  readonly pressed: { readonly what: "make" | "stop"; readonly link: string } | null;
  /** Their last press never left this page, for want of a connection, and nothing has been said of how it ended. */
  readonly unsent: boolean;
  readonly checks: number;
  /** How often each thing may still happen. */
  readonly left: Readonly<Record<"press" | "loss" | "other" | "sheet" | "refusal", number>>;
}

const start = (before: number, left: World["left"]): World => ({
  share: NOT_SHARING, links: Array.from({ length: before }, (_, at) => elsewhere(at)), asked: null, late: [], waits: false, aside: null, moved: true, pressed: null, unsent: false, checks: 0, left,
});

const requestOf = ({ what, link, make }: ShareAsk): LinksRequest => (what === "make" && make !== null ? { what, body: make } : what === "stop" && link !== null ? { what, link } : { what: "read" });

/** The platform does what was asked, and answers. */
function reaches(world: World, ask: ShareAsk): { readonly links: readonly ServerLink[]; readonly answer: NetworkAnswer } {
  const server: ServerState = { ...annasPlan(), links: world.links };
  const plan = server.plans[PLAN];
  if (plan === undefined) throw new Error("There is no plan");
  const done = askedOfLinks(server, plan, true, requestOf(ask), NOW);
  return { links: done.server.links ?? [], answer: done.answer };
}

function told(world: World, event: ShareEvent): World {
  const next = share(world.share, event);
  let { asked, waits, checks, aside } = world;
  if (event.type === "answered") asked = null;
  if (event.type === "waited") waits = false;
  let { late } = world;
  for (const effect of next.effects) {
    if (effect.type === "ask") {
      if (asked !== null) aside = { request: asked.request, answer: reaches(world, asked).answer };
      asked = effect.ask;
      waits = false;
    } else if (effect.type === "wait") waits = true;
    else checks += 1;
  }
  late = late.filter(({ what }) => what !== "read");
  return { ...world, share: next.state, asked, waits, late, aside, checks };
}

const spends = (world: World, what: keyof World["left"]): World => ({ ...world, left: { ...world.left, [what]: world.left[what] - 1 } });
const refused = (status: number, code: string): Heard => ({ kind: "response", status, isJson: true, json: { error: "No.", code } });
const LOST: Heard = { kind: "none", why: "timeout" };

/** Each thing that can happen now, by name. */
function next(world: World, count: () => number): readonly (readonly [string, World])[] {
  const { asked, left, late, share: state } = world;
  const can: (readonly [string, World])[] = [];
  if (asked !== null) {
    const answered = (answer: Heard, of: World): World => told(of, { type: "answered", request: asked.request, answer });
    const { links, answer } = reaches(world, asked);
    can.push(["it is answered", answered(answer, { ...world, links, moved: asked.what === "read" ? false : world.moved })]);
    if (left.loss > 0) {
      const spent = spends(world, "loss");
      if (asked.what !== "read") can.push(["the answer is lost", answered(LOST, { ...spent, links, moved: true })]);
      can.push(["it is lost, or late", answered(LOST, { ...spent, late: [...late, asked] })]);
    }
    if (left.refusal > 0) {
      const spent = spends(world, "refusal");
      can.push(["the sign-in is not taken", answered(refused(401, "SIGN_IN_ENDED"), spent)], ["the platform is busy", answered(refused(429, "RATE_LIMITED"), spent)]);
      can.push(["the plan is not theirs", answered(refused(403, "PLAN_NOT_YOURS_TO_SHARE"), spent)]);
    }
  }
  if (world.waits) can.push(["the wait is over", told(world, { type: "waited" })]);
  for (const [at, ask] of late.entries()) can.push([`a late ${ask.what} arrives`, { ...world, links: reaches(world, ask).links, late: late.filter((_, other) => other !== at), moved: true }]);
  if (world.aside !== null) can.push(["the list from before the press comes", { ...told({ ...world, aside: null }, { type: "answered", ...world.aside }), asked }]);
  if (left.sheet > 0) {
    if (state.isOpen) can.push(["it is shut", { ...told(spends(world, "sheet"), { type: "shut" }), pressed: null, unsent: false }], ["they come back to it", told(spends(world, "sheet"), { type: "looked-again" })]);
    else can.push(["it is opened", told(spends(world, "sheet"), { type: "opened" })]);
  }
  if (left.press > 0 && state.isOpen) {
    for (const online of [true, false]) {
      const press = (what: "make" | "stop", event: ShareEvent, name: string): void => {
        const after = told(spends(world, "press"), event);
        const ask = after.share.ask;
        const isSent = ask !== null && ask.what === what && ask.request !== state.ask?.request;
        const isTaken = after.share !== state;
        can.push([online ? name : `${name} with no connection`, {
          ...after, pressed: isSent && ask.link !== null ? { what, link: ask.link } : isTaken ? null : world.pressed, unsent: isTaken ? !online : world.unsent,
        }]);
      };
      const fresh = count();
      press("make", { type: "make", spare: { id: id(fresh), token: token(fresh) }, online }, "make");
      const [first] = state.links ?? [];
      if (first !== undefined) press("stop", { type: "stop", link: first.id, online }, "stop");
    }
  }
  if (left.other > 0) {
    const working = world.links.filter((link) => worksAt(link, NOW));
    const newest = working.at(-1);
    if (newest !== undefined) can.push(["another page stops the newest", { ...spends(world, "other"), moved: true, links: world.links.map((link) => (link === newest ? { ...link, stopped: true } : link)) }]);
    if (working.length < PLAN_VIEW_LINK_LIMIT) can.push(["another page makes one", { ...spends(world, "other"), moved: true, links: [...world.links, elsewhere(50 + left.other)] }]);
  }
  return can;
}

/** What is wrong at this point. Nothing, if the page is right. */
function wrongAt({ share: state, links, asked, waits, moved, late, pressed, unsent }: World): readonly string[] {
  const wrong: string[] = [];
  const { trouble, done, tokens, ask } = state;
  const known = (link: string | null): ServerLink | undefined => links.find((one) => one.id === link);
  const works = links.filter((link) => worksAt(link, NOW)).map((link) => link.id).sort();
  if (ask !== null && asked?.request !== ask.request && !waits) wrong.push("it is at work, and nothing will ever end it");
  if (ask === null && waits) wrong.push("it is at rest, and something will be asked again");
  if (state.isOpen && ask === null && state.isStale) wrong.push("what is on screen is to be read again, and is not");
  if (done?.what === "made" && known(done.link)?.token !== tokens[done.link]) wrong.push("it says that a link is ready, and has no address for it that works");
  if (done?.what === "stopped" && worksAt(known(done.link) ?? elsewhere(0), NOW)) wrong.push("it says that a link is stopped, and it works");
  for (const [link, secret] of Object.entries(tokens)) if (known(link)?.token !== secret) wrong.push("it shows an address that opens nothing, or another plan's");
  if (trouble?.why === "taken" && !links.some((link) => link.stopped && isOfThisPage(link))) wrong.push("it says that the link was stopped, and it was not");
  const isQuiet = state.isOpen && ask === null && trouble === null;
  if (isQuiet && !moved && JSON.stringify(state.links?.map((link) => link.id).sort()) !== JSON.stringify(works)) wrong.push("its list is not the platform's");
  // What they pressed has come to an end: they are told how, or why nobody can say. One list can end two presses, a link that
  // is there after all and a stop: then they are told of the link, and the other is gone from the list.
  const isBeside = pressed?.what === "stop" && done?.what === "made";
  if (pressed !== null && ask === null && trouble === null && done?.link !== pressed.link && !isBeside && works.includes(pressed.link) === (pressed.what === "make")) wrong.push(`their ${pressed.what} was carried out, and they were not told`);
  if (unsent && isQuiet && done === null) wrong.push("their press never left, and it says nothing");
  if (trouble?.why === "not-stopped" && !moved && works.length === 0) wrong.push("it says that a link goes on, and none does");
  if ((trouble?.why === "signed-out" || trouble?.why === "not-theirs") && state.links !== null) wrong.push("it shows them links that it says they are not given");
  if (pressed?.what === "make" && isQuiet && !moved && late.length === 0 && !works.includes(pressed.link)) wrong.push("no link was made, and it says nothing");
  return wrong;
}

/** Every state within so many steps, each looked at once. */
function explore(first: World, steps: number): { readonly states: number; readonly wrong: readonly string[] } {
  let presses = 1_000;
  const count = (): number => (presses += 1);
  const seen = new Set<string>();
  // Two worlds that differ only in the numbers of their links are one.
  const keyOf = (world: World): string => {
    const names = new Map<string, string>();
    return JSON.stringify({ ...world, checks: Math.min(world.checks, 1) }).replace(/c0000000-0000-4000-8000-\d{12}|[to]t{20,}\d+/gu, (name) => {
      const count_ = name.replace(/^\D*(?:0000000-0000-4000-8000-)?0*/u, "");
      const short = names.get(count_) ?? String(names.size);
      names.set(count_, short);
      return short;
    }).replace(/"(?:request|requests)":\d+/gu, "");
  };
  let edge: readonly (readonly [World, readonly string[]])[] = [[first, []]];
  const wrong: string[] = [];
  for (let step = 0; step < steps && edge.length > 0 && wrong.length < 5; step += 1) {
    const further: (readonly [World, readonly string[]])[] = [];
    for (const [world, way] of edge) {
      for (const [name, after] of next(world, count)) {
        const key = keyOf(after);
        if (seen.has(key)) continue;
        seen.add(key);
        const here = [...way, name];
        for (const one of wrongAt(after)) wrong.push(`${one}: ${here.join(", ")}`);
        // Once they have been told how it ended, it is over.
        const isTold = after.share.trouble?.why === "signed-out" || after.share.trouble?.why === "not-theirs" || (after.pressed !== null && after.share.done?.link === after.pressed.link);
        const isSaid = isTold || after.share.done !== null || after.share.trouble?.why === "not-made" || after.share.trouble?.why === "not-stopped";
        further.push([{ ...after, pressed: isTold ? null : after.pressed, unsent: after.unsent && !isSaid }, here]);
      }
    }
    edge = further;
  }
  return { states: seen.size, wrong: wrong.slice(0, 5) };
}

describe("every way the presses of the sheet and their answers can follow each other", () => {
  it.each([
    ["with no link yet", 0, { press: 2, loss: 4, other: 1, sheet: 2, refusal: 0 }, 13],
    ["with room for one more", PLAN_VIEW_LINK_LIMIT - 1, { press: 2, loss: 3, other: 1, sheet: 2, refusal: 0 }, 12],
    ["with somebody whose sign-in, or whose plan, is in question", 1, { press: 2, loss: 1, other: 1, sheet: 2, refusal: 2 }, 11],
  ] as const)("%s, nothing it says is untrue", (_, before, left, steps) => {
    const { states, wrong } = explore(start(before, left), steps);
    expect(wrong).toEqual([]);
    expect(states).toBeGreaterThan(3_000);
  });
});
