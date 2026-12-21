import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { Link, useNavigate } from "react-router-dom";
import { z } from "zod";
import { CLIENT_HOME_PLAN_LIMIT, ConfigurationIdSchema, SpaceIdSchema, VenueIdSchema, type ClientHome } from "@omnitwin/types";
import { useAuthStore } from "../../stores/auth-store.js";
import { resolveEventLinkedLayouts, type EventLinkedLayouts } from "../../lib/event-linked-layouts.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { ArrivalCurtainLift } from "../shared/ArrivalCurtainLift.js";
import { canReadInternalEventData, customerEventPath, isCustomerRole } from "../../lib/event-access.js";
import { authRouteWithReturnTo } from "../../lib/auth-return.js";
import { EVENT_WRITE_ROLES, hasRole } from "../../lib/role-capabilities.js";
import { api, ApiError } from "../../api/client.js";
import { getEventPhaseGraph, linkEventConfiguration } from "../../api/events.js";
import { getVenue } from "../../api/spaces.js";
import { getClientHome } from "../../api/client-home.js";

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
// Today's signed-in routes make it in two requests: POST /configurations makes
// the layout, POST /events/:id/configuration-links links it. The second is
// idempotent on the server; the first is not, so a press is followed through
// to its end before another can begin:
// - in this tab, every screen for the same person, event and room follows the
//   one press under way: a screen left and opened again joins it;
// - in the browser's other tabs, a press waits for it (Web Locks) and then
//   reads what it did;
// - what a press has done is kept on this device until the layout is linked,
//   with the time it asked for the layout until that answer comes back. A
//   press that finds a recent ask with no answer (the page was reloaded, or
//   the browser has no Web Locks) waits for it. Any other press whose answer
//   never came back is settled from the signed-in person's own plans (GET
//   /client-home, newest first) before anything is made again: a plan that was
//   not there before that press, in this room, under the name it was given, is
//   the one it made.
// A layout linked to the event meanwhile, by a colleague or another tab, is
// opened instead of making another. Two people pressing at once on two
// computers can still make two layouts: only a key on the create route
// closes that.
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

/** How long an ask with no answer may still be under way: the API ends a request after a minute (its requestTimeout). */
const ASK_LIMIT_MS = 60_000;

const StartRecordSchema = z.object({
  version: z.literal(1),
  userId: z.string().min(1),
  name: z.string().min(1).max(200),
  /** The person's own plans before the layout was asked for. */
  before: z.array(z.string()).max(CLIENT_HOME_PLAN_LIMIT),
  /** When the layout was asked for (milliseconds since 1970), until the press that asked hears back. */
  askedAt: z.number().int().nonnegative().nullable(),
  /** The layout made, once its answer has come back. */
  configurationId: ConfigurationIdSchema.nullable(),
}).strict();
type StartRecord = z.infer<typeof StartRecordSchema>;

const CreatedLayoutSchema = z.object({ id: ConfigurationIdSchema, spaceId: SpaceIdSchema, venueId: VenueIdSchema });

/** Where a press is kept on this device until its layout is linked. */
function eventLayoutStartKey(eventId: string, roomId: string): string {
  return `venviewer.eventLayoutStart.${eventId}.${roomId}`;
}
/** This tab's copy of a kept press, for when the browser refuses to store it. */
const startMemory = new Map<string, StartRecord>();

function readStartRecord(key: string, userId: string): StartRecord | null {
  let stored: unknown = null;
  try { const text = window.localStorage.getItem(key); stored = text === null ? null : JSON.parse(text) as unknown; } catch { stored = null; }
  const own = (value: unknown): StartRecord | null => {
    const parsed = StartRecordSchema.safeParse(value);
    return parsed.success && parsed.data.userId === userId ? parsed.data : null;
  };
  const kept = own(stored);
  const remembered = own(startMemory.get(key) ?? null);
  // A record that names the layout made knows more than one that does not.
  if (remembered !== null && remembered.configurationId !== null) return remembered;
  return kept ?? remembered;
}

function writeStartRecord(key: string, record: StartRecord | null): void {
  try {
    if (record === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(record));
    startMemory.delete(key);
  } catch {
    // The browser refused: the copy in memory stands for this tab.
    if (record === null) startMemory.delete(key);
    else startMemory.set(key, record);
  }
}

