import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BILL_TO_CHANGED, BILL_TO_NOT_ACCEPTED, PROPOSAL_ARCHIVED, PROPOSAL_LINK_CLOSED, type ClientBillTo as View, type SaveBillTo } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { letPageGo } from "../../../lib/page-leave.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { NOT_KNOWN, NOT_THERE } from "../../bill-to/bill-to-form.js";
import { ClientBillTo } from "../ClientBillTo.js";

const api = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
vi.mock("../../../api/bill-to.js", async (importOriginal) => ({
  // What a refusal carries is read by the page's own reader.
  shareBillToFromRefusal: (await importOriginal<typeof import("../../../api/bill-to.js")>()).shareBillToFromRefusal,
  getShareBillTo: api.read, saveShareBillTo: api.save,
}));

// ---------------------------------------------------------------------------
// Whom a client's invoices are made out to, on their page: asked once and
// holding nothing up; what they typed kept whatever becomes of the save; and
// what the venue wrote said as the venue's, by nobody's name.
// ---------------------------------------------------------------------------

const TOKEN = "a".repeat(43);
const NOBODY: View = { name: null, address: null, reference: null, revision: 0, givenBy: null, updatedAt: null, acceptedName: "Anna Example", asks: true, mayChange: true };
const saved = (over: Partial<View> = {}): View => ({
  name: "Anna Example", address: "2 Sample Road\nExampletown EX2 2BB", reference: null, revision: 1, givenBy: "client", updatedAt: "2027-03-03T10:00:00.000Z", acceptedName: "Anna Example", asks: true, mayChange: true, ...over,
});
const BY_VENUE = saved({ name: "Example Events Ltd", revision: 2, givenBy: "venue", updatedAt: "2027-03-04T14:05:00.000Z" });
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const changed = (now: View): ApiError => new ApiError(409, "Changed", BILL_TO_CHANGED, now);

const ANNA = "The venue has this for your invoices:\nAnna Example\n2 Sample Road\nExampletown EX2 2BB";
const CLOSED_BY_VENUE = "The venue has closed this proposal. Ask them if something has to change.";

const box = (name: string): HTMLInputElement => screen.getByRole<HTMLInputElement>("textbox", { name });
const type = (name: string, value: string): void => { fireEvent.change(box(name), { target: { value } }); };
const press = (name: string | RegExp): void => { fireEvent.click(screen.getByRole("button", { name })); };
const section = (): HTMLElement | null => screen.queryByTestId("client-bill-to");
const standing = (): string => screen.getByTestId("bill-to-standing").textContent ?? "";
const status = (): string => screen.getByRole("status").textContent ?? "";
const alert = (): string => screen.getByRole("alert").textContent ?? "";
const sent = (): readonly SaveBillTo[] => api.save.mock.calls.map(([, body]) => body as SaveBillTo);
const settle = async (): Promise<void> => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
async function show(view: View | ApiError, token = TOKEN) {
  if (view instanceof ApiError) api.read.mockRejectedValueOnce(view);
  else api.read.mockResolvedValueOnce(view);
  const shown = render(<ClientBillTo token={token} />);
  await settle();
  return shown;
}
/** The form filled in, and Save pressed. */
async function fillAndSave(name = "Anna Example"): Promise<void> {
  type("Name", name);
  type("Address", "2 Sample Road\nExampletown EX2 2BB");
  press("Save");
  await settle();
}
function reloadHeld(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  api.read.mockReset();
  api.save.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2027-03-04T14:30:00.000Z");
});
afterEach(() => {
  cleanup();
  forgetUnsentWords();
  letPageGo(false);
  useAuthStore.getState().setUser(null);
  vi.useRealTimers();
});

