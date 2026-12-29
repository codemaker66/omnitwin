import { planDocumentDigest, type PlanDocumentV1 } from "@omnitwin/types/plan-document";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { describe, expect, it, vi } from "vitest";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import { documentOf, piece, pieceId, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith, VENUE } from "../../model/protocol/server.js";
import type { Plan } from "../../ports/studio-surface.js";
import { planAt, reads, revision, standing } from "../protocol/at-the-page.js";
import { FIXTURES } from "./documents.js";

vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));
const { asStudioHasIt } = await import("../../model/records/in-place.js");
const { FakeStudio } = await import("../../model/records/studio-fake.js");
const { Session } = await import("../../model/protocol/session.js");
type OpenSession = InstanceType<typeof Session>;
type Tab = Awaited<ReturnType<OpenSession["open"]>>;
type Fake = InstanceType<typeof FakeStudio>;

// ---------------------------------------------------------------------------
// The whole bridge with no page: the machine, the device's records and the
// store Studio is handed, over the made-up platform, with a Studio that does
// at the store what a Studio page does, and everything it promised not to.
// ---------------------------------------------------------------------------

interface Room { readonly session: OpenSession; readonly tab: Tab; readonly plan: Plan; readonly studio: Fake }

/** Anna, or somebody who has the link, has the plan open in Studio. */
async function room(document: PlanSentDocumentV1, { person = "anna", more = {} }: { readonly person?: string | null; readonly more?: Parameters<typeof planOf>[1] } = {}): Promise<Room> {
  const session = new Session(serverWith([planOf(document, { owner: person, ...more })]));
  const tab = await session.open(PLAN, { person });
  if (tab.plan === null) throw new Error(`no plan opened: ${JSON.stringify(tab.outcome)}`);
  const plan = asStudioHasIt(tab.plan);
  let made = 0;
  const kept = session.deviceOf(tab).kept;
  const studio = new FakeStudio(plan, () => `e0000000-0000-4000-8000-${String(made += 1).padStart(12, "0")}`, { set: (_, key, text) => { kept.set(key, text); } });
  studio.start();
  return { session, tab, plan, studio };
}
/** What one device holds, by its keys. */
const texts = ({ session }: Room): readonly (readonly [string, string])[] => [...(session.devices[0]?.kept.entries() ?? [])];
const saves = ({ session }: Room): number => session.sent("save").length;
const SET = [{ groupId: "one", ids: [pieceId(1), pieceId(2), pieceId(3)] }];
const chairAt = (count: number): PlanSentDocumentV1["room"]["pieces"][number] => piece(count, { groupId: "one", label: `Chair ${String(count)}` });
const TABLE: PlanDocumentV1 = { ...documentOf(piece(1, { groupId: "one" }), chairAt(2), chairAt(3), piece(4)), room: { pieces: [piece(1, { groupId: "one" }), chairAt(2), chairAt(3), piece(4)], tableSets: SET }, rigidGroups: { current: [[pieceId(3), pieceId(4)]], prior: [[pieceId(90), pieceId(91)]] }, counts: { plannedGuests: 40 } };
const pieces = (document: PlanDocumentV1): readonly string[] => document.room.pieces.map(({ id }) => id.slice(-2));

