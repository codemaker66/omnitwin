import { readFileSync } from "node:fs";
import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureIntakeOperatorStatus } from "@omnitwin/types";
import { CaptureIntakePage } from "../pages/CaptureIntakePage.js";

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


const mocks = vi.hoisted(() => ({ getStatus: vi.fn() }));

vi.mock("../api/capture-intake.js", () => ({
  getCaptureIntakeOperatorStatus: mocks.getStatus,
}));

const status: Extract<CaptureIntakeOperatorStatus, { status: "staged" }> = {
  status: "staged",
  consistencyStatus: "consistent",
  qaStatus: "intake_verified",
  inspection: {
    schemaVersion: "venviewer.capture-intake.v1",
    planSha256: "a".repeat(64),
    inventoryFileCount: 9_364,
    inventoryBytes: 89_601_723_000,
    hashedFileCount: 156,
    plannedFileCount: 156,
    plannedBytes: 22_277_494_876,
    primaryCaptureFiles: 1,
    vendorControlFiles: 155,
    duplicateGroups: 0,
  },
  stageManifest: {
    schemaVersion: "venviewer.capture-stage.v1",
    planSha256: "a".repeat(64),
    fileCount: 156,
    totalBytes: 22_277_494_876,
  },
  caveats: [
    "SOURCE_BYTES_ARE_NOT_RUNTIME_READY",
    "NO_RECONSTRUCTION_QA",
    "NO_SPATIAL_ACCURACY_CERTIFICATION",
    "DERIVED_REFERENCES_EXCLUDED_FROM_TRUTH_INPUTS",
  ],
  roots: {
    sourceRoot: "F:\\E57",
    stagingRoot: "F:\\VenviewerCaptureStaging\\trades-hall-2026-07-10",
  },
};

const unavailable: CaptureIntakeOperatorStatus = {
  status: "unavailable",
  consistencyStatus: "not_checkable",
  qaStatus: "blocked",
  inspection: null,
  stageManifest: null,
  caveats: ["INSPECTION_NOT_CONFIGURED"],
  roots: { sourceRoot: null, stagingRoot: null },
};

const inspected: Extract<CaptureIntakeOperatorStatus, { status: "inspected" }> = {
  status: "inspected",
  consistencyStatus: "inspection_valid",
  qaStatus: "requires_review",
  inspection: status.inspection,
  stageManifest: null,
  caveats: ["STAGE_MANIFEST_NOT_CONFIGURED"],
  roots: null,
};

/** Each intake stage: the words a reader gets, in their order, and the icon drawn beside them. */
function stages(): readonly { readonly reads: string; readonly icon: string }[] {
  const flow = within(screen.getByRole("region", { name: "Intake stages" }));
  return flow.getAllByRole("listitem").map((stage) => {
    const icons = [...stage.querySelectorAll("svg")];
    return {
      reads: [...stage.children].filter((part) => part.getAttribute("aria-hidden") !== "true").map((part) => part.textContent).join(" "),
      icon: icons.map((icon) => (icon.classList.contains("lucide-check") ? "tick" : icon.classList.contains("lucide-arrow-right") ? "arrow" : "another")).join(" and "),
    };
  });
}

/** The four figures at the head of the result, each as it reads beside its own label. */
function figures(): Readonly<Record<string, string | null | undefined>> {
  return Object.fromEntries(
    ["files inventoried", "files selected", "candidate-source bytes", "manifest entries"]
      .map((label) => [label, screen.getByText(label).closest("article")?.querySelector("strong")?.textContent]),
  );
}

/** An answer that comes when the test says so. */
interface HeldAnswer {
  readonly arrive: (answer: CaptureIntakeOperatorStatus) => Promise<void>;
  readonly fail: () => Promise<void>;
}

/** Holds the next answer open, as a slow connection does. */
function holdNextAnswer(): HeldAnswer {
  let resolve: (answer: CaptureIntakeOperatorStatus) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  mocks.getStatus.mockReturnValueOnce(new Promise<CaptureIntakeOperatorStatus>((onAnswer, onFailure) => {
    resolve = onAnswer;
    reject = onFailure;
  }));
  return {
    arrive: (answer) => act(async () => { resolve(answer); await Promise.resolve(); }),
    fail: () => act(async () => { reject(new Error("offline")); await Promise.resolve(); }),
  };
}

/** Presses a button that has the keyboard, as the Enter key does. */
async function pressFromTheKeyboard(name: string): Promise<void> {
  const button = await screen.findByRole("button", { name });
  button.focus();
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
}

