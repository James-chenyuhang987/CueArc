import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button/Button";
import { api, type Subscription, type SubscriptionStatus } from "../../lib/api";
import styles from "./SettingsPage.module.css";

const clients = {
  chatgpt: {
    name: "Codex CLI", account: "ChatGPT", command: "codex login",
    install: "https://developers.openai.com/codex/cli/",
    plan: "用有 Codex 使用权限的 ChatGPT 账号登录。",
  },
  gemini: {
    name: "Antigravity CLI", account: "Google", command: "agy login",
    install: "https://antigravity.google/docs/getting-started/?tab=cli",
    plan: "用订阅 Google AI 的个人账号登录，选择个人方案。",
  },
};

export function useSubscriptionAccess(provider: Subscription | null) {
  const [session, setSession] = useState<SubscriptionStatus | null>(null);
  const [busy, setBusy] = useState<"checking" | "login" | null>(null);
  const [error, setError] = useState("");
  const request = useRef(0);

  async function check(login = false) {
    if (!provider) return;
    const id = ++request.current;
    setBusy(login ? "login" : "checking");
    setError("");
    try {
      const next = await (login ? api.loginSubscription(provider) : api.subscriptionStatus(provider));
      if (id === request.current) setSession(next);
    } catch (e) {
      if (id !== request.current) return;
      setSession(null);
      setError(e instanceof Error ? e.message : "未能检测客户端，请重试。");
    } finally {
      if (id === request.current) setBusy(null);
    }
  }

  useEffect(() => {
    setSession(null);
    setError("");
    setBusy(null);
    if (provider) void check();
    return () => { request.current++; };
  }, [provider]);

  return { session, error, busy, check };
}

export function SubscriptionAccess({ provider, access, disabled }: {
  provider: Subscription;
  access: ReturnType<typeof useSubscriptionAccess>;
  disabled: boolean;
}) {
  const client = clients[provider];
  const { session, error, busy, check } = access;
  return (
    <div className={styles.subscription}>
      <div className={styles.testSummary}>
        <span className={`${styles.dot} ${busy ? styles.testing : session?.signed_in ? styles.dotOk : ""}`} />
        <strong>{client.name}</strong>
        <span role="status">{busy === "login" ? "请在浏览器中完成授权…" : busy ? "检测中…"
          : !session ? "检测失败" : session.installed ? session.message : "未安装"}</span>
        <button type="button" className={styles.recheck} disabled={disabled || !!busy}
          onClick={() => void check()}>重新检测</button>
      </div>
      {error && <p className={styles.errorNote} role="alert">{error}</p>}
      {!session?.signed_in && <>
        <p className={styles.note}>{client.plan}凭据由官方客户端保管。</p>
        {session?.installed && <Button variant="primary" disabled={disabled || !!busy}
          onClick={() => void check(true)}>{busy === "login" ? "等待登录…" : `登录 ${client.account}`}</Button>}
        <div className={styles.help}>
          <a href={client.install} target="_blank" rel="noreferrer">官方安装指南 ↗</a>
          <span>终端登录命令 <code>{client.command}</code></span>
        </div>
      </>}
    </div>
  );
}
