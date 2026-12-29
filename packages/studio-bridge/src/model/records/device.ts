import { DeviceError, type Area, type DevicePort, type LargeStorePort } from "../../ports/index.js";

// ---------------------------------------------------------------------------
// One made-up device behind the two ports the records are kept through, with
// any number of tabs over its one lasting storage. It does what a browser
// does when things go well, and each thing a browser does when they do not:
// it is full at a write, refuses the site, takes a write and does not keep
// it, loses everything, or its tab dies between two writes and leaves what
// had been written until then.
// ---------------------------------------------------------------------------

/**
 * What goes wrong at one write.
 * "full": this one is refused, and what stood there stays. "full from here": so is every later one that needs room.
 * "refused from here": from this write on the device keeps nothing of this site's and gives nothing back.
 * "dropped": it is taken without a word and is not there afterwards. "dies": the tab is gone before it is made.
 */
export const TROUBLES = ["full", "full from here", "refused from here", "dropped", "dies"] as const;
export type Trouble = (typeof TROUBLES)[number];

/** Thrown at the code of a tab that has died, at every call from then on: it can do nothing more. */
export class TabDied extends Error {
  constructor() {
    super("This tab is gone");
    this.name = "TabDied";
  }
}

export class Device {
  readonly kept: Map<string, string>;
  readonly large: Map<string, string>;
  /** How many characters the lasting storage holds, keys and texts together; null for no end. */
  room: number | null = null;
  /** The device does not keep this site's data: every call says so. */
  refuses = false;
  /** What the larger store does with a version. */
  largeStore: "keeps" | "refuses" | "drops" = "keeps";
  private readonly open = new Set<Tab>();

  constructor(kept: Iterable<readonly [string, string]> = [], large: Iterable<readonly [string, string]> = []) {
    this.kept = new Map(kept);
    this.large = new Map(large);
  }

  /** A tab, with what a tab of its own had kept for itself when it is that tab again. */
  tab(own: ReadonlyMap<string, string> = new Map()): Tab {
    const made = new Tab(this, own);
    this.open.add(made);
    return made;
  }

  /** The device as it stands, by itself, with no tab open: what somebody finds who comes back to it. */
  copy(): Device {
    const made = new Device(this.kept, this.large);
    return Object.assign(made, { room: this.room, refuses: this.refuses, largeStore: this.largeStore });
  }

  /** The person clears what the browser keeps of the site, or a tidying tool does: all of it, or what begins like this. Told to the open tabs only when a page did it. */
  clear({ prefix = "", told = false }: { readonly prefix?: string; readonly told?: boolean } = {}): void {
    const gone = [...this.kept.keys()].filter((key) => key.startsWith(prefix));
    for (const key of gone) this.kept.delete(key);
    if (prefix === "") this.large.clear();
    if (told) for (const key of prefix === "" ? [null] : gone) this.tell(null, key, null);
  }

  /** @internal */
  size(): number {
    return [...this.kept].reduce((sum, [key, text]) => sum + key.length + text.length, 0);
  }

  /** @internal Every open tab but the one that wrote hears of it, once it is told. */
  tell(from: Tab | null, key: string | null, text: string | null): void {
    for (const tab of this.open) if (tab !== from) tab.waiting.push([key, text]);
  }

  /** @internal */
  closed(tab: Tab): void {
    this.open.delete(tab);
  }
}

export class Tab implements DevicePort {
  /** What this tab keeps for itself: another has its own, and it goes when the tab is closed. */
  readonly own: Map<string, string>;
  /** Told what other tabs changed and not yet given to this tab's code, as a browser gives it between two tasks. */
  readonly waiting: (readonly [key: string | null, text: string | null])[] = [];
  /** How many writes this tab has asked for, a removal among them. */
  writes = 0;
  dead = false;
  private readonly troubles = new Map<number, Trouble>();
  private fullNow = false;
  private readonly listeners = new Set<(key: string | null, text: string | null) => void>();

  constructor(readonly device: Device, own: ReadonlyMap<string, string>) {
    this.own = new Map(own);
  }

  /** The write with this number, counted from now, goes wrong like this. */
  trouble(kind: Trouble, write = 1): this {
    this.troubles.set(this.writes + write, kind);
    return this;
  }

  get(area: Area, key: string): string | null {
    return this.at(area).get(key) ?? null;
  }

