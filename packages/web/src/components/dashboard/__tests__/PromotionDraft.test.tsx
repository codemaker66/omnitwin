import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdPromotionActionPath, type Notification, type PromotionDraft as Draft } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { forgetAllDeskWords, hasUnsavedWords, recallWords } from "../desk-words.js";
import { NotificationCenter } from "../NotificationCenter.js";
import { draftMailto } from "../PromotionDraft.js";

// The promoted 2nd option's notice (Blake, 26 September 2026): the owner reads
// the drafted email in place, can change it, and sends it from their own
// email. Nothing here sends anything.

const mocks = vi.hoisted(() => ({ list: vi.fn(), markRead: vi.fn(), subscribe: vi.fn(), draft: vi.fn() }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: mocks.list,
  markNotificationRead: mocks.markRead,
}));
vi.mock("../../../api/diary.js", () => ({ getPromotionDraft: mocks.draft }));
vi.mock("../../../lib/requests-live.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/requests-live.js")>("../../../lib/requests-live.js");
  return { listensForFloorRequests: actual.listensForFloorRequests, subscribeRequestsLive: mocks.subscribe };
});

const sales: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000c1", name: "Sam", email: "sam@example.test",
  role: "sales", platformRole: "none", venueId: "00000000-0000-4000-8000-00000000a001",
};

const HOLD = "00000000-0000-4000-8000-00000000b0b0";

function notice(overrides: Partial<Notification> = {}): Notification {
  return {
    id: "00000000-0000-4000-8000-00000000d001",
    changeId: null,
    eventId: null,
    venueId: "00000000-0000-4000-8000-00000000a001",
    audienceRole: "sales",
    recipientUserId: sales.id,
    title: "Now 1st option: Saturday 15 June 2030, Grand Hall",
    body: "MacLeod wedding has moved up. The hold ahead of it was released by Moira Stewart.",
    severity: "attention",
    actionPath: holdPromotionActionPath("2030-06-15", HOLD),
    readAt: null,
    createdAt: "2030-05-01T09:00:00.000Z",
    ...overrides,
  };
}

const DRAFT: Draft = {
  bookingId: HOLD,
  to: { name: "Jane MacLeod", email: "jane.macleod@example.test", source: "enquiry" },
  subject: "Your date at Trades Hall: Saturday 15 June 2030, Grand Hall",
  body: "Dear Jane,\n\nYour provisional booking of the Grand Hall on Saturday 15 June 2030 is now 1st option.",
};

function Shell(): ReactElement {
  const [expanded, setExpanded] = useState(true);
  return <NotificationCenter unreadCount={1} onUnreadChanged={() => undefined} expanded={expanded} onExpandedChange={setExpanded} />;
}

/** The list closed as the menu closes it, and opened again; its trigger is the list's own. */
function closeAndOpenAgain(): void {
  const trigger = screen.getByRole("button", { name: /unread notification/u });
  fireEvent.click(trigger);
  expect(screen.queryByLabelText("Email")).toBeNull();
  fireEvent.click(trigger);
}

/** Opens the draft and writes the person's own words in it. */
async function writeOwnWords(words = "My own words"): Promise<HTMLTextAreaElement> {
  fireEvent.click(await screen.findByRole("button", { name: /Read the draft/u }));
  const body = await screen.findByLabelText<HTMLTextAreaElement>("Email");
  fireEvent.change(body, { target: { value: words } });
  return body;
}

function renderCenter(): void {
  render(<MemoryRouter><Shell /></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.subscribe.mockReturnValue(() => undefined);
  useAuthStore.setState({ user: sales });
});
afterEach(() => { cleanup(); forgetAllDeskWords(); });

describe("draftMailto", () => {
  it("carries the address, subject and body, with spaces as %20", () => {
    expect(draftMailto("jane@example.test", "Your date", "Dear Jane,\nYes & no"))
      .toBe("mailto:jane%40example.test?subject=Your%20date&body=Dear%20Jane%2C%0AYes%20%26%20no");
    expect(draftMailto(null, "S", "B")).toBe("mailto:?subject=S&body=B");
  });
});

