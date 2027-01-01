import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  Children, Fragment, cloneElement, isValidElement, lazy, useEffect, type ComponentType, type ReactElement, type ReactNode,
} from "react";
import { MemoryRouter } from "react-router-dom";
import { DefaultLoadingManager } from "three";
import { TwinManifestSchema } from "@omnitwin/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { meshWasRead } from "../mesh-bytes.js";
import type { PanoStageProps } from "../PanoStage.js";
import type { TravelControlsProps } from "../TravelControls.js";
import { TWIN_FIXTURE_MANIFEST_EQUIRECT } from "../__fixtures__/twin-fixture.js";

// ---------------------------------------------------------------------------
// What the tour puts on the line, and in which order. On a slow line a
// neighbour's large picture beside the visitor's own is the difference between
// one second and ten, so the order is held here: their own view, then the
// neighbours' previews, then their large pictures one at a time.
//
// The line is a stub: every request waits until the test lets it land, fail or
// drop, so no clock decides anything. The canvas is not drawn; what stands on
// it (the stages, the travel controls, the decode-ahead queue, the model) is
// read off it. Only the model is really put up, with all that stands around it,
// because its loader throws where it stands. requestAnimationFrame is a hand-cranked queue, as in
// TwinViewer.usher.test.tsx.
// ---------------------------------------------------------------------------

interface AheadQueueProps { readonly resting: boolean; readonly ownViewRef: { current: { nodeId: string } } }
// The queue that decodes ahead looks once, when its module loads, whether there is such a thing.
vi.hoisted(() => {
  globalThis.requestIdleCallback = () => 0;
  globalThis.cancelIdleCallback = () => undefined;
});
const canvas = vi.hoisted(() => ({
  travel: null as TravelControlsProps | null,
  stages: new Map<string, PanoStageProps>(),
  /** The computer's two other takers of the line, as last put on the canvas. */
  aheadQueue: null as ReactElement<AheadQueueProps> | null,
  decodesAhead: false,
  model: false,
}));
/** The model's loader: it throws while the line is broken, and goes on throwing
 *  the failure it has kept until it is told to forget it. */
const loader = vi.hoisted(() => ({
  broken: false,
  kept: false,
  tries: 0,
  /** How often the dollhouse's stage was put up with the model in it. */
  putUp: 0,
  /** The address it read the file from; like a failure, kept until it is told to forget. */
  readFrom: null as string | null,
  /** Stands in the model's place while it is on its way, and holds it back. */
  coming: null as ComponentType | null,
  use(address: string): void {
    loader.tries += 1;
    loader.readFrom ??= DefaultLoadingManager.resolveURL(address);
    if (loader.broken) loader.kept = true;
    if (loader.kept) throw new Error("Could not load dollhouse.glb: Failed to fetch");
  },
}));
vi.mock("../ParallaxStage.js", () => ({
  ParallaxStage: ({ meshUrl }: { meshUrl: string }) => {
    loader.use(meshUrl);
    const Coming = loader.coming;
    return <>{Coming !== null && <Coming />}<i data-testid="model" /></>;
  },
}));
vi.mock("../DollhouseStage.js", () => ({
  DOLLHOUSE_DOT_RADIUS_M: 0.18,
  DollhouseStage: ({ meshUrl }: { meshUrl: string }) => {
    useEffect(() => { loader.putUp += 1; }, []);
    loader.use(meshUrl);
    const Coming = loader.coming;
    return <>{Coming !== null && <Coming />}<i data-testid="model" /></>;
  },
  // Fetching ahead tells nobody when it fails, but the loader keeps the failure.
  preloadDollhouse: (meshUrl: string) => {
    loader.readFrom ??= DefaultLoadingManager.resolveURL(meshUrl);
    if (loader.broken) loader.kept = true;
  },
}));

