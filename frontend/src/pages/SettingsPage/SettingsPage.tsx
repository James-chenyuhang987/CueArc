import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { settingsPages, type SettingsPageSpec, type SettingsTopic } from "../../lib/settingsPages";
import { Button } from "../../components/Button/Button";
import { TrailPicker } from "../../components/MeteorTrail/MeteorTrail";
import { BatonSettings } from "../../components/Baton/BatonSettings";
import { VolumeSettings } from "./VolumeSettings";
import { LatencyCalibration } from "../../components/LatencyCalibration/LatencyCalibration";
import { api, ApiError, type LokrOption, type LLMProvider, type LLMStatus, type ScoreStatus } from "../../lib/api";
import { useGenerationHealth } from "../../lib/useGenerationHealth";
import { CONDUCT_MODES } from "../../lib/conductMode";
import { composerNames, rendererNames } from "../../lib/musicLabels";
import { BUILT_IN_PLUGINS, usePluginStore } from "../../lib/plugins";
import { appVersion, buildRevision, downloadsUrl, staticSite } from "../../lib/site";
import { THEMES } from "../../lib/theme";
import { useAppStore, type PageId } from "../../state/store";
import { useDesktopUpdates } from "../../lib/desktopUpdates";
import { useModelDownload } from "../../lib/modelDownload";
import { hardwareText, qualitySummary } from "../../lib/quality";
import { SubscriptionAccess, useSubscriptionAccess } from "./SubscriptionAccess";
import styles from "./SettingsPage.module.css";

const ActiveSettings = createContext<SettingsPageSpec | null>(null);

const returnLabels: Partial<Record<PageId,string>> = {
  "teach-lesson": "返回练习", "teach-exam": "返回考试", "gesture-music": "返回关卡",
  "teach": "返回课程", "teach-advanced": "返回进阶教学", live: "返回现场", concert: "返回演奏", output: "返回输出",
};

function SettingsDeck({ children }: { children: ReactNode }) {
  const topic = useAppStore(s => s.settingsTopic);
  const goBack = useAppStore(s => s.goBack);
  const from = useAppStore(s => s.navHistory[s.navHistory.length - 1]?.page);
  const back = from && returnLabels[from];
  const openSettings = useAppStore(s => s.openSettings);
  const [narrow] = useState(() => window.matchMedia("(max-width: 1030px), (max-height: 500px)"));
  const [compact, setCompact] = useState(narrow.matches);
  useEffect(() => {
    const resize = () => setCompact(narrow.matches);
    narrow.addEventListener("change", resize);
    return () => narrow.removeEventListener("change", resize);
  }, [narrow]);

  const pages = settingsPages(staticSite, compact);
  const index = Math.max(0, pages.findIndex(page => page.topics.includes(topic)));
  const current = pages[index];
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { panel.current?.scrollTo(0, 0); }, [index, compact]);
  const select = (i: number) => openSettings(pages[i].topics[0]);
  const number = (n: number) => String(n).padStart(2, "0");

  return (
    <div className={styles.page} data-compact={compact}>
      <header className={styles.header}>
        <div>
          <p className="eyebrow">CueArc</p>
          <h1>设置</h1>
        </div>
        <span className="mono-chip">{staticSite ? "网页版" : "桌面版"} · {appVersion}{buildRevision && ` · ${buildRevision}`}</span>
      </header>
      <div className={styles.body}>
        <div className={styles.ruler} role="tablist" aria-label="设置分页" aria-orientation="vertical">
          {pages.map(({ title }, i) => (
            <button key={title} type="button" role="tab" id={`settings-tab-${i}`}
              aria-label={title} title={title} aria-selected={i === index} aria-controls="settings-panel"
              tabIndex={i === index ? 0 : -1} data-distance={i - index}
              onClick={() => select(i)}
              onKeyDown={event => {
                const next = event.key === "Home" ? 0 : event.key === "End" ? pages.length - 1
                  : event.key === "ArrowDown" ? (i + 1) % pages.length
                  : event.key === "ArrowUp" ? (i + pages.length - 1) % pages.length : null;
                if (next === null) return;
                event.preventDefault();
                select(next);
                document.getElementById(`settings-tab-${next}`)?.focus();
              }}>
              <span>{title}</span>
            </button>
          ))}
        </div>
        <div className={styles.content}>
          <div className={styles.pager}>
            {back && <button type="button" className={styles.returnLink} onClick={() => goBack("home")}>← {back}</button>}
            <h2 aria-live="polite">{current.title}</h2>
            <span>{number(index + 1)} / {number(pages.length)}</span>
            <button type="button" aria-label="上一页" disabled={!index} onClick={() => select(index - 1)}>↑</button>
            <button type="button" aria-label="下一页" disabled={index === pages.length - 1} onClick={() => select(index + 1)}>↓</button>
          </div>
          {/* 保留表单草稿和进行中的请求，切页时卸载校准、尾焰等交互组件。 */}
          <div id="settings-panel" ref={panel} role="tabpanel" aria-labelledby={`settings-tab-${index}`}
            className={styles.grid} tabIndex={0}>
            <ActiveSettings.Provider value={current}>{children}</ActiveSettings.Provider>
          </div>
        </div>
      </div>
    </div>
  );
}

