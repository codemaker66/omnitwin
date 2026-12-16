import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { Euler, PerspectiveCamera } from "three";
import type { TwinScanNode } from "@omnitwin/types";
import { TravelControls } from "../TravelControls.js";

// A click on the stage is the walk's main control, and two timing facts sit
// between the click and the hop:
//  - three refreshes camera.matrixWorld only when it renders, and the walk's
//    pose writes (the ?look= seed in InitialLookRig) land in effects that run
//    after R3F's first frame. A click in that gap used to be aimed through the
//    last rendered matrix, still facing the default −Z, and found no viewpoint.
//  - the scene mounts after the HUD, so anything that clicks needs to know when
//    a click will be acted on. The canvas says so in data-walk-ready.
// R3F is mocked the way PanoStage.activity.test.tsx mocks it: the component's
// effects run against a real camera and a real canvas element.

const bridge = vi.hoisted(() => ({ state: vi.fn<() => unknown>() }));
vi.mock("@react-three/fiber", () => ({
  useFrame: (): void => undefined,
  useThree: (select: (state: unknown) => unknown): unknown => select(bridge.state()),
}));

function node(id: string, x: number, y: number): TwinScanNode {
  return { id, index: Number(id.slice(5)), pose: { q: [1, 0, 0, 0], t: [x, y, 1.5] }, floor: 0, roomSlug: null };
}

// E57 [x, y, z] maps to three [x, z, −y], so scan_001 stands 2.5 m down
// three's +X from scan_000: 90° from the default camera's −Z, far outside the
// 55° click cone, and dead ahead of a camera turned to yaw −90°.
const HERE = node("scan_000", 0, 0);
const AHEAD = node("scan_001", 2.5, 0);
const NODES = new Map<string, TwinScanNode>([[HERE.id, HERE], [AHEAD.id, AHEAD]]);
const FACE_PLUS_X = new Euler(0, -Math.PI / 2, 0, "YXZ");

let canvas: HTMLCanvasElement;
let camera: PerspectiveCamera;

