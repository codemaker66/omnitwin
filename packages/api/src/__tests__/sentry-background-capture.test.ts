import { describe, expect, it, vi } from "vitest";
import { captureBackgroundError, initSentry } from "../observability/sentry.js";

// ---------------------------------------------------------------------------
// A report to error monitoring never changes what its caller does. The SDK
// builds the event synchronously inside captureException and throws for a
// value it cannot read (a symbol, an error whose message or stack getter
// throws). A route that reports from its catch would then answer 500 for a
// write that stood, and a background pass would leave a rejection nobody
// catches. The SDK stands in here, started as initSentry starts it, with a
// capture that can be made to throw. No network, no database.
// ---------------------------------------------------------------------------

const sdk = vi.hoisted(() => ({
  captureException: vi.fn<(error: unknown, hint: { readonly tags: Readonly<Record<string, string>> }) => string>(() => "test-only-event"),
}));
vi.mock("@sentry/node", () => ({
  init: () => undefined,
  fastifyIntegration: () => ({ name: "Fastify" }),
  captureException: sdk.captureException,
}));

describe("captureBackgroundError, with the monitoring library started", () => {
  it("hands the error and its tags to the monitoring library", async () => {
    await initSentry({ SENTRY_DSN: "http://public@127.0.0.1:9/1", NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: 0 });
    sdk.captureException.mockClear();
    const error = new Error("TEST ONLY: a failure");

    captureBackgroundError(error, { "email.event": "email.render_failed", "email.key": "test-only-key" });

    expect(sdk.captureException.mock.calls).toEqual([[error, { tags: { "email.event": "email.render_failed", "email.key": "test-only-key" } }]]);
  });

  it("returns, and throws nothing, when the monitoring library throws while building the report", async () => {
    await initSentry({ SENTRY_DSN: "http://public@127.0.0.1:9/1", NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: 0 });
    sdk.captureException.mockClear();
    sdk.captureException.mockImplementationOnce(() => { throw new TypeError("TEST ONLY: Cannot convert a Symbol value to a string"); });

    expect(() => { captureBackgroundError(Symbol("TEST ONLY"), { "email.event": "email.render_failed" }); }).not.toThrow();
    expect(sdk.captureException).toHaveBeenCalledTimes(1);
  });
});
