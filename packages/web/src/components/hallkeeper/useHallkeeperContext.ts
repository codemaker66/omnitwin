import { useCallback, useEffect, useRef, useState } from "react";
import { ConfigurationIdSchema, EventIdSchema, type EventDayOpsBoard, type EventPhaseGraph } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { getConfig } from "../../api/configurations.js";
import { getEventDayOpsBoard } from "../../api/event-day-ops.js";
import { getEventPhaseGraph } from "../../api/events.js";
import { getVenue } from "../../api/spaces.js";
import { resolveEventLinkedLayouts } from "../../lib/event-linked-layouts.js";
import { canReadInternalEventData } from "../../lib/event-access.js";
import { useAuthStore } from "../../stores/auth-store.js";

export interface HallkeeperContextLayout {
  readonly configurationId: string;
  readonly name: string;
  readonly spaceId: string;
  readonly spaceName: string;
  readonly spaceSlug: string;
}

export interface HallkeeperVerifiedContext {
  readonly configId: string;
  readonly venue: { readonly id: string; readonly name: string; readonly slug: string };
  readonly room: { readonly id: string; readonly name: string; readonly slug: string };
  /** Planning phases; neither their elapsed times nor selection prove execution. */
  readonly graph: EventPhaseGraph | null;
  /** Event-wide issues; a non-null pack here always belongs to this configuration. */
  readonly board: EventDayOpsBoard | null;
  readonly layouts: readonly HallkeeperContextLayout[];
  readonly unavailableLayoutCount: number;
  readonly opsError: string | null;
  /** When the operations updates were last read; null while none have been. */
  readonly opsReadAt: number | null;
  /** A later read of them has failed, or has had no answer. */
  readonly opsBehind: boolean;
  /** The event the sheet was asked for is cancelled or lost: this is the
   *  layout's own context, as with no event named, and the sheet says why
   *  (KeepInView, and the time card). */
  readonly notGoingAhead?: boolean;
}

export interface HallkeeperContextResult {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly context: HallkeeperVerifiedContext | null;
  readonly error: string | null;
  readonly retry: () => void;
}

interface StoredContext {
  readonly requestKey: string | null;
  readonly status: HallkeeperContextResult["status"];
  readonly context: HallkeeperVerifiedContext | null;
  readonly error: string | null;
}

function verifyBoard(board: EventDayOpsBoard, eventId: string, venueId: string): void {
  const pack = board.handoffPack?.pack;
  if (board.event.id !== eventId || board.event.venueId !== venueId
    || board.phases.some((phase) => phase.eventId !== eventId)
    || board.issues.some((issue) => issue.eventId !== eventId)
    || board.assignments.some((assignment) => assignment.eventId !== eventId)
    || board.statusUpdates.some((update) => update.eventId !== eventId)
    || (pack !== undefined && pack.eventId !== eventId)
    || (pack !== undefined && board.handoffPack?.opsTasks.some((task) => task.handoffPackId !== pack.id) === true)) {
    throw new Error("The event's operations context could not be verified.");
  }
}

/** How often an open sheet reads the event's operations updates again. */
export const OPS_READ_INTERVAL_MS = 60_000;

/** The board as this layout may show it. The sheet asks for its own room's
 *  pack, and the answer may still be another configuration's: a newer layout of
 *  the same room, or, from an API that does not know the question, the event's
 *  latest pack, whichever room it is for. Its checklist is not this sheet's
 *  work, even when the event is correct. */
function boardForLayout(board: EventDayOpsBoard, configId: string): Pick<HallkeeperVerifiedContext, "board" | "opsError"> {
  const pack = board.handoffPack?.pack;
  return pack !== undefined && pack.configId !== configId
    ? { board: null, opsError: "The latest operations pack is for another layout. Open the event's working documents to choose its pack." }
    : { board, opsError: null };
}

