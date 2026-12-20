import { useEffect, useState } from "react";
import { durationLabel, totalDuration } from "../../lib/duration";
import { keyName } from "../../lib/musicLabels";
import type { Project } from "../../lib/api";
import styles from "./PromptPanel.module.css";

interface PromptPanelProps {
  project: Project;
  onAdjust: () => void;
  onCommit: (patch: Partial<Project>) => void;
}

const KEY_OPTIONS = ["C", "G", "D", "A", "E", "F", "Bb", "Eb"].flatMap((k) => [`${k} major`, `${k} minor`]);

const PROMPT_PLACEHOLDER = "描述乐曲风格，如「弦乐轻轻开场，高潮加入铜管」";

export function PromptPanel({ project, onCommit, onAdjust }: PromptPanelProps) {
  const [mode, setMode] = useState<"basic" | "advanced">("basic");
  const [desc, setDesc] = useState(project.style_description);
  const [tempoLocked, setTempoLocked] = useState(!!project.tempo_locked);
  const [bpm, setBpm] = useState(project.bpm);

  useEffect(() => setDesc(project.style_description), [project.project_id, project.style_description]);
  useEffect(() => setTempoLocked(!!project.tempo_locked), [project.project_id, project.tempo_locked]);
  useEffect(() => setBpm(project.bpm), [project.project_id, project.bpm]);

  const applyTempoMode = (locked: boolean) => {
    setTempoLocked(locked);
    onCommit({ tempo_locked: locked });
  };

  const applyBpm = (value: number) => {
    const next = Math.max(40, Math.min(200, Math.round(value) || 80));
    setBpm(next);
    if (next !== project.bpm) onCommit({ bpm: next });
  };

  return (
    <div className={styles.panel}>
      <div className={styles.toggleRow}>
        <div className={styles.toggle}>
          <button type="button" className={`${styles.toggleBtn} ${mode === "basic" ? styles.toggleActive : ""}`} onClick={() => setMode("basic")}>
            基础
          </button>
          <button type="button" className={`${styles.toggleBtn} ${mode === "advanced" ? styles.toggleActive : ""}`} onClick={() => setMode("advanced")}>
            高级
          </button>
        </div>
        <div className={styles.length}>
          <strong>{durationLabel(totalDuration(project))}</strong>
          {project.formation && <span>{project.formation.sections.length} 个段落</span>}
          <button type="button" onClick={onAdjust}>调整时长与段落</button>
        </div>
      </div>

      {mode === "advanced" && (
        <div className={styles.advancedRow}>
          <div className={styles.field}>
            <span className="field-label">调性</span>
            <select aria-label="调性" value={project.key} onChange={(e) => onCommit({ key: e.target.value })}>
              {KEY_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {keyName(k)}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <span className="field-label">拍号</span>
            <select aria-label="拍号" value={project.time_signature} onChange={(e) => onCommit({ time_signature: e.target.value })}>
              {["4/4", "3/4", "6/8", "2/4"].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <span className="field-label">速度（BPM）</span>
            <input
              type="number"
              aria-label="速度（BPM）"
              min={40}
              max={200}
              value={bpm}
              onChange={(e) => setBpm(Number(e.target.value))}
              onBlur={(e) => applyBpm(Number(e.target.value))}
            />
          </div>
          <div className={styles.field}>
            <span className="field-label">节拍选项</span>
            <div className={styles.tempoChoices} role="group" aria-label="节拍选项">
              <button type="button" aria-pressed={!tempoLocked}
                className={!tempoLocked ? styles.choiceActive : ""} onClick={() => applyTempoMode(false)}>
                自动节拍
              </button>
              <button type="button" aria-pressed={tempoLocked}
                className={tempoLocked ? styles.choiceActive : ""} onClick={() => applyTempoMode(true)}>
                固定节拍
              </button>
            </div>
            <small className={styles.fieldHint}>{tempoLocked ? `生成时严格保持 ${bpm} BPM` : "按项目速度生成，可随指挥变化"}</small>
          </div>
        </div>
      )}

      <textarea
        aria-label="乐曲风格"
        rows={2}
        value={desc}
        placeholder={PROMPT_PLACEHOLDER}
        onChange={(e) => setDesc(e.target.value)}
        onBlur={() => desc !== project.style_description && onCommit({ style_description: desc })}
      />
    </div>
  );
}
