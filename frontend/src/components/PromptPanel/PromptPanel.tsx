import { useEffect, useState } from "react";
import { durationLabel, meterSummary, totalDuration } from "../../lib/duration";
import { METER_OPTIONS } from "../../lib/meter";
import { staticSite } from "../../lib/site";
import { keyName } from "../../lib/musicLabels";
import type { Project } from "../../lib/api";
import styles from "./PromptPanel.module.css";

interface PromptPanelProps {
  project: Project;
  onAdjust: () => void;
  onCommit: (patch: Partial<Project>) => void;
  generating?: boolean;
}

const KEY_OPTIONS = ["C", "G", "D", "A", "E", "F", "Bb", "Eb"].flatMap((k) => [`${k} major`, `${k} minor`]);

const PROMPT_PLACEHOLDER = "描述乐曲风格，如「弦乐轻轻开场，高潮加入铜管」";

export function PromptPanel({ project, onCommit, onAdjust, generating }: PromptPanelProps) {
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
          <span>{meterSummary(project)}</span>
          <button type="button" disabled={generating} onClick={onAdjust}>调整时长与段落</button>
        </div>
      </div>

      {mode === "advanced" && (
        <div className={styles.advancedRow}>
          <div className={styles.field}>
            <span className="field-label">调性</span>
            <select aria-label="调性" disabled={generating} value={project.key} onChange={(e) => onCommit({ key: e.target.value })}>
              {KEY_OPTIONS.map((k) => (
                <option key={k} value={k}>
                  {keyName(k)}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <span className="field-label">{project.meter_changes?.length ? "开头拍号" : "拍号"}</span>
            <select aria-label="拍号" value={project.time_signature} disabled={generating} onChange={(e) => onCommit({ time_signature: e.target.value })}>
              {METER_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <button type="button" className={styles.meterLink} disabled={generating} onClick={onAdjust}>安排换拍 →</button>
          </div>
          <div className={styles.field}>
            <span className="field-label">速度（BPM）</span>
            <input
              type="number"
              aria-label="速度（BPM）"
              disabled={generating}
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
              <button type="button" disabled={generating} aria-pressed={!tempoLocked}
                className={!tempoLocked ? styles.choiceActive : ""} onClick={() => applyTempoMode(false)}>
                自动节拍
              </button>
              <button type="button" disabled={generating} aria-pressed={tempoLocked}
                className={tempoLocked ? styles.choiceActive : ""} onClick={() => applyTempoMode(true)}>
                固定节拍
              </button>
            </div>
            <small className={styles.fieldHint}>{tempoLocked ? `全曲按 ${bpm} BPM 生成，换拍不改速度` : "速度可随配器模板调整"}</small>
          </div>
        </div>
      )}

      {!staticSite && <textarea
        aria-label="乐曲风格" disabled={generating}
        rows={2}
        value={desc}
        placeholder={PROMPT_PLACEHOLDER}
        onChange={(e) => setDesc(e.target.value)}
        onBlur={() => desc !== project.style_description && onCommit({ style_description: desc })}
      />}
    </div>
  );
}
