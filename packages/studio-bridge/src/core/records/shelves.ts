import type { Receipt } from "../../ports/studio-surface.js";
import { dayText } from "./dated.js";
import { outlivesAVersion, recordNamed, type RecordName } from "./names.js";
import { readOwnRecord } from "./own-record.js";
import type { Scope } from "./scope.js";
import { StoreRefusal, type Shelf, type Written } from "./store.js";
import { isFields, readRoom, type RoomRecord } from "./studio-texts.js";
import type { Changes } from "./together.js";
import type { PlanBase, StoreOptions } from "./types.js";
import type { Undo } from "./undo.js";
import { BASE, EXPIRES, PLACED, STUDIO, type WorkingCopy } from "./working-copy.js";

// ---------------------------------------------------------------------------
// The two places a store of Studio's keeps its records in: the working copy,
// and what the tab remembers for itself. What may not be kept there is refused
// here, whole and before anything is written (the interface, 4.4).
// ---------------------------------------------------------------------------

/** The row of a name, in the store that has it. */
function placed(name: string, area: RecordName["area"]): RecordName {
  const known = recordNamed(name);
  if (known === null || known.area !== area) throw new StoreRefusal("unknown-name", [name]);
  return known;
}

const short = (names: Iterable<string>): readonly string[] => [...names].filter((name) => name.startsWith(STUDIO)).map((name) => name.slice(STUDIO.length));

export class PlanShelf implements Shelf {
  /** @param change Makes the change, and tells whoever has to be told: false when it was not made. */
  constructor(
    private readonly copy: WorkingCopy,
    private readonly options: Pick<StoreOptions, "held" | "readOnly">,
    private readonly change: (changes: Changes, names: readonly string[]) => boolean,
    /** The device was asked: it may have given nothing back, and then the copy is this page's from now on. */
    private readonly asked: () => void,
    /** Which of these records another tab has written since this page was last told of them. It is told now. */
    private readonly unheard: (names: readonly string[]) => readonly string[],
  ) {}

  get keptOn(): "device" | "tab" { return this.copy.keptOn; }

  asks(name: string, to: "read" | "write" | "remove"): void {
    const { use, looking } = placed(name, "device");
    // What stays on the device goes on its day, or when somebody takes it out, whatever became of the plan.
    if (to !== "read" && !looking && !(to === "remove" && use === "device-only") && this.options.readOnly(name)) throw new StoreRefusal("read-only", [name]);
  }

  read(name: string): string | null {
    const text = this.copy.read(STUDIO + name);
    this.asked();
    return text;
  }

  names(): readonly string[] {
    const names = short(this.copy.texts().keys());
    this.asked();
    return names;
  }

  commit(changes: ReadonlyMap<string, Written>, first: ReadonlyMap<string, string | null>): Omit<Receipt, "joined"> {
    const texts = this.copy.texts();
    const now = (name: string): string | null => texts.get(STUDIO + name) ?? null;
    this.mayBeKept(changes, texts);
    const moved = [...first].filter(([name, text]) => now(name) !== text).map(([name]) => name);
    // Studio writes the whole room as its screen has it: over what it was never told of, that would undo another tab's work.
    const others = [...new Set([...moved, ...this.unheard([...moved, ...changes.keys()])])];
    if (others.length > 0) throw new StoreRefusal("changed-in-another-tab", others);

    const names = [...changes].filter(([name, { text }]) => now(name) !== text).map(([name]) => name);
    const all = new Map([...changes].flatMap(([name, { text, expires }]) => {
      const day = recordNamed(name)?.use === "device-only" && text !== null ? dayText(expires) : null;
      const dated = day === (texts.get(EXPIRES + name) ?? null) ? [] : [[EXPIRES + name, day] as const];
      return [...(names.includes(name) ? [[STUDIO + name, text] as const] : []), ...dated];
    }));
    if (all.size > 0 && !this.change(all, names)) throw new StoreRefusal("rolled-back", names);
    return { durable: this.keptOn === "device", names };
  }