/** The layout an earlier press made, if its answer was lost: new since that press, in this room, under its name. */
function madeByEarlierPress(record: StartRecord, home: ClientHome, eventId: string, roomId: string): string | null {
  const before = new Set(record.before);
  return home.plans.find((plan) => !before.has(plan.id) && plan.space.id === roomId && plan.name === record.name
    && (plan.eventId === null || plan.eventId === eventId))?.id ?? null;
}

/** Where a press stopped, and so what is true after it. */
type StopReason = "nothing-made" | "answer-lost" | "under-way" | "not-linked" | "link-refused" | "refused" | "signed-out";
const STOP_WORDS: Readonly<Record<StopReason, string>> = {
  "nothing-made": "No layout was made. Check the connection and try again.",
  "answer-lost": "No answer came back, so the layout may have been made. Try again opens it rather than making a second.",
  "under-way": "A start from a moment ago is still waiting for its answer. Try again in a minute: it will not make a second layout.",
  "not-linked": "The layout was made but is not linked to this event yet. Try again links it and opens it.",
  "link-refused": "The layout was made, but this account cannot link it to this event. It is in your plans: ask the events team to link it.",
  refused: "This account cannot start a layout for this event.",
  "signed-out": "You have been signed out. Sign in again, then start the layout.",
};
/** After these the start is not offered again on this screen: the account may not, or must sign in first. */
const START_WITHDRAWN: ReadonlySet<StopReason> = new Set<StopReason>(["refused", "link-refused", "signed-out"]);
class StartStopped extends Error {
  constructor(readonly reason: StopReason) { super(STOP_WORDS[reason]); }
}
class StartSuperseded extends Error {}

type StartOutcome =
  | { readonly kind: "open"; readonly configurationId: string }
  | { readonly kind: "found"; readonly data: EventLinkedLayouts };

/** The presses under way in this tab, by person, event and room: a screen for the same one follows it, never pressing again. */
const startsUnderWay = new Map<string, Promise<StartOutcome>>();

/**
 * Runs a press's asking and linking while presses in the browser's other tabs
 * wait for it (Web Locks, one per event and room). A browser without them has
 * the kept record's time instead. A press kept waiting longer than an ask can
 * take is told that one is under way.
 */
async function underStartLock(name: string, work: () => Promise<StartOutcome>): Promise<StartOutcome> {
  const host: { readonly locks?: LockManager | null } = navigator;
  const locks = host.locks ?? null;
  if (locks === null) return work();
  const waiting = new AbortController();
  const limit = window.setTimeout(() => { waiting.abort(); }, ASK_LIMIT_MS);
  const done: { outcome: StartOutcome | null } = { outcome: null };
  try {
    await locks.request(name, { signal: waiting.signal }, async () => {
      window.clearTimeout(limit);
      done.outcome = await work();
    });
  } catch (error) {
    if (error instanceof StartStopped || error instanceof StartSuperseded || !waiting.signal.aborted) throw error;
    throw new StartStopped("under-way");
  } finally {
    window.clearTimeout(limit);
  }
  if (done.outcome === null) throw new StartStopped("answer-lost");
  return done.outcome;
}

