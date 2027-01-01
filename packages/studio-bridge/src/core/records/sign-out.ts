import type { DevicePort } from "../../ports/index.js";
import { composeDocument } from "./compose.js";
import { hasDetails, remarksOf, staysOfEvent } from "./event.js";
import { CARDS, PEOPLE, sentGuests } from "./guests-record.js";
import { recordNamed } from "./names.js";
import { isEventHeld, ownRecordText, readOwnRecord } from "./own-record.js";
import { BRIDGE_KEYS } from "./scope.js";
import { Together, type Changes } from "./together.js";
import type { BridgeRecordV1 } from "./types.js";
import { BASE, GONE, GUESTS, JOURNAL, PLACED, STUDIO } from "./working-copy.js";

// ---------------------------------------------------------------------------
// The two calls for the web application's own sign-out (the interface, 5.3;
// row 62): what this device holds that is nowhere else, for its warning before
// the act, and what goes with the person. They are for a page with no plan
// open. A copy with nothing unsent in it is on the platform, so it goes. The
// rest is somebody's work, or only they can say what it is, and stays under
// their own name until they sign in here again.
// ---------------------------------------------------------------------------

export interface HeldOnDevice {
  readonly planId: string;
  /** "not-removed": the device would not take a copy away that has nothing unsent in it. */
  readonly why: "unsent-work" | "device-only-records" | "set-aside" | "unreadable" | "not-removed";
}

type Texts = ReadonlyMap<string, string>;
interface Copy { readonly planId: string; readonly texts: Together; readonly has: Texts; readonly changeCannotBeRead: boolean; /** What goes of guests whom the platform has as they are here: null where there are none such. */ readonly guests: Changes | null }

/** What this device holds for the person that is not on the platform, or that nobody here can read: a row for each plan and reason. Throws the device's error where it gives nothing back, because nobody can say then. */
export function heldForPerson(device: DevicePort, personId: string): readonly HeldOnDevice[] {
  return copiesOf(device, personId).flatMap(heldIn);
}

/**
 * The person has signed out here: every copy of theirs with nothing unsent in it goes, with the bridge's record of it,
 * and they are not taken to be here any more. `kept` is what `heldForPerson` said, and any copy the device kept against
 * that. Throws as `heldForPerson` does, with nothing removed.
 */
export function removeCleanCopiesOf(device: DevicePort, personId: string): { readonly removed: number; readonly kept: readonly HeldOnDevice[] } {
  let removed = 0;
  const kept: HeldOnDevice[] = [];
  for (const copy of copiesOf(device, personId)) {
    const { planId, texts, has } = copy;
    kept.push(...heldIn(copy));
    // Guests whom the platform has too go in any case, whatever else is still to be sent of the plan: others will sit at this computer.
    const isGone = isClean(copy), goes = new Map([...(isGone ? withoutPlan(has) : []), ...(copy.guests ?? [])]);
    if (goes.size === 0) continue;
    if (!texts.change(goes)) kept.push({ planId, why: "not-removed" });
    else if (isGone) removed += 1;
  }
  isHereNoMore(device, personId);
  return { removed, kept };
}

/** A library that says nothing would otherwise have the next person at this computer taken for them (3.5). */
function isHereNoMore(device: DevicePort, personId: string): void {
  try {
    const beyond = new Together(device, BRIDGE_KEYS, "journal");
    if (beyond.read("person") === personId) beyond.change(new Map([["person", null]]));
  } catch {
    // The device gives nothing back now, and so names nobody.
  }
}

