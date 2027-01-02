import type { DevicePort } from "../../ports/index.js";
import { GUEST_RECORDS, holdsGuests, recordNamed } from "./names.js";
import { BRIDGE_KEYS } from "./scope.js";
import { Together, type Changes } from "./together.js";
import { EXPIRES, GONE, GUESTS, JOURNAL, STUDIO, TAKEN } from "./working-copy.js";

/** A record's day, whichever plan it is under. */
const DAY_KEY = /^(.+\/)bridge\/expires\/(.+)$/u;

/** The moment a record is to go, in milliseconds: never before the one that was asked for. No number is no day. */
export function dayText(expires: number | null): string | null {
  return expires === null || !Number.isFinite(expires) ? null : String(Math.max(0, Math.ceil(expires)));
}

const isDue = (day: string | null | undefined, now: number): boolean => typeof day === "string" && /^\d+$/u.test(day) && Number(day) <= now;
/** Only a record that never leaves the device can have a day. What a plan is sent from has none, however old it is, and neither has the bridge's own record of what was not sent. */
const mayGo = (name: string): boolean => name === "guests" || recordNamed(name)?.use === "device-only";
/** What goes with a record, whose day was `day`, and what is left to say so. Guests who are kept with the plan have one day of its own for everything that names them. Where Studio's own for one record is earlier, that one goes, and nobody is to take it that a person took the names out. */
function goes(name: string, day: string | null, isKept: (name: string) => boolean): Changes {
  const all = (names: readonly string[]): Changes => new Map(names.flatMap((one) => [[STUDIO + one, null] as const, [EXPIRES + one, null] as const]));
  if (name === "guests") return new Map([...all(GUEST_RECORDS), [GUESTS, null], [TAKEN, null], [`${EXPIRES}guests`, null], [`${GONE}cards`, null], [`${GONE}people`, null], [`${GONE}guests`, new Date(Number(day)).toISOString().slice(0, 10)]]);
  return new Map([...all([name]), ...(holdsGuests(name) && isKept(GUESTS) ? [[GONE + name, "1"] as const] : [])]);
}

/**
 * Takes the records whose day has come off the device, under every plan and whoever's they are: by their names, and
 * without reading what they say (the interface, 4.4).
 */
export function sweepDated(device: DevicePort, now: number): void {
  try {
    for (const key of device.keys("local", BRIDGE_KEYS)) {
      const [, prefix, name] = DAY_KEY.exec(key) ?? [];
      if (prefix === undefined || name === undefined || !mayGo(name)) continue;
      const day = device.get("local", key);
      if (isDue(day, now)) new Together(device, prefix, JOURNAL).change(goes(name, day, (one) => device.get("local", prefix + one) !== null));
    }
  } catch {
    // The device gives nothing back: they go the next time it does.
  }
}

/** The same of a working copy that only this page holds. */
export function dueIn(texts: ReadonlyMap<string, string>, now: number): Changes {
  const due = [...texts].flatMap(([key, day]) => (key.startsWith(EXPIRES) && mayGo(key.slice(EXPIRES.length)) && isDue(day, now) ? [[key.slice(EXPIRES.length), day] as const] : []));
  // The day of all of them is the one that is told of.
  return new Map(due.sort(([one], [other]) => Number(one === "guests") - Number(other === "guests")).flatMap(([name, day]) => [...goes(name, day, (one) => texts.has(one))]));
}
