import { planDocumentDigest } from "@omnitwin/types/plan-document";
import { describe, expect, it } from "vitest";
import { NOBODY, scopeOf, type Scope } from "../../core/records/scope.js";
import type { BridgeRecordV1, ComposeResult } from "../../core/records/types.js";
import { documentOf, OTHER_PLAN, piece, pieceId, PLAN } from "../../model/protocol/made-up.js";
import { VENUE } from "../../model/protocol/server.js";
import { Device } from "../../model/records/device.js";
import type { StudioIssue } from "../../ports/index.js";
import { ANNAS, DAY, edit, NOTED_EVENT, Page, recordOf, SAVED } from "./a-page.js";
import { FIXTURES, heldBase, unmarked } from "./documents.js";

// ---------------------------------------------------------------------------
// What types.ts promises of the device's records, on a device that does what it
// is asked: what is known here, the look, and each way the bridge changes them.
// ---------------------------------------------------------------------------

const PLACED = documentOf(piece(1, { notes: "By the door" }), piece(2));
const NEWER = documentOf(piece(1, { positionX: 9 }), piece(3));
const page = (): Page => new Page(new Device()).place(PLACED);
const digestIn = (copy: ComposeResult | null): string | null => (copy?.kind === "document" ? copy.digest : null);
const putting = (over: string, scope: Scope = ANNAS) => ({ scope, over, put: { kind: "document", document: NEWER, savedAt: SAVED }, record: recordOf(NEWER, { revision: 8 }), orInTab: true }) as const;
const baseOf = (one: Page, scope: Scope = ANNAS): BridgeRecordV1["base"] | string => {
  const { bridge } = one.look(scope);
  return bridge.kind === "record" ? bridge.record.base : bridge.kind;
};

