import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SendNewSupplierPassInput, SendSupplierPassInput } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import type { SupplierPassBoard } from "../../../api/supplier-coordination.js";
import { SupplierPassesSection } from "../SupplierPassesSection.js";
import {
  ARRIVAL, BAND, CATERER, CATERER_PASS, EMAIL_ID, EVENT_ID, HANDOFF_ID, INS_CATERER, MADE, NEW_PASS, NOW, emailed, emailingBoard, pass, sentPass,
} from "./pass-fixtures.js";

// "Send pass": the pass is made and emailed in one press, and each time that goes wrong the sheet says what is known and
// what can be done, where the person is looking.

const { mockGetBoard, mockSendNew, mockSendMade, mockCreate, mockLink } = vi.hoisted(() => ({
  mockGetBoard: vi.fn(), mockSendNew: vi.fn(), mockSendMade: vi.fn(), mockCreate: vi.fn(), mockLink: vi.fn(),
}));
vi.mock("../../../api/supplier-coordination.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/supplier-coordination.js")>(),
  getEventSupplierPasses: mockGetBoard, sendNewSupplierPass: mockSendNew, sendMadeSupplierPass: mockSendMade,
  createSupplierPass: mockCreate, makeSupplierPassLink: mockLink,
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  for (const mock of [mockGetBoard, mockSendNew, mockSendMade, mockCreate, mockLink]) mock.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const NO_ANSWER = new ApiError(0, "Network error", "NETWORK_ERROR");
const withoutAddress = (over: Partial<SupplierPassBoard> = {}): SupplierPassBoard =>
  emailingBoard({ suppliers: emailingBoard().suppliers.map((entry) => entry.id === CATERER ? { ...entry, email: null, phone: "0141 496 0111" } : entry), ...over });

async function shown(data: SupplierPassBoard): Promise<void> {
  mockGetBoard.mockResolvedValue(data);
  render(<SupplierPassesSection eventId={EVENT_ID} />);
  await screen.findByRole("heading", { name: "Supplier passes" });
}
async function openSheet(data: SupplierPassBoard = emailingBoard()): Promise<HTMLElement> {
  await shown(data);
  fireEvent.click(await screen.findByRole("button", { name: "Issue pass" }));
  return screen.findByRole("dialog", { name: "Issue pass" });
}
const press = (name: string, within_: HTMLElement = document.body): void => { fireEvent.click(within(within_).getByRole("button", { name })); };
const newPress = (at = -1): SendNewSupplierPassInput => mockSendNew.mock.calls.at(at)?.[1] as SendNewSupplierPassInput;
const madePress = (at = -1): SendSupplierPassInput => mockSendMade.mock.calls.at(at)?.[1] as SendSupplierPassInput;
const said = async (): Promise<string> => (await screen.findByRole("alert")).textContent ?? "";
/** The words of the email as the sheet shows them. */
const letter = (sheet: HTMLElement): string => within(sheet).getByRole("group", { name: "The email" }).textContent ?? "";

