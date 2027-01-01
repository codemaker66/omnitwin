import { PLAN_FIELD_HELD_KEYS } from "@omnitwin/types/plan-save";
import { describe, expect, it } from "vitest";
import { composeDocument } from "../../core/records/compose.js";
import { RECORD_NAMES } from "../../core/records/names.js";
import { readOwnRecord } from "../../core/records/own-record.js";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import type { StudioTexts } from "../../core/records/studio-texts.js";
import type { ComposeResult } from "../../core/records/types.js";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
import { Device } from "../../model/records/device.js";
import { anEvent, asStudioHas, heldBase, heldMember } from "./documents.js";

// ---------------------------------------------------------------------------
// T4: a marker text in every place that must not leave the device, and not one
// of them in what is composed.
// ---------------------------------------------------------------------------

const MARK = "MARKER";
type Holder = Record<string, unknown>;

const laid = {
  ...documentOf(piece(1, { groupId: "one", stacked: [piece(3) as object] as never }), piece(2)),
  rigidGroups: { current: [[pieceId(1), pieceId(2)]], prior: [] }, counts: { plannedGuests: 80 },
};
const given = asStudioHas({ ...laid, room: { ...laid.room, tableSets: [{ groupId: "one", ids: [pieceId(1)] }] }, brief: anEvent.document.brief });
/** Where a place in Studio's records is in the document. */
const inDocument = (place: string): string =>
  place.replace("room.objects", "room.pieces").replace("room.groups", "room.tableSets").replace("event.plan.entries", "brief.schedule").replace("event.plan.flow", "brief.flow");

/** Every object in a record, by its place. */
function holdersIn(value: unknown, place: string): readonly string[] {
  if (typeof value !== "object" || value === null) return [];
  const inner = Object.entries(value).flatMap(([key, one]) => holdersIn(one, `${place}.${key}`));
  return Array.isArray(value) ? inner : [place, ...inner];
}
const sent = (result: ComposeResult): string => (result.kind === "document" ? JSON.stringify(result.document) : "");

