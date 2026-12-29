import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Button } from "../../components/Button/Button";
import { DurationPicker } from "../../components/DurationPicker/DurationPicker";
import { MeterEditor } from "../../components/MeterEditor/MeterEditor";
import { EmotionChart } from "../../components/EmotionChart/EmotionChart";
import { keyName, roleNames } from "../../lib/musicLabels";
import { projectApi } from "../../lib/projectApi";
import { staticSite } from "../../lib/site";
import { api, type FormationTemplate, type MeterChange, type MusicFormation, type FormationSection, type SectionShape } from "../../lib/api";
import { climaxWindow, moveBoundary, sectionStarts, toggleClimax } from "../../lib/formation";
import { clockTime, durationLabel, roundedSeconds, totalDuration } from "../../lib/duration";
import { pendingWrites, writeProject } from "../../lib/projectWrites";
import { useAppStore } from "../../state/store";
import styles from "./FormationPage.module.css";

/**
 * 「构型」页：在「生成」页之前确定乐曲的全局属性与情绪曲线。
 *
 * 交互范式是**骨架 → 一次成型 → 改写**，明确不做多轮对话。多轮对话有个致命问题：
 * 用户在柱状图上拖过、删过乐器，对话历史里没有这件事，下一轮模型基于旧上下文回答会
 * 无声覆盖用户的修改。这里的自然语言输入框是**单次无状态改写** —— 每次都把当前完整
 * 构型送进去、返回新构型，没有历史就没有双真源。
 *
 * 页面定位是「编辑器为主，AI 是编辑器顶部的一个加速器」，而不是「AI 向导，编辑器负责
 * 善后」。没配 key 时模版、段落编辑、拖拽、乐器增删全部照常可用。
 */

const shapeNames: Record<SectionShape, string> = {
  flat: "平稳", rise: "渐强", fall: "渐弱", arch: "先强后弱", dip: "先弱后强",
};
const TIER_LABEL: Record<string, string> = {
  core: "贯穿", climax: "高潮", accent: "点缀",
};

function SectionValue({ label, value, min, max, step, onCommit }: {
  label: string; value: number; min: number; max: number; step: number; onCommit: (n: number) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <input className={styles.number} aria-label={label} type="number" min={min} max={max} step={step}
      value={editing ?? roundedSeconds(value)} onChange={(e) => setEditing(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setEditing(null);
      }}
      onBlur={(e) => {
        const n = e.currentTarget.valueAsNumber;
        if (editing !== null && Number.isFinite(n) && n !== roundedSeconds(value)) {
          onCommit(Math.max(min, Math.min(max, n)));
        }
        setEditing(null);
      }}
    />
  );
}

