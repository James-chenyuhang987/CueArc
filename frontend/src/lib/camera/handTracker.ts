/**
 * 摄像头手部追踪：getUserMedia + MediaPipe HandLandmarker。
 *
 * 只做「取图 → 出关键点」，不含任何音乐语义 —— 怎么把手的位置解释成指挥意图是
 * conductingModel.ts 的事。
 *
 * 资源来源：WASM 由 npm 装进 node_modules，predev/prebuild 自动复制到
 * public/mediapipe/wasm/（见 frontend/scripts/sync-mediapipe-wasm.mjs）；模型文件
 * public/mediapipe/models/hand_landmarker.task 进仓库（npm 不提供它）。两者都在本地，
 * 断网也能用 —— 演示现场没网是常态。
 *
 * 性能：必须走 GPU delegate。纯 CPU 只有 10~15fps，GPU 下能到 60+。MediaPipe 的
 * Vision Tasks 目前还不支持 WebGPU，所以这里是 WebGL。
 */
import { FilesetResolver, HandLandmarker, type HandLandmarkerOptions, type HandLandmarkerResult } from "@mediapipe/tasks-vision";
import { handPosture, type HandPosture } from "./handPosture";
import { assetUrl } from "../site";

const WASM_PATH = assetUrl("mediapipe/wasm");
const MODEL_PATH = assetUrl("mediapipe/models/hand_landmarker.task");

/** An interrupted camera can stop calling onFrame without sending an empty result. */
export const STALE_FRAME_MS = 350;

/** 手部关键点里我们真正要用的两个。 */
// 手腕。抖动较大，只用来兜底。
const WRIST = 0;
// 中指掌指关节。比手腕稳得多，是整只手位置的最佳单点代表。
const MIDDLE_MCP = 9;
const INDEX_TIP = 8;
const PINKY_MCP = 17;
const THUMB_TIP = 4;

export interface HandPoint {
  /** 0..1，图像坐标系。注意 y 向下为正。 */
  x: number;
  y: number;
  /** 手张开的程度（拇指尖到食指尖的距离，按手掌宽度归一化），0..1 左右。 */
  spread: number;
  posture?: HandPosture;
  /** MediaPipe 给的置信度。 */
  score: number;
}

export interface HandFrame {
  /** 接收侧时钟（performance.now），不是视频帧时间戳。 */
  t: number;
  /** 摄像头采样时刻。浏览器未提供时，使用提交该帧显示的时刻，均与 performance.now() 同源。 */
  capturedAt?: number;
  /** MediaPipe 判定的左右手。null 表示这一帧没看到手。 */
  left: HandPoint | null;
  right: HandPoint | null;
  /** 两只手标签相同时保留另一份检测结果，教学可根据前后帧消歧。 */
  duplicate?: HandPoint;
}

export class HandTrackerError extends Error {}

function toPoint(lm: HandLandmarkerResult["landmarks"][number], score: number): HandPoint {
  const p = lm[MIDDLE_MCP] ?? lm[WRIST];
  const palm = Math.hypot(
    (lm[MIDDLE_MCP]?.x ?? 0) - (lm[PINKY_MCP]?.x ?? 0),
    (lm[MIDDLE_MCP]?.y ?? 0) - (lm[PINKY_MCP]?.y ?? 0),
  ) || 0.05;
  const pinch = Math.hypot(
    (lm[THUMB_TIP]?.x ?? 0) - (lm[INDEX_TIP]?.x ?? 0),
    (lm[THUMB_TIP]?.y ?? 0) - (lm[INDEX_TIP]?.y ?? 0),
  );
  return { x: p.x, y: p.y, spread: Math.min(2, pinch / palm) / 2, score };
}

export class HandTracker {
  constructor(private readonly detection: Pick<HandLandmarkerOptions, "minHandDetectionConfidence" | "minHandPresenceConfidence"> = {}) {}

  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private cameraId?: string;
  private video: HTMLVideoElement | null = null;
  private startup: AbortController | null = null;
  private pendingStart: Promise<void> | null = null;
  private raf = 0;
  private videoFrame = 0;
  private running = false;
  private lastVideoTime = -1;
  private listeners = new Set<(f: HandFrame) => void>();
  /** 最近一次推理耗时（毫秒），给 UI 显示性能用。 */
  fps = 0;
  private frameTimes: number[] = [];

  static isSupported(): boolean {
    return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  }

  /** getUserMedia 要求安全上下文：https 或 localhost。 */
  static isSecureContextOk(): boolean {
    return typeof window !== "undefined" && (window.isSecureContext || location.hostname === "localhost");
  }

  onFrame(cb: (f: HandFrame) => void): void {
    this.listeners.add(cb);
  }

  /** 供 UI 显示画面用。启动完成后才公开预览。 */
  get videoElement(): HTMLVideoElement | null {
    return this.running ? this.video : null;
  }

  get disconnected(): boolean {
    // 暂时静音、切到后台或手不在画面里都不会结束视频轨。
    return this.running && !!this.stream && !this.stream.active;
  }

  get deviceId(): string | undefined {
    return this.cameraId;
  }

