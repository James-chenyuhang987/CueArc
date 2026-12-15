import { HandShapeDiagram } from "./HandShapeDiagram";
import styles from "./HandShapePractice.module.css";

export function HandShapePractice({ left, curl, lift, still }: {
  left: boolean; curl: number; lift: number; still: boolean;
}) {
  const label = curl < .24 ? "手指舒展" : curl > .76 ? "轻轻收拢" : "手指微曲";
  return (
    <div className={styles.hand} aria-label={`${left ? "左" : "右"}手手型示范`}>
      <div className={styles.diagram} style={{ transform: `translateY(${still ? 0 : (0.5 - lift) * 10}%)` }}>
        <HandShapeDiagram left={left} curl={curl} tilt={still ? 0 : (lift - .5) * 10} />
      </div>
      <span>{left ? "左手" : "右手"}<wbr /> · {label}</span>
    </div>
  );
}
