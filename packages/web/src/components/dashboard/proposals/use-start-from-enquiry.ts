import { useEffect, useRef, useState } from "react";
import type { ProposalTemplate } from "@omnitwin/types";
import { listPricingRules, type PricingRule } from "../../../api/pricing.js";
import { listProposalTemplates } from "../../../api/proposal-templates.js";
import { chooseWords, type MoveStart, type StartStep } from "./start-from-enquiry.js";
import { bestFits, type TemplateEvent } from "./template-format.js";

interface StartGiven {
  readonly step: StartStep | null;
  readonly move: MoveStart;
  readonly venueId: string;
  /** The event as the composer goes by it; null until it is read. */
  readonly event: TemplateEvent | null;
  readonly eventUnread: boolean;
  /** Reads the event again. */
  readonly readEvent: () => void;
  /** What a first version would take has been checked and the venue's rooms are read, or neither can be. */
  readonly settled: boolean;
  /** The composer is as it opened, and nobody is typing in the proposal. Asked again at each step. */
  readonly untouched: () => boolean;
  /** The composer holds words of somebody's. */
  readonly written: boolean;
  /** Puts the template in, priced with this list. */
  readonly put: (template: ProposalTemplate, rules: readonly PricingRule[]) => void;
}

/**
 * Starts a proposal just made from its enquiry, a step at a time: the
 * templates and the event are read afresh, and where one template fits best
 * the price list is, and it goes in. Each answer is taken only while the
 * proposal is on screen and untouched, so the desk is never quicker than the
 * person: whoever has begun to write keeps what they wrote, and nothing more
 * happens by itself.
 */
export function useStartFromEnquiry(given: StartGiven): void {
  const { step, move, venueId, event, eventUnread, settled, untouched, written } = given;
  const now = useRef(given);
  useEffect(() => { now.current = given; });
  const at = step?.at ?? null;

  const [templates, setTemplates] = useState<readonly ProposalTemplate[] | null>(null);
  useEffect(() => {
    if (at !== "reading") return;
    let current = true;
    if (now.current.eventUnread) now.current.readEvent();
    listProposalTemplates(venueId).then(
      (read) => { if (current) setTemplates(read); },
      () => { if (current) move((before) => before?.at === "reading" ? { at: "unread", what: "templates" } : before); },
    );
    return () => {
      current = false;
      setTemplates(null);
    };
  }, [at, venueId, move]);

  // Words written meanwhile end it, whatever is still being read.
  useEffect(() => {
    if (written && (at === "reading" || at === "starting")) move(() => ({ at: "typed" }));
  }, [written, at, move]);

  useEffect(() => {
    if (at !== "reading" || written || templates === null) return;
    if (eventUnread) {
      move(() => ({ at: "unread", what: "event" }));
      return;
    }
    if (event === null || !settled) return;
    if (!untouched()) {
      move(() => ({ at: "typed" }));
      return;
    }
    const { best, fitting } = bestFits(templates, event);
    const [only] = best;
    move(() => only === undefined ? { at: "none", any: templates.length > 0 }
      : best.length > 1 ? { at: "choose", templates, said: chooseWords(best.length, fitting) } : { at: "starting", template: only });
  }, [at, written, eventUnread, templates, event, settled, untouched, move]);

  const template = step?.at === "starting" ? step.template : null;
  useEffect(() => {
    if (template === null) return;
    let current = true;
    listPricingRules(venueId).then(
      (rules) => {
        if (!current) return;
        if (now.current.untouched()) now.current.put(template, rules);
        else move(() => ({ at: "typed" }));
      },
      () => { if (current) move(() => ({ at: "unread", what: "prices", name: template.name })); },
    );
    return () => { current = false; };
  }, [template, venueId, move]);
}
