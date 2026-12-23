import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { chooseOption, countHands, expectInsideTarget, refusedOrigins, settledHands, typeDateOrTime, type JobTarget } from "../support/hands.js";

// ---------------------------------------------------------------------------
// Checks of the hand counter, on pages answered from a string at an address on
// this machine: no app, no API, no database. They show what the counter counts
// and, with faults planted on purpose, that it can fail: an extra click is
// counted, a mailto: link is recorded as leaving, and a count over its target
// fails. They are kept out of the journey files, so a run of the journeys is
// still one case for each job.
// ---------------------------------------------------------------------------

/** An address on this machine where nothing listens: every page here is answered below, from a string. */
const HOME = "http://127.0.0.1:5199";
const ELSEWHERE = "https://elsewhere.example.test";
/** Another program on this machine: the browser may reach it, but opening it is leaving the app. */
const OTHER_APP = "http://127.0.0.1:5198";

async function open(context: BrowserContext, page: Page, body: string): Promise<void> {
  await context.route(`${HOME}/**`, async (route) => {
    await route.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8"><title>The hand counter</title>${body}` });
  });
  await page.goto(`${HOME}/`);
}

function job(clicks: number | null, fields: number | null): JobTarget {
  return { n: 1, job: "A job on a page of its own", target: { clicks, fields, words: "as the check says" }, reading: "Set by the check.", pin: null };
}

/** A button that says how often it was pressed. */
const BUTTON = `<button type="button" onclick="this.dataset.pressed = String(Number(this.dataset.pressed || 0) + 1)">Save</button>`;

test.beforeEach(async ({ context }) => {
  // HOME is the app here: a page opened anywhere else is leaving it.
  await countHands(context, HOME);
});

test.describe("what a click is", () => {
  test("one press of a button is one click", async ({ context, page }) => {
    await open(context, page, BUTTON);
    await page.getByRole("button", { name: "Save" }).click();
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });
  });

  test("a drag is one click, however far it travels", async ({ context, page }) => {
    await open(context, page, `<div id="pad" style="width:320px;height:120px;background:#ddd;touch-action:none">Drag me</div>`);
    const box = await page.locator("#pad").boundingBox();
    if (box === null) throw new Error("the pad is not on the page");
    await page.mouse.move(box.x + 40, box.y + 60);
    await page.mouse.down();
    await page.mouse.move(box.x + 240, box.y + 60, { steps: 5 });
    await page.mouse.up();
    expect((await settledHands(context)).clicks).toBe(1);
  });

  test("pressing a label is one click, though the browser clicks the box it names as well", async ({ context, page }) => {
    await open(context, page, `<label><input type="checkbox"> Send a copy to the office</label>`);
    await page.getByText("Send a copy to the office").click();
    await expect(page.getByRole("checkbox")).toBeChecked();
    expect((await settledHands(context)).clicks).toBe(1);
  });

  test("Enter on a button is one click, not the key and then the click it raises", async ({ context, page }) => {
    await open(context, page, BUTTON);
    const save = page.getByRole("button", { name: "Save" });
    await save.focus();
    await page.keyboard.press("Enter");
    await expect(save).toHaveAttribute("data-pressed", "1");
    expect((await settledHands(context)).clicks).toBe(1);
  });

  test("Space on a control is one click, and Space on the page itself is none", async ({ context, page }) => {
    await open(context, page, BUTTON);
    await page.keyboard.press("Space");
    expect((await settledHands(context)).clicks).toBe(0);
    const save = page.getByRole("button", { name: "Save" });
    await save.focus();
    await page.keyboard.press("Space");
    await expect(save).toHaveAttribute("data-pressed", "1");
    expect((await settledHands(context)).clicks).toBe(1);
  });

  test("a chord is one click, and so is a bare shortcut key pressed outside any field", async ({ context, page }) => {
    await open(context, page, BUTTON);
    await page.keyboard.press("Control+k");
    expect((await settledHands(context)).clicks).toBe(1);
    await page.keyboard.press("g");
    expect((await settledHands(context)).clicks).toBe(2);
  });

  test("a choice in a select is one click", async ({ context, page }) => {
    await open(context, page, `<label>Room <select><option>Grand Hall</option><option>Saloon</option></select></label>`);
    await chooseOption(context, page.getByLabel("Room"), "Saloon");
    await expect(page.getByLabel("Room")).toHaveValue("Saloon");
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });
  });

  test("planted: a choice Playwright sets by script outside chooseOption counts nothing, as any script's would", async ({ context, page }) => {
    await open(context, page, `<label>Room <select><option>Grand Hall</option><option>Saloon</option></select></label>`);
    await page.getByLabel("Room").selectOption("Saloon");
    await expect(page.getByLabel("Room")).toHaveValue("Saloon");
    expect(await settledHands(context)).toEqual({ clicks: 0, fields: 0, left: [] });
  });

  test("planted: a change a script raises on a select is no click", async ({ context, page }) => {
    await open(context, page, `<label>Room <select><option>Grand Hall</option><option>Saloon</option></select></label>
      <button type="button" onclick="const room = document.querySelector('select'); room.value = 'Saloon'; room.dispatchEvent(new Event('change', { bubbles: true }));">Choose for me</button>`);
    await page.getByRole("button", { name: "Choose for me" }).click();
    await expect(page.getByLabel("Room")).toHaveValue("Saloon");
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });
  });

  test("planted: choosing a radio button with an arrow key is one click, and the change it raises is not counted again", async ({ context, page }) => {
    await open(context, page, `<fieldset><legend>Layout</legend><label><input type="radio" name="layout" value="banquet" checked> Banquet</label><label><input type="radio" name="layout" value="theatre"> Theatre</label></fieldset>`);
    await page.getByLabel("Banquet").focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByLabel("Theatre")).toBeChecked();
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });
  });

  test("pressing a radio button is one click", async ({ context, page }) => {
    await open(context, page, `<label><input type="radio" name="layout" value="banquet"> Banquet</label><label><input type="radio" name="layout" value="theatre"> Theatre</label>`);
    await page.getByLabel("Theatre").check();
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });
  });

  test("a click a script raises is not a hand's, though the page acts on it", async ({ context, page }) => {
    await open(context, page, BUTTON);
    await page.evaluate(() => { document.querySelector("button")?.click(); });
    await expect(page.getByRole("button", { name: "Save" })).toHaveAttribute("data-pressed", "1");
    expect((await settledHands(context)).clicks).toBe(0);
  });

  test("a reload and a second tab lose nothing", async ({ context, page }) => {
    await open(context, page, BUTTON);
    await page.getByRole("button", { name: "Save" }).click();
    await page.reload();
    await page.getByRole("button", { name: "Save" }).click();
    const second = await context.newPage();
    await second.goto(`${HOME}/second`);
    await second.getByRole("button", { name: "Save" }).click();
    expect((await settledHands(context)).clicks).toBe(3);
  });
});

