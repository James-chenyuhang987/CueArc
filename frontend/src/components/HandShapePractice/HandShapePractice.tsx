import { HAND_PARTS, type HandPart, type Technique } from "../../lib/teaching/handTechnique";
import { HandProfile, HandShapeDiagram } from "./HandShapeDiagram";
import styles from "./HandShapePractice.module.css";

interface Props {
  pose: Technique;
  part?: HandPart;
}

export function HandShapePractice({ pose, part }: Props) {
  const left = pose.side === "left";
  const side = left ? "左手" : "右手";
  const profile = part === "palm" || part === "wrist";
  const direction = pose.roll > .35 ? "掌心向上" : pose.roll < -.35 ? "掌心向下" : "掌心向内";
  const label = part ? `${side} · ${profile ? "侧面" : "手背视角"}` : `${side} · ${pose.cue}`;
  return (
    <div className={styles.hand} data-side={pose.side} data-large={!!part}
      role="img" aria-label={part ? `${label}，${HAND_PARTS[part]}${profile ? "，" + direction : ""}` : label}>
      <div className={styles.diagram} data-side-view={profile}
        style={{ transform: `translateY(${(.45 - pose.lift) * (part ? 7 : 15)}%)` }}>
        {profile ? <HandProfile pose={pose} highlight={part} />
          : <HandShapeDiagram left={left} curl={pose.curl} tilt={pose.tilt} spread={pose.spread} highlight={part} />}
      </div>
      <span>{label}</span>
    </div>
  );
}
