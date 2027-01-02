import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VenueInventoryWriteInputSchema, type InventoryStock, type VenueInventoryReceipt, type VenueInventoryWriteInput } from "@omnitwin/types";
import type { VenueInventoryData } from "../../../../api/venue-inventory.js";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { InventoryPanel } from "../InventoryPanel.js";
import type { InventoryDemandContext } from "../InventoryDemand.js";
import { inventoryPendingKey, writeInventoryPending } from "../inventory-pending.js";
import { namesMissingTheirWordsAmong } from "../../../../test/control-names.js";

const venueId = "00000000-0000-4000-8000-000000000001";
const assetId = "00000000-0000-4000-8000-000000000002";
const actorId = "00000000-0000-4000-8000-000000000003";
const mocks = vi.hoisted(() => ({ list: vi.fn(), write: vi.fn(), history: vi.fn(), remedy: vi.fn() }));
vi.mock("../../../../api/venue-inventory.js", () => ({ listVenueInventory: mocks.list,
  writeVenueInventory: mocks.write, recentVenueInventoryHistory: mocks.history }));
vi.mock("../InventoryDemand.js", () => ({ InventoryDemand: ({ refreshKey, children }: {
  readonly refreshKey: string | number; readonly children?: (context: InventoryDemandContext) => ReactNode;
}) => <><div data-testid="demand-assessment" data-refresh={refreshKey}>Demand assessment</div>
  {children?.({ assessment: null, assessmentCurrent: false, loading: false, canAct: false, windowForm: null, onRemedy: mocks.remedy })}</> }));
const stock: InventoryStock = { venueId, assetDefinitionId: assetId, revision: 3,
  ownedQuantity: 200, damagedQuantity: 20, unavailableQuantity: 0, hires: [],
  storageLocation: "East store", status: "active", effectiveAt: "2026-09-05T09:00:00.000Z" };
const data: VenueInventoryData = { items: [{ catalogue: { id: assetId, name: "Chiavari chair", category: "chair" }, stock }],
  availability: { status: "requires_assessment", reason: "TIME_WINDOW_REQUIRED" } };

function success(input: VenueInventoryWriteInput): { stock: InventoryStock; receipt: VenueInventoryReceipt; replayed: boolean } {
  const after: InventoryStock = { ...stock, ownedQuantity: input.ownedQuantity, damagedQuantity: input.damagedQuantity,
    unavailableQuantity: input.unavailableQuantity, storageLocation: input.storageLocation, status: input.status, hires: input.hires,
    revision: (input.expectedRevision ?? 0) + 1,
    effectiveAt: "2026-09-05T10:00:00.000Z" };
  const details = { command: { ...input, venueId, assetDefinitionId: assetId }, actorUserId: actorId,
    actorRole: "admin" as const, reason: input.reason, after, recordedAt: after.effectiveAt };
  const receipt: VenueInventoryReceipt = input.expectedRevision === null ? { ...details, kind: "created", before: null }
    : { ...details, kind: "adjusted", command: { ...details.command, expectedRevision: input.expectedRevision },
      before: { ...stock, revision: input.expectedRevision } };
  return { stock: after, replayed: false, receipt };
}

async function edit(): Promise<void> {
  render(<InventoryPanel />);
  expect(await screen.findByRole("region", { name: "Correct stock" })).toBeTruthy();
}

beforeEach(() => {
  writeInventoryPending(inventoryPendingKey(actorId, venueId, assetId), null);
  mocks.list.mockReset().mockResolvedValue(data);
  mocks.write.mockReset().mockImplementation((_venue: string, _asset: string, input: VenueInventoryWriteInput) => Promise.resolve(success(input)));
  mocks.history.mockReset().mockResolvedValue([]);
  mocks.remedy.mockReset();
  useAuthStore.getState().setUser({ id: actorId, name: "Venue admin", email: "admin@example.test",
    role: "admin", platformRole: "none", venueId });
});
afterEach(() => { cleanup(); useAuthStore.getState().logout(); });

