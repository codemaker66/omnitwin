import type { PlanStore, Receipt, StoreCalls, StoreChange, StoreRefusalReason } from "../../ports/studio-surface.js";

// ---------------------------------------------------------------------------
// The store Studio is handed (the interface, sections 4.3 to 4.10). It knows
// what a transaction is and nothing of a plan: what may be kept, and where, is
// said by the records behind it. Studio is plain JavaScript, so a refusal is
// an error with a name and a reason that it can read.
// ---------------------------------------------------------------------------

/** Nothing was changed, and why. The names are the records it is about, never what they say. */
export class StoreRefusal extends Error {
  override readonly name = "StoreRefusal";
  /** What a change that was neither made nor undone may have left. No change here can end so. */
  readonly left: readonly string[] = [];
  constructor(readonly reason: StoreRefusalReason, readonly names: readonly string[]) {
    super(`The store refused this: ${reason}${names.length === 0 ? "" : ` (${names.join(", ")})`}`);
  }
}

export interface Written { readonly text: string | null; readonly expires: number | null }

/** What a store keeps its records in. Any of these but `read` may throw a StoreRefusal; then nothing was changed. */
export interface Shelf {
  /** Before anything is read or written: whether there is such a record here, and whether it may be changed. */
  asks(name: string, to: "read" | "write" | "remove"): void;
  read(name: string): string | null;
  names(): readonly string[];
  /** All of them, or none. `first` is what the transaction first saw of every record it read or wrote. */
  commit(changes: ReadonlyMap<string, Written>, first: ReadonlyMap<string, string | null>): Omit<Receipt, "joined">;
  readonly keptOn: "device" | "tab";
}

interface Open { readonly first: Map<string, string | null>; readonly changes: Map<string, Written>; undone: boolean }

export class RecordStore {
  /** What Studio is handed: these calls and nothing more, each of them good by itself. */
  readonly face: PlanStore;
  private open: Open | null = null;
  private ended = false;
  private refusal: Error | null = null;
  private readonly changed = new Set<(change: StoreChange) => void>();
  private readonly moved = new Set<(keptOn: "device" | "tab") => void>();

  constructor(private readonly shelf: Shelf) {
    const refusal = (): Error | null => this.refusal;
    this.face = {
      read: (name) => this.read(name),
      write: (name, text, options) => this.put(name, { text, expires: options?.expires ?? null }),
      remove: (name) => this.put(name, { text: null, expires: null }),
      names: (prefix) => this.names(prefix),
      transaction: (_label, work) => this.transaction(work),
      subscribe: (listener) => {
        this.changed.add(listener);
        return () => { this.changed.delete(listener); };
      },
      onKeptOn: (listener) => {
        this.moved.add(listener);
        return () => { this.moved.delete(listener); };
      },
      get keptOn() { return shelf.keptOn; },
      get lastRefusal() { return refusal(); },
    };
  }

  private read(name: string): string | null {
    return this.refusing(() => {
      this.asks(name, "read");
      return this.seen(name);
    });
  }

  private names(prefix = ""): readonly string[] {
    return this.refusing(() => {
      this.lives();
      const names = new Set(this.shelf.names());
      for (const [name, { text }] of this.open?.changes ?? []) if (text === null) names.delete(name); else names.add(name);
      return [...names].filter((name) => name.startsWith(prefix)).sort();
    });
  }

  /** Its label is for whoever reads Studio's code: nothing here goes by it. */
  private transaction(work: (tx: StoreCalls) => unknown): Receipt | null {
    return this.refusing(() => {
      this.lives();
      const { open } = this;
      if (open !== null) return this.joined(open, work);
      const mine: Open = { first: new Map(), changes: new Map(), undone: false };
      this.open = mine;
      try {
        if (work(this.face) === false) return null;
      } finally {
        this.open = null;
      }
      return mine.undone ? null : this.commit(mine);
    });
  }

  /** For the bridge: from now on every call is refused, and nobody is told anything more. */
  end(): void {
    this.ended = true;
    this.changed.clear();
    this.moved.clear();
  }

  /** For the bridge: a change that this page's Studio did not make. */
  tell(change: StoreChange): void {
    for (const listener of [...this.changed]) heard(() => { listener(change); });
  }

  tellKeptOn(): void {
    for (const listener of [...this.moved]) heard(() => { listener(this.shelf.keptOn); });
  }

  /** One inside another is part of it: where it is undone, so is the whole. */
  private joined(open: Open, work: (tx: StoreCalls) => unknown): Receipt | null {
    let kept = false;
    try {
      kept = work(this.face) !== false;
    } finally {
      if (!kept) open.undone = true;
    }
    return kept ? { durable: false, names: [...open.changes.keys()], joined: true } : null;
  }

  /** One that is refused inside a transaction undoes the whole of it, also when Studio's code caught the refusal and went on. */
  private put(name: string, written: Written): Receipt {
    const { open } = this;
    let taken = false;
    try {
      const receipt = this.refusing(() => {
        this.asks(name, written.text === null ? "remove" : "write");
        const into: Open = open ?? { first: new Map(), changes: new Map(), undone: false };
        this.seen(name, into);
        into.changes.set(name, written);
        return open === null ? this.commit(into) : { durable: false, names: [name], joined: true };
      });
      taken = true;
      return receipt;
    } finally {
      if (!taken && open !== null) open.undone = true;
    }
  }

  /** A record as this transaction has it: what it wrote itself, or what it first saw. */
  private seen(name: string, open: Open | null = this.open): string | null {
    const written = open?.changes.get(name);
    if (written !== undefined) return written.text;
    if (open?.first.has(name) === true) return open.first.get(name) ?? null;
    const text = this.shelf.read(name);
    open?.first.set(name, text);
    return text;
  }

  private commit({ first, changes }: Open): Receipt {
    this.lives();
    const receipt = this.shelf.commit(changes, first);
    this.refusal = null;
    return { ...receipt, joined: false };
  }

  private asks(name: string, to: "read" | "write" | "remove"): void {
    this.lives();
    this.shelf.asks(name, to);
  }

  private lives(): void {
    if (this.ended) throw new StoreRefusal("scope-ended", []);
  }

  /** Every refusal is remembered until something is kept again: much of Studio's code catches it and only says that nothing was saved. */
  private refusing<Answer>(call: () => Answer): Answer {
    try {
      return call();
    } catch (error) {
      if (error instanceof StoreRefusal) this.refusal = error;
      throw error;
    }
  }
}

/** What a listener of Studio's throws is Studio's, and the page reports it as it reports any other error: no change of the bridge's fails for it. */
function heard(listener: () => void): void {
  try {
    listener();
  } catch (error) {
    (globalThis as { reportError?: (error: unknown) => void }).reportError?.(error);
  }
}
