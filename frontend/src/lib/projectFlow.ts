import type { Instrument, Project } from "./api";

export const projectSteps = [
  { id: "file", label: "文件", purpose: "新建项目", title: "给乐曲起个名字",
    instruction: "设定时长，选「分轨生成」或「写谱演奏」，再点「创建项目」。", action: "新建项目" },
  { id: "formation", label: "构型", purpose: "安排段落与配器", title: "选出乐队的声音",
    instruction: "选一套配器模板，拖动柱子调整各段强弱，再点「应用到生成页」。", action: "去选配器" },
  { id: "generate", label: "生成", purpose: "制作音轨", title: "让乐器逐一加入",
    instruction: "选中一件乐器，点「生成」。想听合奏，就换一件乐器继续生成。", action: "去制作音轨" },
  { id: "browse", label: "浏览", purpose: "试听与调整", title: "听听乐器合在一起的效果",
    instruction: "点「播放全部」听合奏。也可以单独试听，点「编辑」调整某一轨。", action: "去试听" },
  { id: "output", label: "输出", purpose: "现场指挥", title: "让乐队跟着你演奏",
    instruction: "点「开始指挥」并允许使用摄像头。落手再回弹打出一拍，另一只手抬高渐强。", action: "去指挥台" },
] as const;

export type ProjectStep = typeof projectSteps[number]["id"];

export function currentTake(instrument: Instrument | null) {
  if (!instrument?.current_take_id) return null;
  return instrument.takes.find((t) => t.take_id === instrument.current_take_id && t.url) ?? null;
}

export function trackCount(project: Project | null) {
  return project?.instruments.filter(currentTake).length ?? 0;
}

// 已有项目按实际内容接续。只保存了模板、还没应用配器时仍回到构型。
export function resumeStep(project: Project | null): ProjectStep {
  if (!project) return "file";
  if (trackCount(project)) return "browse";
  return project.instruments.length ? "generate" : "formation";
}

// 演示始终能看。只有点击操作按钮时才需要检查项目和音轨。
export function stepDestination(step: ProjectStep, project: Project | null): ProjectStep {
  if (!project) return "file";
  if (step === "browse" || step === "output") {
    return trackCount(project) ? step : resumeStep(project);
  }
  // 模板未应用，直接去生成会看到一排空的乐器。
  if (step === "generate" && project.formation && !project.instruments.length) return "formation";
  return step;
}