  start(): Promise<void> {
    if (this.pendingStart) return this.pendingStart;
    if (this.running) return Promise.resolve();

    const startup = new AbortController();
    this.startup = startup;
    this.pendingStart = this.open(startup.signal).finally(() => {
      if (this.startup === startup) {
        this.startup = null;
        this.pendingStart = null;
      }
    });
    return this.pendingStart;
  }

  private async open(signal: AbortSignal): Promise<void> {
    try {
      await this.initialize(signal);
      signal.throwIfAborted();
      this.running = true;
      this.scheduleFrame();
    } catch (error) {
      if (!signal.aborted) this.stop();
      throw error;
    }
  }

  private async initialize(signal: AbortSignal): Promise<void> {
    if (!HandTracker.isSupported()) {
      throw new HandTrackerError("无法使用摄像头。请用支持摄像头的浏览器，通过本机地址或 HTTPS 打开 CueArc。");
    }
    if (!HandTracker.isSecureContextOk()) {
      throw new HandTrackerError(
        "请在运行 CueArc 的电脑上用本机地址打开，或使用 HTTPS 连接摄像头。",
      );
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
        audio: false,
      });
    } catch (e) {
      signal.throwIfAborted();
      const name = (e as DOMException)?.name;
      if (name === "NotAllowedError") throw new HandTrackerError("请在浏览器的网站权限中允许使用摄像头，然后重试。");
      if (name === "NotFoundError") throw new HandTrackerError("未找到摄像头，请连接设备后重试。");
      throw new HandTrackerError(`摄像头启动失败，请关闭占用摄像头的应用后重试（${name || e}）。`);
    }
    // 权限弹窗不能由应用取消。许可到达时如果这一轮已结束，立刻释放视频流。
    if (signal.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      signal.throwIfAborted();
    }
    this.stream = stream;
    this.cameraId = stream.getVideoTracks()[0]?.getSettings?.().deviceId;

    const video = document.createElement("video");
    this.video = video;
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    signal.throwIfAborted();

    try {
      const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
      signal.throwIfAborted();
      const landmarker = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        ...this.detection,
      });
      if (signal.aborted) {
        landmarker.close();
        signal.throwIfAborted();
      }
      this.landmarker = landmarker;
      // 首次推理可能同步编译 GPU 着色器。先用当前帧预热，不分发动作，
      // 让启动完成后的预备拍和第一小节都有完整的绘制时间。
      if (video.readyState >= 2) {
        try { landmarker.detectForVideo(video, performance.now()); }
        catch { /* 和实时帧一样，允许摄像头下一帧恢复。 */ }
      }
    } catch (e) {
      signal.throwIfAborted();
      console.warn("手部识别初始化失败", e);
      throw new HandTrackerError("手部识别未能启动。请刷新页面重试，或检查浏览器是否启用了图形加速。");
    }
  }

  private scheduleFrame(): void {
    const video = this.video;
    if (!this.running || !video) return;
    if (typeof video.requestVideoFrameCallback === "function") {
      this.videoFrame = video.requestVideoFrameCallback((_now, metadata) => {
        this.videoFrame = 0;
        // 回调可能晚到一帧。浏览器没有采集时间时，至少排除等待回调的时间。
        this.readFrame(metadata.captureTime ?? metadata.presentationTime);
        this.scheduleFrame();
      });
      return;
    }

    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (video.currentTime !== this.lastVideoTime) {
        this.lastVideoTime = video.currentTime;
        this.readFrame();
      }
      this.scheduleFrame();
    });
  }

  private readFrame(capturedAt?: number): void {
    const { video, landmarker } = this;
    if (!this.running || !video || !landmarker || video.readyState < 2) return;
    const now = performance.now();
    try {
      const res = landmarker.detectForVideo(video, now);
      this.emit(res, now, capturedAt);
    } catch {
      // 短暂的设备掉帧和 WebGL 错误允许在下一帧恢复。
    }
    this.frameTimes.push(now);
    while (this.frameTimes.length && now - this.frameTimes[0] > 1000) this.frameTimes.shift();
    this.fps = this.frameTimes.length;
  }

  private emit(res: HandLandmarkerResult, t: number, capturedAt?: number): void {
    let left: HandPoint | null = null;
    let right: HandPoint | null = null;
    let duplicate: HandPoint | null = null;
    res.landmarks.forEach((lm, i) => {
      const cat = res.handedness[i]?.[0];
      if (!cat) return;
      const pt = toPoint(lm, cat.score);
      pt.posture = handPosture(res.worldLandmarks?.[i]);
      // 原始标签保留至上层。教学可通过先右后左的实测结果校准。
      duplicate = cat.categoryName === "Left" ? left : right;
      if (cat.categoryName === "Left") left = pt;
      else right = pt;
    });
    const frame: HandFrame = { t, capturedAt, left, right };
    if (duplicate) frame.duplicate = duplicate;
    this.listeners.forEach((cb) => cb(frame));
  }

  stop(): void {
    this.startup?.abort();
    this.startup = null;
    this.pendingStart = null;
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.videoFrame) this.video?.cancelVideoFrameCallback(this.videoFrame);
    this.videoFrame = 0;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.cameraId = undefined;
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
    this.listeners.clear();
    this.lastVideoTime = -1;
    this.frameTimes = [];
    this.fps = 0;
    const landmarker = this.landmarker;
    this.landmarker = null;
    landmarker?.close();
  }
}
