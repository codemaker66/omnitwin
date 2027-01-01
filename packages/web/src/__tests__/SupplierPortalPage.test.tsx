import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupplierPortalPage } from "../pages/SupplierPortalPage.js";
import { ApiError } from "../api/client.js";
import { routeDocumentFor } from "../lib/route-documents.js";
import { SupplierSafePackViewSchema, type SupplierAcknowledgement, type SupplierSafePackView } from "../api/supplier-coordination.js";

const {
  mockAcknowledgeSupplierShare,
  mockGetSupplierShare,
} = vi.hoisted(() => ({
  mockAcknowledgeSupplierShare: vi.fn(),
  mockGetSupplierShare: vi.fn(),
}));

vi.mock("../api/supplier-coordination.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/supplier-coordination.js")>();
  return {
    ...actual,
    acknowledgeSupplierShare: mockAcknowledgeSupplierShare,
    getSupplierShare: mockGetSupplierShare,
  };
});

// December, so the venue's clock (Europe/London) reads the same as UTC.
const MADE = "2026-12-01T14:02:00.000Z";       // Tue 1 Dec, 14:02
const EARLIER = "2026-11-30T11:00:00.000Z";    // Mon 30 Nov, 11:00
const EVENT = "2026-12-05T13:00:00.000Z";      // Saturday 5 December
const UNTIL = "2026-12-12T23:00:00.000Z";      // Sat 12 Dec

type PassDetails = NonNullable<SupplierSafePackView["passDetails"]>;

function details(overrides: Partial<PassDetails> = {}): PassDetails {
  return {
    addressedTo: "Sam",
    eventStartsAt: EVENT,
    eventEndsAt: "2026-12-05T23:00:00.000Z",
    rooms: ["Grand Hall"],
    venueAddress: "85 Glassford Street, Glasgow G1 1UH",
    venueTimeZone: "Europe/London",
    updatedAt: MADE,
    planChangedAt: null,
    changesForYou: null,
    venueContact: { name: "Kerry Mackay", phone: "0141 496 0100" },
    ...overrides,
  };
}

function fixturePack(overrides: Partial<SupplierSafePackView> = {}): SupplierSafePackView {
  return {
    title: "Bloom & Co",
    venueName: "Trades Hall Glasgow",
    supplierName: "Bloom & Co",
    contactName: "Sam",
    contactEmail: "sam@bloom.example",
    contactPhone: null,
    status: "issued",
    safeStatus: "supplier_safe_operations_handoff",
    issuedAt: MADE,
    expiresAt: UNTIL,
    source: {
      sourceLabel: "Approved configuration snapshot v3",
      handoffVersion: 3,
      compiledAt: MADE,
      snapshotHashPrefix: "abcdef123456",
      sourceDigest: "a".repeat(64),
    },
    changesSincePreviousHandoff: {
      summary: "1 added, 0 removed, 1 quantity changed since the previous approved snapshot.",
      addedCount: 1,
      changedCount: 1,
      removedCount: 0,
    },
    items: [
      {
        title: "Table centrepieces",
        detail: "Twelve low arrangements, LED candles only.",
        kind: "requirement",
        arrivalWindow: "07:00-08:00",
        sourceRef: "snapshot.totals",
        sortOrder: 0,
      },
      {
        title: "Load-in access notes",
        detail: "Unload at the side door and clear the pavement by 08:30.",
        kind: "requirement",
        arrivalWindow: null,
        sourceRef: "snapshot.instructions.accessNotes",
        sortOrder: 1,
      },
    ],
    acknowledgements: [],
    supplierNotice: "Your part of the event, from the venue's approved plan. Check anything unclear with the venue before you arrive.",
    passDetails: details(),
    ...overrides,
  };
}

function fixtureAcknowledgement(status: SupplierAcknowledgement["status"] = "acknowledged"): SupplierAcknowledgement {
  return {
    id: "00000000-0000-4000-8000-000000000701",
    packId: "00000000-0000-4000-8000-000000000702",
    shareTokenId: "00000000-0000-4000-8000-000000000703",
    status,
    acknowledgedByName: "Sam",
    acknowledgedByEmail: null,
    note: status === "acknowledged" ? null : "Which door do we load through?",
    createdAt: "2026-12-02T10:00:00.000Z",
  };
}

