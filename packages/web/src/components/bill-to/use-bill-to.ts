import { useCallback, useEffect, useRef, useState } from "react";
import { BILL_TO_NOT_ACCEPTED, PROPOSAL_LINK_CLOSED, type SaveBillTo } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { routeNotThere } from "../../lib/older-api.js";
import { NOT_KNOWN, isOnRecord, meetRecord, refusedWords, saveOf, type BillToOnRecord, type BillToReader, type BillToWords } from "./bill-to-form.js";

// ---------------------------------------------------------------------------
// The one read and the one save behind "whom to invoice" (T-NNN), for the
// client's page and the desk. A save whose answer never came is looked for
// before anything is said of it. What was typed lives where the side keeps it,
// so a save that ends after its page has gone still settles it there.
// ---------------------------------------------------------------------------

export interface BillToKeep<View extends BillToOnRecord> {
  readonly recall: () => BillToWords<View> | null;
  readonly keep: (words: BillToWords<View> | null) => void;
}

export interface BillToSource<View extends BillToOnRecord> {
  readonly reader: BillToReader;
  readonly read: () => Promise<View>;
  readonly save: (sent: SaveBillTo) => Promise<View>;
  readonly fromRefusal: (error: unknown) => View | null;
}

export type BillToLoad<View extends BillToOnRecord> =
  | { readonly kind: "loading" }
  /** Nothing is asked here: the proposal is not accepted, its link is closed, or the API is older than the question. */
  | { readonly kind: "none" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly view: View; readonly stale: boolean };

export interface BillToState<View extends BillToOnRecord> {
  readonly load: BillToLoad<View>;
  readonly words: BillToWords<View> | null;
  /** The last save is on record, and nothing was begun since. */
  readonly saved: boolean;
  readonly read: () => Promise<void>;
  /** `shown`: the form as it stands, where nothing in it is typed yet. */
  readonly save: (shown: BillToWords<View>) => Promise<void>;
  readonly change: (words: BillToWords<View> | null) => void;
}

function asksNothing(error: unknown): boolean {
  return routeNotThere(error) || (error instanceof ApiError && (error.code === BILL_TO_NOT_ACCEPTED || error.code === PROPOSAL_LINK_CLOSED));
}

/** `waits`: nothing is asked for yet. `readKey`: a change reads again. `onAway`: told what became of a save that ended after its page had gone. */
export function useBillTo<View extends BillToOnRecord>({ source, kept, words, waits = false, readKey = 0, onAway }: {
  readonly source: BillToSource<View>;
  readonly kept: BillToKeep<View>;
  readonly words: BillToWords<View> | null;
  readonly waits?: boolean;
  readonly readKey?: number;
  readonly onAway?: (left: BillToWords<View> | null) => void;
}): BillToState<View> {
  const [load, setLoad] = useState<BillToLoad<View>>({ kind: "loading" });
  const [saved, setSaved] = useState(false);
  const reads = useLatestRequest();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  const read = useCallback((): Promise<void> => {
    const owns = reads.begin();
    return source.read().then(
      (view) => {
        if (!owns()) return;
        const held = kept.recall();
        const met = held === null ? null : meetRecord(held, view, source.reader, Date.now());
        if (met !== held) kept.keep(met);
        // A save that was never answered turns out to be on record.
        if (met === null && held !== null && held.unanswered.length > 0 && isOnRecord({ ...held, from: view })) setSaved(true);
        setLoad({ kind: "ready", view, stale: false });
      },
      (error: unknown) => { if (owns()) setLoad((now) => (now.kind === "ready" ? { ...now, stale: true } : { kind: asksNothing(error) ? "none" : "error" })); },
    );
  }, [kept, reads, source]);
  useEffect(() => { if (!waits) void read(); }, [read, readKey, waits]);

  // A save that an earlier visit to this page sent has ended: what it made of the record is read. One's own brings it along.
  const sending = words?.sending === true;
  const mine = useRef(false);
  const wasSending = useRef(sending);
  useEffect(() => {
    if (wasSending.current && !sending) {
      if (!mine.current) void read();
      mine.current = false;
    }
    wasSending.current = sending;
  }, [read, sending]);

  const save = useCallback(async (shown: BillToWords<View>): Promise<void> => {
    const held = kept.recall() ?? shown;
    const sent = saveOf(held);
    if (held.sending || sent === null) return;
    // A read that set out before this save says nothing of it.
    reads.invalidate();
    mine.current = true;
    setSaved(false);
    kept.keep({ ...held, sending: true, said: null });
    const ended = (left: BillToWords<View> | null, view: View | null): void => {
      // Words let go meanwhile, as somebody signed out, stay gone.
      if (kept.recall()?.sending === true) kept.keep(left);
      if (here.current) {
        if (view !== null) setLoad({ kind: "ready", view, stale: false });
        setSaved(left === null);
      } else onAway?.(left);
    };
    const rest = { ...held, sending: false };
    try {
      ended(null, await source.save(sent));
    } catch (error: unknown) {
      const stands = source.fromRefusal(error);
      if (stands !== null) ended(meetRecord(rest, stands, source.reader, Date.now(), true), stands);
      else if (!saveMayHaveLanded(error)) ended({ ...rest, said: refusedWords(error, source.reader, rest.unanswered.length > 0) }, null);
      else {
        const lost = { ...rest, unanswered: [...rest.unanswered, rest.typed] };
        const found = await source.read().catch(() => null);
        ended(found === null ? { ...lost, said: NOT_KNOWN } : meetRecord(lost, found, source.reader, Date.now()), found);
      }
    }
  }, [kept, onAway, reads, source]);

  const change = useCallback((next: BillToWords<View> | null): void => {
    setSaved(false);
    kept.keep(next);
  }, [kept]);
  return { load, words, saved, read, save, change };
}
