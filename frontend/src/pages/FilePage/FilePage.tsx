import { useEffect, useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Button } from "../../components/Button/Button";
import { DurationPicker } from "../../components/DurationPicker/DurationPicker";
import { durationLabel, totalDuration } from "../../lib/duration";
import { projectApi } from "../../lib/projectApi";
import { staticSite, downloadsUrl } from "../../lib/site";
import { deleteWebProject } from "../../lib/webProjects";
import { api, type GenerationMode, type Project, type RenderProgress, type RepertoireItem } from "../../lib/api";
import { composerNames, keyName, rendererNames } from "../../lib/musicLabels";
import { RenderBar } from "../../components/RenderBar/RenderBar";
import { emptyDraft, useProjectDraft, useModelDownload } from "../../lib/modelDownload";
import { qualitySummary, suggestedMode } from "../../lib/quality";
import { useGenerationHealth } from "../../lib/useGenerationHealth";
import { resumeStep } from "../../lib/projectFlow";
import { pendingWrites } from "../../lib/projectWrites";
import { useAppStore } from "../../state/store";
import styles from "./FilePage.module.css";

// 新建项目只问"叫什么、多长、怎么生成"；风格描述/调性/拍号/BPM 都交给「生成」
// 页去调，这里用合理的默认值创建，避免和那边的表单重复。
const DEFAULT_KEY = "D major";
const DEFAULT_BPM = 92;
const DEFAULT_TIME_SIGNATURE = "4/4";

// 两种方式保存的乐谱、音轨结构不同，已有作品继续使用创建时的模式。
const MODES: { id: GenerationMode; label: string; hint: string }[] = [
  { id: "score", label: "标准模式", hint: "内置写谱与演奏，可导出 MIDI。" },
  { id: "multitrack", label: "本地 AI 模式", hint: "用 ACE-Step 为每件乐器生成音轨。" },
];

