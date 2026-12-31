import { cleanup, render } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOneAfterAnother } from "../one-after-another.js";

afterEach(cleanup);

/** A page whose photograph the browser has already: it says that it is here in the moment the page is put in place. */
function Page({ step }: { readonly step: () => void }): null {
  const oneAfterAnother = useOneAfterAnother();
  useLayoutEffect(() => { oneAfterAnother(step); }, [oneAfterAnother, step]);
  return null;
}

describe("a page that does one thing after another", () => {
  it("counts as here before its first picture can say that it has loaded", () => {
    const step = vi.fn();
    render(<Page step={step} />);
    expect(step).toHaveBeenCalledOnce();
  });
});
