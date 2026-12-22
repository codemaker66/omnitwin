import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The director in react-dom with R3F's hooks faked, as the cockpit scene suites do: useFrame hands its callback to
// the test, which steps the frame loop itself, and three's intrinsics (group, primitive) render as inert elements.
// performance.now() is the test's clock, so the hold's beat and the control's settle are exact.
const r3f = vi.hoisted(() => ({
  frame: null as ((state: unknown, delta: number) => void) | null,
  now: 1_000,
  room: null as HTMLElement | null,
  camera: null as { readonly position: { toArray(): number[] } } | null,
}));
vi.mock("@react-three/fiber", async () => {
  const { PerspectiveCamera, Scene, Vector3 } = await import("three");
  const canvas = document.createElement("canvas");
  const room = document.createElement("div");
  room.append(canvas);
  const camera = new PerspectiveCamera(50, 1600 / 900, 0.1, 500);
  r3f.room = room;
  r3f.camera = camera;
  const three = {
    camera,
    controls: { target: new Vector3(), enabled: true },
    size: { width: 1600, height: 900 },
    gl: { domElement: canvas },
    scene: new Scene(),
    invalidate: (): void => undefined,
    get: (): unknown => three,
  };
  return {
    useThree: (selector: (state: typeof three) => unknown) => selector(three),
    useFrame: (callback: (state: unknown, delta: number) => void) => { r3f.frame = callback; },
  };
});
// Only the save a layout sends is replaced: a case below answers it as the API does, and chooses when it lands.
vi.mock(import("../../../api/configurations.js"), async (original) => ({ ...await original(), publicBatchSave: vi.fn() }));

const { publicBatchSave } = await import("../../../api/configurations.js");
const { editorToPlacedItem, placedItemToEditor } = await import("../../../components/editor/EditorBridge.js");
const { useEditorStore } = await import("../../../stores/editor-store.js");
const { useHallViewStore } = await import("../../../stores/hall-view-store.js");
const { usePlacementStore } = await import("../../../stores/placement-store.js");
const { currentFurniturePresentation } = await import("../../presentation-channel.js");
const { ACCIO_CAMERA_LANDSCAPE } = await import("../accio.js");
const { AssemblyReplay, REPLAY_SETTLE_MS } = await import("../AssemblyReplay.js");
const { GrandAssembly } = await import("../GrandAssembly.js");
const {
  hasSeenLayout, holdRoomEmpty, pressIsTheShows, requestAssemblyReplay, resetAssemblyRecallForTests, useAssemblyRecallStore,
} = await import("../recall.js");
const { grandHallDinner180 } = await import("../fixture.js");
const { pressPlannerPresent } = await import("../../../components/editor/planner-present.js");
const { usePlannerArrivalStore } = await import("../../../stores/planner-arrival-store.js");
const { PlannerThreshold } = await import("../../../components/editor/PlannerThreshold.js");
const { PlannerBehindCurtain } = await import("../../../components/editor/PlannerBehindCurtain.js");

// Three rounds of twelve from the 180-seat dinner, as the e2e opens them.
const SEATED = new Set(["ga-group-01", "ga-group-02", "ga-group-03"]);
const layout = grandHallDinner180().filter((item) => item.groupId !== null && SEATED.has(item.groupId));
const FRAME = 1 / 60;

/** One frame of the planner's loop, `seconds` after the last. */
function frame(seconds = FRAME): void {
  r3f.now += seconds * 1_000;
  act(() => { r3f.frame?.({}, seconds); });
}

function control(): HTMLElement {
  return screen.getByRole("button");
}

/** An event that happened now, by the test's clock: a press is judged by its own time (recall.ts). */
function now<E extends Event>(event: E): E {
  Object.defineProperty(event, "timeStamp", { value: r3f.now });
  return event;
}

/** A pointer going down: the window's capture listener sees it before anything else does. */
function pressDown(target: HTMLElement): boolean {
  return fireEvent(target, now(createEvent.pointerDown(target)));
}

/** The pointer letting go: its click is a pointer's (detail 1). */
function pressUp(target: HTMLElement): void {
  fireEvent(target, now(createEvent.pointerUp(target)));
  fireEvent(target, now(createEvent.click(target, { detail: 1 })));
}

