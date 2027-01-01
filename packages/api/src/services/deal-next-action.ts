import { addRotaDays, resolveRotaTimeZone, rotaInstant, rotaLocalDate, type OpportunityStage } from "@omnitwin/types";

/** What is owed on a deal when it arrives at a stage and nobody has said
 *  otherwise. One wording, whether a booker moved it or a proposal did. */
export function nextActionForStage(stage: OpportunityStage): string {
  switch (stage) {
    case "new":
      return "Qualify the enquiry and confirm the client, date, room, and rough guest count.";
    case "qualified":
      return "Prepare a proposal draft with planning-grade assumptions for review.";
    case "proposal_drafting":
      return "Save a proposal version and prepare the client share link.";
    case "proposal_sent":
      return "Wait for the client response and log any requested changes.";
    case "negotiation":
      return "Resolve quote or package changes before confirming the opportunity.";
    case "won":
      return "Prepare the handoff path after proposal acceptance.";
    case "lost":
      return "Record the reason and archive when follow-up is complete.";
    case "archived":
      return "No next action.";
  }
}

/** When a new deal's first step is due: noon on the day after the venue's today, on the venue's own clock. */
export function tomorrowAtNoon(nowMs: number, timeZone: string | null | undefined): Date {
  const zone = resolveRotaTimeZone(timeZone);
  return new Date(rotaInstant(addRotaDays(rotaLocalDate(nowMs, zone), 1), 12 * 60, zone));
}

/** The longest title a follow-up task holds (follow_up_tasks.title). */
const FOLLOW_UP_TITLE_LIMIT = 200;

/** A deal's next step as the title of its first follow-up. The step may run to
 *  500 characters and a follow-up's title to 200: a longer one is cut at a
 *  word and marked as cut, the deal keeping every word of it. */
export function followUpTitle(nextAction: string): string {
  if (nextAction.length <= FOLLOW_UP_TITLE_LIMIT) return nextAction;
  const cut = nextAction.slice(0, FOLLOW_UP_TITLE_LIMIT - 1);
  const word = cut.lastIndexOf(" ");
  const kept = word > FOLLOW_UP_TITLE_LIMIT / 2 ? cut.slice(0, word) : cut.replace(/[\uD800-\uDBFF]$/u, "");
  return `${kept.trimEnd()}…`;
}
