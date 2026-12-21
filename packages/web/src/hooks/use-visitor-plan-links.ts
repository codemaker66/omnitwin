import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IssuedPlanViewLink, PlanViewLink } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import {
  createPlanViewLink,
  listPlanViewLinks,
  planViewPageUrl,
  stopPlanViewLink,
} from "../api/plan-view.js";
import { isLayoutTimelineMutationLocked } from "../lib/layout-timeline-preview-lock.js";
import { savedAsDrawn } from "../lib/saved-as-drawn.js";
import { captureEditorSession, isCurrentEditorSession, useEditorStore } from "../stores/editor-store.js";

// ---------------------------------------------------------------------------
// useVisitorPlanLinks — view-only links to an anonymous organiser's plan
// (fix-first item 11).
//
// "Copy a view-only link" saves the latest change, by the same rule as the
// PDF (lib/saved-as-drawn), asks the API for a new link and puts it on the
// clipboard. The link is shown here once: the API keeps only its hash, so
// once this view closes it cannot be shown again (another can always be
// made). The organiser's working links are listed with when each was made and
// when it stops, and any of them can be stopped. A link stopped here is never
// listed again in this view, whatever a list read asked for before the stop
// answers. A stop that goes through also clears what a failed make said, and
// Make is offered again: "five working links" is then untrue, and a link "made
// all the same" may be the one stopped. Any other refusal is said again if
// the next make meets it.
//
// The link reads the SAVED plan, live: whoever opens it later sees later
// changes too, never prices, and can never change anything.
//
// The last day is read in the venue's clock, as the recipient's page reads it,
// so the two people never see different days. An API from before the link
// named its venue's clock leaves it out, and then the browser's own is used.
// ---------------------------------------------------------------------------

export type PlanLinkState =
  | { readonly phase: "idle" }
  | { readonly phase: "making" }
  | {
    readonly phase: "made";
    readonly linkId: string;
    readonly url: string;
    readonly expiresAt: string;
    /** The venue's IANA zone, when the API names it. */
    readonly timezone: string | undefined;
    /** Whether the link reached the clipboard; when not, it is shown to copy by hand. */
    readonly copied: boolean;
    /** Copies the browser has refused so far: each one is a fresh press to answer. */
    readonly copyRefusals: number;
  }
  | {
    readonly phase: "error";
    readonly message: string;
    /** No answer came: the link may have been made all the same. */
    readonly mayExist: boolean;
  };

export type PlanLinkListState =
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly links: readonly PlanViewLink[] }
  | { readonly phase: "error" };

/** A list as read, with which read it was. */
type ReadList =
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly links: readonly PlanViewLink[]; readonly read: number }
  | { readonly phase: "error" };

export interface VisitorPlanLinks {
  readonly state: PlanLinkState;
  readonly list: PlanLinkListState;
  /** When each listed link was made, as its row says it (see linkMadeLabels). */
  readonly madeLabels: ReadonlyMap<string, string>;
  /** The link being stopped, if any. */
  readonly stoppingId: string | null;
  /** A short line after stopping a link, or after a stop that failed, naming the link. */
  readonly stopNote: string | null;
  /**
   * A make whose answer never came, and the working links read since it
   * failed: a link made all the same is among them. False until that read
   * has answered, so "it is listed below" is never said before it is.
   */
  readonly madeMayBeListed: boolean;
  readonly make: () => void;
  readonly copyAgain: () => void;
  readonly stop: (linkId: string) => void;
  readonly reloadList: () => void;
}

export const PLAN_LINK_UNSAVED_MESSAGE =
  "Your latest change hasn't saved, so the link would show an older plan. Check the connection and try again.";
export const PLAN_LINK_PREVIEW_MESSAGE = "Exit the room timeline preview, then make the link.";
/** The planner's own words for a clash, as Send says it: whose change it was is not known. */
export const PLAN_LINK_CLASH_MESSAGE =
  "This layout was changed in another tab, so a link can't show what is on your screen until that is settled.";
/**
 * A make whose answer never came. Where the working links are listed, and once they have been read again since,
 * PLAN_LINK_MAY_BE_LISTED follows it in a line of its own.
 */
