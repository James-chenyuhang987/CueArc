import type { SettingsTopic } from "../lib/settingsPages";
import { projectApi } from "../lib/projectApi";
import { releaseWebProject } from "../lib/webProjects";
import { staticSite } from "../lib/site";
import { answerFromGuide } from "../lib/webGuide";
import { create } from "zustand";
import { buildAgentContext } from "../lib/agentContext";
import { sharedAudioEngine } from "../lib/audioEngine";
import { baton } from "../lib/baton/device";
import { normalizeConductMode, type ConductMode } from "../lib/conductMode";
import { readPreference, savePreference } from "../lib/preferences";
import { applyTheme, readTheme, saveTheme, type Theme } from "../lib/theme";
import {
  api,
  ApiError,
  type AgentMessage,
  type HealthInfo,
  type Instrument,
  type InstrumentLibrary,
  type LLMStatus,
  type Project,
} from "../lib/api";

/**
 * 助手报错时给一句**能照着做**的话。
 *
 * 404 值得单独说：它几乎只有一个成因 —— 后端进程是加这个接口之前起的。
 * 原样显示 `{"detail":"Not Found"}` 的话，看到的人完全无从下手。
 */
function agentErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 404) {
      return "找不到助手接口。请重启 CueArc 后端后重试。";
    }
    if (e.status === 502) {
      return `助手调用失败。${e.message}`;
    }
    return e.message;
  }
  // fetch 本身失败（后端没起、端口不通）不会有状态码
  if (e instanceof TypeError) return "连接失败。请确认 CueArc 后端正在运行，再发送一次。";
  return e instanceof Error ? e.message : String(e);
}

export type PageId =
  | "home"
  | "gesture-music"
  | "teach"
  | "teach-advanced"
  | "teach-lesson"
  | "teach-exam"
  | "about-conducting"
  | "file"
  | "formation"
  | "generate"
  | "browse"
  | "output"
  | "live"
  | "concert"
  | "models"
  | "train"
  | "settings";

/**
 * 一级导航包括「指挥教学」「指挥体验」「关于指挥」。
 * `global` 是不属于任何一级的工具页（训练、设置），侧栏固定放在底部。
 */
export type Section = "teach" | "perform" | "about" | "global";

/**
 * 一级归属从 activePage 推导，**不单独存一份 section**。
 * 存两份就得让每一处 setActivePage 都记得同步，而跨页跳转有好几处（打开项目、
 * 应用到生成页、编辑乐器）—— 少一处就是一个"侧栏高亮和内容对不上"的 bug。
 */
export const PAGE_SECTION: Record<PageId, Section> = {
  // 首页归 global，保留上次选中的栏目。
  home: "global",
  "gesture-music": "perform",
  teach: "teach",
  "teach-lesson": "teach",
  "teach-advanced": "teach",
  "teach-exam": "teach",
  "about-conducting": "about",
  file: "perform",
  formation: "perform",
  generate: "perform",
  browse: "perform",
  output: "perform",
  live: "perform",
  concert: "perform",
  models: "global",
  train: "global",
  settings: "global",
};

function readConductMode(): ConductMode {
  const stored = readPreference("conductMode");
  const mode = normalizeConductMode(stored);
  if (stored && stored !== mode) savePreference("conductMode", mode);
  return mode;
}

/**
 * 提问轮次。「清空」把它 +1，在飞的那一轮回来时就知道自己已经不算数了。
 *
 * 放在模块作用域而不是 state 里：它是个纯粹的并发标记，没有任何界面读它，
 * 进了 state 只会让每个订阅者白白多一次重渲染。
 */
let agentEpoch = 0;
let configRequest = 0;

/** 点一级导航时落到哪一页。 */
export const SECTION_HOME: Record<Exclude<Section, "global">, PageId> = {
  teach: "teach",
  perform: "file",
  about: "about-conducting",
};

/**
 * 去过的地方。课程页的返回键要回到**真正的上一页**，而不是写死的课程列表 ——
 * 一节课能从课程列表进，也能从首页的入口卡直接进，还能从侧栏的课程树跳过来。
 * 写死的话，从首页点进一课再返回，会被送到一个自己从没打开过的列表。
 *
 * 记 `lessonId` 是因为「上一页」可能就是另一节课（在树里连着点两课）。
 */
