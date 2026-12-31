import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRACT_TERMS_CHANGED_SINCE_SEEN } from "@omnitwin/types";
import { API_URL } from "../../config/env.js";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { ApiError } from "../client.js";
import {
  getShareAgreementRecord, getVenueContractTerms, recordProposalSignature, saveVenueContractTerms, termsFromRefusal, withdrawProposalSignature,
} from "../agreements.js";

// ---------------------------------------------------------------------------
// Agreements without retyping, as they travel: each press under its own key,
// a colleague's newer terms read out of a refusal, and an API that has no
// record to give told apart from one that could not be read.
// ---------------------------------------------------------------------------

const PROPOSAL = "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b";
const SIGNATURE = "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11";
const VENUE = "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f";
const KEY = "0c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11";
const TERMS = { terms: "Theirs", revision: 2, updatedAt: "2026-12-01T10:00:00.000Z", updatedBy: "Ada Fraser" };
const WRITTEN = {
  signature: {
    id: SIGNATURE, contractVersion: 1, signerName: "Ada Client", how: "paper", signedOn: "2026-12-26", note: null, noteRemoved: false,
    recordedBy: "Ada Fraser", recordedAt: "2026-12-26T10:00:00.000Z", takenBack: null,
  },
  view: { today: "2026-12-26", agreement: null, toRecord: null, venueTerms: null, recorded: [] },
};

const fetchMock = vi.fn();
const answers = (status: number, body: unknown): void => { fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status })); };
const sent = (): { readonly path: string; readonly method: string | undefined; readonly key: string | null; readonly body: unknown } => {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return {
    path: url.slice(API_URL.length), method: init.method, key: new Headers(init.headers).get("Idempotency-Key"),
    body: typeof init.body === "string" ? JSON.parse(init.body) as unknown : null,
  };
};

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a signature the office writes down", () => {
  it("goes under the press's own key", async () => {
    answers(201, { data: WRITTEN });
    const body = { contractVersion: 1, documentHash: "c".repeat(64), signerName: "Ada Client", how: "paper", signedOn: "2026-12-26", note: "" } as const;
    expect((await recordProposalSignature(PROPOSAL, body, KEY)).signature.id).toBe(SIGNATURE);
    expect(sent()).toEqual({ path: `/proposals/${PROPOSAL}/contract/signature`, method: "POST", key: KEY, body });
  });

  it("is taken back under a key too, by its own address", async () => {
    answers(201, { data: WRITTEN });
    await withdrawProposalSignature(PROPOSAL, SIGNATURE, { reason: "wrong_day", note: "" }, KEY);
    expect(sent()).toEqual({ path: `/proposals/${PROPOSAL}/contract/signature/${SIGNATURE}/withdrawal`, method: "POST", key: KEY, body: { reason: "wrong_day", note: "" } });
  });
});

describe("the venue's terms", () => {
  it("are read and saved at the venue's own address", async () => {
    answers(200, { data: TERMS });
    expect(await getVenueContractTerms(VENUE)).toEqual(TERMS);
    expect(sent().path).toBe(`/venues/${VENUE}/contract-terms`);
    fetchMock.mockReset();
    answers(200, { data: TERMS });
    await saveVenueContractTerms(VENUE, { terms: "Theirs", revision: 1 });
    expect(sent()).toMatchObject({ method: "PUT", body: { terms: "Theirs", revision: 1 } });
  });

  it("as a colleague left them are read out of the refusal, and out of no other failure", () => {
    const refused = (code: string, details: unknown): ApiError => new ApiError(409, "Changed", code, details);
    expect(termsFromRefusal(refused(CONTRACT_TERMS_CHANGED_SINCE_SEEN, TERMS))).toEqual(TERMS);
    expect(termsFromRefusal(refused("CONFLICT", TERMS))).toBeNull();
    expect(termsFromRefusal(refused(CONTRACT_TERMS_CHANGED_SINCE_SEEN, { terms: 1 }))).toBeNull();
    expect(termsFromRefusal(new Error("offline"))).toBeNull();
  });
});

describe("what a client's link says of a recorded signature", () => {
  const TOKEN = "t".repeat(43);

  it("is the name, the way and the day", async () => {
    const recorded = { contractVersion: 1, signerName: "Ada Client", how: "paper", signedOn: "2026-12-26" };
    answers(200, { data: { recorded } });
    expect(await getShareAgreementRecord(TOKEN)).toEqual(recorded);
  });

  it("is nothing from an API that has no such answer, and a failure when it cannot be read", async () => {
    answers(404, { error: "Not found", code: "NOT_FOUND" });
    expect(await getShareAgreementRecord(TOKEN)).toBeNull();
    answers(500, { error: "Internal server error.", code: "INTERNAL_ERROR" });
    await expect(getShareAgreementRecord(TOKEN)).rejects.toBeInstanceOf(ApiError);
  });
});
