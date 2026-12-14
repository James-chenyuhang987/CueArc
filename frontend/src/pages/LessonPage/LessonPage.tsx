import { useEffect, useRef, useState } from "react";
import { AgentChat } from "../../components/AgentChat/AgentChat";
import { ConductingVideo } from "../../components/ConductingVideo/ConductingVideo";
import { Button } from "../../components/Button/Button";
import { PlayIcon } from "../../components/icons";
import { PracticeRunner } from "../../components/PracticeRunner/PracticeRunner";
import { RenderBar } from "../../components/RenderBar/RenderBar";
import { VisualLessonDemo } from "../../components/VisualLessonDemo/VisualLessonDemo";
import { DIMENSIONS, findLesson, lessonIndex, LESSONS, type Lesson } from "../../lib/teaching/curriculum";
import type { Meter } from "../../lib/teaching/patterns";
import { buildSpec } from "../../lib/teaching/piece";
import { usePracticePiece } from "../../lib/teaching/usePracticePiece";
import { useAppStore } from "../../state/store";
import styles from "./LessonPage.module.css";

function lessonQuestions(lesson: Lesson): string[] {
  const questions = ["这个动作容易在哪里出错？", "我练习时该先注意什么？"];
  if (lesson.meters.length) questions.push("每一拍朝哪个方向挥手？");
  return questions;
}

export function LessonPage() {
  const lessonId = useAppStore((s) => s.activeLessonId);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const lesson = findLesson(lessonId);

  if (!lesson) {
    return (
      <section className={styles.page}>
        <h1 className={styles.title}>请选择一节课</h1>
        <Button onClick={() => setActivePage("teach")}>课程列表</Button>
      </section>
    );
  }
  return <LessonStudy key={lesson.id} lesson={lesson} />;
}

