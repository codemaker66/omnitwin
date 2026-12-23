import { link, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { getCanonicalAssetBySlug } from "@omnitwin/types";

const writeVenueInventory = vi.hoisted(() => vi.fn());
vi.mock("../../services/venue-inventory.js", async (original) => ({
  ...await original<typeof import("../../services/venue-inventory.js")>(),
  writeVenueInventory,
}));

const {
  EquipmentIntakeSchema,
  SOURCE_TO_CATALOGUE_SLUG,
  applyStockImport,
  deterministicUuid,
  importStock,
  parseCliOptions,
  planStockImport,
  stockActor,
  writePlan,
} = await import("../import-venue-stock.js");
const { VenueInventoryError } = await import("../../services/venue-inventory.js");
type EquipmentIntake = Awaited<ReturnType<typeof import("../import-venue-stock.js").readIntake>>;

const VENUE = "11111111-1111-4111-8111-111111111111";
const ACTOR = "22222222-2222-4222-8222-222222222222";
const REASON = "initial intake 2026-09-05";

function intake(records: readonly Record<string, unknown>[]): EquipmentIntake {
  return EquipmentIntakeSchema.parse({
    record_kind: "source_intake_not_operational_import",
    received_on: "2026-09-05",
    equipment_records: records,
  });
}

const chiavari = {
  source_record_id: "chiavari-wedding-chair",
  name: "Chiavari wedding chair",
  category: "chair",
  reported_quantity: 200,
  quantity_status: "founder_confirmed",
};

describe("planStockImport", () => {
  it("records a confirmed count against its catalogue identity", () => {
    const plan = planStockImport(intake([chiavari]), { venueId: VENUE, actorUserId: ACTOR, reason: REASON });
    expect(plan.adjustments).toHaveLength(1);
    const [adjustment] = plan.adjustments;
    expect(adjustment?.ownedQuantity).toBe(200);
    expect(adjustment?.assetDefinitionId).toBe(getCanonicalAssetBySlug("chiavari-chair")?.id);
    expect(plan.skipped).toEqual([]);
  });

  // The source reports what is physically there. It establishes nothing about
  // damage or availability, and the 20-damaged/190-reserved figures that
  // circulated in design fixtures are not venue facts.
  it("writes damaged and unavailable as zero and never carries fixture figures across", () => {
    const plan = planStockImport(
      intake([{ ...chiavari, damaged_quantity: 20, reserved_quantity: 190 }]),
      { venueId: VENUE, actorUserId: ACTOR, reason: REASON },
    );
    expect(plan.adjustments[0]?.damagedQuantity).toBe(0);
    expect(plan.adjustments[0]?.unavailableQuantity).toBe(0);
  });

  it("skips a record with no confirmed quantity instead of recording zero", () => {
    const plan = planStockImport(
      intake([{ ...chiavari, reported_quantity: null, quantity_status: "unresolved" }]),
      { venueId: VENUE, actorUserId: ACTOR, reason: REASON },
    );
    expect(plan.adjustments).toEqual([]);
    expect(plan.skipped[0]?.reason).toBe("no_confirmed_quantity");
  });

  it.each(["unresolved", "estimated"])("leaves a number the source calls %s for a person", (status) => {
    const plan = planStockImport(
      intake([{ ...chiavari, quantity_status: status }]),
      { venueId: VENUE, actorUserId: ACTOR, reason: REASON },
    );
    expect(plan.adjustments).toEqual([]);
    expect(plan.skipped[0]).toMatchObject({ reason: "no_confirmed_quantity" });
    expect(plan.skipped[0]?.detail).toContain(`200 with status "${status}"`);
  });

  it("refuses an intake that counts one item twice, naming both records", () => {
    const booster = { ...chiavari, source_record_id: "booster", name: "Booster seat" };
    expect(() => planStockImport(intake([chiavari, booster, { ...chiavari, reported_quantity: 150 }]), { venueId: VENUE, actorUserId: ACTOR, reason: REASON }))
      .toThrow(/Records 1 and 3 are both Chiavari wedding chair/u);
    // A second line is a second count even when it says there is none.
    expect(() => planStockImport(intake([chiavari, { ...chiavari, reported_quantity: null, quantity_status: "unresolved" }]), { venueId: VENUE, actorUserId: ACTOR, reason: REASON }))
      .toThrow(/Records 1 and 2/u);
  });

  // The stock service would refuse these one by one, after the items before them were written.
  it.each([
    ["a storage place of 241 characters", { storage_location: "x".repeat(241) }, REASON, "storageLocation"],
    ["a blank storage place", { storage_location: "   " }, REASON, "storageLocation"],
    ["a reason of 1,001 characters", {}, "x".repeat(1001), "reason"],
  ])("refuses %s before anything is written", (_what, record, reason, field) => {
    expect(() => planStockImport(intake([{ ...chiavari, ...record }]), { venueId: VENUE, actorUserId: ACTOR, reason }))
      .toThrow(new RegExp(`Record 1, Chiavari wedding chair: ${field}:`, "u"));
  });

  it("skips a record with no catalogue identity rather than guessing one", () => {
    const plan = planStockImport(
      intake([{ source_record_id: "booster", name: "Booster seat", category: "booster_seat",
        reported_quantity: 5, quantity_status: "reported" }]),
      { venueId: VENUE, actorUserId: ACTOR, reason: REASON },
    );
    expect(plan.adjustments).toEqual([]);
    expect(plan.skipped[0]?.reason).toBe("no_catalogue_identity");
  });

  it("is deterministic, so a re-run replays instead of doubling the stock", () => {
    const options = { venueId: VENUE, actorUserId: ACTOR, reason: REASON };
    const first = planStockImport(intake([chiavari]), options);
    const second = planStockImport(intake([chiavari]), options);
    expect(first.adjustments[0]?.commandId).toBe(second.adjustments[0]?.commandId);
    // A different stated reason is a different, deliberate import.
    const relabelled = planStockImport(intake([chiavari]), { ...options, reason: "annual recount" });
    expect(relabelled.adjustments[0]?.commandId).not.toBe(first.adjustments[0]?.commandId);
  });

  it("keeps every source record accounted for, recorded or skipped", () => {
    const records = [chiavari,
      { ...chiavari, source_record_id: "booster", name: "Booster seat" },
      { ...chiavari, source_record_id: "linen-white", name: "White table linen", reported_quantity: null }];
    const plan = planStockImport(intake(records), { venueId: VENUE, actorUserId: ACTOR, reason: REASON });
    expect(plan.adjustments.length + plan.skipped.length).toBe(records.length);
    expect(plan.sourceRecordCount).toBe(records.length);
  });
});

describe("SOURCE_TO_CATALOGUE_SLUG", () => {
  it("only names catalogue items that exist", () => {
    for (const [sourceRecordId, slug] of Object.entries(SOURCE_TO_CATALOGUE_SLUG)) {
      expect(getCanonicalAssetBySlug(slug), `${sourceRecordId} -> ${slug}`).toBeDefined();
    }
  });

  it("maps each catalogue item at most once, so no two counts collide", () => {
    const slugs = Object.values(SOURCE_TO_CATALOGUE_SLUG);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});

describe("parseCliOptions", () => {
  const base = ["--source", "intake.json", "--venue", VENUE, "--actor", ACTOR, "--reason", REASON];

  it("defaults to a dry run", () => {
    const options = parseCliOptions(base);
    expect(options.apply).toBe(false);
    expect(options.databaseUrl).toBeNull();
    expect(options.backupBranch).toBeNull();
  });

  it("refuses to apply without a recorded backup branch", () => {
    expect(() => parseCliOptions([...base, "--database-url", "postgres://x/y", "--apply"]))
      .toThrow(/--backup-branch/u);
  });

  it("refuses to apply without a database url", () => {
    expect(() => parseCliOptions([...base, "--apply", "--backup-branch", "br-123"]))
      .toThrow(/--database-url/u);
  });

  it("accepts a fully specified apply", () => {
    const options = parseCliOptions([...base, "--database-url", "postgres://x/y", "--apply", "--backup-branch", "br-123"]);
    expect(options.apply).toBe(true);
    expect(options.backupBranch).toBe("br-123");
  });

  it("requires every identifying argument", () => {
    expect(() => parseCliOptions(["--source", "intake.json"])).toThrow(/--venue is required/u);
  });

  it("refuses a venue or an account that is not named by its id, before any query", () => {
    expect(() => parseCliOptions(["--source", "intake.json", "--venue", "trades-hall", "--actor", ACTOR, "--reason", REASON]))
      .toThrow(/--venue must be an id/u);
    expect(() => parseCliOptions(["--source", "intake.json", "--venue", VENUE, "--actor", "not-a-uuid", "--reason", REASON]))
      .toThrow(/--actor must be an id/u);
  });
});

describe("deterministicUuid", () => {
  it("reproduces the catalogue's own UUID v5 derivation", () => {
    expect(deterministicUuid("round-table-6ft")).toBe("a1ef4d89-7786-5878-bee1-87b3fac28200");
    expect(deterministicUuid("banquet-chair")).toBe("4dfcae64-b6e3-54f8-817f-af041edab935");
  });
});

// Each receipt records the role its author holds (Blake, 29 September 2026:
// a venue's administrators and managers both keep its stock).
describe("stockActor", () => {
  function accounts(rows: readonly { role: string; venueId: string | null }[]) {
    return { select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve(rows) }) }) }) } as never;
  }

  it("records the import as the account's own role", async () => {
    await expect(stockActor(accounts([{ role: "manager", venueId: VENUE }]), ACTOR, VENUE))
      .resolves.toEqual({ userId: ACTOR, role: "manager", venueId: VENUE });
    await expect(stockActor(accounts([{ role: "admin", venueId: VENUE }]), ACTOR, VENUE))
      .resolves.toEqual({ userId: ACTOR, role: "admin", venueId: VENUE });
  });

  // The import records whoever runs it as their account says, never a fixed role.
  it("is what the import records its receipts as", async () => {
    const source = await readFile(resolve("src/scripts/import-venue-stock.ts"), "utf-8");
    expect(source).toContain("const actorNow = (): Promise<InventoryActor> => stockActor(connection.db, options.actorUserId, options.venueId);");
    expect(source).toContain("importStock(connection.db, actorNow, plan,");
    expect(source).not.toMatch(/role: "admin"/u);
  });

  it("refuses anyone who cannot keep this venue's stock, before anything is written", async () => {
    await expect(stockActor(accounts([{ role: "staff", venueId: VENUE }]), ACTOR, VENUE)).rejects.toThrow(/cannot change its stock/u);
    await expect(stockActor(accounts([{ role: "manager", venueId: "33333333-3333-4333-8333-333333333333" }]), ACTOR, VENUE))
      .rejects.toThrow(/cannot change its stock/u);
    await expect(stockActor(accounts([]), ACTOR, VENUE)).rejects.toThrow(/No account/u);
  });
});

