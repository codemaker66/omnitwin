import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SHEET_LINE_REFUSALS, TICK_NOTE_CHANGED_SINCE, type OtherPlanChanges } from "@omnitwin/types";
import { unsentWordsNamed } from "../../lib/unsent-words.js";
import { listPendingProgress } from "../../lib/progress-sync-queue.js";
import {
  CLOCK, EVENT, STILL_HERE, ago, asksBeforeReload, changeButton, clearTheHall, field, lookElsewhere, lost, mark, openHall, openSheet, paper, press, row, said, tap, typed, waits,
} from "../../test/changed-sheet.js";
import { ELAINE, GRAHAM, signIn } from "../../test/floor-people.js";
import { LECTERN, TABLE } from "../../test/sheet-hall.js";

// ---------------------------------------------------------------------------
// One line of the approved sheet, changed on its page: three presses and one
// typed field, what the page says while it goes and where it goes wrong, and
// what the floor reads of it afterwards. What becomes of a press whose answer
// was lost is in HallkeeperPage.change-line-doubt.test.tsx.
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
// Asked by the page once the sheet is there, which no case here waits for: it would still be on its way when a short one is over.
vi.mock("../../components/hallkeeper/useSheetReviewStatus.js", () => ({ useSheetReviewStatus: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

beforeEach(() => { signIn(ELAINE); });
afterEach(clearTheHall);

/** What the page brings into sight: `shown` by a glide; `held` at once, with the number that the line had then. */
function sightings(): { readonly shown: string[]; readonly held: string[] } {
  const shown: string[] = [];
  const held: string[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function shows(this: Element, how) {
    const what = `${this.getAttribute("role") ?? this.tagName.toLowerCase()} ${JSON.stringify(how)}`;
    if (typeof how === "object" && how.behavior === "instant") held.push(`${what} ${/×\d+/u.exec(row().textContent ?? "")?.[0] ?? ""}`);
    else shown.push(what);
  });
  return { shown, held };
}

describe("a line changed in three presses", () => {
  it("opens with the number selected, says what the press does, and leaves the line as it reads now with the keyboard on it", async () => {
    const hall = openHall();
    openSheet();
    tap(await changeButton());
    const number = field();
    expect(document.activeElement).toBe(number);
    expect(number.value.slice(number.selectionStart ?? 0, number.selectionEnd ?? 0)).toBe("12");
    // The one field that is asked for: the note and the reason are behind a press of their own.
    expect(within(screen.getByRole("form", { name: "Change Round table, Centre" })).getAllByRole("textbox")).toHaveLength(1);
    fireEvent.change(number, { target: { value: "13" } });
    const button = screen.getByRole("button", { name: "Change to 13" });
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent)
      .toBe("The hallkeepers are asked to look. A copy already printed says that it is out of date only when somebody scans it. Print the sheet again and swap the copies.");
    tap(button);

    await waitFor(() => { expect(row().textContent).toMatch(new RegExp(`Was 12\\. Changed by you, ${CLOCK}\\. The plan shows 12\\.`, "u")); });
    expect(hall.sent.map(({ body }) => body)).toEqual([{ version: 3, forEvent: EVENT, rowKey: TABLE, read: 0, quantity: 13 }]);
    expect(row().textContent).toContain("13");
    expect(screen.queryByRole("form")).toBeNull();
    expect(document.activeElement).toBe(await changeButton());
    expect(screen.getByText("Round table: 13 now. The hallkeepers are asked to look.").getAttribute("role")).toBe("status");
    // It is not kept on the device.
    expect(await listPendingProgress()).toEqual([]);
  });

  it("prints who changed it by name, with the date, and what is still as it was approved", async () => {
    const hall = openHall();
    hall.colleague(TABLE, 13, { by: "Elaine", mine: true, why: "One more table for the band" });
    openSheet();
    await changeButton();
    expect(paper()).toContain("Version 3, with 1 change");
    expect(paper()).toMatch(/Was 12\. Changed by Elaine, \d{1,2} \w{3} \d{2}:\d{2}\. The plan shows 12\./u);
    expect(paper()).toContain("Reason: One more table for the band.");
    expect(paper()).not.toContain("by you");
    expect(paper()).toContain("as approved");
  });

  it("sends one change however often it is pressed while it goes, and holds what was typed meanwhile", async () => {
    const hall = openHall();
    let answer: () => void = () => undefined;
    hall.onPress = (_sent, own) => new Promise((resolve) => { answer = () => { resolve(own()); }; });
    openSheet();
    await typed("13");
    // A double press: the second comes before the page has drawn that the first is on its way.
    const button = screen.getByRole("button", { name: "Change to 13" });
    act(() => { tap(button); button.click(); });
    const going = await screen.findByRole("button", { name: "Changing the line…" });
    tap(going);
    fireEvent.keyDown(field(), { key: "Escape" });
    press("Cancel");
    expect(field().readOnly).toBe(true);
    await waitFor(() => { expect(hall.sent).toHaveLength(1); });
    act(() => { answer(); });
    await waitFor(() => { expect(screen.queryByRole("form")).toBeNull(); });
    expect(hall.sent).toHaveLength(1);
    expect(hall.made).toHaveLength(1);
  });

  it("sends the note and the reason only where they were asked for and written", async () => {
    const hall = openHall();
    openSheet();
    tap(await changeButton());
    press("Change the note, or say why");
    const note = screen.getByRole("textbox", { name: "Note on this line" });
    expect(document.activeElement).toBe(note);
    expect(note).toHaveProperty("value", "Near the stage");
    // The number is as it was: the button says what the press would do.
    fireEvent.change(note, { target: { value: "Away from the stage" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Why (optional)" }), { target: { value: "The band is louder than it was" } });
    press("Change the note");
    await waitFor(() => { expect(hall.sent[0]?.body).toEqual({ version: 3, forEvent: EVENT, rowKey: TABLE, read: 0, quantity: 12, note: "Away from the stage", why: "The band is louder than it was" }); });
    await waitFor(() => { expect(row().textContent).toMatch(new RegExp(`Note changed by you, ${CLOCK}\\.`, "u")); });
  });

  it("says what is wrong with a number beside the field, and sends nothing", async () => {
    const hall = openHall();
    openSheet();
    for (const [wrong, words] of [["", "Write a whole number, from 0 to 9,999."], ["12.5", "Write a whole number, from 0 to 9,999."], ["-1", "Write a whole number, from 0 to 9,999."], ["12", "The line says 12 already. Write the number it should say."]] as const) {
      await typed(wrong);
      press("Change the number");
      expect(screen.getByRole("alert").textContent).toBe(words);
      expect(field().getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(field());
      press("Cancel");
    }
    await typed("0");
    expect(screen.getByRole("button", { name: "Change to not needed" })).toBeTruthy();
    expect(hall.sent).toEqual([]);
  });

  it("says first that a colleague has checked the line, and that the check goes with the number", async () => {
    const hall = openHall();
    hall.checked[TABLE] = ago(30);
    hall.quantities[TABLE] = 12;
    openSheet();
    await screen.findByRole("checkbox", { name: /Round table/u, checked: true });
    tap(await changeButton());
    const form = screen.getByRole("form", { name: "Change Round table, Centre" });
    expect(form.firstElementChild?.textContent).toMatch(new RegExp(`^This line was checked (?:yesterday )?at \\d{2}:\\d{2}\\. That check will not stand once the line is changed\\.$`, "u"));
    fireEvent.change(field(), { target: { value: "13" } });
    press("Change to 13");
    expect((await screen.findByRole("checkbox", { name: /Round table/u, checked: false })).textContent).toContain("12 were set. Now 13.");
  });

  it("keeps what was typed for a line when its form closes, says so at the line, and lets go of it only on Cancel", async () => {
    openHall();
    openSheet();
    await typed("13");
    tap(await changeButton("Lectern"));
    expect(screen.getAllByRole("form")).toHaveLength(1);
    expect(await waits()).toBe(STILL_HERE);
    // Escape, and a second press on Change: neither takes the number, and the keyboard is back on the line.
    for (const close of [() => { fireEvent.keyDown(field(), { key: "Escape" }); }, () => { press("Change Round table, Centre"); }]) {
      tap(await changeButton());
      expect(field().value).toBe("13");
      expect(screen.queryByText(STILL_HERE)).toBeNull();
      close();
      expect(screen.queryByRole("form")).toBeNull();
      expect(document.activeElement).toBe(await changeButton());
      expect(await waits()).toBe(STILL_HERE);
    }
    tap(await changeButton());
    press("Cancel");
    expect(screen.queryByText(STILL_HERE)).toBeNull();
    tap(await changeButton());
    expect(field().value).toBe("12");
  });

  it("keeps a note or a reason alone as well, and nothing where nothing was typed", async () => {
    openHall();
    openSheet();
    tap(await changeButton());
    press("Change the note, or say why");
    fireEvent.keyDown(field(), { key: "Escape" });
    // Opened and read, and left as it was.
    expect(await waits()).toBe("");
    tap(await changeButton());
    expect(screen.queryByRole("textbox", { name: "Note on this line" })).toBeNull();
    for (const name of ["Note on this line", "Why (optional)"]) {
      press("Change the note, or say why");
      fireEvent.change(screen.getByRole("textbox", { name }), { target: { value: "Away from the stage" } });
      fireEvent.keyDown(field(), { key: "Escape" });
      expect(await waits()).toBe(STILL_HERE);
      tap(await changeButton());
      expect(screen.getByRole("textbox", { name })).toHaveProperty("value", "Away from the stage");
      press("Cancel");
      tap(await changeButton());
    }
  });
});

describe("what was typed and not sent, once the sheet is left", () => {
  const leaveAndOpenAgain = async (): Promise<void> => { cleanup(); openSheet(); await changeButton(); };

  it("is there when the sheet is opened again, is asked about before a reload and at Sign Out, and sends nothing by itself", async () => {
    const hall = openHall();
    openSheet();
    tap(await changeButton());
    expect([asksBeforeReload(), unsentWordsNamed(ELAINE.id)]).toEqual([false, []]);
    fireEvent.change(field(), { target: { value: "13" } });
    expect([asksBeforeReload(), unsentWordsNamed(ELAINE.id)]).toEqual([true, ["a change to a line of a setup sheet"]]);
    await leaveAndOpenAgain();
    expect(await waits()).toBe(STILL_HERE);
    expect(hall.sent).toEqual([]);
    tap(await changeButton("Lectern"));
    fireEvent.change(screen.getByRole("textbox", { name: "Lectern: how many now?" }), { target: { value: "2" } });
    expect(unsentWordsNamed(ELAINE.id)).toEqual(["changes to 2 lines of setup sheets"]);
    press("Cancel");
    tap(await changeButton());
    expect(field().value).toBe("13");
    press("Change to 13");
    await waitFor(() => { expect(hall.made).toHaveLength(1); });
    await waitFor(() => { expect([asksBeforeReload(), unsentWordsNamed(ELAINE.id)]).toEqual([false, []]); });
  });

  it("is held against the sheet as it reads then", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.colleague(TABLE, 14);
    await leaveAndOpenAgain();
    // Nothing was pressed, so no change of theirs is said to have failed.
    expect(await waits()).toBe("What you typed is not sent, and the sheet has changed meanwhile. Press Change to read what this line says now.");
    tap(await changeButton());
    expect(within(screen.getByRole("form")).getByRole("alert").textContent).toMatch(/^Graham changed this line (?:yesterday )?at \d{2}:\d{2}, after you had read it\. It says 14 now\. Press only if your change is still right\.$/u);
    expect(field().value).toBe("13");
    press("Change to 13");
    await waitFor(() => { expect(hall.made.at(-1)).toMatchObject({ wasQuantity: 14, nowQuantity: 13 }); });
  });

  it("is nobody else's: another person on the same tablet finds the line as it reads", async () => {
    openHall();
    openSheet();
    await typed("13");
    cleanup();
    signIn(GRAHAM);
    openSheet();
    tap(await changeButton());
    expect(field().value).toBe("12");
    expect(unsentWordsNamed(GRAHAM.id)).toEqual([]);
  });

  it("says where it is while the line is not in view, and goes there", async () => {
    openHall();
    openSheet();
    await typed("13");
    lookElsewhere();
    expect(screen.getByText("What you typed for “Round table” is not sent. It is still at the line.")).toBeTruthy();
    press("Go to the line");
    expect(field().value).toBe("13");
    expect(screen.queryByRole("button", { name: "Go to the line" })).toBeNull();
  });

  it("says so where the version in force has no such line, or no line can be changed any more, with what was typed, and lets go of it on a press", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    press("Change the note, or say why");
    fireEvent.change(screen.getByRole("textbox", { name: "Note on this line" }), { target: { value: "By the door" } });
    hall.mayChange = false;
    cleanup();
    openSheet();
    expect(await screen.findByText("What you typed for “Round table” is not sent: no line of this sheet can be changed from here now. You had typed 13, the note “By the door”.")).toBeTruthy();
    hall.mayChange = true;
    hall.version = 4;
    hall.lines = [LECTERN];
    cleanup();
    openSheet();
    expect(await screen.findByText("What you typed for “Round table” is not sent: this version of the sheet has no such line. You had typed 13, the note “By the door”.")).toBeTruthy();
    press("Let it go");
    await waitFor(() => { expect(screen.queryByText(/What you typed/u)).toBeNull(); });
    expect(asksBeforeReload()).toBe(false);
  });
});

describe("who may change a line", () => {
  it("is not the floor: it reads the change with who and when, and is offered none", async () => {
    const hall = openHall();
    hall.mayChange = false;
    hall.colleague(TABLE, 13, { by: "Ailsa" });
    openSheet();
    await waitFor(() => { expect(row().textContent).toMatch(new RegExp(`Was 12\\. Changed by Ailsa, ${CLOCK}\\. The plan shows 12\\.`, "u")); });
    expect(screen.queryByRole("button", { name: /^Change /u })).toBeNull();
  });

  it("is nobody on a sheet from before, or on one that stands for no event, which says how to", async () => {
    const hall = openHall();
    hall.more = null;
    openSheet();
    await screen.findByRole("checkbox", { name: /Round table/u });
    expect(screen.queryByRole("button", { name: /^Change /u })).toBeNull();
    expect(screen.queryByText(/To change a line/u)).toBeNull();
    cleanup();
    openHall({ eventId: null });
    openSheet();
    expect(await screen.findByText("To change a line, open this sheet from its event.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Change /u })).toBeNull();
  });
});

describe("when it goes wrong", () => {
  it("sends nothing with no connection, says that nothing was changed, and keeps the number in the field and nowhere else", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    press("Change to 13");
    await waitFor(() => { expect(said()).toBe("There is no connection, so nothing was changed. What you typed is still here. Press again once the connection is back."); });
    expect(field().value).toBe("13");
    expect(hall.sent).toEqual([]);
    expect(await listPendingProgress()).toEqual([]);
    online.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("online")); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
    // The connection sends nothing by itself.
    expect(hall.sent).toEqual([]);
    press("Change to 13");
    await waitFor(() => { expect(hall.made).toHaveLength(1); });
  });

  it("looks on the sheet after a lost answer, and says that it is changed where it is", async () => {
    const hall = openHall();
    hall.onPress = (_sent, own) => { own(); return lost(); };
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(row().textContent).toContain("Changed by you"); });
    expect(screen.queryByRole("form")).toBeNull();
    expect(hall.sent).toHaveLength(1);
  });

  it("says that the sheet does not have it where it is not there, and sends the same press again", async () => {
    const hall = openHall();
    hall.onPress = () => lost();
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("No answer came back, and the sheet as it is now does not have your change."); });
    hall.onPress = null;
    press("Change to 13");
    await waitFor(() => { expect(hall.made).toHaveLength(1); });
    expect(hall.sent).toHaveLength(2);
    expect(hall.sent[1]).toEqual(hall.sent[0]);
  });

  it("says that nobody can tell where the sheet cannot be read either, and another number is another press", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = () => lost();
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    expect(field().value).toBe("13");
    hall.onPress = null;
    hall.onRead = null;
    fireEvent.change(field(), { target: { value: "14" } });
    press("Change to 14");
    await waitFor(() => { expect(row().textContent).toContain("14"); });
    expect(hall.sent[1]?.key).not.toBe(hall.sent[0]?.key);
  });

  it("does not say that nothing of theirs was changed where the change since is their own, whose answer was lost before they typed another number", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = (_sent, own) => { own(); return lost(); };
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    fireEvent.change(field(), { target: { value: "14" } });
    // Not sent this time: it is still not known what became of the first.
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    press("Change to 14");
    await waitFor(() => { expect(said()).toContain("There is no connection, and this press was not sent, so nobody can tell from here whether the line was changed the first time."); });
    online.mockReturnValue(true);
    hall.onPress = null;
    hall.onRead = null;
    press("Change to 14");
    await waitFor(() => { expect(said()).toMatch(/^Elaine changed this line (?:yesterday )?at \d{2}:\d{2}, after you had read it\. It says 13 now\. This press changed nothing\. Press again if your change is still right\.$/u); });
    press("Change to 14");
    await waitFor(() => { expect(row().textContent).toContain("Was 13. Changed by you"); });
    expect(hall.made.map((change) => change.nowQuantity)).toEqual([13, 14]);
  });

  it("keeps what was typed after a lost press once that is found on the sheet, and the next press sends it as a change of its own", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = (_sent, own) => { own(); return lost(); };
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    fireEvent.change(field(), { target: { value: "14" } });
    hall.onPress = null;
    hall.onRead = null;
    fireEvent.keyDown(field(), { key: "Escape" });
    // The sheet is read again, and has the first.
    await waitFor(() => { expect(row().textContent).toContain("Was 12. Changed by you"); });
    expect(await waits()).toBe(STILL_HERE);
    tap(await changeButton());
    expect(field().value).toBe("14");
    press("Change to 14");
    await waitFor(() => { expect(hall.made.map((change) => change.nowQuantity)).toEqual([13, 14]); });
    expect(hall.sent[1]?.key).not.toBe(hall.sent[0]?.key);
  });

  it("says of a line out of view that nobody can tell, or that the change was not made, and never the one for the other", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = () => lost();
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    lookElsewhere();
    expect(screen.getByText("Nobody can tell yet whether “Round table” was changed: what to do is said at the line.").closest("[role=status]")).not.toBeNull();
    press("Go to the line");
    expect(said()).toContain("nobody can tell from here whether the line was changed");
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(await waits()).toBe("Nobody can tell yet whether this line was changed. Press Change to read what to do.");
    tap(await changeButton());
    hall.onRead = null;
    hall.colleague(TABLE, 15);
    hall.onPress = null;
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("It says 15 now. This press changed nothing."); });
    lookElsewhere();
    expect(screen.getByText("Your change to “Round table” was not made: why is said at the line.")).toBeTruthy();
  });

  it("brings what became of a press into sight, and moves nothing before there is something to say", async () => {
    const hall = openHall();
    const { shown } = sightings();
    hall.onPress = () => hall.refuse(401, "UNAUTHORIZED", "Sign in");
    openSheet();
    await typed("13");
    const atTheForm = 'form {"block":"nearest"}';
    expect(shown).toEqual([atTheForm]);
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("Your sign-in has expired, so nothing was changed."); });
    // It stands below the buttons, which on a phone is below the edge of the screen.
    await waitFor(() => { expect(shown).toEqual([atTheForm, 'alert {"block":"nearest"}']); });
    // The next answer as well: the page can have been moved since.
    hall.onPress = () => lost();
    hall.onRead = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("nobody can tell from here whether the line was changed"); });
    await waitFor(() => { expect(shown).toHaveLength(3); });
    // What the page finds out by itself is said in the same place and moves nothing under somebody who is typing.
    hall.onRead = null;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(said()).toContain("does not have your change"); });
    expect(shown).toEqual([atTheForm, 'alert {"block":"nearest"}', 'alert {"block":"nearest"}']);
  });

  it("holds the answer in sight while the sheet, read again behind it, grows above it, until somebody has the page", async () => {
    const hall = openHall();
    const { held } = sightings();
    openSheet();
    await typed("13");
    /** Graham changed the line meanwhile: the answer says so, and the sheet that shows it is still on its way. */
    const answered = async (quantity: number): Promise<() => void> => {
      hall.colleague(TABLE, quantity);
      let arrives = (): void => undefined;
      hall.onRead = () => new Promise((resolve) => { arrives = () => { hall.onRead = null; resolve(new Response(JSON.stringify({ data: hall.sheet() }))); }; });
      press("Change to 13");
      await waitFor(() => { expect(said()).toContain(`It says ${String(quantity)} now. This press changed nothing.`); });
      expect(row().textContent).not.toContain(`×${String(quantity)}`);
      held.length = 0;
      return () => { act(arrives); };
    };

    // On a slow line it comes seconds after the answer: Graham's change stands over the form and pushes it down.
    (await answered(14))();
    await waitFor(() => { expect(row().textContent).toContain("×14"); });
    expect(held.at(-1)).toBe('alert {"block":"nearest","behavior":"instant"} ×14');

    // Whoever scrolls, points or types meanwhile has the page from then on, and the next answer is held again.
    const touches = [() => fireEvent.wheel(document.body), () => fireEvent.touchStart(document.body), () => fireEvent.pointerDown(document.body), () => fireEvent.keyDown(document.body, { key: "Tab" })];
    for (const [index, touch] of touches.entries()) {
      const arrive = await answered(15 + index);
      touch();
      arrive();
      await waitFor(() => { expect(row().textContent).toContain(`×${String(15 + index)}`); });
      expect(held).toEqual([]);
    }
    (await answered(19))();
    await waitFor(() => { expect(row().textContent).toContain("×19"); });
    expect(held.at(-1)).toContain("×19");
  });

  it("says that the sign-in has expired: that nothing was changed the first time, and that nobody can tell after a lost answer", async () => {
    const hall = openHall();
    const signedOut = (): Response => hall.refuse(401, "UNAUTHORIZED", "Sign in");
    hall.onPress = signedOut;
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(said()).toBe("Your sign-in has expired, so nothing was changed. Sign in again in another tab, then press again. What you typed is still here."); });
    hall.onPress = () => lost();
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("does not have your change"); });
    hall.onPress = signedOut;
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("Your sign-in has expired, so nobody can tell from here whether the line was changed the first time."); });
    expect(field().value).toBe("13");
  });

  it.each([
    ["the device has no connection now", null, "There is no connection, and this press was not sent"],
    ["the account may not change it now", [403, "FORBIDDEN"], "Your account cannot change a line of this sheet now"],
    ["the server is asked too often", [429, "RATE_LIMITED"], "The server did not take it this time"],
    ["nobody could check the sign-in", [503, "SIGN_IN_UNAVAILABLE"], "The server did not take it this time"],
  ] as const)("after a lost answer says why this press was turned away and claims nothing of the first, where %s", async (_where, refusal, why) => {
    const hall = openHall();
    hall.onPress = () => lost();
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("does not have your change"); });
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(refusal !== null);
    hall.onPress = refusal === null ? null : () => hall.refuse(refusal[0], refusal[1], "Not now");
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain(`${why}, so nobody can tell from here whether the line was changed the first time.`); });
    expect(said()).not.toContain("nothing was changed");
    // It is still the same press, under its own key, once it can go.
    online.mockReturnValue(true);
    hall.onPress = null;
    press("Change to 13");
    await waitFor(() => { expect(hall.made).toHaveLength(1); });
    expect(new Set(hall.sent.map((sent) => sent.key)).size).toBe(1);
  });

  it("names the colleague who changed the line meanwhile and what it says now, keeps the number, and the next press answers that", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.colleague(TABLE, 14);
    press("Change to 13");
    await waitFor(() => { expect(said()).toMatch(/^Graham changed this line (?:yesterday )?at \d{2}:\d{2}, after you had read it\. It says 14 now\. This press changed nothing\. Press again if your change is still right\.$/u); });
    expect(field().value).toBe("13");
    await waitFor(() => { expect(row().textContent).toContain("Changed by Graham"); });
    press("Change to 13");
    await waitFor(() => { expect(row().textContent).toContain("Was 14. Changed by you"); });
    expect(hall.sent.map(({ body }) => body["read"])).toEqual([0, 1]);
    expect(hall.sent[1]?.key).not.toBe("");
  });

  it("says so where the colleague typed the same number", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.colleague(TABLE, 13);
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("It says 13 now. That is the number you typed, so there is nothing left to change."); });
  });

  it("offers to read the sheet again where another version is in force, and keeps what was typed through it", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = () => hall.refuse(409, SHEET_LINE_REFUSALS.newerVersion, "Version 4 is in force now. Nothing was changed. Read the sheet again.", { version: 4 });
    press("Change to 13");
    await waitFor(() => { expect(said()).toContain("Version 4 is in force now. Nothing was changed."); });
    hall.version = 4;
    hall.onPress = null;
    press("Read the sheet again");
    await waitFor(() => { expect(said()).toContain("Version 4 of the sheet is open now, and this line says 12 in it."); });
    expect(field().value).toBe("13");
    press("Change to 13");
    await waitFor(() => { expect(hall.sent.at(-1)?.body).toMatchObject({ version: 4, quantity: 13 }); });
  });

  it("says in plain words that a server of another release could not take it", async () => {
    const hall = openHall();
    hall.onPress = () => hall.refuse(404, "NOT_FOUND", "Route POST /hallkeeper not found");
    openSheet();
    await typed("13");
    press("Change to 13");
    await waitFor(() => { expect(said()).toBe("The server could not take this change, so nothing was changed. Load the page again, then try once more."); });
  });

  it("says that it is changed where only the sheet could not be read again", async () => {
    const hall = openHall();
    openSheet();
    await typed("13");
    hall.onPress = (_sent, own) => { own(); return new Response(JSON.stringify({ data: { change: 1, sheet: null } }), { status: 201, headers: { "Content-Type": "application/json" } }); };
    hall.onRead = () => new Response(null, { status: 503 });
    press("Change to 13");
    expect((await screen.findByText(/The sheet could not be read again, so the line still reads as it was here\./u)).textContent).toContain("Round table: 13 now.");
    hall.onRead = null;
    press("Read the sheet again");
    await waitFor(() => { expect(row().textContent).toContain("Changed by you"); });
  });
});