describe("a supplier on file, one press", () => {
  it("opens with the caterer, their part and their arrival chosen, says where it goes, and shows the email itself", async () => {
    const sheet = await openSheet();
    expect(within(sheet).getByLabelText<HTMLSelectElement>("Supplier").value).toBe(`supplier:${CATERER}`);
    expect(within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /Catering notes/u }).checked).toBe(true);
    expect(within(sheet).getByLabelText<HTMLSelectElement>("On the Day Board").value).toBe(ARRIVAL);
    expect(within(sheet).getByText("Goes to: bookings@clyde.example")).toBeTruthy();
    expect(within(sheet).queryByLabelText("Email address")).toBeNull();
    const words = letter(sheet);
    for (const part of [
      "Your brief for Saturday 5 December: Trades Hall Glasgow", "Dear Rowan,", "Here is your brief for Saturday 5 December, Grand Hall.",
      "Arrive 14:30, the side door.", "Address: 85 Glassford Street, Glasgow G1 1UH.", "Questions: Isla Reid, 0141 496 0100.",
      "Open your brief", "The link works until Sat 12 Dec.",
    ]) expect(words).toContain(part);
    expect(within(sheet).getByText("Their answer will come to events@venue.test.")).toBeTruthy();
  });

  it("makes and sends it with one press, and the board says to whom and when", async () => {
    const sheet = await openSheet();
    mockSendNew.mockResolvedValue(sentPass());
    mockGetBoard.mockResolvedValue(emailingBoard({ passes: [pass({ id: NEW_PASS, emailed: emailed() })] }));
    press("Send pass", sheet);

    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(mockSendNew).toHaveBeenCalledTimes(1);
    expect(mockSendNew.mock.calls[0]?.[0]).toBe(EVENT_ID);
    const sent = newPress();
    expect(sent).toMatchObject({
      to: "bookings@clyde.example", supersedesPackId: null, seen: [],
      pass: { handoffPackId: HANDOFF_ID, supplierInstructionIds: [INS_CATERER], supplierId: CATERER, title: "Clyde Catering", contactName: "Rowan", eventLines: { arrivalId: ARRIVAL } },
    });
    expect(sent.pass).not.toHaveProperty("contactEmail");
    expect(sent.clientKey).toMatch(/^[\da-f-]{36}$/u);
    expect(mockCreate).not.toHaveBeenCalled();
    await waitFor(() => { expect(screen.getByRole("status").textContent).toBe("Sent to Clyde Catering on Tue 1 Dec, 14:05."); });
    const row = (await screen.findByRole("heading", { name: "Clyde Catering" })).closest("li");
    expect(row?.textContent).toContain("Sent to Clyde Catering on Tue 1 Dec, 14:05.");
  });

  it("keeps the keyboard on the press while it is on its way, says so, and takes no second press", async () => {
    const sheet = await openSheet();
    let land: ((value: unknown) => void) | undefined;
    mockSendNew.mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    const send = within(sheet).getByRole("button", { name: "Send pass" });
    send.focus();
    fireEvent.click(send);
    const working = await within(sheet).findByRole("button", { name: "Sending the pass…" });
    expect(working).toHaveProperty("disabled", false);
    expect(working.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(working);
    expect(within(sheet).getAllByRole("status").map((region) => region.textContent)).toContain("Sending the pass to Clyde Catering.");
    fireEvent.click(working);
    expect(mockSendNew).toHaveBeenCalledTimes(1);
    await act(async () => { land?.(sentPass()); await Promise.resolve(); });
  });

  it("does not send on Enter in a field", async () => {
    const sheet = await openSheet();
    fireEvent.submit(within(sheet).getByLabelText("Addressed to").closest("form") ?? sheet);
    expect(mockSendNew).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("says on the board what moved while the sheet was open: the Day Board's time wins", async () => {
    const sheet = await openSheet();
    const answer = sentPass();
    mockSendNew.mockResolvedValue({ ...answer, said: { ...answer.said, arrivals: [{ title: "Your arrival", window: "15:00, the front door" }] } });
    press("Send pass", sheet);
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toBe("Sent to Clyde Catering on Tue 1 Dec, 14:05. The arrival is 15:00, the front door now, so the email says that.");
    });
  });

  it("says that it is on its way, and then what became of it", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date(NOW), shouldAdvanceTime: true });
    const sheet = await openSheet();
    const going = { state: "going", sentAt: null } as const;
    mockSendNew.mockResolvedValue(sentPass(going));
    mockGetBoard.mockResolvedValue(emailingBoard({ passes: [pass({ id: NEW_PASS, emailed: emailed(going) })] }));
    press("Send pass", sheet);
    await waitFor(() => { expect(screen.getByRole("status").textContent).toBe("The email to Clyde Catering is on its way."); });
    await screen.findByRole("heading", { name: "Clyde Catering" });
    mockGetBoard.mockResolvedValue(emailingBoard({ passes: [pass({ id: NEW_PASS, emailed: emailed() })] }));
    await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
    await waitFor(() => { expect(screen.getByRole("status").textContent).toBe("Sent to Clyde Catering on Tue 1 Dec, 14:05."); });
  });

  it("in a test venue says that it goes to the venue's own address", async () => {
    const sheet = await openSheet(emailingBoard({ emailing: { refusal: null, testVenue: true, answersTo: "events@venue.test" } }));
    expect(within(sheet).getByText("This is a test venue, so it goes to the venue's own address and not to Clyde Catering.")).toBeTruthy();
    expect(within(sheet).queryByText(/^Goes to:/u)).toBeNull();
  });
});

