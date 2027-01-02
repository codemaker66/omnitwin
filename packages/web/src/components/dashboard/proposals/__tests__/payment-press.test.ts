import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentWritten, RecordPayment } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import type { PaymentForm } from "../payment-format.js";
import { PAYMENT_ANSWER_MS, isHeld, onPaymentPressEnd, openedWork, pressPayment, watchPayments, type PaymentSend } from "../payment-press.js";
import { forgetProposalMemory, forgetWords, recallPaymentWork, rememberPaymentWork } from "../proposal-memory.js";

const { record, reverse, which } = vi.hoisted(() => ({ record: vi.fn(), reverse: vi.fn(), which: vi.fn() }));
vi.mock("../../../../api/payments.js", () => ({ recordProposalPayment: record, reverseProposalPayment: reverse, sayWhichPayment: which }));

// ---------------------------------------------------------------------------
// One press on a payment form. Money is written down once however often the
// press is sent, an answer that never came is never called a failure, and a
// booker who has moved on is told what became of it.
// ---------------------------------------------------------------------------

const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Ada Fraser" };
const BEN: AuthUser = { ...ADA, id: "u2", email: "ben@example.test", name: "Ben Ross" };
const PROPOSAL = { id: "p1", title: "Autumn gala" };
const FORM: PaymentForm = {
  kind: "record", direction: "received", amount: "625.00", method: "bank_transfer", paidOn: "2026-10-28", requestId: null, chosen: false, offered: [null], reference: "", note: "",
};
const BODY: RecordPayment = {
  direction: "received", amountMinor: 62_500, method: "bank_transfer", paidOn: "2026-10-28", depositRequestId: null, reference: "", note: "",
};
const SEND: PaymentSend = { kind: "record", body: BODY };
const WRITTEN: PaymentWritten = {
  payment: {
    id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", direction: "received", amountMinor: 62_500, currency: "GBP", method: "bank_transfer", paidOn: "2026-10-28",
    depositRequestId: null, reference: null, note: null, wordsRemoved: false, recordedBy: "Ada Fraser", recordedAt: "2026-10-28T12:00:00.000Z", takenBack: null,
  },
  cardPage: "none",
};
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const CHECK = new ApiError(409, "Please look at this once more. Nothing has been recorded yet.", "PAYMENT_CHECK", {
  checks: [{ kind: "long_ago", key: "long_ago:2026-01-05", paidOn: "2026-01-05" }],
});

const open = (): string => {
  const work = openedWork(FORM);
  rememberPaymentWork("u1", "p1", work);
  return work.key;
};
const press = (saidYesTo?: readonly string[]): Promise<void> => pressPayment({ person: "u1", proposal: PROPOSAL, send: SEND, saidYesTo });
const state = (): string | undefined => recallPaymentWork("u1", "p1")?.state.kind;
const notices = (): readonly string[] => useToastStore.getState().toasts.map((toast) => toast.message);

