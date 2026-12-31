import { cleanup, getConfig, render, screen } from "@testing-library/react";
import { useEffect, useState, type ReactElement } from "react";
import { afterEach, expect, it } from "vitest";
import { PAGE_WAIT_MS } from "../page-waits.js";

afterEach(() => { cleanup(); });

/** An answer that a slow machine brings after the library's own second. */
function LatePage(): ReactElement {
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => { setAnswered(true); }, 1_200);
    return () => { clearTimeout(timer); };
  }, []);
  return <p>{answered ? "Answered" : "Asking"}</p>;
}

it("a page test waits five seconds for what it looks for, by the set-up of every test file", async () => {
  expect(getConfig().asyncUtilTimeout).toBe(PAGE_WAIT_MS);
  render(<LatePage />);
  expect(await screen.findByText("Answered")).toBeTruthy();
});
