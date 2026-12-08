import { afterEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({ captureWarning: vi.fn((_message: string, _tags: Readonly<Record<string, string>>) => Promise.resolve()) }));
vi.mock("../sentry.js", () => sentry);

const { reportFailure, resetFailureReportsForTests } = await import("../failure-reports.js");

afterEach(() => {
  resetFailureReportsForTests();
  sentry.captureWarning.mockClear();
});

describe("failure reports", () => {
  it("sends each kind once per page, as a warning with its tags", () => {
    reportFailure("device-lost", { surface: "planner", backend: "webgpu", detail: "The graphics device was destroyed" });
    reportFailure("device-lost", { surface: "planner", backend: "webgpu", detail: "again" });
    reportFailure("save-failed", { status: 409 });

    expect(sentry.captureWarning).toHaveBeenCalledTimes(2);
    expect(sentry.captureWarning).toHaveBeenNthCalledWith(1, "Venviewer failure: device-lost",
      { failure: "device-lost", surface: "planner", backend: "webgpu", detail: "The graphics device was destroyed" });
    expect(sentry.captureWarning).toHaveBeenNthCalledWith(2, "Venviewer failure: save-failed", { failure: "save-failed", status: "409" });
  });

  it("leaves out tags it was not given, and keeps each to Sentry's 200 characters", () => {
    reportFailure("gpu-error", { surface: "walk", detail: "x".repeat(500), backend: undefined });
    const [, tags] = sentry.captureWarning.mock.calls[0] ?? [];
    expect(tags).toEqual({ failure: "gpu-error", surface: "walk", detail: "x".repeat(200) });
  });

  it("sends a kind that is told apart once per page for each, and sends nothing of what tells them apart", () => {
    const counter = "/rooms/saloon/survey-2026-07-11/thing-counter.webp?r=3";
    const piano = "/rooms/saloon/survey-2026-07-11/thing-piano.webp?r=3";
    reportFailure("survey-file-refused", { file: "thing-counter.webp", reason: "size", found: 6, listed: 5 }, counter);
    // The same file again, whatever it is refused for this time.
    reportFailure("survey-file-refused", { file: "thing-counter.webp", reason: "hash" }, counter);
    reportFailure("survey-file-refused", { file: "thing-piano.webp", reason: "hash" }, piano);
    // A kind that is not told apart is counted as before, whatever the other has sent.
    reportFailure("save-failed", { status: 500 });
    reportFailure("save-failed", { status: 502 });

    expect(sentry.captureWarning.mock.calls).toEqual([
      ["Venviewer failure: survey-file-refused", { failure: "survey-file-refused", file: "thing-counter.webp", reason: "size", found: "6", listed: "5" }],
      ["Venviewer failure: survey-file-refused", { failure: "survey-file-refused", file: "thing-piano.webp", reason: "hash" }],
      ["Venviewer failure: save-failed", { failure: "save-failed", status: "500" }],
    ]);
  });

  it("never throws into the failure it reports, whatever Sentry does", async () => {
    sentry.captureWarning.mockImplementationOnce(() => Promise.reject(new Error("offline")));
    expect(() => { reportFailure("renderer-failed"); }).not.toThrow();
    await Promise.resolve();
  });
});
