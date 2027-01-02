import { isEmptyPlanBrief, type PlanBrief } from "@omnitwin/types/plan-brief";
import { PLAN_DOCUMENT_FRAME, PLAN_DOCUMENT_SCHEMA, type PlanDocumentV1 } from "@omnitwin/types/plan-document";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { createDeviceRecords } from "../../core/records/device-records.js";
import { Looks } from "../../core/records/looks.js";
import { STUDIO_OWN_KEYS } from "../../core/records/older-drafts.js";
import { BRIDGE_KEYS, deviceKey, NOBODY, scopeOf, type Scope } from "../../core/records/scope.js";
import type { BridgeRecordV1, DeviceLook, DeviceRecords, StoreOptions, TextEdit, VersionAside } from "../../core/records/types.js";
import { rewordedAside, versionIn } from "../../core/records/versions-aside.js";
import { PLACED, type PageMemory } from "../../core/records/working-copy.js";
import { DeviceError, type DevicePort, type LargeStorePort, type StudioIssue } from "../../ports/index.js";
import type { Plan, PlanStore, Receipt, StoreCalls } from "../../ports/studio-surface.js";
import type { ModelDevice, ModelTab } from "../protocol/records.js";

// ---------------------------------------------------------------------------
// The device's real records in the place of the made-up ones the machine was
// proven over (model/protocol/records.ts), under the same names, so that its
// own cases, its made-up sessions and its search run over these unchanged. The
// device keeps Studio's own texts here. Its people and its judge deal in whole
// documents: what they write is written as Studio writes it, through the real
// store, and what they read is read off the device's texts here, by a few lines
// of its own that use nothing of the composer they are there to judge.
// ---------------------------------------------------------------------------

/** What goes wrong when a page reaches for its device: a write is refused, or taken and not kept, everything is refused, or the page is gone before it. */
export type Misfortune = "full" | "dropped" | "refused" | "dies";
interface Hand {
  /** Asked each time a page reaches for its device. */
  strikes: (tab: ModelTab, to: "read" | "write") => Misfortune | null;
  /** The page of this tab goes, in the middle of what it does. */
  died: (tab: ModelTab) => void;
  /** Why the store took no change of a person's, and how often. */
  readonly refusals: Map<string, number>;
}
/** What a case has a hand in, for every device made from here on. */
export const hand: Hand = { strikes: () => null, died: () => undefined, refusals: new Map() };

const ROOM = "studio/room";
const BASE = "bridge/base";

type Kept = Readonly<Record<string, string | null>>;
const textsIn = (text: string | undefined): Kept => (text === undefined ? {} : (JSON.parse(text) as { readonly texts?: Kept }).texts ?? {});

const read = new Map<string, string>();
/** The document that Studio's texts are, as one text; a room that is none of Studio's is given as it stands. */
function documentIn(room: string | null, groups: string | null, count: string | null, event: string | null): string | null {
  if (room === null) return null;
  const key = JSON.stringify([room, groups, count, event]);
  const known = read.get(key) ?? asDocument(room, groups, count, event);
  read.set(key, known);
  return known;
}
/** An event as Studio keeps it: each activity's room is its `id`, and what somebody wrote down for themselves stands among the rest. */
interface StudiosEvent {
  readonly plan: Omit<PlanBrief, "schedule"> & { readonly draftId: string; readonly notes: string; readonly questions: string; readonly entries: readonly (Omit<PlanBrief["schedule"][number], "room"> & { readonly id: PlanBrief["schedule"][number]["room"]; readonly note: string })[] };
  readonly stops: readonly []; readonly linen: boolean; readonly reduced: boolean | null;
}
const eventOf = (text: string | null): StudiosEvent | null => (text === null ? null : JSON.parse(text) as StudiosEvent);
function briefOf(text: string | null): PlanBrief | null {
  const event = eventOf(text);
  if (event === null) return null;
  const { title, date, guests, exclusive, flow, entries } = event.plan;
  // In one order, whoever wrote them down: two texts of the same event are the same text here.
  const schedule = entries.map(({ key, id: room, use, time, fold, setup, finish, layout, guests: many, covers, coversReview }) => ({ key, room, use, time, fold, setup, finish, layout, guests: many, covers, coversReview }));
  const brief = { title, date, guests, exclusive, schedule, ...(flow === undefined ? {} : { flow }) };
  return isEmptyPlanBrief(brief) ? null : brief;
}

