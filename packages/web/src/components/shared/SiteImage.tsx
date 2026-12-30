import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, type ImgHTMLAttributes } from "react";

// ---------------------------------------------------------------------------
// Every picture of the site. An <img> that React makes is asked for more than
// once in two of the three engines that visitors use:
//
// - Safari's fetches as soon as an <img> has an address, knowing only what the
//   element has been told by then (WebKit bugs 190031 and 276586). React writes
//   the attributes one after the other: `src` fetched the largest file, `srcSet`
//   without its `sizes` the one for a picture as wide as the window, and `sizes`
//   at last the right one. `loading="lazy"` came too late to hold any of them
//   back. In a <picture> the <img>'s own file was fetched as well, because React
//   fills an <img> before it puts it there.
// - Firefox fetches again when an <img> is given the address it already has.
//   React 18 does that whenever a picture is first drawn (`commitMount` in
//   react-dom), and on a page that takes a moment the first request has left. A
//   <picture>'s other files make it ask as early, before the page is there.
//
// Here a picture gets its addresses last, all together, once it stands in the
// page, so every engine chooses once and knows everything. ESLint refuses any
// other <img> or <picture> in the app (eslint.config.js).
// ---------------------------------------------------------------------------

/** Another file of the same picture. The browser takes the first that suits its window and that it can read. */
export interface PictureSource {
  readonly media?: string;
  readonly type?: string;
  readonly srcSet: string;
  readonly sizes?: string;
  readonly width?: number;
  readonly height?: number;
}

export interface SiteImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  /** What the picture shows, or "" where the words beside it say so already. */
  readonly alt: string;
  /** What is asked before the picture's own files: the <source>s of a <picture>. */
  readonly sources?: readonly PictureSource[];
}

function say(one: Element, name: "src" | "srcset", address: string | undefined): void {
  if (address === undefined) one.removeAttribute(name);
  else if (one.getAttribute(name) !== address) one.setAttribute(name, address);
}

export const SiteImage = forwardRef<HTMLImageElement, SiteImageProps>(function SiteImage({ src, srcSet, sources, fetchPriority, alt, ...rest }, given) {
  const own = useRef<HTMLImageElement>(null);
  useImperativeHandle<HTMLImageElement | null, HTMLImageElement | null>(given, () => own.current, []);
  useLayoutEffect(() => {
    const image = own.current;
    if (image === null) return;
    // By hand: react-dom 18.3 does not know `fetchPriority` and would drop it. React 19 does.
    if (fetchPriority !== undefined) image.setAttribute("fetchpriority", fetchPriority);
    // Before the <img>'s own, which Safari would fetch if it stood there without them.
    sources?.forEach((source, index) => {
      const standing = image.parentElement?.children[index];
      if (standing !== undefined) say(standing, "srcset", source.srcSet);
    });
    // Of a set and a single file the set decides, so it comes first; a picture that has no set any more is given its
    // new file before the old set goes, or the old file would be fetched in between.
    if (srcSet !== undefined) say(image, "srcset", srcSet);
    say(image, "src", src);
    if (srcSet === undefined) say(image, "srcset", srcSet);
  }, [sources, src, srcSet, fetchPriority]);
  // eslint-disable-next-line no-restricted-syntax -- the one <img> of the app
  const image = <img ref={own} alt={alt} {...rest} />;
  if (sources === undefined) return image;
  // eslint-disable-next-line no-restricted-syntax -- and its one <picture>
  return <picture>{sources.map(({ srcSet: files, ...others }) => <source key={files} {...others} />)}{image}</picture>;
});
