import { afterEach, describe, expect, it } from "vitest";
import { AuthSessionUserSchema } from "../../api/auth.js";
import { venueTimeZone } from "../../lib/venue-zone.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";

// The venue's clock comes with the sign-in, and every staff page reads by it from its first drawing on.

const IONA: AuthUser = { id: "iona", name: "Iona Reid", email: "iona@example.test", role: "staff", platformRole: "none", venueId: "venue-ny", venueTimeZone: "America/New_York" };

afterEach(() => { useAuthStore.setState({ user: null, isAuthenticated: false }); });

describe("the venue's clock, by who is signed in", () => {
  it("is the clock of their venue before any page hears of them, and nobody's once they have left", () => {
    const heard: string[] = [];
    const stop = useAuthStore.subscribe(() => { heard.push(venueTimeZone()); });
    useAuthStore.getState().setUser(IONA);
    expect(heard[0]).toBe("America/New_York");
    heard.length = 0;
    useAuthStore.getState().setUser(null);
    expect(heard[0]).toBe("Europe/London");
    stop();
  });

  it("follows the person to another venue, and a venue whose clock was put right", () => {
    useAuthStore.getState().setUser(IONA);
    useAuthStore.getState().setUser({ ...IONA, venueTimeZone: "America/Chicago" });
    expect(venueTimeZone()).toBe("America/Chicago");
    expect(useAuthStore.getState().user?.venueTimeZone).toBe("America/Chicago");
    useAuthStore.getState().setUser({ ...IONA, venueId: "venue-glasgow", venueTimeZone: "Europe/London" });
    expect(venueTimeZone()).toBe("Europe/London");
  });

  it("takes a clock that was put right from the same person's next confirmation", () => {
    useAuthStore.getState().confirmUser(IONA);
    const held = useAuthStore.getState().user;
    useAuthStore.getState().confirmUser({ ...IONA });
    expect(useAuthStore.getState().user).toBe(held);
    useAuthStore.getState().confirmUser({ ...IONA, venueTimeZone: "America/Chicago" });
    expect([useAuthStore.getState().user?.venueTimeZone, venueTimeZone()]).toEqual(["America/Chicago", "America/Chicago"]);
  });

  it("reads the sign-in's answer with a clock, with none, and from before there was one", () => {
    const { venueTimeZone: _clock, ...before } = IONA;
    expect(AuthSessionUserSchema.parse(IONA).venueTimeZone).toBe("America/New_York");
    expect(AuthSessionUserSchema.parse({ ...IONA, venueTimeZone: null }).venueTimeZone).toBeNull();
    expect(AuthSessionUserSchema.parse(before).venueTimeZone).toBeUndefined();
  });
});
