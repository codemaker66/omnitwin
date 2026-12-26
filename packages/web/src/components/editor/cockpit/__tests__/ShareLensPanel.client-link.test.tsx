import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CONFIGURATION_REVIEW_STATUSES, USER_ROLES, type ConfigurationReviewStatus } from "@omnitwin/types";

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
import { ApiError, api } from "../../../../api/client.js";
import * as configurationApi from "../../../../api/configurations.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useShareStore } from "../../../../stores/share-store.js";
import { usePlacementStore } from "../../../../stores/placement-store.js";
import { useCockpitStore } from "../../../../stores/cockpit-store.js";
import { CATALOGUE_ITEMS } from "../../../../lib/catalogue.js";

const CONFIG_ID = "11111111-1111-4111-8111-111111111111";
const PLAN_VENUE = "33333333-3333-4333-8333-333333333333";
const OTHER_VENUE = "44444444-4444-4444-8444-444444444444";
const PROPOSAL_ID = "55555555-5555-4555-8555-555555555555";

// ---------------------------------------------------------------------------
// The API's own rule, read from its source rather than copied: the button's
// four requests (routes/proposals.ts) each answer only canManageCommercial at
// the proposal's venue, and canManageCommercial (utils/query.ts) is
// holdsVenueRole over COMMERCIAL_ROLES: a platform administrator anywhere,
// otherwise one of those roles at that very venue. The move to sent then asks
// canTransitionProposal (state-machines/proposal.ts) of the person's own role,
// with no pass for a platform administrator.
// ---------------------------------------------------------------------------
const API_ACCESS = resolve(import.meta.dirname, "../../../../../../api/src/utils/query.ts");
const API_PROPOSALS = resolve(import.meta.dirname, "../../../../../../api/src/routes/proposals.ts");
const API_SIGN_IN = resolve(import.meta.dirname, "../../../../../../api/src/middleware/auth.ts");
const API_PROPOSAL_MOVES = resolve(import.meta.dirname, "../../../../../../api/src/state-machines/proposal.ts");
const API_LIMITER = resolve(import.meta.dirname, "../../../../../../api/src/middleware/rate-limits.ts");
const source = (path: string): string => readFileSync(path, "utf8").replace(/\r\n/gu, "\n");
const querySource = source(API_ACCESS);
const proposalsSource = source(API_PROPOSALS);
const authSource = source(API_SIGN_IN);
const stateSource = source(API_PROPOSAL_MOVES);

function rolesIn(text: string, declaration: RegExp, what: string): ReadonlySet<string> {
  const declared = declaration.exec(text);
  if (declared?.[1] === undefined) throw new Error(`${what} is not where the API declares it`);
  return new Set([...declared[1].matchAll(/"([a-z_]+)"/gu)].map((match) => match[1] ?? ""));
}

/** The body of one top-level function in a source file, from its signature to the next declaration. */
function body(text: string, signature: string): string {
  const start = text.indexOf(signature);
  if (start < 0) throw new Error(`${signature} is not in the API`);
  const end = text.indexOf("\n}\n", start);
  return text.slice(start, end);
}

/** One route's handler in routes/proposals.ts, from its registration to the next registration. */
function route(registration: string): string {
  const start = proposalsSource.indexOf(registration);
  if (start < 0) throw new Error(`${registration} is not in routes/proposals.ts`);
  const next = proposalsSource.indexOf("server.", start + registration.length);
  return proposalsSource.slice(start, next < 0 ? undefined : next);
}

const COMMERCIAL = rolesIn(querySource, /const COMMERCIAL_ROLES: ReadonlySet<string> = new Set\(\[([^\]]*)\]\);/u, "COMMERCIAL_ROLES");
const SENDERS = rolesIn(stateSource, /const VENUE_COMMERCIAL_ROLES: readonly TransitionRole\[\] = \[([^\]]*)\];/u, "VENUE_COMMERCIAL_ROLES");
/** All four requests answered, as the API's source states it: canManageCommercial, then the move to sent by role. */
function apiAdmits(user: Pick<AuthUser, "role" | "venueId" | "platformRole">, venueId: string): boolean {
  const commercial = user.platformRole === "admin" || (COMMERCIAL.has(user.role) && user.venueId === venueId);
  const sends = user.role === "admin" || SENDERS.has(user.role);
  return commercial && sends;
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
    // The move to sent asks the person's own role too, and only an administrator's role passes it whatever the move.
    expect(route('server.post("/:id/transition"')).toContain("canTransitionProposal(proposal.status, parsed.data.status, request.user.role)");
    expect(stateSource).toContain('"draft→sent": VENUE_COMMERCIAL_ROLES,');
    expect(body(stateSource, "export function canTransitionProposal(")).toContain('if (role === "admin") return true;');
    expect([...SENDERS].sort()).toEqual([...COMMERCIAL].sort());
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
    // Four commercial roles at the plan's venue (no platform role, or an operator), and a platform administrator with one of them anywhere.
    expect(offered).toBe(4 * 2 + 4 * accounts.length);
    expect(makesClientLinks(null, PLAN_VENUE)).toBe(false);
    expect(makesClientLinks({ role: "staff", platformRole: "admin", venueId: null }, null)).toBe(false);
  });
});

