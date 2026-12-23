import { beforeEach, describe, expect, it, vi } from "vitest";

// T-685: the walls' relief comes from the planner's early download when there
// is one, and is fetched once more when that download failed.

vi.mock("../hall-survey-early.js", () => ({ takeHallSurveyFile: vi.fn(() => null) }));
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", fetchMock);

const { takeHallSurveyFile } = vi.mocked(await import("../hall-survey-early.js"));
const { loadWallRelief } = await import("../hall-relief.js");
const { WALL_RELIEF_URL } = await import("../hall-survey-files.js");

beforeEach(() => {
  fetchMock.mockReset();
  takeHallSurveyFile.mockReset();
  takeHallSurveyFile.mockReturnValue(null);
});

describe("loadWallRelief", () => {
  it("reads the early download of the relief instead of fetching it", async () => {
    takeHallSurveyFile.mockImplementation((url) => (url === WALL_RELIEF_URL ? Promise.resolve(new Blob(["not a relief"])) : null));
    // These bytes are not a relief, so the parser refuses them; nothing was fetched.
    await expect(loadWallRelief()).rejects.toThrow("Grand Hall wall relief");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the relief once more when its early download failed", async () => {
    takeHallSurveyFile.mockImplementation(() => Promise.reject(new Error("offline")));
    fetchMock.mockResolvedValue({ ok: false, status: 503 } as Response);
    await expect(loadWallRelief()).rejects.toThrow("HTTP 503");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(WALL_RELIEF_URL);
  });
});