beforeEach(() => {
  record.mockReset();
  reverse.mockReset();
  which.mockReset();
  useAuthStore.getState().setUser(ADA);
});
afterEach(() => {
  vi.useRealTimers();
  forgetProposalMemory();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("a press on a payment form", () => {
  it("closes the form once it is on record, and tells the panel that shows it", async () => {
    const key = open();
    record.mockResolvedValue(WRITTEN);
    const heard: (PaymentWritten | null)[] = [];
    const stop = [watchPayments("u1", "p1"), onPaymentPressEnd("u1", "p1", (written) => { heard.push(written); })];
    await press();
    expect(record).toHaveBeenCalledExactlyOnceWith("p1", BODY, key);
    expect(recallPaymentWork("u1", "p1")).toBeNull();
    expect(heard).toEqual([WRITTEN]);
    expect(notices()).toEqual([]);
    for (const end of stop) end();
  });

  it("sends nothing more while it is on its way", async () => {
    open();
    let answer: (written: PaymentWritten) => void = () => undefined;
    record.mockReturnValue(new Promise<PaymentWritten>((resolve) => { answer = resolve; }));
    const first = press();
    const work = recallPaymentWork("u1", "p1");
    expect(work !== null && isHeld(work)).toBe(true);
    await press();
    expect(record).toHaveBeenCalledTimes(1);
    answer(WRITTEN);
    await first;
  });

  it("asks what the API asks, and sends the same press with what was said yes to", async () => {
    const key = open();
    record.mockRejectedValueOnce(CHECK).mockResolvedValue(WRITTEN);
    await press();
    expect(recallPaymentWork("u1", "p1")?.state).toMatchObject({ kind: "asked", checks: [{ kind: "long_ago" }] });
    await press(["long_ago:2026-01-05"]);
    expect(record).toHaveBeenLastCalledWith("p1", { ...BODY, confirmed: ["long_ago:2026-01-05"] }, key);
    expect(recallPaymentWork("u1", "p1")).toBeNull();
  });

  it("keeps the form and its key after a refusal, since nothing was recorded with it", async () => {
    const key = open();
    record.mockRejectedValueOnce(new ApiError(422, "The day is ahead of today.", "PAID_ON_AHEAD")).mockResolvedValue(WRITTEN);
    await press();
    expect(recallPaymentWork("u1", "p1")).toMatchObject({ key, form: FORM, state: { kind: "refused", words: "The day is ahead of today." } });
    await press();
    expect(record).toHaveBeenLastCalledWith("p1", BODY, key);
  });

  it("starts a key afresh when the old one already recorded what the form said before", async () => {
    const key = open();
    record.mockRejectedValue(new ApiError(409, "This key was used for something else.", "IDEMPOTENCY_KEY_REUSED"));
    await press();
    const work = recallPaymentWork("u1", "p1");
    expect(work?.key).not.toBe(key);
    expect(work?.state).toMatchObject({ kind: "refused", words: "An earlier press of this form went through, as the form stood then. Look at it in the list before you send this as well." });
  });

  it("leaves a newer press its key when an older one is told late that the key was used", async () => {
    vi.useFakeTimers();
    try {
      const key = open();
      let refuseTheFirst: (error: Error) => void = () => undefined;
      let answerTheSecond: (written: PaymentWritten) => void = () => undefined;
      record.mockReturnValueOnce(new Promise<PaymentWritten>((_resolve, reject) => { refuseTheFirst = reject; }))
        .mockReturnValueOnce(new Promise<PaymentWritten>((resolve) => { answerTheSecond = resolve; }));
      const first = press();
      await vi.advanceTimersByTimeAsync(PAYMENT_ANSWER_MS);
      await first;
      const second = press();
      refuseTheFirst(new ApiError(409, "This key was used for something else.", "IDEMPOTENCY_KEY_REUSED"));
      await vi.advanceTimersByTimeAsync(0);
      expect(recallPaymentWork("u1", "p1")).toMatchObject({ key, state: { kind: "going" } });
      answerTheSecond(WRITTEN);
      await second;
      expect(recallPaymentWork("u1", "p1")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a press whose answer is lost", () => {
  it("is not called a failure, and goes again under the same key", async () => {
    const key = open();
    record.mockRejectedValueOnce(LOST).mockResolvedValue(WRITTEN);
    await press();
    expect(recallPaymentWork("u1", "p1")?.state).toMatchObject({ kind: "unheard", send: SEND, words: null });
    await press();
    expect(record.mock.calls.map((call) => call[2] as string)).toEqual([key, key]);
    expect(recallPaymentWork("u1", "p1")).toBeNull();
  });

  it("stays unknown when the next answer looks at nothing, and says that answer", async () => {
    open();
    record.mockRejectedValueOnce(LOST).mockRejectedValueOnce(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    await press();
    await press();
    expect(recallPaymentWork("u1", "p1")?.state).toMatchObject({ kind: "unheard", words: "Session expired — please sign in again" });
  });

  it("stays unknown when the next press meets a colleague's in the same moment, since only that one was undone", async () => {
    const met = new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY");
    const key = open();
    record.mockRejectedValueOnce(LOST).mockRejectedValueOnce(met);
    await press();
    await press();
    expect(recallPaymentWork("u1", "p1")).toMatchObject({ key, state: { kind: "unheard", send: SEND, words: met.message } });
  });

  it("is a plain refusal when the first press meets a colleague's, since nothing had gone before", async () => {
    open();
    record.mockRejectedValue(new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY"));
    await press();
    expect(state()).toBe("refused");
  });

  it("is a plain refusal when signed out on the first press, since nothing had gone before", async () => {
    open();
    record.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    await press();
    expect(state()).toBe("refused");
  });

  it("is settled by a refusal of the second press: the first had recorded nothing", async () => {
    open();
    record.mockRejectedValueOnce(LOST).mockRejectedValueOnce(CHECK);
    await press();
    await press();
    expect(state()).toBe("asked");
  });

  it("says so after forty seconds, and closes the form when the answer comes after all", async () => {
    vi.useFakeTimers();
    open();
    let answer: (written: PaymentWritten) => void = () => undefined;
    record.mockReturnValue(new Promise<PaymentWritten>((resolve) => { answer = resolve; }));
    const pressed = press();
    await vi.advanceTimersByTimeAsync(39_999);
    expect(state()).toBe("going");
    await vi.advanceTimersByTimeAsync(1);
    await pressed;
    expect(state()).toBe("unheard");
    answer(WRITTEN);
    await vi.advanceTimersByTimeAsync(0);
    expect(recallPaymentWork("u1", "p1")).toBeNull();
  });

  it("is told once when both presses are answered", async () => {
    vi.useFakeTimers();
    open();
    const answers: ((written: PaymentWritten) => void)[] = [];
    record.mockImplementation(() => new Promise<PaymentWritten>((resolve) => { answers.push(resolve); }));
    const heard: (PaymentWritten | null)[] = [];
    const stop = onPaymentPressEnd("u1", "p1", (written) => { heard.push(written); });
    const first = press();
    await vi.advanceTimersByTimeAsync(PAYMENT_ANSWER_MS);
    await first;
    const second = press();
    for (const answer of answers) answer(WRITTEN);
    await second;
    await vi.advanceTimersByTimeAsync(0);
    expect(heard).toEqual([null, WRITTEN]);
    stop();
  });

  it("leaves a second press alone when the first is refused late", async () => {
    vi.useFakeTimers();
    open();
    const refusals: ((error: unknown) => void)[] = [];
    record.mockImplementation(() => new Promise<PaymentWritten>((_resolve, reject) => { refusals.push(reject); }));
    const first = press();
    await vi.advanceTimersByTimeAsync(PAYMENT_ANSWER_MS);
    await first;
    const second = press();
    refusals[0]?.(CHECK);
    await vi.advanceTimersByTimeAsync(0);
    expect(state()).toBe("going");
    refusals[1]?.(LOST);
    await second;
    expect(state()).toBe("unheard");
  });
});

describe("a booker who has moved on", () => {
  it("is told by a notice that names the proposal, and only there", async () => {
    open();
    record.mockResolvedValue(WRITTEN);
    await press();
    expect(notices()).toEqual(["Autumn gala: £625.00 received is on record."]);
  });

  it("is told what stopped it until they put the notice away, and finds the form as it was", async () => {
    open();
    record.mockRejectedValue(LOST);
    await press();
    expect(useToastStore.getState().toasts).toMatchObject([{ type: "error", stays: true, person: "u1",
      message: "Autumn gala: no answer came back, so nobody can tell from here whether the payment was recorded. The form is kept on the proposal, to send again." }]);
    expect(recallPaymentWork("u1", "p1")).toMatchObject({ form: FORM, unsaved: true });
  });

  it("is told of a record that was not taken back in its own words", async () => {
    rememberPaymentWork("u1", "p1", openedWork({ kind: "take back", paymentId: "x", reason: "entered_twice", note: "" }));
    reverse.mockRejectedValue(new ApiError(409, "This money has been given back.", "PAYMENT_GIVEN_BACK"));
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: { kind: "take back", paymentId: "x", body: { reason: "entered_twice", note: "" } } });
    expect(notices()).toEqual(["Autumn gala: the record was not taken back. This money has been given back."]);
  });

  it("shows nothing of it to the next person at the screen, and keeps no words of it", async () => {
    open();
    let answer: (written: PaymentWritten) => void = () => undefined;
    record.mockReturnValue(new Promise<PaymentWritten>((resolve) => { answer = resolve; }));
    const pressed = press();
    forgetWords("u1");
    useAuthStore.getState().setUser(BEN);
    answer(WRITTEN);
    await pressed;
    expect(notices()).toEqual([]);
    expect(recallPaymentWork("u1", "p1")).toBeNull();
    expect(recallPaymentWork("u2", "p1")).toBeNull();
  });
});

describe("money that went back of two payments", () => {
  const REST: PaymentForm = { ...FORM, direction: "given_back", amount: "200.00" };
  const SPLIT: PaymentSend = { kind: "record", body: { ...BODY, direction: "given_back", amountMinor: 30_000 }, rest: REST };
  const PART: PaymentWritten = { ...WRITTEN, payment: { ...WRITTEN.payment, direction: "given_back", amountMinor: 30_000 } };

  it("opens the form again for the rest once the first part is on record, as words not yet on record, under a key of its own", async () => {
    const key = open();
    record.mockResolvedValue(PART);
    const heard: (PaymentForm | null)[] = [];
    const stop = [watchPayments("u1", "p1"), onPaymentPressEnd("u1", "p1", (_written, rest) => { heard.push(rest); })];
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: SPLIT });
    expect(recallPaymentWork("u1", "p1")).toMatchObject({ form: REST, unsaved: true, state: { kind: "writing" } });
    expect(recallPaymentWork("u1", "p1")?.key).not.toBe(key);
    expect(heard).toEqual([REST]);
    for (const end of stop) end();
  });

  it("sends the rest with what was said of the first part, and as other money than that part, which can be as much on the same day", async () => {
    open();
    record.mockResolvedValue(PART);
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: SPLIT, saidYesTo: ["long_ago:2026-01-05"] });
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: { kind: "record", body: SPLIT.body } });
    expect(record.mock.calls.map(([, body]: readonly unknown[]) => body)).toEqual([
      { ...SPLIT.body, confirmed: ["long_ago:2026-01-05"] }, { ...SPLIT.body, confirmed: ["long_ago:2026-01-05", `same_again:${PART.payment.id}`] },
    ]);
  });

  it("tells a booker who has moved on that the rest is still to be recorded, until they put the notice away", async () => {
    open();
    record.mockResolvedValue(PART);
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: SPLIT });
    expect(notices()).toEqual(["Autumn gala: £300.00 given back is on record. The other £200.00 is still to be recorded."]);
    expect(useToastStore.getState().toasts[0]).toMatchObject({ type: "error" });
  });

  it("opens nothing for the rest while the first part is not on record, and sends the same again after a lost answer", async () => {
    open();
    record.mockRejectedValueOnce(LOST).mockResolvedValue(PART);
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: SPLIT });
    const work = recallPaymentWork("u1", "p1");
    expect(work?.form).toEqual(FORM);
    if (work?.state.kind !== "unheard") throw new Error("unheard");
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: work.state.send });
    expect(record.mock.calls[1]).toEqual(record.mock.calls[0]);
    expect(recallPaymentWork("u1", "p1")?.form).toEqual(REST);
  });
});

