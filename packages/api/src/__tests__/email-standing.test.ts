import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SentEmail } from "@omnitwin/types";
import { emailStanding, NOT_BEGUN, waitedFor, type EmailRecord } from "../services/email-standing.js";

// ---------------------------------------------------------------------------
// What the desk says of an email that goes once, from its email_sends row:
// never more than the row knows, and "again" only where that cannot make two.
// ---------------------------------------------------------------------------

const AT = new Date("2026-12-26T10:15:00.000Z");
const row = (of: Partial<EmailRecord>): EmailRecord => ({ status: "pending", lastError: null, sentAt: null, updatedAt: AT, quiet: false, known: true, ...of });
const said = (of: Partial<SentEmail>): SentEmail => ({ state: "not_sent", sentAt: null, why: null, canSendAgain: false, ...of });

describe("emailStanding", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each<[string, Partial<EmailRecord>, SentEmail]>([
    ["taken by the service", { status: "sent", sentAt: AT }, said({ state: "sent", sentAt: AT.toISOString() })],
    ["taken, and later complained of", { status: "complained", sentAt: AT }, said({ state: "sent", sentAt: AT.toISOString() })],
    ["being tried now", {}, said({ state: "going" })],
    ["never answered for", { lastError: "The provider did not answer within 10000 ms" }, said({ state: "unknown", canSendAgain: true })],
    ["left behind by a process that stopped", { quiet: true }, said({ state: "unknown", canSendAgain: true })],
    ["left behind longer than the service remembers its key", { quiet: true, known: false }, said({ state: "unknown" })],
    ["refused for its address", { status: "failed", lastError: "422 validation_error: Invalid `to` field." }, said({ why: "address_refused", canSendAgain: true })],
    ["refused for another field", { status: "failed", lastError: "422 validation_error: Invalid `subject` field." }, said({ canSendAgain: true })],
    ["put off by the day's quota", { status: "failed", lastError: "429 daily_quota_exceeded: Quota reached" }, said({ why: "service_busy", canSendAgain: true })],
    ["refused with this deployment's key", { status: "failed", lastError: "401 invalid_api_key: Unknown key" }, said({ why: "not_set_up", canSendAgain: true })],
    ["refused with this deployment's own address", { status: "failed", lastError: "422 invalid_from_address: Invalid `from` field." }, said({ why: "not_set_up", canSendAgain: true })],
    ["never prepared", { status: "failed", lastError: "The email could not be prepared" }, said({ canSendAgain: true })],
    ["written down before anybody began to send it", { status: "failed", lastError: NOT_BEGUN }, said({ state: "going" })],
    ["written down, and nobody began to send it", { status: "failed", lastError: NOT_BEGUN, quiet: true }, said({ canSendAgain: true })],
    ["returned by the address it went to", { status: "bounced", sentAt: AT }, said({ why: "address_refused" })],
    ["held back by a limit", { status: "suppressed" }, said({})],
  ])("says of one %s what its row knows", (_what, record, expected) => {
    expect(emailStanding(row(record), false)).toEqual(expected);
  });

  it("says of one with no row that it is on its way only while it was just asked for", () => {
    expect(emailStanding(undefined, true)).toEqual(said({ state: "going" }));
    expect(emailStanding(undefined, false)).toEqual(said({ canSendAgain: true }));
  });

  it("offers one that nothing was set up to send again once something is", () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect(emailStanding(row({ status: "dev_mode" }), false)).toEqual(said({ why: "not_set_up" }));
    vi.stubEnv("RESEND_API_KEY", "re_test_only_not_a_key");
    expect(emailStanding(row({ status: "dev_mode" }), false)).toEqual(said({ why: "not_set_up", canSendAgain: true }));
  });
});

describe("waitedFor", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("waits for the work, and no longer than it was given", async () => {
    await waitedFor(5_000, Promise.resolve());
    expect(vi.getTimerCount()).toBe(0);
    let answered = false;
    const waiting = waitedFor(5_000, new Promise<void>(() => undefined)).then(() => { answered = true; });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(answered).toBe(true);
  });

  it("passes on a failure of the work that it was there to see", async () => {
    await expect(waitedFor(5_000, Promise.reject(new Error("TEST ONLY")))).rejects.toThrow("TEST ONLY");
    expect(vi.getTimerCount()).toBe(0);
  });
});
