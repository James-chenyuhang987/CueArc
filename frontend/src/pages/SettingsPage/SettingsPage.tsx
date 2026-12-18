import { useEffect, useRef, useState, type ReactNode } from "react";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { Button } from "../../components/Button/Button";
import { TrailPicker } from "../../components/MeteorTrail/MeteorTrail";
import { LatencyCalibration } from "../../components/LatencyCalibration/LatencyCalibration";
import { api, type LokrOption, type LLMStatus, type ScoreStatus } from "../../lib/api";
import { useGenerationHealth } from "../../lib/useGenerationHealth";
import { CONDUCT_MODES } from "../../lib/conductMode";
import { composerNames, rendererNames } from "../../lib/musicLabels";
import { BUILT_IN_PLUGINS, usePluginStore } from "../../lib/plugins";
import { THEMES } from "../../lib/theme";
import { useAppStore } from "../../state/store";
import styles from "./SettingsPage.module.css";

/**
 * 设置页。
 *
 * ## 为什么要分组
 *
 * 这一页长成过九张并排的卡片，从「指挥方式」一路到「维护」，之间没有任何层级 ——
 * 找一样东西只能一张张扫过去。而这九张其实分属三件互不相干的事：**怎么指挥**、
 * **怎么生成音乐**、**这台机器的后端**。分组之后要找的东西先缩到三选一，
 * 剩下的一屏之内就看完了。
 *
 * 顺带合了三张：「状态」「当前后端能力」「维护」说的都是同一个后端 ——
 * 前两张各自只有两三行、第三张只有一个禁用按钮，拆成三张卡纯粹是在制造行数。
 */

/** 一组设置。标题是找东西用的路标，所以要能被一眼扫过，不跟卡片标题抢。 */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>{title}</h2>
      </div>
      <div className={styles.grid}>{children}</div>
    </section>
  );
}

