import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock, type MockInstance } from "vitest";
import { memoryBackend, withBackend, type CacheBackend } from "../../lib/idb-cache.js";
import { noticeWords } from "../../components/guest-list/words.js";
import { KIT_STORAGE_KEY } from "../../lib/guest-list/kit-switch.js";
import { emptyGuestList, type Guest, type GuestList, type KitTable } from "../../lib/guest-list/model.js";
import { createGuestListStore, stampOf, type GuestListStore, type Opened } from "../../lib/guest-list/store.js";
import { AUTOSAVE_MS, useGuestListStore } from "../../stores/guest-list-store.js";
import { GuestListPage } from "../GuestListPage.js";
import { GuestPaperPage } from "../GuestPaperPage.js";

// ---------------------------------------------------------------------------
// The planner's paper: the table plan for the door, guests by table, place
// cards and covers for the caterer, all from the one list kept on this device.
// The list is kept in a memory store injected as the page's store, so every
// case runs the real paper functions and page state. The one network module
// is stubbed only so that a call to it, which must never happen here, shows.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ getPublicConfig: vi.fn() }));
vi.mock("../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/configurations.js")>(),
  getPublicConfig: mocks.getPublicConfig,
}));

const PLAN_ID = "3f2b8c1e-9d4a-4b6f-8a1c-2e7d5f0a9b34";
const PAPER = `/plan/${PLAN_ID}/guests/paper`;
const CANARY = "Zanzibar-Q7";
const TABLE_CANARY = "Morag Quillfeather";
const TITLE = "Fraser and Okafor";
const REMOVED_ELSEWHERE_WORDS = "This list is no longer kept in this browser. It was deleted in another tab, or this browser's stored data was cleared.";
const ADDED_AFTER_DELETE_WORDS = "This list was changed in another tab after it was deleted here. It is kept in this browser again.";
const REPLACED_ELSEWHERE_WORDS = "This list was deleted in another tab, and the list started there since is shown here instead. Your last change here was not kept.";
const PRINT_OF_OLDER_COPY_WORDS = "That printout was made from an older copy of this list, which was changed in another tab. Do not use that printout: print it again.";
const REMOVED_BY_RULE_WORDS ="This list was removed from this browser: a list is removed 30 days after its event, or 90 days after its last change.";
const OTHER_TAB_BUSY_WORDS = "Another tab is busy with this list, so your last change is not kept yet. It is tried again while this page is open. Stay on this page until it is kept.";
const PRINT_HELD_WORDS = "Another tab is busy with this list, so nothing was printed. Press Print again in a moment.";
const OTHER_TAB_BUSY_PRINT_HELD_WORDS = "Another tab is busy with this list, so your last change is not kept yet and nothing was printed. Stay on this page until it is kept, then press Print again.";
const BROWSER_PRINT_OF_OLDER_COPY_WORDS = "A printout made with the browser's own Print during this print may be from an older copy of this list. Do not use it: print it again.";
const SHEET_LINKS = [
  ["Table plan", "table-plan"],
  ["Guests by table", "by-table"],
  ["Place cards", "place-cards"],
  ["Host & VIP guide", "host-guide"],
  ["Covers for the caterer", "covers"],
] as const;

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const FIRST = ["Ailsa", "Brodie", "Catriona", "Duncan", "Eilidh", "Fergus", "Iona", "Lachlan"];
const LAST = [
  "Abbott", "Baird", "Campbell", "Douglas", "Ewing", "Fraser", "Gordon", "Hamilton", "Irvine", "Johnston", "Kerr",
  "Lindsay", "Murray", "Nisbet", "Ogilvie", "Paterson", "Quinn", "Ross", "Stewart", "Thomson", "Urquhart",
  "Wallace", "Young",
];

interface FixtureGuest {
  readonly first: string;
  readonly last: string;
  readonly table: number | null;
  readonly seat: number | null;
}

/**
 * 180 guests and 18 tables of ten. The first 172 are seated in order (tables 1
 * to 17 full, two at table 18); the last 8 have no seat (four Wallaces whose
 * namesakes are seated, and every Young). The fourth guest's surname is the
 * canary; table 2's own name is a person's name.
 */
function fixture(): readonly FixtureGuest[] {
  return Array.from({ length: 180 }, (_, i) => {
    const first = FIRST[i % FIRST.length] ?? "Ailsa";
    const last = i === 3 ? CANARY : LAST[Math.floor(i / FIRST.length)] ?? "Abbott";
    const seated = i < 172;
    return { first, last, table: seated ? Math.floor(i / 10) + 1 : null, seat: seated ? (i % 10) + 1 : null };
  });
}

const GUESTS = fixture();
const SEATED = GUESTS.filter((g) => g.table !== null);
const UNSEATED = GUESTS.filter((g) => g.table === null);

function fullName(g: FixtureGuest): string {
  return `${g.first} ${g.last}`;
}

function table(n: number, name = ""): KitTable {
  return { id: uuid(n), number: n, name, seats: 10 };
}

function list180(patch: Partial<GuestList> = {}): GuestList {
  const guests: Guest[] = GUESTS.map((g, i) => ({
    id: uuid(1000 + i),
    name: fullName(g),
    party: "",
    tableId: g.table === null ? null : uuid(g.table),
    seat: g.seat,
  }));
  const tables = Array.from({ length: 18 }, (_, i) => table(i + 1, i === 0 ? "Top table" : i === 1 ? TABLE_CANARY : ""));
  return {
    ...emptyGuestList(PLAN_ID, "2026-11-14T09:00:00.000Z"),
    title: TITLE,
    eventDate: "2027-06-12",
    guests,
    tables,
    ...patch,
  };
}

function memoryStore(backend: CacheBackend = memoryBackend()): GuestListStore {
  return createGuestListStore(withBackend<unknown>(backend));
}

async function storeHolding(list: GuestList, backend: CacheBackend = memoryBackend()): Promise<GuestListStore> {
  const store = memoryStore(backend);
  expect((await store.save(list, null)).kind).toBe("saved");
  return store;
}

/**
 * Another tab of the same browser changes the list: a device store of its own
 * over the same storage opens what is kept, changes it and saves it.
 */
