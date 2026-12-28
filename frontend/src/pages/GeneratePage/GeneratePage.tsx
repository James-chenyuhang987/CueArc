import { useEffect, useRef, useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { InstrumentTabs } from "../../components/InstrumentTabs/InstrumentTabs";
import { PromptPanel } from "../../components/PromptPanel/PromptPanel";
import { MeterStrip } from "../../components/MeterEditor/MeterEditor";
import { Waveform } from "../../components/Waveform/Waveform";
import { PianoRoll } from "../../components/PianoRoll/PianoRoll";
import { Button } from "../../components/Button/Button";
import { PlayIcon, StopIcon } from "../../components/icons";
import { projectApi } from "../../lib/projectApi";
import { staticSite } from "../../lib/site";
import { renderWebTrack, webProjectScore } from "../../lib/webScore";
import { releaseWebProject, saveWebTrack } from "../../lib/webProjects";
import { downloadScore } from "../../lib/webMidi";
import { api, type FormationWarning, type Project, type ProjectScore } from "../../lib/api";
import { composerNames, keyName, rendererNames } from "../../lib/musicLabels";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { useProjectDraft } from "../../lib/modelDownload";
import { useGenerationHealth } from "../../lib/useGenerationHealth";
import { useInstrumentTrack } from "../../lib/useInstrumentTrack";
import { currentTake, missingScoreParts, trackChange, trackCount } from "../../lib/projectFlow";
import { clockTime, meterSummary, roundedSeconds, totalDuration } from "../../lib/duration";
import { sectionStarts, sectionPosition } from "../../lib/formation";
import { matchesTempo, meterPlan } from "../../lib/meter";
import { pendingWrites, writeProject } from "../../lib/projectWrites";
import { findInstrument, useAppStore } from "../../state/store";
import styles from "./GeneratePage.module.css";

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** take.params 是 `Record<string, unknown>`，取字段时逐个收窄，不整包 as 掉。 */
function repairsOf(params: Record<string, unknown> | undefined): FormationWarning[] {
  const raw = params?.repairs;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (w): w is FormationWarning =>
      !!w && typeof (w as FormationWarning).message === "string",
  );
}