function Card({ topic, title, note, children, wide }: {
  topic: SettingsTopic;
  title: string;
  note?: ReactNode;
  children: ReactNode;
  /** 占满整行。给内容本来就宽的卡片（后端状态那张有一列长地址）。 */
  wide?: boolean;
}) {
  const page = useContext(ActiveSettings);
  if (!page?.topics.includes(topic)) return null;
  const showTitle = page.title !== title;
  return (
    <div data-topic={topic} className={`${styles.card} ${wide ? styles.cardWide : ""}`}>
      {(showTitle || note) && <div className={styles.cardHead}>
        {showTitle && <h3 className={styles.cardTitle}>{title}</h3>}
        {note && <p className={styles.note}>{note}</p>}
      </div>}
      {children}
    </div>
  );
}

function formatTestDuration(ms: number) {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} 秒`;
}

function serviceOrigin(address: string) {
  try {
    const url = new URL(address);
    if (!/^https?:\/\//i.test(address.trim()) || url.username || url.password || url.port === "0") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function DeviceSettings() {
  const { state, message, failed, run } = useDesktopUpdates();
  const updates = window.cuearcUpdates;
  const health = useAppStore(s => s.health);
  const info = useModelDownload(s => s.info);
  const [saving, setSaving] = useState<boolean | null>(null);
  const [error, setError] = useState(false);
  const quality = async (enabled: boolean) => {
    setSaving(enabled);
    setError(false);
    try {
      await api.setScorePrefs({ auto_quality: enabled });
      await useAppStore.getState().refreshHealth();
    } catch { setError(true); }
    finally { setSaving(null); }
  };
  const busy = state?.phase === "checking" || state?.phase === "downloading";
  const ready = state?.phase === "ready";
  const pending = useAppStore(s => s.pendingInstruments.size > 0) || info?.running;
  return <>
    <Card topic="device" title="自动选择创作模式" note={info ? hardwareText(info) : "正在检测设备…"}>
      <div className={styles.summary}>{health?.auto_quality === false ?
        "新建项目默认使用标准模式。" : qualitySummary(info, health)}</div>
      <div className={styles.cardFoot}>
        <label className={styles.pluginToggle}>
          <input type="checkbox" role="switch" aria-label="优先使用最高可用配置" checked={saving ?? (health?.auto_quality !== false)}
            disabled={saving !== null || !health} onChange={e => void quality(e.target.checked)} />
          优先使用最高可用配置
        </label>
        <Button onClick={() => useAppStore.getState().setActivePage("models")}>查看配置</Button>
      </div>
      {error && <p className={styles.errorNote}>设置未保存，请重试。</p>}
    </Card>
    {updates ? <Card topic="updates" title="自动更新" note="启动时和每 6 小时检查正式版，后台下载并在正常退出时安装。">
      <div className={styles.summary} role="status">
        {message}
        {state?.phase === "current" && !!state.checked && <small>上次检查 {new Date(state.checked).toLocaleTimeString("zh-CN", {hour:"2-digit", minute:"2-digit"})}</small>}
        {(failed || state?.phase === "error") && <a href={downloadsUrl} target="_blank" rel="noreferrer">手动下载 ↗</a>}
      </div>
      <div className={styles.cardFoot}>
        <label className={styles.pluginToggle}>
          <input type="checkbox" role="switch" aria-label="自动更新" checked={state?.automatic ?? true}
            disabled={!state} onChange={e => run(updates.toggle(e.target.checked))} />
          {state?.automatic === false ? "已关闭" : "已开启"}
        </label>
        {ready ? <Button disabled={pending} variant="primary" onClick={() => run(updates.restart())}>
          {pending ? "任务进行中" : "更新并重启"}</Button> :
          <Button disabled={busy} onClick={() => run(updates.check())}>{state?.automatic ? "检查更新" : "检查并下载"}</Button>}
      </div>
    </Card> : <Card topic="updates" title="版本更新" note="当前从本机源码启动。构建更新后会提示刷新，桌面应用可自动下载安装新版本。">
      <a href={downloadsUrl} target="_blank" rel="noreferrer">查看桌面版 ↗</a>
    </Card>}
  </>;
}

export function SettingsPage() {
  const conductMode = useAppStore((s) => s.conductMode);
  const setConductMode = useAppStore((s) => s.setConductMode);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);

  const { disabled, setEnabled } = usePluginStore();

  return (
    <SettingsDeck>
      {!staticSite && <DeviceSettings />}
      <Card topic="theme" title="主题">
        <div className={styles.optionList}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={theme === t.id}
              className={`${styles.option} ${theme === t.id ? styles.optionActive : ""}`}
              onClick={() => setTheme(t.id)}
            >
              <span className={styles.optionLabel}>{t.label}</span>
              <span className={styles.optionHint}>{t.hint}</span>
            </button>
          ))}
        </div>
      </Card>
      <Card topic="trail" title="挥拍尾焰" note="教学、游戏和演奏使用同一款尾焰。">
        <TrailPicker />
      </Card>

      <Card topic="volume" title="声音" wide>
        <VolumeSettings />
      </Card>

      <Card topic="conduct" title="指挥方式" note="教学、考试、关卡与演奏共用此设置。">
        <div className={styles.optionList} role="group" aria-label="指挥方式">
          {CONDUCT_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={conductMode === m.id}
              className={`${styles.option} ${conductMode === m.id ? styles.optionActive : ""}`}
              onClick={() => setConductMode(m.id)}
            >
              <span className={styles.optionLabel}>{m.label}</span>
              <span className={styles.optionHint}>{m.hint}</span>
            </button>
          ))}
        </div>
        {conductMode === "baton" && <BatonSettings />}
      </Card>

      <Card topic="latency" title="音画延迟校准">
        <LatencyCalibration key={conductMode} mode={conductMode} />
      </Card>

      {BUILT_IN_PLUGINS.map(({ id, label, description }) => (
        <Card topic="plugins" key={id} title={label} note={description}>
          <label className={styles.pluginToggle}>
            <input type="checkbox" role="switch" aria-label={label}
              checked={!disabled.includes(id)} onChange={(event) => setEnabled(id, event.target.checked)} />
            {disabled.includes(id) ? "已关闭" : "已开启"}
          </label>
        </Card>
      ))}

      {staticSite ? (
        <Card topic="storage" title="浏览器写谱" wide note="作品和音轨保存在当前浏览器。清除网站数据会删除作品，重要音轨请先下载。">
          <a href={downloadsUrl} target="_blank" rel="noreferrer">使用 ACE-Step 或接入语言模型，请下载桌面版 ↗</a>
        </Card>
      ) : <DesktopSettings />}
    </SettingsDeck>
  );
}

const providers = {
  api: "API 密钥", chatgpt: "ChatGPT 订阅", gemini: "Gemini 订阅", builtin: "内置问答",
} as const;

function DesktopSettings() {
  const { health, refreshHealth, status } = useGenerationHealth();
  const setActivePage = useAppStore(s => s.setActivePage);
  const loraPath = useAppStore((s) => s.loraPath);
  const setLoraPath = useAppStore((s) => s.setLoraPath);
  const refreshAgentConfig = useAppStore((s) => s.refreshAgentConfig);
  const [lokrOptions, setLokrOptions] = useState<LokrOption[]>([]);
  const caps = health?.capabilities;

  // 写谱演奏模式的音源与作曲器。选择存后端（双击启动包的用户改不了环境变量）。
  const [score, setScore] = useState<ScoreStatus | null>(null);
  const [scoreSaving, setScoreSaving] = useState(false);
  useEffect(() => {
    if (health?.score) setScore(health.score);
  }, [health?.score]);

  const [symbolicUrl, setSymbolicUrl] = useState("");
  const [scoreError, setScoreError] = useState<string | null>(null);
  useEffect(() => {
    if (health?.score) setSymbolicUrl(health.score.remote_url);
  }, [health?.score?.remote_url]);

  const saveScorePrefs = async (patch: { renderer?: string; composer?: string; symbolic_url?: string }) => {
    setScoreSaving(true);
    setScoreError(null);
    try {
      setScore(await api.setScorePrefs(patch));
      await refreshHealth();
    } catch (e) {
      // 地址不合法这类错误要显示在卡片里，不能用 alert —— 用户改的就是这个输入框
      setScoreError((e as Error).message);
    } finally {
      setScoreSaving(false);
    }
  };

  // 接入方式各自保留草稿。切换选项不会发起模型请求或更改已生效的配置。
  const [provider, setProvider] = useState<LLMProvider>("api");
  const [models, setModels] = useState({ chatgpt: "", gemini: "" });
  const subscription = provider === "chatgpt" || provider === "gemini" ? provider : null;
  const access = useSubscriptionAccess(subscription);
  const [llm, setLlm] = useState<LLMStatus | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [llmLoading, setLlmLoading] = useState(true);
  const [llmSaving, setLlmSaving] = useState(false);
  const llmBusy = llmLoading || llmSaving;
  const origin = serviceOrigin(baseUrl);
  const canReuseKey = llm?.has_key && origin && origin === serviceOrigin(llm.base_url);
  const apiEdited = llm && (baseUrl.trim() !== llm.base_url || model.trim() !== llm.model || !!apiKey.trim());
  const llmEdited = llm && (provider !== llm.provider || (provider === "api" && apiEdited)
    || (subscription && (!llm.ready || models[subscription].trim() !== llm.subscription_models[subscription])));
  const canConnect = !subscription || (!access.busy && access.session?.signed_in);
  const activeLabel = llm?.ready ? providers[llm.provider] : providers.builtin;
  const [llmError, setLlmError] = useState<string | null>(null);
  const [llmNotice, setLlmNotice] = useState<string | null>(null);
  const llmSaveInFlight = useRef(false);
  const [testingHere, setLlmTesting] = useState(false);
  const llmTesting = testingHere || !!llm?.testing;
  const [testError, setTestError] = useState("");
  const testingRevision = useRef<string | null>(null);
  const lastTest = !llmEdited && llm?.ready ? llm.last_test : null;

  // 测试中离开设置页再回来时，只读取结果，避免再次产生模型调用。
  useEffect(() => {
    if (!llm?.testing) return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const latest = await api.llmConfig();
        if (!active || latest.testing) return;
        if (latest.revision === llm.revision) setLlm(latest);
        else {
          setLlm({ ...llm, testing: false });
          setTestError("配置已更改，请重新打开设置。");
        }
      } catch {
        if (active) {
          setLlm({ ...llm, testing: false });
          setTestError("未能读取测试结果，请重试。");
        }
      }
    }, 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [llm]);

  const testLlm = async (saved: LLMStatus) => {
    if (!saved.ready || testingRevision.current === saved.revision) return;
    testingRevision.current = saved.revision;
    setLlmTesting(true);
    setTestError("");
    try {
      const result = await api.testLlmConnection(saved.revision);
      setLlm((current) => current?.revision === saved.revision ? { ...current, last_test: result } : current);
    } catch (e) {
      if (testingRevision.current === saved.revision) {
        setTestError(e instanceof ApiError && (e.status === 400 || e.status === 409)
          ? e.message : "测试未完成，请检查 CueArc 本机服务后重试。");
      }
    } finally {
      if (testingRevision.current === saved.revision) {
        testingRevision.current = null;
        setLlmTesting(false);
      }
    }
  };

  useEffect(() => {
    let active = true;
    api.lokrOptions().then((r) => { if (active) setLokrOptions(r.options); }).catch(() => {});
    api.llmConfig().then((s) => {
      if (!active) return;
      if (!s.provider || !s.subscription_models) {
        setLlmError("本机服务版本较旧，请重新打开 CueArc 后使用订阅。");
        return;
      }
      setLlm(s);
      setProvider(s.provider);
      setModels(s.subscription_models);
      setBaseUrl(s.base_url);
      setModel(s.model);
      if (s.provider === "api" && !s.host_allowed) setLlmError(s.host_reason);
    }).catch(() => {
      if (active) setLlmError("未能读取配置，请检查本地服务。");
    }).finally(() => {
      if (active) setLlmLoading(false);
    });
    return () => { active = false; };
  }, []);

  const saveLlm = async (automatic = false) => {
    if (!llm || llmLoading || llmSaveInFlight.current || !llmEdited || !canConnect) return;
    if (provider === "api" && !origin && (apiKey.trim() || baseUrl.trim())) {
      setLlmError("请先填写完整的 http:// 或 https:// 服务地址。");
      return;
    }
    llmSaveInFlight.current = true;
    setLlmSaving(true);
    setLlmError(null);
    setLlmNotice(null);
    try {
      const s = await api.saveLlmConfig(
        provider === "api" ? { provider, base_url: baseUrl, model, api_key: apiKey }
          : provider === "builtin" ? { provider }
          : { provider, subscription_model: models[provider].trim() }, llm.revision);
      // 订阅已在写入前完成测试，不能再扣一次额度。
      testingRevision.current = null;
      setLlmTesting(false);
      setTestError("");
      setLlm(s);
      if (provider === "api") {
        setBaseUrl(s.base_url);
        setModel(s.model);
        setApiKey("");
        if (!s.host_allowed) setLlmError(s.host_reason);
        else if (llm.has_key && !s.has_key) setLlmNotice("已保存，请填写新密钥");
        else setLlmNotice(automatic ? "已自动保存" : "已保存");
        if (s.ready) void testLlm(s);
      } else {
        setLlmNotice("已启用");
      }
      void refreshAgentConfig(s);
      void refreshHealth();
    } catch (e) {
      setLlmError(e instanceof Error ? e.message : String(e));
    } finally {
      setLlmSaving(false);
      llmSaveInFlight.current = false;
    }
  };

  return (
    <>
      <Card
        topic="language" title="语言模型"
        note={<>连接模型后可自由提问、编配乐器或写谱。{llm && <>当前使用<strong>{activeLabel}</strong>。</>}</>}
      >
        <div className={styles.providers} role="group" aria-label="接入方式">
          {(Object.keys(providers) as LLMProvider[]).map(id => (
            <button type="button" key={id} aria-pressed={provider === id} disabled={llmBusy || !llm}
              onClick={() => {
                if (provider === id) return;
                setProvider(id);
                setLlmNotice(null);
                setLlmError(id === "api" && !apiEdited && !llm?.host_allowed ? llm?.host_reason ?? null : null);
              }}>{providers[id]}</button>
          ))}
        </div>

        {subscription ? <>
          <SubscriptionAccess provider={subscription} access={access} disabled={llmBusy || llmTesting} />
          <label className={styles.field}>
            <span className={styles.fieldLabel}>模型名称（选填）</span>
            <input value={models[subscription]} disabled={llmBusy} maxLength={88}
              placeholder={subscription === "chatgpt" ? "默认使用 Codex 推荐的 GPT 模型" : "默认使用 Gemini Helium"}
              onChange={e => {
                setModels({ ...models, [subscription]: e.target.value });
                setLlmNotice(null);
                setLlmError(null);
              }} />
          </label>
          <p className={styles.fineprint}>测试只发送一句短消息，会使用订阅额度。启用后，对话和相关项目内容会发给所选服务。原 API 配置会保留。</p>
        </> : provider === "builtin" ? (
          <p className={styles.note}>在本机回答课程和使用问题，停用模型编配与写谱。保留 API 配置和客户端登录。</p>
        ) : <>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>服务地址</span>
            <input value={baseUrl} disabled={llmBusy} onChange={(e) => {
              setBaseUrl(e.target.value);
              setLlmNotice(null);
              setLlmError(null);
            }}
              placeholder="https://truemaas.com/v1" />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>模型名称</span>
            <input value={model} disabled={llmBusy} onChange={(e) => {
              setModel(e.target.value);
              setLlmNotice(null);
              setLlmError(null);
            }} placeholder="填写服务商提供的模型名称" />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>
              API 密钥 {canReuseKey && llm && <span className={styles.masked}>已保存 · {llm.key_masked}</span>}
            </span>
            <input type="password" disabled={llmBusy} value={apiKey}
              onBlur={() => { if (llm?.provider === "api" && apiKey.trim()) void saveLlm(true); }}
              onChange={(e) => {
                setApiKey(e.target.value);
                setLlmNotice(null);
                setLlmError(null);
              }}
              placeholder={canReuseKey ? "同一服务可留空沿用密钥" : "粘贴服务商提供的 API 密钥"} />
          </label>
          <p className={styles.fineprint}>{llm?.has_key && !canReuseKey
            ? "更换服务后需填写新密钥，保存时会清除旧密钥。"
            : (llm?.provider === "api" ? "移开光标后自动保存密钥。" : "") + "保存完整配置后自动测试，可能消耗少量 API 额度。"}</p>
        </>}

        {llmError && <p className={styles.errorNote} role="alert">{llmError}</p>}
        <div className={`${styles.cardFoot} ${styles.llmFoot}`}>
          <span role="status" className={styles.saveStatus}>
            {llmLoading ? "正在读取…" : llmSaving ? subscription ? "正在测试…" : "保存中…"
              : llmEdited ? subscription && !canConnect ? "等待连接" : "尚未保存"
              : llmNotice || (llm?.ready || provider === "builtin" ? "已启用" : llm ? "待配置" : "配置状态未知")}
          </span>
          <div className={styles.llmActions}>
            {(provider === "api" || (subscription && !llmEdited)) &&
              <Button onClick={() => llm && void testLlm(llm)}
                disabled={llmBusy || llmTesting || !!llmEdited || !llm?.ready || !canConnect}>
                {llmTesting && !llmEdited ? "测试中…" : lastTest || (testError && !llmEdited) ? "重新测试" : "测试连接"}
              </Button>}
            {(provider === "api" || llmEdited) && <Button variant={llmEdited ? "primary" : "ghost"}
              onClick={() => void saveLlm()} disabled={llmBusy || !llmEdited || !canConnect}>
              {subscription ? "测试并启用" : provider === "builtin" ? "使用内置问答" : "保存配置"}
            </Button>}
          </div>
        </div>
        {llm?.ready && !llmEdited && !llmSaving && canConnect && (
          <div className={styles.testResult} role="status" aria-live="polite" aria-atomic="true">
            <div className={styles.testSummary}>
              <span className={`${styles.dot} ${llmTesting ? styles.testing
                : testError || lastTest?.ok === false ? styles.dotErr : lastTest?.ok ? styles.dotOk : ""}`} />
              <span>{llmTesting ? "正在等待模型回复…" : testError ? "测试未完成"
                : !lastTest ? "尚未测试连接" : lastTest.ok ? "连接成功" : "连接失败"}</span>
              {!llmTesting && !testError && lastTest && (
                <span className={styles.testTime}>
                  {lastTest.ok && `${formatTestDuration(lastTest.latency_ms)} · `}
                  {new Date(lastTest.checked_at * 1000).toLocaleTimeString("zh-CN", { hour12: false })}
                </span>
              )}
            </div>
            {!llmTesting && (testError || lastTest?.message) && (
              <p className={styles.errorNote}>{testError || lastTest?.message}</p>
            )}
          </div>
        )}
      </Card>

      {!score && (["composer", "sound"] as const).map(key => (
        <Card key={key} topic={key} title={key === "composer" ? "作曲器" : "音源"} note="暂未读取到配置，请检查本机服务。">
          <Button onClick={() => void refreshHealth()}>重新读取</Button>
        </Card>
      ))}
      {score && (
        <Card topic="composer" title="作曲器" note="选择标准模式使用的作曲方式。">
          <div className={styles.composers}>
            {([
              { id: "auto", label: "自动", hint: "优先用语言模型，否则用本地规则。" },
              {
                id: "llm", label: composerNames.llm,
                hint: score.llm_ready
                  ? "参考已有声部，逐件乐器写谱。"
                  : "请先配置语言模型。",
                disabled: !score.llm_ready,
              },
              {
                id: "remote", label: composerNames.remote,
                hint: score.remote_url
                  ? `向 ${score.remote_url} 发送写谱请求。`
                  : "请先保存服务地址。",
                disabled: !score.remote_url,
              },
              { id: "algorithmic", label: composerNames.algorithmic, hint: "按本地规则离线写谱。" },
            ] as const).map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={scoreSaving || ("disabled" in c && c.disabled)}
                aria-pressed={score.composer_configured === c.id}
                className={`${styles.option} ${
                  score.composer_configured === c.id ? styles.optionActive : ""}`}
                onClick={() => saveScorePrefs({ composer: c.id })}
              >
                <span className={styles.optionLabel}>{c.label}</span>
                <span className={styles.optionHint}>{c.hint}</span>
              </button>
            ))}
          </div>

          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="symbolic-service-url">符号模型服务地址</label>
            <div className={styles.urlRow}>
              <input
                id="symbolic-service-url"
                value={symbolicUrl}
                onChange={(e) => setSymbolicUrl(e.target.value)}
                placeholder="http://127.0.0.1:8002"
                spellCheck={false}
              />
              <Button
                disabled={scoreSaving}
                onClick={() => saveScorePrefs({ symbolic_url: symbolicUrl.trim() })}
              >
                {scoreSaving ? "保存中…" : "保存地址"}
              </Button>
            </div>
          </div>
          <p className={styles.fineprint}>
            填写本机或局域网地址。该服务需提供 /compose_part 接口。
          </p>

          {scoreError && <p className={styles.errorNote}>{scoreError}</p>}

          <div className={styles.cardFoot}>
            <span className={styles.statLabel}>
              <span className={`${styles.dot} ${styles.dotOk}`} />
              当前使用
            </span>
            <span className={styles.statValue}>
              {composerNames[score.composer]}
            </span>
          </div>
        </Card>
      )}

      {score && (
        <Card topic="sound" title="音源" note="选择标准模式使用的音色。">
          <div className={styles.optionList}>
            {([
              { id: "auto", label: "自动", hint: "优先使用乐器采样，缺少采样时使用内置合成。" },
              {
                id: "sf2", label: rendererNames.sf2,
                hint: score.soundfont_found
                  ? `乐器采样 · ${score.soundfont_path.split(/[\\/]/).pop()}`
                  : `请将 .sf2 音源放入 ${score.soundfont_dir}。`,
                disabled: !score.soundfont_found,
              },
              {
                id: "fluidsynth", label: rendererNames.fluidsynth,
                hint: !score.fluidsynth_found ? "请先安装 FluidSynth。"
                  : !score.soundfont_found ? "请先添加 SoundFont 音源。" : "用外部合成器演奏 SoundFont 音源。",
                disabled: !score.fluidsynth_found || !score.soundfont_found,
              },
              { id: "builtin", label: rendererNames.builtin, hint: "直接合成乐器声音，无需音源文件。" },
            ] as const).map((r) => (
              <button
                key={r.id}
                type="button"
                disabled={scoreSaving || ("disabled" in r && r.disabled)}
                aria-pressed={score.renderer_configured === r.id}
                className={`${styles.option} ${
                  score.renderer_configured === r.id ? styles.optionActive : ""}`}
                onClick={() => saveScorePrefs({ renderer: r.id })}
              >
                <span className={styles.optionLabel}>{r.label}</span>
                <span className={styles.optionHint}>{r.hint}</span>
              </button>
            ))}
          </div>
          <div className={styles.cardFoot}>
            <span className={styles.statLabel}>
              <span className={`${styles.dot} ${styles.dotOk}`} />
              当前使用
            </span>
            <span className={styles.statValue}>
              {rendererNames[score.renderer]}
            </span>
          </div>
        </Card>
      )}

      <Card topic="weights" title="LoKr / LoRA" note="为分轨生成选择自定义模型权重。">
        {caps && !caps.lora && (
          <p className={styles.fineprint}>当前生成服务不支持自定义权重。</p>
        )}
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="adapter-choice">生成时使用的权重</label>
          <select id="adapter-choice" value={loraPath} disabled={caps ? !caps.lora : false} onChange={(e) => setLoraPath(e.target.value)}>
            <option value="none">使用原始模型</option>
            {lokrOptions
              .filter((o) => o.id !== "none")
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                  {o.size_mb ? ` (${o.size_mb}MB)` : ""}
                </option>
              ))}
          </select>
        </div>
      </Card>

      <Card topic="system" title="后端状态" note="修改生成服务的环境变量后，请重启 CueArc 后端。" wide>
        <div className={styles.statGrid}>
          <div className={styles.statRow}>
            <span className={styles.statLabel}>
              <span className={`${styles.dot} ${status.ready ? styles.dotOk : status.loading ? "" : styles.dotErr}`} />
              生成后端
            </span>
            <span className={styles.statValue}>{caps?.display_name ?? health?.generation_backend ?? "—"}</span>
          </div>
          {health?.generation_backend !== "tme" && (
            <div className={styles.statRow}>
              <span className={styles.statLabel}>
                <span className={`${styles.dot} ${health?.acestep_reachable ? styles.dotOk : status.loading ? "" : styles.dotErr}`} />
                ACE-Step
              </span>
              <span className={styles.statValue}>{health?.acestep_api_url ?? "—"}</span>
            </div>
          )}
          <div className={styles.statRow}>
            <span className={styles.statLabel}>允许生成演示音频</span>
            <span className={styles.statValue}>{health ? (health.synth_fallback_enabled ? "已启用" : "已关闭") : "—"}</span>
          </div>
          {caps && (
            <>
              <div className={styles.statRow}>
                <span className={styles.statLabel}>根据文字生成音乐</span>
                <span className={styles.statValue}>{caps.text2music ? "支持" : "不支持"}</span>
              </div>
              <div className={styles.statRow}>
                <span className={styles.statLabel}>参考已有音轨生成声部</span>
                <span className={styles.statValue}>{caps.lego ? "支持" : "不支持"}</span>
              </div>
              <div className={styles.statRow}>
                <span className={styles.statLabel}>局部重绘</span>
                <span className={styles.statValue}>{caps.repaint ? "支持" : "不支持"}</span>
              </div>
            </>
          )}
        </div>

        {status.local && <p className={styles.fineprint} role="status">{status.message}</p>}
        {caps?.note && <p className={styles.fineprint}>{caps.note}</p>}
        {!health?.generation_backend_ready && health?.generation_backend === "tme" && (
          <p className={styles.errorNote}>
            天琴尚未就绪。请检查 TME_APP_ID 和 TME_APP_KEY，修改后重启后端。
          </p>
        )}

        <div className={styles.cardFoot}>
          {status.local && <Button onClick={() => setActivePage("models")}>模型下载</Button>}
          {(status.state === "idle" || status.retry) && (
            <Button onClick={() => void refreshHealth("acestep")}>
              {status.retry ? "重新启动" : "启动 ACE-Step"}
            </Button>
          )}
          <Button variant="ghost" onClick={() => void refreshHealth()}>刷新状态</Button>
        </div>
      </Card>
    </>
  );
}
