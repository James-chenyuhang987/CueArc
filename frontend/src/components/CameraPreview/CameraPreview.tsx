import { useEffect, useRef } from "react";
import type { CameraIntentSource } from "../../lib/camera/cameraIntentSource";
import type { RecognitionRegion } from "../../lib/camera/recognitionRegion";
import { OrchestraScene } from "../OrchestraScene/OrchestraScene";
import { cssVar, withAlpha } from "../../lib/canvasColor";
import styles from "./CameraPreview.module.css";
import { canvasFont } from "../../lib/canvasFont";
import { STALE_FRAME_MS } from "../../lib/camera/handTracker";
import { drawMeteor, pushTrail, TRAIL_STYLES, type TrailPoint } from "../../lib/camera/meteor";
import { useTrail } from "../MeteorTrail/MeteorTrail";
import { postureCaption } from "../../lib/camera/handPosture";

/** 水波纹的寿命。太长会和下一拍的波纹叠在一起。 */
const RIPPLE_MS = 620;
/** 波纹最大半径（像素）。够醒目又不至于盖住手。 */
const RIPPLE_MAX_R = 46;
/** 拍点闪光的时长。 */
const FLASH_MS = 200;
/** 同时最多留几圈波纹 —— 快速段落里别堆成一片。 */
const MAX_RIPPLES = 3;

interface Props {
  source: CameraIntentSource | null;
  sceneRegion?: RecognitionRegion;
  cue?: number;
  /** 打拍手与表情手是否互换，只影响标记的文字。 */
  swapHands: boolean;
  /** 省略时按相机比例展开。指挥台可指定高度，完整画面会居中。 */
  height?: number | string;
  /** 摄像头没开时显示什么。默认是「输出」页的说法，考试页那边的按钮叫别的名字。 */
  placeholder?: string;
  quiet?: boolean;
  showPosture?: boolean;
}