test.describe("what a typed field is", () => {
  test("a field edited twice is one typed field, and a second field is a second", async ({ context, page }) => {
    await open(context, page, `<label>Name <input type="text"></label><label>Note <textarea></textarea></label>`);
    await page.getByLabel("Name").fill("Fraser");
    await page.getByLabel("Name").pressSequentially(" wedding");
    expect(await settledHands(context)).toEqual({ clicks: 0, fields: 1, left: [] });
    await page.getByLabel("Note").fill("Rang at ten.\nWill ring back.");
    expect(await settledHands(context)).toEqual({ clicks: 0, fields: 2, left: [] });
  });

  test("letters typed in a field are no clicks, and Enter in a field of one line is one", async ({ context, page }) => {
    await open(context, page, `<label>Find <input type="text"></label><label>Note <textarea></textarea></label>`);
    await page.getByLabel("Find").pressSequentially("5 jun 27 g");
    expect(await settledHands(context)).toEqual({ clicks: 0, fields: 1, left: [] });
    await page.keyboard.press("Enter");
    expect((await settledHands(context)).clicks).toBe(1);
    await page.getByLabel("Note").focus();
    await page.keyboard.press("Enter");
    expect((await settledHands(context)).clicks).toBe(1);
  });

  test("a date and time field counts when it is typed, and once however often it is set", async ({ context, page }) => {
    await open(context, page, `<label>Starts <input type="datetime-local"></label>`);
    await typeDateOrTime(context, page.getByLabel("Starts"), "2031-06-17T14:00");
    await typeDateOrTime(context, page.getByLabel("Starts"), "2031-06-17T15:00");
    expect(await settledHands(context)).toEqual({ clicks: 0, fields: 1, left: [] });
  });

  test("planted: a date Playwright sets by script outside typeDateOrTime counts nothing, as any script's would", async ({ context, page }) => {
    await open(context, page, `<label>Starts <input type="datetime-local"></label>`);
    await page.getByLabel("Starts").fill("2031-06-17T14:00");
    expect(await settledHands(context)).toEqual({ clicks: 0, fields: 0, left: [] });
  });

  test("planted: an input a script raises in a field is no typed field", async ({ context, page }) => {
    await open(context, page, `<label>Name <input type="text"></label>
      <button type="button" onclick="const name = document.querySelector('input'); name.value = 'Fraser'; name.dispatchEvent(new Event('input', { bubbles: true }));">Fill it in for me</button>`);
    await page.getByRole("button", { name: "Fill it in for me" }).click();
    await expect(page.getByLabel("Name")).toHaveValue("Fraser");
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });
  });

  test("a tick box is a click and never a typed field", async ({ context, page }) => {
    await open(context, page, `<label><input type="checkbox"> Joint first option</label>`);
    await page.getByRole("checkbox").check();
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });
  });
});

