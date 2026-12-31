import { createRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientFile, ClientFileEntry, LiveClientFile } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { ClientPanel } from "../ClientPanel.js";
import type { ClientRef } from "../clients-desk-format.js";

// ---------------------------------------------------------------------------
// One client's file: it says what the read knows and no more. Not whole, not
// read, not this role's, gone, joined to someone else, and an answer that
// comes too late, each said where the reader is looking.
// ---------------------------------------------------------------------------

const AILSA: ClientRef = { kind: "contact", id: "00000000-0000-4000-8000-00000000c001" };
const MORAG: ClientRef = { kind: "contact", id: "00000000-0000-4000-8000-00000000c002" };
const EVENT = "00000000-0000-4000-8000-00000000c003";
/** 11:00 in Glasgow on Tuesday 22 December 2026. */
const NOW = Date.parse("2026-12-22T11:00:00.000Z");

const mocks = vi.hoisted(() => ({ getClientFile: vi.fn<(ref: ClientRef) => Promise<ClientFile>>() }));
// The calls and notes on what is open are proven by themselves (dashboard/notes): here, only what they are of.
vi.mock("../../notes/NotesOn.js", () => ({
  NotesOn: ({ venueId, thing }: { readonly venueId: string; readonly thing: { readonly kind: string; readonly id: string } }) =>
    <p data-testid="notes-on">{`${venueId} ${thing.kind} ${thing.id}`}</p>,
}));
vi.mock("../../../../api/clients.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/clients.js")>(),
  getClientFile: mocks.getClientFile,
}));

function live(name: string, overrides: Partial<Omit<LiveClientFile, "person">> & { readonly person?: Partial<LiveClientFile["person"]> } = {}): LiveClientFile {
  const { person, ...rest } = overrides;
  return {
    status: "live", complete: true, entries: [], layouts: [], enquiriesElsewhere: 0, ...rest,
    person: { name, emails: [], phones: [], records: [], organisation: null, role: null, ...person },
  };
}

function booking(id: string, startsAt: string, title: string): ClientFileEntry {
  return { kind: "booking", id, at: "2026-10-01T09:00:00.000Z", summary: "", route: `/bookings/${id}`, facts: { title, state: "ink", type: "ink", startsAt, room: "Grand Hall" } };
}

const handlers = { onClose: vi.fn(), onViewEnquiry: vi.fn(), onOpenDeal: vi.fn(), onOpenProposal: vi.fn() };

function panel(client: ClientRef, commercial = true, nowMs = NOW) {
  return (
    <MemoryRouter>
      <ClientPanel client={client} layout="wide" headingRef={createRef<HTMLHeadingElement>()}
        canSeeCommercial={commercial} nowMs={nowMs} {...handlers} />
    </MemoryRouter>
  );
}

function signIn(role: string): void {
  useAuthStore.getState().setUser({ id: "u", email: "u@example.test", name: "Catherine Tait", role, platformRole: "none", venueId: "venue-1" });
}

beforeEach(() => { signIn("staff"); });
afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
  mocks.getClientFile.mockReset();
  vi.clearAllMocks();
});

const heading = (name: string) => screen.findByRole("heading", { level: 2, name });