function renderSupplierPortal(): void {
  render(
    <MemoryRouter initialEntries={["/supplier-share/supplier-token"]}>
      <Routes>
        <Route path="/supplier-share/:token" element={<SupplierPortalPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockAcknowledgeSupplierShare.mockReset();
  mockGetSupplierShare.mockReset();
});

afterEach(() => {
  cleanup();
});

/** Said of a reply with no answer: it may have arrived, and the same one again is one reply. */
const NO_ANSWER = "No answer came back, so the venue may or may not have your reply. Check your signal and send it again, "
  + "or ring Kerry Mackay on 0141 496 0100. Sent again unchanged, it reaches them once.";

describe("SupplierPortalPage", () => {
  it("opens with the name, day and room, then when to arrive, where to go, their part and who to ring", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    renderSupplierPortal();

    expect(await screen.findByRole("heading", { level: 1, name: "Bloom & Co" })).toBeTruthy();
    expect(screen.getByText("Trades Hall Glasgow")).toBeTruthy();
    expect(screen.getByText("For Sam")).toBeTruthy();
    expect(screen.getByText("Saturday 5 December · Grand Hall")).toBeTruthy();
    expect(screen.getByText("Updated 14:02, Tue 1 Dec")).toBeTruthy();

    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toEqual(["Before you come", "At the door", "Your part", "If something comes up", "Tell the venue"]);
    // Under "Before you come", and again beside the part it belongs to.
    expect(screen.getAllByText("Arrive 07:00-08:00")).toHaveLength(2);
    expect(screen.getByText("Trades Hall Glasgow, 85 Glassford Street, Glasgow G1 1UH")).toBeTruthy();
    expect(screen.getByText("Ask for Kerry Mackay.")).toBeTruthy();
    const call = screen.getByRole("link", { name: "Call Kerry Mackay, 0141 496 0100" });
    expect(call.getAttribute("href")).toBe("tel:01414960100");
    expect(screen.getByText(/works until Sat 12 Dec/u)).toBeTruthy();
    expect(screen.getByRole("button", { name: "I've read it" })).toBeTruthy();
  });

  describe("for whoever feeds the guests", () => {
    type Item = SupplierSafePackView["items"][number];
    type Line = NonNullable<Item["line"]>;
    const line = (kind: Line["kind"], title: string, detail: string, sortOrder: number, over: Partial<Item> = {}): Item => ({
      title, detail, kind: "handoff_instruction", arrivalWindow: null, sourceRef: null, sortOrder, line: { kind, changed: null }, ...over,
    });
    const LINES = [
      line("guests", "How many guests", "About 120 guests expected. The final number is not settled yet.", 0),
      line("meals", "When they eat and drink", "Guests arrive at 14:30.\nDinner at 18:30, for 80 guests.", 1),
      line("dietary", "Dietary needs", "The venue has dietary needs on record. They are not on this page: ask for the numbers before you order.", 2),
      line("arrival", "Your arrival", "Arrive at 13:00.\nDoor: the side door.\nRoom: Saloon.\nLeave by 23:00.", 3, { kind: "load_in_window", arrivalWindow: "13:00, the side door" }),
    ];
    async function openWith(items: Item[]): Promise<void> {
      mockGetSupplierShare.mockResolvedValue(fixturePack({ title: "Clyde Catering", items }));
      renderSupplierPortal();
      await screen.findByRole("heading", { level: 1, name: "Clyde Catering" });
    }

    it("puts the number and the times first, one sentence a line, and the arrival with its door and room", async () => {
      await openWith(LINES);
      expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent))
        .toEqual(["How many, and when they eat", "Before you come", "At the door", "If something comes up", "Tell the venue"]);
      const numbers = screen.getByRole("region", { name: "How many, and when they eat" });
      expect([...numbers.querySelectorAll("p")].map((entry) => entry.textContent)).toEqual([
        "About 120 guests expected. The final number is not settled yet.",
        "Guests arrive at 14:30.", "Dinner at 18:30, for 80 guests.",
        "The venue has dietary needs on record. They are not on this page: ask for the numbers before you order.",
      ]);
      const before = screen.getByRole("region", { name: "Before you come" });
      expect([...before.querySelectorAll("li strong, li span")].map((entry) => entry.textContent))
        .toEqual(["Arrive at 13:00", "Door: the side door.", "Room: Saloon.", "Leave by 23:00."]);
      expect(before.textContent).not.toContain("No arrival time is on your brief yet");
      expect(screen.queryByRole("note")).toBeNull();
    });

    it("keeps the parts of the plan under Your part, with the lines left out of it", async () => {
      await openWith([...fixturePack().items, ...LINES.map((item) => ({ ...item, sortOrder: item.sortOrder + 2 }))]);
      const part = screen.getByRole("region", { name: "Your part" });
      expect([...part.querySelectorAll("h3")].map((heading) => heading.textContent)).toEqual(["Table centrepieces", "Load-in access notes"]);
    });

    it("says beside a line what the venue's record says now, and who to ask which to go by", async () => {
      const [guests, meals, dietary, arrival] = LINES as [Item, Item, Item, Item];
      await openWith([
        { ...guests, line: { kind: "guests", changed: { now: "134 guests, guaranteed." } } }, meals, dietary,
        { ...arrival, line: { kind: "arrival", changed: { now: null } } },
      ]);
      expect(screen.getAllByRole("note").map((note) => note.textContent)).toEqual([
        "The venue's record has changed since this page was made. It says now: 134 guests, guaranteed. Ask Kerry Mackay which to go by.",
        "The venue's plan for the day no longer has this arrival. Ask Kerry Mackay when to come.",
      ]);
      // What the page was made with still stands: it is what they have read.
      expect(screen.getByText("About 120 guests expected. The final number is not settled yet.")).toBeTruthy();
      expect(screen.getByText("Arrive at 13:00")).toBeTruthy();
    });

    const NEEDS = "6 vegetarian · 2 vegan · 2 no nuts\nOne guest can be in more than one of these.";
    const FROM = "From the plan for the Grand Hall, approved on Wed 25 November.\nThe Saloon has its own plan: ask the office about it.";
    const NOTES = "The venue has written notes besides the numbers, and they can be about allergies.";
    const LAST = "These numbers may not be everything: ask the office about the notes and any allergies before you order.";
    const dietaryEntry = (): HTMLElement => {
      const entry = screen.getByRole("heading", { level: 3, name: "Dietary needs" }).closest("li");
      if (entry === null) throw new Error("the line stands in no list");
      return entry;
    };

    it("gives how many need what as a list, a number to each, under the guests and the times", async () => {
      await openWith([...LINES.slice(0, 2), line("dietary", "Dietary needs", `${NEEDS}\n${FROM}\n${NOTES}\n${LAST}`, 2)]);
      const numbers = screen.getByRole("region", { name: "How many, and when they eat" });
      expect(within(numbers).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent))
        .toEqual(["How many guests", "When they eat and drink", "Dietary needs"]);
      const list = within(dietaryEntry()).getByRole("list");
      // Said outright: a list drawn without marks is no list to some screen readers.
      expect(list.getAttribute("role")).toBe("list");
      expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["6 vegetarian", "2 vegan", "2 no nuts"]);
      expect([...dietaryEntry().querySelectorAll("p")].map((entry) => entry.textContent)).toEqual([
        "One guest can be in more than one of these.", ...FROM.split("\n"), NOTES, LAST,
      ]);
      // As heavy as the numbers: what is about allergies, or asks for a call.
      expect([...dietaryEntry().querySelectorAll("p:not(.supplier-pass__aside)")].map((entry) => entry.textContent)).toEqual([FROM.split("\n")[1], NOTES, LAST]);
      expect(within(dietaryEntry()).queryByRole("note")).toBeNull();
    });

    it("says that nothing is filled in, and that it does not mean there are none, with no list and no nought", async () => {
      const said = ["Nothing is filled in under dietary needs in the approved plan. That does not mean there are none.", "Ask the office about allergies before you order."];
      await openWith([line("dietary", "Dietary needs", said.join("\n"), 0)]);
      expect(within(dietaryEntry()).queryByRole("list")).toBeNull();
      expect(dietaryEntry().querySelectorAll(".supplier-pass__aside")).toHaveLength(0);
      expect([...dietaryEntry().querySelectorAll("p")].map((entry) => entry.textContent)).toEqual(said);
    });

    it("keeps the numbers it was made with, and says beside them what the newer plan says, by its day and never as now", async () => {
      const moved = (now: string): Partial<Item> => ({ line: { kind: "dietary", changed: { now } } });
      await openWith([line("dietary", "Dietary needs", NEEDS, 0, moved("A newer plan for the Grand Hall, approved on Fri 27 November, says: 7 vegetarian · 1 halal."))]);
      expect(within(within(dietaryEntry()).getByRole("list")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["6 vegetarian", "2 vegan", "2 no nuts"]);
      expect(within(dietaryEntry()).getByRole("note").textContent)
        .toBe("A newer plan for the Grand Hall, approved on Fri 27 November, says: 7\u00a0vegetarian\u00a0· 1\u00a0halal. Ask Kerry Mackay before you order.");
    });

    it("gives an earlier plan of the room less weight than its own needs, whatever it says, and as much to the call for it, and parts none of its numbers from its need", async () => {
      const earlier = "An earlier plan for the Grand Hall, approved on Mon 23 November, says: 1 vegan · 3 gluten free. It has written notes too, and they can be about allergies.";
      const call = "Ask the office whether it counts for you too.";
      await openWith([line("dietary", "Dietary needs", [NEEDS, earlier, call, LAST].join("\n"), 0)]);
      const shown = (which: string): (string | null)[] => [...dietaryEntry().querySelectorAll(which)].map((entry) => entry.textContent);
      expect(shown("p:not(.supplier-pass__aside)")).toEqual([call, LAST]);
      expect(shown("p.supplier-pass__aside")).toEqual([NEEDS.split("\n")[1], earlier.replace("1 vegan · 3 gluten free", "1\u00a0vegan\u00a0· 3\u00a0gluten\u00a0free")]);
    });

    it("says of a plan that was taken off the event whom to ask before the order, though it has no new numbers", async () => {
      const now = "The plan that this page was made from has been taken off the event.";
      await openWith([line("dietary", "Dietary needs", NEEDS, 0, { line: { kind: "dietary", changed: { now } } })]);
      expect(within(dietaryEntry()).getByRole("note").textContent).toBe(`${now} Ask Kerry Mackay before you order.`);
    });
  });

  it("never shows the venue's system words, versions or source references", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    renderSupplierPortal();
    await screen.findByRole("heading", { level: 1, name: "Bloom & Co" });

    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/handoff|snapshot|hash|token|digest|v\d\b|supplier_safe|packId|createdBy|internal/iu);
    expect(text).not.toContain("abcdef123456");
    expect(text).not.toContain("snapshot.totals");
    expect(text).not.toContain("quantity changed");
  });

  it("shows the same brief when the venue's record of the plan does not come", async () => {
    const textOf = async (pack: SupplierSafePackView): Promise<string> => {
      mockGetSupplierShare.mockResolvedValue(pack);
      renderSupplierPortal();
      await screen.findByRole("heading", { level: 1, name: "Bloom & Co" });
      const text = document.body.textContent ?? "";
      cleanup();
      return text;
    };
    const { source: _source, changesSincePreviousHandoff: _changes, ...without } = fixturePack();
    const shown = await textOf(fixturePack());
    expect(shown).toContain("Table centrepieces");
    expect(await textOf(without)).toBe(shown);
  });

  it("says when the plan moved on after the brief was made, and who to check with", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({ passDetails: details({ planChangedAt: "2026-12-03T16:10:00.000Z" }) }));
    renderSupplierPortal();

    expect((await screen.findByRole("note")).textContent)
      .toBe("The venue's plan changed on Thu 3 Dec at 16:10, after this brief was made. Check with Kerry Mackay before you arrive.");
  });

  it("names what changed for them since their last brief, beside when it was updated", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({
      passDetails: details({ changesForYou: { since: EARLIER, added: ["Aisle candles"], removed: ["Load-in access notes"], changed: ["Table centrepieces"] } }),
    }));
    renderSupplierPortal();

    expect((await screen.findByRole("link", { name: "what changed for you" })).getAttribute("href")).toBe("#what-changed");
    const section = screen.getByRole("region", { name: "What changed for you" });
    expect(section.textContent).toContain("Since your last brief, made Mon 30 Nov, 11:00.");
    expect(section.textContent).toContain("NewAisle candles");
    expect(section.textContent).toContain("ChangedTable centrepieces");
    expect(section.textContent).toContain("No longer yoursLoad-in access notes");
  });

  it("sends 'I've read it' with the name it was addressed to, and says the venue can see it", async () => {
    const read = { status: "acknowledged" as const, acknowledgedByName: "Sam", note: null, createdAt: "2026-12-02T10:00:00.000Z" };
    mockGetSupplierShare
      .mockResolvedValueOnce(fixturePack())
      .mockResolvedValueOnce(fixturePack({ status: "acknowledged", acknowledgements: [read] }));
    mockAcknowledgeSupplierShare.mockResolvedValue(fixtureAcknowledgement());
    renderSupplierPortal();

    expect((await screen.findByLabelText<HTMLInputElement>("Your name")).value).toBe("Sam");
    fireEvent.click(screen.getByRole("button", { name: "I've read it" }));

    await waitFor(() => {
      expect(mockAcknowledgeSupplierShare).toHaveBeenCalledWith("supplier-token", {
        status: "acknowledged",
        acknowledgedByName: "Sam",
        acknowledgedByEmail: null,
        note: null,
      });
    });
    expect(await screen.findByText("Sent. Trades Hall Glasgow's team can see you have read this.")).toBeTruthy();
    expect(await screen.findByText("You marked this as read on Wed 2 Dec, 10:00, as Sam.")).toBeTruthy();
    // Read once: the main button goes, but a question can still be asked.
    expect(screen.queryByRole("button", { name: "I've read it" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ask a question" })).toBeTruthy();
    expect(screen.getByText("Your replies")).toBeTruthy();
  });

  it("works while the reply is on its way, with the shared activity indicator, and settles", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    let land: ((value: SupplierAcknowledgement) => void) | undefined;
    mockAcknowledgeSupplierShare.mockImplementation(() => new Promise<SupplierAcknowledgement>((resolve) => { land = resolve; }));
    renderSupplierPortal();

    fireEvent.click(await screen.findByRole("button", { name: "I've read it" }));
    const busy = await screen.findByRole("button", { name: /Sending/u });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(true);
    await act(async () => { land?.(fixtureAcknowledgement()); await Promise.resolve(); });
    await waitFor(() => { expect(screen.queryByRole("button", { name: /Sending/u })).toBeNull(); });
  });

  it.each([
    ["+44 (0)7700 900123", "tel:+447700900123"],
    ["0141 496 0100 ext 12", "tel:01414960100"],
    ["07700 900123 / 0141 496 0100", "tel:07700900123"],
  ])("rings the venue's contact on %s, as the venue typed it, by dialling %s", async (typed, dialled) => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({ passDetails: details({ venueContact: { name: "Kerry Mackay", phone: typed } }) }));
    renderSupplierPortal();
    expect((await screen.findByRole("link", { name: `Call Kerry Mackay, ${typed}` })).getAttribute("href")).toBe(dialled);
  });

  it("asks a question in their own words and says who to ring if it is urgent", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    mockAcknowledgeSupplierShare.mockResolvedValue(fixtureAcknowledgement("needs_clarification"));
    renderSupplierPortal();

    const toggle = await screen.findByRole("button", { name: "Ask a question" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Close the question" }).getAttribute("aria-expanded")).toBe("true");
    const send = screen.getByRole("button", { name: "Send my question" });
    expect(send).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "Which door do we load through?" } });
    expect(send).toHaveProperty("disabled", false);
    fireEvent.click(send);

    await waitFor(() => {
      expect(mockAcknowledgeSupplierShare).toHaveBeenCalledWith("supplier-token", {
        status: "needs_clarification",
        acknowledgedByName: "Sam",
        acknowledgedByEmail: null,
        note: "Which door do we load through?",
      });
    });
    expect((await screen.findByText(/has your question/u)).textContent)
      .toBe("Sent. Trades Hall Glasgow's team has your question. If it is urgent, ring Kerry Mackay on 0141 496 0100.");
  });

  it("holds the question while it is on its way, so nothing typed meanwhile goes with it when it closes", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    let refuse: (error: Error) => void = () => undefined;
    mockAcknowledgeSupplierShare.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    renderSupplierPortal();
    fireEvent.click(await screen.findByRole("button", { name: "Ask a question" }));
    const box = screen.getByLabelText<HTMLTextAreaElement>("Your question");
    fireEvent.change(box, { target: { value: "Which door do we load through?" } });
    expect(box.readOnly).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Send my question" }));
    await waitFor(() => { expect(box.readOnly).toBe(true); });
    // Not sent: the words are there, and can be changed again.
    await act(async () => { refuse(new ApiError(0, "Network error", "NETWORK_ERROR")); await Promise.resolve(); });
    await waitFor(() => { expect(screen.getByLabelText<HTMLTextAreaElement>("Your question").readOnly).toBe(false); });
    expect(screen.getByLabelText<HTMLTextAreaElement>("Your question").value).toBe("Which door do we load through?");
  });

  it("asks for a name before any reply, because the venue reads it with the reply", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({ contactName: null, passDetails: details({ addressedTo: null }) }));
    renderSupplierPortal();

    expect(await screen.findByText("Write your name first, so the venue knows who replied.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "I've read it" })).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Jordan" } });
    expect(screen.getByRole("button", { name: "I've read it" })).toHaveProperty("disabled", false);
    expect(screen.getByText("The venue sees this name with your reply, as given by whoever holds this link.")).toBeTruthy();
  });

  it("says that nobody can tell whether a reply arrived when no answer came, and names who to ring", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    mockAcknowledgeSupplierShare.mockRejectedValue(new Error("offline"));
    renderSupplierPortal();

    fireEvent.click(await screen.findByRole("button", { name: "I've read it" }));
    expect((await screen.findByRole("alert")).textContent).toBe(NO_ANSWER);
    expect(screen.getByRole("button", { name: "I've read it" })).toHaveProperty("disabled", false);

    // Sent again and turned away unread (too many replies from this network): that says nothing of the first.
    mockAcknowledgeSupplierShare.mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    fireEvent.click(screen.getByRole("button", { name: "I've read it" }));
    await waitFor(() => { expect(mockAcknowledgeSupplierShare).toHaveBeenCalledTimes(2); });
    expect((await screen.findByRole("alert")).textContent).toBe(NO_ANSWER);
  });

  it("says that a reply the venue's page refused did not reach the venue", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    mockAcknowledgeSupplierShare.mockRejectedValue(new ApiError(429, "Too many requests", "RATE_LIMITED"));
    renderSupplierPortal();

    fireEvent.click(await screen.findByRole("button", { name: "I've read it" }));
    expect((await screen.findByRole("alert")).textContent)
      .toBe("Your reply did not reach the venue. Please try again, or ring Kerry Mackay on 0141 496 0100.");
  });

  it("says the link was closed, not the signal, when a reply meets a withdrawn or replaced link, and stops showing that brief", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    mockAcknowledgeSupplierShare.mockRejectedValue(new ApiError(404, "Supplier pack not found", "NOT_FOUND"));
    renderSupplierPortal();

    fireEvent.click(await screen.findByRole("button", { name: "I've read it" }));
    expect(await screen.findByRole("heading", { level: 1, name: "This link no longer opens" })).toBeTruthy();
    expect(screen.getByText(/the venue may have sent you a newer link/u)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Your reply was not sent. Ring Kerry Mackay on 0141 496 0100.");
    expect(document.body.textContent).not.toContain("Check your signal");
    // The superseded brief's part and times are no longer on screen.
    expect(screen.queryByRole("heading", { level: 1, name: "Bloom & Co" })).toBeNull();
    expect(screen.queryByText("Table centrepieces")).toBeNull();
    // The page does not ask the closed link again.
    expect(mockGetSupplierShare).toHaveBeenCalledTimes(1);
  });

  it("keeps an unsent question on screen when the link has closed, so it can be sent another way", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({ passDetails: details({ venueContact: { name: "Kerry Mackay", phone: null } }) }));
    mockAcknowledgeSupplierShare.mockRejectedValue(new ApiError(410, "Gone", "GONE"));
    renderSupplierPortal();

    fireEvent.click(await screen.findByRole("button", { name: "Ask a question" }));
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "Which door do we load through?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my question" }));

    expect(await screen.findByRole("heading", { level: 1, name: "This link no longer opens" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Your question was not sent. Ask for Kerry Mackay at the venue.");
    expect(screen.getByText("Which door do we load through?")).toBeTruthy();
  });

  it("claims neither, and keeps the brief, when the venue answers a reply with a server failure", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    mockAcknowledgeSupplierShare.mockRejectedValue(new ApiError(503, "Service unavailable", "UNAVAILABLE"));
    renderSupplierPortal();

    fireEvent.click(await screen.findByRole("button", { name: "I've read it" }));
    expect((await screen.findByRole("alert")).textContent).toBe(NO_ANSWER);
    expect(screen.getByRole("heading", { level: 1, name: "Bloom & Co" })).toBeTruthy();
  });

  it("still reads plainly when the page has no plain-words details, pointing to the venue team", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({ passDetails: undefined }));
    renderSupplierPortal();

    expect(await screen.findByRole("heading", { level: 1, name: "Bloom & Co" })).toBeTruthy();
    expect(screen.getByText("Tell the door who you are and what you are here for.")).toBeTruthy();
    expect(screen.getByText("Send the venue team a question below; it reaches the people running the day.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Your name").value).toBe("Sam");
    expect(document.body.textContent).not.toMatch(/handoff|snapshot/iu);
  });

  it("says when no arrival time is on the brief, and who to agree one with", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({
      items: [{ title: "Load-in access notes", detail: "Side door.", kind: "requirement", arrivalWindow: null, sourceRef: null, sortOrder: 0 }],
    }));
    renderSupplierPortal();
    expect(await screen.findByText("No arrival time is on your brief yet. Agree one with Kerry Mackay.")).toBeTruthy();
  });

  it("shows the shared activity status while the brief opens, then the brief", async () => {
    let land: ((value: SupplierSafePackView) => void) | undefined;
    mockGetSupplierShare.mockImplementation(() => new Promise<SupplierSafePackView>((resolve) => { land = resolve; }));
    renderSupplierPortal();

    expect(screen.getByText("Opening your brief…")).toBeTruthy();
    await act(async () => { land?.(fixturePack()); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { level: 1, name: "Bloom & Co" })).toBeTruthy();
    expect(screen.queryByText("Opening your brief…")).toBeNull();
  });

  it("says a link that no longer opens, and where to get the current one", async () => {
    mockGetSupplierShare.mockRejectedValue(new ApiError(404, "Supplier pack not found", "NOT_FOUND"));
    renderSupplierPortal();

    expect(await screen.findByRole("heading", { name: "This link no longer opens" })).toBeTruthy();
    expect(screen.getByText(/Ask the person at the venue who sent it for the current one/u)).toBeTruthy();
  });

  it("never calls a link dead when the page could not reach the venue, and tries again", async () => {
    mockGetSupplierShare.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mockGetSupplierShare.mockResolvedValueOnce(fixturePack());
    renderSupplierPortal();

    expect(await screen.findByRole("heading", { name: "Your brief did not load" })).toBeTruthy();
    expect(screen.queryByText("This link no longer opens")).toBeNull();
    expect(screen.getByText(/Check your signal and try again/u)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Bloom & Co" })).toBeTruthy();
    expect(mockGetSupplierShare).toHaveBeenCalledTimes(2);
  });

  it("treats a server failure as unreachable, not as a dead link", async () => {
    mockGetSupplierShare.mockRejectedValue(new ApiError(503, "Service unavailable", "UNAVAILABLE"));
    renderSupplierPortal();

    expect(await screen.findByRole("heading", { name: "Your brief did not load" })).toBeTruthy();
  });
});

