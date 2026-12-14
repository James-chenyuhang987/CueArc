import { useState } from "react";
import { HandShapeDiagram } from "./HandShapeDiagram";
import { Button } from "../Button/Button";
import styles from "./HandShapePractice.module.css";

const steps = [
  { posture: "张掌", cue: "手心朝摄像头，舒展四指。" },
  { posture: "半握", cue: "保持手位，轻轻弯曲四指。" },
  { posture: "握拳", cue: "四指收进掌心，拇指自然搭在外侧。" },
] as const;

export function HandShapePractice() {
  const [step, setStep] = useState(0);
  const [bpm, setBpm] = useState(80);
  const [playing, setPlaying] = useState(false);
  const { posture, cue } = steps[step];

  return (
    <section id="hand-shape-practice" className={styles.practice} aria-labelledby="hand-shape-title">
      <header>
        <h2 id="hand-shape-title">手型观察</h2>
        <p>跟着动画活动手指，观察三种手型。</p>
      </header>
      <div className={styles.steps} role="group" aria-label="手型步骤">
        {steps.map((item, index) => (
          <button key={item.posture} type="button" aria-pressed={step === index}
            onClick={() => setStep(index)}>{index + 1} {item.posture}</button>
        ))}
      </div>
      <div className={styles.example}>
        <div className={styles.diagram} data-playing={playing}
          style={{ animationDuration: (60 / bpm) + "s" }}>
          <HandShapeDiagram posture={posture} />
        </div>
        <div className={styles.instruction} aria-live="polite">
          <strong>{posture}</strong>
          <p>{cue}</p>
        </div>
      </div>
      <div className={styles.controls}>
        <Button onClick={() => setPlaying(!playing)}>{playing ? "暂停手型示范" : "播放手型示范"}</Button>
        <label className={styles.speed}>
          <input type="range" aria-label="手型示范速度" aria-valuetext={bpm + " BPM"}
            min={60} max={144} step={2} value={bpm} onChange={(event) => setBpm(Number(event.target.value))} />
          <output>{bpm} BPM</output>
        </label>
        <Button variant="primary" onClick={() => setStep((step + 1) % steps.length)}>
          {step < steps.length - 1 ? "下一步" : "从第一步重练"}
        </Button>
      </div>
    </section>
  );
}
