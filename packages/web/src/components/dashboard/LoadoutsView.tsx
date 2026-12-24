import { useCallback, useEffect, useRef, useState } from "react";
import * as spacesApi from "../../api/spaces.js";
import * as loadoutsApi from "../../api/loadouts.js";
import { reachedButUnread } from "../../api/client.js";
import { answeredWithin } from "../../lib/device-answer.js";
import { saveMayHaveLanded } from "../../lib/may-have-landed.js";
import type { Space } from "../../api/spaces.js";
import type { Loadout } from "../../api/loadouts.js";
import { useUnsavedRecords } from "./desk-words.js";
import { LoadoutDetail } from "./LoadoutDetail.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { useFocusTrap } from "../../lib/use-focus-trap.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { useLatestRequest } from "../../hooks/use-latest-request.js";

// ---------------------------------------------------------------------------
// LoadoutsView — space selector + loadout grid + create
// ---------------------------------------------------------------------------

type LoadoutsState = "idle" | "loading" | "loaded" | "error";

/** How long a create with no answer waits for the list that would tell: its form cannot be closed meanwhile. */
const LOOK_LIMIT_MS = 15_000;

const shellStyle: React.CSSProperties = {
  display: "grid",
  gap: 18,
  color: "#fff7e8",
};

const panelStyle: React.CSSProperties = {
  background:
    "linear-gradient(135deg, rgba(255,255,255,0.055), rgba(255,255,255,0.018)), rgba(9,14,16,0.94)",
  border: "1px solid rgba(201, 138, 91, 0.24)",
  borderRadius: 12,
  boxShadow: "0 22px 70px rgba(0,0,0,0.28)",
};

const cardStyle: React.CSSProperties = {
  ...panelStyle,
  padding: 16,
  cursor: "pointer",
  transition: "border-color 0.15s, background 0.15s",
  textAlign: "left",
  width: "100%",
  fontFamily: "inherit",
  color: "#fff7e8",
};

const btnStyle: React.CSSProperties = {
  minHeight: 40,
  padding: "8px 16px",
  fontSize: 13,
  fontWeight: 700,
  background: "linear-gradient(135deg, #c98a5b, #dca475)",
  backgroundColor: "#c98a5b",
  color: "#0a0b0b",
  border: "1px solid rgba(255,224,154,0.52)",
  borderRadius: 8,
  cursor: "pointer",
};

const secondaryBtnStyle: React.CSSProperties = {
  ...btnStyle,
  background: "rgba(255,247,232,0.07)",
  backgroundColor: "rgba(255,247,232,0.07)",
  color: "#fff7e8",
  border: "1px solid rgba(201, 138, 91,0.25)",
};

const fieldStyle: React.CSSProperties = {
  width: "100%",
  padding: 10,
  fontSize: 14,
  border: "1px solid rgba(201, 138, 91,0.28)",
  borderRadius: 8,
  boxSizing: "border-box",
  background: "rgba(255,247,232,0.08)",
  color: "#fff7e8",
};

const alertStyle: React.CSSProperties = {
  padding: "12px 14px",
  borderRadius: 8,
  border: "1px solid rgba(255, 181, 82, 0.38)",
  background: "rgba(255, 181, 82, 0.09)",
  color: "#ffd89a",
  fontSize: 13,
  lineHeight: 1.45,
};

/** A create that no answer came to: its room and name, and the loadouts the room's list held when it was sent, or null
 *  when the list was not on the page then (New loadout works while it loads and after it failed). */
interface UnheardCreate {
  readonly spaceId: string;
  readonly name: string;
  readonly before: ReadonlySet<string> | null;
}

/** What the room's list says of a create in doubt. */
interface CreateLook {
  /** The loadout it made. */
  readonly made: Loadout | null;
  /** One of its name is there, and nobody can tell whether it is older. */
  readonly namesake: boolean;
  /** The create, with what the list holds now where that was not known before. */
  readonly sent: UnheardCreate;
}

