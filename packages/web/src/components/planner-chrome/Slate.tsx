import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useShallow } from "zustand/react/shallow";
import { Check, ChevronDown } from "lucide-react";
import type { PublishedRoomSlug } from "@omnitwin/types";
import { slateAside, slateSaveState, type CannotSave, type SlateAside, type SlateSaveMark, type SlateSaveState } from "../../lib/editor-save-status.js";
import { customerEventPath } from "../../lib/event-access.js";
import { PLAN_FORMAT_NEWER_CODE, refusedOverHeldNote } from "../../lib/guest-plan-notes.js";
import { lastInputWasKeys, letter, usePlannerKeyBindings } from "../../lib/planner-keys.js";
import { actsInRoom, planeFacts, slateEyebrow, venueDay, type PlaneFacts } from "../../lib/slate-facts.js";
import { statedGuestCount } from "../../lib/stated-guest-count.js";
import { studioPlanAddress } from "../../lib/studio-open.js";
import { useFreezePhaseLayoutSnapshot } from "../../hooks/use-freeze-phase-layout-snapshot.js";
import { usePlannerVenueIdentity } from "../../hooks/use-planner-venue-identity.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useCockpitStore } from "../../stores/cockpit-store.js";
import {
  bringOwnVersionBack, hasUnsavedWork, newerOnesWaiting, noteOwnVersionStays, ownVersionKeptHere, ownVersionOnlyHere, saveBeforeLayoutChange, useEditorStore,
} from "../../stores/editor-store.js";
import { roomSwitchState } from "../../lib/planner-room-switch.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { usePlannerChromeStore } from "../../stores/planner-chrome-store.js";
import { setWallsFull, useVisibilityStore } from "../../stores/visibility-store.js";
import { canFreezePhaseLayoutForVenue } from "../editor/cockpit/PhaseLayoutSnapshotAction.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { CreamKey, QuietKey } from "./Keys.js";
import { usePopoverState } from "./Popover.js";
import { SlateCrest } from "./SlateCrest.js";
import { SlateMenu, slateMenuRooms } from "./SlateMenu.js";
import { useEventHold, useSlateAudience } from "./slate-data.js";
import { Chip, Notice, StatusDot, type StatusDotTone } from "./Surfaces.js";
import "./chrome.css";
import "./slate.css";

const LazyAuthModal = lazy(() => import("../editor/AuthModal.js").then((m) => ({ default: m.AuthModal })));
const LazyClerkRouteProvider = lazy(() => import("../auth/ClerkRouteProvider.js").then((m) => ({ default: m.ClerkRouteProvider })));

// ---------------------------------------------------------------------------
// The slate — what this is, and whether it is saved (T-671 slice 7; spec 6.1,
// frames 01, 17 and 19).
//
// A lacquer plate top left: the crest (which hides and shows the tools,
// T-680), the eyebrow (the day and the room), the title as the key to the
// slate's menu, and one line: the hold, the save state in plain words,
// "Sample" for a sample. Under it the copper plane carries the
// figures that decide: guests, seats against the room's published limit, and
// tables. A notice under the plane says what is safe and the way forward when
// a save did not arrive, the connection dropped or someone else changed the
// layout. Status is always words; dots, the tick and colour repeat them.
// ---------------------------------------------------------------------------

export type SlateActionId = "try-again" | "show-theirs" | "keep-mine" | "sign-in" | "bring-back" | "leave-anyway" | "open-there" | "dismiss" | "dismiss-note";

/** A way forward that runs a while (Dismiss is done at once: a refused clear's notice, or the note carrying one here). */
type SlateBusyId = Exclude<SlateActionId, "bring-back" | "open-there" | "dismiss" | "dismiss-note">;

/** The notice under the plane, whose keys a Dismiss takes away with it. */
const SLATE_NOTICE_CLASS = "pc-slate__notice";

/** Another room or layout asked for. */
interface LayoutSwitch {
  readonly destination: string;
  readonly go: () => void;
}

/** What each way forward is doing while it runs: the words the other keys wait on. */
const BUSY_WORDS: Readonly<Record<SlateBusyId, string>> = {
  "try-again": "Saving",
  "show-theirs": "Opening the other version",
  "keep-mine": "Keeping your version",
  "sign-in": "Signing in",
  "leave-anyway": "Opening",
};

const DOT_TONE: Readonly<Partial<Record<SlateSaveMark, StatusDotTone>>> = {
  saved: "saved",
  offline: "offline",
  problem: "failed",
  draft: "draft",
};

