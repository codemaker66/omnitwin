import { describe, expect, it } from "vitest";
import { PLAN_HISTORY_PAGE } from "@omnitwin/types/plan-earlier";
import type { Heard } from "../../core/protocol/answers.js";
import { lookBack, NOT_LOOKING_BACK, type HistoryAsk, type HistoryEvent, type HistoryState } from "../../core/protocol/history.js";
import { claimsNothingStands } from "../../core/protocol/history-sheet.js";
import { annasPlan, documentOf, piece, PLAN } from "../../model/protocol/made-up.js";
import { acted, handle, tokenOf, type ServerState, type ServerVersion } from "../../model/protocol/server.js";

// Every way the presses of the sheet "Earlier versions", the answers to them, and what others do to the plan can follow
// each other, up to a length. At each point what the page has to say is held against the versions the platform has.

const NOW = "2026-12-24T12:00:00.000Z";
const at = (revision: number): string => `2026-12-24T0${String(revision)}:00:00.000Z`;
const version = (revision: number, count: number): ServerVersion => ({ revision, at: at(revision), document: documentOf(...Array.from({ length: count }, (_, one) => piece(one + 1, one === 0 ? { label: "Moira Kerr" } : {}))), by: "this page", person: "anna", saveId: null });
/** Two saves of one sitting, then one by itself, and the version on this page's screen. */
const FIRST: ServerState = annasPlan({ versions: [version(1, 1), { ...version(2, 2), at: "2026-12-24T01:04:00.000Z" }, version(3, 3)] }, { staff: ["ben"] });
/** The version this page stands on. It stays on it: a page that hears of a newer one asks for nothing over it. */
const HERE = 3;
/** Which version went to the venue, until another one does. The venue's administrator, whom no review holds, went on from it. */
const WENT = 2;
const theyWent = (versions: readonly ServerVersion[]): ServerState => annasPlan({ versions, review: "approved", sentAt: at(2), sends: [{ key: "one", revision: WENT, version: 1, created: true, sentBy: "anna", sentAt: at(2) }],
  frozen: [{ version: 1, revision: WENT, document: documentOf(piece(1), piece(2)), contentDigest: "", frozenAt: at(2), name: "A made-up plan", approved: true }] }, { staff: ["anna", "ben"] });
const SENT = theyWent(FIRST.plans[PLAN]?.versions ?? []);
/** The same so long ago that the first page of the list does not reach back to it. */
const LONG_AGO = theyWent([version(1, 1), { ...version(2, 2), at: "2026-12-24T01:04:00.000Z" }, ...Array.from({ length: PLAN_HISTORY_PAGE + 1 }, (_, one) => ({ ...version(one + 3, 3), at: new Date(Date.parse(at(3)) + one * 6 * 3_600_000).toISOString() }))]);

interface World {
  readonly look: HistoryState;
  readonly server: ServerState;
  /** What the page waits for an answer to. */
  readonly asked: HistoryAsk | null;
  /** Requests to bring a version back that the page has given up, and that may still reach the platform. */
  readonly late: readonly HistoryAsk[];
  readonly waits: boolean;
  /** Whether the plan has another version, by no answer to this page, since it last read the list. */
  readonly moved: boolean;
  /** Their press to bring a version back, until they have been told how it ended, or pressed something else. */
  readonly pressed: boolean;
  /** Which version the page's press asks for as the one that went: by the venue's number for it, by none, as over an older platform, or by none at all, where it has no such press. */
  readonly asks: "by its number" | "the newest" | null;
  /** The version they asked for last: none but that may ever be on screen. "went": the one that had gone last when the list was read. */
  readonly wanted: number | "went" | null;
  readonly went: number | null;
  /** They asked for the one that went, and it is neither there nor have they been told why not. */
  readonly sought: boolean;
  readonly wrong: readonly string[];
  readonly left: Readonly<Record<"press" | "loss" | "other" | "sheet" | "refusal", number>>;
}