async function otherTabSaves(backend: CacheBackend, change: (kept: GuestList) => GuestList): Promise<void> {
  const tab = memoryStore(backend);
  const opened = await tab.open(PLAN_ID);
  if (opened.kind !== "ready") throw new Error("nothing is kept for the other tab to change");
  expect((await tab.save(change(opened.list), stampOf(opened.list))).kind).toBe("saved");
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function Where(): ReactElement {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

/** Another page of the same app, where "Back to the list" leads, with a way back to the paper. */
function ListStandIn(): ReactElement {
  return (
    <main data-testid="list">
      <p>list</p>
      <Link to={`${PAPER}?kit=on`}>Back to the paper</Link>
    </main>
  );
}

function open(entry: string, store?: GuestListStore): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/plan/:code/guests/paper" element={<GuestPaperPage store={store} />} />
        <Route path="/plan/:code/guests" element={<ListStandIn />} />
        <Route path="/plan" element={<p data-testid="planner">planner</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

/**
 * Leaves the paper for another page of the app by its own "Back to the list"
 * link. The page unmounts; the page state is left exactly as it was.
 */
async function leaveForTheList(): Promise<void> {
  fireEvent.click(within(tools()).getByRole("link", { name: "Back to the list" }));
  await screen.findByTestId("list");
  expect(screen.queryByTestId("guest-paper-page")).toBeNull();
  expect(state().planId).toBe(PLAN_ID);
}

/** Comes back to the paper by a link inside the same router: the page mounts again over the same page state. */
async function comeBackToThePaper(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("link", { name: "Back to the paper" }));
  return paper("table-plan");
}

function metas(name: string): HTMLMetaElement[] {
  return Array.from(document.head.querySelectorAll<HTMLMetaElement>(`meta[name='${name}']`));
}

function state(): ReturnType<typeof useGuestListStore.getState> {
  return useGuestListStore.getState();
}

function currentList(): GuestList {
  const list = state().list;
  if (list === null) throw new Error("no list open");
  return list;
}

/** The sheet as printed: the paper, not the tools above it. */
async function paper(sheet: string): Promise<HTMLElement> {
  const found = await screen.findByTestId("guest-paper-sheet");
  expect(found.getAttribute("data-sheet")).toBe(sheet);
  return found;
}

function tools(): HTMLElement {
  return screen.getByTestId("guest-paper-tools");
}

function text(element: Element | null | undefined): string {
  return element?.textContent ?? "";
}

function fontsReady(ready: Promise<unknown>): void {
  Object.defineProperty(document, "fonts", { value: { ready }, configurable: true });
}

let fetchSpy: MockInstance<typeof fetch>;
let printSpy: Mock<() => void>;

beforeEach(() => {
  mocks.getPublicConfig.mockReset();
  fetchSpy = vi.spyOn(globalThis, "fetch");
  printSpy = vi.fn<() => void>();
  Object.defineProperty(window, "print", { value: printSpy, configurable: true, writable: true });
  window.localStorage.clear();
  document.title = "before";
  state().reset();
});

afterEach(() => {
  cleanup();
  state().reset();
  window.localStorage.clear();
  Reflect.deleteProperty(document, "fonts");
  Reflect.deleteProperty(window, "print");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// The switch, the address and the head (the kit's gate)
// ---------------------------------------------------------------------------

describe("the guest paper page: the switch and the address", () => {
  it("is the not-found page with the switch off, and makes no request", () => {
    open(PAPER, memoryStore());
    expect(screen.getByTestId("not-found")).toBeTruthy();
    expect(screen.queryByTestId("guest-paper-page")).toBeNull();
    expect(mocks.getPublicConfig).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("with a malformed plan id, says the address is not a plan and makes no request", () => {
    open("/plan/not-a-uuid/guests/paper?kit=on", memoryStore());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("This address is not a plan");
    expect(screen.getByRole("link", { name: "Open the planner" }).getAttribute("href")).toBe("/plan");
    expect(screen.queryByTestId("guest-paper-page")).toBeNull();
    expect(screen.queryByTestId("not-found")).toBeNull();
    expect(mocks.getPublicConfig).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("puts the page on its ivory register when the switch is on and the plan id is well formed", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    const root = screen.getByTestId("guest-paper-page");
    expect(root.className).toBe("gp");
    expect(root.getAttribute("data-register")).toBe("ivory");
    await paper("table-plan");
  });

  it("answers on a later visit with no parameter once the switch was remembered", async () => {
    window.localStorage.setItem(KIT_STORAGE_KEY, "on");
    open(PAPER, await storeHolding(list180()));
    await paper("table-plan");
  });

  it("sets noindex and no-referrer in the head and removes them on leaving", async () => {
    const view = open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    expect(document.title).toBe("Table plan and paper");
    expect(metas("robots").map((m) => m.content)).toEqual(["noindex, nofollow"]);
    expect(metas("referrer").map((m) => m.content)).toEqual(["no-referrer"]);
    // Taking the tag away does not take the policy back: the site's own is set again as the page leaves.
    const policies: string[] = [];
    const append = document.head.append.bind(document.head);
    vi.spyOn(document.head, "append").mockImplementation((...nodes) => {
      for (const node of nodes) if (node instanceof HTMLMetaElement && node.name === "referrer") policies.push(node.content);
      append(...nodes);
    });
    view.unmount();
    expect(policies).toEqual(["strict-origin-when-cross-origin"]);
    expect(metas("robots")).toHaveLength(0);
    expect(metas("referrer")).toHaveLength(0);
    expect(document.title).toBe("before");
  });

  it("opens the one list however the plan's id is typed in the address", async () => {
    open(`/plan/${PLAN_ID.toUpperCase()}/guests/paper?kit=on&sheet=covers`, await storeHolding(list180()));
    expect(within(await paper("covers")).getByRole("heading", { level: 2 }).textContent).toBe("172 covers, 18 tables");
  });

  it("keeps the head private on the malformed-address sheet too", () => {
    const view = open("/plan/not-a-uuid/guests/paper?kit=on", memoryStore());
    expect(metas("robots").map((m) => m.content)).toEqual(["noindex, nofollow"]);
    expect(metas("referrer").map((m) => m.content)).toEqual(["no-referrer"]);
    view.unmount();
    expect(metas("robots")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Opening the list
// ---------------------------------------------------------------------------

describe("the guest paper page: opening the list", () => {
  it("shows the working state while the list opens, then the sheet", async () => {
    const inner = await storeHolding(list180());
    const gate = deferred<Opened>();
    const store: GuestListStore = { ...inner, open: () => gate.promise };
    open(`${PAPER}?kit=on`, store);
    const status = await screen.findByRole("status");
    expect(status.textContent).toBe("Opening your guest list…");
    expect(document.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(screen.queryByTestId("guest-paper-sheet")).toBeNull();
    gate.resolve(await inner.open(PLAN_ID));
    await paper("table-plan");
    expect(screen.queryByText("Opening your guest list…")).toBeNull();
    expect(document.querySelector("[data-activity-indicator]")).toBeNull();
  });

  it("says when the list kept here cannot be read, and links back to the list", async () => {
    const store: GuestListStore = { ...memoryStore(), open: () => Promise.resolve({ kind: "unreadable" }) };
    open(`${PAPER}?kit=on`, store);
    expect(await screen.findByText("A list was kept here for this plan, but it cannot be read.")).toBeTruthy();
    const back = screen.getByRole("link", { name: "Back to the list" });
    expect(back.getAttribute("href")).toBe(`/plan/${PLAN_ID}/guests?kit=on`);
    expect(screen.queryByTestId("guest-paper-sheet")).toBeNull();
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
  });

  it("keeps the list already open for this plan, with its undo, and reads the device once as it mounts", async () => {
    const store = await storeHolding(list180());
    await act(async () => {
      await state().open(PLAN_ID, store);
      state().apply((list) => ({ ...list, title: "Changed on the list page" }));
      await state().flush();
    });
    expect(state().canUndo).toBe(true);
    const openSpy = vi.spyOn(store, "open");
    open(`${PAPER}?kit=on`, store);
    const sheet = await paper("table-plan");
    // The mount reads the device (once), but opens nothing afresh: the list, and its undo, are the ones held.
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(state().canUndo).toBe(true);
    expect(state().takeUps).toBe(0);
    expect(text(sheet.querySelector(".gp-leaf__title"))).toBe("Changed on the list page");
  });

  it("never shows a list past its removal day", async () => {
    const store = await storeHolding(list180({ eventDate: "2020-01-01" }));
    open(`${PAPER}?kit=on`, store);
    const sheet = await paper("table-plan");
    expect(sheet.querySelectorAll(".gp-az__entry")).toHaveLength(0);
    expect(text(sheet)).not.toContain("Abbott");
    expect(await store.open(PLAN_ID)).toEqual({ kind: "new" });
  });
});

// ---------------------------------------------------------------------------
// The table plan for the door
// ---------------------------------------------------------------------------

/** The plan as the door shows it, worked out here independently of the page. */
function expectedPlan(): readonly (readonly [string, string, number])[] {
  const order = new Intl.Collator("en-GB", { sensitivity: "base" });
  return [...SEATED]
    .sort((a, b) => order.compare(`${a.last} ${a.first}`, `${b.last} ${b.first}`))
    .map((g) => [g.last.charAt(0).toUpperCase(), `${g.last}, ${g.first}`, g.table ?? 0] as const);
}

describe("the guest paper page: the table plan", () => {
  it("the table plan holds exactly the seated guests, under their letters", async () => {
    open(`${PAPER}?kit=on&sheet=table-plan`, await storeHolding(list180()));
    const sheet = await paper("table-plan");
    const shown: (readonly [string, string, number])[] = [];
    const letters: string[] = [];
    for (const group of Array.from(sheet.querySelectorAll(".gp-az__group"))) {
      const letter = text(group.querySelector(".gp-az__letter"));
      letters.push(letter);
      for (const entry of Array.from(group.querySelectorAll(".gp-az__entry"))) {
        const number = text(entry.querySelector(".gp-az__table")).replace(/\D/g, "");
        shown.push([letter, text(entry.querySelector(".gp-az__name")), Number(number)]);
      }
    }
    expect(shown).toHaveLength(172);
    expect(shown).toEqual(expectedPlan());
    expect(letters).toEqual([...new Set(expectedPlan().map(([letter]) => letter))]);
    // Each letter's heading stands with its first name, so paper cannot part them.
    for (const group of Array.from(sheet.querySelectorAll(".gp-az__group"))) {
      const lead = group.querySelector(".gp-az__lead");
      expect(lead?.querySelector(".gp-az__letter")).not.toBeNull();
      expect(lead?.querySelectorAll(".gp-az__entry")).toHaveLength(1);
    }
    for (const g of UNSEATED) {
      expect(text(sheet)).not.toContain(fullName(g));
      expect(text(sheet)).not.toContain(`${g.last}, ${g.first}`);
    }
  });

  it("says how many guests are not on it", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    expect(screen.getByText("8 guests have no seat, so they are not on it")).toBeTruthy();
    expect(within(tools()).getByText("172 names")).toBeTruthy();
    expect(within(tools()).getByRole("heading", { level: 1 }).textContent).toBe("Table plan");
  });

  it("says nothing of guests with no seat when everyone is seated", async () => {
    const all = list180();
    open(`${PAPER}?kit=on`, await storeHolding({ ...all, guests: all.guests.slice(0, 172) }));
    await paper("table-plan");
    expect(within(tools()).getByText("172 names")).toBeTruthy();
    expect(screen.queryByText(/no seat, so/)).toBeNull();
  });

  it("heads the plan with the event's date, its name and the words for the door", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    const sheet = await paper("table-plan");
    expect(text(sheet.querySelector(".gp-eyebrow"))).toBe("Saturday 12 June 2027");
    expect(within(sheet).getByRole("heading", { level: 2 }).textContent).toBe(TITLE);
    expect(within(sheet).getByText("Please find your table")).toBeTruthy();
  });

  it("invents nothing when the list has no date and no name", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180({ eventDate: null, title: "" })));
    const sheet = await paper("table-plan");
    expect(sheet.querySelector(".gp-eyebrow")).toBeNull();
    expect(within(sheet).getByRole("heading", { level: 2 }).textContent).toBe("Table plan");
  });

  it("an unknown sheet shows the table plan", async () => {
    open(`${PAPER}?kit=on&sheet=nonsense`, await storeHolding(list180()));
    const sheet = await paper("table-plan");
    expect(sheet.querySelectorAll(".gp-az__entry")).toHaveLength(172);
    expect(within(tools()).getByRole("link", { name: "Table plan" }).getAttribute("aria-current")).toBe("page");
  });
});

// ---------------------------------------------------------------------------
// Guests by table, place cards, covers
// ---------------------------------------------------------------------------

describe("the guest paper page: the other sheets", () => {
  it("lists each table by number, with its own name and its guests by seat", async () => {
    // Table 3's guests are kept out of seat order, to show the sheet orders them.
    const all = list180();
    const guests = [...all.guests.slice(0, 20), ...all.guests.slice(20, 30).reverse(), ...all.guests.slice(30)];
    open(`${PAPER}?kit=on&sheet=by-table`, await storeHolding({ ...all, guests }));
    const sheet = await paper("by-table");
    const blocks = Array.from(sheet.querySelectorAll(".gp-table"));
    expect(blocks).toHaveLength(18);
    expect(text(blocks[0]?.querySelector(".gp-table__number"))).toBe("Table 1");
    expect(text(blocks[0]?.querySelector(".gp-table__name"))).toBe("Top table");
    expect(blocks[2]?.querySelector(".gp-table__name")).toBeNull();
    const third = Array.from(blocks[2]?.querySelectorAll("li") ?? []).map((li) => [
      text(li.querySelector(".gp-table__seat")),
      text(li.querySelector(".gp-table__guest")),
    ]);
    expect(third).toEqual(SEATED.slice(20, 30).map((g) => [String(g.seat), fullName(g)]));
    expect(blocks[17]?.querySelectorAll("li")).toHaveLength(2);
    expect(within(tools()).getByText("172 names")).toBeTruthy();
    expect(within(tools()).getByRole("heading", { level: 1 }).textContent).toBe("Guests by table");
  });

  it("makes one card a seated guest, ten to a page, with the name and the table", async () => {
    open(`${PAPER}?kit=on&sheet=place-cards`, await storeHolding(list180()));
    const sheet = await paper("place-cards");
    const pages = Array.from(sheet.querySelectorAll(".gp-cards-page"));
    expect(pages.map((page) => page.querySelectorAll(".gp-card").length)).toEqual([...Array<number>(17).fill(10), 2]);
    const cards = Array.from(sheet.querySelectorAll(".gp-card")).map((card) => [
      text(card.querySelector(".gp-card__name")),
      text(card.querySelector(".gp-card__table")),
    ]);
    expect(cards).toEqual(SEATED.map((g) => [fullName(g), `Table ${String(g.table)}`]));
    // Every card carries its cut marks.
    for (const card of Array.from(sheet.querySelectorAll(".gp-card"))) {
      expect(card.querySelector(".gp-cut")?.getAttribute("aria-hidden")).toBe("true");
    }
    expect(within(tools()).getByText("172 cards")).toBeTruthy();
    expect(screen.getByText("8 guests have no seat, so they are not on it")).toBeTruthy();
    // Cards are cut apart: no version line is printed on them, so no page holds it alone.
    expect(sheet.querySelector(".gp-foot")).toBeNull();
    expect(sheet.querySelector(".gp-running")).toBeNull();
    expect(sheet.querySelector("table, tfoot")).toBeNull();
  });

  it("marks each card's name with the size step for its length, so a long name is set smaller", async () => {
    const medium = "Alexander Hamish Lachlan Macdonald-Stewart";
    const long = "Dame Wilhelmina Christabel Constance Featherstonehaugh Cholmondeley Marjoribanks";
    const all = list180();
    const guests = all.guests.map((g, at) => (at === 0 ? { ...g, name: medium } : at === 1 ? { ...g, name: long } : g));
    open(`${PAPER}?kit=on&sheet=place-cards`, await storeHolding({ ...all, guests }));
    const sheet = await paper("place-cards");
    const steps = new Map(Array.from(sheet.querySelectorAll(".gp-card__name")).map((name) => [text(name), name.getAttribute("data-step")]));
    expect([steps.get(medium), steps.get(long)]).toEqual(["2", "3"]);
    expect(steps.get(fullName(SEATED[2] ?? expect.unreachable("no third seated guest")))).toBe("1");
    expect(new Set(steps.values())).toEqual(new Set(["1", "2", "3"]));
  });

  it("sets no page margin of its own on any sheet: the stylesheet leaves the browser none to print the address in", async () => {
    open(`${PAPER}?kit=on&sheet=place-cards`, await storeHolding(list180()));
    await paper("place-cards");
    for (const [name, sheet] of SHEET_LINKS) {
      fireEvent.click(within(tools()).getByRole("link", { name }));
      const found = await paper(sheet);
      expect(screen.getByTestId("guest-paper-page").querySelectorAll("style")).toHaveLength(0);
      // The room at the head of every printed page is a table's header group, which a browser repeats as it does the footer.
      const heads = found.querySelectorAll('table > thead[aria-hidden="true"]');
      expect(heads).toHaveLength(sheet === "place-cards" ? 0 : 1);
      if (heads[0] !== undefined) expect(text(heads[0])).toBe("");
    }
  });

  it("says on the paper itself how many guests have no table, where the caterer and the door read it", async () => {
    open(`${PAPER}?kit=on&sheet=covers`, await storeHolding(list180()));
    const missing = within(await paper("covers")).getByText("8 more guests on the list have no table yet. They are not counted here.");
    expect(missing.closest("[aria-hidden]")).toBeNull();
    for (const [name, sheet] of [["Table plan", "table-plan"], ["Guests by table", "by-table"], ["Host & VIP guide", "host-guide"]] as const) {
      fireEvent.click(within(tools()).getByRole("link", { name }));
      expect(within(await paper(sheet)).getByText("8 guests on the list have no table yet, so they are not on this sheet.")).toBeTruthy();
    }
    fireEvent.click(within(tools()).getByRole("link", { name: "Place cards" }));
    expect(text(await paper("place-cards"))).not.toMatch(/no table yet/u);
  });

  it("prints no such line when every guest has a table", async () => {
    const all = list180();
    open(`${PAPER}?kit=on&sheet=covers`, await storeHolding({ ...all, guests: all.guests.slice(0, 172) }));
    expect(text(await paper("covers"))).not.toMatch(/no table yet/u);
    fireEvent.click(within(tools()).getByRole("link", { name: "Table plan" }));
    expect(text(await paper("table-plan"))).not.toMatch(/no table yet/u);
  });

  it("the covers sheet holds no guest's name", async () => {
    open(`${PAPER}?kit=on&sheet=covers`, await storeHolding(list180()));
    const sheet = await paper("covers");
    expect(within(sheet).getByRole("heading", { level: 2 }).textContent).toBe("172 covers, 18 tables");
    const lines = Array.from(sheet.querySelectorAll(".gp-covers__line")).map((line) => text(line));
    expect(lines).toEqual([...Array.from({ length: 17 }, (_, i) => `Table ${String(i + 1)}10`), "Table 182"]);
    expect(within(sheet).getByText(
      "No guest's name is on this sheet. Diets and allergies are not held here: ask each guest, or give the kitchen a count.",
    )).toBeTruthy();
    // The whole page, tools and all: no guest's name, no table's own name, no event name.
    const page = text(screen.getByTestId("guest-paper-page"));
    expect(page).not.toContain(CANARY);
    for (const g of GUESTS) expect(page).not.toContain(fullName(g));
    expect(page).not.toContain(TABLE_CANARY);
    expect(page).not.toContain("Top table");
    expect(page).not.toContain(TITLE);
    expect(sheet.querySelectorAll("img")).toHaveLength(0);
    expect(within(tools()).getByText("172 covers")).toBeTruthy();
  });

  it("the host and VIP guide renders private table rings and names without touching covers", async () => {
    open(`${PAPER}?kit=on&sheet=host-guide`, await storeHolding(list180()));
    const sheet = await paper("host-guide");
    expect(within(sheet).getByRole("heading", { level: 2 }).textContent).toBe("Host & VIP table guide");
    expect(within(sheet).getByText(/Private · Host & front-of-house only/)).toBeTruthy();
    expect(sheet.querySelectorAll(".gp-ring")).toHaveLength(18);
    expect(within(sheet).getByText("Top table")).toBeTruthy();
    expect(within(tools()).getByText("172 names")).toBeTruthy();
  });

  it("the five sheet links change only the sheet, and every link carries the switch", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    for (const [name, sheet] of SHEET_LINKS) {
      const href = within(tools()).getByRole("link", { name }).getAttribute("href") ?? "";
      const url = new URL(href, "https://venviewer.test");
      expect(url.pathname).toBe(PAPER);
      expect(url.searchParams.get("kit")).toBe("on");
      expect(url.searchParams.get("sheet")).toBe(sheet);
    }
    const back = within(tools()).getByRole("link", { name: "Back to the list" });
    expect(back.getAttribute("href")).toBe(`/plan/${PLAN_ID}/guests?kit=on`);

    fireEvent.click(within(tools()).getByRole("link", { name: "Place cards" }));
    await paper("place-cards");
    expect(within(tools()).getByRole("link", { name: "Place cards" }).getAttribute("aria-current")).toBe("page");
    expect(within(tools()).getByRole("link", { name: "Table plan" }).getAttribute("aria-current")).toBeNull();
    const where = new URL(text(screen.getByTestId("where")), "https://venviewer.test");
    expect(where.searchParams.get("sheet")).toBe("place-cards");
    expect(where.searchParams.get("kit")).toBe("on");

    fireEvent.click(within(tools()).getByRole("link", { name: "Back to the list" }));
    expect(await screen.findByTestId("list")).toBeTruthy();
  });

  it("carries the switch on its links even when the device remembered it and the address did not", async () => {
    window.localStorage.setItem(KIT_STORAGE_KEY, "on");
    open(`${PAPER}?sheet=covers`, await storeHolding(list180()));
    await paper("covers");
    const href = within(tools()).getByRole("link", { name: "Guests by table" }).getAttribute("href") ?? "";
    const url = new URL(href, "https://venviewer.test");
    expect(url.searchParams.get("kit")).toBe("on");
    expect(url.searchParams.get("sheet")).toBe("by-table");
  });
});

// ---------------------------------------------------------------------------
// The version and the print
// ---------------------------------------------------------------------------

describe("the guest paper page: printing", () => {
  /**
   * The version as each sheet shows it: in the tools on screen, and for the
   * three list sheets once in the sheet's foot and once in the footer that
   * paper repeats on every page. That footer is a real table's <tfoot>: a
   * browser repeats a footer group on every printed page only for a real
   * table (Chromium prints a <div> styled as one once, on the last page).
   * Place cards carry no printed version line and no such table.
   */
  async function expectVersionEverywhere(line: string): Promise<void> {
    for (const [name, sheet] of SHEET_LINKS) {
      fireEvent.click(within(tools()).getByRole("link", { name }));
      const found = await paper(sheet);
      expect(text(tools().querySelector(".gp-tools__version"))).toBe(line);
      const feet = found.querySelectorAll(".gp-foot");
      const tables = found.querySelectorAll("table");
      const footers = found.querySelectorAll("tfoot");
      if (sheet === "place-cards") {
        expect(feet).toHaveLength(0);
        expect(tables).toHaveLength(0);
        expect(footers).toHaveLength(0);
        expect(found.querySelector(".gp-running")).toBeNull();
      } else {
        // One frame: a table that is not a table to assistive technology, its
        // body holding the whole sheet, and one footer: the version.
        expect(tables).toHaveLength(1);
        const frame = tables[0];
        expect(frame?.getAttribute("role")).toBe("presentation");
        expect(frame?.querySelectorAll(":scope > tbody > tr > td")).toHaveLength(1);
        expect(frame?.querySelector(":scope > tbody > tr > td")?.contains(found.querySelector(".gp-leaf__title"))).toBe(true);
        expect(footers).toHaveLength(1);
        const repeated = frame?.querySelector(':scope > tfoot[aria-hidden="true"]');
        expect(repeated).toBe(footers[0]);
        expect(text(repeated)).toBe(line);
        // The version a screen reader hears: the sheet's own foot, never hidden.
        expect(feet).toHaveLength(1);
        expect(text(feet[0])).toBe(line);
        expect(feet[0]?.closest("[aria-hidden]")).toBeNull();
        expect(feet[0]?.closest("tfoot")).toBeNull();
      }
    }
  }

  it("says \"Not yet printed\" on every sheet before the first print", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    await expectVersionEverywhere("Not yet printed");
  });

  it("carries the version and the day it was printed on every sheet, and on every printed page", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180({ paperVersion: 6, printedAt: "2026-11-13T18:20:00.000Z" })));
    await paper("table-plan");
    await expectVersionEverywhere("Version 6 · printed 13 November 2026");
  });

  it("tells the day of a print in the device's own time zone, and the event's date as it was typed", async () => {
    const zone = process.env.TZ;
    // Summer in Glasgow: 23:30 UTC on 15 July is 00:30 on 16 July there.
    process.env.TZ = "Europe/London";
    try {
      open(`${PAPER}?kit=on`, await storeHolding(list180({
        paperVersion: 6,
        printedAt: "2026-07-15T23:30:00.000Z",
        eventDate: "2027-06-12",
      })));
      const sheet = await paper("table-plan");
      expect(text(sheet.querySelector(".gp-running"))).toBe("Version 6 · printed 16 July 2026");
      expect(text(tools().querySelector(".gp-tools__version"))).toBe("Version 6 · printed 16 July 2026");
      expect(text(sheet.querySelector(".gp-eyebrow"))).toBe("Saturday 12 June 2027");
    } finally {
      if (zone === undefined) Reflect.deleteProperty(process.env, "TZ");
      else process.env.TZ = zone;
    }
  });

  it("Print waits for the fonts, records the version, saves, then prints", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const inner = await storeHolding(list180());
    const events: string[] = [];
    const store: GuestListStore = {
      ...inner,
      save: async (list, loaded) => {
        events.push(`save v${String(list.paperVersion)}`);
        const answer = await inner.save(list, loaded);
        events.push("saved");
        return answer;
      },
    };
    printSpy.mockImplementation(() => {
      // What is on the paper at the moment it prints: the footer every page carries.
      events.push("print", text(document.querySelector(".gp-running")));
    });
    const fonts = deferred<undefined>();
    fontsReady(fonts.promise);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    // A second click while waiting does nothing.
    fireEvent.click(button);
    await act(async () => {
      await Promise.resolve();
    });
    expect(printSpy).not.toHaveBeenCalled();
    expect(currentList().paperVersion).toBe(0);
    expect(events).toEqual([]);

    fonts.resolve(undefined);
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(events).toEqual(["save v1", "saved", "print", "Version 1 · printed 15 November 2026"]);
    expect(currentList().paperVersion).toBe(1);
    expect(currentList().printedAt).toBe("2026-11-15T10:00:00.000Z");
    const kept = await inner.open(PLAN_ID);
    expect(kept.kind === "ready" ? kept.list.paperVersion : null).toBe(1);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(printSpy).toHaveBeenCalledTimes(1);
  });

  it("does not print another page when the planner leaves while Print is waiting", async () => {
    const fonts = deferred<undefined>();
    fontsReady(fonts.promise);
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    fireEvent.click(within(tools()).getByRole("link", { name: "Back to the list" }));
    expect(await screen.findByTestId("list")).toBeTruthy();
    fonts.resolve(undefined);
    await act(async () => {
      await state().flush();
    });
    expect(printSpy).not.toHaveBeenCalled();
    // Nothing went to paper, so no version was recorded.
    expect(currentList().paperVersion).toBe(0);
  });

  it("a first print is version 1, and printing again unchanged keeps the version", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(currentList().paperVersion).toBe(1);
    fireEvent.click(button);
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(2); });
    expect(currentList().paperVersion).toBe(1);
    expect(text(document.querySelector(".gp-foot"))).toMatch(/^Version 1 · printed /);
  });

  it("a list changed since its last print prints as the next version", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180({
      paperVersion: 6,
      changedSincePrint: true,
      printedAt: "2026-11-13T18:20:00.000Z",
    })));
    await paper("table-plan");
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(currentList().paperVersion).toBe(7);
    expect(currentList().changedSincePrint).toBe(false);
  });

  it("the browser's own Print command records the version before the paper is laid out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const store = await storeHolding(list180({ paperVersion: 2, changedSincePrint: true, printedAt: "2026-11-10T09:00:00.000Z" }));
    open(`${PAPER}?kit=on&sheet=covers`, store);
    const sheet = await paper("covers");
    expect(text(sheet.querySelector(".gp-foot"))).toBe("Version 2 · printed 10 November 2026 · changed since");
    // A listener added after the page's runs after it, as the browser's print
    // layout does: it reads what will be printed.
    let laidOut = "";
    const read = (): void => { laidOut = text(sheet.querySelector(".gp-running")); };
    window.addEventListener("beforeprint", read);
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    window.removeEventListener("beforeprint", read);
    expect(laidOut).toBe("Version 3 · printed 15 November 2026");
    await act(async () => {
      await state().flush();
    });
    const kept = await store.open(PLAN_ID);
    expect(kept.kind === "ready" ? kept.list.paperVersion : null).toBe(3);
  });

  it("prints the newest list kept on this device: a change made in another tab is taken up first, and nothing is lost", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    printSpy.mockImplementation(() => {
      expect(text(document.querySelector(".gp-leaf__title"))).toBe("Fraser and Okafor, at last");
    });
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    // The list, changed in a second tab after this one opened it.
    await otherTabSaves(backend, (theirs) => ({
      ...theirs,
      title: "Fraser and Okafor, at last",
      changedSincePrint: true,
      updatedAt: "2026-11-14T10:00:00.000Z",
    }));

    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    await act(async () => {
      await state().flush();
    });
    const kept = await memoryStore(backend).open(PLAN_ID);
    if (kept.kind !== "ready") throw new Error("the list was not kept");
    expect(kept.list.title).toBe("Fraser and Okafor, at last");
    expect(kept.list.paperVersion).toBe(1);
    expect(within(tools()).queryByText("This list was also changed in another tab. This tab's version was kept.")).toBeNull();
  });

  it("takes up another tab's print when the window gains focus, so the next print never goes back a version", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    await otherTabSaves(backend, (theirs) => ({
      ...theirs,
      paperVersion: 4,
      changedSincePrint: false,
      printedAt: "2026-11-14T10:00:00.000Z",
      updatedAt: "2026-11-14T10:00:00.000Z",
    }));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    await waitFor(() => { expect(text(within(tools()).getByText(/^Version 4/))).toMatch(/^Version 4 · printed /); });
  });

  it("says in its tools when another tab changed the list and this tab's version was kept, and the notice closes", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    const notices = tools().querySelector(".gp-tools__notices");
    expect(notices).not.toBeNull();

    // A change here, unsaved, while another tab keeps a newer copy: this tab's print keeps its own.
    const fonts = deferred<undefined>();
    fontsReady(fonts.promise);
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await otherTabSaves(backend, (theirs) => ({ ...theirs, title: "Theirs", updatedAt: "2026-11-14T10:00:00.000Z" }));
    state().apply((list) => ({ ...list, title: "Ours", changedSincePrint: true }));
    fonts.resolve(undefined);
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });

    const words = await within(tools()).findByText("This list was also changed in another tab. This tab's version was kept.");
    expect(tools().querySelector(".gp-tools__notices")).toBe(notices);
    fireEvent.click(within(words.closest("[data-notice]") ?? tools()).getByRole("button", { name: "Close" }));
    expect(within(tools()).queryByText("This list was also changed in another tab. This tab's version was kept.")).toBeNull();
  });

  it("says in its tools when the list is no longer kept in this browser, and the notice closes", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await memoryStore(backend).erase(PLAN_ID);

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    const words = await within(tools()).findByText(REMOVED_ELSEWHERE_WORDS);
    expect(words.closest("[data-notice]")?.getAttribute("data-notice")).toBe("removed-elsewhere");
    expect(state().list?.guests).toEqual([]);
    fireEvent.click(within(words.closest("[data-notice]") ?? tools()).getByRole("button", { name: "Close" }));
    expect(within(tools()).queryByText(REMOVED_ELSEWHERE_WORDS)).toBeNull();
  });

  it("a print waiting to be kept when another tab deletes the list is not written back, and the tools say so", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await memoryStore(backend).erase(PLAN_ID);

    // The browser's own Print command, with no read of the device before it.
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    await act(async () => {
      await state().flush();
    });
    expect((await memoryStore(backend).open(PLAN_ID)).kind).toBe("new");
    expect(await within(tools()).findByText(REMOVED_ELSEWHERE_WORDS)).toBeTruthy();
    expect(state().list?.guests).toEqual([]);
  });

  it("says in its tools when names were added in another tab after the list was deleted here", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    // The list is deleted in this tab (from the list page, whose state this page shares).
    await act(async () => {
      await state().eraseList();
    });
    expect((await memoryStore(backend).open(PLAN_ID)).kind).toBe("new");
    expect((await memoryStore(backend).save(list180({ title: "Theirs" }), null)).kind).toBe("saved");

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    const words = await within(tools()).findByText(ADDED_AFTER_DELETE_WORDS);
    expect(words.closest("[data-notice]")?.getAttribute("data-notice")).toBe("added-after-delete");
    expect(state().list?.title).toBe("Theirs");
    fireEvent.click(within(words.closest("[data-notice]") ?? tools()).getByRole("button", { name: "Close" }));
    expect(within(tools()).queryByText(ADDED_AFTER_DELETE_WORDS)).toBeNull();
  });

  it("a print is not a change undo steps back through", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(state().canUndo).toBe(false);
  });

  it("says when the browser is not keeping the list", async () => {
    const refusing: GuestListStore = {
      open: () => Promise.resolve({ kind: "no-storage" }),
      adoptView: () => undefined,
      forgetPortraits: () => Promise.resolve(),
      save: () => Promise.resolve({ kind: "not-kept" }),
      erase: () => Promise.resolve(),
      eraseUnreadable: () => Promise.resolve(),
      sweep: () => Promise.resolve([]),
    };
    open(`${PAPER}?kit=on`, refusing);
    await paper("table-plan");
    const words = within(tools()).getByText(
      "This browser is not keeping the list. It will be gone when you close this tab. Download it before you leave.",
    );
    // Announced as an alert, by itself: inside the tools' status region it could be read twice.
    expect(words.getAttribute("role")).toBe("alert");
    expect(words.closest("[role='status']")).toBeNull();
  });

  it("keeps the tools' notices region on the page, announced as a status, while it holds no notice", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    const notices = tools().querySelector(".gp-tools__notices[role='status']");
    expect(notices).not.toBeNull();
    expect(notices?.children).toHaveLength(0);
  });

  it("says, as an alert, when the list kept here could not be opened just now", async () => {
    const unread: GuestListStore = {
      open: () => Promise.resolve({ kind: "not-kept" }),
      adoptView: () => undefined,
      forgetPortraits: () => Promise.resolve(),
      save: () => Promise.resolve({ kind: "not-kept" }),
      erase: () => Promise.resolve(),
      eraseUnreadable: () => Promise.resolve(),
      sweep: () => Promise.resolve([]),
    };
    open(`${PAPER}?kit=on`, unread);
    const words = await screen.findByText("The list kept here for this plan could not be opened just now, so there is nothing to print yet.");
    expect(words.getAttribute("role")).toBe("alert");
    expect(screen.queryByText(/This browser is not keeping the list/)).toBeNull();
    // Nothing is known of the list: no sheet of it is shown, and no "0 covers" can go to a caterer.
    expect(screen.queryByTestId("guest-paper-sheet")).toBeNull();
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to the list" }).getAttribute("href")).toBe(`/plan/${PLAN_ID}/guests?kit=on`);
    // Nor does the browser's own Print record a print of it.
    window.dispatchEvent(new Event("beforeprint"));
    expect(currentList().paperVersion).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Tried again just now. It still could not be opened.")).toBeTruthy();
  });

  it("opens the sheet when a second try reads the list", async () => {
    const real = await storeHolding(list180());
    const device = { refuses: true };
    open(`${PAPER}?kit=on&sheet=covers`, { ...real, open: (planId) => (device.refuses ? Promise.resolve({ kind: "not-kept" }) : real.open(planId)) });
    await screen.findByText("The list kept here for this plan could not be opened just now, so there is nothing to print yet.");
    device.refuses = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(within(await paper("covers")).getByRole("heading", { level: 2 }).textContent).toBe("172 covers, 18 tables");
  });

  it("says that an earlier copy is still kept here, when there is one", async () => {
    const real = await storeHolding(list180());
    open(`${PAPER}?kit=on`, { ...real, save: () => Promise.resolve({ kind: "not-kept" }) });
    await paper("table-plan");
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(within(tools()).getByRole("alert").textContent).toBe(
      "This browser is not keeping your latest changes. They will be gone when you close this tab, and an earlier copy of this list stays in this browser. Download the list before you leave.",
    );
  });

  it("says on the screen that the list has changed since the version it names, and not on the sheet that goes out", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180({ paperVersion: 6, changedSincePrint: true, printedAt: "2026-11-13T18:20:00.000Z" })));
    const sheet = await paper("table-plan");
    expect(text(tools().querySelector(".gp-tools__version"))).toBe("Version 6 · printed 13 November 2026");
    expect(within(tools()).getByText("The list has changed since. The next print is version 7.")).toBeTruthy();
    expect(text(sheet.querySelector(".gp-foot"))).toBe("Version 6 · printed 13 November 2026 · changed since");
    let went = "";
    printSpy.mockImplementation(() => { went = text(document.querySelector(".gp-running")); });
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(went).toMatch(/^Version 7 · printed [^·]+$/u);
    expect(within(tools()).queryByText(/The list has changed since/u)).toBeNull();
  });

  it("prints only the sheet Print was pressed on: moving to another sheet while it waits ends that press, and says so", async () => {
    const fonts = deferred<undefined>();
    fontsReady(fonts.promise);
    open(`${PAPER}?kit=on&sheet=covers`, await storeHolding(list180()));
    await paper("covers");
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    fireEvent.click(within(tools()).getByRole("link", { name: "Guests by table" }));
    await paper("by-table");
    fonts.resolve(undefined);
    const words = await within(tools()).findByText("You moved to another sheet before the print was ready, so nothing was printed. Press Print to print this one.");
    expect(words.closest("[role='status']")).not.toBeNull();
    expect(printSpy).not.toHaveBeenCalled();
    expect(currentList().paperVersion).toBe(0);

    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(currentList().paperVersion).toBe(1);
    expect(screen.queryByText(/You moved to another sheet/u)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A print never writes over another tab's list. The browser's own Print
// command makes no read of the device, so the sheet it lays out can be of an
// older copy: the save then gives way to the other tab's list, records the
// print on it as made from an older copy, and the tools say so.
// ---------------------------------------------------------------------------

describe("the guest paper page: a print gives way to another tab's list", () => {
  it("the browser's own Print command, over a list another tab changed unseen, keeps their list and says the printout is of an older copy", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    const sheet = await paper("table-plan");

    // Another tab renames the event and seats one more guest; this page gets no focus or visibility event.
    await otherTabSaves(backend, (kept) => ({
      ...kept,
      title: "Changed in the other tab",
      guests: [...kept.guests, { id: uuid(5000), name: "Morag Example", party: "", tableId: uuid(18), seat: 3 }],
      changedSincePrint: true,
      updatedAt: "2026-11-14T10:00:00.000Z",
    }));
    expect(text(sheet.querySelector(".gp-leaf__title"))).toBe(TITLE);

    // What the browser lays out as the handler returns: the older copy, numbered version 1.
    let laidOut = "";
    let laidOutTitle = "";
    const read = (): void => {
      laidOut = text(document.querySelector(".gp-running"));
      laidOutTitle = text(document.querySelector(".gp-leaf__title"));
    };
    window.addEventListener("beforeprint", read);
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    window.removeEventListener("beforeprint", read);
    expect(laidOut).toBe("Version 1 · printed 15 November 2026");
    expect(laidOutTitle).toBe(TITLE);

    await act(async () => {
      await state().flush();
    });

    // The device holds the other tab's list, and nothing of the older content.
    const kept = await memoryStore(backend).open(PLAN_ID);
    if (kept.kind !== "ready") throw new Error("the list was not kept");
    expect(kept.list.title).toBe("Changed in the other tab");
    expect(kept.list.guests).toHaveLength(181);
    expect(kept.list.guests.map((g) => g.name)).toContain("Morag Example");
    // Its version is the number that was on the sheet, and it is marked changed since that print.
    expect(kept.list.paperVersion).toBe(1);
    expect(kept.list.printedAt).toBe("2026-11-15T10:00:00.000Z");
    expect(kept.list.changedSincePrint).toBe(true);

    // The page says so, and shows the other tab's list.
    const words = await within(tools()).findByText(PRINT_OF_OLDER_COPY_WORDS);
    expect(words.closest("[data-notice]")?.getAttribute("data-notice")).toBe("print-of-older-copy");
    expect(words.closest("[role='status']")).not.toBeNull();
    const now = await paper("table-plan");
    expect(text(now)).toContain("Example, Morag");
    expect(text(now.querySelector(".gp-leaf__title"))).toBe("Changed in the other tab");
    expect(within(tools()).queryByText("This list was also changed in another tab. This tab's version was kept.")).toBeNull();

    fireEvent.click(within(words.closest("[data-notice]") ?? tools()).getByRole("button", { name: "Close" }));
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();

    // Printing it again, as the words ask, gives the changed list the next number.
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(currentList().paperVersion).toBe(2);
    expect(currentList().changedSincePrint).toBe(false);
  });

  it("an ordinary change waiting with the browser's own Print keeps this tab's list and says so, as before", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await otherTabSaves(backend, (kept) => ({ ...kept, title: "Theirs", updatedAt: "2026-11-14T10:00:00.000Z" }));

    act(() => {
      state().apply((list) => ({ ...list, title: "Ours", changedSincePrint: true }));
      window.dispatchEvent(new Event("beforeprint"));
    });
    await act(async () => {
      await state().flush();
    });

    expect(await within(tools()).findByText("This list was also changed in another tab. This tab's version was kept.")).toBeTruthy();
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion] : null).toEqual(["Ours", 1]);
  });

  // The Print button reads the device first, so its sheet is of the newest list. Another tab can
  // still save in the moment between that read and the print's own save. Nothing has been printed
  // then, so there is no older printout to speak of: the button prints the list now on the page.
  const otherTabsChange = (kept: GuestList): GuestList => ({
    ...kept,
    title: `${kept.title}, changed`,
    guests: kept.guests.some((g) => g.id === uuid(5000))
      ? kept.guests
      : [...kept.guests, { id: uuid(5000), name: "Morag Example", party: "", tableId: uuid(18), seat: 3 }],
    changedSincePrint: true,
    updatedAt: "2026-11-14T10:00:00.000Z",
  });

  it("the Print button, when another tab saves between its read and its save, prints their list under the next number and speaks of no older printout", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    // The other tab saves just after the one read of the device the Print button makes.
    let armed = false;
    const store: GuestListStore = {
      ...real,
      open: async (planId) => {
        const opened = await real.open(planId);
        if (armed) {
          armed = false;
          await otherTabSaves(backend, otherTabsChange);
        }
        return opened;
      },
    };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    armed = true;
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });

    // The dialog opened on their list, numbered as a print of it, with no word of an older copy.
    const sheet = await paper("table-plan");
    expect(text(sheet.querySelector(".gp-leaf__title"))).toBe(`${TITLE}, changed`);
    expect(text(sheet)).toContain("Example, Morag");
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
    expect(state().notice).toBeNull();
    const kept = await memoryStore(backend).open(PLAN_ID);
    if (kept.kind !== "ready") throw new Error("the list was not kept");
    expect(kept.list.title).toBe(`${TITLE}, changed`);
    expect(kept.list.guests).toHaveLength(181);
    // Number 1 went to no sheet; the sheet in the dialog is number 2, and the list has not changed since.
    expect(kept.list.paperVersion).toBe(2);
    expect(kept.list.changedSincePrint).toBe(false);
  });

  /**
   * A device on which the save of a print of the list as it stands finds, `times` over, that the
   * other tab has just saved again. The record of that print on their list gives way too, until it
   * lands; the other tab does not save again before those, or no save here would ever land.
   */
  function meetingAnotherTab(real: GuestListStore, backend: CacheBackend): { readonly store: GuestListStore; readonly meet: (times: number) => void; readonly left: () => number } {
    let toMeet = 0;
    const store: GuestListStore = {
      ...real,
      save: async (list, loaded, opts) => {
        if (toMeet > 0 && opts?.yieldToOther === true && !list.changedSincePrint) {
          toMeet -= 1;
          await otherTabSaves(backend, otherTabsChange);
        }
        return real.save(list, loaded, opts);
      },
    };
    return { store, meet: (times) => { toMeet = times; }, left: () => toMeet };
  }

  /** What is on the page each time the dialog opens: the event's name, the footer every page carries, and whether the list says it has changed since its print. */
  function sheetsAtPrint(): { title: string; version: string; changedSincePrint: boolean }[] {
    const sheets: { title: string; version: string; changedSincePrint: boolean }[] = [];
    printSpy.mockImplementation(() => {
      sheets.push({
        title: text(document.querySelector(".gp-leaf__title")),
        version: text(document.querySelector(".gp-running")),
        changedSincePrint: currentList().changedSincePrint,
      });
    });
    return sheets;
  }

  it("the Print button records again, under the next number, each time its record's save meets another tab's copy: two give way, the third is kept and printed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const backend = memoryBackend();
    const { store, meet, left } = meetingAnotherTab(await storeHolding(list180(), backend), backend);
    const sheets = sheetsAtPrint();
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    meet(2);
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(left()).toBe(0);

    // One dialog, on their newest list, which has not changed since the print just recorded: number 3.
    // Numbers 1 and 2 went to no sheet.
    expect(sheets).toEqual([{ title: `${TITLE}, changed, changed`, version: "Version 3 · printed 15 November 2026", changedSincePrint: false }]);
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
    expect(state().notice).toBeNull();
    // The device held that number, on that list, before the dialog opened.
    const kept = await memoryStore(backend).open(PLAN_ID);
    if (kept.kind !== "ready") throw new Error("the list was not kept");
    expect(kept.list.title).toBe(`${TITLE}, changed, changed`);
    expect(kept.list.guests).toHaveLength(181);
    expect(kept.list.paperVersion).toBe(3);
    expect(kept.list.changedSincePrint).toBe(false);
  });

  it("stops after three records when every one of them meets another tab's copy: no dialog opens, the page says so, and the next press prints once under the next number", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const backend = memoryBackend();
    const { store, meet } = meetingAnotherTab(await storeHolding(list180(), backend), backend);
    const sheets = sheetsAtPrint();
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    meet(Number.POSITIVE_INFINITY);
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    // The dialog never opens on a list that says it has changed since its print.
    expect(printSpy).not.toHaveBeenCalled();
    expect(within(tools()).getByText(PRINT_HELD_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("print-held");
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
    expect(state().changeWaiting()).toBe(false);
    // The device holds their newest list; the three numbers went to no sheet.
    const held = await memoryStore(backend).open(PLAN_ID);
    if (held.kind !== "ready") throw new Error("the list was not kept");
    expect([held.list.title, held.list.guests.length, held.list.paperVersion, held.list.changedSincePrint])
      .toEqual([`${TITLE}, changed, changed, changed`, 181, 3, true]);

    // Pressed again with the other tab quiet: one dialog, under the next number.
    meet(0);
    fireEvent.click(button);
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(sheets).toEqual([{ title: `${TITLE}, changed, changed, changed`, version: "Version 4 · printed 15 November 2026", changedSincePrint: false }]);
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? [kept.list.paperVersion, kept.list.changedSincePrint] : null).toEqual([4, false]);
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
    expect(state().notice).toBeNull();
  });

  it("a word of an older printout left open by an earlier print does not make the button record twice: one save, and one dialog on this tab's list under the number the device holds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    // Once the button is pressed, another tab saves just before the second save here, should there be one.
    let pressed = false;
    let saves = 0;
    const store: GuestListStore = {
      ...real,
      save: async (list, loaded, opts) => {
        if (pressed) {
          saves += 1;
          if (saves === 2) await otherTabSaves(backend, (kept) => ({ ...kept, title: "Changed in the other tab, later", changedSincePrint: true, updatedAt: "2026-11-15T09:59:00.000Z" }));
        }
        return real.save(list, loaded, opts);
      },
    };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    // The browser's own Print command, over a list another tab changed unseen: its save gives way, and the page says so.
    await otherTabSaves(backend, (kept) => ({ ...kept, title: "Changed in the other tab", changedSincePrint: true, updatedAt: "2026-11-14T10:00:00.000Z" }));
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    await act(async () => {
      await state().flush();
    });
    expect(await within(tools()).findByText(PRINT_OF_OLDER_COPY_WORDS)).toBeTruthy();
    // Printed again by that command, as the words ask, and kept: version 2 of the list. The words are left open.
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    await act(async () => {
      await state().flush();
    });
    expect([currentList().title, currentList().paperVersion, currentList().changedSincePrint]).toEqual(["Changed in the other tab", 2, false]);
    expect(state().changeWaiting()).toBe(false);
    expect(within(tools()).getByText(PRINT_OF_OLDER_COPY_WORDS)).toBeTruthy();

    const sheets = sheetsAtPrint();
    pressed = true;
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });

    // Exactly one dialog, on the list this tab holds, unchanged since its print, under number 2.
    expect(sheets).toEqual([{ title: "Changed in the other tab", version: "Version 2 · printed 15 November 2026", changedSincePrint: false }]);
    expect(saves).toBe(1);
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion, kept.list.changedSincePrint] : null)
      .toEqual(["Changed in the other tab", 2, false]);
    // That earlier word is put away: the sheet just printed is the one to use.
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
    expect(state().notice).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Two sheets must not carry one version number. The Print button keeps a
