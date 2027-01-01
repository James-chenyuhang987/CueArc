import { useEffect, useRef } from "react";
import { baton } from "../../lib/baton/device";
import styles from "./LiveBaton.module.css";

/** 屏幕坐标下的右手握把与棒尖。示范和体感轨迹用不同颜色。 */
export function Rod({ x, y }: { x: number; y: number }) {
  const angle = Math.atan2(y - 194, x - 241) * 180 / Math.PI;
  const length = Math.hypot(x - 241, y - 194);
  return <g transform={"translate(241 194) rotate(" + angle + ")"}>
    <path d={"M0 -2.8 L" + length + " -.9 v1.8 L0 2.8Z"} fill="currentColor" />
    <rect x="-19" y="-5" width="37" height="10" rx="5" fill="#25232c" stroke="currentColor" strokeWidth="1.3" />
    <rect x="10" y="-5" width="4" height="10" fill="currentColor" />
    <circle cx={length} cy="0" r="4" fill="currentColor" />
  </g>;
}

/** 在同一 320×216 视口中绘制近 0.4 秒的转角轨迹。每屏最多刷新一次。 */
export function LiveBaton({ paused = false }: { paused?: boolean }) {
  const tip = useRef<SVGCircleElement>(null);
  const trail = useRef<SVGPolylineElement>(null);
  const rod = useRef<SVGLineElement>(null);
  useEffect(() => {
    if (paused) return;
    const points: { x: number; y: number; t: number }[] = [];
    let raf = 0;
    const release = baton.onFrame(({ x, y, t }) => {
      if (points.length && t - points[points.length - 1].t < 12) return;
      points.push({ x: 24 + x * 272, y: 8 + (1 - y) * 172, t });
      while (points.length && t - points[0].t > 410) points.shift();
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const p = points[points.length - 1];
        tip.current?.setAttribute("cx", String(p.x));
        tip.current?.setAttribute("cy", String(p.y));
        rod.current?.setAttribute("x2", String(p.x));
        rod.current?.setAttribute("y2", String(p.y));
        trail.current?.setAttribute("points", points.map(a => a.x + "," + a.y).join(" "));
      });
    });
    return () => { release(); cancelAnimationFrame(raf); };
  }, [paused]);
  return <svg viewBox="0 0 320 216" className={styles.live} role="img" aria-label="右手指挥棒相对转角轨迹">
    <polyline ref={trail} fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" opacity=".55"/>
    <line ref={rod} x1="241" y1="194" x2="160" y2="94" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="241" cy="194" r="5" fill="currentColor" />
    <circle ref={tip} cx="160" cy="94" r="5" fill="white" stroke="currentColor" strokeWidth="2" />
  </svg>;
}
