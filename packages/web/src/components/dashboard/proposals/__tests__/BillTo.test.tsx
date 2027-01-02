import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BILL_TO_CHANGED, type ProposalBillTo, type SaveBillTo } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { NOT_THERE } from "../../../bill-to/bill-to-form.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../../desk-words.js";
import { BillTo } from "../BillTo.js";

const api = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
vi.mock("../../../../api/bill-to.js", async (importOriginal) => ({
  // What a refusal carries is read by the page's own reader.
  billToFromRefusal: (await importOriginal<typeof import("../../../../api/bill-to.js")>()).billToFromRefusal,
  getBillTo: api.read, saveBillTo: api.save,
}));

// ---------------------------------------------------------------------------
// Whom an accepted proposal's invoices are made out to, on the desk: whose
// words they are and since when, written down for a client who said it some
// other way, with their address in the People Book at hand and never changed.
// ---------------------------------------------------------------------------

const PROPOSAL: DeskProposal = DeskProposalSchema.parse({
  id: "6e7c3b2a-0b4d-4a61-8f2e-1c9d8e7f6a5b", venueId: "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f", opportunityId: null, enquiryId: null,
  configurationId: null, title: "Autumn gala", status: "accepted", currentVersion: 1, shareCode: null, sentAt: "2027-02-20T10:00:00.000Z",
  createdBy: null, createdAt: "2027-02-19T10:00:00.000Z", updatedAt: "2027-02-21T10:00:00.000Z", deletedAt: null,
  sentVersion: 1, latestTotalMinor: 250_000, latestCurrency: "GBP",
});
const ADA: AuthUser = { id: "u1", email: "ada@example.test", role: "sales", platformRole: "none", venueId: PROPOSAL.venueId, name: "Ada Fraser" };
const KNOWN = { name: "Example Events Ltd", address: "9 Sample Square\nExampletown" };
const NOBODY: ProposalBillTo = {
  name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: "Anna Example", asks: true, updatedBy: null, clearedAt: null, known: KNOWN, mayChange: true,
};
const given = (over: Partial<ProposalBillTo> = {}): ProposalBillTo => ({
  ...NOBODY, name: "Anna Example", address: "2 Sample Road\nExampletown EX2 2BB", revision: 1, givenBy: "client", updatedAt: "2027-03-03T10:00:00.000Z", ...over,
});
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");

const box = (name: string): HTMLInputElement => screen.getByRole<HTMLInputElement>("textbox", { name });
const type = (name: string, value: string): void => { fireEvent.change(box(name), { target: { value } }); };
const press = (name: string | RegExp): void => { fireEvent.click(screen.getByRole("button", { name })); };
const panel = (): HTMLElement | null => screen.queryByTestId("bill-to-panel");
const standing = (): string => screen.getByTestId("bill-to-standing").textContent ?? "";
const alert = (): string => screen.getByRole("alert").textContent ?? "";
const sent = (): readonly SaveBillTo[] => api.save.mock.calls.map(([, body]) => body as SaveBillTo);
const notices = (): readonly string[] => useToastStore.getState().toasts.map(({ message }) => message);
const settle = async (): Promise<void> => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const section = (over: Partial<Parameters<typeof BillTo>[0]> = {}) => <BillTo proposal={PROPOSAL} accepted history={null} readKey={0} waits={false} {...over} />;
async function show(view: ProposalBillTo | ApiError, over: Partial<Parameters<typeof BillTo>[0]> = {}) {
  if (view instanceof ApiError) api.read.mockRejectedValueOnce(view);
  else api.read.mockResolvedValueOnce(view);
  const shown = render(section(over));
  await settle();
  return shown;
}

