import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { Link, useNavigate } from "react-router-dom";
import { z } from "zod";
import { CLIENT_HOME_PLAN_LIMIT, ConfigurationIdSchema, SpaceIdSchema, VenueIdSchema, type ClientHome } from "@omnitwin/types";
import { studioFurnishes } from "@omnitwin/types/plan-rooms";
import { useAuthStore } from "../../stores/auth-store.js";
import { STILL_HERE_MS } from "../../stores/editor-store.js";
import { resolveEventLinkedLayouts, type EventLinkedLayouts } from "../../lib/event-linked-layouts.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ArrivalCurtainLift } from "../shared/ArrivalCurtainLift.js";
import { LongWaitStatus } from "../shared/LongWait.js";
import { canReadInternalEventData, customerEventPath, isCustomerRole } from "../../lib/event-access.js";
import { authRouteWithReturnTo } from "../../lib/auth-return.js";
import { EVENT_WRITE_ROLES, hasRole } from "../../lib/role-capabilities.js";
import { api, ApiError } from "../../api/client.js";
import { getEventPhaseGraph, linkEventConfiguration } from "../../api/events.js";
import { getVenue } from "../../api/spaces.js";
import { getClientHome } from "../../api/client-home.js";
import { askStudio, studioPlanAddress } from "../../lib/studio-open.js";
import { newOperationId } from "../../lib/operation-id.js";
import { saveMayHaveLanded } from "../../lib/unheard-save.js";
import {
  eventLayoutSignOutsOf, eventLayoutStartKey, forgetEventLayoutStart, keepEventLayoutStart, readEventLayoutStart,
} from "../../lib/event-layout-starts.js";

interface Props {
  readonly eventId: string;
  readonly venueSlug?: string;
  readonly spaceSlug: string | null;
  readonly carriedSearch: string;
}
interface Result {
  readonly key: string;
  readonly data: EventLinkedLayouts | null;
  readonly failed: boolean;
}
function authKey(state: ReturnType<typeof useAuthStore.getState>): string {
  return JSON.stringify([state.isLoading, state.isAuthenticated, state.user?.id,
    state.user?.venueId, state.user?.role, state.user?.platformRole]);
}


// ---------------------------------------------------------------------------
// Starting a layout for an event that has none in this room (staff only).
//
// In a room that Trades Hall Studio furnishes, while the site has that planner
// open and the platform makes plans of its kind, it is started there
// (startInStudio): one request makes the plan, names it after the event and
// links it, or does nothing, and an event with a layout in the room is given no
// other, whoever presses and wherever. So nothing is kept of such a press, and
// the next one is safe whenever it comes. All that follows is of the older way,
// for every other room and for as long as that planner is not open.
//
// Today's signed-in routes make it in two requests: POST /configurations makes
// the layout, POST /events/:id/configuration-links links it. The second is
// idempotent on the server; the first is not, so a press is followed through
// to its end before another can begin:
// - in this tab, every screen for the same person, event and room follows the
//   one press under way: a screen left and opened again joins it;
// - in the browser's other tabs, a press waits for it (Web Locks) and then
//   reads what it did;
// - what a press has done is kept on this device (lib/event-layout-starts),
//   and used for a day at most, with the time it asked for the layout. It is
//   removed once the layout is linked, the ask is refused or a linked layout
//   is found, and when its person signs out. That time is cleared when the
//   API answers the ask; an ask with no answer keeps it, as the API may still
//   be making the layout. A press that finds an ask from the last minute with
//   no answer (the page was reloaded, the answer was lost, or the browser has
//   no Web Locks) waits for it. Any other press whose answer never came back
//   is settled from the signed-in person's own plans (GET /client-home,
//   newest first) before anything is made again: a plan that was not there
//   before that press, in this room, under the name it was given, is the one
//   it made.
// Every press reads what is kept before its first request, so that one that
// stops early says what is known of an earlier press's layout (AFTER_EARLIER)
// and never that none was made.
// A layout linked to the event meanwhile, by a colleague or another tab, is
// opened instead of making another, or of linking one made here and not yet
// linked beside it. Where the browser has no Web Locks (a page not served
// securely), the kept time covers a press only from its ask, not its reads
// before it. A press on another device while one here is still out, by the
// same person or a colleague, can make a second layout and link it too:
// nothing here can see it. A press after its person signed out with the one
// before it not settled can make a second as well, as what was kept of that
// one went with them. Only a key on the create route closes either.
// ---------------------------------------------------------------------------

interface Person {
  readonly role: string;
  readonly venueId: string | null;
  readonly platformRole: string;
}

/**
 * Who may start a layout for an event: the route that links it (POST
 * /events/:id/configuration-links) admits `canWriteEvents` at the event's
 * venue, that is a platform administrator, or the venue's staff, managers and
 * administrators (EVENT_WRITE_ROLES) at their own venue. Never a customer.
 */
