import { useEffect, useState } from "react";
import { assetUrl, staticSite } from "../../lib/site";
import { Button } from "../Button/Button";
import { useAppStore } from "../../state/store";
import { useDesktopUpdates } from "../../lib/desktopUpdates";
import styles from "./UpdateNotice.module.css";

const intervalMs = 45_000;

function buildId(page: Document): string | null {
  const prefix = assetUrl("assets/");
  const script = page.querySelector(`head script[type="module"][src^="${prefix}"]`);
  if (!script) return null;
  const paths = [script.getAttribute("src"), ...Array.from(
    page.querySelectorAll(`head link[rel="stylesheet"][href^="${prefix}"]`),
    link => link.getAttribute("href"),
  )];
  return paths.map(path => path?.split("/").pop()).join(".");
}

async function readPublishedEntry(signal: AbortSignal) {
  // GitHub Pages 从项目子路径发布。每分钟一次新查询，避开旧入口的 CDN 缓存。
  const path = assetUrl(staticSite ? "?cuearc-check=" + Math.floor(Date.now() / 60_000) : "");
  const response = await fetch(path, { cache: "no-store", signal });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) return null;
  const html = new DOMParser().parseFromString(await response.text(), "text/html");
  return buildId(html);
}

export function UpdateNotice() {
  const { state, message } = useDesktopUpdates();
  const page = useAppStore(s => s.activePage);
  const [dismissed, setDismissed] = useState("");
  const [entry, setEntry] = useState<string | null>(null);

  useEffect(() => {
    if (entry || window.cuearcUpdates) return;
    const loaded = buildId(document);
    if (!loaded) return;

    const checks = new AbortController();
    let checking = false;
    async function check() {
      if (document.hidden || checking) return;
      checking = true;
      try {
        const published = await readPublishedEntry(checks.signal);
        if (!checks.signal.aborted && published && published !== loaded) setEntry(published);
      } catch {
        // The local server can be temporarily unavailable during a rebuild.
      } finally {
        checking = false;
      }
    }

    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    const timer = window.setInterval(check, intervalMs);
    void check();
    return () => {
      checks.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
    };
  }, [entry]);

  if (state?.phase === "ready" && state.version !== dismissed && (page === "home" || page === "models")) {
    return <aside className={styles.notice} aria-label="CueArc 更新">
      <span role="status">{message}</span>
      <Button onClick={() => useAppStore.getState().setActivePage("settings")}>查看更新</Button>
      <Button onClick={() => setDismissed(state.version)}>稍后</Button>
    </aside>;
  }
  if (!entry || dismissed === entry) return null;
  return (
    <aside className={styles.notice} aria-label="CueArc 更新">
      <span role="status">CueArc 已有更新</span>
      <Button onClick={() => {
        const fresh = new URL(window.location.href);
        fresh.searchParams.set("cuearc-build", entry);
        window.location.replace(fresh.href);
      }}>刷新页面</Button>
      <Button onClick={() => setDismissed(entry)}>稍后</Button>
    </aside>
  );
}
