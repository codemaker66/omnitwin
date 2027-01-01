import { describe, expect, it } from "vitest";
import { madeFrom, named, openedEvent, unasked, withMet } from "../../model/protocol/account.js";
import { acted, currentOf, emptyDocument, serverWith } from "../../model/protocol/server.js";
import { added, annasPlan, briefOf, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { newDevice } from "../../model/protocol/records.js";
import { Session } from "../../model/protocol/session.js";
import { onceThere, settled } from "../../core/protocol/judge.js";
import { hasUnsent } from "../../core/protocol/phase.js";
import { DINING_TABLE_ASSET_IDS } from "@omnitwin/types/plan-projection";
import { deviceKey, NOBODY, scopeOf } from "../../core/records/scope.js";
import { recordOf } from "../records/a-page.js";
import { allIsWell, place, placeHere, reads, revision } from "./at-the-page.js";
import { VENUE } from "../../model/protocol/server.js";

// The rows of contract 3.8, each as somebody meets it: what this device holds, what the platform has, and what opens.

const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
const scope = scopeOf("anna", VENUE.id, PLAN);

describe("what opens, beside what this device already holds", () => {
  it("nothing here: the platform's plan is placed, and it is Saved", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    expect([tab.outcome?.kind, reads(tab), tab.reloads]).toEqual(["plan", "Saved", 0]);
    expect(session.log.map((one) => one.asked.what)).toEqual(["load"]);
    allIsWell(session);
  });

  it("a plan with no pieces opens empty, and never as anything else", async () => {
    const session = new Session(serverWith([planOf(emptyDocument())]));
    const tab = await session.open(PLAN);
    expect([tab.outcome?.kind, reads(tab)]).toEqual(["empty", "Saved"]);
  });

  it("clean, and the same version: it opens as it is, and nothing is sent", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.reopen();
    await session.pass(20_000);
    expect(reads(tab)).toBe("Saved");
    expect(session.sent("save")).toEqual([]);
  });

  it("clean, and the platform has a newer one: it is brought in", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act(colleague);
    await tab.reopen();
    expect(reads(tab)).toBe("Saved | The newer saved version is open.");
    expect(tab.plan?.store.read("room")).toContain(piece(9).id);
    allIsWell(session);
  });

  it("clean and newer, over this device's own last save: that is set aside first, and named", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    await session.pass(5000);
    session.act(colleague);
    await tab.reopen();
    expect(reads(tab)).toMatch(/^Saved \| The newer saved version is open\. Your last saved version, set aside at \d{2}:\d{2}, is kept on this device until 23 January\.$/u);
    expect(tab.shown.actions).toEqual([{ id: "restore", label: "Restore your last saved version" }]);
    allIsWell(session);
  });

  it("unsent work, and the version it was made from: the work opens and goes, and the saved version is on offer until it has", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    await tab.reopen();
    expect(reads(tab)).toBe("Saving | Restored changes on this device.");
    expect(tab.offers).toEqual(["open-saved-version"]);
    expect(placeHere(tab)).toBe(3);
    await session.pass(5000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("unsent work the platform holds already, under a newer revision: that revision is taken, and it is Saved", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(3)(documentOf(piece(1), piece(2))) });
    await tab.reopen();
    expect(reads(tab)).toBe("Saved");
    await session.pass(10_000);
    expect(session.sent("save")).toEqual([]);
    allIsWell(session);
  });

  it("the same for somebody who is not shown notes, when a colleague had put one in: that version's held pieces come with it", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(3)(documentOf(piece(1), piece(2, { notes: "By the door" }))) });
    await tab.reopen();
    expect([tab.shown.words, tab.plan?.held.ids(), session.sent("save")]).toEqual(["Saved", [piece(2).id], []]);
    allIsWell(session);
  });

  it("unsent work, and the platform has another version: the work opens, and the person is asked", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    session.act(colleague);
    await tab.reopen();
    expect([tab.shown.words, tab.offers, placeHere(tab)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 3]);
    await session.pass(120_000);
    expect(session.sent("save")).toEqual([]);
    allIsWell(session);
  });

  it("records with no base recorded are judged by what they hold, and never replaced unasked", async () => {
    for (const same of [true, false]) {
      const session = new Session(annasPlan());
      const tab = await session.open(PLAN);
      if (!same) await tab.change(moved(3));
      const { kept } = session.deviceOf(tab);
      tab.close();
      kept.delete(deviceKey(scope, "bridge", "base"));
      await tab.reopen();
      expect([tab.shown.words, placeHere(tab)]).toEqual(same ? ["Saved", 0] : ["Changed elsewhere", 3]);
      allIsWell(session);
    }
  });

  it("unsent work at a plan that has been sent is kept and shown, never replaced", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await tab.reopen();
    expect(tab.shown).toMatchObject({ state: "changed-elsewhere", cause: "sent", readOnly: { reason: "sent" } });
    expect(tab.shown.detail).toContain("This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept on this device.");
    expect(placeHere(tab)).toBe(3);
    allIsWell(session);
  });

  it("a plan that cannot be reached opens from this device, says since when it was not checked, and is sent when somebody answers", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    tab.online = false;
    await tab.reopen();
    expect(tab.shown.words).toBe("Offline: kept on this device");
    expect(tab.shown.detail).toMatch(/^Not checked against Venviewer since \d{2}:\d{2}\.$/u);
    await tab.page("online");
    await session.pass(5000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("nothing here and nobody answers: Studio is not started, and nothing is drawn in the plan's place", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN, { online: false });
    expect(tab.outcome).toMatchObject({ kind: "unreachable", code: "offline", plan: null, actions: [{ id: "retry" }] });
    expect([tab.outcome?.words, tab.outcome?.detail]).toEqual(["This plan couldn’t be opened", "You’re offline. Try again when you’re back online."]);
  });

  it("every record gone at opening: the platform's plan, and no line about restored changes", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    tab.close();
    session.meant = [];
    session.devices = [];
    await session.open(PLAN);
    expect(reads(session.tabs[1] ?? tab)).toBe("Saved");
  });

  it("the room's record gone and the bridge's left: the plan is loaded again, and it says so", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    const { kept } = session.deviceOf(tab);
    tab.close();
    kept.delete(deviceKey(scope, "studio", "room"));
    await tab.reopen();
    expect(reads(tab)).toBe("Saved | This plan was loaded again.");
    allIsWell(session);
  });

  it("a plan over the limit opens whole and read only, with both numbers", async () => {
    const session = new Session(serverWith([planOf(documentOf(...Array.from({ length: 1012 }, (_, count) => piece(count))))]));
    const tab = await session.open(PLAN);
    expect(tab.shown.readOnly).toEqual({ reason: "too-many-pieces", words: "View only: this plan has 1,012 pieces. Venviewer keeps up to 1,000." });
    expect(placeHere(tab)).toBe(0);
  });

  it("a plan this room cannot show opens to look at, and is never saved", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "Studio cannot show this" })))]));
    const tab = await session.open(PLAN);
    expect(tab.outcome).toMatchObject({ kind: "refused", words: "This plan cannot be shown exactly: 1 piece.", issues: [{ index: 0, source: "studio" }] });
    expect(tab.shown.words).toBe("View only: this plan cannot be shown exactly");
  });

  it("records that do not make the same plan again when they are read: it opens to look at, takes no change, and nothing of it is saved", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "Top table" }), piece(2)))]));
    session.devices[0] = { ...newDevice(), loses: "Top table" };
    const tab = await session.open(PLAN);
    expect([tab.outcome?.kind, reads(tab), await tab.change(moved(3))]).toEqual(["refused", "View only: this plan cannot be shown exactly", false]);
    await session.pass(600_000);
    expect(session.sent("save")).toEqual([]);
    allIsWell(session);
  });

  it("a plan kept as rows whose tables would be numbered anew is only to look at, and that is known before any change", async () => {
    const [table = ""] = DINING_TABLE_ASSET_IDS;
    const tables = documentOf(piece(1, { assetDefinitionId: table, label: "Table 7" }), piece(2, { assetDefinitionId: table, label: "Table 3" }));
    const session = new Session(serverWith([planOf(tables, { format: 1 })]));
    const tab = await session.open(PLAN);
    expect(tab.plan).toMatchObject({ tableNumbering: "differs", olderTableNumbers: [{ number: 7 }, { number: 3 }] });
    expect(tab.shown.readOnly?.reason).toBe("older-table-numbers");
  });

  it("the earlier planner's draft of a plan kept as rows: the first change is kept here and not sent until the person has answered", async () => {
    const session = new Session(annasPlan({ format: 1 }));
    await session.open(PLAN);
    const [tab] = session.tabs;
    if (tab === undefined) throw new Error("No tab");
    session.deviceOf(tab).olderDrafts = [{ planId: PLAN, person: "anna" }];
    await tab.reopen();
    expect([tab.shown.words, tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", ["This device holds changes made in the earlier planner"], ["open-earlier-planner"]]);
    await tab.change(moved(3));
    await session.pass(60_000);
    expect(session.sent("save")).toEqual([]);
    expect([tab.shown.words, tab.offers]).toEqual(["Not saved: kept on this device", ["continue-here", "open-earlier-planner"]]);
    await tab.press("continue-here");
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("the same draft of a plan kept as a document: the line, and nothing is asked", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.deviceOf(tab).olderDrafts = [{ planId: PLAN, person: "anna" }];
    await tab.reopen();
    await tab.change(moved(3));
    await session.pass(5000);
    expect([tab.shown.words, tab.shown.deviceOnly.length, place(session)]).toEqual(["Saved", 1, 3]);
  });

  it("what the earlier planner kept before anybody signed in counts while the plan is a visitor's, and no longer once it has an owner", async () => {
    for (const [owner, person, counts] of [[null, null, true], [null, "anna", true], ["anna", "anna", false]] as const) {
      const session = new Session(annasPlan({ format: 1, owner }));
      const tab = await session.open(PLAN, { person });
      const device = session.deviceOf(tab);
      device.olderDrafts = [{ planId: PLAN, person: NOBODY }, { planId: PLAN, person: "ben" }];
      await tab.reopen();
      const line = "This device holds changes made in the earlier planner";
      expect([tab.shown.deviceOnly, tab.offers.includes("open-earlier-planner")], `${String(owner)} ${String(person)}`).toEqual(counts ? [[line], true] : [[], false]);
    }
  });

  it("a colleague at a shared computer changes the plan, and is not asked about what a stranger kept there", async () => {
    const session = new Session(annasPlan({ format: 1 }));
    const tab = await session.open(PLAN);
    session.deviceOf(tab).olderDrafts = [{ planId: PLAN, person: NOBODY }];
    await tab.reopen();
    await tab.change(moved(3));
    await session.pass(5000);
    expect([tab.shown.words, tab.shown.deviceOnly, place(session)]).toEqual(["Saved", [], 3]);
    allIsWell(session);
  });

  it("Studio's own draft on this device is offered, and nothing of it is read", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.deviceOf(tab).studioDraft = true;
    await tab.reopen();
    expect(tab.offers).toEqual(["open-device-draft"]);
    await tab.press("open-device-draft");
    expect(tab.went).toEqual([{ kind: "device-draft" }]);
  });

  it("a room Studio does not furnish opens in the earlier planner", async () => {
    const session = new Session(annasPlan({ spaceSlug: "saloon" }));
    const tab = await session.open(PLAN);
    expect(tab.outcome).toMatchObject({ kind: "other-planner", plan: null, words: "This room opens in the earlier planner" });
    await tab.press("open-earlier-planner");
    expect(tab.went).toEqual([{ kind: "earlier-planner", planId: PLAN }]);
  });

  it("the browser that made a plan, opening it by its code, is read as its maker before Studio starts", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1)), { owner: null, secret: "the secret" })]));
    session.deviceAt(0).secrets.set(PLAN, "the secret");
    const tab = await session.open("event2", { person: null });
    expect(tab.plan?.reader).toBe("maker");
    expect(session.log.map(({ asked }) => ("auth" in asked && "ref" in asked ? [asked.ref, asked.auth.claimSecret] : []))).toEqual([["event2", null], [PLAN, "the secret"]]);
  });

  it("a plan that is not this person's, one that is gone, and one nobody may be told of", async () => {
    const said = async (person: string | null, more: Parameters<typeof annasPlan>[0], ref = PLAN): Promise<unknown> => {
      const tab = await new Session(annasPlan(more)).open(ref, { person });
      return [tab.outcome?.kind, tab.outcome?.words, tab.outcome?.detail, tab.outcome?.actions.map((action) => action.id)];
    };
    expect(await said("ben", {})).toEqual(["no-access", "This plan isn’t open to you", "Ask whoever sent it for a link, or sign in with the account it belongs to.", ["go-home"]]);
    expect(await said("anna", {}, "b0000000-0000-4000-8000-00000000dead")).toEqual(["not-found", "We can’t find this plan", "Check the link, or ask whoever sent it for a new one.", ["go-home"]]);
    expect(await said(null, {})).toEqual(["not-found", "We can’t find this plan", "If it is saved to an account, sign in to open it.", ["sign-in"]]);
  });

  it("a piece the older planner moved with no new revision is seen by its digest, and nothing here is sent over it", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: false });
    await tab.change(moved(3));
    await session.pass(5000);
    expect([tab.shown.words, revision(session)]).toEqual(["Changed elsewhere", 1]);
    expect(currentOf(session.server.plans[PLAN] ?? planOf(emptyDocument())).document.room.pieces[0]?.positionZ).toBe(2);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
  });

  it("the piece somebody put in stands after a save of this device's that was made over it", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act(colleague);
    await tab.reopen();
    await tab.change(added(5));
    await session.pass(5000);
    expect(currentOf(session.server.plans[PLAN] ?? planOf(emptyDocument())).document.room.pieces.map((one) => one.id)).toEqual([1, 2, 9, 5].map((count) => piece(count).id));
    allIsWell(session);
  });
});

