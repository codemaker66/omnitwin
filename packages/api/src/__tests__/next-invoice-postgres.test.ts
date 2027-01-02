import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import Fastify from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isWorkedOut, proposalVersionPayloadDigest, quoteMoney, rotaLocalDate, scheduleOf,
  type InvoiceContent, type NoPaper, type PaymentWritten, type ProposalInvoices, type ProposalPayments, type QuoteSnapshot, type ReturnOf, type Schedule, type ScheduleDue, type ScheduleShare,
  type VatBasis, type VatTreatment, type WorkedOut,
} from "@omnitwin/types";
import { proposalBillTo } from "../db/schema.js";
import { proposalInvoiceRoutes } from "../routes/invoices.js";
import { clearBillTo } from "../services/bill-to-erasure.js";
import { ConfirmRuleBench, type Place, type Reply } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// The invoice for one of an accepted proposal's payments, worked out and not
// issued (T-NNN), through the real routes on migrated PostgreSQL. A wedding and
// a conference worked through by hand, to the penny; the money on record in the
// order in which it was written down; since when the venue is registered for
// VAT; and everything a paper is made of read at one moment.
//
// The clock of the API is set; what the database writes its own time on is given
// the day that the case is about.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const YES_DAY = "2027-03-03";
const noon = (day: string): string => `${day}T12:00:00.000Z`;
const OURS = { legalName: "Riverbank Rooms Ltd", billingAddress: "1 Quay Street\nExampletown\nEX1 1AA", companyNumber: "01234567", billContact: "accounts@riverbank.example.test" };
const REGISTERED = { basis: "included", number: "GB123456789", usualTreatment: "standard", wholeBookingOccasions: [] } as const;
const COUPLE = { name: "Anna Example and Tom Example", address: "2 Sample Road\nExampletown\nEX2 2BB", reference: null };
const BANK = { accountName: "Riverbank Rooms Ltd", sortCode: "123456", accountNumber: "12345678" };

type Line = readonly [description: string, quantity: number, unitAmountMinor: number, treatment?: VatTreatment];
type Term = readonly [ScheduleShare, ScheduleDue];

/** A quote as the API stores one. */
function quoteOf(basis: VatBasis, lines: readonly Line[]): QuoteSnapshot {
  const money = quoteMoney(basis, lines.map(([, quantity, unit, treatment = "standard"]) => ({ lineTotalMinor: quantity * unit, treatment })), YES_DAY);
  return {
    quoteId: null, currency: "GBP", subtotalMinor: money.subtotalMinor, totalMinor: money.totalMinor, vat: { basis, vatMinor: money.vatMinor },
    lineItems: lines.map(([description, quantity, unitAmountMinor], index) => {
      const vat = money.lineVat?.[index];
      return { description, quantity, unitAmountMinor, lineTotalMinor: quantity * unitAmountMinor, ...(vat === undefined ? {} : { vat }) };
    }),
  };
}
const REST: ScheduleShare = { of: "rest" };
const percent = (basisPoints: number): ScheduleShare => ({ of: "percent", basisPoints });
const AT_THE_YES: ScheduleDue = { on: "acceptance" };
const before = (days: number): ScheduleDue => ({ on: "before_event", days });

const WEDDING_DAY = "2027-06-05", CONFERENCE_DAY = "2027-04-15";
const WEDDING: readonly Line[] = [["Grand Hall hire", 1, 180_000], ["Dinner", 140, 6_235], ["Sound engineer", 1, 21_250]];
const wedding = quoteOf("added", WEDDING), THREE: readonly Term[] = [[percent(2_500), AT_THE_YES], [percent(5_000), before(60)], [REST, before(14)]];
const conference = quoteOf("included", [["Meeting room", 1, 45_000, "exempt"], ["Lunch", 40, 1_850], ["Technician", 4, 3_500]]);
const TWO: readonly Term[] = [[percent(2_500), AT_THE_YES], [REST, { on: "after_event", days: 14 }]];

