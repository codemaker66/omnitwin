import { describe, expect, it } from "vitest";
import { browserDevice, type StorageWindow } from "../../browser/device.js";
import { DeviceError } from "../../ports/index.js";
import { MadeUpStorage, MadeUpWindow, named } from "./made-up-browser.js";

const failureOf = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    return error instanceof DeviceError ? error.failure : "another error";
  }
  return "none";
};
/** The adapter asks a window for no more than this one has. */
const windowOf = (page: object): StorageWindow => page as StorageWindow;

describe("the browser's storages", () => {
  it.each([
    ["QuotaExceededError", "full"], ["NS_ERROR_DOM_QUOTA_REACHED", "full"], ["NS_ERROR_FILE_NO_DEVICE_SPACE", "full"],
    ["SecurityError", "refused"], ["InvalidStateError", "refused"],
  ])("a full store is full and a refused one is refused, by each engine's name for it: %s", (name, failure) => {
    const page = new MadeUpWindow(new MadeUpStorage());
    page.localStorage.refuses = named(name);
    expect(failureOf(() => { browserDevice(windowOf(page)).set("local", "a", "1"); })).toBe(failure);
  });

  it("a page whose browser gives it no storage is refused by every call, and none throws the engine's own error", () => {
    const blocked = { get localStorage(): Storage { throw named("SecurityError"); }, sessionStorage: null, addEventListener: () => undefined, removeEventListener: () => undefined };
    const device = browserDevice(windowOf(blocked));
    for (const area of ["local", "tab"] as const) {
      const calls = [() => device.get(area, "a"), () => { device.set(area, "a", "1"); }, () => { device.remove(area, "a"); }, () => device.keys(area, "")];
      expect(calls.map(failureOf)).toEqual(["refused", "refused", "refused", "refused"]);
    }
  });

  it("the two storages are apart, and keys are found by how they begin", () => {
    const device = browserDevice(windowOf(new MadeUpWindow(new MadeUpStorage())));
    device.set("local", "vv:a", "1");
    device.set("local", "other", "2");
    device.set("tab", "vv:a", "3");
    expect([device.get("local", "vv:a"), device.get("tab", "vv:a"), device.keys("local", "vv:"), device.keys("tab", "")]).toEqual(["1", "3", ["vv:a"], ["vv:a"]]);
    device.remove("local", "vv:a");
    expect([device.get("local", "vv:a"), device.get("tab", "vv:a")]).toEqual([null, "3"]);
  });

  it("another tab's write is reported, everything gone too, and this tab's own is not", () => {
    const page = new MadeUpWindow(new MadeUpStorage());
    const device = browserDevice(windowOf(page));
    const heard: (string | null)[] = [];
    const stop = device.onOtherTab((key) => { heard.push(key); });
    device.set("local", "mine", "1");
    page.storageEvent("theirs", page.localStorage);
    page.storageEvent("a frame's in this tab", page.sessionStorage);
    page.storageEvent(null, page.localStorage);
    expect(heard).toEqual(["theirs", null]);
    stop();
    page.storageEvent("later", page.localStorage);
    expect(heard).toEqual(["theirs", null]);
  });
});