describe("work of nobody's that somebody has only opened", () => {
  const opened = { ...recordOf(documentOf(piece(1))), personDecides: "opened", fromNobody: { plan: "of the work", rest: null, later: true } } as const;

  it("is still only opened when nobody can say what became of a save: it stays theirs to choose, and the rest is not brought", () => {
    if (opened.base === null) throw new Error("a record with a version");
    const after = settled(opened, opened.base, { kind: "cannot-say" });
    expect([after.personDecides, after.fromNobody]).toEqual(["opened", { plan: "of the work", rest: null, later: true }]);
    expect(settled({ ...opened, personDecides: false }, opened.base, { kind: "cannot-say" }).personDecides).toBe(true);
  });

  it("is never said to be saved, also where it is the very version it was made from", () => {
    const copy = { digest: opened.base?.digest ?? null, mark: "", pieces: 1, event: "none" as const, brief: null };
    expect([hasUnsent({ changed: false, record: opened, copy }), hasUnsent({ changed: false, record: { ...opened, personDecides: false }, copy })]).toEqual([true, false]);
  });
});

describe("what a save of this device's own took off the plan", () => {
  const text = (id: number, words: string, field: "label" | "notes" = "label") => ({ id: piece(id).id, field, text: words }) as const;
  const base = recordOf(documentOf(piece(1))).base;
  if (base === null) throw new Error("a record with a version");
  const record = { ...recordOf(documentOf(piece(1))), base: { ...base, texts: [text(1, "Mary Smith"), text(2, "Table 5"), text(2, "Nuts", "notes"), text(3, "Top table"), text(5, "Bride and Groom")] }, dropped: { any: false, texts: [text(4, "Ann Lee")] } };
  const after = { ...base, revision: base.revision + 1, texts: [text(3, "Top table")] };
  const there = { any: false, texts: [text(4, "Ann Lee"), text(1, "Mary Smith"), text(2, "Nuts", "notes")] };

  it("is remembered where it can hold a name or is a note: an undo may bring it back after words have gone from the plan", () => {
    expect(onceThere(record, after)).toEqual(there);
    const save = { saveId: "one", expectedRevision: base.revision, digest: "of the save", texts: after.texts, chosen: false };
    expect(settled(record, { ...after, digest: "of the save" }, { kind: "landed", save, revision: after.revision }).dropped).toEqual(there);
  });

  it("is a thousand texts at the most, the newest of them", () => {
    const many = Array.from({ length: 1_005 }, (_, count) => text(count + 10, `Cousin Reid ${String(count)}`));
    const { texts } = onceThere({ ...record, base: { ...base, texts: many } }, after);
    expect([texts.length, texts[0]?.text, texts.at(-1)?.text]).toEqual([1_000, "Cousin Reid 5", "Cousin Reid 1004"]);
  });
});

