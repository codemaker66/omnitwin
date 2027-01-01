import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import { ChevronDown } from "lucide-react";
import type { EarlierPayTo as Earlier } from "@omnitwin/types";
import { getEarlierPayTo } from "../../../api/pay-to.js";
import { useLatestRequest } from "../../../hooks/use-latest-request.js";
import { READ_AGAIN_LIMIT_MS } from "../../../hooks/use-read-on-return.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { Account } from "./Account.js";
import { momentWithYear } from "./pay-to-form.js";

// ---------------------------------------------------------------------------
// What stood as the venue's bank details before the ones that stand now
// (T-NNN), for its administrators: from when to when, and who set them, so that
// "I paid into the account on your page" can be answered. They are read as
// somebody opens the list, and are gone from the page as it is closed.
// ---------------------------------------------------------------------------

export function EarlierPayTo({ venueId, revision }: {
  readonly venueId: string;
  /** The revision that stands: once it has moved on there is one more to read. */
  readonly revision: number;
}): ReactElement {
  const listId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState(false);
  const [load, setLoad] = useState<"loading" | "error" | Earlier>("loading");
  const reads = useLatestRequest();
  const read = useCallback((): void => {
    const isCurrent = reads.begin();
    setLoad("loading");
    const asked = getEarlierPayTo(venueId).then((earlier) => { if (isCurrent()) setLoad(earlier); }, () => { if (isCurrent()) setLoad("error"); });
    // An answer that comes after the limit is shown all the same.
    void answeredWithin(asked, READ_AGAIN_LIMIT_MS).then(({ answered }) => { if (!answered && isCurrent()) setLoad("error"); });
  }, [reads, venueId]);
  useEffect(() => {
    if (opened) read();
    else { reads.invalidate(); setLoad("loading"); }
  }, [opened, read, reads, revision]);
  return (
    <div className="pay-to__earlier">
      <button ref={toggleRef} type="button" className="venue-rule__quiet" aria-expanded={opened} aria-controls={listId} onClick={() => { setOpened((now) => !now); }}>
        Earlier bank details <ChevronDown aria-hidden="true" size={16} />
      </button>
      <div id={listId} hidden={!opened} data-testid="earlier-pay-to">
        {opened && load === "loading" && <ActivityStatus>Reading the earlier bank details…</ActivityStatus>}
        {opened && load === "error" && (
          <div className="venue-rule__failed">
            <p role="alert">The earlier bank details could not be read.</p>
            <button type="button" className="venue-rule__quiet" onClick={() => { toggleRef.current?.focus(); read(); }}>Try again</button>
          </div>
        )}
        {opened && typeof load === "object" && (
          <>
            {load.earlier.length === 0 ? <p>None stood before the ones above.</p> : (
              <ul>
                {load.earlier.map(({ revision: at, payTo, from, until, changedBy }) => (
                  <li key={at}>
                    <p>{payTo === null ? "No bank details" : <Account of={payTo} />}</p>
                    <p className="venue-rule__by">{`From ${momentWithYear(from)} until ${momentWithYear(until)}. ${payTo === null ? "Taken away" : "Saved"} by ${changedBy}.`}</p>
                  </li>
                ))}
              </ul>
            )}
            {load.more && <p className="venue-rule__by">Older ones are on record too, and not shown here.</p>}
          </>
        )}
      </div>
    </div>
  );
}
