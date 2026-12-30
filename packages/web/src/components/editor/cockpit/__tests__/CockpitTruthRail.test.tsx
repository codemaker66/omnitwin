import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("../../../../api/truth-mode.js", () => ({ getTruthModeSummary: vi.fn() }));

const truthApi = vi.mocked(await import("../../../../api/truth-mode.js"));
const { CockpitTruthRail } = await import("../CockpitTruthRail.js");
const { useEditorStore } = await import("../../../../stores/editor-store.js");

beforeEach(() => { useEditorStore.setState({ configId: null }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("CockpitTruthRail", () => {
  it("shows SAFE fallback rows + footer and never fetches when no config is loaded", () => {
    render(<CockpitTruthRail />);
    expect(screen.getByText(/not a measured source/i)).toBeTruthy();
    expect(screen.getByText(/human review required before operational reliance/i)).toBeTruthy();
    expect(truthApi.getTruthModeSummary).not.toHaveBeenCalled();
  });
});
