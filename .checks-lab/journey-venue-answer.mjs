// The review panel as a client sees it on their own plan: a draft they can send, the plan sent, the venue's request
// for changes with its note, an approval with its note, a status that could not be checked, the plan sent with the
// keyboard over a slow answer, a send refused by the API, and the plan taken back with the keyboard. At a 1366 laptop's
// window and on a 390 by 844 phone; and a draft as the venue's administrator sees it, at the laptop's window. Taken on
// the code before the change too: there the panel reads no history (so it is not answered), and its new parts are
// looked for with count(), never waited for.
//
// Where a press is made with the keyboard, where the browser holds the keyboard is read every quarter of a second
// while the press works and once its answer is drawn: "the page" when no control has it.
import { photograph, roundsOfTen, PLAN } from "./frames-lib.mjs";
const { DEVICES } = await import("./planner-lib.mjs");

DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 } };
const SIZES = [["desk", { viewport: [1366, 641] }], ["phone", { device: "phone-390" }]];

const SEND_LINE = "This goes to the venue's reviewers by email. You cannot change the layout while they have it, or after they approve it. Until they answer, you can withdraw it.";
const SEND_LINE_NOT_HELD = "This goes to the venue's reviewers by email. Until they answer, you can withdraw it.";
const WITHDRAW_LINE = "Takes the layout back from the venue so you can change it. You will need to send it again.";
const CHANGES_NEXT = "Make the changes they asked for, then send it again.";
const WITHDRAWN = "Taken back from the venue. You can change the layout now.";
const SENT = "Sent to the venue's reviewers. Their answer will show here when the plan is next opened.";
const REFUSED = "The layout has not gone to the venue: its review had already moved on, in another tab or at the venue.";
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
const gates = (currentStatus, availableTransitions) => ({ json: { data: { configurationId: PLAN, currentStatus, availableTransitions, internalDemoReviewEligible: false } } });
/** The submit route's answer: the version it made and where the review now stands (SubmitResponseSchema). */
const SUBMITTED = { json: { data: {
  created: true, reviewStatus: "submitted", notificationPolicy: "team_requested",
  snapshot: { id: "00000000-0000-4000-8000-00000000e001", configurationId: PLAN, version: 1, diagramUrl: null, pdfUrl: null,
    sourceHash: "a".repeat(64), createdAt: "2026-12-21T10:00:00.000Z", createdBy: null, approvedAt: null, approvedBy: null },
} } };
/** The route's own refusal of a send from a state the layout has left (configuration-reviews.ts). */
const CANNOT_SUBMIT = { status: 409, json: { error: "Cannot submit from state 'submitted'", code: "INVALID_TRANSITION", currentStatus: "submitted" } };

const STATES = [
  { name: "draft", status: "draft", moves: ["submitted"], history: [] },
  { name: "sent", status: "submitted", moves: ["withdrawn"], history: [line(1, "draft", "submitted", "2026-12-19T09:30:00.000Z")], open: true },
  { name: "changes-asked", status: "changes_requested", moves: ["submitted", "draft", "withdrawn"], history: sentBack("changes_requested", CHANGES_NOTE) },
  { name: "approved", status: "approved", moves: [], history: sentBack("approved", APPROVED_NOTE) },
  { name: "could-not-check", failed: true },
  // Submit pressed with the keyboard; the API takes a few seconds to answer.
  { name: "keyboard-submit", status: "draft", moves: ["submitted"], history: [], press: "submit", answer: { ...SUBMITTED, delayMs: 3500 } },
  // Submit pressed with the keyboard, refused: another tab had sent it. The layout is read again and found sent.
  { name: "refused", status: "draft", moves: ["submitted"], history: [], press: "submit", answer: { ...CANNOT_SUBMIT, delayMs: 1500 }, readAgainAs: ["submitted", ["withdrawn"]] },
  // The plan sent, then taken back with the keyboard: what is said where Withdraw was pressed.
  { name: "taken-back", status: "submitted", moves: ["withdrawn"], history: [line(1, "draft", "submitted", "2026-12-19T09:30:00.000Z")], open: true, press: "withdraw",
    answer: { json: { data: { reviewStatus: "withdrawn" } }, delayMs: 2500 } },
  // The venue's own administrator, whom the review never holds back: a draft, at the desk only.
  { name: "draft-as-venue-admin", status: "draft", moves: ["submitted"], history: [], as: "admin", deskOnly: true },
];

