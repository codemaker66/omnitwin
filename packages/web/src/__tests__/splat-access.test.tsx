import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { Window as HappyWindow } from "happy-dom";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { E2E_SPLAT_REFUSAL_KEY, gaussianSplatsAvailable } from "../lib/splat-access.js";
import { NativeSplatLayer } from "../components/scene/NativeSplatLayer.js";
import { RoomsHomePage } from "../pages/RoomsHomePage.js";

let routes: RouteObject[];
beforeAll(async () => {
  vi.stubEnv("DEV", false);
  const { router } = await import("../router.js");
  routes = router.routes;
  router.dispose();
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe("production Gaussian splat hold", () => {
  it.each([
    "/room/grand-hall?bare=1", "/room/saloon?renderer=webgpu",
    "/captures/grand-hall",
    "/venues/trades-hall/captures/grand-hall", "/dev/trades-hall-visual",
    "/splats/reception/chunk_000.sog",
    "/work-in-progress",
  ])("blocks direct entry at %s without mounting a viewer", async (url) => {
    vi.stubEnv("DEV", false);
    const router = createMemoryRouter(routes, { initialEntries: [url] });
    const { container } = render(<RouterProvider router={router} />);
    expect(await screen.findByRole("heading", { name: "Work in progress", level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Try the tour" }).getAttribute("href")).toBe("/tour");
    expect(container.querySelector("canvas")).toBeNull();
    router.dispose();
  });

  // T-616 retired these two addresses with the older home pages: they now
  // forward to the front door, which mounts no viewer either.
  it.each(["/living-hall", "/venues/trades-hall/rooms/grand-hall"])(
    "sends the retired %s to the front door without mounting a viewer",
    async (url) => {
      vi.stubEnv("DEV", false);
      const router = createMemoryRouter(routes, { initialEntries: [url] });
      const { container } = render(<RouterProvider router={router} />);
      // A cold first render transforms the front door's module graph.
      expect(await screen.findByRole("heading", { name: "Grand Hall", level: 1 }, { timeout: 15_000 })).toBeTruthy();
      expect(router.state.location.pathname).toBe("/");
      expect(container.querySelector("canvas")).toBeNull();
      router.dispose();
    },
  );

  it("does not mount a native layer even when a caller supplies an asset URL", () => {
    vi.stubEnv("DEV", false);
    // Mounting the available layer here would fail without an R3F canvas.
    const { container } = render(<NativeSplatLayer url="https://example.com/capture.sog" />);
    expect(container.childElementCount).toBe(0);
    expect(gaussianSplatsAvailable()).toBe(false);
  });

  it("closes every homepage room card and offers the panorama tour by name", () => {
    vi.stubEnv("DEV", false);
    const router = createMemoryRouter([{ path: "/", element: <RoomsHomePage /> }]);
    const { container } = render(<RouterProvider router={router} />);
    expect(container.querySelector('a[href^="/room/"]')).toBeNull();
    expect(screen.getByRole("link", { name: "Take the panorama tour" }).getAttribute("href")).toBe("/tour");
    expect(screen.getByRole("link", { name: "Panorama tour" }).getAttribute("href")).toBe("/venues/trades-hall/twin");
    // The hero keeps its plan button and the tour link, and no status line.
    expect(container.querySelector(".rooms__state--hero")).toBeNull();
    // The hold says nothing on the page: neither labels nor the 3D room.
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/work in progress/iu);
    expect(text).not.toMatch(/gaussian/iu);
    expect(text).not.toMatch(/3D room/iu);
    router.dispose();
  });

  it("shows each room's published capacities on its card while splats are held", () => {
    vi.stubEnv("DEV", false);
    const router = createMemoryRouter([{ path: "/", element: <RoomsHomePage /> }]);
    render(<RouterProvider router={router} />);
    expect(screen.getByTestId("room-card-saloon").textContent).toContain("Dinner 60 · Reception 80");
    expect(screen.getByTestId("room-card-robert-adam-room").textContent).toContain("Dinner 60 · Reception 150");
    // A room the venue publishes no figures for shows no state line at all.
    expect(screen.getByTestId("room-card-lady-convenors-room").querySelector(".rooms__state")).toBeNull();
    // Held splats close every room, so no scan dimensions either: not on a card, not on the hero.
    expect(document.querySelector(".rooms__measure")).toBeNull();
    router.dispose();
  });

  it("keeps the local development renderer available", () => {
    vi.stubEnv("DEV", true);
    expect(gaussianSplatsAvailable()).toBe(true);
  });
});

describe("where splats may run (T-639)", () => {
  it("allows local development", () => {
    expect(gaussianSplatsAvailable({ DEV: true, VITE_DEPLOY_ENV: "" })).toBe(true);
  });

  it("allows preview deployments so Blake can judge on his own devices", () => {
    expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "preview" })).toBe(true);
  });

  it.each(["production", "development", "", undefined])("refuses a %s build", (deployEnv) => {
    expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: deployEnv })).toBe(false);
  });

  // Defence in depth: a preview build aliased to the product domain must not
  // lift the founder hold there.
  it.each(["venviewer.com", "www.venviewer.com", "VENVIEWER.COM", "venviewer.com."])(
    "refuses a preview build served on %s",
    (host) => {
      expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "preview", HOST: host })).toBe(false);
    },
  );

  it("refuses the product domain even to a development build", () => {
    expect(gaussianSplatsAvailable({ DEV: true, VITE_DEPLOY_ENV: "", HOST: "venviewer.com" })).toBe(false);
  });

  it("allows a preview build on its Vercel preview host", () => {
    expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "preview", HOST: "omnitwin-git-x-codemaker66.vercel.app" })).toBe(true);
  });

  it("allows local development on localhost", () => {
    expect(gaussianSplatsAvailable({ DEV: true, VITE_DEPLOY_ENV: "", HOST: "localhost" })).toBe(true);
  });

  it("does not mistake a lookalike host for the product domain", () => {
    expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "preview", HOST: "notvenviewer.com" })).toBe(true);
  });

  it("reads the page's own host when a caller gives none", () => {
    const happyDom = window.happyDOM as typeof window.happyDOM & Pick<HappyWindow["happyDOM"], "setURL">;
    const original = window.location.href;
    vi.stubEnv("DEV", true);
    try {
      expect(gaussianSplatsAvailable()).toBe(true);
      happyDom.setURL("https://venviewer.com/plan");
      expect(window.location.hostname).toBe("venviewer.com");
      expect(gaussianSplatsAvailable()).toBe(false);
      expect(gaussianSplatsAvailable({ DEV: true })).toBe(false);
    } finally {
      happyDom.setURL(original);
    }
  });
});

