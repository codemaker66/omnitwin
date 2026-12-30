import { memo, useEffect, useId, useRef, type CSSProperties, type ReactElement, type ReactNode } from "react";
import "./Activity.css";

interface Particle {
  readonly accent: boolean;
  /** Where it stands before it moves, from the middle of the mark. */
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly depth: number;
  /** The places it moves between, which Activity.css goes by. */
  readonly places: Readonly<Record<`--vv-${string}`, string>>;
}
const PARTICLE_COUNT = 56;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Work that lasts this long has its mark move. */
const MOVES_AFTER_MS = 300;

// Fixed geometry, evaluated once. CSS owns motion: no canvas, frame
// callbacks, network requests or dependency on the venue's render loop.
const PARTICLES: readonly Particle[] = Array.from({ length: PARTICLE_COUNT }, (_, index) => {
  const y = 1 - 2 * (index + 0.5) / PARTICLE_COUNT;
  const radius = Math.sqrt(1 - y * y);
  const angle = index * GOLDEN_ANGLE;
  const ringAngle = index / PARTICLE_COUNT * Math.PI * 2;
  const scaleAt = (rotation: number): number => 0.65 + (Math.sin(angle + rotation) * radius + 1) * 0.35;
  const sphere = (rotation: number): string =>
    `translate(${(Math.cos(angle + rotation) * radius * 24).toFixed(2)}px, ${(y * 24).toFixed(2)}px) scale(${scaleAt(rotation).toFixed(2)})`;
  const depth = 0.3 + (Math.sin(angle) * radius + 1) * 0.3;
  return {
    accent: index % 9 === 0,
    x: Math.cos(angle) * radius * 24,
    y: y * 24,
    scale: scaleAt(0),
    depth,
    places: {
      "--vv-sphere-a": sphere(0),
      "--vv-sphere-b": sphere(Math.PI * 0.7),
      "--vv-sphere-c": sphere(Math.PI * 1.4),
      "--vv-ring": `translate(${(Math.cos(ringAngle) * 25).toFixed(2)}px, ${(Math.sin(ringAngle) * 10).toFixed(2)}px) scale(${(0.75 + (Math.sin(ringAngle) + 1) * 0.25).toFixed(2)})`,
      "--vv-helix": `translate(${(Math.sin(y * Math.PI * 2) * 12).toFixed(2)}px, ${(y * 25).toFixed(2)}px) scale(${(0.65 + (Math.cos(y * Math.PI * 2) + 1) * 0.35).toFixed(2)})`,
      "--vv-depth": depth.toFixed(2),
    },
  };
});

/** Half of them, and larger, in a mark as small as a line of text. */
function particlesOf(compact: boolean): readonly Particle[] {
  return compact ? PARTICLES.filter((_, index) => index % 2 === 0) : PARTICLES;
}

function radiusOf(particle: Particle, compact: boolean): number {
  return compact ? 1.8 : particle.accent ? 1.15 : 0.85;
}

interface Stroke {
  readonly accent: boolean;
  readonly depth: string;
  readonly dots: string;
}

/** The mark before it moves, in a few strokes: one for all dots of about the same depth. */
function standing(compact: boolean): readonly Stroke[] {
  const strokes = new Map<string, Stroke>();
  for (const particle of particlesOf(compact)) {
    // Depths run from 0.3 to 0.9: four steps, each drawn at its middle.
    const depth = (0.375 + Math.min(3, Math.floor((particle.depth - 0.3) / 0.15)) * 0.15).toFixed(3);
    const r = radiusOf(particle, compact) * particle.scale;
    const half = `a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0`;
    const dot = `M${(particle.x - r).toFixed(2)} ${particle.y.toFixed(2)}${half} ${(2 * r).toFixed(2)} 0${half} ${(-2 * r).toFixed(2)} 0`;
    const kind = `${particle.accent ? "accent" : "plain"} ${depth}`;
    strokes.set(kind, { accent: particle.accent, depth, dots: (strokes.get(kind)?.dots ?? "") + dot });
  }
  return [...strokes.values()];
}
const STANDING = { compact: standing(true), full: standing(false) };

