import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ApiError } from "../api/client.js";

// ---------------------------------------------------------------------------
// The public dead end (goal 18 §2 line 26)
//
// /pricing used to end in "Start your 14-day free trial", a promise nothing in
// the product could keep: there is no billing, no /api/billing/checkout and no
// self-serve onboarding. The page now asks for the conversation it can
// actually have, and that ask reaches the same public enquiry route the
// venue's own guest form uses.
// ---------------------------------------------------------------------------

const { submitGuestEnquiry } = vi.hoisted(() => ({
  submitGuestEnquiry: vi.fn<(input: unknown) => Promise<unknown>>(),
}));
vi.mock("../api/configurations.js", () => ({ submitGuestEnquiry }));

const { PricingPage } = await import("../pages/PricingPage.js");

function show(): void {
  render(<MemoryRouter initialEntries={["/pricing"]}><PricingPage /></MemoryRouter>);
}

beforeEach(() => { submitGuestEnquiry.mockReset(); });
afterEach(() => { cleanup(); });

describe("PricingPage", () => {
  it("promises no trial anywhere on the page", () => {
    show();
    expect(screen.queryByText(/free trial/i)).toBeNull();
    expect(screen.queryByText(/14 days free/i)).toBeNull();
    expect(screen.queryByText(/No credit card/i)).toBeNull();
    // And nothing points at the registration path that stood in for billing.
    for (const link of Array.from(document.querySelectorAll("a[href]"))) {
      expect(link.getAttribute("href")).not.toContain("/register?tier=");
    }
  });

  it("names no other company and quotes no one else's prices (fix-first item 7)", () => {
    show();
    const page = document.body.textContent ?? "";
    for (const name of [/Cvent/iu, /Prismm/iu, /AllSeated/iu, /Matterport/iu, /Salesforce/iu, /Tripleseat/iu, /Social Tables/iu]) {
      expect(page).not.toMatch(name);
    }
    expect(page).not.toMatch(/What you pay elsewhere|one-tenth the cost|industry estimates/iu);
  });

  it("names no amount: a price comes here once it is decided (T-1181)", () => {
    show();
    expect(screen.getByText("Price on request")).toBeDefined();
    expect(document.body.textContent ?? "").not.toMatch(/[£$€]\s?\d|\d\s?%|\bsave\b|\bper month\b|\/\s?mo(?:nth)?\b/iu);
    // This code is public as well: what the page may not say must not stand in it either.
    expect(readFileSync("src/pages/PricingPage.tsx", "utf8")).not.toMatch(/[£$€]\s?\d|\bprice:/u);
  });

  it("keeps the surfaces the public route is identified by", () => {
    show();
    expect(screen.getByRole("heading", { level: 1, name: "Pricing" })).toBeDefined();
    expect(screen.getByRole("heading", { level: 2, name: "Venviewer Pro" })).toBeDefined();
  });

  it("sends the enquiry to the public route and confirms it", async () => {
    submitGuestEnquiry.mockResolvedValueOnce({ id: "enq-1" });
    show();
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "venue@example.test" } });
    fireEvent.change(screen.getByLabelText("Which rooms do you let? (optional)"),
      { target: { value: "We let the Grand Hall and the Saloon." } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send enquiry" })); await Promise.resolve(); });

    expect(submitGuestEnquiry).toHaveBeenCalledWith({
      venueSlug: "trades-hall-glasgow",
      source: "website",
      email: "venue@example.test",
      eventType: "venue-enquiry",
      message: "We let the Grand Hall and the Saloon.",
    }, { stopAfterMs: 35_000 });
    expect((await screen.findByText(/Thank you/)).textContent).toContain("venue@example.test");
  });

  it("says which limit was met and when the enquiry can be sent again, in its own words, when the route refuses it for its limits (T-963)", async () => {
    const words = "This enquiry was not sent. This email address has sent 10 enquiries in the last hour. You can send it again in 37 minutes.";
    // The route's refusal: its details name the limit and the wait; its message is never shown.
    submitGuestEnquiry.mockRejectedValueOnce(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED",
      { limit: "email", max: 10, retryAfterSeconds: 37 * 60 }));
    show();
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "venue@example.test" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send enquiry" })); await Promise.resolve(); });

    expect((await screen.findByRole("alert")).textContent?.trim()).toBe(words);
    expect(screen.getByLabelText<HTMLInputElement>("Your email").value).toBe("venue@example.test");
  });

  it.each([
    ["no answer came", new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")],
    ["the server failed", new ApiError(500, "Failed to create enquiry", "INTERNAL_ERROR")],
    ["the answer could not be read", new SyntaxError("Unexpected end of JSON input")],
  ])("says that an enquiry may have arrived when %s, and that sent again unchanged it goes once (T-963, T-1050)", async (_case, failure) => {
    submitGuestEnquiry.mockRejectedValueOnce(failure);
    show();
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "venue@example.test" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send enquiry" })); await Promise.resolve(); });

    expect((await screen.findByRole("alert")).textContent?.trim())
      .toBe("We could not confirm that this enquiry arrived. Send it again: unchanged, it goes once.");
    expect(screen.getByLabelText<HTMLInputElement>("Your email").value).toBe("venue@example.test");
    expect(screen.getByRole("button", { name: "Send enquiry" })).toBeDefined();
  });

  it("says beside a refusal that the send before it, which had no answer, may have arrived (T-963)", async () => {
    submitGuestEnquiry.mockRejectedValueOnce(new ApiError(500, "Failed to create enquiry", "INTERNAL_ERROR"));
    submitGuestEnquiry.mockRejectedValueOnce(new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED",
      { limit: "posts", max: 100, retryAfterSeconds: 40 }));
    show();
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "venue@example.test" } });
    for (const words of ["We could not confirm that this enquiry arrived. Send it again: unchanged, it goes once.",
      "This enquiry was not sent. Too many enquiries are coming from this network just now. You can send it again in a minute. An earlier one you sent may have arrived."]) {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send enquiry" })); await Promise.resolve(); });
      await waitFor(() => { expect(screen.getByRole("alert").textContent?.trim()).toBe(words); });
    }
  });

  it("keeps a failed enquiry retryable rather than silently dropping it", async () => {
    submitGuestEnquiry.mockRejectedValueOnce(new ApiError(400, "Validation failed", "VALIDATION_ERROR", []));
    show();
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "venue@example.test" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send enquiry" })); await Promise.resolve(); });

    expect((await screen.findByText(/did not send/)).textContent).toContain("Please try again");
    expect(screen.getByRole("button", { name: "Send enquiry" })).toBeDefined();
  });
});
