import { useCallback, useLayoutEffect, useMemo, useState, type ReactElement } from "react";
import { ActivityStatus } from "../components/shared/Activity.js";
import { NativeCanvas as Canvas } from "../components/scene/NativeCanvas.js";
import { OrbitControls } from "@react-three/drei";
import { useNavigate, useParams } from "react-router-dom";
import {
  NativeSplatLayer,
  type NativeSplatErrorEvent,
  type NativeSplatLoadEvent,
} from "../components/scene/NativeSplatLayer.js";
import {
  roomSplatBundle,
  roomSplatServedBytes,
  roomSplatServedSplats,
  roomSplatServedTileCount,
  roomSplatTileUrls,
  roomsWithSplatBundles,
} from "../data/room-splat-bundles.js";
import {
  runtimeAssetCameraViewForRoom,
  runtimeAssetViewTransformForRoom,
  STAGED_CAPTURE_STATUS,
  TRADES_HALL_RUNTIME_ROOMS,
  type TradesHallRuntimeRoomSlug,
} from "../lib/runtime-package-resolution.js";
import "./RoomCapturesPage.css";

// ---------------------------------------------------------------------------
// Room captures — every captured Trades Hall room, in the app.
//
// These are staged captures: real geometry, but no registry row vouches for
// them and no human has signed their alignment. The page says so, and marks
// per room whether the derived alignment is one the tool will stand behind —
// four of the eight sit at "review" today, and hiding that would defeat the
// point. Every room is listed here whatever its state: this is the console a
// reviewer uses to look.
//
// Who can open it (withSplatAccess in router.tsx): anyone with the address,
// with no sign-in and no role, but only where captures are shown at all, on a
// local development server or a preview deployment. The public site and every
// production build show the "Work in progress" page here instead
// (lib/splat-access.ts). That hold says nothing about a room's alignment: the
// walk at /room/:slug stands behind the same hold and is also gated per room
// by data/room-walk-exposure.ts, a decision record that says whether a room's
// walk box can hold a visitor.
// ---------------------------------------------------------------------------

const VENUE_SLUG = "trades-hall";
const DEFAULT_ROOM: TradesHallRuntimeRoomSlug = "reception-room";

function displayName(slug: string): string {
  return TRADES_HALL_RUNTIME_ROOMS.find((room) => room.slug === slug)?.label ?? slug;
}

function isCapturedRoom(slug: string | undefined): slug is TradesHallRuntimeRoomSlug {
  return slug !== undefined && roomsWithSplatBundles().includes(slug);
}

function formatMb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-GB");
}

function tilesWords(count: number): string {
  return `${String(count)} ${count === 1 ? "tile" : "tiles"}`;
}

/** What the page has heard of its room's tiles, as its status line says it. */
interface CaptureProgress {
  readonly settled: number;
  readonly splats: number;
  readonly failed: number;
  readonly complete: boolean;
}

function sameProgress(a: CaptureProgress, b: CaptureProgress): boolean {
  return a.settled === b.settled
    && a.splats === b.splats
    && a.failed === b.failed
    && a.complete === b.complete;
}

interface SceneProps {
  readonly room: TradesHallRuntimeRoomSlug;
  readonly urls: readonly string[];
  readonly onTileLoad: (event: NativeSplatLoadEvent) => void;
  readonly onTileError: (event: NativeSplatErrorEvent) => void;
  readonly onTileRendered: (url: string) => void;
}

function CaptureScene({ room, urls, onTileLoad, onTileError, onTileRendered }: SceneProps): ReactElement {
  // Derived from this capture's own room mesh, and meaningful only because THIS
  // staged capture is what is mounted — hence the explicit "staged" source.
  const transform = runtimeAssetViewTransformForRoom(room, "staged");
  const camera = runtimeAssetCameraViewForRoom(room, "staged");

  return (
    <Canvas
      frameloop="demand"
      dpr={[1, 2]}
      gl={{ powerPreference: "high-performance", antialias: false }}
      camera={{
        position: [...camera.position] as [number, number, number],
        fov: camera.fov,
        near: 0.1,
        far: 500,
      }}
      data-testid="room-captures-canvas"
    >
      <ambientLight intensity={1} />
      {urls.map((url, index) => (
        <NativeSplatLayer
          key={url}
          url={url}
          position={[...transform.position] as [number, number, number]}
          rotation={[...transform.rotation] as [number, number, number]}
          scale={transform.scale}
          // One renderer host per scene: a host per tile is a renderer per
          // tile, measured at 14 fps against 176 on the same room (T-574).
          includeRendererHost={index === 0}
          onLoad={onTileLoad}
          onError={onTileError}
          onRendered={onTileRendered}
        />
      ))}
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={camera.dampingFactor}
        target={[...camera.target] as [number, number, number]}
        minDistance={camera.minDistance}
        maxDistance={camera.maxDistance}
        panSpeed={camera.panSpeed}
        rotateSpeed={camera.rotateSpeed}
        zoomSpeed={camera.zoomSpeed}
        minPolarAngle={camera.minPolarAngle}
        maxPolarAngle={camera.maxPolarAngle}
      />
    </Canvas>
  );
}

