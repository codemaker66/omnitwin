import { randomUUID } from "node:crypto";
import { readPlanLoadResponse, type PlanEnvelopeV1 } from "@omnitwin/types";
import { PlanStateAnswerSchema, type PlanStateAnswer } from "@omnitwin/types/plan-save";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { generatePlanViewToken, storedToken } from "../services/plan-view-links.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlanAskerName, type PlantedPlan } from "./helpers/plan-readers.js";
import { composeSave, copyOf, nudged, savingBench, type PlantOptions, type SavingBench } from "./helpers/plan-saving.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// A plan that is nobody's: what its load tells the browser that made it.
//
// Whether that browser may take it into an account, and how long after its
// last save the platform removes it. Each is a promise somebody acts on, so
// each is held here to what then happens: the claim is made, with what the
// same caller presented, and the sweep is run, just before and just after the
// hour that was said. Through the whole app, on the migrated database.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan claim tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const HOUR_MS = 3_600_000;
const ROOM = storedPlan("every-service");
/** Another room: a piece is in one plan only. */
const OTHER_ROOM = storedPlan("stack-of-ten");

/** What may stand beside a plan that is nobody's, and what each means: written down by hand. */
interface Beside {
  readonly options?: PlantOptions;
  readonly put: (bench: SavingBench, plan: PlantedPlan) => Promise<unknown>;
  /** The claim's answer to the browser that made it. */
  readonly claim: "taken" | "CONFIGURATION_IN_VENUE_WORK" | "ALREADY_CLAIMED";
  readonly stays: boolean;
}

const anEvent = async ({ db, them }: SavingBench): Promise<string> => {
  const id = randomUUID();
  await db.insert(schema.events).values({ id, venueId: them.venueId, name: "TEST ONLY claimed event" });
  return id;
};
const aLink = (change: Partial<typeof schema.configurationViewTokens.$inferInsert>) => async ({ db }: SavingBench, plan: PlantedPlan): Promise<void> => {
  await db.insert(schema.configurationViewTokens).values({ ...storedToken(generatePlanViewToken()), configurationId: plan.id, expiresAt: new Date(Date.now() + 30 * 24 * HOUR_MS), ...change });
};

const BESIDE: Readonly<Record<string, Beside>> = {
  "nothing": { put: () => Promise.resolve(), claim: "taken", stays: false },
  "a view-only link that works": { put: aLink({}), claim: "taken", stays: true },
  "a view-only link that was stopped": { put: async (bench, plan) => { await aLink({ revokedAt: new Date() })(bench, plan); }, claim: "taken", stays: false },
  "a view-only link whose day is over": { put: async (bench, plan) => { await aLink({ createdAt: new Date(Date.now() - 31 * 24 * HOUR_MS), expiresAt: new Date(Date.now() - 1_000) })(bench, plan); }, claim: "taken", stays: false },
  "an enquiry sent with it": {
    put: ({ db, them }, plan) => db.insert(schema.enquiries).values({
      venueId: them.venueId, spaceId: them.hallId, configurationId: plan.id, userId: null, state: "submitted", name: "Guest", email: "guest@claim.invalid",
    }),
    claim: "taken", stays: true,
  },
  "an event the venue linked it to": {
    put: async (bench, plan) => bench.db.insert(schema.eventConfigurationLinks).values({ eventId: await anEvent(bench), configurationId: plan.id, linkType: "source_configuration" }),
    claim: "CONFIGURATION_IN_VENUE_WORK", stays: true,
  },
  "a pack the venue compiled from it": {
    put: async ({ db }, plan) => {
      const snapshotId = randomUUID();
      await db.insert(schema.configurationSheetSnapshots).values({ id: snapshotId, configurationId: plan.id, version: 1, payload: {}, sourceHash: "a".repeat(64) });
      await db.insert(schema.handoffPacks).values({ configId: plan.id, snapshotId, snapshotHash: "a".repeat(64), sourceLabel: "TEST ONLY", summary: "TEST ONLY pack" });
    },
    claim: "CONFIGURATION_IN_VENUE_WORK", stays: true,
  },
  "a proposal the venue put it in": {
    put: ({ db, them }, plan) => db.insert(schema.proposals).values({ venueId: them.venueId, title: "TEST ONLY proposal", configurationId: plan.id }),
    claim: "CONFIGURATION_IN_VENUE_WORK", stays: true,
  },
  "somebody's account": {
    options: { preview: false }, put: ({ db, them }, plan) => db.update(schema.configurations).set({ userId: them.readers.owner.id }).where(eq(schema.configurations.id, plan.id)),
    claim: "ALREADY_CLAIMED", stays: true,
  },
};