async function startEventLayout(input: {
  readonly eventId: string;
  readonly venueSlug?: string;
  readonly spaceSlug: string;
  readonly name: string;
  readonly user: Person & { readonly id: string };
  /** Still the person who pressed: a press for anyone else stops, and links nothing. */
  readonly samePerson: () => boolean;
}): Promise<StartOutcome> {
  const current = <T,>(value: T): T => { if (!input.samePerson()) throw new StartSuperseded(); return value; };
  /** A session that has run out is told to sign in; a refused account, that it cannot. */
  const refusal = (error: unknown): StopReason | null => (!(error instanceof ApiError) ? null
    : error.status === 401 ? "signed-out" : error.status === 403 ? "refused" : null);
  const stopped = (error: unknown, otherwise: StopReason): StartStopped | StartSuperseded => (
    error instanceof StartStopped || error instanceof StartSuperseded ? error : new StartStopped(refusal(error) ?? otherwise));

  let roomId: string;
  let eventVenueId: string;
  try {
    const graph = current(await getEventPhaseGraph(input.eventId));
    if (graph.event.id !== input.eventId) throw new Error("The requested event could not be verified.");
    if (!startsEventLayouts(input.user, graph.event.venueId)) throw new StartStopped("refused");
    eventVenueId = graph.event.venueId;
    const venue = current(await getVenue(eventVenueId));
    if (venue.id !== eventVenueId || (input.venueSlug !== undefined && venue.slug !== input.venueSlug)) {
      throw new Error("The event does not belong to the requested venue.");
    }
    const room = venue.spaces.find((space) => space.venueId === eventVenueId && space.slug === input.spaceSlug);
    if (room === undefined) throw new Error("The requested room is not in this event's venue.");
    roomId = room.id;
  } catch (error) {
    throw stopped(error, "nothing-made");
  }

  const key = eventLayoutStartKey(input.eventId, roomId);
  return underStartLock(key, async (): Promise<StartOutcome> => {
    if (!input.samePerson()) throw new StartSuperseded();
    const earlier = readStartRecord(key, input.user.id);
    let configurationId = earlier?.configurationId ?? null;
    if (configurationId === null) {
      // An ask from a moment ago with no answer yet (this page before a reload, or another tab) is waited for, never repeated.
      if (earlier !== null && earlier.askedAt !== null && Date.now() - earlier.askedAt < ASK_LIMIT_MS) throw new StartStopped("under-way");
      let home: ClientHome;
      try {
        // A layout linked here since the screen was read is opened, never made again.
        const now = current(await resolveEventLinkedLayouts({
          eventId: input.eventId, spaceSlug: input.spaceSlug, isCurrent: input.samePerson,
          ...(input.venueSlug === undefined ? {} : { venueSlug: input.venueSlug }),
        }));
        if (now.layouts.length > 0) {
          writeStartRecord(key, null);
          return { kind: "found", data: now };
        }
        home = current(await getClientHome());
      } catch (error) {
        throw stopped(error, earlier === null ? "nothing-made" : "answer-lost");
      }
      configurationId = earlier === null ? null : madeByEarlierPress(earlier, home, input.eventId, roomId);
      let record = earlier;
      if (configurationId === null) {
        const asked: StartRecord = { version: 1, userId: input.user.id, name: input.name, before: home.plans.map((plan) => plan.id),
          askedAt: Date.now(), configurationId: null };
        record = asked;
        writeStartRecord(key, asked);
        let made: z.infer<typeof CreatedLayoutSchema>;
        try {
          made = await api.post("/configurations", { spaceId: roomId, venueId: eventVenueId, name: input.name, layoutStyle: "custom" },
            undefined, CreatedLayoutSchema);
        } catch (error) {
          // A refusal made nothing. Anything else may have made it: the next press settles that first.
          const refused = error instanceof ApiError && error.status >= 400 && error.status < 500;
          writeStartRecord(key, refused ? null : { ...asked, askedAt: null });
          throw new StartStopped(refusal(error) ?? (refused ? "nothing-made" : "answer-lost"));
        }
        if (made.spaceId !== roomId || made.venueId !== eventVenueId) {
          writeStartRecord(key, { ...asked, askedAt: null });
          throw new StartStopped("answer-lost");
        }
        configurationId = made.id;
      }
      if (record !== null) writeStartRecord(key, { ...record, askedAt: null, configurationId });
    }

    if (!input.samePerson()) throw new StartSuperseded();
    try {
      await linkEventConfiguration(input.eventId, { configurationId, linkType: "source_configuration" });
    } catch (error) {
      // The layout stays kept on this device, so the next press that may link it does, and makes no other.
      const refused = refusal(error);
      throw new StartStopped(refused === "refused" ? "link-refused" : refused ?? "not-linked");
    }
    writeStartRecord(key, null);
    return { kind: "open", configurationId };
  });
}

