import { planDocumentDigest, type PlanViewReason } from "@omnitwin/types";
import { PLAN_REFUSAL_CODES, PlanStateAnswerSchema, type PlanRefusalCode } from "@omnitwin/types/plan-save";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setPlanSwitches } from "../services/plan-switches.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import {
  PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_KINDS, PLAN_KIND_NAMES, PLAN_MEETINGS_OPEN, disposablePlatformDatabase,
  type PlanAsker, type PlanKindName, type PlantedPlan,
} from "./helpers/plan-readers.js";
import { WHOLE_RUN, asSent, composeSave, copyOf, everythingStoredOf, nudged, savingBench, type DeviceCopy, type PlantOptions, type SavingBench } from "./helpers/plan-saving.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// Whether a plan may be changed, as the load and the state read say it, and
// whether a save of it is taken: the same answer for every kind of plan and
// every kind of reader, with the save route closed and open, for a plan kept
// as one document, one kept as rows, and one kept as rows that its first save
// takes over, because adoption is open or because it is named to it (T-926).
//
// A screen that says a plan can be changed, and a save that is then refused,
// cost a person their work. So each cell is proven by sending the save: it is
// stored exactly when both reads said "edit", and refused, with nothing
// stored, when they said "view" or did not open the plan at all. The platform
// gate meets every reader at every plan where a save can be stored, and a third
// of them elsewhere; the longer run meets them all.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan save mode tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

/** Why a plan at its own address is only looked at. A copy frozen for somebody has a reason of its own, and no address yet. */
type LookOnly = Exclude<PlanViewReason, "snapshot">;
/** What a save is refused with for each of them, with the route open. The reason names a review first and the code last. */
const CODES: Readonly<Record<LookOnly, PlanRefusalCode>> = {
  sent: "CONFIG_LOCKED", "in-review": "CONFIG_LOCKED", approved: "CONFIG_LOCKED", archived: "CONFIG_LOCKED",
  "room-not-furnished": "ROOM_NOT_FURNISHED", "saving-not-open": "SAVING_NOT_OPEN",
};

