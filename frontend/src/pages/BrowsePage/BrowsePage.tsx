import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Waveform } from "../../components/Waveform/Waveform";
import { Button } from "../../components/Button/Button";
import { PlayIcon, StopIcon } from "../../components/icons";
import { roleNames } from "../../lib/musicLabels";
import { api, type Instrument, type Project } from "../../lib/api";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { useInstrumentTrack } from "../../lib/useInstrumentTrack";
import { currentTake, modelTracks, trackChange } from "../../lib/projectFlow";
import { writeProject } from "../../lib/projectWrites";
import { createMeterTimeline, matchesTempo, meterPosition } from "../../lib/meter";
import { durationLabel, totalDuration } from "../../lib/duration";
import { useAppStore } from "../../state/store";
import styles from "./BrowsePage.module.css";

type PlayingMode = "all" | string | null;

type TrackState = "loading" | "ready" | "failed";

function MeterPulse({ project, playing }: { project: Project; playing: boolean }) {
  const timeline = useMemo(() => createMeterTimeline(project.bpm, project.time_signature, project.meter_changes,
    totalDuration(project)), [project]);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!playing) { setIndex(0); return; }
    const update = () => {
      const { seconds } = sharedAudioEngine.heardAt(performance.now(), 0);
      const position = meterPosition(timeline, Math.max(0, seconds));
      setIndex(position.serial % timeline.pulses.length);
    };
    update();
    const id = window.setInterval(update, 32);
    return () => window.clearInterval(id);
  }, [timeline, playing]);
  const pulse = timeline.pulses[index] ?? timeline.pulses[0];
  const span = timeline.spans[pulse.span];
  const guide = project.score_guide;
  const rest = playing && guide && (index < guide.count_in_beats ? "预备" : index > guide.last_beat ? "余音" : null);
  return <div className={styles.meter} aria-label="项目节拍" data-meter={span.timeSignature}>
    <span>{project.bpm} BPM</span><b>{span.timeSignature}</b>
    {rest ? <span>{rest}</span> : <div>{span.groups.map((_, i) => (
      <i key={i} data-accent={i === 0 ? "strong" : i === 2 && span.groups.length === 4 ? "secondary" : "weak"}
        aria-current={playing && pulse.gradeable && i + 1 === pulse.inBar ? "step" : undefined} />
    ))}</div>}
  </div>;
}

function InstrumentRow({ instrument, playing, onToggle, onEdit, onTrack, changed, outOfTime, busy }: {
  busy: boolean;
  changed: boolean;
  outOfTime: boolean;
  onTrack: (url: string, state: TrackState) => void;
  instrument: Instrument;
  playing: PlayingMode;
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
}) {
  const take = currentTake(instrument);
  const { peaks, ready, error, retry } = useInstrumentTrack(instrument.id, take, 0);
  const isPlayingThis = ready && (playing === instrument.id || (playing === "all" && !outOfTime));
  const buttonTitle = playing === "all" && isPlayingThis ? "停止合奏"
    : isPlayingThis ? `停止试听${instrument.display_name}` : `单独试听${instrument.display_name}`;
  useEffect(() => {
    if (take) onTrack(take.url, ready ? "ready" : error ? "failed" : "loading");
  }, [take, ready, error, onTrack]);

  return (
    <div className={styles.row}>
      <div className={styles.rowInfo}>
        <span className={styles.rowTitle}>{instrument.display_name}</span>
        {/* 加载失败时把角色换成一句话 + 重试。波形本身会退回空基线，
            不再假装还在加载 —— 那个呼吸动画的意思是「在加载」 */}
        {error ? (
          <button type="button" className={styles.rowRetry} onClick={() => {
            if (playing === "all") onToggle("all");
            retry();
          }}>
            音轨加载失败，重试
          </button>
        ) : (
          <span className={styles.rowRole}>
            {roleNames[instrument.role] ?? instrument.role}{take?.task_type_used === "demo" && " · 演示音频"}
            {take?.noise_reduced && " · 已降噪"}
            {!take && instrument.takes.length > 0 && " · 请按当前设置生成"}
            {outOfTime ? " · 旧节拍，仅单独试听" : changed && " · 沿用旧版"}
          </span>
        )}
      </div>

      <Waveform
        peaks={peaks}
        state={error ? "empty" : take ? "ready" : "empty"}
        isPlaying={isPlayingThis}
        height={72}
        getProgress={() => {
          const dur = sharedAudioEngine.duration(instrument.id);
          return dur ? sharedAudioEngine.playheadSeconds(instrument.id) / dur : 0;
        }}
        onClick={ready && !busy ? () => onToggle(instrument.id) : undefined}
      />

      <div className={styles.rowActions}>
        <button
          className={`${styles.playDot} ${isPlayingThis ? styles.playDotActive : ""}`}
          disabled={!ready || busy}
          onClick={() => onToggle(playing === "all" && isPlayingThis ? "all" : instrument.id)}
          title={buttonTitle}
        >
          {isPlayingThis ? <StopIcon size={14} /> : <PlayIcon size={14} />}
        </button>
        <Button variant="ghost" disabled={busy} onClick={() => onEdit(instrument.id)}>
          {take ? "编辑" : "去生成音轨"}
        </Button>
      </div>
    </div>
  );
}

