import { OrchestraScene } from "../OrchestraScene/OrchestraScene";
import { useMemo } from "react";
import { targetEnd, targetIndex, type BatonChart } from "../../lib/baton/chart";
import { batonPointAt, countDown } from "../../lib/baton/guide";
import { clamp01 } from "../../lib/baton/motion";
import { LiveBaton, Rod } from "./LiveBaton";
import styles from "./BatonRunner.module.css";

const screen = ({x,y}: {x: number; y: number}) => ({ x: 24 + x * 272, y: 8 + (1-y) * 172 });

export function BatonGuide({ chart, ms, live, paused, cue }: {
  chart: BatonChart; ms: number; live: boolean; paused: boolean; cue?: number;
}) {
  const i = targetIndex(chart,ms);
  const { targets, bpm } = chart;
  const t = targets[i], next = targets[i+1];
  const span = targetEnd(chart,i) - t.at;
  const period = 60000 / bpm;
  const progress = clamp01((ms - t.at) / span);
  const countIn = ms < 0;
  const prepare = countIn || next?.prepare && (targetEnd(chart,i) - ms < period*.55);
  const waiting = countDown(chart,ms);
  const destination = next && progress > .52 && !t.hold ? next : t;
  const path = useMemo(() => {
    const first = targets.findIndex(b => b.bar === t.bar);
    const beats = targets.filter(b => b.bar === t.bar);
    const dots = beats.map(b => ({...screen(batonPointAt(chart,b.at)), b}));
    const line = beats.flatMap((b,j) => {
      const span = targetEnd(chart,first+j) - b.at;
      return Array.from({length:33}, (_,k) => {
        const q = screen(batonPointAt(chart,b.at + k*span/32));
        return q.x + "," + q.y;
      });
    }).join(" ");
    return { dots, line, first };
  },[chart,t.bar]);
  const arc = screen(batonPointAt(chart,ms));
  const instruction = prepare ? "提腕预备" : t.hold && progress > .24 ? "稳住棒尖" : t.cue;
  const nextCue = !next ? "停稳 · 听余音" :
    (next.bar !== t.bar ? next.signature !== t.signature ? next.signature + " · " : "新小节 · " : "") + next.cue;
  return <div className={styles.guide}>
    <div className={styles.direction}>
      <span>{countIn ? "预备 · 不计分" : "第 " + t.bar + " / " + targets[targets.length-1].bar + " 小节"}</span>
      <b>{t.signature}</b>
    </div>
    <div className={styles.field} data-stage={cue != null}>
      {cue != null && <div className={styles.orchestra}><OrchestraScene region="full" cue={cue} /></div>}
      <svg viewBox="0 0 320 216" aria-label="指挥棒动作示范" role="img" className={styles.demo}>
        <g stroke="currentColor" strokeWidth=".65" opacity=".18">
          <path d="M160 13V182M24 145H296" strokeDasharray="3 6" />
          <path d="M20 21H34M20 21V35M300 21H286M300 21V35M20 175H34M20 175V161M300 175H286M300 175V161" />
        </g>
        <polyline points={path.line} stroke="currentColor" strokeWidth="1.4" opacity=".38" fill="none" strokeDasharray="3 3" />
        {path.dots.map(p => <g key={p.b.slot} transform={"translate("+p.x+" "+p.y+")"}>
          {p.b === t && <circle r={8 + 12 * (1-progress)} stroke="currentColor" fill="none" opacity={.8 - .7*progress}/>}
          <circle r="4" fill="currentColor" opacity={p.b === t ? 1 : .4} />
          <text y={p.b.slot === 4 ? -12 : 19} textAnchor="middle" fill="currentColor" fontSize="13">{p.b.slot}</text>
        </g>)}
        <Rod x={arc.x} y={arc.y} />
      </svg>
      {live && <LiveBaton />}
      {paused && <span className={styles.pause}>已暂停</span>}
    </div>
    <div className={styles.cue}>
      <strong>{countIn ? waiting || "·" : t.slot}</strong>
      <div><b>{instruction}</b><span>{countIn ? "跟着倒数，第一拍下点" : "接着　" + nextCue}</span></div>
      {destination.power != null && <div className={styles.power} aria-label="目标挥幅">
        <label>{destination.power < .4 ? "小幅" : destination.power > .63 ? "大幅" : "中幅"}</label>
        <span><i style={{ width: destination.power*100 + "%" }} /></span>
      </div>}
    </div>
    <div className={styles.steps} aria-label="小节内拍位">
      {path.dots.map(({b},j) => <i key={b.slot} aria-current={b === t ? "step" : undefined}
        style={{ flex: targetEnd(chart,path.first+j) - b.at }} data-past={b.at < t.at}>
        <span style={{transform: "scaleX(" + (b === t ? progress : b.at < t.at ? 1 : 0) + ")"}} />
      </i>)}
    </div>
  </div>;
}
