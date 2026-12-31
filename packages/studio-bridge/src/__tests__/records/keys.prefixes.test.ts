import { describe, expect, it } from "vitest";
import { RECORD_NAMES } from "../../core/records/names.js";
import { olderPlannerDraftKeys, STUDIO_OWN_EVENTS, STUDIO_OWN_KEYS } from "../../core/records/older-drafts.js";
import { BRIDGE_KEYS, deviceKey, NOBODY, scopeOf } from "../../core/records/scope.js";
import { beside, codeOf, storageOver, withGlobals } from "./beside.js";

interface OlderDrafts {
  anonymousPlannerDraftKey(configId: string): string;
  signedInPlannerDraftKey(owner: string, configId: string): string;
  sweepExpiredPlannerDrafts(nowMs: number): number;
  purgePlannerDraftsOf(owner: string): number;
}
const older = await beside<OlderDrafts>("web/src/lib/planner-draft-storage.ts");

const PLAN = "b0000000-0000-4000-8000-000000000001";
const VENUE = "f1000000-0000-4000-8000-000000000001";
const ANNA = "0a000000-0000-4000-8000-000000000001";

/**
 * Everything that is removed from the browser's lasting storage by listing what is there, by the start of its keys. The
 * first two files are this tree's. The others are Studio's newest, which are not in this tree yet; its older planner and
 * its opening rooms keep theirs under names that begin the same way.
 */
const REMOVED_BY_LISTING: Readonly<Record<string, readonly string[]>> = {
  "web/src/lib/planner-draft-storage.ts": ["venviewer:anonymous-planner-draft:", "venviewer:planner-draft:"],
  "web/src/lib/event-layout-starts.ts": ["venviewer.eventLayoutStart."],
  // It lists the older planner's drafts to say which are there, and removes none.
  "web/src/lib/anonymous-planner-draft.ts": [],
  "Studio's set-ups that are past": ["vv:trades-hall:06:event:setups/"],
  "Studio's stall books that are past": ["vv:trades-hall:06:event:market/"],
  "Studio's guest names that are past, and a local event that is removed": ["vv:trades-hall:06:event", "vv:trades-hall:06:draft/", "vv:hall-review:06:2:"],
};

/** Every key the bridge can write for a person at a plan, and those of the device as a whole. */
function keysOf(person: string): readonly string[] {
  const scope = scopeOf(person, VENUE, PLAN);
  return [
    ...RECORD_NAMES.map(({ name }) => deviceKey(scope, "studio", name)),
    ...["base", "told", "asked", "aside/one"].map((name) => deviceKey(scope, "bridge", name)),
    `${BRIDGE_KEYS}person`, `${BRIDGE_KEYS}known/${PLAN}`, `${BRIDGE_KEYS}begun/${encodeURIComponent(person)}`, `${BRIDGE_KEYS}asked-for/${encodeURIComponent(person)}`,
  ];
}

describe("where the bridge keeps things on the device", () => {
  it("no key of the bridge begins with a prefix that the older planner's sweep or sign-out, or any Studio module, removes by listing", () => {
    for (const [whose, prefixes] of Object.entries(REMOVED_BY_LISTING)) for (const prefix of prefixes) {
      expect(BRIDGE_KEYS.startsWith(prefix) || prefix.startsWith(BRIDGE_KEYS), `${whose}: ${prefix}`).toBe(false);
      for (const person of [NOBODY, ANNA, "venviewer:planner-draft:"]) for (const key of keysOf(person)) expect(key.startsWith(prefix), key).toBe(false);
    }
  });

  it("the older planner's own sweep and its sign-out leave every key of the bridge's, whoever they run for", () => {
    const kept = new Map([NOBODY, ANNA].flatMap(keysOf).map((key) => [key, "not a draft"]));
    const before = new Map(kept);
    kept.set(older.anonymousPlannerDraftKey(PLAN), "not a draft").set(older.signedInPlannerDraftKey(ANNA, PLAN), "not a draft").set(older.signedInPlannerDraftKey("ben", PLAN), "{}");
    const window = { localStorage: storageOver(kept) };
    expect(withGlobals({ window }, () => older.sweepExpiredPlannerDrafts(Date.parse("2036-01-01T00:00:00.000Z")))).toBe(3);
    kept.set(older.signedInPlannerDraftKey(ANNA, PLAN), "not a draft");
    expect(withGlobals({ window }, () => older.purgePlannerDraftsOf(ANNA))).toBe(1);
    expect(kept).toEqual(before);
  });

  it("no other module of the web application or of Studio removes by listing: one more is one more line above", () => {
    const lists = /\b(?:localStorage|storage)\.key\(|Object\.(?:keys|entries)\((?:window\.|globalThis\.)?localStorage\)|of Object\.keys\(storage\)/u;
    const found = ["web/src", "studio"].flatMap(codeOf).filter(({ text }) => lists.test(text)).map(({ file }) => file);
    expect(found.sort()).toEqual(Object.keys(REMOVED_BY_LISTING).filter((whose) => whose.endsWith(".ts")).sort());
  });

  it("two plans of one person are two scopes, two people at one plan are two, and so are two venues and two layouts of one event", () => {
    const anna = scopeOf(ANNA, VENUE, PLAN);
    const others = [scopeOf(ANNA, VENUE, PLAN.replace(/1$/u, "2")), scopeOf("ben", VENUE, PLAN), scopeOf(NOBODY, VENUE, PLAN), scopeOf(ANNA, VENUE.replace(/1$/u, "2"), PLAN)];
    const ids = [anna, ...others].map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    // Person, venue, event, layout: in version 1 the last two are both the plan, and each has its place already.
    expect(anna.id.split("/")).toEqual([ANNA, VENUE, PLAN, PLAN]);
    for (const other of others) for (const { name } of RECORD_NAMES) expect(deviceKey(other, "studio", name).startsWith(deviceKey(anna, "studio", "")), name).toBe(false);
  });

  it("every name of Studio's is under the scope: none is a key of its own", () => {
    const scope = scopeOf(ANNA, VENUE, PLAN);
    const keys = RECORD_NAMES.map(({ name }) => deviceKey(scope, "studio", name));
    expect(new Set(keys).size).toBe(RECORD_NAMES.length);
    for (const key of keys) expect(key.startsWith(`${BRIDGE_KEYS}${scope.id}/studio/`), key).toBe(true);
  });

  it("the older planner's two draft keys are the ones that file's own functions give: a person's own and nobody's, and never another account's", () => {
    expect(olderPlannerDraftKeys(PLAN, NOBODY)).toEqual({ own: null, nobodys: older.anonymousPlannerDraftKey(PLAN) });
    expect(olderPlannerDraftKeys(PLAN, ANNA)).toEqual({ own: older.signedInPlannerDraftKey(ANNA, PLAN), nobodys: older.anonymousPlannerDraftKey(PLAN) });
  });

  it("Studio's own draft is looked for under the two keys that its own code has, and under what its newest names a further event", async () => {
    const { hallKey } = await beside<{ readonly hallKey: string }>("studio/plan-link.js");
    const { key } = await beside<{ readonly key: string }>("studio/deskPlan.js");
    expect(STUDIO_OWN_KEYS).toEqual([hallKey, key]);
    expect(REMOVED_BY_LISTING["Studio's guest names that are past, and a local event that is removed"]).toContain(STUDIO_OWN_EVENTS);
  });
});