function asDocument(room: string, groups: string | null, count: string | null, event: string | null): string {
  let stored: { readonly objects: PlanDocumentV1["room"]["pieces"]; readonly groups?: PlanDocumentV1["room"]["tableSets"] };
  try {
    stored = JSON.parse(room) as typeof stored;
  } catch {
    return room;
  }
  const rows = groups === null ? null : JSON.parse(groups) as NonNullable<PlanDocumentV1["rigidGroups"]>;
  return JSON.stringify({
    schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME, room: { pieces: stored.objects, tableSets: stored.groups ?? null },
    rigidGroups: rows === null ? null : { current: rows.current, prior: rows.prior },
    counts: { plannedGuests: count === null ? null : (JSON.parse(count) as { readonly n?: number }).n ?? null }, brief: briefOf(event),
  });
}

/** The browser's lasting storage. A plan's room is given as the document it makes and every other record as it stands, all of them also where a page died, or the device refused, in the middle of writing them; `raw` gives a text as it is. */
class LastingStorage extends Map<string, string> {
  raw(key: string): string | undefined {
    return super.get(key);
  }

  override get(key: string): string | undefined {
    const at = key.endsWith(`/${BASE}`) ? key.length - BASE.length : key.indexOf("/studio/") + 1;
    if (at === 0) return super.get(key);
    const [prefix, name] = [key.slice(0, at), key.slice(at)];
    const written = textsIn(super.get(`${prefix}bridge/journal`));
    const text = (one: string): string | null => (one in written ? written[one] ?? null : super.get(prefix + one) ?? null);
    return (name === ROOM ? documentIn(text(ROOM), text("studio/groups"), text("studio/count"), text("studio/event")) : text(name)) ?? undefined;
  }

  /** What stands on it, as it is compared from one moment to another: no count of its writes, and nothing of how they were made. */
  override [Symbol.iterator](): MapIterator<[string, string]> {
    return new Map([...this.keys()].flatMap((key) => (/\/(?:studio\/(?:groups|count|seed|event)|bridge\/(?:placed|journal))$/u.test(key) ? [] : [[key, this.get(key) ?? ""] as const]))).entries();
  }
}

/** The larger one. */
class LargeStorage extends Map<string, string> {
  override [Symbol.iterator](): MapIterator<[string, string]> {
    return new Map([...this.entries()].map(([key, text]) => [key, text.replace(/\\"rev\\":\d+/u, "")] as const)).entries();
  }
}

/** A device that was cleared, and the one made in its place: to the pages that are open there it is the same. */
const cleared = new WeakMap<ModelDevice, ModelDevice>();
let latest: ModelDevice | null = null;
const isNow = (device: ModelDevice): ModelDevice => {
  const now = cleared.get(device);
  return now === undefined ? device : isNow(now);
};
/** Every page at that device goes on with an empty one, also a page that is not told. A device that was emptied as it stands has the new one's storage already, and goes on as itself. */
function goesOnEmpty(device: ModelDevice): void {
  if (latest !== null && device.kept !== latest.kept) cleared.set(device, latest);
}

export function newDevice(): ModelDevice {
  latest = { kept: new LastingStorage(), large: new LargeStorage(), full: false, room: null, loses: null, refusesAside: false, secrets: new Map(), refusesSecrets: false, olderDrafts: [], studioDraft: false, placed: new Map() };
  return latest;
}
export const sameDevice = (device: ModelDevice): ModelDevice => ({ ...device, kept: new LastingStorage(device.kept.entries()), large: new LargeStorage(device.large.entries()), secrets: new Map(device.secrets), placed: new Map(device.placed) });

