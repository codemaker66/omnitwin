import { useContext, useState, type ReactElement } from "react";
import type { InventoryWindow } from "@omnitwin/types";
import { ActivityIndicator } from "../../shared/Activity.js";
import { InventoryClockContext, inventoryClockTime, inventoryInstantsAt, inventoryTime, inventoryWindowInput, type InventoryWindowDraft } from "./inventory-window.js";

interface Props {
  readonly initial: InventoryWindowDraft;
  readonly onAssess: (window: InventoryWindow) => void;
  readonly onChange: () => void;
  readonly disabled: boolean;
  readonly busy: boolean;
}

/** One end of the window on the venue's clock. In the hour that happens twice it asks which. */
function WindowEnd({ label, value, timeZone, disabled, onChange }: { readonly label: string; readonly value: string;
  readonly timeZone: string | null; readonly disabled: boolean; readonly onChange: (value: string) => void }): ReactElement {
  const clockTime = timeZone === null ? "" : value.endsWith("Z") ? inventoryClockTime(value, timeZone) : value;
  const instants = timeZone === null ? [] : inventoryInstantsAt(clockTime, timeZone);
  return <><label className="inventory-field"><span>{label}</span><input type="datetime-local" max="9999-12-31T23:59" value={clockTime}
    disabled={disabled || timeZone === null} onChange={(event) => {
      const typed = event.target.value;
      const next = timeZone === null ? [] : inventoryInstantsAt(typed, timeZone);
      onChange(next[value === instants[1] ? 1 : 0] ?? next[0] ?? typed);
    }} /></label>
    {timeZone !== null && instants.length > 1 ? <label className="inventory-field"><span>Which {clockTime.slice(11)}, as the clocks go back</span>
      <select value={value} disabled={disabled} onChange={(event) => { onChange(event.target.value); }}>
        {instants.map((iso, index) => <option key={iso} value={iso}>{index === 0 ? "The first" : "The second"}: {inventoryTime(iso, timeZone)}</option>)}
      </select></label> : null}</>;
}

export function InventoryWindowForm({ initial, onAssess, onChange, disabled, busy }: Props): ReactElement {
  const timeZone = useContext(InventoryClockContext);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const change = (field: keyof InventoryWindowDraft, value: string): void => {
    setDraft((current) => ({ ...current, [field]: value })); setError(null); onChange();
  };
  return <form className="inventory-window" onSubmit={(event) => {
    event.preventDefault();
    if (disabled || busy) return;
    const skipped = [draft.startsAt, draft.endsAt].find((value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u.test(value));
    if (skipped !== undefined) { setError(`There is no ${skipped.slice(11)} at the venue that night: the clocks go forward. Choose another time.`); return; }
    const result = inventoryWindowInput(draft);
    if (!result.success) { setError(result.message); return; }
    setError(null); onAssess(result.data);
  }}>
    <div className="inventory-window-fields">
      <WindowEnd label="From" value={draft.startsAt} timeZone={timeZone} disabled={disabled} onChange={(value) => { change("startsAt", value); }} />
      <WindowEnd label="Until" value={draft.endsAt} timeZone={timeZone} disabled={disabled} onChange={(value) => { change("endsAt", value); }} />
      <button className="inventory-button" type="submit" disabled={disabled || busy} aria-busy={busy}>
        {busy ? <ActivityIndicator size={18} /> : null}{busy ? "Assessing…" : "Assess demand"}</button>
    </div>
    <p className="inventory-muted inventory-small">{timeZone === null ? "The dates open here once the venue's own time has been read, with the first assessment." : `The venue's own time: ${timeZone}.`}</p>
    {error !== null ? <p role="alert" className="inventory-error">{error}</p> : null}
  </form>;
}
