import { AgentChat } from "../../components/AgentChat/AgentChat";
import { ConductingTrace } from "../../components/ConductingTrace/ConductingTrace";
import { ExperienceTutorial } from "../../components/ExperienceTutorial/ExperienceTutorial";
import { LESSONS, UNITS } from "../../lib/teaching/curriculum";
import { ADVANCED_LESSONS } from "../../lib/teaching/advanced";
import { LEVELS } from "../../lib/gestureMusic/levelChart";
import { downloadsUrl, repositoryUrl, staticSite } from "../../lib/site";
import { useAppStore } from "../../state/store";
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

const SUGGESTIONS = [
  "怎样指挥自己制作的乐曲？",
  "第一次练指挥，从哪开始？",
  "「构型」和「生成」有什么区别？",
  "指挥需要什么设备？",
];

export function HomePage() {
  const setActivePage = useAppStore((s) => s.setActivePage);
  const openLesson = useAppStore((s) => s.openLesson);

  return (
    <div className={styles.page} data-web={staticSite}>
      <header className={styles.hero}>
        <div className={styles.heroText}>
          <p className="eyebrow">拍弧 CueArc{staticSite && " · 网页版"}</p>
          <h1 className={styles.title}>
            跟着光点学指挥，
            <br />
            挥手让乐队演奏。
          </h1>
          <p className={styles.lede}>
            从第一拍开始练习，或做一首乐曲，亲手指挥它。
          </p>
          <div className={styles.heroActions}>
            <button
              type="button"
              className={styles.primaryBtn}
              onClick={() => openLesson(LESSONS[0].id)}
            >
              从第一课开始
            </button>
            <ExperienceTutorial />
            {staticSite && <button type="button" className={styles.concert}
              onClick={() => setActivePage("concert")}>八小节圆舞曲 · 3/4 拍</button>}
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
                <h2 className={styles.doorTitle}>跟着乐队闯关</h2>
              </div>
              <span className="mono-chip">{LEVELS.length} 种玩法</span>
            </div>
            <p className={styles.doorLede}>打开摄像头，用学过的动作带领乐队。</p>
            <ol className={styles.units}>
              {LEVELS.map((level, i) => (
                <li key={level.id}>
                  <span className={styles.unitNo}>{i + 1}</span>
                  <div className={styles.unitTitle}>
                    {level.title}
                    <small>{level.description}</small>
                  </div>
                </li>
              ))}
            </ol>
            <div className={styles.doorFoot}>
              <button type="button" className={styles.doorBtn} onClick={() => setActivePage("gesture-music")}>手势作曲 →</button>
            </div>
          </section>
        </div>

        {/*
          首页的助手入口。和右侧侧栏、课程页内嵌的是**同一段对话**（状态在 store 里）——
          在首页问完「这软件能做什么」，进到课程页接着追问，上下文是连着的。
        */}
        <aside className={styles.askCard}>
          <p className="eyebrow">{staticSite ? "指挥助手 · 课程问答" : "问助手"}</p>
          <AgentChat suggestions={SUGGESTIONS} maxHeight={300} />
        </aside>
        {staticSite && <aside className={styles.webLinks}>
          <p>想用 ACE-Step 生成音乐或用手机指挥？<a href={downloadsUrl}>下载桌面版 ↗</a></p>
          <div><a href={repositoryUrl}>GitHub</a><a href={repositoryUrl + "/blob/main/THIRD_PARTY_NOTICES.md"}>素材与许可</a></div>
        </aside>}
      </div>
    </div>
  );
}
