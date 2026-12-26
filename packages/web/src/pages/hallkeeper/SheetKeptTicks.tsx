import { type ReactElement } from "react";
import { WaitingWorkLines, type WaitingAction, type WaitingLine } from "../../components/shared/WaitingWorkLines.js";
import { judgeKeptTick, tappedWhen, type KeptTicks, type TickVerdict } from "../../lib/kept-ticks.js";
import {
  ANOTHER_VENUES_WORK, askToRemove, doneWhen, elsewhereInVenue, isOldEnoughToRemove, keptBy, NOBODYS_NAME, NOT_REMOVED, REMOVED, REMOVE_IT,
  SEND_UNDER_MY_NAME,
} from "../../lib/kept-work.js";
import type { QueuedProgressOp } from "../../lib/progress-sync-queue.js";

// ---------------------------------------------------------------------------
// The sheet's ticks that wait on this device and do not go by themselves
//
// A colleague's (sent only while they are signed in), one with nobody's name,
// and this person's own that is too old, or too close to somebody else's
// check, to be sent unasked. Several of one kind are one line, and each is
// said on its row too (keptRowNotes), where a tap settles it.
// ---------------------------------------------------------------------------

interface Clock {
  readonly nowMs: number;
  readonly timeZone: string;
}

/** The server's checks of the sheet, or null while they are not known. */
type Checks = Readonly<Record<string, string>> | null;

/** What the tablet will do with a colleague's change once they sign in here,
 *  by the judgement that will send it or not; null while the sheet's checks,
 *  which it is judged against, are not known. */
function verdictOn(op: QueuedProgressOp, checkedAt: Checks, nowMs: number): TickVerdict | null {
  return checkedAt === null ? null : judgeKeptTick(op, checkedAt[op.rowKey], nowMs);
}

/** "Elaine signs", or "they sign" of an account without a name. */
function signs(op: QueuedProgressOp): string {
  const name = op.authorName?.trim() ?? "";
  return name === "" ? "they sign" : `${name} signs`;
}

/** The same in words. A sign-in does not send every change: a check over
 *  twelve hours old is asked about, and a clearing never undoes a later check. */
function whatBecomes(op: QueuedProgressOp, checkedAt: Checks, { nowMs, timeZone }: Clock): string {
  const name = op.authorName?.trim() ?? "";
  const verdict = verdictOn(op, checkedAt, nowMs);
  if (verdict === null) return `It waits for ${name === "" ? "them" : name} to sign in here.`;
  if (verdict === "ask") return `It is not sent by itself: this sheet asks ${name === "" ? "them" : name} about it once they sign in here and open it.`;
  const at = checkedAt?.[op.rowKey];
  if (verdict === "overtaken" && at !== undefined) return `It is not sent, because the row was checked ${doneWhen(at, nowMs, timeZone)}, after it.`;
  return `It is sent if ${signs(op)} in here within twelve hours of that; after that, this sheet asks first.`;
}

const byTime = (ops: readonly QueuedProgressOp[]): readonly QueuedProgressOp[] =>
  [...ops].sort((a, b) => tappedWhen(a).localeCompare(tappedWhen(b)));

/** What is said on each row a change waits for. */
export function keptRowNotes(kept: KeptTicks, checkedAt: Checks, { nowMs, timeZone }: Clock): ReadonlyMap<string, string> {
  const notes = new Map<string, string>();
  const when = (op: QueuedProgressOp): string => doneWhen(tappedWhen(op), nowMs, timeZone);
  const did = (op: QueuedProgressOp): string => (op.desiredChecked ? "checked this" : "cleared this check");
  for (const op of kept.nobodys) notes.set(op.rowKey, `Somebody ${did(op)} ${when(op)} on this device, and nobody’s name is with it. It is not sent by itself: tap the row if it is so.`);
  for (const op of kept.colleagues) notes.set(op.rowKey, `${keptBy(op)} ${did(op)} ${when(op)} on this device. ${whatBecomes(op, checkedAt, { nowMs, timeZone })}`);
  for (const op of kept.asks) notes.set(op.rowKey, `You ${did(op)} ${when(op)}. ${sheetSays(op, checkedAt, { nowMs, timeZone })} Tap the row if that is still right.`);
  return notes;
}

/** What the sheet says of a row whose kept change is asked about. */
function sheetSays(op: QueuedProgressOp, checkedAt: Checks, { nowMs, timeZone }: Clock): string {
  if (op.desiredChecked) return "The sheet does not have it.";
  const at = checkedAt?.[op.rowKey];
  return at === undefined ? "The sheet still has it checked." : `The sheet has it checked ${doneWhen(at, nowMs, timeZone)}.`;
}

/** The button that takes a colleague's old changes off the tablet. */
function removeOld(old: number, all: number): string {
  if (old === all) return all === 1 ? REMOVE_IT : "Remove them";
  return old === 1 ? "Remove the one over a day old" : `Remove the ${String(old)} over a day old`;
}

export function SheetKeptTicks({ kept, checkedAt, itemOf, clock, onSet, onRemove, onOpen }: {
  readonly kept: KeptTicks;
  readonly checkedAt: Checks;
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
    words: `You ${ask.desiredChecked ? "checked" : "cleared the check on"} “${itemOf(ask.rowKey)}” ${at(ask)}. ${sheetSays(ask, checkedAt, clock)} ${ask.desiredChecked ? "Check" : "Clear"} it now if that is still right, or remove your change.`,
    actions: [set(ask.desiredChecked ? "Check it now" : "Clear it now", asks), remove(REMOVE_IT, "yours", asks)],
  } : {
    key: "asks",
    item: `Your ${String(asks.length)} changes`,
    name: `Your ${String(asks.length)} changes wait on this device`,
    words: `You made ${String(asks.length)} changes to this sheet on this device that it does not have, the last ${at(lastAsk)}. Each is marked on its row. Save them now if they are still right, or remove them.`,
    actions: [set("Save them now", asks), remove("Remove them", "yours", asks)],
  });

  const people = new Map<string, QueuedProgressOp[]>();
  for (const op of byTime(kept.colleagues)) people.set(op.authorUserId ?? "", [...(people.get(op.authorUserId ?? "") ?? []), op]);
  for (const [person, ops] of people) {
    const last = ops[ops.length - 1];
    if (last === undefined) continue;
    const [name, by] = [keptBy(last), last.authorName ?? "a colleague"];
    const old = ops.filter((op) => isOldEnoughToRemove(tappedWhen(op), nowMs));
    // One that was overtaken is settled already: the row was checked since.
    const now = verdictOn(last, checkedAt, nowMs) === "overtaken" ? "" : ` To have it on the sheet now, ${last.desiredChecked ? "check" : "clear"} it yourself.`;
    // Said of all of them only where the same becomes of all.
    const together = ops.every((op) => verdictOn(op, checkedAt, nowMs) === "send")
      ? `Each is sent if ${signs(last)} in here within twelve hours of it; after that, this sheet asks first. Each is marked on its row;`
      : "Each is marked on its row, with what becomes of it;";
    lines.push({
      key: `colleague ${person}`,
      item: ops.length === 1 ? `${change(last)} by ${by}` : `${String(ops.length)} changes by ${by}`,
      ...(ops.length === 1 ? {} : { name: `${String(ops.length)} changes by ${by} wait on this device` }),
      words: ops.length === 1
        ? `${name} ${last.desiredChecked ? "checked" : "cleared the check on"} “${itemOf(last.rowKey)}” ${at(last)} on this device. ${whatBecomes(last, checkedAt, clock)}${now}`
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
