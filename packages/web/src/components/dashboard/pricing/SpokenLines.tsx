import { useEffect, useState, type ReactElement, type ReactNode } from "react";

// ---------------------------------------------------------------------------
// What saving a rate does, kept up beside a form as it is filled in: on the
// Pricing desk and under Admin. A screen reader says each line once, as it
// comes, so somebody who saves with Enter has heard it too. Save itself does
// not point to the lines, or they would be read out again there.
// ---------------------------------------------------------------------------

/** How long the empty place for the lines is there before the first of them:
 *  what comes with the page is not read out, only what comes after it. */
const HEARD_FROM_MS = 120;

export function SpokenLines({ lines, children }: {
  readonly lines: readonly string[];
  /** Draws them; asked only when there are some. */
  readonly children: (lines: readonly string[]) => ReactNode;
}): ReactElement {
  const all = lines.join("\n");
  const [first] = useState(all);
  const [heard, setHeard] = useState(first === "");
  useEffect(() => {
    if (heard) return;
    const wait = setTimeout(() => { setHeard(true); }, HEARD_FROM_MS);
    return () => { clearTimeout(wait); };
  }, [heard]);
  const shown = lines.length > 0 && (heard || all !== first);
  return <div aria-live="polite">{shown && children(lines)}</div>;
}