describe("a client's file", () => {
  it("says who they are and every way to reach them, what is still to come, then their history by year", async () => {
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", {
      person: {
        emails: ["ailsa@example.test", "ailsa@work.example.test"], phones: ["0141 555 0100", "+44 7700 900123"],
        records: [{ kind: "contact", id: "1" }, { kind: "user", id: "2" }, { kind: "lead", id: "3" }], organisation: "Henderson Family", role: "Bride",
      },
      entries: [
        { kind: "enquiry", id: "asked", at: "2025-11-02T09:00:00.000Z", summary: "", route: "/enquiries/asked", facts: { state: "approved", type: "wedding" } },
        booking("wedding", "2027-06-05T14:00:00.000Z", "Henderson wedding"),
        booking("lunch", "2026-02-07T12:00:00.000Z", "Family lunch"),
      ],
      layouts: [{ id: "plan-1", name: "Top table", room: "Grand Hall", pieces: 41 }],
    }));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    for (const reach of ["ailsa@example.test", "ailsa@work.example.test", "0141 555 0100", "+44 7700 900123"]) {
      expect(screen.getByRole("link", { name: reach })).toBeDefined();
    }
    expect(screen.getByRole("link", { name: "+44 7700 900123" }).getAttribute("href")).toBe("tel:+447700900123");
    expect(screen.getByText("On record in the People Book, with a Venviewer account and as a guest who enquired. This page joins them.")).toBeDefined();

    expect(screen.getAllByRole("heading", { level: 3 }).map((each) => each.textContent)).toEqual(["Still to come", "History", "Layouts"]);
    const lines = [...document.querySelectorAll(".cl-line__title")].map((each) => each.textContent);
    expect(lines).toEqual(["Henderson wedding", "Family lunch", "Wedding, no date given"]);
    expect(screen.getAllByRole("heading", { level: 4 }).map((each) => each.textContent)).toEqual(["2026", "2025"]);
    expect(screen.getByRole("link", { name: /^Booking, Henderson wedding/u }).getAttribute("href")).toBe("/diary?date=2027-06-05&goto=2027-06-05");
    fireEvent.click(screen.getByRole("button", { name: /^Enquiry, Wedding/u }));
    expect(handlers.onViewEnquiry).toHaveBeenCalledWith("asked");
    expect(screen.getByRole("link", { name: /^Top table/u }).getAttribute("href")).toBe("/plan/plan-1");
  });

  it("lists their calls and notes whole, in a place of their own, and tells none of them twice", async () => {
    const entries: ClientFileEntry[] = [
      { kind: "deal", id: "deal", at: "2026-10-01T09:00:00.000Z", summary: "", route: "/opportunities/deal", facts: { title: "Henderson wedding" } },
      { kind: "deal-note", id: "rang", at: "2026-10-02T09:00:00.000Z", summary: "", route: "/opportunities/deal", facts: { type: "call", text: "Rang about the menu" } },
    ];
    const file = live("Ailsa Henderson", { person: { records: [{ kind: "user", id: "2" }, { kind: "contact", id: "1" }] }, entries });
    mocks.getClientFile.mockResolvedValue(file);
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.getByTestId("notes-on").textContent).toBe("venue-1 contact 1");
    expect(screen.queryByText("Rang about the menu")).toBeNull();
    cleanup();

    // Somebody whose role may not read those notes keeps the line the file has for them, and is shown no list.
    signIn("hallkeeper");
    render(panel(AILSA, false));
    await heading("Ailsa Henderson");
    expect(screen.queryByTestId("notes-on")).toBeNull();
    expect(screen.getByText(/Rang about the menu/u)).toBeDefined();
    cleanup();

    // A guest who only enquired has no record a note could be on.
    signIn("staff");
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", { person: { records: [{ kind: "lead", id: "3" }] }, entries }));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.queryByTestId("notes-on")).toBeNull();
  });

  it("says plainly that nothing is recorded yet, and that there is no way to reach them", async () => {
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson"));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.getByText("Nothing is recorded with them yet: no enquiry, no booking.")).toBeDefined();
    expect(screen.getByText("No email address or phone number is recorded.")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Still to come" })).toBeNull();
  });

  it("never says that somebody who enquired has not, and says where their enquiries are", async () => {
    const guest = { records: [{ kind: "lead", id: "3" }] };
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", { enquiriesElsewhere: 2, person: guest }));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    const says = "2 enquiries from the same account or email address are not on this page. They are on the Enquiries desk, and in the file of anyone they are filed under.";
    expect(screen.getAllByText(says)).toHaveLength(1);
    expect(screen.getByText(says).closest("section")?.querySelector("h3")?.textContent).toBe("History");
    for (const untrue of [/Nothing is recorded/u, /no enquiry/u, /Not recorded/u, /None yet/u, /^0$/u]) expect(screen.queryByText(untrue), String(untrue)).toBeNull();
    expect(document.querySelector(".cl-facts")).toBeNull();
    cleanup();

    // With a history of its own to show, it is said above the history, where a file that is not whole says so.
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", {
      enquiriesElsewhere: 2, person: guest,
      entries: [{ kind: "enquiry", id: "asked", at: "2025-11-02T09:00:00.000Z", summary: "", route: "/enquiries/asked", facts: { state: "approved", type: "wedding" } }],
    }));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.getByRole("note").textContent).toBe(says);
    expect(screen.getAllByText(says)).toHaveLength(1);
    expect(screen.getByText("with the venue since at least")).toBeDefined();
  });

  it("dials each number they gave, however it was typed", async () => {
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", {
      person: { phones: ["+44 (0)7700 900123", "0141 496 0142 ext 12", "07700 900456 / 0141 496 0143"] },
    }));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    const numbers = [...document.querySelectorAll(".cl-reach a")].map((link) => [link.textContent, link.getAttribute("href")]);
    expect(numbers).toEqual([
      ["+44 (0)7700 900123", "tel:+447700900123"],
      ["0141 496 0142 ext 12", "tel:01414960142"],
      ["07700 900456 / 0141 496 0143", "tel:07700900456"],
    ]);
  });

  it("reads each day on the venue's clock whatever the reader's own", async () => {
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", { entries: [booking("late", "2027-06-11T23:30:00.000Z", "Get-out")] }));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.getByText("Sat 12 Jun 2027, 00:30")).toBeDefined();
  });

  it("moves a booking into the history once it is over, on a page left open", async () => {
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", {
      entries: [{ ...booking("tonight", "2026-12-22T18:00:00.000Z", "Carol supper"), facts: { title: "Carol supper", state: "ink", type: "ink", startsAt: "2026-12-22T18:00:00.000Z", endsAt: "2026-12-22T22:00:00.000Z" } }],
    }));
    const shown = render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.getByRole("heading", { level: 3, name: "Still to come" })).toBeDefined();
    shown.rerender(panel(AILSA, true, Date.parse("2026-12-22T22:01:00.000Z")));
    expect(screen.queryByRole("heading", { level: 3, name: "Still to come" })).toBeNull();
    expect(screen.getByText("Carol supper")).toBeDefined();
    expect(mocks.getClientFile).toHaveBeenCalledTimes(1);
  });

  it("offers a line only where the reader's role opens it, and says what the role is not shown", async () => {
    signIn("sales");
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", {
      entries: [{ kind: "event", id: EVENT, at: "2026-10-01T09:00:00.000Z", summary: "", route: `/events/${EVENT}`, facts: { title: "Wedding", state: "draft", startsAt: "2027-06-05T14:00:00.000Z" } }],
      layouts: [{ id: "plan-1", name: "Top table", room: "Grand Hall", pieces: 1 }],
    }));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.queryByRole("link", { name: /Wedding/u })).toBeNull();
    expect(screen.getByText("Wedding").closest("a, button")).toBeNull();
    expect(screen.getByText("Top table").closest("a, button")).toBeNull();
    expect(screen.getByText("Your role is not shown events, requests and conversations, so there may be more on record.")).toBeDefined();
    cleanup();

    signIn("staff");
    render(panel(AILSA));
    expect((await screen.findByRole("link", { name: /^Event, Wedding/u })).getAttribute("href")).toBe(`/ops/events/${EVENT}`);
    expect(screen.getByRole("link", { name: /^Top table/u }).getAttribute("href")).toBe("/plan/plan-1");
    expect(screen.queryByText(/Your role is not shown/u)).toBeNull();
  });
});

