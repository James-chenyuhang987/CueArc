import { staticSite } from "../../lib/site";
import type { ConductMode } from "../../lib/conductMode";
import type { ProjectStep } from "../../lib/projectFlow";
import { HandShapeDiagram } from "../HandShapePractice/HandShapeDiagram";
import styles from "./TutorialDemo.module.css";

const descriptions: Record<ProjectStep, string> = {
  file: "输入曲名「晨光」，选择中乐曲 48 秒，选标准模式，点击创建项目。",
  formation: "选择室内乐，四段铺满 48 秒。向上拖动主题段的力度，再点击应用到生成页。",
  generate: "依次选择小提琴和大提琴，各点一次生成，波形随之出现。",
  browse: "先单独试听小提琴，再点播放全部，两条音轨同步前进。",
  output: "右手落到拍点再回弹，左手抬高时音量随之增大。",
};

function Action({ x, y, width, label }: { x: number; y: number; width: number; label: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={width} height="28" rx="6" className={styles.action} />
      <text x={width / 2} y="19" textAnchor="middle" className={styles.actionText}>{label}</text>
    </g>
  );
}

function Cursor({ motion }: { motion: string }) {
  return (
    <g className={`${styles.cursor} ${motion}`}>
      <circle r="11" />
      <path d="M0 0 2 17l4-4 4 7 3.2-1.9-4-6.9 6-1Z" />
    </g>
  );
}

function FileDemo() {
  return (
    <>
      <text x="22" y="21" className={styles.label}>项目名称</text>
      <text x="234" y="21" className={styles.label}>乐曲时长</text>
      <rect x="22" y="30" width="198" height="34" rx="6" className={styles.field} />
      <rect x="234" y="30" width="88" height="34" rx="6" className={styles.field} />
      <text x="278" y="52" textAnchor="middle" className={styles.small}>中 · 48 秒</text>
      <text x="35" y="52" className={styles.firstChar}>晨</text>
      <text x="50" y="52" className={styles.lastChar}>光</text>
      <path d="M36 39v16" className={styles.caret} />
      <rect x="22" y="76" width="92" height="28" rx="6" className={styles.tab} />
      <text x="68" y="95" textAnchor="middle" className={styles.label}>{staticSite ? "浏览器" : "本地 AI 模式"}</text>
      <rect x="122" y="76" width="98" height="28" rx="6" className={styles.selectedMode} />
      <text x="171" y="95" textAnchor="middle" className={styles.label}>标准模式</text>
      <Action x={229} y={115} width={93} label="创建项目" />
      <Cursor motion={styles.fileCursor} />
    </>
  );
}

function FormationDemo() {
  return (
    <>
      <text x="21" y="22" className={styles.label}>全曲 48 秒</text>
      <rect x="21" y="36" width="96" height="48" rx="7" className={styles.field} />
      <text x="35" y="65">室内乐</text>
      <path d="m90 59 4 4 8-10" className={styles.check} />
      <path d="M125 60h19m-5-5 5 5-5 5" className={styles.fineLine} />
      <g className={styles.bars}>
        {["呈示", "主题", "过渡", "收束"].map((label, group) => (
          <g key={label} transform={`translate(${156 + group * 42} 0)`}>
            <text x="16" y="101" textAnchor="middle" className={styles.small}>{label}</text>
            <g className={group === 1 ? styles.adjust : undefined}>
              {[.85, 1, 1, .8].map((scale, i) => {
                const h = [28, 60, 35, 22][group] * scale;
                return <rect key={i} x={i * 8} y={81 - h} width="6" height={h} rx="1.5" />;
              })}
            </g>
          </g>
        ))}
      </g>
      <path d="M152 82h169" className={styles.fineLine} />
      <Action x={199} y={115} width={122} label="应用到生成页" />
      <Cursor motion={styles.formationCursor} />
    </>
  );
}

const amplitudes = [3, 6, 10, 7, 12, 19, 9, 15, 6, 4, 11, 17, 12, 7, 13, 8, 5, 11, 18, 14, 9, 4, 8, 5, 3];

function Wave({ reverse = false }: { reverse?: boolean }) {
  const bars = amplitudes.map((value, i) => {
    const amplitude = reverse ? amplitudes[amplitudes.length - 1 - i] : value;
    return `M${i * 7} ${-amplitude}v${amplitude * 2}`;
  }).join(" ");
  return <path d={bars} className={styles.wave} />;
}

