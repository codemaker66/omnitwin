import { expect, type Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// The plan's picture, for the cases that press Send.
//
// Send saves the layout, draws the plan from above, sends the venue that
// picture, and only then opens the form (components/editor/send-layout-flow.ts).
// The drawing is the long part of it on a hosted runner, which has no graphics
// card. A case that asked for the form alone gave the whole of it one limit, and
// when the drawing took longer it said only that there was no form.
//
// So a case stands in for the venue here, waits for the picture by name, and
// then for the form.
// ---------------------------------------------------------------------------

/** How long a hosted runner may take to draw the plan. Measured there; it leaves a case well inside its thirty seconds. */
const DRAWN_WITHIN_MS = 12_000;

const received = new WeakMap<Page, unknown[]>();

/** Takes the plan's pictures at `address` in the venue's place, and answers each with the layout. */
export async function takePlanPictures(page: Page, address: string, layout: unknown): Promise<void> {
  const pictures: unknown[] = [];
  received.set(page, pictures);
  await page.route(address, (route) => {
    const sent = route.request().postDataJSON() as { readonly thumbnailUrl?: unknown } | null;
    pictures.push(sent?.thumbnailUrl);
    void route.fulfill({ json: { data: layout } });
  });
}

/** Waits until the one press of Send has drawn the plan and the venue has its picture. */
export async function expectPlanPictureSent(page: Page): Promise<void> {
  const pictures = received.get(page);
  if (pictures === undefined) throw new Error("Nothing takes the plan's picture on this page: call takePlanPictures first");
  await expect.poll(() => pictures.length, { message: "Send has drawn the plan and sent the venue its picture", timeout: DRAWN_WITHIN_MS }).toBe(1);
  expect(pictures[0]).toMatch(/^data:image\/jpeg;base64,\S/u);
}
