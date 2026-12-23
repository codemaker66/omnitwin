import { expect, test } from "@playwright/test";
import { emptyAccessibilityRequirements, emptyDietarySummary, emptyEventInstructions } from "@omnitwin/types";
import { waitForCurtainGone } from "./support/plan-bootstrap.js";
import { PlannerSaveServer, SAVE_API, SAVE_GRAND_HALL, SAVE_VENUE, signInAs } from "./support/planner-save-server.js";

// Pictures only, for the lab: the Event details sheet with everything in it, at a desk, on two phones and on a phone on
// its side: as it opens, at the dietary counts, with a door just taken off, and the whole of it on one long page.
const PLAN = "look-event-details";
const STAFF = { id: "00000000-0000-4000-8000-000000010291", email: "staff@fixture.test", role: "staff", platformRole: "none", venueId: SAVE_VENUE.id, name: "Fixture Staff" } as const;
const at = (hour: string): string => `2026-12-12T${hour}:00.000Z`;
const HELD = {
  ...emptyEventInstructions(),
  specialInstructions: "Fire exits must remain clear. Board arriving at 18:45. Piper at the front door from 18:30.",
  dayOfContact: { name: "Eilidh Marr", role: "Planner", phone: "0141 496 0000", email: "eilidh@example.test" },
  accessNotes: "Service entrance at the south door. No vehicles after 15:00.",
  phaseDeadlines: [{ phase: "furniture", deadline: at("12:00"), reason: "Caterers need the floor" }, { phase: "dress", deadline: at("15:30"), reason: "" }],
  accessibility: { ...emptyAccessibilityRequirements(), hearingLoopRequired: true, wheelchairSpaces: 2 },
  dietary: { ...emptyDietarySummary(), vegetarian: 9, vegan: 4, nutFree: 3, otherAllergies: "One guest: shellfish, severe." },
  doorSchedule: { entries: [
    { label: "Side door", events: [{ at: at("17:00"), kind: "open", note: "Caterers" }, { at: at("23:30"), kind: "lock", note: "" }] },
    { label: "Front door", events: [{ at: at("18:00"), kind: "open", note: "Guests" }] },
  ] },
  protectedPremises: { responsiblePerson: "Eilidh Marr" },
};
const SIZES = [["desk", 1366, 641, false], ["phone-390", 390, 844, true], ["phone-320", 320, 568, true], ["phone-on-its-side", 844, 390, true]] as const;

for (const [name, width, height, touch] of SIZES) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, isMobile: touch, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
    test(`event details at ${name}`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const server = new PlannerSaveServer();
      server.seedLayout({ id: PLAN, spaceId: SAVE_GRAND_HALL.id, userId: STAFF.id, name: "Winter dinner", tablesAtX: [5] });
      await server.attach(page);
      let instructions: unknown = HELD;
      await page.route(`${SAVE_API}/configurations/${PLAN}`, async (route) => {
        if (route.request().method() === "PATCH") instructions = (route.request().postDataJSON() as { metadata: { instructions: unknown } }).metadata.instructions;
        await route.fulfill({ json: { data: { ...server.layout(PLAN), venueId: SAVE_VENUE.id, metadata: { eventKind: "corporate", instructions }, reviewStatus: "draft" } } });
      });
      await signInAs(page, STAFF);
      await page.goto(`/plan/${PLAN}`);
      await waitForCurtainGone(page);
      if (name !== "phone-320") {
        await page.evaluate(async () => {
          const { useCockpitStore } = await import(/* @vite-ignore */ "/src/stores/cockpit-store.ts" as string) as { useCockpitStore: { setState(next: object): void } };
          useCockpitStore.setState({ plannedGuestCount: 80 });
        });
      }
      const take = async (state: string): Promise<void> => {
        await page.waitForTimeout(400);
        await page.screenshot({ path: testInfo.outputPath(`${name}-${state}.png`) });
      };
      await page.getByRole("button", { name: "Event details", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Event details" });
      await expect(sheet.getByRole("textbox").first()).toHaveValue(HELD.specialInstructions);
      await take("1-open");
      await sheet.getByText("Vegetarian", { exact: true }).scrollIntoViewIfNeeded();
      await sheet.getByText("Dietary", { exact: true }).evaluate((one) => { one.scrollIntoView({ block: "start" }); });
      await take("2-dietary");
      // "Remove door" is its name on the public code; the first one is the side door's on both.
      await sheet.getByRole("button", { name: /^Remove Door 1, Side door$|^Remove door$/u }).first().click();
      await take("3-a-door-taken-off");
      const undo = sheet.getByRole("button", { name: /^Undo/u });
      if (await undo.count() > 0) await undo.click();
      await sheet.getByRole("button", { name: "Remove contact", exact: true }).click();
      await take("4-a-contact-taken-off");
      if (await undo.count() > 0) { await undo.click(); await take("5-put-back"); }
      await page.setViewportSize({ width, height: 2600 });
      await take("6-the-whole-sheet");
      const facts = await sheet.evaluate((dialog) => {
        const shown = [...dialog.querySelectorAll<HTMLElement>("input, select, textarea, button")].filter((one) => one.offsetParent !== null).map((one) => {
          const box = one.getBoundingClientRect();
          return { name: one.getAttribute("aria-label") ?? one.closest("label")?.textContent?.slice(0, 30) ?? one.textContent?.slice(0, 30) ?? "", right: Math.round(box.right), width: Math.round(box.width), height: Math.round(box.height), font: getComputedStyle(one).fontSize };
        });
        return { fields: shown.length, pastTheEdge: shown.filter((one) => one.right > window.innerWidth).length, under44: shown.filter((one) => one.height < 44).length, under16: shown.filter((one) => Number.parseFloat(one.font) < 16).length, shown };
      });
      await testInfo.attach("facts", { body: JSON.stringify(facts), contentType: "application/json" });
      console.log(name, JSON.stringify({ ...facts, shown: undefined }));
    });
  });
}
