// The review panel as a client sees it on their own plan: a draft they can send, the plan sent, the venue's request
// for changes with its note, an approval with its note, and a status that could not be checked. At a 1366 laptop's
// window and on a 390 by 844 phone. Taken on the code before the change too: there the panel reads no history (so it
// is not answered), and its new parts are looked for with count(), never waited for.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone", { device: "phone-390" }]];

const SEND_LINE = "This goes to the venue's reviewers by email. You cannot change the layout until they answer, unless you withdraw it.";
const WITHDRAW_LINE = "Takes the layout back from the venue so you can change it. You will need to send it again.";
const CHANGES_NOTE = "Please move the top table back from the fire exit by the stage, and leave 1.5 m around the dance floor.\nThe band needs 4 m by 3 m by the north wall.";
const APPROVED_NOTE = "Approved. The bar opens at 18:30; the hallkeeper will set the room from this plan.";

const line = (n, fromStatus, toStatus, createdAt, note = null) => ({
  id: `00000000-0000-4000-8000-00000000d00${String(n)}`, configurationId: PLAN,
  fromStatus, toStatus, changedByName: "Catherine Tait", note, createdAt,
});
const sentBack = (decision, note) => [
  line(1, "draft", "submitted", "2026-12-16T09:30:00.000Z"),
  line(2, "submitted", "under_review", "2026-12-17T10:00:00.000Z"),
  line(3, "under_review", decision, "2026-12-18T12:15:00.000Z", note),
];

const STATES = [
  { name: "draft", status: "draft", moves: ["submitted"], history: [] },
  { name: "sent", status: "submitted", moves: ["withdrawn"], history: [line(1, "draft", "submitted", "2026-12-19T09:30:00.000Z")], open: true },
  { name: "changes-asked", status: "changes_requested", moves: ["submitted", "draft", "withdrawn"], history: sentBack("changes_requested", CHANGES_NOTE) },
  { name: "approved", status: "approved", moves: [], history: sentBack("approved", APPROVED_NOTE) },
  { name: "could-not-check", failed: true },
];

const text = async (locator) => ((await locator.count()) > 0 ? (await locator.first().innerText()).replace(/\s+/gu, " ").trim() : null);

await photograph(async (session) => {
  const after = session.label === "after";
  const expect = (what, seen, wanted) => {
    if (after && seen !== wanted) throw new Error(`${what} reads ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
  };
  for (const [size, window] of SIZES) {
    for (const state of STATES) {
      const answers = state.failed === true
        ? {
          "GET /configurations/*/review/available-transitions": { status: 503 },
          ...(after ? { "GET /configurations/*/review/history": { json: { data: { configurationId: PLAN, entries: [] } } } } : {}),
        }
        : {
          "GET /configurations/*/review/available-transitions": { json: { data: { configurationId: PLAN, currentStatus: state.status, availableTransitions: state.moves, internalDemoReviewEligible: false } } },
          // Only the panel after the change reads the history.
          ...(after ? { "GET /configurations/*/review/history": { json: { data: { configurationId: PLAN, entries: state.history } } } } : {}),
        };
      await session.open({
        name: `review-${size}-${state.name}`, as: "client", ...window, objects: roundsOfTen(8, PLAN), answers,
        plan: state.status === undefined ? {} : { reviewStatus: state.status },
      }, async (shot) => {
        const { page } = shot;
        const panel = page.getByTestId("submit-for-review-panel");
        if ((await panel.count()) === 0) {
          // Before the change a status that could not be read left no panel at all.
          if (after) throw new Error("the review panel is not there");
          await page.waitForTimeout(1500);
          await shot.take(`review-${size}-${state.name}`, { facts: { panel: "none" } });
          return;
        }
        await panel.waitFor({ state: "visible", timeout: 20000 });
        const summary = panel.locator(".submit-review__summary");
        // The plan as it opens: the panel opens by itself where there is something to do or read.
        const arrived = { expanded: await summary.getAttribute("aria-expanded"), label: await summary.getAttribute("aria-label") };
        if (arrived.expanded !== "true" && (state.open === true || !after)) {
          await summary.click();
        }
        const body = panel.locator(".submit-review__body");
        await body.waitFor({ state: "visible", timeout: 10000 });
        const facts = {
          arrived,
          answer: await text(panel.getByTestId("venue-answer")),
          sendLine: await text(panel.locator(".submit-review__line").first()),
          notice: await text(panel.locator(".submit-review__notice p").first()),
          buttons: await panel.locator(".submit-review__body button").allInnerTexts(),
        };
        if (state.name === "draft") {
          expect("the panel as the draft opens", arrived.expanded, "true");
          expect("the line before Submit", facts.sendLine, SEND_LINE);
        } else if (state.name === "sent") {
          expect("the line beside Withdraw", facts.sendLine, WITHDRAW_LINE);
        } else if (state.name === "changes-asked") {
          expect("the panel as the plan opens", arrived.expanded, "true");
          expect("the venue's answer", facts.answer, `The venue asked for changes 18 December 2026 ${CHANGES_NOTE.replace(/\s+/gu, " ")}`);
        } else if (state.name === "approved") {
          expect("the panel as the plan opens", arrived.expanded, "true");
          expect("the venue's answer", facts.answer, `The venue approved this layout 18 December 2026 ${APPROVED_NOTE}`);
        } else {
          expect("the failure", facts.notice, "Could not check where this layout stands.");
        }
        await shot.take(`review-${size}-${state.name}`, { panel, facts });
      });
    }
  }
});
