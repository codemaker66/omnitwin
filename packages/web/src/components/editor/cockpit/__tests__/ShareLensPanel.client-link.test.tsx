import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { USER_ROLES } from "@omnitwin/types";

// Who may make a client link, and what a link made here does. The proposal
// requests are the only network here; stores and the share model are real.
const mocks = vi.hoisted(() => ({
  createProposal: vi.fn(),
  createProposalVersion: vi.fn(),
  transitionProposal: vi.fn(),
  createProposalShareToken: vi.fn(),
  getVenue: vi.fn(),
}));
vi.mock("../../../../api/spaces.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/spaces.js")>(),
  getVenue: mocks.getVenue,
}));
vi.mock("../../../../api/proposals.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/proposals.js")>(),
  createProposal: mocks.createProposal,
  createProposalVersion: mocks.createProposalVersion,
  transitionProposal: mocks.transitionProposal,
  createProposalShareToken: mocks.createProposalShareToken,
}));

import { ShareLensPanel, makesClientLinks } from "../ShareLensPanel.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useShareStore } from "../../../../stores/share-store.js";
import { usePlacementStore } from "../../../../stores/placement-store.js";
import { useCockpitStore } from "../../../../stores/cockpit-store.js";

const CONFIG_ID = "11111111-1111-4111-8111-111111111111";
const PLAN_VENUE = "33333333-3333-4333-8333-333333333333";
const OTHER_VENUE = "44444444-4444-4444-8444-444444444444";

// ---------------------------------------------------------------------------
// The API's own rule, read from its source rather than copied: the button's
// four requests (routes/proposals.ts) each answer only canManageCommercial at
// the proposal's venue, and canManageCommercial (utils/query.ts) is
// holdsVenueRole over COMMERCIAL_ROLES: a platform administrator anywhere,
// otherwise one of those roles at that very venue.
// ---------------------------------------------------------------------------
const API = resolve(import.meta.dirname, "../../../../../../api/src");
const querySource = readFileSync(resolve(API, "utils/query.ts"), "utf8");
const proposalsSource = readFileSync(resolve(API, "routes/proposals.ts"), "utf8");
const authSource = readFileSync(resolve(API, "middleware/auth.ts"), "utf8");

function apiCommercialRoles(): ReadonlySet<string> {
  const declared = /const COMMERCIAL_ROLES: ReadonlySet<string> = new Set\(\[([^\]]*)\]\);/u.exec(querySource);
  if (declared?.[1] === undefined) throw new Error("COMMERCIAL_ROLES is not where the API declares it");
  return new Set([...declared[1].matchAll(/"([a-z_]+)"/gu)].map((match) => match[1] ?? ""));
}

/** The body of one top-level function in a source file, from its signature to the next declaration. */
function body(source: string, signature: string): string {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`${signature} is not in the API`);
  const end = source.indexOf("\n}\n", start);
  return source.slice(start, end);
}

/** One route's handler in routes/proposals.ts, from its registration to the next registration. */
function route(registration: string): string {
  const start = proposalsSource.indexOf(registration);
  if (start < 0) throw new Error(`${registration} is not in routes/proposals.ts`);
  const next = proposalsSource.indexOf("server.", start + registration.length);
  return proposalsSource.slice(start, next < 0 ? undefined : next);
}

const COMMERCIAL = apiCommercialRoles();
/** canManageCommercial(user, venueId), as the API's source states it. */
function apiAdmits(user: Pick<AuthUser, "role" | "venueId" | "platformRole">, venueId: string): boolean {
  if (user.platformRole === "admin") return true;
  return COMMERCIAL.has(user.role) && user.venueId === venueId;
}