vi.mock("@react-three/fiber", () => ({
  Canvas: ({ children }: { children?: ReactNode }) => {
    canvas.decodesAhead = false;
    canvas.model = false;
    const models: ReactNode[] = [];
    const inspect = (nodes: ReactNode): void => {
      Children.forEach(nodes, (node) => {
        if (!isValidElement(node)) return;
        const name = typeof node.type === "function" ? node.type.name : "";
        if (name === "TravelControls") canvas.travel = node.props as TravelControlsProps;
        else if (name === "PanoStage") {
          const props = node.props as PanoStageProps;
          canvas.stages.set(props.nodeId, props);
        } else if (name === "NeighborWarmer") {
          canvas.aheadQueue = node as ReactElement<AheadQueueProps>;
          canvas.decodesAhead = !canvas.aheadQueue.props.resting;
        } else if (name === "ParallaxStage" || name === "DollhouseStage") canvas.model = true;
        else {
          const had = canvas.model;
          inspect((node.props as { children?: ReactNode }).children);
          // The outermost thing around the model that is not just a fragment.
          if (canvas.model && !had && node.type !== Fragment) models.push(<Fragment key="model">{node}</Fragment>);
        }
      });
    };
    inspect(children);
    return <div data-testid="canvas">{models.at(-1)}</div>;
  },
  useFrame: (): void => undefined,
  useThree: (): undefined => undefined,
}));
vi.mock("@react-three/drei", () => ({
  OrbitControls: (): null => null,
  useGLTF: { clear: (): void => { loader.kept = false; loader.readFrom = null; } },
}));
vi.mock("three/examples/jsm/libs/meshopt_decoder.module.js", () => ({
  MeshoptDecoder: { ready: Promise.resolve(), supported: true },
}));

const { TwinViewer } = await import("../TwinViewer.js");
const { __resetEquirectRegistryForTests } = await import("../useEquirectTexture.js");

/** The view the tour opens on, its three neighbours, and one beyond the nearest. */
const OWN = "scan_020";
const NEAR = "scan_021";
const MIDDLE = "scan_022";
const FAR = "scan_023";
const BEYOND = "scan_024";
const viewpoint = (id: string, index: number, x: number): unknown => ({
  id, index, pose: { q: [1, 0, 0, 0], t: [x, 0, 1.5] }, floor: 0, roomSlug: null,
});
const MANIFEST = TwinManifestSchema.parse({
  ...TWIN_FIXTURE_MANIFEST_EQUIRECT,
  capture: { ...TWIN_FIXTURE_MANIFEST_EQUIRECT.capture, scanCount: 5 },
  entryNodeId: OWN,
  nodes: [viewpoint(OWN, 0, 0), viewpoint(NEAR, 1, 2), viewpoint(MIDDLE, 2, -3), viewpoint(FAR, 3, -4), viewpoint(BEYOND, 4, 5)],
  // Neither the order nor the direction of the edges is the order of distance.
  edges: [
    { a: FAR, b: OWN, distanceM: 4 },
    { a: OWN, b: MIDDLE, distanceM: 3 },
    { a: OWN, b: NEAR, distanceM: 2 },
    { a: NEAR, b: BEYOND, distanceM: 3 },
  ],
});

const small = (id: string): string => `${id} 512`;
const large = (id: string): string => `${id} 4096`;
const MODEL = "model";
const MODEL_ADDRESS = "/twin/test/mesh/dollhouse.glb";

interface OnTheLine { readonly answer: (response: unknown) => void; readonly drop: () => void }
let asked: string[] = [];
let askedLow: string[] = [];
let stopped: string[] = [];
const waiting = new Map<string, OnTheLine>();

/** Lets everything that follows from the last event happen. */
async function settle(): Promise<void> {
  await act(async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });
}
function onTheLine(picture: string): OnTheLine {
  const one = waiting.get(picture);
  if (one === undefined) throw new Error(`${picture} is not on the line; there are: ${[...waiting.keys()].join(", ")}`);
  return one;
}
/** Lets the view they stand in, and all its neighbours, have their pictures. */
async function landThePictures(): Promise<void> {
  const pictures = (): readonly string[] => [...waiting.keys()].filter((one) => one !== MODEL);
  while (pictures().length > 0) await land(...pictures());
}
async function landEverything(): Promise<void> {
  while (waiting.size > 0) await land(...waiting.keys());
}
async function land(...pictures: readonly string[]): Promise<void> {
  for (const picture of pictures) onTheLine(picture).answer({ ok: true, blob: () => Promise.resolve(new Blob([picture])) });
  await settle();
}
/** What has been asked for since the last time this was read. */
function newlyAsked(): readonly string[] {
  const since = asked;
  asked = [];
  return since;
}

