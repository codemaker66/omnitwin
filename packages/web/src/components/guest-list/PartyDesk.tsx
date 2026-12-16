import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { SEATS_MAX, type Guest, type GuestList, type KitTable } from "../../lib/guest-list/model.js";
import { partyStarts, roundChart, seatNumbers, seatParty } from "../../lib/guest-list/party-seating.js";
import { TableSpread, type RoomPortrait } from "./TableSpread.js";
import { PartyChart } from "./PartyChart.js";
import type { DeskTable } from "../../lib/blueprint/party-handoff.js";
import { counted } from "./words.js";
import "./PartyDesk.css";

interface PartyDeskProps {
  readonly portrait?: RoomPortrait;
  readonly list: GuestList;
  readonly title: string;
  readonly initialTable: KitTable;
  readonly snapshot?: readonly DeskTable[];
  readonly missingTable: number | null;
  readonly onApply: (next: GuestList) => boolean;
  readonly onClose: () => void;
  readonly canUndo: boolean;
  readonly onUndo: () => void;
  readonly notices: ReactNode;
  readonly onAdd: () => void;
}

function guestGroups(guests: readonly Guest[]): Guest[][] {
  const parties = new Map<string, Guest[]>();
  const groups: Guest[][] = [];
  for (const guest of guests) {
    const key = guest.party.trim().toLowerCase();
    const group = parties.get(key);
    if (group === undefined) {
      const members = [guest];
      if (key !== "") parties.set(key, members);
      groups.push(members);
    } else group.push(guest);
  }
  return groups;
}

function tableTitle(t: KitTable): string {
  return `Table ${String(t.number).padStart(2, "0")}${t.name.trim() ? ` · ${t.name}` : ""}`;
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/u);
  const first = Array.from(words[0] ?? "")[0] ?? "";
  const last = words.length > 1 ? Array.from(words[words.length - 1] ?? "")[0] ?? "" : "";
  return (first + last).toLocaleUpperCase("en-GB");
}

function currentSeat(list: GuestList, guest: Guest): string {
  const table = list.tables.find((t) => t.id === guest.tableId);
  return table === undefined || guest.seat === null ? "To seat" : `Table ${String(table.number)} · seat ${String(guest.seat)}`;
}

function matchingParties(list: GuestList, search: string): Guest[][] {
  const filter = search.trim().toLowerCase();
  const groups = guestGroups(list.guests);
  if (!filter) return groups;
  // A match on a member still offers the complete party.
  return groups.filter((group) => group.some((g) => g.name.toLowerCase().includes(filter) || g.party.toLowerCase().includes(filter)));
}

