import { Fragment, useState, useEffect } from "react";
import { findLesson, UNITS, lessonIndex, lessonsOfUnit } from "../../lib/teaching/curriculum";
import { ADVANCED_LESSONS } from "../../lib/teaching/advanced";
import { PAGE_SECTION, SECTION_HOME, useAppStore, type PageId, type Section } from "../../state/store";
import {
  DownloadIcon,
  ExamIcon,
  LessonIcon,
  PerformIcon,
  SettingsIcon,
  TeachIcon,
  TrainIcon,
} from "../icons";
import { ExperienceTutorial } from "../ExperienceTutorial/ExperienceTutorial";
import { Logo } from "../Logo";
import { appVersion, buildRevision, staticSite } from "../../lib/site";
import { useModelMonitor } from "../../lib/modelDownload";
import styles from "./Sidebar.module.css";

type Icon = (props: { size?: number }) => JSX.Element;
type Item = { id: PageId; label: string; icon: Icon };

/** 一级：两条并列的路径，不是父子关系 —— 想学的进教学，想玩的进体验。 */
const SECTIONS: { id: Exclude<Section, "global">; label: string; hint: string; icon: Icon }[] = [
  { id: "teach", label: "指挥教学", hint: "课程与考试", icon: TeachIcon },
  { id: "perform", label: "指挥体验", hint: "作曲与演奏", icon: PerformIcon },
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
};

/** 不属于任何一级的工具页，固定在底部，切一级时不动。 */
const GLOBAL: Item[] = [
  { id: "models", label: "模型下载", icon: DownloadIcon },
  { id: "train", label: "训练", icon: TrainIcon },
  { id: "settings", label: "设置", icon: SettingsIcon },
];

export function Sidebar() {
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

  /**
   * 首页什么都不选中。
   *
   * `navSection` 一直记着上次展开的那一级（这是对的：从「输出」点「设置」再看侧栏，
   * 保留「创作与指挥」入口才方便回到作品）。但首页在两条路径**之上** ——
   * 一进来就把「指挥体验」描上高亮，等于告诉用户他已经在那条路上了，而他还什么
   * 都没选。二级列表跟着一起收起来：一列没有归属的子项比高亮本身更让人犯嘀咕。
   */
  const onHome = activePage === "home";
  const advanced = activePage === "teach-advanced" || (activePage === "teach-lesson" && !!findLesson(activeLessonId)?.study);

  const renderItem = (item: Item) => {
    const on = activePage === item.id || (activePage === "teach-lesson" && item.id === (advanced ? "teach-advanced" : "teach"));
    return (
      <button
        key={item.id}
        type="button"
        aria-current={on}
        title={item.label}
        className={`${styles.item} ${on ? styles.itemActive : ""}`}
        onClick={() => setActivePage(item.id)}
      >
        <item.icon />
        <span className={styles.itemLabel}>{item.label}</span>
        {item.id === "models" && progress && <small className={styles.progress}>{progress}</small>}
      </button>
    );
  };

  return (
    <nav className={styles.rail}>
      {/*
        品牌区就是回首页的入口 —— 点 logo 回首页是通用约定，比在侧栏里多加一行
        「首页」更省地方，也不会让两条一级路径变成三条。
      */}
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
            // 停在训练/设置这种 global 页时，两个一级都不算「当前所在」，只保留 navSection 的展开态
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

      {!onHome && (
        <>
          <div className={styles.divider} />
          <div className={styles.group}>
            {PAGES[navSection].map((item) => (
              <Fragment key={item.id}>
                {renderItem(item)}
                {item.id === "teach-advanced" && advanced && (
                  <div className={styles.tree}>
                    {ADVANCED_LESSONS.map((l, i) => {
                      const current = activePage === "teach-lesson" && activeLessonId === l.id;
                      return <button type="button" key={l.id} aria-current={current} title={l.title}
                        className={`${styles.lesson} ${current ? styles.lessonActive : ""}`} onClick={() => openLesson(l.id)}>
                        <span className={styles.lessonNo}>A{i + 1}</span>
                        <span className={styles.lessonName}>{l.title}</span>
                      </button>;
                    })}
                  </div>
                )}
                {item.id === "teach" && !advanced && (
                  <div className={styles.tree}>
                    {UNITS.map((u) => (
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
                              <span className={styles.lessonName}>{l.title}</span>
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
              {staticSite && renderItem({ id: "concert", label: "现场指挥", icon: PerformIcon })}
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
