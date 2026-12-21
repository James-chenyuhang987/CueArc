import { LESSONS } from "../../frontend/src/lib/teaching/curriculum";
import { concertSpec, webPerformance } from "../../frontend/src/lib/webPerformance";
import { EXAM_PIECES } from "../../frontend/src/lib/teaching/exam";
import { examSource, lessonSource, pieceFile } from "../../frontend/src/lib/teaching/pieceSources";

const pieces = [
  ...LESSONS.flatMap(lesson => lesson.meters.map(meter => lessonSource(lesson, meter))),
  ...EXAM_PIECES.map(examSource),
].filter(piece => piece != null);
const catalog = Object.fromEntries(pieces.map(piece => [pieceFile(piece), piece]));
if (Object.keys(catalog).length !== pieces.length) throw new Error("练习曲文件名重复");
console.log(JSON.stringify({ catalog, concertSpec, webPerformance }));