// change still waiting before it reads the device, so another tab's print is
// known before this one takes its number. And when the button's own save met
// another tab's print record, it records the print again, under the next
// number, before the dialog opens.
// ---------------------------------------------------------------------------

describe("the guest paper page: the Print button's sheet has a number no other sheet has", () => {
  const THEIR_PRINT = "2026-11-14T10:00:00.000Z";

  /** Another tab prints the list as version 1 and keeps it. This page gets no focus or visibility event. */
  async function otherTabPrintsVersionOne(backend: CacheBackend): Promise<void> {
    await otherTabSaves(backend, (kept) => ({
      ...kept,
      title: "Theirs",
      paperVersion: 1,
      changedSincePrint: false,
      printedAt: THEIR_PRINT,
      updatedAt: THEIR_PRINT,
    }));
  }

  /** What is on the paper as the dialog opens: the footer every page carries, and the event's name. */
  function sheetAtPrint(): { readonly version: () => string; readonly title: () => string } {
    let version = "";
    let title = "";
    printSpy.mockImplementation(() => {
      version = text(document.querySelector(".gp-running"));
      title = text(document.querySelector(".gp-leaf__title"));
    });
    return { version: () => version, title: () => title };
  }

  /** A change made a moment ago (on the list page, whose state this page shares), still waiting to be kept. */
  function changeStillWaiting(): void {
    act(() => {
      state().apply((list) => ({ ...list, title: "Ours", changedSincePrint: true }));
    });
    expect(state().changeWaiting()).toBe(true);
  }

  it("with a change still waiting here and another tab's print kept unseen, keeps the change first, then prints once, under the next number", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const backend = memoryBackend();
    const inner = await storeHolding(list180(), backend);
    const saves: string[] = [];
    const store: GuestListStore = {
      ...inner,
      save: (list, loaded, opts) => {
        saves.push(`version ${String(list.paperVersion)}, ${list.title}`);
        return inner.save(list, loaded, opts);
      },
    };
    const sheet = sheetAtPrint();
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await otherTabPrintsVersionOne(backend);
    changeStillWaiting();

    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });

    // The waiting change was kept before any print was recorded, and the print was then recorded once.
    expect(saves).toEqual(["version 0, Ours", "version 2, Ours"]);
    // The dialog's sheet is the newest list kept here, as version 2: version 1 is the other tab's sheet.
    expect(sheet.title()).toBe("Ours");
    expect(sheet.version()).toBe("Version 2 · printed 15 November 2026");
    const kept = await memoryStore(backend).open(PLAN_ID);
    if (kept.kind !== "ready") throw new Error("the list was not kept");
    expect([kept.list.title, kept.list.paperVersion, kept.list.changedSincePrint]).toEqual(["Ours", 2, false]);
    // The tools say this tab's version was kept, and nothing of an older printout.
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
    expect(await within(tools()).findByText("This list was also changed in another tab. This tab's version was kept.")).toBeTruthy();
  });

  it("records the print again when its own save carried another tab's print record, so the sheet in the dialog has the next number", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const backend = memoryBackend();
    const inner = await storeHolding(list180(), backend);
    let refuseNext = false;
    const saves: string[] = [];
    const store: GuestListStore = {
      ...inner,
      save: (list, loaded, opts) => {
        if (refuseNext) {
          refuseNext = false;
          saves.push("refused");
          return Promise.resolve({ kind: "not-kept" });
        }
        saves.push(`version ${String(list.paperVersion)}`);
        return inner.save(list, loaded, opts);
      },
    };
    const sheet = sheetAtPrint();
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await otherTabPrintsVersionOne(backend);
    // The device refuses the next save, so the change is still waiting when the print is recorded:
    // the print's own save is then an ordinary one, and it is that save which meets their copy.
    changeStillWaiting();
    refuseNext = true;

    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });

    // The dialog's sheet is version 2: version 1 is on the other tab's sheet, printed at another moment.
    expect(sheet.version()).toBe("Version 2 · printed 15 November 2026");
    expect(sheet.title()).toBe("Ours");
    // The print was recorded as version 1 from this tab's older copy and saved with the change. That save
    // met their version 1 and carried their record, so the print was recorded again as version 2.
    expect(saves).toEqual(["refused", "version 1", "version 2"]);
    const kept = await memoryStore(backend).open(PLAN_ID);
    if (kept.kind !== "ready") throw new Error("the list was not kept");
    expect([kept.list.title, kept.list.paperVersion, kept.list.changedSincePrint]).toEqual(["Ours", 2, false]);
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
  });

  it("stops when keeping a change still waiting finds the list deleted elsewhere: nothing is stored again, and no dialog opens", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    // Another tab deletes the list; this page has had no focus or visibility event.
    await memoryStore(backend).erase(PLAN_ID);
    changeStillWaiting();

    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    expect(await within(tools()).findByText(REMOVED_ELSEWHERE_WORDS)).toBeTruthy();
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(printSpy).not.toHaveBeenCalled();
    expect((await memoryStore(backend).open(PLAN_ID)).kind).toBe("new");
  });

  it("stops when keeping a change still waiting finds the list deleted and another started in another tab: that list is shown, nothing is printed, and nothing is stored over it", async () => {
    const backend = memoryBackend();
    // This page's saves hold the cross-tab lock, so a save reads the stored list's count.
    const store = createGuestListStore(withBackend<unknown>(backend), async (work) => ({ ran: true, value: await work(true) }));
    expect((await store.save(list180(), null)).kind).toBe("saved");
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    // Another tab deletes the list and starts a new one; this page has had no focus or visibility event.
    const other = memoryStore(backend);
    await other.erase(PLAN_ID);
    expect((await other.save({ ...emptyGuestList(PLAN_ID, "2026-11-14T10:00:00.000Z"), title: "Started there" }, null)).kind).toBe("saved");
    changeStillWaiting();

    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    expect(await within(tools()).findByText(REPLACED_ELSEWHERE_WORDS)).toBeTruthy();
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(printSpy).not.toHaveBeenCalled();
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? kept.list.title : null).toBe("Started there");
    expect(text(tools().querySelector(".gp-tools__count"))).toBe("0 names");
  });
});

