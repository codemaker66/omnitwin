import { describe, it, expect } from "vitest";
import {
  ACTIVE_WINDOW_MS,
  STALE_WINDOW_MS,
} from "../../services/review-sessions.js";

describe("review-sessions constants", () => {
  it("ACTIVE_WINDOW_MS is 30s (matches client heartbeat cadence)", () => {
    expect(ACTIVE_WINDOW_MS).toBe(30_000);
  });

  it("STALE_WINDOW_MS is longer than ACTIVE (so cleanup doesn't evict active rows)", () => {
    expect(STALE_WINDOW_MS).toBeGreaterThan(ACTIVE_WINDOW_MS);
  });
});
