import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useReadAddress } from "../use-read-address.js";

afterEach(cleanup);

describe("where a picture from the private store is shown from", () => {
  const picture = (url: string | null) => renderHook((shown: { readonly url: string | null }) => useReadAddress(shown.url), { initialProps: { url } });
  const fail = (hook: ReturnType<typeof picture>): void => { act(() => { hook.result.current.failed(); }); };

  it("keeps the first address while it answers, and goes on to the newest when it does not", () => {
    const hook = picture("first");
    hook.rerender({ url: "second" });
    expect(hook.result.current.address).toBe("first");
    fail(hook);
    expect(hook.result.current.address).toBe("second");
  });

  it("shows none once the newest has failed too, and tries the next one that comes", () => {
    const hook = picture("first");
    fail(hook);
    expect(hook.result.current.address).toBeNull();
    hook.rerender({ url: "second" });
    expect(hook.result.current.address).toBe("second");
    fail(hook);
    expect(hook.result.current.address).toBeNull();
    // The one that answers at last is kept like the first.
    hook.rerender({ url: "third" });
    hook.rerender({ url: "fourth" });
    expect(hook.result.current.address).toBe("third");
  });

  it("has none where no private store is set up, and takes one that comes later", () => {
    const hook = picture(null);
    expect(hook.result.current.address).toBeNull();
    hook.rerender({ url: "first" });
    expect(hook.result.current.address).toBe("first");
  });
});
