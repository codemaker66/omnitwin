import { TickCheckedSinceSchema, TickClearedSinceSchema, TickEventNotServedSchema, TickNoteChangedSinceSchema, tickStandsFor } from "@omnitwin/types";
import { correctedNowMs } from "./clock-offset.js";
import { answeredWithin, SEND_HOLDS_SYNC_MS } from "./device-answer.js";
import { eventOfPress, isForAnotherEvent, judgeKeptTick, tappedWhen, type TickVerdict, type WhyItStays } from "./kept-ticks.js";
import { isTheirs, keptBy } from "./kept-work.js";
import {
  ackProgressIf, inRowOrder, isStillQueued, leaveForItsSheet, progressQueueKey, queuedTick, resolveReplayDisposition, rowInTurn, type QueuedProgressOp, type ReplayResult,
} from "./progress-sync-queue.js";
import { landedIn, progressHeaders, progressUrl, type TakenTick } from "./sheet-progress.js";
import { addressesShown } from "./sheet-scope-memory.js";

export { tickName } from "./progress-sync-queue.js";

// ---------------------------------------------------------------------------
// sheet-tick-sender — how a setup sheet's ticks that wait on this device go
//
// They go from wherever their author is: an open setup sheet
// (pages/HallkeeperPage.tsx), the Day Board
// (pages/hallkeeper/lib/use-sheet-tick-sending.ts) and the question before
// sign-out (lib/send-kept-work.ts). All three send here, so a tick is judged,
// ordered and given up by one rule, and one page of this browser at a time
// sends a sheet's ticks.
//
// What the pages differ in is what they can say. A setup sheet names a tick
// that can never go, and asks about one that is old. The other two say nothing
// of single ticks: there such a tick stays in the queue as it was, for its own
// sheet, which tells its author.
// ---------------------------------------------------------------------------

/** The page a sheet's ticks are sent from. */
export interface SendingPage {
  /** The address that a tick queued before ticks carried an event goes by: the
   *  open sheet's. Such a tick is only ever given on that sheet. */
  readonly untaggedEventId: string | null;
  /** The server's answer to a read or a write, as its status; null when it gave none. */
  readonly heard?: (status: number | null) => void;
  /** A tick that does not go by itself, and stays in the queue. */
  readonly stays: (op: QueuedProgressOp, why: WhyItStays) => void;
  /** Sets a tick that can never go aside on the device, to be named to its
   *  author; it then leaves the queue. Rejects when the device could not keep
   *  it. Left out by a page that says nothing of single ticks. */
  readonly setAside?: (op: QueuedProgressOp, status: number, why: NeverSent) => Promise<void>;
  /** The server took a tick, and what it says of it. */
  readonly landed?: (op: QueuedProgressOp, taken: TakenTick) => void;
}

/** Why a tick was never sent, when it was not the server that refused it. */
export interface NeverSent {
  /** The row was checked at this time, after it was cleared here. */
  readonly checkedAt?: string;
  /** For a check: the other number the row was checked at then, after the
   *  sheet this one was made on was read. */
  readonly checkedAtNumber?: number;
  /** Who changed the row on this device after it, from another of the sheet's addresses. */
  readonly changedBy?: string;
}

/** What came of sending a sheet's ticks. */
export interface SentTicks {
  /** Whether a page that shows the sheet's checks has to read them again: the
   *  server took one, one was refused for good or is asked about, or one had
   *  gone from the device since it was listed. */
  readonly moved: boolean;
  /** Whether any left the device's queue. */
  readonly cleared: boolean;
}

/** The address a queued tick was made at: the event its sheet's link named, or
 *  none. A tick queued before ticks carried an event has none recorded; it was
 *  made on the sheet now open, so it is that sheet's. */
export function eventOf(op: QueuedProgressOp, sheetEventId: string | null): string | null {
  return op.eventId === undefined ? sheetEventId : op.eventId;
}

/** Why the server keeps a tick from the sheet for its author to settle, or
 *  null when its answer is none of those. */