export function startsEventLayouts(user: Person | null, eventVenueId: string): boolean {
  if (user === null) return false;
  if (user.platformRole === "admin") return true;
  return user.venueId === eventVenueId && hasRole(EVENT_WRITE_ROLES, user.role);
}

/**
 * How long an ask with no answer is waited for (here, or by a press in another tab): a minute. That is past the API's
 * limits on the same request: no wait of its for the database is queued past 20 s from its arrival, and its socket
 * closes after 30 s of silence (api/src/db/connection-wait.ts, api/src/index.ts). Those bound its waiting, not its
 * work: the API sets no limit on how long a request works, and the create is two short statements. So an ask held up
 * longer (a held lock, a stalled link to the database) could still make its layout after a later press made another;
 * only a key on the create route closes that.
 */
const ASK_LIMIT_MS = 60_000;
/** Within this of now, either way: a clock set back is not taken to make an old time recent, or a new one old for long. */
const within = (at: number, span: number): boolean => Math.abs(Date.now() - at) < span;

const StartRecordSchema = z.object({
  version: z.literal(1),
  userId: z.string().min(1),
  name: z.string().min(1).max(200),
  /** When the press first asked (milliseconds since 1970): what bounds how long it is kept. */
  since: z.number().int().nonnegative(),
  /** The person's own plans before the layout was asked for. */
  before: z.array(z.string()).max(CLIENT_HOME_PLAN_LIMIT),
  /** When the layout was asked for, until the API answers that ask; an ask with no answer keeps it. */
  askedAt: z.number().int().nonnegative().nullable(),
  /** The layout made, once its answer has come back. */
  configurationId: ConfigurationIdSchema.nullable(),
}).strict();
type StartRecord = z.infer<typeof StartRecordSchema>;

const CreatedLayoutSchema = z.object({ id: ConfigurationIdSchema, spaceId: SpaceIdSchema, venueId: VenueIdSchema });

/** This person's own kept press, still in its day (lib/event-layout-starts), or null. */
function readStartRecord(key: string, userId: string): StartRecord | null {
  const kept = readEventLayoutStart(key, userId);
  const stored = StartRecordSchema.safeParse(kept.stored).data ?? null;
  const remembered = StartRecordSchema.safeParse(kept.remembered).data ?? null;
  // A record that names the layout made knows more than one that does not.
  if (remembered !== null && remembered.configurationId !== null) return remembered;
  return stored ?? remembered;
}

/** The layout an earlier press made, if its answer was lost: new since that press, in this room, under its name. */
function madeByEarlierPress(record: StartRecord, home: ClientHome, eventId: string, roomId: string): string | null {
  const before = new Set(record.before);
  return home.plans.find((plan) => !before.has(plan.id) && plan.space.id === roomId && plan.name === record.name
    && (plan.eventId === null || plan.eventId === eventId))?.id ?? null;
}

/** What is known of the layout an earlier press asked for: made, as its answer came back; or asked for, and nobody can say. */
type Earlier = "made" | "asked";
const earlierOf = (record: StartRecord | null): Earlier | null => (record === null ? null : record.configurationId === null ? "asked" : "made");

/** Where a press stopped, and so what is true after it. */
type StopReason = "unreached" | "nothing-made" | "answer-lost" | "under-way" | "busy" | "too-many" | "not-opened" | "gone" | "gone-made" | "gone-unknown"
  | "link-unknown" | "link-refused" | "refused" | "signed-out";
const STOP_WORDS: Readonly<Record<StopReason, string>> = {
  unreached: "No layout was made: no answer came back. Check the connection, then try again.",
  "nothing-made": "No layout was made. Try again.",
  "answer-lost": "It is not known whether the layout was made. Try again in a minute: it opens the layout if it was made, rather than making a second.",
  "under-way": "A start from a moment ago is still waiting for its answer. Try again in a minute: it will not make a second layout.",
  busy: "Venviewer has had more requests from here in the last minute than it takes. Try again in a minute: nothing will be made twice.",
  "too-many": "No layout was made: more have been started from here in the last hour than Venviewer takes. Try again later.",
  "not-opened": "This event has a layout in this room by now, but it could not be opened here. Try again to open it.",
  gone: "No layout was made: this event or its room has changed since this page opened. Check again to see it as it is now.",
  "gone-made": "The layout was made and is saved under the event's name, but this event or its room has changed since this page opened. Check again to see the event as it is now.",
  "gone-unknown": "It is not known whether the layout was made, and this event or its room has changed since this page opened. Check again to see the event as it is now.",
  "link-unknown": "The layout was made, but it is not known whether it is linked to this event. Try again to link it and open it.",
  "link-refused": "The layout was made, but it could not be linked to this event. It is saved under the event's name, and Find in your workspace opens it.",
  refused: "This account cannot start a layout for this event.",
  "signed-out": "You have been signed out. Sign in again, then start the layout.",
};
/**
 * A press that stops before it asks for anything has made nothing itself, but an earlier one may have. These are the
 * stops whose words say that no layout was made, each with the one that is true instead once an earlier press made it
 * or may have. The other stops say nothing of a layout made or not, and stand.
 */