export function FormationPage() {
  const project = useAppStore((s) => s.project);
  const setProject = useAppStore((s) => s.setProject);
  const pendingInstruments = useAppStore((s) => s.pendingInstruments);
  const setActivePage = useAppStore((s) => s.setActivePage);

  const chart = useRef<HTMLElement>(null);
  const [templates, setTemplates] = useState<FormationTemplate[]>([]);
  const [draft, setDraft] = useState<MusicFormation | null>(null);
  const [pendingMeter, setPendingMeter] = useState<{ time_signature: string; meter_changes: MeterChange[] } | null>(null);
  const draftRef = useRef<MusicFormation | null>(null);
  const savingRef = useRef<MusicFormation | null>(null);
  const [saveError, setSaveError] = useState("");
  const formation = draft ?? project?.formation;
  const [llmReady, setLlmReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [resizing, setResizing] = useState(false);
  const [durationValid, setDurationValid] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // 骨架表单
  const [style, setStyle] = useState("");
  const [moods, setMoods] = useState("");
  const [ensemble, setEnsemble] = useState("orchestral");
  const [climaxHint, setClimaxHint] = useState("");
  const templateId = formation?.source_template_id ?? "";
  const [refineText, setRefineText] = useState("");

  useEffect(() => {
    projectApi.formationTemplates().then((r) => setTemplates(r.templates))
      .catch(() => setError("无法加载模板，可先手动添加乐器。"));
    if (!staticSite) api.llmConfig()
      .then((s) => setLlmReady(s.ready))
      .catch(() => setLlmReady(false));
  }, []);

  useEffect(() => {
    draftRef.current = null;
    setDraft(null);
    setPendingMeter(null);
    setSelectedId(null);
    setDurationValid(true);
    setStyle(project?.style_description ?? "");
  }, [project?.project_id]);

  const total = project ? totalDuration(project) : 0;
  const plan = formation?.global ?? pendingMeter ?? project;
  const customMeter = !!(pendingMeter || formation?.global.meter_edited || (!formation && project?.meter_edited) || plan?.meter_changes?.length);
  const selectedIndex = formation?.sections.findIndex((section) => section.id === selectedId) ?? -1;
  const selectedSection = formation?.sections[selectedIndex];
  const starts = useMemo(() => sectionStarts(formation?.sections ?? []), [formation]);
  const climax = useMemo(
    () => (formation ? climaxWindow(formation.sections) : null),
    [formation],
  );

  if (!project) {
    return (
      <>
        <PageHeader eyebrow="CueArc" title="构型" step="formation" />
        <div className={styles.body}>
          <p className={styles.empty}>在「文件」页新建或打开项目后，即可安排段落和乐器。</p>
        </div>
      </>
    );
  }


  const id = project.project_id;
  const generating = project.instruments.some((inst) => pendingInstruments.has(inst.id));
  const hasRecordings = project.instruments.some((inst) => inst.takes.length > 0);
  const currentProject = () => {
    const current = useAppStore.getState().project;
    return current?.project_id === id ? current : null;
  };

  const changeDraft = (next: MusicFormation) => {
    draftRef.current = next;
    setDraft(next);
  };

  // 拖动时只更新本地预览，松手时保存。较早的响应不能清掉后一次编辑。
  const saveDraft = () => {
    const next = draftRef.current;
    if (!next || next === savingRef.current) return;
    savingRef.current = next;
    setSaveError("");
    void writeProject(id, async () => {
      const saved = await projectApi.saveFormation(id, next);
      const current = currentProject();
      if (current) setProject({ ...current, formation: saved });
      if (next === draftRef.current) {
        draftRef.current = null;
        setDraft(null);
        setSaveError("");
      }
    }).catch((e: Error) => {
      if (next === draftRef.current) setSaveError(e.message || "请检查本机服务。");
    }).finally(() => {
      if (next === savingRef.current) savingRef.current = null;
    });
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      saveDraft();
      await pendingWrites(id);
      if (!currentProject() || draftRef.current) return;
      await writeProject(id, fn);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const changeDuration = async (seconds: number) => {
    // 数字输入框失焦和点击模板可能来自同一次点击。先入队，模板和应用会等本次保存。
    setResizing(true);
    setError(null);
    try {
      saveDraft();
      await writeProject(id, async () => {
        if (draftRef.current) throw new Error("请先保存段落，再调整时长。");
        const updated = await projectApi.updateProject(id, { total_duration: seconds });
        if (currentProject()) setProject(updated);
      });
    } catch (e) {
      setError("时长未修改。" + (e as Error).message);
    } finally {
      setResizing(false);
    }
  };

  const showFormation = (fm: MusicFormation) => {
    const current = currentProject();
    if (!current) return;
    setProject({ ...current, formation: fm });
    setSelectedId(null);
    requestAnimationFrame(() => chart.current?.scrollIntoView({ block: "nearest" }));
  };

  const useTemplate = (template: string) => run("模板", async () => {
    showFormation(await projectApi.applyFormationTemplate(id, template));
  });

  const generate = () =>
    run("AI", async () => {
      showFormation(await api.generateFormation(id, {
        style_description: style || undefined,
        mood_tags: moods ? moods.split(/[、,，\s]+/).filter(Boolean) : undefined,
        ensemble_size: ensemble,
        climax_hint: climaxHint || undefined,
        template_id: templateId || undefined,
      }));
    });

  const refine = () =>
    run("改写", async () => {
      const scope = selectedSection ? `section:${selectedSection.id}` : undefined;
      showFormation(await api.refineFormation(id, refineText, scope));
      setRefineText("");
    });

  const updateSection = (idx: number, patch: Partial<FormationSection>, preview = false) => {
    const fm = draftRef.current ?? formation;
    if (!fm) return;
    const sections = fm.sections.map((s, i) => i === idx ? { ...s, ...patch } : s);
    changeDraft({ ...fm, sections, dirty: true });
    if (!preview) saveDraft();
  };

  const onBoundary = (idx: number, seconds: number, preview = false) => {
    const fm = draftRef.current ?? formation;
    if (!fm) return;
    const sections = moveBoundary(fm.sections, idx, seconds);
    if (sections === fm.sections) return;
    changeDraft({ ...fm, sections, dirty: true });
    if (!preview) saveDraft();
  };

  const onClimax = (index: number) => {
    const fm = draftRef.current ?? formation;
    if (!fm) return;
    changeDraft({ ...fm, sections: toggleClimax(fm.sections, index), dirty: true });
    saveDraft();
  };

  const applyToGenerate = () =>
    run("应用", async () => {
      const r = await projectApi.applyFormation(id);
      if (!currentProject()) return;
      setProject(r.project);
      if (useAppStore.getState().activePage === "formation") setActivePage("generate");
    });

  const status = (
    <span className={styles.meta} role="status">
      {!durationValid ? "请检查时长" : saveError ? "尚未保存" : draft || pendingMeter || resizing ? "正在保存…" : "已保存"}
    </span>
  );

  return (
    <>
      <PageHeader eyebrow="CueArc" title="构型" step="formation" meta={`${durationLabel(total)} · ${project.name}`} />
      <div className={styles.body}>
        <section className={styles.card} id="tutorial-formation" tabIndex={-1}>
          <DurationPicker key={id} seconds={total} onChange={changeDuration} onValidityChange={setDurationValid}
            disabled={!!busy || resizing || generating} />
          <div className={styles.cardHead}>
            <p className={styles.lead}>
              {generating ? "音轨生成完成后可调整时长。" : formation
                ? "更改时长会按比例调整段落和换拍时间，保留强弱、高潮和配器。"
                : staticSite ? "先定时长和拍号，再选配器模板，调整段落和强弱。" : "先定时长和拍号，再选配器模板或用 AI 安排段落。"}
              {hasRecordings && " 新时长需要重新生成音轨，切回原时长可继续用原音轨。"}
            </p>
            {status}
          </div>
        </section>
        {(error || saveError) && (
          <div role="alert" className={styles.error}>
            {saveError ? <>段落未保存。{saveError} <button className={styles.link} onClick={saveDraft}>重新保存</button></> : error}
          </div>
        )}
        <section className={styles.card}>
          <MeterEditor key={id} initial={plan?.time_signature ?? project.time_signature}
            changes={plan?.meter_changes}
            bpm={formation?.global.bpm ?? project.bpm} total={total} recorded={hasRecordings}
            disabled={!!busy || resizing || generating || !durationValid}
            onCommit={patch => {
              const fm = draftRef.current ?? formation;
              if (fm) {
                changeDraft({ ...fm, global: { ...fm.global, ...patch, meter_edited: true }, dirty: true });
                saveDraft();
              } else {
                // 输入时间后可以直接点拍号或模板。按顺序保存，不能在失焦时锁住下一次点击。
                setPendingMeter(patch);
                setError(null);
                void writeProject(id, async () => {
                  const result = await projectApi.updateProject(id, patch);
                  if (currentProject()) setProject(result);
                  setError(null);
                }).catch((e: Error) => setError("拍号未保存。" + e.message))
                  .finally(() => setPendingMeter(value => value === patch ? null : value));
              }
            }} />
        </section>
        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2 className={styles.cardTitle}>配器模板</h2>
            {!formation && (
              <button type="button" className={styles.link} disabled={!!busy || !durationValid}
                onClick={() => run("乐器", async () => setActivePage("generate"))}>
                {project.instruments.length ? "沿用现有乐器" : "手动添加乐器"} →
              </button>
            )}
          </div>
          {formation && <p className={styles.lead}>换模板会重新安排段落与配器，保留时长{customMeter && "和已选拍号"}。{staticSite && hasRecordings && "未选中的声部会保留，重新添加对应乐器即可恢复。"}</p>}
          <div className={styles.templates}>
            {templates.map((t) => (
              <button key={t.id} aria-pressed={templateId === t.id} onClick={() => useTemplate(t.id)} disabled={!!busy || !durationValid || templateId === t.id}
                className={`${styles.template} ${templateId === t.id ? styles.templateActive : ""}`}>
                <strong>{t.name}</strong>
                <span className={styles.templateMeta}>
                  {keyName(t.key)} · {project.tempo_locked ? project.bpm : t.bpm} BPM · {customMeter ? plan?.time_signature : t.time_signature}
                  {plan?.meter_changes?.length ? " 起" : ""}
                  <small>{t.instrument_count} 件乐器{t.has_climax ? " · 含高潮" : ""}</small>
                </span>
                <span className={styles.templateDesc}>{t.description}</span>
              </button>
            ))}
          </div>
        </section>

        {/* ---- AI 加速器（可选）---- */}
        {!staticSite && <details className={styles.ai}>
          <summary>用语言模型生成构型（可选）</summary>
          <div className={styles.card}>
            {!llmReady && (
              <button type="button" className={styles.link} onClick={() => useAppStore.getState().openSettings("language")}>
                去设置连接语言模型
              </button>
            )}
            <p className={styles.lead}>
              描述你想要的乐曲，AI 会安排段落和乐器。
            </p>

            <label className={styles.field}>
              <span>乐曲风格</span>
              <textarea rows={2} value={style} onChange={(e) => setStyle(e.target.value)}
                placeholder="庄严的电影配乐，铜管在后半段加入" />
            </label>
            <div className={styles.grid3}>
              <label className={styles.field}>
                <span>情绪关键词</span>
                <input value={moods} onChange={(e) => setMoods(e.target.value)} placeholder="庄严、希望" />
              </label>
              <label className={styles.field}>
                <span>编制类型</span>
                <select value={ensemble} onChange={(e) => setEnsemble(e.target.value)}>
                  <option value="solo">独奏</option>
                  <option value="chamber">室内乐</option>
                  <option value="orchestral">管弦乐</option>
                  <option value="cinematic">电影配乐</option>
                </select>
              </label>
              <label className={styles.field}>
                <span>高潮位置</span>
                <select value={climaxHint} onChange={(e) => setClimaxHint(e.target.value)}>
                  <option value="">不指定</option>
                  <option value="前段">前段</option>
                  <option value="中段">中段</option>
                  <option value="后段">后段</option>
                  <option value="没有明显高潮">没有明显高潮</option>
                </select>
              </label>
            </div>
            <div className={styles.actions}>
              <Button variant="primary" onClick={generate} disabled={!llmReady || !!busy || !durationValid}>
                {busy === "AI" ? "生成中…" : "生成构型"}
              </Button>
            </div>
          </div>
        </details>}


        {formation && (
          <>
            {/* ---- 情绪柱状图 ---- */}
            <section className={styles.card} ref={chart}>
              <div className={styles.cardHead}>
                <h2 className={styles.cardTitle}>乐曲情绪</h2>
                <span className={styles.meta}>
                  {climax ? `高潮 ${clockTime(climax.start)} – ${clockTime(climax.end)}` : "未标记高潮"}
                </span>
              </div>
              <EmotionChart
                sections={formation.sections}
                bpm={formation.global.bpm}
                timeSignature={formation.global.time_signature}
                selectedSection={selectedIndex < 0 ? null : selectedIndex}
                onSelectSection={(i) => setSelectedId(i === null ? null : formation.sections[i]?.id ?? null)}
                disabled={!!busy || resizing || !durationValid}
                onIntensityChange={(i, v) => updateSection(i, { intensity: roundedSeconds(v) }, true)}
                onBoundaryChange={(i, seconds) => onBoundary(i, seconds, true)}
                onEditEnd={saveDraft}
              />
              {formation.warnings.length > 0 && (
                <ul className={styles.warnings}>
                  {formation.warnings.map((w, i) => <li key={i}>{w.message}</li>)}
                </ul>
              )}
            </section>

            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2 className={styles.cardTitle}>段落</h2>
                <span className={styles.summary}>{formation.sections.length} 段 · 全曲 {clockTime(total)}</span>
              </div>
              <p className={styles.lead}>修改结束时间，下一段会接着开始。末段固定到曲终。高潮可连续多段，点选不相邻的段落会移动高潮。</p>
              <fieldset disabled={!!busy || resizing || !durationValid} className={styles.editor}>
                <table className={styles.table} aria-label="段落时间与强度">
                  <thead>
                    <tr><th>段落</th><th>起止</th><th>结束（秒）</th><th>时长</th><th>强度</th><th>走向</th><th>高潮</th></tr>
                  </thead>
                  <tbody>
                    {formation.sections.map((s, i, sections) => (
                      <tr key={s.id} className={selectedId === s.id ? styles.rowSel : ""}
                          onClick={() => setSelectedId(s.id)}>
                        <td>{s.label}</td>
                        <td className={styles.mono}>{clockTime(starts[i])} – {clockTime(starts[i + 1] ?? total)}</td>
                        <td data-label="结束（秒）">
                          {i === sections.length - 1 ? (
                            <span className={styles.end}>{roundedSeconds(total)} 秒</span>
                          ) : (
                            <SectionValue label={`${s.label}结束时间（秒）`} value={starts[i + 1]}
                              min={roundedSeconds(starts[i] + Math.min(0.5, s.duration))}
                              max={roundedSeconds(starts[i + 1] + Math.max(0, sections[i + 1].duration - 0.5))}
                              step={0.01} onCommit={(v) => onBoundary(i + 1, v)} />
                          )}
                        </td>
                        <td className={styles.mono} data-label="时长">{roundedSeconds(s.duration)} 秒</td>
                        <td data-label="强度">
                          <SectionValue label={`${s.label}强度`} value={s.intensity} min={0} max={1} step={0.01}
                            onCommit={(v) => updateSection(i, { intensity: roundedSeconds(v) })} />
                        </td>
                        <td data-label="走向">
                          <select className={styles.shape} aria-label={`${s.label}走向`} value={s.shape}
                            onChange={(e) => updateSection(i, { shape: e.target.value as SectionShape })}>
                            {Object.entries(shapeNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                          </select>
                        </td>
                        <td data-label="高潮">
                          <button type="button" className={styles.toggle} aria-label={`${s.label}设为高潮`}
                            aria-pressed={s.is_climax} onClick={() => onClimax(i)}>
                            {s.is_climax ? "是" : "—"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </fieldset>
              {status}
            </section>

            {/* ---- 编配 ---- */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>编配</h2>
              <p className={styles.lead}>
                数字表示乐器在该段的参与程度。0 为休止，1 为完全参与。
              </p>
              <div className={styles.scroller} tabIndex={0} aria-label="乐器与各段参与度">
              <table className={styles.table} aria-label="分段编配">
                <thead>
                  <tr>
                    <th>乐器</th><th>声部</th><th>定位</th>
                    {formation.sections.map((s, i) => <th key={s.id} className={styles.num}>{s.label}<small>{clockTime(starts[i])}</small></th>)}
                  </tr>
                </thead>
                <tbody>
                  {formation.instruments.map((inst) => (
                    <tr key={inst.id}>
                      <td>
                        {inst.display_name}
                        {inst.resolution?.matched === "custom" && <span className={styles.tag}>自定义</span>}
                      </td>
                      <td>{roleNames[inst.role] ?? inst.role}</td>
                      <td>{TIER_LABEL[inst.tier] ?? inst.tier}</td>
                      {inst.participation.map((w, i) => (
                        <td key={i} className={styles.num}>
                          <span className={w <= 0.05 ? styles.mute : ""}>{w.toFixed(2)}</span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </section>

            {llmReady && <section className={styles.card}>
              <h2 className={styles.cardTitle}>用 AI 调整构型</h2>
              <p className={styles.lead}>
                {selectedSection
                  ? <>只调整「{selectedSection.label}」的强弱、走向和乐器参与度。<button type="button"
                      className={styles.link} onClick={() => setSelectedId(null)}>改为全曲</button></>
                  : "当前将调整全曲。点击情绪图或段落表，可指定一段。"}
              </p>
              <div className={styles.refineRow}>
                <input value={refineText} onChange={(e) => setRefineText(e.target.value)}
                  placeholder="例如，让弦乐在高潮前逐渐增强" />
                <Button onClick={refine} disabled={!llmReady || !refineText.trim() || !!busy || !durationValid}>
                  {busy === "改写" ? "改写中…" : "改写"}
                </Button>
              </div>
            </section>}

            <div className={styles.footer}>
              <span className={styles.meta}>
                {durationLabel(total)} · {formation.sections.length} 段 · {formation.instruments.length} 件乐器
              </span>
              <Button variant="primary" onClick={applyToGenerate} disabled={!!busy || generating || !durationValid}>
                {busy === "应用" ? "应用中…" : "应用到生成页"}
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