describe("whom the invoices are made out to, on the client's page", () => {
  it("is asked with the name given with the yes to start from, and nothing marked as missing", async () => {
    await show(NOBODY);
    expect(screen.getByRole("heading", { level: 2, name: "For your invoices" })).toBeTruthy();
    expect(screen.getByText("Whom should they be made out to?")).toBeTruthy();
    expect([box("Name").value, box("Address").value, box("Your own reference").value]).toEqual(["Anna Example", "", ""]);
    expect(screen.getByText("The venue team reads this.")).toBeTruthy();
    expect(section()?.textContent).not.toMatch(/required|must|\*/iu);
    expect(section()?.querySelector("[aria-invalid=true], [required], [aria-required]")).toBeNull();
    // And no Cancel: there is nothing to go back to.
    expect([screen.queryByRole("alert"), screen.queryByRole("button", { name: "Cancel" }), reloadHeld()]).toEqual([null, null, false]);
  });

  it("is sent tidied, once for two quick presses, and then stands as a sentence with the keyboard on Change", async () => {
    await show(NOBODY);
    let answer = (_: View): void => undefined;
    api.save.mockReturnValue(new Promise<View>((resolve) => { answer = resolve; }));
    type("Name", " Anna Example  and Tom Example ");
    type("Address", "2 Sample Road\n\nExampletown EX2 2BB ");
    type("Your own reference", "PO 14");
    // The second press comes before the page has drawn what the first one did, the third after it.
    const save = screen.getByRole("button", { name: "Save" });
    act(() => { save.click(); save.click(); });
    press("Saving…");
    expect(sent()).toEqual([{ name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown EX2 2BB", reference: "PO 14", revision: 0 }]);
    expect([box("Name").readOnly, box("Address").readOnly, screen.queryByRole("button", { name: "Cancel" })]).toEqual([true, true, null]);
    await act(async () => { answer(saved({ name: "Anna Example and Tom Example", reference: "PO 14" })); await Promise.resolve(); });
    expect(standing()).toBe("The venue has this for your invoices:\nAnna Example and Tom Example\n2 Sample Road\nExampletown EX2 2BB\nYour own reference: PO 14");
    expect([screen.getByRole("status").textContent, screen.queryByRole("textbox"), screen.queryByText("Whom should they be made out to?")]).toEqual(["Saved.", null, null]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Change/u }));
    expect(reloadHeld()).toBe(false);
  });

  it("says a mistake at its field, puts the keyboard there and sends nothing", async () => {
    await show(NOBODY);
    type("Name", " ");
    press("Save");
    const name = screen.getByRole("textbox", { name: "Name" });
    expect([document.activeElement === name, name.getAttribute("aria-invalid"), api.save.mock.calls.length]).toEqual([true, "true", 0]);
    expect(document.getElementById(name.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Write whom they should be made out to.");
    type("Name", "Anna Example");
    expect(screen.queryByText("Write whom they should be made out to.")).toBeNull();
    press("Save");
    expect([document.activeElement === box("Address"), api.save.mock.calls.length]).toEqual([true, 0]);
  });

  it("ties the reference's hint to its field, and still when it has a mistake", async () => {
    await show(NOBODY);
    const told = (): string => (box("Your own reference").getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" | ");
    expect(told()).toBe("Only if you need one on it, an order number for example.");
    type("Address", "2 Sample Road");
    type("Your own reference", "r".repeat(61));
    press("Save");
    expect(told()).toBe("At most 60 characters: this has 61. | Only if you need one on it, an order number for example.");
  });

  it("is changed from what is on record, and put away unchanged", async () => {
    await show(saved());
    expect([screen.queryByRole("textbox"), screen.queryByText(/venue on/u)]).toEqual([null, null]);
    press(/^Change/u);
    expect([box("Name").value, document.activeElement === box("Name")]).toEqual(["Anna Example", true]);
    type("Name", "Tom Example");
    press("Cancel");
    expect([standing(), document.activeElement]).toEqual([ANNA, screen.getByRole("button", { name: /^Change/u })]);
    expect([api.save.mock.calls.length, reloadHeld()]).toEqual([0, false]);
  });

  it("cannot be put away while it is being saved", async () => {
    await show(saved());
    press(/^Change/u);
    type("Name", "Tom Example");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    api.save.mockReturnValue(new Promise<View>(() => undefined));
    press("Save");
    expect([box("Name").readOnly, screen.queryByRole("button", { name: "Cancel" })]).toEqual([true, null]);
  });

  it("says when the venue wrote it, and not who there", async () => {
    await show(BY_VENUE);
    expect(screen.getByText("Written down by the venue on 4 March 2027.")).toBeTruthy();
  });

  it("is asked as for the first time where what they once said was taken out, and says nothing of that", async () => {
    await show({ ...NOBODY, revision: 3, acceptedName: null });
    expect(screen.getByText("Whom should they be made out to?")).toBeTruthy();
    expect([box("Name").value, box("Address").value, screen.queryByRole("alert"), status(), section()?.textContent?.match(/removed|taken|before|again/iu)]).toEqual(["", "", null, "", null]);
    api.save.mockResolvedValue(saved({ revision: 4 }));
    await fillAndSave();
    expect([sent()[0]?.revision, standing(), status()]).toEqual([3, ANNA, "Saved."]);
  });

  it("changes nothing from a page that still shows what was taken out since, and keeps what was typed there", async () => {
    await show(saved());
    press(/^Change/u);
    type("Name", "Tom Example");
    api.save.mockRejectedValueOnce(changed({ ...NOBODY, revision: 2 }));
    press("Save");
    await settle();
    expect(alert()).toBe("What was on record here was taken off it while this was open. Only what you typed is still in the boxes. Save it to put it on record.");
    expect([box("Name").value, box("Address").value, screen.queryByTestId("bill-to-standing")]).toEqual(["Tom Example", "", null]);
    expect(section()?.textContent).not.toContain("Sample Road");
  });

  it("speaks of no invoice as if there were one, and puts an address of any length line under line", async () => {
    const lines = Array.from({ length: 10 }, (_, at) => `Line ${String(at + 1)}`);
    for (const address of [lines.slice(0, 1), lines]) {
      await show(saved({ address: address.join("\n") }));
      expect([standing(), section()?.textContent?.includes("made out")]).toEqual([["The venue has this for your invoices:", "Anna Example", ...address].join("\n"), false]);
      expect(screen.getByRole("button", { name: "Change the name and address for your invoices" })).toBeTruthy();
      cleanup();
    }
  });

  it("is only read once the venue has closed the proposal, and says whom to ask", async () => {
    await show(saved({ asks: false, mayChange: false }));
    expect([standing(), screen.getByText(CLOSED_BY_VENUE).tagName, screen.queryByRole("button"), screen.queryByRole("textbox")]).toEqual([ANNA, "P", null, null]);
    cleanup();
    await show({ ...NOBODY, asks: false, mayChange: false });
    expect(section()).toBeNull();
  });
});

describe("a save that did not go as it should", () => {
  it("is shown as saved where its answer was lost and it is on record", async () => {
    await show(NOBODY);
    api.save.mockRejectedValue(LOST);
    api.read.mockResolvedValue(saved());
    await fillAndSave();
    expect([standing(), status(), screen.queryByRole("alert")]).toEqual([ANNA, "Saved.", null]);
  });

  it("is shown as saved where its answer was lost and nobody had typed anything: the words are on record", async () => {
    await show(saved());
    press(/^Change/u);
    api.save.mockRejectedValue(LOST);
    api.read.mockResolvedValue(saved());
    press("Save");
    await settle();
    expect([standing(), status(), screen.queryByRole("alert"), screen.queryByRole("textbox")]).toEqual([ANNA, "Saved.", null, null]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Change/u }));
  });

  it("is told who changed it meanwhile also where nobody had typed anything", async () => {
    await show(saved());
    press(/^Change/u);
    api.save.mockRejectedValue(changed(BY_VENUE));
    press("Save");
    await settle();
    expect([alert(), box("Name").value]).toEqual(["The venue changed this at 14:05. Theirs is shown at the top and in the boxes.", "Example Events Ltd"]);
  });

  it("puts nobody's older words back over the venue's: a box left alone takes theirs", async () => {
    await show(saved());
    press(/^Change/u);
    type("Address", "4 Sample Road");
    api.save.mockRejectedValueOnce(changed(BY_VENUE)).mockResolvedValueOnce({ ...BY_VENUE, address: "4 Sample Road", revision: 3, givenBy: "client" });
    press("Save");
    await settle();
    expect(alert()).toBe("The venue changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The address you typed is still in its box: save to put it on record.");
    press("Save");
    await settle();
    expect(sent()[1]).toEqual({ name: "Example Events Ltd", address: "4 Sample Road", reference: null, revision: 2 });
  });

  it("says so where its answer was lost and it is not there, and the same words can be sent again", async () => {
    await show(NOBODY);
    api.save.mockRejectedValueOnce(LOST).mockResolvedValueOnce(saved());
    api.read.mockResolvedValue(NOBODY);
    await fillAndSave();
    expect([alert(), box("Address").value, box("Address").readOnly]).toEqual([NOT_THERE, "2 Sample Road\nExampletown EX2 2BB", false]);
    press("Save");
    await settle();
    expect([sent()[0], standing()]).toEqual([sent()[1], ANNA]);
  });

  it("claims neither where nobody can tell", async () => {
    await show(NOBODY);
    api.save.mockRejectedValue(LOST);
    api.read.mockRejectedValue(LOST);
    await fillAndSave();
    expect([alert(), box("Address").value, screen.queryByText("Saved.")]).toEqual([NOT_KNOWN, "2 Sample Road\nExampletown EX2 2BB", null]);
  });

  it("says that what shows may be out of date where it could not be read again after that, and reads it at a press", async () => {
    await show(saved());
    press(/^Change/u);
    api.save.mockRejectedValue(LOST);
    api.read.mockRejectedValue(LOST);
    await fillAndSave("Tom Example");
    expect(alert()).toBe(NOT_KNOWN);
    press("Cancel");
    await settle();
    expect([alert(), standing()]).toEqual(["What the venue has for your invoices could not be read again just now, so what shows here may be out of date.", ANNA]);
    // Still no answer: it goes on saying so, and once it is read again it no longer does.
    press("Read it again");
    await settle();
    expect(alert()).toContain("may be out of date");
    let answer = (_: View): void => undefined;
    api.read.mockReturnValue(new Promise<View>((resolve) => { answer = resolve; }));
    const again = screen.getByRole("button", { name: "Read it again" });
    again.focus();
    fireEvent.click(again);
    expect(screen.getByRole("button", { name: "Reading…" }).getAttribute("aria-busy")).toBe("true");
    await act(async () => { answer(saved({ name: "Tom Example", revision: 2 })); await Promise.resolve(); });
    expect([standing().includes("Tom Example"), screen.queryByRole("alert"), screen.queryByRole("button", { name: /Read/u })]).toEqual([true, null, null]);
    // What the keyboard stood on has gone: it goes on from the section's heading.
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2 }));
  });

  it("keeps what was typed below what the venue wrote meanwhile, and replaces that only by another press", async () => {
    await show(saved());
    press(/^Change/u);
    api.save.mockRejectedValueOnce(changed(BY_VENUE)).mockResolvedValueOnce(saved({ name: "Tom Example", revision: 3 }));
    await fillAndSave("Tom Example");
    expect(alert()).toBe("The venue changed this at 14:05. Theirs is shown at the top, and in the boxes you left alone. The name you typed is still in its box: save to put it on record.");
    expect([standing(), box("Name").value]).toEqual([ANNA.replace("Anna Example", "Example Events Ltd"), "Tom Example"]);
    press("Save");
    await settle();
    expect(sent().map(({ name, revision }) => [name, revision])).toEqual([["Tom Example", 1], ["Tom Example", 2]]);
    expect(standing()).toContain("Tom Example");
  });

  it.each([
    [new ApiError(404, "Closed", PROPOSAL_LINK_CLOSED), "This link no longer opens the proposal, so nothing was saved. Ask the venue team for a new one."],
    [new ApiError(429, "Too many", "RATE_LIMITED"), "Too much was sent from your connection in the last hour, so nothing was saved. What you typed is still here. Save again later."],
    [new ApiError(409, "Archived", PROPOSAL_ARCHIVED), `Nothing was saved. ${CLOSED_BY_VENUE}`],
    [new ApiError(409, "Open again", BILL_TO_NOT_ACCEPTED), "This proposal is open again, so nothing was saved. What you typed is still here, and can be saved once it is accepted."],
  ])("keeps the words through a refusal: %s", async (refusal, words) => {
    await show(NOBODY);
    api.save.mockRejectedValue(refusal);
    await fillAndSave();
    expect([alert(), box("Address").value, box("Address").readOnly, api.read.mock.calls.length]).toEqual([words, "2 Sample Road\nExampletown EX2 2BB", false, 1]);
    // Typing takes the refusal away: it was said of other words.
    type("Name", "Tom Example");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("words typed and not saved", () => {
  it("are held against a reload, found again on the same link and on no other", async () => {
    const first = await show(NOBODY);
    type("Address", "2 Sample Road");
    expect(reloadHeld()).toBe(true);
    first.unmount();
    // They still wait here, so the browser still asks.
    expect(reloadHeld()).toBe(true);
    const other = await show(NOBODY, "b".repeat(43));
    expect(box("Address").value).toBe("");
    other.unmount();
    await show(NOBODY);
    expect(box("Address").value).toBe("2 Sample Road");
  });

  it("are held against a reload for somebody who is signed in as well", async () => {
    useAuthStore.getState().setUser({ id: "u1", email: "ada@example.test", role: "sales", platformRole: "none", venueId: null, name: "Ada Fraser" });
    await show(NOBODY);
    expect(reloadHeld()).toBe(false);
    type("Address", "2 Sample Road");
    expect(reloadHeld()).toBe(true);
    type("Address", "");
    expect(reloadHeld()).toBe(false);
  });

  it("are settled by a save that ends after the page was left", async () => {
    const first = await show(NOBODY);
    let answer = (_: View): void => undefined;
    api.save.mockReturnValue(new Promise<View>((resolve) => { answer = resolve; }));
    await fillAndSave();
    first.unmount();
    await show(NOBODY);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    api.read.mockResolvedValue(saved());
    await act(async () => { answer(saved()); await Promise.resolve(); });
    await waitFor(() => { expect(standing()).toContain("Anna Example"); });
    expect([api.save.mock.calls.length, screen.queryByRole("textbox"), status()]).toEqual([1, null, "Saved."]);
  });
});

describe("where nothing is asked", () => {
  it("draws nothing while it is read, on an older API, for a proposal open again or on a closed link", async () => {
    api.read.mockReturnValueOnce(new Promise(() => undefined));
    render(<ClientBillTo token={TOKEN} />);
    expect(section()).toBeNull();
    cleanup();
    for (const refusal of [new ApiError(404, "Not found", "NOT_FOUND"), new ApiError(409, "Open", BILL_TO_NOT_ACCEPTED), new ApiError(404, "Closed", PROPOSAL_LINK_CLOSED)]) {
      await show(refusal);
      expect([refusal.code, section()]).toEqual([refusal.code, null]);
      cleanup();
    }
  });

  it("asks nothing of an event that is off, and still shows what is on record and lets it be changed", async () => {
    await show({ ...NOBODY, asks: false });
    expect(section()).toBeNull();
    cleanup();
    await show(saved({ asks: false }));
    expect([standing() === ANNA, screen.queryByRole("textbox")]).toEqual([true, null]);
    press(/^Change/u);
    expect(box("Name").value).toBe("Anna Example");
  });

  it("says that it could not be read, and reads it at a press", async () => {
    await show(LOST);
    expect(alert()).toBe("What the venue has for your invoices could not be read just now.");
    api.read.mockResolvedValueOnce(saved());
    press("Try again");
    await settle();
    expect([standing() === ANNA, screen.queryByRole("alert")]).toEqual([true, null]);
  });
});
