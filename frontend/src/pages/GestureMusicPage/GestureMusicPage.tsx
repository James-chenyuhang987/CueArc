import { lazy, Suspense, useEffect } from "react";
import { Button } from "../../components/Button/Button";
import { sharedAudioEngine } from "../../lib/audioEngine";
import { usePluginEnabled, usePluginStore } from "../../lib/plugins";
import { findLesson } from "../../lib/teaching/curriculum";
import { useAppStore } from "../../state/store";
import styles from "./GestureLevelMode.module.css";

const GestureLevelMode = lazy(() => import("./GestureLevelMode")
  .then((module) => ({ default: module.GestureLevelMode })));

const BatonLevels = lazy(() => import("./BatonLevels").then(m => ({ default: m.BatonLevels })));

export function GestureMusicPage() {
  const stick = useAppStore(s => s.conductMode === "baton");
  const enabled = usePluginEnabled("gesture-level");
  const setEnabled = usePluginStore(s => s.setEnabled);
  const goBack = useAppStore(s => s.goBack);
  const previous = useAppStore(s => s.navHistory[s.navHistory.length - 1]);
  const lesson = previous?.page === "teach-lesson" ? findLesson(previous.lessonId) : null;
  const meter = lesson?.unit === 1 ? lesson.meters[0] : undefined;
  const back = () => goBack("home");

  // Stop any looping project preview before starting a game.
  useEffect(() => { sharedAudioEngine.stop(); }, []);

  if (!enabled) {
    return (
      <article className={styles.page}>
        <header className={styles.header}>
          <h1>指挥关卡</h1>
          <button type="button" className={styles.link} onClick={back}>返回上一页</button>
        </header>
        <p>「指挥关卡」插件已关闭。</p>
        <Button variant="primary" onClick={() => setEnabled("gesture-level", true)}>启用指挥关卡</Button>
      </article>
    );
  }

  return (
    <Suspense fallback={<p className={styles.page} role="status">正在加载关卡…</p>}>
      {stick ? <BatonLevels initialMeter={meter === 3 || meter === 4 ? meter : 2} onExit={back} /> :
        <GestureLevelMode initialMeter={meter === 3 || meter === 4 ? meter : 2} onExit={back} />}
    </Suspense>
  );
}