export interface SlateCardProps {
  /** The crest: the switch that hides and shows the tools (SlateCrest, T-680), or nothing. */
  readonly crest: ReactNode;
  /** "Sat 28 Nov 2026 · Grand Hall". */
  readonly eyebrow: string;
  /** The event's name, or the room's with no event. */
  readonly title: string;
  /** The hold chip's words (staff only), or null. */
  readonly hold: string | null;
  readonly sample: boolean;
  readonly save: SlateSaveState;
  /** A held switch, a layout left behind or the restore receipt; null for none. */
  readonly aside?: SlateAside | null;
  /** The figures, or null where the slate drops the plane (Walk). */
  readonly plane: PlaneFacts | null;
  readonly menuOpen: boolean;
  readonly menuId?: string;
  readonly titleRef?: Ref<HTMLButtonElement>;
  /** The save status: where focus goes when a Dismiss puts its notice away. */
  readonly statusRef?: Ref<HTMLElement>;
  readonly onMenu: () => void;
  readonly onAction: (id: SlateActionId) => void;
  /** The way forward now running, or null. */
  readonly busy: SlateBusyId | null;
}

function SaveMark({ mark }: { readonly mark: SlateSaveMark }): ReactElement | null {
  if (mark === "working") return <ActivityIndicator size={16} className="pc-slate__working" />;
  const tone = DOT_TONE[mark];
  return tone === undefined ? null : <StatusDot tone={tone} />;
}

function ActionKey({ id, label, primary, busy, onAction }: {
  readonly id: SlateActionId;
  readonly label: string;
  readonly primary: boolean;
  readonly busy: SlateBusyId | null;
  readonly onAction: (id: SlateActionId) => void;
}): ReactElement {
  const running = busy === id;
  const shared = {
    label,
    "aria-busy": running ? true : undefined,
    icon: running ? <ActivityIndicator size={16} /> : undefined,
    // The other ways forward wait on the one running, and say so.
    disabledReason: busy !== null && !running ? BUSY_WORDS[busy] : undefined,
    onPress: () => { if (busy === null) onAction(id); },
  } as const;
  return primary ? <CreamKey {...shared} /> : <QuietKey {...shared} />;
}

/** A figure on the plane that rolls once when it changes (180 ms), unless the keys changed it. */
function Figure({ value }: { readonly value: number }): ReactElement {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(value);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null || previous.current === value) return;
    const rose = value > previous.current;
    previous.current = value;
    element.classList.remove("is-rolling-up", "is-rolling-down");
    if (lastInputWasKeys()) return;
    // Read layout so the removed class lets go before the roll starts again.
    void element.offsetWidth;
    element.classList.add(rose ? "is-rolling-up" : "is-rolling-down");
  }, [value]);
  return <span ref={ref} className="pc-figure pc-plane__figure">{value}</span>;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function Plane({ facts }: { readonly facts: PlaneFacts }): ReactElement {
  const { guests, seats, tables, limit, standing, short } = facts;
  return (
    <div className="pc-plane" role="group" aria-label="The figures">
      <div className="pc-plane__cell">
        {guests === null ? <span className="pc-figure pc-plane__figure" aria-hidden="true">–</span> : <Figure value={guests} />}
        <span className="pc-plane__label">{guests === null ? "no guests yet" : plural(guests, "guest", "guests")}</span>
      </div>
      <div className="pc-plane__cell pc-plane__cell--seats" data-standing={standing}>
        <span className="pc-plane__figures">
          <Figure value={seats} />
          {limit !== null ? <span className="pc-plane__of">of {limit}</span> : null}
        </span>
        <span className="pc-plane__label">
          {plural(seats, "seat", "seats")}
          {standing === "seated" ? <><Check className="pc-plane__tick" size={12} aria-hidden="true" /><span className="vv-sr-only">every guest seated</span></> : null}
          {standing === "short" ? <span className="pc-plane__standing"> · {short} short</span> : null}
          {standing === "over" ? <span className="pc-plane__standing"> · over</span> : null}
        </span>
      </div>
      <div className="pc-plane__cell">
        <Figure value={tables} />
        <span className="pc-plane__label">{plural(tables, "table", "tables")}</span>
      </div>
    </div>
  );
}

