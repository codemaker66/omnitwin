import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// T-685: the planner starts the Grand Hall's first files as its route matches,
// in exactly the size the hall will choose, and the hall takes each by its URL.

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", fetchMock);

const { earlyHallPhotoQuality, hallFinish } = await import("../hall-device-finish.js");
const { hallSurveyStartFiles, hallSurveyUrl, WALL_RELIEF_URL } = await import("../hall-survey-files.js");
const { HALL_SURVEY_EARLY_HOLD_MS, resetHallSurveyEarlyForTests, startHallSurveyFiles, takeHallSurveyFile } =
  await import("../hall-survey-early.js");

function fileResponse(body: string, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, blob: () => Promise.resolve(new Blob([body])) } as Response;
}

const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation((url) => Promise.resolve(fileResponse(url)));
  resetHallSurveyEarlyForTests();
});

afterEach(() => { vi.useRealTimers(); });

describe("earlyHallPhotoQuality", () => {
  const webgpu = { api: "webgpu", adapter: { vendor: "nvidia", architecture: "ada", description: "", fallback: false } } as const;

  it("gives a phone the half-size set whatever draws it, as both of the hall's own answers for a phone do", () => {
    for (const reading of [null, { api: "webgl2" } as const, { api: "unknown" } as const, webgpu]) {
      expect(earlyHallPhotoQuality("phone", reading)).toBe(0.5);
    }
    expect(hallFinish("phone", false).photoQuality).toBe(0.5);
    expect(hallFinish("phone", true).photoQuality).toBe(0.5);
  });

  it("gives a computer or tablet drawing through WebGPU exactly what the hall will", () => {
    expect(earlyHallPhotoQuality("desktop", webgpu)).toBe(hallFinish("desktop", false).photoQuality);
    expect(earlyHallPhotoQuality("tablet", webgpu)).toBe(hallFinish("tablet", false).photoQuality);
    expect(earlyHallPhotoQuality("desktop", webgpu)).toBe(1);
  });

  it("knows nothing yet for a computer on WebGL2, or before its adapter answers", () => {
    expect(earlyHallPhotoQuality("desktop", { api: "webgl2" })).toBeNull();
    expect(earlyHallPhotoQuality("desktop", { api: "unknown" })).toBeNull();
    expect(earlyHallPhotoQuality("tablet", null)).toBeNull();
  });
});

describe("hallSurveyStartFiles", () => {
  it("names the half-size photographs and the walls' relief for a phone", () => {
    expect(hallSurveyStartFiles(0.5)).toEqual([
      hallSurveyUrl("walls-2048.webp"), hallSurveyUrl("ceiling-1536.webp"), hallSurveyUrl("dome-2048.webp"), WALL_RELIEF_URL,
    ]);
    expect(WALL_RELIEF_URL).toBe(hallSurveyUrl("walls-relief.bin"));
  });

  it("names the full-size photographs for a computer", () => {
    expect(hallSurveyStartFiles(1)).toEqual([
      hallSurveyUrl("walls-4096.webp"), hallSurveyUrl("ceiling-3072.webp"), hallSurveyUrl("dome-4096.webp"), WALL_RELIEF_URL,
    ]);
  });
});

describe("the early files", () => {
  it("fetches each file once, at low priority with same-origin credentials, however often it is started", () => {
    startHallSurveyFiles(["/a", "/b"]);
    startHallSurveyFiles(["/a"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith("/a", { credentials: "same-origin", priority: "low" });
  });

  it("counts the files it starts", () => {
    expect(startHallSurveyFiles(["/a", "/b"])).toBe(2);
    expect(startHallSurveyFiles(["/a", "/c"])).toBe(1);
  });

  it("does not start a file the hall has already fetched for itself (T-875: a start that waited on the link verdict)", () => {
    expect(takeHallSurveyFile("/walls")).toBeNull();
    expect(startHallSurveyFiles(["/walls", "/dome"])).toBe(1);
    expect(fetchMock.mock.calls).toEqual([["/dome", { credentials: "same-origin", priority: "low" }]]);
  });

  it("starts at the priority it is given, in the order given (T-875's light arrival, at High)", () => {
    startHallSurveyFiles(["/relief", "/walls"], { priority: "high" });
    expect(fetchMock.mock.calls).toEqual([
      ["/relief", { credentials: "same-origin", priority: "high" }],
      ["/walls", { credentials: "same-origin", priority: "high" }],
    ]);
  });

  it("gives a file once, to whoever takes it first", async () => {
    startHallSurveyFiles(["/a"]);
    const taken = takeHallSurveyFile("/a");
    expect(await taken?.then((blob) => blob.text())).toBe("/a");
    expect(takeHallSurveyFile("/a")).toBeNull();
  });

  it("has nothing for a file it never started", () => {
    expect(takeHallSurveyFile("/never")).toBeNull();
  });

  it("does not start again a file the hall has already taken in this page", () => {
    startHallSurveyFiles(["/relief"]);
    expect(takeHallSurveyFile("/relief")).not.toBeNull();
    startHallSurveyFiles(["/relief"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(takeHallSurveyFile("/relief")).toBeNull();
  });

  it("drops a failed download rather than holding it, so it can start again", async () => {
    fetchMock.mockResolvedValueOnce(fileResponse("", 404));
    startHallSurveyFiles(["/missing"]);
    await settle();
    expect(takeHallSurveyFile("/missing")).toBeNull();
    startHallSurveyFiles(["/missing"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("passes a failure to a reader who took the file before it failed", async () => {
    fetchMock.mockResolvedValueOnce(fileResponse("", 404));
    startHallSurveyFiles(["/missing"]);
    await expect(takeHallSurveyFile("/missing")).rejects.toThrow("HTTP 404");
  });

  it("lets go of a file nobody takes, a minute after it arrived", async () => {
    vi.useFakeTimers();
    startHallSurveyFiles(["/kept", "/released"]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(HALL_SURVEY_EARLY_HOLD_MS - 1);
    expect(takeHallSurveyFile("/kept")).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(takeHallSurveyFile("/released")).toBeNull();
  });
});
