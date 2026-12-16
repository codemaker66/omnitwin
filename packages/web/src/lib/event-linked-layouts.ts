import { EventIdSchema, eventDisplayName, type EventPhaseGraph } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { getConfig, getConfigSummaries, type ConfigurationSummary } from "../api/configurations.js";
import { getEventPhaseGraph } from "../api/events.js";
import { getVenue } from "../api/spaces.js";
import { getClientEventSchedule } from "../api/client-event-schedule.js";
import { VENUE_TIME_ZONE } from "../pages/diary/lib/board-time.js";

export interface LinkedLayoutChoice {
  readonly configurationId: string;
  readonly name: string;
  readonly spaceName: string;
}

export interface EventLinkedLayouts {
  readonly eventName: string;
  readonly roomName: string | null;
  readonly layouts: readonly LinkedLayoutChoice[];
  readonly unavailableCount: number;
}

/** The summary endpoint's per-request ceiling. */
const SUMMARY_BATCH_SIZE = 100;
/** Parallel whole-layout reads when the summary endpoint is unavailable. */
const LEGACY_READ_BATCH_SIZE = 4;

/**
 * The summaries of an API deployed before GET /configurations/summaries, which
 * answers 400 (it reads "summaries" as a layout id): one whole-layout read per
 * reference, with forbidden and missing layouts absent, as the endpoint omits
 * them. Web and API deploy independently, so the web tolerates either order.
 */
async function legacyConfigSummaries(ids: readonly string[]): Promise<ConfigurationSummary[]> {
  const summaries: ConfigurationSummary[] = [];
  for (let offset = 0; offset < ids.length; offset += LEGACY_READ_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + LEGACY_READ_BATCH_SIZE);
    const results = await Promise.allSettled(batch.map((id) => getConfig(id)));
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") {
        if (result.reason instanceof ApiError && (result.reason.status === 403 || result.reason.status === 404)) continue;
        throw result.reason;
      }
      const config = result.value;
      if (config.id !== batch[index]) throw new Error("A linked layout's identity could not be verified.");
      summaries.push({ id: config.id, name: config.name, spaceId: config.spaceId, venueId: config.venueId });
    }
  }
  return summaries;
}

async function configSummaries(ids: readonly string[]): Promise<readonly ConfigurationSummary[]> {
  try {
    return await getConfigSummaries(ids);
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) return legacyConfigSummaries(ids);
    throw error;
  }
}

interface CandidateReference {
  readonly configurationId: string;
  readonly phaseRoomIds: ReadonlySet<string> | null;
}

function candidateConfigurations(graph: EventPhaseGraph): readonly CandidateReference[] {
  const eventId = graph.event.id;
  if (graph.phases.some((phase) => phase.eventId !== eventId)
    || graph.configurationLinks.some((link) => link.eventId !== eventId)
    || graph.layoutVariants.some((variant) => variant.eventId !== eventId)) {
    throw new Error("The event's layout references could not be verified.");
  }
  const variants = new Map(graph.layoutVariants.map((variant) => [variant.id, variant]));
  const ids = new Set<string>();
  for (const link of graph.configurationLinks) {
    const variant = link.layoutVariantId === null ? undefined : variants.get(link.layoutVariantId);
    if (link.layoutVariantId !== null && (variant === undefined || variant.configurationId !== link.configurationId)) {
      throw new Error("The event's linked variant could not be verified.");
    }
    if (variant?.status === "archived") continue;
    ids.add(link.configurationId);
  }
  for (const variant of graph.layoutVariants) {
    if (variant.status !== "archived" && variant.configurationId !== null) ids.add(variant.configurationId);
  }
  // A frozen manual phase can have a configuration before a named variant is
  // linked. Only its latest recorded snapshot is a current candidate; an older
  // frozen entry must not revive a superseded/stale phase association.
  const phases = new Map(graph.phases.map((phase) => [phase.id, phase]));
  const latest = new Map<string, EventPhaseGraph["phaseLayoutSnapshots"][number]>();
  for (const snapshot of graph.phaseLayoutSnapshots) {
    if (!phases.has(snapshot.eventPhaseId)) throw new Error("The event's phase reference could not be verified.");
    const previous = latest.get(snapshot.eventPhaseId);
    const versionTime = snapshot.frozenAt ?? snapshot.createdAt;
    if (previous === undefined || versionTime > (previous.frozenAt ?? previous.createdAt)
      || (versionTime === (previous.frozenAt ?? previous.createdAt) && snapshot.id > previous.id)) latest.set(snapshot.eventPhaseId, snapshot);
  }
  const phaseRoomsByConfig = new Map<string, Set<string>>();
  for (const snapshot of latest.values()) {
    const roomId = phases.get(snapshot.eventPhaseId)?.spaceId;
    if (snapshot.status !== "frozen" || snapshot.configurationId === null || roomId === null || roomId === undefined) continue;
    const rooms = phaseRoomsByConfig.get(snapshot.configurationId) ?? new Set<string>();
    rooms.add(roomId);
    phaseRoomsByConfig.set(snapshot.configurationId, rooms);
  }
  return [...new Set([...ids, ...phaseRoomsByConfig.keys()])].map((configurationId) => ({
    configurationId,
    // Explicit event links remain useful independently of any one phase's
    // room. Snapshot-only provenance must still agree with the live phase room.
    phaseRoomIds: ids.has(configurationId) ? null : phaseRoomsByConfig.get(configurationId) ?? new Set<string>(),
  }));
}

