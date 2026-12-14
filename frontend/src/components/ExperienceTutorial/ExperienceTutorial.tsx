import { useLayoutEffect, useRef, useState } from "react";
import { useAppStore } from "../../state/store";
import { Button } from "../Button/Button";
import { CloseIcon, PlayIcon, TeachIcon } from "../icons";
import { TutorialDemo, type TutorialStepId } from "./TutorialDemo";
import styles from "./ExperienceTutorial.module.css";

interface Step {
  id: TutorialStepId;
  page: string;
  title: string;
  instruction: string;
  action: string;
}

const steps: Step[] = [
  { id: "file", page: "文件", title: "创建音乐项目", action: "去创建",
    instruction: "输入项目名称，选「分轨生成」或「写谱演奏」，再点「创建项目」。" },
  { id: "formation", page: "构型", title: "选择配器模板", action: "去选模板",
    instruction: "在「从模板开始」选一套配器，再点「应用到生成页」。" },
  { id: "generate", page: "生成", title: "生成第一条音轨", action: "去生成音轨",
    instruction: "选一件乐器，点「生成」。要听合奏，再为另一件乐器生成音轨。" },
  { id: "browse", page: "浏览", title: "试听合奏", action: "去试听",
    instruction: "点乐器旁的 ▶ 试听单轨，点「播放全部」听合奏。" },
  { id: "output", page: "输出", title: "挥出第一拍", action: "去指挥",
    instruction: "点「开始指挥」并允许使用摄像头。打拍手落下再回弹，另一只手慢慢抬高，让音乐渐强。" },
];

export function ExperienceTutorial({ initialStep }: { initialStep: TutorialStepId }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={styles.launcher} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <TeachIcon size={17} />新手教程
      </button>
      {open && <TutorialDialog initialStep={initialStep} onDismiss={() => setOpen(false)} />}
    </>
  );
}

function TutorialDialog({ initialStep, onDismiss }: { initialStep: TutorialStepId; onDismiss: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(() => steps.findIndex((step) => step.id === initialStep));
  const [playing, setPlaying] = useState(true);
  const project = useAppStore((s) => s.project);
  const mode = useAppStore((s) => s.conductMode);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const step = steps[index];
  const phone = step.id === "output" && mode === "stage";

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const visit = (page: TutorialStepId, anchor?: string) => {
    onDismiss();
    setActivePage(page);
    requestAnimationFrame(() => {
      const target = (anchor ? document.getElementById(anchor) : null) ?? document.getElementById(`tutorial-${page}`);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    });
  };

  let destination = step.id;
  let anchor: string | undefined;
  let action = step.action;
  if (!project && step.id !== "file") {
    destination = "file";
    anchor = "tutorial-library";
    action = "先打开项目";
  } else if ((step.id === "browse" || step.id === "output") && !project?.instruments.some((i) => i.current_take_id)) {
    destination = "generate";
    action = "先生成一条音轨";
  } else if (phone) {
    anchor = "tutorial-pairing";
  }

  return (
    <dialog ref={dialogRef} aria-label="新手教程" className={styles.dialog}
      onCancel={(event) => { event.preventDefault(); onDismiss(); }}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <span><TeachIcon size={18} />指挥体验 · 新手教程</span>
          <button type="button" autoFocus className={styles.iconButton} aria-label="关闭教程" onClick={onDismiss}>
            <CloseIcon size={15} />
          </button>
        </header>
        <nav className={styles.steps} aria-label="教程步骤">
          {steps.map((item, i) => (
            <button type="button" key={item.id} aria-current={i === index ? "step" : undefined} onClick={() => setIndex(i)}>
              {item.page}
            </button>
          ))}
        </nav>
        <section className={styles.content} aria-live="polite" aria-atomic="true">
          <h2>{phone ? "把手机当作指挥棒" : step.title}</h2>
          <p>{phone
            ? "在电脑开启分享，手机扫码后点「开始指挥」并允许动作访问。在电脑上也点「开始指挥」，再轻挥手机。"
            : step.instruction}</p>
        </section>
        <div className={styles.demo}>
          <TutorialDemo key={step.id} step={step.id} mode={mode} playing={playing} />
          <button type="button" className={styles.playback} aria-label={playing ? "暂停演示" : "播放演示"}
            title={playing ? "暂停演示" : "播放演示"} onClick={() => setPlaying(!playing)}>
            {playing ? <span className={styles.pauseIcon} /> : <PlayIcon size={13} />}
          </button>
        </div>
        {step.id === "file" && (
          <p className={styles.shortcut}>
            <button type="button" onClick={() => visit("file", "tutorial-library")}>先用内置曲目</button>
            <span>选好曲目后，去「输出」开始指挥。</span>
          </p>
        )}
        <footer className={styles.footer}>
          <Button onClick={() => visit(destination, anchor)}>{action}</Button>
          {index === steps.length - 1
            ? <Button variant="primary" onClick={onDismiss}>完成</Button>
            : <Button variant="primary" onClick={() => setIndex(index + 1)}>下一步 <span aria-hidden="true">→</span></Button>}
        </footer>
      </div>
    </dialog>
  );
}
