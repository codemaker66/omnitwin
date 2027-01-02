import { describe, expect, it } from "vitest";
import { agreementStands, type DeskAgreement, type ProposalFacts, type ProposalNextVersion, type ProposalVersionPayload, type Schedule } from "@omnitwin/types";
import type { DeskProposal, ProposalHistoryEntry } from "../../../../api/proposals.js";
import {
  composerLayoutLine, composerStartWords, draftChanges, draftDiffers, draftFromVersion, dueSentences, firstVersionWords, dueStillStanding, groupOf, guaranteedSinceWords, layoutChoice, layoutFact, groupRows, historyMoments,
  closeLinksQuestion, issueOneTo, linkShows, linkVersionWords, linksClosed, linksClosedWords, recordsShown, savedLayoutWords,
  listWords, droppedChanges, notCarriedWords, proposalTone, proposalsSummary, putAsideWords, latestTotalWords, rowDetails, rowMoney, rowWhen, sameWords, startedAgainWords,
  acceptanceOnRecord, awaitsRecord, awaitsSignature, isMissingFilter, rowAgreement, emptyFilterWords, filterQuery, rowDeposit, takenChanges, aiWordsWatch, noteWithGuidance, answerConsequence, elsewhereWords, nameChange, paymentsAsOf, replyReadWords, sendConsequence, versionSays, type ComposerDraft,
} from "../proposals-desk-format.js";
import { composedQuote, type QuoteReading } from "../composer-vat.js";
import { rowsFrom } from "../payments-draft.js";
import { AROUND_THE_DAY, ONE_PAYMENT, PRICE, THREE_PAYMENTS, standing } from "../../../../test/agreed-payments.js";
import { NONE_CARRIED, NOTHING_SAID, NOT_REGISTERED, ONE_RATE, VAT_ADDED, VAT_INCLUDED } from "../../../../test/quote-with-vat.js";

// ---------------------------------------------------------------------------
// The Proposals desk's words: its groups, a row's "when", the opening
// sentence, where a new version starts and what it changes, and the history.
// ---------------------------------------------------------------------------

/** 11:00 in Glasgow on Friday 2 October 2026. */
const NOW = Date.parse("2026-10-02T10:00:00.000Z");

function row(overrides: Partial<DeskProposal> = {}): DeskProposal {
  return {
    id: "p1", venueId: "v1", opportunityId: null, enquiryId: null, configurationId: null, title: "Autumn gala", status: "draft",
    currentVersion: 0, shareCode: null, sentAt: null, createdBy: "u1", createdAt: "2026-09-20T09:00:00.000Z",
    updatedAt: "2026-10-01T09:00:00.000Z", deletedAt: null, dealTitle: null, clientName: null, eventDate: null, guestCount: null,
    eventType: null, latestTotalMinor: null, latestCurrency: null, linkOpenedAt: null, sentVersion: null,
    lastSentAt: null, hasLink: true, linkOpen: true, ...overrides,
  };
}

function payload(overrides: Partial<ProposalVersionPayload> = {}): ProposalVersionPayload {
  return {
    schemaVersion: "venviewer.proposal-version.v1", title: "Autumn gala", clientMessage: "Planning-grade draft.", configurationId: null,
    layoutRevision: null, capacityNote: null,
    quote: {
      quoteId: null, currency: "GBP", subtotalMinor: 452_050, totalMinor: 452_050,
      lineItems: [
        { description: "Grand Hall hire", quantity: 1, unitAmountMinor: 440_000, lineTotalMinor: 440_000 },
        { description: "Piper", quantity: 1, unitAmountMinor: 12_050, lineTotalMinor: 12_050 },
      ],
    },
    ...overrides,
  };
}

/** What a draft comes to at a venue whose prices stand so with VAT; at one that has said nothing, where it is left out. */
function quoteAt(draft: ComposerDraft, basis: "included" | "added" | null = null): QuoteReading {
  return composedQuote(draft, { since: null, vat: basis === null ? null : { basis, number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [] } }, null, "2026-10-02");
}
function changesOf(from: ProposalVersionPayload | null, draft: ComposerDraft, basis: "included" | "added" | null = null): readonly string[] {
  return draftChanges(from, draft, quoteAt(draft, basis));
}

describe("the groups", () => {
  it("files every status under the group a booker works it in, and anything unknown as closed", () => {
    expect(["changes_requested", "draft", "sent", "accepted", "declined", "withdrawn", "expired", "archived", "mystery"].map(groupOf))
      .toEqual(["waiting", "drafts", "with_client", "accepted", "closed", "closed", "closed", "closed", "closed"]);
    expect(proposalTone("changes_requested")).toBe("new");
    expect(proposalTone("declined")).toBe("declined");
    expect(proposalTone("expired")).toBe("withdrawn");
  });

  it("puts the groups in working order and keeps the API's order within each", () => {
    const groups = groupRows([
      row({ id: "a", status: "sent" }), row({ id: "b", status: "draft" }), row({ id: "c", status: "sent" }),
      row({ id: "d", status: "changes_requested" }), row({ id: "e", status: "expired" }),
    ]);
    expect(groups.map((group) => [group.label, group.rows.map((item) => item.id)])).toEqual([
      ["Waiting on you", ["d"]], ["Drafts", ["b"]], ["With the client", ["a", "c"]], ["Closed", ["e"]],
    ]);
  });
});

describe("a row", () => {
  it("says when it last moved, in the words of where it stands", () => {
    expect(rowWhen(row(), NOW)).toBe("Nothing written yet");
    expect(rowWhen(row({ currentVersion: 2 }), NOW)).toBe("Version 2, changed yesterday");
    expect(rowWhen(row({ status: "sent", currentVersion: 1, sentAt: "2026-09-29T10:00:00.000Z" }), NOW)).toBe("Sent 3 days ago, not opened yet");
    expect(rowWhen(row({ status: "sent", currentVersion: 1, sentAt: "2026-09-29T10:00:00.000Z", linkOpenedAt: "2026-10-01T18:00:00.000Z" }), NOW))
      .toBe("Sent 3 days ago, opened yesterday");
    expect(rowWhen(row({ status: "changes_requested", currentVersion: 1, updatedAt: "2026-10-02T08:00:00.000Z" }), NOW)).toBe("Version 1, changed 2 hours ago");
    expect(rowWhen(row({ status: "accepted", updatedAt: "2026-09-25T10:00:00.000Z" }), NOW)).toBe("Accepted 7 days ago");
  });

  it("names who it is for, the occasion, the guests and what it comes to, where known", () => {
    expect(rowDetails(row())).toEqual([]);
    expect(rowDetails(row({ clientName: "Elaine Crawford", eventType: "wedding", guestCount: 1, latestTotalMinor: 1_840_000, latestCurrency: "GBP" })))
      .toEqual(["Elaine Crawford", "Wedding", "1 guest", "£18,400"]);
    // 0 is a number nobody has given.
    expect(rowDetails(row({ clientName: "Elaine Crawford", guestCount: 0 }))).toEqual(["Elaine Crawford"]);
  });

  it("names the number the client guarantees beside the one expected, or alone where they are one", () => {
    expect(rowDetails(row({ guestCount: 160, guestsGuaranteed: 140 }))).toEqual(["160 guests, 140 guaranteed"]);
    expect(rowDetails(row({ guestCount: 1160, guestsGuaranteed: 1200 }))).toEqual(["1,160 guests, 1,200 guaranteed"]);
    expect(rowDetails(row({ guestCount: 140, guestsGuaranteed: 140 }))).toEqual(["140 guests guaranteed"]);
    expect(rowDetails(row({ guestCount: null, guestsGuaranteed: 1 }))).toEqual(["1 guest guaranteed"]);
    expect(rowDetails(row({ guestCount: 160, guestsGuaranteed: null }))).toEqual(["160 guests"]);
  });
});

describe("where an accepted proposal's agreement stands, on its row", () => {
  const latest = { version: 1, forAcceptedVersion: true, onLink: true };
  const waiting = agreementStands({ priced: true, termsKept: true, latest, signature: null });
  const signed = (how: "paper" | "email" | "phone" | null): DeskAgreement =>
    agreementStands({ priced: true, termsKept: true, latest, signature: { signerName: "Ada Client", signedOn: "2026-10-01", how } });

  it("says why there is none, whom it waits for, and how it was signed", () => {
    expect(rowAgreement(agreementStands({ priced: true, termsKept: false, latest: null, signature: null }))).toBe("no agreement prepared, the venue keeps no terms");
    expect(rowAgreement(agreementStands({ priced: true, termsKept: true, latest: null, signature: null }))).toBe("no agreement prepared yet");
    expect(rowAgreement(agreementStands({ priced: true, termsKept: true, latest: { ...latest, forAcceptedVersion: false }, signature: null }))).toBe("agreement prepared for an earlier version only");
    // The client accepted no price: there is none to miss, until a colleague prepares one.
    const unpriced = { priced: false, termsKept: true, signature: null };
    expect(rowAgreement(agreementStands({ ...unpriced, latest: null }))).toBeNull();
    expect(rowAgreement(agreementStands({ ...unpriced, latest }))).toBe("agreement waiting for the client");
    expect(rowAgreement(waiting)).toBe("agreement waiting for the client");
    expect(rowAgreement({ ...waiting, onLink: false })).toBe("agreement not signed, no email for a link");
    expect(rowAgreement(signed(null))).toBe("agreement signed on their link");
    expect(rowAgreement(signed("paper"))).toBe("agreement signed on paper, recorded here");
    expect(rowAgreement(signed("phone"))).toBe("agreement signed by phone, recorded here");
  });

  it("says nothing where the list does not, and never a way or a state by its code", () => {
    expect(rowAgreement(null)).toBeNull();
    expect(rowAgreement({ ...waiting, state: "countersigned" })).toBeNull();
    expect(rowAgreement({ ...signed("paper"), how: "by_post" })).toBe("agreement signed, recorded here");
    expect(rowDetails(row({ status: "accepted", clientName: "Elaine Crawford", agreement: waiting }))).toEqual(["Elaine Crawford", "agreement waiting for the client"]);
  });

  it("opens the form only on one that is there to sign", () => {
    expect(awaitsSignature({ agreement: waiting })).toBe(true);
    // Counted as not signed too, but it has to be prepared first.
    expect(awaitsSignature({ agreement: agreementStands({ priced: true, termsKept: true, latest: null, signature: null }) })).toBe(false);
    expect(awaitsSignature({ agreement: signed("email") })).toBe(false);
    expect(awaitsSignature({ agreement: null })).toBe(false);
    expect(awaitsSignature({})).toBe(false);
  });

  it("asks the list for those alone, and says so when there are none", () => {
    expect(filterQuery("agreement_unsigned")).toEqual({ agreement: "unsigned" });
    expect(emptyFilterWords("agreement_unsigned").title).toBe("No agreement is waiting to be signed");
    expect([isMissingFilter("agreement_unsigned"), isMissingFilter("deposit_to_come"), isMissingFilter("accepted"), isMissingFilter("all")]).toEqual([true, true, false, false]);
  });
});

