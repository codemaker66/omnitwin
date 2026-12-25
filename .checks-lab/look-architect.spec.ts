import { expect, test, type Page, type Route } from "@playwright/test";
import { runEventArchitect, type EventArchitectRequest, type PersistedEventArchitectRun } from "@omnitwin/types";

// The layout comparison page in a real browser, with made-up answers only.
const API = "http://localhost:3001";
const kept = (name: string): string => `${process.env.LAB_OUT ?? "."}/${name}`;
const VENUE_ID = "22222222-2222-4222-8222-222222222222";
const SPACE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const FLOOR = [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }];
const VENUE = {
  id: VENUE_ID, name: "Made-up Hall", slug: "trades-hall", address: "1 Made-up Street", logoUrl: null, brandColour: null, timezone: "Europe/London",
  spaces: [{ id: SPACE_ID, venueId: VENUE_ID, name: "Grand Hall", slug: "grand-hall", widthM: "21.00", lengthM: "10.50", heightM: "7.00", floorPlanOutline: FLOOR }],
};

function comparison(guestCount: number, last: string): PersistedEventArchitectRun {
  const request: EventArchitectRequest = {
    configurationId: `11111111-1111-4111-8111-11111111111${last}`, createdBy: USER_ID,
    configurationUpdatedAt: "2026-07-10T09:00:00.000Z", snapshotCreatedAt: "2026-07-10T09:05:00.000Z",
    brief: {
      eventName: "Made-up Dinner", eventType: "dinner", guestCount, layoutStyle: "dinner-rounds", budgetLimitMinor: null, preferredDate: null,
      startTime: null, endTime: null, serviceModel: "plated", accessibilityRequirements: [], planningPrompt: null,
    },
    room: {
      venueId: VENUE_ID, venueSlug: "trades-hall", spaceId: SPACE_ID, spaceSlug: "grand-hall", spaceName: "Grand Hall", floorPlanOutline: FLOOR,
      floorPlanOutlineDigest: null, spaceDimensions: { width: 21, length: 10.5, height: 7 }, roomGeometrySource: "space_floor_plan_outline",
      runtimeVenueManifestDigest: null, runtimePackageId: null,
    },
    policyBundle: {
      policyBundleId: "made-up-draft-v0", policyBundleDigest: null, policyBundleVersion: "0.0.0", effectiveFrom: null, effectiveTo: null,
      jurisdiction: "Made-up planning draft", venueRuleSet: "made-up-draft", humanReviewRequiredFor: ["egress_planning", "accessibility_planning"],
    },
    tolerancePolicy: {
      positionPrecisionM: 0.001, rotationPrecisionRad: 0.00001, scalePrecision: 0.001, floorContainmentToleranceM: 0.01, clearanceToleranceM: 0.01, currencyPrecisionMinorUnit: 1,
    },
    validatorPolicy: { minPrimaryFurnitureClearanceM: 0.6, clearanceWarningMarginM: 0.1 },
    pricingCatalogue: {
      priceBookRef: "made-up-price-book:v1", priceBookDigest: null, currency: "GBP", roomHireMinor: 100_000, perGuestMinor: 1_000,
      perAssetMinor: { "a1ef4d89-7786-5878-bee1-87b3fac28200": 1_000, "4dfcae64-b6e3-54f8-817f-af041edab935": 100 },
    },
  };
  return {
    run: runEventArchitect(request), createdBy: USER_ID, createdAt: "2026-07-10T09:10:00.000Z",
    selectedCandidateId: null, selectedConfigurationId: null, selectedSnapshotDigest: null, selectedProofDigest: null,
  };
}

/** A gate that holds what comes to it until it is opened. */
function gate(): { readonly opened: Promise<void>; readonly open: () => void } {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { opened, open: () => { open(); } };
}

async function arrange(page: Page, runs: readonly PersistedEventArchitectRun[]): Promise<void> {
  await page.addInitScript(({ id, venueId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id, email: "planner@hall.test", role: "admin", platformRole: "none", venueId, name: "Made-up Planner" }, writable: false,
    });
  }, { id: USER_ID, venueId: VENUE_ID });
  await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: "not in this picture", code: "NOT_FOUND" } }));
  await page.route(new RegExp(`^${API}/venues/${VENUE_ID}(\\?.*)?$`, "u"), (route) => route.fulfill({ json: { data: VENUE } }));
  for (const run of runs) {
    await page.route(`${API}/event-architect/runs/${run.run.runId}`, (route) => route.fulfill({ json: { data: run } }));
  }
}

const runLine = (run: PersistedEventArchitectRun): string => `Run ${run.run.runId.slice(0, 8)}`;
const addressOf = (run: PersistedEventArchitectRun): RegExp => new RegExp(`/event-architect/runs/${run.run.runId}$`, "u");

async function generate(page: Page, guests: string): Promise<void> {
  await page.getByLabel("Event name").fill("Made-up Dinner");
  await page.getByLabel("Guests").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(guests);
  await page.getByRole("button", { name: "Generate three options" }).click();
}

