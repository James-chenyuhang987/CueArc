import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { staticSite } from "./lib/site";
import { useAppStore } from "./state/store";
import { App } from "./App";
import { applyTheme, readTheme } from "./lib/theme";
import "./styles/global.css";

// 渲染之前就把主题挂上，否则浅色用户会先闪一帧深色底
applyTheme(readTheme());

// 分享入口指向明确的页面，不附带本地作品或自动开启摄像头。
if (new URLSearchParams(window.location.search).get("page") === "live") {
  useAppStore.getState().setActivePage("live");
} else if (staticSite) {
  const page = new URLSearchParams(window.location.search).get("page");
  if (page === "teach" || page === "teach-advanced" || page === "teach-exam" ||
      page === "file" || page === "concert" || page === "gesture-music") {
    useAppStore.getState().setActivePage(page);
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
