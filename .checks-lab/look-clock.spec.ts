import { expect, test } from "@playwright/test";
import { API, SALOON, STAFF, VENUE_ID, emulate, openDiary } from "./support/diary-timetable.js";
import { unreadableText } from "./support/readability.js";

// The Diary of a venue in New York beside the same one in Glasgow, each looked at on a device in Glasgow: the hours on the board, in a
// booking and in a new one are the venue's, and what is typed is sent as that hour there. Put beside the browser stories
// (packages/web/e2e/) to run; LAB_OUT names the folder. The venue, its people and its bookings are made up.
test.use({ locale: "en-GB", timezoneId: "Europe/London", launchOptions: { args: ["--lang=en-GB"] }, serviceWorkers: "block" });
test.describe.configure({ timeout: 150_000 });
const OUT = process.env["LAB_OUT"] ?? "test-results";

const PLACES = [
  { zone: "America/New_York", name: "new-york", dinner: "13:00", ends: "18:00", sent: "2026-09-16T22:00:00.000Z" },
  { zone: "Europe/London", name: "glasgow", dinner: "18:00", ends: "23:00", sent: "2026-09-16T17:00:00.000Z" },
] as const;

for (const place of PLACES) {
  for (const width of [390, 1440]) {
    test(`the Diary of a venue on ${place.zone}, at ${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const sent: unknown[] = [];
      // The person whose sign-in says that their venue keeps this clock.
      Object.assign(STAFF, { venueTimeZone: place.zone });
      await emulate(page);
      // What the Diary sends, instead of the emulated house's own answer: the last one registered is asked first.
      await page.routeWebSocket(`${API.replace(/^http/u, "ws")}/ws/diary`, (ws) => {
        ws.onMessage((raw) => {
          const message = JSON.parse(String(raw)) as { type: string; command?: { kind: string; commandId: string; payload?: unknown } };
          if (message.type === "auth") ws.send(JSON.stringify({ type: "hello", venueId: VENUE_ID, presence: [{ userId: STAFF.id, name: STAFF.name, role: "staff" }, { userId: "00000000-0000-4000-8000-000000009192", name: "Elaine Gray", role: "staff" }] }));
          if (message.command === undefined) return;
          sent.push(message.command.payload);
          ws.send(JSON.stringify({ type: "diary.ack", commandId: message.command.commandId, outcome: "rejected", replay: false, status: 409, code: "NOT_KEPT_HERE", error: "This is a picture's house: nothing is kept in it." }));
        });
      });
      await openDiary(page);
      const dinner = page.getByRole("button", { name: /^Hammermen annual dinner — /u }).first();
      await expect(dinner).toBeVisible();
      expect.soft(await dinner.getAttribute("aria-label") ?? await dinner.innerText()).toContain(place.dinner);
      await page.screenshot({ path: `${OUT}/clock-${place.name}-diary-${String(width)}.png`, fullPage: true });
      expect.soft(await unreadableText(page, "main", "the Diary")).toEqual([]);

      await dinner.click();
      const opened = page.getByRole("dialog", { name: "Booking details" });
      await expect(opened.getByLabel("Starts", { exact: true })).toHaveValue(`2026-09-17T${place.dinner}`);
      await expect(opened.getByLabel("Ends", { exact: true })).toHaveValue(`2026-09-17T${place.ends}`);
      await page.screenshot({ path: `${OUT}/clock-${place.name}-booking-${String(width)}.png` });
      await opened.getByRole("button", { name: "Close" }).click();

      if (width === 390) return;
      await page.getByRole("button", { name: /^New booking — Saloon, Wed,? 16 Sept?$/u }).click();
      const create = page.getByRole("dialog", { name: "New booking" });
      await create.getByLabel("Commitment").selectOption({ label: "House block" });
      await create.getByLabel("Event type").fill("dinner");
      await create.getByLabel("Title", { exact: true }).fill("A dinner typed for six in the evening");
      await create.getByLabel("Starts", { exact: true }).fill("2026-09-16T18:00");
      await create.getByLabel("Ends", { exact: true }).fill("2026-09-16T23:00");
      await page.screenshot({ path: `${OUT}/clock-${place.name}-new-${String(width)}.png` });
      await create.getByRole("button", { name: "Add to the diary" }).click();
      await expect.poll(() => sent.length, { timeout: 20_000 }).toBeGreaterThan(0);
      expect(sent[0]).toMatchObject({ spaceId: SALOON, startsAt: place.sent });
    });
  }
}
