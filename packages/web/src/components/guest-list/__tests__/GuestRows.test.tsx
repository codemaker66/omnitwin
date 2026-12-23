import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyGuestList, type Guest, type GuestList } from "../../../lib/guest-list/model.js";
import { tablePlanAZ } from "../../../lib/guest-list/paper.js";
import { GuestRows, type Editing, type GuestRowsProps } from "../GuestRows.js";

// ---------------------------------------------------------------------------
// The ledger by guest, A to Z under their letters: it groups its letters
// exactly as the table plan does, one section a letter.
// ---------------------------------------------------------------------------

const PLAN_ID = "3f2b8c1e-9d4a-4b6f-8a1c-2e7d5f0a9b34";
const TABLE_ID = "00000000-0000-4000-8000-000000000001";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

/** Each name seated at table 1, in the order given. */
function seatedList(names: readonly string[]): GuestList {
  const guests: Guest[] = names.map((name, at) => ({ id: uuid(1000 + at), name, party: "", tableId: TABLE_ID, seat: at + 1 }));
  return {
    ...emptyGuestList(PLAN_ID, "2026-11-13T10:00:00.000Z"),
    tables: [{ id: TABLE_ID, number: 1, name: "", seats: 24 }],
    guests,
  };
}

/** Each letter section the rows drew, in order, with the names under it as shown. */
function sectionsShown(container: HTMLElement): readonly (readonly [string, readonly string[]])[] {
  return [...container.querySelectorAll("section.gl-letter")].map((section) => {
    const letter = section.querySelector("h3.gl-group")?.firstChild?.textContent ?? "";
    const names = [...section.querySelectorAll(".gl-guest__name")].map((name) => name.textContent ?? "");
    return [letter, names] as const;
  });
}