const AFTER_EARLIER: Readonly<Partial<Record<StopReason, Readonly<Record<Earlier, StopReason>>>>> = {
  unreached: { made: "link-unknown", asked: "answer-lost" },
  "nothing-made": { made: "link-unknown", asked: "answer-lost" },
  gone: { made: "gone-made", asked: "gone-unknown" },
};
/** The event is no longer as this screen read it: the words name Check again. */
const EVENT_CHANGED: ReadonlySet<StopReason> = new Set<StopReason>(["gone", "gone-made", "gone-unknown"]);
/** After these the start is not offered again on this screen: the account may not, it must sign in first, or the link is out of date. */
const START_WITHDRAWN: ReadonlySet<StopReason> = new Set<StopReason>(["refused", "link-refused", "signed-out", ...EVENT_CHANGED]);
/**
 * What a refusal from the API means for a press, by the status its routes answer: 401 a session that has run out
 * (api/client.ts), 403 an account refused, 404 an event, venue or room no longer there (the event's routes, the
 * venue's, "Space not found" from POST /configurations), 429 the API's limit of requests a minute (api/src/index.ts).
 */
function refusalOf(error: unknown): StopReason | null {
  if (!(error instanceof ApiError)) return null;
  switch (error.status) {
    case 401: return "signed-out";
    case 403: return "refused";
    case 404: return "gone";
    case 429: return "busy";
    default: return null;
  }
}
/** The API answered, and did nothing: a refusal, by the rule the planner's saves go by (any 4xx but a 408). */
const isRefusal = (error: unknown): boolean => !saveMayHaveLanded(error);
/**
 * A request before the ask stopped, so nothing was made: said as no answer, and the connection the thing to check, only
 * where no answer came (api/client.ts's NETWORK_ERROR); a server's failure or another refusal names no cause.
 */
const nothingMade = (error: unknown): StopReason => (error instanceof ApiError && error.code === "NETWORK_ERROR" ? "unreached" : "nothing-made");
class StartStopped extends Error {
  /** `earlier`: what the screen then knows of a layout made or asked for here, for the next press to go by. */
  constructor(readonly reason: StopReason, readonly earlier: Earlier | null = null) { super(STOP_WORDS[reason]); }
}
class StartSuperseded extends Error {}

type StartOutcome =
  | { readonly kind: "open"; readonly configurationId: string }
  /** A plan of Trades Hall Studio, which is a page of its own. */
  | { readonly kind: "studio"; readonly planId: string }
  | { readonly kind: "found"; readonly data: EventLinkedLayouts };

/** The presses under way in this tab, by person, event and room: a screen for the same one follows it, never pressing again. */
const startsUnderWay = new Map<string, Promise<StartOutcome>>();

/**
 * Runs a press's asking and linking while presses in the browser's other tabs
 * wait for it (Web Locks, one per event and room). A browser without them has
 * the kept record's time instead. A press kept waiting longer than an ask is
 * waited for is told that one is under way. The work is told whether there
 * was another tab's press to wait for: that one may have made the layout,
 * and nothing is kept of it once it has been linked.
 */
async function underStartLock(name: string, work: (waitedForAnother: boolean) => Promise<StartOutcome>): Promise<StartOutcome> {
  const host: { readonly locks?: LockManager | null } = navigator;
  const locks = host.locks ?? null;
  if (locks === null) return work(false);
  const waiting = new AbortController();
  const limit = window.setTimeout(() => { waiting.abort(); }, ASK_LIMIT_MS);
  const done: { outcome: StartOutcome | null } = { outcome: null };
  try {
    const waitsForAnother = (await locks.query()).held?.some((lock) => lock.name === name) === true;
    await locks.request(name, { signal: waiting.signal }, async () => {
      window.clearTimeout(limit);
      done.outcome = await work(waitsForAnother);
    });
  } catch (error) {
    if (error instanceof StartStopped || error instanceof StartSuperseded || !waiting.signal.aborted) throw error;
    throw new StartStopped("under-way", "asked");
  } finally {
    window.clearTimeout(limit);
  }
  if (done.outcome === null) throw new StartStopped("answer-lost", "asked");
  return done.outcome;
}

/** Refusals that say no plan of Studio's kind is made here now, or that this API does not know of one for an event: nothing was made, and the older way is open. */
const NOT_BEGUN_THERE: ReadonlySet<string> = new Set(["SAVING_NOT_OPEN", "ROOM_NOT_FURNISHED", "VALIDATION_ERROR"]);
const MadePlanSchema = z.object({ id: ConfigurationIdSchema });

