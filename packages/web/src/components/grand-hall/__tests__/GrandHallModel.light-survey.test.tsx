import { act, cleanup, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARRIVAL_LINK_EVENT, type ArrivalLink } from "../../../lib/arrival-link.js";
import { usePlannerArrivalStore } from "../../../stores/planner-arrival-store.js";
import { GrandHallModel } from "../GrandHallModel.js";
import { lightArrivalSurveyFiles, resetLightArrivalSurveyForTests } from "../hall-arrival-survey.js";
import { FULL_HALL_FINISH, type HallFinish } from "../hall-device-finish.js";

// ---------------------------------------------------------------------------
// GrandHallModel starts a light arrival's survey from its outer component
// (T-875), which mounts as the canvas comes up and long before the hall's
// geometry is built and its body asks for files, in the photographs' size the
// body will take. The geometry here never finishes, so only the outer
// component ever runs; the device's finish is a phone's.
// ---------------------------------------------------------------------------

const PHONE_FINISH: HallFinish = { photoQuality: 0.5, liveLight: true, detailSlots: 16 };

const early = vi.hoisted(() => ({ starts: [] as { readonly urls: readonly string[]; readonly options: unknown }[] }));

vi.mock("../hall-survey-early.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hall-survey-early.js")>()),
  startHallSurveyFiles: (urls: readonly string[], options?: unknown): number => {
    early.starts.push({ urls, options });
    return urls.length;
  },
}));

vi.mock("../hall-finish.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hall-finish.js")>()),
  useHallFinish: (): HallFinish => PHONE_FINISH,
}));

vi.mock("../hall-arrival.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hall-arrival.js")>()),
  isHallInitialGeometryReady: () => false,
  prepareHallInitialGeometry: () => new Promise<never>(() => undefined),
}));

function linkIs(verdict: ArrivalLink): void {
  document.documentElement.dataset.arrivalLink = verdict;
}

function settle(verdict: "light" | "full"): void {
  act(() => {
    linkIs(verdict);
    window.dispatchEvent(new Event(ARRIVAL_LINK_EVENT));
  });
}

beforeEach(() => {
  early.starts = [];
  resetLightArrivalSurveyForTests();
  usePlannerArrivalStore.getState().beginArrival({ roomSlug: "grand-hall" });
});

afterEach(() => {
  cleanup();
  usePlannerArrivalStore.getState().reset();
  Reflect.deleteProperty(document.documentElement.dataset, "arrivalLink");
});

describe("GrandHallModel on a light arrival", () => {
  it("starts the survey as the hall's view comes up, before its geometry is built, in the device's photographs", () => {
    linkIs("light");
    const view = render(<GrandHallModel mood="evening" view="plan" />);
    expect(view.container.childElementCount).toBe(0);
    expect(early.starts).toEqual([{ urls: lightArrivalSurveyFiles(0.5), options: { priority: "high" } }]);
  });

  it("takes the photographs' size from the finish it is given, as its body does", () => {
    linkIs("light");
    render(<GrandHallModel mood="evening" view="plan" finish={FULL_HALL_FINISH} />);
    expect(early.starts).toEqual([{ urls: lightArrivalSurveyFiles(1), options: { priority: "high" } }]);
  });

  it("starts nothing on a full link", () => {
    linkIs("full");
    render(<GrandHallModel mood="evening" view="plan" />);
    expect(early.starts).toEqual([]);
  });

  it("starts the survey when a pending verdict settles light", () => {
    linkIs("pending");
    render(<GrandHallModel mood="evening" view="plan" />);
    expect(early.starts).toEqual([]);
    settle("light");
    expect(early.starts).toHaveLength(1);
  });

  it("stops following the verdict when the hall unmounts", () => {
    linkIs("pending");
    render(<GrandHallModel mood="evening" view="plan" />).unmount();
    settle("light");
    expect(early.starts).toEqual([]);
  });

  it("starts once under StrictMode's double effects", () => {
    linkIs("light");
    render(<StrictMode><GrandHallModel mood="evening" view="plan" /></StrictMode>);
    expect(early.starts).toHaveLength(1);
  });
});
