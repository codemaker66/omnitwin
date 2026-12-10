import { useEffect, useState, type ReactElement } from "react";
import { useLocation } from "react-router-dom";
import { ActivityIndicator } from "./Activity.js";
import {
  ATELIER_PLATE,
  hasThresholdVideoEnded,
  isPlannerArrivalPath,
  readThresholdElapsedMs,
  readThresholdVideoResumeSec,
  recordThresholdVideoProgress,
  resolveArrivalMedia,
  type ArrivalMediaPlate,
} from "./arrival-media.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import "./RouteArrival.css";

/** The public panorama tour's addresses (router: /tour and /venues/:slug/twin). */
const TOUR_PATH = /^\/(?:tour|venues\/[^/]+\/twin)\/?$/u;

function defaultHeadingForRoute(pathname: string, plate: ArrivalMediaPlate): string {
  if (plate.identifiedRoom && plate.id === "grand-hall") return "Grand Hall";
  if (plate.identifiedRoom && plate.id === "saloon") return "Saloon";
  if (plate.identifiedRoom && plate.id === "reception-room") return "Reception Room";
  if (plate.identifiedRoom && plate.id === "robert-adam-room") return "Robert Adam Room";
  if (isPlannerArrivalPath(pathname)) return "Opening the planner";
  return "Workspace";
}

/** A route's real pending state. Never waits for images, video, or a timer. */
export function RouteArrival(): ReactElement {
  const { pathname, search } = useLocation();
  // A visitor opening the tour is not opening a "Workspace": name the page
  // they asked for and what is happening, as the tour's own stages do.
  if (TOUR_PATH.test(pathname)) {
    return (
      <ArrivalArtwork
        isGrandHall={false}
        media={null}
        heading="Panorama tour"
        working="Opening the tour…"
      />
    );
  }

  const plannerRoute = isPlannerArrivalPath(pathname);
  const explicitGrandHall = pathname === "/room/grand-hall"
    || (/^\/plan(?:\/[^/]+)?\/?$/.test(pathname)
      && new URLSearchParams(search).get("space") === "grand-hall");

  if (!plannerRoute && !explicitGrandHall) {
    return <ArrivalArtwork isGrandHall={false} media={null} />;
  }

  const plate = resolveArrivalMedia({ pathname, search });
  return (
    <ArrivalArtwork
      isGrandHall={plate.identifiedRoom && plate.id === "grand-hall"}
      media={plate}
      heading={defaultHeadingForRoute(pathname, plate)}
      working={plannerRoute ? "Opening…" : "Opening…"}
    />
  );
}

export interface ArrivalArtworkProps {
  readonly isGrandHall: boolean;
  /** Architectural media plate; omit for legacy boolean callers (Grand Hall or none). */
  readonly media?: ArrivalMediaPlate | null;
  readonly onEnter?: () => void;
  /** Overrides the heading; by default "Grand Hall" or "Workspace". */
  readonly heading?: string;
  /** Overrides the top-right eyebrow. */
  readonly eyebrow?: string | null;
  /** The work being done, in words. */
  readonly working?: string;
  /** When true, runs the compositor exit dissolve while releasing pointer events. */
  readonly revealing?: boolean;
  /** When true, overlays the live planner stage as a fixed curtain. */
  readonly overlay?: boolean;
  /** Shows the legacy photograph caption when the explicit Grand Hall plate is rendered. */
  readonly showPhotoNote?: boolean;
}

