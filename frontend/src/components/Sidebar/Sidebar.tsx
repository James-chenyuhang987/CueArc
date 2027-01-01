import { batonLesson, batonUnits } from "../../lib/baton/curriculum";
import { Fragment, useState, useEffect } from "react";
import { findLesson, UNITS, lessonIndex, lessonsOfUnit } from "../../lib/teaching/curriculum";
import { ADVANCED_LESSONS } from "../../lib/teaching/advanced";
import { PAGE_SECTION, SECTION_HOME, useAppStore, type PageId, type Section } from "../../state/store";
import {
  DownloadIcon,
  ExamIcon,
  LessonIcon,
  PerformIcon,
  QuestionIcon,
  SettingsIcon,
  TeachIcon,
  TrainIcon,
} from "../icons";
import { ExperienceTutorial, LiveLauncher } from "../ExperienceTutorial/ExperienceTutorial";
import { Logo } from "../Logo";
import { appVersion, buildRevision } from "../../lib/site";
import { useModelMonitor } from "../../lib/modelDownload";
import styles from "./Sidebar.module.css";

type Icon = (props: { size?: number }) => JSX.Element;
type Item = { id: PageId; label: string; icon: Icon };

/** 一级栏目按侧栏显示顺序排列。 */
const SECTIONS: { id: Exclude<Section, "global">; label: string; hint: string; icon: Icon }[] = [
  { id: "teach", label: "指挥教学", hint: "课程与考试", icon: TeachIcon },
  { id: "perform", label: "指挥体验", hint: "作曲与演奏", icon: PerformIcon },
  { id: "about", label: "关于指挥", hint: "常见问答", icon: QuestionIcon },
];

/** 二级：按各自一级下的实际流程顺序排。 */
const PAGES: Record<Exclude<Section, "global">, Item[]> = {
  teach: [
    { id: "teach", label: "课程", icon: LessonIcon },
    { id: "teach-advanced", label: "进阶教学", icon: TeachIcon },
    { id: "teach-exam", label: "考试", icon: ExamIcon },
  ],
  perform: [
    { id: "gesture-music", label: "手势作曲", icon: LessonIcon },
  ],
  about: [],
};

/** 不属于任何一级的工具页，固定在底部，切一级时不动。 */
const GLOBAL: Item[] = [
  { id: "models", label: "模型下载", icon: DownloadIcon },
  { id: "train", label: "训练", icon: TrainIcon },
  { id: "settings", label: "设置", icon: SettingsIcon },
];

export function Sidebar() {
  const stick = useAppStore(s => s.conductMode === "baton");
  const activePage = useAppStore((s) => s.activePage);
  const progress = useModelMonitor(activePage);
  const navSection = useAppStore((s) => s.navSection);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const activeLessonId = useAppStore((s) => s.activeLessonId);
  const openLesson = useAppStore((s) => s.openLesson);
  const [chapter, setChapter] = useState<number | null>(1);
  useEffect(() => {
    const current = findLesson(activeLessonId);
    if (activePage === "teach-lesson" && !current?.study) setChapter(current?.unit ?? 1);
  }, [activePage, activeLessonId]);

  // 首页收起栏目。工具页保留上次打开的栏目，方便回到原来的操作。
  const onHome = activePage === "home";
  const subPages = PAGES[navSection];
  const advanced = activePage === "teach-advanced" || (activePage === "teach-lesson" && !!findLesson(activeLessonId)?.study);

  const renderItem = (item: Item) => {
    const label = stick && item.id === "gesture-music" ? "指挥关卡" : item.label;
    const on = activePage === item.id || (activePage === "teach-lesson" && item.id === (advanced ? "teach-advanced" : "teach"));
    return (
      <button
        key={item.id}
        type="button"
        aria-current={on}
        title={label}
        className={`${styles.item} ${on ? styles.itemActive : ""}`}
        onClick={() => setActivePage(item.id)}
      >
        <item.icon />
        <span className={styles.itemLabel}>{label}</span>
        {item.id === "models" && progress && <small className={styles.progress}>{progress}</small>}
      </button>
    );
  };

  return (
    <nav className={styles.rail}>
      {/* 品牌区是回首页的入口。 */}
      <button
        type="button"
        className={`${styles.brand} ${activePage === "home" ? styles.brandActive : ""}`}
        aria-current={activePage === "home"}
        title="回到首页"
        onClick={() => setActivePage("home")}
      >
        <Logo size={26} />
        <span className={styles.brandName}>CueArc</span>
        <small className={styles.version} title={buildRevision}>{appVersion}</small>
      </button>

      <div className={styles.group}>
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            // 工具页保留栏目的展开态，当前页由底部导航标记。
            aria-current={PAGE_SECTION[activePage] === s.id}
            title={s.label}
            className={`${styles.section} ${!onHome && navSection === s.id ? styles.sectionOpen : ""}`}
            onClick={() => setActivePage(SECTION_HOME[s.id])}
          >
            <s.icon />
            <span className={styles.sectionText}>
              <span className={styles.sectionLabel}>{s.label}</span>
              <span className={styles.sectionHint}>{s.hint}</span>
            </span>
          </button>
        ))}
      </div>

      {!onHome && subPages.length > 0 && (
        <>
          <div className={styles.divider} />
          <div className={styles.group}>
            {subPages.map((item) => (
              <Fragment key={item.id}>
                {renderItem(item)}
                {item.id === "teach-advanced" && advanced && (
                  <div className={styles.tree}>
                    {ADVANCED_LESSONS.map((l, i) => {
                      const current = activePage === "teach-lesson" && activeLessonId === l.id;
                      return <button type="button" key={l.id} aria-current={current} title={l.title}
                        className={`${styles.lesson} ${current ? styles.lessonActive : ""}`} onClick={() => openLesson(l.id)}>
                        <span className={styles.lessonNo}>A{i + 1}</span>
                        <span className={styles.lessonName}>{stick ? batonLesson(l).title : l.title}</span>
                      </button>;
                    })}
                  </div>
                )}
                {item.id === "teach" && !advanced && (
                  <div className={styles.tree}>
                    {(stick ? batonUnits : UNITS).map((u) => (
                      <div key={u.unit} className={styles.unit}>
                        <button type="button" className={styles.unitLabel}
                          aria-expanded={chapter === u.unit} onClick={() => setChapter(chapter === u.unit ? null : u.unit)}>
                          {u.unit !== 5 ? `第 ${u.unit} 章 · ` : ""}{u.title}
                        </button>
                        {chapter === u.unit && lessonsOfUnit(u.unit).map((l) => {
                          const on = activePage === "teach-lesson" && activeLessonId === l.id;
                          return (
                            <button
                              key={l.id}
                              type="button"
                              aria-current={on}
                              // 侧栏只有 172px 可用，长课名会折行；原文挂在 title 上
                              title={l.title}
                              className={`${styles.lesson} ${on ? styles.lessonActive : ""}`}
                              onClick={() => openLesson(l.id)}
                            >
                              <span className={styles.lessonNo}>
                                {String(lessonIndex(l.id)).padStart(2, "0")}
                              </span>
                              <span className={styles.lessonName}>{stick ? batonLesson(l).title : l.title}</span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </Fragment>
            ))}
            {navSection === "perform" && <>
              <ExperienceTutorial sidebar />
              <LiveLauncher />
            </>}
          </div>
        </>
      )}

      <div className={styles.spacer} />
      <div className={styles.divider} />
      <div className={styles.group}>
        {GLOBAL.map(renderItem)}
      </div>
    </nav>
  );
}
