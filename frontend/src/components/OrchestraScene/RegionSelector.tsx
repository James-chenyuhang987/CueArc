import type { RecognitionRegion } from "../../lib/camera/recognitionRegion";
import styles from "./RegionSelector.module.css";

const regions = [["full", "全屏"], ["left", "左半屏"], ["right", "右半屏"]] as const;

export function RegionSelector({ value, onChange }: {
  value: RecognitionRegion;
  onChange: (region: RecognitionRegion) => void;
}) {
  return <div className={styles.selector} role="group" aria-label="手势识别区域">
    <span>识别区域</span>
    {regions.map(([region, label]) => <button type="button" key={region} aria-pressed={value === region}
      onClick={() => onChange(region)}>
      <i aria-hidden="true" data-region={region} />{label}
    </button>)}
  </div>;
}