function Card({ title, note, children, wide }: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
  /** 占满整行。给内容本来就宽的卡片（后端状态那张有一列长地址）。 */
  wide?: boolean;
}) {
  return (
    <div className={`${styles.card} ${wide ? styles.cardWide : ""}`}>
      <div className={styles.cardHead}>
        <h3 className={styles.cardTitle}>{title}</h3>
        {note && <p className={styles.note}>{note}</p>}
      </div>
      {children}
    </div>
  );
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

export function SettingsPage() {
  const { health, refreshHealth, status } = useGenerationHealth();
  const loraPath = useAppStore((s) => s.loraPath);
  const setLoraPath = useAppStore((s) => s.setLoraPath);
  const bumpLlmConfig = useAppStore((s) => s.bumpLlmConfig);
  const conductMode = useAppStore((s) => s.conductMode);
  const setConductMode = useAppStore((s) => s.setConductMode);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);

  const { disabled, setEnabled } = usePluginStore();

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

  // BYOK 语言模型。key 只存后端，这里拿到的永远是掩码，没有明文。
  const [llm, setLlm] = useState<LLMStatus | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [llmLoading, setLlmLoading] = useState(true);
  const [llmSaving, setLlmSaving] = useState(false);
  const llmBusy = llmLoading || llmSaving;
  const origin = serviceOrigin(baseUrl);
  const canReuseKey = llm?.has_key && origin && origin === serviceOrigin(llm.base_url);
  const llmEdited = llm && (baseUrl.trim() !== llm.base_url || model.trim() !== llm.model || !!apiKey.trim());
  const [llmError, setLlmError] = useState<string | null>(null);
  const [llmNotice, setLlmNotice] = useState<string | null>(null);
  const llmSaveInFlight = useRef(false);

  useEffect(() => {
    let active = true;
    api.lokrOptions().then((r) => { if (active) setLokrOptions(r.options); }).catch(() => {});
    api.llmConfig().then((s) => {
      if (!active) return;
      setLlm(s);
      setBaseUrl(s.base_url);
      setModel(s.model);
      if (!s.host_allowed) setLlmError(s.host_reason);
    }).catch(() => {
      if (active) setLlmError("未能读取配置，请检查本地服务。");
    }).finally(() => {
      if (active) setLlmLoading(false);
    });
    return () => { active = false; };
  }, []);

  const saveLlm = async (automatic = false) => {
    if (llmLoading || llmSaveInFlight.current) return;
    if (!origin && (apiKey.trim() || baseUrl.trim())) {
      setLlmError("请先填写完整的 http:// 或 https:// 服务地址。");
      return;
    }
    llmSaveInFlight.current = true;
    setLlmSaving(true);
    setLlmError(null);
    setLlmNotice(null);
    try {
      // 在同一服务上切换模型时，可以留空沿用已保存的 key。
      const s = await api.saveLlmConfig({ base_url: baseUrl, model, api_key: apiKey });
      setLlm(s);
      setBaseUrl(s.base_url);
      setModel(s.model);
      setApiKey("");
      if (!s.host_allowed) setLlmError(s.host_reason);
      else if (llm?.has_key && !s.has_key) setLlmNotice("已更换服务，请填写新密钥");
      else setLlmNotice(automatic ? "已自动保存" : "已保存");
      // 告诉常驻的助手面板重新查一次 —— 它那句「还没配 key」只在收到这个信号时才更新
      bumpLlmConfig();
      void refreshHealth();
    } catch (e) {
      setLlmError(e instanceof Error ? e.message : String(e));
    } finally {
      setLlmSaving(false);
      llmSaveInFlight.current = false;
    }
  };

  return (
    <div>
      <PageHeader eyebrow="CueArc" title="设置" />
      <div className={styles.body}>
        <Section title="外观">
          <Card title="主题">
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
          <Card title="挥拍尾焰" note="教学、游戏和演奏使用同一款尾焰。">
            <TrailPicker />
          </Card>
        </Section>

        <Section title="指挥">
          <Card
            title="指挥方式"
            note="选择在「输出」页用哪种设备指挥。音乐由电脑播放。"
          >
            <div className={styles.optionList}>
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
          </Card>

          <Card title="音画延迟校准">
            <LatencyCalibration />
          </Card>
        </Section>

        <Section title="插件">
          {BUILT_IN_PLUGINS.map(({ id, label, description }) => (
            <Card key={id} title={label} note={description}>
              <label className={styles.pluginToggle}>
                <input type="checkbox" role="switch" aria-label={label}
                  checked={!disabled.includes(id)} onChange={(event) => setEnabled(id, event.target.checked)} />
                {disabled.includes(id) ? "已关闭" : "已开启"}
              </label>
            </Card>
          ))}
        </Section>

        <Section title="生成">
          <Card
            title="语言模型"
            note="连接 TrueMaaS 等服务后，可与助手对话、编配乐器或写谱。"
          >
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
              }} placeholder="填写服务商提供的模型名称" />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>
                API 密钥 {canReuseKey && llm && <span className={styles.masked}>已保存 · {llm.key_masked}</span>}
              </span>
              <input type="password" disabled={llmBusy} value={apiKey}
                onBlur={() => { if (apiKey.trim()) void saveLlm(true); }}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setLlmNotice(null);
                  setLlmError(null);
                }}
                placeholder={canReuseKey ? "同一服务可留空沿用密钥" : "粘贴服务商提供的 API 密钥"} />
            </label>

            {llmError && <p className={styles.errorNote}>{llmError}</p>}

            <p className={styles.fineprint}>{llm?.has_key && !canReuseKey
              ? "更换服务后，保存配置会清除旧密钥。请填写新服务的密钥。"
              : "输入密钥后移开光标，会自动保存到这台电脑。"}</p>

            <div className={styles.cardFoot}>
              <span className={styles.statLabel}>
                <span className={`${styles.dot} ${llm?.ready && !llmEdited ? styles.dotOk : styles.dotErr}`} />
                {llmLoading ? "正在读取…" : llmEdited ? "尚未保存" : llm ? (llm.ready ? "配置完整" : "待配置") : "配置状态未知"}
              </span>
              {llmNotice && <span className={styles.statValue} role="status">{llmNotice}</span>}
              <Button onClick={() => void saveLlm()} disabled={llmBusy}>{llmSaving ? "保存中…" : "保存配置"}</Button>
            </div>
          </Card>

          {score && (
            <Card title="作曲器" note="选择「写谱演奏」使用的作曲方式。">
              <div className={styles.optionList}>
                {([
                  { id: "auto", label: "自动", hint: "优先使用已配置的语言模型，其次使用本地规则。" },
                  {
                    id: "llm", label: composerNames.llm,
                    hint: score.llm_ready
                      ? "参考已有声部，逐件乐器写谱。"
                      : "请先配置上方的语言模型。",
                    disabled: !score.llm_ready,
                  },
                  {
                    id: "remote", label: composerNames.remote,
                    hint: score.remote_url
                      ? `向 ${score.remote_url} 发送写谱请求。`
                      : "请先在下方保存服务地址。",
                    disabled: !score.remote_url,
                  },
                  { id: "algorithmic", label: composerNames.algorithmic, hint: "按本地音乐规则写谱，可离线使用。" },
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
            <Card title="音源" note="选择「写谱演奏」生成音轨时使用的音色。">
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

          <Card title="LoKr / LoRA" note="为分轨生成选择自定义模型权重。">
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
        </Section>

        {/*
          「状态」「当前后端能力」「维护」原本是三张卡。说的都是同一个后端，
          而且各自只有两三行 —— 拆开纯粹是在制造行数和留白。
        */}
        <Section title="系统">
          <Card title="后端状态" note="修改生成服务的环境变量后，请重启 CueArc 后端。" wide>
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
              {(status.state === "idle" || status.retry) && (
                <Button onClick={() => void refreshHealth("acestep")}>
                  {status.retry ? "重新启动" : "启动 ACE-Step"}
                </Button>
              )}
              <Button variant="ghost" onClick={() => void refreshHealth()}>刷新状态</Button>
            </div>
          </Card>
        </Section>
      </div>
    </div>
  );
}
