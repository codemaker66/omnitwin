import { useLayoutEffect, useMemo, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { z } from "zod";
import { changeoverSets } from "../../lib/blueprint/changeover.js";
import type { BlueprintScene } from "../../lib/blueprint/types.js";
import { getCatalogueItem } from "../../lib/catalogue.js";
import { useFocusTrap, useEscapeToClose } from "../../lib/use-focus-trap.js";
import { useEditorStore, type EditorObject } from "../../stores/editor-store.js";
import { useLayoutLiveStore } from "../../stores/layout-live-store.js";
import { TableSeating } from "../guest-list/TableSeating.js";
import { TableMap } from "./TableMap.js";

interface TableFocusProps {
  scene: BlueprintScene;
  objects: readonly EditorObject[];
  tableNumbers: ReadonlyMap<string, number>;
  number: number;
  onClose: () => void;
}

export default function TableFocus({ scene, objects, tableNumbers, number, onClose }: TableFocusProps): ReactElement {
  const dialog = useFocusTrap<HTMLDialogElement>();
  useEscapeToClose(onClose);
  const currentPlan = useEditorStore(s => s.configId);
  const [plan] = useState(currentPlan);
  const changed = useEditorStore(s => s.objects !== objects) || plan !== currentPlan;
  const remote = useLayoutLiveStore(s => s.overlay.size > 0);
  const snapshot = useMemo(() => changeoverSets(objects).flatMap(set =>
    set.number === null || set.table === null ? [] : [{
      number: set.number, seats: set.chairs.length,
      round: getCatalogueItem(set.table.assetDefinitionId)?.tableShape === "round",
    }]), [objects]);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || typeof el.showModal !== "function") return;
    el.showModal();
    return () => { el.close(); };
  }, [dialog]);

  return createPortal(
    <dialog ref={dialog} className="ts-modal" role="dialog" aria-modal="true" aria-label="Table seating"
      data-register="ivory" onCancel={e => { e.preventDefault(); onClose(); }}>
      {changed ? <div className="ts-wait">
        <p role="status">The plan changed. Reopen the table to see the new layout.</p>
        <button type="button" onClick={onClose}>Back to 2D plan</button>
      </div> :
        <TableSeating planId={remote || !z.uuid().safeParse(plan).success ? null : plan}
          initial={number} snapshot={snapshot} roomName={scene.roomName} onClose={onClose}
          renderMap={(current, choose) =>
            <TableMap {...{ scene, objects, tableNumbers, current, choose }} />} />}
    </dialog>, document.body);
}