export function FilePage() {
  const setProject = useAppStore((s) => s.setProject);
  const setActivePage = useAppStore((s) => s.setActivePage);

  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [creating, setCreating] = useState(false);

  // 随程序附带的真实曲目。和「已有项目」并列摆，卡片样式一样 —— 对用户来说
  // 两者都是「可以打开来指挥的东西」，没必要让他先理解「这是内置的那是我的」。
  const [repertoire, setRepertoire] = useState<RepertoireItem[]>([]);
  const [importing, setImporting] = useState("");
  const [importProgress, setImportProgress] = useState<RenderProgress | null>(null);

  const { name, seconds, mode: choice } = useProjectDraft();
  const info = useModelDownload(s => s.info);
  const [durationValid, setDurationValid] = useState(true);
  const { health, status } = useGenerationHealth();
  const mode = choice ?? (staticSite ? "score" : suggestedMode(health, info));
  const local = !health || status.local;
  const canCreateAI = !local || status.ready || status.state === "idle" || status.state === "starting";
  const needsSetup = mode === "multitrack" && !canCreateAI;
  const modelLabel = !local ? health?.capabilities?.display_name : status.ready ? "已就绪" :
    info?.running ? "安装中" : info?.installed ? "已安装" : !info || !health ? "检测中" :
    info.enabled ? "需安装" : "未连接";

  const loadProjects = async () => {
    setLoading(true);
    setLoadError("");
    try {
      const previous = useAppStore.getState().project;
      if (previous) await pendingWrites(previous.project_id);
      const { projects } = await projectApi.listProjects();
      setProjects(projects);
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProjects();
    // 曲目清单拿不到不算错：后端版本旧一点就没这个端点，页面其余部分照常用
    if (!staticSite) api.repertoireList().then((r) => setRepertoire(r.items)).catch(() => setRepertoire([]));
  }, []);

  /**
   * 打开一首内置曲目：后端把 MIDI 逐轨渲染成 take，造出一个正常的项目。
   *
   * 造完这个项目就存在了，和自己建的没有区别 —— 所以这里造完就能试听和指挥，
   * 不做特殊对待。
   *
   * 造项目那条端点是**阻塞的**（十几个声部要逐条渲染落盘），一路上拿不到中途
   * 状态，所以另开一条轮询去问进度。轮询失败不打断：进度条是给人看的，
   * 它掉了不代表渲染掉了。
   */
  const openRepertoire = async (item: RepertoireItem) => {
    if (importing || creating) return;
    setImporting(item.id);
    setImportProgress(null);
    const poll = setInterval(() => {
      api.repertoireProgress(item.id)
        .then((r) => setImportProgress(r.progress))
        .catch(() => {});
    }, 900);
    try {
      const { project } = await api.repertoireProject(item.id);
      openProject(project);
    } catch (e) {
      console.error(e);
      alert(`无法打开${item.title}。` + (e as Error).message);
    } finally {
      clearInterval(poll);
      setImporting("");
      setImportProgress(null);
    }
  };

  const openProject = (project: Project) => {
    if (useAppStore.getState().activePage !== "file") return;
    setProject(project);
    setActivePage(resumeStep(project));
  };

  const reopen = async (p: Project) => {
    if (creating || importing) return;
    setImporting(p.project_id);
    try {
      await pendingWrites(p.project_id);
      openProject(await projectApi.getProject(p.project_id));
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setImporting("");
    }
  };

  const remove = async (p: Project) => {
    if (creating || importing || !confirm(`删除「${p.name}」及其在此浏览器中的所有音轨？此操作无法撤销。`)) return;
    setImporting(p.project_id);
    try {
      await pendingWrites(p.project_id);
      await deleteWebProject(p.project_id);
      if (useAppStore.getState().project?.project_id === p.project_id) setProject(null);
      await loadProjects();
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setImporting("");
    }
  };

  const handleCreate = async () => {
    if (creating || importing || !durationValid || needsSetup) return;
    setCreating(true);
    try {
      const project = await projectApi.createProject({
        name: name.trim(),
        style_description: "",
        key: DEFAULT_KEY,
        bpm: DEFAULT_BPM,
        time_signature: DEFAULT_TIME_SIGNATURE,
        total_duration: seconds,
        generation_mode: mode,
      });
      useProjectDraft.setState(emptyDraft);
      openProject(project);
    } catch (e) {
      console.error(e);
      alert("无法创建项目。" + (e as Error).message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div>
      <PageHeader eyebrow="CueArc" title="文件" step="file" />
      <div className={styles.body}>
        <div className={styles.formCard}>
          <p className={styles.sectionTitle}>新建项目</p>

          <div className={styles.field}>
            <span className="field-label">项目名称</span>
            <input id="tutorial-file" aria-label="项目名称" value={name} disabled={creating} onChange={e => useProjectDraft.setState({ name: e.target.value })} placeholder="例如《林间清晨》" />
          </div>

          <DurationPicker seconds={seconds} onChange={seconds => useProjectDraft.setState({ seconds })} onValidityChange={setDurationValid}
            disabled={creating || !!importing} />

          {/* 生成方式建完就锁死，所以放在这里而不是「生成」页 */}
          <div className={styles.field}>
            {staticSite ? <>
              <span className="field-label">标准模式 · 浏览器写谱</span>
              <span className={styles.modeHint}>作品自动保存在当前浏览器。使用 ACE-Step 或 AI 编曲，请<a href={downloadsUrl} target="_blank" rel="noreferrer">下载桌面版 ↗</a></span>
            </> : <>
            <span className="field-label">生成方式（创建后固定）</span>
            <div className={styles.modes}>
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`${styles.mode} ${mode === m.id ? styles.modeActive : ""}`}
                  aria-pressed={mode === m.id}
                  disabled={creating}
                  onClick={() => useProjectDraft.setState({ mode: m.id })}
                >
                  <span className={styles.modeLabel}>
                    {m.id === "multitrack" && !local ? "云端生成" : m.label}
                    <small>{m.id === "score" ? "无需下载" : modelLabel}</small>
                  </span>
                  <span className={styles.modeHint}>{m.id === "multitrack" && !local ? "通过已配置的云端服务生成音轨。" : m.hint}</span>
                </button>
              ))}
            </div>
            {mode === "multitrack" && local && !status.ready && (
              <p className={styles.modeNote} role="status">
                {info?.running ? "安装期间也可以使用标准模式。" :
                  info?.enabled && !info.installed && health ? "需先安装 ACE-Step，曲名和时长会保留。" : status.message}
              </p>
            )}
            {mode === "multitrack" && !choice && status.ready &&
              <p className={styles.modeNote}>自动选择 · {qualitySummary(info, health)}</p>}
            {mode === "score" && !choice && local && health?.auto_quality !== false && info?.enabled && !info.installed &&
              info.device && info.device.profile !== "standard" && !status.ready && !info.running &&
              (info.available === null || info.available >= info.required) &&
              <button type="button" className={styles.upgrade} onClick={() => setActivePage("models")}>
                这台电脑支持本地 AI · 查看配置 →
              </button>}
            {mode === "score" && health?.score && (
              <p className={styles.modeNote}>
                {composerNames[health.score.composer]} · {rendererNames[health.score.renderer]}
              </p>
            )}
            </>}
          </div>

          {needsSetup ? <div className={styles.setup}>
            <Button variant="primary" onClick={() => setActivePage("models")}>
              {info?.running ? "查看下载进度" : info?.installed ? "检查模型" : "前往模型下载"}
            </Button>
            <Button onClick={() => useProjectDraft.setState({ mode: "score" })}>用标准模式</Button>
          </div> : <Button variant="primary" disabled={creating || !!importing || !durationValid} onClick={handleCreate}>
            {creating ? "创建中…" : "创建项目"}
          </Button>}
        </div>

        <section id="tutorial-library" tabIndex={-1} aria-label="内置曲目和已有项目">
          {staticSite && <>
            <p className={styles.sectionTitle}>内置曲目</p>
            <div className={styles.card} onClick={() => setActivePage("concert")}>
              <h3 className={styles.cardTitle}>
                <button type="button" className={styles.openCard}>八小节圆舞曲</button>
              </h3>
              <div className={styles.cardChips}>
                <span className="mono-chip">3/4 · 90 BPM</span>
                <span className="mono-chip">16 秒 · 5 个声部</span>
              </div>
              <span className="label">直接指挥 →</span>
            </div>
          </>}
          {repertoire.length > 0 && (
            <>
              <p className={styles.sectionTitle}>内置曲目</p>
              <p className={styles.sectionHint}>
                首次打开会生成各声部的音轨。下次可直接打开同一项目。
              </p>
              <div className={styles.grid}>
                {repertoire.map((item) => (
                  <div
                    key={item.id}
                    className={`${styles.card} ${importing === item.id ? styles.cardBusy : ""}`}
                    onClick={() => openRepertoire(item)}
                  >
                    <h3 className={styles.cardTitle}>
                      <button type="button" className={styles.openCard} disabled={!!importing || creating}>{item.title}</button>
                    </h3>
                    <p className={styles.cardDesc}>{item.blurb}</p>
                    <div className={styles.cardChips}>
                      <span className="mono-chip">{item.composer}</span>
                      <span className="mono-chip">{item.time_signature} · {item.bpm} BPM</span>
                      <span className="mono-chip">
                        {Math.round(item.duration_sec)} 秒 · {item.track_count} 个声部
                      </span>
                      <span className="mono-chip">{item.license}</span>
                    </div>
                    {importing === item.id ? (
                      <RenderBar progress={importProgress} hint="正在生成音轨…" />
                    ) : (
                      <div className={styles.cardFooter}>
                        {/* 说清这一下是秒开还是要等 —— 两者差半分钟 */}
                        <span className="label">
                          {item.project_id ? "打开已有项目" : "生成项目"}
                        </span>
                        <Button
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            window.open(api.repertoireSourceUrl(item.id), "_blank");
                          }}
                        >
                          原始 MIDI
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

          <p className={styles.sectionTitle} style={{ marginTop: staticSite || repertoire.length ? 30 : 0 }}>
            已有项目
          </p>
          {loading ? (
            <div className={styles.empty}>加载中…</div>
          ) : loadError ? (
            <div className={styles.empty} role="alert">
              无法读取最新项目。{loadError} <Button onClick={loadProjects}>重试</Button>
            </div>
          ) : projects.length === 0 ? (
            <div className={styles.empty}>还没有项目。可新建项目，也可打开一首内置曲目。</div>
          ) : (
            <div className={styles.grid}>
              {projects.map((p) => (
                <div key={p.project_id} className={styles.card} onClick={() => void reopen(p)}>
                  <h3 className={styles.cardTitle}>
                    <button type="button" className={styles.openCard} disabled={creating || !!importing}>{p.name || p.project_id}</button>
                  </h3>
                  {p.style_description && <p className={styles.cardDesc}>{p.style_description}</p>}
                  <div className={styles.cardChips}>
                    <span className="mono-chip">{durationLabel(totalDuration(p))}</span>
                    <span className="mono-chip">{keyName(p.key)}</span>
                    <span className="mono-chip">{p.bpm} BPM</span>
                  </div>
                  <div className={styles.cardFooter}>
                    <span className="label">{p.instruments.length} 件乐器</span>
                    {staticSite
                      ? <Button variant="ghost" disabled={!!importing || creating}
                          onClick={e => { e.stopPropagation(); void remove(p); }}>删除</Button>
                      : <Button variant="ghost" onClick={e => {
                          e.stopPropagation();
                          window.open(api.exportProjectUrl(p.project_id), "_blank");
                        }}>导出</Button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
