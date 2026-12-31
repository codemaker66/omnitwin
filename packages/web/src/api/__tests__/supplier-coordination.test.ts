import { beforeEach, describe, expect, it, vi } from "vitest";
import { SentSupplierPassSchema, SupplierPassBoardSchema, SupplierPassesToSendSchema, SupplierSafePackViewSchema, type SendNewSupplierPassInput } from "@omnitwin/types";

const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../client.js", async (importOriginal) => ({ ...await importOriginal<typeof import("../client.js")>(), api: client }));
import { ApiError } from "../client.js";
import {
  getEventSupplierPasses, getSupplierPassesToSend, getSupplierShare, sendMadeSupplierPass, sendNewSupplierPass, supplierPassNotSent,
} from "../supplier-coordination.js";

beforeEach(() => { client.get.mockReset().mockResolvedValue({}); client.post.mockReset().mockResolvedValue({}); });

// The API answers with these lines only when they are asked for, so that a
// page from before them keeps reading its answers (EventLinesQuery there).
describe("asking for the lines from the event's own record", () => {
  it("asks on the supplier's page and on the office's board", async () => {
    await getSupplierShare("a/b");
    expect(client.get).toHaveBeenLastCalledWith("/supplier-share/a%2Fb?eventLines=true", SupplierSafePackViewSchema);
    const { signal } = new AbortController();
    await getEventSupplierPasses("e1", signal);
    expect(client.get).toHaveBeenLastCalledWith("/supplier-coordination/events/e1/passes?eventLines=true&emails=true", SupplierPassBoardSchema, signal);
  });
});

describe("sending a pass", () => {
  const ID = "00000000-0000-4000-8000-000000000001";
  const press: SendNewSupplierPassInput = {
    clientKey: "0b6e6d4c-6f0b-4c59-9a3b-4c1b0a9f1e11", pass: { handoffPackId: ID, supplierInstructionIds: [ID], title: "Clyde Catering" },
    to: "bookings@clyde.example", supersedesPackId: null, seen: [], seenEmails: [],
  };

  it("gives the press's key in the body alone, and gives up waiting for an answer", async () => {
    const { clientKey, to, supersedesPackId } = press;
    await sendNewSupplierPass("e/1", press);
    expect(client.post).toHaveBeenLastCalledWith("/supplier-coordination/events/e%2F1/pass-emails", press, false, SentSupplierPassSchema, { signal: expect.any(AbortSignal) as AbortSignal });
    const again = { clientKey, to, supersedesPackId, seenEmail: null, seenAddress: null };
    await sendMadeSupplierPass("p/1", again);
    expect(client.post).toHaveBeenLastCalledWith("/supplier-coordination/packs/p%2F1/emails", again, false, SentSupplierPassSchema, { signal: expect.any(AbortSignal) as AbortSignal });
    for (const [path, , , , options] of client.post.mock.calls as readonly (readonly unknown[])[]) expect(JSON.stringify([path, options])).not.toContain(clientKey);
  });

  it("reads a refusal's own words where it has some, and nothing from any other failure", () => {
    const refusal = (status: number, body: unknown): ReturnType<typeof supplierPassNotSent> => supplierPassNotSent(new ApiError(status, "Refused", "CODE", undefined, body));
    const withdrawn = { code: "PASS_WITHDRAWN", error: "This pass was withdrawn, so yours has not gone.", mayHaveGone: false };
    const ended = { code: "EVENT_ENDED", error: "This event was cancelled.", mayHaveGone: false };
    expect([refusal(409, withdrawn), refusal(422, ended)]).toEqual([withdrawn, ended]);
    expect([refusal(422, withdrawn), refusal(409, { error: "Something else" }), refusal(500, withdrawn), supplierPassNotSent(new TypeError("offline"))]).toEqual([null, null, null, null]);
  });

  it("asks how many events have a supplier without a page", async () => {
    const { signal } = new AbortController();
    await getSupplierPassesToSend(signal);
    expect(client.get).toHaveBeenLastCalledWith("/supplier-coordination/passes-to-send", SupplierPassesToSendSchema, signal);
  });
});