describe("the changes in one place", () => {
  it("are listed with who and when under the version", async () => {
    const hall = openHall();
    hall.colleague(TABLE, 13, { by: "Ailsa" });
    hall.colleague(LECTERN, 0);
    openSheet();
    const list = (await screen.findByText("Version 3, with 2 changes", { selector: "summary" })).closest("details");
    expect([...(list?.querySelectorAll("li") ?? [])].map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Round table, Centre: 13, was 12\. Changed by Ailsa, /u), expect.stringMatching(/^Lectern, Centre: not needed, was 1\. Changed by Graham, /u),
    ]);
  });

  const PLAN = "5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d";
  const missed = (partial: Partial<OtherPlanChanges["made"][number]> = {}): OtherPlanChanges["made"][number] =>
    ({ number: 1, rowKey: TABLE, name: "Round table", zone: "Centre", wasQuantity: 12, nowQuantity: 13, why: null, by: "Ailsa", mine: false, at: ago(90), ...partial });
  const FIRST_PLAN: OtherPlanChanges = { snapshotId: PLAN, name: "Dinner, first plan", made: [missed(), missed({ number: 3, rowKey: LECTERN, name: "Lectern", wasQuantity: 1, nowQuantity: 2 })] };
  const words = "2 lines were changed on “Dinner, first plan” before this one was approved. They are not in this one.";

  it("on another plan of the room are said on this one with who and when until somebody has looked at them, and are not printed", async () => {
    const hall = openHall({ otherPlans: [FIRST_PLAN] });
    openSheet();
    const section = (await screen.findByText(words, { selector: ".hkf-app strong" })).closest("section");
    expect([...(section?.querySelectorAll("li") ?? [])].map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Round table, Centre: 13, was 12\. Changed by Ailsa, /u), expect.stringMatching(/^Lectern, Centre: 2, was 1\. Changed by Ailsa, /u),
    ]);
    // The lines of this one read as they were approved.
    expect(row().textContent).toContain("×12");
    expect(paper()).not.toContain("first plan");
    press("I have looked at these");
    await waitFor(() => { expect(screen.queryByText(words)).toBeNull(); });
    // By the last that was shown: one made there since was not looked at.
    expect(hall.looked).toEqual([{ snapshotId: PLAN, forEvent: EVENT, last: 3 }]);
  });

  it("on two other plans are each looked at alone, and a draft says that they are not in it", async () => {
    const second: OtherPlanChanges = { snapshotId: "6b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d", name: "Dinner, with a stage", made: [missed({ number: 2 })] };
    const hall = openHall({ version: null, eventId: EVENT, otherPlans: [FIRST_PLAN, second] });
    openSheet();
    const button = await screen.findByRole("button", { name: "I have looked at these", description: "1 line was changed on “Dinner, with a stage”. The change is not in this draft." });
    expect(screen.getAllByRole("button", { name: "I have looked at these" })).toHaveLength(2);
    tap(button);
    await waitFor(() => { expect(hall.looked).toEqual([{ snapshotId: second.snapshotId, forEvent: EVENT, last: 2 }]); });
  });

  it("on another plan are not told to the floor, which cannot put them right", async () => {
    openHall({ mayChange: false, otherPlans: [FIRST_PLAN] });
    openSheet();
    await screen.findByRole("checkbox", { name: /Round table/u });
    expect(screen.queryByText(/first plan/u)).toBeNull();
  });

  it("give the keyboard a place once they were looked at: the list of this version, or the setup's name where it has none, and only if it was on that button", async () => {
    const look = async (from: "the button" | "elsewhere"): Promise<void> => {
      openSheet();
      const button = await screen.findByRole("button", { name: "I have looked at these" });
      const at = from === "the button" ? button : await changeButton();
      act(() => { at.focus(); });
      tap(button);
      await waitFor(() => { expect(screen.queryByText(words)).toBeNull(); });
    };
    openHall({ otherPlans: [FIRST_PLAN] });
    await look("the button");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Test room" })); });
    cleanup();
    openHall({ otherPlans: [FIRST_PLAN] }).colleague(LECTERN, 2);
    await look("the button");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByText("Version 3, with 1 change", { selector: "summary" })); });
    cleanup();
    openHall({ otherPlans: [FIRST_PLAN] });
    await look("elsewhere");
    expect(document.activeElement).toBe(await changeButton());
  });
});

