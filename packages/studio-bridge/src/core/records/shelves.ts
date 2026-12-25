import type { Receipt } from "../../ports/studio-surface.js";
import { dayText } from "./dated.js";
import { recordNamed, type RecordName } from "./names.js";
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

/** The row of a name both sides have agreed on, in the store that has it. */
function agreed(name: string, area: RecordName["area"]): RecordName {
  const known = recordNamed(name);
  if (known === null || !known.agreed || known.area !== area) throw new StoreRefusal("unknown-name", [name]);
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
  ) {}

  get keptOn(): "device" | "tab" { return this.copy.keptOn; }

  asks(name: string, to: "read" | "write" | "remove"): void {
    const { use } = agreed(name, "device");
    // What stays on the device goes on its day, or when somebody takes it out, whatever became of the plan.
    if (to !== "read" && !(to === "remove" && use === "device-only") && this.options.readOnly()) throw new StoreRefusal("read-only", [name]);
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
    if (moved.length > 0) throw new StoreRefusal("changed-in-another-tab", moved);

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
    if (plan.length > 0 && !texts.has(`${STUDIO}room`)) throw new StoreRefusal("room-not-placed", plan);
    const written = changes.get("room");
    if (written === undefined) return;
    const room = readRoom(written.text);
    // Studio's sample counts from 1. A text that Studio could not read again would cost the work that stands there.
    if (typeof room === "string" && written.text !== null) throw new StoreRefusal("room-not-placed", ["room"]);
    const standing = typeof room === "string" ? new Set<unknown>() : idsIn(room);
    if ([...this.options.held.ids, ...(base?.heldIds ?? [])].some((id) => !standing.has(id))) throw new StoreRefusal("held-piece-removed", ["room"]);
  }
}

/**
 * Whether a later load has set other held pieces than the ones this page was told of. A note that somebody who is not
 * shown notes has written here is held once it is saved, and that is no load: the page goes on. What it says is with the
 * record, which is how it is told from somebody else's.
 */
function isOther({ heldToken, heldIds, texts }: PlanBase, held: StoreOptions["held"]): boolean {
  if (heldToken === held.token) return false;
  const now = new Set(heldIds);
  const known = new Set([...held.ids, ...texts.flatMap(({ id, field }) => (field === "notes" ? [id] : []))]);
  return held.ids.some((id) => !now.has(id)) || heldIds.some((id) => !known.has(id));
}

/** The ids of its pieces and stack members. */
function idsIn({ objects }: RoomRecord): ReadonlySet<unknown> {
  return new Set(objects.flatMap((stored) => (isFields(stored) ? [stored, ...(Array.isArray(stored["stacked"]) ? stored["stacked"] as readonly unknown[] : [])] : []))
    .map((stored) => (isFields(stored) ? stored["id"] : undefined)));
}

/** This tab only, never sent, never said to be kept: the bridge is told nothing of it (4.10). */
export class UndoShelf implements Shelf {
  readonly keptOn = "tab";

  constructor(private readonly undo: Undo, private readonly scope: Scope, private readonly copy: WorkingCopy, private readonly readOnly: () => boolean) {}

  asks(name: string, to: "read" | "write" | "remove"): void {
    agreed(name, "tab");
    if (to === "write" && this.readOnly()) throw new StoreRefusal("read-only", [name]);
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
    return { durable: false, names };
  }
}
