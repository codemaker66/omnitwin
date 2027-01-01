import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CONTRACT_TERMS_CHANGED_SINCE_SEEN, type VenueContractTerms } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { forgetAllDeskWords, forgetDeskWords, recallWords, unsavedWordsNamed } from "../../desk-words.js";
import { ContractTermsSettings } from "../ContractTermsSettings.js";

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock("../../../../api/agreements.js", async (importOriginal) => ({
  // What a refusal carries is read by the page's own reader.
  termsFromRefusal: (await importOriginal<typeof import("../../../../api/agreements.js")>()).termsFromRefusal,
  getVenueContractTerms: api.get, saveVenueContractTerms: api.save,
}));

// ---------------------------------------------------------------------------
// The venue's own terms in Venue settings: what a save does is said before
// it, a colleague's newer terms are never put aside unseen, and words typed
// are kept whatever becomes of the save.
// ---------------------------------------------------------------------------

const VENUE = "2f1e0d9c-8b7a-4c6d-9e5f-4a3b2c1d0e9f";
const CATHERINE: AuthUser = { id: "u1", email: "catherine@example.test", role: "manager", platformRole: "none", venueId: VENUE, name: "Catherine Tait" };
const NONE: VenueContractTerms = { terms: null, revision: 0, updatedAt: null, updatedBy: null };
const kept = (terms: string | null, revision: number, updatedBy = "Catherine Tait"): VenueContractTerms =>
  ({ terms, revision, updatedAt: "2026-10-27T14:05:00.000Z", updatedBy });
const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const refusal = (now: VenueContractTerms): ApiError =>
  new ApiError(409, "The terms were changed after this page read them. Nothing was saved.", CONTRACT_TERMS_CHANGED_SINCE_SEEN, now);

const box = (): HTMLTextAreaElement => screen.getByTestId<HTMLTextAreaElement>("venue-terms");
const save = (): HTMLElement => screen.getByTestId("venue-terms-save");
const type = (words: string): void => { fireEvent.change(box(), { target: { value: words } }); };
const notices = (): readonly string[] => useToastStore.getState().toasts.map((toast) => toast.message);
const open = async (canEdit = true) => {
  const shown = render(<ContractTermsSettings venueId={VENUE} canEdit={canEdit} />);
  await waitFor(() => { expect(screen.queryByText(/Reading the venue/u)).toBeNull(); });
  return shown;
};

beforeEach(() => {
  api.get.mockReset();
  api.save.mockReset();
  useAuthStore.getState().setUser(CATHERINE);
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  useToastStore.setState({ toasts: [] });
  useAuthStore.getState().setUser(null);
});