describe("a sheet that stands for no event, once a line of it was changed for one", () => {
  const ASK = "The venue has changed a line of this sheet for its event. Ask the venue for the number that holds.";
  const back = (): void => { act(() => { window.dispatchEvent(new Event("online")); }); };

  /** The page of whoever drew the plan and has not been let in to the event: opened before the change, and it comes. */
  async function openedBefore(): Promise<ReturnType<typeof openHall>> {
    const hall = openHall();
    hall.more = null;
    hall.check = { state: "current", version: 3 };
    openSheet(null);
    await screen.findByRole("checkbox", { name: /Round table/u });
    expect(mark()).toBeNull();
    hall.check = { state: "superseded", currentVersion: 3, lines: "changed_for_its_event" };
    return hall;
  }

  it("tells whoever is not let in to the event to ask the venue, with no reading again that would bring the same number", async () => {
    await openedBefore();
    back();
    await waitFor(() => { expect(mark()?.textContent).toContain(ASK); });
    expect(within(mark() ?? document.body).queryByRole("button")).toBeNull();
    // The number the venue holds is not given, and the one on the page is not called the event's.
    expect(row().textContent).toContain("×12");
    expect(paper()).toContain(ASK);
    expect(paper()).not.toContain("Read it again");
  });

  it("is told once: the same words stay at each look, and once the sheet itself says it", async () => {
    const hall = await openedBefore();
    back();
    await waitFor(() => { expect(mark()?.textContent).toContain(ASK); });
    const first = mark();
    const reads = hall.reads;
    for (let look = 0; look < 3; look += 1) {
      back();
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });
      // The very same element: nothing is read out a second time.
      expect(mark()).toBe(first);
    }
    expect(hall.reads).toBe(reads);
    cleanup();
    // Opened after the change, it says so from the start, whatever its check answers.
    hall.more = { eventId: null, mayChange: false, lines: [], made: [], changedForEvent: "ask_the_venue" };
    hall.check = { state: "unknown" };
    openSheet(null);
    await waitFor(() => { expect(mark()?.textContent).toContain(ASK); });
    expect(within(mark() ?? document.body).queryByRole("button")).toBeNull();
  });

  it.each([["before the change", {}], ["after it", { changedForEvent: "open_its_event" }]] as const)("sends the venue's own people, who opened it %s, to the event, where the number is", async (_when, told) => {
    const hall = openHall({ eventId: null, mayChange: false, lines: [], made: [], ...told });
    hall.check = { state: "superseded", currentVersion: 3, lines: "changed_for_one_of_its_events" };
    openSheet(null);
    await screen.findByRole("checkbox", { name: /Round table/u });
    back();
    await waitFor(() => { expect(mark()?.textContent).toContain("A line of this sheet was changed for one of its events. Open the sheet from its event to see the number that holds."); });
    expect(within(mark() ?? document.body).queryByRole("button")).toBeNull();
  });
});