function copiesOf(device: DevicePort, personId: string): readonly Copy[] {
  const theirs = `${BRIDGE_KEYS}${encodeURIComponent(personId)}/`;
  const scopes = new Set(device.keys("local", theirs).flatMap((key) => /^(.+?)\/(?:studio|bridge)\//u.exec(key.slice(theirs.length))?.[1] ?? []));
  return [...scopes].sort().map((scope) => {
    const texts = new Together(device, `${theirs}${scope}/`, JOURNAL);
    const names = texts.names(), readsGuests = names.includes(GUESTS);
    const has = new Map(names.flatMap((name) => {
      // What is only theirs is counted by its name: nothing of it is read. Names that are kept with the plan are looked at, to say whether they are on the platform too.
      const text = name === BASE || isOfThePlan(name) || (readsGuests && ([GUESTS, CARDS, PEOPLE].includes(name) || name.startsWith(GONE))) ? texts.read(name) : "";
      return text === null ? [] : [[name, text] as const];
    }));
    const changeCannotBeRead = texts.unreadable() !== null;
    return { planId: decodeURIComponent(scope.split("/").at(-1) ?? ""), texts, has, changeCannotBeRead, guests: changeCannotBeRead ? null : sentGuests(has) };
  });
}

const useOf = (name: string): string | null => (name.startsWith(STUDIO) ? recordNamed(name.slice(STUDIO.length))?.use ?? "unknown" : null);
const isOfThePlan = (name: string): boolean => useOf(name) === "plan" || useOf(name) === "marker";
const EVENT = `${STUDIO}event`;
/** Whether the record of the event holds something that is nowhere else. */
const hasOwnEvent = ({ has }: Pick<Copy, "has">, record: BridgeRecordV1 | null): boolean => staysOfEvent(has.get(EVENT) ?? null, isEventHeld(record)).length > 0;

/** The bridge's record, where the copy beside it can be told from the version it was made from. */
function readable({ has, changeCannotBeRead }: Copy): { readonly record: BridgeRecordV1 | null } | null {
  const bridge = readOwnRecord(has.get(BASE) ?? null);
  return changeCannotBeRead || bridge.kind === "unreadable" ? null : { record: bridge.kind === "record" ? bridge.record : null };
}

function stateOf(copy: Copy): "nothing" | "clean" | "unsent-work" | "unreadable" {
  const read = readable(copy);
  if (read === null) return "unreadable";
  const { record } = read;
  const { has } = copy;
  const room = has.get(`${STUDIO}room`) ?? null;
  // A save nobody has answered, and a choice that was not made, are the person's still to settle.
  const owed = record !== null && (record.unanswered.length > 0 || record.dropped.any || record.choice !== null || record.personDecides !== false);
  if (room === null) return owed ? "unsent-work" : (record?.base ?? null) === null && ![...has.keys()].some((name) => isOfThePlan(name) && name !== EVENT) ? "nothing" : "clean";
  const made = composeDocument({ room, groups: has.get(`${STUDIO}groups`) ?? null, count: has.get(`${STUDIO}count`) ?? null, event: has.get(EVENT) ?? null }, record?.base?.heldIds ?? [], isEventHeld(record));
  if (made.kind === "fault") return "unreadable";
  return !owed && made.kind === "document" && made.digest === record?.base?.digest ? "clean" : "unsent-work";
}

/** An event of theirs under a plan whose own they are not given is on no platform. Its copy stays whole, as one with unsent work does: only by the version beside it can anybody tell later whose event it is. */
const isClean = (copy: Copy): boolean => stateOf(copy) === "clean" && !(isEventHeld(readable(copy)?.record ?? null) && hasDetails(copy.has.get(EVENT) ?? null));

function heldIn(copy: Copy): readonly HeldOnDevice[] {
  const { planId, has } = copy;
  const state = stateOf(copy);
  const why: HeldOnDevice["why"][] = [];
  if (state === "unsent-work" || state === "unreadable") why.push(state);
  // Of guests whom the platform has too, only what stays here when they go.
  const goes = (name: string): boolean => copy.guests?.get(name) === null;
  if ([...has.keys()].some((name) => name.startsWith(STUDIO) && !isOfThePlan(name) && !goes(name)) || hasOwnEvent(copy, readable(copy)?.record ?? null)) why.push("device-only-records");
  if ((readable(copy)?.record?.setAside.length ?? 0) > 0) why.push("set-aside");
  return why.map((one) => ({ planId, why: one }));
}

/** Everything of the plan's, but for what somebody wrote down for themselves beside its event; and of the bridge's own only what names the versions set aside, which are found by it. */
function withoutPlan(has: Texts): Changes {
  const bridge = readOwnRecord(has.get(BASE) ?? null);
  const record = bridge.kind === "record" ? bridge.record : null;
  const left = record !== null && record.setAside.length > 0 ? ownRecordText({ ...record, base: null, fromNobody: null }) : null;
  return new Map([...[...has.keys()].filter(isOfThePlan).map((name) => [name, name === EVENT ? remarksOf(has.get(EVENT) ?? null) : null] as const), [BASE, left], [PLACED, null], ["bridge/told", null], ["bridge/asked", null]]);
}
