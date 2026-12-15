import { useEffect, useRef, useState } from "react";
import { classroomUrl, concertClipIndex, CONCERT_CLIPS, lessonFilm, observationTip } from "../../lib/teaching/lessonVideos";
import type { Meter } from "../../lib/teaching/patterns";
import styles from "./ConductingVideo.module.css";

interface Props { lessonId: string; meter: Meter }

function LocalPlayer({ file, onError }: { file: File; onError: () => void }) {
  const local = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const player = local.current;
    if (!player) return;
    const url = URL.createObjectURL(file);
    player.src = url;
    return () => {
      player.pause();
      player.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return <video ref={local} controls playsInline preload="metadata" aria-label="本地教学视频" onError={onError} />;
}

export function ConductingVideo({ lessonId, meter }: Props) {
  const film = lessonFilm(lessonId, meter);
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const [clip, setClip] = useState(() => concertClipIndex(lessonId));
  const [talk, setTalk] = useState(false);
  const [retry, setRetry] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const resource = talk ? classroomUrl(film) : CONCERT_CLIPS[clip];
  const loaded = useRef(false);
  const ready = () => { loaded.current = true; setNotice(""); };
  const select = (next: boolean) => { setTalk(next); setFile(null); setNotice(""); };
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stop = () => { if (reduced.matches || document.hidden) video.current?.pause(); };
    reduced.addEventListener("change", stop);
    document.addEventListener("visibilitychange", stop);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      document.removeEventListener("visibilitychange", stop);
      reduced.removeEventListener("change", stop);
    };
  }, []);

  useEffect(() => {
    setNotice("");
    if (offline || file) return;
    loaded.current = false;
    const id = window.setTimeout(() => {
      if (!loaded.current) setNotice("加载较慢，可重试或切换视频。");
    }, 12000);
    return () => window.clearTimeout(id);
  }, [file, resource, offline, retry]);

  return (
    <section className={styles.video} aria-label="真实指挥视频">
      <header>
        <h2>真人示范</h2>
        <div className={styles.tabs} role="group" aria-label="视频来源">
          <button type="button" aria-pressed={!file && !talk} onClick={() => select(false)}>实演</button>
          <button type="button" aria-pressed={!file && talk} onClick={() => select(true)}>讲解</button>
          <button type="button" aria-pressed={!!file} onClick={() => input.current?.click()}>本地视频</button>
        </div>
        <input type="file" accept="video/*" ref={input} hidden aria-label="选择本地教学视频" onChange={(e) => {
          const selected = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (selected) setFile(selected);
        }} />
      </header>
      <div className={styles.player}>
        {file ? (
          <LocalPlayer file={file} onError={() => setNotice("这个视频无法播放，请更换文件。")} />
        ) : offline ? (
          <p role="status">当前离线，可用本地视频对照练习。</p>
        ) : talk ? (
          <iframe key={resource + retry} title={film.teacher + " · " + film.focus}
            src={resource} referrerPolicy="strict-origin-when-cross-origin"
            allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen
            onLoad={ready} onError={() => setNotice("讲解未能加载，请重试或切换到实演。")} />
        ) : (
          <video key={resource + retry} ref={video} src={resource} aria-label="Gabriella Teychenné 指挥实演"
            playsInline loop muted controls preload="auto" autoPlay={!window.matchMedia("(prefers-reduced-motion: reduce)").matches}
            onLoadedData={ready} onError={() => {
              loaded.current = true;
              setNotice("实演暂时无法播放，可切换到讲解或本地视频。");
            }} />
        )}
      </div>
      <footer>
        {file ? <span>{file.name}</span> : talk ? <span>{film.teacher} · {film.focus}</span> :
          <div>
            <span>{observationTip(lessonId)}</span>
            <small>Gabriella Teychenné · Docuracy / CC BY-SA 4.0</small>
          </div>}
        {!file && !talk && <button type="button" onClick={() => setClip(n => (n + 1) % CONCERT_CLIPS.length)}>换片段</button>}
        {!file && (notice || talk) && <button type="button" onClick={() => setRetry(n => n + 1)}>重试</button>}
      </footer>
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
