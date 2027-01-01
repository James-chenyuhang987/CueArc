import { batonLesson, batonUnits } from "../../lib/baton/curriculum";
import { BatonLink } from "../../components/Baton/BatonSettings";
import { useLayoutEffect, useRef } from "react";
import { readScores } from "../../lib/teaching/progress";
import { ADVANCED_LESSONS } from "../../lib/teaching/advanced";
import { AdvancedCatalog } from "./AdvancedCatalog";
import { type Unit, LESSONS, UNITS, lessonIndex, lessonsOfUnit } from "../../lib/teaching/curriculum";
import { samplePattern } from "../../lib/teaching/patterns";
import { WRIST_PATTERNS } from "../../lib/teaching/wristPatterns";
import { useAppStore } from "../../state/store";
import styles from "./TeachPage.module.css";

function makeTrace(meter: 1 | 4, width: number) {
  const pattern = WRIST_PATTERNS[meter];
  const points = samplePattern(pattern, 40)
    .map(({ x, y }) => `${(width * x).toFixed(1)},${(100 * (1 - y)).toFixed(1)}`);
  return {
    line: points.join(" "),
    motion: points.join(";"),
    beats: pattern.ictus.map(({ x, y }) => ({ x: width * x, y: 100 * (1 - y) })),
    center: width / 2,
  };
}

const traces = { 1: makeTrace(1, 185), 4: makeTrace(4, 100) };

function BeatTrace({ x, y, size, meter = 4 }: { x: number; y: number; size: number; meter?: 1 | 4 }) {
  const trace = traces[meter];
  return (
    <g transform={`translate(${x} ${y}) scale(${size / 100})`}>
      <line className={styles.midline} x1={trace.center} x2={trace.center} y1="7" y2="95" />
      <polyline className={styles.trace} points={trace.line} vectorEffect="non-scaling-stroke" />
      {trace.beats.map((point, i) => (
        <circle key={i} className={styles.beat} cx={point.x} cy={point.y} r="3.2" />
      ))}
      <circle className={styles.cursor} r="4">
        <animateMotion values={trace.motion} calcMode="linear" dur={meter === 1 ? "1.5s" : "3.2s"} repeatCount="indefinite" />
      </circle>
    </g>
  );
}

function UnitCover({ unit, stick }: { unit: Unit; stick: boolean }) {
  if (stick) {
    const paths = {
      1: "M103 79 Q105 38 47 76 Q87 10 194 76 Q187 22 124 68 Q77 -31 103 79",
      2: "M47 72 Q71 -25 106 78 Q117 38 137 78 Q157 28 181 78",
      3: "M30 78 Q45 39 64 78 Q84 21 101 78 Q127 0 151 78 Q173 -29 206 78",
      4: "M37 78 Q79 -20 125 78 Q144 25 157 78 Q164 37 173 78 Q179 48 188 78",
      5: "",
    };
    return <svg className={styles.diagram} viewBox="0 0 240 112" aria-label={batonUnits[unit-1].summary} role="img">
      <path d="M20 78H220" className={styles.midline}/>
      <path d={paths[unit]} className={styles.trace} strokeDasharray="3 3"/>
      <g transform={"translate(" + (unit === 1 ? "103" : unit === 2 ? "106" : unit === 3 ? "151" : "125") + " 78) rotate(-33)"}
        fill="var(--beat-left)">
        <path d="M0 -.75L80 -2V2L0 .75Z"/><circle r="4" />
        <rect x="71" y="-4" width="28" height="8" rx="4" fill="var(--surface)" stroke="var(--beat-left)"/>
        <path d="M75 -4V4" stroke="var(--beat-left)" strokeWidth="2"/>
      </g>
    </svg>;
  }
  if (unit === 1) {
    return <svg className={styles.diagram} viewBox="0 0 240 112" role="img" aria-label="右手四拍">
      <g transform="translate(120 -5) scale(1.6 1) translate(-60 0)"><BeatTrace x={0} y={-4} size={120} /></g>
    </svg>;
  }
  if (unit === 2) {
    return <svg className={styles.diagram} viewBox="0 0 240 112" role="img" aria-label="左手轻提预备，示意弦乐进入">
      <g className={styles.gold}>
        <path className={styles.trace} d="M40 81 C85 81 78 21 125 21 Q146 21 183 66"/>
        {[[40,81],[125,21],[183,66]].map(([x,y]) => <circle key={x} fill="currentColor" cx={x} cy={y} r="3.5"/>)}
        <circle className={styles.cursor} r="4"><animateMotion path="M40 81 C85 81 78 21 125 21 Q146 21 183 66" dur="3s" repeatCount="indefinite" /></circle>
      </g>
      <text x="40" y="101">放松</text><text x="125" y="46">预备</text><text x="183" y="89">进入</text>
    </svg>;
  }
  if (unit === 3) {
    return (
      <svg className={styles.diagram} viewBox="0 0 240 112" role="img" aria-label="左手抬起给提示，右手继续打四拍">
        <g className={styles.gold} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M34 72 Q51 72 62 51 T95 37" />
          <path d="m88 32 8 5-7 6" strokeLinejoin="round" />
          <circle className={styles.beat} cx="34" cy="72" r="3" stroke="none" />
          <circle className={styles.cursor} r="3.5" stroke="none">
            <animateMotion path="M34 72 Q51 72 62 51 T95 37" dur="6.4s" repeatCount="indefinite"
              keyTimes="0;0.25;0.75;1" keyPoints="0;1;1;0" calcMode="linear" />
          </circle>
        </g>
        <BeatTrace x={137} y={11} size={78} />
        <text x="65" y="99">左手提示</text>
        <text x="175" y="99">右手打拍</text>
      </svg>
    );
  }
  return (
    <svg className={styles.diagram} viewBox="0 0 240 112" role="img" aria-label="从弱奏到强奏，四拍的手势幅度逐渐变大">
      <BeatTrace x={24} y={43} size={41} />
      <BeatTrace x={85} y={29} size={57} />
      <BeatTrace x={154} y={9} size={80} />
      <text x="41" y="100" className={styles.dynamic}>p</text>
      <path d="M167 90 62 95 167 100" fill="none" stroke="currentColor" strokeWidth="1" />
      <text x="194" y="100" className={styles.dynamic}>f</text>
    </svg>
  );
}

