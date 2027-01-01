import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { GOOD_SCORE, PASS_SCORE } from "../../lib/teaching/exam";
import { dimensions, targetIndex, type BatonChart, type Dimension } from "../../lib/baton/chart";
import { deviceHint, ready } from "../../lib/baton/device";
import type { BatonReport } from "../../lib/baton/judge";
import { strokePower } from "../../lib/baton/motion";
import { Button } from "../Button/Button";
import { BatonGuide } from "./BatonGuide";
import { BatonLink, useBaton } from "./BatonSettings";
import { useBatonPlayer, type PlayerProps } from "./useBatonPlayer";
import styles from "./BatonRunner.module.css";

export function Criteria({ chart }: { chart: BatonChart }) {
  return <details className={styles.criteria}>
    <summary>评分依据</summary>
    {(Object.keys(chart.weights) as Dimension[]).map(key => <p key={key}>
      <b>{dimensions[key][0]} {chart.weights[key]}%</b>　{dimensions[key][1]}
    </p>)}
    <p>加权得分再乘以目标拍数 ÷（目标拍数 + 多挥次数）。仅完整演奏记录成绩。</p>
  </details>;
}

function Review({ result: r, chart, exam }: { result: BatonReport; chart: BatonChart; exam: boolean }) {
  const [index,setIndex] = useState(() => Math.max(0,r.marks.findIndex(m => m.grade !== "perfect" || m.extraOffsets.length)));
  const t = chart.targets[index], mark = r.marks[index];
  const rank = r.total >= GOOD_SCORE ? "优秀" : r.total >= PASS_SCORE ? "及格" : "继续练习";
  return <div className={styles.review}>
    <div className={styles.overview}>
      <div className={styles.score} aria-label={"得分 " + r.total}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle r="46" cx="50" cy="50" fill="none" stroke="var(--line)" strokeWidth="4" />
          <circle r="46" cx="50" cy="50" fill="none" stroke="currentColor" strokeWidth="4"
            transform="rotate(-90 50 50)" pathLength="100" strokeDasharray={r.total + " 100"} />
        </svg>
        <strong>{r.total}</strong><span>{exam ? rank : "总分"}</span>
      </div>
      <div className={styles.numbers}>
        <b>命中 {r.hits} / {r.marks.length}　最长连击 {r.best}</b>
        <span>正拍 {r.perfect}　偏早 {r.early}　偏晚 {r.late}</span>
        <span>漏拍 {r.missed}　多挥 {r.extra}　偏差中位数 {r.typical} ms</span>
      </div>
    </div>
    <p className={styles.advice}>{r.advice}</p>
    <div className={styles.scores}>
      {r.scores.map(item => <div key={item.key} title={item.how}>
        <span>{item.label} · {item.weight}%</span>
        <span className={styles.gauge}><i style={{width: item.score+"%"}} /></span>
        <b>{item.score}</b>
      </div>)}
    </div>
    <details className={styles.criteria}>
      <summary>逐拍复盘</summary>
      {r.extra > 0 && <p>带「+」的拍位附近有多挥。点选可查看每次多挥的时间。</p>}
      <div className={styles.marks} role="group" aria-label="选择要复盘的落点">
        {r.marks.map((m,i) => <button type="button" key={m.index} data-grade={m.grade}
          aria-label={"第 " + chart.targets[i].bar + " 小节第 " + chart.targets[i].slot + " 拍 " + m.hint +
            (m.extraOffsets.length ? "，多挥 " + m.extraOffsets.length + " 次" : "")}
          aria-pressed={i === index} onClick={() => setIndex(i)}>{chart.targets[i].slot}{m.extraOffsets.length > 0 && "+"}</button>)}
      </div>
      <p>第 {t.bar} 小节 · 第 {t.slot} 拍　{t.cue}　<b>{mark.hint}</b></p>
      {mark.stroke && <p>偏差 {mark.offset} ms　转角 {mark.stroke.arc.toFixed(1)}°　峰值 {Math.round(mark.stroke.speed)} °/s　下行 {Math.round(mark.stroke.duration)} ms</p>}
      {mark.extraOffsets.length > 0 && <p>多挥 {mark.extraOffsets.length} 次　{mark.extraOffsets.map(ms =>
        ms === 0 ? "正拍重复" : (ms > 0 ? "晚 " : "早 ") + Math.abs(ms) + " ms").join("、")}</p>}
    </details>
  </div>;
}