const rawOf = ({ kept }: ModelDevice, key: string): string | null => (kept instanceof LastingStorage ? kept.raw(key) : kept.get(key)) ?? null;

/** A page's own memory, in the one map a made-up tab has for it. */
const memoryIn = (tab: ModelTab): PageMemory => {
  const prefixOf = (scope: string): string => `${BRIDGE_KEYS}${scope}/`;
  const mark = (scope: string): string => `${prefixOf(scope)}bridge/in-this-tab`;
  const has = (scope: string): boolean => tab.memory?.has(mark(scope)) === true;
  return {
    has,
    get: (scope) => (has(scope) ? new Map([...tab.memory ?? []].flatMap(([key, text]) => (key.startsWith(prefixOf(scope)) && key !== mark(scope) ? [[key.slice(prefixOf(scope).length), text] as const] : []))) : undefined),
    set(scope, texts) {
      tab.memory = new Map([...[...tab.memory ?? []].filter(([key]) => !key.startsWith(prefixOf(scope))), [mark(scope), ""], ...[...texts].map(([name, text]) => [prefixOf(scope) + name, text] as const)]);
      return this as Map<string, ReadonlyMap<string, string>>;
    },
  };
};

/** The store's refusal of a change of a person's. */
export class HeldPieceStays extends Error {}

/** A tab that has gone: nothing it was about to do is done. */
class TabHasGone extends Error {}
const gone = new WeakSet<ModelTab>();
const ownOf = new WeakMap<ModelTab, Map<string, string>>();

/** The browser's two stores, as this page of this tab reaches them. */
class Reach {
  private readonly listeners = new Set<(key: string | null, text: string | null) => void>();
  constructor(private readonly from: ModelDevice, private readonly tab: ModelTab, private readonly tells: boolean) {}
  get at(): ModelDevice { return isNow(this.from); }

  readonly device: DevicePort = {
    get: (area, key) => {
      this.reaches("read");
      return area === "tab" ? this.own().get(key) ?? null : rawOf(this.at, key);
    },
    set: (area, key, text) => { this.write(area, key, text); },
    remove: (area, key) => { this.write(area, key, null); },
    keys: (area, prefix) => {
      this.reaches("read");
      const { kept, olderDrafts, studioDraft } = this.at;
      const beside = [...olderDrafts.map(({ planId, person }) => (person === NOBODY ? `venviewer:anonymous-planner-draft:${planId}` : `venviewer:planner-draft:${person}:${planId}`)), ...(studioDraft ? STUDIO_OWN_KEYS.slice(0, 1) : [])];
      return (area === "tab" ? [...this.own().keys()] : [...kept.keys(), ...beside]).filter((key) => key.startsWith(prefix));
    },
    onOtherTab: (listener) => {
      this.listeners.add(listener);
      return () => { this.listeners.delete(listener); };
    },
  };

  readonly large: LargeStorePort = {
    put: (key, text) => this.answer("write", (kept) => {
      if (this.at.refusesAside) throw new DeviceError("full");
      if (kept) this.at.large.set(key, text);
    }),
    get: (key) => this.answer("read", () => this.at.large.get(key) ?? null),
    remove: (key) => this.answer("write", (kept) => { if (kept) this.at.large.delete(key); }),
    keys: (prefix) => this.answer("read", () => [...this.at.large.keys()].filter((key) => key.startsWith(prefix))),
  };

  hears(key: string | null, text: string | null): void {
    for (const listener of [...this.listeners]) listener(key, text);
  }

  private own(): Map<string, string> {
    const own = ownOf.get(this.tab) ?? new Map<string, string>();
    ownOf.set(this.tab, own);
    return own;
  }

  /** Whether what it writes now is kept. */
  private reaches(to: "read" | "write"): boolean {
    const { tab } = this;
    const struck = gone.has(tab) ? null : hand.strikes(tab, to);
    if (struck === "dies") {
      gone.add(tab);
      hand.died(tab);
    }
    if (gone.has(tab)) throw new TabHasGone("This tab has gone");
    if (struck === "full" || struck === "refused") throw new DeviceError(struck);
    return struck !== "dropped";
  }

