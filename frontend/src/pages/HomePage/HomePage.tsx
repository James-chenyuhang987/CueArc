import { AgentChat } from "../../components/AgentChat/AgentChat";
import { ConductingTrace } from "../../components/ConductingTrace/ConductingTrace";
import { ExperienceTutorial } from "../../components/ExperienceTutorial/ExperienceTutorial";
import { LESSONS, UNITS } from "../../lib/teaching/curriculum";
import { ADVANCED_LESSONS } from "../../lib/teaching/advanced";
import { useAppStore, type PageId } from "../../state/store";
import styles from "./HomePage.module.css";

/**
 * 首页：第一次打开软件时看到的那一屏。
 *
 * 在此之前落地页是「文件」—— 那一页假设了你已经知道这软件是干什么的，
 * 上来就问你要项目名和时长。首页负责补上前面那一步：这是什么、能做什么、
 * 从哪进去。
 *
 * 刻意不用 `PageHeader`：其余页面都是「工作台」，需要统一的页眉；首页是
 * 门厅，页眉在这里只会把招牌视觉挤下去。
 */

/** 「指挥体验」是一条真实的流水线，顺序本身是信息，所以编号。 */
const PIPELINE: { page: PageId; label: string; what: string }[] = [
  { page: "file", label: "文件", what: "新建项目或选择内置曲目" },
  { page: "formation", label: "构型", what: "选择乐器，安排段落" },
  { page: "generate", label: "生成", what: "为每件乐器生成音轨" },
  { page: "browse", label: "浏览", what: "试听单个声部或合奏" },
  { page: "output", label: "输出", what: "用摄像头或手机指挥" },
];

const SUGGESTIONS = [
  "怎样用手势拼一段旋律？",
  "第一次练指挥，从哪开始？",
  "「构型」和「生成」有什么区别？",
  "指挥需要什么设备？",
];

export function HomePage() {
  const setActivePage = useAppStore((s) => s.setActivePage);
  const openLesson = useAppStore((s) => s.openLesson);

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroText}>
          <p className="eyebrow">拍弧 CueArc</p>
          <h1 className={styles.title}>
            跟着光点学指挥，
            <br />
            挥手让乐队演奏。
          </h1>
          <p className={styles.lede}>
            用手势改变速度和力度，也可以用不同拍型奏响三种乐器。
          </p>
          <div className={styles.heroActions}>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => openLesson(LESSONS[0].id)}
            >
              从第一课开始
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={() => setActivePage("file")}
            >
              打开音乐项目
            </button>
          </div>
        </div>

        {/* 招牌视觉。用的是课程与评分共用的那份拍型轨迹，不是另画的装饰图 */}
        <div className={styles.heroArt}>
          <ConductingTrace height={228} />
        </div>
      </header>

      <div className={styles.columns}>
        <div className={styles.doors}>
          <section className={styles.door}>
            <div className={styles.doorHead}>
              <div>
                <p className="eyebrow">指挥教学</p>
                <h2 className={styles.doorTitle}>从第一拍学起</h2>
              </div>
              <span className="mono-chip">{LESSONS.length} 基础 · {ADVANCED_LESSONS.length} 进阶</span>
            </div>
            <p className={styles.doorLede}>
              看示范，跟着音乐挥拍，练完查看评分。
            </p>
            {/* 单元不是分类而是依赖链：右手拍型稳了才谈左手，左手能独立了才谈力度 */}
            <ol className={styles.units}>
              {UNITS.map((u) => (
                <li key={u.unit}>
                  <span className={styles.unitNo}>{u.unit}</span>
                  <span className={styles.unitTitle}>{u.title}</span>
                </li>
              ))}
            </ol>
            <div className={styles.doorFoot}>
              <button
                type="button"
                className={styles.doorBtn}
                onClick={() => setActivePage("teach")}
              >
                进入课程 →
              </button>
              <button type="button" className={styles.doorBtnQuiet} onClick={() => setActivePage("teach-advanced")}>进阶教学</button>
              <button
                type="button"
                className={styles.doorBtnQuiet}
                onClick={() => setActivePage("teach-exam")}
              >
                进入考试
              </button>
            </div>
          </section>

          <section className={styles.door}>
            <div className={styles.doorHead}>
              <div>
                <p className="eyebrow">指挥体验</p>
                <h2 className={styles.doorTitle}>指挥自己的乐曲</h2>
              </div>
            </div>
            <p className={styles.doorLede}>
              选一首内置曲目直接指挥，或按下面五步制作自己的乐曲。
            </p>
            <ol className={styles.pipeline}>
              {PIPELINE.map((s, i) => (
                <li key={s.page}>
                  <button type="button" onClick={() => setActivePage(s.page)}>
                    <span className={styles.stepNo}>{String(i + 1).padStart(2, "0")}</span>
                    <span className={styles.stepText}>
                      <span className={styles.stepLabel}>{s.label}</span>
                      <span className={styles.stepWhat}>{s.what}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <div className={styles.doorFoot}>
              <ExperienceTutorial initialStep="file" />
              <button type="button" className={styles.doorBtn} onClick={() => setActivePage("gesture-music")}>手势作曲 →</button>
            </div>
          </section>
        </div>

        {/*
          首页的助手入口。和右侧侧栏、课程页内嵌的是**同一段对话**（状态在 store 里）——
          在首页问完「这软件能做什么」，进到课程页接着追问，上下文是连着的。
        */}
        <aside className={styles.askCard}>
          <p className="eyebrow">问助手</p>
          <AgentChat suggestions={SUGGESTIONS} maxHeight={300} />
        </aside>
      </div>
    </div>
  );
}
