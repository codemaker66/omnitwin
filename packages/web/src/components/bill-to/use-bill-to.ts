import { useCallback, useEffect, useRef, useState } from "react";
import { BILL_TO_NOT_ACCEPTED, PROPOSAL_LINK_CLOSED, type SaveBillTo } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { routeNotThere } from "../../lib/older-api.js";
import { NOT_KNOWN, SAVED, meetRecord, refusedWords, saveOf, wentWords, type BillToOnRecord, type BillToReader, type BillToWords } from "./bill-to-form.js";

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
  /** Why the form has gone, until another is begun: "Saved.", or what became of it while it stood open. */
  readonly done: string | null;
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
  const [done, setDone] = useState<string | null>(null);
  const reads = useLatestRequest();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  /** `ended`: what to say with the record once it is here. */
  const readOn = useCallback((ended: string | null): Promise<void> => {
    const owns = reads.begin();
    return source.read().then(
      (view) => {
        if (!owns()) return;
        const held = kept.recall();
        const met = held === null ? null : meetRecord(held, view, source.reader, Date.now());
        if (met !== held) kept.keep(met);
        const why = met === null && held !== null ? wentWords(held, view, source.reader, Date.now()) : ended;
        if (why !== null) setDone(why);
        setLoad({ kind: "ready", view, stale: false });
      },
      (error: unknown) => { if (owns()) setLoad((now) => (now.kind === "ready" ? { ...now, stale: true } : { kind: asksNothing(error) ? "none" : "error" })); },
    );
  }, [kept, reads, source]);
  const read = useCallback((): Promise<void> => readOn(null), [readOn]);
  useEffect(() => { if (!waits) void read(); }, [read, readKey, waits]);

  // A save that an earlier visit to this page sent has ended: what it made of the record is read. One's own brings it along.
  const sending = words?.sending === true;
  const settled = words === null;
  const mine = useRef(false);
  const wasSending = useRef(sending);
  useEffect(() => {
    if (wasSending.current && !sending) {
      if (!mine.current) void readOn(settled ? SAVED : null);
      mine.current = false;
    }
    wasSending.current = sending;
  }, [readOn, sending, settled]);

  const save = useCallback(async (shown: BillToWords<View>): Promise<void> => {
    const held = kept.recall() ?? shown;
    const sent = saveOf(held);
    if (held.sending || sent === null) return;
    // A read that set out before this save says nothing of it.
    reads.invalidate();
    mine.current = true;
    setDone(null);
    kept.keep({ ...held, sending: true, said: null });
    const ended = (left: BillToWords<View> | null, view: View | null, why = SAVED): void => {
      // Words let go meanwhile, as somebody signed out, stay gone.
      if (kept.recall()?.sending === true) kept.keep(left);
      if (here.current) {
        if (view !== null) setLoad({ kind: "ready", view, stale: false });
        setDone(left === null ? why : null);
      } else onAway?.(left);
    };
    const rest = { ...held, sending: false };
    try {
      ended(null, await source.save(sent));
    } catch (error: unknown) {
      const stands = source.fromRefusal(error);
      if (stands !== null) ended(meetRecord(rest, stands, source.reader, Date.now(), true), stands, wentWords(rest, stands, source.reader, Date.now()));
      else if (!saveMayHaveLanded(error)) ended({ ...rest, said: refusedWords(error, source.reader, rest.unanswered.length > 0) }, null);
      else {
        const lost = { ...rest, unanswered: [...rest.unanswered, rest.typed] };
        const found = await source.read().catch(() => null);
        if (found === null) ended({ ...lost, said: NOT_KNOWN }, null);
        else ended(meetRecord(lost, found, source.reader, Date.now()), found, wentWords(lost, found, source.reader, Date.now()));
      }
    }
  }, [kept, onAway, reads, source]);

  const change = useCallback((next: BillToWords<View> | null): void => {
    setDone(null);
    kept.keep(next);
  }, [kept]);
  return { load, words, done, read, save, change };
}
