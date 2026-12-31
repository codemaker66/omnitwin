import { STUDIO_FURNISHED_ROOMS, studioFurnishes } from "@omnitwin/types/plan-rooms";
import { z } from "zod";
import { ApiError, api } from "../api/client.js";
import { listVenues } from "../api/spaces.js";
import { resolvePlannerVenue } from "./planner-venue-resolution.js";
import { STUDIO_ANSWER_LIMIT_MS, askStudio, studioPlanAddress } from "./studio-open.js";

// ---------------------------------------------------------------------------
// Where a new plan is begun
//
// `/plan` and `/plan?space=<room>` are the planner's addresses everywhere: on
// the front door, a room's page, the staff's header and in old bookmarks. So
// they stay as they are, and what stands behind them decides. A new plan is
// begun in Trades Hall Studio when all of these are so:
//
// - Studio furnishes the room (@omnitwin/types/plan-rooms);
// - the site says that Studio's pages are open (lib/studio-open.ts);
// - the platform makes such plans at present, which is the switch that is
//   closed when anything is wrong with keeping them;
// - this browser keeps something for the site, or nobody could come back to it.
//
// Without a yes to each, in time, the planner that was asked for goes on as it
// always did. Somebody who has laid out a plan in Studio with this browser is
// not given an empty room in its place: they need no new plan, so only the
// site is asked, and where it does not say yes the page says that instead.
// ---------------------------------------------------------------------------

/** Where it opens. "here": this planner has it. "unknown": nobody has said. "closed": what they laid out is in Studio, and the site says that Studio is not open. */
export type WhereItOpens = { readonly there: string } | "here" | "unknown" | "closed";

const NewPlansSchema = z.object({ open: z.boolean() });

/** Whether the platform makes Studio's plans now; null where it has not said so in time. Never throws. */
async function newPlansAreMade(): Promise<boolean | null> {
  const limit = new AbortController();
  const timer = setTimeout(() => { limit.abort(); }, STUDIO_ANSWER_LIMIT_MS);
  try {
    return (await api.getPublic("/plans/new", NewPlansSchema, limit.signal)).open;
  } catch (error) {
    // An older platform has no such answer, and makes none. Any other trouble says nothing of them.
    return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429 ? false : null;
  } finally {
    clearTimeout(timer);
  }
}

// What the bridge between Studio and the platform keeps in this browser (packages/studio-bridge, core/records): the plans
// that were begun there, by one person or with nobody signed in, and who was signed in last. `workedAt` is null for a plan
// with nothing in it.
const BRIDGE_KEYS = "vv:bridge:1:";
const NOBODY = "anonymous";

function begunThereBy(person: string): readonly number[] {
  const kept: unknown = JSON.parse(window.localStorage.getItem(`${BRIDGE_KEYS}begun/${encodeURIComponent(person)}`) ?? "[]");
  if (!Array.isArray(kept)) return [];
  return (kept as readonly unknown[]).flatMap((plan) => {
    const workedAt: unknown = typeof plan === "object" && plan !== null && "workedAt" in plan ? plan.workedAt : null;
    const at = typeof workedAt === "string" ? Date.parse(workedAt) : Number.NaN;
    return Number.isNaN(at) ? [] : [at];
  });
}

/** When they last worked on a plan in Studio with this browser. Null where they never have: a plan with nothing in it is no reason to come back. */
export function lastWorkInStudio(isSignedIn: boolean): number | null {
  try {
    const somebody = isSignedIn ? window.localStorage.getItem(`${BRIDGE_KEYS}person`) : null;
    const times = [...begunThereBy(NOBODY), ...somebody === null ? [] : begunThereBy(somebody)];
    return times.length === 0 ? null : Math.max(...times);
  } catch {
    return null;
  }
}