describe("which plan, and who", () => {
  it("a plan that was opened here is known by its id and by its code, in every tab and after a reload, and one that was not is not", () => {
    const one = new Page(new Device());
    const plan = { planId: PLAN, code: "event2", venueId: VENUE.id };
    one.records.remember(plan);
    one.records.remember({ planId: OTHER_PLAN, code: null, venueId: VENUE.id });
    const { records } = new Page(one.device);
    expect([records.known(PLAN), records.known("event2"), records.known(OTHER_PLAN), records.known("event3"), records.known("null")]).toEqual([plan, plan, { planId: OTHER_PLAN, code: null, venueId: VENUE.id }, null, null]);
    for (const text of ["", "{", "null", "[]", "{\"planId\":1}", JSON.stringify({ planId: PLAN, code: 2, venueId: VENUE.id })]) {
      one.device.kept.set("vv:bridge:1:known/event2", text);
      expect(records.known("event2"), text).toBeNull();
    }
  });

  it("the last person is the last one named, until they sign out, and nobody is nobody", () => {
    const one = new Page(new Device());
    const other = new Page(one.device).records;
    expect(other.lastPerson()).toBeNull();
    one.records.rememberPerson("anna");
    expect(other.lastPerson()).toBe("anna");
    one.records.rememberPerson("ben");
    expect(other.lastPerson()).toBe("ben");
    one.records.rememberPerson(null);
    expect(other.lastPerson()).toBeNull();
  });

  it("each person has the plans that they began here, and what cannot be read names none", () => {
    const one = new Page(new Device()), { records } = new Page(one.device);
    const [first, second] = [{ planId: PLAN, at: SAVED, workedAt: SAVED }, { planId: OTHER_PLAN, at: SAVED, workedAt: null }];
    expect([one.records.begunAre("anna", [second, first]), one.records.begunAre(NOBODY, [second])]).toEqual([true, true]);
    expect([records.begun("anna"), records.begun(NOBODY), records.begun("ben")]).toEqual([[second, first], [second], []]);
    one.records.begunAre("anna", [first]);
    one.records.begunAre(NOBODY, []);
    expect([records.begun("anna"), records.begun(NOBODY), one.device.kept.has(`vv:bridge:1:begun/${NOBODY}`)]).toEqual([[first], [], false]);
    for (const text of ["", "{", "null", "[]", "{\"planId\":1}", "[1]", JSON.stringify(first), JSON.stringify([{ planId: PLAN }]), JSON.stringify([{ planId: PLAN, at: "yesterday" }])]) {
      one.device.kept.set("vv:bridge:1:begun/anna", text);
      expect(records.begun("anna"), text).toEqual([]);
    }
    // One that cannot be read takes none of the others along, and a time that is none is no time.
    one.device.kept.set("vv:bridge:1:begun/anna", JSON.stringify([{ planId: 1 }, { ...first, workedAt: "yesterday" }]));
    expect(records.begun("anna")).toEqual([{ ...first, workedAt: null }]);
  });

  it("keeps them as they are handed over, and says so when the device keeps none", () => {
    const one = new Page(new Device());
    const plans = Array.from({ length: 25 }, (_, count) => ({ planId: `plan ${String(count)}`, at: SAVED, workedAt: null }));
    expect(one.records.begunAre("anna", plans)).toBe(true);
    expect(one.records.begun("anna")).toEqual(plans);
    one.device.refuses = true;
    expect(one.records.begunAre("anna", [])).toBe(false);
    one.device.refuses = false;
    expect(one.records.begun("anna")).toHaveLength(25);
  });

  it("naming somebody again writes nothing", () => {
    const one = new Page(new Device());
    one.records.rememberPerson("anna");
    const { writes } = one.tab;
    one.records.rememberPerson("anna");
    expect(one.tab.writes).toBe(writes);
  });

  it("what a tab remembers for an undo goes when somebody else is named, and when another plan is opened in it; for the same person and plan it stays", () => {
    for (const [name, then, stays] of [
      ["the same person", (one: Page) => { one.records.rememberPerson("anna"); }, true],
      ["somebody else", (one: Page) => { one.records.rememberPerson("ben"); }, false],
      ["nobody", (one: Page) => { one.records.rememberPerson(null); }, false],
      ["another plan", (one: Page) => { one.place(PLACED, {}, scopeOf("anna", VENUE.id, OTHER_PLAN)).start({ scope: scopeOf("anna", VENUE.id, OTHER_PLAN) }); }, false],
      ["the same plan", (one: Page) => { one.start(); }, true],
    ] as const) {
      const one = page();
      one.start().tab.write("undo/room", "the rooms before");
      then(one);
      expect(one.start().tab.read("undo/room"), name).toBe(stays ? "the rooms before" : null);
    }
  });

  it("the crew's list of kit is about no piece and nobody: it goes with the person and with the plan that is open, and outlives every version of it", () => {
    for (const [name, then, stays] of [
      ["the page loaded anew", (one: Page) => { one.start(); }, true],
      ["a newer version has come in", (one: Page) => { one.place(NEWER); }, true],
      ["a newer version, and then a step is remembered", (one: Page) => { one.place(NEWER).start().tab.write("undo/room", "of the newer one"); }, true],
      ["somebody else", (one: Page) => { one.records.rememberPerson("ben"); }, false],
      ["another plan", (one: Page) => { one.place(PLACED, {}, scopeOf("anna", VENUE.id, OTHER_PLAN)).start({ scope: scopeOf("anna", VENUE.id, OTHER_PLAN) }); }, false],
    ] as const) {
      const one = page();
      const { tab } = one.start();
      tab.write("undo/room", "the rooms before");
      tab.write("crew", "twelve lamps");
      expect(tab.names(), name).toEqual(["crew", "undo/room"]);
      then(one);
      const again = one.start().tab;
      expect([again.read("crew"), again.names().includes("crew")], name).toEqual(stays ? ["twelve lamps", true] : [null, false]);
      // What was remembered of the version before is gone as ever, and the list has not kept it in the tab.
      if (name.startsWith("a newer")) expect([...one.tab.own.values()], name).not.toContain("the rooms before");
    }
  });

  it("the crew's list written after a newer version came in brings none of what was remembered before it back", () => {
    const one = page();
    one.start().tab.write("undo/room", "the rooms before");
    one.place(NEWER).start().tab.write("crew", "twelve lamps");
    expect([one.start().tab.read("undo/room"), one.start().tab.names()]).toEqual([null, ["crew"]]);
  });

  it("the crew's list says whether the tab has it, for whoever typed it: a step to take back never does", () => {
    const one = page();
    const { tab } = one.start();
    expect([tab.write("crew", "twelve lamps").durable, tab.write("crew", "twelve lamps").durable, tab.write("undo/room", "the rooms before").durable]).toEqual([true, true, false]);
    expect(tab.transaction("both", (tx) => { tx.write("crew", "two lamps"); tx.write("undo/room", "others"); })?.durable).toBe(false);
    // A site that the browser keeps nothing for: the list is this page's alone.
    one.device.refuses = true;
    expect([tab.write("crew", "one lamp").durable, tab.read("crew")]).toEqual([false, "one lamp"]);
  });
});

