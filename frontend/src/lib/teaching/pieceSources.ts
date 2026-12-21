import type { Lesson } from "./curriculum";
import type { ExamPiece } from "./exam";
import type { Meter } from "./patterns";
import { buildSpec } from "./piece";
import type { PieceSource } from "./usePracticePiece";

/** 构建网页曲库和实际进入课程时，使用相同的拍号、速度与配器。 */
export function lessonSource(lesson: Lesson, meter: Meter): PieceSource | null {
  if (!["patterns", "two-beat", "three-beat", "upbeat-start"].includes(lesson.id)) return null;
  return { kind: "spec", spec: buildSpec(lesson.music, { meter, bpm: lesson.bpm, id: lesson.id }) };
}

export function examSource(exam: ExamPiece): PieceSource {
  return exam.source.kind === "spec"
    ? { kind: "spec", spec: buildSpec(exam.source.music, exam) }
    : { kind: "repertoire", id: exam.source.id };
}

export function pieceFile(source: PieceSource) {
  return source.kind === "spec" ? "practice-" + source.spec.seed : source.id;
}
