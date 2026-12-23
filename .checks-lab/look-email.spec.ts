import { expect, test } from "@playwright/test";
const OUT = process.env.LAB_OUT ?? ".";
const API = "http://localhost:3001";
type Answer = { status?: number; json: unknown } | "none" | undefined;
type Server = (method: string, path: string, body: any, query: URLSearchParams) => Answer;
const ok = (data: unknown): Answer => ({ json: { data } });
const refuse = (status: number, code: string, error: string, details?: unknown): Answer => ({ status, json: { error, code, ...(details === undefined ? {} : { details }) } });
const SIZES = [["1440", 1440, 900], ["390", 390, 844]] as const;
const uuid = (n: string): string => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;

async function open(page: any, at: string, now: string, size: readonly [string, number, number], user: object, server: Server): Promise<void> {
  await page.setViewportSize({ width: size[1], height: size[2] });
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript((user: object) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
  }, user);
  await page.route(`${API}/**`, async (route: any) => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    let body: any = null; try { body = request.postDataJSON(); } catch { body = null; }
    let answer = server(method, url.pathname, body, url.searchParams);
    if (answer === undefined) {
      if (url.pathname === "/notifications/unread-count") answer = ok({ unread: 0 });
      else if (url.pathname === "/notifications") answer = ok([]);
      else if (url.pathname === "/enquiries/reply-alarm") answer = ok({ thresholdHours: 24, overdue: 0, enquiries: [], waiting: 0 });
      else { console.log(`  not staged: ${method} ${url.pathname}`); answer = { status: 404, json: { error: "Not found", code: "NOT_FOUND" } }; }
    }
    if (answer === "none") return route.abort("connectionreset");
    await route.fulfill({ status: answer.status ?? 200, json: answer.json });
  });
  page.on("pageerror", (error: Error) => { console.log(`  PAGE ERROR ${error.message}`); });
  await page.goto(at);
}
async function shot(page: any, name: string, what?: any): Promise<void> {
  if (what !== undefined) await what.scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) console.log(`  ${name}: SIDEWAYS ${wide} px`);
}
const admin = (venueId: string | null, platformRole = "none"): object => ({ id: uuid("d1"), email: "elaine@look.test", role: "admin", platformRole, venueId, name: "Elaine MacGregor" });

for (const size of SIZES) {
  test(`email ${size[0]}`, async ({ page }: any) => {
    const HOLD = uuid("b0b0"), V = uuid("ab"); let reads = 0;
    const notice = { id: uuid("d001"), changeId: null, eventId: null, venueId: V, audienceRole: "admin", recipientUserId: uuid("d1"), title: "Now 1st option: Saturday 15 June 2030, Grand Hall", body: "MacLeod wedding has moved up. The hold ahead of it was released by Moira Stewart.", severity: "attention", actionPath: `/diary?goto=2030-06-15&hold=${HOLD}`, readAt: null, createdAt: "2030-05-01T09:00:00.000Z" };
    await open(page, "/dashboard?view=onboarding", "2030-05-01T10:00:00.000Z", size, admin(V, "admin"), (method, path) => {
      if (path === "/notifications/unread-count") return ok({ unread: 1 });
      if (path === "/notifications") return ok([notice]);
      if (path === "/onboarding/summary") return ok({ organisations: [], workspaces: [], venues: [], memberships: [], invitations: [], auditEvents: [], projects: [], entitlements: [] });
      if (path.endsWith("/promotion-draft")) { reads += 1; return ok({ bookingId: HOLD, to: { name: "Jane MacLeod", email: "jane.macleod@look.test", source: "enquiry" }, subject: "Your date at Trades Hall: Saturday 15 June 2030, Grand Hall", body: `Dear Jane,\n\nYour provisional booking of the Grand Hall on Saturday 15 June 2030 is now 1st option.${reads > 1 ? "\n\nIt is held for you until 20 May." : ""}` }); }
      return undefined;
    });
    const button = page.getByTestId("nav-unread-notifications");
    await button.waitFor();
    const shown = async (want: boolean): Promise<void> => {
      if (((await button.getAttribute("aria-expanded")) === "true") !== want) await button.click();
      await expect(button).toHaveAttribute("aria-expanded", String(want));
      if (want) await page.getByRole("button", { name: /^(Read|Close) the draft/u }).waitFor();
    };
    await shown(true);
    await page.getByRole("button", { name: /Read the draft/u }).click();
    await page.getByRole("textbox", { name: "Email", exact: true }).fill("Dear Jane,\n\nGood news: the Grand Hall is yours if you still want it. Shall we meet on Thursday and settle the menu?");
    await shown(false);
    await shown(true);
    const read = page.getByRole("button", { name: /Read the draft/u }); if (await read.count() > 0) await read.click();
    await page.getByText("The draft has changed since you wrote this.", { exact: false }).waitFor();
    await shot(page, `email-kept-${size[0]}`, page.getByRole("textbox", { name: "Email", exact: true }));
    await page.getByRole("button", { name: /^Mark (as )?read/u }).first().click();
    await shot(page, `email-mark-read-${size[0]}`, page.getByRole("button", { name: /^Keep it/u }));
    await page.getByRole("button", { name: /^Keep it/u }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Account: /u }).first().click();
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page.getByRole("dialog").or(page.getByRole("alertdialog")).first()).toBeVisible();
    await shot(page, `sign-out-${size[0]}`);
  });
}
