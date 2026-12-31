import type { ProposalTemplate } from "@omnitwin/types";
import type { DeskProposal } from "../../../api/proposals.js";

// ---------------------------------------------------------------------------
// A proposal that "Write the proposal" on an enquiry has just opened here.
//
// One that the press made starts itself: the one template that fits the event
// best goes in, priced from today's list, and, where nobody had to be asked
// anything, it is saved as version 1 and the question to send it stands open.
// Nothing goes to the client: only a press that names them sends.
//
// This is where it stands, step by step, and what the desk says of each. A
// step is kept per person for the life of the page (proposal-memory.ts), so
// somebody who goes elsewhere meanwhile reads on their return how far it came.
// ---------------------------------------------------------------------------

/** What the press on the enquiry says of the proposal it opened. */
export interface ProposalArrival {
  readonly proposalId: string;
  /** Made by that press; false for one that the enquiry had already. */
  readonly made: boolean;
}

/** What came of a save: kept, not kept, or nobody can tell. */
export type SaveCame = "saved" | "not_saved" | "unsure";

export type StartStep =
  /** Opened from its enquiry, and not on screen yet. */
  | { readonly at: "arrived" }
  /** The enquiry had it already, or somebody has begun it since: it is as it was. */
  | { readonly at: "here" }
  /** The event, the templates and what a version would take are being read. */
  | { readonly at: "reading" }
  /** The one template that fits best is being priced. */
  | { readonly at: "starting"; readonly template: ProposalTemplate }
  | { readonly at: "saving"; readonly name: string; readonly away: boolean }
  /** `ask`: the question to send it is still to be opened. `priced`: what the price list changed for the day, in words. `notes`: what to know
   *  before it goes (look-first.ts). */
  | { readonly at: "saved"; readonly name: string; readonly version: number; readonly ask: boolean; readonly priced: readonly string[]; readonly notes: readonly string[] }
  /** Several fit equally well: the list is open, and the choice is the person's. */
  | { readonly at: "choose"; readonly templates: readonly ProposalTemplate[]; readonly said: string }
  /** None fits the event; `any` is whether the venue has a template at all. */
  | { readonly at: "none"; readonly any: boolean }
  /** The template is in, and something here is the person's to see to first. */
  | { readonly at: "yours"; readonly why: string | null }
  /** `unsure`: nobody can tell whether it saved. */
  | { readonly at: "unsaved"; readonly name: string; readonly unsure: boolean }
  | { readonly at: "unread"; readonly what: "event" | "templates" }
  | { readonly at: "unread"; readonly what: "prices"; readonly name: string }
  /** The person began to write before a template was in. */
  | { readonly at: "typed" }
  /** The person went elsewhere before a template was in. */
  | { readonly at: "left" };

/** Moves on from the step as it is when the move is made, never as it was when an answer was asked for. */
export type MoveStart = (next: (step: StartStep | null) => StartStep | null) => void;

/** The step as the proposal now reads: one that somebody else has begun meanwhile starts nothing, and what was said of an
 *  unsaved first version goes once there is one. The same object while it still holds. */
export function stepStands(step: StartStep, { status, currentVersion }: Pick<DeskProposal, "status" | "currentVersion">): StartStep | null {
  const begun = status !== "draft" || currentVersion > 0;
  if (step.at === "here" || !begun) return step;
  if (step.at === "arrived") return { at: "here" };
  if (status !== "draft") return null;
  if (step.at === "saving") return step;
  if (step.at === "saved") return currentVersion <= step.version ? step : null;
  return step.at === "reading" || step.at === "starting" || step.at === "unread" ? { at: "here" } : null;
}

/** The step once the person has taken the start into their own hands, by opening the templates: what would have happened by
 *  itself does not, and what is already kept stays said. */
export function stepTaken(step: StartStep): StartStep | null {
  return step.at === "here" || step.at === "saving" || step.at === "saved" || step.at === "unsaved" ? step : null;
}

/** The step once the person has gone elsewhere: what had not happened yet does not happen, and is said when they are back. */
export function stepLeft(step: StartStep): StartStep | null {
  switch (step.at) {
    case "arrived":
    case "reading":
    case "starting":
    case "unread":
      return { at: "left" };
    case "saving":
      return { ...step, away: true };
    case "saved":
      // Not said yet: it was saved as they left.
      return step.ask ? { ...step, ask: false } : null;
    default:
      return null;
  }
}

/** Whether something is still happening by itself. */
export function stepWorks(step: StartStep | null): boolean {
  return step !== null && stepSaid(step).works === true;
}

const COUNTED = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/** "Three templates fit this event. Choose one."; "fit this event best" where others in the list fit it less closely. */
export function chooseWords(best: number, fitting: number): string {
  return `${COUNTED[best] ?? String(best)} templates fit this event${fitting > best ? " best" : ""}. Choose one.`;
}

/** Where a step is said: under the proposal's name; beside the question to send it; in the composer; or in the list of templates. */
export type SaidWhere = "top" | "question" | "composer" | "list";

export interface StepSaid {
  readonly where: SaidWhere;
  readonly words: string;
  /** Work is under way. */
  readonly works?: true;
  /** It did not go as it should; `again` where another try is offered beside it. */
  readonly alarm?: true;
  readonly again?: true;
}

const UNREAD: Readonly<Record<"event" | "templates", string>> = {
  event: "The event's details could not be read, so no template was put in. Nothing has been saved.",
  templates: "The templates could not be read, so none was put in. Nothing has been saved.",
};

/** What the list charged for that day or month, said each by itself up to two: more would bury the question to send. */
function pricedWords(priced: readonly string[]): string {
  if (priced.length > 2) return `The price list changes ${String(priced.length)} of its prices for that day or month. `;
  return priced.map((words) => `${words} `).join("");
}

/** What the desk says of a step. */
export function stepSaid(step: StartStep): StepSaid {
  switch (step.at) {
    case "here":
      return { where: "top", words: "This enquiry already has a proposal. Here it is." };
    case "arrived":
    case "reading":
      return { where: "top", words: "Looking for the template that fits this event…", works: true };
    case "starting":
      return { where: "top", words: `Starting from ${step.template.name}…`, works: true };
    case "saving":
      return { where: "top", words: "Saving version 1…", works: true };
    case "saved":
      return { where: "question", words: `Started from ${step.name} and saved as version ${String(step.version)}. ${pricedWords(step.priced)}${step.notes.map((words) => `${words} `).join("")}Nothing has gone to the client.` };
    case "choose":
      return { where: "list", words: step.said };
    case "none":
      return { where: "composer", words: step.any ? "No template fits this event, so the proposal starts blank." : "The venue has no templates yet, so the proposal starts blank." };
    case "yours":
      return { where: "composer", words: step.why ?? "Version 1 is not saved yet: see to this, then press Save version 1." };
    case "unsaved":
      return {
        where: "top", alarm: true,
        words: `Started from ${step.name}, but ${step.unsure ? "we could not confirm whether version 1 saved" : "version 1 did not save"}. Nothing has gone to the client.`,
      };
    case "unread":
      return {
        where: "top", alarm: true, again: true,
        words: step.what === "prices" ? `The price list could not be read, so ${step.name} was not put in. Nothing has been saved.` : UNREAD[step.what],
      };
    case "typed":
      return { where: "composer", words: "You began to write, so no template was put in. Start from a template, above, does it." };
    case "left":
      return { where: "top", words: "You went elsewhere before a template was put in, so nothing has been written yet. Start from a template, below, does it." };
  }
}
