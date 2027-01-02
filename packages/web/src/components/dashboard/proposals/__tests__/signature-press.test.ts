import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProposalAgreement, RecordSignature, SignatureWritten } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import type { SignatureForm } from "../agreement-format.js";
import { forgetProposalMemory, forgetWords, proposalsWithWords, recallSignatureWork, rememberSignatureWork } from "../proposal-memory.js";
import {
  SIGNATURE_ANSWER_MS, isSignatureHeld, onSignaturePressEnd, openedSignature, pressSignature, watchSignatures, type SignatureSend,
} from "../signature-press.js";

const { record, withdraw } = vi.hoisted(() => ({ record: vi.fn(), withdraw: vi.fn() }));
vi.mock("../../../../api/agreements.js", () => ({ recordProposalSignature: record, withdrawProposalSignature: withdraw }));

// ---------------------------------------------------------------------------
// One press on a signature's form. It is written down once however often the
// press is sent, an answer that never came is never called a failure, and a
// booker who has moved on is told what became of it.
// ---------------------------------------------------------------------------

const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1", name: "Ada Fraser" };
const PROPOSAL = { id: "p1", title: "Autumn gala" };
const FORM: SignatureForm = { kind: "record", onVersion: 1, signerName: "Ada Client", how: "paper", signedOn: "2026-12-26", note: "" };
const BODY: RecordSignature = { contractVersion: 1, documentHash: "c".repeat(64), signerName: "Ada Client", how: "paper", signedOn: "2026-12-26", note: "" };
const SEND: SignatureSend = { kind: "record", body: BODY };
const VIEW: ProposalAgreement = { today: "2026-12-26", agreement: null, toRecord: null, venueTerms: null, recorded: [] };
const WRITTEN: SignatureWritten = {
  signature: {
    id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", contractVersion: 1, signerName: "Ada Client", how: "paper", signedOn: "2026-12-26", note: null, noteRemoved: false,
    recordedBy: "Ada Fraser", recordedAt: "2026-12-26T12:00:00.000Z", takenBack: null,
  },
  view: VIEW,
};
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
/** As an API from before these routes answers them. */
const NO_SUCH_ROUTE = new ApiError(404, "Route POST /proposals/p1/contract/signature not found.", "NOT_FOUND");
const UPDATING = "Venviewer is being updated and cannot do this just yet. Try again in a few minutes.";
const PROPOSAL_GONE = new ApiError(404, "Proposal not found", "PROPOSAL_NOT_FOUND");
const SIGNATURE_GONE = new ApiError(404, "Signature not found", "SIGNATURE_NOT_FOUND");
const SIGNED_ALREADY = new ApiError(409, "Ada Client signed this on the client's link on 26 December 2026. Nothing more was recorded.", "SIGNATURE_ON_RECORD");

const open = (): string => {
  const work = openedSignature(FORM);
  rememberSignatureWork("u1", "p1", work);
  return work.key;
};
const press = (): Promise<void> => pressSignature({ person: "u1", proposal: PROPOSAL, send: SEND });
const openTakeBack = (): void => { rememberSignatureWork("u1", "p1", openedSignature({ kind: "take back", signatureId: "x", reason: "wrong_day", note: "" })); };
const pressTakeBack = (): Promise<void> =>
  pressSignature({ person: "u1", proposal: PROPOSAL, send: { kind: "take back", signatureId: "x", body: { reason: "wrong_day", note: "" } } });
const state = (): string | undefined => recallSignatureWork("u1", "p1")?.state.kind;
const notices = (): readonly string[] => useToastStore.getState().toasts.map((toast) => toast.message);