interface StartState {
  readonly key: string;
  readonly working: boolean;
  readonly stopped: StopReason | null;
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
  /** The presses this screen follows, so that none is followed twice. */
  const followed = useRef(new Set<Promise<StartOutcome>>());
  const mounted = useRef(true);
  const requestKey = JSON.stringify([eventId, venueSlug, spaceSlug, carriedSearch, authorizationKey, retry]);
  const latestKey = useRef(requestKey);
  useLayoutEffect(() => { latestKey.current = requestKey; }, [requestKey]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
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

  /** Shows a press under way on this screen and, once only, what came of it. Whatever happens, its work stops showing with it. */
  const follow = (press: Promise<StartOutcome>, key: string): void => {
    setStart({ key, working: true, stopped: null });
    if (followed.current.has(press)) return;
    followed.current.add(press);
    const here = (): boolean => mounted.current && latestKey.current === key && authKey(useAuthStore.getState()) === authorizationKey;
    const end = (next: StartState | null): void => {
      followed.current.delete(press);
      setStart((state) => (state?.key === key ? next : state));
    };
    void press.then((outcome) => {
      end(null);
      if (!here()) return;
      if (outcome.kind === "open") {
        void navigate({ pathname: `/plan/${outcome.configurationId}`, search }, { replace: true });
        return;
      }
      setResult({ key, data: outcome.data, failed: false });
      const single = outcome.data.layouts.length === 1 ? outcome.data.layouts[0] : undefined;
      if (single !== undefined) void navigate({ pathname: `/plan/${single.configurationId}`, search }, { replace: true });
    }, (error: unknown) => {
      end(error instanceof StartSuperseded ? null
        : { key, working: false, stopped: error instanceof StartStopped ? error.reason : "answer-lost" });
    });
  };

  // A screen opened again while its press is under way (left and come back, or the link opened again) joins that press.
  useEffect(() => {
    if (!offersStart || pressTarget === null) return;
    const underWay = startsUnderWay.get(pressTarget);
    if (underWay !== undefined) follow(underWay, requestKey);
    // follow is this render's own, and is read again whenever the press to join could change.
  }, [offersStart, pressTarget, requestKey]);

  const startLayout = (): void => {
    const user = useAuthStore.getState().user;
    if (working || !offersStart || pressTarget === null || user === null || data === null || data.layouts.length > 0) return;
    const underWay = startsUnderWay.get(pressTarget);
    if (underWay !== undefined) {
      follow(underWay, requestKey);
      return;
    }
    const pressedBy = authorizationKey;
    const target = pressTarget;
    const name = data.eventName.trim().slice(0, 200);
    const press: Promise<StartOutcome> = startEventLayout({
      eventId, ...(venueSlug === undefined ? {} : { venueSlug }), spaceSlug, name: name.length === 0 ? "Event layout" : name,
      user, samePerson: () => authKey(useAuthStore.getState()) === pressedBy,
    }).finally(() => { if (startsUnderWay.get(target) === press) startsUnderWay.delete(target); });
    startsUnderWay.set(target, press);
    follow(press, requestKey);
  };

  return <main className="vv-route-state" aria-label="Event layout selection">
    <ArrivalCurtainLift />
    <section className="vv-state-panel" aria-labelledby="event-layout-heading">
      <p className="vv-state-kicker">Event planner</p>
      {auth.isLoading ? <>
        <h1 id="event-layout-heading">Opening the event's layouts</h1>
        <ActivityStatus>Checking your account…</ActivityStatus>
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
        {/* The news of a stop reads first: the screen's own ink, a step heavier than the description above it. */}
        {data.layouts.length === 0 && offersStart && stoppedWhy !== null
          && <p role="alert" style={{ color: "var(--vv-forest)", fontWeight: 600 }}>{STOP_WORDS[stoppedWhy]}</p>}
        {/* Said once to a screen reader while the start works: the button keeps the focus and shows the same words. */}
        {data.layouts.length === 0 && startOffered && <p className="vv-sr-only" role="status" aria-live="polite">{working ? "Starting the layout…" : ""}</p>}
        <div className="vv-state-actions">
          {data.layouts.length === 0 && startOffered && <button className="vv-button primary" type="button" onClick={startLayout}
            aria-disabled={working} aria-busy={working} style={{ gap: 8, flex: "1 1 100%" }}>
            {working && <ActivityIndicator size={18} />}
            {working ? "Starting the layout…" : stoppedWhy !== null ? "Try again" : "Start a layout for this event"}
          </button>}
          {data.layouts.length === 0 && signInAgain && <Link className="vv-button primary" to={signInPath} style={{ flex: "1 1 100%" }}>Sign in</Link>}
          <Link className="vv-button" to={opsPath} style={shared}>{customer ? "View event schedule" : "Open event operations"}</Link>
          {(!startOffered || stoppedWhy === null) && !signInAgain && <button className="vv-button" type="button" disabled={working} style={shared}
            onClick={() => { setRetry((value) => value + 1); }}>Check again</button>}
        </div>
      </>}
    </section>
  </main>;
}
