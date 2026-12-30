import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bindMediaVolume } from "../../lib/volume";
import { canSwapFilm, filmBuffered, filmCue, filmPlayback, lessonFilm, type DemoFrame, type FilmCue, type LessonFilm } from "../../lib/teaching/lessonVideos";
import type { Lesson } from "../../lib/teaching/curriculum";
import type { Meter } from "../../lib/teaching/patterns";
import type { LessonStep } from "../../lib/teaching/lessonGuide";
import { RightHandDemo, TechniqueDetail } from "./TechniqueDetail";
import styles from "./ConductingVideo.module.css";

interface Props {
  lesson: Lesson;
  meter: Meter;
  frame: DemoFrame;
  bpm: number;
  step?: LessonStep;
  inspect?: boolean;
  localEnabled?: boolean;
}

function LocalPlayer({ file }: { file: File }) {
  const local = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const player = local.current;
    if (!player) return;
    setFailed(false);
    const url = URL.createObjectURL(file);
    const unbind = bindMediaVolume(player);
    player.src = url;
    return () => {
      unbind();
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

function SyncedPlayer({ film, cue, restart, continuous, offline, onFallback }: {
  film: LessonFilm; cue: FilmCue; restart: number; continuous: boolean; offline: boolean;
  onFallback: (reason: string) => void;
}) {
  const first = useRef<HTMLVideoElement>(null);
  const second = useRef<HTMLVideoElement>(null);
  const [alternate, setAlternate] = useState(false);
  const [preload, setPreload] = useState(false);
  const [blending, setBlending] = useState(false);
  const ref = alternate ? second : first;
  const standby = alternate ? first : second;
  const previous = useRef<FilmCue | null>(null);
  const nextCorrection = useRef(-Infinity);
  // Decode a few hidden frames before a continuous three-beat loop turns.
  // A decoder started on the visible downbeat can hold that pose for 100 ms.
  // A bundled loop can start at frame zero, with no hidden lead-in.
  const lead = continuous && cue.steady ? Math.min(.24, restart) : 0;
  const parkAt = restart - lead;
  const warming = useRef<HTMLVideoElement | null>(null);
  // Two framings share the decoder but have different loop markers.
  useLayoutEffect(() => {
    previous.current = null;
    nextCorrection.current = -Infinity;
    setBlending(false);
  }, [film]);
  const pendingPlay = useRef<Promise<void> | null>(null);
  const [status, setStatus] = useState<PlayerStatus>("loading");
  const failed = status === "error" || status === "blocked";
  const disconnected = offline && (!preload || failed);
  const reason = disconnected ? "当前离线" : status === "error" ? "视频暂不可用" : status === "slow" ? "视频加载较慢"
    : film.bufferLoop && status === "loading" ? "真人示范缓冲中" : "";
  useLayoutEffect(() => { onFallback(reason); }, [reason, onFallback]);

  // These clips are short. Let the current stream fill first, rather than
  // competing for bandwidth with a second decoder on slow connections.
  function checkBuffer() {
    const player = ref.current;
    if (!player || !filmBuffered(film, player.buffered)) return;
    if (!preload) setPreload(true);
    else if (status !== "ready") follow();
  }

  // Prepare the next landing off screen only after the primary stream is
  // playable. If preloading fails, the active video still works by itself.
  function prepare() {
    const player = standby.current;
    if (blending || !player || warming.current === player || player.readyState < 1 || player.error || player.seeking) return;
    if (!player.paused) player.pause();
    if (Math.abs(player.currentTime - parkAt) > .025) player.currentTime = parkAt;
  }
  useLayoutEffect(() => {
    if (!preload || blending) return;
    // Let the active decoder present its first frames before asking the
    // previous decoder to seek. Cancel if the user changes steps meanwhile.
    if (typeof window.requestIdleCallback === "function") {
      const job = window.requestIdleCallback(prepare, { timeout: 240 });
      return () => window.cancelIdleCallback(job);
    }
    const timer = window.setTimeout(prepare, 32);
    return () => window.clearTimeout(timer);
  }, [alternate, parkAt, preload, blending]);
  useEffect(() => {
    if (!blending) return;
    const id = window.setTimeout(() => setBlending(false), 260);
    return () => window.clearTimeout(id);
  }, [blending]);

  function follow() {
    const player = ref.current;
    const next = standby.current;
    const remaining = film.marks[film.marks.length - 1][1] - cue.time;
    const warm = lead > 0 && cue.rate > 0 && remaining <= lead + .045 * cue.rate;
    if (warming.current && (!player || failed || !cue.rate || previous.current?.revision !== cue.revision)) {
      warming.current.pause();
      warming.current = null;
      prepare();
    }
    if (!player || failed) return;
    if (!cue.rate && !player.paused) player.pause();
    // The excerpts start in the middle of the file. Seeking farther
    // ahead on every buffering delay can freeze the lesson for many beats.
    // Keep the synchronized hand visible while the browser fills this loop.
    if (film.bufferLoop && player.networkState === player.NETWORK_LOADING && !filmBuffered(film, player.buffered)) {
      if (!player.paused) player.pause();
      if (status === "ready") setStatus("loading");
      previous.current = null;
      return;
    }
    // An alternate decoder may have only a handful of frames even if the
    // original is fully loaded. Never replace a playing clip with that stream.
    const standbyReady = preload && !blending && next && next.readyState >= 3 && !next.seeking && !next.error;
    if (standbyReady && canSwapFilm(cue, previous.current, next.currentTime) &&
        (!film.bufferLoop || filmBuffered(film, next.buffered))) {
      warming.current = null;
      player.pause();
      // Dissolve only across matching landings. A manual replay or a new
      // instructional step must show its own starting pose immediately.
      if (continuous && previous.current?.revision === cue.revision && cue.loop > previous.current.loop &&
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setBlending(true);
      previous.current = cue;
      pendingPlay.current = null;
      setAlternate(!alternate);
      return;
    }
    if (warming.current && !warm) {
      warming.current = null;
      prepare();
    }
    if (warm && standbyReady && (warming.current === next ||
        Math.abs(next.currentTime - parkAt) < .025 && filmBuffered(film, next.buffered, lead))) {
      if (Math.abs(next.playbackRate - cue.rate) > .001) next.playbackRate = cue.rate;
      if (warming.current !== next) {
        warming.current = next;
        void next.play().catch(() => { if (warming.current === next) warming.current = null; });
      }
    }
    if (player.readyState < 2 || player.seeking) return;
    // While the first clip is buffering, the diagram already works. Browsers
    // which suspend preloading can start immediately from the available data.
    if (status === "loading" && cue.rate && !preload && player.networkState === player.NETWORK_LOADING) return;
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
      if (action.rate && Math.abs(player.playbackRate - action.rate) > (cue.steady ? .001 : .025)) player.playbackRate = action.rate;
      if (action.rate && player.paused && !pendingPlay.current) {
        const attempt = player.play();
        pendingPlay.current = attempt;
        void attempt.catch(error => {
          if (pendingPlay.current !== attempt || ref.current !== player || error.name === "AbortError") return;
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
  useLayoutEffect(follow, [film, cue.time, cue.rate, cue.loop, cue.revision, status, alternate, preload]);
  useEffect(() => {
    if (status !== "loading" || disconnected) return;
    const id = window.setTimeout(() => setStatus("slow"), 8000);
    return () => window.clearTimeout(id);
  }, [status, disconnected]);
  useEffect(() => {
    const a = first.current, b = second.current;
    return () => { warming.current = null; a?.pause(); b?.pause(); };
  }, [disconnected]);
  useEffect(() => {
    if (disconnected) {
      previous.current = null;
      pendingPlay.current = null;
      setPreload(false);
      setAlternate(false);
      setStatus("loading");
    }
  }, [disconnected]);
  if (disconnected) return null;
  return <>
    {[first, second].map((slot, index) => {
      const active = slot === ref;
      return <video key={index} ref={slot} src={index === 0 || preload ? film.src : undefined}
        aria-label={active ? film.focus + " · 右手徒手示范（镜像）" : undefined} aria-hidden={!active}
        className={styles.mirrored} data-ready={active && status === "ready"}
        data-outgoing={!active && blending && status === "ready"} playsInline muted preload="auto"
        onLoadedData={active ? follow : prepare} onCanPlay={active ? follow : prepare}
        onCanPlayThrough={active ? checkBuffer : undefined}
        onProgress={active ? checkBuffer : undefined}
        onSuspend={active ? follow : undefined}
        onSeeked={active ? follow : prepare}
        onError={active ? () => setStatus("error") : undefined} />;
    })}
    {status !== "ready" && !reason && <div className={styles.message} role="status">
      <p>{status === "blocked" ? "浏览器已暂停自动播放。" : "正在加载徒手示范…"}</p>
      {status === "blocked" && <button type="button" onClick={() => {
        const player = ref.current;
        if (!player) return;
        setStatus("loading");
        player.play().then(() => { if (!cue.rate) player.pause(); }).catch(() => setStatus("error"));
      }}>播放视频</button>}
    </div>}
  </>;
}

export function ConductingVideo({ lesson, meter, frame, bpm, step, inspect, localEnabled = true }: Props) {
  const duple = lesson.id === "two-beat" && meter === 2;
  const [wide, setWide] = useState(true);
  const film = lessonFilm(lesson.id, meter, duple && wide);
  const restart = useMemo(() => film ? filmCue(film,
    { beat: step?.from ?? film.start, playing: false, progress: 0 }, lesson.id, meter, bpm, step).time : 0,
  [film, lesson.id, meter, bpm, step]);
  const [browserOffline, setOffline] = useState(() => navigator.onLine === false);
  // The desktop server can still serve bundled clips without internet access.
  const offline = browserOffline && !film?.src.startsWith("/");
  const [retry, setRetry] = useState(0);
  const [fallback, setFallback] = useState("");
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
  const title = film ? (fallback ? "右手示范" : film.generated ? "生成示范" : "真人示范") : lesson.hands === "both" ? "双手分工" : lesson.hands === "left" ? "左手示范"
    : lesson.id === "one-beat" ? "小节内的三拍" : "触感对比";
  return (
    <section className={styles.video} aria-label={file ? "本地对照" : title}>
      <header>
        <h2>{file ? "本地对照" : title}</h2>
        {duple && !file && <div className={styles.framing} role="group" aria-label="示范挥幅">
          <button type="button" aria-pressed={!wide} onClick={() => setWide(false)}>原幅</button>
          <button type="button" aria-pressed={wide} onClick={() => setWide(true)}>大挥幅</button>
        </div>}
        {localEnabled && <div className={styles.tabs}>
          {file && <button type="button" onClick={() => setFile(null)}>返回示范</button>}
          <button type="button" onClick={() => input.current?.click()}>{file ? "更换视频" : "本地视频"}</button>
        </div>}
        <input type="file" accept="video/*" ref={input} hidden aria-label="选择本地教学视频" onChange={(e) => {
          const selected = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (selected) setFile(selected);
        }} />
      </header>
      <div className={styles.player} data-wide={duple && wide && !file} data-diagram={(!film || !!fallback) && !file}>
        {file ? <LocalPlayer file={file} />
          : !film ? <TechniqueDetail lesson={lesson} frame={frame} step={step} inspect={inspect} />
          : <SyncedPlayer key={film.src + retry} film={film} restart={restart} continuous={!step} offline={offline}
            cue={filmCue(film, frame, lesson.id, meter, bpm, step)} onFallback={setFallback} />}
        {film && !file && fallback && <RightHandDemo lesson={lesson} meter={meter} frame={frame} step={step} wide={duple && wide} />}
      </div>
      {(file || film) && <footer>
        {file ? <span>{file.name} · 独立播放</span>
          : fallback ? <>
            <span role="status">{fallback} · 同步动图</span>
            {!offline && fallback !== "真人示范缓冲中" && <button type="button" onClick={() => setRetry(n => n + 1)}>重试视频</button>}
          </> : film && <>
            <span>{film.focus} · {step && step.from === step.to ? "手型定格" : "镜像跟练"}{duple && wide ? " · 练习时小幅即可" : ""}</span>
            <small>{film.generated ? "本地生成示范" : "Organists Online"}</small>
          </>}
      </footer>}
    </section>
  );
}
