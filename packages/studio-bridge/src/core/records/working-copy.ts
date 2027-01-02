import type { DevicePort } from "../../ports/index.js";
import { deviceKey, type Scope } from "./scope.js";
import { Together, type Changes } from "./together.js";

// ---------------------------------------------------------------------------
// One person's working copy of one plan as this page has it: every record of
// Studio's under the plan's scope, and the bridge's own beside them.
//
// They are the device's until it will not keep a change, or gives nothing back
// any more. From then on all of them are this page's, as they stood at that
// moment and with the change, and they stay so while the page lives: another
// tab may have gone on with what the device holds, and the two are never mixed.
// ---------------------------------------------------------------------------

/** The names under a scope. Studio's records begin with "studio/"; these are the bridge's own. */
export const BASE = "bridge/base";
/** Another text each time the bridge has put other records under Studio. What a tab remembers for an undo belongs to the one it was made under. */
export const PLACED = "bridge/placed";
/** The day a record goes on, by the record's name. */
export const EXPIRES = "bridge/expires/";
export const STUDIO = "studio/";
/** What is known of the plan's guests beside Studio's own records of them (guests-record.ts). */
export const GUESTS = "bridge/guests";
/** What went of them without a person's doing: one of Studio's two, by its name, or under "guests" all of it, with the day it went. */
export const GONE = "bridge/gone/";
/** Another text each time names were taken out of them for somebody who asked, or after their day. No tab brings one back with what it remembers for an undo. */
export const TAKEN = "bridge/taken";
/** Where a change of several of them is written down first. */
export const JOURNAL = "bridge/journal";

/** What goes into the page's memory with the work. What the tabs say to each other stays the device's. */
const ofTheCopy = (name: string): boolean => name.startsWith(STUDIO) || [BASE, PLACED, GUESTS, TAKEN].includes(name) || [EXPIRES, GONE].some((its) => name.startsWith(its));

/** The working copies that are only in this page's memory, by their scope's id. */
export type PageMemory = Pick<Map<string, ReadonlyMap<string, string>>, "has" | "get" | "set">;

export const textsOf = (device: DevicePort, scope: Scope): Together => new Together(device, deviceKey(scope, "studio", "").slice(0, -STUDIO.length), JOURNAL);

export class WorkingCopy {
  private readonly device: Together;
  /** As the device last gave them. */
  private last: ReadonlyMap<string, string> = new Map();

  /** @param moved Called when the copy has become this page's, whoever was at it. */
  constructor(device: DevicePort, private readonly scope: Scope, private readonly memory: PageMemory, private readonly moved: () => void) {
    this.device = textsOf(device, scope);
  }

  get keptOn(): "device" | "tab" {
    return this.memory.has(this.scope.id) ? "tab" : "device";
  }

  /** Every text by its name. A device that gives nothing back has them from then on in this page only. */
  texts(): ReadonlyMap<string, string> {
    const inPage = this.memory.get(this.scope.id);
    if (inPage !== undefined) return inPage;
    try {
      this.last = new Map(this.device.names().filter(ofTheCopy).flatMap((name) => {
        const text = this.device.read(name);
        return text === null ? [] : [[name, text] as const];
      }));
      return this.last;
    } catch {
      return this.intoPage(this.last);
    }
  }

  read(name: string): string | null {
    return this.texts().get(name) ?? null;
  }

  /** The text of a change that nobody can read, while the copy is the device's. */
  unreadable(): string | null {
    if (this.keptOn === "tab") return null;
    try {
      return this.device.unreadable();
    } catch {
      return null;
    }
  }

  /** All of it on the device, and read back; or, where the page's memory will do, there with everything else; or "none", and nothing has changed. */
  change(changes: Changes, orInPage: boolean, afresh = false): "device" | "tab" | "none" {
    if (this.keptOn === "device") {
      if (this.device.change(changes, afresh)) {
        this.last = withChanges(this.last, changes);
        return "device";
      }
      if (!orInPage || (!afresh && this.unreadable() !== null)) return "none";
    } else if (!orInPage) return "none";
    this.intoPage(withChanges(this.texts(), changes));
    return "tab";
  }

  private intoPage(texts: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
    if (this.keptOn === "device") this.moved();
    this.memory.set(this.scope.id, texts);
    return texts;
  }
}

export function withChanges(texts: ReadonlyMap<string, string>, changes: Changes): ReadonlyMap<string, string> {
  const now = new Map(texts);
  for (const [name, text] of changes) if (text === null) now.delete(name); else now.set(name, text);
  return now;
}
