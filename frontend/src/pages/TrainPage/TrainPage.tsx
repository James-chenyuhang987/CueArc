import { useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Button } from "../../components/Button/Button";
import styles from "./TrainPage.module.css";

export function TrainPage() {
  const [method, setMethod] = useState<"lora" | "lokr">("lokr");
  const [datasetPath, setDatasetPath] = useState("");
  const [epochs, setEpochs] = useState(500);
  const [batchSize, setBatchSize] = useState(1);

  return (
    <div>
      <PageHeader eyebrow="ACE-Step" title="模型训练" meta={<span className="mono-chip">参数预览</span>} />

      <div className={styles.body}>
        <div className={styles.card}>
          <div className={styles.field}>
            <span className="field-label">数据集目录</span>
            <input
              aria-label="数据集目录"
              value={datasetPath}
              onChange={(e) => setDatasetPath(e.target.value)}
              placeholder="例如 /Users/music/dataset"
            />
          </div>

          <div className={styles.row2}>
            <div className={styles.field}>
              <span className="field-label">微调方法</span>
              <select aria-label="微调方法" value={method} onChange={(e) => setMethod(e.target.value as "lora" | "lokr")}>
                <option value="lokr">LoKr</option>
                <option value="lora">LoRA</option>
              </select>
            </div>
            <div className={styles.field}>
              <span className="field-label">训练轮数</span>
              <input aria-label="训练轮数" type="number" min={50} max={2000} value={epochs} onChange={(e) => setEpochs(Number(e.target.value))} />
            </div>
          </div>

          <div className={styles.field}>
            <span className="field-label">每批样本数</span>
            <input aria-label="每批样本数" type="number" min={1} max={8} value={batchSize} onChange={(e) => setBatchSize(Number(e.target.value))} />
          </div>

          <Button variant="primary" disabled title="此页仅供预览训练参数">
            开始训练
          </Button>
          <span className={styles.pendingNote}>此页可预览参数，启动训练请使用 ACE-Step 的训练工具。</span>
        </div>

        <div className={styles.vramCard}>
          <span className={styles.vramCaption}>ACE-Step 1.5 训练显存参考</span>
          <div>
            <div className={styles.vramFigure}>
              <span className={styles.vramNumber}>16</span>
              <span className={styles.vramUnit}>GB 起步</span>
            </div>
            <p className={styles.vramNote}>适合短曲目。较长的音频在预处理时可能超出显存。</p>
          </div>
          <div>
            <div className={styles.vramFigure}>
              <span className={styles.vramNumber}>20+</span>
              <span className={styles.vramUnit}>GB 推荐</span>
            </div>
            <p className={styles.vramNote}>较长曲目可参考此配置。实际占用随音频长度和批量大小变化。</p>
          </div>
        </div>
      </div>
    </div>
  );
}
