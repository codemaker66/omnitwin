import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StaffRecord } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { forgetAllDeskWords } from "../../desk-words.js";
import type { StaffEnd } from "../rota-unsaved.js";
import { StaffDrawer } from "../StaffDrawer.js";
import { CALLUM, RECORDS, VENUE, record, rotaWeek } from "./rota-fixtures.js";

// ---------------------------------------------------------------------------
// Staff records beside the week: the facts the law needs, saved with the
// revision they were read at; what a save did said beside the button that did
// it; a colleague's newer record shown rather than overwritten; leave
// recorded as whole days on the venue's clock.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: { create: vi.fn(), update: vi.fn(), addLeave: vi.fn(), removeLeave: vi.fn() },
}));

vi.mock("../../../../api/rota.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/rota.js")>(),
  createStaffMember: mocks.create,
  updateStaffMember: mocks.update,
  addUnavailability: mocks.addLeave,
  removeUnavailability: mocks.removeLeave,
}));

const changed = vi.fn<(saved: StaffRecord | null) => void>();
const onAside = vi.fn<(name: string, end: StaffEnd, said: boolean) => void>();
const onClose = vi.fn<() => void>();

/** The drawer as the Rota view holds it: a saved record goes into the week at once. */
function Drawer({ openPersonId }: { readonly openPersonId: string | null }): ReactElement {
  const [week, setWeek] = useState(() => rotaWeek());
  return (
    <StaffDrawer venueId={VENUE} week={week} today="2026-10-05" openPersonId={openPersonId} onAside={onAside} onClose={onClose}
      onChanged={(saved) => {
        changed(saved);
        if (saved !== null) {
          setWeek((current) => ({
            ...current,
            records: current.records.some((one) => one.id === saved.id)
              ? current.records.map((one) => one.id === saved.id ? saved : one)
              : [...current.records, saved],
          }));
        }
      }} />
  );
}

const callum = RECORDS.find((one) => one.id === CALLUM) ?? record({ id: CALLUM, displayName: "Callum Reid" });

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000d1", name: "Elaine MacGregor", email: "elaine@tradeshall.example",
    role: "admin", platformRole: "none", venueId: VENUE,
  });
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  useAuthStore.getState().setUser(null);
});