describe("the name of the tab, and so of a saved brief", () => {
  // The file the site serves for these links names one venue, whichever venue sent the link.
  beforeEach(() => { document.title = routeDocumentFor("/supplier-share/:token")?.title ?? ""; });
  afterEach(() => { document.title = ""; });

  async function tabReads(title: string): Promise<void> {
    await waitFor(() => { expect(document.title).toBe(title); });
  }

  it.each<[string, Partial<SupplierSafePackView>, string]>([
    ["the usual brief", {}, "Bloom & Co — Trades Hall Glasgow — Saturday 5 December"],
    ["another venue's", { venueName: "Merchant House" }, "Bloom & Co — Merchant House — Saturday 5 December"],
    ["one titled otherwise than its supplier", { title: "Flowers for Saturday" }, "Flowers for Saturday — Trades Hall Glasgow — Saturday 5 December"],
    ["a day by the venue's own clock", { passDetails: details({ eventStartsAt: "2026-12-05T23:30:00.000Z", venueTimeZone: "Europe/Paris" }) }, "Bloom & Co — Trades Hall Glasgow — Sunday 6 December"],
  ])("is the supplier, the venue and the day once the brief is read: %s", async (_brief, overrides, title) => {
    mockGetSupplierShare.mockResolvedValue(fixturePack(overrides));
    renderSupplierPortal();
    await tabReads(title);
  });

  it.each([["null", null], ["empty", ""], ["spaces", "  "]])("leaves out a venue it does not know: %s", async (_venue, venueName) => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({ venueName }));
    renderSupplierPortal();
    await tabReads("Bloom & Co — Saturday 5 December");
  });

  it.each<[string, SupplierSafePackView["passDetails"]]>([
    ["no day yet", details({ eventStartsAt: null })],
    ["a brief without these details", undefined],
  ])("leaves out a day it does not know: %s", async (_day, passDetails) => {
    mockGetSupplierShare.mockResolvedValue(fixturePack({ passDetails }));
    renderSupplierPortal();
    await tabReads("Bloom & Co — Trades Hall Glasgow");
  });

  it.each<[string, () => Promise<SupplierSafePackView>, string]>([
    ["the read held", () => new Promise(() => undefined), "Opening your brief…"],
    ["a 503", () => Promise.reject(new ApiError(503, "Service unavailable", "UNAVAILABLE")), "Your brief did not load"],
    ["a 404", () => Promise.reject(new ApiError(404, "Supplier pack not found", "NOT_FOUND")), "This link no longer opens"],
  ])("names no venue while the brief opens, when it cannot be reached and when the link is closed: %s", async (_state, read, words) => {
    mockGetSupplierShare.mockImplementation(read);
    renderSupplierPortal();
    expect(await screen.findByText(words)).toBeTruthy();
    await tabReads("Your brief");
    expect(document.title).not.toContain("Trades Hall");
  });

  it("drops the supplier's name when the link closes at a reply", async () => {
    mockGetSupplierShare.mockResolvedValue(fixturePack());
    mockAcknowledgeSupplierShare.mockRejectedValue(new ApiError(404, "Supplier pack not found", "NOT_FOUND"));
    renderSupplierPortal();

    const reply = await screen.findByRole("button", { name: "I've read it" });
    await tabReads("Bloom & Co — Trades Hall Glasgow — Saturday 5 December");
    fireEvent.click(reply);
    expect(await screen.findByRole("heading", { level: 1, name: "This link no longer opens" })).toBeTruthy();
    await tabReads("Your brief");
  });

  it("follows the brief when it is read again after a reply", async () => {
    const read = { status: "acknowledged" as const, acknowledgedByName: "Sam", note: null, createdAt: "2026-12-02T10:00:00.000Z" };
    mockGetSupplierShare
      .mockResolvedValueOnce(fixturePack())
      .mockResolvedValueOnce(fixturePack({ status: "acknowledged", acknowledgements: [read], passDetails: details({ eventStartsAt: "2026-12-06T13:00:00.000Z" }) }));
    mockAcknowledgeSupplierShare.mockResolvedValue(fixtureAcknowledgement());
    renderSupplierPortal();

    fireEvent.click(await screen.findByRole("button", { name: "I've read it" }));
    expect(await screen.findByText("You marked this as read on Wed 2 Dec, 10:00, as Sam.")).toBeTruthy();
    // The venue moved the event by a day in between.
    await tabReads("Bloom & Co — Trades Hall Glasgow — Sunday 6 December");
  });
});

