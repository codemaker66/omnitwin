import type { LargeStorePort } from "../ports/index.js";

// ---------------------------------------------------------------------------
// The browser's larger store, for versions set aside. "Kept" is said when the
// browser has finished the write, never when it has only taken it.
// ---------------------------------------------------------------------------

const DATABASE = "venviewer-bridge";
const TEXTS = "texts";
/** A browser can leave the opening of a database unanswered. Nobody waits for one longer than for a request. */
const OPENING_LIMIT_MS = 10_000;

export function browserLargeStore(databases: IDBFactory | undefined): LargeStorePort {
  let opened: Promise<IDBDatabase> | null = null;

  const open = (): Promise<IDBDatabase> => {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (databases === undefined) throw new Error("This browser has no larger store");
      const fail = (): void => {
        clearTimeout(timer);
        opened = null;
        reject(new Error("The larger store did not open"));
      };
      const timer = setTimeout(fail, OPENING_LIMIT_MS);
      const request = databases.open(DATABASE, 1);
      request.onupgradeneeded = () => { request.result.createObjectStore(TEXTS); };
      request.onerror = fail;
      request.onsuccess = () => {
        clearTimeout(timer);
        const database = request.result;
        const gone = (): void => { opened = null; };
        // A browser that is short of room, or a later version of this store, can close it: the next call opens it anew.
        database.onclose = gone;
        database.onversionchange = () => {
          database.close();
          gone();
        };
        resolve(database);
      };
    }).catch((error: unknown) => {
      opened = null;
      throw error;
    });
    return opened;
  };

  /** One piece of work in one transaction, answered once the whole of it is done. */
  const work = async <T>(mode: IDBTransactionMode, ask: (texts: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const once = async (): Promise<T> => {
      const database = await open();
      return new Promise<T>((resolve, reject) => {
        // Written through to the disk before it is called done, where the browser knows how.
        const transaction = database.transaction(TEXTS, mode, { durability: "strict" });
        const request = ask(transaction.objectStore(TEXTS));
        transaction.oncomplete = () => { resolve(request.result); };
        transaction.onabort = () => { reject(new Error("The larger store did not take it")); };
      });
    };
    try {
      return await once();
    } catch {
      // A connection can have gone without a word. The second try has a new one, and its answer stands.
      opened = null;
      return once();
    }
  };

  return {
    put: async (key, text) => { await work("readwrite", (texts) => texts.put(text, key)); },
    get: async (key) => {
      const text: unknown = await work("readonly", (texts) => texts.get(key) as IDBRequest<unknown>);
      return typeof text === "string" ? text : null;
    },
    remove: async (key) => { await work("readwrite", (texts) => texts.delete(key)); },
    keys: async (prefix) => {
      const keys = await work("readonly", (texts) => texts.getAllKeys());
      return keys.filter((key): key is string => typeof key === "string" && key.startsWith(prefix));
    },
  };
}
