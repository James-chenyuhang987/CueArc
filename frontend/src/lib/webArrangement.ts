import type { Instrument, MusicFormation, Project, Take } from "./api";
import { totalDuration } from "./duration";
import { sectionsSpan } from "./formation";
import { matchesTempo, meterPlan, normalizeMeter } from "./meter";
import { roleNames } from "./musicLabels";

// 切换模板后未用到的录音仍保存在同一项目，不能混入当前合奏或 MIDI。
export type StoredProject = Project & { archive?: Instrument[] };

type Settings = Partial<Pick<Project, "style_description" | "key" | "bpm" | "time_signature" | "meter_changes"
  | "total_duration" | "segment_duration" | "name" | "duration_mode" | "tempo_locked">>;

function alignMeter(source: Pick<Project, "time_signature" | "meter_changes">, seconds: number, scale = 1) {
  source.time_signature = normalizeMeter(source.time_signature);
  const changes = source.meter_changes?.map(c => ({ ...c, at: Number((c.at * scale).toFixed(8)) }));
  source.meter_changes = meterPlan(source.time_signature, changes, seconds).slice(1);
}

// 与 backend/project.py 按累计比例移动段落分界，不能反复按显示精度取整。
function resizeFormation(f: MusicFormation, seconds: number) {
  const total = sectionsSpan(f.sections);
  if (!total || !f.sections.every(s => s.duration > 0)) throw new Error("请重新选择配器模板。");
  alignMeter(f.global, seconds, seconds / f.global.total_duration);
  f.global.total_duration = seconds;
  if (Math.abs(total - seconds) < 1e-8) return;
  const min = Math.min(.1, seconds / f.sections.length);
  let elapsed = 0, cursor = 0;
  f.sections.forEach((s, i) => {
    elapsed += s.duration;
    const remaining = f.sections.length - i - 1;
    const end = remaining
      ? Math.min(seconds - min * remaining, Math.max(cursor + min, elapsed * seconds / total))
      : seconds;
    s.duration = Number((end - cursor).toFixed(10));
    cursor = end;
  });
}

export function matchesWebTake(project: Project, take: Take) {
  return take.params.duration === totalDuration(project) && matchesTempo(project, take) && take.params.key === project.key;
}

export function alignTakes(p: Project) {
  for (const item of p.instruments) {
    const recordings = item.takes.filter(t => t.params.duration === totalDuration(p)).reverse();
    // 同长度的旧节拍可单独试听。异调音轨不能和新调性混播。
    const take = recordings.find(t => matchesWebTake(p, t))
      ?? recordings.find(t => t.params.key === p.key && !matchesTempo(p, t));
    item.current_take_id = take?.take_id ?? null;
  }
}

// 所有修改只作用于 IndexedDB 读出的私有副本，提交前不更改 React 正在显示的项目。
export function changeWebSettings(p: Project, patch: Settings) {
  const previous = totalDuration(p);
  const preset = patch.duration_mode && patch.duration_mode !== p.duration_mode
    ? { short: 16, medium: 48, long: 120 }[patch.duration_mode] : undefined;
  const seconds = patch.total_duration ?? patch.segment_duration ?? preset ?? previous;
  if (!(seconds >= 4 && seconds <= 600)) throw new Error("请选择 4 到 600 秒的时长。");
  Object.assign(p, patch);
  if (!Number.isInteger(p.bpm) || p.bpm < 20 || p.bpm > 300) throw new Error("请填写 20 到 300 之间的整数 BPM。");
  p.total_duration = p.segment_duration = seconds;
  p.duration_mode = seconds >= 100 ? "long" : seconds >= 32 ? "medium" : "short";
  if (patch.time_signature != null || patch.meter_changes != null) p.meter_edited = true;
  // 同时传入的换拍时间已经是新时长下的秒数。
  alignMeter(p, seconds, patch.meter_changes != null ? 1 : seconds / previous);
  const f = p.formation;
  if (f) {
    resizeFormation(f, seconds);
    if (f.revision && !f.dirty) {
      Object.assign(f.global, {
        key: p.key, bpm: p.bpm, time_signature: p.time_signature,
        meter_changes: p.meter_changes, meter_edited: p.meter_edited, style_description: p.style_description,
      });
    }
  }
  alignTakes(p);
}