/** The page, with a button pressed as soon as it is drawn: the effects of that drawing are still to come. */
function mountAndPressAsDrawn(name: string): void {
  let pressed = false;
  render(
    <MemoryRouter>
      <Profiler id="page" onRender={() => {
        const button = pressed ? null : screen.queryByRole("button", { name });
        if (button === null) return;
        pressed = true;
        button.focus();
        button.click();
      }}>
        <CaptureIntakePage />
      </Profiler>
    </MemoryRouter>,
  );
}

/** The keyboard is on this element, which a browser lets take it only with a tabindex: the test environment gives it to anything. */
function expectKeyboardOn(element: HTMLElement): void {
  expect(document.activeElement).toBe(element);
  expect(element.getAttribute("tabindex")).toBe("-1");
}

const pageHeading = (): HTMLElement => screen.getByRole("heading", { level: 1, name: "Capture intake" });

/** Dresses the page in its own stylesheet and the house's, and gives back the way to take them off. */
function wearStyles(): () => void {
  const sheets = ["src/styles/house-tokens.css", "src/pages/CaptureIntakePage.css"].map((path) => {
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync(path, "utf8");
    document.head.append(sheet);
    return sheet;
  });
  return () => { for (const sheet of sheets) sheet.remove(); };
}

function ringRound(element: HTMLElement): Readonly<Record<string, string>> {
  const { outlineColor, outlineOffset, outlineStyle, outlineWidth } = getComputedStyle(element);
  return { outlineColor, outlineOffset, outlineStyle, outlineWidth };
}

/** The house ring, whatever house-tokens.css declares it to be, is drawn round this element. */
function expectHouseRing(element: HTMLElement): void {
  expect(document.activeElement).toBe(element);
  const rule = document.createElement("style");
  rule.textContent = ".house-ring-sample { outline: var(--vv-focus-ring); outline-offset: var(--vv-focus-ring-offset); }";
  const sample = document.createElement("div");
  sample.className = "house-ring-sample";
  document.head.append(rule);
  document.body.append(sample);
  const house = ringRound(sample);
  sample.remove();
  rule.remove();
  expect(house["outlineStyle"]).toBe("solid");
  expect(ringRound(element)).toEqual(house);
}

/** The browser counts a heading under the staff header as seen, and brings it out only for this margin. */
function expectClearOfTheHeader(element: HTMLElement): void {
  expect(Number.parseFloat(getComputedStyle(element).getPropertyValue("scroll-margin-top"))).toBeGreaterThan(166);
}