interface NavEntry {
  page: PageId;
  lessonId: string | null;
}

/** 栈深度。够覆盖一次连续浏览，又不至于让「返回」变成走不完的迷宫。 */
const NAV_DEPTH = 20;

function pushNav(stack: NavEntry[], entry: NavEntry): NavEntry[] {
  const top = stack[stack.length - 1];
  // 同一个地方连着进两次不入栈，否则要按两下返回才动一格
  if (top && top.page === entry.page && top.lessonId === entry.lessonId) return stack;
  return [...stack, entry].slice(-NAV_DEPTH);
}

interface AppState {
  activePage: PageId;
  settingsTopic: SettingsTopic;
  /** 仅为本次校准保留停止中的指挥棒练习。离开设置或切换模式时释放。 */
  settingsPractice: PageId | null;
  openSettings: (topic: SettingsTopic, options?: { keepPractice: boolean }) => void;
  setActivePage: (page: PageId) => void;
  /**
   * 侧栏当前展开的一级。跳到训练/设置这种 global 页时**保持不变** —— 从「输出」点
   * 「设置」再看侧栏，保留「创作与指挥」入口，方便回到作品。
   */
  navSection: Exclude<Section, "global">;

  /** 去过的地方，见上方 `NavEntry`。空栈表示没地方可退。 */
  navHistory: NavEntry[];
  /** 退回上一页。栈空时回落到 `fallback`（不给就什么都不做）。 */
  goBack: (fallback?: PageId) => void;

  /** 当前打开的课程（`teach-lesson` 页读它）。 */
  activeLessonId: string | null;
  openLesson: (id: string) => void;

  /**
   * 用什么设备打拍子（见 lib/conductMode.ts）。存 localStorage：这是个装好就不
   * 再动的选择，每次打开软件都要重挑一遍的话，等于没搬进「设置」。
   */
  conductMode: ConductMode;
  setConductMode: (mode: ConductMode) => void;

  /**
   * 深色 / 浅色外观（见 lib/theme.ts）。同样存 localStorage：在明亮的场地
   * 或白色展板前演示时切成浅色，回到工位切回来，不该每次重挑。
   */
  theme: Theme;
  setTheme: (theme: Theme) => void;

  /**
   * 对话式 Agent。
   *
   * 状态放 store 而不是组件里，是因为它有**两个入口**：右侧常驻侧栏，和课程页里
   * 内嵌的那一块。两处必须是同一段对话 —— 各存一份的话，用户会想不起来刚才那句
   * 是在哪儿问的，「清空」也会只清掉一半。
   */
  agentOpen: boolean;
  setAgentOpen: (open: boolean) => void;
  agentMessages: AgentMessage[];
  agentBusy: boolean;
  agentError: string;
  /** 返回是否成功。失败时调用方可以把问题原文放回输入框。 */
  askAgent: (question: string) => Promise<boolean>;
  clearAgent: () => void;
  /** null 使用内置课程。切换模型时保留可见记录，只向当前模型发送切换后的对话。 */
  agentModelRevision: string | null;
  agentProvider: LLMStatus["provider"];
  agentHistoryStart: number;
  refreshAgentConfig: (saved?: LLMStatus) => Promise<void>;

  project: Project | null;
  setProject: (project: Project | null) => void;
  refreshProject: () => Promise<void>;

  selectedInstrumentId: string | null;
  setSelectedInstrumentId: (id: string | null) => void;

  pendingInstruments: Set<string>;
  beginPending: (instrumentId: string) => void;
  endPending: (instrumentId: string) => void;

  instrumentLibrary: InstrumentLibrary | null;
  loadInstrumentLibrary: () => Promise<void>;

  health: HealthInfo | null;
  refreshHealth: (prepare?: "acestep") => Promise<void>;

  loraPath: string;
  setLoraPath: (path: string) => void;
}

// 切页、手动重试和轮询可能同时发生。只接收最后发出的一次检查。
let healthRequest = 0;

