/** The thumb approaches the index finger as the four fingers bend towards the palm. */
export function HandShapeDiagram({ curl, left, tilt }: { curl: number; left: boolean; tilt: number }) {
  const c = Math.max(0, Math.min(1, curl));
  const pinch = Math.min(1, c / .65);
  const tx = 11 + 22 * pinch, ty = 60 - 16 * pinch + Math.max(0, c - .65) * 20;
  const index = 29 + 11 * c, middle = 52 + 3 * c, ring = 75 - 5 * c, little = 96 - 13 * c;
  const iy = 20 + 29 * c, my = 11 + 27 * c, ry = 18 + 26 * c, ly = 34 + 20 * c;
  return (
    <svg viewBox="0 0 116 128" aria-hidden="true">
      <g transform={left ? "translate(116 0) scale(-1 1)" : undefined}>
        <g transform={`rotate(${tilt} 58 105)`} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
          <path d={`M42 117 L41 104 Q34 99 29 86 Q24 76 31 63
            L${index - 6} ${iy + 7} Q${index - 6} ${iy} ${index} ${iy}
            Q${index + 5} ${iy} ${index + 6} ${iy + 7} L45 55
            L${middle - 6.5} ${my + 7} Q${middle - 6.5} ${my} ${middle} ${my}
            Q${middle + 6} ${my} ${middle + 6.5} ${my + 7} L60 54
            L${ring - 6} ${ry + 7} Q${ring - 6} ${ry} ${ring} ${ry}
            Q${ring + 6} ${ry} ${ring + 6} ${ry + 7} L75 60
            L${little - 5} ${ly + 6} Q${little - 4} ${ly} ${little} ${ly}
            Q${little + 6} ${ly} ${little + 5} ${ly + 7} L89 73
            Q88 94 76 104 L76 117`} strokeWidth="2.6" fill="currentColor" fillOpacity=".07" />
          <path d={`M40 103 Q28 94 23 81 L${tx - 5} ${ty + 8}
            C${tx - 10} ${ty - 1} ${tx + 1} ${ty - 7} ${tx + 6} ${ty + 3}
            Q${tx + 8} ${ty + 10} 39 70 Q50 76 50 90`}
            strokeWidth="2.6" fill="var(--surface)" />
          <g strokeWidth="1.9" opacity=".72">
            <path d="M43 69 Q56 61 77 70 M50 104 Q58 107 68 104" />
            <path d={`M${index - 2} ${iy + 11} l5 -1 M${middle - 3} ${my + 12} h6
              M${ring - 3} ${ry + 11} l5 1 M${little - 3} ${ly + 10} l4 1`} />
          </g>
          <g fill="currentColor" stroke="none">
            <circle cx={index} cy={iy + 3.5} r="2.6" opacity={pinch} />
            <circle cx={tx} cy={ty + 4} r="2.6" opacity={pinch} />
            <circle cx="58" cy="107" r="3.6" />
          </g>
        </g>
      </g>
    </svg>
  );
}
