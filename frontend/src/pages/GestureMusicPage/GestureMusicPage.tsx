import { lazy, Suspense, useRef, useState } from "react";
import { Button } from "../../components/Button/Button";
import { PlayIcon, StopIcon } from "../../components/icons";
import type { MusicBar } from "../../lib/gestureMusic/music";
import { poseLabel } from "../../lib/camera/handPosture";
import type { GestureMatch } from "../../lib/gestureMusic/recognition";
import { usePluginEnabled } from "../../lib/plugins";
import { PATTERNS, samplePattern } from "../../lib/teaching/patterns";
import { LESSON_PATTERNS } from "../../lib/teaching/wristPatterns";
import { GestureSurface } from "./GestureSurface";
import { RegionSelector } from "../../components/OrchestraScene/RegionSelector";
import { StageFullscreenButton } from "../../components/OrchestraScene/StageFullscreenButton";
import type { RecognitionRegion } from "../../lib/camera/recognitionRegion";
import { usePhrasePlayback } from "./usePhrasePlayback";
import { lengthLimit, usePhraseDraft } from "./usePhraseDraft";
import styles from "./GestureMusicPage.module.css";

const GestureLevelMode = lazy(() => import("./GestureLevelMode")
  .then((module) => ({ default: module.GestureLevelMode })));

type Meter = MusicBar["meter"];
const meters = [2, 3, 4] as const;
const instruments = { 2: "大提琴", 3: "长笛", 4: "小提琴" };
const names = { 2: "二拍", 3: "三拍", 4: "四拍" };
const guideKey = "cuearc.gestureMusic.guide.v1";
type Guide = { guided: boolean; step: number; hit: boolean };

