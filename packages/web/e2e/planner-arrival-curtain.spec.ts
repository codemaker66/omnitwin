import { expect, test } from "@playwright/test";
import { API, CONFIG_ID, RECEPTION_ROOM_SPACE, VENUE, stubPlannerBootstrap } from "./support/plan-bootstrap.js";

// T-866, AL1: on a saved layout's address the planner reads the layout first and its room after. While the room is
// still being read the canvas draws the plain fallback scene, and those frames must not lift the arrival's curtain:
// it lifts on the known room's own frames. Here the room's read is held open until the canvas has had seconds to
// draw, then let go.
test("holds the arrival curtain on a saved layout's address until its room is read, then lifts", async ({ page }) => {
  test.setTimeout(90_000);
  // A room with no capture: its welcome (which takes the arrival over by design) does not come into it.
  await stubPlannerBootstrap(page, true);
  const room = { ...RECEPTION_ROOM_SPACE, name: "Uncaptured room", slug: "uncaptured-room" };
  let roomAsked = false;
  let letRoomGo: () => void = () => undefined;
  const roomHeld = new Promise<void>((resolve) => { letRoomGo = resolve; });
  // Registered after the stub, so it answers the room's read first.
  await page.route(`${API}/venues/${VENUE.id}/spaces/${RECEPTION_ROOM_SPACE.id}`, async (route) => {
    roomAsked = true;
    await roomHeld;
    await route.fulfill({ json: { data: room } });
  });

  await page.goto(`/plan/${CONFIG_ID}`);
  const curtain = page.getByTestId("planner-threshold");
  await expect(curtain).toBeVisible();
  await expect.poll(() => roomAsked, { timeout: 30_000 }).toBe(true);
  // The canvas is up and drawing behind the curtain while the room is unknown.
  await expect(page.locator("canvas").first()).toBeAttached({ timeout: 30_000 });
  await page.waitForTimeout(4_000);
  await expect(curtain).toHaveAttribute("data-revealing", "false");

  letRoomGo();
  // The room is read: its own frames lift the curtain. The gate lifted it, not the 16 s ceiling, whatever the runner's
  // speed: the arrival's announcer, which outlasts the curtain, says which (data-lift-cause).
  await expect(curtain).toBeHidden({ timeout: 20_000 });
  await expect(page.locator(".vv-arrival__announce")).toHaveAttribute("data-lift-cause", "gate");
});