  /** What stands is the plan this page opened, and what is to stand in its place is that plan's. */
  private mayBeKept(changes: ReadonlyMap<string, Written>, texts: ReadonlyMap<string, string>): void {
    const use = (name: string): RecordName["use"] | undefined => recordNamed(name)?.use;
    const names = [...changes.keys()].filter((name) => use(name) !== "device-only" || changes.get(name)?.text !== null);
    if (names.length === 0) return;
    const bridge = readOwnRecord(texts.get(BASE) ?? null);
    const base = bridge.kind === "record" ? bridge.record.base : null;
    if (bridge.kind === "unreadable" || (base !== null && isOther(base, this.options.held))) throw new StoreRefusal("stale-sidecar", names);
    const plan = names.filter((name) => use(name) === "plan");
    if (plan.length > 0 && bridge.kind === "record" && bridge.record.inDoubt.length > 0) {
      // Another window has found that words of this copy are in doubt: nothing is changed before the person has answered, here either.
      this.unheard(plan);
      throw new StoreRefusal("read-only", plan);
    }
    if (plan.length > 0 && !texts.has(`${STUDIO}room`)) {
      // Whatever took it from here, the page is told: it cannot go on saying "Saved" of a plan that takes no change.
      this.unheard(["room"]);
      throw new StoreRefusal("room-not-placed", plan);
    }
    const written = changes.get("room");
    if (written === undefined) return;
    const room = readRoom(written.text);
    // Studio's sample counts from 1. A text that Studio could not read again, or none at all, would cost the work that stands there: an empty plan is a room with nothing in it.
    if (typeof room === "string") throw new StoreRefusal("room-not-placed", ["room"]);
    const standing = idsIn(room);
    if (this.options.held.ids.some((id) => !standing.has(id))) throw new StoreRefusal("held-piece-removed", ["room"]);
  }
}

/**
 * Whether a later load has set a held piece that this page was never told of. A note that somebody who is not shown
 * notes has written here is held once it is saved, and that is no load: what it says is with the record, which is how
 * it is told from somebody else's. A page that takes more pieces to be held than are goes on too: it lets nothing go.
 */
function isOther({ heldToken, heldIds, texts }: PlanBase, held: StoreOptions["held"]): boolean {
  if (heldToken === held.token) return false;
  const known = new Set([...held.ids, ...texts.flatMap(({ id, field }) => (field === "notes" ? [id] : []))]);
  return heldIds.some((id) => !known.has(id));
}

/** The ids of its pieces and stack members. */
function idsIn({ objects }: RoomRecord): ReadonlySet<unknown> {
  return new Set(objects.flatMap((stored) => (isFields(stored) ? [stored, ...(Array.isArray(stored["stacked"]) ? stored["stacked"] as readonly unknown[] : [])] : []))
    .map((stored) => (isFields(stored) ? stored["id"] : undefined)));
}

/**
 * This tab only, never sent: the bridge is told nothing of it (4.10). Nothing here is said to be kept but what outlives a
 * version: somebody typed it, and is told whether it is there again once the page is loaded anew.
 */
export class UndoShelf implements Shelf {
  readonly keptOn = "tab";

  constructor(private readonly undo: Undo, private readonly scope: Scope, private readonly copy: WorkingCopy, private readonly readOnly: () => boolean) {}

  asks(name: string, to: "read" | "write" | "remove"): void {
    const { looking } = placed(name, "tab");
    if (to === "write" && !looking && this.readOnly()) throw new StoreRefusal("read-only", [name]);
  }

  read(name: string): string | null {
    return this.undo.read(this.scope, name, this.copy.read(PLACED));
  }

  names(): readonly string[] {
    return this.undo.names(this.scope, this.copy.read(PLACED));
  }

  commit(changes: ReadonlyMap<string, Written>): Omit<Receipt, "joined"> {
    const names = [...changes].filter(([name, { text }]) => this.read(name) !== text).map(([name]) => name);
    for (const name of names) this.undo.write(this.scope, name, changes.get(name)?.text ?? null, this.copy.read(PLACED));
    const lasts = changes.size > 0 && [...changes.keys()].every((name) => outlivesAVersion(name) && this.undo.isInTab(this.scope, name));
    return { durable: lasts, names };
  }
}