describe("the venue's own terms", () => {
  it("says before the press that every acceptance prepares an agreement from now on, and saves from the revision shown", async () => {
    api.get.mockResolvedValue(NONE);
    await open();
    expect(screen.getByText("The venue has not kept any terms here yet.")).toBeTruthy();
    expect(screen.getByTestId("venue-terms-does").textContent).toContain("no agreement prepares itself");
    expect(save().getAttribute("aria-disabled")).toBe("true");
    type("  1. A deposit holds the date.\n");
    const does = "agreement is prepared from these terms the moment a client accepts a proposal with a price, and the client can sign it on their link. "
      + "Agreements already prepared stay as they are. Accepted proposals with a price and no agreement yet are counted on the Proposals desk under Agreement not signed, and their agreements can be prepared there.";
    expect(screen.getByTestId("venue-terms-does").textContent).toBe(`Once saved, an ${does}`);
    api.save.mockResolvedValue(kept("1. A deposit holds the date.", 1));
    fireEvent.click(save());
    await waitFor(() => { expect(screen.getByText("Last saved by Catherine Tait, Tue 27 Oct, 14:05.")).toBeTruthy(); });
    expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { terms: "1. A deposit holds the date.", revision: 0 });
    expect(box().value).toBe("1. A deposit holds the date.");
    // Saved, it is so already.
    expect(screen.getByTestId("venue-terms-does").textContent).toBe(`An ${does}`);
    expect(unsavedWordsNamed("u1")).toEqual([]);
    expect(notices()).toEqual(["The venue's terms for agreements are saved"]);
  });

  it("says what keeping none does, on the button too", async () => {
    api.get.mockResolvedValue(kept("1. A deposit holds the date.", 3));
    await open();
    type("   ");
    expect(screen.getByTestId("venue-terms-does").textContent).toContain("no agreement prepares itself from now on");
    expect(save().textContent).toBe("Keep no terms");
    api.save.mockResolvedValue(kept(null, 4));
    fireEvent.click(save());
    await waitFor(() => { expect(api.save).toHaveBeenCalledExactlyOnceWith(VENUE, { terms: null, revision: 3 }); });
  });

  it("sends nothing when nothing has changed, and once for two presses", async () => {
    api.get.mockResolvedValue(kept("One", 1));
    await open();
    fireEvent.click(save());
    expect(api.save).not.toHaveBeenCalled();
    type("Two");
    api.save.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(save());
    fireEvent.click(save());
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(save().textContent).toBe("Saving the terms…");
    expect(box().readOnly).toBe(true);
  });

  it("shows a colleague's newer terms beside the person's own when a save is refused, and saves over them only once they have chosen", async () => {
    api.get.mockResolvedValue(kept("One", 1));
    await open();
    type("Mine");
    api.save.mockRejectedValueOnce(refusal(kept("Theirs", 2, "Ada Fraser")));
    fireEvent.click(save());
    const question = await screen.findByTestId("saved-or-yours");
    expect(question.textContent).toContain("These terms were changed elsewhere");
    expect(question.textContent).toContain("Theirs");
    expect(question.textContent).toContain("Mine");
    expect(document.activeElement).toBe(question);
    // Nothing goes while the question stands.
    fireEvent.click(save());
    expect(api.save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Keep mine: Terms for agreements" }));
    expect(document.activeElement).toBe(save());
    expect(box().value).toBe("Mine");
    api.save.mockResolvedValue(kept("Mine", 3));
    fireEvent.click(save());
    await waitFor(() => { expect(api.save).toHaveBeenLastCalledWith(VENUE, { terms: "Mine", revision: 2 }); });
  });

  it("takes the colleague's terms when the person says so", async () => {
    api.get.mockResolvedValue(kept("One", 1));
    await open();
    type("Mine");
    api.save.mockRejectedValue(refusal(kept("Theirs", 2, "Ada Fraser")));
    fireEvent.click(save());
    fireEvent.click(await screen.findByRole("button", { name: "Use what is saved: Terms for agreements" }));
    expect(box().value).toBe("Theirs");
    expect(screen.getByText("Last saved by Ada Fraser, Tue 27 Oct, 14:05.")).toBeTruthy();
    expect(document.activeElement?.textContent).toBe("Terms for agreements");
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });
});

describe("a save to an API that has no such route yet", () => {
  it("says that waiting helps, and keeps the words to save again", async () => {
    api.get.mockResolvedValue(kept("One", 1));
    await open();
    type("Two");
    api.save.mockRejectedValue(new ApiError(404, `Route PUT /venues/${VENUE}/contract-terms not found.`, "NOT_FOUND"));
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain(
      "This save did not go through, and your words are still here. Venviewer is being updated and cannot do this just yet. Try again in a few minutes.");
    expect(box().value).toBe("Two");
    api.save.mockResolvedValue(kept("Two", 2));
    fireEvent.click(save());
    await waitFor(() => { expect(api.save).toHaveBeenLastCalledWith(VENUE, { terms: "Two", revision: 1 }); });
  });
});

