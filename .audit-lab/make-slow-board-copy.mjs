// Makes a copy of the Diary board's test file, in the same folder, in which the week's board shows what the page
// hands it 40 ms after the page hands it: a board that is a tick behind its notice. Run from packages/web.
import fs from "node:fs";

const source = "src/pages/diary/__tests__/DiaryBoardPage.test.tsx";
const target = "src/pages/diary/__tests__/zz-lab-slow-board.test.tsx";
const anchor = 'import { welcomeStorageKey } from "../lib/welcome.js";\n';
const slowBoard = `
vi.mock("../components/BoardOverview.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../components/BoardOverview.js")>();
  const react = await import("react");
  const SlowBoard = (props: import("../components/BoardOverview.js").BoardOverviewProps) => {
    const [shown, setShown] = react.useState(props);
    react.useEffect(() => {
      const timer = setTimeout(() => { setShown(props); }, 40);
      return () => { clearTimeout(timer); };
    }, [props]);
    return react.createElement(original.BoardOverview, shown);
  };
  return { ...original, BoardOverview: SlowBoard };
});
`;
const text = fs.readFileSync(source, "utf8").split("\r\n").join("\n");
if (text.split(anchor).length !== 2) throw new Error("the import line the copy hangs its stand-in on is not found exactly once");
fs.writeFileSync(target, text.replace(anchor, anchor + slowBoard));
console.log("wrote " + target);
