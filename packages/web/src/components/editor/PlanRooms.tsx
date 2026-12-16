import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { getVenue, type Space } from "../../api/spaces.js";
import { isTradesHallVenueSlug } from "../../hooks/use-trades-hall-venue.js";
import { diaryRoomPhoto } from "../../lib/diary-room-photos.js";
import { canReadInternalEventData, isCustomerRole } from "../../lib/event-access.js";
import { resolveEventLinkedLayouts } from "../../lib/event-linked-layouts.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { roomSwitchState } from "../../lib/planner-room-switch.js";
import { resolvePlannerVenue } from "../../lib/planner-venue-resolution.js";
import { useAuthStore } from "../../stores/auth-store.js";
import {
  captureEditorSession, forgetLayoutChangeAttempt, isCurrentEditorSession,
  saveBeforeLayoutChange, useEditorStore,
} from "../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { Popover, usePopoverState } from "../planner-chrome/Popover.js";
import { ActivityStatus } from "../shared/Activity.js";
import "./PlanRooms.css";

interface RoomContext {
  readonly configId: string;
  readonly space: Space;
}

interface RoomMenuContext extends RoomContext {
  readonly account: string;
  readonly search: string;
}

interface Destination {
  readonly room: string;
  readonly layout?: string;
  readonly photo?: string;
  readonly href: string;
  readonly current: boolean;
}

interface Choices {
  readonly title: string;
  readonly rooms: readonly Destination[];
  readonly unavailable: boolean;
}

function accountKey(state: ReturnType<typeof useAuthStore.getState>): string {
  return JSON.stringify([state.isLoading, state.isAuthenticated, state.user?.id, state.user?.venueId,
    state.user?.role, state.user?.platformRole]);
}

// A venue room opens its own draft. An event address can only switch among
// saved layouts returned by the same permission checks as the event entry.
async function destinations(
  { configId, space }: RoomContext, search: string, current: () => boolean,
): Promise<Choices> {
  const auth = useAuthStore.getState();
  const venue = await getVenue(space.venueId);
  const spaces = venue.spaces.filter((s) => s.venueId === space.venueId);
  if (!current() || venue.id !== space.venueId || venue.slug.length === 0 || venue.slug === "." || venue.slug === ".."
    || !spaces.some((s) => s.id === space.id && s.slug === space.slug)) {
    throw new Error("Unverified planner venue");
  }

  const params = new URLSearchParams(search);
  const query = new URLSearchParams({ view: "2d" });
  const chrome = params.get("chrome");
  if (chrome !== null) query.set("chrome", chrome);
  const eventId = params.get("eventId");
  if (eventId !== null) {
    const staff = canReadInternalEventData(auth);
    const customer = !staff && !auth.isLoading && auth.isAuthenticated && isCustomerRole(auth.user?.role);
    if (!staff && !customer) throw new Error("Event access required");
    const linked = await resolveEventLinkedLayouts({
      eventId, venueSlug: venue.slug, spaceSlug: null, isCurrent: current, customer,
    });
    if (!linked.layouts.some((choice) => choice.configurationId === configId)) {
      throw new Error("This plan is not linked to the requested event");
    }
    query.set("eventId", eventId);
    return {
      title: linked.eventName,
      unavailable: linked.unavailableCount > 0,
      rooms: linked.layouts.map((choice) => ({
        current: choice.configurationId === configId,
        room: choice.spaceName,
        layout: choice.name,
        href: `/plan/${encodeURIComponent(choice.configurationId)}?${query.toString()}`,
      })),
    };
  }

  if (resolvePlannerVenue([venue], venue.slug, auth.user).status !== "resolved") {
    throw new Error("Venue access required");
  }
  return {
    title: venue.name,
    unavailable: false,
    rooms: spaces.map((room) => {
      const next = new URLSearchParams(query);
      next.set("space", room.slug);
      return {
        current: room.id === space.id,
        room: room.name,
        ...(isTradesHallVenueSlug(venue.slug) ? { photo: room.slug } : {}),
        href: `/v/${encodeURIComponent(venue.slug)}/plan?${next.toString()}`,
      };
    }),
  };
}