describe("where an accepted proposal's deposit stands, on its row", () => {
  const due = { state: "requested", amountMinor: 62_500, heldMinor: 0, currency: "GBP", toCome: true };
  const none = { state: "not_asked", amountMinor: null, heldMinor: 0, currency: "GBP", toCome: true };

  it("says what is due, what came of it, and what was never asked for as no more than that", () => {
    expect(rowDeposit(due)).toBe("£625 deposit due");
    expect(rowDeposit({ ...due, heldMinor: 20_000 })).toBe("£200 of £625 deposit received");
    expect(rowDeposit({ ...due, state: "processing" })).toBe("£625 bank payment on its way");
    expect(rowDeposit({ ...due, state: "mismatch" })).toBe("deposit paid does not match");
    expect(rowDeposit({ ...due, state: "paid", heldMinor: 62_500, toCome: false })).toBe("£625 deposit paid");
    expect(rowDeposit({ ...due, state: "partially_refunded", toCome: false })).toBe("deposit paid, part given back");
    expect(rowDeposit({ ...due, state: "refunded", toCome: false })).toBe("deposit given back");
    // Nothing written down, or received and given back in full: the list is told only what is held.
    expect(rowDeposit(none)).toBe("no deposit held");
    expect(rowDeposit({ ...none, heldMinor: 50_050, toCome: false })).toBe("£500.50 received");
    expect(rowDeposit({ ...none, toCome: false, noneAgreed: true })).toBe("no deposit agreed");
    expect(rowDeposit({ ...none, heldMinor: 50_050, toCome: false, noneAgreed: true })).toBe("£500.50 received");
  });

  describe("where payments were agreed", () => {
    /** The row, as the API gives it, with so much held and read on that day. */
    const words = (schedule: Schedule, today: string, heldMinor = 0, told: Parameters<typeof standing>[0] = {}): string | null => {
      const { parts: [first] } = standing({ schedule, today, heldMinor, ...told });
      if (first === undefined) throw new Error("a schedule without a payment");
      const paid = first.state === "paid";
      return rowDeposit({ state: paid ? "paid" : "requested", amountMinor: first.amountMinor, heldMinor: first.heldMinor, currency: "GBP", toCome: !paid, first: { ...first, today } });
    };

    it("says of the first the day that was agreed for it: by it, on it and since it, as of the payments after it", () => {
      expect(["2027-03-04", "2027-03-30", "2027-03-31", "2027-04-01"].map((today) => words(AROUND_THE_DAY, today))).toEqual([
        "£6,444.90 deposit by 31 March", "£6,444.90 deposit by 31 March", "£6,444.90 deposit due today", "£6,444.90 deposit due since 31 March",
      ]);
      expect(["2027-03-30", "2027-04-01"].map((today) => words(AROUND_THE_DAY, today, 100_000))).toEqual([
        "£1,000 of £6,444.90 deposit received, £5,444.90 by 31 March", "£1,000 of £6,444.90 deposit received, £5,444.90 due since 31 March",
      ]);
      expect(words(AROUND_THE_DAY, "2027-04-01", 644_490)).toBe("£6,444.90 deposit paid");
      // Another year is said with it.
      expect(words(AROUND_THE_DAY, "2026-12-30", 0, { recordedOn: "2026-12-20" })).toBe("£6,444.90 deposit by 31 March 2027");
      expect(words(AROUND_THE_DAY, "2028-01-02")).toBe("£6,444.90 deposit due since 31 March 2027");
      expect([words(THREE_PAYMENTS, "2027-03-03"), words(THREE_PAYMENTS, "2027-03-04")]).toEqual(["£3,222.45 deposit due today", "£3,222.45 deposit due since 3 March"]);
    });

    it("calls a single payment what the panel calls it", () => {
      expect([["2027-04-28", 0], ["2027-04-29", 0], ["2027-04-30", 0], ["2027-04-30", 100_000], ["2027-04-30", 1_288_980]].map(([today, held]) => words(ONE_PAYMENT, String(today), Number(held)))).toEqual([
        "£12,889.80 payment in full by 29 April", "£12,889.80 payment in full due today", "£12,889.80 payment in full due since 29 April",
        "£1,000 of £12,889.80 payment in full received, £11,889.80 due since 29 April", "£12,889.80 paid in full",
      ]);
    });

    it("says no day that nobody was told, and none once the event is off", () => {
      const undated: Schedule = { parts: ONE_PAYMENT.parts.map((part) => ({ ...part, dueOn: null })) };
      const waiting = { agreedForDay: null, eventDay: null };
      expect(words(undated, "2027-03-04", 0, waiting)).toBe("£12,889.80 payment in full due 37 days before the event");
      expect(words(undated, "2027-03-04", 100_000, waiting)).toBe("£1,000 of £12,889.80 payment in full received, £11,889.80 due 37 days before the event");
      expect(words(undated, "2027-05-04", 0, { agreedForDay: null })).toBe("£12,889.80 payment in full due");
      expect(words(AROUND_THE_DAY, "2027-05-04", 100_000, { goingAhead: false })).toBe("£1,000 of £6,444.90 deposit received");
    });
  });

  it("says nothing where the list does not, or in a word this page does not know", () => {
    expect(rowDeposit(null)).toBeNull();
    expect(rowDeposit({ ...due, state: "disputed" })).toBeNull();
    expect(rowMoney(row({ status: "accepted", clientName: "Elaine Crawford" }))).toEqual([]);
  });

  it("keeps the money of an accepted one apart from the facts: the deposit, then what is due of the other agreed payments, by the day it was read for", () => {
    const more = (today: string) => row({ status: "accepted", clientName: "Elaine Crawford", deposit: { ...due, dueSince: { minor: 466_735, day: "2027-04-06", sinceMinor: 466_735, today } } });
    expect(rowDetails(more("2027-04-06"))).toEqual(["Elaine Crawford"]);
    expect(rowMoney(row({ status: "accepted", deposit: due }))).toEqual(["£625 deposit due"]);
    expect(rowMoney(more("2027-04-06"))).toEqual(["£625 deposit due", "£4,667.35 due today"]);
    expect(rowMoney(more("2027-04-07"))).toEqual(["£625 deposit due", "£4,667.35 due since 6 April"]);
  });

  it("says last what is on its way for a payment after the deposit, whether or not that is due", () => {
    const paid = { ...due, state: "paid", toCome: false, heldMinor: 62_500, onItsWayMinor: 466_735 };
    const since = { dueSince: { minor: 466_735, day: "2027-04-06", sinceMinor: 466_735, today: "2027-04-07" } };
    expect(rowMoney(row({ status: "accepted", deposit: paid }))).toEqual(["£625 deposit paid", "£4,667.35 bank payment on its way"]);
    expect(rowMoney(row({ status: "accepted", deposit: { ...paid, ...since } }))).toEqual(["£625 deposit paid", "£4,667.35 due since 6 April", "£4,667.35 bank payment on its way"]);
  });

  it("opens the form only for a payment that can be written down now", () => {
    expect(awaitsRecord({ deposit: due })).toBe(true);
    expect(awaitsRecord({ deposit: none })).toBe(true);
    // One on its way or not matching is the deposit panel's to settle first.
    expect(awaitsRecord({ deposit: { ...due, state: "processing" } })).toBe(false);
    expect(awaitsRecord({ deposit: { ...due, state: "mismatch" } })).toBe(false);
    expect(awaitsRecord({ deposit: { ...due, state: "paid", toCome: false } })).toBe(false);
    expect(awaitsRecord({})).toBe(false);
  });

  it("asks the list for those alone, and says so when there are none", () => {
    expect(filterQuery("deposit_to_come")).toEqual({ deposit: "to_come" });
    expect(filterQuery("accepted")).toEqual({ group: "accepted" });
    expect(filterQuery("all")).toEqual({});
    expect(emptyFilterWords("deposit_to_come").title).toBe("No deposit is missing");
    expect(emptyFilterWords("closed").title).toBe("Nothing under Closed");
  });
});

describe("the opening sentence", () => {
  it("says what is waiting on the booker first, then what is with clients", () => {
    const text = (counts: Record<string, number>): string => (proposalsSummary(counts) ?? [])
      .map((part) => typeof part === "string" ? part : part.strong).join("");
    expect(text({ changes_requested: 2, draft: 3, sent: 4 })).toBe("2 clients asked for changes, and 3 drafts are yours to finish. 4 proposals are with clients.");
    expect(text({ changes_requested: 1 })).toBe("1 client asked for changes.");
    expect(text({ draft: 1, sent: 1 })).toBe("1 draft is yours to finish. 1 proposal is with a client.");
    expect(text({ accepted: 5 })).toBe("Nothing is waiting on you.");
    expect(proposalsSummary(null)).toBeNull();
    // What the client sent back is the copper part.
    expect(proposalsSummary({ changes_requested: 1 })?.[0]).toEqual({ strong: "1 client", tone: "new" });
  });
});

describe("what the latest version comes to", () => {
  it("is its total, and that VAT is not stated where the venue is registered and the version says nothing", () => {
    expect(latestTotalWords(row({ latestTotalMinor: 133_000, latestCurrency: "GBP" }))).toBe("£1,330");
    for (const latestVatUnstated of ["included", "added"] as const) {
      expect(latestTotalWords(row({ latestTotalMinor: 133_000, latestCurrency: "GBP", latestVatUnstated }))).toBe("£1,330, VAT not stated");
      expect(rowDetails(row({ latestTotalMinor: 133_000, latestCurrency: "GBP", latestVatUnstated }))).toEqual(["£1,330, VAT not stated"]);
    }
    expect(latestTotalWords(row())).toBeNull();
  });
});