describe("a promoted hold's notice", () => {
  it("opens the drafted email in place, with whom it goes to and what happens next", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValue(DRAFT);
    renderCenter();

    const open = await screen.findByRole("button", { name: /Read the draft: Now 1st option/u });
    expect(open.getAttribute("aria-expanded")).toBe("false");
    expect(mocks.draft).not.toHaveBeenCalled();
    fireEvent.click(open);
    expect(open.getAttribute("aria-expanded")).toBe("true");
    // The spoken name follows the visible words (WCAG 2.5.3, label in name).
    expect(open.textContent).toBe("Close the draft");
    expect(open.getAttribute("aria-label")).toMatch(/^Close the draft: Now 1st option/u);
    expect(mocks.draft).toHaveBeenCalledWith(HOLD, expect.any(AbortSignal));

    await screen.findByText("Jane MacLeod, jane.macleod@example.test (from the enquiry)");
    screen.getByText(DRAFT.subject);
    screen.getByText("Open in your email starts a new message with these words. Nothing is sent until you send it.");
    const body = screen.getByLabelText<HTMLTextAreaElement>("Email");
    expect(body.value).toBe(DRAFT.body);

    // The person's own changes are what their email opens with.
    fireEvent.change(body, { target: { value: "Dear Jane,\n\nShort note." } });
    const link = screen.getByRole("link", { name: "Open in your email" });
    expect(link.getAttribute("href")).toBe(draftMailto("jane.macleod@example.test", DRAFT.subject, "Dear Jane,\n\nShort note."));

    // Reading the draft marks nothing and sends nothing.
    expect(mocks.markRead).not.toHaveBeenCalled();
  });

  it("says when no client email is recorded, and still offers the words", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValue({ ...DRAFT, to: null });
    renderCenter();
    fireEvent.click(await screen.findByRole("button", { name: /Read the draft/u }));
    await screen.findByText(/No client email is recorded on this hold\. Add one to the enquiry/u);
    expect(screen.getByRole("link", { name: "Open in your email" }).getAttribute("href")).toMatch(/^mailto:\?subject=/u);
  });

  it("says, in the server's words, when the hold has moved on, and offers another try for anything else", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockRejectedValueOnce(new ApiError(409,
      "This hold is no longer 1st option, so there is nothing to send. Open it in the Diary to see where it stands.",
      "NOT_FIRST_OPTION"));
    renderCenter();
    fireEvent.click(await screen.findByRole("button", { name: /Read the draft/u }));
    expect((await screen.findByRole("alert")).textContent).toContain("This hold is no longer 1st option");

    mocks.draft.mockRejectedValueOnce(new Error("network"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(screen.getByRole("alert").textContent).toContain("The draft could not be prepared."); });
    mocks.draft.mockResolvedValueOnce(DRAFT);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findByLabelText<HTMLTextAreaElement>("Email")).value).toBe(DRAFT.body);
  });

  it("offers no draft on any other notification", async () => {
    mocks.list.mockResolvedValue([notice({ actionPath: "/dashboard?view=enquiries", title: "A new enquiry" })]);
    renderCenter();
    const item = (await screen.findByText("A new enquiry")).closest("li");
    if (item === null) throw new Error("notification item missing");
    expect(within(item).queryByRole("button", { name: /Read the draft/u })).toBeNull();
  });
});