  /** The larger store does what it is asked at once, and says so later. */
  private answer<Answer>(to: "read" | "write", act: (kept: boolean) => Answer): Promise<Answer> {
    try {
      return Promise.resolve(act(this.reaches(to)));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error("The store failed"));
    }
  }

  private write(area: "local" | "tab", key: string, text: string | null): void {
    const { at, tab } = this;
    const kept = this.reaches("write");
    if (area === "local") {
      // How many more texts it takes, and one that writes several down is as many.
      const many = key.endsWith("/bridge/journal") && text !== null ? Object.keys(textsIn(text)).length : rawOf(at, `${key.replace(/\/(?:studio|bridge)\/.*$/u, "")}/bridge/journal`) === null ? 1 : 0;
      if (at.full || (at.room !== null && at.room < many)) throw new DeviceError("full");
      if (at.room !== null) at.room -= many;
    }
    if (!kept) return;
    const store = area === "tab" ? this.own() : at.kept;
    if (text === null) store.delete(key);
    else store.set(key, text);
    if (this.tells && area === "local") tab.wrote(key, text);
  }
}

const studios = new WeakMap<PlanStore, PlanStore>();
/** The plan as Studio is handed it: with the real store, and Studio's own texts in it. */
export const asStudioHasIt = (plan: Plan): Plan => ({ ...plan, store: studios.get(plan.store) ?? plan.store });

/** What Studio's reading refuses here, as the made-up records have it. */
const DECODE = (stored: unknown, issues: StudioIssue[]): readonly unknown[] | null => {
  const { objects } = stored as { readonly objects: readonly { readonly id: string; readonly label?: string }[] };
  const index = objects.findIndex(({ label }) => label === "Studio cannot show this");
  if (index < 0) return objects;
  issues.push({ index, id: objects[index]?.id ?? null, reason: "unknown" });
  return null;
};

/** What everybody here writes down beside an event of theirs, once they have one, and beside each thing that happens at it. It goes nowhere, and nothing that the bridge puts there takes it away: not even where the thing itself is gone. */
const REMARK = "Ring the florist";
const remarkAt = (key: string): string => `See to ${key.slice(-4)}`;
const remarksIn = (text: string | null): readonly string[] => { const plan = eventOf(text)?.plan; return plan === undefined ? [] : [...plan.notes.split("\n"), ...plan.entries.map(({ note }) => note)].filter((one) => one !== ""); };

/** The event as somebody has changed it: nothing is written where nobody has said anything of one. */
function writesEvent(tx: StoreCalls, brief: PlanBrief | null, planId: string): void {
  const before = eventOf(tx.read("event"));
  if (brief === null && before === null) return;
  const { schedule, ...details } = brief ?? { title: "", date: "", guests: "", exclusive: false, schedule: [] };
  const plan = { ...details, draftId: planId, notes: before?.plan.notes ?? REMARK, questions: before?.plan.questions ?? "", entries: schedule.map(({ room, ...rest }) => ({ ...rest, id: room, note: before?.plan.entries.find(({ key, note }) => key === rest.key && note !== "")?.note ?? remarkAt(rest.key) })) };
  tx.write("event", JSON.stringify({ plan, stops: [], linen: before?.linen ?? true, reduced: before?.reduced ?? null } satisfies StudiosEvent));
}

