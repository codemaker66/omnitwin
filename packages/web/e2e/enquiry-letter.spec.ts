import { expect, test, type Locator, type Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// The enquiry on the front door: the questions, the room that answers them and
// the letter that lies across the two. What a component test cannot see is
// where these stand on a real page, and that the letter that leaves is really
// gone afterwards. Every API call is answered here; nothing is sent.
// ---------------------------------------------------------------------------

const ENQUIRIES = "**/public/enquiries";

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("it is not on the page");
  return box;
}

/** How far two boxes lie over each other, as the smaller of the two overlaps. */
function overlap(a: Box, b: Box): number {
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, Math.min(across, down));
}

async function sideways(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test("the questions, the room's words and the letter never lie over each other, from a small phone to a wide screen", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // The longest of each: a room of their own to keep or take off, a wedding for
  // 30 with every other room that would do and what it costs, and an email
  // still named as a mistake.
  await page.goto("/?room=saloon#enquire");
  const form = page.getByTestId("enquiry-composer");
  await form.getByRole("button", { name: "Wedding", exact: true }).click();
  await form.getByLabel("Guests").fill("5000");
  await form.getByLabel("Date (optional)").fill("2020-01-01");
  await form.getByLabel("Your email").fill("elaine");
  await form.getByRole("button", { name: "Send enquiry" }).click();
  await expect(form.locator(".fr-enq-problem")).toHaveCount(3);
  await form.getByLabel("Guests").fill("30");
  await form.getByLabel("Date (optional)").fill("2027-05-14");
  await expect(form.locator(".fr-enq-answer p"), "the room, the others that would do, and the price").toHaveCount(3);

  for (const [width, height] of [[320, 568], [390, 844], [768, 1024], [1199, 800], [1200, 760], [1440, 900], [2048, 1000]] as const) {
    await page.setViewportSize({ width, height });
    await form.locator(".fr-enq-compose").scrollIntoViewIfNeeded();
    const at = `at ${String(width)} by ${String(height)}`;
    const letter = await boxOf(form.locator(".fr-enq-compose"));
    const room = await boxOf(form.locator(".fr-enq-room"));
    for (const line of await form.locator(".fr-enq-room-name, .fr-enq-answer p").all()) {
      const words = await boxOf(line);
      expect(overlap(words, letter), `the room's words are under the letter ${at}`).toBe(0);
      expect(words.y, `the room's words stand above its photograph ${at}`).toBeGreaterThanOrEqual(room.y);
      expect(words.y + words.height, `and end on it ${at}`).toBeLessThanOrEqual(room.y + room.height);
    }
    for (const question of await form.locator(".fr-enq-controls input, .fr-enq-controls button").all()) {
      expect(overlap(await boxOf(question), letter), `a question is under the letter ${at}`).toBe(0);
    }
    // The address is typed across the whole sheet, never into a short box.
    const written = await boxOf(form.locator(".fr-enq-body"));
    expect((await boxOf(form.getByLabel("Your email"))).width, `the email's line is as wide as the letter ${at}`).toBeGreaterThanOrEqual(written.width - 1);
    expect(overlap(letter, room), `the letter lies on the edge of the room ${at}`).toBeGreaterThan(20);
    expect(await sideways(page), `the page is wider than the screen ${at}`).toBeLessThanOrEqual(1);
  }
});

