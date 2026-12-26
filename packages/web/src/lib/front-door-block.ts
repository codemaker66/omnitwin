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

/**
 * Puts the page in the place of the standing first screen, with the keyboard on
 * the link it was on, the link under a mouse still lit and the photograph never
 * gone. False while somebody is pressing on that screen: their press would come
 * to nothing. Then nothing has happened yet, and `whenLetGo` says when to try
 * again.
 */
export function takeOverFirstScreen(page: HTMLElement): boolean {
  const standing = standingFirstScreen();
  if (standing === null) return true;
  if (pressedOnFirstScreen()) return false;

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
  // page's own may have no picture yet: a browser that may not use the one it has
  // any more asks for it anew. Until it has drawn the page's own, the one on the
  // screen stays beneath; and for good where the page's own never gets a picture.
  const shown = standing.querySelector("img");
  const photograph = page.querySelector("img");
  if (shown !== null && photograph !== null) {
    shown.alt = "";
    photograph.before(shown);
    const ready = (): void => { requestAnimationFrame(() => { requestAnimationFrame(() => { shown.remove(); }); }); };
    const wait = (): void => {
      photograph.decode().then(ready, () => {
        // Refused although it is there, or because it is still on its way: Chrome fetches it anew if it has not kept it.
        if (photograph.naturalWidth > 0) ready();
        else photograph.addEventListener("load", wait, { once: true });
      });
    };
    wait();
  }
  standing.remove();
  return true;
}

/** Calls back once the press on the standing first screen is over and has done its work. */
export function whenLetGo(then: () => void): void {
  if (pressedOnFirstScreen()) standingFirstScreen()?.addEventListener("vv-free", then, { once: true });
  else then();
}