describe("where the plan names nobody", () => {
  const unnamed = (over: Partial<SupplierPassBoard> = {}): SupplierPassBoard =>
    emailingBoard({ scope: emailingBoard().scope.map((item) => ({ ...item, supplierId: null })), ...over });

  it("opens on the supplier on file whose arrival is on the Day Board, with the part of their trade ticked", async () => {
    const sheet = await openSheet(unnamed());
    expect(within(sheet).getByLabelText<HTMLSelectElement>("Supplier").value).toBe(`supplier:${CATERER}`);
    expect(within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /Catering notes/u }).checked).toBe(true);
    expect(within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /Band load-in/u }).checked).toBe(false);
    expect(within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /Load-in access notes/u }).checked).toBe(false);
  });

  it("chooses nobody where that supplier has a pass already, or none is on the Day Board", async () => {
    const sheet = await openSheet(unnamed({ passes: [pass({ emailed: emailed() })] }));
    expect(within(sheet).getByLabelText<HTMLSelectElement>("Supplier").value).toBe("");
  });

  it("chooses nobody where two on file have that name, and tells them apart in the list", async () => {
    const [clyde, band] = emailingBoard().suppliers;
    if (clyde === undefined || band === undefined) throw new Error("the board has two suppliers");
    const other = { ...clyde, id: BAND, name: "clyde catering", contactName: "Sam", email: null };
    const sheet = await openSheet(unnamed({ suppliers: [clyde, other, { ...band, id: NEW_PASS }] }));
    const picker = within(sheet).getByLabelText<HTMLSelectElement>("Supplier");
    expect(picker.value).toBe("");
    expect([...picker.options].map((option) => option.text)).toEqual([
      "Choose who the pass is for", "Clyde Catering (bookings@clyde.example)", "clyde catering (Sam)", "The Ceilidh Collective", "Someone not on file",
    ]);
  });

  const notOnFile = (over: Partial<SupplierPassBoard> = {}): SupplierPassBoard => unnamed({
    suppliers: [], eventLines: { catering: [], arrivals: [{ id: ARRIVAL, supplierName: "Clyde Catering", category: "Caterer", arrivalWindow: "14:30, the side door" }] }, ...over,
  });

  it("opens on a firm that is not on file by its name on the Day Board, so that its address is all there is to type", async () => {
    const sheet = await openSheet(notOnFile());
    expect(within(sheet).getByLabelText<HTMLSelectElement>("Supplier").value).toBe("other");
    expect(within(sheet).getByLabelText<HTMLInputElement>("Their name or firm").value).toBe("Clyde Catering");
    expect(within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /Catering notes/u }).checked).toBe(true);
    expect(within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /Load-in access notes/u }).checked).toBe(false);
    expect(letter(sheet)).toContain("14:30, the side door");
    fireEvent.change(within(sheet).getByLabelText("Email address"), { target: { value: "bookings@clyde.example" } });
    mockSendNew.mockResolvedValue(sentPass());
    press("Send pass", sheet);
    await waitFor(() => { expect(newPress()).toMatchObject({ to: "bookings@clyde.example", pass: { supplierId: null, title: "Clyde Catering", eventLines: { arrivalId: ARRIVAL } } }); });
  });

  it("goes past a firm that has a page already, whoever is on file", async () => {
    const sheet = await openSheet(notOnFile({ passes: [pass({ supplierId: null, supplierName: null, emailed: emailed() })] }));
    expect(within(sheet).getByLabelText<HTMLSelectElement>("Supplier").value).toBe("");
  });
});

describe("a supplier with no address on file", () => {
  it("asks for one in the one field that stands only then, shows it back, and keeps it to this pass", async () => {
    const sheet = await openSheet(withoutAddress());
    const field = within(sheet).getByLabelText<HTMLInputElement>("Email address");
    expect(field.type).toBe("email");
    expect(within(sheet).getByText("No email address is on file for Clyde Catering. The one you type is kept on this pass and with its email, and nowhere else.")).toBeTruthy();
    fireEvent.change(field, { target: { value: " kitchen@clyde.example " } });
    expect(within(sheet).getByText("Goes to: kitchen@clyde.example")).toBeTruthy();
    mockSendNew.mockResolvedValue(sentPass());
    press("Send pass", sheet);
    await waitFor(() => { expect(newPress().to).toBe("kitchen@clyde.example"); });
  });

  it.each([
    ["nothing", "", "Type the email address it goes to."],
    ["two as one", "a@clyde.example, b@clyde.example", "That is more than one address. A pass goes to one: leave the one it should go to."],
    ["half of one", "bookings@clyde", "That is not a whole email address. It looks like bookings@firm.example, with no spaces."],
  ])("sends nothing to %s, says why at the field, and takes the keyboard there", async (_what, typed, why) => {
    const sheet = await openSheet(withoutAddress());
    const field = within(sheet).getByLabelText("Email address");
    fireEvent.change(field, { target: { value: typed } });
    press("Send pass", sheet);
    expect(mockSendNew).not.toHaveBeenCalled();
    expect(await said()).toBe(why);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field);
  });

  it("treats a record with two addresses written as one like a record with none", async () => {
    const two = emailingBoard({ suppliers: emailingBoard().suppliers.map((entry) => ({ ...entry, email: "a@clyde.example; b@clyde.example" })) });
    const sheet = await openSheet(two);
    expect(within(sheet).getByText("The address on file for Clyde Catering is not one that an email can go to. The one you type is kept on this pass and with its email, and nowhere else.")).toBeTruthy();
    expect(within(sheet).getByLabelText("Email address")).toBeTruthy();
  });

  it("copies the message instead, and says that it is not sent from here", async () => {
    const sheet = await openSheet(withoutAddress());
    mockCreate.mockResolvedValue({ pack: { id: NEW_PASS }, items: [{ title: "Catering notes", arrivalWindow: null }], shareTokens: [], acknowledgements: [] });
    mockLink.mockResolvedValue({ token: "t".repeat(43), shareUrl: `/supplier-share/${"t".repeat(43)}`, tokenPrefix: "tttttttt", pack: { id: NEW_PASS, expiresAt: "2026-12-12T23:00:00.000Z" } });
    press("Copy the message instead", sheet);
    expect(await screen.findByRole("heading", { name: "Pass ready for Clyde Catering" })).toBeTruthy();
    expect(screen.getByText(/^Not sent from here\. Copy the message and send it by text, WhatsApp or email\./u)).toBeTruthy();
    expect(mockSendNew).not.toHaveBeenCalled();
    expect(mockCreate.mock.calls[0]?.[0]).not.toHaveProperty("contactEmail");
  });
});