// ---------------------------------------------------------------------------
// Coming back to the paper from another page of the app. The page state lives
// on while the page is away, so every mount reads the device again: each case
// stays inside ONE router, leaves by the paper's own link, comes back by a
// link, and never resets the page state in between. "Another tab" is a second
// device store over the same storage.
// ---------------------------------------------------------------------------

describe("the guest paper page: mounted again over a list it already holds", () => {
  it("lists a guest another tab added meanwhile, and the browser's own Print then records its version without losing that guest", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await leaveForTheList();

    // In another tab the planner seats one more guest at table 18, and it is kept.
    await otherTabSaves(backend, (kept) => ({
      ...kept,
      guests: [...kept.guests, { id: uuid(5000), name: "Morag Example", party: "", tableId: uuid(18), seat: 3 }],
      changedSincePrint: true,
      updatedAt: "2026-11-14T10:00:00.000Z",
    }));

    const sheet = await comeBackToThePaper();
    expect(text(sheet)).toContain("Example, Morag");
    expect(text(tools().querySelector(".gp-tools__count"))).toBe("173 names");

    // The browser's own Print command: the version is recorded at once, with no read of its own.
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(text(sheet.querySelector(".gp-running"))).toMatch(/^Version 1 · printed /);
    await act(async () => {
      await state().flush();
    });
    const kept = await memoryStore(backend).open(PLAN_ID);
    if (kept.kind !== "ready") throw new Error("the list was not kept");
    expect(kept.list.guests.map((g) => g.name)).toContain("Morag Example");
    expect(kept.list.guests).toHaveLength(181);
    expect(kept.list.paperVersion).toBe(1);
    expect(within(tools()).queryByText("This list was also changed in another tab. This tab's version was kept.")).toBeNull();
  });

  it("takes an empty list when another tab deleted it meanwhile, and says so in its tools", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await leaveForTheList();
    await memoryStore(backend).erase(PLAN_ID);

    const sheet = await comeBackToThePaper();
    expect(within(tools()).getByText(REMOVED_ELSEWHERE_WORDS)).toBeTruthy();
    expect(text(tools().querySelector(".gp-tools__count"))).toBe("0 names");
    expect(text(sheet)).not.toContain(CANARY);
  });

  it("a list that passed its removal day while the page was away is not printed, and the tools say the rule removed it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-06-13T10:00:00.000Z"));
    const backend = memoryBackend();
    // The event was yesterday: the list's removal day is 12 July 2027.
    const store = await storeHolding(list180({ eventDate: "2027-06-12" }), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await leaveForTheList();

    vi.setSystemTime(new Date("2027-07-12T00:00:00.000Z"));
    const sheet = await comeBackToThePaper();
    const words = within(tools()).getByText(REMOVED_BY_RULE_WORDS);
    expect(words.closest("[data-notice]")?.getAttribute("data-notice")).toBe("removed-by-rule");
    expect(text(sheet)).not.toContain(CANARY);
    expect(text(tools().querySelector(".gp-tools__count"))).toBe("0 names");
    expect((await memoryStore(backend).open(PLAN_ID)).kind).toBe("new");
  });

  it("a fresh open whose own sweep removed the list says the rule removed it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-07-12T00:00:00.000Z"));
    const store = await storeHolding(list180({ eventDate: "2027-06-12" }));
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    expect(within(tools()).getByText(REMOVED_BY_RULE_WORDS)).toBeTruthy();
    expect(text(tools().querySelector(".gp-tools__count"))).toBe("0 names");
  });

  it("stays in its opening state until this mount's read of the device has returned, so nothing can be printed before it", async () => {
    const backend = memoryBackend();
    const inner = await storeHolding(list180(), backend);
    const slow = deferred<undefined>();
    let slowReads = false;
    const store: GuestListStore = {
      ...inner,
      open: async (planId) => {
        if (slowReads) await slow.promise;
        return inner.open(planId);
      },
    };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    await leaveForTheList();
    await otherTabSaves(backend, (kept) => ({ ...kept, title: "Changed meanwhile", updatedAt: "2026-11-14T10:00:00.000Z" }));

    slowReads = true;
    fireEvent.click(screen.getByRole("link", { name: "Back to the paper" }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole("status").textContent).toContain("Opening your guest list…");
    expect(screen.queryByTestId("guest-paper-sheet")).toBeNull();
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
    // The browser's own Print command now has no paper to record a version on.
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(currentList().paperVersion).toBe(0);

    await act(async () => {
      slow.resolve(undefined);
      await slow.promise;
    });
    const sheet = await paper("table-plan");
    expect(text(sheet.querySelector(".gp-leaf__title"))).toBe("Changed meanwhile");
  });
});

