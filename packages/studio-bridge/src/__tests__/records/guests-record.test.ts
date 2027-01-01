import { PLAN_GUEST_NO_NEEDS, type PlanGuestCard, type PlanGuestNeeds, type PlanGuestSet, type PlanWaitingGuest } from "@omnitwin/types/plan-guests";
import { describe, expect, it } from "vitest";
import { madeWhole, sameGuests } from "../../core/records/guest-merge.js";
import { lastWritten, readGuestsRecord, type GuestsRecordV1 } from "../../core/records/guests-record.js";
import { deviceKey, type Scope } from "../../core/records/scope.js";
import { heldForPerson, removeCleanCopiesOf } from "../../core/records/sign-out.js";
import type { GuestsLook } from "../../core/records/types.js";
import { documentOf, piece, PLAN } from "../../model/protocol/made-up.js";
import { atEveryWrite, Device } from "../../model/records/device.js";
import { ANNAS, DAY, edit, NOTED_EVENT, Page } from "./a-page.js";

// ---------------------------------------------------------------------------
// What the bridge knows of a plan's guests beside Studio's records of them, on
// a real device: written with them or not at all, gone with them on their day,
// and never taken in by a record that Studio let go of by itself.
// ---------------------------------------------------------------------------

type Entry = Readonly<Record<string, unknown>>;
const SLOT = "46182ec0-35de-4218-a8dd-000000000100", WHEN = "2026-12-24T09:00:00.000Z";
const PLACED = documentOf(piece(1), piece(2));
const id = (kind: number, n: number): string => `${String(kind)}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const needs = (more: Partial<PlanGuestNeeds>): PlanGuestNeeds => ({ ...PLAN_GUEST_NO_NEEDS, ...more });
const isla: PlanGuestCard = { tableId: id(1, 1), seatId: id(2, 1), guestName: "Isla Munro", guestNeeds: needs({ child: true }) };
const rory: PlanGuestCard = { tableId: id(1, 1), seatId: id(2, 2), guestName: "Rory Baird", guestNeeds: needs({}) };
const ewan: PlanWaitingGuest = { id: id(3, 1), guestName: "Ewan Reid", guestNeeds: needs({ diet: "vegan" }), guestParty: "", was: null };
const ALL: PlanGuestSet = { cards: [isla, rory], waiting: [ewan] }, NOBODY_THERE: PlanGuestSet = { cards: [], waiting: [] };
const record = (more: Partial<GuestsRecordV1> = {}): GuestsRecordV1 => ({ v: 1, slot: SLOT, base: { revision: 3, removals: 0, set: ALL }, unanswered: [], yes: "2027-01-01", removeOn: "2027-03-14", ...more });

/** As Studio writes them. */
const head = { version: 1, planId: SLOT, revision: 9, eventDate: null, updatedAt: WHEN };
const cards = (entries: readonly Entry[], more: Entry = {}): string => JSON.stringify({ ...head, entries, ...more });
const people = (more: Entry): string => JSON.stringify({ ...head, waiting: [], apart: [], ...more });
const entry = ({ tableId, seatId, guestName }: PlanGuestCard): Entry => ({ tableId, seatId, name: guestName });

const look = (page: Page, scope: Scope = ANNAS): GuestsLook => page.records.guests(scope, SLOT);
/** Everybody as they were before one of the two went by itself. */
const whole = ({ here, missing }: GuestsLook): PlanGuestSet => madeWhole(ALL, missing, here as PlanGuestSet, () => id(9, 99)).set;
const own = (device: Device, name: string, scope: Scope = ANNAS): string | null => device.kept.get(deviceKey(scope, "bridge", name)) ?? null;
/** Null for the bridge's record alone. */
const put = (page: Page, set: PlanGuestSet | null = ALL, it: GuestsRecordV1 | null = record(), more: { readonly removal?: boolean } = {}): ReturnType<Page["records"]["placeGuests"]> =>
  page.records.placeGuests({ scope: ANNAS, over: look(page).mark, slot: SLOT, ...(set === null ? {} : { set }), record: it, ...more });
/** A page at Anna's plan with everybody in it, as the platform has them. */
function withGuests(device = new Device()): { readonly device: Device; readonly page: Page; readonly store: ReturnType<Page["start"]> } {
  const page = new Page(device).place(PLACED), store = page.start();
  expect(put(page)).toBe("placed");
  return { device, page, store };
}

describe("the bridge's record of a plan's guests", () => {
  it("is read as it was written, and one that is anything else is not read at all", () => {
    const text = JSON.stringify(record({ unanswered: [{ saveId: id(9, 1), expectedRevision: 3, removals: 0, removal: false, set: NOBODY_THERE }] }));
    expect(readGuestsRecord(null)).toEqual({ kind: "none" });
    expect(readGuestsRecord(text)).toEqual({ kind: "record", record: JSON.parse(text) });
    const wrong: readonly Entry[] = [{ v: 2 }, { slot: 1 }, { base: {} }, { base: { revision: -1, removals: 0, set: ALL } }, { base: { revision: 1, removals: 0, set: { cards: [{ ...isla, guestName: "", guestNeeds: needs({}) }], waiting: [] } } }, { unanswered: null }, { yes: 3 }, { removeOn: "14 March" }, { removeOn: "2027-13-14" }];
    for (const more of wrong) expect(readGuestsRecord(JSON.stringify({ ...record(), ...more })), JSON.stringify(more)).toEqual({ kind: "unreadable" });
    for (const other of ["", "{", "[]", "null"]) expect(readGuestsRecord(other), other).toEqual({ kind: "unreadable" });
  });

  it("is written in one change with Studio's two, which the open page hears of as of another tab's, and the bridge hears nothing of its own", () => {
    const { page, store } = withGuests();
    expect(look(page)).toMatchObject({ record: { kind: "record", record: record() }, here: ALL, missing: { cards: false, people: false }, wentOn: null, keptOn: "device" });
    expect(page.studio).toEqual([{ names: ["cards", "people"], origin: "other-tab", cleared: false }]);
    expect(page.told).toEqual([]);
    expect([store.read("cards")?.includes("Isla Munro"), store.read("people")?.includes("Ewan Reid")]).toEqual([true, true]);
    // Studio goes on from what stands there now.
    expect(store.transaction("seating", (tx) => { tx.write("cards", cards([entry(rory)])); })).not.toBeNull();
    expect(page.told).toEqual([["commit", "cards"]]);
  });

  it("without guests in it says nothing to anybody, and leaves Studio's records as they were", () => {
    const { page, store } = withGuests();
    const before = [store.read("cards"), store.read("people")];
    page.studio.length = 0;
    expect(put(page, null, record({ yes: null, unanswered: [{ saveId: id(9, 1), expectedRevision: 3, removals: 0, removal: false, set: ALL }] }))).toBe("placed");
    expect([[store.read("cards"), store.read("people")], page.studio, page.told]).toEqual([before, [], []]);
    expect(look(page).record).toMatchObject({ record: { yes: null, unanswered: [{ expectedRevision: 3 }] } });
  });

  it("is not written over what has changed since it was looked at: a guest, the room, the event's date or the record itself", () => {
    const changes: readonly ((store: ReturnType<Page["start"]>, page: Page) => unknown)[] = [
      (store) => store.write("cards", cards([entry(isla)])), (store) => store.write("people", people({ waiting: [{ id: ewan.id, name: "Ewan" }] })), (store) => edit(store),
      (store) => store.write("event", NOTED_EVENT), (_, page) => put(page, null, record({ yes: null })),
    ];
    for (const [at, change] of changes.entries()) {
      const { page, store, device } = withGuests(), { mark } = look(page);
      change(store, page);
      const before = [...device.kept];
      expect(page.records.placeGuests({ scope: ANNAS, over: mark, slot: SLOT, set: NOBODY_THERE, record: record() }), String(at)).toBe("moved");
      expect([...device.kept], String(at)).toEqual(before);
    }
    // What has nothing to do with them is no reason.
    const { page, store } = withGuests(), { mark } = look(page);
    store.write("list", "Ada, Grace");
    expect(page.records.placeGuests({ scope: ANNAS, over: mark, slot: SLOT, set: NOBODY_THERE, record: record() })).toBe("placed");
  });

  it("nothing is written over a record that cannot be read, neither Studio's nor the bridge's", () => {
    for (const [kind, name] of [["studio", "cards"], ["studio", "people"], ["bridge", "guests"]] as const) {
      const { device, page } = withGuests();
      device.kept.set(deviceKey(ANNAS, kind, name), "{\"version\":9}");
      const before = [...device.kept], seen = look(page);
      expect(kind === "studio" ? seen.here : seen.record.kind, name).toBe(kind === "studio" ? "guests-unreadable" : "unreadable");
      expect(put(page), name).toBe("refused");
      expect([...device.kept], name).toEqual(before);
    }
  });

  it("on a device that fails at any write all of it is there or none, and names are no reason to take the plan off the device", () => {
    const device = new Device();
    new Page(device).place(PLACED);
    for (const { answer, device: after, write, trouble, threw } of atEveryWrite(device, (tab) => { const page = new Page(device, tab); return put(page); })) {
      const at = `${trouble} at write ${String(write)}`;
      after.refuses = false;
      const { record: kept, here, keptOn } = look(new Page(after));
      expect(threw, at).toBeNull();
      expect(keptOn, at).toBe("device");
      expect([[{ kind: "none" }, NOBODY_THERE], [{ kind: "record", record: record() }, ALL]], at).toContainEqual([kept, here]);
      if (answer === "refused") expect(kept.kind, at).toBe("none");
    }
  });

  it("another tab hears that it has changed, and which of Studio's have", () => {
    const { device, page } = withGuests();
    const other = new Page(device);
    other.start();
    put(page, { ...ALL, waiting: [] }, record({ base: { revision: 4, removals: 0, set: { ...ALL, waiting: [] } } }));
    other.tab.hear();
    expect(new Set(other.told.flat())).toEqual(new Set(["other tab", "cards", "people", "guests"]));
    expect(look(other).here).toEqual({ ...ALL, waiting: [] });
    other.told.length = 0;
    put(page, null, record({ yes: null }));
    other.tab.hear();
    expect(other.told).toEqual([["other tab", "guests"]]);
  });

  it("names that were taken away are not brought back by what the tab remembers for an undo; names that arrive leave it alone", () => {
    for (const removal of [false, true]) {
      const { page, store } = withGuests();
      store.tab.write("undo/room", "before");
      put(page, NOBODY_THERE, record({ base: { revision: 4, removals: 1, set: NOBODY_THERE } }), { removal });
      expect(store.tab.read("undo/room")).toBe(removal ? null : "before");
    }
  });
});

describe("the day on which the names go", () => {
  const LAST = Date.parse("2027-03-14T00:00:00Z");
  it("takes everything that names a guest at the first opening on or after it, whoever opens whatever plan, and says which day it was; the guest list goes by its own", () => {
    const { device, store } = withGuests();
    store.write("list", "Ada", { expires: LAST + DAY });
    const at = (wall: number): Page => { const page = new Page(device); page.wall = wall; page.start({ scope: { ...ANNAS, id: ANNAS.id.replace("anna", "ben"), person: "ben" } }); return page; };
    expect(look(at(LAST - 1)).here).toEqual(ALL);
    const page = at(LAST);
    expect(look(page)).toMatchObject({ here: NOBODY_THERE, record: { kind: "none" }, missing: { cards: false, people: false }, wentOn: "2027-03-14" });
    expect([page.kept("cards"), page.kept("people"), page.kept("list"), own(device, "expires/cards"), own(device, "expires/people"), own(device, "expires/guests")]).toEqual([null, null, "Ada", null, null, null]);
    // Once somebody has been told, or other names have come, it is not said again.
    expect(put(page, null, null)).toBe("placed");
    expect(look(page).wentOn).toBeNull();
  });

  it("is the platform's wherever it has said one, and Studio's own where not", () => {
    const { device, page } = withGuests();
    expect([own(device, "expires/cards"), own(device, "expires/people"), own(device, "expires/guests")]).toEqual([String(LAST), String(LAST), String(LAST)]);
    put(page, ALL, record({ removeOn: null }));
    expect([own(device, "expires/cards"), own(device, "expires/guests")]).toEqual([String(page.wall + 90 * DAY), null]);
    page.start().write("event", JSON.stringify({ plan: { draftId: PLAN, entries: [], date: "2027-01-20", guests: "", title: "", notes: "", questions: "", exclusive: false } }));
    put(page, { cards: [rory], waiting: [] }, record());
    // The venue may have moved the event in its diary, and the plan's own date is an earlier one.
    expect([own(device, "expires/cards"), own(device, "expires/people")]).toEqual([String(LAST), null]);
    put(page, ALL, record({ removeOn: null }));
    expect(own(device, "expires/cards")).toBe(String(Date.parse("2027-02-19T00:00:00Z")));
  });
});

describe("a record that Studio lets go of by itself", () => {
  it("the cards: nobody was taken out, not even once somebody has begun them again with one guest; until the platform's are there again", () => {
    const { page, store } = withGuests();
    store.transaction("expiry sweep", (tx) => { tx.remove("cards"); });
    // That somebody sits there who is a child stands in the other record.
    const child: PlanGuestCard = { ...isla, guestName: "" }, seen = look(page);
    expect(seen).toMatchObject({ here: { cards: [child], waiting: [ewan] }, missing: { cards: true, people: false } });
    expect(sameGuests(whole(seen), ALL)).toBe(true);
    store.transaction("seating", (tx) => { tx.write("cards", cards([entry(rory)])); });
    expect(look(page)).toMatchObject({ here: { cards: [rory, child], waiting: [ewan] }, missing: { cards: true, people: false } });
    put(page);
    expect(look(page)).toMatchObject({ here: ALL, missing: { cards: false, people: false } });
  });

  it("whoever waits: the same, with what that record says of those who sit", () => {
    const { page, store } = withGuests();
    store.transaction("expiry sweep", (tx) => { tx.remove("people"); });
    const seen = look(page);
    expect(seen).toMatchObject({ here: { waiting: [] }, missing: { cards: false, people: true } });
    expect(sameGuests(whole(seen), ALL)).toBe(true);
  });

  it("both at once, or the device's owner has cleared one: as if nobody had been taken out", () => {
    const { device, page, store } = withGuests();
    store.transaction("expiry sweep", (tx) => { tx.remove("people"); tx.remove("cards"); });
    expect(look(page).missing).toEqual({ cards: true, people: true });
    const cleared = withGuests();
    for (const name of ["cards", "people"] as const) cleared.device.kept.delete(deviceKey(ANNAS, "studio", name));
    expect(look(new Page(cleared.device)).missing).toEqual({ cards: true, people: true });
    expect(device.kept.size).toBeGreaterThan(0);
  });

  it("but the last guest who waits, taken out by a person, is taken out: Studio writes the cards in the same change", () => {
    const { page, store } = withGuests();
    store.transaction("seating", (tx) => { tx.write("cards", cards([entry(isla), entry(rory)])); tx.remove("people"); });
    expect(look(page).missing).toEqual({ cards: false, people: false });
    const all = withGuests();
    all.store.transaction("seating", (tx) => { tx.write("cards", cards([])); tx.remove("people"); });
    expect(look(all.page)).toMatchObject({ here: NOBODY_THERE, missing: { cards: false, people: false } });
  });

  it("where no names are kept with the plan nothing is marked: Studio's records go as they always did", () => {
    const device = new Device(), page = new Page(device).place(PLACED), store = page.start();
    store.write("cards", cards([entry(rory)]));
    store.transaction("expiry sweep", (tx) => { tx.remove("cards"); });
    expect([...device.kept.keys()].filter((key) => /gone|guests|expires/u.test(key))).toEqual([]);
    expect(look(page)).toMatchObject({ record: { kind: "none" }, missing: { cards: false, people: false } });
  });

  it("is put back from what was sent last, and where nothing waits for an answer, from what the platform had", () => {
    expect(lastWritten(null)).toEqual(NOBODY_THERE);
    expect(lastWritten(record())).toEqual(ALL);
    const sent = (n: number, set: PlanGuestSet): GuestsRecordV1["unanswered"][number] => ({ saveId: id(9, n), expectedRevision: 3, removals: 0, removal: false, set });
    expect(lastWritten(record({ unanswered: [sent(1, NOBODY_THERE), sent(2, { cards: [rory], waiting: [] })] }))).toEqual({ cards: [rory], waiting: [] });
  });
});

describe("a sign-out, with the names of guests on the device", () => {
  const under = (device: Device): readonly string[] => { const prefix = `vv:bridge:1:${ANNAS.id}/`; return [...device.kept.keys()].filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)).sort(); };
  const held = (why: string): readonly unknown[] => [{ planId: PLAN, why }];

  it("takes them where the platform has them too, and nobody is warned of them", () => {
    const { device } = withGuests();
    expect(heldForPerson(device.tab(), "anna")).toEqual([]);
    expect(removeCleanCopiesOf(device.tab(), "anna")).toEqual({ removed: 1, kept: [] });
    expect(under(device)).toEqual([]);
  });

  it("takes them also where something else of the plan is still to be sent", () => {
    const { device, store } = withGuests();
    edit(store);
    expect(removeCleanCopiesOf(device.tab(), "anna")).toEqual({ removed: 0, kept: held("unsent-work") });
    expect(under(device)).toEqual(["bridge/base", "bridge/placed", "studio/room", "studio/seed"]);
    expect([...device.kept.values()].some((text) => /Isla|Rory|Ewan/u.test(text))).toBe(false);
  });

  it("leaves all of them, and says so, where one is written down here that the platform has not, or a save has no answer", () => {
    const more = withGuests();
    more.store.write("cards", cards([entry(rory)]));
    const sent = withGuests();
    put(sent.page, null, record({ unanswered: [{ saveId: id(9, 1), expectedRevision: 3, removals: 0, removal: false, set: ALL }] }));
    const unreadable = withGuests();
    unreadable.device.kept.set(deviceKey(ANNAS, "bridge", "guests"), "{\"v\":2}");
    const never = withGuests();
    put(never.page, null, record({ base: null }));
    for (const [at, { device }] of [more, sent, unreadable, never].entries()) {
      const names = under(device).filter((name) => /cards|people|guests/u.test(name));
      expect(heldForPerson(device.tab(), "anna"), String(at)).toEqual(held("device-only-records"));
      expect(removeCleanCopiesOf(device.tab(), "anna"), String(at)).toEqual({ removed: 1, kept: held("device-only-records") });
      expect(under(device), String(at)).toEqual(names);
    }
  });

  it("leaves what never travels, the names of tables and who is to be kept apart, and no guest beside them", () => {
    const { device, page, store } = withGuests();
    store.transaction("seating", (tx) => {
      tx.write("cards", cards([entry(isla), entry(rory)], { tableNames: [{ tableId: id(1, 1), name: "The band" }] }));
      tx.write("people", people({ waiting: [{ id: ewan.id, name: "Ewan Reid", needs: { wheelchair: false, diet: "vegan", halal: false, allergy: false, allergens: "" } }], apart: [["Ada Lovelace", "Lord Byron"]], children: [isla.seatId] }));
    });
    expect(look(page).here).toEqual(ALL);
    expect(heldForPerson(device.tab(), "anna")).toEqual(held("device-only-records"));
    removeCleanCopiesOf(device.tab(), "anna");
    expect(under(device)).toEqual(["studio/cards", "studio/people"]);
    const left = [page.kept("cards"), page.kept("people")].join();
    expect([left.includes("The band"), left.includes("Lord Byron"), /Isla|Rory|Ewan/u.test(left)]).toEqual([true, true, false]);
  });

  it("is not stopped by a record that had gone by itself: what is here of the others the platform has", () => {
    const { device, store } = withGuests();
    store.transaction("expiry sweep", (tx) => { tx.remove("people"); });
    expect(heldForPerson(device.tab(), "anna")).toEqual([]);
    removeCleanCopiesOf(device.tab(), "anna");
    expect(under(device)).toEqual([]);
  });
});
