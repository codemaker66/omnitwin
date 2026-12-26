// --- pictures only, never committed to the project: every state a person can meet, on a desk and on a phone ----------
import { unreadableText } from "./support/readability.js";

const NO_ROOM: Enquiry = { ...wedding(4, "Morag Sinclair", "2027-05-17"), roomChosen: false };
const LOOKS = process.env["LOOKS"] ?? "looks";
const SERVICE = `(() => {
  window.__internal_ClerkUICtor ??= class {};
  const lay = (place) => { const root = document.createElement("div"); root.className = "cl-rootBox"; place.append(root);
    window.__draw = () => { root.innerHTML = '<div class="cl-cardBox" style="width:25rem;max-width:100%"><div class="cl-card" style="padding:32px;display:grid;gap:16px"><h1 class="cl-headerTitle">Sign in to Venviewer</h1><label class="cl-formFieldLabel">Email address <input class="cl-formFieldInput" name="identifier"></label><button class="cl-formButtonPrimary">Continue</button></div></div>'; }; };
  window.Clerk ??= { loaded: false, client: {}, session: null, user: null, organization: null, addListener: () => () => undefined,
    __internal_lastEmittedResources: { client: {}, session: null, user: null, organization: null },
    load() { return new Promise((done) => { window.__start = () => { this.loaded = true; done(); }; }); },
    mountSignIn: lay, unmountSignIn() {}, mountSignUp: lay, unmountSignUp() {} };
})();`;
const SIZES = [["desk", 1440, 900], ["phone", 390, 844]] as const;

