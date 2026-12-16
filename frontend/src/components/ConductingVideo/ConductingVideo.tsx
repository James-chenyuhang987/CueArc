import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { filmCue, filmPlayback, lessonFilm, type DemoFrame, type FilmCue, type LessonFilm } from "../../lib/teaching/lessonVideos";
import type { Lesson } from "../../lib/teaching/curriculum";
import type { Meter } from "../../lib/teaching/patterns";
import type { LessonStep } from "../../lib/teaching/lessonGuide";
import { TechniqueDetail } from "./TechniqueDetail";
import styles from "./ConductingVideo.module.css";

interface Props {
  lesson: Lesson;
  meter: Meter;
  frame: DemoFrame;
  bpm: number;
  step?: LessonStep;
}

function LocalPlayer({ file }: { file: File }) {
  const local = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const player = local.current;
    if (!player) return;
    setFailed(false);
    const url = URL.createObjectURL(file);
    player.src = url;
    return () => {
      player.pause();
      player.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return <>
    <video ref={local} controls playsInline preload="metadata" aria-label="本地教学视频" onError={() => setFailed(true)} />
    {failed && <p role="status">这个视频无法播放，请更换文件。</p>}
  </>;
}

type PlayerStatus = "loading" | "slow" | "ready" | "blocked" | "error";

function SyncedPlayer({ film, cue, retry }: { film: LessonFilm; cue: FilmCue; retry: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const previous = useRef<FilmCue | null>(null);
  const nextCorrection = useRef(-Infinity);
  const pendingPlay = useRef<Promise<void> | null>(null);
  const [status, setStatus] = useState<PlayerStatus>("loading");
  const failed = status === "error" || status === "blocked";

  function follow() {
    const player = ref.current;
    if (!player || failed) return;
    if (!cue.rate && !player.paused) player.pause();
    if (player.readyState < 2 || player.seeking) return;
    const now = performance.now();
    const action = filmPlayback(cue, previous.current, player.currentTime, now >= nextCorrection.current);
    previous.current = cue;
    try {
      if (action.seek) {
        nextCorrection.current = now + 850;
        player.currentTime = cue.time;
        return;
      } else if (status !== "ready") {
        setStatus("ready");
      }
      if (action.rate && Math.abs(player.playbackRate - action.rate) > .012) player.playbackRate = action.rate;
      if (action.rate && player.paused && !pendingPlay.current) {
        const attempt = player.play();
        pendingPlay.current = attempt;
        void attempt.catch(error => {
          if (ref.current !== player || error.name === "AbortError") return;
          setStatus(error.name === "NotAllowedError" ? "blocked" : "error");
        }).finally(() => {
          if (pendingPlay.current === attempt) pendingPlay.current = null;
        });
      }
    } catch {
      player.pause();
      setStatus("error");
    }
  }
  useLayoutEffect(follow, [cue.time, cue.rate, cue.loop, cue.revision, status]);
  useEffect(() => {
    if (status !== "loading") return;
    const id = window.setTimeout(() => setStatus("slow"), 12000);
    return () => window.clearTimeout(id);
  }, [status]);
  useEffect(() => {
    const player = ref.current;
    return () => { player?.pause(); };
  }, []);
  return <>
    <video ref={ref} src={film.src} aria-label={film.focus + " · 右手徒手示范（镜像）"}
      className={styles.mirrored} data-ready={status === "ready"} playsInline muted preload="auto"
      onLoadedData={follow} onCanPlay={follow} onSeeked={follow}
      onError={() => setStatus("error")} />
    {status !== "ready" && <div className={styles.message} role="status">
      <p>{status === "loading" ? "正在加载徒手示范…" : status === "slow" ? "加载较慢，可以先跟着动画练习。"
        : status === "blocked" ? "浏览器已暂停自动播放。" : "暂时无法播放，仍可跟着动画练习。"}</p>
      {status === "blocked" ? <button type="button" onClick={() => {
        const player = ref.current;
        if (!player) return;
        setStatus("loading");
        player.play().then(() => { if (!cue.rate) player.pause(); }).catch(() => setStatus("error"));
      }}>播放视频</button> : status !== "loading" && <button type="button" onClick={retry}>重试</button>}
    </div>}
  </>;
}

export function ConductingVideo({ lesson, meter, frame, bpm, step }: Props) {
  const film = lessonFilm(lesson.id, meter);
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const [retry, setRetry] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const title = film ? "真人示范" : lesson.id === "left-hand" ? "双手分工" : "力度变化";
  return (
    <section className={styles.video} aria-label={file ? "本地对照" : title}>
      <header>
        <h2>{file ? "本地对照" : title}</h2>
        <div className={styles.tabs}>
          {file && <button type="button" onClick={() => setFile(null)}>返回示范</button>}
          <button type="button" onClick={() => input.current?.click()}>{file ? "更换视频" : "本地视频"}</button>
        </div>
        <input type="file" accept="video/*" ref={input} hidden aria-label="选择本地教学视频" onChange={(e) => {
          const selected = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (selected) setFile(selected);
        }} />
      </header>
      <div className={styles.player} data-diagram={!film && !file}>
        {file ? <LocalPlayer file={file} />
          : !film ? <TechniqueDetail lesson={lesson} frame={frame} step={step} />
          : offline ? <p role="status">当前离线，可看动画或选择本地视频。</p>
          : <SyncedPlayer key={film.src + retry} film={film}
            cue={filmCue(film, frame, lesson.id, meter, bpm, step)} retry={() => setRetry(n => n + 1)} />}
      </div>
      <footer>
        {file ? <span>{file.name} · 独立播放</span>
          : film ? <>
            <span>{film.focus} · {step && step.from === step.to ? "手型定格" : "镜像跟练"}</span>
            <small>Organists Online</small>
          </> : <span>{lesson.id === "left-hand" ? "右手稳拍，左手轻提示。" : "手腕画的弧线越宽，力度越强。"}</span>}
      </footer>
    </section>
  );
}
