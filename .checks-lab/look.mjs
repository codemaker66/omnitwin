// Writes two browser specs for this look alone, on the made-up evening and the made-up comparison of the repository's own tests.
import { readFileSync, writeFileSync } from "node:fs";
const E2E = "packages/web/e2e/";
const text = readFileSync(`${E2E}mission-control.spec.ts`, "utf8").replaceAll("\r\n", "\n");
const at = text.indexOf('test.describe("Mission Control"');
if (at < 0) throw new Error("the spec's first group is not found");
writeFileSync(`${E2E}zz-look-passes.spec.ts`, `${text.slice(0, at)}
const OUT = process.env["LAB_OUT"] ?? "test-results";
const SIZES = [["phone", 390, 844], ["small-phone", 320, 568], ["desktop", 1440, 900]] as const;
const FLORIST = uuid(701);
const BAND = uuid(702);
const KERRY = { name: "Kerry Mackay", phone: "0141 496 0100" };
const LIVE_UNTIL = "2099-12-12T23:00:00.000Z";
const summary = (id: string, title: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id, title, supplierId: id, supplierName: title, contactName: "Sam", contactEmail: null, contactPhone: null, status: "issued", live: true,
  createdAt: NOW, issuedAt: NOW, expiresAt: LIVE_UNTIL, expiryAssumed: false, revokedAt: null, builtFromCompiledAt: NOW, planChangedAt: null,
  madeBy: KERRY, items: [{ title: "Table centrepieces", arrivalWindow: "07:00-08:00" }],
  link: { tokenPrefix: "abcdefgh", createdAt: NOW, expiresAt: LIVE_UNTIL, revokedAt: null, lastViewedAt: null }, openedAt: null, acknowledgements: [], ...over,
});
const packOf = (id: string, title: string, status: string): Record<string, unknown> => ({
  id, venueId: VENUE, handoffPackId: PACK, eventId: EVENT, supplierId: id, title, contactName: "Ali", contactEmail: null, contactPhone: null, status,
  sourceSnapshotHash: "a".repeat(64), sourceDigest: "b".repeat(64), sourceLabel: "Approved snapshot v1", safeStatus: "supplier_safe_operations_handoff",
  createdBy: null, issuedAt: status === "draft" ? null : NOW, acknowledgedAt: null, expiresAt: LIVE_UNTIL, revokedAt: status === "revoked" ? NOW : null, createdAt: NOW, updatedAt: NOW,
});
for (const [name, width, height] of SIZES) {
  test(\`look: a supplier's pass is withdrawn on purpose, \${name}\`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    await openEvening(page);
    const passes = [summary(FLORIST, "Bloom & Co"), summary(BAND, "The Ceilidh Collective of Glasgow and the West", { status: "draft", live: false, issuedAt: null, link: null })];
    const presses: string[] = [];
    let answer: "lost" | "ok" = "lost";
    await page.route(\`\${API}/supplier-coordination/events/\${EVENT}/passes\`, (route) => { void route.fulfill({ json: { data: {
      eventId: EVENT, venueName: "Trades Hall Glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH", venueTimeZone: "Europe/London",
      eventStartsAt: "2099-12-05T13:00:00.000Z", eventLastMomentAt: "2099-12-05T23:00:00.000Z", rooms: ["Grand Hall"], defaultExpiresAt: LIVE_UNTIL,
      latestExpiresAt: "2100-01-04T23:00:00.000Z", canIssue: true, handoff: { id: PACK, compiledAt: NOW }, issuer: KERRY,
      scope: [{ instructionId: uuid(711), supplierId: uuid(703), category: "music", title: "Band load-in", detail: "Use the service lift.", arrivalWindow: null }],
      suppliers: [{ id: uuid(703), name: "Harbour Lights", category: "lighting", contactName: null, email: null, phone: null }], passes,
    } } }); });
    await page.route(\`\${API}/supplier-coordination/packs/*/revoke\`, async (route) => {
      const id = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
      presses.push(id);
      await new Promise((done) => { setTimeout(done, 1500); });
      if (answer === "lost") { await route.abort("connectionreset"); return; }
      const index = passes.findIndex((entry) => entry["id"] === id);
      const was = passes[index];
      if (was !== undefined) passes[index] = { ...was, status: "revoked", revokedAt: NOW, live: false };
      await route.fulfill({ json: { data: packOf(id, String(was?.["title"]), "revoked") } });
    });
    await page.route(\`\${API}/supplier-coordination/packs\`, (route) => { void route.fulfill({ status: 201, json: { data: { pack: packOf(uuid(720), "Harbour Lights", "draft"), items: [], shareTokens: [], acknowledgements: [] } } }); });
    await page.route(\`\${API}/supplier-coordination/packs/*/share-token\`, (route) => { void route.fulfill({ status: 201, json: { data: {
      token: "t".repeat(43), shareUrl: \`/supplier-share/\${"t".repeat(43)}\`, tokenPrefix: "tttttttt", pack: packOf(uuid(720), "Harbour Lights", "issued") } } }); });
    await page.reload();

    const section = page.locator("section.supplier-passes");
    const heading = section.getByRole("heading", { name: "Supplier passes" });
    const row = section.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Bloom & Co" }) });
    const rowButton = row.getByRole("button", { name: "Withdraw Bloom & Co's pass" });
    const question = section.getByRole("group");
    await expect(rowButton).toBeVisible({ timeout: 30_000 });
    const shot = async (step: string): Promise<void> => {
      await section.screenshot({ path: \`\${OUT}/passes-\${name}-\${step}.png\` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    };

    // One press asks, and sends nothing. Keep closes it and gives the focus back.
    await rowButton.focus();
    await page.keyboard.press("Enter");
    await expect(question).toContainText("Withdraw Bloom & Co's pass? Their link stops opening at once");
    for (const button of await question.getByRole("button").all()) {
      const box = await button.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await shot("1-question");
    expect(await unreadableText(page, "section.supplier-passes", \`the passes, \${name}\`)).toEqual([]);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(rowButton).toBeFocused();
    await rowButton.click();
    await question.getByRole("button", { name: "Keep" }).click();
    await expect(question).toHaveCount(0);
    await expect(rowButton).toBeFocused();
    expect(presses).toEqual([]);

    // The connection drops: the board says that it cannot tell, beside the pass.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(question.getByRole("button", { name: "Withdraw" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(question.getByRole("button", { name: "Withdrawing…" })).toBeVisible();
    await shot("2-on-its-way");
    await expect(row.getByRole("alert")).toContainText("No answer came, so this page cannot tell whether the pass was withdrawn.");
    await expect(heading).toBeFocused();
    await shot("3-nobody-can-tell");

    // Asked again, it goes through, and the row moves with its own words.
    answer = "ok";
    await rowButton.click();
    await question.getByRole("button", { name: "Withdraw" }).click();
    await expect(section.getByRole("heading", { name: "No longer open" })).toBeVisible();
    await expect(section.getByRole("alert")).toHaveCount(0);
    await expect(heading).toBeFocused();
    await shot("4-withdrawn");
    expect(presses).toEqual([FLORIST, FLORIST]);

    // A pass that never had a link is asked about, and withdrawn, in words that are true of it.
    await section.getByRole("button", { name: /^Withdraw The Ceilidh/u }).click();
    await expect(question).toContainText("No link was made for it, so nobody can open it.");
    await shot("5-no-link");
    await question.getByRole("button", { name: "Withdraw" }).click();
    await expect(section.getByRole("status")).toContainText("pass withdrawn. No link to it opens.");
    await shot("6-no-link-withdrawn");

    // A pass whose part has no arrival time: said before it is made, and over its message.
    await section.getByRole("button", { name: "Issue pass" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator("label", { hasText: /^\\s*Supplier/u }).locator("select").selectOption({ label: "Harbour Lights" });
    await expect(dialog.getByText(/no arrival time is written on it/u)).toBeVisible();
    await page.screenshot({ path: \`\${OUT}/passes-\${name}-7-sheet.png\` });
    await dialog.getByRole("button", { name: "Make the pass" }).click();
    await expect(page.getByText(/^Copy the message and send it/u)).toHaveText("Copy the message and send it by text, WhatsApp or email. It carries the day, the address and who to ask for, so it still helps with no signal. No arrival time is written on these parts, so the message gives none: tell them when to arrive.");
    await page.screenshot({ path: \`\${OUT}/passes-\${name}-8-message.png\` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });
}
`);