/** Starts it in Trades Hall Studio. Null: it is not started there, and nothing was made. */
async function startInStudio(input: {
  readonly eventId: string;
  readonly venueSlug: string;
  readonly spaceSlug: string;
  /** A press before this one asked for a layout and heard nothing of it. */
  readonly askedBefore: boolean;
  /** What is linked to the event in this room now. */
  readonly linked: () => Promise<EventLinkedLayouts>;
}): Promise<StartOutcome | null> {
  const { eventId, venueSlug, spaceSlug } = input;
  if (!studioFurnishes(venueSlug, spaceSlug)) return null;
  const studio = await askStudio();
  // Asked for before with no answer, it was asked for there: only a site that says no turns the next press to the older
  // way, and not the slow connection that lost the answer. The older way would make a second one beside it.
  if (studio === "closed" || (studio === "unknown" && !input.askedBefore)) return null;
  const id = newOperationId();
  try {
    const made = await api.post("/plans", { id, venueSlug, spaceSlug, eventId }, undefined, MadePlanSchema);
    return { kind: "studio", planId: made.id };
  } catch (error) {
    if (!isRefusal(error)) throw new StartStopped("answer-lost", "asked");
    const code = error instanceof ApiError ? error.code : null;
    if (code !== null && NOT_BEGUN_THERE.has(code)) return null;
    // The making of plans is counted by the hour (PLAN_MAKING_LIMIT, api/src/routes/plan-save-routes.ts).
    if (error instanceof ApiError && error.status === 429) throw new StartStopped("too-many");
    // A colleague's, or the one that an earlier press made and got no answer for.
    if (code !== "EVENT_HAS_LAYOUT") throw error;
  }
  let data: EventLinkedLayouts;
  try {
    data = await input.linked();
  } catch (error) {
    // There is one, as the platform has just said: none of the words for a press that made nothing are true of it.
    if (error instanceof StartSuperseded || refusalOf(error) !== null) throw error;
    throw new StartStopped("not-opened");
  }
  if (data.layouts.length === 0) throw new StartStopped("gone");
  return { kind: "found", data };
}