export function SlateCard({
  crest, eyebrow, title, hold, sample, save, aside = null, plane, menuOpen, menuId, titleRef, statusRef, onMenu, onAction, busy,
}: SlateCardProps): ReactElement {
  const { lineAction } = save;
  // An urgent aside (a held switch) answers what the person just asked for, so
  // it comes first; a quiet one waits for the save state's own notice to clear.
  // A guest's draft has a notice only for a save refused over a held note, the
  // one voice of it on a line that says Draft whatever happens: an alert, as
  // a signed-in viewer's is (delta review of #388 at 33a8e0ad, U4). So is a
  // refused clear's sentence carried from a layout left behind, which waits
  // like any quiet aside (SlateAside.alert; delta review at 7a51b6e4, X2).
  const notice = aside !== null && (aside.urgent || save.notice === null)
    ? { heading: aside.heading, body: aside.body ?? undefined, actions: aside.actions, urgent: aside.alert }
    : save.notice === null
      ? null
      : { ...save.notice, urgent: save.kind === "not-saved" || save.kind === "changed-elsewhere" || save.kind === "draft" };
  return (
    <section
      className="pc-slate"
      aria-label={title}
      data-save={save.kind}
      data-plane={plane === null ? "none" : "joined"}
      // With no event the eyebrow is the room, and so is the title: a dress that lays them on one line can say it once.
      data-eyebrow={eyebrow === title ? "same" : undefined}
      data-pc-popover-anchor
    >
      <div className="pc-lacquer pc-slate__plate">
        {crest}
        <div className="pc-slate__words">
          <span className="pc-caps pc-slate__eyebrow">{eyebrow}</span>
          <button
            ref={titleRef}
            type="button"
            className="pc-title pc-slate__title"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            onClick={onMenu}
          >
            <span className="pc-slate__title-words">{title}</span>
            <ChevronDown className="pc-icon pc-slate__chevron" aria-hidden="true" />
          </button>
          <p className="pc-meta pc-slate__line" data-testid="slate-line">
            {hold !== null ? <Chip tone="hold">{hold}</Chip> : null}
            <span className="pc-slate__save" title={save.title ?? undefined}>
              <SaveMark mark={save.mark} />
              <b ref={statusRef} className="pc-slate__status" tabIndex={-1}>{save.status}</b>
              {save.detail !== null ? <span className="pc-slate__detail"> · {save.detail}</span> : null}
            </span>
            {sample ? <Chip tone="sample">Sample</Chip> : null}
            {lineAction !== null ? (
              <button type="button" className="pc-slate__line-action" onClick={() => { onAction(lineAction.id); }}>
                {lineAction.label}
              </button>
            ) : null}
          </p>
        </div>
      </div>
      {plane !== null ? <Plane facts={plane} /> : null}
      {notice !== null ? (
        <Notice
          className={SLATE_NOTICE_CLASS}
          lead={notice.heading}
          body={notice.body}
          urgency={notice.urgent ? "alert" : "status"}
          actions={notice.actions.length > 0 ? notice.actions.map((action, index) => (
            <ActionKey key={action.id} id={action.id} label={action.label} primary={index === 0} busy={busy} onAction={onAction} />
          )) : undefined}
        />
      ) : null}
    </section>
  );
}

/** The address of the planner in another room or layout, carrying the event and the chrome. */
function plannerHref(path: string, search: URLSearchParams, extra: Readonly<Record<string, string>> = {}): string {
  const next = new URLSearchParams(extra);
  for (const key of ["eventId", "chrome"]) {
    const value = search.get(key);
    if (value !== null) next.set(key, value);
  }
  const query = next.toString();
  return query.length === 0 ? path : `${path}?${query}`;
}

/** Ctrl S answers with the save state, for the reflex: saving is automatic (spec 6.1). */
const SAVE_REFLEX_KEYS = letter("s", { mod: true });