describe.skipIf(paymentsTestUrl === undefined)("the invoice for an agreed payment, worked out, on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("next_invoice"); }, 180_000);
  afterAll(async () => { await bench?.close(); });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(noon(YES_DAY));
  });
  afterEach(() => { vi.useRealTimers(); });

  const sql = (text: string, values: unknown[] = []) => bench.pool.query(text, values);

  /** Accepted by its client on their link that day; with the venue's details, its account and whom to invoice, unless told otherwise. */
  async function accepted(quote: QuoteSnapshot | null, terms: readonly Term[] | null, day: string | null, more: { readonly vat?: "nobody has said" | "not registered"; readonly bare?: boolean; readonly testMailTo?: string } = {}): Promise<Place> {
    const p = await bench.place({ status: "sent", eventDate: day, testMailTo: more.testMailTo, ...(quote === null ? { withoutQuote: true } : { quote }) });
    let schedule: Schedule | undefined;
    if (terms !== null && quote !== null) {
      const agreed = scheduleOf(terms.map(([share, due]) => ({ share, due })), quote.totalMinor, day, YES_DAY);
      if (!agreed.ok) throw new Error(agreed.refusal);
      schedule = { parts: agreed.parts };
    }
    const payload = { ...p.payload, ...(schedule === undefined ? {} : { schedule }) };
    await sql("UPDATE proposal_versions SET payload = $2, source_hash = $3 WHERE proposal_id = $1", [p.proposalId, JSON.stringify(payload), proposalVersionPayloadDigest(payload)]);
    await sql("UPDATE enquiries SET preferred_date = $2 WHERE id = $1", [p.enquiryId, day]);
    await bench.must(bench.call("POST", `/proposal-share/${p.token}/approve`, {}, { version: 1, authorName: "Ada Client", ...(schedule === undefined ? {} : { scheduleShown: true }) }));
    await sql("UPDATE proposal_status_history SET created_at = $2 WHERE proposal_id = $1 AND to_status = 'accepted'", [p.proposalId, noon(YES_DAY)]);
    if (more.bare === true) return p;
    if (more.vat !== "nobody has said") await vat(p, more.vat === "not registered" ? { basis: "not_registered" } : { ...REGISTERED, basis: quote?.vat?.basis === "added" ? "added" : "included" }, "2027-01-04");
    await bench.must(bench.call("PUT", `/venues/${p.venueId}/pay-to`, p.admin, { ...BANK, revision: 0 }));
    await bench.must(bench.call("PUT", `/proposals/${p.proposalId}/bill-to`, p.sales, { ...COUPLE, revision: 0 }));
    return p;
  }

  /** The venue's details saved with this answer about VAT, written down that day. */
  async function vat(p: Place, answer: Record<string, unknown> | null, on: string, at = noon(on)): Promise<void> {
    const url = `/venues/${p.venueId}/billing-details`;
    const { revision } = await bench.must(bench.call<{ readonly revision: number }>("GET", url, p.admin));
    const { rows: before } = await bench.pool.query<{ id: string }>("SELECT id FROM general_audit_log WHERE target_id = $1", [p.venueId]);
    await bench.must(bench.call("PUT", url, p.admin, { ...OURS, vat: answer, revision }));
    // The line of this save, whatever the database takes for today.
    await sql("UPDATE general_audit_log SET created_at = $2 WHERE target_id = $1 AND action = 'venue_billing.vat_changed' AND NOT (id::text = ANY($3))", [p.venueId, at, before.map(({ id }) => id)]);
  }

  /** Money as the office wrote it down then. */
  async function write(p: Place, at: string, over: Record<string, unknown> = {}): Promise<string> {
    const row = { venue_id: p.venueId, proposal_id: p.proposalId, kind: "received", amount_minor: 322_245, currency: "GBP", method: "bank_transfer", paid_on: at.slice(0, 10), idempotency_key: randomUUID(), recorded_by: p.ids.staff, recorded_at: at, ...over };
    const { rows: [made] } = await bench.pool.query<{ id: string }>(
      `INSERT INTO payments (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map((_name, index) => `$${String(index + 1)}`).join(", ")}) RETURNING id`, Object.values(row));
    return made?.id ?? "";
  }

  const url = (p: Place, query = ""): string => `/proposals/${p.proposalId}/invoices${query}`;
  const ask = (p: Place, query = "", headers = p.staff): Promise<Reply<ProposalInvoices>> => bench.call("GET", url(p, query), headers);
  async function next(p: Place, query: string | number): Promise<WorkedOut | NoPaper> {
    const answer = await bench.must(ask(p, typeof query === "number" ? `?part=${String(query)}` : query));
    if (answer.next === null) throw new Error("nothing was worked out");
    return answer.next;
  }
  async function paper(p: Place, query: string | number): Promise<InvoiceContent> {
    const worked = await next(p, query);
    if (!isWorkedOut(worked)) throw new Error(`${worked.refusal}: ${worked.error}`);
    return worked.paper;
  }
  async function refusal(p: Place, query: string | number): Promise<NoPaper> {
    const worked = await next(p, query);
    if (isWorkedOut(worked)) throw new Error("there is a paper");
    return worked;
  }
  const sums = ({ totalMinor, vatMinor, dueOn }: InvoiceContent): readonly unknown[] => [totalMinor, vatMinor, dueOn];

  describe("to the penny", () => {
    it("the wedding of £12,889.80 with £2,148.30 of VAT: three papers, each with its own day", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const three = [await paper(p, 1), await paper(p, 2), await paper(p, 3)];
      expect(three.map(sums)).toEqual([[322_245, 53_708, YES_DAY], [644_490, 107_415, "2027-04-06"], [322_245, 53_707, "2027-05-22"]]);
      expect(three[0]).toMatchObject({
        test: false, from: { name: OURS.legalName, address: OURS.billingAddress, companyNumber: OURS.companyNumber, vatNumber: REGISTERED.number, contact: OURS.billContact }, to: COUPLE,
        about: { eventDay: WEDDING_DAY, version: 1, part: "Deposit", agreedTotalMinor: 1_288_980 }, received: [], payTo: { ...BANK, sortCode: "12-34-56" },
      });
    });

    it("the conference of £1,330.00 with £146.66: a quarter of each rate, then the booking itself less that", async () => {
      const p = await accepted(conference, TWO, CONFERENCE_DAY);
      const [first, last] = [await paper(p, 1), await next(p, 2)];
      expect(sums(first)).toEqual([33_250, 3_667, YES_DAY]);
      if (!isWorkedOut(last)) throw new Error(last.error);
      expect(sums(last.paper)).toEqual([99_750, 10_999, "2027-04-29"]);
      expect(last.paper.rows.map(({ words, quantity, each, netMinor, vatMinor, grossMinor }) => [words, quantity, each, netMinor, vatMinor, grossMinor])).toEqual([
        ["Meeting room", 1, "450.00", 45_000, 0, 45_000], ["Lunch", 40, "15.4167", 61_667, 12_333, 74_000], ["Technician", 4, "29.1667", 11_667, 2_333, 14_000],
      ]);
      expect(last.bookingVatMinor).toBe(14_666);
    });

    it("says no word of VAT at a venue that is not registered", async () => {
      const p = await accepted(quoteOf("not_registered", WEDDING), THREE, WEDDING_DAY, { vat: "not registered" });
      for (const part of [1, 2, 3]) {
        const one = await paper(p, part);
        expect([one.from.vatNumber, one.vatMinor, one.taxPoints, [...one.rows, ...one.less, ...one.amounts].every(({ rate }) => rate === null)]).toEqual([null, 0, [], true]);
      }
    });

    it("lists with the payments what can be invoiced, and works nothing out until one is asked for", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const listed = async (of: Place): Promise<ProposalPayments["invoices"]> => (await bench.must(bench.call<ProposalPayments>("GET", `/proposals/${of.proposalId}/payments`, of.staff))).invoices;
      expect(await listed(p)).toEqual([{ part: 1, name: "Deposit", amountMinor: 322_245 }, { part: 2, name: "Second payment", amountMinor: 644_490 }, { part: 3, name: "Balance", amountMinor: 322_245 }]);
      expect(await bench.must(ask(p))).toEqual({ numbers: "not_started", startedOn: null, invoices: [], next: null });
      expect(await listed(await accepted(wedding, null, WEDDING_DAY, { bare: true }))).toEqual([{ part: 1, name: null, amountMinor: 1_288_980 }]);
      expect(await listed(await accepted(null, null, WEDDING_DAY, { bare: true }))).toEqual([]);
      expect(await listed(await bench.place({ status: "sent", quote: wedding, eventDate: WEDDING_DAY }))).toBeUndefined();
      // Filed away since, it is accepted still.
      await bench.move(p, "archived");
      expect([(await listed(p))?.length, sums(await paper(p, 1))[0]]).toEqual([3, 322_245]);
      // Opened again, nothing of it is.
      const again = await accepted(wedding, THREE, WEDDING_DAY);
      await bench.move(again, "changes_requested");
      expect([await listed(again), (await refusal(again, 1)).refusal]).toEqual([undefined, "NOT_ACCEPTED"]);
    });
  });

  describe("the money on record", () => {
    it("came for the deposit by card, came again by transfer, and the card's went back: the paper says the transfer", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const requestId = (await bench.askFor(p, { version: 1, basis: "amount", amountMinor: 322_245 })).id;
      vi.setSystemTime(noon("2027-03-19"));
      await bench.payByCard(p, requestId, 322_245);
      await write(p, noon("2027-04-02"), { deposit_request_id: requestId });
      vi.setSystemTime(noon("2027-04-03"));
      const held = await next(p, 1);
      expect(isWorkedOut(held) ? held.notes : []).toEqual(["£3,222.45 of the deposit is on record twice, by card and by the venue itself, and both count here as money that has come. If it is the same money, take the venue's own record back."]);
      await bench.refundByCard(requestId, 322_245, new Date(noon("2027-04-03")));
      vi.setSystemTime(noon("2027-04-10"));
      const worked = await next(p, 1);
      expect(worked).toMatchObject({ leftMinor: 0, paper: { received: [{ on: "2027-04-02", how: "by bank transfer", amountMinor: 322_245 }] } });
      expect(isWorkedOut(worked) ? worked.notes : []).toEqual([
        "£3,222.45 was given back on 3 April. If your accounts have a credit note for it, this paper does not know of it.",
        "What was refunded by card is reported as one sum: 3 April is the day last reported, and some of it can have gone back before.",
      ]);
    });

    it("came twice and went back once, and nobody said of which: it asks, and answered it has the same paper as if it had been said at once", async () => {
      const [asked, said] = [await accepted(wedding, THREE, WEDDING_DAY), await accepted(wedding, THREE, WEDDING_DAY)];
      // Before any clock's today: what is written again is written by the database, which takes no day still to come.
      const give = async (p: Place, of?: "first"): Promise<readonly string[]> => {
        const first = await write(p, noon("2026-12-05"), { amount_minor: 200_000 });
        await write(p, noon("2026-12-09"), { amount_minor: 200_000, method: "cheque" });
        return [first, await write(p, noon("2026-12-12"), { kind: "given_back", amount_minor: 100_000, ...(of === undefined ? {} : { returns_id: first, returns_kind: "received" }) })];
      };
      const [first = "", back = ""] = await give(asked);
      await give(said, "first");
      vi.setSystemTime(noon("2027-03-15"));
      expect(await refusal(asked, 1)).toMatchObject({
        refusal: "WHICH_PAYMENT", error: expect.stringContaining("£1,000.00 was given back on 12 December 2026. Say which payment it was.") as string, details: { on: "2026-12-12", amountMinor: 100_000 },
      });
      const returnOf: ReturnOf = { kind: "recorded", id: first };
      expect((await bench.call<PaymentWritten>("POST", `/proposals/${asked.proposalId}/payments/${back}/which`, { ...asked.staff, "idempotency-key": randomUUID() }, { returnOf })).status).toBe(201);
      const [one, other] = [await paper(asked, 1), await paper(said, 1)];
      expect(one).toEqual(other);
      expect(one.received).toEqual([{ on: "2026-12-05", how: "by bank transfer", amountMinor: 100_000 }, { on: "2026-12-09", how: "by cheque", amountMinor: 200_000 }]);
    });

    it("went back to more than ever came, where the venue and then Stripe gave the same payment back: it says so", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const requestId = await bench.askDeposit(p);
      await bench.payByCard(p, requestId);
      const { rows: [card] } = await bench.pool.query<{ id: string }>("SELECT id FROM deposit_payments WHERE deposit_request_id = $1", [requestId]);
      await write(p, noon("2027-03-04"), { kind: "given_back", amount_minor: 50_000, deposit_request_id: requestId, returns_card_id: card?.id });
      await bench.refundByCard(requestId, 50_000, new Date(noon("2027-03-05")));
      vi.setSystemTime(noon("2027-03-08"));
      expect(await refusal(p, 1)).toMatchObject({ refusal: "PAYMENT_MISSING", details: { amountMinor: 50_000 } });
    });

    it("is on its way by card: the paper asks for it all the same, and it is said beside it until it has come", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const requestId = (await bench.askFor(p, { version: 1, basis: "amount", amountMinor: 322_245 })).id;
      await bench.payByCard(p, requestId, 322_245);
      const settling = (processing: boolean): Promise<unknown> => sql(processing
        ? "UPDATE deposit_payments SET processing_at = paid_at, paid_at = NULL, amount_received_minor = NULL, currency_received = NULL WHERE deposit_request_id = $1"
        : "UPDATE deposit_payments SET paid_at = processing_at, processing_at = NULL, amount_received_minor = amount_minor, currency_received = currency WHERE deposit_request_id = $1", [requestId]);
      await settling(true);
      expect(await next(p, 1)).toMatchObject({ leftMinor: 322_245, paper: { received: [] }, notes: ["£3,222.45 of the deposit is on its way by card, and is on no paper yet."] });
      await settling(false);
      expect(await next(p, 1)).toMatchObject({ leftMinor: 0, notes: [] });
    });

    it("leaves something to pay, or nothing", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      await write(p, noon(YES_DAY), { amount_minor: 100_000 });
      expect(await next(p, 1)).toMatchObject({ leftMinor: 222_245, paper: { totalMinor: 322_245, received: [{ on: YES_DAY, amountMinor: 100_000 }] } });
      await write(p, noon(YES_DAY), { amount_minor: 222_245, method: "cash" });
      expect(await next(p, 1)).toMatchObject({ leftMinor: 0, paper: { taxPoints: [] } });
      expect(await next(p, 2)).toMatchObject({ leftMinor: 644_490, paper: { received: [] } });
    });
  });

  describe("since when the venue is registered for VAT", () => {
    const { number, usualTreatment, wholeBookingOccasions } = REGISTERED;
    const answer = (basis: "included" | "added") => ({ basis, number, usualTreatment, wholeBookingOccasions });
    const NOT = { basis: "not_registered" };

    it("nobody has ever said: there is no paper, and it says who has to say it", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY, { vat: "nobody has said" });
      expect(await refusal(p, 1)).toEqual({
        refusal: "BILLING_DETAILS_MISSING", details: { name: true, address: true, vat: true },
        error: "The venue's name and address on invoices are not set. Nobody has said yet whether the venue is registered for VAT.",
      });
    });

    it("said once: it has been so for every day before, too", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY, { vat: "nobody has said" });
      await write(p, noon("2027-03-03"));
      await vat(p, answer("added"), "2027-03-20");
      vi.setSystemTime(noon("2027-03-21"));
      expect(await paper(p, 1)).toMatchObject({ vatMinor: 53_708, received: [{ amountMinor: 322_245 }] });
    });

    it("prices with VAT in them became prices before VAT: it was registered all along", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY, { vat: "nobody has said" });
      await vat(p, answer("included"), "2027-01-04");
      await vat(p, answer("added"), "2027-03-20");
      await write(p, noon("2027-03-03"));
      vi.setSystemTime(noon("2027-03-21"));
      expect((await paper(p, 1)).vatMinor).toBe(53_708);
    });

    it("left and came back while money was on its way: its accountant has to say", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      await vat(p, NOT, "2027-03-10");
      await vat(p, answer("added"), "2027-03-20");
      await write(p, noon("2027-03-15"));
      vi.setSystemTime(noon("2027-03-21"));
      expect((await refusal(p, 1)).refusal).toBe("ACCOUNTANT_DECIDES");
    });

    it("a slip put right on the same day changes nothing", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      await vat(p, NOT, "2027-03-15", "2027-03-15T09:00:00.000Z");
      await vat(p, answer("added"), "2027-03-15", "2027-03-15T09:04:00.000Z");
      await write(p, noon("2027-03-15"));
      vi.setSystemTime(noon("2027-03-21"));
      expect((await paper(p, 1)).vatMinor).toBe(53_708);
    });

    it("an answer that was taken back is none: it counts from the next one", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      await sql("INSERT INTO general_audit_log (action, target_type, target_id, summary, metadata, created_at) VALUES ('venue_billing.vat_changed', 'venue', $1, 'x', $2, $3)",
        [p.venueId, JSON.stringify({ to: { basis: null } }), noon("2027-03-10")]);
      await write(p, noon("2027-03-15"));
      vi.setSystemTime(noon("2027-03-21"));
      expect((await paper(p, 1)).vatMinor).toBe(53_708);
    });

    it("not registered, and that taken back: it is registered from its next answer on, and not from the day that it said neither", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY, { vat: "not registered" });
      await vat(p, null, "2027-03-10");
      await vat(p, answer("added"), "2027-03-20");
      await write(p, noon("2027-03-15"));
      vi.setSystemTime(noon("2027-03-21"));
      expect((await refusal(p, 1)).refusal).toBe("ACCOUNTANT_DECIDES");
    });
  });

  describe("why there is none, and the day that somebody gives", () => {
    it("asks for a day where no payments are agreed, and takes the one that is given", async () => {
      const p = await accepted(wedding, null, WEDDING_DAY);
      expect(await refusal(p, 1)).toMatchObject({ refusal: "DUE_DAY_NEEDED", details: { because: "no_payments" } });
      expect(await refusal(p, "?part=1&dueOn=2027-03-02")).toMatchObject({ refusal: "DUE_DAY_NEEDED", details: { because: "day_passed" } });
      expect(sums(await paper(p, "?part=1&dueOn=2027-03-31"))).toEqual([1_288_980, 214_830, "2027-03-31"]);
      expect((await refusal(p, 2)).refusal).toBe("NO_SUCH_PART");
    });

    it("says what is missing: whom it is for, an accepted version, a price, a version that can be read", async () => {
      const bare = await accepted(wedding, THREE, WEDDING_DAY, { bare: true });
      await vat(bare, { ...REGISTERED, basis: "added" }, "2027-01-04");
      expect(await refusal(bare, 1)).toMatchObject({ refusal: "BILL_TO_MISSING" });
      expect((await refusal(await bench.place({ status: "sent", quote: wedding, eventDate: WEDDING_DAY }), 1)).refusal).toBe("NOT_ACCEPTED");
      expect((await refusal(await accepted(null, null, WEDDING_DAY), 1)).refusal).toBe("NO_QUOTE");
      // Of a later release: payments that are written in another way, and a price in other money, which would be read as pounds.
      for (const later of [{ schedule: { parts: "in another way" } }, { quote: { ...wedding, currency: "EUR" } }]) {
        const unread = await accepted(wedding, THREE, WEDDING_DAY);
        await sql("UPDATE proposal_versions SET payload = payload || $2::jsonb WHERE proposal_id = $1", [unread.proposalId, JSON.stringify(later)]);
        expect(await refusal(unread, 1)).toEqual({ refusal: "VERSION_UNREAD", error: "The accepted version cannot be read here, so no invoice can be worked out from it. Make this invoice in your accounts.", details: {} });
        expect((await bench.must(bench.call<ProposalPayments>("GET", `/proposals/${unread.proposalId}/payments`, unread.staff))).invoices).toBeUndefined();
      }
    });

    it("is made out to nobody once an erasure has taken whom it was for", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      expect((await paper(p, 1)).to).toEqual(COUPLE);
      await bench.db.transaction((tx) => clearBillTo(tx, eq(proposalBillTo.proposalId, p.proposalId), { at: new Date(), reason: "erasure" }));
      expect(await refusal(p, 1)).toMatchObject({ refusal: "BILL_TO_MISSING", error: "Whom the invoice is made out to was removed on 3 March. It is needed again." });
    });

    it("says the day on which it was taken by the venue's own calendar", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      vi.setSystemTime(noon("2027-07-03"));
      // Half past midnight on 1 July in Glasgow.
      await bench.db.transaction((tx) => clearBillTo(tx, eq(proposalBillTo.proposalId, p.proposalId), { at: new Date("2027-06-30T23:30:00.000Z"), reason: "erasure" }));
      expect((await refusal(p, 1)).error).toBe("Whom the invoice is made out to was removed on 1 July. It is needed again.");
    });

    it("has no bank details while nobody has written any down, and never at a test venue, whose paper is a test", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY, { bare: true });
      await vat(p, { ...REGISTERED, basis: "added" }, "2027-01-04");
      await bench.must(bench.call("PUT", `/proposals/${p.proposalId}/bill-to`, p.sales, { ...COUPLE, revision: 0 }));
      expect(await paper(p, 1)).toMatchObject({ test: false, payTo: null });
      const test = await accepted(wedding, THREE, WEDDING_DAY, { testMailTo: "tester@example.test" });
      expect(await paper(test, 1)).toMatchObject({ test: true, payTo: null });
    });
  });

  describe("one moment, and whom it is for", () => {
    /** Every table that a paper is made of, and a change of what it says there. */
    const CHANGES: Readonly<Record<string, readonly [string, (p: Place) => unknown[]]>> = {
      payments: [`INSERT INTO payments (venue_id, proposal_id, kind, amount_minor, currency, method, paid_on, idempotency_key, recorded_by, recorded_at)
        VALUES ($1, $2, 'received', 5000, 'GBP', 'cash', '2027-03-03', gen_random_uuid(), gen_random_uuid(), '2027-03-03T11:00:00Z')`, (p) => [p.venueId, p.proposalId]],
      enquiries: ["UPDATE enquiries SET preferred_date = '2027-06-12' WHERE id = $1", (p) => [p.enquiryId]],
      proposal_bill_to: ["UPDATE proposal_bill_to SET name = 'Another Example' WHERE proposal_id = $1", (p) => [p.proposalId]],
      venue_billing_details: ["UPDATE venue_billing_details SET legal_name = 'Another Name Ltd' WHERE venue_id = $1", (p) => [p.venueId]],
      venue_pay_to: ["UPDATE venue_pay_to SET account_number = '87654321' WHERE venue_id = $1", (p) => [p.venueId]],
      general_audit_log: [`INSERT INTO general_audit_log (action, target_type, target_id, summary, metadata, created_at)
        VALUES ('venue_billing.vat_changed', 'venue', $1, 'x', '{"to": {"basis": "not_registered"}}', '2026-12-01T12:00:00Z')`, (p) => [p.venueId]],
    };

    it.each(Object.keys(CHANGES))("a paper that waits at %s while all of them change has none of the changes, and the next has every one", async (table) => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const was = await next(p, 1);
      const { answer, waited } = await bench.asItLands(async (theirs) => {
        await theirs.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
        for (const [text, values] of Object.values(CHANGES)) await theirs.query(text, values(p));
      }, () => next(p, 1));
      expect([waited, answer]).toEqual([true, was]);
      expect(await next(p, 1)).toMatchObject({
        leftMinor: 317_245, paper: { from: { name: "Another Name Ltd" }, to: { name: "Another Example" }, payTo: { accountNumber: "87654321" }, about: { eventDay: "2027-06-12" }, received: [{ how: "in cash", amountMinor: 5_000 }] },
      });
    });

    it("is of the version that was accepted, also once the platform's operator has saved another behind it", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const was = await next(p, 1);
      await bench.must(bench.call("POST", `/proposals/${p.proposalId}/versions`, p.platformAdmin, { ...p.payload, title: "Saved behind it", quote: null }));
      const { rows: [stands] } = await bench.pool.query<{ current_version: number; sent_version: number }>("SELECT current_version, sent_version FROM proposals WHERE id = $1", [p.proposalId]);
      expect(stands).toEqual({ current_version: 2, sent_version: 1 });
      expect(await next(p, 1)).toEqual(was);
    });

    it("names each version that was accepted before this one, and no version that was only sent, or is accepted again", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      // The order of what was saved, sent and answered is the database's own.
      await sql("UPDATE proposal_status_history SET created_at = now() WHERE proposal_id = $1 AND to_status = 'accepted'", [p.proposalId]);
      const { rows: [first] } = await bench.pool.query<{ payload: Record<string, unknown> }>("SELECT payload FROM proposal_versions WHERE proposal_id = $1", [p.proposalId]);
      const notes = async (): Promise<readonly string[]> => {
        const worked = await next(p, 1);
        return isWorkedOut(worked) ? worked.notes : [worked.error];
      };
      const sendNext = async (version: number): Promise<void> => {
        await bench.move(p, "changes_requested");
        const payload = { ...first?.payload, title: `Written anew, ${String(version)}` };
        await sql("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash, created_by) SELECT proposal_id, $2, $3, $4, created_by FROM proposal_versions WHERE proposal_id = $1 AND version = 1",
          [p.proposalId, version, JSON.stringify(payload), proposalVersionPayloadDigest(payload as Parameters<typeof proposalVersionPayloadDigest>[0])]);
        await sql("UPDATE proposals SET current_version = $2 WHERE id = $1", [p.proposalId, version]);
        await bench.move(p, "sent", p.staff);
      };
      const approve = (version: number): Promise<unknown> => bench.must(bench.call("POST", `/proposal-share/${p.token}/approve`, {}, { version, authorName: "Ada Client", scheduleShown: true }));
      expect(await notes()).toEqual([]);
      await bench.move(p, "changes_requested");
      await bench.move(p, "sent", p.staff);
      await approve(1);
      expect(await notes()).toEqual([]);
      // The second is sent and never accepted, the third is.
      for (const version of [2, 3]) await sendNext(version);
      await approve(3);
      expect(await notes()).toEqual(["Version 1 was accepted before this one. If your accounts have an invoice from it, this paper does not know of it."]);
    });

    it("is not there for a proposal that was removed", async () => {
      const p = await bench.place({ status: "sent", quote: wedding, eventDate: WEDDING_DAY });
      expect((await ask(p)).status).toBe(200);
      expect((await bench.call("DELETE", `/proposals/${p.proposalId}`, p.staff)).status).toBe(204);
      const gone = await ask(p);
      expect([gone.status, gone.body.code]).toEqual([404, "PROPOSAL_NOT_FOUND"]);
    });

    it("is for the commercial team of the proposal's own venue, answered to everybody else as whom to invoice is", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      for (const headers of [p.staff, p.sales, p.manager, p.admin]) expect((await ask(p, "?part=1", headers)).status).toBe(200);
      const someone = (role: string, venueId: string | null) => ({ authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: "one@example.test", role, venueId, platformRole: "none" })}` });
      for (const headers of [{}, p.otherAdmin, someone("hallkeeper", p.venueId), someone("client", null), someone("sales", p.otherVenueId)]) {
        const [mine, theirs] = [await ask(p, "?part=1", headers), await bench.call("GET", `/proposals/${p.proposalId}/bill-to`, headers)];
        expect([401, 403, 404]).toContain(mine.status);
        expect([mine.status, mine.body.code]).toEqual([theirs.status, theirs.body.code]);
        expect(mine.text).not.toContain(COUPLE.name);
      }
      expect((await bench.call("GET", `/proposals/${randomUUID()}/invoices?part=1`, p.staff)).body.code).toBe("PROPOSAL_NOT_FOUND");
    });

    it("is kept by no cache, and a question that it cannot read is refused", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const answer = await bench.server.inject({ method: "GET", url: url(p, "?part=1"), headers: p.staff });
      expect(answer.headers["cache-control"]).toBe("private, no-store");
      for (const query of ["?part=0", "?part=7", "?part=1.5", "?part=the%20first", "?part=1&dueOn=2027-02-30", "?part=1&dueOn=tomorrow", "?part=1&paidBy=x", "?dueOn=2027-03-31"]) {
        expect([query, (await ask(p, query)).body.code]).toEqual([query, "VALIDATION_ERROR"]);
      }
      expect((await bench.call("GET", "/proposals/none/invoices?part=1", p.staff)).status).toBe(400);
    });

    it("puts no address and no bank details into a line of the log, or into what it says went wrong", async () => {
      const p = await accepted(wedding, THREE, WEDDING_DAY);
      const lines: string[] = [];
      const server = Fastify({ logger: { level: "trace", stream: { write: (line: string) => { lines.push(line); } } } });
      await server.register(proposalInvoiceRoutes, { db: bench.db, prefix: "/proposals" });
      try {
        expect((await server.inject({ method: "GET", url: url(p, "?part=1"), headers: p.staff })).body).toContain(COUPLE.name);
        await sql("UPDATE general_audit_log SET metadata = '{\"to\": \"nothing that can be read\"}' WHERE target_id = $1", [p.venueId]);
        const broken = await server.inject({ method: "GET", url: url(p, "?part=1"), headers: p.staff });
        expect([broken.statusCode, lines.length > 2]).toEqual([500, true]);
        const said = `${lines.join("\n")}\n${broken.body}`;
        for (const secret of ["Example and Tom", "Sample Road", "Quay Street", BANK.accountNumber, BANK.sortCode, "12-34-56", REGISTERED.number]) expect(said, secret).not.toContain(secret);
      } finally {
        await server.close();
      }
      // The log is read from the disk the first time that anything writes one.
    }, 120_000);
  });

  it("reads the day on the venue's own calendar", async () => {
    const p = await accepted(wedding, THREE, WEDDING_DAY);
    vi.setSystemTime("2027-03-28T23:30:00.000Z");
    expect(rotaLocalDate(Date.now(), "Europe/London")).toBe("2027-03-29");
    expect((await paper(p, 1)).dueOn).toBe("2027-03-29");
  });
});
