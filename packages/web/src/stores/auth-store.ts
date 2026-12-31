import { create } from "zustand";
import { readByTheClockOf } from "../lib/venue-zone.js";
import { noticesBelongTo } from "./toast-store.js";

// ---------------------------------------------------------------------------
// Auth store — Clerk compatibility shim
// Provides the same interface as the old JWT auth store so existing code
// (dashboard, protected routes, API client) continues to work. State is
// populated from Clerk hooks via the ClerkAuthBridge component.
// ---------------------------------------------------------------------------

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly platformRole: "none" | "operator" | "admin";
  readonly venueId: string | null;
  /** The time zone of their venue's clock; none for a person of no venue. */
  readonly venueTimeZone?: string | null;
  readonly name: string;
}

interface AuthState {
  readonly user: AuthUser | null;
  readonly isAuthenticated: boolean;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly accessStatus: "signed_out" | "checking" | "ready" | "pending" | "error";
  readonly accessEmail: string | null;
  readonly accessRetry: number;
  /** The sign-in identity (the provider's user id) that `user`, or the access
   *  check under way, belongs to; null when none was given. */
  readonly accessIdentity: string | null;
}

interface AuthActions {
  /**
   * Start an access check for the signed-in identity. A person the API has
   * already confirmed for this same identity stays (the sign-in provider is
   * mounted again on each move between route groups) while the check runs
   * behind the page; its answer then replaces them, or refuses them, exactly
   * as a first check's would. Any other identity, or none given, starts from
   * nobody.
   */
  readonly beginAccessCheck: (email: string, identity?: string | null) => void;
  readonly failAccessCheck: (message: string, pending: boolean) => void;
  readonly retryAccess: () => void;
  /**
   * Install the person given, always as the very object given: a new sign-in
   * is a new user object, which the planner relies on to tell one sign-in from
   * the next (editor-store.ts, signedOutHere). Null signs out.
   */
  readonly setUser: (user: AuthUser | null) => void;
  /**
   * The API's answer to the bridge's own access check. When it names the
   * person already held, field for field, the held object stays, so nothing
   * keyed on it starts again after the check made behind the page on each move
   * between route groups; that check confirms a sign-in and is not a new one.
   * Any other answer is installed as setUser installs it.
   */
  readonly confirmUser: (user: AuthUser) => void;
  readonly setLoading: (isLoading: boolean) => void;
  readonly logout: () => void;
  readonly clearError: () => void;
}

type AuthStore = AuthState & AuthActions;

/** Every field of the person the API confirmed is the same. */
function samePerson(held: AuthUser, answer: AuthUser): boolean {
  return held.id === answer.id && held.email === answer.email && held.role === answer.role
    && held.platformRole === answer.platformRole && held.venueId === answer.venueId && held.name === answer.name
    && (held.venueTimeZone ?? null) === (answer.venueTimeZone ?? null);
}

/** The state once the API has confirmed `user`, or once nobody is signed in. */
function installed(state: AuthState, user: AuthUser | null): Partial<AuthState> {
  return {
    user,
    isAuthenticated: user !== null,
    isLoading: false,
    error: null,
    accessStatus: user === null ? "signed_out" : "ready",
    accessEmail: user?.email ?? null,
    // The API's answer for the identity whose check began it.
    accessIdentity: user === null ? null : state.accessIdentity,
  };
}

export const useAuthStore = create<AuthStore>((set) => ({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  error: null,
  accessStatus: "signed_out",
  accessEmail: null,
  accessRetry: 0,
  accessIdentity: null,

  beginAccessCheck: (email, identity = null) => {
    set((state) => {
      const confirmedForThisIdentity = identity !== null && state.accessIdentity === identity
        && state.accessStatus === "ready" && state.user !== null;
      if (confirmedForThisIdentity) return state;
      return { user: null, isAuthenticated: false, isLoading: true, error: null,
        accessStatus: "checking", accessEmail: email, accessIdentity: identity };
    });
  },

  failAccessCheck: (message, pending) => {
    set({ user: null, isAuthenticated: false, isLoading: false, error: message,
      accessStatus: pending ? "pending" : "error" });
  },

  retryAccess: () => {
    set((state) => ({ accessRetry: state.accessRetry + 1 }));
  },

  setUser: (user) => {
    set((state) => installed(state, user));
  },

  confirmUser: (user) => {
    set((state) => installed(state, state.user !== null && samePerson(state.user, user) ? state.user : user));
  },

  setLoading: (isLoading) => { set({ isLoading }); },

  logout: () => {
    set({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      error: null,
      accessStatus: "signed_out",
      accessEmail: null,
      accessIdentity: null,
    });
  },

  clearError: () => { set({ error: null }); },
}));

// The clock that every staff page reads by goes with the person, and is changed
// before any page hears of them: this is the store's first listener.
useAuthStore.subscribe((state) => { readByTheClockOf(state.user?.venueTimeZone); });

// Whoever signs out, or is replaced by another person, takes their notices
// with them, as their unsaved planner work leaves the device: a notice that
// stays until dismissed holds their own work, and the next person at a
// shared computer must never see it. The notices are told the person last
// confirmed, not a moment with nobody signed in: an access check that fails
// while the same person moves between pages shows no notices (its page has no
// notice area) and keeps them for that person's return. They go when
// sign-in becomes signed out (a sign-out button, or the provider ending the
// session) and when a different person is confirmed. A notice raised for a
// person after that, by a save still out when they left, is never shown to
// anyone else (ToastOptions.person).
useAuthStore.subscribe((state) => {
  if (state.accessStatus === "signed_out") {
    noticesBelongTo(null);
    return;
  }
  if (state.user === null) return;
  noticesBelongTo(state.user.id);
});
