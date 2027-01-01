import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DeskProposalSchema, type DeskProposal } from "../../../../api/proposals.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { ClientPageLine } from "../ClientPageLine.js";

const EVENT = "00000000-0000-4000-8000-00000000e001";
const ada: AuthUser = { id: "u1", name: "Ada Office", email: "ada@example.test", role: "staff", platformRole: "none", venueId: "v1" };
const signIn = (user: AuthUser | null): void => { useAuthStore.setState({ user, isAuthenticated: user !== null, isLoading: false }); };

/** As the API answers it, read by the desk's own schema. */
const proposal = (values: Record<string, unknown> = {}): DeskProposal => DeskProposalSchema.parse({
  id: "p1", venueId: "v1", opportunityId: null, enquiryId: null, configurationId: null, title: "Autumn gala", status: "accepted", currentVersion: 1, shareCode: null,
  sentAt: "2026-10-20T10:00:00.000Z", createdBy: "u1", createdAt: "2026-10-19T09:00:00.000Z", updatedAt: "2026-10-21T09:00:00.000Z", deletedAt: null, eventId: EVENT, ...values,
});
const shown = (of: DeskProposal): HTMLElement => render(<MemoryRouter><ClientPageLine proposal={of} /></MemoryRouter>).container;

beforeEach(() => { signIn(ada); });
afterEach(() => { cleanup(); signIn(null); });

describe("the way from an accepted proposal to the client's own page", () => {
  it("is one press, to the panel on the event's own day", () => {
    shown(proposal());
    expect(screen.getByRole("link", { name: "Let them in, or see who can open it" }).getAttribute("href")).toBe(`/ops/events/${EVENT}#client-page`);
  });

  it.each([
    ["a proposal that nobody has accepted", { status: "sent" }],
    ["one with no event yet", { eventId: null }],
    ["one read from an API that does not say", { eventId: undefined }],
    ["another venue's", { venueId: "v2" }],
  ])("is not there on %s", (_what, values) => {
    expect(shown(proposal(values)).innerHTML).toBe("");
  });

  it("is not there for the sales team, who let nobody in, and is for a Venviewer administrator", () => {
    signIn({ ...ada, role: "sales" });
    expect(shown(proposal()).innerHTML).toBe("");
    signIn({ ...ada, role: "planner", platformRole: "admin", venueId: null });
    expect(shown(proposal()).querySelectorAll("a")).toHaveLength(1);
  });
});
