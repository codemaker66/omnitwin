import { describe, expect, it } from "vitest";
import { annasPlan, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { Session } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { allIsWell, planAt, reads } from "./at-the-page.js";

const BUSY: NetworkAnswer = { kind: "response", status: 429, isJson: true, json: { error: "A sentence.", code: "RATE_LIMITED" } };

describe("they were asked which of two versions stands, and took their own change back while the plan was with its venue", () => {
  it("words were taken out of the plan meanwhile: once it can be changed again nothing says any more that their changes are kept, and the page offers to open it", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.change(moved(3));
    await session.pass(10_000);
    expect([tab.shown.state, tab.offers.slice(0, 2)]).toEqual(["changed-elsewhere", ["mine", "theirs"]]);
    session.answers = false;
    await tab.change(moved(0));
    for (const one of session.wire.filter(({ answer }) => answer === null)) {
      session.arrive(one);
      session.answer(one, BUSY);
    }
    await session.settle();
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.act({ type: "retention-pass", planId: PLAN });
    session.answers = true;
    await session.pass(120_000);
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(120_000);
    expect(planAt(session).review).toBe("withdrawn");
    expect(reads(tab)).toBe("View only | Words were removed from this plan for privacy. Reload to open it without them.");
    expect(tab.offers).toContain("reload");
    allIsWell(session);
  });
});