describe("a look", () => {
  it("nothing on the device is nothing: no copy, no record of the bridge's, and never an empty room", () => {
    expect(new Page(new Device()).look()).toEqual({ mark: expect.any(String) as string, bridge: { kind: "none" }, copy: null, writtenAt: null, names: [], keptOn: "device" });
  });

  it("every plan of the platform's own fixtures comes back as the server's own document and digest", () => {
    for (const { name, document } of FIXTURES) {
      const one = new Page(new Device()).place(document);
      const { copy, bridge, writtenAt, keptOn } = one.look();
      const sent = unmarked(document);
      expect(copy, name).toMatchObject({ kind: "document", digest: planDocumentDigest(sent), document: JSON.parse(JSON.stringify(sent)) as unknown });
      expect([bridge, writtenAt, keptOn], name).toEqual([{ kind: "record", record: recordOf(document) }, SAVED, "device"]);
    }
  });

  it("says what is missing or cannot be read, each as its own fault, with the bridge's record beside it", () => {
    const key = (name: string): string => `vv:bridge:1:${ANNAS.id}/${name}`;
    for (const [name, change, expected] of [
      ["the room gone", (kept: Map<string, string>) => { kept.delete(key("studio/room")); }, ["record", { kind: "fault", fault: "room-missing" }]],
      ["a room nobody can read", (kept: Map<string, string>) => { kept.set(key("studio/room"), "not a room"); }, ["record", { kind: "fault", fault: "room-unreadable" }]],
      ["Studio's own sample", (kept: Map<string, string>) => { kept.set(key("studio/room"), (kept.get(key("studio/room")) ?? "").replace("\"rev\":2", "\"rev\":1")); }, ["record", { kind: "fault", fault: "room-not-placed" }]],
      ["groups nobody can read", (kept: Map<string, string>) => { kept.set(key("studio/groups"), "{"); }, ["record", { kind: "fault", fault: "groups-unreadable" }]],
      ["the bridge's record of a later version", (kept: Map<string, string>) => { kept.set(key("bridge/base"), "{\"v\":2}"); }, ["unreadable", { kind: "document" }]],
      ["the bridge's record gone", (kept: Map<string, string>) => { kept.delete(key("bridge/base")); }, ["none", { kind: "document" }]],
    ] as const) {
      const one = page();
      change(one.device.kept);
      const { bridge, copy } = one.look();
      expect([bridge.kind, copy], name).toEqual([expected[0], expect.objectContaining(expected[1])]);
    }
  });

  it("names the records that stay on this device, one that nobody has placed among them, and none that is sent or is the bridge's own", () => {
    const one = page();
    const store = one.start();
    store.write("list", "names");
    store.write("market/a", "stalls");
    for (const name of ["people", "lighting/a", "one nobody has placed"]) one.device.kept.set(`vv:bridge:1:${ANNAS.id}/studio/${name}`, "x");
    expect(one.look().names).toEqual(["lighting/a", "list", "market/a", "one nobody has placed", "people"]);
  });

  it("its mark is the same while the plan's records are, and another for any other text of them, a space among them; a guest list is no part of it", () => {
    const one = page();
    const store = one.start();
    const marks = [one.look().mark];
    const next = (act: () => void): void => {
      act();
      expect(marks).not.toContain(one.look().mark);
      marks.push(one.look().mark);
    };
    next(() => { edit(store); });
    next(() => { store.write("room", `${store.read("room") ?? ""} `); });
    next(() => { store.write("groups", "{\"version\":1,\"current\":[],\"prior\":[]}"); });
    next(() => { store.write("count", "{\"n\":4}"); });
    next(() => { one.records.write(ANNAS, recordOf(PLACED, { revision: 8 })); });
    store.write("list", "Ada");
    expect([one.look().mark, one.look().mark]).toEqual([marks.at(-1), marks.at(-1)]);
  });

  it("writes nothing, and neither does opening a plan, changing nothing and leaving it, for every fixture; and there is nothing to send", () => {
    for (const { name, document } of FIXTURES) {
      const one = new Page(new Device()).place(document);
      const before = [...one.device.kept];
      const { writes } = one.tab;
      const store = one.start();
      for (const own of store.names()) store.read(own);
      one.passed += DAY;
      store.end();
      const { copy, bridge } = one.look();
      expect([one.tab.writes, [...one.device.kept], one.told, digestIn(copy)], name).toEqual([writes, before, [], bridge.kind === "record" ? bridge.record.base?.digest : null]);
    }
  });
});

