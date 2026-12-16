import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicConfig, type Configuration, type PlacedObject } from "../../api/configurations.js";
import { getCatalogueItemBySlug } from "../../lib/catalogue.js";
import { issuePartySnapshot, takePartySnapshot } from "../../lib/blueprint/party-handoff.js";
import { createGuestListStore } from "../../lib/guest-list/store.js";
import { memoryBackend, withBackend } from "../../lib/idb-cache.js";
import { useGuestListStore } from "../../stores/guest-list-store.js";
import { GuestListPage } from "../GuestListPage.js";

vi.mock("../../api/configurations.js", async (original) => ({
  ...await original<typeof import("../../api/configurations.js")>(),
  getPublicConfig: vi.fn(),
}));

const planId = "3f2b8c1e-9d4a-4b6f-8a1c-2e7d5f0a9b34";
const address = `/plan/${planId}/guests?kit=on&view=party&table=2`;
const guests = (): readonly (number | null)[] =>
  useGuestListStore.getState().list?.guests.map((guest) => guest.seat) ?? [];

function room(): Configuration {
  const round = getCatalogueItemBySlug("round-table-6ft");
  if (round === undefined) throw new Error("Round missing in catalogue");
  const objects: PlacedObject[] = [1, 2].map((n) => ({
    id: crypto.randomUUID(), configurationId: planId, assetDefinitionId: round.id,
    positionX: String(n * 5), positionY: "0", positionZ: "0",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: n, metadata: {},
  }));
  return {
    id: planId, spaceId: "room", venueId: "venue", userId: null, name: "Dinner",
    isPublicPreview: true, revision: 1, objects,
  };
}

function click(name: string | RegExp): void {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function openParty(link = address, tables = 2): Promise<void> {
  const store = createGuestListStore(withBackend<unknown>(memoryBackend()));
  render(
    <MemoryRouter initialEntries={[link]}>
      <Routes><Route path="/plan/:code/guests" element={<GuestListPage store={store} />} /></Routes>
    </MemoryRouter>,
  );
  const field = await screen.findByLabelText("Paste the names");
  fireEvent.change(field, { target: { value: "Name\tParty\nLee B\tFord\nJo R\tFord\nAli K\tFord" } });
  click("Add 3 guests");
  fireEvent.click(await screen.findByRole("button", { name: `Use ${String(tables)} ${tables === 1 ? "table" : "tables"} from the room` }));
}

beforeEach(() => {
  useGuestListStore.getState().reset();
  vi.mocked(getPublicConfig).mockReset().mockResolvedValue(room());
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  useGuestListStore.getState().reset();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("Seat a party from a plan", () => {
  it("uses the current layout once, skips empty tables without renumbering, and never asks a public endpoint", async () => {
    const token = issuePartySnapshot(planId, [
      { number: 1, seats: 0, round: true }, { number: 2, seats: 6, round: false },
    ]);
    await openParty(address + "#desk=" + token, 1);
    expect(getPublicConfig).not.toHaveBeenCalled();
    expect(useGuestListStore.getState().list?.tables).toMatchObject([{ number: 2, seats: 6 }]);
    expect(await takePartySnapshot(planId, "#desk=" + token)).toBeNull();
    click(/Ford 3 guests/);
    expect(screen.getByRole("button", { name: /^Seat 5\./ }).hasAttribute("disabled")).toBe(true);
    click(/^Seat 4\./);
    click("Seat 3 guests");
    expect(guests()).toEqual([4, 5, 6]);
  });

  it("rejects extra fields, mismatched plans, stale snapshots and out-of-range counts", async () => {
    const rows = [{ number: 1, seats: 8, round: true }];
    const unknown = [{ number: 1, seats: 8, round: true, notes: "PRIVATE" }];
    expect(issuePartySnapshot(planId, unknown)).toBe("missing");
    expect(issuePartySnapshot(planId, [{ number: 1, seats: 25, round: true }])).toBe("missing");
    expect(await takePartySnapshot(crypto.randomUUID(), "#desk=" + issuePartySnapshot(planId, rows))).toBeNull();
    const token = issuePartySnapshot(planId, rows);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 100_000);
    expect(await takePartySnapshot(planId, "#desk=" + token)).toBeNull();
  });

  it("opens the requested table, previews, reorders, commits and undoes as one change", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    await openParty();
    const table = screen.getByRole<HTMLSelectElement>("combobox", { name: "Choose table" });
    expect(table.value).toBe(useGuestListStore.getState().list?.tables[1]?.id);
    click(/Ford 3 guests/);
    click(/^Seat 4\./);
    click("Move Jo R one seat earlier");
    expect(guests()).toEqual([null, null, null]);
    expect(screen.getByRole("button", { name: /Seat 4. Proposed for Jo R/ }).getAttribute("aria-pressed")).toBe("true");
    click("Seat 3 guests");
    expect(guests()).toEqual([5, 4, 6]);
    click("Undo");
    expect(guests()).toEqual([null, null, null]);
    expect(getPublicConfig).toHaveBeenCalledTimes(1);
    expect(network).not.toHaveBeenCalled();
  });

  it("can unseat guests without removing names, and undo a reseat at another table", async () => {
    await openParty();
    click(/Ford 3 guests/);
    click("Seat 3 guests");
    expect(guests()).toEqual([1, 2, 3]);
    click(/Ford 3 guests/);
    const next = useGuestListStore.getState().list?.tables[0]?.id;
    fireEvent.change(screen.getByRole("combobox", { name: "Choose table" }), { target: { value: next } });
    click("Move 3 guests");
    expect(useGuestListStore.getState().list?.guests.every((guest) => guest.tableId === next)).toBe(true);
    click("Undo");
    expect(useGuestListStore.getState().list?.guests.every((guest) => guest.tableId !== next)).toBe(true);
    click(/Ford 3 guests/);
    click("Unseat 3 guests");
    expect(guests()).toEqual([null, null, null]);
    click("Undo");
    expect(guests()).toEqual([1, 2, 3]);
    click(/Guest list/);
    expect(screen.getByRole("button", { name: "Seat a party" })).toBeTruthy();
  });
});
