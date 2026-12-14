import { useEffect, useState, type RefObject } from "react";
import styles from "./RegionSelector.module.css";

export function StageFullscreenButton({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const sync = () => setActive(document.fullscreenElement === stage.current && !!stage.current);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && document.fullscreenElement === stage.current && stage.current) {
        void document.exitFullscreen().catch(() => {});
      }
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("keydown", escape);
    };
  }, [stage]);

  if (!document.fullscreenEnabled) return null;
  const toggle = async () => {
    if (!stage.current) return;
    setError("");
    try {
      if (document.fullscreenElement === stage.current) await document.exitFullscreen();
      else await stage.current.requestFullscreen();
    } catch {
      setError("浏览器未能切换全屏。");
    }
  };

  return <div className={styles.fullscreenControl}>
    <button type="button" aria-pressed={active} onClick={toggle}>{active ? "退出全屏" : "舞台全屏"}</button>
    {error && <span role="status">{error}</span>}
  </div>;
}