/** A real press: the window's capture listener sees its pointerdown before the control sees its click. */
function press(target: HTMLElement): boolean {
  const down = pressDown(target);
  pressUp(target);
  return down;
}

/** The planner with the Assembly and its control; a replay asked for, held through its empty beat to its first frame. */
function startShow(): void {
  render(<><GrandAssembly onCamera={() => undefined} /><AssemblyReplay /></>);
  act(() => { requestAssemblyReplay(); });
  for (let i = 0; i < 6; i += 1) frame(0.1);
  expect(useAssemblyRecallStore.getState().active).toBe(true);
  expect(currentFurniturePresentation()).not.toBeNull();
}

/** Frames until the show has played to its end (the room then holds its last frame for a beat), or `limit`. */
function playToRest(limit = 2_000): number {
  let frames = 0;
  while (currentFurniturePresentation() !== null && frames < limit) {
    frame();
    frames += 1;
  }
  return frames;
}

/** Console errors other than react-dom naming three's intrinsics as unknown tags: each test ends with none. */
let unexpectedErrors: unknown[][] = [];

beforeEach(() => {
  resetAssemblyRecallForTests();
  r3f.now = 1_000;
  vi.spyOn(performance, "now").mockImplementation(() => r3f.now);
  unexpectedErrors = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    const message = typeof args[0] === "string" ? args[0] : "";
    if (/unrecognized in this browser|incorrect casing|Invalid value for prop|React does not recognize/u.test(message)) return;
    unexpectedErrors.push(args);
  });
  usePlacementStore.setState({ placedItems: layout });
  useEditorStore.setState({ configId: "config-a" });
  useHallViewStore.setState({ surfaces: { total: 0, loaded: 0, failed: 0 } });
  if (r3f.room !== null) document.body.append(r3f.room);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  expect(unexpectedErrors).toEqual([]);
  resetAssemblyRecallForTests();
  usePlannerArrivalStore.getState().reset();
  usePlacementStore.setState({ placedItems: [] });
  useHallViewStore.setState({ surfaces: null });
  r3f.room?.remove();
});