describe("what Studio does at the store is what the platform is sent", () => {
  it("opening a plan, and leaving it alone for ten minutes: nothing is written into it and nothing is saved, whatever is in it", async () => {
    for (const { name, document, person } of FIXTURES.flatMap((given) => (given.document.room.pieces.length > 1000 ? [] : [{ ...given, person: given.name.endsWith("by link") ? null : "anna" }]))) {
      const one = await room(document as PlanSentDocumentV1, { person });
      const before = one.plan.store.read("room");
      await one.session.pass(600_000);
      expect([one.plan.store.read("room") === before, saves(one), one.tab.shown.words, one.studio.seen.refusals], name).toEqual([true, 0, "Saved", []]);
      expect(revision(one.session), name).toBe(1);
    }
  });

  it("each edit is saved as it was made, one save and one more revision, and nothing else of the plan is another", async () => {
    const [first, second, third, last] = TABLE.room.pieces;
    if (first === undefined || second === undefined || third === undefined || last === undefined) throw new Error("four pieces");
    const kinds: readonly (readonly [Parameters<Fake["edit"]>[0], PlanDocumentV1])[] = [
      [{ type: "move", id: pieceId(4), dx: 0.1, dz: 0.2 }, { ...TABLE, room: { ...TABLE.room, pieces: [first, second, third, { ...last, positionX: 0.1, positionZ: 4 + 0.2 }] } }],
      [{ type: "add", piece: piece(5) }, { ...TABLE, room: { ...TABLE.room, pieces: [...TABLE.room.pieces, piece(5)] } }],
      [{ type: "remove", id: pieceId(4) }, { ...TABLE, room: { ...TABLE.room, pieces: [first, second, third] } }],
      [{ type: "service", tableId: pieceId(1), token: "service-1" }, { ...TABLE, room: { ...TABLE.room, pieces: [{ ...first, tableSetting: "service-1" }, second, third, last] } }],
      [{ type: "stack", baseId: pieceId(4), members: 2 }, { ...TABLE, room: { ...TABLE.room, pieces: [first, second, third, { ...last, stacked: [1, 2].map((count) => ({ ...last, id: `e0000000-0000-4000-8000-${String(count).padStart(12, "0")}`, groupId: null, notes: "" })) }] } }],
      [{ type: "group", ids: [pieceId(1), pieceId(3)] }, { ...TABLE, rigidGroups: { current: [[pieceId(1), pieceId(3)]], prior: [[pieceId(90), pieceId(91)]] } }],
      [{ type: "seat-change", tableId: pieceId(1), chairs: 1 }, { ...TABLE, room: { pieces: [first, second, last], tableSets: [{ groupId: "one", ids: [pieceId(1), pieceId(2)] }] } }],
    ];
    for (const [edit, expected] of kinds) {
      const one = await room(TABLE as PlanSentDocumentV1);
      expect(one.studio.edit(edit), edit.type).toBe(true);
      await one.session.pass(5000);
      expect(standing(one.session), edit.type).toEqual(expected);
      expect([revision(one.session), saves(one), one.tab.shown.words, one.studio.seen.refusals], edit.type).toEqual([2, 1, "Saved", []]);
      // And undone it is the plan it was, in the platform's own words for it.
      expect(one.studio.edit({ type: "undo" }), edit.type).toBe(true);
      await one.session.pass(5000);
      expect([standing(one.session), planDocumentDigest(standing(one.session))], edit.type).toEqual([TABLE, planDocumentDigest(TABLE)]);
    }
  });

  it("another layout has new ids and no groups of the one before it, and the guests stay", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    expect(one.studio.edit({ type: "replace-layout", pieces: [piece(7), piece(8, { stacked: [piece(9)] as never })] })).toBe(true);
    await one.session.pass(5000);
    const now = standing(one.session);
    expect([pieces(now), now.room.tableSets, now.rigidGroups, now.counts]).toEqual([["01", "02", "03"], null, null, { plannedGuests: 40 }]);
  });

  it("a change of several records is one change to everybody: one save, and one notice in the tab beside it", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    const second = await one.session.open(PLAN);
    const heard: (readonly string[])[] = [];
    if (second.plan === null) throw new Error("no second tab");
    asStudioHasIt(second.plan).store.subscribe(({ names }) => { heard.push(names); });
    expect(one.studio.edit({ type: "seat-change", tableId: pieceId(1), chairs: 3 })).toBe(true);
    await one.session.settle();
    expect(heard).toEqual([["cards", "list", "room"]]);
    await one.session.pass(5000);
    expect(saves(one)).toBe(1);
    // And the tab beside it goes on from what it heard.
    expect(asStudioHasIt(second.plan).store.read("list")).toBe("seat-change;");
  });

  it("what stays on the device is in no request: not the guest list, the cards, what is only noted about the event, the set-ups, a stall or the tab's undo", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    const kept = ["list", "cards", "setups", "market/fair"];
    for (const name of kept) one.plan.store.write(name, `MARKER in ${name}`);
    const event = JSON.stringify({ plan: { title: "The spring dinner", date: "", guests: "", exclusive: false, entries: [], draftId: PLAN, notes: "MARKER in its notes", questions: "MARKER in its questions" }, stops: [], linen: true, reduced: null });
    one.plan.store.write("event", event);
    one.plan.tab.write("undo/event", "MARKER in undo");
    expect(one.studio.edit({ type: "seat-change", tableId: pieceId(1), chairs: 4 })).toBe(true);
    await one.session.pass(65_000);
    expect(saves(one)).toBe(1);
    expect(kept.every((name) => one.plan.store.read(name)?.startsWith(`MARKER in ${name}`) === true)).toBe(true);
    expect([one.plan.store.read("event"), standing(one.session).brief?.title]).toEqual([event, "The spring dinner"]);
    const asked = [...one.session.log.map((sent) => sent.asked), ...one.session.wire.map((sent) => sent.asked)];
    expect(asked.length).toBeGreaterThan(1);
    expect(JSON.stringify(asked)).not.toContain("MARKER");
  });
});