describe.skipIf(target === undefined)("a plan that is nobody's, and what the browser that made it is told, on the migrated database", { timeout: 120_000 }, () => {
  let bench: SavingBench;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_claim");
  }, 180_000);
  beforeEach(() => { bench.nextHour(); });
  afterAll(async () => { await bench?.close(); });

  const headers = (asker: PlanAskerName, plan: PlantedPlan): Record<string, string> => bench.them.headersFor(PLAN_ASKERS[asker], plan);
  const load = async (asker: PlanAskerName, plan: PlantedPlan): Promise<PlanEnvelopeV1 | null> => {
    const answer = await bench.server.inject({ method: "GET", url: `/plans/${plan.id}`, headers: headers(asker, plan) });
    if (answer.statusCode !== 200) return null;
    const read = readPlanLoadResponse(answer.json());
    if (read.kind !== "whole") throw new Error("A document this version cannot read");
    return read.envelope;
  };
  const stateOf = async (asker: PlanAskerName, plan: PlantedPlan): Promise<PlanStateAnswer["data"] | null> => {
    const answer = await bench.server.inject({ method: "GET", url: `/plans/${plan.id}/state`, headers: headers(asker, plan) });
    return answer.statusCode === 200 ? PlanStateAnswerSchema.parse(answer.json()).data : null;
  };
  const claims = async (plan: PlantedPlan, secret: string): Promise<string> => {
    const answer = await bench.server.inject({
      method: "POST", url: `/configurations/${plan.id}/claim`, headers: headers("its maker, signed in", plan), payload: { claimSecret: secret },
    });
    return answer.statusCode === 200 ? "taken" : answer.json<{ code: string }>().code;
  };
  const standing = async (plan: PlantedPlan): Promise<boolean> =>
    (await bench.pool.query("SELECT 1 FROM configurations WHERE id = $1", [plan.id])).rowCount === 1;
  /** One planted either way it can be kept: as rows, or as one document that whoever has it has saved since. */
  const planted = async (kept: "a document" | "rows", options: PlantOptions = {}, room = ROOM): Promise<PlantedPlan> => {
    if (kept === "rows") return bench.plantRows({ preview: true, ...options });
    const plan = await bench.plant(room, { preview: true, ...options });
    const as = headers(options.preview === false ? "the venue's staff" : "its maker", plan);
    const copy = copyOf(await bench.open(plan.id, as));
    expect((await bench.send(plan.id, composeSave(copy, nudged(copy.document)), as)).statusCode).toBe(200);
    return plan;
  };
  /** An enquiry holds on to its plan, which could not be removed after the case: it goes first, however the case ended. */
  const withoutTheirEnquiries = async (work: (plans: PlantedPlan[]) => Promise<void>): Promise<void> => {
    const plans: PlantedPlan[] = [];
    try {
      await work(plans);
    } finally {
      await bench.db.delete(schema.enquiries).where(inArray(schema.enquiries.configurationId, plans.map(({ id }) => id)));
    }
  };

  describe.each(["a document", "rows"] as const)("kept as %s", (kept) => {
    it.each(Object.entries(BESIDE))("beside %s: the load says what the claim then answers, and whether it stays as the sweep then does", async (_what, { options, put, claim, stays }) => {
      await bench.whileOpen(() => withoutTheirEnquiries(async (plans) => {
        const plan = await planted(kept, options);
        plans.push(plan);
        await put(bench, plan);
        const isNobodys = options?.preview !== false;
        // Signed out too: it says what the browser may do. Of a plan that has an owner nobody signed out is told a thing.
        const [out, signedIn, byLink, staff] = [await load("its maker", plan), await load("its maker, signed in", plan), await load("a link", plan), await load("the venue's staff", plan)];
        const hours = stays ? null : 72;
        if (isNobodys) {
          for (const [who, told] of Object.entries({ out, signedIn })) {
            expect(told?.access.as, who).toBe("maker");
            expect({ claim: told?.access.can.claim, hours: told?.plan.removedAfterHours }, who).toEqual({ claim: claim === "taken", hours });
          }
          // Whoever has it only by its link did not make it, and neither did the venue's staff; how long it stays is the same for all.
          expect([byLink?.access.can.claim, byLink?.plan.removedAfterHours, staff?.access.can.claim, staff?.plan.removedAfterHours]).toEqual([false, hours, false, hours]);
          expect([await stateOf("its maker", plan), await stateOf("its maker, signed in", plan), await stateOf("a link", plan), await stateOf("the venue's staff", plan)].map((state) => [state?.canClaim, state?.removedAfterHours]))
            .toEqual([[claim === "taken", hours], [claim === "taken", hours], [false, hours], [false, hours]]);
        } else {
          const owner = await load("the owner", plan);
          expect([out, signedIn, owner?.access.can.claim, owner?.plan.removedAfterHours, (await stateOf("the owner", plan))?.removedAfterHours, (await stateOf("the owner", plan))?.canClaim]).toEqual([null, null, false, null, null, false]);
        }

        // The sweep, on the clock of the last save as the answer gives it.
        const savedAt = Date.parse((await load(isNobodys ? "its maker" : "the owner", plan))?.plan.savedAt ?? "");
        await cleanupPreviewConfigurations(bench.db as never, new Date(savedAt + 72 * HOUR_MS));
        expect(await standing(plan)).toBe(true);
        expect(await claims(plan, "not-the-secret-this-plan-was-given")).toBe(isNobodys ? "NOT_PLAN_CREATOR" : "ALREADY_CLAIMED");
        const copy = await planted(kept, options, OTHER_ROOM);
        plans.push(copy);
        await put(bench, copy);
        const copySavedAt = Date.parse((await load(isNobodys ? "its maker" : "the owner", copy))?.plan.savedAt ?? "");

        expect(await claims(plan, plan.secret)).toBe(claim);
        await cleanupPreviewConfigurations(bench.db as never, new Date(Math.max(savedAt, copySavedAt) + 72 * HOUR_MS + 1));
        // What was taken into an account stays, whatever stood beside it; what was not goes as it was said.
        expect([await standing(plan), await standing(copy)]).toEqual([true, stays]);
      }));
    });

    it("once taken, the same browser is told that it is theirs, and nothing of a removal; signed out it opens for nobody", async () => {
      await bench.whileOpen(async () => {
        const plan = await planted(kept);
        expect(await claims(plan, plan.secret)).toBe("taken");
        const theirs = await load("its maker, signed in", plan);
        expect({ as: theirs?.access.as, claim: theirs?.access.can.claim, share: theirs?.access.can.share, hours: theirs?.plan.removedAfterHours, class: theirs?.plan.class })
          .toEqual({ as: "owner", claim: false, share: true, hours: null, class: "owned" });
        expect((await stateOf("its maker, signed in", plan))?.canClaim).toBe(false);
        expect(await load("its maker", plan)).toBeNull();
        expect(await load("a link", plan)).toBeNull();
        // An answer that was lost is asked for again: the plan is theirs already, and the load is what says whose it is.
        expect(await claims(plan, plan.secret)).toBe("ALREADY_CLAIMED");
      });
    });
  });

  it("a member of the venue's staff who made a plan signed out reads it as the venue's, and may still take it", async () => {
    await bench.whileOpen(async () => {
      const plan = await planted("a document");
      const both = { ...headers("the venue's staff", plan), ...headers("its maker", plan) };
      const answer = await bench.server.inject({ method: "GET", url: `/plans/${plan.id}`, headers: both });
      const { access } = answer.json<{ data: PlanEnvelopeV1 }>().data;
      expect([access.as, access.can.claim]).toEqual(["venue", true]);
      expect((await bench.server.inject({ method: "POST", url: `/configurations/${plan.id}/claim`, headers: headers("the venue's staff", plan), payload: { claimSecret: plan.secret } })).statusCode).toBe(200);
      expect((await load("the venue's staff", plan))?.access.can.claim).toBe(false);
    });
  });
});