beforeEach(() => {
  api.read.mockReset();
  api.save.mockReset();
  useAuthStore.getState().setUser(ADA);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2027-03-04T14:30:00.000Z");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  forgetAllDeskWords();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("whom to invoice, read on the desk", () => {
  it("says that nobody has said yet, without calling it missing, and opens its form at a press", async () => {
    await show(NOBODY);
    expect(screen.getByRole("heading", { level: 3, name: "Whom to invoice" })).toBeTruthy();
    expect(screen.getByText("Nobody has said yet whom to make the invoices out to.")).toBeTruthy();
    expect([screen.queryByRole("textbox"), screen.queryByRole("alert"), panel()?.querySelector("[class*=error]")]).toEqual([null, null, null]);
    press("Add it");
    // The name given with the yes is a start, and on no record until it is saved.
    expect([box("Name").value, document.activeElement === box("Name"), unsavedWordsNamed("u1")]).toEqual(["Anna Example", true, []]);
    press("Cancel");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add it" }));
  });

  it("says since when what was there is gone, never why, and offers to write it down again", async () => {
    const gone = { ...NOBODY, revision: 3, acceptedName: null, clearedAt: "2028-03-01T02:00:00.000Z" };
    await show(gone);
    const words = "The details that were here were removed on 1 March 2028. If an invoice is still to come, they are needed again.";
    expect([screen.getByText(words).tagName, screen.queryByText(/Nobody has said yet/u), screen.queryByRole("alert")]).toEqual(["P", null, null]);
    expect(panel()?.textContent).not.toMatch(/eras|month|law|privacy/iu);
    press("Add it");
    // It still stands above the form, for whoever types.
    expect([box("Name").value, screen.getByText(words).tagName]).toEqual(["", "P"]);
    type("Name", "Example Events Ltd");
    type("Address", "9 Sample Square");
    api.save.mockResolvedValue(given({ name: "Example Events Ltd", address: "9 Sample Square", revision: 4, givenBy: "venue", updatedBy: "Ada Fraser", updatedAt: "2028-03-02T10:00:00.000Z" }));
    press("Save");
    await settle();
    expect(sent()).toEqual([{ name: "Example Events Ltd", address: "9 Sample Square", reference: null, revision: 3 }]);
    expect([standing(), screen.queryByText(words)]).toEqual(["Made out to Example Events Ltd, 9 Sample Square.", null]);
    expect(screen.getByText("Written down by Ada Fraser on 2 March 2028.")).toBeTruthy();
  });

  it("says that the client reads it only while a link of theirs opens", async () => {
    const told: [number | undefined, boolean][] = [];
    for (const openLinks of [undefined, 2, 1, 0]) {
      await show(NOBODY, { proposal: { ...PROPOSAL, openLinks, closedLinks: 3 } });
      press("Add it");
      told.push([openLinks, screen.queryByText("The client reads this on their page.") !== null]);
      // The hint of the People Book is about something else, and stays.
      expect(screen.getByText("What you save here changes nothing in the People Book.")).toBeTruthy();
      press("Cancel");
      cleanup();
    }
    expect(told).toEqual([[undefined, true], [2, true], [1, true], [0, false]]);
  });

  it("says before the save that the client reads it, whether or not the People Book has an address", async () => {
    for (const known of [KNOWN, null]) {
      await show({ ...NOBODY, known });
      expect(screen.queryByText("The client reads this on their page.")).toBeNull();
      press("Add it");
      const told = screen.getByText("The client reads this on their page.");
      expect(told.compareDocumentPosition(screen.getByRole("button", { name: "Save" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      press("Cancel");
      cleanup();
    }
  });

  it.each([
    [given(), "Given by the client on 3 March 2027."],
    [given({ givenBy: "venue", updatedBy: "Ada Fraser" }), "Written down by Ada Fraser on 3 March 2027."],
    [given({ givenBy: "venue", updatedBy: "a former colleague", revision: 4 }), "Written down by a former colleague on 3 March 2027."],
  ])("says whose words they are and since when", async (view, words) => {
    await show(view);
    expect(standing()).toBe("Made out to Anna Example, 2 Sample Road, Exampletown EX2 2BB.");
    expect(screen.getByText(words)).toBeTruthy();
  });

  it("names the client's own reference as theirs", async () => {
    await show(given({ reference: "PO 14" }));
    expect(standing()).toBe("Made out to Anna Example, 2 Sample Road, Exampletown EX2 2BB. Their own reference is PO 14.");
  });

  it("is only read once the proposal is open again, and leaves nothing there where nobody had said", async () => {
    const opened = { asks: false, mayChange: false };
    await show(given(opened), { accepted: false, history: [{ toStatus: "sent" }, { toStatus: "accepted" }] });
    expect([standing().startsWith("Made out to Anna Example"), screen.queryByRole("button")]).toEqual([true, null]);
    expect(screen.getByText("This proposal is open again. This can be changed once it is accepted.")).toBeTruthy();
    cleanup();
    await show({ ...NOBODY, ...opened }, { accepted: false, history: [{ toStatus: "accepted" }] });
    expect(panel()).toBeNull();
  });

  it("asks nothing of an event that is off, and lets what is on record be changed", async () => {
    await show({ ...NOBODY, asks: false });
    expect(panel()).toBeNull();
    cleanup();
    await show(given({ asks: false }));
    expect(screen.getByRole("button", { name: /^Change/u })).toBeTruthy();
  });

  it("asks the API nothing of a proposal that nobody accepted, nor before the page's first reads are in", async () => {
    render(section({ accepted: false, history: [{ toStatus: "sent" }] }));
    render(section({ accepted: false }));
    expect(panel()).toBeNull();
    cleanup();
    const shown = render(section({ waits: true }));
    expect(screen.getByText("Reading whom to invoice…")).toBeTruthy();
    expect(api.read).not.toHaveBeenCalled();
    api.read.mockResolvedValue(given());
    shown.rerender(section());
    await settle();
    expect([api.read.mock.calls.length, standing().startsWith("Made out to")]).toEqual([1, true]);
  });

  it("is a part of the invoices where they can be read, under their heading, and tells them each save that it shows", async () => {
    const told = vi.fn();
    const shown = await show(given(), { onRevision: told });
    expect([screen.getByRole("heading", { level: 3, name: "Whom to invoice" }).tagName, told.mock.calls]).toEqual(["H3", [[1]]]);
    shown.rerender(section({ onRevision: told, inSection: true }));
    expect(screen.getByRole("heading", { level: 4, name: "Whom to invoice" })).toBeTruthy();
    api.read.mockResolvedValueOnce(given({ name: "Tom Example", revision: 2 }));
    shown.rerender(section({ onRevision: told, inSection: true, readKey: 1 }));
    await settle();
    expect(told.mock.calls).toEqual([[1], [2]]);
    // What could not be read has changed nothing.
    api.read.mockRejectedValueOnce(LOST);
    shown.rerender(section({ onRevision: told, inSection: true, readKey: 2 }));
    await settle();
    expect(told.mock.calls).toEqual([[1], [2]]);
  });

  it("leaves the section out on an API from before it", async () => {
    await show(new ApiError(404, "Not found", "NOT_FOUND"));
    expect(panel()).toBeNull();
  });

  it("says that it could not be read, and reads it at a press; what was read before stays, said to be old", async () => {
    const shown = await show(LOST);
    expect(alert()).toBe("Whom to invoice could not be read.");
    api.read.mockResolvedValueOnce(given());
    press("Try again");
    await settle();
    expect([standing().startsWith("Made out to"), screen.queryByRole("alert")]).toEqual([true, null]);
    api.read.mockRejectedValueOnce(LOST);
    shown.rerender(section({ readKey: 1 }));
    await settle();
    expect([standing().startsWith("Made out to"), alert()]).toEqual([true, "Whom to invoice could not be read again just now, so what shows here may be out of date."]);
  });
});

describe("whom to invoice, read again under its open form", () => {
  it("closes a form that nobody typed in once somebody has said, says who, and hands the keyboard on", async () => {
    const shown = await show(NOBODY);
    press("Add it");
    box("Name").focus();
    api.read.mockResolvedValueOnce(given({ updatedAt: "2027-03-04T14:05:00.000Z" }));
    shown.rerender(section({ readKey: 1 }));
    await settle();
    expect([standing().startsWith("Made out to Anna Example"), screen.queryByRole("textbox"), screen.getByRole("status").textContent]).toEqual([true, null, "The client gave this at 14:05, so the form is closed."]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Change/u }));
  });

  it("leaves the keyboard with somebody who is typing elsewhere", async () => {
    const page = (readKey: number) => <>{section({ readKey })}<input aria-label="A message" /></>;
    api.read.mockResolvedValueOnce(NOBODY).mockResolvedValueOnce(given());
    const shown = render(page(0));
    await settle();
    press("Add it");
    const elsewhere = box("A message");
    elsewhere.focus();
    shown.rerender(page(1));
    await settle();
    expect([standing().startsWith("Made out to"), document.activeElement === elsewhere]).toEqual([true, true]);
  });

  it("says who changed it under a form left open, and keeps only what was typed there", async () => {
    const shown = await show(given());
    press(/^Change/u);
    type("Address", "4 Sample Road");
    api.read.mockResolvedValueOnce(given({ name: "Anna and Tom Example", revision: 2, updatedAt: "2027-03-04T14:05:00.000Z" }));
    shown.rerender(section({ readKey: 1 }));
    await settle();
    expect([box("Name").value, box("Address").value]).toEqual(["Anna and Tom Example", "4 Sample Road"]);
    expect(alert()).toBe("The client changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The address you typed is still in its box: save to put it on record.");
  });
});

describe("whom to invoice, written down by the office", () => {
  it("takes the client's address from the People Book into the form, saves nothing by that, and says that the Book stays as it is", async () => {
    await show(NOBODY);
    press("Add it");
    const button = screen.getByRole("button", { name: "Use the address in the People Book" });
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent).toBe("What you save here changes nothing in the People Book.");
    fireEvent.click(button);
    expect([box("Name").value, box("Address").value, api.save.mock.calls.length]).toEqual(["Example Events Ltd", "9 Sample Square\nExampletown", 0]);
    expect(unsavedWordsNamed("u1")).toEqual(["a client's name and address for invoices"]);
    api.save.mockResolvedValue(given({ ...KNOWN, givenBy: "venue", updatedBy: "Ada Fraser" }));
    press("Save");
    await settle();
    expect(sent()).toEqual([{ ...KNOWN, reference: null, revision: 0 }]);
    expect([standing(), unsavedWordsNamed("u1"), document.activeElement]).toEqual(["Made out to Example Events Ltd, 9 Sample Square, Exampletown.", [], screen.getByRole("button", { name: /^Change/u })]);
  });

  it("offers no such address where there is none, or where the reader may not see it", async () => {
    await show({ ...NOBODY, known: null });
    press("Add it");
    expect(screen.queryByRole("button", { name: /People Book/u })).toBeNull();
  });

  it("keeps what was typed beside what the client gave meanwhile", async () => {
    await show(given({ givenBy: "venue", updatedBy: "Ada Fraser" }));
    press(/^Change/u);
    type("Name", "Tom Example");
    api.save.mockRejectedValue(new ApiError(409, "Changed", BILL_TO_CHANGED, given({ name: "Anna and Tom Example", revision: 2, updatedAt: "2027-03-04T14:05:00.000Z" })));
    press("Save");
    await settle();
    expect([alert(), standing().includes("Anna and Tom Example"), box("Name").value]).toEqual(["The client changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The name you typed is still in its box: save to put it on record.", true, "Tom Example"]);
  });

  it("looks for a save whose answer was lost, and once more as its form is put away", async () => {
    await show(NOBODY);
    press("Add it");
    type("Address", "2 Sample Road\nExampletown EX2 2BB");
    api.save.mockRejectedValue(LOST);
    api.read.mockResolvedValueOnce(NOBODY).mockResolvedValueOnce(given({ givenBy: "venue", updatedBy: "Ada Fraser" }));
    press("Save");
    await settle();
    expect([alert(), api.read.mock.calls.length]).toEqual([NOT_THERE, 2]);
    press("Cancel");
    await settle();
    expect([standing().startsWith("Made out to Anna Example"), api.read.mock.calls.length]).toEqual([true, 3]);
  });

  it("tells somebody who has gone on to another page what became of the save", async () => {
    for (const [ends, words] of [["saved", "Autumn gala: whom to invoice is saved"], ["refused", "Autumn gala, whom to invoice: Your account cannot change this, so nothing was saved. What you typed is still here."]] as const) {
      const shown = await show(NOBODY);
      press("Add it");
      type("Address", "2 Sample Road");
      let end = (): void => undefined;
      api.save.mockReturnValueOnce(new Promise<ProposalBillTo>((resolve, reject) => {
        end = () => { if (ends === "saved") resolve(given({ address: "2 Sample Road" })); else reject(new ApiError(403, "No", "FORBIDDEN")); };
      }));
      press("Save");
      shown.unmount();
      await act(async () => { end(); await Promise.resolve(); });
      await settle();
      expect(notices()).toContain(words);
      expect(unsavedWordsNamed("u1")).toEqual(ends === "saved" ? [] : ["a client's name and address for invoices"]);
    }
  });
});