describe("how many need what, as the page's style draws it", () => {
  // The rules live in the style sheet alone, which these tests do not load, so they are read here.
  it("never parts a number from its word at a row's end, nor the line at a sheet's foot", async () => {
    const css = (await readFile(resolve("src/pages/SupplierPortalPage.css"), "utf-8")).replace(/\r\n/gu, "\n");
    expect(css).toMatch(/\n\.supplier-pass__needs \{[^}]*flex-wrap: wrap;/u);
    expect(css).toMatch(/\n\.supplier-pass__needs li \{ white-space: nowrap; \}/u);
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toMatch(/\n {2}\.supplier-pass__numbers > li \{ break-inside: avoid; \}/u);
  });
});

describe("SupplierSafePackViewSchema boundary validation", () => {
  it("accepts the portal fixture and rejects malformed supplier-safe payloads", () => {
    expect(SupplierSafePackViewSchema.safeParse(fixturePack()).success).toBe(true);
    expect(SupplierSafePackViewSchema.safeParse(fixturePack({ passDetails: undefined })).success).toBe(true);
    // The page reads neither of these, so it opens once the API stops sending them.
    expect(SupplierSafePackViewSchema.safeParse({ ...fixturePack(), changesSincePreviousHandoff: undefined }).success).toBe(true);
    expect(SupplierSafePackViewSchema.safeParse({ ...fixturePack(), source: undefined }).success).toBe(true);
    expect(SupplierSafePackViewSchema.safeParse({ ...fixturePack(), status: "sent" }).success).toBe(false);
    expect(SupplierSafePackViewSchema.safeParse({ ...fixturePack(), createdBy: "00000000-0000-4000-8000-000000000704" }).success).toBe(false);
    expect(SupplierSafePackViewSchema.safeParse({ ...fixturePack(), passDetails: { ...details(), tokenHash: "a".repeat(64) } }).success).toBe(false);
  });
});

describe("supplier portal route registration", () => {
  it("mounts the token route in the public router", async () => {
    const source = await readFile(resolve("src/router.tsx"), "utf-8");
    expect(source).toContain("SupplierPortalPage");
    expect(source).toContain("path: \"/supplier-share/:token\"");
  });
});
