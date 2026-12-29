import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { QrCode } from "../../components/QrCode/QrCode";
import { useConductor } from "../../lib/useConductor";
import { ConductLink, type LinkStatus } from "../../lib/conductLink";
import { RemoteSensorSource } from "../../lib/sensorSource";
import { ImuIntentSource, type IntentSource } from "../../lib/intentSource";
import { CameraIntentSource } from "../../lib/camera/cameraIntentSource";
import { HandTracker } from "../../lib/camera/handTracker";
import { ConductStage } from "../../components/ConductStage/ConductStage";
import { RegionSelector } from "../../components/OrchestraScene/RegionSelector";
import { StageFullscreenButton } from "../../components/OrchestraScene/StageFullscreenButton";
import type { RecognitionRegion } from "../../lib/camera/recognitionRegion";
import { CONDUCT_MODES } from "../../lib/conductMode";
import { api, type ConductRoom, type LanShareStatus, type NetworkInfo, type TunnelStatus } from "../../lib/api";
import { currentTake, trackChange, trackCount } from "../../lib/projectFlow";
import { durationLabel, meterSummary, totalDuration } from "../../lib/duration";
import { scoreSections } from "../../lib/repertoireGuide";
import { createMeterTimeline, matchesTempo } from "../../lib/meter";
import { useAppStore } from "../../state/store";
import { cubana, cubanaTimeline } from "../../lib/cubana";
import { assetUrl, staticSite } from "../../lib/site";
import { webPerformance } from "../../lib/webPerformance";
import styles from "./OutputPage.module.css";

const STATUS_LABEL: Record<string, string> = {
  idle: "未开始",
  finished: "本次结束",
  disconnected: "摄像头已断开",
  requesting: "准备中…",
  waiting: "等待手势…",
  active: "指挥中",
  nodata: "未收到动作",
  error: "指挥启动失败",
};

/** 电脑模式下手机怎么连过来：同一局域网，还是走公网隧道。 */
type PairMethod = "lan" | "tunnel";

