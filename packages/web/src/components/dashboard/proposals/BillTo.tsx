import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from "react";
import type { ProposalBillTo } from "@omnitwin/types";
import { billToFromRefusal, getBillTo, saveBillTo } from "../../../api/bill-to.js";
import type { DeskProposal } from "../../../api/proposals.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { BillToBody, type BillToLook } from "../../bill-to/BillToBody.js";
import { fillIn, type BillToWords } from "../../bill-to/bill-to-form.js";
import { useBillTo, type BillToKeep, type BillToSource } from "../../bill-to/use-bill-to.js";
import { ActivityStatus } from "../../shared/Activity.js";
import { keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { OutOfDate } from "./OutOfDate.js";
import { notReadWords, useAfterLimit, type ReadFailure } from "./use-after-limit.js";

// ---------------------------------------------------------------------------
// Whom an accepted proposal's invoices are made out to (T-NNN), under its
// money: what the client said on their link, or what the office writes down for
// them. It is no step that anything waits for, so nothing here says that it is
// missing or due. A proposal that is open again shows what is on record, and
// one that nobody ever accepted asks the API nothing.
// ---------------------------------------------------------------------------

const LOOK: BillToLook = {
  line: "pr-pay__said", hint: "enq-next__hint", error: "enq-confirm__error", field: "pr-field", actions: "enq-actions", primary: "enq-cta", quiet: "enq-quiet",
};

interface BillToProps {
  readonly proposal: DeskProposal;
  /** It reads as accepted; or its history says that it once was. */
  readonly accepted: boolean;
  readonly readKey: number;
  /** Nothing is asked for yet. */
  readonly waits: boolean;
  /** It stands in the section of the invoices, under that heading. */
  readonly inSection?: boolean;
  /** Told which count of the saves is shown, each time another one is: an invoice from before it has other words. */
  readonly onRevision?: (revision: number) => void;
}

/** `history`: the proposal's steps, as far as they are read. */
export function BillTo({ history, accepted, ...rest }: BillToProps & { readonly history: readonly { readonly toStatus: string }[] | null }): ReactElement | null {
  const once = accepted || history?.some(({ toStatus }) => toStatus === "accepted") === true;
  return once ? <WhomToInvoice accepted={accepted} {...rest} /> : null;
}

function WhomToInvoice({ proposal, readKey, waits, inSection = false, onRevision }: BillToProps): ReactElement | null {
  const headingId = useId();
  const person = useAuthStore((store) => store.user?.id ?? "");
  const addToast = useToastStore((store) => store.addToast);
  const [words] = useDeskWords("billTo", proposal.id);
  const [failure, setFailure] = useState<ReadFailure>("failed");
  const readAgain = useRef<() => void>(() => undefined);
  const limit = useAfterLimit(() => { readAgain.current(); });
  const kept = useMemo<BillToKeep<ProposalBillTo>>(() => ({
    recall: () => recallWords(person, "billTo", proposal.id),
    keep: (next) => { keepWords(person, "billTo", proposal.id, next); },
  }), [person, proposal.id]);
  const source = useMemo<BillToSource<ProposalBillTo>>(() => ({
    reader: "office",
    read: () => {
      limit.setsOut();
      return getBillTo(proposal.id).catch((error: unknown) => {
        setFailure(limit.failed(error));
        throw error;
      });
    },
    save: (sent) => saveBillTo(proposal.id, sent),
    fromRefusal: billToFromRefusal,
  }), [limit, proposal.id]);
  const { title } = proposal;
  const onAway = useCallback((left: BillToWords<ProposalBillTo> | null): void => {
    if (left === null) addToast(`${title}: whom to invoice is saved`, "success", { person, stay: false });
    else if (left.said !== null) addToast(`${title}, whom to invoice: ${left.said}`, "error", { person, stay: true });
  }, [addToast, person, title]);
  const state = useBillTo({ source, kept, words, waits, readKey, onAway });
  const { load, read } = state;
  readAgain.current = () => { void read(); };
  const revision = load.kind === "ready" ? load.view.revision : null;
  useEffect(() => { if (revision !== null) onRevision?.(revision); }, [revision, onRevision]);

  if (load.kind === "none") return null;
  // Of an event that is off nobody is asked. Among the invoices it can be said all the same: a deposit that is kept has its paper, which asks for it.
  if (load.kind === "ready" && load.view.name === null && !load.view.asks && !(inSection && load.view.mayChange) && words === null) return null;
  const Heading = inSection ? "h4" : "h3";
  return (
    <section className={inSection ? "pr-inv__to" : "enq-section"} aria-labelledby={headingId} data-testid="bill-to-panel">
      <Heading id={headingId}>Whom to invoice</Heading>
      {load.kind === "loading" && <ActivityStatus>Reading whom to invoice…</ActivityStatus>}
      {load.kind === "error" && (
        <>
          <p className="enq-confirm__error" role="alert">{notReadWords(failure, "Whom to invoice could not be read.")}</p>
          <div className="enq-actions"><button type="button" className="enq-quiet" onClick={() => { void read(); }}>Try again</button></div>
        </>
      )}
      {load.kind === "ready" && load.stale && <OutOfDate what="Whom to invoice" failure={failure} onRead={read} />}
      {load.kind === "ready" && (
        <BillToBody state={state} view={load.view} reader="office" look={LOOK} mayChange={load.view.mayChange}
          beside={(typed) => (
            <>
              <FromThePeopleBook words={typed} known={load.view.known} onFill={state.change} />
              {/* An API that does not count its links says nothing of them. */}
              {proposal.openLinks !== 0 && <p className="enq-next__hint">The client reads this on their page.</p>}
            </>
          )} />
      )}
      {load.kind === "ready" && !load.view.mayChange && load.view.name !== null && <p className="enq-next__hint">This proposal is open again. This can be changed once it is accepted.</p>}
    </section>
  );
}

/** The client's own address, put in the form by a press. It is read there, and never written. */
function FromThePeopleBook({ words, known, onFill }: {
  readonly words: BillToWords<ProposalBillTo>;
  readonly known: ProposalBillTo["known"];
  readonly onFill: (words: BillToWords<ProposalBillTo>) => void;
}): ReactElement | null {
  const hintId = useId();
  const [filled, setFilled] = useState(false);
  if (known === null) return null;
  return (
    <div className="enq-actions">
      <button type="button" className="enq-quiet" aria-describedby={hintId} aria-disabled={words.sending} onClick={() => {
        if (words.sending) return;
        setFilled(true);
        onFill(fillIn(words, known));
      }}>
        Use the address in the People Book
      </button>
      <p id={hintId} className="enq-next__hint">What you save here changes nothing in the People Book.</p>
      <span role="status" className="vv-sr-only">{filled ? "The address is filled in, and not saved yet." : ""}</span>
    </div>
  );
}