async function startEventLayout(input: {
  readonly eventId: string;
  readonly venueSlug?: string;
  readonly spaceSlug: string;
  /** The room, as the screen read it under that address. */
  readonly roomId: string;
  readonly name: string;
  readonly user: Person & { readonly id: string };
  /** What this screen's last stop knew of a layout made or asked for here: another tab may have settled it since, and nothing is kept of it then. */
  readonly earlier: Earlier | null;
  /** Still the person who pressed, and not one signing out: a press for anyone else stops, and links nothing. */
  readonly samePerson: () => boolean;
}): Promise<StartOutcome> {
  const current = <T,>(value: T): T => { if (!input.samePerson()) throw new StartSuperseded(); return value; };
  const { roomId } = input;
  const key = eventLayoutStartKey(input.eventId, roomId);
  const keptPress = (): StartRecord | null => readStartRecord(key, input.user.id);
  /** What is known of a layout made or asked for before this press. */
  let earlier = earlierOf(keptPress()) ?? input.earlier;
  /** A stop before this press asked for anything, or one that made nothing: nothing was made by it, and of an earlier press's layout it says what is known. */
  const stopped = (error: unknown): StartStopped | StartSuperseded => {
    if (error instanceof StartSuperseded) return error;
    // It knows itself what became of what this press asked for.
    if (error instanceof StartStopped && error.earlier !== null) return error;
    const why = error instanceof StartStopped ? error.reason : refusalOf(error) ?? nothingMade(error);
    earlier = earlierOf(keptPress()) ?? earlier;
    if (earlier === null) return new StartStopped(why);
    // Signed out since: what was kept of that layout went with it, so the next press can keep no promise made of it.
    return input.samePerson() ? new StartStopped(AFTER_EARLIER[why]?.[earlier] ?? why, earlier) : new StartSuperseded();
  };

  const linkedNow = async (): Promise<EventLinkedLayouts> => current(await resolveEventLinkedLayouts({
    eventId: input.eventId, spaceSlug: input.spaceSlug, isCurrent: input.samePerson,
    ...(input.venueSlug === undefined ? {} : { venueSlug: input.venueSlug }),
  }));

  let eventVenueId: string;
  try {
    const graph = current(await getEventPhaseGraph(input.eventId));
    // Read again at the press: an event, venue or room no longer as the screen read it makes nothing.
    if (graph.event.id !== input.eventId) throw new StartStopped("gone");
    if (!startsEventLayouts(input.user, graph.event.venueId)) throw new StartStopped("refused");
    eventVenueId = graph.event.venueId;
    const venue = current(await getVenue(eventVenueId));
    if (venue.id !== eventVenueId || (input.venueSlug !== undefined && venue.slug !== input.venueSlug)) throw new StartStopped("gone");
    const room = venue.spaces.find((space) => space.venueId === eventVenueId && space.slug === input.spaceSlug);
    // Nor is another room, given the address since, taken for the one on the screen.
    if (room?.id !== roomId) throw new StartStopped("gone");
    // A press of the older way that is kept here is settled the way it began.
    if (keptPress() === null) {
      const there = current(await startInStudio({ eventId: input.eventId, venueSlug: venue.slug, spaceSlug: input.spaceSlug, askedBefore: earlier !== null, linked: linkedNow }));
      if (there !== null) return there;
    }
  } catch (error) {
    throw stopped(error);
  }

  return underStartLock(key, async (waitedForAnother): Promise<StartOutcome> => {
    if (!input.samePerson()) throw new StartSuperseded();
    /** Signing out, in this tab or another, takes what is kept of a press off the device while it is still under way. */
    const isKept = (): boolean => keptPress() !== null;
    /** How far the press has come: nothing of it is put back once it has been taken off the device. */
    const note = (record: StartRecord): void => { if (isKept()) keepEventLayoutStart(key, record); };
    /** A stop whose words say what the next press will do, which it can only while this one is kept for it to read. */
    const whileKept = (why: StopReason, known: Earlier): StartStopped | StartSuperseded => (isKept() ? new StartStopped(why, known) : new StartSuperseded());
    const kept = keptPress();
    earlier = earlierOf(kept) ?? earlier ?? (waitedForAnother ? "asked" : null);
    let configurationId = kept?.configurationId ?? null;
    // An ask from the last minute with no answer (this page before a reload, a lost answer, or another tab) is waited for, never repeated.
    if (kept !== null && kept.askedAt !== null && within(kept.askedAt, ASK_LIMIT_MS)) throw new StartStopped("under-way", "asked");
    try {
      // A layout linked here since the screen was read is opened, whatever is kept: none is made again, and none linked beside it.
      const now = await linkedNow();
      if (now.layouts.length > 0) {
        forgetEventLayoutStart(key);
        return { kind: "found", data: now };
      }
    } catch (error) {
      throw stopped(error);
    }
    if (configurationId === null) {
      let home: ClientHome;
      try {
        home = current(await getClientHome());
      } catch (error) {
        throw stopped(error);
      }
      configurationId = kept === null ? null : madeByEarlierPress(kept, home, input.eventId, roomId);
      let record = kept;
      if (configurationId === null) {
        const asked: StartRecord = { version: 1, userId: input.user.id, name: input.name, since: kept?.since ?? Date.now(),
          before: home.plans.map((plan) => plan.id), askedAt: Date.now(), configurationId: null };
        record = asked;
        keepEventLayoutStart(key, asked);
        let made: z.infer<typeof CreatedLayoutSchema>;
        try {
          made = await api.post("/configurations", { spaceId: roomId, venueId: eventVenueId, name: input.name, layoutStyle: "custom" },
            undefined, CreatedLayoutSchema);
        } catch (error) {
          // Without a refusal the API may still be making it: the ask stays as it was kept, so a press in the next
          // minute waits for it, and one after that settles it from the person's plans first.
          if (!isRefusal(error)) throw whileKept("answer-lost", "asked");
          // A refusal made nothing.
          forgetEventLayoutStart(key);
          throw new StartStopped(refusalOf(error) ?? "nothing-made");
        }
        if (made.spaceId !== roomId || made.venueId !== eventVenueId) {
          note({ ...asked, askedAt: null });
          throw whileKept("answer-lost", "asked");
        }
        configurationId = made.id;
      }
      if (record !== null) note({ ...record, askedAt: null, configurationId });
    }

    if (!input.samePerson()) throw new StartSuperseded();
    try {
      await linkEventConfiguration(input.eventId, { configurationId, linkType: "source_configuration" });
    } catch (error) {
      // The layout stays kept on this device, so the next press that may link it does, and makes no other.
      const why = refusalOf(error);
      throw whileKept(why === "signed-out" || why === "busy" ? why : isRefusal(error) ? "link-refused" : "link-unknown", "made");
    }
    forgetEventLayoutStart(key);
    return { kind: "open", configurationId };
  });
}

interface StartState {
  readonly key: string;
  readonly working: boolean;
  readonly stopped: StopReason | null;
  /** What that stop knew of a layout made or asked for here. */
  readonly earlier: Earlier | null;
  /** The button's name while it works: the one it had when pressed, so the status beside it is the one news a screen reader hears. */
  readonly name: string;
}

/** The screen a followed press is shown on now: the newest to show it, with its own sign-in and address. */
interface Shown {
  readonly key: string;
  readonly auth: string;
  readonly search: string;
}

const START_NAME = "Start a layout for this event";
const WORKING_NAME = "Starting the layout…";

/**
 * The polite status that says the work once to a screen reader. Its words go in after its first render: a screen
 * that joins a press under way puts it in while the work is already showing, and a region put in already holding its
 * words is not reliably read.
 */
