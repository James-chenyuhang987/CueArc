import type { ConductMode } from "../../lib/conductMode";
import { baton, ready } from "../../lib/baton/device";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CALIBRATION_TAPS, MAX_LATENCY_MS, LatencyCalibrator, clearLatency, readLatencyMs, setLatencyMs,
  tapTime, type CalibrationResult,
} from "../../lib/teaching/latency";
import { Button } from "../Button/Button";
import { useVolumeStore } from "../../lib/volume";
import styles from "./LatencyCalibration.module.css";

/**
 * 音画延迟校准的界面：跟着咔哒声敲十下，把「你 + 这套设备」的固定偏移量出来。
 *
 * 为什么值得做成一个专门的步骤：戴蓝牙耳机的人不校准的话，每一拍都会被判成
 * 拖了两百毫秒 —— 分数低得莫名其妙，而且怎么练都不会好。理由详见
 * `lib/teaching/latency.ts` 的文件头。
 */

/** 敲得比这还散，说明这一轮没敲准，值不可信。 */
const UNRELIABLE_SPREAD_MS = 60;

export function LatencyCalibration({ compact = false, mode = "camera" }: { compact?: boolean; mode?: ConductMode }) {
  const stick = mode === "baton";
  const connected = ready(useSyncExternalStore(baton.subscribe, baton.snapshot));
  const { level, muted, setVolume } = useVolumeStore();
  const [saved, setSaved] = useState(() => readLatencyMs(mode));
  const [manual, setManual] = useState(() => String(saved ?? 0));
  const manualValid = !!manual.trim() && Number.isInteger(Number(manual)) && Math.abs(Number(manual)) <= MAX_LATENCY_MS;
  const [starting, setStarting] = useState(false);
  const [running, setRunning] = useState(false);
  const [taps, setTaps] = useState(0);
  const [last, setLast] = useState<number | null>(null);
  const [result, setResult] = useState<CalibrationResult | null>(null);
  const [error, setError] = useState("");
  const ref = useRef<LatencyCalibrator | null>(null);

  const finish = useCallback(() => {
    const c = ref.current;
    if (!c) return;
    const r = c.result();
    c.stop();
    ref.current = null;
    setRunning(false);
    setResult(r);
    if (!r) setError("有效拍点不足。请跟着节拍声再测一次。");
  }, []);

  const tap = useCallback((timeStamp: number) => {
    const c = ref.current;
    if (!c?.running || document.hidden) return;
    const off = c.tap(tapTime(timeStamp));
    if (off !== null) setLast(off);
    setTaps(c.taps);
    if (c.done) finish();
  }, [finish]);

  const interrupt = useCallback((message: string) => {
    const c = ref.current;
    if (!c) return;
    ref.current = null;
    c.stop();
    setStarting(false);
    setRunning(false);
    setResult(null);
    setError(message);
  }, []);

  useEffect(() => {
    const hide = () => {
      if (document.hidden) interrupt("已切到后台，测量停止。请重新校准。");
    };
    document.addEventListener("visibilitychange",hide);
    return () => document.removeEventListener("visibilitychange",hide);
  }, [interrupt]);

  useEffect(() => {
    if (!running) return;
    if (stick) {
      const lost = () => {
        if (!ready(baton.snapshot())) interrupt("体感中断，请重新连接后再测。");
      };
      if (!connected) { lost(); return; }
      baton.resetSwing();
      const stopMonitoring = baton.subscribe(lost);
      const stopReading = baton.onFrame(f => { if (f.stroke) tap(f.stroke.at); });
      return () => { stopMonitoring(); stopReading(); };
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || e.ctrlKey || e.metaKey || e.altKey ||
        (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable=true]"))) return;
      e.preventDefault(); // 空格默认会滚动页面
      tap(e.timeStamp);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [running, tap, stick, connected, interrupt]);

  useEffect(() => () => {
    const active = ref.current;
    ref.current = null;
    active?.stop();
  }, []);

  const start = async () => {
    if (ref.current) return;
    setStarting(true);
    setError("");
    setResult(null);
    setLast(null);
    setTaps(0);
    const c = new LatencyCalibrator();
    ref.current = c;
    try {
      await c.start();
      if (ref.current !== c) return;
      setStarting(false);
      setRunning(true);
    } catch {
      if (ref.current !== c) return;
      ref.current = null;
      setStarting(false);
      setError("节拍器未能启动，请检查音频设备后重试。");
    }
  };

  const apply = (offset: number) => {
    if (!setLatencyMs(offset,mode)) {
      setError("校准值未保存，请允许浏览器保存网站数据后重试。");
      return;
    }
    setError("");
    setSaved(offset);
    setManual(String(offset));
    setResult(null);
  };

  const reset = () => {
    if (!clearLatency(mode)) {
      setError("未能清除校准值，请检查浏览器的网站数据权限。");
      return;
    }
    setError("");
    setSaved(null);
    setManual("0");
    setResult(null);
  };

  const signed = (ms: number) => `${ms > 0 ? "+" : ""}${ms} 毫秒`;

  const progress = (<>
    <span className={styles.tapBig}>{taps} / {CALIBRATION_TAPS}</span>
    <span className={styles.tapHint}>{stick ? "听到节拍声就落棒回弹" : "听到节拍声就点这里，或按空格键"}</span>
    {last !== null && (
      <span className={styles.tapLast}>
        {Math.round(last) === 0 ? "踩准了" : `本拍${last > 0 ? "晚" : "早"} ${Math.abs(last).toFixed(0)} 毫秒`}
      </span>
    )}
  </>);

  return (
    <div className={compact ? styles.compact : styles.wrap}>
      {!compact && (
        <p className={styles.intro}>
          {stick ? connected ? "跟着节拍声落棒 " + CALIBRATION_TAPS + " 次，测量手柄和声音的合计偏移。" :
            "先连接并校准右手柄，再跟着声音落棒测量延迟。两种指挥方式分别保存校准值。" :
            "用练习时的耳机或音箱播放节拍，跟着敲 " + CALIBRATION_TAPS + " 下。"}
        </p>
      )}

      <div className={styles.statusRow}>
        <span className="mono-chip">
          {saved === null ? "未校准" : `已校准 ${signed(saved)}`}
        </span>
        {saved !== null && !running && !starting && (
          <button type="button" className={styles.link} onClick={reset}>
            清除
          </button>
        )}
      </div>

      {running ? (
        <>
          {stick ? <div role="status" className={styles.tapPad}>{progress}</div> :
            <button type="button" className={styles.tapPad}
              onPointerDown={(event) => {
                if (event.isPrimary && event.button === 0) tap(event.timeStamp);
              }}
              onClick={(event) => {
                // 键盘与辅助设备触发的点击通常没有对应的 pointerdown。
                if (event.detail === 0) tap(event.timeStamp);
              }}>{progress}</button>}
          <div className={styles.actions}>
            <Button onClick={finish}>结束测量</Button>
          </div>
        </>
      ) : result ? (
        <div className={styles.result}>
          <p className={styles.resultLine}>
            拍点偏移 <strong>{result.offsetMs > 0 ? "+" : ""}{result.offsetMs} 毫秒</strong>
            （{result.taps} 次有效{stick ? "落棒" : "敲击"}，波动 {result.spreadMs} 毫秒）。
          </p>
          <p className={styles.resultNote}>
            {result.spreadMs > UNRELIABLE_SPREAD_MS
              ? "拍点时间波动较大。听稳节拍后再测一次。"
              : Math.abs(result.offsetMs) > 120
                ? "拍点偏移较大。可再测一次，确认后保存。"
                : "保存后，关卡、跟练和考试将应用此偏移。"}
          </p>
          <div className={styles.actions}>
            <Button variant="primary" disabled={result.spreadMs > UNRELIABLE_SPREAD_MS} onClick={() => apply(result.offsetMs)}>保存校准值</Button>
            <Button onClick={start} disabled={stick && !connected}>再测一次</Button>
          </div>
        </div>
      ) : (
        <div className={styles.actions}>
          {muted ? <Button onClick={() => setVolume(level)}>取消静音（{level}%）</Button>
          : <Button variant="primary" onClick={start} disabled={starting || (stick && !connected)}>
            {starting ? "正在启动…" : saved === null ? "开始校准" : "重新校准"}
          </Button>}
        </div>
      )}

      {!compact && !running && !starting && (
        <details className={styles.manual}>
          <summary>手动微调</summary>
          <label>
            补偿（毫秒）
            <input type="number" min={-MAX_LATENCY_MS} max={MAX_LATENCY_MS} step={1}
              value={manual} onChange={(e) => setManual(e.target.value)} />
          </label>
          <Button disabled={!manualValid} onClick={() => apply(Number(manual))}>保存补偿</Button>
          <p>总被判晚时增加数值，总被判早时减小数值。</p>
        </details>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  );
}
