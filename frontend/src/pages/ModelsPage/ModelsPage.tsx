import { useState } from "react";
import { Button } from "../../components/Button/Button";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { DownloadIcon } from "../../components/icons";
import { hardwareText, qualitySummary, lmSize } from "../../lib/quality";
import { useGenerationHealth } from "../../lib/useGenerationHealth";
import { percent, useModelDownload, useProjectDraft } from "../../lib/modelDownload";
import { downloadsUrl, staticSite } from "../../lib/site";
import { useAppStore } from "../../state/store";
import styles from "./ModelsPage.module.css";

function space(bytes: number | null) {
  if (bytes === null) return "未知";
  if (bytes >= 1e12) return (bytes / 1e12).toFixed(2) + " TB";
  return (bytes / 1e9).toFixed(1) + " GB";
}

// 用交错的弧线画出两束声波，随卡片缩放。
function SoundWaves() {
  return <svg className={styles.sound} viewBox="0 0 540 220" aria-hidden="true" fill="none">
    {Array.from({ length: 31 }, (_, i) => (
      <path key={i} stroke={i % 5 === 0 ? "var(--wave-4)" : "var(--wave-1)"}
        opacity={0.76 - i * 0.018} strokeWidth={i === 0 ? 1.8 : 0.9}
        d={`M0 134 C110 ${134 - i * 1.7} 147 ${-15 + 5 * i} 222 ${109 + i * 1.6}
        S335 ${222 - 8 * i} 397 ${99 + i * 1.8} S502 ${31 + i * 4} 555 110`} />
    ))}
    {Array.from({ length: 11 }, (_, i) => (
      <path key={i} stroke="var(--beat-left)" opacity={0.84 - i * 0.071}
        d={`M8 106 C163 ${147 + 5 * i} 164 ${216 - 7 * i} 265 ${88 + i} S373 ${75 + i * 8} 423 ${136 - i} S500 171 560 104`} />
    ))}
    {[[148,77],[220,134],[300,52],[349,55],[395,101],[444,151],[491,79]].map(([cx,cy],i) =>
      <g key={i} fill={i === 2 || i === 5 ? "var(--beat-left)" : "var(--wave-4)"}>
        <circle cx={cx} cy={cy} r="9" opacity=".12"/><circle cx={cx} cy={cy} r="3"/>
      </g>)}
  </svg>;
}

const components: Record<string, string> = {
  "acestep-v15-turbo": "音乐生成模型", "acestep-5Hz-lm-1.7B": "音乐语言模型",
  "Qwen3-Embedding-0.6B": "文本编码器", vae: "音频解码器",
};