describe("a version is placed", () => {
  it("over the records that were judged, and never over any that moved since: then nothing is written", () => {
    const one = page();
    const { mark } = one.look();
    edit(new Page(one.device).start());
    const before = [...one.device.kept];
    expect([one.records.place(putting(mark)), [...one.device.kept]]).toEqual(["moved", before]);
    expect(one.records.rewrite(ANNAS, mark, [], () => recordOf(PLACED), true)).toBe("moved");
    expect(one.records.place(putting(one.look().mark))).toBe("placed");
    expect([digestIn(one.look().copy), baseOf(one)]).toEqual([recordOf(NEWER).base?.digest, recordOf(NEWER, { revision: 8 }).base]);
  });

  it("nor over what somebody has said of the event since, with no piece moved", () => {
    const one = page();
    const { mark } = one.look();
    new Page(one.device).start().write("event", NOTED_EVENT.replace('"title":""', '"title":"Our dinner"'));
    const before = [...one.device.kept];
    expect([one.records.place(putting(mark)), one.records.rewrite(ANNAS, mark, [], () => recordOf(PLACED), true), [...one.device.kept]]).toEqual(["moved", "moved", before]);
  });

  it("beside an event of theirs, for a reader who is not given the plan's: it stays, also where the bridge's own record of the plan is gone from the device", () => {
    for (const isGone of [false, true]) {
      const withheld = ["notes", "brief"] as const;
      const one = new Page(new Device()).place(PLACED, { withheld });
      one.start().write("event", NOTED_EVENT.replace('"title":""', '"title":"Our dinner"'));
      if (isGone) one.device.kept.delete(`vv:bridge:1:${ANNAS.id}/bridge/base`);
      one.place(NEWER, { withheld });
      expect([isGone, one.kept("event")]).toEqual([isGone, expect.stringContaining('"title":"Our dinner"')]);
    }
  });

  it("with the counter going on, so that Studio takes it for a newer room, and with the marker that keeps a sample guest list away", () => {
    const one = page();
    edit(one.start());
    one.records.place(putting(one.look().mark));
    expect([JSON.parse(one.kept("room") ?? "") as unknown, one.kept("seed")]).toEqual([expect.objectContaining({ rev: 4, when: SAVED, selected: null }), "true"]);
  });

  it("with everything that stays on the device left as it is", () => {
    const one = page();
    one.start().write("list", "Ada, Grace", { expires: Date.parse(SAVED) + DAY });
    one.records.place(putting(one.look().mark));
    expect([one.kept("list"), one.look().names]).toEqual(["Ada, Grace", ["list"]]);
  });

  it("whole: a plan without groups or a count leaves none of the version before it", () => {
    const one = new Page(new Device());
    one.place({ ...PLACED, rigidGroups: { current: [[pieceId(1), pieceId(2)]], prior: [] }, counts: { plannedGuests: 40 } });
    expect([one.kept("groups"), one.kept("count")]).toEqual([expect.any(String), "{\"n\":40}"]);
    expect(one.records.place(putting(one.look().mark))).toBe("placed");
    expect([one.kept("groups"), one.kept("count"), digestIn(one.look().copy)]).toEqual([null, null, recordOf(NEWER).base?.digest]);
  });

  it("and what each tab remembered for an undo leaves that tab's own storage, words and all: this one's at once, another's when it hears of it, and a closed one's when it is open again", () => {
    const remembered = ({ tab }: Page): readonly string[] => [...tab.own.values()].filter((text) => text.includes("By the door"));
    const one = page();
    const [other, closed] = [new Page(one.device), new Page(one.device)];
    for (const each of [one, other, closed]) each.start().tab.write("undo/room", one.kept("room") ?? "");
    expect([one, other, closed].map((each) => remembered(each).length)).toEqual([1, 1, 1]);
    const again = closed.tab.reload();
    expect(one.records.place(putting(one.look().mark))).toBe("placed");
    other.tab.hear();
    expect([remembered(one), remembered(other)]).toEqual([[], []]);
    const reopened = new Page(one.device, again);
    expect(remembered(reopened)).toHaveLength(1);
    reopened.start();
    expect(remembered(reopened)).toEqual([]);
  });

  it("just before a reload Studio is told that the bridge did it", () => {
    const one = page();
    one.start();
    one.records.place(putting(one.look().mark));
    expect([one.studio, one.told]).toEqual([[{ names: ["room"], origin: "bridge", cleared: false }], []]);
  });

  it("which Studio's reading takes: what it refuses is said, and a reading that fails or that finds a fault has not shown it", () => {
    const { records } = new Page(new Device());
    const list = (stored: unknown): readonly unknown[] => (stored as { readonly objects: readonly unknown[] }).objects;
    const issue: StudioIssue = { index: 1, id: null, reason: "too many" };
    expect(records.shows(PLACED, { decode: list })).toEqual({ ok: true });
    expect(records.shows(PLACED, { decode: (_stored, issues) => { issues.push(issue); return null; } })).toEqual({ ok: false, issues: [issue] });
    expect(records.shows(PLACED, { decode: (stored, issues) => { issues.push(issue); return list(stored); } })).toMatchObject({ ok: false });
    expect(records.shows(PLACED, { decode: () => { throw new Error("its own"); } })).toEqual({ ok: false, issues: [] });
    let given: unknown;
    records.shows(heldBase.asLink, { decode: (stored) => { given = stored; return list(stored); } });
    expect(JSON.stringify(given)).not.toContain("noteHeld");
  });
});

