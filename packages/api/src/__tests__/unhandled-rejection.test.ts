import { describe, expect, it, vi } from "vitest";
import { withOneCapturePath } from "../observability/sentry.js";
import { unhandledRejectionHandler } from "../observability/unhandled-rejection.js";

// A promise rejection nobody catches is logged and reported, every time, and
// the API goes on: nothing here may end the process, or lead to its end.

describe("a promise rejection nobody catches", () => {
  it("is logged and reported once, whatever was thrown", () => {
    for (const reason of [new Error("a background step failed"), "a string", undefined, Symbol("odd")]) {
      const log = vi.fn();
      const report = vi.fn();
      const handle = unhandledRejectionHandler({ log, report });
      expect(() => { handle(reason); }).not.toThrow();
      expect(log.mock.calls).toEqual([[{ event: "api.unhandled_rejection", err: reason }, "a promise was rejected and nothing caught it"]]);
      expect(report.mock.calls).toEqual([[reason, { "api.failure": "unhandled_rejection" }]]);
    }
  });

  it("stops nothing, however many come in a row, and says each of them", () => {
    const exit = vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("the process was ended"); });
    const kill = vi.spyOn(process, "kill").mockImplementation(() => { throw new Error("the process was ended"); });
    try {
      const log = vi.fn();
      const report = vi.fn();
      const handle = unhandledRejectionHandler({ log, report });
      for (let n = 0; n < 200; n += 1) handle(new Error(`press ${String(n)}`));
      expect([log.mock.calls.length, report.mock.calls.length]).toEqual([200, 200]);
      expect(exit).not.toHaveBeenCalled();
      expect(kill).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
      kill.mockRestore();
    }
  });

  it("never throws, and still reports, when the log fails", () => {
    const report = vi.fn();
    const handle = unhandledRejectionHandler({ log: () => { throw new Error("the log is gone"); }, report });
    expect(() => { handle(new Error("x")); }).not.toThrow();
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("is left to this rule by the monitoring library, which otherwise answers it in its own way", () => {
    const named = (name: string) => ({ name });
    const kept = withOneCapturePath(() => named("Fastify"))([named("Http"), named("OnUnhandledRejection"), named("OnUncaughtException"), named("Fastify")]);
    expect(kept.map((integration) => integration.name)).toEqual(["Http", "OnUncaughtException", "Fastify"]);
  });
});
