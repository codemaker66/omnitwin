import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BookingReadinessSchema, DiaryCommandAckSchema, DiaryCommandSchema, type BookingReadiness, type CalendarResponse, type ReadyToConfirm,
} from "@omnitwin/types";
import { AFTERNOON, ALL_THREE, ConfirmRuleBench, HOLD_DAY, type Place } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";
import { executeDiaryCommand, realDiaryCommandDeps } from "../services/diary-commands.js";
import { removeVenueTeamMember } from "../services/venue-team-removal.js";

// ---------------------------------------------------------------------------
// A booking confirmed by the venue's rule (T-1116), through the real routes on
// migrated PostgreSQL:
//
//   - what a booking has on record, each fact with its source, and "not known"
//     where nobody can say; the sums only for whoever works the pipeline;
//   - the rule holds wherever a booking is confirmed, against a deposit taken
//     back or a proposal withdrawn a moment before too; an exception needs the
//     venue's leave and a reason;
//   - what a confirmation rested on is kept with it, once however often the
//     press is sent;
//   - whoever holds that time as well is told, and whoever may confirm a
//     booking is told once that it is ready;
//   - a venue without a rule confirms as it always did.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const DEPOSIT_ALONE = { ...ALL_THREE, needsAccepted: false, needsSigned: false };
const WITH_EXCEPTION = { ...ALL_THREE, allowsException: true };
const EVENING = { startsAt: `${HOLD_DAY}T17:00:00.000Z`, endsAt: `${HOLD_DAY}T23:00:00.000Z` };
/** HOLD_DAY in words, as the notices say it. */
const SATURDAY = "Saturday 10 May 2031";
const NEXT_DAY = { startsAt: "2031-05-11T12:00:00.000Z", endsAt: "2031-05-11T20:00:00.000Z" };

