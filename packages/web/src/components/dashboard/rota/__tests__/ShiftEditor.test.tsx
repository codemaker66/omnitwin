import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RotaShift } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { forgetAllDeskWords } from "../../desk-words.js";
import { ShiftEditor, type PanelMessage } from "../ShiftEditor.js";
import type { ShiftDraft } from "../rota-format.js";
import { CALLUM, MORAG, MORAG_SATURDAY, SHORT_REST, VENUE, record, rotaWeek, shift } from "./rota-fixtures.js";

// ---------------------------------------------------------------------------
// One shift beside the week: its warnings first, in plain words, kept with a
// reason; a colleague's newer change shown rather than overwritten; the
// consequence of cancelling said before it is done; and the break the law
// asks for said beside the break.
// ---------------------------------------------------------------------------

const { mocks } = vi.hoisted(() => ({
  mocks: { create: vi.fn(), update: vi.fn(), remove: vi.fn(), cancel: vi.fn(), keep: vi.fn() },
}));

vi.mock("../../../../api/rota.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/rota.js")>(),
  createRotaShift: mocks.create,
  updateRotaShift: mocks.update,
  removeRotaShift: mocks.remove,
  cancelRotaShift: mocks.cancel,
  keepRotaWarning: mocks.keep,
}));

const onSaved = vi.fn<(shift: RotaShift, message: PanelMessage) => void>();
const onRemoved = vi.fn<(words: string) => void>();
const onFailed = vi.fn<(message: PanelMessage) => void>();
const onClose = vi.fn<() => void>();

function renderEditor(target: RotaShift, options: { readonly canManage?: boolean; readonly message?: PanelMessage | null; readonly week?: ReturnType<typeof rotaWeek>; readonly gone?: boolean } = {}): HTMLElement {
  render(
    <ShiftEditor venueId={VENUE} week={options.week ?? rotaWeek()} functions={null} record={target.id} shift={target} gone={options.gone ?? false} newDraft={null}
      canManage={options.canManage ?? true} message={options.message ?? null} onSaved={onSaved} onRemoved={onRemoved} onFailed={onFailed} onClose={onClose} />,
  );
  return screen.getByRole("region", { name: /shift/iu });
}

function Editor({ target }: { readonly target: RotaShift }): ReactElement {
  return (
    <ShiftEditor venueId={VENUE} week={rotaWeek()} functions={null} record={target.id} shift={target} gone={false} newDraft={null}
      canManage message={null} onSaved={onSaved} onRemoved={onRemoved} onFailed={onFailed} onClose={onClose} />
  );
}

function published(fields: Partial<RotaShift> = {}): RotaShift {
  return shift({ id: MORAG_SATURDAY.id, staffMemberId: MORAG, status: "published", publishedAt: "2026-10-01T09:00:00.000Z", revision: 2, ...fields });
}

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

/** A new shift's editor on the venue's clock (Europe/London), drafted as given. */
function renderNew(draft: Partial<ShiftDraft> & Pick<ShiftDraft, "date" | "start" | "end">): HTMLElement {
  const newDraft: ShiftDraft = { staffMemberId: null, role: "setup", breakMinutes: 0, functionId: null, eventId: null, spaceId: null, note: "", ...draft };
  render(
    <ShiftEditor venueId={VENUE} week={rotaWeek()} functions={null} record="new" shift={null} gone={false} newDraft={newDraft}
      canManage message={null} onSaved={onSaved} onRemoved={onRemoved} onFailed={onFailed} onClose={onClose} />,
  );
  return screen.getByRole("region", { name: /shift/iu });
}

describe("ShiftEditor on the nights the clocks change (dash-ops-3)", () => {
  it("counts the hour the clocks go back: 20:00 to 01:30 on 24 October is six and a half hours, with a break", () => {
    const panel = renderNew({ date: "2026-10-24", start: "20:00", end: "01:30" });
    expect(within(panel).getByText("6 hours 30 minutes, ending the next day.")).toBeDefined();
    expect(within(panel).getByText("A shift this long needs a break of 20 minutes.")).toBeDefined();
    fireEvent.change(within(panel).getByLabelText("Ends"), { target: { value: "02:00" } });
    expect(within(panel).getByText("7 hours, ending the next day.")).toBeDefined();
  });

  it("counts a shift that starts after midnight on the 25th by the clock as it runs", () => {
    const panel = renderNew({ date: "2026-10-25", start: "00:00", end: "06:00" });
    expect(within(panel).getByText("7 hours.")).toBeDefined();
  });

  it("drops the hour the clocks go forward: 20:00 to 03:00 on 27 March 2027 is six hours, and needs no break", () => {
    const panel = renderNew({ date: "2027-03-27", start: "20:00", end: "03:00" });
    expect(within(panel).getByText("6 hours, ending the next day.")).toBeDefined();
    expect(within(panel).queryByText(/needs a break/u)).toBeNull();
  });
});

