import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../client.js";
import { countEnquiryStages, countPaths } from "../enquiries.js";

afterEach(() => { vi.restoreAllMocks(); });

const refused = (status: number): ApiError => new ApiError(status, "Invalid ID", "VALIDATION_ERROR");

describe("the counts of the Enquiries desk", () => {
  it("are one question, asked ahead by the same address, and a stage that nobody stands at is none", async () => {
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(Response.json({
      data: { all: 9, byState: { submitted: 4, approved: 3, archived: 2 }, longestWaiting: null },
    })));
    expect(await countEnquiryStages()).toEqual({
      all: 9, byState: { submitted: 4, under_review: 0, approved: 3, rejected: 0, withdrawn: 0 }, longestWaiting: null,
    });
    const asked = fetched.mock.calls.map(([one]) => new URL(one instanceof Request ? one.url : one, window.location.href).pathname);
    expect(asked).toEqual(["/enquiries/counts"]);
    expect(countPaths()).toEqual(["/enquiries/counts"]);
  });

  it.each([400, 404])("are read from the lists where the API is from before that question (%i)", async (status) => {
    vi.spyOn(api, "get").mockRejectedValue(refused(status));
    const lists = vi.spyOn(api, "getEnvelope").mockImplementation((path: string) => Promise.resolve({
      rows: [], total: path.includes("status=submitted") ? 4 : path.includes("status=") ? 1 : 9, limit: 1, offset: 0, order: null,
    }));
    expect(await countEnquiryStages()).toEqual({
      all: 9, byState: { submitted: 4, under_review: 1, approved: 1, rejected: 1, withdrawn: 1 }, longestWaiting: null,
    });
    expect(lists).toHaveBeenCalledTimes(6);
  });

  it.each([401, 500, 0])("are not asked for six times over where the API could not answer (%i)", async (status) => {
    vi.spyOn(api, "get").mockRejectedValue(refused(status));
    const lists = vi.spyOn(api, "getEnvelope");
    await expect(countEnquiryStages()).rejects.toMatchObject({ status });
    expect(lists).not.toHaveBeenCalled();
  });
});
