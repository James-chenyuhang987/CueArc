import { batonLesson } from "../../lib/baton/curriculum";
import { ADVANCED_LESSONS, type Study } from "../../lib/teaching/advanced";
import { useAppStore } from "../../state/store";
import styles from "./TeachPage.module.css";

function PulseCover({ study, stick }: { study: Study; stick: boolean }) {
  const rows = study.kind === "compound" ? [study.cycle[0], study.cycle[0]] : study.cycle;
  return <svg className={styles.staff} viewBox="0 0 300 92" aria-hidden="true">
    {rows.slice(0, 2).map(({ groups, signature, end, start }, row) => {
      const hold = row === 0 && study.kind === "fermata";
      const count = end - start;
      const dx = 220 / count;
      const beatX = (i: number) => 52 + (i + .5) * dx;
      let at = 0;
      return <g key={row} transform={`translate(0 ${row * 40 + 29})`}>
        <text x="7" y="4" fill="var(--ink-72)">{signature}</text>
        <path d="M51 0H274" stroke="var(--ink-16)" />
        {groups.map((length, g) => {
          const x = at;
          at += length;
          const strong = (row === 1 || study.kind !== "compound") && !(hold && g === 3);
          const color = hold && g === 2 ? "var(--warn)" : "var(--accent)";
          return <g key={g} fill={color}>
            {strong && <path d={`M${beatX(x)} -9q${(length-1)*dx/2} -10 ${(length-1)*dx} 0`}
              fill="none" stroke={color} strokeWidth="1.5" opacity=".76" />}
            {Array.from({length}, (_, j) => {
              const accent = !j && strong && !(stick && study.kind === "offbeat" && row === 1 && !g);
              const entry = study.kind === "offbeat" && row === 1 && !g && j === 1;
              return <circle key={j} cx={beatX(x+j)} r={accent || entry ? 4.7 : 2.4}
                fill={entry ? "var(--warn)" : accent ? color : "var(--ink-44)"} />;
            })}
          </g>;
        })}
      </g>;
    })}
  </svg>;
}

export function AdvancedCatalog({ scores }: { scores: Record<string, number> }) {
  const stick = useAppStore(s => s.conductMode === "baton");
  const openLesson = useAppStore(s => s.openLesson);
  const finale = ADVANCED_LESSONS[ADVANCED_LESSONS.length - 1];
  return <>
    <div className={styles.advancedUnits}>
      {ADVANCED_LESSONS.slice(0, -1).map((lesson, i) =>
        <button key={lesson.id} className={styles.studyCard} type="button" onClick={() => openLesson(lesson.id)}>
          <div className={styles.studyCover}><PulseCover study={lesson.study} stick={stick} /></div>
          <div className={styles.studyBody}>
            <div className={styles.studyLine}>
              <span>A{i + 1}　{stick ? "右手指挥棒" : lesson.hands === "both" ? "双手配合" : "右手打拍"}</span>
              <span>{scores[lesson.id] === undefined ? "→" : scores[lesson.id] + " 分"}</span>
            </div>
            <strong>{stick ? batonLesson(lesson).title : lesson.title}</strong>
            <span>{stick ? batonLesson(lesson).goal : lesson.goal}</span>
          </div>
        </button>)}
    </div>
    <button type="button" className={styles.finale} onClick={() => openLesson(finale.id)}>
      <span>A{ADVANCED_LESSONS.length}</span><strong>{finale.title}</strong>
      <span>6/8 → 5/8 → 7/8 → 3/4　·　8 小节</span>
      <span>{scores[finale.id] === undefined ? "进入练习" : scores[finale.id] + " 分　再练一次"} →</span>
    </button>
  </>;
}