describe("saying which payment it was", () => {
  const SAY: PaymentSend = { kind: "which", paymentId: "pay1", body: { returnOf: { kind: "card", id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11" } } };
  const openWhich = (): string => {
    const work = openedWork({ kind: "which", paymentId: "pay1", of: null });
    rememberPaymentWork("u1", "p1", work);
    return work.key;
  };

  it("goes under the form's own key, and is told in its own words where it did not go through", async () => {
    const key = openWhich();
    which.mockRejectedValueOnce(new ApiError(409, "That payment no longer stands as it did on this page.", "PAYMENT_CHANGED")).mockRejectedValueOnce(LOST).mockResolvedValue(WRITTEN);
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: SAY });
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: SAY });
    expect(notices()).toEqual([
      "Autumn gala: which payment it was is not recorded. That payment no longer stands as it did on this page.",
      "Autumn gala: no answer came back, so nobody can tell from here whether it is on record which payment it was. The form is kept on the proposal, to send again.",
    ]);
    await pressPayment({ person: "u1", proposal: PROPOSAL, send: SAY });
    expect(which.mock.calls).toEqual([0, 1, 2].map(() => ["p1", "pay1", { returnOf: { kind: "card", id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11" } }, key]));
    expect(recallPaymentWork("u1", "p1")).toBeNull();
  });
});
