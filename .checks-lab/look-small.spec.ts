import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { RoomAssetStatus } from "@omnitwin/types";

// Pictures of the wedding price lists as they stood and as they stand, and of two staff pages. Made-up answers only.
const API = "http://localhost:3001";
const WHEN = process.env.LOOK ?? "after";
const kept = (name: string): string => `${process.env.LAB_OUT ?? "."}/${name}`;
const SIZES = [{ name: "desk", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }] as const;

test.use({ reducedMotion: "reduce" });

for (const path of ["/", "/fresh"] as const) {
  for (const size of SIZES) {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`prices ${path} ${size.name} ${colorScheme}`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.emulateMedia({ reducedMotion: "reduce", colorScheme });
        await page.goto(path);
        const rates = page.getByRole("region", { name: "Wedding hire" });
        await rates.scrollIntoViewIfNeeded();
        await expect(rates.getByText("2,800").first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(900);
        const name = `${WHEN}-prices-${path === "/" ? "home" : "fresh"}-${size.name}-${colorScheme}`;
        // Where every word of the lists stands, and how it is drawn.
        const drawn = await rates.evaluate((region) => {
          const home = region.getBoundingClientRect();
          const walker = document.createTreeWalker(region, NodeFilter.SHOW_TEXT);
          const words: unknown[] = [];
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            const text = node.textContent?.trim() ?? "";
            if (text === "" || node.parentElement === null) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const box = range.getBoundingClientRect();
            const look = getComputedStyle(node.parentElement);
            words.push([text, ...[box.x - home.x, box.y - home.y, box.width, box.height].map((n) => Math.round(n * 10) / 10),
              look.fontFamily.slice(0, 24), look.fontSize, look.fontWeight, look.color, look.letterSpacing, look.lineHeight, look.fontVariationSettings]);
          }
          return { height: Math.round(home.height * 10) / 10, words };
        });
        writeFileSync(kept(`${name}.json`), JSON.stringify(drawn, null, 1));
        await rates.screenshot({ path: kept(`${name}.png`), animations: "disabled" });
        // What a screen reader is given.
        if (colorScheme === "light" && size.name === "desk") writeFileSync(kept(`${name}.aria.txt`), await rates.ariaSnapshot());
      });
    }
  }
}

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: { id: "00000000-0000-4000-8000-000000004097", email: "platform-admin@hall.test", role: "admin", platformRole: "admin", venueId: null, name: "Platform Admin" },
      writable: false,
    });
  });
}

function room(overrides: Partial<RoomAssetStatus>): RoomAssetStatus {
  return {
    venueSlug: "trades-hall", roomSlug: "grand-hall", displayName: "Grand Hall", roomGroup: "principal-room", defaultStatus: "needs_registration",
    captureStatus: "captured_needs_processing", registryRuntimeStatus: "not_registered", publicShowcaseEnabled: false, internalVisualEnabled: true,
    primaryCaptureSource: "xgrids", currentState: "captured_needs_processing", splatStatus: "registered splat asset", splatExists: true,
    runtimePackageStatus: "runtime package staged for internal visual review", runtimePackageExists: true, reviewedTransformStatus: "missing",
    reviewedTransformArtifactCount: 0, latestTransformArtifactId: null, reviewedTransformSafeCopy: "no reviewed runtime transform registered",
    reviewedQaStatus: "missing", latestQaRecordId: null, qaSignedTransformArtifactId: null, qaSignedTransformLinked: false,
    reviewedQaSafeCopy: "no runtime QA record registered", captureControlStatus: "missing", captureControlSourceCount: 0,
    latestCaptureControlSourceRecordId: null, latestCaptureControlSourceId: null, latestCaptureControlSourceClass: null,
    latestCaptureControlPoseAuthorityLevel: null, latestCaptureControlAlignmentMethods: [], latestCaptureControlStalenessTriggers: [],
    latestCaptureControlActiveStalenessTriggers: [], captureControlFreshnessStatus: "missing", latestCaptureControlQaStatus: null,
    captureControlLinkedTransformArtifactId: null, captureControlTransformLinked: false,
    captureControlAuthoritySafeCopy: "no capture-control authority recorded", captureControlStalenessSafeCopy: "no capture-control staleness policy recorded",
    captureControlSafeCopy: "no capture-control source registered", runtimeControlEvidenceChainStatus: "not_recorded", runtimeControlEvidenceChainRef: null,
    runtimeControlRequiredCoordinatePairCount: null, runtimeControlReviewedCoordinatePairCount: null,
    runtimeControlEvidenceChainSafeCopy: "runtime-control evidence chain not recorded for this room",
    runtimeControlEvidenceChainNextAction: "Create runtime-control source evidence before signed-transform review", evidenceStatus: "unverified",
    runtimeStatus: "internal_ready", nextAction: "Open the internal runtime view", safeCopy: "Runtime asset loaded, not yet verified/signed.",
    ...overrides,
  } as RoomAssetStatus;
}

