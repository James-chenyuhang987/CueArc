import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { create } from "zustand";
import { DEFAULT_TRAIL, drawMeteor, pushTrail, TRAIL_STYLES, type TrailPoint, type TrailStyle } from "../../lib/camera/meteor";
import { readPreference, savePreference } from "../../lib/preferences";
import styles from "./MeteorTrail.module.css";

const saved = readPreference("trailStyle");
export const useTrail = create<{
  style: TrailStyle;
  saved: boolean;
  select: (style: TrailStyle) => void;
}>((set) => ({
  style: saved && Object.prototype.hasOwnProperty.call(TRAIL_STYLES, saved) ? saved as TrailStyle : DEFAULT_TRAIL,
  saved: true,
  select: (style) => set({ style, saved: savePreference("trailStyle", style) }),
}));

export interface TrailHandle {
  move: (point: TrailPoint, hand?: string) => void;
  clear: () => void;
}

/** One paint per display frame. No React render or camera inference on the animation clock. */
export const MeteorTrail = forwardRef<TrailHandle, { variant?: TrailStyle }>(function MeteorTrail({ variant }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const selected = useTrail(s => s.style);
  const style = variant ?? selected;
  const motion = useRef<TrailHandle>({ move() {}, clear() {} });
  useImperativeHandle(ref, () => ({
    move: (p, hand) => motion.current.move(p, hand),
    clear: () => motion.current.clear(),
  }), []);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const ctx = target.getContext("2d");
    if (!ctx) return;
    const points: TrailPoint[] = [];
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    let side: string | undefined;
    const clear = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      if (!points.length) return;
      points.length = 0;
      ctx.resetTransform();
      ctx.clearRect(0, 0, target.width, target.height);
    };
    const paint = () => {
      raf = 0;
      const now = performance.now();
      const last = points[points.length - 1];
      if (!last || now - last.t >= TRAIL_STYLES[style].life) return clear();
      const w = target.clientWidth, h = target.clientHeight;
      if (!w || !h) return clear();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (target.width !== pw || target.height !== ph) {
        target.width = pw;
        target.height = ph;
      }
      ctx.setTransform(pw / w, 0, 0, ph / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
      drawMeteor(ctx, points, now, w, h, style, reduced.matches);
      raf = requestAnimationFrame(paint);
    };
    motion.current = {
      move(p, hand) {
        if (side !== hand) clear();
        side = hand;
        pushTrail(points, p);
        if (!raf) raf = requestAnimationFrame(paint);
      },
      clear,
    };
    return () => {
      clear();
      motion.current = { move() {}, clear() {} };
    };
  }, [style]);
  return <canvas className={styles.layer} ref={canvas} aria-hidden="true" />;
});

const variants = Object.keys(TRAIL_STYLES) as TrailStyle[];
export function TrailPicker() {
  const { style, saved, select } = useTrail();
  const trails = useRef<Array<TrailHandle | null>>([]);
  const pointer = useRef(false);
  const [auto, setAuto] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    if (!auto) return;
    let raf = 0;
    function paint(now: number) {
      if (!pointer.current) {
        const a = now * Math.PI / 1200;
        const p = { x: .5 + .3 * Math.sin(a), y: .5 + .27 * Math.sin(2 * a - .75), t: now };
        trails.current.forEach(trail => trail?.move(p, "demo"));
      }
      raf = requestAnimationFrame(paint);
    }
    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
  }, [auto]);
  return (
    <div>
      <div className={styles.options} role="group" aria-label="挥拍尾焰">
        {variants.map((key, i) => (
          <button key={key} type="button" aria-pressed={key === style} onClick={() => select(key)}
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              pointer.current = true;
              const point = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height, t: performance.now() };
              trails.current.forEach(trail => trail?.move(point, "pointer"));
            }}
            onPointerLeave={() => { pointer.current = false; }} onPointerCancel={() => { pointer.current = false; }}>
            <MeteorTrail ref={el => { trails.current[i] = el; }} variant={key} />
            <span>{TRAIL_STYLES[key].name}</span>
          </button>
        ))}
      </div>
      <div className={styles.caption}>
        <span role="status">{saved ? "移动指针试挥" : "未能保存，本次有效"}</span>
        <button type="button" onClick={() => setAuto(v => !v)}>{auto ? "暂停预览" : "播放预览"}</button>
      </div>
    </div>
  );
}