for (const size of [{ name: "desk", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }] as const) {
  test(`a comparison has its own address ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const [a, b] = [comparison(30, "1"), comparison(40, "2")];
    await arrange(page, [a, b]);
    const asked: number[] = [];
    await page.route(`${API}/event-architect/runs`, async (route: Route) => {
      const body = route.request().postDataJSON() as { readonly brief: { readonly guestCount: number } };
      asked.push(body.brief.guestCount);
      await route.fulfill({ json: { data: asked.length === 1 ? a : b } });
    });
    await page.goto("/event-architect");
    await generate(page, "1e2");
    await expect(page.getByText(runLine(a))).toBeVisible();
    await expect(page).toHaveURL(addressOf(a));
    // Typed key by key into a real number field: 100 guests are asked for, not 1.
    expect(asked).toEqual([100]);
    await page.reload();
    await expect(page.getByText(runLine(a))).toBeVisible();
    await page.screenshot({ path: kept(`architect-${size.name}.png`), fullPage: true, animations: "disabled" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await generate(page, "40");
    await expect(page.getByText(runLine(b))).toBeVisible();
    await expect(page).toHaveURL(addressOf(b));
    await page.goBack();
    await expect(page).toHaveURL(addressOf(a));
    await expect(page.getByText(runLine(a))).toBeVisible();
    await expect(page.getByText(runLine(b))).toHaveCount(0);
  });
}

test("a layout chosen in one comparison does not lock the next", async ({ page }) => {
  const [a, b] = [comparison(30, "1"), comparison(40, "2")];
  await arrange(page, [a, b]);
  await page.route(`${API}/event-architect/runs`, (route) => route.fulfill({ json: { data: b } }));
  const answer = gate();
  const balanced = a.run.candidates.find(({ strategy }) => strategy === "balanced");
  if (balanced === undefined) throw new Error("no balanced layout");
  await page.route(`${API}/event-architect/candidates/*/select`, async (route) => {
    await answer.opened;
    await route.fulfill({ json: { data: {
      runId: a.run.runId, candidateId: balanced.candidateId, configurationId: balanced.snapshot.configurationId, snapshotDigest: balanced.snapshotDigest,
      proofDigest: balanced.validation.proofDigest, plannerPath: `/plan/${balanced.snapshot.configurationId}`, selectedAt: "2026-07-10T09:12:00.000Z",
    } } });
  });
  await page.goto(`/event-architect/runs/${a.run.runId}`);
  await page.getByRole("button", { name: "Select Balanced" }).click();
  await expect(page.getByText("Saving exact snapshot")).toBeVisible();
  await generate(page, "40");
  await expect(page.getByText(runLine(b))).toBeVisible();
  const landed = page.waitForResponse(/\/select$/u);
  answer.open();
  await landed;
  await expect(page.getByRole("button", { name: "Select Balanced" })).toBeEnabled();
  await expect(page.getByRole("link", { name: /Open in planner/u })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByText(runLine(a))).toBeVisible();
  await expect(page.getByRole("link", { name: /Open in planner/u })).toHaveAttribute("href", `/plan/${balanced.snapshot.configurationId}`);
});

test("somebody who is leaving is not brought back, and whoever turns round finds the page as it stood", async ({ page }) => {
  const [a, b] = [comparison(30, "1"), comparison(40, "2")];
  await arrange(page, [a, b]);
  const [answer, nextPage] = [gate(), gate()];
  await page.route(`${API}/event-architect/runs`, async (route) => { await answer.opened; await route.fulfill({ json: { data: b } }); });
  let fetching = false;
  await page.route(/\/DiaryBoardPage\.tsx/u, async (route) => { fetching = true; await nextPage.opened; await route.continue(); });
  await page.goto(`/event-architect/runs/${a.run.runId}`);
  await expect(page.getByText(runLine(a))).toBeVisible();
  await generate(page, "40");
  await expect(page.getByRole("heading", { name: "Checking three layouts…" })).toBeVisible();
  await page.getByRole("link", { name: "Diary", exact: true }).first().click();
  await expect(page).toHaveURL(/\/diary/u);
  // The browser asks for it a moment after the press.
  await expect.poll(() => fetching).toBe(true);
  // The page stands until the next one is there.
  await expect(page.getByLabel("Event name")).toBeVisible();
  const landed = page.waitForResponse(`${API}/event-architect/runs`);
  answer.open();
  await landed;
  await expect(page.getByRole("heading", { name: "Checking three layouts…" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/diary/u);
  await page.goBack();
  await expect(page).toHaveURL(addressOf(a));
  await expect(page.getByText(runLine(a))).toBeVisible();
  await expect(page.getByText(runLine(b))).toHaveCount(0);
  // The same description again brings it, with its own address.
  await page.getByRole("button", { name: "Generate three options" }).click();
  await expect(page).toHaveURL(addressOf(b));
  await expect(page.getByText(runLine(b))).toBeVisible();
  await page.getByRole("link", { name: "Diary", exact: true }).first().click();
  nextPage.open();
  await expect(page.getByLabel("Event name")).toHaveCount(0);
  await expect(page).toHaveURL(/\/diary/u);
});
