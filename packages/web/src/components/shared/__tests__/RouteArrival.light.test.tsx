import { act, cleanup, fireEvent, render, type RenderResult } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARRIVAL_LINK_EVENT, type ArrivalLink } from "../../../lib/arrival-link.js";
import { ArrivalArtwork, RouteArrival } from "../RouteArrival.js";
import { resetThresholdAnimationClock, resolveArrivalMedia } from "../arrival-media.js";

// ---------------------------------------------------------------------------
// The arrival on a slow link (T-875): index.html's verdict
// (planner-arrival-link.test.ts) as the curtain shows it. Light keeps the
// poster, its drift and the sheen, and fetches neither the film nor its end
// plate; pending holds the bare poster so a late "full" starts the film from
// its first frame. Phone-sized, as the lab's slow-phone profile is.
// ---------------------------------------------------------------------------

const START = "/images/arrival/grand-hall-start-1280.webp";
const END = "/images/arrival/grand-hall-end-1280.webp";
const FILM_720P = "/media/arrival/grand-hall-awaken-720p.mp4";

let clockMs = 0;
const viewport = { width: window.innerWidth, dpr: window.devicePixelRatio };

function setViewport(width: number, dpr: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: dpr });
}

function linkIs(verdict: ArrivalLink): void {
  document.documentElement.dataset.arrivalLink = verdict;
}

/** Settles the verdict as index.html does: the attribute, then the event. */
function settle(verdict: "light" | "full"): void {
  act(() => {
    linkIs(verdict);
    window.dispatchEvent(new Event(ARRIVAL_LINK_EVENT));
  });
}

function arrive(route = "/plan?space=grand-hall"): RenderResult {
  return render(<MemoryRouter initialEntries={[route]}><RouteArrival /></MemoryRouter>);
}

/** The planner's curtain over the same arrival (PlannerThreshold's artwork). */
function curtain(): RenderResult {
  return render(<ArrivalArtwork overlay isGrandHall media={resolveArrivalMedia({ pathname: "/plan", search: "?space=grand-hall" })} />);
}

function sheenDelay(view: RenderResult): string | null {
  return view.container.querySelector<HTMLElement>(".vv-arrival__sheen")?.style.animationDelay ?? null;
}

function preferReducedMotion(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

beforeEach(() => {
  clockMs = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clockMs);
  resetThresholdAnimationClock();
  setViewport(412, 2.625);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetThresholdAnimationClock();
  Reflect.deleteProperty(document.documentElement.dataset, "arrivalLink");
  setViewport(viewport.width, viewport.dpr);
});

describe("the Grand Hall's arrival on a light link", () => {
  it("shows the poster and the sheen, and fetches neither the film nor its end plate", () => {
    linkIs("light");
    const view = arrive();
    const images = [...view.container.querySelectorAll("img")];
    expect(images.map((image) => image.getAttribute("src"))).toEqual([START]);
    expect(view.container.querySelector("video")).toBeNull();
    expect(view.container.querySelector(".vv-arrival__plate--end")).toBeNull();
    expect(sheenDelay(view)).toBe("180ms");
  });

  it("holds the bare poster while the verdict is pending, then starts the phone's film when it settles full", () => {
    linkIs("pending");
    const view = arrive();
    expect(view.container.querySelector("video")).toBeNull();
    expect(view.container.querySelector(".vv-arrival__plate--end")).toBeNull();
    expect(view.container.querySelector(".vv-arrival__sheen")).toBeNull();
    expect(view.container.querySelector(".vv-arrival__plate--start")?.getAttribute("src")).toBe(START);
    clockMs = 1_800;
    settle("full");
    expect(view.container.querySelector("video")?.getAttribute("src")).toBe(FILM_720P);
    expect(view.container.querySelector(".vv-arrival__plate--end")).toBeNull();
    expect(view.container.querySelector(".vv-arrival__sheen")).toBeNull();
  });

  it("fades the sheen in from its start when a light verdict lands under the curtain, and carries it on after", () => {
    linkIs("pending");
    const route = arrive();
    clockMs = 1_000;
    route.unmount();
    const first = curtain();
    expect(first.container.querySelector(".vv-arrival__sheen")).toBeNull();
    clockMs = 2_500;
    settle("light");
    // Computed from the curtain's own mount, it would pop in 820 ms into its curve (180 - 1,000).
    expect(sheenDelay(first)).toBe("180ms");
    first.unmount();
    clockMs = 4_000;
    expect(sheenDelay(curtain())).toBe("-1320ms");
  });

  it("starts the sheen afresh on a new arrival after the clock has gone stale", () => {
    linkIs("pending");
    const first = curtain();
    clockMs = 2_500;
    settle("light");
    expect(sheenDelay(first)).toBe("180ms");
    first.unmount();
    // More than 25 s on, with no planner arrival between to reset it, the clock starts again, and so does the sheen.
    clockMs = 27_501;
    expect(sheenDelay(curtain())).toBe("180ms");
  });

  it("keeps the sheen of a room without a film while the verdict is pending", () => {
    linkIs("pending");
    const view = arrive("/plan?space=saloon");
    expect(view.container.querySelector("video")).toBeNull();
    expect(sheenDelay(view)).toBe("180ms");
  });

  it("continues a sheen shown from the first frame, as the curtain always has", () => {
    linkIs("light");
    arrive().unmount();
    clockMs = 3_000;
    expect(sheenDelay(curtain())).toBe("-2820ms");
  });
});

describe("the arrival everywhere else, as it was", () => {
  it.each([["full", "full"], ["no verdict", null]] as const)("plays the phone's film with %s", (_case, verdict) => {
    if (verdict !== null) linkIs(verdict);
    const view = arrive();
    expect(view.container.querySelector("video")?.getAttribute("src")).toBe(FILM_720P);
    expect(view.container.querySelector(".vv-arrival__plate--end")).toBeNull();
    expect(view.container.querySelector(".vv-arrival__sheen")).toBeNull();
  });

  it("shows the lit end plate as the still under reduced motion, light or not", () => {
    preferReducedMotion();
    linkIs("light");
    const view = arrive();
    expect([...view.container.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([END]);
    expect(view.container.querySelector("video")).toBeNull();
    expect(view.container.querySelector(".vv-arrival__sheen")).not.toBeNull();
  });

  it("falls back to the end plate's crossfade when the film fails on a full link", () => {
    linkIs("full");
    const view = arrive();
    const video = view.container.querySelector("video");
    expect(video).not.toBeNull();
    if (video !== null) fireEvent.error(video);
    expect(view.container.querySelector("video")).toBeNull();
    expect(view.container.querySelector(".vv-arrival__plate--end")?.getAttribute("src")).toBe(END);
    expect(view.container.querySelector(".vv-arrival__sheen")).not.toBeNull();
  });
});
