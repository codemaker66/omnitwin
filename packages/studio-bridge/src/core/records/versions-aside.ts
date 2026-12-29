import type { LargeStorePort } from "../../ports/index.js";
import { composeDocument } from "./compose.js";
import { eventUnder, rewordEvent } from "./event.js";
import { readOwnRecord } from "./own-record.js";
import { rewordRoom } from "./reword.js";
import { BRIDGE_KEYS, deviceKey, type Scope } from "./scope.js";
import { isCounter, isFields, parsed, readRoom, type StudioTexts } from "./studio-texts.js";
import type { BridgeRecordV1, SetAsideNote, TextEdit, VersionAside } from "./types.js";

// ---------------------------------------------------------------------------
// The versions set aside (contract 3.8), in the browser's larger store. Each
// is one text with the exact texts of the records that made it, so that it can
// be put back as it was. Of the device's own records only the four a plan is
// sent from go in: who is a guest is no part of any version. The day it is
// promised until is in its key, so that a version whose text nobody can read
// is kept for as long, and goes on that day too.
// ---------------------------------------------------------------------------

/** What is kept of a version. `change` is one that was written down and that nobody could read: it may say more than the records beside it. */
interface Kept extends StudioTexts { readonly record: BridgeRecordV1 | null; readonly change: string | null }

const prefixOf = (scope: Scope): string => deviceKey(scope, "bridge", "aside/");
/** Whose plan's a version is, which one, and its day. */
const VERSION_KEY = /^(.+\/)bridge\/aside\/([^/]+)\/(\d+)$/u;

export class VersionsAside {
  /** @param read The texts of the ones this page has kept or read, by their keys: a version is put back without waiting for the store. */
  constructor(private readonly large: LargeStorePort, private readonly read: Map<string, string> = new Map()) {}

  /** Kept, and given back the same: false when it was not, and then nothing of it is left. */
  async keep(scope: Scope, note: SetAsideNote, texts: StudioTexts, record: BridgeRecordV1 | null, change: string | null = null): Promise<boolean> {
    const key = `${prefixOf(scope)}${note.id}/${String(Date.parse(note.until))}`;
    if (await this.put(key, textOf({ room: texts.room, groups: texts.groups, count: texts.count, event: texts.event, record, change }))) return true;
    await this.gone(key);
    return false;
  }

  async all(scope: Scope): Promise<readonly VersionAside[]> {
    try {
      const versions: VersionAside[] = [];
      for (const key of [...await this.large.keys(prefixOf(scope))].sort()) {
        const text = await this.large.get(key);
        const version = text === null ? null : versionIn(key, text);
        if (text === null || version === null) continue;
        this.read.set(key, text);
        versions.push(version);
      }
      return versions;
    } catch {
      return [];
    }
  }

  /** The four texts of a version this page has read, as they were kept: only the count of the room's writes goes on from the room it takes the place of. Null for one that Studio could not read, or that nobody can say what it was made from. */
  texts(scope: Scope, id: string, before: Pick<StudioTexts, "room" | "event">): (StudioTexts & { readonly room: string }) | null {
    const key = [...this.read.keys()].find((one) => one.startsWith(`${prefixOf(scope)}${id}/`));
    const kept = key === undefined ? null : keptIn(this.read.get(key) ?? "");
    const room = readRoom(kept?.room ?? null);
    if (kept === null || kept.record === null || typeof room === "string") return null;
    const now = before.room === null ? undefined : parsed(before.room);
    const count = Math.max(room.rev, isFields(now) && isCounter(now["rev"]) ? now["rev"] : 1) + 1;
    return { room: JSON.stringify({ ...room, rev: isCounter(count) ? count : 2 }), groups: kept.groups, count: kept.count,
      // What they have written down for themselves since is theirs, whichever version stands.
      event: eventUnder(kept.event, scope.layout, [before.event, kept.event]) };
  }