const text = async (locator) => ((await locator.count()) > 0 ? (await locator.first().innerText()).replace(/\s+/gu, " ").trim() : null);
/** Where the browser holds the keyboard: the control's name, or "the page". */
const KEYBOARD = () => {
  const held = document.activeElement;
  if (held === null || held === document.body) return "the page";
  return held.getAttribute("aria-label") ?? (held.textContent ?? "").trim().replace(/\s+/gu, " ").slice(0, 60) ?? held.tagName;
};

/** Presses `button` with the keyboard and reads where the keyboard is until `done()`, then once more after the page has drawn. */
async function pressWithKeyboard(page, button, done, busyFile) {
  await button.focus();
  const before = await page.evaluate(KEYBOARD);
  await page.keyboard.press("Enter");
  const working = [];
  const spoken = new Set();
  let busy = null;
  const began = Date.now();
  while (!(await done()) && Date.now() - began < 20000) {
    working.push(await page.evaluate(KEYBOARD));
    const words = await text(page.locator("[data-testid=review-working]"));
    if (words !== null && words !== "") spoken.add(words);
    // One picture of the press at work, taken as it is (the page never goes quiet while it works).
    if (busy === null && Date.now() - began > 700) {
      busy = await page.locator(".submit-review__body button[aria-busy='true']").count();
      await page.screenshot({ path: busyFile, animations: "disabled", timeout: 30000 });
    }
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(600);
  return { before, working, after: await page.evaluate(KEYBOARD), spoken: [...spoken], busyButtons: busy };
}

await photograph(async (session) => {
  const after = session.label === "after";
  const expect = (what, seen, wanted) => {
    if (after && JSON.stringify(seen) !== JSON.stringify(wanted)) throw new Error(`${what} reads ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
  };
  for (const [size, window] of SIZES) {
    for (const state of STATES) {
      if (state.deskOnly === true && size !== "desk") continue;
      const name = `review-${size}-${state.name}`;
      // Only the panel after the change reads the history, and reads the layout again after a refusal.
      const history = after ? { "GET /configurations/*/review/history": { json: { data: { configurationId: PLAN, entries: state.history ?? [] } } } } : {};
      const answers = state.failed === true
        ? { "GET /configurations/*/review/available-transitions": { status: 503 }, ...history }
        : {
          ...(state.readAgainAs !== undefined && after
            ? {
              "GET /configurations/*/review/available-transitions": { ...gates(state.status, state.moves), times: 1 },
              // The same route, written another way so that it is a second answer: the layout as read again.
              "GET /configurations/*/review/*-transitions": gates(...state.readAgainAs),
            }
            : { "GET /configurations/*/review/available-transitions": gates(state.status, state.moves) }),
          ...history,
          ...(state.press === "submit" ? { "POST /configurations/*/review/submit": state.answer } : {}),
          ...(state.press === "withdraw" ? { "POST /configurations/*/review/withdraw": state.answer } : {}),
        };
      await session.open({
        name, as: state.as ?? "client", ...window, objects: roundsOfTen(8, PLAN), answers,
        plan: state.status === undefined ? {} : { reviewStatus: state.status },
      }, async (shot) => {
        const { page } = shot;
        const panel = page.getByTestId("submit-for-review-panel");
        if ((await panel.count()) === 0) {
          // Before the change a status that could not be read left no panel at all.
          if (after) throw new Error("the review panel is not there");
          await page.waitForTimeout(1500);
          await shot.take(name, { facts: { panel: "none" } });
          return;
        }
        await panel.waitFor({ state: "visible", timeout: 20000 });
        const summary = panel.locator(".submit-review__summary");
        // The plan as it opens: the panel opens by itself where there is something to do or read.
        const arrived = { expanded: await summary.getAttribute("aria-expanded"), label: await summary.getAttribute("aria-label") };
        if (arrived.expanded !== "true" && (state.open === true || !after || state.press !== undefined)) {
          await summary.click();
        }
        const body = panel.locator(".submit-review__body");
        await body.waitFor({ state: "visible", timeout: 10000 });
        let keyboard = null;
        if (state.press !== undefined) {
          const button = state.press === "submit" ? panel.getByTestId("submit-for-review-button") : panel.getByTestId("withdraw-review-button");
          const label = () => summary.getAttribute("aria-label");
          const done = state.name === "keyboard-submit" ? async () => (await label())?.startsWith("Review saved plan: Awaiting Review") === true
            : state.name === "taken-back" ? async () => (await label())?.startsWith("Review saved plan: Withdrawn") === true
              // Refused: after the change the layout is read again and found sent; before it, it was not read again.
              : async () => (after ? (await label()) === "Review saved plan: Awaiting Review" && (await panel.locator("[role=alert]").count()) > 0 : (await label())?.includes("action failed")) === true;
          keyboard = await pressWithKeyboard(page, button, done, `${session.out}/${session.label}-${name}-busy.png`);
        }
        const summaryBox = await summary.boundingBox();
        const facts = {
          arrived,
          label: await summary.getAttribute("aria-label"),
          summaryHeight: summaryBox === null ? null : Math.round(summaryBox.height),
          answer: await text(panel.getByTestId("venue-answer")),
          nextStep: await text(panel.locator(".submit-review__next")),
          sendLine: await text(panel.locator(".submit-review__line").first()),
          notice: await text(panel.locator(".submit-review__notice p").first()),
          status: await text(panel.locator(".submit-review__message[role='status']")),
          alert: await text(panel.locator("[role='alert']")),
          buttons: await panel.locator(".submit-review__body button").allInnerTexts(),
          keyboardOn: await page.evaluate(KEYBOARD),
          ...(keyboard === null ? {} : { keyboard }),
        };
        // A finger's target on the phone: the summary is the only way to fold a panel that opened by itself.
        if (size === "phone" && after && (facts.summaryHeight ?? 0) < 44) throw new Error(`the phone's summary is ${String(facts.summaryHeight)} px tall`);
        if (keyboard !== null) {
          const pressed = state.press === "submit" ? "Submit for Approval" : "Withdraw";
          // While it works, the browser keeps the keyboard on the button pressed, which says it is busy.
          expect("where the keyboard was before the press", keyboard.before, pressed);
          expect("where the keyboard was while the press worked", [...new Set(keyboard.working)], [pressed]);
          expect("the busy buttons in the picture taken while it worked", keyboard.busyButtons, 1);
          expect("the working words said", keyboard.spoken, [state.press === "submit" ? "Submitting…" : "Withdrawing…"]);
        }
        if (state.name === "draft") {
          expect("the panel as the draft opens", arrived.expanded, "true");
          expect("the line before Submit", facts.sendLine, SEND_LINE);
        } else if (state.name === "draft-as-venue-admin") {
          expect("the panel as the draft opens", arrived.expanded, "true");
          expect("the line before Submit, for the venue's administrator", facts.sendLine, SEND_LINE_NOT_HELD);
        } else if (state.name === "sent") {
          expect("the line beside Withdraw", facts.sendLine, WITHDRAW_LINE);
        } else if (state.name === "changes-asked") {
          expect("the panel as the plan opens", arrived.expanded, "true");
          expect("the venue's answer", facts.answer, `The venue asked for changes 18 December 2026 ${CHANGES_NOTE.replace(/\s+/gu, " ")}`);
          expect("what to do next", facts.nextStep, CHANGES_NEXT);
          expect("the line before Submit", facts.sendLine, SEND_LINE);
        } else if (state.name === "approved") {
          expect("the panel as the plan opens", arrived.expanded, "true");
          expect("the venue's answer", facts.answer, `The venue approved this layout 18 December 2026 ${APPROVED_NOTE}`);
        } else if (state.name === "keyboard-submit") {
          expect("what was said after Submit", facts.status, SENT);
          expect("where the keyboard is once it has gone", keyboard?.after, "Review saved plan: Awaiting Review");
        } else if (state.name === "refused") {
          expect("what was said when the API refused it", facts.alert, REFUSED);
          // Open, the summary names where the layout stands; the failure is said once, by its alert.
          expect("the summary, the layout read again", facts.label, "Review saved plan: Awaiting Review");
          expect("where the keyboard is once Submit has gone", keyboard?.after, "Review saved plan: Awaiting Review");
        } else if (state.name === "taken-back") {
          expect("what was said after Withdraw", facts.status, WITHDRAWN);
          expect("where the keyboard is", keyboard?.after, "Review saved plan: Withdrawn");
        } else {
          expect("the failure", facts.notice, "Could not check where this layout stands.");
          expect("the summary", facts.label, "Review saved plan: Not known");
        }
        await shot.take(name, { panel, facts });
      });
    }
  }
});