/** Read-only enrichment. The sheet remains usable if this separate request fails. */
async function loadContext(configId: string, requestedEventId: string, isCurrent: () => boolean): Promise<HallkeeperVerifiedContext> {
  const assertCurrent = (): void => { if (!isCurrent()) throw new Error("Context request superseded."); };
  if (!ConfigurationIdSchema.safeParse(configId).success) throw new Error("This layout link could not be verified.");
  const config = await getConfig(configId);
  assertCurrent();
  if (config.id !== configId) throw new Error("The selected layout's identity could not be verified.");
  const venue = await getVenue(config.venueId);
  assertCurrent();
  const room = venue.spaces.find((space) => space.id === config.spaceId && space.venueId === config.venueId);
  if (venue.id !== config.venueId || room === undefined) throw new Error("The selected layout's room could not be verified.");
  const currentLayout: HallkeeperContextLayout = {
    configurationId: config.id, name: config.name, spaceId: room.id, spaceName: room.name, spaceSlug: room.slug,
  };
  const base: HallkeeperVerifiedContext = {
    configId, venue: { id: venue.id, name: venue.name, slug: venue.slug },
    room: { id: room.id, name: room.name, slug: room.slug },
    graph: null, board: null, layouts: [currentLayout], unavailableLayoutCount: 0, opsError: null, opsReadAt: null, opsBehind: false,
  };
  if (requestedEventId.length === 0) return base;
  if (!EventIdSchema.safeParse(requestedEventId).success) throw new Error("This event link could not be verified.");

  // Existing resolver owns event-link, variant and latest frozen-snapshot
  // membership validation. A URL parameter or matching room name is no proof.
  const [graphResult, layoutsResult, boardResult] = await Promise.allSettled([
    getEventPhaseGraph(requestedEventId),
    resolveEventLinkedLayouts({ eventId: requestedEventId, venueSlug: venue.slug, spaceSlug: null, isCurrent }),
    getEventDayOpsBoard(requestedEventId, configId),
  ]);
  assertCurrent();
  if (graphResult.status === "rejected") throw new Error("The linked event's schedule could not be loaded. Your setup sheet is still available.");
  if (layoutsResult.status === "rejected") throw new Error("The event's linked layouts could not be verified. Your setup sheet is still available.");
  const graph = graphResult.value;
  if (graph.event.id !== requestedEventId || graph.event.venueId !== config.venueId
    || graph.phases.some((phase) => phase.eventId !== requestedEventId
      || (phase.spaceId !== null && !venue.spaces.some((space) => space.id === phase.spaceId && space.venueId === config.venueId)))) {
    throw new Error("The event does not belong to this layout's venue and rooms.");
  }
  // An event no longer going ahead is not shown as planned: its own start
  // would read as tonight's on a sheet somebody may print. The sheet's API
  // reads it as an event the layout does not serve (eventsGoingAhead), so its
  // hours and ticks are those of the layout's events going ahead. The sheet
  // keeps its room, as with no event named: reading the event again could
  // never make it go ahead, so this is no error to retry.
  if (graph.event.status === "cancelled" || graph.event.status === "lost") {
    return { ...base, notGoingAhead: true };
  }

  let board: EventDayOpsBoard | null = null;
  let opsError: string | null = null;
  let opsReadAt: number | null = null;
  if (boardResult.status === "fulfilled") {
    verifyBoard(boardResult.value, requestedEventId, config.venueId);
    board = boardResult.value;
    opsReadAt = Date.now();
  } else {
    opsError = "Operations updates could not be loaded. The verified event schedule is available.";
  }
  const linked = layoutsResult.value;
  const pack = board?.handoffPack?.pack;
  const linkedByGraph = linked.layouts.some((layout) => layout.configurationId === configId);
  const linkedByHandoff = pack?.configId === configId && pack.eventId === requestedEventId;
  if (!linkedByGraph && !linkedByHandoff) throw new Error("This layout has not been linked to the requested event. The setup sheet remains available.");

  if (board !== null) ({ board, opsError } = boardForLayout(board, configId));

  const layouts: HallkeeperContextLayout[] = [];
  let unavailableLayoutCount = linked.unavailableCount;
  const references = [...new Set([...linked.layouts.map((layout) => layout.configurationId), ...(linkedByHandoff ? [configId] : [])])];
  for (let offset = 0; offset < references.length; offset += 4) {
    assertCurrent();
    const ids = references.slice(offset, offset + 4);
    const results = await Promise.allSettled(ids.map((id) => getConfig(id)));
    assertCurrent();
    for (const [index, result] of results.entries()) {
      const expectedId = ids[index];
      if (result.status === "rejected") {
        if (expectedId !== configId && result.reason instanceof ApiError && (result.reason.status === 403 || result.reason.status === 404)) {
          unavailableLayoutCount += 1;
          continue;
        }
        throw new Error("Some linked rooms could not be checked. Retry to load the complete choice.");
      }
      const candidate = result.value;
      const candidateRoom = venue.spaces.find((space) => space.id === candidate.spaceId && space.venueId === config.venueId);
      if (candidate.id !== expectedId || candidate.venueId !== config.venueId || candidateRoom === undefined
        || (candidate.id === configId && (candidate.spaceId !== config.spaceId || candidate.revision !== config.revision))) {
        throw new Error("A linked layout changed while its room was being checked. Reload the context.");
      }
      layouts.push({ configurationId: candidate.id, name: candidate.name, spaceId: candidateRoom.id, spaceName: candidateRoom.name, spaceSlug: candidateRoom.slug });
    }
  }
  return { ...base, graph, board, layouts, unavailableLayoutCount, opsError, opsReadAt };
}

