import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  documentPlansMadeIn, migrationThatAdmitsDocumentPlans, planDocumentFindings, planTree, type PlanTree,
} from "./helpers/plan-writers.inventory.js";

// ---------------------------------------------------------------------------
// What may make or change a plan kept as one document (T-926; docs/
// engineering/studio-bridge.md, I1 and 8).
//
// One file makes such a plan, its first document and its format, and one
// writer stores its saves, each in one transaction. The writer is also the one
// place where a plan kept as rows becomes one, at its first save. Two others
// touch what they made: an erasure rewords a stored document, and the nightly
// work deletes save records that have passed their day (helpers/
// plan-writers.inventory.ts holds the list).
// ---------------------------------------------------------------------------

const TREE = planTree(resolve(import.meta.dirname, ".."), resolve("drizzle"));

const check = (formats: string): string => `ALTER TABLE "configurations" ADD CONSTRAINT "configurations_plan_format_check" CHECK ("plan_format" ${formats});`;
const DROP = 'ALTER TABLE "configurations" DROP CONSTRAINT "configurations_plan_format_check";';
const CLOSED = { "0115_plan_documents": `ALTER TABLE "configurations" ADD COLUMN "plan_format" integer NOT NULL DEFAULT 1;\n${check("IN (1)")}` };
const ADMITS = { ...CLOSED, "0116_plan_format_two": `${DROP}\n--> statement-breakpoint\n${check("IN (1, 2)")}` };

const imported = 'import { configurations } from "../db/schema.js";\nimport { planDocuments, planDocumentSaves } from "../db/plan-schema.js";\n';
/** A tree of one file, on the first line of whose function `body` stands: line 4. */
const scratch = (body: string, file = "services/scratch.ts", migrations: Readonly<Record<string, string>> = CLOSED): PlanTree => ({
  source: new Map([[file, `${imported}export async function change(tx: Tx): Promise<void> {\n${body}\n}\n`]]), migrations: new Map(Object.entries(migrations)),
});
const migrated = (sql: string): PlanTree => ({ source: new Map(), migrations: new Map(Object.entries({ ...CLOSED, "0116_scratch": sql })) });

