import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HallkeeperSheetV2, SheetLineChange, SheetLineChanges } from "@omnitwin/types";
import { unsentWords, useUnsentWords } from "../../lib/unsent-words.js";
import { useAuthStore } from "../../stores/auth-store.js";
import {
  NOT_ON_THE_SHEET, changeOf, draftFault, heldAgainst, isWritten, landedUnreadWords, landedWords, lastChangeOf, openedWork, ownChange, sentWork, toldLine, typedAfter,
  type LineAnswer, type LineDraft, type LinePress, type LineWork, type SheetLine,
} from "./line-work.js";

// ---------------------------------------------------------------------------
// The lines being changed on an open sheet: which form is open, what is typed
// in each, and where each press stands. One form is open at a time. A form that
// closes keeps what was typed in it, and only Cancel lets go of it: it is there
// when the line is opened again, and when the sheet is, by the same person in
// the same page. The browser asks before a reload while any is there, and Sign
// Out names it (lib/unsent-words.ts). None of it is sent without a press.
//
// While nobody can tell what became of a press, the sheet is read again and
// again until it has it, or its line is pressed again or let go. What is said
// of a press is said of one reading of the sheet, and is shown only while the
// line still reads as it did then.
// ---------------------------------------------------------------------------

/** The changes being written, by line and event, for each person and address: a layout, opened for one event or for none. */
export const lineWorks = unsentWords<ReadonlyMap<string, LineWork>>(
  (works) => [...works.values()].filter(isWritten).length,
  (count) => count === 1 ? "a change to a line of a setup sheet" : `changes to ${String(count)} lines of setup sheets`,
);
const NO_WORKS: ReadonlyMap<string, LineWork> = new Map();
/** The presses on their way, by key: a sheet that is left and opened again hears how they end. */
const onTheirWay = new Map<string, Promise<LineAnswer>>();

/** How often the sheet is read again while nobody can tell whether a line of it was changed. */
export const LOOKS_AGAIN_MS = 60_000;

/** What became of a press, said of a line whose form is not there to say it. */
export interface LineNews {
  readonly rowKey: string;
  readonly words: string;
  /**
   * "done": the sheet on the page says so. "since": it was done, and the line
   * says something else by now. "unread": it was done, and the sheet on the
   * page does not show it.
   */
  readonly kind: "done" | "since" | "unread";
  /** The line's last change on the sheet that it was said of. */
  readonly last: number;
}

/** One line that somebody has typed for. */
export interface WaitingLine {
  /** What it is kept under. */
  readonly id: string;
  readonly rowKey: string;
  readonly work: LineWork;
  /** Whether it was typed for the event that this sheet stands for. */
  readonly here: boolean;
}

