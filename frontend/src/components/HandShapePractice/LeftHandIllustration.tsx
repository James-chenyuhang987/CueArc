import { memo, useId } from "react";
import type { LeftCue } from "../../lib/teaching/leftHandCue";

const Materials = memo(function Materials({ id }: { id: string }) {
  return <defs>
    <linearGradient id={id + "skin"} x1="0" y1="0" x2=".86" y2="1">
      <stop stopColor="#fff1cf" /><stop offset=".42" stopColor="#ffc792" />
      <stop offset=".8" stopColor="#ee986b" /><stop offset="1" stopColor="#cc704d" />
    </linearGradient>
    <linearGradient id={id + "finger"} x1="0" y1=".15" x2=".45" y2="1">
      <stop stopColor="#fff1cc" /><stop offset=".53" stopColor="#ffc090" />
      <stop offset="1" stopColor="#e58a60" />
    </linearGradient>
    <linearGradient id={id + "sleeve"}>
      <stop stopColor="#3c5879" /><stop offset=".28" stopColor="#2d435f" />
      <stop offset="1" stopColor="#152438" />
    </linearGradient>
    <radialGradient id={id + "palm"}>
      <stop stopColor="#ffe3b8" /><stop offset="1" stopColor="#ffe2b3" stopOpacity="0" />
    </radialGradient>
  </defs>;
});

function Cuff({ id }: { id: string }) {
  return <g>
    <path d="M-22 1L-25 48H25L22 1Z" fill={'url(#' + id + 'skin)'} />
    <path d="M-26 13Q0 18 26 13L28 32H-28Z" fill="#f4eee0" />
    <path d="M-29 23Q0 29 29 23L40 154H-40Z" fill={'url(#' + id + 'sleeve)'} stroke="#55718b" strokeWidth=".9" />
    <path d="M-26 26Q0 32 26 26M16 31L19 95" fill="none" stroke="#6681a2" opacity=".56" />
    <circle cx="9" cy="37" r="2.8" fill="#eac68b" />
    <circle cx="9.5" cy="49" r="2.8" fill="#eac68b" />
  </g>;
}

// Palm as seen in the mirrored video. The left thumb is on the viewer's right.
// A flexed finger foreshortens and its pad turns down over the middle joint.
const fingers = [
  { x: -26, base: -51, length: 45, r: 7.2, angle: -23 },
  { x: -9, base: -60, length: 55, r: 8, angle: -9 },
  { x: 9, base: -62, length: 62, r: 8.5, angle: 2 },
  { x: 27, base: -58, length: 54, r: 8, angle: 15 },
];

