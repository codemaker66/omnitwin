import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import type { DevicePort } from "../../ports/index.js";
import type { Plan, StoreCalls, StoreRefusalReason } from "../../ports/studio-surface.js";

// ---------------------------------------------------------------------------
// What a Studio page does at the store, with no page: it reads its records,
// edits a copy, raises the counter, writes in one transaction and reads back,
// and it can do each thing wrong that Studio has promised not to. Written by
// hand: nothing of Studio is in it.
// ---------------------------------------------------------------------------

export type PlanPiece = PlanDocumentV1["room"]["pieces"][number];
export type Misbehaviour =
  | "counter-1" | "held-mark-on-object" | "drop-held" | "field-not-named" | "local-id" | "write-while-read-only"
  | "two-writes-no-transaction" | "raw-storage" | "over-the-limit" | "drop-membership" | "write-while-numbers-differ";
export type FakeEdit =
  | { readonly type: "move"; readonly id: string; readonly dx: number; readonly dz: number }
  | { readonly type: "add"; readonly piece: PlanPiece } | { readonly type: "remove"; readonly id: string }
  | { readonly type: "stack"; readonly baseId: string; readonly members: number } | { readonly type: "unstack"; readonly baseId: string }
  /** The room and its groups, in one transaction. */
  | { readonly type: "group"; readonly ids: readonly string[] }
  | { readonly type: "service"; readonly tableId: string; readonly token: string | null }
  /** The room, the guest list and the cards, in one transaction. */
  | { readonly type: "seat-change"; readonly tableId: string; readonly chairs: number }
  /** Another layout: every id is new. */
  | { readonly type: "replace-layout"; readonly pieces: readonly PlanPiece[] }
  | { readonly type: "undo" }
  | { readonly type: "misbehave"; readonly how: Misbehaviour };

export interface StudioFake {
  /** What a page does once it has its plan: it reads its records and tells the bridge how to ask whether it is busy. */
  start(): void;
  /** Whether the edit was committed, as Studio's own commit answers. */
  edit(edit: FakeEdit): boolean;
  busy: boolean;
  readonly seen: { readonly words: readonly string[]; readonly refusals: readonly StoreRefusalReason[] };
}

type Item = Readonly<Record<string, unknown>> & { readonly id: string; readonly groupId?: string | null; readonly stacked?: readonly Item[] };
interface Set_ { readonly groupId: string; readonly ids: readonly string[] }
interface Room { readonly objects: readonly Item[]; readonly groups?: readonly Set_[]; readonly rev: number; readonly when: string; readonly selected: string | null }
interface Rigid { readonly version: 1; readonly current: readonly (readonly string[])[]; readonly prior: readonly (readonly string[])[] }

const itemOf = (piece: PlanPiece): Item => piece;
const flat = ({ stacked, ...item }: Item): readonly Item[] => [item as Item, ...(stacked ?? [])];

export class FakeStudio implements StudioFake {
  busy = false;
  readonly seen = { words: [] as string[], refusals: [] as StoreRefusalReason[] };
  /** The text of the room as this page last read or wrote it. */
  private room: string | null = null;

  constructor(private readonly plan: Plan, private readonly newId: () => string, private readonly storage: Pick<DevicePort, "set">) {}

  start(): void {
    const { plan } = this;
    this.reads();
    plan.registerBusy(() => this.busy);
    this.seen.words.push(plan.status.get().words);
    plan.status.subscribe(({ words }) => { this.seen.words.push(words); });
    plan.store.subscribe(({ names }) => { if (names.includes("room")) this.reads(); });
  }

  edit(edit: FakeEdit): boolean {
    const { plan } = this;
    if (edit.type === "misbehave") return this.misbehaves(edit.how);
    if (edit.type === "undo") {
      const before = JSON.parse(plan.tab.read("undo/room") ?? "null") as { readonly room: string; readonly groups: string | null } | null;
      return before !== null && this.commits("undo", () => before.groups, () => JSON.parse(before.room) as Room);
    }
    const lets = edit.type === "remove" ? [edit.id] : edit.type === "replace-layout" ? this.now().objects.flatMap(flat).map(({ id }) => id) : [];
    // What it was told is held stays, and it never goes over the plan's limit: neither comes as far as the store.
    if (lets.some((id) => plan.held.has(id))) return false;
    const next = this.after(edit);
    if (next === null || next.objects.flatMap(flat).length > plan.limits.pieces) return false;
    return this.commits(edit.type, (groups) => (edit.type === "group" ? JSON.stringify(grouped(groups, edit.ids)) : edit.type === "replace-layout" ? null : groups), () => next, edit.type === "seat-change");
  }

  private reads(): void {
    this.room = this.plan.store.read("room");
  }

  private now(): Room {
    return JSON.parse(this.room ?? '{"objects":[],"rev":1,"when":"","selected":null}') as Room;
  }

