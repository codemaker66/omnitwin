import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lineNumberWords, type HallkeeperSheetV2, type SheetLineChanges } from "@omnitwin/types";
import { unsentWords, useUnsentWords } from "../../lib/unsent-words.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { changeOf, draftFault, heldAgainst, isWritten, openedWork, sentWork, toldLine, typedAfter, type LineAnswer, type LineDraft, type LinePress, type LineWork, type SheetLine } from "./line-work.js";

// ---------------------------------------------------------------------------
// The lines being changed on an open sheet: which form is open, what is typed
// in each, and where each press stands. One form is open at a time. A form that
// closes keeps what was typed in it, and only Cancel lets go of it: it is there
// when the line is opened again, and when the sheet is, by the same person in
// the same page. The browser asks before a reload while any is there, and Sign
// Out names it (lib/unsent-words.ts). None of it is sent without a press.
// ---------------------------------------------------------------------------

/** The changes being written, by line, for each person and sheet: a layout, for one event. */
export const lineWorks = unsentWords<ReadonlyMap<string, LineWork>>(
  (works) => [...works.values()].filter(isWritten).length,
  (count) => count === 1 ? "a change to a line of a setup sheet" : `changes to ${String(count)} lines of setup sheets`,
);
const NO_WORKS: ReadonlyMap<string, LineWork> = new Map();

/** Said of a line whose form is not there to say it: it was changed, or its press ended while the person was elsewhere on the sheet. */
export interface LineNews {
  readonly rowKey: string;
  readonly words: string;
  /** The change is made and the sheet on the page does not show it. */
  readonly unread: boolean;
}

export interface LineWorks {
  readonly openKey: string | null;
  readonly workOf: (rowKey: string) => LineWork | undefined;
  /** The lines that somebody has typed for and not finished with, whether or not they are on this sheet still. */
  readonly waiting: readonly { readonly rowKey: string; readonly work: LineWork }[];
  readonly news: LineNews | null;
  readonly open: (line: SheetLine) => void;
  readonly draft: (rowKey: string, draft: LineDraft) => void;
  /** Closes the line's form. What was typed in it stays. */
  readonly leave: (rowKey: string) => void;
  /** Lets go of what was typed for the line. */
  readonly cancel: (rowKey: string) => void;
  readonly press: (line: SheetLine) => void;
  readonly dismissNews: () => void;
}

/** Every line of a sheet, with the part of the room it is in. */
export function linesOf(sheet: Pick<HallkeeperSheetV2, "phases">): readonly SheetLine[] {
  return sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows.map((row) => ({ ...row, zone: zone.zone }))));
}

/** The element that opens a line's form, and that the keyboard goes back to. */
export function changeButtonOf(within: ParentNode, rowKey: string): HTMLElement | undefined {
  return [...within.querySelectorAll<HTMLElement>("[data-change-row]")].find((button) => button.dataset["changeRow"] === rowKey);
}

