import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientDepositView, ClientLetters, DepositRequestView, StaffDepositView } from "@omnitwin/types";
import { getProposalDeposit, getShareDeposit, requestProposalDeposit } from "../deposits.js";

const REQUEST: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "amount", percentBasisPoints: null, amountMinor: 60_000,
  currency: "GBP", quoteTotalMinor: 250_000, proposalVersion: 1, createdAt: "2026-10-27T10:00:00.000Z", cancelledAt: null, payments: [],
};
const VIEW: ClientDepositView = { mode: "test", request: REQUEST, payable: true };
const answers = (status: number, body: unknown): void => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }))));
};
afterEach(() => { vi.unstubAllGlobals(); });

describe("the deposit on the desk", () => {
  it("brings the letters that stand beside it, and is read whole from an API that sends none", async () => {
    const view: StaffDepositView = { availability: "test", requests: [REQUEST] };
    const letter = { about: REQUEST.id, to: "ruth.adair@example.test", email: { state: "going" as const, sentAt: null, why: null, canSendAgain: false }, openedAt: null };
    const letters: ClientLetters = { client: { to: "ruth.adair@example.test", name: "Ruth", why: null, testVenue: false }, sent: [letter] };
    answers(200, { data: view, letters });
    expect(await getProposalDeposit("a-proposal")).toEqual({ ...view, letters });
    answers(200, { data: view });
    expect(await getProposalDeposit("a-proposal")).toEqual({ ...view, letters: undefined });
    answers(201, { data: REQUEST, letter });
    expect(await requestProposalDeposit("a-proposal", { basis: "amount", amountMinor: 60_000, version: 1 })).toEqual({ ...REQUEST, letter });
    answers(201, { data: REQUEST });
    expect(await requestProposalDeposit("a-proposal", { basis: "amount", amountMinor: 60_000, version: 1 })).toEqual({ ...REQUEST, letter: undefined });
  });
});

describe("the deposit on a client's link", () => {
  it("brings the withdrawn ones beside it that money came in on, and is read whole from an API that sends none", async () => {
    const before = { request: { ...REQUEST, id: "7c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "paid", cancelledAt: "2026-10-27T09:00:00.000Z" }, held: true };
    answers(200, { data: { ...VIEW, payable: false }, earlier: [before] });
    expect(await getShareDeposit("a-token")).toEqual({ ...VIEW, payable: false, earlier: [before] });
    answers(200, { data: VIEW });
    expect(await getShareDeposit("a-token")).toMatchObject(VIEW);
  });

  it("is none where the link shows none", async () => {
    answers(404, { error: "Not found", code: "NOT_FOUND" });
    expect(await getShareDeposit("a-token")).toBeNull();
  });
});
