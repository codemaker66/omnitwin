import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGLTF } from "@react-three/drei";
import { preloadDollhouse } from "../DollhouseStage.js";
import { fetchMeshAhead, letGoOfMesh, meshWasRead } from "../mesh-bytes.js";

// The model's real loader, as the dollhouse uses it, and a stand-in for the
// line alone. If the loader stopped asking three's shared manager for the
// address, the tour would still work and every computer would fetch ~7 MB twice.

const MODEL = "https://pictures.test/twin/hall/mesh/dollhouse.glb";
const EMPTY_SCENE = JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{}] });

let asked: string[] = [];
beforeEach(() => {
  asked = [];
  vi.stubGlobal("fetch", (what: string | Request) => {
    asked.push(typeof what === "string" ? what : what.url);
    return Promise.resolve(new Response(EMPTY_SCENE));
  });
});
afterEach(() => {
  useGLTF.clear(MODEL);
  meshWasRead(MODEL, false);
  vi.unstubAllGlobals();
});

describe("the building's model, fetched ahead", () => {
  it("goes to its real loader without a second request, and is asked for again once it was let go", async () => {
    expect(await fetchMeshAhead(MODEL, new AbortController().signal)).toBe(true);
    expect(asked).toEqual([MODEL]);
    preloadDollhouse(MODEL);
    await vi.waitFor(() => { expect(asked).toHaveLength(2); });
    expect(asked[1]).toMatch(/^blob:/u);

    useGLTF.clear(MODEL);
    letGoOfMesh(MODEL);
    preloadDollhouse(MODEL);
    await vi.waitFor(() => { expect(asked).toHaveLength(3); });
    expect(asked[2]).toBe(MODEL);
  });

  it("is not fetched again while its loader keeps it", async () => {
    meshWasRead(MODEL, true);
    expect(await fetchMeshAhead(MODEL, new AbortController().signal)).toBe(true);
    expect(asked).toEqual([]);
    meshWasRead(MODEL, false);
    await fetchMeshAhead(MODEL, new AbortController().signal);
    expect(asked).toEqual([MODEL]);
  });
});
