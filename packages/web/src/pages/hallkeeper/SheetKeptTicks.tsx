import { type ReactElement } from "react";
import { WaitingWorkLines, type WaitingAction, type WaitingLine } from "../../components/shared/WaitingWorkLines.js";
import { isForAnotherEvent, judgeKeptTick, tappedWhen, type ClearedSince, type KeptTicks, type NotedSince, type TickVerdict } from "../../lib/kept-ticks.js";
import {
  ANOTHER_VENUES_WORK, askToRemove, checkedWhen, doneWhen, elsewhereInVenue, isOldEnoughToRemove, keptBy, NOBODYS_NAME, NOT_REMOVED, REMOVED, REMOVE_IT,
  SEND_UNDER_MY_NAME,
} from "../../lib/kept-work.js";
import type { QueuedProgressOp } from "../../lib/progress-sync-queue.js";

// ---------------------------------------------------------------------------
// The sheet's ticks that wait on this device and do not go by themselves
//
// A colleague's (sent only while they are signed in), one with nobody's name,
// and this person's own: too old, or too close to somebody else's check, to be
// sent unasked, on a row that somebody has cleared since, or whose note was
// changed before they had read it, or made for an event that this sheet's
// checks count on no longer. Several of one kind are one line,
// and each is said on its row too (keptRowNotes), where a tap settles it.
// ---------------------------------------------------------------------------

interface Clock {
  readonly nowMs: number;
  readonly timeZone: string;
}

/** The sheet's checks, as the server holds them. */
export interface SharedChecks {
  /** When each was given, or null while they are not known. */
  readonly checkedAt: Readonly<Record<string, string>> | null;
  /** How many pieces each was given to, where it says. */
  readonly quantities: Readonly<Record<string, number>>;
  /** The event they are of, null for none; undefined while it is not known. */
  readonly place: string | null | undefined;
}

/** What the tablet will do with a colleague's change once they sign in here,
 *  by the judgement that will send it or not; null while the sheet's checks,
 *  which it is judged against, are not known. One for another event is always
 *  asked about. */
function verdictOn(op: QueuedProgressOp, { checkedAt, quantities, place }: SharedChecks, nowMs: number): TickVerdict | null {
  if (checkedAt === null) return null;
  return isForAnotherEvent(op, place) ? "ask" : judgeKeptTick(op, checkedAt[op.rowKey], nowMs, quantities[op.rowKey]);
}

/** "Elaine signs", or "they sign" of an account without a name. */
function signs(op: QueuedProgressOp): string {
  const name = op.authorName?.trim() ?? "";
  return name === "" ? "they sign" : `${name} signs`;
}

/** The same in words. A sign-in does not send every change: a check over
 *  twelve hours old, or for another event, is asked about, a clearing never
 *  undoes a later check, and a check never takes the place of a later one at
 *  another number. */
function whatBecomes(op: QueuedProgressOp, shared: SharedChecks, { nowMs, timeZone }: Clock): string {
  const name = op.authorName?.trim() ?? "";
  const verdict = verdictOn(op, shared, nowMs);
  if (verdict === null) return `It waits for ${name === "" ? "them" : name} to sign in here.`;
  if (verdict === "ask") {
    const itself = isForAnotherEvent(op, shared.place) ? `It was made ${FOR_ANOTHER_EVENT}, so it is not sent by itself` : "It is not sent by itself";
    return `${itself}: this sheet asks ${name === "" ? "them" : name} about it once they sign in here and open it.`;
  }
  const at = shared.checkedAt?.[op.rowKey];
  if (verdict === "overtaken" && at !== undefined) {
    const number = op.desiredChecked ? shared.quantities[op.rowKey] : undefined;
    return `It is not sent, because the row was ${checkedWhen(number, doneWhen(at, nowMs, timeZone))}, after ${number === undefined ? "it" : "the sheet it was made on was opened"}.`;
  }
  return `It is sent if ${signs(op)} in here within twelve hours of that; after that, this sheet asks first.`;
}