export function RoomCapturesPage(): ReactElement {
  const params = useParams<{ venueSlug?: string; roomSlug?: string }>();
  const navigate = useNavigate();
  const room: TradesHallRuntimeRoomSlug = isCapturedRoom(params.roomSlug)
    ? params.roomSlug
    : DEFAULT_ROOM;

  const bundle = roomSplatBundle(room);
  const urls = useMemo(
    () => roomSplatTileUrls(room, import.meta.env.VITE_SPLAT_BASE_URL),
    [room],
  );

  // Scope retained events to the mounted room before child effects run. A
  // reset effect could otherwise erase an early draw or a cached decode.
  const readiness = useMemo(() => ({
    decoded: new Map<string, number>(),
    failures: new Map<string, string>(),
    drawn: new Set<string>(),
  }), [urls]);
  const [progress, setProgress] = useState<CaptureProgress>({ settled: 0, splats: 0, failed: 0, complete: false });

  const onTileLoad = useCallback((event: NativeSplatLoadEvent) => {
    readiness.decoded.set(event.url, event.splatCount);
  }, [readiness]);

  const onTileError = useCallback((event: NativeSplatErrorEvent) => {
    readiness.failures.set(event.url, event.error.message);
  }, [readiness]);

  const onTileRendered = useCallback((url: string) => {
    readiness.drawn.add(url);
  }, [readiness]);

  // Progress keeps reporting decoded bytes/counts while successful sources
  // finish upload and compilation. Only a real draw ends their activity.
  // Told before the page is painted: after a change of room the line would
  // otherwise set the old room's count against the new room's tiles.
  useLayoutEffect(() => {
    const report = (): void => {
      const next: CaptureProgress = {
        settled: urls.filter((url) => readiness.decoded.has(url) || readiness.failures.has(url)).length,
        // Only what is on the screen: a tile can fail after it was decoded, or even drawn.
        splats: urls.reduce((sum, url) => sum + (readiness.failures.has(url) ? 0 : readiness.decoded.get(url) ?? 0), 0),
        failed: urls.filter((url) => readiness.failures.has(url)).length,
        complete: urls.length > 0 && urls.every((url) => readiness.failures.has(url)
          || (readiness.decoded.has(url) && readiness.drawn.has(url))),
      };
      // Same values, same object: React then leaves the page, its canvas and every tile's layer as they are.
      setProgress((shown) => (sameProgress(shown, next) ? shown : next));
    };
    report();
    // It runs on when every tile is drawn: a tile can still fail after that, and is counted then.
    const timer = setInterval(report, 400);
    return () => { clearInterval(timer); };
  }, [readiness, urls]);

  const total = urls.length;
  const { settled, complete } = progress;

  return (
    <main className="captures">
      <header className="captures__head">
        <div>
          <h1 className="captures__title">Room captures</h1>
          <p className="captures__sub">
            Trades Hall of Glasgow — {String(roomsWithSplatBundles().length)} rooms captured with XGRIDS.
          </p>
        </div>
        <p className="captures__claim" data-testid="captures-claim">{STAGED_CAPTURE_STATUS}</p>
      </header>

      <div className="captures__body">
        <nav className="captures__rail" aria-label="Captured rooms">
          {roomsWithSplatBundles().map((slug) => {
            const entry = roomSplatBundle(slug);
            const active = slug === room;
            return (
              <button
                key={slug}
                type="button"
                className={`captures__room${active ? " captures__room--active" : ""}`}
                aria-current={active ? "true" : undefined}
                onClick={() => {
                  void navigate(`/venues/${params.venueSlug ?? VENUE_SLUG}/captures/${slug}`);
                }}
              >
                <span className="captures__roomName">{displayName(slug)}</span>
                <span className="captures__roomMeta">
                  {entry === null
                    ? "—"
                    : `${formatCount(roomSplatServedSplats(slug))} splats · ` +
                      `${formatMb(roomSplatServedBytes(slug))} · ` +
                      `${String(roomSplatServedTileCount(slug))} of ${String(entry.tiles.length)} tiles`}
                </span>
                <span className={`captures__badge captures__badge--${entry?.alignmentConfidence ?? "review"}`}>
                  {entry?.alignmentConfidence === "confident" ? "aligned" : "alignment under review"}
                </span>
              </button>
            );
          })}
        </nav>

        <section className="captures__stage" aria-label={`${displayName(room)} capture`}>
          <div className="captures__canvas">
            {total > 0
              ? (
                <CaptureScene
                  key={room}
                  room={room}
                  urls={urls}
                  onTileLoad={onTileLoad}
                  onTileError={onTileError}
                  onTileRendered={onTileRendered}
                />
              )
              : <p className="captures__empty">No capture staged for this room.</p>}
          </div>

          <footer className="captures__status" data-testid="captures-status">
            {complete ? (
              <span>{`${formatCount(progress.splats)} splats across ${tilesWords(total - progress.failed)}`}</span>
            ) : total > 0 ? (
              <ActivityStatus progress={Math.round((settled / total) * 100)}>
                {`Loading ${String(settled)}/${String(total)} tiles`}
              </ActivityStatus>
            ) : <span>No capture staged for this room.</span>}
            {progress.failed > 0 && (
              <span className="captures__failed">{tilesWords(progress.failed)} failed</span>
            )}
            {bundle !== null && <span className="captures__note">{bundle.alignmentNote}</span>}
          </footer>
        </section>
      </div>
    </main>
  );
}