  keys(area: Area, prefix: string): readonly string[] {
    return [...this.at(area).keys()].filter((key) => key.startsWith(prefix));
  }

  set(area: Area, key: string, text: string): void {
    const at = this.at(area);
    const kind = this.next();
    const { room } = this.device;
    const more = key.length + text.length - (at.has(key) ? key.length + (at.get(key) ?? "").length : 0);
    if (kind === "full" || (more > 0 && (this.fullNow || (area === "local" && room !== null && this.device.size() + more > room)))) throw new DeviceError("full");
    if (kind === "dropped") return;
    const same = at.get(key) === text;
    at.set(key, text);
    if (area === "local" && !same) this.device.tell(this, key, text);
  }

  remove(area: Area, key: string): void {
    const at = this.at(area);
    const kind = this.next();
    if (kind === "full") throw new DeviceError("refused");
    if (kind === "dropped") return;
    if (at.delete(key) && area === "local") this.device.tell(this, key, null);
  }

  onOtherTab(listener: (key: string | null, text: string | null) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** What other tabs wrote since the last time, given to this tab's code in the order it was written. */
  hear(): void {
    for (const [key, text] of this.waiting.splice(0)) for (const listener of [...this.listeners]) if (!this.dead) listener(key, text);
  }

  /** The page is loaded again: the tab keeps its own, and its old code hears and does nothing more. */
  reload(): Tab {
    this.close();
    return this.device.tab(this.own);
  }

  /** The tab is closed, or dies: nothing it was about to do is done. */
  close(): void {
    this.dead = true;
    this.device.closed(this);
  }

  /** The larger store, as this tab reaches it. A tab that is gone never hears what became of a call. */
  readonly large: LargeStorePort = {
    put: async (key, text) => {
      await this.reached();
      if (this.device.largeStore === "refuses") throw new DeviceError("full");
      if (this.device.largeStore === "keeps") this.device.large.set(key, text);
    },
    get: async (key) => {
      await this.reached();
      return this.device.large.get(key) ?? null;
    },
    remove: async (key) => {
      await this.reached();
      this.device.large.delete(key);
    },
    keys: async (prefix) => {
      await this.reached();
      return [...this.device.large.keys()].filter((key) => key.startsWith(prefix));
    },
  };

  private async reached(): Promise<void> {
    await Promise.resolve();
    if (this.dead) await new Promise<never>(() => undefined);
    if (this.device.refuses) throw new DeviceError("refused");
  }

  private at(area: Area): Map<string, string> {
    if (this.dead) throw new TabDied();
    if (this.device.refuses) throw new DeviceError("refused");
    return area === "local" ? this.device.kept : this.own;
  }

  /** What goes wrong at the write that is being asked for. */
  private next(): Trouble | undefined {
    this.writes += 1;
    const kind = this.troubles.get(this.writes);
    if (kind === "full from here") this.fullNow = true;
    if (kind === "refused from here") {
      this.device.refuses = true;
      throw new DeviceError("refused");
    }
    if (kind === "dies") {
      this.close();
      throw new TabDied();
    }
    return kind;
  }
}

/** What came of an act that met trouble at one of its writes. */
export interface Met<Answer> {
  readonly write: number;
  readonly trouble: Trouble;
  /** Undefined when the tab died of it, or when the act threw. */
  readonly answer: Answer | undefined;
  readonly threw: unknown;
  readonly tab: Tab;
  /** The device as the act left it. */
  readonly device: Device;
}

/**
 * The act on the device as it stands, over again for every write it makes and every trouble there can be at one, each
 * time on a copy of its own. With "dies" that is a crash before each write; the one after the last is the act done.
 */
export function atEveryWrite<Answer>(before: Device, act: (tab: Tab) => Answer, troubles: readonly Trouble[] = TROUBLES): readonly Met<Answer>[] {
  const run = (write: number, trouble: Trouble | null): Omit<Met<Answer>, "write" | "trouble"> => {
    const device = before.copy();
    const tab = device.tab();
    if (trouble !== null) tab.trouble(trouble, write);
    try {
      const answer = act(tab);
      return { answer: tab.dead ? undefined : answer, threw: null, tab, device };
    } catch (threw) {
      return { answer: undefined, threw, tab, device };
    }
  };
  const { tab: { writes } } = run(0, null);
  return Array.from({ length: writes }, (_, index) => index + 1).flatMap((write) => troubles.map((trouble) => ({ write, trouble, ...run(write, trouble) })));
}