describe.skipIf(paymentsTestUrl === undefined)("confirming a booking by the venue's rule, on migrated PostgreSQL", () => {
  let bench: ConfirmRuleBench;
  beforeAll(async () => { bench = await ConfirmRuleBench.open("confirm_by_rule"); }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const press = (headers: Record<string, string>, key: string = randomUUID()) => ({ ...headers, "idempotency-key": key });
  const keptOn = async (p: Place, bookingId: string) => (await bench.readiness(p, bookingId)).confirmations;

  describe("what a booking has on record", () => {
    it("says each fact with the record it was read from, and what is not there", async () => {
      const p = await bench.place({ status: "sent" });
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      expect(await bench.readiness(p, booking.id)).toMatchObject({
        bookingId: booking.id, rule: ALL_THREE, ready: false, unknown: null, proposalId: p.proposalId, alsoHeldBy: [], confirmations: [],
        basis: { accepted: { state: "missing" }, signed: { state: "missing" }, deposit: { state: "missing" } },
      });

      await bench.accept(p);
      const request = await bench.askDeposit(p);
      const version = await bench.prepare(p);
      expect((await bench.readiness(p, booking.id)).basis).toMatchObject({
        accepted: { state: "met", proposalId: p.proposalId, version: 1, at: expect.any(String) as string },
        signed: { state: "missing", agreementId: version.id, version: 1, at: null },
        deposit: { state: "missing", requestId: request, stands: "requested", cameBy: null, amountMinor: 50_000, onRecordMinor: 0, currency: "GBP" },
      });

      await bench.sign(p);
      await bench.record(p, request);
      expect(await bench.readiness(p, booking.id)).toMatchObject({
        ready: true,
        basis: {
          signed: { state: "met", agreementId: version.id, version: 1, at: expect.any(String) as string },
          deposit: { state: "met", requestId: request, stands: "paid", cameBy: "written_down", amountMinor: 50_000, onRecordMinor: 50_000, currency: "GBP" },
        },
      });
    });

    it("counts a deposit paid by card, and one written down where none was asked for", async () => {
      const byCard = await bench.place();
      await bench.setRule(byCard, DEPOSIT_ALONE);
      const first = await bench.hold(byCard);
      const request = await bench.askDeposit(byCard);
      await bench.payByCard(byCard, request);
      expect((await bench.readiness(byCard, first.id)).basis.deposit).toEqual({
        state: "met", requestId: request, stands: "paid", cameBy: "card", amountMinor: 50_000, onRecordMinor: 50_000, currency: "GBP",
      });

      const unasked = await bench.place();
      await bench.setRule(unasked, DEPOSIT_ALONE);
      const second = await bench.hold(unasked);
      await bench.record(unasked, null, 30_000);
      expect((await bench.readiness(unasked, second.id)).basis.deposit).toEqual({
        state: "met", requestId: null, stands: "not_asked", cameBy: "written_down", amountMinor: null, onRecordMinor: 30_000, currency: "GBP",
      });
    });

    it("does not take a part of the deposit for the deposit", async () => {
      const p = await bench.place();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      await bench.record(p, await bench.askDeposit(p), 20_000);
      expect((await bench.readiness(p, booking.id)).basis.deposit).toMatchObject({ state: "missing", cameBy: null, amountMinor: 50_000, onRecordMinor: 20_000 });
    });

    it("asks for the agreement in force: one made since the client signed is not signed", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsDeposit: false });
      const booking = await bench.hold(p);
      await bench.sign(p);
      expect((await bench.readiness(p, booking.id)).ready).toBe(true);
      const newer = await bench.prepare(p, "1. The deposit is 25% of the hire fee.\n2. Music ends at midnight.");
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, basis: { signed: { state: "missing", agreementId: newer.id, version: 2 } } });
    });

    it("asks for an agreement to the version that was accepted: one signed for an earlier offer is not signed", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsDeposit: false });
      const booking = await bench.hold(p);
      const signed = await bench.sign(p);
      expect((await bench.readiness(p, booking.id)).ready).toBe(true);
      await bench.pool.query("UPDATE proposals SET current_version = 2, sent_version = 2 WHERE id = $1", [p.proposalId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({
        ready: false, basis: { accepted: { state: "met", version: 2 }, signed: { state: "missing", agreementId: signed.id, version: 1, at: null } },
      });
      expect(await bench.confirm(p, booking.id)).toMatchObject({ status: 409, body: { code: "CONFIRM_RULE_NOT_MET" } });
    });

    it("says that it does not know where no proposal is joined to the booking, and where two are accepted", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      await bench.complete(p);
      const alone = await bench.otherHold(p, "Guild dinner");
      expect(await bench.readiness(p, alone.id)).toMatchObject({
        ready: false, unknown: "no_proposal", proposalId: null,
        basis: { accepted: { state: "not_known" }, signed: { state: "not_known" }, deposit: { state: "not_known" } },
      });

      const booking = await bench.hold(p);
      expect((await bench.readiness(p, booking.id)).ready).toBe(true);
      await bench.pool.query(
        "INSERT INTO proposals (venue_id, event_id, title, status, current_version, sent_version, sent_at) VALUES ($1, $2, 'A second offer', 'accepted', 1, 1, now())", [p.venueId, p.proposalEventId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, unknown: "two_accepted", basis: { accepted: { state: "not_known" } } });
    });

    it("counts only an accepted one of two proposals for the event, whichever is newer", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false, needsDeposit: false });
      const booking = await bench.hold(p);
      await bench.pool.query(
        "INSERT INTO proposals (venue_id, event_id, title, status, current_version, sent_version, sent_at, updated_at) VALUES ($1, $2, 'Another offer', 'sent', 1, 1, now(), now() + interval '1 day')", [p.venueId, p.proposalEventId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: true, proposalId: p.proposalId });
      await bench.pool.query("UPDATE proposals SET status = 'archived' WHERE id = $1", [p.proposalId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, unknown: null, basis: { accepted: { state: "missing" } } });
    });

    it("joins a booking to its enquiry's proposal while that has no event, and never to another event's", async () => {
      const p = await bench.place({ ownEvent: false });
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false, needsDeposit: false });
      const booking = await bench.hold(p);
      await bench.pool.query("UPDATE bookings SET enquiry_id = $2 WHERE id = $1", [booking.id, p.enquiryId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: true, proposalId: p.proposalId });
      await bench.pool.query("UPDATE proposals SET event_id = $2 WHERE id = $1", [p.proposalId, p.eventId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, unknown: "no_proposal" });
    });

    it("is read by whoever reads the booking, with sums only for those who work the pipeline", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      await bench.complete(p);
      await bench.confirm(p, booking.id);
      const url = `/bookings/${booking.id}/readiness`;
      for (const headers of [p.staff, p.admin, p.manager, p.sales]) {
        expect((await bench.call<BookingReadiness>("GET", url, headers)).body.data?.basis.deposit).toMatchObject({ state: "met", amountMinor: 50_000, onRecordMinor: 50_000 });
      }
      const porter = await bench.call<BookingReadiness>("GET", url, p.hallkeeper);
      expect(porter.body.data?.basis.deposit).toMatchObject({ state: "met", amountMinor: null, onRecordMinor: null, currency: null });
      expect(porter.body.data?.confirmations[0]?.basis.deposit).toMatchObject({ state: "met", amountMinor: null, onRecordMinor: null, currency: null });
      expect(porter.text).not.toMatch(/Minor":\d|GBP/u);
      expect((await bench.call("GET", url, p.otherStaff)).status).toBe(403);
      expect((await bench.call("GET", url)).status).toBe(401);
      expect((await bench.call("GET", `/bookings/${randomUUID()}/readiness`, p.staff)).status).toBe(404);
    });
  });

  describe("where a booking is confirmed", () => {
    it("refuses one that has not what the rule asks for, says what is missing, and leaves it as it stood", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      await bench.sign(p);
      for (const headers of [p.staff, p.admin]) {
        const refused = await bench.confirm(p, booking.id, {}, headers);
        expect([refused.status, refused.body.code, refused.body.error]).toEqual([409, "CONFIRM_RULE_NOT_MET",
          "Not confirmed: the deposit is not received. This venue confirms a booking once its proposal is accepted, its agreement is signed and its deposit is received. "
          + "Open the booking in the Diary to see what is on record."]);
        expect(refused.body.details).toMatchObject({ bookingId: booking.id, ready: false, proposalId: p.proposalId, basis: { signed: { state: "met" }, deposit: { state: "missing" } } });
      }
      expect([await bench.kindOf(booking.id), await bench.confirmations(booking.id)]).toEqual(["hold", 0]);
      await bench.record(p, await bench.askDeposit(p));
      expect((await bench.confirm(p, booking.id)).body.data?.kind).toBe("ink");
      expect(await bench.kindOf(booking.id)).toBe("ink");
    });

    it("refuses one with no proposal, and one with two accepted, by its own words", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const alone = await bench.otherHold(p, "Guild dinner");
      expect((await bench.confirm(p, alone.id)).body.error).toMatch(/^Not confirmed: no proposal is joined to this booking, so nobody can say what is on record for it\./u);
      await bench.complete(p);
      const booking = await bench.hold(p);
      await bench.pool.query(
        "INSERT INTO proposals (venue_id, event_id, title, status, current_version, sent_version, sent_at) VALUES ($1, $2, 'A second offer', 'accepted', 1, 1, now())", [p.venueId, p.proposalEventId]);
      expect((await bench.confirm(p, booking.id)).body.error).toMatch(/^Not confirmed: two proposals for this event are accepted, so nobody can say which one counts\./u);
    });

    it("takes a reason instead only where the venue allows it, and keeps it", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      const reason = "A client of twenty years. The deposit follows on Friday.";
      expect((await bench.confirm(p, booking.id, { exceptionReason: reason })).body.code).toBe("CONFIRM_RULE_NOT_MET");
      await bench.setRule(p, WITH_EXCEPTION, 1);
      const unsaid = await bench.confirm(p, booking.id);
      expect(unsaid.body.code).toBe("CONFIRM_RULE_NOT_MET");
      expect(unsaid.body.error).toMatch(/or give a reason to confirm it all the same\.$/u);
      for (const wrong of ["", "   ", "x".repeat(501), "4242 4242 4242 4242"]) {
        expect([wrong.slice(0, 20), (await bench.confirm(p, booking.id, { exceptionReason: wrong })).status]).toEqual([wrong.slice(0, 20), 400]);
      }
      expect((await bench.confirm(p, booking.id, { exceptionReason: `  ${reason}  ` })).body.data?.kind).toBe("ink");
      expect(await keptOn(p, booking.id)).toMatchObject([{
        confirmedBy: "Fixture staff", rule: WITH_EXCEPTION, exception: true, exceptionReason: reason, reasonRemoved: false,
        basis: { accepted: { state: "met", version: 1 }, signed: { state: "missing" }, deposit: { state: "missing" } },
      }]);
    });

    it("asks the same over the Diary's live channel: refused with what stands, as a request is, then confirmed there for a reason", async () => {
      const p = await bench.place();
      await bench.setRule(p, WITH_EXCEPTION);
      const booking = await bench.hold(p);
      await bench.sign(p);
      const actor = { id: p.ids.staff, role: "staff", venueId: p.venueId, platformRole: "none" } as const;
      // As an open Diary sends it and hears of it: through the channel's own shapes, there and back.
      const live = async (payload: Record<string, unknown>) => {
        const command = DiaryCommandSchema.parse({ kind: "booking.transition", commandId: randomUUID(), bookingId: booking.id, payload: { toState: "ink", ...payload } });
        const { ack, changed } = await executeDiaryCommand(bench.db, actor, p.venueId, command, realDiaryCommandDeps(bench.db));
        return { ack: DiaryCommandAckSchema.parse(JSON.parse(JSON.stringify(ack))), changed };
      };

      const refused = await live({});
      expect(refused.ack).toMatchObject({ outcome: "rejected", replay: false, status: 409, code: "CONFIRM_RULE_NOT_MET" });
      expect(BookingReadinessSchema.parse(refused.ack.details)).toMatchObject({
        bookingId: booking.id, rule: WITH_EXCEPTION, ready: false, proposalId: p.proposalId, basis: { signed: { state: "met" }, deposit: { state: "missing" } },
      });
      const asked = await bench.confirm(p, booking.id);
      expect([refused.ack.error, refused.ack.details]).toEqual([asked.body.error, asked.body.details]);
      expect([refused.changed, await bench.kindOf(booking.id), await bench.confirmations(booking.id)]).toEqual([null, "hold", 0]);

      const reason = "A client of twenty years. The deposit follows on Friday.";
      const confirmed = await live({ exceptionReason: reason });
      expect(confirmed.ack).toMatchObject({ outcome: "applied", replay: false, status: 200, booking: { id: booking.id, state: "ink" } });
      expect(confirmed.changed).toMatchObject({ bookingId: booking.id, venueId: p.venueId });
      expect(await keptOn(p, booking.id)).toMatchObject([{
        confirmedBy: "Fixture staff", rule: WITH_EXCEPTION, exception: true, exceptionReason: reason,
        basis: { accepted: { state: "met" }, signed: { state: "met" }, deposit: { state: "missing" } },
      }]);
    });

    it("keeps no reason where the rule was met: there was no exception", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...WITH_EXCEPTION, needsSigned: false, needsDeposit: false });
      const booking = await bench.hold(p);
      expect((await bench.confirm(p, booking.id, { exceptionReason: "Typed before the client accepted." })).status).toBe(200);
      expect(await keptOn(p, booking.id)).toMatchObject([{ exception: false, exceptionReason: null }]);
    });

    it("holds a booking written as confirmed at once to the same rule", async () => {
      const p = await bench.place();
      await bench.setRule(p, WITH_EXCEPTION);
      const made = (over: Record<string, unknown>) => bench.call<{ id: string }>("POST", "/bookings", p.staff, { venueId: p.venueId, spaceId: p.spaceId, kind: "ink", title: "Autumn gala", ...AFTERNOON, ...over });
      const refused = await made({});
      expect([refused.status, refused.body.code]).toEqual([409, "CONFIRM_RULE_NOT_MET"]);
      expect(refused.body.error).toMatch(/^Not saved: no proposal is joined to this booking.* Save it as provisional, and confirm it from there\.$/u);
      expect((await made({ eventId: p.proposalEventId })).body.error).toMatch(/^Not saved: the agreement is not signed and the deposit is not received\./u);
      expect((await bench.pool.query("SELECT 1 FROM bookings WHERE venue_id = $1", [p.venueId])).rows).toEqual([]);
      await bench.complete(p);
      const booking = await bench.must(made({ eventId: p.proposalEventId }));
      expect(await keptOn(p, booking.id)).toMatchObject([{ confirmedBy: "Fixture staff", exception: false, basis: { deposit: { state: "met" } } }]);
    });

    it("does not confirm for a role that only reads the Diary, whatever is on record", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      await bench.complete(p);
      for (const headers of [p.manager, p.sales, p.hallkeeper, p.otherStaff]) {
        const refused = await bench.confirm(p, booking.id, {}, headers);
        expect(refused.status).toBeGreaterThanOrEqual(400);
        expect(refused.body.code).not.toBe("CONFIRM_RULE_NOT_MET");
      }
      expect(await bench.kindOf(booking.id)).toBe("hold");
    });

    it("confirms as it always did where the venue has no rule, or turned it off: nothing is asked, kept, told or called ready", async () => {
      const p = await bench.place({ status: "sent" });
      const [first, second] = [await bench.hold(p), await bench.otherHold(p, "Guild dinner", { ...NEXT_DAY })];
      await bench.otherHold(p, "Fraser wedding", { ...EVENING, rank: 2 });
      expect(await bench.readiness(p, first.id)).toMatchObject({ rule: null, ready: false, alsoHeldBy: [] });
      expect((await bench.confirm(p, first.id)).status).toBe(200);
      await bench.setRule(p, ALL_THREE);
      await bench.setRule(p, null, 1);
      expect((await bench.confirm(p, second.id)).status).toBe(200);
      expect([await bench.confirmations(first.id), await bench.confirmations(second.id)]).toEqual([0, 0]);
      expect(await bench.notices(p)).toEqual([]);
    });
  });

  describe("one press", () => {
    it("confirms once and tells once, however often it is sent", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      await bench.otherHold(p, "Fraser wedding", EVENING);
      await bench.complete(p);
      const key = randomUUID();
      const sent = await Promise.all([1, 2, 3].map(() => bench.confirm(p, booking.id, {}, press(p.staff, key))));
      const again = await bench.confirm(p, booking.id, {}, press(p.staff, key));
      expect([...sent, again].map((res) => [res.status, res.body.data?.kind])).toEqual(Array.from({ length: 4 }, () => [200, "ink"]));
      expect([again.replay, await bench.confirmations(booking.id)]).toEqual(["true", 1]);
      expect((await bench.notices(p)).filter((notice) => notice.title.startsWith("Another booking is confirmed"))).toHaveLength(1);
    });

    it("is one confirmation when two presses of it cross", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      await bench.complete(p);
      const both = await Promise.all([bench.confirm(p, booking.id, {}, press(p.staff)), bench.confirm(p, booking.id, {}, press(p.staff))]);
      expect(both.filter((res) => res.status === 200)).toHaveLength(1);
      expect(await bench.confirmations(booking.id)).toBe(1);
    });
  });

  describe("a fact that goes a moment before", () => {
    it("sees a deposit taken back while the press was on its way", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      await bench.sign(p);
      const payment = await bench.record(p, await bench.askDeposit(p));
      expect((await bench.readiness(p, booking.id)).ready).toBe(true);
      const { answer, waited } = await bench.asItLands(async (theirs) => {
        // As the office takes a payment back: the proposal held, then the reversal written.
        await theirs.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]);
        await theirs.query(
          `INSERT INTO payments (venue_id, proposal_id, kind, amount_minor, currency, reverses_id, reverses_kind, reason, idempotency_key, recorded_by)
           VALUES ($1, $2, 'reversal', 50000, 'GBP', $3, 'received', 'entered_twice', $4, $5)`, [p.venueId, p.proposalId, payment, randomUUID(), p.ids.staff]);
      }, () => bench.confirm(p, booking.id));
      expect([waited, answer.status, answer.body.code]).toEqual([true, 409, "CONFIRM_RULE_NOT_MET"]);
      expect(answer.body.details).toMatchObject({ basis: { deposit: { state: "missing", onRecordMinor: 0 } } });
      expect([await bench.kindOf(booking.id), await bench.confirmations(booking.id)]).toEqual(["hold", 0]);
    });

    it("sees a proposal withdrawn while the press was on its way", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsDeposit: false });
      const booking = await bench.hold(p);
      await bench.sign(p);
      const { answer, waited } = await bench.asItLands(
        (theirs) => theirs.query("UPDATE proposals SET status = 'archived' WHERE id = $1", [p.proposalId]),
        () => bench.confirm(p, booking.id),
      );
      expect([waited, answer.status, answer.body.code]).toEqual([true, 409, "CONFIRM_RULE_NOT_MET"]);
      expect(await bench.kindOf(booking.id)).toBe("hold");
    });

    it("sees a card payment given back while the press was on its way", async () => {
      const p = await bench.place();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      const request = await bench.askDeposit(p);
      await bench.payByCard(p, request);
      expect((await bench.readiness(p, booking.id)).ready).toBe(true);
      const { answer, waited } = await bench.asItLands(
        // As Stripe's word of a refund is written: the payment alone is held.
        (theirs) => theirs.query("UPDATE deposit_payments SET amount_refunded_minor = amount_minor WHERE deposit_request_id = $1", [request]),
        () => bench.confirm(p, booking.id),
      );
      expect([waited, answer.status, answer.body.code]).toEqual([true, 409, "CONFIRM_RULE_NOT_MET"]);
      expect(await bench.kindOf(booking.id)).toBe("hold");
    });

    it("goes by the rule as it is when the press lands: one tightened a moment before holds", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false, needsDeposit: false });
      const booking = await bench.hold(p);
      const { answer, waited } = await bench.asItLands(
        (theirs) => theirs.query("UPDATE venue_confirm_rules SET needs_signed = true, revision = revision + 1 WHERE venue_id = $1", [p.venueId]),
        () => bench.confirm(p, booking.id),
      );
      expect([waited, answer.body.code]).toEqual([true, "CONFIRM_RULE_NOT_MET"]);
    });
  });

  describe("what it rested on", () => {
    it("is kept with who confirmed it, and stands when the records change afterwards", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      const version = await bench.sign(p);
      const request = await bench.askDeposit(p);
      const payment = await bench.record(p, request);
      await bench.confirm(p, booking.id, {}, p.admin);
      const [kept] = await keptOn(p, booking.id);
      expect(kept).toMatchObject({
        confirmedBy: "Isla Admin", rule: ALL_THREE, exception: false, exceptionReason: null, told: 0,
        basis: {
          accepted: { state: "met", proposalId: p.proposalId, version: 1 },
          signed: { state: "met", agreementId: version.id, version: 1 },
          deposit: { state: "met", requestId: request, cameBy: "written_down", amountMinor: 50_000, onRecordMinor: 50_000, currency: "GBP" },
        },
      });
      await bench.must(bench.call("POST", `/proposals/${p.proposalId}/payments/${payment}/reversal`, press(p.staff), { reason: "entered_twice" }));
      await bench.setRule(p, { ...ALL_THREE, needsDeposit: false }, 1);
      const now = await bench.readiness(p, booking.id);
      expect(now.basis.deposit.state).toBe("missing");
      expect(now.confirmations).toEqual([kept]);
      // Confirmed is confirmed: it is not called ready, and nothing undoes it.
      expect([now.ready, await bench.kindOf(booking.id)]).toEqual([false, "ink"]);
    });
  });

  describe("who is told", () => {
    it("tells whoever holds that time as well, once, with the way to their own hold and no other client's name", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p, { ownerUserId: p.ids.staff, rank: 1 });
      const crossing = await bench.otherHold(p, "Fraser wedding", EVENING);
      await bench.otherHold(p, "Guild dinner", NEXT_DAY);
      const gone = await bench.otherHold(p, "Rotary lunch", { rank: 3 });
      await bench.call("POST", `/bookings/${gone.id}/transition`, p.staff, { toState: "released" });
      await bench.complete(p);
      expect((await bench.readiness(p, booking.id)).alsoHeldBy).toEqual(["Sam Sales"]);
      await bench.confirm(p, booking.id);
      // Whoever confirmed it is told by name who was told.
      expect((await bench.readiness(p, booking.id)).alsoHeldBy).toEqual(["Sam Sales"]);

      const told = (await bench.notices(p)).filter((notice) => !notice.title.startsWith("Ready to confirm"));
      expect(told).toEqual([{
        title: `Another booking is confirmed: ${SATURDAY}, Grand Hall`,
        body: "Another booking was confirmed by Fixture staff for some or all of the time that Fraser wedding holds. Your hold still stands, and it cannot be confirmed "
          + "while that booking does. Nothing has been released, and nobody has written to the client. Fixture staff in the office can move it or release it.",
        role: "sales", to: p.ids.sales, path: `/diary?goto=${HOLD_DAY}&booking=${crossing.id}`,
      }]);
      expect(await keptOn(p, booking.id)).toMatchObject([{ told: 1 }]);
      // Their hold stands where it stood.
      const { rows } = await bench.pool.query("SELECT kind, status, rank FROM bookings WHERE id = $1", [crossing.id]);
      expect(rows).toEqual([{ kind: "hold", status: "active", rank: 2 }]);
    });

    it("tells the office of a hold whose owner has left the team, and names nobody as told", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p, { ownerUserId: p.ids.staff });
      const crossing = await bench.otherHold(p, "Fraser wedding", EVENING);
      await bench.complete(p);
      expect((await bench.readiness(p, booking.id)).alsoHeldBy).toEqual(["Sam Sales"]);
      // Still at the venue, in a role that may own no hold; then off the team altogether.
      await bench.pool.query("UPDATE users SET role = 'hallkeeper' WHERE id = $1", [p.ids.sales]);
      expect((await bench.readiness(p, booking.id)).alsoHeldBy).toEqual([null]);
      expect((await removeVenueTeamMember(bench.db, { venueId: p.venueId, userId: p.ids.sales, actorUserId: p.ids.admin })).kind).toBe("removed");
      // Their hold still has their id, and their account its name.
      const { rows } = await bench.pool.query(
        "SELECT u.name, u.role, u.venue_id FROM bookings b JOIN users u ON u.id = b.owner_user_id WHERE b.id = $1", [crossing.id]);
      expect(rows).toEqual([{ name: "Sam Sales", role: "client", venue_id: null }]);

      expect((await bench.readiness(p, booking.id)).alsoHeldBy).toEqual([null]);
      expect((await bench.confirm(p, booking.id)).status).toBe(200);
      expect((await bench.readiness(p, booking.id)).alsoHeldBy).toEqual([null]);

      const notice = {
        title: `Another booking is confirmed, no owner: ${SATURDAY}, Grand Hall`,
        body: "Another booking was confirmed by Fixture staff for some or all of the time that Fraser wedding holds. The hold still stands, and it cannot be confirmed "
          + "while that booking does. Nothing has been released, and nobody has written to the client. "
          + "Nobody owns this hold now. Give it an owner in the Diary, so that the client hears from someone.",
        to: null, path: `/diary?goto=${HOLD_DAY}&booking=${crossing.id}`,
      };
      const told = (await bench.notices(p)).filter(({ title }) => !title.startsWith("Ready to confirm"));
      expect(told).toEqual([{ ...notice, role: "admin" }, { ...notice, role: "staff" }]);
    });

    it.each([
      ["a deposit written down", async (p: Place) => { await bench.sign(p); return async () => { await bench.record(p, await bench.askDeposit(p)); }; }],
      ["a deposit paid by card", async (p: Place) => { await bench.sign(p); const request = await bench.askDeposit(p); return () => bench.payByCard(p, request); }],
      ["a signature", async (p: Place) => { await bench.record(p, await bench.askDeposit(p)); return async () => { await bench.sign(p); }; }],
    ] as const)("tells whoever may confirm it that a booking is ready, once, when the last thing is %s", async (_what, upToTheLast) => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      const last = await upToTheLast(p);
      expect(await bench.notices(p)).toEqual([]);
      await last();
      const notice = {
        title: "Ready to confirm: Autumn gala",
        body: `What this venue asks for before it confirms a booking is on record for Autumn gala, ${SATURDAY}, Grand Hall: accepted (version 1), signed, deposit received. `
          + "It stays provisional until somebody confirms it.",
        to: null, path: `/diary?goto=${HOLD_DAY}&booking=${booking.id}`,
      };
      expect(await bench.notices(p)).toEqual([{ ...notice, role: "admin" }, { ...notice, role: "staff" }]);
      expect(await bench.kindOf(booking.id)).toBe("hold");
      // More money, another word: they have been told.
      await bench.record(p, null, 1_000);
      expect(await bench.notices(p)).toHaveLength(2);
    });

    it("tells them of an acceptance where that is all the venue asks for", async () => {
      const p = await bench.place({ status: "sent" });
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false, needsDeposit: false });
      await bench.hold(p);
      await bench.accept(p);
      expect((await bench.notices(p)).map((notice) => [notice.title, notice.role])).toEqual([["Ready to confirm: Autumn gala", "admin"], ["Ready to confirm: Autumn gala", "staff"]]);
    });

    it("tells nobody that a booking is ready where the time is taken", async () => {
      const p = await bench.place();
      await bench.setRule(p, WITH_EXCEPTION);
      const booking = await bench.hold(p);
      const other = await bench.otherHold(p, "Fraser wedding", EVENING);
      await bench.confirm(p, other.id, { exceptionReason: "Agreed with the office by phone." });
      const before = (await bench.notices(p)).length;
      await bench.complete(p);
      expect(await bench.notices(p)).toHaveLength(before);
      expect(await bench.kindOf(booking.id)).toBe("hold");
    });

    it("tells nobody that a booking is ready where it was confirmed for a reason before the last thing came in", async () => {
      const p = await bench.place();
      await bench.setRule(p, WITH_EXCEPTION);
      const booking = await bench.hold(p);
      await bench.sign(p);
      const request = await bench.askDeposit(p);
      expect((await bench.confirm(p, booking.id, { exceptionReason: "Agreed with the office by phone." })).status).toBe(200);
      await bench.record(p, request);
      // Everything is on record for this very booking now, and there is nothing left to confirm.
      expect(await bench.readiness(p, booking.id)).toMatchObject({
        ready: false, basis: { accepted: { state: "met" }, signed: { state: "met" }, deposit: { state: "met" } },
      });
      expect(await bench.kindOf(booking.id)).toBe("ink");
      expect((await bench.notices(p)).filter(({ title }) => title.startsWith("Ready to confirm"))).toEqual([]);
    });
  });

  describe("the bookings that are ready", () => {
    const READY = "/bookings/ready-to-confirm";
    const calendar = async (p: Place, headers = p.staff): Promise<CalendarResponse> =>
      bench.must(bench.call<CalendarResponse>("GET", `/calendar?venueId=${p.venueId}&from=2031-05-01T00:00:00.000Z&to=2031-05-08T00:00:00.000Z`, headers));

    it("are the soonest with what it rests on, and how many more; in the Diary's own answer whatever week it shows", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const later = await bench.hold(p, { ...NEXT_DAY, title: "Autumn gala, second day" });
      const soonest = await bench.hold(p);
      await bench.otherHold(p, "Fraser wedding", EVENING);
      expect(await bench.must(bench.call("GET", `${READY}?venueId=${p.venueId}`, p.staff))).toEqual({ first: null, others: 0, timeZone: "Europe/London" });
      await bench.complete(p);
      const ready = await bench.must(bench.call<ReadyToConfirm>("GET", `${READY}?venueId=${p.venueId}`, p.staff));
      expect(ready).toMatchObject({
        others: 1, timeZone: "Europe/London",
        first: { booking: { id: soonest.id, title: "Autumn gala" }, roomName: "Grand Hall", readiness: { ready: true, alsoHeldBy: ["Sam Sales"], basis: { deposit: { onRecordMinor: 50_000 } } } },
      });
      const { readyToConfirm } = await calendar(p);
      expect(readyToConfirm).toMatchObject({ total: 2, bookings: [{ id: soonest.id }, { id: later.id }] });

      // Confirmed, it leaves both.
      await bench.confirm(p, soonest.id);
      expect(await bench.must(bench.call("GET", `${READY}?venueId=${p.venueId}`, p.admin))).toMatchObject({ others: 0, first: { booking: { id: later.id } } });
      expect((await calendar(p)).readyToConfirm).toMatchObject({ total: 1, bookings: [{ id: later.id }] });
    });

    it("are none where the venue has no rule, and the Diary's answer then has no such list at all", async () => {
      const p = await bench.place();
      await bench.hold(p);
      await bench.complete(p);
      expect(await bench.must(bench.call("GET", `${READY}?venueId=${p.venueId}`, p.staff))).toMatchObject({ first: null, others: 0 });
      expect(await calendar(p)).not.toHaveProperty("readyToConfirm");
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false });
      expect((await calendar(p)).readyToConfirm?.total).toBe(1);
    });

    it("leave out one whose time a confirmed booking has, and one that is over", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...WITH_EXCEPTION });
      await bench.hold(p);
      await bench.complete(p);
      const other = await bench.otherHold(p, "Fraser wedding", EVENING);
      await bench.confirm(p, other.id, { exceptionReason: "Agreed with the office by phone." });
      expect((await calendar(p)).readyToConfirm).toEqual({ bookings: [], total: 0 });
      const past = await bench.hold(p, NEXT_DAY);
      expect((await calendar(p)).readyToConfirm?.total).toBe(1);
      await bench.pool.query("UPDATE bookings SET starts_at = '2024-05-10T12:00:00Z', ends_at = '2024-05-10T20:00:00Z', decision_at = '2024-04-01T10:00:00Z' WHERE id = $1", [past.id]);
      expect((await calendar(p)).readyToConfirm?.total).toBe(0);
    });

    it("are offered on the first screen to those who may confirm one, at their own venue", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      await bench.hold(p);
      await bench.complete(p);
      for (const headers of [p.manager, p.sales, p.hallkeeper, p.otherStaff, p.otherAdmin]) {
        expect((await bench.call("GET", `${READY}?venueId=${p.venueId}`, headers)).status).toBe(403);
      }
      expect((await bench.call("GET", READY, p.staff)).status).toBe(400);
      // The Diary says which are ready to everyone who reads it.
      for (const headers of [p.manager, p.sales, p.hallkeeper]) expect((await calendar(p, headers)).readyToConfirm?.total).toBe(1);
    });
  });
});