describe("the words a person has changed in the drafted email", () => {
  it("are there when the menu has closed and opened again, and nobody else's when another person signs in", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValue(DRAFT);
    renderCenter();
    await writeOwnWords();
    closeAndOpenAgain();
    await waitFor(() => { expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("My own words"); });
    expect(screen.getByRole("link", { name: "Open in your email" }).getAttribute("href")).toBe(draftMailto("jane.macleod@example.test", DRAFT.subject, "My own words"));

    act(() => { useAuthStore.setState({ user: { ...sales, id: "00000000-0000-4000-8000-0000000000c2" } }); });
    expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe(DRAFT.body);
    act(() => { useAuthStore.setState({ user: sales }); });
    expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("My own words");
  });

  it("belong to their own hold: another's draft opens as it was prepared", async () => {
    const other = "00000000-0000-4000-8000-00000000b0b1";
    mocks.list.mockResolvedValue([notice(), notice({ id: "00000000-0000-4000-8000-00000000d002", title: "Now 1st option: Sunday 16 June 2030, Saloon", actionPath: holdPromotionActionPath("2030-06-16", other) })]);
    mocks.draft.mockImplementation((hold: string) => Promise.resolve({ ...DRAFT, bookingId: hold, body: `Draft for ${hold}` }));
    renderCenter();
    fireEvent.click(await screen.findByRole("button", { name: /Read the draft: Now 1st option: Saturday/u }));
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "My own words" } });
    fireEvent.click(screen.getByRole("button", { name: /Read the draft: Now 1st option: Sunday/u }));
    await waitFor(() => { expect(screen.getAllByLabelText<HTMLTextAreaElement>("Email").map((box) => box.value)).toEqual(["My own words", `Draft for ${other}`]); });
  });

  it("stay, with whom they are to, when the draft can no longer be prepared", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValueOnce(DRAFT)
      .mockRejectedValue(new ApiError(409, "This hold is no longer 1st option, so there is nothing to send.", "NOT_FIRST_OPTION"));
    renderCenter();
    await writeOwnWords();
    closeAndOpenAgain();
    expect((await screen.findByRole("alert")).textContent).toBe("This hold is no longer 1st option, so there is nothing to send. What you wrote is still here.");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("My own words");
    screen.getByText("Jane MacLeod, jane.macleod@example.test (from the enquiry)");
  });

  it("stand when the draft is prepared afresh in other words, which are said and can be taken instead", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValueOnce(DRAFT).mockResolvedValue({ ...DRAFT, body: "Dear Jane,\n\nThe Saloon, now." });
    renderCenter();
    await writeOwnWords();
    closeAndOpenAgain();
    await screen.findByText("The draft has changed since you wrote this. These are still your words.");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("My own words");
    fireEvent.click(screen.getByRole("button", { name: "Use the new draft" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("Dear Jane,\n\nThe Saloon, now.");
    expect(recallWords(sales.id, "email", HOLD)).toBeNull();
  });

  it("can be put back to the draft, and brought back, from the one button", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValue(DRAFT);
    renderCenter();
    const body = await writeOwnWords();
    const button = screen.getByRole("button", { name: "Put the draft back" });
    fireEvent.click(button);
    expect(body.value).toBe(DRAFT.body);
    expect(hasUnsavedWords(sales.id, "email", HOLD)).toBe(false);
    expect(button.textContent).toBe("Bring my words back");
    fireEvent.click(button);
    expect(body.value).toBe("My own words");
    // Written back to the very words of the draft, nothing is theirs to keep.
    fireEvent.change(body, { target: { value: DRAFT.body } });
    expect(recallWords(sales.id, "email", HOLD)).toBeNull();
    expect(screen.queryByRole("button", { name: "Put the draft back" })).toBeNull();
  });

  it("are in the person's own hands once opened in their email or copied, until they are changed again", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValue(DRAFT);
    const writeText = vi.fn().mockRejectedValueOnce(new Error("refused")).mockResolvedValue(undefined);
    // An own property shadows the environment's clipboard for this test only.
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      renderCenter();
      const body = await writeOwnWords();
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      await screen.findByText("Copy did not work here; select the words and copy them.");
      expect(hasUnsavedWords(sales.id, "email", HOLD)).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      await screen.findByText("Copied.");
      expect(hasUnsavedWords(sales.id, "email", HOLD)).toBe(false);
      fireEvent.change(body, { target: { value: "My own words, and more" } });
      expect(hasUnsavedWords(sales.id, "email", HOLD)).toBe(true);
      const link = screen.getByRole("link", { name: "Open in your email" });
      link.addEventListener("click", (event) => { event.preventDefault(); });
      fireEvent.click(link);
      expect(hasUnsavedWords(sales.id, "email", HOLD)).toBe(false);
      expect(body.value).toBe("My own words, and more");
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("keep the letters typed while the clipboard is still taking the ones before them", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValue(DRAFT);
    let took: () => void = () => undefined;
    const writeText = vi.fn(() => new Promise<void>((resolve) => { took = resolve; }));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      renderCenter();
      const body = await writeOwnWords();
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
      fireEvent.change(body, { target: { value: "My own words, and a nut allergy" } });
      await act(async () => { took(); await Promise.resolve(); });
      await screen.findByText("Copied.");
      expect(body.value).toBe("My own words, and a nut allergy");
      // The clipboard has the older ones, so these are not in the person's own hands yet.
      expect(hasUnsavedWords(sales.id, "email", HOLD)).toBe(true);
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("go only by a press that says so when the notification is marked read, and not when that fails", async () => {
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValue(DRAFT);
    mocks.markRead.mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce(undefined);
    renderCenter();
    await writeOwnWords();
    fireEvent.click(screen.getByRole("button", { name: /^Mark read: /u }));
    expect(screen.getByText("You have not sent what you wrote in its email. Marking it read lets it go.")).toBeDefined();
    expect(mocks.markRead).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Keep it: /u }));
    expect(screen.queryByText(/Marking it read lets it go/u)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Mark read: /u }));
    fireEvent.click(screen.getByRole("button", { name: /^Let it go and mark read: /u }));
    await screen.findByText("Could not mark this read. Try again.");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("My own words");
    fireEvent.click(screen.getByRole("button", { name: /^Let it go and mark read: /u }));
    await screen.findByText("Nothing waiting on you.");
    expect(recallWords(sales.id, "email", HOLD)).toBeNull();
  });

  it("are not taken by a Mark read pressed before they were written, whose answer comes late", async () => {
    let answer: () => void = () => undefined;
    mocks.list.mockResolvedValue([notice()]);
    mocks.draft.mockResolvedValue(DRAFT);
    mocks.markRead.mockReturnValueOnce(new Promise<void>((resolve) => { answer = resolve; }));
    renderCenter();
    fireEvent.click(await screen.findByRole("button", { name: /Read the draft/u }));
    const body = await screen.findByLabelText<HTMLTextAreaElement>("Email");
    fireEvent.click(screen.getByRole("button", { name: /^Mark read: /u }));
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
    fireEvent.change(body, { target: { value: "My own words" } });
    await act(async () => { answer(); await Promise.resolve(); });
    expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("My own words");
    expect(recallWords(sales.id, "email", HOLD)?.body).toBe("My own words");
    // The list, asked for again, no longer has it: it stays for the words.
    mocks.list.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" }));
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(2); });
    expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("My own words");
  });

  it("keep their notification unread when the person only looks at the hold, and listed when it is read elsewhere", async () => {
    mocks.list.mockResolvedValueOnce([notice()]).mockResolvedValue([]);
    mocks.draft.mockResolvedValue(DRAFT);
    renderCenter();
    await writeOwnWords();
    fireEvent.click(screen.getByRole("button", { name: /^View: /u }));
    expect(mocks.markRead).not.toHaveBeenCalled();
    // The list, opened again, is asked for again, and answers without it.
    fireEvent.click(screen.getByRole("button", { name: /unread notification/u }));
    await waitFor(() => { expect(mocks.list).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(screen.getByLabelText<HTMLTextAreaElement>("Email").value).toBe("My own words"); });
  });
});
