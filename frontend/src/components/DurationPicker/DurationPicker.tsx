import { useId, useState } from "react";
import { durationOptions, durationPreset, roundedSeconds } from "../../lib/duration";
import styles from "./DurationPicker.module.css";

interface Props {
  seconds: number;
  disabled?: boolean;
  onChange: (seconds: number) => void;
  onValidityChange: (valid: boolean) => void;
}

export function DurationPicker({ seconds, onChange, onValidityChange, disabled }: Props) {
  const warningId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && !(Number(draft) >= 4 && Number(draft) <= 600);
  const display = draft === null ? seconds : Number(draft);
  const active = durationPreset(display);
  const [lastLong, setLastLong] = useState(seconds === 180 ? 180 : 120);
  const select = (value: number) => {
    setDraft(null);
    onValidityChange(true);
    if (value === 120 || value === 180) setLastLong(value);
    if (value !== seconds) onChange(value);
  };

  return (
    <fieldset className={styles.picker} disabled={disabled} aria-label="乐曲长度">
      <div className={styles.top}>
        <span>乐曲时长</span>
        <label className={styles.exact}>
          <input type="number" aria-label="乐曲总时长（秒）" min={4} max={600} step="any" required
            aria-invalid={invalid} aria-describedby={invalid ? warningId : undefined}
            value={draft ?? roundedSeconds(seconds)}
            onChange={(e) => {
              setDraft(e.currentTarget.value);
              onValidityChange(e.currentTarget.validity.valid);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") select(seconds);
            }}
            onBlur={(e) => {
              if (draft === null || invalid) return;
              select(roundedSeconds(e.currentTarget.valueAsNumber));
            }} />
          秒
        </label>
      </div>
      {invalid && <span id={warningId} className={styles.invalid} role="alert">请输入 4–600 秒，或选择下方时长。按 Esc 恢复为 {roundedSeconds(seconds)} 秒。</span>}
      {/* 在点击预设前避免数字框先失焦提交，Safari 点击按钮时没有 relatedTarget。 */}
      <div className={styles.options} onMouseDown={(e) => { if (draft !== null) e.preventDefault(); }}>
        {durationOptions.map((item) => (
          <button type="button" key={item.id} aria-pressed={active?.id === item.id}
            onClick={() => select(item.id === "long" ? lastLong : item.seconds)}>
            <strong>{item.label}</strong>
            <span>{item.hint}</span>
          </button>
        ))}
      </div>
      {active?.id === "long" && (
        <div className={styles.minutes} role="group" aria-label="长乐曲时长"
          onMouseDown={(e) => { if (draft !== null) e.preventDefault(); }}>
          {[120, 180].map((value) => (
            <button type="button" key={value} aria-pressed={display === value}
              onClick={() => select(value)}>{value / 60} 分钟</button>
          ))}
        </div>
      )}
    </fieldset>
  );
}
