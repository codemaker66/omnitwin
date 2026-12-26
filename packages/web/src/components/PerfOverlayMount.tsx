import { lazy, Suspense } from "react";
import { loadOptional } from "../route-error-boundary.js";

// The profiler and its sampling are about 27 KB that only somebody measuring
// needs, and the entry used to send them with every page's first load. A script
// that does not load costs the measurement and nothing else: the page stays.
const PerfOverlay = lazy(() =>
  loadOptional(() => import("./PerfOverlay.js"))
    .then((module) => ({ default: module.PerfOverlay }))
    .catch(() => ({ default: () => null })),
);

/** The performance profiler, for a development build or an address that asks with `?profiler=1`. */
export function PerfOverlayMount(): React.ReactElement | null {
  const asked = import.meta.env.DEV || new URLSearchParams(window.location.search).get("profiler") === "1";
  if (!asked) return null;
  return <Suspense fallback={null}><PerfOverlay /></Suspense>;
}
