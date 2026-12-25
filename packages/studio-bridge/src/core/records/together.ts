import type { DevicePort } from "../../ports/index.js";
import { keepText } from "./own-record.js";
import { isFields, parsed } from "./studio-texts.js";

// ---------------------------------------------------------------------------
// Several texts on the device's lasting storage that change as one. A browser
// changes one key at a time, and the tab can be gone between two of them.
//
// So the whole change is written down first, under one key: from the moment
// the device has given that text back the change is made, and every reader
// reads through it. Then each key is brought up to it, and the text goes. If
// the page dies before the first moment nothing has changed; if it dies later
// everything has, whichever keys had been reached, and the next change brings
// the rest up to it. Nothing is ever put back, so there is no undoing that
// could fail. A single text needs none of this: a browser keeps it whole or
// leaves what was there.
// ---------------------------------------------------------------------------

/** Texts by name; null is a text that is not to be there. */
export type Changes = ReadonlyMap<string, string | null>;

export class Together {
  /** @param prefix What every key of these texts begins with. @param journal The name a change is written down under; it is none of the texts. */
  constructor(private readonly device: DevicePort, private readonly prefix: string, private readonly journal: string) {}

  /** The text as it stands. Throws as the device does. */
  read(name: string): string | null {
    const written = this.written()?.get(name);
    return written === undefined ? this.device.get("local", this.prefix + name) : written;
  }

  /** The names that have a text. Throws as the device does. */
  names(): readonly string[] {
    const names = new Set(this.device.keys("local", this.prefix).map((key) => key.slice(this.prefix.length)));
    for (const [name, text] of this.written() ?? []) if (text === null) names.delete(name); else names.add(name);
    names.delete(this.journal);
    return [...names].sort();
  }

  /** The text of a change that was written down and cannot be read, by a later version of this code or cut short: nobody can say what these texts are then. Throws as the device does. */
  unreadable(): string | null {
    const text = this.device.get("local", this.prefix + this.journal);
    return text !== null && changesIn(text) === null ? text : null;
  }

  /**
   * All of them, read back, or none: false when the device did not keep the change, and then every text is as it was.
   * After an unreadable change only one that is made `afresh` is taken, by a caller that brings every text there should
   * be. No device makes this throw.
   */
  change(changes: Changes, afresh = false): boolean {
    try {
      if (!afresh && this.unreadable() !== null) return false;
      const before = this.written();
      // What is to go is not read first: it may be no business of the bridge's what it says.
      const asked = [...changes].filter(([name, text]) => text === null || this.read(name) !== text);
      const [first] = asked;
      if (before === null && asked.length <= 1 && this.unreadable() === null) return first === undefined || this.one(...first);
      const all = new Map([...(before ?? []), ...asked]);
      if (!keepText(this.device, this.prefix + this.journal, JSON.stringify({ v: 1, texts: Object.fromEntries(all) }))) return false;
      // Every one is tried, whatever becomes of the one before it. While one is not as written the journal stays, and is read in its place.
      const reached = [...all].map((one) => this.one(...one));
      if (!reached.includes(false)) this.device.remove("local", this.prefix + this.journal);
      return [...changes].every(([name, text]) => this.read(name) === text);
    } catch {
      return false;
    }
  }

  private one(name: string, text: string | null): boolean {
    const key = this.prefix + name;
    if (text !== null) return keepText(this.device, key, text);
    try {
      this.device.remove("local", key);
      return this.device.get("local", key) === null;
    } catch {
      return false;
    }
  }

  private written(): Changes | null {
    const text = this.device.get("local", this.prefix + this.journal);
    return text === null ? null : changesIn(text);
  }
}

function changesIn(text: string): Changes | null {
  const journal = parsed(text);
  if (!isFields(journal) || journal["v"] !== 1 || !isFields(journal["texts"])) return null;
  const texts = Object.entries(journal["texts"]);
  return texts.every((one): one is [string, string | null] => one[1] === null || typeof one[1] === "string") ? new Map(texts) : null;
}
