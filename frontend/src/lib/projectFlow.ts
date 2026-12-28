import { matchesTempo } from "./meter";
import type { Instrument, Project, Take } from "./api";

export const projectSteps = [
  { id: "file", label: "文件", purpose: "新建项目", title: "先定乐曲时长",
    instruction: "取个名字，选短、中或长乐曲。选好生成方式后，点「创建项目」。", action: "新建项目" },
  { id: "formation", label: "构型", purpose: "安排段落与配器", title: "在全曲里安排起伏",
    instruction: "选模板，拖动分界或输入每段结束时间。调好强弱和高潮，再点「应用到生成页」。", action: "去安排段落" },
  { id: "generate", label: "生成", purpose: "制作音轨", title: "让乐器逐一加入",
    instruction: "选中乐器，点「生成」。使用规则作曲时，可一次生成全部声部，或补齐缺少的音轨。", action: "去制作音轨" },
  { id: "browse", label: "浏览", purpose: "试听与调整", title: "听听乐器合在一起的效果",
    instruction: "点「播放全部」听合奏。也可以单独试听，点「编辑」调整某一轨。", action: "去试听" },
  { id: "output", label: "输出", purpose: "现场指挥", title: "让乐队跟着你演奏",
    instruction: "跟着光点落手回弹。单手打拍时，另一只手控制力度。开启「双手打拍」可分别看左右手的判定。", action: "去指挥台" },
] as const;

export type ProjectStep = typeof projectSteps[number]["id"];

export function currentTake(instrument: Instrument | null) {
  if (!instrument?.current_take_id) return null;
  return instrument.takes.find((t) => t.take_id === instrument.current_take_id && t.url) ?? null;
}

export function trackCount(project: Project | null) {
  return project?.instruments.filter(currentTake).length ?? 0;
}

/** 只补当前缺少的声部。沿用配器顺序，新加的乐器排在后面。 */
export function missingScoreParts(project: Project) {
  const missing = new Map(project.instruments.filter(i => !currentTake(i)).map(i => [i.id, i]));
  const ordered = [];
  for (const id of project.generation_order ?? []) {
    const part = missing.get(id);
    if (part) {
      ordered.push(part);
      missing.delete(id);
    }
  }
  return [...ordered, ...missing.values()];
}

export function modelTracks(project: Project) {
  return project.instruments.flatMap(i => {
    const take = currentTake(i);
    return take && matchesTempo(project, take) && ["text2music", "lego", "repaint"].includes(take.task_type_used)
      ? [take] : [];
  });
}

/** 同长度的录音仍可试听。提示用户恢复原音乐设置，或重新生成以听到新版。 */
export function trackChange(project: Project, take: Take | null) {
  if (!take) return null;
  if (take.ensemble_file && matchesTempo(project, take)) return null;
  if (!matchesTempo(project, take) || (take.params.key != null && take.params.key !== project.key)) return "settings";
  if (project.formation?.updated_at && Date.parse(project.formation.updated_at) > Date.parse(take.created_at)) {
    return "formation";
  }
  return null;
}

// 已有项目按实际内容接续。只保存了模板、还没应用配器时仍回到构型。
export function resumeStep(project: Project | null): ProjectStep {
  if (!project) return "file";
  if (project.formation && (!project.formation.revision || project.formation.dirty)) return "formation";
  if (trackCount(project)) return "browse";
  return project.instruments.length ? "generate" : "formation";
}

// 演示始终能看。只有点击操作按钮时才需要检查项目和音轨。
export function stepDestination(step: ProjectStep, project: Project | null): ProjectStep {
  if (!project) return "file";
  if (step !== "file" && project.formation && (!project.formation.revision || project.formation.dirty)) {
    return "formation";
  }
  if (step === "browse" || step === "output") {
    return trackCount(project) ? step : resumeStep(project);
  }
  // 模板未应用，直接去生成会看到一排空的乐器。
  if (step === "generate" && project.formation && !project.instruments.length) return "formation";
  return step;
}
