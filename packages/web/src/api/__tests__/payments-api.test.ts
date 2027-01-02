import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentWritten, RecordPayment } from "@omnitwin/types";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { recordProposalPayment, reverseProposalPayment, sayWhichPayment } from "../payments.js";

// ---------------------------------------------------------------------------
// Where each press about a payment goes. Two of them have the record's id in
// their address and differ in its last word alone: one says which payment the
// money was of, the other takes the record back.
// ---------------------------------------------------------------------------

const [PROPOSAL, PAYMENT, CAME, KEY] = ["a1", "a2", "a3", "a4"].map((end) => `00000000-0000-4000-8000-0000000000${end}`) as [string, string, string, string];
const GIVEN = { direction: "given_back", amountMinor: 20_000, method: "bank_transfer", paidOn: "2026-12-04", depositRequestId: null, reference: null, note: null } satisfies RecordPayment;
const WRITTEN: PaymentWritten = {
  payment: { ...GIVEN, id: PAYMENT, currency: "GBP", wordsRemoved: false, recordedBy: "A Colleague", recordedAt: "2026-12-04T10:00:00.000Z", takenBack: null }, cardPage: "none",
};

const fetchMock = vi.fn<typeof fetch>();
const sent = (): readonly unknown[] => fetchMock.mock.calls.map(([url, init]) => [
  init?.method, new URL(typeof url === "string" ? url : url instanceof URL ? url.href : url.url, "https://api.example.test").pathname.replace(/^.*(?=\/proposals\/)/u, ""),
  new Headers(init?.headers).get("idempotency-key"), JSON.parse(typeof init?.body === "string" ? init.body : "null") as unknown,
]);

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: WRITTEN }), { status: 201 })));
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("a press about a payment", () => {
  it("goes to the payments of its proposal, or to what is done with one of them, each with its own key", async () => {
    const which = { returnOf: { kind: "recorded", id: CAME } } as const, wrong = { reason: "wrong_booking", note: null } as const;
    expect((await recordProposalPayment(PROPOSAL, GIVEN, KEY)).payment.id).toBe(PAYMENT);
    await sayWhichPayment(PROPOSAL, PAYMENT, which, KEY);
    await reverseProposalPayment(PROPOSAL, PAYMENT, wrong, KEY);
    expect(sent()).toEqual([
      ["POST", `/proposals/${PROPOSAL}/payments`, KEY, GIVEN],
      ["POST", `/proposals/${PROPOSAL}/payments/${PAYMENT}/which`, KEY, which],
      ["POST", `/proposals/${PROPOSAL}/payments/${PAYMENT}/reversal`, KEY, wrong],
    ]);
  });
});
