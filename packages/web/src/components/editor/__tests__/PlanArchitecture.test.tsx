import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Space } from "../../../api/spaces.js";
import { rememberTradesHallVenue, resetTradesHallVenueReads } from "../../../hooks/use-trades-hall-venue.js";
import { adaptEditorStateToBlueprintScene } from "../../../lib/blueprint/adapt.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { PlanArchitecture } from "../PlanArchitecture.js";

function room(name: string, floorPlanOutline: Space["floorPlanOutline"] = []): Space {
  return { name, floorPlanOutline, id: "test", venueId: "trades", slug: "test", widthM: "7", lengthM: "8", heightM: "5" };
}

function picture(space: Space): React.ReactElement {
  const scene = adaptEditorStateToBlueprintScene({ space, objects: [], lastSavedAt: null });
  return <svg><PlanArchitecture scene={scene} pxPerM={60} /></svg>;
}

afterEach(() => {
  cleanup();
  resetTradesHallVenueReads();
  useEditorStore.getState().reset();
});

describe("PlanArchitecture", () => {
  it("places the July survey's five window reveals and four doorways facing into the correct room frame", async () => {
    const space = room("Grand Hall");
    rememberTradesHallVenue(space.venueId, true);
    useEditorStore.setState({ space });
    const { container } = render(picture(space));
    await act(async () => { await Promise.resolve(); });
    const layer = container.querySelector("svg > g");
    expect(layer?.getAttribute("transform")).toBe("scale(60)");
    expect(layer?.getAttribute("pointer-events")).toBe("none");
    expect(layer?.getAttribute("aria-hidden")).toBe("true");
    const openings = Array.from(container.querySelectorAll("[data-opening]"));
    expect(openings.map(o => o.getAttribute("data-opening"))).toEqual([
      "arch-fireplace", "window-fireplace", "arch-centre", "window-end", "arch-end",
      "door-end", "door-main", "door-fireplace", "door-fire-exit",
    ]);
    const wall = (id: string): string | null | undefined =>
      container.querySelector(`[data-opening="${id}"]`)?.parentElement?.getAttribute("transform");
    expect(wall("arch-centre")).toBe("matrix(1 0 0 1 0 0)");
    expect(wall("door-main")).toBe("matrix(-1 0 0 -1 21.135 10.59)");
    expect(wall("door-fire-exit")).toBe("matrix(0 -1 1 0 0 10.59)");
    expect(container.querySelectorAll("[data-opening] [stroke-dasharray]")).toHaveLength(8);
    expect(container.querySelector('[data-opening="door-main"] rect')?.getAttribute("width")).toBe("1.45");
  });

  it("does not transfer Trades Hall's openings to another venue's similarly named space", async () => {
    const space = room("Grand Hall");
    const other = { ...space, venueId: "elsewhere" };
    rememberTradesHallVenue(space.venueId, true);
    rememberTradesHallVenue(other.venueId, false);
    useEditorStore.setState({ space });
    const { container } = render(picture(space));
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector("[data-opening]")).not.toBeNull();
    await act(async () => { useEditorStore.setState({ space: other }); await Promise.resolve(); });
    expect(container.querySelector("[data-opening]")).toBeNull();
  });

  it.each([
    { space: room("Reception Room"), path: "M0 0L9.6 0L9.6 7L8.45 7L8.45 12L1.15 12L1.15 7L0 7Z" },
    { space: room("Custom", [{ x: 4, y: -8 }, { x: 9, y: -8 }, { x: 6, y: -1 }]), path: "M0 0L5 0L2 7Z" },
    { space: room("Empty"), path: "M0 0H7V8H0Z" },
  ])("clips the floor to the planner's own bounds and origin in $space.name", ({ space, path }) => {
    useEditorStore.setState({ space });
    const { container } = render(picture(space));
    expect(container.querySelector("clipPath path")?.getAttribute("d")).toBe(path);
    expect(container.querySelector("[data-opening]")).toBeNull();
  });
});