export const PLAN_LINK_NO_ANSWER_MESSAGE = "No link came back. Check the connection and try again.";
/** Said after the no-answer message only once the working links read since the failure are listed below it. */
export const PLAN_LINK_MAY_BE_LISTED = "If one was made, it is listed below, where you can stop it.";

/** The line after a stop, naming the link by when it was made, as its row did. */
export function planLinkStoppedNote(madeAt: string): string {
  return `Stopped the link made ${madeAt}. Anyone holding it now sees that it no longer works.`;
}

export function planLinkStopFailedNote(madeAt: string): string {
  return `The link made ${madeAt} couldn't be stopped. Check the connection and try again.`;
}

/** What to say when a link could not be made, and whether one may have been made all the same. */
export function planLinkFailure(error: unknown): { readonly message: string; readonly mayExist: boolean } {
  const refused = (message: string): { readonly message: string; readonly mayExist: boolean } => ({ message, mayExist: false });
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return refused("This plan isn't stored any more, so there is nothing to link to. Reload the page to start a new plan.");
    }
    if (error.status === 409 && error.code === "VIEW_LINK_LIMIT") {
      return refused("This plan already has five working links. Stop one below to make another.");
    }
    if (error.status === 429) {
      return refused("Several links have been made from this connection in the last hour. Try again in an hour, or share the plan as a PDF.");
    }
    // Any other refusal: the server said no, so nothing was made.
    if (error.status >= 400 && error.status < 500) {
      return refused("The link couldn't be made. Check the connection and try again, or share the plan as a PDF.");
    }
  }
  // No answer, a failure on the server's side, or an answer nobody can read:
  // the link may have been made before the answer was lost.
  return { message: PLAN_LINK_NO_ANSWER_MESSAGE, mayExist: true };
}

/** The words alone, for a caller that shows no list of working links. */
export function planLinkErrorMessage(error: unknown): string {
  return planLinkFailure(error).message;
}

/** "17 Oct, 14:02" in the organiser's own clock; "17 Oct, 14:02:41" with the seconds. */
export function formatLinkMade(iso: string, withSeconds = false): string {
  const at = new Date(iso);
  const day = at.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const time = at.toLocaleTimeString("en-GB", {
    hour: "2-digit", minute: "2-digit", ...(withSeconds ? { second: "2-digit" } : {}), hourCycle: "h23",
  });
  return `${day}, ${time}`;
}

/**
 * When each link was made, as its row says it: to the minute, and to the
 * second for links that share a minute, so the one to stop can be told apart.
 */
export function linkMadeLabels(links: readonly PlanViewLink[]): ReadonlyMap<string, string> {
  const minutes = new Map<string, number>();
  for (const link of links) {
    const minute = formatLinkMade(link.createdAt);
    minutes.set(minute, (minutes.get(minute) ?? 0) + 1);
  }
  return new Map(links.map((link) => {
    const minute = formatLinkMade(link.createdAt);
    return [link.id, (minutes.get(minute) ?? 0) > 1 ? formatLinkMade(link.createdAt, true) : minute];
  }));
}

/** The day, month and year of an instant in a clock; UTC when the zone is not one this browser knows. */
function dayInClock(at: Date, timeZone: string | undefined): { readonly day: string; readonly month: string; readonly year: string } {
  const read = (zone: string | undefined): Intl.DateTimeFormatPart[] => new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "long", year: "numeric", ...(zone === undefined ? {} : { timeZone: zone }),
  }).formatToParts(at);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = read(timeZone);
  } catch {
    // The recipient's page does the same (lib/plan-view-drawing formatDateInVenueClock).
    parts = read("UTC");
  }
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? "";
  return { day: part("day"), month: part("month"), year: part("year") };
}

/**
 * "16 November" (with the year when it is not this one), in the venue's clock
 * when the link names it: the day the recipient's page gives. Without a zone,
 * the browser's own, as an API from before the zone was sent is read.
 */
