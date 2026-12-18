import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Button } from "../../components/Button/Button";
import { EmotionChart } from "../../components/EmotionChart/EmotionChart";
import { keyName, roleNames } from "../../lib/musicLabels";
import { api, type FormationTemplate, type MusicFormation, type SectionShape } from "../../lib/api";
import { climaxWindow, rescaleSections, sectionStarts, totalDuration } from "../../lib/formation";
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

function fmt(sec: number): string {
  const seconds = Math.round(sec);
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `${s} 秒`;
}

export function FormationPage() {
  const project = useAppStore((s) => s.project);
  const setProject = useAppStore((s) => s.setProject);
  const refreshProject = useAppStore((s) => s.refreshProject);
  const setActivePage = useAppStore((s) => s.setActivePage);

  const applyRow = useRef<HTMLDivElement>(null);
  const [templates, setTemplates] = useState<FormationTemplate[]>([]);
  const [formation, setFormation] = useState<MusicFormation | null>(null);
  const [llmReady, setLlmReady] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // 骨架表单
  const [style, setStyle] = useState("");
  const [moods, setMoods] = useState("");
  const [ensemble, setEnsemble] = useState("orchestral");
  const [climaxHint, setClimaxHint] = useState("");
  const [templateId, setTemplateId] = useState<string>("");
  const [refineText, setRefineText] = useState("");

  useEffect(() => {
    api.formationTemplates().then((r) => setTemplates(r.templates))
      .catch(() => setError("无法加载模板，可先手动添加乐器。"));
    api.llmConfig()
      .then((s) => setLlmReady(s.ready))
      .catch(() => setLlmReady(false));
  }, []);

  useEffect(() => {
    setFormation(project?.formation ?? null);
    setTemplateId(project?.formation?.source_template_id ?? "");
    setStyle(project?.style_description ?? "");
  }, [project?.project_id]);

  const total = project ? totalDuration(project) : 0;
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


  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const useTemplate = (id: string) =>
    run("模板", async () => {
      const fm = await api.applyFormationTemplate(project.project_id, id);
      setTemplateId(id);
      setSelectedId(null);
      setFormation(fm);
      await refreshProject();
      applyRow.current?.scrollIntoView({ block: "nearest" });
    });

  const generate = () =>
    run("AI", async () => {
      const fm = await api.generateFormation(project.project_id, {
        style_description: style || undefined,
        mood_tags: moods ? moods.split(/[、,，\s]+/).filter(Boolean) : undefined,
        ensemble_size: ensemble,
        climax_hint: climaxHint || undefined,
        template_id: templateId || undefined,
      });
      setSelectedId(null);
      setFormation(fm);
      await refreshProject();
      applyRow.current?.scrollIntoView({ block: "nearest" });
    });

  const refine = () =>
    run("改写", async () => {
      const scope = selectedSection ? `section:${selectedSection.id}` : undefined;
      const fm = await api.refineFormation(project.project_id, refineText, scope);
      setFormation(fm);
      setRefineText("");
      await refreshProject();
    });

  const persist = (next: MusicFormation) => {
    setFormation(next);
    api.saveFormation(project.project_id, next).catch(() => {});
  };

  const onIntensity = (idx: number, v: number) => {
    if (!formation) return;
    const sections = formation.sections.map((s, i) => (i === idx ? { ...s, intensity: v } : s));
    setFormation({ ...formation, sections, dirty: true });
  };

  const onBoundary = (idx: number, seconds: number) => {
    if (!formation) return;
    const sections = formation.sections.map((s) => ({ ...s }));
    const prevEnd = starts[idx - 1];
    const nextEnd = starts[idx] + sections[idx].duration;
    const clamped = Math.max(prevEnd + 0.5, Math.min(nextEnd - 0.5, seconds));
    sections[idx - 1].duration = clamped - prevEnd;
    sections[idx].duration = nextEnd - clamped;
    setFormation({ ...formation, sections, dirty: true });
  };

  const toggleClimax = (idx: number) => {
    if (!formation) return;
    const sections = formation.sections.map((s, i) =>
      i === idx ? { ...s, is_climax: !s.is_climax } : s,
    );
    persist({ ...formation, sections, dirty: true });
  };

  const applyToGenerate = () =>
    run("应用", async () => {
      if (formation) await api.saveFormation(project.project_id, formation);
      const r = await api.applyFormation(project.project_id);
      if (useAppStore.getState().project?.project_id !== project.project_id) return;
      setProject(r.project);
      if (useAppStore.getState().activePage === "formation") setActivePage("generate");
    });

  return (
    <>
      <PageHeader eyebrow="CueArc" title="构型" step="formation" meta={`${fmt(total)} · ${project.name}`} />
      <div className={styles.body}>
        <section className={styles.card}>
          <div className={styles.cardHead}>
            <h2 className={styles.cardTitle} id="tutorial-formation" tabIndex={-1}>从模板开始</h2>
            <button type="button" className={styles.link} disabled={!!busy} onClick={() => setActivePage("generate")}>
              {project.instruments.length ? "沿用现有乐器" : "手动添加乐器"} →
            </button>
          </div>
          <p className={styles.lead}>选一套配器，段落会按乐曲时长排列。</p>
          <div className={styles.templates}>
            {templates.map((t) => (
              <button key={t.id} aria-pressed={templateId === t.id} onClick={() => useTemplate(t.id)} disabled={!!busy}
                className={`${styles.template} ${templateId === t.id ? styles.templateActive : ""}`}>
                <strong>{t.name}</strong>
                <span className={styles.templateMeta}>
                  {keyName(t.key)} · {t.bpm} BPM · {t.time_signature} · {t.instrument_count} 件乐器
                  {t.has_climax ? "" : " · 无高潮"}
                </span>
                <span className={styles.templateDesc}>{t.description}</span>
              </button>
            ))}
          </div>
        </section>

        {/* ---- AI 加速器（可选）---- */}
        <details className={styles.ai}>
          <summary>用 AI 生成构型</summary>
          <div className={styles.card}>
            {!llmReady && (
              <button type="button" className={styles.link} onClick={() => setActivePage("settings")}>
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
              <Button variant="primary" onClick={generate} disabled={!llmReady || !!busy}>
                {busy === "AI" ? "生成中…" : "生成构型"}
              </Button>
            </div>
          </div>
        </details>

        {error && <div role="alert" className={styles.error}>{error}</div>}

        {formation && (
          <>
            {/* ---- 情绪柱状图 ---- */}
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <h2 className={styles.cardTitle}>乐曲情绪</h2>
                <span className={styles.meta}>
                  {climax ? `高潮 ${fmt(climax.start)} – ${fmt(climax.end)}` : "未标记高潮"}
                </span>
              </div>
              <EmotionChart
                sections={formation.sections}
                bpm={formation.global.bpm}
                timeSignature={formation.global.time_signature}
                selectedSection={selectedIndex < 0 ? null : selectedIndex}
                onSelectSection={(i) => setSelectedId(i === null ? null : formation.sections[i]?.id ?? null)}
                onIntensityChange={onIntensity}
                onBoundaryChange={onBoundary}
              />
              {formation.warnings.length > 0 && (
                <ul className={styles.warnings}>
                  {formation.warnings.map((w, i) => <li key={i}>{w.message}</li>)}
                </ul>
              )}
            </section>

            <div className={styles.footer} ref={applyRow}>
              <Button variant="primary" onClick={applyToGenerate} disabled={!!busy}>
                {busy === "应用" ? "应用中…" : "应用到生成页"}
              </Button>
              <span className={styles.meta}>
                应用后会更新项目的调性、拍号、速度、时长、风格和乐器。
              </span>
            </div>
            {/* ---- 段落 ---- */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>段落</h2>
              <table className={styles.table}>
                <thead>
                  <tr><th>段落</th><th>起止</th><th>强度</th><th>走向</th><th>高潮</th></tr>
                </thead>
                <tbody>
                  {formation.sections.map((s, i) => (
                    <tr key={s.id} className={selectedId === s.id ? styles.rowSel : ""}
                        onClick={() => setSelectedId(s.id)}>
                      <td>{s.label}</td>
                      <td className={styles.mono}>{fmt(starts[i])} – {fmt(starts[i] + s.duration)}</td>
                      <td className={styles.mono}>{s.intensity.toFixed(2)}</td>
                      <td>{shapeNames[s.shape] ?? s.shape}</td>
                      <td>
                        <button className={styles.toggle} aria-label={`${s.label}设为高潮`} aria-pressed={s.is_climax} onClick={(e) => { e.stopPropagation(); toggleClimax(i); }}>
                          {s.is_climax ? "是" : "—"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {/* ---- 编配 ---- */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>编配</h2>
              <p className={styles.lead}>
                数字表示乐器在该段的参与程度。0 为休止，1 为完全参与。
              </p>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>乐器</th><th>声部</th><th>定位</th>
                    {formation.sections.map((s) => <th key={s.id} className={styles.num}>{s.label}</th>)}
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
            </section>

            {/* ---- 改写 ---- */}
            <section className={styles.card}>
              <h2 className={styles.cardTitle}>用 AI 调整构型</h2>
              <p className={styles.lead}>
                {selectedSection
                  ? `当前选中「${selectedSection.label}」。`
                  : "当前将调整全曲。点击情绪图或段落表，可指定一段。"}
              </p>
              <div className={styles.refineRow}>
                <input value={refineText} onChange={(e) => setRefineText(e.target.value)}
                  placeholder="例如，让弦乐在高潮前逐渐增强" />
                <Button onClick={refine} disabled={!llmReady || !refineText.trim() || !!busy}>
                  {busy === "改写" ? "改写中…" : "改写"}
                </Button>
              </div>
            </section>
          </>
        )}
      </div>
    </>
  );
}
