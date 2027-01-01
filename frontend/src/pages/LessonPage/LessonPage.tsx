import { BatonLesson } from "./BatonLesson";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentChat } from "../../components/AgentChat/AgentChat";
import { ConductingVideo } from "../../components/ConductingVideo/ConductingVideo";
import { HandMirror } from "../../components/HandShapePractice/HandMirror";
import { LessonMirror } from "../../components/CameraPreview/LessonMirror";
import { usePluginEnabled } from "../../lib/plugins";
import { lessonGuide } from "../../lib/teaching/lessonGuide";
import { Button } from "../../components/Button/Button";
import { PlayIcon } from "../../components/icons";
import { PracticeRunner } from "../../components/PracticeRunner/PracticeRunner";
import { RenderBar } from "../../components/RenderBar/RenderBar";
import { VisualLessonDemo } from "../../components/VisualLessonDemo/VisualLessonDemo";
import { DemoClock } from "../../components/VisualLessonDemo/DemoClock";
import { StudyMusic } from "../../components/VisualLessonDemo/StudyMusic";
import { Listen } from "./Listen";
import { lessonFilm } from "../../lib/teaching/lessonVideos";
import { recordScore } from "../../lib/teaching/progress";
import { UNITS, rubricInfo, findLesson, LESSONS, type Lesson } from "../../lib/teaching/curriculum";
import { ADVANCED_LESSONS } from "../../lib/teaching/advanced";
import type { Meter } from "../../lib/teaching/patterns";
import { lessonSource } from "../../lib/teaching/pieceSources";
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
  const stick = useAppStore(s => s.conductMode === "baton");

  if (!lesson) {
    return (
      <section className={styles.page}>
        <h1 className={styles.title}>请选择一节课</h1>
        <Button onClick={() => setActivePage("teach")}>课程列表</Button>
      </section>
    );
  }
  if (stick) return <BatonLesson key={lesson.id} lesson={lesson} />;
  return <LessonStudy key={lesson.id} lesson={lesson} />;
}