describe("what Studio has promised not to do, done all the same", () => {
  /** Whether the platform still has the plan as it was, and the device the room as it was. */
  async function done(how: Parameters<Fake["edit"]>[0], one: Room): Promise<{ readonly answered: boolean; readonly sameHere: boolean; readonly sameThere: boolean; readonly saves: number }> {
    const [here, there, before] = [one.plan.store.read("room"), standing(one.session), saves(one)];
    const answered = one.studio.edit(how);
    await one.session.pass(65_000);
    return { answered, sameHere: one.plan.store.read("room") === here, sameThere: standing(one.session) === there, saves: saves(one) - before };
  }

  it("the store refuses a sample, a write while the plan can only be looked at, and the loss of a held piece, with nothing written", async () => {
    const held = documentOf(piece(1), piece(2, { notes: "Nut allergy" }));
    const cases = [
      ["counter-1", await room(TABLE as PlanSentDocumentV1), "room-not-placed"],
      ["write-while-read-only", await room(TABLE as PlanSentDocumentV1, { more: { review: "submitted" } }), "read-only"],
      ["drop-held", await room(held, { person: null }), "held-piece-removed"],
    ] as const;
    for (const [how, one, reason] of cases) {
      const before = texts(one);
      expect(await done({ type: "misbehave", how }, one), how).toEqual({ answered: false, sameHere: true, sameThere: true, saves: 0 });
      expect(one.studio.seen.refusals, how).toEqual([reason]);
      expect(texts(one).filter(([key]) => key.includes("/studio/")), how).toEqual(before.filter(([key]) => key.includes("/studio/")));
    }
  });

  it("a page that has gone on past a plan it may only look at offers no edit, and the store is not even asked", async () => {
    const one = await room(TABLE as PlanSentDocumentV1, { more: { review: "submitted" } });
    expect([one.studio.edit({ type: "move", id: pieceId(1), dx: 1, dz: 0 }), one.studio.seen.refusals, one.tab.shown.state]).toEqual([false, [], "view-only"]);
  });

  it("a mark on an object, a field nobody named, an id that is no plan's and one piece too many: kept here, said, and sent to nobody", async () => {
    for (const [how, more] of [["held-mark-on-object", ""], ["field-not-named", ""], ["local-id", ""], ["over-the-limit", "1,001"]] as const) {
      const one = await room(TABLE as PlanSentDocumentV1);
      expect(await done({ type: "misbehave", how }, one), how).toEqual({ answered: true, sameHere: false, sameThere: true, saves: 0 });
      expect(reads(one.tab), how).toMatch(/^Not saved: kept on this device \| ./u);
      expect(reads(one.tab), how).toContain(more);
    }
  });

  it("two writes that belong together, made apart: both are kept, and the plan is as it was", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    expect(await done({ type: "misbehave", how: "two-writes-no-transaction" }, one)).toEqual({ answered: true, sameHere: true, sameThere: true, saves: 0 });
    expect(["list", "cards"].map((name) => one.plan.store.read(name))).toEqual(["Ada", "Ada"]);
  });

  it("a write past the store, under Studio's own older key: the plan here and on the platform is as it was", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    expect(await done({ type: "misbehave", how: "raw-storage" }, one)).toEqual({ answered: true, sameHere: true, sameThere: true, saves: 0 });
    expect([one.tab.shown.words, one.studio.seen.refusals]).toEqual(["Saved", []]);
  });

  it("chairs that lose their table: it is what stands in the room, so it is what is saved, with no group said outright", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    expect(await done({ type: "misbehave", how: "drop-membership" }, one)).toMatchObject({ answered: true, sameHere: false, sameThere: false, saves: 1 });
    expect(standing(one.session).room.pieces.map(({ groupId }) => groupId)).toEqual([null, null, null, undefined]);
  });

  it("Studio itself lets a held piece stay, and goes to no plan's limit and one more", async () => {
    const one = await room(documentOf(piece(1), piece(2, { notes: "Nut allergy" })), { person: null });
    expect(one.plan.held.ids()).toEqual([pieceId(2)]);
    expect([one.studio.edit({ type: "remove", id: pieceId(2) }), one.studio.edit({ type: "replace-layout", pieces: [piece(3)] }), one.studio.edit({ type: "remove", id: pieceId(1) }), one.studio.seen.refusals]).toEqual([false, false, true, []]);
    const full = await room(documentOf(...Array.from({ length: 1000 }, (_, count) => piece(count + 1))));
    expect([full.studio.edit({ type: "add", piece: piece(1001) }), full.studio.edit({ type: "stack", baseId: pieceId(1), members: 1 }), full.studio.seen.refusals]).toEqual([false, false, []]);
  });
});

