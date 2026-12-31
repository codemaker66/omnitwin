import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { OpsHandoffPage } from "../pages/OpsHandoffPage.js";
import { useAuthStore, type AuthUser } from "../stores/auth-store.js";
import type { OpsHandoffPackBundle } from "@omnitwin/types";

// These pages now wear the app shell (DashboardLayout), which renders a Clerk
// sign-out and fetches the venue name for its topbar. In production every one
// of these routes is withClerk()-wrapped so both are real; here they are
// stubbed so each spec keeps testing its PAGE, not the chrome around it.
vi.mock("@clerk/react", () => ({
  useClerk: () => ({ signOut: vi.fn() }),
}));

vi.mock("../api/spaces.js", () => ({
  getVenue: vi.fn().mockResolvedValue({ id: "venue-1", name: "Trades Hall" }),
}));

vi.mock("../components/dashboard/NotificationCenter.js", () => ({
  NotificationCenter: () => null,
}));
// The shell reads the unread count for the nav chip; this suite does not
// exercise notifications, so the edge is stubbed like the rest of them.
vi.mock("../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
}));


const { mockGetOpsHandoffPack } = vi.hoisted(() => ({
  mockGetOpsHandoffPack: vi.fn(),
}));

vi.mock("../api/ops-handoff.js", () => ({
  getOpsHandoffPack: mockGetOpsHandoffPack,
}));

// Whether a line of the pack's sheet was changed since its plan was approved.
const sinceApproved = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../api/hallkeeper-summary.js", () => ({ getLinesSinceApproved: sinceApproved.get }));

vi.mock("../components/ai/AIDraftPanel.js", () => ({
  AIDraftPanel: ({ title }: { readonly title: string }) => (
    <section aria-label={title}>AI draft panel mocked for ops handoff tests.</section>
  ),
}));

const NOW = "2026-06-12T09:00:00.000Z";
const HASH = "f".repeat(64);