const byTime = (ops: readonly QueuedProgressOp[]): readonly QueuedProgressOp[] =>
  [...ops].sort((a, b) => tappedWhen(a).localeCompare(tappedWhen(b)));

/** Who cleared a row after it was checked here. */
const clearedBy = ({ by }: ClearedSince, nobody = "A colleague"): string => by ?? nobody;
const STAYS_CLEARED = "It stays cleared.";
const THEY_STAY_CLEARED = "They stay cleared.";
/** Who changed a row's note, where the check of it had not read that. */
const notedBy = ({ by }: NotedSince, nobody = "A colleague"): string => by ?? nobody;
const STAYS_OPEN = "It stays open.";
const THEY_STAY_OPEN = "They stay open.";
/** What a change that was not sent was made for. */
const FOR_ANOTHER_EVENT = "for an event that this sheet’s checks no longer count on";

/** What is said on each row a change waits for. */
export function keptRowNotes(kept: KeptTicks, shared: SharedChecks, { nowMs, timeZone }: Clock): ReadonlyMap<string, string> {
  const notes = new Map<string, string>();
  const when = (op: QueuedProgressOp): string => doneWhen(tappedWhen(op), nowMs, timeZone);
  const did = (op: QueuedProgressOp): string => (op.desiredChecked ? "checked this" : "cleared this check");
  for (const op of kept.nobodys) notes.set(op.rowKey, `Somebody ${did(op)} ${when(op)} on this device, and nobody’s name is with it. It is not sent by itself: tap the row if it is so.`);
  for (const op of kept.colleagues) notes.set(op.rowKey, `${keptBy(op)} ${did(op)} ${when(op)} on this device. ${whatBecomes(op, shared, { nowMs, timeZone })}`);
  for (const op of kept.asks) notes.set(op.rowKey, `You ${did(op)} ${when(op)}. ${sheetSays(op, shared, { nowMs, timeZone })} Tap the row if that is still right.`);
  for (const op of kept.strays) {
    const same = readsTheSame(op, shared, nowMs);
    notes.set(op.rowKey, `You ${did(op)} ${when(op)} ${FOR_ANOTHER_EVENT}, so it was not sent. ${same ? "The row reads the same here." : "Tap the row if that is right here too."}`);
  }
  for (const row of kept.cleared) notes.set(row.op.rowKey, `${clearedBy(row)} cleared this row ${doneWhen(row.at, nowMs, timeZone)}, after you checked it here ${when(row.op)}. Tap the row if it is set now.`);
  for (const row of kept.noted) notes.set(row.op.rowKey, `${notedBy(row)} changed this note ${doneWhen(row.at, nowMs, timeZone)}, and the sheet you checked it on ${when(row.op)} did not have that yet. Tap the row if it is set as the note says now.`);
  return notes;
}

/** Whether the row reads as a change made for another event says, so that there is nothing to save here. */
function readsTheSame(op: QueuedProgressOp, { checkedAt, quantities }: SharedChecks, nowMs: number): boolean {
  return judgeKeptTick(op, checkedAt?.[op.rowKey], nowMs, quantities[op.rowKey]) === "same";
}

/** What the sheet says of a row whose kept change is asked about. */
function sheetSays(op: QueuedProgressOp, { checkedAt, quantities }: SharedChecks, { nowMs, timeZone }: Clock): string {
  const at = checkedAt?.[op.rowKey];
  if (op.desiredChecked) {
    const number = quantities[op.rowKey];
    return at === undefined || number === undefined ? "The sheet does not have it." : `The sheet has it checked when it said ${String(number)}.`;
  }
  return at === undefined ? "The sheet still has it checked." : `The sheet has it checked ${doneWhen(at, nowMs, timeZone)}.`;
}

/** The button that takes a colleague's old changes off the tablet. */
function removeOld(old: number, all: number): string {
  if (old === all) return all === 1 ? REMOVE_IT : "Remove them";
  return old === 1 ? "Remove the one over a day old" : `Remove the ${String(old)} over a day old`;
}

