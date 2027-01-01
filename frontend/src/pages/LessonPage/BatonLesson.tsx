import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AgentChat } from "../../components/AgentChat/AgentChat";
import { BatonRunner } from "../../components/Baton/BatonRunner";
import { Button } from "../../components/Button/Button";
import { lessonChart } from "../../lib/baton/chart";
import { batonLesson, batonUnits } from "../../lib/baton/curriculum";
import { usePluginEnabled } from "../../lib/plugins";
import { ADVANCED_LESSONS, studySignature } from "../../lib/teaching/advanced";
import { LESSONS, type Lesson } from "../../lib/teaching/curriculum";
import { lessonSource } from "../../lib/teaching/pieceSources";
import { readScores, recordScore } from "../../lib/teaching/progress";
import { usePracticePiece } from "../../lib/teaching/usePracticePiece";
import { useAppStore } from "../../state/store";
import styles from "../../components/Baton/BatonPage.module.css";

export function BatonLesson({ lesson }: { lesson: Lesson }) {
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => { page.current?.closest("main")?.scrollTo(0,0); },[lesson.id]);
  const content = useMemo(() => batonLesson(lesson), [lesson]);
  const [meter, setMeter] = useState(lesson.meters[0]);
  const [bpm, setBpm] = useState(lesson.bpm);
  const [active, setActive] = useState(false);
  const openLesson = useAppStore(s => s.openLesson);
  const go = useAppStore(s => s.setActivePage);
  const openSettings = useAppStore(s => s.openSettings);
  const levels = usePluginEnabled("gesture-level");
  const advanced = !!lesson.study;
  const lessons = advanced ? ADVANCED_LESSONS : LESSONS;
  const index = lessons.findIndex(l => l.id === lesson.id);
  const next = lessons[index+1];
  const [best,setBest] = useState<number | undefined>(() => readScores(advanced,"baton")[lesson.id]);
  const chart = useMemo(() => lessonChart(lesson,meter,bpm),[lesson,meter,bpm]);
  const { piece } = usePracticePiece(lessonSource(lesson,meter));
  const prepared = piece && piece.bpm === bpm && piece.meter === meter && piece.bars === lesson.music.bars ? piece : null;
  const step = lesson.study ? studySignature(lesson.study) : meter === 1 ? "3/4 · 一挥" : meter + "/4";
  const advance = () => next ? openLesson(next.id) : go(advanced ? "teach-exam" : "teach-advanced");
  const nextLabel = next ? "下一课" : advanced ? "进入考试" : "进阶教学";
  return <article ref={page} className={styles.page}>
    <header className={styles.header}>
      <button type="button" onClick={() => go(advanced ? "teach-advanced" : "teach")}>← 返回课程</button>
      <span>{advanced ? "进阶教学" : batonUnits[lesson.unit-1].title}　{advanced ? "A" : ""}{index+1} / {lessons.length}</span>
      <button type="button" onClick={advance} disabled={active}>{nextLabel} →</button>
    </header>
    <div className={styles.layout} data-playing={active}>
      <section className={styles.notes}>
        <div className={styles.intro}>
          <span className="eyebrow">右手指挥棒　·　{step}</span>
          <h1>{content.title}</h1>
          <p>{content.goal}</p>
        </div>
        <div className={styles.detail}>
          <ol className={styles.points}>
            {content.points.map((point,i) => <li key={i}><b>{i+1}</b><span>{point}</span></li>)}
          </ol>
          <p className={styles.coach}>{content.pitfalls[0]}</p>
          <div className={styles.meta}>
            <span>{lesson.music.bars} 小节　约 {Math.round(chart.duration/1000)} 秒</span>
            {best != null && <span>本课最高 {best} 分</span>}
          </div>
          <div className={styles.links}>
            {levels && <button type="button" disabled={active} onClick={() => go("gesture-music")}>指挥关卡 ↗</button>}
            <button type="button" disabled={active} onClick={() => openSettings("latency", { keepPractice: true })}>音画延迟校准</button>
          </div>
          <details className={styles.chat}>
            <summary>问课程助手</summary>
            <AgentChat suggestions={["我练习时该先注意什么？","这个动作容易在哪里出错？","指挥棒怎么连接？"]} maxHeight={240} />
          </details>
        </div>
      </section>
      <div className={styles.console}>
        <BatonRunner key={meter+"-"+bpm} kind="lesson" chart={chart}
          audio={prepared ? {piece:prepared} : {lesson,meter}}
          onActive={setActive} onFinish={r => {
            recordScore(lesson.id,r.total,"baton");
            setBest(value => Math.max(value ?? 0,r.total));
          }}
          settings={<div className={styles.options}>
            {lesson.meters.length > 1 && lesson.meters.map(m => <button type="button" key={m}
              aria-pressed={m === meter} onClick={() => setMeter(m)}>{m}/4</button>)}
            <label>速度
              <input type="range" min={50} max={lesson.study?.kind === "offbeat" ? 102 : 128} value={bpm}
                onChange={e => setBpm(+e.target.value)} />
              <output>{bpm} BPM</output>
            </label>
            <button type="button" disabled={bpm === lesson.bpm} onClick={() => setBpm(lesson.bpm)}>原速</button>
          </div>}
          next={<Button onClick={advance}>{nextLabel} →</Button>} />
      </div>
    </div>
  </article>;
}
