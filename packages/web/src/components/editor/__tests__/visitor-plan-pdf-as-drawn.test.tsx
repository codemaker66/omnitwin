import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ApiError } from "../../../api/client.js";
import * as configApi from "../../../api/configurations.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useVisitorPlanPdf } from "../../../hooks/use-visitor-plan-pdf.js";
import { drawnFrom, servePlanSaves, type PlanOnServer } from "../../../test/saved-plan-api.js";
import { VisitorPlanPdfActions } from "../VisitorPlanPdfActions.js";

// ---------------------------------------------------------------------------
// The PDF offered as current is the plan on screen. It is drawn from the saved
// plan, so a chair moved while the save was on its way must be saved too before
// it is drawn. Here the store, the bridge's flush, the hook and the component
// are real; the stand-in server keeps what was saved and "draws" the PDF from
// exactly that, so each case compares the file with the room.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ fetchPdf: vi.fn() }));
vi.mock("../../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/configurations.js")>(),
  publicBatchSave: vi.fn(),
  getPublicConfig: vi.fn(),
}));
vi.mock("../../../api/visitor-plan.js", () => ({ fetchVisitorPlanPdf: mocks.fetchPdf }));

const CONFIG_ID = "11111111-1111-4111-8111-111111111111";

let plan: PlanOnServer;
let createUrl: MockInstance<typeof URL.createObjectURL>;
let revokeUrl: MockInstance<typeof URL.revokeObjectURL>;
/** The files made, in order. */
let files: Blob[];

const store = (): ReturnType<typeof useEditorStore.getState> => useEditorStore.getState();

function moveChair(x: number): void {
  const chair = store().objects[0];
  if (chair === undefined) throw new Error("there is no chair to move");
  act(() => { store().updateObject(chair.id, { positionX: x }); });
}

/** Where the chair on screen stands, written as the stand-in draws it. */
function onScreen(): string {
  return store().objects.map((piece) => `${piece.positionX.toFixed(3)},${piece.positionZ.toFixed(3)}`).join(" ");
}

async function letSaveLand(): Promise<void> {
  await act(async () => {
    plan.held.shift()?.();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  });
}

function PdfHarness(): React.ReactElement {
  return <VisitorPlanPdfActions pdf={useVisitorPlanPdf(CONFIG_ID, "Grand Hall")} tone="sheet" unavailableReason={null} />;
}

beforeEach(() => {
  plan = servePlanSaves();
  files = [];
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.fetchPdf.mockImplementation(() => Promise.resolve(new Blob([`drawn ${drawnFrom(plan)}`], { type: "application/pdf" })));
  createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((file) => {
    files.push(file as Blob);
    return `blob:visitor-plan-${String(files.length)}`;
  });
  revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  act(() => {
    store().reset();
    useEditorStore.setState({ configId: CONFIG_ID, configRevision: 1, isPublicPreview: true, isOnline: true });
    store().addObject("test-chair", 1, 0, 0);
  });
});

afterEach(() => {
  cleanup();
  createUrl.mockRestore();
  revokeUrl.mockRestore();
  store().reset();
});

describe("a chair moved while the plan is being saved for a PDF", () => {
  it("is saved as well before the PDF is drawn, so the file offered shows it where it stands", async () => {
    plan.holding = true;
    render(<PdfHarness />);
    fireEvent.click(screen.getByTestId("visitor-pdf-prepare"));
    await waitFor(() => { expect(plan.held).toHaveLength(1); });

    moveChair(4);
    await letSaveLand();
    // The first save carried the old place. Nothing may be drawn from it.
    expect(drawnFrom(plan)).toBe("1.000,0.000");
    expect(mocks.fetchPdf).not.toHaveBeenCalled();
    expect(screen.queryByTestId("visitor-pdf-download")).toBeNull();

    await waitFor(() => { expect(plan.held).toHaveLength(1); });
    await letSaveLand();
    await screen.findByTestId("visitor-pdf-download");
    expect(mocks.fetchPdf).toHaveBeenCalledTimes(1);
    expect(await files[0]?.text()).toBe("drawn 4.000,0.000");
    expect(onScreen()).toBe("4.000,0.000");
  });
});

