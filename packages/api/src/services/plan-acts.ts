import { and, asc, desc, eq, inArray, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import { eventDisplayName, resolveRotaTimeZone, studioFurnishes } from "@omnitwin/types";
import { PLAN_AROUND_ACTS, type PlanAct, type PlanActLayout } from "@omnitwin/types/plan-around";
import { configurationLayoutRevisions, configurations, eventPhases, events, phaseLayoutSnapshots, spaces, venues } from "../db/schema.js";
import type { PlanHistoryEntry } from "@omnitwin/types/plan-earlier";
import type { PlanRecord, Transaction } from "./plan-access.js";
import { DOCUMENT_VERSIONS } from "./plan-save-admit.js";
import { isRoomFlip } from "./phase-layout-snapshot.js";

// ---------------------------------------------------------------------------
// The acts of an event, and the layouts they go by
//
// A layout is chosen for an act on its own (routes/phase-layout-snapshots.ts),
// and that writes no link between the event and the plan. The act goes by what
// was last chosen for it, by the rule of the setup sheet and the day board
// (linkedEventIds, services/hallkeeper-sheet-v2-data.ts): a layout that is
// still there, of the room that the act is in now.
//
// Whoever asks has been let in before, and is of the venue or the platform.
// ---------------------------------------------------------------------------

/** What was last chosen for each of these acts. An older choice never brings back an act that has gone on to another layout. */
const lastChosen = (tx: Transaction, acts: SQL) => tx.selectDistinctOn([phaseLayoutSnapshots.eventPhaseId], {
  actId: phaseLayoutSnapshots.eventPhaseId,
  planId: phaseLayoutSnapshots.configurationId,
  status: phaseLayoutSnapshots.status,
  planRevision: phaseLayoutSnapshots.planRevision,
  /** The time of the plan's last change as it was chosen. */
  madeFrom: sql<string | null>`${phaseLayoutSnapshots.payload} ->> 'createdFromConfigurationUpdatedAt'`.as("made_from"),
  chosenAt: sql<Date>`coalesce(${phaseLayoutSnapshots.frozenAt}, ${phaseLayoutSnapshots.createdAt})`.mapWith(phaseLayoutSnapshots.createdAt).as("chosen_at"),
})
  .from(phaseLayoutSnapshots)
  .where(acts)
  .orderBy(phaseLayoutSnapshots.eventPhaseId, desc(sql`coalesce(${phaseLayoutSnapshots.frozenAt}, ${phaseLayoutSnapshots.createdAt})`), desc(phaseLayoutSnapshots.id))
  .as("last_chosen");

/** Every act that this plan was ever chosen for. */
const everOf = (tx: Transaction, planId: string): SQL => inArray(
  phaseLayoutSnapshots.eventPhaseId,
  tx.select({ id: phaseLayoutSnapshots.eventPhaseId }).from(phaseLayoutSnapshots).where(eq(phaseLayoutSnapshots.configurationId, planId)),
);

/** What the venue calls an event that no longer goes ahead. */
const CALLED_OFF = ["cancelled", "lost"] as const;
export const isCalledOff = ({ status }: { readonly status: string }): boolean => (CALLED_OFF as readonly string[]).includes(status);

/** The acts that go by this plan now, in the order of their event's day. Nobody sets up for an event that is called off, so none of its acts goes by anything. */
async function actsThatGoBy(tx: Transaction, plan: PlanRecord) {
  const chosen = lastChosen(tx, everOf(tx, plan.id));
  return tx.select({
    event: { id: events.id, name: events.name, eventType: events.eventType, startsAt: events.startsAt }, timezone: venues.timezone,
    actId: eventPhases.id, name: eventPhases.name, planRevision: chosen.planRevision, madeFrom: chosen.madeFrom,
  })
    .from(chosen)
    .innerJoin(eventPhases, and(eq(eventPhases.id, chosen.actId), eq(eventPhases.spaceId, plan.space.id)))
    .innerJoin(events, and(eq(events.id, eventPhases.eventId), eq(events.venueId, plan.venue.id), isNull(events.deletedAt), notInArray(events.status, [...CALLED_OFF])))
    .innerJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(chosen.planId, plan.id), eq(chosen.status, "frozen")))
    .orderBy(asc(events.startsAt), asc(events.id), asc(eventPhases.sortOrder), asc(eventPhases.id));
}

/** The events with an act that goes by this plan. */
export const eventsByTheirActs = async (tx: Transaction, plan: PlanRecord): Promise<readonly string[]> =>
  [...new Set((await actsThatGoBy(tx, plan)).map(({ event }) => event.id))];

/**
 * The version of this plan that was chosen. What was chosen before versions were written down is of the version that
 * stands, where nothing of the plan has changed since. Else it is not known, and none is made up for it.
 */
const versionOf = (plan: PlanRecord, { planRevision, madeFrom }: { readonly planRevision: number | null; readonly madeFrom: string | null }): number | null =>
  planRevision ?? (madeFrom === plan.updatedAt.toISOString() ? plan.revision : null);

