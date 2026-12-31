import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EMAILED_LINK_PREFIX, emailedLink, hashShareToken, isEmailedLink, linkMadeByHand } from "../services/proposal-link.js";

// The address of a client's link to a proposal: worked out from the press that
// emails it, or random where it is made on the desk, and told apart by how it
// begins (services/proposal-link.ts).

const press = { proposalId: "00000000-0000-4000-8000-0000000006a1", version: 2, clientKey: "00000000-0000-4000-8000-0000000006a2" };

describe("a link that goes by email", () => {
  it("is the same each time its press makes it, and an address the client's page takes", () => {
    const link = emailedLink(press);
    expect(emailedLink({ ...press })).toBe(link);
    // As ShareTokenParam in routes/proposals.ts takes one: 32 to 96 of these characters.
    expect(link).toMatch(/^mail-[A-Za-z0-9_-]{43}$/u);
    expect(isEmailedLink(link)).toBe(true);
  });

  it("is another for another proposal, another version or another press, and says nothing of what it was made from", () => {
    const others = [press, { ...press, proposalId: randomUUID() }, { ...press, version: 3 }, { ...press, clientKey: randomUUID() }].map(emailedLink);
    expect(new Set(others).size).toBe(4);
    for (const part of [press.proposalId, press.clientKey]) expect(others[0]).not.toContain(part);
    expect(hashShareToken(others[0] ?? "")).toMatch(/^[0-9a-f]{64}$/u);
  });
});

describe("a link made on the desk", () => {
  it("never begins as one that went by email does, whatever chance gives", () => {
    const chance = [`${EMAILED_LINK_PREFIX}one`, `${EMAILED_LINK_PREFIX}two`, "made-by-hand"];
    expect(linkMadeByHand(() => chance.shift() ?? "")).toBe("made-by-hand");
    expect(chance).toEqual([]);
  });
});