const start = (left: World["left"], server: ServerState, asks: World["asks"]): World => ({ look: NOT_LOOKING_BACK, server, asks, asked: null, late: [], waits: false, moved: true, pressed: false, wanted: null, went: null, sought: false, wrong: [], left });
const versionsOf = ({ server }: World): readonly ServerVersion[] => server.plans[PLAN]?.versions ?? [];
const wentOf = ({ server }: World): number | null => server.plans[PLAN]?.sends?.at(-1)?.revision ?? null;
const broughtBack = (world: World): readonly ServerVersion[] => versionsOf(world).filter(({ back }) => back !== undefined);

/** The platform does what was asked, and answers. */
const reaches = ({ server }: World, { does }: HistoryAsk): ReturnType<typeof handle> => handle(server, { what: "history", ref: PLAN, auth: { token: tokenOf("anna"), claimSecret: null }, does }, "this page", NOW);

function told(world: World, event: HistoryEvent): World {
  const next = lookBack(world.look, event);
  let { asked, waits, late } = world;
  const wrong = [...world.wrong];
  if (event.type === "answered") asked = null;
  if (event.type === "waited") waits = false;
  for (const effect of next.effects) {
    if (effect.type === "ask") {
      if (asked?.what === "bring-back") wrong.push("another thing is asked while a version is being brought back");
      asked = effect.ask;
      waits = false;
    } else if (effect.type === "wait") waits = true;
    else if (effect.type === "brought-back") {
      const stands = versionsOf(world).find(({ revision }) => revision === effect.revision);
      if (stands?.back === undefined || effect.from !== versionsOf(world).find(({ revision }) => revision === stands.back)?.at) wrong.push("it says that a version was brought back, and it was not that one");
    }
  }
  // A wait that nobody waits for any more changes nothing when it is over.
  if (!next.state.waits) waits = false;
  late = late.filter(({ what }) => what === "bring-back");
  return { ...world, look: next.state, asked, waits, late, wrong, went: event.type === "answered" && world.look.ask?.what === "list" && world.wanted === "went" && world.look.version === null ? wentOf(world) : world.went, ...wantedAfter(world, event, next.state) };
}

/** What they want to see now that this has happened. A version that is being brought back stays where it is. */
function wantedAfter({ look, wanted, sought, asks }: World, event: HistoryEvent, after: HistoryState): Pick<World, "wanted" | "sought"> {
  const why = after.trouble?.why;
  if (why === "signed-out" || why === "not-theirs") return { wanted: null, sought: false };
  const isBringing = look.ask?.what === "bring-back" || look.isBack;
  // What became of a room that they were bringing back is told first.
  if (event.type === "sought" && !look.isOpen && look.trouble !== null && !isBringing) return { wanted: null, sought: false };
  if (event.type === "sought") return isBringing ? { wanted, sought } : { wanted: asks === "by its number" ? WENT : "went", sought: true };
  if (event.type === "shut") return isBringing ? { wanted, sought } : { wanted: null, sought: false };
  if (event.type === "look" && after !== look) return { wanted: event.revision, sought: false };
  if (event.type === "saves" && after !== look) return { wanted: look.version === null ? null : wanted, sought: false };
  return { wanted, sought: sought && after.version === null && (why === undefined || why === "no-answer" || why === "busy") };
}

const spends = (world: World, what: keyof World["left"]): World => ({ ...world, left: { ...world.left, [what]: world.left[what] - 1 } });
const refused = (status: number, code: string): Heard => ({ kind: "response", status, isJson: true, json: { error: "No.", code } });
const LOST: Heard = { kind: "none", why: "timeout" };
const asksForWhatWent = (world: World): readonly (readonly [string, World])[] => (world.asks === null ? [] : [["they ask for what went", { ...told(world, { type: "sought", which: { revision: null, version: world.asks === "by its number" ? 1 : null } }), pressed: world.pressed && !world.look.isOpen && world.look.trouble !== null }]]);