describe("StaffDrawer", () => {
  it("lists the people rostered with what needs doing, and opens a record in its place", () => {
    render(<Drawer openPersonId={null} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    expect(document.activeElement).toBe(within(drawer).getByRole("heading", { name: "Staff" }));
    const item = within(drawer).getByRole("button", { name: /^Callum Reid/u });
    expect(item.textContent).toContain("No right-to-work check recorded");
    expect(item.textContent).toContain("No account, so told in person");
    fireEvent.click(item);
    expect(document.activeElement).toBe(within(drawer).getByRole("heading", { name: "Callum Reid" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "All staff" }));
    expect(document.activeElement).toBe(within(drawer).getByRole("button", { name: /^Callum Reid/u }));
  });

  it("saves with the revision it was read at, and says so beside Save", async () => {
    const saved = { ...callum, rightToWorkCheckedOn: "2026-09-24", revision: 2 };
    mocks.update.mockResolvedValue(saved);
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Right to work checked on"), { target: { value: "2026-09-24" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));

    const notice = await within(drawer).findByText("Saved.");
    expect(notice.getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(notice);
    const save = within(drawer).getByRole("button", { name: "Save" });
    expect(save.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Saved and read back, the form is the record again: nothing left to save twice.
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(mocks.update).toHaveBeenCalledWith(VENUE, CALLUM, {
      displayName: "Callum Reid", email: null, phone: null, employmentType: "casual", skills: ["setup"],
      barTrainedOn: null, turns18On: null, rightToWorkCheckedOn: "2026-09-24", rightToWorkExpiresOn: null,
      workingTimeOptOut: false, userId: null, expectedRevision: 1,
    });
    expect(changed).toHaveBeenCalledWith(saved);

    // "Saved." stops being true once the form is changed again.
    fireEvent.change(within(drawer).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    expect(within(drawer).queryByText("Saved.")).toBeNull();
  });

  it("will not save an expiry before its check", () => {
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Right to work checked on"), { target: { value: "2026-09-24" } });
    fireEvent.change(within(drawer).getByLabelText("Check runs out on"), { target: { value: "2026-09-01" } });
    expect(within(drawer).getByText("The expiry comes after the check.")).toBeDefined();
    expect(within(drawer).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows a colleague's newer record beside what was typed, and overwrites neither", async () => {
    const newer = { ...callum, phone: "0141 552 2004", revision: 4 };
    mocks.update.mockRejectedValue(new ApiError(409, "This record changed a moment ago.", "PERSON_CHANGED", newer));
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Email"), { target: { value: "callum@example.test" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    expect((await within(drawer).findByRole("alert")).textContent).toBe("Someone changed this record a moment ago, so yours was not saved. Your changes are still here: look at how it stands now, then save again.");
    expect(within(drawer).getByLabelText<HTMLInputElement>("Phone").value).toBe("0141 552 2004");
    expect(within(drawer).getByLabelText<HTMLInputElement>("Email").value).toBe("callum@example.test");
    mocks.update.mockResolvedValue({ ...newer, email: "callum@example.test", revision: 5 });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    await within(drawer).findByText("Saved.");
    expect(mocks.update).toHaveBeenLastCalledWith(VENUE, CALLUM, expect.objectContaining({ email: "callum@example.test", phone: "0141 552 2004", expectedRevision: 4 }));
  });

  it("shows both numbers when a colleague changed the same one, whole, before either is replaced", async () => {
    const newer = { ...callum, phone: "0141 552 2004", revision: 4 };
    mocks.update.mockRejectedValue(new ApiError(409, "This record changed a moment ago.", "PERSON_CHANGED", newer));
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    const both = await within(drawer).findByRole("region", { name: "Someone changed this too" });
    expect(both.textContent).toContain("Recorded now: 0141 552 2004");
    expect(both.textContent).toContain("Yours: 07700 900123");
    // Told of it, one press puts theirs in place of it.
    mocks.update.mockResolvedValue({ ...newer, phone: "07700 900123", revision: 5 });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    await within(drawer).findByText("Saved.");
    expect(mocks.update).toHaveBeenLastCalledWith(VENUE, CALLUM, expect.objectContaining({ phone: "07700 900123", expectedRevision: 4 }));
  });

  it("asks once before it replaces a colleague's number that came with the week, not with a refusal", async () => {
    const newer = { ...callum, phone: "0141 552 2004", revision: 4 };
    const drawerOf = (records: readonly StaffRecord[]): ReactElement => (
      <StaffDrawer venueId={VENUE} week={rotaWeek({ records: [...records] })} today="2026-10-05" openPersonId={CALLUM} onAside={onAside} onClose={onClose} onChanged={changed} />
    );
    const shown = render(drawerOf(RECORDS));
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    shown.rerender(drawerOf(RECORDS.map((one) => one.id === CALLUM ? newer : one)));
    mocks.update.mockResolvedValue({ ...newer, phone: "07700 900123", revision: 5 });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    expect((await within(drawer).findByRole("alert")).textContent).toMatch(/^Not saved yet: someone else has changed the same thing\./u);
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(mocks.update).toHaveBeenCalledTimes(1); });
    expect(mocks.update).toHaveBeenCalledWith(VENUE, CALLUM, expect.objectContaining({ phone: "07700 900123", expectedRevision: 4 }));
  });

  it("keeps what was typed when the list, or another person, is opened in its place, and undoes it only by a press", () => {
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "All staff" }));
    fireEvent.click(within(drawer).getByRole("button", { name: /^Morag Sinclair/u }));
    expect(within(drawer).getByLabelText<HTMLInputElement>("Phone").value).toBe("");
    fireEvent.click(within(drawer).getByRole("button", { name: "All staff" }));
    fireEvent.click(within(drawer).getByRole("button", { name: /^Callum Reid/u }));
    expect(within(drawer).getByLabelText<HTMLInputElement>("Phone").value).toBe("07700 900123");

    fireEvent.click(within(drawer).getByRole("button", { name: "Undo my changes" }));
    expect(within(drawer).getByLabelText<HTMLInputElement>("Phone").value).toBe("");
    const back = within(drawer).getByRole("button", { name: "Bring them back" });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(within(drawer).getByLabelText<HTMLInputElement>("Phone").value).toBe("07700 900123");
    expect(document.activeElement).toBe(within(drawer).getByRole("button", { name: "Undo my changes" }));
  });

  it("says on the page, by name, what became of a record left before its answer came, and moves nothing", async () => {
    let answer: (saved: StaffRecord) => void = () => undefined;
    mocks.update.mockImplementation(() => new Promise<StaffRecord>((resolve) => { answer = resolve; }));
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "All staff" }));
    fireEvent.click(within(drawer).getByRole("button", { name: /^Morag Sinclair/u }));
    const saved = { ...callum, phone: "07700 900123", revision: 2 };
    answer(saved);
    await waitFor(() => { expect(onAside).toHaveBeenCalledWith("Callum Reid", { at: CALLUM, form: "staff", message: { tone: "settled", text: "Saved." }, saved }, false); });
    expect(within(drawer).getByRole("heading", { name: "Morag Sinclair" })).toBeDefined();
    expect(within(drawer).queryByText("Saved.")).toBeNull();
  });

  it("claims nothing of a save that nobody answered, and keeps the words", async () => {
    mocks.update.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    expect((await within(drawer).findByRole("alert")).textContent).toBe("No answer came, so nobody can tell whether this was saved. Your changes are still here, and saving them again is safe.");
    expect(within(drawer).getByLabelText<HTMLInputElement>("Phone").value).toBe("07700 900123");
    expect(within(drawer).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps other changes when someone is taken off the rota, and says they are not saved", async () => {
    mocks.update.mockResolvedValue({ ...callum, isActive: false, revision: 2 });
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Take off the rota…" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Take off the rota" }));
    expect(await within(drawer).findByText("Callum Reid is off the rota. Their shifts stay as they were. Your other changes are still here, and not saved yet.")).toBeDefined();
    expect(within(drawer).getByLabelText<HTMLInputElement>("Phone").value).toBe("07700 900123");
  });

  it("keeps leave being recorded until it is saved or cleared, and says so when nobody answers", async () => {
    mocks.addLeave.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    const leave = (): HTMLElement => within(drawer).getByRole("region", { name: "Leave and unavailability" });
    fireEvent.change(within(leave()).getByLabelText("Note"), { target: { value: "Hospital, back on Friday" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "All staff" }));
    fireEvent.click(within(drawer).getByRole("button", { name: /^Callum Reid/u }));
    expect(within(leave()).getByLabelText<HTMLInputElement>("Note").value).toBe("Hospital, back on Friday");
    fireEvent.click(within(leave()).getByRole("button", { name: "Record" }));
    const alert = await within(leave()).findByRole("alert");
    expect(alert.textContent).toBe("No answer came, so nobody can tell whether it was recorded. Look at those days on the rota before you record it again.");
    expect(document.activeElement).toBe(alert);
    expect(within(leave()).getByLabelText<HTMLInputElement>("Note").value).toBe("Hospital, back on Friday");
    fireEvent.click(within(leave()).getByRole("button", { name: "Clear" }));
    expect(within(leave()).getByLabelText<HTMLInputElement>("Note").value).toBe("");
    expect(document.activeElement).toBe(within(leave()).getByLabelText("From"));
  });

  it("records leave as whole days on the venue's clock", async () => {
    mocks.addLeave.mockResolvedValue({
      id: "00000000-0000-4000-8000-0000000000f9", staffMemberId: CALLUM, startsAt: "2026-10-06T23:00:00.000Z",
      endsAt: "2026-10-08T23:00:00.000Z", reason: "leave", note: null,
    });
    render(<Drawer openPersonId={CALLUM} />);
    const leave = screen.getByRole("region", { name: "Leave and unavailability" });
    fireEvent.change(within(leave).getByLabelText("From"), { target: { value: "2026-10-07" } });
    fireEvent.change(within(leave).getByLabelText("To, and including"), { target: { value: "2026-10-08" } });
    fireEvent.click(within(leave).getByRole("button", { name: "Record" }));
    expect(await within(leave).findByText("On leave recorded for Callum Reid. Shifts on those days now say so.")).toBeDefined();
    expect(mocks.addLeave).toHaveBeenCalledWith(VENUE, {
      staffMemberId: CALLUM, startsAt: "2026-10-06T23:00:00.000Z", endsAt: "2026-10-08T23:00:00.000Z", reason: "leave", note: null,
    });
    expect(changed).toHaveBeenCalledWith(null);
  });

  it("does not record the same leave twice: Record is off, and says why, until the form is changed", async () => {
    mocks.addLeave.mockResolvedValue(undefined);
    render(<Drawer openPersonId={CALLUM} />);
    const leave = screen.getByRole("region", { name: "Leave and unavailability" });
    const recordButton = (): HTMLElement => within(leave).getByRole("button", { name: "Record" });
    fireEvent.click(recordButton());
    await within(leave).findByText("On leave recorded for Callum Reid. Shifts on those days now say so.");
    fireEvent.click(recordButton());
    // Enter in the form does not go round the button.
    const form = recordButton().closest("form");
    if (form !== null) fireEvent.submit(form);
    expect(mocks.addLeave).toHaveBeenCalledTimes(1);
    expect(recordButton().getAttribute("aria-disabled")).toBe("true");
    const why = document.getElementById(recordButton().getAttribute("aria-describedby") ?? "");
    expect(why?.textContent).toBe("To record something else, change the form first.");

    fireEvent.change(within(leave).getByLabelText("Note"), { target: { value: "And the Tuesday" } });
    expect(recordButton().getAttribute("aria-disabled")).not.toBe("true");
    expect(recordButton().hasAttribute("aria-describedby")).toBe(false);
    fireEvent.click(recordButton());
    await waitFor(() => { expect(mocks.addLeave).toHaveBeenCalledTimes(2); });
  });

  it("keeps Record on after a leave was taken away", async () => {
    mocks.removeLeave.mockResolvedValue(undefined);
    const week = rotaWeek({ unavailability: [{ id: "00000000-0000-4000-8000-0000000000f9", staffMemberId: CALLUM, startsAt: "2026-10-06T23:00:00.000Z",
      endsAt: "2026-10-07T23:00:00.000Z", reason: "leave", note: null }] });
    render(<StaffDrawer venueId={VENUE} week={week} today="2026-10-05" openPersonId={CALLUM} onChanged={changed} onAside={onAside} onClose={onClose} />);
    const leave = screen.getByRole("region", { name: "Leave and unavailability" });
    fireEvent.click(within(leave).getByRole("button", { name: /^Remove on leave/u }));
    await within(leave).findByText("Removed.");
    expect(within(leave).getByRole("button", { name: "Record" }).getAttribute("aria-disabled")).not.toBe("true");
  });

  it("leaves the keyboard with somebody typing leave when the answer for the record comes", async () => {
    let answer: (saved: StaffRecord) => void = () => undefined;
    mocks.update.mockImplementation(() => new Promise<StaffRecord>((resolve) => { answer = resolve; }));
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    const note = within(drawer).getByLabelText<HTMLInputElement>("Note");
    note.focus();
    fireEvent.change(note, { target: { value: "Hospital, back on" } });
    answer({ ...callum, phone: "07700 900123", revision: 2 });
    expect(await within(drawer).findByText("Saved.")).toBeDefined();
    expect(document.activeElement).toBe(note);
    expect(note.value).toBe("Hospital, back on");
  });

  it("leaves the keyboard with somebody typing on the record when the answer for the leave comes", async () => {
    let answer: () => void = () => undefined;
    mocks.addLeave.mockImplementation(() => new Promise<void>((resolve) => { answer = resolve; }));
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Record" }));
    const phone = within(drawer).getByLabelText<HTMLInputElement>("Phone");
    phone.focus();
    fireEvent.change(phone, { target: { value: "07700 9" } });
    answer();
    expect(await within(drawer).findByText("On leave recorded for Callum Reid. Shifts on those days now say so.")).toBeDefined();
    expect(document.activeElement).toBe(phone);
    expect(phone.value).toBe("07700 9");
  });

  it("asks before taking someone off the rota, and says their shifts stay", async () => {
    mocks.update.mockResolvedValue({ ...callum, isActive: false, revision: 2 });
    render(<Drawer openPersonId={CALLUM} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Take off the rota…" }));
    expect(document.activeElement).toBe(within(drawer).getByText("Take Callum Reid off the rota?"));
    fireEvent.click(within(drawer).getByRole("button", { name: "Keep them on" }));
    expect(document.activeElement).toBe(within(drawer).getByRole("button", { name: "Take off the rota…" }));

    fireEvent.click(within(drawer).getByRole("button", { name: "Take off the rota…" }));
    fireEvent.click(within(drawer).getByRole("button", { name: "Take off the rota" }));
    expect(await within(drawer).findByText("Callum Reid is off the rota. Their shifts stay as they were.")).toBeDefined();
    expect(mocks.update).toHaveBeenCalledWith(VENUE, CALLUM, { isActive: false, expectedRevision: 1 });
    expect(within(drawer).getByRole("button", { name: "Put back on the rota" })).toBeDefined();
  });

  it("adds a person who needs no login, then opens their record", async () => {
    const added = record({ id: "00000000-0000-4000-8000-0000000000a9", displayName: "Eilidh Grant", skills: ["bar"], rightToWorkCheckedOn: null });
    mocks.create.mockResolvedValue(added);
    render(<Drawer openPersonId={null} />);
    const drawer = screen.getByRole("region", { name: "Staff" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Add a person" }));
    const submit = within(drawer).getByRole("button", { name: "Add to the rota" });
    expect(submit.hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(drawer).getByLabelText("Name"), { target: { value: "  Eilidh Grant " } });
    fireEvent.click(within(drawer).getByRole("checkbox", { name: "Bar" }));
    fireEvent.click(submit);
    expect(await within(drawer).findByText("Added Eilidh Grant to the rota.")).toBeDefined();
    expect(within(drawer).getByRole("heading", { name: "Eilidh Grant" })).toBeDefined();
    expect(mocks.create).toHaveBeenCalledWith(VENUE, expect.objectContaining({ displayName: "Eilidh Grant", skills: ["bar"], employmentType: "casual", userId: null }));
  });

  it("closes with Escape", () => {
    render(<Drawer openPersonId={null} />);
    fireEvent.keyDown(screen.getByRole("region", { name: "Staff" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("StaffDrawer waits honestly", () => {
  it("shows Activity while a record it was opened at is still on its way", async () => {
    render(<StaffDrawer venueId={VENUE} week={rotaWeek()} today="2026-10-05" openPersonId="00000000-0000-4000-8000-0000000000aa"
      onChanged={changed} onAside={onAside} onClose={onClose} />);
    await waitFor(() => { expect(screen.getByRole("status").textContent).toContain("Loading the record…"); });
  });
});
