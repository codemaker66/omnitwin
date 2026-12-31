import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { emptyDietarySummary, emptyEventInstructions, type EventInstructions } from "@omnitwin/types";
import { edgeContrast, unreadableText } from "./support/readability.js";
import { SAVE_API, SAVE_VENUE, signInAs } from "./support/planner-save-server.js";

// ---------------------------------------------------------------------------
// What the venue has to know about a plan, on its own page (/plan/<id>/details):
// filled in with a thumb over a connection that drops, and read at a desk while
// the venue has the plan. How large a thing is, what a tap meets and what a
// switched-off form lets through are the browser's to say.
//
// GPU e2e law: one file, serial with the others via the shared config. Nothing
// here is drawn in 3D.
// ---------------------------------------------------------------------------

const PLAN = "0f8fad5b-d9cb-469f-a165-70867728950e";
const CLIENT = { id: "00000000-0000-4000-8000-000000011280", email: "client@fixture.test", role: "client", platformRole: "none", venueId: null, name: "Fixture Client" } as const;
const HELD: EventInstructions = {
  ...emptyEventInstructions(),
  specialInstructions: "TEST ONLY piper at the door for 18:40.",
  dayOfContact: { name: "TEST ONLY Contact", role: "Organiser", phone: "", email: "" },
  dietary: { ...emptyDietarySummary(), vegan: 4 },
  phaseDeadlines: [{ phase: "technical", deadline: "2027-01-14T16:30:00.000Z", reason: "TEST ONLY sound check" }],
  doorSchedule: { entries: [{ label: "TEST ONLY main door", events: [{ at: "2027-01-14T18:00:00.000Z", kind: "open", note: "" }] }] },
};

interface Platform { readonly sent: unknown[]; answers: "as it should" | "never arrives"; reviewStatus: string }

