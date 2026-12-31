import { describe, expect, it } from "vitest";
import { arrivalIn, arrivalState } from "../proposal-arrival.js";

const PROPOSAL = "00000000-0000-4000-8000-000000009513";

describe("that a proposal comes from its enquiry", () => {
  it.each([true, false])("travels in the router's state and is read back (made: %s)", (made) => {
    expect(arrivalIn(arrivalState({ proposalId: PROPOSAL, made }))).toEqual({ proposalId: PROPOSAL, made });
  });

  it.each([null, undefined, "proposalFromEnquiry", {}, { proposalFromEnquiry: null }, { proposalFromEnquiry: { proposalId: "not-an-id", made: true } }, { proposalFromEnquiry: { proposalId: PROPOSAL } }])(
    "is not read out of anything else (%j)", (state) => { expect(arrivalIn(state)).toBeNull(); });
});
