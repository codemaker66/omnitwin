import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ComposerPayments } from "../../proposals/ComposerPayments.js";
import { FIRST_ROWS, readPayments } from "../../proposals/payments-draft.js";

// ---------------------------------------------------------------------------
// Two things about the payments that only the stylesheets hold (T-NNN): words
// that can be read on a button that is switched off, and room between the
// buttons and what stands under them. The sheets themselves are put into the
// page, so that a rule elsewhere which wins over these is seen as well.
// ---------------------------------------------------------------------------

const DESK = "components/dashboard";
const SHEETS = ["styles/house-tokens.css", "styles/workspace.css", `${DESK}/enquiries/EnquiriesDesk.css`, `${DESK}/proposals/ProposalsDesk.css`, `${DESK}/proposals/PaymentRows.css`, `${DESK}/venue-rule/VenueRule.css`,
  `${DESK}/payment-plan/PaymentPlanSettings.css`];

beforeEach(() => {
  for (const sheet of SHEETS) {
    const style = document.createElement("style");
    style.textContent = readFileSync(`src/${sheet}`, "utf8");
    document.head.append(style);
  }
});
afterEach(() => {
  cleanup();
  document.head.replaceChildren();
});

describe("the payments' stylesheets", () => {
  it("leave the words of a button that is off as they are in the form for the usual payments, and take from its edge and its ground", () => {
    render(
      <>
        <form className="payment-plan__form" data-register="forest">
          <button className="venue-rule__quiet" disabled>Cancel</button>
          <button className="venue-rule__quiet">Cancel, on</button>
        </form>
        <button className="venue-rule__quiet" disabled>Elsewhere</button>
      </>,
    );
    const [off, on, elsewhere] = ["Cancel", "Cancel, on", "Elsewhere"].map((name) => getComputedStyle(screen.getByRole("button", { name })));
    expect([off?.opacity, elsewhere?.opacity]).toEqual(["1", "0.55"]);
    expect(off?.color).toMatch(/^#[0-9a-f]{6}$/u);
    expect(off?.color).toBe(on?.color);
    expect(off?.borderTopColor).not.toBe(on?.borderTopColor);
    expect(off?.backgroundColor).not.toBe(on?.backgroundColor);
  });

  const usual = { rows: null, waited: false, asked: false, unread: null, written: false, said: null, since: null, onRetry: () => undefined };
  const drawn = (more: Partial<typeof usual> | { readonly unread: string }): ReactElement => (
      <div className="pr-quote">
        <ComposerPayments rows={FIRST_ROWS} usual={{ ...usual, ...more }} reading={readPayments(FIRST_ROWS, null, null, "2027-02-01")} problems={[]} today="2027-02-01" unpriced="The amounts come with the prices." disabled={false}
          focus={{ around: { current: null }, to: () => undefined }} moved={() => undefined} onChange={() => undefined} onLeft={() => undefined} />
      </div>
  );

  it("leave room between the first payment and what stands above it, and lay a button out as if nothing stood around it", () => {
    const room = (): string => getComputedStyle(screen.getByRole("list")).marginTop;
    const { rerender } = render(drawn({ unread: "The venue’s usual payments could not be read." }));
    expect(room()).toBe("12px");
    expect(getComputedStyle(screen.getByTestId("pays-usual-retry").closest("span") ?? document.body).display).toBe("contents");
    rerender(drawn({ asked: true }));
    expect(screen.getByRole("list").previousElementSibling?.textContent).toBe("Reading the venue’s usual payments…");
    expect(room()).toBe("12px");
  });

  it("leave ten pixels between the composer's buttons and each line under them", () => {
    render(drawn({}));
    const under = ["The amounts come with the prices.", "The client reads these under the quote and accepts them with it. Nothing is asked for or taken by itself."].map((words) => screen.getByText(words));
    expect(under.map((line) => getComputedStyle(line).marginTop)).toEqual(["10px", "10px"]);
  });
});
