/** GitHub Pages 的本机项目库。只向静态站请求公共模板，项目与 WAV 留在当前浏览器。 */
import type { FormationTemplate, Instrument, InstrumentLibrary, MusicFormation, Project, Take } from "./api";
import { totalDuration } from "./duration";
import { assetUrl } from "./site";
import {
  alignTakes, type StoredProject, changeWebSettings, commitWebArrangement, matchesWebTake, saveWebDraft, syncWebInstruments, webRenderPlan, webTemplate,
} from "./webArrangement";

type Create = Pick<Project, "key" | "style_description" | "bpm" | "time_signature">
  & { total_duration: number } & Partial<Pick<Project, "name" | "generation_mode" | "duration_mode"
    | "meter_changes" | "tempo_locked" | "segment_duration">>;
type Catalog = {
  instruments: InstrumentLibrary;
  templates: FormationTemplate[];
  presets: Record<string, MusicFormation>;
};
let presets: Promise<Catalog> | undefined;

function catalog() {
  return presets ??= fetch(assetUrl("templates.json"), { cache: "no-cache" }).then(async response => {
    if (!response.ok) throw new Error();
    const data: Catalog = await response.json();
    if (!data.instruments?.library || !data.templates?.length || !data.presets) throw new Error();
    return data;
  }).catch(() => {
    presets = undefined;
    throw new Error("无法加载配器模板和乐器，请检查网络再试。");
  });
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const unavailable = "浏览器存储不可用。请允许此站点保存数据，或使用普通窗口重试。";

// 项目索引和音频必须在同一个事务里提交。若超出配额，旧版本也仍然能打开。
// 事务内只等待 IndexedDB 请求，远程资源及渲染均在开启事务前完成。
async function transaction<T>(mode: IDBTransactionMode,
  run: (projects: IDBObjectStore, tracks: IDBObjectStore) => Promise<T>,
): Promise<T> {
  let db: IDBDatabase;
  try {
    const open = indexedDB.open("cuearc-projects", 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("projects", { keyPath: "project_id" });
      open.result.createObjectStore("tracks");
    };
    db = await result(open);
  } catch {
    throw new Error(unavailable);
  }
  try {
    const tx = db.transaction(["projects", "tracks"], mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error(unavailable));
    });
    try {
      const [value] = await Promise.all([run(tx.objectStore("projects"), tx.objectStore("tracks")), done]);
      return value;
    } catch (error) {
      try { tx.abort(); } catch { /* 已自动回滚 */ }
      if (error instanceof DOMException) {
        throw new Error(error.name === "QuotaExceededError"
          ? "浏览器可用空间不足。请先释放空间，再生成音轨。" : unavailable);
      }
      throw error;
    }
  } finally {
    db.close();
  }
}

async function read(store: IDBObjectStore, id: string): Promise<StoredProject> {
  const project = await result(store.get(id));
  if (!project) throw new Error("找不到此项目，请回到「文件」重新选择。");
  return project;
}

function edit<T>(id: string, apply: (p: StoredProject, tracks: IDBObjectStore) => T) {
  return transaction("readwrite", async (projects, tracks) => {
    const p = await read(projects, id);
    const value = apply(p, tracks);
    await result(projects.put(p));
    return value;
  });
}

// URL 只在当前文档里有效，不写入数据库。保留不变的 URL，防止保存另一轨时打断正在试听的声部。
const urls = new Map<string, Map<string, string>>();

export function releaseWebProject(id: string) {
  urls.get(id)?.forEach(url => URL.revokeObjectURL(url));
  urls.delete(id);
}

async function getProject(id: string): Promise<Project> {
  const { p, audio } = await transaction("readonly", async (projects, tracks) => {
    const p = await read(projects, id);
    const current = p.instruments.flatMap(i => i.takes.filter(t => t.take_id === i.current_take_id));
    const audio = await Promise.all(current.map(async take => ({
      take, blob: await result<Blob | undefined>(tracks.get(take.take_id)),
    })));
    return { p, audio };
  });
  const previous = urls.get(id);
  const active = new Map<string, string>();
  for (const { take, blob } of audio) {
    if (!blob) continue;
    take.url = previous?.get(take.take_id) ?? URL.createObjectURL(blob);
    active.set(take.take_id, take.url);
  }
  previous?.forEach((url, key) => { if (!active.has(key)) URL.revokeObjectURL(url); });
  if (active.size) urls.set(id, active);
  else urls.delete(id);
  delete p.archive;
  return p;
}

export async function deleteWebProject(id: string): Promise<void> {
  await transaction("readwrite", async (projects, tracks) => {
    const p = await read(projects, id);
    for (const item of [...p.instruments, ...p.archive ?? []]) {
      for (const take of item.takes) tracks.delete(take.take_id);
    }
    await result(projects.delete(id));
  });
  releaseWebProject(id);
}