async function look(page: Page, name: string, scope: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${LOOKS}/${name}.png` });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  console.log(`LOOK ${name}: wider than the screen by ${String(wide)}; hard to read: ${JSON.stringify(await unreadableText(page, scope, name))}`);
}

for (const [size, width, height] of SIZES) {
  test(`the open enquiry on ${size}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date(NOW));
    const reads = await openDesk(page);
    reads.venue.answers = "refusal";
    await page.goto("/dashboard?view=enquiries");
    await page.getByRole("button", { name: /^Isla Baird,/u }).click();
    const times = (iso: string): number => reads.asked.filter((asked) => asked === iso).length;
    await expect.poll(() => times("2027-05-16"), { timeout: 20_000 }).toBe(1);
    const facts = async (): Promise<string> => page.locator(".enq-facts").evaluate((list) => [...list.querySelectorAll("dt")]
      .map((label) => `${label.textContent ?? ""} ${String(Math.round(label.getBoundingClientRect().top * 10) / 10)}`).join(", "));
    console.log(`LOOK ${size} labels while the day is read: ${await facts()}; Approve at ${String(await approveTop(page))}`);
    await look(page, `enquiry-${size}-1-day-being-read`, ".enq-panel");
    reads.answer("2027-05-16", "entries");
    const fact = page.locator(".enq-facts__diary dd");
    await expect(fact).toContainText("cannot tell yet");
    console.log(`LOOK ${size} labels with the rooms unread: ${await facts()}; Approve at ${String(await approveTop(page))}`);
    await look(page, `enquiry-${size}-2-rooms-unread`, ".enq-panel");
    await page.getByRole("region", { name: "In the Diary" }).scrollIntoViewIfNeeded();
    await look(page, `enquiry-${size}-3-the-list-with-the-rooms-unread`, ".enq-panel");
    await page.getByRole("button", { name: "Approve…" }).click();
    await expect.poll(() => times("2027-05-16")).toBe(2);
    reads.answer("2027-05-16", "entries");
    const step = page.getByRole("group", { name: "Approve Isla Baird’s enquiry?" });
    await expect(step).toContainText("cannot tell yet");
    await look(page, `enquiry-${size}-4-approve-with-the-rooms-unread`, ".enq-panel");
    reads.venue.answers = "rooms";
    await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
    await expect(step).toContainText("seats 180 for dinner");
    await look(page, `enquiry-${size}-5-approve-once-they-are-read`, ".enq-panel");
    await step.getByRole("button", { name: "Cancel" }).click();
    console.log(`LOOK ${size} labels once the rooms are read: ${await facts()}; Approve at ${String(await approveTop(page))}`);
    await look(page, `enquiry-${size}-6-rooms-read`, ".enq-panel");

    // The day fails as well: nothing names the room.
    reads.venue.answers = "refusal";
    await page.goto("/dashboard?view=enquiries");
    await page.getByRole("button", { name: /^Isla Baird,/u }).click();
    await expect.poll(() => times("2027-05-16"), { timeout: 20_000 }).toBe(3);
    reads.answer("2027-05-16", "fail");
    await expect(page.locator(".enq-facts")).toContainText("Could not be read");
    console.log(`LOOK ${size} labels with nothing read: ${await facts()}; Approve at ${String(await approveTop(page))}`);
    await look(page, `enquiry-${size}-7-neither-read`, ".enq-panel");
    // A guest who chose no room.
    await page.locator(".enq-panel__name").press("j");
    await expect(page.getByRole("region", { name: "Morag Sinclair" })).toBeVisible();
    await expect.poll(() => times("2027-05-17")).toBe(1);
    reads.answer("2027-05-17", "entries");
    await expect(fact).toContainText("cannot tell yet");
    await look(page, `enquiry-${size}-8-no-room-chosen`, ".enq-panel");
    await page.getByRole("region", { name: "In the Diary" }).scrollIntoViewIfNeeded();
    reads.venue.answers = "rooms";
    await page.evaluate(() => { window.dispatchEvent(new Event("online")); });
    await expect(page.locator(".enq-diary__note--held")).toHaveText("How many each room holds has been read now.");
    await look(page, `enquiry-${size}-9-the-list-once-they-are-read`, ".enq-panel");

    // The venue never answers: first the page waits for it, then it gives it up.
    reads.venue.answers = "nothing";
    await page.goto("/dashboard?view=enquiries");
    await page.getByRole("button", { name: /^Isla Baird,/u }).click();
    await expect.poll(() => times("2027-05-16"), { timeout: 20_000 }).toBe(4);
    reads.answer("2027-05-16", "entries");
    const waits = await expect(fact).toHaveText("Reading the venue’s rooms…", { timeout: 3_000 }).then(() => true, () => false);
    if (waits) { console.log(`LOOK ${size} labels while the rooms are waited for: ${await facts()}; Approve at ${String(await approveTop(page))}`); await look(page, `enquiry-${size}-10-rooms-waited-for`, ".enq-panel"); }
    else console.log(`LOOK ${size}: the five seconds were over before the picture`);
    await expect(fact).toContainText("cannot tell yet", { timeout: 10_000 });
    console.log(`LOOK ${size} labels once the rooms are given up: ${await facts()}; Approve at ${String(await approveTop(page))}`);
  });

  test(`the form that comes late on ${size}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    // The service's two scripts are played: it starts when it is told to, lays an empty place, and draws a form in it when it is told to.
    await page.route("https://clerk.silent.test/**", async (route) => {
      if (route.request().resourceType() !== "script") return;
      await route.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body: SERVICE });
    });
    for (const [name, address, waits] of [["login", "/login", "Loading secure sign-in."], ["register", "/register", "Loading secure account creation."]] as const) {
      await page.goto(address);
      await expect(page.getByText(waits, { exact: true })).toBeVisible();
      await page.waitForFunction(() => "__start" in window, null, { timeout: 20_000 });
      await page.evaluate(() => { (window as unknown as { __start: () => void }).__start(); });
      await page.waitForFunction(() => "__draw" in window, null, { timeout: 20_000 });
      await expect(page.getByText(waits, { exact: true })).toBeVisible();
      await look(page, `${name}-${size}-4-started-and-no-form-yet`, "body");
      await page.evaluate(() => { (window as unknown as { __draw: () => void }).__draw(); });
      await expect(page.locator("input[name=identifier]")).toBeVisible();
      await expect(page.getByText(waits, { exact: true })).toHaveCount(0);
      await look(page, `${name}-${size}-5-the-form`, "body");
      // The form is laid out by the panel itself, as it was before it had a place of its own.
      console.log(`LOOK ${name} ${size}: the form in its place and straight in the panel: ${await page.evaluate(() => {
        const box = (): string => { const { x, y, width: w, height: h } = document.querySelector(".cl-rootBox")?.getBoundingClientRect() ?? new DOMRect(); return [x, y, w, h].map((n) => Math.round(n * 10) / 10).join(" "); };
        const inPlace = box(); const host = document.querySelector("[data-clerk-component]"), panel = document.querySelector(".auth-page__form-shell");
        if (host !== null && panel !== null) panel.append(host);
        return `${inPlace} | ${box()}`;
      })}`);
    }
  });

  test(`the pages that wait for the sign-in service on ${size}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    let silent = true;
    // This build names a service of its own: held open it never answers, refused it says that it cannot start.
    await page.route("https://clerk.silent.test/**", async (route) => { if (!silent) await route.abort(); });
    await page.clock.install();
    const pages = [
      ["login", "/login", "Loading secure sign-in.", "Secure sign-in is unavailable."],
      ["register", "/register", "Loading secure account creation.", "Secure account creation is unavailable."],
      ["consent", "/oauth-consent?client_id=client_test&redirect_uri=https%3A%2F%2Fexample.test%2Fback&scope=profile", "Loading secure consent.", "Consent screen unavailable."],
      ["desk", "/dashboard", "Checking access…", null],
    ] as const;
    for (const [name, address, waits, fails] of pages) {
      silent = true;
      await page.goto(address);
      await expect(page.getByText(waits, { exact: true })).toBeVisible();
      await look(page, `${name}-${size}-1-waiting`, "body");
      const said = page.getByText(/^(?:This is taking longer than usual\.|Secure .* is unavailable\.|Consent screen unavailable\.)$/u);
      await page.clock.fastForward(25_000);
      const again = page.getByRole("button", { name: "Try again" });
      // The loader has 15 seconds for a script it asks for itself, 30 for one that was asked for ahead: either may be said here.
      await expect(said).toBeVisible();
      console.log(`LOOK ${name} ${size}: after 25 s it says: ${await said.innerText()}`);
      const box = await again.boundingBox();
      for (let press = 0; press < 20 && !(await again.evaluate((button) => button === document.activeElement)); press += 1) await page.keyboard.press("Tab");
      console.log(`LOOK ${name} ${size}: Try again is ${String(box?.width)} by ${String(box?.height)}, the keyboard reaches it: ${String(await again.evaluate((button) => button === document.activeElement))}`);
      await look(page, `${name}-${size}-2-long`, "body");
      silent = false;
      await page.keyboard.press("Enter");
      if (fails === null) {
        // Nobody can sign in, so the guard sends the person to the sign-in page, which says so.
        await expect(page.getByText("Secure sign-in is unavailable.", { exact: true })).toBeVisible({ timeout: 20_000 });
        continue;
      }
      await expect(page.getByText(fails, { exact: true })).toBeVisible({ timeout: 20_000 });
      const failedBox = await again.boundingBox();
      console.log(`LOOK ${name} ${size}: Try again after a long wait at ${String(box?.x)} ${String(box?.y)}, once the service cannot start at ${String(failedBox?.x)} ${String(failedBox?.y)}; ${String(await said.count())} line says so`);
      await look(page, `${name}-${size}-3-cannot-start`, "body");
    }
  });
}
