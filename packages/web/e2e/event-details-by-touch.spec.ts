import { expect, test, type Locator } from "@playwright/test";
import { emptyAccessibilityRequirements, emptyDietarySummary, emptyEventInstructions } from "@omnitwin/types";
import { waitForCurtainGone } from "./support/plan-bootstrap.js";
import { PlannerSaveServer, SAVE_API, SAVE_GRAND_HALL, SAVE_VENUE, signInAs } from "./support/planner-save-server.js";

// ---------------------------------------------------------------------------
// Event details, filled in with a thumb (T-1029).
//
// On a phone the sheet's rows ran past its edge, a field's words were 13 px, so
// that an iPhone zoomed the page at every tap, and the cross that took a door
// away with all its times was 28 px across, with no way back but to close the
// sheet and lose the rest. Real taps on a real page: how large a thing is, and
// what a tap meets, are the browser's to say.
//
// GPU e2e law: one file, serial with the others via the shared config.
// ---------------------------------------------------------------------------

const PLAN = "e2e-event-details-by-touch";
const WIDTH = 390;
const STAFF = { id: "00000000-0000-4000-8000-000000010290", email: "staff@fixture.test", role: "staff", platformRole: "none", venueId: SAVE_VENUE.id, name: "Fixture Staff" } as const;
const SIDE_DOOR = { label: "Side door", events: [
  { at: "2026-12-12T17:00:00.000Z", kind: "open", note: "TEST ONLY caterers" }, { at: "2026-12-12T23:30:00.000Z", kind: "lock", note: "" },
] };
const HELD = {
  ...emptyEventInstructions(),
  specialInstructions: "TEST ONLY board arriving at 18:45.",
  dayOfContact: { name: "TEST ONLY Contact", role: "Planner", phone: "", email: "" },
  phaseDeadlines: [{ phase: "furniture", deadline: "2026-12-12T12:00:00.000Z", reason: "TEST ONLY tables first" }],
  accessibility: { ...emptyAccessibilityRequirements(), wheelchairSpaces: 2, hearingLoopRequired: true },
  dietary: { ...emptyDietarySummary(), vegan: 4, nutFree: 3 },
  doorSchedule: { entries: [SIDE_DOOR, { label: "Front door", events: [{ at: "2026-12-12T18:00:00.000Z", kind: "open", note: "" }] }] },
};

test.use({ viewport: { width: WIDTH, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

test("on a phone every field of Event details can be read and tapped, and a door taken off by a tap comes back with its times", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const server = new PlannerSaveServer();
  server.seedLayout({ id: PLAN, spaceId: SAVE_GRAND_HALL.id, userId: STAFF.id, name: "TEST ONLY winter dinner", tablesAtX: [5] });
  await server.attach(page);
  // The layout's own row, with the event details it holds: read, and written as the API would.
  let instructions: unknown = HELD;
  const sent: unknown[] = [];
  await page.route(`${SAVE_API}/configurations/${PLAN}`, async (route) => {
    const layout = server.layout(PLAN);
    if (layout === undefined) throw new Error("the layout is not seeded");
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as { readonly metadata: { readonly instructions: unknown } };
      instructions = body.metadata.instructions;
      sent.push(instructions);
    }
    await route.fulfill({ json: { data: { ...layout, venueId: SAVE_VENUE.id, metadata: { eventKind: "wedding", instructions }, reviewStatus: "draft" } } });
  });
  await signInAs(page, STAFF);

  await page.goto(`/plan/${PLAN}`);
  await waitForCurtainGone(page);
  await page.getByRole("button", { name: "Event details", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Event details" });
  await expect(sheet.getByRole("textbox").first()).toHaveValue(HELD.specialInstructions);

  // Nothing runs past the sheet, a field's words are large enough that no phone zooms in on them, and a thumb finds each.
  const small = await sheet.evaluate((dialog) => {
    const shown = [...dialog.querySelectorAll<HTMLElement>("input, select, textarea, button")].filter((one) => one.offsetParent !== null);
    return shown.flatMap((one) => {
      const choice = one instanceof HTMLInputElement && (one.type === "checkbox" || one.type === "radio");
      const box = (choice ? one.closest("label") ?? one : one).getBoundingClientRect();
      const words = Number.parseFloat(getComputedStyle(one).fontSize);
      const wrong = [
        ...(box.left < -0.5 || box.right > window.innerWidth + 0.5 ? [`runs from ${String(box.left)} to ${String(box.right)}`] : []),
        ...(box.height < 43.5 ? [`${String(box.height)} px high`] : []),
        ...(one instanceof HTMLButtonElement && box.width < 43.5 ? [`${String(box.width)} px across`] : []),
        ...(!(one instanceof HTMLButtonElement) && !choice && words < 16 ? [`words of ${String(words)} px`] : []),
      ];
      return wrong.length === 0 ? [] : [`${one.getAttribute("aria-label") ?? one.textContent ?? one.tagName}: ${wrong.join(", ")}`];
    });
  });
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(WIDTH);
  await testInfo.attach("the-sheet", { body: await page.screenshot({ path: testInfo.outputPath("the-sheet.png") }), contentType: "image/png" });

  /** What stands at the middle of `target` is `target`: nothing lies over it. */
  const underAThumb = (target: Locator): Promise<boolean> => target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });

  // A door goes in one tap with both its times, and one tap where it stood brings all of it back.
  const note = sheet.getByLabel("Door 1, Side door, time 1, note");
  await expect(note).toHaveValue("TEST ONLY caterers");
  // However far down the browser brings a field, the sheet's own heading and the way out of it stay in view.
  await note.evaluate((element) => { element.scrollIntoView({ block: "start" }); });
  await expect(sheet.locator("header").getByRole("button", { name: "Close", exact: true })).toBeInViewport({ ratio: 1 });
  // Pressed twice, as a hand does when nothing seems to happen: the second press falls where Undo stands by then.
  await sheet.getByRole("button", { name: "Remove Door 1, Side door", exact: true }).dblclick();
  await expect(note).toHaveCount(0);
  const undo = sheet.getByRole("button", { name: "Undo Door removed: Side door." });
  await expect(undo).toBeInViewport({ ratio: 1 });
  expect(await underAThumb(undo)).toBe(true);
  await page.waitForTimeout(600);
  await undo.tap();
  await expect(note).toHaveValue("TEST ONLY caterers");
  await expect(undo).toHaveCount(0);

  // Undo pressed twice too: the second press falls on whatever of the section stands there by then, here a box to tick.
  const loop = sheet.getByRole("checkbox", { name: "Hearing loop required" });
  await sheet.getByRole("button", { name: "Remove accessibility block", exact: true }).tap();
  await expect(loop).toHaveCount(0);
  await page.waitForTimeout(600);
  await sheet.getByRole("button", { name: "Undo Accessibility removed." }).dblclick();
  await expect(loop).toBeChecked();

  // The contact goes and stays gone; the save carries both doors and the section as it was, is said to have landed, and leaves nothing to undo.
  await sheet.getByRole("button", { name: "Remove contact", exact: true }).tap();
  await expect(sheet.getByRole("button", { name: /^Undo/u })).toHaveCount(1);
  await sheet.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(sheet.locator("footer").getByRole("status")).toHaveText("Event details saved.");
  await expect(sheet.getByRole("button", { name: /^Undo/u })).toHaveCount(0);
  expect(sent).toEqual([{ ...HELD, dayOfContact: null }]);
});