export function TeachPage() {
  const openLesson = useAppStore((s) => s.openLesson);
  const advanced = useAppStore(s => s.activePage === "teach-advanced");
  const setPage = useAppStore(s => s.setActivePage);
  const mode = useAppStore(s => s.conductMode);
  const stick = mode === "baton";
  const scores = readScores(advanced, mode);
  const base = advanced ? ADVANCED_LESSONS : LESSONS;
  const lessons = stick ? base.map(batonLesson) : base;
  const count = Object.keys(scores).length;
  const next = lessons.find(l => scores[l.id] === undefined) ?? lessons[0];
  const finale = lessons[lessons.length - 1];
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    page.current?.closest("main")?.scrollTo({ top: 0 });
  }, [advanced]);

  return (
    <div className={styles.page} ref={page}>
      <header className={styles.header}>
        <h1 className="display-1">{advanced ? "进阶教学" : "指挥教学"}</h1>
        <span className={styles.count}>{advanced ? "拍子与乐句" : "四章 · 毕业演出"}　已练 {count} / {lessons.length} 课</span>
        {stick && <BatonLink />}
        <div className={styles.tracks} role="group" aria-label="课程难度">
          <button type="button" aria-pressed={!advanced} onClick={() => setPage("teach")}>基础教学</button>
          <button type="button" aria-pressed={advanced} onClick={() => setPage("teach-advanced")}>进阶教学</button>
        </div>
      </header>

      <div className={styles.start}>
        <div>
          <h2>{count === 0 ? advanced ? "从六个音里听出两拍" : "从第一拍开始" : count === lessons.length ? "全部练完了" : "继续练习 · " + next.title}</h2>
          <p>{count === 0 ? advanced ? "听清分组，练习变拍、切分和延长后的再起。" : stick ? "用右手持棒，从下点回弹开始。先看示范，再连接右手柄计分。" : "先摆好手型，跟着重音落手，再试着独立指挥。" : next.goal}</p>
        </div>
        <button type="button" onClick={() => openLesson(next.id)}>{count === 0 ? "进入第一课" : count === lessons.length ? "重新温习" : "继续练习"} →</button>
      </div>
      {advanced ? <AdvancedCatalog scores={scores} /> : <>
      <div className={styles.units}>
        {(stick ? batonUnits : UNITS).filter(u => u.unit !== 5).map((unit) => (
          <section key={unit.unit} className={styles.unit} aria-labelledby={`unit-${unit.unit}`}>
            <div className={styles.cover}><UnitCover unit={unit.unit} stick={stick} /></div>
            <div className={styles.content}>
              <p className={styles.unitNo}>第 {unit.unit} 章</p>
              <h2 className={styles.unitTitle} id={`unit-${unit.unit}`}>{unit.title}</h2>
              <ol className={styles.lessons}>
                {lessonsOfUnit(unit.unit).map((lesson) => (
                  <li key={lesson.id}>
                    <button type="button" className={styles.lesson} onClick={() => openLesson(lesson.id)}>
                      <span className={styles.lessonNo}>{String(lessonIndex(lesson.id)).padStart(2, "0")}</span>
                      <span>{stick ? batonLesson(lesson).title : lesson.title}</span>
                      <span className={styles.arrow}>{scores[lesson.id] === undefined ? "→" : scores[lesson.id] + " 分"}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        ))}
      </div>
      <button type="button" className={styles.finale} onClick={() => openLesson(finale.id)}>
        <span>15</span><strong>{finale.title}</strong>
        <span>钢琴与弦乐 · 16 小节</span>
        <span>{scores.finale === undefined ? "进入演出" : scores.finale + " 分　再演一次"} →</span>
      </button>
      </>}
    </div>
  );
}