test("a letter that was taken is confirmed at once, folds and goes; one that was refused stays where it is", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let refused = true;
  let give = (): void => undefined;
  const answer = { ready: new Promise<void>((resolve) => { give = resolve; }), give: () => { give(); } };
  await page.route(ENQUIRIES, async (route) => {
    if (refused) {
      await route.fulfill({ status: 500, json: { error: "no", code: "INTERNAL" } });
      return;
    }
    await answer.ready;
    await route.fulfill({ status: 201, json: { data: { enquiryId: "00000000-0000-4000-8000-000000000001", message: "ok" } } });
  });
  await page.goto("/#enquire");
  const form = page.getByTestId("enquiry-composer");
  const going = form.locator(".fr-going");
  await form.getByRole("button", { name: "Wedding", exact: true }).click();
  await form.getByLabel("Your email").fill("couple@example.test");

  await form.getByRole("button", { name: "Send enquiry" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(going, "nothing leaves while nobody has it").toHaveCount(0);

  refused = false;
  const sheet = form.locator(".fr-enq-compose");
  await form.getByRole("button", { name: "Send enquiry" }).click();
  await expect(form.getByRole("button", { name: "Sending" })).toBeVisible();
  const asSent = await boxOf(sheet);
  answer.give();
  await expect(going, "the letter goes").toHaveCount(1);
  await expect(form.getByText("Enquiry sent"), "said at once, not after the letter has gone").toBeVisible();
  // Watched all the way out: it is over the edge only at the very end.
  const widest = await page.evaluate(async () => {
    let width = 0;
    while (document.querySelector(".fr-going") !== null) {
      width = Math.max(width, document.documentElement.scrollWidth - window.innerWidth);
      await new Promise(requestAnimationFrame);
    }
    return width;
  });
  expect(widest, "the letter that leaves makes the page no wider").toBeLessThanOrEqual(1);
  await expect(going, "and nothing of it is left over the page").toHaveCount(0);
  expect(Math.abs((await boxOf(sheet)).height - asSent.height), "the sheet they keep is the size it was").toBeLessThanOrEqual(1);
  await expect(form.locator(".fr-enq-subject"), "the visitor keeps a copy").toHaveText("Enquiry — Wedding");
  await expect(form.locator(".fr-enq-signed"), "signed as it was sent").toHaveText("couple@example.test");
});

test("a press on Send counts while a mistake is being named, and every mistake is named at once", async ({ page }) => {
  // The page glides to what it is asked for (index.html, and a link to #enquire),
  // and a glide told to stop still runs on for a few frames. Without one, a Send
  // that moves was moved by the form.
  await page.goto("/");
  const form = page.getByTestId("enquiry-composer");
  // Nothing has changed yet, so nothing is being written in at the foot of the page. An ink that dried there out of sight kept
  // Chrome drawing for as long as the page was open.
  await expect(form.locator(".fr-enq-room-name"), "the page stands, down to its foot").toBeAttached({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => document.getAnimations().length), { message: "the page comes to rest" }).toBe(0);
  await page.addStyleTag({ content: "html { scroll-behavior: auto !important; }" });
  const send = form.getByRole("button", { name: "Send enquiry" });
  for (const [width, height] of [[390, 844], [820, 900], [820, 960], [1440, 960]] as const) {
    const at = `at ${String(width)} by ${String(height)}`;
    await page.setViewportSize({ width, height });
    await form.getByLabel("Guests").fill("5000");
    await form.getByLabel("Date (optional)").fill("2020-01-01");
    await form.getByLabel(/^Your email/u).fill("elaine@example.test");
    await expect(form.getByText("Enter a valid email address.")).toHaveCount(0);
    await form.getByLabel(/^Your email/u).fill("elaine");

    // Leaving the email names its mistake. Send must not move from under the
    // press that left it, or the browser counts no press at all.
    // First every typeface: one that arrives late can wrap the words above the form anew.
    await page.evaluate(async () => { await document.fonts.ready; });
    await send.evaluate((button) => { button.scrollIntoView({ block: "center" }); });
    const before = await boxOf(send);
    await page.mouse.move(before.x + before.width / 2, before.y + 8);
    await page.mouse.down();
    await expect(form.getByText("Enter a valid email address.")).toBeVisible();
    expect((await boxOf(send)).y, `Send stays where it was pressed ${at}`).toBe(before.y);
    await page.mouse.up();

    await expect(form.getByLabel(/^Guests/u), `the first mistake takes the focus ${at}`).toBeFocused();
    await expect(form.getByRole("alert")).toHaveText("Enter a whole number from 2 to 999, or leave it empty.");
    await expect(form.locator(".fr-enq-problem"), "and the other two are named beside their fields").toHaveCount(3);
  }
});

test("a jump to the form stops with its heading and the letter's first line clear of the header", async ({ page }) => {
  // At once instead of gliding, so that the page is measured where it stops.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [[390, 844], [820, 960], [1280, 800], [1440, 960]] as const) {
    await page.setViewportSize({ width, height });
    for (const from of ["the header", "a room"] as const) {
      await page.goto("/fresh");
      if (from === "the header") {
        await page.locator(".fr-header").getByRole("link", { name: "Ask about a date" }).click();
      } else {
        await page.getByRole("button", { name: "Open the room" }).first().click();
        await page.getByRole("link", { name: "Ask about this room" }).click();
      }
      const at = `from ${from} at ${String(width)} by ${String(height)}`;
      const heading = page.locator("#enquire h2");
      await expect(heading, at).toBeInViewport({ ratio: 1 });
      await expect.poll(async () => {
        const [title, letter, header] = [await boxOf(heading), await boxOf(page.locator(".fr-enq-compose")), await boxOf(page.locator(".fr-header"))];
        const foot = header.y + header.height;
        return title.y >= foot && letter.y >= foot;
      }, { message: `nothing is behind the header ${at}` }).toBe(true);
    }
    // And there it stays. For whoever has not asked for less motion a word in the page's headline is lit as the page opens, and at
    // some widths its heavier letters gave the headline a second line: on a tablet the form went down under the finger.
    const lit = await page.locator("h1 .fr-kinetic").evaluate((word) => getComputedStyle(word).fontWeight);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const lighting = await page.evaluate(async () => {
      await document.fonts.ready;
      const word = document.querySelector("h1 .fr-kinetic");
      const form = document.querySelector("#enquire");
      const [lights] = word?.getAnimations() ?? [];
      if (word === null || form === null || lights === undefined) throw new Error("no word is lit in the headline");
      lights.pause();
      const at = (moment: number): { readonly weight: string; readonly word: number; readonly form: number } => {
        lights.currentTime = moment;
        return { weight: getComputedStyle(word).fontWeight, word: word.getBoundingClientRect().width, form: form.getBoundingClientRect().y + window.scrollY };
      };
      const ends = [at(0), at(Number(lights.effect?.getComputedTiming().duration))];
      // Once, and then it stays as it is.
      lights.finish();
      return { ends, runs: lights.effect?.getComputedTiming().iterations, after: getComputedStyle(word).fontWeight };
    });
    const [light, heavy] = lighting.ends;
    expect(heavy?.weight, "unlit and lit").not.toBe(light?.weight);
    expect({ word: heavy?.word, form: heavy?.form }, `at ${String(width)} by ${String(height)}`).toEqual({ word: light?.word, form: light?.form });
    expect({ runs: lighting.runs, after: lighting.after }, "lit once, it stays lit, as it is from the start for whoever asks for less motion").toEqual({ runs: 1, after: lit });
    await page.emulateMedia({ reducedMotion: "reduce" });
  }
});
