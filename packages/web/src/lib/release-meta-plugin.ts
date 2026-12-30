import type { HtmlTagDescriptor, Plugin } from "vite";
import { RELEASE_META_NAME } from "../observability/page-release.js";

// ---------------------------------------------------------------------------
// Writes the release's name into index.html, the one file a browser never
// keeps (vercel.json), so that no script has to carry it: a script's file name
// is made from its contents, and one that names the release is a new download
// for everybody at every release (observability/page-release.ts).
// ---------------------------------------------------------------------------

/** The tag for a build that has a release; nothing for one that has none. */
export function releaseMetaTags(release: string | undefined): HtmlTagDescriptor[] {
  if (release === undefined) return [];
  return [{ tag: "meta", attrs: { name: RELEASE_META_NAME, content: release }, injectTo: "head" }];
}

/**
 * The settings that name a release or its deployment, taken out of what the
 * scripts are given (Vite's `define`).
 *
 * Vercel hands each build its commit, message, author and address under the
 * app's own prefix (`VITE_VERCEL_…`), and Vite writes every `VITE_` setting
 * into any module that takes `import.meta.env` whole. The sign-in library does,
 * to look its own settings up by name, so its file, and with it the planner's
 * and the dashboard's, had a new name at every release. No code reads these.
 */
export function settingsThatNameARelease(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  return Object.fromEntries(Object.keys(env)
    .filter((name) => name === "VITE_SENTRY_RELEASE" || name.startsWith("VITE_VERCEL_"))
    .map((name) => [`import.meta.env.${name}`, "undefined"]));
}

export function releaseMetaPlugin(release: string | undefined): Plugin {
  return {
    name: "venviewer-release-meta",
    transformIndexHtml: () => releaseMetaTags(release),
  };
}