describe("what stops a press", () => {
  const held = (code: string, error: string, more: Record<string, unknown> = {}): ApiError =>
    new ApiError(409, error, code, undefined, { code, error, mayHaveGone: false, ...more });

  it("says that nobody can tell when no answer came, and sends the same letter again under the same key", async () => {
    const sheet = await openSheet();
    mockSendNew.mockRejectedValue(NO_ANSWER);
    press("Send pass", sheet);
    expect(await said()).toBe("No clear answer came, so nobody can tell yet whether the pass went. When the connection is back, press Send it again: it is the same letter, and they get it once.");
    const first = newPress();
    // Nothing of it can be changed: another pass would not be the same letter.
    expect(within(sheet).getByLabelText("Addressed to").closest("fieldset")).toHaveProperty("disabled", true);
    expect(within(sheet).queryByRole("button", { name: "Copy the message instead" })).toBeNull();
    mockSendNew.mockResolvedValue(sentPass({}, { replay: true }));
    press("Send it again", sheet);
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(newPress()).toEqual(first);
  });

  it("closed after a lost answer, has the board read again and says where to look", async () => {
    const sheet = await openSheet();
    mockSendNew.mockRejectedValue(NO_ANSWER);
    press("Send pass", sheet);
    await said();
    const readsBefore = mockGetBoard.mock.calls.length;
    fireEvent.click(within(sheet).getByRole("button", { name: "Close without sending again" }));
    await waitFor(() => { expect(mockGetBoard.mock.calls.length).toBeGreaterThan(readsBefore); });
    expect(screen.getByRole("status").textContent).toBe("No answer came about the pass for Clyde Catering. If it stands below, it was made, and its line says what became of the email.");
  });

  it("says that the email service gave no answer, and offers the same letter again", async () => {
    const sheet = await openSheet();
    mockSendNew.mockResolvedValue(sentPass({ state: "unknown", sentAt: null, canSendAgain: true }));
    press("Send pass", sheet);
    expect(await said()).toBe("No answer came from the email service: we cannot tell whether it went. Press Send it again: it is the same letter, and they get it once.");
    const first = newPress();
    press("Send it again", sheet);
    await waitFor(() => { expect(mockSendNew).toHaveBeenCalledTimes(2); });
    expect(newPress()).toEqual(first);
  });

  it("where the address was refused, keeps the pass that was made, opens the address, and sends that pass to the new one", async () => {
    const sheet = await openSheet();
    mockSendNew.mockResolvedValue(sentPass({ state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: true }));
    press("Send pass", sheet);
    expect(await said()).toBe("The email service refused it: check the address. The pass is made, and waits here until it is sent.");
    const field = within(sheet).getByLabelText<HTMLInputElement>("Email address");
    expect(field.value).toBe("bookings@clyde.example");
    await waitFor(() => { expect(document.activeElement).toBe(field); });
    fireEvent.change(field, { target: { value: "office@clyde.example" } });
    mockSendMade.mockResolvedValue(sentPass());
    press("Send pass", sheet);
    await waitFor(() => { expect(mockSendMade).toHaveBeenCalledTimes(1); });
    expect(mockSendMade.mock.calls[0]?.[0]).toBe(NEW_PASS);
    expect(madePress()).toMatchObject({ to: "office@clyde.example", seenEmail: EMAIL_ID, supersedesPackId: null });
    expect(mockSendNew).toHaveBeenCalledTimes(1);
  });

  it("tells of a colleague's pass for the same supplier, and sends only when it is pressed again, in the place of theirs", async () => {
    const sheet = await openSheet();
    const words = "Morag Kerr emailed Clyde Catering their pass since you opened this, so yours has not gone.";
    mockSendNew.mockRejectedValue(held("PASS_MADE_SINCE", words, { since: { packId: CATERER_PASS, what: "sent", at: MADE, byName: "Morag Kerr" } }));
    mockGetBoard.mockResolvedValue(emailingBoard({ passes: [pass({ emailed: emailed({ sentAt: MADE }) })] }));
    press("Send pass", sheet);
    expect(await said()).toBe(`${words} If you press Send pass now, the link they have stops opening and yours takes its place.`);
    await waitFor(() => { expect(letter(sheet)).toContain("This takes the place of the page we sent on 1 December: its link no longer opens."); });
    mockSendNew.mockResolvedValue(sentPass());
    press("Send pass", sheet);
    await waitFor(() => { expect(newPress()).toMatchObject({ seen: [CATERER_PASS], seenEmails: [EMAIL_ID], supersedesPackId: CATERER_PASS }); });
  });

  it("where the address was taken off the pass meanwhile, shows where it goes now, and sends there only when it is pressed again", async () => {
    await shown(emailingBoard({ passes: [pass({ contactEmail: "rowan@home.example", emailed: emailed({}, { to: "rowan@home.example" }) })] }));
    fireEvent.click(await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Goes to: rowan@home.example")).toBeTruthy();
    const words = "The address was taken off this pass since you opened this, so yours has not gone.";
    mockSendMade.mockRejectedValue(held("PASS_ADDRESS_CHANGED", words, { to: null }));
    mockGetBoard.mockResolvedValue(emailingBoard({ passes: [pass({ contactEmail: null, contactName: null, emailed: emailed({}, { to: null }) })] }));
    press("Send pass", sheet);
    expect(await said()).toBe(`${words} Look at where it goes now, then press Send pass.`);
    expect(madePress()).toMatchObject({ to: "rowan@home.example", seenAddress: "rowan@home.example" });
    await waitFor(() => { expect(within(sheet).getByText("Goes to: bookings@clyde.example")).toBeTruthy(); });
    mockSendMade.mockResolvedValue(sentPass({}, { packId: CATERER_PASS }));
    press("Send pass", sheet);
    await waitFor(() => { expect(madePress()).toMatchObject({ to: "bookings@clyde.example", seenAddress: null }); });
  });

  it("asks for the address again where it was taken off a pass that this sheet has just made", async () => {
    const sheet = await openSheet(withoutAddress());
    fireEvent.change(within(sheet).getByLabelText("Email address"), { target: { value: "rowan@home.example" } });
    mockSendNew.mockResolvedValue(sentPass({ state: "not_sent", sentAt: null, why: "service_busy", canSendAgain: true }));
    press("Send pass", sheet);
    await said();
    mockSendMade.mockRejectedValue(held("PASS_ADDRESS_CHANGED", "The address was taken off this pass since you opened this, so yours has not gone.", { to: null }));
    press("Send pass", sheet);
    await waitFor(() => { expect(within(sheet).getByLabelText<HTMLInputElement>("Email address").value).toBe(""); });
    expect(madePress()).toMatchObject({ to: "rowan@home.example", seenAddress: "rowan@home.example" });
    fireEvent.change(within(sheet).getByLabelText("Email address"), { target: { value: "kitchen@clyde.example" } });
    mockSendMade.mockResolvedValue(sentPass());
    press("Send pass", sheet);
    await waitFor(() => { expect(madePress()).toMatchObject({ to: "kitchen@clyde.example", seenAddress: null }); });
  });

  it("shows the address in the record now, and sends to it only when it is pressed again", async () => {
    const sheet = await openSheet();
    mockSendNew.mockRejectedValue(held("SUPPLIER_ADDRESS_CHANGED", "The address on file for Clyde Catering is new@clyde.example now, so yours has not gone.", { to: "new@clyde.example" }));
    press("Send pass", sheet);
    expect(await said()).toBe("The address on file for Clyde Catering is new@clyde.example now, so yours has not gone. Press Send pass to send it there.");
    expect(within(sheet).getByText("Goes to: new@clyde.example")).toBeTruthy();
    mockSendNew.mockResolvedValue(sentPass());
    press("Send pass", sheet);
    await waitFor(() => { expect(newPress().to).toBe("new@clyde.example"); });
  });

  it("notices by itself that the plan was compiled again under the open sheet, and sends nothing from the older one", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: new Date(NOW), shouldAdvanceTime: true });
    const sheet = await openSheet();
    expect(within(sheet).getByRole("button", { name: "Send pass" })).toBeTruthy();
    mockGetBoard.mockResolvedValue(emailingBoard({ handoff: { id: "00000000-0000-4000-8000-00000000d002", compiledAt: NOW } }));
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    expect(await said()).toBe("The plan was compiled again since you opened this. Nothing has been sent.");
    expect(within(sheet).queryByRole("button", { name: "Send pass" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Open it on the new plan" })).toBeTruthy();
    expect(mockSendNew).not.toHaveBeenCalled();
  });

  it("opens the sheet again on the plan as it was compiled since", async () => {
    const sheet = await openSheet();
    mockSendNew.mockRejectedValue(held("PLAN_COMPILED_SINCE", "The plan was compiled again since you opened this, so yours has not gone.", { compiledAt: NOW }));
    press("Send pass", sheet);
    expect(await said()).toBe("The plan was compiled again since you opened this, so yours has not gone.");
    expect(within(sheet).queryByRole("button", { name: "Send pass" })).toBeNull();
    const fresh = "00000000-0000-4000-8000-00000000d002";
    mockGetBoard.mockResolvedValue(emailingBoard({ handoff: { id: fresh, compiledAt: NOW } }));
    press("Open it on the new plan", sheet);
    mockSendNew.mockResolvedValue(sentPass());
    await waitFor(() => { expect(screen.queryByRole("alert")).toBeNull(); });
    press("Send pass", await screen.findByRole("dialog", { name: "Issue pass" }));
    await waitFor(() => { expect(newPress().pass.handoffPackId).toBe(fresh); });
  });

  it.each([
    [401, "UNAUTHORIZED", "Your sign-in has ended, so the pass has not gone. Sign in again in another tab, then press Send pass: what you chose stays here."],
    [403, "FORBIDDEN", "Only the events team can send passes, so the pass has not gone. Ask one of them to send it."],
    [429, "RATE_LIMITED", "Too much was asked of Venviewer in a short time, so the pass has not gone. Wait a minute, then press Send pass."],
    [503, "SIGN_IN_UNAVAILABLE", "Venviewer could not check your sign-in just now, so the pass has not gone. Wait a minute, then press Send pass."],
    [400, "VALIDATION_ERROR", "Venviewer could not take the pass as it is, so the pass has not gone."],
  ])("keeps what was chosen and says why on %i", async (status, code, words) => {
    const sheet = await openSheet();
    mockSendNew.mockRejectedValue(new ApiError(status, "Refused", code));
    press("Send pass", sheet);
    expect(await said()).toBe(words);
    expect(within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /Catering notes/u }).checked).toBe(true);
    expect(within(sheet).getByRole("button", { name: "Send pass" })).toBeTruthy();
  });

  it("does not say that it has not gone when a refusal follows a lost answer", async () => {
    const sheet = await openSheet();
    mockSendNew.mockRejectedValueOnce(NO_ANSWER).mockRejectedValueOnce(new ApiError(401, "Expired", "UNAUTHORIZED"));
    press("Send pass", sheet);
    await said();
    press("Send it again", sheet);
    await waitFor(async () => {
      expect(await said()).toBe("Your sign-in has ended, so nobody can tell yet whether the pass went. Sign in again in another tab, then press Send it again: what you chose stays here.");
    });
    expect(within(sheet).getByRole("button", { name: "Send it again" })).toBeTruthy();
  });

  it("gives the venue's own limit in the API's words, and leaves the message to copy", async () => {
    const sheet = await openSheet();
    const words = "Your venue has emailed 30 passes in the last hour, so this one has not gone. Try again in a little while.";
    mockSendNew.mockRejectedValue(new ApiError(429, words, "TOO_MANY_PASS_EMAILS"));
    press("Send pass", sheet);
    expect(await said()).toBe(words);
    expect(within(sheet).getByRole("button", { name: "Copy the message instead" })).toBeTruthy();
  });

  it("says that nothing can be emailed from here, and leaves only the message", async () => {
    const error = "This event was cancelled, so no pass goes to a supplier from here. Copy the message and send it from the venue's own mailbox.";
    const sheet = await openSheet(emailingBoard({ emailing: { refusal: { code: "EVENT_ENDED", error }, testVenue: false, answersTo: "events@venue.test" } }));
    expect(within(sheet).getByText(error)).toBeTruthy();
    expect(within(sheet).queryByRole("button", { name: "Send pass" })).toBeNull();
    expect(within(sheet).queryByRole("group", { name: "The email" })).toBeNull();
    expect(within(sheet).getByRole("button", { name: "Copy the message instead" })).toBeTruthy();
  });
});

