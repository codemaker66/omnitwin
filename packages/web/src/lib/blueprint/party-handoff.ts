import { z } from "zod";
import { SEATS_MAX, TABLES_MAX } from "../guest-list/model.js";

// The only values admitted to this handoff are the plan UUID, numeric
// ordinals and counts, round flags and a short-lived clock stamp.
const table = z.strictObject({
  number: z.int().min(1).max(TABLES_MAX),
  seats: z.int().min(0).max(SEATS_MAX),
  round: z.boolean(),
});
const envelope = z.strictObject({
  planId: z.uuid(),
  issued: z.int().positive(),
  tables: z.array(table).max(TABLES_MAX),
}).refine((record) => record.tables.every((t, i) => t.number === i + 1));

export type DeskTable = z.infer<typeof table>;
const prefix = "venviewer.plan-seats.";
const lifetime = 90_000;

export function partyEntry(search: string): { requested: boolean; number: number | null } {
  const params = new URLSearchParams(search);
  const hint = params.get("table") ?? "";
  return { requested: params.get("view") === "party", number: /^[1-9]\d{0,2}$/.test(hint) ? Number(hint) : null };
}

function read(key: string): z.infer<typeof envelope> | null {
  const raw = window.localStorage.getItem(key);
  if (raw === null || raw.length > 8192) return null;
  try {
    const item = envelope.safeParse(JSON.parse(raw));
    if (!item.success) return null;
    const age = Date.now() - item.data.issued;
    return age >= 0 && age < lifetime ? item.data : null;
  } catch { return null; }
}

/** Called on activation, never from render. Older abandoned tokens expire too. */
export function issuePartySnapshot(planId: string, tables: readonly DeskTable[]): string {
  try {
    const result = envelope.safeParse({ planId, issued: Date.now(), tables });
    if (!result.success) return "missing";
    const storage = window.localStorage;
    const keys = Object.keys(storage).filter((k) => k.startsWith(prefix));
    for (const key of keys) if (read(key) === null) storage.removeItem(key);
    if (keys.filter((key) => storage.getItem(key) !== null).length >= 12) return "missing";
    const token = crypto.randomUUID();
    const key = prefix + token;
    storage.setItem(key, JSON.stringify(result.data));
    window.setTimeout(() => {
      try { storage.removeItem(key); } catch { /* expiry is checked on read */ }
    }, lifetime);
    return token;
  } catch { return "missing"; }
}

// Some embedded browsers expose the property with a null value.
function browserLocks(): LockManager | null | undefined {
  return navigator.locks;
}

export async function takePartySnapshot(planId: string, hash: string): Promise<readonly DeskTable[] | null> {
  if (!hash.startsWith("#desk=")) return null;
  const token = z.uuid().safeParse(hash.slice(6));
  if (!token.success) return null;
  const key = prefix + token.data;
  const take = (): readonly DeskTable[] | null => {
    const record = read(key);
    window.localStorage.removeItem(key);
    return record?.planId === planId ? record.tables.filter((t) => t.seats > 0) : null;
  };
  try {
    const locks = browserLocks();
    if (typeof locks?.request !== "function") return take();
    let result: readonly DeskTable[] | null = null;
    await locks.request(key, () => { result = take(); });
    return result;
  } catch { return null; }
}