function GenerateDemo() {
  return (
    <>
      {["小提琴", "大提琴"].map((instrument, i) => (
        <g key={instrument} transform={`translate(${22 + 100 * i} 12)`} className={i ? styles.celloTab : styles.violinTab}>
          <rect width="92" height="30" rx="6" />
          <circle cx="13" cy="15" r="3" />
          <text x="54" y="20" textAnchor="middle">{instrument}</text>
        </g>
      ))}
      <path d="M23 79h297" className={styles.fineLine} />
      <g transform="translate(25 79) scale(1.75 1.25)">
        <g className={styles.firstWave}><Wave /></g>
        <g className={styles.secondWave}><Wave reverse /></g>
      </g>
      <Action x={242} y={115} width={79} label="生成" />
      <Cursor motion={styles.generateCursor} />
    </>
  );
}

function BrowseDemo() {
  return (
    <>
      <text x="22" y="32" className={styles.label}>晨光 · 2 条音轨</text>
      <g className={styles.play}><Action x={221} y={12} width={100} label="播放全部" /></g>
      <g className={styles.stop}><Action x={221} y={12} width={100} label="停止" /></g>
      {["小提琴", "大提琴"].map((instrument, i) => (
        <g key={instrument} transform={`translate(0 ${71 + i * 47})`}>
          <text x="22" y="5">{instrument}</text>
          <g transform="translate(93 0) scale(1 .8)">
            <Wave reverse={i === 1} />
            <path d="M0 -23v46" className={i ? styles.allHead : styles.soloHead} />
          </g>
          <circle cx="303" r="14" className={styles.field} />
          <path d="m300 -6 9 6-9 6z" className={styles.playIcon} />
          <rect x="298" y="-5" width="10" height="10" className={i ? styles.allStop : styles.soloStop} />
        </g>
      ))}
      <Cursor motion={styles.browseCursor} />
    </>
  );
}

function Hand({ left }: { left: boolean }) {
  return (
    <svg x="-25" y="-45" width="50" height="54" className={styles.hand}>
      <HandShapeDiagram left={left} curl={left ? .15 : .5} tilt={left ? 10 : -15} spread={left ? .55 : .32} />
    </svg>
  );
}

function ConductDemo({ stick }: { stick: boolean }) {
  return (
    <>
      <g transform={stick ? "translate(-75 0)" : undefined}>
        <path d="M179 110h129" strokeDasharray="3 5" className={styles.fineLine} />
        <path d="M212 54 Q215 89 233 110 Q256 94 267 61m-8 6 8-6 3 10" className={styles.accentLine} />
        <circle cx="233" cy="110" r="4" className={styles.beatMark} />
        <circle cx="233" cy="110" r="13" className={styles.pulse} />
        <text x="237" y="141" textAnchor="middle" className={styles.label}>{stick ? "落棒 · 回弹" : "落拍 · 回弹"}</text>
        <g className={styles.baton}>
          {stick ? (
            <g transform="rotate(-20)">
              <path d="M0 0L76 -1" className={styles.accentLine} />
              <rect x="62" y="-5" width="26" height="9" rx="4" className={styles.field} />
              <circle r="3" className={styles.beatMark} />
            </g>
          ) : <Hand left={false} />}
        </g>
      </g>
      {!stick && (
        <>
          <path d="M160 23v94" className={styles.fineLine} strokeDasharray="3 6" />
          <path d="M51 105V42m-5 6 5-6 5 6" className={styles.accentLine} />
          <g transform="translate(86 104)">
            <g className={styles.lift}><Hand left /></g>
          </g>
          <g className={styles.level}>
            {[12, 21, 34, 46].map((h, i) => <rect key={i} x={116 + i * 6} y={106 - h} width="4" height={h} rx="2" />)}
          </g>
          <text x="88" y="141" textAnchor="middle" className={styles.label}>抬手渐强</text>
        </>
      )}
    </>
  );
}

export function TutorialDemo({ step, playing, mode = "camera" }: {
  step: ProjectStep;
  playing: boolean;
  mode?: ConductMode;
}) {
  const stick = mode === "baton";
  const description = step === "output" && stick ? "右手握棒轻轻下挥，到拍点后回弹。" : descriptions[step];
  return (
    <div className={styles.demo} data-playing={playing} role="img" aria-label={description}>
      <svg viewBox="0 0 344 156" aria-hidden="true" focusable="false">
        {step === "file" && <FileDemo />}
        {step === "formation" && <FormationDemo />}
        {step === "generate" && <GenerateDemo />}
        {step === "browse" && <BrowseDemo />}
        {step === "output" && <ConductDemo stick={stick} />}
      </svg>
    </div>
  );
}