describe("words are taken out of the copy, and ids are made anew", () => {
  it("the record that goes with it is made from the copy as it then is", () => {
    const one = page();
    let made: ComposeResult | null = null;
    expect(one.records.rewrite(ANNAS, one.look().mark, [{ id: pieceId(1), field: "notes", text: null }], (copy) => {
      made = copy;
      return recordOf(PLACED, { digest: digestIn(copy) ?? "", removals: 2, texts: [] });
    }, true)).toBe("placed");
    const { copy } = one.look();
    expect([copy, JSON.stringify([...one.device.kept])]).toEqual([made, expect.not.stringContaining("By the door")]);
    expect(baseOf(one)).toMatchObject({ digest: digestIn(copy), removals: 2 });
  });

  it("with no edits only the record is written, also beside a copy that is not there or that nobody can read", () => {
    for (const room of [null, "not a room"]) {
      const one = page();
      if (room === null) one.device.kept.delete(`vv:bridge:1:${ANNAS.id}/studio/room`); else one.device.kept.set(`vv:bridge:1:${ANNAS.id}/studio/room`, room);
      expect(one.records.rewrite(ANNAS, one.look().mark, [], (copy) => {
        expect(copy.kind).toBe("fault");
        return recordOf(PLACED, { removals: 5 });
      }, true)).toBe("placed");
      expect([one.kept("room"), baseOf(one)]).toEqual([room, expect.objectContaining({ removals: 5 })]);
      expect(one.records.rewrite(ANNAS, one.look().mark, [{ id: pieceId(1), field: "notes", text: null }], () => recordOf(PLACED), true)).toBe("refused");
    }
  });

  it("ids: the named ones and no others, in the room and in the groups together", () => {
    const one = page();
    one.start().write("groups", JSON.stringify({ version: 1, current: [[pieceId(1), pieceId(2)]], prior: [] }));
    expect(one.records.renew(ANNAS, [pieceId(2)], () => pieceId(70))).toBe(true);
    const { copy } = one.look();
    expect(copy?.kind === "document" ? [copy.document.room.pieces.map(({ id }) => id), copy.document.rigidGroups?.current] : copy).toEqual([[pieceId(1), pieceId(70)], [[pieceId(1), pieceId(70)]]]);
    one.device.kept.set(`vv:bridge:1:${ANNAS.id}/studio/room`, "not a room");
    expect(one.records.renew(ANNAS, [pieceId(1)], () => pieceId(71))).toBe(false);
  });

  it("a copy for a new plan has ids of its own, the count and the marker, and no guest list; and its undo is not the first one's", () => {
    const one = page();
    const store = one.start();
    store.write("count", "{\"n\":90}");
    store.write("list", "Ada");
    const to = scopeOf("anna", VENUE.id, OTHER_PLAN);
    let made = 0;
    expect(one.records.renewInto(ANNAS, to, recordOf(PLACED), () => pieceId(60 + (made += 1)))).toBe(true);
    const { copy, names } = one.look(to);
    expect(copy?.kind === "document" ? [copy.document.room.pieces.map(({ id }) => id), copy.document.counts.plannedGuests] : copy).toEqual([[pieceId(61), pieceId(62)], 90]);
    expect([names, one.kept("seed", to), one.look().names]).toEqual([[], "true", ["list"]]);
  });
});