describe("a save whose answer never came", () => {
  it("is found on record when the terms are read again", async () => {
    api.get.mockResolvedValueOnce(kept("One", 1)).mockResolvedValue(kept("Two", 2));
    await open();
    type("Two");
    api.save.mockRejectedValue(LOST);
    fireEvent.click(save());
    await waitFor(() => { expect(notices()).toEqual(["The venue's terms for agreements are saved"]); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("is said not to be there, with the words kept to save again", async () => {
    api.get.mockResolvedValue(kept("One", 1));
    await open();
    type("Two");
    api.save.mockRejectedValue(LOST);
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("We could not confirm that save.");
    expect(box().value).toBe("Two");
    api.save.mockResolvedValue(kept("Two", 2));
    fireEvent.click(save());
    await waitFor(() => { expect(api.save).toHaveBeenLastCalledWith(VENUE, { terms: "Two", revision: 1 }); });
  });

  it("claims neither when the terms cannot be read again", async () => {
    api.get.mockResolvedValueOnce(kept("One", 1)).mockRejectedValue(LOST);
    await open();
    type("Two");
    api.save.mockRejectedValue(LOST);
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("We cannot tell whether that was saved");
    expect(box().value).toBe("Two");
  });
});

describe("words not yet saved", () => {
  it("are there when the page is opened again, beside terms a colleague saved meanwhile", async () => {
    api.get.mockResolvedValueOnce(kept("One", 1)).mockResolvedValue(kept("Theirs", 2, "Ada Fraser"));
    const first = await open();
    type("Mine");
    first.unmount();
    expect(unsavedWordsNamed("u1")).toEqual(["the venue's terms for agreements"]);
    await open();
    expect(box().value).toBe("Mine");
    expect(screen.getByTestId("saved-or-yours").textContent).toContain("Theirs");
  });

  it("are not taken away by an older answer than the save they made", async () => {
    api.get.mockResolvedValue(kept("One", 1));
    const first = await open();
    type("Two");
    api.save.mockResolvedValue(kept("Two", 2));
    fireEvent.click(save());
    await waitFor(() => { expect(recallWords("u1", "terms", VENUE)?.from.revision).toBe(2); });
    first.unmount();
    // Read before that save was stored, and answered after it.
    await open();
    expect(box().value).toBe("Two");
  });

  it("are told of in a notice of the person's own when the save fails after the page was left", async () => {
    api.get.mockResolvedValue(kept("One", 1));
    const shown = await open();
    type("Two");
    let refuse: (error: unknown) => void = () => undefined;
    api.save.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
    fireEvent.click(save());
    shown.unmount();
    await act(async () => { refuse(new ApiError(403, "Insufficient permissions", "FORBIDDEN")); await Promise.resolve(); });
    await waitFor(() => { expect(notices()).toEqual(["The venue's terms for agreements: The venue's administrators and managers set these terms. Nothing has changed."]); });
    await open();
    expect(box().value).toBe("Two");
  });

  it("let go at Sign Out stay gone, though a save of them ends afterwards", async () => {
    api.get.mockResolvedValue(kept("One", 1));
    const shown = await open();
    type("Two");
    let answer: (terms: VenueContractTerms) => void = () => undefined;
    api.save.mockReturnValue(new Promise<VenueContractTerms>((resolve) => { answer = resolve; }));
    fireEvent.click(save());
    shown.unmount();
    forgetDeskWords("u1");
    await act(async () => { answer(kept("Two", 2)); await Promise.resolve(); });
    expect(recallWords("u1", "terms", VENUE)).toBeNull();
  });
});

describe("the rest of the commercial team", () => {
  it("reads the terms, who saved them and who may change them, with nothing to press", async () => {
    api.get.mockResolvedValue(kept("1. A deposit holds the date.\n2. No smoke machines.", 2));
    await open(false);
    expect(screen.getByTestId("contract-terms-text").textContent).toBe("1. A deposit holds the date.\n2. No smoke machines.");
    expect(screen.getByText("The venue's administrators and managers set these terms.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(recallWords("u1", "terms", VENUE)).toBeNull();
  });
});

describe("terms that cannot be read", () => {
  it("are said not to have been, and offer nothing to write over them", async () => {
    api.get.mockRejectedValueOnce(new ApiError(404, "Not found", "NOT_FOUND")).mockResolvedValue(kept("One", 1));
    await open();
    expect(screen.getByRole("alert").textContent).toBe("The venue’s terms could not be read.");
    expect(screen.queryByTestId("venue-terms")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(box().value).toBe("One"); });
  });
});