test.describe("what leaving the product is", () => {
  test("a telephone link is recorded as leaving, by its kind and not the number", async ({ context, page }) => {
    await open(context, page, `<a href="tel:+441410000000">Ring the client</a>`);
    await page.getByRole("link", { name: "Ring the client" }).click();
    expect((await settledHands(context)).left).toEqual(["opened tel:"]);
  });

  test("a link to another origin is recorded as leaving", async ({ context, page }) => {
    await open(context, page, `<a href="${ELSEWHERE}/mail">Open the mail app</a>`);
    await page.getByRole("link", { name: "Open the mail app" }).click();
    await expect.poll(async () => (await settledHands(context)).left).toEqual([`opened ${ELSEWHERE}`]);
  });

  test("planted: a link to another program on this machine is recorded as leaving, though the browser may reach it", async ({ context, page }) => {
    await open(context, page, `<a href="${OTHER_APP}/">Open the other program</a>`);
    await page.getByRole("link", { name: "Open the other program" }).click();
    await expect.poll(async () => (await settledHands(context)).left).toEqual([`opened ${OTHER_APP}`]);
  });

  test("planted: a page sent by script to another program on this machine is recorded as leaving", async ({ context, page }) => {
    await open(context, page, `<button type="button" onclick="window.location.assign('${OTHER_APP}/inbox')">Go to the other program</button>`);
    await page.getByRole("button", { name: "Go to the other program" }).click();
    await expect.poll(async () => (await settledHands(context)).left).toEqual([`opened ${OTHER_APP}`]);
  });

  test("a new window on another origin is recorded as leaving", async ({ context, page }) => {
    await open(context, page, `<button type="button" onclick="window.open('${ELSEWHERE}/compose')">Write in the mail app</button>`);
    await page.getByRole("button", { name: "Write in the mail app" }).click();
    await expect.poll(async () => (await settledHands(context)).left).toEqual([`opened ${ELSEWHERE}`]);
  });

  test("a write to the clipboard is recorded as leaving", async ({ context, page }) => {
    await open(context, page, `<button type="button" onclick="navigator.clipboard.writeText('the proposal link').catch(() => undefined)">Copy the link</button>`);
    await page.getByRole("button", { name: "Copy the link" }).click();
    expect((await settledHands(context)).left).toEqual(["wrote to the clipboard"]);
  });

  test("a picture or a request from another origin is refused before it leaves, and is not the person leaving", async ({ context, page }) => {
    await open(context, page, `<img alt="" src="${ELSEWHERE}/pixel.png"><p id="said"></p>
      <script>fetch("${ELSEWHERE}/beacon").then(() => "answered", () => "refused").then((said) => { document.getElementById("said").textContent = said; });</script>`);
    await expect(page.locator("#said")).toHaveText("refused");
    expect(refusedOrigins(context)).toEqual([ELSEWHERE]);
    expect((await settledHands(context)).left).toEqual([]);
  });
});