describe("who may make a client link is the API's own rule", () => {
  it("reads the rule from where the API states it", () => {
    expect([...COMMERCIAL].sort()).toEqual(["admin", "manager", "sales", "staff"]);
    expect(body(querySource, "export function canManageCommercial(")).toContain("return holdsVenueRole(user, venueId, COMMERCIAL_ROLES);");
    const holds = body(querySource, "function holdsVenueRole(");
    expect(holds).toContain("if (isPlatformAdmin(user)) return true;");
    expect(holds).toContain("return roles.has(user.role) && user.venueId === venueId;");
    expect(body(authSource, "export function isPlatformAdmin(")).toContain('return user.platformRole === "admin";');
    // Making the proposal is judged by the venue it is made for, which the button sends: the plan's.
    expect(route('server.post("/", { preHandler: [authenticate] }')).toContain("canManageCommercial(request.user, parsed.data.venueId)");
    // The version, the move to sent and the client's link are judged by the proposal's own venue.
    for (const step of ['server.post("/:id/versions"', 'server.post("/:id/transition"', 'server.post("/:id/share-token"']) {
      expect(route(step), step).toContain("canManageCommercial(request.user, proposal.venueId)");
    }
  });

  it("offers it to exactly whom the API answers, judged by the plan's venue and never the account's", () => {
    const roles = [...USER_ROLES, "owner", "executive", "future_role", ""];
    const accounts = [PLAN_VENUE, OTHER_VENUE, null];
    let offered = 0;
    for (const role of roles) {
      for (const platformRole of ["none", "operator", "admin"] as const) {
        for (const venueId of accounts) {
          const user = { role, platformRole, venueId };
          expect(makesClientLinks(user, PLAN_VENUE), JSON.stringify(user)).toBe(apiAdmits(user, PLAN_VENUE));
          if (makesClientLinks(user, PLAN_VENUE)) offered += 1;
        }
      }
    }
    // Four commercial roles at the plan's venue, twice (none, operator), and every platform administrator.
    expect(offered).toBe(4 * 2 + roles.length * accounts.length);
    expect(makesClientLinks(null, PLAN_VENUE)).toBe(false);
    expect(makesClientLinks({ role: "staff", platformRole: "admin", venueId: null }, null)).toBe(false);
  });
});

function signIn(user: Partial<AuthUser>): void {
  useAuthStore.getState().setUser({ id: "u1", email: "person@venue.test", name: "Person", role: "staff", platformRole: "none", venueId: PLAN_VENUE, ...user });
}
function openPlan(): void {
  useEditorStore.setState({ configId: CONFIG_ID, venueId: PLAN_VENUE, isPublicPreview: false });
}
function answerTheChain(): void {
  mocks.createProposal.mockResolvedValue({ id: "p1", title: "Event plan" });
  mocks.createProposalVersion.mockResolvedValue({});
  mocks.transitionProposal.mockResolvedValue({});
  mocks.createProposalShareToken.mockResolvedValue({ token: "tok", shareUrl: "/proposal-share/tok", tokenPrefix: "tok", proposal: {} });
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getVenue.mockRejectedValue(new Error("No API in this test"));
  usePlacementStore.setState({ placedItems: [] });
  useCockpitStore.getState().reset();
  useShareStore.getState().reset();
  useEditorStore.getState().reset();
  useAuthStore.getState().logout();
});
/** The page's clipboard, as a browser offers it, refuses it or has none. */
function clipboard(value: { writeText: (text: string) => Promise<void> } | undefined): void {
  Object.defineProperty(navigator, "clipboard", { value, configurable: true });
}
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("the button is offered where the API would make the link", () => {
  it.each([
    ["a platform administrator with no venue", { role: "client", platformRole: "admin", venueId: null }],
    ["a platform administrator from another venue", { role: "staff", platformRole: "admin", venueId: OTHER_VENUE }],
    ["the plan's venue's sales", { role: "sales" }],
    ["the plan's venue's manager", { role: "manager" }],
  ] as const)("offers it to %s, and makes the proposal for the plan's venue", async (_who, user) => {
    signIn(user);
    openPlan();
    answerTheChain();
    render(<ShareLensPanel />);
    expect(screen.queryByTestId("share-precondition")).toBeNull();
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
    expect(mocks.createProposal).toHaveBeenCalledWith({ venueId: PLAN_VENUE, title: "Event plan", configurationId: CONFIG_ID });
  });

  it.each([
    ["staff of another venue", { role: "staff", venueId: OTHER_VENUE }],
    ["the plan's venue's hallkeeper", { role: "hallkeeper" }],
    ["a planner invited at the plan's venue", { role: "planner" }],
    ["a client", { role: "client", venueId: null }],
    ["a caterer at the plan's venue", { role: "caterer" }],
    ["a platform operator from another venue", { role: "staff", platformRole: "operator", venueId: OTHER_VENUE }],
  ] as const)("never offers it to %s, and says who makes it", (_who, user) => {
    signIn(user);
    openPlan();
    render(<ShareLensPanel />);
    expect(screen.queryByTestId("share-create")).toBeNull();
    expect(screen.queryByTestId("share-consequence")).toBeNull();
    expect(screen.getByTestId("share-precondition").textContent).toBe("Client links for this plan are made by its venue's events team.");
    expect(screen.getByTestId("share-lens-panel").textContent).not.toMatch(/sign in as venue staff/iu);
  });

  it("asks for the plan to be saved before a link, only of someone who could then make one", () => {
    signIn({ role: "staff" });
    useEditorStore.setState({ configId: null, venueId: null, space: {
      id: "s1", venueId: PLAN_VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [],
    } });
    render(<ShareLensPanel />);
    expect(screen.getByTestId("share-precondition").textContent).toBe("Save this layout first so the shared proposal shows your plan.");
    cleanup();
    signIn({ role: "hallkeeper" });
    render(<ShareLensPanel />);
    expect(screen.getByTestId("share-precondition").textContent).toBe("Client links for this plan are made by its venue's events team.");
  });
});