export async function whyItStays(answer: Response): Promise<WhyItStays | null> {
  if (answer.status !== 409) return null;
  const said: unknown = await answer.json().catch(() => null);
  if (TickEventNotServedSchema.safeParse(said).success) return { why: "event" };
  if (TickCheckedSinceSchema.safeParse(said).success) return { why: "asked" };
  const noted = TickNoteChangedSinceSchema.safeParse(said);
  if (noted.success) return { why: "note", by: noted.data.details.changedBy, at: noted.data.details.changedAt };
  const cleared = TickClearedSinceSchema.safeParse(said);
  return cleared.success ? { why: "cleared", by: cleared.data.details.clearedBy, at: cleared.data.details.clearedAt } : null;
}

/** Who is told when a sheet's shared checks have moved by this tab's doing. */
const movedListeners = new Set<(configId: string) => void>();

/** Hears of every sheet whose shared checks this tab has moved: a waiting tick
 *  that landed, or a press the server took, whichever page sent it and though
 *  that page has been left since. Returns how to stop. */
export function onSheetChecksMoved(listener: (configId: string) => void): () => void {
  movedListeners.add(listener);
  return () => { movedListeners.delete(listener); };
}

export function tellSheetChecksMoved(configId: string): void {
  for (const listener of [...movedListeners]) listener(configId);
}

const LOCK_PREFIX = "venviewer:sheet-ticks:";

/**
 * Sends one sheet's ticks while no other page of this browser does: the Day
 * Board and the sheet can be open in two tabs, and the connection comes back to
 * both at once. The one that waits finds the ticks gone when its time comes.
 *
 * The wait has an end, as a send's has. A page put to sleep by the device can
 * hold its place for as long as it sleeps, and no tick waits for that: it is
 * then sent without the lock, as in a browser that has none, and the row's own
 * turn and the look-up before each send still hold in this tab.
 */
async function aloneWith(configId: string, send: () => Promise<void>): Promise<void> {
  // Typed as always present, but an older browser has no `locks`, or has it empty.
  const locks = typeof navigator === "undefined" ? undefined : (navigator.locks as LockManager | null | undefined);
  const begun: { send: Promise<void> | null } = { send: null };
  if (locks !== undefined && locks !== null) {
    const waiting = new AbortController();
    const bound = setTimeout(() => { waiting.abort(); }, SEND_HOLDS_SYNC_MS);
    try {
      await locks.request(`${LOCK_PREFIX}${configId}`, { signal: waiting.signal }, () => {
        clearTimeout(bound);
        begun.send = send();
        return begun.send;
      });
    } catch {
      // Not given in time, or refused, or the sending itself failed: settled below.
    } finally {
      clearTimeout(bound);
    }
  }
  await (begun.send ?? send());
}

/** The checks the server holds for one address, and where it keeps them: an
 *  event, null for none, or undefined from an API that does not say. */
interface ChecksRead {
  readonly checked: Readonly<Record<string, string>>;
  readonly quantities: Readonly<Record<string, number>>;
  readonly place: string | null | undefined;
}

interface SaidElsewhere {
  readonly words: readonly QueuedProgressOp[];
  readonly unsure: boolean;
}

/** Whether one tick was pressed after another. */
const saidAfter = (one: QueuedProgressOp, other: QueuedProgressOp): boolean => Date.parse(tappedWhen(one)) > Date.parse(tappedWhen(other));

/**
 * Sends one sheet's queued ticks. They are all of the person signed in, who is
 * asked for again before each.
 *
 * Reconciles them against the server. We fetch AUTHORITATIVE server state first
 * — never what a page shows, which already reflects the queued ticks and would
 * make every one look already applied, silently discarding the very edits we are
 * trying to save. Ticks the server already satisfies are cleared without a
 * network call; the rest are re-issued as idempotent set-state
 * (`checked: desiredChecked`), which converges on the user's intent regardless
 * of any change between the read and the write (no toggle TOCTOU). Ticks that
 * land, and those refused for good, leave the queue; network/5xx failures, and
 * a 401 (a session that has ended or a token that lapsed), stay queued for the
 * next try. Every request asks for its own token (progressHeaders), and goes
 * only while the person who made the tick is the one signed in. A tick the row
 * has moved on from, or that is too old to go unasked, is not sent
 * (lib/kept-ticks.ts). Each goes with the moment it was pressed, as a press on
 * an open sheet does: the server holds it against what the row was since.
 * And it goes only to the event it was pressed for: where the server keeps the
 * sheet's checks for another now, it is not sent.
 *
 * A sheet has more than one address: the layout's own, and one for each event.
 * With one event going ahead the server keeps two of them in one place, which
 * this device can only learn from its answers, so a row can wait here once at
 * each. Of the words on one row that belong in one place the newest is the one
 * that counts, wherever it was said: an older one is not sent, and leaves the
 * device once the newest has settled. Two addresses that are two places keep
 * their own.
 *
 * Never rejects. `rest` is null, or settles once the ticks whose answers took
 * too long to wait for have had theirs.
 */
