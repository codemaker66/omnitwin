// ---------------------------------------------------------------------------
// The kit's ear on the browser's own storage. Every record of a plan's goes
// through the store, so a call here for one is Studio going round it. The real
// bridge never stands in front of the storage: this is for a test alone.
// ---------------------------------------------------------------------------

/** What the keys of a plan's records begin with in Studio today, and the bridge's own. */
const PLAN_KEYS = [
  "vv:hall-review:06:2:", "vv:trades-hall:06:event", "vv:trades-hall:06:draft/", "vv:studio:layout-trial", "vv:trades-hall:06:activity-visit", "vv:bridge:1:",
] as const;
/** A key without what names a person or a plan. */
export const beginning = (key: string): string => PLAN_KEYS.find((known) => key.startsWith(known)) ?? key;

export type Heard = (key: string, call: string) => void;
const CALLS: Readonly<Record<string, string>> = { getItem: "read", setItem: "write", removeItem: "remove" };

export function watched(storage: Storage, heard: Heard): Storage {
  const forPlan = (key: string | symbol, call: string): void => {
    if (typeof key === "string" && PLAN_KEYS.some((known) => key.startsWith(known))) heard(beginning(key), call);
  };
  return new Proxy(storage, {
    get: (target, name) => {
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== "function") {
        forPlan(name, "read");
        return value;
      }
      return (...given: unknown[]): unknown => {
        if (name === "clear") heard("every key", "clear");
        else forPlan(String(given[0]), CALLS[String(name)] ?? String(name));
        return Reflect.apply(value, target, given);
      };
    },
    set: (target, name, value) => {
      forPlan(name, "write");
      return Reflect.set(target, name, value, target);
    },
    deleteProperty: (target, name) => {
      forPlan(name, "remove");
      return Reflect.deleteProperty(target, name);
    },
  });
}

/** Watches the page's two storages from here on, where it has them. The answer takes the ear away again. */
export function watchPage(page: object, heard: Heard): () => void {
  const undo = ["localStorage", "sessionStorage"].map((name) => {
    const before = Object.getOwnPropertyDescriptor(page, name);
    let storage: unknown;
    try {
      storage = Reflect.get(page, name);
    } catch {
      return () => undefined;
    }
    if (typeof storage !== "object" || storage === null) return () => undefined;
    const ear = watched(storage as Storage, heard);
    Object.defineProperty(page, name, { configurable: true, get: () => ear });
    return () => {
      if (before === undefined) Reflect.deleteProperty(page, name);
      else Object.defineProperty(page, name, before);
    };
  });
  return () => { for (const back of undo) back(); };
}
