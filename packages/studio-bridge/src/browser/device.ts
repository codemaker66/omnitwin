import { DeviceError, type Area, type DevicePort } from "../ports/index.js";

// ---------------------------------------------------------------------------
// The browser's two storages. A page is given them by its browser or it is not:
// even to ask for one can throw, so each call asks anew.
// ---------------------------------------------------------------------------

/** A window, as far as its storage goes. A page inside another app can be given none at all, whatever the browser's own types say. */
export interface StorageWindow {
  readonly localStorage: Storage | null;
  readonly sessionStorage: Storage | null;
  addEventListener(type: "storage", listener: (event: StorageEvent) => void): void;
  removeEventListener(type: "storage", listener: (event: StorageEvent) => void): void;
}

/** What each engine calls a storage that has no room: Chromium's and WebKit's one name, and Firefox's two, for its own limit and for a full disk. */
const FULL: ReadonlySet<string> = new Set(["QuotaExceededError", "NS_ERROR_DOM_QUOTA_REACHED", "NS_ERROR_FILE_NO_DEVICE_SPACE"]);

/** An engine's error in the bridge's words. Whatever is not a full storage is one the page may not use. */
export function deviceErrorOf(error: unknown): DeviceError {
  const name = typeof error === "object" && error !== null && "name" in error ? error.name : null;
  return new DeviceError(typeof name === "string" && FULL.has(name) ? "full" : "refused");
}

export function browserDevice(page: StorageWindow): DevicePort {
  const on = <T>(area: Area, work: (storage: Storage) => T): T => {
    try {
      const storage = area === "local" ? page.localStorage : page.sessionStorage;
      if (storage !== null) return work(storage);
    } catch (error) {
      throw deviceErrorOf(error);
    }
    throw new DeviceError("refused");
  };
  return {
    get: (area, key) => on(area, (storage) => storage.getItem(key)),
    set: (area, key, text) => { on(area, (storage) => { storage.setItem(key, text); }); },
    remove: (area, key) => { on(area, (storage) => { storage.removeItem(key); }); },
    keys: (area, prefix) => on(area, (storage) => {
      const names: string[] = [];
      for (let at = 0; at < storage.length; at += 1) {
        const name = storage.key(at);
        if (name?.startsWith(prefix) === true) names.push(name);
      }
      return names;
    }),
    onOtherTab: (listener) => {
      // The browser tells every page but the one that wrote. A frame's own storage for one tab comes by the same event.
      const heard = (event: StorageEvent): void => {
        try {
          if (event.storageArea !== page.localStorage) return;
        } catch {
          return;
        }
        listener(event.key, event.newValue);
      };
      page.addEventListener("storage", heard);
      return () => { page.removeEventListener("storage", heard); };
    },
  };
}