/** Studio writes the room a person has made: the room, its groups and the count, and the event, in one transaction. */
function writes(store: PlanStore, document: string, planId: string): Receipt | null {
  const { room: { pieces, tableSets }, rigidGroups, counts: { plannedGuests }, brief } = JSON.parse(document) as PlanSentDocumentV1;
  return store.transaction("a change", (tx: StoreCalls) => {
    const before = JSON.parse(tx.read("room") ?? "{}") as { readonly rev: number; readonly selected: unknown };
    tx.write("room", JSON.stringify({ objects: pieces, ...(tableSets === null ? {} : { groups: tableSets }), rev: before.rev + 1, when: "2026-12-24T12:00:00.000Z", selected: before.selected }));
    if (rigidGroups === null) tx.remove("groups"); else tx.write("groups", JSON.stringify({ version: 1, ...rigidGroups }));
    if (plannedGuests === null) tx.remove("count"); else tx.write("count", JSON.stringify({ n: plannedGuests }));
    writesEvent(tx, brief, planId);
  });
}

/** The records of a page in a made-up session. */
export class RecordsInASession implements DeviceRecords {
  protected readonly reach: Reach;
  protected readonly real: DeviceRecords;

  constructor(device: ModelDevice, protected readonly tab: ModelTab, tells = true, own: Parameters<typeof createDeviceRecords>[1] = {}) {
    this.reach = new Reach(device, tab, tells);
    this.real = createDeviceRecords({ device: this.reach.device, large: this.reach.large, clock: { wallNow: () => Date.parse("2026-12-24T12:00:00.000Z"), monotonicNow: () => 0, setTimer: () => undefined, clearTimer: () => undefined, onTimer: () => () => undefined } }, { memory: memoryIn(tab), ...own });
  }

  known(ref: string): ReturnType<DeviceRecords["known"]> { return this.real.known(ref); }
  remember(plan: Parameters<DeviceRecords["remember"]>[0]): void { this.real.remember(plan); }
  begun(person: string): ReturnType<DeviceRecords["begun"]> { return this.real.begun(person); }
  begunAre(...asked: Parameters<DeviceRecords["begunAre"]>): boolean { return this.real.begunAre(...asked); }
  lastPerson(): string | null { return this.real.lastPerson(); }
  rememberPerson(person: string | null): void { this.real.rememberPerson(person); }
  shows(document: PlanDocumentV1): ReturnType<DeviceRecords["shows"]> { return this.real.shows(document, { decode: DECODE }); }
  /** The made-up records do not say when a room was written, and the machine's cases have its words without. */
  look(scope: Scope): DeviceLook { return { ...this.real.look(scope), writtenAt: null }; }
  write(scope: Scope, record: BridgeRecordV1, orInTab?: boolean): boolean { return this.real.write(scope, record, orInTab); }
  /** Words that Studio's room cannot hold are not in what is placed. */
  place(placing: Parameters<DeviceRecords["place"]>[0]): ReturnType<DeviceRecords["place"]> {
    const { put } = placing;
    const { loses } = this.reach.at;
    return this.keepsRemark(placing.scope, () => (loses === null || put.kind !== "document" ? this.real.place(placing)
      : this.real.place({ ...placing, put: { ...put, document: JSON.parse(JSON.stringify(put.document).replaceAll(loses, "")) as PlanDocumentV1 } })));
  }
  rewrite(...asked: Parameters<DeviceRecords["rewrite"]>): ReturnType<DeviceRecords["rewrite"]> { return this.keepsRemark(asked[0], () => this.real.rewrite(...asked)); }
  /** What somebody wrote down beside the event stands there after it as before. */
  private keepsRemark<Answer>({ id }: Scope, act: () => Answer): Answer {
    const here = (): readonly string[] => remarksIn((this.tab.memory === null ? this.reach.at.kept : new LastingStorage(this.tab.memory)).get(`${BRIDGE_KEYS}${id}/studio/event`) ?? null);
    const before = here();
    const answer = act();
    const now = here();
    const lost = before.filter((one) => !now.some((line) => line === one || line.endsWith(`: ${one}`)));
    if (lost.length > 0 && !gone.has(this.tab)) throw new Error(`"${lost.join(", ")}" was written down beside the event, and only "${now.join(", ")}" is there now`);
    const twice = now.filter((one, index) => one.includes("no longer in the running order") && now.indexOf(one) !== index);
    if (twice.length > 0) throw new Error(`"${twice.join(", ")}" is written down twice beside the event`);
    return answer;
  }
  guests(...asked: Parameters<DeviceRecords["guests"]>): ReturnType<DeviceRecords["guests"]> { return this.real.guests(...asked); }
  placeGuests(...asked: Parameters<DeviceRecords["placeGuests"]>): ReturnType<DeviceRecords["placeGuests"]> { return this.real.placeGuests(...asked); }
  renewInto(...asked: Parameters<DeviceRecords["renewInto"]>): boolean { return this.real.renewInto(...asked); }
  bringInto(...asked: Parameters<DeviceRecords["bringInto"]>): boolean { return this.real.bringInto(...asked); }
  restOf(scope: Scope): string | null { return this.real.restOf(scope); }
  copyAside(from: Scope, to: Scope, ids: readonly string[]): Promise<boolean> { return this.real.copyAside(from, to, ids); }
  drop(scope: Scope): void { this.real.drop(scope); }
  renew(...asked: Parameters<DeviceRecords["renew"]>): boolean { return this.real.renew(...asked); }
  setAside(...asked: Parameters<DeviceRecords["setAside"]>): ReturnType<DeviceRecords["setAside"]> { return this.real.setAside(...asked); }
  versionsAside(scope: Scope): ReturnType<DeviceRecords["versionsAside"]> { return this.real.versionsAside(scope); }
  rewriteAside(scope: Scope, id: string, edits: readonly TextEdit[], record: BridgeRecordV1): Promise<boolean> { return this.real.rewriteAside(scope, id, edits, record); }
  forgetAside(scope: Scope, id: string): Promise<void> { return this.real.forgetAside(scope, id); }
  beside(planId: string, person: string): ReturnType<DeviceRecords["beside"]> { return this.real.beside(planId, person); }
  say(...asked: Parameters<DeviceRecords["say"]>): void { this.real.say(...asked); }
  said(...asked: Parameters<DeviceRecords["said"]>): string | null { return this.real.said(...asked); }

