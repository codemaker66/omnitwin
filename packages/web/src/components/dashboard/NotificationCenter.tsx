import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, ChevronDown, RefreshCw } from "lucide-react";
import { promotedHoldFromActionPath, type Notification } from "@omnitwin/types";
import { listNotifications, markNotificationRead } from "../../api/notifications.js";
import { listensForFloorRequests, subscribeRequestsLive } from "../../lib/requests-live.js";
import { readWhenLookedAt } from "../../lib/when-looked-at.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { hasUnsavedWords, keepWords, recallWords } from "./desk-words.js";
import { PromotionDraft } from "./PromotionDraft.js";
import { PushAlertsToggle } from "../requests/PushAlertsToggle.js";
import "./NotificationCenter.css";

// The notifications block inside the dashboard's More popover. It reads the
// register it sits in (--reg-*, styles/workspace.css): ink on the ivory
// popover, where it used to paint its own near-black panel.

/** The newest unread, which is what fits the popover. */
const NOTIFICATION_PAGE = 12;

type LoadState =
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly notifications: readonly Notification[];
      readonly refreshing: boolean;
      /** A reload failed, or brought only what was already read here, so the list on screen is the one from before. */
      readonly refreshFailed: boolean;
      /** The server may hold unread that is not on this list: its last answer was a whole page, or the live channel has said since
       *  that something landed. */
      readonly more: boolean;
    }
  | { readonly kind: "error" };

/** Every tone carries a word; the dot beside it is never the only signal. */
const SEVERITY_WORDS: Readonly<Record<Notification["severity"], string>> = {
  urgent: "Urgent",
  attention: "Needs attention",
  info: "Update",
};

/** The person signed in, as desk-words.ts keeps their words. */
function reader(): string {
  return useAuthStore.getState().user?.id ?? "";
}

/** Whether this is a promoted hold's, whose drafted email holds words of the
 *  reader's not yet sent from their own email, or copied. */
function holdsUnsentEmail(notification: Notification): boolean {
  const hold = promotedHoldFromActionPath(notification.actionPath);
  return hold !== null && hasUnsavedWords(reader(), "email", hold);
}

export interface NotificationCenterProps {
  /**
   * The one unread number. The dashboard shell owns it, reads it from
   * GET /notifications/unread-count and shows it on the nav row's chip; this
   * panel says the same number in words rather than showing a second chip.
   * Null while it is not known, so the panel never states a count it has not
   * read.
   */
  readonly unreadCount: number | null;
  /** Called when something here changed what is unread. */
  readonly onUnreadChanged: () => void;
  /**
   * Whether the list is showing. The shell owns it, so the bell on the nav
   * row opens the popover with the list already showing, and More opens it on
   * its links.
   */
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
}