// ---------------------------------------------------------------------------
// No name leaves the page
// ---------------------------------------------------------------------------

describe("the guest paper page: names stay on the paper", () => {
  it("keeps every sheet, and the names on it, from a browser's translation", async () => {
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    for (const [name, sheet] of [...SHEET_LINKS.slice(1), SHEET_LINKS[0]]) {
      fireEvent.click(within(tools()).getByRole("link", { name }));
      expect((await paper(sheet)).getAttribute("translate"), sheet).toBe("no");
    }
  });

  it("makes no request on any sheet, or when printing", async () => {
    const xhr = vi.spyOn(XMLHttpRequest.prototype, "open");
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    for (const [name, sheet] of [...SHEET_LINKS.slice(1), SHEET_LINKS[0]]) {
      fireEvent.click(within(tools()).getByRole("link", { name }));
      await paper(sheet);
    }
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(mocks.getPublicConfig).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
  });

  it("puts no guest's name in a class name, an attribute, the address, the title or the console", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined));
    open(`${PAPER}?kit=on`, await storeHolding(list180()));
    await paper("table-plan");
    const names = [...GUESTS.flatMap((g) => [fullName(g), `${g.last}, ${g.first}`]), CANARY, TABLE_CANARY];
    const seen: string[] = [];
    for (const [name, sheet] of [...SHEET_LINKS.slice(1), SHEET_LINKS[0]]) {
      fireEvent.click(within(tools()).getByRole("link", { name }));
      await paper(sheet);
      for (const element of Array.from(document.body.querySelectorAll("*"))) {
        for (const attribute of Array.from(element.attributes)) seen.push(attribute.value);
      }
      seen.push(text(screen.getByTestId("where")), document.title);
    }
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    for (const spy of logs) {
      for (const call of spy.mock.calls) seen.push(call.map((arg) => String(arg)).join(" "));
    }
    expect(seen.length).toBeGreaterThan(100);
    const leaks = seen.filter((value) => names.some((name) => value.includes(name)));
    expect(leaks).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Found by a second, independent read of the print path before it was pushed.
// ---------------------------------------------------------------------------

describe("the guest paper page: what a second read of the print path found", () => {
  it("the Print button stops when its read of the device finds the list deleted elsewhere: nothing is stored again, and no dialog opens", async () => {
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    // Another tab deletes the list; this page has had no focus or visibility event.
    await memoryStore(backend).erase(PLAN_ID);

    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
    expect(await within(tools()).findByText(
      "This list is no longer kept in this browser. It was deleted in another tab, or this browser's stored data was cleared.",
    )).toBeTruthy();
    await act(async () => {
      await state().flush();
    });
    expect(printSpy).not.toHaveBeenCalled();
    expect((await memoryStore(backend).open(PLAN_ID)).kind).toBe("new");
  });

  it("the browser's own Print command, used while the Print button is still waiting for the faces, is recorded as a print", async () => {
    const faces = deferred<undefined>();
    fontsReady(faces.promise);
    const store = await storeHolding(list180({ paperVersion: 3, changedSincePrint: true, printedAt: "2026-11-10T09:00:00.000Z" }));
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));

    // Nothing seems to happen, so the planner uses the browser's own Print: that sheet is version 4 too.
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(currentList().paperVersion).toBe(4);
    expect(text(document.querySelector(".gp-running"))).toContain("Version 4");

    // The button's own print then follows: the same list, the same number.
    await act(async () => {
      faces.resolve(undefined);
      await faces.promise;
    });
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    expect(currentList().paperVersion).toBe(4);
  });

  it("asks the browser to confirm leaving while a print's record is still on its way to the device, and not once it is kept", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    const held = deferred<undefined>();
    let hold = false;
    const store: GuestListStore = {
      ...real,
      save: async (list, loaded, opts) => {
        if (hold) await held.promise;
        return real.save(list, loaded, opts);
      },
    };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    const asksBeforeLeaving = (): boolean => {
      const leaving = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leaving);
      return leaving.defaultPrevented;
    };
    expect(asksBeforeLeaving()).toBe(false);

    hold = true;
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(asksBeforeLeaving()).toBe(true);

    await act(async () => {
      held.resolve(undefined);
      await state().flush();
    });
    expect(asksBeforeLeaving()).toBe(false);
  });

  it("starts a save still waiting from the list page as the paper page is left, without waiting out the autosave", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    let saves = 0;
    const store: GuestListStore = {
      ...real,
      save: (list, loaded, opts) => {
        saves += 1;
        return real.save(list, loaded, opts);
      },
    };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    // A change made on the list page a moment before the planner came here: its save is still waiting.
    act(() => {
      state().apply((list) => ({ ...list, title: "Changed a moment ago", changedSincePrint: true }));
    });
    expect(saves).toBe(0);

    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
      await Promise.resolve();
    });
    expect(saves).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Another tab is busy with the list: the save is tried again only while the
// paper is there.
// ---------------------------------------------------------------------------

