import type { DevicePort } from "../../ports/index.js";
import { outlivesAVersion, recordNamed } from "./names.js";
import { BRIDGE_KEYS, deviceKey, NOBODY, type Scope } from "./scope.js";

// ---------------------------------------------------------------------------
// What a tab remembers for itself: the rooms and the event to go back to, and
// two tickets. It is Studio's, never sent, and lasts for as long as the tab.
//
// It belongs to the records it was made under. When the bridge puts others in
// their place (another version, other ids, words that were taken out) going
// back would bring the old ones in again, so it goes. The tab may be gone just
// before that, or another tab may do it: so what is remembered is kept with
// the text the bridge changes each time, and is not there under another one.
//
// What is about no piece and nobody stays through all of that, and goes with the
// plan that is open, with the person, and with the tab.
// ---------------------------------------------------------------------------

export class Undo {
  /** Where the browser keeps nothing for a tab: it is this page's then. */
  private readonly inPage = new Map<string, string>();

  constructor(private readonly device: DevicePort) {}

  read(scope: Scope, name: string, placed: string | null): string | null {
    return outlivesAVersion(name) || this.get(placedKey(scope)) === placed ? this.get(deviceKey(scope, "studio", name)) : null;
  }

  names(scope: Scope, placed: string | null): readonly string[] {
    const prefix = deviceKey(scope, "studio", ""), isOfThese = this.get(placedKey(scope)) === placed;
    return this.keys(prefix).map((key) => key.slice(prefix.length)).filter((name) => outlivesAVersion(name) || (isOfThese && recordNamed(name)?.use === "undo")).sort();
  }

  write(scope: Scope, name: string, text: string | null, placed: string | null): void {
    if (this.get(placedKey(scope)) !== placed) {
      this.empty(scope);
      this.put(placedKey(scope), placed);
    }
    this.put(deviceKey(scope, "studio", name), text);
  }

  /** Whether the tab itself has it, so that it is there once the page is loaded anew. */
  isInTab(scope: Scope, name: string): boolean {
    return !this.inPage.has(deviceKey(scope, "studio", name));
  }

  empty(scope: Scope): void {
    const prefix = deviceKey(scope, "studio", "");
    this.sweep((key) => (key.startsWith(prefix) && !outlivesAVersion(key.slice(prefix.length))) || key === placedKey(scope));
  }

  /** Nothing is remembered past the page that made it of another plan's or somebody else's (contract 3.6), nor of records that others have taken the place of: words that were taken out may be in those. */
  onlyOf(scope: Scope, placed: string | null): void {
    if (this.get(placedKey(scope)) !== placed) this.empty(scope);
    this.sweep((key) => PLAN_KEY.test(key) && !key.startsWith(deviceKey(scope, "studio", "")) && key !== placedKey(scope));
  }

  onlyOfPerson(person: string | null): void {
    this.sweep((key) => PLAN_KEY.test(key) && !key.startsWith(`${BRIDGE_KEYS}${encodeURIComponent(person ?? NOBODY)}/`));
  }

  private sweep(goes: (key: string) => boolean): void {
    for (const key of this.keys(BRIDGE_KEYS)) if (goes(key)) this.put(key, null);
  }

  private get(key: string): string | null {
    const inPage = this.inPage.get(key);
    if (inPage !== undefined) return inPage;
    try {
      return this.device.get("tab", key);
    } catch {
      return null;
    }
  }

  private keys(prefix: string): readonly string[] {
    const inPage = [...this.inPage.keys()].filter((key) => key.startsWith(prefix));
    try {
      return [...new Set([...inPage, ...this.device.keys("tab", prefix)])];
    } catch {
      return inPage;
    }
  }

  private put(key: string, text: string | null): void {
    this.inPage.delete(key);
    try {
      if (text === null) this.device.remove("tab", key);
      else {
        this.device.set("tab", key, text);
        if (this.device.get("tab", key) !== text) this.inPage.set(key, text);
      }
    } catch {
      if (text !== null) this.inPage.set(key, text);
    }
  }
}

const placedKey = (scope: Scope): string => deviceKey(scope, "bridge", "placed");
/** A key of a plan's, and not one of the bridge's own for the whole tab. */
const PLAN_KEY = /^vv:bridge:1:.+\/(?:studio|bridge)\//u;
