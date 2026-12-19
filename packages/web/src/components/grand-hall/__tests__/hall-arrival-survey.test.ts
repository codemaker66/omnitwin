import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as SurveyModule from "../hall-arrival-survey.js";
import type * as EarlyModule from "../hall-survey-early.js";
import type * as FilesModule from "../hall-survey-files.js";
import type * as ReliefModule from "../hall-relief.js";
import type * as LinkModule from "../../../lib/arrival-link.js";
import type * as StoreModule from "../../../stores/planner-arrival-store.js";

// ---------------------------------------------------------------------------
// The hall's survey on a light arrival (T-875): what starts, in what order and
// at what priority, when, and that a page asks for each file once. The early
// downloads (hall-survey-early.ts) and the relief loader are the real ones,
// with a fetch that records what was asked; each test is a fresh page (its
// modules reloaded), as each visit is.
// ---------------------------------------------------------------------------

interface Page {
  readonly survey: typeof SurveyModule;
  readonly early: typeof EarlyModule;
  readonly files: typeof FilesModule;
  readonly relief: typeof ReliefModule;
  readonly link: typeof LinkModule;
  readonly store: typeof StoreModule;
}

interface Request {
  readonly url: string;
  readonly priority: RequestPriority | undefined;
}

let page: Page;
let requests: Request[] = [];

/** The survey's marks this page, with their details. */
function marks(): { readonly name: string; readonly detail: unknown }[] {
  return performance.getEntriesByName(page.survey.SURVEY_LIGHT_START_MARK, "mark")
    .map((entry) => ({ name: entry.name, detail: entry instanceof PerformanceMark ? entry.detail : null }));
}

beforeEach(async () => {
  vi.resetModules();
  requests = [];
  performance.clearMarks();
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    requests.push({ url, priority: init?.priority });
    // The downloads never finish here: what matters is what was asked, in what order.
    return new Promise<Response>(() => undefined);
  });
  page = {
    survey: await import("../hall-arrival-survey.js"),
    early: await import("../hall-survey-early.js"),
    files: await import("../hall-survey-files.js"),
    relief: await import("../hall-relief.js"),
    link: await import("../../../lib/arrival-link.js"),
    store: await import("../../../stores/planner-arrival-store.js"),
  };
  page.store.usePlannerArrivalStore.getState().beginArrival({ roomSlug: "grand-hall" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document.documentElement.dataset, "arrivalLink");
});

function linkIs(verdict: LinkModule.ArrivalLink): void {
  document.documentElement.dataset.arrivalLink = verdict;
}

function settle(verdict: "light" | "full"): void {
  linkIs(verdict);
  window.dispatchEvent(new Event(page.link.ARRIVAL_LINK_EVENT));
}

/** The phone's files, relief first, each at High. */
function phoneFilesAtHigh(): Request[] {
  const photos = page.files.hallPhotoFiles(0.5);
  return [page.files.WALL_RELIEF_URL, photos.walls, photos.ceiling, photos.dome].map((url) => ({ url, priority: "high" }));
}

