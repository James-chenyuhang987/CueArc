import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button/Button";
import { resetPracticeInput } from "../../lib/practiceAudio";
import { playVolumeSample } from "../../lib/teaching/lessonAudio";
import { useVolumeStore } from "../../lib/volume";
import styles from "./SettingsPage.module.css";

export function VolumeSettings() {
  const { level, muted, saved, setVolume } = useVolumeStore();
  const percent = muted ? 0 : level;
  const preview = useRef<AudioContext | null>(null);
  const [failed, setFailed] = useState(false);

  // 切页或静音时丢弃预排的音符，避免取消静音后接着响。
  useEffect(() => () => {
    void preview.current?.close().catch(() => {});
    preview.current = null;
  }, [muted]);

  const listen = async () => {
    setFailed(false);
    try {
      const ctx = preview.current ??= new AudioContext();
      if (ctx.state === "suspended") await ctx.resume();
      if (preview.current !== ctx || useVolumeStore.getState().muted) return;
      resetPracticeInput(ctx);
      playVolumeSample(ctx);
    } catch {
      setFailed(true);
    }
  };

  return <>
    <div className={styles.cardHead}>
      <div className={styles.volumeHeading}>
        <label className={styles.cardTitle} htmlFor="playback-volume">总音量</label>
        <output htmlFor="playback-volume">{percent}%</output>
      </div>
      <p className={styles.note}>控制 CueArc 的播放音量，练习录像和导出文件保留原音量。</p>
    </div>
    <input id="playback-volume" className={styles.volumeSlider} type="range"
      min={0} max={100} step={1} value={percent} aria-valuetext={muted ? "静音" : `${percent}%`}
      onChange={event => setVolume(event.currentTarget.valueAsNumber)} />
    <div className={styles.cardFoot}>
      <label className={styles.pluginToggle}>
        <input type="checkbox" role="switch" checked={muted}
          onChange={() => setVolume(muted ? level : 0)} />
        静音
      </label>
      <Button variant="primary" disabled={muted} onClick={listen}>试听</Button>
    </div>
    {!saved && <p className={styles.errorNote} role="status">音量已调整，但无法保存，刷新后需要重新设置。</p>}
    {failed && <p className={styles.errorNote} role="alert">试听失败，请检查音频设备后重试。</p>}
  </>;
}