  /** Some of its texts are other words from now on, or none: true once the store has given that back. */
  async reword(scope: Scope, id: string, edits: readonly TextEdit[], record: BridgeRecordV1): Promise<boolean> {
    try {
      for (const key of await this.large.keys(`${prefixOf(scope)}${id}/`)) {
        const text = rewordedAside(await this.large.get(key) ?? "", edits, record);
        return text !== null && await this.put(key, text);
      }
    } catch {
      // The store gives nothing back.
    }
    return false;
  }

  /** Those of a scope put under another too. One whose day came meanwhile is not there to be copied. */
  async copyInto(from: Scope, to: Scope, ids: readonly string[]): Promise<boolean> {
    try {
      for (const key of await this.large.keys(prefixOf(from))) {
        const text = ids.some((id) => key.startsWith(`${prefixOf(from)}${id}/`)) ? await this.large.get(key) : null;
        if (text === null) continue;
        if (!await this.put(prefixOf(to) + key.slice(prefixOf(from).length), text)) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async forget(scope: Scope, id: string): Promise<void> {
    try {
      for (const key of await this.large.keys(`${prefixOf(scope)}${id}/`)) await this.gone(key);
    } catch {
      // It stays until its day.
    }
  }

  /** The versions of every plan on this device that were promised until now, by the server's time, or until a day before. @param stays Whether the plan's own record says a later day of one. */
  async sweep(serverNow: number, stays: (prefix: string, id: string) => boolean): Promise<void> {
    try {
      for (const key of await this.large.keys(BRIDGE_KEYS)) {
        const [, prefix, id, day] = VERSION_KEY.exec(key) ?? [];
        if (prefix !== undefined && id !== undefined && Number(day) <= serverNow && !stays(prefix, id)) await this.gone(key);
      }
    } catch {
      // They go the next time.
    }
  }

  private async put(key: string, text: string): Promise<boolean> {
    try {
      await this.large.put(key, text);
      if (await this.large.get(key) !== text) return false;
    } catch {
      return false;
    }
    this.read.set(key, text);
    return true;
  }

  private async gone(key: string): Promise<void> {
    this.read.delete(key);
    try {
      await this.large.remove(key);
    } catch {
      // It stays until its day.
    }
  }
}

const textOf = (kept: Kept): string => JSON.stringify({ v: 1, ...kept });

/** What a key and its text are a version of; null for one without a record of the bridge's: nobody can say what that was made from. */
export function versionIn(key: string, text: string): VersionAside | null {
  const id = /\/bridge\/aside\/([^/]+)\//u.exec(key)?.[1];
  const kept = keptIn(text);
  if (id === undefined || kept === null || kept.record === null) return null;
  // Every note is listed: none is left out of a version that nobody sends.
  const copy = composeDocument(kept, []);
  return { id, record: kept.record, texts: copy.kind === "fault" ? [] : copy.texts };
}

/** The text of a version with other words in it and the record that goes with them; null for one that cannot be read. */
export function rewordedAside(text: string, edits: readonly TextEdit[], record: BridgeRecordV1): string | null {
  const kept = keptIn(text);
  if (kept === null || edits.length === 0) return kept === null ? null : textOf({ ...kept, record });
  const [room, event] = [kept.room === null ? null : rewordRoom(kept.room, edits), rewordEvent(kept.event, edits)];
  return room === null || (event === null && kept.event !== null) ? null : textOf({ ...kept, room, event, record });
}

function keptIn(text: string): Kept | null {
  const kept = parsed(text);
  if (!isFields(kept) || kept["v"] !== 1) return null;
  // A version from before an event went with a plan says nothing of one.
  const { room, groups, count, event = null, change } = kept;
  if (![room, groups, count, event, change].every((one) => one === null || typeof one === "string")) return null;
  const record = readOwnRecord(JSON.stringify(kept["record"] ?? null));
  return { room, groups, count, event, change, record: record.kind === "record" ? record.record : null } as Kept;
}
