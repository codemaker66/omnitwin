import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect, getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
  EVENT_BOUND_BOOKING_KINDS,
  EVENT_CONFIRMED_STATUSES,
  EVENT_PIPELINE_STATUSES,
  eventNameFor,
} from "@omnitwin/types";
import { bookings, eventBindingReviews, events } from "../db/schema.js";
import { titleWithoutCallersNumber } from "../services/enquiry-contact.js";
import { readBindInvariant, titleWithoutEnquiryEmail } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// The bind (migration 0090) without a database: the Drizzle schema declares
// its rule and its keys, the invariant reader reads what it is given and
// nothing else, and what a new event is named from. The behaviour itself, and
// 0090 over a database written before it, is proven on PostgreSQL in
// booking-event-bind-postgres.test.ts.
// ---------------------------------------------------------------------------

describe("the Drizzle schema declares the rule of 0090", () => {
  it("declares the rule, the RESTRICT keys and the review list", () => {
    const config = getTableConfig(bookings);
    expect(config.checks.map((check) => check.name)).toContain("bookings_bound_to_event");
    const toEvents = config.foreignKeys.filter((key) => getTableName(key.reference().foreignTable) === getTableName(events));
    expect(toEvents).toHaveLength(2);
    expect(toEvents.map((key) => key.onDelete)).toEqual(["restrict", "restrict"]);
    expect(getTableName(eventBindingReviews)).toBe("event_binding_reviews");
    expect(getTableConfig(eventBindingReviews).checks.map((check) => check.name)).toEqual(["event_binding_reviews_reason_check"]);
  });
});

describe("readBindInvariant", () => {
  const dialect = new PgDialect();

  function reader(rows: readonly Record<string, unknown>[]) {
    const seen: SQL[] = [];
    return {
      seen,
      execute: (query: SQL) => {
        seen.push(query);
        return Promise.resolve({ rows });
      },
    };
  }

  it("reads both counts, scoped to a venue when one is named", async () => {
    const conn = reader([{ unbound_bookings: "0", contradicting_events: "2" }]);
    expect(await readBindInvariant(conn, "00000000-0000-4000-8000-000000000001")).toEqual({ unboundBookings: 0, contradictingEvents: 2 });
    const query = dialect.sqlToQuery(conn.seen[0] as SQL);
    expect(query.params).toContain("00000000-0000-4000-8000-000000000001");
    // The status sets are the types' own, passed as values, never retyped.
    for (const status of [...EVENT_CONFIRMED_STATUSES, ...EVENT_PIPELINE_STATUSES, ...EVENT_BOUND_BOOKING_KINDS]) {
      expect(query.params).toContain(status);
    }
  });

  it("reads the whole database when no venue is named", async () => {
    const conn = reader([{ unbound_bookings: 0, contradicting_events: 0 }]);
    expect(await readBindInvariant(conn)).toEqual({ unboundBookings: 0, contradictingEvents: 0 });
    expect(dialect.sqlToQuery(conn.seen[0] as SQL).sql).not.toContain("venue_id = $");
  });

  it("refuses an answer it cannot read rather than reporting zero", async () => {
    await expect(readBindInvariant(reader([]))).rejects.toThrow("no unbound booking count");
    await expect(readBindInvariant(reader([{ unbound_bookings: "-1", contradicting_events: "0" }]))).rejects.toThrow();
    await expect(readBindInvariant(reader([{ unbound_bookings: "0", contradicting_events: "many" }]))).rejects.toThrow();
  });
});

// A hold made for an enquiry that gave no name is titled by the enquiry's
// email (routes/bookings.ts enquiryTitleName). The event made for it is never
// named by it, nor by any address: what the bind names a new event from
// (titleWithoutEnquiryEmail), named as createEventFor names it (eventNameFor).
describe("what the bind names an enquiry's new event", () => {
  const email = "jane.fraser@example.test";
  const DERIVED = "Wedding, 14 March 2032";
  const named = (title: string, address = email, eventType: string | null = "wedding"): string => eventNameFor({
    title: titleWithoutEnquiryEmail(title, address), eventType, startsAt: "2032-03-14T18:00:00.000Z", timeZone: "Europe/London",
  });

  it("never names it by the enquiry's email, alone or before its occasion", () => {
    expect(named(email)).toBe(DERIVED);
    expect(named(`${email} — Wedding`)).toBe(DERIVED);
    expect(named(`  Jane.Fraser@Example.TEST — Drinks reception `, email, null)).toBe("Drinks reception, 14 March 2032");
    // Cut at the title's 200 characters, inside the occasion or inside the dash.
    expect(named(`${email} — Wed`)).toBe(DERIVED);
    expect(named(`${email} `)).toBe(DERIVED);
  });

  it("takes an address that fills the title, cut at its 200 characters before its domain, as all of it", () => {
    const long = `${"x".repeat(215)}@example.test`;
    expect(long.length).toBeGreaterThan(200);
    expect(titleWithoutEnquiryEmail(long.slice(0, 200), long)).toBe("");
    expect(named(long.slice(0, 200), long)).toBe(DERIVED);
    // A short title that only begins the address is somebody's own words.
    expect(titleWithoutEnquiryEmail("xxx", long)).toBe("xxx");
    expect(named("xxx", long)).toBe("xxx");
  });

  it("never names it by any other address or the enquiry's among other words, and keeps a title a person wrote", () => {
    expect(named("Ailsa Grant — Wedding")).toBe("Ailsa Grant — Wedding");
    expect(named(`${email}.uk — Wedding`)).toBe(DERIVED);
    // The enquiry's email within other words still says who asked, not what the event is.
    expect(named(`${email} and party`)).toBe(DERIVED);
    expect(named("")).toBe(DERIVED);
    expect(named("Ailsa Grant — Wedding", "")).toBe("Ailsa Grant — Wedding");
  });

  // T-1024: a caller who gave no name and no email is filed under the number
  // they rang from. An event's name reaches the client's page and the sheets.
  it("never names it by the number of a caller who gave nothing else", () => {
    const rang = (title: string, eventType: string | null = "wedding"): string => eventNameFor({
      title: titleWithoutCallersNumber(titleWithoutEnquiryEmail(title, null), "07700 900123"), eventType,
      startsAt: "2032-03-14T18:00:00.000Z", timeZone: "Europe/London",
    });
    expect(rang("07700 900123")).toBe(DERIVED);
    expect(rang("07700 900123 — Wedding")).toBe(DERIVED);
    expect(rang("07700 900123 — Drinks reception", null)).toBe("Drinks reception, 14 March 2032");
    expect(rang("Ailsa Grant — Wedding")).toBe("Ailsa Grant — Wedding");
  });
});