describe("the Grand Assembly's Skip, through the director", () => {
  it("plays the show on at four times its pace", () => {
    startShow();
    const ownPace = playToRest();
    cleanup();
    resetAssemblyRecallForTests();
    startShow();
    press(control());
    const atSpeed = playToRest();
    expect(ownPace).toBeLessThan(2_000);
    expect(atSpeed).toBeGreaterThan(0);
    expect(atSpeed).toBeLessThan(ownPace / 3);
  });

  it("sends the show straight to its end on the second press, on its final framing", () => {
    startShow();
    for (let i = 0; i < 30; i += 1) frame();
    press(control());
    expect(useAssemblyRecallStore.getState().fast).toBe(true);
    expect(control().textContent).toBe("Skip to the end");
    press(control());
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, fast: false, request: null });
    expect(currentFurniturePresentation()).toBeNull();
    const last = ACCIO_CAMERA_LANDSCAPE[ACCIO_CAMERA_LANDSCAPE.length - 1];
    expect(r3f.camera?.position.toArray()).toEqual(last?.position);
  });

  it("ends the show on a press that lands as it comes to rest; a late press is swallowed, then the Skip is gone (CI, 26 Oct 2026)", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    startShow();
    press(control());
    playToRest();
    // The held ending: the show is over, the room holds its last frame, the control is still the Skip.
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    expect(control().textContent).toBe("Skip to the end");
    press(control());
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    // It stays a moment, fading, with the words it had.
    expect(control().textContent).toBe("Skip to the end");
    expect(control().getAttribute("data-settling")).toBe("true");
    // A press a moment later was aimed at the Skip too: it lands there, and nothing starts.
    press(control());
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    // Then the Skip is gone: Present replays the show.
    act(() => { vi.advanceTimersByTime(REPLAY_SETTLE_MS); });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("brings the planner back at once on the Skip's first press once the show is over, by pointer or by key", () => {
    startShow();
    playToRest();
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    expect(control().textContent).toBe("Skip");
    // Enter or Space on the focused control: a click alone.
    fireEvent.click(control());
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, fast: false, request: null });
    cleanup();
    resetAssemblyRecallForTests();
    startShow();
    playToRest();
    press(control());
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, fast: false, request: null });
  });

  it("swallows a press that lands just after the show has come to rest on its own, then the Skip is gone", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    startShow();
    press(control());
    playToRest();
    // Through the held ending to rest, on the show's clock.
    for (let i = 0; i < 120 && useAssemblyRecallStore.getState().active; i += 1) frame();
    expect(useAssemblyRecallStore.getState().active).toBe(false);
    press(control());
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    act(() => { vi.advanceTimersByTime(REPLAY_SETTLE_MS); });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lets a press on Present as the show ends bring the planner back, and never start the show again with it", () => {
    let asked: boolean | null = null;
    render(<>
      <GrandAssembly onCamera={() => undefined} />
      <AssemblyReplay />
      <button type="button" onClick={() => { asked = requestAssemblyReplay(); }}>Present</button>
    </>);
    act(() => { requestAssemblyReplay(); });
    for (let i = 0; i < 6; i += 1) frame(0.1);
    playToRest();
    // The held ending: a press on Present, outside the room, brings the planner back on its way down...
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    press(screen.getByRole("button", { name: "Present" }));
    // ...and its click, a moment later, asks for nothing.
    expect(asked).toBe(false);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    // Once that moment has passed, Present replays the show.
    r3f.now += REPLAY_SETTLE_MS;
    press(screen.getByRole("button", { name: "Present" }));
    expect(asked).toBe(true);
    expect(useAssemblyRecallStore.getState().request).toMatchObject({ reason: "replay" });
  });

  it("is on its stage only while it is mounted: a replay asked for then plays, and none is asked for once it has gone", () => {
    const view = render(<><GrandAssembly onCamera={() => undefined} /><AssemblyReplay /></>);
    expect(useAssemblyRecallStore.getState().onStage).toBe(true);
    let asked = false;
    act(() => { asked = requestAssemblyReplay(); });
    expect(asked).toBe(true);
    for (let i = 0; i < 6; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: true, request: null });
    // Mid-show a second request would start the show over: none is asked for.
    expect(requestAssemblyReplay()).toBe(false);
    view.unmount();
    expect(useAssemblyRecallStore.getState()).toMatchObject({ onStage: false, active: false });
    expect(requestAssemblyReplay()).toBe(false);
    expect(useAssemblyRecallStore.getState().request).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("takes a press on the room as the Skip and keeps it from the planner; in the held ending it brings the planner back", () => {
    startShow();
    const canvas = r3f.room?.querySelector("canvas");
    if (canvas === null || canvas === undefined) throw new Error("no canvas");
    expect(press(canvas)).toBe(false);
    expect(useAssemblyRecallStore.getState().fast).toBe(true);
    playToRest();
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    press(canvas);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
  });
});

/** A device that asks for reduced motion: Windows with Animation effects off, a phone with Reduce Motion on. */
function asksForReducedMotion(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query.includes("reduce"), media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

/**
 * The planner with the Assembly and its control, and an opening's request as recall.ts makes one: the room held
 * empty, then the show announced; played through its empty beat. On a device that already asks for reduced motion
 * recall.ts makes no such request for an opening nobody asked to see play, so `asked: false` under reduced motion
 * here is a request made before the device asked: the director's second guard.
 */
function openLayoutOnStage(asked: boolean): void {
  render(<><GrandAssembly onCamera={() => undefined} /><AssemblyReplay /></>);
  act(() => { holdRoomEmpty(); });
  expect(currentFurniturePresentation()).not.toBeNull();
  act(() => { useAssemblyRecallStore.setState({ request: { nonce: 1, configId: "config-a", reason: "open", asked } }); });
  for (let i = 0; i < 6; i += 1) frame(0.1);
}

describe("the Grand Assembly on a device that asks for reduced motion", () => {
  it("lets a request made before the device asked for reduced motion go as placed: nothing plays unasked (the second guard)", () => {
    asksForReducedMotion();
    openLayoutOnStage(false);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ request: null, active: false });
    expect(currentFurniturePresentation()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("plays the whole show for a link that asks for it", () => {
    asksForReducedMotion();
    openLayoutOnStage(true);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ request: null, active: true });
    expect(currentFurniturePresentation()).not.toBeNull();
    // The whole show, not one frame of it: three rounds take seconds to fly in.
    expect(playToRest()).toBeGreaterThan(120);
  });

  it("plays the whole show for a press on Present", () => {
    asksForReducedMotion();
    startShow();
    expect(playToRest()).toBeGreaterThan(120);
  });

  it("ends the show there on the Skip's first press, which says so: it is never played on at speed", () => {
    asksForReducedMotion();
    startShow();
    for (let i = 0; i < 30; i += 1) frame();
    expect(control().textContent).toBe("Skip to the end");
    press(control());
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, fast: false, request: null });
    expect(currentFurniturePresentation()).toBeNull();
    const last = ACCIO_CAMERA_LANDSCAPE[ACCIO_CAMERA_LANDSCAPE.length - 1];
    expect(r3f.camera?.position.toArray()).toEqual(last?.position);
  });

  it("ends the show there on the first press on the room, and keeps that press from the planner", () => {
    asksForReducedMotion();
    startShow();
    const canvas = r3f.room?.querySelector("canvas");
    if (canvas === null || canvas === undefined) throw new Error("no canvas");
    expect(press(canvas)).toBe(false);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, fast: false, request: null });
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("plays unasked where the device does not ask for reduced motion, as before", () => {
    openLayoutOnStage(false);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ request: null, active: true });
    expect(playToRest()).toBeGreaterThan(120);
  });
});

