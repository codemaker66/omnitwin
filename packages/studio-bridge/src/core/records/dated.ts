import type { DevicePort } from "../../ports/index.js";
import { recordNamed } from "./names.js";
import { BRIDGE_KEYS } from "./scope.js";
import { Together, type Changes } from "./together.js";
import { EXPIRES, JOURNAL, STUDIO } from "./working-copy.js";

/** A record's day, whichever plan it is under. */
const DAY_KEY = /^(.+\/)bridge\/expires\/(.+)$/u;

/** The moment a record is to go, in milliseconds: never before the one that was asked for. No number is no day. */
export function dayText(expires: number | null): string | null {
  return expires === null || !Number.isFinite(expires) ? null : String(Math.max(0, Math.ceil(expires)));
}

const isDue = (day: string | null | undefined, now: number): boolean => typeof day === "string" && /^\d+$/u.test(day) && Number(day) <= now;
/** Only a record that never leaves the device can have a day. What a plan is sent from has none, however old it is, and neither has the bridge's own record of what was not sent. */
const mayGo = (name: string): boolean => recordNamed(name)?.use === "device-only";
const goes = (name: string): Changes => new Map([[STUDIO + name, null], [EXPIRES + name, null]]);

/**
 * Takes the records whose day has come off the device, under every plan and whoever's they are: by their names, and
 * without reading what they say (the interface, 4.4).
 */
export function sweepDated(device: DevicePort, now: number): void {
  try {
    for (const key of device.keys("local", BRIDGE_KEYS)) {
      const [, prefix, name] = DAY_KEY.exec(key) ?? [];
      if (prefix !== undefined && name !== undefined && mayGo(name) && isDue(device.get("local", key), now)) new Together(device, prefix, JOURNAL).change(goes(name));
    }
  } catch {
    // The device gives nothing back: they go the next time it does.
  }
}

/** The same of a working copy that only this page holds. */
export function dueIn(texts: ReadonlyMap<string, string>, now: number): Changes {
  return new Map([...texts].filter(([name, day]) => name.startsWith(EXPIRES) && mayGo(name.slice(EXPIRES.length)) && isDue(day, now)).flatMap(([name]) => [...goes(name.slice(EXPIRES.length))]));
}