function readGuide(hasDraft: boolean): Guide {
  try {
    const saved = JSON.parse(localStorage.getItem(guideKey) ?? "null");
    if (saved && typeof saved.guided === "boolean" && typeof saved.hit === "boolean" &&
      Number.isInteger(saved.step) && saved.step >= 0 && saved.step < meters.length) return saved;
  } catch { /* Storage is optional. */ }
  return { guided: !hasDraft, step: 0, hit: false };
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
  const stage = useRef<HTMLElement>(null);
  const levelEnabled = usePluginEnabled("gesture-level");
  const [levelMode, setLevelMode] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [reference, setReference] = useState<Meter>(2);
  const [region, setRegion] = useState<RecognitionRegion>("full");
  const [replaceAt, setReplaceAt] = useState<number | null>(null);
  const [recognized, setRecognized] = useState<Meter | null>(null);
  const [feedback, setFeedback] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const audio = usePhrasePlayback();
  const { bars, edit, canUndo, saveFailed } = usePhraseDraft(() => {
    if (guided) return;
    audio.stop();
    if (replaceAt !== null) resetInput();
    setReplaceAt(null);
    setFeedback("乐句已与其他标签页同步。");
  });
  const [guide, setGuide] = useState(() => readGuide(bars.length > 0));
  const { guided, step: guideStep, hit: guideHit } = guide;
  const saveGuide = (next: Guide) => {
    setGuide(next);
    try { localStorage.setItem(guideKey, JSON.stringify(next)); } catch { /* Continue in memory. */ }
  };
  const target = guided ? meters[guideStep] : reference;
  const full = bars.length === lengthLimit;

  const resetInput = () => {
    setResetKey((key) => key + 1);
    setRecognized(null);
    setFeedback("");
  };
  const enterLevel = () => {
    audio.stop();
    resetInput();
    setLevelMode(true);
  };
  const switchMode = (nextGuided: boolean) => {
    if (nextGuided === guided) return;
    audio.stop();
    resetInput();
    setReplaceAt(null);
    saveGuide({ ...guide, guided: nextGuided });
  };
  const nextLesson = () => {
    audio.stop();
    resetInput();
    const finished = guideStep === meters.length - 1;
    saveGuide({ guided: !finished, step: finished ? 0 : guideStep + 1, hit: false });
  };
  const audition = (meter: Meter) => {
    audio.stop();
    audio.activate();
    if (!guided && reference !== meter) {
      resetInput();
      setReference(meter);
    }
    audio.play({ meter, bpm: 92, amplitude: 0.65, harmony: false });
  };
  const onGesture = (bar: MusicBar, match: GestureMatch) => {
    if (audio.replaying) return;
    setRecognized(bar.meter);
    const timing = match.grade === "标准" ? "漂亮" : "跟上了";
    const verdict = match.posture && match.posture !== "手型待确认" ? `${timing} · ${poseLabel(match.posture)}` : timing;
    if (guided) {
      if (!guideHit && bar.meter === target) saveGuide({ ...guide, hit: true });
      setFeedback(bar.meter === target
        ? `${verdict} · ${names[target]}已完成。`
        : `${verdict} · 这次是${names[bar.meter]}，本关练${names[target]}。`);
      audio.play(bar);
      return;
    }
    if (full && replaceAt === null) return;
    edit({ type: "record", bar, slot: replaceAt }, (slot) => {
      setReplaceAt(null);
      setFeedback(`${verdict} · 已${replaceAt === null ? "录入" : "替换"}第 ${slot + 1} 小节 · ${instruments[bar.meter]}${bar.harmony ? "＋和声" : ""}`);
      audio.play(bar, slot);
    });
  };
  const undo = () => {
    audio.stop();
    resetInput();
    setReplaceAt(null);
    edit({ type: "undo" });
  };
  const selectSlot = (index: number) => {
    audio.stop();
    resetInput();
    setReplaceAt(replaceAt === index ? null : index);
    setReference(bars[index].meter);
  };
  const hint = audio.replaying ? "正在回听乐句。点「停止回听」可继续编辑。"
    : replaceAt !== null ? `打一个拍型，替换第 ${replaceAt + 1} 小节。再点这个小节可取消。`
    : full ? "八小节已录满。点一个小节可替换，也可以回听整段。"
    : bars.length === 0 ? "打一个拍型，录下第一小节。"
    : "继续挥拍可接下一小节，点已录的小节可替换。";
  const status = audio.error || (audio.replaying ? "" : feedback) ||
    (guided && guideHit ? `${names[target]}已完成。` : "");

  if (levelEnabled && levelMode) {
    return (
      <Suspense fallback={<p role="status">正在加载关卡…</p>}>
        <GestureLevelMode onExit={() => {
          setLevelMode(false);
          resetInput();
        }} />
      </Suspense>
    );
  }

  return (
    <article className={styles.page}>
      <header className={styles.header}>
        <div><p className="eyebrow">指挥体验</p><h1>手势作曲</h1></div>
        <div className={styles.modes} role="group" aria-label="游戏模式">
          <button type="button" aria-pressed={guided} onClick={() => switchMode(true)}>引导模式</button>
          <button type="button" aria-pressed={!guided} onClick={() => switchMode(false)}>自由创作</button>
          {levelEnabled && <button type="button" aria-pressed={false} onClick={enterLevel}>关卡模式</button>}
        </div>
      </header>
      <div className={styles.layout}>
        <section className={styles.studio} ref={stage} aria-label="指挥区">
          <div className={styles.stageHead}>
            <h2>{guided ? `用${names[target]}奏响${instruments[target]}` : "自由指挥"}</h2>
            {!guided && <StageFullscreenButton stage={stage} />}
            {guided && <span className={styles.count}>第 {guideStep + 1} / {meters.length} 关</span>}
          </div>
          {!guided && <p className={styles.hint}>{hint}</p>}
          {!guided && <RegionSelector value={region} onChange={(next) => {
            if (next !== region) { setRegion(next); resetInput(); }
          }} />}
          <GestureSurface meter={target} guided={guided} region={guided ? "full" : region} cue={audio.sounding?.id} resetKey={resetKey}
            enabled={!audio.replaying && (guided || !full || replaceAt !== null)}
            onActivate={audio.activate} onGesture={onGesture} onCameraChange={setCameraOn}
            onMiss={() => {
              setRecognized(null);
              setFeedback("差一点，按拍型挥一圈再回到起点。");
            }} />
          <div className={styles.feedback}>
            <span role="status">{status}</span>
            {!guided && <div className={styles.fullscreenPlayback}>
              <Button disabled={!bars.length} onClick={() => audio.replaying ? audio.stop() : audio.replay(bars)}>
                {audio.replaying ? "停止回听" : "回听乐句"}
              </Button>
              <Button disabled={!canUndo} onClick={undo}>撤销上一步</Button>
            </div>}
            {guided && <Button variant={guideHit ? "primary" : "ghost"} disabled={!guideHit} onClick={nextLesson}>
              {guideStep === meters.length - 1 ? "开始自由创作" : `下一关 · ${names[meters[guideStep + 1]]}`} →
            </Button>}
          </div>
        </section>
        <aside className={styles.palette} aria-label="旋律卡">
          <div className={styles.paletteHead}><div><p className="eyebrow">旋律卡</p><h2>林间清晨</h2></div>
            <span>{guided ? "点卡试听" : "选一张试听"}</span></div>
          {meters.map((meter, i) => {
            const card = (cameraOn ? cameraCards : paperCards)[i];
            const sounding = audio.sounding?.bar.meter === meter ? audio.sounding : null;
            return <button key={meter} type="button" className={styles.card} data-meter={meter} data-reference={target === meter}
              data-recognized={recognized === meter} aria-label={`试听${names[meter]} · ${instruments[meter]}${guided ? "" : "，查看挥拍方向"}`} onClick={() => audition(meter)}>
              <svg viewBox="0 0 64 50" aria-hidden="true">
                <path d={card.path} fill="none" stroke="currentColor" strokeWidth="1.7" />
                {!guided && !sounding && target === meter && <circle r="3.4" fill="currentColor" className={styles.travel}>
                  <animateMotion path={card.path} calcMode="linear" dur={`${.72 * meter}s`} repeatCount="indefinite" />
                </circle>}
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
      {!guided && <section className={styles.score} aria-label="我的乐句">
        <div className={styles.stageHead}><h2>我的乐句</h2><span className={styles.count}>{bars.length} / 8 小节</span></div>
        <ol className={styles.slots}>
          {Array.from({ length: lengthLimit }, (_, i) => {
            const bar = bars[i];
            return <li key={i}>{bar
              ? <button type="button" data-meter={bar.meter} data-sounding={audio.sounding?.slot === i} aria-pressed={replaceAt === i}
                  aria-label={`替换第 ${i + 1} 小节，${names[bar.meter]}，${instruments[bar.meter]}`} onClick={() => selectSlot(i)}>
                  <small>{i + 1} · {bar.meter}/4</small><strong>{instruments[bar.meter]}</strong>{bar.harmony && <small>＋和声</small>}
                </button>
              : <span className={styles.emptySlot} aria-label={`第 ${i + 1} 小节空位`}>{i + 1}</span>}</li>;
          })}
        </ol>
        <div className={styles.transport}>
          <Button variant="primary" disabled={!bars.length} onClick={() => audio.replaying ? audio.stop() : audio.replay(bars)}>
            {audio.replaying ? <StopIcon /> : <PlayIcon />}{audio.replaying ? "停止回听" : "回听乐句"}
          </Button>
          <Button disabled={!canUndo} onClick={undo}>撤销上一步</Button>
          {bars.length > 0 && <button type="button" className={styles.clear} onClick={() => {
            audio.stop();
            resetInput();
            setReplaceAt(null);
            edit({ type: "clear" });
          }}>清空乐句</button>}
          {saveFailed && <span role="status">本次修改只在当前页面有效，离开后可能丢失。</span>}
        </div>
      </section>}
    </article>
  );
}
