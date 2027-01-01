import type { ConductMode } from "./conductMode";
import type { ConductIntent } from "./gesture";
import type { Point } from "./teaching/patterns";
import type { DualSample } from "./camera/dualBeat";

/** 舞台共享的采样。摄像头提供手部坐标，指挥棒提供校准后的相对转角和下挥力度。 */
export interface ConductSample {
  /** performance.now()，和 HandFrame.t 同源。 */
  t: number;
  intent: ConductIntent;
  /** 指挥视角坐标（x 左→右、y 下→上），与 lib/teaching/patterns.ts 同坐标系。 */
  beat: Point | null;
  beatSide?: "left" | "right" | null;
  bothVisible?: boolean;
  expr: Point | null;
  exprSpread?: number;
  /** 这一帧是否**确认**了一个拍点。 */
  ictus: boolean;
  /**
   * 该拍点的真实时刻（拐角本身，不是确认它的这一帧）。没有拍点时为 null。
   *
   * 必须单独带出来：多边形拐角要等出边够长才敢认，确认得比实际晚约 120ms。
   * 拿 `t` 当拍点时刻的话，每一拍都会被系统性地记晚 120ms，评分会一致地
   * 判成「你在拖拍」—— 而人其实没拖。
   */
  ictusAt: number | null;
  /** 指挥棒一次下挥的转角与角速度，归一到 0–1。 */
  batonPower?: number;
  /** 现场双手模式专用。两侧均为实际观测，缺失侧为空。 */
  dual?: DualSample;
}

export interface IntentSource {
  readonly kind: ConductMode;
  /** 设备已结束采集，和暂时没有手势分开处理。 */
  readonly disconnected?: boolean;
  /** 摄像头请求视频权限，指挥棒检查已校准的手柄。 */
  start(): Promise<void>;
  stop(): void;
  onIntent(cb: (intent: ConductIntent) => void): void;
  /** 只用已确认的原始拐点判拍，混音脉冲不参与计分。 */
  onSample(cb: (sample: ConductSample) => void): void;
  /** 仅在实际命中乐谱上的目标拍时反馈。 */
  onHit?(accent: boolean): void;
  /** 换手或移出识别范围时，停止判定上一条轨迹。 */
  onTrackingReset?(cb: (side?: "left" | "right") => void): void;
  readonly dualBeat?: boolean;
  /** 这个源需要项目的基准速度才能算 tempoRatio。 */
  setBaseBpm(bpm: number): void;
}