function LessonStudy({ lesson }: { lesson: Lesson }) {
  const goBack = useAppStore((s) => s.goBack);
  const openLesson = useAppStore((s) => s.openLesson);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const hasAgentMessages = useAppStore((s) => s.agentMessages.length > 0);
  const clearAgent = useAppStore((s) => s.clearAgent);
  const hasPattern = lesson.meters.length > 0;
  const [meter, setMeter] = useState<Meter>(lesson.meters[0] ?? 4);
  const [bpm, setBpm] = useState(lesson.bpm);
  const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const pageRef = useRef<HTMLElement>(null);
  const practiceHeadingRef = useRef<HTMLHeadingElement>(null);

  // 示范速度可调。练习曲和评分始终使用教材指定的速度。
  const practice = usePracticePiece(hasPattern
    ? { kind: "spec", spec: buildSpec(lesson.music, { meter, bpm: lesson.bpm, id: lesson.id }) }
    : null);
  const idx = lessonIndex(lesson.id);
  const prev = LESSONS[idx - 2];
  const next = LESSONS[idx];

  useEffect(() => {
    pageRef.current?.closest("main")?.scrollTo({ top: 0 });
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => {
      if (preference.matches) setPlaying(false);
    };
    preference.addEventListener("change", onChange);
    return () => preference.removeEventListener("change", onChange);
  }, []);

  function goToPractice() {
    setPlaying(false);
    setPracticeOpen(true);
    requestAnimationFrame(() => {
      practiceHeadingRef.current?.focus({ preventScroll: true });
      practiceHeadingRef.current?.scrollIntoView({ block: "start" });
    });
  }

  return (
    <article className={styles.page} ref={pageRef}>
      <header className={styles.header}>
        <div className={styles.navigation}>
          <button type="button" title="返回" aria-label="返回上一页" onClick={() => goBack("teach")}>←</button>
          <span className={styles.chapter} aria-label={`单元 ${lesson.unit}，第 ${idx} 课，共 ${LESSONS.length} 课`}>
            {idx} / {LESSONS.length}
          </span>
          <button type="button" className={styles.catalog} aria-label="课程目录" onClick={() => setActivePage("teach")}>目录</button>
        </div>
        <h1 className={styles.title}>{lesson.title}</h1>
      </header>

      <section className={styles.stage} aria-label="动作示范">
        <VisualLessonDemo lesson={lesson} meter={meter} bpm={bpm} playing={playing} />
        <div className={styles.controls}>
          <Button className={styles.play} aria-label={playing ? "暂停示范" : "播放示范"}
            title={playing ? "暂停示范" : "播放示范"} onClick={() => setPlaying((p) => !p)}>
            {playing ? <span className={styles.pauseIcon} aria-hidden="true" /> : <PlayIcon size={13} />}
          </Button>
          {lesson.meters.length > 1 && (
            <div className={styles.meters} role="group" aria-label="拍号">
              {lesson.meters.map((m) => (
                <button key={m} type="button" aria-pressed={m === meter} onClick={() => setMeter(m)}>
                  {m}/4
                </button>
              ))}
            </div>
          )}
          <label className={styles.speed}>
            <input type="range" min={60} max={120} step={2} value={bpm}
              aria-label="示范速度" aria-valuetext={`${bpm} BPM`}
              onChange={(e) => setBpm(Number(e.target.value))} />
            <output>{bpm} BPM</output>
          </label>
          {hasPattern && (
            <Button variant="primary" className={styles.practiceLink}
              aria-label="摄像头跟练" aria-controls={practiceOpen ? "lesson-practice" : undefined}
              onClick={goToPractice}>跟练
            </Button>
          )}
          {lesson.id === "patterns" && (
            <Button onClick={() => setActivePage("gesture-music")}>用拍型作曲</Button>
          )}
        </div>
      </section>

      <ConductingVideo lessonId={lesson.id} />

      {practiceOpen && (
        <section className={styles.practice} id="lesson-practice">
          <h2 ref={practiceHeadingRef} tabIndex={-1} className={styles.sectionTitle}>摄像头跟练</h2>
          {practice.state === "preparing" && <RenderBar progress={practice.progress} hint="正在准备练习曲，可以先跟节拍器打拍" />}
          {practice.state === "error" && (
            <div className={styles.renderError}>
              <span>{practice.error} 可以先跟节拍器练习。</span>
              <button type="button" onClick={practice.retry}>重新准备</button>
            </div>
          )}
          <PracticeRunner key={meter} meter={meter} bpm={lesson.bpm} rubric={lesson.rubric} piece={practice.piece}
            selfCheck={lesson.id === "left-hand"} />
        </section>
      )}

      <details className={styles.references}>
        <summary>课程详情</summary>
        <div className={styles.groups}>
          <details>
            <summary>动作要点</summary>
            <div className={styles.reading}>
              <p className={styles.goal}>{lesson.goal}</p>
              <ol>{lesson.points.map((p) => <li key={p}>{p}</li>)}</ol>
              <h3>常见错误</h3>
              <ul>{lesson.pitfalls.map((p) => <li key={p}>{p}</li>)}</ul>
              <h3>动作原理</h3>
              <p>{lesson.standard}</p>
            </div>
          </details>
          <details>
            <summary>{!hasPattern ? "手位自查" : lesson.id === "left-hand" ? "双手自查" : "评分标准"}</summary>
            <div className={styles.reading}>
              {!hasPattern && <p>对镜抬手，观察每次落点是否回到同一高度。</p>}
              {lesson.rubric.map(({ dimension, weight }) => (
                <div className={styles.dimension} key={dimension}>
                  <h3>{DIMENSIONS[dimension].label}{hasPattern && lesson.id !== "left-hand" && <span>{Math.round(weight * 100)}%</span>}</h3>
                  <p>{DIMENSIONS[dimension].how}</p>
                  <p>{DIMENSIONS[dimension].basis}</p>
                </div>
              ))}
            </div>
          </details>
          <details>
            <summary>问课程助手</summary>
            <div className={styles.reading}>
              {hasAgentMessages && <button type="button" className={styles.clear} onClick={clearAgent}>清空对话</button>}
              <AgentChat suggestions={lessonQuestions(lesson)} maxHeight={280} />
            </div>
          </details>
        </div>
      </details>

      <nav className={styles.pager} aria-label="相邻课程">
        {prev && (
          <button type="button" aria-label={`上一课，${prev.title}`} title={prev.title} onClick={() => openLesson(prev.id)}>
            ← 上一课
          </button>
        )}
        {next && (
          <button type="button" className={styles.next} aria-label={`下一课，${next.title}`} title={next.title}
            onClick={() => openLesson(next.id)}>下一课 →</button>
        )}
      </nav>
    </article>
  );
}