// The bodies the proposal route and the API's limit send when they refuse, pinned to their source in "reads every refusal".
const NOT_COMMERCIAL = { error: "Only venue staff or admin can create proposals for this venue", code: "FORBIDDEN" };
const LIMITED = { statusCode: 429, error: "Too many requests — please slow down.", code: "RATE_LIMITED", retryAfterSeconds: 42 };
/** What the app's own client makes of a route's answer, its status and body read through api/client.ts. */
async function answered(status: number, body: unknown): Promise<ApiError> {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })));
  try {
    await api.get("/as-the-route-answers");
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  } finally {
    vi.unstubAllGlobals();
  }
  throw new Error(`${String(status)} was not a refusal`);
}
/** What the lens says of a stop, once it has said it: its region is there, empty, from the start. */
async function stopSaid(): Promise<string> {
  return vi.waitFor(() => {
    const words = screen.getByTestId("share-error").textContent ?? "";
    if (words === "") throw new Error("nothing said yet");
    return words;
  });
}

function signIn(user: Partial<AuthUser>): void {
  useAuthStore.getState().setUser({ id: "u1", email: "person@venue.test", name: "Person", role: "staff", platformRole: "none", venueId: PLAN_VENUE, ...user });
}
function openPlan(): void {
  useEditorStore.setState({ configId: CONFIG_ID, venueId: PLAN_VENUE, isPublicPreview: false });
}
/** Furniture on the plan's floor, and where the plan stands with the venue. */
function furnishedPlan(reviewStatus: ConfigurationReviewStatus | null): void {
  const chair = CATALOGUE_ITEMS.find((item) => item.category === "chair");
  if (chair === undefined) throw new Error("no chair in the catalogue");
  useEditorStore.getState().addObject(chair.id, 1, 0, 0);
  useEditorStore.setState({ reviewStatus });
}
function answerTheChain(): void {
  mocks.createProposal.mockResolvedValue({ id: PROPOSAL_ID, title: "Event plan" });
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
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("the button is offered where the API would make the link", () => {
  it.each([
    ["a platform administrator with no venue", { role: "staff", platformRole: "admin", venueId: null }],
    ["a platform administrator from another venue", { role: "admin", platformRole: "admin", venueId: OTHER_VENUE }],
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
    ["staff of another venue", { role: "staff", venueId: OTHER_VENUE }, false],
    ["the plan's venue's hallkeeper", { role: "hallkeeper" }, false],
    ["a caterer at the plan's venue", { role: "caterer" }, false],
    ["a platform operator from another venue", { role: "staff", platformRole: "operator", venueId: OTHER_VENUE }, false],
    // The move to sent asks the person's own role: a platform administrator who is not commercial would leave a draft each press.
    ["a platform administrator whose role is hallkeeper", { role: "hallkeeper", platformRole: "admin", venueId: null }, false],
    ["a planner invited at the plan's venue", { role: "planner" }, true],
    ["a client", { role: "client", venueId: null }, true],
    ["a platform administrator whose role is client", { role: "client", platformRole: "admin", venueId: null }, true],
  ] as const)("never offers it to %s: says who makes it, with no fields that would go nowhere", (_who, user, asksTheTeam) => {
    signIn(user);
    openPlan();
    furnishedPlan("draft");
    render(<ShareLensPanel />);
    expect(screen.queryByTestId("share-create")).toBeNull();
    expect(screen.queryByTestId("share-consequence")).toBeNull();
    expect(screen.getByTestId("share-precondition").textContent).toBe("Client links for this plan are made by its venue's events team.");
    expect(screen.getByTestId("share-lens-panel").textContent).not.toMatch(/sign in as venue staff/iu);
    expect(screen.queryByTestId("share-title")).toBeNull();
    expect(screen.queryByTestId("share-message")).toBeNull();
    // What the plan holds is still there to read.
    expect(screen.getByTestId("share-layout-summary")).toBeTruthy();
    // The lens ends on the step that is theirs: the client's side sends the plan for approval; anyone else, the sentence alone.
    const next = screen.queryByTestId("share-next-step");
    if (asksTheTeam) expect(next?.textContent).toBe("To have them look at this plan, use Submit for Approval.");
    else expect(next).toBeNull();
  });

  // Submit for Approval is offered while the plan is its owner's to send (isPlannerEditable) and holds furniture.
  const NEXT_STEP: Readonly<Record<ConfigurationReviewStatus, string | null>> = {
    draft: "To have them look at this plan, use Submit for Approval.",
    changes_requested: "To have them look at this plan, use Submit for Approval.",
    rejected: "To have them look at this plan, use Submit for Approval.",
    withdrawn: "To have them look at this plan, use Submit for Approval.",
    submitted: "This plan is with them now.",
    under_review: "This plan is with them now.",
    approved: null,
    archived: null,
  };
  it.each([...CONFIGURATION_REVIEW_STATUSES, null])("points the client's side only to a step the planner offers them: a plan that is %s", (status) => {
    signIn({ role: "client", venueId: null });
    openPlan();
    furnishedPlan(status);
    render(<ShareLensPanel />);
    expect(screen.queryByTestId("share-next-step")?.textContent ?? null).toBe(status === null ? null : NEXT_STEP[status]);
  });

  it("points nobody to sending a plan with nothing on its floor, and follows the plan as it is sent", () => {
    signIn({ role: "client", venueId: null });
    openPlan();
    useEditorStore.setState({ reviewStatus: "draft" });
    render(<ShareLensPanel />);
    expect(screen.queryByTestId("share-next-step")).toBeNull();
    act(() => { furnishedPlan("draft"); });
    expect(screen.getByTestId("share-next-step").textContent).toBe("To have them look at this plan, use Submit for Approval.");
    act(() => { useEditorStore.setState({ reviewStatus: "submitted" }); });
    expect(screen.getByTestId("share-next-step").textContent).toBe("This plan is with them now.");
  });

  it("asks for the plan to be saved before a link, only of someone who could then make one", () => {
    signIn({ role: "staff" });
    useEditorStore.setState({ configId: null, venueId: null, space: {
      id: "s1", venueId: PLAN_VENUE, name: "Grand Hall", slug: "grand-hall", widthM: "21", lengthM: "10", heightM: "7", floorPlanOutline: [],
    } });
    render(<ShareLensPanel />);
    expect(screen.getByTestId("share-precondition").textContent).toBe("Save this layout first so the shared proposal shows your plan.");
    expect(screen.getByTestId("share-title")).toBeTruthy();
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
    expect(mocks.createProposalVersion).toHaveBeenCalledWith(PROPOSAL_ID, expect.objectContaining({ configurationId: CONFIG_ID }));
    expect(mocks.transitionProposal).toHaveBeenCalledWith(PROPOSAL_ID, "sent");
    expect(mocks.createProposalShareToken).toHaveBeenCalledWith(PROPOSAL_ID);
    const order = [mocks.createProposal, mocks.createProposalVersion, mocks.transitionProposal, mocks.createProposalShareToken]
      .map((mock) => mock.mock.invocationCallOrder[0] ?? Number.NaN);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(useShareStore.getState().lastShareProposalId).toBe(PROPOSAL_ID);
  });

  it("shows the work under way on the button, which keeps the keyboard and its name, and says it once to a screen reader", async () => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    let land: ((value: unknown) => void) | undefined;
    mocks.createProposal.mockImplementation(() => new Promise((done) => { land = done; }));
    render(<ShareLensPanel />);
    const button = screen.getByTestId("share-create");
    // A polite status, there and empty before the work, so the work is announced when it starts.
    const working = screen.getByTestId("share-working");
    expect(working.getAttribute("role")).toBe("status");
    expect(working.textContent).toBe("");
    button.focus();
    fireEvent.click(button);
    await waitFor(() => { expect(button.textContent).toBe("Creating link…"); });
    expect(working.textContent).toBe("Creating link…");
    // The status is the news: the button keeps the name it was pressed by, so it is not heard twice.
    expect(button.getAttribute("aria-label")).toBe("Create client share link");
    // It says it is busy and takes no press, and is never switched off, which would drop the keyboard.
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(button);
    // A press while it works starts nothing more.
    fireEvent.click(button);
    await waitFor(() => { expect(mocks.createProposal).toHaveBeenCalledTimes(1); });
    await act(async () => { land?.({ id: PROPOSAL_ID, title: "Event plan" }); await Promise.resolve(); });
    await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
    expect(screen.getByTestId("share-working").textContent).toBe("");
    expect(button.hasAttribute("aria-label")).toBe(false);
    expect(button.getAttribute("aria-busy")).toBe("false");
    expect(mocks.createProposal).toHaveBeenCalledTimes(1);
  });

  it("keeps the name it was pressed by while it works, when that was Make a new proposal", async () => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks.createProposalVersion.mockRejectedValueOnce(new ApiError(422, "Refused", "NOT_EDITABLE"));
    render(<ShareLensPanel />);
    const button = screen.getByTestId("share-create");
    fireEvent.click(button);
    await waitFor(() => { expect(button.textContent).toBe("Make a new proposal"); });
    let land: ((value: unknown) => void) | undefined;
    mocks.createProposal.mockImplementation(() => new Promise((done) => { land = done; }));
    button.focus();
    fireEvent.click(button);
    await waitFor(() => { expect(button.textContent).toBe("Creating link…"); });
    expect(button.getAttribute("aria-label")).toBe("Make a new proposal");
    expect(document.activeElement).toBe(button);
    await act(async () => { land?.({ id: PROPOSAL_ID, title: "Event plan" }); await Promise.resolve(); });
    await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
  });

  it("makes one proposal for two presses in the same moment", async () => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    render(<ShareLensPanel />);
    const button = screen.getByTestId("share-create");
    act(() => { button.click(); button.click(); });
    await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
    expect(mocks.createProposal).toHaveBeenCalledTimes(1);
  });

  // The lens is taken down when another is opened, or the drawer is closed; the link goes on being made.
  describe("a link whose lens was left while it was being made", () => {
    it("is still shown at work when the lens is opened again, takes no second press, and is offered when it is made", async () => {
      signIn({ role: "staff" });
      openPlan();
      answerTheChain();
      let land: ((value: unknown) => void) | undefined;
      mocks.createProposal.mockImplementation(() => new Promise((done) => { land = done; }));
      const first = render(<ShareLensPanel />);
      fireEvent.click(screen.getByTestId("share-create"));
      await waitFor(() => { expect(mocks.createProposal).toHaveBeenCalledTimes(1); });
      first.unmount();
      render(<ShareLensPanel />);
      const button = screen.getByTestId("share-create");
      expect([button.textContent, button.getAttribute("aria-label"), button.getAttribute("aria-busy"), button.getAttribute("aria-disabled")])
        .toEqual(["Creating link…", "Create client share link", "true", "true"]);
      expect(screen.getByTestId("share-working").textContent).toBe("Creating link…");
      fireEvent.click(button);
      await act(async () => { land?.({ id: PROPOSAL_ID, title: "Event plan" }); await Promise.resolve(); });
      await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
      expect(mocks.createProposal).toHaveBeenCalledTimes(1);
      expect(button.getAttribute("aria-busy")).toBe("false");
    });

    it("says why it stopped when the lens is opened again, and leads to the proposal it left, in regions there before their words", async () => {
      signIn({ role: "staff" });
      openPlan();
      answerTheChain();
      let refuse: ((reason: unknown) => void) | undefined;
      mocks.transitionProposal.mockImplementation(() => new Promise((_done, fail) => { refuse = fail; }));
      const first = render(<ShareLensPanel />);
      fireEvent.click(screen.getByTestId("share-create"));
      await waitFor(() => { expect(mocks.transitionProposal).toHaveBeenCalledTimes(1); });
      first.unmount();
      await act(async () => { refuse?.(new ApiError(409, "Refused", "INVALID_TRANSITION")); await Promise.resolve(); });
      const changes: MutationRecord[] = [];
      const watch = new MutationObserver((records) => { changes.push(...records); });
      watch.observe(document.body, { childList: true, subtree: true, characterData: true });
      render(<ShareLensPanel />);
      expect(await stopSaid()).toBe("No link was made. The proposal waits in Proposals as a draft: it could not be marked as sent.");
      changes.push(...watch.takeRecords());
      watch.disconnect();
      const region = screen.getByTestId("share-error");
      expect(changes.some((change) => change.target === region || region.contains(change.target)), "the words went in after the region").toBe(true);
      expect(screen.getByTestId("share-open-proposals").getAttribute("href")).toBe(`/dashboard?view=proposals&proposal=${PROPOSAL_ID}`);
      expect(screen.getByTestId("share-create").textContent).toBe("Make a new proposal");
    });

    it("says nothing of a stop on another layout opened meanwhile, whose own link can be made", async () => {
      signIn({ role: "staff" });
      openPlan();
      answerTheChain();
      let refuse: ((reason: unknown) => void) | undefined;
      mocks.transitionProposal.mockImplementationOnce(() => new Promise((_done, fail) => { refuse = fail; }));
      render(<ShareLensPanel />);
      fireEvent.click(screen.getByTestId("share-create"));
      await waitFor(() => { expect(mocks.transitionProposal).toHaveBeenCalledTimes(1); });
      act(() => { useEditorStore.setState({ configId: "22222222-2222-4222-8222-222222222222" }); });
      expect(screen.getByTestId("share-create").textContent).toBe("Create client share link");
      await act(async () => { refuse?.(new ApiError(409, "Refused", "INVALID_TRANSITION")); await Promise.resolve(); });
      expect(screen.getByTestId("share-error").textContent).toBe("");
      expect(screen.queryByTestId("share-open-proposals")).toBeNull();
      fireEvent.click(screen.getByTestId("share-create"));
      await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
      expect(mocks.createProposal).toHaveBeenLastCalledWith(expect.objectContaining({ configurationId: "22222222-2222-4222-8222-222222222222" }));
    });
  });

  // Another layout opened in the tab, then this one again: its first link is still being made, and the lens starts afresh.
  describe("a layout left while its link was being made, then opened again", () => {
    const SECOND_PROPOSAL = "66666666-6666-4666-8666-666666666666";
    interface Waiting { readonly land: () => Promise<void>; readonly refuse: () => Promise<void> }

    /** Presses once, holds that press at its step to "sent", and goes to another layout and back. */
    async function pressLeaveAndComeBack(): Promise<Waiting[]> {
      signIn({ role: "staff" });
      openPlan();
      answerTheChain();
      mocks.createProposalShareToken.mockImplementation((id: string) =>
        Promise.resolve({ token: id, shareUrl: `/proposal-share/${id}`, tokenPrefix: "tok", proposal: {} }));
      const held: Waiting[] = [];
      const settled = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });
      mocks.transitionProposal.mockImplementation(() => new Promise((done, fail) => {
        held.push({
          land: () => act(async () => { done({}); await settled(); }),
          refuse: () => act(async () => { fail(new ApiError(409, "Refused", "INVALID_TRANSITION")); await settled(); }),
        });
      }));
      render(<ShareLensPanel />);
      fireEvent.click(screen.getByTestId("share-create"));
      await waitFor(() => { expect(held).toHaveLength(1); });
      act(() => { useEditorStore.setState({ configId: "22222222-2222-4222-8222-222222222222" }); });
      act(() => { useEditorStore.setState({ configId: CONFIG_ID }); });
      mocks.createProposal.mockResolvedValue({ id: SECOND_PROPOSAL, title: "Event plan" });
      return held;
    }

    it.each(["stops", "is made"])("shows a link asked for anew and nothing of the first, when the first %s meanwhile", async (end) => {
      const held = await pressLeaveAndComeBack();
      fireEvent.click(screen.getByTestId("share-create"));
      await waitFor(() => { expect(held).toHaveLength(2); });
      await (end === "stops" ? held[0]?.refuse() : held[0]?.land());
      const button = screen.getByTestId("share-create");
      expect([button.textContent, button.getAttribute("aria-label"), button.getAttribute("aria-busy")])
        .toEqual(["Creating link…", "Create client share link", "true"]);
      expect(screen.getByTestId("share-error").textContent).toBe("");
      expect(screen.queryByTestId("share-open-proposals")).toBeNull();
      expect(screen.queryByTestId("share-url")).toBeNull();
      await held[1]?.land();
      expect(useShareStore.getState()).toMatchObject({ making: null, failure: null, lastShareProposalId: SECOND_PROPOSAL });
      expect(screen.getByTestId("share-url")).toBeTruthy();
    });

    it("says why the first stopped when no other was asked for, and leads to the proposal it left", async () => {
      const held = await pressLeaveAndComeBack();
      await held[0]?.refuse();
      expect(await stopSaid()).toBe("No link was made. The proposal waits in Proposals as a draft: it could not be marked as sent.");
      expect(screen.getByTestId("share-open-proposals").getAttribute("href")).toBe(`/dashboard?view=proposals&proposal=${PROPOSAL_ID}`);
    });
  });

  it("says each piece of news in a region there from the start, empty until it has news", async () => {
    clipboard({ writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks.createProposal.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    render(<ShareLensPanel />);
    const error = screen.getByTestId("share-error");
    expect([error.getAttribute("role"), error.textContent]).toEqual(["alert", ""]);
    fireEvent.click(screen.getByTestId("share-create"));
    await stopSaid();
    // The same region, now holding its news: never a new one put in already holding it.
    expect(screen.getByTestId("share-error")).toBe(error);
    expect(error.className).toBe("lens-panel__error");
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
    const refused = screen.getByTestId("share-copy-refused");
    expect([refused.getAttribute("role"), refused.textContent]).toEqual(["status", ""]);
    fireEvent.click(screen.getByTestId("share-copy"));
    await waitFor(() => { expect(refused.textContent).toBe("The browser did not allow copying. The link is selected: copy it from the box."); });
    expect(screen.getByTestId("share-copy-refused")).toBe(refused);
  });

  const chain = [mocks.createProposal, mocks.createProposalVersion, mocks.transitionProposal, mocks.createProposalShareToken];
  it.each([
    ["making the proposal", "createProposal", 0, "No link was made: the proposal could not be made from this layout."],
    ["writing it", "createProposalVersion", 1, "No link was made. The proposal waits in Proposals as a draft, with nothing written in it yet."],
    ["marking it sent", "transitionProposal", 2, "No link was made. The proposal waits in Proposals as a draft: it could not be marked as sent."],
    ["making the link", "createProposalShareToken", 3, "The proposal is marked as sent, but its link could not be made. Make the link from Proposals."],
  ] as const)("names the step when the API refuses %s, and goes no further", async (_step, failing, at, words) => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks[failing].mockRejectedValue(new ApiError(422, "Refused", "INVALID_TRANSITION"));
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(screen.getByTestId("share-error").textContent).toBe(words); });
    chain.forEach((mock, index) => { expect(mock).toHaveBeenCalledTimes(index <= at ? 1 : 0); });
    expect(screen.queryByTestId("share-url")).toBeNull();
    expect(screen.getByTestId("share-create").getAttribute("aria-disabled")).toBe("false");
  });

  it.each([
    ["making the proposal", "createProposal", 0, "No link was made. It is not known whether a proposal was made: check Proposals before making another."],
    ["writing it", "createProposalVersion", 1, "No link was made. The proposal waits in Proposals as a draft; it is not known whether anything was written in it."],
    ["marking it sent", "transitionProposal", 2, "No link was made. It is not known whether the proposal was marked as sent: check it in Proposals before making another."],
    ["making the link", "createProposalShareToken", 3, "The proposal is marked as sent, but it is not known whether its link was made. Make the link from Proposals."],
  ] as const)("says what may now be true when the answer to %s was lost or failed, and no cause it cannot know", async (_step, failing, at, words) => {
    // No answer at all; a server that failed partway, as the app's client reports it; a request that ran out of time, the
    // one 4xx that is no refusal (lib/unheard-save); an answer in a shape the app does not know.
    const ways: readonly ApiError[] = [
      new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"),
      await answered(503, {}),
      await answered(408, {}),
      new ApiError(0, "Server returned an unexpected response shape", "RESPONSE_VALIDATION_ERROR"),
    ];
    for (const way of ways) {
      cleanup();
      for (const mock of chain) mock.mockReset();
      signIn({ role: "staff" });
      openPlan();
      answerTheChain();
      mocks[failing].mockRejectedValue(way);
      render(<ShareLensPanel />);
      fireEvent.click(screen.getByTestId("share-create"));
      expect(await stopSaid(), `${way.code} ${String(way.status)}`).toBe(words);
      chain.forEach((mock, index) => { expect(mock).toHaveBeenCalledTimes(index <= at ? 1 : 0); });
    }
  });

  it.each([
    ["the event title", () => { useShareStore.getState().setEventTitle("Fire approved dinner"); },
      "No link was made: the event title says \"fire approved\", a certainty the venue cannot show a client. Reword it, then make the link."],
    ["the message to the client", () => { useShareStore.getState().setClientMessage("The room is certified safe for 300."); },
      "No link was made: the message to the client says \"certified safe\", a certainty the venue cannot show a client. Reword it, then make the link."],
  ] as const)("names %s and the phrase in it when it holds a certainty the venue cannot show a client, and sends nothing", async (_field, type, words) => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    act(type);
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    const said = await stopSaid();
    expect(said).toBe(words);
    // The shared schema's own sentence is not a person's.
    expect(said).not.toMatch(/unsupported claim phrase|client-facing proposal text/iu);
    expect(mocks.createProposal).not.toHaveBeenCalled();
    expect(screen.getByTestId("share-create").textContent).toBe("Create client share link");
  });

  it("reads every refusal it answers from the route that sends it", () => {
    expect(route('server.post("/", { preHandler: [authenticate] }'))
      .toContain('return reply.status(403).send({ error: "Only venue staff or admin can create proposals for this venue", code: "FORBIDDEN" });');
    const limiter = source(API_LIMITER);
    expect(limiter).toContain('error: "Too many requests — please slow down.",\n      code: "RATE_LIMITED",\n      retryAfterSeconds: Math.ceil(context.ttl / 1000),');
    expect(limiter).toMatch(/await server\.register\(rateLimit, \{\n {4}max: \(_request, key\) => mostInAMinute\(key\),\n {4}timeWindow: "1 minute",/u);
  });

  it.each([
    ["the session has run out", 401, { error: "Unauthorized", code: "UNAUTHORIZED" }, "No link was made: you have been signed out. Sign in again, then make the link."],
    ["the account is not one that makes them", 403, NOT_COMMERCIAL, "No link was made: this account cannot make client links for this plan."],
    ["the API's limit of requests a minute", 429, LIMITED,
      "No link was made: Venviewer has had more requests from here in the last minute than it takes. Try again in a minute."],
  ] as const)("says why the proposal was refused when %s, in the lens's own words, and offers the same press", async (_why, status, body, words) => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks.createProposal.mockRejectedValue(await answered(status, body));
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    const said = await stopSaid();
    expect(said).toBe(words);
    expect(said).not.toMatch(/only venue staff|too many requests|slow down|session expired/iu);
    expect(mocks.createProposalVersion).not.toHaveBeenCalled();
    expect(screen.queryByTestId("share-open-proposals")).toBeNull();
    expect(screen.getByTestId("share-create").textContent).toBe("Create client share link");
  });

  it.each([
    ["writing it is refused", "createProposalVersion", 422, `&proposal=${PROPOSAL_ID}`],
    ["marking it sent is refused", "transitionProposal", 422, `&proposal=${PROPOSAL_ID}`],
    ["the link is refused", "createProposalShareToken", 422, `&proposal=${PROPOSAL_ID}`],
    ["no answer came back from marking it sent", "transitionProposal", 0, `&proposal=${PROPOSAL_ID}`],
    ["no answer came back from making the proposal", "createProposal", 0, ""],
  ] as const)("after %s, leads to Proposals and never offers a press that reads as a retry", async (_when, failing, status, opens) => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks[failing].mockRejectedValue(new ApiError(status, "Stopped", "STOPPED"));
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    const desk = await screen.findByTestId("share-open-proposals");
    expect(desk.textContent).toBe("Open Proposals");
    expect(desk.getAttribute("href")).toBe(`/dashboard?view=proposals${opens}`);
    expect(desk.className).toBe("lens-panel__button");
    expect(desk.style.minHeight).toBe("44px");
    // The button that would make another proposal says so, and is the calm one.
    const again = screen.getByTestId("share-create");
    expect(again.textContent).toBe("Make a new proposal");
    expect(again.className).toContain("lens-panel__button--ghost");
  });

  // A stop that leaves no proposal of its own: the one an earlier press left still waits in Proposals.
  const MAKES_NOTHING: readonly (readonly [string, () => void | Promise<void>, string])[] = [
    ["the save is not confirmed", () => {
      furnishedPlan("draft");
      vi.spyOn(configurationApi, "authBatchSave").mockRejectedValue(new ApiError(503, "Unavailable", "UNAVAILABLE"));
    }, "No link was made: the layout is not confirmed as saved yet. Once it has saved, try again."],
    ["the title holds a certainty", () => { useShareStore.getState().setEventTitle("Fire approved dinner"); },
      "No link was made: the event title says \"fire approved\", a certainty the venue cannot show a client. Reword it, then make the link."],
    ["the session has run out", async () => { mocks.createProposal.mockRejectedValue(await answered(401, { error: "Unauthorized", code: "UNAUTHORIZED" })); },
      "No link was made: you have been signed out. Sign in again, then make the link."],
    ["the limit of requests is reached", async () => { mocks.createProposal.mockRejectedValue(await answered(429, LIMITED)); },
      "No link was made: Venviewer has had more requests from here in the last minute than it takes. Try again in a minute."],
    ["the proposal is refused", () => { mocks.createProposal.mockRejectedValue(new ApiError(422, "Refused", "VENUE_MISMATCH")); },
      "No link was made: the proposal could not be made from this layout."],
  ];
  it.each(MAKES_NOTHING)("still leads to the proposal an earlier press left when %s at the next press, twice over", async (_why, prepare, words) => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks.transitionProposal.mockRejectedValueOnce(new ApiError(503, "Stopped", "STOPPED"));
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    expect(await stopSaid()).toBe("No link was made. It is not known whether the proposal was marked as sent: check it in Proposals before making another.");
    await act(async () => { await prepare(); });
    for (const press of ["second", "third"]) {
      fireEvent.click(screen.getByTestId("share-create"));
      await waitFor(() => {
        expect(screen.getByTestId("share-create").getAttribute("aria-busy"), press).toBe("false");
        expect(screen.getByTestId("share-error").textContent, press).toBe(words);
      });
      expect(screen.getByTestId("share-open-proposals").getAttribute("href"), press).toBe(`/dashboard?view=proposals&proposal=${PROPOSAL_ID}`);
      expect(screen.getByTestId("share-create").textContent, press).toBe("Make a new proposal");
      expect(screen.getByTestId("share-create").className, press).toContain("lens-panel__button--ghost");
    }
    expect(mocks.createProposalVersion).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["one it made itself", "transitionProposal", "&proposal=66666666-6666-4666-8666-666666666666"],
    // Two may wait there now, and the newer has no id to open it by: the list holds both.
    ["one it may have made", "createProposal", ""],
  ] as const)("leads to the newest when a second press leaves %s, and to none once a link is made", async (_what, failing, opens) => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks.transitionProposal.mockRejectedValueOnce(new ApiError(422, "Refused", "INVALID_TRANSITION"));
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    expect((await screen.findByTestId("share-open-proposals")).getAttribute("href")).toBe(`/dashboard?view=proposals&proposal=${PROPOSAL_ID}`);
    mocks.createProposal.mockResolvedValue({ id: "66666666-6666-4666-8666-666666666666", title: "Event plan" });
    mocks[failing].mockRejectedValueOnce(new ApiError(503, "Stopped", "STOPPED"));
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(screen.getByTestId("share-open-proposals").getAttribute("href")).toBe(`/dashboard?view=proposals${opens}`); });
    fireEvent.click(screen.getByTestId("share-create"));
    await waitFor(() => { expect(screen.getByTestId("share-url")).toBeTruthy(); });
    expect(screen.queryByTestId("share-open-proposals")).toBeNull();
    expect(screen.getByTestId("share-create").textContent).toBe("Create another link");
  });

  it("offers the same press again when nothing was made", async () => {
    signIn({ role: "staff" });
    openPlan();
    answerTheChain();
    mocks.createProposal.mockRejectedValue(new ApiError(422, "Refused", "VENUE_MISMATCH"));
    render(<ShareLensPanel />);
    fireEvent.click(screen.getByTestId("share-create"));
    await stopSaid();
    expect(screen.queryByTestId("share-open-proposals")).toBeNull();
    expect(screen.getByTestId("share-create").textContent).toBe("Create client share link");
    expect(screen.getByTestId("share-create").className).toBe("lens-panel__button");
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
  /** The copy was refused: the words are in the region, there and empty from the start, and the link is selected. */
  async function refusalShown(): Promise<void> {
    await waitFor(() => {
      expect(screen.getByTestId("share-copy-refused").textContent)
        .toBe("The browser did not allow copying. The link is selected: copy it from the box.");
      expect(selected()).toBe("https://venue.test/proposal-share/tok");
    });
  }

  it("gives making, copying and the preview a finger's height", () => {
    const copy = linkReady();
    expect(screen.getByTestId("share-create").style.minHeight).toBe("44px");
    expect(copy.style.minHeight).toBe("44px");
    expect(screen.getByTestId("share-preview").style.minHeight).toBe("44px");
  });

  it("selects the link and says so when the browser refuses the copy", async () => {
    clipboard({ writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    const copy = linkReady();
    fireEvent.click(copy);
    await refusalShown();
    expect(copy.textContent).toBe("Copy link");
  });

  it("does the same where the page has no clipboard at all", async () => {
    clipboard(undefined);
    const copy = linkReady();
    fireEvent.click(copy);
    await refusalShown();
  });

  it("says Copied, and nothing about refusing, when the copy is made", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    const copy = linkReady();
    fireEvent.click(copy);
    await waitFor(() => { expect(copy.textContent).toBe("Copied"); });
    expect(writeText).toHaveBeenCalledWith("https://venue.test/proposal-share/tok");
    expect(screen.getByTestId("share-copy-refused").textContent).toBe("");
  });
});
