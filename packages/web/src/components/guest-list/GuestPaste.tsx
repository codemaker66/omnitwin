import { useId, useMemo, useState, type ReactElement, type Ref } from "react";
import { parsePaste, takeNames, type ColumnPick, type ParsedPaste, type TakenGuest } from "../../lib/guest-list/parse-paste.js";
import { CHOOSE_NAMES, COLUMNS_READ_AGAIN, counted, foundWords, HEADING_READ, leftOutWords, longLinesWords } from "./words.js";

// ---------------------------------------------------------------------------
// Adding guests by pasting a list. The planner pastes into the box (nothing is
// read from the clipboard by script); the reader's guesses (a heading row, and
// which columns hold the name, a second name and the party) are shown for the
// planner to correct; what will be taken is said in counts before anything is
// added. Only names and parties are handed on: every other column stays here.
// But for a list downloaded from this page, whose tables and seats come too.
//
// The planner's own answers outlast an edit of the text (a spelling put right,
// a guest typed at the end). They go when they can no longer mean the same: a
// column they chose is not there, or other text has taken this text's place.
// The page then says so.
// ---------------------------------------------------------------------------

export type PastedGuest = TakenGuest;

export interface GuestPasteProps {
  /** How many more guests the list can take. */
  readonly roomLeft: number;
  readonly onAdd: (guests: readonly PastedGuest[]) => void;
  /** Given when the list already has guests: the box can then be closed. */
  readonly onClose?: () => void;
  readonly boxRef?: Ref<HTMLTextAreaElement>;
}

/** How much of a cell a column's choice shows, in characters. */
const SAMPLE_MAX = 28;
/** How much of the line read as the heading is shown: enough to know a guest from a heading, however many columns the sheet has. */
const HEADING_MAX = 200;

function sample(text: string, max = SAMPLE_MAX): string {
  const characters = Array.from(text);
  return characters.length > max ? `${characters.slice(0, max).join("").trimEnd()}…` : text;
}

function columnNumber(value: string): number | null {
  return value === "" ? null : Number(value);
}

/** What the planner has answered for themselves; null follows the reader's guess. */
interface Answers {
  readonly heading: boolean | null;
  readonly commasDivide: boolean | null;
  readonly pick: ColumnPick | null;
}

const NO_ANSWERS: Answers = { heading: null, commasDivide: null, pick: null };

function read(text: string, { heading, commasDivide }: Answers): ParsedPaste {
  return parsePaste(text, {
    ...(heading === null ? {} : { header: heading }),
    ...(commasDivide === null ? {} : { commasDivide }),
  });
}

/** Whether `after` is `before` with an edit in it, not other text in its place: at least half of the shorter is unchanged. */
function isEdit(before: string, after: string): boolean {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return (start + end) * 2 >= shorter;
}

/** Whether every column of `pick` is there in `parsed`. */
function stillThere(pick: ColumnPick, parsed: ParsedPaste): boolean {
  return [pick.nameColumn, pick.secondNameColumn, pick.partyColumn].every((column) => column === null || column < parsed.columnCount);
}

