import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../api/client.js";
import type { SupplierPassBoard } from "../../../api/supplier-coordination.js";
import { SupplierPassesSection } from "../SupplierPassesSection.js";
import { CATERER_PASS, EVENT_ID, NOW, board, pass } from "./pass-fixtures.js";

// A pass that is withdrawn never opens again, and somebody outside the venue may be standing on it: the press asks first.

const { mockGetBoard, mockWithdraw } = vi.hoisted(() => ({ mockGetBoard: vi.fn(), mockWithdraw: vi.fn() }));
vi.mock("../../../api/supplier-coordination.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/supplier-coordination.js")>(),
  getEventSupplierPasses: mockGetBoard,
  withdrawSupplierPass: mockWithdraw,
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  mockGetBoard.mockReset();
  mockWithdraw.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const QUESTION = "Withdraw Clyde Catering's pass? Its link stops opening at once.";

async function ask(data: SupplierPassBoard = board({ passes: [pass()] }), question: string = QUESTION): Promise<HTMLElement> {
  mockGetBoard.mockResolvedValue(data);
  render(<SupplierPassesSection eventId={EVENT_ID} />);
  fireEvent.click(await screen.findByRole("button", { name: "Withdraw Clyde Catering's pass" }));
  return screen.findByRole("group", { name: question });
}

describe("withdrawing a supplier's pass", () => {
  it("asks first, in place, naming the firm and what the press does, and withdraws nothing yet", async () => {
    const asked = await ask();
    expect(mockWithdraw).not.toHaveBeenCalled();
    expect(within(asked).getAllByRole("button").map((button) => button.textContent)).toEqual(["Withdraw it", "Keep it"]);
    expect(screen.queryByRole("button", { name: "Withdraw Clyde Catering's pass" })).toBeNull();
  });

  it("takes the keyboard to the question, so that a second Enter withdraws nothing", async () => {
    const asked = await ask();
    const question = within(asked).getByText(QUESTION);
    await waitFor(() => { expect(document.activeElement).toBe(question); });
    fireEvent.keyDown(question, { key: "Enter" });
    fireEvent.click(question);
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it.each([
    ["Keep it", (asked: HTMLElement) => { fireEvent.click(within(asked).getByRole("button", { name: "Keep it" })); }],
    ["Escape", (asked: HTMLElement) => { fireEvent.keyDown(asked, { key: "Escape" }); }],
  ])("keeps the pass on %s, and gives the keyboard back to the button", async (_how, keep) => {
    keep(await ask());
    const button = await screen.findByRole("button", { name: "Withdraw Clyde Catering's pass" });
    await waitFor(() => { expect(document.activeElement).toBe(button); });
    expect(screen.queryByRole("group", { name: QUESTION })).toBeNull();
    expect(mockWithdraw).not.toHaveBeenCalled();
  });

  it("withdraws it once on “Withdraw it”, and says what whoever has the link sees now", async () => {
    const asked = await ask();
    let land: (() => void) | undefined;
    mockWithdraw.mockImplementation(() => new Promise<void>((resolve) => { land = resolve; }));
    const go = within(asked).getByRole("button", { name: "Withdraw it" });
    fireEvent.click(go);
    fireEvent.click(go);
    expect(mockWithdraw).toHaveBeenCalledTimes(1);
    expect(mockWithdraw).toHaveBeenCalledWith(CATERER_PASS);
    expect(within(asked).getByRole("button", { name: "Withdrawing…" })).toBeTruthy();
    mockGetBoard.mockResolvedValue(board({ passes: [pass({ status: "revoked", live: false, revokedAt: NOW })] }));
    land?.();
    expect((await screen.findByRole("status")).textContent)
      .toBe("Clyde Catering: pass withdrawn. Whoever opens the link is told that it no longer opens; what they confirmed stays on record.");
  });

  it("says a withdrawal that was refused left the link open, with the question still there to press again", async () => {
    const asked = await ask();
    mockWithdraw.mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    fireEvent.click(within(asked).getByRole("button", { name: "Withdraw it" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The pass could not be withdrawn, so its link still opens. Try again.");
    expect(screen.getByRole("group", { name: QUESTION })).toBeTruthy();
  });

  it("says nobody can tell yet where no answer came, and reads the board again", async () => {
    const asked = await ask();
    mockWithdraw.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    fireEvent.click(within(asked).getByRole("button", { name: "Withdraw it" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("No answer came, so the pass may or may not be withdrawn. Press “Withdraw it” again: withdrawn twice is withdrawn once.");
    await waitFor(() => { expect(mockGetBoard).toHaveBeenCalledTimes(2); });
  });

  it("says that a pass without a link had none to stop", async () => {
    await ask(board({ passes: [pass({ status: "draft", live: false, link: null, issuedAt: null })] }), "Withdraw Clyde Catering's pass? It has no link yet, so nobody has it.");
  });
});
