import { fromOf } from "../protocol/account.js";
import { VENUE } from "../protocol/server.js";
import { goneBy, toldThere } from "../protocol/sends.js";
import { Session, type Tab } from "../protocol/session.js";
import { numbersFrom, walked, type Walked } from "../protocol/walk.js";
import type { ModelTab } from "../protocol/records.js";
import { hand, heldHere, type Misfortune } from "./in-place.js";

// ---------------------------------------------------------------------------
// The machine's made-up sessions on devices that fail: at any write or read of
// a page's own, by a number of its own, a write is refused or taken and not
// kept, the browser refuses everything from there on, the page dies between
// two writes, or everything the browser keeps is cleared. Who did what, and
// what is right, stays with the machine's own session and judge.
// ---------------------------------------------------------------------------

export interface OnABadDevice extends Walked { readonly struck: ReadonlyMap<string, number> }

/** The session of one number, on a device that fails by the same number. */
export async function walkedOnABadDevice(seed: number, about: Parameters<typeof walked>[2] = {}): Promise<OnABadDevice> {
  const random = numbersFrom(seed * 7919 + 13);
  // How badly, from one session to the next: at one write in ten, or in a hundred.
  const often = [0.1, 0.03, 0.01][seed % 3] ?? 0.03;
  const struck = new Map<string, number>();
  const count = (what: string): void => { struck.set(what, (struck.get(what) ?? 0) + 1); };
  const refused = new Set<ModelTab>();
  /** The pages that somebody opens again, as they stood when that became so. */
  const again = new Map<Tab, number>();
  let session: Session | null = null;
  // Devices work while the session is set up, and again when everything does.
  const fails = (): boolean => session !== null && !session.answers;

  const [strikes, died] = [hand.strikes, hand.died];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- each is put back as it was, and called with its own session
  const { open, settle } = Session.prototype;
  hand.strikes = (tab, to) => {
    if (!fails()) return null;
    if (refused.has(tab)) return "refused";
    if (to === "read" || random() >= often) return null;
    const what: Misfortune = (["full", "dropped", "dropped", "dies", "dies", "refused"] as const)[Math.floor(random() * 6)] ?? "full";
    if (what === "refused") refused.add(tab);
    count(what);
    return what;
  };
  hand.died = (memory) => {
    const tab = session?.tabs.find((one) => one.memory === memory);
    if (session === null || tab === undefined) return;
    tab.close();
    // It died before the device had what the page had just been told.
    session.sends = toldThere(session.sends, tab.name, null, goneBy(undefined));
    again.set(tab, tab.life);
  };
  let clearing = false;
  const begins = (one: Session): void => { session = one; };
  Session.prototype.open = function (this: Session, ...asked) {
    begins(this);
    return open.apply(this, asked);
  };
  Session.prototype.settle = async function (this: Session) {
    await settle.call(this);
    if (clearing) return;
    // A device that refuses in the middle of a change can have it all the same: the page cannot know, but whoever opens the plan next finds it.
    for (const { whose, device, person } of this.tabs.filter((tab) => tab.memory.memory !== null)) {
      const mine = this.meant.find(({ from }) => from === whose);
      // Also in the place of work that they had asked to see another version instead of, where nothing came of it: it was changed on.
      if (mine === undefined || heldHere(this.deviceAt(device), null, person, VENUE.id, mine.planId).copy !== mine.room) continue;
      this.meant = this.meant.map((one) => {
        if (one === mine) return { ...one, over: mine.room };
        return one.from === fromOf(device, person) && one.planId === mine.planId && (!one.mayBeAside || one.room === mine.over) ? { ...one, room: mine.room } : one;
      });
    }
    // Whoever loses a page opens it again, and so does whoever reads that this device's records are gone: with the page before them, and not while it sleeps.
    const awake = (): readonly [Tab, number] | undefined => [...again].find(([{ asleep }]) => !asleep);
    for (let next = awake(); next !== undefined; next = awake()) {
      const [tab, life] = next;
      again.delete(tab);
      if (tab.life !== life) continue;
      tab.close();
      tab.visible = true;
      tab.start();
      await settle.call(this);
    }
    if (!fails() || random() >= often / 10) return;
    clearing = true;
    count("cleared");
    const device = Math.floor(random() * this.devices.length);
    await this.clear(device);
    // Nothing here knows of a save that it sent before, and what nothing holds any more is lost.
    this.wire = this.wire.map((one) => (one.tab.device === device ? { ...one, from: `${one.from}, only in what was cleared` } : one));
    this.meant = this.meant.filter((one) => one.device !== device || one.from.includes(", only in "));
    for (const tab of this.tabsAt(device)) if (tab.memory.memory === null && !tab.closed) again.set(tab, tab.life);
    clearing = false;
  };
  try {
    return { ...await walked(seed, undefined, about), struck };
  } finally {
    [hand.strikes, hand.died] = [strikes, died];
    Object.assign(Session.prototype, { open, settle });
  }
}
