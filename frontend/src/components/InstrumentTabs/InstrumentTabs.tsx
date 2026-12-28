import { staticSite } from "../../lib/site";
import { useState } from "react";
import type { Instrument, InstrumentLibrary } from "../../lib/api";
import { CloseIcon, PlusIcon } from "../icons";
import { Button } from "../Button/Button";
import styles from "./InstrumentTabs.module.css";

interface InstrumentTabsProps {
  instruments: Instrument[];
  selectedId: string | null;
  pendingIds: Set<string>;
  locked?: boolean;
  library: InstrumentLibrary | null;
  onSelect: (id: string) => void;
  onAdd: (libraryKey: string) => void;
  onClose: (id: string) => void;
}

export function InstrumentTabs({ instruments, selectedId, pendingIds, locked, library, onSelect, onAdd, onClose }: InstrumentTabsProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [customName, setCustomName] = useState("");

  const status = (inst: Instrument) => {
    if (pendingIds.has(inst.id)) return styles.dotPending;
    if (inst.current_take_id) return styles.dotReady;
    return "";
  };

  const closePicker = () => {
    setPickerOpen(false);
    setCustomMode(false);
    setCustomName("");
  };

  const submitCustom = () => {
    const name = customName.trim();
    if (!name) return;
    onAdd(name);
    closePicker();
  };

  return (
    <div className={styles.strip}>
      {instruments.map((inst) => (
        <div key={inst.id} className={`${styles.tab} ${inst.id === selectedId ? styles.tabActive : ""}`}>
          <button type="button" onClick={() => onSelect(inst.id)} style={{ all: "unset", display: "flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
            <span className={`${styles.dot} ${status(inst)}`} />
            {inst.display_name}
          </button>
          <button type="button" disabled={locked || pendingIds.has(inst.id)} className={styles.closeBtn} title={`移除${inst.display_name}`} onClick={() => onClose(inst.id)}>
            <CloseIcon />
          </button>
        </div>
      ))}

      <button type="button" className={styles.addBtn} title="添加乐器" disabled={locked} onClick={() => (pickerOpen ? closePicker() : setPickerOpen(true))}>
        <PlusIcon />
      </button>

      {!locked && pickerOpen && library && !customMode && (
        <div className={styles.picker} onMouseLeave={closePicker}>
          {Object.entries(library.library).map(([key, spec]) => (
            <button
              key={key}
              type="button"
              className={styles.pickerItem}
              onClick={() => {
                onAdd(key);
                closePicker();
              }}
            >
              {spec.display_name}
            </button>
          ))}
          {!staticSite && <button type="button" className={styles.pickerItem} onClick={() => setCustomMode(true)}>
            自定义乐器…
          </button>}
        </div>
      )}

      {!locked && pickerOpen && customMode && (
        <div className={styles.picker}>
          <div className={styles.customRow}>
            <input
              autoFocus
              aria-label="自定义乐器名称"
              placeholder="乐器名称，如萨克斯管"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && submitCustom()}
            />
            <Button variant="primary" disabled={!customName.trim()} onClick={submitCustom}>
              添加
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
