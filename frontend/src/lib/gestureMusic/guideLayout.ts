import type { RecognitionRegion } from "../camera/recognitionRegion";
import { samplePattern, type BeatPattern, type Point } from "../teaching/patterns";

export const GUIDE_HEIGHT = 300;
export const GUIDE_SIZE = { min: 16, default: 24, max: 38 };

interface CameraGuide {
  /** Requested height as a percentage of the actual video, excluding letterboxing. */
  size: number;
  /** First beat in mirrored video coordinates, relative to the active region. */
  anchor: Point | null;
}

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

export function guideAnchor(point: Point, region: RecognitionRegion): Point {
  return {
    x: region === "full" ? point.x : 2 * point.x - (region === "right" ? 1 : 0),
    y: point.y,
  };
}

/** Only the reference marks move. Input and the live trail stay in camera coordinates. */
export function guideProjection(pattern: BeatPattern, width: number, region: RecognitionRegion, camera?: CameraGuide) {
  const area = region === "full" ? width : width / 2;
  const left = region === "right" ? area : 0;
  if (!camera) {
    const extent = Math.min(area, GUIDE_HEIGHT) * .82;
    return (p: Point) => ({
      x: left + (area - extent) / 2 + p.x * extent,
      y: (GUIDE_HEIGHT - extent) / 2 + (1 - p.y) * extent,
    });
  }

  // Include the curved rebound, which can extend beyond the numbered landings.
  const sampled = samplePattern(pattern, 64);
  const xs = sampled.map(p => p.x), ys = sampled.map(p => p.y);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const yMin = Math.min(...ys), yMax = Math.max(...ys);
  const pad = Math.min(22, area * .22);
  const height = GUIDE_HEIGHT * clamp(camera.size, GUIDE_SIZE.min, GUIDE_SIZE.max) / 100;
  const scale = Math.min(height / (yMax - yMin), (area - 2 * pad) / (xMax - xMin));
  const first = pattern.ictus[0];
  const center = camera.anchor ?? { x: region === "full" ? .55 : .5, y: .82 };
  const x = left + clamp(center.x * area, pad + (first.x - xMin) * scale,
    area - pad - (xMax - first.x) * scale);
  const y = clamp(center.y * GUIDE_HEIGHT, 22 + (yMax - first.y) * scale,
    GUIDE_HEIGHT - 24 - (first.y - yMin) * scale);
  return (p: Point) => ({ x: x + (p.x - first.x) * scale, y: y - (p.y - first.y) * scale });
}