/** The acts that go by each version of this plan. */
export async function actsByVersion(tx: Transaction, plan: PlanRecord): Promise<ReadonlyMap<number, PlanHistoryEntry["acts"]>> {
  const acts = new Map<number, PlanHistoryEntry["acts"]>();
  for (const act of await actsThatGoBy(tx, plan)) {
    const revision = versionOf(plan, act);
    if (revision === null) continue;
    acts.set(revision, [...acts.get(revision) ?? [], { id: act.actId, name: act.name, eventId: act.event.id, eventName: eventDisplayName(act.event, resolveRotaTimeZone(act.timezone)) }]);
  }
  return acts;
}

const ROOM = sql`jsonb_build_array(${configurationLayoutRevisions.payload} #> '{document,room}', ${configurationLayoutRevisions.payload} #> '{document,counts,plannedGuests}')`;

/** How a version that was chosen stands to the plan as it is. `from`: the first version that whoever asks is shown. */
async function standingOf(tx: Transaction, plan: PlanRecord, from: number | null, revision: number | null): Promise<Pick<PlanActLayout, "revision" | "hasChanged">> {
  if (revision === null) return { revision, hasChanged: true };
  const [kept] = await tx.select({
    there: sql<readonly number[] | null>`array_agg(${configurationLayoutRevisions.revision})`,
    rooms: sql<number>`count(DISTINCT ${ROOM})::int`,
  }).from(configurationLayoutRevisions).where(and(
    eq(configurationLayoutRevisions.configurationId, plan.id), inArray(configurationLayoutRevisions.revision, [revision, plan.revision]),
    inArray(configurationLayoutRevisions.source, [...DOCUMENT_VERSIONS]),
  ));
  const there = kept?.there ?? [];
  return {
    revision: from !== null && revision >= from && there.includes(revision) ? revision : null,
    // A note, or a word about the event, changes the plan and not its room. A version that is not there cannot be held against it.
    hasChanged: revision !== plan.revision && !(there.length === 2 && kept?.rooms === 1),
  };
}

export type Standing = (revision: number | null) => Promise<Pick<PlanActLayout, "revision" | "hasChanged">>;
/** The same, asked of the database once for each version however many acts go by it. */
export function standingsOf(tx: Transaction, plan: PlanRecord, from: number | null): Standing {
  const known = new Map<number | null, ReturnType<Standing>>();
  return (revision) => {
    const asked = known.get(revision) ?? standingOf(tx, plan, from, revision);
    known.set(revision, asked);
    return asked;
  };
}

/** The acts of an event that have a room, and what each goes by. */
export async function readActs(tx: Transaction, plan: PlanRecord, eventId: string, standing: Standing): Promise<PlanAct[]> {
  const chosen = lastChosen(tx, inArray(phaseLayoutSnapshots.eventPhaseId, tx.select({ id: eventPhases.id }).from(eventPhases).where(eq(eventPhases.eventId, eventId))));
  const rows = await tx.select({
    act: { id: eventPhases.id, name: eventPhases.name, templateKey: eventPhases.templateKey, startsAt: eventPhases.startsAt },
    room: { id: spaces.id, name: spaces.name, slug: spaces.slug },
    layout: { id: configurations.id, name: configurations.name, planFormat: configurations.planFormat },
    chosen: { status: chosen.status, planRevision: chosen.planRevision, madeFrom: chosen.madeFrom, at: chosen.chosenAt },
  }).from(eventPhases)
    .innerJoin(spaces, and(eq(spaces.id, eventPhases.spaceId), eq(spaces.venueId, plan.venue.id), isNull(spaces.deletedAt)))
    .leftJoin(chosen, eq(chosen.actId, eventPhases.id))
    .leftJoin(configurations, and(
      eq(configurations.id, chosen.planId), eq(configurations.venueId, plan.venue.id), eq(configurations.spaceId, eventPhases.spaceId), isNull(configurations.deletedAt),
    ))
    .where(eq(eventPhases.eventId, eventId))
    .orderBy(asc(eventPhases.sortOrder), asc(eventPhases.id)).limit(PLAN_AROUND_ACTS);
  const acts: PlanAct[] = [];
  for (const { act, room, layout, chosen: last } of rows) {
    if (isRoomFlip(act)) continue;
    const opensHere = studioFurnishes(plan.venue.slug, room.slug);
    const goesBy = async (): Promise<Pick<PlanActLayout, "isThisPlan" | "revision" | "isShown" | "hasChanged">> => {
      // Versions are looked at in Studio alone, and only of a plan that it keeps.
      if (layout?.id !== plan.id) return { isThisPlan: false, revision: null, isShown: opensHere && layout?.planFormat === 2, hasChanged: false };
      const stands = await standing(versionOf(plan, { planRevision: last?.planRevision ?? null, madeFrom: last?.madeFrom ?? null }));
      return { isThisPlan: true, isShown: stands.revision !== null, ...stands };
    };
    acts.push({
      id: act.id, name: act.name, startsAt: act.startsAt?.toISOString() ?? null, roomName: room.name, isThisRoom: room.id === plan.space.id,
      layout: layout === null || last === null || last.status !== "frozen" ? null
        : { planId: layout.id, name: layout.name, opensHere, chosenAt: last.at.toISOString(), ...await goesBy() },
    });
  }
  return acts;
}
