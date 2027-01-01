import { useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { connectionText, useBaton } from "../../components/Baton/BatonSettings";
import { deviceHint, ready } from "../../lib/baton/device";
import { BatonIntentSource } from "../../lib/baton/source";
import { useConductor } from "../../lib/useConductor";
import type { IntentSource } from "../../lib/intentSource";
import { CameraIntentSource } from "../../lib/camera/cameraIntentSource";
import { HandTracker } from "../../lib/camera/handTracker";
import { ConductStage } from "../../components/ConductStage/ConductStage";
import { RegionSelector } from "../../components/OrchestraScene/RegionSelector";
import { StageFullscreenButton } from "../../components/OrchestraScene/StageFullscreenButton";
import type { RecognitionRegion } from "../../lib/camera/recognitionRegion";
import { CONDUCT_MODES } from "../../lib/conductMode";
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
  background: "后台已停止",
  requesting: "准备中…",
  waiting: "等待手势…",
  active: "指挥中",
  nodata: "未收到动作",
  error: "指挥启动失败",
};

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
  const mode = useAppStore((s) => s.conductMode);
  const device = useBaton();
  const batonReady = ready(device);
  // 摄像头模式：交换双手职能（左撇子指挥）。教材明确说持棒手左右都可以。
  const correctedLabels = useRef(false);
  const [swapHands, setSwapHands] = useState(false);
  const [dualBeat, setDualBeat] = useState(false);
  const [region, setRegion] = useState<RecognitionRegion>("full");
  const cameraRef = useRef<CameraIntentSource | null>(null);
  const [error, setError] = useState<string | null>(null);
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

  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => stopRef.current(), []);
  useEffect(() => {
    if (!running) return;
    // 准备音轨、等候权限也属于本轮。页面不可见时终止整轮，防止声音继续、漏拍照算。
    const hide = () => { if (document.hidden) stopRef.current("background"); };
    document.addEventListener("visibilitychange",hide);
    hide();
    return () => document.removeEventListener("visibilitychange",hide);
  }, [running]);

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
      if (!batonReady) return;
      source = new BatonIntentSource();
    }
    try {
      await start(project, source, timeline);
    } catch (e) {
      setError((e as Error).message || "启动失败");
    }
  };

  const modeLabel = CONDUCT_MODES.find((m) => m.id === mode)?.label ?? mode;
  const hint = readyCount === 0 && !running ? (outdated ? "请按新节拍重新生成音轨" : "先在「生成」页生成一条音轨") : mode === "camera"
    ? (status === "requesting" ? "正在准备音轨和摄像头…" : "点击「开始指挥」启用摄像头")
    : !batonReady ? deviceHint(device)
      : status === "requesting" ? "正在准备音轨…" : "指挥棒已就绪，跟随光点落棒回弹";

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
              {live && mode === "camera" && playing && <button type="button" className={styles.dualToggle}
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
                {interrupted && mode === "baton" ? "体感中断" : STATUS_LABEL[status]}
              </span>

              <button
                id="tutorial-output"
                className={`${styles.startBtn} ${running ? styles.startBtnActive : ""}`}
                disabled={!running && (readyCount === 0 || (mode === "baton" && !batonReady))}
                onClick={handleToggle}
              >
                {running ? "停止" : "开始指挥"}
              </button>

              <span className={styles.modeLine}>
                {status === "background" ? <span role="status">切到后台，本轮未计分。可以重新开始。</span> :
                  interrupted ? <span role="alert">{mode === "baton" ? "检查右手柄后可重新开始" : "连接摄像头后可重新开始"}</span> :
                  partial ? <span role="status" className={styles.skipped} title={failedTracks.join("、") + " 未载入"}>
                    {failedTracks.length === 1 ? failedTracks[0] : failedTracks.length + " 条音轨"}未载入
                  </span> : modeLabel + (mode === "baton" ? " · " + connectionText(device) : "")}
                <button type="button" className={styles.modeLink} onClick={() => useAppStore.getState().openSettings("conduct")}>
                  {mode === "baton" && !batonReady ? "连接与校准" : "更换指挥方式"}
                </button>
                {(live || staticSite) && <button type="button" className={styles.modeLink}
                  onClick={() => useAppStore.getState().openSettings("latency")}>延迟校准</button>}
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

          {mode === "baton" && !running && !showRecap && <div className={styles.cameraOpts}>
            <p className={styles.modeHint}>
              {!batonReady ? "配对完成后，在设置中选择手柄并按提示校准。" : live ? "右手随乐句换拍，第 5–6 小节用四次由小到大的下挥做渐强。" :
                "落棒回弹打拍，加大挥幅渐强，缩小挥幅渐弱。横向转腕可强调不同声部。"}
              {live && <>
                <a className={styles.modeLink} href={assetUrl("assets/cubana/cubana.mid?v=orchestra1")} download>下载 MIDI</a>
                <a className={styles.modeLink} href={assetUrl("assets/cubana/credits.txt")} target="_blank" rel="noreferrer">配器与授权</a>
              </>}
            </p>
          </div>}
        </div>
      )}
    </div>
  );
}
