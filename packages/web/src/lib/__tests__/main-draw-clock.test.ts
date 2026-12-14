import { OrthographicCamera, PerspectiveCamera, RenderTarget, Scene, type Camera, type Object3D } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isMainViewPass, noteMainDraw, onMainDraw, onMainView, renderMainView } from "../main-draw-clock.js";
import { withNativeComposedFrame, withNativeRenderScope } from "../native-renderer.js";

// The planner's main view, bracketed where NativeCanvas draws it (R162, R163):
// a piece's callbacks ask whether they are in the main view's own pass, and
// the view's listeners hear it open, pass and close with its end time.

interface StandIn { target: RenderTarget | null; getRenderTarget(): RenderTarget | null }

function standIn(): StandIn {
  const renderer: StandIn = { target: null, getRenderTarget: () => renderer.target };
  return renderer;
}

/** As NativeCanvas's render wrapper: every render, nested ones included, inside its scope. */
function draw(renderer: StandIn, scene: Object3D, camera: Camera, inside: () => void): void {
  withNativeRenderScope(renderer, scene, camera, inside);
}

function intoTarget(renderer: StandIn, scene: Object3D, camera: Camera, inside: () => void): void {
  const previous = renderer.target;
  const target = new RenderTarget(1, 1);
  renderer.target = target;
  try { draw(renderer, scene, camera, inside); } finally { renderer.target = previous; target.dispose(); }
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("isMainViewPass", () => {
  it("is true in the plain main draw, and nowhere else: not a nested shadow pass, a capture, another view or outside", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera(), sun = new OrthographicCamera();
    const seen: Record<string, boolean> = {};
    seen["before"] = isMainViewPass(renderer, scene, camera);
    renderMainView(renderer, scene, camera, () => {
      seen["open, not yet drawing"] = isMainViewPass(renderer, scene, camera);
      draw(renderer, scene, camera, () => {
        seen["main pass"] = isMainViewPass(renderer, scene, camera);
        seen["another camera"] = isMainViewPass(renderer, scene, sun);
        seen["another scene"] = isMainViewPass(renderer, new Scene(), camera);
        seen["another renderer"] = isMainViewPass(standIn(), scene, camera);
        intoTarget(renderer, scene, sun, () => { seen["nested shadow map"] = isMainViewPass(renderer, scene, sun); });
        // A nested render of the same scene and camera into a target (a reflection) outside a composed frame.
        intoTarget(renderer, scene, camera, () => { seen["nested same view"] = isMainViewPass(renderer, scene, camera); });
        seen["main pass after"] = isMainViewPass(renderer, scene, camera);
      });
      return true;
    });
    seen["after"] = isMainViewPass(renderer, scene, camera);
    // A capture of the same scene and camera, drawn into a target outside the view.
    intoTarget(renderer, scene, camera, () => { seen["capture"] = isMainViewPass(renderer, scene, camera); });
    // The same render outside the bracket (an explicit draw, never the automatic main view).
    draw(renderer, scene, camera, () => { seen["unbracketed"] = isMainViewPass(renderer, scene, camera); });
    expect(seen).toEqual({
      before: false, "open, not yet drawing": false, "main pass": true, "another camera": false, "another scene": false,
      "another renderer": false, "nested shadow map": false, "nested same view": false, "main pass after": true,
      after: false, capture: false, unbracketed: false,
    });
  });

  it("is true in a composed frame's scene pass, and false at its top level and in its post passes", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera(), quad = new Scene(), quadCamera = new OrthographicCamera();
    const seen: Record<string, boolean> = {};
    renderMainView(renderer, scene, camera, () => {
      withNativeComposedFrame(renderer, scene, camera, () => {
        draw(renderer, quad, quadCamera, () => {
          seen["quad"] = isMainViewPass(renderer, quad, quadCamera);
          intoTarget(renderer, scene, camera, () => {
            seen["scene pass"] = isMainViewPass(renderer, scene, camera);
            intoTarget(renderer, scene, new OrthographicCamera(), () => { seen["shadow in scene pass"] = isMainViewPass(renderer, scene, camera); });
          });
          intoTarget(renderer, new Scene(), quadCamera, () => { seen["post pass"] = isMainViewPass(renderer, scene, camera); });
        });
      });
      return true;
    });
    expect(seen).toEqual({ quad: false, "scene pass": true, "shadow in scene pass": false, "post pass": false });
  });
});