function LessonStudy({ lesson }: { lesson: Lesson }) {
  const goBack = useAppStore((s) => s.goBack);
  const openLesson = useAppStore((s) => s.openLesson);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const hasAgentMessages = useAppStore((s) => s.agentMessages.length > 0);
  const clearAgent = useAppStore((s) => s.clearAgent);
  const [sound, setSound] = useState(false);
  const clock = useRef<AudioContext | null>(null);
  const audioClock = lesson.study && sound ? clock : undefined;
  // Keep a single audio track for a mirror take, even if the user starts
  // listening halfway through it, changes tempo, or replays the example.
  const demoContext = useRef<AudioContext | null>(null);
  const getDemoContext = useCallback(() => demoContext.current ??= new AudioContext(), []);
  const [groupFour, setGroupFour] = useState(false);
  const [soundError, setSoundError] = useState(false);
  const onSoundError = useCallback(() => { setSound(false); setSoundError(true); }, []);
  const [completed, setCompleted] = useState(false);
  const [meter, setMeter] = useState<Meter>(lesson.meters[0] ?? 1);
  const videosEnabled = usePluginEnabled("conducting-videos");
  const showExample = videosEnabled || !lessonFilm(lesson.id, meter);
  const [mirror, setMirror] = useState<"beat" | "hand" | false>(false);
  const keepAudio = sound || mirror === "beat";
  useEffect(() => {
    if (!keepAudio) return;
    return () => {
      void demoContext.current?.close().catch(() => {});
      demoContext.current = null;
    };
  }, [keepAudio]);
  const [inspect, setInspect] = useState(false);
  const mirrorRef = useRef<HTMLElement>(null);
  const closeMirror = useCallback(() => setMirror(false), []);
  const guide = useMemo(() => lessonGuide(lesson, meter), [lesson, meter]);
  const [stepIndex, setStepIndex] = useState<number | null>(null);
  const [replay, setReplay] = useState(0);
  const step = stepIndex === null ? undefined : guide.steps[stepIndex];
  const [bpm, setBpm] = useState(lesson.bpm);
  const [playing, setPlaying] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const freezeDemo = useCallback(() => setPlaying(false), []);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const pageRef = useRef<HTMLElement>(null);
  const practiceHeadingRef = useRef<HTMLHeadingElement>(null);

  // 常规拍型保留管弦乐。变速、分声部和曲子尚未就绪时用实时伴奏。
  const source = lessonSource(lesson, meter);
  const practice = usePracticePiece(source);
  const useOrchestra = !!source && bpm === lesson.bpm;
  const lessons = lesson.study ? ADVANCED_LESSONS : LESSONS;
  const chapter = lesson.study ? "进阶教学" : UNITS[lesson.unit - 1].title;
  const catalog = lesson.study ? "teach-advanced" : "teach";
  const idx = lessons.findIndex(l => l.id === lesson.id) + 1;
  const prev = lessons[idx - 2];
  const next = lessons[idx];

  useEffect(() => {
    pageRef.current?.closest("main")?.scrollTo({ top: 0 });
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => {
      if (preference.matches) setPlaying(false);
    };
    preference.addEventListener("change", onChange);
    return () => preference.removeEventListener("change", onChange);
  }, []);

  function openMirror() {
    setMirror(setup || inspect ? "hand" : "beat");
    requestAnimationFrame(() => {
      mirrorRef.current?.focus({ preventScroll: true });
      mirrorRef.current?.scrollIntoView({ block: "nearest" });
    });
  }

  function goToPractice() {
    setGroupFour(false);
    setCompleted(false);
    setSound(false);
    setPlaying(false);
    closeMirror();
    setPracticeOpen(true);
    requestAnimationFrame(() => {
      practiceHeadingRef.current?.focus({ preventScroll: true });
      practiceHeadingRef.current?.scrollIntoView({ block: "start" });
    });
  }

  function chooseStep(index: number | null) {
    setGroupFour(false);
    setInspect(index === 0);
    // 换步骤时丢弃旧的定格画面和拍点，避免把两个动作合在一起评分。
    closeMirror();
    setStepIndex(index);
    setReplay(n => n + 1);
    setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  const setup = !!step && step.from === step.to;
  const showHand = mirror ? mirror === "hand" : inspect;
  const canChallenge = !step && lesson.unit === 1 && meter !== 1;
  const finale = lesson.id === "finale";
  const showResultLink = practiceOpen && completed;
  const assessBeats = !step && lesson.hands === "right" && !lesson.study && lesson.id !== "tempo-change";
  return (
    <article className={styles.page} ref={pageRef}>
      <header className={styles.header}>
        <div className={styles.navigation}>
          <button type="button" title="返回" aria-label="返回上一页" onClick={() => goBack(catalog)}>←</button>
          <span className={styles.chapter} aria-label={`${chapter}，第 ${idx} 课，共 ${lessons.length} 课`}>
            {chapter}　·　{idx} / {lessons.length}
          </span>
          <button type="button" className={styles.catalog} aria-label="课程目录" onClick={() => setActivePage(catalog)}>目录</button>
        </div>
        <div className={styles.top}>
          <h1 className={styles.title}>{lesson.title}</h1>
          {!practiceOpen && <div className={styles.modes} role="group" aria-label="教学模式">
            <button type="button" aria-pressed={!step} onClick={() => { if (step) chooseStep(null); }}>整体感知</button>
            <button type="button" aria-pressed={!!step} onClick={() => { if (!step) chooseStep(0); }}>分步教学</button>
          </div>}
          {practiceOpen && <Button onClick={() => { setPracticeOpen(false); setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches); }}>返回示范</Button>}
        </div>
      </header>

      {!practiceOpen && <>
        <div className={styles.intro}>
          <span data-role={lesson.hands}>{lesson.hands === "left" ? "左手单练" : lesson.hands === "right" ? "右手打拍" : "双手配合"}</span>
          <p aria-live="polite">{groupFour ? "同一段四拍旋律，只在一、三落手。每一挥带过两拍。" : step?.instruction ?? lesson.goal}</p>
          {!step && lesson.id === "two-beat" && <button type="button" className={styles.listen}
            aria-pressed={groupFour} onClick={() => {
              setGroupFour(!groupFour); setPlaying(true); setSoundError(false); setSound(true); setReplay(n => n + 1);
            }}>{groupFour ? "回到二拍" : "四拍合二"}</button>}
          {!setup && <button type="button" aria-pressed={sound} className={styles.listen}
            onClick={() => { setSoundError(false); setSound(!sound); if (!sound) { setPlaying(true); setReplay(n => n + 1); } }}>
            {sound ? "关闭伴奏" : "♫ 听示范"}
          </button>}
          {soundError && <small role="status">无法播放声音，请检查浏览器的音频设置。</small>}
        </div>
        <section className={styles.stage} aria-label="动作示范" data-split={!!mirror || showExample}>
          <DemoClock lessonId={lesson.id} meter={meter} bpm={bpm} playing={playing} step={step} replay={replay} audioClock={audioClock}>
          {frame => <>
          {sound && <Listen groupFour={groupFour} lesson={lesson} meter={meter} step={step} frame={frame} bpm={bpm}
            onError={onSoundError} audioClock={audioClock} getContext={getDemoContext} />}
          {mirror ? <section ref={mirrorRef} tabIndex={-1} className={styles.mirror} aria-label="对镜练习">
            <div className={styles.demoHead}>
              {setup ? <h2>手型对照</h2> : (
                <div className={styles.meters} role="group" aria-label="对镜模式">
                  <button type="button" aria-pressed={mirror === "hand"} onClick={() => setMirror("hand")}>手型对照</button>
                  <button type="button" aria-pressed={mirror === "beat"} onClick={() => {
                    if (mirror !== "beat") {
                      setMirror("beat");
                      setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
                    }
                  }}>动作练习</button>
                </div>
              )}
              <button type="button" onClick={closeMirror}>返回示范</button>
            </div>
            {mirror === "hand" ? <HandMirror onClose={closeMirror} onFreeze={freezeDemo} /> :
              <LessonMirror key={meter} bpm={bpm} hands={lesson.hands}
                assessBeats={assessBeats} onClose={closeMirror} getContext={getDemoContext} onReview={freezeDemo} />}
          </section> : lesson.study ? <StudyMusic study={lesson.study} step={step} frame={frame} />
            : showExample && <ConductingVideo localEnabled={videosEnabled} lesson={lesson} meter={meter} frame={frame} bpm={bpm} step={step} inspect={inspect} />}

          <section className={styles.diagram} aria-label="手型和拍点">
            <div className={styles.demoHead}>
              <h2>手型与拍点</h2>
              {!mirror && !setup && <button type="button" className={styles.inspect}
                onClick={() => setInspect(!inspect)}>
                {inspect ? "看完整轨迹" : "手型拆解"}
              </button>}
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
            <VisualLessonDemo inspect={showHand} lesson={lesson} meter={meter} bpm={bpm} frame={frame} step={step} />
            <div className={styles.controls}>
              {setup && frame.progress === 1 ? <span className={styles.held}>定格</span> : (
                <Button className={styles.play} aria-label={playing ? "暂停示范" : "播放示范"}
                  title={playing ? "暂停示范" : "播放示范"} onClick={() => setPlaying((p) => !p)}>
                  {playing ? <span className={styles.pauseIcon} aria-hidden="true" /> : <PlayIcon size={13} />}
                </Button>
              )}
              <button type="button" className={styles.repeat} onClick={() => { setReplay(n => n + 1); setPlaying(true); }}
                aria-label={setup ? "重播手型" : step ? "重播这一步" : "从头示范"}>↺ {setup ? "重播手型" : "重播"}</button>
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
            <p><strong>{stepIndex + 1} / {guide.steps.length}</strong> {step.title}</p>
            <div className={styles.actions}>
              <Button disabled={stepIndex === 0} onClick={() => chooseStep(stepIndex - 1)}>上一步</Button>
              <Button variant="primary" onClick={() => chooseStep(stepIndex + 1 < guide.steps.length ? stepIndex + 1 : null)}>
                {stepIndex + 1 < guide.steps.length ? "下一步" : "连起来练"}
              </Button>
            </div>
          </div>
        </section>}

        <div className={styles.lessonActions} role="group" aria-label="本课练习">
          {!mirror && <Button onClick={openMirror}>对镜练习</Button>}
          <Button variant="primary" onClick={goToPractice}>
            {finale ? "开始演出" : step ? "整课跟练" : "开始跟练"}
          </Button>
          {canChallenge && <Button onClick={() => setActivePage("gesture-music")}>拍型挑战</Button>}
        </div>
      </>}

      {practiceOpen && (
        <section className={styles.practice} id="lesson-practice">
          <h2 ref={practiceHeadingRef} tabIndex={-1} className={styles.sectionTitle}>{finale ? "毕业演出" : "摄像头跟练"}</h2>
          {useOrchestra && practice.state === "preparing" && <RenderBar progress={practice.progress} hint="正在准备练习曲，可以先跟钢琴伴奏打拍" />}
          {useOrchestra && practice.state === "error" && (
            <div className={styles.renderError}>
              <span>{practice.error} 可以先跟钢琴伴奏练习。</span>
              <button type="button" onClick={practice.retry}>重新准备</button>
            </div>
          )}
          <PracticeRunner key={meter} meter={meter} bpm={bpm} rubric={lesson.rubric}
            lesson={lesson} targetBars={lesson.music.bars}
            piece={useOrchestra ? practice.piece : null}
            onComplete={score => { recordScore(lesson.id, score); setCompleted(true); }}
            onScored={score => { if (!score) setCompleted(false); }} />
          {completed && <div className={styles.lessonActions}>
            {next ? <Button variant="primary" onClick={() => openLesson(next.id)}>下一课 · {next.title} →</Button>
              : <Button variant="primary" onClick={() => setActivePage(catalog)}>{lesson.study ? "回到进阶教学" : "演出完成 · 回到课程"}</Button>}
          </div>}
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
            <summary>评分标准</summary>
            <div className={styles.reading}>
              {lesson.rubric.map(({ dimension, weight }) => (
                <div className={styles.dimension} key={dimension}>
                  <h3>{rubricInfo(lesson, dimension).label}<span>{Math.round(weight * 100)}%</span></h3>
                  <p>{rubricInfo(lesson, dimension).how}</p>
                  <p>{rubricInfo(lesson, dimension).basis}</p>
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
        {next && !showResultLink && (
          <button type="button" className={styles.next} aria-label={`下一课，${next.title}`} title={next.title}
            onClick={() => openLesson(next.id)}>下一课 · {next.title} →</button>
        )}
        {!next && !(showResultLink && lesson.study) && <button type="button" className={styles.next} onClick={() => setActivePage("teach-advanced")}>
          {lesson.study ? "回到进阶教学" : "进入进阶教学 →"}
        </button>}
      </nav>
    </article>
  );
}
