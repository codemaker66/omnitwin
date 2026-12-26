import type { ReactElement } from "react";
import { describeObservationKind } from "@omnitwin/types";
import { RefusedWorkLines, type RefusedLine } from "../../components/shared/RefusedWorkLines.js";
import { WaitingWorkLines, type WaitingLine } from "../../components/shared/WaitingWorkLines.js";
import {
  askToRemove, doneWhen, isOldEnoughToRemove, keptBy, NAME_IS_WITH_IT, NOBODYS_NAME, NOT_REMOVED, NOT_TAKEN, REMOVED, REMOVE_IT, SEND_UNDER_MY_NAME, sentWhen,
} from "../../lib/kept-work.js";
import type { RefusedWork } from "../../lib/refused-work.js";
import type { QueuedFact, SlotObservationsApi } from "./lib/use-slot-observations.js";

// ---------------------------------------------------------------------------
// Facts about the rooms that stay on this device: a tap that waits under
// another name, or under nobody's (lib/kept-work.ts), and one of this person's
// that the server did not accept. Each is said in its own room's slot; one
// whose booking is not on the day shown is said on the board itself, since no
// slot of it is there to open.
// ---------------------------------------------------------------------------

/** A tap that waits here and is not the reader's: whose, what, when, and what
 *  they can do about it. Only this venue's taps come here, and whoever has its
 *  board open may read them. */
function waitingFactLine(fact: QueuedFact, observations: SlotObservationsApi, nowMs: number, timeZone: string): WaitingLine {
  const what = `“${describeObservationKind(fact.input.kind)}”`;
  const when = doneWhen(fact.input.observedAt, nowMs, timeZone);
  const remove = {
    label: REMOVE_IT,
    ask: askToRemove(fact, `${what}, recorded ${when},`),
    onPress: () => observations.removeWaiting(fact).then(() => REMOVED, () => NOT_REMOVED),
  };
  if (fact.authorUserId === undefined) {
    return {
      key: fact.queueKey,
      item: what,
      words: `${NOBODYS_NAME}: ${what}, recorded ${when}. Send it under your name if you know that it was so, or remove it.`,
      actions: [
        { label: SEND_UNDER_MY_NAME, onPress: () => observations.sendUnderMyName(fact).then((sent) => (sent ? NAME_IS_WITH_IT : NOT_TAKEN)) },
        remove,
      ],
    };
  }
  return {
    key: fact.queueKey,
    item: `${what} by ${fact.authorName ?? "a colleague"}`,
    words: `${keptBy(fact)} recorded ${what} ${when} on this device. ${sentWhen(fact)} To have it on the board now, record it yourself.`,
    actions: isOldEnoughToRemove(fact.input.observedAt, nowMs) ? [remove] : [],
  };
}

/** A fact the server refused for good, as its line names it. */
function refusedFactLine(row: RefusedWork<QueuedFact>, nowMs: number, timeZone: string): RefusedLine {
  const what = `“${describeObservationKind(row.work.input.kind)}”, seen ${doneWhen(row.work.input.observedAt, nowMs, timeZone)},`;
  return { key: row.key, item: what, notDone: "recorded", words: what.slice(0, -1) };
}

/** The kept facts whose booking `concerns` holds for. */
export function KeptFacts({ observations, concerns, nowMs, timeZone }: {
  readonly observations: SlotObservationsApi;
  readonly concerns: (bookingId: string) => boolean;
  readonly nowMs: number;
  readonly timeZone: string;
}): ReactElement {
  return (
    <>
      <WaitingWorkLines
        lines={observations.waiting.filter((fact) => concerns(fact.input.bookingId)).map((fact) => waitingFactLine(fact, observations, nowMs, timeZone))}
        lineClassName="dayboard-kept-fact"
        buttonClassName="dayboard-kept-button"
      />
      <RefusedWorkLines
        lines={observations.refused.filter((row) => concerns(row.work.input.bookingId)).map((row) => refusedFactLine(row, nowMs, timeZone))}
        onDiscard={observations.discardRefused}
        lineClassName="dayboard-kept-fact"
        buttonClassName="dayboard-kept-button"
      />
    </>
  );
}
