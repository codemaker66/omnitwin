import { describe, it, expect, beforeEach, vi } from "vitest";
import Fastify from "fastify";
import type { FastifyBaseLogger } from "fastify";
import {
  emit,
  subscribe,
  __resetRegistryForTests,
} from "../../observability/event-bus.js";

// ---------------------------------------------------------------------------
// event-bus — in-process typed pub/sub
//
// Contract under test:
//   1. `emit` with no subscribers is a debug no-op.
//   2. `subscribe` registers; subsequent `emit` fires that subscriber.
//   3. Multiple subscribers fire in registration order.
//   4. One throwing subscriber does NOT skip the next one.
//   6. The unsubscribe fn stops future events reaching the subscriber.
//   7. Payloads are passed through unchanged.
// ---------------------------------------------------------------------------

function silentLogger(): FastifyBaseLogger {
  return Fastify({ logger: false }).log;
}

const accessPayload = { userId: "user-1", clerkId: null, at: "2026-01-01T00:00:00.000Z" };

beforeEach(() => {
  __resetRegistryForTests();
});

describe("event-bus", () => {
  it("emit with no subscribers is a no-op (no throw)", () => {
    expect(() => {
      emit(silentLogger(), "access.changed", accessPayload);
    }).not.toThrow();
  });

  it("fires a registered subscriber", async () => {
    const handler = vi.fn();
    subscribe("access.changed", { name: "test-subscriber", handle: handler });

    emit(silentLogger(), "access.changed", accessPayload);

    await new Promise((r) => setTimeout(r, 0));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(accessPayload);
  });

  it("fires multiple subscribers in registration order", async () => {
    const order: string[] = [];
    subscribe("access.changed", { name: "first", handle: () => { order.push("first"); } });
    subscribe("access.changed", { name: "second", handle: () => { order.push("second"); } });
    subscribe("access.changed", { name: "third", handle: () => { order.push("third"); } });

    emit(silentLogger(), "access.changed", accessPayload);
    await new Promise((r) => setTimeout(r, 0));

    expect(order).toEqual(["first", "second", "third"]);
  });

  it("a throwing subscriber does not prevent later subscribers", async () => {
    const laterHandler = vi.fn();
    subscribe("access.changed", {
      name: "crasher",
      handle: () => { throw new Error("boom"); },
    });
    subscribe("access.changed", { name: "runs-after-crash", handle: laterHandler });

    emit(silentLogger(), "access.changed", accessPayload);
    await new Promise((r) => setTimeout(r, 0));

    expect(laterHandler).toHaveBeenCalledTimes(1);
  });

  it("logs at ERROR when a subscriber throws", async () => {
    const errorSpy = vi.fn();
    const logger = { ...silentLogger(), error: errorSpy } as FastifyBaseLogger;

    subscribe("access.changed", {
      name: "crasher",
      handle: () => { throw new Error("boom"); },
    });

    emit(logger, "access.changed", accessPayload);
    await new Promise((r) => setTimeout(r, 0));

    expect(errorSpy).toHaveBeenCalled();
    const firstCallArgs = errorSpy.mock.calls[0];
    expect(firstCallArgs).toBeDefined();
    if (firstCallArgs !== undefined) {
      const ctx = firstCallArgs[0] as Record<string, unknown>;
      expect(ctx["event"]).toBe("access.changed");
      expect(ctx["subscriber"]).toBe("crasher");
    }
  });

  it("unsubscribe prevents later events reaching the handler", async () => {
    const handler = vi.fn();
    const off = subscribe("access.changed", { name: "x", handle: handler });

    emit(silentLogger(), "access.changed", accessPayload);
    await new Promise((r) => setTimeout(r, 0));
    expect(handler).toHaveBeenCalledTimes(1);

    off();

    emit(silentLogger(), "access.changed", accessPayload);
    await new Promise((r) => setTimeout(r, 0));
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