export function GuestPaste({ roomLeft, onAdd, onClose, boxRef }: GuestPasteProps): ReactElement {
  const id = useId();
  const [text, setText] = useState("");
  const [answers, setAnswers] = useState<Answers>(NO_ANSWERS);
  /** The planner had answered, and the text changed so much that their answers went. */
  const [readAgain, setReadAgain] = useState(false);

  const parsed = useMemo(() => read(text, answers), [text, answers]);
  const firstRow = useMemo(() => read(text, { ...answers, heading: false }).rows[0] ?? [], [text, answers]);
  const chosen: ColumnPick = answers.pick ?? {
    nameColumn: parsed.nameColumn,
    secondNameColumn: parsed.secondNameColumn,
    secondFirst: false,
    partyColumn: parsed.partyColumn,
  };
  const taken = takeNames(parsed, chosen, roomLeft);
  const leftOut = leftOutWords(taken.skipped);
  const pasted = text.trim() !== "";
  /** The first guest exactly as Add will add it, shown under the column choices. */
  const firstGuest = parsed.columnCount >= 2 ? taken.guests[0] : undefined;
  /** The first line as it was pasted, where the reader itself took it for the heading: the planner has not been asked. */
  const headingRead = answers.heading === null ? parsed.headingLine : null;
  const twoNameColumns = chosen.nameColumn !== null && chosen.secondNameColumn !== null && chosen.secondNameColumn !== chosen.nameColumn;
  /** A line with a comma in it, as Add will add it: one name, where the commas do not divide the columns. */
  const commaName = parsed.commas === "in-names" ? taken.guests.find((guest) => guest.name.includes(",")) : undefined;

  /** A guest as Add will add them: the party too, where a column is chosen for it. */
  const asAdded = (guest: TakenGuest): string =>
    `${guest.name}${chosen.partyColumn === null ? "" : `, party: ${guest.party === "" ? "none" : guest.party}`}`;

  const columns = Array.from({ length: parsed.columnCount }, (_, at) => at);
  const columnLabel = (at: number): string => {
    const cell = sample(firstRow[at] ?? "");
    const number = `Column ${String(at + 1)}`;
    if (cell === "") return number;
    return parsed.hadHeader ? `${number}: ${cell}` : `${number}, such as ${cell}`;
  };

  const answer = (next: Partial<Answers>): void => {
    setAnswers({ ...answers, ...next });
    setReadAgain(false);
  };

  const pickColumns = (next: Partial<ColumnPick>): void => {
    answer({ pick: { ...chosen, ...next } });
  };

  const changeText = (next: string): void => {
    const answered = answers.heading !== null || answers.commasDivide !== null || answers.pick !== null;
    const hold = !answered || (isEdit(text, next) && (answers.pick === null || stillThere(answers.pick, read(next, answers))));
    setText(next);
    if (!hold) setAnswers(NO_ANSWERS);
    if (next.trim() === "") setReadAgain(false);
    else if (!hold) setReadAgain(true);
  };

  const add = (): void => {
    onAdd(taken.guests);
    setText("");
    setAnswers(NO_ANSWERS);
    setReadAgain(false);
  };

  return (
    <section className="gl-paste" aria-labelledby={`${id}-title`}>
      <div className="gl-paste__head">
        <h2 className="gl-section-title" id={`${id}-title`}>Add guests</h2>
        {onClose !== undefined && (
          <button type="button" className="gl-button gl-button--quiet" onClick={onClose}>Close</button>
        )}
      </div>

      <div className="gl-field">
        <label className="gl-field__label" htmlFor={`${id}-box`}>Paste the names</label>
        <p className="gl-field__hint" id={`${id}-hint`}>
          Copy them from a spreadsheet, a document or an email, one guest a line, and paste them here. Other columns stay on your computer. A list downloaded from this page brings its tables and seats back too.
        </p>
        <textarea
          ref={boxRef}
          id={`${id}-box`}
          className="gl-paste__box"
          rows={8}
          value={text}
          spellCheck={false}
          autoComplete="off"
          aria-describedby={`${id}-hint`}
          onChange={(event) => { changeText(event.target.value); }}
        />
      </div>

      {/* Always on the page, so that what appears in it is read out. Counts and fixed words only, never a name. */}
      <div className="gl-paste__status" role="status" aria-atomic="true">
        {pasted && (
          <p className="gl-paste__words">
            {chosen.nameColumn === null ? CHOOSE_NAMES : foundWords(taken.guests.length, taken.droppedColumns, taken.guests.some((guest) => guest.table !== undefined))}
          </p>
        )}
        {pasted && leftOut !== null && <p className="gl-paste__left-out">{leftOut}</p>}
        {parsed.longRows.length > 0 && <p className="gl-paste__left-out">{longLinesWords(parsed.longRows.length)}</p>}
        {pasted && readAgain && <p className="gl-paste__left-out">{COLUMNS_READ_AGAIN}</p>}
        {headingRead !== null && <p className="gl-paste__left-out">{HEADING_READ}</p>}
      </div>

      {pasted && (
        <div className="gl-paste__found">
          <label className="gl-check">
            <input
              type="checkbox"
              checked={parsed.hadHeader}
              aria-describedby={headingRead === null ? undefined : `${id}-heading-line`}
              onChange={(event) => { answer({ heading: event.target.checked }); }}
            />
            <span>The first row is a heading</span>
          </label>
          {headingRead !== null && (
            <p className="gl-paste__example gl-paste__line" id={`${id}-heading-line`} translate="no">{`The first line, as it was pasted: ${sample(headingRead, HEADING_MAX)}`}</p>
          )}

          {parsed.commas !== null && (
            <label className="gl-check">
              <input
                type="checkbox"
                checked={parsed.commas === "divide"}
                onChange={(event) => { answer({ commasDivide: event.target.checked, pick: null }); }}
              />
              <span>Commas divide the columns</span>
            </label>
          )}
          {commaName !== undefined && (
            <p className="gl-paste__example" translate="no">{`A line with a comma will be added as one name: ${commaName.name}`}</p>
          )}

          {taken.fromLongRow !== undefined && (
            <p className="gl-paste__example" translate="no">{`A line with more commas than the heading will be added as: ${asAdded(taken.fromLongRow)}`}</p>
          )}

          {parsed.columnCount >= 2 && (
            <div className="gl-paste__columns">
              <div className="gl-field">
                <label className="gl-field__label" htmlFor={`${id}-name`}>Name</label>
                <select
                  id={`${id}-name`}
                  className="gl-select"
                  value={chosen.nameColumn === null ? "" : String(chosen.nameColumn)}
                  onChange={(event) => { pickColumns({ nameColumn: columnNumber(event.target.value) }); }}
                >
                  {chosen.nameColumn === null && <option value="">Choose a column</option>}
                  {columns.map((at) => <option key={at} value={String(at)}>{columnLabel(at)}</option>)}
                </select>
              </div>
              <div className="gl-field">
                <label className="gl-field__label" htmlFor={`${id}-second`}>Second name</label>
                <select
                  id={`${id}-second`}
                  className="gl-select"
                  value={chosen.secondNameColumn === null ? "" : String(chosen.secondNameColumn)}
                  onChange={(event) => { pickColumns({ secondNameColumn: columnNumber(event.target.value) }); }}
                >
                  <option value="">None</option>
                  {columns.map((at) => <option key={at} value={String(at)}>{columnLabel(at)}</option>)}
                </select>
              </div>
              <div className="gl-field">
                <label className="gl-field__label" htmlFor={`${id}-party`}>Party</label>
                <select
                  id={`${id}-party`}
                  className="gl-select"
                  value={chosen.partyColumn === null ? "" : String(chosen.partyColumn)}
                  onChange={(event) => { pickColumns({ partyColumn: columnNumber(event.target.value) }); }}
                >
                  <option value="">None</option>
                  {columns.map((at) => <option key={at} value={String(at)}>{columnLabel(at)}</option>)}
                </select>
              </div>
            </div>
          )}

          {parsed.columnCount >= 2 && (firstGuest !== undefined || twoNameColumns) && (
            <div className="gl-paste__first">
              {firstGuest !== undefined && (
                <p className="gl-paste__words" translate="no">
                  {`The first guest will be added as: ${asAdded(firstGuest)}`}
                </p>
              )}
              {twoNameColumns && (
                <button
                  type="button"
                  className="gl-button gl-button--quiet"
                  aria-pressed={chosen.secondFirst}
                  onClick={() => { pickColumns({ secondFirst: !chosen.secondFirst }); }}
                >
                  Put the two names the other way round
                </button>
              )}
            </div>
          )}

          {taken.guests.length > 0 && (
            <div className="gl-paste__add">
              <button type="button" className="gl-button gl-button--primary" onClick={add}>
                {`Add ${counted(taken.guests.length, "guest", "guests")}`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
