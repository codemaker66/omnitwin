import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { NOTE_LINK_KINDS, USER_ROLES, type NoteLinkKind } from "@omnitwin/types";
import { NOTE_ON, notesOnAny, type NoteReader } from "../services/note-links.js";

// ---------------------------------------------------------------------------
// Who may write a note on what, and read what was written there (T-1023):
// every kind of thing against every role, and the read's own condition, which
// must never reach a note through a thing its reader may not open.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-00000000000a";
const ELSEWHERE = "00000000-0000-4000-8000-00000000000b";
const THING = "00000000-0000-4000-8000-0000000000c1";

const OFFICE: readonly string[] = ["admin", "manager", "staff", "sales"];
const FLOOR: readonly string[] = ["admin", "manager", "staff", "hallkeeper"];
const TEAM: Readonly<Record<NoteLinkKind, readonly string[]>> = {
  contact: OFFICE, organisation: OFFICE, enquiry: OFFICE, deal: OFFICE, event: FLOOR, booking: FLOOR,
};

const at = (role: string, venueId: string | null = VENUE): NoteReader => ({ role, venueId, platformRole: "none" });
const platform: NoteReader = { role: "admin", venueId: null, platformRole: "admin" };

describe("who may use the notes on a thing", () => {
  it.each(NOTE_LINK_KINDS)("lets the team that works a thing of the kind %s, at its own venue, and nobody else", (kind) => {
    expect(USER_ROLES.filter((role) => NOTE_ON[kind].allows(at(role), VENUE)).sort()).toEqual([...TEAM[kind]].sort());
    for (const role of USER_ROLES) {
      expect(NOTE_ON[kind].allows(at(role, ELSEWHERE), VENUE), `${role} of another venue`).toBe(false);
      expect(NOTE_ON[kind].allows(at(role, null), VENUE), `${role} of no venue`).toBe(false);
    }
    expect(NOTE_ON[kind].allows(platform, VENUE)).toBe(true);
  });
});

describe("the notes on any of a person's things", () => {
  const everything = Object.fromEntries(NOTE_LINK_KINDS.map((kind) => [kind, [THING]]));
  const columns = (reader: NoteReader, things: Parameters<typeof notesOnAny>[2] = everything): string[] | null => {
    const where = notesOnAny(reader, VENUE, things);
    if (where === null) return null;
    const { sql, params } = new PgDialect().sqlToQuery(where);
    // Whatever it reaches, only at the venue asked about.
    expect(sql).toContain(`"activities"."venue_id" = $1`);
    expect(params[0]).toBe(VENUE);
    return [...sql.matchAll(/"activities"\."(\w+)" in/gu)].flatMap(([, column]) => column ?? []);
  };
  const office = ["contact_id", "client_account_id", "enquiry_id", "opportunity_id"];
  const floor = ["event_id", "booking_id"];

  it("are found only through the things their reader may open", () => {
    expect(columns(at("staff"))).toEqual([...office, ...floor]);
    expect(columns(platform)).toEqual([...office, ...floor]);
    expect(columns(at("sales"))).toEqual(office);
    expect(columns(at("hallkeeper"))).toEqual(floor);
  });

  it("are none for a client, a planner, a supplier or another venue's team", () => {
    for (const reader of [at("client"), at("planner"), at("caterer"), at("client", null), at("staff", ELSEWHERE)]) {
      expect(columns(reader), `${reader.role} at ${String(reader.venueId)}`).toBeNull();
    }
  });

  it("are none when there is nothing of a kind to look through", () => {
    expect(columns(at("staff"), {})).toBeNull();
    expect(columns(at("staff"), { event: [], deal: [] })).toBeNull();
    expect(columns(at("hallkeeper"), { deal: [THING], event: [] })).toBeNull();
    expect(columns(at("staff"), { deal: [THING], event: [] })).toEqual(["opportunity_id"]);
  });
});
