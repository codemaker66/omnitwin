import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QuickActions } from "../QuickActions.js";
import {
  TWIN_QUICK_GROUP_LABEL,
  TWIN_QUICK_PLAN_LABEL,
  allQuickActionCopy,
} from "../quick-actions-copy.js";

// -----------------------------------------------------------------------------
// QuickActions — the rail that replaced the mockup's concierge.
//
// The contract under test is one sentence: the button exists if and only if
// the plan view behind it exists. The rest — group name, tab order, icon — keeps
// that sentence true for a keyboard and a screen reader as well as for a mouse.
// -----------------------------------------------------------------------------

describe("QuickActions", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders no rail at all when no capability is supplied", () => {
    // Not an empty group — no group. A screen reader must not be walked into
    // "Quick actions" only to find nothing inside it.
    const { container } = render(<QuickActions />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("names the rail so the group is announced before its one button", () => {
    render(<QuickActions onSeeThePlan={vi.fn()} />);
    const rail = screen.getByRole("group", { name: TWIN_QUICK_GROUP_LABEL });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(rail.contains(screen.getByRole("button", { name: TWIN_QUICK_PLAN_LABEL }))).toBe(true);
  });

  it("invokes the plan callback on click", () => {
    const onSeeThePlan = vi.fn();
    render(<QuickActions onSeeThePlan={onSeeThePlan} />);

    fireEvent.click(screen.getByRole("button", { name: TWIN_QUICK_PLAN_LABEL }));
    expect(onSeeThePlan).toHaveBeenCalledTimes(1);
  });

  it("stands in the page's own tab order, as a plain button", () => {
    // A positive tabindex here would reorder the whole page's tab sequence.
    render(<QuickActions onSeeThePlan={vi.fn()} />);
    const button = screen.getByRole("button", { name: TWIN_QUICK_PLAN_LABEL });
    expect(button.getAttribute("tabindex")).toBeNull();
    expect(button.getAttribute("type")).toBe("button");
  });

  it("hides its icon from the accessible name so the label stands alone", () => {
    render(<QuickActions onSeeThePlan={vi.fn()} />);
    const button = screen.getByRole("button", { name: TWIN_QUICK_PLAN_LABEL });
    const icon = button.querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
  });

  it("exposes every rendered string to the copy-claim sweep", () => {
    // If the rail ever shows words that are not in allQuickActionCopy(), the
    // claim guard stops seeing them.
    render(<QuickActions onSeeThePlan={vi.fn()} />);
    const copy = allQuickActionCopy();
    expect(copy).toContain(screen.getByRole("button").textContent);
    expect(copy).toContain(screen.getByRole("group").getAttribute("aria-label"));
  });
});