export function LoadoutsView(): React.ReactElement {
  const venueId = useAuthStore((s) => s.user?.venueId) ?? "";
  const addToast = useToastStore((s) => s.addToast);

  const [spaces, setSpaces] = useState<Space[]>([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [loadouts, setLoadouts] = useState<Loadout[]>([]);
  const [selectedLoadoutId, setSelectedLoadoutId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createDesc, setCreateDesc] = useState("");
  const [loading, setLoading] = useState(true);
  const [spacesError, setSpacesError] = useState<string | null>(null);
  const [loadoutsState, setLoadoutsState] = useState<LoadoutsState>("idle");
  const [loadoutsError, setLoadoutsError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const createModalRef = useFocusTrap<HTMLDivElement>(showCreate);

  // Captions written on a loadout and not saved, each with its way back to it. One still on its way is not among them.
  const captions = useUnsavedRecords("caption").filter(({ words }) => words.venueId === venueId && !words.sending);

  // Load spaces. Punch list #36: the early return for empty venueId must
  // also clear the loading flag — otherwise users without a venue
  // (new accounts, client role) see an infinite spinner.
  const loadSpaces = useCallback((): void => {
    if (venueId === "") {
      setSpaces([]);
      setSelectedSpaceId(null);
      setLoading(false);
      setSpacesError(null);
      return;
    }
    setLoading(true);
    setSpacesError(null);
    void spacesApi.listSpaces(venueId)
      .then((list) => {
        setSpaces([...list]);
        setSelectedSpaceId((current) => {
          if (current !== null && list.some((space) => space.id === current)) return current;
          return list[0]?.id ?? null;
        });
      })
      .catch((error: unknown) => {
        setSpaces([]);
        setSelectedSpaceId(null);
        setSpacesError(error instanceof Error ? error.message : "Spaces are unavailable.");
        addToast("Failed to load spaces", "error");
      })
      .finally(() => { setLoading(false); });
  }, [venueId, addToast]);

  useEffect(() => { loadSpaces(); }, [loadSpaces]);

  // Load loadouts for selected space. Only the latest read may answer: a
  // slow read for the room just left never fills the room now shown.
  const loadoutsRequest = useLatestRequest();
  const loadSelectedLoadouts = useCallback((announceFailure = true): void => {
    const owns = loadoutsRequest.begin();
    if (selectedSpaceId === null || venueId === "") {
      setLoadouts([]);
      setLoadoutsState("idle");
      setLoadoutsError(null);
      return;
    }
    setLoadoutsState("loading");
    setLoadoutsError(null);
    setLoadouts([]);
    void loadoutsApi.listLoadouts(venueId, selectedSpaceId)
      .then((items) => {
        if (!owns()) return;
        setLoadouts([...items]);
        setLoadoutsState("loaded");
      })
      .catch((error: unknown) => {
        if (!owns()) return;
        setLoadouts([]);
        setLoadoutsState("error");
        setLoadoutsError(error instanceof Error ? error.message : "Loadouts are unavailable.");
        if (announceFailure) addToast("Failed to load loadouts", "error");
      });
  }, [selectedSpaceId, venueId, addToast, loadoutsRequest]);

  useEffect(() => { loadSelectedLoadouts(); }, [loadSelectedLoadouts]);

  /** Whether the desk is still on screen: once it has been left, only a notice can say how a create went. */
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => { onScreen.current = false; };
  }, []);
  /** The last create no answer came to, so that another press looks for it before it makes one more. */
  const unheardCreate = useRef<UnheardCreate | null>(null);
  /** Looks for that create on its room's list; null when the list cannot be read, or does not come. */
  const lookFor = async (sent: UnheardCreate): Promise<CreateLook | null> => {
    const read = await answeredWithin(loadoutsApi.listLoadouts(venueId, sent.spaceId).then((items): CreateLook => {
      const { before } = sent;
      if (before !== null) return { made: items.find((item) => item.name === sent.name && !before.has(item.id)) ?? null, namesake: false, sent };
      return {
        made: null,
        namesake: items.some((item) => item.name === sent.name),
        sent: { ...sent, before: new Set(items.map((item) => item.id)) },
      };
    }, () => null), LOOK_LIMIT_MS);
    return read.answered ? read.value : null;
  };

  const handleCreate = async (): Promise<void> => {
    const name = createName.trim();
    const description = createDesc.trim();
    if (selectedSpaceId === null || name === "" || createBusy) return;
    const person = useAuthStore.getState().user?.id ?? null;
    setCreateBusy(true);
    setCreateError(null);
    const earlier = unheardCreate.current?.spaceId === selectedSpaceId && unheardCreate.current.name === name ? unheardCreate.current : null;
    const tellIfLeft = (): void => {
      if (!onScreen.current) addToast(`No clear answer came to say whether the loadout “${name}” was made`, "error", { person, stay: true });
    };
    const namesakeWords = `No clear answer came, so “${name}” may or may not have been made. The list shows a loadout of that name, which may be an older one: look at it before you try again, which makes another.`;
    /** The loadout as the list shows it, when the list, and not an answer, said that it was made. */
    let listed: Loadout | null = null;
    let sending = earlier ?? { spaceId: selectedSpaceId, name, before: loadoutsState === "loaded" ? new Set(loadouts.map((loadout) => loadout.id)) : null };
    try {
      if (earlier !== null) {
        const look = await lookFor(earlier);
        if (look === null) {
          setCreateError(`No clear answer came to say whether “${name}” was made, and the list could not be read. Try again: it is made only if the list does not show it.`);
          tellIfLeft();
          return;
        }
        sending = look.sent;
        if (look.namesake) {
          unheardCreate.current = sending;
          setCreateError(namesakeWords);
          tellIfLeft();
          loadSelectedLoadouts(false);
          return;
        }
        listed = look.made;
      }
      if (listed === null) await loadoutsApi.createLoadout(venueId, selectedSpaceId, name, description !== "" ? description : undefined);
    } catch (error: unknown) {
      // Answered 2xx, so it was made, though its answer could not be read: it
      // goes on as made below (the list, read again, shows it), never as a
      // failure over a filled form that a second press would make twice. With
      // no answer at all, the list says whether it was.
      if (!reachedButUnread(error)) {
        const unheard = saveMayHaveLanded(error);
        const look = unheard ? await lookFor(sending) : null;
        listed = look?.made ?? null;
        if (listed === null) {
          if (unheard) unheardCreate.current = look?.sent ?? sending;
          setCreateError(look?.namesake === true ? namesakeWords
            : unheard ? `No clear answer came, so “${name}” may or may not have been made. Try again: it is made only if the list does not show it.`
              : error instanceof Error ? error.message : "Could not create this loadout.");
          if (unheard) tellIfLeft();
          else addToast("Failed to create loadout", "error");
          // They are asked to look at the one the list shows, so the list on the page has it.
          if (look?.namesake === true) loadSelectedLoadouts(false);
          return;
        }
      }
    } finally {
      setCreateBusy(false);
    }
    unheardCreate.current = null;
    // Made by an earlier press, with the description the form had then: the
    // one it has now is kept there and said to be unsaved, never dropped.
    if (listed !== null && (listed.description ?? "") !== description) {
      setCreateError(`“${name}” is on the list, but with the description sent first. The description as it stands here is not saved. Cancel leaves the list as it is; Create makes another, as written here.`);
      if (!onScreen.current) addToast(`“${name}” is on the list, but with the description sent first: your last change to it is not saved`, "error", { person, stay: true });
      loadSelectedLoadouts(false);
      return;
    }
    // It is made. The list is read again after, outside the create: a read
    // that fails says so on the list (with its Retry), never that the
    // create failed.
    addToast(listed !== null ? `“${name}” is on the list` : "Loadout created", "success");
    setShowCreate(false);
    setCreateName("");
    setCreateDesc("");
    loadSelectedLoadouts(false);
  };

  if (selectedLoadoutId !== null && selectedSpaceId !== null) {
    return (
      <LoadoutDetail
        venueId={venueId}
        spaceId={selectedSpaceId}
        loadoutId={selectedLoadoutId}
        onBack={() => { setSelectedLoadoutId(null); }}
        onDeleted={() => {
          setSelectedLoadoutId(null);
          // selectedSpaceId is already non-null in this branch (see outer guard).
          loadSelectedLoadouts();
        }}
      />
    );
  }

  if (venueId === "") {
    return (
      <section style={{ ...panelStyle, padding: 24 }} role="status">
        <h2 style={{ margin: "8px 0", fontSize: 24, fontFamily: "var(--house-serif)", lineHeight: 1.2, letterSpacing: 0 }}>No venue assigned</h2>
        <p style={{ margin: 0, color: "rgba(246,241,232,0.72)", lineHeight: 1.55 }}>
          Ask an admin to assign your account to a venue.
        </p>
      </section>
    );
  }

  return (
    <div style={shellStyle}>
      {/* Space selector */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {spaces.map((s) => (
          <button key={s.id} type="button"
            style={{
              padding: "8px 16px", fontSize: 13, borderRadius: 8, border: "1px solid rgba(201, 138, 91,0.25)",
              background: s.id === selectedSpaceId ? "rgba(201, 138, 91,0.2)" : "rgba(255,247,232,0.07)",
              color: s.id === selectedSpaceId ? "#fff7e8" : "rgba(246,241,232,0.72)",
              cursor: "pointer",
            }}
            onClick={() => { setSelectedSpaceId(s.id); }}>
            {s.name}
          </button>
        ))}
      </div>

      <div role="status">
        {captions.length > 0 && (
          <div style={alertStyle}>
            Captions not confirmed as saved:
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {captions.map(({ record, words }) => (
                <li key={record}>
                  <button type="button" onClick={() => { setSelectedSpaceId(words.spaceId); setSelectedLoadoutId(words.loadoutId); }}
                    style={{ background: "none", border: "none", padding: "4px 0", font: "inherit", color: "#ffd89a", textAlign: "left", textDecoration: "underline", cursor: "pointer" }}>
                    {words.filename} on {words.loadoutName}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div style={{ ...panelStyle, padding: 18, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ fontSize: 22, fontFamily: "var(--house-serif)", fontWeight: 650, lineHeight: 1.2, margin: "4px 0 0", letterSpacing: 0 }}>Reference loadouts</h3>
        </div>
        <button type="button" style={{ ...btnStyle, opacity: selectedSpaceId === null ? 0.5 : 1 }}
          disabled={selectedSpaceId === null}
          onClick={() => { setCreateError(null); setShowCreate(true); }}>New loadout</button>
      </div>

      {loading && <ActivityStatus variant="panel" style={{ ...panelStyle, padding: 24, color: "rgba(246,241,232,0.72)" }}>Loading room list…</ActivityStatus>}

      {spacesError !== null && (
        <div role="alert" data-testid="loadout-spaces-error" style={alertStyle}>
          <div style={{ marginBottom: 10 }}>Could not load rooms: {spacesError}</div>
          <button type="button" style={secondaryBtnStyle} onClick={loadSpaces}>
            Retry rooms
          </button>
        </div>
      )}

      {!loading && spacesError === null && spaces.length === 0 && (
        <div style={{ ...panelStyle, padding: 24, color: "rgba(246,241,232,0.72)" }}>
          Add rooms in Admin to create loadouts.
        </div>
      )}

      {loadoutsState === "loading" && <ActivityStatus variant="panel" style={{ ...panelStyle, padding: 18, color: "rgba(246,241,232,0.72)" }}>Loading setup packs…</ActivityStatus>}

      {loadoutsState === "error" && (
        <div role="alert" data-testid="loadouts-list-error" style={alertStyle}>
          <div style={{ marginBottom: 10 }}>Could not load reference loadouts: {loadoutsError}</div>
          <button type="button" style={secondaryBtnStyle} onClick={() => { loadSelectedLoadouts(); }}>
            Retry loadouts
          </button>
        </div>
      )}

      {!loading && loadoutsState === "loaded" && loadouts.length === 0 && (
        <div style={{ ...panelStyle, padding: 24, color: "rgba(246,241,232,0.72)" }}>No reference loadouts yet.</div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }}>
        {loadouts.map((l) => (
          <button
            key={l.id}
            type="button"
            style={cardStyle}
            onClick={() => { setSelectedLoadoutId(l.id); }}
            aria-label={`Open reference loadout ${l.name}`}
          >
            <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>{l.name}</div>
            <div style={{ fontSize: 12, color: "rgba(246,241,232,0.62)" }}>
              {String(l.photoCount)} photo{l.photoCount === 1 ? "" : "s"}
            </div>
          </button>
        ))}
      </div>

      {/* Create modal */}
      {showCreate && (
        <div style={{
          position: "fixed",
          inset: 0,
          background:
            "radial-gradient(circle at 50% 40%, rgba(104,216,210,0.08), transparent 34%), radial-gradient(circle at 78% 18%, rgba(201, 138, 91,0.1), transparent 28%), rgba(0,0,0,0.82)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 300,
          contain: "paint",
        }}
          onClick={() => { if (!createBusy) setShowCreate(false); }}
          onKeyDown={(e) => { if (e.key === "Escape" && !createBusy) setShowCreate(false); }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="loadout-create-title"
          tabIndex={-1}
        >
          <div ref={createModalRef} style={{ ...panelStyle, padding: 24, width: 420, maxWidth: "90vw" }} onClick={(e) => { e.stopPropagation(); }}>
            <h3 id="loadout-create-title" style={{ fontSize: 20, fontWeight: 700, margin: "0 0 16px", color: "#fff7e8" }}>New reference loadout</h3>
            {createError !== null && (
              <div role="alert" data-testid="loadout-create-error" style={{ ...alertStyle, marginBottom: 12 }}>
                {createError}
              </div>
            )}
            <div style={{ marginBottom: 12 }}>
              <label htmlFor="loadout-create-name" style={{ fontSize: 12, fontWeight: 700, color: "#dca475", display: "block", marginBottom: 4 }}>Name *</label>
              <input id="loadout-create-name" type="text" value={createName} onChange={(e) => { setCreateName(e.target.value); }}
                readOnly={createBusy}
                style={fieldStyle}
                placeholder="e.g. Masonic Lodge Setup" />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label htmlFor="loadout-create-description" style={{ fontSize: 12, fontWeight: 700, color: "#dca475", display: "block", marginBottom: 4 }}>Description</label>
              <textarea id="loadout-create-description" value={createDesc} onChange={(e) => { setCreateDesc(e.target.value); }}
                readOnly={createBusy}
                style={{ ...fieldStyle, minHeight: 70, resize: "vertical" }}
                placeholder="Full ceremonial layout with altar table…" />
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" onClick={() => { setShowCreate(false); }}
                disabled={createBusy}
                style={secondaryBtnStyle}>Cancel</button>
              <button type="button" onClick={() => { void handleCreate(); }}
                style={{ ...btnStyle, opacity: createName.trim() === "" || createBusy ? 0.5 : 1 }}
                disabled={createName.trim() === "" || createBusy}>{createBusy && <ActivityIndicator size={16} />} {createBusy ? "Creating…" : "Create"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
