import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type * as Kit from "../../kit/index.js";
import type { ServedPlan } from "../../kit/surface.js";
import { decode, FIRST_PLAN_NAMES, SAMPLE_PLAN_NAMES } from "./a-made-up-studio.js";

interface Packer { readonly FILE: string; readonly packInto: (folder: string) => Promise<{ readonly kilobytes: number; readonly plans: readonly string[] }> }
const { FILE, packInto } = await import(new URL("../../../scripts/pack-kit.mjs", import.meta.url).href) as Packer;

const around = mkdtempSync(join(tmpdir(), "bridge-kit-"));
const folder = join(around, "kit-1");
beforeAll(async () => { await packInto(folder); }, 300_000);
afterAll(() => { rmSync(around, { recursive: true, force: true }); });

describe("the kit as it is handed over", () => {
  it("one module, the read-me and every sample plan", () => {
    expect(readdirSync(folder).sort()).toEqual(["READ-ME.md", "fixtures", FILE].sort());
    expect(readdirSync(join(folder, "fixtures")).sort()).toEqual([...FIRST_PLAN_NAMES, ...SAMPLE_PLAN_NAMES].map((name) => `${name}.json`).sort());
  });

  it("the module imports nothing, asks for nothing, and works with the files beside it", async () => {
    const code = readFileSync(join(folder, FILE), "utf8");
    expect(code).not.toMatch(/^\s*import\b|\bimport\(|\bfetch\(|XMLHttpRequest|sendBeacon/mu);
    const { open, control, checks } = await import(/* @vite-ignore */ pathToFileURL(join(folder, FILE)).href) as typeof Kit;
    const kit = control();
    kit.serve(JSON.parse(readFileSync(join(folder, "fixtures/dinner.json"), "utf8")) as ServedPlan);
    kit.readOnly(null);
    const outcome = await open({ ref: "dinner", page: "3d", decode });
    expect([outcome.kind, outcome.plan?.status.get().words]).toEqual(["plan", "Saved"]);
    expect(checks["K-GATE"]?.(kit.report(), { entryImported: "after" })).toEqual({ ok: true, lines: [] });
  });

  it("a kit that was handed over is not written over", async () => {
    await expect(packInto(folder)).rejects.toThrow("never written over");
    expect(existsSync(folder)).toBe(true);
  });
});