function ChoicesPanel({ configId, space, account, search }: RoomMenuContext): ReactElement {
  const navigate = useNavigate();
  const [choices, setChoices] = useState<Choices | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [held, setHeld] = useState<Destination | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const session = captureEditorSession();
    const current = (): boolean => !cancelled && isCurrentEditorSession(session) && accountKey(useAuthStore.getState()) === account;
    void destinations({ configId, space }, search, current).then(
      (data) => { if (current()) setChoices(data); },
      () => { if (current()) setError(true); },
    );
    return () => { cancelled = true; };
  }, [account, attempt, configId, search, space]);

  const choose = async (room: Destination): Promise<void> => {
    if (room.current || saving || isLayoutTimelineMutationLocked()) return;
    const session = captureEditorSession();
    if (session.configId !== configId) return;
    setSaving(true);
    setHeld(null);
    // A previous failed attempt is memoised until the document changes.
    if (held !== null) forgetLayoutChangeAttempt();
    const result = await saveBeforeLayoutChange();
    if (!mounted.current || !isCurrentEditorSession(session) || accountKey(useAuthStore.getState()) !== account) return;
    setSaving(false);
    if (isLayoutTimelineMutationLocked()) return;
    if (result === "not-kept") {
      setHeld(room);
      return;
    }
    void navigate(room.href, room.layout === undefined ? { state: roomSwitchState(configId) } : undefined);
  };

  if (error) return (
    <div className="plan-rooms__note">
      <p role="alert">The room list could not be verified. Your plan is still open.</p>
      <button type="button" onClick={() => { setError(false); setAttempt((n) => n + 1); }}>Try again</button>
    </div>
  );
  if (choices === null) return <ActivityStatus>Checking rooms…</ActivityStatus>;
  return (
    <>
      <h2>{choices.title}</h2>
      <p>{choices.rooms.length === 1
        ? "This is the only plan available here."
        : new URLSearchParams(search).has("eventId") ? "Open another saved layout for this event."
        : "Each room has its own plan. Furniture stays in this room."}</p>
      {saving && <ActivityStatus>Saving this plan…</ActivityStatus>}
      {held !== null && (
        <div className="plan-rooms__note">
          <p role="alert">Changes could not be saved or kept on this device. Save them before opening {held.room}.</p>
          <button type="button" onClick={() => { void choose(held); }}>Try saving again</button>
        </div>
      )}
      <div className="plan-rooms__list">
        {choices.rooms.map((dest) => {
          const photo = dest.photo === undefined ? null : diaryRoomPhoto(dest.photo);
          return (
            <button key={dest.href} type="button" className="plan-rooms__row"
              aria-current={dest.current ? "page" : undefined} aria-disabled={saving || dest.current}
              onClick={() => { void choose(dest); }}>
              {photo !== null && (
                <img src={photo.src} srcSet={photo.srcSet} sizes="84px" alt="" style={{ objectPosition: photo.objectPosition }}
                  onError={(e) => { e.currentTarget.hidden = true; }} />
              )}
              <span>{dest.room}{dest.layout !== undefined && <small>{dest.layout}</small>}</span>
              {dest.current ? <small>Open</small> : <ChevronRight size={16} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      {choices.unavailable && <p>Some layouts are unavailable to this account.</p>}
    </>
  );
}

function RoomButton({ space, configId, account, search }: RoomMenuContext): ReactElement {
  const state = usePopoverState();
  return (
    <>
      <button type="button" className="plan-rooms__trigger" ref={state.triggerRef} {...state.triggerProps}
        aria-expanded={state.open} aria-label={`${space.name}, switch rooms`} onClick={state.toggle}>
        <span>{space.name}</span>
        <ChevronDown aria-hidden="true" size={17} />
      </button>
      <Popover state={state} label="Switch rooms" align="start" className="plan-rooms">
        <div className="plan-rooms__title">
          <span>{new URLSearchParams(search).has("eventId") ? "Event layouts" : "Rooms"}</span>
          <button type="button" aria-label="Close rooms" onClick={() => { state.close(true); }}><X size={18} aria-hidden="true" /></button>
        </div>
        <ChoicesPanel configId={configId} space={space} account={account} search={search} />
      </Popover>
    </>
  );
}

function RoutedRooms({ configId, space }: RoomContext): ReactElement {
  const location = useLocation();
  const account = useAuthStore(accountKey);
  const preview = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  if (preview) return <span className="plan-rooms__name">{space.name}</span>;
  return <RoomButton key={JSON.stringify([configId, space.id, location.key, account])} configId={configId}
    space={space} account={account} search={location.search} />;
}

export function PlanRooms(): ReactElement {
  const inRouter = useInRouterContext();
  const space = useEditorStore((state) => state.space);
  const venueId = useEditorStore((state) => state.venueId);
  const configId = useEditorStore((state) => state.configId);
  if (!inRouter || space === null || space.venueId !== venueId || configId === null) {
    return <span className="plan-rooms__name">{space?.name ?? "Room plan"}</span>;
  }
  return <RoutedRooms space={space} configId={configId} />;
}
