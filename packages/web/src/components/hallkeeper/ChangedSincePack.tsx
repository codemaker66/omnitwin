import { useEffect, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { isSheetLineSource, madeFromPlanWords, type ChangeFeedItem, type LinesSinceApproved } from "@omnitwin/types";
import { getLinesSinceApproved } from "../../api/hallkeeper-summary.js";

// ---------------------------------------------------------------------------
// Where a line of the approved sheet was changed, beside what does not follow
// it: the way to the sheet from the change in the event's list, and what is
// said above the tasks of a handoff pack, which were made from the plan.
// ---------------------------------------------------------------------------

const OPEN_THE_SHEET = "Open the setup sheet";
const sheetAddress = (configId: string, eventId: string): string => `/hallkeeper/${configId}?eventId=${encodeURIComponent(eventId)}`;

/** From a changed line in the event's list to the sheet that has it. */
export function SetupSheetLink({ change, className }: { readonly change: ChangeFeedItem; readonly className: string }): ReactElement | null {
  if (change.configurationId === null || !isSheetLineSource(change.sourceId)) return null;
  return <Link className={className} to={sheetAddress(change.configurationId, change.eventId)}>{OPEN_THE_SHEET}</Link>;
}

/** How often the sheet is asked again while the page is in view. */
const ASK_AGAIN_MS = 60_000;

/** Said above a pack's tasks while a line of its sheet reads otherwise than it was approved. Nothing until that is known, and the last that was known where it cannot be read. */
export function ChangedSincePack({ configId, eventId, className, linkClassName }: {
  readonly configId: string;
  readonly eventId: string;
  readonly className: string;
  /** Gives the way to the sheet as well, where the page has none of its own. */
  readonly linkClassName?: string;
}): ReactElement | null {
  const [read, setRead] = useState<{ readonly of: string; readonly since: LinesSinceApproved | null } | null>(null);
  const of = `${configId}|${eventId}`;
  useEffect(() => {
    let reading: AbortController | null = null;
    const ask = (): void => {
      if (document.hidden) return;
      reading?.abort();
      const current = new AbortController();
      reading = current;
      void getLinesSinceApproved(configId, eventId, current.signal)
        .then((since) => { if (!current.signal.aborted) setRead({ of, since }); })
        .catch(() => undefined);
    };
    ask();
    const timer = window.setInterval(ask, ASK_AGAIN_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      reading?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [configId, eventId, of]);
  if (read === null || read.of !== of || read.since === null || read.since.lines === 0) return null;
  return <div className={className}>
    <p>{madeFromPlanWords(read.since, "the setup sheet")}</p>
    {linkClassName !== undefined && <Link className={linkClassName} to={sheetAddress(configId, eventId)}>{OPEN_THE_SHEET}</Link>}
  </div>;
}
