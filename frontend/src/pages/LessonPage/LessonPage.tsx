import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentChat } from "../../components/AgentChat/AgentChat";
import { ConductingVideo } from "../../components/ConductingVideo/ConductingVideo";
import { LessonMirror } from "../../components/CameraPreview/LessonMirror";
import { usePluginEnabled } from "../../lib/plugins";
import { lessonGuide } from "../../lib/teaching/lessonGuide";
import { Button } from "../../components/Button/Button";
import { PlayIcon } from "../../components/icons";
import { PracticeRunner } from "../../components/PracticeRunner/PracticeRunner";
import { RenderBar } from "../../components/RenderBar/RenderBar";
import { VisualLessonDemo } from "../../components/VisualLessonDemo/VisualLessonDemo";
import { DemoClock } from "../../components/VisualLessonDemo/DemoClock";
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
  const [meter, setMeter] = useState<Meter>(lesson.meters[0] ?? 1);
  const videosEnabled = usePluginEnabled("conducting-videos");
  const [mirror, setMirror] = useState(false);
  const closeMirror = useCallback(() => setMirror(false), []);
  const guide = useMemo(() => lessonGuide(lesson, meter), [lesson, meter]);
  const [stepIndex, setStepIndex] = useState<number | null>(null);
  const [replay, setReplay] = useState(0);
  const step = stepIndex === null ? undefined : guide.steps[stepIndex];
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
    closeMirror();
    setPracticeOpen(true);
    requestAnimationFrame(() => {
      practiceHeadingRef.current?.focus({ preventScroll: true });
      practiceHeadingRef.current?.scrollIntoView({ block: "start" });
    });
  }

  function chooseStep(index: number | null) {
    setStepIndex(index);
    setReplay(n => n + 1);
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true);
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
        <div className={styles.top}>
          <h1 className={styles.title}>{lesson.title}</h1>
          {!practiceOpen && <div className={styles.modes} role="group" aria-label="教学模式">
            <button type="button" aria-pressed={!step} onClick={() => chooseStep(null)}>整体感知</button>
            <button type="button" aria-pressed={!!step} onClick={() => chooseStep(0)}>分步教学</button>
          </div>}
          {practiceOpen && <Button onClick={() => setPracticeOpen(false)}>返回示范</Button>}
        </div>
      </header>

      {!practiceOpen && <>
        <section className={styles.stage} aria-label="动作示范" data-split={mirror || videosEnabled}>
          <DemoClock lessonId={lesson.id} meter={meter} bpm={bpm} playing={playing} step={step} replay={replay}>
          {frame => <>
          {mirror ? <section className={styles.mirror} aria-label="对镜练习">
            <div className={styles.demoHead}>
              <h2>对镜练习</h2>
              <button type="button" onClick={closeMirror}>返回示范</button>
            </div>
            <LessonMirror bpm={bpm} onClose={closeMirror} />
          </section> : videosEnabled && <ConductingVideo lesson={lesson} meter={meter} frame={frame} bpm={bpm} step={step} />}

          <section className={styles.diagram} aria-label="手型和拍点">
            <div className={styles.demoHead}>
              <h2>手型与拍点</h2>
              {lesson.meters.length > 1 && (
                <div className={styles.meters} role="group" aria-label="拍号">
                  {lesson.meters.map((m) => (
                    <button key={m} type="button" aria-pressed={m === meter}
                      onClick={() => { if (m !== meter) { setMeter(m); if (step) chooseStep(0); } }}>
                      {m}/4
                    </button>
                  ))}
                </div>
              )}
            </div>
            <VisualLessonDemo lesson={lesson} meter={meter} bpm={bpm} frame={frame} step={step} />
            <div className={styles.controls}>
              <Button className={styles.play} aria-label={playing ? "暂停示范" : "播放示范"}
                title={playing ? "暂停示范" : "播放示范"} onClick={() => setPlaying((p) => !p)}>
                {playing ? <span className={styles.pauseIcon} aria-hidden="true" /> : <PlayIcon size={13} />}
              </Button>
              <button type="button" className={styles.repeat} onClick={() => { setReplay(n => n + 1); setPlaying(true); }}
                aria-label={step ? "重播这一步" : "从头示范"}>↺ 重播</button>
              <div className={styles.speed}>
                <input type="range" min={48} max={144} step={2} value={bpm}
                  aria-label="示范速度" aria-valuetext={`${bpm} BPM`}
                  onChange={(e) => setBpm(Number(e.target.value))} />
                <button type="button" className={styles.tempo} disabled={bpm === lesson.bpm}
                  aria-label={`恢复原速 ${lesson.bpm} BPM`} title={`恢复原速 ${lesson.bpm} BPM`}
                  onClick={() => setBpm(lesson.bpm)}>
                  {bpm !== lesson.bpm && <span aria-hidden="true">↶ </span>}{bpm} BPM
                </button>
              </div>
            </div>
          </section>
          </>}
          </DemoClock>
        </section>

        {step && stepIndex !== null && <section className={styles.steps} aria-label="动作分解">
          <div className={styles.stepList} role="group" aria-label="选择步骤">
            {guide.steps.map(({ title }, i) => (
              <button type="button" key={title} aria-pressed={stepIndex === i} onClick={() => chooseStep(i)}>
                <span>{i + 1}</span>{title}
              </button>
            ))}
          </div>
          <div className={styles.top}>
            <p aria-live="polite"><strong>{stepIndex + 1} / {guide.steps.length}</strong> {step.instruction}</p>
            <div className={styles.actions}>
              <Button disabled={stepIndex === 0} onClick={() => chooseStep(stepIndex - 1)}>上一步</Button>
              <Button variant="primary" onClick={() => chooseStep(stepIndex + 1 < guide.steps.length ? stepIndex + 1 : null)}>
                {stepIndex + 1 < guide.steps.length ? "下一步" : "连起来练"}
              </Button>
            </div>
          </div>
        </section>}

        <div className={styles.lessonActions}>
          {!mirror && <Button variant={hasPattern ? "ghost" : "primary"} onClick={() => setMirror(true)}>对镜练习</Button>}
          {hasPattern && <Button variant="primary" aria-label="摄像头跟练" onClick={goToPractice}>开始跟练</Button>}
          {lesson.id === "patterns" && <Button onClick={() => setActivePage("gesture-music")}>用拍型作曲</Button>}
        </div>
      </>}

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

      <section className={styles.why} aria-label="动作与音乐">
        <h2>为什么这样指挥</h2>
        <p>{guide.why}</p>
      </section>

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