beforeEach(() => {
  record.mockReset();
  withdraw.mockReset();
  useAuthStore.getState().setUser(ADA);
});
afterEach(() => {
  vi.useRealTimers();
  forgetProposalMemory();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("a press on a signature's form", () => {
  it("closes the form once it is on record, and tells the panel that shows it, with no notice beside", async () => {
    const key = open();
    record.mockResolvedValue(WRITTEN);
    const heard: (SignatureWritten | null)[] = [];
    const stop = [watchSignatures("u1", "p1"), onSignaturePressEnd("u1", "p1", (written) => { heard.push(written); })];
    await press();
    expect(record).toHaveBeenCalledExactlyOnceWith("p1", BODY, key);
    expect(recallSignatureWork("u1", "p1")).toBeNull();
    expect(heard).toEqual([WRITTEN]);
    expect(notices()).toEqual([]);
    for (const end of stop) end();
  });

  it("sends nothing more while it is on its way, and holds the words", async () => {
    open();
    let answer: (written: SignatureWritten) => void = () => undefined;
    record.mockReturnValue(new Promise<SignatureWritten>((resolve) => { answer = resolve; }));
    const first = press();
    const work = recallSignatureWork("u1", "p1");
    expect(work !== null && isSignatureHeld(work)).toBe(true);
    expect(proposalsWithWords("u1")).toBe(1);
    await press();
    expect(record).toHaveBeenCalledTimes(1);
    answer(WRITTEN);
    await first;
    expect(proposalsWithWords("u1")).toBe(0);
  });

  it("keeps the form and its key after a refusal, since nothing was recorded with it", async () => {
    const key = open();
    record.mockRejectedValueOnce(SIGNED_ALREADY).mockResolvedValue(WRITTEN);
    await press();
    expect(recallSignatureWork("u1", "p1")).toMatchObject({ key, form: FORM, state: { kind: "refused", words: SIGNED_ALREADY.message } });
    await press();
    expect(record).toHaveBeenLastCalledWith("p1", BODY, key);
  });

  it("says that waiting helps when the API has no such route yet, and keeps the form", async () => {
    const key = open();
    record.mockRejectedValueOnce(NO_SUCH_ROUTE).mockResolvedValue(WRITTEN);
    await press();
    expect(recallSignatureWork("u1", "p1")).toMatchObject({
      key, form: FORM, state: { kind: "refused", words: `Nothing has changed, and what you wrote is still here. ${UPDATING}` },
    });
    await press();
    expect(record).toHaveBeenLastCalledWith("p1", BODY, key);
  });

  it("says that nothing was recorded when it is the proposal that is gone, and keeps the form", async () => {
    const key = open();
    record.mockRejectedValue(PROPOSAL_GONE);
    await press();
    expect(recallSignatureWork("u1", "p1")).toMatchObject({
      key, form: FORM, state: { kind: "refused", words: "This proposal is not there any more, so nothing was recorded. What you wrote is still here to copy." },
    });
  });

  it.each([
    { gone: "the proposal", error: PROPOSAL_GONE,
      words: "This proposal is not there any more, so nothing was taken back. What you wrote is still here to copy." },
    { gone: "the signature", error: SIGNATURE_GONE,
      words: "That signature is not on this proposal any more, so nothing was taken back. Reload the proposal to see what is on record." },
  ])("says that nothing was taken back when it is $gone that is gone", async ({ error, words }) => {
    openTakeBack();
    withdraw.mockRejectedValue(error);
    await pressTakeBack();
    expect(recallSignatureWork("u1", "p1")?.state).toMatchObject({ kind: "refused", words });
  });

  it("starts a key afresh when the old one already recorded what the form said before", async () => {
    const key = open();
    record.mockRejectedValue(new ApiError(409, "That key was already used for something else.", "IDEMPOTENCY_KEY_REUSED"));
    await press();
    const work = recallSignatureWork("u1", "p1");
    expect(work?.key).not.toBe(key);
    expect(work?.state).toMatchObject({ kind: "refused", words: "An earlier press of this form went through, as the form stood then. Look at what is on record before you send this as well." });
  });
});

describe("a press whose answer is lost", () => {
  it("is not called a failure, and goes again under the same key", async () => {
    const key = open();
    record.mockRejectedValueOnce(LOST).mockResolvedValue(WRITTEN);
    await press();
    expect(recallSignatureWork("u1", "p1")?.state).toMatchObject({ kind: "unheard", send: SEND, words: null });
    await press();
    expect(record.mock.calls.map((call) => call[2] as string)).toEqual([key, key]);
    expect(recallSignatureWork("u1", "p1")).toBeNull();
  });

  it("stays unknown when the next answer looks at nothing, and says that answer", async () => {
    open();
    record.mockRejectedValueOnce(LOST).mockRejectedValueOnce(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    await press();
    await press();
    expect(recallSignatureWork("u1", "p1")?.state).toMatchObject({ kind: "unheard", words: "Session expired — please sign in again" });
  });

  it("stays unknown when the next press meets a colleague's in the same moment, since only that one was undone", async () => {
    const met = new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY");
    const key = open();
    record.mockRejectedValueOnce(LOST).mockRejectedValueOnce(met);
    await press();
    await press();
    expect(recallSignatureWork("u1", "p1")).toMatchObject({ key, state: { kind: "unheard", send: SEND, words: met.message } });
  });

  it("stays unknown when it is sent again to an API that has no such route, which looked at nothing", async () => {
    open();
    record.mockRejectedValueOnce(LOST).mockRejectedValueOnce(NO_SUCH_ROUTE);
    await press();
    await press();
    expect(recallSignatureWork("u1", "p1")?.state).toMatchObject({ kind: "unheard", send: SEND, words: UPDATING });
  });

  it("stays unknown when it is sent again and the proposal is gone, which says nothing of the press before", async () => {
    open();
    record.mockRejectedValueOnce(LOST).mockRejectedValueOnce(PROPOSAL_GONE);
    await press();
    await press();
    expect(recallSignatureWork("u1", "p1")?.state).toMatchObject({ kind: "unheard", send: SEND, words: "This proposal is not there any more." });
  });

  it("stays unknown when a taking back is sent again and the signature is gone", async () => {
    openTakeBack();
    withdraw.mockRejectedValueOnce(LOST).mockRejectedValueOnce(SIGNATURE_GONE);
    await pressTakeBack();
    await pressTakeBack();
    expect(recallSignatureWork("u1", "p1")?.state).toMatchObject({ kind: "unheard", words: "That signature is not on this proposal any more." });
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

  it("says so after forty seconds, and closes the form when the answer comes after all", async () => {
    vi.useFakeTimers();
    open();
    let answer: (written: SignatureWritten) => void = () => undefined;
    record.mockReturnValue(new Promise<SignatureWritten>((resolve) => { answer = resolve; }));
    const pressed = press();
    await vi.advanceTimersByTimeAsync(SIGNATURE_ANSWER_MS - 1);
    expect(state()).toBe("going");
    await vi.advanceTimersByTimeAsync(1);
    await pressed;
    expect(state()).toBe("unheard");
    answer(WRITTEN);
    await vi.advanceTimersByTimeAsync(0);
    expect(recallSignatureWork("u1", "p1")).toBeNull();
  });

  it("stays unknown when the loss of the line is heard of only after those forty seconds", async () => {
    vi.useFakeTimers();
    open();
    let lose: (error: unknown) => void = () => undefined;
    record.mockReturnValue(new Promise((_resolve, reject) => { lose = reject; }));
    const pressed = press();
    await vi.advanceTimersByTimeAsync(SIGNATURE_ANSWER_MS);
    await pressed;
    expect(state()).toBe("unheard");
    lose(LOST);
    await vi.advanceTimersByTimeAsync(10);
    expect(state()).toBe("unheard");
  });

  it("is told once when both presses are answered", async () => {
    vi.useFakeTimers();
    open();
    const answers: ((written: SignatureWritten) => void)[] = [];
    record.mockImplementation(() => new Promise<SignatureWritten>((resolve) => { answers.push(resolve); }));
    const heard: (SignatureWritten | null)[] = [];
    const stop = onSignaturePressEnd("u1", "p1", (written) => { heard.push(written); });
    const first = press();
    await vi.advanceTimersByTimeAsync(SIGNATURE_ANSWER_MS);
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
    const key = open();
    const refusals: ((error: unknown) => void)[] = [];
    record.mockImplementation(() => new Promise<SignatureWritten>((_resolve, reject) => { refusals.push(reject); }));
    const first = press();
    await vi.advanceTimersByTimeAsync(SIGNATURE_ANSWER_MS);
    await first;
    const second = press();
    refusals[0]?.(new ApiError(409, "That key was already used for something else.", "IDEMPOTENCY_KEY_REUSED"));
    await vi.advanceTimersByTimeAsync(0);
    expect(recallSignatureWork("u1", "p1")).toMatchObject({ key, state: { kind: "going" } });
    refusals[1]?.(LOST);
    await second;
    expect(state()).toBe("unheard");
  });
});

describe("a booker who has moved on", () => {
  it("is told by a notice that names the proposal", async () => {
    open();
    record.mockResolvedValue(WRITTEN);
    await press();
    expect(notices()).toEqual(["Autumn gala: It is on record as signed on paper on 26 December by Ada Client."]);
  });

  it("is told by no notice while one of two panels still shows the proposal", async () => {
    open();
    record.mockResolvedValue(WRITTEN);
    const first = watchSignatures("u1", "p1");
    const second = watchSignatures("u1", "p1");
    first();
    await press();
    expect(notices()).toEqual([]);
    second();
  });

  it("is told what stopped it until they put the notice away, and finds the form as it was", async () => {
    open();
    record.mockRejectedValue(LOST);
    await press();
    expect(useToastStore.getState().toasts).toMatchObject([{ type: "error", stays: true, person: "u1",
      message: "Autumn gala: no answer came back, so nobody can tell from here whether the signature was recorded. The form is kept on the proposal, to send again." }]);
    expect(recallSignatureWork("u1", "p1")).toMatchObject({ form: FORM, unsaved: true });
  });

  it("is told of one that was not taken back in its own words", async () => {
    openTakeBack();
    withdraw.mockRejectedValue(new ApiError(409, "This signature has been taken back already. Reload the proposal to see it.", "SIGNATURE_ALREADY_TAKEN_BACK"));
    await pressTakeBack();
    expect(withdraw).toHaveBeenCalledExactlyOnceWith("p1", "x", { reason: "wrong_day", note: "" }, expect.any(String) as string);
    expect(notices()).toEqual(["Autumn gala: the signature was not taken back. This signature has been taken back already. Reload the proposal to see it."]);
  });

  it("shows nothing of it to the next person at the screen, and keeps no words of it", async () => {
    open();
    let answer: (written: SignatureWritten) => void = () => undefined;
    record.mockReturnValue(new Promise<SignatureWritten>((resolve) => { answer = resolve; }));
    const pressed = press();
    forgetWords("u1");
    useAuthStore.getState().setUser({ ...ADA, id: "u2", email: "ben@example.test", name: "Ben Ross" });
    answer(WRITTEN);
    await pressed;
    expect(notices()).toEqual([]);
    expect(recallSignatureWork("u1", "p1")).toBeNull();
    expect(recallSignatureWork("u2", "p1")).toBeNull();
  });
});