export function BrowsePage() {
  const project = useAppStore((s) => s.project);
  const setSelectedInstrumentId = useAppStore((s) => s.setSelectedInstrumentId);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const [playing, setPlaying] = useState<PlayingMode>(null);
  const [busy, setBusy] = useState(false);
  const [versionError, setVersionError] = useState("");
  const pending = useAppStore(s => s.pendingInstruments);

  const [tracks, setTracks] = useState<Record<string, TrackState>>({});
  const onTrack = useCallback((url: string, state: TrackState) => {
    setTracks((prev) => prev[url] === state ? prev : { ...prev, [url]: state });
  }, []);
  // 后台生成会替换已选音轨。不能让新波形挂在上一组正在播放的声音上。
  const playbackKey = JSON.stringify([project?.project_id, project?.instruments.map(i => [i.id, currentTake(i)?.url])]);
  useEffect(() => {
    setPlaying(null);
    setVersionError("");
    return () => sharedAudioEngine.stop();
  }, [playbackKey]);

  if (!project) {
    return (
      <div>
        <PageHeader eyebrow="CueArc" title="浏览" step="browse" />
        <div className={styles.emptyState}>在「文件」页新建或打开项目后，即可试听音轨。</div>
      </div>
    );
  }

  const ensemble = new Set<string>();
  const model = modelTracks(project);
  const aligned = model.length > 0 && model.every(t => !!t.ensemble_file);
  const solo = currentTake(project.instruments.find(i => i.id === playing) ?? null);
  const switchVersion = async (enabled: boolean) => {
    if (busy || enabled === aligned) return;
    sharedAudioEngine.stop();
    setPlaying(null);
    setBusy(true);
    setVersionError("");
    try {
      await writeProject(project.project_id, async () => {
        const fresh = await api.setEnsemble(project.project_id, model.map(t => t.take_id), enabled);
        const state = useAppStore.getState();
        if (state.project?.project_id !== project.project_id) return;
        setTracks({});
        state.setProject(fresh);
      });
    } catch (err) {
      setVersionError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const states = project.instruments.flatMap((i) => {
    const take = currentTake(i);
    if (take && matchesTempo(project, take) && tracks[take.url] === "ready") ensemble.add(i.id);
    return take ? [tracks[take.url] ?? "loading"] : [];
  });
  const loading = states.includes("loading");
  const playableCount = states.length;
  const loaded = states.filter((state) => state === "ready").length;

  const togglePlayback = (id: string) => {
    if (playing === id) {
      sharedAudioEngine.stop();
      setPlaying(null);
      return;
    }
    void sharedAudioEngine.resume();
    if (id === "all") sharedAudioEngine.playAll(ensemble);
    else sharedAudioEngine.playOne(id);
    setPlaying(id);
  };

  const editInstrument = (id: string) => {
    setSelectedInstrumentId(id);
    setActivePage("generate");
  };

  return (
    <div>
      <PageHeader
        eyebrow={project.name || "浏览"}
        title="浏览"
        step="browse"
        meta={<span className="mono-chip">{durationLabel(totalDuration(project))} · {loaded} / {project.instruments.length} 条音轨就绪</span>}
        actions={
          <>
            <Button variant="ghost" onClick={() => setActivePage("formation")}>调整时长与段落</Button>
            <Button id="tutorial-browse" variant="primary" disabled={busy || (playing !== "all" && (loading || !ensemble.size))} onClick={() => togglePlayback("all")}>
              {playing === "all" ? <StopIcon /> : <PlayIcon />}
              {playing === "all" ? "停止" : loading ? "加载中…" : ensemble.size < playableCount ? "播放可用音轨" : "播放全部"}
            </Button>
            {playableCount > 0 && <Button disabled={busy || loading || !ensemble.size} onClick={() => setActivePage("output")}>去指挥 →</Button>}
          </>
        }
      />
      <div className={styles.body}>
        {playableCount > 0 && <section className={styles.versions} aria-label="合奏版本">
          {model.length > 0 && <>
          <div role="group" aria-label="播放版本">
            {[false, true].map(enabled => <button type="button" key={String(enabled)}
              aria-pressed={aligned === enabled} disabled={busy || project.instruments.some(i => pending.has(i.id))}
              onClick={() => switchVersion(enabled)}>{enabled ? "合拍版" : "模型原版"}</button>)}
          </div>
          <span role="status">{busy ? "正在本机处理音轨…" : aligned
            ? "提取模型旋律，用乐队音源按拍号和段落强弱演奏。"
            : "保留模型原声。切换合拍版可对齐重拍和段落起伏。"}</span></>}
          {solo && !matchesTempo(project, solo)
            ? <div className={styles.meter}>旧节拍 · 仅试听</div>
            : <MeterPulse project={project} playing={!!playing} />}
        </section>}
        {versionError && <span role="alert">{versionError}</span>}
        {project.instruments.length === 0 ? (
          <div className={styles.emptyState}>在「生成」页添加乐器并生成音轨后，即可试听。</div>
        ) : (
          project.instruments.map((inst) => (
            <InstrumentRow key={inst.id} instrument={inst} changed={!!trackChange(project, currentTake(inst))}
              outOfTime={!!currentTake(inst) && !matchesTempo(project, currentTake(inst)!)}
              busy={busy} playing={playing} onTrack={onTrack} onToggle={togglePlayback} onEdit={editInstrument} />
          ))
        )}
      </div>
    </div>
  );
}