describe("the survey on a light arrival", () => {
  it("starts the relief, then the photographs at the hall's size, all at High, while the curtain covers", () => {
    linkIs("light");
    expect(page.survey.startLightArrivalSurvey(0.5)).toBe("relief+photos");
    expect(requests).toEqual(phoneFilesAtHigh());
    expect(page.survey.lightArrivalSurveyStarted()).toBe("relief+photos");
    expect(marks()).toEqual([{ name: page.survey.SURVEY_LIGHT_START_MARK, detail: { files: "relief+photos", photoQuality: 0.5 } }]);
  });

  it("starts a computer's full-size photographs", () => {
    linkIs("light");
    page.survey.startLightArrivalSurvey(1);
    expect(requests.map((request) => request.url)).toEqual(page.survey.lightArrivalSurveyFiles(1));
    expect(page.survey.lightArrivalSurveyFiles(1)).toEqual([
      page.files.WALL_RELIEF_URL, page.files.hallSurveyUrl("walls-4096.webp"), page.files.hallSurveyUrl("ceiling-3072.webp"), page.files.hallSurveyUrl("dome-4096.webp"),
    ]);
  });

  it("hands the hall each file it started, so none is downloaded twice", () => {
    linkIs("light");
    page.survey.startLightArrivalSurvey(0.5);
    void page.relief.loadWallRelief();
    for (const url of Object.values(page.files.hallPhotoFiles(0.5))) expect(page.early.takeHallSurveyFile(url)).not.toBeNull();
    expect(requests).toHaveLength(4);
  });

  it.each([["full", "full"], ["no verdict", null], ["pending", "pending"]] as const)(
    "starts nothing with %s, where the route start has the files or may yet",
    (_case, verdict) => {
      if (verdict !== null) linkIs(verdict);
      expect(page.survey.startLightArrivalSurvey(0.5)).toBe("none");
      expect(requests).toEqual([]);
      expect(marks()).toEqual([]);
    },
  );

  it.each(["revealing", "revealed", "inactive"] as const)("starts nothing once the curtain is %s: the hall asks for its own files", (phase) => {
    linkIs("light");
    const state = page.store.usePlannerArrivalStore.getState();
    if (phase === "inactive") state.reset();
    else {
      state.markRevealing();
      if (phase === "revealed") state.finishReveal();
    }
    expect(page.store.usePlannerArrivalStore.getState().phase).toBe(phase);
    expect(page.survey.startLightArrivalSurvey(0.5)).toBe("none");
    expect(requests).toEqual([]);
  });

  it("asks once per file however often it is called: a remount, StrictMode's second effect, a re-covered curtain", () => {
    linkIs("light");
    page.survey.followLightArrivalSurvey(0.5)();
    page.survey.followLightArrivalSurvey(0.5)();
    page.store.usePlannerArrivalStore.getState().liftForScreen();
    page.store.usePlannerArrivalStore.getState().beginArrival({ stage: "gpu" });
    expect(page.survey.startLightArrivalSurvey(0.5)).toBe("relief+photos");
    expect(requests).toEqual(phoneFilesAtHigh());
    expect(marks()).toHaveLength(1);
  });
});

describe("following a pending verdict", () => {
  it("starts nothing, and marks nothing, when the hall has asked for its files itself before the verdict settles", () => {
    linkIs("pending");
    page.survey.followLightArrivalSurvey(0.5);
    for (const url of page.survey.lightArrivalSurveyFiles(0.5)) expect(page.early.takeHallSurveyFile(url)).toBeNull();
    settle("light");
    expect(requests).toEqual([]);
    expect(marks()).toEqual([]);
    expect(page.survey.lightArrivalSurveyStarted()).toBe("none");
  });

  it("starts the survey when the verdict settles light", () => {
    linkIs("pending");
    page.survey.followLightArrivalSurvey(0.5);
    expect(requests).toEqual([]);
    settle("light");
    expect(requests).toEqual(phoneFilesAtHigh());
  });

  it("starts nothing when it settles full", () => {
    linkIs("pending");
    page.survey.followLightArrivalSurvey(0.5);
    settle("full");
    expect(requests).toEqual([]);
    expect(page.survey.lightArrivalSurveyStarted()).toBe("none");
  });

  it("stops following when the hall unmounts", () => {
    linkIs("pending");
    const stop = page.survey.followLightArrivalSurvey(0.5);
    stop();
    settle("light");
    expect(requests).toEqual([]);
  });

  it("starts at once with a verdict already light, and follows nothing", () => {
    linkIs("light");
    const listen = vi.spyOn(window, "addEventListener");
    page.survey.followLightArrivalSurvey(0.5);
    expect(requests).toHaveLength(4);
    expect(listen).not.toHaveBeenCalledWith(page.link.ARRIVAL_LINK_EVENT, expect.anything());
    listen.mockRestore();
  });
});
