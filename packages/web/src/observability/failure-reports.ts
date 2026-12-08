// ---------------------------------------------------------------------------
// The 3D views' and the planner's failures, as Sentry warnings (F-07)
//
// Production could not see a renderer that failed to start, a lost graphics
// device, a view that stopped, a GPU error the view drew through, the planner
// canvas falling back to 2D, or a save that failed: each went to the console
// alone (planner-qol's CR F-07, 26 Oct 2026). Each kind is reported once per
// page, as a warning with tags only; a kind that is told apart by something
// (a surveyed room's file, by its address) once per page for each. The event
// scrubber (sentry.ts) drops `extra`, and a tag carries nothing a person
// typed: the failure's kind, the view (planner or walk), the graphics
// backend, an HTTP status, a short technical detail (a GPU error's text,
// never a server's message), and of a published file its name, its address,
// its size and its SHA-256.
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
   * A file of a surveyed room that was served and is not the one the room's record lists: it has another size,
   * or another SHA-256 (reportRefusedFile in components/surveyed-room/file-hash.ts). The deployed set and its
   * record disagree, or a cache paired a file of one build with the record of another. Nobody would otherwise
   * see it: the room is drawn without the file, or plain. Once per address asked, not once per page. Tagged
   * with the file's name, which of the two it failed (size or hash), what was found, what the record lists,
   * and the address asked. Never a file that could not be fetched: on a phone that is the network.
   */
  | "survey-file-refused";

export type FailureTags = Readonly<Record<string, string | number | undefined>>;

/** Sentry keeps a tag's value to 200 characters. */
const TAG_LIMIT = 200;

const reported = new Set<string>();

/**
 * Reports a failure of `kind` once per page; later ones of the same kind add nothing. Given `each`, once per
 * page for each value of it instead: it only tells one report from another (a file's address) and is not sent.
 */
export function reportFailure(kind: FailureKind, tags: FailureTags = {}, each?: string): void {
  // No kind holds a space, so a kind told apart by `each` never lands on another kind's key.
  const key = each === undefined ? kind : `${kind} ${each}`;
  if (reported.has(key)) return;
  reported.add(key);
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
