/** 设备决定整个练习流程，包括教学、考试、关卡和舞台。 */
export type ConductMode = "camera" | "baton";
export const CONDUCT_MODES: { id: ConductMode; label: string; hint: string }[] = [
  { id: "camera", label: "左右手模式", hint: "用摄像头识别双手。右手打拍，左手控制表情。" },
  { id: "baton", label: "右手指挥棒模式", hint: "右手柄装入指挥棒，靠挥棒打拍和控制力度。无需摄像头。" },
];

export const DEFAULT_CONDUCT_MODE: ConductMode = "camera";
export function normalizeConductMode(value: string | null): ConductMode {
  return value === "baton" ? value : DEFAULT_CONDUCT_MODE;
}
