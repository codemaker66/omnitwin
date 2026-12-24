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

export function releaseMetaPlugin(release: string | undefined): Plugin {
  return {
    name: "venviewer-release-meta",
    transformIndexHtml: () => releaseMetaTags(release),
  };
}