  openStore(options: StoreOptions): ReturnType<DeviceRecords["openStore"]> {
    const opened = this.real.openStore(options);
    const { store, tab } = opened;
    this.tab.hears = {
      ...options,
      onOtherTab: ([key = null, text = null], all) => {
        if (all) goesOnEmpty(this.reach.at);
        this.reach.hears(all ? null : key, all ? null : text);
      },
    };
    const { reach, tab: here } = this;
    const { person, venue, layout } = options.scope;
    const room = (): string | null => heldHere(reach.at, gone.has(here) ? null : here.memory, person, venue, layout).copy;
    const byDocument = {
      read: (name: string) => (name === "room" ? (store.read("room") === null ? null : room()) : store.read(name)),
      write: (name: string, text: string) => {
        try {
          const receipt = name === "room" ? writes(store, text, layout) : store.write(name, text);
          if (receipt !== null && (!gone.has(here) || room() === text)) return receipt;
        } catch (error) {
          if (!(error instanceof Error) || error.name !== "StoreRefusal" || !("reason" in error)) throw error;
          if (error.reason === "unknown-name") {
            // No store of this version's keeps such a record. One that a later Studio's left stands there all the same.
            reach.at.kept.set(deviceKey(options.scope, "studio", name), text);
            options.onCommit([name]);
            return { durable: true, names: [name], joined: false };
          }
          hand.refusals.set(String(error.reason), (hand.refusals.get(String(error.reason)) ?? 0) + 1);
        }
        // The change was not made: the store took none, or the page went before the device had it.
        throw new HeldPieceStays();
      },
    };
    const forPeople = Object.assign(Object.create(store) as PlanStore, byDocument);
    studios.set(forPeople, store);
    return { store: forPeople, tab, catchUp: () => opened.catchUp(), end: () => { opened.end(); } };
  }

  /** The versions set aside there, for whoever does not wait. */
  versionsAsideNow(scope: Scope): readonly VersionAside[] {
    return [...this.reach.at.large.entries()].filter(([key]) => key.startsWith(deviceKey(scope, "bridge", "aside/"))).sort().flatMap(([key, text]) => versionIn(key, text) ?? []);
  }
}

