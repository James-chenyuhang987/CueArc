import { useLayoutEffect, useRef } from "react";
import { LESSONS, UNITS, lessonIndex, lessonsOfUnit } from "../../lib/teaching/curriculum";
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

function UnitCover({ unit }: { unit: 1 | 2 | 3 }) {
  if (unit === 1) {
    return (
      <svg className={styles.diagram} viewBox="0 0 240 112" role="img" aria-label="浅色圆点沿一拍的轨迹回弹，在蓝点处落拍">
        <BeatTrace meter={1} x={-2} y={-8} size={116} />
        <text x="133" y="109">拍点</text>
      </svg>
    );
  }
  if (unit === 2) {
    return (
      <svg className={styles.diagram} viewBox="0 0 240 112" role="img" aria-label="左手抬起给提示，右手继续打四拍">
        <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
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
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    page.current?.closest("main")?.scrollTo({ top: 0 });
  }, []);

  return (
    <div className={styles.page} ref={page}>
      <header className={styles.header}>
        <h1 className="display-1">指挥教学</h1>
        <span className={styles.count}>{UNITS.length} 个单元 · {LESSONS.length} 节课</span>
      </header>

      <div className={styles.start}>
        <div>
          <h2>从第一拍开始</h2>
          <p>先看完整动作，再一拍一拍练手型。</p>
        </div>
        <button type="button" onClick={() => openLesson(LESSONS[0].id)}>进入第一课 →</button>
      </div>
      <div className={styles.units}>
        {UNITS.map((unit) => (
          <section key={unit.unit} className={styles.unit} aria-labelledby={`unit-${unit.unit}`}>
            <div className={styles.cover}><UnitCover unit={unit.unit} /></div>
            <div className={styles.content}>
              <p className={styles.unitNo}>单元 {unit.unit}</p>
              <h2 className={styles.unitTitle} id={`unit-${unit.unit}`}>{unit.title}</h2>
              <ol className={styles.lessons}>
                {lessonsOfUnit(unit.unit).map((lesson) => (
                  <li key={lesson.id}>
                    <button type="button" className={styles.lesson} onClick={() => openLesson(lesson.id)}>
                      <span className={styles.lessonNo}>{String(lessonIndex(lesson.id)).padStart(2, "0")}</span>
                      <span>{lesson.title}</span>
                      <span className={styles.arrow} aria-hidden="true">→</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