describe("a check of a line whose note was changed", () => {
  it("is shown as given before it, and has to be given again", async () => {
    const hall = openHall();
    hall.colleague(TABLE, 12, { by: "Ailsa", note: { was: "Near the stage", now: "Away from the stage" } });
    hall.beforeNote[TABLE] = ago(200);
    openSheet();
    const line = await screen.findByRole("checkbox", { name: /Round table/u, checked: false });
    await waitFor(() => { expect(line.textContent).toMatch(/Checked (?:yesterday )?at \d{2}:\d{2}, before its note was changed, so it has to be checked again\./u); });
    expect(line.textContent).toContain("Away from the stage");
    tap(line);
    await waitFor(() => { expect(hall.ticks[0]).toMatchObject({ rowKey: TABLE, checked: true, lineRead: { version: 3, last: 1 } }); });
  });

  it("that was refused for a note not read yet stays on the device, says who changed it, and is sent once that is read", async () => {
    const hall = openHall();
    openSheet();
    const line = await screen.findByRole("checkbox", { name: /Round table/u, checked: false });
    hall.colleague(TABLE, 12, { by: "Ailsa", note: { was: "Near the stage", now: "Away from the stage" } });
    hall.onTick = () => hall.refuse(409, TICK_NOTE_CHANGED_SINCE, "Changed since.", { changedBy: "Ailsa", changedAt: new Date().toISOString() });
    tap(line);
    // Off the row, on the device, and the new words are on the page.
    await waitFor(() => { expect(row().getAttribute("aria-checked")).toBe("false"); });
    await waitFor(() => { expect(row().textContent).toContain("Away from the stage"); });
    const kept = await screen.findByRole("group", { name: /wait/u });
    expect(kept.textContent).toContain("Ailsa changed the note on “Round table”");
    expect(await listPendingProgress()).toHaveLength(1);
    hall.onTick = null;
    tap(within(kept).getByRole("button", { name: /^Check it again/u }));
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(hall.ticks.at(-1)).toMatchObject({ rowKey: TABLE, checked: true, lineRead: { version: 3, last: 1 } });
  });
});