export function GeneratePage() {
  const project = useAppStore((s) => s.project);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const setProject = useAppStore((s) => s.setProject);
  const refreshProject = useAppStore((s) => s.refreshProject);
  const selectedInstrumentId = useAppStore((s) => s.selectedInstrumentId);
  const setSelectedInstrumentId = useAppStore((s) => s.setSelectedInstrumentId);
  const library = useAppStore((s) => s.instrumentLibrary);
  const loadInstrumentLibrary = useAppStore((s) => s.loadInstrumentLibrary);
  const pendingInstruments = useAppStore((s) => s.pendingInstruments);
  const beginPending = useAppStore((s) => s.beginPending);
  const endPending = useAppStore((s) => s.endPending);
  const loraPath = useAppStore((s) => s.loraPath);
  const isScoreMode = project?.generation_mode === "score";
  const { health, refreshHealth, status } = useGenerationHealth(!!project && !isScoreMode);
  const demo = !isScoreMode && status.demo;
  const modelBlocked = !isScoreMode && !status.ready;

  const [isPlaying, setIsPlaying] = useState(false);
  const [reducing, setReducing] = useState<string | null>(null);
  const [reductionError, setReductionError] = useState<{ takeId: string; message: string } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [repaintOpen, setRepaintOpen] = useState(false);
  const [repaintPrompt, setRepaintPrompt] = useState("");
  const [repaintStart, setRepaintStart] = useState(0);
  const [repaintEnd, setRepaintEnd] = useState(4);
  const [score, setScore] = useState<ProjectScore | null>(null);
  const [saveError, setSaveError] = useState("");
  const failedPatch = useRef<Partial<Project> | null>(null);

  const [operationError, setOperationError] = useState("");
  useEffect(() => {
    loadInstrumentLibrary().catch(e => setOperationError((e as Error).message));
  }, [loadInstrumentLibrary]);

  // 后端能力未知时默认按"支持"处理，避免健康检查还没回来就把按钮藏了。
  // `capabilities` 描述的是 ACE-Step 那条链路（天琴没有 repaint）；写谱模式重绘是
  // 后端自己按小节重写音符再整轨重渲染，和那个能力位无关，恒为可用。
  const repaintSupported = !staticSite && (isScoreMode || (health?.capabilities ? health.capabilities.repaint : true));

  // 谱面跟着项目走：每次生成/重绘之后 project 会被 refreshProject 换掉，
  // 这里跟着重取一次，卷帘就不会停在上一版的音符上。
  const projectId = project?.project_id;
  const queue = useRef<AbortController | null>(null);
  const [batch, setBatch] = useState<{ label: string; stopping: boolean } | null>(null);
  useEffect(() => () => queue.current?.abort(), [projectId]);
  const takeStamp = project?.instruments.map((i) => i.current_take_id ?? "-").join("|");
  useEffect(() => {
    if (!projectId || !isScoreMode) {
      setScore(null);
      return;
    }
    if (staticSite && project) {
      setScore(webProjectScore(project));
      return;
    }
    let alive = true;
    api
      .projectScore(projectId)
      .then((s) => alive && setScore(s))
      // 谱面只是「看得见」，取不到不该挡住生成本身
      .catch(() => alive && setScore(null));
    return () => {
      alive = false;
    };
  }, [projectId, isScoreMode, takeStamp, project?.bpm, project?.time_signature, project?.meter_changes, staticSite ? project : null]);

  const instrument = findInstrument(project, selectedInstrumentId);
  const take = currentTake(instrument);
  const changed = project ? trackChange(project, take) : null;
  const mismatch = !!(project && take && !matchesTempo(project, take));
  const blockedRepaint = mismatch || isScoreMode && changed === "settings";
  const originalSettings = [
    typeof take?.params.key === "string" ? keyName(take.params.key) : null,
    typeof take?.params.time_signature === "string" ? take.params.time_signature : null,
    ...(Array.isArray(take?.params.meter_changes) ? take.params.meter_changes.map(c => clockTime(c.at) + " 转 " + c.time_signature) : []),
    typeof take?.params.bpm === "number" ? `${take.params.bpm} BPM` : null,
  ].filter(Boolean).join(" · ");
  useEffect(() => {
    setIsPlaying(false);
    return () => sharedAudioEngine.stop();
  }, [selectedInstrumentId, take?.take_id]);

  // 只驱动"时间"这行文字的刷新（波形播放头自己在 canvas 内部用 rAF 画，不受影响）。
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!isPlaying) return;
    const id = setInterval(() => setTick((t) => t + 1), 200);
    return () => clearInterval(id);
  }, [isPlaying]);

  const readyCount = trackCount(project);
  const trackId = instrument?.id ?? "__none__";
  const { peaks, ready, error: trackError, retry: retryTrack } = useInstrumentTrack(trackId, take, 0);
  useEffect(() => {
    if (trackError) {
      sharedAudioEngine.stop();
      setIsPlaying(false);
    }
  }, [trackError]);
  const canReduce = take && !isScoreMode && ["text2music", "lego", "repaint"].includes(take.task_type_used);
  const isPending = instrument ? pendingInstruments.has(instrument.id) : false;
  // 等待新版本或降噪副本时，已在播放的旧版仍应能随时停止。
  const canTogglePlay = isPlaying || (!!take && ready && !isPending);
  const total = project ? totalDuration(project) : 0;
  const sections = project?.formation?.sections ?? [];
  const starts = sectionStarts(sections);
  const playhead = isPlaying ? sharedAudioEngine.playheadSeconds(trackId) : undefined;
  const sectionIndex = playhead != null ? sectionPosition(sections, playhead)?.index : null;
  const duration = take && ready ? sharedAudioEngine.duration(trackId) || total : total;
  const rangeValid = repaintStart >= 0 && repaintStart < repaintEnd && repaintEnd <= total;
  const otherLengths = Array.from(new Set(instrument?.takes
    .map((t) => t.params.duration)
    .filter((d): d is number => typeof d === "number" && Math.abs(d - total) > .0001)));

  useEffect(() => {
    setRepaintOpen(false);
    setRepaintStart(0);
    setRepaintEnd(Math.min(total, 4));
  }, [projectId, selectedInstrumentId, total]);

  // 写谱模式下这一轨有什么需要交代的：修过的音符、作曲降级、按旧蓝图写的、重绘范围。
  // 都从 take.params 读 —— 后端已经如实记在那里了（见 score_gen.py）。
  const scoreNotices: string[] = [];
  if (isScoreMode && take) {
    const p = take.params;
    const repairs = repairsOf(p);
    if (repairs.length) {
      scoreNotices.push(`${repairs.length} 处谱面修正。${repairs.map((r) => r.message).join("；")}`);
    }
    if (typeof p.fallback_reason === "string" && p.fallback_reason) {
      scoreNotices.push(`本次使用规则作曲。${p.fallback_reason}`);
    }
    const rev = p.blueprint_revision;
    const cur = score?.blueprint?.revision;
    if (typeof rev === "number" && typeof cur === "number" && rev < cur) {
      scoreNotices.push(`音轨采用第 ${rev} 版编配。重新生成可使用当前的第 ${cur} 版。`);
    }
    const bars = p.repainted_bars;
    if (Array.isArray(bars) && bars.length === 2) {
      scoreNotices.push(`上次重绘了第 ${bars[0] === bars[1] ? bars[0] : `${bars[0]}–${bars[1]}`} 小节。`);
    }
  }

  // 生成耗时正计时：云端生成动辄一两分钟，没有反馈的话用户会以为卡死了。
  useEffect(() => {
    if (!isPending) {
      setElapsed(0);
      return;
    }
    const startedAt = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 250);
    return () => clearInterval(id);
  }, [isPending]);

  if (!project) {
    return (
      <div>
        <PageHeader eyebrow="CueArc" title="生成" step="generate" />
        <div className={styles.emptyState}>在「文件」页新建或打开项目后，即可生成音轨。</div>
      </div>
    );
  }

  const commitProject = (patch: Partial<Project>) => {
    const id = project.project_id;
    void writeProject(id, async () => {
      const fields = { ...failedPatch.current, ...patch };
      try {
        const updated = await projectApi.updateProject(id, fields);
        failedPatch.current = null;
        setSaveError("");
        if (useAppStore.getState().project?.project_id === id) setProject(updated);
      } catch (e) {
        failedPatch.current = fields;
        setSaveError((e as Error).message);
      }
    });
  };

  const settingsReady = async () => {
    try {
      await pendingWrites(project.project_id);
    } catch {
      // 保存或降噪失败时由对应的操作显示错误，不能用未生效的设置继续生成。
      return false;
    }
    return !failedPatch.current && useAppStore.getState().project?.project_id === project.project_id;
  };

  const handleAdd = async (libraryKey: string) => {
    if (!await settingsReady()) return;
    setOperationError("");
    try {
      const inst = await projectApi.addInstrument(project.project_id, { library_key: libraryKey });
      await refreshProject();
      if (useAppStore.getState().project?.project_id === project.project_id) setSelectedInstrumentId(inst.id);
    } catch (e) {
      setOperationError("添加乐器失败。" + (e as Error).message);
    }
  };

  const handleClose = async (id: string) => {
    if (!await settingsReady()) return;
    const row = findInstrument(project, id);
    if (row?.takes.length && !confirm(`移除${row.display_name}和这件乐器的所有音轨？`)) return;
    setOperationError("");
    try {
      await projectApi.removeInstrument(project.project_id, id);
      sharedAudioEngine.unload(id);
      await refreshProject();
    } catch (e) {
      setOperationError("移除乐器失败。" + (e as Error).message);
    }
  };

  const generating = !!batch || project.instruments.some(i => pendingInstruments.has(i.id));
  const canBatch = isScoreMode && project.instruments.length > 1 && (staticSite || health?.score?.composer === "algorithmic");
  // 一次只生成一轨，完成后立即保存。停止或离开本页时让当前轨收尾，不再启动下一轨。
  const generateScoreTracks = async (mode: "one" | "missing" | "all") => {
    if (generating || queue.current || !instrument || !await settingsReady()) return;
    const id = project.project_id;
    const state = useAppStore.getState();
    const source = state.project;
    if (state.activePage !== "generate" || !source || source.project_id !== id ||
        source.instruments.some(i => state.pendingInstruments.has(i.id))) return;
    const parts = mode === "missing" ? missingScoreParts(source)
      : source.instruments.filter(i => mode === "all" || i.id === instrument.id);
    const run = new AbortController();
    queue.current = run;
    setOperationError("");
    try {
      for (const [index, part] of parts.entries()) {
        const current = useAppStore.getState();
        if (run.signal.aborted || current.activePage !== "generate" || current.project?.project_id !== id) break;
        if (mode !== "one") {
          setBatch({ label: `正在生成 ${part.display_name} · ${index + 1} / ${parts.length}`, stopping: false });
        }
        beginPending(part.id);
        try {
          if (staticSite) {
            const wav = await renderWebTrack(source, part);
            await writeProject(id, async () => {
              const next = await saveWebTrack(id, part.id, wav, source);
              if (useAppStore.getState().project?.project_id === id) setProject(next);
              else releaseWebProject(id);
            });
          } else {
            await api.fillMissingScore(id, part.id);
            if (useAppStore.getState().project?.project_id === id) await refreshProject();
          }
        } catch (e) {
          setOperationError(`${part.display_name}生成失败。${(e as Error).message}`);
          if (!staticSite) void refreshHealth();
          if (useAppStore.getState().project?.project_id === id) await refreshProject().catch(() => {});
          break;
        } finally {
          endPending(part.id);
        }
      }
    } finally {
      queue.current = null;
      setBatch(null);
    }
  };

  const handleGenerate = async () => {
    if (staticSite) return generateScoreTracks("one");
    if (!instrument || isPending || (modelBlocked && !demo)) return;
    beginPending(instrument.id);
    try {
      if (!await settingsReady()) return;
      await api.generateInstrument(project.project_id, instrument.id, loraPath, demo);
      await refreshProject();
    } catch (e) {
      void refreshHealth();
      alert("音轨生成失败。" + (e as Error).message);
    } finally {
      endPending(instrument.id);
    }
  };

  const handleRepaint = async () => {
    if (!instrument || isPending || modelBlocked || blockedRepaint || !rangeValid || !repaintPrompt.trim()) return;
    beginPending(instrument.id);
    try {
      if (!await settingsReady()) return;
      await api.repaintInstrument(project.project_id, instrument.id, {
        prompt: repaintPrompt.trim(),
        start_time: repaintStart,
        end_time: repaintEnd,
        lora_path: loraPath,
      });
      await refreshProject();
      setRepaintOpen(false);
    } catch (e) {
      void refreshHealth();
      alert("局部重绘失败。" + (e as Error).message);
    } finally {
      endPending(instrument.id);
    }
  };

  const toggleNoiseReduction = async () => {
    if (!instrument || !take || !canReduce || isPending || reducing) return;
    setReducing(take.take_id);
    setReductionError(null);
    try {
      await writeProject(project.project_id, async () => {
        const fresh = await api.setNoiseReduction(project.project_id, instrument.id, take.take_id, !take.noise_reduced);
        if (useAppStore.getState().project?.project_id === project.project_id) setProject(fresh);
      });
    } catch (error) {
      setReductionError({ takeId: take.take_id, message: (error as Error).message });
    } finally {
      setReducing(null);
    }
  };

  const togglePlay = () => {
    if (!canTogglePlay) return;
    if (isPlaying) {
      sharedAudioEngine.stop();
      setIsPlaying(false);
    } else {
      void sharedAudioEngine.resume();
      sharedAudioEngine.playOne(trackId);
      setIsPlaying(true);
    }
  };

  return (
    <div>
      <PageHeader eyebrow={project.name || "CueArc"} title="生成" step="generate"
        meta={<span className="mono-chip">{readyCount} / {project.instruments.length} 条音轨</span>}
        actions={readyCount > 0 && <Button disabled={!!batch || (staticSite && generating)} onClick={async () => { if (await settingsReady()) setActivePage("browse"); }}>去试听 →</Button>}
      />

      <div className={styles.body}>
        <div className={styles.panelCard}>
          <PromptPanel project={project} onCommit={commitProject} generating={generating}
            onAdjust={async () => { if (await settingsReady()) setActivePage("formation"); }} />
          {saveError && <p className={styles.trackError} role="alert">
            设置未保存。{saveError}
            <button type="button" className={styles.trackRetry} onClick={() => commitProject({})}>重新保存</button>
          </p>}
        </div>

        {/* 当前用哪种方式生成——本机 ACE-Step 还是云端 API，直接摆在生成区里，
            省得用户去「设置」页确认。写谱模式走的是另一条链路（作曲器 + 采样器），
            那个后端就绪与否和这里毫无关系，所以整条换掉而不是并排显示。 */}
        {isScoreMode ? (
          <div className={styles.backendBar}>
            <span className={`${styles.backendDot} ${styles.backendOk}`} />
            <span className={styles.backendLabel}>写谱</span>
            <span className={styles.backendName}>
              {staticSite ? "浏览器规则作曲" : health?.score ? composerNames[health.score.composer] : "检测中…"}
            </span>
            <span className={styles.backendLabel}>音源</span>
            <span className={styles.backendName}>
              {staticSite ? "乐队采样" : health?.score ? rendererNames[health.score.renderer] : "检测中…"}
            </span>
            {batch ? <div className={styles.batchActions}>
              <span role="status">{batch.label}</span>
              <Button disabled={batch.stopping} onClick={() => {
                queue.current?.abort();
                setBatch({ ...batch, stopping: true });
              }}>{batch.stopping ? "正在收尾…" : "本轨完成后停止"}</Button>
            </div> : canBatch && (staticSite || readyCount < project.instruments.length) && <div className={styles.batchActions}>
              {readyCount > 0 && readyCount < project.instruments.length &&
                <Button disabled={generating} onClick={() => void generateScoreTracks("missing")}>
                  补齐剩余 {project.instruments.length - readyCount} 轨
                </Button>}
              {(staticSite || !readyCount) &&
                <Button disabled={generating} onClick={() => void generateScoreTracks(staticSite ? "all" : "missing")}>
                  生成全部声部
                </Button>}
            </div>}
          </div>
        ) : (
          <div className={styles.backendBar} role="status">
            <span className={`${styles.backendDot} ${status.ready ? styles.backendOk : status.loading ? styles.backendLoading : styles.backendOff}`} />
            <span className={styles.backendLabel}>生成方式</span>
            {health && <span className={styles.backendName}>{health.capabilities?.display_name ?? health.generation_backend}</span>}
            {!!project.meter_changes?.length && !demo && <span className={styles.backendName}>
              每件乐器分 {project.meter_changes.length + 1} 次生成，模型的实际节奏可能略有偏差。
            </span>}
            <span className={status.ready || status.loading ? styles.backendName : styles.backendWarn}>
              {status.state === "idle" ? "正在启动模型…" : status.message}
            </span>
            {status.local && !status.loading && !status.ready && <>
              <Button disabled={generating} onClick={async () => { if (await settingsReady()) setActivePage("models"); }}>模型下载</Button>
              <Button disabled={generating} onClick={async () => {
                if (await settingsReady()) {
                  useProjectDraft.setState({ mode: "score" });
                  setActivePage("file");
                }
              }}>新建标准项目</Button>
            </>}
            {(!health || (!status.ready && !status.loading)) && (
              <button className={styles.trackRetry} type="button"
                onClick={() => void refreshHealth(status.retry ? "acestep" : undefined)}>
                {status.retry ? "重新启动" : "刷新状态"}
              </button>
            )}
          </div>
        )}

        {operationError && <p role="alert" className={styles.trackError}>{operationError}
          {!library && <button type="button" className={styles.trackRetry} onClick={() =>
            loadInstrumentLibrary().then(() => setOperationError("")).catch(e => setOperationError(e.message))}>重试</button>}
        </p>}
        <div className={styles.tabsCard} id="tutorial-generate" role="group" aria-label="选择或添加乐器" tabIndex={-1}>
          <InstrumentTabs
            instruments={project.instruments}
            selectedId={selectedInstrumentId}
            pendingIds={pendingInstruments}
            locked={!!batch}
            library={library}
            onSelect={setSelectedInstrumentId}
            onAdd={handleAdd}
            onClose={handleClose}
          />
        </div>

        {instrument ? (
          <div className={styles.trackCard}>
            {staticSite && !take && !otherLengths.length && instrument.takes.length > 0 &&
              <p className={styles.scoreNotice}>调性已更改，请重新生成音轨或切回原调。</p>}
            {!take && otherLengths.length > 0 && (
              <p className={styles.scoreNotice}>
                已保留 {otherLengths.map(roundedSeconds).join("、")} 秒的旧版。请生成 {roundedSeconds(total)} 秒音轨，或切回原时长试听。
              </p>
            )}
            {changed && <p className={styles.scoreNotice} role="status">
              {changed === "formation"
                ? canReduce ? "段落或配器已调整。去「浏览」切换合拍版，或重新生成模型原版。"
                  : "这条音轨生成后，段落或配器有过调整。重新生成可听到新版。"
                : `原音轨使用 ${originalSettings || "固定拍号"}。请恢复原设置，或按新设置重新生成。${mismatch ? "指挥时会跳过这条旧音轨。" : ""}`}
            </p>}
            {sections.length > 0 && (
              <ol className={styles.timeline} aria-label="全曲段落">
                {sections.map((section, i) => {
                  const range = `${clockTime(starts[i])} – ${clockTime(starts[i + 1] ?? total)}`;
                  return (
                    <li key={section.id} style={{ flexGrow: section.duration }}
                      aria-current={sectionIndex === i ? "step" : undefined}
                      title={`${section.label} · ${range}`}>
                      <strong>{section.label}</strong>
                      <span>{range}</span>
                    </li>
                  );
                })}
              </ol>
            )}
            {!mismatch && <MeterStrip plan={meterPlan(project.time_signature, project.meter_changes, total)}
              total={total} playhead={playhead} />}
            <Waveform
              peaks={peaks}
              state={isPending ? "pending" : take && !trackError ? "ready" : "empty"}
              isPlaying={isPlaying}
              getProgress={() => (duration ? sharedAudioEngine.playheadSeconds(trackId) / duration : 0)}
              onClick={canTogglePlay ? togglePlay : undefined}
              height={140}
            />

            {/* 音轨加载失败得说出来。只写进控制台的话，波形会永远停在呼吸动画上，
                而那个动画的意思是「在加载」—— 用户只会一直等下去 */}
            {trackError && (
              <p className={styles.trackError}>
                音轨加载失败。{trackError}
                <button type="button" className={styles.trackRetry} onClick={retryTrack}>
                  重试
                </button>
              </p>
            )}

            {take?.task_type_used === "demo" && (
              <p className={styles.scoreNotice}>当前版本为演示音频。ACE-Step 就绪后可重新生成。</p>
            )}
            {!take && !isScoreMode && !demo && project.ensemble_enabled !== false && (
              <p className={styles.scoreNotice}>生成后默认用乐队音源按拍号重奏，模型原声保留在「浏览」。</p>
            )}
            {canReduce && !mismatch && <p className={styles.scoreNotice}>
              {take.ensemble_file ? "合拍版 · 按模型旋律重奏，音色和部分音符会变化。可在「浏览」切回原版。"
                : "模型原版 · 在「浏览」切换合拍版，可对齐各声部的重拍和起伏。"}
            </p>}
            {reductionError && reductionError.takeId === take?.take_id && (
              <p className={styles.trackError} role="alert">{reductionError.message}</p>
            )}
            <div className={styles.transportRow}>
              <button className={styles.playBtn} aria-label={isPlaying ? "停止试听" : "试听音轨"} disabled={!canTogglePlay} onClick={togglePlay}>
                {isPlaying ? <StopIcon /> : <PlayIcon />}
              </button>
              {isPending ? (
                <span className={styles.waving}>
                  <span className={styles.wavingText}>已用时</span>
                  <span className={styles.wavingTimer}>{formatTime(elapsed)}</span>
                </span>
              ) : (
                <span className={styles.timeLabel}>
                  {formatTime(take ? sharedAudioEngine.playheadSeconds(trackId) : 0)} / {clockTime(duration)}
                </span>
              )}
              {canReduce && (
                <button type="button" role="switch" aria-label="降噪" aria-checked={!!take.noise_reduced}
                  title="在本机减弱低频杂响和嘶声。可在播放中切换，关闭后恢复原音。"
                  className={styles.noiseSwitch} disabled={!!reducing || isPending || (!ready && !trackError)}
                  onClick={toggleNoiseReduction}>
                  <span aria-hidden="true" />
                  {reducing === take.take_id ? "处理中…" : "降噪"}
                </button>
              )}
              <div className={styles.actions}>
                {/* 谱子在后端，导出走链接而不是按钮：浏览器自己下载，不用先读进内存 */}
                {staticSite && take && <a className={styles.midiLink} href={take.url}
                  download={`${project.name}-${instrument.display_name}.wav`}>下载音轨</a>}
                {staticSite && score?.blueprint && !!score.parts.length &&
                  <Button title="按当前配置导出全部声部" onClick={() => downloadScore(score, project.name)}>导出 MIDI</Button>}
                {!staticSite && isScoreMode && score?.blueprint && !!score.parts.length && (
                  <a className={styles.midiLink} href={api.scoreMidiUrl(project.project_id)} download>
                    导出 MIDI
                  </a>
                )}
                {/* 天琴等纯文生乐后端没有局部重绘能力，藏起来而不是让用户点了才报错 */}
                {take && repaintSupported && (
                  <Button variant="ghost" disabled={!!batch || isPending || modelBlocked || blockedRepaint} onClick={() => setRepaintOpen((v) => !v)}>
                    局部重绘
                  </Button>
                )}
                <Button variant="primary" disabled={!!batch || isPending || (staticSite && generating) || (modelBlocked && !demo)} onClick={handleGenerate}>
                  {isPending ? "生成中…" : demo ? "生成演示音频" : take ? "重新生成" : "生成"}
                </Button>
              </div>
            </div>

            {isScoreMode && (
              <div className={styles.scoreBlock}>
                <div className={styles.scoreHead}>
                  <span className="eyebrow">谱面</span>
                  <span className={styles.scoreLegend}>
                    <span className={styles.legendMine} />
                    {instrument.display_name}
                    <span className={styles.legendOther} />
                    其他声部
                  </span>
                  {score?.blueprint && (
                    <span className={styles.scoreMeta}>
                      {score.blueprint.bars} 小节 · {keyName(score.blueprint.key)} · {meterSummary(score.blueprint)} ·{" "}
                      {score.blueprint.bpm} BPM
                    </span>
                  )}
                </div>

                <PianoRoll
                  score={score}
                  instrumentId={instrument.id}
                  isPlaying={isPlaying && !mismatch}
                  getProgress={() => (!mismatch && duration ? sharedAudioEngine.playheadSeconds(trackId) / duration : 0)}
                />

                {/* 修了什么要说出来，不能悄悄改掉：模型写越界了、写重叠了，
                    用户有权知道听到的和模型给的不是同一份 */}
                {scoreNotices.map((n) => (
                  <p key={n} className={styles.scoreNotice}>
                    {n}
                  </p>
                ))}
              </div>
            )}

            {repaintOpen && take && !blockedRepaint && (
              <div className={styles.repaintForm}>
                {sections.length > 0 && (
                  <div className={styles.repaintSections} role="group" aria-label="按段落选择重绘范围">
                    <span>选取段落</span>
                    {sections.map((section, i) => {
                      const start = roundedSeconds(starts[i]);
                      const end = Math.min(total, roundedSeconds(starts[i + 1] ?? total));
                      return (
                        <button key={section.id} type="button"
                          aria-pressed={start === repaintStart && end === repaintEnd}
                          onClick={() => { setRepaintStart(start); setRepaintEnd(end); }}>
                          {section.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className={styles.repaintRow}>
                  <div className={styles.field}>
                    <span className="field-label">重绘要求</span>
                    <input value={repaintPrompt} onChange={(e) => setRepaintPrompt(e.target.value)}
                           placeholder={isScoreMode ? "轻柔长音，或响亮短音" : "让铜管的起音更明亮"} />
                  </div>
                  <div className={styles.field}>
                    <span className="field-label">开始（秒）</span>
                    <input aria-label="重绘开始（秒）" type="number" min={0} max={total} step="any" value={repaintStart} onChange={(e) => setRepaintStart(Number(e.target.value))} />
                  </div>
                  <div className={styles.field}>
                    <span className="field-label">结束（秒）</span>
                    <input aria-label="重绘结束（秒）" type="number" min={0} max={total} step="any" value={repaintEnd} onChange={(e) => setRepaintEnd(Number(e.target.value))} />
                  </div>
                  <Button variant="primary" disabled={!!batch || isPending || modelBlocked || !rangeValid || !repaintPrompt.trim()} onClick={handleRepaint}>
                    开始重绘
                  </Button>
                </div>
                {!rangeValid && <p className={styles.trackError}>请在 0 到 {roundedSeconds(total)} 秒内选择区间，结束时间须晚于开始时间。</p>}
              </div>
            )}
          </div>
        ) : (
          <div className={styles.emptyState}>点击「＋」添加第一件乐器。</div>
        )}
      </div>
    </div>
  );
}