describe("the writers of a plan document", () => {
  it("nothing but the document writer makes a stored document, a save record or a document plan", () => {
    expect(planDocumentFindings(TREE)).toEqual([]);
  });

  it("the database admits a document plan, and two files make one: a new plan where plans are made, and a plan kept as rows in the writer of its save", () => {
    expect(migrationThatAdmitsDocumentPlans(TREE.migrations)).toMatch(/_plan_format_two$/u);
    expect(documentPlansMadeIn(TREE).map((place) => place.replace(/:\d+/u, ""))).toEqual([
      "services/plan-document-make.ts insert plan_documents", "services/plan-document-write.ts insert plan_documents",
      "services/plan-document-make.ts sets a plan's format", "services/plan-document-write.ts sets a plan's format",
    ]);
    // Where plans are made, the format is set in the plan's own insert, and in no change of a plan that is there.
    const making = TREE.source.get("services/plan-document-make.ts") ?? "";
    expect(making).toContain("tx.insert(configurations)");
    expect(making).not.toMatch(/\.update\(|\bupdate\b.*\bset\b|onConflictDoUpdate/iu);
  });

  it("whoever makes a plan stores its first document and its format, and does nothing else to one", () => {
    const making = (body: string): string[] => planDocumentFindings(scratch(body, "services/plan-document-make.ts", ADMITS));
    for (const body of ["await tx.insert(planDocuments).values({ configurationId, document });", "await tx.insert(configurations).values({ id, planFormat: 2 });"]) expect(making(body), body).toEqual([]);
    for (const [body, found] of [
      ["await tx.update(planDocuments).set({ document });", "update plan_documents (document)"],
      ["await tx.delete(planDocuments);", "delete plan_documents"],
      ["await tx.insert(planDocumentSaves).values(row);", "insert plan_document_saves"],
      ["await tx.delete(planDocumentSaves);", "delete plan_document_saves"],
    ] as const) expect(making(body), body).toEqual([`services/plan-document-make.ts:4 ${found} is not on the list`]);
  });

  it("a scratch file that does each is found, and what makes a plan is found by both", () => {
    const does: readonly (readonly [string, string])[] = [
      ["await tx.insert(planDocuments).values(row);", "insert plan_documents"],
      ["await tx.insert(planDocumentSaves).values(row).onConflictDoNothing();", "insert plan_document_saves"],
      ["await tx.execute(sql`insert into plan_documents (configuration_id) values (${id})`);", "insert plan_documents"],
      ["await tx.execute(sql`INSERT INTO ${planDocumentSaves} (save_id) VALUES (${id})`);", "insert plan_document_saves"],
      ["await tx.update(configurations).set({ planFormat: 2 });", "sets a plan's format"],
      ["await tx.update(configurations).set({ ...(adopted ? { planFormat } : {}) });", "sets a plan's format"],
      ["await tx.insert(configurations).values([{ name, planFormat: source.planFormat }]);", "sets a plan's format"],
      ["const values = { planFormat: 2 };", "sets a plan's format"],
      ["values.planFormat = 2;", "sets a plan's format"],
      ['values["planFormat"] = 2;', "sets a plan's format, or keeps the column's name as data"],
      ["await tx.execute(sql`update ${configurations} set revision = 2, plan_format = 2 where id = ${id}`);", "sets a plan's format, or keeps the column's name as data"],
      ["await tx.execute(sql`update configurations set ${sql.identifier('plan_format')} = 2`);", "sets a plan's format, or keeps the column's name as data"],
    ];
    for (const [body, found] of does) {
      // A save record makes no plan; a stored document and a format do, whoever writes them.
      const makes = found.includes("plan_document_saves") ? 0 : 1;
      expect(documentPlansMadeIn(scratch(body)), body).toEqual([`services/scratch.ts:4 ${found}`].slice(0, makes));
      expect(documentPlansMadeIn(scratch(body, "services/plan-document-write.ts", ADMITS)), body).toHaveLength(makes);
      expect(planDocumentFindings(scratch(body)), body).toEqual([expect.stringMatching(new RegExp(`^services/scratch\\.ts:4 ${found}`, "u"))]);
      // The writer may do each, and nobody else.
      expect(planDocumentFindings(scratch(body, "services/plan-document-write.ts", ADMITS)), body).toEqual([]);
      expect(planDocumentFindings(scratch(body, "services/scratch.ts", ADMITS)), body).toHaveLength(1);
    }
    // Reading a plan's format, and naming again what was read, sets nothing.
    for (const body of ["const [plan] = await tx.select({ planFormat: configurations.planFormat }).from(configurations);",
      "return { ...plan, planFormat: storedPlanFormat(plan.planFormat) };", "const kept = eq(configurations.planFormat, 1);",
      "const n = sql`select count(*) from configurations where plan_format = 2`;",
      "const [stored] = await tx.select().from(planDocuments).leftJoin(planDocumentSaves, on);"]) {
      expect(documentPlansMadeIn(scratch(body)), body).toEqual([]);
      expect(planDocumentFindings(scratch(body)), body).toEqual([]);
    }
  });

  it("a migration that does each is found, and what makes a plan is found by both", () => {
    for (const [sql, found] of [
      ['INSERT INTO "plan_documents" ("configuration_id") SELECT "id" FROM "configurations";', "insert plan_documents"],
      ['INSERT INTO public.plan_document_saves ("save_id") VALUES (gen_random_uuid());', "insert plan_document_saves"],
      ['UPDATE "configurations" SET "revision" = 2, "plan_format" = 1;', "sets a plan's format"],
      ['ALTER TABLE "configurations" ALTER COLUMN "plan_format" SET DEFAULT 2;', "sets a plan's format"],
      ['INSERT INTO "configurations" ("id", "plan_format") VALUES (gen_random_uuid(), 1);', "sets a plan's format"],
    ] as const) {
      expect(documentPlansMadeIn(migrated(sql)), sql).toEqual(found.includes("plan_document_saves") ? [] : [`0116_scratch ${found}`]);
      expect(planDocumentFindings(migrated(sql)), sql).toEqual([found.startsWith("sets") ? `0116_scratch ${found}` : `0116_scratch (${found}) is not on the list`]);
    }
    const reads = '-- UPDATE "configurations" SET "plan_format" = 2;\nCREATE INDEX "x" ON "configurations" ("plan_format");\nSELECT count(*) FROM "plan_documents";';
    expect([...documentPlansMadeIn(migrated(reads)), ...planDocumentFindings(migrated(reads))]).toEqual([]);
  });

  it("an erasure rewords a stored document and its digest, or the document alone, and does nothing else to it", () => {
    const erasure = (body: string): string[] => planDocumentFindings(scratch(body, "services/people-erasure.ts", ADMITS));
    for (const body of [
      "await tx.update(planDocuments).set({ document, contentDigest }).where(eq(planDocuments.configurationId, id));",
      "await tx.update(planDocuments).set({ document });",
      "await tx.update(planDocuments).set(digest === null ? { document } : { document, contentDigest: digest });",
      "await tx.update(planDocuments).set({ document, ...(digest === null ? {} : { contentDigest: digest }) });",
      "await tx.execute(sql`update ${planDocuments} set document = ${json}::jsonb, content_digest = encode(sha256(a, b), 'hex') where ${planDocuments.configurationId} = ${id}`);",
      "await tx.execute(sql`update plan_documents set document = replace(document::text, ', ', ',')::jsonb where configuration_id = ${id}`);",
    ]) expect(erasure(body), body).toEqual([]);
    const refused = (what: string): string[] => [`services/people-erasure.ts:4 ${what} is not on the list`];
    expect(erasure("await tx.insert(planDocuments).values({ configurationId, document });")).toEqual(refused("insert plan_documents"));
    expect(erasure("await tx.delete(planDocuments);")).toEqual(refused("delete plan_documents"));
    expect(erasure("await tx.update(planDocuments).set({ document, updatedAt: now });")).toEqual(refused("update plan_documents (document, updated_at)"));
    expect(erasure("await tx.execute(sql`update ${planDocuments} set document = ${json}, updated_at = now() where true`);")).toEqual(refused("update plan_documents (document, updated_at)"));
    expect(erasure("await tx.update(planDocuments).set(changes);")).toEqual(refused("update plan_documents"));
    expect(erasure("await tx.update(planDocumentSaves).set({ document });")).toEqual(refused("update plan_document_saves (document)"));
    expect(erasure("await tx.delete(planDocumentSaves);")).toEqual(refused("delete plan_document_saves"));
    // The nightly work deletes save records, and that is all.
    const nightly = (body: string): string[] => planDocumentFindings(scratch(body, "services/plan-verify.ts"));
    expect(nightly("await db.delete(planDocumentSaves).where(old);")).toEqual([]);
    expect(nightly("await db.update(planDocuments).set({ document });")).toEqual(["services/plan-verify.ts:4 update plan_documents (document) is not on the list"]);
    expect(nightly("await db.delete(planDocuments);")).toEqual(["services/plan-verify.ts:4 delete plan_documents is not on the list"]);
    expect(nightly("await db.insert(planDocumentSaves).values(row);")).toEqual(["services/plan-verify.ts:4 insert plan_document_saves is not on the list"]);
  });

  it("the migration that admits document plans is known by the check it leaves", () => {
    const admits = (sql: string): string | undefined => migrationThatAdmitsDocumentPlans(migrated(sql).migrations);
    for (const sql of [`${DROP}\n${check("IN (1, 2)")}`, `${DROP}\n${check("= 2")}`, `${DROP}\n${check("IN (1, 2)").replace(";", " NOT VALID;")}`, `${DROP}\n${check("> 0")}`, DROP,
      'ALTER TABLE "configurations" DROP CONSTRAINT IF EXISTS configurations_plan_format_check, ADD CONSTRAINT configurations_plan_format_check CHECK (plan_format IN (1, 2));']) {
      expect(admits(sql), sql).toBe("0116_scratch");
    }
    for (const sql of [`${DROP}\n${check("IN (1)")}`, `${DROP}\n${check("= 1")}`, "SELECT 1;", `-- ${DROP}`]) expect(admits(sql), sql).toBeUndefined();
  });
});
