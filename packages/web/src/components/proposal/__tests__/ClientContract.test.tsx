import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CONTRACT_CONSENT_STATEMENT, type ClientContractView, type ContractDocument, type Schedule } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { ClientContract, contractPreparedWords } from "../ClientContract.js";
import type { StandingAcceptance } from "../proposal-document-format.js";
import { AROUND_THE_DAY, PRICE, THREE_PAYMENTS, THREE_UNDATED } from "../../../test/agreed-payments.js";
import { VAT_ADDED } from "../../../test/quote-with-vat.js";

const { mockGet, mockSign, mockRecord } = vi.hoisted(() => ({ mockGet: vi.fn(), mockSign: vi.fn(), mockRecord: vi.fn() }));
vi.mock("../../../api/contracts.js", () => ({ getShareContract: mockGet, signShareContract: mockSign }));
vi.mock("../../../api/agreements.js", () => ({ getShareAgreementRecord: mockRecord }));

// ---------------------------------------------------------------------------
// The client's contract (Plan 19 L5): the document to read, a name typed and
// the statement ticked to sign, what the record keeps said before signing,
// and a contract changed while the page was open refused with the new one
// shown and the typed name kept.
// ---------------------------------------------------------------------------

const TOKEN = "a".repeat(43);
const DOCUMENT: ContractDocument = {
  schemaVersion: "venviewer.contract.v1",
  contractVersion: 1,
  preparedAt: "2026-10-27T10:00:00.000Z",
  venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street, Glasgow G1 1UH" },
  client: { name: "Ada Client", email: "ada@example.test" },
  proposal: { title: "Autumn gala", version: 1, versionHash: "b".repeat(64) },
  event: { eventDate: "2026-12-05", guestCount: 180, occasion: "gala", roomName: "Grand Hall", roomSlug: "grand-hall" },
  quote: { quoteId: null, currency: "GBP", lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 250_000, lineTotalMinor: 250_000 }], subtotalMinor: 250_000, totalMinor: 250_000 },
  terms: "1. The deposit is 25% of the hire fee.",
};
const HASH = "c".repeat(64);
const view = (overrides: Partial<NonNullable<ClientContractView["contract"]>> = {}): ClientContractView => ({
  consentStatement: CONTRACT_CONSENT_STATEMENT,
  contract: { version: 1, document: DOCUMENT, documentHash: HASH, signature: null, signable: true, ...overrides },
});

// The venue has written no signature down, unless a case says that it has.
beforeEach(() => { mockGet.mockReset(); mockSign.mockReset(); mockRecord.mockReset(); mockRecord.mockResolvedValue(null); });
afterEach(() => { cleanup(); });