export interface LineWorks {
  readonly openKey: string | null;
  readonly workOf: (rowKey: string) => LineWork | undefined;
  /** The lines that somebody has typed for and not finished with, whether or not they are on this sheet still. */
  readonly waiting: readonly WaitingLine[];
  readonly news: LineNews | null;
  readonly open: (line: SheetLine) => void;
  readonly draft: (rowKey: string, draft: LineDraft) => void;
  /** Closes the line's form. What was typed in it stays. */
  readonly leave: (rowKey: string) => void;
  /** Lets go of what was typed for the line. */
  readonly cancel: (rowKey: string) => void;
  /** Lets go of what waits for a line that cannot be changed here. */
  readonly letGo: (id: string) => void;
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

// A change belongs to one event, and a layout opened from an event that has
// left it can stand for another: what was typed for one is never sent for the other.
const idOf = (changes: SheetLineChanges | undefined, rowKey: string): string => JSON.stringify([changes?.eventId ?? null, rowKey]);
const lineOf = (id: string): { readonly eventId: unknown; readonly rowKey: string } => {
  const [eventId, rowKey] = JSON.parse(id) as readonly [string | null, string];
  return { eventId, rowKey };
};

export function useLineWork({ data, place, when, send, look, onStale, onMoved }: {
  readonly data: HallkeeperSheetV2;
  /** The sheet's address: its layout, and the event it was opened for. */
  readonly place: string;
  /** Writes a time as the page writes it: "at 09:40". */
  readonly when: (iso: string) => string;
  readonly send: (press: LinePress) => Promise<LineAnswer>;
  /** Reads the sheet again in its place and resolves it, or null where it could not be read. */
  readonly look: () => Promise<HallkeeperSheetV2 | null>;
  /** The sheet on the page is known to be old: a form that was told of a colleague's change was closed. */
  readonly onStale: () => void;
  /** A form has just opened, closed or been answered, or words above the lines have gone: what is around them has moved. */
  readonly onMoved: () => void;
}): LineWorks {
  const changes: SheetLineChanges | undefined = data.lineChanges;
  const person = useAuthStore((store) => store.user?.id ?? "");
  const works = useUnsentWords(lineWorks, person, place) ?? NO_WORKS;
  const kept = useCallback((): ReadonlyMap<string, LineWork> => lineWorks.recall(person, place) ?? NO_WORKS, [person, place]);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openKeyRef = useRef(openKey);
  openKeyRef.current = openKey;
  const [news, setNews] = useState<LineNews | null>(null);
  const focusNext = useRef<string | null>(null);
  const changesRef = useRef(changes);
  changesRef.current = changes;
  /** The presses whose end this page hears for itself, until the line has said it. */
  const followed = useRef(new Set<string>());
  const put = useCallback((id: string, work: LineWork | null): void => {
    lineWorks.change(person, place, (before) => {
      const next = new Map(before ?? NO_WORKS);
      if (work === null) next.delete(id);
      else next.set(id, work);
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
    onMoved();
    setOpenKey(null);
  }, [onMoved]);

  /** The press is on a sheet that was read: what was typed after it stays, and the line says what became of it. */
  const landed = useCallback((id: string, work: LineWork, own: SheetLineChange, onSheet: SheetLineChanges): void => {
    const typedSince = typedAfter(work, own, onSheet);
    followed.current.delete(work.key);
    put(id, typedSince);
    if (typedSince === null) close(own.rowKey);
    const { words, since } = landedWords(work.name, own, onSheet);
    setNews({ rowKey: own.rowKey, words, kind: since ? "since" : "done", last: lastChangeOf(own.rowKey, onSheet) });
  }, [put, close]);

  // The sheet was read again while something was typed: a colleague may have changed the line, or a press whose answer was lost is on it.
  const whenRef = useRef(when);
  whenRef.current = when;
  useEffect(() => {
    if (changes === undefined) return;
    const lines = linesOf(data);
    for (const id of kept().keys()) {
      const { eventId, rowKey } = lineOf(id);
      const line = lines.find((row) => row.key === rowKey);
      const work = kept().get(id);
      if (work === undefined || line === undefined || eventId !== changes.eventId) continue;
      const own = ownChange(work.key, changes);
      if (own !== undefined) landed(id, work, own, changes);
      const left = kept().get(id);
      const held = left === undefined ? undefined : heldAgainst(left, line, changes, whenRef.current);
      if (held !== undefined && held !== left) put(id, held);
    }
  }, [data, changes, kept, landed, put]);

  // One reading at a time, and a line is told that the sheet does not have its
  // press only by a reading that set out after that press was given up.
  const looking = useRef<Promise<HallkeeperSheetV2 | null> | null>(null);
  const lookAgain = useCallback((): Promise<HallkeeperSheetV2 | null> => {
    if (looking.current !== null) return looking.current;
    const doubted = [...kept()].filter(([, work]) => work.state.kind === "unheard");
    const reading = look().then((sheet) => {
      looking.current = null;
      for (const [id, { state, key }] of doubted) {
        const now = kept().get(id);
        if (sheet?.lineChanges === undefined || now?.state !== state || lineOf(id).eventId !== sheet.lineChanges.eventId) continue;
        if (ownChange(key, sheet.lineChanges) === undefined) put(id, { ...now, state: NOT_ON_THE_SHEET });
      }
      return sheet;
    });
    looking.current = reading;
    return reading;
  }, [look, kept, put]);
  // Also once a sheet did not have it: the server can still be writing it.
  const inDoubt = [...works].some(([id, { state, doubt }]) => doubt && state.kind !== "going" && lineOf(id).eventId === changes?.eventId);
  useEffect(() => {
    if (!inDoubt) return undefined;
    const read = (): void => { if (navigator.onLine && document.visibilityState !== "hidden") void lookAgain(); };
    const timer = window.setInterval(read, LOOKS_AGAIN_MS);
    window.addEventListener("online", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, [inDoubt, lookAgain]);

  // A press that was on its way when this sheet was left goes on, and nobody
  // is there to hear its answer: this one reads the sheet when it ends, and says what became of it.
  // It is followed as the page is drawn: one that ended in the moment after would be gone, and nobody told.
  useLayoutEffect(() => {
    for (const [id, work] of works) {
      if (work.state.kind !== "going" || followed.current.has(work.key)) continue;
      followed.current.add(work.key);
      void onTheirWay.get(work.key)?.then(async (answer) => {
        const told = (await lookAgain())?.lineChanges;
        if (!followed.current.delete(work.key)) return;
        const { rowKey } = lineOf(id);
        const own = ownChange(work.key, told);
        if (told !== undefined && own !== undefined) {
          const { words, since } = landedWords(work.name, own, told);
          setNews({ rowKey, words, kind: since ? "since" : "done", last: lastChangeOf(rowKey, told) });
        } else if (answer.kind === "made" && work.sent !== null) {
          setNews({ rowKey, words: landedUnreadWords(work.name, work.sent, Number(work.opened)), kind: "unread", last: lastChangeOf(rowKey, changesRef.current) });
        }
      });
    }
  }, [works, lookAgain]);

  /** What the sheet on the page does not show yet of a line whose form closes: a colleague's change that it was told of, another version, a lost press. */
  const readAfter = useCallback((state: LineWork["state"] | undefined): void => {
    if (state?.kind === "unheard" || (state?.kind === "refused" && (state.since !== null || state.readAgain))) onStale();
  }, [onStale]);

  return useMemo((): LineWorks => ({
    openKey,
    workOf: (rowKey) => works.get(idOf(changes, rowKey)),
    waiting: [...works].filter(([, work]) => isWritten(work)).map(([id, work]) => {
      const { eventId, rowKey } = lineOf(id);
      return { id, rowKey, work, here: changes !== undefined && eventId === changes.eventId };
    }),
    news: news !== null && lastChangeOf(news.rowKey, changes) === news.last ? news : null,
    open: (line) => {
      if (changes === undefined) return;
      setNews(null);
      const id = idOf(changes, line.key);
      const work = kept().get(id);
      if (work === undefined || !isWritten(work)) put(id, openedWork(line, changes));
      onMoved();
      setOpenKey(line.key);
    },
    draft: (rowKey, draft) => {
      const id = idOf(changes, rowKey);
      const work = kept().get(id);
      if (work === undefined || work.state.kind === "going") return;
      // What was said of the last press goes as it is put right, but not what the next one has to be weighed against.
      const { state } = work;
      const settled = state.kind === "refused" && state.since === null && !state.readAgain;
      put(id, { ...work, draft, tried: false, state: settled ? { kind: "writing" } : state });
    },
    leave: (rowKey) => {
      const id = idOf(changes, rowKey);
      const work = kept().get(id);
      if (work !== undefined && !isWritten(work)) put(id, null);
      close(rowKey);
      readAfter(work?.state);
    },
    cancel: (rowKey) => {
      const id = idOf(changes, rowKey);
      const { state } = kept().get(id) ?? {};
      put(id, null);
      close(rowKey);
      readAfter(state);
    },
    letGo: (id) => { put(id, null); onMoved(); },
    press: (line) => {
      const id = idOf(changes, line.key);
      const work = kept().get(id);
      if (changes === undefined || work === undefined || work.state.kind === "going") return;
      if (draftFault(work, toldLine(work, line)) !== null) { put(id, { ...work, tried: true }); return; }
      const change = changeOf(work, line, changes);
      if (change === null) return;
      const sent = sentWork(work, line, change);
      setNews(null);
      followed.current.add(sent.key);
      const answered = send({ key: sent.key, change, noteRead: sent.read.note, askedAgain: work.doubt }).then((answer) => {
        onTheirWay.delete(sent.key);
        const now = kept().get(id);
        // Settled already, by the sheet that was read meanwhile.
        if (now?.key !== sent.key || now.state.kind !== "going") return answer;
        onMoved();
        if (answer.kind !== "made") {
          put(id, { ...now, tried: false, state: answer, doubt: answer.kind === "unheard" });
          return answer;
        }
        const own = ownChange(sent.key, answer.sheet?.lineChanges);
        if (answer.sheet?.lineChanges !== undefined && own !== undefined) landed(id, now, own, answer.sheet.lineChanges);
        else {
          put(id, null);
          close(line.key);
          setNews({ rowKey: line.key, words: landedUnreadWords(line.name, change, line.qty), kind: "unread", last: lastChangeOf(line.key, changes) });
        }
        return answer;
      });
      onTheirWay.set(sent.key, answered);
      put(id, sent);
    },
    dismissNews: () => { setNews(null); onMoved(); },
  }), [openKey, works, news, changes, kept, put, close, landed, send, readAfter, onMoved]);
}