export async function saveWebTrack(id: string, instrumentId: string, wav: Blob, source?: Project): Promise<Project> {
  if (!wav.size) throw new Error("音轨为空，请重试。");
  await edit(id, (p, tracks) => {
    const item = p.instruments.find(i => i.id === instrumentId);
    if (!item) throw new Error("乐器已移除，请重新选择。");
    const original = source?.instruments.find(i => i.id === instrumentId);
    if (source && (!original || webRenderPlan(p, item) !== webRenderPlan(source, original))) {
      throw new Error("生成期间已更改乐曲，请按新设置重新生成。");
    }
    const take: Take = {
      take_id: crypto.randomUUID(), audio_file: item.library_key + ".wav", url: "",
      task_type_used: "score", created_at: new Date().toISOString(),
      params: {
        duration: totalDuration(p), key: p.key, bpm: p.bpm,
        time_signature: p.time_signature, meter_changes: p.meter_changes ?? [],
      },
    };
    // 同一份乐谱反复渲染只保留最新录音，切回其他时长或拍号仍能恢复各自的版本。
    item.takes = item.takes.filter(old => {
      if (!matchesWebTake(p, old)) return true;
      tracks.delete(old.take_id);
      return false;
    });
    tracks.add(wav, take.take_id);
    item.current_take_id = take.take_id;
    item.takes.push(take);
  });
  return getProject(id);
}

export const webProjects = {
  async listProjects(): Promise<{ projects: Project[] }> {
    // 文件页只展示摘要，点击打开时再取当前版本的音频，避免预加载整个曲库。
    const projects: StoredProject[] = await transaction("readonly", store => result(store.getAll()));
    projects.forEach(p => { delete p.archive; });
    projects.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { projects };
  },

  async createProject(body: Create): Promise<Project> {
    const id = crypto.randomUUID();
    const p: Project = {
      ...body, project_id: id, name: body.name?.trim() || "未命名乐曲 " + id.slice(0, 6),
      created_at: new Date().toISOString(), generation_mode: "score", instruments: [],
      segment_duration: body.total_duration, tempo_locked: !!body.tempo_locked,
    };
    changeWebSettings(p, {});
    p.meter_edited = !!p.meter_changes?.length || p.time_signature !== "4/4";
    await transaction("readwrite", projects => result(projects.add(p)));
    return p;
  },

  getProject,
  async updateProject(id: string, patch: Parameters<typeof changeWebSettings>[1]): Promise<Project> {
    await edit(id, p => changeWebSettings(p, patch));
    return getProject(id);
  },

  instrumentLibrary: async () => (await catalog()).instruments,
  formationTemplates: async () => ({ templates: (await catalog()).templates }),

  async applyFormationTemplate(id: string, templateId: string) {
    const preset = (await catalog()).presets[templateId];
    if (!preset) throw new Error("请重新选择配器模板。");
    return edit(id, p => p.formation = webTemplate(p, preset));
  },

  async saveFormation(id: string, draft: MusicFormation) {
    return edit(id, p => p.formation = saveWebDraft(p, draft));
  },

  async applyFormation(id: string) {
    const changes = await edit(id, commitWebArrangement);
    return { ...changes, project: await getProject(id) };
  },

  async addInstrument(id: string, body: { library_key: string; display_name?: string }): Promise<Instrument> {
    const spec = (await catalog()).instruments.library[body.library_key];
    if (!spec) throw new Error("请选择乐器库内的乐器。");
    return edit(id, p => {
      const previous = p.archive?.find(i => i.library_key === body.library_key);
      if (previous) p.archive = p.archive?.filter(i => i !== previous);
      const row = {
        id: previous?.id ?? crypto.randomUUID(), library_key: body.library_key, display_name: body.display_name || spec.display_name,
        role: spec.role, family: spec.family ?? body.library_key, tier: "core" as const,
        participation: p.formation?.sections.map(() => 1) ?? [],
      };
      const instrument: Instrument = { ...row, takes: previous?.takes ?? [], current_take_id: null };
      p.instruments.push(instrument);
      alignTakes(p);
      (p.generation_order ??= []).push(row.id);
      if (p.formation) {
        p.formation.instruments.push({ ...row, prominence: 1, instrument_prompt: spec.prompt });
        syncWebInstruments(p.formation);
      }
      return instrument;
    });
  },

  async removeInstrument(id: string, instrumentId: string) {
    const removed = await edit(id, (p, tracks) => {
      const item = p.instruments.find(i => i.id === instrumentId);
      if (!item) throw new Error("乐器已移除。");
      p.instruments = p.instruments.filter(i => i !== item);
      p.generation_order = p.generation_order?.filter(key => key !== instrumentId);
      if (p.formation) {
        p.formation.instruments = p.formation.instruments.filter(i => i.id !== instrumentId);
        syncWebInstruments(p.formation);
      }
      for (const take of item.takes) tracks.delete(take.take_id);
      return item.takes;
    });
    for (const take of removed) {
      const url = urls.get(id)?.get(take.take_id);
      if (url) URL.revokeObjectURL(url);
      urls.get(id)?.delete(take.take_id);
    }
    return { ok: true };
  },
};