/** The rows with what is typed held above them, as the page holds it. */
function Rows(props: Omit<GuestRowsProps, "edits" | "onEdits">): ReactElement {
  const [edits, setEdits] = useState<readonly Editing[]>([]);
  return <GuestRows {...props} edits={edits} onEdits={setEdits} />;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("GuestRows", () => {
  it("keeps every row's name from a browser's translation, with one translate=\"no\" round them all", () => {
    const list = seatedList(["Ada Lamb", "Per Olsen"]);
    const { container } = render(
      <Rows list={list} filter="all" moving={null} onChoose={() => undefined} onChange={() => undefined} onFocusHead={() => undefined} />,
    );
    const regions = container.querySelectorAll("[translate='no']");
    expect(regions).toHaveLength(1);
    const names = [...container.querySelectorAll(".gl-guest__name")];
    expect(names).toHaveLength(2);
    for (const name of names) expect(name.closest("[translate='no']")).toBe(regions[0]);
  });

  it("gives each letter one section, the same sections in the same order as the table plan, with no duplicate key", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const list = seatedList(["Ada Lamb", "Mary Łoś", "Ada Lowe", "Per Olsen", "Kari Øvergaard", "Ola Owen"]);

    const { container } = render(
      <Rows list={list} filter="all" moving={null} onChoose={() => undefined} onChange={() => undefined} onFocusHead={() => undefined} />,
    );

    // Soft, so a failure reports each of the three at once.
    const shown = sectionsShown(container);
    const letters = shown.map(([letter]) => letter);
    expect.soft(letters, "one section a letter").toEqual([...new Set(letters)]);
    expect.soft(shown, "the table plan's sections").toEqual(tablePlanAZ(list).groups.map((group) => [group.letter, group.entries.map((entry) => entry.label)]));
    const duplicateKeys = errors.mock.calls.filter((call) => call.map(String).join(" ").includes("same key"));
    expect.soft(duplicateKeys, "React's duplicate-key warnings").toEqual([]);
    expect(letters).toEqual(["L", "Ł", "O", "Ø"]);
  });

  it("moves the keyboard to Add photo when Remove photo goes with the portrait", () => {
    const seated = seatedList(["Ada Lamb"]);
    const list: GuestList = { ...seated, guests: seated.guests.map((guest) => ({ ...guest, photoId: uuid(501) })) };
    const onRemovePhoto = vi.fn<(guestId: string) => Promise<void>>().mockResolvedValue(undefined);
    const rows = (photoUrls: ReadonlyMap<string, string>) => (
      <GuestRows
        list={list}
        filter="all"
        moving={null}
        onChoose={() => undefined}
        onChange={() => undefined}
        photoUrls={photoUrls}
        onAttachPhoto={() => Promise.resolve({ ok: true, photoId: uuid(502), kept: true })}
        onRemovePhoto={onRemovePhoto}
        onFocusHead={() => undefined}
      />
    );
    const { rerender } = render(rows(new Map([[uuid(501), "blob:local-portrait-501"]])));
    fireEvent.click(screen.getByRole("button", { name: "Edit Ada Lamb" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    expect(onRemovePhoto).toHaveBeenCalledWith(uuid(1000));
    rerender(rows(new Map()));
    expect(screen.queryByRole("button", { name: "Remove photo" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add photo" }));
  });
});

// ---------------------------------------------------------------------------
// A guest being edited while the list changes under the form: another tab's
// change is taken up as this one is looked at again, and Undo can do the same.
// ---------------------------------------------------------------------------

describe("GuestRows: a guest edited while the list changes", () => {
  /** The rows over a list that changes from outside, as a take-up changes it. */
  function live(names: readonly string[], filter: "all" | "to-seat" = "all"): { readonly now: () => GuestList; readonly change: (next: (list: GuestList) => GuestList) => void } {
    const held: { list: GuestList; set: (next: (list: GuestList) => GuestList) => void } = { list: seatedList(names), set: () => undefined };
    function Held(): ReactElement {
      const [list, setList] = useState(held.list);
      held.list = list;
      held.set = setList;
      return (
        <Rows list={list} filter={filter} moving={null} onChoose={() => undefined} onChange={setList} onFocusHead={() => undefined} />
      );
    }
    render(<Held />);
    return { now: () => held.list, change: (next) => { act(() => { held.set(next); }); } };
  }

  const renamed = (name: string, party?: string) => (list: GuestList): GuestList => ({
    ...list,
    guests: list.guests.map((guest, at) => (at === 0 ? { ...guest, name, party: party ?? guest.party } : guest)),
  });
  const form = (): HTMLElement => screen.getByRole("form", { name: "Edit a guest" });
  const type = (label: "Name" | "Party", value: string): void => { fireEvent.change(within(form()).getByLabelText(label), { target: { value } }); };
  const press = (name: string): void => { fireEvent.click(within(form()).getByRole("button", { name })); };

  it("starts in the Name field", () => {
    live(["Sam Kerr"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    expect(document.activeElement).toBe(within(form()).getByLabelText("Name"));
  });

  it("saves only what the planner typed: a name put right elsewhere meanwhile is kept", () => {
    const { now, change } = live(["Sam Kerr"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Party", "College");
    change(renamed("Samuel Kerr"));
    expect(within(form()).getByLabelText("Name")).toHaveProperty("value", "Samuel Kerr");
    press("Save");
    expect(now().guests[0]).toMatchObject({ name: "Samuel Kerr", party: "College" });
    expect(screen.queryByRole("form", { name: "Edit a guest" })).toBeNull();
  });

  it("when both changed the name, saves neither until the planner has seen both and chosen", () => {
    const { now, change } = live(["Sam Kerr"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Name", "Sammy Kerr");
    type("Party", "College");
    change(renamed("Samuel Kerr"));
    press("Save");
    expect(now().guests[0]).toMatchObject({ name: "Samuel Kerr", party: "" });
    expect(within(form()).getByRole("alert").textContent).toBe("This guest was changed while you were typing, so nothing was saved. Choose which to keep.");
    expect(within(form()).getByText("Samuel Kerr")).toBeTruthy();
    expect(within(form()).getByLabelText("Name")).toHaveProperty("value", "Sammy Kerr");
    // Save pressed twice in a row is not an answer.
    press("Save");
    expect(now().guests[0]).toMatchObject({ name: "Samuel Kerr", party: "" });
    press("Save what I typed");
    expect(now().guests[0]).toMatchObject({ name: "Sammy Kerr", party: "College" });
  });

  it("keeps the saved name when that is chosen, and still saves the party, which nobody else had changed", () => {
    const { now, change } = live(["Sam Kerr"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Name", "Sammy Kerr");
    type("Party", "College");
    change(renamed("Samuel Kerr"));
    press("Save");
    press("Keep what is on the list");
    expect(now().guests[0]).toMatchObject({ name: "Samuel Kerr", party: "College" });
  });

  it("asks again when the saved name changes once more before the answer", () => {
    const { now, change } = live(["Sam Kerr"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Name", "Sammy Kerr");
    change(renamed("Samuel Kerr"));
    press("Save");
    change(renamed("Samantha Kerr"));
    press("Save what I typed");
    expect(now().guests[0]?.name).toBe("Samantha Kerr");
    expect(within(form()).getByText("Samantha Kerr")).toBeTruthy();
    press("Save what I typed");
    expect(now().guests[0]?.name).toBe("Sammy Kerr");
  });

  it("says so in words when the party on the list is now empty", () => {
    const { change } = live(["Sam Kerr"]);
    change(renamed("Sam Kerr", "Choir"));
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Party", "College");
    change(renamed("Sam Kerr", ""));
    press("Save");
    expect(within(form()).getByText("no party")).toBeTruthy();
  });

  it("does not ask when both made the same change", () => {
    const { now, change } = live(["Sam Kerr"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Name", "Samuel Kerr");
    change(renamed("Samuel Kerr"));
    press("Save");
    expect(now().guests[0]?.name).toBe("Samuel Kerr");
    expect(screen.queryByRole("form", { name: "Edit a guest" })).toBeNull();
  });

  it("keeps what is being typed when the guest moves to another letter", () => {
    const { now, change } = live(["Sam Kerr", "Ada Lamb"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Party", "College");
    change(renamed("Sam Murray"));
    expect(within(form()).getByLabelText("Party")).toHaveProperty("value", "College");
    press("Save");
    expect(now().guests[0]).toMatchObject({ name: "Sam Murray", party: "College" });
  });

  it("keeps the form open when the guest is given a seat elsewhere and the rows show only those to seat", () => {
    const { change } = live(["Sam Kerr"], "to-seat");
    change((list) => ({ ...list, guests: list.guests.map((guest) => ({ ...guest, tableId: null, seat: null })) }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Party", "College");
    change((list) => ({ ...list, guests: list.guests.map((guest) => ({ ...guest, tableId: TABLE_ID, seat: 1 })) }));
    expect(within(form()).getByLabelText("Party")).toHaveProperty("value", "College");
  });

  it("says that the guest has gone, with what was typed, and takes the form up again if the guest comes back", () => {
    const { change } = live(["Sam Kerr"]);
    const before = seatedList(["Sam Kerr"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Name", "Samuel Kerr");
    change((list) => ({ ...list, guests: [] }));
    expect(screen.getByRole("status").textContent).toBe("The guest you were editing is no longer on this list, so what you typed was not saved.");
    expect(screen.getByText("Samuel Kerr")).toBeTruthy();
    change(() => before);
    expect(within(form()).getByLabelText("Name")).toHaveProperty("value", "Samuel Kerr");
  });

  it("keeps the words typed for one guest when Edit is pressed on another, and saves each under its own guest", () => {
    const { now } = live(["Sam Kerr", "Ada Lamb"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    type("Party", "College");
    fireEvent.click(screen.getByRole("button", { name: "Edit Ada Lamb" }));
    const [sam, ada] = screen.getAllByRole("form", { name: "Edit a guest" });
    if (sam === undefined || ada === undefined) throw new Error("both forms are open");
    expect(within(sam).getByLabelText("Party")).toHaveProperty("value", "College");
    // The keyboard is in the form just opened, not in the one that stayed.
    expect(document.activeElement).toBe(within(ada).getByLabelText("Name"));
    fireEvent.change(within(ada).getByLabelText("Name"), { target: { value: "Ada Lambert" } });
    fireEvent.click(within(sam).getByRole("button", { name: "Save" }));
    expect(now().guests.map((guest) => [guest.name, guest.party])).toEqual([["Sam Kerr", "College"], ["Ada Lamb", ""]]);
    expect(within(form()).getByLabelText("Name")).toHaveProperty("value", "Ada Lambert");
    press("Save");
    expect(now().guests.map((guest) => [guest.name, guest.party])).toEqual([["Sam Kerr", "College"], ["Ada Lambert", ""]]);
  });

  it("closes a form nothing was typed in when Edit is pressed on another guest", () => {
    live(["Sam Kerr", "Ada Lamb"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Ada Lamb" }));
    expect(within(form()).getByLabelText("Name")).toHaveProperty("value", "Ada Lamb");
  });

  it("says nothing when a guest goes while nothing had been typed", () => {
    const { change } = live(["Sam Kerr"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Sam Kerr" }));
    change((list) => ({ ...list, guests: [] }));
    expect(screen.getByRole("status").textContent).toBe("");
  });
});