describe("no more than it knows", () => {
  it("says a history is not whole, and what may be missing", async () => {
    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson", { complete: false }));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.getByRole("note").textContent).toBe(
      "This is not the whole history. They have more linked records than one page follows, so other enquiries, and what came of them, may be missing.");
    cleanup();

    mocks.getClientFile.mockResolvedValue(live("Ailsa Henderson"));
    render(panel(AILSA));
    await heading("Ailsa Henderson");
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("says the history could not be read, shows none of it, and reads it when asked again", async () => {
    for (const failure of [new Error("Network"), new ApiError(500, "Down", "INTERNAL"), new ApiError(200, "Shape", "RESPONSE_VALIDATION_ERROR")]) {
      mocks.getClientFile.mockRejectedValueOnce(failure).mockResolvedValueOnce(live("Ailsa Henderson"));
      render(panel(AILSA));
      await heading("Could not open");
      expect(screen.getByRole("alert").textContent).toBe("This client’s history could not be read, so nothing of it is shown.");
      expect(screen.queryByRole("heading", { name: "History" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await heading("Ailsa Henderson");
      expect(screen.queryByRole("alert")).toBeNull();
      cleanup();
    }
  });

  it("says who can open a person this role may not, and offers nothing that would be refused again", async () => {
    signIn("hallkeeper");
    mocks.getClientFile.mockRejectedValue(new ApiError(403, "Insufficient permissions", "FORBIDDEN"));
    render(panel(AILSA, false));
    const opened = (await heading("Not open to your role")).closest("section");
    if (opened === null) throw new Error("No panel");
    expect(within(opened).getByText(
      "This person is in the People Book, which your role does not open. Someone in one of these roles can open it: venue administrator, venue manager, events staff or sales.",
    )).toBeDefined();
    expect(within(opened).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual(["Close client"]);
    expect(within(opened).queryAllByRole("link")).toEqual([]);
  });

  it("says a client is gone, and offers no second try that could not find them either", async () => {
    mocks.getClientFile.mockRejectedValue(new ApiError(404, "Client not found", "NOT_FOUND"));
    render(panel(AILSA));
    await heading("Not found");
    expect(screen.getByText("This client is not on this venue’s record, or has been removed.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says the sign-in has expired, and that the person is on record at more than one venue", async () => {
    mocks.getClientFile.mockRejectedValueOnce(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    render(panel(AILSA));
    await heading("Your sign-in has expired");
    expect(screen.getByRole("alert").textContent).toBe("Sign in again, then open this client. Nothing here has changed.");
    cleanup();
    mocks.getClientFile.mockRejectedValueOnce(new ApiError(400, "Name the venue whose record to read", "VENUE_REQUIRED"));
    render(panel(AILSA));
    await heading("On record at more than one venue");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("opens the file a merged person went to, and says so", async () => {
    mocks.getClientFile
      .mockResolvedValueOnce({ status: "merged", mergedInto: { id: MORAG.id, name: "Morag Henderson" }, mergeId: "m", mergedAt: "2026-07-11T23:30:00.000Z" })
      .mockResolvedValueOnce(live("Morag Henderson"));
    render(panel(AILSA));
    await heading("Morag Henderson");
    expect(mocks.getClientFile.mock.calls.map(([ref]) => ref)).toEqual([AILSA, MORAG]);
    expect(screen.getByRole("status").textContent).toBe("The person you opened was joined to Morag Henderson on 12 Jul 2026. This is their file.");
  });

  it("stops at a loop of merges and says the client could not be opened", async () => {
    mocks.getClientFile.mockImplementation((ref) => Promise.resolve({
      status: "merged", mergedInto: { id: ref.id === AILSA.id ? MORAG.id : AILSA.id, name: "Morag Henderson" }, mergeId: "m", mergedAt: "2026-07-11T09:00:00.000Z",
    }));
    render(panel(AILSA));
    await heading("Could not open");
    expect(mocks.getClientFile.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it("never puts one client's late answer, or late failure, on another's page", async () => {
    for (const late of ["answer", "failure"] as const) {
      let settle: () => void = () => undefined;
      mocks.getClientFile.mockImplementation((ref) => ref.id === MORAG.id ? Promise.resolve(live("Morag Henderson"))
        : new Promise<ClientFile>((resolve, reject) => {
          settle = () => { if (late === "answer") resolve(live("Ailsa Henderson")); else reject(new ApiError(404, "Client not found", "NOT_FOUND")); };
        }));
      const shown = render(panel(AILSA));
      expect(screen.getByText("Opening client…")).toBeDefined();
      shown.rerender(panel(MORAG));
      await heading("Morag Henderson");
      await act(async () => { settle(); await Promise.resolve(); });
      await waitFor(() => { expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Morag Henderson"); });
      expect(screen.queryByText("Ailsa Henderson")).toBeNull();
      cleanup();
    }
  });
});