describe("ShiftEditor", () => {
  it("puts the shift's warnings first, and keeps one with the reason given", async () => {
    const kept = { ...MORAG_SATURDAY, revision: 2 };
    mocks.keep.mockResolvedValue(kept);
    const panel = renderEditor(MORAG_SATURDAY);
    const warnings = within(panel).getByRole("region", { name: "Warnings" });
    const form = panel.querySelector("form");
    expect(form).not.toBeNull();
    if (form !== null) expect(warnings.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(warnings).getByText("Morag Sinclair would have 9 hours between Friday's bar shift and Saturday's set-up; 11 are needed.")).toBeDefined();

    fireEvent.click(within(warnings).getByRole("button", { name: "Keep as it is…" }));
    const reason = within(warnings).getByLabelText("Why it stays as it is");
    const keepButton = within(warnings).getByRole("button", { name: "Keep, with this reason" });
    fireEvent.change(reason, { target: { value: "ok" } });
    expect(keepButton.hasAttribute("disabled")).toBe(true);
    fireEvent.change(reason, { target: { value: "Morag asked to finish Friday's bar; Monday off instead" } });
    fireEvent.click(keepButton);
    await waitFor(() => { expect(onSaved).toHaveBeenCalledWith(kept, { tone: "settled", text: "Kept, with your reason." }); });
    expect(mocks.keep).toHaveBeenCalledWith(VENUE, MORAG_SATURDAY, "short_rest", "Morag asked to finish Friday's bar; Monday off instead", undefined);
  });

  it("keeps the warning as it was read, and when it has grown since says so and keeps the reason typed", async () => {
    const nine = { ...SHORT_REST, extent: [{ about: "friday", over: 120 }] };
    const seven = { ...SHORT_REST, message: "Morag Sinclair would have 7 hours between Friday's bar shift and Saturday's set-up; 11 are needed.", extent: [{ about: "friday", over: 240 }] };
    const target = { ...MORAG_SATURDAY, issues: [nine] };
    const grown = { ...MORAG_SATURDAY, issues: [seven] };
    mocks.keep.mockRejectedValue(new ApiError(409, "This warning has changed since you read it, so it was not kept. Here is how it stands now.", "WARNING_CHANGED", grown));
    const panel = renderEditor(target);
    fireEvent.click(within(panel).getByRole("button", { name: "Keep as it is…" }));
    fireEvent.change(within(panel).getByLabelText("Why it stays as it is"), { target: { value: "Morag asked for it" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Keep, with this reason" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(mocks.keep).toHaveBeenCalledWith(VENUE, target, "short_rest", "Morag asked for it", nine.extent);
    const [shown, message] = onSaved.mock.calls[0] ?? [];
    expect(shown).toEqual(grown);
    expect(message?.tone).toBe("alert");
    expect(message?.text).toMatch(/^This warning has changed since you read it, so it was not kept\. Here is how it stands now\./u);
    expect(within(panel).getByLabelText<HTMLInputElement>("Why it stays as it is").value).toBe("Morag asked for it");
  });

  it("says a warning has changed since it was kept, by whom and why, and offers to keep it as it is now", () => {
    const before = { code: "short_rest" as const, extent: [{ about: "friday", over: 120 }], reason: "Morag asked for it", byUserId: null, byName: "Elaine MacGregor", at: "2026-10-02T09:00:00.000Z" };
    const panel = renderEditor({ ...MORAG_SATURDAY, issues: [{ ...SHORT_REST, extent: [{ about: "friday", over: 240 }], keptBefore: before }] });
    expect(within(panel).getByText("It has changed since it was kept by Elaine MacGregor: Morag asked for it")).toBeDefined();
    expect(within(panel).getByRole("button", { name: "Keep as it is…" })).toBeDefined();
  });

  it("heads a published shift's missing check as what is needed before it is worked, with nothing to keep", () => {
    const missing = {
      code: "right_to_work_missing" as const, severity: "block" as const, kept: null, short: "No right-to-work check",
      message: "Morag Sinclair has no right-to-work check recorded. This shift is already published: record the check before Morag Sinclair works it, or give it to someone else.",
    };
    const panel = renderEditor(published({ issues: [missing] }));
    const issues = within(panel).getByRole("region", { name: "Warnings" });
    expect(within(issues).getByRole("heading", { name: "Before this shift is worked" })).toBeDefined();
    expect(within(issues).getByText(missing.message)).toBeDefined();
    expect(within(issues).queryByRole("button", { name: "Keep as it is…" })).toBeNull();
    cleanup();
    const draftPanel = renderEditor(shift({ id: MORAG_SATURDAY.id, staffMemberId: CALLUM, issues: [{ ...missing, message: "Callum Reid has no right-to-work check recorded, so this shift cannot be published until one is." }] }));
    expect(within(draftPanel).getByRole("heading", { name: "Before this can be published" })).toBeDefined();
  });

  it("puts focus back on Keep as it is when the reason is put away", () => {
    const panel = renderEditor(MORAG_SATURDAY);
    fireEvent.click(within(panel).getByRole("button", { name: "Keep as it is…" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Not now" }));
    expect(document.activeElement).toBe(within(panel).getByRole("button", { name: "Keep as it is…" }));
  });

  it("sends the revision it was made from, and shows a colleague's newer change instead of overwriting it", async () => {
    const newer = { ...MORAG_SATURDAY, revision: 3, endsAt: "2026-10-10T16:00:00.000Z" };
    mocks.update.mockRejectedValue(new ApiError(409, "This shift changed a moment ago.", "SHIFT_CHANGED", newer));
    const panel = renderEditor(MORAG_SATURDAY);
    fireEvent.change(within(panel).getByLabelText("Ends"), { target: { value: "16:30" } });
    expect(within(panel).getByText("These are for the shift as saved. Save to check your changes.")).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1); });
    expect(onSaved).toHaveBeenCalledWith(newer, { tone: "alert", text: "Someone changed this shift a moment ago, so yours was not saved. Your changes are still here: look at how it stands now, then save again." });
    expect(mocks.update).toHaveBeenCalledWith(VENUE, MORAG_SATURDAY.id, expect.objectContaining({
      staffMemberId: MORAG, endsAt: "2026-10-10T15:30:00.000Z", expectedRevision: 1,
    }));
  });

  it("says the break the law asks for beside the break, and refuses a break as long as the shift", () => {
    const panel = renderEditor(shift({ id: "00000000-0000-4000-8000-0000000000b5", staffMemberId: MORAG, breakMinutes: 0 }));
    expect(within(panel).getByText("A shift this long needs a break of 20 minutes.")).toBeDefined();
    fireEvent.change(within(panel).getByLabelText("Break, minutes"), { target: { value: "450" } });
    expect(within(panel).getByText("The break must be shorter than the shift.")).toBeDefined();
    expect(within(panel).getByRole("button", { name: "Save changes" }).hasAttribute("disabled")).toBe(true);
  });

  it("asks for the longer break for someone under 18", () => {
    const week = rotaWeek({ records: [record({ id: CALLUM, displayName: "Callum Reid", turns18On: "2027-03-02" })] });
    const panel = renderEditor(shift({ id: "00000000-0000-4000-8000-0000000000b6", staffMemberId: CALLUM, breakMinutes: 20 }), { week });
    expect(within(panel).getByText("Someone under 18 needs a break of 30 minutes on a shift this long.")).toBeDefined();
  });

  it("says who is told and the notice given before a published shift is cancelled", async () => {
    const startsAt = new Date(Date.now() + 34.5 * 3_600_000).toISOString();
    const endsAt = new Date(Date.parse(startsAt) + 8 * 3_600_000).toISOString();
    const target = published({ startsAt, endsAt });
    const cancelled = { ...target, status: "cancelled" as const, revision: 3, cancelledAt: new Date().toISOString(), cancellationNoticeHours: 34 };
    mocks.cancel.mockResolvedValue(cancelled);
    const panel = renderEditor(target);
    expect(within(panel).getByText("Morag Sinclair will be told in the app of a change of person, role, time, break or room.")).toBeDefined();

    fireEvent.click(within(panel).getByRole("button", { name: "Cancel this shift…" }));
    const question = within(panel).getByText(/^Cancel .+'s shift\?$/u);
    expect(document.activeElement).toBe(question);
    expect(within(panel).getByText("Morag Sinclair will be told in the app. That is 34 hours' notice, and it is recorded.")).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel the shift" }));
    await waitFor(() => { expect(onSaved).toHaveBeenCalledWith(cancelled, { tone: "settled", text: "Cancelled. Morag Sinclair has been told in the app." }); });
    expect(mocks.cancel).toHaveBeenCalledWith(VENUE, target);
  });

  it("keeps the shift when the question is put away, with focus back on the button that asked it", () => {
    const panel = renderEditor(published());
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel this shift…" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Keep it" }));
    expect(document.activeElement).toBe(within(panel).getByRole("button", { name: "Cancel this shift…" }));
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("removes a draft nobody was told of, saying so", async () => {
    mocks.remove.mockResolvedValue(undefined);
    const panel = renderEditor(MORAG_SATURDAY);
    fireEvent.click(within(panel).getByRole("button", { name: "Remove…" }));
    expect(within(panel).getByText("Nobody has been told of it, so it simply goes.")).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(onRemoved).toHaveBeenCalledWith("Removed the draft. Nobody had been told of it."); });
    expect(mocks.remove).toHaveBeenCalledWith(VENUE, MORAG_SATURDAY);
  });

  it("starts at what an action said when it is opened after one, and closes with Escape", () => {
    const panel = renderEditor(MORAG_SATURDAY, { message: { tone: "settled", text: "Saved." } });
    expect(document.activeElement).toBe(within(panel).getByText("Saved."));
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("says of a published shift, before it is saved, whether anybody hears of the change", () => {
    const panel = renderEditor(published());
    fireEvent.change(within(panel).getByLabelText("Note"), { target: { value: "Keys from the hallkeeper" } });
    expect(within(panel).getByText("Morag Sinclair is not told of this: only a change of person, role, time, break or room is. Let them know yourself if it matters.")).toBeDefined();
    fireEvent.change(within(panel).getByLabelText("Starts"), { target: { value: "09:00" } });
    expect(within(panel).getByText("Morag Sinclair will be told in the app.")).toBeDefined();
  });

  it("never calls a person who has left the rota nobody", () => {
    const panel = renderEditor(published({ staffMemberId: "00000000-0000-4000-8000-0000000000ee" }));
    fireEvent.change(within(panel).getByLabelText("Note"), { target: { value: "Keys from the hallkeeper" } });
    expect(within(panel).getByText(/^Someone no longer on the rota is not told of this: /u)).toBeDefined();
  });

  it("asks to cancel the shift as it is recorded, whatever has been typed over it", () => {
    const panel = renderEditor(published());
    fireEvent.change(within(panel).getByLabelText("Day"), { target: { value: "2026-10-09" } });
    fireEvent.change(within(panel).getByLabelText("Who"), { target: { value: CALLUM } });
    expect(within(panel).getByText("Morag Sinclair · Saturday 10 October")).toBeDefined();
    fireEvent.click(within(panel).getByRole("button", { name: "Cancel this shift…" }));
    expect(within(panel).getByText("Cancel Saturday's shift?")).toBeDefined();
    expect(within(panel).getByText(/^Morag Sinclair will be told in the app\. .+ Your unsaved changes to it go too\.$/u)).toBeDefined();
  });

  it("says that a shift is no longer on the week, and offers nothing that would act on it", () => {
    const panel = renderEditor(MORAG_SATURDAY, { gone: true });
    expect(within(panel).getByRole("alert").textContent).toBe("This shift is no longer on this week's rota: somebody has removed it, or moved it to another week.");
    fireEvent.change(within(panel).getByLabelText("Note"), { target: { value: "Keys" } });
    expect(within(panel).getByRole("button", { name: "Save changes" }).hasAttribute("disabled")).toBe(true);
    expect(within(panel).queryByRole("button", { name: "Remove…" })).toBeNull();
  });

  it("shows what was typed on a shift that has been cancelled, and lets it go by a press", () => {
    const { rerender } = render(<Editor target={published()} />);
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Nut allergy at table 4" } });
    rerender(<Editor target={published({ status: "cancelled", cancelledAt: "2026-10-02T09:00:00.000Z", cancellationNoticeHours: 60 })} />);
    const typed = screen.getByRole("region", { name: "What you had typed" });
    expect(typed.textContent).toContain("Nut allergy at table 4");
    fireEvent.click(within(typed).getByRole("button", { name: "Let it go" }));
    expect(screen.queryByRole("region", { name: "What you had typed" })).toBeNull();
    expect(screen.queryByText("Nut allergy at table 4")).toBeNull();
  });

  it("shows the published shift's facts, and nothing to change, to someone who reads the rota", () => {
    const panel = renderEditor(published({ note: "Keys from the hallkeeper at 07:45" }), { canManage: false });
    expect(panel.querySelector("form")).toBeNull();
    expect(within(panel).getByText("08:30 to 16:00")).toBeDefined();
    expect(within(panel).getByText("Keys from the hallkeeper at 07:45")).toBeDefined();
    expect(within(panel).queryByRole("region", { name: "Warnings" })).toBeNull();
  });
});