function fixtureBundle(): OpsHandoffPackBundle {
  return {
    pack: {
      id: "00000000-0000-4000-8000-000000000401",
      eventId: null,
      configId: "00000000-0000-4000-8000-000000000402",
      snapshotId: "00000000-0000-4000-8000-000000000403",
      snapshotHash: HASH,
      version: 1,
      status: "compiled",
      sourceLabel: "Approved configuration snapshot v1",
      summary: "Grand Hall handoff compiled from approved snapshot v1: 2 pick-list lines, 4 tasks, 1 supplier note.",
      createdBy: null,
      compiledAt: NOW,
      updatedAt: NOW,
    },
    taskGroups: [
      {
        id: "00000000-0000-4000-8000-000000000404",
        handoffPackId: "00000000-0000-4000-8000-000000000401",
        title: "Setup tasks",
        kind: "setup",
        sortOrder: 0,
        createdAt: NOW,
      },
      {
        id: "00000000-0000-4000-8000-000000000405",
        handoffPackId: "00000000-0000-4000-8000-000000000401",
        title: "Room flip tasks",
        kind: "room_flip",
        sortOrder: 1,
        createdAt: NOW,
      },
      {
        id: "00000000-0000-4000-8000-000000000406",
        handoffPackId: "00000000-0000-4000-8000-000000000401",
        title: "Supplier notes",
        kind: "supplier",
        sortOrder: 2,
        createdAt: NOW,
      },
      {
        id: "00000000-0000-4000-8000-000000000407",
        handoffPackId: "00000000-0000-4000-8000-000000000401",
        title: "Breakdown tasks",
        kind: "breakdown",
        sortOrder: 3,
        createdAt: NOW,
      },
    ],
    opsTasks: [
      {
        id: "00000000-0000-4000-8000-000000000408",
        handoffPackId: "00000000-0000-4000-8000-000000000401",
        taskGroupId: "00000000-0000-4000-8000-000000000404",
        phaseId: null,
        kind: "setup",
        title: "Set 12 x Round Table",
        detail: "Place in Centre during Furniture.",
        status: "todo",
        sortOrder: 0,
        dueLabel: null,
        sourceRef: "furniture|Centre|Round Table|0",
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "00000000-0000-4000-8000-000000000409",
        handoffPackId: "00000000-0000-4000-8000-000000000401",
        taskGroupId: "00000000-0000-4000-8000-000000000405",
        phaseId: null,
        kind: "room_flip",
        title: "Prepare room flip 1",
        detail: "Ceremony -> Dinner; target duration 45 min.",
        status: "todo",
        sortOrder: 1,
        dueLabel: "45 min planning window",
        sourceRef: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "00000000-0000-4000-8000-000000000410",
        handoffPackId: "00000000-0000-4000-8000-000000000401",
        taskGroupId: "00000000-0000-4000-8000-000000000406",
        phaseId: null,
        kind: "supplier",
        title: "Supplier coordination check",
        detail: "Confirm supplier scope before dispatch.",
        status: "todo",
        sortOrder: 2,
        dueLabel: null,
        sourceRef: "snapshot",
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "00000000-0000-4000-8000-000000000411",
        handoffPackId: "00000000-0000-4000-8000-000000000401",
        taskGroupId: "00000000-0000-4000-8000-000000000407",
        phaseId: null,
        kind: "breakdown",
        title: "Break down Round Table",
        detail: "Account for 12 x Round Table from the approved handoff pack.",
        status: "todo",
        sortOrder: 3,
        dueLabel: null,
        sourceRef: "table:Round Table",
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    furniturePickList: {
      id: "00000000-0000-4000-8000-000000000412",
      handoffPackId: "00000000-0000-4000-8000-000000000401",
      title: "Grand Hall furniture pick list",
      totalItems: 24,
      createdAt: NOW,
    },
    pickListItems: [
      {
        id: "00000000-0000-4000-8000-000000000413",
        pickListId: "00000000-0000-4000-8000-000000000412",
        name: "Round Table",
        category: "table",
        quantity: 12,
        sourcePhase: null,
        sourceZone: null,
        notes: null,
        sortOrder: 0,
        createdAt: NOW,
      },
      {
        id: "00000000-0000-4000-8000-000000000414",
        pickListId: "00000000-0000-4000-8000-000000000412",
        name: "Ivory Tablecloth",
        category: "linen",
        quantity: 12,
        sourcePhase: null,
        sourceZone: null,
        notes: null,
        sortOrder: 1,
        createdAt: NOW,
      },
    ],
    supplierInstructions: [{
      id: "00000000-0000-4000-8000-000000000415",
      handoffPackId: "00000000-0000-4000-8000-000000000401",
      supplierId: null,
      category: "operations",
      title: "Supplier coordination check",
      detail: "Confirm supplier scope before dispatch.",
      arrivalWindow: null,
      sourceRef: "snapshot",
      sortOrder: 0,
      createdAt: NOW,
    }],
    loadInSequence: [{
      id: "00000000-0000-4000-8000-000000000416",
      handoffPackId: "00000000-0000-4000-8000-000000000401",
      kind: "load_in",
      stepNumber: 1,
      title: "Load in Furniture",
      detail: "One row from the approved snapshot is grouped in this phase.",
      sortOrder: 0,
      createdAt: NOW,
    }],
    breakdownSequence: [{
      id: "00000000-0000-4000-8000-000000000417",
      handoffPackId: "00000000-0000-4000-8000-000000000401",
      kind: "breakdown",
      stepNumber: 1,
      title: "Break down Furniture",
      detail: "One row from the approved snapshot is grouped in this phase.",
      sortOrder: 0,
      createdAt: NOW,
    }],
    roomFlipPlans: [{
      id: "00000000-0000-4000-8000-000000000418",
      handoffPackId: "00000000-0000-4000-8000-000000000401",
      phaseId: null,
      fromPhaseLabel: "Ceremony",
      toPhaseLabel: "Dinner",
      durationMinutes: 45,
      taskCount: 1,
      reviewGateCount: 0,
      notes: "Room flip is an internal planning handoff phase.",
      createdAt: NOW,
    }],
    beoDocument: {
      id: "00000000-0000-4000-8000-000000000419",
      handoffPackId: "00000000-0000-4000-8000-000000000401",
      title: "Grand Hall BEO internal handoff",
      body: "BEO internal operations handoff from approved planning data.",
      sourceSnapshotHash: HASH,
      safeStatus: "internal_operations_handoff",
      createdAt: NOW,
    },
    snapshotDiff: {
      id: "00000000-0000-4000-8000-000000000420",
      handoffPackId: "00000000-0000-4000-8000-000000000401",
      previousSnapshotHash: null,
      currentSnapshotHash: HASH,
      addedCount: 1,
      removedCount: 0,
      changedCount: 1,
      summary: "1 added, 0 removed, 1 quantity changed since the previous approved snapshot.",
      payload: {
        added: ["12 x Ivory Tablecloth"],
        removed: [],
        changed: ["Round Table: 10 -> 12"],
      },
      createdAt: NOW,
    },
  };
}

function packNamed(summary: string): OpsHandoffPackBundle {
  const bundle = fixtureBundle();
  return { ...bundle, pack: { ...bundle.pack, summary } };
}

function OpenSecondPack(): React.ReactElement {
  const navigate = useNavigate();
  return <button type="button" onClick={() => { void navigate("/ops/handoff/second-pack"); }}>Open the second pack</button>;
}

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={["/ops/handoff/00000000-0000-4000-8000-000000000401"]}>
      <Routes>
        <Route path="/ops/handoff/:handoffPackId" element={<OpsHandoffPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockGetOpsHandoffPack.mockReset();
  sinceApproved.get.mockReset();
  sinceApproved.get.mockResolvedValue({ lines: 0, numbers: 0 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.getState().setUser(null);
});

function signedInAs(role: string, venueId: string | null): void {
  const user: AuthUser = { id: "user-1", email: `${role}@example.test`, name: "Fixture person", role, platformRole: "none", venueId };
  useAuthStore.getState().setUser(user);
}

describe("OpsHandoffPage", () => {
  it("renders the handoff dashboard sections", async () => {
    mockGetOpsHandoffPack.mockResolvedValue(fixtureBundle());
    renderPage();

    expect(await screen.findByText("Ops handoff pack")).toBeTruthy();
    expect(screen.getByRole("main", { name: "Operations handoff pack" })).toBeTruthy();
    expect(screen.getByText("Pick list")).toBeTruthy();
    expect(screen.getByText("Round Table")).toBeTruthy();
    expect(screen.getByText("Setup tasks")).toBeTruthy();
    expect(screen.getByText("Room flip tasks")).toBeTruthy();
    expect(screen.getAllByText("Supplier coordination check").length).toBeGreaterThan(0);
    expect(screen.getByText("What changed")).toBeTruthy();
    expect(screen.getByText("BEO internal operations handoff from approved planning data.")).toBeTruthy();
  });

  it("says that a pack is from the plan as approved once lines of its sheet were changed, with the way to the sheet that is left off the print", async () => {
    const event = "00000000-0000-4000-8000-0000000004e1";
    const bundle = fixtureBundle();
    mockGetOpsHandoffPack.mockResolvedValue({ ...bundle, pack: { ...bundle.pack, eventId: event } });
    sinceApproved.get.mockResolvedValue({ lines: 2, numbers: 2 });
    renderPage();
    const words = await screen.findByText("Made from the plan as approved. 2 lines have been changed since: the setup sheet has the numbers that hold.");
    expect(words.compareDocumentPosition(screen.getByText("Pick list")) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(screen.getByRole("link", { name: "Open the setup sheet" }).getAttribute("href")).toBe(`/hallkeeper/${bundle.pack.configId}?eventId=${event}`);
    const css = readFileSync(resolve(import.meta.dirname, "../pages/OpsHandoffPage.css"), "utf8");
    expect(css.slice(css.indexOf("@media print"))).toMatch(/\.ops-handoff-since a[^{]*\{[^}]*display: none/u);
  });

  it("does not ask after changed lines for a pack that names no event", async () => {
    mockGetOpsHandoffPack.mockResolvedValue(fixtureBundle());
    renderPage();
    await screen.findByText("Pick list");
    expect(sinceApproved.get).not.toHaveBeenCalled();
    expect(screen.queryByText(/Made from the plan as approved/u)).toBeNull();
  });

  it("gives the compile time on the venue's clock, and names it for a device on another", async () => {
    // 09:00 UTC is 10:00 in Glasgow in June; this device reads UTC.
    mockGetOpsHandoffPack.mockResolvedValue(fixtureBundle());
    renderPage();

    expect(await screen.findByText("12 Jun 2026, 10:00 UK time")).toBeTruthy();
  });

  it("prints the pack for export", async () => {
    mockGetOpsHandoffPack.mockResolvedValue(fixtureBundle());
    const print = vi.fn();
    Object.defineProperty(window, "print", {
      configurable: true,
      value: print,
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Print / export" }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("styles the provenance disclosure on the element it actually renders", async () => {
    // The digests fold into a <ul>. A rule written for a <pre> matched nothing,
    // so the lines rendered at body size with no wrapping rule, and a
    // 64-character hash could push a 390px page wide once the disclosure was
    // opened. Both halves are asserted: the markup, and the selector over it.
    const bundle = fixtureBundle();
    mockGetOpsHandoffPack.mockResolvedValue({
      ...bundle,
      beoDocument: {
        ...bundle.beoDocument,
        body: `Approved planning data.\nSnapshot hash: ${HASH}`,
      },
    });
    renderPage();

    expect(await screen.findByText("Provenance (hashes and digests)")).toBeTruthy();
    const items = document.querySelectorAll(".ops-handoff-provenance li");
    expect(items.length).toBeGreaterThan(0);
    expect(items[0]?.textContent).toContain(HASH);
    expect(document.querySelector(".ops-handoff-provenance pre")).toBeNull();

    const css = readFileSync(resolve("src/pages/OpsHandoffPage.css"), "utf8");
    expect(css).toMatch(/\.ops-handoff-provenance li \{/u);
    expect(css).not.toMatch(/\.ops-handoff-provenance pre/u);
  });

  // T-656: the AI draft is the venue team's tool, charged to their venue's AI
  // allowance; POST /ai/drafts refuses anyone else, so no one else is offered it.
  it.each([["staff"], ["hallkeeper"], ["manager"], ["admin"]])("offers the AI BEO draft to the venue's %s", async (role) => {
    signedInAs(role, "venue-1");
    mockGetOpsHandoffPack.mockResolvedValue(fixtureBundle());
    renderPage();

    expect(await screen.findByRole("region", { name: "AI BEO / supplier draft" })).toBeTruthy();
  });

  it.each([
    ["the planner who owns the configuration", "planner", null],
    ["a planner at the venue", "planner", "venue-1"],
    ["a client", "client", "venue-1"],
    ["a staff account not yet connected to a venue", "staff", null],
  ] as const)("shows %s the pack without the AI draft", async (_, role, venueId) => {
    signedInAs(role, venueId);
    mockGetOpsHandoffPack.mockResolvedValue(fixtureBundle());
    renderPage();

    expect(await screen.findByText("Ops handoff pack")).toBeTruthy();
    expect(screen.getByText("BEO internal operations handoff from approved planning data.")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "AI BEO / supplier draft" })).toBeNull();
    expect(document.querySelector(".ops-handoff-ai-draft")).toBeNull();
  });

  it("shows a retryable error state", async () => {
    mockGetOpsHandoffPack.mockRejectedValue(new Error("404"));
    renderPage();

    expect(await screen.findByText("Handoff pack unavailable")).toBeTruthy();
    expect(screen.getByRole("main", { name: "Operations handoff unavailable" })).toBeTruthy();
    expect(screen.getByText("This handoff pack could not be loaded. Check the link, or make it again in the planner from the approved layout.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it.each([
    ["an answer", (settle: { resolve: (bundle: OpsHandoffPackBundle) => void }) => { settle.resolve(packNamed("The first pack.")); }],
    ["a failure", (settle: { reject: (error: Error) => void }) => { settle.reject(new Error("504")); }],
  ])("keeps the pack opened since when %s to an earlier retry comes late", async (_name, comeLate) => {
    const late: { resolve: (bundle: OpsHandoffPackBundle) => void; reject: (error: Error) => void } = { resolve: () => undefined, reject: () => undefined };
    let firstPackAsked = 0;
    mockGetOpsHandoffPack.mockImplementation((id: string) => {
      if (id === "second-pack") return Promise.resolve(packNamed("The second pack."));
      firstPackAsked += 1;
      if (firstPackAsked === 1) return Promise.reject(new Error("504"));
      return new Promise<OpsHandoffPackBundle>((resolve, reject) => { late.resolve = resolve; late.reject = reject; });
    });
    render(
      <MemoryRouter initialEntries={["/ops/handoff/first-pack"]}>
        <OpenSecondPack />
        <Routes>
          <Route path="/ops/handoff/:handoffPackId" element={<OpsHandoffPage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Loading handoff pack")).toBeTruthy();
    expect(firstPackAsked).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Open the second pack" }));
    expect(await screen.findByText("The second pack.")).toBeTruthy();

    await act(async () => {
      comeLate(late);
      await Promise.resolve();
    });

    expect(screen.getByText("The second pack.")).toBeTruthy();
    expect(screen.queryByText("The first pack.")).toBeNull();
    expect(screen.queryByText("Handoff pack unavailable")).toBeNull();
  });

  it.each([1, 2])("names the approved layout's version, and revision %i of the pack made from it", async (revision) => {
    const bundle = fixtureBundle();
    mockGetOpsHandoffPack.mockResolvedValue({
      ...bundle,
      pack: { ...bundle.pack, version: revision, sourceLabel: "Approved configuration snapshot v7" },
    });
    renderPage();

    const overview = await screen.findByRole("region", { name: "Handoff overview" });
    expect(within(overview).getByText("Approved layout").nextElementSibling?.textContent).toBe("v7");
    expect(screen.getByText(`Internal · pack v${String(revision)}`)).toBeTruthy();
  });

  it("does not guess the approved layout's version when the pack does not name it", async () => {
    const bundle = fixtureBundle();
    mockGetOpsHandoffPack.mockResolvedValue({ ...bundle, pack: { ...bundle.pack, sourceLabel: "Approved plan" } });
    renderPage();

    const overview = await screen.findByRole("region", { name: "Handoff overview" });
    expect(within(overview).getByText("Approved layout").nextElementSibling?.textContent).toBe("Not recorded");
  });

  it("says when the pack was made, and from the approved layout, in the venue's words", async () => {
    const bundle = fixtureBundle();
    // What the pack itself is kept with is the pack's own record; the page's words are the page's.
    mockGetOpsHandoffPack.mockResolvedValue({ ...bundle, pack: { ...bundle.pack, summary: "Grand Hall dinner." } });
    renderPage();

    const overview = await screen.findByRole("region", { name: "Handoff overview" });
    expect(within(overview).getByText("Made").nextElementSibling?.textContent).toBeTruthy();
    expect(screen.getByText(/items · approved layout$/u)).toBeTruthy();
    expect(screen.getByText("From the approved layout.")).toBeTruthy();
    expect(overview.textContent).not.toMatch(/compiled|snapshot/iu);
  });

  it("renders safe internal operations language", async () => {
    mockGetOpsHandoffPack.mockResolvedValue(fixtureBundle());
    renderPage();

    await screen.findByText("Ops handoff pack");
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/\bfire approved\b/iu);
    expect(text).not.toMatch(/\bcertified safe\b/iu);
    expect(text).not.toMatch(/\blegally compliant\b/iu);
    expect(text).not.toMatch(/\bsurvey-grade\b/iu);
    expect(text).not.toMatch(/\bapproved for occupancy\b/iu);
    expect(text).not.toMatch(/\bguaranteed accessible\b/iu);
    expect(text).not.toMatch(/\bBlack Label\b/u);
    expect(text).not.toMatch(/\bphotoreal digital twin\b/iu);
  });
});