export function NotificationCenter({
  unreadCount, onUnreadChanged, expanded, onExpandedChange,
}: NotificationCenterProps): ReactElement {
  const navigate = useNavigate();
  const panelId = useId();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(() => new Set());
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(() => new Set());
  // Notifications whose drafted email is open in place (a promoted hold's).
  const [openDrafts, setOpenDrafts] = useState<ReadonlySet<string>>(() => new Set());
  const toggleDraft = (id: string): void => {
    setOpenDrafts((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  // A notification whose email the person has changed and not sent, asked to be marked read.
  const [askingId, setAskingId] = useState<string | null>(null);
  const listens = useAuthStore((store) => listensForFloorRequests(store.user));
  const venueId = useAuthStore((store) => store.user?.venueId ?? null);
  // Only the newest request may write the list: an older answer landing late
  // would put back what a newer one had already replaced.
  const latestLoad = useRef(0);
  // Read here, so a list asked for before the read landed cannot bring it back.
  const readIds = useRef(new Set<string>());

  // A reload keeps the list on screen while it asks again; only a first load,
  // or one after a failure, has nothing to show but the working state.
  const load = useCallback((): void => {
    latestLoad.current += 1;
    const request = latestLoad.current;
    const readWhenAsked = readIds.current.size;
    setState((prev) => prev.kind === "ready" ? { ...prev, refreshing: true } : { kind: "loading" });
    void listNotifications("unread", NOTIFICATION_PAGE)
      .then((notifications) => {
        if (request !== latestLoad.current) return;
        const listed = notifications.filter((item) => !readIds.current.has(item.id));
        // Only a whole page says there may be more: the server sends no total.
        const more = notifications.length >= NOTIFICATION_PAGE;
        // A whole page of what was read before it was asked for: the server
        // has not caught up, and asking again would bring the same page.
        const samePage = more && listed.length === 0 && readIds.current.size === readWhenAsked;
        setState((prev) => ({
          kind: "ready",
          // One read elsewhere meanwhile stays while its email holds words of
          // this person's: it is the only way to them.
          notifications: [...listed, ...(prev.kind === "ready" ? prev.notifications : []).filter((item) =>
            !readIds.current.has(item.id) && listed.every((other) => other.id !== item.id) && holdsUnsentEmail(item))],
          refreshing: false,
          refreshFailed: samePage,
          more,
        }));
      })
      .catch(() => {
        if (request !== latestLoad.current) return;
        setState((prev) => prev.kind === "ready"
          ? { ...prev, refreshing: false, refreshFailed: true }
          : { kind: "error" });
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Opening the list asks again, so what it shows is current rather than
  // whatever was true when the dashboard loaded.
  const wasExpanded = useRef(expanded);
  useEffect(() => {
    if (expanded && !wasExpanded.current) load();
    wasExpanded.current = expanded;
  }, [expanded, load]);

  // Something landing in the inbox, a request from the floor included,
  // refreshes the list without anybody reloading the page; on a hidden page
  // once it is looked at. Only people the channel can carry something to open
  // it.
  useEffect(() => {
    if (!listens) return;
    let landed = false;
    const reading = readWhenLookedAt(() => {
      // Something is there that this list has not read, so an empty one may
      // not go on saying that nothing waits while it asks.
      if (landed) setState((prev) => prev.kind === "ready" ? { ...prev, more: true } : prev);
      landed = false;
      load();
    });
    const leave = subscribeRequestsLive((event) => {
      if (event.kind !== "notification" && event.kind !== "reconnected") return;
      if (event.kind === "notification") landed = true;
      reading.ask();
    });
    return () => {
      leave();
      reading.stop();
    };
  }, [listens, load]);

  // Working through a page empties the list; when more may wait on the server,
  // it follows without another click, whether the menu is open or not. After a
  // failure only a person, or the live channel, asks again.
  const listRanDry = state.kind === "ready" && state.notifications.length === 0 && state.more
    && !state.refreshing && !state.refreshFailed;
  useEffect(() => {
    if (listRanDry) load();
  }, [listRanDry, load]);

  const notifications = state.kind === "ready" ? state.notifications : [];
  const summary = useMemo(() => {
    if (state.kind === "loading") return "Loading notifications";
    if (state.kind === "error") return "Notifications unavailable";
    if (unreadCount === null) return "Notifications";
    if (unreadCount === 0) return "No unread notifications";
    return `${String(unreadCount)} unread notification${unreadCount === 1 ? "" : "s"}`;
  }, [state.kind, unreadCount]);

  const markRead = (notification: Notification): void => {
    const { id } = notification;
    // What its email holds now goes with it: sent from the person's own by
    // now, or let go by this press. Words written while the answer is on its
    // way are not this press's to take, and keep the notification with them.
    const person = reader();
    const hold = promotedHoldFromActionPath(notification.actionPath);
    const letGo = hold === null ? null : recallWords(person, "email", hold);
    setBusyIds((prev) => new Set(prev).add(id));
    setFailedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    void markNotificationRead(id)
      .then(() => {
        setAskingId((asking) => asking === id ? null : asking);
        onUnreadChanged();
        if (hold !== null && recallWords(person, "email", hold) !== letGo) return;
        if (hold !== null) keepWords(person, "email", hold, null);
        readIds.current.add(id);
        setState((prev) => prev.kind === "ready"
          ? { ...prev, notifications: prev.notifications.filter((item) => item.id !== id) }
          : prev);
      })
      .catch(() => {
        // Said beside the notification it belongs to; the notification stays
        // unread and in the list, so trying again is the same button.
        setFailedIds((prev) => new Set(prev).add(id));
      })
      .finally(() => {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      });
  };

  const viewNotification = (notification: Notification): void => {
    // Looking is not finishing: with words in its email not yet sent, it stays unread and keeps them.
    if (!holdsUnsentEmail(notification)) markRead(notification);
    if (notification.actionPath !== null) {
      void navigate(notification.actionPath);
      onExpandedChange(false);
    }
  };

  return (
    <div className="vv-notifications">
      <button
        type="button"
        className="vv-notifications-trigger"
        aria-expanded={expanded}
        aria-controls={expanded ? panelId : undefined}
        onClick={() => { onExpandedChange(!expanded); }}
      >
        {state.kind === "loading" ? <ActivityIndicator size={16} /> : <Bell aria-hidden="true" size={16} />}
        <span className="vv-notifications-summary">{summary}</span>
        <ChevronDown aria-hidden="true" size={16} className="vv-notifications-chevron" />
      </button>

      {expanded && (
        <section id={panelId} className="vv-notifications-panel" aria-label="Notifications">
          <div className="vv-notifications-bar">
            <p className="vv-notifications-order">Unread, newest first</p>
            {/* Each name starts with the words on the button, then says what it
                acts on, so a spoken command and a screen reader agree. */}
            <button
              type="button"
              className="vv-notifications-button"
              aria-label="Refresh notifications"
              aria-busy={state.kind === "ready" && state.refreshing}
              onClick={load}
            >
              {state.kind === "ready" && state.refreshing
                ? <ActivityIndicator size={14} />
                : <RefreshCw aria-hidden="true" size={14} />}
              Refresh
            </button>
          </div>

          {/* Goal 19 S7: this device can be told beyond the screen. Only a
              venue person has somewhere to be told about. */}
          {venueId !== null && <PushAlertsToggle venueId={venueId} deviceKind="desk" />}

          {state.kind === "loading" && (
            <ActivityStatus className="vv-notifications-note">Loading notifications…</ActivityStatus>
          )}
          {state.kind === "error" && (
            <p className="vv-notifications-note vv-notifications-note--alert">Notifications could not be loaded.</p>
          )}
          {state.kind === "ready" && state.refreshFailed && notifications.length > 0 && (
            <p className="vv-notifications-note vv-notifications-note--alert">Could not refresh; this list may be out of date.</p>
          )}
          {/* An empty list says one thing only, and that nothing is waiting
              only when the server has said so. */}
          {state.kind === "ready" && notifications.length === 0 && (
            state.refreshFailed
              ? <p className="vv-notifications-note vv-notifications-note--alert">Notifications could not be loaded.</p>
              : state.more
                ? <ActivityStatus className="vv-notifications-note">Loading notifications…</ActivityStatus>
                : <p className="vv-notifications-note">Nothing waiting on you.</p>
          )}
          {notifications.length > 0 && (
            <ul className="vv-notifications-list">
              {notifications.map((notification) => {
                const busy = busyIds.has(notification.id);
                const promotedHold = promotedHoldFromActionPath(notification.actionPath);
                const draftOpen = promotedHold !== null && openDrafts.has(notification.id);
                const draftPanelId = `${panelId}-draft-${notification.id}`;
                return (
                  <li key={notification.id} className="vv-notification" data-severity={notification.severity}>
                    <p className="vv-notification-tone">
                      <span className="vv-notification-dot" aria-hidden="true" />
                      {SEVERITY_WORDS[notification.severity]}
                    </p>
                    <h3 className="vv-notification-title">{notification.title}</h3>
                    <p className="vv-notification-body">{notification.body}</p>
                    <div className="vv-notification-actions">
                      {promotedHold !== null && (
                        <button
                          type="button"
                          className="vv-notifications-button"
                          aria-expanded={draftOpen}
                          aria-controls={draftOpen ? draftPanelId : undefined}
                          aria-label={`${draftOpen ? "Close the draft" : "Read the draft"}: ${notification.title}`}
                          onClick={() => { toggleDraft(notification.id); }}
                        >
                          {draftOpen ? "Close the draft" : "Read the draft"}
                        </button>
                      )}
                      {notification.actionPath !== null && (
                        <button
                          type="button"
                          className="vv-notifications-button"
                          aria-label={`View: ${notification.title}`}
                          onClick={() => { viewNotification(notification); }}
                        >
                          View
                        </button>
                      )}
                      <button
                        type="button"
                        className="vv-notifications-button"
                        aria-label={`Mark read: ${notification.title}`}
                        disabled={busy}
                        aria-busy={busy}
                        onClick={() => {
                          if (holdsUnsentEmail(notification)) setAskingId(notification.id);
                          else markRead(notification);
                        }}
                      >
                        {busy && <ActivityIndicator size={14} />}
                        Mark read
                      </button>
                    </div>
                    {draftOpen && (
                      <div id={draftPanelId}>
                        <PromotionDraft bookingId={promotedHold} />
                      </div>
                    )}
                    {askingId === notification.id && (
                      <div className="vv-draft-asks">
                        <p className="vv-notification-failed" role="alert">You have not sent what you wrote in its email. Marking it read lets it go.</p>
                        <div className="vv-draft-actions">
                          <button type="button" className="vv-notifications-button" disabled={busy} aria-busy={busy}
                            aria-label={`Let it go and mark read: ${notification.title}`} onClick={() => { markRead(notification); }}>
                            {busy && <ActivityIndicator size={14} />}
                            Let it go and mark read
                          </button>
                          <button type="button" className="vv-notifications-button"
                            aria-label={`Keep it: ${notification.title}`} onClick={() => { setAskingId(null); }}>
                            Keep it
                          </button>
                        </div>
                      </div>
                    )}
                    {failedIds.has(notification.id) && (
                      <p className="vv-notification-failed" role="alert">Could not mark this read. Try again.</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