const ROOMS = [
  room({}),
  room({ roomSlug: "saloon", displayName: "Saloon", runtimeStatus: null, runtimePackageExists: false, evidenceStatus: null, nextAction: "Register a runtime package for this room", internalVisualEnabled: false }),
  room({ roomSlug: "north-gallery", displayName: "North Gallery", runtimeStatus: null, runtimePackageExists: false, evidenceStatus: null, splatExists: false, splatStatus: "captured / needs processing", nextAction: "Process captured room into a runtime splat" }),
];

for (const size of SIZES) {
  for (const shut of [true, false]) {
    test(`registry ${size.name} ${shut ? "shut" : "open"}`, async ({ page }) => {
      test.skip(WHEN !== "after", "the staff pages are drawn once");
      await page.setViewportSize({ width: size.width, height: size.height });
      await signIn(page);
      if (shut) await page.addInitScript(() => { window.localStorage.setItem("venviewer.e2e.splats", "off"); });
      await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: "not in this picture", code: "NOT_FOUND" } }));
      await page.route(`${API}/admin/assets/rooms**`, (route) => route.fulfill({ json: { data: ROOMS } }));
      await page.goto("/dev/assets/rooms");
      const hall = page.getByRole("article").filter({ has: page.getByRole("heading", { level: 2, name: "Grand Hall" }) });
      await expect(hall.getByText("internal ready", { exact: true }).first()).toBeVisible();
      await expect(hall.getByText("Room view not open on this site")).toHaveCount(shut ? 1 : 0);
      await expect(page.getByRole("link", { name: /Open room view/u })).toHaveCount(shut ? 0 : 2);
      if (!shut) {
        await page.getByRole("link", { name: "Open room view for Grand Hall" }).click();
        await expect(page).toHaveURL(/\/dev\/trades-hall-visual\?venue=trades-hall&room=grand-hall$/u);
        await page.goBack();
        await expect(hall).toBeVisible();
      }
      await page.screenshot({ path: kept(`registry-${size.name}-${shut ? "shut" : "open"}.png`), fullPage: true, animations: "disabled" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    });
  }
  test(`intake ${size.name}`, async ({ page }) => {
    test.skip(WHEN !== "after", "the staff pages are drawn once");
    await page.setViewportSize({ width: size.width, height: size.height });
    await signIn(page);
    await page.route(`${API}/**`, (route) => route.fulfill({ status: 404, json: { error: "not in this picture", code: "NOT_FOUND" } }));
    await page.route(`${API}/admin/capture-intake**`, (route) => route.fulfill({ json: { data: {
      status: "inspected", consistencyStatus: "inspection_valid", qaStatus: "requires_review",
      inspection: { schemaVersion: "venviewer.capture-intake.v1", planSha256: "a".repeat(64), inventoryFileCount: 9364, inventoryBytes: 89601723000, hashedFileCount: 156,
        plannedFileCount: 156, plannedBytes: 22277494876, primaryCaptureFiles: 1, vendorControlFiles: 155, duplicateGroups: 0 },
      stageManifest: null, caveats: ["STAGE_MANIFEST_NOT_CONFIGURED"], roots: null,
    } } }));
    await page.goto("/dev/capture-intake");
    const flow = page.getByRole("region", { name: "Intake stages" });
    await expect(flow.getByRole("listitem")).toHaveCount(5);
    await expect(flow.locator(".lucide-check")).toHaveCount(2);
    await flow.scrollIntoViewIfNeeded();
    await flow.screenshot({ path: kept(`intake-${size.name}.png`), animations: "disabled" });
    writeFileSync(kept(`intake-${size.name}.aria.txt`), await flow.ariaSnapshot());
  });
}
