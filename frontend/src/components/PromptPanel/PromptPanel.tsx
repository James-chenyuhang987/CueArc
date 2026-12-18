import { useEffect, useState } from "react";
import { keyName } from "../../lib/musicLabels";
import type { Project } from "../../lib/api";
import styles from "./PromptPanel.module.css";

interface PromptPanelProps {
  project: Project;
  onCommit: (patch: Partial<Project>) => void;
}

const KEY_OPTIONS = ["C", "G", "D", "A", "E", "F", "Bb", "Eb"].flatMap((k) => [`${k} major`, `${k} minor`]);

const PROMPT_PLACEHOLDER = "描述乐曲风格，如「弦乐轻轻开场，高潮加入铜管」";
type DurationMode = "short" | "medium" | "long";
const DURATION_OPTIONS: { id: DurationMode; label: string; seconds: number; hint: string }[] = [
  { id: "short", label: "短乐曲", seconds: 16, hint: "16 秒" },
  { id: "medium", label: "中乐曲", seconds: 48, hint: "48 秒" },
  { id: "long", label: "长乐曲", seconds: 120, hint: "2–3 分钟" },
];

function durationModeOf(project: Project): DurationMode {
  if (project.duration_mode === "short" || project.duration_mode === "medium" || project.duration_mode === "long") {
    return project.duration_mode;
  }
  if (project.segment_duration >= 100) return "long";
  if (project.segment_duration >= 32) return "medium";
  return "short";
}

export function PromptPanel({ project, onCommit }: PromptPanelProps) {
  const [mode, setMode] = useState<"basic" | "advanced">("basic");
  const [desc, setDesc] = useState(project.style_description);
  const [durationMode, setDurationMode] = useState<DurationMode>(() => durationModeOf(project));
  const [longMinutes, setLongMinutes] = useState(project.segment_duration >= 150 ? 3 : 2);
  const [tempoLocked, setTempoLocked] = useState(!!project.tempo_locked);
  const [bpm, setBpm] = useState(project.bpm);

  useEffect(() => {
    setDesc(project.style_description);
    setDurationMode(durationModeOf(project));
    setLongMinutes(project.segment_duration >= 150 ? 3 : 2);
    setTempoLocked(!!project.tempo_locked);
    setBpm(project.bpm);
  }, [project.project_id, project.style_description, project.segment_duration,
    project.duration_mode, project.tempo_locked, project.bpm]);

  const applyDuration = (next: DurationMode, minutes = longMinutes) => {
    const seconds = next === "short" ? 16 : next === "medium" ? 48 : minutes * 60;
    setDurationMode(next);
    onCommit({ duration_mode: next, segment_duration: seconds });
  };

  const applyLongMinutes = (minutes: number) => {
    setLongMinutes(minutes);
    if (durationMode === "long") onCommit({ duration_mode: "long", segment_duration: minutes * 60 });
  };

  const applyTempoMode = (locked: boolean) => {
    setTempoLocked(locked);
    onCommit({ tempo_locked: locked, bpm });
  };

  const applyBpm = (value: number) => {
    const next = Math.max(40, Math.min(200, Math.round(value) || 80));
    setBpm(next);
    onCommit({ bpm: next });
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
      </div>

      <div className={styles.durationSection}>
        <span className="field-label">乐曲长度</span>
        <div className={styles.durationModes} role="group" aria-label="乐曲长度">
          {DURATION_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={durationMode === option.id}
              className={`${styles.durationBtn} ${durationMode === option.id ? styles.durationActive : ""}`}
              onClick={() => applyDuration(option.id)}
            >
              <strong>{option.label}</strong>
              <small>{option.hint}</small>
            </button>
          ))}
        </div>
        {durationMode === "long" && (
          <div className={styles.longChoices} role="group" aria-label="长乐曲时长">
            {[2, 3].map((minutes) => (
              <button key={minutes} type="button" aria-pressed={longMinutes === minutes}
                className={`${styles.longChoice} ${longMinutes === minutes ? styles.longChoiceActive : ""}`}
                onClick={() => applyLongMinutes(minutes)}>
                {minutes} 分钟
              </button>
            ))}
          </div>
        )}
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