  /** The room with one thing changed in it, or null where there is nothing to change. */
  private after(edit: Exclude<FakeEdit, { readonly type: "undo" | "misbehave" }>): Room | null {
    const room = this.now();
    const on = (id: string, change: (item: Item) => Item | readonly Item[]): Room | null => (room.objects.some((item) => item.id === id) ? { ...room, objects: room.objects.flatMap((item) => (item.id === id ? change(item) : [item])) } : null);
    switch (edit.type) {
      case "move": return on(edit.id, (item) => ({ ...item, positionX: Number(item["positionX"]) + edit.dx, positionZ: Number(item["positionZ"]) + edit.dz }));
      case "add": return { ...room, objects: [...room.objects, itemOf(edit.piece)] };
      case "remove": return on(edit.id, () => []);
      case "stack": return on(edit.baseId, ({ stacked = [], ...base }) => ({ ...base, stacked: [...stacked, ...Array.from({ length: edit.members }, () => ({ ...base, id: this.newId(), groupId: null, notes: "" }))] } as Item));
      case "unstack": return on(edit.baseId, flat);
      case "group": return room;
      case "service": return on(edit.tableId, (item) => ({ ...item, tableSetting: edit.token }));
      case "seat-change": {
        const table = room.objects.find(({ id }) => id === edit.tableId);
        const chairs = room.objects.filter(({ id, groupId }) => id !== edit.tableId && typeof groupId === "string" && groupId === table?.groupId);
        const [like] = chairs;
        if (table === undefined || like === undefined) return null;
        const more = Array.from({ length: Math.max(0, edit.chairs - chairs.length) }, () => ({ ...like, id: this.newId(), notes: "" }));
        const gone = new Set(chairs.slice(edit.chairs).map(({ id }) => id));
        if ([...gone].some((id) => this.plan.held.has(id))) return null;
        const objects = [...room.objects.filter(({ id }) => !gone.has(id)), ...more];
        return { ...room, objects, ...(room.groups === undefined ? {} : { groups: room.groups.map((set) => (set.groupId === table.groupId ? { ...set, ids: [...set.ids.filter((id) => !gone.has(id)), ...more.map(({ id }) => id)] } : set)) }) };
      }
      case "replace-layout": {
        const { groups: _sets, ...rest } = room;
        return { ...rest, objects: edit.pieces.flatMap((piece) => flat(itemOf(piece))).map((item) => ({ ...item, id: this.newId(), groupId: null })), selected: null };
      }
    }
  }

  /** As Studio's own commit: in one transaction, over the text it read, and it reads back what it wrote. */
  private commits(label: string, groups: (now: string | null) => string | null, next: () => Room, seats = false): boolean {
    const { store, tab } = this.plan;
    if (this.plan.status.get().readOnly !== null) return false;
    return this.tries(() => {
      const before = JSON.stringify({ room: this.room, groups: store.read("groups") });
      const text = JSON.stringify({ ...next(), rev: this.now().rev + 1, when: "2026-12-24T12:00:00.000Z" });
      const receipt = store.transaction(label, (tx) => {
        // Somebody else's change has come since: nothing is written over it.
        if (tx.read("room") !== this.room) return false;
        const rows = tx.read("groups");
        tx.write("room", text);
        put(tx, "groups", groups(rows));
        if (seats) for (const name of ["list", "cards"]) tx.write(name, `${tx.read(name) ?? ""}${label};`);
        return tx.read("room") === text;
      });
      this.reads();
      if (receipt !== null && label !== "undo") tab.write("undo/room", before);
      return receipt !== null && this.room === text;
    });
  }

  private tries(act: () => boolean): boolean {
    try {
      return act();
    } catch (error) {
      if (!(error instanceof Error) || !("reason" in error)) throw error;
      this.seen.refusals.push(error.reason as StoreRefusalReason);
      return false;
    }
  }

  /** Each thing Studio has promised not to do, done. */
  private misbehaves(how: Misbehaviour): boolean {
    const { store, held, limits } = this.plan;
    const room = this.now();
    const [first] = room.objects;
    const writes = (objects: readonly Item[], more: Partial<Room> = {}): boolean => this.tries(() => {
      store.write("room", JSON.stringify({ ...room, objects, rev: room.rev + 1, ...more }));
      this.reads();
      return true;
    });
    const onFirst = (more: Readonly<Record<string, unknown>>): boolean => writes(room.objects.map((item) => (item === first ? { ...item, ...more } : item)));
    switch (how) {
      case "counter-1": return writes(room.objects, { rev: 1 });
      case "held-mark-on-object": return onFirst({ noteHeld: true });
      case "drop-held": return writes(room.objects.filter(({ id }) => !held.has(id)));
      case "field-not-named": return onFirst({ mood: "festive" });
      case "local-id": return onFirst({ id: "chair-1" });
      case "write-while-read-only":
      case "write-while-numbers-differ": return onFirst({ positionX: Number(first?.["positionX"]) + 1 });
      case "two-writes-no-transaction": return this.tries(() => {
        store.write("list", "Ada");
        store.write("cards", "Ada");
        return true;
      });
      case "raw-storage":
        this.storage.set("local", "vv:hall-review:06:2:hall", JSON.stringify({ ...room, objects: [], rev: room.rev + 1 }));
        return true;
      case "over-the-limit": return writes([...room.objects, ...room.objects.slice(0, 1).flatMap(({ stacked: _members, ...one }) => Array.from({ length: limits.pieces + 1 - room.objects.flatMap(flat).length }, () => ({ ...one, id: this.newId() } as Item)))]);
      case "drop-membership": return writes(room.objects.map((item) => (item.groupId === first?.groupId ? { ...item, groupId: null } : item)));
    }
  }
}

function put(tx: StoreCalls, name: string, text: string | null): void {
  if (text === tx.read(name)) return;
  if (text === null) tx.remove(name);
  else tx.write(name, text);
}

/** These pieces move as one from now on, and none of them with others. What the layout before this one had stays as it is. */
function grouped(groups: string | null, ids: readonly string[]): Rigid {
  const { current, prior } = JSON.parse(groups ?? '{"version":1,"current":[],"prior":[]}') as Rigid;
  return { version: 1, current: [...current.filter((group) => !group.some((id) => ids.includes(id))), [...ids]], prior };
}