/** The same in the world that is searched: nothing there waits, every call has records of its own, and another tab hears of a change once. */
export class RecordsInAWorld extends RecordsInASession {
  constructor(private readonly device: ModelDevice, tab: ModelTab) {
    super(device, tab, false, { looks: LOOKS, versions: device.large });
  }

  override remember(plan: Parameters<DeviceRecords["remember"]>[0]): void { this.told(() => { super.remember(plan); }); }
  override rememberPerson(person: string | null): void { this.told(() => { super.rememberPerson(person); }); }
  override write(scope: Scope, record: BridgeRecordV1, orInTab?: boolean): boolean { return this.told(() => super.write(scope, record, orInTab)); }
  override place(placing: Parameters<DeviceRecords["place"]>[0]): ReturnType<DeviceRecords["place"]> { return this.told(() => super.place(placing)); }
  override rewrite(...asked: Parameters<DeviceRecords["rewrite"]>): ReturnType<DeviceRecords["rewrite"]> { return this.told(() => super.rewrite(...asked)); }
  override placeGuests(...asked: Parameters<DeviceRecords["placeGuests"]>): ReturnType<DeviceRecords["placeGuests"]> { return this.told(() => super.placeGuests(...asked)); }
  override renewInto(...asked: Parameters<DeviceRecords["renewInto"]>): boolean { return this.told(() => super.renewInto(...asked)); }
  override drop(scope: Scope): void { this.told(() => { super.drop(scope); }); }
  override bringInto(...asked: Parameters<DeviceRecords["bringInto"]>): boolean { return this.told(() => super.bringInto(...asked)); }
  override renew(...asked: Parameters<DeviceRecords["renew"]>): boolean { return this.told(() => super.renew(...asked)); }
  override say(...asked: Parameters<DeviceRecords["say"]>): void { this.told(() => { super.say(...asked); }); }

  setAsideNow(...asked: Parameters<DeviceRecords["setAside"]>): { readonly mark: string } | null {
    const [scope, { id }] = asked;
    const { mark } = this.look(scope);
    // The store has it before this comes back, or it never will.
    void super.setAside(...asked);
    return [...this.device.large.keys()].some((key) => key.startsWith(`${deviceKey(scope, "bridge", "aside/")}${id}/`)) ? { mark } : null;
  }

  copyAsideNow(from: Scope, to: Scope, ids: readonly string[]): boolean {
    if (this.device.refusesAside) return false;
    const prefix = deviceKey(from, "bridge", "aside/");
    for (const id of ids) for (const [key, text] of [...this.asideOf(from, id)]) this.device.large.set(`${deviceKey(to, "bridge", "aside/")}${key.slice(prefix.length)}`, text);
    return true;
  }

  override rewriteAside(scope: Scope, id: string, edits: readonly TextEdit[], record: BridgeRecordV1): Promise<boolean> {
    for (const [key, text] of this.asideOf(scope, id)) {
      const now = this.device.refusesAside ? null : rewordedAside(text, edits, record);
      if (now !== null) this.device.large.set(key, now);
      return Promise.resolve(now !== null);
    }
    return Promise.resolve(false);
  }

  override forgetAside(scope: Scope, id: string): Promise<void> {
    for (const [key] of this.asideOf(scope, id)) this.device.large.delete(key);
    return Promise.resolve();
  }

  private readonly asideOf = (scope: Scope, id: string): readonly (readonly [string, string])[] => [...this.device.large.entries()].filter(([key]) => key.startsWith(`${deviceKey(scope, "bridge", "aside/")}${id}/`));