describe("InventoryPanel", () => {
  it("shows physical stock separately from the dated demand assessment", async () => {
    render(<InventoryPanel />);
    expect(await screen.findByRole("button", { name: "Correct stock for Chiavari chair" })).toBeTruthy();
    expect(screen.getByTestId("demand-assessment")).toBeTruthy();
    expect(screen.queryByText(/200 available/u)).toBeNull();
  });

  it("records unknown counts only after explicit entry and a reason", async () => {
    mocks.list.mockResolvedValue({ ...data, items: [{ ...data.items[0], stock: null }] });
    render(<InventoryPanel />);
    await screen.findByRole("region", { name: "Record stock" });
    expect(screen.getByLabelText<HTMLInputElement>("Owned").value).toBe("");
    fireEvent.change(screen.getByLabelText("Owned"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Damaged"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("Other unavailable"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save stock record" }));
    expect(mocks.write).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "No owned stock" } });
    fireEvent.click(screen.getByRole("button", { name: "Save stock record" }));
    await waitFor(() => { expect(mocks.write).toHaveBeenCalledWith(venueId, assetId,
      expect.objectContaining({ expectedRevision: null, ownedQuantity: 0, reason: "No owned stock" })); });
  });

  it("saves exact changes with an audit receipt and refreshes visible stock", async () => {
    await edit();
    fireEvent.change(screen.getByLabelText("Owned"), { target: { value: "210" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Stock count" } });
    fireEvent.click(screen.getByRole("button", { name: "Save stock correction" }));
    expect(await screen.findByText("Stock saved" )).toBeTruthy();
    expect(screen.getByText("Stock count")).toBeTruthy();
    expect(mocks.write).toHaveBeenCalledWith(venueId, assetId, expect.objectContaining({
      ownedQuantity: 210, damagedQuantity: 20, expectedRevision: 3, reason: "Stock count" }));
    expect(screen.getByTestId("demand-assessment").getAttribute("data-refresh")).toBe(`${assetId}:4`);
  });

  it("retries an ambiguous write with the same immutable command", async () => {
    mocks.write.mockRejectedValueOnce(new ApiError(0, "Connection lost", "NETWORK_ERROR"));
    await edit();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Count" } });
    fireEvent.click(screen.getByRole("button", { name: "Save stock correction" }));
    expect(await screen.findByText(/The result is not confirmed/u)).toBeTruthy();
    // Held as it was sent, and read-only rather than switched off, so that the keyboard stays where it was.
    for (const count of ["Owned", "Damaged", "Other unavailable"]) {
      const field = screen.getByLabelText<HTMLInputElement>(count);
      expect([count, field.readOnly, field.disabled]).toEqual([count, true, false]);
    }
    fireEvent.click(screen.getByRole("button", { name: "Retry this save" }));
    await screen.findByText("Stock saved");
    expect(mocks.write.mock.calls[1]?.[2]).toEqual(mocks.write.mock.calls[0]?.[2]);
  });

  it("retains proposed edits on stale revision and requires a deliberate rebase", async () => {
    const currentStock = { ...stock, revision: 4, ownedQuantity: 205 };
    mocks.write.mockRejectedValueOnce(new ApiError(409, "Stock changed", "INVENTORY_REVISION_CONFLICT", { currentStock }));
    await edit();
    fireEvent.change(screen.getByLabelText("Owned"), { target: { value: "210" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Count" } });
    fireEvent.click(screen.getByRole("button", { name: "Save stock correction" }));
    expect(await screen.findByText("This stock record changed")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Owned").value).toBe("210");
    expect(mocks.write).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Keep my edits against latest record" }));
    fireEvent.click(screen.getByRole("button", { name: "Save stock correction" }));
    await waitFor(() => { expect(mocks.write).toHaveBeenCalledTimes(2); });
    expect(mocks.write.mock.calls[1]?.[2]).toMatchObject({ expectedRevision: 4, ownedQuantity: 210 });
    expect(VenueInventoryWriteInputSchema.parse(mocks.write.mock.calls[1]?.[2]).commandId)
      .not.toBe(VenueInventoryWriteInputSchema.parse(mocks.write.mock.calls[0]?.[2]).commandId);
  });

  it("can close an uncertain save and confirm the original command after reopening", async () => {
    mocks.write.mockRejectedValueOnce(new ApiError(0, "Connection lost", "NETWORK_ERROR"));
    await edit();
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Count" } });
    fireEvent.click(screen.getByRole("button", { name: "Save stock correction" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close and check later" }));
    expect(screen.queryByRole("region", { name: "Correct stock" })).toBeNull();
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(2); });
    fireEvent.click(screen.getByRole("button", { name: "Correct stock for Chiavari chair" }));
    expect(await screen.findByText(/An earlier save is not confirmed/u)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry this save" }));
    await screen.findByText("Stock saved");
    expect(mocks.write.mock.calls[1]?.[2]).toEqual(mocks.write.mock.calls[0]?.[2]);
  });

  it("provides a retry for inventory load failures", async () => {
    mocks.list.mockRejectedValueOnce(new Error("Offline"));
    render(<InventoryPanel />);
    expect(await screen.findByText("Inventory could not be loaded")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Correct stock for Chiavari chair" })).toBeTruthy();
  });

  it("retains an unsaved correction until the administrator approves switching to another item", async () => {
    const tableId = "00000000-0000-4000-8000-000000000004";
    mocks.list.mockResolvedValue({ ...data, items: [...data.items,
      { catalogue: { id: tableId, name: "Round table", category: "table" }, stock: { ...stock,
        assetDefinitionId: tableId, ownedQuantity: 24, damagedQuantity: 0, storageLocation: "West store" } }] });
    await edit();
    fireEvent.change(screen.getByLabelText("Owned"), { target: { value: "210" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Chair stocktake" } });
    fireEvent.click(screen.getByRole("button", { name: /Round table\s*24 owned$/u }));
    expect(screen.getByText("Keep these changes?")).toBeTruthy();
    expect(screen.getByText("Chiavari chair · Unsaved correction")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText<HTMLInputElement>("Owned").value).toBe("210");
    expect(document.activeElement).toBe(screen.getByLabelText("Owned"));
    fireEvent.click(screen.getByRole("button", { name: /Round table\s*24 owned$/u }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByText("Round table · Current stock")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Owned").value).toBe("24");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Reason").value).toBe("");
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("keeps the selected dirty draft when search and filters exclude it from the register", async () => {
    const tableId = "00000000-0000-4000-8000-000000000004";
    mocks.list.mockResolvedValue({ ...data, items: [...data.items,
      { catalogue: { id: tableId, name: "Round table", category: "table" }, stock: { ...stock,
        assetDefinitionId: tableId, ownedQuantity: 24, damagedQuantity: 0, storageLocation: "West store" } }] });
    await edit();
    fireEvent.change(screen.getByLabelText("Owned"), { target: { value: "210" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Chair stocktake" } });
    fireEvent.change(screen.getByRole("searchbox", { name: "Find furniture or equipment" }), { target: { value: "Round" } });
    expect(screen.getByText("1 matching item")).toBeTruthy();
    expect(screen.getByText("Chiavari chair · Unsaved correction")).toBeTruthy();
    fireEvent.click(screen.getByText("Filter"));
    fireEvent.change(screen.getByLabelText("Stock status"), { target: { value: "unrecorded" } });
    expect(screen.getByText("No matching items.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Owned").value).toBe("210");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Reason").value).toBe("Chair stocktake");
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("2 matching items")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save stock correction" }));
    await screen.findByText("Stock saved");
    expect(mocks.write).toHaveBeenCalledWith(venueId, assetId, expect.objectContaining({ ownedQuantity: 210,
      reason: "Chair stocktake", expectedRevision: 3 }));
  });

  it.each(["staff", "hallkeeper", "planner"])("does not grant a platform admin with %s venue role inventory access", (role) => {
    useAuthStore.getState().setUser({ id: actorId, name: "Platform", email: "platform@example.test", role,
      platformRole: "admin", venueId });
    render(<InventoryPanel />);
    expect(screen.getByText("Inventory is kept by the venue's administrators and managers")).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  // A venue's managers keep its inventory with its administrators (Blake, 29 September 2026).
  it("opens the whole workspace, stock and demand, to the venue's manager", async () => {
    useAuthStore.getState().setUser({ id: actorId, name: "Venue manager", email: "manager@example.test", role: "manager",
      platformRole: "none", venueId });
    await edit();
    expect(mocks.list).toHaveBeenCalled();
    expect(screen.getByTestId("demand-assessment")).toBeTruthy();
  });

  it("keeps a manager with no venue out, saying who keeps inventory", () => {
    useAuthStore.getState().setUser({ id: actorId, name: "Venue manager", email: "manager@example.test", role: "manager",
      platformRole: "none", venueId: null });
    render(<InventoryPanel />);
    expect(screen.getByText("Inventory is kept by the venue's administrators and managers")).toBeTruthy();
    expect(mocks.list).not.toHaveBeenCalled();
  });
});

describe("InventoryPanel names each control by the words it shows", () => {
  it("calls the correction by its words and the item, and each other item by what its card shows", async () => {
    const tableId = "00000000-0000-4000-8000-000000000004";
    const lampId = "00000000-0000-4000-8000-000000000005";
    mocks.list.mockResolvedValue({ ...data, items: [...data.items,
      { catalogue: { id: tableId, name: "Round table", category: "table" }, stock: { ...stock,
        assetDefinitionId: tableId, ownedQuantity: 24, damagedQuantity: 0, storageLocation: "West store" } },
      { catalogue: { id: lampId, name: "Trestle table", category: "table" }, stock: { ...stock,
        assetDefinitionId: lampId, ownedQuantity: 6, damagedQuantity: 0, storageLocation: "West store" } }] });
    render(<InventoryPanel />);
    const correct = await screen.findByRole("button", { name: "Correct stock for Chiavari chair" });
    const choices = [...document.querySelectorAll<HTMLElement>(".inventory-equipment-choice")];
    expect(choices).toHaveLength(2);
    expect(namesMissingTheirWordsAmong([correct, ...choices])).toEqual([]);
    expect(choices).toContain(screen.getByRole("button", { name: /Trestle table\s*6 owned$/u }));
  });
});

describe("the inventory filter's summary on a phone", () => {
  // A phone shows the filter as its icon alone; the word is kept off the
  // screen, not out of the summary, so the control still has a name.
  it("keeps the word for a screen reader where the icon stands alone", async () => {
    const { readFile } = await import("node:fs/promises");
    const css = (await readFile("src/components/dashboard/inventory/InventoryStyle.css", "utf8")).replace(/\/\*[\s\S]*?\*\//gu, "");
    const rules = [...css.matchAll(/\.inventory-filters > summary span \{([^}]*)\}/gu)].map((match) => match[1] ?? "");
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule).not.toMatch(/display:\s*none/u);
      expect(rule).toMatch(/clip: rect\(0, 0, 0, 0\)/u);
    }
  });
});