export async function sendSheetTicks(
  configId: string, ops: readonly QueuedProgressOp[], page: SendingPage,
): Promise<SentTicks & { readonly rest: Promise<SentTicks> | null }> {
  const sent = { moved: false, cleared: false };
  // The server does not take this sheet's ticks from the person signed in
  // (403): every other tick of it would be refused the same, and a long
  // checklist would spend their whole allowance of requests, so the rest wait
  // for the next try unsent.
  const person = { refused: false };
  /** Asked afresh before each read and each tick: an answer in between may have refused them. */
  const personRefused = (): boolean => person.refused;
  // Turns that had no end in time: a tick whose send hangs, or whose row a
  // tap still holds. The sync goes on to the ticks behind them, which wait
  // for nobody, and each is settled by its own answer when that comes.
  const stillOut: Promise<void>[] = [];
  const goOnAfter = async (turn: Promise<void>): Promise<void> => {
    if (!(await answeredWithin(turn, SEND_HOLDS_SYNC_MS)).answered) stillOut.push(turn);
  };
  const clear = async (op: QueuedProgressOp): Promise<void> => {
    if (await ackProgressIf(op)) sent.cleared = true;
  };
  const leave = (op: QueuedProgressOp, why: WhyItStays): void => {
    leaveForItsSheet(op);
    page.stays(op, why);
  };
  // A tick that can never go, set aside on the device first, then cleared from
  // the queue: a page that dies in between leaves it in both, and the next sync
  // sets it aside again. Not kept aside, or on a page that cannot name it to
  // its author, it stays queued. Resolves whether it left the queue.
  const setAsideThenClear = async (op: QueuedProgressOp, status: number, why: NeverSent = {}): Promise<boolean> => {
    if (page.setAside === undefined) {
      leave(op, { why: "refused" });
      return false;
    }
    try {
      await page.setAside(op, status, why);
    } catch {
      return false;
    }
    await clear(op);
    return true;
  };

  /** What the server holds for one address, or why it did not say; null when it
   *  gave no answer. A reading that hangs is given up as a send is: this sync
   *  ends, and the next one asks again. */
  const readChecks = async (address: string | null): Promise<{ readonly status: number; readonly checks?: ChecksRead } | null> => {
    try {
      const asked = progressHeaders().then(async (headers) => {
        const answer = await fetch(progressUrl(configId, address), { headers, cache: "no-store" });
        const body = answer.ok ? (await answer.json()) as {
          data: { checked: Record<string, string>; quantities?: Record<string, number>; eventId?: string | null };
        } : null;
        return { status: answer.status, body };
      });
      const heard = await answeredWithin(asked, SEND_HOLDS_SYNC_MS);
      if (!heard.answered) return null;
      const { status, body } = heard.value;
      page.heard?.(status);
      return body === null ? { status } : {
        status, checks: { checked: body.data.checked, quantities: body.data.quantities ?? {}, place: body.data.eventId },
      };
    } catch {
      return null;
    }
  };

  const send = async (): Promise<void> => {
    // A tick is sent by the address of the sheet it was made on, as a tap
    // is, so each address's queued ticks are reconciled against what the
    // server holds for that address and replayed asking by it — including
    // ops queued on another of this layout's sheets. The server chooses
    // where each is kept when it takes it, so a tick queued before the
    // layout's events changed lands where a tap made now would.
    const byEvent = new Map<string, { readonly eventId: string | null; readonly ops: QueuedProgressOp[] }>();
    for (const op of ops) {
      const opEventId = eventOf(op, page.untaggedEventId);
      const group = byEvent.get(opEventId ?? "") ?? { eventId: opEventId, ops: [] };
      group.ops.push(op);
      byEvent.set(opEventId ?? "", group);
    }

    // Where the server keeps each address's checks, as it last said in this
    // sending: null for an address that it gave no answer for.
    const places = new Map<string, { readonly place: string | null | undefined } | null>();
    const placeOf = async (address: string | null): Promise<{ readonly place: string | null | undefined } | null> => {
      const known = places.get(address ?? "");
      if (known !== undefined) return known;
      const reading = await readChecks(address);
      const said = reading?.checks === undefined ? null : { place: reading.checks.place };
      places.set(address ?? "", said);
      return said;
    };
    const addresses = new Set([null, ...[...byEvent.values()].map((group) => group.eventId), ...addressesShown(configId)]);
    /** The words on a tick's row that wait at the sheet's other addresses and
     *  belong where the tick does. `unsure` when one waits at an address that
     *  the server gave no answer for. */
    const saidElsewhere = async (op: QueuedProgressOp, place: string | null | undefined): Promise<SaidElsewhere> => {
      const words: QueuedProgressOp[] = [];
      let unsure = false;
      if (place === undefined) return { words, unsure };
      const own = progressQueueKey(op.configId, op.rowKey, op.eventId);
      for (const address of addresses) {
        if (progressQueueKey(op.configId, op.rowKey, address) === own) continue;
        const word = await queuedTick(op.configId, op.rowKey, address);
        if (word === null) continue;
        const there = await placeOf(address);
        if (there === null) unsure = true;
        else if (there.place === place && !isForAnotherEvent(word, place)) words.push(word);
      }
      return { words, unsure };
    };
    /** A tick that the server holds leaves the device, after its author's older
     *  words on the row: while one of those may still go, the newest stays to
     *  be held against it. */
    const settle = async (op: QueuedProgressOp, { words, unsure }: SaidElsewhere): Promise<void> => {
      for (const word of words) {
        if (word.authorUserId === op.authorUserId && saidAfter(op, word) && await ackProgressIf(word)) {
          sent.cleared = true;
          sent.moved = true;
        }
      }
      if (!unsure) await clear(op);
    };

    for (const { eventId: scopeEventId, ops: queued } of byEvent.values()) {
      if (personRefused()) break;
      // A row with a write on its way, or waiting its turn, from a sheet open in
      // this tab or left since: what the server says of it now is not the last
      // word, so its tick is not taken as done but looked up in its turn.
      const moving = new Set(queued.filter((op) => rowInTurn(op.configId, op.rowKey)));
      // Authoritative server truth. If we can't read it, leave this
      // event's ops queued rather than guessing and dropping edits.
      const reading = await readChecks(scopeEventId);
      if (reading?.status === 404) {
        // The layout is gone (the server finds no such configuration,
        // whoever asks): none of its ticks can ever land. Each is refused
        // for good and named, as a refused write is, rather than left
        // waiting unseen for a read that will never come.
        for (const op of queued) {
          await goOnAfter(inRowOrder(op.configId, op.rowKey, async () => {
            if (!(await isStillQueued(op)) || !isTheirs(op)) return;
            if (await setAsideThenClear(op, 404)) sent.moved = true;
          }));
        }
        continue;
      }
      if (reading?.checks === undefined) continue;
      const { checked: checkedOnServer, quantities: quantitiesOnServer, place } = reading.checks;
      places.set(scopeEventId ?? "", { place });

      const judge = (op: QueuedProgressOp): TickVerdict =>
        judgeKeptTick(op, checkedOnServer[op.rowKey], correctedNowMs(), quantitiesOnServer[op.rowKey]);
      // A clearing is said to the server also where the row has no check: it is
      // kept there, and held against a check from before it that still waits on
      // somebody else's device.
      // But one that takes back a check that waited here alone is not: there is nothing to keep.
      const converged = queued.filter((op) => !moving.has(op)
        && (judge(op) === "nothing" || (op.desiredChecked && !isForAnotherEvent(op, place) && judge(op) === "same")));
      // The rows nobody is writing go first: a tap that hangs holds up only its own.
      const waits = queued.filter((op) => !converged.includes(op));
      const replay = [...waits.filter((op) => !moving.has(op)), ...waits.filter((op) => moving.has(op))];

      // Each queued tick takes its row's turn, behind any tap already
      // on its way, and is looked up again when the turn comes: a tap
      // made since the queue was listed has replaced or retired it, and
      // an older tick must be neither sent nor cleared in its place.

      // Server already satisfies these — safe to drop, no network.
      for (const op of converged) {
        await goOnAfter(inRowOrder(op.configId, op.rowKey, async () => {
          await settle(op, await saidElsewhere(op, place));
          // The row can have a check now that the sheet it was made on never showed.
          if (judge(op) === "nothing") sent.moved = true;
        }));
      }

      // Server still differs — replay each desired checked state.
      for (const op of replay) {
        if (personRefused()) break;
        await goOnAfter(inRowOrder(op.configId, op.rowKey, async () => {
          // Gone since the queue was listed: the sheet may still show it.
          if (!(await isStillQueued(op))) { sent.moved = true; return; }
          if (!isTheirs(op)) return;
          if (isForAnotherEvent(op, place)) {
            sent.moved = true;
            leave(op, { why: "event" });
            return;
          }
          const elsewhere = await saidElsewhere(op, place);
          // One that cannot be told apart from it now is asked of again next time.
          if (elsewhere.unsure) return;
          const later = elsewhere.words.filter((word) => saidAfter(word, op));
          // Its author's own later word: this one goes with it once that has settled.
          if (later.some((word) => word.authorUserId === op.authorUserId)) return;
          const changed = later.find((word) => word.desiredChecked !== op.desiredChecked);
          if (changed !== undefined) {
            if (await setAsideThenClear(op, 0, { changedBy: keptBy(changed) })) sent.moved = true;
            return;
          }
          const verdict = judge(op);
          // Its check can have landed since the reading: the next sync says.
          if (verdict === "nothing") return;
          if (verdict === "ask") {
            sent.moved = true;
            leave(op, { why: "asked" });
            return;
          }
          if (verdict === "overtaken") {
            if (await setAsideThenClear(op, 0, {
              checkedAt: checkedOnServer[op.rowKey], ...(op.desiredChecked ? { checkedAtNumber: quantitiesOnServer[op.rowKey] } : {}),
            })) sent.moved = true;
            return;
          }
          let result: ReplayResult;
          let stays: WhyItStays | null = null;
          let landed: TakenTick = { place: undefined };
          const forEvent = eventOfPress(op);
          try {
            const res = await fetch(progressUrl(op.configId, scopeEventId), {
              method: "PATCH", headers: await progressHeaders(),
              body: JSON.stringify({
                rowKey: op.rowKey, checked: op.desiredChecked, ...(op.quantity === undefined ? {} : { quantity: op.quantity }), pressedAt: tappedWhen(op),
                ...(forEvent === null ? {} : { forEvent }), ...(op.lineRead === undefined ? {} : { lineRead: op.lineRead }),
              }),
            });
            result = { ok: res.ok, status: res.status };
            stays = await whyItStays(res);
            if (res.ok) landed = await landedIn(res);
          } catch {
            result = { ok: false, status: null };
          }
          page.heard?.(result.status);
          if (result.status === 403) person.refused = true;
          if (stays !== null) {
            sent.moved = true;
            leave(op, stays);
            return;
          }
          if (resolveReplayDisposition(result) === "ack") {
            if (!result.ok) {
              // Refused for good. Where somebody else has signed in since it
              // went, it waits for its author.
              if (!isTheirs(op)) return;
              if (await setAsideThenClear(op, result.status ?? 0)) sent.moved = true;
              return;
            }
            // Cleared only while the row still holds this tick: a newer one
            // written over it while it was on its way is sent next.
            sent.moved = true;
            // A check given to another number after it stands instead: it stays, to be judged against that one.
            if (landed.stands !== undefined && op.quantity !== undefined && !tickStandsFor(landed.stands.quantity, op.quantity)) return;
            page.landed?.(op, landed);
            await settle(op, elsewhere);
          }
        }));
      }
    }
  };
  const settled = (): SentTicks => {
    if (sent.moved) tellSheetChecksMoved(configId);
    return { ...sent };
  };

  await aloneWith(configId, send).catch(() => undefined);
  return { ...settled(), rest: stillOut.length === 0 ? null : Promise.allSettled(stillOut).then(settled) };
}
