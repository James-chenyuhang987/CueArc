/** Display only. Coordinates are mirrored screen fractions; t is performance.now() in ms. */
export type TrailPoint = { x: number; y: number; t: number };
export const TRAIL_STYLES = {
  comet: { name: "冰蓝彗星", life: 310, core: "#bfedff", glow: "#449cff" },
  stardust: { name: "鎏金星尘", life: 410, core: "#ffefb3", glow: "#ffa033" },
  aurora: { name: "极光双翼", life: 360, core: "#e6dbff", glow: "#ad83ff" },
  pearl: { name: "月白微光", life: 200, core: "#f5fcff", glow: "#cde8ff" },
} as const;
export type TrailStyle = keyof typeof TRAIL_STYLES;
export const DEFAULT_TRAIL: TrailStyle = "comet";

export function pushTrail(points: TrailPoint[], p: TrailPoint) {
  if (![p.x, p.y, p.t].every(Number.isFinite)) return;
  const prev = points[points.length - 1];
  if (prev && (p.t < prev.t || p.t - prev.t > 150 || Math.hypot(p.x - prev.x, p.y - prev.y) > .42)) {
    points.length = 0;
  }
  if (points.length && p.t === prev.t) points.pop();
  points.push(p);
  while (points.length > 64 || p.t - points[0].t > 440) points.shift();
}

const noise = (n: number) => {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};

/** Time and distance both limit the tail. Never join distant frames or paint old strokes. */
export function drawMeteor(ctx: CanvasRenderingContext2D, points: readonly TrailPoint[], now: number,
  width: number, height: number, style: TrailStyle, reduced = false, flash = 0,
  palette?: { glow: string; core: string }) {
  const head = points[points.length - 1];
  const { life } = TRAIL_STYLES[style];
  const { glow, core } = palette ?? TRAIL_STYLES[style];
  if (!head || now - head.t >= life || !width || !height) return;
  const scale = Math.min(1.6, Math.max(.8, height / 300));
  const x = head.x * width, y = head.y * height;
  const opacity = Math.max(0, Math.min(1, 1 - (now - head.t - 85) / (life - 85)));
  ctx.save();
  const dot = (px: number, py: number, r: number, color: string, alpha: number) => {
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, r * scale, 0, 2 * Math.PI);
    ctx.fill();
  };
  const halo = (px: number, py: number, r: number, color: string, alpha: number) => {
    const size = scale * r;
    const g = ctx.createRadialGradient(px, py, 0, px, py, size);
    g.addColorStop(0, color);
    g.addColorStop(1, color + "00");
    ctx.fillStyle = g;
    ctx.globalAlpha = alpha;
    ctx.fillRect(px - size, py - size, size * 2, size * 2);
  };
  if (!reduced) {
    // Sample by distance, so 15 fps camera input and 120 Hz pointer input look alike.
    let walked = 0, next = 0;
    const reach = scale * (style === "pearl" ? 73 : 210);
    const step = scale * (style === "pearl" ? 11 : style === "stardust" ? 4 : 2.2);
    for (let i = points.length - 1; i > 0 && walked < reach; i--) {
      const a = points[i], b = points[i - 1];
      if (now - a.t > life) break;
      const dx = (b.x - a.x) * width, dy = (b.y - a.y) * height;
      const len = Math.hypot(dx, dy);
      if (len < .01) continue;
      for (; next < walked + len && next < reach; next += step) {
        const f = (next - walked) / len;
        const age = Math.max(0, (now - (a.t + (b.t - a.t) * f)) / life);
        const k = Math.min(1 - age, 1 - next / reach);
        if (k <= 0) break;
        const px = a.x * width + dx * f, py = a.y * height + dy * f;
        if (style === "comet") {
          halo(px, py, 16 * k + 3, glow, .34 * k);
          dot(px, py, 3.5 * k, core, k * .84);
          dot(px, py, 1.7 * k, "#ffffff", k * k);
        } else if (style === "stardust") {
          halo(px, py, 11 * k + 5, glow, k * .55);
          const seed = Math.floor((a.t + (b.t - a.t) * f) / 9);
          for (let j = 0; j < 3; j++) {
            const n = seed * 3 + j;
            const spread = scale * (1 - k) * 48;
            const u = px + (noise(n) - .5) * spread;
            const v = py + (noise(n + 90) - .5) * spread + 13 * age * age * scale;
            dot(u, v, .55 + 2.1 * noise(n + 133) * Math.sqrt(k), j ? core : glow, Math.sqrt(k));
          }
        } else if (style === "aurora") {
          const offset = Math.sin((1 - k) * 6.4) * 13 * scale * Math.sqrt(k);
          for (const sign of [-1, 1]) {
            const u = px - sign * offset * dy / len, v = py + sign * offset * dx / len;
            const hue = sign === 1 ? (palette?.core ?? "#4fe9ff") : glow;
            halo(u, v, 13 * k + 4, hue, k * .27);
            dot(u, v, 2.5 * k, hue, Math.sqrt(k));
          }
        } else {
          halo(px, py, k * 8, core, k * .42);
          dot(px, py, k * 3.6, core, k * .94);
        }
      }
      walked += len;
    }
  }
  const pulse = reduced ? 0 : flash;
  const radius = (style === "pearl" ? 4 : 5.7) + pulse * 2;
  halo(x, y, radius * 4.4, glow, .82 * opacity);
  dot(x, y, radius + 1, glow, .88 * opacity);
  dot(x, y, radius, core, opacity);
  dot(x, y, radius * .72, "#ffffff", opacity);
  if (style === "pearl" || style === "aurora") {
    ctx.strokeStyle = core;
    ctx.globalAlpha = opacity * .88;
    ctx.lineWidth = 1.2 * scale;
    ctx.beginPath();
    ctx.arc(x, y, (radius + 4) * scale, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.restore();
}