const unit = readFileSync("packages/web/src/__tests__/EventArchitectPage.own-address.test.tsx", "utf8").replaceAll("\r\n", "\n");
const from = unit.indexOf('const VENUE_ID = "');
const to = unit.indexOf("/** The browser around the page");
if (from < 0 || to < from) throw new Error("the made-up comparison is not found");
writeFileSync(`${E2E}zz-look-architect.spec.ts`, `import { expect, test, type Page, type Route } from "@playwright/test";
import { runEventArchitect, type EventArchitectRequest, type PersistedEventArchitectRun } from "@omnitwin/types";
import { unreadableText } from "./support/readability.js";
${unit.slice(from, to)}
const API = "http://localhost:3001";
const OUT = process.env["LAB_OUT"] ?? "test-results";
const SIZES = [["phone", 390, 844], ["small-phone", 320, 568], ["desktop", 1440, 900]] as const;
const LONG = "The Incorporation of Hammermen of Glasgow and the Trades House of Glasgow invite their members, their guests and their friends to the anniversary dinner, with music and dancing, in the Grand Hall at one".padEnd(200, "!").slice(0, 200);
type Answer = "lost" | "taken" | "ok";

async function open(page: Page, width: number, height: number): Promise<{ readonly answers: Answer[]; readonly choose: (n: number) => void; readonly sent: unknown[]; readonly address: string; readonly names: readonly string[] }> {
  const first = persistedRun({ ...BASE_REQUEST, brief: { ...BASE_REQUEST.brief, eventName: LONG } });
  const answers: Answer[] = [];
  const sent: unknown[] = [];
  let chosen: number | null = null;
  const read = (): PersistedEventArchitectRun => {
    const candidate = chosen === null ? undefined : first.run.candidates[chosen];
    return candidate === undefined ? first : {
      ...first, selectedCandidateId: candidate.candidateId, selectedConfigurationId: candidate.snapshot.configurationId,
      selectedSnapshotDigest: candidate.snapshotDigest, selectedProofDigest: candidate.validation.proofDigest,
    };
  };
  await page.setViewportSize({ width, height });
  await page.addInitScript((venueId) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "44444444-4444-4444-8444-444444444444", email: "manager@e2e.test", role: "manager", venueId, name: "E2E Manager" }, writable: false,
    });
  }, VENUE_ID);
  const json = (route: Route, data: unknown, status = 200): void => { void route.fulfill({ status, json: { data } }); };
  await page.route(\`\${API}/**\`, (route) => { void route.fulfill({ status: 404, json: { error: "Not in this fixture", code: "NOT_FOUND" } }); });
  await page.route(\`\${API}/notifications**\`, (route) => { json(route, new URL(route.request().url()).pathname.endsWith("unread-count") ? { unread: 0 } : []); });
  await page.route(\`\${API}/venues\`, (route) => { json(route, [{ ...VENUE, spaces: [], timezone: "Europe/London" }]); });
  await page.route(\`\${API}/venues/\${VENUE_ID}\`, (route) => { json(route, { ...VENUE, spaces: [], timezone: "Europe/London" }); });
  await page.route(\`\${API}/event-architect/runs/\${first.run.runId}\`, (route) => { json(route, read()); });
  await page.route(\`\${API}/event-architect/candidates/*/select\`, async (route) => {
    const answer = answers.shift() ?? "ok";
    await new Promise((done) => { setTimeout(done, 700); });
    if (answer === "lost") { await route.abort("connectionreset"); return; }
    if (answer === "taken") { await route.fulfill({ status: 409, json: { error: "A different candidate has already been selected for this run", code: "CANDIDATE_SELECTION_CONFLICT" } }); return; }
    await route.fulfill({ status: 500, json: { error: "not asked for in this look", code: "INTERNAL_ERROR" } });
  });
  await page.route(\`\${API}/event-architect/candidates/*/ops-review\`, (route) => {
    const candidateId = new URL(route.request().url()).pathname.split("/").at(-2);
    if (route.request().method() === "POST") {
      sent.push(route.request().postDataJSON());
      void route.fulfill({ status: 400, json: { error: "Observed at of the reviewed route model is later than now. Check that time and this device's clock", code: "EVIDENCE_OBSERVED_LATER", details: { kind: "reviewed_route_model" } } });
      return;
    }
    json(route, { candidateId, status: "open", blockingForOpsCompilation: true, requiredData: ["surveyed_door_positions", "reviewed_route_model", "venue_operations_signoff"], activeArtifact: null, history: [] });
  });
  const address = \`/event-architect/runs/\${first.run.runId}\`;
  await page.goto(address);
  await expect(page.getByRole("button", { name: "Select Balanced" })).toBeVisible({ timeout: 30_000 });
  return { answers, choose: (n) => { chosen = n; }, sent, address, names: first.run.candidates.map(({ snapshot }) => snapshot.layoutName) };
}

for (const [name, width, height] of SIZES) {
  test.describe(name, () => {
    // Somebody in New York, at the venue's page.
    test.use({ timezoneId: "America/New_York" });
    test(\`look: a choice that says what became of it, and the venue's clock, \${name}\`, async ({ page }) => {
      test.setTimeout(180_000);
      const set = await open(page, width, height);
      expect(set.names.every((layout) => layout.length <= 200)).toBe(true);
      const narrow = async (): Promise<void> => { expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1); };
      await page.screenshot({ path: \`\${OUT}/architect-\${name}-1-three.png\`, fullPage: true });
      await narrow();

      // The answer is lost: nobody can tell, and the buttons are free again.
      set.answers.push("lost");
      await page.getByRole("button", { name: "Select Balanced" }).click();
      const alert = page.locator(".event-architect-selection-error");
      await expect(alert).toHaveText(/No answer came, so this page cannot tell whether the layout was chosen/u);
      await expect(page.getByRole("button", { name: "Select Balanced" })).toBeEnabled();
      await alert.scrollIntoViewIfNeeded();
      await page.screenshot({ path: \`\${OUT}/architect-\${name}-2-lost.png\` });
      await narrow();

      // Pressed again, a colleague was first: the page shows which.
      set.answers.push("taken");
      set.choose(0);
      await page.getByRole("button", { name: "Select Balanced" }).click();
      await expect(alert).toHaveText(/Another layout of this comparison was chosen first/u);
      await expect(page.getByRole("button", { name: "Comfort first selected" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Select Balanced" })).toBeDisabled();
      await expect(page.getByRole("link", { name: /Open in planner/u })).toBeVisible();
      await alert.scrollIntoViewIfNeeded();
      await page.screenshot({ path: \`\${OUT}/architect-\${name}-3-first.png\` });
      await narrow();

      // The sign-off keeps the venue's clock on a computer that keeps New York's.
      await expect(page.getByRole("heading", { name: "Ops review evidence" })).toBeVisible();
      await expect(page.getByText("Times here are UK time, by the venue's clock.")).toBeVisible();
      const here = await page.evaluate(() => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "short" }).format(new Date()).replace(" ", "T"));
      const shown = await page.getByLabel("Observed at").first().inputValue();
      expect(Math.abs(Date.parse(\`\${here}:00Z\`) - Date.parse(\`\${shown}:00Z\`))).toBeLessThanOrEqual(3 * 60_000);
      const panel = page.locator("section, article, div").filter({ has: page.getByRole("heading", { name: "Ops review evidence" }) }).last();
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: \`\${OUT}/architect-\${name}-4-signoff.png\`, fullPage: true });
      const note = page.getByLabel("Review note");
      await note.fill("Doors measured and the route walked.");
      for (const field of await page.getByLabel("Source label").all()) await field.fill("Survey of 2 December");
      for (const field of await page.getByLabel("Source reference").all()) await field.fill("Survey folder, sheet 4");
      for (const field of await page.getByLabel("SHA-256 content digest").all()) await field.fill("a".repeat(64));
      await page.getByRole("button", { name: "Record review" }).click();
      await expect(page.locator(".event-architect-ops-error")).toHaveText(/Reviewed route model: Observed at is later than now/u);
      await expect(page.getByLabel("Observed at").nth(1)).toBeFocused();
      const observed = (set.sent[0] as { readonly witnesses: readonly { readonly observedAt: string }[] }).witnesses[0]?.observedAt ?? "";
      expect(Math.abs(Date.now() - Date.parse(observed))).toBeLessThanOrEqual(4 * 60_000);
      await page.screenshot({ path: \`\${OUT}/architect-\${name}-5-later.png\` });
      await narrow();
      expect(await unreadableText(page, ".event-architect-ops-form", \`the sign-off, \${name}\`)).toEqual([]);
    });
  });
}
`);