export function useLineWork({ data, when, send, onStale }: {
  readonly data: HallkeeperSheetV2;
  /** Writes a time as the page writes it: "at 09:40". */
  readonly when: (iso: string) => string;
  readonly send: (press: LinePress) => Promise<LineAnswer>;
  /** The sheet on the page is known to be old: a form that was told of a colleague's change was closed. */
  readonly onStale: () => void;
}): LineWorks {
  const changes: SheetLineChanges | undefined = data.lineChanges;
  const person = useAuthStore((store) => store.user?.id ?? "");
  const place = `${data.config.id}|${changes?.eventId ?? ""}`;
  const works = useUnsentWords(lineWorks, person, place) ?? NO_WORKS;
  const kept = useCallback((): ReadonlyMap<string, LineWork> => lineWorks.recall(person, place) ?? NO_WORKS, [person, place]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openKeyRef = useRef(openKey);
  openKeyRef.current = openKey;
  const [news, setNews] = useState<LineNews | null>(null);
  const focusNext = useRef<string | null>(null);
  const put = useCallback((rowKey: string, work: LineWork | null): void => {
    lineWorks.change(person, place, (before) => {
      const next = new Map(before ?? NO_WORKS);
      if (work === null) next.delete(rowKey);
      else next.set(rowKey, work);
      return next.size === 0 ? null : next;
    });
  }, [person, place]);

  // The keyboard goes back to the line once its form has gone.
  useEffect(() => {
    const rowKey = focusNext.current;
    if (rowKey === null || openKey !== null) return;
    focusNext.current = null;
    changeButtonOf(document, rowKey)?.focus({ preventScroll: true });
  });

  /** Closes a line's form, and takes the keyboard back to the line where it was in the form or nowhere. */
  const close = useCallback((rowKey: string): void => {
    if (openKeyRef.current !== rowKey) return;
    const active = document.activeElement;
    if (active === null || active === document.body || active.closest(".hkf-change") !== null) focusNext.current = rowKey;
    setOpenKey(null);
  }, []);

  const made = useCallback((line: Pick<SheetLine, "key" | "name">, quantity: number | null, shown: boolean, typedSince: LineWork | null = null): void => {
    put(line.key, typedSince);
    if (typedSince === null) close(line.key);
    const says = quantity === null ? `${line.name} was changed.` : `${line.name}: ${lineNumberWords(quantity)} now.`;
    setNews({
      rowKey: line.key, unread: !shown,
      words: shown ? `${says} The hallkeepers are asked to look.` : `${says} The hallkeepers are asked to look. The sheet could not be read again, so the line still reads as it was here.`,
    });
  }, [put, close]);

  // The sheet was read again while something was typed: a colleague may have changed the line, or a press whose answer was lost is on it.
  const whenRef = useRef(when);
  whenRef.current = when;
  useEffect(() => {
    if (changes === undefined) return;
    const lines = linesOf(data);
    for (const [rowKey, work] of kept()) {
      const line = lines.find((row) => row.key === rowKey);
      if (line === undefined) continue;
      const held = heldAgainst(work, line, changes, whenRef.current);
      if (held === "made") made(line, line.qty, true, typedAfter(work, line, changes));
      else if (held !== work) put(rowKey, held);
    }
  }, [data, changes, kept, made, put]);

  /** What the sheet on the page does not show yet of a line whose form closes: a colleague's change that it was told of, another version, a lost press. */
  const readAfter = useCallback((state: LineWork["state"] | undefined): void => {
    if (state?.kind === "unheard" || (state?.kind === "refused" && (state.since !== null || state.readAgain))) onStale();
  }, [onStale]);

  return useMemo((): LineWorks => ({
    openKey,
    workOf: (rowKey) => works.get(rowKey),
    waiting: [...works].filter(([, work]) => work.state.kind !== "going" && isWritten(work)).map(([rowKey, work]) => ({ rowKey, work })),
    news,
    open: (line) => {
      if (changes === undefined) return;
      setNews(null);
      const work = kept().get(line.key);
      if (work === undefined || !isWritten(work)) put(line.key, openedWork(line, changes));
      setOpenKey(line.key);
    },
    draft: (rowKey, draft) => {
      const work = kept().get(rowKey);
      if (work === undefined || work.state.kind === "going") return;
      // What was said of the last press goes as it is put right, but not what the next one has to be weighed against.
      const { state } = work;
      const settled = state.kind === "refused" && state.since === null && !state.readAgain;
      put(rowKey, { ...work, draft, tried: false, state: settled ? { kind: "writing" } : state });
    },
    leave: (rowKey) => {
      const work = kept().get(rowKey);
      if (work !== undefined && !isWritten(work)) put(rowKey, null);
      close(rowKey);
      readAfter(work?.state);
    },
    cancel: (rowKey) => {
      const { state } = kept().get(rowKey) ?? {};
      put(rowKey, null);
      close(rowKey);
      readAfter(state);
    },
    press: (line) => {
      const work = kept().get(line.key);
      if (changes === undefined || work === undefined || work.state.kind === "going") return;
      if (draftFault(work.draft, toldLine(work, line)) !== null) { put(line.key, { ...work, tried: true }); return; }
      const change = changeOf(work, line, changes);
      if (change === null) return;
      const sent = sentWork(work, change);
      setNews(null);
      put(line.key, sent);
      void send({ key: sent.key, change, askedAgain: work.state.kind === "unheard" }).then((answer) => {
        const now = kept().get(line.key);
        // Settled already, by the sheet that was read meanwhile.
        if (now?.key !== sent.key || now.state.kind !== "going") return;
        if (answer.kind === "made") made(line, change.quantity, answer.shown);
        else put(line.key, { ...now, tried: false, state: answer });
      });
    },
    dismissNews: () => { setNews(null); },
  }), [openKey, works, news, changes, kept, put, close, made, send, readAfter]);
}
