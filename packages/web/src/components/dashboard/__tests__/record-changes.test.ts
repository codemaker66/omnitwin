import { describe, expect, it } from "vitest";
import { changeRecord, changedByBoth, unsavedChanges, withChanges, type Changes } from "../record-changes.js";

// ---------------------------------------------------------------------------
// What a person changed on a record, kept apart from it: the record read again
// shows a colleague's newer values wherever the person typed nothing.
// ---------------------------------------------------------------------------

interface Fields { readonly phone: string; readonly email: string; readonly skills: readonly string[] }
const record: Fields = { phone: "0141 552 2001", email: "", skills: ["bar"] };
const none: Changes<Fields> = [];

describe("changes kept apart from their record", () => {
  it("are laid over the record as it stands now, so a colleague's newer value shows in every other field", () => {
    const changes = changeRecord(record, none, { email: "morag@example.test" });
    const newer = { ...record, phone: "0141 552 2004" };
    expect(withChanges(newer, changes)).toEqual({ phone: "0141 552 2004", email: "morag@example.test", skills: ["bar"] });
    expect(changedByBoth(newer, changes)).toEqual([]);
  });

  it("remember what the record said when the field was first changed, however often it is typed in", () => {
    const once = changeRecord(record, none, { phone: "0" });
    const twice = changeRecord(record, once, { phone: "07700 900001" });
    expect(twice).toEqual([{ field: "phone", was: "0141 552 2001", now: "07700 900001" }]);
    const newer = { ...record, phone: "0141 552 2004" };
    expect(changedByBoth(newer, twice)).toEqual(twice);
    // Typed on after the colleague's change was read: still both people's.
    expect(changedByBoth(newer, changeRecord(newer, twice, { phone: "07700 900002" }))).toHaveLength(1);
  });

  it("are gone once the field is put back, or the record comes to say the same", () => {
    const changes = changeRecord(record, none, { phone: "07700 900001", skills: ["bar", "av"] });
    expect(changes).toHaveLength(2);
    expect(changeRecord(record, changes, { phone: record.phone, skills: ["bar"] })).toEqual([]);
    expect(unsavedChanges({ ...record, phone: "07700 900001" }, changes).map(({ field }) => field)).toEqual(["skills"]);
    expect(changedByBoth({ ...record, phone: "07700 900001" }, changes)).toEqual([]);
  });
});