/** The plan's own row, read and written as the API would, and nothing else of the platform. */
async function platform(page: Page, reviewStatus: string): Promise<Platform> {
  const state: Platform = { sent: [], answers: "as it should", reviewStatus };
  let instructions: unknown = HELD;
  await page.route(`${SAVE_API}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === `/venues/${SAVE_VENUE.id}`) return route.fulfill({ json: { data: { ...SAVE_VENUE, timezone: "Europe/London" } } });
    if (pathname !== `/configurations/${PLAN}`) return route.fulfill({ json: { data: [] } });
    if (route.request().method() === "PATCH") {
      if (state.answers === "never arrives") return route.abort("internetdisconnected");
      instructions = (route.request().postDataJSON() as { readonly metadata: { readonly instructions: unknown } }).metadata.instructions;
      state.sent.push(instructions);
    }
    return route.fulfill({ json: { data: {
      id: PLAN, venueId: SAVE_VENUE.id, spaceId: "e2e-save-grand-hall", userId: CLIENT.id, name: "TEST ONLY winter dinner", isPublicPreview: false,
      revision: 3, objects: [], guestCount: 80, reviewStatus: state.reviewStatus, metadata: { instructions },
    } } });
  });
  await signInAs(page, CLIENT);
  return state;
}

/** Everything on the page that can be pressed or typed in and is too small for a thumb, runs off the screen, or makes a phone zoom in. */
const small = (page: Page): Promise<string[]> => page.getByRole("main").evaluate((main) => {
  const shown = [...main.querySelectorAll<HTMLElement>("input, select, textarea, button, a")].filter((one) => one.offsetParent !== null);
  return shown.flatMap((one) => {
    const choice = one instanceof HTMLInputElement && (one.type === "checkbox" || one.type === "radio");
    const box = (choice ? one.closest("label") ?? one : one).getBoundingClientRect();
    const typed = !choice && (one instanceof HTMLInputElement || one instanceof HTMLSelectElement || one instanceof HTMLTextAreaElement);
    const wrong = [
      ...(box.left < -0.5 || box.right > window.innerWidth + 0.5 ? [`runs from ${String(box.left)} to ${String(box.right)}`] : []),
      ...(box.height < 43.5 ? [`${String(box.height)} px high`] : []),
      ...(typed && Number.parseFloat(getComputedStyle(one).fontSize) < 16 ? [`words of ${getComputedStyle(one).fontSize}`] : []),
    ];
    return wrong.length === 0 ? [] : [`${one.getAttribute("aria-label") ?? one.textContent ?? one.tagName}: ${wrong.join(", ")}`];
  });
});
/** A date and time that its field is too narrow for, so that AM, PM or the calendar's button is cut off. */
const cutDates = (page: Page): Promise<string[]> => page.getByRole("main").evaluate((main) => [...main.querySelectorAll<HTMLInputElement>("input[type=datetime-local]")].flatMap((one) => {
  const whole = one.cloneNode(true);
  if (!(whole instanceof HTMLInputElement)) return [];
  Object.assign(whole.style, { position: "absolute", width: "auto", minWidth: "0", maxWidth: "none" });
  one.after(whole);
  const [needs, has] = [whole.getBoundingClientRect().width, one.getBoundingClientRect().width];
  whole.remove();
  return needs <= has + 0.5 ? [] : [`${one.getAttribute("aria-label") ?? "a date"}: ${String(needs)} px in ${String(has)}`];
}));
async function picture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot({ path: testInfo.outputPath(`${name}.png`) }), contentType: "image/png" });
}

test.describe("with a thumb", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("a client tells the venue about the day, over a connection that drops, and is back at their plan", async ({ page }, testInfo) => {
    const venue = await platform(page, "draft");
    await page.goto(`/plan/${PLAN}/details`);
    const words = page.getByRole("textbox").first();
    await expect(words).toHaveValue(HELD.specialInstructions, { timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("TEST ONLY winter dinner");
    await expect(page.getByText("The counts add up to 4. 80 guests are expected.")).toHaveCount(1);
    await picture(page, testInfo, "phone-opened");
    expect(await small(page)).toEqual([]);
    expect(await unreadableText(page, "main", "opened")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(await cutDates(page)).toEqual([]);

    // The way back and Save stay in view however far down the page the person is.
    const foot = page.locator("main footer"), save = foot.getByRole("button", { name: "Save", exact: true });
    await page.getByLabel("Vegan").scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(foot.getByRole("button", { name: "Back to the plan" })).toBeInViewport({ ratio: 1 });

    // Nothing is called saved that did not arrive, and the words stay to be sent again.
    await words.fill("TEST ONLY two pipers, 18:30.");
    venue.answers = "never arrives";
    await save.tap();
    await expect(foot.getByRole("alert")).not.toHaveText("");
    await picture(page, testInfo, "phone-not-saved");
    expect(await unreadableText(page, "main", "not saved")).toEqual([]);
    expect(venue.sent).toEqual([]);
    await expect(words).toHaveValue("TEST ONLY two pipers, 18:30.");

    // Back is asked about, and the answer that saves goes on to the plan's own address once it has.
    venue.answers = "as it should";
    await foot.getByRole("button", { name: "Back to the plan" }).tap();
    const question = page.getByRole("alertdialog", { name: "Save before leaving?" });
    await expect(question.getByRole("button", { name: "Save and leave" })).toBeInViewport({ ratio: 1 });
    await picture(page, testInfo, "phone-asks");
    await question.getByRole("button", { name: "Save and leave" }).tap();
    await expect(page).toHaveURL(new RegExp(`/plan/${PLAN}$`, "u"), { timeout: 60_000 });
    expect(venue.sent).toEqual([{ ...HELD, specialInstructions: "TEST ONLY two pipers, 18:30." }]);
  });
});

test.describe("at a desk", () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test("what the venue is told can be read while it has the plan, and changed once it is answered", async ({ page }, testInfo) => {
    const venue = await platform(page, "submitted");
    await page.goto(`/plan/${PLAN}/details`);
    const words = page.getByRole("textbox").first();
    await expect(words).toHaveValue(HELD.specialInstructions, { timeout: 30_000 });
    await expect(page.getByText("This plan is with the venue for review, so its details can only be read until it is answered or withdrawn.")).toBeInViewport({ ratio: 1 });
    await picture(page, testInfo, "desk-only-to-read");
    // A form that is switched off can still be read: its words keep their contrast.
    expect(await unreadableText(page, "main", "only to read")).toEqual([]);
    for (const field of await page.getByRole("main").locator("input, select, textarea").all()) await expect(field).toBeDisabled();
    // Nothing can be added or taken off, and no example stands in an empty field as if it were an answer.
    await expect(page.getByRole("main").getByRole("button")).toHaveText(["Back to the plan"]);
    expect(await page.getByPlaceholder("+44 …").evaluate((field) => getComputedStyle(field, "::placeholder").color)).toBe("rgba(0, 0, 0, 0)");
    await words.click({ force: true });
    await page.keyboard.type("changed");
    await expect(words).toHaveValue(HELD.specialInstructions);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    // With the keyboard alone, from the top of the page: all of it can be rolled through, and after it comes the way back.
    await page.reload();
    await expect(words).toHaveValue(HELD.specialInstructions);
    const fields = page.getByRole("group", { name: "Details for the venue" });
    await page.keyboard.press("Tab");
    await expect(fields).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByText("Martyn's Law readiness", { exact: false }).last()).toBeInViewport();
    await picture(page, testInfo, "desk-the-end-of-it");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Back to the plan" })).toBeFocused();
    expect(venue.sent).toEqual([]);

    // The venue has asked for changes. Whoever looks at this page again finds it open to them, without having to know to reload it.
    venue.reviewStatus = "changes_requested";
    await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    await expect(words).toBeEditable();
    await expect(page.getByText("These details can be changed again.")).toHaveCount(1);
    await page.getByLabel("Vegan").scrollIntoViewIfNeeded();
    await picture(page, testInfo, "desk-to-change");
    expect(await cutDates(page)).toEqual([]);
    expect(await edgeContrast(page, "main .event-details__field")).toBeGreaterThanOrEqual(3);
    expect(await unreadableText(page, "main", "to change")).toEqual([]);
    await page.getByLabel(/deadline/iu).first().scrollIntoViewIfNeeded();
    await picture(page, testInfo, "desk-dates");
  });
});