beforeEach(() => {
  canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = (): DOMRect =>
    ({ left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(canvas);
  camera = new PerspectiveCamera(75, 2, 0.1, 200);
  camera.position.set(0, 1.5, 0);
  // R3F's first frame: rendered at the default facing, before any effect ran.
  camera.updateMatrixWorld();
  bridge.state.mockReturnValue({ camera, gl: { domElement: canvas }, invalidate: vi.fn() });
});

afterEach(() => {
  cleanup();
  canvas.remove();
  // A select or a dialog a keyboard case left behind would hold focus for the next.
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A click at the stage's centre, with the press that precedes it. */
function clickCentre(): void {
  canvas.dispatchEvent(new MouseEvent("pointerdown", { clientX: 100, clientY: 50, bubbles: true }));
  canvas.dispatchEvent(new MouseEvent("click", { clientX: 100, clientY: 50, bubbles: true }));
}

describe("TravelControls click aim", () => {
  it("aims with the pose the camera holds, not the one it last rendered", () => {
    const onTravel = vi.fn<(id: string) => void>();
    render(
      <TravelControls enabled hopping={false} currentNode={HERE} neighbors={[AHEAD.id]} nodesById={NODES} onTravel={onTravel} />,
    );
    // The ?look= seed, written as InitialLookRig writes it: no frame since.
    camera.quaternion.setFromEuler(FACE_PLUS_X);

    clickCentre();

    expect(onTravel).toHaveBeenCalledTimes(1);
    expect(onTravel).toHaveBeenCalledWith("scan_001");
  });

  it("finds nothing when the camera really does face away", () => {
    const onTravel = vi.fn<(id: string) => void>();
    render(
      <TravelControls enabled hopping={false} currentNode={HERE} neighbors={[AHEAD.id]} nodesById={NODES} onTravel={onTravel} />,
    );

    clickCentre();

    expect(onTravel).not.toHaveBeenCalled();
  });
});

describe("TravelControls readiness", () => {
  it("names the viewpoint a click walks from, and only while a click would walk", () => {
    const onTravel = vi.fn<(id: string) => void>();
    camera.quaternion.setFromEuler(FACE_PLUS_X);
    const view = render(
      <TravelControls enabled hopping={false} currentNode={HERE} neighbors={[AHEAD.id]} nodesById={NODES} onTravel={onTravel} />,
    );
    expect(canvas.getAttribute("data-walk-ready")).toBe("scan_000");

    // Mid-hop a click is ignored, and the signal is withdrawn with it.
    view.rerender(
      <TravelControls enabled hopping currentNode={HERE} neighbors={[AHEAD.id]} nodesById={NODES} onTravel={onTravel} />,
    );
    expect(canvas.hasAttribute("data-walk-ready")).toBe(false);
    clickCentre();
    expect(onTravel).not.toHaveBeenCalled();

    // Arrival re-arms it for the new viewpoint.
    view.rerender(
      <TravelControls enabled hopping={false} currentNode={AHEAD} neighbors={[HERE.id]} nodesById={NODES} onTravel={onTravel} />,
    );
    expect(canvas.getAttribute("data-walk-ready")).toBe("scan_001");

    view.unmount();
    expect(canvas.hasAttribute("data-walk-ready")).toBe(false);
  });

  it("is never set while travel is disabled", () => {
    render(
      <TravelControls enabled={false} hopping={false} currentNode={HERE} neighbors={[AHEAD.id]} nodesById={NODES} onTravel={vi.fn()} />,
    );
    expect(canvas.hasAttribute("data-walk-ready")).toBe(false);
  });
});

// The keys. A crossroads: one viewpoint on each side of where the visitor
// stands, 2.5 m away. At three's default facing (−Z) the visitor's right is +X,
// which is E57 +x; straight ahead is −Z, which is E57 +y.
const CROSSING = node("scan_010", 0, 0);
const RIGHT_HAND = node("scan_011", 2.5, 0);
const LEFT_HAND = node("scan_012", -2.5, 0);
const STRAIGHT_ON = node("scan_013", 0, 2.5);
const BEHIND = node("scan_014", 0, -2.5);
const CROSS_NODES = new Map<string, TwinScanNode>(
  [CROSSING, RIGHT_HAND, LEFT_HAND, STRAIGHT_ON, BEHIND].map((each): [string, TwinScanNode] => [each.id, each]),
);
const CROSS_NEIGHBOURS = [RIGHT_HAND.id, LEFT_HAND.id, STRAIGHT_ON.id, BEHIND.id];

function standAtCrossing(onTravel: (id: string) => void): void {
  render(
    <TravelControls
      enabled
      hopping={false}
      currentNode={CROSSING}
      neighbors={CROSS_NEIGHBOURS}
      nodesById={CROSS_NODES}
      onTravel={onTravel}
    />,
  );
}

/** One key press and its release, aimed where the browser would aim it. */
function tap(init: KeyboardEventInit, target: EventTarget = window): KeyboardEvent {
  const press = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(press);
  target.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: init.key ?? "" }));
  return press;
}

/** Where each key walks to from the crossing: one id, or none. */
function walksTo(keys: readonly string[], onTravel: Mock<(id: string) => void>): [string, string[]][] {
  return keys.map((key) => {
    onTravel.mockClear();
    tap({ key });
    return [key, onTravel.mock.calls.map(([id]) => id)];
  });
}

describe("TravelControls keys", () => {
  it("walks D and the right arrow to the viewpoint on the visitor's right, A and the left arrow to the left", () => {
    const onTravel = vi.fn<(id: string) => void>();
    standAtCrossing(onTravel);

    expect(walksTo(["d", "D", "ArrowRight", "a", "A", "ArrowLeft"], onTravel)).toEqual([
      ["d", [RIGHT_HAND.id]],
      ["D", [RIGHT_HAND.id]],
      ["ArrowRight", [RIGHT_HAND.id]],
      ["a", [LEFT_HAND.id]],
      ["A", [LEFT_HAND.id]],
      ["ArrowLeft", [LEFT_HAND.id]],
    ]);
  });

  it("takes right and left from the way the visitor faces", () => {
    const onTravel = vi.fn<(id: string) => void>();
    standAtCrossing(onTravel);
    // Turned to face +X: the old right-hand viewpoint is now straight ahead,
    // and the one that was behind is on the right.
    camera.quaternion.setFromEuler(FACE_PLUS_X);
    camera.updateMatrixWorld();

    expect(walksTo(["d", "a", "w"], onTravel)).toEqual([
      ["d", [BEHIND.id]],
      ["a", [STRAIGHT_ON.id]],
      ["w", [RIGHT_HAND.id]],
    ]);
  });

  it("walks W and the up arrow straight on, S and the down arrow back, as before", () => {
    const onTravel = vi.fn<(id: string) => void>();
    standAtCrossing(onTravel);

    expect(walksTo(["w", "ArrowUp", "s", "ArrowDown"], onTravel)).toEqual([
      ["w", [STRAIGHT_ON.id]],
      ["ArrowUp", [STRAIGHT_ON.id]],
      ["s", [BEHIND.id]],
      ["ArrowDown", [BEHIND.id]],
    ]);
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
    ["Alt", { altKey: true }],
  ] as const)("leaves a key held with %s to the browser: no step, nothing cancelled", (_name, modifier) => {
    const onTravel = vi.fn<(id: string) => void>();
    standAtCrossing(onTravel);

    // Ctrl+D bookmarks, Ctrl+S saves, Alt+← goes back, Cmd+W closes the tab.
    for (const key of ["d", "s", "a", "w", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      const press = tap({ key, ...modifier });
      expect([key, press.defaultPrevented]).toEqual([key, false]);
    }
    expect(onTravel).not.toHaveBeenCalled();
  });

  it("still walks a key held with Shift", () => {
    const onTravel = vi.fn<(id: string) => void>();
    standAtCrossing(onTravel);

    const press = tap({ key: "W", shiftKey: true });
    expect(press.defaultPrevented).toBe(true);
    expect(onTravel).toHaveBeenCalledExactlyOnceWith(STRAIGHT_ON.id);
  });

  it("leaves a select its own keys: arrows and first letters choose, and the visitor stays put", () => {
    const onTravel = vi.fn<(id: string) => void>();
    standAtCrossing(onTravel);
    const select = document.createElement("select");
    document.body.appendChild(select);
    select.focus();

    // W and S choose "Wedding" and "Something else" by their first letters.
    for (const key of ["ArrowDown", "ArrowUp", "w", "s"]) {
      const press = tap({ key }, select);
      expect([key, press.defaultPrevented]).toEqual([key, false]);
    }
    expect(onTravel).not.toHaveBeenCalled();
    select.remove();
  });

  it("does not walk on a press made inside a dialog, or while a modal dialog is open", () => {
    const onTravel = vi.fn<(id: string) => void>();
    standAtCrossing(onTravel);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    const close = document.createElement("button");
    dialog.appendChild(close);
    document.body.appendChild(dialog);

    close.focus();
    expect(tap({ key: "ArrowRight" }, close).defaultPrevented).toBe(false);
    // Focus fallen to the page behind it: the dialog is still open.
    close.blur();
    expect(tap({ key: "w" }).defaultPrevented).toBe(false);
    expect(onTravel).not.toHaveBeenCalled();

    dialog.remove();
    tap({ key: "w" });
    expect(onTravel).toHaveBeenCalledExactlyOnceWith(STRAIGHT_ON.id);
  });

  it("does not also walk on an arrow the Walk / Dollhouse / Plan switch has used", () => {
    const onTravel = vi.fn<(id: string) => void>();
    // The switch moves between its options on the arrows and cancels them in
    // its React handler, as TwinViewer's mode control does. React listens on
    // its root container, below the window, so the switch answers first.
    render(
      <>
        <div
          role="radiogroup"
          onKeyDown={(event) => {
            if (event.key.startsWith("Arrow")) event.preventDefault();
          }}
        >
          <button type="button" role="radio" aria-checked data-testid="walk-option">
            Walk
          </button>
        </div>
        <TravelControls
          enabled
          hopping={false}
          currentNode={CROSSING}
          neighbors={CROSS_NEIGHBOURS}
          nodesById={CROSS_NODES}
          onTravel={onTravel}
        />
      </>,
    );
    const option = screen.getByTestId("walk-option");
    option.focus();

    for (const key of ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"]) {
      tap({ key }, option);
    }
    expect(onTravel).not.toHaveBeenCalled();
    // The switch takes no letter: W from the same place still walks.
    tap({ key: "w" }, option);
    expect(onTravel).toHaveBeenCalledExactlyOnceWith(STRAIGHT_ON.id);
  });
});