/** The slate over the room, from the planner's own state. */
export function Slate(): ReactElement {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const audience = useSlateAudience();
  const { event, graph, staff, signedIn } = audience;
  const venueId = useEditorStore((state) => state.venueId);
  const space = useEditorStore((state) => state.space);
  const configName = useEditorStore((state) => state.configName);
  const isTemplate = useEditorStore((state) => state.isTemplate);
  const facts = useEditorStore(useShallow((state) => ({
    configId: state.configId,
    isSaving: state.isSaving,
    isDirty: state.isDirty,
    pendingChanges: state.pendingChanges,
    savingChanges: state.savingChanges,
    isOnline: state.isOnline,
    keptOnDevice: state.keptOnDevice,
    saveError: state.saveError,
    saveErrorCode: state.saveErrorCode,
    refusedClear: state.noteClearsRefused.length > 0,
    saveConflict: state.saveConflict,
    lockReason: state.lockReason,
    lastSavedAt: state.lastSavedAt,
    restoredFromDevice: state.restoredFromDevice,
    leftBehind: state.leftBehind,
    ownVersion: ownVersionKeptHere(state) ? "kept" as const : ownVersionOnlyHere(state) ? "here" as const : null,
    onNewerOnes: newerOnesWaiting(state),
    ofAGuest: state.isPublicPreview,
    leavingLoses: hasUnsavedWork(state) && !state.keptOnDevice,
  })));
  const user = useAuthStore((state) => state.user);
  const venue = usePlannerVenueIdentity(venueId);
  const hold = useEventHold(venueId, event, staff);
  const walk = useCockpitStore((state) => state.walkMode);
  const items = usePlacementStore((state) => state.placedItems);
  const wallsFull = useVisibilityStore((state) => state.mode === "manual");
  const previewing = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const menu = usePopoverState();
  const freeze = useFreezePhaseLayoutSnapshot();
  const [busy, setBusy] = useState<SlateBusyId | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const [actBusy, setActBusy] = useState<string | null>(null);
  const [actsSet, setActsSet] = useState<Readonly<Record<string, true>>>({});
  const [actProblem, setActProblem] = useState<string | null>(null);
  const [answer, setAnswer] = useState({ words: "", count: 0 });
  // A room or layout switch waiting on this layout's save (QoL D-X3), and one
  // held because its changes could be neither saved nor kept on this device.
  const [leaving, setLeaving] = useState(false);
  // While a choice between two versions stands it waits on that, since nothing saves before the choice is made.
  const [held, setHeld] = useState<LayoutSwitch | null>(null);
  // The one held last, for a save that Try again sent and that lands later.
  const heldNow = useRef<LayoutSwitch | null>(null);
  const holdSwitch = (next: LayoutSwitch | null): void => {
    heldNow.current = next;
    setHeld(next);
  };
  // What it waits for is read as it stands, for the person can go on working meanwhile. With nothing left to lose
  // it holds nothing: chosen again, the other room opens.
  const { isDirty, leavingLoses } = facts;
  const cannotSave: CannotSave | null = facts.lockReason ?? (signedIn || facts.ofAGuest ? null : "signed-out");
  const waits = held !== null && leavingLoses ? { destination: held.destination, ownVersion: facts.ownVersion, onNewerOnes: facts.onNewerOnes, inTheOpenOne: isDirty, cannotSave } : null;
  useEffect(() => {
    if (held === null || leavingLoses) return;
    // Kept on this device after all, and still not saved: nothing on the screen says any more that a room waits, so none opens by itself.
    if (isDirty) heldNow.current = null;
    setHeld(null);
  }, [held, isDirty, leavingLoses]);
  // A Dismiss takes its own key away with the notice (or with its line of the
  // notice), and focus on it would fall to the page: it goes to the save
  // status instead, which says where saving now stands (ruling (1) on #388,
  // delta review U1 and T2). Only when focus was on that key: a notice put
  // away while the person is elsewhere takes nothing from them. So does a way
  // forward that settles the notice, such as either answer to a save clash.
  const statusRef = useRef<HTMLElement>(null);
  const [focusFrom, setFocusFrom] = useState<Element | null>(null);
  useLayoutEffect(() => {
    if (focusFrom === null) return;
    setFocusFrom(null);
    const at = document.activeElement;
    if (focusFrom.isConnected || (at !== null && at !== document.body)) return;
    statusRef.current?.focus();
  }, [focusFrom]);

  const { saveConflict: conflict } = facts;
  const save = slateSaveState({
    hasLayout: facts.configId !== null,
    guest: !signedIn,
    isSaving: facts.isSaving,
    isDirty: facts.isDirty,
    pendingChanges: facts.pendingChanges,
    savingChanges: facts.savingChanges,
    isOnline: facts.isOnline,
    keptOnDevice: facts.keptOnDevice,
    saveError: facts.saveError,
    refusedForHeldNote: refusedOverHeldNote(facts.saveErrorCode),
    opensInStudio: facts.saveErrorCode === PLAN_FORMAT_NEWER_CODE,
    refusedClear: facts.refusedClear,
    conflict: conflict === null ? null : {
      changedByName: conflict.changedBy?.name ?? null,
      byYou: conflict.byYou,
      changedAt: conflict.changedAt,
      theirChange: conflict.theirChange,
      savedInStudio: conflict.savedInStudio,
      switchWaits: waits?.destination ?? null,
    },
    lockReason: facts.lockReason,
    lastSavedAt: facts.lastSavedAt,
    timeZone: event?.timeZone ?? undefined,
  });
  const aside = slateAside({
    held: save.kind === "changed-elsewhere" ? null : waits,
    leftBehind: facts.leftBehind,
    restored: facts.restoredFromDevice === null ? null : {
      restored: facts.restoredFromDevice,
      isSaving: facts.isSaving,
      isDirty: facts.isDirty,
      isOnline: facts.isOnline,
      keptOnDevice: facts.keptOnDevice,
      lastSavedAt: facts.lastSavedAt,
      timeZone: event?.timeZone ?? undefined,
    },
  });

  const roomName = space?.name ?? "The room";
  const guests = statedGuestCount(event?.guestCount);
  const roomSlug = space?.slug ?? null;
  const figures = useMemo(() => planeFacts({ items, guests, roomSlug }), [guests, items, roomSlug]);
  const plane = walk ? null : figures;
  // The seats meter on the dock's edge reads the same figures, in Walk too.
  useEffect(() => {
    usePlannerChromeStore.getState().setFigures({ guests: figures.guests, seats: figures.seats, limit: figures.limit });
  }, [figures]);
  useEffect(() => () => { usePlannerChromeStore.getState().setFigures(null); }, []);
  const acts = useMemo(() => {
    if (graph === null || space === null) return [];
    return actsInRoom(graph, space.id, facts.configId).map((act) => (actsSet[act.id] === true ? { ...act, state: "this" as const } : act));
  }, [actsSet, facts.configId, graph, space]);

  usePlannerKeyBindings([{
    keys: SAVE_REFLEX_KEYS,
    inFields: true,
    run: () => {
      const editor = useEditorStore.getState();
      if (editor.isDirty && !editor.isSaving && editor.saveConflict === null && editor.isOnline
        && editor.lockReason === null && editor.configId !== null) {
        void editor.saveToServer(signedIn);
      }
      setAnswer((previous) => ({ words: save.detail === null ? save.status : `${save.status} · ${save.detail}`, count: previous.count + 1 }));
    },
  }]);

  /**
   * Open another room or layout in this page once this layout's unsaved work
   * has had up to 2 s to save (QoL D-X3); the line says "Saving" meanwhile.
   * Work that stays on this device goes with a note the next layout shows,
   * and so does a refused clear's sentence still standing here. Work this
   * device cannot keep holds the switch, with the choice to wait for it or to
   * go without it.
   */
  const leaveFor = (destination: string, go: () => void): void => {
    if (leaving) return;
    holdSwitch(null);
    setLeaving(true);
    void saveBeforeLayoutChange().then((outcome) => {
      setLeaving(false);
      switch (outcome) {
        case "saved":
        case "clear-refused":
        case "kept":
          go();
          return;
        case "not-kept":
          holdSwitch({ destination, go });
          return;
        default: {
          const exhausted: never = outcome;
          throw new Error(`Unhandled layout change outcome ${String(exhausted)}`);
        }
      }
    });
  };

  const onAction = (id: SlateActionId): void => {
    if (id === "sign-in") {
      setSigningIn(true);
      return;
    }
    if (id === "open-there") {
      if (facts.configId !== null) window.location.assign(studioPlanAddress(facts.configId));
      return;
    }
    if (id === "leave-anyway") {
      const going = held;
      holdSwitch(null);
      noteOwnVersionStays();
      going?.go();
      return;
    }
    if (id === "dismiss" || id === "dismiss-note") {
      const at = document.activeElement;
      if (at !== null && at.closest(`.${SLATE_NOTICE_CLASS}`) !== null) setFocusFrom(at);
      if (id === "dismiss") useEditorStore.getState().dismissRefusedClears();
      else useEditorStore.setState({ leftBehind: null });
      return;
    }
    const pressed = document.activeElement?.closest(`.${SLATE_NOTICE_CLASS}`) === null ? null : document.activeElement;
    if (id === "bring-back") {
      bringOwnVersionBack();
      setFocusFrom(pressed);
      return;
    }
    const editor = useEditorStore.getState();
    const waiting = id === "try-again" && held !== null;
    if (!waiting) holdSwitch(null);
    setBusy(id);
    const running = id === "try-again" ? editor.saveToServer(signedIn)
      : id === "keep-mine" ? editor.keepMine(signedIn)
        : editor.showTheirVersion(signedIn);
    void running
      .then((done) => {
        // The held switch goes as soon as its changes are saved, unless leaving would lose something else still.
        const going = heldNow.current;
        if (waiting && done && going !== null && !useEditorStore.getState().isDirty) leaveFor(going.destination, going.go);
      })
      .finally(() => {
        setBusy(null);
        setFocusFrom(pressed);
      });
  };

  const onRoom = (slug: PublishedRoomSlug): void => {
    menu.close(false);
    const name = slateMenuRooms().find((room) => room.slug === slug)?.name ?? "that room";
    const leavingLayout = facts.configId;
    leaveFor(`the ${name}`, () => {
      void navigate(plannerHref("/plan", searchParams, { space: slug }), leavingLayout === null ? undefined : { state: roomSwitchState(leavingLayout) });
    });
  };

  const onOpenLayout = (layout: { readonly name: string; readonly href: string }): void => {
    leaveFor(layout.name, () => { void navigate(layout.href); });
  };

  const onUseForAct = (phaseId: string): void => {
    if (event === null || facts.configId === null) return;
    const actName = acts.find((act) => act.id === phaseId)?.name ?? "That act";
    setActBusy(phaseId);
    setActProblem(null);
    void freeze.freeze({ eventId: event.id, phaseId }, { configurationId: facts.configId })
      .then((result) => {
        if (result !== null) setActsSet((previous) => ({ ...previous, [phaseId]: true }));
        else setActProblem(`${actName} was not set. Try again in a moment.`);
      })
      .finally(() => { setActBusy(null); });
  };

  const actWaitsOn = previewing ? "Leave the preview first"
    : conflict !== null ? "Choose a version first"
      : facts.isDirty || facts.isSaving ? "Saving this layout first"
        : null;
  const crest = (
    <SlateCrest
      logoUrl={venue.logoUrl !== null && venue.logoUrl !== failedLogo ? venue.logoUrl : null}
      onLogoError={() => { setFailedLogo(venue.logoUrl); }}
    />
  );

  return (
    <>
      <SlateCard
        crest={crest}
        eyebrow={slateEyebrow({ startsAt: event?.startsAt ?? null, roomName, timeZone: event?.timeZone ?? null })}
        title={event?.name ?? roomName}
        hold={staff ? hold : null}
        sample={isTemplate}
        save={save}
        aside={aside}
        plane={plane}
        menuOpen={menu.open}
        menuId={menu.panelId}
        titleRef={menu.triggerRef}
        statusRef={statusRef}
        onMenu={menu.toggle}
        onAction={onAction}
        busy={busy}
      />
      {/* The answer to Ctrl S, said once each press (a trailing space renews the words). */}
      <span className="vv-sr-only" role="status">{answer.count === 0 ? "" : `${answer.words}${answer.count % 2 === 0 ? " " : ""}`}</span>
      <SlateMenu
        state={menu}
        rooms={slateMenuRooms()}
        currentRoomSlug={roomSlug}
        onRoom={onRoom}
        layoutName={facts.configId === null ? null : configName}
        otherLayouts={(event?.layouts ?? [])
          .filter((layout) => layout.id !== facts.configId)
          .map((layout) => ({ ...layout, href: plannerHref(`/plan/${layout.id}`, searchParams) }))}
        onOpenLayout={onOpenLayout}
        acts={acts}
        actsSettable={canFreezePhaseLayoutForVenue(user, venueId)}
        onUseForAct={onUseForAct}
        actBusy={actBusy}
        actWaitsOn={actWaitsOn}
        actProblem={actProblem}
        eventHref={event === null ? null : staff ? `/ops/events/${event.id}` : customerEventPath(event.id)}
        diaryHref={!staff ? null : event === null || event.startsAt === null ? "/diary" : `/diary?date=${venueDay(event.startsAt, event.timeZone)}`}
        wallsFull={wallsFull}
        onWalls={setWallsFull}
      />
      {signingIn ? (
        <Suspense fallback={<ActivityStatus variant="panel">Opening sign in</ActivityStatus>}>
          <LazyClerkRouteProvider>
            <LazyAuthModal onClose={() => { setSigningIn(false); }} />
          </LazyClerkRouteProvider>
        </Suspense>
      ) : null}
    </>
  );
}
