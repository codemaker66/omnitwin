import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientLetters } from "@omnitwin/types";
import { getProposalComments, postProposalComment } from "../proposals.js";

const ROW = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", kind: "comment", authorType: "staff" as const, authorName: "Venue team", body: "Yes, on the Friday.",
  isClientVisible: true, createdAt: "2026-10-27T10:00:00.000Z",
};
const LETTER = { about: ROW.id, to: "ruth.adair@example.test", email: { state: "going" as const, sentAt: null, why: null, canSendAgain: false }, openedAt: null };
const answers = (status: number, body: unknown): ReturnType<typeof vi.fn> => {
  const fetched = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));
  vi.stubGlobal("fetch", fetched);
  return fetched;
};
afterEach(() => { vi.unstubAllGlobals(); });

describe("a proposal's conversation on the desk", () => {
  it("brings the letters that stand beside it, and is read whole from an API that sends none", async () => {
    const letters: ClientLetters = { client: { to: "ruth.adair@example.test", name: "Ruth", why: null, testVenue: false }, sent: [LETTER] };
    answers(200, { data: [ROW], letters });
    const read = await getProposalComments("a-proposal");
    expect([[...read], read.letters]).toEqual([[ROW], letters]);
    answers(200, { data: [ROW] });
    const older = await getProposalComments("a-proposal");
    expect([[...older], older.letters]).toEqual([[ROW], undefined]);
  });

  it("posts an answer with whom it emails and the press's own id, or the answer alone", async () => {
    const press = { emailTo: "ruth.adair@example.test", messageId: ROW.id };
    const asked = answers(201, { data: ROW, letter: LETTER });
    expect(await postProposalComment("a-proposal", ROW.body, press)).toEqual({ ...ROW, letter: LETTER });
    expect(await postProposalComment("a-proposal", ROW.body)).toMatchObject(ROW);
    expect(asked.mock.calls.map(([, init]) => JSON.parse((init as { readonly body: string }).body) as unknown)).toEqual([{ body: ROW.body, ...press }, { body: ROW.body }]);
  });
});