export function useHallkeeperContext(configId: string | null | undefined, eventId?: string | null): HallkeeperContextResult {
  const user = useAuthStore((state) => state.user);
  const authKey = user === null ? "anonymous" : JSON.stringify([user.id, user.venueId, user.role, user.platformRole]);
  // The event's schedule, board and links are the venue's internal record. A
  // reader the sheet admits who is not on the venue's floor (a planner, on
  // the client's side, whose planner carries ?eventId= into the sheet) is
  // refused them, so the sheet does not ask: it shows the layout alone,
  // rather than a failed read of an event they were never shown.
  const readsEvents = useAuthStore((state) => canReadInternalEventData(state));
  const requestedEventId = readsEvents ? eventId?.trim() ?? "" : "";
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setAttempt((value) => value + 1); }, []);
  const requestKey = configId === null || configId === undefined ? null : JSON.stringify([configId, requestedEventId, authKey, attempt]);
  const generationRef = useRef(0);
  const [result, setResult] = useState<StoredContext>({ requestKey: null, status: "idle", context: null, error: null });

  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;
    if (requestKey === null || configId === null || configId === undefined) return;
    let cancelled = false;
    const isCurrent = (): boolean => !cancelled && generationRef.current === generation;
    setResult({ requestKey, status: "loading", context: null, error: null });
    void loadContext(configId, requestedEventId, isCurrent).then((context) => {
      if (isCurrent()) setResult({ requestKey, status: "ready", context, error: null });
    }).catch((error: unknown) => {
      if (isCurrent()) setResult({ requestKey, status: "error", context: null,
        error: error instanceof Error ? error.message : "Event context could not be loaded. Your setup sheet is still available." });
    });
    return () => { cancelled = true; };
  }, [authKey, configId, requestedEventId, requestKey]);

  // A sheet stays open for hours, and a colleague reports an issue meanwhile:
  // the operations updates alone are read again while the page is in view.
  // What was read stands until a newer answer; if none comes, it says from when it is.
  const venueId = result.requestKey === requestKey && result.context !== null && result.context.opsReadAt !== null
    ? result.context.venue.id : null;
  useEffect(() => {
    if (requestKey === null || configId === null || configId === undefined || venueId === null) return undefined;
    const update = (change: Partial<HallkeeperVerifiedContext>): void => {
      setResult((previous) => previous.requestKey === requestKey && previous.context !== null
        ? { ...previous, context: { ...previous.context, ...change } } : previous);
    };
    let latest = 0;
    let unanswered = false;
    const read = (): void => {
      if (document.visibilityState === "hidden") return;
      if (unanswered) update({ opsBehind: true });
      latest += 1;
      const mine = latest;
      unanswered = true;
      void getEventDayOpsBoard(requestedEventId, configId).then((next) => {
        verifyBoard(next, requestedEventId, venueId);
        if (mine !== latest) return;
        unanswered = false;
        update({ ...boardForLayout(next, configId), opsReadAt: Date.now(), opsBehind: false });
      }).catch(() => {
        if (mine !== latest) return;
        unanswered = false;
        update({ opsBehind: true });
      });
    };
    const onShown = (): void => { if (document.visibilityState === "visible") read(); };
    const timer = window.setInterval(read, OPS_READ_INTERVAL_MS);
    window.addEventListener("online", read);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      latest = -1;
      window.clearInterval(timer);
      window.removeEventListener("online", read);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [configId, requestedEventId, requestKey, venueId]);

  if (requestKey === null) return { status: "idle", context: null, error: null, retry };
  if (result.requestKey !== requestKey) return { status: "loading", context: null, error: null, retry };
  return { status: result.status, context: result.context, error: result.error, retry };
}
