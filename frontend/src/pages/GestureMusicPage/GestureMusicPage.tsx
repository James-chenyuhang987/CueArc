import { lazy, Suspense, useState } from "react";
import { Button } from "../../components/Button/Button";
import { PlayIcon } from "../../components/icons";
import type { MusicBar } from "../../lib/gestureMusic/music";
import { poseLabel } from "../../lib/camera/handPosture";
import type { GestureMatch } from "../../lib/gestureMusic/recognition";
import { usePluginEnabled } from "../../lib/plugins";
import { PATTERNS, samplePattern } from "../../lib/teaching/patterns";
import { LESSON_PATTERNS } from "../../lib/teaching/wristPatterns";
import { GestureSurface } from "./GestureSurface";
import { usePhrasePlayback } from "./usePhrasePlayback";
import styles from "./GestureMusicPage.module.css";

const GestureLevelMode = lazy(() => import("./GestureLevelMode")
  .then((module) => ({ default: module.GestureLevelMode })));

type Meter = MusicBar["meter"];
const meters = [2, 3, 4] as const;
const instruments = { 2: "大提琴", 3: "长笛", 4: "小提琴" };
const names = { 2: "二拍", 3: "三拍", 4: "四拍" };
const guideKey = "cuearc.gestureMusic.guide.v1";
type Guide = { step: number; hit: boolean };

function readGuide(): Guide {
  try {
    const { step, hit } = JSON.parse(localStorage.getItem(guideKey) ?? "{}") ?? {};
    if (Number.isInteger(step) && step >= 0 && step < meters.length && typeof hit === "boolean") {
      return { step, hit };
    }
  } catch { /* Storage is optional. */ }
  return { step: 0, hit: false };
}

function melodyCards(patterns: typeof PATTERNS) {
  return meters.map(meter => ({
    path: samplePattern(patterns[meter], 24).map((point, i) =>
      `${i === 0 ? "M" : "L"}${(7 + point.x * 49).toFixed(1)} ${(3 + (1 - point.y) * 43).toFixed(1)}`).join(" "),
    mnemonic: patterns[meter].mnemonic.join("、"),
  }));
}
const paperCards = melodyCards(PATTERNS);
const cameraCards = melodyCards(LESSON_PATTERNS);
function beginTravel(animation: SVGAnimateMotionElement | null) {
  animation?.beginElement();
}

export function GestureMusicPage() {
  const levelEnabled = usePluginEnabled("gesture-level");
  const [levelMode, setLevelMode] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [recognized, setRecognized] = useState<Meter | null>(null);
  const [feedback, setFeedback] = useState("");
  const audio = usePhrasePlayback();
  const [guide, setGuide] = useState(readGuide);
  const { step, hit } = guide;
  const target = meters[step];
  const lastStep = step === meters.length - 1;
  const saveGuide = (next: Guide) => {
    setGuide(next);
    try { localStorage.setItem(guideKey, JSON.stringify(next)); } catch { /* Continue in memory. */ }
  };
  const resetInput = () => {
    audio.stop();
    setRecognized(null);
    setFeedback("");
  };
  const enterLevel = () => {
    resetInput();
    setLevelMode(true);
  };
  const nextLesson = () => {
    saveGuide({ step: lastStep ? 0 : step + 1, hit: false });
    if (lastStep && levelEnabled) enterLevel();
    else resetInput();
  };
  const audition = (meter: Meter) => {
    audio.stop();
    audio.activate();
    audio.play({ meter, bpm: 92, amplitude: 0.65 });
  };
  const onGesture = (match: GestureMatch) => {
    const { meter, bpm, intensity } = match;
    setRecognized(meter);
    const timing = match.grade === "标准" ? "漂亮" : "跟上了";
    const verdict = match.posture && match.posture !== "手型待确认" ? `${timing} · ${poseLabel(match.posture)}` : timing;
    if (!hit && meter === target) saveGuide({ step, hit: true });
    setFeedback(meter === target
      ? `${verdict} · ${names[target]}已完成。`
      : `${verdict} · 这次是${names[meter]}，本关练${names[target]}。`);
    audio.play({ meter, bpm, amplitude: intensity });
  };
  const status = audio.error || feedback || (hit ? `${names[target]}已完成。` : "");

  if (levelEnabled && levelMode) {
    return (
      <Suspense fallback={<p role="status">正在加载关卡…</p>}>
        <GestureLevelMode onExit={() => setLevelMode(false)} />
      </Suspense>
    );
  }

  return (
    <article className={styles.page}>
      <header className={styles.header}>
        <div><p className="eyebrow">指挥体验</p><h1>手势作曲</h1></div>
        <div className={styles.modes} role="group" aria-label="游戏模式">
          <span aria-current="true">引导模式</span>
          {levelEnabled && <button type="button" onClick={enterLevel}>关卡模式</button>}
        </div>
      </header>
      <div className={styles.layout}>
        <section className={styles.studio} aria-label="指挥区">
          <div className={styles.stageHead}>
            <h2>用{names[target]}奏响{instruments[target]}</h2>
            <span className={styles.count}>第 {step + 1} / {meters.length} 关</span>
          </div>
          <GestureSurface meter={target}
            onActivate={audio.activate} onGesture={onGesture} onCameraChange={setCameraOn}
            onMiss={() => {
              setRecognized(null);
              setFeedback("差一点，按拍型挥一圈再回到起点。");
            }} />
          <div className={styles.feedback}>
            <span role="status">{status}</span>
            <Button variant={hit ? "primary" : "ghost"} disabled={!hit} onClick={nextLesson}>
              {lastStep ? (levelEnabled ? "进入关卡模式" : "再练一轮") : `下一关 · ${names[meters[step + 1]]}`} →
            </Button>
          </div>
        </section>
        <aside className={styles.palette} aria-label="旋律卡">
          <div className={styles.paletteHead}><div><p className="eyebrow">旋律卡</p><h2>林间清晨</h2></div>
            <span>点卡试听</span></div>
          {meters.map((meter, i) => {
            const card = (cameraOn ? cameraCards : paperCards)[i];
            const sounding = audio.sounding?.bar.meter === meter ? audio.sounding : null;
            return <button key={meter} type="button" className={styles.card} data-meter={meter} data-reference={target === meter}
              data-recognized={recognized === meter} aria-label={`试听${names[meter]} · ${instruments[meter]}`} onClick={() => audition(meter)}>
              <svg viewBox="0 0 64 50" aria-hidden="true">
                <path d={card.path} fill="none" stroke="currentColor" strokeWidth="1.7" />
                {sounding && <circle key={sounding.id} r="3.6" fill="currentColor" className={styles.travel}>
                  <animateMotion ref={beginTravel} begin="indefinite" path={card.path} calcMode="linear" dur={`${60 * meter / sounding.bar.bpm}s`} fill="freeze" />
                </circle>}
              </svg>
              <span className={styles.cardText}><strong>{instruments[meter]}</strong><small>{names[meter]} · {card.mnemonic}</small></span>
              <span className={styles.cardPlay}>{sounding ? "演奏中" : <PlayIcon size={14} />}</span>
            </button>;
          })}
        </aside>
      </div>
    </article>
  );
}
