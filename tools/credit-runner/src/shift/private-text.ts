/**
 * What may not reach the public repository: an email address outside the
 * test domains and the public no-reply addresses, and any name on the
 * settings' private list. Delivery scans with it, and scrubs its own reasons,
 * log lines and pull request text with it.
 */

export const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/gu;

/**
 * File extensions that look like a top-level domain after an `@`: a retina
 * image named `logo@2x` with `.png` after it, or a pnpm patch file named for a
 * scoped package at a version, ending in `.patch`. None of them is a delegated
 * TLD, so skipping them can never let a real address through.
 */
const NOT_TLDS = new Set([
  "avif", "cjs", "css", "gif", "glb", "gltf", "html", "jpeg", "jpg", "js", "json", "jsx", "lock", "map",
  "mjs", "mp3", "mp4", "patch", "png", "svg", "ts", "tsx", "txt", "wasm", "webm", "webp", "yaml", "yml",
]);

/** Public no-reply addresses that commit trailers carry (`Co-Authored-By`). */
const PUBLIC_ADDRESSES = new Set(["noreply@anthropic.com"]);
const PUBLIC_DOMAINS = new Set(["example.com", "users.noreply.github.com"]);

/** True for an address that must not be published. */
export function isPrivateAddress(address: string): boolean {
  const lower = address.toLowerCase();
  const domain = lower.slice(lower.lastIndexOf("@") + 1);
  if (NOT_TLDS.has(domain.slice(domain.lastIndexOf(".") + 1))) return false;
  if (PUBLIC_ADDRESSES.has(lower) || PUBLIC_DOMAINS.has(domain)) return false;
  return !(domain.endsWith(".example.com") || domain.endsWith(".invalid"));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * Text with every private address, every private name (anywhere, any case)
 * and every listed label (as a whole word) replaced.
 */
export function scrubPrivate(text: string, privateNames: readonly string[], labels: readonly string[] = []): string {
  let out = text.replace(EMAIL, (whole: string) => (isPrivateAddress(whole) ? "[address removed]" : whole));
  for (const name of privateNames) {
    if (name.trim() !== "") out = out.replace(new RegExp(escapeRegExp(name), "giu"), "[name removed]");
  }
  for (const label of labels) {
    if (label.trim().length >= 3) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(label)}(?![\\p{L}\\p{N}])`, "giu"), "[pot]");
  }
  return out;
}

export interface Hit {
  readonly kind: "address" | "name";
  readonly value: string;
}

export function hitsIn(text: string, privateNames: readonly string[]): Hit[] {
  const hits: Hit[] = [];
  const lower = text.toLowerCase();
  for (const name of privateNames) {
    if (name.trim() !== "" && lower.includes(name.toLowerCase())) hits.push({ kind: "name", value: name });
  }
  for (const match of text.matchAll(EMAIL)) {
    if (isPrivateAddress(match[0])) hits.push({ kind: "address", value: match[0] });
  }
  return hits;
}

/**
 * The lines a diff adds, with the file each belongs to. Inside a hunk the
 * header's line counts decide what is a line (so an added `++i;` is read);
 * outside one, any line starting with '+' but not '+++' counts, so a bare
 * fragment works too.
 */
export function addedLines(diff: string): { readonly file: string; readonly text: string }[] {
  const added: { file: string; text: string }[] = [];
  let file = "";
  let oldLeft = 0;
  let newLeft = 0;
  for (const raw of diff.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (oldLeft > 0 || newLeft > 0) {
      const mark = line[0];
      if (mark === "+") {
        added.push({ file, text: line.slice(1) });
        newLeft -= 1;
        continue;
      }
      if (mark === "-") {
        oldLeft -= 1;
        continue;
      }
      if (mark === " " || line === "") {
        oldLeft -= 1;
        newLeft -= 1;
        continue;
      }
      if (mark === "\\") continue;
      oldLeft = 0;
      newLeft = 0;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/u.exec(line);
    if (hunk !== null) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
    } else if (line.startsWith("+++ ")) {
      file = line.slice(4).replace(/\t.*$/u, "").replace(/^"?b\//u, "").replace(/"$/u, "");
    } else if (line.startsWith("+") && !line.startsWith("+++")) {
      added.push({ file, text: line.slice(1) });
    }
  }
  return added;
}

/**
 * Every email-shaped string outside example.com (and its subdomains), the
 * .invalid TLD, users.noreply.github.com and noreply@anthropic.com, and every
 * private name (case-insensitive), on the lines the diff adds. Each value
 * once, in the order found.
 */
export function findPrivateText(diff: string, privateNames: readonly string[]): string[] {
  return [...new Set(addedLines(diff).flatMap(({ text }) => hitsIn(text, privateNames).map((hit) => hit.value)))];
}
