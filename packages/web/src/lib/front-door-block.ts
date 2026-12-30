// ---------------------------------------------------------------------------
// The front door's first screen may stand in the document before the app is
// there (front-door-block-plugin.ts). The page draws the same screen and takes
// its place in one go, before the browser paints: nobody sees the change.
// ---------------------------------------------------------------------------

/** The first screen that index.html brought, while it stands. */
export function standingFirstScreen(): HTMLElement | null {
  return document.getElementById("vv-front-door");
}

/** Whether somebody is pressing on that screen just now. */
export function pressedOnFirstScreen(): boolean {
  return standingFirstScreen()?.dataset["pressed"] !== undefined;
}

/** In how many milliseconds the wait below that screen is said: 1.2 seconds after
 *  the first paint, as for index.html's own (pages/front-door/standing.css). Less
 *  than nothing once it stands there. */
export function waitSaidIn(): number {
  const painted = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
  return Math.round(painted + 1_200 - performance.now());
}

/** Where the keyboard can stand on the first screen, in the order of the page. */
const PLACES = "a[href], main";

/** Keeps a link in the colours it had under a resting mouse until the browser has
 *  found the mouse on it, which takes some frames. If the mouse has left, 300 ms. */
function keepLit(link: HTMLElement, { backgroundColor, color }: CSSStyleDeclaration): void {
  const until = performance.now() + 300;
  Object.assign(link.style, { transition: "none", backgroundColor, color });
  const look = (): void => {
    if (!link.matches(":hover") && performance.now() < until) {
      requestAnimationFrame(look);
      return;
    }
    link.style.backgroundColor = "";
    link.style.color = "";
    void getComputedStyle(link).backgroundColor;
    link.style.transition = "";
  };
  requestAnimationFrame(look);
}

/** The page's three types (fresh.css), and the site's family for each. */
const TYPES = { "--fr-display": "Fraunces", "--fr-body": "Newsreader", "--fr-ui": "Geist" };

/** The faces of a family that the page's words use: upright, in every weight, for
 *  plain letters. To a browser a weight is a face of its own, though the file is
 *  the same. Where a later rule replaces one (self-hosted-fonts.ts), the later
 *  alone counts: document.fonts.load() would fetch both files. */
function facesOf(family: string): readonly FontFace[] {
  const faces = new Map<string, FontFace>();
  for (const face of document.fonts) {
    if (face.family.replace(/["']/gu, "") === family && face.style === "normal" && /^U\+0*20-/iu.test(face.unicodeRange)) faces.set(face.weight, face);
  }
  return [...faces.values()];
}

/** On a first visit the screen stands in the browser's own type (standing.css).
 *  The page goes on in it until its faces have come: Firefox shows no word at all
 *  for the first 100 ms in which a face it is set in is on its way, whatever
 *  font-display says. Where they never come, the words stay in the browser's own. */
function keepType(page: HTMLElement, standing: HTMLElement): void {
  if (standing.classList.contains("has-faces") || !("fonts" in document)) return;
  const stands = getComputedStyle(standing);
  const types = Object.entries(TYPES).map(([type, family]) => ({ type, family, now: stands.getPropertyValue(type) }));
  for (const { type, family, now } of types) {
    page.style.setProperty(type, now);
    void Promise.allSettled(facesOf(family).map((face) => face.load())).then(() => { page.style.removeProperty(type); });
  }
}

/**
 * Puts the page in the place of the standing first screen, with the keyboard on
 * the link it was on, the link under a mouse still lit, and neither the words nor
 * the photograph ever gone. False while somebody is pressing on that screen:
 * their press would come to nothing. Then nothing has happened yet, and
 * `whenLetGo` says when to try again.
 */
export function takeOverFirstScreen(page: HTMLElement): boolean {
  const standing = standingFirstScreen();
  if (standing === null) return true;
  if (pressedOnFirstScreen()) return false;

  keepType(page, standing);

  const places = [...standing.querySelectorAll(PLACES)];
  const ownPlaces = page.querySelectorAll<HTMLElement>(PLACES);
  const own = ownPlaces[places.findIndex((element) => element === document.activeElement)];
  if (own !== undefined) {
    // A link lights up slowly under the keyboard. This one did so on the screen that goes, and must not do it again.
    own.style.transition = "none";
    own.focus({ preventScroll: true });
    void getComputedStyle(own).backgroundColor;
    own.style.transition = "";
  }
  const underMouse = places.findIndex((element) => element.matches("a:hover"));
  const lit = places[underMouse];
  const ownLit = ownPlaces[underMouse];
  if (lit !== undefined && ownLit !== undefined) keepLit(ownLit, getComputedStyle(lit));

  // Both are drawn in the same frame as the words (decoding="sync"), but the
  // page's own may have no picture yet: it is still on its way, or the browser
  // asks for it anew. Until it has come, the one on the screen stays beneath;
  // and for good where it never comes. Each goes with its whole <picture>: taken
  // out of that, it would ask for another file and be blank until that has come.
  const shown = standing.querySelector("img");
  const photograph = page.querySelector("img");
  const beneath = shown?.closest("picture") ?? null;
  if (shown !== null && photograph !== null && beneath !== null) {
    shown.alt = "";
    photograph.closest("picture")?.before(beneath);
    const gone = (): void => { requestAnimationFrame(() => { requestAnimationFrame(() => { beneath.remove(); }); }); };
    // Never decode(): while a decoding that it asked for runs, Safari's engine draws
    // nothing for the photograph, and the two share one picture, so both go dark.
    if (photograph.complete && photograph.naturalWidth > 0) gone();
    else photograph.addEventListener("load", gone, { once: true });
  }
  standing.remove();
  return true;
}

/** Calls back once the press on the standing first screen is over and has done its work. */
export function whenLetGo(then: () => void): void {
  if (pressedOnFirstScreen()) standingFirstScreen()?.addEventListener("vv-free", then, { once: true });
  else then();
}