describe("CaptureIntakePage", () => {
  beforeEach(() => { mocks.getStatus.mockReset(); });
  afterEach(cleanup);

  it("renders the verified ledger boundary without claiming runtime readiness", async () => {
    mocks.getStatus.mockResolvedValue(status);
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    expect(await screen.findByRole("heading", { name: /verified candidate source stage/i })).toBeTruthy();
    expect(screen.getByText("9364")).toBeTruthy();
    expect(screen.getByText("20.75 GiB")).toBeTruthy();
    expect(screen.getByText(/verified source bytes are not a loadable runtime twin/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /open runtime asset registry/i })).toBeTruthy();
  });

  it("shows a fail-closed configured-state result", async () => {
    mocks.getStatus.mockResolvedValue(unavailable);
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    expect(await screen.findByRole("heading", { name: /capture intake unavailable/i })).toBeTruthy();
    expect(screen.getByText(/no configured inspection ledger path/i)).toBeTruthy();
  });

  it("calls the four figures not available where no ledger was read, and none of them 0", async () => {
    mocks.getStatus.mockResolvedValue(unavailable);
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    await screen.findByRole("heading", { name: /capture intake unavailable/i });
    expect(figures()).toEqual({
      "files inventoried": "not available",
      "files selected": "not available",
      "candidate-source bytes": "not available",
      "manifest entries": "not available",
    });
  });

  it("calls only the manifest's figure not available where the inspection was read and the manifest was not", async () => {
    mocks.getStatus.mockResolvedValue({
      ...status,
      status: "inspected",
      consistencyStatus: "inspection_valid",
      qaStatus: "requires_review",
      stageManifest: null,
      caveats: ["STAGE_MANIFEST_NOT_CONFIGURED"],
    } satisfies CaptureIntakeOperatorStatus);
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    await screen.findByRole("heading", { name: /inspection available/i });
    expect(figures()).toEqual({
      "files inventoried": "9364",
      "files selected": "156",
      "candidate-source bytes": "20.75 GiB",
      "manifest entries": "not available",
    });
  });

  it("keeps a recorded 0 as 0, and 0 bytes as 0 B, and calls a stage without a file no verified stage", async () => {
    mocks.getStatus.mockResolvedValue({
      ...status,
      inspection: { ...status.inspection, inventoryFileCount: 0, plannedFileCount: 0, plannedBytes: 0 },
      stageManifest: { ...status.stageManifest, fileCount: 0, totalBytes: 0 },
    } satisfies CaptureIntakeOperatorStatus);
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    await screen.findByRole("heading", { name: "Nothing staged · the inspection chose no files" });
    expect(screen.queryByText(/verified candidate/iu)).toBeNull();
    expect(screen.queryByText("intake verified")).toBeNull();
    expect(screen.getByText("requires review")).toBeTruthy();
    expect(stages().filter((stage) => stage.icon === "tick").map((stage) => stage.reads)).toEqual([
      "01 Read-only inventory done", "02 Evidence-led classification done",
    ]);
    expect(figures()).toEqual({
      "files inventoried": "0",
      "files selected": "0",
      "candidate-source bytes": "0 B",
      "manifest entries": "0",
    });
  });

  it.each([
    { ledger: "no ledger read", answer: unavailable, done: 0 },
    { ledger: "an inspected and unstaged ledger", answer: inspected, done: 2 },
    { ledger: "a staged ledger", answer: status, done: 4 },
  ])("gives a tick, and the word done, only to the stages that are done: $ledger", async ({ answer, done }) => {
    mocks.getStatus.mockResolvedValue(answer);
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    await screen.findByRole("heading", { name: "Intake stages" });
    expect(stages()).toEqual([
      "01 Read-only inventory",
      "02 Evidence-led classification",
      "03 Digest-addressed staging",
      "04 Immutable manifest",
      "05 Runtime derivation + review",
    ].map((stage, index) => (index < done ? { reads: `${stage} done`, icon: "tick" } : { reads: `${stage} not done`, icon: "arrow" })));
    expect(document.querySelectorAll(".capture-intake-flow li[data-complete='true']")).toHaveLength(done);
    // Whoever sees the icon needs no word beside it.
    const said = screen.getAllByText(/^(?:not )?done$/u);
    expect(said).toHaveLength(5);
    for (const word of said) expect(word.classList.contains("vv-sr-only")).toBe(true);
  });

  it("keeps the last reading and the keyboard's place while the ledgers are read again, and says when they were read", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 14, 5) });
    try {
      mocks.getStatus.mockResolvedValueOnce(inspected);
      const second = holdNextAnswer();
      render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);
      expect((await screen.findByText(/^Read at/u)).textContent).toBe("Read at 14:05.");

      await pressFromTheKeyboard("Re-read ledgers");
      const button = screen.getByRole("button", { name: "Re-read ledgers" });
      expect(document.activeElement).toBe(button);
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(screen.getByText("Reading the ledgers again…")).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Inspection available · stage not verified" })).toBeTruthy();
      expect(figures()["files inventoried"]).toBe("9364");
      // A second press while it reads asks nothing more.
      fireEvent.click(button);
      expect(mocks.getStatus).toHaveBeenCalledTimes(2);

      vi.setSystemTime(new Date(2026, 11, 31, 14, 7));
      await second.arrive(status);
      expect(screen.getByRole("heading", { name: "Verified candidate source stage" })).toBeTruthy();
      expect(screen.getByText("Read again at 14:07.").getAttribute("role")).toBe("status");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Re-read ledgers" }));
      expect(button.getAttribute("aria-disabled")).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the last reading when the ledgers cannot be read again, says which reading it is, and lets them try once more", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 14, 5) });
    try {
      mocks.getStatus.mockResolvedValueOnce(status);
      const second = holdNextAnswer();
      const third = holdNextAnswer();
      render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);
      await pressFromTheKeyboard("Re-read ledgers");
      vi.setSystemTime(new Date(2026, 11, 31, 14, 7));
      await second.fail();
      expect(screen.getByRole("alert").textContent).toBe("The ledgers could not be read again. This is still the reading of 14:05.");
      expect(figures()["files selected"]).toBe("156");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Re-read ledgers" }));

      await pressFromTheKeyboard("Re-read ledgers");
      expect(screen.queryByRole("alert")).toBeNull();
      await third.arrive(unavailable);
      expect(screen.getByRole("heading", { name: "Capture intake unavailable" })).toBeTruthy();
      expect(screen.getByText("Read again at 14:07.")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the keyboard on the page's heading while Retry reads, then gives it to the result", async () => {
    mocks.getStatus.mockRejectedValueOnce(new Error("offline"));
    const second = holdNextAnswer();
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    await pressFromTheKeyboard("Retry");
    expect(screen.getByRole("heading", { name: "Reading sealed ledgers" })).toBeTruthy();
    expectKeyboardOn(pageHeading());

    await second.arrive(status);
    expectKeyboardOn(screen.getByRole("heading", { level: 2, name: "Verified candidate source stage" }));
  });

  it("does the same though Retry was pressed in the moment it was drawn", async () => {
    mocks.getStatus.mockRejectedValueOnce(new Error("offline"));
    const second = holdNextAnswer();
    mountAndPressAsDrawn("Retry");

    // The page reads when it opens too: this is the reading that the press asked for.
    await waitFor(() => { expect(mocks.getStatus).toHaveBeenCalledTimes(2); });
    expect(await screen.findByRole("heading", { name: "Reading sealed ledgers" })).toBeTruthy();
    expectKeyboardOn(pageHeading());
    await second.arrive(status);
    expectKeyboardOn(screen.getByRole("heading", { level: 2, name: "Verified candidate source stage" }));
  });

  it("brings the page's heading into sight after Retry only once the reading panel stands", async () => {
    mocks.getStatus.mockRejectedValueOnce(new Error("offline"));
    holdNextAnswer();
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);
    await screen.findByRole("button", { name: "Retry" });
    // The page gets much shorter then. A glide begun before that can end with the heading under the staff header.
    const readingPanelStood: boolean[] = [];
    const focused = vi.spyOn(HTMLElement.prototype, "focus");
    const broughtIntoSight = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {
      readingPanelStood.push(screen.queryByRole("heading", { name: "Reading sealed ledgers" }) !== null);
    });
    try {
      await pressFromTheKeyboard("Retry");
      expect(focused.mock.contexts.at(-1)).toBe(pageHeading());
      expect(focused.mock.calls.at(-1)).toEqual([{ preventScroll: true }]);
      expect(broughtIntoSight.mock.contexts).toEqual([pageHeading()]);
      expect(readingPanelStood).toEqual([true]);
    } finally {
      focused.mockRestore();
      broughtIntoSight.mockRestore();
    }
  });

  it("leaves the keyboard on the page's heading when the second reading fails too, and moves it once one succeeds", async () => {
    mocks.getStatus.mockRejectedValueOnce(new Error("offline"));
    const second = holdNextAnswer();
    const third = holdNextAnswer();
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    await pressFromTheKeyboard("Retry");
    await second.fail();
    expect(screen.getByRole("alert").textContent).toContain("Operator status unavailable");
    expectKeyboardOn(pageHeading());

    await pressFromTheKeyboard("Retry");
    await third.arrive(status);
    expectKeyboardOn(screen.getByRole("heading", { level: 2, name: "Verified candidate source stage" }));
  });

  it("draws the house ring round each heading that takes the keyboard, clear of the staff header", async () => {
    mocks.getStatus.mockRejectedValueOnce(new Error("offline"));
    const second = holdNextAnswer();
    const undress = wearStyles();
    try {
      render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);
      await pressFromTheKeyboard("Retry");
      expectHouseRing(pageHeading());
      expectClearOfTheHeader(pageHeading());
      await second.arrive(status);
      const result = screen.getByRole("heading", { level: 2, name: "Verified candidate source stage" });
      expectHouseRing(result);
      expectClearOfTheHeader(result);
    } finally {
      undress();
    }
  });

  it("leaves someone who has moved on where they are when the answer comes", async () => {
    mocks.getStatus.mockRejectedValueOnce(new Error("offline"));
    const second = holdNextAnswer();
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    await pressFromTheKeyboard("Retry");
    const link = screen.getByRole("link", { name: "Skip to workspace" });
    link.focus();
    await second.arrive(status);
    expect(screen.getByRole("heading", { name: "Verified candidate source stage" })).toBeTruthy();
    expect(document.activeElement).toBe(link);
  });

  it.each([
    { place: "on nothing in particular", focused: () => document.body },
    { place: "on a link", focused: () => screen.getByRole("link", { name: "Skip to workspace" }) },
    { place: "on the page's own heading", focused: pageHeading },
  ])("moves no focus when the page is first opened and the focus is $place", async ({ focused }) => {
    const first = holdNextAnswer();
    render(<MemoryRouter><CaptureIntakePage /></MemoryRouter>);

    const before = focused();
    before.focus();
    expect(document.activeElement).toBe(before);
    await first.arrive(status);
    expect(screen.getByRole("heading", { name: "Verified candidate source stage" })).toBeTruthy();
    expect(document.activeElement).toBe(before);
  });
});