function Palm({ cue: { pose, x }, id }: { cue: LeftCue; id: string }) {
  const flex = Math.min(1, Math.max(0, (pose.curl - .17) / .45)) ** 2;
  const open = Math.min(1, pose.spread * 1.65) * (1 - .65 * flex);
  const thumb = 44 + 16 * open - 5 * flex;
  const turn = -pose.tilt + 2 * (1 - pose.roll);
  const wx = 131 + (x - .5) * 145;
  const wy = 180 - (pose.lift - .22) * 84;
  const digits = fingers.map(({ x, base, r, length, angle }) => {
    const height = length * (1 - .62 * flex);
    const tip = x + angle * open;
    return { x, base, r, height, tip, y: base - height };
  });
  const contour = digits.map(({ x, base, r, tip, y }, index) => {
    const start = index === 0 ? "M-34 -42" : "";
    return start + ` Q${x-r} ${base-7} ${tip-r} ${y+r}
      C${tip-r} ${y-r*.42} ${tip+r} ${y-r*.42} ${tip+r} ${y+r}
      Q${x+r} ${base-10} ${x+r} ${base}` + (index === 3 ? "" :
      ` Q${x+9} ${base+4} ${digits[index+1].x-digits[index+1].r} ${digits[index+1].base}`);
  }).join(" ");
  const thumbY = -51 - 3 * open;
  return <g transform={`translate(${wx} ${wy})`} data-wrist="left">
    <g transform={`rotate(${(x-.5)*52})`}><Cuff id={id} /></g>
    <g transform={`rotate(${turn})`}>
      <path d={`${contour} C36 -45 31 -39 36 -37
        Q${thumb-9} ${thumbY-4} ${thumb+1} ${thumbY}
        Q${thumb+9} ${thumbY+3} ${thumb+2} ${thumbY+12}
        C${thumb-8} -28 48 -25 37 -11 Q31 -4 22 2 L22 9 Q0 13 -22 9
        L-22 2 C-25 -9 -34 -16 -34 -42 Z`}
        fill={'url(#' + id + 'skin)'} stroke="#aa593b" strokeWidth="1.15" strokeLinejoin="round" />
      <ellipse cx="-1" cy="-32" rx="34" ry="30" fill={'url(#' + id + 'palm)'} />
      <path d="M-27 -44 Q-2 -39 14 -51 M-24 -28 Q-8 -43 14 -40 M16 -35 Q5 -24 12 -10 M-14 1 Q0 4 14 1"
        stroke="#b45c40" strokeWidth="1.5" opacity=".5" fill="none" strokeLinecap="round" />
      <path d={`M${thumb-5} ${thumbY+3} Q${thumb-13} -33 28 -29 Q15 -25 16 -12`}
        fill="none" stroke="#ffe6c5" opacity=".65" strokeWidth="3.6" strokeLinecap="round" />
      {digits.map(({ x, r, height, tip, y }, i) =>
        <g key={i} transform={`translate(${tip} ${y}) rotate(${Math.atan2(tip-x,height)*180/Math.PI})`}>
          <path d={`M${-r*.54} ${height*.43}q4 1.6 ${r} 0 M${-r*.45} ${height*.8}q4 1.6 ${r} 0`}
            stroke="#b46a48" opacity=".54" fill="none" strokeLinecap="round" strokeWidth="1.3" />
          <path d={`M${-r+2.2} 10 q0 -5 3.5 -6`} stroke="#fff7dc" opacity=".84" strokeWidth="2" fill="none" strokeLinecap="round" />
          <g opacity={Math.max(0, (flex - .46) / .54)}>
            <rect x={-r} y={4} width={r*2} height={9 + 16*flex} rx={r*.95}
              fill={'url(#' + id + 'finger)'} stroke="#bf7147" strokeWidth=".8" />
            <rect x={-r*.65} y={4 + 12*flex} width={r*1.3} height={5 + 5*flex} rx="3.3" fill="#ffe1c3" opacity=".88" />
          </g>
        </g>)}
    </g>
  </g>;
}

// A palm held under the sound. The fingertips arc back over the palm as the
// wrist moves down and in, so that a cutoff never looks like a raised fist.
function Cupped({ cue: { pose, x }, id }: { cue: LeftCue; id: string }) {
  const close = Math.min(1, Math.max(0, (pose.curl - .25) / .35));
  const wx = 64 + (x - .5) * 140;
  const wy = 164 - (pose.lift - .22) * 155;
  const finger = `M49 1 Q82 2 ${98 - 12*close} ${-12 + 3*close}
    C${108 - 19*close} ${-19 - 13*close} ${117 - 48*close} ${-24 - 19*close}
    ${123 - 65*close} ${-31 - 24*close*(1-close)}`;
  return <g transform={`translate(${wx} ${wy})`} data-wrist="left">
    <g transform={`rotate(${65 + 9*close}) scale(.84)`}><Cuff id={id} /></g>
    <g transform={`rotate(${7 * close})`}>
      {["#cb7955", "#e99668", "#ffc393", "url(#" + id + "finger)"].map((color, i) =>
        <g key={i} transform={`translate(${(i-2)*4} ${i*5-8}) scale(${.94 + .024*i} 1)`}
          fill="none" strokeLinecap="round">
          <path d={finger} stroke="#ae6043" strokeWidth="19" />
          <path d={finger} stroke={color} strokeWidth="17" />
        </g>)}
      <path d="M-11 -16 Q10 -14 29 -19 Q47 -22 63 -13 L75 3 L68 16 Q46 28 18 20 L-11 17 Z"
        fill={'url(#' + id + 'skin)'} />
      <path d="M-11 -16 Q10 -14 29 -19 Q47 -22 63 -13 M-11 17 Q37 29 68 16"
        fill="none" stroke="#ac6040" strokeWidth="1.1" />
      <path d={`M16 -8 Q31 -18 ${52+9*close} ${-44+13*close}
        c9 -9 20 -1 14 11 Q${52+14*close} ${-8+5*close} 44 2 Q30 10 23 6`}
        fill={'url(#' + id + 'finger)'} stroke="#c1734d" strokeWidth="1.2" />
    </g>
  </g>;
}

