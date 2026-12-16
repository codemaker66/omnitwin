
// ---------------------------------------------------------------------------
// Lab only, appended to this file for one step: stills of archiving an
// accepted proposal without the signature, for the owner to read the words.
// ---------------------------------------------------------------------------

const LOOK_STILLS = `${process.env["LAB_OUT"] ?? "test-results"}/stills`;
const LOOK_FIRST = "00000000-0000-4000-8000-00000000c001";
const LOOK_SECOND = "00000000-0000-4000-8000-00000000c002";
const LOOK_TERMS = "1. A deposit of 20% of the hire fee secures the date.\n2. Cancellation within 90 days forfeits the deposit.";

test.describe("a look for the owner: archiving without the signature", () => {
  for (const [label, width, height] of [["laptop", 1440, 900], ["phone", 390, 844]] as const) {
    test(`stills at the ${label} width`, async ({ page }) => {
      const emulator = await openDesk(page, width, height, { accepted: true });
      await page.emulateMedia({ reducedMotion: "reduce" });
      let prepared = 1;
      let press = 0;
      const versionOf = (n: number, email: string): Record<string, unknown> => ({
        id: n === 1 ? LOOK_FIRST : LOOK_SECOND, version: n, proposalVersion: 1, documentHash: String(n).repeat(64),
        createdAt: "2026-10-04T10:00:00.000Z", createdByLabel: null, signature: null,
        document: {
          schemaVersion: "venviewer.contract.v1", contractVersion: n, preparedAt: "2026-10-04T10:00:00.000Z",
          venue: { name: "Trades Hall Glasgow", address: "85 Glassford Street" }, client: { name: "The client", email },
          proposal: { title: "Autumn gala proposal", version: 1, versionHash: "b".repeat(64) },
          event: { eventDate: "2026-12-05", guestCount: 180, occasion: "gala", roomName: "Grand Hall", roomSlug: "grand-hall" },
          quote: null, terms: n === 1 ? LOOK_TERMS : `${LOOK_TERMS}\n3. Music ends at midnight.`,
        },
      });
      // The contract as the route holds it: version 1, then version 2 once a colleague prepares it.
      await page.route(`${API}/proposals/${GALA}/contract`, async (route) => {
        const email = await page.evaluate(() => (window as unknown as { __OMNITWIN_SEED_USER__: { email: string } }).__OMNITWIN_SEED_USER__.email);
        const versions = prepared === 2 ? [versionOf(2, email), versionOf(1, email)] : [versionOf(1, email)];
        await route.fulfill({ json: { data: { acceptedVersion: 1, clientEmail: email, versions } } });
      });
      // The transition route as the change has it: refused for the signature, refused again for a version
      // prepared meanwhile, then archived with the record.
      await page.route(`${API}/proposals/${GALA}/transition`, async (route) => {
        press += 1;
        const refuse = (id: string, n: number) => route.fulfill({ status: 409, json: {
          error: "A deposit or a contract signature is still due on this accepted proposal.", code: "DEPOSIT_OR_SIGNATURE_DUE",
          details: { deposit: null, contract: "unsigned", contractVersionId: id, contractVersion: n },
        } });
        if (press === 1) { await refuse(LOOK_FIRST, 1); return; }
        if (press === 2) { prepared = 2; await refuse(LOOK_SECOND, 2); return; }
        const current = emulator.proposals.get(GALA);
        if (current === undefined) { await route.fulfill({ status: 404, json: { error: "Not found" } }); return; }
        const archived = { ...current, status: "archived", updatedAt: NOW.toISOString() };
        emulator.proposals.set(GALA, archived);
        emulator.history.set(GALA, [{
          id: "00000000-0000-4000-8000-00000000d0aa", proposalId: GALA, fromStatus: "accepted", toStatus: "archived",
          changedBy: STAFF_ID, changedByName: "Desk colleague", note: "Archived with contract version 2 unsigned.", createdAt: NOW.toISOString(),
        }]);
        await route.fulfill({ json: { data: archived } });
      });

      await page.goto(`/dashboard?view=proposals&proposal=${GALA}`);
      const panel = page.getByRole("region", { name: "Autumn gala proposal" });
      await expect(panel.getByTestId("contract-panel")).toBeVisible();
      await panel.getByTestId("archive-button").click();
      const why = panel.getByTestId("archive-due");
      await expect(why).toHaveText("Not archived until the client signs the contract.");
      const anyway = panel.getByTestId("archive-unsigned");
      await expect(anyway).toHaveText("Archive without the signature");
      await why.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${LOOK_STILLS}/a-refusal-${label}.png` });

      await anyway.click();
      await expect(panel.getByTestId("contract-prepared-since")).toHaveText("Contract version 2 was prepared meanwhile.");
      await expect(anyway).toHaveText("Archive without the signature");
      await why.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${LOOK_STILLS}/b-prepared-meanwhile-${label}.png` });

      await anyway.click();
      await expect(panel.getByText("Archived", { exact: true }).first()).toBeVisible();
      const line = panel.getByText("Desk colleague archived it with contract version 2 unsigned.");
      await expect(line).toBeVisible();
      await line.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${LOOK_STILLS}/c-history-${label}.png` });
    });
  }
});
