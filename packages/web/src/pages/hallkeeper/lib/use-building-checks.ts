import { useCallback, useEffect, useRef, useState } from "react";
import type { BuildingCheck, BuildingCheckKind, BuildingChecksDay } from "@omnitwin/types";
import { ApiError, saysItMayHaveGoneThrough } from "../../../api/client.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { getBuildingChecks, markBuildingCheck, replaceBuildingChecks, unmarkBuildingCheck } from "../../../api/building-checks.js";

// ---------------------------------------------------------------------------
// The building's checks for one board day (T-693).
//
// One read for the day: again every minute while the board is in view, when
// it is shown again and when the device comes back online, so a tick at one
// door reaches every screen within a minute. A failed read keeps what it last
// knew and says so. A tick answers with the check as it now stands; a read
// that set out before a tick landed is read again rather than painted, so it
// never unticks the box. A list is saved from the list its editor opened on,
// so a colleague's newer list is refused ("stale"), never overwritten; until
// a read made after the refusal lands, the hook says so, and says if that read
// fails. Why a change failed is kept against its check (or its list), for
// that day only.
// ---------------------------------------------------------------------------

export const BUILDING_CHECKS_INTERVAL_MS = 60_000;

/** What became of a change: made; refused, as someone changed it first; or not made. */
export type CheckOutcome = "saved" | "stale" | "failed";

/** The key a list's save keeps its busy state and failure under. */
export function listKey(kind: BuildingCheckKind): string {
  return `list:${kind}`;
}

export interface BuildingChecksApi {
  readonly status: "idle" | "loading" | "ready" | "failed";
  /** When the last read of the day's checks that landed was asked for (device clock); null before one has. */
  readonly readAtMs: number | null;
  /** A read of the day is on its way. */
  readonly reading: boolean;
  readonly day: BuildingChecksDay | null;
  /** Checks with a tick, and lists (by `listKey`) with a save, on its way. */
  readonly busy: ReadonlySet<string>;
  /** Why the last change to a check, or a list, could not be made, on this day. */
  readonly failures: ReadonlyMap<string, string>;
  /**
   * Changes refused as stale, by their check's id or their list's `listKey`,
   * until a read made after the refusal lands: "reading" while the first is on
   * its way, "failed" when the last could not be made, and "retrying" while
   * another is on its way after that. Until then the day held is the one the
   * refusal was made against.
   */
  readonly rereading: ReadonlyMap<string, Rereading>;
  readonly refresh: () => void;
  readonly tick: (check: BuildingCheck, done: boolean) => Promise<CheckOutcome>;
  /** A list as it should be, saved from the ids the editor opened on. */
  readonly replace: (
    kind: BuildingCheckKind,
    items: readonly { readonly id?: string; readonly label: string }[],
    expected: readonly string[],
  ) => Promise<CheckOutcome>;
}

/**
 * The read after a stale refusal: the first on its way; failed; or, after a
 * failure, another on its way, whether Try again or the board asked for it.
 */
export type Rereading = "reading" | "failed" | "retrying";

const NO_FAILURES: ReadonlyMap<string, string> = new Map();
const NO_REREADS: ReadonlyMap<string, Rereading> = new Map();

/** Why it failed, in the board's words, without a closing full stop the sentence adds back. */
function reason(error: unknown): string {
  // Only what is known: the editor's own box says how the list stands since.
  if (error instanceof ApiError && error.code === "STALE_CHECKS") return "someone else changed this list meanwhile";
  const words = error instanceof Error ? error.message.trim().replace(/[.\s]+$/u, "") : "";
  return words.length > 0 ? words : "the server refused it";
}

