import { OrthographicCamera, PerspectiveCamera, RenderTarget, Scene, type Camera, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import {
  nativeDrawMark, nativeOwnDrawsSince, onNativeCanvasPass, withNativeComposedFrame, withNativeRenderScope,
} from "../native-renderer.js";

// An object's own draws in the main view, net of the renders nested in its
// window (R162, R171 (1)): three 0.186 runs a lit object's node updateBefore
// between its onBeforeRender and its draw, and the first such object of a
// frame re-enters renderer.render for the sun's shadow map there.

interface StandIn {
  readonly info: { readonly render: { drawCalls: number } };
  target: RenderTarget | null;
  getRenderTarget(): RenderTarget | null;
}

function standIn(): StandIn {
  const renderer: StandIn = {
    info: { render: { drawCalls: 0 } },
    target: null,
    getRenderTarget: () => renderer.target,
  };
  return renderer;
}

/** A render nested in a window, as three's ShadowNode.renderShadow: its own target, its own camera, `draws` draws. */
function nested(renderer: StandIn, scene: Object3D, camera: Camera, draws: number, inside?: () => void): void {
  const previous = renderer.target;
  const map = new RenderTarget(1, 1);
  renderer.target = map;
  try {
    withNativeRenderScope(renderer, scene, camera, () => {
      inside?.();
      renderer.info.render.drawCalls += draws;
    });
  } finally {
    renderer.target = previous;
    map.dispose();
  }
}

describe("an object's own draws, net of nested renders (R171 (1))", () => {
  it("subtracts the draws of renders nested in the window, two levels deep, and counts the object's own", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera(), sun = new OrthographicCamera();
    const seen: { raw: number; nested: number; own: number }[] = [];
    withNativeRenderScope(renderer, scene, camera, () => {
      renderer.info.render.drawCalls += 2; // objects drawn before this one
      const mark = nativeDrawMark(renderer);
      expect(mark).not.toBeNull();
      if (mark === null) return;
      // The object's updateBefore: a shadow map (3 draws) that itself holds a nested render (2 draws).
      nested(renderer, scene, sun, 3, () => {
        // An object inside the shadow render has a window of its own, one level down.
        const inner = nativeDrawMark(renderer);
        if (inner === null) throw new Error("No mark inside the nested render");
        nested(renderer, scene, new OrthographicCamera(), 2);
        renderer.info.render.drawCalls += 1;
        const innerDraws = nativeOwnDrawsSince(renderer, inner);
        if (innerDraws === null) throw new Error("No draws inside the nested render");
        seen.push({ ...innerDraws });
      });
      // Its own draw.
      renderer.info.render.drawCalls += 1;
      const since = nativeOwnDrawsSince(renderer, mark);
      if (since === null) throw new Error("No draws since the mark");
      seen.push({ ...since });
    });
    expect(seen).toEqual([
      { raw: 3, nested: 2, own: 1 },
      // 1 own; nested: the shadow render's own 3, the render nested in it (2) and the inner object's own 1.
      { raw: 7, nested: 6, own: 1 },
    ]);
  });

  it("reads 0 for a window whose own draw was skipped (pipeline not ready) but held a nested pass", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera();
    let since: { raw: number; nested: number; own: number } | null = null;
    withNativeRenderScope(renderer, scene, camera, () => {
      const mark = nativeDrawMark(renderer);
      if (mark === null) throw new Error("No mark");
      nested(renderer, scene, new OrthographicCamera(), 4);
      // isReady false: no draw of its own.
      since = nativeOwnDrawsSince(renderer, mark);
    });
    // A plain "drawCalls rose in the window" proof would have passed here.
    expect(since).toEqual({ raw: 4, nested: 4, own: 0 });
  });

  it("subtracts only renders nested in the window, not those completed before it opened", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera();
    let since: { raw: number; nested: number; own: number } | null = null;
    withNativeRenderScope(renderer, scene, camera, () => {
      nested(renderer, scene, new OrthographicCamera(), 5); // an earlier object's window held the shadow map
      const mark = nativeDrawMark(renderer);
      if (mark === null) throw new Error("No mark");
      renderer.info.render.drawCalls += 1;
      since = nativeOwnDrawsSince(renderer, mark);
    });
    expect(since).toEqual({ raw: 1, nested: 0, own: 1 });
  });

  it("measures inside a composed frame's scene pass, one level down, as at the top", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera(), quad = new Scene(), quadCamera = new OrthographicCamera();
    let since: { raw: number; nested: number; own: number } | null = null;
    withNativeComposedFrame(renderer, scene, camera, () => {
      withNativeRenderScope(renderer, quad, quadCamera, () => {
        nested(renderer, scene, camera, 0, () => {
          const mark = nativeDrawMark(renderer);
          if (mark === null) throw new Error("No mark");
          nested(renderer, scene, new OrthographicCamera(), 2);
          renderer.info.render.drawCalls += 1;
          since = nativeOwnDrawsSince(renderer, mark);
        });
        renderer.info.render.drawCalls += 1; // the quad itself
      });
    });
    expect(since).toEqual({ raw: 3, nested: 2, own: 1 });
  });

  it("writes into the caller's own records, so the probes allocate nothing per frame", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera();
    const mark = { calls: -1, nested: -1, depth: -1 };
    const since = { raw: -1, nested: -1, own: -1 };
    withNativeRenderScope(renderer, scene, camera, () => {
      expect(nativeDrawMark(renderer, mark)).toBe(mark);
      renderer.info.render.drawCalls += 1;
      expect(nativeOwnDrawsSince(renderer, mark, since)).toBe(since);
    });
    expect(since).toEqual({ raw: 1, nested: 0, own: 1 });
  });

  it("marks nothing outside a render, for a stand-in without draw counts, or across render levels", () => {
    const scene = new Scene(), camera = new PerspectiveCamera();
    const renderer = standIn();
    expect(nativeDrawMark(renderer)).toBeNull();
    // The film-toe stand-ins have no info: counting is simply off for them.
    const bare = { getRenderTarget: (): RenderTarget | null => null };
    let bareMark: unknown = "unset";
    withNativeRenderScope(bare, scene, camera, () => { bareMark = nativeDrawMark(bare); });
    expect(bareMark).toBeNull();
    let across: unknown = "unset";
    withNativeRenderScope(renderer, scene, camera, () => {
      const mark = nativeDrawMark(renderer);
      if (mark === null) throw new Error("No mark");
      nested(renderer, scene, new OrthographicCamera(), 1, () => { across = nativeOwnDrawsSince(renderer, mark); });
    });
    expect(across).toBeNull();
  });
});