describe("T4: marker texts", () => {
  it("an unknown field of any object in any of the four records reaches no document: the copy is not sent, and the field is named by its place", () => {
    let tried = 0;
    for (const name of ["room", "groups", "count", "event"] as const) for (const place of holdersIn(JSON.parse(String(given[name])), name)) for (const key of ["unknown", "__proto__", "guestName"]) {
      const record = JSON.parse(String(given[name])) as Holder;
      const holder = place.split(".").slice(1).reduce<Holder>((now, step) => now[step] as Holder, record);
      Object.defineProperty(holder, key, { value: { text: `${MARK} ${place}` }, enumerable: true });
      const result = composeDocument({ ...given, [name]: JSON.stringify(record) } as StudioTexts, []);
      expect(result, place).toMatchObject({ kind: "refused", why: "field-not-named", paths: [`${inDocument(place)}.${key}`] });
      expect(JSON.stringify(result), place).not.toContain(MARK);
      tried += 1;
    }
    // The room, two pieces, one in a stack, one set; the groups; the count; the event, its plan, four activities, how the guests go and three ways.
    expect(tried).toBe(17 * 3);
  });

  it("a text in place of any value that stands there is refused by its place, and is not in the refusal but for the listed texts, which are the copy's own", () => {
    for (const name of ["room", "groups", "count"] as const) {
      const parts = Object.keys(JSON.parse(String(given[name])) as Holder);
      for (const part of parts) {
        const result = composeDocument({ ...given, [name]: JSON.stringify({ ...JSON.parse(String(given[name])) as Holder, [part]: MARK }) } as StudioTexts, []);
        expect(JSON.stringify(result), `${name}.${part}`).not.toContain(MARK);
        if (!["when", "selected"].includes(part)) expect(result.kind, `${name}.${part}`).not.toBe("document");
      }
    }
    // Of the event, what stands under a name that travels is refused in the same way.
    const { plan, ...beside } = JSON.parse(String(given.event)) as { readonly plan: Holder };
    for (const part of [...Object.keys(plan), "plan"]) {
      const event = JSON.stringify({ ...beside, plan: part === "plan" ? MARK : { ...plan, [part]: [MARK] } });
      const result = composeDocument({ ...given, event }, []);
      expect(JSON.stringify(result), part).not.toContain(MARK);
      expect(result.kind === "document", part).toBe(["draftId", "notes", "questions"].includes(part));
    }
    // What is selected is Studio's own, and never read.
    expect(composeDocument({ ...given, room: JSON.stringify({ ...JSON.parse(given.room) as Holder, selected: MARK }) }, []).kind).toBe("document");
  });

  it("a held note that is on the device all the same reaches none, on a piece or in a stack", () => {
    for (const { document, heldForLink } of [heldMember, heldBase]) {
      const texts = asStudioHas(document);
      const marked = heldForLink.reduce((room, id) => {
        const record = JSON.parse(room) as { objects: (Holder & { stacked?: Holder[] })[] };
        for (const one of record.objects.flatMap((base) => [base, ...(base.stacked ?? [])])) if (one["id"] === id) one["notes"] = `${MARK} ${id}`;
        return JSON.stringify(record);
      }, texts.room);
      const result = composeDocument({ ...texts, room: marked }, heldForLink);
      expect(result.kind).toBe("document");
      expect(sent(result)).not.toContain(MARK);
      expect(result.kind === "document" ? result.keptTexts.map(({ id }) => id) : []).toEqual(heldForLink);
    }
  });

  it("what somebody has written down for themselves beside an event reaches none: its notes, its questions, an activity's note, the linen, the motion and the stops", () => {
    const { plan } = JSON.parse(String(given.event)) as { readonly plan: Holder & { readonly entries: readonly Holder[] } };
    const event = JSON.stringify({ stops: [{ id: MARK }], linen: MARK, reduced: MARK, plan: { ...plan, draftId: MARK, notes: MARK, questions: MARK, entries: plan.entries.map((entry) => ({ ...entry, note: MARK })) } });
    const result = composeDocument({ ...given, event }, []);
    expect(result).toEqual(composeDocument(given, []));
    expect(JSON.stringify(result)).not.toContain(MARK);
  });

  it("nor does an event of their own beside a plan whose event they were not given: it is told by its texts, beside the document", () => {
    const { plan } = JSON.parse(String(given.event)) as { readonly plan: Holder & { readonly entries: readonly Holder[] } };
    const result = composeDocument({ ...given, event: JSON.stringify({ plan: { ...plan, title: MARK, date: MARK, entries: plan.entries.map((entry) => ({ ...entry, use: MARK, [MARK]: MARK })) } }) }, [], true);
    expect([result.kind, sent(result).includes(MARK), result.kind === "document" ? result.keptTexts.length : 0, result.kind === "document" ? result.event : null]).toEqual(["document", false, 5, "here"]);
  });

  it("each key a device must keep to itself, on a piece or in a stack, reaches none", () => {
    for (const key of PLAN_FIELD_HELD_KEYS) for (const at of [0, 1]) {
      const record = JSON.parse(given.room) as { objects: (Holder & { stacked?: Holder[] })[] };
      const holder = at === 0 ? record.objects[0] : record.objects[0]?.stacked?.[0];
      Object.assign(holder ?? {}, { [key]: [MARK] });
      const result = composeDocument({ ...given, room: JSON.stringify(record) }, []);
      expect([result.kind, JSON.stringify(result).includes(MARK)], key).toEqual(["refused", false]);
    }
  });

  it("every record of the scope but the four is a marker, and the document is the one it was: none of them is an argument of it", () => {
    const scope = scopeOf("anna", "v", "p");
    const device = new Device();
    const tab = device.tab();
    const own = new Map(Object.entries({ ...given }));
    for (const { name, family } of RECORD_NAMES) for (const one of family ? [name, `${name}/one`] : [name]) tab.set("local", deviceKey(scope, "studio", one), own.get(one) ?? JSON.stringify({ [MARK]: MARK }));
    tab.set("local", deviceKey(scope, "bridge", "base"), JSON.stringify({ [MARK]: MARK }));
    const at = (name: string): string | null => tab.get("local", deviceKey(scope, "studio", name));
    const result = composeDocument({ room: at("room"), groups: at("groups"), count: at("count"), event: at("event") }, []);
    expect(result).toEqual(composeDocument(given, []));
    expect(JSON.stringify(result)).not.toContain(MARK);
    expect([...device.kept.values()].filter((text) => text.includes(MARK)).length).toBeGreaterThan(RECORD_NAMES.length - 5);
    expect(readOwnRecord(tab.get("local", deviceKey(scope, "bridge", "base")))).toEqual({ kind: "unreadable" });
  });
});