test.describe("a redirect is checked before the browser follows it", () => {
  // A real server at HOME, because the gap is the browser following a server's redirect by itself: Playwright's
  // routing sees only a request's first address. Pages answered from a string never reach a server.
  let server: Server;
  const PAGE = `<!doctype html><meta charset="utf-8"><title>Old addresses</title>
    <a href="/away">Follow the old address</a>
    <a href="/hop">Take the long way</a>
    <a href="/here">Go round to this page</a>
    <button type="button" onclick="fetch('/away-quietly').then(() => 'answered', () => 'refused').then((said) => { document.getElementById('said').textContent = said; })">Ask the old address</button>
    <p id="said"></p>`;

  test.beforeAll(async () => {
    server = createServer((request, response) => {
      const path = request.url ?? "/";
      const sendOn = (location: string): void => { response.writeHead(302, { location }); response.end(); };
      if (path === "/away") sendOn(`${ELSEWHERE}/landed`);
      else if (path === "/away-quietly") sendOn(`${ELSEWHERE}/beacon`);
      else if (path === "/hop") sendOn("/away");
      else if (path === "/here") sendOn("/old-addresses?again");
      else {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end(PAGE);
      }
    });
    await new Promise<void>((listening) => { server.listen(Number(new URL(HOME).port), "127.0.0.1", listening); });
  });

  test.afterAll(async () => {
    await new Promise<void>((closed) => { server.close(() => { closed(); }); });
  });

  /** Every address the browser itself asked for, redirect hops among them. */
  function asked(context: BrowserContext): string[] {
    const urls: string[] = [];
    context.on("request", (request) => { urls.push(request.url()); });
    return urls;
  }

  test("planted: a page on this machine that sends the browser to another origin is stopped there, and is the person leaving", async ({ context, page }) => {
    const urls = asked(context);
    await page.goto(`${HOME}/old-addresses`);
    await page.getByRole("link", { name: "Follow the old address" }).click();
    await expect.poll(async () => (await settledHands(context)).left).toEqual([`opened ${ELSEWHERE}`]);
    expect(urls.filter((url) => url.startsWith(ELSEWHERE))).toEqual([]);
  });

  test("planted: a request on this machine redirected to another origin is refused, and is not the person leaving", async ({ context, page }) => {
    const urls = asked(context);
    await page.goto(`${HOME}/old-addresses`);
    await page.getByRole("button", { name: "Ask the old address" }).click();
    await expect(page.locator("#said")).toHaveText("refused");
    expect(refusedOrigins(context)).toEqual([ELSEWHERE]);
    expect((await settledHands(context)).left).toEqual([]);
    expect(urls.filter((url) => url.startsWith(ELSEWHERE))).toEqual([]);
  });

  test("planted: a redirect that stays on this machine for one hop and then leaves is stopped before the browser takes the first", async ({ context, page }) => {
    const urls = asked(context);
    await page.goto(`${HOME}/old-addresses`);
    await page.getByRole("link", { name: "Take the long way" }).click();
    await expect.poll(async () => (await settledHands(context)).left).toEqual([`opened ${ELSEWHERE}`]);
    expect(urls.filter((url) => url.startsWith(ELSEWHERE))).toEqual([]);
    expect(urls.filter((url) => url.endsWith("/away"))).toEqual([]);
  });

  test("a redirect that stays on this machine is followed as the browser would", async ({ context, page }) => {
    await page.goto(`${HOME}/old-addresses`);
    await page.getByRole("link", { name: "Go round to this page" }).click();
    await expect(page).toHaveURL(`${HOME}/old-addresses?again`);
    await expect(page.getByRole("link", { name: "Follow the old address" })).toBeVisible();
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: [] });
  });
});

test.describe("answers still on their way", () => {
  // A real server at HOME again: the answers a journey can end on are the ones fetched, not those given from a string.
  let server: Server;
  /** Asks eight at a time, again as each is answered, and says how many were. */
  const ASKING = `<!doctype html><meta charset="utf-8"><title>Always asking</title><p id="said">0</p>
    <script>
      const said = document.getElementById("said");
      const ask = () => fetch("/again", { cache: "no-store" }).then((answer) => answer.text()).then(() => { said.textContent = String(Number(said.textContent) + 1); return ask(); });
      for (let each = 0; each < 8; each += 1) void ask();
    </script>`;
  const BROKEN = `<!doctype html><meta charset="utf-8"><title>Broken off</title><p id="said"></p>
    <script>fetch("/broken").then((answer) => answer.text()).then(() => "answered", () => "failed").then((words) => { document.getElementById("said").textContent = words; });</script>`;

  test.beforeAll(async () => {
    server = createServer((request, response) => {
      const path = request.url ?? "/";
      if (path === "/broken") {
        response.writeHead(200, { "content-type": "text/plain", "content-length": "4000" });
        response.write("half of it", () => { response.destroy(); });
        return;
      }
      response.writeHead(200, { "content-type": path === "/again" ? "text/plain" : "text/html; charset=utf-8" });
      response.end(path === "/again" ? "x".repeat(20_000) : path === "/breaks-off" ? BROKEN : ASKING);
    });
    await new Promise<void>((listening) => { server.listen(Number(new URL(HOME).port), "127.0.0.1", listening); });
  });

  test.afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((closed) => { server.close(() => { closed(); }); });
  });

  test("a journey that ends while its page is still asking is not failed for an answer it can no longer read", async ({ browser }) => {
    // Twenty endings: which answer is on its way as the context closes is chance.
    for (let ending = 0; ending < 20; ending += 1) {
      const context = await browser.newContext({ serviceWorkers: "block" });
      await countHands(context, HOME);
      const page = await context.newPage();
      await page.goto(`${HOME}/always-asking`);
      await expect(page.locator("#said")).not.toHaveText("0");
      await context.close();
    }
  });

  test("an answer that breaks off in the middle of a journey is still a failed request for the page", async ({ page }) => {
    await page.goto(`${HOME}/breaks-off`);
    await expect(page.locator("#said")).toHaveText("failed");
  });
});

