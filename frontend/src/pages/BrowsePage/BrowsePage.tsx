import { useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Waveform } from "../../components/Waveform/Waveform";
import { Button } from "../../components/Button/Button";
import { PlayIcon, StopIcon } from "../../components/icons";
import { roleNames } from "../../lib/musicLabels";
import type { Instrument } from "../../lib/api";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { useInstrumentTrack } from "../../lib/useInstrumentTrack";
import { currentTake, useAppStore } from "../../state/store";
import styles from "./BrowsePage.module.css";

type PlayingMode = "all" | string | null;

function InstrumentRow({ instrument, playing, onToggleSolo, onEdit }: {
  instrument: Instrument;
  playing: PlayingMode;
  onToggleSolo: (id: string) => void;
  onEdit: (id: string) => void;
}) {
  const take = currentTake(instrument);
  const { peaks, error, retry } = useInstrumentTrack(instrument.id, take, 0);
  const isPlayingThis = playing === instrument.id || playing === "all";

  return (
    <div className={styles.row}>
      <div className={styles.rowInfo}>
        <span className={styles.rowTitle}>{instrument.display_name}</span>
        {/* 加载失败时把角色换成一句话 + 重试。波形本身会退回空基线，
            不再假装还在加载 —— 那个呼吸动画的意思是「在加载」 */}
        {error ? (
          <button type="button" className={styles.rowRetry} onClick={retry}>
            音轨加载失败，重试
          </button>
        ) : (
          <span className={styles.rowRole}>{roleNames[instrument.role] ?? instrument.role}</span>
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
        onClick={take ? () => onToggleSolo(instrument.id) : undefined}
      />

      <div className={styles.rowActions}>
        <button
          className={`${styles.playDot} ${isPlayingThis ? styles.playDotActive : ""}`}
          disabled={!take}
          onClick={() => onToggleSolo(instrument.id)}
          title={playing === instrument.id ? `停止试听${instrument.display_name}` : `单独试听${instrument.display_name}`}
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

  if (!project) {
    return (
      <div>
        <PageHeader eyebrow="CueArc" title="浏览" tutorial="browse" />
        <div className={styles.emptyState}>在「文件」页新建或打开项目后，即可试听音轨。</div>
      </div>
    );
  }

  const playableCount = project.instruments.filter((i) => i.current_take_id).length;

  const toggleAll = () => {
    if (playing === "all") {
      sharedAudioEngine.stop();
      setPlaying(null);
    } else {
      sharedAudioEngine.playAll();
      setPlaying("all");
    }
  };

  const toggleSolo = (id: string) => {
    if (playing === id) {
      sharedAudioEngine.stop();
      setPlaying(null);
    } else {
      sharedAudioEngine.playOne(id);
      setPlaying(id);
    }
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
        tutorial="browse"
        meta={<span className="mono-chip">{project.instruments.length} 件乐器</span>}
        actions={
          <Button id="tutorial-browse" variant="primary" disabled={playableCount === 0} onClick={toggleAll}>
            {playing === "all" ? <StopIcon /> : <PlayIcon />}
            {playing === "all" ? "停止" : "播放全部"}
          </Button>
        }
      />
      <div className={styles.body}>
        {project.instruments.length === 0 ? (
          <div className={styles.emptyState}>在「生成」页添加乐器并生成音轨后，即可试听。</div>
        ) : (
          project.instruments.map((inst) => (
            <InstrumentRow key={inst.id} instrument={inst} playing={playing} onToggleSolo={toggleSolo} onEdit={editInstrument} />
          ))
        )}
      </div>
    </div>
  );
}
