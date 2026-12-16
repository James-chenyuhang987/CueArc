import type { HandPart, Technique } from "../../lib/teaching/handTechnique";

type Props = {
  curl: number;
  left: boolean;
  tilt: number;
  spread?: number;
  highlight?: HandPart;
};

/** 手背朝自己。指尖沿关节向掌内弯，虎口的开度独立变化。 */
export function HandShapeDiagram({ curl, left, tilt, spread = .35, highlight }: Props) {
  const c = Math.max(0, Math.min(1, curl));
  const gap = Math.min(1, Math.max(0, spread));
  // 拇指随弯指稍向食指靠近，虎口保留可见的弧形空隙。
  const x = 17 - 13 * gap + 5 * c, y = 57 + 8 * gap - 17 * c;
  const fingers = [
    { root: 38, web: 59, tip: 12, outward: -12, width: 6 },
    { root: 53, web: 55, tip: 4, outward: -3, width: 6.35 },
    { root: 68, web: 57, tip: 10, outward: 8, width: 5.95 },
    { root: 82, web: 63, tip: 26, outward: 17, width: 5.2 },
  ].map(({root, web, tip, outward, width}, i) => {
    const fx = root + outward * gap;
    const fy = tip + (web - tip - 12) * c * (i === 0 ? 1.24 : .92 + .07 * i);
    return { root, web, fx, fy, width };
  });
  const silhouette = fingers.map(({root, web, fx, fy, width}, i) => {
    const base = i === 0 ? "M31 73 " : "";
    const endX = root + width + 1;
    const join = i === 3 ? "L89 73" : `Q${endX + .5} ${web + 3} ${endX + 1.5} ${web}`;
    return base + `Q${root - width - 1} ${web - 6} ${fx - width} ${fy + 7}
      C${fx - width} ${fy - 2.5} ${fx + width} ${fy - 2.5} ${fx + width} ${fy + 7}
      Q${root + width} ${web - 10} ${endX} ${web} ${join}`;
  }).join(" ");
  const full = `${silhouette}
    Q89 90 78 105 L80 123 L42 123 L42 106
    Q35 102 28 91 Q${x - 3} ${y + 18} ${x - 6} ${y + 8}
    C${x - 8} ${y - 4} ${x + 3} ${y - 6} ${x + 5} ${y + 3}
    Q${x + 10} 70 31 73 Z`;
  return (
    <svg viewBox="-3 -1 122 130" aria-hidden="true" data-hand-view="back">
      <g transform={left ? "translate(116 0) scale(-1 1)" : undefined}>
        <g transform={`rotate(${tilt} 58 106)`} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d={full} fill="currentColor" fillOpacity=".08" strokeWidth="1.95" />
          {fingers.map(({ fx, fy, root, web, width }, i) => (
            <g key={i}>
              <path d={`M${fx - 2.6} ${fy + 8} q2.6 -1 5.2 0 M${root - 2.4} ${web - 6} q2.4 -1.2 4.8 0`}
                opacity=".55" strokeWidth="1.1" />
              {highlight === "fingers" && <>
                <circle cx={fx} cy={fy + 6} r={width * 1.65} fill="currentColor" opacity=".14" stroke="none" />
                <circle cx={fx} cy={fy + 6} r="2.45" fill="currentColor" stroke="none" />
              </>}
            </g>
          ))}
          <path d="M39 78 Q43 87 50 91 M50 104 Q61 102 70 104" opacity=".55" strokeWidth="1.15" />
          <path d={`M${x} ${y + 7} l3 -1.8`} opacity=".65" />
          {highlight === "thumb" && <g>
            <circle cx={(x + 34) / 2} cy={y + 9} r="16" fill="currentColor" opacity=".15" stroke="none" />
            <path d={`M${x + 5} ${y + 3} Q${x + 10} 70 31 73 Q31 53 ${fingers[0].fx - 6} ${fingers[0].fy + 7}`}
              strokeWidth="2.8" />
            <circle cx={x + 5} cy={y + 3} r="2.4" fill="currentColor" stroke="none" />
          </g>}
          <circle cx="60" cy="107" r="2.75" fill="currentColor" stroke="none" />
        </g>
      </g>
    </svg>
  );
}

/** 从侧面看指尖的弧度和掌心朝向。腕点为旋转中心，前臂保留作参照。 */
export function HandProfile({ pose, highlight }: { pose: Technique; highlight: HandPart }) {
  const { side, roll, curl, lift, spread } = pose;
  const wrist = highlight === "wrist";
  const bend = (lift - .42) * -27;
  const thumbX = 101 - 13 * spread, thumbY = 73 - (29 + spread * 14) * roll;
  const tipX = 165 - 20 * curl;
  const tipY = 71 - roll * (6 + 32 * curl);
  const palmY = 73 - roll * 12;
  const arrow = roll > .35 ? -1 : roll < -.35 ? 1 : 0;
  return (
    <svg viewBox="0 0 184 142" aria-hidden="true" data-hand-view="profile">
      <g transform={side === "right" ? "translate(184 0) scale(-1 1)" : undefined}
        stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M6 58 L55 61 M6 90 L55 86" />
        <path d="M6 58 L55 61 55 86 6 90 Z" stroke="none" fill="currentColor" opacity=".08" />
        <g transform={`rotate(${bend} 55 73)`}>
          <path d={`M55 61 C70 61 81 53 102 57 L134 ${58 - roll * curl * 7}
            Q${tipX + 5} ${tipY - 19} ${tipX + 4} ${tipY - 3}
            Q${tipX + 6} ${tipY + 5} ${tipX - 4} ${tipY + 6}
            L136 ${78 - roll * curl * 9} Q112 86 101 88 C80 94 68 86 55 86`}
            fill="currentColor" fillOpacity=".08" />
          <path d={`M104 68 Q128 ${67 - roll * curl * 4} ${tipX - 1} ${tipY - 5}
            M110 75 Q133 ${75 - roll * curl * 8} ${tipX - 1} ${tipY + 1}`} strokeWidth="1.35" opacity=".56" />
          <path d={`M69 ${73 - 8 * roll} Q78 ${73 - 18 * roll} ${thumbX - 6} ${thumbY - 4 * roll}
            C${thumbX + 4} ${thumbY - 10 * roll} ${thumbX + 10} ${thumbY + 2 * roll} ${thumbX} ${thumbY + 7 * roll}
            Q${thumbX - 11} ${thumbY + 18 * roll} 86 ${74 + 4 * roll}`}
            fill="var(--surface)" opacity={.4 + .6 * Math.abs(roll)} />
          {!wrist && <>
            <ellipse cx="103" cy={palmY} rx="25" ry="11" fill="currentColor" stroke="none" opacity=".15" />
            <path d={`M83 ${palmY + 2 * roll} q19 ${-6 * roll} 37 0`} strokeWidth="3.4" />
            {arrow !== 0 && <path d={`M124 ${73 + arrow * 27} v${arrow * 20} m-5 ${-5 * arrow} l5 ${5 * arrow} 5 ${-5 * arrow}`}
              opacity={Math.min(1, (Math.abs(roll) - .35) * 3)} strokeWidth="2.6" />}
          </>}
        </g>
        {wrist && <>
          <path d="M10 73 H148" opacity=".5" strokeDasharray="3 6" strokeWidth="1.4" />
          <circle cx="55" cy="73" r="18" opacity=".18" fill="currentColor" stroke="none" />
          <path d="M77 54 Q84 73 77 92 M74 61 L77 54 83 58 M75 85 L77 92 84 88" strokeWidth="1.9" />
        </>}
        <circle cx="55" cy="73" r="3.8" fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}
