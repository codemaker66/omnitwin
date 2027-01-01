import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { NativeSplatLayerProps } from "../components/scene/NativeSplatLayer.js";
import { onEachDrawing } from "../test/each-drawing.js";

const layers = vi.hoisted(() => new Map<string, NativeSplatLayerProps>());
/** How many times a tile's layer has been made, all tiles together: it goes up when the page draws its picture again. */
const made = vi.hoisted(() => ({ layers: 0 }));

// The captures page mounts a native Three canvas and splat layers. Both are stubbed
// so the assertions are about what the page DECIDES — which tiles, which claim
// copy, which room — not about WebGL, which happy-dom cannot provide anyway.
vi.mock("../components/scene/NativeCanvas.js", async () => ({
  NativeCanvas: (await import("@react-three/fiber")).Canvas,
}));
vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { readonly children?: React.ReactNode }) => (
    <div data-testid="room-captures-canvas">{children}</div>
  ),
}));

vi.mock("@react-three/drei", () => ({
  OrbitControls: (props: Record<string, unknown>) => (
    <div
      data-testid="orbit-controls"
      data-target={JSON.stringify(props["target"])}
      data-max-distance={String(props["maxDistance"])}
    />
  ),
}));

vi.mock("../components/scene/NativeSplatLayer.js", () => ({
  NativeSplatLayer: (props: NativeSplatLayerProps) => {
    layers.set(props.url, props);
    made.layers += 1;
    const { url, position, scale, includeRendererHost } = props;
    return (
    <div
      data-testid="native-splat-layer"
      data-position={JSON.stringify(position)}
      data-scale={String(scale)}
      data-host={String(includeRendererHost)}
    >
      {url}
    </div>
    );
  },
}));

const { RoomCapturesPage } = await import("../pages/RoomCapturesPage.js");
const { roomSplatBundle, roomSplatServedBytes, roomSplatServedSplats } =
  await import("../data/room-splat-bundles.js");

