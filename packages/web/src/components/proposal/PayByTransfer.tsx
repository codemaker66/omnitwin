import { useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { PAY_TO_FIELDS, sortCodeWords, type ClientPayTo } from "@omnitwin/types";
import { useSecondTap } from "../hallkeeper/second-tap.js";
import { AccountDigits } from "../shared/AccountDigits.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { venueLongDate } from "./proposal-document-format.js";

// ---------------------------------------------------------------------------
// Where the client pays by bank transfer, beside what is due (T-NNN). Money
// sent to a wrong account cannot be fetched back, so the details are only ever
// those of the last reading that came: once one that somebody waited for fails,
// or the page's own have had no answer for five minutes, or nobody has been at
// the page for ten, they are gone from it until they have been read again.
//
// What Copy takes is what is shown, and no number that is being read again:
// while a reading is under way, as somebody comes back to the page, Copy waits.
// Where the last one is older than a minute a press on Copy asks for a new one
// and copies nothing. A browser lets a page write to the clipboard under the
// press itself and not later, so once the answer is there they press again.
//
// A page that stays open says that the details were changed. One that is opened
// on another day has nothing to compare them with, so it always says since when
// they have been there, and what to do for whoever paid into others before.
// ---------------------------------------------------------------------------

export type PayToNumber = "sortCode" | "accountNumber";
const NUMBERS: Readonly<Record<PayToNumber, string>> = { sortCode: "Sort code", accountNumber: "Account number" };

/** What a reading made of the details that were read before it. One object for one change: a later one is told anew. */
export interface PayToNews {
  readonly kind: "changed" | "gone";
  /** Whether a number was copied on this page before that. */
  readonly copiedBefore: boolean;
  /** Of details that were taken off: a change that was still being said of them. It is said again if they come back. */
  readonly unsaid?: PayToNews;
}

const NEWS = {
  changed: "The venue has changed its bank details. These are the ones that hold now.",
  gone: "The venue has taken its bank details off this page.",
} as const;
const THE_ONES_BEFORE = "If you noted the ones before, do not use them. If this surprises you, ring the venue on a number you already know.";

/** Stands from the reading that found it until both numbers have been copied anew, or the page is closed. */
export function PayToNewsLine({ news }: { readonly news: PayToNews | null }): ReactElement | null {
  return news === null ? null : (
    <p role="alert" className="pd-decision__notice"><strong>{NEWS[news.kind]}</strong> {THE_ONES_BEFORE}{news.kind === "changed" && news.copiedBefore && " What you copied before no longer holds. Copy both again."}</p>
  );
}

export const sameAccount = (one: ClientPayTo, other: ClientPayTo): boolean => PAY_TO_FIELDS.every((field) => one[field] === other[field]);

/** What stands under them: when to ask before paying. */
function askFirstWords(since: string | null): string {
  const day = since === null ? null : venueLongDate(since);
  const others = "anybody writes to you with other details, ring the venue on a number you already know before you pay.";
  return day === null ? `If ${others}` : `These have been here since ${day}. If you have paid into another account, or ${others}`;
}

interface Said {
  readonly words: string;
  /** The details that it is said of. */
  readonly of: ClientPayTo;
}

export function PayByTransfer({ payTo, since, news, reading, isOld, onRead, onCopied, children }: {
  readonly payTo: ClientPayTo;
  /** The day since when they have been there; null from an API that does not say. */
  readonly since: string | null;
  readonly news: PayToNews | null;
  /** They are being read again: nothing is copied before the answer. */
  readonly reading: boolean;
  /** Whether the last reading is too old to pay by. */
  readonly isOld: () => boolean;
  /** Reads them again, and says whether an answer came. */
  readonly onRead: () => Promise<boolean>;
  /** Told of each number that was copied, and of which details. */
  readonly onCopied: (number: PayToNumber, of: ClientPayTo) => void;
  readonly children?: ReactNode;
}): ReactElement {
  const headingId = useId();
  const [said, setSaid] = useState<Said | null>(null);
  // The sentence of a change comes above the buttons, and goes again as the second number is copied: a tap that was on its way to one of them would copy the other.
  const { moved, around } = useSecondTap();
  const told = useRef<PayToNews | null>(null);
  useLayoutEffect(() => {
    if (news === told.current) return;
    told.current = news;
    moved();
  }, [moved, news]);
  const press = async (number: PayToNumber, text: string): Promise<void> => {
    if (reading) return;
    setSaid(null);
    if (isOld()) {
      if (await onRead()) setSaid({ words: "Read again just now. You can copy them.", of: payTo });
      return;
    }
    const name = NUMBERS[number].toLowerCase();
    // Not there at all on a page without https, and refused where the browser says no.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    try {
      if (clipboard === undefined) throw new Error("no clipboard");
      await clipboard.writeText(text);
      setSaid({ words: `The ${name} is copied.`, of: payTo });
      onCopied(number, payTo);
    } catch {
      setSaid({ words: `The ${name} could not be copied here. Select the number and copy it by hand.`, of: payTo });
    }
  };
  const line = (number: PayToNumber, text: string): ReactElement => (
    <div>
      <dt>{NUMBERS[number]}</dt>
      <dd>
        <AccountDigits of={number} digits={payTo[number]} />
        <button type="button" className="pd-quiet" aria-label={`Copy the ${NUMBERS[number].toLowerCase()}`} aria-disabled={reading} onClick={() => { void press(number, text); }}>{reading ? "Reading…" : "Copy"}</button>
      </dd>
    </div>
  );
  return (
    <div className="pd-transfer" role="group" aria-labelledby={headingId} data-testid="pay-by-transfer" {...around}>
      <h3 id={headingId}>Pay by bank transfer to</h3>
      <dl>
        <div><dt>Name on the account</dt><dd>{payTo.accountName}</dd></div>
        {line("sortCode", sortCodeWords(payTo.sortCode))}
        {line("accountNumber", payTo.accountNumber)}
      </dl>
      {/* Its height is kept for it, so that nothing moves as it comes. */}
      <div className="pd-transfer__copied">
        {reading && <ActivityStatus>Reading the bank details again…</ActivityStatus>}
        <p role="status">{reading || said === null || !sameAccount(said.of, payTo) ? "" : said.words}</p>
      </div>
      <p>Give your name and the day of your event as the reference.</p>
      <p>{askFirstWords(since)}</p>
      {children}
    </div>
  );
}

/** In their place once a later reading failed, or none was made for a while: never the older ones. */
export function PayToNotRead({ failed, reading, onRead }: { readonly failed: boolean; readonly reading: boolean; readonly onRead: () => Promise<boolean> }): ReactElement {
  const [tries, setTries] = useState(0);
  const again = (): void => {
    if (!reading) void onRead().then(() => { setTries((now) => now + 1); });
  };
  return (
    <div className="pd-transfer" data-testid="pay-to-not-read">
      {/* Another try that fails says it again. */}
      {failed ? <p key={tries} role="alert" className="pd-decision__error">The venue&rsquo;s bank details could not be read again just now. Try again before you pay.</p>
        : <p>This page has been open for a while. Read the venue&rsquo;s bank details again before you pay.</p>}
      <div className="pd-actions">
        <button type="button" className="pd-quiet" onClick={again} aria-disabled={reading} aria-busy={reading}>
          {reading && <ActivityIndicator size={18} />}
          {reading ? "Reading the bank details…" : "Read them again"}
        </button>
      </div>
    </div>
  );
}