describe("the canvas passes, as they end inside their render (R162)", () => {
  it("tells its listeners each canvas pass with its scene and camera, inside the pass, and never a pass into a target", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera(), quad = new Scene(), quadCamera = new OrthographicCamera();
    const heard: string[] = [];
    const stop = onNativeCanvasPass((passRenderer, passScene, passCamera) => {
      expect(passRenderer).toBe(renderer);
      heard.push(`${passScene === scene ? "scene" : "quad"}/${passCamera === camera ? "camera" : "other"}/${String(renderer.info.render.drawCalls)}`);
    });
    try {
      withNativeRenderScope(renderer, scene, camera, () => {
        renderer.info.render.drawCalls += 1;
        nested(renderer, scene, new OrthographicCamera(), 1); // a shadow map: not a canvas pass
      });
      withNativeComposedFrame(renderer, scene, camera, () => {
        withNativeRenderScope(renderer, quad, quadCamera, () => {
          nested(renderer, scene, camera, 3); // the scene pass: the canvas pass of a composed frame
          renderer.info.render.drawCalls += 1;
        });
      });
      renderer.target = new RenderTarget(1, 1); // a capture
      withNativeRenderScope(renderer, scene, camera, () => { renderer.info.render.drawCalls += 1; });
      renderer.target.dispose();
      renderer.target = null;
    } finally {
      stop();
    }
    // The composed frame's quad is drawn to the canvas too; the main view tells its own pass apart by scene and camera.
    expect(heard).toEqual(["scene/camera/2", "scene/camera/5", "quad/other/6"]);
  });

  it("hears no pass of a render that failed, and stops hearing once unsubscribed", () => {
    const renderer = standIn();
    const scene = new Scene(), camera = new PerspectiveCamera();
    let heard = 0;
    const stop = onNativeCanvasPass(() => { heard += 1; });
    expect(() => { withNativeRenderScope(renderer, scene, camera, () => { throw new Error("Rejected frame"); }); }).toThrow("Rejected frame");
    expect(heard).toBe(0);
    stop();
    withNativeRenderScope(renderer, scene, camera, () => undefined);
    expect(heard).toBe(0);
  });
});