describe("a browser test may refuse splats, and can do nothing else (T-868)", () => {
  const LOCAL = { DEV: true, VITE_DEPLOY_ENV: "", HOST: "localhost" } as const;
  const PREVIEW = { DEV: false, VITE_DEPLOY_ENV: "preview", HOST: "omnitwin-git-x-codemaker66.vercel.app" } as const;
  afterEach(() => { vi.unstubAllGlobals(); window.localStorage.removeItem(E2E_SPLAT_REFUSAL_KEY); });

  it("refuses, on a host that would allow them, once the page's storage says off", () => {
    expect(gaussianSplatsAvailable(LOCAL)).toBe(true);
    expect(gaussianSplatsAvailable(PREVIEW)).toBe(true);
    window.localStorage.setItem(E2E_SPLAT_REFUSAL_KEY, "off");
    expect(gaussianSplatsAvailable(LOCAL)).toBe(false);
    expect(gaussianSplatsAvailable(PREVIEW)).toBe(false);
  });

  // The key has one word. Any other value is as if it were absent: it turns nothing off, and nothing on.
  it.each(["on", "true", "1", "", "OFF", " off"])("does nothing with the value %j", (value) => {
    window.localStorage.setItem(E2E_SPLAT_REFUSAL_KEY, value);
    expect(gaussianSplatsAvailable(LOCAL)).toBe(true);
    expect(gaussianSplatsAvailable(PREVIEW)).toBe(true);
    expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "production", HOST: "localhost" })).toBe(false);
    expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "", HOST: "localhost" })).toBe(false);
    expect(gaussianSplatsAvailable({ DEV: true, VITE_DEPLOY_ENV: "", HOST: "venviewer.com" })).toBe(false);
  });

  it("is never read on a product host, which has refused already", () => {
    // A stand-in for the page's storage that says off to every read, and counts them.
    const getItem = vi.fn((): string | null => "off");
    vi.stubGlobal("localStorage", { getItem });
    for (const host of ["venviewer.com", "www.venviewer.com", "VENVIEWER.COM", "venviewer.com."]) {
      expect(gaussianSplatsAvailable({ DEV: true, VITE_DEPLOY_ENV: "preview", HOST: host })).toBe(false);
    }
    expect(getItem).not.toHaveBeenCalled();
    // Elsewhere it is read, which is what shows the stand-in would have counted a read above.
    expect(gaussianSplatsAvailable(LOCAL)).toBe(false);
    expect(getItem).toHaveBeenCalledWith(E2E_SPLAT_REFUSAL_KEY);
  });

  it("is read only by a build that would allow splats", () => {
    const getItem = vi.fn((): string | null => "off");
    vi.stubGlobal("localStorage", { getItem });
    // A build that refuses anyway, on a host that is not the product's: the local preview server, a deployment's own address.
    for (const host of ["localhost", "127.0.0.1", "omnitwin-abc123-codemaker66.vercel.app"]) {
      expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "production", HOST: host })).toBe(false);
      expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "development", HOST: host })).toBe(false);
      expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "", HOST: host })).toBe(false);
    }
    expect(getItem).not.toHaveBeenCalled();
    // A preview build does read it, which is what shows the stand-in would have counted a read above.
    expect(gaussianSplatsAvailable(PREVIEW)).toBe(false);
    expect(getItem).toHaveBeenCalledTimes(1);
  });

  it("takes storage that cannot be read as an absent key", () => {
    const getItem = vi.fn((): string | null => { throw new Error("storage is denied to this page"); });
    vi.stubGlobal("localStorage", { getItem });
    expect(gaussianSplatsAvailable(LOCAL)).toBe(true);
    expect(getItem).toHaveBeenCalledWith(E2E_SPLAT_REFUSAL_KEY);
    expect(gaussianSplatsAvailable({ DEV: false, VITE_DEPLOY_ENV: "production", HOST: "localhost" })).toBe(false);
  });

  // The router asks at module load, so a throw here would stop the app from starting where site data is blocked.
  it("neither throws nor refuses where the page's storage cannot be reached at all", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: (): Storage => { throw new Error("The operation is insecure."); },
    });
    try {
      expect(() => gaussianSplatsAvailable(LOCAL)).not.toThrow();
      expect(gaussianSplatsAvailable(LOCAL)).toBe(true);
      expect(gaussianSplatsAvailable(PREVIEW)).toBe(true);
    } finally {
      if (original === undefined) Reflect.deleteProperty(globalThis, "localStorage");
      else Object.defineProperty(globalThis, "localStorage", original);
    }
    vi.stubGlobal("localStorage", undefined);
    expect(() => gaussianSplatsAvailable(LOCAL)).not.toThrow();
    expect(gaussianSplatsAvailable(LOCAL)).toBe(true);
    expect(gaussianSplatsAvailable(PREVIEW)).toBe(true);
  });
});
