import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentWritten, RecordPayment } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import type { PaymentForm } from "../payment-format.js";
import { PAYMENT_ANSWER_MS, isHeld, onPaymentPressEnd, openedWork, pressPayment, watchPayments, type PaymentSend } from "../payment-press.js";
import { forgetProposalMemory, forgetWords, recallPaymentWork, rememberPaymentWork } from "../proposal-memory.js";

const { record, reverse } = vi.hoisted(() => ({ record: vi.fn(), reverse: vi.fn() }));
vi.mock("../../../../api/payments.js", () => ({ recordProposalPayment: record, reverseProposalPayment: reverse }));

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

  it("is told in red, until they put it away, when the client's card page can still take a payment or has just taken one", async () => {
    for (const cardPage of ["open", "paid"] as const) {
      useToastStore.setState({ toasts: [] });
      open();
      record.mockResolvedValue({ ...WRITTEN, cardPage });
      await press();
      expect(useToastStore.getState().toasts.map(({ type, stays }) => [type, stays]), cardPage).toEqual([["error", true]]);
    }
    useToastStore.setState({ toasts: [] });
    open();
    record.mockResolvedValue({ ...WRITTEN, cardPage: "closed" });
    await press();
    expect(useToastStore.getState().toasts.map(({ type, stays }) => [type, stays])).toEqual([["success", undefined]]);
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