function mount(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/captures/:roomSlug?" element={<RoomCapturesPage />} />
        <Route path="/venues/:venueSlug/captures/:roomSlug?" element={<RoomCapturesPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

// vitest runs with globals:false here, so teardown is explicit. Without it
// every render accumulates in the DOM and later assertions see earlier rooms.
afterEach(() => {
  cleanup();
  layers.clear();
  made.layers = 0;
  vi.useRealTimers();
});

/** The mounted tiles, in the page's order. */
function mountedTiles(): readonly NativeSplatLayerProps[] {
  return [...layers.values()];
}

function tileAt(index: number): NativeSplatLayerProps {
  const tile = mountedTiles()[index];
  if (tile === undefined) throw new Error(`Expected a tile at ${String(index)}`);
  return tile;
}

function load(tile: NativeSplatLayerProps, splatCount = 100): void {
  tile.onLoad?.({ url: tile.url, splatCount, localBounds: null });
}

function draw(tile: NativeSplatLayerProps): void {
  tile.onRendered?.(tile.url);
}

function fail(tile: NativeSplatLayerProps): void {
  tile.onError?.({ url: tile.url, error: new Error("The picture was lost") });
}

/** How often the page looks at what it has heard of its tiles. */
const LOOK_MS = 400;

/** Lets time pass, one look of the page at a time: in one go, React would gather every look into a single drawing. */
function pass(ms: number): void {
  for (let gone = 0; gone < ms; gone += LOOK_MS) act(() => { vi.advanceTimersByTime(LOOK_MS); });
}

function mountedUrls(): string[] {
  return screen.getAllByTestId("native-splat-layer").map((node) => node.textContent ?? "");
}

describe("RoomCapturesPage", () => {
  it("keeps activity after decode until every successful tile draws, with failures counted once", () => {
    vi.useFakeTimers();
    mount("/captures/reception-room");
    const sources = [...layers.values()];
    const [failed, ...successful] = sources;
    if (failed === undefined) throw new Error("Expected capture sources");
    act(() => {
      for (const source of sources) source.onLoad?.({ url: source.url, splatCount: 100, localBounds: null });
      failed.onError?.({ url: failed.url, error: new Error("Upload failed") });
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByTestId("captures-status").textContent).toContain(`Loading ${String(sources.length)}/${String(sources.length)} tiles`);
    expect(screen.getByRole("status")).toBeDefined();
    act(() => {
      for (const source of successful) source.onRendered?.(source.url);
      vi.advanceTimersByTime(400);
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTestId("captures-status").textContent).toContain("1 tile failed");
  });

  it("retains draw events that arrive before decode metadata and resets readiness for a different room", () => {
    vi.useFakeTimers();
    mount("/captures/reception-room");
    const previous = [...layers.values()];
    act(() => {
      for (const source of previous) source.onRendered?.(source.url);
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByRole("status")).toBeDefined();
    act(() => {
      for (const source of previous) source.onLoad?.({ url: source.url, splatCount: 100, localBounds: null });
      vi.advanceTimersByTime(400);
    });
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Grand Hall/u }));
    act(() => {
      for (const source of previous) {
        source.onLoad?.({ url: source.url, splatCount: 100, localBounds: null });
        source.onRendered?.(source.url);
      }
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByRole("status").textContent).toContain("Loading 0/");
  });

  it("never sets one room's count against another room's tiles, not for a single drawing", async () => {
    mount("/captures/reception-room");
    for (const tile of mountedTiles()) { load(tile); draw(tile); }
    await screen.findByText("500 splats across 5 tiles", {}, { timeout: 5_000 });
    const grandHall = screen.getByRole("button", { name: /Grand Hall/u });
    const lines: string[] = [];
    // It is still called when the test's end takes the page away: then there is nothing to read.
    onEachDrawing(() => {
      const itsTiles = screen.queryAllByTestId("native-splat-layer").some((tile) => tile.textContent?.includes("/grand-hall/") === true);
      if (itsTiles) lines.push(screen.queryByTestId("captures-status")?.textContent ?? "");
    });
    // Pressed from outside the test's own act, which would do the drawing and all that follows it in one go.
    setTimeout(() => { grandHall.click(); }, 0);
    await waitFor(() => { expect(lines.length).toBeGreaterThan(0); });
    expect(lines.filter((line) => !line.includes("Loading 0/12 tiles"))).toEqual([]);
  });

  it("rests once every tile is drawn", () => {
    vi.useFakeTimers();
    mount("/captures/reception-room");
    for (const tile of mountedTiles()) { load(tile); draw(tile); }
    pass(400);
    expect(screen.queryByRole("status")).toBeNull();
    const before = made.layers;
    expect(before).toBeGreaterThan(0);
    pass(60_000);
    expect(made.layers).toBe(before);
  });

  it("is done when the last tile is drawn, a while after the last was read", () => {
    vi.useFakeTimers();
    mount("/captures/reception-room");
    for (const tile of mountedTiles()) load(tile);
    pass(800);
    expect(screen.getByRole("status").textContent).toContain("Loading 5/5 tiles");
    for (const tile of mountedTiles()) draw(tile);
    pass(400);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("500 splats across 5 tiles")).toBeDefined();
  });

  it("rests while it waits for tiles it has heard nothing from", () => {
    vi.useFakeTimers();
    mount("/captures/reception-room");
    const before = made.layers;
    expect(before).toBeGreaterThan(0);
    pass(10_000);
    expect(made.layers).toBe(before);
    load(tileAt(0));
    pass(400);
    expect(screen.getByRole("status").textContent).toContain("Loading 1/");
  });

  it("still counts a tile that fails after the room was complete", () => {
    vi.useFakeTimers();
    mount("/captures/reception-room");
    for (const tile of mountedTiles()) { load(tile); draw(tile); }
    pass(400);
    expect(screen.queryByRole("status")).toBeNull();
    pass(10_000);
    expect(screen.queryByText(/tiles? failed/u)).toBeNull();
    expect(screen.getByText("500 splats across 5 tiles")).toBeDefined();
    fail(tileAt(0));
    pass(400);
    expect(screen.getByText("1 tile failed")).toBeDefined();
    expect(screen.getByText("400 splats across 4 tiles")).toBeDefined();
  });

  it("counts only the tiles that are on the screen", () => {
    vi.useFakeTimers();
    mount("/captures/grand-hall");
    const tiles = mountedTiles();
    expect(tiles).toHaveLength(12);
    fail(tileAt(1));
    for (const [index, tile] of tiles.entries()) {
      if (index === 1) continue;
      load(tile, (index + 1) * 1_000);
      draw(tile);
    }
    pass(400);
    fail(tileAt(0));
    pass(400);
    expect(screen.getByText("75,000 splats across 10 tiles")).toBeDefined();
    expect(screen.getByText("2 tiles failed")).toBeDefined();
    // A tile that has failed stays failed, whatever it reports afterwards.
    load(tileAt(1), 2_000);
    draw(tileAt(1));
    pass(400);
    expect(screen.getByText("75,000 splats across 10 tiles")).toBeDefined();
    expect(screen.getByText("2 tiles failed")).toBeDefined();
  });

  it("says so when no tile could be drawn", () => {
    vi.useFakeTimers();
    mount("/captures/grand-hall");
    for (const tile of mountedTiles()) fail(tile);
    pass(400);
    expect(screen.getByText("0 splats across 0 tiles")).toBeDefined();
    expect(screen.getByText("12 tiles failed")).toBeDefined();
  });

  it("lists every captured room", () => {
    mount("/captures");
    const rail = screen.getByRole("navigation", { name: "Captured rooms" });
    expect(rail.querySelectorAll("button")).toHaveLength(8);
  });

  it("mounts one layer per tile for the selected room", () => {
    mount("/captures/reception-room");
    const urls = mountedUrls();
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((url) => url.includes("/trades-hall/reception-room/"))).toBe(true);
  });

  it("mounts exactly one renderer host, on the first tile: a host per tile is a renderer per tile", () => {
    mount("/captures/grand-hall");
    const hosts = [...document.querySelectorAll('[data-testid="native-splat-layer"]')]
      .map((layer) => layer.getAttribute("data-host"));
    expect(hosts.length).toBeGreaterThan(1);
    expect(hosts[0]).toBe("true");
    expect(hosts.slice(1).every((host) => host === "false")).toBe(true);
  });

  it("mounts only the finest level, never a stack of every level", () => {
    mount("/captures/grand-hall");
    const bundle = roomSplatBundle("grand-hall");
    const finest = bundle?.finestLevel ?? 0;
    const byFile = new Map((bundle?.tiles ?? []).map((tile) => [tile.file, tile]));
    const urls = mountedUrls();
    expect(urls).toHaveLength(12);
    for (const url of urls) {
      const tile = byFile.get(url.split("/").pop() ?? "");
      expect(tile, url).toBeDefined();
      if (tile !== undefined && !tile.isEnvironment) expect(tile.lodLevel, url).toBe(finest);
    }
  });

  it("tells the reviewer what is served and what is merely staged", () => {
    mount("/captures/grand-hall");
    const rail = screen.getByRole("navigation", { name: "Captured rooms" });
    const meta = rail.textContent ?? "";
    // 6,019,684 splats / ~107 MB reach a viewer; 24 tiles / 200 MB sit staged.
    expect(meta).toContain(`${roomSplatServedSplats("grand-hall").toLocaleString("en-GB")} splats`);
    expect(meta).toContain(`${(roomSplatServedBytes("grand-hall") / 1024 / 1024).toFixed(0)} MB`);
    expect(meta).toMatch(/12 of 24 tiles/u);
    expect(meta).not.toMatch(/24 tiles staged/u);
    expect(meta).not.toContain("11,487,038");
  });

  it("shows the room named in the URL, not the default", () => {
    mount("/captures/saloon");
    expect(mountedUrls().every((url) => url.includes("/saloon/"))).toBe(true);
  });

  it("falls back to a real room rather than breaking on an unknown slug", () => {
    mount("/captures/not-a-room");
    expect(mountedUrls().every((url) => url.includes("/reception-room/"))).toBe(true);
  });

  it("never scales a capture, because captures and the scene are both metric", () => {
    mount("/captures/reception-room");
    for (const node of screen.getAllByTestId("native-splat-layer")) {
      expect(node.getAttribute("data-scale")).toBe("1");
    }
  });

  it("applies the room's derived transform to every tile of that room", () => {
    mount("/captures/grand-hall");
    const positions = screen.getAllByTestId("native-splat-layer")
      .map((node) => node.getAttribute("data-position"));
    expect(new Set(positions).size).toBe(1);
    expect(positions[0]).not.toBe(JSON.stringify([0, 0, 0]));
  });

  it("states that captures are staged and unregistered", () => {
    mount("/captures/reception-room");
    const claim = screen.getByTestId("captures-claim").textContent ?? "";
    expect(claim).toMatch(/staged/i);
    expect(claim).toMatch(/not yet registered/i);
  });

  it("never lets a capture read as reviewed or certified", () => {
    mount("/captures/reception-room");
    const body = document.body.textContent ?? "";
    expect(body).not.toMatch(/human reviewed/i);
    expect(body).not.toMatch(/survey-grade/i);
    expect(body).not.toMatch(/photoreal/i);
    expect(body).not.toMatch(/production ready/i);
    expect(body).not.toMatch(/certified/i);
  });

  it("marks a whole-floor capture as still under alignment review", () => {
    mount("/captures/robert-adam-room");
    const rail = screen.getByRole("navigation", { name: "Captured rooms" });
    const button = [...rail.querySelectorAll("button")]
      .find((node) => node.textContent?.includes("Robert Adam") === true);
    expect(button?.textContent).toMatch(/alignment under review/i);
  });

  it("marks a cleanly measured capture as aligned", () => {
    mount("/captures/reception-room");
    const rail = screen.getByRole("navigation", { name: "Captured rooms" });
    const button = [...rail.querySelectorAll("button")]
      .find((node) => node.textContent?.includes("Reception") === true);
    expect(button?.textContent).toMatch(/aligned/i);
    expect(button?.textContent).not.toMatch(/under review/i);
  });

  it("shows how the alignment was derived rather than presenting it as settled", () => {
    mount("/captures/reception-room");
    expect(screen.getByTestId("captures-status").textContent ?? "").toMatch(/derived from/i);
  });

  it("marks the open room for assistive technology", () => {
    mount("/captures/saloon");
    const current = screen.getByRole("navigation", { name: "Captured rooms" })
      .querySelector('[aria-current="true"]');
    expect(current?.textContent).toContain("Saloon");
  });

  it("switching rooms swaps the mounted capture", () => {
    mount("/captures/reception-room");
    expect(mountedUrls().every((url) => url.includes("/reception-room/"))).toBe(true);
    const rail = screen.getByRole("navigation", { name: "Captured rooms" });
    const saloon = [...rail.querySelectorAll("button")]
      .find((node) => node.textContent?.includes("Saloon") === true);
    fireEvent.click(saloon as HTMLElement);
    expect(mountedUrls().every((url) => url.includes("/saloon/"))).toBe(true);
  });

  it("keeps the orbit target inside the room so a drag cannot leave it", () => {
    mount("/captures/reception-room");
    const target = JSON.parse(
      screen.getByTestId("orbit-controls").getAttribute("data-target") ?? "[0,0,0]",
    ) as number[];
    expect(Math.abs(target[2] ?? 0)).toBeLessThan(14.72 / 2);
  });
});