describe("the judge itself: a version may be saved over only by somebody who had it before them", () => {
  const server = acted(acted(annasPlan(), colleague, "2026-12-24T12:01:00.000Z"), { ...colleague, piece: piece(8) }, "2026-12-24T12:02:00.000Z");
  const who = { device: 0, person: "anna", planId: PLAN, unread: false };

  it("reads off the words which version they name, and off a room which one it was made from", () => {
    const says = (detail: string | null, base: number | null): readonly string[] => named(server, PLAN, detail, base);
    expect([
      says("This plan was changed today at 12:01. Your changes are kept on this device.", 1), says("Cara changed this plan today at 12:02. 2 versions have been saved since the one you changed.", 1),
      says("This plan was changed elsewhere.", null), says(null, 1), says("Your version from 12:00 is kept on this device.", 1),
    ]).toEqual([["2"], ["3"], ["3"], [], []]);
    const [first, second] = server.plans[PLAN]?.versions ?? [];
    expect([first, second].map((version) => madeFrom(server, { ...who, secret: null }, JSON.stringify(version?.document)))).toEqual([["1"], ["2"]]);
  });

  it("calls it wrong when nothing had named it, and right when something had", () => {
    const now = acted(server, { ...colleague, piece: piece(7) }, "2026-12-24T12:03:00.000Z");
    const from = "device 0, anna";
    const over = (versions: readonly string[]): string | null => unasked(server, now, { from, planId: PLAN }, withMet([], who, versions));
    expect([over(["1", "2"]), over(["3"]), unasked(now, now, { from, planId: PLAN }, [])]).toEqual(["device 0, anna saved over version 3, which their page never named", null, null]);
  });

  it("knows a save of their own, when another device has made the very same of the same version", async () => {
    const session = new Session(annasPlan());
    const [here, there] = [await session.open(PLAN), await session.open(PLAN, { device: 1 })];
    await here.page("offline");
    await here.change(moved(3));
    await session.pass(5000);
    // Made before the other device saves: no version there is what this was made from.
    await here.change(moved(4));
    await there.change(moved(3));
    await session.pass(5000);
    expect(currentOf(session.server.plans[PLAN] ?? planOf(emptyDocument())).by).toBe("device 1, anna");
    await here.page("online");
    await session.pass(65_000);
    expect([revision(session), place(session), here.shown.words, here.offers]).toEqual([3, 4, "Saved", []]);
    allIsWell(session);
    const now = acted(session.server, colleague, "2026-12-24T12:02:00.000Z");
    const over = (id: string): string | null => unasked(session.server, now, { from: "device 7, anna", planId: PLAN }, withMet([], { ...who, device: 7 }, [id]));
    expect([over(currentOf(session.server.plans[PLAN] ?? planOf(emptyDocument())).saveId ?? ""), over("another")]).toEqual([null, "device 7, anna saved over version 3, which their page never named"]);
  });

  it("knows that only nobody's event came, over a version of the plan, and only then", () => {
    const [, second, third] = (server.plans[PLAN]?.versions ?? []).map(({ document }) => document);
    if (second === undefined || third === undefined) throw new Error("the made-up plan has three versions");
    const theirEvent = briefOf({ date: "2027-03-02" });
    const room = (document: typeof second, brief: typeof theirEvent): string => JSON.stringify({ ...document, brief });
    const before = { from: "device 0, anna", device: 0, person: "anna", planId: PLAN, secret: null, room: room(second, briefOf({ title: "The wedding" })), mayBeAside: false, copied: false, openedBy: [], unread: true, over: null };
    const opened = (work: string, theirs: string, of = server): ReturnType<typeof openedEvent> => openedEvent({ server: of, meant: [before], met: [] }, who, work, theirs);
    // What they had made before stands where it was saved or set aside, and the version under the event is before them.
    const came = opened(room(second, theirEvent), room(third, theirEvent));
    expect([came?.meant.map(({ room: made, mayBeAside, copied }) => [made, mayBeAside, copied]), came?.met.map(({ version }) => version)]).toEqual([[[before.room, true, false], [room(third, theirEvent), false, true]], ["3"]]);
    expect([
      // The tables came too; tables that no version has; no event at nobody's; another event than nobody's.
      opened(room(third, theirEvent), room(third, theirEvent)), opened(room(second, theirEvent), room(moved(5)(third), theirEvent)), opened(room(second, null), room(third, null)),
      opened(room(second, theirEvent), room(third, briefOf({ date: "2027-03-03" }))),
      // The version has an event of its own, which they were not shown.
      opened(room(second, theirEvent), room(third, theirEvent), acted(annasPlan(), { type: "colleague-saves", planId: PLAN, document: { ...third, brief: briefOf({ guests: "80" }) } }, "2026-12-24T12:01:00.000Z")),
    ]).toEqual([null, null, null, null, null]);
  });

  it("knows two versions apart that differ by their words alone, also when words were taken out since", () => {
    const first = serverWith([planOf(documentOf(piece(1, { label: "Top", notes: "Nut allergy" }), piece(2)), { format: 1 })]);
    const rewritten = acted(first, { type: "older-route-writes", planId: PLAN, movesRevision: false, label: "Window" }, "2026-12-24T12:01:00.000Z");
    const now = acted(rewritten, { type: "retention-pass", planId: PLAN }, "2026-12-24T12:02:00.000Z");
    const from = (label: string, notes?: string): readonly string[] => madeFrom(now, { ...who, secret: null }, JSON.stringify(documentOf(piece(1, { label, ...(notes === undefined ? {} : { notes }) }), piece(2))));
    expect([from("Top"), from("Window"), from("Top", "Nut allergy")]).toEqual([["1"], ["1 (rewritten 1)"], ["1", "1 (rewritten 1)"]]);
  });

  it("knows a version that was written over in place from what stood there before", () => {
    const first = annasPlan();
    const rewritten = acted(first, { type: "older-route-writes", planId: PLAN, movesRevision: false }, "2026-12-24T12:01:00.000Z");
    // Saved over it: once with what stood there before it, so that what the older planner wrote is gone, and once with that still in it.
    const [back, still] = [first, rewritten].map((from) => acted(rewritten, { type: "colleague-saves", planId: PLAN, document: currentOf(from.plans[PLAN] ?? planOf(emptyDocument())).document }, "2026-12-24T12:02:00.000Z"));
    const [shown, stands] = [first, rewritten].map((one) => madeFrom(rewritten, { ...who, secret: null }, JSON.stringify(currentOf(one.plans[PLAN] ?? planOf(emptyDocument())).document)));
    expect([shown, stands, named(rewritten, PLAN, "This plan was changed elsewhere.", 1)]).toEqual([["1"], ["1 (rewritten 1)"], ["1 (rewritten 1)"]]);
    const over = (now = rewritten, versions: readonly string[] = []): string | null => unasked(rewritten, now, { from: "device 0, anna", planId: PLAN }, withMet([], who, versions));
    expect([over(back, shown), over(back, stands), over(still, shown)]).toEqual(["device 0, anna saved over version 1 (rewritten 1), which their page never named", null, null]);
  });

  it("excuses a name that was erased since it was written, and no other word that goes", () => {
    const first = serverWith([planOf(documentOf(piece(1, { label: "Top" }), piece(2)), { format: 1 })]);
    const over = (label: string): string | null => {
      const rewritten = acted(first, { type: "older-route-writes", planId: PLAN, movesRevision: false, label }, "2026-12-24T12:01:00.000Z");
      const erased = acted(rewritten, { type: "erasure", planId: PLAN, name: "Mary Smith" }, "2026-12-24T12:02:00.000Z");
      const now = acted(erased, { type: "colleague-saves", planId: PLAN, document: documentOf(piece(1), piece(2)) }, "2026-12-24T12:03:00.000Z");
      return unasked(erased, now, { from: "device 0, anna", planId: PLAN }, []);
    };
    expect([over("Mary Smith"), over("Window")?.slice(0, 35)]).toEqual([null, "device 0, anna saved over version 1"]);
  });
});