/** The planner with the Assembly, its Skip and a Present wired as the command deck wires it. */
function plannerWithPresent(): HTMLElement {
  render(<>
    <GrandAssembly onCamera={() => undefined} />
    <AssemblyReplay />
    <button type="button" onClick={(event) => { pressPlannerPresent(event.detail === 0, event.timeStamp); }}>Present</button>
  </>);
  return screen.getByRole("button", { name: "Present" });
}

describe("a press on Present, through the director", () => {
  for (const reduced of [true, false]) {
    const where = reduced ? "on a device that asks for reduced motion" : "where motion is allowed";
    it(`plays the whole show for a double-click ${where}: its second click is the press that asked`, () => {
      if (reduced) asksForReducedMotion();
      const present = plannerWithPresent();
      press(present);
      expect(useAssemblyRecallStore.getState().request).toMatchObject({ reason: "replay" });
      // 150 ms later, the second click of the same double-click.
      for (let i = 0; i < 9; i += 1) frame();
      press(present);
      expect(useAssemblyRecallStore.getState()).toMatchObject({ active: true, fast: false });
      // At its own pace, to its end.
      expect(playToRest()).toBeGreaterThan(300);
    });
  }

  it("takes a press as the Skip again once that double-click's moment has passed", () => {
    asksForReducedMotion();
    const present = plannerWithPresent();
    press(present);
    for (let i = 0; i < 5; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    press(present);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
  });

  it("does not start the show again as a long press that ended it lets go", () => {
    asksForReducedMotion();
    const present = plannerWithPresent();
    press(present);
    for (let i = 0; i < 6; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    // A slow press on Present ends the show on its way down...
    pressDown(present);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    // ...and, held for longer than the Skip's settle, asks for nothing on its way up.
    r3f.now += REPLAY_SETTLE_MS * 2;
    pressUp(present);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    expect(currentFurniturePresentation()).toBeNull();
    // A new press plays it.
    r3f.now += 100;
    press(present);
    expect(useAssemblyRecallStore.getState().request).toMatchObject({ reason: "replay" });
  });
});

describe("a press on the room that ends with no click", () => {
  it("lets the next tap through after a drag on the room during the show", () => {
    const other = vi.fn();
    render(<>
      <GrandAssembly onCamera={() => undefined} />
      <AssemblyReplay />
      <button type="button" onClick={other}>Other</button>
    </>);
    act(() => { requestAssemblyReplay(); });
    for (let i = 0; i < 6; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    const canvas = r3f.room?.querySelector("canvas");
    if (canvas === null || canvas === undefined) throw new Error("no canvas");
    // A finger goes down on the room and drags: the browser sends its pointerup, and no click.
    pressDown(canvas);
    fireEvent(canvas, now(createEvent.pointerUp(canvas)));
    // The next tap, on a control outside the room, is the person's own.
    press(screen.getByRole("button", { name: "Other" }));
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("forgets a press on the room that the browser takes over (a scroll, a pinch): its release is the planner's own", () => {
    startShow();
    const canvas = r3f.room?.querySelector("canvas");
    if (canvas === null || canvas === undefined) throw new Error("no canvas");
    pressDown(canvas);
    fireEvent(canvas, now(createEvent.pointerCancel(canvas)));
    // Not swallowed: a dispatch answers false only when something prevented the event's default.
    expect(fireEvent(canvas, now(createEvent.pointerUp(canvas)))).toBe(true);
  });
});

describe("the Grand Assembly on its stage", () => {
  it("stays on it, with its say over a press on the room, when an older Assembly leaves after the newer went on", () => {
    // The 3D view built again: the new Assembly goes on its stage before the old one has left.
    const older = render(<GrandAssembly onCamera={() => undefined} />);
    render(<><GrandAssembly onCamera={() => undefined} /><AssemblyReplay /></>);
    older.unmount();
    expect(useAssemblyRecallStore.getState().onStage).toBe(true);
    let asked = false;
    act(() => { asked = requestAssemblyReplay(); });
    expect(asked).toBe(true);
    for (let i = 0; i < 6; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    // A finger on the room now is the show's: the planner's touch arbiter starts nothing with it.
    expect(pressIsTheShows(new Event("pointerdown"))).toBe(true);
  });

  it("leaves alone all that the newer Assembly holds when an older one, still holding the same request, leaves late", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const olderCamera = vi.fn();
    const newerCamera = vi.fn();
    // The 3D view built again: the newer Assembly goes on its stage while the older one is still there, and a replay
    // asked for is taken up by both. The newer one's frames are the ones that go on; the older has not yet had one.
    const older = render(<GrandAssembly onCamera={olderCamera} />);
    render(<><GrandAssembly onCamera={newerCamera} /><AssemblyReplay /></>);
    act(() => { requestAssemblyReplay(); });
    frame(0.1);
    frame(0.1);
    // The empty beat is not over: the room is held empty, the camera the show's, and the request not yet taken up.
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: true });
    expect(useAssemblyRecallStore.getState().request).not.toBeNull();
    const held = currentFurniturePresentation();
    expect(held).not.toBeNull();
    const { restedAt, request } = useAssemblyRecallStore.getState();
    olderCamera.mockClear();
    newerCamera.mockClear();
    // The older one leaves, late. It goes quietly: nothing the newer one holds is given back or let go.
    older.unmount();
    act(() => { vi.advanceTimersByTime(10); });
    expect(currentFurniturePresentation(), "the room is still held empty").toBe(held);
    expect(olderCamera, "the camera is not handed back by the older").not.toHaveBeenCalled();
    expect(newerCamera).not.toHaveBeenCalled();
    expect(useAssemblyRecallStore.getState(), "the planner's layers stay stepped back").toMatchObject({ active: true, fast: false, restedAt });
    expect(useAssemblyRecallStore.getState().request, "the request is the newer one's to take up").toBe(request);
    expect(useAssemblyRecallStore.getState().onStage).toBe(true);
    // The newer show carries on to its end, holds its last frame for a beat, and gives the planner back.
    playToRest();
    for (let frames = 0; frames < 600 && useAssemblyRecallStore.getState().active; frames += 1) frame();
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    expect(newerCamera).toHaveBeenLastCalledWith(false);
  });
});

describe("the Grand Assembly's hold before the show", () => {
  it("gives the room back by itself when the floor empties under it: there is nothing left to set", () => {
    render(<><GrandAssembly onCamera={() => undefined} /><AssemblyReplay /></>);
    act(() => { requestAssemblyReplay(); });
    frame(0.1);
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    // Before the first piece comes, the floor empties under the hold: an undo of what was just placed, a co-editor.
    act(() => { usePlacementStore.setState({ placedItems: [] }); });
    // Past the longest the show waits for the hall's surfaces, the room is the planner's again.
    for (let i = 0; i < 50; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    expect(currentFurniturePresentation()).toBeNull();
  });
});

// Present pressed a moment after placing pieces: the layout's autosave lands while the show plays. The rounds placed
// just now (the first and the third) go under local ids; the second was saved before.
const UNSAVED = layout.map((item) => (item.groupId === "ga-group-02" ? item : { ...item, id: `local-${item.id}` }));

describe("a save that lands while the show plays", () => {
  beforeEach(() => {
    useEditorStore.getState().reset();
    usePlacementStore.setState({ placedItems: UNSAVED });
    useEditorStore.setState({
      configId: "config-a", spaceId: "space-a", venueId: "venue-a", configRevision: 1, isPublicPreview: true,
      objects: UNSAVED.map((item) => placedItemToEditor(item, undefined)),
    });
  });

  afterEach(() => {
    useEditorStore.getState().reset();
    vi.mocked(publicBatchSave).mockReset();
  });

  /**
   * The layout's save, answered as the API answers it: the rows it updated first, then the new ones under the ids
   * the server chose, each place as the layout keeps it (to the millimetre, a turn to a hundred-thousandth). The
   * scene then takes the answer from the editor, as EditorBridge hands it over.
   */
  async function theSaveLands(): Promise<void> {
    vi.mocked(publicBatchSave).mockImplementationOnce((_configId, objects, expectedRevision) => {
      const sent = [...objects.filter((object) => object.id !== undefined), ...objects.filter((object) => object.id === undefined)];
      return Promise.resolve({
        revision: expectedRevision + 1,
        objects: sent.map((object, index) => ({
          ...object,
          id: object.id ?? `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          configurationId: "config-a",
          positionX: object.positionX.toFixed(3), positionY: object.positionY.toFixed(3), positionZ: object.positionZ.toFixed(3),
          rotationX: object.rotationX.toFixed(5), rotationY: object.rotationY.toFixed(5), rotationZ: object.rotationZ.toFixed(5),
          scale: object.scale.toFixed(3), metadata: object.metadata ?? null,
        })),
      });
    });
    let saved = false;
    await act(async () => { saved = await useEditorStore.getState().saveToServer(false); });
    expect(saved).toBe(true);
    act(() => { usePlacementStore.setState({ placedItems: useEditorStore.getState().objects.map(editorToPlacedItem) }); });
  }

  it("goes on to its end, drawing each piece under the id the save gave it", async () => {
    startShow();
    for (let i = 0; i < 30; i += 1) frame();
    const flying = currentFurniturePresentation()?.pieces.size ?? 0;
    expect(flying).toBeGreaterThan(0);
    await theSaveLands();
    const ids = new Set(usePlacementStore.getState().placedItems.map((item) => item.id));
    expect([...ids].some((id) => id.startsWith("local-"))).toBe(false);
    frame();
    // Nothing of the layout changed: the show plays on, every piece drawn under the id it goes by now.
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    const drawn = currentFurniturePresentation();
    expect(drawn).not.toBeNull();
    expect(drawn?.pieces.size).toBeGreaterThan(0);
    expect([...(drawn?.pieces.keys() ?? [])].filter((id) => !ids.has(id))).toEqual([]);
    expect(playToRest()).toBeGreaterThan(30);
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("still ends at once for a real change after the save: a piece moved by the finest nudge", async () => {
    startShow();
    for (let i = 0; i < 30; i += 1) frame();
    await theSaveLands();
    frame();
    expect(useAssemblyRecallStore.getState().active).toBe(true);
    act(() => {
      usePlacementStore.setState({
        placedItems: usePlacementStore.getState().placedItems.map((item, index) => (index === 5 ? { ...item, x: item.x + 0.01 } : item)),
      });
    });
    frame();
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    expect(currentFurniturePresentation()).toBeNull();
  });
});

/**
 * A furnished layout opening under the arrival's curtain, as the planner opens one: the curtain covering
 * (EditorPage), the room held empty and the opening announced (recall.ts), the planner behind the curtain held out of
 * reach as EditorPage holds it, and the curtain itself on the page.
 */
function openUnderTheCurtain(asked: boolean): number {
  const session = usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
  render(
    <MemoryRouter initialEntries={["/plan/config-a"]}>
      <PlannerBehindCurtain>
        <GrandAssembly onCamera={() => undefined} />
        <AssemblyReplay />
      </PlannerBehindCurtain>
      <PlannerThreshold />
    </MemoryRouter>,
  );
  act(() => { holdRoomEmpty(); });
  act(() => { useAssemblyRecallStore.setState({ request: { nonce: 1, configId: "config-a", reason: "open", asked } }); });
  return session;
}

function skipControl(): HTMLElement | null {
  return screen.queryByRole("button", { name: /^Skip/u });
}

describe("the Grand Assembly held under the arrival's curtain", () => {
  it("holds the room empty while the curtain covers: no Skip, not under way, nothing played or marked seen", () => {
    openUnderTheCurtain(false);
    // Twelve seconds: past the empty beat and the surfaces' own wait.
    for (let i = 0; i < 120; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: { nonce: 1 } });
    expect(currentFurniturePresentation()).not.toBeNull();
    expect(skipControl()).toBeNull();
    expect(hasSeenLayout("config-a")).toBe(false);
  });

  it("holds through the dissolve, then starts once the curtain has gone: its Skip on the next frame, the show after its empty beat", () => {
    const session = openUnderTheCurtain(false);
    for (let i = 0; i < 30; i += 1) frame(0.1);
    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    // The room fades in empty: the show waits for the curtain to be gone.
    for (let i = 0; i < 8; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: { nonce: 1 } });
    expect(skipControl()).toBeNull();
    act(() => { usePlannerArrivalStore.getState().finishReveal(session); });
    frame(0.1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: true, request: { nonce: 1 } });
    expect(skipControl()).not.toBeNull();
    // The beat counts from the curtain's last frame, not from the opening: 0.4 s on, the room is still held.
    for (let i = 0; i < 3; i += 1) frame(0.1);
    expect(useAssemblyRecallStore.getState().request).not.toBeNull();
    frame(0.1);
    expect(useAssemblyRecallStore.getState().request).toBeNull();
    expect(hasSeenLayout("config-a")).toBe(true);
    expect(playToRest()).toBeGreaterThan(120);
  });

  it("lets an opening nobody asked to see go as placed under the curtain, where the device asks for reduced motion", () => {
    asksForReducedMotion();
    openUnderTheCurtain(false);
    frame(0.1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ request: null, active: false });
    expect(currentFurniturePresentation()).toBeNull();
    expect(skipControl()).toBeNull();
  });

  it("leaves the held show alone on Escape under the curtain and as it dissolves; once the curtain has gone, Escape ends it", () => {
    const session = openUnderTheCurtain(false);
    for (let i = 0; i < 10; i += 1) frame(0.1);
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    frame(0.1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: { nonce: 1 } });
    expect(currentFurniturePresentation()).not.toBeNull();
    expect(hasSeenLayout("config-a")).toBe(false);

    // As the curtain dissolves the show has still not begun: Escape leaves it be.
    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    frame(0.1);
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    expect(useAssemblyRecallStore.getState()).toMatchObject({ request: { nonce: 1 } });
    expect(hasSeenLayout("config-a")).toBe(false);

    // Once the curtain has gone, Escape is the Assembly's again: straight to the end.
    act(() => { usePlannerArrivalStore.getState().finishReveal(session); });
    frame(0.1);
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: null });
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("keeps a press on the curtain from ending the show its link asked for, where the device asks for reduced motion", () => {
    asksForReducedMotion();
    const session = openUnderTheCurtain(true);
    for (let i = 0; i < 10; i += 1) frame(0.1);
    press(screen.getByTestId("planner-threshold"));
    frame(0.1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, request: { nonce: 1 } });
    expect(currentFurniturePresentation()).not.toBeNull();

    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    act(() => { usePlannerArrivalStore.getState().finishReveal(session); });
    expect(playToRest()).toBeGreaterThan(120);
  });

  it("keeps a press on the room as it fades in from the planner, and neither hurries nor ends the held show", () => {
    asksForReducedMotion();
    const session = openUnderTheCurtain(true);
    for (let i = 0; i < 10; i += 1) frame(0.1);
    act(() => { usePlannerArrivalStore.getState().markRevealing(session); });
    frame(0.1);
    const canvas = r3f.room?.querySelector("canvas");
    if (canvas === null || canvas === undefined) throw new Error("no canvas");
    // Kept from the planner: a dispatch answers false only when something prevented its default.
    expect(press(canvas)).toBe(false);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ active: false, fast: false, request: { nonce: 1 } });
    act(() => { usePlannerArrivalStore.getState().finishReveal(session); });
    expect(playToRest()).toBeGreaterThan(120);
  });
});