export function formatLinkUntil(iso: string, timeZone?: string, now: Date = new Date()): string {
  const until = dayInClock(new Date(iso), timeZone);
  const sameYear = until.year === dayInClock(now, timeZone).year;
  return `${until.day} ${until.month}${sameYear ? "" : ` ${until.year}`}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator === "undefined" || !("clipboard" in navigator)) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

type Owned<T> = T & { readonly configId: string | null };

/** A stop that was answered, for the line that names its link. */
interface StopAnswer {
  readonly configId: string;
  readonly link: PlanViewLink;
  readonly stopped: boolean;
}

const IDLE: PlanLinkState = { phase: "idle" };
const LOADING: ReadList = { phase: "loading" };
const NONE: readonly PlanViewLink[] = [];

export function useVisitorPlanLinks(configId: string | null): VisitorPlanLinks {
  const [owned, setOwned] = useState<Owned<PlanLinkState>>({ configId, ...IDLE });
  const [ownedList, setOwnedList] = useState<Owned<ReadList>>({ configId, ...LOADING });
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [stopAnswer, setStopAnswer] = useState<StopAnswer | null>(null);
  const [ownedStopped, setOwnedStopped] = useState<Owned<{ readonly links: readonly PlanViewLink[] }>>({ configId, links: NONE });
  const [listVersion, setListVersion] = useState(0);
  const versionRef = useRef(0);
  /** The list read asked for after a make failed. */
  const [readAfterFailure, setReadAfterFailure] = useState<Owned<{ readonly read: number }> | null>(null);
  const operationRef = useRef(0);

  // Links belong to the plan they were made for; another plan starts afresh.
  const state: PlanLinkState = owned.configId === configId ? owned : IDLE;
  const read: ReadList = ownedList.configId === configId ? ownedList : LOADING;
  const stoppedHere = ownedStopped.configId === configId ? ownedStopped.links : NONE;
  // A stopped link never works again, so one stopped here is left out of every
  // list, including one read before the stop was answered and landing after it.
  const list = useMemo((): PlanLinkListState => {
    if (read.phase !== "ready") return read;
    const stopped = new Set(stoppedHere.map((link) => link.id));
    return { phase: "ready", links: read.links.filter((link) => !stopped.has(link.id)) };
  }, [read, stoppedHere]);
  const listed = list.phase === "ready" ? list.links : NONE;
  const madeMayBeListed = state.phase === "error" && state.mayExist && read.phase === "ready"
    && readAfterFailure !== null && readAfterFailure.configId === configId && read.read >= readAfterFailure.read;

  // A link stopped here still counts among those that share its minute, so a
  // row shown to the second keeps its seconds once its neighbour has gone,
  // and the line after the stop names the stopped link as its row did.
  const madeLabels = useMemo(() => {
    const ids = new Set(listed.map((link) => link.id));
    return linkMadeLabels([...listed, ...stoppedHere.filter((link) => !ids.has(link.id))]);
  }, [listed, stoppedHere]);
  const answered = stopAnswer !== null && stopAnswer.configId === configId ? stopAnswer : null;
  const answeredAt = answered === null ? "" : madeLabels.get(answered.link.id) ?? formatLinkMade(answered.link.createdAt);
  const stopNote = answered === null
    ? null
    : answered.stopped ? planLinkStoppedNote(answeredAt) : planLinkStopFailedNote(answeredAt);

  useEffect(() => () => { operationRef.current += 1; }, [configId]);

  useEffect(() => {
    if (configId === null) return undefined;
    const controller = new AbortController();
    const planId: string = configId;
    const asked = listVersion;
    listPlanViewLinks(planId, controller.signal).then(
      (links) => { if (!controller.signal.aborted) setOwnedList({ configId: planId, phase: "ready", links, read: asked }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        // A plan that is not stored has no links; making one will say why.
        if (error instanceof ApiError && error.status === 404) {
          setOwnedList({ configId: planId, phase: "ready", links: [], read: asked });
          return;
        }
        setOwnedList({ configId: planId, phase: "error" });
      },
    );
    return () => { controller.abort(); };
  }, [configId, listVersion]);

  /** Reads the working links again; returns which read that is. */
  const readAgain = useCallback((): number => {
    versionRef.current += 1;
    setListVersion(versionRef.current);
    return versionRef.current;
  }, []);
  const reloadList = useCallback((): void => { readAgain(); }, [readAgain]);

  const making = state.phase === "making";

  const make = useCallback((): void => {
    if (configId === null || making) return;
    const planId: string = configId;
    setStopAnswer(null);
    setReadAfterFailure(null);
    if (isLayoutTimelineMutationLocked()) {
      setOwned({ configId: planId, phase: "error", message: PLAN_LINK_PREVIEW_MESSAGE, mayExist: false });
      return;
    }
    const operation = ++operationRef.current;
    const session = captureEditorSession();
    const isCurrent = (): boolean => operationRef.current === operation
      && session.configId === planId && isCurrentEditorSession(session);
    setOwned({ configId: planId, phase: "making" });

    void (async () => {
      try {
        // Saved until nothing is unsaved, as for the PDF: a save met on its
        // way, the automatic one or the PDF's, is waited for, not called a
        // failure.
        const saved = await savedAsDrawn();
        if (!isCurrent()) return;
        if (!saved) {
          const clash = useEditorStore.getState().saveConflict !== null;
          setOwned({ configId: planId, phase: "error", message: clash ? PLAN_LINK_CLASH_MESSAGE : PLAN_LINK_UNSAVED_MESSAGE, mayExist: false });
          return;
        }
        let link: IssuedPlanViewLink;
        try {
          link = await createPlanViewLink(planId);
        } catch (error) {
          if (!isCurrent()) return;
          setOwned({ configId: planId, phase: "error", ...planLinkFailure(error) });
          // Whatever went wrong, the working links are read again: a link made
          // before its answer was lost, or the five that refused this one,
          // are then listed with their Stop.
          setReadAfterFailure({ configId: planId, read: readAgain() });
          return;
        }
        if (!isCurrent()) return;
        const url = planViewPageUrl(link.token);
        const copied = await copyText(url);
        if (!isCurrent()) return;
        setOwned({
          configId: planId, phase: "made", linkId: link.id, url, expiresAt: link.expiresAt, timezone: link.timezone,
          copied, copyRefusals: copied ? 0 : 1,
        });
        readAgain();
      } catch (error) {
        if (!isCurrent()) return;
        setOwned({ configId: planId, phase: "error", ...planLinkFailure(error) });
      }
    })();
  }, [configId, making, readAgain]);

  const madeUrl = state.phase === "made" ? state.url : null;
  const copyAgain = useCallback((): void => {
    if (madeUrl === null || configId === null) return;
    const planId: string = configId;
    void copyText(madeUrl).then((copied) => {
      setOwned((current) => current.configId === planId && current.phase === "made" && current.url === madeUrl
        ? { ...current, copied, copyRefusals: copied ? current.copyRefusals : current.copyRefusals + 1 }
        : current);
    });
  }, [configId, madeUrl]);

  const stop = useCallback((linkId: string): void => {
    const link = listed.find((listedLink) => listedLink.id === linkId);
    if (configId === null || stoppingId !== null || link === undefined) return;
    const planId: string = configId;
    setStoppingId(linkId);
    setStopAnswer(null);
    stopPlanViewLink(planId, linkId).then(
      () => {
        setStoppingId(null);
        setStopAnswer({ configId: planId, link, stopped: true });
        setOwnedStopped((current) => ({
          configId: planId,
          links: [...(current.configId === planId ? current.links : NONE), link],
        }));
        // The link just made is no longer one to copy, and what a failed make
        // said ("five working links. Stop one below", or "if one was made, it
        // is listed below") no longer holds once a link has gone: Make is
        // offered again in place of both.
        setOwned((current) => current.configId === planId
          && ((current.phase === "made" && current.linkId === linkId) || current.phase === "error")
          ? { configId: planId, phase: "idle" }
          : current);
      },
      () => {
        setStoppingId(null);
        setStopAnswer({ configId: planId, link, stopped: false });
      },
    );
  }, [configId, listed, stoppingId]);

  return { state, list, madeLabels, stoppingId, stopNote, madeMayBeListed, make, copyAgain, stop, reloadList };
}
