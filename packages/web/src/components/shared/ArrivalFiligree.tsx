// ---------------------------------------------------------------------------
// ArrivalFiligree — bespoke GPU-composited architectural drafting & aperture
// choreography for the Venviewer planner arrival.
//
// Drawn in pure vector antique-gold hairlines paired with a subtle wide optical
// glow stroke behind each primary curve (zero CSS filters, zero canvas, zero
// JS frame loops). Four outer viewfinder corner brackets frame the viewport
// cleanly outside the header/footer measure so no line ever crosses type.
// On photographed rooms the neoclassical dome & arch elevation draws crisply
// during dusk and recedes gracefully as the 4K chandeliers awaken so the real
// architecture commands the frame; on obsidian velvet (unknown/future venues)
// it holds luminous museum-monograph presence until the real room resolves.
// ---------------------------------------------------------------------------

import { memo, type CSSProperties, type ReactElement } from "react";

export interface ArrivalFiligreeProps {
  /** True when a verified room photograph or 4K film is beneath the filigree. */
  readonly photographed: boolean;
  /** True during the exit aperture dissolve into live 3D. */
  readonly revealing: boolean;
  /** Elapsed clock ms to keep continuous animation phase across handoffs. */
  readonly elapsedMs: number;
}

const COMPASS_TICKS: readonly { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly major: boolean }[] =
  Array.from({ length: 24 }, (_, index) => {
    const angle = (index / 24) * Math.PI * 2;
    const major = index % 6 === 0;
    const rInner = major ? 170 : 179;
    const rOuter = major ? 196 : 189;
    return {
      x1: Number((800 + Math.cos(angle) * rInner).toFixed(2)),
      y1: Number((408 + Math.sin(angle) * rInner).toFixed(2)),
      x2: Number((800 + Math.cos(angle) * rOuter).toFixed(2)),
      y2: Number((408 + Math.sin(angle) * rOuter).toFixed(2)),
      major,
    };
  });

const COFFER_RAYS: readonly { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }[] =
  Array.from({ length: 8 }, (_, index) => {
    const angle = (index / 8) * Math.PI * 2 + Math.PI / 8;
    return {
      x1: Number((800 + Math.cos(angle) * 134).toFixed(2)),
      y1: Number((408 + Math.sin(angle) * 134).toFixed(2)),
      x2: Number((800 + Math.cos(angle) * 176).toFixed(2)),
      y2: Number((408 + Math.sin(angle) * 176).toFixed(2)),
    };
  });

export const ArrivalFiligree = memo(function ArrivalFiligree({
  photographed,
  revealing,
  elapsedMs,
}: ArrivalFiligreeProps): ReactElement {
  const delayStyle = {
    "--vv-filigree-offset": `${String(-Math.round(elapsedMs))}ms`,
  } as CSSProperties;

  return (
    <div
      className={`vv-filigree${photographed ? " vv-filigree--photographed" : " vv-filigree--obsidian"}`}
      data-revealing={revealing ? "true" : "false"}
      aria-hidden="true"
      style={delayStyle}
    >
      {/* Perimeter medium-format viewfinder corner brackets placed strictly in
          the outer margin so they never intersect header or footer typography. */}
      <span className="vv-filigree__corner vv-filigree__corner--tl" />
      <span className="vv-filigree__corner vv-filigree__corner--tr" />
      <span className="vv-filigree__corner vv-filigree__corner--bl" />
      <span className="vv-filigree__corner vv-filigree__corner--br" />

      <svg
        className="vv-filigree__svg"
        viewBox="0 0 1600 900"
        preserveAspectRatio="xMidYMid slice"
        focusable="false"
      >
        {/* Subtle cardinal axis calibration hairlines at viewport edges */}
        <g className="vv-filigree__axes">
          <path className="vv-filigree__line vv-filigree__line--hair" pathLength={1} d="M 800 32 L 800 84" />
          <path className="vv-filigree__line vv-filigree__line--hair" pathLength={1} d="M 800 816 L 800 868" />
          <path className="vv-filigree__line vv-filigree__line--hair" pathLength={1} d="M 44 408 L 112 408" />
          <path className="vv-filigree__line vv-filigree__line--hair" pathLength={1} d="M 1488 408 L 1556 408" />
        </g>

        {/* Central neoclassical architectural elevation & coffered oculus compass */}
        <g className="vv-filigree__elevation">
          {/* Horizon datum & vertical meridian plinth lines */}
          <path className="vv-filigree__line vv-filigree__line--datum" pathLength={1} d="M 420 408 L 584 408" />
          <path className="vv-filigree__line vv-filigree__line--datum" pathLength={1} d="M 1016 408 L 1180 408" />
          <path className="vv-filigree__line vv-filigree__line--datum" pathLength={1} d="M 800 144 L 800 220" />
          <path className="vv-filigree__line vv-filigree__line--datum" pathLength={1} d="M 800 596 L 800 682" />

          {/* Venetian neoclassical arch springing curves flanking the oculus */}
          <path
            className="vv-filigree__glow vv-filigree__line--arch"
            pathLength={1}
            d="M 526 676 L 526 408 A 274 274 0 0 1 1074 408 L 1074 676"
          />
          <path
            className="vv-filigree__line vv-filigree__line--arch"
            pathLength={1}
            d="M 526 676 L 526 408 A 274 274 0 0 1 1074 408 L 1074 676"
          />
          <path
            className="vv-filigree__line vv-filigree__line--arch-inner"
            pathLength={1}
            d="M 564 676 L 564 408 A 236 236 0 0 1 1036 408 L 1036 676"
          />

          {/* Outer & inner concentric coffered oculus rings with soft optical glow */}
          <circle className="vv-filigree__glow vv-filigree__ring--outer" pathLength={1} cx={800} cy={408} r={212} />
          <circle className="vv-filigree__line vv-filigree__ring--outer" pathLength={1} cx={800} cy={408} r={212} />
          <circle className="vv-filigree__line vv-filigree__ring--mid" pathLength={1} cx={800} cy={408} r={186} />
          <circle className="vv-filigree__glow vv-filigree__ring--inner" pathLength={1} cx={800} cy={408} r={128} />
          <circle className="vv-filigree__line vv-filigree__ring--inner" pathLength={1} cx={800} cy={408} r={128} />

          {/* Octagonal neoclassical dome coffer rays */}
          {COFFER_RAYS.map((ray, index) => (
            <line
              key={index}
              className="vv-filigree__line vv-filigree__line--ray"
              pathLength={1}
              x1={ray.x1}
              y1={ray.y1}
              x2={ray.x2}
              y2={ray.y2}
            />
          ))}

          {/* Slow watchmaker-precision 24-division coffer compass ring */}
          <g className="vv-filigree__compass">
            {COMPASS_TICKS.map((tick, index) => (
              <line
                key={index}
                className={tick.major ? "vv-filigree__tick vv-filigree__tick--major" : "vv-filigree__tick"}
                x1={tick.x1}
                y1={tick.y1}
                x2={tick.x2}
                y2={tick.y2}
              />
            ))}
          </g>

          {/* Architectural keystone diamond & optical centre */}
          <path
            className="vv-filigree__glow vv-filigree__diamond"
            pathLength={1}
            d="M 800 392 L 816 408 L 800 424 L 784 408 Z"
          />
          <path
            className="vv-filigree__line vv-filigree__diamond"
            pathLength={1}
            d="M 800 392 L 816 408 L 800 424 L 784 408 Z"
          />
          <circle className="vv-filigree__core-dot" cx={800} cy={408} r={2.4} />
        </g>
      </svg>
    </div>
  );
});