export function CameraPreview({
  source,
  swapHands,
  sceneRegion,
  cue,
  height,
  placeholder = "点「开始指挥」后打开摄像头",
  quiet = false,
  showPosture = !quiet,
}: Props) {
  const style = useTrail(s => s.style);
  const wrapRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef(0);

  useEffect(() => {
    const wrap = wrapRef.current;
    const frameElement = frameRef.current;
    if (!wrap || !frameElement || !source) return;

    const video = source.tracker.videoElement;
    if (!video) return;
    const syncAspect = () => {
      if (video.videoWidth && video.videoHeight) {
        wrap.style.setProperty("--camera-ratio", String(video.videoWidth / video.videoHeight));
      }
    };
    video.addEventListener("resize", syncAspect);
    syncAspect();
    video.className = styles.video;
    frameElement.appendChild(video);

    /* 每帧重取：主题可以随时切，写死在 effect 里抓一次的话，
       切过去之后这块 canvas 会保持上一套主题的颜色直到下次重挂。 */
    const readColors = () => ({
      wave: TRAIL_STYLES[style].core,
      expr: cssVar("--expr", "#6fd6c4"),
    });
    // 减少动态效果时保留当前位置和固定半径的拍点。
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");

    // 缓存镜像后的归一化坐标，让窗口缩放时仍能按新画幅绘制历史光迹和波纹。
    const trail: TrailPoint[] = [];
    /**
     * 波纹的**位置**取自拍点真正发生的那一刻，**动画时钟**却从我们看见它的那一刻
     * 起算。两者必须分开：拐角要晚约 120ms 才确认，拿 `ictusAt` 当动画起点的话，
     * 620ms 的波纹一出场就已经放完了五分之一，闪光更是只剩 80ms —— 看着像卡了一下。
     */
    const ripples: { x: number; y: number; shownAt: number }[] = [];
    let lastFrameT = -Infinity;
    let previousSide: string | null = null;
    let seenIctusAt = 0;
    let flashAt = 0;
    const leftCaption = postureCaption();
    const rightCaption = postureCaption();

    /** 回查某个时刻手在哪 —— 用于把波纹画在拍点真正发生的位置上。 */
    const positionAt = (t: number): TrailPoint | null => {
      if (!trail.length) return null;
      let best = trail[trail.length - 1];
      let bestD = Math.abs(best.t - t);
      for (const p of trail) {
        const d = Math.abs(p.t - t);
        if (d < bestD) {
          best = p;
          bestD = d;
        }
      }
      return best;
    };

    const draw = () => {
      const colors = readColors();
      rafRef.current = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pixelWidth = Math.round(w * dpr);
      const pixelHeight = Math.round(h * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(pixelWidth / w, 0, 0, pixelHeight / h, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const now = performance.now();
      const reduced = motion.matches;
      const raw = source.lastFrame;
      const frame = raw && now - raw.t < STALE_FRAME_MS ? raw : null;
      const primaryHand = frame ? (swapHands ? frame.left : frame.right) : null;
      const exprHand = frame ? (swapHands ? frame.right : frame.left) : null;
      const beatHand = primaryHand ?? exprHand;
      const side = !beatHand ? null : beatHand === frame?.right ? "right" : "left";
      if (!side || side !== previousSide) {
        trail.length = 0;
        ripples.length = 0;
        flashAt = 0;
        previousSide = side;
      }
      if (beatHand && frame && frame.t !== lastFrameT) {
        lastFrameT = frame.t;
        pushTrail(trail, { x: 1 - beatHand.x, y: beatHand.y, t: frame.t });
      }

      // ---- 新拍点 ----
      const ictusAt = source.model.lastIctusAt;
      if (ictusAt > 0 && ictusAt !== seenIctusAt) {
        seenIctusAt = ictusAt;
        flashAt = now;
        const at = positionAt(ictusAt);
        if (at) {
          ripples.push({ x: at.x, y: at.y, shownAt: now });
          if (ripples.length > MAX_RIPPLES) ripples.shift();
        }
      }
      while (ripples.length && now - ripples[0].shownAt > RIPPLE_MS) ripples.shift();

      // ---- 水波纹 ----
      for (const r of ripples) {
        const age = (now - r.shownAt) / RIPPLE_MS;
        if (age < 0 || age > 1) continue;
        // 先快后慢地铺开（1 - (1-t)³），像水面扩散而不是匀速放大的圆
        const ease = 1 - Math.pow(1 - age, 3);
        const radius = reduced ? RIPPLE_MAX_R * 0.55 : 6 + ease * RIPPLE_MAX_R;
        // 同样要压得住视频画面，比在纯黑背景上该给的亮一截
        const alpha = (1 - age) * 0.8;
        ctx.strokeStyle = withAlpha(colors.wave, alpha);
        ctx.lineWidth = reduced ? 2 : 3 * (1 - age) + 0.8;
        ctx.beginPath();
        ctx.arc(r.x * w, r.y * h, radius, 0, Math.PI * 2);
        ctx.stroke();
        // 第二圈跟在后面一点，两圈才像涟漪，一圈像个光环
        if (!reduced && ease > 0.22) {
          ctx.strokeStyle = withAlpha(colors.wave, alpha * 0.45);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(r.x * w, r.y * h, 6 + (ease - 0.22) * RIPPLE_MAX_R, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      const flash = flashAt > 0 ? Math.max(0, 1 - (now - flashAt) / FLASH_MS) : 0;
      if (beatHand) drawMeteor(ctx, trail, now, w, h, style, reduced, flash);

      // 表情手：只给一个小点，不给光迹 —— 它不打拍子，留尾巴只会和主光迹抢注意力
      if (exprHand && exprHand !== beatHand) {
        const x = (1 - exprHand.x) * w;
        const y = exprHand.y * h;
        ctx.fillStyle = withAlpha(colors.expr, 0.85);
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // A small, descriptive label is independent of prompts and end-of-round advice.
      if (showPosture && !sceneRegion) {
        const left = leftCaption(frame?.left?.posture, frame?.t ?? now);
        const right = rightCaption(frame?.right?.posture, frame?.t ?? now);
        if (left || right) {
          const hands = [left && "左手 " + left, right && "右手 " + right].filter((s): s is string => !!s);
          ctx.font = canvasFont(12);
          const label = hands.join("  ·  ");
          const rows = ctx.measureText(label).width + 36 <= w ? [label] : hands;
          rows.forEach((text, i) => {
            const y = h - 34 - (rows.length - 1 - i) * 30;
            const width = Math.min(w - 36, ctx.measureText(text).width);
            if (width <= 0 || y < 0) return;
            ctx.fillStyle = "rgba(10,16,28,.75)";
            ctx.beginPath();
            ctx.roundRect(8, y, width + 20, 26, 7);
            ctx.fill();
            ctx.fillStyle = "#f6faff";
            ctx.fillText(text, 18, y + 17, width);
          });
        }
      }

      const missing = beatHand ? "" : sceneRegion && sceneRegion !== "full"
        ? "请把手移到亮起的半屏" : "请让手完整入镜";
      if (missing && !quiet) {
        ctx.font = canvasFont(12);
        const tw = ctx.measureText(missing).width;
        ctx.fillStyle = "rgba(20,16,21,.8)";
        ctx.fillRect((w - tw) / 2 - 8, h / 2 - 16, tw + 16, 22);
        ctx.fillStyle = "#fff1d3";
        ctx.fillText(missing, Math.max(8, (w - tw) / 2), h / 2);
      }
    };
    draw();

    return () => {
      cancelAnimationFrame(rafRef.current);
      video.removeEventListener("resize", syncAspect);
      wrap.style.removeProperty("--camera-ratio");
      if (video.parentElement === frameElement) frameElement.removeChild(video);
      // 停止时擦除最后一帧，避免遮住提示。
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [source, swapHands, sceneRegion, style, quiet, showPosture]);

  return (
    <div className={styles.wrap} ref={wrapRef} style={{ height }} data-auto-height={height === undefined} data-scene={!!sceneRegion || undefined}>
      {sceneRegion && <OrchestraScene region={sceneRegion} cue={cue} />}
      <div className={styles.viewport}>
        <div className={styles.frame} ref={frameRef}>
          <canvas ref={canvasRef} className={styles.overlay} />
        </div>
      </div>
      {!source && <div className={styles.placeholder}>{placeholder}</div>}
    </div>
  );
}
