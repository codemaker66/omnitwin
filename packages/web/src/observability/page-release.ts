/**
 * The release this page belongs to, read from the page itself.
 *
 * The build writes it into index.html (lib/release-meta-plugin.ts) and into no
 * script. A script that carries it gets a new file name with every release,
 * whether its code changed or not, and so does every script that imports it:
 * until T-1058 each release made every returning visitor download the whole
 * app again, three.js included.
 */
export const RELEASE_META_NAME = "venviewer-release";

/** The release written into this document, or undefined where the build named none. */
export function pageRelease(page: Pick<Document, "querySelector"> = document): string | undefined {
  const content = page.querySelector(`meta[name="${RELEASE_META_NAME}"]`)?.getAttribute("content")?.trim();
  return content === undefined || content === "" ? undefined : content;
}
