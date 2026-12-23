import { create } from "zustand";

// ---------------------------------------------------------------------------
// Toast notification store
// ---------------------------------------------------------------------------

export interface Toast {
  readonly id: string;
  readonly message: string;
  readonly type: "success" | "error" | "info";
  /** Stays until it is dismissed: a message the person must act on, such as
   *  work of theirs that was not saved, never goes by itself. */
  readonly stays?: true;
  /** The person whose work the notice holds: it is shown to them alone. */
  readonly person?: string;
}

/** How a toast behaves. */
export interface ToastOptions {
  /** No clock: it stays until it is dismissed. */
  readonly stay?: boolean;
  /**
   * The person whose work the notice holds (a deal's name and a figure they
   * typed). It is kept only while that person is the one signed in: raised
   * after they signed out (a save still out answers late), or while another
   * person is signed in, it is dropped, never shown to another person or to
   * nobody. Null says nobody was signed in.
   *
   * Left out, the notice is for whoever is signed in when it is raised: a
   * message of the desk's own, such as a read that failed. Raised while nobody
   * is signed in (a request made by someone who has since signed out answers
   * late), it is dropped too, for the same reason. The notice area lives inside
   * the signed-in dashboard, so nobody could have read it there; kept, it would
   * only be handed to whoever signs in next. A notice that names a person's work
   * (a deal, a layout, an enquiry, a room, a file) takes the person's id as the
   * request that raises it starts, so a late answer is kept from another person
   * who has signed in by the time it lands; a message of the desk's own, which
   * names no one's work, leaves it out.
   */
  readonly person?: string | null;
}

interface ToastState {
  readonly toasts: readonly Toast[];
  readonly addToast: (message: string, type: Toast["type"], options?: ToastOptions) => void;
  readonly removeToast: (id: string) => void;
  /** Stop every toast's clock while somebody is reading: a pointer resting on
   *  the notifications, or the keyboard inside them. */
  readonly holdToasts: () => void;
  /** The reader has moved on: each toast still shown gets its full time again. */
  readonly releaseToasts: () => void;
}

/** How long a toast stays once nobody is reading it. */
const DISMISS_AFTER_MS = 4000;

let toastCounter = 0;
let held = false;

/** Active timers keyed by toast ID. Cleaned up on manual removal or unmount. */
const activeTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** The person signed in, as the auth store tells it (noticesBelongTo). */
let signedIn: string | null = null;

/** Takes every notice away at once, staying ones included, with their clocks. */
function forgetNotices(): void {
  for (const timer of activeTimers.values()) clearTimeout(timer);
  activeTimers.clear();
  held = false;
  useToastStore.setState({ toasts: [] });
}

/**
 * Tells the notices who is signed in (auth-store.ts calls this as the person
 * confirmed changes). A person signing out, or replaced by another, takes
 * their notices with them: one that stays holds their own work, and on a
 * shared computer the next person must never see it. A notice raised for a
 * person (ToastOptions.person) is kept only while they are the one signed in;
 * one that names no person is kept only while somebody is.
 */
export function noticesBelongTo(person: string | null): void {
  const before = signedIn;
  signedIn = person;
  if (before !== null && before !== person) forgetNotices();
}

export const useToastStore = create<ToastState>((set, get) => {
  const startClock = (id: string): void => {
    const timer = setTimeout(() => {
      activeTimers.delete(id);
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, DISMISS_AFTER_MS);
    activeTimers.set(id, timer);
  };

  return {
    toasts: [],

    addToast: (message, type, options) => {
      const person = options?.person;
      if (person !== undefined) {
        // It holds a person's work: nobody else, and nobody at all, is shown it.
        if (person === null || person !== signedIn) return;
      } else if (signedIn === null) {
        // It names no person, and nobody is signed in: there is no one to read it
        // now, and the next person to sign in must not be handed it.
        return;
      }
      const id = `toast-${String(++toastCounter)}`;
      const stays = options?.stay === true;
      const notice: Toast = {
        id, message, type,
        ...(stays ? { stays: true as const } : {}),
        ...(person === undefined ? {} : { person }),
      };
      set((s) => ({ toasts: [...s.toasts, notice] }));
      // One that arrives while another is being read waits with it; one that
      // stays has no clock at all.
      if (!held && !stays) startClock(id);
    },

    holdToasts: () => {
      held = true;
      for (const timer of activeTimers.values()) clearTimeout(timer);
      activeTimers.clear();
    },

    releaseToasts: () => {
      if (!held) return;
      held = false;
      for (const toast of get().toasts) if (toast.stays !== true) startClock(toast.id);
    },

    removeToast: (id) => {
      // Clear pending auto-dismiss timer to prevent stale setState
      const timer = activeTimers.get(id);
      if (timer !== undefined) {
        clearTimeout(timer);
        activeTimers.delete(id);
      }
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
  };
});
