import { useEffect, useRef, useState } from "react";
import type { MusicBar } from "../../lib/gestureMusic/music";

export const lengthLimit = 8;
const storageKey = "cuearc.gestureMusic.forest.v1";
type Snapshot = { raw: string | null; bars: MusicBar[] };
type Edit = { type: "record"; bar: MusicBar; slot: number | null } | { type: "clear" | "undo" };

function readSnapshot(): Snapshot | undefined {
  let raw: string | null;
  try { raw = localStorage.getItem(storageKey); } catch { return undefined; }
  try {
    const data: unknown = JSON.parse(raw ?? "[]");
    const bars = Array.isArray(data) ? data.filter((bar) =>
      bar && [2, 3, 4].includes(bar.meter) && Number.isFinite(bar.bpm) && bar.bpm > 0 &&
      Number.isFinite(bar.amplitude) && bar.amplitude >= 0 && bar.amplitude <= 1 && typeof bar.harmony === "boolean"
    ).slice(0, lengthLimit) : [];
    return { raw, bars };
  } catch {
    return { raw, bars: [] };
  }
}

export function usePhraseDraft(onExternalEdit: () => void) {
  const [draft, setDraft] = useState<Snapshot>(() => readSnapshot() ?? { raw: null, bars: [] });
  const current = useRef(draft);
  const history = useRef<MusicBar[][]>([]);
  const [saveFailed, setSaveFailed] = useState(false);
  const mounted = useRef(false);
  const notify = useRef(onExternalEdit);
  notify.current = onExternalEdit;

  function synchronize() {
    const stored = readSnapshot();
    if (!stored || stored.raw === current.current.raw) return;
    current.current = stored;
    history.current = [];
    setDraft(stored);
    setSaveFailed(false);
    notify.current();
  }

  useEffect(() => {
    mounted.current = true;
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) synchronize();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", synchronize);
    synchronize();
    return () => {
      mounted.current = false;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", synchronize);
    };
  }, []);

  function edit(change: Edit, onRecorded?: (slot: number) => void) {
    const apply = () => {
      if (!mounted.current) return;
      synchronize();
      const before = current.current;
      const appending = change.type === "record" && change.slot === null;
      // An append can follow another tab's new bar. Destructive actions apply
      // only to the version that was on screen when the user chose them.
      if (!appending && draft !== before) return;
      let next: MusicBar[];
      let slot: number | undefined;
      if (change.type === "undo") {
        const previous = history.current.pop();
        if (!previous) return;
        next = previous;
      } else {
        if (change.type === "record") {
          slot = change.slot ?? before.bars.length;
          if (slot >= lengthLimit) return;
          next = before.bars.slice();
          next[slot] = change.bar;
        } else {
          next = [];
        }
        history.current = [...history.current.slice(-31), before.bars];
      }
      let raw = before.raw;
      try {
        const encoded = JSON.stringify(next);
        localStorage.setItem(storageKey, encoded);
        raw = encoded;
        setSaveFailed(false);
      } catch {
        setSaveFailed(true);
      }
      current.current = { raw, bars: next };
      setDraft(current.current);
      if (slot !== undefined) onRecorded?.(slot);
    };
    if (navigator.locks) {
      void navigator.locks.request(storageKey, apply).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "SecurityError") apply();
      });
    } else {
      apply();
    }
  }
  return { bars: draft.bars, edit, canUndo: history.current.length > 0, saveFailed };
}
