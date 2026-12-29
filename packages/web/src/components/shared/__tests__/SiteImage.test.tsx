import { createRef, Suspense, type ReactElement } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lazyWithPreload } from "../../../lib/lazy-with-preload.js";
import { SiteImage } from "../SiteImage.js";

// ---------------------------------------------------------------------------
// What a browser fetches for an <img> hangs on the order in which the element
// learns what it is told, and on where it stands by then. So these tests write
// that order down. What the three engines make of it was measured in them
// (docs/state/tasks/T-1118-a-picture-is-asked-for-once.md).
// ---------------------------------------------------------------------------

/** Everything any <img>, or another file of a <picture>, was told, in order. */
let told: string[];

function standing(one: Element): string {
  if (!one.isConnected) return "on its own";
  return one.parentElement?.localName === "picture" ? "in its <picture>" : "in the page";
}

beforeEach(() => {
  told = [];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- each is called with its element below
  const { setAttribute, removeAttribute } = Element.prototype;
  vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function note(this: Element, name: string, value: string) {
    if (["img", "source"].includes(this.localName)) told.push(`${this.localName === "source" ? "<source> " : ""}${name}="${value}" ${standing(this)}`);
    setAttribute.call(this, name, value);
  });
  vi.spyOn(Element.prototype, "removeAttribute").mockImplementation(function note(this: Element, name: string) {
    if (this instanceof HTMLImageElement && this.hasAttribute(name)) told.push(`no ${name}`);
    removeAttribute.call(this, name);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** Only what makes a browser fetch: the addresses. */
const addresses = (): string[] => told.filter((one) => /^(?:no |<source> )?src/u.test(one));

const UPRIGHT = [
  { media: "(max-width: 640px)", srcSet: "/hall-upright-929.webp 929w, /hall-upright-1239.webp 1239w", sizes: "100vw", width: 929, height: 768 },
  { type: "image/avif", srcSet: "/hall.avif" },
] as const;

describe("a picture of the site", () => {
  it("learns everything else first, then its addresses, once each, where it stands in the page", () => {
    render(<SiteImage src="/hall-1535.webp" srcSet="/hall-480.webp 480w, /hall-1535.webp 1535w" sizes="180px" loading="lazy" alt="The hall" width={180} height={100} />);
    expect(told.slice(-2)).toEqual([
      'srcset="/hall-480.webp 480w, /hall-1535.webp 1535w" in the page',
      'src="/hall-1535.webp" in the page',
    ]);
    expect(addresses()).toHaveLength(2);
    expect(told.slice(0, -2).sort()).toEqual([
      'alt="The hall" on its own', 'height="100" on its own', 'loading="lazy" on its own', 'sizes="180px" on its own', 'width="180" on its own',
    ]);
  });

  it("stands in its <picture> before any of its files has an address, and gives its own last", () => {
    const { container } = render(<SiteImage sources={UPRIGHT} src="/hall.webp" srcSet="/hall-480.webp 480w" sizes="10px" alt="The hall" />);
    expect(told.slice(-4)).toEqual([
      '<source> srcset="/hall-upright-929.webp 929w, /hall-upright-1239.webp 1239w" in its <picture>',
      '<source> srcset="/hall.avif" in its <picture>',
      'srcset="/hall-480.webp 480w" in its <picture>',
      'src="/hall.webp" in its <picture>',
    ]);
    expect(addresses()).toHaveLength(4);
    expect(container.innerHTML).toBe('<picture><source media="(max-width: 640px)" sizes="100vw" width="929" height="768" srcset="/hall-upright-929.webp 929w, /hall-upright-1239.webp 1239w">'
      + '<source type="image/avif" srcset="/hall.avif"><img alt="The hall" sizes="10px" srcset="/hall-480.webp 480w" src="/hall.webp"></picture>');
  });

  it("says that it comes first in the word that browsers know, and before its address", () => {
    render(<SiteImage src="/hall.webp" fetchPriority="high" alt="" />);
    expect(told.slice(-2)).toEqual(['fetchpriority="high" in the page', 'src="/hall.webp" in the page']);
  });

  it("asks for nothing while the page it belongs to is still waiting for something else", async () => {
    let come: () => void = () => undefined;
    const Late = lazyWithPreload(() => new Promise<{ default: () => null }>((resolve) => { come = () => { resolve({ default: () => null }); }; }));
    render(<Suspense fallback="Opening"><SiteImage src="/hall.webp" alt="The hall" /><SiteImage sources={UPRIGHT.slice(1)} src="/saloon.webp" alt="The saloon" /><Late /></Suspense>);
    expect(addresses()).toEqual([]);
    await act(async () => { come(); await Promise.resolve(); });
    await screen.findByAltText("The hall");
    expect(addresses()).toEqual(['src="/hall.webp" in the page', '<source> srcset="/hall.avif" in its <picture>', 'src="/saloon.webp" in its <picture>']);
  });

  it("asks for nothing again when it is drawn again as it was", () => {
    const { rerender } = render(<SiteImage sources={[...UPRIGHT]} src="/hall.webp" srcSet="/hall.webp 480w" sizes="10px" alt="" className="a" />);
    told = [];
    rerender(<SiteImage sources={[...UPRIGHT]} src="/hall.webp" srcSet="/hall.webp 480w" sizes="10px" alt="" className="b" />);
    expect(told).toEqual(['class="b" in its <picture>']);
  });

  // React hides such a page meanwhile, and does everything over that it does as a page is drawn.
  it("asks for nothing again when its page had to wait for something once more", async () => {
    let come: () => void = () => undefined;
    const Late = lazyWithPreload(() => new Promise<{ default: () => string }>((resolve) => { come = () => { resolve({ default: () => "The rest" }); }; }));
    const page = (more: boolean): ReactElement => <Suspense fallback="Opening"><SiteImage src="/hall.webp" srcSet="/hall.webp 480w" sizes="10px" alt="The hall" />{more && <Late />}</Suspense>;
    const { rerender } = render(page(false));
    told = [];
    rerender(page(true));
    expect(screen.getByText("Opening")).toBeTruthy();
    await act(async () => { come(); await Promise.resolve(); });
    await screen.findByText("The rest");
    expect(addresses()).toEqual([]);
  });

  it("becomes another picture without fetching either of the two in vain", () => {
    const { rerender } = render(<SiteImage src="/hall.webp" srcSet="/hall-480.webp 480w" sizes="10px" alt="" />);
    told = [];
    rerender(<SiteImage src="/saloon.webp" srcSet="/saloon-480.webp 480w" sizes="20px" alt="" />);
    expect(told).toEqual(['sizes="20px" in the page', 'srcset="/saloon-480.webp 480w" in the page', 'src="/saloon.webp" in the page']);
    // This one has a single file. Without the old set and still under the old address, it would be the old picture's.
    told = [];
    rerender(<SiteImage src="/gallery.webp" alt="" />);
    expect(addresses()).toEqual(['src="/gallery.webp" in the page', "no srcset"]);
    told = [];
    rerender(<SiteImage alt="" />);
    expect(addresses()).toEqual(["no src"]);
  });

  it("hands its <img> to whoever asked for it, once, before it has an address", () => {
    const given = vi.fn((image: HTMLImageElement | null) => { told.push(image === null ? "taken back" : `handed over ${standing(image)}`); });
    const kept = createRef<HTMLImageElement>();
    const { rerender, unmount } = render(<><SiteImage ref={given} src="/hall.webp" alt="" /><SiteImage ref={kept} src="/saloon.webp" alt="The saloon" /></>);
    expect(told.indexOf("handed over in the page")).toBeLessThan(told.indexOf('src="/hall.webp" in the page'));
    expect(told).toContain("handed over in the page");
    expect(kept.current).toBe(screen.getByAltText("The saloon"));
    rerender(<><SiteImage ref={given} src="/gallery.webp" alt="" /><SiteImage ref={kept} src="/saloon.webp" alt="The saloon" /></>);
    expect(given).toHaveBeenCalledTimes(1);
    unmount();
    expect(given).toHaveBeenLastCalledWith(null);
    expect(kept.current).toBeNull();
  });
});