describe.skipIf(target === undefined)("a plan opens to be changed exactly when a save of it is taken", { timeout: 120_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_save_mode");
  }, 180_000);
  afterAll(async () => { await bench?.close(); });

  const spaceNamed = async (slug: string): Promise<string> => {
    const { rows } = await bench.pool.query<{ id: string }>("SELECT id FROM spaces WHERE venue_id = $1 AND slug = $2", [bench.them.venueId, slug]);
    const id = rows[0]?.id;
    if (id === undefined) throw new Error(`No room: ${slug}`);
    return id;
  };

  /** A plan of that kind, kept as one document or as rows. */
  async function planted(name: PlanKindName, asRows = false): Promise<PlantedPlan> {
    const kind: { readonly owner: "owner" | "departed" | null; readonly preview?: true; readonly review: string; readonly deleted?: true; readonly room?: "saloon" } = PLAN_KINDS[name];
    const options: PlantOptions = {
      // A departed account's plans were left to the venue.
      ownerId: kind.owner === "owner" ? bench.them.readers.owner.id : null, preview: kind.preview ?? false, review: kind.review,
      ...(kind.room === undefined ? {} : { spaceId: await spaceNamed(kind.room) }),
    };
    const plan = asRows ? await bench.plantRows(options) : await bench.plant(storedPlan("rigid-groups"), options);
    if (kind.deleted === true) await bench.pool.query("UPDATE configurations SET deleted_at = now() WHERE id = $1", [plan.id]);
    return plan;
  }

  /** One reader at one plan: what both reads say, and what a save meets. Whether the plan opened, and whether the save was stored. */
  async function meet(plan: PlantedPlan, asker: PlanAsker, held: DeviceCopy, where: string): Promise<{ readonly opened: boolean; readonly stored: boolean; readonly code: string | null }> {
    const headers = bench.them.headersFor(asker, plan);
    const load = await bench.server.inject({ method: "GET", url: `/plans/${plan.id}`, headers });
    const state = await bench.server.inject({ method: "GET", url: `/plans/${plan.id}/state`, headers });
    const before = await everythingStoredOf(bench.pool, plan.id);
    if (load.statusCode !== 200) {
      // Whoever may not open it learns from a save what the load told them.
      const save = await bench.send(plan.id, composeSave(held, nudged(held.document)), headers);
      expect([save.statusCode, save.json()], where).toEqual([load.statusCode, load.json()]);
      expect(state.statusCode, where).toBe(load.statusCode);
      expect(await everythingStoredOf(bench.pool, plan.id), where).toBe(before);
      return { opened: false, stored: false, code: null };
    }
    const envelope = await bench.open(plan.id, headers);
    const { access } = PlanStateAnswerSchema.parse(state.json()).data;
    expect({ mode: access.mode, viewReason: access.viewReason }, where).toEqual({ mode: envelope.access.mode, viewReason: envelope.access.viewReason });

    const copy = copyOf(envelope);
    const save = await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers);
    const { code = null } = save.json<{ code?: string }>();
    if (access.mode === "edit") {
      expect([save.statusCode, code, access.viewReason], where).toEqual([200, null, null]);
      return { opened: true, stored: true, code };
    }
    expect(save.statusCode, where).toBe(409);
    expect(PLAN_REFUSAL_CODES, where).toContain(code);
    expect(await everythingStoredOf(bench.pool, plan.id), where).toBe(before);
    return { opened: true, stored: false, code: `${String(access.viewReason)} ${String(code)}` };
  }

  for (const saveRoute of ["open", "closed"] as const) {
    it.each(["one document", "rows", "rows, with adoption open", "rows, each named to adoption"] as const)(`with the save route ${saveRoute}, every reader at every plan kept as %s`, async (keptAs) => bench.whileOpen(async () => {
      await setPlanSwitches(bench.db as never, { saveRoute }, "TEST ONLY mode");
      const adopting = keptAs === "rows, with adoption open" || keptAs === "rows, each named to adoption";
      if (adopting) await bench.adoption("open");
      /** Another plan of its kind: for these, the one plan that is named. */
      const another = async (name: PlanKindName): Promise<PlantedPlan> => {
        const plan = await planted(name, keptAs !== "one document");
        if (keptAs === "rows, each named to adoption") await bench.adoption("named", [plan.id]);
        return plan;
      };
      const { answered } = storedPlan("rigid-groups");
      let opened = 0;
      const stored: string[] = [];
      const seen = new Set<string>();
      // The gate has time for every meeting where a save can be stored, and for a third of the others: each asker at
      // some kinds, each kind with some askers.
      const whole = WHOLE_RUN || (saveRoute === "open" && keptAs !== "rows" && keptAs !== "rows, each named to adoption");
      for (const [nth, name] of PLAN_KIND_NAMES.entries()) {
        bench.nextMinute();
        let plan = keptAs === "rows" ? bench.them.plan(name) : await another(name);
        for (const asker of PLAN_ASKER_NAMES.filter((_, n) => whole || n % 3 === nth % 3)) {
          const held: DeviceCopy = { planId: plan.id, revision: 1, removals: 1, withheld: [], digest: planDocumentDigest(answered), document: asSent(answered) };
          const met = await meet(plan, PLAN_ASKERS[asker], held, `${asker} at ${name}, kept as ${keptAs}, the route ${saveRoute}`);
          if (met.opened) opened += 1;
          if (met.stored) stored.push(`${asker} at ${name}`);
          // Saved once it is no longer kept as rows, so the next reader meets another of its kind.
          if (met.stored && adopting) plan = await another(name);
          if (met.code !== null) seen.add(met.code);
        }
      }
      if (whole) expect(opened).toBe(PLAN_MEETINGS_OPEN);
      else expect(opened).toBeGreaterThan(PLAN_MEETINGS_OPEN / 6);
      if (saveRoute === "closed" || keptAs === "rows") expect(stored).toEqual([]);
      // Six at each of the owner's four plans that are not with the venue, five at the departed account's; and only the
      // venue's own admin and the platform's at a plan that is with it. Fifteen at an open preview, and those two at one
      // that is with the venue: unless it is kept as rows, for a visitor's plan is not taken over.
      else if (whole) expect(stored).toHaveLength(4 * 6 + 5 + 4 * 2 + (adopting ? 0 : 15 + 2 * 2));
      else expect(stored.length).toBeGreaterThan(8);
      if (adopting) expect(stored.filter((one) => one.includes("a public preview"))).toEqual([]);

      const reasons = Object.keys(CODES) as LookOnly[];
      const expected = reasons.flatMap((reason) => {
        // With the route closed nothing else is named, and a room not furnished is named before a row plan's format.
        if (saveRoute === "closed") return [`${reason} SAVING_NOT_OPEN`];
        if (keptAs === "rows") return reason === "room-not-furnished" ? [`${reason} ROOM_NOT_FURNISHED`] : reason === "sent" ? [`${reason} SAVING_NOT_OPEN`, `${reason} ROOM_NOT_FURNISHED`] : [`${reason} SAVING_NOT_OPEN`];
        // A visitor's plan is refused before its review is asked, whichever of the three it is.
        const visitors = adopting && (reason === "saving-not-open" || reason === "sent" || reason === "approved") ? [`${reason} SAVING_NOT_OPEN`] : [];
        if (reason === "saving-not-open") return visitors;
        return [...visitors, `${reason} ${CODES[reason]}`, ...(reason === "sent" ? [`${reason} ROOM_NOT_FURNISHED`] : [])];
      });
      if (whole) expect([...seen].sort()).toEqual(expected.sort());
      else expect([...seen].filter((one) => !expected.includes(one))).toEqual([]);
      expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 });
    }));
  }
});
