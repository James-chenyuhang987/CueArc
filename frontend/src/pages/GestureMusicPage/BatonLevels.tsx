import { useMemo, useState } from "react";
import { BatonRunner } from "../../components/Baton/BatonRunner";
import { Button } from "../../components/Button/Button";
import { levelChart } from "../../lib/baton/chart";
import { createLevel, LEVELS, musicEndBeat, type GameMeter, type LevelMode } from "../../lib/gestureMusic/levelChart";
import styles from "../../components/Baton/BatonPage.module.css";

const objectives = {
  patterns: ["跟着编号点四小节，先稳住落点，再让每拍之间的转向清楚。","在横向转动之间加一次小下点，回弹后再转向。"],
  rehearsal: ["第 4、5 小节首拍分别点入木管和铜管。第 6 小节渐强，第 7 小节渐弱。","进入前提腕，落棒让声部加入。最后一拍稳住棒尖，听乐队收住。"],
  concert: ["每小节挥两次。第 9 和第 25 小节给进入提示，第 11–14 小节渐强，第 17–20 小节渐弱。","把三个八分音符连成一挥，保持两个大拍等长。末拍下点后停稳。"],
};
export function BatonLevels({ initialMeter, onExit }: { initialMeter: GameMeter; onExit: () => void }) {
  const [mode,setMode] = useState<LevelMode>("patterns");
  const [meter,setMeter] = useState(initialMeter);
  const [bpm,setBpm] = useState(LEVELS[0].bpm);
  const [active,setActive] = useState(false);
  const [scores,setScores] = useState<Record<string,number>>({});
  const level = useMemo(() => createLevel(mode,meter,true),[mode,meter]);
  const chart = useMemo(() => levelChart(level,bpm),[level,bpm]);
  const number = LEVELS.findIndex(l => l.id === mode);
  const next = LEVELS[number+1];
  const id = mode + "-" + level.meter;
  const choose = (selected: typeof LEVELS[number]) => {
    setMode(selected.id);
    setBpm(selected.bpm);
  };
  return <article className={styles.page}>
    <header className={styles.header}>
      <button type="button" onClick={onExit}>← 返回上一页</button>
      <span>指挥关卡　·　右手指挥棒</span>
    </header>
    <nav className={styles.levels} aria-label="选择指挥关卡">
      {LEVELS.map((l,i) => <button key={l.id} type="button" disabled={active} aria-pressed={l.id === mode} onClick={() => choose(l)}>
        <small>0{i+1}</small>{l.title}
      </button>)}
    </nav>
    <div className={styles.layout} data-playing={active}>
      <section className={styles.notes}>
        <div className={styles.intro}>
          <span className="eyebrow">{level.signature}　·　{musicEndBeat(level)/level.meter} 小节</span>
          <h1>{level.title}</h1>
          <p>{objectives[mode][0]}</p>
        </div>
        <div className={styles.detail}>
          <p className={styles.coach}>{objectives[mode][1]}</p>
          <div className={styles.meta}>
            <span>目标 {chart.targets.length} 拍　约 {Math.ceil(chart.duration/1000)} 秒</span>
            {scores[id] != null && <span>本次最高 {scores[id]} 分</span>}
          </div>
          <p className={styles.small}>落点准、转向清楚可以拿到更高分。命中轻震，首拍加强，漏拍和多挥不会震动。</p>
          <p className={styles.small}>60 分获一星　75 分获二星　90 分获三星</p>
        </div>
      </section>
      <div className={styles.console}>
        <BatonRunner key={id+"-"+bpm} chart={chart} kind="level" audio={{level}} onActive={setActive}
          onFinish={r => setScores(s => ({...s,[id]:Math.max(s[id] ?? 0,r.total)}))}
          settings={<div className={styles.options}>
            {mode === "patterns" && ([2,3,4] as const).map(n => <button type="button" key={n}
              aria-pressed={meter === n} onClick={() => setMeter(n)}>{n}/4</button>)}
            <label>速度<input aria-label="关卡速度" type="range" min="60" max="144" value={bpm}
              onChange={e => setBpm(+e.target.value)}/><output>{bpm} BPM</output></label>
            <button type="button" disabled={bpm === LEVELS[number].bpm} onClick={() => setBpm(LEVELS[number].bpm)}>原速</button>
          </div>}
          next={next && <Button onClick={() => choose(next)}>下一关 →</Button>} />
      </div>
    </div>
  </article>;
}