function WorkSaid({ words }: { readonly words: string }): ReactElement {
  const [inPage, setInPage] = useState(false);
  useEffect(() => { setInPage(true); }, []);
  return <p className="vv-sr-only" role="status" aria-live="polite">{inPage ? words : ""}</p>;
}

/** Event links resolve their own saved plans; they never enter anonymous bootstrap. */
export function EventLinkedPlannerBootstrap({ eventId, venueSlug, spaceSlug, carriedSearch }: Props): ReactElement {
  const auth = useAuthStore();
  const authorizationKey = authKey(auth);
  const operational = canReadInternalEventData(auth);
  const customer = !operational && isCustomerRole(auth.user?.role);
  const navigate = useNavigate();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [start, setStart] = useState<StartState | null>(null);
  /** The presses this screen follows, each with where it is shown now, so that none is followed twice and each ends where it is seen. */
  const followed = useRef(new Map<Promise<StartOutcome>, Shown>());
  const mounted = useRef(true);
  const panel = useRef<HTMLElement>(null);
  /** The control on this screen that had the keyboard when a press ended: if the end takes it away, the keyboard goes to the way on, not the bare page. */
  const handBack = useRef<Element | null>(null);
  const requestKey = JSON.stringify([eventId, venueSlug, spaceSlug, carriedSearch, authorizationKey, retry]);
  const latestKey = useRef(requestKey);
  useLayoutEffect(() => { latestKey.current = requestKey; }, [requestKey]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Only where the control that had the keyboard has gone (the start, or Check again): never taken from one that still has it.
  useLayoutEffect(() => {
    const had = handBack.current;
    if (had === null) return;
    handBack.current = null;
    if (had.isConnected) return;
    // The control its words name, where they name one; otherwise the first on the screen.
    const wayOn = panel.current?.querySelector<HTMLElement>("[data-way-on]") ?? panel.current?.querySelector<HTMLElement>("a[href], button");
    wayOn?.focus();
  });
  const search = carriedSearch.length === 0 ? "" : `?${carriedSearch}`;
  const signInPath = authRouteWithReturnTo("/login", `${venueSlug === undefined ? "/plan" : `/v/${encodeURIComponent(venueSlug)}/plan`}${search}`);

  useEffect(() => {
    if (auth.isLoading || !auth.isAuthenticated || auth.user === null) return;
    if (!operational && !customer) {
      setResult({ key: requestKey, data: null, failed: true });
      return;
    }
    let cancelled = false;
    const isCurrent = (): boolean => !cancelled && latestKey.current === requestKey
      && authKey(useAuthStore.getState()) === authorizationKey;
    setResult(null);
    void resolveEventLinkedLayouts({ eventId, venueSlug, spaceSlug, isCurrent, ...(customer ? { customer: true } : {}) })
      .then((data) => {
        if (!isCurrent()) return;
        setResult({ key: requestKey, data, failed: false });
        const single = data.layouts.length === 1 ? data.layouts[0] : undefined;
        if (single !== undefined) void navigate({ pathname: `/plan/${single.configurationId}`, search }, { replace: true });
      })
      .catch(() => {
        if (isCurrent()) setResult({ key: requestKey, data: null, failed: true });
      });
    return () => { cancelled = true; };
  }, [auth.isAuthenticated, auth.isLoading, auth.user, authorizationKey, customer, eventId, navigate, operational, requestKey, search, spaceSlug, venueSlug]);

  const current = result?.key === requestKey ? result : null;
  const data = current?.data ?? null;
  const openChoice = (configurationId: string): void => {
    if (latestKey.current !== requestKey || authKey(useAuthStore.getState()) !== authorizationKey || current === null
      || current.data === null || !current.data.layouts.some((layout) => layout.configurationId === configurationId)) return;
    void navigate({ pathname: `/plan/${configurationId}`, search }, { replace: true });
  };
  const opsPath = customer ? customerEventPath(eventId) : `/ops/events/${encodeURIComponent(eventId)}`;
  // Offered to the venue's own team where the link names the room; the press checks the event's venue again.
  const offersStart = operational && spaceSlug !== null && auth.user !== null
    && (auth.user.platformRole === "admin" || hasRole(EVENT_WRITE_ROLES, auth.user.role));
  // Whose press, for which event and room: every screen for the same one follows the press under way.
  const pressTarget = auth.user === null || spaceSlug === null ? null : JSON.stringify([auth.user.id, eventId, venueSlug ?? null, spaceSlug]);
  const startHere = start?.key === requestKey ? start : null;
  const stoppedWhy = startHere === null ? null : startHere.stopped;
  const working = startHere?.working === true;
  // Refused or signed out, the start is not offered again here; stopped otherwise, Try again checks for a linked layout first.
  const startOffered = offersStart && (stoppedWhy === null || !START_WITHDRAWN.has(stoppedWhy));
  const signInAgain = offersStart && stoppedWhy === "signed-out";
  // With a start (or the way back to one) offered it leads on a row of its own, and the other actions share the row below it.
  const shared = startOffered || signInAgain ? { flex: "1 1 auto" } : undefined;

  /**
   * Shows a press under way on this screen and, once only, what came of it, on the screen that shows it last: a screen
   * may show the same press under a newer key (its address or Check again changed it), and the press ends there.
   * Whatever happens, its work stops showing with it.
   */
  const follow = (press: Promise<StartOutcome>, key: string, name: string): void => {
    setStart({ key, working: true, stopped: null, earlier: null, name });
    const already = followed.current.has(press);
    followed.current.set(press, { key, auth: authorizationKey, search });
    if (already) return;
    const here = (shown: Shown): boolean => mounted.current && latestKey.current === shown.key && authKey(useAuthStore.getState()) === shown.auth;
    /**
     * As the press ends, the control on the screen showing it that has the keyboard, whichever it is: a stop can take
     * away Check again as well as the start, and the keyboard on either then goes to the way on.
     */
    const keepKeyboard = (shown: Shown | undefined): void => {
      const at = document.activeElement;
      if (shown !== undefined && here(shown) && at !== null && panel.current?.contains(at) === true) handBack.current = at;
    };
    const end = (next: (shown: Shown) => StartState | null): Shown | null => {
      const shown = followed.current.get(press) ?? null;
      followed.current.delete(press);
      if (shown !== null) setStart((state) => (state?.key === shown.key ? next(shown) : state));
      return shown;
    };
    void press.then((outcome) => {
      if (outcome.kind === "studio") {
        const at = followed.current.get(press);
        if (at === undefined || !here(at)) {
          end(() => null);
          return;
        }
        // In this page's place, so that Back does not come to it. The work goes on showing until Studio's page is there; where
        // somebody stays, as when they press Stop, the plan's own address in the app says what there is to say.
        window.location.replace(studioPlanAddress(outcome.planId));
        window.setTimeout(() => {
          const still = end(() => null);
          if (still !== null && here(still)) void navigate({ pathname: `/plan/${outcome.planId}`, search: still.search }, { replace: true });
        }, STILL_HERE_MS);
        return;
      }
      keepKeyboard(followed.current.get(press));
      const at = end(() => null);
      if (at === null || !here(at)) return;
      const open = (configurationId: string): void => { void navigate({ pathname: `/plan/${configurationId}`, search: at.search }, { replace: true }); };
      if (outcome.kind === "open") {
        open(outcome.configurationId);
        return;
      }
      setResult({ key: at.key, data: outcome.data, failed: false });
      const single = outcome.data.layouts.length === 1 ? outcome.data.layouts[0] : undefined;
      if (single !== undefined) open(single.configurationId);
    }, (error: unknown) => {
      const stop = error instanceof StartSuperseded ? null : error instanceof StartStopped ? error : new StartStopped("answer-lost", "asked");
      keepKeyboard(followed.current.get(press));
      end((at) => (stop === null ? null : { key: at.key, working: false, stopped: stop.reason, earlier: stop.earlier, name }));
    });
  };

  // A screen opened again while its press is under way (left and come back, the link opened again, or the same screen
  // under a newer key) joins that press, its button named for the work it shows.
  useEffect(() => {
    if (!offersStart || pressTarget === null) return;
    const underWay = startsUnderWay.get(pressTarget);
    if (underWay !== undefined) follow(underWay, requestKey, WORKING_NAME);
    // follow is this render's own, and is read again whenever the press to join could change.
  }, [offersStart, pressTarget, requestKey]);

  const startLayout = (): void => {
    const user = useAuthStore.getState().user;
    // The start is shown only where the link names the room, and then the answer holds that room.
    if (working || !offersStart || pressTarget === null || user === null || data === null || data.roomId === null || data.layouts.length > 0) return;
    const pressedAs = stoppedWhy !== null ? "Try again" : START_NAME;
    const underWay = startsUnderWay.get(pressTarget);
    if (underWay !== undefined) {
      follow(underWay, requestKey, pressedAs);
      return;
    }
    const pressedBy = authorizationKey;
    const signOuts = eventLayoutSignOutsOf(user.id);
    const target = pressTarget;
    const name = data.eventName.trim().slice(0, 200);
    const press: Promise<StartOutcome> = startEventLayout({
      eventId, ...(venueSlug === undefined ? {} : { venueSlug }), spaceSlug, roomId: data.roomId, name: name.length === 0 ? "Event layout" : name,
      user, earlier: startHere?.earlier ?? null, samePerson: () => authKey(useAuthStore.getState()) === pressedBy && eventLayoutSignOutsOf(user.id) === signOuts,
    }).finally(() => { if (startsUnderWay.get(target) === press) startsUnderWay.delete(target); });
    startsUnderWay.set(target, press);
    follow(press, requestKey, pressedAs);
  };

  return <main className="vv-route-state" aria-label="Event layout selection">
    <ArrivalCurtainLift />
    <section ref={panel} className="vv-state-panel" aria-labelledby="event-layout-heading">
      <p className="vv-state-kicker">Event planner</p>
      {auth.isLoading ? <>
        <h1 id="event-layout-heading">Opening the event's layouts</h1>
        <LongWaitStatus>Checking your account…</LongWaitStatus>
      </> : !auth.isAuthenticated || auth.user === null ? <>
        <h1 id="event-layout-heading">Sign in to open this event's layouts</h1>
        <p>This link opens saved venue plans. Sign in, then return to the event link.</p>
        <Link className="vv-button primary" to={signInPath}>Sign in</Link>
      </> : current?.failed === true ? <>
        <h1 id="event-layout-heading">Could not open this event's layouts</h1>
        <p role="alert">We could not verify this event's saved layouts, room and access. Retry or return to your workspace.</p>
        <div className="vv-state-actions"><button className="vv-button primary" type="button" onClick={() => { setRetry((value) => value + 1); }}>Retry</button><Link className="vv-button" to={operational ? "/dashboard" : "/"}>{operational ? "Return to workspace" : "Venviewer home"}</Link></div>
      </> : data === null || data.layouts.length === 1 ? <>
        <h1 id="event-layout-heading">Opening the event's layouts</h1>
        <ActivityStatus>Checking linked saved layouts…</ActivityStatus>
      </> : <>
        <h1 id="event-layout-heading">{data.layouts.length === 0 ? "No linked layout for this room" : "Choose a saved layout"}</h1>
        <p>{data.eventName}{data.roomName === null ? "" : ` · ${data.roomName}`}</p>
        {data.layouts.length === 0 ? <p>No accessible saved layout is linked to this event{data.roomName === null ? "" : " in this room"}. {customer ? "You can view your event schedule or ask your venue team to connect a saved layout." : startOffered || signInAgain ? "A layout started here belongs to this event and opens in the planner." : "Review the event operations or ask a venue planner to link a saved layout."}</p> : <>
          <p>This event has several saved layouts. Choose the one you want to open.</p>
          <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 12 }}>
            {data.layouts.map((layout) => <li key={layout.configurationId}>
              <button className="vv-button" type="button" aria-label={`Open ${layout.name}`} onClick={() => { openChoice(layout.configurationId); }}
                style={{ width: "100%", whiteSpace: "normal", textAlign: "left", display: "grid", gap: 4 }}>
                <strong>{layout.name}</strong><span>{layout.spaceName}</span>
              </button>
            </li>)}
          </ul>
        </>}
        {data.unavailableCount > 0 && <p>Some linked layouts are unavailable to this account.</p>}
        {/* The news of a stop reads first: the screen's own ink, a step heavier than the description above it. One
            region, there from the start of the screen: a notice put in already holding its words is not reliably read. */}
        {data.layouts.length === 0 && offersStart && <p role="alert" className={stoppedWhy === null ? "vv-sr-only" : undefined}
          style={stoppedWhy === null ? undefined : { color: "var(--vv-forest)", fontWeight: 600 }}>{stoppedWhy === null ? "" : STOP_WORDS[stoppedWhy]}</p>}
        {/* Said once to a screen reader while the start works: the button keeps the keyboard and its name, and shows the words. */}
        {data.layouts.length === 0 && startOffered && <WorkSaid words={working ? WORKING_NAME : ""} />}
        <div className="vv-state-actions">
          {data.layouts.length === 0 && startOffered && <button className="vv-button primary" type="button" onClick={startLayout}
            aria-disabled={working} aria-busy={working} aria-label={working ? startHere.name : undefined} style={{ gap: 8, flex: "1 1 100%" }}>
            {working && <ActivityIndicator size={18} />}
            {working ? WORKING_NAME : stoppedWhy !== null ? "Try again" : START_NAME}
          </button>}
          {data.layouts.length === 0 && signInAgain && <Link className="vv-button primary" to={signInPath} style={{ flex: "1 1 100%" }}>Sign in</Link>}
          <Link className="vv-button" to={opsPath} style={shared}>{customer ? "View event schedule" : "Open event operations"}</Link>
          {/* Marked unavailable while the start works, never switched off: a switched-off control drops the keyboard. */}
          {(!startOffered || stoppedWhy === null) && !signInAgain && <button className="vv-button" type="button" aria-disabled={working || undefined} data-way-on={(stoppedWhy !== null && EVENT_CHANGED.has(stoppedWhy)) || undefined} style={shared}
            onClick={() => { if (!working) setRetry((value) => value + 1); }}>Check again</button>}
        </div>
      </>}
    </section>
  </main>;
}
