import type { ConductMode } from "../../lib/conductMode";
import styles from "./TutorialDemo.module.css";

export type TutorialStepId = "file" | "formation" | "generate" | "browse" | "output";

const descriptions: Record<TutorialStepId, string> = {
  file: "在项目名称里输入「晨光」，然后点创建项目。",
  formation: "选择室内乐模板，段落力度随之出现，再点应用到生成页。",
  generate: "依次选择小提琴和大提琴，分别点生成，得到各自的音轨。",
  browse: "小提琴和大提琴各有一个试听键，播放全部时两条波形同时前进。",
  output: "打拍手向下落到拍点，再向上回弹。",
};

function Action({ x, y, width, label }: { x: number; y: number; width: number; label: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={width} height="28" rx="6" className={styles.action} />
      <text x={width / 2} y="19" textAnchor="middle" className={styles.actionText}>{label}</text>
    </g>
  );
}

function FileDemo() {
  return (
    <>
      <text x="32" y="34" className={styles.label}>项目名称</text>
      <rect x="32" y="44" width="256" height="37" rx="6" className={styles.field} />
      <g className={styles.entry}>
        <text x="45" y="69">晨光</text>
        <path d="M83 54v17" className={styles.caret} />
      </g>
      <Action x={202} y={94} width={86} label="创建项目" />
    </>
  );
}

function FormationDemo() {
  return (
    <>
      <text x="24" y="31" className={styles.label}>从模板开始</text>
      <rect x="24" y="44" width="94" height="38" rx="6" className={styles.field} />
      <text x="42" y="69">室内乐</text>
      <path d="m94 61 4 4 7-9" className={styles.accentLine} />
      <path d="M132 65h20m-5-5 5 5-5 5" className={styles.fineLine} />
      <g className={styles.bars}>
        {[20, 34, 27, 17].map((height, i) => (
          <rect key={i} x={167 + 30 * i} y={81 - height} width="23" height={height} rx="2" />
        ))}
      </g>
      <path d="M160 82h134" className={styles.fineLine} />
      <Action x={183} y={95} width={111} label="应用到生成页" />
    </>
  );
}

const amplitudes = [3, 6, 10, 7, 12, 19, 9, 15, 6, 4, 11, 17, 12, 7, 13, 8, 5, 11, 18, 14, 9, 4, 8, 5, 3];

function Wave({ x, y, width, reverse = false }: { x: number; y: number; width: number; reverse?: boolean }) {
  const bars = amplitudes.map((value, i) => {
    const amplitude = reverse ? amplitudes[amplitudes.length - 1 - i] : value;
    const at = x + i * width / (amplitudes.length - 1);
    return `M${at} ${y - amplitude}v${amplitude * 2}`;
  }).join(" ");
  return <path d={bars} className={styles.wave} />;
}

function GenerateDemo() {
  return (
    <>
      <g className={styles.violinTab}>
        <rect x="24" y="17" width="76" height="27" rx="6" />
        <text x="62" y="36" textAnchor="middle">小提琴</text>
      </g>
      <g className={styles.celloTab}>
        <rect x="107" y="17" width="76" height="27" rx="6" />
        <text x="145" y="36" textAnchor="middle">大提琴</text>
      </g>
      <path d="M24 79h270" className={styles.fineLine} />
      <g className={styles.firstWave}><Wave x={26} y={79} width={265} /></g>
      <g className={styles.secondWave}><Wave x={26} y={79} width={265} reverse /></g>
      <Action x={228} y={105} width={66} label="生成" />
    </>
  );
}

function BrowseDemo() {
  return (
    <>
      <Action x={205} y={11} width={88} label="播放全部" />
      {["小提琴", "大提琴"].map((instrument, i) => (
        <g key={instrument} transform={`translate(0 ${i * 42})`}>
          <text x="24" y="71">{instrument}</text>
          <g transform="translate(0 27) scale(1 .60)">
            <Wave x={90} y={67} width={157} reverse={i === 1} />
          </g>
          <path d="M90 50v32" className={styles.playhead} />
          <circle cx="280" cy="66" r="12" className={styles.field} />
          <path d="m277 61 8 5-8 5z" className={styles.playIcon} />
        </g>
      ))}
    </>
  );
}

const stroke = "M136 24 C136 60 147 96 163 116 Q186 101 193 74";

function ConductDemo({ phone }: { phone: boolean }) {
  return (
    <>
      <path d="M87 116h146" strokeDasharray="3 5" className={styles.fineLine} />
      <path d={stroke} className={styles.accentLine} />
      <path d="m186 80 7-6 2 9" className={styles.accentLine} />
      <circle cx="163" cy="116" r="5" className={styles.beatMark} />
      <text x="177" y="132" className={styles.label}>拍点</text>
      <text x="111" y="40" textAnchor="end" className={styles.label}>{phone ? "挥动手机" : "落手"}</text>
      <text x="207" y="76" className={styles.label}>回弹</text>
      <g style={{ offsetPath: `path("${stroke}")` }} className={styles.movingPoint}>
        {phone ? (
          <g transform="rotate(-12)">
            <rect x="-8" y="-14" width="16" height="28" rx="3" className={styles.phone} />
            <path d="M-2 10h4" className={styles.accentLine} />
          </g>
        ) : <circle r="4.5" className={styles.tip} />}
      </g>
    </>
  );
}

export function TutorialDemo({ step, playing, mode = "camera" }: {
  step: TutorialStepId;
  playing: boolean;
  mode?: ConductMode;
}) {
  const phone = mode === "stage";
  const description = step === "output" && phone ? "握住手机轻轻下挥，到拍点后回弹。" : descriptions[step];
  return (
    <div className={styles.demo} data-playing={playing} role="img" aria-label={description}>
      <svg key={step} viewBox="0 0 320 144" aria-hidden="true" focusable="false">
        {step === "file" && <FileDemo />}
        {step === "formation" && <FormationDemo />}
        {step === "generate" && <GenerateDemo />}
        {step === "browse" && <BrowseDemo />}
        {step === "output" && <ConductDemo phone={phone} />}
      </svg>
    </div>
  );
}
