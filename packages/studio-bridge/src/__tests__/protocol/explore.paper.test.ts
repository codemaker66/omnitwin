import { describe, expect, it } from "vitest";
import { isAtPaper, NO_PAPER, onPaper, type PaperAsk, type PaperEvent, type PaperState } from "../../core/protocol/paper.js";
import type { Heard } from "../../core/protocol/answers.js";

// Every way the presses for a PDF, the saves before it, the answers and the shutting of the sheet can follow each other, up
// to a length. The platform has the plan in versions, and the paper is of the one that it has when it is asked.

interface World {
  readonly paper: PaperState;
  /** The version that the platform has, and whether something of theirs is not in it yet. */
  readonly version: number;
  readonly isSaved: boolean;
  /** What is on its way, with what the platform has said to it: the last may be one that the sheet asks for no more. */
  readonly asked: readonly { readonly ask: PaperAsk; readonly answer: Heard }[];
  readonly waits: boolean;
  /** How often the page has asked since they pressed. */
  readonly since: number;
  /** The version that they last asked for a paper of, at the least. */
  readonly from: number;
  readonly checks: number;
  readonly left: Readonly<Record<"press" | "change" | "loss" | "refusal" | "sheet", number>>;
}

const start = (left: World["left"]): World => ({ paper: NO_PAPER, version: 1, isSaved: true, asked: [], waits: false, since: 0, from: 1, checks: 0, left });
const spends = (world: World, what: keyof World["left"]): World => ({ ...world, left: { ...world.left, [what]: world.left[what] - 1 } });
const paperOf = (version: number): Heard => ({ kind: "response", status: 200, isJson: true, json: { data: { name: "Plan.pdf", pdf: btoa(`%PDF-1.3 ${String(version)}`), revision: version, savedAt: "2026-12-24T12:00:00.000Z", timezone: "Europe/London" } } });
const refused = (status: number, code: string): Heard => ({ kind: "response", status, isJson: true, json: { error: "No.", code } });

function told(world: World, event: PaperEvent): World {
  const { state, effects } = onPaper(world.paper, event);
  let { asked, waits, since, checks } = world;
  if (event.type === "waited") waits = false;
  if (event.type === "pressed" && state !== world.paper) since = 0;
  for (const effect of effects) {
    if (effect.type === "ask") {
      asked = [...asked, { ask: effect.ask, answer: paperOf(world.version) }];
      since += 1;
    } else if (effect.type === "wait") waits = true;
    else checks += 1;
  }
  return { ...world, paper: state, asked, waits, since, checks };
}

const isMade = ({ paper }: World): boolean => paper.ask !== null || paper.waitsFor !== null;

function next(world: World): readonly (readonly [string, World])[] {
  const { paper, asked, left } = world;
  const can: (readonly [string, World])[] = [];
  for (const one of asked) {
    const name = one.ask.request === paper.ask?.request ? "the answer" : "an answer from before";
    const rest = { ...world, asked: asked.filter((other) => other !== one) };
    const hears = (answer: Heard, of: World): World => told(of, { type: "answered", request: one.ask.request, answer, knows: "the plan" });
    can.push([`${name} comes`, hears(one.answer, rest)]);
    if (left.loss > 0) can.push([`${name} is lost`, hears({ kind: "none", why: "timeout" }, spends(rest, "loss"))]);
    if (left.refusal > 0) for (const [status, code] of [[401, "SIGN_IN_ENDED"], [403, "PLAN_NOT_YOURS_TO_SHARE"], [409, "PLAN_ROOM_NOT_IN_USE"], [429, "RATE_LIMITED"]] as const) can.push([`${name} is ${code}`, hears(refused(status, code), spends(rest, "refusal"))]);
  }
  if (world.waits) can.push(["the wait is over", told(world, { type: "waited" })]);
  if (left.press > 0) {
    // While one is being made a press does nothing: the button is not there.
    const from = { ...spends(world, "press"), from: isMade(world) ? world.from : world.version };
    can.push(["they press", told(from, { type: "pressed", online: true, isSaved: world.isSaved, canBeSaved: true })], ["they press with no connection", told(from, { type: "pressed", online: false, isSaved: world.isSaved, canBeSaved: true })]);
    if (!world.isSaved) can.push(["they press while the page asks them something", told(from, { type: "pressed", online: true, isSaved: false, canBeSaved: false })]);
  }
  if (left.change > 0) can.push(["they change the plan", { ...spends(world, "change"), isSaved: false }]);
  if (!world.isSaved) {
    const landed = { ...world, isSaved: true, version: world.version + 1 };
    can.push(["it is saved", told({ ...landed, from: paper.waitsFor === "the-save" ? landed.version : world.from }, { type: "saved" })]);
  }
  if (paper.file !== null) can.push(["they take the file away", told(world, { type: "over", why: "not-sent" })]);
  if (left.sheet > 0) can.push(["the sheet is shut", { ...told(spends(world, "sheet"), { type: "shut" }), since: 0 }]);
  return can;
}