// Side view makes the turn between palm-up and palm-down visible. Only the
// digit offsets change sign; the wrist keeps its width throughout the turn.
function Profile({ cue: { pose }, id }: { cue: LeftCue; id: string }) {
  const r = pose.roll;
  const level = (pose.lift - .22) / .56;
  const bend = 11 + 27 * pose.curl;
  const y = 152 - 85 * level;
  const thumbY = -36 * r;
  return <g transform={`translate(72 ${y})`} data-wrist="left">
    <g transform={`rotate(${74 - level*16}) scale(.8)`}><Cuff id={id} /></g>
    <g transform={`rotate(${5-9*level})`}>
      {[0,1,2].map(i => {
        const finger = 108 + i * 6;
        const tip = -r * (bend + 16 - i * 6);
        return <path key={i} d={`M43 -10 Q86 ${-10+tip*.18} ${finger-5} ${tip-5}
          C${finger+4} ${tip-12} ${finger+11} ${tip+1} ${finger+1} ${tip+6}
          Q91 ${12+tip*.35} 45 11Z`} fill={["#cf7957", "#ed966b", "#ffc190"][i]} stroke="#ab5e42" strokeWidth="1" />;
      })}
      <path d={`M-10 -16 C14 -15 28 -23 51 -18
        Q88 -13 116 ${-r*bend-7} C127 ${-r*bend-11} 132 ${-r*bend} 124 ${-r*bend+6}
        Q98 ${-r*bend+20} 63 15 C40 26 20 19 -10 18Z`}
        fill={'url(#' + id + 'skin)'} stroke="#ac6040" strokeWidth="1.1" />
      <path d={`M12 ${-r*13} Q32 ${-r*26} 53 ${thumbY-6*r}
        C65 ${thumbY-12*r} 72 ${thumbY} 62 ${thumbY+10*r}
        Q56 ${thumbY+18*r} 44 ${-r*6} Q36 ${r*8} 21 ${r*9}`}
        fill={'url(#' + id + 'finger)'} opacity={Math.min(1, Math.abs(r)*1.8)} stroke="#c1734d" />
      <path d={`M63 ${-5*r}Q91 ${-3*r} 111 ${-r*(bend-7)}`} fill="none" stroke="#ffe3bd" strokeWidth="3" strokeLinecap="round" />
    </g>
  </g>;
}

const arrows = {
  up: "M222 143 V75 m-13 15 13 -15 13 15",
  down: "M222 75 V143 m-13 -15 13 15 13 -15",
  send: "M74 10 Q35 11 15 42 m0 -19 0 19 19 -4",
  back: "M163 69 Q199 78 213 121 m-18 -10 18 10 8 -19",
  close: "M190 50 Q220 79 218 118 m-13 -16 13 16 14 -14",
  stay: "",
};

export const LeftHandIllustration = memo(function LeftHandIllustration({ cue }: { cue: LeftCue }) {
  const id = useId();
  const path = arrows[cue.direction];
  return <svg viewBox="0 0 248 228" aria-hidden="true" data-hand-view={cue.view}
    data-move={cue.direction} style={{ display: "block", width: "100%", height: "100%" }}>
    <Materials id={id} />
    {cue.view === "profile" ? <Profile cue={cue} id={id} />
      : cue.view === "cupped" ? <Cupped cue={cue} id={id} /> : <Palm cue={cue} id={id} />}
    {path && <path d={path} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="5" />}
  </svg>;
}, ({ cue: a }, { cue: b }) =>
  a.direction === b.direction && a.view === b.view && a.x === b.x &&
  a.pose.lift === b.pose.lift && a.pose.tilt === b.pose.tilt && a.pose.roll === b.pose.roll &&
  a.pose.curl === b.pose.curl && a.pose.spread === b.pose.spread);
