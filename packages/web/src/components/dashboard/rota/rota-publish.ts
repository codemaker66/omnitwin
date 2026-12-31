import type { RotaPublishResult, RotaWeek } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { rotaRefusalWords } from "../../../api/rota.js";
import { saveMayHaveLanded, settlesNothing } from "../../../lib/may-have-landed.js";
import type { PublishPlan } from "./rota-format.js";
import type { PanelMessage } from "./ShiftEditor.js";

// ---------------------------------------------------------------------------
// What became of a press of Publish. Publishing tells the people on a week, so
// a press whose answer was lost is never called one that did nothing: it is
// said to be unanswered, and kept, until the week read again shows whether its
// shifts are published. The server publishes the shifts named whole or not at
// all, and tells their people in the same step (services/rota.ts
// publishRotaWeek), so a shift that is published is one its people know of.
// ---------------------------------------------------------------------------

/** "Published 14 shifts. 9 people have been told in the app." */
export function publishedWords(result: RotaPublishResult): string {
  const shifts = `Published ${String(result.published)} ${result.published === 1 ? "shift" : "shifts"}.`;
  if (result.told === 0 && result.notTold === 0) return shifts;
  if (result.told === 0) return `${shifts} Nobody on them has an account, so let them know yourself.`;
  const told = `${String(result.told)} ${result.told === 1 ? "person has" : "people have"} been told in the app`;
  if (result.notTold === 0) return `${shifts} ${told}.`;
  return `${shifts} ${told}; tell the other ${String(result.notTold)} yourself.`;
}

/** What one press asked for, to be held against the week read after it. */
export interface PublishTry {
  /** The week it was pressed in, by its Monday. */
  readonly weekStart: string;
  readonly shiftIds: readonly string[];
  /** How many people on those shifts have an account, and how many have none. */
  readonly withAccount: number;
  readonly without: number;
}

export function publishTry(weekStart: string, plan: Pick<PublishPlan, "publishable" | "told" | "notTold">): PublishTry {
  return { weekStart, shiftIds: plan.publishable.map(({ id }) => id), withAccount: plan.told.length, without: plan.notTold.length };
}

const NOBODY_CAN_TELL = "No answer came, so nobody can tell whether the week was published. Look at how its shifts stand before you publish again.";
const EARLIER_UNHEARD = "The press before it had no answer, so that one may have gone through: look at how the shifts stand.";

export interface PublishFailure {
  readonly words: string;
  /** "unheard" while nobody can tell whether this press, or the one before it, went through. */
  readonly outcome: "refused" | "unheard";
}

/** `earlierUnheard`: the press before this one had no answer, and no week has been read since. */
export function publishFailure(error: unknown, earlierUnheard: boolean): PublishFailure {
  if (saveMayHaveLanded(error)) return { words: NOBODY_CAN_TELL, outcome: "unheard" };
  const changed = error instanceof ApiError && error.code === "WEEK_CHANGED";
  if (earlierUnheard && (changed || settlesNothing(error))) {
    const refused = changed ? "The week changed while you were looking at it, so this press published nothing." : "The week could not be published this time.";
    return { words: `${refused} ${EARLIER_UNHEARD}`, outcome: "unheard" };
  }
  // Any other refusal comes after the shifts were found to be drafts still, so it answers for the press before it too.
  return {
    words: changed
      ? "The week changed while you were looking at it, so this press published nothing. Look at how its shifts stand, then publish any that are still drafts."
      : rotaRefusalWords(error, "The week could not be published. Nothing has changed; try again."),
    outcome: "refused",
  };
}

/** What a week read again says of a press that nobody answered. */
export function settlePublish(tried: PublishTry, week: Pick<RotaWeek, "shifts">): PanelMessage {
  const count = tried.shiftIds.length;
  const one = count === 1;
  const found = tried.shiftIds.flatMap((id) => week.shifts.filter((shift) => shift.id === id));
  // One cancelled since was published first: a draft is removed, never cancelled.
  const published = found.filter((shift) => shift.publishedAt !== null).length;
  const named = one ? "the shift" : `the ${String(count)} shifts`;

  if (published === count) {
    const on = one ? "it" : "them";
    const told = tried.withAccount === 0
      ? tried.without === 0 ? "" : ` Nobody on ${on} has an account, so let them know yourself.`
      : tried.without > 0 ? ` Whoever on ${on} has an account has been told in the app; tell the others yourself.`
        : one ? " The person on it has been told in the app." : " The people on them have been told in the app.";
    return { tone: "settled", text: `The answer was lost, but the rota as it has just been read has ${named} published.${told}` };
  }
  if (found.length === count && published === 0) {
    return { tone: "alert", text: `No answer came, and ${named} ${one ? "is still a draft" : "are still drafts"} on the rota as it has just been read, so nobody has been told. Publish the week again.` };
  }
  if (one) return { tone: "alert", text: "No answer came, and the shift is not on this week's rota any more. Look for it before you publish again." };
  if (found.length === 0) return { tone: "alert", text: `No answer came, and none of ${named} is on this week's rota any more. Look for them before you publish again.` };
  return { tone: "alert", text: published === 0
    ? `No answer came, and the week has changed since: none of ${named} is published. Look at how they stand before you publish again.`
    : `No answer came, and the week has changed since: ${String(published)} of ${named} ${published === 1 ? "is" : "are"} published. Look at how the others stand before you publish again.` };
}
