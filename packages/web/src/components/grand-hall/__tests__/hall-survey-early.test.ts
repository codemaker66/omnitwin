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
    void startHallSurveyFiles(["/a", "/b"]);
    void startHallSurveyFiles(["/a"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith("/a", { credentials: "same-origin", priority: "low" });
  });

  it("gives a file once, to whoever takes it first", async () => {
    void startHallSurveyFiles(["/a"]);
    const taken = takeHallSurveyFile("/a");
    expect(await taken?.then((blob) => blob.text())).toBe("/a");
    expect(takeHallSurveyFile("/a")).toBeNull();
  });

  it("has nothing for a file it never started, and does not start it once the hall has had to fetch it itself", () => {
    expect(takeHallSurveyFile("/never")).toBeNull();
    void startHallSurveyFiles(["/never", "/b"]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/b"]);
  });

  it("does not start again a file the hall has already taken in this page", () => {
    void startHallSurveyFiles(["/relief"]);
    expect(takeHallSurveyFile("/relief")).not.toBeNull();
    void startHallSurveyFiles(["/relief"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(takeHallSurveyFile("/relief")).toBeNull();
  });

  it("drops a failed download rather than holding it, so it can start again", async () => {
    fetchMock.mockResolvedValueOnce(fileResponse("", 404)).mockResolvedValueOnce(fileResponse("", 404));
    void startHallSurveyFiles(["/missing"]);
    await settle();
    void startHallSurveyFiles(["/missing"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await settle();
    expect(takeHallSurveyFile("/missing")).toBeNull();
  });

  it("passes a failure to a reader who took the file before it failed", async () => {
    fetchMock.mockResolvedValueOnce(fileResponse("", 404));
    void startHallSurveyFiles(["/missing"]);
    await expect(takeHallSurveyFile("/missing")).rejects.toThrow("HTTP 404");
  });

  // T-1080: the curtain's film waits for them, as the site's host hands out in turns whatever is wanted.
  it("says when the last of them has come or failed, whoever has taken it meanwhile and however often it is started", async () => {
    let arrive: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation((url) => (url === "/walls"
      ? new Promise((resolve) => { arrive = resolve; })
      : Promise.resolve(fileResponse(url, url === "/missing" ? 404 : 200))));
    const first = vi.fn();
    const again = vi.fn();
    void startHallSurveyFiles(["/dome", "/missing", "/walls"]).then(first);
    expect(takeHallSurveyFile("/walls")).not.toBeNull();
    void startHallSurveyFiles(["/dome", "/walls"]).then(again);
    await settle();
    expect(first).not.toHaveBeenCalled();
    expect(again).not.toHaveBeenCalled();
    arrive(fileResponse("/walls"));
    await settle();
    expect(first).toHaveBeenCalledExactlyOnceWith(true);
    expect(again).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("does not speak for a file that the hall has had to fetch itself", async () => {
    expect(takeHallSurveyFile("/walls")).toBeNull();
    expect(await startHallSurveyFiles(["/dome", "/walls"])).toBe(false);
  });

  it("lets go of a file nobody takes, a minute after it arrived", async () => {
    vi.useFakeTimers();
    void startHallSurveyFiles(["/kept", "/released"]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(HALL_SURVEY_EARLY_HOLD_MS - 1);
    expect(takeHallSurveyFile("/kept")).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(takeHallSurveyFile("/released")).toBeNull();
  });
});