/** Each thing that can happen now, by name. */
function next(world: World): readonly (readonly [string, World])[] {
  const { asked, left, late, look } = world;
  const can: (readonly [string, World])[] = [];
  if (asked !== null) {
    const answered = (answer: Heard, of: World): World => told(of, { type: "answered", request: asked.request, answer });
    const { server, answer } = reaches(world, asked);
    can.push(["it is answered", answered(answer, { ...world, server, moved: asked.what === "list" ? false : world.moved || server !== world.server })]);
    if (left.loss > 0) {
      const spent = spends(world, "loss");
      if (asked.what === "bring-back") can.push(["the answer is lost", answered(LOST, { ...spent, server, moved: true })]);
      can.push(["it is lost, or late", answered(LOST, { ...spent, late: [...late, asked] })]);
    }
    if (left.refusal > 0) {
      const spent = spends(world, "refusal");
      can.push(["the sign-in is not taken", answered(refused(401, "SIGN_IN_ENDED"), spent)], ["the platform is busy", answered(refused(429, "RATE_LIMITED"), spent)]);
      can.push(["the plan is not theirs", answered(refused(403, "PLAN_HISTORY_NOT_YOURS"), spent)], ["the version cannot be read", answered(refused(409, "PLAN_VERSION_UNREADABLE"), spent)]);
    }
  }
  if (world.waits) can.push(["the wait is over", told(world, { type: "waited" })]);
  for (const [which, ask] of late.entries()) can.push(["a late one arrives", { ...world, server: reaches(world, ask).server, late: late.filter((_, other) => other !== which), moved: true }]);
  if (left.sheet > 0) {
    const spent = spends(world, "sheet");
    if (look.isOpen) can.push(["it is shut", { ...told(spent, { type: "shut" }), pressed: false }], ["they come back to it", told(spent, { type: "looked-again" })], ["the plan has moved", told(spent, { type: "moved" })]);
    else can.push(["it is opened", told(spent, { type: "opened" })], ...asksForWhatWent(spent));
  }
  if (left.press > 0 && look.isOpen) can.push(...asksForWhatWent(spends(world, "press")));
  if (left.press > 0 && look.isOpen) {
    const press = (name: string, event: HistoryEvent): void => {
      const after = told(spends(world, "press"), event);
      const isTaken = after.look !== look;
      can.push([name, { ...after, pressed: isTaken ? event.type === "bring-back" : world.pressed }]);
    };
    press("look at the oldest", { type: "look", revision: 1 });
    press("look at the sitting", { type: "look", revision: 2 });
    press("show its saves", { type: "saves", of: 2 });
    if (look.sitting !== null) press("put its saves away", { type: "saves", of: null });
    if (look.version !== null) {
      press("back to the list", { type: "look", revision: null });
      // The sheet offers it for none that is newer than the one on this page.
      if (look.version.revision < HERE) {
        press("bring it back", { type: "bring-back", over: HERE, online: true });
        press("bring it back with no connection", { type: "bring-back", over: HERE, online: false });
      }
    }
  }
  if (left.other > 0) {
    const spent = spends(world, "other");
    can.push(["a colleague saves", { ...spent, moved: true, server: acted(world.server, { type: "colleague-adds", planId: PLAN, piece: piece(9) }, NOW) }]);
    can.push(["the venue takes the plan", { ...spent, server: acted(world.server, { type: "review", planId: PLAN, status: "submitted" }, NOW) }]);
    can.push(["a name is taken out", { ...spent, moved: true, server: acted(world.server, { type: "erasure", planId: PLAN, name: "Moira Kerr" }, NOW) }]);
  }
  return can;
}