interface Props extends PlayerProps {
  kind: "lesson" | "exam" | "level";
  next?: ReactNode;
  settings?: ReactNode;
}
export function BatonRunner(props: Props) {
  const { chart, kind } = props;
  const p = useBatonPlayer(props);
  const device = useBaton();
  const panel = useRef<HTMLElement>(null);
  const playing = useRef(false);
  useLayoutEffect(() => {
    // 播放时隐藏讲解或选曲区，结束时恢复。窄窗口的当前操作和结果应始终在视口里。
    if (playing.current === p.active) return;
    playing.current = p.active;
    const section = panel.current;
    if (!section) return;
    const main = section.closest("main");
    if (!p.active && main && section.getBoundingClientRect().top + main.scrollTop < main.clientHeight * .35) {
      main.scrollTo(0,0);
    } else section.scrollIntoView({block:"nearest"});
  },[p.active]);
  const canPlay = ready(device);
  const scoring = p.active && !p.demo;
  const startText = kind === "exam" ? "开始考试" : kind === "level" ? "开始挑战" : "开始跟练";
  const i = targetIndex(chart,p.ms);
  const cue = p.demo && p.active && p.ms >= 0 ? i+1 : p.hits;
  const stars = [60,75,90].filter(n => p.report && p.report.total >= n).length;
  const last = p.mark;
  const jump = (n: number) => p.setMs(chart.targets[Math.max(0,Math.min(chart.targets.length-1,n))].at);
  return <section ref={panel} className={styles.panel} aria-label="右手指挥棒练习" data-active={p.active}>
    <div className={styles.top}>
      <span>{p.report ? "本轮成绩" : p.stage === "loading" ? "正在准备伴奏…" :
        scoring ? "实战 · 体感计分" : p.active ? "示范 · 不计分" : "动作示范"}</span>
      {!p.active ? <BatonLink /> : <b>{chart.bpm} BPM　{Math.max(0,Math.floor(p.ms/1000))} / {Math.ceil(chart.duration/1000)} 秒</b>}
    </div>
    {!p.active && !p.report && props.settings}
    <div className={styles.actions}>
      {p.active ? <>
        {p.stage !== "loading" && <Button variant="primary" disabled={p.switching} onClick={p.togglePause}>
          {p.stage === "paused" ? "继续" : "暂停"}</Button>}
        <Button onClick={() => p.stop(scoring ? "已提前结束，本轮不计分。" : "")}>{p.demo ? "停止示范" : "结束本轮"}</Button>
      </> : <>
        <Button variant={canPlay ? "primary" : "ghost"} disabled={!canPlay} title={canPlay ? undefined : deviceHint(device)}
          onClick={() => void p.start(false)}>
          {p.report ? "再来一次" : startText}</Button>
        {p.report ? <Button onClick={p.reset}>返回示范</Button> : <Button variant={canPlay ? "ghost" : "primary"} onClick={() => void p.start(true)}>播放示范</Button>}
        {p.report && props.next}
      </>}
    </div>
    {p.report && kind === "level" && <div className={styles.stars} role="img" aria-label={stars + " 星"}>{"★".repeat(stars)}{"☆".repeat(3-stars)}</div>}
    {p.report ? <Review result={p.report} chart={chart} exam={kind === "exam"} /> : <>
      <BatonGuide chart={chart} cue={kind === "level" ? cue : undefined} ms={p.ms} live={scoring} paused={p.stage === "paused"} />
      {scoring ? <div className={styles.feedback} data-grade={last?.grade}>
        <b>{last ? last.hint : "听预备拍"}</b>
        <span>{last?.offset != null && (last.offset > 0 ? "+" : "") + last.offset + " ms"}
          {last?.stroke && "　力度 " + Math.round(strokePower(last.stroke)*100) + "%"}</span>
        <span>命中 {p.hits}　连击 {p.combo}</span>
      </div> : !p.active && <div className={styles.seek}>
        <button type="button" aria-label="上一拍" disabled={p.ms <= 0} onClick={() => jump(i-1)}>‹</button>
        <input type="range" min="0" max={Math.floor(chart.duration-1)} step="1" value={Math.round(p.ms)}
          aria-label="分解示范动作" onChange={e => p.setMs(Number(e.target.value))} />
        <button type="button" aria-label="下一拍" disabled={i >= chart.targets.length-1} onClick={() => jump(i+1)}>›</button>
      </div>}
      <div className={styles.legend}>
        <span>金色 · 示范动作</span>
        {scoring ? <span>蓝色 · 你的相对转角</span> : !p.active ? <span>拖动进度条慢看动作</span> : <span>听伴奏，跟着棒尖练习</span>}
      </div>
    </>}
    {p.notice && <p role="status" className={styles.notice}>{p.notice}</p>}
    {!p.active && !canPlay && !p.notice && <p className={styles.tip}>
      {device.status === "idle" && !device.message ? "无需手柄就能看示范。计分前请在设置里连接并校准右手柄。" : deviceHint(device)}
    </p>}
    {!p.active && <Criteria chart={chart} />}
  </section>;
}