export function ModelsPage() {
  const { health, status, refreshHealth } = useGenerationHealth();
  const { info, busy, error, request } = useModelDownload();
  const [confirm, setConfirm] = useState(false);
  const [full, setFull] = useState<boolean | null>(null);
  const [boostConfirm, setBoostConfirm] = useState(false);
  const [checking, setChecking] = useState(false);
  const navigate = useAppStore(s => s.setActivePage);
  const backToProject = useAppStore(s => s.navHistory[s.navHistory.length - 1]?.page === "generate" && s.project?.generation_mode === "multitrack");
  const create = (ai: boolean) => {
    if (backToProject && ai) return useAppStore.getState().goBack("generate");
    useProjectDraft.setState({ mode: ai ? "multitrack" : "score" });
    navigate("file");
  };
  const refresh = async (start = false) => {
    setChecking(true);
    setConfirm(false);
    setBoostConfirm(false);
    try { await Promise.all([request("refresh"), refreshHealth(start ? "acestep" : undefined)]); }
    finally { setChecking(false); }
  };
  const ready = status.local && status.ready;
  const canCreate = ready || status.state === "idle" || status.state === "starting";
  const installed = ready || info?.installed;
  const model = (ready && health?.acestep_model) || info?.model;
  const variant = model ? model.replace(/^acestep-v15-/i, "").replace(/^./, c => c.toUpperCase()) : "Turbo";
  const lowSpace = !!info && info.available !== null && info.available < info.required;
  const boost = info?.boost;
  const boostActive = info?.boost_job && info.running;
  const showBoost = info?.installed && info.enabled && boost && info.device?.profile === "4B" && (boostActive || lmSize(health?.acestep_lm) !== "4B");
  const running = info?.running && !boostActive;
  const pending = info?.partial && !installed;
  const enabled = info?.enabled;
  const offerFull = !!info?.enabled && !installed && info.device?.profile === "4B" && !!info.boost_bytes;
  const fitsFull = offerFull && info.available !== null && info.available >= info.required + (info.boost_bytes ?? 0);
  const withBoost = offerFull && (running ? info.include_boost : fitsFull && (full ?? (health?.auto_quality !== false)));
  const extra = withBoost ? info?.boost_bytes ?? 0 : 0;
  const loading = status.state === "starting";
  const label = staticSite ? "桌面版可用" : running ? "安装中" :
    ready ? "已就绪" : loading ? "启动中" : installed ? "已安装" : !info ? (error ? "检测失败" : "检测中") :
    !enabled ? "不可安装" : info.error ? "安装中断" : pending ? "已暂停" :
    status.state === "incomplete" ? "缺少组件" : "未安装";
  const progress = info?.phase === "weights" ? "正在下载" + (components[info.current] || "模型文件") :
    info?.phase === "checking" ? "正在校验文件" :
    info?.phase === "runtime" ? "正在安装运行环境" : "准备安装";
  const hint = staticSite ? "网页版支持标准模式。请在桌面版安装本地 AI。" :
    running ? "可以切换页面，退出后再次打开这里可继续安装。" :
    ready ? "音乐服务已连接，可以开始创作。" :
    installed ? status.message :
    !info ? (error ? "" : "正在检测本机环境…") :
    !health ? "正在检查生成服务，若长时间未响应请重新检测。" :
    !enabled ? (!info.platform ? "这台电脑暂不支持自动安装，可以直接用标准模式。" :
      "当前使用外部服务或已关闭自动启动。可继续用标准模式。") :
    lowSpace ? "可用空间不足，释放空间后请重新检测。" :
    confirm ? (withBoost ? "将联网安装 ACE-Step、4B 和运行环境，分两步下载。" : "将联网安装 ACE-Step 和运行环境。") :
    info.platform === "mac" ? "适用于 Apple 芯片 Mac。自动安装运行环境，支持断点续传。" :
      "建议使用 NVIDIA 显卡。自动安装运行环境，支持断点续传。";

  return <div className={styles.page}>
    <PageHeader eyebrow="CueArc" title="模型下载" actions={!staticSite &&
      <Button disabled={checking || busy} onClick={() => void refresh()}>
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M17 9A7 7 0 1 0 15 15 M17 3v6h-6"/>
        </svg>{checking ? "检测中…" : "重新检测"}
      </Button>} />
    <div className={styles.body}>
      <section className={styles.standard}>
        <svg className={styles.note} viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M13 28V11L31 7v17M13 16l18-4"/><g fill="currentColor" stroke="none">
            <ellipse cx="9" cy="29" rx="5.1" ry="3.8" transform="rotate(-20 9 29)"/>
            <ellipse cx="27" cy="25" rx="5.1" ry="3.8" transform="rotate(-20 27 25)"/>
          </g>
        </svg>
        <div>
          <h2>标准模式 <span>无需下载</span></h2>
          <p>用内置乐器写谱、试听和指挥，无需 AI 模型或密钥。</p>
        </div>
        <Button onClick={() => create(false)}>用标准模式创作 →</Button>
      </section>
      <section className={styles.model}>
        <div className={styles.hero}>
          <SoundWaves />
          <div className={styles.heading}>
            <div className={styles.kicker}>本地 AI 模式
              <span className={installed ? styles.active : ""} role="status">{label}</span>
            </div>
            <h2>ACE-Step 1.5 <em>{variant}</em></h2>
            <p>描述想要的风格，让 AI 在这台电脑上为每件乐器生成音轨。</p>
          </div>
        </div>
        <div className={styles.details}>
          {!staticSite && info && <div className={styles.device}>
            <strong>{hardwareText(info)}</strong><span>{qualitySummary(info, health)}</span>
          </div>}
          {!staticSite && info && <dl>
            {installed ? <>
              <div><dt>音乐模型</dt><dd>{variant}</dd></div>
              <div><dt>运行环境</dt><dd>{info.installed ? "已安装" : "外部服务"}</dd></div>
              <div><dt>生成服务</dt><dd>{ready ? "已连接" : loading ? "启动中" : "未连接"}</dd></div>
            </> : <>
              <div><dt>模型大小</dt><dd>{space(info.total + extra)}</dd></div>
              <div><dt>{pending ? "还需预留" : "建议预留"}</dt><dd>{space(info.required + extra)}</dd></div>
              <div><dt>可用空间</dt><dd className={lowSpace ? styles.warn : ""}>{space(info.available)}</dd></div>
            </>}
          </dl>}
          {offerFull && !running && <label className={styles.include}>
            <input type="checkbox" checked={!!withBoost} disabled={!fitsFull}
              onChange={e => { setFull(e.target.checked); setConfirm(false); }} />
            同时安装 4B 音乐语言模型 · {fitsFull ? "推荐" : "可用空间不足"}（额外 {space(info.boost_bytes ?? 0)}）
          </label>}
          {info && !installed && (running || pending) && <div className={styles.transfer}>
            <p><span>{running ? (withBoost ? "1 / 2 · " : "") + progress : info.error ? "下载中断" : "已暂停"}</span>
              <span>{space(info.downloaded)} / {space(info.total)} · {percent(info)}%</span></p>
            <progress aria-label="模型文件下载进度" max={100} value={percent(info)} />
          </div>}
          <div className={styles.actions}>
            <div>
              <p>{hint}</p>
              {!!(error || info?.error) && !info?.boost_job && <p role="alert" className={styles.warn}>{error || info?.error}</p>}
            </div>
            {staticSite ? <a href={downloadsUrl} target="_blank" rel="noreferrer">下载桌面版 ↗</a> :
              running ? <Button disabled={busy} onClick={() => void request("pause")}>暂停安装</Button> :
              installed ? <>
                {!ready && (status.state === "idle" || status.retry) &&
                  <Button disabled={checking} onClick={() => void refresh(true)}>{status.retry ? "重新启动" : "启动模型"}</Button>}
                {(canCreate || backToProject) &&
                  <Button variant="primary" onClick={() => create(true)}>{backToProject ? "返回生成页" : "用本地 AI 创作"} →</Button>}
              </> : enabled && !lowSpace && <>
                {confirm && <Button disabled={busy} onClick={() => setConfirm(false)}>取消</Button>}
                <Button variant="primary" disabled={checking || busy || !health} onClick={() => {
                  if (!confirm) return setConfirm(true);
                  setConfirm(false);
                  void request(withBoost ? "full" : "start");
                }}>
                  <DownloadIcon size={17} />
                  {busy ? "正在处理…" : confirm ? "确认下载" : info?.error ? "重试安装" : pending ? "继续安装" : "下载并安装"}
                </Button>
              </>}
          </div>
          {showBoost && <div className={styles.boost}>
            <div className={styles.actions}>
              <div>
                <strong>4B 音乐语言模型 <small>设备支持</small></strong>
                <p>{boost.installed ? (lmSize(info.next_lm) !== "4B" ? "已安装，当前配置已关闭音乐语言模型。" :
                  ready ? "已安装。下次启动本机模型时启用，正在运行的服务保持不变。" : "已安装，下次加载时自动使用。") :
                  boost.conflict ? "发现其他版本的 4B 文件，已保留原目录。" :
                  boostActive ? (info.include_boost ? "2 / 2 · 正在安装 4B 音乐语言模型。" : "正在安装，当前模型仍可使用。") :
                  boost.available !== null && boost.available < boost.required ? "磁盘空间不足，需预留 " + space(boost.required) :
                  boostConfirm ? "确认联网下载 " + space(boost.total) + "？下次启动本机模型时启用。" :
                  "增强乐句编排 · 额外下载 " + space(boost.total) + " · 需预留 " + space(boost.required)}</p>
                {info.boost_job && (error || info.error) && <p className={styles.warn} role="alert">{error || info.error}</p>}
              </div>
              {boostActive ? <Button disabled={busy} onClick={() => void request("pause")}>暂停安装</Button> :
                !boost.installed && !boost.conflict && (boost.available === null || boost.available >= boost.required) && <>
                  {boostConfirm && <Button disabled={busy} onClick={() => setBoostConfirm(false)}>取消</Button>}
                  <Button disabled={busy} onClick={() => {
                    if (!boostConfirm) return setBoostConfirm(true);
                    setBoostConfirm(false);
                    void request("boost");
                  }}>{boostConfirm ? "确认下载 4B" : boost.partial ? "继续下载 4B" : "升级到 4B"}</Button>
                </>}
            </div>
            {(boostActive || boost.partial) && <div className={styles.transfer}>
              <p>{space(boost.downloaded)} / {space(boost.total)}</p>
              <progress aria-label="4B 下载进度" max={boost.total} value={boost.downloaded} />
            </div>}
          </div>}
        </div>
      </section>
    </div>
  </div>;
}
