import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ApprovalBand, ApprovalStamp } from "../ApprovalBand.js";
import type { SheetReview } from "../useSheetReviewStatus.js";

afterEach(cleanup);

describe("the sheet's approval band", () => {
  it("tells a hallkeeper in words not to prepare the room from a rejected sheet, and interrupts to say so", () => {
    const { container } = render(<ApprovalBand status="rejected" />);
    const band = screen.getByRole("alert");
    expect(band.textContent).toBe("RejectedDo not prepare the room from this sheet. The venue rejected this layout.");
    expect(container.querySelector(".hkf-approval-band")?.classList.contains("is-brick")).toBe(true);
  });

  it("marks every other unapproved state in its own words and tone, without interrupting", () => {
    const cases: readonly (readonly [SheetReview, string, string])[] = [
      ["submitted", "Awaiting approval", "amber"],
      ["under_review", "Under review", "amber"],
      ["changes_requested", "Changes requested", "amber"],
      ["withdrawn", "Withdrawn", "slate"],
      ["draft", "Draft", "slate"],
      ["archived", "Archived", "slate"],
      ["unknown", "Approval not known", "amber"],
      ["approved", "Not the approved sheet", "brick"],
    ];
    for (const [status, label, tone] of cases) {
      const { container, unmount } = render(<ApprovalBand status={status} />);
      const band = screen.getByRole("status");
      expect(band.querySelector("strong")?.textContent).toBe(label);
      expect(band.classList.contains(`is-${tone}`)).toBe(true);
      expect(container.querySelectorAll("[role='alert']")).toHaveLength(0);
      unmount();
    }
  });

  it("shows nothing for the first moments, and then says that it cannot tell and whom to ask (T-1092)", () => {
    const { container, rerender } = render(<ApprovalBand status={null} />);
    expect(container.innerHTML).toBe("");
    rerender(<ApprovalBand status="unknown" />);
    expect(screen.getByRole("status").textContent).toBe("Approval not knownThis page cannot tell yet whether the venue approved or rejected this layout, and keeps asking. Until it can, ask the duty manager before you prepare the room.");
  });

  it("reads a rejection out when it comes after another band", () => {
    const { rerender } = render(<ApprovalBand status="unknown" />);
    const before = screen.getByRole("status");
    rerender(<ApprovalBand status="rejected" />);
    // A new element: a role that only changes on the old one is not announced everywhere.
    expect(before.isConnected).toBe(false);
    expect(screen.getByRole("alert").textContent).toContain("Do not prepare the room from this sheet.");
  });

  it("does not let a sheet from before the approval pass for the approved one", () => {
    render(<ApprovalBand status="approved" />);
    expect(screen.getByRole("status").textContent).toContain("Reload the page before you set up from it.");
  });
});

describe("the approved sheet's stamp", () => {
  it("names the version, the venue's time and the approver once", () => {
    render(<ApprovalStamp approval={{ version: 3, approvedAt: "2026-04-17T14:30:00.000Z", approverName: "Catherine Tait" }} timeZone="Europe/London" />);
    expect(screen.getByText("Approved v3 · Fri 17 Apr, 15:30 · Catherine Tait")).toBeTruthy();
  });
});