export function SheetKeptTicks({ kept, shared, itemOf, clock, onSet, onRemove, onOpen }: {
  readonly kept: KeptTicks;
  readonly shared: SharedChecks;
  /** A row's item, as the sheet names it. */
  readonly itemOf: (rowKey: string) => string;
  readonly clock: Clock;
  /** Sets the row as the tick says, as a press made now by this person;
   *  resolves what is to be said when it could not. */
  readonly onSet: (op: QueuedProgressOp) => string | null;
  /** Takes the tick off the device; rejects when the device could not. */
  readonly onRemove: (op: QueuedProgressOp) => Promise<unknown>;
  readonly onOpen: (op: QueuedProgressOp) => void;
}): ReactElement {
  const { nowMs, timeZone } = clock;
  const at = (op: QueuedProgressOp): string => doneWhen(tappedWhen(op), nowMs, timeZone);
  const change = (op: QueuedProgressOp): string => `“${itemOf(op.rowKey)}” ${op.desiredChecked ? "checked" : "cleared"}`;
  const remove = (label: string, row: Parameters<typeof askToRemove>[0], ops: readonly QueuedProgressOp[]): WaitingAction => {
    const [only] = ops;
    return {
      label,
      ask: ops.length === 1 && only !== undefined
        ? askToRemove(row, `change to this sheet, ${change(only)} ${at(only)},`)
        : askToRemove(row, `${String(ops.length)} changes to this sheet (${ops.map(change).join(", ")})`, ops.length),
      ...(ops.length === 1 ? {} : { keep: "Keep them" }),
      onPress: () => Promise.all(ops.map(onRemove)).then(() => REMOVED, () => NOT_REMOVED),
    };
  };
  const set = (label: string, ops: readonly QueuedProgressOp[]): WaitingAction => ({
    label,
    onPress: () => Promise.resolve(ops.map(onSet).find((said) => said !== null) ?? null),
  });
  const lines: WaitingLine[] = [];

  const asks = byTime(kept.asks);
  const [ask] = asks;
  const lastAsk = asks[asks.length - 1];
  if (ask !== undefined && lastAsk !== undefined) lines.push(asks.length === 1 ? {
    key: "asks",
    item: `Your change, ${change(ask)},`,
    words: `You ${ask.desiredChecked ? "checked" : "cleared the check on"} “${itemOf(ask.rowKey)}” ${at(ask)}. ${sheetSays(ask, shared, clock)} ${ask.desiredChecked ? "Check" : "Clear"} it now if that is still right, or remove your change.`,
    actions: [set(ask.desiredChecked ? "Check it now" : "Clear it now", asks), remove(REMOVE_IT, "yours", asks)],
  } : {
    key: "asks",
    item: `Your ${String(asks.length)} changes`,
    name: `Your ${String(asks.length)} changes wait on this device`,
    words: `You made ${String(asks.length)} changes to this sheet on this device that it does not have, the last ${at(lastAsk)}. Each is marked on its row. Save them now if they are still right, or remove them.`,
    actions: [set("Save them now", asks), remove("Remove them", "yours", asks)],
  });

  const strays = byTime(kept.strays);
  const [stray] = strays;
  const lastStray = strays[strays.length - 1];
  if (stray !== undefined && lastStray !== undefined) {
    const same = readsTheSame(stray, shared, nowMs);
    lines.push(strays.length === 1 ? {
      key: "strays",
      item: `Your change, ${change(stray)},`,
      words: `You ${stray.desiredChecked ? "checked" : "cleared the check on"} “${itemOf(stray.rowKey)}” ${at(stray)} ${FOR_ANOTHER_EVENT}, so it was not sent. ${same
        ? "The row reads the same here, so there is nothing to save."
        : `${stray.desiredChecked ? "Check" : "Clear"} it now if that is right here too, or remove your change.`}`,
      actions: [...(same ? [] : [set(stray.desiredChecked ? "Check it now" : "Clear it now", strays)]), remove(REMOVE_IT, "yours", strays)],
    } : {
      key: "strays",
      item: `Your ${String(strays.length)} changes`,
      name: `Your ${String(strays.length)} changes for another event wait on this device`,
      words: `You made ${String(strays.length)} changes on this device ${FOR_ANOTHER_EVENT}, the last ${at(lastStray)}, so they were not sent. Each is marked on its row. Save them here if they are right here too, or remove them.`,
      actions: [set("Save them here", strays), remove("Remove them", "yours", strays)],
    });
  }

  const cleared = [...kept.cleared].sort((a, b) => a.at.localeCompare(b.at));
  const lastCleared = cleared[cleared.length - 1];
  if (lastCleared !== undefined) {
    const { op } = lastCleared;
    const when = doneWhen(lastCleared.at, nowMs, timeZone);
    const ops = cleared.map((row) => row.op);
    // It takes nothing from the room: the row stands cleared already, so it is not asked about.
    const leave = (label: string, said: string): WaitingAction => ({
      label, onPress: () => Promise.all(ops.map(onRemove)).then(() => said, () => NOT_REMOVED),
    });
    lines.push(cleared.length === 1 ? {
      key: "cleared",
      item: `Your check on “${itemOf(op.rowKey)}”`,
      words: `${clearedBy(lastCleared)} cleared “${itemOf(op.rowKey)}” ${when}, after you checked it here ${at(op)}, so your check is not on the sheet. Check it again if it is set now, or leave it cleared.`,
      actions: [set("Check it again", ops), leave("Leave it cleared", STAYS_CLEARED)],
    } : {
      key: "cleared",
      item: `Your ${String(cleared.length)} checks`,
      name: `Your ${String(cleared.length)} checks wait on this device`,
      words: `${String(cleared.length)} rows you checked here were cleared after it, the last by ${clearedBy(lastCleared, "a colleague")} ${when}, so your checks are not on the sheet. Each is marked on its row. Check them again if they are set now, or leave them cleared.`,
      actions: [set("Check them again", ops), leave("Leave them cleared", THEY_STAY_CLEARED)],
    });
  }

  const noted = [...kept.noted].sort((a, b) => a.at.localeCompare(b.at));
  const lastNoted = noted[noted.length - 1];
  if (lastNoted !== undefined) {
    const { op } = lastNoted;
    const when = doneWhen(lastNoted.at, nowMs, timeZone);
    const ops = noted.map((row) => row.op);
    // It takes nothing from the room: the row is open on the sheet already, so it is not asked about.
    const leave = (label: string, said: string): WaitingAction => ({
      label, onPress: () => Promise.all(ops.map(onRemove)).then(() => said, () => NOT_REMOVED),
    });
    lines.push(noted.length === 1 ? {
      key: "noted",
      item: `Your check on “${itemOf(op.rowKey)}”`,
      words: `${notedBy(lastNoted)} changed the note on “${itemOf(op.rowKey)}” ${when}, and the sheet you checked it on ${at(op)} did not have that yet, so your check is not on the sheet. Read the note, and check it again if it is set as it says, or leave it open.`,
      actions: [set("Check it again", ops), leave("Leave it open", STAYS_OPEN)],
    } : {
      key: "noted",
      item: `Your ${String(noted.length)} checks`,
      name: `Your ${String(noted.length)} checks wait on this device for their notes to be read`,
      words: `The notes on ${String(noted.length)} rows you checked here were changed, the last by ${notedBy(lastNoted, "a colleague")} ${when}, and your sheet did not have that yet, so your checks are not on the sheet. Each is marked on its row. Read the notes, and check them again if they are set as they say, or leave them open.`,
      actions: [set("Check them again", ops), leave("Leave them open", THEY_STAY_OPEN)],
    });
  }

  const people = new Map<string, QueuedProgressOp[]>();
  for (const op of byTime(kept.colleagues)) people.set(op.authorUserId ?? "", [...(people.get(op.authorUserId ?? "") ?? []), op]);
  for (const [person, ops] of people) {
    const last = ops[ops.length - 1];
    if (last === undefined) continue;
    const [name, by] = [keptBy(last), last.authorName ?? "a colleague"];
    const old = ops.filter((op) => isOldEnoughToRemove(tappedWhen(op), nowMs));
    // One that was overtaken is settled already: the row was checked since.
    const now = verdictOn(last, shared, nowMs) === "overtaken" ? "" : ` To have it on the sheet now, ${last.desiredChecked ? "check" : "clear"} it yourself.`;
    // Said of all of them only where the same becomes of all.
    const together = ops.every((op) => verdictOn(op, shared, nowMs) === "send")
      ? `Each is sent if ${signs(last)} in here within twelve hours of it; after that, this sheet asks first. Each is marked on its row;`
      : "Each is marked on its row, with what becomes of it;";
    lines.push({
      key: `colleague ${person}`,
      item: ops.length === 1 ? `${change(last)} by ${by}` : `${String(ops.length)} changes by ${by}`,
      ...(ops.length === 1 ? {} : { name: `${String(ops.length)} changes by ${by} wait on this device` }),
      words: ops.length === 1
        ? `${name} ${last.desiredChecked ? "checked" : "cleared the check on"} “${itemOf(last.rowKey)}” ${at(last)} on this device. ${whatBecomes(last, shared, clock)}${now}`
        : `${name} made ${String(ops.length)} changes to this sheet on this device, the last ${at(last)}. ${together} to have one on the sheet now, set that row yourself.`,
      actions: old.length === 0 ? [] : [remove(removeOld(old.length, ops.length), last, old)],
    });
  }

  const nobodys = byTime(kept.nobodys);
  const [one] = nobodys;
  const lastOne = nobodys[nobodys.length - 1];
  if (one !== undefined && lastOne !== undefined) lines.push(nobodys.length === 1 ? {
    key: "nobody",
    item: change(one),
    words: `${NOBODYS_NAME}: ${change(one)} ${at(one)}. Send it under your name if you know that it is so, or remove it.`,
    actions: [set(SEND_UNDER_MY_NAME, nobodys), remove(REMOVE_IT, one, nobodys)],
  } : {
    key: "nobody",
    item: `${String(nobodys.length)} changes with nobody’s name`,
    name: `${String(nobodys.length)} changes with nobody’s name wait on this device`,
    words: `Saved on this device, and nobody’s name is with them: ${String(nobodys.length)} changes to this sheet, the last ${at(lastOne)}. Each is marked on its row. Send them under your name if you know that they are so, or remove them.`,
    actions: [set("Send them under my name", nobodys), remove("Remove them", one, nobodys)],
  });

  const open = (op: QueuedProgressOp): WaitingAction => ({ label: "Open that sheet", onPress: () => { onOpen(op); return Promise.resolve(null); } });
  const [ownElsewhere] = kept.asksElsewhere;
  if (ownElsewhere !== undefined) lines.push({
    key: "asks elsewhere",
    item: "Your changes to another sheet",
    name: "Your changes to another sheet wait on this device",
    words: kept.asksElsewhere.length === 1
      ? "A change you made to another sheet waits on this device for your word: it is not sent by itself. Open that sheet to save it or remove it."
      : `${String(kept.asksElsewhere.length)} changes you made to other sheets wait on this device for your word: they are not sent by themselves. Open each sheet to save them or remove them.`,
    actions: [open(ownElsewhere)],
  });
  const [other] = kept.otherSheets;
  if (other !== undefined) lines.push({
    key: "other sheets", item: "Changes to another sheet", name: "Changes to another sheet wait on this device", words: elsewhereInVenue(kept.otherSheets.length, "sheets"), actions: [open(other)],
  });
  if (kept.anotherVenue) lines.push({ key: "another venue", item: "Work of another venue", words: ANOTHER_VENUES_WORK, actions: [] });
  return <WaitingWorkLines lines={lines} lineClassName="hk-notice" buttonClassName="hk-button" />;
}