export function ArrivalArtwork({
  isGrandHall,
  media,
  onEnter,
  heading,
  eyebrow,
  working = "Opening…",
  revealing = false,
  overlay = false,
  showPhotoNote = true,
}: ArrivalArtworkProps): ReactElement {
  const resolvedMedia: ArrivalMediaPlate | null = media !== undefined
    ? media
    : isGrandHall
      ? resolveArrivalMedia({ pathname: "/room/grand-hall", search: "" })
      : null;

  const [startFailed, setStartFailed] = useState(false);
  const [endFailed, setEndFailed] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => prefersReducedMotion());
  const [animationElapsedMs] = useState(() => readThresholdElapsedMs());
  const [videoEndedAtMount] = useState(() => hasThresholdVideoEnded());

  useEffect(() => {
    setStartFailed(false);
    setEndFailed(false);
    setVideoPlaying(false);
    setVideoFailed(false);
  }, [resolvedMedia?.id]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = (): void => { setReducedMotion(query.matches); };
    sync();
    query.addEventListener("change", sync);
    return () => { query.removeEventListener("change", sync); };
  }, []);

  const showStart = resolvedMedia !== null && !startFailed;
  const endSrc = showStart && !endFailed ? resolvedMedia.endSrc : null;
  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1024;
  const dpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
  const isNarrow = viewportWidth <= 768;
  const isUhdDesktop = viewportWidth > 1024 && viewportWidth * dpr >= 2400;
  const videoSrc = resolvedMedia === null || reducedMotion || videoFailed || videoEndedAtMount
    ? null
    : isNarrow
      ? (resolvedMedia.videoMobileSrc ?? resolvedMedia.videoDesktopSrc)
      : isUhdDesktop && resolvedMedia.videoUhdSrc !== null && resolvedMedia.videoUhdSrc !== undefined
        ? resolvedMedia.videoUhdSrc
        : resolvedMedia.videoDesktopSrc;

  const displayEyebrow = eyebrow !== undefined
    ? eyebrow
    : resolvedMedia?.venueEyebrow ?? (isGrandHall ? "TRADES HALL · GLASGOW" : null);

  const venueImageAttr = !showStart
    ? "none"
    : resolvedMedia.id === ATELIER_PLATE.id
      ? "atelier"
      : resolvedMedia.id;

  const showLegacyNote = showPhotoNote && showStart && isGrandHall && resolvedMedia.id === "grand-hall";

  return (
    <div
      className={`vv-arrival${overlay ? " vv-arrival--overlay" : ""}${showStart ? " vv-arrival--photographed" : ""}`}
      data-venue-image={venueImageAttr}
      data-revealing={revealing ? "true" : "false"}
      data-testid={overlay ? "planner-threshold" : "route-arrival"}
    >
      {showStart && (
        <div
          className="vv-arrival__media"
          aria-hidden="true"
          style={{
            backgroundImage: `url("${resolvedMedia.lqipDataUri}")`,
            backgroundPosition: resolvedMedia.objectPosition,
            animationDelay: `${String(-Math.round(animationElapsedMs))}ms`,
          }}
        >
          <img
            className="vv-arrival__plate vv-arrival__plate--start"
            alt=""
            src={resolvedMedia.startSrc}
            srcSet={resolvedMedia.startSrcSet}
            sizes="100vw"
            decoding="sync"
            {...({ fetchpriority: "high" } as { readonly fetchpriority: string })}
            style={{ objectPosition: resolvedMedia.objectPosition }}
            onError={() => { setStartFailed(true); }}
          />
          {endSrc !== null && (
            <img
              className="vv-arrival__plate vv-arrival__plate--end"
              alt=""
              src={endSrc}
              srcSet={resolvedMedia.endSrcSet ?? undefined}
              sizes="100vw"
              decoding="async"
              style={{
                objectPosition: resolvedMedia.objectPosition,
                animationDelay: `${String(Math.round(240 - animationElapsedMs))}ms`,
              }}
              onError={() => { setEndFailed(true); }}
            />
          )}
          {videoSrc !== null && (
            <video
              className="vv-arrival__video"
              data-playing={videoPlaying ? "true" : "false"}
              src={videoSrc}
              autoPlay
              muted
              playsInline
              preload="auto"
              style={{ objectPosition: resolvedMedia.objectPosition }}
              onLoadedMetadata={(event) => {
                const resume = readThresholdVideoResumeSec(event.currentTarget.duration);
                if (resume > 0.05) event.currentTarget.currentTime = resume;
              }}
              onTimeUpdate={(event) => {
                recordThresholdVideoProgress(event.currentTarget.currentTime, event.currentTarget.ended);
              }}
              onPlaying={() => { setVideoPlaying(true); }}
              onEnded={() => {
                setVideoPlaying(true);
                recordThresholdVideoProgress(Infinity, true);
              }}
              onError={() => { setVideoFailed(true); }}
            />
          )}
          <div
            className="vv-arrival__sheen"
            style={{ animationDelay: `${String(Math.round(180 - animationElapsedMs))}ms` }}
          />
        </div>
      )}
      <div className="vv-arrival__shade" aria-hidden="true" />
      <header className="vv-arrival__header">
        <a href="/" className="vv-arrival__brand" aria-label="Venviewer home">VENVIEWER</a>
        {displayEyebrow !== null && <span className="vv-arrival__eyebrow-mark">{displayEyebrow}</span>}
      </header>
      <div className="vv-arrival__bottom">
        <section className="vv-arrival__welcome" role="status" aria-live="polite" aria-atomic="true">
          <span className="vv-arrival__rule" aria-hidden="true" />
          <h1>{heading ?? (isGrandHall ? "Grand Hall" : "Workspace")}</h1>
          <div className="vv-arrival__working">
            <ActivityIndicator size={28} />
            <span>{working}</span>
          </div>
          {onEnter !== undefined && (
            <button type="button" className="vv-arrival__enter" onClick={onEnter}>
              Open planner <span aria-hidden="true">↗</span>
            </button>
          )}
        </section>
        <footer className="vv-arrival__footer">
          {showLegacyNote && <span>Venue photograph · styling inspiration</span>}
          <a href="/">Back to venue <span aria-hidden="true">↗</span></a>
        </footer>
      </div>
    </div>
  );
}
