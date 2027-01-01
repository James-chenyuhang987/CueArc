import type { ConductMode } from "./conductMode";
import { batonLesson } from "./baton/curriculum";
/**
 * 给 Agent 攒上下文。
 *
 * 原则是**只传摘要，不传全量**。整个 project JSON 塞进去很贵（一个十几轨的项目
 * 光 take 历史就上千行），而 Agent 需要知道的只是「有哪些乐器、生成了没有、
 * 现在在哪一页」。用户真要问细节，那时再说。
 *
 * 课程也一样：`standard` 那一栏是每课的教学价值所在，必须传；`points`/`pitfalls`
 * 加起来太长，只在用户正停在某一课时才带上那一课的完整内容。
 */

import type { AgentContext } from "./api";
import { currentTake, projectSteps } from "./projectFlow";
import { totalDuration } from "./formation";
import { findLesson, LESSONS } from "./teaching/curriculum";
import { ADVANCED_LESSONS, studySignature } from "./teaching/advanced";
import type { PageId } from "../state/store";
import type { Project } from "./api";

const PAGE_NAMES: Record<PageId, string> = {
  // 停在首页多半是刚打开软件，问的会是「这东西能干什么」而不是某个具体操作
  home: "首页（还没进入任何一条路径）",
  teach: "指挥教学 / 课程列表",
  "teach-lesson": "指挥教学 / 课程详情",
  "teach-advanced": "指挥教学 / 进阶教学",
  "teach-exam": "指挥教学 / 考试",
  "about-conducting": "关于指挥 / 常见问答",
  file: "指挥体验 / 创作与指挥 / 文件",
  formation: "指挥体验 / 创作与指挥 / 构型",
  generate: "指挥体验 / 创作与指挥 / 生成",
  browse: "指挥体验 / 创作与指挥 / 浏览",
  output: "指挥体验 / 创作与指挥 / 输出（指挥）",
  "gesture-music": "指挥体验 / 手势作曲（拍型练习、乐团排练、曲目挑战）",
  live: "指挥体验 / 现场指挥（古巴舞曲，右手换拍、左手渐强）",
  concert: "指挥体验 / 现场指挥（八小节圆舞曲）",
  models: "模型下载",
  train: "训练",
  settings: "设置",
};

function curriculumDigest(activeLessonId: string | null, advanced: boolean, stick: boolean) {
  const found = findLesson(activeLessonId);
  const active = stick && found ? batonLesson(found) : found;
  const base = advanced || active?.study ? ADVANCED_LESSONS : LESSONS;
  const digest = (stick ? base.map(batonLesson) : base).map((l) => ({
    单元: l.unit,
    课程: l.title,
    目标: l.goal,
    标准依据: l.standard,
    拍号: l.study ? studySignature(l.study) : l.meters.length ? l.meters.map((m) => `${m}/4`).join("/") : "无",
  }));
  if (!active) return { 课程列表: digest };
  return {
    课程列表: digest,
    // 用户正在看的这一课给全量 —— 他多半就是在问眼前这一课
    当前课程: {
      标题: active.title,
      目标: active.goal,
      标准依据: active.standard,
      要点: active.points,
      常见错误: active.pitfalls,
    },
  };
}

function projectDigest(project: Project | null) {
  if (!project) return "还没有打开任何项目";
  return {
    名称: project.name,
    总时长秒: totalDuration(project),
    调性: project.key,
    拍号: project.time_signature,
    BPM: project.bpm,
    有构型: !!project.formation,
    乐器: project.instruments.map((i) => ({
      名称: i.display_name,
      声部: i.role,
      已生成: !!currentTake(i),
      take数: i.takes.length,
    })),
  };
}

export function buildAgentContext(
  page: PageId,
  project: Project | null,
  activeLessonId: string | null,
  mode: ConductMode = "camera",
): AgentContext {
  const stick = mode === "baton";
  return {
    curriculum: curriculumDigest(page === "teach-lesson" ? activeLessonId : null, page === "teach-advanced", stick),
    state: {
      当前页面: stick && page === "live" ? "古巴舞曲 · 右手换拍和渐强" : stick && page === "gesture-music" ? "指挥关卡" : PAGE_NAMES[page],
      指挥方式: stick ? "右手指挥棒模式。在系统蓝牙配对右手柄，在设置中连接并校准，靠右腕转角和角速度控制强弱。仅用右手，不启用摄像头。" : "左右手模式，摄像头识别双手。",
      创作入口: "首页或指挥体验侧栏的金色「创作与指挥」按钮，可点选步骤或连播演示",
      创作流程: projectSteps.map((step) => step.label + " · " + step.purpose),
      项目: projectDigest(project),
    },
  };
}
