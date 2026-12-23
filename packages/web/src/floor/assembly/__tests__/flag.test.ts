import { afterEach, describe, expect, it, vi } from "vitest";
import { assemblyAskedByLink, assemblyMode } from "../flag.js";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.removeItem("venviewer.assembly");
});

describe("when the Grand Assembly plays", () => {
  it("plays the first time a layout opens, by default", () => {
    expect(assemblyMode("")).toBe("first");
    expect(assemblyMode("?assembly=unfolding")).toBe("first");
  });

  it("plays on every open with ?assembly=accio, remembered on this device", () => {
    expect(assemblyMode("?assembly=accio")).toBe("always");
    expect(assemblyMode("")).toBe("always");
    expect(assemblyMode("?sky=1")).toBe("always");
  });

  it("turns off with ?assembly=off (or 0), remembered, and back to the default with ?assembly=on", () => {
    expect(assemblyMode("?assembly=off")).toBe("off");
    expect(assemblyMode("")).toBe("off");
    expect(assemblyMode("?assembly=on")).toBe("first");
    expect(assemblyMode("")).toBe("first");
    expect(assemblyMode("?assembly=0")).toBe("off");
    expect(assemblyMode("?assembly=1")).toBe("first");
  });

  it("counts as asking for the show only the link that names it, never the choice remembered here", () => {
    expect(assemblyAskedByLink("?assembly=accio")).toBe(true);
    expect(assemblyAskedByLink("?sky=1&assembly=accio")).toBe(true);
    // Remembered on this device from that link: later opens play every time, yet their own links ask for nothing.
    expect(assemblyMode("?assembly=accio")).toBe("always");
    expect(assemblyMode("")).toBe("always");
    expect(assemblyAskedByLink("")).toBe(false);
    expect(assemblyAskedByLink("?assembly=on")).toBe(false);
    expect(assemblyAskedByLink("?assembly=off")).toBe(false);
  });

  it("still answers when the device's storage is unavailable", () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(assemblyMode("?assembly=accio")).toBe("always");
    expect(assemblyMode("?assembly=off")).toBe("off");
    expect(assemblyMode("")).toBe("first");
  });
});