describe("writePlan", () => {
  it("keeps the plan beside the intake, and refuses to put it over the intake by any name", async () => {
    const dir = await mkdtemp(join(tmpdir(), "stock-plan-"));
    try {
      const source = join(dir, "intake.json");
      const linked = join(dir, "linked.json");
      const planOut = join(dir, "plan.json");
      const plan = planStockImport(intake([chiavari]), { venueId: VENUE, actorUserId: ACTOR, reason: REASON });
      await writeFile(source, "the intake");
      await link(source, linked);
      for (const name of [source, relative(process.cwd(), source), join(dir, ".", "x", "..", "intake.json"), linked]) {
        await expect(writePlan(source, name, plan, null), name).rejects.toThrow(/is the intake itself/u);
      }
      expect(await readFile(source, "utf8")).toBe("the intake");
      await writePlan(source, planOut, plan, "br-123");
      await writePlan(source, planOut, plan, "br-123");
      expect(JSON.parse(await readFile(planOut, "utf8"))).toMatchObject({ venueId: VENUE, backupBranch: "br-123" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("applyStockImport reporting", () => {
  const chair = getCanonicalAssetBySlug("chiavari-chair");
  const table = getCanonicalAssetBySlug("round-table-6ft");

  function twoItemPlan() {
    return planStockImport(
      intake([
        chiavari,
        { source_record_id: "round-6ft", name: "6 ft round table", category: "table",
          reported_quantity: 19, quantity_status: "reported" },
      ]),
      { venueId: VENUE, actorUserId: ACTOR, reason: REASON },
    );
  }

  function receipt(revision: number, replayed = false) {
    return { data: { stock: { revision }, replayed } };
  }

  const keeper = () => Promise.resolve({ userId: ACTOR, role: "admin", venueId: VENUE } as const);

  it("asks who is importing before every item, and stops at one they may no longer record", async () => {
    writeVenueInventory.mockReset();
    writeVenueInventory.mockResolvedValue(receipt(1));
    const asked = vi.fn(keeper).mockImplementationOnce(keeper).mockRejectedValueOnce(new Error("cannot change its stock"));
    const seen: string[] = [];
    await expect(applyStockImport({} as never, asked, twoItemPlan(), (outcome) => { seen.push(outcome.catalogueSlug); }))
      .rejects.toThrow("cannot change its stock");
    expect(seen).toEqual([chair?.slug]);
    expect(writeVenueInventory).toHaveBeenCalledTimes(1);
  });

  it("reports each receipt as it lands, not once at the end", async () => {
    writeVenueInventory.mockReset();
    writeVenueInventory.mockResolvedValueOnce(receipt(1)).mockResolvedValueOnce(receipt(1));
    const seen: string[] = [];
    const outcomes = await applyStockImport({} as never,
      keeper, twoItemPlan(),
      (outcome) => { seen.push(outcome.catalogueSlug); });
    expect(outcomes).toHaveLength(2);
    expect(seen).toEqual([chair?.slug, table?.slug]);
  });

  // The realistic Friday failure: item two already has a hand-recorded count,
  // so it conflicts. The first receipt is written and must not be lost.
  it("has already reported the earlier receipts when a later item throws", async () => {
    writeVenueInventory.mockReset();
    writeVenueInventory
      .mockResolvedValueOnce(receipt(1))
      .mockRejectedValueOnce(new Error("INVENTORY_REVISION_CONFLICT"));
    const seen: string[] = [];
    await expect(applyStockImport({} as never,
      keeper, twoItemPlan(),
      (outcome) => { seen.push(outcome.catalogueSlug); })).rejects.toThrow(/REVISION_CONFLICT/u);
    expect(seen).toEqual([chair?.slug]);
  });

  it("marks a replayed receipt as a replay rather than a fresh count", async () => {
    writeVenueInventory.mockReset();
    writeVenueInventory.mockResolvedValueOnce(receipt(3, true)).mockResolvedValueOnce(receipt(1));
    const replays: boolean[] = [];
    await applyStockImport({} as never,
      keeper, twoItemPlan(),
      (outcome) => { replays.push(outcome.replayed); });
    expect(replays).toEqual([true, false]);
  });

  // A write and its receipt are one transaction, and an answer that never came
  // says nothing about it: only a refusal, by the account's check or by the
  // stock service itself, says the item under way was not recorded.
  const lost = new Error("Connection terminated unexpectedly");
  const conflict = new VenueInventoryError(409, "INVENTORY_REVISION_CONFLICT", "Inventory has changed");
  const barred = () => Promise.reject(new Error("cannot change its stock"));
  const none = "STOPPED before the first item: no stock was recorded.";
  const one = "STOPPED after 1 of 2 item(s). Those receipts are written and a re-run replays them rather than counting twice.";
  const again = "may have been recorded all the same: run the same command with the same reason, which replays it rather than counting it twice.";
  it.each([
    ["the first write gets no answer", [lost], [keeper], `STOPPED before any item was confirmed. The first ${again}`],
    ["the second write gets no answer", [receipt(1), lost], [keeper, keeper], `${one} The next ${again}`],
    ["the account may not record before the first", [], [barred], none],
    ["the account may no longer record the second", [receipt(1)], [keeper, barred], one],
    ["the stock service refuses the first", [conflict], [keeper], none],
    ["the stock service refuses the second", [receipt(1), conflict], [keeper, keeper], one],
  ])("says what stands, and no more than it knows, when %s", async (_what, answers, checks, words) => {
    writeVenueInventory.mockReset();
    for (const answer of answers) {
      if (answer instanceof Error) writeVenueInventory.mockRejectedValueOnce(answer);
      else writeVenueInventory.mockResolvedValueOnce(answer);
    }
    const remaining = [...checks];
    const said: string[] = [];
    await expect(importStock({} as never, () => (remaining.shift() ?? barred)(), twoItemPlan(), "br-123", (line) => { said.push(line); }))
      .rejects.toThrow();
    expect(said.at(-1)?.trim()).toBe(words);
  });

  it("says each receipt as it lands, and what the whole import recorded", async () => {
    writeVenueInventory.mockReset();
    writeVenueInventory.mockResolvedValueOnce(receipt(3, true)).mockResolvedValueOnce(receipt(1));
    const said: string[] = [];
    await importStock({} as never, keeper, twoItemPlan(), "br-123", (line) => { said.push(line.trim()); });
    expect(said).toEqual([
      `[1/2] recorded ${chair?.slug ?? ""} at revision 3 (replay)`,
      `[2/2] recorded ${table?.slug ?? ""} at revision 1`,
      "Recorded 2 item(s) against backup br-123.",
    ]);
  });
});