describe("renderMainView", () => {
  it("opens before the draw, tells each of the view's own passes, and closes with the time the render returned", () => {
    let now = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera(), quad = new Scene();
    const heard: string[] = [];
    const stop = onMainView({
      opened: () => { heard.push(`opened ${String(now)}`); },
      passed: (passScene, passCamera) => { heard.push(`passed ${passScene === scene && passCamera === camera ? "own" : "other"}`); },
      closed: (endedAt) => { heard.push(`closed ${String(endedAt)}`); },
    });
    try {
      const endedAt = renderMainView(renderer, scene, camera, () => {
        withNativeComposedFrame(renderer, scene, camera, () => {
          draw(renderer, quad, new OrthographicCamera(), () => {
            intoTarget(renderer, scene, camera, () => { now += 2_000; });
          });
        });
        return true;
      });
      expect(endedAt).toBe(3_000);
    } finally {
      stop();
    }
    // The quad drawn to the canvas is not the view's own pass.
    expect(heard).toEqual(["opened 1000", "passed own", "closed 3000"]);
  });

  it("closes with null, and returns null, when the draw did not draw; a pass of another view is never its own", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera();
    const closed: (number | null)[] = [];
    let passes = 0;
    const stop = onMainView({ opened: () => undefined, passed: () => { passes += 1; }, closed: (endedAt) => { closed.push(endedAt); } });
    try {
      expect(renderMainView(renderer, scene, camera, () => false)).toBeNull();
      // Outside any view, a canvas pass is no view's.
      draw(renderer, scene, camera, () => undefined);
      expect(renderMainView(renderer, scene, camera, () => { draw(renderer, scene, new PerspectiveCamera(), () => undefined); return true; })).not.toBeNull();
    } finally {
      stop();
    }
    expect(closed[0]).toBeNull();
    expect(typeof closed[1]).toBe("number");
    expect(passes).toBe(0);
  });

  it("closes the view when the draw throws, and lets the throw reach its caller (the pacer's failure path)", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera();
    const closed: (number | null)[] = [];
    const stop = onMainView({ opened: () => undefined, closed: (endedAt) => { closed.push(endedAt); } });
    try {
      expect(() => renderMainView(renderer, scene, camera, () => { throw new Error("Composer failed"); })).toThrow("Composer failed");
      draw(renderer, scene, camera, () => { expect(isMainViewPass(renderer, scene, camera)).toBe(false); });
    } finally {
      stop();
    }
    expect(closed).toEqual([null]);
  });

  it("never nests: a view drawn inside the open one opens nothing of its own", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera();
    let opened = 0;
    const stop = onMainView({ opened: () => { opened += 1; }, closed: () => undefined });
    let inner: number | null = null;
    try {
      renderMainView(renderer, scene, camera, () => {
        inner = renderMainView(renderer, new Scene(), camera, () => true);
        draw(renderer, scene, camera, () => { expect(isMainViewPass(renderer, scene, camera)).toBe(true); });
        return true;
      });
    } finally {
      stop();
    }
    expect(opened).toBe(1);
    expect(typeof inner).toBe("number");
  });

  it("reports a listener that throws and draws on: a throw here would stop the 3D view", () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera();
    const heard: string[] = [];
    const stops = [
      onMainView({
        opened: () => { throw new Error("opened threw"); },
        passed: () => { throw new Error("passed threw"); },
        closed: () => { throw new Error("closed threw"); },
      }),
      onMainView({ opened: () => { heard.push("opened"); }, passed: () => { heard.push("passed"); }, closed: () => { heard.push("closed"); } }),
      onMainDraw(() => { throw new Error("draw listener threw"); }),
      onMainDraw(() => { heard.push("drawn"); }),
    ];
    try {
      const endedAt = renderMainView(renderer, scene, camera, () => {
        draw(renderer, scene, camera, () => { heard.push("draw"); });
        return true;
      });
      expect(endedAt).not.toBeNull();
      noteMainDraw(0);
    } finally {
      for (const stop of stops) stop();
    }
    expect(heard).toEqual(["opened", "draw", "passed", "closed", "drawn"]);
    expect(reported.mock.calls.map(([error]) => (error instanceof Error ? error.message : String(error)))).toEqual([
      "opened threw", "passed threw", "closed threw", "draw listener threw",
    ]);
  });
});