function wrongAt({ paper, asked, waits, since, from, checks }: World, before: World): readonly string[] {
  const { ask, waitsFor, file, trouble } = paper;
  const isOut = ask !== null && asked.some((one) => one.ask.request === ask.request);
  const isMaking = ask !== null || waitsFor !== null;
  return [
    ...(isMaking && !isOut && !waits ? ["it is at work, and nothing will ever end it"] : []),
    ...(isMaking && (file !== null || trouble !== null) ? ["it is at work, and says that it has ended"] : []),
    ...(file !== null && file.revision < from ? ["it shows less than there was when they asked for it"] : []),
    ...(file !== null && trouble !== null ? ["it has one, and says that it has none"] : []),
    ...(trouble?.why === "busy" && !waits ? ["it says that it was asked for too often, and will say so for ever"] : []),
    ...(since > 4 ? ["it asks without end"] : []),
    ...(asked.length > before.asked.length && !before.isSaved && paper.requests !== before.paper.requests && before.paper.waitsFor !== "the-save" && before.paper.waitsFor !== "the-next-try" && before.paper.ask === null ? ["it asks for a paper of what is not saved"] : []),
    ...((trouble?.why === "signed-out" || trouble?.why === "not-theirs") && checks === 0 ? ["it says that it is not theirs, and nobody asks how the plan stands"] : []),
    ...(isAtPaper(paper) === (isMaking || file !== null) ? [] : ["it does not know whether it is at one"]),
  ];
}

describe("every way a PDF can be asked for, and come to an end", () => {
  it.each([
    ["with answers that are lost", { press: 3, change: 2, loss: 4, refusal: 0, sheet: 1 }, 12],
    ["with a platform that refuses", { press: 2, change: 1, loss: 1, refusal: 2, sheet: 2 }, 13],
  ] as const)("%s, nothing it says is untrue, and it never stands still", (_what, left, steps) => {
    const seen = new Set<string>();
    const wrong: string[] = [];
    const ended = new Set<string>();
    let edge: readonly (readonly [World, readonly string[]])[] = [[start(left), []]];
    for (let step = 0; step < steps && edge.length > 0 && wrong.length < 5; step += 1) {
      const further: (readonly [World, readonly string[]])[] = [];
      for (const [world, way] of edge) {
        for (const [name, after] of next(world)) {
          const key = JSON.stringify({ ...after, checks: Math.min(after.checks, 1) });
          if (seen.has(key)) continue;
          seen.add(key);
          const here = [...way, name];
          for (const one of wrongAt(after, world)) wrong.push(`${one}: ${here.join(", ")}`);
          ended.add(after.paper.file === null ? after.paper.trouble?.why ?? "none" : "a file");
          further.push([after, here]);
        }
      }
      edge = further;
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(seen.size).toBeGreaterThan(4_500);
    expect([...ended].sort()).toEqual(left.refusal === 0 ? ["a file", "no-answer", "none", "offline", "unsaved"] : ["a file", "busy", "none", "not-theirs", "offline", "room-gone", "signed-out", "unsaved"]);
  });
});