describe("the client's contract", () => {
  it("says which version it is and the proposal it embodies", () => {
    expect(contractPreparedWords(1, DOCUMENT, { version: 1, byVenue: false, on: null }))
      .toBe("Version 1 of the contract, prepared 27 October 2026, for the proposal you accepted (version 1).");
  });

  it("never tells a client that they accepted what the venue wrote down, nor whose word another version's acceptance was", () => {
    expect(contractPreparedWords(1, DOCUMENT, { version: 1, byVenue: true, on: null }))
      .toBe("Version 1 of the contract, prepared 27 October 2026, for the proposal the venue recorded as accepted (version 1).");
    for (const acceptance of [{ version: 2, byVenue: true, on: null }, { version: 2, byVenue: false, on: null }, null]) {
      expect(contractPreparedWords(1, DOCUMENT, acceptance)).toBe("Version 1 of the contract, prepared 27 October 2026, for version 1 of the proposal.");
    }
  });

  it("says for how many guests each line of the price it binds is, once the client guarantees a number", async () => {
    const quote = { quoteId: null, currency: "GBP" as const, subtotalMinor: 785_000, totalMinor: 785_000, lineItems: [
      { description: "Dinner", quantity: 100, unitAmountMinor: 6_500, lineTotalMinor: 650_000 },
      { description: "Evening rolls", quantity: 150, unitAmountMinor: 900, lineTotalMinor: 135_000 },
    ] };
    mockGet.mockResolvedValue(view({ document: { ...DOCUMENT, event: { ...DOCUMENT.event, guestsGuaranteed: 150 }, quote } }));
    render(<ClientContract token={TOKEN} />);
    const document = await screen.findByTestId("contract-document");
    expect(document.textContent).toContain("180 expected, 150 guaranteed");
    // Dinner is for 100 and the rolls for 150: nothing is said of the whole price.
    expect(document.textContent).toContain("Price£7,850.00, as quoted in version 1Dinner × 100: £6,500.00Evening rolls × 150: £1,350.00Terms");
    expect(document.textContent).not.toContain("Priced for");
  });

  it("says what of the price it binds is VAT, and each line as the client pays it", async () => {
    mockGet.mockResolvedValue(view({ document: { ...DOCUMENT, quote: VAT_ADDED } }));
    render(<ClientContract token={TOKEN} />);
    expect((await screen.findByTestId("contract-document")).textContent).toContain("Price£1,506.00, including £176.00 VAT, as quoted in version 1Terms");
    cleanup();
    mockGet.mockResolvedValue(view({ document: { ...DOCUMENT, event: { ...DOCUMENT.event, guestsGuaranteed: 40 }, quote: VAT_ADDED } }));
    render(<ClientContract token={TOKEN} />);
    expect((await screen.findByTestId("contract-document")).textContent)
      .toContain("Price£1,506.00, including £176.00 VAT, as quoted in version 1Meeting room: £450.00 (no\u00a0VAT)Lunch × 40: £888.00Technician × 4: £168.00Terms");
  });

  it("says when the price it binds is to be paid, straight after it, and what a day that had passed at the yes means", async () => {
    // Prepared long after the yes, when every one of these days had passed.
    const reads = async (schedule: Schedule, page: { readonly acceptance?: StandingAcceptance; readonly eventDay?: string | null } = {}): Promise<string | null> => {
      cleanup();
      mockGet.mockResolvedValue(view({ document: { ...DOCUMENT, quote: PRICE, schedule, preparedAt: "2027-09-10T09:00:00.000Z" } }));
      render(<ClientContract token={TOKEN} {...page} />);
      return (await screen.findByTestId("contract-document")).textContent;
    };
    const yes = (on: string | null, over: Partial<StandingAcceptance> = {}): { readonly acceptance: StandingAcceptance } => ({ acceptance: { version: 1, byVenue: false, on, ...over } });
    expect(await reads(THREE_PAYMENTS, yes("2027-04-06"))).toContain("Price£12,889.80, as quoted in version 1"
      + "PaymentsDeposit, on acceptance: £3,222.45Second payment, by 6 April 2027: £6,444.90Balance, by 22 May 2027: £3,222.45Terms");
    const around = "Second payment, on the day of the event, 5 June 2027: £3,222.45Balance, by 19 June 2027: £3,222.45";
    expect(await reads(AROUND_THE_DAY, yes("2027-04-01"))).toContain(`${around}A payment whose day had passed when the proposal was accepted, on 1 April 2027, became due that day.Terms`);
    expect(await reads(AROUND_THE_DAY, yes("2027-04-01", { byVenue: true }))).toContain(`${around}A payment whose day had passed by 1 April 2027, when the acceptance was recorded, became due that day.Terms`);
    // Of a day of the yes that the page does not know, or one that was to another version, nothing is said.
    for (const page of [{}, yes(null), yes("2027-04-01", { version: 2 })]) expect(await reads(AROUND_THE_DAY, page)).toContain(`${around}Terms`);
    const counted = "Balance, 14 days before the event: £3,222.45";
    expect(await reads(THREE_UNDATED, { eventDay: null })).toContain(`${counted}These days are counted once the event has a date.Terms`);
    expect(await reads(THREE_UNDATED, { eventDay: "2027-06-05" })).toContain("Second payment, by 6 April 2027: £6,444.90Balance, by 22 May 2027: £3,222.45Terms");
    expect(await reads(THREE_UNDATED)).toContain(`${counted}Terms`);
  });

  it("reads to the letter as it did where it was prepared before a number could be guaranteed", async () => {
    mockGet.mockResolvedValue(view());
    render(<ClientContract token={TOKEN} />);
    expect((await screen.findByTestId("contract-document")).textContent).toBe("BetweenTrades Hall Glasgow, 85 Glassford Street, Glasgow G1 1UH"
      + "AndAda Client (ada@example.test)DateSaturday 5 December 2026Guests180OccasiongalaRoomGrand Hall"
      + `Price£2,500.00, as quoted in version 1Terms1. The deposit is 25% of the hire fee.Document fingerprint (SHA-256): ${HASH}`);
  });

  it("shows the document, the record a signature keeps, and signs with the name and the statement", async () => {
    mockGet.mockResolvedValueOnce(view()).mockResolvedValue(view({ signature: { signerName: "Ada Client", signedAt: "2026-10-27T11:00:00.000Z" } }));
    mockSign.mockResolvedValue({ signerName: "Ada Client", signedAt: "2026-10-27T11:00:00.000Z", already: false });
    render(<ClientContract token={TOKEN} />);
    const document = await screen.findByTestId("contract-document");
    expect(document.textContent).toContain("Ada Client (ada@example.test)");
    expect(document.textContent).toContain("£2,500.00, as quoted in version 1");
    expect(document.textContent).toContain("1. The deposit is 25% of the hire fee.");
    expect(document.textContent).toContain(HASH);
    expect(screen.getByText(/your email \(ada@example\.test\), the date and time/u)).toBeTruthy();
    expect(screen.getByText(CONTRACT_CONSENT_STATEMENT)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Your full name"), { target: { value: "  Ada Client " } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("sign-contract"));
    await waitFor(() => { expect(mockSign).toHaveBeenCalledWith(TOKEN, { contractVersion: 1, documentHash: HASH, signerName: "Ada Client", consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT }); });
    expect((await screen.findByTestId("contract-signed")).textContent).toBe("Signed by Ada Client on 27 October 2026.");
    expect(screen.queryByTestId("contract-sign")).toBeNull();
  });

  it("asks for the name and the tick before anything is sent", async () => {
    mockGet.mockResolvedValue(view());
    render(<ClientContract token={TOKEN} />);
    fireEvent.click(await screen.findByTestId("sign-contract"));
    expect((await screen.findByRole("alert")).textContent).toBe("Please type your full name to sign.");
    fireEvent.change(screen.getByLabelText("Your full name"), { target: { value: "Ada Client" } });
    fireEvent.click(screen.getByTestId("sign-contract"));
    expect((await screen.findByRole("alert")).textContent).toBe("Please tick the statement to sign.");
    expect(mockSign).not.toHaveBeenCalled();
  });

  it("refuses a contract changed while the page was open, shows the new one, and keeps the name", async () => {
    const changed: ContractDocument = { ...DOCUMENT, contractVersion: 2, terms: `${DOCUMENT.terms}\n2. Music ends at midnight.` };
    mockGet.mockResolvedValueOnce(view()).mockResolvedValue(view({ version: 2, document: changed, documentHash: "d".repeat(64) }));
    mockSign.mockRejectedValue(new ApiError(409, "changed", "CONTRACT_VERSION_CHANGED"));
    render(<ClientContract token={TOKEN} />);
    fireEvent.change(await screen.findByLabelText("Your full name"), { target: { value: "Ada Client" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("sign-contract"));
    expect((await screen.findByRole("alert")).textContent).toContain("changed the contract after you opened this page");
    expect(await screen.findByText(/2\. Music ends at midnight\./u)).toBeTruthy();
    const name = screen.getByLabelText("Your full name");
    expect(name instanceof HTMLInputElement && name.value).toBe("Ada Client");
    const box = screen.getByRole("checkbox");
    expect(box instanceof HTMLInputElement && !box.checked).toBe(true);
    expect(screen.getByTestId("sign-contract").textContent).toBe("Sign version 2");
  });

  // -------------------------------------------------------------------------
  // The answer to signing is the record itself; when it is lost, only the
  // contract read again can say whether the signature is there.
  // -------------------------------------------------------------------------

  const signWith = async (): Promise<void> => {
    fireEvent.change(await screen.findByLabelText("Your full name"), { target: { value: "Ada Client" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("sign-contract"));
  };
  const lost = new ApiError(0, "Network error", "NETWORK_ERROR");
  const SIGNED = { signerName: "Ada Client", signedAt: "2026-10-27T11:00:00.000Z" };

  it("shows the signature the venue recorded when the contract cannot be read again after it", async () => {
    mockGet.mockResolvedValueOnce(view()).mockRejectedValue(lost);
    mockSign.mockResolvedValue({ ...SIGNED, already: false });
    render(<ClientContract token={TOKEN} />);
    await signWith();
    const sentence = await screen.findByTestId("contract-signed");
    expect(sentence.textContent).toBe("Signed by Ada Client on 27 October 2026.");
    await waitFor(() => { expect(document.activeElement).toBe(sentence); });
    expect(screen.queryByTestId("contract-sign")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["the connection drops", lost],
    ["a gateway gives up", new ApiError(504, "Gateway timeout", "HTTP_504")],
    ["the answer cannot be read", new ApiError(200, "Unreadable", "RESPONSE_VALIDATION_ERROR")],
  ])("shows the signature that is there though %s", async (_why, failure) => {
    mockGet.mockResolvedValueOnce(view()).mockResolvedValue(view({ signature: SIGNED }));
    mockSign.mockRejectedValue(failure);
    render(<ClientContract token={TOKEN} />);
    await signWith();
    const sentence = await screen.findByTestId("contract-signed");
    expect(sentence.textContent).toBe("Signed by Ada Client on 27 October 2026.");
    await waitFor(() => { expect(document.activeElement).toBe(sentence); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing was signed only once the contract says so, and keeps the name and the tick", async () => {
    mockGet.mockResolvedValue(view());
    mockSign.mockRejectedValue(lost);
    render(<ClientContract token={TOKEN} />);
    await signWith();
    expect((await screen.findByRole("alert")).textContent).toBe("Your signature did not reach the venue team. Nothing was signed. Please try again.");
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText<HTMLInputElement>("Your full name").value).toBe("Ada Client");
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(true);
    expect(screen.queryByTestId("contract-check-again")).toBeNull();
  });

  it("says it cannot tell when the contract cannot be read either, and finds the signature on another look", async () => {
    mockGet.mockResolvedValueOnce(view()).mockRejectedValueOnce(lost).mockRejectedValueOnce(lost).mockResolvedValue(view({ signature: SIGNED }));
    mockSign.mockRejectedValue(lost);
    render(<ClientContract token={TOKEN} />);
    await signWith();
    const words = "This page lost its connection, so it cannot tell whether your signature reached the venue team. Check again once you are back online. A version can only be signed once.";
    expect((await screen.findByRole("alert")).textContent).toBe(words);
    fireEvent.click(await screen.findByTestId("contract-check-again"));
    await waitFor(() => { expect(mockGet).toHaveBeenCalledTimes(3); });
    // The button stays where the keyboard is while the contract is read.
    await waitFor(() => { expect(screen.getByTestId("contract-check-again").getAttribute("aria-disabled")).toBe("false"); });
    expect(screen.getByRole("alert").textContent).toBe(words);
    fireEvent.click(screen.getByTestId("contract-check-again"));
    expect((await screen.findByTestId("contract-signed")).textContent).toBe("Signed by Ada Client on 27 October 2026.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("contract-check-again")).toBeNull();
  });

  it("shows the newer version, untick and all, when that is what a lost answer's read finds", async () => {
    const changed: ContractDocument = { ...DOCUMENT, contractVersion: 2, terms: `${DOCUMENT.terms}\n2. Music ends at midnight.` };
    mockGet.mockResolvedValueOnce(view()).mockResolvedValue(view({ version: 2, document: changed, documentHash: "d".repeat(64) }));
    mockSign.mockRejectedValue(lost);
    render(<ClientContract token={TOKEN} />);
    await signWith();
    expect((await screen.findByRole("alert")).textContent).toContain("changed the contract after you opened this page");
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  });

  it("says a try past the hour's limit signed nothing, and to try later", async () => {
    mockGet.mockResolvedValue(view());
    mockSign.mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    render(<ClientContract token={TOKEN} />);
    await signWith();
    expect((await screen.findByRole("alert")).textContent)
      .toBe("Nothing was signed: too many tries were made from your connection in the last hour. Please try again later, or contact the venue team.");
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it("offers no signature the venue's link can no longer take", async () => {
    mockGet.mockResolvedValue(view({ signable: false }));
    render(<ClientContract token={TOKEN} />);
    expect((await screen.findByTestId("contract-not-signable")).textContent).toContain("can no longer be signed here");
    expect(screen.getByTestId("contract-document")).toBeTruthy();
    expect(screen.queryByTestId("contract-sign")).toBeNull();
  });

  it("says it cannot tell, and does not just vanish, when the link has closed before a lost answer could be looked for", async () => {
    mockGet.mockResolvedValueOnce(view()).mockResolvedValue(null);
    mockSign.mockRejectedValue(lost);
    render(<ClientContract token={TOKEN} />);
    await signWith();
    const words = await screen.findByText("This page can no longer show the contract, so it cannot tell whether your signature reached the venue team. Please contact them.");
    await waitFor(() => { expect(document.activeElement).toBe(words); });
    expect(screen.queryByTestId("contract-sign")).toBeNull();
  });

  it("does not ask for another try on a link that has closed", async () => {
    mockGet.mockResolvedValueOnce(view()).mockResolvedValue(null);
    mockSign.mockRejectedValue(new ApiError(404, "Not found", "NOT_FOUND"));
    render(<ClientContract token={TOKEN} />);
    await signWith();
    expect(await screen.findByText("This contract can no longer be signed here. Please contact the venue team.")).toBeTruthy();
    expect(screen.getByTestId("client-contract").textContent).not.toContain("try again");
  });

  /** What only paper shows: the form does not print, so where the signature stands has to. */
  const onPaper = (): readonly (string | null)[] => Array.from(document.querySelectorAll(".pd-printed-standing"), (line) => line.textContent);

  // The page's own clock at each read: paper says when that was, on the venue's clock (GMT by then).
  const readAt = (iso: string): void => { vi.spyOn(Date, "now").mockReturnValue(Date.parse(iso)); };
  afterEach(() => { vi.restoreAllMocks(); });

  it("says on paper that it was not signed at the last read, that the page could not tell, or who signed it", async () => {
    readAt("2026-10-27T14:05:00.000Z");
    mockGet.mockResolvedValueOnce(view()).mockRejectedValueOnce(lost).mockResolvedValue(view({ signature: SIGNED }));
    mockSign.mockRejectedValue(lost);
    render(<ClientContract token={TOKEN} />);
    await screen.findByTestId("contract-sign");
    expect(onPaper()).toEqual(["Not signed when this page last read it, on 27 October 2026 at 14:05."]);
    // Printed later, it is still what the page read at 14:05.
    readAt("2026-10-27T16:40:00.000Z");
    fireEvent.change(screen.getByLabelText("Your full name"), { target: { value: "Ada" } });
    expect(onPaper()).toEqual(["Not signed when this page last read it, on 27 October 2026 at 14:05."]);
    await signWith();
    await screen.findByTestId("contract-check-again");
    expect(onPaper()).toEqual(["When this was printed, the page could not tell whether this contract had been signed."]);
    fireEvent.click(screen.getByTestId("contract-check-again"));
    expect((await screen.findByTestId("contract-signed")).textContent).toBe("Signed by Ada Client on 27 October 2026.");
    expect(onPaper()).toEqual([]);
  });

  it("says on paper that a contract which can no longer be signed was not signed at the last read", async () => {
    readAt("2026-10-27T14:05:00.000Z");
    mockGet.mockResolvedValue(view({ signable: false }));
    render(<ClientContract token={TOKEN} />);
    await screen.findByTestId("contract-not-signable");
    expect(onPaper()).toEqual(["Not signed when this page last read it, on 27 October 2026 at 14:05."]);
  });

  // -------------------------------------------------------------------------
  // Signed on paper, by email or by phone, and written down by the venue: the
  // page says what is on record, and asks for no signature.
  // -------------------------------------------------------------------------

  const ON_PAPER = { contractVersion: 1, signerName: "Ada Client", how: "paper" as const, signedOn: "2026-10-28" };

  it("says how, when and in whose name the venue has it on record as signed, on the screen and on paper", async () => {
    mockGet.mockResolvedValue(view({ signable: false }));
    mockRecord.mockResolvedValue(ON_PAPER);
    render(<ClientContract token={TOKEN} />);
    expect((await screen.findByTestId("contract-on-record")).textContent).toBe("The venue team has this version on record as signed on paper on 28 October 2026 by Ada Client.");
    expect(screen.getByTestId("contract-on-record-note").textContent).toBe("If that is not right, please tell the venue team.");
    expect(screen.getByTestId("contract-document")).toBeTruthy();
    expect(screen.queryByTestId("contract-sign")).toBeNull();
    expect(screen.queryByTestId("contract-not-signable")).toBeNull();
    // Never "not signed" on the paper copy: the sentence above prints.
    expect(onPaper()).toEqual([]);
  });

  it("asks for it only where the contract is neither signed nor to be signed here, and never says a version is signed that is not", async () => {
    mockRecord.mockResolvedValue(ON_PAPER);
    mockGet.mockResolvedValue(view());
    render(<ClientContract token={TOKEN} />);
    await screen.findByTestId("contract-sign");
    cleanup();
    mockGet.mockResolvedValue(view({ signature: SIGNED, signable: false }));
    render(<ClientContract token={TOKEN} />);
    await screen.findByTestId("contract-signed");
    expect(mockRecord).not.toHaveBeenCalled();
    cleanup();
    // A record of version 1 says nothing of version 2.
    mockGet.mockResolvedValue(view({ version: 2, signable: false }));
    render(<ClientContract token={TOKEN} />);
    await screen.findByTestId("contract-not-signable");
    expect(mockRecord).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("contract-on-record")).toBeNull();
  });

  it.each([
    ["is refused", new ApiError(409, "not signable", "CONTRACT_NOT_SIGNABLE")],
    ["has its answer lost", lost],
  ])("says the venue's record stands, and that nothing was signed here, when a signature %s after it", async (_why, failure) => {
    mockGet.mockResolvedValueOnce(view()).mockResolvedValue(view({ signable: false }));
    mockRecord.mockResolvedValue({ ...ON_PAPER, how: "phone", signerName: "Bo Li" });
    mockSign.mockRejectedValue(failure);
    render(<ClientContract token={TOKEN} />);
    await signWith();
    const sentence = await screen.findByTestId("contract-on-record");
    expect(sentence.textContent).toBe("The venue team has this version on record as signed by phone on 28 October 2026 by Bo Li.");
    await waitFor(() => { expect(document.activeElement).toBe(sentence); });
    expect(screen.getByTestId("contract-on-record-note").textContent)
      .toBe("It was written down after you opened this page, so nothing was signed here. If that is not right, please tell the venue team.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("contract-check-again")).toBeNull();
  });

  it("claims neither when what the venue recorded cannot be read, and reads it again when asked", async () => {
    mockGet.mockResolvedValue(view({ signable: false }));
    mockRecord.mockRejectedValueOnce(lost).mockResolvedValue(ON_PAPER);
    render(<ClientContract token={TOKEN} />);
    expect((await screen.findByRole("alert")).textContent).toBe("The contract could not be loaded.");
    // Under its own name, with nothing there to sign and nothing said of a contract that is not shown.
    const place = within(screen.getByRole("region", { name: "Your contract" }));
    expect(place.getAllByRole("button").map((button) => button.textContent)).toEqual(["Try again"]);
    expect(screen.queryByTestId("contract-document")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("contract-on-record")).toBeTruthy();
  });

  it("names a client the venue has no email for by name alone, and says why it cannot be signed here", async () => {
    mockGet.mockResolvedValue(view({ document: { ...DOCUMENT, client: { name: "Ada Client", email: null } }, signable: false }));
    render(<ClientContract token={TOKEN} />);
    expect((await screen.findByTestId("contract-not-signable")).textContent)
      .toBe("This contract names no email address for you, so it cannot be signed here. Please contact the venue team.");
    expect(screen.getByText("Ada Client")).toBeTruthy();
    expect(screen.getByTestId("client-contract").textContent).not.toContain("null");
  });

  it("shows nothing when the venue has prepared no contract", async () => {
    mockGet.mockResolvedValue({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: null });
    const { container } = render(<ClientContract token={TOKEN} />);
    await waitFor(() => { expect(container.innerHTML).toBe(""); });
  });
});
