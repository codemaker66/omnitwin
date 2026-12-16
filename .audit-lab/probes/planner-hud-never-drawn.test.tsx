import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// Run on the default branch's App.tsx: is the planner's spatial HUD (the "layout summary") ever drawn?
// The real App and the real PlannerCockpit render; App's other children and the cockpit's heavy docks
// are stand-ins, and the HUD is a marker, so what is asked is only whether App asks for the HUD.

vi.mock("../../PlannerSpatialHud.js", () => ({ PlannerSpatialHud: () => <div data-testid="hud-marker" /> }));
vi.mock("../../PlannerScene.js", () => ({ PlannerScene: () => <div data-testid="stub-scene" /> }));
vi.mock("../../VerticalToolbox.js", () => ({ VerticalToolbox: () => <div data-testid="stub-toolbox" /> }));
vi.mock("../../PlannerCommandDeck.js", () => ({ PlannerCommandDeck: () => <div data-testid="stub-command-deck" /> }));
vi.mock("../../PlacementNotice.js", () => ({ PlacementNotice: () => null }));
vi.mock("../../DoorClearNotice.js", () => ({ DoorClearNotice: () => null }));
vi.mock("../../../SectionSlider.js", () => ({ SectionSlider: () => null }));
vi.mock("../../../MeasurementOverlay.js", () => ({ MeasurementOverlay: () => null }));
vi.mock("../../../PlacementHint.js", () => ({ PlacementHint: () => null }));
vi.mock("../../../MarkupPersistence.js", () => ({ MarkupPersistence: () => null }));
vi.mock("../../../ChairCountDialog.js", () => ({ ChairCountDialog: () => null }));
vi.mock("../../../CameraReferenceComposer.js", () => ({ CameraReferenceComposer: () => null, CameraReferenceHeightSwitch: () => null }));
vi.mock("../FurnitureInspectionDock.js", () => ({ GeneratedFurnitureProxyBadge: () => null }));
vi.mock("../../../../hooks/use-planner-room-dimensions.js", () => ({ usePlannerRoomDimensions: () => undefined }));
// The cockpit's docks, as PlannerCockpit.test.tsx stands them in.
vi.mock("../ReferenceRoomHeader.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../ReferenceRoomHeader.js")>(),
  ReferenceRoomHeader: () => <header data-testid="stub-room-header" />,
}));
vi.mock("../CockpitRightDock.js", () => ({ CockpitRightDock: () => <aside /> }));
vi.mock("../CockpitBottom.js", () => ({ CockpitBottom: () => <footer /> }));
vi.mock("../LensSheet.js", () => ({ LensSheet: () => <div /> }));
vi.mock("../WhenRibbon.js", () => ({ WhenRibbon: () => <aside /> }));

const { App } = await import("../../../../App.js");
const { PlannerCockpit } = await import("../PlannerCockpit.js");

const NARROW = "(max-width: 640px)";
const TOUCH = "(hover: none) and (pointer: coarse)";
const realMatchMedia = window.matchMedia;

function media(narrow: boolean, touch: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string): MediaQueryList => ({
      matches: query === NARROW ? narrow : query === TOUCH ? touch : false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

afterEach(() => {
  cleanup();
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: realMatchMedia });
});

function sources(): readonly { readonly file: string; readonly text: string }[] {
  const out: { file: string; text: string }[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "__tests__") walk(full); continue; }
      if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) continue;
      out.push({ file: path.relative(process.cwd(), full).split(path.sep).join("/"), text: readFileSync(full, "utf8") });
    }
  };
  walk(path.resolve("src"));
  return out;
}

const COMBOS: readonly (readonly [boolean, boolean])[] = [[false, false], [true, false], [false, true], [true, true]];

describe("the planner's spatial HUD on the default branch", () => {
  it("is mounted by App alone, App by PlannerCockpit alone, and PlannerCockpit by EditorPage alone", () => {
    const all = sources();
    expect(all.filter(({ text }) => /from "[./]+\/PlannerSpatialHud\.js"/.test(text)).map(({ file }) => file)).toEqual(["src/App.tsx"]);
    expect(all.filter(({ text }) => /from "[./]+\/App\.js"/.test(text)).map(({ file }) => file)).toEqual(["src/components/editor/cockpit/PlannerCockpit.tsx"]);
    expect(all.filter(({ text }) => text.includes("<PlannerCockpit")).map(({ file }) => file)).toEqual(["src/pages/EditorPage.tsx"]);
    const editor = all.find(({ file }) => file === "src/pages/EditorPage.tsx")?.text ?? "";
    expect(editor).toContain("const isNarrow = useIsNarrowViewport();");
    expect(editor).toContain("const isTouch = useIsCoarsePointer();");
    expect(editor).toContain("const mobile = isNarrow || isTouch;");
    expect(editor).toContain("<PlannerCockpit mobile={mobile}");
    const cockpit = all.find(({ file }) => file === "src/components/editor/cockpit/PlannerCockpit.tsx")?.text ?? "";
    expect(cockpit).toContain("<Editor3D compactDesktop={!mobile} />");
  });

  it.each(COMBOS)("is not drawn by the cockpit, narrow %s and touch %s, with the rule EditorPage uses", (narrow, touch) => {
    media(narrow, touch);
    const mobile = narrow || touch;
    render(<PlannerCockpit mobile={mobile} />);
    expect(screen.getByTestId("stub-toolbox")).toBeTruthy();
    expect(screen.queryByTestId("hud-marker")).toBeNull();
  });

  it("is drawn by App only when told the desktop is not compact on a wide pointer screen, which the cockpit never says", () => {
    for (const [narrow, touch] of COMBOS) {
      for (const compactDesktop of [false, true]) {
        media(narrow, touch);
        render(<App compactDesktop={compactDesktop} />);
        const drawn = screen.queryByTestId("hud-marker") !== null;
        expect(drawn, `narrow ${String(narrow)}, touch ${String(touch)}, compactDesktop ${String(compactDesktop)}`).toBe(!narrow && !touch && !compactDesktop);
        cleanup();
      }
    }
  });
});