/** A same-room configuration from a different event cannot be offered to
 * the phase handoff just because the URL included this event's id. */
export function hasEventLayout(graph: EventPhaseGraph, configId: string, spaceId: string): boolean {
  try {
    return candidateConfigurations(graph).some(ref => ref.configurationId === configId
      && (ref.phaseRoomIds === null || ref.phaseRoomIds.has(spaceId)));
  } catch { return false; }
}

/** Resolve only event-owned references through the authenticated configuration API. */
export async function resolveEventLinkedLayouts(input: {
  readonly eventId: string;
  readonly venueSlug?: string;
  readonly spaceSlug: string | null;
  readonly isCurrent: () => boolean;
  readonly customer?: boolean;
}): Promise<EventLinkedLayouts> {
  const assertCurrent = (): void => { if (!input.isCurrent()) throw new Error("Layout request superseded."); };
  if (!EventIdSchema.safeParse(input.eventId).success) throw new Error("Invalid event link.");
  assertCurrent();
  if (input.customer === true) {
    const schedule = await getClientEventSchedule(input.eventId);
    assertCurrent();
    if (schedule.event.id !== input.eventId || schedule.venue.id !== schedule.event.venueId) throw new Error("The requested event could not be verified.");
    const venue = await getVenue(schedule.venue.id);
    assertCurrent();
    if (venue.id !== schedule.venue.id || (input.venueSlug !== undefined && venue.slug !== input.venueSlug)) throw new Error("The event does not belong to the requested venue.");
    const rooms = venue.spaces.filter((space) => space.venueId === venue.id);
    const requestedRoom = input.spaceSlug === null ? undefined : rooms.find((space) => space.slug === input.spaceSlug);
    if (input.spaceSlug !== null && requestedRoom === undefined) throw new Error("The requested room is not in this event's venue.");
    const roomIds = new Set(rooms.map((room) => room.id));
    return {
      eventName: eventDisplayName(schedule.event, schedule.venue.timezone),
      roomName: requestedRoom?.name ?? null,
      layouts: schedule.layouts.filter((layout) => roomIds.has(layout.space.id) && (requestedRoom === undefined || layout.space.id === requestedRoom.id))
        .map((layout) => ({ configurationId: layout.id, name: layout.name, spaceName: layout.space.name })),
      unavailableCount: 0,
    };
  }
  const graph = await getEventPhaseGraph(input.eventId);
  assertCurrent();
  if (graph.event.id !== input.eventId) throw new Error("The requested event could not be verified.");
  const candidates = candidateConfigurations(graph);
  const venue = await getVenue(graph.event.venueId);
  assertCurrent();
  if (venue.id !== graph.event.venueId || (input.venueSlug !== undefined && venue.slug !== input.venueSlug)) {
    throw new Error("The event does not belong to the requested venue.");
  }
  const rooms = venue.spaces.filter((space) => space.venueId === venue.id);
  const requestedRoom = input.spaceSlug === null ? undefined : rooms.find((room) => room.slug === input.spaceSlug);
  if (input.spaceSlug !== null && requestedRoom === undefined) throw new Error("The requested room is not in this event's venue.");
  const eligibleRooms = new Map(rooms.filter((room) => requestedRoom === undefined || room.id === requestedRoom.id).map((room) => [room.id, room]));
  let unavailableCount = 0;
  const layouts: LinkedLayoutChoice[] = [];
  // One summary read per 100 references, not a whole layout (objects and
  // thumbnail) per reference. A layout the caller may not open, or that no
  // longer exists, is absent and counted unavailable; any request failure
  // means the full choice set is not yet known.
  for (let offset = 0; offset < candidates.length; offset += SUMMARY_BATCH_SIZE) {
    assertCurrent();
    const batch = candidates.slice(offset, offset + SUMMARY_BATCH_SIZE);
    let summaries: readonly ConfigurationSummary[];
    try {
      summaries = await configSummaries(batch.map((candidate) => candidate.configurationId));
    } catch {
      throw new Error("Some linked layouts could not be checked. Retry to load the complete choice.");
    }
    assertCurrent();
    const byId = new Map(summaries.map((summary) => [summary.id, summary]));
    for (const reference of batch) {
      const config = byId.get(reference.configurationId);
      if (config === undefined) {
        unavailableCount += 1;
        continue;
      }
      const room = eligibleRooms.get(config.spaceId);
      if (config.venueId !== venue.id || room === undefined
        || (reference.phaseRoomIds !== null && !reference.phaseRoomIds.has(config.spaceId))) continue;
      layouts.push({ configurationId: config.id, name: config.name, spaceName: room.name });
    }
  }
  // An event stored without a name is called by its occasion and the venue's day.
  const eventName = eventDisplayName(graph.event, venue.timezone ?? VENUE_TIME_ZONE);
  return { eventName, roomName: requestedRoom?.name ?? null, layouts, unavailableCount };
}