describe("a Studio page that goes on while something happens beside it", () => {
  it("a tab beside it has changed the room: this page writes nothing over it, and goes on from what stands there", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    const second = await one.session.open(PLAN);
    if (second.plan === null) throw new Error("no second tab");
    const other = new FakeStudio(asStudioHasIt(second.plan), () => pieceId(500), { set: () => undefined });
    other.start();
    expect(other.edit({ type: "move", id: pieceId(4), dx: 5, dz: 0 })).toBe(true);
    // Its browser has not told this page yet.
    expect(one.studio.edit({ type: "move", id: pieceId(1), dx: 1, dz: 0 })).toBe(false);
    await one.session.settle();
    expect(one.studio.edit({ type: "move", id: pieceId(1), dx: 1, dz: 0 })).toBe(true);
    await one.session.pass(5000);
    expect(standing(one.session).room.pieces.map(({ positionX }) => positionX)).toEqual([1, 0, 0, 5]);
  });

  it("the device fills up: the change is in the page, the words say so, and it is saved from there", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    one.session.deviceOf(one.tab).full = true;
    one.session.answers = false;
    expect(one.studio.edit({ type: "seat-change", tableId: pieceId(1), chairs: 1 })).toBe(true);
    await one.session.pass(20_000);
    expect([one.plan.store.keptOn, one.tab.shown.words]).toEqual(["tab", "Offline: kept in this tab"]);
    one.session.answers = true;
    await one.session.pass(65_000);
    expect([one.tab.shown.words, pieces(standing(one.session))]).toEqual(["Saved", ["01", "02", "04"]]);
  });

  it("somebody else signs in at this computer: what is on the screen is left alone, and theirs is another plan's copy", async () => {
    const one = await room(TABLE as PlanSentDocumentV1);
    one.session.answers = false;
    expect(one.studio.edit({ type: "move", id: pieceId(4), dx: 1, dz: 0 })).toBe(true);
    const anna = deviceKey(scopeOf("anna", VENUE.id, PLAN), "studio", "room");
    const hers = texts(one).find(([key]) => key === anna)?.[1];
    await one.session.signIn(0, { kind: "signed-in", personId: "ben" });
    await one.session.pass(65_000);
    expect(texts(one).find(([key]) => key === anna)?.[1]).toBe(hers);
    expect(texts(one).filter(([key]) => key.includes("/ben/") || key.startsWith("vv:bridge:1:ben"))).toEqual([]);
    expect(planAt(one.session).versions).toHaveLength(1);
  });
});