describe("what stands beside it, and what tabs say to each other", () => {
  it("an older draft of this person's, one of nobody's, each told apart, and Studio's own room or event: that each is there, without reading it", () => {
    const device = new Device();
    const { records, tab } = new Page(device);
    const none = { olderOwn: false, olderNobodys: false, studioDraft: false };
    device.kept.set(`venviewer:planner-draft:ben:${PLAN}`, "x").set(`venviewer:planner-draft:anna:${PLAN}0`, "x").set("vv:trades-hall:06:event:setups/a", "x").set("vv:trades-hall:18:visited", "x");
    expect(records.beside(PLAN, "anna")).toEqual(none);
    const get = tab.get.bind(tab);
    const read: string[] = [];
    tab.get = (area, key) => { read.push(key); return get(area, key); };
    for (const [key, person, expected] of [
      [`venviewer:planner-draft:anna:${PLAN}`, "anna", { ...none, olderOwn: true }],
      [`venviewer:anonymous-planner-draft:${PLAN}`, "anna", { ...none, olderNobodys: true }],
      [`venviewer:anonymous-planner-draft:${PLAN}`, NOBODY, { ...none, olderNobodys: true }],
      [`venviewer:planner-draft:anna:${PLAN}`, NOBODY, none],
      ["vv:hall-review:06:2:room/46182ec0-35de-4218-a8dd-000000000100", "anna", { ...none, studioDraft: true }],
      ["vv:trades-hall:06:event", NOBODY, { ...none, studioDraft: true }],
      ["vv:trades-hall:06:draft/one", "anna", { ...none, studioDraft: true }],
    ] as const) {
      device.kept.set(key, "x");
      expect(records.beside(PLAN, person), key).toEqual(expected);
      device.kept.delete(key);
    }
    expect(read).toEqual([]);
  });

  it("what one tab says is there for the others at the same plan, and for no other person or plan", () => {
    const one = page();
    one.records.say(ANNAS, "told", "saved");
    const { records } = new Page(one.device);
    expect([records.said(ANNAS, "told"), records.said(ANNAS, "asked"), records.said(scopeOf("ben", VENUE.id, PLAN), "told"), records.said(scopeOf("anna", VENUE.id, OTHER_PLAN), "told")]).toEqual(["saved", null, null, null]);
  });

  it("two people at one computer, and two plans of one person, have nothing of each other's", () => {
    const one = page();
    edit(one.start());
    for (const scope of [scopeOf("ben", VENUE.id, PLAN), scopeOf(NOBODY, VENUE.id, PLAN), scopeOf("anna", VENUE.id, OTHER_PLAN), scopeOf("anna", OTHER_PLAN, PLAN)]) {
      expect(one.look(scope), scope.id).toMatchObject({ copy: null, bridge: { kind: "none" }, names: [] });
      const before = one.look();
      new Page(one.device).place(NEWER, {}, scope);
      expect(one.look(), scope.id).toEqual(before);
    }
  });
});