describe("a pass that was made and not sent", () => {
  const draft = pass({ status: "draft", live: false, issuedAt: null, link: null, emailed: null });

  it("is marked so on the board and offers Send, which sends that pass", async () => {
    await shown(emailingBoard({ passes: [draft] }));
    expect(await screen.findByText("Not sent yet")).toBeTruthy();
    press("Send Clyde Catering's pass");
    const sheet = await screen.findByRole("dialog", { name: "Send Clyde Catering's pass" });
    expect(within(sheet).getByText("Goes to: bookings@clyde.example")).toBeTruthy();
    expect(letter(sheet)).toContain("Your brief for Saturday 5 December: Trades Hall Glasgow");
    mockSendMade.mockResolvedValue(sentPass({}, { packId: CATERER_PASS }));
    press("Send pass", sheet);
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(mockSendMade.mock.calls[0]?.[0]).toBe(CATERER_PASS);
    expect(madePress()).toMatchObject({ to: "bookings@clyde.example", seenEmail: null, supersedesPackId: null });
  });

  it("copied by hand, is said not to have been sent from here, and can still be sent", async () => {
    await shown(emailingBoard({ passes: [pass({ emailed: null })] }));
    expect(await screen.findByText("Copied, not sent from here")).toBeTruthy();
    press("Send Clyde Catering's pass");
    const sheet = await screen.findByRole("dialog", { name: "Send Clyde Catering's pass" });
    expect(letter(sheet)).toContain("If you have an earlier link from us for this event, it no longer opens: this one takes its place.");
    expect(within(sheet).getByText("The link they may have stops opening as soon as this one goes.")).toBeTruthy();
  });

  it("goes again to where it went, with the email the page knew of", async () => {
    await shown(emailingBoard({ passes: [pass({ contactEmail: "office@clyde.example", emailed: emailed({}, { to: "office@clyde.example" }) })] }));
    fireEvent.click(await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" }));
    const sheet = await screen.findByRole("dialog", { name: "Send Clyde Catering's pass again" });
    expect(within(sheet).getByText("Goes to: office@clyde.example")).toBeTruthy();
    mockSendMade.mockResolvedValue(sentPass({}, { packId: CATERER_PASS }));
    press("Send pass", sheet);
    await waitFor(() => { expect(madePress()).toMatchObject({ to: "office@clyde.example", seenEmail: EMAIL_ID }); });
  });

  it("goes to another address on a press where the email service took a wrong one", async () => {
    await shown(emailingBoard({ passes: [pass({ contactEmail: "bookings@clide.example", emailed: emailed({}, { to: "bookings@clide.example" }) })] }));
    fireEvent.click(await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("Goes to: bookings@clide.example")).toBeTruthy();
    // Their record was mended since: it is said, and what is offered first.
    expect(within(sheet).getByText("Their record has bookings@clyde.example now.")).toBeTruthy();
    press("Send it to another address", sheet);
    const field = within(sheet).getByLabelText<HTMLInputElement>("Email address");
    expect(field.value).toBe("bookings@clyde.example");
    expect(document.activeElement).toBe(field);
    expect(within(sheet).queryByRole("button", { name: "Send it to another address" })).toBeNull();
    fireEvent.change(field, { target: { value: "kitchen@clyde.example" } });
    mockSendMade.mockResolvedValue(sentPass({}, { packId: CATERER_PASS }));
    press("Send pass", sheet);
    await waitFor(() => { expect(madePress()).toMatchObject({ to: "kitchen@clyde.example", seenAddress: "bookings@clide.example" }); });
  });

  it("starts from the address it went to where their record has no other, and a new pass goes where the record says", async () => {
    await shown(emailingBoard({ passes: [pass({ emailed: emailed() })] }));
    fireEvent.click(await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).queryByText(/^Their record has/u)).toBeNull();
    press("Send it to another address", sheet);
    expect(within(sheet).getByLabelText<HTMLInputElement>("Email address").value).toBe("bookings@clyde.example");
    cleanup();
    expect(within(await openSheet()).queryByRole("button", { name: "Send it to another address" })).toBeNull();
  });

  it("says that the event has moved on from it, and leads to a fresh one", async () => {
    const changed = [{ kind: "arrival" as const, title: "Your arrival", said: "14:30, the side door", now: "16:00, the front door" }];
    await shown(emailingBoard({ passes: [pass({ emailed: emailed(), eventLines: { arrivalId: ARRIVAL, changed } })] }));
    fireEvent.click(await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" }));
    const sheet = await screen.findByRole("dialog", { name: "Send Clyde Catering's pass again" });
    expect(sheet.textContent).toContain("The event has changed since this pass was made. Arrival: the pass says “14:30, the side door” Now: “16:00, the front door”");
    expect(sheet.textContent).toContain("Their page keeps what the pass was made with and tells them to ask which to go by. A fresh pass says what stands now.");
    press("Make a fresh pass", sheet);
    expect(await screen.findByRole("dialog", { name: "Fresh pass for Clyde Catering" })).toBeTruthy();
  });

  it("is said to replace the page they have, though the one in between never went", async () => {
    const first = pass({ status: "revoked", live: false, revokedAt: NOW, emailed: emailed({ sentAt: MADE }) });
    const second = pass({ id: NEW_PASS, createdAt: NOW, emailed: emailed({ state: "not_sent", sentAt: null, why: "service_busy", canSendAgain: true }, { id: NEW_PASS }) });
    await shown(emailingBoard({ passes: [second, first] }));
    fireEvent.click(await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" }));
    expect(letter(await screen.findByRole("dialog"))).toContain("This takes the place of the page we sent on 1 December: its link no longer opens.");
  });

  it("is not offered to go again while its email is on its way", async () => {
    await shown(emailingBoard({ passes: [pass({ emailed: emailed({ state: "going", sentAt: null }) })] }));
    const again = await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" });
    expect(again.getAttribute("aria-disabled")).toBe("true");
    // The keyboard may stand on it: it is never taken from under it.
    expect(again).toHaveProperty("disabled", false);
    fireEvent.click(again);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("whose address was refused asks for another, unless the record has a new one", async () => {
    const refused = pass({ emailed: emailed({ state: "not_sent", sentAt: null, why: "address_refused", canSendAgain: true }) });
    await shown(emailingBoard({ passes: [refused] }));
    fireEvent.click(await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" }));
    expect(within(await screen.findByRole("dialog")).getByLabelText<HTMLInputElement>("Email address").value).toBe("bookings@clyde.example");
    cleanup();
    await shown(emailingBoard({ passes: [refused], suppliers: emailingBoard().suppliers.map((entry) => ({ ...entry, email: "new@clyde.example" })) }));
    fireEvent.click(await screen.findByRole("button", { name: "Send again: Clyde Catering's pass" }));
    expect(within(await screen.findByRole("dialog")).getByText("Goes to: new@clyde.example")).toBeTruthy();
  });

  it("withdrawn meanwhile, offers a fresh one", async () => {
    await shown(emailingBoard({ passes: [draft] }));
    press("Send Clyde Catering's pass");
    const sheet = await screen.findByRole("dialog");
    mockSendMade.mockRejectedValue(new ApiError(409, "Refused", "PASS_WITHDRAWN", undefined, { code: "PASS_WITHDRAWN", error: "This pass was withdrawn, so yours has not gone.", mayHaveGone: false }));
    mockGetBoard.mockResolvedValue(emailingBoard({ passes: [pass({ status: "revoked", live: false, revokedAt: NOW, emailed: null })] }));
    press("Send pass", sheet);
    expect(await said()).toBe("This pass was withdrawn, so yours has not gone.");
    expect(within(sheet).queryByRole("button", { name: "Send pass" })).toBeNull();
    press("Make a fresh pass", sheet);
    expect(await screen.findByRole("dialog", { name: "Fresh pass for Clyde Catering" })).toBeTruthy();
  });
});

describe("with an API that does not email passes yet", () => {
  it("keeps the sheet and the board as they were", async () => {
    const { emailing: _emailing, ...older } = emailingBoard({ passes: [pass({ id: CATERER_PASS })] });
    const sheet = await openSheet(older);
    expect(within(sheet).getByRole("button", { name: "Make the pass" })).toBeTruthy();
    expect(within(sheet).queryByRole("button", { name: "Send pass" })).toBeNull();
    expect(screen.getByText("Link ready")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New link" })).toBeTruthy();
  });
});

describe("coming from the first screen", () => {
  it("has the keyboard at the passes, a press from Issue pass, and leaves the page alone otherwise", async () => {
    await shown(emailingBoard());
    expect(document.activeElement).toBe(document.body);
    cleanup();
    mockGetBoard.mockResolvedValue(emailingBoard());
    render(<SupplierPassesSection eventId={EVENT_ID} came />);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Supplier passes" }));
    expect(await screen.findByRole("button", { name: "Issue pass" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Supplier passes" }));
  });
});