describe("another tab's newer layout standing against this one", () => {
  it("makes no PDF, which would draw theirs, and says so in the planner's own words", async () => {
    await act(async () => { await store().saveToServer(false); });
    // Another tab moves the chair to 7 and saves it.
    plan.revision += 1;
    plan.pieces = plan.pieces.map((piece) => ({ ...piece, positionX: "7.000" }));
    // This tab's Save (the header's, which saves a plan with nothing unsaved too) meets the newer revision.
    vi.mocked(configApi.publicBatchSave).mockImplementationOnce((_configId, _batch, at) => {
      plan.asked += 1;
      return Promise.reject(new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
        expectedRevision: at, currentRevision: plan.revision,
      }));
    });
    vi.mocked(configApi.getPublicConfig).mockRejectedValue(new ApiError(0, "offline", "NETWORK_ERROR"));
    await act(async () => { await store().saveToServer(false); });
    expect(store().saveConflict).not.toBeNull();
    expect(store().isDirty).toBe(false);
    expect(onScreen()).toBe("1.000,0.000");
    expect(drawnFrom(plan)).toBe("7.000,0.000");
    const asked = plan.asked;

    render(<PdfHarness />);
    fireEvent.click(screen.getByTestId("visitor-pdf-prepare"));
    expect((await screen.findByTestId("visitor-pdf-error")).textContent)
      .toBe("This layout was changed in another tab, so a PDF can't show what is on your screen until that is settled.");
    expect(mocks.fetchPdf).not.toHaveBeenCalled();
    expect(plan.asked).toBe(asked);
  });

  it("offers no PDF when this tab meets it while the PDF is drawn, and says so in the planner's own words", async () => {
    let finish: () => void = () => { throw new Error("no PDF was asked for"); };
    mocks.fetchPdf.mockImplementation(() => new Promise((resolve) => {
      finish = () => { resolve(new Blob([`drawn ${drawnFrom(plan)}`], { type: "application/pdf" })); };
    }));
    render(<PdfHarness />);
    fireEvent.click(screen.getByTestId("visitor-pdf-prepare"));
    await waitFor(() => { expect(mocks.fetchPdf).toHaveBeenCalledTimes(1); });
    expect(store().isDirty).toBe(false);

    // While it is drawn, another tab moves the chair to 7 and saves it, and this tab's Save meets that.
    plan.revision += 1;
    plan.pieces = plan.pieces.map((piece) => ({ ...piece, positionX: "7.000" }));
    vi.mocked(configApi.publicBatchSave).mockImplementationOnce((_configId, _batch, at) => {
      plan.asked += 1;
      return Promise.reject(new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
        expectedRevision: at, currentRevision: plan.revision,
      }));
    });
    vi.mocked(configApi.getPublicConfig).mockRejectedValue(new ApiError(0, "offline", "NETWORK_ERROR"));
    await act(async () => { await store().saveToServer(false); });
    expect(store().saveConflict).not.toBeNull();
    expect(store().isDirty).toBe(false);

    await act(async () => {
      finish();
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });
    // The server drew the other tab's layout; the room on screen still shows this one.
    expect(onScreen()).toBe("1.000,0.000");
    expect((await screen.findByTestId("visitor-pdf-error")).textContent)
      .toBe("This layout was changed in another tab, so a PDF can't show what is on your screen until that is settled.");
    expect(screen.queryByTestId("visitor-pdf-download")).toBeNull();
    expect(files).toHaveLength(0);
  });
});

describe("Cancel while the plan is being saved for a PDF", () => {
  it("asks for no further save on the PDF's account", async () => {
    plan.holding = true;
    render(<PdfHarness />);
    fireEvent.click(screen.getByTestId("visitor-pdf-prepare"));
    await waitFor(() => { expect(plan.held).toHaveLength(1); });
    moveChair(4);
    fireEvent.click(screen.getByTestId("visitor-pdf-cancel"));
    await letSaveLand();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    // The chair moved meanwhile is left to the planner's own save.
    expect(plan.asked).toBe(1);
    expect(store().isDirty).toBe(true);
    expect(mocks.fetchPdf).not.toHaveBeenCalled();
  });

  it("makes the PDF when Prepare is pressed again while that save is on its way", async () => {
    plan.holding = true;
    render(<PdfHarness />);
    fireEvent.click(screen.getByTestId("visitor-pdf-prepare"));
    await waitFor(() => { expect(plan.held).toHaveLength(1); });
    moveChair(4);
    fireEvent.click(screen.getByTestId("visitor-pdf-cancel"));
    fireEvent.click(screen.getByTestId("visitor-pdf-prepare"));
    await letSaveLand();
    await waitFor(() => { expect(plan.held).toHaveLength(1); });
    await letSaveLand();
    await screen.findByTestId("visitor-pdf-download");
    expect(screen.queryByTestId("visitor-pdf-error")).toBeNull();
    expect(await files[0]?.text()).toBe("drawn 4.000,0.000");
    expect(plan.asked).toBe(2);
  });
});

describe("a chair moved while the PDF is being drawn", () => {
  /** Press Prepare, and hold the drawing of the PDF open until it is let go. */
  async function drawingHeld(): Promise<() => Promise<void>> {
    let finish: () => void = () => { throw new Error("no PDF was asked for"); };
    mocks.fetchPdf.mockImplementation(() => new Promise((resolve) => {
      finish = () => { resolve(new Blob([`drawn ${drawnFrom(plan)}`], { type: "application/pdf" })); };
    }));
    render(<PdfHarness />);
    fireEvent.click(screen.getByTestId("visitor-pdf-prepare"));
    await waitFor(() => { expect(mocks.fetchPdf).toHaveBeenCalledTimes(1); });
    return async () => {
      await act(async () => {
        finish();
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      });
    };
  }

  it("withdraws the file, and says the plan has changed", async () => {
    const finish = await drawingHeld();
    moveChair(4);
    await finish();
    expect(screen.getByTestId("visitor-pdf-stale").textContent).toBe("The plan has changed since this PDF was made.");
    expect(screen.queryByTestId("visitor-pdf-download")).toBeNull();
  });

  it("keeps the file withdrawn if that move was saved before the PDF was drawn, even once the chair is put back", async () => {
    const finish = await drawingHeld();
    moveChair(4);
    await act(async () => { await store().saveToServer(false); });
    expect(drawnFrom(plan)).toBe("4.000,0.000");
    await finish();
    // The room is as it was when the PDF was asked for, but the file shows the chair moved.
    moveChair(1);
    expect(onScreen()).toBe("1.000,0.000");
    expect(await files[0]?.text()).toBe("drawn 4.000,0.000");
    expect(screen.queryByTestId("visitor-pdf-download")).toBeNull();
    expect(screen.getByTestId("visitor-pdf-prepare").textContent).toBe("Prepare it again");
  });

  it("goes on offering the file when only a save of the same plan landed meanwhile", async () => {
    const finish = await drawingHeld();
    moveChair(4);
    moveChair(1);
    await act(async () => { await store().saveToServer(false); });
    await finish();
    expect(await files[0]?.text()).toBe("drawn 1.000,0.000");
    expect(screen.getByTestId("visitor-pdf-download")).toBeTruthy();
  });
});