/** Studio begins no plan in a browser that keeps nothing for the site: whoever comes back would be given another each time. This planner works there. */
function keepsSomething(): boolean {
  const key = "vv:planner:keeps";
  try {
    window.localStorage.setItem(key, "1");
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

const aTurnLater = (): Promise<null> => new Promise((resolve) => { setTimeout(resolve, 0, null); });

interface Asking {
  /** "Start a new plan" was pressed: another one, whatever was begun in this browser before. */
  readonly another: boolean;
  /** They have laid something out in Studio, and it is that plan that opens. */
  readonly goesBack: boolean;
}

/** Asks the site and the platform at once, but not the platform where the site has said no already. A no is not kept waiting for anybody else. */
async function whereItIsBegun({ another, goesBack }: Asking): Promise<WhereItOpens> {
  if (!keepsSomething()) return "here";
  const site = askStudio(), early = await Promise.race([site, aTurnLater()]);
  const areMade = goesBack || (early !== null && early !== "open") ? Promise.resolve(true) : newPlansAreMade();
  const studio = early ?? await site;
  if (studio !== "open") return studio === "unknown" ? "unknown" : goesBack ? "closed" : "here";
  const isMade = await areMade;
  return isMade === null ? "unknown" : isMade ? { there: studioPlanAddress(another ? "new" : "last") } : "here";
}

export interface StudioStart {
  /** When they last worked on the plan that Studio would open; null where it would be a new one. */
  readonly workedAt: number | null;
  /** Never throws, and answers in time. Asked again, it asks everybody again. */
  readonly ask: () => Promise<WhereItOpens>;
}

/**
 * "unknown" is passed on only where this planner must not begin a plan in its place: for somebody whose plan is in Studio,
 * and for whoever has been sent there once already. Anybody else goes on here.
 */
function startOf(another: boolean, isSignedIn: boolean, asks: (asking: Asking) => Promise<WhereItOpens>): StudioStart {
  const workedAt = another ? null : lastWorkInStudio(isSignedIn), goesBack = workedAt !== null;
  let hasLed = false;
  return {
    workedAt,
    ask: async () => {
      const where = await asks({ another, goesBack });
      if (typeof where === "object") hasLed = true;
      return where === "unknown" && !hasLed && !goesBack ? "here" : where;
    },
  };
}

export interface NewPlanRoom {
  readonly venueSlug: string;
  readonly spaceSlug: string;
  readonly another: boolean;
  readonly isSignedIn: boolean;
}

/** Studio's way of beginning a plan in this room; null where Studio does not furnish it. */
export function studioStart({ venueSlug, spaceSlug, another, isSignedIn }: NewPlanRoom): StudioStart | null {
  return studioFurnishes(venueSlug, spaceSlug) ? startOf(another, isSignedIn, whereItIsBegun) : null;
}

/**
 * The same for a first visitor, from the address alone, before this planner has looked for the room: the venue is the one
 * that this planner would open there, by its own rule. Whatever is wrong with it, this planner says it in its own words.
 */
export function firstPlanStart({ venueSlug, spaceSlug, another }: {
  /** The venue that the address names; undefined where it names none. */
  readonly venueSlug: string | undefined;
  readonly spaceSlug: string;
  readonly another: boolean;
}): StudioStart | null {
  if (!STUDIO_FURNISHED_ROOMS.some((room) => room.spaceSlug === spaceSlug)) return null;
  return startOf(another, false, async (asking) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLate = new Promise<null>((resolve) => { timer = setTimeout(resolve, STUDIO_ANSWER_LIMIT_MS, null); });
    // The list that this planner reads first too, so nothing is asked twice.
    const isFurnished = listVenues({ shared: true }).then((venues) => {
      const found = resolvePlannerVenue(venues, venueSlug, null);
      return found.status === "resolved" && studioFurnishes(found.venue.slug, spaceSlug);
    }, () => null);
    try {
      const where = await whereItIsBegun(asking);
      if (typeof where !== "object") return where;
      const isIt = await Promise.race([isFurnished, tooLate]);
      return isIt === null ? "unknown" : isIt ? where : "here";
    } finally {
      clearTimeout(timer);
    }
  });
}

/** An asking that says first what is known already. */
export function knownFirst(known: WhereItOpens, ask: StudioStart["ask"]): StudioStart["ask"] {
  let first: WhereItOpens | null = known;
  return () => {
    const where = first;
    first = null;
    return where === null ? ask() : Promise.resolve(where);
  };
}

/**
 * The entry of the page's history at which it was settled that this planner has it: the first visitor's lead has asked, and
 * this planner, which has come since, does not ask the same again there.
 */
let settledHere: string | null = null;
export const settleHere = (entryKey: string): void => { settledHere = entryKey; };
export const isSettledHere = (entryKey: string): boolean => settledHere === entryKey;
