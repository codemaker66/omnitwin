import { addRotaDays, rotaInstant, rotaLocalDate, rotaWeekdayIndex, type HoldRule } from "@omnitwin/types";
import { expect, test } from "@playwright/test";
import { WEB_ORIGIN } from "./support/addresses.js";
import { countHands, expectInsideTarget } from "./support/hands.js";
import { asMemberOfStaff, journeyStack, landAfterSignIn, readBooking, readDiary, signIn } from "./support/stack.js";
import { targetFor } from "./support/targets.js";

// ---------------------------------------------------------------------------
// Job 4: place a provisional hold.
//
// Nairn Abercrombie asked on the website for a Saturday in the Library, and a
// member of staff holds it. They press the name in the list on the first screen
// after sign-in, then Hold a date in the Diary, which opens the Diary on that
// week with the hold's form filled in: the date by which the client decides and
// the next step, with its own date, come from the venue's rule. They read it
// and press Hold the date.
//
// It ends by reading the Diary and the booking back through the API as the
// venue's admin: one hold in that room on that day, decided and followed up on
// the days the rule gives. Those days are counted here from the rule's own
// numbers, by the venue's calendar, and not by the function the form uses.
//
// The Diary sets itself by the server's clock, so the browser keeps the real
// one, and the hold's days are counted from today. The device has met the Diary
// before, as in job 5: its one-time welcome is already read.
// ---------------------------------------------------------------------------

/** A day by the venue's calendar, on the Friday before when it falls on a weekend and the rule says so. */
function workingDay(date: string, rule: HoldRule): string {
  const weekday = rotaWeekdayIndex(date);
  return rule.fridayBefore && weekday > 4 ? addRotaDays(date, 4 - weekday) : date;
}

/** What the rule gives a hold placed at this moment, as it is stored. */
function byTheRule(rule: HoldRule, nowMs: number, timeZone: string): { readonly decisionAt: number; readonly nextAction: string; readonly nextActionDueAt: number } {
  const [hours, minutes] = rule.decideTime.split(":").map(Number);
  const at = (date: string): number => rotaInstant(date, (hours ?? 0) * 60 + (minutes ?? 0), timeZone);
  const decided = workingDay(addRotaDays(rotaLocalDate(nowMs, timeZone), rule.decideDays), rule);
  return { decisionAt: at(decided), nextAction: rule.nextStep, nextActionDueAt: at(workingDay(addRotaDays(decided, -rule.nextStepDaysBefore), rule)) };
}

test("job 4: a date is held for an enquiry in three presses, its own dates filled in from the venue's rule", async ({ context, page }, testInfo) => {
  const { people, placeAHold, venue, whoDoes } = await journeyStack();
  const { date, name, room, rule } = placeAHold;
  await countHands(context, WEB_ORIGIN);
  await signIn(context, whoDoes.job4, { metTheDiaryBefore: true });
  await landAfterSignIn(page, "/dashboard");

  // Click 1: the name, in the list on the first screen.
  await page.getByRole("button", { name: new RegExp(`^${name},`, "u") }).click();
  // Click 2: Hold a date in the Diary. It opens on that week with the hold's form ready.
  await page.getByRole("region", { name }).getByRole("link", { name: "Hold a date in the Diary", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Hold a date for this enquiry" });
  await expect(form.getByLabel("Starts")).toHaveValue(new RegExp(`^${date}T`, "u"));
  await expect(form.getByLabel("Room")).toHaveValue(room.id);

  // Nothing is typed: the form says where its dates come from, and what will be kept is said beside the button.
  await expect(form.getByText("Filled in from the venue's rule for holds. A change here is for this hold only.", { exact: true })).toBeVisible();
  await expect(form.getByLabel("Next action", { exact: true })).toHaveValue(rule.nextStep);
  await expect(form.getByLabel("Decision date")).toHaveValue(new RegExp(`T${rule.decideTime}$`, "u"));
  await expect(form.getByLabel("Next action due")).toHaveValue(new RegExp(`T${rule.decideTime}$`, "u"));
  await expect(form.getByRole("spinbutton", { name: /^Option/u })).toHaveValue("1");
  const press = form.getByRole("button", { name: "Hold the date", exact: true });
  await expect(press).toHaveAccessibleDescription(/^Decide by .+\. Next action by .+\.$/u);
  // The button is in view as the form opens, without scrolling to it.
  await expect(press).toBeInViewport({ ratio: 1 });

  // Click 3: Hold the date. The Diary says so.
  const before = Date.now();
  await press.click();
  await expect(page.getByText(new RegExp(`^Held a provisional date for ${name}`, "u"))).toBeVisible();
  await expect(form).toHaveCount(0);
  const after = Date.now();

  // Read back as a second member of staff: one hold that day, in that room, on the rule's days.
  const admin = await asMemberOfStaff(people.admin);
  const midnight = (day: string): string => new Date(rotaInstant(day, 0, venue.timeZone)).toISOString();
  const held = (await readDiary(admin, venue.id, midnight(date), midnight(addRotaDays(date, 1)))).entries.filter((entry) => entry.entryType === "booking");
  expect(held).toHaveLength(1);
  const stored = await readBooking(admin, held[0]?.id ?? "");
  await admin.dispose();
  expect({
    kind: stored.kind, status: stored.status, rank: stored.rank, room: stored.spaceId, enquiry: stored.enquiryId, owner: stored.ownerUserId,
  }).toEqual({
    kind: "hold", status: "active", rank: 1, room: room.id, enquiry: placeAHold.enquiryId, owner: whoDoes.job4.id,
  });
  // Either side of the press, in case midnight passed between the two.
  expect([before, after].map((nowMs) => byTheRule(rule, nowMs, venue.timeZone))).toContainEqual({
    decisionAt: Date.parse(stored.decisionAt ?? ""), nextAction: stored.nextAction, nextActionDueAt: Date.parse(stored.nextActionDueAt ?? ""),
  });

  await expectInsideTarget(context, testInfo, targetFor(4));
});
