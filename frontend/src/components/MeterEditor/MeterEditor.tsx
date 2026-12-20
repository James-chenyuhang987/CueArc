import { useState } from "react";
import type { MeterChange } from "../../lib/api";
import { clockTime, roundedSeconds } from "../../lib/duration";
import { METER_OPTIONS, meterInfo, meterPlan } from "../../lib/meter";
import styles from "./MeterEditor.module.css";

interface Props {
  initial: string;
  changes?: MeterChange[];
  total: number;
  bpm: number;
  disabled: boolean;
  recorded: boolean;
  onCommit: (patch: { time_signature: string; meter_changes: MeterChange[] }) => void;
}

function TimeInput({ index, value, min, max, onCommit, onPreview }: {
  index: number; value: number; min: number; max: number; onCommit: (value: number) => void;
  onPreview: (value: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <label className={styles.time}>
      <input type="number" aria-label={`第 ${index} 次换拍时间（秒）`} step={.01} min={min} max={max}
        value={text ?? roundedSeconds(value)} onChange={e => {
          setText(e.target.value);
          const n = e.target.valueAsNumber;
          onPreview(n >= min && n <= max ? roundedSeconds(n) : null);
        }}
        onKeyDown={e => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") { setText(null); onPreview(null); }
        }}
        onBlur={e => {
          const n = e.currentTarget.valueAsNumber;
          if (text != null && Number.isFinite(n) && n !== roundedSeconds(value)) onCommit(Math.min(max, Math.max(min, roundedSeconds(n))));
          setText(null);
          onPreview(null);
        }} />
      秒起
    </label>
  );
}

/** 宽度按音乐秒数比例绘制。短区间留一条标记，详细时间始终能在下方或标题中看到。 */
export function MeterStrip({ plan, total, playhead }: { plan: MeterChange[]; total: number; playhead?: number }) {
  if (plan.length < 2) return null;
  return (
    <ol className={styles.strip} aria-label="全曲拍号">
      {plan.map(({ at, time_signature }, i) => {
        const end = plan[i + 1]?.at ?? total;
        const label = time_signature + " · " + clockTime(at) + " – " + clockTime(end);
        const active = playhead != null && playhead >= at && playhead < end;
        return (
          <li key={i} style={{ flexGrow: end - at }} title={label} aria-label={label} aria-current={active ? "step" : undefined}>
            <b>{time_signature}</b><span> · {roundedSeconds(end - at)} 秒</span>
          </li>
        );
      })}
    </ol>
  );
}

export function MeterEditor({ initial, changes, total, bpm, disabled, recorded, onCommit }: Props) {
  const [preview, setPreview] = useState<{ index: number; at: number } | null>(null);
  const plan = meterPlan(initial, changes, total);
  const shown = plan.map((item, i) => preview?.index === i ? { ...item, at: preview.at } : item);
  const commit = (next: MeterChange[]) => {
    const [first, ...rest] = meterPlan(next[0].time_signature, next.slice(1), total);
    onCommit({ time_signature: first.time_signature, meter_changes: rest });
  };
  const update = (index: number, patch: Partial<MeterChange>) =>
    commit(plan.map((s, i) => i === index ? { ...s, ...patch } : s));
  const last = plan[plan.length - 1];
  const remaining = total - last.at;
  const add = () => {
    const { barSeconds } = meterInfo(last.time_signature, bpm);
    const nearest = Math.round(remaining / 2 / barSeconds) * barSeconds;
    const at = last.at + (nearest >= .5 && nearest <= remaining - .5 ? nearest : remaining / 2);
    commit([...plan, { at, time_signature: last.time_signature === "3/4" ? "4/4" : "3/4" }]);
  };
  return (
    <fieldset disabled={disabled} className={styles.editor} aria-label="拍号与换拍">
      <div className={styles.head}>
        <h2>拍号与换拍</h2>
        <div className={styles.actions}>
          {plan.length === 1 && total >= 11 && (
            <button type="button" onClick={() => commit([{ at: 0, time_signature: "4/4" }, { at: 10, time_signature: "3/4" }])}>
              4/4 → 第 10 秒转 3/4
            </button>
          )}
          {plan.length > 1 && <button type="button" onClick={() => commit([plan[0]])}>恢复固定拍号</button>}
          <button type="button" className={styles.add} disabled={remaining < 1} onClick={add}>＋ 添加换拍</button>
        </div>
      </div>
      <MeterStrip plan={shown} total={total} />
      <div className={styles.rows}>
        {plan.map(({ at, time_signature }, index) => {
          const end = plan[index + 1]?.at ?? total;
          const { grouping, meter } = meterInfo(time_signature, bpm);
          const prior = plan[index - 1];
          const bar = prior ? meterInfo(prior.time_signature, bpm).barSeconds : 0;
          const snap = prior ? prior.at + Math.max(1, Math.round((at - prior.at) / bar)) * bar : 0;
          const min = prior ? roundedSeconds(prior.at + Math.min(.5, at - prior.at)) : 0;
          const max = roundedSeconds(end - Math.min(.5, end - at));
          const alternatives: string[] = METER_OPTIONS.includes(time_signature as typeof METER_OPTIONS[number])
            ? [...METER_OPTIONS] : [...METER_OPTIONS, time_signature];
          return (
            <div className={styles.row} key={index}>
              {index ? <TimeInput index={index} value={at} min={min} max={max} onCommit={v => update(index, { at: v })}
                onPreview={v => setPreview(v == null ? null : { index, at: v })} />
                : <span className={styles.start}>乐曲开头</span>}
              <select aria-label={index ? `第 ${index} 次换拍拍号` : "开头拍号"} value={time_signature}
                onChange={e => update(index, { time_signature: e.target.value })}>
                {alternatives.map(ts => <option key={ts} value={ts}>{ts}</option>)}
              </select>
              <span className={styles.beats}>{time_signature === "3/8" ? "三拍一挥" : meter + (grouping ? " 大拍 · " + grouping : " 拍")}</span>
              <span className={styles.range}>{clockTime(shown[index].at)} – {clockTime(shown[index + 1]?.at ?? total)}
                {" · "}{roundedSeconds((shown[index + 1]?.at ?? total) - shown[index].at)} 秒</span>
              <div className={styles.tools}>
                {index > 0 && snap >= min && snap <= max && Math.abs(at - snap) > .005 && (
                  <button type="button" onClick={() => update(index, { at: snap })} title="整小节结束后再换拍">
                    对齐小节 {clockTime(snap)}
                  </button>
                )}
                {index > 0 && <button type="button" aria-label={`删除第 ${index} 次换拍`}
                  onClick={() => commit(plan.filter((_, i) => index !== i))}>移除</button>}
              </div>
            </div>
          );
        })}
      </div>
      <p>换拍时从第一拍开始，段落强弱和配器保持不变。{recorded && "修改后请重新生成音轨，原录音会保留。"}</p>
    </fieldset>
  );
}
