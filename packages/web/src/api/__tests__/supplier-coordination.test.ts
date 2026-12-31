import { beforeEach, describe, expect, it, vi } from "vitest";
import { SupplierPassBoardSchema, SupplierSafePackViewSchema } from "@omnitwin/types";

const client = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../client.js", () => ({ api: client }));
import { getEventSupplierPasses, getSupplierShare } from "../supplier-coordination.js";

beforeEach(() => { client.get.mockReset().mockResolvedValue({}); });

// The API answers with these lines only when they are asked for, so that a
// page from before them keeps reading its answers (EventLinesQuery there).
describe("asking for the lines from the event's own record", () => {
  it("asks on the supplier's page and on the office's board, there for how many need what too", async () => {
    await getSupplierShare("a/b");
    expect(client.get).toHaveBeenLastCalledWith("/supplier-share/a%2Fb?eventLines=true", SupplierSafePackViewSchema);
    const { signal } = new AbortController();
    await getEventSupplierPasses("e1", signal);
    expect(client.get).toHaveBeenLastCalledWith("/supplier-coordination/events/e1/passes?eventLines=true&dietaryNumbers=true", SupplierPassBoardSchema, signal);
  });
});
