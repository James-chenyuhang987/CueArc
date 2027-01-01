import { useLayoutEffect, useRef } from "react";
import { AgentPanel } from "./components/AgentPanel/AgentPanel";
import { UpdateNotice } from "./components/UpdateNotice/UpdateNotice";
import { Sidebar } from "./components/Sidebar/Sidebar";
import { WaveBackdrop } from "./components/WaveBackdrop/WaveBackdrop";
import { HomePage } from "./pages/HomePage/HomePage";
import { GestureMusicPage } from "./pages/GestureMusicPage/GestureMusicPage";
import { TeachPage } from "./pages/TeachPage/TeachPage";
import { LessonPage } from "./pages/LessonPage/LessonPage";
import { ExamPage } from "./pages/ExamPage/ExamPage";
import { AboutConductingPage } from "./pages/AboutConductingPage/AboutConductingPage";
import { FilePage } from "./pages/FilePage/FilePage";
import { FormationPage } from "./pages/FormationPage/FormationPage";
import { GeneratePage } from "./pages/GeneratePage/GeneratePage";
import { BrowsePage } from "./pages/BrowsePage/BrowsePage";
import { OutputPage } from "./pages/OutputPage/OutputPage";
import { ModelsPage } from "./pages/ModelsPage/ModelsPage";
import { TrainPage } from "./pages/TrainPage/TrainPage";
import { SettingsPage } from "./pages/SettingsPage/SettingsPage";
import { DebugConductPage } from "./pages/DebugConductPage/DebugConductPage";
import { useAppStore } from "./state/store";

const PAGES = {
  home: HomePage,
  "gesture-music": GestureMusicPage,
  teach: TeachPage,
  "teach-advanced": TeachPage,
  "teach-lesson": LessonPage,
  "teach-exam": ExamPage,
  "about-conducting": AboutConductingPage,
  file: FilePage,
  formation: FormationPage,
  generate: GeneratePage,
  browse: BrowsePage,
  output: OutputPage,
  live: OutputPage,
  concert: OutputPage,
  models: ModelsPage,
  train: TrainPage,
  settings: SettingsPage,
};

/**
 * /?debug=conduct 打开手势解析调试页。仿照上面 ?conduct= 的做法走 query 分支，
 * 不进侧栏也不动 store 里的 PageId —— 它是开发工具，不是产品页面。
 * 只在开发模式下可达，生产构建里这个分支恒为 false。
 */
function isDebugConduct(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("debug") === "conduct";
}

export function App() {
  const activePage = useAppStore((s) => s.activePage);
  // 设备链接只在练习停止时出现。连接期间保留选曲、速度、分解进度和复盘，
  // 不保留摄像头或演奏页面，也不把动作和成绩写入历史栈。
  const behind = useAppStore(s => s.settingsPractice);
  const shown = behind ?? activePage;
  const Page = PAGES[shown];
  const fixed = activePage === "home" || activePage === "settings";
  const main = useRef<HTMLElement>(null);
  // 切换制作步骤时，上一页滚动到的段落不应把下一页的操作挤出视野。
  const practiceScroll = useRef<{ page: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const node = main.current;
    if (!node) return;
    if (behind) { node.scrollTo(0,0); return; }
    const saved = practiceScroll.current;
    node.scrollTo(0, saved?.page === activePage ? saved.top : 0);
    practiceScroll.current = null;
    // 在 React 隐藏原页面、滚动范围被缩短之前记住窄窗口中的位置。
    return useAppStore.subscribe((to, from) => {
      if (from.activePage === activePage && to.settingsPractice === activePage) {
        practiceScroll.current = { page: activePage, top: node.scrollTop };
      }
    });
  }, [activePage, behind]);

  // DEV 判断必须内联在这里，不能藏进 isDebugConduct()：Vite 会把 import.meta.env.DEV
  // 替换成字面量 false，整个分支才会被判成死代码、DebugConductPage 才摇得掉。
  // 写成 if (isDebugConduct()) 的话 Rollup 证明不了它恒为假，调试页会被打进生产包。
  if (import.meta.env.DEV && isDebugConduct()) return <DebugConductPage />;

  return (
    <div style={{ display: "flex", height: fixed ? "100dvh" : "100vh", overflow: "hidden" }}>
      <Sidebar />
      <main ref={main} style={{ flex: 1, overflow: fixed ? "clip" : "auto", position: "relative", minWidth: 0 }}>
        <WaveBackdrop />
        <div style={{ position: "relative", zIndex: 1, height: fixed ? "100%" : undefined }}>
          {shown !== "settings" && <div style={{ display: behind ? "none" : "contents" }}>
            <Page key={shown} />
          </div>}
          {activePage === "settings" && <SettingsPage />}
        </div>
      </main>
      {/* 常驻在这一层：切页时对话不能丢，而且它不属于左侧任何一个一级导航 */}
      <AgentPanel />
      {import.meta.env.PROD && <UpdateNotice />}
    </div>
  );
}