/** What is wrong at this point. Nothing, if the page is right. */
function wrongAt(world: World): readonly string[] {
  const { look, asked, waits, moved, pressed } = world;
  const wrong: string[] = [...world.wrong];
  const { trouble, ask, list, version: looked, sitting } = look;
  if (ask !== null && asked?.request !== ask.request && !waits) wrong.push("it is at work, and nothing will ever end it");
  if (look.isOpen && ask === null && trouble === null && !look.isBack && look.isStale) wrong.push("what is on screen is to be read again, and is not");
  if (broughtBack(world).length > 1) wrong.push("it was brought back twice");
  if (trouble !== null && claimsNothingStands(look) && broughtBack(world).length > 0) wrong.push("it says that nothing was brought back, and it was");
  if (pressed && ask === null && !look.isBack && trouble === null) wrong.push("their press came to an end, and it says nothing");
  if ((trouble?.why === "signed-out" || trouble?.why === "not-theirs") && (list !== null || looked !== null || sitting !== null)) wrong.push("it shows them what it says they are not given");
  const isQuiet = look.isOpen && ask === null && trouble === null && !look.isBack;
  if (isQuiet && list === null) wrong.push("there is no list, and it says nothing");
  const wanted = world.wanted === "went" ? world.went : world.wanted;
  if (looked !== null && looked.revision !== wanted) wrong.push(`version ${String(looked.revision)} is on screen, and they asked for ${wanted === null ? "none" : `version ${String(wanted)}`}`);
  if (isQuiet && world.sought) wrong.push("they asked for the version that went, and are shown the list, and nothing says why");
  if (isQuiet && !moved) {
    const now = reaches(world, { request: 0, what: "list", does: { what: "list", before: null, each: false }, tries: 1, fresh: false }).answer;
    const entries = now.kind === "response" ? (now.json as { readonly data: { readonly entries: readonly { readonly revision: number }[] } }).data.entries : [];
    if (JSON.stringify(list?.entries.slice(0, PLAN_HISTORY_PAGE).map((entry) => entry.revision)) !== JSON.stringify(entries.map((entry) => entry.revision))) wrong.push("its list is not the platform's");
  }
  if (isQuiet && sitting !== null && sitting.before === null && JSON.stringify(sitting.entries.map((entry) => entry.revision)) !== JSON.stringify([2, 1])) wrong.push("the saves it shows are not that sitting's");
  return wrong;
}

/** Every state within so many steps, each looked at once. */
function explore(first: World, steps: number): { readonly states: number; readonly wrong: readonly string[] } {
  const seen = new Set<string>();
  const documents = new WeakMap<object, number>();
  let count = 0;
  const numbered = (document: object): number => {
    const known = documents.get(document) ?? (count += 1);
    documents.set(document, known);
    return known;
  };
  const keyOf = ({ server, ...world }: World): string => {
    const plan = server.plans[PLAN];
    return JSON.stringify([world, plan?.review, plan?.removals, plan?.versions.map((one) => [one.revision, one.back ?? 0, one.document.room.pieces.length])], (_, value: unknown) =>
      (typeof value === "string" && value.length > 200 ? value.length : value)).replace(/"(?:request|requests)":\d+/gu, "") + (plan === undefined ? "" : String(Math.min(numbered(plan), 0)));
  };
  let edge: readonly (readonly [World, readonly string[]])[] = [[first, []]];
  const wrong: string[] = [];
  for (let step = 0; step < steps && edge.length > 0 && wrong.length < 5; step += 1) {
    const further: (readonly [World, readonly string[]])[] = [];
    for (const [world, way] of edge) {
      for (const [name, after] of next(world)) {
        const key = keyOf(after);
        if (seen.has(key)) continue;
        seen.add(key);
        const here = [...way, name];
        for (const one of wrongAt(after)) wrong.push(`${one}: ${here.join(", ")}`);
        // Once they have been told how it ended, it is over.
        further.push([{ ...after, pressed: after.pressed && after.look.trouble === null }, here]);
      }
    }
    edge = further;
  }
  return { states: seen.size, wrong: wrong.slice(0, 5) };
}

describe("every way the presses of the sheet and their answers can follow each other", () => {
  it.each([
    ["while requests are lost or late", { press: 3, loss: 4, other: 1, sheet: 2, refusal: 0 }, FIRST, null, 13],
    ["while others work on the plan", { press: 3, loss: 2, other: 2, sheet: 2, refusal: 0 }, FIRST, null, 11],
    ["with somebody whose sign-in, or whose plan, is in question", { press: 3, loss: 1, other: 1, sheet: 2, refusal: 2 }, FIRST, null, 11],
    ["and with the version that went to the venue asked for", { press: 2, loss: 3, other: 1, sheet: 2, refusal: 1 }, SENT, "by its number", 10],
    ["and where the platform numbers none of them", { press: 2, loss: 2, other: 1, sheet: 2, refusal: 1 }, SENT, "the newest", 9],
    ["and with that one further back than the list has been read", { press: 2, loss: 3, other: 1, sheet: 2, refusal: 0 }, LONG_AGO, "by its number", 10],
  ] as const)("%s, nothing it says is untrue", (_, left, server, asks, steps) => {
    const { states, wrong } = explore(start(left, server, asks), steps);
    expect(wrong).toEqual([]);
    expect(states).toBeGreaterThan(3_000);
  });
});
