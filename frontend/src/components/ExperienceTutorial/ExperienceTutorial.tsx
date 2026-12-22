import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { staticSite } from "../../lib/site";
import { projectSteps, resumeStep, stepDestination, trackCount, type ProjectStep } from "../../lib/projectFlow";
import { useAppStore } from "../../state/store";
import { CloseIcon, PlayIcon, StopIcon } from "../icons";
import { TutorialDemo } from "./TutorialDemo";
import styles from "./ExperienceTutorial.module.css";

function MusicMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M8 17V7l12-3v11M8 10l12-3" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <g fill="currentColor">
        <ellipse cx="5.4" cy="17.6" rx="3.5" ry="2.7" transform="rotate(-22 5.4 17.6)" />
        <ellipse cx="17.4" cy="15.4" rx="3.5" ry="2.7" transform="rotate(-22 17.4 15.4)" />
        <path d="M4 1q.3 3 3 3-2.7.2-3 3-.3-2.8-3-3 2.7 0 3-3Z" />
      </g>
    </svg>
  );
}

function LauncherContent({ live = false }: { live?: boolean }) {
  return <>
    <svg className={styles.rim} aria-hidden="true" width="100%" height="100%">
      <rect width="100%" height="100%" rx="10" pathLength="100" />
      <rect width="100%" height="100%" rx="10" pathLength="100" />
    </svg>
    {live ? <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 19 19 3M5 21l4-4M3 9a7 7 0 0 1 6-6M6 10a5 5 0 0 1 4-4M14 20a8 8 0 0 0 7-7M14 17a5 5 0 0 0 4-4"
        stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg> : <MusicMark />}
    <span>{live ? "现场指挥" : "创作与指挥"}</span>
    <svg width="13" height="13" viewBox="0 0 14 14" className={styles.arrow} aria-hidden="true">
      <path d="m5 2 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  </>;
}

export function LiveLauncher() {
  const active = useAppStore(s => s.activePage === "live");
  const setActivePage = useAppStore(s => s.setActivePage);
  return <button type="button" className={styles.launcher} data-sidebar data-live
    aria-current={active ? "page" : undefined} title="现场指挥" onClick={() => setActivePage("live")}>
    <LauncherContent live />
  </button>;
}

export function ExperienceTutorial({ sidebar = false }: { sidebar?: boolean }) {
  const [open, setOpen] = useState(false);
  const activePage = useAppStore((s) => s.activePage);
  const current = projectSteps.find((s) => s.id === activePage);
  return (
    <>
      <button type="button" className={styles.launcher} data-sidebar={sidebar || undefined}
        aria-haspopup="dialog" aria-expanded={open} aria-current={current ? "true" : undefined}
        title="创作与指挥" onClick={() => setOpen(true)}>
        <LauncherContent />
      </button>
      {open && createPortal(
        <TutorialDialog initialStep={current?.id} onDismiss={() => setOpen(false)} />, document.body,
      )}
    </>
  );
}