export function OutputPage() {
  const stage = useRef<HTMLDivElement>(null);
  const live = useAppStore(s => s.activePage === "live");
  const concert = useAppStore((s) => staticSite && s.activePage === "concert");
  const project = useAppStore((s) => live ? cubana : concert ? webPerformance : s.project);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const { status, phase, running, showRecap, failedTracks, roleActivation, dynamics, tempo, beatCount, verdict,
    hands, showVerdict, expressionResult, calibration, liveReport, leftVisible, pulseBpm, start, stop, dismissRecap } = useConductor();
  const [inTwo, setInTwo] = useState(false);
  const timeline = useMemo(() => live ? cubanaTimeline : createMeterTimeline(project?.bpm ?? 80, project?.time_signature ?? "4/4",
    project?.meter_changes, project ? totalDuration(project) : 16, "once", project?.score_guide, inTwo), [project, inTwo, live]);
  const sections = useMemo(() => scoreSections(timeline) ?? project?.formation?.sections, [timeline, project]);

  // 指挥方式现在是「设置」页的一项（见 lib/conductMode.ts），这一页只读它。
  const mode = useAppStore((s) => live || staticSite ? "camera" : s.conductMode);
  // 摄像头模式：交换双手职能（左撇子指挥）。教材明确说持棒手左右都可以。
  const correctedLabels = useRef(false);
  const [swapHands, setSwapHands] = useState(false);
  const [dualBeat, setDualBeat] = useState(false);
  const [region, setRegion] = useState<RecognitionRegion>("full");
  const cameraRef = useRef<CameraIntentSource | null>(null);
  const [room, setRoom] = useState<ConductRoom | null>(null);
  const [roomVersion, setRoomVersion] = useState(0);
  const [roomError, setRoomError] = useState("");
  const [linkStatus, setLinkStatus] = useState<LinkStatus>("idle");
  const [remoteCount, setRemoteCount] = useState(0);
  const [netInfo, setNetInfo] = useState<NetworkInfo | null>(null);
  const [selectedIp, setSelectedIp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pairMethod, setPairMethod] = useState<PairMethod>("lan");
  const [tunnelStatus, setTunnelStatus] = useState<TunnelStatus | null>(null);
  const [lanStatus, setLanStatus] = useState<LanShareStatus | null>(null);
  const [shareBusy, setShareBusy] = useState(false);

  const linkRef = useRef<ConductLink | null>(null);
  const playing = running && status !== "requesting";

  const readyCount = project?.instruments.filter(instrument => {
    const take = currentTake(instrument);
    return take && matchesTempo(project, take);
  }).length ?? 0;
  const outdated = trackCount(project) - readyCount;
  const loadedCount = Math.max(0, readyCount - failedTracks.length);
  const partial = loadedCount > 0 && failedTracks.length > 0;
  const interrupted = status === "disconnected";
  const previous = project?.instruments.find((instrument) => trackChange(project, currentTake(instrument)));

  const stageMode = mode === "stage" && !!project;
  const ips = netInfo?.lan_ips ?? [];
  const lanIp = ips.includes(selectedIp) ? selectedIp : ips[0];
  const certificateCoversIp = !!lanIp && !!netInfo?.cert.exists &&
    (!netInfo.cert.covers.length || netInfo.cert.covers.includes(lanIp));

  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => stopRef.current(), []);

  useEffect(() => {
    if (!stageMode) return;
    let active = true;
    let created: ConductRoom | null = null;
    let link: ConductLink | null = null;
    setRoom(null);
    setRoomError("");
    setLinkStatus("connecting");
    setRemoteCount(0);
    api.createConductRoom().then((result) => {
      if (!active) {
        void api.revokeConductRoom(result).catch(() => {});
        return;
      }
      created = result;
      setRoom(result);
      link = new ConductLink(result.room_id, "stage", result.stage_token);
      linkRef.current = link;
      link.onStatus((state) => {
        if (active) setLinkStatus(state);
      });
      link.onMessage((msg) => {
        if (!active) return;
        if (msg.t === "joined") setRemoteCount(Number(msg.remotes ?? 0));
        else if (msg.t === "remote_joined") setRemoteCount((count) => count + 1);
        else if (msg.t === "remote_left") setRemoteCount((count) => Math.max(0, count - 1));
      });
      link.connect();
    }).catch((err: unknown) => {
      if (active) {
        setLinkStatus("error");
        setRoomError(err instanceof Error ? err.message : "无法创建指挥房间。");
      }
    });

    const closeRoom = () => {
      active = false;
      link?.close();
      if (linkRef.current === link) linkRef.current = null;
      if (created) {
        void api.revokeConductRoom(created).catch(() => {});
        created = null;
      }
    };
    const restoreAfterNavigation = (event: PageTransitionEvent) => {
      if (event.persisted) setRoomVersion((version) => version + 1);
    };
    window.addEventListener("pagehide", closeRoom);
    window.addEventListener("pageshow", restoreAfterNavigation);
    return () => {
      closeRoom();
      window.removeEventListener("pagehide", closeRoom);
      window.removeEventListener("pageshow", restoreAfterNavigation);
    };
  }, [stageMode, roomVersion]);

  useEffect(() => {
    if (!stageMode || shareBusy) return;
    let active = true;

    const loadNetworkInfo = () => {
      void api.networkInfo().then((data) => { if (active) setNetInfo(data); }).catch(() => {});
    };
    const refreshShareStatus = () => {
      if (pairMethod === "lan") {
        void api.lanShareStatus().then((data) => { if (active) setLanStatus(data); }).catch(() => {});
      } else {
        void api.tunnelStatus().then((data) => { if (active) setTunnelStatus(data); }).catch(() => {});
      }
    };
    refreshShareStatus();
    const shareTimer = window.setInterval(refreshShareStatus, 3500);
    const networkTimer = pairMethod === "lan" ? window.setInterval(loadNetworkInfo, 15000) : null;
    if (pairMethod === "lan") loadNetworkInfo();
    return () => {
      active = false;
      window.clearInterval(shareTimer);
      if (networkTimer !== null) window.clearInterval(networkTimer);
    };
  }, [stageMode, pairMethod, shareBusy]);

  const phoneUrl = useMemo(() => {
    if (!room || linkStatus !== "open") return "";
    const origin = pairMethod === "lan"
      ? lanStatus?.running && certificateCoversIp ? `https://${lanIp}:${lanStatus.port}` : null
      : tunnelStatus?.running ? tunnelStatus.url : null;
    if (!origin) return "";
    const url = new URL("/remote", origin);
    url.searchParams.set("conduct", room.room_id);
    url.hash = new URLSearchParams({ ticket: room.remote_token }).toString();
    return url.href;
  }, [room, linkStatus, pairMethod, lanStatus, certificateCoversIp, lanIp, tunnelStatus]);

  const toggleShare = async () => {
    setShareBusy(true);
    setError(null);
    try {
      if (pairMethod === "lan") {
        setLanStatus(await (lanStatus?.running ? api.lanShareStop() : api.lanShareStart()));
      } else {
        setTunnelStatus(await (tunnelStatus?.running ? api.tunnelStop() : api.tunnelStart()));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "分享服务操作失败。");
    } finally {
      setShareBusy(false);
    }
  };

  const refreshRoom = () => {
    stop();
    setRoomVersion((version) => version + 1);
  };

  const handleToggle = async () => {
    if (running) {
      stop(playing ? "finished" : "idle");
      return;
    }
    if (!project) return;
    setError(null);
    let source: IntentSource;
    if (mode === "camera") {
      const cam = new CameraIntentSource({ swapHands, dualBeat, liveScoring: true, fixedRoles: live });
      if (live && correctedLabels.current) cam.correctLabels();
      cam.setRegion(region);
      cameraRef.current = cam;
      source = cam;
    } else {
      const link = linkRef.current;
      if (link?.status !== "open") return;
      source = new ImuIntentSource(new RemoteSensorSource(link));
    }
    try {
      await start(project, source, timeline);
    } catch (e) {
      setError((e as Error).message || "启动失败");
    }
  };

  const modeLabel = CONDUCT_MODES.find((m) => m.id === mode)?.label ?? mode;
  /**
   * 画面中央那一句话。说的是**下一步做什么**，不是「未开始」。
   *
   * 电脑模式下这句必须跟着状态走：起播了但手机还没连上时说「已收到手机动作」是
   * 在说一件没发生的事 —— 而这一刻用户最需要知道的恰恰是「东西没接上」。
   */
  const hint = readyCount === 0 && !running ? (outdated ? "请按新节拍重新生成音轨" : "先在「生成」页生成一条音轨") : mode === "camera"
    ? (status === "requesting" ? "正在准备音轨和摄像头…" : "点击「开始指挥」启用摄像头")
    : !running
      ? (remoteCount > 0 ? "手机已连接，可以开始指挥" : "开启分享，用手机扫描二维码")
      : status === "active"
        ? "已收到手机动作"
        : "请挥动手机打拍";

  return (
    <div className={styles.page} data-live={live} data-performing={running || showRecap}>
      {!live && <PageHeader
        eyebrow={project?.name || "CueArc"}
        title={concert ? "现场指挥" : "输出"}
        step={concert ? undefined : "output"}
        meta={<span className="mono-chip">{project && durationLabel(totalDuration(project))} · {loadedCount} 件乐器就绪</span>}
      />}

      {!project ? (
        <div className={styles.emptyState}>在「文件」页新建或打开项目后，即可指挥已有音轨。</div>
      ) : (
        <div className={styles.body}>
          <div className={styles.performance} ref={stage}>
            <div className={styles.stageTools}>
              {live && <div className={styles.piece}>
                <span>曼努埃尔·德·法雅《四首西班牙小品》 · 第二首</span>
                <h1>{project.name}</h1>
                <em lang="es">{project.style_description}</em>
              </div>}
              {live && <span className={styles.pulse} title={`3/4 每分钟挥 ${project.bpm} 拍，6/8 挥 ${project.bpm * 2 / 3} 大拍，八分音符等长`}>6/8 · 60　3/4 · 90　{totalDuration(project)} 秒</span>}
              {!running && concert && <span className="mono-chip">{project.time_signature} · {project.bpm} BPM</span>}
              {!running && !concert && !live && <button type="button" className={styles.meterLink} onClick={() => setActivePage("formation")}>
                <span>{meterSummary(project)}{timeline.excerpt && ` · ${project.bpm} BPM`}</span>
                <b>安排换拍</b>
              </button>}
              {!running && timeline.excerpt && project.time_signature === "4/4" && (
                <button type="button" className={styles.dualToggle} aria-pressed={inTwo}
                  title="每小节只在第 1、3 拍落手，音乐速度不变"
                  onClick={() => { dismissRecap(); setInTwo(!inTwo); }}>
                  两拍一挥 · {project.bpm / 2} 挥/分
                </button>
              )}
              {mode === "camera" && <RegionSelector value={region} onChange={(next) => {
                cameraRef.current?.setRegion(next);
                setRegion(next);
              }} />}
              {mode === "camera" && !live && <button type="button" className={styles.dualToggle} aria-pressed={dualBeat}
                title={dualBeat ? "切回单手打拍，另一手控制力度" : "左右手同步打拍，分别指导和计分"}
                onClick={() => {
                  if (showRecap) dismissRecap();
                  if (running) cameraRef.current?.setDualBeat(!dualBeat);
                  setDualBeat(!dualBeat);
                }}>
                <svg aria-hidden="true" width="20" height="18" viewBox="0 0 24 20" fill="none" stroke="currentColor"
                  strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M10 3 6 16 2 9M14 3l4 13 4-7" />
                  <circle cx="6" cy="16" r="1.7" fill="currentColor" />
                  <circle cx="18" cy="16" r="1.7" fill="currentColor" />
                </svg>
                双手打拍
              </button>}
              {mode === "camera" && !live && !dualBeat && (
                <label className={styles.swapRow}>
                  <input
                    type="checkbox"
                    checked={swapHands}
                    onChange={(e) => {
                      setSwapHands(e.target.checked);
                      cameraRef.current?.setOptions({ swapHands: e.target.checked });
                    }}
                  />
                  用左手打拍
                </label>
              )}
              {live && playing && <button type="button" className={styles.dualToggle}
                title="右手应有蓝色轨迹，左手应为金色。颜色相反时点击校正。"
                onClick={() => {
                  correctedLabels.current = !correctedLabels.current;
                  cameraRef.current?.correctLabels();
                }}>校正左右手</button>}
              <StageFullscreenButton stage={stage} />
            </div>
            <ConductStage
              mode={mode}
              region={region}
              running={playing}
              phase={phase}
              camera={playing ? cameraRef.current : null}
              swapHands={!dualBeat && swapHands}
              dualBeat={mode === "camera" && dualBeat}
              hands={hands}
              roleActivation={roleActivation}
              dynamics={dynamics}
              tempo={tempo}
              baseBpm={live && playing ? pulseBpm : project.bpm}
              liveReport={live ? liveReport : undefined}
              leftVisible={leftVisible}
              timeline={timeline}
              verdict={verdict}
              showVerdict={showVerdict}
              onCloseRecap={showRecap ? dismissRecap : undefined}
              expressionResult={expressionResult}
              tracking={status === "active"}
              calibration={calibration}
              beatCount={beatCount}
              hint={hint}
              sections={sections}
            />

            <div className={styles.controls}>
              <span className={`${styles.statusBadge} ${status === "active" ? styles.statusActive : ""} ${status === "error" || interrupted ? styles.statusError : ""}`}>
                {STATUS_LABEL[status]}
              </span>

              <button
                id="tutorial-output"
                className={`${styles.startBtn} ${running ? styles.startBtnActive : ""}`}
                disabled={!running && (readyCount === 0 || (stageMode && linkStatus !== "open"))}
                onClick={handleToggle}
              >
                {running ? "停止" : "开始指挥"}
              </button>

              <span className={styles.modeLine}>
                {interrupted ? <span role="alert">连接摄像头后可重新开始</span> :
                  partial ? <span role="status" className={styles.skipped} title={failedTracks.join("、") + " 未载入"}>
                    {failedTracks.length === 1 ? failedTracks[0] : failedTracks.length + " 条音轨"}未载入
                  </span> : modeLabel + (mode === "stage" ? ` · ${remoteCount} 台手机` : "")}
                <button type="button" className={styles.modeLink} onClick={() => useAppStore.getState().openSettings(staticSite || live ? "latency" : "conduct")}>
                  {staticSite || live ? "延迟校准" : "更换指挥方式"}
                </button>
              </span>
            </div>

            {error && <span className={styles.warn} role="status">{error}</span>}
            {!running && outdated > 0 && <span className={styles.warn} role="status">
              {outdated} 条音轨的拍号或速度已改变，仍可试听，本次指挥会跳过。
              <button type="button" className={styles.modeLink} onClick={() => setActivePage("generate")}>重新生成</button>
            </span>}
            {!running && previous && !outdated && <span className={styles.warn} role="status">
              有音轨仍用旧版，指挥提示按当前编排显示。
              <button type="button" className={styles.modeLink} onClick={() => setActivePage("browse")}>检查音轨</button>
            </span>}
          </div>

          {mode === "camera" && (
            <div className={styles.cameraOpts}>
              {!HandTracker.isSecureContextOk() && (
                <p className={styles.warnLine}>
                  请通过本机 localhost 或 HTTPS 地址使用摄像头。
                </p>
              )}
              {!running && !showRecap && <p className={styles.modeHint}>
                {live ? <>右手随乐句换拍，左手在第 5–6 小节渐强，力度占 10%。
                  <a className={styles.modeLink} href={assetUrl("assets/cubana/cubana.mid?v=orchestra1")} download>下载 MIDI</a>
                  <a className={styles.modeLink} href={assetUrl("assets/cubana/credits.txt")} target="_blank" rel="noreferrer">配器与授权</a></>
                  : dualBeat ? "左手跟金色光点，右手跟蓝色光点。两手同时落下回弹，分别计分。"
                  : "一手落下回弹打拍，另一手抬高渐强、放低渐弱。"}
              </p>}
            </div>
          )}

          {stageMode && !running && (
            <>
              <div className={styles.methodToggle} id="tutorial-pairing" role="group" aria-label="手机配对方式" tabIndex={-1}>
                <button
                  type="button"
                  aria-pressed={pairMethod === "lan"}
                  className={`${styles.methodBtn} ${pairMethod === "lan" ? styles.methodActive : ""}`}
                  onClick={() => setPairMethod("lan")}
                >
                  局域网
                </button>
                <button
                  type="button"
                  aria-pressed={pairMethod === "tunnel"}
                  className={`${styles.methodBtn} ${pairMethod === "tunnel" ? styles.methodActive : ""}`}
                  onClick={() => setPairMethod("tunnel")}
                >
                  公网隧道
                </button>
              </div>

              <div className={styles.pairCard}>
                <div className={styles.pairLeft}>
                  {phoneUrl
                    ? <QrCode value={phoneUrl} size={190} />
                    : <div className={styles.qrPlaceholder}>
                        {linkStatus === "expired" ? "二维码已失效" : "开启分享后扫码"}
                      </div>}
                </div>
                <div className={styles.pairRight}>
                  <div className={styles.field}>
                    <span className="field-label">房间码</span>
                    <span className={styles.roomCode}>{room?.room_id ?? "—"}</span>
                  </div>
                  {pairMethod === "lan" && ips.length > 1 && (
                    <label className={styles.field}>
                      <span className="field-label">局域网地址</span>
                      <select value={lanIp} onChange={(event) => setSelectedIp(event.target.value)}>
                        {ips.map((ip) => <option key={ip}>{ip}</option>)}
                      </select>
                    </label>
                  )}

                  {pairMethod === "lan" ? (
                    <>
                      <button
                        type="button"
                        className={`${styles.tunnelBtn} ${lanStatus?.running ? styles.tunnelBtnOn : ""}`}
                        onClick={toggleShare}
                        disabled={shareBusy || !lanStatus || (!lanStatus.running && !certificateCoversIp)}
                      >
                        {lanStatus?.running ? "停止局域网分享" : "开启局域网分享"}
                      </button>
                      <p className={styles.note}>手机和电脑连接同一 Wi-Fi，并在手机上信任分享证书。</p>
                      {!lanIp && netInfo && <p className={styles.warn}>未找到局域网地址，请检查 Wi-Fi。</p>}
                      {lanIp && netInfo && !certificateCoversIp && (
                        <div className={styles.diag}>
                          <p className={styles.warn}>
                            {netInfo.cert.exists ? `证书未覆盖 ${lanIp}，请生成新证书。` : "请先生成局域网分享证书。"}
                          </p>
                          <code className={styles.cmd}>bash scripts/dev-certs.sh</code>
                        </div>
                      )}
                      {lanStatus?.error && <p className={styles.warn}>{lanStatus.error}</p>}
                    </>
                  ) : (
                    <>
                      {tunnelStatus?.available === false ? (
                        <p className={styles.note}>先安装 <code>cloudflared</code>，再启动隧道。</p>
                      ) : (
                        <button
                          type="button"
                          className={`${styles.tunnelBtn} ${tunnelStatus?.running ? styles.tunnelBtnOn : ""}`}
                          onClick={toggleShare}
                          disabled={shareBusy || !tunnelStatus}
                        >
                          {tunnelStatus?.running ? "停止隧道" : "启动隧道"}
                        </button>
                      )}
                      {tunnelStatus?.running && !tunnelStatus.url && <p className={styles.note}>正在分配域名…</p>}
                      {tunnelStatus?.error && <p className={styles.warn}>{tunnelStatus.error}</p>}
                    </>
                  )}

                  <div className={styles.linkRow} role="status">
                    <span className={`${styles.dot} ${linkStatus === "open" ? styles.dotOk : styles.dotBad}`} />
                    <span className={styles.linkText}>
                      {linkStatus === "open" ? "电脑已连接" : linkStatus === "connecting" ? "电脑连接中…" : "电脑未连接"}
                      {" · "}{remoteCount} 台手机
                    </span>
                  </div>
                  {roomError && <p className={styles.warn}>{roomError}</p>}
                  {(room || linkStatus === "error") && (
                    <button
                      type="button"
                      className={styles.modeLink}
                      onClick={refreshRoom}
                      disabled={linkStatus === "connecting"}
                    >
                      更新二维码
                    </button>
                  )}
                  {phoneUrl && <p className={styles.note}>二维码两小时内有效，仅分享给参与指挥的人。</p>}
                </div>
              </div>
            </>
          )}
          {stageMode && running && (linkStatus === "expired" || linkStatus === "error") && (
            <button type="button" className={styles.modeLink} onClick={refreshRoom}>更新二维码</button>
          )}

          {status === "nodata" && mode === "stage" && (
            <span className="label">请确认手机已允许动作传感器访问。需要重新配对时，先停止指挥再扫码。</span>
          )}
        </div>
      )}
    </div>
  );
}
