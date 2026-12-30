import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bindMediaVolume } from "../../lib/volume";
import { clearPracticeVideo, usePracticeVideo, type PracticeClip } from "../../lib/camera/practiceVideo";
import { Button } from "../Button/Button";
import styles from "./PracticeReplay.module.css";

function Player({ clip, close }: { clip: PracticeClip; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [speed, setSpeed] = useState(1);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const modal = dialog.current!, player = video.current!;
    const url = URL.createObjectURL(clip.video);
    const unbind = bindMediaVolume(player);
    player.src = url;
    modal.showModal();
    return () => {
      unbind();
      player.pause();
      player.removeAttribute("src");
      player.load();
      URL.revokeObjectURL(url);
      modal.close();
    };
  }, [clip]);

  return createPortal(<dialog className={styles.dialog} ref={dialog} aria-label="练习录像" onCancel={close}>
    <header><strong>{clip.title} · 上次练习</strong><Button onClick={close}>关闭</Button></header>
    <video ref={video} controls playsInline autoPlay controlsList="nodownload noplaybackrate"
      aria-label="练习录像回放" onError={() => setFailed(true)} />
    {clip.audioUnavailable && <p role="status">本次未能录入伴奏，仅回放画面。</p>}
    {failed && <p role="alert">这段录像无法播放，请检查浏览器的视频支持。</p>}
    <footer>
      <div role="group" aria-label="播放速度">
        {[.5, .75, 1].map(rate => <button type="button" key={rate} aria-pressed={rate === speed}
          onClick={() => { video.current!.playbackRate = rate; setSpeed(rate); }}>{rate}×</button>)}
      </div>
      <Button variant="danger" onClick={() => { close(); clearPracticeVideo(); }}>删除录像</Button>
    </footer>
  </dialog>, document.body);
}

export function PracticeReplay({ active, manual = false, onReview }: { active: boolean; manual?: boolean; onReview?: () => void }) {
  const { enabled, clip, status } = usePracticeVideo();
  const [open, setOpen] = useState(false);
  if (typeof MediaRecorder === "undefined") return <small className={styles.note}>当前浏览器不支持录像，仍可正常练习。</small>;
  return <div className={styles.wrap}>
    {!active && clip && <Button className={styles.review} onClick={() => { onReview?.(); setOpen(true); }}>
      <span aria-hidden="true">▷</span> 回看录像
    </Button>}
    {!active && open && clip && <Player clip={clip} close={() => setOpen(false)} />}
    {!active && !manual && <label>
      <input type="checkbox" checked={enabled} onChange={e => e.target.checked ? usePracticeVideo.setState({ enabled: true }) : clearPracticeVideo(false)} />
      自动录像
      <span>含伴奏 · 不录麦克风 · 本地仅留上次</span>
    </label>}
    {status !== "idle" && <small role="status" className={styles.note} data-status={status}>
      {{ recording: "本地录像中", paused: "录像已暂停", finishing: "正在整理录像…", failed: "本次录像不可用，练习和评分不受影响。" }[status]}
    </small>}
  </div>;
}
