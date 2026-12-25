// ---------------------------------------------------------------------------
// page-styles: whether every stylesheet that a page asked for is in place.
//
// Vite brings a page's stylesheets with its code: it puts a link for each into
// the document, waits for it, and says so when one will not load. But it asks
// for a stylesheet once in the life of the document. A second page that shares
// it is not told that it failed, nor that it is still on its way, and opened
// without its colours, its type and its layout until somebody reloaded by hand.
// Pages load ahead of the press now (lib/route-ahead.ts), several one after
// another, so one dropped line can be enough. So the links are watched here,
// and a page counts as here once all of them are (lib/lazy-with-preload.ts):
// one still on its way is waited for, and one that failed is asked for again.
//
// The links in the document before any page asks are index.html's own, which
// the browser waits for before it draws. The typefaces' links (router.tsx)
// carry no `crossorigin`: a page is read in the reserve face until they come.
// ---------------------------------------------------------------------------

/** A page's stylesheet as Vite asks for it. */
const PAGE_STYLESHEET = 'link[rel="stylesheet"][crossorigin]';

/** What became of a link, from the moment it is known. */
const settled = new WeakMap<EventTarget, "here" | "failed">();
let watching = false;

/** Begins to follow the document's stylesheets. Called before the first page is asked for, and once is enough. */
export function watchPageStyles(): void {
  if (watching || typeof document === "undefined") return;
  watching = true;
  for (const link of document.querySelectorAll(PAGE_STYLESHEET)) settled.set(link, "here");
  // An element's own load and error do not bubble; the document hears them on the way down.
  const note = (became: "here" | "failed") => (event: Event): void => {
    if (event.target instanceof HTMLLinkElement) settled.set(event.target, became);
  };
  document.addEventListener("load", note("here"), true);
  document.addEventListener("error", note("failed"), true);
}

/** Settles when the link's stylesheet is in place. One that failed is asked for again, in the same place among the
 *  others; a second failure is told in Vite's words, which the route boundary knows (route-error-boundary.tsx). */
function inPlace(link: HTMLLinkElement): Promise<void> {
  let asked = link;
  if (settled.get(link) === "failed") {
    asked = document.createElement("link");
    for (const { name, value } of link.attributes) asked.setAttribute(name, value);
    link.replaceWith(asked);
  }
  return new Promise((resolve, reject) => {
    asked.addEventListener("load", () => { resolve(); }, { once: true });
    asked.addEventListener("error", () => { reject(new Error(`Unable to preload CSS for ${asked.href}`)); }, { once: true });
  });
}

/** Settles once every stylesheet that a page has asked for so far is in place; rejects when one will not come. */
export async function pageStylesInPlace(): Promise<void> {
  const links = [...document.querySelectorAll<HTMLLinkElement>(PAGE_STYLESHEET)];
  await Promise.all(links.filter((link) => settled.get(link) !== "here").map(inPlace));
}
