import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { flushSync } from "react-dom";
import { useLocation } from "react-router-dom";
import { ActivityIndicator, ActivityStatus } from "./Activity.js";
import { ArrivalFiligree } from "./ArrivalFiligree.js";
import {
  isPlannerArrivalPath,
  openingPicture,
  readThresholdElapsedMs,
  resolveArrivalMedia,
  screenIsUpright,
  UPRIGHT_SCREEN,
  type ArrivalMediaPlate,
} from "./arrival-media.js";
import { standingFirstScreen, waitSaidIn } from "../../lib/front-door-block.js";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { SiteImage } from "./SiteImage.js";
import "./RouteArrival.css";

/** How long the curtain's first words take to rise (vv-title-rise in RouteArrival.css). */
const WORDS_RISE_MS = 340;

/** The public panorama tour's addresses (router: /tour and /venues/:slug/twin). */
const TOUR_PATH = /^\/(?:tour|venues\/[^/]+\/twin)\/?$/u;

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
  // The front door's first screen stands above this, so the wait goes on where index.html's own left off: below the
  // hall, and said once it has lasted a while, which may have been before the app came.
  if (standingFirstScreen() !== null) {
    return (
      <div className="vv-activity-boot" style={{ animationDelay: `${String(waitSaidIn())}ms` }}>
        <ActivityStatus>Opening Venviewer…</ActivityStatus>
      </div>
    );
  }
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
  /**
   * False while what the picture stands in front of is still coming down the
   * line: the film, which would take the line from it, is not asked for yet,
   * and the still stands. It is the film's own first picture.
   */
  readonly filmMayCome?: boolean;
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
  filmMayCome = true,
}: ArrivalArtworkProps): ReactElement {
  const resolvedMedia: ArrivalMediaPlate | null = media !== undefined
    ? media
    : isGrandHall
      ? resolveArrivalMedia({ pathname: "/room/grand-hall", search: "" })
      : null;

  const mediaId = resolvedMedia?.id ?? null;
  const startImgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Asked for last, the film can still be on its way as the curtain goes. A film taken out of the page goes on coming,
  // megabytes of it in front of whatever the planner asks for next, unless it is told that nobody needs it any more.
  const holdFilm = useCallback((film: HTMLVideoElement | null): void => {
    const gone = videoRef.current;
    videoRef.current = film;
    if (film !== null || gone === null) return;
    gone.pause();
    gone.removeAttribute("src");
    gone.load();
  }, []);
  const [startFailed, setStartFailed] = useState(false);
  const [endFailed, setEndFailed] = useState(false);
  const [plateReady, setPlateReady] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  // Once asked for, the film stays to its end: taken out, it would begin again in the dark.
  const [filmAsked, setFilmAsked] = useState(filmMayCome);
  if (filmMayCome && !filmAsked) setFilmAsked(true);
  const [reducedMotion, setReducedMotion] = useState(() => prefersReducedMotion());
  const [upright, setUpright] = useState(() => screenIsUpright());
  const [animationElapsedMs] = useState(() => readThresholdElapsedMs());

  useEffect(() => {
    setStartFailed(false);
    setEndFailed(false);
    setVideoFailed(false);
    const el = startImgRef.current;
    // Kept at opacity 0 until its decode finishes, so a late-resolved room
    // silk-dissolves in without progressive scanlines. A plate that was here
    // before the curtain stands from its first frame (below).
    setPlateReady(el !== null && el.complete && el.naturalWidth > 0);
    const vid = videoRef.current;
    setVideoPlaying(vid !== null && !vid.paused && vid.readyState >= 2);
  }, [mediaId]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    // Asked anew as a phone or tablet is turned: on its side the middle alone would stand there far too large.
    const shape = window.matchMedia(UPRIGHT_SCREEN);
    const sync = (): void => { setReducedMotion(query.matches); setUpright(shape.matches); };
    sync();
    query.addEventListener("change", sync);
    shape.addEventListener("change", sync);
    return () => { query.removeEventListener("change", sync); shape.removeEventListener("change", sync); };
  }, []);

  const showStart = resolvedMedia !== null && !startFailed;
  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1024;
  const dpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
    ? window.devicePixelRatio
    : 1;
  const isNarrow = viewportWidth <= 768;
  const isUhdDesktop = viewportWidth > 1024 && viewportWidth * dpr >= 2400;
  const videoSrc = !showStart || reducedMotion || videoFailed
    ? null
    : isNarrow
      ? (resolvedMedia.videoMobileSrc ?? resolvedMedia.videoDesktopSrc)
      : isUhdDesktop && resolvedMedia.videoUhdSrc !== null && resolvedMedia.videoUhdSrc !== undefined
        ? resolvedMedia.videoUhdSrc
        : resolvedMedia.videoDesktopSrc;

  // Never run a competing CSS end-plate crossfade beneath an active cinema video:
  // Frame 0 of the video is pixel-locked to `start`, and the video owns the
  // entire smooth lighting awakening. Render `end` only when reduced motion
  // is active (calm illuminated still) or as a graceful fallback if video fails.
  const endPlate = showStart && videoSrc === null && !endFailed ? resolvedMedia.end : null;
  const primary = resolvedMedia === null
    ? null
    : openingPicture(resolvedMedia, { reducedMotion: reducedMotion && endPlate !== null, upright });

  const displayEyebrow = eyebrow !== undefined
    ? eyebrow
    : resolvedMedia?.venueEyebrow ?? (isGrandHall ? "TRADES HALL · GLASGOW" : null);

  const venueImageAttr = !showStart ? "none" : resolvedMedia.id;
  const displayHeading = heading ?? (isGrandHall ? "Grand Hall" : "Workspace");

  // Asked for ahead of the press (lib/planner-intent.ts), the picture is here before the curtain is, and then both stand
  // from the first frame, the picture and the heading over it. One that comes while the first words are still rising comes
  // in with them. A picture that comes later dissolves in, and a heading that takes the place of another rises, as ever.
  const [opened] = useState({ mediaId, heading: displayHeading });
  const [stoodAtOnce, setStoodAtOnce] = useState(false);
  const [cameWithWords, setCameWithWords] = useState(false);
  useLayoutEffect(() => {
    const standAtOnce = (): boolean => {
      const picture = startImgRef.current;
      if (picture === null || !picture.complete || picture.naturalWidth === 0) return false;
      setPlateReady(true);
      setStoodAtOnce(true);
      return true;
    };
    // Firefox goes through a picture's choice of files only once the script that put it in has ended, so it is asked again
    // then. That is still before the first frame.
    if (!standAtOnce()) queueMicrotask(() => { flushSync(standAtOnce); });
  }, []);

  const handlePrimaryLoad = (): void => {
    const el = startImgRef.current;
    const show = (): void => {
      setCameWithWords(readThresholdElapsedMs() < WORDS_RISE_MS);
      setPlateReady(true);
    };
    if (el !== null && typeof el.decode === "function") {
      void el.decode().then(show, show);
    } else {
      show();
    }
  };

  return (
    <div
      className={`vv-arrival${overlay ? " vv-arrival--overlay" : ""}${showStart ? " vv-arrival--photographed" : ""}`}
      data-venue-image={venueImageAttr}
      data-revealing={revealing ? "true" : "false"}
      data-testid={overlay ? "planner-threshold" : "route-arrival"}
    >
      {showStart && primary !== null && (
        <div
          key={resolvedMedia.id}
          className="vv-arrival__media"
          data-ready={plateReady ? "true" : "false"}
          data-at-once={stoodAtOnce && opened.mediaId === mediaId ? "true" : undefined}
          data-with-words={cameWithWords ? "true" : undefined}
          aria-hidden="true"
          style={{
            backgroundImage: `url("${resolvedMedia.lqipDataUri}")`,
            backgroundPosition: resolvedMedia.objectPosition,
            animationDelay: `${String(-Math.round(animationElapsedMs))}ms`,
          }}
        >
          <SiteImage
            ref={startImgRef}
            className="vv-arrival__plate vv-arrival__plate--start"
            alt=""
            {...primary}
            decoding="sync"
            fetchPriority="high"
            style={{ objectPosition: resolvedMedia.objectPosition }}
            onLoad={handlePrimaryLoad}
            onError={() => { setStartFailed(true); }}
          />
          {endPlate !== null && !reducedMotion && (
            <SiteImage
              className="vv-arrival__plate vv-arrival__plate--end"
              alt=""
              {...(upright ? endPlate.upright : endPlate.whole)}
              decoding="async"
              style={{
                objectPosition: resolvedMedia.objectPosition,
                animationDelay: `${String(Math.round(240 - animationElapsedMs))}ms`,
              }}
              onError={() => { setEndFailed(true); }}
            />
          )}
          {videoSrc !== null && filmAsked && (
            <video
              key={videoSrc}
              ref={holdFilm}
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
          {videoSrc === null && (
            <div
              className="vv-arrival__sheen"
              style={{ animationDelay: `${String(Math.round(180 - animationElapsedMs))}ms` }}
            />
          )}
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
            <span key={displayHeading} className="vv-arrival__title-line" data-at-once={stoodAtOnce && opened.heading === displayHeading ? "true" : undefined}>{displayHeading}</span>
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
