import { useEffect, useRef, useState, type ReactElement } from "react";
import { useLocation } from "react-router-dom";
import { ActivityIndicator } from "./Activity.js";
import { ArrivalFiligree } from "./ArrivalFiligree.js";
import {
  isPlannerArrivalPath,
  readSheenDelayMs,
  readThresholdElapsedMs,
  resolveArrivalMedia,
  type ArrivalMediaPlate,
} from "./arrival-media.js";
import { useArrivalLink } from "../../lib/arrival-link.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import "./RouteArrival.css";

/** The public panorama tour's addresses (router: /tour and /venues/:slug/twin). */
const TOUR_PATH = /^\/(?:tour|venues\/[^/]+\/twin)\/?$/u;

/** The warm light over a still plate. Its fade starts when it first shows on the threshold clock (readSheenDelayMs). */
function ArrivalSheen(): ReactElement {
  const [delayMs] = useState(readSheenDelayMs);
  return <div className="vv-arrival__sheen" style={{ animationDelay: `${String(Math.round(delayMs))}ms` }} />;
}

function defaultHeadingForRoute(pathname: string, plate: ArrivalMediaPlate | null): string {
  if (plate !== null && plate.identifiedRoom) {
    switch (plate.id) {
      case "grand-hall": return "Grand Hall";
      case "saloon": return "Saloon";
      case "reception-room": return "Reception Room";
      case "robert-adam-room": return "Robert Adam Room";
    }
  }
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
      isGrandHall={plate !== null && plate.identifiedRoom && plate.id === "grand-hall"}
      media={plate}
      heading={defaultHeadingForRoute(pathname, plate)}
      working="Opening…"
    />
  );
}

