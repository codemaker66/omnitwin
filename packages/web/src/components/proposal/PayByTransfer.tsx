import { useId, useState, type ReactElement, type ReactNode } from "react";
import { sortCodeWords, type ClientPayTo } from "@omnitwin/types";
import { AccountDigits } from "../shared/AccountDigits.js";
import { ActivityIndicator } from "../shared/Activity.js";

// ---------------------------------------------------------------------------
// Where the client pays by bank transfer, beside what is due (T-NNN). Money
// sent to a wrong account cannot be fetched back, so the details are only ever
// those of the last reading that came: once one fails they are gone from the
// page until they have been read again. What Copy takes is what is shown.
// ---------------------------------------------------------------------------

type Copied = { readonly what: string; readonly done: boolean } | null;

/** What the last reading made of the details that were read before it. */
export type PayToNews = "changed" | "gone" | null;

const NEWS = {
  changed: "The venue has changed its bank details. These are the ones that hold now.",
  gone: "The venue has taken its bank details off this page.",
} as const;

/** Said once, by the reading that found it. */
export function PayToNewsLine({ news }: { readonly news: PayToNews }): ReactElement | null {
  return news === null ? null : <p role="alert" className="pd-decision__notice">{NEWS[news]}</p>;
}

export function PayByTransfer({ payTo, children }: { readonly payTo: ClientPayTo; readonly children?: ReactNode }): ReactElement {
  const headingId = useId();
  const [copied, setCopied] = useState<Copied>(null);
  const copy = async (what: string, text: string): Promise<void> => {
    // Not there at all on a page without https, and refused where the browser says no.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    setCopied(null);
    try {
      if (clipboard === undefined) throw new Error("no clipboard");
      await clipboard.writeText(text);
      setCopied({ what, done: true });
    } catch {
      setCopied({ what, done: false });
    }
  };
  const number = (of: "sortCode" | "accountNumber", name: string, text: string): ReactElement => (
    <div>
      <dt>{name}</dt>
      <dd>
        <AccountDigits of={of} digits={payTo[of]} />
        <button type="button" className="pd-quiet" aria-label={`Copy the ${name.toLowerCase()}`} onClick={() => { void copy(name.toLowerCase(), text); }}>Copy</button>
      </dd>
    </div>
  );
  return (
    <div className="pd-transfer" role="group" aria-labelledby={headingId} data-testid="pay-by-transfer">
      <h3 id={headingId}>Pay by bank transfer to</h3>
      <dl>
        <div><dt>Name on the account</dt><dd>{payTo.accountName}</dd></div>
        {number("sortCode", "Sort code", sortCodeWords(payTo.sortCode))}
        {number("accountNumber", "Account number", payTo.accountNumber)}
      </dl>
      <p className="pd-transfer__copied" role="status">
        {copied === null ? "" : copied.done ? `The ${copied.what} is copied.` : `The ${copied.what} could not be copied here. Select the number and copy it by hand.`}
      </p>
      <p>Give your name and the day of your event as the reference.</p>
      <p>If anybody writes to you with other details, ring the venue on a number you already know before you pay.</p>
      {children}
    </div>
  );
}

/** In their place once a later reading failed: never the older ones. */
export function PayToNotRead({ onRead }: { readonly onRead: () => Promise<void> }): ReactElement {
  const [reading, setReading] = useState(false);
  const [tries, setTries] = useState(0);
  const again = (): void => {
    if (reading) return;
    setReading(true);
    void onRead().finally(() => { setReading(false); setTries((now) => now + 1); });
  };
  return (
    <div className="pd-transfer" data-testid="pay-to-not-read">
      {/* Another try that fails says it again. */}
      <p key={tries} role="alert" className="pd-decision__error">The venue&rsquo;s bank details could not be read again just now. Try again before you pay.</p>
      <div className="pd-actions">
        <button type="button" className="pd-quiet" onClick={again} aria-disabled={reading} aria-busy={reading}>
          {reading && <ActivityIndicator size={18} />}
          {reading ? "Reading the bank details…" : "Read them again"}
        </button>
      </div>
    </div>
  );
}
