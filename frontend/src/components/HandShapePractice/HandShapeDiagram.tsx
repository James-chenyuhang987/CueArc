import type { HandPosture } from "../../lib/camera/handPosture";

const fingers: Record<HandPosture, string> = {
  "张掌": "M37 65 31 31 M48 60 46 20 M59 61 61 25 M69 65 76 41 M32 77 17 62",
  "半握": "M37 66 31 46 33 40 M48 61 45 37 49 31 M59 61 61 42 65 37 M69 67 75 52 79 49 M32 77 21 67",
  "握拳": "M33 66Q33 61 38 60H64Q70 60 70 66V75Q70 81 64 82 M42 61V70 M51 61V70 M60 61V70 M30 78Q36 69 49 72L56 76",
};

export function HandShapeDiagram({ posture, className }: { posture: HandPosture; className?: string }) {
  return (
    <svg viewBox="7 10 82 91" className={className} aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
        <path d={posture === "握拳"
          ? "M39 93C38 88 29 86 29 77V65Q29 54 39 54H63Q74 54 74 65V79Q74 86 66 89V93"
          : "M39 93C35 88 30 83 30 75Q30 59 47 59H60Q75 59 73 75C72 82 67 88 66 93"} />
        <path d={fingers[posture]} />
      </g>
    </svg>
  );
}
