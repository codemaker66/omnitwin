import { useEffect, useId, useMemo, useState, type ReactElement } from "react";
import type { ClientBillTo as ClientBillToView } from "@omnitwin/types";
import { getShareBillTo, saveShareBillTo, shareBillToFromRefusal } from "../../api/bill-to.js";
import { holdPage } from "../../lib/page-leave.js";
import { unsentWords, useUnsentWords } from "../../lib/unsent-words.js";
import { BillToBody, type BillToLook } from "../bill-to/BillToBody.js";
import { isBillToUnsaved, type BillToWords } from "../bill-to/bill-to-form.js";
import { useBillTo, type BillToKeep, type BillToSource } from "../bill-to/use-bill-to.js";
import { ActivityIndicator } from "../shared/Activity.js";

// ---------------------------------------------------------------------------
// The last of what an accepted proposal asks its client: whom their invoices
// are to be made out to (T-NNN). It holds nothing up. It is asked once, starts
// from the name given with the yes, and stands as a sentence with a way to
// change it afterwards. Of an event that is off nothing is asked, and what was
// saved can still be read and changed. It says nothing while it is being read:
// it comes after everything the client has to do here.
// ---------------------------------------------------------------------------

type Words = BillToWords<ClientBillToView>;

/** By the link they were typed on. Nobody need be signed in to have typed them, and whoever is has not typed them as that person. */
const shelf = unsentWords<Words>((kept) => (isBillToUnsaved(kept) ? 1 : 0), () => "whom your invoices are made out to", { signedOutToo: true });
const NOBODY = "";

const LOOK: BillToLook = {
  line: "pd-decision__notice", hint: "pd-decision__hint", error: "pd-decision__error", field: "pd-field", actions: "pd-actions", primary: "pd-button", quiet: "pd-quiet",
};

export function ClientBillTo({ token }: { readonly token: string }): ReactElement | null {
  const headingId = useId();
  const words = useUnsentWords(shelf, NOBODY, token);
  const kept = useMemo<BillToKeep<ClientBillToView>>(() => ({
    recall: () => shelf.recall(NOBODY, token),
    keep: (next) => { shelf.change(NOBODY, token, () => next); },
  }), [token]);
  const source = useMemo<BillToSource<ClientBillToView>>(() => ({
    reader: "client", read: () => getShareBillTo(token), save: (sent) => saveShareBillTo(token, sent), fromRefusal: shareBillToFromRefusal,
  }), [token]);
  const state = useBillTo({ source, kept, words });
  const { load, read } = state;
  const [reading, setReading] = useState(false);

  // The shelf asks for whoever is signed in, and these are filed under nobody.
  const unsaved = words !== null && isBillToUnsaved(words);
  useEffect(() => {
    if (!unsaved) return undefined;
    const ask = (event: BeforeUnloadEvent): void => { holdPage(event, true); };
    window.addEventListener("beforeunload", ask);
    return () => { window.removeEventListener("beforeunload", ask); };
  }, [unsaved]);

  if (load.kind === "loading" || load.kind === "none") return null;
  if (load.kind === "ready" && load.view.name === null && !load.view.asks && words === null) return null;
  const again = (): void => {
    if (reading) return;
    setReading(true);
    void read().finally(() => { setReading(false); });
  };
  return (
    <section className="pd-decision pd-settle" data-register="forest" aria-labelledby={headingId} data-testid="client-bill-to">
      <h2 id={headingId}>For your invoices</h2>
      {load.kind === "error" ? (
        <>
          <p role="alert" className="pd-decision__error">Whom your invoices are made out to could not be read just now.</p>
          <div className="pd-actions">
            <button type="button" className="pd-quiet" onClick={again} aria-disabled={reading} aria-busy={reading}>
              {reading && <ActivityIndicator size={18} />}
              {reading ? "Reading…" : "Try again"}
            </button>
          </div>
        </>
      ) : (
        <>
          {load.view.name === null && <p className="pd-decision__what">Whom should they be made out to?</p>}
          <BillToBody state={state} view={load.view} reader="client" look={LOOK} />
        </>
      )}
    </section>
  );
}
