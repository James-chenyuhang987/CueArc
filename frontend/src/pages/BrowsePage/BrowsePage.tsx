import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Waveform } from "../../components/Waveform/Waveform";
import { Button } from "../../components/Button/Button";
import { PlayIcon, StopIcon } from "../../components/icons";
import { roleNames } from "../../lib/musicLabels";
import type { Instrument } from "../../lib/api";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { useInstrumentTrack } from "../../lib/useInstrumentTrack";
import { currentTake, trackChange } from "../../lib/projectFlow";
import { matchesTempo } from "../../lib/meter";
import { durationLabel, totalDuration } from "../../lib/duration";
import { useAppStore } from "../../state/store";
import styles from "./BrowsePage.module.css";

type PlayingMode = "all" | string | null;

type TrackState = "loading" | "ready" | "failed";

function InstrumentRow({ instrument, playing, onToggle, onEdit, onTrack, changed, outOfTime }: {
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
            {!take && instrument.takes.length > 0 && " · 需按新时长生成"}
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
        onClick={ready ? () => onToggle(instrument.id) : undefined}
      />

      <div className={styles.rowActions}>
        <button
          className={`${styles.playDot} ${isPlayingThis ? styles.playDotActive : ""}`}
          disabled={!ready}
          onClick={() => onToggle(playing === "all" && isPlayingThis ? "all" : instrument.id)}
          title={buttonTitle}
        >
          {isPlayingThis ? <StopIcon size={14} /> : <PlayIcon size={14} />}
        </button>
        <Button variant="ghost" onClick={() => onEdit(instrument.id)}>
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

  const [tracks, setTracks] = useState<Record<string, TrackState>>({});
  const onTrack = useCallback((url: string, state: TrackState) => {
    setTracks((prev) => prev[url] === state ? prev : { ...prev, [url]: state });
  }, []);
  useEffect(() => () => sharedAudioEngine.stop(), []);

  if (!project) {
    return (
      <div>
        <PageHeader eyebrow="CueArc" title="浏览" step="browse" />
        <div className={styles.emptyState}>在「文件」页新建或打开项目后，即可试听音轨。</div>
      </div>
    );
  }

  const ensemble = new Set<string>();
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
            <Button id="tutorial-browse" variant="primary" disabled={playing !== "all" && (loading || !ensemble.size)} onClick={() => togglePlayback("all")}>
              {playing === "all" ? <StopIcon /> : <PlayIcon />}
              {playing === "all" ? "停止" : loading ? "加载中…" : ensemble.size < playableCount ? "播放可用音轨" : "播放全部"}
            </Button>
            {playableCount > 0 && <Button disabled={!ensemble.size} onClick={() => setActivePage("output")}>去指挥 →</Button>}
          </>
        }
      />
      <div className={styles.body}>
        {project.instruments.length === 0 ? (
          <div className={styles.emptyState}>在「生成」页添加乐器并生成音轨后，即可试听。</div>
        ) : (
          project.instruments.map((inst) => (
            <InstrumentRow key={inst.id} instrument={inst} changed={!!trackChange(project, currentTake(inst))}
              outOfTime={!!currentTake(inst) && !matchesTempo(project, currentTake(inst)!)}
              playing={playing} onTrack={onTrack} onToggle={togglePlayback} onEdit={editInstrument} />
          ))
        )}
      </div>
    </div>
  );
}