export function PartyDesk({ portrait, list, title, initialTable, snapshot, missingTable, onApply, onClose, onUndo, canUndo, notices, onAdd }: PartyDeskProps): ReactElement {
  const [query, setQuery] = useState("");
  const [tableId, setTableId] = useState(initialTable.id);
  const [choosing, setChoosing] = useState(false);
  const [selection, setSelection] = useState<readonly string[]>(() => {
    // A suggestion only. Opening the drawing must never change the list.
    if (!portrait) return [];
    const grouped = guestGroups(list.guests).filter(group => group.every(guest => guest.tableId === null));
    const initial = { ...initialTable, round: snapshot?.find(row => row.number === initialTable.number)?.round };
    const here = list.guests.filter(guest => guest.tableId === initialTable.id);
    const hasSpace = (group: Guest[]): boolean =>
      partyStarts(initial, here, new Set(group.map(g => g.id))).length > 0;
    const firstParty = grouped.find(group => group.length > 1 && hasSpace(group)) ?? grouped.find(hasSpace);
    return firstParty?.map(g => g.id) ?? [];
  });
  const [start, setStart] = useState<number | null>(null);
  const [message, setMessage] = useState(missingTable === null
    ? "" : `Table ${String(missingTable)} isn’t on this list. Choose a table from the list.`);
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  const withChart = (t: KitTable) => ({ ...t, round: snapshot?.find((row) => row.number === t.number)?.round });
  const table = withChart(portrait ? initialTable : list.tables.find((t) => t.id === tableId) ?? initialTable);
  const guestsById = new Map(list.guests.map((guest) => [guest.id, guest]));
  const selected = selection.flatMap((id) => guestsById.get(id) ?? []);
  const ids = new Set(selection);
  const tables = [...list.tables].sort((a, b) => a.number - b.number);
  const groups = portrait && !choosing ? [] : matchingParties(list, query);
  const occupants = list.guests.filter((g) => g.tableId === table.id);
  const starts = partyStarts(table, occupants, ids);
  const first = start !== null && starts.includes(start) ? start : starts[0];
  const preview = first === undefined ? [] : seatNumbers(table, first, selected.length);
  const other = selected.length > 0 && first === undefined
    ? tables.find((candidate) => partyStarts(withChart(candidate), list.guests, ids).length > 0) : undefined;
  const alreadySeated = selected.filter((guest) => guest.tableId !== null).length;
  const unchanged = selected.every((guest, index) => guest.tableId === table.id && guest.seat === preview[index]);
  const guestsCount = counted(selected.length, "guest", "guests");

  const reset = (next: readonly string[] = []): void => {
    if (next.length > SEATS_MAX) {
      setMessage(`Choose up to ${String(SEATS_MAX)} guests for one table.`);
      return;
    }
    setSelection(next);
    setStart(null);
    setMessage("");
  };

  const toggle = (members: readonly Guest[]): void => {
    const groupIds = new Set(members.map((g) => g.id));
    const remaining = selection.filter((id) => !groupIds.has(id));
    reset(members.every((g) => ids.has(g.id)) ? remaining : [...remaining, ...groupIds]);
  };

  const chooseTable = (id: string): void => {
    const next = tables.find(t => t.id === id);
    if (portrait && next) portrait.choose(next.number);
    setTableId(id);
    setStart(null);
    setMessage("");
  };

  const arrange = (remove: boolean): void => {
    if (!remove && first === undefined) return;
    const target = remove || first === undefined ? null : { tableId: table.id, first };
    const after = seatParty(list, selection, target, table.round);
    if (after === list) return;
    // The preview must describe the very list that is changed. If another
    // tab won, the page reports it and shows the other copy instead.
    if (!onApply(after)) {
      reset();
      setMessage("The list changed. Choose the guests again.");
      return;
    }
    reset();
    setMessage(remove
      ? `${counted(alreadySeated, "guest is", "guests are")} back on the list to seat.`
      : `${counted(selected.length, "guest is", "guests are")} at table ${String(table.number)}.`);
    search.current?.focus();
  };

  const people = (!portrait || choosing) && (
    <section className="gp-people" aria-label="Choose guests">
          <div className="gp-heading">
            <h2>Guests</h2>
            <button className="gl-link" type="button" onClick={onAdd}>Add guests</button>
          </div>
          <label>
            <span className="gl-sr-only">Find a guest or party</span>
            <input ref={search} className="gl-input" type="search" placeholder="Find a guest or party" autoComplete="off"
              value={query} spellCheck={false} onChange={(e) => { setQuery(e.target.value); }} />
          </label>
          <div className="gp-people-list">
            {groups.length === 0 && <p>No matches. Try a shorter name.</p>}
            {groups.map((group) => {
              const member = group[0];
              if (member === undefined) return null;
              return (
                <div key={member.id} className="gp-group" translate="no">
                  {member.party.trim() !== "" && (
                    <button type="button" aria-pressed={group.every((g) => ids.has(g.id))} className="gp-group-pick"
                      onClick={() => { toggle(group); }}>
                      <span>{member.party}</span>
                      <span>{counted(group.length, "guest", "guests")}</span>
                    </button>
                  )}
                  {group.map((guest) => (
                    <button key={guest.id} className="gp-name" type="button" aria-pressed={ids.has(guest.id)}
                      onClick={() => { toggle([guest]); }}>
                      <span aria-hidden="true">{ids.has(guest.id) ? "✓" : "+"}</span>
                      <span>{guest.name}<small>{currentSeat(list, guest)}</small></span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </section>
  );
  const order = (!portrait || choosing) && (
    <ol className="gp-lineup" aria-label="Guest order" translate="no">
                {selected.map((guest, index) => (
                  <li key={guest.id}>
                    <span aria-hidden="true">{initials(guest.name)}</span>
                    <span>{guest.name}
                      {preview[index] !== undefined && <small>Seat {String(preview[index])}</small>}
                    </span>
                    {index > 0 && <button type="button" aria-label={`Move ${guest.name} one seat earlier`}
                      onClick={() => {
                        const next = selection.slice();
                        next.splice(index, 1);
                        next.splice(index - 1, 0, guest.id);
                        setSelection(next);
                      }}>↑</button>}
                    <button type="button" aria-label={`Remove ${guest.name} from selection`}
                      onClick={() => { toggle([guest]); }}>×</button>
                  </li>
                ))}
              </ol>
  );

  if (portrait) {
    const change = (number: number): void => {
      setStart(null);
      setMessage("");
      portrait.choose(number);
    };
    const party = selected[0]?.party.trim() ?? "";
    const sharedName = party && selected.every(g => g.party.trim() === party) ? party : "";
    return (
      <TableSpread room={{ ...portrait, choose: change }} notices={notices} occupied={occupants.length}
        {...(canUndo ? { undo: () => { reset(); onUndo(); setMessage("Seating undone."); } } : {})}
        chart={<PartyChart detailed table={table} occupants={occupants} selected={selected} seats={preview} starts={starts}
          setStart={number => { setStart(number); setMessage(""); }} />}>
        {choosing ? (
          <div className="ts-picker" data-register="ivory">
            <div className="ts-edit">
              <button type="button" disabled={!selection.length} onClick={() => { reset(); }}>Clear selection</button>
              <button type="button" onClick={() => { setChoosing(false); }}>Done · {selection.length}</button>
            </div>
            {message && <p role="status">{message}</p>}
            {people}
            {selected.length > 0 && order}
          </div>
        ) : <>
          <h2>Seat together</h2>
          <p className="ts-party-name" translate="no">
            {selected.length > 0 && <>Party of {selected.length}{sharedName && <> · {sharedName}</>}</>}
          </p>
          {selected.length > 0 && (
            <ol className="ts-initials" aria-label="Proposed order" translate="no">
              {selected.map((guest, index) => (
                <li key={guest.id}><span aria-hidden="true">{initials(guest.name)}</span>
                  <small>{guest.name}</small>
                  {preview[index] !== undefined && <small>Seat {String(preview[index])}</small>}
                </li>
              ))}
            </ol>
          )}
          <p className="ts-status" role="status">{message || (selected.length === 0
            ? "Choose a party or pick guests in seating order."
            : first === undefined ? "No adjoining places for this group here."
            : unchanged ? "These guests already have these seats."
            : alreadySeated > 0 ? "Moving these guests frees their previous seats."
            : roundChart(table) ? "Choose the first chair to seat clockwise." : "Choose the first seat.")}</p>
          {other && <button type="button" className="ts-link" onClick={() => { chooseTable(other.id); }}>Try {tableTitle(other)}</button>}
          {selected.length > 0 && (
            <button className="ts-primary" type="button" disabled={first === undefined || unchanged} onClick={() => { arrange(false); }}>
              {alreadySeated > 0 ? "Move" : "Seat"} {guestsCount}
            </button>
          )}
          {alreadySeated > 0 && <button type="button" className="ts-link" onClick={() => { arrange(true); }}>
            Unseat {counted(alreadySeated, "guest", "guests")}
          </button>}
          <button type="button" className="ts-choose" onClick={() => { setChoosing(true); }}>
            {selected.length > 0 ? "Change guests or order" : "Choose guests"}
          </button>
          <button type="button" className="ts-link" onClick={onClose}>Cancel</button>
          <p className="ts-private">Names stay in this browser. Seating follows table numbers.</p>
        </>}
      </TableSpread>
    );
  }

  return (
    <main className="gp-desk" data-testid="guest-list-desk">
      <header className="gp-header">
        <button className="gl-button" type="button" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <path d="M10 3.5 5.5 8l4.5 4.5" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Guest list
        </button>
        <h1 tabIndex={-1} ref={heading}>Seat a party</h1>
        <span translate="no">{title}</span>
        <button className="gl-button" type="button" disabled={!canUndo} onClick={() => { reset(); onUndo(); }}>Undo</button>
      </header>
      {notices}
      <div className="gp-pages">
        {people}
        <section className="gp-table" aria-label="Choose seats">
          <div className="gp-toolbar">
            <select className="gl-input" aria-label="Choose table" value={table.id} onChange={(e) => { chooseTable(e.target.value); }}>
              {tables.map((t) => <option key={t.id} value={t.id}>{tableTitle(t)}</option>)}
            </select>
            <span>{String(table.seats - occupants.length)} of {String(table.seats)} free</span>
          </div>
          <PartyChart table={table} occupants={occupants} selected={selected} seats={preview} starts={starts}
            setStart={(number) => { setStart(number); setMessage(""); }} />
          <div className="gp-seating-key">
            <span><b aria-hidden="true">✓</b> Proposed</span>
            <span><b aria-hidden="true">●</b> Taken</span>
            {first !== undefined && (
              <label>First seat
                <select className="gl-input" value={first} onChange={(e) => { setStart(Number(e.target.value)); setMessage(""); }}>
                  {starts.map((seat) => <option key={seat} value={seat}>{String(seat)}</option>)}
                </select>
              </label>
            )}
          </div>
        </section>
        <section className="gp-order" data-register="forest" aria-label="Seat together">
          <p className="gl-eyebrow">{tableTitle(table)}</p>
          <h2>Seat together</h2>
          <p role="status">{message || (selected.length === 0 ? "Choose a party or pick guests in seating order." :
            first === undefined ? "No adjoining places for this group at this table." :
            unchanged ? "These guests already have these seats." :
            `${guestsCount} · ${roundChart(table) ? "clockwise" : "in number order"} from seat ${String(first)}`)}</p>
          {other !== undefined && (
            <button type="button" className="gl-button" onClick={() => { chooseTable(other.id); }}>Try {tableTitle(other)}</button>
          )}
          {selected.length > 0 && (
            <>
              {order}
              {alreadySeated > 0 && <p>{counted(alreadySeated, "guest already has", "guests already have")} a seat. Moving them frees their old places.</p>}
              <div className="gp-submit">
                <button className="gl-button gl-button--primary" type="button" disabled={first === undefined || unchanged}
                  onClick={() => { arrange(false); }}>{alreadySeated > 0 ? "Move" : "Seat"} {guestsCount}</button>
                {alreadySeated > 0 && <button type="button" className="gl-button" onClick={() => { arrange(true); }}>
                  Unseat {counted(alreadySeated, "guest", "guests")}
                </button>}
                <button className="gl-link" type="button" onClick={() => { reset(); }}>Clear selection</button>
              </div>
            </>
          )}
          <p className="gp-private">Names stay in this browser. Anyone using it with the plan address can see this list.</p>
        </section>
      </div>
    </main>
  );
}