describe("what a link made here does", () => {
  it("says before the press that it makes a proposal and marks it as sent, and that nothing is emailed", () => {
    signIn({ role: "staff" });
    openPlan();
    render(<ShareLensPanel />);
    expect(screen.getByTestId("share-consequence").textContent)
      .toBe("Makes a proposal from this layout and marks it as sent. Nothing is emailed: you send the link.");
    expect(mocks.createProposal).not.toHaveBeenCalled();
  });

  it("makes a proposal of this layout at the plan's venue, adds the layout, marks it sent, then makes the client's link", async () => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(screen.getByTestId<HTMLInputElement>("share-url").value).toBe(`${window.location.origin}/proposal-share/tok`); });
    expect(mocks.createProposal).toHaveBeenCalledTimes(1);
    expect(mocks.createProposal).toHaveBeenCalledWith({ venueId: PLAN_VENUE, title: "Event plan", configurationId: CONFIG_ID });
    expect(mocks.createProposalVersion).toHaveBeenCalledWith("p1", expect.objectContaining({ configurationId: CONFIG_ID }));
    expect(mocks.transitionProposal).toHaveBeenCalledWith("p1", "sent");
    expect(mocks.createProposalShareToken).toHaveBeenCalledWith("p1");
    const order = [mocks.createProposal, mocks.createProposalVersion, mocks.transitionProposal, mocks.createProposalShareToken]
      .map((mock) => mock.mock.invocationCallOrder[0] ?? Number.NaN);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(useShareStore.getState().lastShareProposalId).toBe("p1");
  });

  it.each([
    ["making the proposal", "createProposal", "No link was made: the proposal could not be made. Check the connection and try again.", 0],
    ["adding the layout", "createProposalVersion", "No link was made. The proposal was made without its layout and waits in Proposals as a draft.", 1],
    ["marking it sent", "transitionProposal", "No link was made. The proposal waits in Proposals as a draft: it could not be marked as sent.", 2],
    ["making the link", "createProposalShareToken", "The proposal is marked as sent, but its link could not be made. Make the link from Proposals in your dashboard.", 3],
  ] as const)("names the step when %s fails, and goes no further", async (_step, failing, words, at) => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks[failing].mockRejectedValue(new Error("network"));
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(screen.getByTestId("share-error").textContent).toBe(words); });
    const chain = [mocks.createProposal, mocks.createProposalVersion, mocks.transitionProposal, mocks.createProposalShareToken];
    chain.forEach((mock, index) => { expect(mock).toHaveBeenCalledTimes(index <= at ? 1 : 0); });
    expect(screen.queryByTestId("share-url")).toBeNull();
    expect(screen.getByTestId("share-create").hasAttribute("disabled")).toBe(false);
  });
});

describe("copying the link", () => {
  function linkReady(): HTMLElement {
    signIn({ role: "staff" });
    openPlan();
    render(<ShareLensPanel />);
    act(() => { useShareStore.getState().setLastShareUrl("https://venue.test/proposal-share/tok", "p1"); });
    return screen.getByTestId("share-copy");
  }
  /** What the person has selected, and where the keyboard is: the planner's shell lets only a field be selected. */
  const selected = (): string => {
    const field = screen.getByTestId<HTMLInputElement>("share-url");
    if (document.activeElement !== field) return "";
    return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  };

  it("selects the link and says so when the browser refuses the copy", async () => {
    clipboard({ writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    const copy = linkReady();
    fireEvent.click(copy);
    expect((await screen.findByTestId("share-copy-refused")).textContent)
      .toBe("The browser did not allow copying. The link is selected: copy it from the box.");
    expect(selected()).toBe("https://venue.test/proposal-share/tok");
    expect(copy.textContent).toBe("Copy link");
  });

  it("does the same where the page has no clipboard at all", () => {
    clipboard(undefined);
    const copy = linkReady();
    fireEvent.click(copy);
    expect(screen.getByTestId("share-copy-refused")).toBeTruthy();
    expect(selected()).toBe("https://venue.test/proposal-share/tok");
  });

  it("says Copied, and nothing about refusing, when the copy is made", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    const copy = linkReady();
    fireEvent.click(copy);
    await waitFor(() => { expect(copy.textContent).toBe("Copied"); });
    expect(writeText).toHaveBeenCalledWith("https://venue.test/proposal-share/tok");
    expect(screen.queryByTestId("share-copy-refused")).toBeNull();
  });
});
