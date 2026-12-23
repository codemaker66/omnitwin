import { beforeEach, describe, expect, it } from "vitest";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import { useToastStore } from "../toast-store.js";

// ---------------------------------------------------------------------------
// A notice that stays until dismissed holds a person's own work: a deal's name
// and the figure they typed. Whoever signs out, or is replaced by another
// person, takes their notices with them, so the next person at a shared
// computer never sees one.
// ---------------------------------------------------------------------------

function person(id: string, role = "sales"): AuthUser {
  return { id, email: "", role, platformRole: "none", venueId: "v1", name: "" };
}

function notices(): readonly string[] {
  return useToastStore.getState().toasts.map((toast) => toast.message);
}

const NOTICE = "Henderson wedding: the value £15,000 was not saved. It was changed elsewhere; open the deal to see what was saved.";

beforeEach(() => {
  useAuthStore.getState().logout();
  useToastStore.setState({ toasts: [] });
});

describe("a person's notices leave with them", () => {
  it("leaves no staying notice once the person signs out", () => {
    useAuthStore.getState().setUser(person("u1"));
    useToastStore.getState().addToast(NOTICE, "error", { stay: true });
    useToastStore.getState().addToast("Saved", "success");
    expect(notices()).toHaveLength(2);
    useAuthStore.getState().logout();
    expect(notices()).toEqual([]);
  });

  it("leaves none when the sign-in provider ends the session, or another person signs in", () => {
    useAuthStore.getState().setUser(person("u1"));
    useToastStore.getState().addToast(NOTICE, "error", { stay: true });
    useAuthStore.getState().setUser(null);
    expect(notices()).toEqual([]);

    useAuthStore.getState().setUser(person("u1"));
    useToastStore.getState().addToast(NOTICE, "error", { stay: true });
    useAuthStore.getState().setUser(person("u2", "hallkeeper"));
    expect(notices()).toEqual([]);
  });

  it("keeps them through an access check that fails for the same person, who finds them on their return", () => {
    useAuthStore.getState().setUser(person("u1"));
    useToastStore.getState().addToast(NOTICE, "error", { stay: true });
    useAuthStore.getState().beginAccessCheck("", "identity-1");
    useAuthStore.getState().failAccessCheck("The connection dropped.", false);
    expect(notices()).toEqual([NOTICE]);
    useAuthStore.getState().setUser(person("u1"));
    expect(notices()).toEqual([NOTICE]);
  });

  it("leaves none when a different person is confirmed after a failed check, or the failed check ends in sign-out", () => {
    useAuthStore.getState().setUser(person("u1"));
    useToastStore.getState().addToast(NOTICE, "error", { stay: true });
    useAuthStore.getState().failAccessCheck("The connection dropped.", false);
    useAuthStore.getState().setUser(person("u2", "hallkeeper"));
    expect(notices()).toEqual([]);

    useToastStore.getState().addToast(NOTICE, "error", { stay: true });
    useAuthStore.getState().failAccessCheck("The connection dropped.", false);
    useAuthStore.getState().logout();
    expect(notices()).toEqual([]);
  });

  it("drops a notice that arrives after its person signed out, so the next person who signs in never sees it", () => {
    // A save was still out when the person signed out; its answer lands now.
    useAuthStore.getState().setUser(person("u1"));
    useAuthStore.getState().logout();
    useToastStore.getState().addToast(NOTICE, "error", { stay: true, person: "u1" });
    expect(notices()).toEqual([]);
    useAuthStore.getState().setUser(person("u2", "hallkeeper"));
    expect(notices()).toEqual([]);
  });

  it("shows a notice only to the person who raised it", () => {
    useAuthStore.getState().setUser(person("u1"));
    useToastStore.getState().addToast(NOTICE, "error", { stay: true, person: "u1" });
    expect(notices()).toEqual([NOTICE]);

    // Replaced by another person, the first's answer lands.
    useAuthStore.getState().setUser(person("u2", "hallkeeper"));
    useToastStore.getState().addToast(NOTICE, "error", { stay: true, person: "u1" });
    expect(notices()).toEqual([]);
    // And one raised with nobody signed in is shown to nobody.
    useAuthStore.getState().logout();
    useToastStore.getState().addToast(NOTICE, "error", { stay: true, person: null });
    expect(notices()).toEqual([]);
  });

  it("drops a notice that names no person and arrives after the person signed out, so the next person who signs in never sees it", () => {
    // A request made while they were signed in fails late; its notice names a layout, not whose work it was.
    const LATE = "Reception Room review pack: Approval did not save. The layout has not been approved and nobody was emailed.";
    useAuthStore.getState().setUser(person("u1"));
    useAuthStore.getState().logout();
    useToastStore.getState().addToast(LATE, "error");
    expect(notices()).toEqual([]);
    useAuthStore.getState().setUser(person("u2", "hallkeeper"));
    expect(notices()).toEqual([]);
  });

  it("drops a notice that names no person when nobody has signed in at all", () => {
    useToastStore.getState().addToast("Failed to load enquiries", "error");
    useToastStore.getState().addToast("Venue settings saved", "success", { stay: true });
    expect(notices()).toEqual([]);
    useAuthStore.getState().setUser(person("u1"));
    expect(notices()).toEqual([]);
  });

  it("shows a notice that names no person to whoever is signed in when it is raised, beside one named for that person", () => {
    useAuthStore.getState().setUser(person("u1"));
    useToastStore.getState().addToast("Venue settings saved", "success");
    useToastStore.getState().addToast(NOTICE, "error", { stay: true, person: "u1" });
    expect(notices()).toEqual(["Venue settings saved", NOTICE]);
    // And takes them all away together when that person signs out.
    useAuthStore.getState().logout();
    expect(notices()).toEqual([]);
  });

  it("shows a notice that arrives after its own person signed out and in again", () => {
    useAuthStore.getState().setUser(person("u1"));
    useAuthStore.getState().logout();
    useAuthStore.getState().setUser(person("u1"));
    useToastStore.getState().addToast(NOTICE, "error", { stay: true, person: "u1" });
    expect(notices()).toEqual([NOTICE]);
  });

  it("keeps them while the same person is confirmed again behind the page", () => {
    const signedIn = person("u1");
    useAuthStore.getState().setUser(signedIn);
    useToastStore.getState().addToast(NOTICE, "error", { stay: true });
    useAuthStore.getState().confirmUser({ ...signedIn });
    useAuthStore.getState().setUser(signedIn);
    expect(notices()).toEqual([NOTICE]);
  });
});