export function webTemplate(p: Project, preset: MusicFormation) {
  const f = structuredClone(preset);
  const source = p.formation?.global ?? p;
  if (p.tempo_locked) f.global.bpm = p.bpm;
  resizeFormation(f, totalDuration(p));
  // 模板来自静态目录，手动设置的拍号和换拍表来自项目或未应用的草稿。
  if (source.meter_edited || source.meter_changes?.length) {
    f.global.time_signature = source.time_signature;
    f.global.meter_changes = source.meter_changes ?? [];
    f.global.meter_edited = true;
  }
  for (const item of [...f.sections, ...f.instruments]) item.id = crypto.randomUUID();
  f.updated_at = new Date().toISOString();
  return f;
}

export function saveWebDraft(p: Project, draft: MusicFormation) {
  const f = structuredClone(draft);
  const prior = p.formation?.global ?? p;
  resizeFormation(f, totalDuration(p));
  if (prior.time_signature !== f.global.time_signature
    || JSON.stringify(prior.meter_changes ?? []) !== JSON.stringify(f.global.meter_changes ?? [])) {
    f.global.meter_edited = true;
  }
  f.dirty = true;
  f.created_by = "manual";
  f.updated_at = new Date().toISOString();
  return f;
}

export function syncWebInstruments(f: MusicFormation) {
  const missing = Object.entries(roleNames).filter(([role]) => !f.instruments.some(i => i.role === role));
  f.warnings = f.warnings.filter(w => w.code !== "role_coverage_incomplete");
  if (missing.length) f.warnings.push({
    code: "role_coverage_incomplete",
    message: "本编配未设置" + missing.map(([, name]) => name).join("、") + "声部，指挥时将只听到已有声部。",
  });
}

export function commitWebArrangement(p: StoredProject) {
  const f = p.formation;
  if (!f) throw new Error("请先选择配器模板。");
  const g = f.global;
  if (p.tempo_locked) g.bpm = p.bpm;
  Object.assign(p, {
    key: g.key, bpm: g.bpm, time_signature: g.time_signature, meter_changes: g.meter_changes,
    meter_edited: g.meter_edited, style_description: g.style_description,
  });
  const unused = new Set([...p.instruments, ...p.archive ?? []]);
  let created = 0;
  const active = f.instruments.map(part => {
    // 同一模板内的重复乐器按 id 匹配，换回早先的模板也可从已存声部找回录音。
    let instrument = [...unused].find(i => i.id === part.id)
      ?? [...unused].find(i => i.library_key === part.library_key);
    if (!instrument) {
      instrument = {
        id: part.id, library_key: part.library_key, display_name: part.display_name,
        family: part.family ?? part.library_key, role: part.role, takes: [], current_take_id: null,
      };
      created++;
    }
    unused.delete(instrument);
    instrument.role = part.role;
    instrument.participation = part.participation;
    instrument.tier = part.tier;
    part.id = instrument.id;
    return instrument;
  });
  const unmatched = p.instruments.filter(i => unused.has(i) && i.takes.length);
  p.archive = [...unused].filter(i => i.takes.length);
  p.instruments = active;
  p.generation_order = active.map(i => i.id);
  f.dirty = false;
  f.revision++;
  alignTakes(p);
  return { created, unmatched: unmatched.map(({ id, display_name }) => ({ id, display_name })) };
}

/** 同一轨在另一窗口已更新时不覆盖它。别的声部同时完成不影响本轨。 */
export function webRenderPlan(p: Project, instrument: Instrument) {
  return JSON.stringify([
    p.project_id, totalDuration(p), p.key, p.bpm, p.time_signature, p.meter_changes,
    p.formation, instrument.id, instrument.current_take_id, instrument.library_key, instrument.role, instrument.participation,
  ]);
}