describe("the next version", () => {
  it("starts from the latest version's words and quote, in pounds", () => {
    expect(draftFromVersion(payload({ capacityNote: "Around 120 seated." }))).toEqual({
      message: "Planning-grade draft.",
      capacityNote: "Around 120 seated.",
      lines: [
        { description: "Grand Hall hire", quantity: "1", pounds: "4400", carried: 0 },
        { description: "Piper", quantity: "1", pounds: "120.50", carried: 1 },
      ],
    });
    expect(draftFromVersion(null)).toEqual({ message: "", capacityNote: "", lines: [] });
  });

  // What was cleared on the version before is not ticked again by the venue's settings.
  it("keeps how each line stood with VAT, and leaves the whole-quote tick clear where one stood otherwise", () => {
    const started = draftFromVersion(payload({ quote: VAT_INCLUDED }));
    expect(started.lines.map((line) => line.vat)).toEqual(["exempt", "standard", "standard"]);
    expect(started.whole).toBe(false);
    for (const quote of [ONE_RATE, NOTHING_SAID, NOT_REGISTERED, { ...ONE_RATE, lineItems: ONE_RATE.lineItems.map((line) => ({ ...line, vat: { treatment: "outside" as const, rateBasisPoints: 0, vatMinor: 0 } })) }]) {
      expect("whole" in draftFromVersion(payload({ quote }))).toBe(false);
    }
    expect(draftFromVersion(payload({ quote: NOTHING_SAID })).lines.some((line) => "vat" in line)).toBe(false);
  });

  it("counts VAT that somebody changed on a line among the changes, and no other", () => {
    const from = payload({ quote: VAT_ADDED });
    const same = draftFromVersion(from);
    const lunch = { ...same, lines: same.lines.map((line, index) => index === 1 ? { ...line, vat: "exempt" as const } : line) };
    expect(changesOf(from, same, "added")).toEqual([]);
    expect(changesOf(from, lunch, "added")).toEqual(["the VAT, which takes the quote from £1,506 to £1,358"]);
    expect(changesOf(payload({ quote: VAT_INCLUDED }), { ...draftFromVersion(payload({ quote: VAT_INCLUDED })), lines: lunch.lines }, "included")).toEqual(["the VAT"]);
    // With another line, the figures are what the client pays.
    expect(changesOf(from, { ...same, lines: same.lines.slice(0, 2) }, "added")).toEqual(["the quote from £1,506 to £1,338"]);
    // The venue's own turn is news (vatNews), not a change of theirs, and so is VAT stated for the first time.
    expect(changesOf(from, same, "included")).toEqual([]);
    expect(changesOf(payload(), draftFromVersion(payload()), "added")).toEqual([]);
    // Nobody can work the VAT out yet: the lines alone are held against the version's.
    expect(draftChanges(from, same, null)).toEqual([]);
    expect(draftChanges(from, { ...same, lines: same.lines.slice(0, 1) }, null)).toEqual(["the quote"]);
  });

  it("takes an hourly price now said to be before VAT for the same line", () => {
    const hours = { description: "Sound engineer (2.5 hours at £120 an hour)", quantity: 1, unitAmountMinor: 30_000, lineTotalMinor: 30_000 };
    const from = payload({ quote: { quoteId: null, currency: "GBP", lineItems: [hours], subtotalMinor: 30_000, totalMinor: 30_000 } });
    expect(changesOf(from, draftFromVersion(from), "added")).toEqual([]);
  });

  it("says what the new version changes, and nothing when nothing does", () => {
    const from = payload();
    const same = draftFromVersion(from);
    expect(changesOf(from, same)).toEqual([]);
    expect(changesOf(from, { ...same, message: "  Planning-grade draft.  " })).toEqual([]);
    expect(changesOf(from, { ...same, message: "A later finish." })).toEqual(["the message"]);
    expect(changesOf(from, { ...same, capacityNote: "Around 100." })).toEqual(["the capacity note"]);
    expect(changesOf(from, { ...same, lines: same.lines.slice(0, 1) })).toEqual(["the quote from £4,520.50 to £4,400"]);
    // The same total from different lines is still a changed quote.
    expect(changesOf(from, { ...same, lines: [{ description: "Everything", quantity: "1", pounds: "4520.50" }] })).toEqual(["the quote"]);
    // A line not yet readable changes the quote, without a total to show.
    expect(changesOf(from, { ...same, lines: [...same.lines, { description: "", quantity: "1", pounds: "" }] })).toEqual(["the quote"]);
    expect(changesOf(null, same)).toEqual([]);
    expect(listWords(["the message", "the capacity note", "the quote"])).toBe("the message, the capacity note and the quote");
    expect(listWords(["the message"])).toBe("the message");
    expect(listWords([])).toBe("");
  });

  it("sets a list apart more clearly only when its items carry their own comma or \"and\"", () => {
    // A thousands separator is not a comma of the sentence.
    expect(listWords(["the message", "the quote from £4,400 to £4,600"])).toBe("the message and the quote from £4,400 to £4,600");
    expect(listWords(["the quote from £18,400 to £17,600", "the guest count from 120 to 1,500", "the layout drawing"]))
      .toBe("the quote from £18,400 to £17,600, the guest count from 120 to 1,500 and the layout drawing");
    expect(listWords(["the quote from £1,250,000 to £1,300,000", "the layout drawing"])).toBe("the quote from £1,250,000 to £1,300,000 and the layout drawing");
    // Two items: a comma before the last. Wherever the "and" is.
    expect(listWords(["the occasion from Wedding to Dinner and dance", "the layout drawing"]))
      .toBe("the occasion from Wedding to Dinner and dance, and the layout drawing");
    expect(listWords(["the message", "the room and layout descriptions (now left out)"]))
      .toBe("the message, and the room and layout descriptions (now left out)");
    // More: semicolons.
    expect(listWords(["the message", "the room (another room named Hall, East)", "the layout drawing"]))
      .toBe("the message; the room (another room named Hall, East); and the layout drawing");
  });

  it("knows when the words differ from where they started, a first version's at all", () => {
    const from = payload();
    const same = draftFromVersion(from);
    expect(draftDiffers(from, same)).toBe(false);
    expect(draftDiffers(from, { ...same, message: "  Planning-grade draft.  " })).toBe(false);
    expect(draftDiffers(from, { ...same, message: "A later finish." })).toBe(true);
    expect(draftDiffers(from, { ...same, capacityNote: "Around 100." })).toBe(true);
    expect(draftDiffers(from, { ...same, lines: [...same.lines, { description: "", quantity: "1", pounds: "" }] })).toBe(true);
    expect(draftDiffers(from, { ...same, lines: same.lines.map((line, index) => index === 0 ? { ...line, pounds: "4500" } : line) })).toBe(true);
    // A first version has nothing to start from: anything written is something to lose.
    expect(draftDiffers(null, draftFromVersion(null))).toBe(false);
    expect(draftDiffers(null, { message: "Here is the dinner you asked about.", capacityNote: "", lines: [] })).toBe(true);
  });

  it("knows two drafts say the same as a version would keep them, however they were typed", () => {
    const words = draftFromVersion(payload());
    expect(sameWords(words, { ...words })).toBe(true);
    expect(sameWords(words, { ...words, message: `  ${words.message}  `, capacityNote: ` ${words.capacityNote}` })).toBe(true);
    expect(sameWords(words, { ...words, lines: words.lines.map((line) => ({ ...line, description: ` ${line.description} ` })) })).toBe(true);
    expect(sameWords(words, { ...words, message: "A later finish." })).toBe(false);
    expect(sameWords(words, { ...words, capacityNote: "Around 100." })).toBe(false);
    expect(sameWords(words, { ...words, lines: words.lines.map((line, index) => index === 0 ? { ...line, quantity: "2" } : line) })).toBe(false);
    expect(sameWords(words, { ...words, lines: [...words.lines, { description: "", quantity: "1", pounds: "" }] })).toBe(false);
  });

  it("tells two drafts apart by a line's VAT and by the whole-quote tick, however it came to be set", () => {
    const words = draftFromVersion(payload({ quote: VAT_ADDED }));
    expect(sameWords(words, { ...words, lines: words.lines.map((line, index) => index === 0 ? { ...line, vat: "zero" as const } : line) })).toBe(false);
    expect(sameWords(words, { ...words, whole: true })).toBe(false);
    expect(draftDiffers(null, { ...draftFromVersion(null), whole: true })).toBe(true);
  });

  it("says why words were put aside unsaved", () => {
    expect(putAsideWords("draft", true, 3)).toBe("Version 3 was saved meanwhile, so the next version starts from it.");
    expect(putAsideWords("changes_requested", true, 1)).toBe("Version 1 was saved meanwhile, so the next version starts from it.");
    expect(putAsideWords("sent", false, 2)).toBe("It is with the client now, so a new version cannot be written.");
    expect(putAsideWords("withdrawn", false, 2)).toBe("It has been withdrawn, so a new version cannot be written.");
    expect(putAsideWords("accepted", false, 2)).toBe("It has been accepted, so a new version cannot be written.");
    expect(putAsideWords("something new", false, 2)).toBe("A new version cannot be written now.");
  });

  it("says what starting again put aside, from the version the words began with", () => {
    expect(startedAgainWords(2)).toBe("You started again from version 2.");
    expect(startedAgainWords(null)).toBe("You started the first version again.");
  });

  // Until the check of what a save takes is back, what is typed here is all
  // it speaks of: the drawing and the event's details are taken at the save,
  // so "nothing is changed" would not yet be known to be true.
  it("says where it starts and what the person has changed, and only that, until the check is back", () => {
    const failed = { status: "failed" } as const;
    const waiting = { status: "waiting" } as const;
    expect(composerStartWords(2, [], waiting, [], null)).toBe("Starts from version 2.");
    expect(composerStartWords(2, ["the message", "the quote from £4,400 to £4,600"], waiting, [], null))
      .toBe("Starts from version 2. You have changed the message and the quote from £4,400 to £4,600.");
    // A check that could not be made says so, rather than leave the rest unknown without a word.
    expect(composerStartWords(2, [], failed, [], null))
      .toBe("Starts from version 2. You have not changed anything here yet. Whether the layout or the event's details have changed could not be checked.");
    expect(composerStartWords(2, ["the message"], failed, [], null))
      .toBe("Starts from version 2. You have changed the message. Whether the layout or the event's details have changed could not be checked.");
  });

  const FACTS: ProposalFacts = { eventDate: "2027-06-05", guestCount: 160, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" };
  function next(overrides: Partial<ProposalNextVersion> = {}, now: Partial<ProposalFacts> = {}): ProposalNextVersion {
    return { basedOn: 2, layout: "same", facts: { saved: FACTS, now: { ...FACTS, ...now } }, basis: "a".repeat(64), ...overrides };
  }

  it("says of a first version only how the event has moved since it was begun", () => {
    const none = (now: Partial<ProposalFacts> = {}): ProposalNextVersion => ({ ...next({ basedOn: 0, layout: "added" }, now), facts: { saved: null, now: { ...FACTS, ...now } } });
    expect(firstVersionWords(FACTS, { status: "waiting" })).toBe("The first version.");
    expect(firstVersionWords(null, { status: "ready", next: none() })).toBe("The first version.");
    // The drawing is new to it, as everything is: that is no change.
    expect(firstVersionWords(FACTS, { status: "ready", next: none() })).toBe("The first version.");
    expect(firstVersionWords(FACTS, { status: "ready", next: none({ guestCount: 180, eventDate: "2027-06-12" }) }))
      .toBe("The first version. The event has changed since you began: the date from Saturday 5 June 2027 to Saturday 12 June 2027 and the guest count from 160 to 180. Check what you have written against it.");
    expect(firstVersionWords(FACTS, { status: "failed" })).toBe("The first version. Whether the event's details have changed could not be checked.");
  });

  it("says, once the check is back, what the version changes: the words first, then what it takes", () => {
    expect(composerStartWords(2, [], { status: "ready", next: next() }, [], null)).toBe("Starts from version 2. Nothing is changed from it yet.");
    expect(composerStartWords(2, ["the quote from £18,400 to £17,600"], { status: "ready", next: next({ layout: "changed" }, { guestCount: 180 }) }, [], null))
      .toBe("Starts from version 2. Changed: the quote from £18,400 to £17,600, the guest count from 160 to 180 and the layout drawing.");
    expect(composerStartWords(2, ["the message"], { status: "ready", next: next({ layout: "changed" }) }, [], null))
      .toBe("Starts from version 2. Changed: the message and the layout drawing.");
    // A check made for another version is not yet this one's.
    expect(composerStartWords(3, [], { status: "ready", next: next({ layout: "changed" }) }, [], null)).toBe("Starts from version 3.");
  });

  // A version from the editor's Share lens shows its client descriptions and
  // a list the composer has no place for: never "nothing is changed" then.
  it("counts what the new version leaves out among what it changes", () => {
    const shared = payload({ roomSummary: "The room is 30 m by 15 m.", layoutSummary: "Ten rounds of ten.", packageSummary: ["Piper"] });
    expect(droppedChanges(shared, false)).toEqual(["the room and layout descriptions (now left out)", "the list of what is included (now left out)"]);
    expect(droppedChanges(payload({ layoutSummary: "Ten rounds of ten." }), true)).toEqual(["the layout description (now left out)"]);
    expect(droppedChanges(payload({ roomSummary: "The room is 30 m by 15 m." }), true)).toEqual(["the room description (now left out)"]);
    expect(droppedChanges(payload(), true)).toEqual([]);
    expect(droppedChanges(null, true)).toEqual([]);
    expect(composerStartWords(2, [], { status: "ready", next: next() }, droppedChanges(shared, false), null))
      .toBe("Starts from version 2. Changed: the room and layout descriptions (now left out), and the list of what is included (now left out).");
    // Until the check is back, it speaks only of what is typed.
    expect(composerStartWords(2, [], { status: "waiting" }, droppedChanges(shared, false), null)).toBe("Starts from version 2.");
  });

  it("says that the VAT its version stated is left out where the new one says nothing of it", () => {
    const start = (quote: ProposalVersionPayload["quote"]): string => composerStartWords(2, [], { status: "ready", next: next() }, droppedChanges(payload({ quote }), true), null);
    expect(start(VAT_ADDED)).toBe("Starts from version 2. Changed: the VAT of £176 on top of the lines (now left out).");
    expect(start(VAT_INCLUDED)).toBe("Starts from version 2. Changed: the VAT of £146.66 in the total (now not said).");
    expect(start(NONE_CARRIED)).toBe("Starts from version 2. Changed: that there is no VAT in the total (now not said).");
    for (const quote of [NOTHING_SAID, NOT_REGISTERED, null]) expect(start(quote)).toBe("Starts from version 2. Nothing is changed from it yet.");
    expect(notCarriedWords(payload({ quote: VAT_ADDED }), true)).toBe("The VAT of £176 on top of its lines is not carried over, so the total is so much less.");
    expect(notCarriedWords(payload({ quote: VAT_INCLUDED }), true)).toBe("That £146.66 of its total is VAT is not carried over.");
    expect(notCarriedWords(payload({ quote: NONE_CARRIED }), true)).toBe("That there is no VAT in its total is not carried over.");
    for (const quote of [NOTHING_SAID, NOT_REGISTERED]) expect(notCarriedWords(payload({ quote }), true)).toBeNull();
  });

  it("says no such thing where the new version says its own VAT", () => {
    for (const quote of [VAT_ADDED, VAT_INCLUDED, NONE_CARRIED]) {
      expect(droppedChanges(payload({ quote }), false)).toEqual([]);
      expect(notCarriedWords(payload({ quote }), false)).toBeNull();
    }
  });

  it("puts what the VAT changes by itself in a sentence of its own, before what could not be checked", () => {
    const news = "This version changes the quote from £1,330.00 to £1,506.00: VAT is stated for the first time.";
    expect(composerStartWords(2, [], { status: "ready", next: next() }, [], news)).toBe(`Starts from version 2. ${news}`);
    expect(composerStartWords(2, ["the message"], { status: "ready", next: next() }, [], news)).toBe(`Starts from version 2. Changed: the message. ${news}`);
    expect(composerStartWords(2, [], { status: "waiting" }, [], news)).toBe(`Starts from version 2. ${news}`);
    expect(composerStartWords(2, [], { status: "failed" }, [], news))
      .toBe(`Starts from version 2. You have not changed anything here yet. ${news} Whether the layout or the event's details have changed could not be checked.`);
  });

  it("carries when a version's payments are due, and names it as a change only for another share or day", () => {
    const paid = payload({ quote: PRICE, schedule: THREE_PAYMENTS });
    expect([droppedChanges(paid, false), notCarriedWords(paid, true)]).toEqual([[], null]);
    const draft = draftFromVersion(paid);
    const changes = (over: Partial<ComposerDraft>): readonly string[] => draftChanges(paid, { ...draft, ...over }, null).filter((change) => change.includes("payments"));
    const rows = rowsFrom(THREE_PAYMENTS.parts);
    expect([changes({}), changes({ payments: rows })]).toEqual([[], []]);
    expect(changes({ payments: rows.map((row, index) => index === 1 ? { ...row, days: "61" } : row) })).toEqual(["when payments are due"]);
    // Without a line there is nothing to be paid.
    for (const over of [{ payments: null }, { lines: [] }]) expect(changes(over)).toEqual(["when payments are due (now left out)"]);
    // The shares are the same and the total is another: only the quote is named.
    expect(changes({ lines: draft.lines.slice(0, 1) })).toEqual([]);
    expect(draftChanges(payload({ quote: PRICE }), { ...draft, payments: rows }, null)).toEqual(["when payments are due"]);
  });

  it("holds payments that somebody wrote as something to lose, and those of the version as nothing", () => {
    const paid = payload({ quote: PRICE, schedule: THREE_PAYMENTS });
    const draft = draftFromVersion(paid);
    expect(draft).not.toHaveProperty("payments");
    const [rows, other] = [rowsFrom(THREE_PAYMENTS.parts), rowsFrom(ONE_PAYMENT.parts)];
    expect([undefined, rows].map((payments) => draftDiffers(paid, payments === undefined ? draft : { ...draft, payments }))).toEqual([false, false]);
    for (const payments of [null, other]) {
      expect(draftDiffers(paid, { ...draft, payments })).toBe(true);
      expect(sameWords({ ...draft, payments }, draft)).toBe(false);
    }
    expect(sameWords({ ...draft, payments: rows }, { ...draft, payments: rows.map((row) => row.figure === "25" ? { ...row, figure: "25.0" } : row) })).toBe(true);
  });

  it("knows a version whose answer was lost by its payments too", () => {
    const sent = payload({ quote: PRICE, schedule: THREE_PAYMENTS });
    expect(versionSays(sent, sent)).toBe(true);
    // jsonb gives the keys back in another order.
    const turned = { parts: THREE_PAYMENTS.parts.map(({ share, due, amountMinor, dueOn }) => ({ dueOn, amountMinor, due: due.on === "before_event" ? { days: due.days, on: due.on } : due, share })) };
    expect(versionSays(payload({ quote: PRICE, schedule: turned }), sent)).toBe(true);
    for (const saved of [payload({ quote: PRICE }), payload({ quote: PRICE, schedule: ONE_PAYMENT })]) {
      expect([versionSays(saved, sent), versionSays(sent, saved)]).toEqual([false, false]);
    }
  });

  it("holds a version's payments against today while its client may say yes, and against the day of the yes after it", () => {
    const entry = (toStatus: string, createdAt: string, over: Partial<ProposalHistoryEntry> = {}): ProposalHistoryEntry =>
      ({ id: createdAt, proposalId: "p1", fromStatus: "sent", toStatus, changedBy: null, note: null, createdAt, ...over });
    // Accepted, put right, and accepted again just after midnight in Glasgow; the order of the list is not leaned on.
    const history = [entry("accepted", "2026-09-30T23:30:00.000Z"), entry("sent", "2026-09-29T09:00:00.000Z"), entry("accepted", "2026-09-20T09:00:00.000Z")];
    const today = { accepted: false, day: "2026-10-02" };
    for (const status of ["draft", "sent"]) expect(paymentsAsOf(row({ status, sentVersion: 2 }), 2, history, NOW)).toEqual(today);
    // Where changes were asked for, nobody can accept the version they were asked of; one written since can be, once it is sent.
    expect(paymentsAsOf(row({ status: "changes_requested", sentVersion: 2 }), 2, history, NOW)).toBeNull();
    expect(paymentsAsOf(row({ status: "changes_requested", sentVersion: 2 }), 3, history, NOW)).toEqual(today);
    expect(paymentsAsOf(row({ status: "accepted", sentVersion: 2 }), 2, history, NOW)).toEqual({ accepted: true, byVenue: false, day: "2026-10-01" });
    // The yes was to version 2, not to the one written since; and of a day not known, or a closed proposal, nothing is said.
    expect(paymentsAsOf(row({ status: "accepted", sentVersion: 2 }), 3, history, NOW)).toBeNull();
    expect(paymentsAsOf(row({ status: "accepted", sentVersion: 2 }), 2, null, NOW)).toBeNull();
    for (const status of ["declined", "withdrawn", "expired", "archived"]) expect(paymentsAsOf(row({ status, sentVersion: 2 }), 2, history, NOW)).toBeNull();

    // As its client's page has it: of a yes that the venue wrote down, the day it was written, and not the one it was given on.
    const phoned = entry("accepted", "2026-10-01T09:00:00.000Z", { changedBy: "u1", acceptedHow: "phone", acceptedOn: "2026-09-28" });
    expect(acceptanceOnRecord(row({ sentVersion: 2 }), [phoned])).toEqual({ version: 2, byVenue: true, on: "2026-10-01" });
    for (const unknown of [null, [], [entry("sent", "2026-10-01T09:00:00.000Z")]]) expect(acceptanceOnRecord(row({ sentVersion: 2 }), unknown)).toBeNull();
    expect(acceptanceOnRecord(row({ sentVersion: null }), [phoned])).toBeNull();
  });

  it("names what a save takes in the client's page's words and order", () => {
    expect(takenChanges(next())).toEqual([]);
    expect(takenChanges(next({ layout: "changed" }, { eventDate: "2027-06-12", guestCount: 1200, occasion: "dinner", roomName: "Saloon", roomSlug: "saloon" })))
      .toEqual([
        "the date from Saturday 5 June 2027 to Saturday 12 June 2027",
        "the guest count from 160 to 1,200",
        "the occasion from Wedding to Dinner",
        "the room from Grand Hall to Saloon",
        "the layout drawing",
      ]);
    expect(takenChanges(next({ layout: "added" }, { eventDate: null, guestCount: null }))).toEqual([
      "the date (now left out)", "the guest count (now left out)", "the layout drawing (now included)",
    ]);
    expect(takenChanges({ ...next({ layout: "removed" }), facts: { saved: { ...FACTS, guestCount: null, occasion: null }, now: FACTS } }))
      .toEqual(["the guest count (now 160)", "the occasion (now Wedding)", "the layout drawing (now left out)"]);
  });

  it("names the number guaranteed among what a save takes, given, changed or taken back", () => {
    expect(takenChanges(next({}, { guestsGuaranteed: 140 }))).toEqual(["the guest count from 160 to 160 expected, 140 guaranteed"]);
    expect(takenChanges({ ...next(), facts: { saved: { ...FACTS, guestsGuaranteed: 140 }, now: { ...FACTS, guestsGuaranteed: 150 } } }))
      .toEqual(["the guest count from 160 expected, 140 guaranteed to 160 expected, 150 guaranteed"]);
    expect(takenChanges({ ...next(), facts: { saved: { ...FACTS, guestsGuaranteed: 140 }, now: FACTS } }))
      .toEqual(["the guest count from 160 expected, 140 guaranteed to 160"]);
  });

  it("names it over a version from before facts were kept, whose page reads today's but never that number", () => {
    const older = next({ facts: { saved: null, now: { ...FACTS, guestsGuaranteed: 140 } } });
    expect(takenChanges(older)).toEqual(["the guest count from 160 to 160 expected, 140 guaranteed"]);
    expect(composerStartWords(2, [], { status: "ready", next: older }, [], null))
      .toBe("Starts from version 2. Changed: the guest count from 160 to 160 expected, 140 guaranteed.");
    expect(composerStartWords(2, [], { status: "ready", next: next({ facts: { saved: null, now: FACTS } }) }, [], null))
      .toBe("Starts from version 2. Nothing is changed from it yet.");
  });

  it("says of a version the client holds that the number guaranteed has changed since, and that the version has not", () => {
    expect(guaranteedSinceWords(FACTS, 140)).toBe("140 guests are guaranteed now. This version was saved before that, and stays as it was sent.");
    expect(guaranteedSinceWords(null, 1)).toBe("1 guest is guaranteed now. This version was saved before that, and stays as it was sent.");
    expect(guaranteedSinceWords({ ...FACTS, guestsGuaranteed: 140 }, 1200)).toBe("1,200 guests are guaranteed now. This version was saved with 140, and stays as it was sent.");
    expect(guaranteedSinceWords({ ...FACTS, guestsGuaranteed: 140 }, null))
      .toBe("No number is guaranteed now. This version was saved with 140 guaranteed, and stays as it was sent.");
    // The same number, none on either side, or an API that does not say.
    expect(guaranteedSinceWords({ ...FACTS, guestsGuaranteed: 140 }, 140)).toBeNull();
    expect(guaranteedSinceWords(FACTS, null)).toBeNull();
    expect(guaranteedSinceWords({ ...FACTS, guestsGuaranteed: 140 }, undefined)).toBeNull();
  });

  it("leaves out what the client's page never shows, and names a room changed under the same name", () => {
    // No guests and none, or "other" and no occasion, read the same on the page.
    expect(takenChanges({ ...next(), facts: { saved: { ...FACTS, guestCount: 0, occasion: "other" }, now: { ...FACTS, guestCount: null, occasion: null } } }))
      .toEqual([]);
    expect(takenChanges(next({}, { roomSlug: "grand-hall-2" }))).toEqual(["the room (another room named Grand Hall)"]);
    // A version from before facts were kept reads them as they are now.
    expect(takenChanges({ ...next(), facts: { saved: null, now: { ...FACTS, guestCount: 999 } } })).toEqual([]);
  });

  it("says what the version it starts from shows the client that the next one will not carry", () => {
    expect(notCarriedWords(null, true)).toBeNull();
    expect(notCarriedWords(payload(), true)).toBeNull();
    expect(notCarriedWords(payload({ roomSummary: "The room is 30 m by 15 m.", layoutSummary: "Ten rounds of ten." }), true))
      .toBe("Its descriptions of the room and layout are not carried over.");
    expect(notCarriedWords(payload({ roomSummary: "The room is 30 m by 15 m.", layoutSummary: null }), true))
      .toBe("Its description of the room is not carried over.");
    expect(notCarriedWords(payload({ layoutSummary: "Ten rounds of ten." }), true)).toBe("Its description of the layout is not carried over.");
    expect(notCarriedWords(payload({ packageSummary: ["Piper"] }), true)).toBe("Its list of what is included is not carried over.");
    expect(notCarriedWords(payload({ packageSummary: [] }), true)).toBeNull();
  });
});

describe("the history", () => {
  function entry(overrides: Partial<ProposalHistoryEntry>): ProposalHistoryEntry {
    return { id: "h", proposalId: "p1", fromStatus: "draft", toStatus: "sent", changedBy: "u1", note: null, createdAt: "2026-09-25T10:00:00.000Z", ...overrides };
  }

  it("tells each move as what happened, the client's own acts as theirs, newest first with the start last", () => {
    const moments = historyMoments([
      entry({ id: "a", toStatus: "sent", note: "Client share link generated", createdAt: "2026-09-25T10:00:00.000Z" }),
      entry({ id: "b", fromStatus: "sent", toStatus: "changes_requested", changedBy: null, note: "Could we finish later?", createdAt: "2026-09-27T10:00:00.000Z" }),
      entry({ id: "c", fromStatus: "sent", toStatus: "accepted", changedBy: null, note: "  ", createdAt: "2026-09-30T10:00:00.000Z" }),
      entry({ id: "d", fromStatus: "accepted", toStatus: "archived", createdAt: "2026-10-01T10:00:00.000Z" }),
    ], "2026-09-20T09:00:00.000Z");
    expect(moments.map((moment) => [moment.sentence, moment.quote])).toEqual([
      ["Archived.", null],
      ["The client accepted it.", null],
      ["The client asked for changes.", "Could we finish later?"],
      ["Sent to the client.", "Client share link generated"],
      ["The proposal was started.", null],
    ]);
    expect(historyMoments([entry({ toStatus: "declined" })], null).map((moment) => moment.sentence)).toEqual(["Marked declined."]);
  });

  it("tells an acceptance the venue wrote down from the client's own, with how and when it was given and who wrote it", () => {
    const accepted = { fromStatus: "sent", toStatus: "accepted" };
    const moments = historyMoments([
      entry({
        ...accepted, id: "a", changedByName: "Catherine Tait", acceptedHow: "phone", acceptedOn: "2026-09-29", note: "Rang at ten.", createdAt: "2026-10-01T10:00:00.000Z",
      }),
      // Its writer's account gone since: still not the client's press.
      entry({ ...accepted, id: "b", changedBy: null, changedByName: null, acceptedHow: "paper", acceptedOn: "2026-09-28", createdAt: "2026-09-30T10:00:00.000Z" }),
      // Marked before the way and the day were kept, and read from an API that names nobody.
      entry({ ...accepted, id: "c", createdAt: "2026-09-29T10:00:00.000Z" }),
      entry({ ...accepted, id: "d", changedBy: null, changedByName: null, acceptedHow: null, acceptedOn: null, createdAt: "2026-09-28T10:00:00.000Z" }),
    ], null);
    expect(moments.map((moment) => [moment.sentence, moment.quote])).toEqual([
      ["Accepted by phone on 29 September 2026, recorded by Catherine Tait.", "Rang at ten."],
      ["Accepted on paper on 28 September 2026, recorded by a former colleague.", null],
      ["Accepted, recorded by the venue.", null],
      ["The client accepted it.", null],
    ]);
  });

  it("says an archive made with the contract unsigned as its own sentence, with who made it, and any other archive's note as a note", () => {
    const record = "Archived with contract version 2 unsigned.";
    const moments = historyMoments([
      entry({ id: "a", fromStatus: "accepted", toStatus: "archived", changedByName: "Desk colleague", note: record, createdAt: "2026-10-01T10:00:00.000Z" }),
      entry({ id: "b", fromStatus: "accepted", toStatus: "archived", note: record, createdAt: "2026-09-30T10:00:00.000Z" }),
      entry({ id: "e", fromStatus: "accepted", toStatus: "archived", changedByName: "Erased", note: record, createdAt: "2026-09-29T11:00:00.000Z" }),
      entry({ id: "c", fromStatus: "declined", toStatus: "archived", note: "Went elsewhere.", createdAt: "2026-09-29T10:00:00.000Z" }),
    ], null);
    expect(moments.map((moment) => [moment.sentence, moment.quote])).toEqual([
      ["Desk colleague archived it with contract version 2 unsigned.", null],
      [record, null],
      // Their account was emptied since: the record alone, under nobody's name.
      [record, null],
      ["Archived.", "Went elsewhere."],
    ]);
  });

  it("takes those words as the record only on a move a person made from accepted to archived", () => {
    const record = "Archived with contract version 1 unsigned.";
    const moments = historyMoments([
      entry({ id: "a", fromStatus: "declined", toStatus: "archived", changedByName: "Desk colleague", note: record, createdAt: "2026-10-01T10:00:00.000Z" }),
      entry({ id: "b", fromStatus: "accepted", toStatus: "archived", changedBy: null, note: record, createdAt: "2026-09-30T10:00:00.000Z" }),
      entry({ id: "c", fromStatus: "accepted", toStatus: "archived", note: "Archived with the contract unsigned.", createdAt: "2026-09-29T10:00:00.000Z" }),
    ], null);
    expect(moments.map((moment) => [moment.sentence, moment.quote])).toEqual([
      ["Archived.", record],
      ["Archived.", record],
      ["Archived.", "Archived with the contract unsigned."],
    ]);
  });
});
describe("the latest send and the link's version", () => {
  it("counts a row from its latest send, and claims no opens for the older share code", () => {
    expect(rowWhen(row({ status: "sent", sentAt: "2026-09-01T10:00:00.000Z", lastSentAt: "2026-10-01T10:00:00.000Z" }), NOW))
      .toBe("Sent yesterday, not opened yet");
    expect(rowWhen(row({ status: "sent", sentAt: "2026-10-01T10:00:00.000Z", hasLink: false }), NOW)).toBe("Sent yesterday");
  });

  it("says which version the client's link shows, or that a closed one showed it", () => {
    expect(linkVersionWords(row({ currentVersion: 3, sentVersion: 2 }))).toBe("; the client's link shows version 2");
    expect(linkVersionWords(row({ currentVersion: 3, sentVersion: 2, linkOpen: false }))).toBe("; the client's link, which showed version 2, no longer opens");
    expect(linkVersionWords(row({ currentVersion: 2, sentVersion: 2 }))).toBe("");
  });
});

describe("the layout a proposal carries", () => {
  const linked = { configurationId: "layout-1", layoutRoomName: "Grand Hall", layoutFromEnquiry: true };

  it("names the client's own layout and its room, another layout's room, one removed, or none", () => {
    expect(layoutFact(linked)).toEqual({ words: "Their own, Grand Hall", muted: false });
    expect(layoutFact({ ...linked, layoutFromEnquiry: false })).toEqual({ words: "Grand Hall", muted: false });
    expect(layoutFact({ ...linked, layoutRoomName: null, layoutFromEnquiry: false })).toEqual({ words: "Removed", muted: true });
    expect(layoutFact({ configurationId: null, layoutRoomName: null, layoutFromEnquiry: false })).toEqual({ words: "None", muted: true });
  });

  it("says nothing of a removed layout once the proposal is with the client, whose version keeps its drawing", () => {
    expect(layoutFact({ ...linked, layoutRoomName: null }, false)).toBeNull();
    expect(layoutFact(linked, false)).toEqual({ words: "Their own, Grand Hall", muted: false });
    expect(layoutFact({ configurationId: null, layoutRoomName: null, layoutFromEnquiry: false }, false)).toEqual({ words: "None", muted: true });
  });

  it("claims nothing when the API does not say", () => {
    expect(layoutFact({ configurationId: "layout-1", layoutRoomName: undefined, layoutFromEnquiry: undefined })).toBeNull();
    expect(layoutFact({ configurationId: null, layoutRoomName: undefined, layoutFromEnquiry: undefined })).toBeNull();
    expect(composerLayoutLine({ configurationId: "layout-1", layoutRoomName: undefined, layoutFromEnquiry: undefined })).toBeNull();
  });

  // Preview shows a saved version only, so it is offered for this one once saved.
  it("tells the composer the layout is taken as it stands, only while there is one", () => {
    expect(composerLayoutLine(linked)).toBe("Their layout is taken as it stands when you save. Once the version is saved, Preview as the client shows it as they will see it.");
    expect(composerLayoutLine({ ...linked, layoutFromEnquiry: false }))
      .toBe("The layout is taken as it stands when you save. Once the version is saved, Preview as the client shows it as they will see it.");
    expect(composerLayoutLine({ ...linked, layoutRoomName: null })).toBeNull();
    expect(composerLayoutLine({ configurationId: null, layoutRoomName: null, layoutFromEnquiry: false })).toBeNull();
  });
});

// A10 (Blake, 29 September 2026): the client's own layout goes with a
// proposal, and staff may leave it out.
describe("leaving the client's layout out, and putting it back", () => {
  const theirs = { enquiryLayoutId: "layout-1", enquiryLayoutRoomName: "Grand Hall" };
  const carried = { configurationId: "layout-1", ...theirs };
  const leftOut = { configurationId: null, ...theirs };

  it("offers to leave their own layout out, and to include it by naming it", () => {
    expect(layoutChoice(carried)).toEqual({ change: "leave_out", label: "Leave their layout out", room: "Grand Hall", configurationId: null });
    expect(layoutChoice(leftOut))
      .toEqual({ change: "take_back", label: "Include their Grand Hall layout", room: "Grand Hall", configurationId: "layout-1" });
  });

  it("offers nothing it could not undo, or the server would refuse", () => {
    expect(layoutChoice({ ...carried, configurationId: "layout-2" })).toBeNull();
    // Removed, in a removed room, or with the proposal's links disagreeing, the API names none.
    expect(layoutChoice({ ...carried, enquiryLayoutId: null, enquiryLayoutRoomName: null })).toBeNull();
    expect(layoutChoice({ ...leftOut, enquiryLayoutId: null, enquiryLayoutRoomName: null })).toBeNull();
  });

  it("offers nothing when the API does not say", () => {
    expect(layoutChoice({ ...carried, enquiryLayoutId: undefined, enquiryLayoutRoomName: undefined })).toBeNull();
    expect(layoutChoice({ ...leftOut, enquiryLayoutRoomName: undefined })).toBeNull();
  });

  it("says when the version Send shares still shows otherwise than the choice made, as the check finds it", () => {
    const check = (layout: ProposalNextVersion["layout"], basedOn = 2): Pick<ProposalNextVersion, "basedOn" | "layout"> => ({ basedOn, layout });
    expect(savedLayoutWords(layoutChoice(leftOut), check("removed"), 2))
      .toBe("Version 2, the one Send shares, still shows their layout. Save version 3 to send it without.");
    expect(savedLayoutWords(layoutChoice(carried), check("added"), 2))
      .toBe("Version 2, the one Send shares, shows no layout. Save version 3 to include theirs.");
    // Nothing the client would see differently (their layout has nothing
    // placed, or the drawing is as saved), which the composer's check says.
    for (const layout of ["none", "same", "changed"] as const) {
      expect(savedLayoutWords(layoutChoice(leftOut), check(layout), 2)).toBeNull();
      expect(savedLayoutWords(layoutChoice(carried), check(layout), 2)).toBeNull();
    }
    // A check from before the choice, for another version, or none: nothing.
    expect(savedLayoutWords(layoutChoice(leftOut), check("added"), 2)).toBeNull();
    expect(savedLayoutWords(layoutChoice(carried), check("removed"), 2)).toBeNull();
    expect(savedLayoutWords(layoutChoice(leftOut), check("removed", 1), 2)).toBeNull();
    expect(savedLayoutWords(layoutChoice(leftOut), null, 2)).toBeNull();
    expect(savedLayoutWords(null, check("removed"), 2)).toBeNull();
  });
});

describe("AI words coming back into the message", () => {
  const AI = "Dear Elaine, thank you for thinking of Trades Hall for your wedding on Friday 20 November. We would be glad to welcome you.";

  it("sees an undo or a paste of the AI's words, whole or in part, and a copy from the draft", () => {
    const watch = aiWordsWatch([AI]);
    expect(watch("", AI)).toBe(true);
    expect(watch("My own words. ", `My own words. ${AI.slice(13, 70)}`)).toBe(true);
    // Line breaks and doubled spaces in the paste do not hide it.
    expect(watch("", AI.replace(/ /gu, "\n  "))).toBe(true);
  });

  it("never sees typing, deleting a little at a time, or editing words already there", () => {
    const watch = aiWordsWatch([AI]);
    let before = AI;
    for (let cut = AI.length - 1; cut >= 0; cut -= 1) {
      expect(watch(before, AI.slice(0, cut))).toBe(false);
      before = AI.slice(0, cut);
    }
    let typed = "";
    for (const letter of "Dear Mr Crawford, thank you for your note.") {
      expect(watch(typed, typed + letter)).toBe(false);
      typed += letter;
    }
    expect(watch(AI, AI.replace("Friday", "Saturday"))).toBe(false);
    expect(watch(AI, `${AI} With warm wishes.`)).toBe(false);
  });

  it("sees a short AI text only whole, none under twenty characters, and nothing when no AI text is in play", () => {
    const short = aiWordsWatch(["Thank you so much, Elaine."]);
    expect(short("", "Thank you so much, Elaine. See you soon.")).toBe(true);
    expect(short("", "Thank you so much, Iain.")).toBe(false);
    expect(aiWordsWatch(["Dear Elaine,"])("", "Dear Elaine, my own words.")).toBe(false);
    expect(aiWordsWatch([])("", AI)).toBe(false);
    expect(aiWordsWatch(["", "  "])("", AI)).toBe(false);
  });

  it("never sees words the booker has read through, moved or brought back, and still sees a second draft's own words", () => {
    const SECOND = "Dear Elaine, thank you for thinking of Trades Hall for your wedding on Friday 20 November. The Grand Hall seats 160 at rounds, with a dance floor beneath the dome.";
    const watch = aiWordsWatch([AI, SECOND], [AI]);
    // The first draft, read: cut, moved or undone, it is the booker's.
    expect(watch("", AI)).toBe(false);
    const moved = `We would be glad to welcome you. ${AI.slice(0, AI.indexOf(" We would"))}`;
    expect(watch(AI, moved)).toBe(false);
    // The second draft's opening is the first's, already read; its own words are not.
    expect(watch(AI, `${AI} The Grand Hall seats 160 at rounds, with a dance floor beneath the dome.`)).toBe(true);
    // A short text held in what was read is not watched.
    expect(aiWordsWatch(["Thank you so much, Elaine."], ["Thank you so much, Elaine. See you."])("", "Thank you so much, Elaine.")).toBe(false);
  });
});

describe("the contract and the deposit, and what keeps a proposal accepted", () => {
  it("shows them to work on while accepted, read only once archived from acceptance, and not otherwise", () => {
    expect(recordsShown({ status: "accepted", linkOpen: true })).toBe("open");
    expect(recordsShown({ status: "archived", linkOpen: true })).toBe("read only");
    // Archived from anything but accepted: the client's link no longer opens, and nothing was accepted to keep.
    expect(recordsShown({ status: "archived", linkOpen: false })).toBeNull();
    expect(recordsShown({ status: "withdrawn", linkOpen: false })).toBeNull();
    expect(recordsShown({ status: "sent", linkOpen: true })).toBeNull();
  });

  it("says why it was not archived in one sentence for each thing still due", () => {
    const unpaid = "Not archived while the deposit asked for is unpaid.";
    const paying = "Not archived until Stripe confirms the deposit's bank payment.";
    const mismatch = "Not archived while Stripe's payment does not match the deposit asked for.";
    const unsigned = "Not archived until the client signs the contract.";
    expect(dueSentences({ deposit: "unpaid", contract: null })).toEqual([unpaid]);
    expect(dueSentences({ deposit: "paying", contract: null })).toEqual([paying]);
    expect(dueSentences({ deposit: "mismatch", contract: null })).toEqual([mismatch]);
    expect(dueSentences({ deposit: null, contract: "unsigned" })).toEqual([unsigned]);
    expect(dueSentences({ deposit: "unpaid", contract: "unsigned" })).toEqual([unpaid, unsigned]);
    expect(dueSentences({ deposit: null, contract: null })).toEqual([]);
  });

  it("follows each section's own reading once it has read since the refusal, and only then", () => {
    const due = { deposit: "unpaid", contract: "unsigned" } as const;
    // Not read again since the refusal (read 3): the reasons stand as the API gave them.
    expect(dueStillStanding(due, 3, null, null)).toEqual(due);
    expect(dueStillStanding(due, 3, { due: null, read: 2 }, { due: null, read: 2 })).toEqual(due);
    // Read again and still the same: they stand.
    expect(dueStillStanding(due, 3, { due: "unpaid", read: 3 }, { due: "unsigned", read: 3 })).toEqual(due);
    // The deposit withdrawn (or paid): its reason goes, the contract's stays.
    expect(dueStillStanding(due, 3, { due: null, read: 3 }, { due: "unsigned", read: 3 })).toEqual({ deposit: null, contract: "unsigned" });
    // Now a bank payment on its way: still money due, said in its own words.
    expect(dueStillStanding(due, 3, { due: "paying", read: 4 }, null)).toEqual({ deposit: "paying", contract: "unsigned" });
    // The contract signed.
    expect(dueStillStanding(due, 3, null, { due: null, read: 3 })).toEqual({ deposit: "unpaid", contract: null });
    // A deposit asked for since a refusal for the signature alone: money is due now, and said.
    expect(dueStillStanding({ deposit: null, contract: "unsigned" }, 3, { due: "unpaid", read: 3 }, null)).toEqual({ deposit: "unpaid", contract: "unsigned" });
    // Read before the refusal, it changes nothing.
    expect(dueStillStanding({ deposit: null, contract: "unsigned" }, 3, { due: "unpaid", read: 2 }, null)).toEqual({ deposit: null, contract: "unsigned" });
  });

  it("keeps the contract's reason while the section shows only versions older than the one refused", () => {
    const due = { deposit: null, contract: "unsigned" } as const;
    // Version 2 refused, but it cannot be shown (its stored document unreadable): version 1, signed, shows as the latest.
    expect(dueStillStanding(due, 3, null, { due: null, read: 3, latest: 1 }, 2)).toEqual(due);
    // No version shown at all.
    expect(dueStillStanding(due, 3, null, { due: null, read: 3, latest: null }, 2)).toEqual(due);
    // A newer version prepared and unsigned: the reason stands.
    expect(dueStillStanding(due, 3, null, { due: "unsigned", read: 3, latest: 3 }, 2)).toEqual(due);
  });

  it("takes the contract's reason away once the section shows the version refused, or a newer one, signed", () => {
    const due = { deposit: null, contract: "unsigned" } as const;
    expect(dueStillStanding(due, 3, null, { due: null, read: 3, latest: 2 }, 2)).toEqual({ deposit: null, contract: null });
    // Version 1 refused; version 2 prepared since and signed by the client: nothing is owed.
    expect(dueStillStanding(due, 3, null, { due: null, read: 3, latest: 2 }, 1)).toEqual({ deposit: null, contract: null });
  });
});

describe("putting the venue's capacity guidance into the note", () => {
  const GUIDANCE = "The venue publishes 180 for dinner in the Grand Hall. Final numbers are confirmed by the venue team.";

  it("fills an empty note with the guidance", () => {
    expect(noteWithGuidance("", GUIDANCE)).toEqual({ ok: true, note: GUIDANCE });
    expect(noteWithGuidance("   ", GUIDANCE)).toEqual({ ok: true, note: GUIDANCE });
  });

  it("keeps what the booker wrote and puts the guidance after it, once", () => {
    const typed = "Dinner for 160 with a dance floor, confirmed by Jo.";
    const once = noteWithGuidance(`${typed}  `, GUIDANCE);
    expect(once).toEqual({ ok: true, note: `${typed} ${GUIDANCE}` });
    // A second press with the same guidance adds nothing more.
    expect(once.ok && noteWithGuidance(once.note, GUIDANCE)).toEqual({ ok: true, note: `${typed} ${GUIDANCE}` });
  });

  it("puts nothing in an empty note that the guidance alone would overfill", () => {
    expect(noteWithGuidance("", "z".repeat(501))).toEqual({ ok: false, problem: "Nothing was put in: the note holds 500 characters, and the guidance comes to 501." });
  });

  it("changes nothing, and says why, when the words and the guidance would not fit in the note", () => {
    const typed = "x".repeat(450);
    const answer = noteWithGuidance(typed, GUIDANCE);
    expect(answer.ok).toBe(false);
    expect(answer.ok ? "" : answer.problem).toBe(
      `Nothing was put in: the note holds 500 characters, and the guidance after the words already there would come to ${String(451 + GUIDANCE.length)}. Shorten the note first.`,
    );
  });
});

describe("what making the link does", () => {
  const MARKS = "Making the link marks the proposal Sent.";
  const NOT_EMAILED = "Nothing is emailed; you send the link.";

  it("says it for a first send, and for one asked to change with a newer version to send", () => {
    expect(sendConsequence(row({ status: "draft", currentVersion: 1 }))).toBe(`${MARKS} ${NOT_EMAILED}`);
    expect(sendConsequence(row({ status: "changes_requested", currentVersion: 2, sentVersion: 1 })))
      .toBe(`${MARKS} Links the client already has will show version 2 too. ${NOT_EMAILED}`);
  });

  it("says when nothing has been saved since the version the client asked to change", () => {
    expect(sendConsequence(row({ status: "changes_requested", currentVersion: 1, sentVersion: 1 })))
      .toBe(`No version has been saved since the one they asked you to change, so they will see version 1 again. ${MARKS} ${NOT_EMAILED}`);
  });

  // It stops nobody, and is said only where the version says nothing and the venue is registered.
  it("says first that the version says nothing about VAT, and what to do about its prices where the venue's are before VAT", () => {
    const unsaid = { status: "draft", currentVersion: 2, latestTotalMinor: 133_000, latestCurrency: "GBP" } as const;
    expect(sendConsequence(row({ ...unsaid, latestVatUnstated: "included" })))
      .toBe(`Version 2 says nothing about VAT. Save a new version first if the client should see it. ${MARKS} ${NOT_EMAILED}`);
    expect(sendConsequence(row({ ...unsaid, latestVatUnstated: "added" })))
      .toBe(`Version 2 comes to £1,330.00 and does not say whether VAT is in that. The venue's prices are before VAT now. Save a new version before it goes, and write any price that already has VAT in it without. ${MARKS} ${NOT_EMAILED}`);
    for (const latestVatUnstated of [null, undefined]) expect(sendConsequence(row({ ...unsaid, latestVatUnstated }))).toBe(`${MARKS} ${NOT_EMAILED}`);
  });

  it("says what a new link opens once it is with the client, or accepted", () => {
    expect(sendConsequence(row({ status: "sent", currentVersion: 1, sentVersion: 1 }))).toBe(`Links the client already has keep working. ${NOT_EMAILED}`);
    expect(sendConsequence(row({ status: "sent", currentVersion: 2, sentVersion: 1 })))
      .toBe(`Links the client already has will show version 2 too. ${NOT_EMAILED}`);
    expect(sendConsequence(row({ status: "accepted", currentVersion: 1, sentVersion: 1 })))
      .toBe(`It opens the version the client accepted, with its contract and deposit. Links they already have keep working. ${NOT_EMAILED}`);
  });
});

describe("a proposal whose links were closed", () => {
  const some = { openLinks: 1, closedLinks: 2 } as const;
  const all = { openLinks: 0, closedLinks: 2 } as const;
  const MARKS = "Making the link marks the proposal Sent.";
  const NOT_EMAILED = "Nothing is emailed; you send the link.";

  it("has none that opens, and had one: an API that counts none says nothing of it", () => {
    expect([all, some, { openLinks: 0, closedLinks: 0 }, { openLinks: 2, closedLinks: 0 }, {}].map((links) => linksClosed(row(links)))).toEqual([true, false, false, false, false]);
  });

  it("is said so in its row and beside its version, in place of what an open link does", () => {
    const sentThen = { status: "sent", currentVersion: 2, sentVersion: 1, sentAt: "2026-09-29T10:00:00.000Z" } as const;
    expect(rowWhen(row({ ...sentThen, ...all }), NOW)).toBe("Sent 3 days ago, links closed");
    expect(rowWhen(row({ ...sentThen, ...some }), NOW)).toBe("Sent 3 days ago, not opened yet");
    // Accepted, it is signed and its deposit paid on a link; one that is over waits for nothing on it.
    const since = { currentVersion: 1, updatedAt: "2026-09-29T10:00:00.000Z" } as const;
    expect(rowWhen(row({ ...since, status: "accepted", ...all }), NOW)).toBe("Accepted 3 days ago, links closed");
    expect(rowWhen(row({ ...since, status: "accepted", ...some }), NOW)).toBe("Accepted 3 days ago");
    expect(rowWhen(row({ ...since, status: "archived", ...all }), NOW)).toBe("Archived 3 days ago");
    expect(linkVersionWords(row({ ...sentThen, ...all }))).toBe("; the client's link, which showed version 1, no longer opens");
    expect(linkVersionWords(row({ ...sentThen, ...some }))).toBe("; the client's link shows version 1");
  });

  it("is told what a new link leaves closed, and that those made since keep working", () => {
    const [stay, since] = ["The links closed before stay closed.", "Links made since the others were closed"];
    for (const [now, what] of [
      [{ status: "sent", currentVersion: 1, sentVersion: 1 }, "keep working"], [{ status: "sent", currentVersion: 2, sentVersion: 1 }, "will show version 2 too"],
    ] as const) {
      expect(sendConsequence(row({ ...now, ...all }))).toBe(`${stay} ${NOT_EMAILED}`);
      expect(sendConsequence(row({ ...now, ...some }))).toBe(`${since} ${what}. ${NOT_EMAILED}`);
    }
    expect(sendConsequence(row({ status: "accepted", currentVersion: 1, sentVersion: 1, ...all })))
      .toBe(`It opens the version the client accepted, with its contract and deposit. ${stay} ${NOT_EMAILED}`);
    expect(sendConsequence(row({ status: "changes_requested", currentVersion: 2, sentVersion: 1, ...all }))).toBe(`${MARKS} ${stay} ${NOT_EMAILED}`);
  });

  const NOBODY = "Nobody can open this proposal by a link you have sent, the client included,";
  const FOR_GOOD = `${NOBODY} and no new link can be made for it.`;

  it("is asked about for good where no new link can be made, with what the client can no longer read, and until a new one where one can", () => {
    const none = { agreement: false, payments: false };
    for (const status of ["draft", "changes_requested", "sent", "accepted"] as const) {
      expect([status, closeLinksQuestion(row({ status, currentVersion: 1 }), { agreement: true, payments: true })]).toEqual([status, `${NOBODY} until you send a new one.`]);
    }
    for (const status of ["archived", "declined", "expired"] as const) {
      expect([status, closeLinksQuestion(row({ status, currentVersion: 1 }), null)]).toEqual([status, FOR_GOOD]);
      expect([status, closeLinksQuestion(row({ status, currentVersion: 1 }), none)]).toEqual([status, FOR_GOOD]);
    }
    const archived = row({ status: "archived", currentVersion: 1 });
    expect(closeLinksQuestion(archived, { agreement: true, payments: true })).toBe(`${FOR_GOOD} The client can no longer read the agreement or their payments there.`);
    expect(closeLinksQuestion(archived, { agreement: true, payments: false })).toBe(`${FOR_GOOD} The client can no longer read the agreement there.`);
    expect(closeLinksQuestion(archived, { agreement: false, payments: true })).toBe(`${FOR_GOOD} The client can no longer read their payments there.`);
    // Not read, or not to be read: said as a thing that may be, never as one that is not.
    for (const behind of [{ agreement: null, payments: false }, { agreement: true, payments: null }]) {
      expect(closeLinksQuestion(archived, behind)).toBe(`${FOR_GOOD} If an agreement or a payment stands on it, the client can no longer read it there.`);
    }
  });

  it("offers a new link once they are closed only where one can be made", () => {
    const closed = "The links sent so far are closed, so nobody can open this proposal by one";
    expect(linksClosedWords(row({ status: "accepted", currentVersion: 1 }))).toBe(`${closed}. Issue a new link if the client should read it.`);
    for (const status of ["archived", "declined", "expired"] as const) {
      expect(linksClosedWords(row({ status, currentVersion: 1 }))).toBe(`${closed}, and no new link can be made for it.`);
    }
  });

  it("is never said to show something on a link, or to be answered on one", () => {
    expect(issueOneTo("sign")).toBe("The client has no link that opens. Issue a new one so that they can sign.");
    const accepted = { status: "accepted", currentVersion: 1 } as const;
    expect(linkShows(row({ ...accepted, ...some }), "shows it as corrected")).toBe("The client’s link shows it as corrected. ");
    expect(linkShows(row({ ...accepted, ...all }), "shows it as corrected")).toBe("The client has no link that opens; a new one shows it as corrected. ");
    expect(linkShows(row({ ...accepted, status: "archived", ...all }), "shows it as corrected")).toBe("");
    expect(answerConsequence("accepted", 2, false, true)).toMatch(/^Version 2 is marked accepted, with this name, way and day\. The client has no link that opens\. A new one says that the venue recorded it\. The contract /u);
    expect(answerConsequence("declined", 2, false, true)).toBe("Version 2 is marked declined. It cannot be sent again.");
    expect(answerConsequence("changes_requested", 2, false, true)).toBe("You can write the next version here, and send it in a new link.");
  });

  it("does not say that the client reads a reply on their link", () => {
    expect(replyReadWords(row({ status: "sent", ...all }))).toBe("The links sent so far are closed, so the client reads it only if you send them a new one.");
    expect(replyReadWords(row({ status: "sent", ...some }))).toBe("The client reads it on their link. Nothing is emailed.");
  });
});

describe("what recording an answer does", () => {
  it("says what happens to the proposal, to the client's link and, where there is one, to the deal", () => {
    expect(answerConsequence("accepted", 2, true))
      .toBe("Version 2 is marked accepted, and their link says that the venue recorded it, with this name, way and day. Its deal, if still open, is marked won. The contract is prepared from the venue's own terms, or here by you while it keeps none, and you can ask for the deposit. It cannot be taken back here.");
    expect(answerConsequence("declined", 2, true)).toBe("Version 2 is marked declined, and their link says so. Its deal, if still open, is marked lost. It cannot be sent again.");
    expect(answerConsequence("changes_requested", 2, true))
      .toBe("You can write the next version here. Until you send it, their link shows version 2, on hold. Its deal, if it stands at Proposal sent, moves to Negotiation.");
    for (const answer of ["accepted", "declined", "changes_requested"] as const) expect(answerConsequence(answer, 1, false)).not.toContain("deal");
  });
});

describe("where the client reads a reply", () => {
  it("is their link while it opens, once it is sent, or nowhere", () => {
    expect(replyReadWords(row({ status: "sent" }))).toBe("The client reads it on their link. Nothing is emailed.");
    expect(replyReadWords(row({ status: "draft", linkOpen: false }))).toBe("The client reads it on their link, once the proposal is sent.");
    expect(replyReadWords(row({ status: "withdrawn", linkOpen: false }))).toBe("Their link no longer opens, so the client will not see it.");
  });
});

describe("a failure on a proposal since left", () => {
  it("names the proposal, and says did not only where that is known", () => {
    expect(elsewhereWords("Autumn gala", "version", false)).toBe("The version of “Autumn gala” did not save. Open it to see why.");
    expect(elsewhereWords("Autumn gala", "version", true)).toBe("We could not confirm whether the version of “Autumn gala” saved. Open it to see where it stands.");
    for (const where of ["step", "version", "reply", "layout", "title", "links"] as const) {
      expect(elsewhereWords("Autumn gala", where, true)).toMatch(/^We could not confirm whether .*“Autumn gala”/u);
      expect(elsewhereWords("Autumn gala", where, false)).toMatch(/did not|was not|were not/u);
    }
  });
});

describe("a proposal renamed since the version it starts from", () => {
  it("is one of the changes the next version makes, for the client reads the name it is saved under", () => {
    expect(nameChange(payload(), "Winter gala")).toEqual(["the name from “Autumn gala” to “Winter gala”"]);
    expect(nameChange(payload(), "Autumn gala")).toEqual([]);
    expect(nameChange(null, "Winter gala")).toEqual([]);
  });
});

describe("a save whose answer was lost, looked for among the versions", () => {
  const said = payload().quote;
  if (said === null) throw new Error("the payload has a quote");

  it("is known by its words and its lines, all of them", () => {
    const sent = payload();
    expect(versionSays(payload(), sent)).toBe(true);
    expect(versionSays(payload({ clientMessage: "Another's words." }), sent)).toBe(false);
    expect(versionSays(payload({ capacityNote: "Up to 180." }), sent)).toBe(false);
    expect(versionSays(payload({ title: "Winter gala" }), sent)).toBe(false);
    expect(versionSays(payload(), payload({ quote: { ...said, lineItems: said.lineItems.slice(0, 1) } }))).toBe(false);
    expect(versionSays(payload(), payload({ quote: { ...said, lineItems: said.lineItems.map((line) => ({ ...line, unitAmountMinor: line.unitAmountMinor + 1 })) } }))).toBe(false);
    expect(versionSays(payload({ quote: null }), payload({ quote: null }))).toBe(true);
    expect(versionSays(payload({ quote: null }), sent)).toBe(false);
  });

  // The one before it can have the very same lines and say nothing of VAT, or say it another way.
  it("is not taken for an older version with the same lines that says something else of VAT", () => {
    const sent = payload({ quote: VAT_ADDED });
    expect(versionSays(payload({ quote: VAT_ADDED }), sent)).toBe(true);
    expect(versionSays(payload({ quote: { ...VAT_ADDED, quoteId: "44444444-4444-4444-8444-444444444444" } }), sent)).toBe(true);
    expect(versionSays(payload({ quote: VAT_INCLUDED }), sent)).toBe(false);
    const { vat: _vat, ...unsaid } = VAT_ADDED;
    expect(versionSays(payload({ quote: { ...unsaid, totalMinor: unsaid.subtotalMinor, lineItems: unsaid.lineItems.map(({ vat: _its, ...line }) => line) } }), sent)).toBe(false);
    expect(versionSays(payload({ quote: { ...VAT_ADDED, lineItems: VAT_ADDED.lineItems.map((line, index) => index === 0 ? { ...line, vat: { treatment: "zero" as const, rateBasisPoints: 0, vatMinor: 0 } } : line) } }), sent)).toBe(false);
    expect(versionSays(payload({ quote: NOT_REGISTERED }), payload({ quote: NOTHING_SAID }))).toBe(false);
  });
});

describe("a line priced by the hour, in what the next version changes", () => {
  it("counts its part hours exactly, as the save will", () => {
    const draft = draftFromVersion(payload());
    const engineer = { description: "Sound engineer", quantity: "2.5", pounds: "120", listed: { pricingRuleId: "r1", ruleType: "per_hour" as const, description: "Sound engineer" } };
    expect(changesOf(payload(), { ...draft, lines: [...draft.lines, engineer] })).toEqual(["the quote from £4,520.50 to £4,820.50"]);
  });
});