test.describe("planted faults: the instrument can fail", () => {
  test("a count inside its target passes, is attached to the case and is written to the report as a pass", async ({ context, page }, testInfo) => {
    await open(context, page, BUTTON);
    await page.getByRole("button", { name: "Save" }).click();
    const report = testInfo.outputPath("journeys.json");
    await expectInsideTarget(context, testInfo, job(1, 0), report);
    expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject([{ n: 1, status: "pass", clicks: 1, fields: 0, left: [], target: { clicks: 1, fields: 0 } }]);
    expect(testInfo.attachments.map((attachment) => attachment.name)).toContain("hands");
  });

  test("planted: one click more than the job needs is counted, and the journey fails over its target", async ({ context, page }, testInfo) => {
    await open(context, page, BUTTON);
    const save = page.getByRole("button", { name: "Save" });
    await save.click();
    // The fault: a second press the job did not need.
    await save.click();
    expect((await settledHands(context)).clicks).toBe(2);
    const report = testInfo.outputPath("journeys.json");
    await expect(expectInsideTarget(context, testInfo, job(1, 0), report)).rejects.toThrow(/2 clicks, and the target is 1/u);
    expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject([{ n: 1, status: "fail", clicks: 2 }]);
  });

  test("planted: a mailto: link is recorded as leaving, and the journey fails though its count is inside the target", async ({ context, page }, testInfo) => {
    // The fault: the reply is written in the person's own mail program.
    await open(context, page, `<a href="mailto:guest@example.test?subject=Your%20date">Email the guest</a>`);
    await page.getByRole("link", { name: "Email the guest" }).click();
    expect(await settledHands(context)).toEqual({ clicks: 1, fields: 0, left: ["opened mailto:"] });
    const report = testInfo.outputPath("journeys.json");
    await expect(expectInsideTarget(context, testInfo, job(2, 0), report)).rejects.toThrow(/the job left the product: opened mailto:/u);
    // The report keeps the kind of address, never the guest's own.
    expect(readFileSync(report, "utf8")).not.toContain("guest@example.test");
    expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject([{ status: "fail", left: ["opened mailto:"] }]);
  });

  test("planted: a typed field the target does not allow fails the journey", async ({ context, page }, testInfo) => {
    await open(context, page, `<label>Decision date <input type="date"></label>${BUTTON}`);
    // The fault: a date the venue's rule should have filled is typed by hand.
    await typeDateOrTime(context, page.getByLabel("Decision date"), "2031-06-20");
    await page.getByRole("button", { name: "Save" }).click();
    const report = testInfo.outputPath("journeys.json");
    await expect(expectInsideTarget(context, testInfo, job(3, 0), report)).rejects.toThrow(/1 typed fields, and the target is 0/u);
  });

  test("planted: a pinned path that takes one click more fails while still inside its target", async ({ context, page }, testInfo) => {
    await open(context, page, BUTTON);
    const save = page.getByRole("button", { name: "Save" });
    await save.click();
    await save.click();
    const pinned: JobTarget = { ...job(3, 1), pin: { clicks: 1, fields: 0, path: "one press of Save" } };
    await expect(expectInsideTarget(context, testInfo, pinned, testInfo.outputPath("journeys.json")))
      .rejects.toThrow(/this path \(one press of Save\) is pinned at 1 \+ 0 and measured 2 \+ 0/u);
  });
});
