// ---------------------------------------------------------------------------
// Hold hygiene (T-491; Canon §3 — the wedge).
//
// Pure functions, no side effects, no clock reads.
//
// resequenceHolds: given the SURVIVING active holds of one space whose ranges
// overlapped a departed hold, reassign contiguous ranks from 1 preserving
// joint ties, and name everyone promoted to 1st option — the "MacLeod wedding
// is now 1st option — tell them" ping payload. The caller applies the rank
// changes in the same transaction as the exit and surfaces the promotions;
// notification delivery is P1.
//
// computeHoldReminderInstants: the T-7/T-3/T-1 schedule core. The reminder
// JOB (scheduler + Resend delivery) is deliberately NOT built in this slice —
// Canon §12 phases it into P1; this pure core exists so that job has a tested
// heart to call. Instant arithmetic (exact multiples of 24h) keeps the
// schedule stable across Europe/London DST folds.
// ---------------------------------------------------------------------------

export interface LadderHold {
  readonly id: string;
  readonly title: string;
  readonly ownerUserId: string | null;
  readonly rank: number | null;
  readonly jointFlag: boolean;
  readonly createdAt: Date;
}

export interface ResequenceChange {
  readonly id: string;
  readonly fromRank: number | null;
  readonly toRank: number;
}

export interface PromotedHold {
  readonly id: string;
  readonly title: string;
  readonly ownerUserId: string | null;
}

export interface ResequenceResult {
  readonly changes: readonly ResequenceChange[];
  readonly promotedToFirst: readonly PromotedHold[];
}

function ladderOrder(a: LadderHold, b: LadderHold): number {
  if (a.rank !== b.rank) {
    if (a.rank === null) return 1;
    if (b.rank === null) return -1;
    return a.rank - b.rank;
  }
  const byCreated = a.createdAt.getTime() - b.createdAt.getTime();
  if (byCreated !== 0) return byCreated;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Says which holds keep the option they have, whatever the numbering says. */
export type KeepsPlace = (hold: LadderHold) => boolean;

/** The holds by the places they stand at, first to last. Holds at one option
 *  share their place when any of them is marked joint: the Diary marks only the
 *  one that is made beside another. Level with no mark, as some are stored from
 *  before places were judged, each stands on its own. */
function placesOf(sorted: readonly LadderHold[], keeps: KeepsPlace): readonly (readonly LadderHold[])[] {
  const places: LadderHold[][] = [];
  for (const hold of sorted) {
    const shared = hold.rank !== null && sorted.some((other) => other.rank === hold.rank && other.jointFlag);
    const place = shared
      ? places.find((members) => members.some((member) => member.rank === hold.rank && keeps(member) === keeps(hold)))
      : undefined;
    if (place === undefined) places.push([hold]);
    else place.push(hold);
  }
  return places;
}

/**
 * Close a contested slot up: each place takes the next number from 1, the
 * holds that share one go on sharing it, and holds with no option join the
 * back by creation time. A hold only ever moves up: two left level by mistake
 * stay level, or, where the place ahead of them is free, the older takes it.
 *
 * Those named by `keeps` stand where they are, and the ones behind them are
 * numbered on from there. Deterministic for any input order.
 */
export function resequenceHolds(holds: readonly LadderHold[], keeps: KeepsPlace = () => false): ResequenceResult {
  const changes: ResequenceChange[] = [];
  const promotedToFirst: PromotedHold[] = [];

  let next = 1;
  for (const place of placesOf([...holds].sort(ladderOrder), keeps)) {
    const [first] = place;
    if (first === undefined) continue;
    if (keeps(first)) {
      next = Math.max(next, (first.rank ?? 0) + 1);
      continue;
    }
    const toRank = first.rank === null ? next : Math.min(first.rank, next);
    for (const hold of place) {
      if (hold.rank === toRank) continue;
      changes.push({ id: hold.id, fromRank: hold.rank, toRank });
      if (toRank === 1) promotedToFirst.push({ id: hold.id, title: hold.title, ownerUserId: hold.ownerUserId });
    }
    next = toRank + 1;
  }

  return { changes, promotedToFirst };
}

export interface WindowedLadderHold extends LadderHold {
  readonly startsAt: Date;
  readonly endsAt: Date;
}

/**
 * Component-scoped resequencing after a hold exits (review finding: pairwise
 * overlap with the departed hold is the WRONG ladder relation).
 *
 * The survivors of one space are clustered into connected components of
 * their own overlap graph (half-open intervals; touching edges contest
 * nothing and stay separate). Every component containing at least one member
 * that overlapped the departed window is one contested slot and is
 * resequenced independently from rank 1 — so an overlap CHAIN promotes
 * contiguously even when its tail never touched the departed hold, and two
 * clusters bridged only by the departed hold each gain their own 1st option.
 * Components in unrelated windows are untouched.
 *
 * A hold only ever moves up: a morning's 1st option and an evening's, with a
 * hold for the whole day behind both, are one component, and numbering it from
 * 1 would make one of the two 2nd because some other hold left. Each keeps its
 * option instead.
 *
 * `stayedId` names the departed hold itself when it left its place but not the
 * room: it is counted where it stands now, among the survivors, and is not by
 * itself a reason to renumber the holds it stands beside there. `keeps` is as
 * in resequenceHolds.
 */
export function resequenceLaddersAfterExit(
  survivors: readonly WindowedLadderHold[],
  departed: { readonly startsAt: Date; readonly endsAt: Date },
  stayedId: string | null = null,
  keeps: KeepsPlace = () => false,
): ResequenceResult {
  const sorted = [...survivors].sort((a, b) => {
    const byStart = a.startsAt.getTime() - b.startsAt.getTime();
    if (byStart !== 0) return byStart;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const departedStart = departed.startsAt.getTime();
  const departedEnd = departed.endsAt.getTime();

  const changes: ResequenceChange[] = [];
  const promotedToFirst: PromotedHold[] = [];

  let clusterMembers: WindowedLadderHold[] = [];
  let clusterEnd = Number.NEGATIVE_INFINITY;
  let clusterTouchesDeparted = false;

  const flush = (): void => {
    if (clusterMembers.length === 0 || !clusterTouchesDeparted) return;
    const result = resequenceHolds(clusterMembers, keeps);
    changes.push(...result.changes);
    promotedToFirst.push(...result.promotedToFirst);
  };

  for (const survivor of sorted) {
    const startMs = survivor.startsAt.getTime();
    const endMs = survivor.endsAt.getTime();
    if (clusterMembers.length > 0 && startMs >= clusterEnd) {
      flush();
      clusterMembers = [];
      clusterEnd = Number.NEGATIVE_INFINITY;
      clusterTouchesDeparted = false;
    }
    clusterMembers.push(survivor);
    clusterEnd = Math.max(clusterEnd, endMs);
    if (survivor.id !== stayedId && startMs < departedEnd && departedStart < endMs) {
      clusterTouchesDeparted = true;
    }
  }
  flush();

  return { changes, promotedToFirst };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_DAYS_BEFORE = [7, 3, 1] as const;

export interface HoldReminderInstant {
  readonly daysBefore: (typeof REMINDER_DAYS_BEFORE)[number];
  readonly at: Date;
}

/** T-7 / T-3 / T-1 reminder instants before a hold's decision date. The
 *  caller filters instants already in the past — this core has no clock. */
export function computeHoldReminderInstants(decisionAt: Date): readonly HoldReminderInstant[] {
  return REMINDER_DAYS_BEFORE.map((daysBefore) => ({
    daysBefore,
    at: new Date(decisionAt.getTime() - daysBefore * DAY_MS),
  }));
}
