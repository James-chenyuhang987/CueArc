import type { RecognitionRegion } from "../../lib/camera/recognitionRegion";
import styles from "./OrchestraScene.module.css";

export function OrchestraScene({ region, cue }: { region: RecognitionRegion; cue?: number }) {
  return (
    <div className={styles.scene} data-region={region} aria-hidden="true">
      <div className={styles.seats} />
      {cue ? <div key={cue} className={styles.cue} /> : null}
      <div className={styles.score} />
      <div className={styles.shade} />
    </div>
  );
}
