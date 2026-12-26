// ---------------------------------------------------------------------------
// The 3D views' and the planner's failures, as Sentry warnings (F-07)
//
// Production could not see a renderer that failed to start, a lost graphics
// device, a view that stopped, a GPU error the view drew through, the planner
// canvas falling back to 2D, or a save that failed: each went to the console
// alone (planner-qol's CR F-07, 26 Oct 2026). Each kind is reported once per
// page, as a warning with tags only. The event scrubber (sentry.ts) drops
// `extra`, and a tag carries nothing a person typed: the failure's kind, the
// view (planner or walk), the graphics backend, an HTTP status, and a short
// technical detail (a GPU error's text, never a server's message).
// ---------------------------------------------------------------------------

import { captureWarning } from "./sentry.js";

export type FailureKind =
  | "renderer-failed"
  | "device-lost"
  | "view-stopped"
  | "gpu-error"
  | "planner-canvas-fallback"
  | "save-failed"
  /** A pipeline precompile that held the frames to its limit (lib/native-precompile.ts): the view drew on without it. */
  | "precompile-timeout"
  /**
   * A plan picture that never reached a guest's layout as it was sent (reportPlanImageFailure in
   * components/editor/send-layout-flow.ts): none was captured, the API refused it or never received it, or
   * its reply could not be read. The send goes on without it. Tagged by stage, and an upload's status.
   */
  | "plan-image-failed"
  /**
   * A page whose code would not load asked the app's own server whether a reload would be served, and
   * the server answered with an error (route-error-boundary.tsx): a fault at the origin, not the device's
   * network, so no reload was spent. Tagged with the HTTP status.
   */
  | "reload-check-refused"
  /**
   * A Diary change that said what the person saw, refused for that word by an API from before and sent once
   * more without it (updateBookingAsSeen in api/diary.ts). Counted once per page, so the task that removes
   * that way back (T-896) can tell when no page meets such an API any more.
   */
  | "seen-refused-by-an-older-api"
  /**
   * React took away, or put something in front of, a part of the page that was no longer where it had put it, on a
   * page nobody had translated (lib/translated-page.ts). The page stays open, so without this nobody would hear of
   * it. Tagged with what React was doing and the names of the two elements, never with their words.
   */
  | "page-not-as-drawn";

export type FailureTags = Readonly<Record<string, string | number | undefined>>;

/** Sentry keeps a tag's value to 200 characters. */
const TAG_LIMIT = 200;

const reported = new Set<FailureKind>();

/** Reports a failure of `kind` once per page; later ones of the same kind add nothing. */
export function reportFailure(kind: FailureKind, tags: FailureTags = {}): void {
  if (reported.has(kind)) return;
  reported.add(kind);
  const clean: Record<string, string> = { failure: kind };
  for (const [name, value] of Object.entries(tags)) {
    if (value !== undefined) clean[name] = String(value).slice(0, TAG_LIMIT);
  }
  void captureWarning(`Venviewer failure: ${kind}`, clean).catch(() => undefined);
}

/** Tests: forget what this page has reported. */
export function resetFailureReportsForTests(): void {
  reported.clear();
}
