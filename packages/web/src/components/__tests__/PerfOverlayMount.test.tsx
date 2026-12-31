import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const asked = { times: 0, fails: false };

async function open(address: string, development: boolean): Promise<ReturnType<typeof render>> {
  vi.resetModules();
  // Set again for each case: a module that is set once for the file is also made once, and not counted after that.
  vi.doMock("../PerfOverlay.js", () => {
    asked.times += 1;
    if (asked.fails) throw new Error("the file did not load");
    return { PerfOverlay: () => <button type="button">Profiler</button> };
  });
  vi.stubEnv("DEV", development);
  window.history.replaceState(null, "", address);
  const { PerfOverlayMount } = await import("../PerfOverlayMount.js");
  const view = render(<><p>The page</p><PerfOverlayMount /></>);
  await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
  return view;
}

afterEach(() => {
  cleanup();
  asked.times = 0;
  asked.fails = false;
  window.history.replaceState(null, "", "/");
  vi.unstubAllEnvs();
});

describe("PerfOverlayMount", () => {
  it("sends a visitor who asked for no profiler none of its code", async () => {
    const view = await open("/plan", false);
    expect(asked.times).toBe(0);
    expect(view.queryByRole("button", { name: "Profiler" })).toBeNull();
  });

  it("opens it for an address that asks, on the live site too", async () => {
    const view = await open("/plan?profiler=1", false);
    expect(await view.findByRole("button", { name: "Profiler" })).toBeDefined();
  });

  it("is there in development, for the backquote key", async () => {
    const view = await open("/plan", true);
    expect(await view.findByRole("button", { name: "Profiler" })).toBeDefined();
  });

  it("leaves the page as it is when the profiler does not load", async () => {
    asked.fails = true;
    const view = await open("/plan?profiler=1", false);
    expect(asked.times).toBe(1);
    expect(view.getByText("The page")).toBeDefined();
    expect(view.queryByRole("button", { name: "Profiler" })).toBeNull();
  });

  it("is the only way the entry reaches the profiler", async () => {
    const entry = await readFile(resolve("src/main.tsx"), "utf-8");
    expect(entry).toContain('from "./components/PerfOverlayMount.js"');
    expect(entry).not.toContain("/PerfOverlay.js");
  });
});