export const useAppStore = create<AppState>((set, get) => ({
  // 第一眼看到的是首页而不是「文件」——「文件」假设了你已经知道这软件是干什么的。
  activePage: "home",
  settingsTopic: staticSite ? "theme" : "device",
  settingsPractice: null,
  openSettings: (topic, options) => {
    const s = get();
    if (s.activePage === "settings") { set({ settingsTopic: topic }); return; }
    const keep = options?.keepPractice && s.conductMode === "baton" &&
      ["teach-lesson", "teach-exam", "gesture-music"].includes(s.activePage);
    set({
      settingsTopic: topic,
      settingsPractice: keep ? s.activePage : null,
      activePage: "settings",
      navHistory: pushNav(s.navHistory, { page: s.activePage, lessonId: s.activeLessonId }),
    });
  },
  // 首页是 global 页，不会改 navSection，所以这里的初值决定了侧栏二级默认展开哪一条。
  navSection: "perform",
  navHistory: [],
  goBack: (fallback) => {
    const s = get();
    const prev = s.navHistory[s.navHistory.length - 1];
    if (!prev) {
      if (fallback) s.setActivePage(fallback);
      return;
    }
    const section = PAGE_SECTION[prev.page];
    set({
      activePage: prev.page,
      settingsPractice: null,
      activeLessonId: prev.lessonId,
      navHistory: s.navHistory.slice(0, -1),
      ...(section === "global" ? {} : { navSection: section }),
    });
  },

  setActivePage: (page) => {
    const s = get();
    if (s.activePage === page) return;
    const section = PAGE_SECTION[page];
    set({
      activePage: page,
      settingsPractice: null,
      navHistory: pushNav(s.navHistory, { page: s.activePage, lessonId: s.activeLessonId }),
      ...(section === "global" ? {} : { navSection: section }),
    });
  },

  activeLessonId: null,
  openLesson: (id) =>
    set((s) => {
      // 和 setActivePage 同一个守卫：已经在这一课上就什么都不做。
      // 少了它，点侧栏里那条已经高亮的课会往历史栈里压一条**指向自己**的记录
      // （pushNav 只跟栈顶去重，不知道新条目和目的地是同一个），
      // 于是「返回」第一次原地不动，得按第二次才真的离开。
      if (s.activePage === "teach-lesson" && s.activeLessonId === id) return {};
      return {
        activeLessonId: id,
        activePage: "teach-lesson",
        settingsPractice: null,
        navSection: "teach",
        navHistory: pushNav(s.navHistory, { page: s.activePage, lessonId: s.activeLessonId }),
      };
    }),

  conductMode: readConductMode(),
  setConductMode: (mode) => {
    if (mode === get().conductMode) return;
    if (mode === "camera") baton.disconnect();
    savePreference("conductMode", mode);
    set({ conductMode: mode, settingsPractice: null });
  },

  theme: readTheme(),
  setTheme: (theme) => {
    applyTheme(theme); // 先落到 DOM，再进 store：切换是即时的，不等重渲染
    saveTheme(theme);
    set({ theme });
  },

  // 折叠状态是个长期偏好，记在 localStorage，别每次刷新都弹回来
  agentOpen: readPreference("agent.open") === "1",
  setAgentOpen: (open) => {
    savePreference("agent.open", open ? "1" : "0");
    set({ agentOpen: open });
  },
  agentMessages: [],
  agentBusy: false,
  agentError: "",
  agentModelRevision: null,
  agentProvider: "builtin",
  agentHistoryStart: 0,
  refreshAgentConfig: async (saved) => {
    if (staticSite) return;
    const request = ++configRequest;
    const status = saved ?? await api.llmConfig().catch(() => null);
    const revision = status?.ready ? status.revision : null;
    const s = get();
    if (request !== configRequest || revision === s.agentModelRevision) return;
    agentEpoch++;
    const history = s.agentBusy ? s.agentMessages.slice(0, -1) : s.agentMessages;
    set({
      agentModelRevision: revision, agentHistoryStart: history.length, agentMessages: history,
      agentProvider: status?.ready ? status.provider : "builtin",
      agentBusy: false, agentError: saved ? "" : s.agentError,
    });
  },
  askAgent: async (question) => {
    const q = question.trim();
    const s = get();
    if (!q || s.agentBusy) return false;

    const next: AgentMessage[] = [...s.agentMessages, { role: "user", content: q }];
    // 这一轮提问的编号。回复回来时若已经不是当前这一轮（中途点了「清空」），
    // 就什么都别写 —— 下面两个分支都是**整体覆盖** agentMessages 的，
    // 不拦住的话被清掉的历史会原样复活，而用户根本不知道自己点的清空被撤销了。
    const epoch = agentEpoch;
    set({ agentMessages: next, agentBusy: true, agentError: "" });
    try {
      // 上下文在这里现算：用户可能问到一半切了页，要以**发问那一刻**的位置为准
      const reply = s.agentModelRevision === null
        ? answerFromGuide(q, s.activePage === "teach-lesson" ? s.activeLessonId : null, staticSite, s.conductMode)
        : (await api.agentChat(next.slice(s.agentHistoryStart),
            buildAgentContext(s.activePage, s.project, s.activeLessonId, s.conductMode), s.agentModelRevision)).reply;
      // 一个字段都不能碰：这时可能已经有新的一轮在飞，连 agentBusy 都是它的
      if (epoch !== agentEpoch) return false;
      set({ agentMessages: [...next, { role: "assistant", content: reply }], agentBusy: false });
      return true;
    } catch (e) {
      if (epoch !== agentEpoch) return false;
      // 失败就把这一轮整个撤回，别在对话里留一句没人回答的话
      set({
        agentMessages: s.agentMessages,
        agentBusy: false,
        agentError: agentErrorMessage(e),
      });
      if (e instanceof ApiError && e.status === 409) void get().refreshAgentConfig();
      return false;
    }
  },
  clearAgent: () => {
    // 作废在飞的那一轮，并且**自己把 agentBusy 落下来** —— 那一轮回来时会
    // 直接 return，不再有人负责关掉「正在想…」。
    agentEpoch++;
    set({ agentMessages: [], agentHistoryStart: 0, agentError: "", agentBusy: false });
  },

  project: null,
  setProject: (project) => {
    // 换项目时把上一个项目的音频从引擎里卸掉。只在 project_id 真的变了时做 ——
    // 同一个项目内每生成一条 take 都会走这里，那时声部表本来就该原样留着。
    // 不卸的代价见 `AudioEngine.keepOnly`：上一首的声部会跟着这一首一起响。
    const previous = get().project;
    if (previous?.project_id !== project?.project_id) {
      if (staticSite && previous) releaseWebProject(previous.project_id);
      sharedAudioEngine.stop();
      sharedAudioEngine.keepOnly(project?.instruments.map((i) => i.id) ?? []);
    }
    const selected = findInstrument(project, get().selectedInstrumentId);
    set({ project, selectedInstrumentId: selected?.id ?? project?.instruments[0]?.id ?? null });
  },
  refreshProject: async () => {
    const current = get().project;
    if (!current) return;
    const fresh = await projectApi.getProject(current.project_id);
    if (get().project?.project_id === current.project_id) get().setProject(fresh);
    else if (staticSite) releaseWebProject(current.project_id);
  },

  selectedInstrumentId: null,
  setSelectedInstrumentId: (id) => set({ selectedInstrumentId: id }),

  pendingInstruments: new Set<string>(),
  beginPending: (id) =>
    set((s) => {
      const next = new Set(s.pendingInstruments);
      next.add(id);
      return { pendingInstruments: next };
    }),
  endPending: (id) =>
    set((s) => {
      const next = new Set(s.pendingInstruments);
      next.delete(id);
      return { pendingInstruments: next };
    }),

  instrumentLibrary: null,
  loadInstrumentLibrary: async () => {
    if (get().instrumentLibrary) return;
    const lib = await projectApi.instrumentLibrary();
    set({ instrumentLibrary: lib });
  },

  health: null,
  refreshHealth: async (prepare) => {
    if (staticSite) return;
    const request = ++healthRequest;
    try {
      const health = await (prepare === "acestep" ? api.prepareAceStep() : api.health());
      if (request === healthRequest) set({ health });
    } catch {
      if (request === healthRequest) set({ health: null });
    }
  },

  loraPath: "none",
  setLoraPath: (path) => set({ loraPath: path }),
}));

export function findInstrument(project: Project | null, instrumentId: string | null): Instrument | null {
  if (!project || !instrumentId) return null;
  return project.instruments.find((i) => i.id === instrumentId) ?? null;
}