  /** A change of a person's, through a store that is open for it alone. */
  commit(scope: Scope, texts: Readonly<Record<string, string | null>>): void {
    const { bridge } = this.look(scope);
    const base = bridge.kind === "record" ? bridge.record.base : null;
    this.told(() => {
      const opened = this.real.openStore({ scope, held: { token: base?.heldToken ?? "", ids: base?.heldIds ?? [] }, readOnly: () => false, onCommit: () => undefined, onKeptOn: () => undefined, onOtherTab: () => undefined, onSaid: () => undefined });
      writes(opened.store, texts["room"] ?? "", scope.layout);
      opened.end();
    });
  }

  text(scope: Scope, name: string): string | null {
    const { copy } = heldHere(this.device, this.tab.memory, scope.person, scope.venue, scope.layout);
    return name === "room" ? copy : null;
  }

  private told<Answer>(act: () => Answer): Answer {
    const before = new Map(this.device.kept);
    const answer = act();
    const after = new Map(this.device.kept);
    for (const key of new Set([...before.keys(), ...after.keys()])) if (before.get(key) !== after.get(key)) this.tab.wrote(key, after.get(key) ?? null);
    return answer;
  }
}

/** Two states of the records with the same plan in them are one here, however often it was written: a search would never end otherwise. */
class LooksAtDocuments extends Looks {
  override mark(texts: readonly (string | null)[]): string {
    const [room = null, groups = null, count = null, event = null, ...rest] = texts;
    return super.mark([documentIn(room, groups, count, event), ...rest]);
  }
}
const LOOKS = new LooksAtDocuments(Infinity);

/** Another tab's write, for a page at this scope: the records hear of the browser's own key and what was written there, and find out by themselves what it means. */
export function keyByWrite({ id }: Scope, key: string, text: string | null): { readonly names: readonly string[] } | null {
  return key.startsWith(`${BRIDGE_KEYS}${id}/`) ? { names: text === null ? [key] : [key, text] } : null;
}

/** Every version of the plan that this device holds for one person, as the judge reads them: the working copy, and the ones set aside. */
export function heldHere(device: ModelDevice, memory: Map<string, string> | null, person: string, venue: string, planId: string): { readonly copy: string | null; readonly aside: readonly string[]; readonly record: string | null } {
  const prefix = `${BRIDGE_KEYS}${scopeOf(person, venue, planId).id}/`;
  const texts = memory === null ? device.kept : new LastingStorage(memory);
  return {
    copy: texts.get(prefix + ROOM) ?? null,
    record: texts.get(prefix + BASE) ?? null,
    aside: [...device.large.entries()].filter(([key]) => key.startsWith(`${prefix}bridge/aside/`)).map(([, text]) => {
      const { room, groups, count, event = null } = JSON.parse(text) as Record<"room" | "groups" | "count" | "event", string | null>;
      return documentIn(room, groups, count, event) ?? "null";
    }),
  };
}

/** Under which records an undo of this tab's is made now: the text that the records themselves keep for it, also where a change was only written down. */
export function placedHere(device: ModelDevice, memory: Map<string, string> | null, { id }: Scope): string | null {
  const key = `${BRIDGE_KEYS}${id}/${PLACED}`;
  if (memory !== null) return memory.get(key) ?? null;
  const written = textsIn(rawOf(device, `${BRIDGE_KEYS}${id}/bridge/journal`) ?? undefined)[PLACED];
  return written === undefined ? rawOf(device, key) : written;
}

/** The device's lasting storage, as a page of the web application has it with no plan open. */
export const besideThePlan = (device: ModelDevice): DevicePort => ({
  get: (_area, key) => rawOf(device, key),
  set: (_area, key, text) => { device.kept.set(key, text); },
  remove: (_area, key) => { device.kept.delete(key); },
  keys: (_area, prefix) => [...device.kept.keys()].filter((key) => key.startsWith(prefix)),
  onOtherTab: () => () => undefined,
});

const both = { newDevice, sameDevice, heldHere, placedHere, HeldPieceStays };
/** What takes the place of the names in model/protocol/records.ts. */
export const inASession = { ...both, ModelRecords: RecordsInASession, toldByWrite: keyByWrite };
export const inAWorld = { ...both, ModelRecords: RecordsInAWorld };
