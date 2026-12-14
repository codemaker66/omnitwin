import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ARRIVAL_LINK_EVENT,
  isChromium,
  readArrivalLink,
  subscribeArrivalLink,
  useArrivalLink,
  whenArrivalLinkSettled,
  type ArrivalLink,
} from "../arrival-link.js";

// The verdict index.html's Grand Hall boot branch writes (T-875), as the app
// reads it. planner-arrival-link.test.ts runs the boot script itself.

/** Writes the verdict as index.html does: the attribute, then the event. */
function settle(verdict: ArrivalLink): void {
  document.documentElement.dataset.arrivalLink = verdict;
  window.dispatchEvent(new Event(ARRIVAL_LINK_EVENT));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.arrivalLink;
  Reflect.deleteProperty(navigator, "userAgentData");
});

describe("readArrivalLink", () => {
  it("reads full where the boot branch never ran, so tests, development and other routes keep today's arrival", () => {
    expect(readArrivalLink()).toBe("full");
  });

  it.each(["", "slow", "LIGHT", "Pending"])("reads an unknown verdict %j as full", (value) => {
    document.documentElement.dataset.arrivalLink = value;
    expect(readArrivalLink()).toBe("full");
  });

  it.each(["light", "full", "pending"] as const)("reads %s as written", (verdict) => {
    document.documentElement.dataset.arrivalLink = verdict;
    expect(readArrivalLink()).toBe(verdict);
  });
});

describe("useArrivalLink", () => {
  it("renders the pending verdict, then re-renders when it settles", () => {
    document.documentElement.dataset.arrivalLink = "pending";
    const seen: ArrivalLink[] = [];
    const { result } = renderHook(() => {
      const link = useArrivalLink();
      seen.push(link);
      return link;
    });
    expect(result.current).toBe("pending");
    act(() => { settle("light"); });
    expect(result.current).toBe("light");
    expect(seen.at(-1)).toBe("light");
  });

  it("stops listening when the component unmounts", () => {
    document.documentElement.dataset.arrivalLink = "pending";
    const listen = vi.spyOn(window, "addEventListener");
    const unlisten = vi.spyOn(window, "removeEventListener");
    const { unmount } = renderHook(() => useArrivalLink());
    const added = listen.mock.calls.filter(([type]) => type === ARRIVAL_LINK_EVENT).map(([, listener]) => listener);
    expect(added).toHaveLength(1);
    unmount();
    expect(unlisten.mock.calls.filter(([type]) => type === ARRIVAL_LINK_EVENT).map(([, listener]) => listener)).toEqual(added);
  });
});

describe("subscribeArrivalLink", () => {
  it("calls its listener when the verdict settles, and not once unsubscribed", () => {
    document.documentElement.dataset.arrivalLink = "pending";
    const heard = vi.fn();
    const stop = subscribeArrivalLink(heard);
    settle("light");
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    settle("full");
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("whenArrivalLinkSettled", () => {
  it("resolves at once with full when the attribute is absent", async () => {
    await expect(whenArrivalLinkSettled()).resolves.toBe("full");
  });

  it.each(["light", "full"] as const)("resolves at once with a settled %s", async (verdict) => {
    document.documentElement.dataset.arrivalLink = verdict;
    await expect(whenArrivalLinkSettled()).resolves.toBe(verdict);
  });

  it("waits while the verdict is pending and resolves when it settles", async () => {
    document.documentElement.dataset.arrivalLink = "pending";
    let resolved: string | null = null;
    const waiting = whenArrivalLinkSettled().then((verdict) => { resolved = verdict; return verdict; });
    await Promise.resolve();
    expect(resolved).toBeNull();
    // An event that leaves the verdict pending is not a settlement.
    window.dispatchEvent(new Event(ARRIVAL_LINK_EVENT));
    await Promise.resolve();
    expect(resolved).toBeNull();
    settle("full");
    await expect(waiting).resolves.toBe("full");
  });
});

describe("isChromium", () => {
  function withBrands(brands: unknown): void {
    Object.defineProperty(navigator, "userAgentData", { value: { brands, mobile: true }, configurable: true });
  }

  it("is true for every Blink browser by its Chromium brand", () => {
    withBrands([{ brand: "Chromium", version: "147" }, { brand: "Google Chrome", version: "147" }]);
    expect(isChromium()).toBe(true);
    withBrands([{ brand: "Not=A?Brand", version: "99" }, { brand: "Microsoft Edge", version: "147" }, { brand: "Chromium", version: "147" }]);
    expect(isChromium()).toBe(true);
  });

  it("is false without userAgentData, as in Safari and Firefox", () => {
    expect(isChromium()).toBe(false);
  });

  it.each([
    ["no Chromium brand", [{ brand: "Not=A?Brand", version: "99" }]],
    ["brands that are not a list", "Chromium"],
    ["entries that are not objects", ["Chromium", null]],
  ])("is false for %s", (_case, brands) => {
    withBrands(brands);
    expect(isChromium()).toBe(false);
  });

  it("is false when userAgentData is not an object", () => {
    Object.defineProperty(navigator, "userAgentData", { value: "Chromium", configurable: true });
    expect(isChromium()).toBe(false);
  });
});
