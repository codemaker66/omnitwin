// ---------------------------------------------------------------------------
// GltfFurniture / model pipeline (#28) — source-grep tripwire
//
// The asset pipeline lets catalogue items optionally specify a .glb model
// URL. The planner draws crafted models and loads none of them; the furniture
// lab (/dev/furniture) shows one beside its crafted piece with GltfFurniture.
//
// These tests pin three structural properties:
//   1. CatalogueItem has the meshUrl field
//   2. All catalogue items have meshUrl (even if null — proves the field
//      was added to every entry, not just the interface)
//   3. GltfFurniture uses useGLTF for model loading
//
// Behavioural testing would require a real WebGL context and a .glb file.
// Source-grep is the right tool here.
// ---------------------------------------------------------------------------

import { describe, it, expect } from "vitest";
import { CATALOGUE_ITEMS } from "../lib/catalogue.js";
import { CRAFTED_PREVIEW_VERSION } from "../lib/crafted-furniture.js";

async function readSource(relPath: string): Promise<{ raw: string; codeOnly: string }> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const raw = await fs.readFile(path.resolve(relPath), "utf-8");
  const codeOnly = raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  return { raw, codeOnly };
}

describe("CatalogueItem meshUrl field (#28)", () => {
  it("CatalogueItem interface declares meshUrl: string | null", async () => {
    const { codeOnly } = await readSource("src/lib/catalogue.ts");
    expect(codeOnly).toMatch(/meshUrl:\s*string\s*\|\s*null/);
  });

  it("every catalogue item has a meshUrl field", () => {
    for (const item of CATALOGUE_ITEMS) {
      expect(item).toHaveProperty("meshUrl");
    }
  });

  it("routes supplied furniture to models while retaining unsupplied procedural items", () => {
    const imported = CATALOGUE_ITEMS.filter((item) => item.meshUrl !== null);
    expect(imported).toHaveLength(20);
    expect(imported.find((item) => item.slug === "burgess-turini-18-3")?.meshUrl)
      .toBe("/models/furniture/burgess-turini-18-3/v1/chair.glb");
    for (const slug of ["trestle-4ft-black", "trestle-4ft-white"]) {
      // The supplied model stays catalogued; the picker shows the crafted render.
      expect(imported.find((item) => item.slug === slug)).toMatchObject({
        meshUrl: `/models/furniture/${slug}/v1/model.glb`,
        thumbnailUrl: `/models/furniture/${slug}/${CRAFTED_PREVIEW_VERSION}/preview.webp`,
        width: 1.22, depth: 0.76, height: 0.74,
        dimensionStatus: "approximate", tableShape: "rectangular",
      });
    }
    for (const slug of ["round-table-6ft", "banquet-chair", "trestle-4ft", "poseur-table"]) {
      const item = CATALOGUE_ITEMS.find((candidate) => candidate.slug === slug);
      expect(item).toBeDefined();
      expect(item?.meshUrl).toBeNull();
    }
  });
});

describe("GltfFurniture component (#28)", () => {
  it("uses drei useGLTF for model loading", async () => {
    const { codeOnly } = await readSource("src/components/meshes/GltfFurniture.tsx");
    expect(codeOnly).toContain("useGLTF");
    expect(codeOnly).toMatch(/import[\s\S]*?useGLTF[\s\S]*?from[\s\S]*?@react-three\/drei/);
  });

  // Actual normalization, material isolation and disposal behavior is covered
  // by the glTF instance tests rather than the old source-text assertions.
});