export interface ArrivalArtworkProps {
  readonly isGrandHall: boolean;
  /** Architectural media plate; null holds pure obsidian velvet (never a fake venue). */
  readonly media?: ArrivalMediaPlate | null;
  readonly onEnter?: () => void;
  /** Overrides the heading; by default the confirmed room name or "Workspace". */
  readonly heading?: string;
  /** Overrides the top-right eyebrow. */
  readonly eyebrow?: string | null;
  /** The work being done, in words. */
  readonly working?: string;
  /** When true, runs the compositor exit dissolve while releasing pointer events. */
  readonly revealing?: boolean;
  /** When true, overlays the live planner stage as a fixed curtain. */
  readonly overlay?: boolean;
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
}: ArrivalArtworkProps): ReactElement {
  const resolvedMedia: ArrivalMediaPlate | null = media !== undefined
    ? media
    : isGrandHall
      ? resolveArrivalMedia({ pathname: "/room/grand-hall", search: "" })
      : null;

  const mediaId = resolvedMedia?.id ?? null;
  const startImgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [startFailed, setStartFailed] = useState(false);
  const [endFailed, setEndFailed] = useState(false);
  const [plateReady, setPlateReady] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(() => prefersReducedMotion());
  const [animationElapsedMs] = useState(() => readThresholdElapsedMs());
  const link = useArrivalLink();

  useEffect(() => {
    setStartFailed(false);
    setEndFailed(false);
    setVideoFailed(false);
    const el = startImgRef.current;
    // If the preloaded or cached plate is already decoded in memory, show it on
    // Frame 0 with zero delay; otherwise keep opacity 0 until decode finishes
    // so a late-resolved room silk-dissolves in without progressive scanlines.
    setPlateReady(el !== null && el.complete && el.naturalWidth > 0);
    const vid = videoRef.current;
    setVideoPlaying(vid !== null && !vid.paused && vid.readyState >= 2);
  }, [mediaId]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = (): void => { setReducedMotion(query.matches); };
    sync();
    query.addEventListener("change", sync);
    return () => { query.removeEventListener("change", sync); };
  }, []);

  const showStart = resolvedMedia !== null && !startFailed;
  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1024;
  const dpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
  const isNarrow = viewportWidth <= 768;
  const isUhdDesktop = viewportWidth > 1024 && viewportWidth * dpr >= 2400;
  const filmSrc = !showStart
    ? null
    : isNarrow
      ? (resolvedMedia.videoMobileSrc ?? resolvedMedia.videoDesktopSrc)
      : isUhdDesktop && resolvedMedia.videoUhdSrc !== null && resolvedMedia.videoUhdSrc !== undefined
        ? resolvedMedia.videoUhdSrc
        : resolvedMedia.videoDesktopSrc;
  // On a slow link (src/lib/arrival-link.ts) the film stays off the line. While
  // the verdict is pending the poster holds alone, so a late "full" still starts
  // the film from its first frame; once "light" the poster keeps its drift and
  // takes the sheen of the rooms that have no film.
  const filmWithheld = !reducedMotion && filmSrc !== null && link !== "full";
  const videoSrc = reducedMotion || videoFailed || filmWithheld ? null : filmSrc;

  // Never run a competing CSS end-plate crossfade beneath an active cinema video:
  // Frame 0 of the video is pixel-locked to `startSrc`, and the video owns the
  // entire smooth lighting awakening. Render `endSrc` only when reduced motion
  // is active (calm illuminated still) or as a graceful fallback if video fails;
  // a withheld film is not a failed one, and its end plate would spend the
  // bytes the slow link was spared.
  const endPlateSrc = showStart && videoSrc === null && !filmWithheld && !endFailed ? resolvedMedia.endSrc : null;
  const primarySrc = reducedMotion && endPlateSrc !== null
    ? endPlateSrc
    : resolvedMedia?.startSrc ?? "";
  const primarySrcSet = reducedMotion && endPlateSrc !== null && resolvedMedia?.endSrcSet !== null && resolvedMedia?.endSrcSet !== undefined
    ? resolvedMedia.endSrcSet
    : resolvedMedia?.startSrcSet ?? "";

  const displayEyebrow = eyebrow !== undefined
    ? eyebrow
    : resolvedMedia?.venueEyebrow ?? (isGrandHall ? "TRADES HALL · GLASGOW" : null);

  const venueImageAttr = !showStart ? "none" : resolvedMedia.id;
  const displayHeading = heading ?? (isGrandHall ? "Grand Hall" : "Workspace");

  const handlePrimaryLoad = (): void => {
    const el = startImgRef.current;
    if (el !== null && typeof el.decode === "function") {
      void el.decode().then(() => { setPlateReady(true); }, () => { setPlateReady(true); });
    } else {
      setPlateReady(true);
    }
  };

  return (
    <div
      className={`vv-arrival${overlay ? " vv-arrival--overlay" : ""}${showStart ? " vv-arrival--photographed" : ""}`}
      data-venue-image={venueImageAttr}
      data-revealing={revealing ? "true" : "false"}
      data-testid={overlay ? "planner-threshold" : "route-arrival"}
    >
      {showStart && (
        <div
          key={resolvedMedia.id}
          className="vv-arrival__media"
          data-ready={plateReady ? "true" : "false"}
          aria-hidden="true"
          style={{
            backgroundImage: `url("${resolvedMedia.lqipDataUri}")`,
            backgroundPosition: resolvedMedia.objectPosition,
            animationDelay: `${String(-Math.round(animationElapsedMs))}ms`,
          }}
        >
          <img
            ref={startImgRef}
            className="vv-arrival__plate vv-arrival__plate--start"
            alt=""
            src={primarySrc}
            srcSet={primarySrcSet}
            sizes="100vw"
            decoding="sync"
            {...({ fetchpriority: "high" } as { readonly fetchpriority: string })}
            style={{ objectPosition: resolvedMedia.objectPosition }}
            onLoad={handlePrimaryLoad}
            onError={() => { setStartFailed(true); }}
          />
          {endPlateSrc !== null && !reducedMotion && (
            <img
              className="vv-arrival__plate vv-arrival__plate--end"
              alt=""
              src={endPlateSrc}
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
              key={videoSrc}
              ref={videoRef}
              className="vv-arrival__video"
              data-playing={videoPlaying ? "true" : "false"}
              src={videoSrc}
              autoPlay
              muted
              playsInline
              preload="auto"
              style={{ objectPosition: resolvedMedia.objectPosition }}
              onLoadedData={(event) => {
                const v = event.currentTarget;
                if (!v.paused && v.readyState >= 2) setVideoPlaying(true);
              }}
              onPlaying={() => { setVideoPlaying(true); }}
              onTimeUpdate={(event) => {
                if (!videoPlaying && event.currentTarget.currentTime > 0) setVideoPlaying(true);
              }}
              onEnded={() => { setVideoPlaying(true); }}
              onError={() => { setVideoFailed(true); }}
            />
          )}
          {videoSrc === null && !(filmWithheld && link === "pending") && <ArrivalSheen />}
        </div>
      )}
      <div className="vv-arrival__shade" aria-hidden="true" />
      <ArrivalFiligree photographed={showStart} revealing={revealing} elapsedMs={animationElapsedMs} />
      <header className="vv-arrival__header">
        <a href="/" className="vv-arrival__brand" aria-label="Venviewer home">
          <span className="vv-arrival__crest" aria-hidden="true" />
          <span>VENVIEWER</span>
        </a>
        {displayEyebrow !== null && (
          <span key={displayEyebrow} className="vv-arrival__eyebrow-mark">
            <span className="vv-arrival__eyebrow-dot" aria-hidden="true" />
            {displayEyebrow}
          </span>
        )}
      </header>
      <div className="vv-arrival__bottom">
        <section className="vv-arrival__welcome">
          <span className="vv-arrival__rule" aria-hidden="true">
            <span className="vv-arrival__rule-glint" />
          </span>
          <h1 className="vv-arrival__title">
            <span key={displayHeading} className="vv-arrival__title-line">{displayHeading}</span>
          </h1>
          {/* The card's one live line (AH9): the work as it changes, its indicator inside, the heading not read. */}
          <div className="vv-arrival__working" role="status" aria-live="polite" aria-atomic="true">
            <ActivityIndicator size={28} />
            <span className="vv-arrival__working-sep" aria-hidden="true" />
            <span key={working} className="vv-arrival__working-text">{working}</span>
          </div>
          {onEnter !== undefined && (
            <button type="button" className="vv-arrival__enter" onClick={onEnter}>
              Open planner <span aria-hidden="true">↗</span>
            </button>
          )}
        </section>
        <footer className="vv-arrival__footer">
          <a href="/">Back to venue <span aria-hidden="true">↗</span></a>
        </footer>
      </div>
    </div>
  );
}
