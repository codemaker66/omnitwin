import { rmSync } from "node:fs";
import { chromium } from "@playwright/test";
import { WEB_ORIGIN } from "./addresses.js";
import { countHands, REPORT_DIRECTORY } from "./hands.js";
import { asMemberOfStaff, journeyStack, readBooking, readObservations, signIn, stackIsReady } from "./stack.js";

// ---------------------------------------------------------------------------
// Before the first journey: the last run's report is cleared, the stack must
// be answering and as it was seeded, and the app's three first screens are
// opened once.
//
// The opening is for the development server, which has prepared little of the
// app when it first answers and can reload a page while it catches up. A
// journey must not be reloaded under a person's hands, so the screens the
// journeys start on are loaded here first, signed in as the venue's admin and
// only read. No hand is counted here: each journey opens its own pages in a
// context of its own.
// ---------------------------------------------------------------------------

const FIRST_SCREENS = ["/dashboard", "/diary", "/hallkeeper/today"];

export default async function beforeTheJourneys(): Promise<void> {
  rmSync(REPORT_DIRECTORY, { recursive: true, force: true });
  if (!(await stackIsReady())) {
    throw new Error("The journeys' stack is not ready, so no journey has run. Start it first; the journeys' README says how.");
  }
  const stack = await journeyStack();
  // The stack seeds once, as it starts. A run that finds an earlier run's writes would fail for the wrong reason.
  const admin = await asMemberOfStaff(stack.people.admin);
  const hold = await readBooking(admin, stack.moveAHold.hold.bookingId);
  const dinner = stack.today.confirmed;
  const facts = await readObservations(admin, stack.venue.id,
    new Date(Date.parse(dinner.startsAt) - 3_600_000).toISOString(), new Date(Date.parse(dinner.endsAt) + 3_600_000).toISOString());
  await admin.dispose();
  if (Date.parse(hold.startsAt) !== Date.parse(stack.moveAHold.hold.startsAt) || facts.length > 0) {
    throw new Error("The journeys' stack has been used by an earlier run, so no journey has run. Stop it and start it again: it seeds afresh each time it starts.");
  }
  const started = Date.now();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: "Europe/London" });
    // The same fence as a journey's browser: nothing leaves for anywhere but this machine. Its count is not read.
    await countHands(context, WEB_ORIGIN);
    await signIn(context, stack.people.admin, { metTheDiaryBefore: true });
    const page = await context.newPage();
    for (const screen of FIRST_SCREENS) {
      await page.goto(screen, { waitUntil: "load", timeout: 180_000 });
      await page.getByRole("navigation", { name: "Staff dashboard" }).waitFor({ timeout: 120_000 });
      // Each screen asks for its own code after it loads; a screen that never falls quiet has still been prepared.
      await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
    }
  } finally {
    await browser.close();
  }
  process.stdout.write(`Opened the journeys' first screens once before the first journey: ${((Date.now() - started) / 1000).toFixed(1)} s.\n`);
}