/** `dayRead`: the board's day as it was last read, another one after each read. */
export function useBuildingChecks(venueId: string | null, day: string, enabled: boolean, dayRead: unknown = null): BuildingChecksApi {
  const key = venueId === null || !enabled || day === "" ? "" : `${venueId}|${day}`;
  const [held, setHeld] = useState<{
    readonly key: string;
    readonly status: "loading" | "ready" | "failed";
    readonly day: BuildingChecksDay | null;
    readonly readAtMs: number | null;
    readonly reading: boolean;
  } | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<{ readonly key: string; readonly byId: ReadonlyMap<string, string> }>({ key: "", byId: NO_FAILURES });
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => { setAttempt((count) => count + 1); }, []);
  const dayNow = useRef(dayRead);
  dayNow.current = dayRead;
  /** The board's day as it was when the checks were last asked for. */
  const askedWith = useRef(dayRead);
  /** Counts the changes that have landed, so a read that set out before one is not painted. */
  const landed = useRef(0);
  /**
   * Changes refused as stale on the day keyed, each by the number of its
   * latest refusal, waiting for a read that sets out after it.
   */
  const awaiting = useRef<{ readonly key: string; readonly refusals: Map<string, number> }>({ key: "", refusals: new Map() });
  const refusals = useRef(0);
  const [rereads, setRereads] = useState<{ readonly key: string; readonly byId: ReadonlyMap<string, Rereading> }>({ key: "", byId: NO_REREADS });
  /** Refused afresh; a read set out; that read failed; or one landed. */
  const reread = useCallback((forKey: string, ids: readonly string[], step: "refused" | "setOut" | "failed" | "landed") => {
    if (ids.length === 0) return;
    setRereads((current) => {
      const byId = new Map(current.key === forKey ? current.byId : NO_REREADS);
      for (const id of ids) {
        const was = byId.get(id);
        if (step === "landed") byId.delete(id);
        else if (step === "failed") byId.set(id, "failed");
        else if (step === "setOut") byId.set(id, was === "failed" || was === "retrying" ? "retrying" : "reading");
        else byId.set(id, "reading");
      }
      return { key: forKey, byId };
    });
  }, []);

  useEffect(() => {
    if (venueId === null || key === "") return;
    const reading = new AbortController();
    const landedBefore = landed.current;
    const askedAtMs = Date.now();
    askedWith.current = dayNow.current;
    // The refusals this read answers: those made before it set out, and not
    // made again since (a later one waits for a later read).
    const answering = awaiting.current.key === key ? [...awaiting.current.refusals] : [];
    const unanswered = (): string[] => answering.filter(([id, refusal]) => awaiting.current.refusals.get(id) === refusal).map(([id]) => id);
    // With nothing held it is loading (below), so a board that opens is not drawn again to say so.
    setHeld((current) => (current?.key === key ? { ...current, reading: true } : null));
    reread(key, answering.map(([id]) => id), "setOut");
    getBuildingChecks(venueId, day, reading.signal)
      .then((read) => {
        if (reading.signal.aborted) return;
        if (landed.current !== landedBefore) { refresh(); return; }
        setHeld({ key, status: "ready", day: read, readAtMs: askedAtMs, reading: false });
        const answered = unanswered();
        for (const id of answered) awaiting.current.refusals.delete(id);
        reread(key, answered, "landed");
      })
      .catch(() => {
        if (reading.signal.aborted) return;
        setHeld((current) => (current?.key === key ? { ...current, status: "failed", reading: false } : { key, status: "failed", day: null, readAtMs: null, reading: false }));
        reread(key, unanswered(), "failed");
      });
    return () => { reading.abort(); };
  }, [venueId, key, day, attempt, refresh, reread]);

  useEffect(() => {
    if (key === "") return;
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") refresh(); }, BUILDING_CHECKS_INTERVAL_MS);
    const onVisible = (): void => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", refresh);
    };
  }, [key, refresh]);

  // A browser says it is back online a moment before its first requests get
  // through, so the read asked for then can fail as well. The board reads its
  // day again once its line is up: checks that could not be read, and were asked
  // for before that day was, are asked for once more, whichever answer came first.
  const unread = held !== null && held.key === key && held.status === "failed" && !held.reading;
  useEffect(() => {
    if (unread && askedWith.current !== dayRead) refresh();
  }, [dayRead, unread, refresh]);

  const settle = useCallback((forKey: string, check: BuildingCheck) => {
    setHeld((current) => {
      if (current?.key !== forKey || current.day === null) return current;
      const list = current.day[check.kind].map((item) => (item.id === check.id ? check : item));
      return { ...current, day: { ...current.day, [check.kind]: list } };
    });
  }, []);

  const run = useCallback(async (id: string, verb: string, action: (forKey: string) => Promise<void>): Promise<CheckOutcome> => {
    if (venueId === null || key === "") return "failed";
    const forKey = key;
    const note = (words: string | null): void => {
      setFailures((current) => {
        const byId = new Map(current.key === forKey ? current.byId : NO_FAILURES);
        if (words === null) byId.delete(id);
        else byId.set(id, words);
        return { key: forKey, byId };
      });
    };
    setBusy((current) => new Set([...current, id]));
    note(null);
    try {
      await action(forKey);
      landed.current += 1;
      return "saved";
    } catch (error) {
      // Only a refusal is said not to have been done. Where no clear answer
      // came it may have gone through: the client's words say so where they
      // are its own, and the list read again below shows how it stands.
      const inDoubt = error instanceof ApiError && saveMayHaveLanded(error);
      note(saysItMayHaveGoneThrough(error) ? error.message : `${inDoubt ? "That may not have gone through" : `Couldn’t ${verb}`}: ${reason(error)}.`);
      const stale = error instanceof ApiError && error.status === 409;
      // Refused as stale: the day held is the one refused, until a read made after this lands.
      if (stale) {
        if (awaiting.current.key !== forKey) awaiting.current = { key: forKey, refusals: new Map() };
        refusals.current += 1;
        awaiting.current.refusals.set(id, refusals.current);
        reread(forKey, [id], "refused");
      }
      refresh();
      return stale ? "stale" : "failed";
    } finally {
      setBusy((current) => new Set([...current].filter((item) => item !== id)));
    }
  }, [venueId, key, refresh, reread]);

  const place = venueId ?? "";
  const tick = useCallback((check: BuildingCheck, done: boolean) => run(check.id, done ? "tick that" : "take that tick back", async (forKey) => {
    const now = done ? await markBuildingCheck(place, check.id, day) : await unmarkBuildingCheck(place, check.id, day);
    settle(forKey, now);
  }), [run, place, day, settle]);

  const replace = useCallback((
    kind: BuildingCheckKind,
    items: readonly { readonly id?: string; readonly label: string }[],
    expected: readonly string[],
  ) => run(listKey(kind), "save the list", async (forKey) => {
    const saved = await replaceBuildingChecks(place, kind, {
      expected: [...expected],
      items: items.map((item) => (item.id === undefined ? { label: item.label } : { id: item.id, label: item.label })),
    });
    // The save's own answer is the list now, kept even if the read after it
    // fails, so the next editor opens on it. A check that stands keeps today's
    // tick; a retired one ticked today stays shown, as a day's read shows it.
    setHeld((current) => {
      if (current?.key !== forKey || current.day === null) return current;
      const before = current.day[kind];
      const marks = new Map(before.map((item) => [item.id, item.mark]));
      const standing = new Set(saved.map((item) => item.id));
      const list = [
        ...saved.map((item) => ({ ...item, mark: marks.get(item.id) ?? null })),
        ...before.filter((item) => !standing.has(item.id) && item.mark !== null).map((item) => ({ ...item, retired: true })),
      ];
      return { ...current, day: { ...current.day, [kind]: list } };
    });
    refresh();
  }), [run, place, refresh]);

  const mine = key !== "" && held?.key === key ? held : null;
  return {
    status: key === "" ? "idle" : mine?.status ?? "loading",
    readAtMs: mine?.readAtMs ?? null,
    reading: mine?.reading ?? key !== "",
    day: mine?.day ?? null,
    busy,
    failures: failures.key === key ? failures.byId : NO_FAILURES,
    rereading: rereads.key === key ? rereads.byId : NO_REREADS,
    refresh,
    tick,
    replace,
  };
}