const SVG = "http://www.w3.org/2000/svg";
/** The dots that move, made once for each kind of mark and copied from then on. */
const made = new Map<boolean, SVGGElement>();
function movingDots(compact: boolean): SVGGElement {
  let dots = made.get(compact);
  if (dots === undefined) {
    dots = document.createElementNS(SVG, "g");
    dots.setAttribute("class", "vv-activity-moving");
    for (const particle of particlesOf(compact)) {
      const dot = document.createElementNS(SVG, "circle");
      dot.setAttribute("r", String(radiusOf(particle, compact)));
      dot.setAttribute("class", particle.accent ? "vv-activity-particle vv-activity-particle--accent" : "vv-activity-particle");
      for (const [name, place] of Object.entries(particle.places)) dot.style.setProperty(name, place);
      dots.append(dot);
    }
    made.set(compact, dots);
  }
  return dots.cloneNode(true) as SVGGElement;
}

interface ActivityIndicatorProps {
  readonly size?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}

/** Decorative only. Pair with visible work text or the owning control's name. */
export const ActivityIndicator = memo(function ActivityIndicator({
  size = 24, className = "", style,
}: ActivityIndicatorProps): ReactElement {
  const dimension = Number.isFinite(size) && size > 0 ? size : 24;
  const compact = dimension <= 20;
  const mark = useRef<SVGGElement>(null);
  // Most answers are here before anybody could see a mark move, and dots that
  // move are 56 animations, 28 in a small mark: on a slow phone the marks of the
  // Day Board took up to a tenth of a second of the press that opened it. So the
  // mark stands at once, and moves when the work lasts. The dots are put in by
  // hand: nothing else needs drawing again.
  useEffect(() => {
    const place = mark.current;
    if (place === null) return;
    let dots: SVGGElement | null = null;
    const lasts = window.setTimeout(() => {
      dots = movingDots(compact);
      place.prepend(dots);
    }, MOVES_AFTER_MS);
    return () => {
      window.clearTimeout(lasts);
      dots?.remove();
    };
  }, [compact]);
  return (
    <svg
      className={`vv-activity-indicator ${className}`.trim()}
      data-activity-indicator="particles"
      viewBox="0 0 64 64" width={dimension} height={dimension}
      style={{ width: dimension, height: dimension, ...style }} aria-hidden="true" focusable="false"
    >
      <g ref={mark} transform="translate(32 32)">
        {STANDING[compact ? "compact" : "full"].map((stroke, index) => (
          <path key={index} d={stroke.dots} opacity={stroke.depth}
            className={stroke.accent ? "vv-activity-standing vv-activity-standing--accent" : "vv-activity-standing"} />
        ))}
      </g>
    </svg>
  );
});

interface ActivityStatusProps {
  readonly children: ReactNode;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly variant?: "inline" | "panel";
  /** Measured completion, 0–100. Omit when the operation has no reliable total. */
  readonly progress?: number;
}

/** The default for user-visible asynchronous work. Mount only while active. */
export function ActivityStatus({
  children, className = "", style, variant = "inline", progress,
}: ActivityStatusProps): ReactElement {
  const labelId = useId();
  const percent = progress !== undefined && Number.isFinite(progress)
    ? Math.min(100, Math.max(0, progress)) : undefined;
  return (
    <span className={`vv-activity-status vv-activity-status--${variant} ${className}`.trim()}
      style={style} role="status" aria-live="polite" aria-atomic="true">
      <ActivityIndicator size={variant === "panel" ? 56 : 28} />
      <span className="vv-activity-status__content">
        <span id={labelId} className="vv-activity-status__label">{children}</span>
        {percent !== undefined && (
          <span className="vv-activity-progress" role="progressbar"
            aria-label={typeof children === "string" ? children : undefined}
            aria-labelledby={typeof children === "string" ? undefined : labelId}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <span style={{ transform: `scaleX(${String(percent / 100)})` }} />
          </span>
        )}
      </span>
    </span>
  );
}