function TutorialDialog({ initialStep, onDismiss }: { initialStep?: ProjectStep; onDismiss: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const project = useAppStore((s) => s.project);
  const mode = useAppStore((s) => s.conductMode);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const [index, setIndex] = useState(() => projectSteps.findIndex((s) => s.id === (initialStep ?? resumeStep(project))));
  const [playing, setPlaying] = useState(true);
  const [tour, setTour] = useState(false);
  const step = projectSteps[index];
  const phone = step.id === "output" && mode === "stage";
  const count = trackCount(project);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('button[aria-current="step"]')?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const stopTour = () => { if (motion.matches) setTour(false); };
    const pause = () => { if (document.hidden) setPlaying(false); };
    motion.addEventListener("change", stopTour);
    document.addEventListener("visibilitychange", pause);
    return () => {
      motion.removeEventListener("change", stopTour);
      document.removeEventListener("visibilitychange", pause);
    };
  }, []);

  const visit = (page: ProjectStep, anchor?: string) => {
    onDismiss();
    setActivePage(page);
    requestAnimationFrame(() => {
      const target = (anchor ? document.getElementById(anchor) : null) ?? document.getElementById(`tutorial-${page}`);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    });
  };

  // 连播时主操作保持不动，避免刚要点击就换成另一页。
  const destination = tour ? resumeStep(project) : stepDestination(step.id, project);
  const action = tour || destination === step.id ? projectSteps.find((item) => item.id === destination)!.action
    : destination === "file" ? "先创建项目"
    : destination === "formation" ? (project?.formation ? "先应用配器" : "先选配器")
    : "先生成音轨";
  const showLibrary = destination === "file";

  return (
    <dialog ref={dialogRef} aria-labelledby="project-guide-title" className={styles.dialog}
      onCancel={(event) => { event.preventDefault(); onDismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onDismiss(); }}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <h2 id="project-guide-title"><MusicMark />创作与指挥</h2>
          <button type="button" className={styles.tour} aria-pressed={tour}
            onClick={() => {
              if (!tour) { setIndex(0); setPlaying(true); }
              setTour(!tour);
            }}>
            {tour ? <StopIcon size={14} /> : <PlayIcon size={14} />}
            {tour ? "结束连播" : "连播五步"}
          </button>
          <button type="button" className={styles.iconButton} aria-label="关闭流程" onClick={onDismiss}>
            <CloseIcon size={15} />
          </button>
        </header>
        <div className={styles.body}>
          <nav className={styles.steps} aria-label="创作步骤"
            onKeyDown={(event) => {
              const delta = ["ArrowDown", "ArrowRight"].includes(event.key) ? 1
                : ["ArrowUp", "ArrowLeft"].includes(event.key) ? -1 : 0;
              if (!delta) return;
              event.preventDefault();
              const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
              const next = (buttons.indexOf(event.target as HTMLButtonElement) + delta + buttons.length) % buttons.length;
              buttons[next].focus();
              buttons[next].click();
            }}>
            {projectSteps.map((item, i) => (
              <button type="button" key={item.id} aria-current={i === index ? "step" : undefined}
                onClick={() => {
                  if (i !== index) setPlaying(true);
                  setIndex(i);
                  setTour(false);
                }}>
                <span className={styles.number} aria-hidden="true">0{i + 1}</span>
                <span className={styles.name}>{item.label}<small>{item.purpose}</small></span>
              </button>
            ))}
          </nav>
          <section className={styles.content}>
            <div className={styles.demo}>
              <TutorialDemo key={step.id + tour} step={step.id} mode={mode} playing={playing} />
              {tour && <div key={step.id} className={styles.timer} style={{ animationPlayState: playing ? "running" : "paused" }}
                onAnimationEnd={() => {
                  if (index + 1 < projectSteps.length) setIndex(index + 1);
                  else setTour(false);
                }} />}
            </div>
            <div className={styles.caption}>
              <div aria-live="polite" aria-atomic="true">
                <h3>{phone ? "用手机带领乐队" : step.title}</h3>
                <p>{phone
                  ? "在电脑开启分享，手机扫码配对。两端都点「开始指挥」，再轻挥手机打拍。"
                  : staticSite && step.id === "file" ? "取个名字，选好时长，点「创建项目」。乐曲自动保存在当前浏览器中。"
                  : step.instruction}</p>
              </div>
              <button type="button" className={styles.playback} aria-label={playing ? "暂停演示" : "播放演示"}
                title={playing ? "暂停演示" : "播放演示"} onClick={() => setPlaying(!playing)}>
                {playing ? <span className={styles.pauseIcon} /> : <PlayIcon size={14} />}
              </button>
            </div>
          </section>
        </div>
        <footer className={styles.footer}>
          {project ? (
            <div className={styles.project}>
              <strong title={project.name}>{project.name || "当前项目"}</strong>
              <span>{count ? `${count} 条音轨可试听` : project.instruments.length ? `${project.instruments.length} 件乐器待生成` : "待安排配器"}</span>
            </div>
          ) : <span className={styles.intro}>先做一首乐曲，再亲手指挥。</span>}
          <div className={styles.actions}>
            {showLibrary && <button type="button" className={styles.library}
              onClick={() => visit("file", "tutorial-library")}>已有项目 / 内置曲目</button>}
            <button type="button" className={styles.action}
              onClick={() => visit(destination, destination === "output" && mode === "stage" ? "tutorial-pairing" : undefined)}>
              {action}<span aria-hidden="true">→</span>
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
