import { useEffect, useRef, useState } from "react";
import { Logo } from "../../components/Logo";
import { ConductLink, type LinkStatus } from "../../lib/conductLink";
import { LocalSensorSource } from "../../lib/sensorSource";
import styles from "./RemotePage.module.css";

/** 传感器事件约 60Hz，节流到 ~50Hz 已经远超挥动手势需要的精度。 */
const SEND_INTERVAL_MS = 20;

type StageState = "unknown" | "ready" | "absent" | "gone";

const LINK_LABEL: Record<LinkStatus, string> = {
  idle: "未连接",
  connecting: "连接中…",
  open: "已连接",
  closed: "正在重新连接…",
  error: "连接失败",
  expired: "配对已失效",
};

function readPairing() {
  const roomId = new URLSearchParams(window.location.search).get("conduct") ?? "";
  const ticket = new URLSearchParams(window.location.hash.slice(1)).get("ticket") ?? "";
  return /^[A-Z2-9]{6}$/.test(roomId) && /^[a-zA-Z0-9_-]{43}$/.test(ticket)
    ? { roomId, ticket }
    : null;
}

export function RemotePage() {
  const [pairing] = useState(readPairing);
  const [linkStatus, setLinkStatus] = useState<LinkStatus>("idle");
  const [stageState, setStageState] = useState<StageState>("unknown");
  const [starting, setStarting] = useState(false);
  const [sending, setSending] = useState(false);
  const [energy, setEnergy] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const linkRef = useRef<ConductLink | null>(null);
  const sourceRef = useRef<LocalSensorSource | null>(null);
  const lastSentRef = useRef(0);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const releaseSensors = () => {
    sourceRef.current?.stop();
    sourceRef.current = null;
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    void lock?.release().catch(() => {});
  };

  useEffect(() => {
    if (!pairing) return;
    const link = new ConductLink(pairing.roomId, "remote", pairing.ticket);
    linkRef.current = link;
    let active = true;

    link.onStatus((state) => {
      if (!active) return;
      setLinkStatus(state);
      if (state !== "open") setStageState("unknown");
      if (state === "expired") {
        releaseSensors();
        setStarting(false);
        setSending(false);
        setEnergy(0);
      }
    });
    link.onMessage((msg) => {
      if (msg.t === "stage_ready") setStageState("ready");
      else if (msg.t === "no_stage") setStageState("absent");
      else if (msg.t === "stage_gone") setStageState("gone");
    });
    link.connect();
    return () => {
      active = false;
      link.close();
      linkRef.current = null;
      releaseSensors();
    };
  }, [pairing]);

  // 手机息屏会暂停传感器事件。
  const acquireWakeLock = async (source: LocalSensorSource) => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) return;
    try {
      const lock = await nav.wakeLock.request("screen");
      if (sourceRef.current !== source) {
        await lock.release();
        return;
      }
      const previous = wakeLockRef.current;
      wakeLockRef.current = lock;
      await previous?.release();
    } catch {
      // 部分浏览器在后台无法保持屏幕常亮。
    }
  };

  useEffect(() => {
    if (!sending) return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && sourceRef.current) {
        void acquireWakeLock(sourceRef.current);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [sending]);

  const handleStart = async () => {
    if (sourceRef.current) return;
    setError(null);
    setStarting(true);
    const source = new LocalSensorSource();
    sourceRef.current = source;
    try {
      await source.start();
    } catch (err) {
      if (sourceRef.current === source) {
        releaseSensors();
        setStarting(false);
        setError(err instanceof Error ? err.message : "请在手机浏览器中允许使用运动传感器，再试一次。");
      }
      return;
    }
    if (sourceRef.current !== source) {
      source.stop();
      return;
    }

    setStarting(false);
    setSending(true);
    void acquireWakeLock(source);
    source.onSample((sample) => {
      const now = performance.now();
      if (now - lastSentRef.current < SEND_INTERVAL_MS) return;
      lastSentRef.current = now;
      linkRef.current?.sendSensor(sample);

      const { x, y, z } = sample.acceleration;
      const magnitude = Math.sqrt(x * x + y * y + z * z) - 9.81;
      setEnergy(Math.min(1, Math.max(0, magnitude / 15)));
    });
  };

  const handleStop = () => {
    releaseSensors();
    setStarting(false);
    setSending(false);
    setEnergy(0);
  };

  const stageHint =
    stageState === "ready"
      ? "电脑已就绪"
      : stageState === "absent"
        ? "请在电脑上打开「输出」页。"
        : stageState === "gone"
          ? "电脑已断开，请重新打开「输出」页。"
          : "";

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <Logo size={28} />
        <span className={styles.roomCode}>{pairing?.roomId}</span>
      </header>

      <div className={styles.statusRow}>
        <span className={`${styles.dot} ${linkStatus === "open" ? styles.dotOk : styles.dotBad}`} />
        <span className={styles.statusText}>{pairing ? LINK_LABEL[linkStatus] : "需要扫码配对"}</span>
        {pairing && stageHint && (
          <>
            <span className={styles.divider} />
            <span className={styles.statusText}>{stageHint}</span>
          </>
        )}
      </div>

      <div className={styles.center}>
        <div className={styles.energyRing} style={{ transform: `scale(${1 + energy * 0.35})`, opacity: 0.25 + energy * 0.75 }} />
        <button
          className={`${styles.bigBtn} ${sending ? styles.bigBtnActive : ""}`}
          onClick={() => (sending || starting ? handleStop() : handleStart())}
          disabled={!pairing || (linkStatus !== "open" && !sending && !starting)}
        >
          {sending ? "停止" : starting ? "取消" : "开始指挥"}
        </button>
      </div>

      <p className={styles.hint}>
        {!pairing || linkStatus === "expired" || linkStatus === "error"
          ? "请用手机扫描电脑「输出」页上的最新二维码。"
          : linkStatus !== "open" ? "请保持页面打开，等待连接。"
          : sending
            ? "挥动手机控制速度和力度，倾斜手机调整声部。"
            : "轻点「开始指挥」，按提示允许运动传感器。"}
      </p>

      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}