describe("the guest paper page: another tab is busy with the list", () => {
  it("stops trying a print's save again once the paper is left: by its own link, or as the browser hides the page", async () => {
    const real = await storeHolding(list180());
    // Another tab holds the list's lock past the bound: every save here answers busy.
    const save = vi.fn<GuestListStore["save"]>(() => Promise.resolve({ kind: "busy" }));
    const store: GuestListStore = { ...real, save };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    /** Lets the device's answers settle: the clock does not move. (A `findBy` would wait on a timer the fake clock holds.) */
    const settle = async (): Promise<void> => {
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // The browser's own Print command records the print; its save meets the busy tab.
      act(() => {
        window.dispatchEvent(new Event("beforeprint"));
      });
      await act(async () => {
        await state().flush();
      });
      expect(within(tools()).getByText(OTHER_TAB_BUSY_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("other-tab-busy");
      expect(currentList().paperVersion).toBe(1);
      // While the paper is here, the save is tried again shortly.
      let tried = save.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      expect(save).toHaveBeenCalledTimes(tried + 1);

      // Left by its own link: one attempt as it goes, then nothing more, however long.
      fireEvent.click(within(tools()).getByRole("link", { name: "Back to the list" }));
      expect(screen.getByTestId("list")).toBeTruthy();
      expect(screen.queryByTestId("guest-paper-page")).toBeNull();
      const atLeaving = save.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(5 * AUTOSAVE_MS); });
      expect(save).toHaveBeenCalledTimes(atLeaving);
      expect(atLeaving).toBe(tried + 2);
      expect(state().changeWaiting()).toBe(true);

      // Back on the paper, the save is tried again shortly; then the browser hides the page, and it stops again.
      fireEvent.click(screen.getByRole("link", { name: "Back to the paper" }));
      await settle();
      expect(screen.getByTestId("guest-paper-sheet").getAttribute("data-sheet")).toBe("table-plan");
      tried = save.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      expect(save).toHaveBeenCalledTimes(tried + 1);
      act(() => { window.dispatchEvent(new Event("pagehide")); });
      expect(save).toHaveBeenCalledTimes(tried + 2);
      await act(async () => { await vi.advanceTimersByTimeAsync(5 * AUTOSAVE_MS); });
      expect(save).toHaveBeenCalledTimes(tried + 2);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// The Print button never opens the dialog while what it has just saved is not
// kept because another tab is busy: the sheet would leave with a number that
// is not on the device. It says so, is free to be pressed again, and the next
// press prints once.
// ---------------------------------------------------------------------------

describe("the guest paper page: the Print button holds its print while another tab is busy", () => {
  /** A device whose saves answer busy while told to: another tab holds the list's lock past the bound. */
  function sometimesBusy(real: GuestListStore): { readonly store: GuestListStore; readonly kept: number[]; readonly setBusy: (now: boolean) => void } {
    let busy = false;
    /** The paper version of each save the device kept, in order. */
    const kept: number[] = [];
    const store: GuestListStore = {
      ...real,
      save: async (list, loaded, opts) => {
        if (busy) return { kind: "busy" };
        const answer = await real.save(list, loaded, opts);
        if (answer.kind === "saved") kept.push(list.paperVersion);
        return answer;
      },
    };
    return { store, kept, setBusy: (now) => { busy = now; } };
  }

  it("opens no dialog while its print's record waits on a busy tab, says so and is free again; pressed again, it prints once under the number the device holds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const backend = memoryBackend();
    const { store, kept, setBusy } = sometimesBusy(await storeHolding(list180(), backend));
    // What is on the paper as the dialog opens, and the versions the device had kept by then.
    let versionAtPrint = "";
    let keptAtPrint: readonly number[] = [];
    printSpy.mockImplementation(() => {
      versionAtPrint = text(document.querySelector(".gp-running"));
      keptAtPrint = [...kept];
    });
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    setBusy(true);
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    const words = await within(tools()).findByText(PRINT_HELD_WORDS);
    expect(words.closest("[data-notice]")?.getAttribute("data-notice")).toBe("print-held");
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(printSpy).not.toHaveBeenCalled();
    // Nothing was printed, so the record of that print is nowhere: the device still holds the list
    // as never printed, and so does the page again.
    const before = await memoryStore(backend).open(PLAN_ID);
    expect(before.kind === "ready" ? before.list.paperVersion : null).toBe(0);
    expect(currentList().paperVersion).toBe(0);
    expect(within(tools()).queryByText(OTHER_TAB_BUSY_WORDS)).toBeNull();

    // The other tab finishes. Pressed again, the button records the print afresh and prints once.
    setBusy(false);
    fireEvent.click(button);
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(printSpy).toHaveBeenCalledTimes(1);
    // The sheet in the dialog is version 1, and the device held version 1 before the dialog opened.
    expect(versionAtPrint).toBe("Version 1 · printed 15 November 2026");
    expect(keptAtPrint).toContain(1);
    const after = await memoryStore(backend).open(PLAN_ID);
    expect(after.kind === "ready" ? [after.list.paperVersion, after.list.changedSincePrint] : null).toEqual([1, false]);
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
    expect(state().notice).toBeNull();
  });

  it("leaves nothing of a held print waiting: the page is as before the press, nothing is tried again, and the next press prints the newest list once, with no word of an older printout", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180({ paperVersion: 3, changedSincePrint: true, printedAt: "2026-11-10T09:00:00.000Z" }), backend);
    let busy = false;
    const save = vi.fn<GuestListStore["save"]>((list, loaded, opts) => (busy ? Promise.resolve({ kind: "busy" }) : real.save(list, loaded, opts)));
    const store: GuestListStore = { ...real, save };
    // Every notice the page state holds, from now to the end.
    const noticed: string[] = [];
    const stopNoting = useGuestListStore.subscribe((now) => {
      if (now.notice !== null) noticed.push(now.notice.kind);
    });
    // What is on the paper as the dialog opens.
    let versionAtPrint = "";
    let titleAtPrint = "";
    printSpy.mockImplementation(() => {
      versionAtPrint = text(document.querySelector(".gp-running"));
      titleAtPrint = text(document.querySelector(".gp-leaf__title"));
    });
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    const button = within(tools()).getByRole("button", { name: "Print" });
    /** Lets the button's own steps finish while the clock is held: they wait on the device, never on a timer. (A `findBy` would wait on a timer the fake clock holds.) */
    const untilFree = async (): Promise<void> => {
      for (let turn = 0; turn < 20 && button.getAttribute("aria-busy") === "true"; turn += 1) {
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      }
      expect(button.getAttribute("aria-busy")).toBe("false");
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    try {
      // Another tab holds the list's lock past the bound as the print's record is saved.
      busy = true;
      fireEvent.click(button);
      await untilFree();
      expect(printSpy).not.toHaveBeenCalled();
      expect(save).toHaveBeenCalledTimes(1);
      expect(within(tools()).getByText(PRINT_HELD_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("print-held");
      // The page is as it was before the press: version 3, changed since, printed when it was.
      expect([currentList().paperVersion, currentList().changedSincePrint, currentList().printedAt]).toEqual([3, true, "2026-11-10T09:00:00.000Z"]);
      expect(text(tools().querySelector(".gp-tools__version"))).toBe("Version 3 · printed 10 November 2026");
      // Nothing waits: the browser is not asked to confirm leaving over a print that never happened.
      expect(state().changeWaiting()).toBe(false);
      const leaving = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(leaving);
      expect(leaving.defaultPrevented).toBe(false);
      // And nothing is tried again, however long the paper stays open.
      await act(async () => { await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS); });
      expect(save).toHaveBeenCalledTimes(1);

      // The other tab was saving this very list: its newer copy is on the device now, and it has finished.
      await otherTabSaves(backend, (theirs) => ({ ...theirs, title: "Theirs, newer", changedSincePrint: true, updatedAt: "2026-11-15T09:59:00.000Z" }));
      busy = false;
      fireEvent.click(button);
      await untilFree();

      // One dialog, on their list, under the next number.
      expect(printSpy).toHaveBeenCalledTimes(1);
      expect(titleAtPrint).toBe("Theirs, newer");
      expect(versionAtPrint).toBe("Version 4 · printed 15 November 2026");
      const kept = await memoryStore(backend).open(PLAN_ID);
      expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion, kept.list.changedSincePrint] : null).toEqual(["Theirs, newer", 4, false]);
      // At no point did the page speak of a printout made from an older copy: none was made.
      expect(noticed).toContain("print-held");
      expect(noticed).not.toContain("print-of-older-copy");
      expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
      expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
      expect(state().notice).toBeNull();
    } finally {
      stopNoting();
      vi.useRealTimers();
    }
  });

  it("records no print when a change already waiting here cannot be kept because another tab is busy", async () => {
    const backend = memoryBackend();
    const { store, setBusy } = sometimesBusy(await storeHolding(list180(), backend));
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    setBusy(true);
    // A change made a moment ago (on the list page, whose state this page shares), still waiting to be kept.
    act(() => {
      state().apply((list) => ({ ...list, title: "Ours", changedSincePrint: true }));
    });
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });

    expect(printSpy).not.toHaveBeenCalled();
    // The planner's change still waits, so one sentence says both: the change is not kept yet, and
    // nothing was printed; stay on the page, then press Print again. Nothing says only one half.
    expect(within(tools()).getByText(OTHER_TAB_BUSY_PRINT_HELD_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("other-tab-busy");
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
    expect(within(tools()).queryByText(OTHER_TAB_BUSY_WORDS)).toBeNull();
    expect(state().changeWaiting()).toBe(true);
    expect(currentList().title).toBe("Ours");
    // Nothing was recorded: the page's paper version has not moved.
    expect(currentList().paperVersion).toBe(0);
    expect(currentList().printedAt).toBeNull();
    expect(text(tools().querySelector(".gp-tools__version"))).toBe("Not yet printed");

    // The other tab finishes, and the page tries again: the change is kept, and the page still says to press Print again.
    setBusy(false);
    await act(async () => {
      await state().flush();
    });
    expect(state().changeWaiting()).toBe(false);
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion] : null).toEqual(["Ours", 0]);
    expect(within(tools()).getByText(PRINT_HELD_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("print-held");
    expect(within(tools()).queryByText(OTHER_TAB_BUSY_PRINT_HELD_WORDS)).toBeNull();
    expect(printSpy).not.toHaveBeenCalled();
  });

  it("opens no dialog on an empty sheet when the save of its print's record finds the list deleted in another tab", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    let armed = false;
    const store: GuestListStore = {
      ...real,
      // Another tab deletes the list after the Print button's read of the device, just before the print's record is saved.
      save: async (list, loaded, opts) => {
        if (armed) {
          armed = false;
          await memoryStore(backend).erase(PLAN_ID);
        }
        return real.save(list, loaded, opts);
      },
    };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    armed = true;
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    const words = await within(tools()).findByText(REMOVED_ELSEWHERE_WORDS);
    expect(words.closest("[data-notice]")?.getAttribute("data-notice")).toBe("removed-elsewhere");
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(armed).toBe(false);
    expect(printSpy).not.toHaveBeenCalled();
    // Nothing is stored again.
    expect((await memoryStore(backend).open(PLAN_ID)).kind).toBe("new");
  });

  it("a device that refuses to keep the list still prints from the button, as before", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const real = await storeHolding(list180());
    const store: GuestListStore = { ...real, save: () => Promise.resolve({ kind: "not-kept" }) };
    let version = "";
    printSpy.mockImplementation(() => {
      version = text(document.querySelector(".gp-running"));
    });
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(version).toBe("Version 1 · printed 15 November 2026");
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
    // The page says this tab's changes are not being kept, and that the copy they were made to is.
    expect(within(tools()).getByText(/^This browser is not keeping your latest changes\./).getAttribute("role")).toBe("alert");
  });

  // What one press recorded, met and saw is the press's own. So the browser's own Print command,
  // the planner leaving, or another tab's save, each arriving while the press waits, cannot make
  // the button print a number the device does not hold, or leave behind a print that never was.

  /** Lets what waits on the device run on, a few turns, while the clock is held: none of it waits on a timer. (A `findBy` would wait on a timer the fake clock holds.) */
  async function settle(): Promise<void> {
    for (let turn = 0; turn < 5; turn += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    }
  }

  /** As `settle`, until `done` holds. */
  async function turnsUntil(done: () => boolean): Promise<void> {
    for (let turn = 0; turn < 20 && !done(); turn += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    }
    expect(done()).toBe(true);
  }

  /**
   * A device on which, while told so, another tab holds the list's lock past the bound: every save
   * answers busy. The first save after `holdNext()` waits here until the test lets the bound run out.
   */
  function busyWithALockWait(real: GuestListStore): {
    readonly store: GuestListStore;
    readonly save: Mock<GuestListStore["save"]>;
    readonly setBusy: (now: boolean) => void;
    readonly holdNext: () => void;
    readonly boundRunsOut: () => void;
  } {
    const lockWait = deferred<undefined>();
    let busy = false;
    let hold = false;
    const save = vi.fn<GuestListStore["save"]>(async (list, loaded, opts) => {
      if (hold) {
        hold = false;
        await lockWait.promise;
      }
      return busy ? { kind: "busy" } : real.save(list, loaded, opts);
    });
    return {
      store: { ...real, save },
      save,
      setBusy: (now) => { busy = now; },
      holdNext: () => { hold = true; },
      boundRunsOut: () => { lockWait.resolve(undefined); },
    };
  }

  it("the browser's own Print command, used while the button's record waits on a busy tab, does not let the button open a dialog: that sheet's number is not on the device yet", async () => {
    const backend = memoryBackend();
    const { store, save, setBusy, holdNext, boundRunsOut } = busyWithALockWait(await storeHolding(list180(), backend));
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    const button = within(tools()).getByRole("button", { name: "Print" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      setBusy(true);
      holdNext();
      fireEvent.click(button);
      // The button has recorded its print, and the save of that record is waiting for the lock.
      await turnsUntil(() => save.mock.calls.length === 1);
      expect(currentList().paperVersion).toBe(1);

      // Nothing seems to happen, so the planner uses the browser's own Print: that sheet goes out as version 1.
      act(() => {
        window.dispatchEvent(new Event("beforeprint"));
      });
      // The bound runs out: the other tab still holds the lock.
      boundRunsOut();
      await turnsUntil(() => button.getAttribute("aria-busy") === "false");

      // No second dialog: the button's own call of the browser's print was never made.
      expect(printSpy).not.toHaveBeenCalled();
      // The words are the busy words: a sheet did go out, and its record is not kept yet.
      expect(within(tools()).getByText(OTHER_TAB_BUSY_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("other-tab-busy");
      expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
      expect(state().changeWaiting()).toBe(true);
      expect(currentList().paperVersion).toBe(1);
      const before = await memoryStore(backend).open(PLAN_ID);
      expect(before.kind === "ready" ? before.list.paperVersion : null).toBe(0);

      // The other tab finishes, and the page tries again: the device holds the print.
      setBusy(false);
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      await act(async () => { await state().flush(); });
      expect(state().changeWaiting()).toBe(false);
      const after = await memoryStore(backend).open(PLAN_ID);
      expect(after.kind === "ready" ? after.list.paperVersion : null).toBe(1);
      expect(printSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves nothing of a press waiting when the planner goes back to the list while its record waits on a busy tab: no print is recorded, then or later", async () => {
    const backend = memoryBackend();
    const { store, save, setBusy, holdNext, boundRunsOut } = busyWithALockWait(await storeHolding(list180(), backend));
    // Every notice the page state holds, from now to the end.
    const noticed: string[] = [];
    const stopNoting = useGuestListStore.subscribe((now) => {
      if (now.notice !== null) noticed.push(now.notice.kind);
    });
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    const before = currentList();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      setBusy(true);
      holdNext();
      fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
      await turnsUntil(() => save.mock.calls.length === 1);
      expect(currentList().paperVersion).toBe(1);

      // The planner goes back to the list while the button waits. Then the bound runs out: the other tab still holds the lock.
      fireEvent.click(within(tools()).getByRole("link", { name: "Back to the list" }));
      expect(screen.getByTestId("list")).toBeTruthy();
      boundRunsOut();
      await settle();

      // No dialog opened, so the record is taken back: the list is the one from before the press, and nothing waits or is said.
      expect(printSpy).not.toHaveBeenCalled();
      expect(state().changeWaiting()).toBe(false);
      expect(state().list).toBe(before);
      expect(state().notice).toBeNull();
      // Nothing is tried again, however long.
      await act(async () => { await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS); });
      expect(save).toHaveBeenCalledTimes(1);

      // Another tab saves, and the busy tab finishes. The planner comes back to the paper, and time passes.
      await otherTabSaves(backend, (theirs) => ({ ...theirs, title: "Theirs", changedSincePrint: true, updatedAt: "2026-11-15T09:59:00.000Z" }));
      setBusy(false);
      fireEvent.click(screen.getByRole("link", { name: "Back to the paper" }));
      await settle();
      await act(async () => { await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS); });
      expect(screen.getByTestId("guest-paper-sheet").getAttribute("data-sheet")).toBe("table-plan");
      expect(currentList().title).toBe("Theirs");
      // At no point did the page speak of a printout made from an older copy: none was made.
      expect(noticed).not.toContain("print-of-older-copy");
      expect(noticed).not.toContain("print-held");
      // And the device holds no print.
      expect(save).toHaveBeenCalledTimes(1);
      const kept = await memoryStore(backend).open(PLAN_ID);
      expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion, kept.list.printedAt] : null).toEqual(["Theirs", 0, null]);
      expect(printSpy).not.toHaveBeenCalled();
    } finally {
      stopNoting();
      vi.useRealTimers();
    }
  });

  it("keeps a print the browser's own command recorded during the button's read of the device: the button stops, and that sheet's number is kept once the other tab has finished", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    const read = deferred<undefined>();
    let busy = false;
    let holdRead = false;
    let reading = false;
    const save = vi.fn<GuestListStore["save"]>((list, loaded, opts) => (busy ? Promise.resolve({ kind: "busy" }) : real.save(list, loaded, opts)));
    const store: GuestListStore = {
      ...real,
      save,
      // The button's one read of the device is held open.
      open: async (planId) => {
        const opened = await real.open(planId);
        if (holdRead) {
          holdRead = false;
          reading = true;
          await read.promise;
        }
        return opened;
      },
    };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");
    const button = within(tools()).getByRole("button", { name: "Print" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // Another tab holds the list's lock past the bound.
      busy = true;
      holdRead = true;
      fireEvent.click(button);
      await turnsUntil(() => reading);
      expect(save).not.toHaveBeenCalled();

      // Inside that read the planner uses the browser's own Print: that sheet goes out as version 1, and its record meets the busy tab.
      act(() => {
        window.dispatchEvent(new Event("beforeprint"));
      });
      expect(currentList().paperVersion).toBe(1);
      read.resolve(undefined);
      await turnsUntil(() => button.getAttribute("aria-busy") === "false");

      // The button opens no dialog, and takes nothing back: the record of the sheet that went out still waits.
      expect(printSpy).not.toHaveBeenCalled();
      expect(state().changeWaiting()).toBe(true);
      expect(currentList().paperVersion).toBe(1);
      expect(within(tools()).getByText(OTHER_TAB_BUSY_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("other-tab-busy");
      expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
      const before = await memoryStore(backend).open(PLAN_ID);
      expect(before.kind === "ready" ? before.list.paperVersion : null).toBe(0);

      // The other tab finishes, and the page tries again: the device holds that sheet's number.
      busy = false;
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      await act(async () => { await state().flush(); });
      expect(state().changeWaiting()).toBe(false);
      const after = await memoryStore(backend).open(PLAN_ID);
      expect(after.kind === "ready" ? after.list.paperVersion : null).toBe(1);
      expect(printSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a press whose record gave way and then met a busy tab says nothing was printed, over their list as the device holds it, with nothing waiting", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    let armed = false;
    let gaveWay = false;
    const store: GuestListStore = {
      ...real,
      save: async (list, loaded, opts) => {
        // Once a save here has given way to the other tab's copy, a tab holds the list's lock past the bound.
        if (gaveWay) return { kind: "busy" };
        if (armed) {
          armed = false;
          // Another tab, which has printed its own version 5, saves just before the record of this print is saved.
          await otherTabSaves(backend, (theirs) => ({
            ...theirs,
            title: "Theirs",
            paperVersion: 5,
            printedAt: "2026-11-12T09:00:00.000Z",
            changedSincePrint: false,
            updatedAt: "2026-11-14T10:00:00.000Z",
          }));
        }
        const answer = await real.save(list, loaded, opts);
        if (answer.kind === "other-kept") gaveWay = true;
        return answer;
      },
    };
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    armed = true;
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });

    expect(printSpy).not.toHaveBeenCalled();
    // No sheet left, so the page speaks of no older printout: it says nothing was printed.
    expect(within(tools()).getByText(PRINT_HELD_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("print-held");
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
    // The tools show their list's own version line: no print of this press is recorded on it.
    expect(text(tools().querySelector(".gp-tools__version"))).toBe("Version 5 · printed 12 November 2026");
    expect([currentList().title, currentList().paperVersion, currentList().printedAt, currentList().changedSincePrint])
      .toEqual(["Theirs", 5, "2026-11-12T09:00:00.000Z", false]);
    expect(state().changeWaiting()).toBe(false);
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? [kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint] : null)
      .toEqual([5, "2026-11-12T09:00:00.000Z", false]);
  });

  // A delete asked for in this tab holds every save back until it has finished. A flush then
  // answers not busy with the record still waiting, so the button also asks whether anything still
  // waits on a device that is keeping the list.

  /** A device whose delete waits, as for the lock another tab holds, until the test lets it go. */
  function withASlowDelete(real: GuestListStore): {
    readonly store: GuestListStore;
    readonly asked: () => boolean;
    readonly letGo: () => void;
  } {
    const waiting = deferred<undefined>();
    let asked = false;
    const store: GuestListStore = {
      ...real,
      erase: async (planId) => {
        asked = true;
        await waiting.promise;
        await real.erase(planId);
      },
    };
    return { store, asked: () => asked, letGo: () => { waiting.resolve(undefined); } };
  }

  it("opens no dialog while a delete asked for in this tab is still going: nothing can be kept until it has finished, so nothing is printed", async () => {
    const backend = memoryBackend();
    const { store, asked, letGo } = withASlowDelete(await storeHolding(list180(), backend));
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    // "Delete the names for good" was confirmed a moment ago (on the list page, whose state this page shares), and is still going.
    let deleted: Promise<boolean> = Promise.resolve(false);
    act(() => {
      deleted = state().eraseList();
    });
    await waitFor(() => { expect(asked()).toBe(true); });

    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });

    // The record of the print could not be kept, so no sheet goes out under its number.
    expect(printSpy).not.toHaveBeenCalled();
    expect(within(tools()).getByText(PRINT_HELD_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("print-held");
    // Nothing of the press is left: the paper version has not moved, on the page or on the device.
    // What still waits is the delete itself, which the browser is asked about until it has ended.
    expect(currentList().paperVersion).toBe(0);
    expect(state().changeWaiting()).toBe(true);
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? kept.list.paperVersion : null).toBe(0);

    // The delete then takes, and nothing was printed meanwhile. Nothing waits any more.
    await act(async () => {
      letGo();
      await deleted;
    });
    expect((await memoryStore(backend).open(PLAN_ID)).kind).toBe("new");
    expect(state().changeWaiting()).toBe(false);
    expect(printSpy).not.toHaveBeenCalled();
  });

  it("opens no dialog while a delete asked for in this tab is still going with the planner's change parked on a busy tab: the busy words stand, and nothing is taken back", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    const lockWait = deferred<undefined>();
    // Another tab holds the list's lock past the bound: the save here waits, then answers busy.
    const save = vi.fn<GuestListStore["save"]>(async () => {
      await lockWait.promise;
      return { kind: "busy" };
    });
    const { store, asked, letGo } = withASlowDelete({ ...real, save });
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    // A change made a moment ago (on the list page, whose state this page shares): its save is waiting for the lock.
    act(() => {
      state().apply((list) => ({ ...list, title: "Ours", changedSincePrint: true }));
      void state().flush();
    });
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(1); });
    // The planner confirms the delete: it waits for that save first.
    let deleted: Promise<boolean> = Promise.resolve(false);
    act(() => {
      deleted = state().eraseList();
    });
    // The save's bound runs out: it is answered busy, and the change is parked. The delete then asks for the lock.
    await act(async () => {
      lockWait.resolve(undefined);
      await Promise.resolve();
    });
    await waitFor(() => { expect(asked()).toBe(true); });
    expect(within(tools()).getByText(OTHER_TAB_BUSY_WORDS)).toBeTruthy();
    expect(state().changeWaiting()).toBe(true);

    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });

    expect(printSpy).not.toHaveBeenCalled();
    // The planner's change still waits, so the busy words stand, and nothing says only that nothing was printed.
    expect(within(tools()).getByText(OTHER_TAB_BUSY_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("other-tab-busy");
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
    // Nothing was recorded and nothing taken back: the change is on the page as it was.
    expect(state().changeWaiting()).toBe(true);
    expect([currentList().title, currentList().paperVersion, currentList().printedAt]).toEqual(["Ours", 0, null]);
    expect(save).toHaveBeenCalledTimes(1);
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion] : null).toEqual([TITLE, 0]);

    await act(async () => {
      letGo();
      await deleted;
    });
    expect(printSpy).not.toHaveBeenCalled();
  });

  // A press outlives the paper it was pressed on: the planner can leave and come back while its
  // save waits. The browser's own Print command, used on the paper they came back to, is a print
  // that press must be told of, or its ending would take that sheet's record back.

  it("a press the planner left is told of the browser's own Print on the paper they came back to: that sheet's record and its word stay", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    const lockWait = deferred<undefined>();
    let holdNext = false;
    let gaveWay = false;
    let finished = false;
    const save = vi.fn<GuestListStore["save"]>(async (list, loaded, opts) => {
      if (holdNext) {
        holdNext = false;
        await lockWait.promise;
      }
      // Once a save here has given way to the other tab's copy, a tab holds the list's lock past the bound, until it has finished.
      if (gaveWay && !finished) return { kind: "busy" };
      const answer = await real.save(list, loaded, opts);
      if (answer.kind === "other-kept") gaveWay = true;
      return answer;
    });
    open(`${PAPER}?kit=on`, { ...real, save });
    await paper("table-plan");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    try {
      // Print: the press records version 1, and the save of that record waits for the lock.
      holdNext = true;
      fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
      await turnsUntil(() => save.mock.calls.length === 1);
      expect(currentList().paperVersion).toBe(1);

      // The planner goes back to the list and returns: the paper is mounted anew, with the press still going.
      fireEvent.click(within(tools()).getByRole("link", { name: "Back to the list" }));
      expect(screen.getByTestId("list")).toBeTruthy();
      fireEvent.click(screen.getByRole("link", { name: "Back to the paper" }));
      await turnsUntil(() => screen.queryByTestId("guest-paper-sheet") !== null);

      // Another tab saves; the press's save, still waiting, will find that copy.
      await otherTabSaves(backend, (theirs) => ({ ...theirs, title: "Theirs", changedSincePrint: true, updatedAt: "2026-11-15T09:59:00.000Z" }));
      // On the paper they came back to, the planner uses the browser's own Print: a sheet goes out as version 1.
      vi.setSystemTime(new Date("2026-11-15T10:00:05.000Z"));
      act(() => {
        window.dispatchEvent(new Event("beforeprint"));
      });
      expect([currentList().paperVersion, currentList().printedAt]).toEqual([1, "2026-11-15T10:00:05.000Z"]);

      // The press's save gets the lock and gives way to the other tab's list; the next try is answered busy.
      lockWait.resolve(undefined);
      await settle();

      // The press has ended with no dialog. It was told of that sheet: the word that the printout
      // was made from an older copy stays, and the record of that sheet still waits, on their list.
      expect(printSpy).not.toHaveBeenCalled();
      expect(within(tools()).getByText(PRINT_OF_OLDER_COPY_WORDS)).toBeTruthy();
      expect(state().changeWaiting()).toBe(true);
      expect([currentList().title, currentList().paperVersion, currentList().printedAt, currentList().changedSincePrint])
        .toEqual(["Theirs", 1, "2026-11-15T10:00:05.000Z", true]);
      const before = await memoryStore(backend).open(PLAN_ID);
      expect(before.kind === "ready" ? [before.list.title, before.list.paperVersion] : null).toEqual(["Theirs", 0]);

      // The other tab finishes, and the page tries again: the device holds the print the browser's own command made.
      finished = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      await act(async () => { await state().flush(); });
      expect(state().changeWaiting()).toBe(false);
      const kept = await memoryStore(backend).open(PLAN_ID);
      expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint] : null)
        .toEqual(["Theirs", 1, "2026-11-15T10:00:05.000Z", true]);
      expect(within(tools()).getByText(PRINT_OF_OLDER_COPY_WORDS)).toBeTruthy();
      expect(printSpy).not.toHaveBeenCalled();
    } finally {
      // Let go even when a check above failed, so the next case is not left waiting on this save.
      lockWait.resolve(undefined);
      vi.useRealTimers();
    }
  });

  it("after a held press, the browser's own Print command puts away the word that nothing was printed, and the busy words say its record is not kept yet", async () => {
    const backend = memoryBackend();
    const { store, setBusy } = sometimesBusy(await storeHolding(list180(), backend));
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    // Another tab holds the list's lock past the bound: the press is held, and the page says nothing was printed.
    setBusy(true);
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(within(tools()).getByText(PRINT_HELD_WORDS)).toBeTruthy();
    expect(printSpy).not.toHaveBeenCalled();

    // The planner uses the browser's own Print instead: a sheet goes out as version 1, and its record meets the busy tab.
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    await act(async () => {
      await state().flush();
    });
    expect(currentList().paperVersion).toBe(1);
    expect(state().changeWaiting()).toBe(true);
    // A sheet did go out, and its record is not kept yet: the page says that, and to stay.
    expect(within(tools()).getByText(OTHER_TAB_BUSY_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("other-tab-busy");
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();

    // The other tab finishes and the record is kept: the busy words go, and nothing says that nothing was printed.
    setBusy(false);
    await act(async () => {
      await state().flush();
    });
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? kept.list.paperVersion : null).toBe(1);
    expect(state().changeWaiting()).toBe(false);
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
    expect(state().notice).toBeNull();
  });

  it("after a held press, the browser's own Print command puts away the word that nothing was printed also when its record is kept at once", async () => {
    const backend = memoryBackend();
    const { store, setBusy } = sometimesBusy(await storeHolding(list180(), backend));
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    // Another tab holds the list's lock past the bound: the press is held, and the page says nothing was printed.
    setBusy(true);
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });
    expect(within(tools()).getByText(PRINT_HELD_WORDS)).toBeTruthy();

    // The other tab finishes, and the planner uses the browser's own Print: a sheet goes out as version 1.
    // No busy answer follows to take the word's place, so it goes only because the page tells the page state.
    setBusy(false);
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
    await act(async () => {
      await state().flush();
    });
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? kept.list.paperVersion : null).toBe(1);
    expect(state().changeWaiting()).toBe(false);
    expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
    expect(state().notice).toBeNull();
    expect(printSpy).not.toHaveBeenCalled();
  });

  it("the browser's own Print command, used while the button's record waits, keeps its record and its word when that save gives way and the next meets a busy tab", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(list180(), backend);
    const lockWait = deferred<undefined>();
    let holdNext = false;
    let gaveWay = false;
    let finished = false;
    const save = vi.fn<GuestListStore["save"]>(async (list, loaded, opts) => {
      if (holdNext) {
        holdNext = false;
        await lockWait.promise;
      }
      // Once a save here has given way to the other tab's copy, a tab holds the list's lock past the bound, until it has finished.
      if (gaveWay && !finished) return { kind: "busy" };
      const answer = await real.save(list, loaded, opts);
      if (answer.kind === "other-kept") gaveWay = true;
      return answer;
    });
    open(`${PAPER}?kit=on`, { ...real, save });
    await paper("table-plan");
    const button = within(tools()).getByRole("button", { name: "Print" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    try {
      // Print: the press records version 1, and the save of that record waits for the lock.
      holdNext = true;
      fireEvent.click(button);
      await turnsUntil(() => save.mock.calls.length === 1);
      expect(currentList().paperVersion).toBe(1);

      // Another tab saves; the press's save, still waiting, will find that copy.
      await otherTabSaves(backend, (theirs) => ({ ...theirs, title: "Theirs", changedSincePrint: true, updatedAt: "2026-11-15T09:59:00.000Z" }));
      // Nothing seems to happen, so the planner uses the browser's own Print: a sheet goes out as version 1.
      vi.setSystemTime(new Date("2026-11-15T10:00:05.000Z"));
      act(() => {
        window.dispatchEvent(new Event("beforeprint"));
      });
      expect([currentList().paperVersion, currentList().printedAt]).toEqual([1, "2026-11-15T10:00:05.000Z"]);

      // The press's save gets the lock and gives way to the other tab's list; the next try is answered busy.
      lockWait.resolve(undefined);
      await turnsUntil(() => button.getAttribute("aria-busy") === "false");

      // The button opens no dialog. The press was told that a sheet went out, so it takes nothing
      // back and says nothing of a print not made: the word that the printout was made from an
      // older copy stays, and the record of that sheet still waits, on their list.
      expect(printSpy).not.toHaveBeenCalled();
      expect(within(tools()).getByText(PRINT_OF_OLDER_COPY_WORDS)).toBeTruthy();
      expect(within(tools()).queryByText(PRINT_HELD_WORDS)).toBeNull();
      expect(state().changeWaiting()).toBe(true);
      expect([currentList().title, currentList().paperVersion, currentList().printedAt, currentList().changedSincePrint])
        .toEqual(["Theirs", 1, "2026-11-15T10:00:05.000Z", true]);

      // The other tab finishes, and the page tries again: the device holds the print.
      finished = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      await act(async () => { await state().flush(); });
      expect(state().changeWaiting()).toBe(false);
      const kept = await memoryStore(backend).open(PLAN_ID);
      expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint] : null)
        .toEqual(["Theirs", 1, "2026-11-15T10:00:05.000Z", true]);
      expect(within(tools()).getByText(PRINT_OF_OLDER_COPY_WORDS)).toBeTruthy();
      expect(printSpy).not.toHaveBeenCalled();
    } finally {
      // Let go even when a check above failed, so the next case is not left waiting on this save.
      lockWait.resolve(undefined);
      vi.useRealTimers();
    }
  });

  // A press the planner left has made no sheet. When the planner types on the list page before
  // the press's last save is answered, that change waits with the press's record, so the record
  // cannot be taken back whole: only the print is taken out of it. Both pages are the real ones.

  const PRINTED_BEFORE = "2026-11-10T09:00:00.000Z";

  /** A short list, printed as version 3 some days ago and changed since. */
  function printedAndChangedSince(): GuestList {
    return list180({ guests: list180().guests.slice(0, 3), paperVersion: 3, changedSincePrint: true, printedAt: PRINTED_BEFORE });
  }

  /** The paper and the real list page in one router: "Back to the list" leads to the list page itself. */
  function openWithTheListPage(store: GuestListStore): void {
    // The list page's one read of the plan (to count the room's tables) finds none here; the desk never waits for it.
    mocks.getPublicConfig.mockRejectedValue(new Error("no plan is read here"));
    render(
      <MemoryRouter initialEntries={[`${PAPER}?kit=on`]}>
        <Routes>
          <Route path="/plan/:code/guests/paper" element={<GuestPaperPage store={store} />} />
          <Route path="/plan/:code/guests" element={<GuestListPage store={store} />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  /** Goes from the paper to the real list page by the paper's own link, and waits for the desk. */
  async function backToTheRealList(): Promise<void> {
    fireEvent.click(within(tools()).getByRole("link", { name: "Back to the list" }));
    await turnsUntil(() => screen.queryByTestId("guest-list-desk") !== null);
    expect(screen.queryByTestId("guest-paper-page")).toBeNull();
  }

  /** On the list page: one guest added through its own paste field. */
  function addAGuestOnTheListPage(name: string): void {
    fireEvent.click(screen.getByRole("button", { name: "Add guests" }));
    fireEvent.change(screen.getByLabelText("Paste the names"), { target: { value: name } });
    fireEvent.click(screen.getByRole("button", { name: "Add 1 guest" }));
  }

  function guestNames(list: GuestList): readonly string[] {
    return list.guests.map((g) => g.name);
  }

  it("takes only the print out of a record the planner typed a guest on top of after leaving the paper: the guest stays and waits, and the paper is as before the press", async () => {
    const backend = memoryBackend();
    const { store, save, setBusy, holdNext, boundRunsOut } = busyWithALockWait(await storeHolding(printedAndChangedSince(), backend));
    openWithTheListPage(store);
    await paper("table-plan");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    try {
      // Another tab holds the lock. Print: the press records version 4, and the save of that record waits.
      setBusy(true);
      holdNext();
      fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
      await turnsUntil(() => save.mock.calls.length === 1);
      expect([currentList().paperVersion, currentList().printedAt]).toEqual([4, "2026-11-15T10:00:00.000Z"]);

      // The planner goes back to the list and adds a guest while that save still waits.
      await backToTheRealList();
      addAGuestOnTheListPage("Morag Example");
      expect(guestNames(currentList())).toContain("Morag Example");

      // The bound runs out: the save is answered busy, and the press ends with no dialog.
      boundRunsOut();
      await settle();
      expect(printSpy).not.toHaveBeenCalled();
      // No sheet went out, so the print is taken out of the list: its number and print day are those
      // from before the press. The guest stays on the page, and still waits to be kept.
      expect(guestNames(currentList())).toContain("Morag Example");
      expect([currentList().paperVersion, currentList().printedAt, currentList().changedSincePrint]).toEqual([3, PRINTED_BEFORE, true]);
      expect(state().changeWaiting()).toBe(true);
      expect(screen.getByText(OTHER_TAB_BUSY_WORDS)).toBeTruthy();

      // The next try is answered busy too: nothing has moved.
      const tried = save.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      expect(save).toHaveBeenCalledTimes(tried + 1);
      expect(guestNames(currentList())).toContain("Morag Example");
      expect([currentList().paperVersion, currentList().printedAt, currentList().changedSincePrint]).toEqual([3, PRINTED_BEFORE, true]);
      expect(state().changeWaiting()).toBe(true);

      // The other tab finishes, and the page tries again: the device holds the guest, and no print of this press.
      setBusy(false);
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      await act(async () => { await state().flush(); });
      expect(state().changeWaiting()).toBe(false);
      const kept = await memoryStore(backend).open(PLAN_ID);
      if (kept.kind !== "ready") throw new Error("the list was not kept");
      expect(guestNames(kept.list)).toContain("Morag Example");
      expect([kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint]).toEqual([3, PRINTED_BEFORE, true]);
      expect(printSpy).not.toHaveBeenCalled();
    } finally {
      // Let go even when a check above failed, so the next case is not left waiting on this save.
      boundRunsOut();
      vi.useRealTimers();
    }
  });

  it("takes only the print out when the record gave way to another tab's list and the planner typed a guest during the next save's wait: their list and their print stand, with the guest", async () => {
    const backend = memoryBackend();
    const real = await storeHolding(printedAndChangedSince(), backend);
    const lockWait = deferred<undefined>();
    let armed = false;
    let gaveWay = false;
    let finished = false;
    const save = vi.fn<GuestListStore["save"]>(async (list, loaded, opts) => {
      if (armed) {
        armed = false;
        // Another tab renames the event and keeps it, just before the record of this print is saved.
        await otherTabSaves(backend, (theirs) => ({ ...theirs, title: "Theirs", updatedAt: "2026-11-14T10:00:00.000Z" }));
      }
      if (gaveWay && !finished) {
        // Once a save here has given way, a tab holds the list's lock past the bound, until it has finished.
        await lockWait.promise;
        return { kind: "busy" };
      }
      const answer = await real.save(list, loaded, opts);
      if (answer.kind === "other-kept") gaveWay = true;
      return answer;
    });
    openWithTheListPage({ ...real, save });
    await paper("table-plan");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    try {
      // Print: the record's save gives way to the other tab's list, and the save of the record on their list waits for the lock.
      armed = true;
      fireEvent.click(within(tools()).getByRole("button", { name: "Print" }));
      await turnsUntil(() => save.mock.calls.length === 2);
      expect([currentList().title, currentList().paperVersion, currentList().printedAt]).toEqual(["Theirs", 4, "2026-11-15T10:00:00.000Z"]);

      // The planner goes back to the list and adds a guest during that wait.
      await backToTheRealList();
      addAGuestOnTheListPage("Morag Example");

      // The bound runs out: that save is answered busy, and the press ends with no dialog.
      lockWait.resolve(undefined);
      await settle();
      expect(printSpy).not.toHaveBeenCalled();
      // The page's list is theirs with the guest, under THEIR number and print day: no print of this press.
      expect(currentList().title).toBe("Theirs");
      expect(guestNames(currentList())).toContain("Morag Example");
      expect([currentList().paperVersion, currentList().printedAt, currentList().changedSincePrint]).toEqual([3, PRINTED_BEFORE, true]);
      expect(state().changeWaiting()).toBe(true);
      // No sheet was made, so nothing speaks of a printout from an older copy. In its place, at
      // once, are the words for the guest that still waits on the busy tab.
      expect(screen.queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
      expect(screen.getByText(OTHER_TAB_BUSY_WORDS).closest("[data-notice]")?.getAttribute("data-notice")).toBe("other-tab-busy");

      // The other tab finishes, and the page tries again: the device holds the same.
      finished = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_MS); });
      await act(async () => { await state().flush(); });
      expect(state().changeWaiting()).toBe(false);
      const kept = await memoryStore(backend).open(PLAN_ID);
      if (kept.kind !== "ready") throw new Error("the list was not kept");
      expect(kept.list.title).toBe("Theirs");
      expect(guestNames(kept.list)).toContain("Morag Example");
      expect([kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint]).toEqual([3, PRINTED_BEFORE, true]);
      expect(printSpy).not.toHaveBeenCalled();
    } finally {
      // Let go even when a check above failed, so the next case is not left waiting on this save.
      lockWait.resolve(undefined);
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// Two notices have a second form, with words of its own: the busy words when
// a press of the Print button was stopped by the same busy tab, and the word
// of an older printout when it is about a printout made with the browser's
// own Print command during a press.
// ---------------------------------------------------------------------------

describe("the guest paper page: the notices that have a second form", () => {
  it("each form has its own fixed sentence, and the two forms are one kind of notice", () => {
    expect(noticeWords({ kind: "other-tab-busy" })).toBe(OTHER_TAB_BUSY_WORDS);
    expect(noticeWords({ kind: "other-tab-busy", printHeld: false })).toBe(OTHER_TAB_BUSY_WORDS);
    expect(noticeWords({ kind: "other-tab-busy", printHeld: true })).toBe(OTHER_TAB_BUSY_PRINT_HELD_WORDS);
    expect(noticeWords({ kind: "print-of-older-copy" })).toBe(PRINT_OF_OLDER_COPY_WORDS);
    expect(noticeWords({ kind: "print-of-older-copy", byBrowserPrint: false })).toBe(PRINT_OF_OLDER_COPY_WORDS);
    expect(noticeWords({ kind: "print-of-older-copy", byBrowserPrint: true })).toBe(BROWSER_PRINT_OF_OLDER_COPY_WORDS);
    // A removal taken up has its own words when the list started in another tab is shown in its place.
    expect(noticeWords({ kind: "removed-elsewhere" })).toBe(REMOVED_ELSEWHERE_WORDS);
    expect(noticeWords({ kind: "replaced-elsewhere" })).toBe(REPLACED_ELSEWHERE_WORDS);
  });

  it("after a dialog during whose press the browser's own Print command printed, the word of an older printout names that printout, so the sheet just printed is not doubted", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-15T10:00:00.000Z"));
    const backend = memoryBackend();
    const store = await storeHolding(list180(), backend);
    const faces = deferred<undefined>();
    open(`${PAPER}?kit=on`, store);
    await paper("table-plan");

    // The browser's own Print command, over a list another tab changed unseen: its save gives way, and the page says so.
    await otherTabSaves(backend, (kept) => ({ ...kept, title: "Changed in the other tab", changedSincePrint: true, updatedAt: "2026-11-14T10:00:00.000Z" }));
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    await act(async () => {
      await state().flush();
    });
    expect(await within(tools()).findByText(PRINT_OF_OLDER_COPY_WORDS)).toBeTruthy();

    // The planner presses Print. While the button waits for the faces, they use the browser's own Print as well.
    fontsReady(faces.promise);
    const button = within(tools()).getByRole("button", { name: "Print" });
    fireEvent.click(button);
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    await act(async () => {
      faces.resolve(undefined);
      await faces.promise;
    });
    await waitFor(() => { expect(printSpy).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(button.getAttribute("aria-busy")).toBe("false"); });

    // The word stays, as a sheet the browser's own command sent out may be the one it speaks of.
    // It now names that printout, and no longer reads as being about the sheet just printed.
    const words = within(tools()).getByText(BROWSER_PRINT_OF_OLDER_COPY_WORDS);
    expect(words.closest("[data-notice]")?.getAttribute("data-notice")).toBe("print-of-older-copy");
    expect(within(tools()).queryByText(PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
    // The sheet in the dialog is the list as the device holds it, unchanged since its print.
    const kept = await memoryStore(backend).open(PLAN_ID);
    expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion, kept.list.changedSincePrint] : null)
      .toEqual([currentList().title, currentList().paperVersion, false]);
    expect(currentList().title).toBe("Changed in the other tab");

    // Its Close goes with it, like any notice.
    fireEvent.click(within(words.closest("[data-notice]") ?? tools()).getByRole("button", { name: "Close" }));
    expect(within(tools()).queryByText(BROWSER_PRINT_OF_OLDER_COPY_WORDS)).toBeNull();
  });
});
