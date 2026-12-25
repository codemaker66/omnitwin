import type { StorageWindow } from "../../browser/device.js";

// The parts of a browser that the adapters are given, made up as the standards describe them.

/** A storage as the browser gives it. `refuses` is thrown by every write, as an engine would. */
export class MadeUpStorage implements Storage {
  readonly kept = new Map<string, string>();
  refuses: unknown = null;
  [name: string]: unknown;

  get length(): number { return this.kept.size; }
  key(at: number): string | null { return [...this.kept.keys()][at] ?? null; }
  getItem(key: string): string | null { return this.kept.get(key) ?? null; }
  setItem(key: string, text: string): void {
    if (this.refuses !== null) throw this.refuses as Error;
    this.kept.set(key, text);
  }
  removeItem(key: string): void { this.kept.delete(key); }
  clear(): void { this.kept.clear(); }
}

/** Two windows of one browser: a write in one is told to the other, and never to the one that wrote. */
export class MadeUpWindow extends EventTarget {
  /** @param sessionStorage This tab's own, as the page before this one left it. */
  constructor(readonly localStorage: MadeUpStorage, readonly sessionStorage = new MadeUpStorage()) { super(); }

  storageEvent(key: string | null, area: Storage, newValue: string | null = null): void {
    this.dispatchEvent(Object.assign(new Event("storage"), { key, storageArea: area, newValue }));
  }
}

/** Such a window for the adapter, which asks a window for no more than this one has. */
export const windowOf = (page: object): StorageWindow => page as StorageWindow;

/** An engine's own error, by the name it gives it. */
export const named = (name: string): Error => Object.assign(new Error("made up"), { name });

/** A promise that is settled from outside. */
export function later<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (error: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
