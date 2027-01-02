import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BookingReadinessSchema, DiaryCommandAckSchema, DiaryCommandSchema, type Booking, type BookingReadiness, type CalendarResponse, type JoinOptions, type ReadyToConfirm,
} from "@omnitwin/types";
import { AFTERNOON, ALL_THREE, ConfirmRuleBench, HOLD_DAY, type Place } from "./helpers/confirm-rule-db.js";
import { paymentsTestUrl } from "./helpers/payments-db.js";
import { subscribe } from "../observability/event-bus.js";
import { readyBookings } from "../services/booking-readiness.js";
import { executeDiaryCommand, realDiaryCommandDeps } from "../services/diary-commands.js";
import { removeVenueTeamMember } from "../services/venue-team-removal.js";

// ---------------------------------------------------------------------------
// A booking confirmed by the venue's rule (T-1116), through the real routes on
// migrated PostgreSQL:
//
//   - what a booking has on record, each fact with its source, and "not known"
//     where nobody can say; the sums only for whoever works the pipeline; what
//     the venue wrote down counts as the client's own does, until taken back;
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
/** That afternoon on another day of that May. */
const on = (day: string) => ({ startsAt: `2031-05-${day}T12:00:00.000Z`, endsAt: `2031-05-${day}T20:00:00.000Z` });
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

    it.each([
      ["by card", "card", async (_p: Place, request: string, amountMinor: number) => {
        // As Stripe's word of a refund is written.
        await bench.pool.query("UPDATE deposit_payments SET amount_refunded_minor = $2 WHERE deposit_request_id = $1", [request, amountMinor]);
      }],
      ["by bank, written down", "written_down", async (p: Place, request: string, amountMinor: number) => { await bench.record(p, request, amountMinor, "given_back"); }],
    ] as const)("counts a deposit paid %s of which a part was given back since, with what the venue holds now, and not one given back whole", async (_how, cameBy, giveBack) => {
      const p = await bench.place();
      await bench.setRule(p, DEPOSIT_ALONE);
      const [first, second] = [await bench.hold(p), await bench.hold(p, NEXT_DAY)];
      const request = await bench.askDeposit(p);
      await (cameBy === "card" ? bench.payByCard(p, request) : bench.record(p, request));
      await giveBack(p, request, 5_000);
      const held = { state: "met", requestId: request, stands: "partially_refunded", cameBy, amountMinor: 50_000, onRecordMinor: 45_000, currency: "GBP" };
      expect(await bench.readiness(p, first.id)).toMatchObject({ ready: true, basis: { deposit: held } });
      expect((await bench.confirm(p, first.id)).status).toBe(200);
      expect(await keptOn(p, first.id)).toMatchObject([{ exception: false, basis: { deposit: held } }]);

      await giveBack(p, request, cameBy === "card" ? 50_000 : 45_000);
      expect(await bench.readiness(p, second.id)).toMatchObject({ ready: false, basis: { deposit: { state: "missing", stands: "refunded", cameBy: null, onRecordMinor: 0 } } });
      expect((await bench.confirm(p, second.id)).body.error).toMatch(/^Not confirmed: the deposit is not received\./u);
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

    it("counts a signature the venue wrote down, on the day it was signed, until it is taken back", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsDeposit: false });
      const booking = await bench.hold(p);
      const agreement = await bench.prepare(p);
      expect((await bench.readiness(p, booking.id)).basis.signed).toEqual({ state: "missing", agreementId: agreement.id, version: 1, at: null });

      const first = await bench.writeSignature(p, agreement, "2026-12-14");
      const signed = { state: "met", agreementId: agreement.id, version: 1, at: "2026-12-14T12:00:00.000Z" };
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: true, basis: { signed } });

      await bench.takeSignatureBack(p, first);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, basis: { signed: { state: "missing", at: null } } });
      const refused = await bench.confirm(p, booking.id);
      expect(refused).toMatchObject({ status: 409, body: { code: "CONFIRM_RULE_NOT_MET" } });
      expect(refused.body.error).toMatch(/^Not confirmed: the agreement is not signed\./u);

      await bench.writeSignature(p, agreement, "2026-12-15");
      expect((await bench.confirm(p, booking.id)).status).toBe(200);
      expect(await keptOn(p, booking.id)).toMatchObject([{ exception: false, basis: { signed: { ...signed, at: "2026-12-15T12:00:00.000Z" } } }]);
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
      await bench.pool.query("UPDATE proposals SET status = 'withdrawn' WHERE id = $1", [p.proposalId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, unknown: null, basis: { accepted: { state: "missing" } } });
    });

    it("still counts an accepted proposal that the venue has filed with Archive: it is on the ready list, and is confirmed on it", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      await bench.complete(p);
      const before = await bench.readiness(p, booking.id);
      await bench.move(p, "archived", p.sales);
      expect(await bench.readiness(p, booking.id)).toEqual(before);
      expect((await bench.must(bench.call<ReadyToConfirm>("GET", `/bookings/ready-to-confirm?venueId=${p.venueId}`, p.staff))).first?.booking.id).toBe(booking.id);
      expect((await bench.confirm(p, booking.id)).status).toBe(200);
      expect(await keptOn(p, booking.id)).toMatchObject([{ exception: false, basis: { accepted: { state: "met", version: 1 }, signed: { state: "met" }, deposit: { state: "met" } } }]);
    });

    it("counts one that stands at accepted before one the venue has filed, and knows neither of two that are both filed", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false, needsDeposit: false });
      const booking = await bench.hold(p);
      const { rows: [other] } = await bench.pool.query<{ id: string }>(
        "INSERT INTO proposals (venue_id, event_id, title, status, current_version, sent_version, sent_at) VALUES ($1, $2, 'A second offer', 'accepted', 1, 1, now()) RETURNING id", [p.venueId, p.proposalEventId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, unknown: "two_accepted" });
      await bench.move({ ...p, proposalId: other?.id ?? "" }, "archived");
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: true, proposalId: p.proposalId });
      await bench.move(p, "archived");
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, unknown: "two_accepted" });
    });

    it.each([
      ["the client declined it", ["declined", "archived"]],
      ["it was withdrawn", ["withdrawn", "archived"]],
      ["another version took the place of the one accepted, and was withdrawn", ["changes_requested", "sent", "withdrawn", "archived"]],
    ] as const)("does not take a proposal filed with Archive for an accepted one where %s", async (_what, steps) => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false, needsDeposit: false });
      const booking = await bench.hold(p);
      for (const step of steps) await bench.move(p, step, p.admin);
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false, unknown: null, basis: { accepted: { state: "missing" } } });
      expect((await bench.confirm(p, booking.id)).body.error).toMatch(/^Not confirmed: the proposal is not accepted\./u);
    });

    it("does not take the first acceptance for a second version that nobody has answered, and still says the deposit that is on record", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      await bench.complete(p);
      await bench.move(p, "changes_requested", p.admin);
      await bench.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) SELECT proposal_id, 2, payload, source_hash FROM proposal_versions WHERE proposal_id = $1", [p.proposalId]);
      await bench.pool.query("UPDATE proposals SET status = 'sent', current_version = 2, sent_version = 2 WHERE id = $1", [p.proposalId]);
      expect(await bench.readiness(p, booking.id)).toMatchObject({
        ready: false, unknown: null,
        basis: { accepted: { state: "missing" }, signed: { state: "missing" }, deposit: { state: "met", stands: "paid", amountMinor: 50_000, onRecordMinor: 50_000 } },
      });
      expect((await bench.confirm(p, booking.id)).body.error).toMatch(/^Not confirmed: the proposal is not accepted and the agreement is not signed\./u);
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

  describe("which day it is for", () => {
    const NOT_KNOWN = { accepted: { state: "not_known", proposalId: null }, signed: { state: "not_known", agreementId: null }, deposit: { state: "not_known", requestId: null, onRecordMinor: null } };
    const ACCEPTED_ALONE = { ...ALL_THREE, needsSigned: false, needsDeposit: false };
    const offered = async (p: Place) => {
      const { first, others } = await bench.must(bench.call<ReadyToConfirm>("GET", `/bookings/ready-to-confirm?venueId=${p.venueId}`, p.staff));
      return [first?.booking.id ?? null, others];
    };
    /** The days in the notices that a booking is ready, as staff read them. */
    const toldReady = async (p: Place) => (await bench.notices(p)).filter(({ title, role }) => title.startsWith("Ready to confirm") && role === "staff").map(({ path }) => path?.slice(12, 22));
    const moveTo = (p: Place, id: string, day: string) => bench.must(bench.call("PATCH", `/bookings/${id}`, p.staff, on(day)));
    const end = (p: Place, id: string, toState: string) => bench.must(bench.call("POST", `/bookings/${id}/transition`, p.admin, { toState }));
    const written = (p: Place, day: string) => bench.call<{ id: string }>("POST", "/bookings", p.staff, { venueId: p.venueId, spaceId: p.spaceId, kind: "ink", title: "Autumn gala", eventId: p.proposalEventId, ...on(day) });

    it("is the accepted one of two Saturdays: that one is offered, told of and confirmed, and the other is not known, with both dates said", async () => {
      const p = await bench.place({ eventDate: "2031-05-17" });
      await bench.setRule(p, ALL_THREE);
      const [tenth, seventeenth] = [await bench.hold(p), await bench.hold(p, on("17"))];
      await bench.complete(p);
      expect([await offered(p), await toldReady(p)]).toEqual([[seventeenth.id, 0], ["2031-05-17"]]);
      expect(await bench.readiness(p, tenth.id)).toMatchObject({
        ready: false, unknown: "other_day", days: { proposal: "2031-05-17", from: HOLD_DAY, to: HOLD_DAY }, proposalId: p.proposalId, basis: NOT_KNOWN,
      });
      const both = "Not confirmed: their proposal is for Saturday 17 May 2031, and this booking is for Saturday 10 May 2031. This venue confirms a booking once";
      expect((await bench.confirm(p, tenth.id)).body.error).toContain(both);
      expect((await bench.confirm(p, seventeenth.id)).status).toBe(200);
      expect([await offered(p), (await bench.confirm(p, tenth.id)).body.error]).toEqual([[null, 0], expect.stringContaining(both)]);
      expect(await bench.kindOf(tenth.id)).toBe("hold");
    });

    it("keeps \"not known\" for the other date where a reason confirms it, and never the first date's papers", async () => {
      const p = await bench.place();
      await bench.setRule(p, WITH_EXCEPTION);
      const [tenth, seventeenth] = [await bench.hold(p), await bench.hold(p, on("17"))];
      await bench.complete(p);
      for (const { id } of [tenth, seventeenth]) expect((await bench.confirm(p, id, { exceptionReason: "They want both Saturdays, agreed by phone." })).status).toBe(200);
      expect(await keptOn(p, tenth.id)).toMatchObject([{ exception: false, basis: { deposit: { state: "met", onRecordMinor: 50_000 } } }]);
      expect(await keptOn(p, seventeenth.id)).toMatchObject([{ exception: true, basis: NOT_KNOWN }]);
    });

    it("is also the days that follow it without a gap, once one of them is confirmed too, and no longer when the one between is let go", async () => {
      const p = await bench.place({ eventDate: "2031-05-09" });
      await bench.setRule(p, ALL_THREE);
      const [friday, saturday, sunday, nextFriday] = [await bench.hold(p, on("09")), await bench.hold(p), await bench.hold(p, on("11")), await bench.hold(p, on("16"))];
      await bench.complete(p);
      expect([await offered(p), await toldReady(p)]).toEqual([[friday.id, 2], ["2031-05-09", HOLD_DAY, "2031-05-11"]]);
      expect((await bench.confirm(p, saturday.id)).status).toBe(200);
      expect(await bench.readiness(p, sunday.id)).toMatchObject({ ready: true, unknown: null });
      // The Saturday goes: the Friday stands alone, and what was said of the Sunday is no longer so.
      await end(p, saturday.id, "cancelled");
      expect(await bench.readiness(p, sunday.id)).toMatchObject({ ready: false, unknown: "other_day", days: { proposal: "2031-05-09", from: "2031-05-11", to: "2031-05-11" } });
      expect([await offered(p), await toldReady(p)]).toEqual([[friday.id, 0], ["2031-05-09"]]);
      expect((await bench.confirm(p, nextFriday.id)).body.error).toContain("their proposal is for Friday 9 May 2031, and this booking is for Friday 16 May 2031.");
    });

    it("goes by the Diary's own day: an evening that ends after midnight is one, and a booking of two days has both", async () => {
      const p = await bench.place({ eventDate: "2031-05-11" });
      await bench.setRule(p, ACCEPTED_ALONE);
      const late = await bench.hold(p, { startsAt: `${HOLD_DAY}T17:00:00.000Z`, endsAt: "2031-05-11T01:30:00.000Z" });
      expect(await bench.readiness(p, late.id)).toMatchObject({ unknown: "other_day", days: { from: HOLD_DAY, to: HOLD_DAY } });
      await bench.must(bench.call("PATCH", `/bookings/${late.id}`, p.staff, { endsAt: "2031-05-11T20:00:00.000Z" }));
      expect(await bench.readiness(p, late.id)).toMatchObject({ ready: true, unknown: null });
      const twoDays = await bench.hold(p, { startsAt: on("17").startsAt, endsAt: on("18").endsAt });
      expect((await bench.confirm(p, twoDays.id)).body.error).toContain("their proposal is for Sunday 11 May 2031, and this booking is for Saturday 17 May 2031 to Sunday 18 May 2031.");
    });

    it.each([
      ["no day", null],
      ["what is no day of the calendar", "2031-13-45"],
    ])("is as before where the proposal names %s and the event has one run of them, and not known where it has two", async (_what, eventDate) => {
      const p = await bench.place({ eventDate });
      await bench.setRule(p, ALL_THREE);
      const [first, second] = [await bench.hold(p), await bench.hold(p, NEXT_DAY)];
      await bench.complete(p);
      expect(await offered(p)).toEqual([first.id, 1]);
      const apart = await bench.hold(p, on("17"));
      for (const { id } of [first, second, apart]) expect(await bench.readiness(p, id)).toMatchObject({ ready: false, unknown: "no_day", basis: NOT_KNOWN });
      expect([await offered(p), await toldReady(p)]).toEqual([[null, 0], []]);
      expect((await bench.confirm(p, first.id)).body.error).toMatch(/^Not confirmed: their proposal names no date, and this event has bookings on more than one, so nobody can say which it is for\./u);
      await end(p, apart.id, "released");
      expect(await offered(p)).toEqual([first.id, 1]);
    });

    it("is read from where a booking stands: moved to another day it is offered and told of no longer, and moved within its run it is told of on its new day", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const [tenth, next] = [await bench.hold(p), await bench.hold(p, NEXT_DAY)];
      await bench.complete(p);
      expect(await toldReady(p)).toEqual([HOLD_DAY, "2031-05-11"]);
      await moveTo(p, next.id, "09");
      expect([await offered(p), await toldReady(p)]).toEqual([[next.id, 1], ["2031-05-09", HOLD_DAY]]);
      await moveTo(p, next.id, "24");
      expect([await offered(p), await toldReady(p)]).toEqual([[tenth.id, 0], [HOLD_DAY]]);
      expect((await bench.confirm(p, next.id)).body.error).toContain("their proposal is for Saturday 10 May 2031, and this booking is for Saturday 24 May 2031.");
      await moveTo(p, next.id, "11");
      expect(await offered(p)).toEqual([tenth.id, 1]);
    });

    it("is the day of the version accepted last: another one takes the offer and the notice with it", async () => {
      const p = await bench.place();
      await bench.setRule(p, ACCEPTED_ALONE);
      const [tenth, seventeenth] = [await bench.hold(p), await bench.hold(p, on("17"))];
      await bench.record(p, await bench.askDeposit(p));
      expect([await offered(p), await toldReady(p)]).toEqual([[tenth.id, 0], [HOLD_DAY]]);
      await bench.sendAnother(p, "2031-05-17");
      expect(await offered(p)).toEqual([null, 0]);
      await bench.accept(p, 2);
      expect([await offered(p), await toldReady(p)]).toEqual([[seventeenth.id, 0], ["2031-05-17"]]);
      expect(await bench.readiness(p, tenth.id)).toMatchObject({ unknown: "other_day", days: { proposal: "2031-05-17" } });
    });

    it("is each its own where one event has two accepted proposals for two dates", async () => {
      const p = await bench.place();
      await bench.setRule(p, ACCEPTED_ALONE);
      const [tenth, seventeenth] = [await bench.hold(p), await bench.hold(p, on("17"))];
      const { rows: [other] } = await bench.pool.query<{ id: string }>(
        "INSERT INTO proposals (venue_id, event_id, title, status, current_version, sent_version, sent_at) VALUES ($1, $2, 'The second evening', 'accepted', 1, 1, now()) RETURNING id", [p.venueId, p.proposalEventId]);
      await bench.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) SELECT $2, 1, jsonb_set(payload, '{facts,eventDate}', '\"2031-05-17\"'), source_hash FROM proposal_versions WHERE proposal_id = $1", [p.proposalId, other?.id]);
      expect(await bench.readiness(p, tenth.id)).toMatchObject({ ready: true, proposalId: p.proposalId });
      expect(await bench.readiness(p, seventeenth.id)).toMatchObject({ ready: true, proposalId: other?.id });
    });

    it("holds a booking written as confirmed at once to its day too", async () => {
      const p = await bench.place();
      await bench.setRule(p, WITH_EXCEPTION);
      await bench.complete(p);
      const refused = await written(p, "17");
      expect([refused.status, refused.body.error]).toEqual([409, expect.stringMatching(/^Not saved: their proposal is for Saturday 10 May 2031, and this booking is for Saturday 17 May 2031\..* Save it as provisional, and confirm it from there\.$/u)]);
      expect([(await written(p, "10")).status, (await written(p, "11")).status, (await written(p, "13")).status]).toEqual([201, 201, 409]);
    });
  });

  describe("one deposit", () => {
    const apart = async (p: Place) => (await bench.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM bookings b JOIN booking_confirmations c ON c.booking_id = b.id WHERE b.venue_id = $1 AND b.kind = 'ink' AND b.status = 'active' AND c.basis #>> '{deposit,state}' = 'met'", [p.venueId])).rows[0]?.n;

    it("stays with the booking that was confirmed on it when that is moved: another on the first day is refused until the first is called off", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const first = await bench.hold(p);
      await bench.complete(p);
      expect((await bench.confirm(p, first.id)).status).toBe(200);
      await bench.must(bench.call("PATCH", `/bookings/${first.id}`, p.staff, on("24")));
      const second = await bench.hold(p);
      expect(await bench.readiness(p, second.id)).toMatchObject({
        ready: false, unknown: null, depositFor: "2031-05-24", basis: { accepted: { state: "met" }, signed: { state: "met" }, deposit: { state: "not_known", requestId: null, onRecordMinor: null } },
      });
      expect((await bench.confirm(p, second.id)).body.error).toMatch(/^Not confirmed: the deposit on record is for Saturday 24 May 2031\./u);
      await bench.must(bench.call("POST", `/bookings/${first.id}/transition`, p.admin, { toState: "cancelled" }));
      expect((await bench.confirm(p, second.id)).status).toBe(200);
      expect(await apart(p)).toBe(1);
    });

    it("is for the day of the version it was asked for while the client has another before them", async () => {
      const p = await bench.place();
      await bench.setRule(p, DEPOSIT_ALONE);
      const [tenth, seventeenth] = [await bench.hold(p), await bench.hold(p, on("17"))];
      await bench.record(p, await bench.askDeposit(p));
      await bench.sendAnother(p, "2031-05-17");
      expect(await bench.readiness(p, seventeenth.id)).toMatchObject({ ready: false, unknown: null, depositFor: HOLD_DAY, basis: { accepted: { state: "missing" }, deposit: { state: "not_known" } } });
      expect((await bench.confirm(p, tenth.id)).status).toBe(200);
      // Accepted for the 17th now, and signed or not, the money stands under the 10th.
      await bench.accept(p, 2);
      expect((await bench.confirm(p, seventeenth.id)).body.error).toMatch(/^Not confirmed: the deposit on record is for Saturday 10 May 2031\./u);
      expect(await apart(p)).toBe(1);
    });

    it("confirms one of two Saturdays when both are pressed at one moment", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const [tenth, seventeenth] = [await bench.hold(p), await bench.hold(p, on("17"))];
      await bench.complete(p);
      const both = await Promise.all([bench.confirm(p, tenth.id, {}, press(p.staff)), bench.confirm(p, seventeenth.id, {}, press(p.admin))]);
      expect(both.map(({ status }) => status)).toEqual([200, 409]);
      expect(await apart(p)).toBe(1);
    });

    it("stands under one of two Saturdays written as confirmed at one moment, where the proposal names no day and each would be alone", async () => {
      const p = await bench.place({ eventDate: null });
      await bench.setRule(p, ALL_THREE);
      await bench.complete(p);
      const write = (day: string) => bench.call("POST", "/bookings", press(p.staff), { venueId: p.venueId, spaceId: p.spaceId, kind: "ink", title: "Autumn gala", eventId: p.proposalEventId, ...on(day) });
      const { answer } = await bench.asItLands(
        // Neither can be written before both have been judged, or wait to be.
        (theirs) => theirs.query("SELECT 1 FROM events WHERE id = $1 FOR UPDATE", [p.proposalEventId]),
        () => Promise.all([write("10"), write("17")]), 2,
      );
      expect(answer.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(answer.find(({ status }) => status === 409)?.body.error).toMatch(/^Not saved: their proposal names no date, and this event has bookings on more than one/u);
      expect(await apart(p)).toBe(1);
    });
  });

  describe("whose it is", () => {
    const WAY = "“Join it to its enquiry”, in the booking's details in the Diary, says whose it is.";
    /** Drawn on the board: an event of its own, which nobody asked for. */
    const drawn = (p: Place, over: Record<string, unknown> = {}) => bench.hold(p, { title: "MacLeod wedding", eventId: undefined, rank: 1, ...over });
    const options = (p: Place, id: string, q = "") => bench.must(bench.call<JoinOptions>("GET", `/bookings/${id}/join-options${q}`, p.staff));
    /** As the drawer sends it: the event alone, with how the booking stood as it was seen. */
    const joined = (p: Place, was: Booking, eventId: string | null, headers = p.staff) => bench.call<Booking>("PATCH", `/bookings/${was.id}`, headers, {
      eventId, seen: { state: was.state, spaceId: was.spaceId, eventId: was.eventId, startsAt: was.startsAt, endsAt: was.endsAt },
    });
    const statusOf = async (eventId: string | null) => (await bench.pool.query<{ status: string; deleted: boolean }>("SELECT status, deleted_at IS NOT NULL AS deleted FROM events WHERE id = $1", [eventId])).rows[0];

    it("is said by a person: a hold drawn on the board is joined to the accepted proposal of its day, is confirmed on it, and keeps its option, owner and times", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const [hold, behind] = [await drawn(p), await drawn(p, { title: "Rankine ceilidh", rank: 2 })];
      await bench.complete(p);
      // A name alone joins nothing.
      expect((await bench.confirm(p, hold.id)).body.error).toContain(`Not confirmed: no proposal is joined to this booking, so nobody can say what is on record for it. ${WAY}`);
      const offered = await options(p, hold.id);
      expect(offered).toEqual({
        from: HOLD_DAY, to: HOLD_DAY, more: false,
        options: [{ kind: "proposal", id: p.proposalId, eventId: p.proposalEventId, name: "Ada Client", eventType: "gala", guests: 180, day: HOLD_DAY }],
      });
      const answer = await bench.must(joined(p, hold, p.proposalEventId));
      expect(answer).toEqual({ ...hold, eventId: p.proposalEventId, updatedAt: answer.updatedAt });
      expect((await bench.pool.query("SELECT rank FROM bookings WHERE id = $1", [behind.id])).rows).toEqual([{ rank: 2 }]);
      expect(await bench.readiness(p, hold.id)).toMatchObject({ ready: true, unknown: null, proposalId: p.proposalId });
      expect((await bench.confirm(p, hold.id)).status).toBe(200);
      // The event of its own that it left has ended, and is kept.
      expect(await statusOf(hold.eventId)).toEqual({ status: "lost", deleted: false });
    });

    it("is put back by the same way, and leaves both events as they were; not once somebody else has moved it", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const hold = await drawn(p);
      const client = await statusOf(p.proposalEventId);
      const now = await bench.must(joined(p, hold, p.proposalEventId));
      const back = await bench.must(joined(p, now, hold.eventId));
      expect(back).toEqual({ ...hold, updatedAt: back.updatedAt });
      expect([await statusOf(hold.eventId), await statusOf(p.proposalEventId)]).toEqual([{ status: "draft", deleted: false }, client]);
      expect(await bench.readiness(p, hold.id)).toMatchObject({ unknown: "no_proposal" });

      const again = await bench.must(joined(p, back, p.proposalEventId));
      await bench.must(joined(p, again, p.eventId, p.admin));
      const late = await joined(p, again, hold.eventId);
      expect([late.status, late.body.code, (late.body.details as { fields: string[] }).fields]).toEqual([409, "BOOKING_CHANGED_SINCE_SEEN", ["eventId"]]);
      expect((await bench.pool.query("SELECT event_id FROM bookings WHERE id = $1", [hold.id])).rows).toEqual([{ event_id: p.eventId }]);
    });

    it.each(["declined", "withdrawn", "expired"])("is put back after the proposal was %s: nobody asks for its event any more, which has ended", async (over) => {
      const p = await bench.place({ status: "sent" });
      const hold = await drawn(p);
      const now = await bench.must(joined(p, hold, p.proposalEventId));
      await bench.move(p, over);
      expect((await statusOf(p.proposalEventId))?.status).not.toBe("lost");
      await bench.must(joined(p, now, hold.eventId));
      expect(await statusOf(p.proposalEventId)).toEqual({ status: "lost", deleted: false });
    });

    it("takes a confirmed booking from its event too, which is then called off, though its proposal still stands accepted", async () => {
      const p = await bench.place();
      const hold = await drawn(p);
      await bench.must(joined(p, hold, p.proposalEventId));
      const confirmed = await bench.must(bench.confirm(p, hold.id));
      expect((await statusOf(p.proposalEventId))?.status).toBe("confirmed");
      await bench.must(joined(p, confirmed, hold.eventId));
      expect([await statusOf(p.proposalEventId), await statusOf(hold.eventId)]).toEqual([{ status: "cancelled", deleted: false }, { status: "confirmed", deleted: false }]);
    });

    it("is an enquiry with no event yet too: that is opened as one, once, and what is missing then is its proposal", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const hold = await drawn(p);
      const enquiryId = await bench.enquiry(p, "Fiona MacLeod");
      const [first] = (await options(p, hold.id, "?q=macleod")).options;
      expect(first).toEqual({ kind: "enquiry", id: enquiryId, eventId: null, name: "Fiona MacLeod", eventType: "wedding", guests: 120, day: HOLD_DAY });
      const open = () => bench.must(bench.call<{ eventId: string }>("POST", `/enquiries/${enquiryId}/event`, p.staff));
      const [{ eventId }, twice] = [await open(), await open()];
      expect(twice.eventId).toBe(eventId);
      const now = await bench.must(joined(p, hold, eventId));
      expect(await bench.readiness(p, hold.id)).toMatchObject({ unknown: "no_proposal", enquiry: { name: "Fiona MacLeod", own: false } });
      expect((await bench.confirm(p, hold.id)).body.error).toContain("so nobody can say what is on record for it. It is joined to an enquiry that has no proposal yet.");
      // Put back, the enquiry keeps its event, which has not ended: somebody still asks for it.
      await bench.must(joined(p, now, hold.eventId));
      expect(await statusOf(eventId)).toEqual({ status: "draft", deleted: false });
      const [again] = (await options(p, hold.id)).options.filter(({ id }) => id === enquiryId);
      expect(again?.eventId).toBe(eventId);
    });

    it("offers those of its own days first, another day's only for a search, and nothing that could not be joined", async () => {
      const p = await bench.place({ eventDate: "2031-05-17" });
      const hold = await drawn(p);
      const sameDay = await bench.enquiry(p, "Fiona MacLeod");
      const nameless = await bench.enquiry(p, "caller@example.test");
      const later = await bench.enquiry(p, "Moira MacLeod", { day: "2031-06-07" });
      const undated = await bench.enquiry(p, "100% MacLeod", { day: null });
      await bench.enquiry(p, "Closed MacLeod", { state: "rejected" });
      await bench.enquiry(p, "Asking MacLeod", { eventType: "venue-enquiry" });
      await bench.pool.query("INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) SELECT $1, 'Elsewhere', 'elsewhere', width_m, length_m, height_m, floor_plan_outline FROM spaces WHERE id = $2", [p.otherVenueId, p.spaceId]);
      await bench.enquiry(p, "Other venue MacLeod", { venueId: p.otherVenueId });
      // One whose event is over, on the booking's own day.
      const over = await bench.enquiry(p, "Held MacLeod");
      await bench.pool.query("WITH held AS (INSERT INTO events (venue_id, name, status) VALUES ($1, 'Held already', 'closed') RETURNING id) UPDATE enquiries SET event_id = (SELECT id FROM held) WHERE id = $2", [p.venueId, over]);
      // One whose dates lead to two events: a person settles that on the enquiry.
      const two = await bench.enquiry(p, "Two events MacLeod");
      await bench.pool.query("INSERT INTO bookings (venue_id, space_id, kind, status, title, starts_at, ends_at, event_id, enquiry_id) SELECT $1, $2, 'ink', 'active', 'Theirs', $5::timestamptz + n * interval '1 day', $6::timestamptz + n * interval '1 day', e, $3 FROM unnest($4::uuid[]) WITH ORDINALITY AS t(e, n)",
        [p.venueId, p.spaceId, two, [p.eventId, p.proposalEventId], on("20").startsAt, on("20").endsAt]);
      const names = (found: JoinOptions) => found.options.map(({ id, name }) => [id, name]);
      expect(names(await options(p, hold.id))).toEqual(expect.arrayContaining([[sameDay, "Fiona MacLeod"], [nameless, null]]));
      expect((await options(p, hold.id)).options).toHaveLength(2);
      expect(names(await options(p, hold.id, "?q=MACLEOD"))).toEqual([[sameDay, "Fiona MacLeod"], [later, "Moira MacLeod"], [undated, null]]);
      expect(names(await options(p, hold.id, "?q=100%25"))).toEqual([[undated, null]]);
      expect(names(await options(p, hold.id, "?q=ada"))).toEqual([[p.proposalId, "Ada Client"]]);
      expect(await options(p, hold.id, "?q=nobody")).toMatchObject({ options: [], more: false });
      expect((await bench.call("GET", `/bookings/${hold.id}/join-options?q=a`, p.staff)).status).toBe(400);
      const undatedToo = await bench.place({ eventDate: "2031-13-45" });
      expect((await options(undatedToo, (await drawn(undatedToo)).id, "?q=ada")).options[0]).toMatchObject({ kind: "proposal", day: null });
      // Nor by its accepted proposal, once their event has been held.
      await bench.pool.query("UPDATE events SET status = 'executed' WHERE id = $1", [p.proposalEventId]);
      expect(names(await options(p, hold.id, "?q=ada"))).toEqual([]);
    });

    it("does not offer an enquiry whose deal has no event yet, which would be refused when it is pressed", async () => {
      const p = await bench.place();
      const hold = await drawn(p);
      const free = await bench.enquiry(p, "Fiona MacLeod");
      const waiting = await bench.enquiry(p, "Moira MacLeod");
      const found = async () => (await options(p, hold.id, "?q=macleod")).options.map(({ id }) => id).sort();
      expect(await found()).toEqual([free, waiting].sort());
      await bench.pool.query("INSERT INTO opportunities (venue_id, title, source_enquiry_id) VALUES ($1, 'MacLeod wedding', $2)", [p.venueId, waiting]);
      expect(await found()).toEqual([free]);
      expect(await bench.call("POST", `/enquiries/${waiting}/event`, p.staff)).toMatchObject({ status: 409, body: { code: "ENQUIRY_EVENT_WAITS_ON_A_DEAL" } });
    });

    it("finds the newest of a name that more have than are read at once", async () => {
      const p = await bench.place();
      const hold = await drawn(p);
      await bench.pool.query(`INSERT INTO enquiries (venue_id, space_id, name, email, state, event_type, preferred_date, estimated_guests, created_at)
        SELECT $1, $2, 'Older MacLeod', 'older@example.test', 'submitted', 'wedding', '2031-06-07', 80, now() - interval '1 year' - n * interval '1 hour' FROM generate_series(1, 200) AS n`, [p.venueId, p.spaceId]);
      const newest = await bench.enquiry(p, "Newest MacLeod");
      const answer = await options(p, hold.id, "?q=macleod");
      expect(answer.options[0]).toMatchObject({ id: newest, name: "Newest MacLeod" });
      expect(answer.more).toBe(true);
    });

    it("is asked and said only by whoever writes the Diary of that venue, and never with an event of another", async () => {
      const p = await bench.place();
      const hold = await drawn(p);
      for (const headers of [p.manager, p.sales, p.hallkeeper, p.otherStaff]) expect((await bench.call("GET", `/bookings/${hold.id}/join-options`, headers)).status).toBe(403);
      expect((await bench.call("GET", `/bookings/${hold.id}/join-options`)).status).toBe(401);
      const { rows: [theirs] } = await bench.pool.query<{ id: string }>("INSERT INTO events (venue_id, name) VALUES ($1, 'Another venue''s') RETURNING id", [p.otherVenueId]);
      expect((await joined(p, hold, theirs?.id ?? null)).body.code).toBe("EVENT_VENUE_MISMATCH");
      expect((await joined(p, hold, p.proposalEventId, p.sales)).status).toBe(403);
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

    it("refuses one with no proposal, naming the press that joins it because there is one now, and one with two accepted, by its own words", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const alone = await bench.otherHold(p, "Guild dinner");
      expect((await bench.confirm(p, alone.id)).body.error).toMatch(/^Not confirmed: no proposal is joined to this booking, so nobody can say what is on record for it\. “Join it to its enquiry”, in the booking's details in the Diary, says whose it is\./u);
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

  describe("what does not count for it, and what it is not offered", () => {
    const ACCEPTED_ALONE = { ...ALL_THREE, needsSigned: false, needsDeposit: false };
    const list = (p: Place) => bench.must(bench.call<ReadyToConfirm>("GET", `/bookings/ready-to-confirm?venueId=${p.venueId}`, p.staff));
    const options = (p: Place, id: string, q = "") => bench.must(bench.call<JoinOptions>("GET", `/bookings/${id}/join-options${q}`, p.staff));
    /** Another client's proposal at the same venue, for that day, with an event of its own. */
    const another = async (p: Place, day: string, status: string) => {
      const { rows: [event] } = await bench.pool.query<{ id: string }>("INSERT INTO events (venue_id, name) VALUES ($1, 'Another client') RETURNING id", [p.venueId]);
      const { rows: [made] } = await bench.pool.query<{ id: string }>(
        "INSERT INTO proposals (venue_id, event_id, title, status, current_version, sent_version, sent_at) VALUES ($1, $2, 'Another client', $3, 1, 1, now()) RETURNING id", [p.venueId, event?.id, status]);
      await bench.pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) SELECT $2, 1, jsonb_set(payload, '{facts,eventDate}', to_jsonb($3::text)), source_hash FROM proposal_versions WHERE proposal_id = $1 AND version = 1", [p.proposalId, made?.id, day]);
      if (event === undefined || made === undefined) throw new Error("not made");
      return { eventId: event.id, proposalId: made.id };
    };

    it("a mere interest in the day after does not make a proposal for that day one for this", async () => {
      const p = await bench.place({ eventDate: "2031-05-11" });
      await bench.setRule(p, ACCEPTED_ALONE);
      const tenth = await bench.hold(p);
      await bench.must(bench.call("POST", "/bookings", p.staff, { venueId: p.venueId, spaceId: p.spaceId, kind: "prospect", title: "Autumn gala, maybe", eventId: p.proposalEventId, ...on("11") }));
      expect(await bench.readiness(p, tenth.id)).toMatchObject({ ready: false, unknown: "other_day" });
    });

    it("a payment written down for one client never stands in another client's way", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false });
      const first = await bench.hold(p);
      await bench.hold(p, { ...on("17"), title: "Autumn gala, in case" });
      await bench.record(p, null);
      expect((await bench.confirm(p, first.id)).status).toBe(200);
      const them = await another(p, "2031-05-24", "accepted");
      const theirs = await bench.hold(p, { ...on("24"), title: "Theirs", eventId: them.eventId });
      await bench.record({ ...p, proposalId: them.proposalId }, null);
      expect(await list(p)).toMatchObject({ first: { booking: { id: theirs.id } }, others: 0 });
    });

    it("says the day of the acceptance that counts, the latest", async () => {
      const p = await bench.place();
      await bench.setRule(p, ACCEPTED_ALONE);
      const booking = await bench.hold(p);
      await bench.pool.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status, created_at) VALUES ($1, 'sent', 'accepted', now() - interval '2 days')", [p.proposalId]);
      const first = await bench.readiness(p, booking.id);
      expect(first.basis.accepted).toMatchObject({ state: "met" });
      await bench.sendAnother(p, HOLD_DAY);
      await bench.accept(p, 2);
      const second = await bench.readiness(p, booking.id);
      const at = (told: typeof first): number => (told.basis.accepted.state === "met" ? Date.parse(told.basis.accepted.at ?? "") : NaN);
      expect(second.basis.accepted).toMatchObject({ state: "met", version: 2 });
      expect(at(second)).toBeGreaterThan(at(first));
    });

    it("the deposit of a proposal that was withdrawn confirms nothing", async () => {
      const p = await bench.place();
      await bench.setRule(p, DEPOSIT_ALONE);
      const booking = await bench.hold(p);
      await bench.record(p, await bench.askDeposit(p));
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: true });
      await bench.sendAnother(p, HOLD_DAY);
      await bench.move(p, "withdrawn");
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: false });
      expect((await bench.confirm(p, booking.id)).status).toBe(409);
      expect(await bench.kindOf(booking.id)).toBe("hold");
    });

    it("an archived proposal that nobody accepted is not offered", async () => {
      const p = await bench.place({ eventDate: "2031-06-07" });
      const hold = await bench.hold(p, { eventId: undefined });
      const never = await another(p, HOLD_DAY, "archived");
      const kept = await another(p, HOLD_DAY, "accepted");
      const ids = (await options(p, hold.id)).options.map(({ id }) => id);
      expect(ids).toContain(kept.proposalId);
      expect(ids).not.toContain(never.proposalId);
    });

    it("an enquiry whose event has an accepted proposal is offered once, by that proposal", async () => {
      const p = await bench.place();
      const hold = await bench.hold(p, { eventId: undefined });
      const asked = await bench.enquiry(p, "Ada MacLeod");
      await bench.pool.query("UPDATE enquiries SET event_id = $2 WHERE id = $1", [asked, p.proposalEventId]);
      const about = (await options(p, hold.id)).options.filter(({ eventId }) => eventId === p.proposalEventId);
      expect(about.map(({ kind, id }) => [kind, id])).toEqual([["proposal", p.proposalId]]);
    });

    it("the event it is joined to already is not offered", async () => {
      const p = await bench.place();
      const hold = await bench.hold(p);
      expect((await options(p, hold.id, "?q=ada")).options).toEqual([]);
    });

    it("a venue that is gone takes no rule", async () => {
      const p = await bench.place();
      await bench.pool.query("UPDATE venues SET deleted_at = now() WHERE id = $1", [p.venueId]);
      expect((await bench.setRule(p, ACCEPTED_ALONE)).status).toBe(404);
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

    it("sees a signature the venue wrote down taken back while the press was on its way", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsDeposit: false });
      const booking = await bench.hold(p);
      const agreement = await bench.prepare(p);
      const signature = await bench.writeSignature(p, agreement, "2026-12-14");
      expect((await bench.readiness(p, booking.id)).ready).toBe(true);
      const { answer, waited } = await bench.asItLands(async (theirs) => {
        // As the office takes a signature back: the proposal held, then the withdrawal written.
        await theirs.query("SELECT 1 FROM proposals WHERE id = $1 FOR UPDATE", [p.proposalId]);
        await theirs.query(
          `INSERT INTO proposal_contract_signature_withdrawals (signature_id, contract_version_id, venue_id, reason, recorded_by, idempotency_key)
           VALUES ($1, $2, $3, 'not_signed', $4, $5)`, [signature, agreement.id, p.venueId, p.ids.staff, randomUUID()]);
      }, () => bench.confirm(p, booking.id));
      expect([waited, answer.status, answer.body.code]).toEqual([true, 409, "CONFIRM_RULE_NOT_MET"]);
      expect(answer.body.details).toMatchObject({ basis: { signed: { state: "missing", at: null } } });
      expect([await bench.kindOf(booking.id), await bench.confirmations(booking.id)]).toEqual(["hold", 0]);
    });

    it("sees an acceptance taken back while the press was on its way: only filing it with Archive leaves it accepted", async () => {
      const p = await bench.place();
      await bench.setRule(p, { ...ALL_THREE, needsDeposit: false });
      const booking = await bench.hold(p);
      await bench.sign(p);
      const { answer, waited } = await bench.asItLands(
        (theirs) => theirs.query("UPDATE proposals SET status = 'changes_requested' WHERE id = $1", [p.proposalId]),
        () => bench.confirm(p, booking.id),
      );
      expect([waited, answer.status, answer.body.code]).toEqual([true, 409, "CONFIRM_RULE_NOT_MET"]);
      expect(await bench.kindOf(booking.id)).toBe("hold");
      await bench.pool.query("UPDATE proposals SET status = 'accepted' WHERE id = $1", [p.proposalId]);
      const filed = await bench.asItLands(async (theirs) => {
        // As Archive writes it: the proposal, and the step it took.
        await theirs.query("UPDATE proposals SET status = 'archived' WHERE id = $1", [p.proposalId]);
        await theirs.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status) VALUES ($1, 'accepted', 'archived')", [p.proposalId]);
      }, () => bench.confirm(p, booking.id));
      expect([filed.waited, filed.answer.status, await bench.kindOf(booking.id)]).toEqual([true, 200, "ink"]);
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

    it("has their bell move at once where a booking is written as confirmed, not only where one is confirmed later", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const crossing = await bench.otherHold(p, "Fraser wedding", EVENING);
      await bench.complete(p);
      const heard: unknown[] = [];
      const leave = subscribe("notification.created", { name: "a booking written as confirmed", handle: (said) => { if (said.venueId === p.venueId) heard.push(said); } });
      try {
        await bench.must(bench.call("POST", "/bookings", p.staff, { venueId: p.venueId, spaceId: p.spaceId, kind: "ink", title: "Autumn gala", eventId: p.proposalEventId, ...AFTERNOON }));
        await expect.poll(() => heard.length).toBe(1);
      } finally {
        leave();
      }
      const { rows } = await bench.pool.query<{ id: string }>("SELECT id FROM event_plan_notifications WHERE venue_id = $1 AND action_path LIKE $2", [p.venueId, `%booking=${crossing.id}`]);
      expect(rows).toHaveLength(1);
      expect(heard).toEqual([expect.objectContaining({
        recipientUserIds: [p.ids.sales], audienceRoles: [], notificationIds: rows.map(({ id }) => id), title: `Another booking is confirmed: ${SATURDAY}, Grand Hall`,
      })]);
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
      ["a signature the venue wrote down", async (p: Place) => {
        await bench.record(p, await bench.askDeposit(p));
        const agreement = await bench.prepare(p);
        return async () => { await bench.writeSignature(p, agreement, "2026-12-14"); };
      }],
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

    it("tells them of an acceptance the venue wrote down, which counts on the day it was given", async () => {
      const p = await bench.place({ status: "sent" });
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false, needsDeposit: false });
      const booking = await bench.hold(p);
      const { clientRecordId } = await bench.must(bench.call<{ readonly clientRecordId: string | null }>("GET", `/proposals/${p.proposalId}`, p.staff));
      await bench.must(bench.call("POST", `/proposals/${p.proposalId}/acceptance`, p.staff, { version: 1, clientRecordId, acceptedBy: "Ada Client", how: "phone", acceptedOn: "2026-12-14", note: null }));
      expect((await bench.notices(p)).map((notice) => [notice.title, notice.role])).toEqual([["Ready to confirm: Autumn gala", "admin"], ["Ready to confirm: Autumn gala", "staff"]]);
      expect((await bench.readiness(p, booking.id)).basis.accepted).toEqual({ state: "met", proposalId: p.proposalId, version: 1, at: "2026-12-14T12:00:00.000Z" });
    });

    it.each([
      ["deposit", async (p: Place) => {
        await bench.sign(p);
        const request = await bench.askDeposit(p);
        const write = () => bench.record(p, request);
        const takeBack = (payment: string) => bench.must(bench.call("POST", `/proposals/${p.proposalId}/payments/${payment}/reversal`, press(p.staff), { reason: "entered_twice", note: null }));
        return { write, takeBack };
      }],
      ["signature", async (p: Place) => {
        await bench.record(p, await bench.askDeposit(p));
        const agreement = await bench.prepare(p);
        return { write: () => bench.writeSignature(p, agreement, "2026-12-14"), takeBack: (signature: string) => bench.takeSignatureBack(p, signature) };
      }],
    ] as const)("offers a booking no longer once the %s the venue wrote down is taken back, and does not tell of it twice when it comes again", async (_what, upToTheLast) => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      const { write, takeBack } = await upToTheLast(p);
      const offered = async () => (await bench.must(bench.call<ReadyToConfirm>("GET", `/bookings/ready-to-confirm?venueId=${p.venueId}`, p.staff))).first?.booking.id ?? null;
      const written = await write();
      const told = await bench.notices(p);
      expect([told.length, await offered()]).toEqual([2, booking.id]);

      await takeBack(written);
      expect([(await bench.readiness(p, booking.id)).ready, await offered()]).toEqual([false, null]);

      await write();
      expect([(await bench.readiness(p, booking.id)).ready, await offered()]).toEqual([true, booking.id]);
      expect(await bench.notices(p)).toEqual(told);
    });

    it("tells them of an acceptance that a page from before writes down, which names nobody", async () => {
      const p = await bench.place({ status: "sent" });
      await bench.setRule(p, { ...ALL_THREE, needsSigned: false, needsDeposit: false });
      await bench.hold(p);
      await bench.must(bench.call("POST", `/proposals/${p.proposalId}/transition`, p.staff, { status: "accepted", version: 1 }));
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

    it("are the soonest with what it rests on, and how many more: the day that follows with it, and not the next Saturday, because a proposal is for one run of days; in the Diary's own answer whatever week it shows", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const later = await bench.hold(p, { ...NEXT_DAY, title: "Autumn gala, second day" });
      const soonest = await bench.hold(p);
      await bench.hold(p, { ...on("17"), title: "Autumn gala, in case" });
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
      const next = await bench.hold(p, NEXT_DAY);
      expect((await calendar(p)).readyToConfirm).toMatchObject({ total: 1, bookings: [{ id: next.id }] });
      // Only the time goes by: the same booking just before it ends, and as it has.
      const readyAt = async (now: number) => (await readyBookings(bench.db, p.venueId, WITH_EXCEPTION, new Date(now))).map(({ id }) => id);
      const ends = Date.parse(NEXT_DAY.endsAt);
      expect(await readyAt(ends - 1)).toEqual([next.id]);
      expect(await readyAt(ends)).toEqual([]);
    });

    it("leave out one whose room the venue has closed at that time, and nobody is told that it is ready: the booking itself says what it is closed for, and is confirmed as the Diary allows", async () => {
      const p = await bench.place();
      await bench.setRule(p, ALL_THREE);
      const booking = await bench.hold(p);
      const close = (title: string, at: object) => bench.must(bench.call<{ id: string }>("POST", "/bookings", p.staff, { venueId: p.venueId, spaceId: p.spaceId, kind: "internal_block", title, ...at }));
      // One that ends as the booking begins is not on its time.
      await close("Chairs counted", { startsAt: `${HOLD_DAY}T08:00:00.000Z`, endsAt: AFTERNOON.startsAt });
      expect(await bench.readiness(p, booking.id)).not.toHaveProperty("closedFor");
      const closure = await close("Floor being sanded", EVENING);
      await bench.complete(p);
      expect(await bench.notices(p)).toEqual([]);
      expect(await bench.must(bench.call("GET", `${READY}?venueId=${p.venueId}`, p.staff))).toMatchObject({ first: null, others: 0 });
      expect((await calendar(p)).readyToConfirm).toEqual({ bookings: [], total: 0 });
      expect(await bench.readiness(p, booking.id)).toMatchObject({ ready: true, closedFor: ["Floor being sanded"], alsoHeldBy: [] });
      expect((await bench.confirm(p, booking.id)).status).toBe(200);
      // The closure ended, and the room is open again.
      await bench.must(bench.call("POST", `/bookings/${closure.id}/transition`, p.staff, { toState: "released" }));
      expect(await bench.readiness(p, booking.id)).not.toHaveProperty("closedFor");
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
