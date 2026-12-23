import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GUESTS_MAX } from "../../../lib/guest-list/model.js";
import { GuestPaste } from "../GuestPaste.js";

// ---------------------------------------------------------------------------
// Pasting a list: what was found is said in counts before anything is added,
// only names and parties are handed on, and the planner can correct the
// heading and the columns the reader guessed.
// ---------------------------------------------------------------------------

const CANARY = "CANARY-Q7";

type Added = readonly { readonly name: string; readonly party: string }[];

function paste(text: string, roomLeft: number = GUESTS_MAX): { readonly onAdd: ReturnType<typeof vi.fn<(guests: Added) => void>> } {
  const onAdd = vi.fn<(guests: Added) => void>();
  render(<GuestPaste roomLeft={roomLeft} onAdd={onAdd} />);
  fireEvent.change(screen.getByLabelText("Paste the names"), { target: { value: text } });
  return { onAdd };
}

function added(onAdd: ReturnType<typeof vi.fn<(guests: Added) => void>>): Added {
  const call = onAdd.mock.calls[0];
  if (call === undefined) throw new Error("nothing was added");
  return call[0];
}

afterEach(cleanup);

describe("GuestPaste", () => {
  it("says only names and parties are taken, and how many columns are left", () => {
    const { onAdd } = paste([
      "Name\tParty\tEmail\tDiet",
      `Ailsa Fraser\tFraser family\t${CANARY}@example.com\tVegetarian`,
      "Chidi Okafor\tOkafor family\tchidi@example.com\tNone",
    ].join("\n"));
    expect(screen.getByText("2 names found. Only names and parties are taken. 2 other columns are left on your computer.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add 2 guests" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(added(onAdd)).toEqual([
      { name: "Ailsa Fraser", party: "Fraser family" },
      { name: "Chidi Okafor", party: "Okafor family" },
    ]);
    expect(JSON.stringify(onAdd.mock.calls)).not.toContain(CANARY);
  });

  it("says one column is left in the singular", () => {
    paste("Name,Email\nAilsa Fraser,ailsa@example.com");
    expect(screen.getByText("1 name found. Only names and parties are taken. 1 other column is left on your computer.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add 1 guest" })).toBeTruthy();
  });

  it("a plain list of names needs no column choices", () => {
    paste("Ailsa Fraser\nChidi Okafor\n\nMorag Kerr\n");
    expect(screen.getByText("3 names found. Only names and parties are taken.")).toBeTruthy();
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(screen.queryByText(/left out/)).toBeNull();
  });

  it("counts the rows it leaves out, by reason", () => {
    const tooLong = "A".repeat(81);
    paste([tooLong, "Ailsa Fraser", "Chidi Okafor", "Morag Kerr", "Ewan Shaw"].join("\n"), 2);
    expect(screen.getByText("2 names found. Only names and parties are taken.")).toBeTruthy();
    expect(screen.getByText("3 rows were left out: 1 name over 80 characters, 2 beyond the 600 a list can hold.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add 2 guests" })).toBeTruthy();
  });

  it("says a single row left out in the singular", () => {
    paste(["B".repeat(81), "Ailsa Fraser"].join("\n"));
    expect(screen.getByText("1 row was left out: 1 name over 80 characters.")).toBeTruthy();
  });

  it("counts a row with no name in it", () => {
    paste("Name\tParty\nAilsa Fraser\tFraser family\n\tOkafor family");
    expect(screen.getByText("1 row was left out: 1 with no name.")).toBeTruthy();
  });

  it("starts the heading tick-box from the guess, and it can be changed", () => {
    paste("Name\nAilsa Fraser\nChidi Okafor");
    const heading = screen.getByLabelText("The first row is a heading");
    expect(heading).toHaveProperty("checked", true);
    expect(screen.getByText("2 names found. Only names and parties are taken.")).toBeTruthy();
    fireEvent.click(heading);
    expect(heading).toHaveProperty("checked", false);
    expect(screen.getByText("3 names found. Only names and parties are taken.")).toBeTruthy();
  });

  it("shows the guessed columns, and a changed choice changes what is taken", () => {
    const { onAdd } = paste("Surname\tFirst name\tTable\nFraser\tAilsa\t3");
    const name = screen.getByLabelText("Name");
    const second = screen.getByLabelText("Second name");
    const party = screen.getByLabelText("Party");
    expect(name).toHaveProperty("value", "1");
    expect(second).toHaveProperty("value", "0");
    expect(party).toHaveProperty("value", "");
    fireEvent.change(party, { target: { value: "2" } });
    fireEvent.change(second, { target: { value: "" } });
    expect(screen.getByText("1 name found. Only names and parties are taken. 1 other column is left on your computer.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add 1 guest" }));
    expect(added(onAdd)).toEqual([{ name: "Ailsa", party: "3" }]);
  });

  it("keeps the first guest's name in the preview from a browser's translation", () => {
    paste("Fraser, Ailsa\nOkafor, Chidi");
    expect(screen.getByText("The first guest will be added as: Ailsa Fraser").getAttribute("translate")).toBe("no");
  });

  it("adds a list written surname first as whole names with nothing chosen, and shows the first guest before it is added", () => {
    const { onAdd } = paste("Fraser, Ailsa\nOkafor, Chidi\nKerr, Morag");
    expect(screen.getByText("The first guest will be added as: Ailsa Fraser")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add 3 guests" }));
    expect(added(onAdd).map((g) => g.name)).toEqual(["Ailsa Fraser", "Chidi Okafor", "Morag Kerr"]);
  });

  it("keeps today's guess for a spreadsheet's export, and the line shows what it will add", () => {
    const { onAdd } = paste("Fraser,Ailsa\nOkafor,Chidi");
    expect(screen.getByText("The first guest will be added as: Fraser")).toBeTruthy();
    // With one name column there is nothing to put the other way round.
    expect(screen.queryByRole("button", { name: "Put the two names the other way round" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Second name"), { target: { value: "1" } });
    expect(screen.getByText("The first guest will be added as: Fraser Ailsa")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Put the two names the other way round" }));
    expect(screen.getByText("The first guest will be added as: Ailsa Fraser")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add 2 guests" }));
    expect(added(onAdd).map((g) => g.name)).toEqual(["Ailsa Fraser", "Chidi Okafor"]);
  });

  it("follows every change of the selects, the party included when a party column is chosen", () => {
    const { onAdd } = paste("Name\tHousehold\tEmail\nAilsa Fraser\tFraser family\tailsa@example.com\nChidi Okafor\t\tchidi@example.com");
    expect(screen.getByText("The first guest will be added as: Ailsa Fraser, party: Fraser family")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Party"), { target: { value: "" } });
    expect(screen.getByText("The first guest will be added as: Ailsa Fraser")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Party"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add 2 guests" }));
    expect(added(onAdd)[0]).toEqual({ name: "Ailsa Fraser", party: "Fraser family" });
  });

  it("puts the two name columns the other way round in one click, and back in another", () => {
    const { onAdd } = paste("Fraser, Ailsa\nOkafor, Chidi");
    const swap = screen.getByRole("button", { name: "Put the two names the other way round" });
    expect(swap.getAttribute("aria-pressed")).toBe("false");
    expect(swap.classList.contains("gl-button")).toBe(true);
    fireEvent.click(swap);
    expect(swap.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("The first guest will be added as: Fraser Ailsa")).toBeTruthy();
    fireEvent.click(swap);
    expect(screen.getByText("The first guest will be added as: Ailsa Fraser")).toBeTruthy();
    fireEvent.click(swap);
    fireEvent.click(screen.getByRole("button", { name: "Add 2 guests" }));
    expect(added(onAdd).map((g) => g.name)).toEqual(["Fraser Ailsa", "Okafor Chidi"]);
  });

  it("a one-column paste shows no line, no columns and no swap: its journey does not grow", () => {
    const { onAdd } = paste("Ailsa Fraser\nChidi Okafor");
    expect(screen.queryByText(/The first guest will be added as/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Put the two names the other way round" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add 2 guests" }));
    expect(added(onAdd).map((g) => g.name)).toEqual(["Ailsa Fraser", "Chidi Okafor"]);
  });

  it("offers no add while nothing is found, and says so", () => {
    paste("Name\n");
    expect(screen.getByText("No names were found in what was pasted.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
  });

  it("keeps the planner's own heading answer and columns while the pasted text is edited", () => {
    const { onAdd } = paste("Ailsa\tFrasr\tBride's family\nChidi\tOkafor\tCollege");
    fireEvent.change(screen.getByLabelText("Second name"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Party"), { target: { value: "2" } });
    // A spelling is put right in the box, then a guest typed at the end of it.
    fireEvent.change(screen.getByLabelText("Paste the names"), { target: { value: "Ailsa\tFraser\tBride's family\nChidi\tOkafor\tCollege" } });
    fireEvent.change(screen.getByLabelText("Paste the names"), {
      target: { value: "Ailsa\tFraser\tBride's family\nChidi\tOkafor\tCollege\nMorag\tKerr\tCollege" },
    });
    expect(screen.getByLabelText("Second name")).toHaveProperty("value", "1");
    expect(screen.getByLabelText("Party")).toHaveProperty("value", "2");
    fireEvent.click(screen.getByRole("button", { name: "Add 3 guests" }));
    expect(added(onAdd)).toEqual([
      { name: "Ailsa Fraser", party: "Bride's family" },
      { name: "Chidi Okafor", party: "College" },
      { name: "Morag Kerr", party: "College" },
    ]);
  });

  it("keeps the planner's columns when the heading box is ticked or cleared", () => {
    paste("Ailsa\tFraser\nChidi\tOkafor");
    fireEvent.change(screen.getByLabelText("Second name"), { target: { value: "1" } });
    fireEvent.click(screen.getByLabelText("The first row is a heading"));
    expect(screen.getByLabelText("Second name")).toHaveProperty("value", "1");
    expect(screen.getByText("The first guest will be added as: Chidi Okafor")).toBeTruthy();
  });

  it.each([
    ["another sheet is pasted over the first", "Household\tDiet\tGuest\nKerr\tNone\tMorag Kerr"],
    ["a column that was chosen is no longer there", "Ailsa\tFraser\nChidi\tOkafor"],
  ])("reads the columns afresh when %s, and says so", (_, next) => {
    paste("Ailsa\tFraser\tCollege\nChidi\tOkafor\tCollege");
    const reread = /The columns were read again, so your own choices are gone\./;
    fireEvent.change(screen.getByLabelText("Party"), { target: { value: "2" } });
    expect(screen.getByRole("status").textContent).not.toMatch(reread);
    fireEvent.change(screen.getByLabelText("Paste the names"), { target: { value: next } });
    expect(screen.getByLabelText("Party")).not.toHaveProperty("value", "2");
    expect(screen.getByRole("status").textContent).toMatch(reread);
    // The planner answers again: there is nothing left to say.
    fireEvent.change(screen.getByLabelText("Party"), { target: { value: "" } });
    expect(screen.getByRole("status").textContent).not.toMatch(reread);
  });

  it("says nothing about choices the planner never made", () => {
    paste("Ailsa\tFraser\nChidi\tOkafor");
    fireEvent.change(screen.getByLabelText("Paste the names"), { target: { value: "Morag Kerr" } });
    expect(screen.getByRole("status").textContent).toBe("1 name found. Only names and parties are taken.");
  });

  it("says what was found, and what was left out, in a status region that was there before the paste, with no name in it", () => {
    render(<GuestPaste roomLeft={GUESTS_MAX} onAdd={() => undefined} />);
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    expect(region.getAttribute("aria-atomic")).toBe("true");
    fireEvent.change(screen.getByLabelText("Paste the names"), { target: { value: `Name\tParty\n${CANARY} Fraser\tCollege\n${"B".repeat(81)}\tCollege` } });
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toContain("1 name found. Only names and parties are taken.");
    expect(region.textContent).toContain("1 row was left out: 1 name over 80 characters.");
    expect(region.textContent).not.toContain(CANARY);
  });

  it("asks which column holds the names, and offers no Add, when no heading looks like one", () => {
    const { onAdd } = paste("Diet\tEmail\nNut allergy\tada@example.test");
    expect(screen.getByText("None of these columns looks like names. Choose the one that holds them.").closest("[role='status']")).not.toBeNull();
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "");
    expect(screen.queryByRole("button", { name: /^Add/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add 1 guest" }));
    expect(added(onAdd)).toEqual([{ name: "ada@example.test", party: "" }]);
  });

  it("shows a line with a comma in it before it is added as one name, and divides it when the planner says so", () => {
    const { onAdd } = paste("Jo Hall\nAda Bell,Nut allergy");
    const divide = screen.getByLabelText("Commas divide the columns");
    expect(divide).toHaveProperty("checked", false);
    expect(screen.getByText("A line with a comma will be added as one name: Ada Bell,Nut allergy")).toBeTruthy();
    fireEvent.click(divide);
    expect(screen.queryByText(/will be added as one name/)).toBeNull();
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "0");
    fireEvent.click(screen.getByRole("button", { name: "Add 2 guests" }));
    expect(added(onAdd)).toEqual([{ name: "Jo Hall", party: "" }, { name: "Ada Bell", party: "" }]);
  });

  it("asks nothing about commas where every line has the same number of them, or none", () => {
    paste("Name,Diet\nAda Bell,None");
    expect(screen.queryByLabelText("Commas divide the columns")).toBeNull();
  });

  it("says when a line has more commas than the heading, and shows that line as it will be added", () => {
    const { onAdd } = paste("Name,Party\nAda Bell,Choir\nSmith, Ian,The Smiths");
    expect(screen.getByRole("status").textContent).toContain(
      "1 line has more commas than the heading, so its name or party may be wrong. If a comma is inside a name, write that name without it in the box above.",
    );
    const shown = screen.getByText("A line with more commas than the heading will be added as: Smith, party: Ian");
    expect(shown.getAttribute("translate")).toBe("no");
    expect(screen.getByRole("status").textContent).not.toContain("Smith");

    fireEvent.change(screen.getByLabelText("Paste the names"), { target: { value: "Name,Party\nAda Bell,Choir\nIan Smith,The Smiths" } });
    expect(screen.queryByText(/more commas than the heading/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add 2 guests" }));
    expect(added(onAdd)).toEqual([{ name: "Ada Bell", party: "Choir" }, { name: "Ian Smith", party: "The Smiths" }]);
  });

  it("counts the lines with more commas than the heading, and shows the first of them that will be added", () => {
    paste("Name,Diet\nAda Bell,None\n, Smith,None\nKerr, Morag,None\nHall, Jo,None");
    expect(screen.getByRole("status").textContent).toContain("3 lines have more commas than the heading, so their names or parties may be wrong.");
    expect(screen.getByRole("status").textContent).toContain("1 row was left out: 1 with no name.");
    expect(screen.getByText("A line with more commas than the heading will be added as: Kerr")).toBeTruthy();
  });

  it("says that the first line was read as the heading, and shows it as it was pasted, until the planner says that it is a guest", () => {
    // "Email" heads a column; here it is how each of them was asked.
    const { onAdd } = paste("Ailsa Fraser\tEmail\nIan Smith\tPhone\nMorag Kerr\tEmail");
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("The first line was read as the heading, so it is not added.");
    // The line holds a name: it stands beside the tick that changes it, never in what is read out.
    expect(status.textContent).not.toContain("Ailsa");
    const line = screen.getByText(/^The first line, as it was pasted:/);
    expect(line.textContent).toBe("The first line, as it was pasted: Ailsa Fraser\tEmail");
    expect(line.getAttribute("translate")).toBe("no");
    const tick = screen.getByLabelText("The first row is a heading");
    expect(tick.getAttribute("aria-describedby")).toBe(line.id);

    fireEvent.click(tick);
    expect(screen.queryByText(/was read as the heading/)).toBeNull();
    expect(screen.queryByText(/as it was pasted/)).toBeNull();
    expect(tick.hasAttribute("aria-describedby")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Add 3 guests" }));
    expect(added(onAdd).map((guest) => guest.name)).toEqual(["Ailsa Fraser", "Ian Smith", "Morag Kerr"]);
  });

  it("does not say that it read a heading where there is none, or where the planner said so", () => {
    paste("Ailsa Fraser\tMeal\nIan Smith\tEvening");
    expect(screen.queryByText(/was read as the heading/)).toBeNull();
    fireEvent.click(screen.getByLabelText("The first row is a heading"));
    expect(screen.getByRole("button", { name: "Add 1 guest" })).toBeTruthy();
    expect(screen.queryByText(/was read as the heading/)).toBeNull();
  });

  it("cuts a very long heading, and marks the cut", () => {
    paste(`Name\t${"Question ".repeat(60)}\nAilsa Fraser\tYes`);
    const line = screen.getByText(/^The first line, as it was pasted:/).textContent ?? "";
    expect(line.startsWith("The first line, as it was pasted: Name\tQuestion Question")).toBe(true);
    expect(line.endsWith("…")).toBe(true);
    expect(line.length).toBeLessThan(260);
  });

  it("can be closed when the list already has guests", () => {
    const onClose = vi.fn<() => void>();
    render(<GuestPaste roomLeft={10} onAdd={() => undefined} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reads nothing from the clipboard by script", async () => {
    const source = await readFile(resolve("src/components/guest-list/GuestPaste.tsx"), "utf8");
    expect(source).not.toMatch(/navigator\.clipboard|clipboardData|readText\(|onPaste/);
  });
});
