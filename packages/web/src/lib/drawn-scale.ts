import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

/** How many pixels a unit of a drawing is wide where it stands, so that what is written on it keeps the size of type. */
export function useDrawnScale({ width: unitsWide, height: unitsHigh, until, measured }: {
  /** The drawing's own units: its `viewBox`. */
  readonly width: number;
  readonly height: number;
  /** What it is taken for until the drawing is first on a screen, and where nothing measures it. */
  readonly until: number;
  /** False on paper. */
  readonly measured: boolean;
}): readonly [RefObject<SVGSVGElement>, number] {
  const drawing = useRef<SVGSVGElement>(null);
  const [scale, setScale] = useState(until);
  useLayoutEffect(() => {
    const svg = drawing.current;
    if (!measured || svg === null) return;
    const measure = (): void => {
      const { width, height } = svg.getBoundingClientRect();
      const drawn = Math.round(Math.min(width / unitsWide, height / unitsHigh) * 1000) / 1000;
      // While the drawing is put away it has no size, and keeps the last one.
      if (drawn > 0) setScale(drawn);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // At once, before it is painted at its new size: nothing written on it is seen to jump.
    const watch = new ResizeObserver(() => { flushSync(measure); });
    watch.observe(svg);
    return () => { watch.disconnect(); };
  }, [measured, unitsWide, unitsHigh]);
  return [drawing, scale];
}
