import { useCallback, useState } from "react";
import { askStudio, studioPlanAddress } from "../../lib/studio-open.js";
import type { WhereItOpens } from "../../lib/studio-start.js";
import { LeadToStudio } from "./LeadToStudio.js";

/** Longer than where another planner is open to go on in: here there is none. */
const ANSWER_LIMIT_MS = 10_000;

/**
 * `/plan/` and a plan's six characters: the address to type on another device. Only Trades Hall Studio shows it, and
 * opens a plan by it, so it leads there. Where the site says that Studio is not open here, the address does what it did
 * before. Where nobody says so, this planner could only answer that there is no such plan, which isn't known.
 */
export function PlanByShortCode({ code, planner }: { readonly code: string; readonly planner: React.ReactElement }): React.ReactElement {
  const [isHere, setIsHere] = useState(false);
  const ask = useCallback(async (): Promise<WhereItOpens> => {
    const studio = await askStudio(ANSWER_LIMIT_MS);
    if (studio === "open") return { there: studioPlanAddress(code) };
    return studio === "closed" ? "here" : "unknown";
  }, [code]);
  const onHere = useCallback((): void => { setIsHere(true); }, []);
  if (isHere) return planner;
  return <LeadToStudio ask={ask} onHere={onHere} stuck="This plan hasn’t opened" working="Opening the plan…" />;
}
