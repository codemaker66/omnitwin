import { lazy, Suspense, type ComponentType } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { RouteArrival } from "../RouteArrival.js";

afterEach(cleanup);

describe("route arrival", () => {
  it.each(["/plan?space=grand-hall", "/plan/saved-id?space=grand-hall", "/room/grand-hall"])(
    "uses the Grand Hall dusk-to-golden arrival plates for an explicitly identified Grand Hall: %s",
    (route) => {
      const { container } = render(<MemoryRouter initialEntries={[route]}><RouteArrival /></MemoryRouter>);
      const imgs = [...container.querySelectorAll("img")];
      expect(imgs).toHaveLength(2);
      expect(imgs[0]?.getAttribute("src")).toContain("/images/arrival/grand-hall-start-1280.webp");
      expect(imgs[1]?.getAttribute("src")).toContain("/images/arrival/grand-hall-end-1280.webp");
      const video = container.querySelector("video");
      expect(video?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-1080p.mp4");
      expect(screen.getByRole("heading", { name: "Grand Hall" })).toBeTruthy();
      expect(screen.getByText("Venue photograph · styling inspiration")).toBeTruthy();
      expect(screen.getAllByRole("status")).toHaveLength(1);
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(container.querySelector('[data-activity-indicator="particles"]')).not.toBeNull();
    },
  );

  it("shows the quiet Grand Hall atmosphere on bare /plan without falsely claiming the room name before bootstrap", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan"]}><RouteArrival /></MemoryRouter>);
    expect(container.querySelector("img")?.getAttribute("src")).toContain("/images/arrival/grand-hall-start-1280.webp");
    expect(screen.getByRole("heading", { name: "Opening the planner" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /Grand Hall/ })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Opening…");
  });

  it("uses the neutral atelier plate on /plan/:code without inferring a Grand Hall identity", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan/saved-id"]}><RouteArrival /></MemoryRouter>);
    const imgs = [...container.querySelectorAll("img")];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute("src")).toContain("/images/arrival/plate-atelier-1280.webp");
    expect(screen.getByRole("heading", { name: "Opening the planner" })).toBeTruthy();
    expect(screen.queryByText(/Grand Hall/i)).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Opening…");
  });

  it("uses the Saloon architectural plate for /plan?space=saloon without inferring Grand Hall", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan?space=saloon"]}><RouteArrival /></MemoryRouter>);
    const imgs = [...container.querySelectorAll("img")];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]?.getAttribute("src")).toContain("/images/arrival/plate-saloon-1280.webp");
    expect(screen.getByRole("heading", { name: "Saloon" })).toBeTruthy();
    expect(screen.queryByText(/Grand Hall/i)).toBeNull();
  });

  it.each(["/diary?space=grand-hall", "/room/reception-room"])(
    "does not infer a Grand Hall image on non-planner routes: %s",
    (route) => {
      const { container } = render(<MemoryRouter initialEntries={[route]}><RouteArrival /></MemoryRouter>);
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain("Opening…");
    },
  );

  it.each(["/tour", "/venues/trades-hall/twin"])(
    "names the panorama tour, not a workspace, while its code arrives: %s",
    (route) => {
      const { container } = render(<MemoryRouter initialEntries={[route]}><RouteArrival /></MemoryRouter>);
      expect(screen.getByRole("heading", { name: "Panorama tour" })).toBeTruthy();
      expect(screen.queryByText("Workspace")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain("Opening the tour…");
      expect(container.querySelector('[data-activity-indicator="particles"]')).not.toBeNull();
      expect(container.querySelector("img")).toBeNull();
    },
  );

  it("serves the native 4K awakening clip on wide high-DPR displays and 720p on narrow viewports", () => {
    const origWidth = window.innerWidth;
    const origDpr = window.devicePixelRatio;
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1920 });
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
      const uhd = render(<MemoryRouter initialEntries={["/plan?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
      expect(uhd.container.querySelector("video")?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-4k.mp4");
      uhd.unmount();

      Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 3 });
      const narrow = render(<MemoryRouter initialEntries={["/plan?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
      expect(narrow.container.querySelector("video")?.getAttribute("src")).toBe("/media/arrival/grand-hall-awaken-720p.mp4");
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: origWidth });
      Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: origDpr });
    }
  });

  it("falls back cleanly to the still plates if the optional video fails to load", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    if (video !== null) fireEvent.error(video);
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(2);
    expect(screen.getByRole("status").textContent).toContain("Opening…");
  });

  it("retains work status and an escape route if the optional image fails", () => {
    const { container } = render(<MemoryRouter initialEntries={["/plan?space=grand-hall"]}><RouteArrival /></MemoryRouter>);
    const image = container.querySelector("img");
    expect(image).not.toBeNull();
    if (image !== null) fireEvent.error(image);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByText("Venue photograph · styling inspiration")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Opening…");
    expect(screen.getByRole("link", { name: /Back to venue/ }).getAttribute("href")).toBe("/");
  });

  it("leaves as soon as the pending route resolves without waiting for its image or a timer", async () => {
    let finish: ((value: { default: ComponentType }) => void) | undefined;
    const Ready = lazy(() => new Promise<{ default: ComponentType }>((resolve) => { finish = resolve; }));
    const { container } = render(
      <MemoryRouter initialEntries={["/plan?space=grand-hall"]}>
        <Suspense fallback={<RouteArrival />}><Ready /></Suspense>
      </MemoryRouter>,
    );
    expect(screen.getByRole("status")).toBeTruthy();
    await act(async () => {
      finish?.({ default: () => <h1>Saved room ready</h1> });
      await Promise.resolve();
    });
    expect(screen.getByRole("heading", { name: "Saved room ready" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelector('[data-activity-indicator="particles"]')).toBeNull();
  });
});