let clock = 0;
let lastFrame = 0;
const frames = new Map<number, FrameRequestCallback>();
async function glideToTheEnd(): Promise<void> {
  for (let frame = 0; frame < 300; frame += 1) {
    clock += 16;
    const due = [...frames.values()];
    frames.clear();
    act(() => { for (const callback of due) callback(clock); });
  }
  await settle();
}
async function stepTo(id: string): Promise<void> {
  act(() => { canvas.travel?.onTravel(id); });
  await settle();
}
function stage(id: string): PanoStageProps {
  const props = canvas.stages.get(id);
  if (props === undefined) throw new Error(`No stage for ${id}`);
  return props;
}
async function open(address = "/twin"): Promise<void> {
  render(<MemoryRouter initialEntries={[address]}>
    <TwinViewer manifest={MANIFEST} assetBase="/twin/test" />
  </MemoryRouter>);
  await settle();
}

beforeEach(() => {
  loader.broken = false;
  loader.kept = false;
  loader.coming = null;
  loader.tries = 0;
  loader.putUp = 0;
  loader.readFrom = null;
  // Like the loader, it remembers a model for as long as the page is open.
  meshWasRead(MODEL_ADDRESS, false);
  asked = [];
  askedLow = [];
  stopped = [];
  waiting.clear();
  canvas.travel = null;
  canvas.stages.clear();
  canvas.aheadQueue = null;
  frames.clear();
  clock = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    lastFrame += 1;
    frames.set(lastFrame, callback);
    return lastFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number): void => { frames.delete(id); });
  vi.stubGlobal("createImageBitmap", vi.fn());
  vi.stubGlobal("fetch", (url: string, init?: { signal?: AbortSignal; priority?: string }) => new Promise((resolve, reject) => {
    const picture = url.endsWith("/dollhouse.glb")
      ? MODEL
      : url.replace(/^.*\/tiles\/(\w+)\/equirect_(\d+)\.webp$/u, "$1 $2");
    if (init?.priority === "low") askedLow.push(picture);
    let open = true;
    const close = (): void => {
      open = false;
      if (waiting.get(picture) === request) waiting.delete(picture);
    };
    const request: OnTheLine = {
      answer: (response) => { close(); resolve(response); },
      drop: () => { close(); reject(new TypeError("Failed to fetch")); },
    };
    asked.push(picture);
    waiting.set(picture, request);
    init?.signal?.addEventListener("abort", () => {
      if (!open) return;
      close();
      stopped.push(picture);
      reject(new DOMException("Aborted", "AbortError"));
    });
  }));
});
afterEach(() => { cleanup(); __resetEquirectRegistryForTests(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("the pictures on the line", () => {
  it("are the visitor's own first, then the neighbours' previews, then their large ones, one after another", async () => {
    await open();
    expect(newlyAsked()).toEqual([small(OWN), large(OWN)]);
    await land(small(OWN));
    expect(newlyAsked()).toEqual([]);
    await land(large(OWN));
    expect(newlyAsked()).toEqual([small(NEAR), small(MIDDLE), small(FAR)]);
    await land(small(FAR), small(NEAR));
    expect(newlyAsked()).toEqual([]);
    await land(small(MIDDLE));
    expect(newlyAsked()).toEqual([large(NEAR)]);
    await land(large(NEAR));
    expect(newlyAsked()).toEqual([large(MIDDLE)]);
    await land(large(MIDDLE));
    expect(newlyAsked()).toEqual([large(FAR)]);
    await land(large(FAR));
    expect(newlyAsked()).toEqual([]);
    expect(stopped).toEqual([]);
  });

  it.each([
    ["missing", (picture: string) => { onTheLine(picture).answer({ ok: false }); }],
    ["lost with the line", (picture: string) => { onTheLine(picture).drop(); }],
  ])("go on past a picture that is %s", async (_what, fail) => {
    await open();
    await land(small(OWN));
    fail(large(OWN));
    await settle();
    fail(small(NEAR));
    await land(small(MIDDLE), small(FAR));
    newlyAsked();
    fail(large(NEAR));
    await settle();
    expect(newlyAsked()).toEqual([large(MIDDLE)]);
    fail(large(MIDDLE));
    await settle();
    expect(newlyAsked()).toEqual([large(FAR)]);
  });

  it("are those of the view they walk to from the moment they set off, and the rest stops", async () => {
    await open();
    await land(small(OWN));
    await land(large(OWN));
    await land(small(NEAR), small(MIDDLE), small(FAR));
    await land(large(NEAR));
    newlyAsked();
    // MIDDLE's large picture is on its way when they turn to FAR.
    await stepTo(FAR);
    expect(stopped).toEqual([large(MIDDLE)]);
    expect(newlyAsked()).toEqual([small(FAR), large(FAR)]);
    await land(small(FAR));
    // The glide ends with it still coming: it is the same request.
    await glideToTheEnd();
    expect(canvas.travel?.currentNode.id).toBe(FAR);
    expect(newlyAsked()).toEqual([]);
    expect(stopped).toEqual([large(MIDDLE)]);
    await land(large(FAR));
    expect(newlyAsked()).toEqual([small(OWN)]);
  });

  it("go on with a neighbour's large picture that is half here when they step to that neighbour", async () => {
    await open();
    await land(small(OWN));
    await land(large(OWN));
    await land(small(NEAR), small(MIDDLE), small(FAR));
    expect(newlyAsked()).toContain(large(NEAR));
    await stepTo(NEAR);
    await land(small(NEAR));
    expect(stopped).toEqual([]);
    expect(newlyAsked()).toEqual([small(NEAR)]);
    await land(large(NEAR));
    expect(newlyAsked()).toEqual([small(OWN), small(BEYOND)]);
  });

  /** The stage says that the view could not be shown sharp; they press the button. */
  const retry = async (): Promise<void> => {
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    act(() => { stage(OWN).onFailure?.(OWN, true); });
    newlyAsked();
    fireEvent.click(screen.getByRole("button", { name: "Retry view" }));
    await settle();
  };

  it("are their own alone when they ask for a failed view again", async () => {
    await open();
    await land(small(OWN));
    onTheLine(large(OWN)).drop();
    await settle();
    await land(small(NEAR), small(MIDDLE), small(FAR));
    await retry();
    expect(stopped).toEqual([large(NEAR)]);
    expect(newlyAsked()).toEqual([large(OWN)]);
    await land(large(OWN));
    expect(newlyAsked()).toEqual([small(NEAR), small(MIDDLE), small(FAR)]);
  });

  it("are asked for afresh on a retry, not taken from an answer that was no picture", async () => {
    // A hotel's network answers with its sign-in page until they have signed in.
    await open();
    await land(small(OWN));
    await land(large(OWN));
    await retry();
    expect(newlyAsked()).toEqual([large(OWN)]);
  });

  it("are asked for afresh on a retry, not joined to a request that hangs", async () => {
    await open();
    await land(small(OWN));
    await retry();
    expect(newlyAsked()).toEqual([large(OWN)]);
    expect(stopped).toEqual([large(OWN)]);
    await land(large(OWN));
    expect(newlyAsked()).toEqual([small(NEAR), small(MIDDLE), small(FAR)]);
  });

  it("are asked for afresh when they step away from a view that hangs, and come back", async () => {
    await open();
    await land(small(OWN));
    await stepTo(NEAR);
    expect(stopped).toEqual([large(OWN)]);
    await land(small(NEAR));
    await glideToTheEnd();
    newlyAsked();
    await stepTo(OWN);
    expect(stopped).toEqual([large(OWN), large(NEAR)]);
    expect(newlyAsked()).toEqual([small(OWN), large(OWN)]);
  });

  it("leave their own to its stage in a browser that can only show pictures by themselves", async () => {
    // Without createImageBitmap a stage loads an <img>, which shares no request:
    // asking here as well would send their own pictures twice.
    vi.stubGlobal("createImageBitmap", undefined);
    await open();
    expect(newlyAsked()).toEqual([small(NEAR), small(MIDDLE), small(FAR)]);
    await land(small(NEAR), small(MIDDLE), small(FAR));
    expect(newlyAsked()).toEqual([large(NEAR)]);
  });

  it("are all given up when the page is left", async () => {
    await open();
    await land(small(OWN));
    cleanup();
    await settle();
    expect(stopped).toEqual([large(OWN)]);
    expect(waiting.size).toBe(0);
  });
});

describe("on a computer, the building's model and the decoding ahead", () => {
  let idle: (() => void)[] = [];
  const runIdle = async (): Promise<void> => {
    const due = idle;
    idle = [];
    act(() => { for (const run of due) run(); });
    await settle();
  };
  beforeEach(() => {
    idle = [];
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(pointer: fine)", media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    vi.stubGlobal("requestIdleCallback", (run: () => void): number => idle.push(run));
    vi.stubGlobal("cancelIdleCallback", (): void => { idle = []; });
  });

  const takers = (): unknown => ({ model: canvas.model, decodesAhead: canvas.decodesAhead });

  it("wait their turn: the decoding for the visitor's own large picture, the model for the neighbours' too", async () => {
    await open();
    await land(small(OWN));
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    expect(takers()).toEqual({ model: false, decodesAhead: false });
    await land(large(OWN));
    expect(takers()).toEqual({ model: false, decodesAhead: true });
    await land(small(NEAR), small(MIDDLE), small(FAR));
    await land(large(NEAR));
    await land(large(MIDDLE));
    expect(takers()).toEqual({ model: false, decodesAhead: true });
    expect(waiting.has(MODEL)).toBe(false);
    await land(large(FAR));
    // The next view's pictures overtake the model, however far it has come.
    expect(askedLow).toEqual([MODEL]);
    expect(takers()).toEqual({ model: false, decodesAhead: true });
    await land(MODEL);
    expect(takers()).toEqual({ model: true, decodesAhead: true });
    expect(loader.readFrom).toMatch(/^blob:/u);
    // The next view's own pictures stop the decoding ahead again. The model stays.
    await stepTo(FAR);
    expect(takers()).toEqual({ model: true, decodesAhead: false });
  });

  it.each([
    ["give up a neighbour's picture when they step elsewhere", FAR, [large(NEAR)]],
    ["go on with it when they step to that neighbour", NEAR, []],
  ])("%s", async (_what, to, givenUp) => {
    await open();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    await landEverything();
    const queue = canvas.aheadQueue;
    if (queue === null) throw new Error("Nothing decodes ahead");
    // The queue alone from here: nobody else holds the picture it fetches.
    cleanup();
    await settle();
    newlyAsked();
    const own = { current: { nodeId: OWN } };
    const { rerender } = render(cloneElement(queue, { resting: false, ownViewRef: own }));
    await runIdle();
    expect(newlyAsked()).toEqual([large(NEAR)]);
    own.current = { nodeId: to };
    rerender(cloneElement(queue, { resting: true, ownViewRef: own }));
    await settle();
    expect(stopped).toEqual(givenUp);
  });

  it.each([
    ["presses", (): void => { fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" })); }],
    ["reaches for", (): void => { fireEvent.focus(screen.getByRole("radio", { name: "Dollhouse" })); }],
  ])("go on with the model, and do not ask for it twice, when somebody %s the dollhouse while it is on its way", async (_what, reach) => {
    await open();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    await landThePictures();
    newlyAsked();
    reach();
    // Whoever reaches for the dollhouse sends for the model in a timer of no length.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(loader.readFrom).toBeNull();
    await land(MODEL);
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(loader.readFrom).toMatch(/^blob:/u);
    expect(stopped).toEqual([]);
    expect(newlyAsked()).toEqual([]);
  });

  it("say nothing in the walk, however long the model takes, and say so to whoever goes to the dollhouse meanwhile", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const pass = (milliseconds: number): void => { act(() => { vi.advanceTimersByTime(milliseconds); }); };
    loader.coming = lazy(() => new Promise<{ default: () => null }>(() => undefined));
    await open();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    await landThePictures();
    expect(waiting.has(MODEL)).toBe(true);
    pass(60_000);
    expect(screen.queryByText("Loading the building model…")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" }));
    await settle();
    pass(1000);
    expect(screen.getByText("Loading the building model…")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Walk" }));
    await settle();
    expect(screen.queryByText("Loading the building model…")).toBeNull();
    // The walk's own stage waits for it now, and still nobody is told.
    await land(MODEL);
    expect(canvas.model).toBe(true);
    pass(60_000);
    expect(screen.queryByText("Loading the building model…")).toBeNull();
  });

  it("let the model go when the page is left, on its way or in its loader's hands", async () => {
    loader.coming = lazy(() => new Promise<{ default: () => null }>(() => undefined));
    const untilTheModel = async (): Promise<void> => {
      await open();
      act(() => { stage(OWN).onTier?.(OWN, "preview"); });
      await runIdle();
      await landThePictures();
    };
    await untilTheModel();
    cleanup();
    await settle();
    expect(stopped).toEqual([MODEL]);
    await untilTheModel();
    await land(MODEL);
    expect(DefaultLoadingManager.resolveURL(MODEL_ADDRESS)).toMatch(/^blob:/u);
    cleanup();
    expect(DefaultLoadingManager.resolveURL(MODEL_ADDRESS)).toBe(MODEL_ADDRESS);
  });

  it("leave the model to its loader when it is lost under somebody who waits for the dollhouse", async () => {
    await open();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    await landThePictures();
    fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" }));
    await settle();
    expect(loader.readFrom).toBeNull();
    onTheLine(MODEL).drop();
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(loader.readFrom).toBe(MODEL_ADDRESS);
  });

  it("do not ask for the model again when somebody has had it in the dollhouse", async () => {
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" }));
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: "Walk" }));
    await settle();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    // The walk has it at once, whatever its pictures still wait for.
    expect(screen.getByTestId("model")).toBeTruthy();
    await landEverything();
    expect(asked).not.toContain(MODEL);
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(loader.readFrom).toBe(MODEL_ADDRESS);
  });

  it.each([
    ["for the first time", false],
    ["once more, after a failure", true],
  ])("do not fetch the model beside its loader when they leave the dollhouse while it is asked for %s", async (_which, failedBefore) => {
    loader.kept = failedBefore;
    loader.coming = lazy(() => new Promise<{ default: () => null }>(() => undefined));
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" }));
    await settle();
    fireEvent.click(screen.getByRole("radio", { name: "Walk" }));
    await settle();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    await landEverything();
    expect(asked).not.toContain(MODEL);
    expect(canvas.model).toBe(true);
  });

  it("do not ask for the model again when somebody leaves the tour and comes back to it", async () => {
    const arriveAndLook = async (): Promise<void> => {
      await open();
      act(() => { stage(OWN).onTier?.(OWN, "preview"); });
      await runIdle();
      await landEverything();
      expect(screen.getByTestId("model")).toBeTruthy();
    };
    await arriveAndLook();
    expect(newlyAsked()).toContain(MODEL);
    cleanup();
    await settle();
    await arriveAndLook();
    expect(asked).not.toContain(MODEL);
  });

  it("do not send the model down a line that has just failed", async () => {
    await open();
    await land(small(OWN));
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    onTheLine(large(OWN)).drop();
    await settle();
    for (const id of [NEAR, MIDDLE, FAR]) onTheLine(small(id)).drop();
    await settle();
    for (const id of [NEAR, MIDDLE, FAR]) {
      onTheLine(large(id)).drop();
      await settle();
    }
    expect(waiting.size).toBe(0);
    expect(takers()).toEqual({ model: false, decodesAhead: true });
    // The line is back, and the next view gets everything: now it goes.
    await stepTo(NEAR);
    await land(small(NEAR));
    await land(large(NEAR));
    await land(small(OWN), small(BEYOND));
    await land(large(OWN));
    await land(large(BEYOND));
    await land(MODEL);
    expect(takers()).toEqual({ model: true, decodesAhead: true });
  });

  it("have the line at once when somebody asks for the dollhouse before their view is sharp", async () => {
    await open();
    await land(small(OWN));
    fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" }));
    await settle();
    expect(canvas.model).toBe(true);
    expect(stopped).toEqual([large(OWN)]);
    newlyAsked();
    // Back in the walk their own view comes first again.
    fireEvent.click(screen.getByRole("radio", { name: "Walk" }));
    await settle();
    expect(newlyAsked()).toEqual([small(OWN), large(OWN)]);
  });

  it.each([
    ["the line breaks under it", async (): Promise<void> => { onTheLine(MODEL).drop(); await settle(); }],
    ["it is not there", async (): Promise<void> => {
      onTheLine(MODEL).answer({ ok: false, blob: () => Promise.resolve(new Blob(["not here"])) });
      await settle();
    }],
    ["what came cannot be read", async (): Promise<void> => { loader.broken = true; await land(MODEL); }],
  ])("leave the walk as it is when the model does not come because %s, and ask for it again at a next view", async (_why, lose) => {
    await open();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    await landThePictures();
    newlyAsked();
    await lose();
    // It was asked for and did not come: the tour stands there, says nothing, and leaves the line alone.
    expect(waiting.size).toBe(0);
    expect(newlyAsked()).toEqual([]);
    expect(DefaultLoadingManager.resolveURL(MODEL_ADDRESS)).toBe(MODEL_ADDRESS);
    expect(screen.getByTestId("twin-node-label")).toBeTruthy();
    expect(canvas.model).toBe(false);
    expect(screen.queryByText("The building model could not load.")).toBeNull();
    loader.broken = false;
    await stepTo(NEAR);
    await landThePictures();
    expect(canvas.model).toBe(false);
    // A new file, and not the one that could not be read.
    await land(MODEL);
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(loader.readFrom).toMatch(/^blob:/u);
    expect(DefaultLoadingManager.resolveURL(MODEL_ADDRESS)).toBe(MODEL_ADDRESS);
  });

  it("stop asking for a model that three views did not bring", async () => {
    const loseTheModel = async (): Promise<void> => {
      await landThePictures();
      onTheLine(MODEL).drop();
      await settle();
    };
    await open();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    await runIdle();
    await loseTheModel();
    for (const next of [NEAR, OWN]) {
      await stepTo(next);
      await glideToTheEnd();
      await loseTheModel();
    }
    await stepTo(NEAR);
    await glideToTheEnd();
    await landThePictures();
    expect(waiting.size).toBe(0);
    // Whoever asks for the dollhouse still gets it, and the walk has it then too.
    fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" }));
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Walk" }));
    await settle();
    await landEverything();
    expect(screen.getByTestId("model")).toBeTruthy();
  });

  it("do not answer a press on Dollhouse with a failure nobody saw", async () => {
    // It was sent for in the walk, or by a hover; the line broke and has come back.
    loader.kept = true;
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" }));
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(screen.queryByText("The building model could not load.")).toBeNull();
    expect(screen.queryByText("Loading the building model…")).toBeNull();
  });

  it("say that the dollhouse is coming after Try again, and keep the keyboard's place", async () => {
    loader.broken = true;
    await open("/twin?mode=dollhouse");
    loader.broken = false;
    let arrive = (): void => undefined;
    loader.coming = lazy(() => new Promise<{ default: () => null }>((resolve) => {
      arrive = () => { resolve({ default: () => null }); };
    }));
    const button = screen.getByRole("button", { name: "Try again" });
    button.focus();
    fireEvent.click(button);
    await settle();
    expect(screen.getByText("Loading the building model…")).toBeTruthy();
    expect(screen.queryByText("The building model could not load.")).toBeNull();
    expect(screen.queryByTestId("model")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Dollhouse" }));
    // The same request serves the plan, and the words stay until it has come.
    fireEvent.click(screen.getByRole("radio", { name: "Plan" }));
    await settle();
    expect(screen.getByText("Loading the building model…")).toBeTruthy();
    arrive();
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(screen.queryByText("Loading the building model…")).toBeNull();
  });

  it("do not answer Try again with a failure nobody saw", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    loader.broken = true;
    await open("/twin?mode=dollhouse");
    // The keyboard passes over the switch while the message stands and the line is down.
    fireEvent.focus(screen.getByRole("radio", { name: "Dollhouse" }));
    act(() => { vi.runOnlyPendingTimers(); });
    loader.broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(screen.queryByText("The building model could not load.")).toBeNull();
  });

  it("say so when the dollhouse does not come, and ask for it afresh", async () => {
    loader.broken = true;
    await open("/twin?mode=dollhouse");
    expect(screen.getByText("The building model could not load.")).toBeTruthy();
    expect(screen.queryByTestId("model")).toBeNull();
    // The line is still gone: it says so again.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.getByText("The building model could not load.")).toBeTruthy();
    // It is back: now the button brings the model.
    loader.broken = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(screen.queryByText("The building model could not load.")).toBeNull();
  });

  it("ask for a dollhouse that did not come once more when somebody goes back to the walk and returns", async () => {
    loader.broken = true;
    await open("/twin?mode=dollhouse");
    fireEvent.click(screen.getByRole("radio", { name: "Walk" }));
    await settle();
    expect(screen.queryByText("The building model could not load.")).toBeNull();
    loader.broken = false;
    fireEvent.click(screen.getByRole("radio", { name: "Dollhouse" }));
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(screen.queryByText("The building model could not load.")).toBeNull();
  });
});

describe("the first hint of how to move", () => {
  it("waits for a view to walk in, for somebody who began in the dollhouse", async () => {
    window.localStorage.removeItem("vv-twin-coach-seen");
    await open("/twin?mode=dollhouse");
    expect(screen.getByTestId("model")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Walk" }));
    await settle();
    expect(screen.queryByTestId("twin-coach")).toBeNull();
    expect(window.localStorage.getItem("vv-twin-coach-seen")).toBeNull();
    act(() => { stage(OWN).onTier?.(OWN, "preview"); });
    expect(screen.getByTestId("twin-coach")).toBeTruthy();
  });
});

describe("whoever waits in the dollhouse or the plan for the building's model", () => {
  const words = (): HTMLElement | null => screen.queryByText("Loading the building model…");
  /** Until this is called the model is on its way. */
  let arrive = (): void => undefined;
  const pass = async (milliseconds: number): Promise<void> => {
    act(() => { vi.advanceTimersByTime(milliseconds); });
    await settle();
  };
  const goTo = async (where: string): Promise<void> => {
    fireEvent.click(screen.getByRole("radio", { name: where }));
    await settle();
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    loader.coming = lazy(() => new Promise<{ default: () => null }>((resolve) => {
      arrive = () => { resolve({ default: () => null }); };
    }));
  });

  it.each([
    ["in the dollhouse", "Dollhouse", false],
    ["in the plan", "Plan", false],
    ["in the dollhouse after a failure that nobody saw", "Dollhouse", true],
  ])("is told so after one second %s, and no longer once it stands there", async (_where, mode, failedBefore) => {
    loader.kept = failedBefore;
    await open();
    await goTo(mode);
    await pass(999);
    expect(words()).toBeNull();
    await pass(1);
    expect(words()?.closest('[role="status"]')).toBeTruthy();
    arrive();
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    expect(words()).toBeNull();
    // Neither its coming nor the other view of it puts it up anew.
    await goTo(mode === "Plan" ? "Dollhouse" : "Plan");
    await pass(60_000);
    expect(words()).toBeNull();
    expect(loader.putUp).toBe(1);
  });

  it("is told nothing when it is there within the second", async () => {
    await open();
    await goTo("Dollhouse");
    await pass(999);
    arrive();
    await settle();
    expect(screen.getByTestId("model")).toBeTruthy();
    await pass(60_000);
    expect(words()).toBeNull();
    // It is there at once when they come back to it.
    await goTo("Walk");
    await goTo("Plan");
    expect(screen.getByTestId("model")).toBeTruthy();
    await pass(60_000);
    expect(words()).toBeNull();
  });

  it("is told so for as long as it hangs, in the plan too, and has a new second after a walk", async () => {
    await open();
    await goTo("Dollhouse");
    await pass(600_000);
    expect(words()).toBeTruthy();
    expect(screen.queryByText("The building model could not load.")).toBeNull();
    await goTo("Plan");
    expect(words()).toBeTruthy();
    await goTo("Walk");
    expect(words()).toBeNull();
    await goTo("Dollhouse");
    await pass(999);
    expect(words()).toBeNull();
    await pass(1);
    expect(words()).toBeTruthy();
  });
});
